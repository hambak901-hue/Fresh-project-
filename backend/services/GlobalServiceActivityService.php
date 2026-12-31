<?php
/**
 * @file GlobalServiceActivityService.php
 * Super Admin Global Service Activity, Provider Identification & Monthly Archiving Engine.
 *
 * Additive, backward-compatible design:
 * - Captures every service transaction across all HAMBAK modules (and future modules via record()).
 * - Identifies BOTH the originally assigned provider AND the actual execution provider
 *   using underlying record routing snapshots + provider_logs cross-references.
 * - Explicitly distinguishes EXTERNAL_PROVIDER, HAMBAK_MANUAL, INTERNAL_SERVICE, and FALLBACK_REASSIGNED.
 * - Never overwrites original assigned provider or provider routing history.
 * - Computes honest Gain/Loss (Revenue vs Wholesale/API Cost) for Today, This Week, This Month,
 *   and custom Date Ranges.
 * - Produces verified PDF, Excel (.xlsx), and JSON archives in private non-web storage.
 * - Fails closed on monthly clearing: ONLY clears temporary `global_service_activity_logs` rows
 *   for a completed previous month AFTER archive creation, SHA-256 verification, AND (when required)
 *   successful Super Admin email delivery. Never deletes customer/wallet/payment/accounting tables.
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

    private const PROVIDER_DISPLAY_NAMES = [
        '2sureverify' => '2SureVerify',
        'thegreendome' => 'TheGreenDome',
        'ulamadata' => 'UlamaData',
        'veripine' => 'Veripine',
        'vtpass' => 'VTpass',
        'paystack' => 'Paystack',
        'flutterwave' => 'Flutterwave',
        'dojah' => 'Dojah',
        'randaverify' => 'RandaVerify',
        'neco_portal' => 'NECO Portal',
        'hambak_manual' => 'HAMBAK MANUAL',
        'hambak_printing' => 'HAMBAK MANUAL',
        'pos_counter' => 'HAMBAK MANUAL',
        'hambak_store' => 'INTERNAL SERVICE',
        'internal_service' => 'INTERNAL SERVICE',
        'internal_kyc' => 'INTERNAL SERVICE',
        'internal_referral' => 'INTERNAL SERVICE',
        'wallet_ledger' => 'INTERNAL SERVICE',
    ];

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
     * Real-time single-record sync from an authoritative source table row.
     * Non-blocking: never interrupts customer/admin flows or exposes credentials.
     */
    public static function recordOrderSnapshot(string $table, string $sourceId): bool
    {
        $allowed = [
            'verification_records',
            'modification_requests',
            'enrolment_orders',
            'telecom_orders',
            'printing_orders',
            'kyc_submissions',
            'payment_records',
            'admin_ops_transactions',
            'neco_batch_payments',
            'academy_payments',
        ];
        if (!in_array($table, $allowed, true) || trim($sourceId) === '') {
            return false;
        }
        try {
            $svc = new self();
            $svc->ensureSchema();
            $row = $svc->db->fetchOne("SELECT * FROM `{$table}` WHERE id = :id LIMIT 1", ['id' => $sourceId]);
            if (!$row) {
                return false;
            }
            $providerNames = $svc->loadProviderNameMap();
            $users = [];
            $uid = trim((string)($row['user_id'] ?? $row['attendant_user_id'] ?? ''));
            if ($uid !== '') {
                $uRow = $svc->db->fetchOne('SELECT id, full_name, email, role FROM users WHERE id = :id LIMIT 1', ['id' => $uid]);
                if ($uRow) {
                    $users[$uid] = [
                        'name' => trim((string)($uRow['full_name'] ?? '')) ?: (string)($uRow['email'] ?? $uid),
                        'email' => (string)($uRow['email'] ?? ''),
                        'role' => strtolower(trim((string)($uRow['role'] ?? 'customer'))) ?: 'customer',
                    ];
                }
            }
            $refs = array_filter([
                trim((string)($row['reference'] ?? '')),
                trim((string)($row['provider_reference'] ?? '')),
                trim((string)($row['provider_ref'] ?? '')),
                trim((string)($row['request_number'] ?? '')),
                trim((string)($row['order_number'] ?? '')),
                trim((string)($row['payment_reference'] ?? '')),
            ]);
            $logIndex = !empty($refs) ? $svc->loadProviderLogIndexForRefs($refs) : [];
            $ev = $svc->buildEventFromSourceRow($table, $row, $users, $providerNames, $logIndex, []);
            if ($ev === null) {
                return false;
            }
            $saved = $svc->upsertLog($ev, []);
            if ($saved && !in_array($table, ['kyc_submissions', 'payment_records'], true)) {
                $cleanRefs = array_values(array_unique(array_filter([
                    trim((string)($ev['reference'] ?? '')),
                    trim((string)($ev['provider_reference'] ?? '')),
                ])));
                foreach ($cleanRefs as $cr) {
                    $svc->db->execute(
                        'DELETE FROM global_service_activity_logs
                         WHERE source_table IN ("activity_footprints", "provider_logs", "provider_routing_decisions")
                           AND (reference = :ref1 OR provider_reference = :ref2)',
                        ['ref1' => $cr, 'ref2' => $cr]
                    );
                }
            }
            return $saved;
        } catch (Throwable $e) {
            error_log("[GlobalServiceActivityService::recordOrderSnapshot] {$table}: " . $e->getMessage());
            return false;
        }
    }

    /**
     * Real-time non-blocking ingestion of customer/staff service & wallet actions from FootprintService.
     * Skips creating a duplicate row when an authoritative order/payment row already covers the same reference.
     */
    public static function recordFromFootprint(array $fp): bool
    {
        try {
            $cat = strtolower(trim((string)($fp['category'] ?? 'service')));
            $prov = strtolower(trim((string)($fp['provider'] ?? '')));
            $stype = trim((string)($fp['service_type'] ?? ''));
            $ref = trim((string)($fp['reference'] ?? ''));
            // Only mirror customer/staff service, wallet, or provider-tagged actions
            if (!in_array($cat, ['service', 'wallet'], true) && $prov === '' && $stype === '') {
                return false;
            }
            $svc = new self();
            $svc->ensureSchema();
            if ($ref !== '') {
                $existing = $svc->db->fetchOne(
                    'SELECT id FROM global_service_activity_logs
                     WHERE reference = :ref AND source_table <> "activity_footprints"
                     LIMIT 1',
                    ['ref' => $ref]
                );
                if ($existing) {
                    return false;
                }
            }
            $providerNames = $svc->loadProviderNameMap();
            $ev = $svc->buildEventFromFootprint($fp, [], $providerNames);
            if ($ev === null) {
                return false;
            }
            return $svc->upsertLog($ev, []);
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityService::recordFromFootprint] ' . $e->getMessage());
            return false;
        }
    }

    /**
     * Record an authorised provider reassignment WITHOUT overwriting the original assigned provider.
     */
    public static function recordProviderReassignment(
        string $sourceTable,
        string $sourceId,
        string $newProvider,
        string $reason = 'Authorised routing reassignment',
        ?string $actor = null
    ): bool {
        try {
            $svc = new self();
            $svc->ensureSchema();
            $db = Database::getInstance();
            $row = $db->fetchOne(
                'SELECT id, assigned_provider, execution_provider, provider_history_json
                 FROM global_service_activity_logs
                 WHERE source_table = :st AND source_id = :sid
                 LIMIT 1',
                ['st' => $sourceTable, 'sid' => $sourceId]
            );
            if (!$row) {
                return false;
            }
            $newNorm = strtolower(trim($newProvider));
            $origAssigned = (string)($row['assigned_provider'] ?: $row['execution_provider'] ?: 'internal_service');
            $history = json_decode((string)($row['provider_history_json'] ?? '[]'), true);
            if (!is_array($history)) {
                $history = [];
            }
            $history[] = [
                'event' => 'reassigned',
                'from_provider' => (string)($row['execution_provider'] ?: $origAssigned),
                'to_provider' => $newNorm,
                'provider_name' => $svc->resolveProviderDisplayName($newNorm, 'EXTERNAL_PROVIDER'),
                'reason' => substr(trim($reason), 0, 240),
                'actor' => $actor,
                'timestamp' => (new DateTimeImmutable('now', new DateTimeZone(self::TZ)))->format('Y-m-d H:i:s T'),
            ];
            $wasReassigned = (strtolower($origAssigned) !== $newNorm) ? 1 : 0;
            $execName = $svc->resolveProviderDisplayName($newNorm, $svc->inferExecutionMethod($newNorm, null));
            $execMethod = $wasReassigned ? 'FALLBACK_REASSIGNED' : $svc->inferExecutionMethod($newNorm, null);

            $db->execute(
                'UPDATE global_service_activity_logs
                 SET provider = :p,
                     execution_provider = :ep,
                     provider_name = :pn,
                     execution_method = :em,
                     was_reassigned = :wr,
                     provider_history_json = :ph,
                     synced_at = NOW()
                 WHERE id = :id',
                [
                    'p' => substr($newNorm, 0, 80),
                    'ep' => substr($newNorm, 0, 80),
                    'pn' => substr($execName, 0, 120),
                    'em' => $execMethod,
                    'wr' => $wasReassigned,
                    'ph' => json_encode($history),
                    'id' => $row['id'],
                ]
            );
            return true;
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityService::recordProviderReassignment] ' . $e->getMessage());
            return false;
        }
    }

    /**
     * Idempotently create reporting tables AND add additive provider-tracking columns
     * to existing installations without losing any existing rows.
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
                provider VARCHAR(80) NOT NULL DEFAULT 'internal_service',
                assigned_provider VARCHAR(80) NOT NULL DEFAULT 'internal_service',
                execution_provider VARCHAR(80) NOT NULL DEFAULT 'internal_service',
                provider_name VARCHAR(120) NOT NULL DEFAULT 'INTERNAL SERVICE',
                execution_method VARCHAR(32) NOT NULL DEFAULT 'INTERNAL_SERVICE',
                provider_service_code VARCHAR(191) NULL,
                provider_reference VARCHAR(191) NULL,
                provider_transaction_id VARCHAR(191) NULL,
                was_reassigned TINYINT(1) NOT NULL DEFAULT 0,
                provider_history_json LONGTEXT NULL,
                reference VARCHAR(191) NULL,
                status VARCHAR(32) NOT NULL DEFAULT 'pending',
                customer_price DECIMAL(16,2) NOT NULL DEFAULT 0.00,
                wholesale_cost DECIMAL(16,2) NOT NULL DEFAULT 0.00,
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

        // Additive safe column migration for pre-existing tables
        $existingCols = $this->getTableColumns('global_service_activity_logs');
        $additive = [
            'assigned_provider' => "VARCHAR(80) NOT NULL DEFAULT 'internal_service'",
            'execution_provider' => "VARCHAR(80) NOT NULL DEFAULT 'internal_service'",
            'provider_name' => "VARCHAR(120) NOT NULL DEFAULT 'INTERNAL SERVICE'",
            'execution_method' => "VARCHAR(32) NOT NULL DEFAULT 'INTERNAL_SERVICE'",
            'provider_service_code' => 'VARCHAR(191) NULL',
            'provider_reference' => 'VARCHAR(191) NULL',
            'provider_transaction_id' => 'VARCHAR(191) NULL',
            'was_reassigned' => 'TINYINT(1) NOT NULL DEFAULT 0',
            'provider_history_json' => 'LONGTEXT NULL',
            'customer_price' => 'DECIMAL(16,2) NOT NULL DEFAULT 0.00',
            'wholesale_cost' => 'DECIMAL(16,2) NOT NULL DEFAULT 0.00',
        ];
        foreach ($additive as $col => $def) {
            if (!isset($existingCols[strtolower($col)])) {
                try {
                    $this->db->execute("ALTER TABLE global_service_activity_logs ADD COLUMN `{$col}` {$def}");
                } catch (Throwable $e) {
                    error_log("[GlobalServiceActivityService::alter] {$col}: " . $e->getMessage());
                }
            }
        }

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

    public function getSettings(): array
    {
        $defaults = [
            'auto_archive_enabled' => true,
            'extra_recipient_email' => '',
            'cron_secret_token' => '',
            'last_cron_run_at' => null,
            'last_cron_status' => 'not_run_yet',
            'last_cron_message' => 'Awaiting first scheduled execution on cPanel Cron Jobs.',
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

    public function saveCronTelemetry(string $status, string $message): void
    {
        $cfg = $this->getSettings();
        $cfg['last_cron_run_at'] = $this->now()->format('Y-m-d H:i:s T');
        $cfg['last_cron_status'] = $status;
        $cfg['last_cron_message'] = substr($message, 0, 500);
        try {
            $this->db->execute(
                'INSERT INTO system_settings (setting_key, setting_value, updated_at)
                 VALUES (:k, :v, NOW())
                 ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = NOW()',
                ['k' => self::SETTINGS_KEY, 'v' => json_encode($cfg)]
            );
        } catch (Throwable) {
        }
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

        $updated = array_merge($current, [
            'auto_archive_enabled' => isset($input['auto_archive_enabled'])
                ? (bool)$input['auto_archive_enabled']
                : (bool)$current['auto_archive_enabled'],
            'extra_recipient_email' => $extra,
            'cron_secret_token' => $cronToken,
            'updated_by' => $actorId,
            'updated_at' => $this->now()->format('Y-m-d H:i:s'),
        ]);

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

    private function loadProviderNameMap(): array
    {
        $map = self::PROVIDER_DISPLAY_NAMES;
        if (!$this->tableExists('providers')) {
            return $map;
        }
        try {
            $rows = $this->db->fetchAll('SELECT * FROM providers');
            foreach ($rows as $r) {
                $id = strtolower(trim((string)($r['id'] ?? $r['slug'] ?? '')));
                $nm = trim((string)($r['name'] ?? $r['display_name'] ?? $r['provider_name'] ?? ''));
                if ($id !== '' && $nm !== '') {
                    $map[$id] = $nm;
                }
            }
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityService::loadProviderNameMap] ' . $e->getMessage());
        }
        return $map;
    }

    private function normalizeProviderRef(string $ref): string
    {
        $r = trim($ref);
        if ($r === '') {
            return '';
        }
        // Strip fallback attempt suffixes (_FB1, _FB2, etc.) so fallback provider_logs link back to the order
        return (string)preg_replace('/_FB\d+$/i', '', $r);
    }

    private function isUtilityProviderLogEndpoint(string $endpoint): bool
    {
        $ep = strtolower(trim($endpoint));
        if ($ep === '') {
            return true;
        }
        $patterns = [
            '/balance', '/api/user', '/user/', 'data_plans', '/get-recharge-pins', '/get-cable',
            '/get-bill', '/get-exam', '/get-disco', '/get-networks', '/get-data-card', '/get-pin-networks',
            '/get-data-pins', '/get-datapin-plans', '/get-data-card-plans', '/cable-validation',
            '/bill-validation', '/api/transaction/', '/service-variations', '/services/', 'services.php',
            '/dedicated_account/available_providers', '/ping', '/health', 'ipe-webhook.php',
            'val-webhook.php', 'webhook.php', 'validation/check.php', 'validation_status.php',
            'ipe_status.php', 'nin_modification_status.php', 'personalization_check.php',
            'bvn_modification_banks.php', 'bvn_enrollment_banks.php', 'api_docs.php',
            '/status', '/requery', '/query', '/merchant-verify', 'check_status',
            '/banks', '/bank', '/verify_account', '/resolve',
        ];
        foreach ($patterns as $p) {
            if (str_contains($ep, $p)) {
                return true;
            }
        }
        return false;
    }

    private function buildProviderLogSqlExclusion(): string
    {
        $excluded = [
            '%/validation/check.php%',
            '%/val-webhook.php%',
            '%/webhook.php%',
            '%/personalization_check.php%',
            '%/ipe-webhook.php%',
            '%/validation_status.php%',
            '%/ipe_status.php%',
            '%/nin_modification_status.php%',
            '%bvn_modification_banks.php%',
            '%bvn_enrollment_banks.php%',
            '%api_docs.php%',
            '%/balance%',
            '%/api/user%',
            '%/user/%',
            '%/api/transaction/%',
            '%data_plans%',
            '%/get-recharge-pins%',
            '%/get-networks%',
            '%/get-data-card%',
            '%/get-pin-networks%',
            '%/get-data-pins%',
            '%/get-datapin-plans%',
            '%/get-data-card-plans%',
            '%/get-cable%',
            '%/get-bill%',
            '%/get-exam%',
            '%/get-disco%',
            '%/cable-validation%',
            '%/bill-validation%',
            '%/service-variations%',
            '%/dedicated_account/available_providers%',
            '%/banks%',
            '%/verify_account%',
            '%/resolve%',
            '%/merchant-verify%',
            '%check_status%',
            '%/ping%',
            '%/health%',
        ];
        $clauses = [];
        foreach ($excluded as $like) {
            $clauses[] = "LOWER(COALESCE(endpoint, '')) NOT LIKE '{$like}'";
        }
        $clauses[] = "LOWER(COALESCE(endpoint, '')) <> '/bank'";
        return implode(' AND ', $clauses);
    }

    private function sanitizeProviderLogEndpoint(string $endpoint): string
    {
        $ep = trim($endpoint);
        if ($ep === '') {
            return '';
        }
        $epShort = (string)preg_replace('#^https?://[^/]+#i', '', $ep);
        $path = parse_url($epShort, PHP_URL_PATH);
        if (is_string($path) && trim($path) !== '') {
            return trim($path);
        }
        $qPos = strpos($epShort, '?');
        if ($qPos !== false) {
            $epShort = substr($epShort, 0, $qPos);
        }
        return trim($epShort) !== '' ? trim($epShort) : '/';
    }

    private function appendLogRowToIndex(array &$index, array $r): void
    {
        $rawRef = trim((string)($r['reference'] ?? ''));
        $pid = strtolower(trim((string)($r['provider_id'] ?? '')));
        if ($rawRef === '' || $pid === '') {
            return;
        }
        $rawEndpoint = (string)($r['endpoint'] ?? '');
        $isUtil = $this->isUtilityProviderLogEndpoint($rawEndpoint);
        $keys = array_unique(array_filter([$rawRef, $this->normalizeProviderRef($rawRef)]));
        foreach ($keys as $ref) {
            if (!isset($index[$ref])) {
                $index[$ref] = [
                    'first_provider' => $pid,
                    'last_provider' => $pid,
                    'last_endpoint' => $rawEndpoint,
                    'providers_seen' => [$pid],
                    'last_status_code' => (int)($r['status_code'] ?? 0),
                    'first_at' => (string)($r['created_at'] ?? ''),
                    'last_at' => (string)($r['created_at'] ?? ''),
                    'call_count' => 1,
                ];
            } else {
                $index[$ref]['last_provider'] = $pid;
                if ($rawEndpoint !== '' && (!$isUtil || empty($index[$ref]['last_endpoint']) || $this->isUtilityProviderLogEndpoint((string)$index[$ref]['last_endpoint']))) {
                    $index[$ref]['last_endpoint'] = $rawEndpoint;
                }
                if (!in_array($pid, $index[$ref]['providers_seen'], true)) {
                    $index[$ref]['providers_seen'][] = $pid;
                }
                $index[$ref]['last_status_code'] = (int)($r['status_code'] ?? 0);
                $index[$ref]['last_at'] = (string)($r['created_at'] ?? '');
                $index[$ref]['call_count']++;
            }
        }
    }

    private function loadProviderLogIndexForRefs(array $refs): array
    {
        $index = [];
        if (!$this->tableExists('provider_logs') || empty($refs)) {
            return $index;
        }
        $clean = array_values(array_unique(array_filter(array_map(fn($x) => trim((string)$x), $refs))));
        if (empty($clean)) {
            return $index;
        }
        try {
            $placeholders = [];
            $params = [];
            foreach ($clean as $i => $rf) {
                $k = 'r' . $i;
                $placeholders[] = ':' . $k;
                $params[$k] = $rf;
            }
            $rows = $this->db->fetchAll(
                'SELECT provider_id, endpoint, reference, status_code, created_at
                 FROM provider_logs
                 WHERE reference IN (' . implode(', ', $placeholders) . ')
                 ORDER BY created_at ASC',
                $params
            );
            foreach ($rows as $r) {
                $this->appendLogRowToIndex($index, $r);
            }
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityService::loadProviderLogIndexForRefs] ' . $e->getMessage());
        }
        return $index;
    }

    private function loadProviderLogIndex(): array
    {
        $index = [];
        if (!$this->tableExists('provider_logs')) {
            return $index;
        }
        try {
            $sqlExcl = $this->buildProviderLogSqlExclusion();
            // Pull lightweight routing summary per reference (excluding high-volume polling/utility rows)
            $rows = $this->db->fetchAll(
                "SELECT provider_id, endpoint, reference, status_code, created_at
                 FROM provider_logs
                 WHERE reference IS NOT NULL AND reference <> \"\" AND {$sqlExcl}
                 ORDER BY created_at ASC"
            );
            foreach ($rows as $r) {
                $this->appendLogRowToIndex($index, $r);
            }
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityService::loadProviderLogIndex] ' . $e->getMessage());
        }
        return $index;
    }

    public function inferExecutionMethod(string $providerKey, ?string $fulfilmentMode = null): string
    {
        $p = strtolower(trim($providerKey));
        $fm = strtolower(trim((string)$fulfilmentMode));
        if ($fm === 'manual' || in_array($p, ['hambak_manual', 'hambak_printing', 'pos_counter', 'manual'], true)) {
            return 'HAMBAK_MANUAL';
        }
        if (in_array($p, ['internal_service', 'internal_kyc', 'internal_referral', 'wallet_ledger', 'hambak_store', 'internal', ''], true)) {
            return 'INTERNAL_SERVICE';
        }
        return 'EXTERNAL_PROVIDER';
    }

    public function resolveProviderDisplayName(string $providerKey, string $method, ?array $nameMap = null): string
    {
        $p = strtolower(trim($providerKey));
        $map = $nameMap ?? self::PROVIDER_DISPLAY_NAMES;
        if ($p !== '' && isset($map[$p])) {
            return $map[$p];
        }
        if ($method === 'HAMBAK_MANUAL') {
            return 'HAMBAK MANUAL';
        }
        if ($method === 'INTERNAL_SERVICE') {
            return 'INTERNAL SERVICE';
        }
        return ucwords(str_replace(['_', '-'], ' ', $p));
    }

    private function extractRoutingInfo(?string $routingSnapshotRaw): array
    {
        if (empty($routingSnapshotRaw)) {
            return [];
        }
        $dec = json_decode($routingSnapshotRaw, true);
        if (!is_array($dec)) {
            return [];
        }
        return [
            'assigned_provider' => strtolower(trim((string)($dec['assigned_provider'] ?? $dec['provider_id'] ?? $dec['provider'] ?? $dec['primary_provider'] ?? ''))),
            'execution_provider' => strtolower(trim((string)($dec['execution_provider'] ?? $dec['executed_by'] ?? ''))),
            'endpoint' => trim((string)($dec['endpoint'] ?? $dec['service_code'] ?? '')),
            'fulfilment_mode' => strtolower(trim((string)($dec['fulfilment_mode'] ?? $dec['mode'] ?? ''))),
            'fallback_history' => is_array($dec['fallback_history'] ?? null) ? $dec['fallback_history'] : [],
        ];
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

        $assignedProvider = strtolower(trim((string)($ev['assigned_provider'] ?? $ev['provider'] ?? 'internal_service'))) ?: 'internal_service';
        $executionProvider = strtolower(trim((string)($ev['execution_provider'] ?? $ev['provider'] ?? $assignedProvider))) ?: $assignedProvider;
        $wasReassigned = ($assignedProvider !== $executionProvider) ? 1 : (!empty($ev['was_reassigned']) ? 1 : 0);

        $baseMethod = trim((string)($ev['execution_method'] ?? ''));
        if ($baseMethod === '') {
            $baseMethod = $this->inferExecutionMethod($executionProvider, $ev['fulfilment_mode'] ?? null);
        }
        $executionMethod = ($wasReassigned === 1 && $baseMethod === 'EXTERNAL_PROVIDER') ? 'FALLBACK_REASSIGNED' : $baseMethod;

        $providerName = trim((string)($ev['provider_name'] ?? ''));
        if ($providerName === '') {
            $providerName = $this->resolveProviderDisplayName($executionProvider, $baseMethod);
        }

        $customerPrice = round((float)($ev['customer_price'] ?? $ev['revenue'] ?? 0), 2);
        $wholesaleCost = round((float)($ev['wholesale_cost'] ?? $ev['provider_cost'] ?? 0), 2);
        $countsInPnl = !empty($ev['counts_in_pnl']) ? 1 : 0;

        // Honest realized P&L: completed billable services realize revenue/profit-loss;
        // pending/failed display customer_price & wholesale_cost on detail view without inflating P&L.
        $realizedRevenue = ($countsInPnl === 1 && $status === 'completed') ? $customerPrice : 0.00;
        $realizedCost = ($countsInPnl === 1 && $status === 'completed') ? $wholesaleCost : 0.00;
        $profitLoss = round($realizedRevenue - $realizedCost, 2);

        $id = 'gsa_' . substr(hash('sha256', $sourceTable . '|' . $sourceId), 0, 32);
        $history = is_array($ev['provider_history'] ?? null) ? $ev['provider_history'] : [];
        if (empty($history)) {
            $history[] = [
                'event' => 'assigned',
                'provider' => $assignedProvider,
                'provider_name' => $this->resolveProviderDisplayName($assignedProvider, $this->inferExecutionMethod($assignedProvider, $ev['fulfilment_mode'] ?? null)),
                'method' => $this->inferExecutionMethod($assignedProvider, $ev['fulfilment_mode'] ?? null),
                'timestamp' => $occurredAt . ' WAT',
            ];
            if ($executionProvider !== $assignedProvider) {
                $history[] = [
                    'event' => 'executed_by_fallback',
                    'from_provider' => $assignedProvider,
                    'to_provider' => $executionProvider,
                    'provider_name' => $providerName,
                    'method' => $executionMethod,
                    'timestamp' => $occurredAt . ' WAT',
                ];
            }
        }

        $metaJson = null;
        if (!empty($ev['metadata'])) {
            $metaJson = is_string($ev['metadata']) ? $ev['metadata'] : json_encode($ev['metadata']);
        }

        // CRITICAL: On duplicate key update, preserve original assigned_provider and only upgrade
        // provider_history_json when new routing events are discovered (never overwrite original assignment!).
        $this->db->execute(
            'INSERT INTO global_service_activity_logs (
                id, source_table, source_id, activity_month, activity_date, occurred_at,
                user_id, user_name, user_email, user_role, actor_type,
                category, service_name, provider, assigned_provider, execution_provider,
                provider_name, execution_method, provider_service_code,
                provider_reference, provider_transaction_id, was_reassigned, provider_history_json,
                reference, status, customer_price, wholesale_cost,
                revenue, provider_cost, profit_loss, counts_in_pnl, metadata_json, synced_at
            ) VALUES (
                :id, :st, :sid, :am, :ad, :occ,
                :uid, :uname, :uemail, :urole, :atype,
                :cat, :sname, :prov, :aprov, :eprov,
                :pname, :emeth, :psvc,
                :pref, :ptxn, :wrea, :phist,
                :ref, :status, :cprice, :wcost,
                :rev, :cost, :pl, :pnl, :meta, NOW()
            )
            ON DUPLICATE KEY UPDATE
                status = VALUES(status),
                user_name = VALUES(user_name),
                user_email = VALUES(user_email),
                user_role = VALUES(user_role),
                actor_type = VALUES(actor_type),
                provider = VALUES(provider),
                execution_provider = VALUES(execution_provider),
                provider_name = VALUES(provider_name),
                execution_method = VALUES(execution_method),
                provider_service_code = COALESCE(NULLIF(VALUES(provider_service_code), ""), provider_service_code),
                provider_reference = COALESCE(NULLIF(VALUES(provider_reference), ""), provider_reference),
                provider_transaction_id = COALESCE(NULLIF(VALUES(provider_transaction_id), ""), provider_transaction_id),
                assigned_provider = IF(assigned_provider = "" OR assigned_provider = "internal_service", VALUES(assigned_provider), assigned_provider),
                was_reassigned = IF(assigned_provider <> VALUES(execution_provider) AND assigned_provider <> "" AND assigned_provider <> "internal_service", 1, VALUES(was_reassigned)),
                provider_history_json = IF(provider_history_json IS NULL OR provider_history_json = "" OR JSON_LENGTH(provider_history_json) < JSON_LENGTH(VALUES(provider_history_json)), VALUES(provider_history_json), provider_history_json),
                reference = VALUES(reference),
                customer_price = VALUES(customer_price),
                wholesale_cost = VALUES(wholesale_cost),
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
                'prov' => substr($executionProvider, 0, 80),
                'aprov' => substr($assignedProvider, 0, 80),
                'eprov' => substr($executionProvider, 0, 80),
                'pname' => substr($providerName, 0, 120),
                'emeth' => substr($executionMethod, 0, 32),
                'psvc' => !empty($ev['provider_service_code']) ? substr((string)$ev['provider_service_code'], 0, 191) : null,
                'pref' => !empty($ev['provider_reference']) ? substr((string)$ev['provider_reference'], 0, 191) : null,
                'ptxn' => !empty($ev['provider_transaction_id']) ? substr((string)$ev['provider_transaction_id'], 0, 191) : null,
                'wrea' => $wasReassigned,
                'phist' => json_encode($history),
                'ref' => !empty($ev['reference']) ? substr((string)$ev['reference'], 0, 191) : null,
                'status' => $status,
                'cprice' => $customerPrice,
                'wcost' => $wholesaleCost,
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
     * Resolve provider assignment, execution provider, endpoint, and routing history
     * using BOTH the underlying record AND actual `provider_logs` entries.
     */
    private function resolveRecordProvider(
        string $recordProvider,
        ?string $fulfilmentMode,
        ?string $routingSnapshotRaw,
        ?string $recordEndpoint,
        array $candidateRefs,
        array $logIndex,
        array $providerNameMap,
        string $fallbackProvider = 'internal_service'
    ): array {
        $snap = $this->extractRoutingInfo($routingSnapshotRaw);
        $assigned = $snap['assigned_provider'] ?? '';
        $recProv = strtolower(trim($recordProvider));
        $endpoint = trim((string)($recordEndpoint ?? $snap['endpoint'] ?? ''));
        $matchedLog = null;

        foreach ($candidateRefs as $cref) {
            $cr = trim((string)$cref);
            if ($cr === '') {
                continue;
            }
            if (isset($logIndex[$cr])) {
                $matchedLog = $logIndex[$cr];
                break;
            }
            $baseCr = $this->normalizeProviderRef($cr);
            if ($baseCr !== '' && isset($logIndex[$baseCr])) {
                $matchedLog = $logIndex[$baseCr];
                break;
            }
        }

        $logLastProv = $matchedLog !== null ? strtolower(trim((string)($matchedLog['last_provider'] ?? ''))) : '';
        $isGenericRecordProv = ($recProv === '' || $recProv === 'internal_service' || $recProv === 'hambak_manual');
        $effectiveRecProv = ($recProv !== '') ? $recProv : ($logLastProv !== '' ? $logLastProv : $fallbackProvider);
        if ($isGenericRecordProv && $logLastProv !== '' && !in_array($logLastProv, ['internal_service', 'hambak_manual'], true)) {
            $effectiveRecProv = $logLastProv;
        }

        if ($assigned === '') {
            $assigned = ($matchedLog !== null && !empty($matchedLog['first_provider']))
                ? (string)$matchedLog['first_provider']
                : $effectiveRecProv;
        }
        $executed = $effectiveRecProv !== '' ? $effectiveRecProv : ($snap['execution_provider'] ?? $assigned);

        $history = [];
        $mode = $fulfilmentMode ?: ($snap['fulfilment_mode'] ?? null);
        $history[] = [
            'event' => 'assigned',
            'provider' => $assigned,
            'provider_name' => $this->resolveProviderDisplayName($assigned, $this->inferExecutionMethod($assigned, $mode), $providerNameMap),
            'method' => $this->inferExecutionMethod($assigned, $mode),
            'source' => !empty($snap['assigned_provider']) ? 'routing_snapshot' : 'transaction_record',
        ];

        if ($matchedLog !== null) {
            if ($endpoint === '' && !empty($matchedLog['last_endpoint'])) {
                $endpoint = (string)$matchedLog['last_endpoint'];
            }
            if (count($matchedLog['providers_seen']) > 1) {
                $executed = (string)$matchedLog['last_provider'];
                foreach ($matchedLog['providers_seen'] as $idx => $ps) {
                    if ($idx === 0 && $ps === $assigned) {
                        continue;
                    }
                    $history[] = [
                        'event' => 'provider_log_attempt',
                        'provider' => $ps,
                        'provider_name' => $this->resolveProviderDisplayName($ps, 'EXTERNAL_PROVIDER', $providerNameMap),
                        'endpoint' => $matchedLog['last_endpoint'] ?? null,
                        'timestamp' => $matchedLog['last_at'] ?? null,
                    ];
                }
            } else {
                $logProv = (string)$matchedLog['last_provider'];
                if ($logProv !== '' && $isGenericRecordProv) {
                    $executed = $logProv;
                }
                $history[] = [
                    'event' => 'api_executed',
                    'provider' => $logProv,
                    'provider_name' => $this->resolveProviderDisplayName($logProv, 'EXTERNAL_PROVIDER', $providerNameMap),
                    'endpoint' => $matchedLog['last_endpoint'] ?? null,
                    'http_status' => $matchedLog['last_status_code'] ?? null,
                    'call_count' => $matchedLog['call_count'] ?? 1,
                    'timestamp' => $matchedLog['last_at'] ?? null,
                ];
            }
        }

        if ($assigned !== $executed) {
            $history[] = [
                'event' => 'reassigned',
                'from_provider' => $assigned,
                'to_provider' => $executed,
                'provider_name' => $this->resolveProviderDisplayName($executed, $this->inferExecutionMethod($executed, $mode), $providerNameMap),
                'source' => $matchedLog ? 'provider_logs' : 'transaction_record',
            ];
        }

        $baseMethod = $this->inferExecutionMethod($executed, $mode);
        $wasReassigned = ($assigned !== $executed) ? 1 : 0;
        $method = ($wasReassigned === 1 && $baseMethod === 'EXTERNAL_PROVIDER') ? 'FALLBACK_REASSIGNED' : $baseMethod;

        return [
            'assigned_provider' => $assigned,
            'execution_provider' => $executed,
            'provider_name' => $this->resolveProviderDisplayName($executed, $baseMethod, $providerNameMap),
            'execution_method' => $method,
            'provider_service_code' => $endpoint !== '' ? $endpoint : null,
            'was_reassigned' => $wasReassigned,
            'provider_history' => $history,
        ];
    }

    private function buildEventFromSourceRow(
        string $table,
        array $r,
        array $users,
        array $providerNames,
        array $logIndex,
        array $dedupContext = []
    ): ?array {
        $resolveUser = function (?string $uid) use ($users): array {
            $id = trim((string)$uid);
            if ($id !== '' && isset($users[$id])) {
                return ['id' => $id, 'name' => $users[$id]['name'], 'email' => $users[$id]['email'], 'role' => $users[$id]['role']];
            }
            if ($id !== '') {
                return ['id' => $id, 'name' => $id, 'email' => null, 'role' => 'customer'];
            }
            return ['id' => null, 'name' => 'System / Guest', 'email' => null, 'role' => 'customer'];
        };

        switch ($table) {
            case 'verification_records':
                $u = $resolveUser($r['user_id'] ?? null);
                $sKey = (string)($r['service_key'] ?? $r['type'] ?? 'verification');
                $cat = str_starts_with(strtolower($sKey), 'bvn') ? 'BVN Services' : 'NIN Services';
                $prov = $this->resolveRecordProvider(
                    (string)($r['provider'] ?? ''),
                    $r['fulfilment_mode'] ?? null,
                    $r['routing_snapshot'] ?? null,
                    $sKey,
                    [$r['provider_reference'] ?? '', $r['reference'] ?? '', $r['provider_tracking_id'] ?? ''],
                    $logIndex,
                    $providerNames,
                    'internal_service'
                );
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => $cat,
                    'service_name' => $sKey,
                    'reference' => (string)($r['reference'] ?? $r['id']),
                    'provider_reference' => (string)($r['provider_reference'] ?? ''),
                    'provider_transaction_id' => (string)($r['provider_transaction_id'] ?? $r['provider_tracking_id'] ?? ''),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => (float)($r['cost'] ?? 0),
                    'wholesale_cost' => (float)($r['provider_cost'] ?? 0),
                    'counts_in_pnl' => 1,
                    'metadata' => [
                        'type' => $r['type'] ?? null,
                        'slip_type' => $r['slip_type'] ?? null,
                        'result_source' => $r['result_source'] ?? null,
                        'fulfilment_mode' => $r['fulfilment_mode'] ?? null,
                    ],
                ] + $prov;

            case 'modification_requests':
                $u = $resolveUser($r['user_id'] ?? null);
                $idType = strtoupper(trim((string)($r['identity_type'] ?? 'NIN')));
                $prov = $this->resolveRecordProvider(
                    (string)($r['provider_id'] ?? ''),
                    $r['fulfilment_mode'] ?? null,
                    $r['routing_snapshot'] ?? null,
                    (string)($r['endpoint'] ?? $r['service_key'] ?? ''),
                    [$r['provider_reference'] ?? '', $r['request_number'] ?? '', $r['payment_reference'] ?? '', $r['provider_tracking_id'] ?? ''],
                    $logIndex,
                    $providerNames,
                    'hambak_manual'
                );
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => $idType === 'BVN' ? 'BVN Services' : ($idType === 'ADDITIONAL' ? 'Additional Services' : 'NIN Services'),
                    'service_name' => (string)($r['service_name'] ?? $r['service_key'] ?? 'Modification / Clearance'),
                    'reference' => (string)($r['request_number'] ?? $r['payment_reference'] ?? $r['id']),
                    'provider_reference' => (string)($r['provider_reference'] ?? ''),
                    'provider_transaction_id' => (string)($r['provider_transaction_id'] ?? $r['provider_tracking_id'] ?? ''),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => (float)($r['customer_price'] ?? 0),
                    'wholesale_cost' => (float)($r['provider_cost'] ?? 0),
                    'counts_in_pnl' => 1,
                    'metadata' => [
                        'service_key' => $r['service_key'] ?? null,
                        'endpoint' => $r['endpoint'] ?? null,
                        'fulfilment_mode' => $r['fulfilment_mode'] ?? null,
                        'assigned_staff_name' => $r['assigned_staff_name'] ?? null,
                    ],
                ] + $prov;

            case 'enrolment_orders':
                $u = $resolveUser($r['user_id'] ?? null);
                $prov = $this->resolveRecordProvider(
                    (string)($r['provider_id'] ?? ''),
                    $r['fulfilment_mode'] ?? null,
                    $r['routing_snapshot'] ?? null,
                    (string)($r['endpoint'] ?? $r['service_key'] ?? ''),
                    [$r['provider_reference'] ?? '', $r['order_number'] ?? '', $r['payment_reference'] ?? '', $r['provider_tracking_id'] ?? ''],
                    $logIndex,
                    $providerNames,
                    'hambak_manual'
                );
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'Enrolment Services',
                    'service_name' => (string)($r['service_name'] ?? $r['service_key'] ?? 'Enrolment'),
                    'reference' => (string)($r['order_number'] ?? $r['id']),
                    'provider_reference' => (string)($r['provider_reference'] ?? ''),
                    'provider_transaction_id' => (string)($r['provider_transaction_id'] ?? $r['provider_tracking_id'] ?? ''),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => (float)($r['customer_price'] ?? 0),
                    'wholesale_cost' => (float)($r['provider_cost'] ?? 0),
                    'counts_in_pnl' => 1,
                ] + $prov;

            case 'telecom_orders':
                $u = $resolveUser($r['user_id'] ?? null);
                $sType = trim((string)($r['service_type'] ?? 'VTU'));
                $net = trim((string)($r['network'] ?? ''));
                $plan = trim((string)($r['plan'] ?? ''));
                $metaDec = json_decode((string)($r['metadata'] ?? '{}'), true) ?: [];
                $prov = $this->resolveRecordProvider(
                    (string)($r['provider_id'] ?? ''),
                    null,
                    null,
                    strtolower($sType . ($net !== '' ? "/{$net}" : '')),
                    [$r['provider_ref'] ?? '', $metaDec['internal_reference'] ?? '', $r['id'] ?? ''],
                    $logIndex,
                    $providerNames,
                    'ulamadata'
                );
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'Digital Services & VTU',
                    'service_name' => trim(strtoupper($sType) . ' ' . $net . ' ' . $plan),
                    'reference' => (string)($r['provider_ref'] ?? $r['id']),
                    'provider_reference' => (string)($r['provider_ref'] ?? ''),
                    'provider_transaction_id' => (string)($r['provider_ref'] ?? ''),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => (float)($r['amount'] ?? 0),
                    'wholesale_cost' => (float)($r['cost_price'] ?? 0),
                    'counts_in_pnl' => 1,
                ] + $prov;

            case 'printing_orders':
                $u = $resolveUser($r['user_id'] ?? null);
                $amt = (float)($r['amount_paid'] ?? 0);
                if ($amt <= 0) {
                    $amt = (float)($r['total_amount'] ?? 0);
                }
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'Printing & Documents',
                    'service_name' => (string)($r['service_title'] ?? $r['category_name'] ?? 'Printing Order'),
                    'assigned_provider' => 'hambak_manual',
                    'execution_provider' => 'hambak_manual',
                    'provider_name' => 'HAMBAK MANUAL',
                    'execution_method' => 'HAMBAK_MANUAL',
                    'provider_service_code' => (string)($r['category_key'] ?? 'printing'),
                    'provider_reference' => (string)($r['order_reference'] ?? ''),
                    'provider_transaction_id' => (string)($r['id'] ?? ''),
                    'reference' => (string)($r['order_reference'] ?? $r['id']),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => $amt,
                    'wholesale_cost' => (float)($r['internal_production_cost'] ?? 0),
                    'counts_in_pnl' => 1,
                    'metadata' => ['assigned_staff_name' => $r['assigned_staff_name'] ?? null],
                ];

            case 'kyc_submissions':
                $u = $resolveUser($r['user_id'] ?? null);
                $vMethod = strtolower(trim((string)($r['verification_method'] ?? 'manual')));
                $autoRaw = json_decode((string)($r['automated_verification_result'] ?? ''), true);
                $autoProv = is_array($autoRaw) ? strtolower(trim((string)($autoRaw['provider'] ?? $autoRaw['provider_id'] ?? ''))) : '';
                $kProv = $autoProv !== '' ? $autoProv : (str_contains($vMethod, 'auto') ? '2sureverify' : 'hambak_manual');
                $kMethod = $autoProv !== '' ? 'EXTERNAL_PROVIDER' : (str_contains($vMethod, 'manual') || $vMethod === '' ? 'HAMBAK_MANUAL' : 'INTERNAL_SERVICE');
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'KYC & Identity',
                    'service_name' => 'KYC ' . strtoupper((string)($r['id_type'] ?? 'Verification')),
                    'assigned_provider' => $kProv,
                    'execution_provider' => $kProv,
                    'provider_name' => $this->resolveProviderDisplayName($kProv, $kMethod, $providerNames),
                    'execution_method' => $kMethod,
                    'provider_service_code' => $vMethod !== '' ? $vMethod : 'kyc_review',
                    'provider_reference' => (string)($r['verification_reference'] ?? ''),
                    'provider_transaction_id' => (string)($r['payment_reference'] ?? $r['id']),
                    'reference' => (string)($r['verification_reference'] ?? $r['id']),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => 0.00,
                    'wholesale_cost' => 0.00,
                    'counts_in_pnl' => 0,
                    'metadata' => ['reviewer_name' => $r['reviewer_name'] ?? null, 'verification_method' => $vMethod],
                ];

            case 'payment_records':
                $u = $resolveUser($r['user_id'] ?? null);
                $gw = strtolower(trim((string)($r['gateway'] ?? 'paystack'))) ?: 'paystack';
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['paid_at'] ?? $r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'Wallet & Payments',
                    'service_name' => 'Payment (' . strtoupper($gw) . ')',
                    'assigned_provider' => $gw,
                    'execution_provider' => $gw,
                    'provider_name' => $this->resolveProviderDisplayName($gw, 'EXTERNAL_PROVIDER', $providerNames),
                    'execution_method' => 'EXTERNAL_PROVIDER',
                    'provider_service_code' => 'payment_gateway/' . $gw,
                    'provider_reference' => (string)($r['reference'] ?? ''),
                    'provider_transaction_id' => (string)($r['reference'] ?? $r['id']),
                    'reference' => (string)($r['reference'] ?? $r['id']),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => (float)($r['amount'] ?? 0),
                    'wholesale_cost' => (float)($r['fee'] ?? 0),
                    'counts_in_pnl' => 0,
                    'metadata' => ['amount' => (float)($r['amount'] ?? 0), 'fee' => (float)($r['fee'] ?? 0)],
                ];

            case 'admin_ops_transactions':
                $u = $resolveUser($r['user_id'] ?? null);
                $opsRef = trim((string)($r['reference'] ?? ''));
                $linkedTable = trim((string)($r['customer_order_table'] ?? ''));
                $linkedId = trim((string)($r['customer_order_id'] ?? ''));
                $orderRefs = $dedupContext['order_refs'] ?? [];
                $batchPrefixes = $dedupContext['batch_prefixes'] ?? [];
                $isLinkedToOrder = ($linkedTable !== '' && $linkedId !== '')
                    || ($opsRef !== '' && isset($orderRefs[$opsRef]))
                    || ($opsRef !== '' && isset($batchPrefixes[$opsRef]));
                $prov = $this->resolveRecordProvider(
                    (string)($r['provider_id'] ?? ''),
                    null,
                    null,
                    (string)($r['provider_service_id'] ?? $r['service_key'] ?? ''),
                    [$opsRef, $r['id'] ?? ''],
                    $logIndex,
                    $providerNames,
                    'internal_service'
                );
                $actualCost = (float)($r['actual_provider_cost'] ?? 0);
                if ($actualCost <= 0) {
                    $actualCost = (float)($r['provider_cost'] ?? 0);
                }
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'] === 'customer' ? 'admin' : $u['role'],
                    'category' => 'Admin Ops Services',
                    'service_name' => (string)($r['service_name'] ?? $r['service_key'] ?? 'Admin Ops Service'),
                    'reference' => $opsRef !== '' ? $opsRef : (string)$r['id'],
                    'provider_reference' => $opsRef,
                    'provider_transaction_id' => (string)($r['id'] ?? ''),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => (float)($r['total_charged'] ?? 0),
                    'wholesale_cost' => $actualCost,
                    // Avoid double-counting parent/linked ops rows that already exist in order tables
                    'counts_in_pnl' => $isLinkedToOrder ? 0 : 1,
                    'metadata' => [
                        'execution_context' => $r['execution_context'] ?? 'ADMIN_INTERNAL',
                        'domain' => $r['domain'] ?? null,
                        'service_key' => $r['service_key'] ?? null,
                        'cost_source' => $r['cost_source'] ?? null,
                        'linked_to_order' => $isLinkedToOrder,
                    ],
                ] + $prov;

            case 'wallet_ledger':
                $u = $resolveUser($r['user_id'] ?? null);
                $eType = strtoupper((string)($r['entry_type'] ?? 'ENTRY'));
                $catName = trim((string)($r['category'] ?? 'wallet'));
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'Wallet & Payments',
                    'service_name' => "Wallet {$eType} - {$catName}",
                    'assigned_provider' => 'internal_service',
                    'execution_provider' => 'internal_service',
                    'provider_name' => 'INTERNAL SERVICE',
                    'execution_method' => 'INTERNAL_SERVICE',
                    'provider_service_code' => 'wallet_ledger/' . strtolower($catName),
                    'provider_reference' => (string)($r['reference'] ?? ''),
                    'provider_transaction_id' => (string)($r['id'] ?? ''),
                    'reference' => (string)($r['reference'] ?? $r['id']),
                    'status' => 'completed',
                    'customer_price' => (float)($r['amount'] ?? 0),
                    'wholesale_cost' => 0.00,
                    'counts_in_pnl' => 0,
                    'metadata' => [
                        'entry_type' => $eType,
                        'amount' => (float)($r['amount'] ?? 0),
                        'description' => substr((string)($r['description'] ?? ''), 0, 180),
                    ],
                ];

            case 'transactions':
                $txRef = trim((string)($r['reference'] ?? ''));
                $knownRefs = $dedupContext['wallet_or_order_refs'] ?? [];
                if ($txRef !== '' && isset($knownRefs[$txRef])) {
                    return null;
                }
                $u = $resolveUser($r['user_id'] ?? null);
                $gwRaw = strtolower(trim((string)($r['gateway'] ?? 'internal')));
                $isExtGw = in_array($gwRaw, ['paystack', 'flutterwave'], true);
                $tProv = $isExtGw ? $gwRaw : 'internal_service';
                $tMethod = $isExtGw ? 'EXTERNAL_PROVIDER' : 'INTERNAL_SERVICE';
                $tType = strtoupper(trim((string)($r['type'] ?? 'TX')));
                $tCat = trim((string)($r['category'] ?? 'wallet'));
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'Wallet & Payments',
                    'service_name' => "Transaction {$tType} - {$tCat}",
                    'assigned_provider' => $tProv,
                    'execution_provider' => $tProv,
                    'provider_name' => $this->resolveProviderDisplayName($tProv, $tMethod, $providerNames),
                    'execution_method' => $tMethod,
                    'provider_service_code' => 'transactions/' . strtolower($tCat),
                    'provider_reference' => $txRef,
                    'provider_transaction_id' => (string)($r['id'] ?? ''),
                    'reference' => $txRef !== '' ? $txRef : (string)$r['id'],
                    'status' => (string)($r['status'] ?? 'completed'),
                    'customer_price' => (float)($r['amount'] ?? 0),
                    'wholesale_cost' => 0.00,
                    'counts_in_pnl' => 0,
                    'metadata' => ['description' => substr((string)($r['description'] ?? ''), 0, 180)],
                ];

            case 'referrals':
                $u = $resolveUser($r['referrer_user_id'] ?? $r['user_id'] ?? null);
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'Referrals & Growth',
                    'service_name' => 'Referral Tracking',
                    'assigned_provider' => 'internal_service',
                    'execution_provider' => 'internal_service',
                    'provider_name' => 'INTERNAL SERVICE',
                    'execution_method' => 'INTERNAL_SERVICE',
                    'provider_service_code' => 'referral_tracking',
                    'provider_reference' => (string)($r['source_reference'] ?? $r['referral_code'] ?? ''),
                    'provider_transaction_id' => (string)($r['id'] ?? ''),
                    'reference' => (string)($r['source_reference'] ?? $r['referral_code'] ?? $r['id']),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => 0.00,
                    'wholesale_cost' => 0.00,
                    'counts_in_pnl' => 0,
                ];

            case 'referral_rewards':
                $u = $resolveUser($r['referrer_user_id'] ?? $r['user_id'] ?? null);
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'Referrals & Growth',
                    'service_name' => 'Referral Reward Payout',
                    'assigned_provider' => 'internal_service',
                    'execution_provider' => 'internal_service',
                    'provider_name' => 'INTERNAL SERVICE',
                    'execution_method' => 'INTERNAL_SERVICE',
                    'provider_service_code' => 'referral_reward',
                    'provider_reference' => (string)($r['source_reference'] ?? ''),
                    'provider_transaction_id' => (string)($r['id'] ?? ''),
                    'reference' => (string)($r['source_reference'] ?? $r['id']),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => 0.00,
                    'wholesale_cost' => (float)($r['reward_cash'] ?? 0),
                    'counts_in_pnl' => 1,
                ];

            case 'academy_payments':
                $u = $resolveUser($r['user_id'] ?? null);
                $ch = strtolower(trim((string)($r['channel'] ?? 'internal_service')));
                $isExt = in_array($ch, ['paystack', 'flutterwave'], true);
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'Academy & Training',
                    'service_name' => 'Academy Course Payment',
                    'assigned_provider' => $isExt ? $ch : 'internal_service',
                    'execution_provider' => $isExt ? $ch : 'internal_service',
                    'provider_name' => $this->resolveProviderDisplayName($isExt ? $ch : 'internal_service', $isExt ? 'EXTERNAL_PROVIDER' : 'INTERNAL_SERVICE', $providerNames),
                    'execution_method' => $isExt ? 'EXTERNAL_PROVIDER' : 'INTERNAL_SERVICE',
                    'provider_service_code' => 'academy_payment/' . $ch,
                    'provider_reference' => (string)($r['gateway_reference'] ?? $r['payment_ref'] ?? ''),
                    'provider_transaction_id' => (string)($r['receipt_no'] ?? $r['id']),
                    'reference' => (string)($r['payment_ref'] ?? $r['id']),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => (float)($r['amount'] ?? 0),
                    'wholesale_cost' => 0.00,
                    'counts_in_pnl' => 1,
                ];

            case 'neco_batch_payments':
                $u = $resolveUser($r['user_id'] ?? null);
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'NECO & Exams',
                    'service_name' => 'NECO NCEE Batch Payment',
                    'assigned_provider' => 'neco_portal',
                    'execution_provider' => 'neco_portal',
                    'provider_name' => 'NECO Portal',
                    'execution_method' => 'EXTERNAL_PROVIDER',
                    'provider_service_code' => 'neco/' . (string)($r['registration_type'] ?? 'batch'),
                    'provider_reference' => (string)($r['payment_reference'] ?? ''),
                    'provider_transaction_id' => (string)($r['transaction_id'] ?? $r['id']),
                    'reference' => (string)($r['payment_reference'] ?? $r['id']),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => (float)($r['total_amount'] ?? 0),
                    'wholesale_cost' => (float)($r['portal_cost_total'] ?? 0) + (float)($r['internal_cost_total'] ?? 0),
                    'counts_in_pnl' => 1,
                ];

            case 'accounting_physical_sales':
                $u = $resolveUser($r['attendant_user_id'] ?? null);
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['occurred_at'] ?? $r['created_at'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'Physical Counter POS',
                    'service_name' => (string)($r['service_name'] ?? $r['service_category'] ?? 'Counter Sale'),
                    'assigned_provider' => 'hambak_manual',
                    'execution_provider' => 'hambak_manual',
                    'provider_name' => 'HAMBAK MANUAL',
                    'execution_method' => 'HAMBAK_MANUAL',
                    'provider_service_code' => 'pos_counter/' . strtolower((string)($r['payment_mode'] ?? 'cash')),
                    'provider_reference' => (string)($r['pos_rrn'] ?? $r['bank_reference'] ?? $r['receipt_number'] ?? ''),
                    'provider_transaction_id' => (string)($r['receipt_number'] ?? $r['id']),
                    'reference' => (string)($r['receipt_number'] ?? $r['id']),
                    'status' => (string)($r['status'] ?? 'completed'),
                    'customer_price' => (float)($r['net_amount'] ?? 0),
                    'wholesale_cost' => (float)($r['direct_cost'] ?? 0),
                    'counts_in_pnl' => 1,
                ];

            case 'ProductOrder':
                $u = $resolveUser($r['userId'] ?? null);
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['createdAt'] ?? ''),
                    'user_id' => $u['id'], 'user_name' => $u['name'], 'user_email' => $u['email'], 'user_role' => $u['role'],
                    'category' => 'Hardware Store',
                    'service_name' => 'Hardware Store Order',
                    'assigned_provider' => 'internal_service',
                    'execution_provider' => 'internal_service',
                    'provider_name' => 'INTERNAL SERVICE',
                    'execution_method' => 'INTERNAL_SERVICE',
                    'provider_service_code' => 'hardware_store/' . strtolower((string)($r['paymentMethod'] ?? 'order')),
                    'provider_reference' => (string)($r['orderNumber'] ?? ''),
                    'provider_transaction_id' => (string)($r['id'] ?? ''),
                    'reference' => (string)($r['orderNumber'] ?? $r['id']),
                    'status' => (string)($r['paymentStatus'] ?? $r['fulfillmentStatus'] ?? 'pending'),
                    'customer_price' => round(((float)($r['totalAmountKobo'] ?? 0)) / 100, 2),
                    'wholesale_cost' => 0.00,
                    'counts_in_pnl' => 1,
                ];

            case 'PaymentTransaction':
                $gw = strtolower(trim((string)($r['gateway'] ?? 'paystack'))) ?: 'paystack';
                return [
                    'source_table' => $table,
                    'source_id' => (string)$r['id'],
                    'occurred_at' => (string)($r['createdAt'] ?? ''),
                    'user_id' => null, 'user_name' => 'Store Checkout', 'user_email' => null, 'user_role' => 'customer',
                    'category' => 'Wallet & Payments',
                    'service_name' => 'Store Payment (' . strtoupper($gw) . ')',
                    'assigned_provider' => $gw,
                    'execution_provider' => $gw,
                    'provider_name' => $this->resolveProviderDisplayName($gw, 'EXTERNAL_PROVIDER', $providerNames),
                    'execution_method' => 'EXTERNAL_PROVIDER',
                    'provider_service_code' => 'store_checkout/' . $gw,
                    'provider_reference' => (string)($r['gatewayReference'] ?? ''),
                    'provider_transaction_id' => (string)($r['orderId'] ?? $r['id']),
                    'reference' => (string)($r['gatewayReference'] ?? $r['orderId'] ?? $r['id']),
                    'status' => (string)($r['status'] ?? 'pending'),
                    'customer_price' => round(((float)($r['amountKobo'] ?? 0)) / 100, 2),
                    'wholesale_cost' => 0.00,
                    'counts_in_pnl' => 0,
                    'metadata' => ['amount' => round(((float)($r['amountKobo'] ?? 0)) / 100, 2)],
                ];
        }
        return null;
    }

    private function buildEventFromFootprint(array $r, array $users, array $providerNames): ?array
    {
        $catRaw = strtolower(trim((string)($r['category'] ?? 'service')));
        $action = trim((string)($r['action'] ?? 'ACTION'));
        $stype = trim((string)($r['service_type'] ?? ''));
        $provRaw = strtolower(trim((string)($r['provider'] ?? '')));
        $ref = trim((string)($r['reference'] ?? ''));
        if (!in_array($catRaw, ['service', 'wallet'], true) && $provRaw === '' && $stype === '') {
            return null;
        }
        $uid = trim((string)($r['user_id'] ?? ''));
        $uName = trim((string)($r['user_name'] ?? ''));
        $uEmail = trim((string)($r['user_email'] ?? ''));
        $uRole = 'customer';
        if ($uid !== '' && isset($users[$uid])) {
            $uName = $uName !== '' ? $uName : $users[$uid]['name'];
            $uEmail = $uEmail !== '' ? $uEmail : $users[$uid]['email'];
            $uRole = $users[$uid]['role'];
        }
        if ($uName === '') {
            $uName = $uEmail !== '' ? $uEmail : ($uid !== '' ? $uid : 'Customer / System');
        }
        $provKey = $provRaw !== '' ? $provRaw : 'internal_service';
        $method = $this->inferExecutionMethod($provKey, null);
        $svcLabel = ucwords(strtolower(str_replace('_', ' ', $action !== '' ? $action : ($stype !== '' ? $stype : 'Customer Action'))));
        if ($stype !== '' && stripos($svcLabel, str_replace('_', ' ', $stype)) === false) {
            $svcLabel .= ' (' . $stype . ')';
        }
        $catLabel = $catRaw === 'wallet'
            ? 'Wallet & Payments'
            : (str_contains(strtolower($stype . ' ' . $action), 'bvn')
                ? 'BVN Services'
                : (str_contains(strtolower($stype . ' ' . $action), 'nin')
                    ? 'NIN Services'
                    : (in_array(strtolower($stype), ['data', 'airtime', 'cable', 'electricity', 'airtime_pin', 'data_pin', 'exam'], true)
                        ? 'Digital Services & VTU'
                        : 'Customer Actions')));
        return [
            'source_table' => 'activity_footprints',
            'source_id' => (string)($r['id'] ?? Security::generateUuid()),
            'occurred_at' => (string)($r['created_at'] ?? ''),
            'user_id' => $uid !== '' ? $uid : null,
            'user_name' => $uName,
            'user_email' => $uEmail !== '' ? $uEmail : null,
            'user_role' => $uRole,
            'category' => $catLabel,
            'service_name' => substr($svcLabel, 0, 190),
            'assigned_provider' => $provKey,
            'execution_provider' => $provKey,
            'provider_name' => $this->resolveProviderDisplayName($provKey, $method, $providerNames),
            'execution_method' => $method,
            'provider_service_code' => $stype !== '' ? $stype : strtolower($action),
            'provider_reference' => $ref,
            'provider_transaction_id' => (string)($r['id'] ?? ''),
            'reference' => $ref !== '' ? $ref : (string)($r['id'] ?? ''),
            'status' => (string)($r['status'] ?? 'pending'),
            'customer_price' => (float)($r['amount'] ?? 0),
            'wholesale_cost' => 0.00,
            'counts_in_pnl' => 0,
            'metadata' => [
                'action' => $action,
                'footprint_category' => $catRaw,
                'error_message' => !empty($r['error_message']) ? substr((string)$r['error_message'], 0, 240) : null,
            ],
        ];
    }

    /**
     * Idempotently sync every service transaction across all HAMBAK platform modules
     * WITH exact provider identification from records, routing snapshots, and `provider_logs`.
     */
    public function syncFromSourceTables(?string $targetMonth = null, bool $forceIncludeCleared = false): array
    {
        $this->ensureSchema();
        $clearedMonths = $forceIncludeCleared ? [] : $this->getClearedMonths();
        $users = $this->loadUserMap();
        $providerNames = $this->loadProviderNameMap();
        $logIndex = $this->loadProviderLogIndex();
        $stats = ['synced' => 0, 'skipped_cleared' => 0, 'reassigned_detected' => 0, 'sources' => []];

        $monthFilter = ($targetMonth !== null && preg_match('/^\d{4}-\d{2}$/', $targetMonth) === 1) ? $targetMonth : null;

        // Ordered so authoritative order/payment tables run before deduplicated audit/footprint/API logs
        $sources = [
            'verification_records',
            'modification_requests',
            'enrolment_orders',
            'telecom_orders',
            'printing_orders',
            'kyc_submissions',
            'payment_records',
            'admin_ops_transactions',
            'wallet_ledger',
            'transactions',
            'referrals',
            'referral_rewards',
            'academy_payments',
            'neco_batch_payments',
            'accounting_physical_sales',
            'ProductOrder',
            'PaymentTransaction',
        ];

        $orderRefs = [];
        $batchPrefixes = [];
        $walletOrOrderRefs = [];
        $allCoveredRefs = [];

        $trackRef = function (string $ref, bool $isOrder) use (&$orderRefs, &$batchPrefixes, &$walletOrOrderRefs, &$allCoveredRefs): void {
            $r = trim($ref);
            if ($r === '') {
                return;
            }
            $base = $this->normalizeProviderRef($r);
            $allCoveredRefs[$r] = true;
            if ($base !== '') {
                $allCoveredRefs[$base] = true;
            }
            $walletOrOrderRefs[$r] = true;
            if ($isOrder) {
                $orderRefs[$r] = true;
                if ($base !== '') {
                    $orderRefs[$base] = true;
                }
                if (preg_match('/^(.+)_\d{2,4}$/', $r, $m)) {
                    $batchPrefixes[$m[1]] = true;
                }
            }
        };

        $ingest = function (array $ev) use (&$stats, $clearedMonths, $trackRef): void {
            $ok = $this->upsertLog($ev, $clearedMonths);
            $st = (string)$ev['source_table'];
            if (!isset($stats['sources'][$st])) {
                $stats['sources'][$st] = 0;
            }
            $isOrderTable = in_array($st, ['verification_records', 'modification_requests', 'enrolment_orders', 'telecom_orders', 'printing_orders', 'neco_batch_payments', 'academy_payments', 'accounting_physical_sales', 'ProductOrder'], true);
            $trackRef((string)($ev['reference'] ?? ''), $isOrderTable);
            $trackRef((string)($ev['provider_reference'] ?? ''), $isOrderTable);
            if ($ok) {
                $stats['synced']++;
                $stats['sources'][$st]++;
                if (!empty($ev['was_reassigned'])) {
                    $stats['reassigned_detected']++;
                }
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
                    $ev = $this->buildEventFromSourceRow($table, $r, $users, $providerNames, $logIndex, [
                        'order_refs' => $orderRefs,
                        'batch_prefixes' => $batchPrefixes,
                        'wallet_or_order_refs' => $walletOrOrderRefs,
                    ]);
                    if ($ev !== null) {
                        $ingest($ev);
                    }
                    // Also track payment_reference from modification_requests / enrolment_orders for admin_ops batch dedup
                    if (!empty($r['payment_reference'])) {
                        $trackRef((string)$r['payment_reference'], in_array($table, ['modification_requests', 'enrolment_orders'], true));
                    }
                }
            } catch (Throwable $e) {
                error_log("[GlobalServiceActivityService::sync] {$table}: " . $e->getMessage());
            }
        }

        // Remove superseded provisional footprint/API/routing rows whose reference is now covered by authoritative tables
        try {
            $provRows = $this->db->fetchAll(
                'SELECT id, reference, provider_reference FROM global_service_activity_logs
                 WHERE source_table IN ("activity_footprints", "provider_logs", "provider_routing_decisions")'
            );
            foreach ($provRows as $pr) {
                $r1 = trim((string)($pr['reference'] ?? ''));
                $r2 = trim((string)($pr['provider_reference'] ?? ''));
                $b1 = $this->normalizeProviderRef($r1);
                $b2 = $this->normalizeProviderRef($r2);
                if (($r1 !== '' && isset($allCoveredRefs[$r1]))
                    || ($r2 !== '' && isset($allCoveredRefs[$r2]))
                    || ($b1 !== '' && isset($allCoveredRefs[$b1]))
                    || ($b2 !== '' && isset($allCoveredRefs[$b2]))) {
                    $this->db->execute('DELETE FROM global_service_activity_logs WHERE id = :id', ['id' => $pr['id']]);
                }
            }
        } catch (Throwable) {
        }

        // Sync deduplicated customer/staff service & wallet actions from activity_footprints
        if ($this->tableExists('activity_footprints')) {
            try {
                $where = "WHERE (category IN ('service', 'wallet') OR (provider IS NOT NULL AND provider <> ''))";
                $params = [];
                if ($monthFilter !== null) {
                    $where .= " AND DATE_FORMAT(created_at, '%Y-%m') = :ym";
                    $params['ym'] = $monthFilter;
                }
                $fpRows = $this->db->fetchAll("SELECT * FROM activity_footprints {$where} ORDER BY created_at DESC LIMIT 3000", $params);
                foreach ($fpRows as $fr) {
                    $fRef = trim((string)($fr['reference'] ?? ''));
                    $fBase = $this->normalizeProviderRef($fRef);
                    if ($fRef !== '' && (isset($allCoveredRefs[$fRef]) || ($fBase !== '' && isset($allCoveredRefs[$fBase])))) {
                        continue;
                    }
                    $ev = $this->buildEventFromFootprint($fr, $users, $providerNames);
                    if ($ev !== null) {
                        $ingest($ev);
                    }
                }
            } catch (Throwable $e) {
                error_log('[GlobalServiceActivityService::sync] activity_footprints: ' . $e->getMessage());
            }
        }

        // Sync unmatched service-execution API calls from provider_logs PER PROVIDER
        // so high-volume providers (e.g. thegreendome polling) never starve Veripine, 2SureVerify, UlamaData, Paystack, Flutterwave, or VTpass.
        if ($this->tableExists('provider_logs')) {
            try {
                $baseWhere = 'WHERE provider_id IS NOT NULL AND provider_id <> ""';
                $baseParams = [];
                if ($monthFilter !== null) {
                    $baseWhere .= " AND DATE_FORMAT(created_at, '%Y-%m') = :ym";
                    $baseParams['ym'] = $monthFilter;
                }
                $sqlExcl = $this->buildProviderLogSqlExclusion();
                $providerIds = $this->db->fetchAll(
                    "SELECT DISTINCT provider_id FROM provider_logs {$baseWhere}",
                    $baseParams
                );
                foreach ($providerIds as $pRow) {
                    $pidQuery = trim((string)($pRow['provider_id'] ?? ''));
                    if ($pidQuery === '') {
                        continue;
                    }
                    $pParams = $baseParams;
                    $pParams['pid'] = $pidQuery;
                    $plRows = $this->db->fetchAll(
                        "SELECT id, provider_id, endpoint, method, status_code, reference, created_at
                         FROM provider_logs {$baseWhere} AND provider_id = :pid AND {$sqlExcl}
                         ORDER BY created_at DESC
                         LIMIT 500",
                        $pParams
                    );
                    foreach ($plRows as $pr) {
                        $ep = trim((string)($pr['endpoint'] ?? ''));
                        if ($this->isUtilityProviderLogEndpoint($ep)) {
                            continue;
                        }
                        $pRef = trim((string)($pr['reference'] ?? ''));
                        $pBase = $this->normalizeProviderRef($pRef);
                        if ($pRef !== '' && (isset($allCoveredRefs[$pRef]) || ($pBase !== '' && isset($allCoveredRefs[$pBase])))) {
                            continue;
                        }
                        $pid = strtolower(trim((string)($pr['provider_id'] ?? '')));
                        if ($pid === '') {
                            continue;
                        }
                        $httpCode = (int)($pr['status_code'] ?? 0);
                        $status = ($httpCode >= 200 && $httpCode < 300) ? 'completed' : 'failed';
                        $epShort = $this->sanitizeProviderLogEndpoint($ep);
                        $ev = [
                            'source_table' => 'provider_logs',
                            'source_id' => (string)$pr['id'],
                            'occurred_at' => (string)($pr['created_at'] ?? ''),
                            'user_id' => null,
                            'user_name' => 'Provider API / Unlinked',
                            'user_email' => null,
                            'user_role' => 'admin',
                            'category' => 'Provider API Calls',
                            'service_name' => strtoupper((string)($pr['method'] ?? 'POST')) . ' ' . substr($epShort, 0, 140),
                            'assigned_provider' => $pid,
                            'execution_provider' => $pid,
                            'provider_name' => $this->resolveProviderDisplayName($pid, 'EXTERNAL_PROVIDER', $providerNames),
                            'execution_method' => 'EXTERNAL_PROVIDER',
                            'provider_service_code' => $epShort,
                            'provider_reference' => $pRef,
                            'provider_transaction_id' => (string)$pr['id'],
                            'reference' => $pRef !== '' ? $pRef : (string)$pr['id'],
                            'status' => $status,
                            'customer_price' => 0.00,
                            'wholesale_cost' => 0.00,
                            'counts_in_pnl' => 0,
                            'metadata' => [
                                'http_status' => $httpCode,
                                'method' => $pr['method'] ?? 'POST',
                                'endpoint' => $epShort,
                                'unlinked_api_call' => true,
                            ],
                        ];
                        $ingest($ev);
                    }
                }
            } catch (Throwable $e) {
                error_log('[GlobalServiceActivityService::sync] provider_logs: ' . $e->getMessage());
            }
        }

        // Sync routing decisions not already represented by an order/footprint
        if ($this->tableExists('provider_routing_decisions')) {
            try {
                $where = '';
                $params = [];
                if ($monthFilter !== null) {
                    $where = "WHERE DATE_FORMAT(created_at, '%Y-%m') = :ym";
                    $params['ym'] = $monthFilter;
                }
                $rdRows = $this->db->fetchAll("SELECT * FROM provider_routing_decisions {$where} ORDER BY created_at DESC LIMIT 500", $params);
                foreach ($rdRows as $rr) {
                    $rRef = trim((string)($rr['reference'] ?? $rr['attempt_reference'] ?? ''));
                    $rBase = $this->normalizeProviderRef($rRef);
                    if ($rRef !== '' && (isset($allCoveredRefs[$rRef]) || ($rBase !== '' && isset($allCoveredRefs[$rBase])))) {
                        continue;
                    }
                    $selProv = strtolower(trim((string)($rr['selected_provider'] ?? $rr['provider_id'] ?? 'internal_service'))) ?: 'internal_service';
                    $origProv = strtolower(trim((string)($rr['primary_provider'] ?? $rr['original_provider'] ?? $selProv))) ?: $selProv;
                    $baseM = $this->inferExecutionMethod($selProv, null);
                    $ev = [
                        'source_table' => 'provider_routing_decisions',
                        'source_id' => (string)($rr['id'] ?? Security::generateUuid()),
                        'occurred_at' => (string)($rr['created_at'] ?? ''),
                        'user_id' => null,
                        'user_name' => 'Routing Engine',
                        'user_email' => null,
                        'user_role' => 'admin',
                        'category' => 'Routing & Fallback Audit',
                        'service_name' => (string)($rr['service_key'] ?? 'Provider Routing Decision'),
                        'assigned_provider' => $origProv,
                        'execution_provider' => $selProv,
                        'provider_name' => $this->resolveProviderDisplayName($selProv, $baseM, $providerNames),
                        'execution_method' => ($origProv !== $selProv && $baseM === 'EXTERNAL_PROVIDER') ? 'FALLBACK_REASSIGNED' : $baseM,
                        'provider_service_code' => (string)($rr['decision_status'] ?? 'routing_decision'),
                        'provider_reference' => $rRef,
                        'provider_transaction_id' => (string)($rr['id'] ?? ''),
                        'reference' => $rRef !== '' ? $rRef : (string)($rr['id'] ?? ''),
                        'status' => (string)($rr['decision_status'] ?? $rr['outcome'] ?? 'pending'),
                        'customer_price' => 0.00,
                        'wholesale_cost' => 0.00,
                        'counts_in_pnl' => 0,
                        'metadata' => ['reason' => $rr['reason'] ?? $rr['reason_code'] ?? null],
                    ];
                    $ingest($ev);
                }
            } catch (Throwable $e) {
                error_log('[GlobalServiceActivityService::sync] provider_routing_decisions: ' . $e->getMessage());
            }
        }

        return $stats;
    }

    /**
     * Build dashboard analytics including Gain/Loss (Today/Week/Month/Custom Range)
     * and rich Provider Performance metrics (assigned vs executed vs reassigned, success/failure rates).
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

        $dateFrom = (isset($filters['date_from']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$filters['date_from']) === 1)
            ? (string)$filters['date_from']
            : null;
        $dateTo = (isset($filters['date_to']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$filters['date_to']) === 1)
            ? (string)$filters['date_to']
            : null;

        $rangeWhere = 'activity_month = :ym';
        $rangeParams = ['ym' => $selectedMonth];
        if ($dateFrom !== null && $dateTo !== null) {
            $rangeWhere = 'activity_date BETWEEN :df AND :dt';
            $rangeParams = ['df' => $dateFrom, 'dt' => $dateTo];
        } elseif ($dateFrom !== null) {
            $rangeWhere = 'activity_date >= :df';
            $rangeParams = ['df' => $dateFrom];
        } elseif ($dateTo !== null) {
            $rangeWhere = 'activity_date <= :dt';
            $rangeParams = ['dt' => $dateTo];
        }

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
        $selectedSummary = ($dateFrom !== null && $dateTo !== null)
            ? $calcWindow($dateFrom, $dateTo)
            : $calcWindow($monthStart, $monthEnd);

        // Daily summary
        $dailyRows = $this->db->fetchAll(
            "SELECT
                activity_date AS day,
                COUNT(*) AS total_count,
                SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_count,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
                SUM(CASE WHEN actor_type = 'staff' THEN 1 ELSE 0 END) AS staff_count,
                SUM(CASE WHEN actor_type = 'customer' THEN 1 ELSE 0 END) AS customer_count,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN revenue ELSE 0 END), 0) AS revenue,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN provider_cost ELSE 0 END), 0) AS provider_cost,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN profit_loss ELSE 0 END), 0) AS profit_loss
             FROM global_service_activity_logs
             WHERE {$rangeWhere}
             GROUP BY activity_date
             ORDER BY activity_date DESC",
            $rangeParams
        );

        // Weekly summary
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

        // Category breakdown
        $categories = $this->db->fetchAll(
            "SELECT
                category,
                COUNT(*) AS total_count,
                SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_count,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN revenue ELSE 0 END), 0) AS revenue,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN provider_cost ELSE 0 END), 0) AS provider_cost,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN profit_loss ELSE 0 END), 0) AS profit_loss
             FROM global_service_activity_logs
             WHERE {$rangeWhere}
             GROUP BY category
             ORDER BY total_count DESC",
            $rangeParams
        );

        // Enhanced Provider Performance Report (assigned vs executed vs reassigned + success/failure rates)
        $providerNames = $this->loadProviderNameMap();
        $providerExecRows = $this->db->fetchAll(
            "SELECT
                execution_provider AS provider,
                COUNT(*) AS executed_count,
                SUM(CASE WHEN was_reassigned = 1 THEN 1 ELSE 0 END) AS reassigned_in_count,
                SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_count,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN revenue ELSE 0 END), 0) AS revenue,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN provider_cost ELSE 0 END), 0) AS provider_cost,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN profit_loss ELSE 0 END), 0) AS profit_loss
             FROM global_service_activity_logs
             WHERE {$rangeWhere}
             GROUP BY execution_provider
             ORDER BY executed_count DESC",
            $rangeParams
        );

        $assignedCountsRows = $this->db->fetchAll(
            "SELECT
                assigned_provider AS provider,
                COUNT(*) AS assigned_count,
                SUM(CASE WHEN was_reassigned = 1 THEN 1 ELSE 0 END) AS reassigned_out_count
             FROM global_service_activity_logs
             WHERE {$rangeWhere}
             GROUP BY assigned_provider",
            $rangeParams
        );
        $assignedMap = [];
        foreach ($assignedCountsRows as $ar) {
            $assignedMap[(string)$ar['provider']] = [
                'assigned_count' => (int)($ar['assigned_count'] ?? 0),
                'reassigned_out_count' => (int)($ar['reassigned_out_count'] ?? 0),
            ];
        }

        $providers = [];
        $seenProv = [];
        foreach ($providerExecRows as $pr) {
            $pk = (string)$pr['provider'];
            $seenProv[$pk] = true;
            $execCnt = (int)$pr['executed_count'];
            $okCnt = (int)$pr['completed_count'];
            $failCnt = (int)$pr['failed_count'];
            $pendCnt = (int)$pr['pending_count'];
            $am = $assignedMap[$pk] ?? ['assigned_count' => 0, 'reassigned_out_count' => 0];
            $baseMethod = $this->inferExecutionMethod($pk);
            $providers[] = [
                'provider' => $pk,
                'provider_name' => $this->resolveProviderDisplayName($pk, $baseMethod, $providerNames),
                'execution_method' => $baseMethod,
                'total_count' => $execCnt,
                'assigned_count' => $am['assigned_count'],
                'executed_count' => $execCnt,
                'reassigned_in_count' => (int)$pr['reassigned_in_count'],
                'reassigned_out_count' => $am['reassigned_out_count'],
                'completed_count' => $okCnt,
                'pending_count' => $pendCnt,
                'failed_count' => $failCnt,
                'success_rate' => $execCnt > 0 ? round(($okCnt / $execCnt) * 100, 1) : 0.0,
                'failure_rate' => $execCnt > 0 ? round(($failCnt / $execCnt) * 100, 1) : 0.0,
                'revenue' => round((float)$pr['revenue'], 2),
                'provider_cost' => round((float)$pr['provider_cost'], 2),
                'profit_loss' => round((float)$pr['profit_loss'], 2),
            ];
        }
        // Include any assigned-only providers whose requests were all reassigned away
        foreach ($assignedMap as $pk => $am) {
            if (!isset($seenProv[$pk]) && $am['assigned_count'] > 0) {
                $baseMethod = $this->inferExecutionMethod($pk);
                $providers[] = [
                    'provider' => $pk,
                    'provider_name' => $this->resolveProviderDisplayName($pk, $baseMethod, $providerNames),
                    'execution_method' => $baseMethod,
                    'total_count' => 0,
                    'assigned_count' => $am['assigned_count'],
                    'executed_count' => 0,
                    'reassigned_in_count' => 0,
                    'reassigned_out_count' => $am['reassigned_out_count'],
                    'completed_count' => 0,
                    'pending_count' => 0,
                    'failed_count' => 0,
                    'success_rate' => 0.0,
                    'failure_rate' => 0.0,
                    'revenue' => 0.0,
                    'provider_cost' => 0.0,
                    'profit_loss' => 0.0,
                ];
            }
        }

        // Users breakdown
        $users = $this->db->fetchAll(
            "SELECT
                COALESCE(user_id, 'guest') AS user_id,
                user_name,
                user_email,
                user_role,
                actor_type,
                COUNT(*) AS total_count,
                SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_count,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN revenue ELSE 0 END), 0) AS revenue,
                COALESCE(SUM(CASE WHEN counts_in_pnl = 1 THEN profit_loss ELSE 0 END), 0) AS profit_loss
             FROM global_service_activity_logs
             WHERE {$rangeWhere}
             GROUP BY COALESCE(user_id, 'guest'), user_name, user_email, user_role, actor_type
             ORDER BY total_count DESC
             LIMIT 100",
            $rangeParams
        );

        $availableMonths = array_values(array_unique(array_merge(
            [$currentMonth],
            array_map(fn($r) => (string)$r['month'], $monthlyRows)
        )));
        rsort($availableMonths);

        $actorSplit = $this->db->fetchOne(
            "SELECT
                SUM(CASE WHEN actor_type = 'customer' THEN 1 ELSE 0 END) AS customer_actions,
                SUM(CASE WHEN actor_type = 'staff' THEN 1 ELSE 0 END) AS staff_actions,
                SUM(CASE WHEN was_reassigned = 1 THEN 1 ELSE 0 END) AS reassigned_count
             FROM global_service_activity_logs
             WHERE {$rangeWhere}",
            $rangeParams
        ) ?: ['customer_actions' => 0, 'staff_actions' => 0, 'reassigned_count' => 0];

        $cfg = $this->getSettings();

        return [
            'timezone' => self::TZ,
            'current_month' => $currentMonth,
            'selected_month' => $selectedMonth,
            'date_from' => $dateFrom,
            'date_to' => $dateTo,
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
                'reassigned_count' => (int)($actorSplit['reassigned_count'] ?? 0),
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
            'automation_status' => [
                'server_timezone' => date_default_timezone_get(),
                'target_schedule_wat' => '1st of every month at 01:00 AM WAT (Africa/Lagos)',
                'cron_command_utc_server' => '0 0 1 * * /usr/local/bin/php /home/qfqzpeqx/public_html/backend/cron/monthly_global_activity_archive.php',
                'cron_command_note' => 'Server runs in UTC (+00:00), so 00:00 UTC equals 01:00 AM Nigerian time (WAT).',
                'last_cron_run_at' => $cfg['last_cron_run_at'] ?? null,
                'last_cron_status' => $cfg['last_cron_status'] ?? 'not_run_yet',
                'last_cron_message' => $cfg['last_cron_message'] ?? 'Register the cron command in cPanel Cron Jobs to activate automatic monthly runs.',
            ],
        ];
    }

    /**
     * Paginated, filterable activity transaction feed with full provider identification columns.
     */
    public function listLogs(array $filters = []): array
    {
        $this->ensureSchema();
        $where = [];
        $params = [];

        if (!empty($filters['date_from']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$filters['date_from']) === 1) {
            $where[] = 'activity_date >= :df';
            $params['df'] = (string)$filters['date_from'];
        }
        if (!empty($filters['date_to']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$filters['date_to']) === 1) {
            $where[] = 'activity_date <= :dt';
            $params['dt'] = (string)$filters['date_to'];
        }
        if (empty($filters['date_from']) && empty($filters['date_to']) && !empty($filters['month']) && preg_match('/^\d{4}-\d{2}$/', (string)$filters['month']) === 1) {
            $where[] = 'activity_month = :ym';
            $params['ym'] = (string)$filters['month'];
        }
        if (!empty($filters['category'])) {
            $where[] = 'category = :cat';
            $params['cat'] = (string)$filters['category'];
        }
        if (!empty($filters['provider'])) {
            $where[] = '(execution_provider = :prov1 OR assigned_provider = :prov2 OR provider = :prov3)';
            $params['prov1'] = (string)$filters['provider'];
            $params['prov2'] = (string)$filters['provider'];
            $params['prov3'] = (string)$filters['provider'];
        }
        if (!empty($filters['execution_method']) && in_array((string)$filters['execution_method'], ['EXTERNAL_PROVIDER', 'HAMBAK_MANUAL', 'INTERNAL_SERVICE', 'FALLBACK_REASSIGNED'], true)) {
            $where[] = 'execution_method = :em';
            $params['em'] = (string)$filters['execution_method'];
        }
        if (!empty($filters['reassigned_only'])) {
            $where[] = 'was_reassigned = 1';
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
            $where[] = '(reference LIKE :q1 OR provider_reference LIKE :q2 OR provider_transaction_id LIKE :q3 OR service_name LIKE :q4 OR user_name LIKE :q5 OR user_email LIKE :q6 OR provider_name LIKE :q7)';
            for ($i = 1; $i <= 7; $i++) {
                $params["q{$i}"] = $q;
            }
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
                    category, service_name, provider, assigned_provider, execution_provider,
                    provider_name, execution_method, provider_service_code,
                    provider_reference, provider_transaction_id, was_reassigned,
                    reference, status, customer_price, wholesale_cost,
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

    /**
     * Full single-transaction audit detail including provider assignment & routing history.
     */
    public function getLogDetail(string $id): ?array
    {
        $this->ensureSchema();
        $row = $this->db->fetchOne(
            'SELECT * FROM global_service_activity_logs WHERE id = :id LIMIT 1',
            ['id' => $id]
        );
        if (!$row) {
            return null;
        }
        $row['provider_history'] = json_decode((string)($row['provider_history_json'] ?? '[]'), true) ?: [];
        $row['metadata'] = json_decode((string)($row['metadata_json'] ?? '{}'), true) ?: [];
        $providerNames = $this->loadProviderNameMap();
        $row['assigned_provider_name'] = $this->resolveProviderDisplayName(
            (string)($row['assigned_provider'] ?? 'internal_service'),
            $this->inferExecutionMethod((string)($row['assigned_provider'] ?? 'internal_service')),
            $providerNames
        );
        unset($row['provider_history_json'], $row['metadata_json']);
        return $row;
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
                    category, service_name, provider, assigned_provider, execution_provider,
                    provider_name, execution_method, provider_service_code,
                    provider_reference, provider_transaction_id, was_reassigned, provider_history_json,
                    reference, status, customer_price, wholesale_cost,
                    revenue, provider_cost, profit_loss, counts_in_pnl
             FROM global_service_activity_logs
             WHERE activity_month = :ym
             ORDER BY occurred_at ASC',
            ['ym' => $yearMonth]
        );
        foreach ($logs as &$l) {
            $l['provider_history'] = json_decode((string)($l['provider_history_json'] ?? '[]'), true) ?: [];
            unset($l['provider_history_json']);
        }
        unset($l);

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
                'reassigned_count' => $dash['actor_split']['reassigned_count'],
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
     * Generate PDF + Excel (.xlsx) + JSON archive, verify SHA-256 checksums,
     * email attachments to Super Admins, and FAIL CLOSED on clearing:
     * NEVER clear temporary logs unless files are verified AND (when $sendEmail is true)
     * email delivery succeeds!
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

        if (@file_put_contents($pdfPath, $pdfBinary, LOCK_EX) === false
            || @file_put_contents($xlsxPath, $xlsxBinary, LOCK_EX) === false
            || @file_put_contents($jsonPath, $jsonString, LOCK_EX) === false) {
            throw new RuntimeException('Failed writing archive files. Temporary logs were NOT cleared.');
        }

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

        $emailResult = ['status' => 'skipped', 'recipients' => [], 'errors' => []];
        if ($sendEmail) {
            $emailResult = $this->emailArchiveToSuperAdmins($archiveId, $snapshot, [
                ['filename' => $pdfName, 'mime' => 'application/pdf', 'content' => $pdfRead],
                ['filename' => $xlsxName, 'mime' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content' => $xlsxRead],
                ['filename' => $jsonName, 'mime' => 'application/json', 'content' => $jsonRead],
            ], $pdfSha, $xlsxSha, $jsonSha);
        }

        // STRICT FAIL-CLOSED RULE:
        // If clearing was requested, ONLY clear if checksums match AND (when email was required)
        // email delivery succeeded completely!
        $clearedCount = 0;
        $cleared = false;
        $clearBlockedReason = null;

        if ($clearAfterVerify) {
            if ($sendEmail && ($emailResult['status'] ?? 'failed') !== 'sent') {
                $clearBlockedReason = 'Email delivery to Super Admin(s) did not succeed completely; temporary activity logs were PRESERVED for safety.';
            } else {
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
                $cleared = true;
            }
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
            'cleared' => $cleared,
            'clear_blocked_reason' => $clearBlockedReason,
            'email' => $emailResult,
        ];
    }

    public function sendFailureAlert(string $yearMonth, string $reason): void
    {
        try {
            $rows = $this->db->fetchAll(
                'SELECT email, full_name FROM users WHERE role = "superadmin" AND status = "active" AND email IS NOT NULL AND email <> ""'
            );
            $mail = new MailService();
            $sender = $mail->getSenderIdentity('notifications@hambaktech.com.ng', 'HAMBAKTECH Archive Monitor', 'support@hambaktech.com.ng');
            foreach ($rows as $r) {
                $em = strtolower(trim((string)$r['email']));
                if (!filter_var($em, FILTER_VALIDATE_EMAIL)) {
                    continue;
                }
                $safeReason = htmlspecialchars($reason, ENT_QUOTES, 'UTF-8');
                $mail->send(
                    $em,
                    (string)($r['full_name'] ?: 'Super Admin'),
                    "ALERT: Global Service Activity Archive Failed ({$yearMonth})",
                    "<p>The scheduled monthly archive for <strong>{$yearMonth}</strong> encountered an issue and <strong>temporary activity logs were preserved (NOT cleared)</strong>.</p><p><strong>Details:</strong> {$safeReason}</p>",
                    null,
                    $sender + ['is_system' => true, 'audit_action' => 'SYSTEM_SECURITY_NOTICE']
                );
            }
        } catch (Throwable) {
        }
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
        <div style="font-size:12px; color:#cbd5e1; margin-top:4px;">Global Service Activity &amp; Provider Audit &bull; {$snapshot['archive_label']}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px 28px;">
        <p style="font-size:13px; color:#334155; margin-top:0;">Attached are all three verified archive files (<strong>PDF</strong>, <strong>Excel .xlsx</strong>, and <strong>JSON</strong>) including assigned vs. actual execution providers for <strong>{$snapshot['period_start']}</strong> to <strong>{$snapshot['period_end']}</strong>.</p>
        <table width="100%" cellspacing="0" cellpadding="8" style="border-collapse:collapse; font-size:13px; margin:16px 0; border:1px solid #e2e8f0;">
          <tr style="background:#f1f5f9;"><td><strong>Total Transactions</strong></td><td align="right">{$sum['total_records']}</td></tr>
          <tr><td>Completed / Pending / Failed</td><td align="right">{$sum['successful_count']} / {$sum['pending_count']} / {$sum['failed_count']}</td></tr>
          <tr style="background:#f1f5f9;"><td>Reassigned / Fallback Orders</td><td align="right">{$sum['reassigned_count']}</td></tr>
          <tr><td>Service Revenue</td><td align="right">{$revFmt}</td></tr>
          <tr style="background:#f1f5f9;"><td>Provider &amp; Promo Costs</td><td align="right">{$costFmt}</td></tr>
          <tr><td><strong>{$outcomeLabel}</strong></td><td align="right" style="color:{$outcomeColor}; font-weight:700;">{$netFmt}</td></tr>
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
            . "Reassigned/Fallback: {$sum['reassigned_count']}\n"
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
        $gl = $snapshot['gain_loss_windows'];

        $lines[] = ['size' => 14, 'bold' => true, 'text' => 'HAMBAKTECH - GLOBAL SERVICE ACTIVITY & PROVIDER REPORT'];
        $lines[] = ['size' => 9, 'bold' => false, 'text' => "Period: {$snapshot['archive_label']} ({$snapshot['period_start']} to {$snapshot['period_end']}) | TZ: {$snapshot['timezone']} | Generated: {$snapshot['generated_at']}"];
        $lines[] = ['size' => 8, 'bold' => false, 'text' => str_repeat('-', 116)];

        $lines[] = ['size' => 10, 'bold' => true, 'text' => '1. GAIN / LOSS SNAPSHOT (REALIZED SERVICE P&L)'];
        foreach ([['Today', $gl['today']], ['This Week', $gl['this_week']], ['This Month', $gl['this_month']], ['Archive Month', $gl['selected_month']]] as [$lbl, $w]) {
            $out = strtoupper((string)$w['outcome']);
            $lines[] = ['size' => 7, 'bold' => false, 'text' => sprintf(
                '%-14s | Count:%4d (OK:%d P:%d F:%d) | Rev: NGN %11s | Cost: NGN %10s | Net: NGN %11s [%s]',
                $lbl, (int)$w['total_count'], (int)$w['completed_count'], (int)$w['pending_count'], (int)$w['failed_count'],
                number_format((float)$w['revenue'], 2), number_format((float)$w['provider_cost'], 2), number_format((float)$w['net_profit_loss'], 2), $out
            )];
        }

        $lines[] = ['size' => 8, 'bold' => false, 'text' => str_repeat('-', 116)];
        $lines[] = ['size' => 10, 'bold' => true, 'text' => '2. PROVIDER PERFORMANCE (ASSIGNED VS EXECUTED)'];
        foreach (array_slice($snapshot['providers'], 0, 20) as $p) {
            $lines[] = ['size' => 7, 'bold' => false, 'text' => sprintf(
                '%-18s [%-17s] | Asgn:%3d Exec:%3d ReIn:%2d | OK:%3d P:%2d F:%2d (%.1f%%) | Cost:%9s | Net:%10s',
                substr((string)($p['provider_name'] ?? $p['provider']), 0, 18),
                substr((string)($p['execution_method'] ?? ''), 0, 17),
                (int)($p['assigned_count'] ?? 0), (int)($p['executed_count'] ?? $p['total_count'] ?? 0), (int)($p['reassigned_in_count'] ?? 0),
                (int)$p['completed_count'], (int)$p['pending_count'], (int)$p['failed_count'], (float)($p['success_rate'] ?? 0),
                number_format((float)$p['provider_cost'], 2), number_format((float)$p['profit_loss'], 2)
            )];
        }

        $lines[] = ['size' => 8, 'bold' => false, 'text' => str_repeat('-', 116)];
        $lines[] = ['size' => 10, 'bold' => true, 'text' => '3. SERVICE CATEGORIES'];
        foreach (array_slice($snapshot['categories'], 0, 20) as $c) {
            $lines[] = ['size' => 7, 'bold' => false, 'text' => sprintf(
                '%-26s | Total:%4d | OK:%4d P:%3d F:%3d | Rev:%10s | Cost:%9s | Net:%10s',
                substr((string)$c['category'], 0, 26),
                (int)$c['total_count'], (int)$c['completed_count'], (int)$c['pending_count'], (int)$c['failed_count'],
                number_format((float)$c['revenue'], 2), number_format((float)$c['provider_cost'], 2), number_format((float)$c['profit_loss'], 2)
            )];
        }

        $lines[] = ['size' => 8, 'bold' => false, 'text' => str_repeat('-', 116)];
        $lines[] = ['size' => 10, 'bold' => true, 'text' => '4. TRANSACTION LOG WITH PROVIDER ASSIGNMENT & EXECUTION (UP TO 200 ROWS; FULL DATA IN XLSX & JSON)'];
        foreach (array_slice($snapshot['logs'], 0, 200) as $l) {
            $flag = !empty($l['was_reassigned']) ? '*' : ' ';
            $lines[] = ['size' => 6, 'bold' => false, 'text' => sprintf(
                '%s | %-9s | %-15s | A:%-11s -> E:%-11s%s | Ref:%-18s | C:%8s | P:%7s | N:%8s',
                substr((string)$l['occurred_at'], 0, 16),
                substr((string)$l['status'], 0, 9),
                substr((string)$l['service_name'], 0, 15),
                substr((string)($l['assigned_provider'] ?? ''), 0, 11),
                substr((string)($l['execution_provider'] ?? ''), 0, 11),
                $flag,
                substr((string)($l['provider_reference'] ?: $l['reference'] ?: '-'), 0, 18),
                number_format((float)($l['customer_price'] ?? $l['revenue']), 2),
                number_format((float)($l['wholesale_cost'] ?? $l['provider_cost']), 2),
                number_format((float)$l['profit_loss'], 2)
            )];
        }

        $pageWidth = 842;
        $pageHeight = 595;
        $topY = 556;
        $bottomY = 38;
        $pages = [];
        $cur = [];
        $y = $topY;

        foreach ($lines as $ln) {
            $step = $ln['size'] >= 13 ? 20 : ($ln['size'] >= 10 ? 15 : ($ln['size'] <= 6 ? 9 : 11));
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

        $objects = [];
        $addObj = function (string $body) use (&$objects): int {
            $id = count($objects) + 1;
            $objects[$id] = $body;
            return $id;
        };
        $catalogId = $addObj('');
        $pagesId = $addObj('');
        $fontId = $addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>');
        $fontBoldId = $addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>');

        $pageIds = [];
        $totalPages = count($pages);
        foreach ($pages as $idx => $items) {
            $stream = "BT\n";
            foreach ($items as $it) {
                $f = $it['bold'] ? '/F2' : '/F1';
                $stream .= "{$f} {$it['size']} Tf 1 0 0 1 28 {$it['y']} Tm ({$it['text']}) Tj\n";
            }
            $footer = $safe("HAMBAKTECH Confidential - Super Admin Archive (* = reassigned provider) | Page " . ($idx + 1) . " of {$totalPages}");
            $stream .= "/F1 7 Tf 1 0 0 1 28 20 Tm ({$footer}) Tj\nET\n";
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

        $sheet3 = [['Provider Key', 'Provider Name', 'Execution Method', 'Assigned', 'Executed', 'Reassigned In', 'Reassigned Out', 'Completed', 'Pending', 'Failed', 'Success %', 'Failure %', 'Revenue (NGN)', 'Provider Cost (NGN)', 'Net Gain/Loss (NGN)']];
        foreach ($snapshot['providers'] as $p) {
            $sheet3[] = [
                (string)$p['provider'], (string)($p['provider_name'] ?? $p['provider']), (string)($p['execution_method'] ?? ''),
                (int)($p['assigned_count'] ?? 0), (int)($p['executed_count'] ?? $p['total_count'] ?? 0),
                (int)($p['reassigned_in_count'] ?? 0), (int)($p['reassigned_out_count'] ?? 0),
                (int)$p['completed_count'], (int)$p['pending_count'], (int)$p['failed_count'],
                (float)($p['success_rate'] ?? 0), (float)($p['failure_rate'] ?? 0),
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

        $sheet5 = [[
            'Occurred At', 'Date', 'Source Table', 'Category', 'Service Name',
            'Assigned Provider', 'Actual Execution Provider', 'Provider Name', 'Execution Method', 'Reassigned?',
            'Service Code / Endpoint', 'Provider Reference', 'Provider Txn ID', 'HAMBAK Ref', 'Status',
            'User Name', 'User Role', 'Actor Type', 'Customer Charge (NGN)', 'Wholesale Cost (NGN)',
            'Realized Revenue (NGN)', 'Realized Cost (NGN)', 'Net Gain/Loss (NGN)', 'In P&L',
        ]];
        foreach ($snapshot['logs'] as $l) {
            $sheet5[] = [
                (string)$l['occurred_at'], (string)$l['activity_date'], (string)$l['source_table'],
                (string)$l['category'], (string)$l['service_name'],
                (string)($l['assigned_provider'] ?? ''), (string)($l['execution_provider'] ?? ''),
                (string)($l['provider_name'] ?? ''), (string)($l['execution_method'] ?? ''),
                !empty($l['was_reassigned']) ? 'YES' : 'NO',
                (string)($l['provider_service_code'] ?? ''), (string)($l['provider_reference'] ?? ''),
                (string)($l['provider_transaction_id'] ?? ''), (string)($l['reference'] ?? ''),
                (string)$l['status'], (string)$l['user_name'], (string)$l['user_role'], (string)$l['actor_type'],
                (float)($l['customer_price'] ?? $l['revenue']), (float)($l['wholesale_cost'] ?? $l['provider_cost']),
                (float)$l['revenue'], (float)$l['provider_cost'], (float)$l['profit_loss'],
                (int)$l['counts_in_pnl'] === 1 ? 'YES' : 'NO',
            ];
        }

        $sheets = [
            ['name' => 'Summary_GainLoss', 'rows' => $sheet1],
            ['name' => 'Categories', 'rows' => $sheet2],
            ['name' => 'Provider_Performance', 'rows' => $sheet3],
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
