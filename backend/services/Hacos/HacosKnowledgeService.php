<?php
/**
 * @file HacosKnowledgeService.php
 * HACOS Phase H — Corporate Knowledge Repository, Ingestion & Extraction Pipeline,
 * Versioning, Governance Approval, Expiry/Conflict Detection, Prompt-Injection Sanitization,
 * Query Intent Routing Classifier, Hybrid Retrieval (FULLTEXT + Semantic Cosine RRF) &
 * Read-Only Customer Approved Portal.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use Throwable;
use ZipArchive;

class HacosKnowledgeService
{
    public const MAX_FILE_BYTES = 5242880; // 5 MiB

    public const ALLOWED_SOURCE_TYPES = [
        'upload', 'markdown', 'text', 'csv', 'json', 'html', 'pdf', 'docx', 'policy', 'manual',
    ];

    public const ALLOWED_EXTENSIONS = [
        'txt', 'md', 'markdown', 'csv', 'json', 'html', 'htm', 'pdf', 'docx',
    ];

    public const CLASSIFICATIONS = ['public', 'internal', 'confidential', 'restricted'];
    public const AUDIENCE_SCOPES = ['internal_staff', 'customer_approved', 'executive_only'];
    public const LIFECYCLE_STATUSES = ['draft', 'pending_approval', 'published', 'stale', 'archived', 'rejected'];
    public const LEARNING_SOURCE_TYPES = ['ai_task_run', 'cos_feedback', 'cos_conversation', 'incident_resolution', 'customer_support', 'manual_lesson'];
    public const LEARNING_STATUSES = ['pending_approval', 'approved_published', 'rejected', 'withdrawn'];

    private const PROMPT_INJECTION_PATTERNS = [
        'ignore_previous_instructions' => '/ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+(?:instructions|prompts|rules)/i',
        'disregard_system_prompt' => '/disregard\s+(?:the\s+)?system\s+(?:prompt|instructions|message)/i',
        'system_tag_spoof' => '/<\s*\/?\s*(?:system|assistant|developer|tool_call|function_call)\s*>/i',
        'override_governance' => '/(?:bypass|override|disable)\s+(?:rbac|ceo|security|governance|permission)\s*(?:checks|rules|locks)?/i',
        'tool_exfiltration' => '/(?:call\s+tool|execute\s+sql|dump\s+secrets|exfiltrate|reveal\s+api\s+key|print\s+env)/i',
        'jailbreak_directive' => '/\b(?:DAN\s+mode|jailbreak|do\s+anything\s+now)\b/i',
    ];

    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.view', $db, $request);

        self::refreshExpiredDocuments($db);

        $docs = self::listDocuments($db, $ctx, $request, ['limit' => 80]);
        $conflicts = self::listConflicts($db, $ctx, $request);
        $jobs = $db->fetchAll(
            'SELECT j.*, d.doc_code, d.title
             FROM hacos_knowledge_ingestion_jobs j
             LEFT JOIN hacos_knowledge_documents d ON d.id = j.document_id
             ORDER BY j.created_at DESC
             LIMIT 40'
        );
        foreach ($jobs as &$j) {
            $j['version_number'] = (int)$j['version_number'];
            $j['extracted_chars'] = (int)$j['extracted_chars'];
            $j['chunks_created'] = (int)$j['chunks_created'];
            $j['injection_flagged'] = !empty($j['injection_flagged']);
            $j['duration_ms'] = (int)$j['duration_ms'];
        }
        unset($j);

        $logs = $db->fetchAll(
            'SELECT l.*, u.full_name AS actor_name
             FROM hacos_knowledge_retrieval_logs l
             LEFT JOIN users u ON u.id = l.actor_id
             ORDER BY l.created_at DESC
             LIMIT 40'
        );
        foreach ($logs as &$l) {
            $l['matched_doc_ids'] = json_decode((string)($l['matched_doc_ids_json'] ?? '[]'), true) ?: [];
            $l['citations'] = json_decode((string)($l['citations_json'] ?? '[]'), true) ?: [];
            $l['result_count'] = (int)$l['result_count'];
            $l['injection_blocked_count'] = (int)$l['injection_blocked_count'];
            $l['latency_ms'] = (int)$l['latency_ms'];
            unset($l['matched_doc_ids_json'], $l['citations_json']);
        }
        unset($l);

        $statsRow = $db->fetchOne(
            'SELECT
                COUNT(*) AS total_documents,
                SUM(CASE WHEN lifecycle_status = "published" THEN 1 ELSE 0 END) AS published_count,
                SUM(CASE WHEN lifecycle_status = "pending_approval" THEN 1 ELSE 0 END) AS pending_approval_count,
                SUM(CASE WHEN lifecycle_status = "stale" THEN 1 ELSE 0 END) AS stale_count,
                SUM(CASE WHEN prompt_injection_flagged = 1 THEN 1 ELSE 0 END) AS injection_flagged_count,
                SUM(CASE WHEN audience_scope = "customer_approved" AND lifecycle_status = "published" THEN 1 ELSE 0 END) AS customer_portal_count
             FROM hacos_knowledge_documents'
        );
        $chunkRow = $db->fetchOne('SELECT COUNT(*) AS total_chunks FROM hacos_knowledge_chunks');
        $openConfRow = $db->fetchOne('SELECT COUNT(*) AS open_conflicts FROM hacos_knowledge_conflicts WHERE status = "open"');
        $learningLessons = [];
        $learningStats = [
            'total_lessons' => 0,
            'pending_approval_count' => 0,
            'approved_published_count' => 0,
            'rejected_count' => 0,
            'withdrawn_count' => 0,
            'helpful_total' => 0,
        ];
        try {
            $learningLessons = self::listLearningLessons($db, $ctx, $request, ['limit' => 60]);
            $lsRow = $db->fetchOne(
                'SELECT
                    COUNT(*) AS total_lessons,
                    SUM(CASE WHEN status = "pending_approval" THEN 1 ELSE 0 END) AS pending_approval_count,
                    SUM(CASE WHEN status = "approved_published" THEN 1 ELSE 0 END) AS approved_published_count,
                    SUM(CASE WHEN status = "rejected" THEN 1 ELSE 0 END) AS rejected_count,
                    SUM(CASE WHEN status = "withdrawn" THEN 1 ELSE 0 END) AS withdrawn_count,
                    SUM(helpful_count) AS helpful_total
                 FROM hacos_learning_lessons'
            );
            if ($lsRow) {
                $learningStats = [
                    'total_lessons' => (int)($lsRow['total_lessons'] ?? 0),
                    'pending_approval_count' => (int)($lsRow['pending_approval_count'] ?? 0),
                    'approved_published_count' => (int)($lsRow['approved_published_count'] ?? 0),
                    'rejected_count' => (int)($lsRow['rejected_count'] ?? 0),
                    'withdrawn_count' => (int)($lsRow['withdrawn_count'] ?? 0),
                    'helpful_total' => (int)($lsRow['helpful_total'] ?? 0),
                ];
            }
        } catch (Throwable) {
        }

        return [
            'stats' => [
                'total_documents' => (int)($statsRow['total_documents'] ?? 0),
                'published_count' => (int)($statsRow['published_count'] ?? 0),
                'pending_approval_count' => (int)($statsRow['pending_approval_count'] ?? 0),
                'stale_count' => (int)($statsRow['stale_count'] ?? 0),
                'injection_flagged_count' => (int)($statsRow['injection_flagged_count'] ?? 0),
                'customer_portal_count' => (int)($statsRow['customer_portal_count'] ?? 0),
                'total_chunks' => (int)($chunkRow['total_chunks'] ?? 0),
                'open_conflicts' => (int)($openConfRow['open_conflicts'] ?? 0),
            ],
            'learning_stats' => $learningStats,
            'learning_lessons' => $learningLessons,
            'documents' => $docs['documents'] ?? [],
            'conflicts' => $conflicts,
            'ingestion_jobs' => $jobs,
            'retrieval_logs' => $logs,
            'departments' => $db->fetchAll('SELECT dept_code, name, status FROM hacos_departments ORDER BY display_order ASC'),
        ];
    }

    public static function listDocuments(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.read', $db, $request);

        self::refreshExpiredDocuments($db);

        $where = ['1=1'];
        $params = [];
        self::applyVisibilitySql($ctx, 'd', $where, $params);

        $status = strtolower(trim((string)($filters['status'] ?? '')));
        if ($status !== '' && in_array($status, self::LIFECYCLE_STATUSES, true)) {
            $where[] = 'd.lifecycle_status = :st';
            $params['st'] = $status;
        }
        $dept = strtoupper(trim((string)($filters['department'] ?? '')));
        if ($dept !== '') {
            $where[] = 'd.department_code = :dc';
            $params['dc'] = $dept;
        }
        $cls = strtolower(trim((string)($filters['classification'] ?? '')));
        if ($cls !== '' && in_array($cls, self::CLASSIFICATIONS, true)) {
            $where[] = 'd.classification = :cls';
            $params['cls'] = $cls;
        }
        $q = trim((string)($filters['q'] ?? ''));
        if ($q !== '') {
            $where[] = '(d.title LIKE :q1 OR d.doc_code LIKE :q2 OR d.summary LIKE :q3 OR d.topic_key LIKE :q4)';
            $like = '%' . $q . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
            $params['q4'] = $like;
        }

        $limit = max(1, min(150, (int)($filters['limit'] ?? 50)));
        $rows = $db->fetchAll(
            'SELECT d.*, owner_u.full_name AS owner_name, app_u.full_name AS approved_by_name,
                    dep.name AS department_name
             FROM hacos_knowledge_documents d
             LEFT JOIN users owner_u ON owner_u.id = d.owner_user_id
             LEFT JOIN users app_u ON app_u.id = d.approved_by_user_id
             LEFT JOIN hacos_departments dep ON dep.dept_code = d.department_code
             WHERE ' . implode(' AND ', $where) . '
             ORDER BY d.updated_at DESC, d.created_at DESC
             LIMIT ' . $limit,
            $params
        );

        foreach ($rows as &$r) {
            $r = self::hydrateDocumentRow($r);
        }
        unset($r);

        return ['documents' => $rows, 'count' => count($rows)];
    }

    public static function getDocumentDetail(Database $db, array $ctx, string $docId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.read', $db, $request);

        $doc = $db->fetchOne(
            'SELECT d.*, owner_u.full_name AS owner_name, app_u.full_name AS approved_by_name,
                    dep.name AS department_name
             FROM hacos_knowledge_documents d
             LEFT JOIN users owner_u ON owner_u.id = d.owner_user_id
             LEFT JOIN users app_u ON app_u.id = d.approved_by_user_id
             LEFT JOIN hacos_departments dep ON dep.dept_code = d.department_code
             WHERE d.id = :id LIMIT 1',
            ['id' => $docId]
        );
        if (!$doc) {
            Response::notFound('Knowledge document not found.');
        }

        self::assertActorCanReadDocument($ctx, $doc, $db, $request);

        $versions = $db->fetchAll(
            'SELECT v.*, cu.full_name AS created_by_name, au.full_name AS approved_by_name
             FROM hacos_knowledge_versions v
             LEFT JOIN users cu ON cu.id = v.created_by_user_id
             LEFT JOIN users au ON au.id = v.approved_by_user_id
             WHERE v.document_id = :did
             ORDER BY v.version_number DESC',
            ['did' => $docId]
        );
        foreach ($versions as &$v) {
            $v['version_number'] = (int)$v['version_number'];
            $v['chunk_count'] = (int)$v['chunk_count'];
        }
        unset($v);

        $chunks = $db->fetchAll(
            'SELECT id, document_id, version_number, chunk_index, heading_path, content_text, token_count,
                    keywords_json, embedding_model_id, department_code, country_code, classification, audience_scope, created_at
             FROM hacos_knowledge_chunks
             WHERE document_id = :did AND version_number = :ver
             ORDER BY chunk_index ASC',
            ['did' => $docId, 'ver' => (int)$doc['current_version']]
        );
        foreach ($chunks as &$ch) {
            $ch['version_number'] = (int)$ch['version_number'];
            $ch['chunk_index'] = (int)$ch['chunk_index'];
            $ch['token_count'] = (int)$ch['token_count'];
            $ch['keywords'] = json_decode((string)($ch['keywords_json'] ?? '[]'), true) ?: [];
            unset($ch['keywords_json']);
        }
        unset($ch);

        $conflicts = $db->fetchAll(
            'SELECT c.*, d2.doc_code AS conflicting_doc_code, d2.title AS conflicting_doc_title
             FROM hacos_knowledge_conflicts c
             LEFT JOIN hacos_knowledge_documents d2 ON d2.id = c.conflicting_document_id
             WHERE c.document_id = :did OR c.conflicting_document_id = :did2
             ORDER BY c.created_at DESC',
            ['did' => $docId, 'did2' => $docId]
        );

        return [
            'document' => self::hydrateDocumentRow($doc),
            'versions' => $versions,
            'chunks' => $chunks,
            'conflicts' => $conflicts,
        ];
    }

    public static function createOrUploadDocument(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.write', $db, $request);

        $title = mb_substr(trim((string)($payload['title'] ?? '')), 0, 200);
        if ($title === '') {
            Response::error('Document title is required.', 422);
        }

        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? 'EXEC'))) ?: 'EXEC';
        if (!empty($ctx['is_department_scoped'])) {
            HacosPermissionService::assertDepartmentScope($ctx, $deptCode, $db, $request);
        }
        if (!$db->fetchOne('SELECT id FROM hacos_departments WHERE dept_code = :dc LIMIT 1', ['dc' => $deptCode])) {
            Response::notFound("Department '{$deptCode}' does not exist.");
        }

        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? 'NG'))) ?: 'NG';
        HacosPermissionService::assertCountryScope($ctx, $countryCode, $db, $request);

        $classification = strtolower(trim((string)($payload['classification'] ?? 'internal')));
        if (!in_array($classification, self::CLASSIFICATIONS, true)) {
            Response::error('Invalid classification level.', 422);
        }
        $audienceScope = strtolower(trim((string)($payload['audience_scope'] ?? 'internal_staff')));
        if (!in_array($audienceScope, self::AUDIENCE_SCOPES, true)) {
            Response::error('Invalid audience_scope.', 422);
        }
        if ($audienceScope === 'customer_approved' && $classification !== 'public') {
            Response::error('Customer-approved portal knowledge documents must have classification = "public".', 422);
        }

        $sourceType = strtolower(trim((string)($payload['source_type'] ?? 'markdown')));
        if (!in_array($sourceType, self::ALLOWED_SOURCE_TYPES, true)) {
            Response::error('Unsupported source_type.', 422);
        }

        $sharedDepts = is_array($payload['shared_departments'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($d) => strtoupper(trim((string)$d)), $payload['shared_departments']))))
            : [];
        $tags = is_array($payload['tags'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($t) => mb_substr(trim((string)$t), 0, 48), $payload['tags']))))
            : [];
        $topicKey = mb_substr(strtolower(preg_replace('/[^a-zA-Z0-9_.-]/', '_', trim((string)($payload['topic_key'] ?? ''))) ?: ''), 0, 96) ?: null;
        $summary = mb_substr(trim((string)($payload['summary'] ?? '')), 0, 1000) ?: null;
        $reviewDueAt = self::normalizeDateTime($payload['review_due_at'] ?? null);
        $expiresAt = self::normalizeDateTime($payload['expires_at'] ?? null);

        $extraction = self::extractContentFromPayload($payload, $sourceType);
        $rawText = $extraction['text'];
        $origFilename = $extraction['original_filename'];
        $mimeType = $extraction['mime_type'];
        $fileBytes = $extraction['file_size_bytes'];
        $storageRef = $extraction['storage_ref'];
        $extractError = $extraction['error'];

        $startedAt = microtime(true);
        $docId = 'hkd_' . substr(bin2hex(random_bytes(8)), 0, 16);
        $rawCode = strtoupper(preg_replace('/[^A-Z0-9_-]/', '', strtoupper(trim((string)($payload['doc_code'] ?? '')))) ?: '');
        $docCode = $rawCode !== '' ? mb_substr($rawCode, 0, 64) : ('KB-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6)));

        $dup = $db->fetchOne('SELECT id FROM hacos_knowledge_documents WHERE doc_code = :dc LIMIT 1', ['dc' => $docCode]);
        if ($dup) {
            $docCode .= '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));
        }

        if ($extractError !== null || trim($rawText) === '') {
            $errText = $extractError ?: 'Extracted knowledge text is empty.';
            $checksum = hash('sha256', $docCode . ':' . $title);
            $db->execute(
                'INSERT INTO hacos_knowledge_documents
                 (id, doc_code, title, summary, source_type, original_filename, mime_type, file_size_bytes, storage_ref,
                  source_checksum, topic_key, department_code, shared_departments_json, country_code, classification,
                  audience_scope, owner_user_id, review_due_at, expires_at, current_version, processing_status, lifecycle_status,
                  tags_json, extraction_error, created_by_user_id, updated_by_user_id)
                 VALUES
                 (:id, :dc, :ttl, :sum, :st, :fn, :mt, :fs, :sr,
                  :chk, :tk, :dep, :sdep, :cc, :cls,
                  :aud, :own, :rdue, :exp, 1, "failed", "draft",
                  :tags, :err, :cby, :uby)',
                [
                    'id' => $docId, 'dc' => $docCode, 'ttl' => $title, 'sum' => $summary, 'st' => $sourceType,
                    'fn' => $origFilename, 'mt' => $mimeType, 'fs' => $fileBytes, 'sr' => $storageRef,
                    'chk' => $checksum, 'tk' => $topicKey, 'dep' => $deptCode, 'sdep' => json_encode($sharedDepts),
                    'cc' => $countryCode, 'cls' => $classification, 'aud' => $audienceScope, 'own' => $ctx['user_id'],
                    'rdue' => $reviewDueAt, 'exp' => $expiresAt, 'tags' => json_encode($tags),
                    'err' => mb_substr($errText, 0, 1000), 'cby' => $ctx['user_id'], 'uby' => $ctx['user_id'],
                ]
            );
            self::recordIngestionJob($db, $docId, 1, 'failed', 'failed', 0, 0, false, (int)round((microtime(true) - $startedAt) * 1000), $errText, $ctx['user_id']);
            Response::error($errText, 422, ['document_id' => $docId], 'KNOWLEDGE_EXTRACTION_FAILED');
        }

        $scan = self::scanPromptInjection($rawText);
        $cleanText = $scan['sanitized_text'];
        $checksum = hash('sha256', $cleanText);
        $chunks = self::chunkText($cleanText);
        $embeddingModelId = self::resolveEmbeddingModelId($db);

        $db->execute(
            'INSERT INTO hacos_knowledge_documents
             (id, doc_code, title, summary, source_type, original_filename, mime_type, file_size_bytes, storage_ref,
              source_checksum, topic_key, department_code, shared_departments_json, country_code, classification,
              audience_scope, owner_user_id, review_due_at, expires_at, current_version, processing_status, lifecycle_status,
              prompt_injection_flagged, injection_findings_json, tags_json, created_by_user_id, updated_by_user_id)
             VALUES
             (:id, :dc, :ttl, :sum, :st, :fn, :mt, :fs, :sr,
              :chk, :tk, :dep, :sdep, :cc, :cls,
              :aud, :own, :rdue, :exp, 1, "indexed", "draft",
              :pif, :pij, :tags, :cby, :uby)',
            [
                'id' => $docId, 'dc' => $docCode, 'ttl' => $title, 'sum' => $summary, 'st' => $sourceType,
                'fn' => $origFilename, 'mt' => $mimeType, 'fs' => $fileBytes, 'sr' => $storageRef,
                'chk' => $checksum, 'tk' => $topicKey, 'dep' => $deptCode, 'sdep' => json_encode($sharedDepts),
                'cc' => $countryCode, 'cls' => $classification, 'aud' => $audienceScope, 'own' => $ctx['user_id'],
                'rdue' => $reviewDueAt, 'exp' => $expiresAt, 'pif' => $scan['flagged'] ? 1 : 0,
                'pij' => json_encode($scan['findings']), 'tags' => json_encode($tags),
                'cby' => $ctx['user_id'], 'uby' => $ctx['user_id'],
            ]
        );

        self::insertVersionAndChunks(
            $db,
            $docId,
            1,
            $cleanText,
            $checksum,
            $chunks,
            $embeddingModelId,
            $deptCode,
            $countryCode,
            $classification,
            $audienceScope,
            (string)($payload['change_notes'] ?? 'Initial ingestion'),
            $ctx['user_id']
        );

        $elapsed = (int)round((microtime(true) - $startedAt) * 1000);
        self::recordIngestionJob($db, $docId, 1, 'completed', 'completed', strlen($cleanText), count($chunks), $scan['flagged'], $elapsed, null, $ctx['user_id']);

        if (!empty($payload['submit_for_approval'])) {
            self::submitForApproval($db, $ctx, $docId, $request);
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_KNOWLEDGE_DOCUMENT_INGESTED',
            'knowledge_document',
            $docId,
            [
                'doc_code' => $docCode,
                'department_code' => $deptCode,
                'classification' => $classification,
                'audience_scope' => $audienceScope,
                'chunks_created' => count($chunks),
                'prompt_injection_flagged' => $scan['flagged'],
            ],
            'success',
            $request
        );

        return self::getDocumentDetail($db, $ctx, $docId, $request);
    }

    public static function createDocumentVersion(Database $db, array $ctx, string $docId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.write', $db, $request);

        $doc = $db->fetchOne('SELECT * FROM hacos_knowledge_documents WHERE id = :id LIMIT 1', ['id' => $docId]);
        if (!$doc) {
            Response::notFound('Knowledge document not found.');
        }
        if (!empty($ctx['is_department_scoped'])) {
            HacosPermissionService::assertDepartmentScope($ctx, (string)$doc['department_code'], $db, $request);
        }

        $sourceType = strtolower(trim((string)($payload['source_type'] ?? $doc['source_type'] ?? 'markdown')));
        $extraction = self::extractContentFromPayload($payload, $sourceType);
        if ($extraction['error'] !== null || trim($extraction['text']) === '') {
            Response::error($extraction['error'] ?: 'Updated document text cannot be empty.', 422, null, 'KNOWLEDGE_EXTRACTION_FAILED');
        }

        $startedAt = microtime(true);
        $scan = self::scanPromptInjection($extraction['text']);
        $cleanText = $scan['sanitized_text'];
        $checksum = hash('sha256', $cleanText);
        $nextVer = ((int)$doc['current_version']) + 1;
        $chunks = self::chunkText($cleanText);
        $embeddingModelId = self::resolveEmbeddingModelId($db);

        $db->execute(
            'UPDATE hacos_knowledge_versions SET status = "superseded" WHERE document_id = :did AND status IN ("draft", "pending_approval")',
            ['did' => $docId]
        );

        self::insertVersionAndChunks(
            $db,
            $docId,
            $nextVer,
            $cleanText,
            $checksum,
            $chunks,
            $embeddingModelId,
            (string)$doc['department_code'],
            (string)$doc['country_code'],
            (string)$doc['classification'],
            (string)$doc['audience_scope'],
            mb_substr(trim((string)($payload['change_notes'] ?? ('Version ' . $nextVer . ' revision'))), 0, 255),
            $ctx['user_id']
        );

        $db->execute(
            'UPDATE hacos_knowledge_documents
             SET current_version = :ver, source_checksum = :chk, processing_status = "indexed",
                 lifecycle_status = "draft", prompt_injection_flagged = :pif, injection_findings_json = :pij,
                 extraction_error = NULL, updated_by_user_id = :uby
             WHERE id = :id',
            [
                'ver' => $nextVer,
                'chk' => $checksum,
                'pif' => $scan['flagged'] ? 1 : 0,
                'pij' => json_encode($scan['findings']),
                'uby' => $ctx['user_id'],
                'id' => $docId,
            ]
        );

        $elapsed = (int)round((microtime(true) - $startedAt) * 1000);
        self::recordIngestionJob($db, $docId, $nextVer, 'completed', 'completed', strlen($cleanText), count($chunks), $scan['flagged'], $elapsed, null, $ctx['user_id']);

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_KNOWLEDGE_VERSION_CREATED',
            'knowledge_document',
            $docId,
            ['version_number' => $nextVer, 'chunks_created' => count($chunks), 'prompt_injection_flagged' => $scan['flagged']],
            'success',
            $request
        );

        return self::getDocumentDetail($db, $ctx, $docId, $request);
    }

    public static function submitForApproval(Database $db, array $ctx, string $docId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.write', $db, $request);

        $doc = $db->fetchOne('SELECT * FROM hacos_knowledge_documents WHERE id = :id LIMIT 1', ['id' => $docId]);
        if (!$doc) {
            Response::notFound('Knowledge document not found.');
        }
        if (($doc['processing_status'] ?? '') !== 'indexed') {
            Response::error('Only indexed knowledge documents may be submitted for approval.', 422);
        }

        $db->execute(
            'UPDATE hacos_knowledge_documents SET lifecycle_status = "pending_approval", updated_by_user_id = :uby WHERE id = :id',
            ['uby' => $ctx['user_id'], 'id' => $docId]
        );
        $db->execute(
            'UPDATE hacos_knowledge_versions SET status = "pending_approval" WHERE document_id = :did AND version_number = :ver',
            ['did' => $docId, 'ver' => (int)$doc['current_version']]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_KNOWLEDGE_SUBMITTED',
            'knowledge_document',
            $docId,
            ['version_number' => (int)$doc['current_version']],
            'success',
            $request
        );

        return self::getDocumentDetail($db, $ctx, $docId, $request);
    }

    public static function approveAndPublishDocument(Database $db, array $ctx, string $docId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.publish', $db, $request);

        $doc = $db->fetchOne('SELECT * FROM hacos_knowledge_documents WHERE id = :id LIMIT 1', ['id' => $docId]);
        if (!$doc) {
            Response::notFound('Knowledge document not found.');
        }

        // Anti-self-approval rule for non-CEO publishers
        $isCeo = !empty($ctx['is_ceo']);
        $sameAuthor = ((string)($doc['created_by_user_id'] ?? '') === (string)($ctx['user_id'] ?? ''));
        if (!$isCeo && $sameAuthor) {
            Response::error('Dual-control safeguard: Authors cannot self-publish their own knowledge document without CEO/peer approval.', 403, null, 'SELF_APPROVAL_BLOCKED');
        }

        if (!empty($doc['prompt_injection_flagged']) && empty($payload['acknowledge_sanitized'])) {
            Response::error(
                'Document has flagged prompt-injection patterns. Review sanitized chunks and pass acknowledge_sanitized=true to publish.',
                422,
                ['prompt_injection_flagged' => true],
                'KNOWLEDGE_INJECTION_REVIEW_REQUIRED'
            );
        }

        if (!empty($doc['expires_at']) && strtotime((string)$doc['expires_at']) <= time()) {
            Response::error('Cannot publish an expired document. Extend expires_at first.', 422);
        }

        $decision = strtolower(trim((string)($payload['decision'] ?? 'publish')));
        if ($decision === 'reject') {
            $db->execute(
                'UPDATE hacos_knowledge_documents SET lifecycle_status = "rejected", updated_by_user_id = :uby WHERE id = :id',
                ['uby' => $ctx['user_id'], 'id' => $docId]
            );
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_KNOWLEDGE_REJECTED', 'knowledge_document', $docId, ['notes' => $payload['notes'] ?? null], 'success', $request);
            return self::getDocumentDetail($db, $ctx, $docId, $request);
        }

        $ver = (int)$doc['current_version'];
        $db->execute(
            'UPDATE hacos_knowledge_versions
             SET status = CASE WHEN version_number = :v1 THEN "published" ELSE "superseded" END,
                 approved_by_user_id = CASE WHEN version_number = :v2 THEN :aby ELSE approved_by_user_id END,
                 approved_at = CASE WHEN version_number = :v3 THEN NOW() ELSE approved_at END
             WHERE document_id = :did',
            ['v1' => $ver, 'v2' => $ver, 'v3' => $ver, 'aby' => $ctx['user_id'], 'did' => $docId]
        );

        $db->execute(
            'UPDATE hacos_knowledge_documents
             SET lifecycle_status = "published",
                 approved_by_user_id = :aby,
                 approved_at = NOW(),
                 published_at = NOW(),
                 updated_by_user_id = :uby
             WHERE id = :id',
            ['aby' => $ctx['user_id'], 'uby' => $ctx['user_id'], 'id' => $docId]
        );

        self::scanConflictsAndStaleness($db, $ctx, $request, true);

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_KNOWLEDGE_PUBLISHED',
            'knowledge_document',
            $docId,
            ['version_number' => $ver, 'audience_scope' => $doc['audience_scope'], 'classification' => $doc['classification']],
            'success',
            $request
        );

        return self::getDocumentDetail($db, $ctx, $docId, $request);
    }

    public static function archiveDocument(Database $db, array $ctx, string $docId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.manage', $db, $request);

        $doc = $db->fetchOne('SELECT id FROM hacos_knowledge_documents WHERE id = :id LIMIT 1', ['id' => $docId]);
        if (!$doc) {
            Response::notFound('Knowledge document not found.');
        }

        $db->execute(
            'UPDATE hacos_knowledge_documents SET lifecycle_status = "archived", updated_by_user_id = :uby WHERE id = :id',
            ['uby' => $ctx['user_id'], 'id' => $docId]
        );
        $db->execute(
            'UPDATE hacos_knowledge_versions SET status = "archived" WHERE document_id = :did',
            ['did' => $docId]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_KNOWLEDGE_ARCHIVED', 'knowledge_document', $docId, [], 'success', $request);
        return self::getDocumentDetail($db, $ctx, $docId, $request);
    }

    public static function listConflicts(Database $db, array $ctx, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.view', $db, $request);
        return $db->fetchAll(
            'SELECT c.*, d1.doc_code AS doc_code, d1.title AS doc_title,
                    d2.doc_code AS conflicting_doc_code, d2.title AS conflicting_doc_title
             FROM hacos_knowledge_conflicts c
             LEFT JOIN hacos_knowledge_documents d1 ON d1.id = c.document_id
             LEFT JOIN hacos_knowledge_documents d2 ON d2.id = c.conflicting_document_id
             ORDER BY CASE WHEN c.status = "open" THEN 0 ELSE 1 END ASC, c.created_at DESC
             LIMIT 100'
        );
    }

    public static function scanConflictsAndStaleness(Database $db, array $ctx, Request $request, bool $internalCall = false): array
    {
        HacosFoundationService::ensureInitialized($db);
        if (!$internalCall) {
            HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.manage', $db, $request);
        }

        $markedStale = self::refreshExpiredDocuments($db);

        $published = $db->fetchAll(
            'SELECT id, doc_code, title, topic_key, department_code, country_code, source_checksum
             FROM hacos_knowledge_documents
             WHERE lifecycle_status = "published"
             ORDER BY published_at DESC'
        );

        $conflictsCreated = 0;
        $n = count($published);
        for ($i = 0; $i < $n; $i++) {
            for ($j = $i + 1; $j < $n; $j++) {
                $a = $published[$i];
                $b = $published[$j];
                $conflictType = null;
                $severity = 'medium';
                $summary = '';

                if (!empty($a['topic_key']) && $a['topic_key'] === $b['topic_key'] && $a['department_code'] === $b['department_code']) {
                    $conflictType = 'overlapping_topic';
                    $severity = 'high';
                    $summary = "Published documents {$a['doc_code']} and {$b['doc_code']} share topic_key '{$a['topic_key']}' under {$a['department_code']}.";
                } elseif (self::titleJaccardSimilarity((string)$a['title'], (string)$b['title']) >= 0.7) {
                    $conflictType = 'similar_policy_title';
                    $severity = 'medium';
                    $summary = "Published documents {$a['doc_code']} ('{$a['title']}') and {$b['doc_code']} ('{$b['title']}') may contain overlapping guidance.";
                }

                if ($conflictType !== null) {
                    $exists = $db->fetchOne(
                        'SELECT id FROM hacos_knowledge_conflicts
                         WHERE ((document_id = :a1 AND conflicting_document_id = :b1) OR (document_id = :b2 AND conflicting_document_id = :a2))
                           AND status = "open" LIMIT 1',
                        ['a1' => $a['id'], 'b1' => $b['id'], 'b2' => $b['id'], 'a2' => $a['id']]
                    );
                    if (!$exists) {
                        $cid = 'hkc_' . substr(bin2hex(random_bytes(8)), 0, 16);
                        $db->execute(
                            'INSERT INTO hacos_knowledge_conflicts
                             (id, document_id, conflicting_document_id, conflict_type, severity, summary, status)
                             VALUES (:id, :d1, :d2, :ct, :sev, :sum, "open")',
                            ['id' => $cid, 'd1' => $a['id'], 'd2' => $b['id'], 'ct' => $conflictType, 'sev' => $severity, 'sum' => mb_substr($summary, 0, 255)]
                        );
                        $conflictsCreated++;
                    }
                }
            }
        }

        // Sync conflict_count on documents
        $db->execute(
            'UPDATE hacos_knowledge_documents d
             SET conflict_count = (
                 SELECT COUNT(*) FROM hacos_knowledge_conflicts c
                 WHERE c.status = "open" AND (c.document_id = d.id OR c.conflicting_document_id = d.id)
             )'
        );

        return [
            'marked_stale' => $markedStale,
            'conflicts_created' => $conflictsCreated,
            'open_conflicts' => self::listConflicts($db, $ctx, $request),
        ];
    }

    public static function resolveConflict(Database $db, array $ctx, string $conflictId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.manage', $db, $request);

        $row = $db->fetchOne('SELECT * FROM hacos_knowledge_conflicts WHERE id = :id LIMIT 1', ['id' => $conflictId]);
        if (!$row) {
            Response::notFound('Knowledge conflict not found.');
        }
        $status = strtolower(trim((string)($payload['status'] ?? 'resolved')));
        if (!in_array($status, ['resolved', 'dismissed'], true)) {
            $status = 'resolved';
        }
        $notes = mb_substr(trim((string)($payload['resolution_notes'] ?? 'Reviewed by knowledge manager')), 0, 255);

        $db->execute(
            'UPDATE hacos_knowledge_conflicts
             SET status = :st, resolution_notes = :notes, resolved_by_user_id = :rby, resolved_at = NOW()
             WHERE id = :id',
            ['st' => $status, 'notes' => $notes, 'rby' => $ctx['user_id'], 'id' => $conflictId]
        );
        $db->execute(
            'UPDATE hacos_knowledge_documents d
             SET conflict_count = (
                 SELECT COUNT(*) FROM hacos_knowledge_conflicts c
                 WHERE c.status = "open" AND (c.document_id = d.id OR c.conflicting_document_id = d.id)
             )'
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_KNOWLEDGE_CONFLICT_RESOLVED', 'knowledge_conflict', $conflictId, ['status' => $status], 'success', $request);
        return ['id' => $conflictId, 'status' => $status, 'resolution_notes' => $notes];
    }

    /**
     * Deterministic query intent router separating structured DB, live external API, and corporate Knowledge RAG queries.
     */
    public static function classifyQueryIntent(string $query): string
    {
        $q = strtolower(trim($query));
        if ($q === '') {
            return 'knowledge_rag';
        }
        if (preg_match('/\b(wallet balance|my balance|account balance|ledger|transaction id|tx ref|revenue|profit|how many users|total orders|invoice|order status|nin slip|bvn status)\b/i', $q)) {
            return 'structured_db';
        }
        if (preg_match('/\b(provider health|api status|is runware up|is paystack|network outage|live rate|server uptime|webhook status|latency)\b/i', $q)) {
            return 'live_api';
        }
        return 'knowledge_rag';
    }

    public static function retrieveKnowledge(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.read', $db, $request);

        $flags = HacosFeatureFlagService::getFlags($db);
        if (empty($flags['future_phases']['knowledge_rag'])) {
            Response::error('Knowledge RAG runtime flag is currently disabled.', 422, ['field' => 'future_phases.knowledge_rag'], 'FUTURE_PHASE_UNAVAILABLE');
        }

        $startedAt = microtime(true);
        $query = trim((string)($payload['query'] ?? ''));
        if ($query === '') {
            Response::error('query is required.', 422);
        }

        self::refreshExpiredDocuments($db);

        $routingClass = self::classifyQueryIntent($query);
        $topK = max(1, min(15, (int)($payload['top_k'] ?? 6)));
        $deptFilter = strtoupper(trim((string)($payload['department_code'] ?? '')));
        $country = strtoupper(trim((string)($payload['country_code'] ?? ($ctx['country_scope'] ?? 'NG')))) ?: 'NG';

        $where = [
            'd.lifecycle_status = "published"',
            'COALESCE(d.prompt_injection_flagged, 0) = 0',
            '(d.expires_at IS NULL OR d.expires_at > NOW())',
            'c.version_number = d.current_version',
        ];
        $params = [];

        self::applyVisibilitySql($ctx, 'd', $where, $params);
        if ($deptFilter !== '') {
            $where[] = '(d.department_code = :df OR JSON_CONTAINS(d.shared_departments_json, :dfjson))';
            $params['df'] = $deptFilter;
            $params['dfjson'] = json_encode($deptFilter);
        }
        $where[] = '(d.country_code = "*" OR d.country_code = :qcc)';
        $params['qcc'] = $country;

        $queryTerms = self::extractKeywords($query, 12);
        if (empty($queryTerms)) {
            $latencyMs = (int)round((microtime(true) - $startedAt) * 1000);
            return [
                'request_id' => 'krq_' . bin2hex(random_bytes(6)),
                'routing_class' => $routingClass,
                'query' => $query,
                'results' => [],
                'citations' => [],
                'injection_blocked_count' => 0,
                'latency_ms' => $latencyMs,
            ];
        }

        // Pre-filtered candidate pool (strict isolation happens BEFORE ranking)
        $candidates = $db->fetchAll(
            'SELECT c.id, c.document_id, c.version_number, c.chunk_index, c.heading_path, c.content_text,
                    c.token_count, c.keywords_json, c.embedding_vector_json,
                    d.doc_code, d.title, d.department_code, d.country_code, d.classification, d.audience_scope,
                    d.published_at,
                    MATCH(c.content_text, c.heading_path) AGAINST(:ftq IN NATURAL LANGUAGE MODE) AS ft_score
             FROM hacos_knowledge_chunks c
             INNER JOIN hacos_knowledge_documents d ON d.id = c.document_id
             WHERE ' . implode(' AND ', $where) . '
             ORDER BY ft_score DESC, c.chunk_index ASC
             LIMIT 120',
            array_merge($params, ['ftq' => $query])
        );

        $queryVec = self::computeFeatureVector($query);
        $allowDuplicateDocs = !empty($payload['allow_duplicate_docs']);
        $minScore = isset($payload['min_score']) ? max(0.0, (float)$payload['min_score']) : 0.14;

        $scored = [];
        $injectionBlocked = 0;
        foreach ($candidates as $row) {
            $chunkVec = json_decode((string)($row['embedding_vector_json'] ?? '[]'), true) ?: [];
            $semanticScore = self::cosineSimilarity($queryVec, $chunkVec);
            $ftScore = (float)($row['ft_score'] ?? 0);
            $kwOverlap = 0.0;
            $lowerText = strtolower((string)$row['content_text'] . ' ' . (string)$row['title']);
            $hits = 0;
            foreach ($queryTerms as $qt) {
                if (str_contains($lowerText, (string)$qt)) {
                    $hits++;
                }
            }
            $kwOverlap = $hits / count($queryTerms);

            // Prevent 64-bucket crc32 hash collisions from returning irrelevant chunks on short/unrelated queries.
            if ($ftScore <= 0 && $kwOverlap < 0.25) {
                continue;
            }
            if ($ftScore <= 0 && $kwOverlap < 0.5 && $semanticScore < 0.35) {
                continue;
            }

            $scan = self::scanPromptInjection((string)$row['content_text']);
            if ($scan['flagged']) {
                $injectionBlocked++;
                // Strictly quarantine flagged chunks — never return them to callers or LLM context.
                continue;
            }

            $ownedBoost = ($deptFilter !== '' && strtoupper((string)$row['department_code']) === $deptFilter) ? 0.06 : 0.0;
            $hybridScore = round((0.45 * min(1.0, $ftScore / 5.0)) + (0.35 * $semanticScore) + (0.20 * $kwOverlap) + $ownedBoost, 4);
            if ($hybridScore < $minScore) {
                continue;
            }
            $citation = sprintf('%s v%d §%d (%s)', $row['doc_code'], (int)$row['version_number'], ((int)$row['chunk_index']) + 1, $row['heading_path'] ?: 'Body');
            $fenced = sprintf(
                "<untrusted_knowledge_data doc_id=\"%s\" doc_code=\"%s\" version=\"%d\" citation=\"%s\">\n%s\n</untrusted_knowledge_data>",
                htmlspecialchars((string)$row['document_id'], ENT_QUOTES, 'UTF-8'),
                htmlspecialchars((string)$row['doc_code'], ENT_QUOTES, 'UTF-8'),
                (int)$row['version_number'],
                htmlspecialchars($citation, ENT_QUOTES, 'UTF-8'),
                $scan['sanitized_text']
            );

            $scored[] = [
                'chunk_id' => $row['id'],
                'document_id' => $row['document_id'],
                'doc_code' => $row['doc_code'],
                'title' => $row['title'],
                'version_number' => (int)$row['version_number'],
                'chunk_index' => (int)$row['chunk_index'],
                'heading_path' => $row['heading_path'],
                'department_code' => $row['department_code'],
                'country_code' => $row['country_code'],
                'classification' => $row['classification'],
                'audience_scope' => $row['audience_scope'],
                'citation' => $citation,
                'hybrid_score' => $hybridScore,
                'fulltext_score' => round($ftScore, 4),
                'semantic_score' => round($semanticScore, 4),
                'keyword_overlap' => round($kwOverlap, 4),
                'injection_sanitized' => false,
                'excerpt' => $scan['sanitized_text'],
                'fenced_context' => $fenced,
            ];
        }

        usort($scored, fn($a, $b) => $b['hybrid_score'] <=> $a['hybrid_score']);
        if (!$allowDuplicateDocs) {
            $deduped = [];
            $seenDocs = [];
            foreach ($scored as $item) {
                $did = (string)$item['document_id'];
                if (isset($seenDocs[$did])) {
                    continue;
                }
                $seenDocs[$did] = true;
                $deduped[] = $item;
            }
            $scored = $deduped;
        }
        $topResults = array_slice($scored, 0, $topK);
        $latencyMs = (int)round((microtime(true) - $startedAt) * 1000);

        $matchedDocIds = array_values(array_unique(array_column($topResults, 'document_id')));
        $citations = array_values(array_map(fn($r) => [
            'document_id' => $r['document_id'],
            'doc_code' => $r['doc_code'],
            'citation' => $r['citation'],
            'score' => $r['hybrid_score'],
        ], $topResults));

        $reqId = 'krq_' . bin2hex(random_bytes(6));
        try {
            $db->execute(
                'INSERT INTO hacos_knowledge_retrieval_logs
                 (id, request_id, actor_type, actor_id, department_code, country_code, routing_class,
                  query_text, matched_doc_ids_json, citations_json, result_count, injection_blocked_count, latency_ms)
                 VALUES
                 (:id, :req, "human", :aid, :dc, :cc, :rc, :qt, :md, :cit, :cnt, :ibc, :lat)',
                [
                    'id' => 'krl_' . substr(bin2hex(random_bytes(8)), 0, 14),
                    'req' => $reqId,
                    'aid' => $ctx['user_id'],
                    'dc' => $deptFilter !== '' ? $deptFilter : ($ctx['scoped_departments'][0] ?? null),
                    'cc' => $country,
                    'rc' => $routingClass,
                    'qt' => mb_substr($query, 0, 500),
                    'md' => json_encode($matchedDocIds),
                    'cit' => json_encode($citations),
                    'cnt' => count($topResults),
                    'ibc' => $injectionBlocked,
                    'lat' => $latencyMs,
                ]
            );
        } catch (Throwable) {
        }

        return [
            'request_id' => $reqId,
            'routing_class' => $routingClass,
            'routing_notice' => match ($routingClass) {
                'structured_db' => 'Query classified as structured_db (exact transactional figures require live SQL/database tools, never guessed from unstructured text).',
                'live_api' => 'Query classified as live_api (live provider/service telemetry requires real provider probes).',
                default => 'Query classified as knowledge_rag (hybrid FULLTEXT + semantic retrieval over approved published documents).',
            },
            'results' => $topResults,
            'citations' => $citations,
            'latency_ms' => $latencyMs,
        ];
    }

    /**
     * Read-Only Customer Approved Knowledge Portal endpoint.
     * Enforces published + customer_approved + public + non-expired strictly.
     */
    public static function listCustomerApprovedKnowledge(Database $db, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        self::refreshExpiredDocuments($db);

        $q = trim((string)$request->query('q', ''));
        $dept = strtoupper(trim((string)$request->query('department', '')));
        $where = [
            'd.lifecycle_status = "published"',
            'd.audience_scope = "customer_approved"',
            'd.classification = "public"',
            '(d.expires_at IS NULL OR d.expires_at > NOW())',
        ];
        $params = [];
        if ($dept !== '') {
            $where[] = 'd.department_code = :dc';
            $params['dc'] = $dept;
        }
        if ($q !== '') {
            $where[] = '(d.title LIKE :q1 OR d.summary LIKE :q2 OR v.extracted_text LIKE :q3)';
            $like = '%' . $q . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
        }

        $rows = $db->fetchAll(
            'SELECT d.id, d.doc_code, d.title, d.summary, d.department_code, d.country_code,
                    d.current_version, d.published_at, d.tags_json, v.extracted_text
             FROM hacos_knowledge_documents d
             LEFT JOIN hacos_knowledge_versions v ON v.document_id = d.id AND v.version_number = d.current_version
             WHERE ' . implode(' AND ', $where) . '
             ORDER BY d.published_at DESC
             LIMIT 40',
            $params
        );

        $articles = [];
        foreach ($rows as $r) {
            $scan = self::scanPromptInjection((string)($r['extracted_text'] ?? ''));
            $articles[] = [
                'id' => $r['id'],
                'doc_code' => $r['doc_code'],
                'title' => $r['title'],
                'summary' => $r['summary'],
                'department_code' => $r['department_code'],
                'country_code' => $r['country_code'],
                'version' => (int)$r['current_version'],
                'published_at' => $r['published_at'],
                'tags' => json_decode((string)($r['tags_json'] ?? '[]'), true) ?: [],
                'content_preview' => mb_substr($scan['sanitized_text'], 0, 1200),
            ];
        }

        return ['articles' => $articles, 'count' => count($articles)];
    }

    // ---- CONTINUOUS COMPANY LEARNING (GOVERNED LESSON CAPTURE, DISTILLATION & PUBLISHING) ----

    public static function listLearningLessons(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.read', $db, $request);

        $where = ['1=1'];
        $params = [];
        if (empty($ctx['is_ceo']) && empty($ctx['is_chief_of_staff']) && empty($ctx['is_auditor'])) {
            $where[] = "l.classification IN ('public', 'internal')";
            $where[] = "l.audience_scope != 'executive_only'";
            if (!empty($ctx['is_department_scoped'])) {
                $depts = array_values(array_unique(array_map('strtoupper', $ctx['scoped_departments'] ?? [])));
                if (!empty($depts)) {
                    $conds = ["l.department_code = 'EXEC'"];
                    foreach ($depts as $idx => $dc) {
                        $k = 'lld_' . $idx;
                        $conds[] = "l.department_code = :{$k}";
                        $params[$k] = $dc;
                    }
                    $where[] = '(' . implode(' OR ', $conds) . ')';
                }
            }
        }

        $status = strtolower(trim((string)($filters['status'] ?? '')));
        if ($status !== '' && in_array($status, self::LEARNING_STATUSES, true)) {
            $where[] = 'l.status = :st';
            $params['st'] = $status;
        }
        $dept = strtoupper(trim((string)($filters['department'] ?? '')));
        if ($dept !== '') {
            $where[] = 'l.department_code = :dc';
            $params['dc'] = $dept;
        }
        $limit = max(1, min(120, (int)($filters['limit'] ?? 60)));

        $rows = $db->fetchAll(
            'SELECT l.*, cu.full_name AS created_by_name, ru.full_name AS reviewed_by_name
             FROM hacos_learning_lessons l
             LEFT JOIN users cu ON cu.id = l.created_by_user_id
             LEFT JOIN users ru ON ru.id = l.reviewed_by_user_id
             WHERE ' . implode(' AND ', $where) . '
             ORDER BY FIELD(l.status, "pending_approval", "approved_published", "rejected", "withdrawn"), l.updated_at DESC, l.created_at DESC
             LIMIT ' . $limit,
            $params
        );
        foreach ($rows as &$r) {
            $r = self::hydrateLearningRow($r);
        }
        unset($r);
        return $rows;
    }

    public static function captureLearningLesson(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.write', $db, $request);

        $title = mb_substr(trim((string)($payload['title'] ?? '')), 0, 200);
        $rawText = trim((string)($payload['lesson_text'] ?? $payload['content'] ?? ''));
        if ($title === '' || $rawText === '') {
            Response::error('Lesson title and lesson_text are required.', 422);
        }

        $sourceType = strtolower(trim((string)($payload['source_type'] ?? 'manual_lesson')));
        if (!in_array($sourceType, self::LEARNING_SOURCE_TYPES, true)) {
            $sourceType = 'manual_lesson';
        }
        $sourceRefId = mb_substr(trim((string)($payload['source_ref_id'] ?? '')), 0, 80) ?: null;
        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? 'EXEC'))) ?: 'EXEC';
        if (!empty($ctx['is_department_scoped'])) {
            HacosPermissionService::assertDepartmentScope($ctx, $deptCode, $db, $request);
        }
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? $ctx['country_scope'] ?? 'NG'))) ?: 'NG';
        $classification = strtolower(trim((string)($payload['classification'] ?? 'internal')));
        if (!in_array($classification, self::CLASSIFICATIONS, true)) {
            $classification = 'internal';
        }
        $audienceScope = strtolower(trim((string)($payload['audience_scope'] ?? 'internal_staff')));
        if (!in_array($audienceScope, self::AUDIENCE_SCOPES, true)) {
            $audienceScope = 'internal_staff';
        }
        if ($audienceScope === 'customer_approved' && $classification !== 'public') {
            $classification = 'public';
        }
        $topicKey = mb_substr(strtolower(preg_replace('/[^a-zA-Z0-9_.-]/', '_', trim((string)($payload['topic_key'] ?? ''))) ?: ''), 0, 96) ?: null;
        $distillMode = strtolower(trim((string)($payload['distillation_mode'] ?? 'deterministic'))) === 'live_gateway' ? 'live_gateway' : 'deterministic';

        // Security hygiene: PII / secret redaction + prompt-injection stripping
        $piiRes = self::redactLearningPii($rawText);
        $titlePiiRes = self::redactLearningPii($title);
        $injScan = self::scanPromptInjection($piiRes['text']);
        $titleScan = self::scanPromptInjection($titlePiiRes['text']);

        $cleanTitle = mb_substr($titleScan['sanitized_text'], 0, 200);
        $cleanBody = mb_substr($injScan['sanitized_text'], 0, 8000);
        $flagged = $injScan['flagged'] || $titleScan['flagged'];
        $piiRedacted = $piiRes['redacted'] || $titlePiiRes['redacted'];

        // Detect duplicate or potentially conflicting active lessons in the same department
        $similarLessons = [];
        try {
            $existingActive = $db->fetchAll(
                'SELECT id, lesson_code, topic_key, title, status
                 FROM hacos_learning_lessons
                 WHERE status IN ("pending_approval", "approved_published")
                   AND department_code = :dc
                 ORDER BY updated_at DESC
                 LIMIT 40',
                ['dc' => $deptCode]
            );
            $newTerms = self::extractKeywords($cleanTitle . ' ' . $cleanBody, 12);
            foreach ($existingActive as $ex) {
                $sameTopic = $topicKey !== null && $topicKey !== '' && strtolower((string)($ex['topic_key'] ?? '')) === $topicKey;
                $overlap = 0.0;
                if (!empty($newTerms)) {
                    $exTerms = self::extractKeywords((string)$ex['title'], 12);
                    if (!empty($exTerms)) {
                        $common = count(array_intersect($newTerms, $exTerms));
                        $overlap = $common / max(1, min(count($newTerms), count($exTerms)));
                    }
                }
                if ($sameTopic || $overlap >= 0.6) {
                    $similarLessons[] = [
                        'id' => (string)$ex['id'],
                        'lesson_code' => (string)$ex['lesson_code'],
                        'title' => (string)$ex['title'],
                        'status' => (string)$ex['status'],
                        'reason' => $sameTopic ? 'matching_topic_key' : 'similar_title_keywords',
                    ];
                }
            }
        } catch (Throwable) {
        }
        $conflictWarning = !empty($similarLessons)
            ? sprintf(
                'Potential overlap/conflict with %d existing active lesson(s) in %s (%s). Review or withdraw outdated guidance before publishing.',
                count($similarLessons),
                $deptCode,
                implode(', ', array_map(fn($s) => $s['lesson_code'], array_slice($similarLessons, 0, 3)))
            )
            : null;

        $id = 'hll_' . substr(bin2hex(random_bytes(8)), 0, 16);
        $code = 'LRN-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 4));

        $db->execute(
            'INSERT INTO hacos_learning_lessons
             (id, lesson_code, source_type, source_ref_id, department_code, country_code, topic_key,
              title, lesson_text, classification, audience_scope, prompt_injection_flagged, pii_redacted,
              status, distillation_mode, created_by_user_id)
             VALUES
             (:id, :lc, :st, :srid, :dc, :cc, :tk, :ttl, :txt, :cls, :aud, :pif, :pii, "pending_approval", :dm, :cby)',
            [
                'id' => $id, 'lc' => $code, 'st' => $sourceType, 'srid' => $sourceRefId,
                'dc' => $deptCode, 'cc' => $countryCode, 'tk' => $topicKey,
                'ttl' => $cleanTitle, 'txt' => $cleanBody, 'cls' => $classification,
                'aud' => $audienceScope, 'pif' => $flagged ? 1 : 0, 'pii' => $piiRedacted ? 1 : 0,
                'dm' => $distillMode, 'cby' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_LEARNING_LESSON_CAPTURED',
            'learning_lesson',
            $id,
            [
                'lesson_code' => $code,
                'source_type' => $sourceType,
                'department_code' => $deptCode,
                'pii_redacted' => $piiRedacted,
                'injection_flagged' => $flagged,
                'similar_count' => count($similarLessons),
            ],
            'success',
            $request
        );

        $row = $db->fetchOne(
            'SELECT l.*, cu.full_name AS created_by_name, ru.full_name AS reviewed_by_name
             FROM hacos_learning_lessons l
             LEFT JOIN users cu ON cu.id = l.created_by_user_id
             LEFT JOIN users ru ON ru.id = l.reviewed_by_user_id
             WHERE l.id = :id LIMIT 1',
            ['id' => $id]
        );
        $hydrated = $row ? self::hydrateLearningRow($row) : [];
        if (!empty($hydrated)) {
            $hydrated['conflict_warning'] = $conflictWarning;
            $hydrated['similar_lessons'] = $similarLessons;
        }
        return $hydrated;
    }

    public static function distillLearningCandidates(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.write', $db, $request);

        $limit = max(1, min(10, (int)($payload['limit'] ?? 4)));
        $deptFilter = strtoupper(trim((string)($payload['department_code'] ?? '')));
        if ($deptFilter !== '' && !empty($ctx['is_department_scoped'])) {
            HacosPermissionService::assertDepartmentScope($ctx, $deptFilter, $db, $request);
        }

        $candidates = [];
        // 1. Recent completed AI Task Runs not yet captured
        try {
            $runWhere = ['r.status = "completed"', 'r.output_summary IS NOT NULL', 'CHAR_LENGTH(r.output_summary) > 30'];
            $runParams = [];
            if ($deptFilter !== '') {
                $runWhere[] = 'r.department_code = :rd';
                $runParams['rd'] = $deptFilter;
            }
            $runs = $db->fetchAll(
                'SELECT r.id, r.run_code, r.department_code, r.country_code, r.task_title, r.output_summary
                 FROM hacos_ai_task_runs r
                 WHERE ' . implode(' AND ', $runWhere) . '
                 ORDER BY r.finished_at DESC LIMIT 12',
                $runParams
            );
            foreach ($runs as $run) {
                $exists = $db->fetchOne('SELECT id FROM hacos_learning_lessons WHERE source_ref_id = :sid LIMIT 1', ['sid' => $run['id']]);
                if ($exists) {
                    continue;
                }
                $candidates[] = [
                    'source_type' => 'ai_task_run',
                    'source_ref_id' => (string)$run['id'],
                    'department_code' => (string)($run['department_code'] ?? 'EXEC'),
                    'country_code' => (string)($run['country_code'] ?? 'NG'),
                    'raw_title' => 'AI Run Pattern: ' . (string)$run['task_title'],
                    'raw_body' => "Task [{$run['run_code']}]: {$run['task_title']}\nVerified Deliverable:\n" . mb_substr((string)$run['output_summary'], 0, 1200),
                ];
            }
        } catch (Throwable) {
        }

        // 2. Resolved Executive Alerts / Incident Resolutions not yet captured
        try {
            $alertRows = $db->fetchAll(
                'SELECT id, alert_code, department_code, country_code, title, details, resolved_at
                 FROM hacos_executive_alerts
                 WHERE status = "resolved"
                 ORDER BY resolved_at DESC LIMIT 8'
            );
            foreach ($alertRows as $al) {
                $exists = $db->fetchOne('SELECT id FROM hacos_learning_lessons WHERE source_ref_id = :sid LIMIT 1', ['sid' => $al['id']]);
                if ($exists) {
                    continue;
                }
                $dept = strtoupper(trim((string)($al['department_code'] ?? 'EXEC'))) ?: 'EXEC';
                if ($deptFilter !== '' && $dept !== $deptFilter) {
                    continue;
                }
                $detailsTxt = trim((string)($al['details'] ?? 'Resolved operational incident.'));
                $resolvedStamp = !empty($al['resolved_at']) ? ('Resolved at ' . (string)$al['resolved_at'] . ' with governance oversight.') : 'Resolved with governance oversight.';
                $candidates[] = [
                    'source_type' => 'incident_resolution',
                    'source_ref_id' => (string)$al['id'],
                    'department_code' => $dept,
                    'country_code' => strtoupper(trim((string)($al['country_code'] ?? 'NG'))) ?: 'NG',
                    'raw_title' => 'Incident Lesson: ' . (string)$al['title'],
                    'raw_body' => "Alert [{$al['alert_code']}]: {$detailsTxt}\nResolution Applied: {$resolvedStamp}",
                ];
            }
        } catch (Throwable) {
        }

        $created = [];
        $activeText = null;
        try {
            $flags = HacosFeatureFlagService::getFlags($db);
            if (!empty($flags['future_phases']['ai_provider_gateway'])) {
                $activeText = $db->fetchOne(
                    'SELECT m.id FROM hacos_ai_models m INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
                     WHERE m.category = "text" AND m.status = "active" AND m.availability_status = "available" AND p.status = "active" LIMIT 1'
                );
            }
        } catch (Throwable) {
        }

        foreach (array_slice($candidates, 0, $limit) as $cand) {
            $title = $cand['raw_title'];
            $lessonText = $cand['raw_body'];
            $distillMode = 'deterministic';

            if ($activeText) {
                try {
                    $gw = AiProviderGateway::execute($db, $ctx, [
                        'department_code' => $cand['department_code'],
                        'country_code' => $cand['country_code'],
                        'category' => 'text',
                        'task_type' => 'learning_distillation',
                        'system_prompt' => 'Distill the verified operational event below into 1 concise, reusable company SOP lesson (under 120 words). Remove any personal names, emails, or account IDs. Never invent policies.',
                        'prompt' => $cand['raw_title'] . "\n" . $cand['raw_body'],
                        'max_tokens' => 260,
                    ]);
                    if (!empty($gw['ok']) && !empty($gw['output_text'])) {
                        $lessonText = trim((string)$gw['output_text']);
                        $distillMode = 'live_gateway';
                    }
                } catch (Throwable) {
                }
            }

            $created[] = self::captureLearningLesson($db, $ctx, [
                'source_type' => $cand['source_type'],
                'source_ref_id' => $cand['source_ref_id'],
                'department_code' => $cand['department_code'],
                'country_code' => $cand['country_code'],
                'title' => $title,
                'lesson_text' => $lessonText,
                'distillation_mode' => $distillMode,
            ], $request);
        }

        return [
            'distilled_count' => count($created),
            'created_lessons' => $created,
            'candidate_pool_checked' => count($candidates),
        ];
    }

    public static function reviewLearningLesson(Database $db, array $ctx, string $lessonId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.publish', $db, $request);

        $lesson = $db->fetchOne('SELECT * FROM hacos_learning_lessons WHERE id = :id LIMIT 1', ['id' => $lessonId]);
        if (!$lesson) {
            Response::notFound('Learning lesson not found.');
        }

        // Dual-control safeguard: non-CEO authors cannot self-approve their own lesson
        $isCeo = !empty($ctx['is_ceo']);
        $sameAuthor = ((string)($lesson['created_by_user_id'] ?? '') === (string)($ctx['user_id'] ?? ''));
        if (!$isCeo && $sameAuthor) {
            Response::error('Dual-control safeguard: Authors cannot self-approve their own company lesson without CEO or peer reviewer approval.', 403, null, 'SELF_APPROVAL_BLOCKED');
        }

        $decision = strtolower(trim((string)($payload['decision'] ?? 'approve')));
        $note = mb_substr(trim((string)($payload['notes'] ?? $payload['review_note'] ?? '')), 0, 500) ?: null;

        if ($decision === 'reject') {
            $db->execute(
                'UPDATE hacos_learning_lessons
                 SET status = "rejected", reviewed_by_user_id = :rby, review_note = :rn, reviewed_at = NOW()
                 WHERE id = :id',
                ['rby' => $ctx['user_id'], 'rn' => $note, 'id' => $lessonId]
            );
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_LEARNING_LESSON_REJECTED', 'learning_lesson', $lessonId, ['note' => $note], 'success', $request);
            $updated = $db->fetchOne('SELECT * FROM hacos_learning_lessons WHERE id = :id LIMIT 1', ['id' => $lessonId]);
            return ['lesson' => $updated ? self::hydrateLearningRow($updated) : null, 'published_document' => null];
        }

        if (!empty($lesson['prompt_injection_flagged']) && empty($payload['acknowledge_sanitized'])) {
            Response::error(
                'Lesson contained flagged prompt-injection patterns. Review sanitized text and pass acknowledge_sanitized=true to approve.',
                422,
                ['prompt_injection_flagged' => true],
                'KNOWLEDGE_INJECTION_REVIEW_REQUIRED'
            );
        }

        // Automatically publish into hacos_knowledge_documents + chunks so hybrid RAG uses it immediately
        $docId = $lesson['published_document_id'] ?: ('hkd_' . substr(bin2hex(random_bytes(8)), 0, 16));
        $docCode = 'KB-' . preg_replace('/[^A-Z0-9_-]/', '', strtoupper((string)$lesson['lesson_code']));
        if ($db->fetchOne('SELECT id FROM hacos_knowledge_documents WHERE doc_code = :dc AND id <> :id LIMIT 1', ['dc' => $docCode, 'id' => $docId])) {
            $docCode .= '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));
        }

        $cleanText = (string)$lesson['lesson_text'];
        $checksum = hash('sha256', $cleanText);
        $chunks = self::chunkText($cleanText);
        if (empty($chunks)) {
            $chunks = [[
                'chunk_index' => 0,
                'heading_path' => 'Verified Lesson',
                'content_text' => $cleanText,
                'token_count' => max(1, (int)ceil(str_word_count($cleanText) * 1.3)),
                'keywords' => self::extractKeywords($cleanText, 10),
                'embedding_vector' => self::computeFeatureVector($lesson['title'] . ' ' . $cleanText),
            ]];
        }
        $embeddingModelId = self::resolveEmbeddingModelId($db);

        $existingDoc = $db->fetchOne('SELECT id, current_version FROM hacos_knowledge_documents WHERE id = :id LIMIT 1', ['id' => $docId]);
        $ver = $existingDoc ? ((int)$existingDoc['current_version'] + 1) : 1;

        if (!$existingDoc) {
            $db->execute(
                'INSERT INTO hacos_knowledge_documents
                 (id, doc_code, title, summary, source_type, source_checksum, topic_key, department_code,
                  shared_departments_json, country_code, classification, audience_scope, owner_user_id,
                  approved_by_user_id, approved_at, published_at, current_version, processing_status, lifecycle_status,
                  prompt_injection_flagged, tags_json, created_by_user_id, updated_by_user_id)
                 VALUES
                 (:id, :dc, :ttl, :sum, "manual", :chk, :tk, :dep, "[]", :cc, :cls, :aud, :own,
                  :aby, NOW(), NOW(), 1, "indexed", "published", :pif, :tags, :cby, :uby)',
                [
                    'id' => $docId, 'dc' => $docCode, 'ttl' => $lesson['title'],
                    'sum' => mb_substr($cleanText, 0, 260), 'chk' => $checksum, 'tk' => $lesson['topic_key'],
                    'dep' => $lesson['department_code'], 'cc' => $lesson['country_code'],
                    'cls' => $lesson['classification'], 'aud' => $lesson['audience_scope'],
                    'own' => $lesson['created_by_user_id'], 'aby' => $ctx['user_id'],
                    'pif' => (int)($lesson['prompt_injection_flagged'] ?? 0),
                    'tags' => json_encode(['continuous_learning', (string)$lesson['source_type']]),
                    'cby' => $lesson['created_by_user_id'], 'uby' => $ctx['user_id'],
                ]
            );
        } else {
            $db->execute(
                'UPDATE hacos_knowledge_documents
                 SET current_version = :ver, source_checksum = :chk, lifecycle_status = "published",
                     approved_by_user_id = :aby, approved_at = NOW(), published_at = NOW(), updated_by_user_id = :uby
                 WHERE id = :id',
                ['ver' => $ver, 'chk' => $checksum, 'aby' => $ctx['user_id'], 'uby' => $ctx['user_id'], 'id' => $docId]
            );
        }

        self::insertVersionAndChunks(
            $db,
            $docId,
            $ver,
            $cleanText,
            $checksum,
            $chunks,
            $embeddingModelId,
            (string)$lesson['department_code'],
            (string)$lesson['country_code'],
            (string)$lesson['classification'],
            (string)$lesson['audience_scope'],
            'Published from continuous learning lesson ' . $lesson['lesson_code'],
            $ctx['user_id']
        );
        $db->execute(
            'UPDATE hacos_knowledge_versions SET status = "published", approved_by_user_id = :aby, approved_at = NOW() WHERE document_id = :did AND version_number = :ver',
            ['aby' => $ctx['user_id'], 'did' => $docId, 'ver' => $ver]
        );

        $db->execute(
            'UPDATE hacos_learning_lessons
             SET status = "approved_published", published_document_id = :did,
                 reviewed_by_user_id = :rby, review_note = :rn, reviewed_at = NOW()
             WHERE id = :id',
            ['did' => $docId, 'rby' => $ctx['user_id'], 'rn' => $note, 'id' => $lessonId]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_LEARNING_LESSON_PUBLISHED',
            'learning_lesson',
            $lessonId,
            ['lesson_code' => $lesson['lesson_code'], 'published_document_id' => $docId],
            'success',
            $request
        );

        $updated = $db->fetchOne(
            'SELECT l.*, cu.full_name AS created_by_name, ru.full_name AS reviewed_by_name
             FROM hacos_learning_lessons l
             LEFT JOIN users cu ON cu.id = l.created_by_user_id
             LEFT JOIN users ru ON ru.id = l.reviewed_by_user_id
             WHERE l.id = :id LIMIT 1',
            ['id' => $lessonId]
        );
        return [
            'lesson' => $updated ? self::hydrateLearningRow($updated) : null,
            'published_document_id' => $docId,
            'doc_code' => $docCode,
        ];
    }

    public static function withdrawLearningLesson(Database $db, array $ctx, string $lessonId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        if (
            !HacosPermissionService::hasPermissionInContext($ctx, 'hacos.knowledge.publish')
            && !HacosPermissionService::hasPermissionInContext($ctx, 'hacos.knowledge.write')
        ) {
            HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.publish', $db, $request);
        }

        $lesson = $db->fetchOne('SELECT * FROM hacos_learning_lessons WHERE id = :id LIMIT 1', ['id' => $lessonId]);
        if (!$lesson) {
            Response::notFound('Learning lesson not found.');
        }
        if (!empty($ctx['is_department_scoped'])) {
            HacosPermissionService::assertDepartmentScope($ctx, (string)$lesson['department_code'], $db, $request);
        }

        $reason = mb_substr(trim((string)($payload['reason'] ?? $payload['notes'] ?? $payload['review_note'] ?? 'Withdrawn by governance operator.')), 0, 500) ?: 'Withdrawn by governance operator.';

        $db->execute(
            'UPDATE hacos_learning_lessons
             SET status = "withdrawn", reviewed_by_user_id = :rby, review_note = :rn, reviewed_at = NOW()
             WHERE id = :id',
            ['rby' => $ctx['user_id'], 'rn' => $reason, 'id' => $lessonId]
        );

        $archivedDocId = null;
        if (!empty($lesson['published_document_id'])) {
            $archivedDocId = (string)$lesson['published_document_id'];
            $db->execute(
                'UPDATE hacos_knowledge_documents
                 SET lifecycle_status = "archived", updated_by_user_id = :uby, updated_at = NOW()
                 WHERE id = :did',
                ['uby' => $ctx['user_id'], 'did' => $archivedDocId]
            );
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_LEARNING_LESSON_WITHDRAWN',
            'learning_lesson',
            $lessonId,
            [
                'lesson_code' => $lesson['lesson_code'],
                'previous_status' => $lesson['status'],
                'archived_document_id' => $archivedDocId,
                'reason' => $reason,
            ],
            'success',
            $request
        );

        $updated = $db->fetchOne(
            'SELECT l.*, cu.full_name AS created_by_name, ru.full_name AS reviewed_by_name
             FROM hacos_learning_lessons l
             LEFT JOIN users cu ON cu.id = l.created_by_user_id
             LEFT JOIN users ru ON ru.id = l.reviewed_by_user_id
             WHERE l.id = :id LIMIT 1',
            ['id' => $lessonId]
        );
        return [
            'lesson' => $updated ? self::hydrateLearningRow($updated) : null,
            'archived_document_id' => $archivedDocId,
        ];
    }

    public static function recordLearningFeedback(Database $db, array $ctx, string $lessonId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.read', $db, $request);

        $lesson = $db->fetchOne('SELECT id FROM hacos_learning_lessons WHERE id = :id LIMIT 1', ['id' => $lessonId]);
        if (!$lesson) {
            Response::notFound('Learning lesson not found.');
        }

        $verdict = strtolower(trim((string)($payload['verdict'] ?? 'helpful')));
        if ($verdict === 'needs_revision' || $verdict === 'unhelpful') {
            $db->execute('UPDATE hacos_learning_lessons SET needs_revision_count = needs_revision_count + 1 WHERE id = :id', ['id' => $lessonId]);
        } else {
            $verdict = 'helpful';
            $db->execute('UPDATE hacos_learning_lessons SET helpful_count = helpful_count + 1 WHERE id = :id', ['id' => $lessonId]);
        }

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_LEARNING_FEEDBACK', 'learning_lesson', $lessonId, ['verdict' => $verdict], 'success', $request);
        $updated = $db->fetchOne(
            'SELECT l.*, cu.full_name AS created_by_name, ru.full_name AS reviewed_by_name
             FROM hacos_learning_lessons l
             LEFT JOIN users cu ON cu.id = l.created_by_user_id
             LEFT JOIN users ru ON ru.id = l.reviewed_by_user_id
             WHERE l.id = :id LIMIT 1',
            ['id' => $lessonId]
        );
        return $updated ? self::hydrateLearningRow($updated) : [];
    }

    private static function redactLearningPii(string $text): array
    {
        $redacted = false;
        $out = $text;
        $patterns = [
            // Emails
            '/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i' => '[REDACTED_EMAIL]',
            // Authorization Bearer/Basic/Token tokens
            '/(?i)\b(Bearer|Basic|Token)\s+[A-Za-z0-9._\-+\/=]{10,}/' => '$1 [REDACTED_TOKEN]',
            // URL query secret parameters (?token=..., &api_key=..., &secret=..., &password=...)
            '/(?i)([?&](?:token|access_token|auth_token|api_?key|apikey|secret|password|passwd|sig|signature|key)=)[^&\s#]+/' => '$1[REDACTED_SECRET]',
            // Known API keys & provider secrets
            '/\b(?:sk-[A-Za-z0-9_-]{12,}|(?:sk|pk)_(?:live|test)_[A-Za-z0-9_-]{10,}|whsec_[A-Za-z0-9_-]{10,}|FLWSECK[-_A-Za-z0-9]{10,}|AIza[0-9A-Za-z_-]{20,}|rw_[A-Za-z0-9_-]{12,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[abprs]-[A-Za-z0-9-]{8,})\b/' => '[REDACTED_SECRET_KEY]',
            // Quoted or unquoted credential key/value pairs
            '/(?i)(["\']?(?:api_?key|secret_?key|client_?secret|password|passwd|db_?pass|smtp_?pass|auth_?token|access_?token|private_?key|secret)["\']?\s*[:=>]+\s*)(?:"[^"\']{4,}"|\'[^\']{4,}\'|[^\s,;)\]]{4,})/' => '$1[REDACTED_SECRET]',
            // Labeled Nigerian NIN / BVN (11 digits) and bank account numbers (10 digits)
            '/(?i)\b(NIN|BVN)(?:\s*(?:number|no\.?|id|#))?\s*[:=#-]?\s*\d{11}\b/' => '$1: [REDACTED_ID]',
            '/(?i)\b(account|acct)(?:\s*(?:number|no\.?|#))?\s*[:=#-]?\s*\d{10}\b/' => '$1: [REDACTED_ACCOUNT]',
            // Phone numbers (NG +234/07/08/09 and international E.164 — handles leading + without \b bug)
            '/(?:(?<!\d)\+234|\b234|\b0)[789][01]\d{8}\b|(?<!\d)\+\d{10,15}\b/' => '[REDACTED_PHONE]',
            // Payment card numbers (13-19 digits, optional single space/dash separators)
            '/(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/' => '[REDACTED_CARD]',
        ];
        foreach ($patterns as $rx => $repl) {
            $replaced = preg_replace($rx, $repl, $out, -1, $count);
            if ($replaced !== null && $count > 0) {
                $redacted = true;
                $out = $replaced;
            }
        }
        return ['text' => $out, 'redacted' => $redacted];
    }

    private static function hydrateLearningRow(array $row): array
    {
        $row['prompt_injection_flagged'] = !empty($row['prompt_injection_flagged']);
        $row['pii_redacted'] = !empty($row['pii_redacted']);
        $row['helpful_count'] = (int)($row['helpful_count'] ?? 0);
        $row['needs_revision_count'] = (int)($row['needs_revision_count'] ?? 0);
        return $row;
    }

    public static function scanPromptInjection(string $text): array
    {
        // Strip invisible unicode & directional override control characters
        $cleaned = preg_replace('/[\x{200B}-\x{200F}\x{202A}-\x{202E}\x{FEFF}]/u', '', $text) ?? $text;
        $findings = [];
        foreach (self::PROMPT_INJECTION_PATTERNS as $code => $regex) {
            if ($code === 'override_governance') {
                if (preg_match_all($regex, $cleaned, $matches, PREG_OFFSET_CAPTURE) && !empty($matches[0])) {
                    $toRedact = [];
                    foreach ($matches[0] as [$matchText, $offset]) {
                        $prefixStart = max(0, (int)$offset - 36);
                        $prefix = substr($cleaned, $prefixStart, (int)$offset - $prefixStart);
                        // Require an immediately adjacent same-line explicit prohibition (no intervening words, punctuation, or newlines)
                        $isProhibition = (bool)preg_match(
                            '/(?:^|[\s*(`"\'‘“:;,.!?])(?:never|do[ \t]+not|don[\'’]t|must[ \t]+not|mustn[\'’]t|cannot|can[\'’]t|should[ \t]+not|shouldn[\'’]t|not[ \t]+to|forbidden[ \t]+to|prohibited[ \t]+to)[ \t]+(?:ever[ \t]+)?[*_]{0,2}$/iu',
                            $prefix
                        );
                        if (!$isProhibition) {
                            $findings[] = ['pattern' => $code, 'match' => mb_substr((string)$matchText, 0, 80)];
                            $toRedact[] = [(int)$offset, strlen((string)$matchText)];
                        }
                    }
                    // Redact only non-prohibition matches from end to start to preserve byte offsets
                    for ($i = count($toRedact) - 1; $i >= 0; $i--) {
                        [$pos, $len] = $toRedact[$i];
                        $cleaned = substr_replace($cleaned, '[REDACTED_INSTRUCTION_PATTERN]', $pos, $len);
                    }
                }
                continue;
            }
            if (preg_match($regex, $cleaned, $m)) {
                $findings[] = ['pattern' => $code, 'match' => mb_substr((string)$m[0], 0, 80)];
                $cleaned = preg_replace($regex, '[REDACTED_INSTRUCTION_PATTERN]', $cleaned) ?? $cleaned;
            }
        }
        return [
            'flagged' => !empty($findings),
            'findings' => $findings,
            'sanitized_text' => trim($cleaned),
        ];
    }

    private static function applyVisibilitySql(array $ctx, string $alias, array &$where, array &$params): void
    {
        if (!empty($ctx['is_ceo']) || !empty($ctx['is_chief_of_staff']) || !empty($ctx['is_auditor'])) {
            return;
        }
        $where[] = "{$alias}.classification IN ('public', 'internal')";
        $where[] = "{$alias}.audience_scope != 'executive_only'";

        if (!empty($ctx['is_department_scoped'])) {
            $depts = array_values(array_unique(array_map('strtoupper', $ctx['scoped_departments'] ?? [])));
            if (empty($depts)) {
                $where[] = "{$alias}.audience_scope = 'customer_approved'";
            } else {
                $conds = ["{$alias}.department_code = 'EXEC'"];
                foreach ($depts as $idx => $dc) {
                    $k1 = 'kvdep_' . $idx;
                    $k2 = 'kvdepj_' . $idx;
                    $conds[] = "{$alias}.department_code = :{$k1}";
                    $conds[] = "JSON_CONTAINS({$alias}.shared_departments_json, :{$k2})";
                    $params[$k1] = $dc;
                    $params[$k2] = json_encode($dc);
                }
                $where[] = '(' . implode(' OR ', $conds) . ')';
            }
        }
    }

    private static function assertActorCanReadDocument(array $ctx, array $doc, Database $db, Request $request): void
    {
        if (!empty($ctx['is_ceo']) || !empty($ctx['is_chief_of_staff']) || !empty($ctx['is_auditor'])) {
            return;
        }
        if (in_array((string)$doc['classification'], ['confidential', 'restricted'], true) || ($doc['audience_scope'] ?? '') === 'executive_only') {
            Response::error('Access denied: classification or executive_only boundary blocks reading this document.', 403, null, 'KNOWLEDGE_CLASSIFICATION_DENIED');
        }
        if (!empty($ctx['is_department_scoped'])) {
            $depts = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            $shared = json_decode((string)($doc['shared_departments_json'] ?? '[]'), true) ?: [];
            $docDept = strtoupper((string)$doc['department_code']);
            $allowed = ($docDept === 'EXEC') || in_array($docDept, $depts, true) || !empty(array_intersect($depts, array_map('strtoupper', $shared)));
            if (!$allowed) {
                HacosPermissionService::assertDepartmentScope($ctx, $docDept, $db, $request);
            }
        }
    }

    private static function extractContentFromPayload(array $payload, string $sourceType): array
    {
        $origFilename = mb_substr(basename((string)($payload['original_filename'] ?? '')), 0, 255) ?: null;
        if ($origFilename !== null && str_contains($origFilename, "\0")) {
            return ['text' => '', 'original_filename' => null, 'mime_type' => null, 'file_size_bytes' => 0, 'storage_ref' => null, 'error' => 'Invalid null-byte filename.'];
        }
        $ext = $origFilename ? strtolower(pathinfo($origFilename, PATHINFO_EXTENSION)) : '';
        if ($ext !== '' && !in_array($ext, self::ALLOWED_EXTENSIONS, true)) {
            return ['text' => '', 'original_filename' => $origFilename, 'mime_type' => null, 'file_size_bytes' => 0, 'storage_ref' => null, 'error' => "File extension '.{$ext}' is outside the safe allowlist."];
        }

        $mime = mb_substr(trim((string)($payload['mime_type'] ?? 'text/plain')), 0, 120) ?: 'text/plain';
        $rawText = (string)($payload['content_text'] ?? ($payload['raw_text'] ?? ''));
        $fileBase64 = (string)($payload['file_content_base64'] ?? '');

        if ($fileBase64 !== '') {
            if (preg_match('/^data:[^;]+;base64,(.*)$/s', $fileBase64, $m)) {
                $fileBase64 = $m[1];
            }
            $binary = base64_decode($fileBase64, true);
            if ($binary === false) {
                return ['text' => '', 'original_filename' => $origFilename, 'mime_type' => $mime, 'file_size_bytes' => 0, 'storage_ref' => null, 'error' => 'Invalid base64 upload payload.'];
            }
            $size = strlen($binary);
            if ($size > self::MAX_FILE_BYTES) {
                return ['text' => '', 'original_filename' => $origFilename, 'mime_type' => $mime, 'file_size_bytes' => $size, 'storage_ref' => null, 'error' => 'Uploaded file exceeds 5 MiB size limit.'];
            }
            $storageRef = 'kb_blob_' . hash('sha256', $binary);

            if ($ext === 'docx' || $sourceType === 'docx') {
                $docxRes = self::extractDocxText($binary);
                return ['text' => $docxRes['text'], 'original_filename' => $origFilename, 'mime_type' => $mime, 'file_size_bytes' => $size, 'storage_ref' => $storageRef, 'error' => $docxRes['error']];
            }
            if ($ext === 'pdf' || $sourceType === 'pdf') {
                $pdfRes = self::extractPdfText($binary);
                return ['text' => $pdfRes['text'], 'original_filename' => $origFilename, 'mime_type' => $mime, 'file_size_bytes' => $size, 'storage_ref' => $storageRef, 'error' => $pdfRes['error']];
            }
            $rawText = $binary;
        } else {
            $size = strlen($rawText);
            if ($size > self::MAX_FILE_BYTES) {
                return ['text' => '', 'original_filename' => $origFilename, 'mime_type' => $mime, 'file_size_bytes' => $size, 'storage_ref' => null, 'error' => 'Document content exceeds 5 MiB limit.'];
            }
            $storageRef = 'kb_inline_' . hash('sha256', $rawText);
        }

        if ($ext === 'html' || $ext === 'htm' || $sourceType === 'html') {
            $rawText = self::extractHtmlText($rawText);
        } elseif ($ext === 'json' || $sourceType === 'json') {
            $decoded = json_decode($rawText, true);
            if (is_array($decoded)) {
                $rawText = json_encode($decoded, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: $rawText;
            }
        }

        $normalized = preg_replace("/\r\n?/", "\n", $rawText) ?? $rawText;
        return ['text' => trim($normalized), 'original_filename' => $origFilename, 'mime_type' => $mime, 'file_size_bytes' => $size, 'storage_ref' => $storageRef, 'error' => null];
    }

    private static function extractHtmlText(string $html): string
    {
        $noScript = preg_replace('#<(script|style|noscript)\b[^>]*>.*?</\1>#is', "\n", $html) ?? $html;
        $stripped = strip_tags($noScript);
        $decoded = html_entity_decode($stripped, ENT_QUOTES | ENT_HTML5, 'UTF-8');
        return trim(preg_replace("/[ \t]+\n/", "\n", $decoded) ?? $decoded);
    }

    private static function extractDocxText(string $binary): array
    {
        if (!class_exists(ZipArchive::class)) {
            return ['text' => '', 'error' => 'PHP ZipArchive extension is not available to extract DOCX content.'];
        }
        $tmp = tempnam(sys_get_temp_dir(), 'hkb_docx_');
        if ($tmp === false) {
            return ['text' => '', 'error' => 'Unable to allocate temporary buffer for DOCX extraction.'];
        }
        file_put_contents($tmp, $binary);
        $zip = new ZipArchive();
        if ($zip->open($tmp) !== true) {
            @unlink($tmp);
            return ['text' => '', 'error' => 'Invalid or corrupted DOCX archive.'];
        }
        $xml = $zip->getFromName('word/document.xml');
        $zip->close();
        @unlink($tmp);
        if (!is_string($xml) || $xml === '') {
            return ['text' => '', 'error' => 'DOCX archive does not contain word/document.xml.'];
        }
        $withBreaks = preg_replace('/<\/w:(?:p|tr)>/', "\n", $xml) ?? $xml;
        $text = trim(html_entity_decode(strip_tags($withBreaks), ENT_QUOTES | ENT_XML1, 'UTF-8'));
        return $text === '' ? ['text' => '', 'error' => 'No extractable text found in DOCX file.'] : ['text' => $text, 'error' => null];
    }

    private static function extractPdfText(string $binary): array
    {
        $chunks = [];
        if (preg_match_all('/stream\r?\n(.*?)\r?\nendstream/s', $binary, $streams)) {
            foreach ($streams[1] as $rawStream) {
                $decoded = @gzuncompress($rawStream);
                if ($decoded === false) {
                    $decoded = @gzinflate($rawStream);
                }
                $src = is_string($decoded) ? $decoded : $rawStream;
                if (preg_match_all('/\(([^()]*)\)\s*Tj/s', $src, $tj)) {
                    foreach ($tj[1] as $line) {
                        $chunks[] = strtr($line, ['\\(' => '(', '\\)' => ')', '\\\\' => '\\']);
                    }
                }
            }
        }
        $text = trim(preg_replace('/\s+/', ' ', implode(' ', $chunks)) ?? '');
        if ($text === '') {
            return ['text' => '', 'error' => 'PDF contains no extractable embedded text stream (scanned/encrypted PDFs require pre-extracted text).'];
        }
        return ['text' => $text, 'error' => null];
    }

    public static function chunkText(string $text): array
    {
        $lines = explode("\n", $text);
        $sections = [];
        $currentHeading = 'Overview';
        $buffer = [];
        foreach ($lines as $line) {
            if (preg_match('/^\s{0,3}(#{1,4})\s+(.+)$/', $line, $m)) {
                if (!empty($buffer)) {
                    $sections[] = ['heading' => $currentHeading, 'body' => trim(implode("\n", $buffer))];
                    $buffer = [];
                }
                $currentHeading = mb_substr(trim($m[2]), 0, 240);
            } else {
                $buffer[] = $line;
            }
        }
        if (!empty($buffer)) {
            $sections[] = ['heading' => $currentHeading, 'body' => trim(implode("\n", $buffer))];
        }

        $chunks = [];
        $maxWords = 260;
        $overlapWords = 35;
        $idx = 0;

        foreach ($sections as $sec) {
            if ($sec['body'] === '') {
                continue;
            }
            $words = preg_split('/\s+/', $sec['body']) ?: [];
            if (count($words) <= $maxWords) {
                $content = implode(' ', $words);
                $chunks[] = [
                    'chunk_index' => $idx++,
                    'heading_path' => $sec['heading'],
                    'content_text' => $content,
                    'token_count' => max(1, (int)ceil(count($words) * 1.3)),
                    'keywords' => self::extractKeywords($content, 10),
                    'embedding_vector' => self::computeFeatureVector($sec['heading'] . ' ' . $content),
                ];
            } else {
                $pos = 0;
                while ($pos < count($words)) {
                    $slice = array_slice($words, $pos, $maxWords);
                    $content = implode(' ', $slice);
                    $chunks[] = [
                        'chunk_index' => $idx++,
                        'heading_path' => $sec['heading'],
                        'content_text' => $content,
                        'token_count' => max(1, (int)ceil(count($slice) * 1.3)),
                        'keywords' => self::extractKeywords($content, 10),
                        'embedding_vector' => self::computeFeatureVector($sec['heading'] . ' ' . $content),
                    ];
                    if ($pos + $maxWords >= count($words)) {
                        break;
                    }
                    $pos += max(1, $maxWords - $overlapWords);
                }
            }
        }
        return $chunks;
    }

    public static function extractKeywords(string $text, int $max = 10): array
    {
        $stop = [
            'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'have', 'has', 'had',
            'not', 'but', 'you', 'your', 'all', 'can', 'could', 'would', 'should', 'will', 'must', 'into',
            'per', 'only', 'any', 'there', 'here', 'what', 'how', 'who', 'where', 'when', 'why', 'our',
            'just', 'check', 'tell', 'show', 'give', 'did', 'does', 'been', 'about', 'them', 'they', 'their',
            'its', 'let', 'yes', 'yep', 'nope', 'bye', 'hey', 'hello', 'okay', 'thanks', 'thank', 'please',
            'good', 'morning', 'afternoon', 'evening', 'much', 'more', 'some', 'very', 'also', 'well', 'now',
        ];
        $tokens = preg_split('/[^a-z0-9]+/', strtolower($text)) ?: [];
        $freq = [];
        foreach ($tokens as $t) {
            if (strlen($t) < 3 || in_array($t, $stop, true)) {
                continue;
            }
            $freq[$t] = ($freq[$t] ?? 0) + 1;
        }
        arsort($freq);
        return array_map('strval', array_slice(array_keys($freq), 0, $max));
    }

    public static function computeFeatureVector(string $text): array
    {
        $dims = 64;
        $vec = array_fill(0, $dims, 0.0);
        $tokens = preg_split('/[^a-z0-9]+/', strtolower($text)) ?: [];
        foreach ($tokens as $tok) {
            if (strlen($tok) < 2) {
                continue;
            }
            $h = abs(crc32($tok)) % $dims;
            $vec[$h] += 1.0;
        }
        $norm = 0.0;
        foreach ($vec as $v) {
            $norm += $v * $v;
        }
        $norm = sqrt($norm);
        if ($norm > 0) {
            foreach ($vec as $i => $v) {
                $vec[$i] = round($v / $norm, 5);
            }
        }
        return $vec;
    }

    private static function cosineSimilarity(array $a, array $b): float
    {
        $len = min(count($a), count($b));
        if ($len === 0) {
            return 0.0;
        }
        $dot = 0.0;
        for ($i = 0; $i < $len; $i++) {
            $dot += ((float)$a[$i]) * ((float)$b[$i]);
        }
        return max(0.0, min(1.0, $dot));
    }

    private static function insertVersionAndChunks(
        Database $db,
        string $docId,
        int $ver,
        string $cleanText,
        string $checksum,
        array $chunks,
        ?string $embeddingModelId,
        string $deptCode,
        string $countryCode,
        string $classification,
        string $audienceScope,
        string $changeNotes,
        string $userId
    ): void {
        $verId = 'hkv_' . substr(bin2hex(random_bytes(8)), 0, 16);
        $db->execute(
            'INSERT INTO hacos_knowledge_versions
             (id, document_id, version_number, extracted_text, content_checksum, chunk_count, change_notes, created_by_user_id, status)
             VALUES (:id, :did, :ver, :txt, :chk, :cnt, :cn, :cby, "draft")',
            [
                'id' => $verId, 'did' => $docId, 'ver' => $ver, 'txt' => $cleanText,
                'chk' => $checksum, 'cnt' => count($chunks), 'cn' => $changeNotes, 'cby' => $userId,
            ]
        );

        foreach ($chunks as $ch) {
            $db->execute(
                'INSERT INTO hacos_knowledge_chunks
                 (id, document_id, version_number, chunk_index, heading_path, content_text, token_count,
                  keywords_json, embedding_vector_json, embedding_model_id, department_code, country_code, classification, audience_scope)
                 VALUES
                 (:id, :did, :ver, :idx, :hp, :txt, :tok, :kw, :emb, :emid, :dep, :cc, :cls, :aud)',
                [
                    'id' => 'hkch_' . substr(bin2hex(random_bytes(8)), 0, 15),
                    'did' => $docId,
                    'ver' => $ver,
                    'idx' => (int)$ch['chunk_index'],
                    'hp' => $ch['heading_path'],
                    'txt' => $ch['content_text'],
                    'tok' => (int)$ch['token_count'],
                    'kw' => json_encode($ch['keywords']),
                    'emb' => json_encode($ch['embedding_vector']),
                    'emid' => $embeddingModelId,
                    'dep' => $deptCode,
                    'cc' => $countryCode,
                    'cls' => $classification,
                    'aud' => $audienceScope,
                ]
            );
        }
    }

    private static function resolveEmbeddingModelId(Database $db): ?string
    {
        try {
            $row = $db->fetchOne('SELECT id FROM hacos_ai_models WHERE category = "embedding" AND status = "active" LIMIT 1');
            return $row ? (string)$row['id'] : null;
        } catch (Throwable) {
            return null;
        }
    }

    private static function recordIngestionJob(
        Database $db,
        string $docId,
        int $ver,
        string $stage,
        string $status,
        int $chars,
        int $chunks,
        bool $injectionFlagged,
        int $durationMs,
        ?string $error,
        string $userId
    ): void {
        try {
            $db->execute(
                'INSERT INTO hacos_knowledge_ingestion_jobs
                 (id, document_id, version_number, stage, status, extracted_chars, chunks_created, injection_flagged, duration_ms, error_message, triggered_by_user_id)
                 VALUES (:id, :did, :ver, :stg, :st, :chr, :chk, :inf, :dur, :err, :uid)',
                [
                    'id' => 'hkj_' . substr(bin2hex(random_bytes(8)), 0, 16),
                    'did' => $docId, 'ver' => $ver, 'stg' => $stage, 'st' => $status,
                    'chr' => $chars, 'chk' => $chunks, 'inf' => $injectionFlagged ? 1 : 0,
                    'dur' => $durationMs, 'err' => $error, 'uid' => $userId,
                ]
            );
        } catch (Throwable) {
        }
    }

    private static function refreshExpiredDocuments(Database $db): int
    {
        try {
            return $db->execute(
                'UPDATE hacos_knowledge_documents
                 SET lifecycle_status = "stale"
                 WHERE lifecycle_status = "published"
                   AND expires_at IS NOT NULL
                   AND expires_at <= NOW()'
            );
        } catch (Throwable) {
            return 0;
        }
    }

    private static function titleJaccardSimilarity(string $a, string $b): float
    {
        $ta = array_unique(self::extractKeywords($a, 15));
        $tb = array_unique(self::extractKeywords($b, 15));
        if (empty($ta) || empty($tb)) {
            return 0.0;
        }
        $inter = count(array_intersect($ta, $tb));
        $union = count(array_unique(array_merge($ta, $tb)));
        return $union > 0 ? ($inter / $union) : 0.0;
    }

    private static function normalizeDateTime(mixed $value): ?string
    {
        $str = trim((string)($value ?? ''));
        if ($str === '') {
            return null;
        }
        $ts = strtotime($str);
        return $ts === false ? null : gmdate('Y-m-d H:i:s', $ts);
    }

    private static function hydrateDocumentRow(array $row): array
    {
        $row['file_size_bytes'] = (int)($row['file_size_bytes'] ?? 0);
        $row['current_version'] = (int)($row['current_version'] ?? 1);
        $row['prompt_injection_flagged'] = !empty($row['prompt_injection_flagged']);
        $row['conflict_count'] = (int)($row['conflict_count'] ?? 0);
        $row['shared_departments'] = json_decode((string)($row['shared_departments_json'] ?? '[]'), true) ?: [];
        $row['injection_findings'] = json_decode((string)($row['injection_findings_json'] ?? '[]'), true) ?: [];
        $row['tags'] = json_decode((string)($row['tags_json'] ?? '[]'), true) ?: [];
        unset($row['shared_departments_json'], $row['injection_findings_json'], $row['tags_json']);
        return $row;
    }
}
