<?php
/**
 * @file HacosKnowledgeAutoSyncService.php
 * Automatic, checksum-gated knowledge maintenance service for HACOS.
 *
 * Capabilities:
 * - Scans live docs/HOCOS_KNOWLEDGE/*.md (strictly ignores _history/ and export/).
 * - Generates a fresh live runtime inventory doc (HOCOS-LIVE-RUNTIME) from the ACTUAL
 *   MySQL database (never overwrites live counts with stale archived snapshots).
 * - Assigns accurate owning department_code + shared_departments_json so ALL 13 departments
 *   (EXEC, FIN, OPS, CS, TECH, DEV, MKT, SALES, HR, COMP, ACAD, API, DES) have current,
 *   published, chunked, searchable knowledge directly in MySQL.
 * - Uses SHA-256 content checksums so unchanged ticks complete quickly with zero DB churn.
 * - Safely versions updated documents, supersedes prior versions, re-chunks using
 *   HacosKnowledgeService::chunkText(), scans prompt-injection risk, and records results
 *   in system_settings (`hacos_kb_autosync_state`) and `hacos_audit_events`.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Security;
use Throwable;

class HacosKnowledgeAutoSyncService
{
    /**
     * Authoritative mapping from knowledge filename to doc metadata and department ownership.
     *
     * @return array<string, array{code: string, dept: string, shared: array<int, string>, cls: string, aud: string}>
     */
    private static function docMap(): array
    {
        return [
            '01_MASTER_SYSTEM_KNOWLEDGE.md' => ['code' => 'HOCOS-01', 'dept' => 'EXEC', 'shared' => ['OPS', 'TECH', 'DEV', 'FIN', 'CS', 'COMP', 'HR', 'MKT', 'SALES', 'ACAD', 'API', 'DES'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '02_COMPLETE_PROJECT_DIRECTORY.md' => ['code' => 'HOCOS-02', 'dept' => 'DEV', 'shared' => ['TECH', 'API', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '03_BACKEND_ARCHITECTURE.md' => ['code' => 'HOCOS-03', 'dept' => 'TECH', 'shared' => ['DEV', 'API', 'OPS', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '04_FRONTEND_ARCHITECTURE.md' => ['code' => 'HOCOS-04', 'dept' => 'DES', 'shared' => ['DEV', 'TECH', 'MKT', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '05_PRODUCTION_DATABASE_SCHEMA.md' => ['code' => 'HOCOS-05', 'dept' => 'TECH', 'shared' => ['DEV', 'FIN', 'COMP', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '06_CPANEL_AND_HOSTING_INFRASTRUCTURE.md' => ['code' => 'HOCOS-06', 'dept' => 'TECH', 'shared' => ['DEV', 'OPS', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '07_DOMAINS_AND_SUBDOMAINS.md' => ['code' => 'HOCOS-07', 'dept' => 'TECH', 'shared' => ['MKT', 'API', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '08_API_AND_PROVIDER_INTEGRATIONS.md' => ['code' => 'HOCOS-08', 'dept' => 'API', 'shared' => ['TECH', 'DEV', 'OPS', 'FIN', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '09_WALLET_PAYMENT_AND_ACCOUNTING.md' => ['code' => 'HOCOS-09', 'dept' => 'FIN', 'shared' => ['COMP', 'OPS', 'CS', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '10_BUSINESS_SERVICES_AND_OPERATIONS.md' => ['code' => 'HOCOS-10', 'dept' => 'OPS', 'shared' => ['SALES', 'MKT', 'CS', 'FIN', 'ACAD', 'DES', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '11_AI_STAFF_RESPONSIBILITIES.md' => ['code' => 'HOCOS-11', 'dept' => 'HR', 'shared' => ['EXEC', 'OPS', 'FIN', 'CS', 'TECH', 'DEV', 'MKT', 'SALES', 'COMP', 'ACAD', 'API', 'DES'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '12_CEO_APPROVAL_AND_SECURITY_POLICY.md' => ['code' => 'HOCOS-12', 'dept' => 'COMP', 'shared' => ['EXEC', 'FIN', 'TECH', 'DEV', 'OPS', 'HR'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '13_DEPLOYMENT_BACKUP_AND_RECOVERY.md' => ['code' => 'HOCOS-13', 'dept' => 'TECH', 'shared' => ['DEV', 'COMP', 'OPS', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '14_TROUBLESHOOTING_AND_ERROR_REFERENCE.md' => ['code' => 'HOCOS-14', 'dept' => 'OPS', 'shared' => ['TECH', 'DEV', 'CS', 'API', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '15_SECRET_CONFIGURATION_INVENTORY.md' => ['code' => 'HOCOS-15', 'dept' => 'COMP', 'shared' => ['TECH', 'EXEC'], 'cls' => 'confidential', 'aud' => 'executive_only'],
            '16_FUTURE_DEVELOPMENT_GUIDELINES.md' => ['code' => 'HOCOS-16', 'dept' => 'DEV', 'shared' => ['TECH', 'API', 'DES', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '17_KNOWLEDGE_CHANGELOG.md' => ['code' => 'HOCOS-17', 'dept' => 'EXEC', 'shared' => ['COMP', 'DEV', 'OPS', 'TECH'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '18_STAFFING_AND_ORG_GOVERNANCE.md' => ['code' => 'KB-STAFF-GOV-018', 'dept' => 'HR', 'shared' => ['EXEC', 'COMP', 'OPS', 'FIN'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '19_CUSTOMER_SUPPORT_FAQ_AND_ESCALATION.md' => ['code' => 'KB-CUST-FAQ-019', 'dept' => 'CS', 'shared' => ['OPS', 'SALES', 'FIN', 'EXEC'], 'cls' => 'public', 'aud' => 'customer_approved'],
            '20_PHASE5A_API_OPS_AND_WEBHOOKS.md' => ['code' => 'HOCOS-P5A-API-OPS', 'dept' => 'API', 'shared' => ['DEV', 'TECH', 'SALES', 'COMP', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '21_COMPLETE_PLATFORM_DASHBOARD_AND_MENU_INDEX.md' => ['code' => 'HOCOS-21', 'dept' => 'EXEC', 'shared' => ['OPS', 'CS', 'FIN', 'TECH', 'DEV', 'MKT', 'SALES', 'HR', 'COMP', 'ACAD', 'API', 'DES'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '22_ENTERPRISE_DEPARTMENT_AND_AI_EMPLOYEE_PROFILES.md' => ['code' => 'HOCOS-22', 'dept' => 'HR', 'shared' => ['EXEC', 'OPS', 'FIN', 'CS', 'TECH', 'DEV', 'MKT', 'SALES', 'COMP', 'ACAD', 'API', 'DES'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '23_CROSS_DEPARTMENT_DEPENDENCIES_AND_SYSTEM_QUALITY_AUDIT.md' => ['code' => 'HOCOS-23', 'dept' => 'OPS', 'shared' => ['EXEC', 'FIN', 'COMP', 'TECH', 'DEV', 'CS'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '24_CONTINUOUS_KNOWLEDGE_MAINTENANCE_LIFECYCLE.md' => ['code' => 'HOCOS-24', 'dept' => 'COMP', 'shared' => ['EXEC', 'TECH', 'DEV', 'OPS'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '25_CUSTOMER_GUIDE_IDENTITY_NIN_BVN_SERVICES.md' => ['code' => 'KB-CUST-ID-025', 'dept' => 'CS', 'shared' => ['OPS', 'SALES', 'EXEC'], 'cls' => 'public', 'aud' => 'customer_approved'],
            '26_CUSTOMER_GUIDE_TELECOM_UTILITIES_NECO_PRINTING.md' => ['code' => 'KB-CUST-UTIL-026', 'dept' => 'CS', 'shared' => ['OPS', 'SALES', 'DES', 'EXEC'], 'cls' => 'public', 'aud' => 'customer_approved'],
            '27_CUSTOMER_GUIDE_WALLET_PAYMENTS_REFERRALS_SECURITY.md' => ['code' => 'KB-CUST-WAL-027', 'dept' => 'CS', 'shared' => ['FIN', 'MKT', 'SALES', 'COMP', 'EXEC'], 'cls' => 'public', 'aud' => 'customer_approved'],
            '28_CUSTOMER_GUIDE_ACADEMY_PORTAL_AND_NAVIGATION.md' => ['code' => 'KB-CUST-ACAD-028', 'dept' => 'ACAD', 'shared' => ['CS', 'MKT', 'SALES', 'DES', 'EXEC'], 'cls' => 'public', 'aud' => 'customer_approved'],
            '29_MARKETING_OPERATING_PROCEDURES.md' => ['code' => 'KB-SOP-MKT-029', 'dept' => 'MKT', 'shared' => ['SALES', 'DES', 'CS', 'ACAD', 'COMP', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '30_SALES_AND_COMMERCIAL_OPERATING_PROCEDURES.md' => ['code' => 'KB-SOP-SALES-030', 'dept' => 'SALES', 'shared' => ['MKT', 'API', 'FIN', 'OPS', 'CS', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '31_DESIGN_AND_BRAND_SYSTEM_PROCEDURES.md' => ['code' => 'KB-SOP-DES-031', 'dept' => 'DES', 'shared' => ['MKT', 'DEV', 'ACAD', 'OPS', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '32_ACADEMY_LMS_AND_ADMISSIONS_PROCEDURES.md' => ['code' => 'KB-SOP-ACAD-032', 'dept' => 'ACAD', 'shared' => ['CS', 'MKT', 'SALES', 'DES', 'FIN', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '33_HR_WORKFORCE_AND_PERFORMANCE_PROCEDURES.md' => ['code' => 'KB-SOP-HR-033', 'dept' => 'HR', 'shared' => ['EXEC', 'COMP', 'OPS', 'FIN'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            '34_FINANCE_RECONCILIATION_AND_TREASURY_PROCEDURES.md' => ['code' => 'KB-SOP-FIN-034', 'dept' => 'FIN', 'shared' => ['COMP', 'OPS', 'CS', 'SALES', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            'API_ENDPOINT_INDEX.md' => ['code' => 'HOCOS-API', 'dept' => 'API', 'shared' => ['DEV', 'TECH', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            'DATABASE_RELATIONSHIP_DIAGRAM.md' => ['code' => 'HOCOS-ERD', 'dept' => 'DEV', 'shared' => ['TECH', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            'ENVIRONMENT_COMPARISON.md' => ['code' => 'HOCOS-ENV', 'dept' => 'TECH', 'shared' => ['DEV', 'COMP', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            'PROVIDER_CAPABILITY_MATRIX.md' => ['code' => 'HOCOS-PROV', 'dept' => 'OPS', 'shared' => ['API', 'TECH', 'FIN', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            'README.md' => ['code' => 'HOCOS-README', 'dept' => 'EXEC', 'shared' => ['OPS', 'TECH', 'DEV'], 'cls' => 'internal', 'aud' => 'internal_staff'],
            'SYSTEM_ARCHITECTURE.md' => ['code' => 'HOCOS-ARCH', 'dept' => 'TECH', 'shared' => ['DEV', 'API', 'EXEC'], 'cls' => 'internal', 'aud' => 'internal_staff'],
        ];
    }

    public static function resolveDocsDir(): ?string
    {
        $candidates = [
            dirname(__DIR__, 3) . '/docs/HOCOS_KNOWLEDGE',
            dirname(__DIR__, 4) . '/docs/HOCOS_KNOWLEDGE',
            dirname(__DIR__, 2) . '/docs/HOCOS_KNOWLEDGE',
        ];
        foreach ($candidates as $dir) {
            if (is_dir($dir)) {
                return $dir;
            }
        }
        return null;
    }

    /**
     * Run checksum-gated automatic synchronization into live MySQL knowledge tables.
     *
     * @return array<string, mixed>
     */
    public static function runSync(Database $db, bool $force = false, ?string $actorUserId = null, ?Request $request = null): array
    {
        $started = microtime(true);
        $docsDir = self::resolveDocsDir();
        $map = self::docMap();

        $fileChecksums = [];
        $diskFiles = [];
        if ($docsDir !== null) {
            foreach ($map as $filename => $meta) {
                $full = $docsDir . '/' . $filename;
                if (is_file($full) && is_readable($full)) {
                    $raw = (string)file_get_contents($full);
                    if (trim($raw) !== '') {
                        $hash = hash('sha256', $raw);
                        $fileChecksums[$filename] = $hash;
                        $diskFiles[$filename] = ['content' => $raw, 'hash' => $hash, 'bytes' => strlen($raw), 'meta' => $meta];
                    }
                }
            }
        }

        // Also compute live route count and MySQL runtime snapshot fingerprint (never from stale archive)
        $liveSnapshotMd = self::buildLiveRuntimeSnapshotMarkdown($db, count($diskFiles));
        $liveSnapHash = hash('sha256', $liveSnapshotMd['fingerprint_payload']);
        $codeFingerprint = self::computeSourceTreeFingerprint();
        $combinedHash = hash('sha256', json_encode($fileChecksums, JSON_UNESCAPED_SLASHES) . '|' . $liveSnapHash . '|' . $codeFingerprint);

        // Read previous sync state
        $prevState = [];
        try {
            $row = $db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "hacos_kb_autosync_state" LIMIT 1');
            if ($row && !empty($row['setting_value'])) {
                $prevState = json_decode((string)$row['setting_value'], true) ?: [];
            }
        } catch (Throwable) {
        }

        $prevHash = (string)($prevState['combined_checksum'] ?? '');
        $unchanged = !$force && $prevHash !== '' && hash_equals($prevHash, $combinedHash);

        $created = 0;
        $updated = 0;
        $deptRealigned = 0;
        $chunksWritten = 0;
        $skipped = 0;
        $redactionsApplied = 0;
        $indexMetadata = [];
        $errors = [];

        if (!$unchanged) {
            foreach ($diskFiles as $filename => $item) {
                try {
                    $res = self::upsertPublishedDocument(
                        $db,
                        $item['meta']['code'],
                        self::extractTitle($item['content'], $filename),
                        $filename,
                        $item['content'],
                        $item['hash'],
                        $item['meta']['dept'],
                        $item['meta']['shared'],
                        $item['meta']['cls'],
                        $item['meta']['aud'],
                        $actorUserId,
                        'Auto-synced from docs/HOCOS_KNOWLEDGE/' . $filename
                    );
                    if ($res['action'] === 'created') {
                        $created++;
                    } elseif ($res['action'] === 'updated') {
                        $updated++;
                    } elseif ($res['action'] === 'realigned') {
                        $deptRealigned++;
                    } else {
                        $skipped++;
                    }
                    $chunksWritten += (int)$res['chunks_written'];
                    $redactionsApplied += (int)($res['redactions_applied'] ?? 0);
                    $indexMetadata[] = [
                        'doc_code' => $item['meta']['code'],
                        'source_file' => $filename,
                        'department_code' => $item['meta']['dept'],
                        'version_number' => (int)($res['version_number'] ?? 1),
                        'sync_status' => (string)$res['action'],
                        'redactions_applied' => (int)($res['redactions_applied'] ?? 0),
                        'indexed_at_utc' => gmdate('c'),
                    ];
                } catch (Throwable $e) {
                    $errors[] = $filename . ': ' . mb_substr($e->getMessage(), 0, 120);
                }
            }

            // Upsert dynamic live runtime snapshot (never overwrites with archived data)
            try {
                $rtHash = hash('sha256', $liveSnapshotMd['markdown']);
                $res = self::upsertPublishedDocument(
                    $db,
                    'HOCOS-LIVE-RUNTIME',
                    'Live Platform Runtime & Departmental Readiness Snapshot',
                    'LIVE_RUNTIME_SNAPSHOT.md',
                    $liveSnapshotMd['markdown'],
                    $rtHash,
                    'EXEC',
                    ['OPS', 'TECH', 'DEV', 'FIN', 'CS', 'COMP', 'HR', 'MKT', 'SALES', 'ACAD', 'API', 'DES'],
                    'internal',
                    'internal_staff',
                    $actorUserId,
                    'Automatic live MySQL runtime snapshot refresh'
                );
                if ($res['action'] === 'created') {
                    $created++;
                } elseif ($res['action'] === 'updated') {
                    $updated++;
                } elseif ($res['action'] === 'realigned') {
                    $deptRealigned++;
                }
                $chunksWritten += (int)$res['chunks_written'];
                $redactionsApplied += (int)($res['redactions_applied'] ?? 0);
            } catch (Throwable $e) {
                $errors[] = 'HOCOS-LIVE-RUNTIME: ' . mb_substr($e->getMessage(), 0, 120);
            }

            // Auto-index live backend codebase architecture, DB schema metadata & provider config matrix (NO SECRETS)
            foreach (self::buildLiveArchitectureDocs($db) as $archDoc) {
                try {
                    $aHash = hash('sha256', $archDoc['markdown']);
                    $res = self::upsertPublishedDocument(
                        $db,
                        $archDoc['code'],
                        $archDoc['title'],
                        $archDoc['filename'],
                        $archDoc['markdown'],
                        $aHash,
                        $archDoc['dept'],
                        $archDoc['shared'],
                        'internal',
                        'internal_staff',
                        $actorUserId,
                        $archDoc['note']
                    );
                    if ($res['action'] === 'created') {
                        $created++;
                    } elseif ($res['action'] === 'updated') {
                        $updated++;
                    } elseif ($res['action'] === 'realigned') {
                        $deptRealigned++;
                    }
                    $chunksWritten += (int)$res['chunks_written'];
                    $redactionsApplied += (int)($res['redactions_applied'] ?? 0);
                    $indexMetadata[] = [
                        'doc_code' => $archDoc['code'],
                        'source_file' => $archDoc['filename'],
                        'department_code' => $archDoc['dept'],
                        'version_number' => (int)($res['version_number'] ?? 1),
                        'sync_status' => (string)$res['action'],
                        'redactions_applied' => (int)($res['redactions_applied'] ?? 0),
                        'indexed_at_utc' => gmdate('c'),
                    ];
                } catch (Throwable $e) {
                    $errors[] = $archDoc['code'] . ': ' . mb_substr($e->getMessage(), 0, 120);
                }
            }

            // Ensure every active department has at least one published department-owned profile doc
            try {
                $deptSeeded = self::ensureAllDepartmentPlaybooks($db, $actorUserId);
                $created += $deptSeeded['created'];
                $updated += $deptSeeded['updated'];
                $chunksWritten += $deptSeeded['chunks_written'];
            } catch (Throwable $e) {
                $errors[] = 'DEPT_PLAYBOOKS: ' . mb_substr($e->getMessage(), 0, 120);
            }
        } else {
            $skipped = count($diskFiles);
        }

        // Non-destructive obsolete/deleted-source detection (NEVER deletes approved/published docs)
        $obsoleteSources = [];
        try {
            $obsoleteSources = self::detectObsoleteSources($db, array_keys($diskFiles), $map);
        } catch (Throwable $e) {
            $errors[] = 'OBSOLETE_SCAN: ' . mb_substr($e->getMessage(), 0, 120);
        }

        // Track published docs currently quarantined from RAG by prompt_injection_flagged = 1
        $flaggedPublishedDocs = [];
        try {
            $fpRows = $db->fetchAll(
                'SELECT doc_code, title, department_code, current_version FROM hacos_knowledge_documents
                 WHERE lifecycle_status = "published" AND prompt_injection_flagged = 1
                 ORDER BY doc_code'
            );
            foreach ($fpRows as $fr) {
                $flaggedPublishedDocs[] = [
                    'doc_code' => (string)$fr['doc_code'],
                    'title' => (string)$fr['title'],
                    'department_code' => (string)$fr['department_code'],
                    'version_number' => (int)($fr['current_version'] ?? 1),
                    'rag_status' => 'quarantined_pending_human_review',
                ];
            }
        } catch (Throwable) {
        }

        // Persist refresh audit state
        $deptCoverage = [];
        try {
            $covRows = $db->fetchAll(
                'SELECT d.dept_code,
                        (SELECT COUNT(*) FROM hacos_knowledge_documents k
                         WHERE k.lifecycle_status = "published"
                           AND (k.department_code = d.dept_code OR JSON_CONTAINS(k.shared_departments_json, JSON_QUOTE(d.dept_code)))) AS accessible_docs,
                        (SELECT COUNT(*) FROM hacos_knowledge_documents k
                         WHERE k.lifecycle_status = "published" AND k.department_code = d.dept_code) AS owned_docs
                 FROM hacos_departments d
                 WHERE d.status = "active"
                 ORDER BY d.display_order, d.dept_code'
            );
            foreach ($covRows as $cr) {
                $deptCoverage[(string)$cr['dept_code']] = [
                    'owned' => (int)($cr['owned_docs'] ?? 0),
                    'accessible' => (int)($cr['accessible_docs'] ?? 0),
                ];
            }
        } catch (Throwable) {
        }

        $durationMs = (int)round((microtime(true) - $started) * 1000);
        $state = [
            'last_run_at_utc' => gmdate('c'),
            'docs_dir_found' => $docsDir !== null,
            'files_scanned' => count($diskFiles),
            'combined_checksum' => $combinedHash,
            'live_fingerprint' => $liveSnapHash,
            'status' => $unchanged ? 'unchanged_skipped' : (empty($errors) ? 'synced' : 'synced_with_errors'),
            'created' => $created,
            'updated' => $updated,
            'dept_realigned' => $deptRealigned,
            'skipped' => $skipped,
            'chunks_written' => $chunksWritten,
            'redactions_applied' => $redactionsApplied,
            'obsolete_sources' => $obsoleteSources,
            'missing_source_count' => count($obsoleteSources),
            'flagged_published_docs' => $flaggedPublishedDocs,
            'index_metadata_sample' => array_slice($indexMetadata, 0, 60),
            'duration_ms' => $durationMs,
            'dept_coverage' => $deptCoverage,
            'errors' => array_slice($errors, 0, 10),
        ];

        try {
            $json = json_encode($state, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
            $db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                 VALUES (:id, "hacos_kb_autosync_state", :v, "hacos", "Automatic HOCOS knowledge maintenance sync state", NOW())
                 ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                ['id' => Security::generateUuid(), 'v' => $json, 'v2' => $json]
            );
        } catch (Throwable) {
        }

        if (!$unchanged) {
            try {
                HacosFoundationService::appendAuditEvent(
                    $db,
                    null,
                    'HACOS_KB_AUTOSYNC_COMPLETED',
                    'knowledge_autosync',
                    'hacos_kb_autosync',
                    [
                        'files_scanned' => count($diskFiles),
                        'created' => $created,
                        'updated' => $updated,
                        'dept_realigned' => $deptRealigned,
                        'chunks_written' => $chunksWritten,
                        'errors_count' => count($errors),
                        'duration_ms' => $durationMs,
                    ],
                    empty($errors) ? 'success' : 'partial',
                    $request ?? new Request('POST', '/api/cron/hacos_worker', [], [], []),
                    'EXEC'
                );
            } catch (Throwable) {
            }
        }

        return $state;
    }

    /**
     * Guarantee every active department owns a published playbook document in MySQL.
     *
     * @return array{created: int, updated: int, chunks_written: int}
     */
    private static function ensureAllDepartmentPlaybooks(Database $db, ?string $actorUserId): array
    {
        $created = 0;
        $updated = 0;
        $chunksWritten = 0;
        $depts = $db->fetchAll('SELECT dept_code, name, mission, reporting_line, status FROM hacos_departments WHERE status = "active" ORDER BY display_order');

        foreach ($depts as $d) {
            $dc = strtoupper((string)$d['dept_code']);
            $name = (string)$d['name'];
            $mission = trim((string)($d['mission'] ?? '')) ?: "Deliver reliable, compliant {$name} outcomes for HAMBAK TECH & SERVICES.";
            $reporting = trim((string)($d['reporting_line'] ?? 'Chief of Staff -> CEO'));

            $tools = [];
            try {
                $tRows = $db->fetchAll(
                    'SELECT tool_key, display_name, required_permission_key FROM hacos_ai_tools
                     WHERE status = "active" AND is_hard_blocked = 0
                       AND (JSON_CONTAINS(permitted_departments_json, JSON_QUOTE(:dc)) OR JSON_LENGTH(permitted_departments_json) = 0)
                     ORDER BY tool_key',
                    ['dc' => $dc]
                );
                foreach ($tRows as $tr) {
                    $tools[] = sprintf('- **%s** (`%s`, permission: `%s`)', (string)$tr['display_name'], (string)$tr['tool_key'], (string)$tr['required_permission_key']);
                }
            } catch (Throwable) {
            }

            $aiNames = [];
            try {
                $aRows = $db->fetchAll(
                    'SELECT employee_code, display_name, job_title, status FROM hacos_ai_employees WHERE department_code = :dc ORDER BY employee_code',
                    ['dc' => $dc]
                );
                foreach ($aRows as $ar) {
                    $aiNames[] = sprintf('- %s (`%s`) — %s [%s]', (string)$ar['display_name'], (string)$ar['employee_code'], (string)$ar['job_title'], (string)$ar['status']);
                }
            } catch (Throwable) {
            }

            $md = "# {$name} ({$dc}) — Departmental Operating Playbook\n\n"
                . "## Mission & Scope\n{$mission}\n\n"
                . "## Reporting Line & Governance\n- Reporting line: {$reporting}\n"
                . "- Approval boundary: Sensitive financial mutations, wallet adjustments, credential updates, role changes, and live production deployments require explicit CEO / Tier 4 approval.\n"
                . "- Privacy boundary: Personal customer identifiers, passwords, and API keys must never be exposed in AI outputs or cross-account responses.\n\n"
                . "## Assigned AI Employees\n" . (!empty($aiNames) ? implode("\n", $aiNames) : '- None currently appointed (CEO appointment required before activating new AI specialists).') . "\n\n"
                . "## Authorized Safe Tools\n" . (!empty($tools) ? implode("\n", $tools) : '- Read-only knowledge lookup only.') . "\n\n"
                . "## Standard Operating Procedures\n"
                . "1. Ground every briefing and task summary in verified database records and published department knowledge.\n"
                . "2. Escalate exceptions, failed provider integrations, or compliance concerns to Chief of Staff and CEO via the Approvals Queue.\n"
                . "3. Log operational lessons in Continuous Learning so approved improvements become reusable across {$dc}.\n";

            $hash = hash('sha256', $md);
            $res = self::upsertPublishedDocument(
                $db,
                'KB-DEPT-' . $dc,
                "{$name} ({$dc}) Operating Playbook",
                "DEPT_PLAYBOOK_{$dc}.md",
                $md,
                $hash,
                $dc,
                ['EXEC'],
                'internal',
                'internal_staff',
                $actorUserId,
                "Auto-maintained departmental playbook for {$dc}"
            );
            if ($res['action'] === 'created') {
                $created++;
            } elseif ($res['action'] === 'updated') {
                $updated++;
            }
            $chunksWritten += (int)$res['chunks_written'];
        }

        return ['created' => $created, 'updated' => $updated, 'chunks_written' => $chunksWritten];
    }

    /**
     * @return array{markdown: string, fingerprint_payload: string}
     */
    private static function buildLiveRuntimeSnapshotMarkdown(Database $db, int $docFilesCount): array
    {
        $tableCount = 0;
        $hacosTableCount = 0;
        $deptRows = [];
        $empRows = [];
        $provRows = [];
        $activeServices = 0;
        $openTasks = 0;
        $pendingApprovals = 0;
        try {
            $tableCount = (int)($db->fetchOne('SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = DATABASE()')['c'] ?? 0);
            $hacosTableCount = (int)($db->fetchOne('SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE "hacos_%"')['c'] ?? 0);
            $deptRows = $db->fetchAll('SELECT dept_code, name, status FROM hacos_departments ORDER BY display_order, dept_code');
            $empRows = $db->fetchAll('SELECT employee_code, display_name, department_code, status FROM hacos_ai_employees ORDER BY department_code, employee_code');
            $provRows = $db->fetchAll('SELECT provider_code, vendor_type, health_status, status FROM hacos_ai_providers ORDER BY provider_code');
            $activeServices = (int)($db->fetchOne('SELECT COUNT(*) AS c FROM service_catalogue WHERE is_active = 1')['c'] ?? 0);
            $openTasks = (int)($db->fetchOne('SELECT COUNT(*) AS c FROM hacos_department_tasks WHERE status IN ("open","in_progress","blocked","escalated")')['c'] ?? 0);
            $pendingApprovals = (int)($db->fetchOne('SELECT COUNT(*) AS c FROM hacos_approvals WHERE status IN ("pending","clarification_requested")')['c'] ?? 0);
        } catch (Throwable) {
        }

        // Fingerprint excludes volatile counts like open_tasks so it only re-chunks on structural changes
        $fingerprint = json_encode([
            'tables' => $tableCount,
            'hacos_tables' => $hacosTableCount,
            'depts' => $deptRows,
            'ai_emps' => $empRows,
            'providers' => $provRows,
            'active_services' => $activeServices,
            'doc_files' => $docFilesCount,
        ], JSON_UNESCAPED_SLASHES) ?: '';

        $md = "# Live Platform Runtime Snapshot\n\n"
            . "## Infrastructure Totals (Live MySQL)\n"
            . "- Total MySQL tables: {$tableCount}\n"
            . "- HACOS governance tables: {$hacosTableCount}\n"
            . "- Active service catalogue items: {$activeServices}\n"
            . "- Knowledge markdown files synced: {$docFilesCount}\n"
            . "- Open department tasks (at sync time): {$openTasks}\n"
            . "- Pending governance approvals (at sync time): {$pendingApprovals}\n\n"
            . "## Active Departments (" . count($deptRows) . ")\n";
        foreach ($deptRows as $d) {
            $md .= sprintf("- **%s** (`%s`) — %s\n", (string)$d['name'], (string)$d['dept_code'], (string)$d['status']);
        }
        $md .= "\n## Registered AI Employees (" . count($empRows) . ")\n";
        foreach ($empRows as $e) {
            $md .= sprintf("- %s (`%s`, %s) — %s\n", (string)$e['display_name'], (string)$e['employee_code'], (string)$e['department_code'], (string)$e['status']);
        }
        $md .= "\n## AI Model Providers (No Secrets)\n";
        foreach ($provRows as $p) {
            $md .= sprintf("- %s (%s) — status: %s, health: %s\n", (string)$p['provider_code'], (string)$p['vendor_type'], (string)$p['status'], (string)$p['health_status']);
        }
        $md .= "\n*Auto-generated directly from live MySQL by HacosKnowledgeAutoSyncService (never uses stale archived snapshots).*\n";

        return ['markdown' => $md, 'fingerprint_payload' => $fingerprint];
    }

    /**
     * @param array<int, string> $sharedDepts
     * @return array{action: string, chunks_written: int}
     */
    private static function upsertPublishedDocument(
        Database $db,
        string $docCode,
        string $title,
        string $filename,
        string $content,
        string $checksum,
        string $deptCode,
        array $sharedDepts,
        string $classification,
        string $audienceScope,
        ?string $actorUserId,
        string $changeNotes
    ): array {
        $sharedJson = json_encode(array_values(array_unique(array_map('strtoupper', $sharedDepts))));
        $redaction = self::redactSecretsAndPiiBeforeIndex($content);
        $safeContent = $redaction['content'];
        $redactionCount = (int)$redaction['total_redactions'];
        $summary = mb_substr(preg_replace('/\s+/u', ' ', strip_tags(preg_replace('/^#+\s*/m', '', $safeContent) ?? $safeContent)) ?? '', 0, 280);
        $scan = HacosKnowledgeService::scanPromptInjection($safeContent);
        $existing = $db->fetchOne('SELECT * FROM hacos_knowledge_documents WHERE doc_code = :dc LIMIT 1', ['dc' => $docCode]);

        if ($existing) {
            $docId = (string)$existing['id'];
            $sameHash = hash_equals((string)$existing['source_checksum'], $checksum);
            $sameDept = strtoupper((string)$existing['department_code']) === strtoupper($deptCode);
            $sameShared = (string)($existing['shared_departments_json'] ?? '[]') === (string)$sharedJson;
            $isPublished = (string)$existing['lifecycle_status'] === 'published';

            if ($sameHash && $sameDept && $sameShared && $isPublished) {
                return ['action' => 'skipped', 'chunks_written' => 0, 'version_number' => (int)$existing['current_version'], 'redactions_applied' => $redactionCount];
            }

            if ($sameHash && $isPublished && (!$sameDept || !$sameShared)) {
                $db->execute(
                    'UPDATE hacos_knowledge_documents
                     SET department_code = :dc, shared_departments_json = :sh, classification = :cls, audience_scope = :aud, updated_by_user_id = :uby
                     WHERE id = :id',
                    ['dc' => $deptCode, 'sh' => $sharedJson, 'cls' => $classification, 'aud' => $audienceScope, 'uby' => $actorUserId, 'id' => $docId]
                );
                $db->execute(
                    'UPDATE hacos_knowledge_chunks SET department_code = :dc, classification = :cls, audience_scope = :aud WHERE document_id = :id',
                    ['dc' => $deptCode, 'cls' => $classification, 'aud' => $audienceScope, 'id' => $docId]
                );
                return ['action' => 'realigned', 'chunks_written' => 0, 'version_number' => (int)$existing['current_version'], 'redactions_applied' => $redactionCount];
            }

            // Create new version, supersede old, re-chunk and publish
            $nextVer = ((int)$existing['current_version']) + 1;
            $db->execute('UPDATE hacos_knowledge_versions SET status = "superseded" WHERE document_id = :id AND status = "published"', ['id' => $docId]);
            $chunks = HacosKnowledgeService::chunkText($safeContent);
            $db->execute(
                'INSERT INTO hacos_knowledge_versions (id, document_id, version_number, extracted_text, content_checksum, chunk_count, change_notes, created_by_user_id, approved_by_user_id, approved_at, status)
                 VALUES (:id, :did, :ver, :txt, :sum, :cc, :notes, :cby, :aby, NOW(), "published")',
                [
                    'id' => Security::generateUuid(), 'did' => $docId, 'ver' => $nextVer,
                    'txt' => $safeContent, 'sum' => $checksum, 'cc' => count($chunks),
                    'notes' => mb_substr($changeNotes, 0, 250), 'cby' => $actorUserId, 'aby' => $actorUserId,
                ]
            );
            $db->execute(
                'UPDATE hacos_knowledge_documents
                 SET title = :t, summary = :s, original_filename = :fn, file_size_bytes = :sz, source_checksum = :sum,
                     department_code = :dc, shared_departments_json = :sh, classification = :cls, audience_scope = :aud,
                     current_version = :ver, processing_status = "indexed", lifecycle_status = "published",
                     prompt_injection_flagged = :pif, injection_findings_json = :inj,
                     approved_by_user_id = :aby, approved_at = NOW(), published_at = NOW(), updated_by_user_id = :uby
                 WHERE id = :id',
                [
                    't' => mb_substr($title, 0, 195), 's' => $summary, 'fn' => $filename, 'sz' => strlen($safeContent),
                    'sum' => $checksum, 'dc' => $deptCode, 'sh' => $sharedJson, 'cls' => $classification,
                    'aud' => $audienceScope, 'ver' => $nextVer, 'pif' => $scan['flagged'] ? 1 : 0,
                    'inj' => json_encode($scan['findings'] ?? []), 'aby' => $actorUserId, 'uby' => $actorUserId, 'id' => $docId,
                ]
            );
            $written = self::insertChunks($db, $docId, $nextVer, $chunks, $deptCode, $classification, $audienceScope);
            return ['action' => 'updated', 'chunks_written' => $written, 'version_number' => $nextVer, 'redactions_applied' => $redactionCount];
        }

        // Insert brand new published document
        $docId = 'hkd_' . substr(bin2hex(random_bytes(8)), 0, 16);
        $chunks = HacosKnowledgeService::chunkText($safeContent);
        $db->execute(
            'INSERT INTO hacos_knowledge_documents
             (id, doc_code, title, summary, source_type, original_filename, mime_type, file_size_bytes, source_checksum,
              topic_key, department_code, shared_departments_json, country_code, classification, audience_scope,
              owner_user_id, approved_by_user_id, approved_at, published_at, current_version,
              processing_status, lifecycle_status, prompt_injection_flagged, injection_findings_json, created_by_user_id, updated_by_user_id)
             VALUES
             (:id, :code, :t, :s, "markdown", :fn, "text/markdown", :sz, :sum,
              :tk, :dc, :sh, "NG", :cls, :aud,
              :ou, :aby, NOW(), NOW(), 1,
              "indexed", "published", :pif, :inj, :cby, :uby)',
            [
                'id' => $docId, 'code' => $docCode, 't' => mb_substr($title, 0, 195), 's' => $summary,
                'fn' => $filename, 'sz' => strlen($safeContent), 'sum' => $checksum,
                'tk' => strtolower($docCode), 'dc' => $deptCode, 'sh' => $sharedJson,
                'cls' => $classification, 'aud' => $audienceScope, 'ou' => $actorUserId,
                'aby' => $actorUserId, 'pif' => $scan['flagged'] ? 1 : 0,
                'inj' => json_encode($scan['findings'] ?? []), 'cby' => $actorUserId, 'uby' => $actorUserId,
            ]
        );
        $db->execute(
            'INSERT INTO hacos_knowledge_versions (id, document_id, version_number, extracted_text, content_checksum, chunk_count, change_notes, created_by_user_id, approved_by_user_id, approved_at, status)
             VALUES (:id, :did, 1, :txt, :sum, :cc, :notes, :cby, :aby, NOW(), "published")',
            [
                'id' => Security::generateUuid(), 'did' => $docId, 'txt' => $safeContent,
                'sum' => $checksum, 'cc' => count($chunks), 'notes' => mb_substr($changeNotes, 0, 250),
                'cby' => $actorUserId, 'aby' => $actorUserId,
            ]
        );
        $written = self::insertChunks($db, $docId, 1, $chunks, $deptCode, $classification, $audienceScope);
        return ['action' => 'created', 'chunks_written' => $written, 'version_number' => 1, 'redactions_applied' => $redactionCount];
    }

    /**
     * @param array<int, array<string, mixed>> $chunks
     */
    private static function insertChunks(
        Database $db,
        string $docId,
        int $version,
        array $chunks,
        string $deptCode,
        string $classification,
        string $audienceScope
    ): int {
        $count = 0;
        foreach ($chunks as $ch) {
            $db->execute(
                'INSERT INTO hacos_knowledge_chunks
                 (id, document_id, version_number, chunk_index, heading_path, content_text, token_count,
                  keywords_json, embedding_vector_json, department_code, country_code, classification, audience_scope)
                 VALUES (:id, :did, :ver, :ci, :hp, :txt, :tc, :kw, :ev, :dc, "NG", :cls, :aud)',
                [
                    'id' => 'hkch_' . substr(bin2hex(random_bytes(8)), 0, 15),
                    'did' => $docId,
                    'ver' => $version,
                    'ci' => (int)($ch['chunk_index'] ?? $count),
                    'hp' => mb_substr((string)($ch['heading_path'] ?? 'Overview'), 0, 240),
                    'txt' => (string)($ch['content_text'] ?? ''),
                    'tc' => (int)($ch['token_count'] ?? 1),
                    'kw' => json_encode($ch['keywords'] ?? []),
                    'ev' => json_encode($ch['embedding_vector'] ?? []),
                    'dc' => $deptCode,
                    'cls' => $classification,
                    'aud' => $audienceScope,
                ]
            );
            $count++;
        }
        return $count;
    }

    private static function extractTitle(string $content, string $fallbackFile): string
    {
        if (preg_match('/^\s*#\s+(.+)$/m', $content, $m)) {
            return trim(strip_tags($m[1]));
        }
        return ucwords(strtolower(str_replace(['_', '.md'], [' ', ''], $fallbackFile)));
    }

    private static function computeSourceTreeFingerprint(): string
    {
        $parts = [];
        $root = dirname(__DIR__, 2);
        foreach (['adapters', 'controllers', 'services', 'core', 'cron'] as $sub) {
            $dir = $root . '/' . $sub;
            if (!is_dir($dir)) {
                continue;
            }
            $it = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS));
            foreach ($it as $fi) {
                /** @var \SplFileInfo $fi */
                if (!$fi->isFile() || strtolower($fi->getExtension()) !== 'php') {
                    continue;
                }
                $name = $fi->getFilename();
                if (str_starts_with($name, '_tmp_')) {
                    continue;
                }
                $parts[] = $sub . '/' . $name . ':' . $fi->getSize() . ':' . $fi->getMTime();
            }
        }
        // Also fingerprint React/Vite frontend source tree (src/) when present
        $frontendSrc = dirname(__DIR__, 3) . '/src';
        if (is_dir($frontendSrc)) {
            $fit = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($frontendSrc, \FilesystemIterator::SKIP_DOTS));
            foreach ($fit as $fi) {
                /** @var \SplFileInfo $fi */
                if (!$fi->isFile()) {
                    continue;
                }
                $ext = strtolower($fi->getExtension());
                if (!in_array($ext, ['ts', 'tsx'], true)) {
                    continue;
                }
                $name = $fi->getFilename();
                if (str_starts_with($name, '_tmp_')) {
                    continue;
                }
                $rel = str_replace($frontendSrc . DIRECTORY_SEPARATOR, '', $fi->getPathname());
                $parts[] = 'src/' . str_replace('\\', '/', $rel) . ':' . $fi->getSize() . ':' . $fi->getMTime();
            }
        }
        sort($parts);
        return hash('sha256', implode('|', $parts));
    }

    /**
     * Auto-generate secret-free live architecture, DB schema, and provider matrix docs.
     *
     * @return array<int, array{code: string, title: string, filename: string, dept: string, shared: array<int, string>, note: string, markdown: string}>
     */
    private static function buildLiveArchitectureDocs(Database $db): array
    {
        $docs = [];
        $root = dirname(__DIR__, 2);

        // 1. Live Backend Source Code Inventory
        $codeMd = "# Live Backend Source Code Index\n\n*Auto-synced from production source files (secret-free metadata).*\n";
        foreach (['adapters/verification', 'adapters/telecom', 'adapters/payment', 'controllers', 'services', 'services/Hacos', 'services/Hacos/Adapters', 'core', 'cron'] as $sub) {
            $dir = $root . '/' . $sub;
            if (!is_dir($dir)) {
                continue;
            }
            $files = [];
            foreach (@scandir($dir) ?: [] as $f) {
                if (!str_ends_with($f, '.php') || str_starts_with($f, '_tmp_')) {
                    continue;
                }
                $full = $dir . '/' . $f;
                if (!is_file($full)) {
                    continue;
                }
                $raw = (string)@file_get_contents($full, false, null, 0, 12000);
                preg_match_all('/public\s+(?:static\s+)?function\s+([A-Za-z0-9_]+)\s*\(/', $raw, $m);
                $methods = !empty($m[1]) ? implode(', ', array_slice(array_unique($m[1]), 0, 10)) : '';
                $files[] = sprintf('- `%s/%s` (%d bytes, mod %s)%s', $sub, $f, filesize($full) ?: 0, gmdate('Y-m-d', filemtime($full) ?: time()), $methods ? " — methods: `{$methods}`" : '');
            }
            if (!empty($files)) {
                $codeMd .= "\n## `api/{$sub}/` (" . count($files) . " files)\n" . implode("\n", $files) . "\n";
            }
        }
        $docs[] = [
            'code' => 'HOCOS-LIVE-CODE-INDEX',
            'title' => 'Live Backend Source Code Architecture Index',
            'filename' => 'LIVE_CODE_INDEX.md',
            'dept' => 'DEV',
            'shared' => ['TECH', 'API', 'OPS', 'EXEC', 'COMP'],
            'note' => 'Auto-indexed from live api/ PHP source tree',
            'markdown' => $codeMd,
        ];

        // 2. Live MySQL Key Operational Schema Index
        $schemaMd = "# Live Operational MySQL Schema Reference\n\n*Auto-synced from production information_schema / SHOW COLUMNS.*\n\n";
        $keyTables = [
            'providers', 'provider_service_mappings', 'service_catalogue', 'telecom_plans',
            'wallets', 'transactions', 'accounting_entries', 'accounting_reconciliations', 'financial_alerts',
            'support_tickets', 'support_replies', 'modification_requests',
            'hacos_departments', 'hacos_ai_employees', 'hacos_department_tasks', 'hacos_ai_task_runs',
            'hacos_approvals', 'hacos_ops_incidents', 'hacos_executive_alerts', 'hacos_audit_issues',
        ];
        foreach ($keyTables as $tbl) {
            try {
                $cols = $db->fetchAll("SHOW COLUMNS FROM `{$tbl}`");
                $colStr = implode(', ', array_map(static fn(array $c): string => "`{$c['Field']}` ({$c['Type']})", $cols));
                $schemaMd .= "- **`{$tbl}`**: {$colStr}\n";
            } catch (Throwable) {
            }
        }
        $docs[] = [
            'code' => 'HOCOS-LIVE-DB-SCHEMA',
            'title' => 'Live Operational MySQL Schema Reference',
            'filename' => 'LIVE_DB_SCHEMA.md',
            'dept' => 'TECH',
            'shared' => ['DEV', 'API', 'FIN', 'OPS', 'CS', 'COMP', 'EXEC'],
            'note' => 'Auto-indexed from live MySQL column metadata',
            'markdown' => $schemaMd,
        ];

        // 3. Live Provider Configuration & Service Mapping Matrix (STRICTLY NO SECRETS)
        $provMd = "# Live Provider & Service Mapping Matrix (No Credentials)\n\n*Auto-synced from live MySQL.*\n\n";
        try {
            $provs = $db->fetchAll('SELECT id, name, provider_type, base_url, is_active, timeout_seconds, balance, last_ping_status FROM providers ORDER BY provider_type, id');
            $provMd .= "## External Providers\n";
            foreach ($provs as $p) {
                $provMd .= sprintf(
                    '- **%s** (`%s`, %s) — active=%d, timeout=%ds, balance=₦%s, ping=%s, base_url=`%s`' . "\n",
                    (string)$p['name'], (string)$p['id'], (string)$p['provider_type'],
                    (int)$p['is_active'], (int)$p['timeout_seconds'], number_format((float)$p['balance'], 2),
                    (string)$p['last_ping_status'], (string)$p['base_url']
                );
            }
            $maps = $db->fetchAll('SELECT provider_id, COUNT(*) AS total, SUM(is_active) AS active_cnt FROM provider_service_mappings GROUP BY provider_id ORDER BY provider_id');
            $provMd .= "\n## Service Mappings Summary\n";
            foreach ($maps as $m) {
                $provMd .= sprintf('- `%s`: %d active / %d total mappings' . "\n", (string)$m['provider_id'], (int)$m['active_cnt'], (int)$m['total']);
            }
            $lossTel = (int)($db->fetchOne('SELECT COUNT(*) AS c FROM telecom_plans WHERE is_active = 1 AND wholesale_cost > 0 AND price < wholesale_cost')['c'] ?? 0);
            $lossSvc = (int)($db->fetchOne('SELECT COUNT(*) AS c FROM service_catalogue WHERE is_active = 1 AND wholesale_cost > 0 AND selling_price < wholesale_cost')['c'] ?? 0);
            $provMd .= "\n## Live Pricing Health Flags\n- Active loss-making telecom plans: {$lossTel}\n- Active loss-making service catalogue items: {$lossSvc}\n";
        } catch (Throwable) {
        }
        $docs[] = [
            'code' => 'HOCOS-LIVE-PROVIDER-MATRIX',
            'title' => 'Live Provider Configuration & Service Mapping Matrix',
            'filename' => 'LIVE_PROVIDER_MATRIX.md',
            'dept' => 'API',
            'shared' => ['DEV', 'TECH', 'OPS', 'FIN', 'COMP', 'EXEC'],
            'note' => 'Auto-indexed from live providers and mappings (secret-free)',
            'markdown' => $provMd,
        ];

        // 4. Live React/Vite Frontend Architecture Index (STRICTLY SECRET-FREE)
        $frontendRoot = dirname(__DIR__, 3) . '/src';
        if (is_dir($frontendRoot)) {
            $feMd = "# Live React / TypeScript Frontend Architecture Index\n\n*Auto-synced from src/ source metadata (secret-free).*\n";
            foreach (['pages', 'components/hacos', 'services', 'hooks'] as $feSub) {
                $feDir = $frontendRoot . '/' . $feSub;
                if (!is_dir($feDir)) {
                    continue;
                }
                $feFiles = [];
                $feIt = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($feDir, \FilesystemIterator::SKIP_DOTS));
                foreach ($feIt as $fi) {
                    /** @var \SplFileInfo $fi */
                    if (!$fi->isFile()) {
                        continue;
                    }
                    $ext = strtolower($fi->getExtension());
                    if (!in_array($ext, ['ts', 'tsx'], true)) {
                        continue;
                    }
                    $fname = $fi->getFilename();
                    if (str_starts_with($fname, '_tmp_') || stripos($fname, '.env') !== false) {
                        continue;
                    }
                    $relPath = str_replace('\\', '/', str_replace($frontendRoot . DIRECTORY_SEPARATOR, '', $fi->getPathname()));
                    $rawHead = (string)@file_get_contents($fi->getPathname(), false, null, 0, 8000);
                    preg_match_all('/export\s+(?:default\s+)?(?:function|const|class|interface|type)\s+([A-Za-z0-9_]+)/', $rawHead, $em);
                    $exports = !empty($em[1]) ? implode(', ', array_slice(array_unique($em[1]), 0, 8)) : '';
                    $feFiles[] = sprintf('- `src/%s` (%d bytes)%s', $relPath, $fi->getSize(), $exports ? " — exports: `{$exports}`" : '');
                }
                sort($feFiles);
                if (!empty($feFiles)) {
                    $feMd .= "\n## `src/{$feSub}/` (" . count($feFiles) . " files)\n" . implode("\n", array_slice($feFiles, 0, 120)) . "\n";
                }
            }
            $docs[] = [
                'code' => 'HOCOS-LIVE-FRONTEND-INDEX',
                'title' => 'Live React & TypeScript Frontend Architecture Index',
                'filename' => 'LIVE_FRONTEND_INDEX.md',
                'dept' => 'DEV',
                'shared' => ['DES', 'TECH', 'MKT', 'EXEC'],
                'note' => 'Auto-indexed from src/ React/TypeScript frontend tree (secret-free)',
                'markdown' => $feMd,
            ];
        }

        return $docs;
    }

    /**
     * Redact secrets, tokens, private keys, and labelled 11-digit BVN/NIN values BEFORE chunking or indexing.
     *
     * @return array{content: string, redacted: bool, total_redactions: int, findings: array<string, int>}
     */
    public static function redactSecretsAndPiiBeforeIndex(string $content): array
    {
        $patterns = [
            'private_key_block' => ['/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/m', '[REDACTED_PRIVATE_KEY_BLOCK]'],
            'openai_or_vendor_key' => ['/\b(?:sk-proj-[A-Za-z0-9_-]{12,}|sk-live-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{16,}|AIzaSy[0-9A-Za-z_-]{20,}|rw_[A-Za-z0-9_-]{12,}|(?:pk|sk)_(?:live|test)_[A-Za-z0-9_-]{10,}|whsec_[A-Za-z0-9_-]{10,}|FLWSECK[-_A-Za-z0-9]{10,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[abprs]-[A-Za-z0-9-]{8,})\b/', '[REDACTED_API_KEY]'],
            'bearer_token' => ['/\b(Bearer|Basic|Token)\s+[A-Za-z0-9\-._~+\/=]{10,}/i', '$1 [REDACTED_TOKEN]'],
            'url_secret_param' => ['/(?i)([?&](?:token|access_token|auth_token|api_?key|apikey|secret|password|passwd|sig|signature|key)=)[^&\s#]+/', '$1[REDACTED_SECRET]'],
            'env_secret_assignment' => ['/\b(DB_PASS|DB_PASSWORD|OPENAI_API_KEY|RUNWARE_API_KEY|PAYSTACK_SECRET_KEY|CRON_SECRET|HACOS_CRON_SECRET|SMTP_PASS|SMTP_PASSWORD|JWT_SECRET|API_SECRET|APP_KEY)\s*=\s*(["\']?)[^\s"\'\r\n]+\2/i', '$1=$2[REDACTED_SECRET]$2'],
            'generic_secret_kv' => ['/(?i)(["\']?(?:password|passwd|pwd|secret|secret_?key|client_?secret|api_?key|apikey|auth_?token|access_?token|private_?key|webhook_?secret)["\']?\s*[:=>]+\s*)(?:"[^"\']{4,}"|\'[^\']{4,}\'|[^\s,;)\]]{4,})/', '$1[REDACTED_SECRET]'],
            'labelled_nin_bvn' => ['/\b(BVN|NIN)\b(\s*[:=#-]?\s*)\d{11}\b/i', '$1$2[REDACTED_11DIGIT_ID]'],
        ];

        $out = $content;
        $findings = [];
        $total = 0;
        foreach ($patterns as $key => [$rx, $replacement]) {
            $count = 0;
            $replaced = preg_replace($rx, $replacement, $out, -1, $count);
            if ($replaced !== null && $count > 0) {
                $out = $replaced;
                $findings[$key] = $count;
                $total += $count;
            }
        }

        return [
            'content' => $out,
            'redacted' => $total > 0,
            'total_redactions' => $total,
            'findings' => $findings,
        ];
    }

    /**
     * Detect approved/published knowledge documents whose backing markdown file was removed from disk.
     * STRICTLY NON-DESTRUCTIVE: never deletes documents, versions, or chunks; tags `source_missing` only.
     *
     * @param array<int, string> $presentFilenames
     * @param array<string, array{code: string, dept: string, shared: array<int, string>, cls: string, aud: string}> $map
     * @return array<int, array<string, mixed>>
     */
    public static function detectObsoleteSources(Database $db, array $presentFilenames, array $map): array
    {
        $presentSet = array_fill_keys($presentFilenames, true);
        $missing = [];

        foreach ($map as $filename => $meta) {
            $docCode = $meta['code'];
            $row = $db->fetchOne(
                'SELECT id, doc_code, title, department_code, lifecycle_status, current_version, tags_json
                 FROM hacos_knowledge_documents WHERE doc_code = :dc LIMIT 1',
                ['dc' => $docCode]
            );
            if (!$row) {
                continue;
            }

            $tags = json_decode((string)($row['tags_json'] ?? '[]'), true);
            if (!is_array($tags)) {
                $tags = [];
            }

            if (!isset($presentSet[$filename])) {
                if (!in_array('source_missing', $tags, true)) {
                    $tags[] = 'source_missing';
                    $db->execute(
                        'UPDATE hacos_knowledge_documents SET tags_json = :tg WHERE id = :id',
                        ['tg' => json_encode(array_values(array_unique($tags))), 'id' => $row['id']]
                    );
                }
                $missing[] = [
                    'doc_code' => $docCode,
                    'source_file' => $filename,
                    'department_code' => (string)$row['department_code'],
                    'lifecycle_status' => (string)$row['lifecycle_status'],
                    'version_number' => (int)($row['current_version'] ?? 1),
                    'source_status' => 'missing_source',
                    'preserved' => true,
                ];
            } elseif (in_array('source_missing', $tags, true)) {
                $cleaned = array_values(array_diff($tags, ['source_missing']));
                $db->execute(
                    'UPDATE hacos_knowledge_documents SET tags_json = :tg WHERE id = :id',
                    ['tg' => json_encode($cleaned), 'id' => $row['id']]
                );
            }
        }

        return $missing;
    }
}
