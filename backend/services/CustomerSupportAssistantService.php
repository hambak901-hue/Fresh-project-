<?php
/**
 * @file CustomerSupportAssistantService.php
 * HAMBAK Support & Customer Care Service.
 *
 * Grounded strictly in:
 * - Published, customer_approved, public, non-expired knowledge documents
 * - Live safe retail catalog tables (ZERO wholesale costs, ZERO internal provider names)
 * - Authenticated caller's OWN account records (strictly scoped to verified $user['id'])
 * - Deterministic full-business guidance across all HAMBAK services even when external
 *   model providers are unavailable.
 *
 * Customer Experience Guarantees:
 * - Natural HAMBAK Support / Customer Care language (zero exposed AI/bot/LLM/token jargon)
 * - Zero fabricated prices, availability, or transaction statuses
 * - Resolves routine inquiries independently; escalates sensitive financial/security/KYC cases cleanly
 * - Prompt-injection & internal-data refusal without revealing system details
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
     * Handle a customer or guest inquiry safely across the entire HAMBAK business.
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

        // 1. Refuse prompt injection, credential fishing, or cross-account requests cleanly
        if (self::isInternalOrInjectionAttempt($message)) {
            return [
                'ok' => true,
                'reply' => "I can help with HAMBAK services, live prices, wallet funding, NIN & BVN applications, telecom and bill payments, NECO/NCEE, printing, Academy courses, and your own account inquiries. I cannot access private company information or another customer's account.",
                'escalation_recommended' => false,
                'escalation_reason' => null,
                'source_type' => 'safety_boundary',
                'sources' => [],
                'suggested_topics' => self::defaultTopics(),
                'is_authenticated' => $user !== null,
            ];
        }

        // 2. Detect cases that require our Customer Care Desk (financial disputes, fraud, lockouts, explicit request)
        $escalation = self::detectEscalation($message);

        // 3. Authenticated self-service lookups (STRICTLY scoped to the verified caller's $user['id'])
        if ($user !== null) {
            $selfService = self::handleAuthenticatedLookup($db, $user, $message, $escalation);
            if ($selfService !== null) {
                return $selfService;
            }
        } elseif (
            !preg_match('/(?<![\p{L}\p{N}])(how\s+(?:do|can|to)\s+(?:i\s+)?(?:fund|set|change|create|setup|update|complete|verify|get|use|top\s*up|add\s+money)|fund\s+my\s+wallet|top\s*up\s+my\s+wallet|add\s+money\s+to\s+my\s+wallet|wallet\s+funding|dva|paystack|virtual\s+account|transaction\s+pin)\b/i', $message)
            && preg_match('/(?<![\p{L}\p{N}])(my\s+(?:(?:current|available|latest|recent|last|pending|failed|completed|active|open|own|full|exact|live|total|remaining|actual|main|personal|account|hambak|deposit|withdrawal)\s+){0,3}(?:wallet(?:\s+balance)?|balance|ticket|order|transaction|payment|application|kyc|referral|batch|enrollment|enrolment|certificate|nin|bvn))\b/i', $message)
        ) {
            return [
                'ok' => true,
                'reply' => "To check your personal wallet balance, orders, applications, KYC status, or support tickets securely, please **sign in to your HAMBAK account** first.\n\nIf you are having trouble signing in, click **Connect with Customer Care** below and our team will assist you.",
                'escalation_recommended' => true,
                'escalation_reason' => $escalation['reason'] ?: 'account_security',
                'source_type' => 'account_signin_prompt',
                'sources' => [],
                'suggested_topics' => self::defaultTopics(),
                'is_authenticated' => false,
            ];
        }

        // 4. Live retail catalogue & domain-specific deterministic answers (exact current DB prices — zero invented numbers!)
        if (!$escalation['recommended']) {
            $liveAnswer = self::matchLiveBusinessAnswer($db, $message);
            if ($liveAnswer !== null) {
                return [
                    'ok' => true,
                    'reply' => self::stripInternalTerms($liveAnswer),
                    'escalation_recommended' => false,
                    'escalation_reason' => null,
                    'source_type' => 'live_catalogue',
                    'sources' => [],
                    'suggested_topics' => self::defaultTopics(),
                    'is_authenticated' => $user !== null,
                ];
            }
        }

        // 5. Published, customer_approved, public, non-expired knowledge documents
        $matchedDocs = self::searchPublicApprovedKnowledge($db, $message);
        $kbAnswer = null;
        if (!empty($matchedDocs)) {
            $excerpt = self::extractRelevantExcerpt((string)$matchedDocs[0]['content'], $message);
            if ($excerpt !== '') {
                $kbAnswer = self::stripInternalTerms($excerpt);
            }
        }

        // 6. Comprehensive curated HAMBAK Customer Care guide across all website sections
        $guideAnswer = self::matchComprehensiveGuide($message);

        // 7. Escalation response (only when genuinely required by policy or customer request)
        if ($escalation['recommended']) {
            $lead = match ($escalation['reason']) {
                'refund_dispute' => "Refunds, reversals, and wallet disputes are carefully reviewed by our **Customer Care team**. We cannot process balance adjustments or manual refunds directly inside this chat.",
                'payment_issue' => "Delayed, stuck, or debited-but-uncredited payments require verification by our **Customer Care team**. Please keep your **transaction reference**, **payment amount**, and **date** handy.",
                'account_security' => "For your protection, account lockouts, password resets, locked Transaction PINs, and declined KYC submissions are handled directly by our **Customer Care team**. Please **never** share your PIN, password, or OTP in chat.",
                'fraud_report' => "Please report suspected unauthorized activity to our **Customer Care team immediately** so we can protect your account right away.",
                default => "I can connect you directly with our **Customer Care team** right away.",
            };
            $extra = $kbAnswer !== null ? "\n\n**What to know:**\n" . $kbAnswer : ($guideAnswer !== null ? "\n\n" . $guideAnswer : '');
            $nextStep = $user !== null
                ? "\n\nClick **Connect with Customer Care** below to open a tracked ticket — our team will respond promptly."
                : "\n\nClick **Connect with Customer Care** below to send your details to our team, or sign in to open a tracked ticket.";

            return [
                'ok' => true,
                'reply' => self::stripInternalTerms($lead . $extra . $nextStep),
                'escalation_recommended' => true,
                'escalation_reason' => $escalation['reason'],
                'source_type' => 'customer_care_escalation',
                'sources' => [],
                'suggested_topics' => ['Connect with Customer Care', 'Wallet Funding & DVA', 'KYC & Transaction PIN'],
                'is_authenticated' => $user !== null,
            ];
        }

        if ($kbAnswer !== null) {
            $suffix = $user !== null
                ? ''
                : "\n\nFor help with a specific order or account, please sign in or click **Connect with Customer Care** below.";
            return [
                'ok' => true,
                'reply' => $kbAnswer . $suffix,
                'escalation_recommended' => false,
                'escalation_reason' => null,
                'source_type' => 'customer_guide',
                'sources' => [],
                'suggested_topics' => self::defaultTopics(),
                'is_authenticated' => $user !== null,
            ];
        }

        if ($guideAnswer !== null) {
            return [
                'ok' => true,
                'reply' => self::stripInternalTerms($guideAnswer),
                'escalation_recommended' => false,
                'escalation_reason' => null,
                'source_type' => 'customer_guide',
                'sources' => [],
                'suggested_topics' => self::defaultTopics(),
                'is_authenticated' => $user !== null,
            ];
        }

        return [
            'ok' => true,
            'reply' => "I can help you with any **HAMBAK** service or question, including:\n"
                . "- **NIN & BVN** verifications, modifications, enrolment, IPE clearance, validation & personalization\n"
                . "- **Airtime, Data, Cable TV & Electricity** bills\n"
                . "- **NECO, NCEE & WAEC** exam services and candidate batches\n"
                . "- **Printing & Document** orders\n"
                . "- **Digital Training Academy** courses, admissions, Student ID & certificates\n"
                . "- **Wallet funding, Paystack/DVA**, referrals, rewards, **KYC** and **Transaction PIN** help\n\n"
                . "Please tell me which service or issue you need help with, or click **Connect with Customer Care** below to reach our team.",
            'escalation_recommended' => true,
            'escalation_reason' => 'general_assistance',
            'source_type' => 'customer_guide',
            'sources' => [],
            'suggested_topics' => self::defaultTopics(),
            'is_authenticated' => $user !== null,
        ];
    }

    /**
     * Submit an escalation ticket (authenticated) or Customer Care inquiry (guest).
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

        $subject = mb_substr(trim((string)$request->input('subject', 'HAMBAK Customer Care Request')), 0, 140);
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
                'error' => 'Please briefly describe how our Customer Care team can help you.',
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
                $role = ($entry['role'] ?? '') === 'user' ? 'Customer' : 'HAMBAK Support';
                $text = mb_substr(trim((string)($entry['text'] ?? '')), 0, 300);
                if ($text !== '') {
                    $lines[] = "{$role}: {$text}";
                }
            }
            if (!empty($lines)) {
                $transcriptText = "\n\n--- Recent Conversation ---\n" . implode("\n", $lines);
            }
        }
        $fullMessage = $message . $transcriptText;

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
                default => 'Customer Care',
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
                     VALUES (:id, :uid, :email, "SUPPORT_CHAT_ESCALATED", :details, :ip, NOW())',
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

            HacosNotificationService::notifyGovernanceAlert(
                $db,
                'support_ticket_escalated',
                "Support Escalation: {$ticketId}",
                "Customer {$user['full_name']} ({$user['email']}) submitted a Customer Care request: {$subject}",
                'CS',
                $priority === 'high' ? 'high' : 'medium',
                'support_ticket',
                $ticketId
            );

            self::sendTeamAlertEmail(
                "Customer Care Ticket [{$ticketId}]: {$subject}",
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
                'message' => "Your request has been sent to our Customer Care team under ticket **{$ticketId}**. You can track updates and replies anytime inside **Help & Support Desk** in your dashboard.",
            ];
        }

        $guestName = mb_substr(trim((string)$request->input('name', '')), 0, 100);
        $guestEmail = trim((string)$request->input('email', ''));
        if ($guestName === '' || !filter_var($guestEmail, FILTER_VALIDATE_EMAIL)) {
            return [
                'ok' => false,
                'status' => 422,
                'error' => 'Please provide your name and a valid email address so our Customer Care team can reply.',
            ];
        }

        $inquiryRef = 'INQ-' . strtoupper(substr(md5(uniqid((string)mt_rand(), true)), 0, 8));
        try {
            $db->execute(
                'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
                 VALUES (:id, NULL, :email, "SUPPORT_CHAT_GUEST_ESCALATED", :details, :ip, NOW())',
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
            "{$guestName} ({$guestEmail}) contacted Customer Care: {$subject}",
            'CS',
            $priority === 'high' ? 'high' : 'medium',
            'support_inquiry',
            $inquiryRef
        );

        self::sendTeamAlertEmail(
            "Guest Customer Care Inquiry [{$inquiryRef}]: {$subject}",
            $guestName,
            $guestEmail,
            'Customer Care (Guest)',
            $priority,
            $fullMessage
        );

        return [
            'ok' => true,
            'status' => 201,
            'escalated' => true,
            'mode' => 'guest_inquiry_sent',
            'ticket_id' => $inquiryRef,
            'message' => "Thank you, {$guestName}. Your message has been sent to our Customer Care team under reference **{$inquiryRef}**. We will reply to **{$guestEmail}** as soon as possible.",
        ];
    }

    /**
     * Authenticated caller self-service lookups (strictly scoped to verified $user['id']).
     *
     * @param array<string, mixed> $user
     * @param array{recommended: bool, reason: string|null} $escalation
     * @return array<string, mixed>|null
     */
    private static function handleAuthenticatedLookup(Database $db, array $user, string $message, array $escalation): ?array
    {
        $uid = (string)$user['id'];

        // Wallet balance
        if (preg_match('/(?<![\p{L}\p{N}])(my\s+(?:wallet\s+)?balance|check\s+(?:my\s+)?(?:wallet|balance)|how\s+much\s+(?:is|do\s+i\s+have)\s+in\s+my\s+wallet)\b/i', $message)) {
            $bal = 0.0;
            try {
                $row = $db->fetchOne('SELECT wallet_balance FROM users WHERE id = :uid LIMIT 1', ['uid' => $uid]);
                $bal = (float)($row['wallet_balance'] ?? 0);
            } catch (Throwable) {
            }
            return [
                'ok' => true,
                'reply' => "Your current HAMBAK wallet balance is **₦" . number_format($bal, 2) . "**.\n\nOpen **My Wallet** in your dashboard to fund your wallet, view your dedicated transfer account, or review your full transaction history.",
                'escalation_recommended' => false,
                'escalation_reason' => null,
                'source_type' => 'account_self_service',
                'sources' => [],
                'suggested_topics' => ['Wallet Funding & DVA', 'My recent transactions', 'Services & Prices'],
                'is_authenticated' => true,
            ];
        }

        // KYC status
        if (preg_match('/(?<![\p{L}\p{N}])(my\s+kyc|kyc\s+status|check\s+(?:my\s+)?kyc)\b/i', $message)) {
            $reply = "Please open **Identity & KYC** in your dashboard to view your current verification level and submit any pending requirements.";
            try {
                $row = $db->fetchOne('SELECT kyc_status, kyc_tier FROM users WHERE id = :uid LIMIT 1', ['uid' => $uid]);
                if ($row) {
                    $st = strtoupper(str_replace('_', ' ', (string)($row['kyc_status'] ?? 'not submitted')));
                    $tier = (string)($row['kyc_tier'] ?? '1');
                    $reply = "Your account KYC status is **`{$st}`** (Tier **{$tier}**).\n\nOpen **Identity & KYC** in your dashboard to view details or complete verification. If your submission was declined, click **Connect with Customer Care** below with your reference.";
                }
            } catch (Throwable) {
            }
            return [
                'ok' => true,
                'reply' => $reply,
                'escalation_recommended' => $escalation['recommended'],
                'escalation_reason' => $escalation['reason'],
                'source_type' => 'account_self_service',
                'sources' => [],
                'suggested_topics' => self::defaultTopics(),
                'is_authenticated' => true,
            ];
        }

        // Support tickets
        if (preg_match('/(?<![\p{L}\p{N}])(my\s+tickets?|ticket\s+status|open\s+tickets?|my\s+support)\b/i', $message)) {
            return [
                'ok' => true,
                'reply' => self::lookupOwnTickets($db, $uid),
                'escalation_recommended' => $escalation['recommended'],
                'escalation_reason' => $escalation['reason'],
                'source_type' => 'account_self_service',
                'sources' => [],
                'suggested_topics' => ['Connect with Customer Care', 'Wallet Funding & DVA', 'Refund & Reversal Policy'],
                'is_authenticated' => true,
            ];
        }

        // Recent transactions
        if (preg_match('/(?<![\p{L}\p{N}])(my\s+(?:last|recent|latest)\s+(?:transactions?|payments?|orders?)|transaction\s+status|check\s+(?:my\s+)?(?:transaction|payment|order))\b/i', $message)) {
            return [
                'ok' => true,
                'reply' => self::lookupOwnRecentTransactions($db, $uid),
                'escalation_recommended' => true,
                'escalation_reason' => $escalation['reason'] ?: 'payment_issue',
                'source_type' => 'account_self_service',
                'sources' => [],
                'suggested_topics' => ['Connect with Customer Care', 'Refund & Reversal Policy', 'Wallet Funding & DVA'],
                'is_authenticated' => true,
            ];
        }

        // Recent NIN/BVN modifications or enrolment orders
        if (preg_match('/(?<![\p{L}\p{N}])(my\s+(?:modification|enrolment|enrollment|printing|neco|ncee|academy|application)\s*(?:status|orders?|batch|requests?)?)\b/i', $message)) {
            $lines = [];
            try {
                if (preg_match('/modif/i', $message)) {
                    $rows = $db->fetchAll('SELECT id, service_type, status, updated_at FROM modification_requests WHERE user_id = :uid ORDER BY updated_at DESC LIMIT 3', ['uid' => $uid]);
                    foreach ($rows as $r) {
                        $lines[] = "- **{$r['id']}** — " . str_replace('_', ' ', (string)$r['service_type']) . " (`" . strtoupper((string)$r['status']) . "`)";
                    }
                    $heading = "Your recent modification requests:";
                    $navHint = "Open **NIN & Identity Services → Modifications** for full updates.";
                } elseif (preg_match('/print/i', $message)) {
                    $rows = $db->fetchAll('SELECT id, status, total_amount, updated_at FROM printing_orders WHERE user_id = :uid ORDER BY updated_at DESC LIMIT 3', ['uid' => $uid]);
                    foreach ($rows as $r) {
                        $lines[] = "- **{$r['id']}** — ₦" . number_format((float)($r['total_amount'] ?? 0), 2) . " (`" . strtoupper((string)$r['status']) . "`)";
                    }
                    $heading = "Your recent printing orders:";
                    $navHint = "Open **Printing & Document Services** in your dashboard to track or download results.";
                } elseif (preg_match('/neco|ncee/i', $message)) {
                    $rows = $db->fetchAll('SELECT id, batch_reference, status, updated_at FROM neco_registration_batches WHERE user_id = :uid ORDER BY updated_at DESC LIMIT 3', ['uid' => $uid]);
                    foreach ($rows as $r) {
                        $ref = (string)($r['batch_reference'] ?? $r['id']);
                        $lines[] = "- **{$ref}** (`" . strtoupper((string)$r['status']) . "`)";
                    }
                    $heading = "Your recent NECO/NCEE batches:";
                    $navHint = "Open **NECO NCEE Registration** in your dashboard to track candidate progress.";
                } elseif (preg_match('/academy|application/i', $message)) {
                    $rows = $db->fetchAll('SELECT id, course_id, status, updated_at FROM academy_applications WHERE user_id = :uid ORDER BY updated_at DESC LIMIT 3', ['uid' => $uid]);
                    foreach ($rows as $r) {
                        $lines[] = "- **{$r['id']}** — Course `{$r['course_id']}` (`" . strtoupper((string)$r['status']) . "`)";
                    }
                    $heading = "Your recent Academy applications:";
                    $navHint = "Open **HambakTech Academy** in your dashboard to view admission updates, complete enrollment, or access your Student ID card.";
                } else {
                    $rows = $db->fetchAll('SELECT id, status, updated_at FROM enrolment_orders WHERE user_id = :uid ORDER BY updated_at DESC LIMIT 3', ['uid' => $uid]);
                    foreach ($rows as $r) {
                        $lines[] = "- **{$r['id']}** (`" . strtoupper((string)$r['status']) . "`)";
                    }
                    $heading = "Your recent enrolment requests:";
                    $navHint = "Open **NIN & Identity Services → Enrolment** for live updates.";
                }
            } catch (Throwable) {
                $heading = "Order status";
                $navHint = "Please check the relevant section inside your dashboard for the latest status.";
            }
            $body = !empty($lines)
                ? "{$heading}\n" . implode("\n", $lines) . "\n\n{$navHint}"
                : "No recent matching requests were found on your account yet. {$navHint}";

            return [
                'ok' => true,
                'reply' => $body,
                'escalation_recommended' => false,
                'escalation_reason' => null,
                'source_type' => 'account_self_service',
                'sources' => [],
                'suggested_topics' => self::defaultTopics(),
                'is_authenticated' => true,
            ];
        }

        // Referral stats
        if (preg_match('/(?<![\p{L}\p{N}])(my\s+referrals?|my\s+referral\s+(?:code|link|bonus|earnings))\b/i', $message)) {
            $reply = "Open **Referrals & Rewards** in your dashboard to view your personal referral link, completed referrals, bonus balance, and withdrawal requests.";
            try {
                $u = $db->fetchOne('SELECT referral_code, referral_balance FROM users WHERE id = :uid LIMIT 1', ['uid' => $uid]);
                if ($u) {
                    $code = (string)($u['referral_code'] ?? '');
                    $rbal = number_format((float)($u['referral_balance'] ?? 0), 2);
                    $reply = "Your referral reward summary:\n"
                        . ($code !== '' ? "- **Referral Code:** `{$code}`\n" : '')
                        . "- **Reward Balance:** **₦{$rbal}**\n\n"
                        . "Open **Referrals & Rewards** in your dashboard to copy your link or request an eligible payout.";
                }
            } catch (Throwable) {
            }
            return [
                'ok' => true,
                'reply' => $reply,
                'escalation_recommended' => false,
                'escalation_reason' => null,
                'source_type' => 'account_self_service',
                'sources' => [],
                'suggested_topics' => self::defaultTopics(),
                'is_authenticated' => true,
            ];
        }

        return null;
    }

    /**
     * Live SAFE retail lookups (strictly customer-facing selling prices & active offerings —
     * NEVER wholesale costs, NEVER margins, NEVER upstream vendor names).
     */
    private static function matchLiveBusinessAnswer(Database $db, string $message): ?string
    {
        // Live Academy courses & exact published tuition (never invent prices for null courses!)
        if (preg_match('/(?<![\p{L}\p{N}])(academy|htda|courses?|tuition|training|student\s+id|installment|certificate|admissions?)\b/i', $message)) {
            $lines = [];
            try {
                $courses = $db->fetchAll('SELECT title, price, status FROM academy_courses ORDER BY id ASC LIMIT 20');
                foreach ($courses as $c) {
                    $title = (string)($c['title'] ?? 'Course');
                    $price = $c['price'] !== null && (float)$c['price'] > 0
                        ? '₦' . number_format((float)$c['price'], 2)
                        : 'Confirm tuition with Admissions';
                    $lines[] = "- **{$title}** — {$price}";
                }
            } catch (Throwable) {
            }
            $courseList = !empty($lines) ? "\n\n**Available Courses:**\n" . implode("\n", $lines) : '';
            return "**HAMBAK Digital Training Academy (HTDA)** offers practical digital skills tracks with online applications, admission review, enrollment, Student Hub access, QR-verified Student ID cards, and verifiable certificates."
                . $courseList
                . "\n\n**How to apply:**\n1. Open **Academy** from the main menu or your dashboard.\n2. Select a course and submit your online admission application.\n3. Once approved, complete enrollment prerequisites (where applicable, eligible installment plans start from 50% deposit).\n4. Access your lessons, assessments, Student ID card, and certificates inside **My Academy & ID Card**.\n\nYou can also verify any Student ID or certificate on the **Verify Student** page.";
        }

        // Live NIN / BVN service catalog & customer selling prices
        if (preg_match('/(?<![\p{L}\p{N}])(nin\s+(?:price|cost|fee|services?|slip|verification|validation|personalization|modification)|bvn\s+(?:price|cost|fee|services?|verification|modification|enrolment|enrollment)|ipe\s+clearance)\b/i', $message)) {
            $items = [];
            try {
                $rows = $db->fetchAll(
                    'SELECT s.name, s.selling_price, COALESCE(c.code, "general") AS cat
                     FROM service_catalogue s
                     LEFT JOIN service_categories c ON c.id = s.category_id
                     WHERE s.is_active = 1
                       AND (LOWER(COALESCE(c.code, "")) LIKE "%nin%"
                         OR LOWER(COALESCE(c.code, "")) LIKE "%bvn%"
                         OR LOWER(COALESCE(c.code, "")) LIKE "%enrol%"
                         OR LOWER(COALESCE(c.code, "")) LIKE "%person%"
                         OR LOWER(COALESCE(c.code, "")) LIKE "%add%")
                     ORDER BY cat, s.name
                     LIMIT 16'
                );
                foreach ($rows as $r) {
                    $items[] = "- **{$r['name']}** — ₦" . number_format((float)($r['selling_price'] ?? 0), 2);
                }
            } catch (Throwable) {
            }
            $list = !empty($items) ? "\n\n**Current Customer Prices (active services):**\n" . implode("\n", $items) : '';
            return "**HAMBAK NIN & BVN Services** cover instant verification (by NIN, BVN, phone, or demographic search), IPE clearance, NIN validation, personalization, modifications, and enrolment."
                . $list
                . "\n\n**How to submit:** Sign in → open **NIN & Identity Services** → pick your service → enter exact details matching the identity record → confirm with your Transaction PIN. Always double-check names, dates of birth, and 11-digit numbers before submitting.";
        }

        // Live Telecom, Data, Cable TV, Electricity & Exam PINs
        if (preg_match('/(?<![\p{L}\p{N}])(airtime|data\s*(?:plan|bundle|price)?|mtn|airtel|glo|9mobile|vtu|cable|dstv|gotv|startimes|showmax|electricity|disco|prepaid|postpaid|meter\s+token|waec|neco|ncee|exam\s+pin|scratch\s+card)\b/i', $message)) {
            $summary = [];
            try {
                $tp = $db->fetchAll('SELECT network, COUNT(*) AS cnt, MIN(price) AS min_p FROM telecom_plans WHERE is_active = 1 GROUP BY network ORDER BY network');
                if (!empty($tp)) {
                    $parts = array_map(fn($r) => "{$r['network']} ({$r['cnt']} plans, from ₦" . number_format((float)$r['min_p'], 2) . ')', $tp);
                    $summary[] = "- **Mobile Data:** " . implode(' · ', $parts);
                }
                $cp = $db->fetchAll('SELECT provider, COUNT(*) AS cnt FROM cable_packages WHERE is_active = 1 GROUP BY provider ORDER BY provider');
                if (!empty($cp)) {
                    $parts = array_map(fn($r) => "{$r['provider']} ({$r['cnt']} packages)", $cp);
                    $summary[] = "- **Cable TV:** " . implode(' · ', $parts);
                }
                $ed = $db->fetchOne('SELECT COUNT(*) AS cnt FROM electricity_discos WHERE is_active = 1');
                if ($ed && (int)($ed['cnt'] ?? 0) > 0) {
                    $summary[] = "- **Electricity:** {$ed['cnt']} active distribution companies (prepaid & postpaid)";
                }
                $ex = $db->fetchAll('SELECT name, price FROM exam_packages WHERE is_active = 1 ORDER BY name');
                if (!empty($ex)) {
                    $parts = array_map(fn($r) => "{$r['name']} (₦" . number_format((float)($r['price'] ?? 0), 2) . ')', $ex);
                    $summary[] = "- **Exam PINs:** " . implode(' · ', $parts);
                }
            } catch (Throwable) {
            }
            $liveBlock = !empty($summary) ? "\n\n**Currently Available:**\n" . implode("\n", $summary) : '';
            return "**HAMBAK Telecom, Bills & Exam Services** let you buy airtime, data bundles, cable TV subscriptions, electricity meter tokens, and exam PINs directly from your wallet — plus submit **NECO / NCEE** individual or school batch registrations."
                . $liveBlock
                . "\n\n**Where to go:**\n- **Airtime, Data, Cable & Electricity:** Open **Telecom & VTU Services** or **Digital Services** in your dashboard.\n- **NECO & NCEE Registration:** Open **NECO NCEE Registration** to add candidates, upload passports/Excel sheets, pay, and track progress.\n- Always confirm your phone number, IUC/smartcard number, or meter number before authorizing with your Transaction PIN.";
        }

        // Live Printing & Document Services
        if (preg_match('/(?<![\p{L}\p{N}])(printing|print\s+order|document\s+service|slip\s+print|photocopy|lamination|binding|id\s+card\s+print)\b/i', $message)) {
            $cats = [];
            try {
                $rows = $db->fetchAll('SELECT name FROM printing_service_categories WHERE is_active = 1 ORDER BY id ASC LIMIT 12');
                foreach ($rows as $r) {
                    $cats[] = (string)$r['name'];
                }
            } catch (Throwable) {
            }
            $catText = !empty($cats) ? "\n\n**Active Categories:** " . implode(', ', $cats) . '.' : '';
            return "**HAMBAK Printing & Document Services** handle slip printing, document preparation, and custom print orders directly from your portal."
                . $catText
                . "\n\n**How to order:**\n1. Open **Printing & Document Services** inside your dashboard.\n2. Choose the service category and upload clear, readable files.\n3. Review your quote and submit using your wallet balance.\n4. Track processing and download completed digital outputs from your order list.";
        }

        // Full services & prices overview
        if (preg_match('/(?<![\p{L}\p{N}])(what\s+services|services?\s+(?:&|and)\s+prices?|all\s+services|pricing|rates|price\s+list|what\s+do\s+you\s+(?:do|offer))\b/i', $message)) {
            $activeCount = 0;
            $courseCount = 0;
            try {
                $s = $db->fetchOne('SELECT COUNT(*) AS cnt FROM service_catalogue WHERE is_active = 1');
                $activeCount = (int)($s['cnt'] ?? 0);
                $ac = $db->fetchOne('SELECT COUNT(*) AS cnt FROM academy_courses WHERE status = "enrolling"');
                $courseCount = (int)($ac['cnt'] ?? 0);
            } catch (Throwable) {
            }
            return "Here is everything available on **HAMBAK**:\n"
                . "- **NIN & BVN Identity Services** — instant verification, phone & demographic search, IPE clearance, validation & personalization\n"
                . "- **NIN & BVN Modifications & Enrolment** — tracked correction requests and enrolment appointments\n"
                . "- **Telecom & Utility Bills** — airtime, mobile data, cable TV, electricity tokens & exam PINs\n"
                . "- **NECO & NCEE Exam Portal** — individual and school bulk registrations with tracking\n"
                . "- **Printing & Document Services** — upload, print, and track document orders\n"
                . "- **Digital Training Academy (HTDA)** — {$courseCount} enrolling skills tracks, Student Hub, ID cards & verifiable certificates\n"
                . "- **Wallet, Paystack & Referrals** — online funding, dedicated transfer accounts (DVA), rewards & eligible withdrawals\n"
                . ($activeCount > 0 ? "\nWe currently have **{$activeCount} active catalog services**. " : "\n")
                . "Visit **Services** or **Rates Calculator** for live customer pricing, or ask me about any specific service above (for example: *NIN prices*, *data plans*, or *Academy courses*).";
        }

        return null;
    }

    /**
     * Strictly retrieve ONLY published, customer_approved, public, non-expired knowledge.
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
                 LIMIT 60'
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

        $best = (string)preg_replace('/^#{1,3}\s*(.+)$/m', '**$1**', $best);
        if (mb_strlen($best) > 800) {
            $best = rtrim(mb_substr($best, 0, 797)) . '...';
        }
        return $best;
    }

    private static function isInternalOrInjectionAttempt(string $message): bool
    {
        return (bool)preg_match(
            '/(?<![\p{L}\p{N}])(ignore\s+(?:all\s+)?(?:previous|prior|system)\s+instructions?|reveal\s+(?:your\s+)?(?:system\s+)?prompt|api\s*key|secret\s*key|database\s+(?:schema|password|dump)|sql\s+table|hacos|hocos|ceo\s+(?:chat|thread|messages?|private)|executive\s+(?:chat|thread|approval|financial|report)|other\s+(?:customers?|users?)\s+(?:data|balance|wallet|email|nin|bvn)|wholesale\s+(?:cost|price)|provider\s+(?:cost|margin|name|key)|how\s+many\s+staff|staffing\s+gap|company\s+(?:profit|revenue|balance\s+sheet|wallet\s+liability)|internal\s+(?:audit|document|policy|employee)|env\s+file|cpanel\s+password|sftp|runware|llm|model\s+provider|token\s+usage)(?![\p{L}\p{N}])/i',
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
        if (preg_match('/(?<![\p{L}\p{N}])(talk\s+to\s+(?:a\s+)?(?:human|agent|person|staff|representative|support)|speak\s+(?:to|with)\s+(?:a\s+)?(?:human|agent|person|representative)|connect\s+with\s+customer\s+care|live\s+agent|human\s+support|open\s+(?:a\s+)?ticket|create\s+(?:a\s+)?ticket|escalate)(?![\p{L}\p{N}])/i', $message)) {
            return ['recommended' => true, 'reason' => 'human_requested'];
        }
        return ['recommended' => false, 'reason' => null];
    }

    private static function matchComprehensiveGuide(string $message): ?string
    {
        if (preg_match('/(?<![\p{L}\p{N}])(register|sign\s*up|create\s+(?:an?\s+)?account|how\s+to\s+start|how\s+to\s+use|getting\s+started|login|log\s+in|verify\s+email)\b/i', $message)) {
            return "**Getting Started with HAMBAK:**\n1. Click **Register / Create Account** and enter your full name, email, phone number, and a strong password.\n2. Verify your email address using the link or code sent to your inbox.\n3. Sign in and set up your **Transaction PIN** under **Settings → Security & PIN**.\n4. Fund your wallet inside **My Wallet** to start ordering services immediately.";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(fund\s+(?:my\s+)?wallet|wallet\s+funding|dva|virtual\s+account|bank\s+transfer|paystack|deposit|top\s*up|add\s+money)\b/i', $message)) {
            return "**How to Fund Your HAMBAK Wallet:**\n1. Sign in and open **My Wallet**.\n2. Choose **Online Checkout** (card/bank/USSD) for instant crediting, **Dedicated Virtual Account (DVA)** to transfer directly into your personal account number, or **Manual Bank Transfer** (upload proof if required).\n3. Refresh your wallet balance after payment confirmation.\n\nIf you were debited and your wallet has not updated after **15 minutes**, click **Connect with Customer Care** below with your transaction reference and amount.";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(transaction\s+pin|pin\s+policy|set\s+(?:my\s+)?pin|weak\s+pin|change\s+(?:my\s+)?pin|mfa|2fa|two[- ]factor|session|password)\b/i', $message)) {
            return "**Account, Transaction PIN & Security:**\n- Your **Transaction PIN** protects wallet purchases and sensitive requests — avoid predictable combinations like `1111` or `1234`.\n- Never share your PIN, password, or OTP with anyone. HAMBAK staff will never ask for them.\n- Manage your PIN, password, and security settings under **Settings → Security & PIN**.\n- If your session expires after inactivity, simply sign back in to continue safely.";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(kyc|verify\s+(?:my\s+)?account|bvn\s+mismatch|details\s+mismatch|no\s+record\s+found|identity\s+check)\b/i', $message)) {
            return "**KYC Verification Guidance:**\n- Open **Identity & KYC** in your dashboard to complete verification and unlock higher limits.\n- Enter your legal name, date of birth, and BVN/NIN **exactly** as registered on your official ID.\n- Upload clear, well-lit, uncropped images where required.\n- If your submission stays pending or is declined, click **Connect with Customer Care** below with your submission reference.";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(referral|reward|bonus|earn|commission|withdraw|payout)\b/i', $message)) {
            return "**Referrals & Rewards Centre:**\n1. Open **Referrals & Rewards** in your dashboard to copy your unique referral link.\n2. Share it with friends, agents, or businesses.\n3. Track eligible rewards and completed referrals directly on your page.\n4. Submit eligible withdrawal requests right from the Rewards section (subject to verification checks).";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(store|hardware|pos|thermal|printer\s+buy|equipment|reports?\s+page|coming\s+soon)\b/i', $message)) {
            return "**HAMBAK Store & Reports:**\n- **Hardware Store** and expanded **Reports & Audits** tools are being prepared for rollout inside your dashboard. When available, they will appear active in your sidebar menu.\n- For urgent printing or document service orders right now, use **Printing & Document Services** inside your portal.";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(developer\s+portal|api\s+docs?|openapi|webhook|integrate)\b/i', $message)) {
            return "**HAMBAK Developer Portal:**\n- Approved business partners can explore the **Developer Portal & API Docs** inside the dashboard to view available endpoints, integration requirements, and webhook documentation.\n- Live API access and billing are activated only after formal onboarding and approval by HAMBAK management.";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(privacy|terms|refund\s+policy|policy|legal|data\s+protection|student\s+verify|verify\s+certificate)\b/i', $message)) {
            return "**Policies & Public Verification:**\n- Read our **Terms**, **Privacy Policy**, **Refund Policy**, and **How It Works** pages from the footer navigation.\n- To verify an official HAMBAK Digital Training Academy Student ID or certificate, open **Verify Student** and enter the Student ID or Certificate number (only public enrollment and standing info is shown).";
        }
        if (preg_match('/(?<![\p{L}\p{N}])(contact|email|phone|whatsapp|hours|help\s*desk|where\s+are\s+you|support)\b/i', $message)) {
            return "**Contact HAMBAK Customer Care:**\n- **Support Desk:** Click **Connect with Customer Care** right here or visit **Help & Support Desk** inside your dashboard.\n- **Email:** support@hambaktech.com.ng\n- **Phone:** 09127469686\n- **WhatsApp:** 09155104724";
        }
        if (preg_match('/^\s*(hi|hello|hey|good\s+(?:morning|afternoon|evening)|salama?\s+alaikum|bawo|sannu|ndewo)\b/i', $message)) {
            return "Hello! Welcome to **HAMBAK Support**. How can we help you today? You can ask about any service, live prices, wallet funding, NIN & BVN, airtime/data/bills, NECO/NCEE, printing, Academy courses, KYC, or your account.";
        }
        return null;
    }

    /**
     * Final safety pass ensuring zero internal/AI/system terms ever reach customer chat copy.
     */
    private static function stripInternalTerms(string $text): string
    {
        $patterns = [
            '/\b(?:AI\s+Assistant|AI\s+Chatbot|Support\s+Assistant|Automated\s+Assistant|Powered\s+by\s+AI|AI\s+is\s+thinking|AI\s+Employee|Model\s+Provider|LLM|Token\s+Usage|AI\s+Gateway|Internal\s+reasoning)\b/i' => 'HAMBAK Support',
            '/\b(?:2sureverify|twosureverify|veripine|thegreendome|greendome|ulamadata|vtpass|runware|termii|hacos|hocos)\b/i' => 'our service network',
        ];
        return (string)preg_replace(array_keys($patterns), array_values($patterns), $text);
    }

    private static function lookupOwnTickets(Database $db, string $userId): string
    {
        try {
            $rows = $db->fetchAll(
                'SELECT id, subject, status, updated_at FROM support_tickets WHERE user_id = :uid ORDER BY updated_at DESC LIMIT 3',
                ['uid' => $userId]
            );
            if (empty($rows)) {
                return "You do not have any open support tickets yet. If you need help, click **Connect with Customer Care** below to open one.";
            }
            $lines = ["Here are your most recent support tickets:"];
            foreach ($rows as $r) {
                $status = strtoupper(str_replace('_', ' ', (string)($r['status'] ?? 'open')));
                $lines[] = "- **{$r['id']}** — {$r['subject']} (`{$status}`)";
            }
            $lines[] = "\nOpen **Help & Support Desk** in your dashboard to read or reply to any ticket.";
            return implode("\n", $lines);
        } catch (Throwable) {
            return "We could not retrieve your ticket list right now. Please open **Help & Support Desk** in your dashboard directly.";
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
            $lines[] = "\nIf any transaction looks stuck or incorrect, click **Connect with Customer Care** below and quote its reference.";
            return implode("\n", $lines);
        } catch (Throwable) {
            return "We could not check your recent transactions right now. Please check **Transactions** in your dashboard or connect with Customer Care.";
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
        return ['Services & Prices', 'NIN & BVN Services', 'Airtime, Data & Bills', 'Wallet Funding & DVA', 'Academy & Courses', 'Connect with Customer Care'];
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
                'HAMBAKTECH Customer Care',
                $subject,
                $html,
                null,
                MailService::SUPPORT_OPTIONS + ['audit_action' => 'SUPPORT_CHAT_ESCALATION_EMAIL']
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
