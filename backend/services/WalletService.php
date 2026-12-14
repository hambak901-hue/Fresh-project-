<?php
/**
 * @file WalletService.php
 * High-Integrity Financial Settlement Engine
 * Guarantees ACID compliance, SELECT ... FOR UPDATE row-level locking,
 * negative balance prevention, idempotency, and immutable double-entry ledger.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use Exception;
use RuntimeException;
use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\Security;

class WalletService
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    /**
     * Normalizes an optional caller idempotency key to NULL or <= 100 chars.
     */
    private function normalizeIdempotencyKey(?string $idempotencyKey): ?string
    {
        if ($idempotencyKey === null) {
            return null;
        }
        $trimmed = trim($idempotencyKey);
        if ($trimmed === '') {
            return null;
        }
        return mb_substr($trimmed, 0, 100);
    }

    /**
     * Verifies that an idempotently replayed transaction matches the requested financial parameters.
     */
    private function assertIdempotentMatch(
        array $existingTx,
        string $userId,
        string $expectedType,
        float $amount,
        string $category
    ): void {
        $sameUser = ((string)($existingTx['user_id'] ?? '') === $userId);
        $sameType = (strtolower((string)($existingTx['type'] ?? '')) === strtolower($expectedType));
        $sameAmount = (abs((float)($existingTx['amount'] ?? 0) - $amount) < 0.01);

        $existingCat = strtolower(trim((string)($existingTx['category'] ?? '')));
        $reqCat = strtolower(trim($category));
        $refundCats = RefundGuardService::REFUND_CATEGORIES;
        $sameCategory = ($existingCat === $reqCat)
            || (in_array($existingCat, $refundCats, true) && in_array($reqCat, $refundCats, true));

        if (!$sameUser || !$sameType || !$sameAmount || !$sameCategory) {
            throw new RuntimeException('Idempotency key conflict: request parameters do not match the original transaction.', 409);
        }
    }

    private function isDuplicateKeyException(Throwable $e): bool
    {
        if ($e instanceof \PDOException) {
            $sqlState = (string)$e->getCode();
            $errCode = isset($e->errorInfo[1]) ? (int)$e->errorInfo[1] : 0;
            if ($sqlState === '23000' || $errCode === 1062) {
                return true;
            }
        }
        $msg = strtolower($e->getMessage());
        return str_contains($msg, 'duplicate entry') || str_contains($msg, 'sqlstate[23000]');
    }

    /**
     * Credits a user's wallet with row locking and writes to immutable ledger.
     */
    public function credit(
        string $userId,
        float $amount,
        string $category,
        string $reference,
        string $description,
        string $gateway = 'internal',
        ?array $metadata = null,
        ?string $idempotencyKey = null
    ): array {
        $amount = round($amount, 2);
        if ($amount <= 0) {
            throw new RuntimeException('Credit amount must be greater than zero.');
        }

        $normKey = $this->normalizeIdempotencyKey($idempotencyKey);
        $inOuterTx = $this->db->getPdo()->inTransaction();

        try {
            return $this->db->withTransaction(function (Database $db) use (
                $userId, $amount, $category, $reference, $description, $gateway, $metadata, $normKey
            ) {
                // 1. Check idempotency_key first (locking row if present)
                if ($normKey !== null) {
                    $existingByKey = $db->fetchOne(
                        'SELECT id, user_id, type, amount, category, reference, status, balance_after FROM transactions WHERE idempotency_key = :ikey LIMIT 1 FOR UPDATE',
                        ['ikey' => $normKey]
                    );
                    if ($existingByKey) {
                        $this->assertIdempotentMatch($existingByKey, $userId, 'credit', $amount, $category);
                        return [
                            'transaction_id' => $existingByKey['id'],
                            'reference' => $existingByKey['reference'],
                            'status' => $existingByKey['status'],
                            'balance_after' => (float)$existingByKey['balance_after'],
                            'duplicate' => true,
                        ];
                    }
                }

                // 2. Check for duplicate transaction reference (Idempotency)
                $existingTx = $db->fetchOne(
                    'SELECT id, user_id, type, amount, category, reference, status, balance_after FROM transactions WHERE reference = :ref LIMIT 1 FOR UPDATE',
                    ['ref' => $reference]
                );
                if ($existingTx) {
                    $this->assertIdempotentMatch($existingTx, $userId, 'credit', $amount, $category);
                    return [
                        'transaction_id' => $existingTx['id'],
                        'reference' => $existingTx['reference'],
                        'status' => $existingTx['status'],
                        'balance_after' => (float)$existingTx['balance_after'],
                        'duplicate' => true,
                    ];
                }

                // Lock the wallet row
                $wallet = $db->lockWalletForUpdate($userId);
                if (!$wallet) {
                    // Auto-create wallet if not present
                    $walletId = Security::generateUuid();
                    $db->execute(
                        'INSERT INTO wallets (id, user_id, balance, currency, ledger_version, status) 
                         VALUES (:id, :user_id, 0.00, "NGN", 0, "active")',
                        ['id' => $walletId, 'user_id' => $userId]
                    );
                    $wallet = $db->lockWalletForUpdate($userId);
                }

                if ($wallet['status'] !== 'active') {
                    throw new RuntimeException("Wallet is {$wallet['status']} and cannot be credited.");
                }

                $balanceBefore = (float)$wallet['balance'];
                $balanceAfter = round($balanceBefore + $amount, 2);
                $newLedgerVersion = ((int)$wallet['ledger_version']) + 1;

                // 1. Update wallet balance
                $db->execute(
                    'UPDATE wallets 
                     SET balance = :balance, ledger_version = :version, updated_at = NOW() 
                     WHERE id = :id',
                    [
                        'balance' => $balanceAfter,
                        'version' => $newLedgerVersion,
                        'id' => $wallet['id'],
                    ]
                );

                // Also synchronize cached column on users table
                $db->execute(
                    'UPDATE users SET wallet_balance = :balance WHERE id = :user_id',
                    ['balance' => $balanceAfter, 'user_id' => $userId]
                );

                // 2. Append to Immutable Wallet Ledger
                $ledgerId = Security::generateUuid();
                $db->execute(
                    'INSERT INTO wallet_ledger 
                     (id, wallet_id, user_id, entry_type, amount, balance_before, balance_after, reference, category, description, created_at)
                     VALUES 
                     (:id, :wallet_id, :user_id, "CREDIT", :amount, :before, :after, :reference, :category, :description, NOW())',
                    [
                        'id' => $ledgerId,
                        'wallet_id' => $wallet['id'],
                        'user_id' => $userId,
                        'amount' => $amount,
                        'before' => $balanceBefore,
                        'after' => $balanceAfter,
                        'reference' => $reference,
                        'category' => $category,
                        'description' => $description,
                    ]
                );

                // 3. Record in Transactions table (with idempotency_key persisted when present)
                $txId = Security::generateUuid();
                try {
                    $db->execute(
                        'INSERT INTO transactions 
                         (id, user_id, type, amount, balance_before, balance_after, category, reference, idempotency_key, gateway, status, description, metadata, created_at)
                         VALUES 
                         (:id, :user_id, "credit", :amount, :before, :after, :category, :reference, :ikey, :gateway, "successful", :description, :meta, NOW())',
                        [
                            'id' => $txId,
                            'user_id' => $userId,
                            'amount' => $amount,
                            'before' => $balanceBefore,
                            'after' => $balanceAfter,
                            'category' => $category,
                            'reference' => $reference,
                            'ikey' => $normKey,
                            'gateway' => $gateway,
                            'description' => $description,
                            'meta' => $metadata ? json_encode($metadata) : null,
                        ]
                    );
                } catch (\Throwable $insertEx) {
                    if ($this->isDuplicateKeyException($insertEx)) {
                        throw $insertEx;
                    }
                    // Legacy fallback if idempotency_key column does not yet exist
                    $db->execute(
                        'INSERT INTO transactions 
                         (id, user_id, type, amount, balance_before, balance_after, category, reference, gateway, status, description, metadata, created_at)
                         VALUES 
                         (:id, :user_id, "credit", :amount, :before, :after, :category, :reference, :gateway, "successful", :description, :meta, NOW())',
                        [
                            'id' => $txId,
                            'user_id' => $userId,
                            'amount' => $amount,
                            'before' => $balanceBefore,
                            'after' => $balanceAfter,
                            'category' => $category,
                            'reference' => $reference,
                            'gateway' => $gateway,
                            'description' => $description,
                            'meta' => $metadata ? json_encode($metadata) : null,
                        ]
                    );
                }

                return [
                    'transaction_id' => $txId,
                    'reference' => $reference,
                    'balance_before' => $balanceBefore,
                    'balance_after' => $balanceAfter,
                    'amount' => $amount,
                    'status' => 'successful',
                ];
            });
        } catch (\Throwable $e) {
            if (!$inOuterTx && $this->isDuplicateKeyException($e)) {
                $existing = null;
                if ($normKey !== null) {
                    $existing = $this->db->fetchOne(
                        'SELECT id, user_id, type, amount, category, reference, status, balance_after FROM transactions WHERE idempotency_key = :ikey LIMIT 1',
                        ['ikey' => $normKey]
                    );
                }
                if (!$existing) {
                    $existing = $this->db->fetchOne(
                        'SELECT id, user_id, type, amount, category, reference, status, balance_after FROM transactions WHERE reference = :ref LIMIT 1',
                        ['ref' => $reference]
                    );
                }
                if ($existing) {
                    $this->assertIdempotentMatch($existing, $userId, 'credit', $amount, $category);
                    return [
                        'transaction_id' => $existing['id'],
                        'reference' => $existing['reference'],
                        'status' => $existing['status'],
                        'balance_after' => (float)$existing['balance_after'],
                        'duplicate' => true,
                    ];
                }
            }
            throw $e;
        }
    }

    /**
     * Debits a user's wallet with row locking, negative balance check, and immutable ledger record.
     */
    public function debit(
        string $userId,
        float $amount,
        string $category,
        string $reference,
        string $description,
        string $gateway = 'internal',
        ?array $metadata = null,
        ?string $idempotencyKey = null
    ): array {
        $amount = round($amount, 2);
        if ($amount <= 0) {
            throw new RuntimeException('Debit amount must be greater than zero.');
        }

        if (AdminOpsContext::isActive()) {
            return (new AdminOpsWalletService($this->db))->debitForService(
                $userId,
                $amount,
                $category,
                $reference,
                $description,
                $metadata,
                $idempotencyKey
            );
        }

        $normKey = $this->normalizeIdempotencyKey($idempotencyKey);
        $inOuterTx = $this->db->getPdo()->inTransaction();

        try {
            return $this->db->withTransaction(function (Database $db) use (
                $userId, $amount, $category, $reference, $description, $gateway, $metadata, $normKey
            ) {
                // 1. Check idempotency_key first (locking row if present)
                if ($normKey !== null) {
                    $existingByKey = $db->fetchOne(
                        'SELECT id, user_id, type, amount, category, reference, status, balance_after FROM transactions WHERE idempotency_key = :ikey LIMIT 1 FOR UPDATE',
                        ['ikey' => $normKey]
                    );
                    if ($existingByKey) {
                        $this->assertIdempotentMatch($existingByKey, $userId, 'debit', $amount, $category);
                        return [
                            'transaction_id' => $existingByKey['id'],
                            'reference' => $existingByKey['reference'],
                            'status' => $existingByKey['status'],
                            'balance_after' => (float)$existingByKey['balance_after'],
                            'duplicate' => true,
                        ];
                    }
                }

                // 2. Check for duplicate transaction reference
                $existingTx = $db->fetchOne(
                    'SELECT id, user_id, type, amount, category, reference, status, balance_after FROM transactions WHERE reference = :ref LIMIT 1 FOR UPDATE',
                    ['ref' => $reference]
                );
                if ($existingTx) {
                    $this->assertIdempotentMatch($existingTx, $userId, 'debit', $amount, $category);
                    return [
                        'transaction_id' => $existingTx['id'],
                        'reference' => $existingTx['reference'],
                        'status' => $existingTx['status'],
                        'balance_after' => (float)$existingTx['balance_after'],
                        'duplicate' => true,
                    ];
                }

                // Lock the wallet row
                $wallet = $db->lockWalletForUpdate($userId);
                if (!$wallet) {
                    throw new RuntimeException('Wallet not found for this user account.');
                }

                if ($wallet['status'] !== 'active') {
                    throw new RuntimeException("Wallet is {$wallet['status']} and cannot be debited.");
                }

                $currentBalance = (float)$wallet['balance'];
                if ($currentBalance < $amount) {
                    $shortfall = $amount - $currentBalance;
                    throw new RuntimeException(sprintf(
                        'Insufficient wallet balance. Available: ₦%s, Required: ₦%s (Shortfall: ₦%s). Please fund your wallet.',
                        number_format($currentBalance, 2),
                        number_format($amount, 2),
                        number_format($shortfall, 2)
                    ));
                }

                $balanceAfter = round($currentBalance - $amount, 2);
                $newLedgerVersion = ((int)$wallet['ledger_version']) + 1;

                // 1. Update wallet balance
                $db->execute(
                    'UPDATE wallets 
                     SET balance = :balance, ledger_version = :version, updated_at = NOW() 
                     WHERE id = :id',
                    [
                        'balance' => $balanceAfter,
                        'version' => $newLedgerVersion,
                        'id' => $wallet['id'],
                    ]
                );

                // Synchronize cached column on users table
                $db->execute(
                    'UPDATE users SET wallet_balance = :balance WHERE id = :user_id',
                    ['balance' => $balanceAfter, 'user_id' => $userId]
                );

                // 2. Append to Immutable Wallet Ledger
                $ledgerId = Security::generateUuid();
                $db->execute(
                    'INSERT INTO wallet_ledger 
                     (id, wallet_id, user_id, entry_type, amount, balance_before, balance_after, reference, category, description, created_at)
                     VALUES 
                     (:id, :wallet_id, :user_id, "DEBIT", :amount, :before, :after, :reference, :category, :description, NOW())',
                    [
                        'id' => $ledgerId,
                        'wallet_id' => $wallet['id'],
                        'user_id' => $userId,
                        'amount' => $amount,
                        'before' => $currentBalance,
                        'after' => $balanceAfter,
                        'reference' => $reference,
                        'category' => $category,
                        'description' => $description,
                    ]
                );

                // 3. Record in Transactions table
                $txId = Security::generateUuid();
                try {
                    $db->execute(
                        'INSERT INTO transactions 
                         (id, user_id, type, amount, balance_before, balance_after, category, reference, idempotency_key, gateway, status, description, metadata, created_at)
                         VALUES 
                         (:id, :user_id, "debit", :amount, :before, :after, :category, :reference, :ikey, :gateway, "successful", :description, :meta, NOW())',
                        [
                            'id' => $txId,
                            'user_id' => $userId,
                            'amount' => $amount,
                            'before' => $currentBalance,
                            'after' => $balanceAfter,
                            'category' => $category,
                            'reference' => $reference,
                            'ikey' => $normKey,
                            'gateway' => $gateway,
                            'description' => $description,
                            'meta' => $metadata ? json_encode($metadata) : null,
                        ]
                    );
                } catch (\Throwable $insertEx) {
                    if ($this->isDuplicateKeyException($insertEx)) {
                        throw $insertEx;
                    }
                    // Legacy fallback if idempotency_key column does not yet exist
                    $db->execute(
                        'INSERT INTO transactions 
                         (id, user_id, type, amount, balance_before, balance_after, category, reference, gateway, status, description, metadata, created_at)
                         VALUES 
                         (:id, :user_id, "debit", :amount, :before, :after, :category, :reference, :gateway, "successful", :description, :meta, NOW())',
                        [
                            'id' => $txId,
                            'user_id' => $userId,
                            'amount' => $amount,
                            'before' => $currentBalance,
                            'after' => $balanceAfter,
                            'category' => $category,
                            'reference' => $reference,
                            'gateway' => $gateway,
                            'description' => $description,
                            'meta' => $metadata ? json_encode($metadata) : null,
                        ]
                    );
                }

                return [
                    'transaction_id' => $txId,
                    'reference' => $reference,
                    'balance_before' => $currentBalance,
                    'balance_after' => $balanceAfter,
                    'amount' => $amount,
                    'status' => 'successful',
                ];
            });
        } catch (\Throwable $e) {
            if (!$inOuterTx && $this->isDuplicateKeyException($e)) {
                $existing = null;
                if ($normKey !== null) {
                    $existing = $this->db->fetchOne(
                        'SELECT id, user_id, type, amount, category, reference, status, balance_after FROM transactions WHERE idempotency_key = :ikey LIMIT 1',
                        ['ikey' => $normKey]
                    );
                }
                if (!$existing) {
                    $existing = $this->db->fetchOne(
                        'SELECT id, user_id, type, amount, category, reference, status, balance_after FROM transactions WHERE reference = :ref LIMIT 1',
                        ['ref' => $reference]
                    );
                }
                if ($existing) {
                    $this->assertIdempotentMatch($existing, $userId, 'debit', $amount, $category);
                    return [
                        'transaction_id' => $existing['id'],
                        'reference' => $existing['reference'],
                        'status' => $existing['status'],
                        'balance_after' => (float)$existing['balance_after'],
                        'duplicate' => true,
                    ];
                }
            }
            throw $e;
        }
    }

    /**
     * Attempts a wallet refund guarded against cross-prefix duplicates, prior admin reversals,
     * wallet-funding origin refunds, and over-refunds, and verifies the ledger credit row.
     */
    public function attemptConfirmedRefund(
        string $userId,
        float $amount,
        string $category,
        string $refundReference,
        string $description,
        ?array $metadata = null,
        array $guardOptions = []
    ): array {
        if ($amount <= 0) {
            return [
                'confirmed' => false,
                'already_refunded' => false,
                'refund_reference' => $refundReference,
                'balance_after' => null,
            ];
        }

        // Route ADMIN_INTERNAL refunds (both synchronous and delayed webhook/poll) exclusively to Admin Operations Wallet
        $opsTxId = null;
        try {
            $opsSvc = new AdminOpsWalletService($this->db);
            $opsTxId = AdminOpsContext::isActive() ? AdminOpsContext::getLastOpsTxId() : null;
            if (!$opsTxId) {
                $matchedOps = $opsSvc->findOpsTransactionForRefund($refundReference, $metadata);
                if ($matchedOps && !empty($matchedOps['id'])) {
                    $opsTxId = (string)$matchedOps['id'];
                }
            }
            if ($opsTxId) {
                return $opsSvc->refundForFailedService($opsTxId, $amount, $refundReference, $description);
            }
        } catch (\Throwable $opsErr) {
            if (AdminOpsContext::isActive() || $opsTxId !== null) {
                Security::logPrivateError('AdminOpsRefund', $opsErr, ['refund_ref' => $refundReference, 'ops_tx_id' => $opsTxId]);
                return [
                    'confirmed' => false,
                    'already_refunded' => false,
                    'refund_reference' => $refundReference,
                    'balance_after' => null,
                    'execution_context' => 'ADMIN_INTERNAL',
                ];
            }
        }

        try {
            $guard = new RefundGuardService($this->db);
            $result = $guard->guardAndIssueOrderRefund(
                $this,
                $userId,
                $amount,
                $category,
                $refundReference,
                $description,
                $metadata,
                $guardOptions
            );

            if (empty($result['confirmed']) && empty($result['blocked'])) {
                Security::logPrivateError('WalletRefundVerification', 'Credit returned without confirmed ledger row', [
                    'user_id' => $userId,
                    'refund_ref' => $refundReference,
                    'amount' => $amount,
                ]);
            }

            return $result;
        } catch (\Throwable $e) {
            Security::logPrivateError('WalletRefund', $e, [
                'user_id' => $userId,
                'refund_ref' => $refundReference,
                'amount' => $amount,
                'category' => $category,
            ]);
            return [
                'confirmed' => false,
                'already_refunded' => false,
                'refund_reference' => $refundReference,
                'balance_after' => null,
            ];
        }
    }

    /**
     * Fetch user wallet summary with real-time totals from DB.
     */
    public function getSummary(string $userId): array
    {
        $wallet = $this->db->fetchOne(
            'SELECT balance, currency, status, ledger_version, updated_at FROM wallets WHERE user_id = :uid',
            ['uid' => $userId]
        );

        $stats = $this->db->fetchOne(
            'SELECT 
                COUNT(*) as total_count,
                SUM(CASE WHEN type = "credit" AND status = "successful" THEN amount ELSE 0 END) as total_credited,
                SUM(CASE WHEN type = "debit" AND status = "successful" THEN amount ELSE 0 END) as total_spent,
                SUM(CASE WHEN status = "successful" THEN 1 ELSE 0 END) as successful_count,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) as pending_count,
                SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) as failed_count
             FROM transactions 
             WHERE user_id = :uid',
            ['uid' => $userId]
        );

        return [
            'balance' => (float)($wallet['balance'] ?? 0),
            'currency' => $wallet['currency'] ?? 'NGN',
            'status' => $wallet['status'] ?? 'active',
            'ledger_version' => (int)($wallet['ledger_version'] ?? 0),
            'total_transactions' => (int)($stats['total_count'] ?? 0),
            'total_funded' => (float)($stats['total_credited'] ?? 0),
            'total_spent' => (float)($stats['total_spent'] ?? 0),
            'successful_count' => (int)($stats['successful_count'] ?? 0),
            'pending_count' => (int)($stats['pending_count'] ?? 0),
            'failed_count' => (int)($stats['failed_count'] ?? 0),
        ];
    }

    /**
     * Reversal of an existing transaction with strict row-locking, cross-prefix mutual exclusion, and audit logging.
     */
    public function reverseTransaction(string $transactionId, string $adminId, string $reason, array $extraMetadata = []): array
    {
        $cleanReason = trim($reason);
        if ($cleanReason === '' || mb_strlen($cleanReason) < 4) {
            throw new RuntimeException('A clear reversal reason (at least 4 characters) is required.');
        }

        return $this->db->withTransaction(function (Database $db) use ($transactionId, $adminId, $cleanReason, $extraMetadata) {
            $tx = $db->fetchOne('SELECT * FROM transactions WHERE id = :id FOR UPDATE', ['id' => $transactionId]);
            if (!$tx) {
                throw new RuntimeException('Transaction not found for reversal.');
            }

            $guard = new RefundGuardService($db);
            $meta = $guard->assertCanReverseTransaction($db, $tx);

            $userId = (string)$tx['user_id'];
            $origRef = (string)($tx['reference'] ?? '');
            $origCat = strtolower(trim((string)($tx['category'] ?? '')));

            $amount = (float)$tx['amount'];
            if ($amount <= 0) {
                throw new RuntimeException('Transaction amount must be positive to reverse.');
            }

            $reference = 'REV_' . strtoupper(substr(hash('sha256', $transactionId), 0, 12));
            $idempKey = 'rev:' . mb_substr($transactionId, 0, 90);
            $reversalMeta = array_merge($extraMetadata, [
                'original_transaction_id' => $transactionId,
                'original_reference' => $origRef,
                'original_category' => $origCat,
                'original_gateway' => (string)($tx['gateway'] ?? 'internal'),
                'reversed_by' => $adminId,
                'reversal_reason' => $cleanReason,
            ]);
            if (!empty($meta['funding_method'])) {
                $reversalMeta['original_funding_method'] = $meta['funding_method'];
            }

            // If original transaction was DEBIT, reversing it means CREDITING the user back
            // If original transaction was CREDIT, reversing it means DEBITING the user
            if ($tx['type'] === 'debit') {
                $result = $this->credit(
                    $userId,
                    $amount,
                    'reversal',
                    $reference,
                    "Reversal of #{$origRef}: {$cleanReason}",
                    (string)($tx['gateway'] ?? 'internal'),
                    $reversalMeta,
                    $idempKey
                );
            } else {
                $result = $this->debit(
                    $userId,
                    $amount,
                    'reversal',
                    $reference,
                    "Reversal of #{$origRef}: {$cleanReason}",
                    (string)($tx['gateway'] ?? 'internal'),
                    $reversalMeta,
                    $idempKey
                );
            }

            // Mark original transaction as reversed in metadata without altering historical amount/status
            $meta['reversed_at'] = date('Y-m-d H:i:s');
            $meta['reversed_by'] = $adminId;
            $meta['reversal_reference'] = $reference;
            $meta['reversal_reason'] = $cleanReason;
            if (!empty($extraMetadata)) {
                $meta['reversal_details'] = $extraMetadata;
            }

            $db->execute(
                'UPDATE transactions SET metadata = :meta WHERE id = :id',
                ['meta' => json_encode($meta, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 'id' => $transactionId]
            );

            // Audit log for treasury compliance
            try {
                $adminRow = $db->fetchOne('SELECT email FROM users WHERE id = :id LIMIT 1', ['id' => $adminId]);
                $db->execute(
                    'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
                     VALUES (:id, :uid, :uem, "ADMIN_TX_REVERSAL", :det, :ip, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $adminId,
                        'uem' => (string)($adminRow['email'] ?? $adminId),
                        'det' => json_encode([
                            'transaction_id' => $transactionId,
                            'original_reference' => $origRef,
                            'reversal_reference' => $reference,
                            'target_user_id' => $userId,
                            'original_type' => $tx['type'],
                            'amount' => $amount,
                            'reason' => $cleanReason,
                            'extra' => $extraMetadata,
                        ]),
                        'ip' => Security::resolveClientIp(),
                    ]
                );
            } catch (\Throwable) {
            }

            return array_merge($result, [
                'reversal_reference' => $reference,
                'original_transaction_id' => $transactionId,
                'original_reference' => $origRef,
            ]);
        });
    }

    /**
     * Get detailed, filterable official customer financial statement
     */
    public function getStatement(string $userId, ?string $startDate = null, ?string $endDate = null, ?string $category = null, ?string $type = null): array
    {
        $wallet = $this->db->fetchOne('SELECT balance, currency, status FROM wallets WHERE user_id = :uid', ['uid' => $userId]);
        $user = $this->db->fetchOne('SELECT id, full_name, email, phone_number, created_at FROM users WHERE id = :uid', ['uid' => $userId]);

        $sql = 'SELECT id, type, amount, balance_before, balance_after, category, reference, gateway, status, description, created_at 
                FROM transactions 
                WHERE user_id = :uid ';
        $params = ['uid' => $userId];

        if (!empty($startDate)) {
            $sql .= 'AND created_at >= :start ';
            $params['start'] = $startDate . ' 00:00:00';
        }
        if (!empty($endDate)) {
            $sql .= 'AND created_at <= :end ';
            $params['end'] = $endDate . ' 23:59:59';
        }
        if (!empty($category) && $category !== 'all') {
            $sql .= 'AND category = :cat ';
            $params['cat'] = $category;
        }
        if (!empty($type) && $type !== 'all') {
            $sql .= 'AND type = :type ';
            $params['type'] = strtolower($type);
        }

        $sql .= 'ORDER BY created_at DESC LIMIT 500';

        $txns = $this->db->fetchAll($sql, $params);
        $totalCredits = 0.0;
        $totalDebits = 0.0;

        foreach ($txns as &$t) {
            $t['amount'] = (float)$t['amount'];
            $t['balance_before'] = (float)$t['balance_before'];
            $t['balance_after'] = (float)$t['balance_after'];
            if ($t['status'] === 'successful') {
                if ($t['type'] === 'credit') {
                    $totalCredits += $t['amount'];
                } else {
                    $totalDebits += $t['amount'];
                }
            }
        }

        return [
            'account' => [
                'userId' => $userId,
                'name' => $user['full_name'] ?? 'HambakTech Customer',
                'email' => $user['email'] ?? '',
                'phone' => $user['phone_number'] ?? '',
                'currentBalance' => (float)($wallet['balance'] ?? 0.00),
                'currency' => $wallet['currency'] ?? 'NGN',
                'status' => $wallet['status'] ?? 'active',
            ],
            'statement' => [
                'totalCredits' => $totalCredits,
                'totalDebits' => $totalDebits,
                'transactionCount' => count($txns),
                'generatedAt' => date('c'),
                'transactions' => $txns,
            ],
        ];
    }
}
