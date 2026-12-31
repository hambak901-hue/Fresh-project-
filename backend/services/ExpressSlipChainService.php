<?php
/**
 * @file ExpressSlipChainService.php
 * Orchestrates the audited TheGreenDome Express -> 2SureVerify nin_v1.php original PDF slip chain.
 *
 * Guarantees:
 *  - TheGreenDome remains the primary provider for `nin_express_personalization` (₦295 wholesale).
 *  - Unmasked 11-digit NIN is read strictly IN MEMORY from the live TheGreenDome response
 *    and passed to 2SureVerify POST /api/v1/nin_v1.php (₦85 wholesale). Never logged or persisted unmasked.
 *  - Only genuine provider-issued `data.pdf_base64` bytes are persisted via ResultDocumentService
 *    (`document_source = 'provider_base64'`, `release_status = 'released'`). Never creates synthetic slips.
 *  - Atomic DB claim prevents duplicate ₦85 charges under concurrent polling/webhooks/retries.
 *  - If 2SureVerify fails/times out/has low balance, the Express order stays `completed` with
 *    TheGreenDome biodata & portrait photo intact; slip status becomes `failed_retryable`.
 *  - Historical Express orders without an `express_slip_fulfilments` row are NEVER auto-charged/backfilled.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\Security;
use HambakTech\Adapters\Verification\TheGreenDomeAdapter;
use HambakTech\Adapters\Verification\TwoSureVerifyAdapter;

class ExpressSlipChainService
{
    public const SLIP_PROVIDER_ID = '2sureverify';
    public const SLIP_ENDPOINT = '/api/v1/nin_v1.php';
    public const SLIP_COST = 85.00;
    public const PRIMARY_COST = 295.00;
    public const DEFAULT_SLIP_TYPE = 'ninStandard';

    public const EXPRESS_SERVICE_KEYS = [
        'nin_express_personalization',
        'express_personalization',
        'expresspersonalization',
    ];

    /**
     * Authoritative 6 slip types supported by 2SureVerify POST /api/v1/nin_v1.php
     * (verified live against https://2sureverify.com/api_docs.php).
     */
    public const SLIP_OPTIONS = [
        [
            'key' => 'ninStandard',
            'label' => 'Standard Slip',
            'description' => 'Official 2SureVerify Standard NIN slip PDF (default).',
        ],
        [
            'key' => 'ninRegular',
            'label' => 'Regular Slip',
            'description' => 'Official 2SureVerify Regular NIN slip PDF.',
        ],
        [
            'key' => 'ninBasic',
            'label' => 'Basic Slip',
            'description' => 'Official 2SureVerify Basic NIN slip PDF.',
        ],
        [
            'key' => 'ninPremium',
            'label' => 'Premium Slip',
            'description' => 'Official 2SureVerify Premium improved NIN card PDF.',
        ],
        [
            'key' => 'ninVnin',
            'label' => 'VNIN Slip',
            'description' => 'Official 2SureVerify Virtual NIN slip PDF.',
        ],
        [
            'key' => 'ninSpecial',
            'label' => 'Special Slip',
            'description' => 'Official 2SureVerify Special NIN slip PDF.',
        ],
    ];

    private static bool $schemaEnsured = false;

    public static function ensureSchema(Database $db): void
    {
        if (self::$schemaEnsured) {
            return;
        }
        try {
            $db->execute(
                'CREATE TABLE IF NOT EXISTS `express_slip_fulfilments` (
                    `id` CHAR(36) NOT NULL,
                    `order_id` VARCHAR(64) NOT NULL,
                    `request_number` VARCHAR(64) NULL,
                    `user_id` VARCHAR(64) NOT NULL,
                    `execution_context` VARCHAR(24) NOT NULL DEFAULT \'CUSTOMER\',
                    `primary_provider_id` VARCHAR(50) NOT NULL DEFAULT \'thegreendome\',
                    `primary_reference` VARCHAR(120) NULL,
                    `slip_provider_id` VARCHAR(50) NOT NULL DEFAULT \'2sureverify\',
                    `slip_endpoint` VARCHAR(160) NOT NULL DEFAULT \'/api/v1/nin_v1.php\',
                    `slip_type` VARCHAR(40) NOT NULL DEFAULT \'ninStandard\',
                    `slip_cost` DECIMAL(10,2) NOT NULL DEFAULT 85.00,
                    `slip_status` VARCHAR(32) NOT NULL DEFAULT \'awaiting_primary\',
                    `slip_reference` VARCHAR(120) NULL,
                    `slip_transaction_id` VARCHAR(120) NULL,
                    `result_document_id` VARCHAR(64) NULL,
                    `attempts` INT NOT NULL DEFAULT 0,
                    `last_error` VARCHAR(500) NULL,
                    `locked_at` DATETIME NULL,
                    `completed_at` DATETIME NULL,
                    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    PRIMARY KEY (`id`),
                    UNIQUE KEY `uq_express_slip_order` (`order_id`),
                    KEY `idx_express_slip_status` (`slip_status`),
                    KEY `idx_express_slip_user` (`user_id`),
                    KEY `idx_express_slip_reqno` (`request_number`)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            ProviderRevenueAllocationService::ensureSchema($db);
            self::$schemaEnsured = true;
        } catch (Throwable $e) {
            Security::logPrivateError('ExpressSlipChainSchema', $e->getMessage());
        }
    }

    public static function isExpressServiceKey(string $serviceKey): bool
    {
        return in_array(strtolower(trim($serviceKey)), self::EXPRESS_SERVICE_KEYS, true);
    }

    public static function getSlipOptions(): array
    {
        return self::SLIP_OPTIONS;
    }

    public static function getValidSlipKeys(): array
    {
        return array_column(self::SLIP_OPTIONS, 'key');
    }

    public static function getSlipLabel(?string $slipType): ?string
    {
        if ($slipType === null || trim($slipType) === '') {
            return null;
        }
        $norm = self::normalizeSlipTypeOrNull($slipType);
        if ($norm === null) {
            return null;
        }
        foreach (self::SLIP_OPTIONS as $opt) {
            if ($opt['key'] === $norm) {
                return $opt['label'];
            }
        }
        return null;
    }

    public static function normalizeSlipTypeOrNull(?string $raw): ?string
    {
        $clean = trim((string)$raw);
        if ($clean === '') {
            return null;
        }
        $lower = strtolower($clean);
        $aliases = [
            'ninstandard' => 'ninStandard',
            'standard' => 'ninStandard',
            'ninregular' => 'ninRegular',
            'regular' => 'ninRegular',
            'ninbasic' => 'ninBasic',
            'basic' => 'ninBasic',
            'ninpremium' => 'ninPremium',
            'premium' => 'ninPremium',
            'ninvnin' => 'ninVnin',
            'vnin' => 'ninVnin',
            'ninspecial' => 'ninSpecial',
            'special' => 'ninSpecial',
            'vip' => 'ninSpecial',
        ];
        return $aliases[$lower] ?? null;
    }

    public static function normalizeSlipType(?string $raw): string
    {
        return self::normalizeSlipTypeOrNull($raw) ?? self::DEFAULT_SLIP_TYPE;
    }

    /**
     * Registers the slip-chain tracking record and initial 3-way revenue split when a NEW
     * Express Personalization order is created on TheGreenDome.
     */
    public static function registerPendingOrder(
        Database $db,
        array $orderRow,
        ?string $slipType,
        string $executionContext = 'CUSTOMER'
    ): array {
        self::ensureSchema($db);
        $orderId = (string)($orderRow['id'] ?? '');
        if ($orderId === '') {
            return [];
        }
        $providerId = strtolower(trim((string)($orderRow['provider_id'] ?? 'thegreendome')));
        if ($providerId !== 'thegreendome' || !self::isExpressServiceKey((string)($orderRow['service_key'] ?? ''))) {
            return [];
        }

        $safeSlip = self::normalizeSlipType($slipType);
        $ctx = strtoupper(trim($executionContext)) === 'ADMIN_INTERNAL' ? 'ADMIN_INTERNAL' : 'CUSTOMER';
        $reqNo = isset($orderRow['request_number']) ? (string)$orderRow['request_number'] : null;
        $userId = (string)($orderRow['user_id'] ?? '');
        $id = Security::generateUuid();

        $db->execute(
            'INSERT INTO express_slip_fulfilments
             (id, order_id, request_number, user_id, execution_context, primary_provider_id, primary_reference,
              slip_provider_id, slip_endpoint, slip_type, slip_cost, slip_status, attempts, created_at, updated_at)
             VALUES
             (:id, :oid, :rno, :uid, :ctx, "thegreendome", :pref,
              :spid, :sep, :stype, :scost, "awaiting_primary", 0, NOW(), NOW())
             ON DUPLICATE KEY UPDATE
               primary_reference = COALESCE(NULLIF(VALUES(primary_reference), ""), primary_reference),
               updated_at = NOW()',
            [
                'id' => $id,
                'oid' => $orderId,
                'rno' => $reqNo !== '' ? $reqNo : null,
                'uid' => $userId,
                'ctx' => $ctx,
                'pref' => !empty($orderRow['provider_reference']) ? (string)$orderRow['provider_reference'] : null,
                'spid' => self::SLIP_PROVIDER_ID,
                'sep' => self::SLIP_ENDPOINT,
                'stype' => $safeSlip,
                'scost' => self::SLIP_COST,
            ]
        );

        ProviderRevenueAllocationService::recordExpressSplit(
            $db,
            $orderRow,
            $ctx,
            'allocated',
            'allocated',
            null,
            $safeSlip
        );

        return $db->fetchOne('SELECT * FROM express_slip_fulfilments WHERE order_id = :oid LIMIT 1', ['oid' => $orderId]) ?: [];
    }

    /**
     * Marks the slip chain as skipped/reversed when TheGreenDome fails or refunds before completion.
     */
    public static function cancelOnPrimaryFailure(Database $db, string $orderId, string $reason = 'Primary provider failed or refunded'): void
    {
        self::ensureSchema($db);
        try {
            $db->execute(
                'UPDATE express_slip_fulfilments
                 SET slip_status = "cancelled_primary_failed",
                     last_error = :err,
                     locked_at = NULL,
                     updated_at = NOW()
                 WHERE order_id = :oid AND slip_status IN ("awaiting_primary", "pending", "failed_retryable") AND result_document_id IS NULL',
                ['oid' => trim($orderId), 'err' => mb_substr($reason, 0, 480)]
            );
            ProviderRevenueAllocationService::reverseForOrder($db, $orderId, $reason);
        } catch (Throwable $e) {
            Security::logPrivateError('ExpressSlipCancel', $e->getMessage(), ['order_id' => $orderId]);
        }
    }

    /**
     * Extracts an unmasked 11-digit NIN strictly in memory from a live provider response payload.
     * Never writes or logs the returned value.
     */
    public static function extractUnmaskedNinInMemory(array $payload): ?string
    {
        $candidates = [];
        $walk = static function (mixed $node, int $depth) use (&$walk, &$candidates): void {
            if (!is_array($node) || $depth > 5) {
                return;
            }
            foreach ($node as $k => $v) {
                $lk = strtolower((string)$k);
                if (is_string($v) || is_numeric($v)) {
                    if (in_array($lk, ['nin', 'idnumber', 'id_number', 'national_id'], true)) {
                        $candidates[] = (string)$v;
                    }
                } elseif (is_array($v)) {
                    $walk($v, $depth + 1);
                }
            }
        };
        $walk($payload, 0);

        foreach ($candidates as $cand) {
            // Reject masked values (any asterisks or X masks)
            if (str_contains($cand, '*') || preg_match('/[xX]{2,}/', $cand) === 1) {
                continue;
            }
            $digits = preg_replace('/\D/', '', $cand) ?? '';
            if (strlen($digits) === 11) {
                return $digits;
            }
        }
        return null;
    }

    /**
     * Extracts genuine raw PDF bytes from a 2SureVerify nin_v1.php response (`data.pdf_base64`).
     */
    private static function extractPdfBytesFrom2svResponse(array $resp): ?string
    {
        $data = is_array($resp['data'] ?? null) ? $resp['data'] : [];
        $raw = is_array($resp['raw'] ?? null) ? $resp['raw'] : [];
        $rawData = is_array($raw['data'] ?? null) ? $raw['data'] : [];

        $candidates = [
            $data['pdf_base64'] ?? null,
            $resp['pdf_base64'] ?? null,
            $rawData['pdf_base64'] ?? null,
            $raw['pdf_base64'] ?? null,
            $data['slip_pdf_base64'] ?? null,
            $rawData['slip_pdf_base64'] ?? null,
        ];

        foreach ($candidates as $b64) {
            if (!is_string($b64) || trim($b64) === '') {
                continue;
            }
            $clean = trim($b64);
            if (str_starts_with($clean, 'data:')) {
                $parts = explode(',', $clean, 2);
                $clean = $parts[1] ?? '';
            }
            $clean = preg_replace('/\s+/', '', $clean) ?? '';
            $decoded = base64_decode($clean, true);
            if (is_string($decoded) && str_starts_with($decoded, '%PDF-') && strlen($decoded) > 512) {
                return $decoded;
            }
        }
        return null;
    }

    /**
     * Runs the 2SureVerify nin_v1.php slip generation step strictly AFTER TheGreenDome completes.
     *
     * @param Database      $db
     * @param array         $orderRow           Full `modification_requests` row (status must be 'completed').
     * @param array         $livePrimaryPayload Live TheGreenDome response payload (may carry unmasked NIN in memory).
     * @param bool          $allowLiveTgdRepoll If true (explicit user/admin retry), re-polls TheGreenDome free check endpoint in memory to obtain unmasked NIN.
     * @param callable|null $mockSlipCaller     Optional test seam: fn(array $req): array (used ONLY by automated dry-run verification so zero live balance is spent).
     *
     * @return array{ok:bool,status:string,already_completed?:bool,skipped?:bool,document_id?:string,slip_type?:string,slip_reference?:string,error?:string}
     */
    public static function fulfilAfterPrimaryCompletion(
        Database $db,
        array $orderRow,
        array $livePrimaryPayload = [],
        bool $allowLiveTgdRepoll = false,
        ?callable $mockSlipCaller = null
    ): array {
        self::ensureSchema($db);

        $orderId = (string)($orderRow['id'] ?? '');
        if ($orderId === '') {
            return ['ok' => false, 'status' => 'invalid_order', 'error' => 'Missing order identifier.'];
        }
        if (strtolower(trim((string)($orderRow['provider_id'] ?? ''))) !== 'thegreendome') {
            return ['ok' => false, 'status' => 'skipped', 'skipped' => true];
        }
        if (!self::isExpressServiceKey((string)($orderRow['service_key'] ?? ''))) {
            return ['ok' => false, 'status' => 'skipped', 'skipped' => true];
        }
        if (strtolower(trim((string)($orderRow['status'] ?? ''))) !== 'completed') {
            return ['ok' => false, 'status' => 'awaiting_primary', 'skipped' => true];
        }

        // Strict protection: NEVER backfill historical Express orders that lack an express_slip_fulfilments row!
        $chain = $db->fetchOne('SELECT * FROM express_slip_fulfilments WHERE order_id = :oid LIMIT 1', ['oid' => $orderId]);
        if (!$chain) {
            return [
                'ok' => false,
                'status' => 'skipped_historical',
                'skipped' => true,
                'error' => 'Historical Express order is excluded from automatic slip generation.',
            ];
        }

        // Never duplicate ₦85 charge if a valid released PDF slip already exists
        if (!empty($chain['result_document_id']) && ($chain['slip_status'] ?? '') === 'completed') {
            return [
                'ok' => true,
                'status' => 'completed',
                'already_completed' => true,
                'document_id' => (string)$chain['result_document_id'],
                'slip_type' => (string)$chain['slip_type'],
                'slip_reference' => $chain['slip_reference'] ?? null,
            ];
        }
        if (!empty($orderRow['result_document_id'])) {
            $existingDoc = $db->fetchOne(
                'SELECT id, document_source, release_status FROM identity_result_documents WHERE id = :id LIMIT 1',
                ['id' => (string)$orderRow['result_document_id']]
            );
            if ($existingDoc && ($existingDoc['document_source'] ?? '') === 'provider_base64' && ($existingDoc['release_status'] ?? '') === 'released') {
                $db->execute(
                    'UPDATE express_slip_fulfilments
                     SET slip_status = "completed", result_document_id = :did, locked_at = NULL, completed_at = COALESCE(completed_at, NOW()), updated_at = NOW()
                     WHERE order_id = :oid',
                    ['did' => (string)$existingDoc['id'], 'oid' => $orderId]
                );
                return [
                    'ok' => true,
                    'status' => 'completed',
                    'already_completed' => true,
                    'document_id' => (string)$existingDoc['id'],
                    'slip_type' => (string)$chain['slip_type'],
                ];
            }
        }

        // Atomic concurrency claim (prevents two concurrent poll/webhook/retry requests from double-charging ₦85)
        $claimStmt = $db->execute(
            'UPDATE express_slip_fulfilments
             SET slip_status = "processing",
                 locked_at = NOW(),
                 attempts = attempts + 1,
                 primary_reference = COALESCE(NULLIF(:pref, ""), primary_reference),
                 updated_at = NOW()
             WHERE order_id = :oid
               AND result_document_id IS NULL
               AND (
                 slip_status IN ("awaiting_primary", "pending", "failed_retryable")
                 OR (slip_status = "processing" AND (locked_at IS NULL OR locked_at < DATE_SUB(NOW(), INTERVAL 3 MINUTE)))
               )',
            [
                'oid' => $orderId,
                'pref' => !empty($orderRow['provider_reference']) ? (string)$orderRow['provider_reference'] : '',
            ]
        );
        if ((int)$claimStmt === 0) {
            $freshChain = $db->fetchOne('SELECT slip_status, result_document_id, slip_type, slip_reference FROM express_slip_fulfilments WHERE order_id = :oid LIMIT 1', ['oid' => $orderId]);
            return [
                'ok' => ($freshChain['slip_status'] ?? '') === 'completed',
                'status' => (string)($freshChain['slip_status'] ?? 'processing'),
                'already_completed' => ($freshChain['slip_status'] ?? '') === 'completed',
                'document_id' => $freshChain['result_document_id'] ?? null,
                'slip_type' => $freshChain['slip_type'] ?? null,
                'slip_reference' => $freshChain['slip_reference'] ?? null,
            ];
        }

        $slipType = self::normalizeSlipType((string)($chain['slip_type'] ?? self::DEFAULT_SLIP_TYPE));
        $execCtx = (string)($chain['execution_context'] ?? 'CUSTOMER');
        $attemptNo = (int)($chain['attempts'] ?? 0) + 1;
        $slipRef = 'EXPSLP_' . strtoupper(substr(preg_replace('/[^A-Za-z0-9]/', '', (string)($orderRow['request_number'] ?? $orderId)), -10)) . '_A' . $attemptNo;

        // 1. Mark TheGreenDome primary allocation settled (primary Express order is already completed!)
        $primaryRef = !empty($orderRow['provider_reference']) ? (string)$orderRow['provider_reference'] : null;
        ProviderRevenueAllocationService::recordAllocation(
            $db,
            $orderId,
            $orderRow['request_number'] ?? null,
            (string)($orderRow['user_id'] ?? ''),
            (string)($orderRow['service_key'] ?? 'nin_express_personalization'),
            $execCtx,
            ProviderRevenueAllocationService::ROLE_PRIMARY_PROVIDER,
            'thegreendome',
            $primaryRef,
            self::PRIMARY_COST,
            $execCtx === 'ADMIN_INTERNAL' ? 'thegreendome_wallet' : 'customer_wallet',
            'settled',
            ['endpoint' => '/expresspersonalization/']
        );

        // 2. Obtain unmasked 11-digit NIN STRICTLY IN MEMORY (never persisted or logged)
        $nin = self::extractUnmaskedNinInMemory($livePrimaryPayload);
        if ($nin === null && $allowLiveTgdRepoll) {
            try {
                $submittedFields = is_string($orderRow['submitted_fields'] ?? null)
                    ? (json_decode($orderRow['submitted_fields'], true) ?: [])
                    : (is_array($orderRow['submitted_fields'] ?? null) ? $orderRow['submitted_fields'] : []);
                $tgdAdapter = new TheGreenDomeAdapter(null, null, 30);
                if ($tgdAdapter->hasCredentials()) {
                    $repolled = $tgdAdapter->checkStatus(
                        (string)($orderRow['provider_reference'] ?? ''),
                        (string)($orderRow['service_key'] ?? 'nin_express_personalization'),
                        $orderRow['provider_transaction_id'] ?? null,
                        $submittedFields
                    );
                    $nin = self::extractUnmaskedNinInMemory(is_array($repolled) ? $repolled : []);
                }
            } catch (Throwable $e) {
                Security::logPrivateError('ExpressSlipTgdRepoll', 'Failed in-memory NIN refresh', ['order_id' => $orderId]);
            }
        }

        if ($nin === null) {
            $errMsg = 'Official slip could not be generated right now because the live NIN reference was not available in memory. Your Express result remains completed and you can safely retry.';
            self::markRetryable($db, $orderId, $orderRow, $execCtx, $slipType, $slipRef, $errMsg);
            return ['ok' => false, 'status' => 'failed_retryable', 'error' => $errMsg, 'slip_type' => $slipType];
        }

        // 3. Call 2SureVerify POST /api/v1/nin_v1.php (or injected dry-run callable in automated tests)
        try {
            $slipPayload = [
                'nin' => $nin,
                'slip_type' => $slipType,
                'service_key' => 'nin_v1',
                'reference' => $slipRef,
            ];
            if ($mockSlipCaller !== null) {
                $slipResp = $mockSlipCaller($slipPayload);
            } else {
                $tsv = new TwoSureVerifyAdapter();
                if (!$tsv->hasCredentials()) {
                    throw new \RuntimeException('Secondary slip provider is currently unavailable.');
                }
                $slipResp = $tsv->verify(self::SLIP_ENDPOINT, $slipPayload);
            }
        } catch (Throwable $e) {
            $safeErr = Security::sanitizeCustomerError($e->getMessage(), 'Official slip provider is temporarily unavailable. Please retry.');
            self::markRetryable($db, $orderId, $orderRow, $execCtx, $slipType, $slipRef, $safeErr);
            return ['ok' => false, 'status' => 'failed_retryable', 'error' => $safeErr, 'slip_type' => $slipType];
        } finally {
            // Immediately clear sensitive NIN variable from memory scope
            $nin = null;
            unset($slipPayload);
        }

        if (empty($slipResp['success'])) {
            $rawMsg = (string)($slipResp['message'] ?? 'Slip generation failed at provider.');
            $safeErr = str_contains(strtolower($rawMsg), 'insufficient')
                ? 'Official slip generation is temporarily paused due to provider wallet balance. Your Express result is complete and safe to retry once topped up.'
                : Security::sanitizeCustomerError($rawMsg, 'Official slip provider could not return the PDF slip right now. Please retry.');
            self::markRetryable($db, $orderId, $orderRow, $execCtx, $slipType, $slipRef, $safeErr);
            return ['ok' => false, 'status' => 'failed_retryable', 'error' => $safeErr, 'slip_type' => $slipType];
        }

        $pdfBytes = self::extractPdfBytesFrom2svResponse(is_array($slipResp) ? $slipResp : []);
        if ($pdfBytes === null) {
            $errMsg = 'Provider responded without a valid PDF slip document. Please retry.';
            self::markRetryable($db, $orderId, $orderRow, $execCtx, $slipType, $slipRef, $errMsg);
            return ['ok' => false, 'status' => 'failed_retryable', 'error' => $errMsg, 'slip_type' => $slipType];
        }

        // 4. Persist genuine 2SureVerify PDF slip via ResultDocumentService (NEVER fake/rendered!)
        $slipTxId = (string)($slipResp['provider_transaction_id'] ?? $slipResp['data']['transaction_id'] ?? $slipResp['raw']['data']['transaction_id'] ?? $slipRef);
        $fileName = 'NIN_Express_' . $slipType . '_' . preg_replace('/[^A-Za-z0-9_-]/', '', (string)($orderRow['request_number'] ?? $orderId)) . '.pdf';
        $submittedFields = is_string($orderRow['submitted_fields'] ?? null)
            ? (json_decode($orderRow['submitted_fields'], true) ?: [])
            : (is_array($orderRow['submitted_fields'] ?? null) ? $orderRow['submitted_fields'] : []);
        $trackingId = !empty($submittedFields['tracking_id']) ? (string)$submittedFields['tracking_id'] : null;

        try {
            $stored = ResultDocumentService::persistPdfBytes(
                $db,
                'modification',
                $orderId,
                (string)($orderRow['user_id'] ?? ''),
                $pdfBytes,
                'provider_base64',
                true,
                $fileName,
                'nin_v1_express_slip_' . $slipType,
                $slipRef,
                $trackingId,
                null,
                true
            );
        } catch (Throwable $e) {
            $safeErr = Security::sanitizeCustomerError($e->getMessage(), 'Failed to store genuine provider PDF slip.');
            self::markRetryable($db, $orderId, $orderRow, $execCtx, $slipType, $slipRef, $safeErr);
            return ['ok' => false, 'status' => 'failed_retryable', 'error' => $safeErr, 'slip_type' => $slipType];
        }

        $docId = (string)($stored['id'] ?? $stored['document_id'] ?? '');
        if ($docId === '') {
            $freshDoc = $db->fetchOne(
                'SELECT id FROM identity_result_documents WHERE record_id = :rid AND document_source = "provider_base64" ORDER BY created_at DESC LIMIT 1',
                ['rid' => $orderId]
            );
            $docId = (string)($freshDoc['id'] ?? '');
        }

        // 5. Link slip doc & update actual combined provider_cost (₦295 + ₦85 = ₦380) without touching customer_price (₦500)!
        $combinedCost = self::PRIMARY_COST + self::SLIP_COST;
        $custPrice = (float)($orderRow['customer_price'] ?? 500.00);
        $newProfit = max(0.0, round($custPrice - $combinedCost, 2));

        $db->execute(
            'UPDATE modification_requests
             SET result_document_id = :did,
                 result_source = "provider_base64",
                 result_retrieval_status = "ready",
                 provider_cost = :pcost,
                 profit = :profit,
                 updated_at = NOW()
             WHERE id = :oid',
            [
                'did' => $docId !== '' ? $docId : null,
                'pcost' => $combinedCost,
                'profit' => $newProfit,
                'oid' => $orderId,
            ]
        );

        $db->execute(
            'UPDATE express_slip_fulfilments
             SET slip_status = "completed",
                 slip_reference = :sref,
                 slip_transaction_id = :stx,
                 result_document_id = :did,
                 last_error = NULL,
                 locked_at = NULL,
                 completed_at = NOW(),
                 updated_at = NOW()
             WHERE order_id = :oid',
            [
                'sref' => $slipRef,
                'stx' => $slipTxId,
                'did' => $docId !== '' ? $docId : null,
                'oid' => $orderId,
            ]
        );

        // 6. Settle 2SureVerify (₦85) and HAMBAK margin (₦120 customer / ₦0 admin ops) allocations
        ProviderRevenueAllocationService::recordExpressSplit(
            $db,
            $orderRow,
            $execCtx,
            'settled',
            'settled',
            $slipRef,
            $slipType
        );

        return [
            'ok' => true,
            'status' => 'completed',
            'document_id' => $docId,
            'slip_type' => $slipType,
            'slip_label' => self::getSlipLabel($slipType),
            'slip_reference' => $slipRef,
        ];
    }

    private static function markRetryable(
        Database $db,
        string $orderId,
        array $orderRow,
        string $execCtx,
        string $slipType,
        string $slipRef,
        string $errMsg
    ): void {
        $db->execute(
            'UPDATE express_slip_fulfilments
             SET slip_status = "failed_retryable",
                 slip_reference = :sref,
                 last_error = :err,
                 locked_at = NULL,
                 updated_at = NOW()
             WHERE order_id = :oid',
            [
                'sref' => $slipRef,
                'err' => mb_substr($errMsg, 0, 480),
                'oid' => $orderId,
            ]
        );
        ProviderRevenueAllocationService::recordAllocation(
            $db,
            $orderId,
            $orderRow['request_number'] ?? null,
            (string)($orderRow['user_id'] ?? ''),
            (string)($orderRow['service_key'] ?? 'nin_express_personalization'),
            $execCtx,
            ProviderRevenueAllocationService::ROLE_SLIP_PROVIDER,
            self::SLIP_PROVIDER_ID,
            $slipRef,
            self::SLIP_COST,
            $execCtx === 'ADMIN_INTERNAL' ? 'admin_ops_2sv_slip' : 'customer_wallet',
            'failed',
            [
                'endpoint' => self::SLIP_ENDPOINT,
                'slip_type' => $slipType,
                'retryable' => true,
            ]
        );
    }

    /**
     * Non-PII slip-chain summary for API order serialization.
     * Returns null for historical orders so they remain cleanly untouched.
     */
    public static function getSlipStatusForOrder(Database $db, string $orderId): ?array
    {
        if (trim($orderId) === '') {
            return null;
        }
        self::ensureSchema($db);
        try {
            $row = $db->fetchOne(
                'SELECT slip_type, slip_cost, slip_status, slip_provider_id, result_document_id, attempts, last_error, completed_at
                 FROM express_slip_fulfilments
                 WHERE order_id = :oid
                 LIMIT 1',
                ['oid' => trim($orderId)]
            );
            if (!$row) {
                return null;
            }
            $st = (string)($row['slip_status'] ?? 'awaiting_primary');
            $type = (string)($row['slip_type'] ?? self::DEFAULT_SLIP_TYPE);
            return [
                'slip_type' => $type,
                'slip_label' => self::getSlipLabel($type) ?? 'Standard Slip',
                'slip_status' => $st,
                'slip_provider_id' => (string)($row['slip_provider_id'] ?? self::SLIP_PROVIDER_ID),
                'slip_cost' => (float)($row['slip_cost'] ?? self::SLIP_COST),
                'has_slip_document' => !empty($row['result_document_id']),
                'can_retry_slip' => ($st === 'failed_retryable' && empty($row['result_document_id'])),
                'attempts' => (int)($row['attempts'] ?? 0),
                'last_error' => $row['last_error'] ?? null,
                'completed_at' => $row['completed_at'] ?? null,
            ];
        } catch (Throwable) {
            return null;
        }
    }
}
