<?php
/**
 * @file poll_ulamadata_availability.php
 * Scheduled cPanel Cron Entry Point for 24/7 Ulamadata monitoring:
 *   1. Reconciles pending telecom_orders via GET /api/transaction/{ref}
 *      (confirms success OR refunds ONLY explicitly confirmed upstream failures).
 *   2. Runs outage-safe automated catalogue availability monitoring via
 *      ServiceAvailabilityService::syncUlamadataAvailability().
 *
 * CLI usage (recommended every 5–10 minutes in cPanel Cron Jobs):
 *   php /home/qfqzpeqx/public_html/api/cron/poll_ulamadata_availability.php --limit=50 --days=7
 *
 * HTTP usage (strictly guarded by cron_secret_token via hash_equals):
 *   GET /api/cron/poll_ulamadata_availability.php?limit=50&days=7 (Header: X-Cron-Token)
 */

declare(strict_types=1);

define('HAMBAKTECH_ROOT', dirname(__DIR__));
require_once HAMBAKTECH_ROOT . '/core/autoload.php';

use HambakTech\Controllers\TelecomController;
use HambakTech\Core\Database;
use HambakTech\Services\AccountingService;
use HambakTech\Services\ServiceAvailabilityService;

$isCli = (php_sapi_name() === 'cli');

if (!$isCli) {
    $providedToken = (string)($_SERVER['HTTP_X_CRON_TOKEN'] ?? '');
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
    } catch (Throwable) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['success' => false, 'message' => 'Cron bootstrap error.']);
        exit(1);
    }
}

$limit = 50;
$days = 7;

if ($isCli) {
    foreach (array_slice($argv ?? [], 1) as $arg) {
        if (str_starts_with($arg, '--limit=')) {
            $limit = (int)substr($arg, 8);
        } elseif (str_starts_with($arg, '--days=')) {
            $days = (int)substr($arg, 7);
        }
    }
} else {
    if (isset($_GET['limit'])) {
        $limit = (int)$_GET['limit'];
    }
    if (isset($_GET['days'])) {
        $days = (int)$_GET['days'];
    }
}

try {
    $telecom = new TelecomController();
    $reconcileSummary = $telecom->cronPollAndReconcileTelecomOrders($limit, $days);

    $avail = new ServiceAvailabilityService(Database::getInstance());
    $monitorSummary = $avail->syncUlamadataAvailability(null);

    if (!$isCli) {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
    }
    echo json_encode([
        'success' => true,
        'reconciliation' => $reconcileSummary,
        'monitor' => $monitorSummary,
        'timestamp' => gmdate('c'),
    ]) . PHP_EOL;
} catch (Throwable $e) {
    if (!$isCli) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode(['success' => false, 'message' => 'Ulamadata monitor execution failed.']) . PHP_EOL;
    exit(1);
}
