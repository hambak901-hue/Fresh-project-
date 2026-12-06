<?php
/**
 * @file AccountingController.php
 * REST API Controller for HAMBAKTECH Integrated Business Management & Accounting (11 Modules).
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\AccountingService;
use Throwable;

class AccountingController
{
    private Database $db;
    private AccountingService $service;

    public function __construct()
    {
        $this->db = Database::getInstance();
        $this->service = new AccountingService($this->db);
    }

    private function authorizeAny(Request $request, array $acceptedPerms): array
    {
        $user = Auth::requireRole($request, Auth::CONSOLE_ROLES);
        if (($user['role'] ?? '') === 'superadmin') {
            return $user;
        }
        $perms = is_array($user['permissions'] ?? null) ? $user['permissions'] : [];
        if (in_array('*', $perms, true)) {
            return $user;
        }
        foreach ($acceptedPerms as $p) {
            if (in_array($p, $perms, true)) {
                return $user;
            }
        }
        Response::forbidden('Access denied. Missing required accounting permission (' . implode(' or ', $acceptedPerms) . ').');
        return $user;
    }

    private function authorizeSensitiveAdjustment(Request $request): array
    {
        $cfg = $this->service->getConfig();
        if (!empty($cfg['restrict_reversals_to_superadmin'])) {
            return Auth::requireSuperAdmin($request);
        }
        return $this->authorizeAny($request, ['accounting_adjust', 'accounting']);
    }

    private function authorizeConfigWrite(Request $request): array
    {
        $cfg = $this->service->getConfig();
        if (!empty($cfg['restrict_config_to_superadmin'])) {
            return Auth::requireSuperAdmin($request);
        }
        return $this->authorizeAny($request, ['accounting_config', 'accounting']);
    }

    // 1. Financial Overview Dashboard
    public function overview(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        try {
            $dateFrom = $request->query('date_from') ? (string)$request->query('date_from') : null;
            $dateTo = $request->query('date_to') ? (string)$request->query('date_to') : null;
            $data = $this->service->getOverview($dateFrom, $dateTo);
            Response::success($data);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    // 2. Manual/Full Website Transaction Sync & Report
    public function syncWebsite(Request $request): void
    {
        $this->authorizeAny($request, ['accounting']);
        try {
            $force = !empty($request->input('force', false));
            $res = $this->service->syncWebsiteTransactions($force);
            Response::success($res, 'Website transactions synchronized with accounting ledger.');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function websiteTransactions(Request $request): void
    {
        $this->authorizeAny($request, ['accounting']);
        try {
            $filters = [
                'date_from' => $request->query('date_from'),
                'date_to' => $request->query('date_to'),
                'entry_category' => $request->query('entry_category', 'all'),
                'service_domain' => $request->query('service_domain', 'all'),
                'search' => $request->query('search', ''),
                'limit' => $request->query('limit', 150),
            ];
            $data = $this->service->getWebsiteTransactionsReport($filters);
            Response::success($data);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    // 3. Customer Wallet & Liability Monitoring
    public function walletLiabilities(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'wallet']);
        try {
            $data = $this->service->getWalletLiabilitySummary();
            Response::success($data);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    // 4. Income & Expense Management
    public function listExpensesIncome(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'accounting_physical']);
        try {
            $data = $this->service->listExpensesIncome([
                'date_from' => $request->query('date_from'),
                'date_to' => $request->query('date_to'),
                'record_type' => $request->query('record_type', 'all'),
                'category' => $request->query('category', 'all'),
                'status' => $request->query('status', 'all'),
            ]);
            Response::success($data);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function createExpenseOrIncome(Request $request): void
    {
        $actor = $this->authorizeAny($request, ['accounting', 'accounting_physical']);
        try {
            $record = $this->service->createExpenseOrIncome($request->getBody(), $actor);
            Response::success(['record' => $record], 'Accounting voucher recorded successfully.', 201);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    public function voidExpenseOrIncome(Request $request, array $params): void
    {
        $actor = $this->authorizeSensitiveAdjustment($request);
        try {
            $id = (string)($params['id'] ?? '');
            $reason = (string)$request->input('reason', 'Voided by administrator');
            $record = $this->service->voidExpenseOrIncome($id, $reason, $actor);
            Response::success(['record' => $record], 'Voucher voided and reversed in ledger.');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    // 5. Physical Business Sales & Receptionist Records
    public function listPhysicalSales(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'accounting_physical']);
        try {
            $data = $this->service->listPhysicalSales([
                'date_from' => $request->query('date_from'),
                'date_to' => $request->query('date_to'),
                'service_category' => $request->query('service_category', 'all'),
                'payment_mode' => $request->query('payment_mode', 'all'),
                'status' => $request->query('status', 'all'),
                'search' => $request->query('search', ''),
            ]);
            Response::success($data);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function createPhysicalSale(Request $request): void
    {
        $actor = $this->authorizeAny($request, ['accounting', 'accounting_physical']);
        try {
            $sale = $this->service->createPhysicalSale($request->getBody(), $actor);
            Response::success(['sale' => $sale], 'Physical business sale recorded.', 201);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    public function voidPhysicalSale(Request $request, array $params): void
    {
        $actor = $this->authorizeSensitiveAdjustment($request);
        try {
            $id = (string)($params['id'] ?? '');
            $reason = (string)$request->input('reason', 'Voided by administrator');
            $sale = $this->service->voidPhysicalSale($id, $reason, $actor);
            Response::success(['sale' => $sale], 'Physical sale voided cleanly.');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    // 6. Inventory & Purchase Accounting
    public function inventoryOverview(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'accounting_physical', 'accounting_reconcile']);
        try {
            Response::success($this->service->getInventoryOverview());
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function saveInventoryItem(Request $request, array $params = []): void
    {
        $actor = $this->authorizeAny($request, ['accounting', 'accounting_reconcile']);
        try {
            $id = !empty($params['id']) ? (string)$params['id'] : null;
            $item = $this->service->saveInventoryItem($request->getBody(), $actor, $id);
            Response::success(['item' => $item], $id ? 'Inventory item updated.' : 'Inventory item created.', $id ? 200 : 201);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    public function recordInventoryMovement(Request $request): void
    {
        $actor = $this->authorizeAny($request, ['accounting', 'accounting_reconcile', 'accounting_physical']);
        try {
            $res = $this->service->recordInventoryPurchaseOrUsage($request->getBody(), $actor);
            Response::success($res, 'Inventory movement and cost entry recorded.', 201);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    // 7. Cash, POS & Bank Reconciliation
    public function listReconciliations(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'accounting_reconcile']);
        try {
            $data = $this->service->listReconciliations(
                $request->query('date_from') ? (string)$request->query('date_from') : null,
                $request->query('date_to') ? (string)$request->query('date_to') : null
            );
            Response::success($data);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function previewReconciliation(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'accounting_reconcile']);
        try {
            $date = (string)$request->query('date', $this->service->lagosNow()->format('Y-m-d'));
            $accountCode = (string)$request->query('account_code', 'CASH_DRAWER');
            Response::success($this->service->previewReconciliation($date, $accountCode));
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function submitReconciliation(Request $request): void
    {
        $actor = $this->authorizeAny($request, ['accounting', 'accounting_reconcile']);
        try {
            $rec = $this->service->submitReconciliation($request->getBody(), $actor);
            Response::success(['reconciliation' => $rec], 'Channel reconciliation saved.', 201);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    public function approveReconciliation(Request $request, array $params): void
    {
        $actor = $this->authorizeSensitiveAdjustment($request);
        try {
            $rec = $this->service->approveReconciliation((string)($params['id'] ?? ''), $actor);
            Response::success(['reconciliation' => $rec], 'Reconciliation approved.');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    // 8. Accounting Ledger & Export
    public function ledger(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'accounting_reconcile']);
        try {
            $data = $this->service->getLedger([
                'date_from' => $request->query('date_from'),
                'date_to' => $request->query('date_to'),
                'source_origin' => $request->query('source_origin', 'all'),
                'entry_category' => $request->query('entry_category', 'all'),
                'payment_channel' => $request->query('payment_channel', 'all'),
                'reconciliation_status' => $request->query('reconciliation_status', 'all'),
                'search' => $request->query('search', ''),
                'limit' => $request->query('limit', 250),
            ]);
            Response::success($data);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function exportLedgerCsv(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        try {
            $data = $this->service->getLedger([
                'date_from' => $request->query('date_from'),
                'date_to' => $request->query('date_to'),
                'source_origin' => $request->query('source_origin', 'all'),
                'entry_category' => $request->query('entry_category', 'all'),
                'payment_channel' => $request->query('payment_channel', 'all'),
                'reconciliation_status' => $request->query('reconciliation_status', 'all'),
                'search' => $request->query('search', ''),
                'limit' => 2000,
            ]);

            $filename = 'hambaktech_accounting_ledger_' . ($data['period']['date_from'] ?? date('Y-m-d')) . '_to_' . ($data['period']['date_to'] ?? date('Y-m-d')) . '.csv';
            header('Content-Type: text/csv; charset=utf-8');
            header('Content-Disposition: attachment; filename="' . $filename . '"');
            header('Cache-Control: no-store, no-cache, must-revalidate');

            $out = fopen('php://output', 'w');
            if ($out === false) {
                Response::error('Failed to open export stream.', 500);
            }
            fwrite($out, "\xEF\xBB\xBF");
            fputcsv($out, [
                'Entry Number',
                'Lagos Date/Time',
                'Origin',
                'Category',
                'Service Domain',
                'Title',
                'Reference',
                'Channel',
                'Account',
                'Gross (NGN)',
                'Revenue (NGN)',
                'Cost/COGS (NGN)',
                'Fee (NGN)',
                'Expense (NGN)',
                'Net Profit Impact (NGN)',
                'Wallet Liability Delta (NGN)',
                'Reconciliation',
                'Customer/Party',
                'Staff',
                'Reversed',
            ]);

            foreach ($data['entries'] as $row) {
                fputcsv($out, [
                    $row['entry_number'],
                    $row['occurred_lagos'],
                    $row['source_origin'],
                    $row['entry_category'],
                    $row['service_domain'],
                    $row['title'],
                    $row['reference'],
                    $row['payment_channel'],
                    $row['account_code'],
                    $row['gross_amount'],
                    $row['revenue_amount'],
                    $row['cost_amount'],
                    $row['fee_amount'],
                    $row['expense_amount'],
                    $row['net_profit_impact'],
                    $row['wallet_liability_delta'],
                    $row['reconciliation_status'],
                    $row['customer_name'],
                    $row['staff_name'],
                    (int)$row['is_reversed'] === 1 ? 'YES' : 'NO',
                ]);
            }
            fclose($out);
            exit;
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function reverseLedgerEntry(Request $request, array $params): void
    {
        $actor = $this->authorizeSensitiveAdjustment($request);
        try {
            $id = (string)($params['id'] ?? '');
            $reason = (string)$request->input('reason', 'Reversed by administrator');
            $res = $this->service->reverseLedgerEntry($id, $reason, $actor);
            Response::success($res, 'Accounting entry reversed cleanly.');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    // 9. Business Performance Analytics
    public function analytics(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        try {
            $data = $this->service->getAnalytics(
                $request->query('date_from') ? (string)$request->query('date_from') : null,
                $request->query('date_to') ? (string)$request->query('date_to') : null
            );
            Response::success($data);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    // 10. Automated Daily Email Reporting (Preview, Send Now, Logs)
    public function previewDailyReport(Request $request): void
    {
        $this->authorizeAny($request, ['accounting']);
        try {
            $date = $request->query('date') ? (string)$request->query('date') : null;
            $cutoff = $request->query('cutoff') ? (string)$request->query('cutoff') : null;
            $report = $this->service->buildDailyMiddayReport($date, $cutoff);
            Response::success([
                'report' => $report,
                'logs' => $this->service->getReportLogs(),
            ]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function sendDailyReportNow(Request $request): void
    {
        $actor = $this->authorizeConfigWrite($request);
        try {
            $override = $request->input('recipients', null);
            $recs = is_array($override) ? $override : (is_string($override) && trim($override) !== '' ? preg_split('/[\s,;]+/', $override) : null);
            $res = $this->service->dispatchDailyMiddayReport(true, 'manual:' . ($actor['email'] ?? $actor['id']), $recs);
            if (!empty($res['success'])) {
                Response::success($res, 'Daily accounting report email sent successfully.');
            } else {
                Response::error('Report email dispatch failed: ' . ($res['error'] ?? 'Unknown SMTP error'), 500, $res);
            }
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function reportLogs(Request $request): void
    {
        $this->authorizeAny($request, ['accounting']);
        try {
            Response::success(['logs' => $this->service->getReportLogs()]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    // 11. Accounting Configuration, Permissions & Accounts Opening Balances
    public function getConfig(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'accounting_config']);
        try {
            $cfg = $this->service->getConfig();
            // Do not leak raw cron secret to non-superadmin users
            $user = Auth::user($request);
            if (($user['role'] ?? '') !== 'superadmin') {
                unset($cfg['cron_secret_token']);
            }
            Response::success([
                'config' => $cfg,
                'accounts' => $this->service->getAccounts(),
            ]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function updateConfig(Request $request): void
    {
        $actor = $this->authorizeConfigWrite($request);
        try {
            $cfg = $this->service->updateConfig($request->getBody(), $actor);
            Response::success(['config' => $cfg], 'Accounting configuration updated.');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    public function updateAccount(Request $request, array $params): void
    {
        $actor = $this->authorizeConfigWrite($request);
        try {
            $code = (string)($params['code'] ?? '');
            $acc = $this->service->updateAccount($code, $request->getBody(), $actor);
            Response::success(['account' => $acc], 'Account settings updated.');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    public function reconciliationDiagnostics(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        try {
            $data = $this->service->diagnoseHistoricalAccountingReconciliation();
            Response::success($data);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    // =========================================================================
    // FULL RECONCILIATION (A–J) & CONTROLLED ACCOUNTING ADJUSTMENTS (PROMPT 2)
    // =========================================================================

    public function fullReconciliation(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        try {
            $recon = new \HambakTech\Services\AccountingReconciliationService();
            Response::success($recon->runFullReconciliationSuite());
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function validateIntegrity(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        try {
            $recon = new \HambakTech\Services\AccountingReconciliationService();
            Response::success($recon->validateAccountingIntegrity());
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function listAdjustments(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        try {
            $recon = new \HambakTech\Services\AccountingReconciliationService();
            $rows = $recon->listAdjustments([
                'status' => $request->query('status', ''),
                'adjustment_type' => $request->query('adjustment_type', ''),
                'original_reference' => $request->query('original_reference', ''),
            ]);
            Response::success(['adjustments' => $rows]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function adjustmentAuditLogs(Request $request, array $params): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        $id = trim((string)($params['id'] ?? $request->param('id', '')));
        if ($id === '') {
            Response::error('Adjustment ID is required.', 422);
            return;
        }
        try {
            $recon = new \HambakTech\Services\AccountingReconciliationService();
            Response::success(['logs' => $recon->getAdjustmentAuditHistory($id)]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function createAdjustment(Request $request): void
    {
        $actor = $this->authorizeConfigWrite($request);
        try {
            $payload = $request->getBody();
            $headerIdemp = trim((string)($request->getHeader('X-Idempotency-Key') ?? ''));
            if ($headerIdemp !== '' && empty($payload['idempotency_key'])) {
                $payload['idempotency_key'] = $headerIdemp;
            }
            $recon = new \HambakTech\Services\AccountingReconciliationService();
            $adj = $recon->createAdjustment($payload, $actor, $request->getIp());
            $status = !empty($adj['idempotent_replay']) ? 200 : 201;
            Response::success(['adjustment' => $adj], 'Controlled accounting adjustment recorded.', $status);
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function approveAdjustment(Request $request, array $params): void
    {
        $actor = $this->authorizeConfigWrite($request);
        $id = trim((string)($params['id'] ?? $request->param('id', '')));
        $note = trim((string)$request->input('note', ''));
        try {
            $recon = new \HambakTech\Services\AccountingReconciliationService();
            $adj = $recon->approveAdjustment($id, $note, $actor, $request->getIp());
            Response::success(['adjustment' => $adj], 'Accounting adjustment approved and logged.');
        } catch (\RuntimeException $e) {
            Response::error($e->getMessage(), 404);
        } catch (\DomainException $e) {
            Response::error($e->getMessage(), 409);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function rejectAdjustment(Request $request, array $params): void
    {
        $actor = $this->authorizeConfigWrite($request);
        $id = trim((string)($params['id'] ?? $request->param('id', '')));
        $reason = trim((string)$request->input('reason', ''));
        try {
            $recon = new \HambakTech\Services\AccountingReconciliationService();
            $adj = $recon->rejectAdjustment($id, $reason, $actor, $request->getIp());
            Response::success(['adjustment' => $adj], 'Accounting adjustment rejected.');
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (\RuntimeException $e) {
            Response::error($e->getMessage(), 404);
        } catch (\DomainException $e) {
            Response::error($e->getMessage(), 409);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function voidAdjustment(Request $request, array $params): void
    {
        $actor = $this->authorizeConfigWrite($request);
        $id = trim((string)($params['id'] ?? $request->param('id', '')));
        $reason = trim((string)$request->input('reason', ''));
        try {
            $recon = new \HambakTech\Services\AccountingReconciliationService();
            $adj = $recon->voidAdjustment($id, $reason, $actor, $request->getIp());
            Response::success(['adjustment' => $adj], 'Accounting adjustment voided and linked entry reversed.');
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (\RuntimeException $e) {
            Response::error($e->getMessage(), 404);
        } catch (\DomainException $e) {
            Response::error($e->getMessage(), 409);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    // =========================================================================
    // 13. BUSINESS INTELLIGENCE, SHORTAGE ALERTS, PERIODIC REPORTS & EXPORTS
    // =========================================================================

    public function biExecutive(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        try {
            $dateFrom = $request->query('date_from') ? (string)$request->query('date_from') : null;
            $dateTo = $request->query('date_to') ? (string)$request->query('date_to') : null;
            $bi = new \HambakTech\Services\AccountingBiService($this->db);
            Response::success($bi->getExecutiveSummary($dateFrom, $dateTo));
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function biServices(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        try {
            $dateFrom = $request->query('date_from') ? (string)$request->query('date_from') : null;
            $dateTo = $request->query('date_to') ? (string)$request->query('date_to') : null;
            $service = $request->query('service') ? trim((string)$request->query('service')) : null;
            $bi = new \HambakTech\Services\AccountingBiService($this->db);
            Response::success($bi->getServiceProfitability($dateFrom, $dateTo, $service));
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function biServiceTransactions(Request $request, array $params): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        try {
            $domain = trim((string)($params['domain'] ?? $request->param('domain', '')));
            if ($domain === '') {
                Response::error('Service domain is required.', 422);
                return;
            }
            $dateFrom = $request->query('date_from') ? (string)$request->query('date_from') : null;
            $dateTo = $request->query('date_to') ? (string)$request->query('date_to') : null;
            $page = max(1, (int)$request->query('page', 1));
            $limit = max(1, min(200, (int)$request->query('limit', 50)));
            $search = trim((string)$request->query('search', ''));
            $bi = new \HambakTech\Services\AccountingBiService($this->db);
            Response::success($bi->getServiceTransactionsDrilldown($domain, $dateFrom, $dateTo, $page, $limit, $search));
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function biProviders(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        try {
            $dateFrom = $request->query('date_from') ? (string)$request->query('date_from') : null;
            $dateTo = $request->query('date_to') ? (string)$request->query('date_to') : null;
            $bi = new \HambakTech\Services\AccountingBiService($this->db);
            Response::success($bi->getProviderPerformance($dateFrom, $dateTo));
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function biListAlerts(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'accounting_reconcile', 'reports']);
        try {
            $bi = new \HambakTech\Services\AccountingBiService($this->db);
            $alerts = $bi->listAlerts([
                'status' => $request->query('status') ? (string)$request->query('status') : null,
                'severity' => $request->query('severity') ? (string)$request->query('severity') : null,
            ]);
            Response::success(['alerts' => $alerts, 'count' => count($alerts)]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function biRunAlertScan(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'accounting_reconcile']);
        try {
            $persist = $request->input('persist', true) !== false;
            $bi = new \HambakTech\Services\AccountingBiService($this->db);
            $result = $bi->runShortageDetectionScan((bool)$persist);
            Response::success($result, 'Financial shortage detection scan completed.');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function biUpdateAlert(Request $request, array $params): void
    {
        $actor = $this->authorizeAny($request, ['accounting', 'accounting_reconcile']);
        $id = trim((string)($params['id'] ?? $request->param('id', '')));
        try {
            $bi = new \HambakTech\Services\AccountingBiService($this->db);
            $updated = $bi->updateAlertStatus($id, $request->getBody(), $actor);
            Response::success(['alert' => $updated], 'Financial alert updated.');
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (\RuntimeException $e) {
            Response::error($e->getMessage(), 404);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function biPeriodicReport(Request $request, array $params): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        $period = strtolower(trim((string)($params['period'] ?? $request->param('period', 'weekly'))));
        $anchorDate = $request->query('date') ? trim((string)$request->query('date')) : null;
        if ($anchorDate !== null && $anchorDate !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $anchorDate) !== 1) {
            Response::error('Invalid date parameter. Expected YYYY-MM-DD.', 422);
            return;
        }
        try {
            $bi = new \HambakTech\Services\AccountingBiService($this->db);
            Response::success($bi->buildPeriodicReport($period, $anchorDate ?: null));
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function biSendPeriodicReport(Request $request, array $params): void
    {
        $actor = $this->authorizeConfigWrite($request);
        $period = strtolower(trim((string)($params['period'] ?? $request->param('period', 'weekly'))));
        $force = (bool)$request->input('force', false);
        $anchorDate = $request->input('date') ? trim((string)$request->input('date')) : null;
        if ($anchorDate !== null && $anchorDate !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $anchorDate) !== 1) {
            Response::error('Invalid date parameter. Expected YYYY-MM-DD.', 422);
            return;
        }
        try {
            $triggeredBy = 'admin:' . (string)($actor['email'] ?? $actor['id'] ?? 'superadmin');
            $bi = new \HambakTech\Services\AccountingBiService($this->db);
            $result = $bi->dispatchPeriodicEmailReport($period, $force, $triggeredBy, $anchorDate ?: null);
            Response::success($result, !empty($result['skipped']) ? 'Report already sent for this period.' : 'Periodic report dispatched.');
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }

    public function biExport(Request $request): void
    {
        $this->authorizeAny($request, ['accounting', 'reports']);
        try {
            $dataset = strtolower(trim((string)$request->query('dataset', 'services')));
            $format = strtolower(trim((string)$request->query('format', 'csv')));
            if (!in_array($format, ['csv', 'xls'], true)) {
                Response::error('Invalid export format. Allowed: csv, xls.', 422);
                return;
            }
            $dateFrom = $request->query('date_from') ? (string)$request->query('date_from') : null;
            $dateTo = $request->query('date_to') ? (string)$request->query('date_to') : null;
            $bi = new \HambakTech\Services\AccountingBiService($this->db);
            $export = $bi->buildSafeExport($dataset, $dateFrom, $dateTo, $format);

            $safeFilename = preg_replace('/[^a-zA-Z0-9._-]/', '_', (string)$export['filename']);
            header('Content-Type: ' . $export['content_type']);
            header('Content-Disposition: attachment; filename="' . $safeFilename . '"');
            header('X-Content-Type-Options: nosniff');
            header('Cache-Control: no-store, no-cache, must-revalidate');
            echo $export['content'];
            exit;
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 400);
        }
    }
}
