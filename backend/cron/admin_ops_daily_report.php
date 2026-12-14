<?php
/**
 * @file admin_ops_daily_report.php
 * Scheduled cPanel Cron Entry Point for HAMBAKTECH Admin NIN & BVN Operations
 * Daily Accounting Email at 10:00 PM Africa/Lagos (21:00 UTC).
 */

declare(strict_types=1);

define('HAMBAKTECH_ROOT', dirname(__DIR__));
require_once HAMBAKTECH_ROOT . '/core/autoload.php';
if (class_exists('HambakTech\\Core\\Config')) {
    \HambakTech\Core\Config::load();
}

use HambakTech\Core\Database;
use HambakTech\Services\AdminOpsDailyReportService;

$isCli = (php_sapi_name() === 'cli');

if (!$isCli) {
    $providedToken = (string)($_SERVER['HTTP_X_CRON_TOKEN'] ?? ($_GET['token'] ?? ''));
    try {
        $svcCheck = new AdminOpsDailyReportService(Database::getInstance());
        $expectedToken = $svcCheck->getCronSecretToken();
        if ($expectedToken === '' || $providedToken === '' || !hash_equals($expectedToken, $providedToken)) {
            http_response_code(403);
            header('Content-Type: application/json; charset=utf-8');
            echo json_encode(['success' => false, 'message' => 'Forbidden. CLI cron execution required.']);
            exit(1);
        }
    } catch (Throwable) {
        http_response_code(500);
        echo json_encode(['success' => false, 'message' => 'Cron bootstrap error.']);
        exit(1);
    }
}

try {
    $db = Database::getInstance();
    $service = new AdminOpsDailyReportService($db);
    $force = $isCli && in_array('--force', $argv ?? [], true);
    $dateArg = null;
    if ($isCli && !empty($argv)) {
        foreach ($argv as $arg) {
            if (str_starts_with($arg, '--date=')) {
                $dateArg = substr($arg, 7);
            }
        }
    }

    $result = $service->dispatchDailyReport($force, 'cron', $dateArg);

    $summary = [
        'timestamp_lagos' => $service->lagosNow()->format('Y-m-d H:i:s') . ' WAT',
        'success' => !empty($result['success']),
        'skipped' => !empty($result['skipped']),
        'report_key' => $result['report_key'] ?? null,
        'recipient' => $result['recipient'] ?? null,
        'reason' => $result['reason'] ?? null,
        'error' => $result['error'] ?? null,
    ];

    if (!$isCli) {
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode($summary, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . PHP_EOL;
    exit(!empty($result['success']) ? 0 : 1);
} catch (Throwable $e) {
    fwrite(STDERR, '[admin_ops_daily_report] Error: ' . $e->getMessage() . PHP_EOL);
    exit(1);
}
