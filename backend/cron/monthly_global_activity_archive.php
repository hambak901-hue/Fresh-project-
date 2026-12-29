<?php
/**
 * @file monthly_global_activity_archive.php
 * Automated cPanel Cron Job for HAMBAKTECH Super Admin Global Service Activity
 * Monthly Archiving, Integrity Verification, Email Delivery, and Fail-Closed Log Clearing.
 *
 * IMPORTANT: The live server clock runs in UTC (+00:00).
 * 01:00 AM Nigerian time (WAT = UTC+1) equals 00:00 UTC!
 *
 * Install in cPanel -> Cron Jobs (1st of every month at 01:00 AM WAT / 00:00 UTC):
 *   0 0 1 * * /usr/local/bin/php /home/qfqzpeqx/public_html/backend/cron/monthly_global_activity_archive.php
 *
 * Guarantees:
 *   1. Closes the previous reporting month.
 *   2. Generates complete PDF, Excel (.xlsx), and JSON archives in private storage.
 *   3. Verifies all 3 files + SHA-256 checksums.
 *   4. Emails all 3 attachments to authorized Super Admin(s).
 *   5. ONLY clears previous month's temporary activity log rows if verification AND email succeeded.
 *   6. If anything fails, preserves logs intact, records telemetry, and sends an alert email.
 */

declare(strict_types=1);

define('HAMBAKTECH_ROOT', dirname(__DIR__));
require_once HAMBAKTECH_ROOT . '/core/autoload.php';

use HambakTech\Core\Database;
use HambakTech\Services\GlobalServiceActivityService;

$service = new GlobalServiceActivityService(Database::getInstance());
$isCli = (php_sapi_name() === 'cli');

if (!$isCli) {
    $provided = (string)($_SERVER['HTTP_X_CRON_TOKEN'] ?? '');
    $expected = $service->getOrEnsureCronToken();
    if ($expected === '' || $provided === '' || !hash_equals($expected, $provided)) {
        http_response_code(403);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        echo json_encode(['success' => false, 'message' => 'Forbidden. Valid X-Cron-Token or CLI execution required.']);
        exit(1);
    }
}

$tz = new DateTimeZone('Africa/Lagos');
$now = new DateTimeImmutable('now', $tz);
$currentMonth = $now->format('Y-m');
$targetMonth = $now->modify('first day of last month')->format('Y-m');
$sendEmail = true;
$clearAfterVerify = true;

if ($isCli) {
    foreach (array_slice($argv ?? [], 1) as $arg) {
        if (str_starts_with($arg, '--month=')) {
            $cand = trim(substr($arg, 8));
            if (preg_match('/^\d{4}-\d{2}$/', $cand) === 1) {
                $targetMonth = $cand;
            }
        } elseif ($arg === '--no-clear') {
            $clearAfterVerify = false;
        } elseif ($arg === '--no-email') {
            $sendEmail = false;
        }
    }
}

// Never auto-clear the active current month
if ($targetMonth === $currentMonth) {
    $clearAfterVerify = false;
}

try {
    $cfg = $service->getSettings();
    if (empty($cfg['auto_archive_enabled']) && $isCli) {
        $service->saveCronTelemetry('skipped', 'Automatic monthly archiving is disabled in settings.');
        echo json_encode(['success' => true, 'skipped' => true, 'reason' => 'auto_archive_disabled']) . PHP_EOL;
        exit(0);
    }

    $result = $service->generateArchive($targetMonth, $sendEmail, $clearAfterVerify, 'cron_monthly_archiver');

    if (!empty($result['clear_blocked_reason'])) {
        $service->saveCronTelemetry('warning_preserved', "Archive {$result['archive_id']} created for {$targetMonth}; logs preserved: {$result['clear_blocked_reason']}");
        $service->sendFailureAlert($targetMonth, (string)$result['clear_blocked_reason']);
    } else {
        $msg = "Archived {$targetMonth} ({$result['archive_id']}), verified SHA-256, email={$result['email']['status']}, cleared={$result['cleared_records_count']} rows.";
        $service->saveCronTelemetry('success', $msg);
    }

    if (!$isCli) {
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode([
        'success' => true,
        'archive_id' => $result['archive_id'],
        'archive_month' => $result['archive_month'],
        'checksum_verified' => $result['checksum_verified'],
        'cleared' => $result['cleared'],
        'cleared_records_count' => $result['cleared_records_count'],
        'clear_blocked_reason' => $result['clear_blocked_reason'] ?? null,
        'email_status' => $result['email']['status'] ?? 'skipped',
    ], JSON_UNESCAPED_SLASHES) . PHP_EOL;
    exit(0);
} catch (Throwable $e) {
    error_log('[monthly_global_activity_archive] ' . $e->getMessage());
    $service->saveCronTelemetry('failed', $e->getMessage());
    $service->sendFailureAlert($targetMonth, $e->getMessage());
    if (!$isCli) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode(['success' => false, 'message' => $e->getMessage()]) . PHP_EOL;
    exit(1);
}
