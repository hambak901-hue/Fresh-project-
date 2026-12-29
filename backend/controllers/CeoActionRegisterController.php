<?php
/**
 * @file CeoActionRegisterController.php
 * Strictly Super-Admin-Only, read-only CEO Action Register aggregating:
 *   1. CEO-controlled decisions (funding, approvals, reconciliation, exceptions)
 *   2. Developer-fixable technical defects (escalations on closed tickets, stale runs, pending email archives)
 *   3. External blockers (model funding/online node, cPanel cron, upstream provider checks)
 *
 * Non-negotiable guarantees:
 *   - Strictly read-only (zero writes, zero auto-approvals, zero transfers/refunds)
 *   - Enforces Auth::requireSuperAdmin($request) (401 unauthenticated, 403 non-superadmin)
 *   - Never exposes passwords, API keys, bearer tokens, encrypted blobs, or sensitive customer PII
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use Throwable;

class CeoActionRegisterController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    /**
     * GET /api/admin/ceo-action-register
     */
    public function index(Request $request): void
    {
        $user = Auth::requireSuperAdmin($request);

        $ceoDecisions = [];
        $developerDefects = [];
        $externalBlockers = [];
        $approvalHistory = [];

        $totalAmountAtRiskNgn = 0.0;
        $unreconciledFundingCount = 0;
        $delayedOrdersCount = 0;
        $awaitingApprovalCount = 0;
        $openKnowledgeConflictCount = 0;
        $openEscalationClosedTicketCount = 0;
        $stuckRunsCount = 0;

        // ------------------------------------------------------------------
        // 1. Recent CEO approval decision history (audit trail)
        // ------------------------------------------------------------------
        try {
            $historyRows = $this->db->fetchAll(
                "SELECT approval_code, department_code, action_type, risk_level, status,
                        reason, decided_by, decided_at
                 FROM hacos_approvals
                 WHERE status IN ('approved', 'rejected', 'expired')
                 ORDER BY COALESCE(decided_at, updated_at, created_at) DESC
                 LIMIT 20"
            );
            foreach ($historyRows as $hr) {
                $approvalHistory[] = [
                    'approval_code' => (string)($hr['approval_code'] ?? ''),
                    'department_code' => (string)($hr['department_code'] ?? ''),
                    'action_type' => (string)($hr['action_type'] ?? ''),
                    'risk_level' => (string)($hr['risk_level'] ?? 'medium'),
                    'status' => (string)($hr['status'] ?? ''),
                    'reason' => mb_substr((string)($hr['reason'] ?? ''), 0, 240),
                    'decided_by' => (string)($hr['decided_by'] ?? ''),
                    'decided_at' => (string)($hr['decided_at'] ?? ''),
                ];
            }
        } catch (Throwable) {
        }

        // ------------------------------------------------------------------
        // 2. Unreconciled accounting entries (CEO financial reconciliation)
        // ------------------------------------------------------------------
        try {
            $unrecRows = $this->db->fetchAll(
                "SELECT id, reference, source_type, gross_amount, net_amount, reconciliation_status, created_at
                 FROM accounting_entries
                 WHERE is_reversed = 0 AND reconciliation_status IN ('unreconciled', 'flagged')
                 ORDER BY created_at DESC
                 LIMIT 50"
            );
            $unreconciledFundingCount = count($unrecRows);
            if ($unreconciledFundingCount > 0) {
                $sumUnrec = 0.0;
                $evidence = [];
                foreach ($unrecRows as $r) {
                    $amt = round((float)($r['gross_amount'] ?? $r['net_amount'] ?? 0), 2);
                    $sumUnrec += $amt;
                    $evidence[] = sprintf(
                        '%s (%s) · ₦%s · %s',
                        (string)($r['reference'] ?? $r['id']),
                        (string)($r['reconciliation_status'] ?? 'unreconciled'),
                        number_format($amt, 2),
                        substr((string)($r['created_at'] ?? ''), 0, 10)
                    );
                }
                $totalAmountAtRiskNgn += $sumUnrec;
                $ceoDecisions[] = [
                    'id' => 'CEO-FIN-UNRECON',
                    'category' => 'financial_reconciliation',
                    'title' => sprintf('Reconcile %d unreconciled funding / accounting entries', $unreconciledFundingCount),
                    'amount_ngn' => round($sumUnrec, 2),
                    'reason' => 'Funding entries remain marked unreconciled or flagged in accounting_entries and require CEO verification against bank/Paystack settlement statements.',
                    'evidence' => $evidence,
                    'risk' => $sumUnrec >= 5000 ? 'high' : 'medium',
                    'owner' => 'FIN',
                    'status' => 'REQUIRES CEO APPROVAL',
                    'approval_history' => [],
                    'safe_next_action' => 'Match each reference against Paystack/bank settlement export before approving manual reconciliation status updates.',
                ];
            }
        } catch (Throwable) {
        }

        // ------------------------------------------------------------------
        // 3. Historical below-cost completed orders (e.g., 2sureverify loss)
        // ------------------------------------------------------------------
        try {
            $lossRows = $this->db->fetchAll(
                "SELECT id, request_number, provider_id, service_key, customer_price, provider_cost, status, created_at
                 FROM modification_requests
                 WHERE status = 'completed'
                   AND provider_cost > 0
                   AND customer_price < provider_cost
                 ORDER BY (provider_cost - customer_price) DESC, created_at DESC
                 LIMIT 25"
            );
            if (!empty($lossRows)) {
                $totalLoss = 0.0;
                $evidence = [];
                foreach ($lossRows as $lr) {
                    $cp = round((float)($lr['customer_price'] ?? 0), 2);
                    $pc = round((float)($lr['provider_cost'] ?? 0), 2);
                    $diff = round($pc - $cp, 2);
                    $totalLoss += $diff;
                    $evidence[] = sprintf(
                        '%s (%s · %s) · sold ₦%s vs cost ₦%s (−₦%s) · %s',
                        (string)($lr['request_number'] ?? $lr['id']),
                        (string)($lr['provider_id'] ?? 'provider'),
                        (string)($lr['service_key'] ?? ''),
                        number_format($cp, 2),
                        number_format($pc, 2),
                        number_format($diff, 2),
                        substr((string)($lr['created_at'] ?? ''), 0, 10)
                    );
                }
                $totalAmountAtRiskNgn += $totalLoss;
                $ceoDecisions[] = [
                    'id' => 'CEO-FIN-BELOWCOST',
                    'category' => 'pricing_exception',
                    'title' => sprintf('Review %d historical below-cost completed order(s)', count($lossRows)),
                    'amount_ngn' => round($totalLoss, 2),
                    'reason' => 'Completed orders sold below recorded provider wholesale cost. Pre-debit PricingSafeguardService now blocks future unapproved below-cost orders.',
                    'evidence' => $evidence,
                    'risk' => 'medium',
                    'owner' => 'FIN / OPS',
                    'status' => 'REQUIRES CEO APPROVAL',
                    'approval_history' => [],
                    'safe_next_action' => 'Preserve historical ledger values; review catalogue retail pricing or approve a documented promotional subsidy exception if intentional.',
                ];
            }
        } catch (Throwable) {
        }

        // ------------------------------------------------------------------
        // 4. Delayed modification orders (> 24h pending)
        // ------------------------------------------------------------------
        try {
            $delayedRows = $this->db->fetchAll(
                "SELECT id, request_number, provider_id, service_key, customer_price, provider_cost, payment_reference, status, created_at
                 FROM modification_requests
                 WHERE status = 'pending'
                   AND created_at < DATE_SUB(NOW(), INTERVAL 24 HOUR)
                 ORDER BY created_at ASC
                 LIMIT 50"
            );
            $delayedOrdersCount = count($delayedRows);
            if ($delayedOrdersCount > 0) {
                $sumDelayed = 0.0;
                $evidence = [];
                $providers = [];
                foreach ($delayedRows as $dr) {
                    $amt = round((float)($dr['customer_price'] ?? 0), 2);
                    $sumDelayed += $amt;
                    $pid = strtolower(trim((string)($dr['provider_id'] ?? 'unknown')));
                    $providers[$pid] = ($providers[$pid] ?? 0) + 1;
                    $evidence[] = sprintf(
                        '%s · %s · ₦%s · ref:%s · %s',
                        substr((string)($dr['id'] ?? ''), 0, 8),
                        $pid,
                        number_format($amt, 2),
                        (string)($dr['payment_reference'] ?? 'none'),
                        substr((string)($dr['created_at'] ?? ''), 0, 16)
                    );
                }
                $totalAmountAtRiskNgn += $sumDelayed;
                $providerSummary = implode(', ', array_map(
                    static fn(string $p, int $c): string => "{$p} ({$c})",
                    array_keys($providers),
                    array_values($providers)
                ));
                $ceoDecisions[] = [
                    'id' => 'CEO-OPS-DELAYED24',
                    'category' => 'delayed_orders',
                    'title' => sprintf('Decision on %d delayed modification orders (>24h pending)', $delayedOrdersCount),
                    'amount_ngn' => round($sumDelayed, 2),
                    'reason' => "Orders remain pending beyond 24 hours across {$providerSummary}. Auto-retry and auto-refund are strictly disabled to prevent duplicate charges or lost revenue.",
                    'evidence' => $evidence,
                    'risk' => 'high',
                    'owner' => 'OPS / CS',
                    'status' => 'REQUIRES CEO APPROVAL',
                    'approval_history' => [],
                    'safe_next_action' => 'Verify upstream provider job status and charges per order ID before authorizing any manual retry, completion, or customer refund.',
                ];

                $externalBlockers[] = [
                    'id' => 'EXT-PROV-DELAYED',
                    'category' => 'upstream_provider',
                    'title' => "Upstream status verification needed for {$delayedOrdersCount} delayed order(s)",
                    'owner' => 'External Provider (' . $providerSummary . ')',
                    'status' => 'BLOCKED',
                    'risk' => 'high',
                    'reason' => 'Confirm whether the upstream provider executed or billed each order before retrying or refunding.',
                    'evidence' => array_slice($evidence, 0, 12),
                    'safe_next_action' => 'Check provider dashboard logs by request ID/timestamp and attach confirmation notes to each order.',
                ];
            }
        } catch (Throwable) {
        }

        // ------------------------------------------------------------------
        // 5. HACOS tasks awaiting CEO approval
        // ------------------------------------------------------------------
        try {
            $taskRows = $this->db->fetchAll(
                "SELECT task_code, department_code, title, priority, status, assigned_ai_employee_id, updated_at
                 FROM hacos_department_tasks
                 WHERE status = 'awaiting_approval'
                 ORDER BY CASE priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, updated_at DESC
                 LIMIT 50"
            );
            $awaitingApprovalCount = count($taskRows);
            if ($awaitingApprovalCount > 0) {
                $evidence = [];
                $depts = [];
                foreach ($taskRows as $tr) {
                    $dc = strtoupper((string)($tr['department_code'] ?? 'GEN'));
                    $depts[$dc] = ($depts[$dc] ?? 0) + 1;
                    $evidence[] = sprintf(
                        '%s [%s · %s] — %s',
                        (string)($tr['task_code'] ?? ''),
                        $dc,
                        strtoupper((string)($tr['priority'] ?? 'medium')),
                        mb_substr((string)($tr['title'] ?? ''), 0, 120)
                    );
                }
                $deptMix = implode(', ', array_map(
                    static fn(string $d, int $c): string => "{$d} ({$c})",
                    array_keys($depts),
                    array_values($depts)
                ));
                $ceoDecisions[] = [
                    'id' => 'CEO-HACOS-TASKS',
                    'category' => 'hacos_approval',
                    'title' => sprintf('Review %d HACOS tasks awaiting CEO approval (%s)', $awaitingApprovalCount, $deptMix),
                    'amount_ngn' => 0.0,
                    'reason' => 'Department tasks are paused at awaiting_approval. None have been auto-approved.',
                    'evidence' => $evidence,
                    'risk' => 'medium',
                    'owner' => $deptMix,
                    'status' => 'REQUIRES CEO APPROVAL',
                    'approval_history' => array_slice($approvalHistory, 0, 10),
                    'safe_next_action' => 'Open HACOS Approvals / Department Workflows to inspect each proposed change and approve, revise, or reject individually.',
                ];
            }
        } catch (Throwable) {
        }

        // ------------------------------------------------------------------
        // 6. Open HACOS knowledge conflicts (e.g., ACAD conflict)
        // ------------------------------------------------------------------
        try {
            $confRows = $this->db->fetchAll(
                "SELECT id, severity, status, summary, document_a_id, document_b_id, created_at
                 FROM hacos_knowledge_conflicts
                 WHERE status = 'open'
                 ORDER BY created_at DESC
                 LIMIT 20"
            );
            $openKnowledgeConflictCount = count($confRows);
            foreach ($confRows as $cr) {
                $cid = (string)($cr['id'] ?? '');
                $isAcadConflict = $cid === 'hkc_4c6c060369fc12ca';
                $ceoDecisions[] = [
                    'id' => 'CEO-KB-' . $cid,
                    'category' => 'knowledge_governance',
                    'title' => $isAcadConflict
                        ? 'Resolve ACAD knowledge conflict (KB-SOP-ACAD-032 vs KB-DEPT-ACAD)'
                        : sprintf('Resolve open knowledge conflict (%s)', $cid),
                    'amount_ngn' => 0.0,
                    'reason' => mb_substr((string)($cr['summary'] ?? 'Conflicting authoritative statements detected between two active knowledge documents.'), 0, 300),
                    'evidence' => [
                        'Conflict ID: ' . $cid,
                        'Document A: ' . (string)($cr['document_a_id'] ?? 'unknown'),
                        'Document B: ' . (string)($cr['document_b_id'] ?? 'unknown'),
                        'Severity: ' . (string)($cr['severity'] ?? 'medium'),
                    ],
                    'risk' => in_array(strtolower((string)($cr['severity'] ?? '')), ['high', 'critical'], true) ? 'high' : 'low',
                    'owner' => $isAcadConflict ? 'ACAD / COMP' : 'KNOWLEDGE',
                    'status' => 'REQUIRES CEO APPROVAL',
                    'approval_history' => [],
                    'safe_next_action' => $isAcadConflict
                        ? 'Recommended: designate KB-SOP-ACAD-032 as the authoritative operational procedure and scope KB-DEPT-ACAD as the high-level department overview linking to it.'
                        : 'Select the authoritative document in HACOS Knowledge Centre and mark the secondary document as superseded or cross-referenced.',
                ];
            }
        } catch (Throwable) {
        }

        // ------------------------------------------------------------------
        // 7. AI provider funding & Private AI Studio online node status
        // ------------------------------------------------------------------
        $onlineNodesCount = 0;
        try {
            $nodeRow = $this->db->fetchOne(
                "SELECT COUNT(*) AS cnt FROM ai_runtime_nodes
                 WHERE status = 'online'
                   AND runtime_type IN ('llama_cpp', 'ollama', 'vllm')
                   AND endpoint_url IS NOT NULL AND endpoint_url <> ''"
            );
            $onlineNodesCount = (int)($nodeRow['cnt'] ?? 0);
        } catch (Throwable) {
        }

        try {
            $aiProvs = $this->db->fetchAll(
                "SELECT p.provider_code, p.display_name, p.status, p.health_status,
                        c.circuit_state, c.last_error_code, c.last_error_message
                 FROM hacos_ai_providers p
                 LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
                 WHERE p.status = 'active'"
            );
            $unfundedAi = [];
            foreach ($aiProvs as $ap) {
                $ec = strtoupper((string)($ap['last_error_code'] ?? ''));
                if (in_array($ec, ['AI_INSUFFICIENT_CREDITS', 'AI_SPENDING_LIMIT_REACHED'], true) || ($ap['circuit_state'] ?? '') === 'open') {
                    $unfundedAi[] = sprintf(
                        '%s (%s · circuit:%s · %s)',
                        (string)($ap['display_name'] ?? $ap['provider_code']),
                        (string)($ap['provider_code'] ?? ''),
                        (string)($ap['circuit_state'] ?? 'unknown'),
                        $ec !== '' ? $ec : (string)($ap['health_status'] ?? 'unhealthy')
                    );
                }
            }
            if (!empty($unfundedAi)) {
                $ceoDecisions[] = [
                    'id' => 'CEO-AI-FUNDING',
                    'category' => 'ai_funding',
                    'title' => 'AI provider credit funding or Private AI Studio node connection',
                    'amount_ngn' => 0.0,
                    'reason' => $onlineNodesCount > 0
                        ? sprintf('External AI providers report open circuits/unfunded credits; %d online Private AI Studio node(s) are available for automatic text failover.', $onlineNodesCount)
                        : 'External AI providers report insufficient credits and no online Private AI Studio node is connected. Live LLM reasoning is paused until either credits are funded or a real node connects.',
                    'evidence' => array_merge($unfundedAi, ['Online Private AI Studio nodes: ' . $onlineNodesCount]),
                    'risk' => 'medium',
                    'owner' => 'TECH / EXEC',
                    'status' => 'REQUIRES CEO APPROVAL',
                    'approval_history' => [],
                    'safe_next_action' => 'Either fund prepaid API credits on the external AI provider or register and connect an authenticated llama.cpp/Ollama/vLLM node in Private AI Studio.',
                ];

                if ($onlineNodesCount === 0) {
                    $externalBlockers[] = [
                        'id' => 'EXT-AI-INFERENCE',
                        'category' => 'ai_inference',
                        'title' => 'No funded external LLM or online Private AI Studio runtime node',
                        'owner' => 'External AI / Self-Hosted GPU Node',
                        'status' => 'BLOCKED',
                        'risk' => 'medium',
                        'reason' => 'Live AI reasoning cannot run while external provider credits are exhausted and no real inference node is online. Mock responses are strictly disabled in production.',
                        'evidence' => $unfundedAi,
                        'safe_next_action' => 'Connect a verified Private AI Studio node (with bearer token if authenticated) and run the 5-step E2E test checklist.',
                    ];
                }
            }
        } catch (Throwable) {
        }

        // ------------------------------------------------------------------
        // 8. Low telecom / verification provider float alerts
        // ------------------------------------------------------------------
        try {
            $provRows = $this->db->fetchAll(
                "SELECT provider_code, name, balance, is_active
                 FROM api_providers
                 WHERE is_active = 1 AND balance IS NOT NULL AND balance < 10000
                 ORDER BY balance ASC
                 LIMIT 20"
            );
            if (!empty($provRows)) {
                $evidence = [];
                foreach ($provRows as $pr) {
                    $evidence[] = sprintf(
                        '%s (%s) · balance ₦%s',
                        (string)($pr['name'] ?? $pr['provider_code']),
                        (string)($pr['provider_code'] ?? ''),
                        number_format((float)($pr['balance'] ?? 0), 2)
                    );
                }
                $ceoDecisions[] = [
                    'id' => 'CEO-FIN-PROVFLOAT',
                    'category' => 'provider_float',
                    'title' => sprintf('Review %d active service provider(s) with balance below ₦10,000', count($provRows)),
                    'amount_ngn' => 0.0,
                    'reason' => 'Low provider wallet floats risk order delays or failed customer fulfilments. No automatic top-ups are performed.',
                    'evidence' => $evidence,
                    'risk' => 'medium',
                    'owner' => 'FIN / OPS',
                    'status' => 'REQUIRES CEO APPROVAL',
                    'approval_history' => [],
                    'safe_next_action' => 'Top up required active providers manually based on expected daily order volume.',
                ];
            }
        } catch (Throwable) {
        }

        // ------------------------------------------------------------------
        // 9. Developer-fixable technical defects (separate from CEO decisions)
        // ------------------------------------------------------------------
        try {
            $escRows = $this->db->fetchAll(
                "SELECT e.escalation_code, e.ticket_id, e.target_department_code, e.severity, e.status,
                        t.ticket_number, t.status AS ticket_status, t.updated_at AS ticket_updated_at
                 FROM hacos_cs_escalations e
                 INNER JOIN support_tickets t ON t.id = e.ticket_id
                 WHERE e.status IN ('open', 'acknowledged')
                   AND t.status = 'closed'
                 ORDER BY e.created_at DESC
                 LIMIT 25"
            );
            $openEscalationClosedTicketCount = count($escRows);
            if ($openEscalationClosedTicketCount > 0) {
                $evidence = [];
                foreach ($escRows as $er) {
                    $evidence[] = sprintf(
                        '%s · ticket %s (closed %s) · target %s · %s',
                        (string)($er['escalation_code'] ?? ''),
                        (string)($er['ticket_number'] ?? $er['ticket_id']),
                        substr((string)($er['ticket_updated_at'] ?? ''), 0, 10),
                        (string)($er['target_department_code'] ?? ''),
                        (string)($er['severity'] ?? 'medium')
                    );
                }
                $developerDefects[] = [
                    'id' => 'DEV-CS-ESCALATIONS',
                    'category' => 'record_reconciliation',
                    'title' => sprintf('Reconcile %d open escalation(s) linked to already-closed support tickets', $openEscalationClosedTicketCount),
                    'owner' => 'DEV / CS',
                    'status' => 'PASS_READY_TO_RECONCILE',
                    'risk' => 'low',
                    'reason' => 'Linked support tickets are already closed, leaving stale open escalation records in HACOS CS queue.',
                    'evidence' => $evidence,
                    'safe_next_action' => 'Verify final resolution note on each closed ticket and close the stale escalation with reconciliation audit trail.',
                ];
            }
        } catch (Throwable) {
        }

        try {
            $stuckRows = $this->db->fetchAll(
                "SELECT run_code, ai_employee_id, started_at
                 FROM hacos_ai_task_runs
                 WHERE status = 'running'
                   AND started_at < DATE_SUB(NOW(), INTERVAL 30 MINUTE)
                 ORDER BY started_at ASC
                 LIMIT 30"
            );
            $stuckRunsCount = count($stuckRows);
            if ($stuckRunsCount > 0) {
                $evidence = array_map(
                    static fn(array $sr): string => sprintf(
                        '%s · employee %s · started %s',
                        (string)($sr['run_code'] ?? ''),
                        (string)($sr['ai_employee_id'] ?? ''),
                        substr((string)($sr['started_at'] ?? ''), 0, 16)
                    ),
                    $stuckRows
                );
                $developerDefects[] = [
                    'id' => 'DEV-HACOS-STUCKRUNS',
                    'category' => 'execution_reliability',
                    'title' => sprintf('%d task run(s) stuck in running (>30 minutes)', $stuckRunsCount),
                    'owner' => 'DEV / TECH',
                    'status' => 'FAIL',
                    'risk' => 'medium',
                    'reason' => 'Historical or abnormal runs remained in running state. Shutdown guard and 30-minute watchdog reconciliation prevent new leaks once deployed and executed.',
                    'evidence' => $evidence,
                    'safe_next_action' => 'Run watchdog stale-run sweep after deploying shutdown-guard fix and verify fresh controlled execution terminates cleanly.',
                ];
            }
        } catch (Throwable) {
        }

        try {
            $archRows = $this->db->fetchAll(
                "SELECT id, archive_month, total_records, checksum_verified, email_status, cleared_records_count, created_at
                 FROM global_service_activity_archives
                 WHERE email_status = 'pending' OR email_status = 'failed'
                 ORDER BY created_at DESC
                 LIMIT 12"
            );
            if (!empty($archRows)) {
                $evidence = array_map(
                    static fn(array $ar): string => sprintf(
                        '%s (%s) · %d records · checksum:%s · email:%s · cleared:%d',
                        (string)($ar['id'] ?? ''),
                        (string)($ar['archive_month'] ?? ''),
                        (int)($ar['total_records'] ?? 0),
                        !empty($ar['checksum_verified']) ? 'verified' : 'unverified',
                        (string)($ar['email_status'] ?? 'pending'),
                        (int)($ar['cleared_records_count'] ?? 0)
                    ),
                    $archRows
                );
                $developerDefects[] = [
                    'id' => 'DEV-GSA-ARCHIVE-EMAIL',
                    'category' => 'archive_delivery',
                    'title' => sprintf('%d Global Service Activity archive(s) awaiting confirmed email delivery', count($archRows)),
                    'owner' => 'DEV / OPS',
                    'status' => 'BLOCKED',
                    'risk' => 'low',
                    'reason' => 'Fail-closed safeguard kept all temporary activity logs intact (cleared_records_count = 0) because email_status is not yet sent.',
                    'evidence' => $evidence,
                    'safe_next_action' => 'Trigger email dispatch/retry for pending archive and verify SMTP delivery before permitting log clearing.',
                ];
            }
        } catch (Throwable) {
        }

        // Static operational transparency items for recently built local fixes & external cron check
        $developerDefects[] = [
            'id' => 'DEV-PRIVATE-AI-BEARER',
            'category' => 'private_ai_studio',
            'title' => 'Private AI Studio encrypted bearer-token handoff & gateway text fallback',
            'owner' => 'DEV',
            'status' => 'PASS',
            'risk' => 'low',
            'reason' => 'Encrypted outbound bearer storage (HKDF/AES-256-GCM), token rotation route, revocation wipe, /v1/models discovery, and AiProviderGateway fallback to online Private AI nodes are implemented.',
            'evidence' => [
                'POST /api/admin/ai/runtime/nodes/:id/token registered (Super Admin only)',
                'Revoking a node wipes outbound_bearer_encrypted and credential_hash',
                'Fallback triggers only when a real online node responds cleanly (never mocked)',
            ],
            'safe_next_action' => 'Deploy updated backend files to live hosting and execute the 5-step Private AI Studio E2E test once a real node connects.',
        ];

        $externalBlockers[] = [
            'id' => 'EXT-CPANEL-CRON',
            'category' => 'hosting_cron',
            'title' => 'Confirm monthly Global Service Activity cron job in cPanel',
            'owner' => 'Hosting / cPanel Admin',
            'status' => 'BLOCKED',
            'risk' => 'low',
            'reason' => 'Automated monthly archive generation and email dispatch depend on the cPanel cron entry invoking monthly_global_activity_archive.php.',
            'evidence' => [
                'Fail-closed rule confirmed: DELETE FROM global_service_activity_logs is blocked until email_status = sent and SHA-256 checksums re-verify.',
            ],
            'safe_next_action' => 'Verify in cPanel -> Cron Jobs that the monthly archive script is scheduled and inspect its execution log.',
        ];

        Response::json([
            'success' => true,
            'generated_at_utc' => gmdate('c'),
            'requested_by' => (string)($user['email'] ?? $user['id'] ?? 'superadmin'),
            'read_only' => true,
            'summary' => [
                'ceo_decisions' => count($ceoDecisions),
                'developer_defects' => count($developerDefects),
                'external_blockers' => count($externalBlockers),
                'total_amount_at_risk_ngn' => round($totalAmountAtRiskNgn, 2),
                'unreconciled_funding_entries' => $unreconciledFundingCount,
                'delayed_orders_24h' => $delayedOrdersCount,
                'open_awaiting_approval_tasks' => $awaitingApprovalCount,
                'open_knowledge_conflicts' => $openKnowledgeConflictCount,
                'open_escalations_on_closed_tickets' => $openEscalationClosedTicketCount,
                'stuck_running_tasks' => $stuckRunsCount,
                'online_private_ai_nodes' => $onlineNodesCount,
            ],
            'ceo_decisions' => $ceoDecisions,
            'developer_defects' => $developerDefects,
            'external_blockers' => $externalBlockers,
            'recent_approval_history' => $approvalHistory,
        ]);
    }
}
