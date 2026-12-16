<?php
/**
 * @file HacosCustomerServiceIntelligenceService.php
 * HACOS Phase M — Customer Service Intelligence, Grounded Triage & Human-Approved Reply Dispatch.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use Throwable;

class HacosCustomerServiceIntelligenceService
{
    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.cs.view', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'CS', $db, $request);

        $tickets = self::listSupportTicketsSafe($db);
        $analyses = $db->fetchAll('SELECT * FROM hacos_cs_ticket_analyses ORDER BY created_at DESC LIMIT 60');
        $drafts = $db->fetchAll('SELECT * FROM hacos_cs_reply_drafts ORDER BY created_at DESC LIMIT 60');
        $escalations = $db->fetchAll('SELECT * FROM hacos_cs_escalations ORDER BY created_at DESC LIMIT 60');

        return [
            'summary' => [
                'open_tickets_count' => count(array_filter($tickets, fn($t) => !in_array(strtolower((string)($t['status'] ?? '')), ['closed', 'resolved'], true))),
                'analyses_count' => count($analyses),
                'pending_reply_drafts' => count(array_filter($drafts, fn($d) => $d['status'] === 'pending_approval')),
                'approved_replies_sent' => count(array_filter($drafts, fn($d) => $d['status'] === 'approved_sent')),
                'open_escalations' => count(array_filter($escalations, fn($e) => $e['status'] === 'open')),
            ],
            'tickets' => $tickets,
            'analyses' => $analyses,
            'reply_drafts' => $drafts,
            'escalations' => $escalations,
        ];
    }

    public static function triageTicket(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.cs.triage', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'CS', $db, $request);

        $ticketId = trim((string)($payload['ticket_id'] ?? ''));
        if ($ticketId === '') {
            Response::error('ticket_id is required.', 422);
        }

        $ticket = self::findSupportTicketSafe($db, $ticketId);
        $subject = (string)($ticket['subject'] ?? ($payload['subject'] ?? 'Customer Support Inquiry'));
        $body = (string)($ticket['description'] ?? ($payload['message'] ?? $subject));

        if (preg_match('/\b(wallet\s+refund|credit\s+wallet|direct\s+refund|auto[- ]refund)\b/i', (string)($payload['requested_action'] ?? ''))) {
            Response::error('Customer Service AI & triage pipeline cannot auto-credit or mutate customer wallets.', 403, null, 'AI_WALLET_MUTATION_FORBIDDEN');
        }

        $citations = [];
        try {
            $flags = HacosFeatureFlagService::getFlags($db);
            if (
                HacosPermissionService::hasPermissionInContext($ctx, 'hacos.knowledge.read')
                && !empty($flags['future_phases']['knowledge_rag'])
            ) {
                $rag = HacosKnowledgeService::retrieveKnowledge($db, $ctx, [
                    'query' => $subject . ' ' . mb_substr($body, 0, 200),
                    'audience_scope' => 'internal',
                    'top_k' => 3,
                ], $request);
                $citations = $rag['results'] ?? $rag['citations'] ?? [];
            }
        } catch (Throwable) {
            $citations = [];
        }

        $intent = self::classifyIntent($subject . ' ' . $body);
        $slaRisk = preg_match('/\b(urgent|failed|debited|fraud|locked|blocked)\b/i', $subject . ' ' . $body) ? 'high' : 'medium';
        $maskedLabel = 'Customer-' . substr(hash('sha256', (string)($ticket['user_id'] ?? $ticketId)), 0, 8);
        $summary = "Grounded triage ({$intent}, {$slaRisk} SLA risk) referencing " . count($citations) . ' approved knowledge source(s).';

        $analysisId = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_cs_ticket_analyses
             (id, ticket_id, ticket_reference, department_code, country_code, intent_category, sentiment, sla_risk, masked_customer_label, grounded_summary, citations_json, analyzed_by_user_id)
             VALUES (:id, :tid, :ref, "CS", :cc, :int, "concerned", :risk, :lbl, :sum, :cit, :uby)',
            [
                'id' => $analysisId,
                'tid' => $ticketId,
                'ref' => $ticket['ticket_number'] ?? $ticketId,
                'cc' => strtoupper((string)($ctx['country_scope'] ?? 'NG')),
                'int' => $intent,
                'risk' => $slaRisk,
                'lbl' => $maskedLabel,
                'sum' => $summary,
                'cit' => json_encode($citations),
                'uby' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_CS_TICKET_TRIAGED', 'cs_ticket_analysis', $analysisId, ['ticket_id' => $ticketId, 'sla_risk' => $slaRisk], 'success', $request);
        return $db->fetchOne('SELECT * FROM hacos_cs_ticket_analyses WHERE id = :id LIMIT 1', ['id' => $analysisId]) ?: [];
    }

    public static function createReplyDraft(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.cs.triage', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'CS', $db, $request);

        $ticketId = trim((string)($payload['ticket_id'] ?? ''));
        if ($ticketId === '') {
            Response::error('ticket_id is required.', 422);
        }
        $ticket = self::findSupportTicketSafe($db, $ticketId);
        $subject = (string)($ticket['subject'] ?? ($payload['subject'] ?? 'Support Request'));
        $bodyExcerpt = mb_substr(trim((string)($ticket['description'] ?? ($payload['message'] ?? ''))), 0, 800);
        $maskedCustomer = 'Customer-' . substr(hash('sha256', (string)($ticket['user_id'] ?? $ticketId)), 0, 8);

        $citations = [];
        $fencedSnippets = [];
        $flags = [];
        try {
            $flags = HacosFeatureFlagService::getFlags($db);
            if (
                HacosPermissionService::hasPermissionInContext($ctx, 'hacos.knowledge.read')
                && !empty($flags['future_phases']['knowledge_rag'])
            ) {
                $rag = HacosKnowledgeService::retrieveKnowledge($db, $ctx, [
                    'query' => $subject . ' ' . (string)($payload['guidance'] ?? ''),
                    'top_k' => 3,
                ], $request);
                $citations = $rag['results'] ?? $rag['citations'] ?? [];
                foreach ($citations as $hit) {
                    if (!empty($hit['fenced_content'])) {
                        $fencedSnippets[] = (string)$hit['fenced_content'];
                    }
                }
            }
        } catch (Throwable) {
            $citations = [];
        }

        $draftText = trim((string)($payload['draft_text'] ?? ''));
        $modelId = null;
        $modelName = null;
        $requestId = null;
        $generationMode = $draftText !== '' ? 'human_written' : 'grounded_template';
        $estimatedCostUsd = 0.0;
        $createdByAiId = !empty($payload['ai_employee_id']) ? trim((string)$payload['ai_employee_id']) : null;

        if ($draftText === '') {
            $activeTextModel = $db->fetchOne(
                'SELECT m.id, m.provider_model_id, m.display_name
                 FROM hacos_ai_models m
                 INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
                 WHERE m.category = "text" AND m.status = "active" AND m.availability_status = "available" AND p.status = "active"
                 ORDER BY m.is_default_for_category DESC, m.created_at ASC
                 LIMIT 1'
            );

            if ($activeTextModel && !empty($flags['future_phases']['ai_provider_gateway'])) {
                $idempKey = mb_substr(trim((string)($payload['idempotency_key'] ?? '')), 0, 128);
                $sysPrompt = "You are a HambakTech Customer Service drafting assistant. Write a polite, concise reply for human supervisor review BEFORE sending.\n"
                    . "Never promise direct wallet refunds or expose internal systems. Use ONLY provided knowledge excerpts.\n"
                    . (!empty($fencedSnippets) ? "KNOWLEDGE BASE EXCERPTS:\n" . implode("\n", $fencedSnippets) : '');
                $prompt = "Masked Customer: {$maskedCustomer}\nTicket Subject: {$subject}\nCustomer Issue: {$bodyExcerpt}\n"
                    . (!empty($payload['guidance']) ? 'Agent Guidance: ' . mb_substr(trim((string)$payload['guidance']), 0, 400) : '');

                $gwRes = AiProviderGateway::execute($db, $ctx, [
                    'ai_employee_id' => $createdByAiId,
                    'department_code' => 'CS',
                    'country_code' => strtoupper((string)($ctx['country_scope'] ?? 'NG')),
                    'category' => 'text',
                    'task_type' => 'cs_reply_draft',
                    'model_id' => !empty($payload['model_id']) ? trim((string)$payload['model_id']) : (string)$activeTextModel['id'],
                    'idempotency_key' => $idempKey !== '' ? ('csdraft:' . $idempKey) : null,
                    'system_prompt' => $sysPrompt,
                    'prompt' => $prompt,
                    'max_tokens' => 450,
                ]);
                if (!empty($gwRes['ok']) && !empty($gwRes['output_text'])) {
                    $draftText = trim((string)$gwRes['output_text']);
                    $modelId = $gwRes['model_id'] ?? (string)$activeTextModel['id'];
                    $modelName = (string)($gwRes['model_display_name'] ?? $activeTextModel['display_name']);
                    $requestId = $gwRes['request_id'] ?? null;
                    $generationMode = 'ai_gateway';
                    $estimatedCostUsd = (float)($gwRes['actual_cost_usd'] ?? $gwRes['estimated_cost_usd'] ?? 0.0);
                } elseif (!empty($payload['require_ai'])) {
                    Response::error((string)($gwRes['message'] ?? 'AI draft generation failed.'), 422, ['request_id' => $gwRes['request_id'] ?? null], (string)($gwRes['error_code'] ?? 'AI_DRAFT_FAILED'));
                }
            } elseif (!empty($payload['require_ai'])) {
                Response::error('No active text LLM provider configured for AI reply drafting.', 422, null, 'NO_ACTIVE_MODEL_CONFIGURED');
            }
        }

        if ($draftText === '') {
            $citeList = !empty($citations)
                ? implode(', ', array_map(fn($c) => (string)($c['doc_code'] ?? $c['title'] ?? 'KB'), $citations))
                : 'HambakTech Standard Support Policy';
            $draftText = "Hello,\n\nThank you for contacting HambakTech Support regarding \"{$subject}\". Based on our verified policy ({$citeList}), our team has queued your request for review and will provide an update shortly.\n\nWarm regards,\nHambakTech Support";
        }

        $draftId = Security::generateUuid();
        $code = 'CSD-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));

        $db->execute(
            'INSERT INTO hacos_cs_reply_drafts
             (id, draft_code, ticket_id, department_code, draft_text, citations_json, model_id, model_name, request_id, generation_mode, estimated_cost_usd, requires_human_review, status, created_by_user_id, created_by_ai_id)
             VALUES (:id, :code, :tid, "CS", :txt, :cit, :mid, :mn, :reqid, :gm, :cost, 1, "pending_approval", :cby, :cai)',
            [
                'id' => $draftId, 'code' => $code, 'tid' => $ticketId,
                'txt' => $draftText, 'cit' => json_encode($citations),
                'mid' => $modelId, 'mn' => $modelName, 'reqid' => $requestId,
                'gm' => $generationMode, 'cost' => $estimatedCostUsd,
                'cby' => $ctx['user_id'], 'cai' => $createdByAiId,
            ]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_CS_REPLY_DRAFT_CREATED', 'cs_reply_draft', $draftId, [
            'ticket_id' => $ticketId,
            'generation_mode' => $generationMode,
            'model_id' => $modelId,
            'requires_human_review' => true,
        ], 'success', $request);
        HacosNotificationService::notifyGovernanceAlert($db, 'cs_draft_pending', "CS Reply Draft {$code} Pending Review", "Draft for ticket {$ticketId} ({$generationMode}) awaits human approval.", 'CS', 'info', 'cs_reply_draft', $draftId);
        return $db->fetchOne('SELECT * FROM hacos_cs_reply_drafts WHERE id = :id LIMIT 1', ['id' => $draftId]) ?: [];
    }

    public static function approveReplyDraft(Database $db, array $ctx, string $draftId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.cs.approve_reply', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'CS', $db, $request);

        $draft = $db->fetchOne('SELECT * FROM hacos_cs_reply_drafts WHERE id = :id LIMIT 1', ['id' => $draftId]);
        if (!$draft) {
            Response::notFound('CS reply draft not found.');
        }
        if ((string)$draft['status'] !== 'pending_approval') {
            Response::error('Only pending_approval drafts can be reviewed.', 422);
        }
        HacosPermissionService::assertHumanReviewer(
            $ctx,
            $payload,
            $db,
            $request,
            'HUMAN_APPROVAL_REQUIRED',
            'AI employees cannot self-approve or dispatch customer replies.'
        );

        $decision = strtolower(trim((string)($payload['decision'] ?? 'approve')));
        $finalText = trim((string)($payload['edited_text'] ?? $draft['draft_text']));
        $notes = mb_substr(trim((string)($payload['review_notes'] ?? '')), 0, 500);

        if ($decision === 'reject') {
            $db->execute(
                'UPDATE hacos_cs_reply_drafts SET status = "rejected", reviewed_by_user_id = :rby, review_notes = :rn, reviewed_at = NOW() WHERE id = :id',
                ['rby' => $ctx['user_id'], 'rn' => $notes ?: 'Rejected by reviewer', 'id' => $draftId]
            );
            return $db->fetchOne('SELECT * FROM hacos_cs_reply_drafts WHERE id = :id LIMIT 1', ['id' => $draftId]) ?: [];
        }

        $db->execute(
            'UPDATE hacos_cs_reply_drafts
             SET draft_text = :txt, status = "approved_sent", reviewed_by_user_id = :rby, review_notes = :rn, reviewed_at = NOW(), dispatched_at = NOW()
             WHERE id = :id',
            ['txt' => $finalText, 'rby' => $ctx['user_id'], 'rn' => $notes, 'id' => $draftId]
        );

        try {
            $db->execute(
                'INSERT INTO support_replies (id, ticket_id, user_id, is_staff, is_internal_note, message, created_at)
                 VALUES (:id, :tid, :uid, 1, 0, :msg, NOW())',
                ['id' => Security::generateUuid(), 'tid' => $draft['ticket_id'], 'uid' => $ctx['user_id'], 'msg' => $finalText]
            );
        } catch (Throwable) {
        }

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_CS_REPLY_APPROVED_DISPATCHED', 'cs_reply_draft', $draftId, ['ticket_id' => $draft['ticket_id']], 'success', $request);
        return $db->fetchOne('SELECT * FROM hacos_cs_reply_drafts WHERE id = :id LIMIT 1', ['id' => $draftId]) ?: [];
    }

    public static function escalateTicket(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.cs.triage', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'CS', $db, $request);

        $ticketId = trim((string)($payload['ticket_id'] ?? ''));
        $targetDept = strtoupper(trim((string)($payload['target_department_code'] ?? 'OPS'))) ?: 'OPS';
        $severity = strtolower(trim((string)($payload['severity'] ?? 'high')));
        $reason = mb_substr(trim((string)($payload['reason'] ?? '')), 0, 1000);

        if ($ticketId === '' || $reason === '') {
            Response::error('ticket_id and reason are required for CS escalation.', 422);
        }
        if (!in_array($severity, ['medium', 'high', 'critical'], true)) {
            $severity = 'high';
        }

        $escId = Security::generateUuid();
        $code = 'CSE-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $alertId = Security::generateUuid();
        $alertCode = 'ALT-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));

        $db->execute(
            'INSERT INTO hacos_executive_alerts (id, alert_code, source_module, department_code, country_code, severity, title, details, status)
             VALUES (:id, :ac, "customer_service", :dc, :cc, :sev, :ttl, :det, "open")',
            [
                'id' => $alertId, 'ac' => $alertCode, 'dc' => $targetDept,
                'cc' => strtoupper((string)($ctx['country_scope'] ?? 'NG')),
                'sev' => $severity === 'medium' ? 'warning' : $severity,
                'ttl' => "CS Escalation {$code} -> {$targetDept}",
                'det' => $reason,
            ]
        );

        $db->execute(
            'INSERT INTO hacos_cs_escalations
             (id, escalation_code, ticket_id, from_department_code, target_department_code, severity, reason, linked_alert_id, status, escalated_by_user_id)
             VALUES (:id, :code, :tid, "CS", :tdc, :sev, :rsn, :aid, "open", :eby)',
            ['id' => $escId, 'code' => $code, 'tid' => $ticketId, 'tdc' => $targetDept, 'sev' => $severity, 'rsn' => $reason, 'aid' => $alertId, 'eby' => $ctx['user_id']]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_CS_ESCALATED', 'cs_escalation', $escId, ['target_department_code' => $targetDept, 'linked_alert_id' => $alertId], 'escalated', $request);
        HacosNotificationService::notifyGovernanceAlert($db, 'cs_escalation', "CS Escalation {$code} ({$targetDept})", $reason, $targetDept, $severity === 'medium' ? 'warning' : $severity, 'cs_escalation', $escId);
        return $db->fetchOne('SELECT * FROM hacos_cs_escalations WHERE id = :id LIMIT 1', ['id' => $escId]) ?: [];
    }

    private static function listSupportTicketsSafe(Database $db): array
    {
        try {
            $rows = $db->fetchAll('SELECT id, ticket_number, user_id, subject, category, priority, status, created_at FROM support_tickets ORDER BY created_at DESC LIMIT 40');
            foreach ($rows as &$r) {
                $r['masked_customer'] = 'Customer-' . substr(hash('sha256', (string)($r['user_id'] ?? $r['id'])), 0, 8);
                unset($r['user_id']);
            }
            return $rows;
        } catch (Throwable) {
            return [];
        }
    }

    private static function findSupportTicketSafe(Database $db, string $ticketId): array
    {
        try {
            $row = $db->fetchOne('SELECT id, ticket_number, user_id, subject, description, category, status FROM support_tickets WHERE id = :id LIMIT 1', ['id' => $ticketId]);
            return $row ?: [];
        } catch (Throwable) {
            return [];
        }
    }

    private static function classifyIntent(string $text): string
    {
        $t = strtolower($text);
        if (str_contains($t, 'wallet') || str_contains($t, 'dva') || str_contains($t, 'funding')) return 'wallet_funding';
        if (str_contains($t, 'nin') || str_contains($t, 'bvn') || str_contains($t, 'modification')) return 'identity_service';
        if (str_contains($t, 'print')) return 'printing_order';
        if (str_contains($t, 'neco')) return 'neco_ncee';
        return 'general_support';
    }
}
