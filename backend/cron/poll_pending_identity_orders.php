<?php
/**
 * @file poll_pending_identity_orders.php
 * Scheduled cPanel Cron Entry Point to poll pending provider-async additional identity orders
 * (NIN Validation, IPE Clearance, NIN Personalisation) against upstream webhook/status endpoints.
 *
 * CLI usage (recommended every 5–10 minutes in cPanel Cron Jobs):
 *   php /path/to/api/cron/poll_pending_identity_orders.php --limit=50 --days=14
 *
 * HTTP usage (strictly guarded by cron_secret_token via hash_equals):
 *   GET /api/cron/poll_pending_identity_orders.php?limit=50&days=14 (Header: X-Cron-Token)
 */

declare(strict_types=1);

define('HAMBAKTECH_ROOT', dirname(__DIR__));
require_once HAMBAKTECH_ROOT . '/core/autoload.php';

use HambakTech\Controllers\AdditionalServicesController;
use HambakTech\Core\Database;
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

$limit = 50;
$days = 14;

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
    $controller = new AdditionalServicesController();
    $summary = $controller->cronPollPendingOrders($limit, $days);
    if (!$isCli) {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
    }
    echo json_encode(['success' => true, 'data' => $summary]) . PHP_EOL;
} catch (Throwable $e) {
    if (!$isCli) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode(['success' => false, 'message' => 'Cron polling failed.']) . PHP_EOL;
    exit(1);
}
