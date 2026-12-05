<?php
/**
 * @file NecoNotificationService.php
 * NECO NCEE Registration Project — Phase 6: Lifecycle Notification Helper
 *
 * Strictly reuses HAMBAK's existing `CustomerNotificationDispatcher`
 * (in-app `notifications`, `customer_messages`, and `MailService` SMTP email).
 * Does NOT create a second notification system or invent SMS/WhatsApp providers.
 *
 * Supported events (all deduplicated via stable `event_key` & fault-isolated):
 *   1. application_received     — neco_app_received:{record_id}
 *   2. payment_confirmed        — neco_pay_confirmed:{payment_reference} (wallet ledger verified!)
 *   3. processing_started       — neco_processing:{batch_id}
 *   4. clarification_required   — neco_query:{candidate_id}:{note_hash}
 *   5. application_completed    — neco_batch_done:{batch_id} / neco_cand_done:{candidate_id} (release-gated!)
 *   6. result_available         — neco_photocard:{candidate_id}:v{version} (release-gated!)
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use Throwable;

class NecoNotificationService
{
    private static function safeDispatch(Database $db, array $payload): array
    {
        try {
            return CustomerNotificationDispatcher::dispatch($db, $payload);
        } catch (Throwable $e) {
            error_log('[NecoNotificationService] Non-blocking dispatch failure: ' . $e->getMessage());
            return [
                'dispatched' => false,
                'blocked_reason' => 'dispatch_exception',
                'event' => (string)($payload['event'] ?? 'unknown'),
                'event_key' => (string)($payload['event_key'] ?? ''),
                'channels' => [
                    'notifications' => 'error',
                    'customer_messages' => 'error',
                    'email' => 'error',
                ],
                'email_error' => $e->getMessage(),
            ];
        }
    }

    private static function trackingLink(string $ref, string $scope = 'tracking'): string
    {
        $r = rawurlencode(trim($ref));
        return "#neco-ncee?tab={$scope}&ref={$r}";
    }

    /**
     * 1. Application received (individual candidate application or school batch created/submitted).
     */
    public static function notifyApplicationReceived(
        Database $db,
        string $userId,
        string $recordId,
        string $reference,
        string $candidateOrSchoolName,
        bool $isBulk = false,
        int $candidateCount = 1
    ): array {
        $label = $isBulk ? 'NECO NCEE School Batch' : 'NECO NCEE Application';
        $message = $isBulk
            ? "Your school bulk batch {$reference} ({$candidateOrSchoolName}, {$candidateCount} candidate(s)) has been received and saved. Complete wallet payment when ready to submit for HAMBAK manual processing."
            : "Your NECO NCEE registration application {$reference} for {$candidateOrSchoolName} has been received. Complete wallet payment to send it to our processing desk.";

        return self::safeDispatch($db, [
            'user_id' => $userId,
            'event' => 'application_received',
            'event_key' => 'neco_app_received:' . $recordId,
            'domain' => 'neco_ncee',
            'record_id' => $recordId,
            'reference' => $reference,
            'title' => "{$label} Received — {$reference}",
            'message' => $message,
            'notif_type' => 'info',
            'category' => 'neco_ncee',
            'service_name' => 'NECO NCEE Registration',
            'status_label' => 'Received',
            'action_label' => 'Track Registration',
            'action_link' => self::trackingLink($reference),
            'send_in_app' => true,
            'send_message' => true,
            'send_email' => false,
        ]);
    }

    /**
     * 2. Payment confirmed — strictly verifies confirmed debit in wallet ledger (`transactions` + `neco_batch_payments`).
     */
    public static function notifyPaymentConfirmed(
        Database $db,
        string $userId,
        string $paymentReference,
        string $orderReference,
        float $amount,
        int $candidateCount,
        bool $isBulk = false
    ): array {
        $cleanPayRef = trim($paymentReference);
        if ($cleanPayRef === '') {
            return [
                'dispatched' => false,
                'blocked_reason' => 'missing_payment_reference',
                'event' => 'payment_confirmed',
                'event_key' => '',
                'channels' => ['notifications' => 'skipped', 'customer_messages' => 'skipped', 'email' => 'skipped'],
                'email_error' => null,
            ];
        }

        // Hard ledger confirmation guard: never announce payment unless confirmed in neco_batch_payments & transactions
        try {
            $payRow = $db->fetchOne(
                'SELECT id, user_id, batch_id, transaction_id, total_amount, status
                 FROM neco_batch_payments
                 WHERE payment_reference = :pref AND user_id = :uid
                 LIMIT 1',
                ['pref' => $cleanPayRef, 'uid' => $userId]
            );
            if (!$payRow || (string)($payRow['status'] ?? '') !== 'successful') {
                return [
                    'dispatched' => false,
                    'blocked_reason' => 'payment_not_confirmed_in_ledger',
                    'event' => 'payment_confirmed',
                    'event_key' => 'neco_pay_confirmed:' . $cleanPayRef,
                    'channels' => ['notifications' => 'skipped', 'customer_messages' => 'skipped', 'email' => 'skipped'],
                    'email_error' => null,
                ];
            }

            $txId = trim((string)($payRow['transaction_id'] ?? ''));
            $txRow = $txId !== ''
                ? $db->fetchOne(
                    'SELECT id, status, type FROM transactions WHERE id = :id AND user_id = :uid LIMIT 1',
                    ['id' => $txId, 'uid' => $userId]
                )
                : $db->fetchOne(
                    'SELECT id, status, type FROM transactions WHERE reference = :ref AND user_id = :uid LIMIT 1',
                    ['ref' => $cleanPayRef, 'uid' => $userId]
                );

            if (!$txRow || !in_array(strtolower((string)$txRow['status']), ['successful', 'completed'], true) || strtolower((string)$txRow['type']) !== 'debit') {
                return [
                    'dispatched' => false,
                    'blocked_reason' => 'wallet_transaction_not_confirmed',
                    'event' => 'payment_confirmed',
                    'event_key' => 'neco_pay_confirmed:' . $cleanPayRef,
                    'channels' => ['notifications' => 'skipped', 'customer_messages' => 'skipped', 'email' => 'skipped'],
                    'email_error' => null,
                ];
            }
        } catch (Throwable $e) {
            error_log('[NecoNotificationService::notifyPaymentConfirmed] Ledger check error: ' . $e->getMessage());
            return [
                'dispatched' => false,
                'blocked_reason' => 'ledger_verification_error',
                'event' => 'payment_confirmed',
                'event_key' => 'neco_pay_confirmed:' . $cleanPayRef,
                'channels' => ['notifications' => 'skipped', 'customer_messages' => 'skipped', 'email' => 'skipped'],
                'email_error' => null,
            ];
        }

        $fmtAmt = '₦' . number_format($amount, 2);
        $noun = $isBulk ? "school batch {$orderReference} ({$candidateCount} candidate(s))" : "application {$orderReference}";

        return self::safeDispatch($db, [
            'user_id' => $userId,
            'event' => 'payment_confirmed',
            'event_key' => 'neco_pay_confirmed:' . $cleanPayRef,
            'domain' => 'neco_ncee',
            'record_id' => (string)($payRow['batch_id'] ?? $payRow['id']),
            'reference' => $orderReference,
            'title' => "Payment Confirmed ({$fmtAmt}) — {$orderReference}",
            'message' => "We confirmed your wallet payment of {$fmtAmt} (Ref: {$cleanPayRef}) for NECO NCEE {$noun}. Your registration has been queued for HAMBAK manual processing.",
            'notif_type' => 'success',
            'category' => 'neco_ncee',
            'service_name' => 'NECO NCEE Registration',
            'status_label' => 'Paid & Queued',
            'action_label' => 'View Tracking',
            'action_link' => self::trackingLink($orderReference),
            'email_meta_rows' => [
                'Order Reference' => $orderReference,
                'Payment Reference' => $cleanPayRef,
                'Candidates' => (string)$candidateCount,
                'Amount Paid' => $fmtAmt,
                'Status' => 'Queued for Processing',
            ],
            'send_in_app' => true,
            'send_message' => true,
            'send_email' => true,
        ]);
    }

    /**
     * 3. Processing started (when staff logs portal quota or begins active processing on NECO portal).
     */
    public static function notifyProcessingStarted(
        Database $db,
        string $userId,
        string $batchId,
        string $batchReference,
        bool $isBulk = false,
        int $candidateCount = 1
    ): array {
        $label = $isBulk ? "school batch {$batchReference} ({$candidateCount} candidate(s))" : "application {$batchReference}";
        return self::safeDispatch($db, [
            'user_id' => $userId,
            'event' => 'processing_started',
            'event_key' => 'neco_processing:' . $batchId,
            'domain' => 'neco_ncee',
            'record_id' => $batchId,
            'reference' => $batchReference,
            'title' => "Processing Started — {$batchReference}",
            'message' => "HAMBAK has started processing your NECO NCEE {$label} on the official examination portal. We will notify you as soon as official photo cards are verified and released.",
            'notif_type' => 'info',
            'category' => 'neco_ncee',
            'service_name' => 'NECO NCEE Registration',
            'status_label' => 'Processing',
            'action_label' => 'Track Progress',
            'action_link' => self::trackingLink($batchReference),
            'send_in_app' => true,
            'send_message' => true,
            'send_email' => false,
        ]);
    }

    /**
     * 4. Additional information / clarification required.
     */
    public static function notifyAdditionalInfoRequired(
        Database $db,
        string $userId,
        string $candidateId,
        string $applicationReference,
        string $candidateName,
        string $clarificationNote,
        ?string $batchReference = null
    ): array {
        $cleanNote = trim($clarificationNote);
        $noteHash = substr(hash('sha256', strtolower($cleanNote)), 0, 12);
        $refLabel = $batchReference && $batchReference !== $applicationReference
            ? "{$applicationReference} (Batch {$batchReference})"
            : $applicationReference;

        return self::safeDispatch($db, [
            'user_id' => $userId,
            'event' => 'clarification_required',
            'event_key' => "neco_query:{$candidateId}:{$noteHash}",
            'domain' => 'neco_ncee',
            'record_id' => $candidateId,
            'reference' => $applicationReference,
            'title' => "Action Required — {$applicationReference}",
            'message' => "Additional information is required for NECO NCEE candidate {$candidateName} ({$refLabel}): {$cleanNote}",
            'notif_type' => 'warning',
            'category' => 'neco_ncee',
            'service_name' => 'NECO NCEE Registration',
            'status_label' => 'Action Required',
            'action_label' => 'Review Application',
            'action_link' => self::trackingLink($batchReference ?: $applicationReference),
            'email_meta_rows' => [
                'Candidate' => $candidateName,
                'Reference' => $refLabel,
                'Requested Info' => substr($cleanNote, 0, 300),
            ],
            'send_in_app' => true,
            'send_message' => true,
            'send_email' => true,
        ]);
    }

    /**
     * 5. Registration completed (strictly release-gated by CustomerNotificationDispatcher).
     *    For school batches, call ONLY when ALL active paid candidates in the batch are completed & released.
     */
    public static function notifyRegistrationCompleted(
        Database $db,
        string $userId,
        string $batchId,
        string $reference,
        bool $isBulk,
        int $completedCount,
        ?string $candidateName = null
    ): array {
        $message = $isBulk
            ? "All {$completedCount} paid candidate(s) in your NECO NCEE school batch {$reference} are now completed and verified. You can download individual photo cards, the batch ZIP archive, and your official completion report from your dashboard."
            : "Your NECO NCEE registration {$reference}" . ($candidateName ? " for {$candidateName}" : '') . " is now completed and verified. You can securely download the official registration photo card from your dashboard.";

        return self::safeDispatch($db, [
            'user_id' => $userId,
            'event' => 'application_completed',
            'event_key' => 'neco_batch_done:' . $batchId,
            'domain' => 'neco_ncee',
            'record_id' => $batchId,
            'reference' => $reference,
            'title' => "NECO Registration Completed — {$reference}",
            'message' => $message,
            'notif_type' => 'success',
            'category' => 'neco_ncee',
            'service_name' => 'NECO NCEE Registration',
            'status_label' => 'Completed',
            'action_label' => 'Download Photo Card' . ($isBulk ? 's' : ''),
            'action_link' => self::trackingLink($reference),
            'email_meta_rows' => [
                'Reference' => $reference,
                'Completed Candidates' => (string)$completedCount,
                'Status' => 'Completed & Released',
            ],
            'require_released_document' => true,
            'send_in_app' => true,
            'send_message' => true,
            'send_email' => true,
        ]);
    }

    /**
     * 6. Photocard available for a specific candidate (strictly release-gated).
     */
    public static function notifyPhotocardAvailable(
        Database $db,
        string $userId,
        string $candidateId,
        string $applicationReference,
        string $candidateName,
        string $documentId,
        int $documentVersion = 1,
        ?string $necoExamNumber = null,
        ?string $batchReference = null,
        bool $sendEmail = true
    ): array {
        $examPart = $necoExamNumber ? " (Exam No: {$necoExamNumber})" : '';
        return self::safeDispatch($db, [
            'user_id' => $userId,
            'event' => 'result_available',
            'event_key' => "neco_photocard:{$candidateId}:v{$documentVersion}",
            'domain' => 'neco_ncee',
            'record_id' => $candidateId,
            'reference' => $applicationReference,
            'document_id' => $documentId,
            'document_version' => $documentVersion,
            'title' => "Photo Card Ready — {$applicationReference}",
            'message' => "The official NECO NCEE photo card for {$candidateName}{$examPart} ({$applicationReference}) has been verified and released for secure download in your dashboard.",
            'notif_type' => 'success',
            'category' => 'neco_ncee',
            'service_name' => 'NECO NCEE Registration',
            'status_label' => 'Photo Card Released',
            'action_label' => 'Download Photo Card',
            'action_link' => self::trackingLink($batchReference ?: $applicationReference),
            'email_meta_rows' => [
                'Candidate' => $candidateName,
                'Application Ref' => $applicationReference,
                'NECO Exam Number' => $necoExamNumber ?: 'Assigned on Slip',
                'Document Version' => 'v' . $documentVersion,
            ],
            'require_released_document' => true,
            'send_in_app' => true,
            'send_message' => true,
            'send_email' => $sendEmail,
        ]);
    }
}
