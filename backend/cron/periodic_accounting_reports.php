<?php
/**
 * @file periodic_accounting_reports.php
 * Scheduled cPanel Cron Entry Point for HAMBAKTECH Weekly, Monthly & Yearly Accounting Reports
 * and Automated Financial Shortage Detection Scans (Africa/Lagos timezone, deduplicated).
 *
 * NOTE: The existing daily 12:00 PM WAT midday report remains in backend/cron/daily_accounting_report.php
 * and is preserved untouched.
 *
 * CLI usage examples (cPanel Cron Jobs):
 *   Weekly (Mondays 07:00 WAT):   php /path/to/api/cron/periodic_accounting_reports.php --type=weekly --scan-alerts
 *   Monthly (1st 07:15 WAT):      php /path/to/api/cron/periodic_accounting_reports.php --type=monthly --scan-alerts
 *   Yearly (Jan 1 07:30 WAT):     php /path/to/api/cron/periodic_accounting_reports.php --type=yearly
 *   Alert scan only (hourly):     php /path/to/api/cron/periodic_accounting_reports.php --scan-only
 *
 * Optional flags:
 *   --force         Resend report even if report_key was already sent
 *   --date=YYYY-MM-DD  Anchor date in Africa/Lagos timezone
 *
 * HTTP usage (strictly guarded by cron_secret_token via hash_equals):
 *   GET /api/cron/periodic_accounting_reports.php?type=weekly&scan_alerts=1 (Header: X-Cron-Token)
 */

declare(strict_types=1);

define('HAMBAKTECH_ROOT', dirname(__DIR__));
require_once HAMBAKTECH_ROOT . '/core/autoload.php';

use HambakTech\Core\Database;
use HambakTech\Services\AccountingBiService;
use HambakTech\Services\AccountingService;

$isCli = (php_sapi_name() === 'cli');

if (!$isCli) {
    $providedToken = (string)($_SERVER['HTTP_X_CRON_TOKEN'] ?? ($_GET['token'] ?? ''));
    try {
        $serviceCheck = new AccountingService(Database::getInstance());
        $cfg = $serviceCheck->getConfig();
        $expectedToken = (string)($cfg['cron_secret_token'] ?? '');
        if ($expectedToken === '' || $providedToken === '' || !hash_equals($expectedToken, $providedToken)) {
            http_response_code(403);
            header('Content-Type: application/json; charset=utf-8');
            header('Cache-Control: no-store');
            echo json_encode(['success' => false, 'message' => 'Forbidden. Valid cron token or CLI execution required.']);
            exit(1);
        }
    } catch (Throwable $e) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['success' => false, 'message' => 'Cron bootstrap error.']);
        exit(1);
    }
}

$periodType = 'weekly';
$force = false;
$scanAlerts = false;
$scanOnly = false;
$anchorDate = null;

if ($isCli) {
    foreach (array_slice($argv ?? [], 1) as $arg) {
        if (str_starts_with($arg, '--type=')) {
            $periodType = strtolower(trim(substr($arg, 7)));
        } elseif ($arg === '--force') {
            $force = true;
        } elseif ($arg === '--scan-alerts') {
            $scanAlerts = true;
        } elseif ($arg === '--scan-only') {
            $scanOnly = true;
            $scanAlerts = true;
        } elseif (str_starts_with($arg, '--date=')) {
            $candidate = trim(substr($arg, 7));
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $candidate) === 1) {
                $anchorDate = $candidate;
            }
        }
    }
} else {
    $periodType = strtolower(trim((string)($_GET['type'] ?? 'weekly')));
    $force = in_array(strtolower((string)($_GET['force'] ?? '')), ['1', 'true', 'yes'], true);
    $scanAlerts = in_array(strtolower((string)($_GET['scan_alerts'] ?? '')), ['1', 'true', 'yes'], true);
    $scanOnly = in_array(strtolower((string)($_GET['scan_only'] ?? '')), ['1', 'true', 'yes'], true);
    if ($scanOnly) {
        $scanAlerts = true;
    }
    $candidate = trim((string)($_GET['date'] ?? ''));
    if ($candidate !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $candidate) === 1) {
        $anchorDate = $candidate;
    }
}

if (!$scanOnly && !in_array($periodType, ['daily', 'weekly', 'monthly', 'yearly'], true)) {
    $err = ['success' => false, 'message' => 'Invalid period type. Allowed: daily, weekly, monthly, yearly.'];
    if (!$isCli) {
        http_response_code(422);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode($err) . PHP_EOL;
    exit(1);
}

try {
    $db = Database::getInstance();
    $bi = new AccountingBiService($db);
    $lagosNow = (new DateTimeImmutable('now', new DateTimeZone('Africa/Lagos')))->format('Y-m-d H:i:s') . ' WAT';

    $alertSummary = null;
    if ($scanAlerts) {
        $scan = $bi->runShortageDetectionScan(true);
        $alertSummary = [
            'detected_total' => $scan['detected_total'] ?? count($scan['detected'] ?? []),
            'inserted' => $scan['inserted'] ?? 0,
            'updated' => $scan['updated'] ?? 0,
        ];
    }

    $reportSummary = null;
    $ok = true;
    if (!$scanOnly) {
        $result = $bi->dispatchPeriodicEmailReport($periodType, $force, $isCli ? 'cron' : 'cron_http', $anchorDate);
        $ok = !empty($result['success']);
        $reportSummary = [
            'period_type' => $periodType,
            'report_key' => $result['report_key'] ?? null,
            'skipped' => !empty($result['skipped']),
            'status' => $result['status'] ?? null,
            'recipients' => $result['recipients'] ?? [],
            'reason' => $result['reason'] ?? null,
            'error' => $result['error'] ?? null,
        ];
    }

    $output = [
        'timestamp_lagos' => $lagosNow,
        'success' => $ok,
        'alert_scan' => $alertSummary,
        'report' => $reportSummary,
    ];

    if (!$isCli) {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
    }
    echo json_encode($output, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . PHP_EOL;
    exit($ok ? 0 : 1);
} catch (Throwable $e) {
    if ($isCli) {
        fwrite(STDERR, '[periodic_accounting_reports] Error: ' . $e->getMessage() . PHP_EOL);
    } else {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['success' => false, 'message' => 'Periodic report execution failed.']);
    }
    exit(1);
}
