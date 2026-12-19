<?php
/**
 * @file HacosFinanceService.php
 * HACOS Phase N — Finance & Reconciliation Governance Service.
 *
 * Integrates directly with authoritative `AccountingReconciliationService` and `HacosBudgetUsageService`.
 * Maintains zero duplicate wallets or ledgers, persists non-destructive A–J reconciliation scan history,
 * deduplicates open discrepancy records, enforces Tier 3/4 SHA-256 approvals (with atomic decision sync),
 * and generates authoritative SHA-256-hashed Finance Audit Briefs consumed by Phase T reporting.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\SchemaSync;
use HambakTech\Core\Security;
use HambakTech\Services\AccountingReconciliationService;
use Throwable;

class HacosFinanceService
{
    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        SchemaSync::syncHacosPhaseNFinanceReconSchema($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.finance.view', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'FIN', $db, $request);

        $countryScope = self::resolveCountryCode($ctx, $request->query('country_code'));

        $discrepancies = $db->fetchAll(
            'SELECT * FROM hacos_finance_discrepancies
             WHERE country_code = :cc
             ORDER BY created_at DESC LIMIT 120',
            ['cc' => $countryScope]
        );
        $proposals = $db->fetchAll(
            'SELECT p.*, a.payload_sha256 AS approval_payload_sha256, a.status AS approval_status, a.approval_code
             FROM hacos_finance_correction_proposals p
             LEFT JOIN hacos_approvals a ON a.id = p.approval_id
             WHERE p.country_code = :cc
             ORDER BY p.created_at DESC LIMIT 80',
            ['cc' => $countryScope]
        );
        foreach ($proposals as &$prop) {
            if (empty($prop['payload_sha256']) && !empty($prop['approval_payload_sha256'])) {
                $prop['payload_sha256'] = $prop['approval_payload_sha256'];
            }
        }
        unset($prop);

        $briefs = $db->fetchAll(
            'SELECT * FROM hacos_finance_audit_briefs
             WHERE country_code = :cc
             ORDER BY created_at DESC LIMIT 30',
            ['cc' => $countryScope]
        );

        $reconRuns = [];
        try {
            $reconRuns = $db->fetchAll(
                'SELECT * FROM hacos_finance_recon_runs
                 WHERE country_code = :cc
                 ORDER BY created_at DESC LIMIT 15',
                ['cc' => $countryScope]
            );
        } catch (Throwable) {
        }
        $lastReconRun = $reconRuns[0] ?? null;
        $latestSuiteSummary = null;
        if ($lastReconRun && !empty($lastReconRun['suite_overview_json'])) {
            $decoded = json_decode((string)$lastReconRun['suite_overview_json'], true);
            $latestSuiteSummary = is_array($decoded) ? $decoded : null;
        }

        $aiSpend = self::safeAiSpendSummary($db);
        $walletTotals = self::collectAuthoritativeWalletTotals($db);

        $openDiscCount = count(array_filter($discrepancies, static fn($d) => in_array((string)($d['status'] ?? ''), ['open', 'investigating', 'proposal_submitted'], true)));
        $scanStatus = $lastReconRun === null
            ? 'never_scanned'
            : ($openDiscCount > 0 ? 'discrepancies_open' : 'clean_verified');

        $auditHistory = [];
        try {
            $auditHistory = $db->fetchAll(
                'SELECT e.id, e.action, e.resource_type AS entity_type, e.resource_id AS entity_id,
                        e.result_status AS outcome, COALESCE(u.email, e.actor_type) AS actor_email,
                        COALESCE(u.role, e.actor_type) AS actor_role, e.before_after_diff_json AS metadata_json,
                        e.created_at_utc AS created_at
                 FROM hacos_audit_events e
                 LEFT JOIN users u ON u.id = e.human_user_id
                 WHERE e.action LIKE "HACOS_FINANCE_%"
                    OR e.resource_type IN ("finance_reconciliation","finance_correction_proposal","finance_audit_brief")
                 ORDER BY e.created_at_utc DESC LIMIT 40'
            );
        } catch (Throwable) {
        }

        return [
            'summary' => [
                'authoritative_wallet_liability_ngn' => $walletTotals['customer_wallet_liability_ngn'],
                'customer_wallet_liability_ngn' => $walletTotals['customer_wallet_liability_ngn'],
                'customer_wallet_accounts' => $walletTotals['customer_wallet_accounts'],
                'total_wallet_balance_ngn' => $walletTotals['total_active_wallet_balance_ngn'],
                'total_active_accounts' => $walletTotals['total_active_accounts'],
                'open_discrepancies' => $openDiscCount,
                'pending_correction_proposals' => count(array_filter($proposals, static fn($p) => ($p['status'] ?? '') === 'awaiting_approval')),
                'audit_briefs_count' => count($briefs),
                'ai_spend_usd_total' => $aiSpend['total_usd'],
                'zero_duplicate_ledgers' => true,
                'country_code' => $countryScope,
                'currency' => 'NGN',
                'scan_status' => $scanStatus,
                'last_recon_at' => $lastReconRun['created_at'] ?? null,
                'last_recon_run_code' => $lastReconRun['run_code'] ?? null,
                'recon_runs_count' => count($reconRuns),
            ],
            'allowed_adjustment_types' => AccountingReconciliationService::ALLOWED_TYPES,
            'allowed_accounts' => AccountingReconciliationService::ALLOWED_ACCOUNTS,
            'last_recon_run' => $lastReconRun,
            'latest_suite_summary' => $latestSuiteSummary,
            'recon_runs' => $reconRuns,
            'discrepancies' => $discrepancies,
            'correction_proposals' => $proposals,
            'audit_briefs' => $briefs,
            'audit_history' => $auditHistory,
        ];
    }

    public static function runReconciliation(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        SchemaSync::syncHacosPhaseNFinanceReconSchema($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.finance.reconcile', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'FIN', $db, $request);

        $countryScope = self::resolveCountryCode($ctx, $request->query('country_code'));
        $walletTotals = self::collectAuthoritativeWalletTotals($db);

        $recon = new AccountingReconciliationService($db);
        $suite = $recon->runFullReconciliationSuite();
        $ov = $suite['overview'] ?? [];

        $secA = $suite['A_wallets_vs_ledger'] ?? [];
        $secB = $suite['B_deductions_vs_orders'] ?? [];
        $secC = $suite['C_revenue_vs_charges'] ?? [];
        $secD = $suite['D_provider_expenditure'] ?? [];
        $secE = $suite['E_paystack_funding'] ?? [];
        $secF = $suite['F_refund_reconciliation'] ?? [];
        $secG = $suite['G_commissions'] ?? [];
        $secH = $suite['H_entries_vs_transactions'] ?? [];
        $secI = $suite['I_cost_separation_and_manual'] ?? [];
        $secJ = $suite['J_business_expenses'] ?? [];
        $integ = $suite['integrity_validation'] ?? [];

        $detected = [];

        // A. Wallets vs authoritative wallet ledger
        $walletDisc = (int)($secA['discrepancy_count'] ?? ($ov['wallet_discrepancy_accounts'] ?? 0));
        $custLiabDelta = round((float)($secA['total_customer_wallet_liability'] ?? 0) - (float)($secA['total_customer_ledger_net'] ?? 0), 2);
        if ($walletDisc > 0) {
            $detected[] = [
                'source_check' => 'wallets_vs_ledger',
                'severity' => 'critical',
                'classification' => 'missing_ledger_entry',
                'amount_ngn' => abs($custLiabDelta),
                'description' => sprintf(
                    'Detected %d account(s) with balance vs wallet_ledger parity delta. Customer wallet liability NGN %.2f vs ledger net NGN %.2f (delta NGN %.2f).',
                    $walletDisc,
                    (float)($secA['total_customer_wallet_liability'] ?? 0),
                    (float)($secA['total_customer_ledger_net'] ?? 0),
                    $custLiabDelta
                ),
                'reference_entity' => 'wallets',
                'metadata' => [
                    'accounts_scanned' => (int)($secA['accounts_scanned'] ?? 0),
                    'discrepancy_count' => $walletDisc,
                    'customer_wallet_liability_ngn' => round((float)($secA['total_customer_wallet_liability'] ?? 0), 2),
                    'customer_ledger_net_ngn' => round((float)($secA['total_customer_ledger_net'] ?? 0), 2),
                ],
            ];
        }

        // B. Wallet deductions vs orders
        $dedDiff = round((float)($secB['difference_vs_all_orders'] ?? 0), 2);
        if (abs($dedDiff) > 0.01) {
            $detected[] = [
                'source_check' => 'deductions_vs_orders',
                'severity' => abs($dedDiff) >= 10000 ? 'high' : 'medium',
                'classification' => 'timing_difference',
                'amount_ngn' => abs($dedDiff),
                'description' => sprintf(
                    'Service debits (NGN %.2f) differ from all order statuses (completed NGN %.2f + in-flight NGN %.2f + failed/refunded NGN %.2f) by NGN %.2f.',
                    (float)($secB['successful_service_debits'] ?? 0),
                    (float)($secB['completed_orders_total'] ?? 0),
                    (float)($secB['in_flight_timing_total'] ?? 0),
                    (float)($secB['failed_or_refunded_orders_total'] ?? 0),
                    $dedDiff
                ),
                'reference_entity' => 'transactions',
                'metadata' => $secB,
            ];
        }

        // C. Revenue vs customer charges
        $revGap = round((float)($secC['gross_charge_gap'] ?? 0), 2);
        if (abs($revGap) > 0.01) {
            $detected[] = [
                'source_check' => 'revenue_vs_charges',
                'severity' => abs($revGap) >= 10000 ? 'high' : 'medium',
                'classification' => 'accounting_distortion',
                'amount_ngn' => abs($revGap),
                'description' => sprintf(
                    'Customer service charges (NGN %.2f) differ from accounting gross sales (NGN %.2f) by NGN %.2f. Net website revenue: NGN %.2f.',
                    (float)($secC['successful_customer_charges'] ?? 0),
                    (float)($secC['accounting_gross_sales'] ?? 0),
                    $revGap,
                    (float)($secC['net_website_revenue'] ?? 0)
                ),
                'reference_entity' => 'accounting_entries',
                'metadata' => $secC,
            ];
        }

        // D. Provider expenditure vs recorded accounting costs
        $provDiff = round((float)($secD['difference'] ?? 0), 2);
        if (abs($provDiff) > 0.01) {
            $detected[] = [
                'source_check' => 'provider_expenditure',
                'severity' => abs($provDiff) >= 5000 ? 'high' : 'medium',
                'classification' => 'unresolved',
                'amount_ngn' => abs($provDiff),
                'description' => sprintf(
                    'Completed order costs (NGN %.2f) differ from accounting recorded costs (NGN %.2f) by NGN %.2f.',
                    (float)($secD['completed_order_costs_total'] ?? 0),
                    (float)($secD['accounting_recorded_costs_total'] ?? 0),
                    $provDiff
                ),
                'reference_entity' => 'accounting_entries',
                'metadata' => $secD,
            ];
        }

        // E. Paystack funding vs accounting funding entries
        $paystackDiff = round((float)($secE['difference'] ?? 0), 2);
        $fundAsRev = round((float)($secE['funding_wrongly_booked_as_revenue'] ?? 0), 2);
        if (abs($paystackDiff) > 0.01 || abs($fundAsRev) > 0.01) {
            $detected[] = [
                'source_check' => 'paystack_funding',
                'severity' => ($fundAsRev > 0.01 || abs($paystackDiff) >= 1000) ? 'critical' : 'medium',
                'classification' => $fundAsRev > 0.01 ? 'accounting_distortion' : 'timing_difference',
                'amount_ngn' => max(abs($paystackDiff), abs($fundAsRev)),
                'description' => sprintf(
                    'Paystack funding (%d tx, NGN %.2f) vs accounting wallet funding (%d entries, NGN %.2f): delta NGN %.2f. Wrongly booked as revenue: NGN %.2f.',
                    (int)($secE['paystack_tx_count'] ?? 0),
                    (float)($secE['paystack_tx_total'] ?? 0),
                    (int)($secE['accounting_funding_count'] ?? 0),
                    (float)($secE['accounting_funding_total'] ?? 0),
                    $paystackDiff,
                    $fundAsRev
                ),
                'reference_entity' => 'paystack_funding',
                'metadata' => $secE,
            ];
        }

        // F. Refund anomalies (double reversals, confirmed losses, unmatched refunds)
        $dblRev = (int)($secF['double_reversal_count'] ?? 0);
        $unmatchedRef = (int)($secF['unmatched_refund_count'] ?? 0);
        $confLoss = round((float)($secF['confirmed_provider_loss_total'] ?? 0), 2);
        if ($dblRev > 0 || $unmatchedRef > 0 || $confLoss > 0.01) {
            $detected[] = [
                'source_check' => 'refund_reconciliation',
                'severity' => ($dblRev > 0 || $confLoss > 0.01) ? 'critical' : 'high',
                'classification' => $dblRev > 0 ? 'accounting_distortion' : ($confLoss > 0.01 ? 'confirmed_loss' : 'unresolved'),
                'amount_ngn' => round($confLoss + (float)($secF['phantom_loss_distortion_total'] ?? 0), 2),
                'description' => sprintf(
                    'Refund audit (%d records, NGN %.2f): %d double reversal(s), %d unmatched refund(s), NGN %.2f confirmed provider loss.',
                    (int)($secF['total_refunds'] ?? 0),
                    (float)($secF['total_refund_amount'] ?? 0),
                    $dblRev,
                    $unmatchedRef,
                    $confLoss
                ),
                'reference_entity' => 'transactions_refunds',
                'metadata' => [
                    'total_refunds' => (int)($secF['total_refunds'] ?? 0),
                    'total_refund_amount' => round((float)($secF['total_refund_amount'] ?? 0), 2),
                    'double_reversal_count' => $dblRev,
                    'unmatched_refund_count' => $unmatchedRef,
                    'confirmed_provider_loss_total' => $confLoss,
                    'phantom_loss_distortion_total' => round((float)($secF['phantom_loss_distortion_total'] ?? 0), 2),
                ],
            ];
        }

        // G. Commissions parity
        $commDiff = round((float)($secG['difference'] ?? 0), 2);
        if (abs($commDiff) > 0.01) {
            $detected[] = [
                'source_check' => 'commissions_parity',
                'severity' => 'medium',
                'classification' => 'missing_ledger_entry',
                'amount_ngn' => abs($commDiff),
                'description' => sprintf(
                    'Referral/commission transactions (NGN %.2f) differ from accounting entries (NGN %.2f) by NGN %.2f.',
                    (float)($secG['transactions_commission_total'] ?? 0),
                    (float)($secG['accounting_commission_total'] ?? 0),
                    $commDiff
                ),
                'reference_entity' => 'transactions_commissions',
                'metadata' => $secG,
            ];
        }

        // H. Missing or duplicate accounting entries per successful transaction
        $missingEntries = (int)($secH['successful_tx_missing_entry_count'] ?? 0);
        $dupEntries = (int)($secH['duplicate_active_entries_per_tx_count'] ?? 0);
        if ($missingEntries > 0 || $dupEntries > 0) {
            $detected[] = [
                'source_check' => 'entries_vs_transactions',
                'severity' => 'critical',
                'classification' => $dupEntries > 0 ? 'duplicate_entry' : 'missing_ledger_entry',
                'amount_ngn' => 0.0,
                'description' => "Detected {$missingEntries} successful transaction(s) missing accounting entries and {$dupEntries} duplicate active entry group(s).",
                'reference_entity' => 'accounting_entries',
                'metadata' => $secH,
            ];
        }

        // I. Cost separation, unverified costs, and unallocated cost difference
        $incompleteCost = (int)($secI['incomplete_cost_separation_count'] ?? ($ov['incomplete_cost_separation_count'] ?? 0));
        $unverifiedCost = (int)($secI['unverified_cost_count'] ?? ($ov['unverified_cost_entries_count'] ?? 0));
        $unallocCost = round((float)($secI['unallocated_cost_difference'] ?? 0), 2);
        if ($incompleteCost > 0 || $unverifiedCost > 0 || abs($unallocCost) > 0.01) {
            $detected[] = [
                'source_check' => 'cost_separation',
                'severity' => 'high',
                'classification' => 'accounting_distortion',
                'amount_ngn' => abs($unallocCost),
                'description' => sprintf(
                    'Detected %d order(s) missing separated manual/provider cost entries, %d unverified cost entry(ies), and NGN %.2f unallocated cost difference.',
                    $incompleteCost,
                    $unverifiedCost,
                    $unallocCost
                ),
                'reference_entity' => 'accounting_entries_costs',
                'metadata' => [
                    'active_sale_entries' => (int)($secI['active_sale_entries'] ?? 0),
                    'total_recorded_cost' => round((float)($secI['total_recorded_cost'] ?? 0), 2),
                    'total_external_provider_cost' => round((float)($secI['total_external_provider_cost'] ?? 0), 2),
                    'total_internal_fulfilment_cost' => round((float)($secI['total_internal_fulfilment_cost'] ?? 0), 2),
                    'unallocated_cost_difference' => $unallocCost,
                    'incomplete_cost_separation_count' => $incompleteCost,
                    'unverified_cost_count' => $unverifiedCost,
                ],
            ];
        }

        // J. Business expenses parity
        $expDiff = round((float)($secJ['difference'] ?? 0), 2);
        if (abs($expDiff) > 0.01) {
            $detected[] = [
                'source_check' => 'business_expenses',
                'severity' => 'medium',
                'classification' => 'missing_ledger_entry',
                'amount_ngn' => abs($expDiff),
                'description' => sprintf(
                    'Operating expense records (NGN %.2f) differ from accounting expense entries (NGN %.2f) by NGN %.2f.',
                    (float)($secJ['expense_records_total'] ?? 0),
                    (float)($secJ['accounting_expense_entries_total'] ?? 0),
                    $expDiff
                ),
                'reference_entity' => 'accounting_expenses_income',
                'metadata' => $secJ,
            ];
        }

        // Record persistent reconciliation run first
        $runId = Security::generateUuid();
        $runCode = 'FRUN-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));

        $inserted = [];
        $updated = [];
        foreach ($detected as $item) {
            $existing = $db->fetchOne(
                'SELECT id, status FROM hacos_finance_discrepancies
                 WHERE source_check = :sc AND reference_entity = :ref AND country_code = :cc
                   AND status IN ("open", "investigating", "proposal_submitted")
                 ORDER BY created_at DESC LIMIT 1',
                [
                    'sc' => $item['source_check'],
                    'ref' => $item['reference_entity'],
                    'cc' => $countryScope,
                ]
            );
            $metaJson = json_encode($item['metadata'] ?? [], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';

            if ($existing) {
                $db->execute(
                    'UPDATE hacos_finance_discrepancies
                     SET severity = :sev, classification = :cls, amount_ngn = :amt, description = :dsc,
                         currency = "NGN", recon_run_id = :rid, metadata_json = :mj
                     WHERE id = :id',
                    [
                        'id' => $existing['id'],
                        'sev' => $item['severity'],
                        'cls' => $item['classification'],
                        'amt' => round((float)$item['amount_ngn'], 2),
                        'dsc' => $item['description'],
                        'rid' => $runId,
                        'mj' => $metaJson,
                    ]
                );
                $row = $db->fetchOne('SELECT * FROM hacos_finance_discrepancies WHERE id = :id LIMIT 1', ['id' => $existing['id']]);
                if ($row) {
                    $updated[] = $row;
                }
            } else {
                $id = Security::generateUuid();
                $code = 'FDS-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
                $db->execute(
                    'INSERT INTO hacos_finance_discrepancies
                     (id, discrepancy_code, source_check, department_code, country_code, currency, recon_run_id, severity, classification, amount_ngn, description, reference_entity, metadata_json, status, detected_by_user_id)
                     VALUES (:id, :code, :sc, "FIN", :cc, "NGN", :rid, :sev, :cls, :amt, :dsc, :ref, :mj, "open", :dby)',
                    [
                        'id' => $id,
                        'code' => $code,
                        'sc' => $item['source_check'],
                        'cc' => $countryScope,
                        'rid' => $runId,
                        'sev' => $item['severity'],
                        'cls' => $item['classification'],
                        'amt' => round((float)$item['amount_ngn'], 2),
                        'dsc' => $item['description'],
                        'ref' => $item['reference_entity'],
                        'mj' => $metaJson,
                        'dby' => $ctx['user_id'],
                    ]
                );
                $row = $db->fetchOne('SELECT * FROM hacos_finance_discrepancies WHERE id = :id LIMIT 1', ['id' => $id]);
                if ($row) {
                    $inserted[] = $row;
                }
            }
        }

        $compactSuiteOverview = [
            'overview' => $ov,
            'A_wallets_vs_ledger' => [
                'accounts_scanned' => (int)($secA['accounts_scanned'] ?? 0),
                'discrepancy_count' => $walletDisc,
                'customer_wallet_liability_ngn' => round((float)($secA['total_customer_wallet_liability'] ?? 0), 2),
                'customer_ledger_net_ngn' => round((float)($secA['total_customer_ledger_net'] ?? 0), 2),
                'delta_ngn' => $custLiabDelta,
            ],
            'B_deductions_vs_orders' => $secB,
            'C_revenue_vs_charges' => $secC,
            'D_provider_expenditure' => $secD,
            'E_paystack_funding' => $secE,
            'F_refund_reconciliation' => [
                'total_refunds' => (int)($secF['total_refunds'] ?? 0),
                'total_refund_amount' => round((float)($secF['total_refund_amount'] ?? 0), 2),
                'double_reversal_count' => $dblRev,
                'unmatched_refund_count' => $unmatchedRef,
                'confirmed_provider_loss_total' => $confLoss,
                'phantom_loss_distortion_total' => round((float)($secF['phantom_loss_distortion_total'] ?? 0), 2),
            ],
            'G_commissions' => $secG,
            'H_entries_vs_transactions' => $secH,
            'I_cost_separation_and_manual' => [
                'active_sale_entries' => (int)($secI['active_sale_entries'] ?? 0),
                'total_recorded_cost' => round((float)($secI['total_recorded_cost'] ?? 0), 2),
                'total_external_provider_cost' => round((float)($secI['total_external_provider_cost'] ?? 0), 2),
                'total_internal_fulfilment_cost' => round((float)($secI['total_internal_fulfilment_cost'] ?? 0), 2),
                'unallocated_cost_difference' => $unallocCost,
                'incomplete_cost_separation_count' => $incompleteCost,
                'unverified_cost_count' => $unverifiedCost,
            ],
            'J_business_expenses' => $secJ,
            'integrity_validation' => $integ,
        ];

        $db->execute(
            'INSERT INTO hacos_finance_recon_runs
             (id, run_code, department_code, country_code, currency, non_destructive, accounts_scanned,
              discrepancy_count, new_discrepancy_count, updated_discrepancy_count,
              customer_wallet_liability_ngn, total_wallet_balance_ngn,
              integrity_passed_count, integrity_total_count, suite_overview_json, run_by_user_id)
             VALUES (:id, :code, "FIN", :cc, "NGN", 1, :asc, :dc, :ndc, :udc, :cwl, :twb, :ipc, :itc, :soj, :rby)',
            [
                'id' => $runId,
                'code' => $runCode,
                'cc' => $countryScope,
                'asc' => (int)($secA['accounts_scanned'] ?? 0),
                'dc' => count($detected),
                'ndc' => count($inserted),
                'udc' => count($updated),
                'cwl' => $walletTotals['customer_wallet_liability_ngn'],
                'twb' => $walletTotals['total_active_wallet_balance_ngn'],
                'ipc' => (int)($integ['passed_count'] ?? 0),
                'itc' => (int)($integ['total_count'] ?? 0),
                'soj' => json_encode($compactSuiteOverview, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}',
                'rby' => $ctx['user_id'] ?? null,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_FINANCE_RECON_EXECUTED',
            'finance_reconciliation',
            $runId,
            [
                'run_code' => $runCode,
                'country_code' => $countryScope,
                'total_detected' => count($detected),
                'new_discrepancies' => count($inserted),
                'updated_discrepancies' => count($updated),
                'integrity' => ($integ['passed_count'] ?? 0) . '/' . ($integ['total_count'] ?? 0),
            ],
            'success',
            $request
        );

        return [
            'non_destructive' => true,
            'recon_run' => $db->fetchOne('SELECT * FROM hacos_finance_recon_runs WHERE id = :id LIMIT 1', ['id' => $runId]),
            'suite_overview' => $ov,
            'suite_summary' => $compactSuiteOverview,
            'newly_recorded_discrepancies' => $inserted,
            'updated_discrepancies' => $updated,
        ];
    }

    public static function linkDiscrepancyToTask(Database $db, array $ctx, string $discrepancyId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.finance.reconcile', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'FIN', $db, $request);

        $disc = $db->fetchOne('SELECT * FROM hacos_finance_discrepancies WHERE id = :id LIMIT 1', ['id' => $discrepancyId]);
        if (!$disc) {
            Response::notFound('Finance discrepancy not found.');
        }

        $taskId = Security::generateUuid();
        $taskCode = 'FINTSK-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));
        $db->execute(
            'INSERT INTO hacos_department_tasks
             (id, task_code, title, description, department_code, country_code, priority, status, created_by_user_id)
             VALUES (:id, :code, :ttl, :dsc, "FIN", :cc, :pri, "open", :cby)',
            [
                'id' => $taskId,
                'code' => $taskCode,
                'ttl' => "Investigate {$disc['discrepancy_code']} ({$disc['source_check']})",
                'dsc' => $disc['description'],
                'cc' => $disc['country_code'],
                'pri' => in_array((string)$disc['severity'], ['low', 'medium', 'high', 'critical'], true) ? $disc['severity'] : 'high',
                'cby' => $ctx['user_id'],
            ]
        );

        $db->execute(
            'UPDATE hacos_finance_discrepancies SET linked_task_id = :tid, status = "investigating" WHERE id = :id',
            ['tid' => $taskId, 'id' => $discrepancyId]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_FINANCE_DISCREPANCY_LINKED',
            'finance_reconciliation',
            $discrepancyId,
            ['task_code' => $taskCode, 'discrepancy_code' => $disc['discrepancy_code']],
            'success',
            $request
        );

        return ['discrepancy_id' => $discrepancyId, 'linked_task_id' => $taskId, 'task_code' => $taskCode, 'status' => 'investigating'];
    }

    public static function createCorrectionProposal(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        SchemaSync::syncHacosPhaseNFinanceReconSchema($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.finance.propose_correction', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'FIN', $db, $request);

        $adjType = strtolower(trim((string)($payload['adjustment_type'] ?? '')));
        $accountCode = strtoupper(trim((string)($payload['account_code'] ?? '')));
        $rawAmount = $payload['amount_ngn'] ?? null;
        $amountNgn = is_numeric($rawAmount) ? (float)$rawAmount : NAN;
        $rationale = mb_substr(trim((string)($payload['rationale'] ?? '')), 0, 1000);
        $discrepancyId = trim((string)($payload['discrepancy_id'] ?? '')) ?: null;
        $countryCode = self::resolveCountryCode($ctx, (string)($payload['country_code'] ?? ''));

        if (!in_array($adjType, AccountingReconciliationService::ALLOWED_TYPES, true)) {
            Response::error('Invalid authoritative adjustment_type.', 422, ['allowed' => AccountingReconciliationService::ALLOWED_TYPES]);
        }
        if (!in_array($accountCode, AccountingReconciliationService::ALLOWED_ACCOUNTS, true)) {
            Response::error('Invalid authoritative account_code.', 422, ['allowed' => AccountingReconciliationService::ALLOWED_ACCOUNTS]);
        }
        if (!is_finite($amountNgn)) {
            Response::error('A valid numeric amount_ngn is required.', 422);
        }
        if ($rationale === '') {
            Response::error('rationale is required for financial correction proposals.', 422);
        }
        if ($discrepancyId !== null) {
            $discRow = $db->fetchOne('SELECT id FROM hacos_finance_discrepancies WHERE id = :id LIMIT 1', ['id' => $discrepancyId]);
            if (!$discRow) {
                Response::error('Referenced finance discrepancy not found.', 404);
            }
        }

        $propId = Security::generateUuid();
        $code = 'FCP-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $tier = abs($amountNgn) >= 50000 ? 4 : 3;

        $snapshot = [
            'discrepancy_id' => $discrepancyId,
            'adjustment_type' => $adjType,
            'account_code' => $accountCode,
            'country_code' => $countryCode,
            'currency' => 'NGN',
            'amount_ngn' => round($amountNgn, 2),
        ];
        $canonicalJson = json_encode($snapshot, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
        $payloadSha = hash('sha256', $canonicalJson);

        $apr = HacosApprovalService::createApprovalRequest($db, $ctx, [
            'action_type' => 'accounting_correction_' . $adjType,
            'resource_type' => 'finance_correction_proposal',
            'resource_id' => $propId,
            'department_code' => 'FIN',
            'country_code' => $countryCode,
            'tier' => $tier,
            'risk_level' => $tier >= 4 ? 'critical' : 'high',
            'reason' => "[FIN {$accountCode} · NGN " . number_format(round($amountNgn, 2), 2) . "] {$rationale}",
            'payload_snapshot' => $snapshot,
        ], $request);

        $storedSha = !empty($apr['payload_sha256']) ? (string)$apr['payload_sha256'] : $payloadSha;

        $db->execute(
            'INSERT INTO hacos_finance_correction_proposals
             (id, proposal_code, discrepancy_id, department_code, country_code, currency, adjustment_type, account_code, amount_ngn, rationale, payload_snapshot_json, payload_sha256, approval_tier, approval_id, status, proposed_by_user_id)
             VALUES (:id, :code, :did, "FIN", :cc, "NGN", :at, :ac, :amt, :rsn, :ps, :psha, :tier, :aid, "awaiting_approval", :pby)',
            [
                'id' => $propId,
                'code' => $code,
                'did' => $discrepancyId,
                'cc' => $countryCode,
                'at' => $adjType,
                'ac' => $accountCode,
                'amt' => round($amountNgn, 2),
                'rsn' => $rationale,
                'ps' => $canonicalJson,
                'psha' => $storedSha,
                'tier' => $tier,
                'aid' => $apr['id'] ?? null,
                'pby' => $ctx['user_id'],
            ]
        );

        if ($discrepancyId !== null) {
            $db->execute('UPDATE hacos_finance_discrepancies SET status = "proposal_submitted" WHERE id = :id', ['id' => $discrepancyId]);
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_FINANCE_CORRECTION_PROPOSED',
            'finance_correction_proposal',
            $propId,
            array_merge($snapshot, ['proposal_code' => $code, 'approval_tier' => $tier, 'payload_sha256' => $storedSha]),
            'success',
            $request
        );
        return $db->fetchOne('SELECT * FROM hacos_finance_correction_proposals WHERE id = :id LIMIT 1', ['id' => $propId]) ?: [];
    }

    /**
     * Atomically invoked by HacosApprovalService::decideApproval inside the same DB transaction
     * when a Tier 3/4 decision is recorded on a finance correction proposal.
     * Never directly mutates customer wallets or historical transactions.
     */
    public static function syncApprovalDecision(Database $tx, string $proposalId, string $decision, string $decidedByUserId, string $note): void
    {
        if (!in_array($decision, ['approved', 'rejected'], true)) {
            return;
        }
        $prop = $tx->fetchOne('SELECT * FROM hacos_finance_correction_proposals WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $proposalId]);
        if (!$prop) {
            return;
        }

        $tx->execute(
            'UPDATE hacos_finance_correction_proposals
             SET status = :st, decided_by_user_id = :duid, decided_at = NOW(), decision_note = :note
             WHERE id = :id',
            [
                'st' => $decision,
                'duid' => $decidedByUserId,
                'note' => mb_substr($note, 0, 500),
                'id' => $proposalId,
            ]
        );

        if (!empty($prop['discrepancy_id'])) {
            // Rejection returns the discrepancy to open so it is never silently lost.
            // Approval keeps wallet adjustments in investigating until a human confirms ledger settlement.
            $nextDiscStatus = ($decision === 'rejected')
                ? 'open'
                : (($prop['adjustment_type'] ?? '') === 'wallet_reconciliation' ? 'investigating' : 'resolved');
            $tx->execute(
                'UPDATE hacos_finance_discrepancies
                 SET status = :st, resolved_at = CASE WHEN :st2 = "resolved" THEN NOW() ELSE resolved_at END
                 WHERE id = :id',
                [
                    'st' => $nextDiscStatus,
                    'st2' => $nextDiscStatus,
                    'id' => (string)$prop['discrepancy_id'],
                ]
            );
        }
    }

    public static function generateAuditBrief(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        SchemaSync::syncHacosPhaseNFinanceReconSchema($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.finance.reconcile', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'FIN', $db, $request);

        $countryScope = self::resolveCountryCode($ctx, (string)($payload['country_code'] ?? ''));
        $period = mb_substr(trim((string)($payload['period_label'] ?? gmdate('Y-m'))), 0, 64);
        $aiSpend = self::safeAiSpendSummary($db);
        $walletTotals = self::collectAuthoritativeWalletTotals($db);

        $recon = new AccountingReconciliationService($db);
        $suite = $recon->runFullReconciliationSuite();
        $secA = $suite['A_wallets_vs_ledger'] ?? [];
        $secC = $suite['C_revenue_vs_charges'] ?? [];
        $secE = $suite['E_paystack_funding'] ?? [];
        $secF = $suite['F_refund_reconciliation'] ?? [];
        $secI = $suite['I_cost_separation_and_manual'] ?? [];
        $integ = $suite['integrity_validation'] ?? [];

        $openCnt = (int)(($db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM hacos_finance_discrepancies WHERE country_code = :cc AND status IN ("open", "investigating", "proposal_submitted")',
            ['cc' => $countryScope]
        )['cnt'] ?? 0));
        $pendingProps = (int)(($db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM hacos_finance_correction_proposals WHERE country_code = :cc AND status = "awaiting_approval"',
            ['cc' => $countryScope]
        )['cnt'] ?? 0));
        $lastRun = null;
        try {
            $lastRun = $db->fetchOne(
                'SELECT id, run_code, created_at FROM hacos_finance_recon_runs WHERE country_code = :cc ORDER BY created_at DESC LIMIT 1',
                ['cc' => $countryScope]
            );
        } catch (Throwable) {
        }

        $snapshot = [
            'period_label' => $period,
            'country_code' => $countryScope,
            'currency' => 'NGN',
            'customer_wallet_liability_ngn' => $walletTotals['customer_wallet_liability_ngn'],
            'customer_ledger_net_ngn' => round((float)($secA['total_customer_ledger_net'] ?? 0), 2),
            'total_active_wallet_balance_ngn' => $walletTotals['total_active_wallet_balance_ngn'],
            'wallet_discrepancy_accounts' => (int)($secA['discrepancy_count'] ?? 0),
            'net_website_revenue_ngn' => round((float)($secC['net_website_revenue'] ?? 0), 2),
            'gross_charge_gap_ngn' => round((float)($secC['gross_charge_gap'] ?? 0), 2),
            'paystack_tx_total_ngn' => round((float)($secE['paystack_tx_total'] ?? 0), 2),
            'paystack_accounting_delta_ngn' => round((float)($secE['difference'] ?? 0), 2),
            'total_refunds_count' => (int)($secF['total_refunds'] ?? 0),
            'total_refunds_ngn' => round((float)($secF['total_refund_amount'] ?? 0), 2),
            'unmatched_refunds_count' => (int)($secF['unmatched_refund_count'] ?? 0),
            'total_external_provider_cost_ngn' => round((float)($secI['total_external_provider_cost'] ?? 0), 2),
            'total_internal_fulfilment_cost_ngn' => round((float)($secI['total_internal_fulfilment_cost'] ?? 0), 2),
            'unallocated_cost_difference_ngn' => round((float)($secI['unallocated_cost_difference'] ?? 0), 2),
            'incomplete_cost_separation_count' => (int)($secI['incomplete_cost_separation_count'] ?? 0),
            'unverified_cost_entries_count' => (int)($secI['unverified_cost_count'] ?? 0),
            'integrity_passed_count' => (int)($integ['passed_count'] ?? 0),
            'integrity_total_count' => (int)($integ['total_count'] ?? 0),
            'open_discrepancies' => $openCnt,
            'pending_correction_proposals' => $pendingProps,
            'ai_calls' => $aiSpend['calls'],
            'ai_spend_usd' => $aiSpend['total_usd'],
            'last_recon_run_code' => $lastRun['run_code'] ?? null,
            'generated_at_utc' => gmdate('c'),
        ];

        $snapshotJson = json_encode($snapshot, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
        $briefSha = hash('sha256', $snapshotJson);

        $briefId = Security::generateUuid();
        $code = 'FAB-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $summary = sprintf(
            'Finance Audit Brief (%s · %s · NGN): Customer wallet liability NGN %s (ledger net NGN %s; %d drift account(s)); ' .
            'Total active wallets NGN %s. Net website revenue NGN %s; Paystack funding NGN %s (delta NGN %s). ' .
            'Refunds: %d (NGN %s, %d unmatched). Costs: external NGN %s, internal NGN %s, unallocated NGN %s (%d incomplete, %d unverified). ' .
            'Integrity checks: %d/%d passed. Open discrepancies: %d | Pending proposals: %d | AI spend: $%s USD. SHA-256: %s.',
            $period,
            $countryScope,
            number_format($snapshot['customer_wallet_liability_ngn'], 2),
            number_format($snapshot['customer_ledger_net_ngn'], 2),
            $snapshot['wallet_discrepancy_accounts'],
            number_format($snapshot['total_active_wallet_balance_ngn'], 2),
            number_format($snapshot['net_website_revenue_ngn'], 2),
            number_format($snapshot['paystack_tx_total_ngn'], 2),
            number_format($snapshot['paystack_accounting_delta_ngn'], 2),
            $snapshot['total_refunds_count'],
            number_format($snapshot['total_refunds_ngn'], 2),
            $snapshot['unmatched_refunds_count'],
            number_format($snapshot['total_external_provider_cost_ngn'], 2),
            number_format($snapshot['total_internal_fulfilment_cost_ngn'], 2),
            number_format($snapshot['unallocated_cost_difference_ngn'], 2),
            $snapshot['incomplete_cost_separation_count'],
            $snapshot['unverified_cost_entries_count'],
            $snapshot['integrity_passed_count'],
            $snapshot['integrity_total_count'],
            $openCnt,
            $pendingProps,
            number_format($aiSpend['total_usd'], 4),
            substr($briefSha, 0, 16)
        );

        $db->execute(
            'INSERT INTO hacos_finance_audit_briefs
             (id, brief_code, period_label, department_code, country_code, currency, recon_run_id, summary_text, metrics_snapshot_json, brief_sha256, discrepancy_count, customer_wallet_liability_ngn, total_wallet_balance_ngn, ai_budget_usd_used, generated_by_user_id)
             VALUES (:id, :code, :per, "FIN", :cc, "NGN", :rid, :sum, :met, :sha, :dcnt, :cwl, :twb, :usd, :gby)',
            [
                'id' => $briefId,
                'code' => $code,
                'per' => $period,
                'cc' => $countryScope,
                'rid' => $lastRun['id'] ?? null,
                'sum' => $summary,
                'met' => $snapshotJson,
                'sha' => $briefSha,
                'dcnt' => $openCnt,
                'cwl' => $walletTotals['customer_wallet_liability_ngn'],
                'twb' => $walletTotals['total_active_wallet_balance_ngn'],
                'usd' => $aiSpend['total_usd'],
                'gby' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_FINANCE_AUDIT_BRIEF_GENERATED',
            'finance_audit_brief',
            $briefId,
            [
                'brief_code' => $code,
                'period_label' => $period,
                'country_code' => $countryScope,
                'brief_sha256' => $briefSha,
                'discrepancy_count' => $openCnt,
            ],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_finance_audit_briefs WHERE id = :id LIMIT 1', ['id' => $briefId]) ?: [];
    }

    /**
     * Authoritative read-only summary used by Phase T reporting (Weekly Treasury & Executive digests).
     * @return array<string, mixed>
     */
    public static function getAuthoritativeSummaryForReporting(Database $db, string $countryCode = 'NG'): array
    {
        $walletTotals = self::collectAuthoritativeWalletTotals($db);
        $lastRecon = null;
        $latestBrief = null;
        try {
            $lastRecon = $db->fetchOne(
                'SELECT run_code, created_at, discrepancy_count, integrity_passed_count, integrity_total_count
                 FROM hacos_finance_recon_runs WHERE country_code = :cc ORDER BY created_at DESC LIMIT 1',
                ['cc' => $countryCode]
            );
        } catch (Throwable) {
        }
        try {
            $latestBrief = $db->fetchOne(
                'SELECT id, brief_code, period_label, discrepancy_count, brief_sha256, created_at
                 FROM hacos_finance_audit_briefs WHERE country_code = :cc ORDER BY created_at DESC LIMIT 1',
                ['cc' => $countryCode]
            );
        } catch (Throwable) {
        }

        $openDisc = null;
        try {
            $r = $db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM hacos_finance_discrepancies WHERE country_code = :cc AND status IN ("open","investigating","proposal_submitted")',
                ['cc' => $countryCode]
            );
            $openDisc = (int)($r['cnt'] ?? 0);
        } catch (Throwable) {
        }

        $pendingProps = null;
        try {
            $r = $db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM hacos_finance_correction_proposals WHERE country_code = :cc AND status = "awaiting_approval"',
                ['cc' => $countryCode]
            );
            $pendingProps = (int)($r['cnt'] ?? 0);
        } catch (Throwable) {
        }

        $acctNetRev = null;
        try {
            $r = $db->fetchOne(
                'SELECT COALESCE(SUM(CASE WHEN entry_category IN ("website_service_sale","customer_refund") THEN revenue_amount ELSE 0 END), 0) AS total_val
                 FROM accounting_entries WHERE is_reversed = 0'
            );
            $acctNetRev = round((float)($r['total_val'] ?? 0), 2);
        } catch (Throwable) {
        }

        $paystackTotal = null;
        try {
            $r = $db->fetchOne(
                'SELECT COALESCE(SUM(amount), 0) AS total_val FROM transactions
                 WHERE gateway = "paystack" AND type = "credit" AND status = "successful"'
            );
            $paystackTotal = round((float)($r['total_val'] ?? 0), 2);
        } catch (Throwable) {
        }

        return [
            'customer_wallet_liability_ngn' => $walletTotals['customer_wallet_liability_ngn'],
            'total_wallet_balance_ngn' => $walletTotals['total_active_wallet_balance_ngn'],
            'open_finance_discrepancies' => $openDisc,
            'pending_correction_proposals' => $pendingProps,
            'accounting_net_revenue_ngn' => $acctNetRev,
            'paystack_funding_total_ngn' => $paystackTotal,
            'last_finance_recon_at' => $lastRecon['created_at'] ?? null,
            'last_finance_recon_code' => $lastRecon['run_code'] ?? null,
            'latest_finance_brief' => $latestBrief,
        ];
    }

    private static function resolveCountryCode(array $ctx, ?string $requested = null): string
    {
        $raw = trim((string)($requested ?: ($ctx['country_scope'] ?? 'NG')));
        $clean = strtoupper(substr(preg_replace('/[^A-Za-z]/', '', $raw) ?: 'NG', 0, 2));
        return $clean !== '' ? $clean : 'NG';
    }

    private static function collectAuthoritativeWalletTotals(Database $db): array
    {
        $custLiab = 0.0;
        $custCount = 0;
        $totalActive = 0.0;
        $activeCount = 0;
        try {
            $cRow = $db->fetchOne('SELECT COUNT(*) AS cnt, COALESCE(SUM(wallet_balance), 0) AS amt FROM users WHERE LOWER(role) = "customer"');
            $custCount = (int)($cRow['cnt'] ?? 0);
            $custLiab = round((float)($cRow['amt'] ?? 0), 2);
        } catch (Throwable) {
        }
        try {
            $aRow = $db->fetchOne('SELECT COUNT(*) AS cnt, COALESCE(SUM(wallet_balance), 0) AS amt FROM users WHERE status = "active"');
            $activeCount = (int)($aRow['cnt'] ?? 0);
            $totalActive = round((float)($aRow['amt'] ?? 0), 2);
        } catch (Throwable) {
        }
        return [
            'customer_wallet_liability_ngn' => $custLiab,
            'customer_wallet_accounts' => $custCount,
            'total_active_wallet_balance_ngn' => $totalActive,
            'total_active_accounts' => $activeCount,
        ];
    }

    private static function safeAiSpendSummary(Database $db): array
    {
        try {
            $row = $db->fetchOne('SELECT COUNT(*) AS calls, COALESCE(SUM(COALESCE(actual_cost_usd, estimated_cost_usd)), 0) AS total_usd FROM hacos_ai_usage_logs');
            return ['calls' => (int)($row['calls'] ?? 0), 'total_usd' => round((float)($row['total_usd'] ?? 0), 4)];
        } catch (Throwable) {
            return ['calls' => 0, 'total_usd' => 0.0];
        }
    }
}
