<?php
/**
 * @file RefundGuardService.php
 * Atomic Refund & Reversal Mutual-Exclusion Guard.
 * Prevents cross-prefix duplicate refunds (REFUND_, REFUND_WH_, REFUND_VQ_,
 * REFUND_VT_, MREF_, PRT_REF_), blocks bidirectional refund <-> REV_* collisions,
 * enforces refund <= original debit cap, and blocks wallet-funding refunds via
 * service order refund paths.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use RuntimeException;
use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\Security;

class RefundGuardService
{
    public const REFUND_PREFIXES = [
        'REFUND_WH_',
        'REFUND_VQ_',
        'REFUND_VT_',
        'REFUND_',
        'MREF_',
        'PRT_REF_',
    ];

    public const ALL_CREDIT_RETURN_PREFIXES = [
        'REFUND_WH_',
        'REFUND_VQ_',
        'REFUND_VT_',
        'REFUND_',
        'MREF_',
        'PRT_REF_',
        'REV_',
    ];

    public const REFUND_CATEGORIES = [
        'refund',
        'modification_refund',
        'enrolment_refund',
        'additional_service_refund',
        'printing_refund',
        'neco_ncee_refund',
    ];

    public const NON_REFUNDABLE_ORIGIN_CATEGORIES = [
        'funding',
        'wallet_funding',
        'dva_settlement',
        'paystack_dva',
        'referral_conversion',
        'points_conversion',
        'referral_reward',
        'reversal',
        'refund',
        'modification_refund',
        'enrolment_refund',
        'additional_service_refund',
        'printing_refund',
        'neco_ncee_refund',
    ];

    private Database $db;

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
    }

    public static function extractOriginalReference(string $refundOrRevReference, ?array $metadata = null): string
    {
        if (is_array($metadata)) {
            foreach (['original_reference', 'payment_reference', 'fee_reference', 'reference', 'source_reference'] as $k) {
                $val = trim((string)($metadata[$k] ?? ''));
                if ($val !== '' && $val !== $refundOrRevReference) {
                    return $val;
                }
            }
        }

        $stripped = preg_replace(
            '/^(REFUND_WH_|REFUND_VQ_|REFUND_VT_|REFUND_|MREF_|PRT_REF_|REV_)/i',
            '',
            trim($refundOrRevReference)
        );
        return trim((string)$stripped);
    }

    public static function isRefundOrReversalTransaction(array $tx): bool
    {
        $cat = strtolower(trim((string)($tx['category'] ?? '')));
        $refUpper = strtoupper(trim((string)($tx['reference'] ?? '')));

        if ($cat === 'reversal' || in_array($cat, self::REFUND_CATEGORIES, true)) {
            return true;
        }
        foreach (self::ALL_CREDIT_RETURN_PREFIXES as $prefix) {
            if (str_starts_with($refUpper, $prefix)) {
                return true;
            }
        }
        return false;
    }

    public static function isWalletFundingCredit(array $tx): bool
    {
        if (strtolower((string)($tx['type'] ?? '')) !== 'credit') {
            return false;
        }
        $cat = strtolower(trim((string)($tx['category'] ?? '')));
        $gateway = strtolower(trim((string)($tx['gateway'] ?? 'internal')));

        if (in_array($cat, ['funding', 'wallet_funding', 'dva_settlement', 'paystack_dva', 'referral_conversion', 'points_conversion', 'referral_reward'], true)) {
            return true;
        }
        if (in_array($gateway, ['paystack', 'flutterwave', 'manual_transfer'], true)) {
            return true;
        }

        $meta = self::decodeMeta($tx['metadata'] ?? null);
        return !empty($meta['funding_method']);
    }

    public static function decodeMeta(mixed $raw): array
    {
        if (is_array($raw)) {
            return $raw;
        }
        if (is_string($raw) && trim($raw) !== '') {
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) {
                return $decoded;
            }
        }
        return [];
    }

    /**
     * Searches transactions (and optionally original transaction metadata) for ANY existing
     * refund or reversal across all prefix families and cross-reference links.
     * Must be called inside an active DB transaction; locks matched rows FOR UPDATE.
     */
    public function findExistingRefundOrReversal(
        Database $db,
        string $userId,
        string $origRef,
        ?string $origTxId = null,
        ?string $orderId = null,
        ?string $orderNumber = null,
        array $extraCandidateRefs = []
    ): ?array {
        $candidates = [];
        $pushCandidates = static function (string $stem) use (&$candidates): void {
            $s = trim($stem);
            if ($s === '') {
                return;
            }
            foreach (self::ALL_CREDIT_RETURN_PREFIXES as $prefix) {
                $candidates[$prefix . $s] = true;
            }
        };

        $pushCandidates($origRef);
        if ($orderNumber !== null && $orderNumber !== '' && $orderNumber !== $origRef) {
            $pushCandidates($orderNumber);
        }
        foreach ($extraCandidateRefs as $extraRef) {
            $er = trim((string)$extraRef);
            if ($er !== '') {
                $candidates[$er] = true;
            }
        }

        $refList = array_keys($candidates);
        if (!empty($refList)) {
            $placeholders = [];
            $params = ['uid' => $userId];
            foreach ($refList as $idx => $cRef) {
                $ph = 'r' . $idx;
                $placeholders[] = ':' . $ph;
                $params[$ph] = $cRef;
            }
            $sql = 'SELECT id, user_id, type, amount, balance_after, category, reference, status, metadata, description
                    FROM transactions
                    WHERE user_id = :uid AND status = "successful"
                      AND reference IN (' . implode(', ', $placeholders) . ')
                    LIMIT 1 FOR UPDATE';
            $matched = $db->fetchOne($sql, $params);
            if ($matched) {
                $isRev = strtolower((string)($matched['category'] ?? '')) === 'reversal'
                    || str_starts_with(strtoupper((string)$matched['reference']), 'REV_');
                return [
                    'kind' => $isRev ? 'reversal' : 'refund',
                    'row' => $matched,
                ];
            }
        }

        // Check original transaction metadata directly
        if ($origTxId !== null && $origTxId !== '') {
            $origRow = $db->fetchOne(
                'SELECT id, reference, metadata FROM transactions WHERE id = :id LIMIT 1 FOR UPDATE',
                ['id' => $origTxId]
            );
            if ($origRow) {
                $oMeta = self::decodeMeta($origRow['metadata'] ?? null);
                if (!empty($oMeta['reversal_reference']) || !empty($oMeta['reversed_at'])) {
                    return [
                        'kind' => 'reversal',
                        'row' => ['reference' => (string)($oMeta['reversal_reference'] ?? ''), 'balance_after' => null],
                    ];
                }
                if (!empty($oMeta['refund_reference']) || !empty($oMeta['refunded_at'])) {
                    return [
                        'kind' => 'refund',
                        'row' => ['reference' => (string)($oMeta['refund_reference'] ?? ''), 'balance_after' => null],
                    ];
                }
            }
        }

        // Secondary exact metadata / description match across REV_* and all refund credits for this user
        $needleValues = array_values(array_filter(array_unique([$origRef, $origTxId ?? '', $orderId ?? '', $orderNumber ?? '']), static fn($v) => $v !== ''));
        if (!empty($needleValues)) {
            $likeClauses = [];
            $params = ['uid' => $userId];
            foreach ($needleValues as $idx => $needle) {
                $pk = 'pat' . $idx;
                $likeClauses[] = 'metadata LIKE :' . $pk;
                $params[$pk] = '%' . $needle . '%';
            }
            if ($origRef !== '') {
                $likeClauses[] = 'description LIKE :desc_pat';
                $params['desc_pat'] = '%#' . $origRef . '%';
            }

            $rows = $db->fetchAll(
                'SELECT id, user_id, type, amount, balance_after, category, reference, status, metadata, description
                 FROM transactions
                 WHERE user_id = :uid AND status = "successful"
                   AND (
                       category = "reversal"
                       OR reference LIKE "REV\\_%"
                       OR reference LIKE "REFUND\\_%"
                       OR reference LIKE "MREF\\_%"
                       OR reference LIKE "PRT\\_REF\\_%"
                       OR category IN ("refund", "modification_refund", "enrolment_refund", "additional_service_refund", "printing_refund")
                   )
                   AND (' . implode(' OR ', $likeClauses) . ')
                 LIMIT 25 FOR UPDATE',
                $params
            );

            foreach ($rows as $row) {
                $meta = self::decodeMeta($row['metadata'] ?? null);
                $matched = false;
                foreach (['original_transaction_id', 'original_reference', 'payment_reference', 'fee_reference', 'reference', 'order_id', 'request_id', 'modification_request_id', 'enrolment_order_id', 'record_id', 'printing_order_id', 'submission_id', 'request_number', 'order_number'] as $metaKey) {
                    $mv = isset($meta[$metaKey]) ? trim((string)$meta[$metaKey]) : '';
                    if ($mv !== '' && in_array($mv, $needleValues, true)) {
                        $matched = true;
                        break;
                    }
                }
                if (!$matched && $origRef !== '' && is_string($row['description'] ?? null)) {
                    if (preg_match('/#' . preg_quote($origRef, '/') . '(?:\b|$|:|\s)/', (string)$row['description']) === 1) {
                        $matched = true;
                    }
                }
                if ($matched) {
                    $isRev = strtolower((string)($row['category'] ?? '')) === 'reversal'
                        || str_starts_with(strtoupper((string)$row['reference']), 'REV_');
                    return [
                        'kind' => $isRev ? 'reversal' : 'refund',
                        'row' => $row,
                    ];
                }
            }
        }

        return null;
    }

    /**
     * Enforces mutual exclusion before an admin reversal proceeds.
     * Returns decoded original metadata on success, or throws RuntimeException.
     */
    public function assertCanReverseTransaction(Database $db, array $lockedTx): array
    {
        $txId = (string)($lockedTx['id'] ?? '');
        $userId = (string)($lockedTx['user_id'] ?? '');
        $origRef = trim((string)($lockedTx['reference'] ?? ''));
        $origCat = strtolower(trim((string)($lockedTx['category'] ?? '')));

        if (($lockedTx['status'] ?? '') !== 'successful') {
            throw new RuntimeException("Cannot reverse a transaction with status '{$lockedTx['status']}'.");
        }

        if ($origCat === 'reversal' || str_starts_with(strtoupper($origRef), 'REV_')) {
            throw new RuntimeException('Cannot reverse a reversal transaction.');
        }

        if (self::isRefundOrReversalTransaction($lockedTx)) {
            throw new RuntimeException('Cannot reverse an automatic refund credit transaction.');
        }

        $meta = self::decodeMeta($lockedTx['metadata'] ?? null);
        if (!empty($meta['reversal_reference']) || !empty($meta['reversed_at'])) {
            throw new RuntimeException("This transaction has already been reversed (Ref: {$meta['reversal_reference']}).");
        }
        if (!empty($meta['refund_reference']) || !empty($meta['refunded_at'])) {
            throw new RuntimeException("Cannot reverse: this transaction was already refunded (Ref: {$meta['refund_reference']}).");
        }

        $orderId = (string)($meta['order_id'] ?? $meta['modification_request_id'] ?? $meta['enrolment_order_id'] ?? $meta['record_id'] ?? $meta['printing_order_id'] ?? '');
        $orderNumber = (string)($meta['request_number'] ?? $meta['order_number'] ?? '');

        $existing = $this->findExistingRefundOrReversal(
            $db,
            $userId,
            $origRef,
            $txId,
            $orderId !== '' ? $orderId : null,
            $orderNumber !== '' ? $orderNumber : null
        );

        if ($existing !== null) {
            $existRef = (string)($existing['row']['reference'] ?? 'existing');
            if ($existing['kind'] === 'reversal') {
                throw new RuntimeException("This transaction has already been reversed (Ref: {$existRef}).");
            }
            throw new RuntimeException("Cannot reverse: this debit was already refunded automatically (Ref: {$existRef}).");
        }

        // Check domain order tables for pre-existing refund_reference or refunded status
        if (($lockedTx['type'] ?? '') === 'debit' && $origRef !== '') {
            $domainChecks = [
                ['modification_requests', 'payment_reference', 'status, refund_reference'],
                ['enrolment_orders', 'payment_reference', 'status, refund_reference'],
                ['verification_records', 'reference', 'status, refund_reference'],
                ['telecom_orders', 'provider_ref', 'status'],
            ];
            foreach ($domainChecks as [$tbl, $col, $cols]) {
                try {
                    $orderRow = $db->fetchOne(
                        "SELECT id, {$cols} FROM `{$tbl}` WHERE user_id = :uid AND `{$col}` = :ref LIMIT 1 FOR UPDATE",
                        ['uid' => $userId, 'ref' => $origRef]
                    );
                    if ($orderRow) {
                        $ordStatus = strtolower((string)($orderRow['status'] ?? ''));
                        $ordRefRef = trim((string)($orderRow['refund_reference'] ?? ''));
                        if ($ordRefRef !== '' || $ordStatus === 'refunded') {
                            throw new RuntimeException(
                                'Cannot reverse: the linked order has already been refunded' . ($ordRefRef !== '' ? " (Ref: {$ordRefRef})." : '.')
                            );
                        }
                    }
                } catch (RuntimeException $re) {
                    throw $re;
                } catch (Throwable) {
                }
            }

            // Check printing order if payment came from printing_payments
            try {
                $printPay = $db->fetchOne(
                    'SELECT pp.order_id, po.status AS order_status, po.refund_reference
                     FROM printing_payments pp
                     JOIN printing_orders po ON po.id = pp.order_id
                     WHERE pp.reference = :ref AND pp.user_id = :uid
                     LIMIT 1 FOR UPDATE',
                    ['ref' => $origRef, 'uid' => $userId]
                );
                if ($printPay) {
                    $pOrdStat = strtolower((string)($printPay['order_status'] ?? ''));
                    $pRefRef = trim((string)($printPay['refund_reference'] ?? ''));
                    if ($pRefRef !== '' || $pOrdStat === 'refunded') {
                        throw new RuntimeException(
                            'Cannot reverse: the linked printing order has already been refunded' . ($pRefRef !== '' ? " (Ref: {$pRefRef})." : '.')
                        );
                    }
                }
            } catch (RuntimeException $re) {
                throw $re;
            } catch (Throwable) {
            }
        }

        return $meta;
    }

    public function tagOriginalTransactionRefunded(Database $db, string $origTxId, string $refundRef, ?string $actorId = null): void
    {
        if ($origTxId === '' || $refundRef === '') {
            return;
        }
        $row = $db->fetchOne('SELECT id, metadata FROM transactions WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $origTxId]);
        if (!$row) {
            return;
        }
        $meta = self::decodeMeta($row['metadata'] ?? null);
        if (empty($meta['refund_reference'])) {
            $meta['refund_reference'] = $refundRef;
        }
        if (empty($meta['refunded_at'])) {
            $meta['refunded_at'] = gmdate('c');
        }
        if ($actorId !== null && $actorId !== '' && empty($meta['refunded_by'])) {
            $meta['refunded_by'] = $actorId;
        }
        $db->execute(
            'UPDATE transactions SET metadata = :meta WHERE id = :id',
            ['meta' => json_encode($meta, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 'id' => $origTxId]
        );
    }

    /**
     * Atomically validates refund eligibility, blocks double refunds/reversals across all prefix
     * families, caps refund <= original debit amount, blocks wallet-funding refunds, and credits wallet.
     */
    public function guardAndIssueOrderRefund(
        WalletService $walletService,
        string $userId,
        float $amount,
        string $category,
        string $refundReference,
        string $description,
        ?array $metadata = null,
        array $options = []
    ): array {
        if ($amount <= 0) {
            return [
                'confirmed' => false,
                'already_refunded' => false,
                'refund_reference' => $refundReference,
                'balance_after' => null,
            ];
        }

        return $this->db->withTransaction(function (Database $db) use (
            $walletService,
            $userId,
            $amount,
            $category,
            $refundReference,
            $description,
            $metadata,
            $options
        ) {
            // Serialize per-user wallet/refund mutations
            $wallet = $db->lockWalletForUpdate($userId);

            $origRef = trim((string)($options['original_reference'] ?? self::extractOriginalReference($refundReference, $metadata)));
            $origTxId = trim((string)($options['original_transaction_id'] ?? ($metadata['original_transaction_id'] ?? '')));
            $orderNumber = trim((string)($metadata['request_number'] ?? $metadata['order_number'] ?? ''));
            $orderId = trim((string)(
                $metadata['order_id']
                ?? $metadata['modification_request_id']
                ?? $metadata['enrolment_order_id']
                ?? $metadata['record_id']
                ?? $metadata['printing_order_id']
                ?? $metadata['submission_id']
                ?? ''
            ));

            // 1. Direct idempotency check by exact refund reference
            $exactExisting = $db->fetchOne(
                'SELECT id, reference, balance_after, status FROM transactions
                 WHERE reference = :ref AND user_id = :uid AND type = "credit" AND status = "successful"
                 LIMIT 1 FOR UPDATE',
                ['ref' => $refundReference, 'uid' => $userId]
            );
            if ($exactExisting) {
                return [
                    'confirmed' => true,
                    'already_refunded' => true,
                    'refund_reference' => (string)$exactExisting['reference'],
                    'balance_after' => (float)$exactExisting['balance_after'],
                ];
            }

            // 2. Locate and lock original debit transaction if present
            $origTx = null;
            if ($origTxId !== '') {
                $origTx = $db->fetchOne('SELECT * FROM transactions WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $origTxId]);
            } elseif ($origRef !== '') {
                $origTx = $db->fetchOne('SELECT * FROM transactions WHERE reference = :ref LIMIT 1 FOR UPDATE', ['ref' => $origRef]);
            }

            if ($origTx) {
                if ((string)$origTx['user_id'] !== $userId) {
                    Security::logPrivateError('RefundGuardUserMismatch', 'Refund user_id does not match original transaction user_id', [
                        'requested_user' => $userId,
                        'orig_tx_user' => $origTx['user_id'],
                        'orig_ref' => $origRef,
                        'refund_ref' => $refundReference,
                    ]);
                    return [
                        'confirmed' => false,
                        'blocked' => true,
                        'already_refunded' => false,
                        'refund_reference' => null,
                        'balance_after' => null,
                        'reason' => 'Refund rejected: ownership mismatch with original debit transaction.',
                    ];
                }

                if (self::isWalletFundingCredit($origTx) || strtolower((string)($origTx['type'] ?? '')) !== 'debit') {
                    Security::logPrivateError('RefundGuardInvalidOriginType', 'Attempted service refund on non-debit or wallet-funding transaction', [
                        'user_id' => $userId,
                        'orig_tx_id' => $origTx['id'],
                        'orig_type' => $origTx['type'] ?? null,
                        'orig_category' => $origTx['category'] ?? null,
                        'orig_gateway' => $origTx['gateway'] ?? null,
                        'refund_ref' => $refundReference,
                    ]);
                    return [
                        'confirmed' => false,
                        'blocked' => true,
                        'already_refunded' => false,
                        'refund_reference' => null,
                        'balance_after' => null,
                        'reason' => 'Wallet funding credits and non-debit transactions cannot be refunded via service refund paths.',
                    ];
                }
            }

            // 3. Cross-prefix / cross-path collision check (REFUND_, REFUND_WH_, REFUND_VQ_, REFUND_VT_, MREF_, PRT_REF_, REV_)
            $existing = $this->findExistingRefundOrReversal(
                $db,
                $userId,
                $origRef,
                $origTx ? (string)$origTx['id'] : ($origTxId !== '' ? $origTxId : null),
                $orderId !== '' ? $orderId : null,
                $orderNumber !== '' ? $orderNumber : null,
                [$refundReference]
            );

            if ($existing !== null) {
                $existRef = (string)($existing['row']['reference'] ?? $refundReference);
                $existBal = isset($existing['row']['balance_after']) && $existing['row']['balance_after'] !== null
                    ? (float)$existing['row']['balance_after']
                    : ($wallet ? (float)$wallet['balance'] : null);

                if ($existing['kind'] === 'reversal') {
                    Security::logPrivateError('RefundGuardReversalCollision', 'Blocked order refund because original debit was already admin-reversed', [
                        'user_id' => $userId,
                        'orig_ref' => $origRef,
                        'attempted_refund_ref' => $refundReference,
                        'existing_reversal_ref' => $existRef,
                    ]);
                    return [
                        'confirmed' => false,
                        'blocked' => true,
                        'already_reversed' => true,
                        'already_refunded' => false,
                        'refund_reference' => $existRef,
                        'balance_after' => $existBal,
                        'reason' => "Order payment was already reversed by administration ({$existRef}).",
                    ];
                }

                return [
                    'confirmed' => true,
                    'already_refunded' => true,
                    'refund_reference' => $existRef,
                    'balance_after' => $existBal,
                ];
            }

            // 4. Cap refund amount strictly <= original debit (or verified paid cap)
            $effectiveAmount = round($amount, 2);
            if ($origTx) {
                $origAmount = round((float)$origTx['amount'], 2);
                if ($effectiveAmount > $origAmount) {
                    Security::logPrivateError('RefundGuardAmountCapped', 'Requested refund exceeded original debit and was capped', [
                        'user_id' => $userId,
                        'orig_ref' => $origRef,
                        'requested_amount' => $effectiveAmount,
                        'original_amount' => $origAmount,
                    ]);
                    $effectiveAmount = $origAmount;
                }
            } elseif (isset($options['max_refundable_amount'])) {
                $cap = round((float)$options['max_refundable_amount'], 2);
                if ($cap <= 0) {
                    return [
                        'confirmed' => false,
                        'blocked' => true,
                        'already_refunded' => false,
                        'refund_reference' => null,
                        'balance_after' => null,
                        'reason' => 'No refundable payment balance remains.',
                    ];
                }
                if ($effectiveAmount > $cap) {
                    $effectiveAmount = $cap;
                }
            }

            if ($effectiveAmount <= 0) {
                return [
                    'confirmed' => false,
                    'already_refunded' => false,
                    'refund_reference' => $refundReference,
                    'balance_after' => null,
                ];
            }

            $enrichedMeta = is_array($metadata) ? $metadata : [];
            if ($origRef !== '' && empty($enrichedMeta['original_reference'])) {
                $enrichedMeta['original_reference'] = $origRef;
            }
            if ($origTx && empty($enrichedMeta['original_transaction_id'])) {
                $enrichedMeta['original_transaction_id'] = (string)$origTx['id'];
            }

            $idempKey = trim((string)($options['idempotency_key'] ?? ''));
            if ($idempKey === '') {
                $idempStem = $origRef !== '' ? $origRef : $refundReference;
                $idempKey = 'refund:' . mb_substr($idempStem, 0, 90);
            }

            $creditRes = $walletService->credit(
                $userId,
                $effectiveAmount,
                $category,
                $refundReference,
                $description,
                'internal',
                $enrichedMeta,
                $idempKey
            );

            $verified = $db->fetchOne(
                'SELECT id, reference, balance_after, status FROM transactions
                 WHERE (reference = :ref OR idempotency_key = :ikey) AND user_id = :uid AND type = "credit" AND status = "successful"
                 LIMIT 1',
                ['ref' => $refundReference, 'ikey' => $idempKey, 'uid' => $userId]
            );

            $confirmedRef = $verified ? (string)$verified['reference'] : (string)($creditRes['reference'] ?? $refundReference);
            $confirmedBal = $verified ? (float)$verified['balance_after'] : (isset($creditRes['balance_after']) ? (float)$creditRes['balance_after'] : null);

            if (!$verified && !isset($creditRes['balance_after'])) {
                return [
                    'confirmed' => false,
                    'already_refunded' => false,
                    'refund_reference' => $refundReference,
                    'balance_after' => null,
                ];
            }

            if ($origTx) {
                $this->tagOriginalTransactionRefunded(
                    $db,
                    (string)$origTx['id'],
                    $confirmedRef,
                    isset($enrichedMeta['actor_id']) ? (string)$enrichedMeta['actor_id'] : null
                );
            }

            return [
                'confirmed' => true,
                'already_refunded' => !empty($creditRes['duplicate']),
                'refund_reference' => $confirmedRef,
                'balance_after' => $confirmedBal,
                'amount' => $effectiveAmount,
            ];
        });
    }
}
