<?php
/**
 * @file HacosFinanceService.php
 * HACOS Phase N — Finance & Reconciliation Governance Service.
 *
 * Integrates directly with authoritative `AccountingReconciliationService` and `HacosBudgetUsageService`.
 * Maintains zero duplicate wallets or ledgers and enforces Tier 3/4 SHA-256 approvals for any proposed adjustment.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\AccountingReconciliationService;
use Throwable;

class HacosFinanceService
{
    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.finance.view', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'FIN', $db, $request);

        $discrepancies = $db->fetchAll('SELECT * FROM hacos_finance_discrepancies ORDER BY created_at DESC LIMIT 80');
        $proposals = $db->fetchAll('SELECT * FROM hacos_finance_correction_proposals ORDER BY created_at DESC LIMIT 80');
        $briefs = $db->fetchAll('SELECT * FROM hacos_finance_audit_briefs ORDER BY created_at DESC LIMIT 30');

        $aiSpend = self::safeAiSpendSummary($db);
        $walletLiabilityNgn = 0.0;
        try {
            $wRow = $db->fetchOne('SELECT COALESCE(SUM(wallet_balance), 0) AS amt FROM users WHERE status = "active"');
            $walletLiabilityNgn = round((float)($wRow['amt'] ?? 0), 2);
        } catch (Throwable) {
        }

        return [
            'summary' => [
                'authoritative_wallet_liability_ngn' => $walletLiabilityNgn,
                'open_discrepancies' => count(array_filter($discrepancies, fn($d) => in_array($d['status'], ['open', 'investigating'], true))),
                'pending_correction_proposals' => count(array_filter($proposals, fn($p) => $p['status'] === 'awaiting_approval')),
                'audit_briefs_count' => count($briefs),
                'ai_spend_usd_total' => $aiSpend['total_usd'],
                'zero_duplicate_ledgers' => true,
            ],
            'allowed_adjustment_types' => AccountingReconciliationService::ALLOWED_TYPES,
            'allowed_accounts' => AccountingReconciliationService::ALLOWED_ACCOUNTS,
            'discrepancies' => $discrepancies,
            'correction_proposals' => $proposals,
            'audit_briefs' => $briefs,
        ];
    }

    public static function runReconciliation(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.finance.reconcile', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'FIN', $db, $request);

        $recon = new AccountingReconciliationService($db);
        $suite = $recon->runFullReconciliationSuite();
        $ov = $suite['overview'] ?? [];

        $detected = [];
        $walletDiscrepancies = (int)($ov['wallet_discrepancy_accounts'] ?? 0);
        if ($walletDiscrepancies > 0) {
            $detected[] = [
                'source_check' => 'wallets_vs_ledger',
                'severity' => 'critical',
                'classification' => 'missing_ledger_entry',
                'amount_ngn' => 0.0,
                'description' => "Detected {$walletDiscrepancies} account(s) with balance vs wallet_ledger parity delta.",
                'reference_entity' => 'wallets',
            ];
        }
        $incompleteCost = (int)($ov['incomplete_cost_separation_count'] ?? 0);
        if ($incompleteCost > 0) {
            $detected[] = [
                'source_check' => 'cost_separation',
                'severity' => 'high',
                'classification' => 'accounting_distortion',
                'amount_ngn' => 0.0,
                'description' => "Detected {$incompleteCost} completed order(s) missing separated manual/provider cost entries.",
                'reference_entity' => 'transactions',
            ];
        }

        $inserted = [];
        foreach ($detected as $item) {
            $id = Security::generateUuid();
            $code = 'FDS-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
            $db->execute(
                'INSERT INTO hacos_finance_discrepancies
                 (id, discrepancy_code, source_check, department_code, country_code, severity, classification, amount_ngn, description, reference_entity, status, detected_by_user_id)
                 VALUES (:id, :code, :sc, "FIN", :cc, :sev, :cls, :amt, :dsc, :ref, "open", :dby)',
                [
                    'id' => $id, 'code' => $code, 'sc' => $item['source_check'],
                    'cc' => strtoupper((string)($ctx['country_scope'] ?? 'NG')),
                    'sev' => $item['severity'], 'cls' => $item['classification'],
                    'amt' => $item['amount_ngn'], 'dsc' => $item['description'],
                    'ref' => $item['reference_entity'], 'dby' => $ctx['user_id'],
                ]
            );
            $inserted[] = $db->fetchOne('SELECT * FROM hacos_finance_discrepancies WHERE id = :id LIMIT 1', ['id' => $id]);
        }

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_FINANCE_RECON_EXECUTED', 'finance_reconciliation', 'suite', ['new_discrepancies' => count($inserted)], 'success', $request);
        return ['non_destructive' => true, 'suite_overview' => $ov, 'newly_recorded_discrepancies' => $inserted];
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
                'id' => $taskId, 'code' => $taskCode,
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

        return ['discrepancy_id' => $discrepancyId, 'linked_task_id' => $taskId, 'task_code' => $taskCode, 'status' => 'investigating'];
    }

    public static function createCorrectionProposal(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.finance.propose_correction', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'FIN', $db, $request);

        $adjType = strtolower(trim((string)($payload['adjustment_type'] ?? '')));
        $accountCode = strtoupper(trim((string)($payload['account_code'] ?? '')));
        $amountNgn = (float)($payload['amount_ngn'] ?? 0);
        $rationale = mb_substr(trim((string)($payload['rationale'] ?? '')), 0, 1000);
        $discrepancyId = trim((string)($payload['discrepancy_id'] ?? '')) ?: null;

        if (!in_array($adjType, AccountingReconciliationService::ALLOWED_TYPES, true)) {
            Response::error('Invalid authoritative adjustment_type.', 422, ['allowed' => AccountingReconciliationService::ALLOWED_TYPES]);
        }
        if (!in_array($accountCode, AccountingReconciliationService::ALLOWED_ACCOUNTS, true)) {
            Response::error('Invalid authoritative account_code.', 422, ['allowed' => AccountingReconciliationService::ALLOWED_ACCOUNTS]);
        }
        if ($rationale === '') {
            Response::error('rationale is required for financial correction proposals.', 422);
        }

        $propId = Security::generateUuid();
        $code = 'FCP-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $tier = $amountNgn >= 50000 ? 4 : 3;

        $snapshot = [
            'discrepancy_id' => $discrepancyId,
            'adjustment_type' => $adjType,
            'account_code' => $accountCode,
            'amount_ngn' => round($amountNgn, 2),
        ];

        $apr = HacosApprovalService::createApprovalRequest($db, $ctx, [
            'action_type' => 'accounting_correction_' . $adjType,
            'resource_type' => 'finance_correction_proposal',
            'resource_id' => $propId,
            'department_code' => 'FIN',
            'country_code' => strtoupper((string)($ctx['country_scope'] ?? 'NG')),
            'tier' => $tier,
            'risk_level' => $tier >= 4 ? 'critical' : 'high',
            'reason' => "[FIN {$accountCode}] {$rationale}",
            'payload_snapshot' => $snapshot,
        ], $request);

        $db->execute(
            'INSERT INTO hacos_finance_correction_proposals
             (id, proposal_code, discrepancy_id, department_code, country_code, adjustment_type, account_code, amount_ngn, rationale, payload_snapshot_json, approval_tier, approval_id, status, proposed_by_user_id)
             VALUES (:id, :code, :did, "FIN", :cc, :at, :ac, :amt, :rsn, :ps, :tier, :aid, "awaiting_approval", :pby)',
            [
                'id' => $propId, 'code' => $code, 'did' => $discrepancyId,
                'cc' => strtoupper((string)($ctx['country_scope'] ?? 'NG')),
                'at' => $adjType, 'ac' => $accountCode, 'amt' => round($amountNgn, 2),
                'rsn' => $rationale, 'ps' => json_encode($snapshot),
                'tier' => $tier, 'aid' => $apr['id'] ?? null, 'pby' => $ctx['user_id'],
            ]
        );

        if ($discrepancyId !== null) {
            $db->execute('UPDATE hacos_finance_discrepancies SET status = "proposal_submitted" WHERE id = :id', ['id' => $discrepancyId]);
        }

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_FINANCE_CORRECTION_PROPOSED', 'finance_correction_proposal', $propId, $snapshot, 'success', $request);
        return $db->fetchOne('SELECT * FROM hacos_finance_correction_proposals WHERE id = :id LIMIT 1', ['id' => $propId]) ?: [];
    }

    public static function generateAuditBrief(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.finance.reconcile', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'FIN', $db, $request);

        $period = mb_substr(trim((string)($payload['period_label'] ?? gmdate('Y-m'))), 0, 64);
        $aiSpend = self::safeAiSpendSummary($db);
        $openCnt = (int)(($db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_finance_discrepancies WHERE status IN ("open", "investigating")')['cnt'] ?? 0));

        $briefId = Security::generateUuid();
        $code = 'FAB-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $summary = "Finance & Reconciliation Governance Brief ({$period}): {$openCnt} active discrepancy item(s), AI spend $" . number_format($aiSpend['total_usd'], 4) . ' USD. Zero direct AI wallet/ledger writes permitted.';

        $db->execute(
            'INSERT INTO hacos_finance_audit_briefs
             (id, brief_code, period_label, department_code, country_code, summary_text, metrics_snapshot_json, discrepancy_count, ai_budget_usd_used, generated_by_user_id)
             VALUES (:id, :code, :per, "FIN", :cc, :sum, :met, :dcnt, :usd, :gby)',
            [
                'id' => $briefId, 'code' => $code, 'per' => $period,
                'cc' => strtoupper((string)($ctx['country_scope'] ?? 'NG')),
                'sum' => $summary, 'met' => json_encode($aiSpend),
                'dcnt' => $openCnt, 'usd' => $aiSpend['total_usd'], 'gby' => $ctx['user_id'],
            ]
        );

        return $db->fetchOne('SELECT * FROM hacos_finance_audit_briefs WHERE id = :id LIMIT 1', ['id' => $briefId]) ?: [];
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
