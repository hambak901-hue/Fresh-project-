<?php
/**
 * @file NecoPaymentService.php
 * Atomic Wallet Checkout, Selected-Candidate Bulk Payment Splitting,
 * Exam Centre Capacity Locking (FOR UPDATE), Idempotent Receipts,
 * and Safe Unclaimed Self-Cancellation / Refund Service for NECO NCEE (Phase 4).
 *
 * Security & Financial Invariants:
 *  1. Zero hardcoded selling prices — resolved strictly from neco_exam_sessions
 *     and service_catalogue on the server; client-supplied totals are ignored.
 *  2. Strictly internal_manual / hambak_manual routing preserved.
 *  3. Lexicographical FOR UPDATE locking on neco_exam_centres and neco_candidates
 *     to prevent deadlocks, over-capacity centre allocations, and double-payments.
 *  4. Per-(user_id, idempotency_key) replay protection + operation_fingerprint
 *     validation so an idempotency key cannot be reused for a different scope.
 *  5. Confidential cost fields (portal_cost, internal_cost, portal_cost_total,
 *     internal_cost_total, total_portal_cost, total_internal_cost, admin_notes)
 *     are persisted immutably at payment time and NEVER leaked to customers.
 *  6. Customer self-cancellation is allowed ONLY while status = 'pending',
 *     payment_status = 'paid', claimed_by IS NULL, and assigned_to IS NULL,
 *     and credits the wallet exclusively via WalletService::attemptConfirmedRefund().
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use HambakTech\Core\Security;
use RuntimeException;
use Throwable;

class NecoPaymentService
{
    private const MAX_PASSPORT_BYTES = 1024000;
    private const ZONE_COLUMNS = [
        'NC' => 'choice_nc_college_id',
        'NE' => 'choice_ne_college_id',
        'NW' => 'choice_nw_college_id',
        'SE' => 'choice_se_college_id',
        'SS' => 'choice_ss_college_id',
        'SW' => 'choice_sw_college_id',
    ];

    private Database $db;
    private WalletService $walletService;

    public function __construct(?Database $db = null, ?WalletService $walletService = null)
    {
        $this->db = $db ?? Database::getInstance();
        $this->walletService = $walletService ?? new WalletService($this->db);
    }

    /**
     * Throws a structured business-rule exception so callers can roll back DB transactions cleanly
     * before returning an HTTP error response.
     */
    private function fail(string $message, int $httpStatus, string $code, ?array $data = null): never
    {
        $payload = json_encode([
            'message' => $message,
            'status' => $httpStatus,
            'code' => $code,
            'data' => $data,
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        throw new RuntimeException('NECO_PAY_ERR::' . $payload, $httpStatus);
    }

    /**
     * Decodes a structured exception thrown by fail(), or returns null for unexpected errors.
     */
    public static function decodeFailure(Throwable $e): ?array
    {
        $msg = $e->getMessage();
        if (!str_starts_with($msg, 'NECO_PAY_ERR::')) {
            return null;
        }
        $decoded = json_decode(substr($msg, strlen('NECO_PAY_ERR::')), true);
        return is_array($decoded) ? $decoded : null;
    }

    /**
     * Strips confidential internal/provider cost keys from routing_snapshot for customer responses.
     */
    public static function sanitizeRoutingSnapshot(?array $snapshot, bool $includeInternal = false): ?array
    {
        if ($snapshot === null || $includeInternal) {
            return $snapshot;
        }
        foreach ([
            'internal_cost',
            'provider_cost',
            'cost_price',
            'portal_cost',
            'unit_cost',
            'margin',
            'profit',
            'admin_notes',
        ] as $secretKey) {
            unset($snapshot[$secretKey]);
        }
        return $snapshot;
    }

    /**
     * Resolves server-side pricing & confidential internal costs from neco_exam_sessions + service_catalogue.
     *
     * @return array{unit_price:float, portal_cost:float, internal_cost:float, currency:string, service_key:string}
     */
    public function resolvePricing(string $registrationType, array $route, array $session): array
    {
        $isBulk = $registrationType === 'school_bulk';
        $preferredKey = $isBulk ? 'neco_ncee_bulk' : 'neco_ncee_individual';

        $unitPrice = 0.0;
        if ($isBulk && isset($session['bulk_selling_price_per_candidate']) && $session['bulk_selling_price_per_candidate'] !== null && (float)$session['bulk_selling_price_per_candidate'] > 0) {
            $unitPrice = (float)$session['bulk_selling_price_per_candidate'];
        } elseif (!$isBulk && isset($session['individual_selling_price']) && $session['individual_selling_price'] !== null && (float)$session['individual_selling_price'] > 0) {
            $unitPrice = (float)$session['individual_selling_price'];
        }

        if ($unitPrice <= 0.0) {
            $catSpecific = $this->db->fetchOne(
                'SELECT selling_price, internal_cost FROM service_catalogue WHERE service_key = :sk LIMIT 1',
                ['sk' => $preferredKey]
            );
            if ($catSpecific && (float)($catSpecific['selling_price'] ?? 0) > 0) {
                $unitPrice = (float)$catSpecific['selling_price'];
            }
        }

        if ($unitPrice <= 0.0) {
            $catMain = $this->db->fetchOne(
                'SELECT selling_price, internal_cost FROM service_catalogue WHERE service_key = :sk LIMIT 1',
                ['sk' => 'NECO_NCEE_REGISTRATION']
            );
            if ($catMain && (float)($catMain['selling_price'] ?? 0) > 0) {
                $unitPrice = (float)$catMain['selling_price'];
            }
        }

        if ($unitPrice <= 0.0) {
            $unitPrice = (float)($route['selling_price'] ?? 0.0);
        }

        $unitPrice = round($unitPrice, 2);
        if ($unitPrice <= 0.0) {
            $this->fail(
                'NECO NCEE registration fee has not been configured for this session. Please contact support.',
                422,
                'NECO_PRICE_NOT_CONFIGURED'
            );
        }

        // Confidential portal cost & internal fulfilment cost (NEVER returned to customers)
        $portalCost = isset($session['official_neco_fee']) && $session['official_neco_fee'] !== null
            ? round(max(0.0, (float)$session['official_neco_fee']), 2)
            : 0.00;

        $internalCost = 0.0;
        if (isset($session['internal_fulfilment_cost_per_candidate']) && (float)$session['internal_fulfilment_cost_per_candidate'] > 0) {
            $internalCost = (float)$session['internal_fulfilment_cost_per_candidate'];
        } elseif (isset($route['internal_cost']) && (float)$route['internal_cost'] > 0) {
            $internalCost = (float)$route['internal_cost'];
        }
        $internalCost = round(max(0.0, $internalCost), 2);

        return [
            'unit_price' => $unitPrice,
            'portal_cost' => $portalCost,
            'internal_cost' => $internalCost,
            'currency' => 'NGN',
            'service_key' => $preferredKey,
        ];
    }

    /**
     * Bulk-prefetches NECO passport records in chunked IN(...) queries to eliminate N+1 reads on 500-candidate batches.
     *
     * @return array<string, array>
     */
    private function prefetchPassportDocs(Database $db, array $candidates): array
    {
        $refs = [];
        foreach ($candidates as $c) {
            $ref = trim((string)($c['passport_document_ref'] ?? ''));
            if ($ref !== '') {
                $refs[$ref] = true;
            }
        }
        if (empty($refs)) {
            return [];
        }
        $byId = [];
        foreach (array_chunk(array_keys($refs), 200) as $chunk) {
            $placeholders = implode(', ', array_fill(0, count($chunk), '?'));
            $rows = $db->fetchAll(
                "SELECT * FROM uploaded_documents WHERE document_type = 'neco_passport' AND id IN ({$placeholders})",
                $chunk
            );
            foreach ($rows as $row) {
                $byId[(string)$row['id']] = $row;
            }
        }
        return $byId;
    }

    /**
     * Verifies a candidate row is complete, valid, has 6 unique geopolitical Unity Colleges,
     * an attached valid private-storage passport photograph (<= 1MB), and an exam centre selected.
     *
     * @param array<string, array>|null $prefetchedPassportDocs Optional map indexed by document ID
     * @return string[] List of human-readable eligibility blockers (empty if ready for payment).
     */
    public function checkCandidateEligibility(
        array $candidate,
        string $userId,
        bool $verifyFileOnDisk = true,
        ?array $prefetchedPassportDocs = null
    ): array {
        $issues = [];

        if (trim((string)($candidate['surname'] ?? '')) === '') {
            $issues[] = 'Surname is required.';
        }
        if (trim((string)($candidate['first_name'] ?? '')) === '') {
            $issues[] = 'First name is required.';
        }
        if (!in_array(strtoupper(trim((string)($candidate['gender'] ?? ''))), ['M', 'F'], true)) {
            $issues[] = 'Valid gender (M/F) is required.';
        }
        if (trim((string)($candidate['date_of_birth'] ?? '')) === '' || (string)$candidate['date_of_birth'] === '0000-00-00') {
            $issues[] = 'Date of birth is required.';
        }
        if (trim((string)($candidate['state_of_origin'] ?? '')) === '') {
            $issues[] = 'State of origin is required.';
        }
        if (trim((string)($candidate['lga_of_origin'] ?? '')) === '') {
            $issues[] = 'LGA of origin is required.';
        }
        if ((string)($candidate['validation_status'] ?? '') === 'invalid') {
            $issues[] = 'Candidate failed validation and must be corrected before payment.';
        }

        // Verify all 6 geopolitical zones selected and distinct
        $selectedColleges = [];
        foreach (self::ZONE_COLUMNS as $zone => $col) {
            $cid = trim((string)($candidate[$col] ?? ''));
            if ($cid === '') {
                $issues[] = "Missing Unity College choice for {$zone} zone.";
            } else {
                $selectedColleges[] = $cid;
            }
        }
        if (count($selectedColleges) === 6 && count(array_unique($selectedColleges)) !== 6) {
            $issues[] = 'All 6 Unity College choices must be distinct.';
        }

        // Exam centre selected
        $centreId = trim((string)($candidate['exam_centre_id'] ?? ''));
        if ($centreId === '') {
            $issues[] = 'An examination centre must be selected.';
        }

        // Passport photograph integrity
        $passportRef = trim((string)($candidate['passport_document_ref'] ?? ''));
        if ($passportRef === '') {
            $issues[] = 'Passport photograph is required before payment.';
        } else {
            if ($prefetchedPassportDocs !== null) {
                $doc = $prefetchedPassportDocs[$passportRef] ?? null;
            } else {
                $doc = $this->db->fetchOne(
                    'SELECT *
                     FROM uploaded_documents
                     WHERE id = :id AND document_type = "neco_passport"
                     LIMIT 1',
                    ['id' => $passportRef]
                );
            }
            if (!$doc) {
                $issues[] = 'Linked passport photograph record was not found. Please re-upload.';
            } elseif ((string)$doc['user_id'] !== $userId) {
                $issues[] = 'Linked passport photograph does not belong to this account.';
            } elseif (isset($doc['file_size']) && (int)$doc['file_size'] > self::MAX_PASSPORT_BYTES) {
                $issues[] = 'Passport photograph exceeds the 1 MB maximum size limit.';
            } elseif ($verifyFileOnDisk && ResultDocumentService::resolveStoredFilePath($doc) === null) {
                $issues[] = 'Passport photograph failed storage integrity verification. Please re-upload.';
            }
        }

        return $issues;
    }

    /**
     * Checks session status allows new payments.
     */
    private function assertSessionOpenForPayment(array $session): void
    {
        $status = strtolower(trim((string)($session['status'] ?? '')));
        if (!in_array($status, ['open', 'late_open'], true)) {
            $this->fail(
                'The examination session for this application is currently closed for payment.',
                422,
                'SESSION_CLOSED'
            );
        }
    }

    /**
     * Builds a sanitized customer-safe payment receipt array (ZERO internal costs).
     */
    public function buildCustomerReceipt(array $paymentRow, bool $idempotentReplay = false, ?float $walletBalanceAfter = null): array
    {
        $items = $this->db->fetchAll(
            'SELECT
                pi.id,
                pi.candidate_id,
                pi.batch_id,
                pi.unit_price,
                pi.refund_status,
                pi.refund_reference,
                pi.refunded_at,
                c.application_reference,
                c.serial_no,
                c.surname,
                c.first_name,
                c.middle_name,
                c.application_status,
                c.payment_status,
                c.exam_centre_id,
                ec.centre_code,
                ec.centre_name,
                ec.state AS exam_state
             FROM neco_batch_payment_items pi
             LEFT JOIN neco_candidates c ON c.id = pi.candidate_id
             LEFT JOIN neco_exam_centres ec ON ec.id = c.exam_centre_id
             WHERE pi.payment_id = :pid
             ORDER BY c.`row_number` ASC, c.surname ASC, c.first_name ASC',
            ['pid' => (string)$paymentRow['id']]
        );

        $formattedItems = [];
        foreach ($items as $it) {
            $fullName = trim(implode(' ', array_filter([
                (string)($it['surname'] ?? ''),
                (string)($it['first_name'] ?? ''),
                (string)($it['middle_name'] ?? ''),
            ])));
            $formattedItems[] = [
                'id' => (string)$it['id'],
                'candidate_id' => (string)$it['candidate_id'],
                'batch_id' => $it['batch_id'] ? (string)$it['batch_id'] : null,
                'application_reference' => (string)($it['application_reference'] ?? ''),
                'serial_no' => $it['serial_no'] !== null ? (string)$it['serial_no'] : null,
                'candidate_name' => $fullName,
                'unit_price' => round((float)($it['unit_price'] ?? 0), 2),
                'application_status' => (string)($it['application_status'] ?? 'pending'),
                'payment_status' => (string)($it['payment_status'] ?? 'paid'),
                'refund_status' => (string)($it['refund_status'] ?? 'none'),
                'refund_reference' => $it['refund_reference'] ? (string)$it['refund_reference'] : null,
                'refunded_at' => $it['refunded_at'] ?: null,
                'exam_centre_code' => $it['centre_code'] ? (string)$it['centre_code'] : null,
                'exam_centre_name' => $it['centre_name'] ? (string)$it['centre_name'] : null,
                'exam_state' => $it['exam_state'] ? (string)$it['exam_state'] : null,
            ];
        }

        $batchRef = null;
        $batchTitle = null;
        $batchStatus = null;
        if (!empty($paymentRow['batch_id'])) {
            $bRow = $this->db->fetchOne(
                'SELECT batch_reference, batch_title, status, claimed_by, assigned_to FROM neco_registration_batches WHERE id = :bid LIMIT 1',
                ['bid' => (string)$paymentRow['batch_id']]
            );
            if ($bRow) {
                $batchRef = (string)$bRow['batch_reference'];
                $batchTitle = $bRow['batch_title'] !== null ? (string)$bRow['batch_title'] : null;
                $batchStatus = (string)$bRow['status'];
            }
        }

        $receipt = [
            'id' => (string)$paymentRow['id'],
            'payment_reference' => (string)$paymentRow['payment_reference'],
            'registration_type' => (string)($paymentRow['registration_type'] ?? 'school_bulk'),
            'batch_id' => $paymentRow['batch_id'] ? (string)$paymentRow['batch_id'] : null,
            'batch_reference' => $batchRef,
            'batch_title' => $batchTitle,
            'batch_status' => $batchStatus,
            'source_batch_id' => !empty($paymentRow['source_batch_id']) ? (string)$paymentRow['source_batch_id'] : null,
            'transaction_id' => $paymentRow['transaction_id'] ? (string)$paymentRow['transaction_id'] : null,
            'candidate_count' => (int)($paymentRow['candidate_count'] ?? count($formattedItems)),
            'unit_price' => count($formattedItems) > 0
                ? $formattedItems[0]['unit_price']
                : ((int)($paymentRow['candidate_count'] ?? 0) > 0 ? round((float)$paymentRow['total_amount'] / (int)$paymentRow['candidate_count'], 2) : 0.0),
            'total_amount' => round((float)($paymentRow['total_amount'] ?? 0), 2),
            'refunded_amount' => round((float)($paymentRow['refunded_amount'] ?? 0), 2),
            'currency' => 'NGN',
            'status' => (string)($paymentRow['status'] ?? 'successful'),
            'fulfilment_mode' => 'internal_manual',
            'paid_at' => $paymentRow['paid_at'] ?: null,
            'refunded_at' => $paymentRow['refunded_at'] ?: null,
            'created_at' => $paymentRow['created_at'] ?: null,
            'items' => $formattedItems,
        ];

        if ($idempotentReplay) {
            $receipt['idempotent_replay'] = true;
        }
        if ($walletBalanceAfter !== null) {
            $receipt['wallet_balance_after'] = round($walletBalanceAfter, 2);
        }

        return $receipt;
    }

    /**
     * Generates a checkout quote for an individual NECO NCEE candidate (read-only, zero DB writes).
     */
    public function quoteIndividual(array $candidate, array $session, array $route, string $userId): array
    {
        $this->assertSessionOpenForPayment($session);
        $pricing = $this->resolvePricing('individual', $route, $session);
        $issues = $this->checkCandidateEligibility($candidate, $userId, true);

        $alreadyPaid = (string)($candidate['payment_status'] ?? 'unpaid') === 'paid';
        $centreInfo = null;
        $centreOk = true;
        $centreId = trim((string)($candidate['exam_centre_id'] ?? ''));
        if ($centreId !== '') {
            $cRow = $this->db->fetchOne(
                'SELECT id, centre_code, centre_name, state, lga, max_capacity, hambak_committed_count, portal_status, is_active
                 FROM neco_exam_centres WHERE id = :cid LIMIT 1',
                ['cid' => $centreId]
            );
            if (!$cRow || (int)$cRow['is_active'] !== 1) {
                $centreOk = false;
                $issues[] = 'Selected examination centre is inactive or unavailable.';
            } else {
                $maxCap = $cRow['max_capacity'] !== null ? (int)$cRow['max_capacity'] : null;
                $committed = (int)$cRow['hambak_committed_count'];
                $remaining = $maxCap !== null ? max(0, $maxCap - $committed) : null;
                $pStatus = (string)$cRow['portal_status'];
                if (in_array($pStatus, ['full_locked', 'inactive'], true)) {
                    $centreOk = false;
                    $issues[] = "Examination centre {$cRow['centre_name']} is currently full or locked.";
                } elseif ($maxCap !== null && ($committed + 1) > $maxCap) {
                    $centreOk = false;
                    $issues[] = "Examination centre {$cRow['centre_name']} has no remaining slots.";
                }
                $centreInfo = [
                    'id' => (string)$cRow['id'],
                    'centre_code' => (string)$cRow['centre_code'],
                    'centre_name' => (string)$cRow['centre_name'],
                    'state' => (string)$cRow['state'],
                    'lga' => (string)$cRow['lga'],
                    'portal_status' => $pStatus,
                    'max_capacity' => $maxCap,
                    'committed_count' => $committed,
                    'remaining_slots' => $remaining,
                    'needed_slots' => 1,
                    'available' => $centreOk,
                ];
            }
        }

        $wallet = $this->walletService->getSummary($userId);
        $balance = round((float)($wallet['balance'] ?? 0), 2);
        $walletActive = (string)($wallet['status'] ?? 'active') === 'active';
        $total = $pricing['unit_price'];
        $shortfall = max(0.0, round($total - $balance, 2));

        return [
            'registration_type' => 'individual',
            'candidate_id' => (string)$candidate['id'],
            'application_reference' => (string)$candidate['application_reference'],
            'session_id' => (string)$session['id'],
            'session_title' => (string)($session['title'] ?? ''),
            'payment_status' => (string)($candidate['payment_status'] ?? 'unpaid'),
            'application_status' => (string)($candidate['application_status'] ?? 'draft'),
            'candidate_count' => 1,
            'unit_price' => $pricing['unit_price'],
            'total_amount' => $total,
            'currency' => 'NGN',
            'wallet_balance' => $balance,
            'wallet_status' => (string)($wallet['status'] ?? 'active'),
            'has_sufficient_balance' => $walletActive && $balance >= $total,
            'shortfall' => $shortfall,
            'centre' => $centreInfo,
            'eligible' => !$alreadyPaid && empty($issues) && $centreOk,
            'can_pay' => !$alreadyPaid && empty($issues) && $centreOk && $walletActive && $balance >= $total,
            'issues' => array_values(array_unique($issues)),
            'fulfilment_mode' => 'internal_manual',
        ];
    }

    /**
     * Executes atomic wallet checkout for an individual NECO NCEE candidate.
     */
    public function payIndividual(
        array $candidate,
        array $session,
        array $route,
        array $routingMeta,
        string $userId,
        string $idempotencyKey,
        ?string $slaDueAt
    ): array {
        $this->assertSessionOpenForPayment($session);
        $pricing = $this->resolvePricing('individual', $route, $session);
        $candidateId = (string)$candidate['id'];
        $fingerprint = hash('sha256', 'individual|' . $userId . '|' . $candidateId . '|' . number_format($pricing['unit_price'], 2, '.', ''));

        $result = $this->db->withTransaction(function (Database $db) use (
            $candidateId, $session, $pricing, $routingMeta, $userId, $idempotencyKey, $fingerprint, $slaDueAt
        ) {
            // 1. Idempotency replay check (locked FOR UPDATE)
            $existingPay = $db->fetchOne(
                'SELECT * FROM neco_batch_payments WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1 FOR UPDATE',
                ['uid' => $userId, 'ikey' => $idempotencyKey]
            );
            if ($existingPay && in_array((string)$existingPay['status'], ['successful', 'partially_refunded', 'refunded'], true)) {
                $storedFp = (string)($existingPay['operation_fingerprint'] ?? '');
                if ($storedFp !== '' && $storedFp !== $fingerprint) {
                    $this->fail(
                        'Idempotency key was already used for a different NECO payment operation. Please retry with a new request.',
                        409,
                        'IDEMPOTENCY_KEY_CONFLICT'
                    );
                }
                $w = $db->fetchOne('SELECT balance FROM wallets WHERE user_id = :uid LIMIT 1', ['uid' => $userId]);
                return [
                    'payment' => $existingPay,
                    'replay' => true,
                    'balance_after' => $w ? (float)$w['balance'] : null,
                    'candidate_id' => $candidateId,
                    'batch_id' => $existingPay['batch_id'] ? (string)$existingPay['batch_id'] : null,
                ];
            }

            // 2. Lock candidate row FOR UPDATE
            $lockedCand = $db->fetchOne(
                'SELECT * FROM neco_candidates WHERE id = :id LIMIT 1 FOR UPDATE',
                ['id' => $candidateId]
            );
            if (!$lockedCand || (string)$lockedCand['user_id'] !== $userId) {
                $this->fail('NECO application not found.', 404, 'NOT_FOUND');
            }
            if ((string)$lockedCand['registration_type'] !== 'individual') {
                $this->fail('Use batch checkout to pay for school bulk candidates.', 422, 'INVALID_REGISTRATION_TYPE');
            }
            if ((string)$lockedCand['payment_status'] === 'paid') {
                $this->fail(
                    'This application has already been paid for.',
                    409,
                    'ALREADY_PAID',
                    ['payment_reference' => $lockedCand['payment_reference']]
                );
            }
            if (!in_array((string)$lockedCand['application_status'], ['draft', 'pending'], true)) {
                $this->fail(
                    'This application cannot be paid in its current status (' . $lockedCand['application_status'] . ').',
                    409,
                    'INVALID_STATUS'
                );
            }

            // 3. Eligibility check (biodata, 6 distinct zones, private passport <= 1MB, centre set)
            $issues = $this->checkCandidateEligibility($lockedCand, $userId, true);
            if (!empty($issues)) {
                $this->fail(
                    'Application is not ready for payment: ' . $issues[0],
                    422,
                    'CANDIDATE_NOT_READY',
                    ['issues' => $issues]
                );
            }

            // 4. Lock exam centre FOR UPDATE & reserve 1 slot
            $centreId = (string)$lockedCand['exam_centre_id'];
            $centre = $db->fetchOne(
                'SELECT * FROM neco_exam_centres WHERE id = :cid LIMIT 1 FOR UPDATE',
                ['cid' => $centreId]
            );
            if (!$centre || (int)$centre['is_active'] !== 1) {
                $this->fail('Selected examination centre is inactive or unavailable.', 422, 'CENTRE_UNAVAILABLE');
            }
            $portalStatus = (string)$centre['portal_status'];
            $maxCap = $centre['max_capacity'] !== null ? (int)$centre['max_capacity'] : null;
            $committed = (int)$centre['hambak_committed_count'];
            if (in_array($portalStatus, ['full_locked', 'inactive'], true)) {
                $this->fail(
                    "Examination centre {$centre['centre_name']} is full or locked. Please choose another centre.",
                    409,
                    'CENTRE_CAPACITY_EXCEEDED',
                    ['centre_id' => $centreId, 'centre_name' => $centre['centre_name']]
                );
            }
            if ($maxCap !== null && ($committed + 1) > $maxCap) {
                $this->fail(
                    "Examination centre {$centre['centre_name']} has reached its maximum capacity ({$maxCap} slots).",
                    409,
                    'CENTRE_CAPACITY_EXCEEDED',
                    [
                        'centre_id' => $centreId,
                        'centre_name' => $centre['centre_name'],
                        'max_capacity' => $maxCap,
                        'committed_count' => $committed,
                        'needed_slots' => 1,
                    ]
                );
            }

            // 5. Lock wallet & verify active + sufficient balance
            $wallet = $db->lockWalletForUpdate($userId);
            if (!$wallet) {
                $this->fail('Wallet not found for this account.', 422, 'WALLET_NOT_FOUND');
            }
            if ((string)$wallet['status'] !== 'active') {
                $this->fail("Your wallet is currently {$wallet['status']} and cannot be debited.", 403, 'WALLET_INACTIVE');
            }
            $balance = round((float)$wallet['balance'], 2);
            $unitPrice = $pricing['unit_price'];
            if ($balance < $unitPrice) {
                $shortfall = round($unitPrice - $balance, 2);
                $this->fail(
                    sprintf('Insufficient wallet balance. Available: ₦%s, Required: ₦%s (Shortfall: ₦%s).', number_format($balance, 2), number_format($unitPrice, 2), number_format($shortfall, 2)),
                    402,
                    'INSUFFICIENT_BALANCE',
                    [
                        'current_balance' => $balance,
                        'required_total' => $unitPrice,
                        'shortfall' => $shortfall,
                        'currency' => 'NGN',
                    ]
                );
            }

            // 6. Execute atomic wallet debit
            $paymentRef = 'NECO-IND-' . date('Ymd') . '-' . strtoupper(bin2hex(random_bytes(4)));
            $walletIdempKey = 'neco_pay_' . substr(hash('sha256', $userId . '|' . $idempotencyKey), 0, 48);
            $candFullName = trim($lockedCand['surname'] . ' ' . $lockedCand['first_name']);
            $debitResult = $this->walletService->debit(
                $userId,
                $unitPrice,
                'neco_ncee_registration',
                $paymentRef,
                "NECO NCEE Individual Registration — {$candFullName} ({$lockedCand['application_reference']})",
                'internal',
                [
                    'domain' => 'neco_ncee',
                    'registration_type' => 'individual',
                    'candidate_id' => $candidateId,
                    'application_reference' => (string)$lockedCand['application_reference'],
                    'session_id' => (string)$session['id'],
                    'exam_centre_id' => $centreId,
                    'fulfilment_mode' => 'internal_manual',
                    'provider_id' => 'hambak_manual',
                ],
                $walletIdempKey
            );

            // 7. Increment centre committed count & update threshold status
            $newCommitted = $committed + 1;
            $newCentreStatus = $this->computeNextCentreStatus($portalStatus, $newCommitted, $maxCap);
            $db->execute(
                'UPDATE neco_exam_centres SET hambak_committed_count = :cnt, portal_status = :ps WHERE id = :cid',
                ['cnt' => $newCommitted, 'ps' => $newCentreStatus, 'cid' => $centreId]
            );

            // 8. Ensure linked individual batch container for unified Phase 5 manual fulfilment queue
            $nowStr = date('Y-m-d H:i:s');
            $routingJson = json_encode($routingMeta, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $containerBatchId = trim((string)($lockedCand['batch_id'] ?? ''));
            if ($containerBatchId === '') {
                $containerBatchId = Security::generateUuid();
                $containerBatchRef = 'NECO-INDB-' . date('Ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
                $db->execute(
                    'INSERT INTO neco_registration_batches
                        (id, batch_reference, user_id, school_profile_id, session_id, service_key, registration_type,
                         batch_title, candidate_count, paid_candidate_count, completed_candidate_count, failed_or_cancelled_count,
                         total_amount, total_portal_cost, total_internal_cost, total_refunded,
                         fulfilment_mode, provider_id, routing_snapshot, sla_due_at, payment_reference, status, submitted_at)
                     VALUES
                        (:id, :bref, :uid, NULL, :sid, "neco_ncee_individual", "individual",
                         :title, 1, 1, 0, 0,
                         :tot_amt, :tot_portal, :tot_int, 0.00,
                         "internal_manual", "hambak_manual", :rsnap, :sla, :pref, "pending", :sub_at)',
                    [
                        'id' => $containerBatchId,
                        'bref' => $containerBatchRef,
                        'uid' => $userId,
                        'sid' => (string)$session['id'],
                        'title' => "Individual: {$candFullName}",
                        'tot_amt' => $unitPrice,
                        'tot_portal' => $pricing['portal_cost'],
                        'tot_int' => $pricing['internal_cost'],
                        'rsnap' => $routingJson,
                        'sla' => $slaDueAt,
                        'pref' => $paymentRef,
                        'sub_at' => $nowStr,
                    ]
                );
            } else {
                $db->execute(
                    'UPDATE neco_registration_batches
                     SET candidate_count = 1, paid_candidate_count = 1,
                         total_amount = :tot_amt, total_portal_cost = :tot_portal, total_internal_cost = :tot_int,
                         payment_reference = :pref, status = "pending", submitted_at = COALESCE(submitted_at, :sub_at),
                         sla_due_at = COALESCE(sla_due_at, :sla), routing_snapshot = :rsnap
                     WHERE id = :bid AND user_id = :uid',
                    [
                        'tot_amt' => $unitPrice,
                        'tot_portal' => $pricing['portal_cost'],
                        'tot_int' => $pricing['internal_cost'],
                        'pref' => $paymentRef,
                        'sub_at' => $nowStr,
                        'sla' => $slaDueAt,
                        'rsnap' => $routingJson,
                        'bid' => $containerBatchId,
                        'uid' => $userId,
                    ]
                );
            }

            // 9. Update candidate row to paid + pending
            $prevStatus = (string)$lockedCand['application_status'];
            $db->execute(
                'UPDATE neco_candidates
                 SET batch_id = :bid,
                     payment_status = "paid",
                     paid_at = :paid_at,
                     payment_reference = :pref,
                     unit_price = :uprice,
                     portal_cost = :pcost,
                     internal_cost = :icost,
                     validation_status = "valid",
                     application_status = "pending",
                     submitted_at = COALESCE(submitted_at, :sub_at),
                     fulfilment_mode = "internal_manual",
                     provider_id = "hambak_manual",
                     routing_snapshot = :rsnap
                 WHERE id = :cid AND user_id = :uid',
                [
                    'bid' => $containerBatchId,
                    'paid_at' => $nowStr,
                    'pref' => $paymentRef,
                    'uprice' => $unitPrice,
                    'pcost' => $pricing['portal_cost'],
                    'icost' => $pricing['internal_cost'],
                    'sub_at' => $nowStr,
                    'rsnap' => $routingJson,
                    'cid' => $candidateId,
                    'uid' => $userId,
                ]
            );

            // 10. Insert neco_batch_payments & neco_batch_payment_items
            $paymentId = Security::generateUuid();
            $db->execute(
                'INSERT INTO neco_batch_payments
                    (id, batch_id, source_batch_id, user_id, registration_type, payment_reference,
                     idempotency_key, operation_fingerprint, candidate_count, total_amount, refunded_amount,
                     portal_cost_total, internal_cost_total, transaction_id, status, metadata, paid_at)
                 VALUES
                    (:id, :bid, NULL, :uid, "individual", :pref,
                     :ikey, :fp, 1, :tot_amt, 0.00,
                     :pcost, :icost, :txid, "successful", :meta, :paid_at)',
                [
                    'id' => $paymentId,
                    'bid' => $containerBatchId,
                    'uid' => $userId,
                    'pref' => $paymentRef,
                    'ikey' => $idempotencyKey,
                    'fp' => $fingerprint,
                    'tot_amt' => $unitPrice,
                    'pcost' => $pricing['portal_cost'],
                    'icost' => $pricing['internal_cost'],
                    'txid' => (string)$debitResult['transaction_id'],
                    'meta' => json_encode(['candidate_ids' => [$candidateId], 'session_id' => (string)$session['id']], JSON_UNESCAPED_SLASHES),
                    'paid_at' => $nowStr,
                ]
            );

            $db->execute(
                'INSERT INTO neco_batch_payment_items
                    (id, payment_id, batch_id, candidate_id, unit_price, portal_cost, internal_cost, refund_status)
                 VALUES
                    (:id, :pid, :bid, :cid, :uprice, :pcost, :icost, "none")',
                [
                    'id' => Security::generateUuid(),
                    'pid' => $paymentId,
                    'bid' => $containerBatchId,
                    'cid' => $candidateId,
                    'uprice' => $unitPrice,
                    'pcost' => $pricing['portal_cost'],
                    'icost' => $pricing['internal_cost'],
                ]
            );

            // 11. Append status history
            $db->execute(
                'INSERT INTO neco_status_history
                    (id, batch_id, candidate_id, application_reference, previous_status, new_status, actor_type, actor_id, remarks, metadata, is_customer_visible)
                 VALUES
                    (:id, :bid, :cid, :aref, :prev, "pending", "customer", :uid, :remarks, :meta, 1)',
                [
                    'id' => Security::generateUuid(),
                    'bid' => $containerBatchId,
                    'cid' => $candidateId,
                    'aref' => (string)$lockedCand['application_reference'],
                    'prev' => $prevStatus,
                    'uid' => $userId,
                    'remarks' => "Wallet payment confirmed ({$paymentRef}) for ₦" . number_format($unitPrice, 2) . ". Queued for HAMBAK manual processing.",
                    'meta' => json_encode(['payment_reference' => $paymentRef, 'amount' => $unitPrice, 'centre_id' => $centreId], JSON_UNESCAPED_SLASHES),
                ]
            );

            $paymentRow = $db->fetchOne('SELECT * FROM neco_batch_payments WHERE id = :id LIMIT 1', ['id' => $paymentId]);
            return [
                'payment' => $paymentRow,
                'replay' => false,
                'balance_after' => (float)$debitResult['balance_after'],
                'candidate_id' => $candidateId,
                'batch_id' => $containerBatchId,
            ];
        });

        return [
            'receipt' => $this->buildCustomerReceipt($result['payment'], $result['replay'], $result['balance_after']),
            'idempotent_replay' => $result['replay'],
            'wallet_balance_after' => $result['balance_after'],
            'candidate_id' => $result['candidate_id'],
            'batch_id' => $result['batch_id'],
        ];
    }

    /**
     * Generates a checkout quote for a school bulk batch (selected candidate IDs or all eligible unpaid candidates).
     */
    public function quoteBatch(array $batch, array $session, array $route, string $userId, ?array $requestedCandidateIds = null): array
    {
        $this->assertSessionOpenForPayment($session);
        if ((string)($batch['registration_type'] ?? 'school_bulk') !== 'school_bulk') {
            $this->fail('Batch checkout quote is only available for school bulk batches.', 422, 'INVALID_BATCH_TYPE');
        }

        $pricing = $this->resolvePricing('school_bulk', $route, $session);
        $batchId = (string)$batch['id'];

        $allCandidates = $this->db->fetchAll(
            'SELECT * FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid ORDER BY `row_number` ASC, created_at ASC',
            ['bid' => $batchId, 'uid' => $userId]
        );
        $prefetchedPassports = $this->prefetchPassportDocs($this->db, $allCandidates);
        $byId = [];
        foreach ($allCandidates as $c) {
            $byId[(string)$c['id']] = $c;
        }

        $explicitSelection = is_array($requestedCandidateIds) && count($requestedCandidateIds) > 0;
        $targetIds = [];
        $missingIds = [];

        if ($explicitSelection) {
            foreach ($requestedCandidateIds as $rawId) {
                $cid = trim((string)$rawId);
                if ($cid === '') {
                    continue;
                }
                if (!isset($byId[$cid])) {
                    $missingIds[] = $cid;
                } else {
                    $targetIds[$cid] = true;
                }
            }
            $targetIds = array_keys($targetIds);
        } else {
            foreach ($allCandidates as $c) {
                if ((string)($c['payment_status'] ?? 'unpaid') === 'unpaid' && in_array((string)$c['application_status'], ['draft', 'pending'], true)) {
                    $targetIds[] = (string)$c['id'];
                }
            }
        }

        $eligibleIds = [];
        $ineligible = [];
        $alreadyPaidIds = [];
        $centreDemand = [];

        foreach ($targetIds as $cid) {
            $c = $byId[$cid];
            if ((string)($c['payment_status'] ?? 'unpaid') === 'paid') {
                $alreadyPaidIds[] = $cid;
                $ineligible[] = [
                    'candidate_id' => $cid,
                    'application_reference' => (string)$c['application_reference'],
                    'candidate_name' => trim($c['surname'] . ' ' . $c['first_name']),
                    'issues' => ['Candidate is already paid.'],
                ];
                continue;
            }
            $issues = $this->checkCandidateEligibility($c, $userId, true, $prefetchedPassports);
            if (!empty($issues)) {
                $ineligible[] = [
                    'candidate_id' => $cid,
                    'application_reference' => (string)$c['application_reference'],
                    'candidate_name' => trim($c['surname'] . ' ' . $c['first_name']),
                    'issues' => $issues,
                ];
                continue;
            }
            $eligibleIds[] = $cid;
            $ecId = (string)$c['exam_centre_id'];
            $centreDemand[$ecId] = ($centreDemand[$ecId] ?? 0) + 1;
        }

        $centresBreakdown = [];
        $allCentresOk = true;
        ksort($centreDemand);
        foreach ($centreDemand as $ecId => $needed) {
            $ec = $this->db->fetchOne(
                'SELECT id, centre_code, centre_name, state, lga, max_capacity, hambak_committed_count, portal_status, is_active
                 FROM neco_exam_centres WHERE id = :cid LIMIT 1',
                ['cid' => $ecId]
            );
            if (!$ec || (int)$ec['is_active'] !== 1) {
                $allCentresOk = false;
                $centresBreakdown[] = [
                    'id' => $ecId,
                    'centre_code' => null,
                    'centre_name' => 'Unavailable Centre',
                    'needed_slots' => $needed,
                    'remaining_slots' => 0,
                    'available' => false,
                    'reason' => 'Centre is inactive or not found.',
                ];
                continue;
            }
            $maxCap = $ec['max_capacity'] !== null ? (int)$ec['max_capacity'] : null;
            $committed = (int)$ec['hambak_committed_count'];
            $remaining = $maxCap !== null ? max(0, $maxCap - $committed) : null;
            $pStatus = (string)$ec['portal_status'];
            $ok = !in_array($pStatus, ['full_locked', 'inactive'], true) && ($maxCap === null || ($committed + $needed) <= $maxCap);
            if (!$ok) {
                $allCentresOk = false;
            }
            $centresBreakdown[] = [
                'id' => (string)$ec['id'],
                'centre_code' => (string)$ec['centre_code'],
                'centre_name' => (string)$ec['centre_name'],
                'state' => (string)$ec['state'],
                'lga' => (string)$ec['lga'],
                'portal_status' => $pStatus,
                'max_capacity' => $maxCap,
                'committed_count' => $committed,
                'remaining_slots' => $remaining,
                'needed_slots' => $needed,
                'available' => $ok,
                'reason' => $ok ? null : ($maxCap !== null ? "Requires {$needed} slot(s), only {$remaining} remaining." : 'Centre is full or locked.'),
            ];
        }

        $payableCount = count($eligibleIds);
        $totalAmount = round($payableCount * $pricing['unit_price'], 2);
        $wallet = $this->walletService->getSummary($userId);
        $balance = round((float)($wallet['balance'] ?? 0), 2);
        $walletActive = (string)($wallet['status'] ?? 'active') === 'active';
        $shortfall = max(0.0, round($totalAmount - $balance, 2));
        $willSplit = $payableCount > 0 && $payableCount < count($allCandidates);

        $selectionClean = !$explicitSelection || (empty($missingIds) && empty($ineligible) && empty($alreadyPaidIds));

        return [
            'registration_type' => 'school_bulk',
            'batch_id' => $batchId,
            'batch_reference' => (string)$batch['batch_reference'],
            'batch_title' => $batch['batch_title'],
            'total_in_batch' => count($allCandidates),
            'selected_count' => count($targetIds),
            'eligible_count' => $payableCount,
            'eligible_candidate_ids' => $eligibleIds,
            'ineligible_count' => count($ineligible),
            'ineligible_candidates' => $ineligible,
            'missing_candidate_ids' => array_values(array_unique($missingIds)),
            'already_paid_candidate_ids' => $alreadyPaidIds,
            'will_split_batch' => $willSplit,
            'unit_price' => $pricing['unit_price'],
            'total_amount' => $totalAmount,
            'currency' => 'NGN',
            'wallet_balance' => $balance,
            'wallet_status' => (string)($wallet['status'] ?? 'active'),
            'has_sufficient_balance' => $walletActive && $balance >= $totalAmount,
            'shortfall' => $shortfall,
            'centres' => $centresBreakdown,
            'all_centres_available' => $allCentresOk,
            'can_pay' => $payableCount > 0 && $selectionClean && $allCentresOk && $walletActive && $balance >= $totalAmount,
            'fulfilment_mode' => 'internal_manual',
        ];
    }

    /**
     * Executes atomic wallet checkout for selected (or all eligible) candidates in a school bulk batch.
     * Partial selections split into a NEW committed `pending` batch while leaving unselected drafts untouched.
     */
    public function payBatch(
        array $batch,
        array $session,
        array $route,
        array $routingMeta,
        string $userId,
        string $idempotencyKey,
        ?array $requestedCandidateIds,
        ?string $slaDueAt
    ): array {
        $this->assertSessionOpenForPayment($session);
        if ((string)($batch['registration_type'] ?? 'school_bulk') !== 'school_bulk') {
            $this->fail('Only school bulk batches can be checked out here.', 422, 'INVALID_BATCH_TYPE');
        }

        $pricing = $this->resolvePricing('school_bulk', $route, $session);
        $sourceBatchId = (string)$batch['id'];

        $explicitIds = [];
        $hasExplicit = is_array($requestedCandidateIds) && count($requestedCandidateIds) > 0;
        if ($hasExplicit) {
            foreach ($requestedCandidateIds as $rawId) {
                $clean = trim((string)$rawId);
                if ($clean !== '') {
                    $explicitIds[$clean] = true;
                }
            }
            $explicitIds = array_keys($explicitIds);
            sort($explicitIds, SORT_STRING);
            if (empty($explicitIds)) {
                $this->fail('At least one candidate must be selected for payment.', 422, 'NO_CANDIDATES_SELECTED');
            }
        }

        $result = $this->db->withTransaction(function (Database $db) use (
            $sourceBatchId, $session, $pricing, $routingMeta, $userId, $idempotencyKey, $hasExplicit, $explicitIds, $slaDueAt
        ) {
            // 1. Check idempotency replay FIRST (locked FOR UPDATE)
            $existingPay = $db->fetchOne(
                'SELECT * FROM neco_batch_payments WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1 FOR UPDATE',
                ['uid' => $userId, 'ikey' => $idempotencyKey]
            );
            if ($existingPay && in_array((string)$existingPay['status'], ['successful', 'partially_refunded', 'refunded'], true)) {
                if ($hasExplicit) {
                    $expectedFp = hash('sha256', 'school_bulk|' . $userId . '|' . $sourceBatchId . '|' . implode(',', $explicitIds) . '|' . number_format($pricing['unit_price'], 2, '.', ''));
                    $storedFp = (string)($existingPay['operation_fingerprint'] ?? '');
                    if ($storedFp !== '' && $storedFp !== $expectedFp) {
                        $this->fail(
                            'Idempotency key was already used for a different candidate selection or batch.',
                            409,
                            'IDEMPOTENCY_KEY_CONFLICT'
                        );
                    }
                } elseif ((string)($existingPay['source_batch_id'] ?? $existingPay['batch_id'] ?? '') !== $sourceBatchId) {
                    $this->fail(
                        'Idempotency key was already used for a different NECO batch.',
                        409,
                        'IDEMPOTENCY_KEY_CONFLICT'
                    );
                }

                $w = $db->fetchOne('SELECT balance FROM wallets WHERE user_id = :uid LIMIT 1', ['uid' => $userId]);
                return [
                    'payment' => $existingPay,
                    'replay' => true,
                    'balance_after' => $w ? (float)$w['balance'] : null,
                    'committed_batch_id' => (string)$existingPay['batch_id'],
                    'source_batch_id' => $existingPay['source_batch_id'] ? (string)$existingPay['source_batch_id'] : $sourceBatchId,
                    'was_split' => !empty($existingPay['source_batch_id']) && (string)$existingPay['source_batch_id'] !== (string)$existingPay['batch_id'],
                ];
            }

            // 2. Lock source batch FOR UPDATE
            $lockedBatch = $db->fetchOne(
                'SELECT * FROM neco_registration_batches WHERE id = :bid LIMIT 1 FOR UPDATE',
                ['bid' => $sourceBatchId]
            );
            if (!$lockedBatch || (string)$lockedBatch['user_id'] !== $userId) {
                $this->fail('NECO school batch not found.', 404, 'NOT_FOUND');
            }
            if (in_array((string)$lockedBatch['status'], ['cancelled', 'refunded', 'completed', 'rejected'], true)) {
                $this->fail(
                    'This batch cannot accept payments in its current status (' . $lockedBatch['status'] . ').',
                    409,
                    'INVALID_BATCH_STATUS'
                );
            }

            // 3. Lock ALL candidates in source batch ordered by id ASC (prevents deadlocks & concurrent double-pay)
            $batchCandidates = $db->fetchAll(
                'SELECT * FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid ORDER BY id ASC FOR UPDATE',
                ['bid' => $sourceBatchId, 'uid' => $userId]
            );
            $prefetchedPassports = $this->prefetchPassportDocs($db, $batchCandidates);
            $byId = [];
            foreach ($batchCandidates as $row) {
                $byId[(string)$row['id']] = $row;
            }

            $selectedRows = [];
            if ($hasExplicit) {
                $missing = [];
                foreach ($explicitIds as $cid) {
                    if (!isset($byId[$cid])) {
                        // Also check if candidate was already moved out & paid by a concurrent request
                        $other = $db->fetchOne(
                            'SELECT id, user_id, payment_status, payment_reference FROM neco_candidates WHERE id = :cid LIMIT 1 FOR UPDATE',
                            ['cid' => $cid]
                        );
                        if ($other && (string)$other['user_id'] === $userId && (string)$other['payment_status'] === 'paid') {
                            $this->fail(
                                'One or more selected candidates have already been paid for.',
                                409,
                                'CANDIDATE_ALREADY_PAID',
                                ['candidate_id' => $cid, 'payment_reference' => $other['payment_reference']]
                            );
                        }
                        $missing[] = $cid;
                    } else {
                        $selectedRows[] = $byId[$cid];
                    }
                }
                if (!empty($missing)) {
                    $this->fail(
                        'One or more selected candidates do not belong to this batch.',
                        422,
                        'CANDIDATES_NOT_IN_BATCH',
                        ['missing_candidate_ids' => $missing]
                    );
                }
            } else {
                foreach ($batchCandidates as $row) {
                    if ((string)$row['payment_status'] === 'unpaid' && in_array((string)$row['application_status'], ['draft', 'pending'], true)) {
                        $issues = $this->checkCandidateEligibility($row, $userId, true, $prefetchedPassports);
                        if (empty($issues)) {
                            $selectedRows[] = $row;
                        }
                    }
                }
                if (empty($selectedRows)) {
                    $this->fail(
                        'No eligible unpaid candidates with valid biodata and passport photographs were found in this batch.',
                        422,
                        'NO_ELIGIBLE_CANDIDATES'
                    );
                }
            }

            // 4. Verify none already paid & all eligible
            $selectedIds = [];
            $ineligible = [];
            $centreDemand = [];
            foreach ($selectedRows as $c) {
                $cid = (string)$c['id'];
                if ((string)$c['payment_status'] === 'paid') {
                    $this->fail(
                        'One or more selected candidates have already been paid for.',
                        409,
                        'CANDIDATE_ALREADY_PAID',
                        ['candidate_id' => $cid, 'application_reference' => (string)$c['application_reference']]
                    );
                }
                if (!in_array((string)$c['application_status'], ['draft', 'pending'], true)) {
                    $this->fail(
                        "Candidate {$c['application_reference']} cannot be paid in status {$c['application_status']}.",
                        409,
                        'INVALID_CANDIDATE_STATUS'
                    );
                }
                $issues = $this->checkCandidateEligibility($c, $userId, true, $prefetchedPassports);
                if (!empty($issues)) {
                    $ineligible[] = [
                        'candidate_id' => $cid,
                        'application_reference' => (string)$c['application_reference'],
                        'candidate_name' => trim($c['surname'] . ' ' . $c['first_name']),
                        'issues' => $issues,
                    ];
                    continue;
                }
                $selectedIds[] = $cid;
                $ecId = (string)$c['exam_centre_id'];
                $centreDemand[$ecId] = ($centreDemand[$ecId] ?? 0) + 1;
            }

            if (!empty($ineligible)) {
                $first = $ineligible[0];
                $this->fail(
                    count($ineligible) . " selected candidate(s) are not ready for payment (e.g. {$first['candidate_name']}: {$first['issues'][0]}).",
                    422,
                    'CANDIDATES_NOT_READY',
                    ['ineligible_candidates' => $ineligible]
                );
            }

            sort($selectedIds, SORT_STRING);
            $count = count($selectedIds);
            $unitPrice = $pricing['unit_price'];
            $expectedTotal = round($count * $unitPrice, 2);
            $portalCostTotal = round($count * $pricing['portal_cost'], 2);
            $internalCostTotal = round($count * $pricing['internal_cost'], 2);
            $fingerprint = hash('sha256', 'school_bulk|' . $userId . '|' . $sourceBatchId . '|' . implode(',', $selectedIds) . '|' . number_format($unitPrice, 2, '.', ''));

            // 5. Lock distinct exam centres in strict lexicographical order (deadlock-free)
            ksort($centreDemand, SORT_STRING);
            $lockedCentres = [];
            $overflowCentres = [];
            foreach ($centreDemand as $ecId => $needed) {
                $ec = $db->fetchOne(
                    'SELECT * FROM neco_exam_centres WHERE id = :cid LIMIT 1 FOR UPDATE',
                    ['cid' => $ecId]
                );
                if (!$ec || (int)$ec['is_active'] !== 1) {
                    $overflowCentres[] = ['centre_id' => $ecId, 'needed' => $needed, 'reason' => 'Centre is inactive or unavailable.'];
                    continue;
                }
                $pStatus = (string)$ec['portal_status'];
                $maxCap = $ec['max_capacity'] !== null ? (int)$ec['max_capacity'] : null;
                $committed = (int)$ec['hambak_committed_count'];
                if (in_array($pStatus, ['full_locked', 'inactive'], true)) {
                    $overflowCentres[] = ['centre_id' => $ecId, 'centre_name' => $ec['centre_name'], 'needed' => $needed, 'reason' => 'Centre is full or locked.'];
                    continue;
                }
                if ($maxCap !== null && ($committed + $needed) > $maxCap) {
                    $remaining = max(0, $maxCap - $committed);
                    $overflowCentres[] = [
                        'centre_id' => $ecId,
                        'centre_name' => $ec['centre_name'],
                        'max_capacity' => $maxCap,
                        'committed_count' => $committed,
                        'remaining_slots' => $remaining,
                        'needed_slots' => $needed,
                        'reason' => "Only {$remaining} slot(s) remaining; {$needed} requested.",
                    ];
                    continue;
                }
                $lockedCentres[$ecId] = $ec;
            }
            if (!empty($overflowCentres)) {
                $c0 = $overflowCentres[0];
                $this->fail(
                    'Insufficient examination centre capacity: ' . ($c0['centre_name'] ?? $c0['centre_id']) . ' — ' . $c0['reason'],
                    409,
                    'CENTRE_CAPACITY_EXCEEDED',
                    ['centres' => $overflowCentres]
                );
            }

            // 6. Lock wallet & check active + sufficient balance
            $wallet = $db->lockWalletForUpdate($userId);
            if (!$wallet) {
                $this->fail('Wallet not found for this account.', 422, 'WALLET_NOT_FOUND');
            }
            if ((string)$wallet['status'] !== 'active') {
                $this->fail("Your wallet is currently {$wallet['status']} and cannot be debited.", 403, 'WALLET_INACTIVE');
            }
            $balance = round((float)$wallet['balance'], 2);
            if ($balance < $expectedTotal) {
                $shortfall = round($expectedTotal - $balance, 2);
                $this->fail(
                    sprintf(
                        'Insufficient wallet balance for %d candidate(s). Available: ₦%s, Required: ₦%s (Shortfall: ₦%s).',
                        $count,
                        number_format($balance, 2),
                        number_format($expectedTotal, 2),
                        number_format($shortfall, 2)
                    ),
                    402,
                    'INSUFFICIENT_BALANCE',
                    [
                        'candidate_count' => $count,
                        'unit_price' => $unitPrice,
                        'current_balance' => $balance,
                        'required_total' => $expectedTotal,
                        'shortfall' => $shortfall,
                        'currency' => 'NGN',
                    ]
                );
            }

            // 7. Execute single atomic wallet debit
            $paymentRef = 'NECO-BLK-' . date('Ymd') . '-' . strtoupper(bin2hex(random_bytes(4)));
            $walletIdempKey = 'neco_pay_' . substr(hash('sha256', $userId . '|' . $idempotencyKey), 0, 48);
            $debitResult = $this->walletService->debit(
                $userId,
                $expectedTotal,
                'neco_ncee_registration',
                $paymentRef,
                "NECO NCEE School Bulk Registration — {$count} candidate(s) ({$lockedBatch['batch_reference']})",
                'internal',
                [
                    'domain' => 'neco_ncee',
                    'registration_type' => 'school_bulk',
                    'source_batch_id' => $sourceBatchId,
                    'source_batch_reference' => (string)$lockedBatch['batch_reference'],
                    'candidate_count' => $count,
                    'session_id' => (string)$session['id'],
                    'fulfilment_mode' => 'internal_manual',
                    'provider_id' => 'hambak_manual',
                ],
                $walletIdempKey
            );

            // 8. Increment exam centre committed counts
            foreach ($centreDemand as $ecId => $needed) {
                $ec = $lockedCentres[$ecId];
                $newCommitted = ((int)$ec['hambak_committed_count']) + $needed;
                $maxCap = $ec['max_capacity'] !== null ? (int)$ec['max_capacity'] : null;
                $newStatus = $this->computeNextCentreStatus((string)$ec['portal_status'], $newCommitted, $maxCap);
                $db->execute(
                    'UPDATE neco_exam_centres SET hambak_committed_count = :cnt, portal_status = :ps WHERE id = :cid',
                    ['cnt' => $newCommitted, 'ps' => $newStatus, 'cid' => $ecId]
                );
            }

            // 9. Determine full promotion vs partial split
            $nowStr = date('Y-m-d H:i:s');
            $routingJson = json_encode($routingMeta, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $totalInSource = count($batchCandidates);
            $isPartialSplit = ($count < $totalInSource) || ((string)$lockedBatch['status'] !== 'draft') || !empty($lockedBatch['payment_reference']);

            if ($isPartialSplit) {
                $committedBatchId = Security::generateUuid();
                $committedBatchRef = 'NECO-BAT-' . date('Ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
                $baseTitle = trim((string)($lockedBatch['batch_title'] ?? $lockedBatch['batch_reference']));
                $committedTitle = mb_substr("{$baseTitle} (Paid — {$count})", 0, 190);

                $db->execute(
                    'INSERT INTO neco_registration_batches
                        (id, batch_reference, user_id, school_profile_id, session_id, service_key, registration_type,
                         batch_title, candidate_count, paid_candidate_count, completed_candidate_count, failed_or_cancelled_count,
                         total_amount, total_portal_cost, total_internal_cost, total_refunded,
                         fulfilment_mode, provider_id, routing_snapshot, sla_due_at, payment_reference, status, submitted_at)
                     VALUES
                        (:id, :bref, :uid, :spid, :sid, "neco_ncee_bulk", "school_bulk",
                         :title, :cnt, :cnt_paid, 0, 0,
                         :tot_amt, :tot_portal, :tot_int, 0.00,
                         "internal_manual", "hambak_manual", :rsnap, :sla, :pref, "pending", :sub_at)',
                    [
                        'id' => $committedBatchId,
                        'bref' => $committedBatchRef,
                        'uid' => $userId,
                        'spid' => $lockedBatch['school_profile_id'] ?: null,
                        'sid' => (string)$session['id'],
                        'title' => $committedTitle,
                        'cnt' => $count,
                        'cnt_paid' => $count,
                        'tot_amt' => $expectedTotal,
                        'tot_portal' => $portalCostTotal,
                        'tot_int' => $internalCostTotal,
                        'rsnap' => $routingJson,
                        'sla' => $slaDueAt,
                        'pref' => $paymentRef,
                        'sub_at' => $nowStr,
                    ]
                );
            } else {
                $committedBatchId = $sourceBatchId;
                $db->execute(
                    'UPDATE neco_registration_batches
                     SET candidate_count = :cnt,
                         paid_candidate_count = :cnt_paid,
                         total_amount = :tot_amt,
                         total_portal_cost = :tot_portal,
                         total_internal_cost = :tot_int,
                         payment_reference = :pref,
                         status = "pending",
                         submitted_at = :sub_at,
                         sla_due_at = :sla,
                         fulfilment_mode = "internal_manual",
                         provider_id = "hambak_manual",
                         routing_snapshot = :rsnap
                     WHERE id = :bid AND user_id = :uid',
                    [
                        'cnt' => $count,
                        'cnt_paid' => $count,
                        'tot_amt' => $expectedTotal,
                        'tot_portal' => $portalCostTotal,
                        'tot_int' => $internalCostTotal,
                        'pref' => $paymentRef,
                        'sub_at' => $nowStr,
                        'sla' => $slaDueAt,
                        'rsnap' => $routingJson,
                        'bid' => $committedBatchId,
                        'uid' => $userId,
                    ]
                );
            }

            // 10. Insert neco_batch_payments & update candidates + insert payment items
            $paymentId = Security::generateUuid();
            $db->execute(
                'INSERT INTO neco_batch_payments
                    (id, batch_id, source_batch_id, user_id, registration_type, payment_reference,
                     idempotency_key, operation_fingerprint, candidate_count, total_amount, refunded_amount,
                     portal_cost_total, internal_cost_total, transaction_id, status, metadata, paid_at)
                 VALUES
                    (:id, :bid, :sbid, :uid, "school_bulk", :pref,
                     :ikey, :fp, :cnt, :tot_amt, 0.00,
                     :pcost, :icost, :txid, "successful", :meta, :paid_at)',
                [
                    'id' => $paymentId,
                    'bid' => $committedBatchId,
                    'sbid' => $sourceBatchId,
                    'uid' => $userId,
                    'pref' => $paymentRef,
                    'ikey' => $idempotencyKey,
                    'fp' => $fingerprint,
                    'cnt' => $count,
                    'tot_amt' => $expectedTotal,
                    'pcost' => $portalCostTotal,
                    'icost' => $internalCostTotal,
                    'txid' => (string)$debitResult['transaction_id'],
                    'meta' => json_encode([
                        'candidate_count' => $count,
                        'was_split' => $isPartialSplit,
                        'session_id' => (string)$session['id'],
                    ], JSON_UNESCAPED_SLASHES),
                    'paid_at' => $nowStr,
                ]
            );

            // Chunked bulk candidate promotion + multi-row payment item insert (500 rows in <= 8 SQL round-trips)
            foreach (array_chunk($selectedIds, 200) as $idChunk) {
                $inPh = implode(', ', array_fill(0, count($idChunk), '?'));
                $db->execute(
                    "UPDATE neco_candidates
                     SET batch_id = ?,
                         payment_status = 'paid',
                         paid_at = ?,
                         payment_reference = ?,
                         unit_price = ?,
                         portal_cost = ?,
                         internal_cost = ?,
                         validation_status = 'valid',
                         application_status = 'pending',
                         submitted_at = COALESCE(submitted_at, ?),
                         fulfilment_mode = 'internal_manual',
                         provider_id = 'hambak_manual',
                         routing_snapshot = ?
                     WHERE user_id = ? AND id IN ({$inPh})",
                    array_merge([
                        $committedBatchId,
                        $nowStr,
                        $paymentRef,
                        $unitPrice,
                        $pricing['portal_cost'],
                        $pricing['internal_cost'],
                        $nowStr,
                        $routingJson,
                        $userId,
                    ], $idChunk)
                );
            }

            foreach (array_chunk($selectedIds, 100) as $itemChunk) {
                $rowSql = [];
                $rowParams = [];
                foreach ($itemChunk as $cid) {
                    $rowSql[] = '(?, ?, ?, ?, ?, ?, ?, "none")';
                    $rowParams[] = Security::generateUuid();
                    $rowParams[] = $paymentId;
                    $rowParams[] = $committedBatchId;
                    $rowParams[] = $cid;
                    $rowParams[] = $unitPrice;
                    $rowParams[] = $pricing['portal_cost'];
                    $rowParams[] = $pricing['internal_cost'];
                }
                $db->execute(
                    'INSERT INTO neco_batch_payment_items
                        (id, payment_id, batch_id, candidate_id, unit_price, portal_cost, internal_cost, refund_status)
                     VALUES ' . implode(', ', $rowSql),
                    $rowParams
                );
            }

            // 11. If partial split, recompute remaining source draft batch totals accurately
            if ($isPartialSplit) {
                $remRow = $db->fetchOne(
                    'SELECT
                        COUNT(*) AS cnt,
                        SUM(CASE WHEN payment_status = "paid" THEN 1 ELSE 0 END) AS paid_cnt,
                        COALESCE(SUM(unit_price), 0) AS sum_price
                     FROM neco_candidates WHERE batch_id = :bid',
                    ['bid' => $sourceBatchId]
                );
                $remCnt = (int)($remRow['cnt'] ?? 0);
                $remPaid = (int)($remRow['paid_cnt'] ?? 0);
                $remAmt = round((float)($remRow['sum_price'] ?? 0), 2);
                $db->execute(
                    'UPDATE neco_registration_batches
                     SET candidate_count = :cnt,
                         paid_candidate_count = :paid_cnt,
                         total_amount = :tot_amt,
                         total_portal_cost = :tot_portal,
                         total_internal_cost = :tot_int
                     WHERE id = :bid',
                    [
                        'cnt' => $remCnt,
                        'paid_cnt' => $remPaid,
                        'tot_amt' => $remAmt,
                        'tot_portal' => round($remCnt * $pricing['portal_cost'], 2),
                        'tot_int' => round($remCnt * $pricing['internal_cost'], 2),
                        'bid' => $sourceBatchId,
                    ]
                );
            }

            // 12. Append status history
            $remark = $isPartialSplit
                ? "Partial bulk checkout confirmed ({$paymentRef}): {$count} candidate(s) split into new committed batch for ₦" . number_format($expectedTotal, 2) . "."
                : "Full bulk batch checkout confirmed ({$paymentRef}): {$count} candidate(s) for ₦" . number_format($expectedTotal, 2) . ".";

            $db->execute(
                'INSERT INTO neco_status_history
                    (id, batch_id, candidate_id, application_reference, previous_status, new_status, actor_type, actor_id, remarks, metadata, is_customer_visible)
                 VALUES
                    (:id, :bid, NULL, NULL, "draft", "pending", "customer", :uid, :remarks, :meta, 1)',
                [
                    'id' => Security::generateUuid(),
                    'bid' => $committedBatchId,
                    'uid' => $userId,
                    'remarks' => $remark,
                    'meta' => json_encode([
                        'payment_reference' => $paymentRef,
                        'source_batch_id' => $sourceBatchId,
                        'candidate_count' => $count,
                        'total_amount' => $expectedTotal,
                        'was_split' => $isPartialSplit,
                    ], JSON_UNESCAPED_SLASHES),
                ]
            );

            $paymentRow = $db->fetchOne('SELECT * FROM neco_batch_payments WHERE id = :id LIMIT 1', ['id' => $paymentId]);
            return [
                'payment' => $paymentRow,
                'replay' => false,
                'balance_after' => (float)$debitResult['balance_after'],
                'committed_batch_id' => $committedBatchId,
                'source_batch_id' => $sourceBatchId,
                'was_split' => $isPartialSplit,
            ];
        });

        return [
            'receipt' => $this->buildCustomerReceipt($result['payment'], $result['replay'], $result['balance_after']),
            'idempotent_replay' => $result['replay'],
            'wallet_balance_after' => $result['balance_after'],
            'committed_batch_id' => $result['committed_batch_id'],
            'source_batch_id' => $result['source_batch_id'],
            'was_split' => $result['was_split'],
        ];
    }

    /**
     * Customer self-cancel & atomic refund for a PAID, UNCLAIMED, UNASSIGNED `pending` individual application.
     */
    public function cancelIndividual(string $candidateId, string $userId, string $reason = ''): array
    {
        $cleanReason = trim($reason) !== '' ? mb_substr(trim($reason), 0, 500) : 'Cancelled by customer prior to staff claim.';

        return $this->db->withTransaction(function (Database $db) use ($candidateId, $userId, $cleanReason) {
            $cand = $db->fetchOne(
                'SELECT * FROM neco_candidates WHERE id = :id LIMIT 1 FOR UPDATE',
                ['id' => $candidateId]
            );
            if (!$cand) {
                $this->fail('NECO application not found.', 404, 'NOT_FOUND');
            }
            if ((string)$cand['user_id'] !== $userId) {
                $this->fail('Access denied. You do not own this NECO application.', 403, 'FORBIDDEN');
            }
            if ((string)$cand['registration_type'] !== 'individual') {
                $this->fail('School bulk candidates must be cancelled via batch cancellation.', 422, 'INVALID_REGISTRATION_TYPE');
            }
            if (in_array((string)$cand['payment_status'], ['refunded'], true) || in_array((string)$cand['application_status'], ['cancelled', 'refunded'], true)) {
                $this->fail(
                    'This application has already been cancelled or refunded.',
                    409,
                    'ALREADY_CANCELLED_OR_REFUNDED',
                    ['refund_reference' => $cand['refund_reference']]
                );
            }
            if ((string)$cand['payment_status'] !== 'paid') {
                $this->fail(
                    'Only paid pending applications require cancellation & refund.',
                    422,
                    'NOT_PAID'
                );
            }
            if ((string)$cand['application_status'] !== 'pending') {
                $this->fail(
                    'This application cannot be self-cancelled because processing has already started (' . $cand['application_status'] . ').',
                    409,
                    'CANCELLATION_BLOCKED_IN_PROGRESS'
                );
            }

            // Lock linked container batch if present and verify unclaimed/unassigned
            $batch = null;
            if (!empty($cand['batch_id'])) {
                $batch = $db->fetchOne(
                    'SELECT * FROM neco_registration_batches WHERE id = :bid LIMIT 1 FOR UPDATE',
                    ['bid' => (string)$cand['batch_id']]
                );
                if ($batch) {
                    if (
                        (string)$batch['status'] !== 'pending'
                        || !empty($batch['claimed_by'])
                        || !empty($batch['assigned_to'])
                    ) {
                        $this->fail(
                            'Cancellation blocked: this application has already been claimed or assigned to a processing officer.',
                            409,
                            'CANCELLATION_BLOCKED_CLAIMED'
                        );
                    }
                }
            }

            $paymentRef = trim((string)($cand['payment_reference'] ?? ''));
            $payment = $db->fetchOne(
                'SELECT * FROM neco_batch_payments WHERE payment_reference = :pref AND user_id = :uid LIMIT 1 FOR UPDATE',
                ['pref' => $paymentRef, 'uid' => $userId]
            );
            if (!$payment) {
                $this->fail('Payment record for this application could not be found.', 404, 'PAYMENT_NOT_FOUND');
            }
            if ((string)$payment['status'] === 'refunded') {
                $this->fail('Payment has already been refunded.', 409, 'ALREADY_CANCELLED_OR_REFUNDED');
            }

            $payItem = $db->fetchOne(
                'SELECT * FROM neco_batch_payment_items WHERE payment_id = :pid AND candidate_id = :cid LIMIT 1 FOR UPDATE',
                ['pid' => (string)$payment['id'], 'cid' => $candidateId]
            );
            if ($payItem && (string)$payItem['refund_status'] === 'refunded') {
                $this->fail('This application payment item has already been refunded.', 409, 'ALREADY_CANCELLED_OR_REFUNDED');
            }

            $refundAmount = round((float)($payItem['unit_price'] ?? $cand['unit_price'] ?? $payment['total_amount']), 2);
            $refundRef = 'REFUND_' . $paymentRef;

            $refundResult = $this->walletService->attemptConfirmedRefund(
                $userId,
                $refundAmount,
                'neco_ncee_refund',
                $refundRef,
                "NECO NCEE Cancellation Refund — {$cand['application_reference']} ({$paymentRef})",
                [
                    'domain' => 'neco_ncee',
                    'registration_type' => 'individual',
                    'original_reference' => $paymentRef,
                    'original_transaction_id' => (string)($payment['transaction_id'] ?? ''),
                    'candidate_id' => $candidateId,
                    'application_reference' => (string)$cand['application_reference'],
                    'reason' => $cleanReason,
                ],
                [
                    'original_reference' => $paymentRef,
                    'original_transaction_id' => (string)($payment['transaction_id'] ?? ''),
                    'idempotency_key' => 'neco_ref_' . substr(hash('sha256', $refundRef . '|' . $userId), 0, 48),
                ]
            );

            if (!empty($refundResult['blocked']) || empty($refundResult['confirmed'])) {
                $this->fail(
                    (string)($refundResult['reason'] ?? 'Unable to confirm wallet refund at this time. Please contact support.'),
                    409,
                    'REFUND_BLOCKED'
                );
            }

            $confirmedRef = (string)($refundResult['refund_reference'] ?? $refundRef);
            $nowStr = date('Y-m-d H:i:s');

            // Release exam centre slot (only on fresh refund)
            if (empty($refundResult['already_refunded']) && !empty($cand['exam_centre_id'])) {
                $this->releaseCentreSlots($db, (string)$cand['exam_centre_id'], 1);
            }

            $db->execute(
                'UPDATE neco_candidates
                 SET payment_status = "refunded",
                     application_status = "refunded",
                     refund_reference = :rref,
                     refunded_at = :rat,
                     cancelled_at = :cat,
                     cancelled_by = :cby,
                     cancellation_reason = :reason
                 WHERE id = :cid AND user_id = :uid',
                [
                    'rref' => $confirmedRef,
                    'rat' => $nowStr,
                    'cat' => $nowStr,
                    'cby' => $userId,
                    'reason' => $cleanReason,
                    'cid' => $candidateId,
                    'uid' => $userId,
                ]
            );

            if ($payItem) {
                $db->execute(
                    'UPDATE neco_batch_payment_items
                     SET refund_status = "refunded", refund_reference = :rref, refunded_at = :rat
                     WHERE id = :id',
                    ['rref' => $confirmedRef, 'rat' => $nowStr, 'id' => (string)$payItem['id']]
                );
            }

            $db->execute(
                'UPDATE neco_batch_payments
                 SET status = "refunded", refunded_amount = :ramt, refunded_at = :rat
                 WHERE id = :id',
                ['ramt' => $refundAmount, 'rat' => $nowStr, 'id' => (string)$payment['id']]
            );

            if ($batch) {
                $db->execute(
                    'UPDATE neco_registration_batches
                     SET status = "refunded",
                         total_refunded = :ramt,
                         failed_or_cancelled_count = 1,
                         cancelled_at = :cat,
                         cancelled_by = :cby,
                         cancellation_reason = :reason
                     WHERE id = :bid',
                    [
                        'ramt' => $refundAmount,
                        'cat' => $nowStr,
                        'cby' => $userId,
                        'reason' => $cleanReason,
                        'bid' => (string)$batch['id'],
                    ]
                );
            }

            $db->execute(
                'INSERT INTO neco_status_history
                    (id, batch_id, candidate_id, application_reference, previous_status, new_status, actor_type, actor_id, remarks, metadata, is_customer_visible)
                 VALUES
                    (:id, :bid, :cid, :aref, "pending", "refunded", "customer", :uid, :remarks, :meta, 1)',
                [
                    'id' => Security::generateUuid(),
                    'bid' => $batch ? (string)$batch['id'] : null,
                    'cid' => $candidateId,
                    'aref' => (string)$cand['application_reference'],
                    'uid' => $userId,
                    'remarks' => "Application cancelled by customer prior to claim. Refunded ₦" . number_format($refundAmount, 2) . " ({$confirmedRef}).",
                    'meta' => json_encode(['refund_reference' => $confirmedRef, 'refund_amount' => $refundAmount, 'reason' => $cleanReason], JSON_UNESCAPED_SLASHES),
                ]
            );

            return [
                'candidate_id' => $candidateId,
                'application_reference' => (string)$cand['application_reference'],
                'payment_reference' => $paymentRef,
                'refund_reference' => $confirmedRef,
                'refund_amount' => $refundAmount,
                'wallet_balance_after' => $refundResult['balance_after'] !== null ? round((float)$refundResult['balance_after'], 2) : null,
                'status' => 'refunded',
                'already_refunded' => !empty($refundResult['already_refunded']),
                'cancelled_at' => $nowStr,
            ];
        });
    }

    /**
     * Customer self-cancel & atomic full refund for a PAID, UNCLAIMED, UNASSIGNED `pending` school bulk batch.
     */
    public function cancelBatch(string $batchId, string $userId, string $reason = ''): array
    {
        $cleanReason = trim($reason) !== '' ? mb_substr(trim($reason), 0, 500) : 'Batch cancelled by customer prior to staff claim.';

        return $this->db->withTransaction(function (Database $db) use ($batchId, $userId, $cleanReason) {
            $batch = $db->fetchOne(
                'SELECT * FROM neco_registration_batches WHERE id = :bid LIMIT 1 FOR UPDATE',
                ['bid' => $batchId]
            );
            if (!$batch) {
                $this->fail('NECO batch not found.', 404, 'NOT_FOUND');
            }
            if ((string)$batch['user_id'] !== $userId) {
                $this->fail('Access denied. You do not own this NECO batch.', 403, 'FORBIDDEN');
            }
            if (in_array((string)$batch['status'], ['cancelled', 'refunded'], true)) {
                $this->fail('This batch has already been cancelled or refunded.', 409, 'ALREADY_CANCELLED_OR_REFUNDED');
            }
            if ((string)$batch['status'] !== 'pending' || !empty($batch['claimed_by']) || !empty($batch['assigned_to'])) {
                $this->fail(
                    'Cancellation blocked: this batch has already been claimed, assigned, or moved into processing.',
                    409,
                    'CANCELLATION_BLOCKED_CLAIMED'
                );
            }

            $paymentRef = trim((string)($batch['payment_reference'] ?? ''));
            if ($paymentRef === '') {
                $this->fail('Only paid pending batches can be cancelled for refund. Use delete for unpaid drafts.', 422, 'NOT_PAID');
            }

            $payment = $db->fetchOne(
                'SELECT * FROM neco_batch_payments WHERE payment_reference = :pref AND user_id = :uid LIMIT 1 FOR UPDATE',
                ['pref' => $paymentRef, 'uid' => $userId]
            );
            if (!$payment) {
                $this->fail('Payment record for this batch could not be found.', 404, 'PAYMENT_NOT_FOUND');
            }
            if ((string)$payment['status'] === 'refunded') {
                $this->fail('Batch payment has already been refunded.', 409, 'ALREADY_CANCELLED_OR_REFUNDED');
            }

            $candidates = $db->fetchAll(
                'SELECT * FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid ORDER BY id ASC FOR UPDATE',
                ['bid' => $batchId, 'uid' => $userId]
            );
            $centreReleases = [];
            foreach ($candidates as $c) {
                if ((string)$c['payment_status'] === 'paid' && (string)$c['application_status'] !== 'pending') {
                    $this->fail(
                        "Cancellation blocked: candidate {$c['application_reference']} is already in status {$c['application_status']}.",
                        409,
                        'CANCELLATION_BLOCKED_IN_PROGRESS'
                    );
                }
                if ((string)$c['payment_status'] === 'paid' && !empty($c['exam_centre_id'])) {
                    $ecId = (string)$c['exam_centre_id'];
                    $centreReleases[$ecId] = ($centreReleases[$ecId] ?? 0) + 1;
                }
            }

            $refundAmount = round((float)$payment['total_amount'] - (float)($payment['refunded_amount'] ?? 0), 2);
            if ($refundAmount <= 0.0) {
                $this->fail('No refundable balance remains on this batch payment.', 409, 'ALREADY_CANCELLED_OR_REFUNDED');
            }

            $refundRef = 'REFUND_' . $paymentRef;
            $refundResult = $this->walletService->attemptConfirmedRefund(
                $userId,
                $refundAmount,
                'neco_ncee_refund',
                $refundRef,
                "NECO NCEE Batch Cancellation Refund — {$batch['batch_reference']} ({$paymentRef})",
                [
                    'domain' => 'neco_ncee',
                    'registration_type' => (string)$batch['registration_type'],
                    'original_reference' => $paymentRef,
                    'original_transaction_id' => (string)($payment['transaction_id'] ?? ''),
                    'batch_id' => $batchId,
                    'batch_reference' => (string)$batch['batch_reference'],
                    'candidate_count' => count($candidates),
                    'reason' => $cleanReason,
                ],
                [
                    'original_reference' => $paymentRef,
                    'original_transaction_id' => (string)($payment['transaction_id'] ?? ''),
                    'idempotency_key' => 'neco_ref_' . substr(hash('sha256', $refundRef . '|' . $userId), 0, 48),
                ]
            );

            if (!empty($refundResult['blocked']) || empty($refundResult['confirmed'])) {
                $this->fail(
                    (string)($refundResult['reason'] ?? 'Unable to confirm wallet refund at this time.'),
                    409,
                    'REFUND_BLOCKED'
                );
            }

            $confirmedRef = (string)($refundResult['refund_reference'] ?? $refundRef);
            $nowStr = date('Y-m-d H:i:s');

            if (empty($refundResult['already_refunded'])) {
                ksort($centreReleases, SORT_STRING);
                foreach ($centreReleases as $ecId => $qty) {
                    $this->releaseCentreSlots($db, $ecId, $qty);
                }
            }

            $seq = 1;
            foreach ($candidates as $c) {
                if ((string)$c['payment_status'] !== 'paid') {
                    continue;
                }
                // neco_candidates.refund_reference and neco_batch_payment_items.refund_reference are UNIQUE
                $itemRefundRef = count($candidates) === 1 ? $confirmedRef : ($confirmedRef . '-' . $seq);
                $db->execute(
                    'UPDATE neco_candidates
                     SET payment_status = "refunded",
                         application_status = "refunded",
                         refund_reference = :rref,
                         refunded_at = :rat,
                         cancelled_at = :cat,
                         cancelled_by = :cby,
                         cancellation_reason = :reason
                     WHERE id = :cid',
                    [
                        'rref' => $itemRefundRef,
                        'rat' => $nowStr,
                        'cat' => $nowStr,
                        'cby' => $userId,
                        'reason' => $cleanReason,
                        'cid' => (string)$c['id'],
                    ]
                );
                $db->execute(
                    'UPDATE neco_batch_payment_items
                     SET refund_status = "refunded", refund_reference = :rref, refunded_at = :rat
                     WHERE payment_id = :pid AND candidate_id = :cid AND refund_status = "none"',
                    [
                        'rref' => $itemRefundRef,
                        'rat' => $nowStr,
                        'pid' => (string)$payment['id'],
                        'cid' => (string)$c['id'],
                    ]
                );
                $seq++;
            }

            $db->execute(
                'UPDATE neco_batch_payments
                 SET status = "refunded", refunded_amount = total_amount, refunded_at = :rat
                 WHERE id = :id',
                ['rat' => $nowStr, 'id' => (string)$payment['id']]
            );

            $db->execute(
                'UPDATE neco_registration_batches
                 SET status = "refunded",
                     total_refunded = :ramt,
                     failed_or_cancelled_count = :fcnt,
                     cancelled_at = :cat,
                     cancelled_by = :cby,
                     cancellation_reason = :reason
                 WHERE id = :bid',
                [
                    'ramt' => round((float)$payment['total_amount'], 2),
                    'fcnt' => count($candidates),
                    'cat' => $nowStr,
                    'cby' => $userId,
                    'reason' => $cleanReason,
                    'bid' => $batchId,
                ]
            );

            $db->execute(
                'INSERT INTO neco_status_history
                    (id, batch_id, candidate_id, application_reference, previous_status, new_status, actor_type, actor_id, remarks, metadata, is_customer_visible)
                 VALUES
                    (:id, :bid, NULL, NULL, "pending", "refunded", "customer", :uid, :remarks, :meta, 1)',
                [
                    'id' => Security::generateUuid(),
                    'bid' => $batchId,
                    'uid' => $userId,
                    'remarks' => "Batch cancelled by customer prior to claim. Refunded ₦" . number_format($refundAmount, 2) . " ({$confirmedRef}) and released " . array_sum($centreReleases) . " centre slot(s).",
                    'meta' => json_encode(['refund_reference' => $confirmedRef, 'refund_amount' => $refundAmount, 'slots_released' => array_sum($centreReleases), 'reason' => $cleanReason], JSON_UNESCAPED_SLASHES),
                ]
            );

            return [
                'batch_id' => $batchId,
                'batch_reference' => (string)$batch['batch_reference'],
                'payment_reference' => $paymentRef,
                'refund_reference' => $confirmedRef,
                'refund_amount' => $refundAmount,
                'candidates_refunded' => $seq - 1,
                'slots_released' => array_sum($centreReleases),
                'wallet_balance_after' => $refundResult['balance_after'] !== null ? round((float)$refundResult['balance_after'], 2) : null,
                'status' => 'refunded',
                'already_refunded' => !empty($refundResult['already_refunded']),
                'cancelled_at' => $nowStr,
            ];
        });
    }

    /**
     * Lists a customer's NECO payment history (strictly owner-scoped, ZERO internal costs).
     */
    public function listUserPayments(string $userId, int $limit = 50): array
    {
        $safeLimit = max(1, min(100, $limit));
        $rows = $this->db->fetchAll(
            "SELECT
                p.id, p.batch_id, p.source_batch_id, p.registration_type, p.payment_reference,
                p.candidate_count, p.total_amount, p.refunded_amount, p.transaction_id,
                p.status, p.paid_at, p.refunded_at, p.created_at,
                b.batch_reference, b.batch_title, b.status AS batch_status
             FROM neco_batch_payments p
             LEFT JOIN neco_registration_batches b ON b.id = p.batch_id
             WHERE p.user_id = :uid
             ORDER BY p.created_at DESC
             LIMIT {$safeLimit}",
            ['uid' => $userId]
        );

        $out = [];
        foreach ($rows as $r) {
            $out[] = [
                'id' => (string)$r['id'],
                'payment_reference' => (string)$r['payment_reference'],
                'registration_type' => (string)($r['registration_type'] ?? 'school_bulk'),
                'batch_id' => $r['batch_id'] ? (string)$r['batch_id'] : null,
                'batch_reference' => $r['batch_reference'] ? (string)$r['batch_reference'] : null,
                'batch_title' => $r['batch_title'] !== null ? (string)$r['batch_title'] : null,
                'batch_status' => $r['batch_status'] ? (string)$r['batch_status'] : null,
                'source_batch_id' => $r['source_batch_id'] ? (string)$r['source_batch_id'] : null,
                'transaction_id' => $r['transaction_id'] ? (string)$r['transaction_id'] : null,
                'candidate_count' => (int)$r['candidate_count'],
                'total_amount' => round((float)$r['total_amount'], 2),
                'refunded_amount' => round((float)($r['refunded_amount'] ?? 0), 2),
                'currency' => 'NGN',
                'status' => (string)$r['status'],
                'paid_at' => $r['paid_at'] ?: null,
                'refunded_at' => $r['refunded_at'] ?: null,
                'created_at' => $r['created_at'] ?: null,
            ];
        }
        return $out;
    }

    private function computeNextCentreStatus(string $currentStatus, int $newCommitted, ?int $maxCap): string
    {
        if ($currentStatus === 'inactive' || $maxCap === null || $maxCap <= 0) {
            return $currentStatus;
        }
        if ($newCommitted >= $maxCap) {
            return 'full_locked';
        }
        if ($newCommitted >= (int)ceil($maxCap * 0.9)) {
            return 'nearly_full';
        }
        return 'open';
    }

    private function releaseCentreSlots(Database $db, string $centreId, int $qty): void
    {
        if ($qty <= 0) {
            return;
        }
        $ec = $db->fetchOne(
            'SELECT id, max_capacity, hambak_committed_count, portal_status FROM neco_exam_centres WHERE id = :cid LIMIT 1 FOR UPDATE',
            ['cid' => $centreId]
        );
        if (!$ec) {
            return;
        }
        $newCommitted = max(0, ((int)$ec['hambak_committed_count']) - $qty);
        $maxCap = $ec['max_capacity'] !== null ? (int)$ec['max_capacity'] : null;
        $curStatus = (string)$ec['portal_status'];
        $nextStatus = $curStatus === 'inactive'
            ? 'inactive'
            : $this->computeNextCentreStatus($curStatus, $newCommitted, $maxCap);

        $db->execute(
            'UPDATE neco_exam_centres SET hambak_committed_count = :cnt, portal_status = :ps WHERE id = :cid',
            ['cnt' => $newCommitted, 'ps' => $nextStatus, 'cid' => $centreId]
        );
    }
}
