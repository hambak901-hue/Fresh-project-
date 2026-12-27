<?php
/**
 * @file HacosProviderDocIntakeService.php
 * HACOS — AI-Independent Provider & API Documentation Intake, Assessment,
 * Integration Planning & DEV Specialist Assignment Service.
 *
 * Security & Governance Guarantees:
 * - Works 100% deterministically even when OpenAI/Runware are unfunded or offline.
 * - Accepts PDF, DOCX, TXT, MD, JSON (OpenAPI/Swagger/Postman), YAML, CSV, HTML, ZIP,
 *   images (metadata + OCR-required notice), and HTTPS URLs (strict SSRF guard).
 * - Stores original uploaded files strictly OUTSIDE public_html.
 * - Redacts secrets/PII & runs prompt-injection scanning before indexing.
 * - Zip extraction enforces zip-slip defense, file count limits, and decompression caps.
 * - NEVER auto-activates production providers, changes prices, alters credentials,
 *   or modifies customer transactions — CEO approval is mandatory before live activation.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Security;
use Throwable;
use ZipArchive;

class HacosProviderDocIntakeService
{
    private const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB upload ceiling
    private const MAX_URL_BYTES = 2 * 1024 * 1024;  // 2 MB remote fetch ceiling
    private const MAX_ZIP_ENTRIES = 25;
    private const MAX_EXTRACTED_CHARS = 120000;

    private const ALLOWED_EXTENSIONS = [
        'pdf', 'docx', 'txt', 'md', 'markdown', 'json', 'yaml', 'yml',
        'csv', 'html', 'htm', 'xml', 'zip', 'png', 'jpg', 'jpeg', 'webp',
    ];

    /**
     * Additive schema creation — never touches or duplicates existing HACOS tables.
     */
    public static function ensureSchema(Database $db): void
    {
        $db->execute(
            "CREATE TABLE IF NOT EXISTS `hacos_provider_doc_intakes` (
                `id` VARCHAR(36) NOT NULL,
                `intake_code` VARCHAR(48) NOT NULL,
                `provider_name` VARCHAR(140) NOT NULL,
                `service_domain` VARCHAR(48) NOT NULL DEFAULT 'general',
                `source_type` ENUM('text','file','url','archive') NOT NULL DEFAULT 'text',
                `original_filename` VARCHAR(220) NULL,
                `source_url` VARCHAR(500) NULL,
                `mime_type` VARCHAR(120) NULL,
                `file_size_bytes` INT UNSIGNED NOT NULL DEFAULT 0,
                `storage_path` VARCHAR(400) NULL,
                `sha256_checksum` CHAR(64) NOT NULL,
                `analysis_mode` ENUM('deterministic_non_llm','ai_assisted') NOT NULL DEFAULT 'deterministic_non_llm',
                `status` ENUM('assessed','plan_ready','dev_assigned','awaiting_ceo_approval','approved_for_staging','rejected','archived') NOT NULL DEFAULT 'assessed',
                `duplicate_match_json` LONGTEXT NULL,
                `extracted_spec_json` LONGTEXT NOT NULL,
                `ambiguities_json` LONGTEXT NULL,
                `integration_assessment_json` LONGTEXT NOT NULL,
                `implementation_plan_json` LONGTEXT NOT NULL,
                `deployment_manifest_json` LONGTEXT NOT NULL,
                `injection_flagged` TINYINT(1) NOT NULL DEFAULT 0,
                `injection_findings_json` TEXT NULL,
                `redactions_count` INT UNSIGNED NOT NULL DEFAULT 0,
                `linked_dev_task_code` VARCHAR(48) NULL,
                `linked_kb_doc_code` VARCHAR(64) NULL,
                `submitted_by_user_id` VARCHAR(36) NULL,
                `approved_by_user_id` VARCHAR(36) NULL,
                `approved_at` DATETIME NULL,
                `notes` TEXT NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hpdi_code` (`intake_code`),
                KEY `idx_hpdi_checksum` (`sha256_checksum`),
                KEY `idx_hpdi_status` (`status`),
                KEY `idx_hpdi_domain` (`service_domain`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );
    }

    /**
     * Securely resolve storage directory strictly outside public_html.
     */
    private static function resolveStorageDir(): string
    {
        $candidates = [];
        if (defined('HAMBAKTECH_ROOT')) {
            $parent = dirname(dirname(HAMBAKTECH_ROOT)); // /home/<user>
            if ($parent !== '' && $parent !== '/' && !str_contains($parent, 'public_html')) {
                $candidates[] = $parent . '/hacos_provider_docs';
            }
        }
        $candidates[] = sys_get_temp_dir() . '/hambak_hacos_provider_docs';

        foreach ($candidates as $dir) {
            if (!is_dir($dir)) {
                @mkdir($dir, 0700, true);
            }
            if (is_dir($dir) && is_writable($dir)) {
                $ht = $dir . '/.htaccess';
                if (!is_file($ht)) {
                    @file_put_contents($ht, "Deny from all\n");
                }
                return $dir;
            }
        }
        return sys_get_temp_dir();
    }

    /**
     * Overview metrics for Admin / DEV / Chief of Staff.
     *
     * @return array<string, mixed>
     */
    public static function getOverview(Database $db): array
    {
        self::ensureSchema($db);
        $counts = $db->fetchAll('SELECT status, COUNT(*) AS cnt FROM hacos_provider_doc_intakes GROUP BY status');
        $byStatus = [];
        $total = 0;
        foreach ($counts as $c) {
            $byStatus[(string)$c['status']] = (int)$c['cnt'];
            $total += (int)$c['cnt'];
        }
        $recent = $db->fetchAll(
            'SELECT id, intake_code, provider_name, service_domain, source_type, original_filename, analysis_mode, status, linked_dev_task_code, linked_kb_doc_code, injection_flagged, created_at
             FROM hacos_provider_doc_intakes ORDER BY created_at DESC LIMIT 15'
        );
        return [
            'capability_status' => 'active_deterministic',
            'ai_model_required' => false,
            'supported_formats' => self::ALLOWED_EXTENSIONS,
            'max_file_mb' => (int)(self::MAX_FILE_BYTES / 1048576),
            'total_intakes' => $total,
            'by_status' => $byStatus,
            'recent_intakes' => $recent,
        ];
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listIntakes(Database $db, ?string $status = null, int $limit = 50): array
    {
        self::ensureSchema($db);
        $limit = max(1, min(100, $limit));
        if ($status !== null && $status !== '') {
            return $db->fetchAll(
                "SELECT id, intake_code, provider_name, service_domain, source_type, original_filename, source_url, sha256_checksum,
                        analysis_mode, status, linked_dev_task_code, linked_kb_doc_code, injection_flagged, redactions_count, approved_at, created_at, updated_at
                 FROM hacos_provider_doc_intakes WHERE status = :st ORDER BY created_at DESC LIMIT {$limit}",
                ['st' => $status]
            );
        }
        return $db->fetchAll(
            "SELECT id, intake_code, provider_name, service_domain, source_type, original_filename, source_url, sha256_checksum,
                    analysis_mode, status, linked_dev_task_code, linked_kb_doc_code, injection_flagged, redactions_count, approved_at, created_at, updated_at
             FROM hacos_provider_doc_intakes ORDER BY created_at DESC LIMIT {$limit}"
        );
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function getIntakeDetail(Database $db, string $idOrCode): ?array
    {
        self::ensureSchema($db);
        $row = $db->fetchOne(
            'SELECT * FROM hacos_provider_doc_intakes WHERE id = :v OR intake_code = :v LIMIT 1',
            ['v' => $idOrCode]
        );
        if (!$row) {
            return null;
        }
        foreach (['duplicate_match_json', 'extracted_spec_json', 'ambiguities_json', 'integration_assessment_json', 'implementation_plan_json', 'deployment_manifest_json', 'injection_findings_json'] as $col) {
            $row[$col] = json_decode((string)($row[$col] ?? 'null'), true);
        }
        // Never expose server filesystem storage_path in API responses
        $row['stored_securely'] = !empty($row['storage_path']);
        unset($row['storage_path']);
        return $row;
    }

    /**
     * Submit new provider/API documentation via raw text, base64/file bytes, or HTTPS URL.
     * Performs full deterministic extraction, security redaction, duplicate detection,
     * architecture compatibility assessment, integration plan, and rollback manifest generation.
     *
     * @param array<string, mixed> $payload
     * @param array<string, mixed> $ctx
     * @return array<string, mixed>
     */
    public static function submitIntake(
        Database $db,
        array $ctx,
        array $payload,
        ?Request $request = null,
        string $apiRoot = ''
    ): array {
        self::ensureSchema($db);

        $providerNameInput = trim((string)($payload['provider_name'] ?? ''));
        $domainInput = strtolower(trim((string)($payload['service_domain'] ?? '')));
        $rawText = (string)($payload['content_text'] ?? '');
        $sourceUrl = trim((string)($payload['source_url'] ?? ''));
        $filename = trim((string)($payload['filename'] ?? ''));
        $fileBase64 = (string)($payload['file_base64'] ?? '');
        $notes = trim((string)($payload['notes'] ?? ''));
        $createDevTask = !empty($payload['create_dev_task']);

        $sourceType = 'text';
        $mimeType = 'text/plain';
        $rawBytes = '';
        $extractedText = '';
        $formatNotes = [];

        if ($fileBase64 !== '') {
            if ($filename === '') {
                throw new \InvalidArgumentException('filename is required when submitting file_base64.');
            }
            $ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
            if (!in_array($ext, self::ALLOWED_EXTENSIONS, true)) {
                throw new \InvalidArgumentException("Unsupported documentation file extension: .{$ext}");
            }
            $decoded = base64_decode(preg_replace('/^data:[^;]+;base64,/', '', $fileBase64) ?? '', true);
            if ($decoded === false || $decoded === '') {
                throw new \InvalidArgumentException('Invalid base64 file content.');
            }
            if (strlen($decoded) > self::MAX_FILE_BYTES) {
                throw new \InvalidArgumentException('File exceeds maximum allowed size of 8 MB.');
            }
            $rawBytes = $decoded;
            $sourceType = ($ext === 'zip') ? 'archive' : 'file';
            $res = self::extractTextFromBytes($rawBytes, $ext, $filename);
            $extractedText = $res['text'];
            $mimeType = $res['mime'];
            $formatNotes = $res['notes'];
        } elseif ($sourceUrl !== '') {
            $fetched = self::safeFetchDocumentationUrl($sourceUrl);
            $rawBytes = $fetched['body'];
            $mimeType = $fetched['mime'];
            $sourceType = 'url';
            $ext = strtolower(pathinfo((string)(parse_url($sourceUrl, PHP_URL_PATH) ?? ''), PHP_URL_EXTENSION));
            if ($ext === '' && str_contains($mimeType, 'json')) {
                $ext = 'json';
            } elseif ($ext === '' && str_contains($mimeType, 'html')) {
                $ext = 'html';
            } elseif ($ext === '') {
                $ext = 'txt';
            }
            $filename = $filename !== '' ? $filename : basename((string)(parse_url($sourceUrl, PHP_URL_PATH) ?: 'remote_docs.' . $ext));
            $res = self::extractTextFromBytes($rawBytes, $ext, $filename);
            $extractedText = $res['text'];
            $formatNotes = $res['notes'];
        } elseif (trim($rawText) !== '') {
            $rawBytes = $rawText;
            $extractedText = $rawText;
            $trimL = ltrim($rawText);
            if ($trimL !== '' && ($trimL[0] === '{' || $trimL[0] === '[')) {
                $mimeType = 'application/json';
            }
            if ($filename === '') {
                $filename = $mimeType === 'application/json' ? 'inline_spec.json' : 'inline_spec.md';
            }
        } else {
            throw new \InvalidArgumentException('Provide content_text, file_base64+filename, or source_url.');
        }

        if (mb_strlen($extractedText) > self::MAX_EXTRACTED_CHARS) {
            $extractedText = mb_substr($extractedText, 0, self::MAX_EXTRACTED_CHARS);
            $formatNotes[] = 'Extracted text capped at 120,000 characters for deterministic processing.';
        }

        $checksum = hash('sha256', $rawBytes);

        // Idempotent duplicate-document detection by SHA-256 checksum
        $dupDoc = $db->fetchOne(
            'SELECT id, intake_code, provider_name, status, created_at FROM hacos_provider_doc_intakes WHERE sha256_checksum = :cs LIMIT 1',
            ['cs' => $checksum]
        );
        if ($dupDoc && empty($payload['allow_duplicate'])) {
            return [
                'duplicate_document' => true,
                'existing_intake' => $dupDoc,
                'message' => "Identical documentation (SHA-256 match) was already submitted as {$dupDoc['intake_code']}.",
            ];
        }

        // Security: secret/PII redaction + prompt-injection scan before persisting or indexing
        $redaction = HacosKnowledgeAutoSyncService::redactSecretsAndPiiBeforeIndex($extractedText);
        $safeText = (string)($redaction['content'] ?? $extractedText);
        $redactionsCount = (int)($redaction['total_redactions'] ?? 0);
        $injScan = HacosKnowledgeService::scanPromptInjection($safeText);
        $injFlagged = !empty($injScan['flagged']);
        if ($injFlagged && !empty($injScan['sanitized_text'])) {
            $safeText = (string)$injScan['sanitized_text'];
        }

        // Store original bytes securely OUTSIDE public_html
        $intakeId = Security::generateUuid();
        $intakeCode = 'PDI-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6));
        $storageDir = self::resolveStorageDir();
        $safeFileName = preg_replace('/[^a-zA-Z0-9._-]/', '_', basename($filename)) ?: 'spec.txt';
        $storagePath = $storageDir . '/' . $intakeCode . '_' . substr($checksum, 0, 8) . '_' . $safeFileName;
        @file_put_contents($storagePath, $rawBytes);
        @chmod($storagePath, 0600);

        // Deterministic specification parsing (OpenAPI JSON / Postman / unstructured text)
        $spec = self::parseDocumentationDeterministically($safeText, $providerNameInput, $domainInput, $mimeType, $formatNotes);
        $providerName = $providerNameInput !== '' ? $providerNameInput : (string)($spec['provider_name'] ?? 'Unknown Provider');
        $serviceDomain = $domainInput !== '' ? $domainInput : (string)($spec['detected_domain'] ?? 'general');

        // Compare against live HAMBAK providers, outbound registry, AI providers, and PHP adapter files
        $dupCheck = self::assessAgainstExistingPlatform($db, $providerName, $spec, $apiRoot);

        // Identify missing / contradictory / ambiguous specification points
        $ambiguities = self::identifyDocumentationGaps($spec, $formatNotes, $injFlagged);

        // Build technical integration assessment & affected surface map
        $assessment = self::buildIntegrationAssessment($serviceDomain, $spec, $dupCheck);

        // Build deterministic 16-step implementation plan + DEV specialist assignments
        $plan = self::buildImplementationPlan($providerName, $serviceDomain, $dupCheck, $spec, $ambiguities);

        // Build deployment, backup & rollback manifest
        $manifest = self::buildDeploymentRollbackManifest($intakeCode, $providerName, $serviceDomain, $dupCheck);

        $status = $createDevTask ? 'dev_assigned' : 'plan_ready';
        $devTaskCode = null;
        if ($createDevTask) {
            $devTaskCode = self::createLinkedDevTask($db, $intakeCode, $providerName, $serviceDomain, $spec, $ambiguities, $plan, $ctx);
            if ($devTaskCode !== null) {
                $status = 'awaiting_ceo_approval';
            }
        }

        $db->execute(
            'INSERT INTO hacos_provider_doc_intakes
             (id, intake_code, provider_name, service_domain, source_type, original_filename, source_url, mime_type,
              file_size_bytes, storage_path, sha256_checksum, analysis_mode, status, duplicate_match_json,
              extracted_spec_json, ambiguities_json, integration_assessment_json, implementation_plan_json,
              deployment_manifest_json, injection_flagged, injection_findings_json, redactions_count,
              linked_dev_task_code, submitted_by_user_id, notes, created_at, updated_at)
             VALUES
             (:id, :ic, :pn, :sd, :st, :ofn, :surl, :mime,
              :fsz, :spath, :cs, "deterministic_non_llm", :stat, :dup,
              :spec, :amb, :ass, :plan,
              :man, :injf, :injdet, :red,
              :dtc, :uid, :notes, NOW(), NOW())',
            [
                'id' => $intakeId,
                'ic' => $intakeCode,
                'pn' => mb_substr($providerName, 0, 140),
                'sd' => mb_substr($serviceDomain, 0, 48),
                'st' => $sourceType,
                'ofn' => mb_substr($filename, 0, 220),
                'surl' => $sourceUrl !== '' ? mb_substr($sourceUrl, 0, 500) : null,
                'mime' => mb_substr($mimeType, 0, 120),
                'fsz' => strlen($rawBytes),
                'spath' => $storagePath,
                'cs' => $checksum,
                'stat' => $status,
                'dup' => json_encode($dupCheck, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}',
                'spec' => json_encode($spec, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}',
                'amb' => json_encode($ambiguities, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '[]',
                'ass' => json_encode($assessment, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}',
                'plan' => json_encode($plan, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}',
                'man' => json_encode($manifest, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}',
                'injf' => $injFlagged ? 1 : 0,
                'injdet' => json_encode($injScan['findings'] ?? [], JSON_UNESCAPED_SLASHES) ?: '[]',
                'red' => $redactionsCount,
                'dtc' => $devTaskCode,
                'uid' => $ctx['user_id'] ?? null,
                'notes' => $notes !== '' ? $notes : null,
            ]
        );

        try {
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'] ?? ['id' => 'usr_superadmin', 'role' => 'superadmin'],
                'HACOS_PROVIDER_DOC_INTAKE_CREATED',
                'provider_doc_intake',
                $intakeId,
                [
                    'intake_code' => $intakeCode,
                    'provider_name' => $providerName,
                    'service_domain' => $serviceDomain,
                    'endpoints_found' => count($spec['endpoints'] ?? []),
                    'duplicate_detected' => !empty($dupCheck['has_existing_match']),
                    'linked_dev_task_code' => $devTaskCode,
                    'analysis_mode' => 'deterministic_non_llm',
                    'injection_flagged' => $injFlagged,
                ],
                'success',
                $request
            );
        } catch (Throwable) {
        }

        return [
            'duplicate_document' => false,
            'intake' => self::getIntakeDetail($db, $intakeId),
            'governance_notice' => 'Submitting API documentation authorizes assessment and staging planning ONLY. Production credentials, pricing, and activation require explicit CEO approval.',
        ];
    }

    /**
     * Create a linked 16-step DEV task in `hacos_developer_tasks` for an existing intake.
     *
     * @param array<string, mixed> $ctx
     * @return array<string, mixed>
     */
    public static function assignDevTask(Database $db, string $idOrCode, array $ctx): array
    {
        self::ensureSchema($db);
        $row = $db->fetchOne('SELECT * FROM hacos_provider_doc_intakes WHERE id = :v OR intake_code = :v LIMIT 1', ['v' => $idOrCode]);
        if (!$row) {
            throw new \InvalidArgumentException('Intake record not found.');
        }
        if (!empty($row['linked_dev_task_code'])) {
            return ['already_assigned' => true, 'task_code' => $row['linked_dev_task_code']];
        }
        $spec = json_decode((string)$row['extracted_spec_json'], true) ?: [];
        $amb = json_decode((string)$row['ambiguities_json'], true) ?: [];
        $plan = json_decode((string)$row['implementation_plan_json'], true) ?: [];
        $taskCode = self::createLinkedDevTask(
            $db,
            (string)$row['intake_code'],
            (string)$row['provider_name'],
            (string)$row['service_domain'],
            $spec,
            $amb,
            $plan,
            $ctx
        );
        if ($taskCode !== null) {
            $db->execute(
                'UPDATE hacos_provider_doc_intakes SET linked_dev_task_code = :tc, status = "awaiting_ceo_approval", updated_at = NOW() WHERE id = :id',
                ['tc' => $taskCode, 'id' => $row['id']]
            );
        }
        return ['already_assigned' => false, 'task_code' => $taskCode];
    }

    /**
     * CEO approval gate to promote an intake from assessment to staging implementation.
     * Never activates production credentials or changes prices automatically.
     *
     * @param array<string, mixed> $ctx
     * @return array<string, mixed>
     */
    public static function approveForStaging(Database $db, string $idOrCode, array $ctx, string $decision = 'approve', string $notes = ''): array
    {
        self::ensureSchema($db);
        $row = $db->fetchOne('SELECT * FROM hacos_provider_doc_intakes WHERE id = :v OR intake_code = :v LIMIT 1', ['v' => $idOrCode]);
        if (!$row) {
            throw new \InvalidArgumentException('Intake record not found.');
        }
        $newStatus = ($decision === 'reject') ? 'rejected' : 'approved_for_staging';
        $db->execute(
            'UPDATE hacos_provider_doc_intakes SET status = :st, approved_by_user_id = :uid, approved_at = NOW(), notes = CONCAT(COALESCE(notes,""), :note), updated_at = NOW() WHERE id = :id',
            [
                'st' => $newStatus,
                'uid' => $ctx['user_id'] ?? 'usr_superadmin',
                'note' => "\n[CEO {$newStatus} " . gmdate('Y-m-d H:i:s') . ' UTC] ' . mb_substr($notes, 0, 240),
                'id' => $row['id'],
            ]
        );
        return ['intake_code' => $row['intake_code'], 'status' => $newStatus, 'production_activated' => false];
    }

    /**
     * Publish a sanitized, structured summary of the assessed provider documentation into
     * the existing `hacos_knowledge_documents` Master Knowledge Base (zero competing KB tables).
     *
     * @param array<string, mixed> $ctx
     * @return array<string, mixed>
     */
    public static function publishSummaryToKnowledgeBase(Database $db, string $idOrCode, array $ctx): array
    {
        self::ensureSchema($db);
        $row = $db->fetchOne('SELECT * FROM hacos_provider_doc_intakes WHERE id = :v OR intake_code = :v LIMIT 1', ['v' => $idOrCode]);
        if (!$row) {
            throw new \InvalidArgumentException('Intake record not found.');
        }
        if (!empty($row['linked_kb_doc_code'])) {
            return ['already_published' => true, 'doc_code' => $row['linked_kb_doc_code']];
        }
        $spec = json_decode((string)$row['extracted_spec_json'], true) ?: [];
        $dup = json_decode((string)$row['duplicate_match_json'], true) ?: [];
        $amb = json_decode((string)$row['ambiguities_json'], true) ?: [];
        $plan = json_decode((string)$row['implementation_plan_json'], true) ?: [];

        $docCode = 'KB-PRV-' . strtoupper(substr(preg_replace('/[^A-Z0-9]/', '', strtoupper((string)$row['intake_code'])), -10));
        $md = [
            "# Provider Documentation Intake: {$row['provider_name']}",
            "- **Intake Code:** `{$row['intake_code']}` | **Domain:** `{$row['service_domain']}` | **Status:** `{$row['status']}`",
            "- **Analysis Mode:** `{$row['analysis_mode']}` | **Source SHA-256:** `{$row['sha256_checksum']}`",
            '- **Existing Match Detected:** ' . (!empty($dup['has_existing_match']) ? 'YES — avoid duplicate adapter!' : 'No — net-new provider candidate'),
            '',
            '## Extracted Technical Spec',
            '- **Base URL(s):** ' . (implode(', ', $spec['base_urls'] ?? []) ?: 'Unknown — requires confirmation'),
            '- **Authentication Scheme(s):** ' . (implode(', ', $spec['auth_methods'] ?? []) ?: 'Unknown — requires confirmation'),
            '- **Endpoints Detected:** ' . count($spec['endpoints'] ?? []),
        ];
        foreach (array_slice($spec['endpoints'] ?? [], 0, 25) as $ep) {
            $md[] = sprintf('  - `%s %s` %s', $ep['method'] ?? 'ANY', $ep['path'] ?? '/', !empty($ep['summary']) ? '— ' . $ep['summary'] : '');
        }
        if (!empty($amb)) {
            $md[] = '';
            $md[] = '## Missing / Ambiguous Documentation Items';
            foreach ($amb as $gap) {
                $md[] = "- [{$gap['severity']}] **{$gap['item']}:** {$gap['detail']}";
            }
        }
        $md[] = '';
        $md[] = '## Assigned DEV Specialists';
        $md[] = implode(', ', $plan['assigned_specialists'] ?? ['AIDEV', 'AIE-DEV-INT']);
        $md[] = '';
        $md[] = '_Note: Secrets redacted prior to indexing. CEO approval is required before production activation._';
        $fullText = implode("\n", $md);
        $docId = Security::generateUuid();

        $checksum = hash('sha256', $fullText);
        $db->execute(
            'INSERT INTO hacos_knowledge_documents
             (id, doc_code, title, summary, department_code, shared_departments_json, audience_scope, classification,
              source_type, original_filename, mime_type, file_size_bytes, source_checksum, lifecycle_status,
              processing_status, current_version, tags_json, prompt_injection_flagged, created_by_user_id, created_at, updated_at)
             VALUES
             (:id, :dc, :t, :sum, "API", :sd, "internal_staff", "internal",
              "markdown", :ofn, "text/markdown", :fsz, :cs, "pending_approval",
              "indexed", 1, :tags, :inj, :uid, NOW(), NOW())',
            [
                'id' => $docId,
                'dc' => $docCode,
                't' => mb_substr("Provider Intake Spec: {$row['provider_name']} ({$row['intake_code']})", 0, 180),
                'sum' => mb_substr("Deterministic intake assessment for {$row['provider_name']} ({$row['service_domain']}). " . count($spec['endpoints'] ?? []) . " endpoints extracted.", 0, 480),
                'sd' => json_encode(['DEV', 'TECH', 'FIN', 'OPS', 'EXEC']),
                'ofn' => mb_substr((string)$row['original_filename'], 0, 220),
                'fsz' => strlen($fullText),
                'cs' => $checksum,
                'tags' => json_encode(['provider_intake', (string)$row['service_domain'], strtolower((string)$row['intake_code'])]),
                'inj' => (int)$row['injection_flagged'],
                'uid' => $ctx['user_id'] ?? 'usr_superadmin',
            ]
        );
        $chunks = HacosKnowledgeService::chunkText($fullText);
        $db->execute(
            'INSERT INTO hacos_knowledge_versions
             (id, document_id, version_number, extracted_text, content_checksum, chunk_count, change_notes, created_by_user_id, status)
             VALUES (:id, :did, 1, :txt, :chk, :cnt, :cn, :cby, "draft")',
            [
                'id' => 'hkv_' . substr(bin2hex(random_bytes(8)), 0, 16),
                'did' => $docId,
                'txt' => $fullText,
                'chk' => $checksum,
                'cnt' => count($chunks),
                'cn' => "Auto-drafted from Provider Doc Intake {$row['intake_code']} (deterministic_non_llm)",
                'cby' => $ctx['user_id'] ?? 'usr_superadmin',
            ]
        );
        $chunksWritten = 0;
        foreach ($chunks as $idx => $ch) {
            $chunkContent = is_array($ch) ? (string)($ch['content_text'] ?? '') : (string)$ch;
            if (trim($chunkContent) === '') {
                continue;
            }
            $heading = is_array($ch) ? (string)($ch['heading_path'] ?? $row['provider_name']) : (string)$row['provider_name'];
            $chunkIdx = is_array($ch) && isset($ch['chunk_index']) ? (int)$ch['chunk_index'] : (int)$idx;
            $tokCount = is_array($ch) && isset($ch['token_count']) ? (int)$ch['token_count'] : max(1, (int)ceil(strlen($chunkContent) / 4));
            $kws = is_array($ch) && isset($ch['keywords']) ? $ch['keywords'] : HacosKnowledgeService::extractKeywords($chunkContent);
            $vec = is_array($ch) && isset($ch['embedding_vector']) ? $ch['embedding_vector'] : HacosKnowledgeService::computeFeatureVector($heading . ' ' . $chunkContent);

            $db->execute(
                'INSERT INTO hacos_knowledge_chunks
                 (id, document_id, version_number, chunk_index, heading_path, content_text, token_count,
                  keywords_json, embedding_vector_json, embedding_model_id, department_code, country_code, classification, audience_scope)
                 VALUES
                 (:id, :did, 1, :idx, :hp, :txt, :tok, :kw, :emb, "local_feature_v1", "API", "NG", "internal", "internal_staff")',
                [
                    'id' => 'hkch_' . substr(bin2hex(random_bytes(8)), 0, 15),
                    'did' => $docId,
                    'idx' => $chunkIdx,
                    'hp' => mb_substr($heading, 0, 240),
                    'txt' => $chunkContent,
                    'tok' => $tokCount,
                    'kw' => json_encode($kws, JSON_UNESCAPED_SLASHES),
                    'emb' => json_encode($vec),
                ]
            );
            $chunksWritten++;
        }
        $db->execute(
            'UPDATE hacos_provider_doc_intakes SET linked_kb_doc_code = :dc, updated_at = NOW() WHERE id = :id',
            ['dc' => $docCode, 'id' => $row['id']]
        );
        return ['already_published' => false, 'doc_code' => $docCode, 'lifecycle_status' => 'pending_approval', 'chunks_created' => $chunksWritten];
    }

    /**
     * Pure-PHP multi-format text extraction (TXT/MD/JSON/YAML/CSV/HTML/DOCX/ZIP/PDF/Image).
     *
     * @return array{text: string, mime: string, notes: array<int, string>}
     */
    private static function extractTextFromBytes(string $bytes, string $ext, string $filename): array
    {
        $notes = [];
        switch ($ext) {
            case 'json':
                return ['text' => $bytes, 'mime' => 'application/json', 'notes' => $notes];
            case 'yaml':
            case 'yml':
                return ['text' => $bytes, 'mime' => 'application/yaml', 'notes' => $notes];
            case 'csv':
                return ['text' => $bytes, 'mime' => 'text/csv', 'notes' => $notes];
            case 'html':
            case 'htm':
            case 'xml':
                $stripped = html_entity_decode(strip_tags(preg_replace('/<(script|style)\b[^>]*>.*?<\/\1>/is', ' ', $bytes) ?? $bytes), ENT_QUOTES, 'UTF-8');
                $stripped = preg_replace('/[ \t]+/', ' ', $stripped) ?? $stripped;
                return ['text' => trim($stripped), 'mime' => $ext === 'xml' ? 'application/xml' : 'text/html', 'notes' => $notes];
            case 'docx':
                if (!class_exists(ZipArchive::class)) {
                    $notes[] = 'ZipArchive unavailable on server; DOCX XML extraction skipped.';
                    return ['text' => '', 'mime' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'notes' => $notes];
                }
                $tmp = tempnam(sys_get_temp_dir(), 'hpdi_docx_');
                file_put_contents($tmp, $bytes);
                $text = '';
                $za = new ZipArchive();
                if ($za->open($tmp) === true) {
                    $xml = $za->getFromName('word/document.xml');
                    if (is_string($xml)) {
                        $xml = str_replace(['</w:p>', '</w:tr>', '<w:br/>'], ["\n", "\n", "\n"], $xml);
                        $text = trim(html_entity_decode(strip_tags($xml), ENT_QUOTES, 'UTF-8'));
                    }
                    $za->close();
                } else {
                    $notes[] = 'DOCX archive could not be opened deterministically.';
                }
                @unlink($tmp);
                return ['text' => $text, 'mime' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'notes' => $notes];
            case 'zip':
                if (!class_exists(ZipArchive::class)) {
                    $notes[] = 'ZipArchive unavailable on server; ZIP extraction skipped.';
                    return ['text' => '', 'mime' => 'application/zip', 'notes' => $notes];
                }
                $tmp = tempnam(sys_get_temp_dir(), 'hpdi_zip_');
                file_put_contents($tmp, $bytes);
                $parts = [];
                $za = new ZipArchive();
                if ($za->open($tmp) === true) {
                    $processed = 0;
                    $totalBytesRead = 0;
                    for ($i = 0; $i < $za->numFiles && $processed < self::MAX_ZIP_ENTRIES; $i++) {
                        $stat = $za->statIndex($i);
                        $name = (string)($stat['name'] ?? '');
                        // Strict zip-slip defense (POSIX + Windows separators + null bytes)
                        if ($name === '' || str_contains($name, '..') || str_contains($name, '\\') || str_contains($name, "\0") || str_starts_with($name, '/') || str_ends_with($name, '/')) {
                            continue;
                        }
                        $entrySize = (int)($stat['size'] ?? 0);
                        if ($entrySize > 2 * 1024 * 1024 || ($totalBytesRead + $entrySize) > 4 * 1024 * 1024) {
                            $notes[] = "Skipped oversized archive entry: {$name}";
                            continue;
                        }
                        $innerExt = strtolower(pathinfo($name, PATHINFO_EXTENSION));
                        if (!in_array($innerExt, ['txt', 'md', 'markdown', 'json', 'yaml', 'yml', 'csv', 'html', 'htm', 'xml', 'pdf', 'docx'], true)) {
                            continue;
                        }
                        $innerBytes = $za->getFromIndex($i);
                        if (is_string($innerBytes) && $innerBytes !== '') {
                            $totalBytesRead += strlen($innerBytes);
                            $inner = self::extractTextFromBytes($innerBytes, $innerExt, $name);
                            $parts[] = "=== FILE: {$name} ===\n" . mb_substr($inner['text'], 0, 25000);
                            $notes = array_merge($notes, $inner['notes']);
                            $processed++;
                        }
                    }
                    $za->close();
                    if ($processed === 0) {
                        $notes[] = 'ZIP archive contained no supported documentation files.';
                    }
                }
                @unlink($tmp);
                return ['text' => implode("\n\n", $parts), 'mime' => 'application/zip', 'notes' => $notes];
            case 'pdf':
                $pdfText = self::extractTextFromPdfBytes($bytes);
                if (trim($pdfText) === '') {
                    $notes[] = 'PDF appears to be image/scanned only; deterministic text extraction yielded empty text. OCR/vision AI or text copy required.';
                } else {
                    $notes[] = 'Text extracted from PDF via deterministic stream decoder; verify complex tables manually.';
                }
                return ['text' => $pdfText, 'mime' => 'application/pdf', 'notes' => $notes];
            case 'png':
            case 'jpg':
            case 'jpeg':
            case 'webp':
                $notes[] = "Image documentation ({$filename}) securely stored. Deterministic OCR is unavailable without a funded vision AI model; supply text/JSON/PDF or wait for AI vision funding.";
                return ['text' => '', 'mime' => 'image/' . ($ext === 'jpg' ? 'jpeg' : $ext), 'notes' => $notes];
            default:
                return ['text' => $bytes, 'mime' => 'text/plain', 'notes' => $notes];
        }
    }

    /**
     * Pure-PHP best-effort PDF text extraction supporting FlateDecode streams & literal strings.
     */
    private static function extractTextFromPdfBytes(string $bytes): string
    {
        $chunks = [];
        if (preg_match_all('/stream\r?\n(.*?)\r?\nendstream/s', $bytes, $matches)) {
            foreach ($matches[1] as $rawStream) {
                $decoded = function_exists('gzuncompress') ? @gzuncompress($rawStream) : false;
                $data = is_string($decoded) ? $decoded : $rawStream;
                if (preg_match_all('/\(([^()\\\\]*(?:\\\\.[^()\\\\]*)*)\)\s*Tj/s', $data, $tjs)) {
                    $chunks[] = implode(' ', $tjs[1]);
                }
                if (preg_match_all('/\[(.*?)\]\s*TJ/s', $data, $tjsArr)) {
                    foreach ($tjsArr[1] as $arrStr) {
                        if (preg_match_all('/\(([^()\\\\]*(?:\\\\.[^()\\\\]*)*)\)/s', $arrStr, $parts)) {
                            $chunks[] = implode('', $parts[1]);
                        }
                    }
                }
            }
        }
        $text = implode("\n", $chunks);
        $text = stripcslashes($text);
        return trim(preg_replace('/[ \t]+/', ' ', $text) ?? $text);
    }

    /**
     * Strict HTTPS SSRF-guarded remote documentation fetcher.
     *
     * @return array{body: string, mime: string}
     */
    private static function safeFetchDocumentationUrl(string $url): array
    {
        $currentUrl = $url;
        $maxRedirects = 3;

        for ($hop = 0; $hop <= $maxRedirects; $hop++) {
            $parsed = parse_url($currentUrl);
            if (!$parsed || strtolower((string)($parsed['scheme'] ?? '')) !== 'https') {
                throw new \InvalidArgumentException('Only HTTPS documentation URLs are allowed.');
            }
            if (!empty($parsed['user']) || !empty($parsed['pass'])) {
                throw new \InvalidArgumentException('URLs containing embedded credentials are rejected.');
            }
            $host = strtolower(trim((string)($parsed['host'] ?? ''), '[]'));
            $port = isset($parsed['port']) ? (int)$parsed['port'] : 443;
            if ($port !== 443) {
                throw new \InvalidArgumentException('Only standard HTTPS port 443 is permitted.');
            }
            if ($host === '' || $host === 'localhost' || str_ends_with($host, '.local') || str_ends_with($host, '.internal')) {
                throw new \InvalidArgumentException('Remote host rejected by SSRF policy.');
            }

            $resolvedIps = [];
            if (filter_var($host, FILTER_VALIDATE_IP)) {
                $resolvedIps[] = $host;
            } else {
                $records = @dns_get_record($host, DNS_A | DNS_AAAA) ?: [];
                foreach ($records as $rec) {
                    if (!empty($rec['ip'])) {
                        $resolvedIps[] = (string)$rec['ip'];
                    }
                    if (!empty($rec['ipv6'])) {
                        $resolvedIps[] = (string)$rec['ipv6'];
                    }
                }
            }
            if (empty($resolvedIps)) {
                throw new \RuntimeException('Could not resolve documentation host IP address.');
            }
            $pinnedIp = null;
            foreach ($resolvedIps as $ip) {
                if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
                    throw new \InvalidArgumentException('Remote IP rejected by SSRF policy (private/reserved/metadata address).');
                }
                if ($pinnedIp === null) {
                    $pinnedIp = $ip;
                }
            }

            $headers = [];
            $ch = curl_init($currentUrl);
            $resolveEntry = str_contains((string)$pinnedIp, ':') ? "[{$pinnedIp}]" : (string)$pinnedIp;
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_TIMEOUT => 8,
                CURLOPT_CONNECTTIMEOUT => 4,
                CURLOPT_USERAGENT => 'HACOS-DocIntake/1.0',
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_RESOLVE => ["{$host}:443:{$resolveEntry}"],
                CURLOPT_HEADERFUNCTION => static function ($curl, string $headerLine) use (&$headers): int {
                    $len = strlen($headerLine);
                    $parts = explode(':', $headerLine, 2);
                    if (count($parts) === 2) {
                        $headers[strtolower(trim($parts[0]))] = trim($parts[1]);
                    }
                    return $len;
                },
            ]);
            $body = curl_exec($ch);
            $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $mime = strtolower((string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE));
            $err = curl_error($ch);
            curl_close($ch);

            if ($body === false) {
                throw new \RuntimeException('Failed to fetch documentation URL: ' . ($err ?: 'network error'));
            }
            if (in_array($code, [301, 302, 303, 307, 308], true)) {
                $location = (string)($headers['location'] ?? '');
                if ($location === '' || $hop === $maxRedirects) {
                    throw new \InvalidArgumentException('Documentation URL exceeded safe redirect limit.');
                }
                if (str_starts_with($location, '/')) {
                    $currentUrl = "https://{$host}{$location}";
                } else {
                    $currentUrl = $location;
                }
                continue;
            }
            if ($code < 200 || $code >= 400) {
                throw new \RuntimeException("Failed to fetch documentation URL: HTTP {$code}");
            }
            if (strlen((string)$body) > self::MAX_URL_BYTES) {
                throw new \InvalidArgumentException('Remote documentation exceeds 2 MB limit.');
            }
            return ['body' => (string)$body, 'mime' => trim(explode(';', $mime)[0] ?: 'text/plain')];
        }
        throw new \RuntimeException('Failed to fetch documentation URL.');
    }

    /**
     * Deterministic parser for OpenAPI 3.x / Swagger 2.x JSON, Postman JSON, and unstructured API docs.
     *
     * @param array<int, string> $formatNotes
     * @return array<string, mixed>
     */
    private static function parseDocumentationDeterministically(
        string $text,
        string $providerNameInput,
        string $domainInput,
        string $mimeType,
        array $formatNotes
    ): array {
        $spec = [
            'format_detected' => 'unstructured_text',
            'provider_name' => $providerNameInput,
            'spec_version' => null,
            'detected_domain' => $domainInput !== '' ? $domainInput : 'general',
            'base_urls' => [],
            'auth_methods' => [],
            'endpoints' => [],
            'parameters_sample' => [],
            'error_codes' => [],
            'rate_limits' => [],
            'webhooks' => [],
            'pricing_mentions' => [],
            'format_notes' => $formatNotes,
        ];

        $trimL = ltrim($text);
        if ($trimL !== '' && ($trimL[0] === '{' || $trimL[0] === '[')) {
            $json = json_decode($text, true);
            if (is_array($json)) {
                // Case A: OpenAPI 3.x / Swagger 2.x
                if (isset($json['openapi']) || isset($json['swagger'])) {
                    $spec['format_detected'] = isset($json['openapi']) ? 'openapi_' . $json['openapi'] : 'swagger_' . $json['swagger'];
                    $spec['spec_version'] = (string)($json['info']['version'] ?? '');
                    if ($spec['provider_name'] === '' && !empty($json['info']['title'])) {
                        $spec['provider_name'] = (string)$json['info']['title'];
                    }
                    foreach ($json['servers'] ?? [] as $srv) {
                        if (!empty($srv['url'])) {
                            $spec['base_urls'][] = (string)$srv['url'];
                        }
                    }
                    if (empty($spec['base_urls']) && !empty($json['host'])) {
                        $scheme = ($json['schemes'][0] ?? 'https');
                        $spec['base_urls'][] = "{$scheme}://{$json['host']}" . ($json['basePath'] ?? '');
                    }
                    $schemes = $json['components']['securitySchemes'] ?? ($json['securityDefinitions'] ?? []);
                    foreach ($schemes as $name => $sc) {
                        $spec['auth_methods'][] = trim(($sc['type'] ?? 'custom') . ' (' . ($sc['name'] ?? ($sc['scheme'] ?? $name)) . ')');
                    }
                    foreach ($json['paths'] ?? [] as $path => $ops) {
                        if (!is_array($ops)) {
                            continue;
                        }
                        foreach ($ops as $method => $op) {
                            $mUp = strtoupper((string)$method);
                            if (!in_array($mUp, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'], true)) {
                                continue;
                            }
                            $spec['endpoints'][] = [
                                'method' => $mUp,
                                'path' => (string)$path,
                                'summary' => mb_substr((string)($op['summary'] ?? ($op['operationId'] ?? '')), 0, 120),
                            ];
                            foreach ($op['parameters'] ?? [] as $pm) {
                                if (!empty($pm['name']) && count($spec['parameters_sample']) < 30) {
                                    $spec['parameters_sample'][] = (string)$pm['name'];
                                }
                            }
                        }
                    }
                    foreach (array_keys($json['webhooks'] ?? []) as $wh) {
                        $spec['webhooks'][] = (string)$wh;
                    }
                } elseif (isset($json['info']['schema']) && str_contains((string)$json['info']['schema'], 'postman')) {
                    // Case B: Postman Collection
                    $spec['format_detected'] = 'postman_collection';
                    if ($spec['provider_name'] === '' && !empty($json['info']['name'])) {
                        $spec['provider_name'] = (string)$json['info']['name'];
                    }
                    $walk = static function (array $items) use (&$walk, &$spec): void {
                        foreach ($items as $it) {
                            if (isset($it['item']) && is_array($it['item'])) {
                                $walk($it['item']);
                            } elseif (isset($it['request']) && is_array($it['request'])) {
                                $rawUrl = is_array($it['request']['url'] ?? null) ? ($it['request']['url']['raw'] ?? '') : (string)($it['request']['url'] ?? '');
                                $pathOnly = (string)(parse_url($rawUrl, PHP_URL_PATH) ?: $rawUrl);
                                $spec['endpoints'][] = [
                                    'method' => strtoupper((string)($it['request']['method'] ?? 'GET')),
                                    'path' => mb_substr($pathOnly, 0, 160),
                                    'summary' => mb_substr((string)($it['name'] ?? ''), 0, 120),
                                ];
                            }
                        }
                    };
                    $walk($json['item'] ?? []);
                }
            }
        }

        // Regex extraction fallback / enrichment across raw text
        if (empty($spec['base_urls']) && preg_match_all('#https://[a-z0-9.-]+\.[a-z]{2,}(?:/[a-zA-Z0-9._/-]*)?#i', $text, $uMatches)) {
            $spec['base_urls'] = array_values(array_unique(array_slice($uMatches[0], 0, 6)));
        }
        if (empty($spec['endpoints']) && preg_match_all('/\b(GET|POST|PUT|PATCH|DELETE)\s+((?:\/|https?:\/\/)[a-zA-Z0-9._\/:{}-]+)/i', $text, $epMatches, PREG_SET_ORDER)) {
            $seen = [];
            foreach ($epMatches as $em) {
                $m = strtoupper($em[1]);
                $p = mb_substr($em[2], 0, 160);
                $k = "{$m} {$p}";
                if (!isset($seen[$k]) && count($spec['endpoints']) < 50) {
                    $seen[$k] = true;
                    $spec['endpoints'][] = ['method' => $m, 'path' => $p, 'summary' => ''];
                }
            }
        }
        if (empty($spec['auth_methods'])) {
            foreach (['Bearer\s+token' => 'Bearer Token', 'x-api-key' => 'Header x-api-key', 'api-key' => 'Header api-key', 'Authorization:\s*Basic' => 'HTTP Basic Auth', 'HMAC[-_ ]?SHA' => 'HMAC Signature', 'OAuth\s*2' => 'OAuth 2.0'] as $pat => $lbl) {
                if (preg_match('/' . $pat . '/i', $text)) {
                    $spec['auth_methods'][] = $lbl;
                }
            }
        }
        if (preg_match_all('/\b(400|401|402|403|404|409|422|429|500|502|503|504)\b/', $text, $errMatches)) {
            $spec['error_codes'] = array_values(array_unique($errMatches[1]));
            sort($spec['error_codes']);
        }
        if (preg_match_all('/\b\d+\s*(?:requests?|req)\s*(?:per|\/)\s*(?:min|minute|sec|second|hour|day)\b|\brpm\s*[:=]?\s*\d+/i', $text, $rlMatches)) {
            $spec['rate_limits'] = array_values(array_unique(array_slice($rlMatches[0], 0, 6)));
        }
        if (empty($spec['webhooks']) && preg_match_all('/(?:webhook|callback|x-[a-z0-9-]+-signature|event)\s*[:=]?\s*([a-z0-9._-]{3,40})/i', $text, $whMatches)) {
            $spec['webhooks'] = array_values(array_unique(array_slice($whMatches[1], 0, 10)));
        }
        if (preg_match_all('/(?:₦|NGN|USD|\$)\s?\d[\d,]*(?:\.\d{1,2})?/u', $text, $prMatches)) {
            $spec['pricing_mentions'] = array_values(array_unique(array_slice($prMatches[0], 0, 12)));
        }

        // Domain auto-detection if not supplied
        if ($domainInput === '') {
            $lower = strtolower($text);
            if (preg_match('/\b(nin|bvn|nimc|ipe|identity|kyc|verification|cac)\b/', $lower)) {
                $spec['detected_domain'] = 'identity';
            } elseif (preg_match('/\b(airtime|data|vtu|electricity|cable|meter|dstv|mtn|airtel|glo)\b/', $lower)) {
                $spec['detected_domain'] = 'telecom';
            } elseif (preg_match('/\b(paystack|flutterwave|payment|checkout|dva|settlement|transfer|bank)\b/', $lower)) {
                $spec['detected_domain'] = 'payment';
            } elseif (preg_match('/\b(sms|otp|smtp|email|whatsapp|termii|messaging)\b/', $lower)) {
                $spec['detected_domain'] = 'messaging';
            } elseif (preg_match('/\b(openai|runware|gemini|anthropic|llm|embedding|token)\b/', $lower)) {
                $spec['detected_domain'] = 'ai';
            }
        }

        $spec['parameters_sample'] = array_values(array_unique($spec['parameters_sample']));
        return $spec;
    }

    /**
     * Cross-check candidate provider against existing DB registries & PHP adapters to prevent duplicates.
     *
     * @param array<string, mixed> $spec
     * @return array<string, mixed>
     */
    private static function assessAgainstExistingPlatform(Database $db, string $providerName, array $spec, string $apiRoot): array
    {
        $needle = strtolower(preg_replace('/[^a-z0-9]/i', '', $providerName) ?: '');
        $matches = [];

        try {
            foreach ($db->fetchAll('SELECT id, name, provider_type, base_url, is_active FROM providers') as $p) {
                $pSlug = strtolower(preg_replace('/[^a-z0-9]/i', '', (string)$p['name']) ?: '');
                if ($needle !== '' && (str_contains($pSlug, $needle) || str_contains($needle, $pSlug))) {
                    $matches[] = ['source' => 'providers', 'id' => $p['id'], 'name' => $p['name'], 'type' => $p['provider_type'], 'is_active' => (bool)$p['is_active']];
                }
            }
        } catch (Throwable) {
        }
        try {
            foreach ($db->fetchAll('SELECT id, display_name, category, adapter_class, availability_status FROM hacos_outbound_providers') as $op) {
                $opSlug = strtolower(preg_replace('/[^a-z0-9]/i', '', (string)$op['display_name']) ?: '');
                if ($needle !== '' && (str_contains($opSlug, $needle) || str_contains($needle, $opSlug))) {
                    $matches[] = ['source' => 'hacos_outbound_providers', 'id' => $op['id'], 'name' => $op['display_name'], 'adapter' => $op['adapter_class'], 'status' => $op['availability_status']];
                }
            }
        } catch (Throwable) {
        }
        try {
            foreach ($db->fetchAll('SELECT id, provider_code, display_name, status FROM hacos_ai_providers') as $ap) {
                $apSlug = strtolower(preg_replace('/[^a-z0-9]/i', '', (string)$ap['display_name'] . $ap['provider_code']) ?: '');
                if ($needle !== '' && (str_contains($apSlug, $needle) || str_contains($needle, $apSlug))) {
                    $matches[] = ['source' => 'hacos_ai_providers', 'id' => $ap['id'], 'name' => $ap['display_name'], 'status' => $ap['status']];
                }
            }
        } catch (Throwable) {
        }
        if ($apiRoot !== '' && is_dir($apiRoot . '/services')) {
            foreach (@scandir($apiRoot . '/services') ?: [] as $f) {
                if (str_ends_with($f, 'Adapter.php')) {
                    $aSlug = strtolower(preg_replace('/[^a-z0-9]/i', '', str_replace('Adapter.php', '', $f)) ?: '');
                    if ($needle !== '' && $aSlug !== '' && (str_contains($aSlug, $needle) || str_contains($needle, $aSlug))) {
                        $matches[] = ['source' => 'php_adapter_file', 'file' => "backend/services/{$f}"];
                    }
                }
            }
        }

        return [
            'has_existing_match' => !empty($matches),
            'recommendation' => !empty($matches) ? 'EXTEND_EXISTING_INTEGRATION_DO_NOT_DUPLICATE' : 'NEW_ADAPTER_CANDIDATE',
            'matches' => $matches,
        ];
    }

    /**
     * @param array<string, mixed> $spec
     * @param array<int, string> $formatNotes
     * @return array<int, array<string, string>>
     */
    private static function identifyDocumentationGaps(array $spec, array $formatNotes, bool $injFlagged): array
    {
        $gaps = [];
        if (empty($spec['base_urls'])) {
            $gaps[] = ['severity' => 'high', 'item' => 'base_url', 'detail' => 'No HTTPS base URL identified. Required before adapter configuration.'];
        }
        if (empty($spec['auth_methods'])) {
            $gaps[] = ['severity' => 'high', 'item' => 'authentication', 'detail' => 'Authentication method (Bearer/API Key/Basic/HMAC/OAuth) not explicitly detected.'];
        }
        if (empty($spec['endpoints'])) {
            $gaps[] = ['severity' => 'high', 'item' => 'endpoints', 'detail' => 'No REST endpoint signatures detected. Supply OpenAPI/Postman JSON or text endpoint list.'];
        }
        if (empty($spec['pricing_mentions'])) {
            $gaps[] = ['severity' => 'medium', 'item' => 'wholesale_pricing', 'detail' => 'No wholesale tariff/unit pricing detected. Required by FIN before margin configuration.'];
        }
        if (empty($spec['webhooks'])) {
            $gaps[] = ['severity' => 'medium', 'item' => 'webhooks', 'detail' => 'No webhook callback/signature headers detected. Confirm polling vs webhook requery flow.'];
        }
        if (empty($spec['rate_limits'])) {
            $gaps[] = ['severity' => 'low', 'item' => 'rate_limits', 'detail' => 'Rate limits not stated; apply conservative default throttling until confirmed.'];
        }
        if (empty($spec['error_codes'])) {
            $gaps[] = ['severity' => 'low', 'item' => 'error_codes', 'detail' => 'HTTP/domain error codes not listed; define retryable vs terminal mappings before live rollout.'];
        }
        if ($injFlagged) {
            $gaps[] = ['severity' => 'critical', 'item' => 'prompt_injection_flag', 'detail' => 'Documentation triggered prompt-injection heuristics; requires manual security review before AI consumption.'];
        }
        foreach ($formatNotes as $fn) {
            $gaps[] = ['severity' => 'info', 'item' => 'extraction_note', 'detail' => $fn];
        }
        return $gaps;
    }

    /**
     * @param array<string, mixed> $spec
     * @param array<string, mixed> $dupCheck
     * @return array<string, mixed>
     */
    private static function buildIntegrationAssessment(string $domain, array $spec, array $dupCheck): array
    {
        $affectedTables = ['providers', 'provider_service_mappings', 'hacos_outbound_providers', 'hacos_api_incidents'];
        $affectedServices = ['ProviderManager.php', 'IntelligentRoutingService.php', 'HacosOutboundProviderService.php'];
        if ($domain === 'telecom') {
            $affectedTables = array_merge($affectedTables, ['telecom_plans', 'transactions', 'wallet_ledger']);
            $affectedServices[] = 'FulfilmentRouterService.php';
        } elseif ($domain === 'identity') {
            $affectedTables = array_merge($affectedTables, ['service_catalogue', 'verification_records', 'modification_requests', 'wallet_ledger']);
            $affectedServices[] = 'FulfilmentRouterService.php';
        } elseif ($domain === 'payment') {
            $affectedTables = array_merge($affectedTables, ['payment_records', 'accounting_entries', 'wallet_ledger']);
            $affectedServices[] = 'AccountingService.php';
        } elseif ($domain === 'ai') {
            $affectedTables = ['hacos_ai_providers', 'hacos_ai_models', 'hacos_ai_provider_circuits'];
            $affectedServices = ['HacosAiProviderService.php', 'AiProviderGateway.php'];
        }
        return [
            'service_domain' => $domain,
            'duplicate_strategy' => $dupCheck['recommendation'],
            'endpoints_count' => count($spec['endpoints'] ?? []),
            'affected_backend_services' => array_values(array_unique($affectedServices)),
            'affected_database_tables' => array_values(array_unique($affectedTables)),
            'affected_frontend_areas' => ['Admin → Provider Management', 'Admin → HACOS API & Integrations', 'Admin → Pricing & Margins'],
            'required_controls' => [
                'Idempotency key enforcement on debit/order creation',
                'Fail-closed webhook HMAC signature verification',
                'Zero credential exposure (store encrypted outside KB)',
                'Wholesale cost > retail price safeguard before activation',
                'Timeout, retry, and safe pending-requery state handling',
            ],
            'ceo_approval_required_before_live' => true,
        ];
    }

    /**
     * @param array<string, mixed> $dupCheck
     * @param array<string, mixed> $spec
     * @param array<int, array<string, string>> $ambiguities
     * @return array<string, mixed>
     */
    private static function buildImplementationPlan(
        string $providerName,
        string $domain,
        array $dupCheck,
        array $spec,
        array $ambiguities
    ): array {
        $specialists = ['AIDEV', 'AIE-DEV-INT', 'AIE-DEV-BE', 'AIE-DEV-QA', 'AIE-DEV-DEP'];
        if (in_array($domain, ['payment', 'telecom', 'identity'], true)) {
            $specialists[] = 'AIE-DEV-DB';
        }
        return [
            'workflow_standard' => 'HACOS 16-Step Developer Lifecycle',
            'assigned_specialists' => array_values(array_unique($specialists)),
            'test_matrix' => [
                'successful_transaction',
                'failed_transaction_with_safe_refund_guard',
                'pending_transaction_with_requery_resolution',
                'duplicate_idempotency_submission',
                'upstream_timeout_and_non_json_response',
                'webhook_signature_valid_and_invalid_rejection',
            ],
            'action_mode' => !empty($dupCheck['has_existing_match']) ? 'extend_existing_adapter' : 'build_new_adapter_from_BaseProviderAdapter',
            'ambiguities_to_clarify' => count($ambiguities),
            'endpoints_to_implement' => count($spec['endpoints'] ?? []),
        ];
    }

    /**
     * @param array<string, mixed> $dupCheck
     * @return array<string, mixed>
     */
    private static function buildDeploymentRollbackManifest(
        string $intakeCode,
        string $providerName,
        string $domain,
        array $dupCheck
    ): array {
        return [
            'intake_code' => $intakeCode,
            'target_environment' => 'staging_first_then_ceo_approved_production',
            'backup_plan' => 'Snapshot affected adapter PHP files, providers row, and pricing catalogue rows to /home/qfqzpeqx/_prod_backups/ before deploy.',
            'dual_mirror_required' => 'Deploy PHP updates identically to both public_html/api/ and public_html/backend/, then opcache_invalidate().',
            'rollback_plan' => 'Disable provider via providers.is_active=0 (or revert routing priority), restore backed-up adapter file, invalidate OPcache, verify existing fallback provider handles traffic.',
            'production_gate' => 'Requires explicit CEO sign-off on wholesale pricing, encrypted credentials, and sandbox test evidence.',
            'duplicate_warning' => !empty($dupCheck['has_existing_match']),
        ];
    }

    /**
     * Create a linked 16-step `hacos_developer_tasks` record assigned to `AIE-DEV-INT` (API Integration AI).
     *
     * @param array<string, mixed> $spec
     * @param array<int, array<string, string>> $ambiguities
     * @param array<string, mixed> $plan
     * @param array<string, mixed> $ctx
     */
    private static function createLinkedDevTask(
        Database $db,
        string $intakeCode,
        string $providerName,
        string $domain,
        array $spec,
        array $ambiguities,
        array $plan,
        array $ctx
    ): ?string {
        try {
            $taskCode = 'DEV-INT-' . strtoupper(substr(preg_replace('/[^A-Z0-9]/', '', strtoupper($intakeCode)), -8));
            $exists = $db->fetchOne('SELECT task_code FROM hacos_developer_tasks WHERE task_code = :tc LIMIT 1', ['tc' => $taskCode]);
            if ($exists) {
                return (string)$exists['task_code'];
            }
            $owner = $db->fetchOne('SELECT id FROM hacos_ai_employees WHERE employee_code = "AIE-DEV-INT" AND status = "active" LIMIT 1');
            $ownerId = !empty($owner['id']) ? (string)$owner['id'] : null;

            $stepStates = [];
            foreach (HacosDeveloperWorkforceService::WORKFLOW_16_STEPS as $st) {
                $stepStates[] = [
                    'step' => $st['step'],
                    'code' => $st['code'],
                    'title' => $st['title'],
                    'phase' => $st['phase'],
                    'status' => $st['step'] === 1 ? 'in_progress' : 'pending',
                    'notes' => $st['step'] === 1 ? "Initialized from Provider Doc Intake {$intakeCode} (deterministic_non_llm)." : '',
                    'updated_at' => $st['step'] === 1 ? gmdate('c') : null,
                    'updated_by' => $st['step'] === 1 ? 'svc_provider_doc_intake' : null,
                ];
            }

            $db->execute(
                'INSERT INTO hacos_developer_tasks
                 (id, task_code, title, objective, task_category, department_code, target_area, target_environment, risk_level, priority,
                  current_step, step_states_json, affected_files_json, acceptance_criteria_json, verification_evidence_json, status, owner_type, owner_ai_employee_id, created_by, created_at, updated_at)
                 VALUES
                 (:id, :tc, :t, :obj, "api_integration", "DEV", :area, "production_plan_only", "medium", "high",
                  1, :steps, "[]", :ac, :ev, "awaiting_approval", "ai_employee", :oai, :uid, NOW(), NOW())',
                [
                    'id' => Security::generateUuid(),
                    'tc' => mb_substr($taskCode, 0, 32),
                    't' => mb_substr("Provider Integration Assessment: {$providerName} ({$intakeCode})", 0, 190),
                    'obj' => sprintf(
                        'Assess and stage-plan integration for %s (%s). Extracted %d endpoint(s), %d ambiguity item(s). Assigned specialists: %s. Production activation blocked until explicit CEO approval.',
                        $providerName,
                        $domain,
                        count($spec['endpoints'] ?? []),
                        count($ambiguities),
                        implode(', ', $plan['assigned_specialists'] ?? ['AIE-DEV-INT'])
                    ),
                    'area' => mb_substr($domain . '_provider', 0, 80),
                    'steps' => json_encode($stepStates, JSON_UNESCAPED_SLASHES) ?: '[]',
                    'ac' => json_encode($plan['test_matrix'] ?? [], JSON_UNESCAPED_SLASHES) ?: '[]',
                    'ev' => json_encode(['intake_code' => $intakeCode, 'analysis_mode' => 'deterministic_non_llm'], JSON_UNESCAPED_SLASHES) ?: '{}',
                    'oai' => $ownerId,
                    'uid' => $ctx['user_id'] ?? 'usr_superadmin',
                ]
            );
            return $taskCode;
        } catch (Throwable) {
            return null;
        }
    }
}
