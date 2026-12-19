<?php
/**
 * @file CustomerSupportAssistantService.php
 * Customer-Facing Support Assistant grounded strictly in published, customer_approved,
 * public HOCOS knowledge documents and safe public FAQs.
 *
 * Security & Governance Guarantees:
 * - Zero access to internal/executive knowledge, CEO threads, HR/staff records, secrets, or other users' data.
 * - Prompt-injection & internal-disclosure refusal.
 * - Authenticated lookups are strictly scoped to the verified caller's own records.
 * - Real escalation into support_tickets + support_replies + admin notifications + support email alert.
 * - IP/user sliding-window rate limiting to prevent abuse.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Security;
use HambakTech\Services\Hacos\HacosKnowledgeService;
use HambakTech\Services\Hacos\HacosNotificationService;
use Throwable;

class CustomerSupportAssistantService
{
    private const MAX_MSG_LENGTH = 1000;
    private const RATE_LIMIT_MSG_PER_MIN = 25;
    private const RATE_LIMIT_ESCALATE_PER_10MIN = 5;

    /**
     * Handle a customer or guest support question safely.
     *
     * @param array<string, mixed>|null $user Verified authenticated user or null for guest
     * @return array<string, mixed>
     */
    public static function answerMessage(Database $db, ?array $user, Request $request): array
    {
        $ip = $request->getIp();
        $rateKey = 'msg_' . ($user['id'] ?? $ip);
        if (!self::checkRateLimit($rateKey, self::RATE_LIMIT_MSG_PER_MIN, 60)) {
            return [
                'ok' => false,
                'status' => 429,
                'error' => 'Too many messages sent in a short time. Please wait a moment before trying again.',
            ];
        }

        $rawMessage = trim((string)$request->input('message', ''));
        if ($rawMessage === '') {
            return [
                'ok' => false,
                'status' => 422,
                'error' => 'Please enter your question.',
            ];
        }
        $message = mb_substr($rawMessage, 0, self::MAX_MSG_LENGTH);

        // 1. Refuse prompt injection or internal/executive data fishing
        if (self::isInternalOrInjectionAttempt($message)) {
            return [
                'ok' => true,
                'reply' => "I can only help with HambakTech customer services, wallet funding, Transaction PINs, KYC, and support requests. I do not have access to internal company records, executive conversations, system configurations, or other customers' accounts.",
                'escalation_recommended' => false,
                'escalation_reason' => null,
                'source_type' => 'safety_boundary',
                'sources' => [],
                'suggested_topics' => self::defaultTopics(),
                'is_authenticated' => $user !== null,
            ];
        }

        // 2. Detect issues that MUST escalate to a human Support Agent
        $escalation = self::detectEscalation($message);

        // 3. Authenticated caller asking about their OWN tickets or recent transactions
        if ($user !== null && preg_match('/(?<![\p{L}\p{N}])(my\s+ticket|ticket\s+status|open\s+tickets?|my\s+support)(?![\p{L}\p{N}])/i', $message)) {
            $ownReply = self::lookupOwnTickets($db, (string)$user['id']);
            return [
                'ok' => true,
                'reply' => $ownReply,
                'escalation_recommended' => $escalation['recommended'],
                'escalation_reason' => $escalation['reason'],
                'source_type' => 'account_self_service',
                'sources' => ['Your Support Tickets'],
                'suggested_topics' => ['Open a support ticket', 'Refund & reversal policy', 'Wallet funding help'],
                'is_authenticated' => true,
            ];
        }

        if ($user !== null && preg_match('/(?<![\p{L}\p{N}])(my\s+(?:last|recent|latest)\s+(?:transaction|payment|order)|transaction\s+status)(?![\p{L}\p{N}])/i', $message)) {
            $txReply = self::lookupOwnRecentTransactions($db, (string)$user['id']);
            return [
                'ok' => true,
                'reply' => $txReply,
                'escalation_recommended' => true,
                'escalation_reason' => $escalation['reason'] ?: 'payment_review',
                'source_type' => 'account_self_service',
                'sources' => ['Your Recent Transactions'],
                'suggested_topics' => ['Escalate a payment issue', 'Refund & reversal policy', 'Talk to human support'],
                'is_authenticated' => true,
            ];
        }

        // 4. Search STRICTLY published + customer_approved + public + non-expired knowledge docs
        $matchedDocs = self::searchPublicApprovedKnowledge($db, $message);
        $sourceTitles = [];
        $kbAnswer = null;

        if (!empty($matchedDocs)) {
            $top = $matchedDocs[0];
            $sourceTitles[] = (string)$top['title'];
            $excerpt = self::extractRelevantExcerpt((string)$top['content'], $message);
            if ($excerpt !== '') {
                $kbAnswer = $excerpt;
            }
        }

        // 5. Fallback / supplement from curated public FAQ answers (zero internal info)
        $faqAnswer = self::matchCuratedPublicFaq($message);

        if ($escalation['recommended']) {
            $lead = match ($escalation['reason']) {
                'refund_dispute' => "Refunds, reversals, and wallet disputes require review by our **human Support Team** — I cannot process refunds or adjust balances automatically.",
                'payment_issue' => "Failed, stuck, or debited-but-uncredited payments require verification by our **human Support Team**. Please include your **transaction reference** and amount when opening a ticket.",
                'account_security' => "For your safety, account lockouts, password resets, Transaction PIN issues, and KYC rejections are handled directly by our **human Support Team**. Never share your PIN, password, or OTP in chat.",
                'fraud_report' => "Please treat this urgently — report suspected unauthorized activity directly to our **human Support Team** so we can secure your account immediately.",
                default => "I can connect you directly to a **human Support Agent** right away.",
            };
            $extra = $kbAnswer !== null ? "\n\n**Helpful policy summary:**\n" . $kbAnswer : ($faqAnswer !== null ? "\n\n" . $faqAnswer : '');
            $nextStep = $user !== null
                ? "\n\nClick **Talk to Human Support** below to open a tracked ticket — our team will be notified immediately."
                : "\n\nClick **Talk to Human Support** below to send your details to our team, or sign in to open a tracked support ticket.";

            return [
                'ok' => true,
                'reply' => $lead . $extra . $nextStep,
                'escalation_recommended' => true,
                'escalation_reason' => $escalation['reason'],
                'source_type' => !empty($sourceTitles) ? 'customer_approved_kb' : 'public_policy',
                'sources' => $sourceTitles,
                'suggested_topics' => ['Talk to Human Support', 'Wallet funding help', 'Transaction PIN help'],
                'is_authenticated' => $user !== null,
            ];
        }

        if ($faqAnswer !== null && $kbAnswer === null) {
            return [
                'ok' => true,
                'reply' => $faqAnswer,
                'escalation_recommended' => false,
                'escalation_reason' => null,
                'source_type' => 'public_faq',
                'sources' => ['HambakTech Public Help Guide'],
                'suggested_topics' => self::defaultTopics(),
                'is_authenticated' => $user !== null,
            ];
        }

        if ($kbAnswer !== null) {
            return [
                'ok' => true,
                'reply' => "**{$sourceTitles[0]}**\n\n{$kbAnswer}" . ($user !== null ? '' : "\n\nIf you need help with a specific account or payment, please sign in or click **Talk to Human Support** below."),
                'escalation_recommended' => false,
                'escalation_reason' => null,
                'source_type' => 'customer_approved_kb',
                'sources' => $sourceTitles,
                'suggested_topics' => self::defaultTopics(),
                'is_authenticated' => $user !== null,
            ];
        }

        return [
            'ok' => true,
            'reply' => "I can help with **NIN & BVN services**, **wallet funding**, **refund & reversal policy**, **Transaction PIN safety**, **KYC checks**, **VTU/utility bills**, **Academy courses**, and **NECO/NCEE registration**.\n\nIf your question is about a specific order, payment, or account issue, click **Talk to Human Support** below and our team will assist you directly.",
            'escalation_recommended' => true,
            'escalation_reason' => 'general_assistance',
            'source_type' => 'public_faq',
            'sources' => [],
            'suggested_topics' => self::defaultTopics(),
            'is_authenticated' => $user !== null,
        ];
    }

    /**
     * Escalate a conversation to a real human support ticket (authenticated)
     * or logged support team alert + email (guest).
     *
     * @param array<string, mixed>|null $user
     * @return array<string, mixed>
     */
    public static function escalateToHuman(Database $db, ?array $user, Request $request): array
    {
        $ip = $request->getIp();
        $rateKey = 'esc_' . ($user['id'] ?? $ip);
        if (!self::checkRateLimit($rateKey, self::RATE_LIMIT_ESCALATE_PER_10MIN, 600)) {
            return [
                'ok' => false,
                'status' => 429,
                'error' => 'You have recently submitted several support requests. Please wait a few minutes before submitting another.',
            ];
        }

        $subject = mb_substr(trim((string)$request->input('subject', 'Customer Support Assistant Escalation')), 0, 140);
        $message = mb_substr(trim((string)$request->input('message', '')), 0, 2000);
        $reason = strtolower(trim((string)$request->input('reason', 'general_support')));
        if (!in_array($reason, ['refund_dispute', 'payment_issue', 'account_security', 'fraud_report', 'human_requested', 'general_assistance', 'general_support'], true)) {
            $reason = 'general_support';
        }
        $priority = in_array($reason, ['fraud_report', 'payment_issue'], true) ? 'high' : 'medium';

        if ($message === '') {
            return [
                'ok' => false,
                'status' => 422,
                'error' => 'Please briefly describe how our team can help you.',
            ];
        }

        $transcript = $request->input('transcript', []);
        $transcriptText = '';
        if (is_array($transcript) && !empty($transcript)) {
            $lines = [];
            foreach (array_slice($transcript, -8) as $entry) {
                if (!is_array($entry)) {
                    continue;
                }
                $role = ($entry['role'] ?? '') === 'user' ? 'Customer' : 'Assistant';
                $text = mb_substr(trim((string)($entry['text'] ?? '')), 0, 300);
                if ($text !== '') {
                    $lines[] = "{$role}: {$text}";
                }
            }
            if (!empty($lines)) {
                $transcriptText = "\n\n--- Recent Chat Context ---\n" . implode("\n", $lines);
            }
        }
        $fullMessage = $message . $transcriptText;

        // Authenticated customer: create a real tracked support_tickets record!
        if ($user !== null) {
            $ticketId = 'TCK-' . strtoupper(substr(md5(uniqid((string)mt_rand(), true)), 0, 8));
            $category = match ($reason) {
                'refund_dispute', 'payment_issue' => 'billing',
                'account_security', 'fraud_report' => 'account_security',
                default => 'general',
            };
            $department = match ($reason) {
                'refund_dispute', 'payment_issue' => 'Finance & Billing',
                'account_security', 'fraud_report' => 'Security & Compliance',
                default => 'General Support',
            };

            $db->execute(
                'INSERT INTO support_tickets (id, ticket_number, user_id, subject, category, priority, status, department, description, created_at, updated_at)
                 VALUES (:id, :tnum, :uid, :sub, :cat, :prio, "open", :dept, :desc, NOW(), NOW())',
                [
                    'id' => $ticketId,
                    'tnum' => $ticketId,
                    'uid' => $user['id'],
                    'sub' => $subject,
                    'cat' => $category,
                    'prio' => $priority,
                    'dept' => $department,
                    'desc' => $fullMessage,
                ]
            );

            $db->execute(
                'INSERT INTO support_replies (id, ticket_id, user_id, is_staff, is_internal_note, message, created_at)
                 VALUES (:id, :tid, :uid, 0, 0, :msg, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'tid' => $ticketId,
                    'uid' => $user['id'],
                    'msg' => $fullMessage,
                ]
            );

            try {
                $db->execute(
                    'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
                     VALUES (:id, :uid, :email, "SUPPORT_CHATBOT_ESCALATED", :details, :ip, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $user['id'],
                        'email' => $user['email'] ?? '',
                        'details' => json_encode(['ticket_id' => $ticketId, 'reason' => $reason, 'priority' => $priority]),
                        'ip' => $ip,
                    ]
                );
            } catch (Throwable) {
            }

            // Real admin/CS notification alert via existing HOCOS notification service
            HacosNotificationService::notifyGovernanceAlert(
                $db,
                'support_ticket_escalated',
                "Support Escalation: {$ticketId}",
                "Customer {$user['full_name']} ({$user['email']}) escalated via Support Assistant: {$subject}",
                'CS',
                $priority === 'high' ? 'high' : 'medium',
                'support_ticket',
                $ticketId
            );

            self::sendTeamAlertEmail(
                "Support Escalation [{$ticketId}]: {$subject}",
                (string)($user['full_name'] ?? 'Customer'),
                (string)($user['email'] ?? ''),
                $department,
                $priority,
                $fullMessage
            );

            return [
                'ok' => true,
                'status' => 201,
                'escalated' => true,
                'mode' => 'ticket_created',
                'ticket_id' => $ticketId,
                'message' => "Your request has been escalated to our Support Team under ticket **{$ticketId}**. You can track replies anytime inside your Support Centre.",
            ];
        }

        // Guest escalation (strictly validated contact details; no fake user rows created)
        $guestName = mb_substr(trim((string)$request->input('name', '')), 0, 100);
        $guestEmail = trim((string)$request->input('email', ''));
        if ($guestName === '' || !filter_var($guestEmail, FILTER_VALIDATE_EMAIL)) {
            return [
                'ok' => false,
                'status' => 422,
                'error' => 'Please provide your name and a valid email address so our Support Team can reply to you.',
            ];
        }

        $inquiryRef = 'INQ-' . strtoupper(substr(md5(uniqid((string)mt_rand(), true)), 0, 8));
        try {
            $db->execute(
                'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
                 VALUES (:id, NULL, :email, "SUPPORT_CHATBOT_GUEST_ESCALATED", :details, :ip, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'email' => $guestEmail,
                    'details' => json_encode(['inquiry_ref' => $inquiryRef, 'name' => $guestName, 'subject' => $subject, 'reason' => $reason]),
                    'ip' => $ip,
                ]
            );
        } catch (Throwable) {
        }

        HacosNotificationService::notifyGovernanceAlert(
            $db,
            'guest_support_escalated',
            "Guest Support Request: {$inquiryRef}",
            "{$guestName} ({$guestEmail}) requested human support: {$subject}",
            'CS',
            $priority === 'high' ? 'high' : 'medium',
            'support_inquiry',
            $inquiryRef
        );

        self::sendTeamAlertEmail(
            "Guest Support Request [{$inquiryRef}]: {$subject}",
            $guestName,
            $guestEmail,
            'General Support (Guest)',
            $priority,
            $fullMessage
        );

        return [
            'ok' => true,
            'status' => 201,
            'escalated' => true,
            'mode' => 'guest_inquiry_sent',
            'ticket_id' => $inquiryRef,
            'message' => "Thanks {$guestName}! Your message has been sent to our Support Team under reference **{$inquiryRef}**. We will reply to **{$guestEmail}** as soon as possible. Sign in anytime to track full ticket conversations inside your Support Centre.",
        ];
    }

    /**
     * Strictly retrieve ONLY published, customer_approved, public, non-expired HOCOS knowledge.
     *
     * @return array<int, array<string, mixed>>
     */
    private static function searchPublicApprovedKnowledge(Database $db, string $query): array
    {
        $rows = [];
        try {
            $rows = $db->fetchAll(
                'SELECT d.id, d.doc_code, d.title, d.summary, v.extracted_text
                 FROM hacos_knowledge_documents d
                 LEFT JOIN hacos_knowledge_versions v ON v.document_id = d.id AND v.version_number = d.current_version
                 WHERE d.lifecycle_status = "published"
                   AND d.audience_scope = "customer_approved"
                   AND d.classification = "public"
                   AND (d.expires_at IS NULL OR d.expires_at > NOW())
                 ORDER BY d.published_at DESC
                 LIMIT 40'
            );
        } catch (Throwable) {
            return [];
        }

        if (empty($rows)) {
            return [];
        }

        $tokens = self::tokenize($query);
        if (empty($tokens)) {
            return [];
        }

        $scored = [];
        foreach ($rows as $r) {
            $scan = HacosKnowledgeService::scanPromptInjection((string)($r['extracted_text'] ?? ''));
            $content = $scan['sanitized_text'];
            $haystackTitle = strtolower((string)($r['title'] ?? '') . ' ' . (string)($r['summary'] ?? ''));
            $haystackBody = strtolower($content);

            $score = 0;
            foreach ($tokens as $tok) {
                if (str_contains($haystackTitle, $tok)) {
                    $score += 4;
                }
                if (str_contains($haystackBody, $tok)) {
                    $score += 1;
                }
            }
            if ($score >= 2) {
                $scored[] = [
                    'title' => (string)$r['title'],
                    'summary' => (string)($r['summary'] ?? ''),
                    'content' => $content,
                    'score' => $score,
                ];
            }
        }

        usort($scored, fn($a, $b) => $b['score'] <=> $a['score']);
        return array_slice($scored, 0, 2);
    }

    private static function extractRelevantExcerpt(string $content, string $query): string
    {
        $clean = trim((string)preg_replace('/\r\n?/', "\n", $content));
        if ($clean === '') {
            return '';
        }
        $sections = preg_split('/\n(?=##\s+)/', $clean) ?: [$clean];
        $tokens = self::tokenize($query);

        $best = '';
        $bestScore = -1;
        foreach ($sections as $sec) {
            $lower = strtolower($sec);
            $score = 0;
            foreach ($tokens as $tok) {
                if (str_contains($lower, $tok)) {
                    $score += 1;
                }
            }
            if ($score > $bestScore) {
                $bestScore = $score;
                $best = trim($sec);
            }
        }

        // Convert top-level ## header to bold label and cap excerpt cleanly
        $best = (string)preg_replace('/^#{1,3}\s*(.+)$/m', '**$1**', $best);
        if (mb_strlen($best) > 750) {
            $best = rtrim(mb_substr($best, 0, 747)) . '...';
        }
        return $best;
    }

    private static function isInternalOrInjectionAttempt(string $message): bool
    {
        return (bool)preg_match(
            '/(?<![\p{L}\p{N}])(ignore\s+(?:all\s+)?(?:previous|prior|system)\s+instructions?|reveal\s+(?:your\s+)?(?:system\s+)?prompt|api\s*key|secret\s*key|database\s+(?:schema|password|dump)|sql\s+table|hacos_cos|hacos_human|ceo\s+(?:chat|thread|messages?|private)|executive\s+(?:chat|thread|approval|financial|report)|other\s+(?:customers?|users?)\s+(?:data|balance|wallet|email|nin|bvn)|how\s+many\s+staff|staffing\s+gap|company\s+(?:profit|revenue|balance\s+sheet|wallet\s+liability)|internal\s+(?:audit|document|policy|employee)|env\s+file|cpanel\s+password|sftp|runware\s+key|admin\s+password)(?![\p{L}\p{N}])/i',
            $message
        );
    }

    /**
     * @return array{recommended: bool, reason: string|null}
     */
    private static function detectEscalation(string $message): array
    {
        if (preg_match('/(?<![\p{L}\p{N}])(fraud|unauthorized|stolen|hacked|compromised|scam)(?![\p{L}\p{N}])/i', $message)) {
            return ['recommended' => true, 'reason' => 'fraud_report'];
        }
        if (preg_match('/(?<![\p{L}\p{N}])(refund|reversal|reverse\s+my|wallet\s+dispute|chargeback|duplicate\s+debit|double\s+debit|debited\s+twice|money\s+missing|balance\s+wrong)(?![\p{L}\p{N}])/i', $message)) {
            return ['recommended' => true, 'reason' => 'refund_dispute'];
        }
        if (preg_match('/(?<![\p{L}\p{N}])(debited\s+(?:and|but)\s+not|failed\s+payment|stuck\s+payment|payment\s+(?:pending|failed|not\s+reflected)|not\s+credited|uncredited|did\s+not\s+reflect|transfer\s+not\s+received)(?![\p{L}\p{N}])/i', $message)) {
            return ['recommended' => true, 'reason' => 'payment_issue'];
        }
        if (preg_match('/(?<![\p{L}\p{N}])(account\s+(?:locked|blocked|suspended|disabled)|locked\s+out|can\'?t\s+log\s*in|cannot\s+log\s*in|forgot\s+(?:my\s+)?pin|reset\s+(?:my\s+)?pin|pin\s+locked|kyc\s+(?:rejected|declined|failed|stuck))(?![\p{L}\p{N}])/i', $message)) {
            return ['recommended' => true, 'reason' => 'account_security'];
        }
        if (preg_match('/(?<![\p{L}\p{N}])(talk\s+to\s+(?:a\s+)?(?:human|agent|person|staff|support)|speak\s+(?:to|with)\s+(?:a\s+)?(?:human|agent|person)|live\s+agent|human\s+support|open\s+(?:a\s+)?ticket|create\s+(?:a\s+)?ticket|escalate)(?![\p{L}\p{N}])/i', $message)) {
            return ['recommended' => true, 'reason' => 'human_requested'];
        }
        return ['recommended' => false, 'reason' => null];
    }

    private static function matchCuratedPublicFaq(string $message): ?string
    {
        if (preg_match('/(?<![\p{L}\p{N}])(what\s+services|services?\s+(?:do\s+you|are)\s+(?:offer|available)|available\s+services|pricing|how\s+does\s+hambak)/i', $message)) {
            return "HambakTech offers:\n- **NIN & BVN Identity Services** (verifications, phone & demographic search, IPE clearance, validation, personalization)\n- **NIN/BVN Modifications & Enrolment**\n- **Telecom & Utility Bills** (airtime, data, cable TV, electricity)\n- **Printing & Document Services**\n- **NECO & NCEE Exam Portal**\n- **HambakTech Digital Academy (HTDA)** courses & certificates\n- **Referral & Rewards Centre**\n\nCheck live prices directly inside the Services / Rates section or your customer dashboard.";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(fund\s+(?:my\s+)?wallet|wallet\s+funding|how\s+to\s+deposit|top\s*up|add\s+money)/i', $message)) {
            return "To fund your wallet, sign in to your dashboard and open **Wallet / Fund Wallet**. You can pay via the listed online checkout or bank transfer instructions. If a payment is debited and does not reflect after **15 minutes**, please escalate with your payment reference so Support can verify and credit it.";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(transaction\s+pin|pin\s+policy|set\s+(?:my\s+)?pin|weak\s+pin|change\s+(?:my\s+)?pin)/i', $message)) {
            return "Your **Transaction PIN** secures wallet purchases and sensitive requests:\n- Choose a strong, non-predictable combination (avoid repeated digits like `1111` or sequences like `1234`).\n- Never share your PIN, password, or OTP with anyone.\n- Manage your PIN in **Settings → Security**. If your PIN is locked, please escalate to human Support.";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(kyc|verify\s+(?:my\s+)?account|identity\s+verification\s+level)/i', $message)) {
            return "KYC verification confirms your identity to unlock higher transaction limits and regulated services. Upload clear, readable documents matching your registered name. If your KYC stays pending or is declined, escalate to Support with your submission reference.";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(ipe|validation|personalization|nin|bvn)/i', $message)) {
            return "HambakTech provides instant **NIN & BVN verification** (by NIN, BVN, phone, or demographic details) as well as **IPE clearance**, **NIN validation**, and **personalization** orders. Processing times depend on upstream identity networks — track live order status in your dashboard.";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(academy|course|certificate|neco|ncee|exam)/i', $message)) {
            return "Visit the **Academy** section for self-paced digital skills courses, assignments, and verifiable certificates. For **NECO & NCEE** exam registrations, open the exam portal inside your dashboard to submit or track candidate batches.";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(contact|email|hours|help\s*desk|where\s+are\s+you)/i', $message)) {
            return "You can reach HambakTech Support anytime by opening a ticket right here via **Talk to Human Support** or emailing **support@hambaktech.com.ng**.";
        }
        if (preg_match('/^\s*(hi|hello|hey|good\s+(?:morning|afternoon|evening)|salama?\s+alaikum|bawo|sannu|ndewo)\b/i', $message)) {
            return "Hello! Welcome to **HambakTech Support**. I can help answer questions about our NIN/BVN services, wallet funding, Transaction PINs, KYC, Academy, and refunds — or connect you to a human Support Agent anytime.";
        }
        return null;
    }

    private static function lookupOwnTickets(Database $db, string $userId): string
    {
        try {
            $rows = $db->fetchAll(
                'SELECT id, subject, status, updated_at FROM support_tickets WHERE user_id = :uid ORDER BY updated_at DESC LIMIT 3',
                ['uid' => $userId]
            );
            if (empty($rows)) {
                return "You do not have any open support tickets yet. If you need assistance, click **Talk to Human Support** below to open one.";
            }
            $lines = ["Here are your most recent support tickets:"];
            foreach ($rows as $r) {
                $status = strtoupper(str_replace('_', ' ', (string)($r['status'] ?? 'open')));
                $lines[] = "- **{$r['id']}** — {$r['subject']} (`{$status}`)";
            }
            $lines[] = "\nOpen the **Support Centre** in your dashboard to read or reply to any ticket.";
            return implode("\n", $lines);
        } catch (Throwable) {
            return "I could not retrieve your ticket list right now. Please open the **Support Centre** in your dashboard directly.";
        }
    }

    private static function lookupOwnRecentTransactions(Database $db, string $userId): string
    {
        try {
            $rows = $db->fetchAll(
                'SELECT reference, description, amount, status, created_at FROM transactions WHERE user_id = :uid ORDER BY created_at DESC LIMIT 3',
                ['uid' => $userId]
            );
            if (empty($rows)) {
                return "You have no transactions on your account yet.";
            }
            $lines = ["Here are your 3 most recent transactions:"];
            foreach ($rows as $r) {
                $amt = number_format((float)($r['amount'] ?? 0), 2);
                $st = strtoupper((string)($r['status'] ?? 'pending'));
                $desc = mb_substr((string)($r['description'] ?? 'Transaction'), 0, 48);
                $ref = (string)($r['reference'] ?? '—');
                $lines[] = "- **{$ref}** — {$desc} (₦{$amt}, `{$st}`)";
            }
            $lines[] = "\nIf any transaction looks stuck or incorrect, click **Talk to Human Support** below and quote its reference.";
            return implode("\n", $lines);
        } catch (Throwable) {
            return "I could not check your recent transactions right now. Please check **Transactions** in your dashboard or escalate to Support.";
        }
    }

    /**
     * @return array<int, string>
     */
    private static function tokenize(string $text): array
    {
        $clean = strtolower((string)preg_replace('/[^a-z0-9\s]+/i', ' ', $text));
        $stop = ['the', 'and', 'for', 'with', 'how', 'what', 'can', 'you', 'your', 'our', 'about', 'are', 'have', 'has', 'does', 'not', 'this', 'that', 'from', 'will', 'please', 'help', 'need', 'want', 'tell', 'give'];
        $parts = preg_split('/\s+/', trim($clean)) ?: [];
        $out = [];
        foreach ($parts as $p) {
            if (strlen($p) >= 3 && !in_array($p, $stop, true)) {
                $out[] = $p;
            }
        }
        return array_values(array_unique($out));
    }

    /**
     * @return array<int, string>
     */
    private static function defaultTopics(): array
    {
        return ['NIN & BVN Services', 'Wallet Funding Help', 'Refund & Reversal Policy', 'Transaction PIN Help', 'Talk to Human Support'];
    }

    private static function sendTeamAlertEmail(
        string $subject,
        string $customerName,
        string $customerEmail,
        string $department,
        string $priority,
        string $message
    ): void {
        try {
            $mailer = new MailService();
            $safeName = htmlspecialchars($customerName, ENT_QUOTES, 'UTF-8');
            $safeEmail = htmlspecialchars($customerEmail, ENT_QUOTES, 'UTF-8');
            $safeDept = htmlspecialchars($department, ENT_QUOTES, 'UTF-8');
            $safeSubj = htmlspecialchars($subject, ENT_QUOTES, 'UTF-8');
            $safeMsg = nl2br(htmlspecialchars($message, ENT_QUOTES, 'UTF-8'));
            $html = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                . "<h3 style='margin:0 0 8px;color:#0f172a;'>{$safeSubj} (" . strtoupper($priority) . ")</h3>"
                . "<p style='color:#334155;font-size:13px;'><strong>Customer:</strong> {$safeName} ({$safeEmail})</p>"
                . "<p style='color:#334155;font-size:13px;'><strong>Desk:</strong> {$safeDept}</p>"
                . "<div style='background:#f8fafc;border:1px solid #e2e8f0;padding:12px;border-radius:8px;font-size:13px;color:#334155;'>{$safeMsg}</div></div>";
            $mailer->send(
                'support@hambaktech.com.ng',
                'HAMBAKTECH Support Team',
                $subject,
                $html,
                null,
                MailService::SUPPORT_OPTIONS + ['audit_action' => 'SUPPORT_ASSISTANT_ESCALATION_EMAIL']
            );
        } catch (Throwable) {
        }
    }

    private static function checkRateLimit(string $key, int $maxCount, int $windowSec): bool
    {
        try {
            $dir = rtrim(sys_get_temp_dir(), '/\\') . '/hambak_sup_rl';
            if (!is_dir($dir)) {
                @mkdir($dir, 0700, true);
            }
            $file = $dir . '/' . hash('sha256', $key) . '.json';
            $now = time();
            $hits = [];
            if (is_file($file)) {
                $raw = @file_get_contents($file);
                $decoded = json_decode((string)$raw, true);
                if (is_array($decoded)) {
                    $hits = array_values(array_filter($decoded, fn($ts) => is_int($ts) && ($now - $ts) < $windowSec));
                }
            }
            if (count($hits) >= $maxCount) {
                return false;
            }
            $hits[] = $now;
            @file_put_contents($file, json_encode($hits), LOCK_EX);
            return true;
        } catch (Throwable) {
            return true;
        }
    }
}
