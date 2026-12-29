<?php
/**
 * @file monthly_global_activity_archive.php
 * Automated cPanel Cron Job for HAMBAKTECH Super Admin Global Service Activity
 * Monthly Archiving, Integrity Verification, Email Delivery, and Safe Log Clearing.
 *
 * Schedule on the 1st of every month at 01:00 WAT (Africa/Lagos):
 *   0 1 1 * * /usr/local/bin/php /home/qfqzpeqx/public_html/backend/cron/monthly_global_activity_archive.php
 *
 * Optional CLI flags:
 *   --month=YYYY-MM   Override target month (defaults to previous calendar month)
 *   --no-clear        Archive and email without clearing temporary activity logs
 *   --no-email        Archive locally without emailing Super Admins
 *
 * HTTP usage (guarded by X-Cron-Token header using hash_equals):
 *   POST /api/cron/monthly_global_activity_archive.php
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
        echo json_encode(['success' => true, 'skipped' => true, 'reason' => 'auto_archive_disabled']) . PHP_EOL;
        exit(0);
    }

    $result = $service->generateArchive($targetMonth, $sendEmail, $clearAfterVerify, 'cron_monthly_archiver');

    if (!$isCli) {
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode([
        'success' => true,
        'archive_id' => $result['archive_id'],
        'archive_month' => $result['archive_month'],
        'checksum_verified' => $result['checksum_verified'],
        'cleared_records_count' => $result['cleared_records_count'],
        'email_status' => $result['email']['status'] ?? 'skipped',
    ], JSON_UNESCAPED_SLASHES) . PHP_EOL;
    exit(0);
} catch (Throwable $e) {
    error_log('[monthly_global_activity_archive] ' . $e->getMessage());
    if (!$isCli) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode(['success' => false, 'message' => $e->getMessage()]) . PHP_EOL;
    exit(1);
}
