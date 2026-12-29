<?php
/**
 * @file HacosProactiveMonitorService.php
 * HAMBAK HOCOS — Autonomous Monitoring, Customer Service Autopilot, Daily Reconciliation & Report Delivery
 *
 * Guarantees:
 * - Strictly additive & non-destructive: NEVER mutates wallets, wallet_ledger, transactions, prices, providers, or user accounts.
 * - Uses existing HOCOS tables (`hacos_executive_alerts`, `hacos_ops_incidents`, `hacos_security_events`,
 *   `hacos_cs_ticket_analyses`, `hacos_cs_reply_drafts`, `hacos_cs_escalations`, `hacos_report_deliveries`).
 * - Fully idempotent & deduplicated by deterministic alert/incident/event codes.
 * - Restricted actions (wallet writes, pricing changes, refunds, credentials, provider top-ups) remain strictly human/CEO gated.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Security;
use HambakTech\Services\MailService;
use Throwable;

class HacosProactiveMonitorService
{
    /** Default low-balance alert thresholds (NGN) for active external providers. */
    private const PROVIDER_LOW_BALANCE_THRESHOLDS = [
        'ulamadata' => 10000.00,
        'veripine' => 1000.00,
        '2sureverify' => 5000.00,
        'vtpass' => 10000.00,
    ];

    /**
     * Build a least-privilege non-login service context for autonomous worker checks.
     * Explicitly denies wallet, withdrawal, pricing, approval-decision, and CEO-override permissions.
     *
     * @return array<string, mixed>
     */
    public static function buildWorkerContext(): array
    {
        return [
            'user_id' => null,
            'user' => null,
            'service_actor_id' => 'svc_hacos_automation_worker',
            'platform_role' => 'automation_worker',
            'hacos_role' => 'automation_worker',
            'is_ceo' => false,
            'is_primary_superadmin' => false,
            'is_chief_of_staff' => false,
            'is_auditor' => false,
            'is_read_only' => false,
            'is_department_scoped' => false,
            'scoped_departments' => [],
            'country_scope' => 'NG',
            'permissions' => [
                'hacos.automation.execute',
                'hacos.reports.build',
                'hacos.reports.export',
                'hacos.cs.triage',
                'hacos.knowledge.read',
                'hacos.finance.reconcile',
                'hacos.ai.execute',
            ],
            'denied_permissions' => [
                'hacos.ceo.governance',
                'hacos.role.ceo',
                'hacos.roles.manage',
                'hacos.permissions.manage',
                'hacos.sessions.manage',
                'hacos.data.write',
                'hacos.tasks.verify',
                'hacos.approvals.decide',
                'wallet',
                'withdrawals',
                'accounting_adjust',
                'pricing_write',
                'credentials_write',
            ],
            'actor_class' => 'system',
            'is_ai_actor' => false,
        ];
    }

    /**
     * Phase 3: Autonomous CS Ticket Autopilot.
     * Finds open `support_tickets` without an existing `hacos_cs_ticket_analyses` row, runs grounded
     * PII-redacted triage, drafts a human-reviewable reply via live AI gateway, and escalates overdue
     * or high-risk complaints to the responsible department (never mutating wallets or promising refunds).
     *
     * @return array<string, mixed>
     */
    public static function runCustomerServiceAutopilot(Database $db, array $ctx, Request $request, int $limit = 10): array
    {
        $summary = [
            'open_tickets_checked' => 0,
            'triaged' => 0,
            'drafts_created' => 0,
            'escalations_created' => 0,
            'errors' => [],
            'details' => [],
        ];

        try {
            $openTickets = $db->fetchAll(
                'SELECT t.id, t.ticket_number, t.subject, t.category, t.priority, t.status, t.created_at
                 FROM support_tickets t
                 LEFT JOIN hacos_cs_ticket_analyses a ON a.ticket_id = t.id
                 WHERE t.status IN ("open", "pending") AND a.id IS NULL
                 ORDER BY t.created_at ASC
                 LIMIT ' . max(1, min(25, $limit))
            );
        } catch (Throwable $e) {
            $summary['errors'][] = 'ticket_scan_failed: ' . mb_substr($e->getMessage(), 0, 140);
            return $summary;
        }

        $summary['open_tickets_checked'] = count($openTickets);

        foreach ($openTickets as $ticket) {
            $tid = (string)$ticket['id'];
            $tRef = (string)($ticket['ticket_number'] ?? $tid);
            $ageHours = max(0, (int)floor((time() - (strtotime((string)$ticket['created_at']) ?: time())) / 3600));
            $item = ['ticket_id' => $tid, 'age_hours' => $ageHours];

            try {
                // 1. Grounded PII-redacted triage via existing CS Intelligence service
                $analysis = HacosCustomerServiceIntelligenceService::triageTicket($db, $ctx, [
                    'ticket_id' => $tid,
                ], $request);
                $summary['triaged']++;
                $item['analysis_id'] = $analysis['id'] ?? null;
                $item['intent'] = $analysis['intent_category'] ?? null;
                $item['recommended_department'] = $analysis['recommended_department'] ?? 'CS';
                $item['sla_risk'] = $analysis['sla_risk'] ?? 'low';

                // 2. Draft human-reviewable AI reply (never auto-sends or commits refunds)
                $existingDraft = $db->fetchOne(
                    'SELECT id FROM hacos_cs_reply_drafts WHERE ticket_id = :tid LIMIT 1',
                    ['tid' => $tid]
                );
                if (!$existingDraft) {
                    $csAiId = self::selectCsSpecialistId($db, $ticket, $analysis);
                    $draft = HacosCustomerServiceIntelligenceService::createReplyDraft($db, $ctx, [
                        'ticket_id' => $tid,
                        'ai_employee_id' => $csAiId,
                        'idempotency_key' => 'auto_cs_' . $tid,
                        'guidance' => 'Provide a helpful, accurate answer grounded in HambakTech policies. For referral, wallet, refund, or identity issues, clearly outline next steps and note that sensitive changes require supervisor review.',
                    ], $request);
                    $summary['drafts_created']++;
                    $item['draft_id'] = $draft['id'] ?? null;
                    $item['draft_code'] = $draft['draft_code'] ?? null;
                    $item['draft_owner_ai_id'] = $csAiId;
                    $item['generation_mode'] = $draft['generation_mode'] ?? null;
                }

                // 3. Escalate if overdue (>12h), non-CS route, or elevated SLA risk
                $targetDept = strtoupper((string)($analysis['recommended_department'] ?? 'CS'));
                $slaRisk = strtolower((string)($analysis['sla_risk'] ?? 'low'));
                $needsEscalation = ($ageHours >= 12) || ($targetDept !== 'CS') || in_array($slaRisk, ['high', 'critical'], true);

                if ($needsEscalation) {
                    $escExists = $db->fetchOne(
                        'SELECT id FROM hacos_cs_escalations WHERE ticket_id = :tid AND status IN ("open", "acknowledged") LIMIT 1',
                        ['tid' => $tid]
                    );
                    if (!$escExists) {
                        $escId = Security::generateUuid();
                        $escCode = 'ESC-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
                        $escSev = ($ageHours >= 48 || $slaRisk === 'critical') ? 'high' : 'medium';
                        $reason = $ageHours >= 12
                            ? sprintf('Ticket %s remained unattended for %d hour(s). Auto-triaged as %s and queued with AI draft for supervisor review.', $tRef, $ageHours, (string)($analysis['intent_category'] ?? 'general'))
                            : sprintf('Ticket %s requires %s department review (%s SLA risk).', $tRef, $targetDept, $slaRisk);

                        $db->execute(
                            'INSERT INTO hacos_cs_escalations
                             (id, escalation_code, ticket_id, from_department_code, target_department_code, severity, reason, status, escalated_by_user_id)
                             VALUES (:id, :code, :tid, "CS", :td, :sev, :rsn, "open", "svc_hacos_automation_worker")',
                            [
                                'id' => $escId,
                                'code' => $escCode,
                                'tid' => $tid,
                                'td' => $targetDept ?: 'CS',
                                'sev' => $escSev,
                                'rsn' => $reason . ' | Evidence: ' . (string)($analysis['grounded_summary'] ?? 'Auto-triaged by HACOS CS autopilot.'),
                            ]
                        );
                        $summary['escalations_created']++;
                        $item['escalation_code'] = $escCode;

                        HacosNotificationService::notifyGovernanceAlert(
                            $db,
                            'cs_ticket_escalated',
                            "Unhandled Ticket Escalated: {$tRef}",
                            $reason,
                            $targetDept ?: 'CS',
                            $escSev,
                            'cs_escalation',
                            $escId
                        );
                    }
                }
            } catch (Throwable $e) {
                $item['error'] = mb_substr($e->getMessage(), 0, 180);
                $summary['errors'][] = $tid . ': ' . $item['error'];
            }

            $summary['details'][] = $item;
        }

        return $summary;
    }

    /**
     * Phase 4: Proactive 10-vector Business Risk & Compliance Monitoring.
     * Creates deduplicated open rows in `hacos_executive_alerts`, `hacos_ops_incidents`, and
     * `hacos_security_events`, and alerts CEO/department heads ONLY on newly opened findings.
     *
     * @return array<string, mixed>
     */
    public static function runProactiveMonitoring(Database $db, ?string $apiRoot = null): array
    {
        $root = $apiRoot ?: dirname(__DIR__, 2);
        $publicRoot = dirname($root);
        $findings = [];
        $alertsOpened = 0;
        $alertsUpdated = 0;
        $incidentsOpened = 0;
        $secEventsOpened = 0;

        // 1. Financial discrepancy — ALL wallets vs wallet_ledger (including superadmin!)
        try {
            $walRows = $db->fetchAll(
                'SELECT w.id, COALESCE(u.role, "customer") AS role,
                        ROUND(w.balance, 2) AS bal,
                        ROUND(COALESCE(SUM(CASE WHEN l.entry_type = "credit" THEN l.amount ELSE -l.amount END), 0), 2) AS ledger_net
                 FROM wallets w
                 LEFT JOIN wallet_ledger l ON l.wallet_id = w.id
                 LEFT JOIN users u ON u.id = w.user_id
                 GROUP BY w.id, u.role, w.balance
                 HAVING ABS(w.balance - COALESCE(SUM(CASE WHEN l.entry_type = "credit" THEN l.amount ELSE -l.amount END), 0)) > 0.009'
            );
            $mismatchCount = count($walRows);
            $totalAbsDelta = 0.0;
            foreach ($walRows as $wr) {
                $totalAbsDelta += abs((float)$wr['bal'] - (float)$wr['ledger_net']);
            }
            if ($mismatchCount > 0) {
                $findings[] = [
                    'code' => 'MON-FIN-WALLET-DELTA',
                    'source' => 'proactive_finance_monitor',
                    'dept' => 'FIN',
                    'severity' => 'critical',
                    'title' => sprintf('%d wallet(s) show balance-vs-ledger mismatch (₦%s gross delta)', $mismatchCount, number_format($totalAbsDelta, 2)),
                    'details' => sprintf('Live scan across all wallets detected %d mismatched account(s) totaling ₦%s gross variance (includes pre-ledger opening balances such as wal_superadmin +₦500,000.00). Requires CEO-approved reconciliation journal — zero balances altered automatically.', $mismatchCount, number_format($totalAbsDelta, 2)),
                    'incident_component' => 'wallets_ledger',
                ];
            } else {
                self::resolveStaleAlert($db, 'MON-FIN-WALLET-DELTA');
            }
        } catch (Throwable) {
        }

        // 1b. Unreconciled accounting_entries
        try {
            $unrec = $db->fetchOne(
                'SELECT COUNT(*) AS cnt, ROUND(COALESCE(SUM(gross_amount), 0), 2) AS gross,
                        SUM(CASE WHEN payment_channel = "bank_transfer" AND wallet_liability_delta = 0 THEN 1 ELSE 0 END) AS zero_delta_bank
                 FROM accounting_entries WHERE reconciliation_status = "unreconciled"'
            );
            $unrecCnt = (int)($unrec['cnt'] ?? 0);
            if ($unrecCnt > 0) {
                $findings[] = [
                    'code' => 'MON-FIN-UNRECONCILED-ENTRIES',
                    'source' => 'proactive_finance_monitor',
                    'dept' => 'FIN',
                    'severity' => ((int)($unrec['zero_delta_bank'] ?? 0) > 0) ? 'high' : 'warning',
                    'title' => sprintf('%d unreconciled accounting entries (₦%s gross)', $unrecCnt, number_format((float)($unrec['gross'] ?? 0), 2)),
                    'details' => sprintf('%d wallet_funding entries await settlement confirmation (%d bank transfer entry with ₦0.00 wallet delta). CEO approval required before marking reconciled.', $unrecCnt, (int)($unrec['zero_delta_bank'] ?? 0)),
                    'incident_component' => null,
                ];
            } else {
                self::resolveStaleAlert($db, 'MON-FIN-UNRECONCILED-ENTRIES');
            }
        } catch (Throwable) {
        }

        // 2. Negative & zero service margins (active telecom_plans + service_catalogue)
        try {
            $tpNeg = $db->fetchOne(
                'SELECT COUNT(*) AS cnt, ROUND(MIN(price - wholesale_cost), 2) AS worst_margin
                 FROM telecom_plans WHERE is_active = 1 AND wholesale_cost >= price'
            );
            $scNeg = $db->fetchOne(
                'SELECT COUNT(*) AS cnt, ROUND(MIN(selling_price - wholesale_cost), 2) AS worst_margin
                 FROM service_catalogue WHERE is_active = 1 AND wholesale_cost >= selling_price'
            );
            $tpCnt = (int)($tpNeg['cnt'] ?? 0);
            $scCnt = (int)($scNeg['cnt'] ?? 0);
            if ($tpCnt > 0 || $scCnt > 0) {
                $findings[] = [
                    'code' => 'MON-FIN-NEGATIVE-MARGINS',
                    'source' => 'proactive_margin_monitor',
                    'dept' => 'FIN',
                    'severity' => 'critical',
                    'title' => sprintf('%d active loss-making/zero-margin catalog items (%d telecom, %d services)', $tpCnt + $scCnt, $tpCnt, $scCnt),
                    'details' => sprintf('Active retail exposure: %d telecom plans below/at wholesale (worst ₦%s/unit) and %d service catalogue items below/at cost (worst ₦%s/unit). Prices NOT altered automatically; CEO pricing approval required.', $tpCnt, number_format((float)($tpNeg['worst_margin'] ?? 0), 2), $scCnt, number_format((float)($scNeg['worst_margin'] ?? 0), 2)),
                    'incident_component' => 'pricing_catalogue',
                ];
            } else {
                self::resolveStaleAlert($db, 'MON-FIN-NEGATIVE-MARGINS');
            }
        } catch (Throwable) {
        }

        // 3. Low external provider wallet balances
        try {
            $providers = $db->fetchAll(
                'SELECT id, name, provider_type, is_active, balance, last_ping_status, last_ping_at
                 FROM providers WHERE is_active = 1'
            );
            foreach ($providers as $prov) {
                $pid = strtolower((string)$prov['id']);
                $bal = (float)($prov['balance'] ?? 0);
                if (isset(self::PROVIDER_LOW_BALANCE_THRESHOLDS[$pid])) {
                    $thresh = self::PROVIDER_LOW_BALANCE_THRESHOLDS[$pid];
                    $code = 'MON-PRV-LOW-BAL-' . strtoupper(preg_replace('/[^A-Z0-9]/', '', strtoupper($pid)) ?: 'PRV');
                    if ($bal < $thresh) {
                        $findings[] = [
                            'code' => $code,
                            'source' => 'proactive_provider_monitor',
                            'dept' => 'FIN',
                            'severity' => ($bal < ($thresh * 0.25)) ? 'critical' : 'high',
                            'title' => sprintf('Low provider float: %s at ₦%s (threshold ₦%s)', (string)$prov['name'], number_format($bal, 2), number_format($thresh, 2)),
                            'details' => sprintf('Active provider %s balance is ₦%s, below the ₦%s operating threshold. CEO approval required to fund wallet.', $pid, number_format($bal, 2), number_format($thresh, 2)),
                            'incident_component' => 'provider:' . $pid,
                        ];
                    } else {
                        self::resolveStaleAlert($db, $code);
                    }
                }

                // 7a. Provider downtime
                $ping = strtolower((string)($prov['last_ping_status'] ?? ''));
                $downCode = 'MON-PRV-DOWN-' . strtoupper(preg_replace('/[^A-Z0-9]/', '', strtoupper($pid)) ?: 'PRV');
                if ($ping !== '' && !in_array($ping, ['operational', 'ok', 'healthy'], true)) {
                    $findings[] = [
                        'code' => $downCode,
                        'source' => 'proactive_provider_monitor',
                        'dept' => 'API',
                        'severity' => 'high',
                        'title' => sprintf('External provider degraded: %s (%s)', (string)$prov['name'], $ping),
                        'details' => sprintf('Active provider %s last reported ping status "%s". Verify endpoint availability and failover routing.', $pid, $ping),
                        'incident_component' => 'provider:' . $pid,
                    ];
                } else {
                    self::resolveStaleAlert($db, $downCode);
                }
            }
        } catch (Throwable) {
        }

        // 4. Recent failed transactions spike (last 24h)
        try {
            $failRow = $db->fetchOne(
                'SELECT COUNT(*) AS cnt, ROUND(COALESCE(SUM(amount), 0), 2) AS total_amt
                 FROM transactions WHERE status = "failed" AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)'
            );
            $failCnt = (int)($failRow['cnt'] ?? 0);
            if ($failCnt >= 5) {
                $findings[] = [
                    'code' => 'MON-OPS-FAILED-TX-24H',
                    'source' => 'proactive_ops_monitor',
                    'dept' => 'OPS',
                    'severity' => ($failCnt >= 20) ? 'critical' : 'high',
                    'title' => sprintf('%d failed transactions in last 24h (₦%s)', $failCnt, number_format((float)($failRow['total_amt'] ?? 0), 2)),
                    'details' => 'Investigate provider error codes, retryability, and refund parity across telecom and identity queues.',
                    'incident_component' => 'transactions_24h',
                ];
            } else {
                self::resolveStaleAlert($db, 'MON-OPS-FAILED-TX-24H');
            }
        } catch (Throwable) {
        }

        // 5. Delayed / stuck orders older than 24h
        try {
            $stuckMod = (int)(($db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM modification_requests WHERE status IN ("pending", "processing") AND created_at < DATE_SUB(NOW(), INTERVAL 24 HOUR)'
            ))['cnt'] ?? 0);
            $stuckTel = (int)(($db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM telecom_orders WHERE status IN ("pending", "processing") AND created_at < DATE_SUB(NOW(), INTERVAL 24 HOUR)'
            ))['cnt'] ?? 0);
            if ($stuckMod > 0 || $stuckTel > 0) {
                $findings[] = [
                    'code' => 'MON-OPS-STUCK-ORDERS',
                    'source' => 'proactive_ops_monitor',
                    'dept' => 'OPS',
                    'severity' => 'high',
                    'title' => sprintf('%d delayed orders pending >24h (%d modification, %d telecom)', $stuckMod + $stuckTel, $stuckMod, $stuckTel),
                    'details' => 'Manual/async orders have exceeded the 24-hour processing threshold. Review fulfilment queue and update customer status.',
                    'incident_component' => 'order_fulfilment',
                ];
            } else {
                self::resolveStaleAlert($db, 'MON-OPS-STUCK-ORDERS');
            }
        } catch (Throwable) {
        }

        // 6. Unhandled / repeated customer complaints
        try {
            $oldTck = $db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM support_tickets WHERE status IN ("open", "pending") AND created_at < DATE_SUB(NOW(), INTERVAL 12 HOUR)'
            );
            $oldCnt = (int)($oldTck['cnt'] ?? 0);
            if ($oldCnt > 0) {
                $findings[] = [
                    'code' => 'MON-CS-UNHANDLED-TICKETS',
                    'source' => 'proactive_cs_monitor',
                    'dept' => 'CS',
                    'severity' => ($oldCnt >= 3) ? 'high' : 'warning',
                    'title' => sprintf('%d customer support ticket(s) open >12h', $oldCnt),
                    'details' => 'CS autopilot has queued grounded analyses and AI drafts awaiting supervisor review/dispatch.',
                    'incident_component' => null,
                ];
            } else {
                self::resolveStaleAlert($db, 'MON-CS-UNHANDLED-TICKETS');
            }
        } catch (Throwable) {
        }

        // 7b. Unhealthy / credit-exhausted AI provider circuits (open OR half_open with billing error)
        try {
            $problemCircuits = $db->fetchAll(
                'SELECT c.provider_id, c.circuit_state, c.consecutive_failures, c.last_error_code, p.display_name, p.status AS provider_status
                 FROM hacos_ai_provider_circuits c
                 LEFT JOIN hacos_ai_providers p ON p.id = c.provider_id'
            );
            $activeCircuitAlertCodes = [];
            foreach ($problemCircuits as $oc) {
                $pid = (string)$oc['provider_id'];
                $code = 'MON-AI-CIRCUIT-' . strtoupper(preg_replace('/[^A-Z0-9]/', '', strtoupper($pid)) ?: 'PRV');
                $state = strtolower((string)($oc['circuit_state'] ?? 'closed'));
                $errCode = strtoupper((string)($oc['last_error_code'] ?? ''));
                $isActiveProv = strtolower((string)($oc['provider_status'] ?? 'active')) === 'active';
                $isBillingErr = in_array($errCode, ['AI_INSUFFICIENT_CREDITS', 'AI_SPENDING_LIMIT_REACHED', 'AI_INVALID_PROJECT_CONFIG'], true);
                if ($isActiveProv && ($state === 'open' || ($state === 'half_open' && $isBillingErr))) {
                    $activeCircuitAlertCodes[$code] = true;
                    $findings[] = [
                        'code' => $code,
                        'source' => 'proactive_ai_monitor',
                        'dept' => 'TECH',
                        'severity' => 'high',
                        'title' => sprintf('AI provider circuit %s: %s (%s)', strtoupper($state), (string)($oc['display_name'] ?: $pid), $errCode ?: 'UNHEALTHY'),
                        'details' => sprintf('Provider %s has circuit=%s, %d consecutive failure(s) (last code: %s). Deterministic fallback stays active until provider credits/config recover.', $pid, $state, (int)($oc['consecutive_failures'] ?? 0), $errCode ?: 'unknown'),
                        'incident_component' => 'ai_provider:' . $pid,
                    ];
                } else {
                    self::resolveStaleAlert($db, $code);
                }
            }
            $openCircuitAlerts = $db->fetchAll(
                'SELECT alert_code FROM hacos_executive_alerts WHERE alert_code LIKE "MON-AI-CIRCUIT-%" AND status = "open"'
            );
            foreach ($openCircuitAlerts as $oca) {
                $ac = (string)($oca['alert_code'] ?? '');
                if ($ac !== '' && !isset($activeCircuitAlertCodes[$ac])) {
                    self::resolveStaleAlert($db, $ac);
                }
            }
        } catch (Throwable) {
        }

        // 8. Database / PHP Fatal error tail check in api/error_log
        try {
            $errLogPath = $root . '/error_log';
            if (is_file($errLogPath) && is_readable($errLogPath)) {
                $tail = self::readFileTail($errLogPath, 200);
                $conn1203 = 0;
                $conn1040 = 0;
                $phpFatals = 0;
                $latestConnTs = 0;
                $latestFatalTs = 0;
                $cutoff = time() - (48 * 3600);
                foreach ($tail as $line) {
                    $entryTs = null;
                    if (preg_match('/^\[([^\]]+)\]/', $line, $m)) {
                        $ts = strtotime($m[1]);
                        if ($ts !== false) {
                            $entryTs = $ts;
                            if ($ts < $cutoff) {
                                continue;
                            }
                        }
                    }
                    if (stripos($line, 'max_user_connections') !== false || stripos($line, '[1203]') !== false) {
                        $conn1203++;
                        if ($entryTs !== null && $entryTs > $latestConnTs) {
                            $latestConnTs = $entryTs;
                        }
                    }
                    if (stripos($line, 'too many connections') !== false || stripos($line, '[1040]') !== false) {
                        $conn1040++;
                        if ($entryTs !== null && $entryTs > $latestConnTs) {
                            $latestConnTs = $entryTs;
                        }
                    }
                    $isTempProbeLine = (bool)preg_match('/(_tmp_|_cos_probe|_probe_|_lint_check_|_mig_verify_|_hacos_|_pa_verify_|_tgd_audit_|_audit_)/i', $line);
                    if (stripos($line, 'PHP Fatal error') !== false && !$isTempProbeLine) {
                        $phpFatals++;
                        if ($entryTs !== null && $entryTs > $latestFatalTs) {
                            $latestFatalTs = $entryTs;
                        }
                    }
                }
                if ($conn1203 > 0 || $conn1040 > 0) {
                    $latestConnStr = $latestConnTs > 0 ? (gmdate('Y-m-d H:i:s', $latestConnTs) . ' UTC') : 'unknown';
                    $findings[] = [
                        'code' => 'MON-TECH-MYSQL-1203',
                        'source' => 'proactive_infra_monitor',
                        'dept' => 'TECH',
                        'severity' => 'critical',
                        'title' => sprintf('MySQL connection exhaustion in last 48h (1203: %d, 1040: %d)', $conn1203, $conn1040),
                        'details' => sprintf('Latest match: %s (snapshot: %s UTC). Review cron overlap, retry/backoff deployment in config/database.php, and hosting connection ceiling.', $latestConnStr, gmdate('Y-m-d H:i:s')),
                        'incident_component' => 'mysql_pool',
                        'security_event' => 'infra_availability',
                    ];
                } else {
                    self::resolveStaleAlert($db, 'MON-TECH-MYSQL-1203');
                }
                if ($phpFatals > 0) {
                    $latestFatalStr = $latestFatalTs > 0 ? (gmdate('Y-m-d H:i:s', $latestFatalTs) . ' UTC') : 'unknown';
                    $findings[] = [
                        'code' => 'MON-DEV-PHP-FATALS',
                        'source' => 'proactive_infra_monitor',
                        'dept' => 'DEV',
                        'severity' => 'high',
                        'title' => sprintf('%d PHP Fatal error(s) logged in last 48h', $phpFatals),
                        'details' => sprintf('Latest fatal: %s (snapshot: %s UTC). Inspect api/error_log tail via HacosForensicLogAnalyzer and verify deployed patches.', $latestFatalStr, gmdate('Y-m-d H:i:s')),
                        'incident_component' => 'php_runtime',
                    ];
                } else {
                    self::resolveStaleAlert($db, 'MON-DEV-PHP-FATALS');
                }
            }
        } catch (Throwable) {
        }

        // 9. Department performance / stale reconciliation / expired approvals
        try {
            $lastRecon = $db->fetchOne('SELECT created_at FROM hacos_finance_recon_runs ORDER BY created_at DESC LIMIT 1');
            $reconHours = $lastRecon ? ((time() - (strtotime((string)$lastRecon['created_at']) ?: 0)) / 3600) : 9999;
            if ($reconHours > 26) {
                $findings[] = [
                    'code' => 'MON-FIN-STALE-RECON',
                    'source' => 'proactive_dept_monitor',
                    'dept' => 'FIN',
                    'severity' => 'high',
                    'title' => sprintf('Finance reconciliation stale (last run %.1f hours ago)', $reconHours),
                    'details' => 'Automated daily reconciliation runner will refresh snapshot; verify FIN worker health.',
                    'incident_component' => null,
                ];
            } else {
                self::resolveStaleAlert($db, 'MON-FIN-STALE-RECON');
            }

            $overdueTasks = (int)(($db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status NOT IN ("completed", "cancelled") AND due_at IS NOT NULL AND due_at < NOW()'
            ))['cnt'] ?? 0);
            if ($overdueTasks > 0) {
                $findings[] = [
                    'code' => 'MON-OPS-OVERDUE-TASKS',
                    'source' => 'proactive_dept_monitor',
                    'dept' => 'EXEC',
                    'severity' => 'warning',
                    'title' => sprintf('%d overdue department task(s)', $overdueTasks),
                    'details' => 'Department heads should review overdue items in HACOS Tasks & Projects.',
                    'incident_component' => null,
                ];
            } else {
                self::resolveStaleAlert($db, 'MON-OPS-OVERDUE-TASKS');
            }
        } catch (Throwable) {
        }

        // 10. Security & compliance checks
        try {
            $backupZip = $publicRoot . '/.deploy_backups.zip';
            if (file_exists($backupZip)) {
                $sizeMb = round(((int)@filesize($backupZip)) / (1024 * 1024), 1);
                $findings[] = [
                    'code' => 'MON-SEC-BACKUP-IN-WEBROOT',
                    'source' => 'proactive_security_monitor',
                    'dept' => 'COMP',
                    'severity' => 'high',
                    'title' => sprintf('Archive .deploy_backups.zip (%.1f MB) present in public_html', $sizeMb),
                    'details' => 'Backup archive resides inside webroot (HTTP 403 protected). CEO approval requested to relocate outside public_html.',
                    'incident_component' => null,
                    'security_event' => 'backup_exposure_risk',
                ];
            } else {
                self::resolveStaleAlert($db, 'MON-SEC-BACKUP-IN-WEBROOT');
            }

            $cronSecret = trim((string)(getenv('CRON_SECRET') ?: getenv('HACOS_CRON_SECRET') ?: ''));
            if ($cronSecret === '') {
                $findings[] = [
                    'code' => 'MON-SEC-CRON-SECRET-UNSET',
                    'source' => 'proactive_security_monitor',
                    'dept' => 'TECH',
                    'severity' => 'warning',
                    'title' => 'CRON_SECRET / HACOS_CRON_SECRET unset in environment',
                    'details' => 'HTTP cron triggers remain strictly blocked (fail-closed 403); CLI cron runs normally. Set secret only if authenticated HTTP cron triggers are needed.',
                    'incident_component' => null,
                    'security_event' => 'configuration_hardening',
                ];
            } else {
                self::resolveStaleAlert($db, 'MON-SEC-CRON-SECRET-UNSET');
            }
        } catch (Throwable) {
        }

        // Persist findings cleanly with deduplication
        foreach ($findings as $f) {
            $existing = $db->fetchOne(
                'SELECT id, status FROM hacos_executive_alerts WHERE alert_code = :code LIMIT 1',
                ['code' => $f['code']]
            );
            if ($existing) {
                $wasClosed = ($existing['status'] ?? '') !== 'open';
                $db->execute(
                    'UPDATE hacos_executive_alerts SET title = :t, details = :d, severity = :s, status = "open", resolved_at = NULL WHERE id = :id',
                    ['id' => $existing['id'], 't' => mb_substr($f['title'], 0, 180), 'd' => $f['details'], 's' => $f['severity']]
                );
                if ($wasClosed) {
                    $alertsOpened++;
                } else {
                    $alertsUpdated++;
                }
                // Always ensure critical/high alerts (new, reopened, OR previously taskless) have an active owned task
                if (in_array($f['severity'], ['critical', 'high'], true)) {
                    self::ensureDepartmentTaskForAlert($db, $f, $wasClosed);
                }
            } else {
                $alertId = Security::generateUuid();
                $db->execute(
                    'INSERT INTO hacos_executive_alerts
                     (id, alert_code, source_module, department_code, country_code, severity, title, details, status, created_at)
                     VALUES (:id, :code, :src, :dc, "NG", :sev, :title, :details, "open", NOW())',
                    [
                        'id' => $alertId,
                        'code' => $f['code'],
                        'src' => $f['source'],
                        'dc' => $f['dept'],
                        'sev' => $f['severity'],
                        'title' => mb_substr($f['title'], 0, 180),
                        'details' => $f['details'],
                    ]
                );
                $alertsOpened++;

                // Dispatch CEO/department notification only on newly opened alerts
                HacosNotificationService::notifyGovernanceAlert(
                    $db,
                    'proactive_monitor_' . strtolower($f['dept']),
                    $f['title'],
                    $f['details'],
                    $f['dept'],
                    $f['severity'] === 'warning' ? 'warning' : ($f['severity'] === 'critical' ? 'critical' : 'high'),
                    'executive_alert',
                    $alertId
                );
                // Auto-assign an internal department task to the responsible department head (deduped by task_code)
                if (in_array($f['severity'], ['critical', 'high'], true)) {
                    self::ensureDepartmentTaskForAlert($db, $f, false);
                }
            }

            // High/critical operational incidents -> hacos_ops_incidents (deduped by unique incident_code)
            if (!empty($f['incident_component']) && in_array($f['severity'], ['critical', 'high'], true)) {
                $incCode = mb_substr('INC-' . $f['code'], 0, 64);
                $incExists = $db->fetchOne(
                    'SELECT id, status FROM hacos_ops_incidents WHERE incident_code = :c LIMIT 1',
                    ['c' => $incCode]
                );
                if (!$incExists) {
                    $db->execute(
                        'INSERT INTO hacos_ops_incidents
                         (id, incident_code, title, severity, status, department_code, country_code, affected_component, summary, postmortem_required, created_at, updated_at)
                         VALUES (:id, :code, :t, :s, "open", :dc, "NG", :comp, :sum, :pm, NOW(), NOW())',
                        [
                            'id' => Security::generateUuid(),
                            'code' => $incCode,
                            't' => mb_substr($f['title'], 0, 180),
                            's' => $f['severity'] === 'critical' ? 'sev1' : 'sev2',
                            'dc' => $f['dept'],
                            'comp' => mb_substr((string)$f['incident_component'], 0, 110),
                            'sum' => $f['details'],
                            'pm' => $f['severity'] === 'critical' ? 1 : 0,
                        ]
                    );
                    $incidentsOpened++;
                } elseif (in_array(($incExists['status'] ?? ''), ['resolved', 'closed'], true)) {
                    $db->execute(
                        'UPDATE hacos_ops_incidents SET status = "open", resolved_at = NULL, title = :t, summary = :sum, updated_at = NOW() WHERE id = :id',
                        ['id' => $incExists['id'], 't' => mb_substr($f['title'], 0, 180), 'sum' => $f['details']]
                    );
                }
            }

            // Security / compliance events -> hacos_security_events (deduped by unique event_code; uses exact schema ENUMs)
            if (!empty($f['security_event'])) {
                $secCode = mb_substr('SEC-' . $f['code'], 0, 64);
                $secSev = match ($f['severity']) {
                    'critical' => 'critical',
                    'high' => 'high',
                    'warning' => 'medium',
                    default => 'low',
                };
                $secExists = $db->fetchOne(
                    'SELECT id, status FROM hacos_security_events WHERE event_code = :c LIMIT 1',
                    ['c' => $secCode]
                );
                if (!$secExists) {
                    $db->execute(
                        'INSERT INTO hacos_security_events
                         (id, event_code, category, severity, action_taken, department_code, country_code, summary, redacted_payload_json, status, created_at)
                         VALUES (:id, :code, "posture_scan", :sev, "flagged", :dc, "NG", :sum, :pl, "open", NOW())',
                        [
                            'id' => Security::generateUuid(),
                            'code' => $secCode,
                            'sev' => $secSev,
                            'dc' => $f['dept'],
                            'sum' => mb_substr($f['title'], 0, 240),
                            'pl' => json_encode(['alert_code' => $f['code'], 'finding_type' => (string)$f['security_event'], 'detail' => mb_substr($f['details'], 0, 300)], JSON_UNESCAPED_SLASHES) ?: '{}',
                        ]
                    );
                    $secEventsOpened++;
                } elseif (($secExists['status'] ?? '') !== 'open') {
                    $db->execute(
                        'UPDATE hacos_security_events SET status = "open", resolved_at = NULL, summary = :sum WHERE id = :id',
                        ['id' => $secExists['id'], 'sum' => mb_substr($f['title'], 0, 240)]
                    );
                }
            }
        }

        return [
            'findings_detected' => count($findings),
            'alerts_opened' => $alertsOpened,
            'alerts_updated' => $alertsUpdated,
            'incidents_opened' => $incidentsOpened,
            'security_events_opened' => $secEventsOpened,
            'finding_codes' => array_column($findings, 'code'),
        ];
    }

    /**
     * Refresh finance reconciliation snapshot automatically if stale (>20h). Non-destructive read-only scan.
     *
     * @return array<string, mixed>
     */
    public static function runScheduledReconciliationIfStale(Database $db, array $ctx, Request $request, int $staleHours = 20): array
    {
        try {
            $last = $db->fetchOne('SELECT id, run_code, created_at FROM hacos_finance_recon_runs ORDER BY created_at DESC LIMIT 1');
            if ($last) {
                $ageH = (time() - (strtotime((string)$last['created_at']) ?: 0)) / 3600;
                if ($ageH < $staleHours) {
                    return ['status' => 'skipped_fresh', 'last_run_code' => $last['run_code'], 'age_hours' => round($ageH, 2)];
                }
            }
            $res = HacosFinanceService::runReconciliation($db, $ctx, $request);
            return [
                'status' => 'completed',
                'run_code' => $res['run']['run_code'] ?? ($res['run_code'] ?? null),
                'discrepancy_count' => $res['run']['discrepancy_count'] ?? ($res['discrepancy_count'] ?? null),
            ];
        } catch (Throwable $e) {
            return ['status' => 'error', 'error' => mb_substr($e->getMessage(), 0, 180)];
        }
    }

    /**
     * Phase 5: Deliver a generated scheduled report to CEO/executive inbox via in-app notification
     * (and SMTP email when configured) and log an honest record in `hacos_report_deliveries`.
     *
     * @param array<string, mixed> $report
     * @return array<string, mixed>
     */
    public static function deliverReportAutomatically(Database $db, array $ctx, array $report, Request $request): array
    {
        $reportId = (string)($report['id'] ?? '');
        $reportCode = (string)($report['report_code'] ?? '');
        if ($reportId === '') {
            return ['delivered' => false, 'reason' => 'missing_report_id'];
        }

        $dept = strtoupper((string)($report['department_code'] ?? 'EXEC')) ?: 'EXEC';
        $cc = strtoupper((string)($report['country_code'] ?? 'NG')) ?: 'NG';
        $title = (string)($report['title'] ?? 'HACOS Scheduled Report');
        $summaryMd = (string)($report['summary_markdown'] ?? '');
        $summaryBytes = strlen($summaryMd);
        $summarySha = hash('sha256', $summaryMd);
        $results = [];

        // 1. Always deliver reliably to in-app executive notification center
        try {
            $dispatchRes = HacosNotificationService::dispatch(
                $db,
                'scheduled_report_delivered',
                mb_substr("[Report] {$reportCode}: {$title}", 0, 175),
                mb_substr($summaryMd, 0, 1800),
                [],
                [
                    'department_code' => $dept,
                    'severity' => (stripos($summaryMd, 'critical') !== false || preg_match('/open_alerts[^0-9]*([1-9]\d*)/i', $summaryMd)) ? 'warning' : 'info',
                    'resource_type' => 'report',
                    'resource_id' => $reportId,
                    'action_link' => '/admin/hacos/reporting-automation',
                    'include_ceo' => true,
                    'email' => false,
                    'sms' => false,
                ]
            );
            $recCount = (int)($dispatchRes['recipients_count'] ?? 0);
            $db->execute(
                'INSERT INTO hacos_report_deliveries
                 (id, report_id, report_code, channel, recipient, status, file_size_bytes, sha256_hash, smtp_response, department_code, country_code, actor_user_id)
                 VALUES (:id, :rid, :rc, "json_export", :rec, :st, :sz, :sha, :meta, :dc, :cc, :uid)',
                [
                    'id' => Security::generateUuid(),
                    'rid' => $reportId,
                    'rc' => $reportCode,
                    'rec' => "ceo_in_app_inbox ({$recCount})",
                    'st' => $recCount > 0 ? 'generated' : 'failed',
                    'sz' => $summaryBytes,
                    'sha' => $summarySha,
                    'meta' => $recCount > 0 ? "Dispatched to {$recCount} executive in-app inbox(es)." : 'No active executive recipients found.',
                    'dc' => $dept,
                    'cc' => $cc,
                    'uid' => $ctx['user_id'] ?? null,
                ]
            );
            $results['in_app'] = ['status' => $recCount > 0 ? 'delivered_in_app' : 'no_recipients', 'recipients' => $recCount];
        } catch (Throwable $e) {
            $results['in_app'] = ['status' => 'failed', 'error' => mb_substr($e->getMessage(), 0, 160)];
        }

        // 2. Attempt SMTP email delivery honestly only if MailService reports configured (skip duplicates already sent)
        try {
            $mail = new MailService();
            if ($mail->isConfigured()) {
                if (!HacosPermissionService::hasPermissionInContext($ctx, 'hacos.reports.export')) {
                    $db->execute(
                        'INSERT INTO hacos_report_deliveries
                         (id, report_id, report_code, channel, recipient, status, file_size_bytes, sha256_hash, error_message, department_code, country_code, actor_user_id)
                         VALUES (:id, :rid, :rc, "email", "superadmin_recipients", "permission_denied", :sz, :sha, "Caller context lacks hacos.reports.export; email skipped to prevent cron retry loop.", :dc, :cc, :uid)',
                        [
                            'id' => Security::generateUuid(),
                            'rid' => $reportId,
                            'rc' => $reportCode,
                            'sz' => $summaryBytes,
                            'sha' => $summarySha,
                            'dc' => $dept,
                            'cc' => $cc,
                            'uid' => $ctx['user_id'] ?? null,
                        ]
                    );
                    $results['email'] = ['status' => 'permission_denied', 'required_permission' => 'hacos.reports.export'];
                } else {
                    $ceos = $db->fetchAll('SELECT email FROM users WHERE status = "active" AND role IN ("superadmin", "super_admin") AND email IS NOT NULL AND email <> "" LIMIT 3');
                    foreach ($ceos as $c) {
                        $em = strtolower(trim((string)($c['email'] ?? '')));
                        if ($em === '') {
                            continue;
                        }
                        $alreadySent = $db->fetchOne(
                            'SELECT id FROM hacos_report_deliveries WHERE report_id = :rid AND channel = "email" AND recipient = :rec AND status = "sent" LIMIT 1',
                            ['rid' => $reportId, 'rec' => $em]
                        );
                        if ($alreadySent) {
                            $results['email'][] = 'already_sent';
                            continue;
                        }
                        $emailRes = HacosReportingAutomationService::deliverReportEmail($db, $ctx, $reportId, ['recipient_email' => $em], $request);
                        $results['email'][] = $emailRes['delivery']['status'] ?? 'attempted';
                    }
                }
            } else {
                $db->execute(
                    'INSERT INTO hacos_report_deliveries
                     (id, report_id, report_code, channel, recipient, status, file_size_bytes, sha256_hash, error_message, department_code, country_code, actor_user_id)
                     VALUES (:id, :rid, :rc, "email", "superadmin_recipients", "not_configured", :sz, :sha, "SMTP username not configured; delivered via in-app executive digest.", :dc, :cc, :uid)',
                    [
                        'id' => Security::generateUuid(),
                        'rid' => $reportId,
                        'rc' => $reportCode,
                        'sz' => $summaryBytes,
                        'sha' => $summarySha,
                        'dc' => $dept,
                        'cc' => $cc,
                        'uid' => $ctx['user_id'] ?? null,
                    ]
                );
                $results['email'] = ['status' => 'not_configured'];
            }
        } catch (Throwable $e) {
            $results['email'] = ['status' => 'failed', 'error' => mb_substr($e->getMessage(), 0, 160)];
        }

        return ['delivered' => true, 'channels' => $results];
    }

    /**
     * Ensure the monthly OPS SLA report schedule exists (idempotent, additive).
     */
    public static function ensureMonthlyOpsSchedule(Database $db): bool
    {
        try {
            $exists = $db->fetchOne('SELECT id FROM hacos_automation_schedules WHERE id = "has_ops_monthly" OR schedule_code = "SCHED_OPS_MONTHLY_SLA" LIMIT 1');
            if ($exists) {
                return false;
            }
            $computed = HacosReportingAutomationService::computeNextRunUtc('monthly', 'Africa/Lagos', 8, 0, null, 1, null);
            $db->execute(
                'INSERT INTO hacos_automation_schedules
                 (id, schedule_code, name, schedule_kind, target_id, department_code, country_code, cadence, cron_expression, timezone,
                  run_hour, run_minute, day_of_week, day_of_month, interval_minutes, missed_job_policy, next_run_at_utc, status)
                 VALUES
                 ("has_ops_monthly", "SCHED_OPS_MONTHLY_SLA", "Monthly 08:00 WAT Operations SLA Report", "report_generation",
                  "hrd_ops_monthly", "OPS", "NG", "monthly", "0 8 1 * *", "Africa/Lagos", 8, 0, NULL, 1, NULL, "run_once_catchup", :nr, "active")',
                ['nr' => $computed['next_run_at_utc']]
            );
            return true;
        } catch (Throwable) {
            return false;
        }
    }

    /**
     * Route a support ticket reply draft to the most appropriate active CS AI specialist
     * instead of hardcoding a single employee ID.
     *
     * @param array<string, mixed> $ticket
     * @param array<string, mixed> $analysis
     */
    private static function selectCsSpecialistId(Database $db, array $ticket, array $analysis): string
    {
        $cat = strtolower(trim((string)($ticket['category'] ?? '') . ' ' . (string)($analysis['intent_category'] ?? '')));
        $pri = strtolower(trim((string)($ticket['priority'] ?? '')));
        $slaRisk = strtolower(trim((string)($analysis['sla_risk'] ?? 'low')));
        $preferredCodes = ['AIE-CS-SUP1', 'AIE-CS-MGR'];

        if (in_array($pri, ['urgent', 'critical'], true) || in_array($slaRisk, ['high', 'critical'], true)) {
            $preferredCodes = ['AIE-CS-ESC', 'AIE-CS-CMP', 'AIE-CS-MGR'];
        } elseif (preg_match('/refund|complaint|dispute|charge|wallet|debit|fail|fraud/', $cat)) {
            $preferredCodes = ['AIE-CS-CMP', 'AIE-CS-ESC', 'AIE-CS-MGR'];
        } elseif (preg_match('/nin|bvn|verif|modif|telecom|data|airtime|cable|electric|cac|tin|service/', $cat)) {
            $preferredCodes = ['AIE-CS-SUP2', 'AIE-CS-SUP1', 'AIE-CS-MGR'];
        }

        foreach ($preferredCodes as $code) {
            try {
                $row = $db->fetchOne(
                    'SELECT id FROM hacos_ai_employees WHERE employee_code = :c AND status = "active" LIMIT 1',
                    ['c' => $code]
                );
                if (!empty($row['id'])) {
                    return (string)$row['id'];
                }
            } catch (Throwable) {
            }
        }
        try {
            $fallback = $db->fetchOne(
                'SELECT id FROM hacos_ai_employees WHERE department_code = "CS" AND status = "active" ORDER BY is_department_head DESC, employee_code ASC LIMIT 1'
            );
            if (!empty($fallback['id'])) {
                return (string)$fallback['id'];
            }
        } catch (Throwable) {
        }
        return 'aie_aie_cs_sup1';
    }

    /**
     * Ensure active recurring schedules exist for all 13 departments (idempotent, additive).
     * Never alters existing schedules.
     */
    public static function ensureAllDepartmentSchedules(Database $db): int
    {
        $created = 0;
        $defaults = [
            ['id' => 'has_acad_daily', 'code' => 'SCHED_ACAD_DAILY_0810', 'name' => 'Daily Academy (HTDA LMS) Readiness Check', 'dept' => 'ACAD', 'min' => 10],
            ['id' => 'has_api_daily', 'code' => 'SCHED_API_DAILY_0815', 'name' => 'Daily API & Provider Mapping Check', 'dept' => 'API', 'min' => 15],
            ['id' => 'has_comp_daily', 'code' => 'SCHED_COMP_DAILY_0820', 'name' => 'Daily Compliance & Security Posture Check', 'dept' => 'COMP', 'min' => 20],
            ['id' => 'has_cs_daily', 'code' => 'SCHED_CS_DAILY_0825', 'name' => 'Daily Customer Service SLA Check', 'dept' => 'CS', 'min' => 25],
            ['id' => 'has_des_daily', 'code' => 'SCHED_DES_DAILY_0830', 'name' => 'Daily Design & Brand Queue Check', 'dept' => 'DES', 'min' => 30],
            ['id' => 'has_dev_daily', 'code' => 'SCHED_DEV_DAILY_0835', 'name' => 'Daily DEV Engineering & Error Log Check', 'dept' => 'DEV', 'min' => 35],
            ['id' => 'has_hr_daily', 'code' => 'SCHED_HR_DAILY_0840', 'name' => 'Daily AI Workforce Execution Accountability Check', 'dept' => 'HR', 'min' => 40],
            ['id' => 'has_mkt_daily', 'code' => 'SCHED_MKT_DAILY_0845', 'name' => 'Daily Marketing & Growth Signals Check', 'dept' => 'MKT', 'min' => 45],
            ['id' => 'has_sales_daily', 'code' => 'SCHED_SALES_DAILY_0850', 'name' => 'Daily Sales & Reseller Activity Check', 'dept' => 'SALES', 'min' => 50],
            ['id' => 'has_tech_daily', 'code' => 'SCHED_TECH_DAILY_0855', 'name' => 'Daily Tech, Circuits & Infra Health Check', 'dept' => 'TECH', 'min' => 55],
        ];
        foreach ($defaults as $def) {
            try {
                $exists = $db->fetchOne(
                    'SELECT id FROM hacos_automation_schedules WHERE department_code = :dc OR schedule_code = :sc LIMIT 1',
                    ['dc' => $def['dept'], 'sc' => $def['code']]
                );
                if ($exists) {
                    continue;
                }
                $computed = HacosReportingAutomationService::computeNextRunUtc('daily', 'Africa/Lagos', 8, (int)$def['min'], null, null, null);
                $db->execute(
                    'INSERT INTO hacos_automation_schedules
                     (id, schedule_code, name, schedule_kind, target_id, department_code, country_code, cadence, cron_expression, timezone,
                      run_hour, run_minute, day_of_week, day_of_month, interval_minutes, missed_job_policy, next_run_at_utc, status)
                     VALUES
                     (:id, :sc, :nm, "report_generation", "hrd_exec_daily", :dc, "NG", "daily", :cr, "Africa/Lagos", 8, :mn, NULL, NULL, NULL, "run_once_catchup", :nr, "active")',
                    [
                        'id' => $def['id'],
                        'sc' => $def['code'],
                        'nm' => $def['name'],
                        'dc' => $def['dept'],
                        'cr' => sprintf('%d 8 * * *', (int)$def['min']),
                        'mn' => (int)$def['min'],
                        'nr' => $computed['next_run_at_utc'],
                    ]
                );
                $created++;
            } catch (Throwable) {
            }
        }
        return $created;
    }

    /**
     * Auto-escalate overdue TASK-MON-* alert tasks (at most once per 12h per task)
     * so breached SLAs never sit silently in "open" state.
     *
     * @return array<string, mixed>
     */
    public static function escalateOverdueAlertTasks(Database $db): array
    {
        $summary = ['checked' => 0, 'escalated' => 0, 'task_codes' => []];
        try {
            $overdue = $db->fetchAll(
                'SELECT id, task_code, title, department_code, priority, status, due_at, assigned_ai_employee_id, resolution_notes
                 FROM hacos_department_tasks
                 WHERE task_code LIKE "TASK-MON-%"
                   AND status NOT IN ("completed", "cancelled")
                   AND due_at IS NOT NULL
                   AND due_at < NOW()
                 ORDER BY due_at ASC
                 LIMIT 25'
            );
            $summary['checked'] = count($overdue);
            foreach ($overdue as $t) {
                $taskId = (string)$t['id'];
                $taskCode = (string)$t['task_code'];
                $notes = (string)($t['resolution_notes'] ?? '');
                // Dedup escalations to at most once every 24 hours per task using the LATEST marker
                // (Previously preg_match matched the oldest first timestamp forever, spamming every 15 min!)
                if (preg_match_all('/\[sla_escalated_utc=([^\]]+)\]/', $notes, $m) && !empty($m[1])) {
                    $lastMarker = end($m[1]);
                    $lastTs = strtotime((string)$lastMarker);
                    if ($lastTs !== false && (time() - $lastTs) < 86400) {
                        continue;
                    }
                }
                $hoursOverdue = max(1, (int)floor((time() - (strtotime((string)$t['due_at']) ?: time())) / 3600));
                $newPri = ($hoursOverdue >= 24 || strtolower((string)$t['priority']) === 'critical') ? 'critical' : (string)$t['priority'];
                $stamp = gmdate('Y-m-d H:i:s');
                $noteLine = sprintf('[sla_escalated_utc=%s] Overdue by %dh — escalated to EXEC/CEO.', $stamp, $hoursOverdue);
                $trimmedNotes = mb_strlen($notes) > 2000 ? ('...' . mb_substr($notes, -1600)) : $notes;
                $updatedNotes = trim($trimmedNotes . "\n" . $noteLine);
                $db->execute(
                    'UPDATE hacos_department_tasks
                     SET priority = :pri,
                         resolution_notes = :notes,
                         updated_at = NOW()
                     WHERE id = :id',
                    ['pri' => $newPri, 'notes' => $updatedNotes, 'id' => $taskId]
                );
                // Ensure the note doesn't keep stacking old timestamps infinitely — keep recent tail
                $summary['escalated']++;
                $summary['task_codes'][] = $taskCode;
                try {
                    HacosNotificationService::notifyGovernanceAlert(
                        $db,
                        'task_sla_escalated',
                        "Overdue Alert Task Escalated: {$taskCode}",
                        sprintf('%s (%s) is %d hour(s) past deadline (%s UTC). Priority set to %s; escalated to Executive Office.', (string)$t['title'], (string)$t['department_code'], $hoursOverdue, (string)$t['due_at'], strtoupper($newPri)),
                        'EXEC',
                        'critical',
                        'department_task',
                        $taskId
                    );
                } catch (Throwable) {
                }
            }
        } catch (Throwable) {
        }
        return $summary;
    }

    /**
     * Create (or reopen when an alert reopens) a deduplicated internal department task
     * for a critical/high monitoring alert, assigned to the department head AI employee.
     *
     * @param array<string, mixed> $finding
     */
    private static function ensureDepartmentTaskForAlert(Database $db, array $finding, bool $reopenIfClosed = false): void
    {
        try {
            $taskCode = mb_substr('TASK-' . (string)$finding['code'], 0, 64);
            $dept = strtoupper((string)($finding['dept'] ?? 'OPS'));
            $priority = ($finding['severity'] ?? 'high') === 'critical' ? 'critical' : 'high';
            $dueHours = $priority === 'critical' ? 4 : 24;
            $head = null;
            try {
                $head = $db->fetchOne(
                    'SELECT id FROM hacos_ai_employees WHERE department_code = :dc AND is_department_head = 1 AND status = "active" LIMIT 1',
                    ['dc' => $dept]
                );
            } catch (Throwable) {
                $head = $db->fetchOne(
                    'SELECT id FROM hacos_ai_employees WHERE department_code = :dc AND status = "active" ORDER BY employee_code ASC LIMIT 1',
                    ['dc' => $dept]
                );
            }
            $exists = $db->fetchOne('SELECT id, status FROM hacos_department_tasks WHERE task_code = :c LIMIT 1', ['c' => $taskCode]);
            if ($exists) {
                $curSt = (string)($exists['status'] ?? '');
                if ($reopenIfClosed && in_array($curSt, ['completed', 'cancelled'], true)) {
                    $db->execute(
                        'UPDATE hacos_department_tasks
                         SET status = "open",
                             priority = :pri,
                             title = :t,
                             description = :d,
                             assigned_ai_employee_id = COALESCE(assigned_ai_employee_id, :ai),
                             due_at = DATE_ADD(NOW(), INTERVAL ' . $dueHours . ' HOUR),
                             completed_at = NULL,
                             updated_at = NOW()
                         WHERE id = :id',
                        [
                            'id' => $exists['id'],
                            'pri' => $priority,
                            't' => mb_substr((string)$finding['title'], 0, 195),
                            'd' => (string)$finding['details'],
                            'ai' => $head['id'] ?? null,
                        ]
                    );
                }
                return;
            }
            $db->execute(
                'INSERT INTO hacos_department_tasks
                 (id, task_code, title, description, department_code, country_code, priority, status, assigned_ai_employee_id, due_at, created_by_user_id)
                 VALUES (:id, :code, :t, :d, :dc, "NG", :pri, "open", :ai, DATE_ADD(NOW(), INTERVAL ' . $dueHours . ' HOUR), "svc_hacos_automation_worker")',
                [
                    'id' => Security::generateUuid(),
                    'code' => $taskCode,
                    't' => mb_substr((string)$finding['title'], 0, 195),
                    'd' => (string)$finding['details'],
                    'dc' => $dept,
                    'pri' => $priority,
                    'ai' => $head['id'] ?? null,
                ]
            );
        } catch (Throwable) {
        }
    }

    private static function resolveStaleAlert(Database $db, string $alertCode): void
    {
        try {
            $db->execute(
                'UPDATE hacos_executive_alerts SET status = "resolved", resolved_at = NOW() WHERE alert_code = :code AND status = "open"',
                ['code' => $alertCode]
            );
        } catch (Throwable) {
        }
    }

    /**
     * @return array<int, string>
     */
    private static function readFileTail(string $path, int $maxLines): array
    {
        $size = @filesize($path);
        if (!$size || $size <= 0) {
            return [];
        }
        $chunk = min($size, 65536);
        $fh = @fopen($path, 'rb');
        if (!$fh) {
            return [];
        }
        @fseek($fh, -$chunk, SEEK_END);
        $data = (string)@fread($fh, $chunk);
        @fclose($fh);
        $lines = preg_split('/\r?\n/', trim($data)) ?: [];
        return array_slice($lines, -$maxLines);
    }

    /**
     * Autonomous Deterministic Department Sweep (Non-LLM Mode).
     * Runs safely even when external AI providers (OpenAI / Runware) are unfunded or circuit-open.
     * Executes real read-only departmental checks across ALL active departments & their appointed
     * active AI heads, records truthful `hacos_ai_task_runs` entries (tokens=0, cost=0, clearly
     * tagged `deterministic_policy_engine`), and idempotently files daily rows into
     * `hacos_department_reports`. Strictly read-only on wallets, ledger, pricing, and credentials.
     *
     * @return array<string, mixed>
     */
    public static function runDeterministicDepartmentSweep(
        Database $db,
        array $ctx,
        Request $request,
        bool $force = false
    ): array {
        $watTz = new \DateTimeZone('Africa/Lagos');
        $todayWat = (new \DateTimeImmutable('now', $watTz))->format('Y-m-d');
        $country = strtoupper(trim((string)($ctx['country_scope'] ?? 'NG'))) ?: 'NG';
        $actorUserId = !empty($ctx['user_id']) ? (string)$ctx['user_id'] : 'svc_hacos_automation_worker';
        $result = [
            'mode' => 'deterministic_non_llm',
            'period_date_wat' => $todayWat,
            'departments_checked' => 0,
            'ai_runs_logged' => 0,
            'reports_filed' => 0,
            'reports_updated' => 0,
            'skipped_already_ran_today' => 0,
            'errors' => [],
            'departments' => [],
        ];

        $safeOne = static function (string $sql, array $params = []) use ($db): array {
            try {
                return $db->fetchOne($sql, $params) ?: [];
            } catch (Throwable) {
                return [];
            }
        };
        $safeAll = static function (string $sql, array $params = []) use ($db): array {
            try {
                return $db->fetchAll($sql, $params);
            } catch (Throwable) {
                return [];
            }
        };

        $depts = $safeAll('SELECT dept_code, name FROM hacos_departments WHERE status = "active" ORDER BY display_order ASC, dept_code ASC');
        foreach ($depts as $dept) {
            $dc = strtoupper(trim((string)($dept['dept_code'] ?? '')));
            $dName = (string)($dept['name'] ?? $dc);
            if ($dc === '') {
                continue;
            }
            $result['departments_checked']++;

            // Pick active appointed department head AI employee (fallback to first active employee in dept)
            $head = $safeOne(
                'SELECT id, employee_code, display_name FROM hacos_ai_employees
                 WHERE department_code = :dc AND status = "active"
                 ORDER BY is_department_head DESC, employee_code ASC LIMIT 1',
                ['dc' => $dc]
            );
            $aiCountRow = $safeOne('SELECT COUNT(*) AS cnt FROM hacos_ai_employees WHERE department_code = :dc AND status = "active"', ['dc' => $dc]);
            $aiCount = (int)($aiCountRow['cnt'] ?? 0);
            $headId = (string)($head['id'] ?? '');
            $headCode = (string)($head['employee_code'] ?? 'NONE');

            // Throttle: run deterministic sweep once per WAT day per department unless forced
            $runTitle = "Autonomous Deterministic Dept Sweep ({$dc}) — {$todayWat}";
            $alreadyRan = false;
            if (!$force && $headId !== '') {
                $existingRun = $safeOne(
                    'SELECT id FROM hacos_ai_task_runs WHERE department_code = :dc AND task_title = :t LIMIT 1',
                    ['dc' => $dc, 't' => $runTitle]
                );
                if (!empty($existingRun['id'])) {
                    $alreadyRan = true;
                    $result['skipped_already_ran_today']++;
                    continue;
                }
            }

            $t0 = microtime(true);
            $findings = [];
            $blockers = [];
            $risk = 'green';
            $openBacklog = (int)(($safeOne(
                'SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE department_code = :dc AND status NOT IN ("completed","cancelled")',
                ['dc' => $dc]
            ))['cnt'] ?? 0);
            $dAlerts = $safeAll(
                'SELECT alert_code, severity, title FROM hacos_executive_alerts WHERE department_code = :dc AND status = "open"',
                ['dc' => $dc]
            );

            foreach ($dAlerts as $a) {
                $sev = strtolower((string)($a['severity'] ?? 'medium'));
                $blockers[] = sprintf('[%s] %s: %s', strtoupper($sev), $a['alert_code'], $a['title']);
                if ($sev === 'critical') {
                    $risk = 'red';
                } elseif (in_array($sev, ['high', 'warning'], true) && $risk !== 'red') {
                    $risk = 'amber';
                }
            }

            // Real department-specific read-only checks
            switch ($dc) {
                case 'FIN':
                    $wal = $safeOne(
                        'SELECT COUNT(*) AS cnt FROM (
                            SELECT w.id FROM wallets w LEFT JOIN wallet_ledger l ON l.wallet_id = w.id
                            GROUP BY w.id, w.balance
                            HAVING ABS(w.balance - COALESCE(SUM(CASE WHEN l.entry_type="credit" THEN l.amount ELSE -l.amount END), 0)) > 0.009
                         ) t'
                    );
                    $unrec = $safeOne('SELECT COUNT(*) AS cnt, ROUND(COALESCE(SUM(gross_amount),0),2) AS gross FROM accounting_entries WHERE reconciliation_status="unreconciled"');
                    $findings[] = sprintf('Wallet-vs-ledger mismatches: %d; unreconciled entries: %d (₦%s gross).', (int)($wal['cnt'] ?? 0), (int)($unrec['cnt'] ?? 0), number_format((float)($unrec['gross'] ?? 0), 2));
                    break;
                case 'OPS':
                    $sm = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM modification_requests WHERE status IN ("pending","processing") AND created_at < DATE_SUB(NOW(), INTERVAL 24 HOUR)'))['cnt'] ?? 0);
                    $st = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM telecom_orders WHERE status IN ("pending","processing") AND created_at < DATE_SUB(NOW(), INTERVAL 24 HOUR)'))['cnt'] ?? 0);
                    $findings[] = sprintf('Delayed >24h orders: %d modification, %d telecom.', $sm, $st);
                    break;
                case 'CS':
                    $ot = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM support_tickets WHERE status IN ("open","pending","in_progress")'))['cnt'] ?? 0);
                    $findings[] = sprintf('Open/pending support tickets monitored: %d.', $ot);
                    break;
                case 'TECH':
                    $oc = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_ai_provider_circuits WHERE circuit_state = "open"'))['cnt'] ?? 0);
                    $hoCred = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_ai_provider_circuits WHERE circuit_state = "half_open" AND UPPER(COALESCE(last_error_code, "")) IN ("AI_INSUFFICIENT_CREDITS","AI_SPENDING_LIMIT_REACHED","AI_INVALID_PROJECT_CONFIG")'))['cnt'] ?? 0);
                    $staleProv = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM providers WHERE is_active = 1 AND (last_ping_at IS NULL OR last_ping_at < DATE_SUB(NOW(), INTERVAL 72 HOUR))'))['cnt'] ?? 0);
                    $findings[] = sprintf('Open AI circuits: %d; half-open credit-paused: %d; stale active provider pings (>72h): %d.', $oc, $hoCred, $staleProv);
                    break;
                case 'DEV':
                    $bugs = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_developer_tasks WHERE status NOT IN ("verified","closed")'))['cnt'] ?? 0);
                    $awaitDev = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_developer_tasks WHERE status = "awaiting_approval"'))['cnt'] ?? 0);
                    $findings[] = sprintf('Active developer tasks: %d (%d awaiting verification/approval).', $bugs, $awaitDev);
                    break;
                case 'API':
                    $inc = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_api_incidents WHERE status NOT IN ("resolved","closed")'))['cnt'] ?? 0);
                    $maps = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM provider_service_mappings WHERE is_active = 1'))['cnt'] ?? 0);
                    $findings[] = sprintf('Active provider mappings: %d; open API incidents: %d.', $maps, $inc);
                    break;
                case 'COMP':
                    $sec = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_security_events WHERE status = "open"'))['cnt'] ?? 0);
                    $findings[] = sprintf('Open security/compliance events: %d; webroot backup archive present: %s.', $sec, is_file(dirname(__DIR__, 3) . '/.deploy_backups.zip') ? 'YES' : 'NO');
                    break;
                case 'HR':
                    $activeEmp = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_ai_employees WHERE status = "active"'))['cnt'] ?? 0);
                    $ran24 = (int)(($safeOne('SELECT COUNT(DISTINCT ai_employee_id) AS cnt FROM hacos_ai_task_runs WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)'))['cnt'] ?? 0);
                    $unassigned = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_ai_employees e WHERE e.status = "active" AND NOT EXISTS (SELECT 1 FROM hacos_department_tasks t WHERE t.assigned_ai_employee_id = e.id)'))['cnt'] ?? 0);
                    $findings[] = sprintf('Registered AI staff: %d; executed in last 24h: %d; idle >24h: %d; never assigned a task: %d.', $activeEmp, $ran24, max(0, $activeEmp - $ran24), $unassigned);
                    break;
                case 'ACAD':
                    $courses = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM academy_courses'))['cnt'] ?? 0);
                    $apps = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM academy_applications WHERE status IN ("pending","submitted","under_review")'))['cnt'] ?? 0);
                    $enr = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM academy_students WHERE deleted_at IS NULL'))['cnt'] ?? 0);
                    $findings[] = sprintf('Academy courses tracked: %d; pending applications: %d; active students enrolled: %d.', $courses, $apps, $enr);
                    break;
                case 'MKT':
                    $newUsers24 = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM users WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)'))['cnt'] ?? 0);
                    $newUsers7d = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM users WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)'))['cnt'] ?? 0);
                    $notifs24 = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM notifications WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)'))['cnt'] ?? 0);
                    $findings[] = sprintf('New user signups: %d (24h), %d (7d); notifications dispatched (24h): %d.', $newUsers24, $newUsers7d, $notifs24);
                    break;
                case 'SALES':
                    $tx24 = $safeOne('SELECT COUNT(*) AS cnt, ROUND(COALESCE(SUM(amount),0),2) AS vol FROM transactions WHERE status IN ("completed","success","successful") AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)');
                    $apiCust = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_customer_api_keys WHERE status = "active"'))['cnt'] ?? 0);
                    $findings[] = sprintf('Completed transactions (24h): %d (₦%s volume); active customer API keys: %d.', (int)($tx24['cnt'] ?? 0), number_format((float)($tx24['vol'] ?? 0), 2), $apiCust);
                    break;
                case 'DES':
                    $kbDocs = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_knowledge_documents WHERE status = "published"'))['cnt'] ?? 0);
                    $desTasks = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE department_code = "DES" AND status NOT IN ("completed","cancelled")'))['cnt'] ?? 0);
                    $findings[] = sprintf('Published brand/knowledge assets: %d; open design queue tasks: %d.', $kbDocs, $desTasks);
                    break;
                case 'EXEC':
                    $allOpenAlerts = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_executive_alerts WHERE status = "open"'))['cnt'] ?? 0);
                    $ovdCnt = (int)(($safeOne('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status NOT IN ("completed","cancelled") AND due_at IS NOT NULL AND due_at < NOW()'))['cnt'] ?? 0);
                    $findings[] = sprintf('Company-wide open executive alerts: %d; overdue dept tasks: %d (non-LLM governance active).', $allOpenAlerts, $ovdCnt);
                    break;
                default:
                    $findings[] = sprintf('Active AI staff: %d (lead: %s); open backlog: %d task(s).', $aiCount, $headCode, $openBacklog);
                    break;
            }

            if ($openBacklog > 0 && $risk === 'green') {
                $risk = 'amber';
            }

            $durationMs = max(1, (int)round((microtime(true) - $t0) * 1000));
            $outputSummary = sprintf(
                '[deterministic_policy_engine | non-LLM] %s (%s) lead=%s checked %s WAT. Findings: %s | Open backlog=%d | Open alerts=%d. Sensitive actions (wallets, pricing, funding, credentials) remain gated for CEO approval.',
                $dName,
                $dc,
                $headCode,
                $todayWat,
                implode(' ', $findings),
                $openBacklog,
                count($dAlerts)
            );

            // 1. Log real deterministic execution in hacos_ai_task_runs (provider=null, model=null, tokens=0, cost=0)
            if ($headId !== '' && !$alreadyRan) {
                try {
                    $runId = Security::generateUuid();
                    $runCode = 'DET-' . str_replace('-', '', $todayWat) . '-' . $dc . '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));
                    $db->execute(
                        'INSERT INTO hacos_ai_task_runs
                         (id, run_code, ai_employee_id, department_code, country_code, initiated_by_user_id, provider_id, model_id, task_title, input_summary, output_summary, status, steps_taken, tool_calls_count, tokens_used, estimated_cost_usd, actual_cost_usd, duration_ms, started_at, finished_at, created_at)
                         VALUES (:id, :rc, :aid, :dc, :cc, :uid, NULL, NULL, :title, :in_s, :out_s, "completed", 1, 1, 0, 0.000000, 0.000000, :dur, NOW(), NOW(), NOW())',
                        [
                            'id' => $runId,
                            'rc' => $runCode,
                            'aid' => $headId,
                            'dc' => $dc,
                            'cc' => substr($country, 0, 2),
                            'uid' => $actorUserId === 'svc_hacos_automation_worker' ? null : $actorUserId,
                            'title' => $runTitle,
                            'in_s' => 'Autonomous non-LLM department sweep (deterministic_mode=true; external AI providers bypassed while unfunded).',
                            'out_s' => $outputSummary,
                            'dur' => $durationMs,
                        ]
                    );
                    $result['ai_runs_logged']++;
                } catch (Throwable $e) {
                    $result['errors'][] = "{$dc}:run:" . mb_substr($e->getMessage(), 0, 100);
                }
            }

            // 2. Idempotently upsert today's department daily report in hacos_department_reports
            try {
                $existingRep = $safeOne(
                    'SELECT id, report_code FROM hacos_department_reports
                     WHERE department_code = :dc AND period_type = "daily" AND period_label = :pl AND country_code = :cc
                     ORDER BY submitted_at DESC LIMIT 1',
                    ['dc' => $dc, 'pl' => $todayWat, 'cc' => substr($country, 0, 2)]
                );
                $kpis = [
                    'date_wat' => $todayWat,
                    'execution_mode' => 'deterministic_policy_engine',
                    'active_ai_staff' => $aiCount,
                    'lead_ai_code' => $headCode,
                    'open_backlog_tasks' => $openBacklog,
                    'open_alerts' => count($dAlerts),
                    'findings' => $findings,
                ];
                if (!empty($existingRep['id'])) {
                    $db->execute(
                        'UPDATE hacos_department_reports
                         SET summary = :sum, kpi_highlights_json = :kpis, blockers_json = :blk, risk_status = :risk, submitted_at = NOW()
                         WHERE id = :id',
                        [
                            'sum' => $outputSummary,
                            'kpis' => json_encode($kpis),
                            'blk' => json_encode($blockers),
                            'risk' => $risk,
                            'id' => $existingRep['id'],
                        ]
                    );
                    $result['reports_updated']++;
                } else {
                    $db->execute(
                        'INSERT INTO hacos_department_reports
                         (id, report_code, department_code, country_code, period_type, period_label, summary, kpi_highlights_json, blockers_json, risk_status, submitted_by_user_id)
                         VALUES (:id, :code, :dc, :cc, "daily", :pl, :sum, :kpis, :blk, :risk, :uid)',
                        [
                            'id' => Security::generateUuid(),
                            'code' => 'RPT-' . $dc . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5)),
                            'dc' => $dc,
                            'cc' => substr($country, 0, 2),
                            'pl' => $todayWat,
                            'sum' => $outputSummary,
                            'kpis' => json_encode($kpis),
                            'blk' => json_encode($blockers),
                            'risk' => $risk,
                            'uid' => $actorUserId,
                        ]
                    );
                    $result['reports_filed']++;
                }
            } catch (Throwable $e) {
                $result['errors'][] = "{$dc}:report:" . mb_substr($e->getMessage(), 0, 100);
            }

            $result['departments'][] = [
                'dept' => $dc,
                'lead' => $headCode,
                'risk' => $risk,
                'open_backlog' => $openBacklog,
                'open_alerts' => count($dAlerts),
            ];
        }

        return $result;
    }
}
