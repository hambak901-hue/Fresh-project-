<?php
/**
 * @file HacosCustomerServiceIntelligenceService.php
 * HACOS Phase M — Customer Service Intelligence, Strict PII Masking, Grounded Triage,
 * Human-Approved Reply Dispatch with Honest Delivery Tracking & Escalation Management.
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
    /**
     * Strict PII redaction applied to all ticket subjects/descriptions before
     * sending to AI prompts, storing in analysis summaries, or rendering masked CS views.
     */
    public static function redactPii(string $text): string
    {
        if ($text === '') {
            return '';
        }
        $clean = $text;
        // Emails
        $clean = preg_replace('/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/', '[EMAIL]', $clean) ?? $clean;
        // Nigerian & international phone numbers
        $clean = preg_replace('/(?:\+?234|0)[789][01]\d{8}\b/', '[PHONE]', $clean) ?? $clean;
        $clean = preg_replace('/\+?\d{1,3}[\s.-]?\(?\d{2,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}/', '[PHONE]', $clean) ?? $clean;
        // 16-digit card numbers (with or without separators)
        $clean = preg_replace('/\b(?:\d{4}[\s-]?){3}\d{4}\b/', '[CARD]', $clean) ?? $clean;
        // 11-digit NIN / BVN
        $clean = preg_replace('/\b\d{11}\b/', '[ID_REDACTED]', $clean) ?? $clean;
        // 10-digit NUBAN account numbers near banking/account cues or standalone 10-digit sequences
        $clean = preg_replace('/\b\d{10}\b/', '[ACCOUNT_REDACTED]', $clean) ?? $clean;
        // Explicit labeled names (e.g. "My name is ...", "Name: ...")
        $clean = preg_replace('/\b(my name is|i am|full\s*name\s*[:=]|account\s*name\s*[:=])\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}/i', '$1 [NAME]', $clean) ?? $clean;
        return $clean;
    }

    private static function assertNoFinancialMutation(string $text): void
    {
        if (preg_match('/\b(wallet\s+refund|credit\s+wallet|debit\s+wallet|direct\s+refund|auto[- ]refund|adjust\s+balance|reverse\s+payment|issue\s+payout)\b/i', $text)) {
            Response::error(
                'Customer Service AI cannot execute refunds, wallet credits/debits, or financial adjustments.',
                403,
                null,
                'AI_WALLET_MUTATION_FORBIDDEN'
            );
        }
    }

    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.cs.view', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'CS', $db, $request);

        $search = trim((string)$request->query('search', ''));
        $statusFilter = strtolower(trim((string)$request->query('status', '')));

        $tickets = self::listSupportTicketsSafe($db, $search, $statusFilter);
        $analyses = $db->fetchAll('SELECT * FROM hacos_cs_ticket_analyses ORDER BY created_at DESC LIMIT 80');
        foreach ($analyses as &$a) {
            $a['citations'] = json_decode((string)($a['citations_json'] ?? '[]'), true) ?: [];
        }
        unset($a);
        $drafts = $db->fetchAll('SELECT * FROM hacos_cs_reply_drafts ORDER BY created_at DESC LIMIT 80');
        foreach ($drafts as &$d) {
            $d['citations'] = json_decode((string)($d['citations_json'] ?? '[]'), true) ?: [];
            if (empty($d['delivery_status'])) {
                $d['delivery_status'] = match ((string)$d['status']) {
                    'approved_sent' => 'sent',
                    'rejected' => 'rejected',
                    default => 'pending_approval',
                };
            }
        }
        unset($d);
        $escalations = $db->fetchAll('SELECT * FROM hacos_cs_escalations ORDER BY created_at DESC LIMIT 80');

        return [
            'summary' => [
                'open_tickets_count' => count(array_filter($tickets, fn($t) => !in_array(strtolower((string)($t['status'] ?? '')), ['closed', 'resolved'], true))),
                'analyses_count' => count($analyses),
                'pending_reply_drafts' => count(array_filter($drafts, fn($d) => $d['status'] === 'pending_approval')),
                'approved_replies_sent' => count(array_filter($drafts, fn($d) => $d['status'] === 'approved_sent' && ($d['delivery_status'] ?? 'sent') === 'sent')),
                'failed_dispatches' => count(array_filter($drafts, fn($d) => ($d['delivery_status'] ?? '') === 'dispatch_failed')),
                'open_escalations' => count(array_filter($escalations, fn($e) => in_array((string)$e['status'], ['open', 'acknowledged'], true))),
                'resolved_escalations' => count(array_filter($escalations, fn($e) => (string)$e['status'] === 'resolved')),
                'pii_masking_active' => true,
            ],
            'tickets' => $tickets,
            'analyses' => $analyses,
            'reply_drafts' => $drafts,
            'escalations' => $escalations,
        ];
    }

    public static function getTicketContext(Database $db, array $ctx, string $ticketId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.cs.view', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'CS', $db, $request);

        $tid = trim($ticketId);
        if ($tid === '') {
            Response::error('ticket_id is required.', 422);
        }
        $ticket = self::findSupportTicketSafe($db, $tid);
        if (!$ticket) {
            Response::notFound('Support ticket not found.');
        }

        $wantReveal = in_array(strtolower((string)$request->query('reveal_pii', '0')), ['1', 'true', 'yes'], true);
        $canReveal = $wantReveal && HacosPermissionService::hasPermissionInContext($ctx, 'hacos.cs.approve_reply');

        if ($canReveal) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_CS_PII_REVEALED',
                'support_ticket',
                $tid,
                ['ticket_number' => $ticket['ticket_number'] ?? $tid],
                'success',
                $request,
                'CS'
            );
        }

        $maskedCustomer = 'Customer-' . substr(hash('sha256', (string)($ticket['user_id'] ?? $tid)), 0, 8);
        $replies = [];
        try {
            $rawReplies = $db->fetchAll(
                'SELECT id, is_staff, is_internal_note, message, created_at FROM support_replies WHERE ticket_id = :tid ORDER BY created_at ASC LIMIT 100',
                ['tid' => $tid]
            );
            foreach ($rawReplies as $rep) {
                $replies[] = [
                    'id' => $rep['id'],
                    'is_staff' => (bool)$rep['is_staff'],
                    'is_internal_note' => (bool)$rep['is_internal_note'],
                    'message' => $canReveal ? (string)$rep['message'] : self::redactPii((string)$rep['message']),
                    'created_at' => $rep['created_at'],
                ];
            }
        } catch (Throwable) {
            $replies = [];
        }

        return [
            'ticket' => [
                'id' => $ticket['id'],
                'ticket_number' => $ticket['ticket_number'] ?? $ticket['id'],
                'subject' => $canReveal ? (string)$ticket['subject'] : self::redactPii((string)$ticket['subject']),
                'description' => $canReveal ? (string)($ticket['description'] ?? '') : self::redactPii((string)($ticket['description'] ?? '')),
                'category' => $ticket['category'] ?? 'general',
                'priority' => $ticket['priority'] ?? 'medium',
                'status' => $ticket['status'] ?? 'open',
                'masked_customer' => $maskedCustomer,
                'pii_revealed' => $canReveal,
                'created_at' => $ticket['created_at'] ?? null,
            ],
            'replies' => $replies,
            'analyses' => $db->fetchAll('SELECT * FROM hacos_cs_ticket_analyses WHERE ticket_id = :tid ORDER BY created_at DESC LIMIT 20', ['tid' => $tid]),
            'drafts' => $db->fetchAll('SELECT * FROM hacos_cs_reply_drafts WHERE ticket_id = :tid ORDER BY created_at DESC LIMIT 20', ['tid' => $tid]),
            'escalations' => $db->fetchAll('SELECT * FROM hacos_cs_escalations WHERE ticket_id = :tid ORDER BY created_at DESC LIMIT 20', ['tid' => $tid]),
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
        self::assertNoFinancialMutation((string)($payload['requested_action'] ?? ''));

        $ticket = self::findSupportTicketSafe($db, $ticketId);
        $rawSubject = (string)($ticket['subject'] ?? ($payload['subject'] ?? 'Customer Support Inquiry'));
        $rawBody = (string)($ticket['description'] ?? ($payload['message'] ?? $rawSubject));

        // Always scrub PII before knowledge lookup, analysis, or storage
        $safeSubject = self::redactPii($rawSubject);
        $safeBody = self::redactPii($rawBody);

        $citations = [];
        try {
            $flags = HacosFeatureFlagService::getFlags($db);
            if (
                HacosPermissionService::hasPermissionInContext($ctx, 'hacos.knowledge.read')
                && !empty($flags['future_phases']['knowledge_rag'])
            ) {
                $rag = HacosKnowledgeService::retrieveKnowledge($db, $ctx, [
                    'query' => $safeSubject . ' ' . mb_substr($safeBody, 0, 200),
                    'audience_scope' => 'internal',
                    'top_k' => 3,
                ], $request);
                $citations = $rag['results'] ?? $rag['citations'] ?? [];
            }
        } catch (Throwable) {
            $citations = [];
        }

        $cls = self::classifyTicket($safeSubject . ' ' . $safeBody);
        $maskedLabel = 'Customer-' . substr(hash('sha256', (string)($ticket['user_id'] ?? $ticketId)), 0, 8);
        $uncertainty = count($citations) === 0
            ? 'No matching published KB article found; verify policy manually before approving any reply.'
            : ($cls['confidence_score'] < 0.70 ? 'Low classification confidence; confirm intent and target department.' : null);
        $summary = "Grounded triage ({$cls['intent']}, {$cls['sla_risk']} SLA risk, {$cls['priority_recommendation']} priority, route -> {$cls['recommended_department']}) referencing " . count($citations) . ' approved knowledge source(s).';

        $analysisId = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_cs_ticket_analyses
             (id, ticket_id, ticket_reference, department_code, country_code, intent_category, sentiment, sla_risk, priority_recommendation, recommended_department, suggested_next_action, confidence_score, uncertainty_note, masked_customer_label, grounded_summary, citations_json, analyzed_by_user_id)
             VALUES (:id, :tid, :ref, "CS", :cc, :int, :sent, :risk, :pri, :rdept, :sna, :conf, :unc, :lbl, :sum, :cit, :uby)',
            [
                'id' => $analysisId,
                'tid' => $ticketId,
                'ref' => $ticket['ticket_number'] ?? $ticketId,
                'cc' => strtoupper((string)($ctx['country_scope'] ?? 'NG')),
                'int' => $cls['intent'],
                'sent' => $cls['sentiment'],
                'risk' => $cls['sla_risk'],
                'pri' => $cls['priority_recommendation'],
                'rdept' => $cls['recommended_department'],
                'sna' => $cls['suggested_next_action'],
                'conf' => $cls['confidence_score'],
                'unc' => $uncertainty,
                'lbl' => $maskedLabel,
                'sum' => $summary,
                'cit' => json_encode($citations),
                'uby' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_CS_TICKET_TRIAGED',
            'cs_ticket_analysis',
            $analysisId,
            [
                'ticket_id' => $ticketId,
                'intent' => $cls['intent'],
                'sla_risk' => $cls['sla_risk'],
                'recommended_department' => $cls['recommended_department'],
                'pii_masked' => true,
            ],
            'success',
            $request,
            'CS'
        );
        $row = $db->fetchOne('SELECT * FROM hacos_cs_ticket_analyses WHERE id = :id LIMIT 1', ['id' => $analysisId]) ?: [];
        $row['citations'] = json_decode((string)($row['citations_json'] ?? '[]'), true) ?: [];
        return $row;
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
        self::assertNoFinancialMutation((string)($payload['guidance'] ?? '') . ' ' . (string)($payload['draft_text'] ?? ''));

        $ticket = self::findSupportTicketSafe($db, $ticketId);
        // Strictly mask PII BEFORE passing any ticket text into KB RAG or AI models
        $safeSubject = self::redactPii((string)($ticket['subject'] ?? ($payload['subject'] ?? 'Support Request')));
        $safeBodyExcerpt = mb_substr(self::redactPii(trim((string)($ticket['description'] ?? ($payload['message'] ?? '')))), 0, 800);
        $safeGuidance = self::redactPii(mb_substr(trim((string)($payload['guidance'] ?? '')), 0, 400));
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
                    'query' => $safeSubject . ' ' . $safeGuidance,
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
                    . "Never promise direct wallet refunds, wallet credits, or expose internal systems/credentials. Do NOT fabricate facts not present in excerpts.\n"
                    . (!empty($fencedSnippets) ? "KNOWLEDGE BASE EXCERPTS:\n" . implode("\n", $fencedSnippets) : 'No KB excerpts available; keep response cautious and ask clarifying questions without committing refunds.');
                $prompt = "Masked Customer: {$maskedCustomer}\nTicket Subject (PII scrubbed): {$safeSubject}\nCustomer Issue (PII scrubbed): {$safeBodyExcerpt}\n"
                    . ($safeGuidance !== '' ? "Agent Guidance: {$safeGuidance}" : '');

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
            $draftText = "Hello,\n\nThank you for contacting HambakTech Support regarding \"{$safeSubject}\". Based on our verified policy ({$citeList}), our team has queued your request for review and will provide an update shortly.\n\nWarm regards,\nHambakTech Support";
        }

        $draftId = Security::generateUuid();
        $code = 'CSD-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));

        $db->execute(
            'INSERT INTO hacos_cs_reply_drafts
             (id, draft_code, ticket_id, department_code, draft_text, citations_json, model_id, model_name, request_id, generation_mode, estimated_cost_usd, requires_human_review, status, delivery_status, created_by_user_id, created_by_ai_id)
             VALUES (:id, :code, :tid, "CS", :txt, :cit, :mid, :mn, :reqid, :gm, :cost, 1, "pending_approval", "pending_approval", :cby, :cai)',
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
            'pii_masked' => true,
        ], 'success', $request, 'CS');
        HacosNotificationService::notifyGovernanceAlert($db, 'cs_draft_pending', "CS Reply Draft {$code} Pending Review", "Draft for ticket {$ticketId} ({$generationMode}) awaits human approval.", 'CS', 'info', 'cs_reply_draft', $draftId);
        $row = $db->fetchOne('SELECT * FROM hacos_cs_reply_drafts WHERE id = :id LIMIT 1', ['id' => $draftId]) ?: [];
        $row['citations'] = json_decode((string)($row['citations_json'] ?? '[]'), true) ?: [];
        return $row;
    }

    public static function editReplyDraft(Database $db, array $ctx, string $draftId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.cs.triage', $db, $request);
        HacosPermissionService::assertDepartmentScope($ctx, 'CS', $db, $request);

        $draft = $db->fetchOne('SELECT * FROM hacos_cs_reply_drafts WHERE id = :id LIMIT 1', ['id' => $draftId]);
        if (!$draft) {
            Response::notFound('CS reply draft not found.');
        }
        if (!in_array((string)$draft['status'], ['pending_approval', 'rejected'], true)) {
            Response::error('Only pending or rejected drafts can be edited and resubmitted.', 422, ['status' => $draft['status']], 'DRAFT_LOCKED');
        }
        $newText = trim((string)($payload['draft_text'] ?? ''));
        if ($newText === '') {
            Response::error('draft_text cannot be empty.', 422);
        }
        self::assertNoFinancialMutation($newText);

        $resubmit = !array_key_exists('resubmit', $payload) || !empty($payload['resubmit']);
        $nextStatus = $resubmit ? 'pending_approval' : (string)$draft['status'];
        $nextDelivery = $resubmit ? 'pending_approval' : (string)($draft['delivery_status'] ?? 'rejected');

        $db->execute(
            'UPDATE hacos_cs_reply_drafts
             SET draft_text = :txt, status = :st, delivery_status = :ds, delivery_error = NULL,
                 review_notes = :rn
             WHERE id = :id LIMIT 1',
            [
                'txt' => $newText,
                'st' => $nextStatus,
                'ds' => $nextDelivery,
                'rn' => mb_substr(trim((string)($payload['review_notes'] ?? 'Edited & resubmitted for human approval')), 0, 500),
                'id' => $draftId,
            ]
        );
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_CS_REPLY_DRAFT_EDITED',
            'cs_reply_draft',
            $draftId,
            ['ticket_id' => $draft['ticket_id'], 'resubmitted' => $resubmit],
            'success',
            $request,
            'CS'
        );
        $row = $db->fetchOne('SELECT * FROM hacos_cs_reply_drafts WHERE id = :id LIMIT 1', ['id' => $draftId]) ?: [];
        $row['citations'] = json_decode((string)($row['citations_json'] ?? '[]'), true) ?: [];
        return $row;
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
        if ((string)$draft['status'] === 'approved_sent' && (string)($draft['delivery_status'] ?? 'sent') === 'sent') {
            Response::error('Reply draft has already been approved and dispatched (duplicate send prevented).', 409, ['draft_id' => $draftId], 'DUPLICATE_DISPATCH_PREVENTED');
        }
        if ((string)$draft['status'] !== 'pending_approval') {
            Response::error('Only pending_approval drafts can be reviewed.', 422, ['status' => $draft['status']]);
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
                'UPDATE hacos_cs_reply_drafts
                 SET status = "rejected", delivery_status = "rejected", reviewed_by_user_id = :rby, review_notes = :rn, reviewed_at = NOW()
                 WHERE id = :id AND status = "pending_approval" LIMIT 1',
                ['rby' => $ctx['user_id'], 'rn' => $notes ?: 'Rejected by reviewer', 'id' => $draftId]
            );
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_CS_REPLY_REJECTED', 'cs_reply_draft', $draftId, ['ticket_id' => $draft['ticket_id'], 'notes' => $notes], 'success', $request, 'CS');
            return $db->fetchOne('SELECT * FROM hacos_cs_reply_drafts WHERE id = :id LIMIT 1', ['id' => $draftId]) ?: [];
        }

        if ($finalText === '') {
            Response::error('Reply message cannot be empty.', 422);
        }
        self::assertNoFinancialMutation($finalText);

        // Lock row inside transaction first and ONLY mark approved_sent AFTER real dispatch succeeds
        $dispatchOk = false;
        $dispatchError = null;
        try {
            $db->withTransaction(function (Database $tx) use ($draftId, $draft, $finalText, $notes, $ctx): void {
                $locked = $tx->fetchOne('SELECT status FROM hacos_cs_reply_drafts WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $draftId]);
                if (!$locked || (string)$locked['status'] !== 'pending_approval') {
                    throw new \RuntimeException('ALREADY_REVIEWED');
                }
                $tx->execute(
                    'INSERT INTO support_replies (id, ticket_id, user_id, is_staff, is_internal_note, message, created_at)
                     VALUES (:id, :tid, :uid, 1, 0, :msg, NOW())',
                    ['id' => Security::generateUuid(), 'tid' => $draft['ticket_id'], 'uid' => $ctx['user_id'], 'msg' => $finalText]
                );
                $tx->execute(
                    'UPDATE hacos_cs_reply_drafts
                     SET draft_text = :txt, status = "approved_sent", delivery_status = "sent",
                         delivery_error = NULL, dispatch_attempts = dispatch_attempts + 1,
                         reviewed_by_user_id = :rby, review_notes = :rn, reviewed_at = NOW(), dispatched_at = NOW()
                     WHERE id = :id LIMIT 1',
                    ['txt' => $finalText, 'rby' => $ctx['user_id'], 'rn' => $notes, 'id' => $draftId]
                );
            });
            $dispatchOk = true;
        } catch (Throwable $e) {
            if ($e->getMessage() === 'ALREADY_REVIEWED') {
                Response::error('Reply draft was already processed by another reviewer.', 409, ['draft_id' => $draftId], 'DUPLICATE_DISPATCH_PREVENTED');
            }
            $dispatchError = 'Support reply dispatch failed; draft kept pending approval for retry.';
            $db->execute(
                'UPDATE hacos_cs_reply_drafts
                 SET draft_text = :txt, delivery_status = "dispatch_failed",
                     delivery_error = :err, dispatch_attempts = dispatch_attempts + 1,
                     reviewed_by_user_id = :rby, review_notes = :rn, reviewed_at = NOW()
                 WHERE id = :id AND status = "pending_approval" LIMIT 1',
                ['txt' => $finalText, 'err' => $dispatchError, 'rby' => $ctx['user_id'], 'rn' => $notes, 'id' => $draftId]
            );
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $dispatchOk ? 'HACOS_CS_REPLY_APPROVED_DISPATCHED' : 'HACOS_CS_REPLY_DISPATCH_FAILED',
            'cs_reply_draft',
            $draftId,
            ['ticket_id' => $draft['ticket_id'], 'delivery_status' => $dispatchOk ? 'sent' : 'dispatch_failed'],
            $dispatchOk ? 'success' : 'failure',
            $request,
            'CS'
        );

        $updated = $db->fetchOne('SELECT * FROM hacos_cs_reply_drafts WHERE id = :id LIMIT 1', ['id' => $draftId]) ?: [];
        if (!$dispatchOk) {
            Response::error($dispatchError ?? 'Reply dispatch failed.', 502, ['reply_draft' => $updated], 'CS_DISPATCH_FAILED');
        }
        return $updated;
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
        $evidence = mb_substr(self::redactPii(trim((string)($payload['evidence_summary'] ?? ''))), 0, 1500) ?: null;

        if ($ticketId === '' || $reason === '') {
            Response::error('ticket_id and reason are required for CS escalation.', 422);
        }
        self::assertNoFinancialMutation($reason);
        if (!in_array($severity, ['medium', 'high', 'critical'], true)) {
            $severity = 'high';
        }
        if (!in_array($targetDept, ['OPS', 'FIN', 'TECH', 'COMP', 'DEV', 'API', 'ACAD', 'EXEC'], true)) {
            $targetDept = 'OPS';
        }

        $safeReason = self::redactPii($reason);
        $escId = Security::generateUuid();
        $code = 'CSE-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $alertId = Security::generateUuid();
        $alertCode = 'ALT-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));
        $slaHours = match ($severity) {
            'critical' => 2,
            'high' => 8,
            default => 24,
        };
        $slaDueAt = gmdate('Y-m-d H:i:s', time() + ($slaHours * 3600));

        $db->withTransaction(function (Database $tx) use ($alertId, $alertCode, $escId, $code, $ticketId, $targetDept, $severity, $safeReason, $evidence, $slaDueAt, $ctx): void {
            $tx->execute(
                'INSERT INTO hacos_executive_alerts (id, alert_code, source_module, department_code, country_code, severity, title, details, status)
                 VALUES (:id, :ac, "customer_service", :dc, :cc, :sev, :ttl, :det, "open")',
                [
                    'id' => $alertId, 'ac' => $alertCode, 'dc' => $targetDept,
                    'cc' => strtoupper((string)($ctx['country_scope'] ?? 'NG')),
                    'sev' => $severity === 'medium' ? 'warning' : $severity,
                    'ttl' => "CS Escalation {$code} -> {$targetDept}",
                    'det' => $safeReason,
                ]
            );
            $tx->execute(
                'INSERT INTO hacos_cs_escalations
                 (id, escalation_code, ticket_id, from_department_code, target_department_code, severity, reason, evidence_summary, sla_due_at, linked_alert_id, status, escalated_by_user_id)
                 VALUES (:id, :code, :tid, "CS", :tdc, :sev, :rsn, :ev, :sla, :aid, "open", :eby)',
                [
                    'id' => $escId, 'code' => $code, 'tid' => $ticketId, 'tdc' => $targetDept,
                    'sev' => $severity, 'rsn' => $safeReason, 'ev' => $evidence, 'sla' => $slaDueAt,
                    'aid' => $alertId, 'eby' => $ctx['user_id'],
                ]
            );
        });

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_CS_ESCALATED', 'cs_escalation', $escId, ['target_department_code' => $targetDept, 'severity' => $severity, 'linked_alert_id' => $alertId], 'escalated', $request, 'CS');
        HacosNotificationService::notifyGovernanceAlert($db, 'cs_escalation', "CS Escalation {$code} ({$targetDept})", $safeReason, $targetDept, $severity === 'medium' ? 'warning' : $severity, 'cs_escalation', $escId);
        return $db->fetchOne('SELECT * FROM hacos_cs_escalations WHERE id = :id LIMIT 1', ['id' => $escId]) ?: [];
    }

    public static function updateEscalation(Database $db, array $ctx, string $escalationId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.cs.triage', $db, $request);

        $esc = $db->fetchOne('SELECT * FROM hacos_cs_escalations WHERE id = :id LIMIT 1', ['id' => $escalationId]);
        if (!$esc) {
            Response::notFound('CS escalation not found.');
        }

        $status = strtolower(trim((string)($payload['status'] ?? $esc['status'])));
        if (!in_array($status, ['open', 'acknowledged', 'resolved'], true)) {
            Response::error('Invalid escalation status. Allowed: open, acknowledged, resolved.', 422);
        }
        $notes = array_key_exists('resolution_notes', $payload)
            ? mb_substr(self::redactPii(trim((string)$payload['resolution_notes'])), 0, 1500)
            : ($esc['resolution_notes'] ?? null);
        $assignedTo = array_key_exists('assigned_to_user_id', $payload)
            ? (trim((string)$payload['assigned_to_user_id']) ?: null)
            : ($esc['assigned_to_user_id'] ?? null);

        $resolvedClause = $status === 'resolved' ? ', resolved_at = NOW(), resolved_by_user_id = :rby' : '';
        $params = [
            'st' => $status,
            'rn' => $notes,
            'au' => $assignedTo,
            'id' => $escalationId,
        ];
        if ($status === 'resolved') {
            $params['rby'] = $ctx['user_id'];
        }
        $db->execute(
            'UPDATE hacos_cs_escalations SET status = :st, resolution_notes = :rn, assigned_to_user_id = :au' . $resolvedClause . ' WHERE id = :id LIMIT 1',
            $params
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $status === 'resolved' ? 'HACOS_CS_ESCALATION_RESOLVED' : 'HACOS_CS_ESCALATION_UPDATED',
            'cs_escalation',
            $escalationId,
            ['escalation_code' => $esc['escalation_code'], 'from' => $esc['status'], 'to' => $status],
            'success',
            $request,
            (string)$esc['target_department_code']
        );
        return $db->fetchOne('SELECT * FROM hacos_cs_escalations WHERE id = :id LIMIT 1', ['id' => $escalationId]) ?: [];
    }

    private static function listSupportTicketsSafe(Database $db, string $search = '', string $statusFilter = ''): array
    {
        try {
            $where = ['1=1'];
            $params = [];
            if ($statusFilter !== '' && $statusFilter !== 'all') {
                $where[] = 'LOWER(status) = :st';
                $params['st'] = $statusFilter;
            }
            if ($search !== '') {
                $where[] = '(ticket_number LIKE :q1 OR subject LIKE :q2 OR category LIKE :q3)';
                $like = '%' . $search . '%';
                $params['q1'] = $like;
                $params['q2'] = $like;
                $params['q3'] = $like;
            }
            $rows = $db->fetchAll(
                'SELECT id, ticket_number, user_id, subject, category, priority, status, created_at
                 FROM support_tickets
                 WHERE ' . implode(' AND ', $where) . '
                 ORDER BY created_at DESC LIMIT 60',
                $params
            );
            foreach ($rows as &$r) {
                $r['masked_customer'] = 'Customer-' . substr(hash('sha256', (string)($r['user_id'] ?? $r['id'])), 0, 8);
                // Strictly redact any PII inside subject before exposing to CS queue view
                $r['subject'] = self::redactPii((string)($r['subject'] ?? ''));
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
            $row = $db->fetchOne('SELECT id, ticket_number, user_id, subject, description, category, priority, status, created_at FROM support_tickets WHERE id = :id LIMIT 1', ['id' => $ticketId]);
            return $row ?: [];
        } catch (Throwable) {
            return [];
        }
    }

    /**
     * Covers all 10 required customer support categories with priority, department, next action & confidence.
     *
     * @return array{intent: string, priority_recommendation: string, recommended_department: string, suggested_next_action: string, confidence_score: float, sentiment: string, sla_risk: string}
     */
    private static function classifyTicket(string $text): array
    {
        $t = strtolower($text);
        $sentiment = preg_match('/\b(angry|scam|fraud|furious|terrible|worst|lawsuit|lawyer|cbn|efcc|police)\b/i', $t)
            ? 'urgent'
            : (preg_match('/\b(failed|stuck|missing|urgent|asap|debited|not received|error)\b/i', $t) ? 'frustrated' : 'concerned');

        $rules = [
            ['complaint_escalation', ['scam', 'fraud', 'complaint', 'dispute', 'cbn', 'efcc', 'lawyer', 'report', 'unacceptable'], 'critical', 'COMP', 'Escalate to Compliance/Operations lead with redacted evidence summary and hold automated replies.', 0.90],
            ['wallet_payment', ['wallet', 'dva', 'funding', 'paystack', 'transfer', 'deposit', 'debit', 'debited', 'credit', 'refund', 'payment', 'balance'], 'high', 'FIN', 'Verify settlement reference in Finance reconciliation before drafting status update (no auto-refund).', 0.88],
            ['nin_bvn', ['nin', 'bvn', 'nimc', 'nibss', 'slip', 'modification', 'enrolment', 'ipe', 'validation', 'clearance', '2sure', 'veripine'], 'high', 'OPS', 'Check verification record reference and slip retrieval status in Identity operations queue.', 0.89],
            ['telecom_vtu', ['airtime', 'data', 'mtn', 'airtel', 'glo', '9mobile', 'dstv', 'gotv', 'startimes', 'electricity', 'meter', 'token', 'vtu', 'recharge', 'cable'], 'high', 'OPS', 'Confirm VTU transaction reference against provider delivery status before responding.', 0.86],
            ['printing_order', ['print', 'printing', 'card', 'flyer', 'banner', 'delivery', 'dispatch', 'lagos', 'order'], 'medium', 'OPS', 'Check printing production stage and delivery zone SLA with Printing Coordinator.', 0.84],
            ['academy_lms', ['neco', 'ncee', 'academy', 'course', 'student', 'cohort', 'admission', 'certificate', 'lms', 'exam', 'pin'], 'medium', 'ACAD', 'Review student admission or batch registration record with Academy/NECO desk.', 0.85],
            ['referral_rewards', ['referral', 'referal', 'refer', 'referee', 'reward', 'bonus', 'commission', 'invite', 'promo'], 'low', 'SALES', 'Confirm referral eligibility rules from published knowledge base before replying.', 0.80],
            ['account_problem', ['login', 'password', 'otp', 'reset', 'locked', 'suspended', 'signup', 'register', 'email', 'verify account', '2fa', 'pin'], 'high', 'CS', 'Guide customer through self-service password/OTP reset without exposing account details.', 0.83],
            ['technical_issue', ['bug', 'crash', '500', '404', 'timeout', 'api', 'webhook', 'loading', 'screen', 'blank', 'error'], 'high', 'TECH', 'Collect masked request reference and escalate to SRE/Engineering if reproducible.', 0.82],
        ];

        $best = null;
        $bestHits = 0;
        foreach ($rules as [$intent, $keywords, $priority, $dept, $nextAction, $baseConf]) {
            $hits = 0;
            foreach ($keywords as $kw) {
                if (preg_match('/\b' . preg_quote($kw, '/') . '\b/i', $t)) {
                    $hits++;
                }
            }
            if ($hits > $bestHits) {
                $bestHits = $hits;
                $best = [$intent, $priority, $dept, $nextAction, min(0.96, $baseConf + (($hits - 1) * 0.03))];
            }
        }

        if ($best === null) {
            return [
                'intent' => 'general_enquiry',
                'priority_recommendation' => 'medium',
                'recommended_department' => 'CS',
                'suggested_next_action' => 'Review inquiry manually and request order or transaction reference if applicable.',
                'confidence_score' => 0.55,
                'sentiment' => $sentiment,
                'sla_risk' => $sentiment === 'urgent' ? 'high' : 'medium',
            ];
        }

        [$intent, $priority, $dept, $nextAction, $conf] = $best;
        $slaRisk = match (true) {
            $priority === 'critical' || $sentiment === 'urgent' => 'critical',
            $priority === 'high' || $sentiment === 'frustrated' => 'high',
            $priority === 'medium' => 'medium',
            default => 'low',
        };

        return [
            'intent' => $intent,
            'priority_recommendation' => $priority,
            'recommended_department' => $dept,
            'suggested_next_action' => $nextAction,
            'confidence_score' => round($conf, 2),
            'sentiment' => $sentiment,
            'sla_risk' => $slaRisk,
        ];
    }
}
