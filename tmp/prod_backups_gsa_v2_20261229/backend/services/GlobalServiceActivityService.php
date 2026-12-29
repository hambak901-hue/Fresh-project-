<?php
/**
 * @file GlobalServiceActivityService.php
 * Super Admin Global Service Activity & Monthly Archiving Engine.
 *
 * Captures every service transaction across the entire HAMBAK platform,
 * computes honest Gain/Loss (Revenue vs Provider Cost) for Today, This Week,
 * and This Month, builds verified PDF + Excel (.xlsx) + JSON archives stored
 * outside public_html, emails all 3 files as attachments to Super Admins, and
 * clears ONLY temporary rows in `global_service_activity_logs` for the
 * archived month AFTER archive files and SHA-256 checksums are verified.
 *
 * NEVER deletes customer records, wallet_ledger, payment_records,
 * verification_records, modification_requests, provider_logs, or accounting data.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use DateTimeImmutable;
use DateTimeZone;
use HambakTech\Core\Database;
use HambakTech\Core\Security;
use RuntimeException;
use Throwable;
use ZipArchive;

class GlobalServiceActivityService
{
    private const TZ = 'Africa/Lagos';
    private const SETTINGS_KEY = 'global_activity_reporting';
    private const ARCHIVE_DIR_PRIMARY = '/home/qfqzpeqx/hambak_private_storage/global_activity_archives';

    private Database $db;
    private DateTimeZone $tz;
    private bool $schemaReady = false;

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
        $this->tz = new DateTimeZone(self::TZ);
    }

    /**
     * Reusable non-blocking static hook for existing and future service modules.
     */
    public static function record(array $event): bool
    {
        try {
            $svc = new self();
            $svc->ensureSchema();
            return $svc->upsertLog($event);
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityService::record] ' . $e->getMessage());
            return false;
        }
    }

    /**
     * Idempotently ensure reporting and archive manifest tables exist.
     */
    public function ensureSchema(): void
    {
        if ($this->schemaReady) {
            return;
        }

        $this->db->execute("
            CREATE TABLE IF NOT EXISTS global_service_activity_logs (
                id VARCHAR(64) NOT NULL PRIMARY KEY,
                source_table VARCHAR(64) NOT NULL,
                source_id VARCHAR(128) NOT NULL,
                activity_month CHAR(7) NOT NULL,
                activity_date DATE NOT NULL,
                occurred_at DATETIME NOT NULL,
                user_id VARCHAR(128) NULL,
                user_name VARCHAR(191) NOT NULL DEFAULT 'Unknown User',
                user_email VARCHAR(191) NULL,
                user_role VARCHAR(40) NOT NULL DEFAULT 'customer',
                actor_type VARCHAR(20) NOT NULL DEFAULT 'customer',
                category VARCHAR(80) NOT NULL,
                service_name VARCHAR(191) NOT NULL,
                provider VARCHAR(80) NOT NULL DEFAULT 'internal',
                reference VARCHAR(191) NULL,
                status VARCHAR(32) NOT NULL DEFAULT 'pending',
                revenue DECIMAL(16,2) NOT NULL DEFAULT 0.00,
                provider_cost DECIMAL(16,2) NOT NULL DEFAULT 0.00,
                profit_loss DECIMAL(16,2) NOT NULL DEFAULT 0.00,
                counts_in_pnl TINYINT(1) NOT NULL DEFAULT 0,
                metadata_json LONGTEXT NULL,
                synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_gsa_source (source_table, source_id),
                KEY idx_gsa_month_time (activity_month, occurred_at),
                KEY idx_gsa_date (activity_date),
                KEY idx_gsa_category (category),
                KEY idx_gsa_provider (provider),
                KEY idx_gsa_status (status),
                KEY idx_gsa_user (user_id),
                KEY idx_gsa_actor (actor_type)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        ");

        $this->db->execute("
            CREATE TABLE IF NOT EXISTS global_service_activity_archives (
                id VARCHAR(64) NOT NULL PRIMARY KEY,
                archive_month CHAR(7) NOT NULL,
                archive_label VARCHAR(120) NOT NULL,
                period_start DATE NOT NULL,
                period_end DATE NOT NULL,
                total_records INT NOT NULL DEFAULT 0,
                successful_count INT NOT NULL DEFAULT 0,
                pending_count INT NOT NULL DEFAULT 0,
                failed_count INT NOT NULL DEFAULT 0,
                total_revenue DECIMAL(16,2) NOT NULL DEFAULT 0.00,
                total_provider_cost DECIMAL(16,2) NOT NULL DEFAULT 0.00,
                net_profit_loss DECIMAL(16,2) NOT NULL DEFAULT 0.00,
                summary_json LONGTEXT NULL,
                pdf_filename VARCHAR(191) NOT NULL,
                pdf_path VARCHAR(512) NOT NULL,
                pdf_size BIGINT NOT NULL DEFAULT 0,
                pdf_sha256 CHAR(64) NOT NULL,
                xlsx_filename VARCHAR(191) NOT NULL,
                xlsx_path VARCHAR(512) NOT NULL,
                xlsx_size BIGINT NOT NULL DEFAULT 0,
                xlsx_sha256 CHAR(64) NOT NULL,
                json_filename VARCHAR(191) NOT NULL,
                json_path VARCHAR(512) NOT NULL,
                json_size BIGINT NOT NULL DEFAULT 0,
                json_sha256 CHAR(64) NOT NULL,
                checksum_verified TINYINT(1) NOT NULL DEFAULT 0,
                verified_at DATETIME NULL,
                cleared_records_count INT NOT NULL DEFAULT 0,
                cleared_at DATETIME NULL,
                email_status VARCHAR(32) NOT NULL DEFAULT 'pending',
                emailed_to TEXT NULL,
                emailed_at DATETIME NULL,
                email_error TEXT NULL,
                created_by VARCHAR(128) NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                KEY idx_gsa_arch_month (archive_month, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        ");

        $this->schemaReady = true;
    }

    /**
     * Resolve private non-web storage directory for archives.
     */
    public function getArchiveBaseDir(): string
    {
        $candidates = [self::ARCHIVE_DIR_PRIMARY];
        $root = defined('HAMBAKTECH_ROOT') ? HAMBAKTECH_ROOT : dirname(__DIR__);
        $candidates[] = dirname($root, 2) . '/hambak_private_storage/global_activity_archives';
        $candidates[] = dirname($root) . '/hambak_private_storage/global_activity_archives';

        foreach ($candidates as $dir) {
            if (is_dir($dir) && is_writable($dir)) {
                return rtrim($dir, '/');
            }
            if (!file_exists($dir)) {
                $parent = dirname($dir);
                if (is_dir($parent) && is_writable($parent)) {
                    if (@mkdir($dir, 0750, true) || is_dir($dir)) {
                        $this->protectStorageDir($dir);
                        return rtrim($dir, '/');
                    }
                }
            }
        }

        // Last-resort sibling inside private folder
        $fallback = dirname($root) . '/hambak_private_storage/global_activity_archives';
        @mkdir($fallback, 0750, true);
        $this->protectStorageDir($fallback);
        return rtrim($fallback, '/');
    }

    private function protectStorageDir(string $dir): void
    {
        $ht = rtrim($dir, '/') . '/.htaccess';
        if (!file_exists($ht)) {
            @file_put_contents($ht, "Order allow,deny\nDeny from all\n");
        }
        $idx = rtrim($dir, '/') . '/index.html';
        if (!file_exists($idx)) {
            @file_put_contents($idx, '');
        }
    }

    /**
     * Fetch reporting settings stored in system_settings.
     */
    public function getSettings(): array
    {
        $defaults = [
            'auto_archive_enabled' => true,
            'extra_recipient_email' => '',
            'cron_secret_token' => '',
        ];
        try {
            $row = $this->db->fetchOne(
                'SELECT setting_value FROM system_settings WHERE setting_key = :k LIMIT 1',
                ['k' => self::SETTINGS_KEY]
            );
            if ($row && !empty($row['setting_value'])) {
                $decoded = json_decode((string)$row['setting_value'], true);
                if (is_array($decoded)) {
                    $defaults = array_merge($defaults, $decoded);
                }
            }
        } catch (Throwable) {
        }
        return $defaults;
    }

    public function saveSettings(array $input, string $actorId): array
    {
        $current = $this->getSettings();
        $extra = trim((string)($input['extra_recipient_email'] ?? $current['extra_recipient_email']));
        if ($extra !== '' && !filter_var($extra, FILTER_VALIDATE_EMAIL)) {
            throw new RuntimeException('Extra recipient email address is invalid.');
        }

        $cronToken = (string)($current['cron_secret_token'] ?? '');
        if ($cronToken === '' || !empty($input['rotate_cron_token'])) {
            $cronToken = bin2hex(random_bytes(24));
        }

        $updated = [
            'auto_archive_enabled' => isset($input['auto_archive_enabled'])
                ? (bool)$input['auto_archive_enabled']
                : (bool)$current['auto_archive_enabled'],
            'extra_recipient_email' => $extra,
            'cron_secret_token' => $cronToken,
            'updated_by' => $actorId,
            'updated_at' => $this->now()->format('Y-m-d H:i:s'),
        ];

        $this->db->execute(
            'INSERT INTO system_settings (setting_key, setting_value, updated_at)
             VALUES (:k, :v, NOW())
             ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = NOW()',
            ['k' => self::SETTINGS_KEY, 'v' => json_encode($updated)]
        );

        return [
            'auto_archive_enabled' => $updated['auto_archive_enabled'],
            'extra_recipient_email' => $updated['extra_recipient_email'],
            'has_cron_token' => $updated['cron_secret_token'] !== '',
        ];
    }

    public function getOrEnsureCronToken(): string
    {
        $cfg = $this->getSettings();
        if (!empty($cfg['cron_secret_token'])) {
            return (string)$cfg['cron_secret_token'];
        }
        $token = bin2hex(random_bytes(24));
        $cfg['cron_secret_token'] = $token;
        try {
            $this->db->execute(
                'INSERT INTO system_settings (setting_key, setting_value, updated_at)
                 VALUES (:k, :v, NOW())
                 ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = NOW()',
                ['k' => self::SETTINGS_KEY, 'v' => json_encode($cfg)]
            );
        } catch (Throwable) {
        }
        return $token;
    }

    /**
     * Get list of cleared months so sync does NOT resurrect intentionally cleared temporary logs.
     */
    private function getClearedMonths(): array
    {
        try {
            $rows = $this->db->fetchAll(
                'SELECT DISTINCT archive_month FROM global_service_activity_archives WHERE cleared_at IS NOT NULL'
            );
            return array_values(array_filter(array_map(fn($r) => (string)($r['archive_month'] ?? ''), $rows)));
        } catch (Throwable) {
            return [];
        }
    }

    private function tableExists(string $table): bool
    {
        try {
            $row = $this->db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = :t',
                ['t' => $table]
            );
            return (int)($row['cnt'] ?? 0) > 0;
        } catch (Throwable) {
            return false;
        }
    }

    private function getTableColumns(string $table): array
    {
        try {
            $rows = $this->db->fetchAll(
                'SELECT column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = :t',
                ['t' => $table]
            );
            $cols = [];
            foreach ($rows as $r) {
                $cols[strtolower((string)($r['column_name'] ?? $r['COLUMN_NAME'] ?? ''))] = true;
            }
            return $cols;
        } catch (Throwable) {
            return [];
        }
    }

    private function normalizeStatus(string $raw): string
    {
        $s = strtolower(trim($raw));
        if (in_array($s, ['completed', 'complete', 'success', 'succeeded', 'successful', 'paid', 'verified', 'approved', 'delivered', 'fulfilled', 'released', 'qualified', 'rewarded', 'settled', 'credited'], true)) {
            return 'completed';
        }
        if (in_array($s, ['failed', 'error', 'rejected', 'cancelled', 'canceled', 'refunded', 'reversed', 'expired', 'void', 'declined', 'abandoned'], true)) {
            return 'failed';
        }
        return 'pending';
    }

    private function normalizeActorType(string $role): string
    {
        $r = strtolower(trim($role));
        if (in_array($r, ['superadmin', 'admin', 'staff', 'manager', 'agent', 'support', 'operator', 'accountant', 'finance', 'cashier'], true)) {
            return 'staff';
        }
        return 'customer';
    }

    private function now(): DateTimeImmutable
    {
        return new DateTimeImmutable('now', $this->tz);
    }

    private function loadUserMap(): array
    {
        $map = [];
        try {
            $rows = $this->db->fetchAll('SELECT id, full_name, email, role FROM users');
            foreach ($rows as $r) {
                $id = (string)$r['id'];
                $map[$id] = [
                    'name' => trim((string)($r['full_name'] ?? '')) ?: (string)($r['email'] ?? $id),
                    'email' => (string)($r['email'] ?? ''),
                    'role' => strtolower(trim((string)($r['role'] ?? 'customer'))) ?: 'customer',
                ];
            }
        } catch (Throwable) {
        }
        return $map;
    }

    private function upsertLog(array $ev, array $clearedMonths = []): bool
    {
        $sourceTable = trim((string)($ev['source_table'] ?? 'custom_module'));
        $sourceId = trim((string)($ev['source_id'] ?? ''));
        if ($sourceId === '') {
            $sourceId = Security::generateUuid();
        }

        $rawTime = trim((string)($ev['occurred_at'] ?? ''));
        try {
            $dt = $rawTime !== '' ? new DateTimeImmutable($rawTime, $this->tz) : $this->now();
        } catch (Throwable) {
            $dt = $this->now();
        }

        $month = $dt->format('Y-m');
        if (!empty($clearedMonths) && in_array($month, $clearedMonths, true)) {
            return false;
        }

        $date = $dt->format('Y-m-d');
        $occurredAt = $dt->format('Y-m-d H:i:s');
        $role = strtolower(trim((string)($ev['user_role'] ?? 'customer'))) ?: 'customer';
        $actorType = $this->normalizeActorType($role);
        $status = $this->normalizeStatus((string)($ev['status'] ?? 'pending'));
        $revenue = round((float)($ev['revenue'] ?? 0), 2);
        $cost = round((float)($ev['provider_cost'] ?? 0), 2);
        $countsInPnl = !empty($ev['counts_in_pnl']) ? 1 : 0;

        // Honest P&L: only completed/settled billable services realize revenue/profit-loss;
        // failed/refunded or pending records record 0 realized P&L so totals are never inflated.
        $realizedRevenue = ($countsInPnl === 1 && $status === 'completed') ? $revenue : 0.00;
        $realizedCost = ($countsInPnl === 1 && $status === 'completed') ? $cost : 0.00;
        // Promo expenses (e.g. referral_rewards) carry cost without direct order revenue.
        $profitLoss = round($realizedRevenue - $realizedCost, 2);

        $id = 'gsa_' . substr(hash('sha256', $sourceTable . '|' . $sourceId), 0, 32);
        $metaJson = null;
        if (!empty($ev['metadata'])) {
            $metaJson = is_string($ev['metadata']) ? $ev['metadata'] : json_encode($ev['metadata']);
        }

        $this->db->execute(
            'INSERT INTO global_service_activity_logs (
                id, source_table, source_id, activity_month, activity_date, occurred_at,
                user_id, user_name, user_email, user_role, actor_type,
                category, service_name, provider, reference, status,
                revenue, provider_cost, profit_loss, counts_in_pnl, metadata_json, synced_at
            ) VALUES (
                :id, :st, :sid, :am, :ad, :occ,
                :uid, :uname, :uemail, :urole, :atype,
                :cat, :sname, :prov, :ref, :status,
                :rev, :cost, :pl, :pnl, :meta, NOW()
            )
            ON DUPLICATE KEY UPDATE
                status = VALUES(status),
                user_name = VALUES(user_name),
                user_email = VALUES(user_email),
                user_role = VALUES(user_role),
                actor_type = VALUES(actor_type),
                provider = VALUES(provider),
                reference = VALUES(reference),
                revenue = VALUES(revenue),
                provider_cost = VALUES(provider_cost),
                profit_loss = VALUES(profit_loss),
                counts_in_pnl = VALUES(counts_in_pnl),
                metadata_json = VALUES(metadata_json),
                synced_at = NOW()',
            [
                'id' => $id,
                'st' => substr($sourceTable, 0, 64),
                'sid' => substr($sourceId, 0, 128),
                'am' => $month,
                'ad' => $date,
                'occ' => $occurredAt,
                'uid' => !empty($ev['user_id']) ? substr((string)$ev['user_id'], 0, 128) : null,
                'uname' => substr(trim((string)($ev['user_name'] ?? 'System')) ?: 'System', 0, 191),
                'uemail' => !empty($ev['user_email']) ? substr((string)$ev['user_email'], 0, 191) : null,
                'urole' => substr($role, 0, 40),
                'atype' => $actorType,
                'cat' => substr(trim((string)($ev['category'] ?? 'Other Services')) ?: 'Other Services', 0, 80),
                'sname' => substr(trim((string)($ev['service_name'] ?? 'Service')) ?: 'Service', 0, 191),
                'prov' => substr(trim((string)($ev['provider'] ?? 'internal')) ?: 'internal', 0, 80),
                'ref' => !empty($ev['reference']) ? substr((string)$ev['reference'], 0, 191) : null,
                'status' => $status,
                'rev' => $realizedRevenue,
                'cost' => $realizedCost,
                'pl' => $profitLoss,
                'pnl' => $countsInPnl,
                'meta' => $metaJson,
            ]
        );
        return true;
    }

    /**
     * Idempotently sync every service transaction across all HAMBAK platform modules.
     */
    public function syncFromSourceTables(?string $targetMonth = null, bool $forceIncludeCleared = false): array
    {
        $this->ensureSchema();
        $clearedMonths = $forceIncludeCleared ? [] : $this->getClearedMonths();
        $users = $this->loadUserMap();
        $stats = ['synced' => 0, 'skipped_cleared' => 0, 'sources' => []];

        $monthFilter = ($targetMonth !== null && preg_match('/^\d{4}-\d{2}$/', $targetMonth) === 1) ? $targetMonth : null;

        $sources = [
            'verification_records',
            'modification_requests',
            'enrolment_orders',
            'telecom_orders',
            'printing_orders',
            'kyc_submissions',
            'payment_records',
            'wallet_ledger',
            'referrals',
            'referral_rewards',
            'academy_payments',
            'neco_batch_payments',
            'accounting_physical_sales',
            'ProductOrder',
            'PaymentTransaction',
        ];

        $resolveUser = function (?string $uid) use ($users): array {
            $id = trim((string)$uid);
            if ($id !== '' && isset($users[$id])) {
                return ['id' => $id, 'name' => $users[$id]['name'], 'email' => $users[$id]['email'], 'role' => $users[$id]['role']];
            }
            return ['id' => $id !== '' ? $id : null, 'name' => $id !== '' ? $id : 'System / Guest', 'email' => null, 'role' => 'customer'];
        };

        $ingest = function (array $ev) use (&$stats, $clearedMonths): void {
            $ok = $this->upsertLog($ev, $clearedMonths);
            $st = (string)$ev['source_table'];
            if (!isset($stats['sources'][$st])) {
                $stats['sources'][$st] = 0;
            }
            if ($ok) {
                $stats['synced']++;
                $stats['sources'][$st]++;
            } else {
                $stats['skipped_cleared']++;
            }
        };

        foreach ($sources as $table) {
            if (!$this->tableExists($table)) {
                continue;
            }
            try {
                $dateCol = in_array($table, ['ProductOrder', 'PaymentTransaction'], true) ? 'createdAt' : 'created_at';
                $where = '';
                $params = [];
                if ($monthFilter !== null) {
                    $where = " WHERE DATE_FORMAT(`{$dateCol}`, '%Y-%m') = :ym";
                    $params['ym'] = $monthFilter;
                }
                $rows = $this->db->fetchAll("SELECT * FROM `{$table}`{$where}", $params);

                foreach ($rows as $r) {
                    switch ($table) {
                        case 'verification_records':
                            $u = $resolveUser($r['user_id'] ?? null);
                            $sKey = (string)($r['service_key'] ?? $r['type'] ?? 'verification');
                            $cat = str_starts_with(strtolower($sKey), 'bvn') ? 'BVN Services' : 'NIN Services';
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => $cat,
                                'service_name' => $sKey,
                                'provider' => (string)($r['provider'] ?? 'internal'),
                                'reference' => (string)($r['reference'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'pending'),
                                'revenue' => (float)($r['cost'] ?? 0),
                                'provider_cost' => (float)($r['provider_cost'] ?? 0),
                                'counts_in_pnl' => 1,
                                'metadata' => ['type' => $r['type'] ?? null],
                            ]);
                            break;

                        case 'modification_requests':
                            $u = $resolveUser($r['user_id'] ?? null);
                            $idType = strtoupper(trim((string)($r['identity_type'] ?? 'NIN')));
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => $idType === 'BVN' ? 'BVN Services' : 'NIN Services',
                                'service_name' => (string)($r['service_name'] ?? $r['service_key'] ?? 'Modification / Clearance'),
                                'provider' => (string)($r['provider_id'] ?? 'hambak_manual'),
                                'reference' => (string)($r['request_number'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'pending'),
                                'revenue' => (float)($r['customer_price'] ?? 0),
                                'provider_cost' => (float)($r['provider_cost'] ?? 0),
                                'counts_in_pnl' => 1,
                                'metadata' => ['service_key' => $r['service_key'] ?? null],
                            ]);
                            break;

                        case 'enrolment_orders':
                            $u = $resolveUser($r['user_id'] ?? null);
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => 'Enrolment Services',
                                'service_name' => (string)($r['service_name'] ?? $r['service_key'] ?? 'Enrolment'),
                                'provider' => (string)($r['provider_id'] ?? 'hambak_manual'),
                                'reference' => (string)($r['order_number'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'pending'),
                                'revenue' => (float)($r['customer_price'] ?? 0),
                                'provider_cost' => (float)($r['provider_cost'] ?? 0),
                                'counts_in_pnl' => 1,
                            ]);
                            break;

                        case 'telecom_orders':
                            $u = $resolveUser($r['user_id'] ?? null);
                            $sType = trim((string)($r['service_type'] ?? 'VTU'));
                            $net = trim((string)($r['network'] ?? ''));
                            $plan = trim((string)($r['plan'] ?? ''));
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => 'Digital Services & VTU',
                                'service_name' => trim(strtoupper($sType) . ' ' . $net . ' ' . $plan),
                                'provider' => (string)($r['provider_id'] ?? 'vtu_provider'),
                                'reference' => (string)($r['provider_ref'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'pending'),
                                'revenue' => (float)($r['amount'] ?? 0),
                                'provider_cost' => (float)($r['cost_price'] ?? 0),
                                'counts_in_pnl' => 1,
                            ]);
                            break;

                        case 'printing_orders':
                            $u = $resolveUser($r['user_id'] ?? null);
                            $amt = (float)($r['amount_paid'] ?? 0);
                            if ($amt <= 0) {
                                $amt = (float)($r['total_amount'] ?? 0);
                            }
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => 'Printing & Documents',
                                'service_name' => (string)($r['service_title'] ?? $r['category_name'] ?? 'Printing Order'),
                                'provider' => 'hambak_printing',
                                'reference' => (string)($r['order_reference'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'pending'),
                                'revenue' => $amt,
                                'provider_cost' => (float)($r['internal_production_cost'] ?? 0),
                                'counts_in_pnl' => 1,
                            ]);
                            break;

                        case 'kyc_submissions':
                            $u = $resolveUser($r['user_id'] ?? null);
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => 'KYC & Identity',
                                'service_name' => 'KYC ' . strtoupper((string)($r['id_type'] ?? 'Verification')),
                                'provider' => 'internal_kyc',
                                'reference' => (string)($r['verification_reference'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'pending'),
                                'revenue' => 0.00,
                                'provider_cost' => 0.00,
                                'counts_in_pnl' => 0,
                            ]);
                            break;

                        case 'payment_records':
                            $u = $resolveUser($r['user_id'] ?? null);
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['paid_at'] ?? $r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => 'Wallet & Payments',
                                'service_name' => 'Payment (' . strtoupper((string)($r['gateway'] ?? 'gateway')) . ')',
                                'provider' => (string)($r['gateway'] ?? 'paystack'),
                                'reference' => (string)($r['reference'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'pending'),
                                'revenue' => 0.00,
                                'provider_cost' => 0.00,
                                'counts_in_pnl' => 0,
                                'metadata' => ['amount' => (float)($r['amount'] ?? 0), 'fee' => (float)($r['fee'] ?? 0)],
                            ]);
                            break;

                        case 'wallet_ledger':
                            $u = $resolveUser($r['user_id'] ?? null);
                            $eType = strtoupper((string)($r['entry_type'] ?? 'ENTRY'));
                            $catName = trim((string)($r['category'] ?? 'wallet'));
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => 'Wallet & Payments',
                                'service_name' => "Wallet {$eType} - {$catName}",
                                'provider' => 'wallet_ledger',
                                'reference' => (string)($r['reference'] ?? $r['id']),
                                'status' => 'completed',
                                'revenue' => 0.00,
                                'provider_cost' => 0.00,
                                'counts_in_pnl' => 0,
                                'metadata' => [
                                    'entry_type' => $eType,
                                    'amount' => (float)($r['amount'] ?? 0),
                                    'description' => substr((string)($r['description'] ?? ''), 0, 180),
                                ],
                            ]);
                            break;

                        case 'referrals':
                            $u = $resolveUser($r['referrer_user_id'] ?? $r['user_id'] ?? null);
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => 'Referrals & Growth',
                                'service_name' => 'Referral Tracking',
                                'provider' => 'internal_referral',
                                'reference' => (string)($r['source_reference'] ?? $r['referral_code'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'pending'),
                                'revenue' => 0.00,
                                'provider_cost' => 0.00,
                                'counts_in_pnl' => 0,
                            ]);
                            break;

                        case 'referral_rewards':
                            $u = $resolveUser($r['referrer_user_id'] ?? $r['user_id'] ?? null);
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => 'Referrals & Growth',
                                'service_name' => 'Referral Reward Payout',
                                'provider' => 'internal_referral',
                                'reference' => (string)($r['source_reference'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'pending'),
                                'revenue' => 0.00,
                                'provider_cost' => (float)($r['reward_cash'] ?? 0),
                                'counts_in_pnl' => 1,
                            ]);
                            break;

                        case 'academy_payments':
                            $u = $resolveUser($r['user_id'] ?? null);
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => 'Academy & Training',
                                'service_name' => 'Academy Course Payment',
                                'provider' => (string)($r['channel'] ?? 'paystack'),
                                'reference' => (string)($r['payment_ref'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'pending'),
                                'revenue' => (float)($r['amount'] ?? 0),
                                'provider_cost' => 0.00,
                                'counts_in_pnl' => 1,
                            ]);
                            break;

                        case 'neco_batch_payments':
                            $u = $resolveUser($r['user_id'] ?? null);
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => 'NECO & Exams',
                                'service_name' => 'NECO NCEE Batch Payment',
                                'provider' => 'neco_portal',
                                'reference' => (string)($r['payment_reference'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'pending'),
                                'revenue' => (float)($r['total_amount'] ?? 0),
                                'provider_cost' => (float)($r['portal_cost_total'] ?? 0) + (float)($r['internal_cost_total'] ?? 0),
                                'counts_in_pnl' => 1,
                            ]);
                            break;

                        case 'accounting_physical_sales':
                            $u = $resolveUser($r['attendant_user_id'] ?? null);
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['created_at'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => 'Physical Counter POS',
                                'service_name' => (string)($r['service_name'] ?? $r['service_category'] ?? 'Counter Sale'),
                                'provider' => 'pos_counter',
                                'reference' => (string)($r['receipt_number'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'completed'),
                                'revenue' => (float)($r['net_amount'] ?? 0),
                                'provider_cost' => (float)($r['direct_cost'] ?? 0),
                                'counts_in_pnl' => 1,
                            ]);
                            break;

                        case 'ProductOrder':
                            $u = $resolveUser($r['userId'] ?? null);
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['createdAt'] ?? ''),
                                'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                                'category' => 'Hardware Store',
                                'service_name' => 'Hardware Store Order',
                                'provider' => 'hambak_store',
                                'reference' => (string)($r['orderNumber'] ?? $r['id']),
                                'status' => (string)($r['paymentStatus'] ?? $r['fulfillmentStatus'] ?? 'pending'),
                                'revenue' => round(((float)($r['totalAmountKobo'] ?? 0)) / 100, 2),
                                'provider_cost' => 0.00,
                                'counts_in_pnl' => 1,
                            ]);
                            break;

                        case 'PaymentTransaction':
                            $ingest([
                                'source_table' => $table,
                                'source_id' => (string)$r['id'],
                                'occurred_at' => (string)($r['createdAt'] ?? ''),
                                'user_id' => null, 'user_name' => 'Store Checkout', 'user_email' => null, 'user_role' => 'customer',
                                'category' => 'Wallet & Payments',
                                'service_name' => 'Store Payment (' . strtoupper((string)($r['gateway'] ?? 'gateway')) . ')',
                                'provider' => (string)($r['gateway'] ?? 'paystack'),
                                'reference' => (string)($r['gatewayReference'] ?? $r['orderId'] ?? $r['id']),
                                'status' => (string)($r['status'] ?? 'pending'),
                                'revenue' => 0.00,
                                'provider_cost' => 0.00,
                                'counts_in_pnl' => 0,
                                'metadata' => ['amount' => round(((float)($r['amountKobo'] ?? 0)) / 100, 2)],
                            ]);
                            break;
                    }
                }
            } catch (Throwable $e) {
                error_log("[GlobalServiceActivityService::sync] {$table}: " . $e->getMessage());
            }
        }

        return $stats;
    }

    /**
     * Build dashboard analytics including Today / This Week / This Month Gain or Loss.
     */
    public function getDashboard(array $filters = []): array
    {
        $this->ensureSchema();
        $now = $this->now();
        $today = $now->format('Y-m-d');
        $weekStart = $now->modify('monday this week')->format('Y-m-d');
        $currentMonth = $now->format('Y-m');
        $selectedMonth = (isset($filters['month']) && preg_match('/^\d{4}-\d{2}$/', (string)$filters['month']) === 1)
            ? (string)$filters['month']
            : $currentMonth;

        $calcWindow = function (string $startDate, string $endDate): array {
            $row = $this->db->fetchOne(
                'SELECT
                    COUNT(*) AS total_count,
                    SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) AS completed_count,
                    SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) AS pending_count,
                    SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) AS failed_count,
                    COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN revenue ELSE 0 END), 0) AS revenue,
                    COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN provider_cost ELSE 0 END), 0) AS provider_cost,
                    COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN profit_loss ELSE 0 END), 0) AS net_profit_loss
                 FROM global_service_activity_logs
                 WHERE activity_date BETWEEN :sd AND :ed',
                ['sd' => $startDate, 'ed' => $endDate]
            ) ?: [];
            $rev = round((float)($row['revenue'] ?? 0), 2);
            $cost = round((float)($row['provider_cost'] ?? 0), 2);
            $net = round((float)($row['net_profit_loss'] ?? 0), 2);
            return [
                'start_date' => $startDate,
                'end_date' => $endDate,
                'total_count' => (int)($row['total_count'] ?? 0),
                'completed_count' => (int)($row['completed_count'] ?? 0),
                'pending_count' => (int)($row['pending_count'] ?? 0),
                'failed_count' => (int)($row['failed_count'] ?? 0),
                'revenue' => $rev,
                'provider_cost' => $cost,
                'net_profit_loss' => $net,
                'outcome' => $net > 0 ? 'gain' : ($net < 0 ? 'loss' : 'break_even'),
            ];
        };

        $monthStart = $selectedMonth . '-01';
        $monthEnd = (new DateTimeImmutable($monthStart, $this->tz))->modify('last day of this month')->format('Y-m-d');
        $curMonthStart = $currentMonth . '-01';
        $curMonthEnd = $now->modify('last day of this month')->format('Y-m-d');

        $pnlToday = $calcWindow($today, $today);
        $pnlWeek = $calcWindow($weekStart, $today);
        $pnlMonth = $calcWindow($curMonthStart, $curMonthEnd);
        $selectedSummary = $calcWindow($monthStart, $monthEnd);

        // Daily series for selected month
        $dailyRows = $this->db->fetchAll(
            'SELECT
                activity_date AS day,
                COUNT(*) AS total_count,
                SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) AS completed_count,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) AS failed_count,
                SUM(CASE WHEN actor_type = "staff" THEN 1 ELSE 0 END) AS staff_count,
                SUM(CASE WHEN actor_type = "customer" THEN 1 ELSE 0 END) AS customer_count,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN revenue ELSE 0 END), 0) AS revenue,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN provider_cost ELSE 0 END), 0) AS provider_cost,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN profit_loss ELSE 0 END), 0) AS profit_loss
             FROM global_service_activity_logs
             WHERE activity_month = :ym
             GROUP BY activity_date
             ORDER BY activity_date DESC',
            ['ym' => $selectedMonth]
        );

        // Weekly summary (last 8 weeks)
        $weeklyRows = $this->db->fetchAll(
            'SELECT
                YEARWEEK(activity_date, 1) AS yw,
                MIN(activity_date) AS week_start,
                MAX(activity_date) AS week_end,
                COUNT(*) AS total_count,
                SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) AS completed_count,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN revenue ELSE 0 END), 0) AS revenue,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN provider_cost ELSE 0 END), 0) AS provider_cost,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN profit_loss ELSE 0 END), 0) AS profit_loss
             FROM global_service_activity_logs
             GROUP BY yw
             ORDER BY yw DESC
             LIMIT 12'
        );

        // Monthly summary
        $monthlyRows = $this->db->fetchAll(
            'SELECT
                activity_month AS month,
                COUNT(*) AS total_count,
                SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) AS completed_count,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN revenue ELSE 0 END), 0) AS revenue,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN provider_cost ELSE 0 END), 0) AS provider_cost,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN profit_loss ELSE 0 END), 0) AS profit_loss
             FROM global_service_activity_logs
             GROUP BY activity_month
             ORDER BY activity_month DESC
             LIMIT 12'
        );

        // Category breakdown (selected month)
        $categories = $this->db->fetchAll(
            'SELECT
                category,
                COUNT(*) AS total_count,
                SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) AS completed_count,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN revenue ELSE 0 END), 0) AS revenue,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN provider_cost ELSE 0 END), 0) AS provider_cost,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN profit_loss ELSE 0 END), 0) AS profit_loss
             FROM global_service_activity_logs
             WHERE activity_month = :ym
             GROUP BY category
             ORDER BY total_count DESC',
            ['ym' => $selectedMonth]
        );

        // Provider breakdown (selected month)
        $providers = $this->db->fetchAll(
            'SELECT
                provider,
                COUNT(*) AS total_count,
                SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) AS completed_count,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN revenue ELSE 0 END), 0) AS revenue,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN provider_cost ELSE 0 END), 0) AS provider_cost,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN profit_loss ELSE 0 END), 0) AS profit_loss
             FROM global_service_activity_logs
             WHERE activity_month = :ym
             GROUP BY provider
             ORDER BY total_count DESC',
            ['ym' => $selectedMonth]
        );

        // User activity breakdown (customer vs staff)
        $users = $this->db->fetchAll(
            'SELECT
                COALESCE(user_id, "guest") AS user_id,
                user_name,
                user_email,
                user_role,
                actor_type,
                COUNT(*) AS total_count,
                SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) AS completed_count,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN revenue ELSE 0 END), 0) AS revenue,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN profit_loss ELSE 0 END), 0) AS profit_loss
             FROM global_service_activity_logs
             WHERE activity_month = :ym
             GROUP BY COALESCE(user_id, "guest"), user_name, user_email, user_role, actor_type
             ORDER BY total_count DESC
             LIMIT 100',
            ['ym' => $selectedMonth]
        );

        $availableMonths = array_values(array_unique(array_merge(
            [$currentMonth],
            array_map(fn($r) => (string)$r['month'], $monthlyRows)
        )));
        rsort($availableMonths);

        $actorSplit = $this->db->fetchOne(
            'SELECT
                SUM(CASE WHEN actor_type = "customer" THEN 1 ELSE 0 END) AS customer_actions,
                SUM(CASE WHEN actor_type = "staff" THEN 1 ELSE 0 END) AS staff_actions
             FROM global_service_activity_logs
             WHERE activity_month = :ym',
            ['ym' => $selectedMonth]
        ) ?: ['customer_actions' => 0, 'staff_actions' => 0];

        $cfg = $this->getSettings();

        return [
            'timezone' => self::TZ,
            'current_month' => $currentMonth,
            'selected_month' => $selectedMonth,
            'available_months' => $availableMonths,
            'gain_loss' => [
                'today' => $pnlToday,
                'this_week' => $pnlWeek,
                'this_month' => $pnlMonth,
                'selected_month' => $selectedSummary,
            ],
            'actor_split' => [
                'customer_actions' => (int)($actorSplit['customer_actions'] ?? 0),
                'staff_actions' => (int)($actorSplit['staff_actions'] ?? 0),
            ],
            'daily_summary' => $dailyRows,
            'weekly_summary' => $weeklyRows,
            'monthly_summary' => $monthlyRows,
            'categories' => $categories,
            'providers' => $providers,
            'users' => $users,
            'archives' => $this->listArchives(),
            'settings' => [
                'auto_archive_enabled' => (bool)$cfg['auto_archive_enabled'],
                'extra_recipient_email' => (string)$cfg['extra_recipient_email'],
                'has_cron_token' => !empty($cfg['cron_secret_token']),
            ],
        ];
    }

    /**
     * Paginated, filterable activity transaction feed.
     */
    public function listLogs(array $filters = []): array
    {
        $this->ensureSchema();
        $where = [];
        $params = [];

        if (!empty($filters['month']) && preg_match('/^\d{4}-\d{2}$/', (string)$filters['month']) === 1) {
            $where[] = 'activity_month = :ym';
            $params['ym'] = (string)$filters['month'];
        }
        if (!empty($filters['category'])) {
            $where[] = 'category = :cat';
            $params['cat'] = (string)$filters['category'];
        }
        if (!empty($filters['provider'])) {
            $where[] = 'provider = :prov';
            $params['prov'] = (string)$filters['provider'];
        }
        if (!empty($filters['status']) && in_array((string)$filters['status'], ['completed', 'pending', 'failed'], true)) {
            $where[] = 'status = :st';
            $params['st'] = (string)$filters['status'];
        }
        if (!empty($filters['actor_type']) && in_array((string)$filters['actor_type'], ['customer', 'staff'], true)) {
            $where[] = 'actor_type = :at';
            $params['at'] = (string)$filters['actor_type'];
        }
        if (!empty($filters['search'])) {
            $q = '%' . trim((string)$filters['search']) . '%';
            $where[] = '(reference LIKE :q1 OR service_name LIKE :q2 OR user_name LIKE :q3 OR user_email LIKE :q4 OR provider LIKE :q5)';
            $params['q1'] = $q;
            $params['q2'] = $q;
            $params['q3'] = $q;
            $params['q4'] = $q;
            $params['q5'] = $q;
        }

        $sqlWhere = count($where) > 0 ? (' WHERE ' . implode(' AND ', $where)) : '';
        $page = max(1, (int)($filters['page'] ?? 1));
        $limit = min(200, max(10, (int)($filters['limit'] ?? 50)));
        $offset = ($page - 1) * $limit;

        $totalRow = $this->db->fetchOne("SELECT COUNT(*) AS cnt FROM global_service_activity_logs{$sqlWhere}", $params);
        $total = (int)($totalRow['cnt'] ?? 0);

        $rows = $this->db->fetchAll(
            "SELECT id, source_table, source_id, activity_month, activity_date, occurred_at,
                    user_id, user_name, user_email, user_role, actor_type,
                    category, service_name, provider, reference, status,
                    revenue, provider_cost, profit_loss, counts_in_pnl
             FROM global_service_activity_logs{$sqlWhere}
             ORDER BY occurred_at DESC
             LIMIT {$limit} OFFSET {$offset}",
            $params
        );

        return [
            'rows' => $rows,
            'total' => $total,
            'page' => $page,
            'limit' => $limit,
            'pages' => (int)ceil($total / max(1, $limit)),
        ];
    }

    public function listArchives(): array
    {
        $this->ensureSchema();
        return $this->db->fetchAll(
            'SELECT id, archive_month, archive_label, period_start, period_end,
                    total_records, successful_count, pending_count, failed_count,
                    total_revenue, total_provider_cost, net_profit_loss,
                    pdf_filename, pdf_size, pdf_sha256,
                    xlsx_filename, xlsx_size, xlsx_sha256,
                    json_filename, json_size, json_sha256,
                    checksum_verified, verified_at,
                    cleared_records_count, cleared_at,
                    email_status, emailed_to, emailed_at, email_error,
                    created_by, created_at
             FROM global_service_activity_archives
             ORDER BY created_at DESC
             LIMIT 36'
        );
    }

    /**
     * Build complete snapshot for archiving & export.
     */
    public function buildArchiveSnapshot(string $yearMonth): array
    {
        if (preg_match('/^\d{4}-\d{2}$/', $yearMonth) !== 1) {
            throw new RuntimeException('Invalid archive month format. Expected YYYY-MM.');
        }

        $periodStart = $yearMonth . '-01';
        $dt = new DateTimeImmutable($periodStart, $this->tz);
        $periodEnd = $dt->modify('last day of this month')->format('Y-m-d');
        $label = $dt->format('F Y');

        $dash = $this->getDashboard(['month' => $yearMonth]);
        $logs = $this->db->fetchAll(
            'SELECT id, source_table, source_id, activity_date, occurred_at,
                    user_id, user_name, user_email, user_role, actor_type,
                    category, service_name, provider, reference, status,
                    revenue, provider_cost, profit_loss, counts_in_pnl
             FROM global_service_activity_logs
             WHERE activity_month = :ym
             ORDER BY occurred_at ASC',
            ['ym' => $yearMonth]
        );

        $summary = $dash['gain_loss']['selected_month'];

        return [
            'report_title' => "HAMBAK Global Service Activity Report - {$label}",
            'archive_month' => $yearMonth,
            'archive_label' => $label,
            'period_start' => $periodStart,
            'period_end' => $periodEnd,
            'timezone' => self::TZ,
            'generated_at' => $this->now()->format('Y-m-d H:i:s T'),
            'gain_loss_windows' => $dash['gain_loss'],
            'summary' => [
                'total_records' => count($logs),
                'successful_count' => $summary['completed_count'],
                'pending_count' => $summary['pending_count'],
                'failed_count' => $summary['failed_count'],
                'customer_actions' => $dash['actor_split']['customer_actions'],
                'staff_actions' => $dash['actor_split']['staff_actions'],
                'total_revenue' => $summary['revenue'],
                'total_provider_cost' => $summary['provider_cost'],
                'net_profit_loss' => $summary['net_profit_loss'],
                'outcome' => $summary['outcome'],
            ],
            'daily_summary' => $dash['daily_summary'],
            'weekly_summary' => $dash['weekly_summary'],
            'categories' => $dash['categories'],
            'providers' => $dash['providers'],
            'users' => $dash['users'],
            'logs' => $logs,
        ];
    }

    /**
     * Generate PDF + Excel (.xlsx) + JSON archive, verify SHA-256 & integrity,
     * optionally email all 3 attachments to Super Admins, and ONLY AFTER verified
     * archiving optionally clear that month's temporary rows from global_service_activity_logs.
     */
    public function generateArchive(
        string $yearMonth,
        bool $sendEmail = true,
        bool $clearAfterVerify = false,
        ?string $actorId = null
    ): array {
        $this->ensureSchema();
        if (preg_match('/^\d{4}-\d{2}$/', $yearMonth) !== 1) {
            throw new RuntimeException('Invalid month format. Use YYYY-MM.');
        }

        // Sync fresh rows before archiving unless this month was already cleared.
        $this->syncFromSourceTables($yearMonth, false);
        $snapshot = $this->buildArchiveSnapshot($yearMonth);

        $baseDir = $this->getArchiveBaseDir();
        $monthDir = $baseDir . '/' . $yearMonth;
        if (!is_dir($monthDir) && !@mkdir($monthDir, 0750, true) && !is_dir($monthDir)) {
            throw new RuntimeException('Unable to create private archive storage directory.');
        }
        $this->protectStorageDir($monthDir);

        $realBase = realpath($baseDir);
        $realMonth = realpath($monthDir);
        if ($realBase === false || $realMonth === false || !str_starts_with($realMonth, $realBase)) {
            throw new RuntimeException('Archive directory failed path-confinement security check.');
        }

        $stamp = $this->now()->format('Ymd_His');
        $prefix = "HAMBAK_Global_Service_Activity_{$yearMonth}_{$stamp}";
        $pdfName = "{$prefix}.pdf";
        $xlsxName = "{$prefix}.xlsx";
        $jsonName = "{$prefix}.json";

        $pdfBinary = $this->buildPdfBinary($snapshot);
        $xlsxBinary = $this->buildXlsxBinary($snapshot);
        $jsonString = json_encode($snapshot, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        if ($jsonString === false) {
            throw new RuntimeException('Failed to serialize JSON archive snapshot.');
        }

        $pdfPath = $realMonth . '/' . $pdfName;
        $xlsxPath = $realMonth . '/' . $xlsxName;
        $jsonPath = $realMonth . '/' . $jsonName;

        if (@file_put_contents($pdfPath, $pdfBinary, LOCK_EX) === false) {
            throw new RuntimeException('Failed writing PDF archive file.');
        }
        if (@file_put_contents($xlsxPath, $xlsxBinary, LOCK_EX) === false) {
            throw new RuntimeException('Failed writing Excel (.xlsx) archive file.');
        }
        if (@file_put_contents($jsonPath, $jsonString, LOCK_EX) === false) {
            throw new RuntimeException('Failed writing JSON archive file.');
        }

        // Strict integrity & checksum verification before marking verified or allowing clearing.
        $pdfRead = @file_get_contents($pdfPath);
        $xlsxRead = @file_get_contents($xlsxPath);
        $jsonRead = @file_get_contents($jsonPath);

        $pdfOk = is_string($pdfRead) && strlen($pdfRead) > 200 && str_starts_with($pdfRead, '%PDF-');
        $xlsxOk = is_string($xlsxRead) && strlen($xlsxRead) > 200 && str_starts_with($xlsxRead, "PK\x03\x04");
        if ($xlsxOk) {
            $z = new ZipArchive();
            $xlsxOk = ($z->open($xlsxPath) === true);
            if ($xlsxOk) {
                $xlsxOk = ($z->locateName('xl/workbook.xml') !== false);
                $z->close();
            }
        }
        $jsonOk = is_string($jsonRead) && strlen($jsonRead) > 20 && is_array(json_decode($jsonRead, true));

        if (!$pdfOk || !$xlsxOk || !$jsonOk) {
            throw new RuntimeException('Archive verification failed (PDF/XLSX/JSON integrity check). Temporary logs were NOT cleared.');
        }

        $pdfSha = hash('sha256', $pdfRead);
        $xlsxSha = hash('sha256', $xlsxRead);
        $jsonSha = hash('sha256', $jsonRead);

        $archiveId = 'arch_' . $yearMonth . '_' . bin2hex(random_bytes(6));
        $sum = $snapshot['summary'];

        $this->db->execute(
            'INSERT INTO global_service_activity_archives (
                id, archive_month, archive_label, period_start, period_end,
                total_records, successful_count, pending_count, failed_count,
                total_revenue, total_provider_cost, net_profit_loss, summary_json,
                pdf_filename, pdf_path, pdf_size, pdf_sha256,
                xlsx_filename, xlsx_path, xlsx_size, xlsx_sha256,
                json_filename, json_path, json_size, json_sha256,
                checksum_verified, verified_at, created_by, created_at
            ) VALUES (
                :id, :am, :al, :ps, :pe,
                :tot, :ok, :pend, :fail,
                :rev, :cost, :pl, :sjson,
                :pn, :pp, :psz, :psha,
                :xn, :xp, :xsz, :xsha,
                :jn, :jp, :jsz, :jsha,
                1, NOW(), :cb, NOW()
            )',
            [
                'id' => $archiveId,
                'am' => $yearMonth,
                'al' => $snapshot['archive_label'],
                'ps' => $snapshot['period_start'],
                'pe' => $snapshot['period_end'],
                'tot' => (int)$sum['total_records'],
                'ok' => (int)$sum['successful_count'],
                'pend' => (int)$sum['pending_count'],
                'fail' => (int)$sum['failed_count'],
                'rev' => (float)$sum['total_revenue'],
                'cost' => (float)$sum['total_provider_cost'],
                'pl' => (float)$sum['net_profit_loss'],
                'sjson' => json_encode($sum),
                'pn' => $pdfName, 'pp' => $pdfPath, 'psz' => strlen($pdfRead), 'psha' => $pdfSha,
                'xn' => $xlsxName, 'xp' => $xlsxPath, 'xsz' => strlen($xlsxRead), 'xsha' => $xlsxSha,
                'jn' => $jsonName, 'jp' => $jsonPath, 'jsz' => strlen($jsonRead), 'jsha' => $jsonSha,
                'cb' => $actorId,
            ]
        );

        // Email all 3 files to Super Admin recipients when requested
        $emailResult = ['status' => 'skipped', 'recipients' => [], 'errors' => []];
        if ($sendEmail) {
            $emailResult = $this->emailArchiveToSuperAdmins($archiveId, $snapshot, [
                ['filename' => $pdfName, 'mime' => 'application/pdf', 'content' => $pdfRead],
                ['filename' => $xlsxName, 'mime' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content' => $xlsxRead],
                ['filename' => $jsonName, 'mime' => 'application/json', 'content' => $jsonRead],
            ], $pdfSha, $xlsxSha, $jsonSha);
        }

        // Safely clear temporary global_service_activity_logs ONLY AFTER verified archiving
        $clearedCount = 0;
        if ($clearAfterVerify) {
            $rePdf = @hash_file('sha256', $pdfPath);
            $reXlsx = @hash_file('sha256', $xlsxPath);
            $reJson = @hash_file('sha256', $jsonPath);
            if ($rePdf !== $pdfSha || $reXlsx !== $xlsxSha || $reJson !== $jsonSha) {
                throw new RuntimeException('Post-archive checksum re-verification failed. Temporary logs were NOT cleared.');
            }

            $countRow = $this->db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM global_service_activity_logs WHERE activity_month = :ym',
                ['ym' => $yearMonth]
            );
            $clearedCount = (int)($countRow['cnt'] ?? 0);

            // ONLY clears temporary activity log rows for this verified archived month.
            $this->db->execute(
                'DELETE FROM global_service_activity_logs WHERE activity_month = :ym',
                ['ym' => $yearMonth]
            );

            $this->db->execute(
                'UPDATE global_service_activity_archives
                 SET cleared_records_count = :cnt, cleared_at = NOW()
                 WHERE id = :id',
                ['cnt' => $clearedCount, 'id' => $archiveId]
            );
        }

        return [
            'archive_id' => $archiveId,
            'archive_month' => $yearMonth,
            'archive_label' => $snapshot['archive_label'],
            'summary' => $sum,
            'files' => [
                'pdf' => ['filename' => $pdfName, 'size' => strlen($pdfRead), 'sha256' => $pdfSha],
                'xlsx' => ['filename' => $xlsxName, 'size' => strlen($xlsxRead), 'sha256' => $xlsxSha],
                'json' => ['filename' => $jsonName, 'size' => strlen($jsonRead), 'sha256' => $jsonSha],
            ],
            'checksum_verified' => true,
            'cleared_records_count' => $clearedCount,
            'cleared' => $clearAfterVerify,
            'email' => $emailResult,
        ];
    }

    private function emailArchiveToSuperAdmins(
        string $archiveId,
        array $snapshot,
        array $attachments,
        string $pdfSha,
        string $xlsxSha,
        string $jsonSha
    ): array {
        $recipients = [];
        try {
            $rows = $this->db->fetchAll(
                'SELECT email, full_name FROM users WHERE role = "superadmin" AND status = "active" AND email IS NOT NULL AND email <> ""'
            );
            foreach ($rows as $r) {
                $em = strtolower(trim((string)$r['email']));
                if (filter_var($em, FILTER_VALIDATE_EMAIL)) {
                    $recipients[$em] = (string)($r['full_name'] ?: 'Super Admin');
                }
            }
        } catch (Throwable) {
        }

        $cfg = $this->getSettings();
        $extra = strtolower(trim((string)($cfg['extra_recipient_email'] ?? '')));
        if ($extra !== '' && filter_var($extra, FILTER_VALIDATE_EMAIL) && !isset($recipients[$extra])) {
            $recipients[$extra] = 'Super Admin';
        }

        if (empty($recipients)) {
            $this->db->execute(
                'UPDATE global_service_activity_archives SET email_status = "failed", email_error = "No active Super Admin recipient emails found." WHERE id = :id',
                ['id' => $archiveId]
            );
            return ['status' => 'failed', 'recipients' => [], 'errors' => ['No active Super Admin recipients found.']];
        }

        $mail = new MailService();
        $sender = $mail->getSenderIdentity(
            'notifications@hambaktech.com.ng',
            'HAMBAKTECH Executive Reports',
            'support@hambaktech.com.ng'
        );

        $sum = $snapshot['summary'];
        $outcomeLabel = $sum['net_profit_loss'] > 0 ? 'NET GAIN' : ($sum['net_profit_loss'] < 0 ? 'NET LOSS' : 'BREAK-EVEN');
        $outcomeColor = $sum['net_profit_loss'] >= 0 ? '#047857' : '#b91c1c';
        $subject = "HAMBAK Global Service Activity Archive - {$snapshot['archive_label']}";

        $revFmt = '&#8358;' . number_format((float)$sum['total_revenue'], 2);
        $costFmt = '&#8358;' . number_format((float)$sum['total_provider_cost'], 2);
        $netFmt = '&#8358;' . number_format((float)$sum['net_profit_loss'], 2);

        $html = <<<HTML
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>{$subject}</title></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; background:#f8fafc; color:#0f172a; margin:0; padding:24px;">
  <table width="100%" cellspacing="0" cellpadding="0" style="max-width:620px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; overflow:hidden;">
    <tr>
      <td style="padding:24px 28px; background:#0f172a; color:#ffffff;">
        <div style="font-size:17px; font-weight:700;">HAMBAKTECH Super Admin Archive</div>
        <div style="font-size:12px; color:#cbd5e1; margin-top:4px;">Global Service Activity Report &bull; {$snapshot['archive_label']}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px 28px;">
        <p style="font-size:13px; color:#334155; margin-top:0;">Attached are all three verified archive files (<strong>PDF</strong>, <strong>Excel .xlsx</strong>, and <strong>JSON</strong>) for <strong>{$snapshot['period_start']}</strong> to <strong>{$snapshot['period_end']}</strong>.</p>
        <table width="100%" cellspacing="0" cellpadding="8" style="border-collapse:collapse; font-size:13px; margin:16px 0; border:1px solid #e2e8f0;">
          <tr style="background:#f1f5f9;"><td><strong>Total Transactions</strong></td><td align="right">{$sum['total_records']}</td></tr>
          <tr><td>Completed / Pending / Failed</td><td align="right">{$sum['successful_count']} / {$sum['pending_count']} / {$sum['failed_count']}</td></tr>
          <tr style="background:#f1f5f9;"><td>Service Revenue</td><td align="right">{$revFmt}</td></tr>
          <tr><td>Provider &amp; Promo Costs</td><td align="right">{$costFmt}</td></tr>
          <tr style="background:#f1f5f9;"><td><strong>{$outcomeLabel}</strong></td><td align="right" style="color:{$outcomeColor}; font-weight:700;">{$netFmt}</td></tr>
        </table>
        <p style="font-size:11px; color:#64748b; margin-bottom:0;">
          <strong>SHA-256 Checksums:</strong><br>
          PDF: {$pdfSha}<br>
          XLSX: {$xlsxSha}<br>
          JSON: {$jsonSha}
        </p>
      </td>
    </tr>
  </table>
</body>
</html>
HTML;

        $textBody = "HAMBAKTECH Global Service Activity Archive ({$snapshot['archive_label']})\n"
            . "Period: {$snapshot['period_start']} to {$snapshot['period_end']}\n"
            . "Total: {$sum['total_records']} (Completed: {$sum['successful_count']}, Pending: {$sum['pending_count']}, Failed: {$sum['failed_count']})\n"
            . "Revenue: NGN " . number_format((float)$sum['total_revenue'], 2) . "\n"
            . "Costs: NGN " . number_format((float)$sum['total_provider_cost'], 2) . "\n"
            . "{$outcomeLabel}: NGN " . number_format((float)$sum['net_profit_loss'], 2) . "\n"
            . "Attachments: PDF, Excel (.xlsx), JSON\n";

        $sentTo = [];
        $errors = [];
        foreach ($recipients as $em => $name) {
            $res = $mail->send(
                $em,
                $name,
                $subject,
                $html,
                null,
                $sender + [
                    'text_body' => $textBody,
                    'attachments' => $attachments,
                    'is_system' => true,
                    'audit_action' => 'SUPERADMIN_GLOBAL_ACTIVITY_ARCHIVE',
                ]
            );
            if (!empty($res['sent']) || !empty($res['smtp_delivered'])) {
                $sentTo[] = $em;
            } else {
                $errors[] = "{$em}: " . (string)($res['error'] ?? $res['message'] ?? 'SMTP failed');
            }
        }

        $status = count($sentTo) === count($recipients) ? 'sent' : (count($sentTo) > 0 ? 'partial' : 'failed');
        $this->db->execute(
            'UPDATE global_service_activity_archives
             SET email_status = :st, emailed_to = :to, emailed_at = CASE WHEN :hasSent = 1 THEN NOW() ELSE emailed_at END, email_error = :err
             WHERE id = :id',
            [
                'st' => $status,
                'to' => implode(', ', $sentTo),
                'hasSent' => count($sentTo) > 0 ? 1 : 0,
                'err' => empty($errors) ? null : implode(' | ', $errors),
                'id' => $archiveId,
            ]
        );

        return ['status' => $status, 'recipients' => $sentTo, 'errors' => $errors];
    }

    /**
     * Retrieve verified archive file path with strict path-confinement validation.
     */
    public function getArchiveFile(string $archiveId, string $format): array
    {
        $this->ensureSchema();
        $fmt = strtolower(trim($format));
        if (!in_array($fmt, ['pdf', 'xlsx', 'json'], true)) {
            throw new RuntimeException('Unsupported archive format. Choose pdf, xlsx, or json.');
        }

        $row = $this->db->fetchOne('SELECT * FROM global_service_activity_archives WHERE id = :id LIMIT 1', ['id' => $archiveId]);
        if (!$row) {
            throw new RuntimeException('Archive record not found.');
        }

        $path = (string)($row["{$fmt}_path"] ?? '');
        $filename = basename((string)($row["{$fmt}_filename"] ?? "archive.{$fmt}"));
        $expectedSha = (string)($row["{$fmt}_sha256"] ?? '');

        $realBase = realpath($this->getArchiveBaseDir());
        $realFile = realpath($path);
        if ($realBase === false || $realFile === false || !is_file($realFile) || !str_starts_with($realFile, $realBase)) {
            throw new RuntimeException('Archive file is missing or failed path-confinement check.');
        }

        $mimeMap = [
            'pdf' => 'application/pdf',
            'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'json' => 'application/json; charset=utf-8',
        ];

        return [
            'path' => $realFile,
            'filename' => $filename,
            'mime' => $mimeMap[$fmt],
            'sha256' => $expectedSha,
        ];
    }

    /**
     * Pure-PHP multi-page PDF binary generator (%PDF-1.4, Helvetica).
     */
    public function buildPdfBinary(array $snapshot): string
    {
        $safe = function (string $text): string {
            $ascii = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $text);
            if ($ascii === false) {
                $ascii = preg_replace('/[^\x20-\x7E]/', '', $text) ?? '';
            }
            $ascii = str_replace(['\\', '(', ')', "\r", "\n"], ['\\\\', '\\(', '\\)', ' ', ' '], $ascii);
            return trim($ascii);
        };

        $lines = [];
        $sum = $snapshot['summary'];
        $gl = $snapshot['gain_loss_windows'];

        $lines[] = ['size' => 14, 'bold' => true, 'text' => 'HAMBAKTECH - GLOBAL SERVICE ACTIVITY REPORT'];
        $lines[] = ['size' => 10, 'bold' => false, 'text' => "Period: {$snapshot['archive_label']} ({$snapshot['period_start']} to {$snapshot['period_end']}) | TZ: {$snapshot['timezone']}"];
        $lines[] = ['size' => 8, 'bold' => false, 'text' => "Generated: {$snapshot['generated_at']}"];
        $lines[] = ['size' => 8, 'bold' => false, 'text' => str_repeat('-', 96)];

        $lines[] = ['size' => 11, 'bold' => true, 'text' => '1. GAIN / LOSS SNAPSHOT (REALIZED SERVICE P&L)'];
        foreach ([['Today', $gl['today']], ['This Week', $gl['this_week']], ['This Month', $gl['this_month']], ['Archive Month', $gl['selected_month']]] as [$lbl, $w]) {
            $out = strtoupper((string)$w['outcome']);
            $lines[] = ['size' => 8, 'bold' => false, 'text' => sprintf(
                '%-14s | Count:%4d (OK:%d P:%d F:%d) | Rev: NGN %10s | Cost: NGN %9s | Net: NGN %10s [%s]',
                $lbl,
                (int)$w['total_count'], (int)$w['completed_count'], (int)$w['pending_count'], (int)$w['failed_count'],
                number_format((float)$w['revenue'], 2),
                number_format((float)$w['provider_cost'], 2),
                number_format((float)$w['net_profit_loss'], 2),
                $out
            )];
        }

        $lines[] = ['size' => 8, 'bold' => false, 'text' => str_repeat('-', 96)];
        $lines[] = ['size' => 11, 'bold' => true, 'text' => '2. SERVICE CATEGORIES'];
        foreach (array_slice($snapshot['categories'], 0, 20) as $c) {
            $lines[] = ['size' => 8, 'bold' => false, 'text' => sprintf(
                '%-26s | Total:%4d | OK:%4d P:%3d F:%3d | Rev:%10s | Cost:%9s | Net:%10s',
                substr((string)$c['category'], 0, 26),
                (int)$c['total_count'], (int)$c['completed_count'], (int)$c['pending_count'], (int)$c['failed_count'],
                number_format((float)$c['revenue'], 2),
                number_format((float)$c['provider_cost'], 2),
                number_format((float)$c['profit_loss'], 2)
            )];
        }

        $lines[] = ['size' => 8, 'bold' => false, 'text' => str_repeat('-', 96)];
        $lines[] = ['size' => 11, 'bold' => true, 'text' => '3. PROVIDERS'];
        foreach (array_slice($snapshot['providers'], 0, 20) as $p) {
            $lines[] = ['size' => 8, 'bold' => false, 'text' => sprintf(
                '%-24s | Total:%4d | OK:%4d P:%3d F:%3d | Rev:%10s | Cost:%9s | Net:%10s',
                substr((string)$p['provider'], 0, 24),
                (int)$p['total_count'], (int)$p['completed_count'], (int)$p['pending_count'], (int)$p['failed_count'],
                number_format((float)$p['revenue'], 2),
                number_format((float)$p['provider_cost'], 2),
                number_format((float)$p['profit_loss'], 2)
            )];
        }

        $lines[] = ['size' => 8, 'bold' => false, 'text' => str_repeat('-', 96)];
        $lines[] = ['size' => 11, 'bold' => true, 'text' => '4. TOP USERS (CUSTOMER VS STAFF)'];
        foreach (array_slice($snapshot['users'], 0, 25) as $u) {
            $lines[] = ['size' => 8, 'bold' => false, 'text' => sprintf(
                '%-24s [%-8s] | Total:%4d | Rev:%10s | Net:%10s',
                substr((string)$u['user_name'], 0, 24),
                strtoupper((string)$u['actor_type']),
                (int)$u['total_count'],
                number_format((float)$u['revenue'], 2),
                number_format((float)$u['profit_loss'], 2)
            )];
        }

        $lines[] = ['size' => 8, 'bold' => false, 'text' => str_repeat('-', 96)];
        $lines[] = ['size' => 11, 'bold' => true, 'text' => '5. TRANSACTION LOG (UP TO 200 ROWS; FULL DATA IN XLSX & JSON)'];
        foreach (array_slice($snapshot['logs'], 0, 200) as $l) {
            $lines[] = ['size' => 7, 'bold' => false, 'text' => sprintf(
                '%s | %-10s | %-18s | %-14s | %-9s | R:%8s | %s',
                substr((string)$l['occurred_at'], 0, 16),
                substr((string)$l['status'], 0, 10),
                substr((string)$l['category'], 0, 18),
                substr((string)$l['provider'], 0, 14),
                substr((string)$l['actor_type'], 0, 9),
                number_format((float)$l['revenue'], 2),
                substr((string)($l['reference'] ?? ''), 0, 22)
            )];
        }

        // Paginate into A4 landscape-friendly width or portrait (use A4 Landscape 842x595 for crisp tables!)
        $pageWidth = 842;
        $pageHeight = 595;
        $topY = 556;
        $bottomY = 38;
        $pages = [];
        $cur = [];
        $y = $topY;

        foreach ($lines as $ln) {
            $step = $ln['size'] >= 13 ? 20 : ($ln['size'] >= 10 ? 16 : ($ln['size'] <= 7 ? 10 : 12));
            if ($y - $step < $bottomY) {
                $pages[] = $cur;
                $cur = [];
                $y = $topY;
            }
            $cur[] = ['y' => $y, 'size' => $ln['size'], 'bold' => $ln['bold'], 'text' => $safe($ln['text'])];
            $y -= $step;
        }
        if (!empty($cur)) {
            $pages[] = $cur;
        }

        // Assemble minimal valid PDF objects
        $objects = [];
        $addObj = function (string $body) use (&$objects): int {
            $id = count($objects) + 1;
            $objects[$id] = $body;
            return $id;
        };

        $catalogId = $addObj(''); // placeholder 1
        $pagesId = $addObj('');   // placeholder 2
        $fontId = $addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>');
        $fontBoldId = $addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>');

        $pageIds = [];
        $totalPages = count($pages);
        foreach ($pages as $idx => $items) {
            $stream = "BT\n";
            foreach ($items as $it) {
                $f = $it['bold'] ? '/F2' : '/F1';
                $stream .= "{$f} {$it['size']} Tf 1 0 0 1 32 {$it['y']} Tm ({$it['text']}) Tj\n";
            }
            $footer = $safe("HAMBAKTECH Confidential - Super Admin Archive | Page " . ($idx + 1) . " of {$totalPages}");
            $stream .= "/F1 7 Tf 1 0 0 1 32 20 Tm ({$footer}) Tj\n";
            $stream .= "ET\n";

            $contentId = $addObj("<< /Length " . strlen($stream) . " >>\nstream\n{$stream}endstream");
            $pageIds[] = $addObj("<< /Type /Page /Parent {$pagesId} 0 R /MediaBox [0 0 {$pageWidth} {$pageHeight}] /Resources << /Font << /F1 {$fontId} 0 R /F2 {$fontBoldId} 0 R >> >> /Contents {$contentId} 0 R >>");
        }

        $kids = implode(' ', array_map(fn($pid) => "{$pid} 0 R", $pageIds));
        $objects[$pagesId] = "<< /Type /Pages /Kids [{$kids}] /Count " . count($pageIds) . " >>";
        $objects[$catalogId] = "<< /Type /Catalog /Pages {$pagesId} 0 R >>";

        $pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
        $offsets = [];
        ksort($objects);
        foreach ($objects as $id => $body) {
            $offsets[$id] = strlen($pdf);
            $pdf .= "{$id} 0 obj\n{$body}\nendobj\n";
        }
        $xrefPos = strlen($pdf);
        $count = count($objects) + 1;
        $pdf .= "xref\n0 {$count}\n0000000000 65535 f \n";
        for ($i = 1; $i <= count($objects); $i++) {
            $pdf .= sprintf("%010d 00000 n \n", $offsets[$i]);
        }
        $pdf .= "trailer\n<< /Size {$count} /Root {$catalogId} 0 R >>\nstartxref\n{$xrefPos}\n%%EOF\n";

        return $pdf;
    }

    /**
     * Real OpenXML Excel (.xlsx) generator using ZipArchive (zero external deps).
     * Applies formula-injection neutralization to all text cells.
     */
    public function buildXlsxBinary(array $snapshot): string
    {
        if (!class_exists(ZipArchive::class)) {
            throw new RuntimeException('PHP ZipArchive extension is required for Excel (.xlsx) export.');
        }

        $tmpFile = tempnam(sys_get_temp_dir(), 'hambak_xlsx_');
        if ($tmpFile === false) {
            throw new RuntimeException('Unable to allocate temporary file for Excel export.');
        }

        $colName = function (int $idx): string {
            $s = '';
            $n = $idx;
            while ($n >= 0) {
                $s = chr(($n % 26) + 65) . $s;
                $n = intdiv($n, 26) - 1;
            }
            return $s;
        };

        $escapeXml = function (string $s): string {
            $clean = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F]/', '', $s) ?? '';
            return htmlspecialchars($clean, ENT_XML1 | ENT_QUOTES, 'UTF-8');
        };

        $sanitizeText = function (mixed $v): string {
            $s = (string)($v ?? '');
            if ($s !== '' && preg_match('/^[=+\-@\t\r]/', $s) === 1) {
                $s = "'" . $s;
            }
            return $s;
        };

        $buildSheetXml = function (array $rows) use ($colName, $escapeXml, $sanitizeText): string {
            $xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                . '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
            foreach ($rows as $rIdx => $row) {
                $rNum = $rIdx + 1;
                $xml .= "<row r=\"{$rNum}\">";
                foreach ($row as $cIdx => $val) {
                    $ref = $colName($cIdx) . $rNum;
                    if (is_int($val) || is_float($val)) {
                        $xml .= "<c r=\"{$ref}\"><v>{$val}</v></c>";
                    } else {
                        $txt = $escapeXml($sanitizeText($val));
                        $xml .= "<c r=\"{$ref}\" t=\"inlineStr\"><is><t>{$txt}</t></is></c>";
                    }
                }
                $xml .= '</row>';
            }
            $xml .= '</sheetData></worksheet>';
            return $xml;
        };

        $gl = $snapshot['gain_loss_windows'];
        $sheet1 = [
            ['HAMBAKTECH Global Service Activity Report', $snapshot['archive_label']],
            ['Period Start', $snapshot['period_start'], 'Period End', $snapshot['period_end'], 'Timezone', $snapshot['timezone']],
            ['Generated At', $snapshot['generated_at']],
            [],
            ['Window', 'Total Txns', 'Completed', 'Pending', 'Failed', 'Revenue (NGN)', 'Provider Cost (NGN)', 'Net Gain/Loss (NGN)', 'Outcome'],
        ];
        foreach ([['Today', $gl['today']], ['This Week', $gl['this_week']], ['This Month', $gl['this_month']], ['Archive Month', $gl['selected_month']]] as [$lbl, $w]) {
            $sheet1[] = [
                $lbl, (int)$w['total_count'], (int)$w['completed_count'], (int)$w['pending_count'], (int)$w['failed_count'],
                (float)$w['revenue'], (float)$w['provider_cost'], (float)$w['net_profit_loss'], strtoupper((string)$w['outcome']),
            ];
        }

        $sheet2 = [['Category', 'Total', 'Completed', 'Pending', 'Failed', 'Revenue (NGN)', 'Provider Cost (NGN)', 'Net Gain/Loss (NGN)']];
        foreach ($snapshot['categories'] as $c) {
            $sheet2[] = [
                (string)$c['category'], (int)$c['total_count'], (int)$c['completed_count'], (int)$c['pending_count'], (int)$c['failed_count'],
                (float)$c['revenue'], (float)$c['provider_cost'], (float)$c['profit_loss'],
            ];
        }

        $sheet3 = [['Provider', 'Total', 'Completed', 'Pending', 'Failed', 'Revenue (NGN)', 'Provider Cost (NGN)', 'Net Gain/Loss (NGN)']];
        foreach ($snapshot['providers'] as $p) {
            $sheet3[] = [
                (string)$p['provider'], (int)$p['total_count'], (int)$p['completed_count'], (int)$p['pending_count'], (int)$p['failed_count'],
                (float)$p['revenue'], (float)$p['provider_cost'], (float)$p['profit_loss'],
            ];
        }

        $sheet4 = [['User ID', 'Name', 'Email', 'Role', 'Actor Type', 'Total', 'Completed', 'Pending', 'Failed', 'Revenue (NGN)', 'Net Gain/Loss (NGN)']];
        foreach ($snapshot['users'] as $u) {
            $sheet4[] = [
                (string)$u['user_id'], (string)$u['user_name'], (string)($u['user_email'] ?? ''), (string)$u['user_role'], (string)$u['actor_type'],
                (int)$u['total_count'], (int)$u['completed_count'], (int)$u['pending_count'], (int)$u['failed_count'],
                (float)$u['revenue'], (float)$u['profit_loss'],
            ];
        }

        $sheet5 = [['Occurred At', 'Date', 'Source Table', 'Category', 'Service Name', 'Provider', 'Reference', 'Status', 'User Name', 'User Role', 'Actor Type', 'Revenue (NGN)', 'Provider Cost (NGN)', 'Profit/Loss (NGN)', 'In P&L']];
        foreach ($snapshot['logs'] as $l) {
            $sheet5[] = [
                (string)$l['occurred_at'], (string)$l['activity_date'], (string)$l['source_table'],
                (string)$l['category'], (string)$l['service_name'], (string)$l['provider'],
                (string)($l['reference'] ?? ''), (string)$l['status'], (string)$l['user_name'],
                (string)$l['user_role'], (string)$l['actor_type'],
                (float)$l['revenue'], (float)$l['provider_cost'], (float)$l['profit_loss'],
                (int)$l['counts_in_pnl'] === 1 ? 'YES' : 'NO',
            ];
        }

        $sheets = [
            ['name' => 'Summary_GainLoss', 'rows' => $sheet1],
            ['name' => 'Categories', 'rows' => $sheet2],
            ['name' => 'Providers', 'rows' => $sheet3],
            ['name' => 'Users', 'rows' => $sheet4],
            ['name' => 'Activity_Logs', 'rows' => $sheet5],
        ];

        $zip = new ZipArchive();
        if ($zip->open($tmpFile, ZipArchive::OVERWRITE | ZipArchive::CREATE) !== true) {
            @unlink($tmpFile);
            throw new RuntimeException('Failed to create XLSX zip archive.');
        }

        $contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            . '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            . '<Default Extension="xml" ContentType="application/xml"/>'
            . '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>';
        $workbookSheets = '';
        $workbookRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';

        foreach ($sheets as $i => $sh) {
            $n = $i + 1;
            $contentTypes .= "<Override PartName=\"/xl/worksheets/sheet{$n}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>";
            $workbookSheets .= "<sheet name=\"{$escapeXml($sh['name'])}\" sheetId=\"{$n}\" r:id=\"rId{$n}\"/>";
            $workbookRels .= "<Relationship Id=\"rId{$n}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{$n}.xml\"/>";
            $zip->addFromString("xl/worksheets/sheet{$n}.xml", $buildSheetXml($sh['rows']));
        }
        $contentTypes .= '</Types>';
        $workbookRels .= '</Relationships>';

        $rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            . '</Relationships>';
        $workbookXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            . "<sheets>{$workbookSheets}</sheets></workbook>";

        $zip->addFromString('[Content_Types].xml', $contentTypes);
        $zip->addFromString('_rels/.rels', $rootRels);
        $zip->addFromString('xl/workbook.xml', $workbookXml);
        $zip->addFromString('xl/_rels/workbook.xml.rels', $workbookRels);
        $zip->close();

        $binary = @file_get_contents($tmpFile);
        @unlink($tmpFile);
        if (!is_string($binary) || strlen($binary) === 0) {
            throw new RuntimeException('Failed reading generated Excel (.xlsx) archive.');
        }
        return $binary;
    }
}
