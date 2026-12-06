<?php
/**
 * @file AccountingReconciliationService.php
 * Non-Destructive Full Financial Reconciliation (A–J), Accounting Integrity Validator,
 * and Auditable Controlled Accounting Adjustment Engine (Prompt 2).
 *
 * Strictly reuses HAMBAK's existing accounting_entries, wallet_ledger, wallets, users,
 * transactions, and service order tables. Does NOT introduce a second accounting system.
 * NEVER auto-mutates any customer wallet balance or silently overwrites historical records.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use HambakTech\Core\SchemaSync;
use Throwable;

class AccountingReconciliationService
{
    private Database $db;

    public const REFUND_PREFIX_REGEX = '/^(REFUND_VT_|REFUND_WH_|REFUND_VQ_|REFUND_|MREF_|PRT_REF_|REV_)/i';
    public const REFUND_CATEGORIES = [
        'refund',
        'modification_refund',
        'enrolment_refund',
        'additional_service_refund',
        'printing_refund',
        'reversal',
    ];

    public const ALLOWED_TYPES = [
        'refund_correction',
        'cost_separation',
        'wallet_reconciliation',
        'revenue_correction',
        'provider_cost_correction',
        'fee_correction',
        'expense_correction',
        'opening_balance_note',
    ];

    public const ALLOWED_ACCOUNTS = [
        'REVENUE_WEBSITE',
        'REVENUE_PHYSICAL',
        'COST_EXTERNAL_PROVIDER',
        'COST_INTERNAL_MANUAL',
        'COST_OTHER_DIRECT',
        'LIABILITY_CUSTOMER_WALLETS',
        'FEE_GATEWAY',
        'EXPENSE_OPERATING',
        'COMMISSION_REFERRAL',
        'REFUND_REVERSAL',
    ];

    public const ALLOWED_CLASSIFICATIONS = [
        'confirmed_loss',
        'accounting_distortion',
        'legacy_migration',
        'opening_balance',
        'internal_admin_activity',
        'missing_ledger_entry',
        'duplicate_entry',
        'incorrect_historical_adjustment',
        'timing_difference',
        'unresolved',
    ];

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
        SchemaSync::syncAccountingReconciliationSchema($this->db);
    }

    private static function uuid(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
    }

    private static function generateAdjustmentRef(): string
    {
        return 'ADJ-' . gmdate('Ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
    }

    private static function decodeMeta(mixed $raw): array
    {
        if (is_array($raw)) {
            return $raw;
        }
        if (is_string($raw) && $raw !== '') {
            $decoded = json_decode($raw, true);
            return is_array($decoded) ? $decoded : [];
        }
        return [];
    }

    /**
     * Runs the complete non-destructive A–J reconciliation suite across HAMBAK's live database.
     * Separates timing differences from permanent discrepancies and confirmed losses from
     * accounting distortions. Never modifies balances or historical records.
     */
    public function runFullReconciliationSuite(): array
    {
        $sectionA = $this->reconcileWalletsVsLedger();
        $sectionF = $this->reconcileRefundRecords();
        $sectionI = $this->reconcileCostSeparationAndManualCosts();
        $sectionB = $this->reconcileWalletDeductionsVsOrders();
        $sectionC = $this->reconcileRevenueVsCharges();
        $sectionD = $this->reconcileProviderExpenditure();
        $sectionE = $this->reconcilePaystackFunding();
        $sectionG = $this->reconcileCommissions();
        $sectionH = $this->reconcileAccountingEntriesVsTransactions();
        $sectionJ = $this->reconcileBusinessExpenses();
        $integrity = $this->validateAccountingIntegrity();

        $adjustmentsSummary = $this->db->fetchOne(
            'SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN approval_status = "pending" THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN approval_status = "approved" THEN 1 ELSE 0 END) AS approved_count,
                SUM(CASE WHEN approval_status = "rejected" THEN 1 ELSE 0 END) AS rejected_count,
                SUM(CASE WHEN approval_status = "voided" THEN 1 ELSE 0 END) AS voided_count
             FROM accounting_adjustments'
        ) ?: [];

        return [
            'generated_at' => gmdate('c'),
            'non_destructive' => true,
            'overview' => [
                'wallet_discrepancy_accounts' => $sectionA['discrepancy_count'],
                'refund_records_audited' => $sectionF['total_refunds'],
                'refund_double_reversal_count' => $sectionF['double_reversal_count'],
                'refund_phantom_loss_total' => $sectionF['phantom_loss_distortion_total'],
                'refund_confirmed_provider_loss_total' => $sectionF['confirmed_provider_loss_total'],
                'incomplete_cost_separation_count' => $sectionI['incomplete_cost_separation_count'],
                'unverified_cost_entries_count' => $sectionI['unverified_cost_count'],
                'integrity_passed_count' => $integrity['passed_count'],
                'integrity_total_count' => $integrity['total_count'],
                'adjustments' => [
                    'total' => (int)($adjustmentsSummary['total'] ?? 0),
                    'pending' => (int)($adjustmentsSummary['pending_count'] ?? 0),
                    'approved' => (int)($adjustmentsSummary['approved_count'] ?? 0),
                    'rejected' => (int)($adjustmentsSummary['rejected_count'] ?? 0),
                    'voided' => (int)($adjustmentsSummary['voided_count'] ?? 0),
                ],
            ],
            'A_wallets_vs_ledger' => $sectionA,
            'B_deductions_vs_orders' => $sectionB,
            'C_revenue_vs_charges' => $sectionC,
            'D_provider_expenditure' => $sectionD,
            'E_paystack_funding' => $sectionE,
            'F_refund_reconciliation' => $sectionF,
            'G_commissions' => $sectionG,
            'H_entries_vs_transactions' => $sectionH,
            'I_cost_separation_and_manual' => $sectionI,
            'J_business_expenses' => $sectionJ,
            'integrity_validation' => $integrity,
        ];
    }

    /**
     * A. 3-Way Wallet Balance Reconciliation:
     *    users.wallet_balance vs wallets.balance vs wallet_ledger net movement vs transactions net movement.
     *    Flags discrepancies WITHOUT modifying any customer or admin wallet balance.
     */
    public function reconcileWalletsVsLedger(): array
    {
        $rows = $this->db->fetchAll(
            'SELECT
                u.id, u.full_name, u.email, u.role, u.status, u.created_at,
                ROUND(COALESCE(u.wallet_balance, 0), 2) AS users_balance,
                ROUND(COALESCE(w.balance, 0), 2) AS wallets_balance,
                (w.user_id IS NOT NULL) AS has_wallet_row,
                ROUND(COALESCE(wl.ledger_net, 0), 2) AS ledger_net_movement,
                COALESCE(wl.ledger_count, 0) AS ledger_entry_count,
                wl.first_balance_before AS ledger_opening_balance,
                wl.last_balance_after AS ledger_closing_balance,
                ROUND(COALESCE(tx.tx_net, 0), 2) AS transactions_net_movement,
                COALESCE(tx.tx_count, 0) AS tx_count,
                COALESCE(tx.admin_adj_count, 0) AS admin_adjustment_count
             FROM users u
             LEFT JOIN wallets w ON w.user_id = u.id
             LEFT JOIN (
                 SELECT
                     user_id,
                     COUNT(*) AS ledger_count,
                     SUM(CASE WHEN LOWER(entry_type) = "credit" THEN amount ELSE -amount END) AS ledger_net,
                     SUBSTRING_INDEX(GROUP_CONCAT(balance_before ORDER BY created_at ASC, id ASC), ",", 1) AS first_balance_before,
                     SUBSTRING_INDEX(GROUP_CONCAT(balance_after ORDER BY created_at DESC, id DESC), ",", 1) AS last_balance_after
                 FROM wallet_ledger
                 GROUP BY user_id
             ) wl ON wl.user_id = u.id
             LEFT JOIN (
                 SELECT
                     user_id,
                     COUNT(*) AS tx_count,
                     SUM(CASE WHEN LOWER(type) = "credit" THEN amount ELSE -amount END) AS tx_net,
                     SUM(CASE WHEN category IN ("manual_adjustment", "administrative_adjustment", "admin_credit", "admin_debit") THEN 1 ELSE 0 END) AS admin_adj_count
                 FROM transactions
                 WHERE status = "successful"
                 GROUP BY user_id
             ) tx ON tx.user_id = u.id'
        );

        $discrepancies = [];
        $totalUserWalletLiability = 0.0;
        $totalLedgerNet = 0.0;

        foreach ($rows as $r) {
            $uBal = round((float)$r['users_balance'], 2);
            $wBal = $r['has_wallet_row'] ? round((float)$r['wallets_balance'], 2) : $uBal;
            $lNet = round((float)$r['ledger_net_movement'], 2);
            $tNet = round((float)$r['transactions_net_movement'], 2);
            $opening = $r['ledger_opening_balance'] !== null && $r['ledger_opening_balance'] !== ''
                ? round((float)$r['ledger_opening_balance'], 2)
                : 0.0;
            $closing = $r['ledger_closing_balance'] !== null && $r['ledger_closing_balance'] !== ''
                ? round((float)$r['ledger_closing_balance'], 2)
                : null;

            if (strtolower((string)$r['role']) === 'customer') {
                $totalUserWalletLiability += $wBal;
                $totalLedgerNet += $lNet;
            }

            $driftUserVsWallet = round($wBal - $uBal, 2);
            $driftWalletVsLedger = round($wBal - $lNet, 2);
            $driftWalletVsTx = round($wBal - $tNet, 2);
            $ledgerChainGap = ($closing !== null) ? round(($opening + $lNet) - $closing, 2) : 0.0;

            if (
                abs($driftUserVsWallet) > 0.01
                || abs($driftWalletVsLedger) > 0.01
                || abs($driftWalletVsTx) > 0.01
                || abs($ledgerChainGap) > 0.01
            ) {
                // Classify likely cause conservatively (never blindly assume safe to adjust)
                $likelyCause = 'unresolved';
                if (abs($opening) > 0.01 && abs(($opening + $lNet) - $wBal) <= 0.01) {
                    $likelyCause = 'opening_balance';
                } elseif ((int)$r['ledger_entry_count'] === 0 && (int)$r['tx_count'] > 0) {
                    $likelyCause = 'legacy_migration';
                } elseif ((int)$r['ledger_entry_count'] < (int)$r['tx_count'] && abs($driftWalletVsTx) <= 0.01) {
                    $likelyCause = 'missing_ledger_entry';
                } elseif (in_array(strtolower((string)$r['role']), ['admin', 'superadmin'], true)) {
                    $likelyCause = 'internal_admin_activity';
                } elseif ((int)$r['admin_adjustment_count'] > 0) {
                    $likelyCause = 'incorrect_historical_adjustment';
                }

                $discrepancies[] = [
                    'user_id' => (string)$r['id'],
                    'full_name' => (string)($r['full_name'] ?? ''),
                    'email' => (string)($r['email'] ?? ''),
                    'role' => (string)($r['role'] ?? 'customer'),
                    'users_wallet_balance' => $uBal,
                    'wallets_balance' => $wBal,
                    'wallet_ledger_net' => $lNet,
                    'ledger_opening_balance' => $opening,
                    'ledger_closing_balance' => $closing,
                    'ledger_chain_gap' => $ledgerChainGap,
                    'transactions_net' => $tNet,
                    'ledger_entry_count' => (int)$r['ledger_entry_count'],
                    'tx_count' => (int)$r['tx_count'],
                    'admin_adjustment_count' => (int)$r['admin_adjustment_count'],
                    'drift_user_vs_wallet' => $driftUserVsWallet,
                    'drift_wallet_vs_ledger' => $driftWalletVsLedger,
                    'drift_wallet_vs_tx' => $driftWalletVsTx,
                    'likely_classification' => $likelyCause,
                    'action_required' => 'Requires documented reconciliation decision before any balance change.',
                ];
            }
        }

        return [
            'accounts_scanned' => count($rows),
            'discrepancy_count' => count($discrepancies),
            'total_customer_wallet_liability' => round($totalUserWalletLiability, 2),
            'total_customer_ledger_net' => round($totalLedgerNet, 2),
            'accounts' => $discrepancies,
        ];
    }

    /**
     * F. Detailed Refund Accounting Reconciliation:
     *    Inspects EVERY refund transaction and compares original charge, original revenue entry,
     *    original provider cost, provider status, refund credit, and existing accounting treatment.
     *    Explicitly flags double-reversal profit distortions vs true unreversed provider losses.
     */
    public function reconcileRefundRecords(): array
    {
        $txRows = $this->db->fetchAll(
            'SELECT id, user_id, type, category, gateway, reference, amount, status, description, metadata, created_at
             FROM transactions
             WHERE status = "successful"
             ORDER BY created_at DESC'
        );

        $txByRef = [];
        $txById = [];
        foreach ($txRows as $t) {
            $txById[(string)$t['id']] = $t;
            $ref = (string)($t['reference'] ?? '');
            if ($ref !== '') {
                $txByRef[$ref] = $t;
            }
        }

        $entriesBySourceId = [];
        foreach ($this->db->fetchAll(
            'SELECT id, entry_number, source_id, entry_category, reference, gross_amount, revenue_amount, cost_amount, net_profit_impact, is_reversed, metadata
             FROM accounting_entries
             WHERE source_origin = "website" AND source_table = "transactions"'
        ) as $e) {
            $entriesBySourceId[(string)$e['source_id']][] = $e;
        }

        $telecomByRef = [];
        try {
            foreach ($this->db->fetchAll('SELECT id, reference, provider_ref, status, amount, cost_price, provider_id, metadata FROM telecom_orders') as $o) {
                if (!empty($o['reference'])) {
                    $telecomByRef[(string)$o['reference']] = $o;
                }
                if (!empty($o['provider_ref'])) {
                    $telecomByRef[(string)$o['provider_ref']] = $o;
                }
            }
        } catch (Throwable) {
        }

        $verifByRef = [];
        try {
            foreach ($this->db->fetchAll('SELECT id, reference, status, cost, provider_cost, internal_fulfilment_cost, fulfilment_mode FROM verification_records') as $v) {
                if (!empty($v['reference'])) {
                    $verifByRef[(string)$v['reference']] = $v;
                }
            }
        } catch (Throwable) {
        }

        $modByRef = [];
        try {
            foreach ($this->db->fetchAll('SELECT id, payment_reference, status, customer_price, provider_cost, internal_fulfilment_cost, fulfilment_mode FROM modification_requests') as $m) {
                if (!empty($m['payment_reference'])) {
                    $modByRef[(string)$m['payment_reference']] = $m;
                }
            }
        } catch (Throwable) {
        }

        $ledgerByRef = [];
        try {
            foreach ($this->db->fetchAll('SELECT reference, SUM(CASE WHEN LOWER(entry_type) = "credit" THEN amount ELSE -amount END) AS net_amt, COUNT(*) AS cnt FROM wallet_ledger GROUP BY reference') as $wl) {
                $ledgerByRef[(string)$wl['reference']] = $wl;
            }
        } catch (Throwable) {
        }

        $records = [];
        $totalRefundAmt = 0.0;
        $doubleReversalCount = 0;
        $phantomLossTotal = 0.0;
        $confirmedProviderLossTotal = 0.0;
        $unmatchedRefundCount = 0;
        $duplicateRefundRefs = [];
        $seenOrigRefs = [];

        foreach ($txRows as $tx) {
            $type = strtolower((string)($tx['type'] ?? ''));
            $cat = strtolower((string)($tx['category'] ?? ''));
            $ref = (string)($tx['reference'] ?? '');
            $isRefund = ($type === 'credit') && (
                preg_match(self::REFUND_PREFIX_REGEX, $ref) === 1
                || in_array($cat, self::REFUND_CATEGORIES, true)
            );
            if (!$isRefund) {
                continue;
            }

            $refundAmt = round((float)$tx['amount'], 2);
            $totalRefundAmt += $refundAmt;
            $meta = self::decodeMeta($tx['metadata'] ?? null);
            $origRef = trim((string)($meta['original_reference'] ?? $meta['reversed_reference'] ?? ''));
            if ($origRef === '') {
                $origRef = preg_replace(self::REFUND_PREFIX_REGEX, '', $ref) ?? $ref;
            }

            $origTx = $txByRef[$origRef] ?? null;
            $origCharge = $origTx ? round((float)$origTx['amount'], 2) : null;
            $isPartial = ($origCharge !== null && $refundAmt < $origCharge - 0.01);

            if ($origRef !== '') {
                if (!isset($seenOrigRefs[$origRef])) {
                    $seenOrigRefs[$origRef] = 0.0;
                }
                $seenOrigRefs[$origRef] = round($seenOrigRefs[$origRef] + $refundAmt, 2);
                if ($origCharge !== null && $seenOrigRefs[$origRef] > $origCharge + 0.01) {
                    $duplicateRefundRefs[] = $origRef;
                }
            }

            $refEntries = $entriesBySourceId[(string)$tx['id']] ?? [];
            $refEntry = $refEntries[0] ?? null;
            $origEntries = $origTx ? ($entriesBySourceId[(string)$origTx['id']] ?? []) : [];
            $origEntry = $origEntries[0] ?? null;

            $tOrd = $telecomByRef[$origRef] ?? null;
            $vRec = $verifByRef[$origRef] ?? null;
            $mReq = $modByRef[$origRef] ?? null;
            $providerStatus = $tOrd['status'] ?? ($vRec['status'] ?? ($mReq['status'] ?? 'unknown'));
            $origProviderCost = 0.0;
            $providerActualCostIncurred = false;
            if ($tOrd) {
                $origProviderCost = round((float)($tOrd['cost_price'] ?? 0), 2);
                $tMeta = self::decodeMeta($tOrd['metadata'] ?? null);
                $extracted = ProviderCostExtractor::extract((string)($tOrd['provider_id'] ?? ''), $tMeta, $origProviderCost, (float)($tOrd['amount'] ?? 0));
                if (!empty($extracted['actual_cost_available']) && (float)($extracted['external_provider_cost'] ?? 0) > 0 && empty($tMeta['provider_reversed'])) {
                    $providerActualCostIncurred = true;
                    $origProviderCost = round((float)$extracted['external_provider_cost'], 2);
                }
            } elseif ($vRec) {
                $origProviderCost = round((float)($vRec['provider_cost'] ?? 0), 2);
            } elseif ($mReq) {
                $origProviderCost = round((float)($mReq['provider_cost'] ?? 0), 2);
            }

            $origRevEntry = $origEntry ? round((float)$origEntry['revenue_amount'], 2) : null;
            $refundRevEntry = $refEntry ? round((float)$refEntry['revenue_amount'], 2) : null;
            $combinedRev = ($origRevEntry ?? 0.0) + ($refundRevEntry ?? 0.0);
            $expectedNetRev = ($origCharge !== null) ? round($origCharge - $refundAmt, 2) : 0.0;

            $doubleReversal = ($origEntry !== null && $refEntry !== null && $origRevEntry === 0.0 && $refundRevEntry < 0.0);
            $distortionAmt = 0.0;
            if ($doubleReversal) {
                $doubleReversalCount++;
                $distortionAmt = round(abs($refundRevEntry), 2);
                $phantomLossTotal += $distortionAmt;
            }
            if ($providerActualCostIncurred) {
                $confirmedProviderLossTotal += $origProviderCost;
            }
            if ($origTx === null) {
                $unmatchedRefundCount++;
            }

            $wlInfo = $ledgerByRef[$ref] ?? null;
            $walletLedgerCredit = $wlInfo ? round((float)$wlInfo['net_amt'], 2) : null;

            $records[] = [
                'refund_tx_id' => (string)$tx['id'],
                'refund_reference' => $ref,
                'original_reference' => $origRef,
                'occurred_at' => (string)$tx['created_at'],
                'user_id' => (string)$tx['user_id'],
                'original_customer_charge' => $origCharge,
                'refund_amount' => $refundAmt,
                'is_partial_refund' => $isPartial,
                'wallet_ledger_credit' => $walletLedgerCredit,
                'wallet_matches_refund' => $walletLedgerCredit !== null && abs($walletLedgerCredit - $refundAmt) <= 0.01,
                'provider_fulfilment_status' => (string)$providerStatus,
                'original_provider_cost' => $origProviderCost,
                'provider_cost_actually_incurred' => $providerActualCostIncurred,
                'original_revenue_entry' => $origRevEntry,
                'refund_revenue_entry' => $refundRevEntry,
                'combined_recorded_revenue' => round($combinedRev, 2),
                'expected_net_revenue' => $expectedNetRev,
                'existing_refund_category' => $refEntry['entry_category'] ?? 'missing_accounting_entry',
                'double_reversal_detected' => $doubleReversal,
                'phantom_loss_distortion' => $distortionAmt,
                'classification' => $providerActualCostIncurred
                    ? 'confirmed_loss'
                    : ($doubleReversal ? 'accounting_distortion' : ($origTx === null ? 'unresolved_unmatched' : 'reconciled')),
            ];
        }

        return [
            'total_refunds' => count($records),
            'total_refund_amount' => round($totalRefundAmt, 2),
            'double_reversal_count' => $doubleReversalCount,
            'phantom_loss_distortion_total' => round($phantomLossTotal, 2),
            'confirmed_provider_loss_total' => round($confirmedProviderLossTotal, 2),
            'unmatched_refund_count' => $unmatchedRefundCount,
            'over_refunded_original_refs' => array_values(array_unique($duplicateRefundRefs)),
            'records' => $records,
        ];
    }

    /**
     * I. Cost Separation & Manual Fulfilment Cost Reconciliation:
     *    Identifies entries missing explicit external_provider_cost / internal_fulfilment_cost
     *    separation and entries with unverified cost (requires_reconciliation). Never fabricates costs.
     */
    public function reconcileCostSeparationAndManualCosts(): array
    {
        $entries = $this->db->fetchAll(
            'SELECT id, entry_number, source_id, service_domain, reference, gross_amount, revenue_amount, cost_amount, net_profit_impact, reconciliation_status, metadata, occurred_at
             FROM accounting_entries
             WHERE is_reversed = 0 AND entry_category = "website_service_sale"
             ORDER BY occurred_at DESC'
        );

        $incomplete = [];
        $unverified = [];
        $totalExt = 0.0;
        $totalInt = 0.0;
        $totalCost = 0.0;

        foreach ($entries as $e) {
            $meta = self::decodeMeta($e['metadata'] ?? null);
            $hasExt = array_key_exists('external_provider_cost', $meta) && $meta['external_provider_cost'] !== null;
            $hasInt = array_key_exists('internal_fulfilment_cost', $meta) && $meta['internal_fulfilment_cost'] !== null;
            $costAmt = round((float)$e['cost_amount'], 2);
            $totalCost += $costAmt;

            if ($hasExt) {
                $totalExt += round((float)$meta['external_provider_cost'], 2);
            }
            if ($hasInt) {
                $totalInt += round((float)$meta['internal_fulfilment_cost'], 2);
            }

            if (!$hasExt || !$hasInt || empty($meta['cost_classification'])) {
                $incomplete[] = [
                    'entry_id' => (string)$e['id'],
                    'entry_number' => (string)$e['entry_number'],
                    'reference' => (string)$e['reference'],
                    'service_domain' => (string)$e['service_domain'],
                    'gross_amount' => round((float)$e['gross_amount'], 2),
                    'cost_amount' => $costAmt,
                    'has_external_provider_cost' => $hasExt,
                    'has_internal_fulfilment_cost' => $hasInt,
                    'cost_source' => (string)($meta['cost_source'] ?? 'missing'),
                    'status' => $costAmt > 0 ? 'requires_cost_split' : 'requires_reconciliation',
                    'occurred_at' => (string)$e['occurred_at'],
                ];
            }

            if (array_key_exists('cost_verified', $meta) && $meta['cost_verified'] === false) {
                $unverified[] = [
                    'entry_id' => (string)$e['id'],
                    'entry_number' => (string)$e['entry_number'],
                    'reference' => (string)$e['reference'],
                    'service_domain' => (string)$e['service_domain'],
                    'revenue_amount' => round((float)$e['revenue_amount'], 2),
                    'cost_source' => (string)($meta['cost_source'] ?? 'unverified'),
                    'occurred_at' => (string)$e['occurred_at'],
                ];
            }
        }

        return [
            'active_sale_entries' => count($entries),
            'total_recorded_cost' => round($totalCost, 2),
            'total_external_provider_cost' => round($totalExt, 2),
            'total_internal_fulfilment_cost' => round($totalInt, 2),
            'unallocated_cost_difference' => round($totalCost - ($totalExt + $totalInt), 2),
            'incomplete_cost_separation_count' => count($incomplete),
            'unverified_cost_count' => count($unverified),
            'incomplete_entries' => array_slice($incomplete, 0, 200),
            'unverified_entries' => array_slice($unverified, 0, 200),
        ];
    }

    private function reconcileWalletDeductionsVsOrders(): array
    {
        $debitSum = (float)(($this->db->fetchOne(
            'SELECT COALESCE(SUM(amount), 0) AS s FROM transactions WHERE type = "debit" AND status = "successful"
             AND category NOT IN ("reversal", "withdrawal", "manual_adjustment", "administrative_adjustment")'
        ))['s'] ?? 0);

        $orderTotals = ['completed' => 0.0, 'in_flight_timing' => 0.0, 'failed_or_refunded' => 0.0];
        $queries = [
            "SELECT status, COALESCE(SUM(amount), 0) AS s FROM telecom_orders GROUP BY status",
            "SELECT status, COALESCE(SUM(cost), 0) AS s FROM verification_records GROUP BY status",
            "SELECT status, COALESCE(SUM(customer_price), 0) AS s FROM modification_requests GROUP BY status",
            "SELECT status, COALESCE(SUM(customer_price), 0) AS s FROM enrolment_orders GROUP BY status",
        ];
        foreach ($queries as $q) {
            try {
                foreach ($this->db->fetchAll($q) as $r) {
                    $st = strtolower((string)($r['status'] ?? ''));
                    $amt = (float)($r['s'] ?? 0);
                    if (in_array($st, ['successful', 'completed', 'approved', 'delivered'], true)) {
                        $orderTotals['completed'] += $amt;
                    } elseif (in_array($st, ['failed', 'rejected', 'refunded', 'cancelled'], true)) {
                        $orderTotals['failed_or_refunded'] += $amt;
                    } else {
                        $orderTotals['in_flight_timing'] += $amt;
                    }
                }
            } catch (Throwable) {
            }
        }

        return [
            'successful_service_debits' => round($debitSum, 2),
            'completed_orders_total' => round($orderTotals['completed'], 2),
            'in_flight_timing_total' => round($orderTotals['in_flight_timing'], 2),
            'failed_or_refunded_orders_total' => round($orderTotals['failed_or_refunded'], 2),
            'difference_vs_all_orders' => round($debitSum - ($orderTotals['completed'] + $orderTotals['in_flight_timing'] + $orderTotals['failed_or_refunded']), 2),
        ];
    }

    private function reconcileRevenueVsCharges(): array
    {
        $charges = (float)(($this->db->fetchOne(
            'SELECT COALESCE(SUM(amount), 0) AS s FROM transactions WHERE type = "debit" AND status = "successful"
             AND category NOT IN ("reversal", "withdrawal", "manual_adjustment", "administrative_adjustment")'
        ))['s'] ?? 0);
        $entryRow = $this->db->fetchOne(
            'SELECT
                COALESCE(SUM(CASE WHEN entry_category = "website_service_sale" THEN gross_amount ELSE 0 END), 0) AS gross_sales,
                COALESCE(SUM(CASE WHEN entry_category = "website_service_sale" THEN revenue_amount ELSE 0 END), 0) AS sale_revenue,
                COALESCE(SUM(CASE WHEN entry_category = "customer_refund" THEN revenue_amount ELSE 0 END), 0) AS refund_revenue
             FROM accounting_entries WHERE is_reversed = 0'
        ) ?: [];
        return [
            'successful_customer_charges' => round($charges, 2),
            'accounting_gross_sales' => round((float)($entryRow['gross_sales'] ?? 0), 2),
            'accounting_sale_revenue' => round((float)($entryRow['sale_revenue'] ?? 0), 2),
            'accounting_refund_revenue' => round((float)($entryRow['refund_revenue'] ?? 0), 2),
            'net_website_revenue' => round((float)($entryRow['sale_revenue'] ?? 0) + (float)($entryRow['refund_revenue'] ?? 0), 2),
            'gross_charge_gap' => round($charges - (float)($entryRow['gross_sales'] ?? 0), 2),
        ];
    }

    private function reconcileProviderExpenditure(): array
    {
        $orderCost = 0.0;
        $queries = [
            "SELECT COALESCE(SUM(cost_price), 0) AS s FROM telecom_orders WHERE status = 'successful'",
            "SELECT COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode,'') = 'internal_manual' THEN internal_fulfilment_cost ELSE provider_cost END), 0) AS s FROM verification_records WHERE status = 'completed'",
            "SELECT COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode,'') = 'internal_manual' THEN internal_fulfilment_cost ELSE provider_cost END), 0) AS s FROM modification_requests WHERE status IN ('completed', 'successful')",
            "SELECT COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode,'') = 'internal_manual' THEN internal_fulfilment_cost ELSE provider_cost END), 0) AS s FROM enrolment_orders WHERE status IN ('completed', 'successful')",
        ];
        foreach ($queries as $q) {
            try {
                $orderCost += (float)(($this->db->fetchOne($q))['s'] ?? 0);
            } catch (Throwable) {
            }
        }
        $accCost = (float)(($this->db->fetchOne(
            'SELECT COALESCE(SUM(cost_amount), 0) AS s FROM accounting_entries WHERE is_reversed = 0 AND entry_category = "website_service_sale"'
        ))['s'] ?? 0);
        return [
            'completed_order_costs_total' => round($orderCost, 2),
            'accounting_recorded_costs_total' => round($accCost, 2),
            'difference' => round($orderCost - $accCost, 2),
        ];
    }

    private function reconcilePaystackFunding(): array
    {
        $txRow = $this->db->fetchOne(
            'SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS s FROM transactions
             WHERE gateway = "paystack" AND type = "credit" AND status = "successful"'
        ) ?: [];
        $accRow = $this->db->fetchOne(
            'SELECT COUNT(*) AS cnt, COALESCE(SUM(gross_amount), 0) AS s, COALESCE(SUM(revenue_amount), 0) AS rev
             FROM accounting_entries
             WHERE is_reversed = 0 AND entry_category = "wallet_funding" AND payment_channel IN ("paystack", "paystack_dva")'
        ) ?: [];
        return [
            'paystack_tx_count' => (int)($txRow['cnt'] ?? 0),
            'paystack_tx_total' => round((float)($txRow['s'] ?? 0), 2),
            'accounting_funding_count' => (int)($accRow['cnt'] ?? 0),
            'accounting_funding_total' => round((float)($accRow['s'] ?? 0), 2),
            'funding_wrongly_booked_as_revenue' => round((float)($accRow['rev'] ?? 0), 2),
            'difference' => round((float)($txRow['s'] ?? 0) - (float)($accRow['s'] ?? 0), 2),
        ];
    }

    private function reconcileCommissions(): array
    {
        $txComm = (float)(($this->db->fetchOne(
            'SELECT COALESCE(SUM(amount), 0) AS s FROM transactions
             WHERE status = "successful" AND category IN ("referral_conversion", "referral_reward", "referral_payout", "commission")'
        ))['s'] ?? 0);
        $accComm = (float)(($this->db->fetchOne(
            'SELECT COALESCE(SUM(gross_amount), 0) AS s FROM accounting_entries
             WHERE is_reversed = 0 AND entry_category IN ("referral_wallet_credit", "referral_payout")'
        ))['s'] ?? 0);
        return [
            'transactions_commission_total' => round($txComm, 2),
            'accounting_commission_total' => round($accComm, 2),
            'difference' => round($txComm - $accComm, 2),
        ];
    }

    private function reconcileAccountingEntriesVsTransactions(): array
    {
        $missing = (int)(($this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM transactions t
             LEFT JOIN accounting_entries ae ON ae.source_table = "transactions" AND ae.source_id = t.id AND ae.is_reversed = 0
             WHERE t.status = "successful" AND ae.id IS NULL'
        ))['cnt'] ?? 0);
        $duplicates = (int)(($this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM (
                SELECT source_id FROM accounting_entries
                WHERE source_table = "transactions" AND is_reversed = 0
                GROUP BY source_id HAVING COUNT(*) > 1
             ) d'
        ))['cnt'] ?? 0);
        return [
            'successful_tx_missing_entry_count' => $missing,
            'duplicate_active_entries_per_tx_count' => $duplicates,
        ];
    }

    private function reconcileBusinessExpenses(): array
    {
        $srcExp = 0.0;
        try {
            $srcExp = (float)(($this->db->fetchOne(
                'SELECT COALESCE(SUM(amount), 0) AS s FROM accounting_expenses_income WHERE record_type = "expense" AND status = "active"'
            ))['s'] ?? 0);
        } catch (Throwable) {
        }
        $accExp = (float)(($this->db->fetchOne(
            'SELECT COALESCE(SUM(expense_amount), 0) AS s FROM accounting_entries WHERE is_reversed = 0 AND source_origin = "expense"'
        ))['s'] ?? 0);
        return [
            'expense_records_total' => round($srcExp, 2),
            'accounting_expense_entries_total' => round($accExp, 2),
            'difference' => round($srcExp - $accExp, 2),
        ];
    }

    /**
     * Prompt 2 Section 8 — Accounting Integrity Validation Suite.
     */
    public function validateAccountingIntegrity(): array
    {
        $checks = [];

        // 1. Wallet funding never booked as service revenue
        $fundAsRev = (float)(($this->db->fetchOne(
            'SELECT COALESCE(SUM(ABS(revenue_amount)), 0) AS s FROM accounting_entries
             WHERE is_reversed = 0 AND entry_category IN ("wallet_funding", "referral_wallet_credit", "wallet_credit_adjustment")'
        ))['s'] ?? 0);
        $checks[] = [
            'code' => 'WALLET_FUNDING_IS_LIABILITY',
            'label' => 'Customer wallet funding remains a liability (never revenue)',
            'passed' => $fundAsRev < 0.01,
            'detail' => $fundAsRev < 0.01 ? '₦0.00 wallet funding counted as revenue.' : sprintf('₦%.2f wallet funding wrongly recorded as revenue.', $fundAsRev),
        ];

        // 2. Revenue not double-counted per transaction
        $dupSales = (int)(($this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM (
                SELECT source_id FROM accounting_entries
                WHERE source_table = "transactions" AND entry_category = "website_service_sale" AND is_reversed = 0
                GROUP BY source_id HAVING COUNT(*) > 1
             ) x'
        ))['cnt'] ?? 0);
        $checks[] = [
            'code' => 'NO_DOUBLE_COUNTED_REVENUE',
            'label' => 'Service revenue is not double-counted',
            'passed' => $dupSales === 0,
            'detail' => $dupSales === 0 ? 'Zero duplicate active sale entries.' : "{$dupSales} transactions have multiple active sale entries.",
        ];

        // 3. Refunds not double-counted / double-reversed
        $dupRefunds = (int)(($this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM (
                SELECT source_id FROM accounting_entries
                WHERE source_table = "transactions" AND entry_category = "customer_refund" AND is_reversed = 0
                GROUP BY source_id HAVING COUNT(*) > 1
             ) x'
        ))['cnt'] ?? 0);
        $checks[] = [
            'code' => 'NO_DOUBLE_COUNTED_REFUNDS',
            'label' => 'Refund entries are not duplicated',
            'passed' => $dupRefunds === 0,
            'detail' => $dupRefunds === 0 ? 'Zero duplicate active refund entries.' : "{$dupRefunds} refund transactions have duplicate entries.",
        ];

        // 4. users.wallet_balance agrees with wallets.balance
        $uwDrift = (int)(($this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM users u LEFT JOIN wallets w ON w.user_id = u.id
             WHERE w.user_id IS NOT NULL AND ABS(COALESCE(w.balance, 0) - COALESCE(u.wallet_balance, 0)) > 0.01'
        ))['cnt'] ?? 0);
        $checks[] = [
            'code' => 'USERS_WALLETS_PARITY',
            'label' => 'users.wallet_balance matches wallets.balance',
            'passed' => $uwDrift === 0,
            'detail' => $uwDrift === 0 ? 'All user/wallet rows agree.' : "{$uwDrift} account(s) have drift between users and wallets tables.",
        ];

        // 5. Historical transaction references intact on website accounting entries
        $emptyRefs = (int)(($this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM accounting_entries
             WHERE is_reversed = 0 AND source_origin = "website" AND (reference IS NULL OR TRIM(reference) = "")'
        ))['cnt'] ?? 0);
        $checks[] = [
            'code' => 'HISTORICAL_REFERENCES_INTACT',
            'label' => 'Historical transaction references remain intact',
            'passed' => $emptyRefs === 0,
            'detail' => $emptyRefs === 0 ? 'All website accounting entries have traceable references.' : "{$emptyRefs} entries missing reference.",
        ];

        // 6. All active website transactions synced to accounting_entries
        $unsynced = (int)(($this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM transactions t
             LEFT JOIN accounting_entries ae ON ae.source_table = "transactions" AND ae.source_id = t.id AND ae.is_reversed = 0
             WHERE t.status = "successful" AND ae.id IS NULL'
        ))['cnt'] ?? 0);
        $checks[] = [
            'code' => 'ALL_TX_RECONCILED_TO_ENTRIES',
            'label' => 'All successful transactions map to accounting entries',
            'passed' => $unsynced === 0,
            'detail' => $unsynced === 0 ? '100% of successful transactions have active accounting entries.' : "{$unsynced} transaction(s) pending accounting sync.",
        ];

        // 7. No unexplained balancing-figure adjustments (every adjustment has reason + evidence + exact delta)
        $badAdj = (int)(($this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM accounting_adjustments
             WHERE ABS((corrected_amount - original_amount) - delta_amount) > 0.01
                OR LENGTH(TRIM(reason)) < 8
                OR LENGTH(TRIM(supporting_evidence)) < 6'
        ))['cnt'] ?? 0);
        $checks[] = [
            'code' => 'ADJUSTMENTS_FULLY_DOCUMENTED',
            'label' => 'No unexplained balancing-figure adjustments',
            'passed' => $badAdj === 0,
            'detail' => $badAdj === 0 ? 'Every adjustment has exact delta, reason, and supporting evidence.' : "{$badAdj} adjustment(s) fail documentation/delta invariant.",
        ];

        $passedCount = count(array_filter($checks, static fn(array $c) => $c['passed']));
        return [
            'all_passed' => $passedCount === count($checks),
            'passed_count' => $passedCount,
            'total_count' => count($checks),
            'checks' => $checks,
        ];
    }

    // =========================================================================
    // CONTROLLED ACCOUNTING ADJUSTMENTS (ACID + ROW LOCKING + IDEMPOTENCY)
    // =========================================================================

    public function listAdjustments(array $filters = []): array
    {
        $sql = 'SELECT * FROM accounting_adjustments WHERE 1=1';
        $params = [];
        if (!empty($filters['status']) && in_array($filters['status'], ['pending', 'approved', 'rejected', 'voided'], true)) {
            $sql .= ' AND approval_status = ?';
            $params[] = (string)$filters['status'];
        }
        if (!empty($filters['adjustment_type']) && in_array($filters['adjustment_type'], self::ALLOWED_TYPES, true)) {
            $sql .= ' AND adjustment_type = ?';
            $params[] = (string)$filters['adjustment_type'];
        }
        if (!empty($filters['original_reference'])) {
            $sql .= ' AND original_reference LIKE ?';
            $params[] = '%' . trim((string)$filters['original_reference']) . '%';
        }
        $sql .= ' ORDER BY created_at DESC LIMIT 200';
        $rows = $this->db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $r['metadata'] = self::decodeMeta($r['metadata'] ?? null);
        }
        return $rows;
    }

    public function getAdjustmentAuditHistory(string $adjustmentId): array
    {
        return $this->db->fetchAll(
            'SELECT * FROM accounting_adjustment_audit_logs WHERE adjustment_id = ? ORDER BY created_at ASC',
            [$adjustmentId]
        );
    }

    /**
     * Creates a pending controlled accounting adjustment.
     * Enforces idempotency, strict delta math (no unexplained balancing figures),
     * required justification reason, and supporting evidence.
     */
    public function createAdjustment(array $payload, array $actor, string $ip = ''): array
    {
        $origRef = trim((string)($payload['original_reference'] ?? ''));
        $type = trim((string)($payload['adjustment_type'] ?? ''));
        $account = strtoupper(trim((string)($payload['account_affected'] ?? '')));
        $reason = trim((string)($payload['reason'] ?? ''));
        $evidence = trim((string)($payload['supporting_evidence'] ?? ''));
        $idempKey = trim((string)($payload['idempotency_key'] ?? ''));
        $classification = trim((string)($payload['discrepancy_classification'] ?? ''));

        if ($origRef === '' || strlen($origRef) > 140) {
            throw new \InvalidArgumentException('original_reference is required (max 140 chars).');
        }
        if (!in_array($type, self::ALLOWED_TYPES, true)) {
            throw new \InvalidArgumentException('Invalid adjustment_type.');
        }
        if (!in_array($account, self::ALLOWED_ACCOUNTS, true)) {
            throw new \InvalidArgumentException('Invalid account_affected.');
        }
        if (strlen($reason) < 10) {
            throw new \InvalidArgumentException('A documented reason (at least 10 characters) is required; unexplained balancing figures are prohibited.');
        }
        if (strlen($evidence) < 8) {
            throw new \InvalidArgumentException('Supporting evidence (at least 8 characters, e.g. provider receipt/ledger reference) is required.');
        }
        if ($classification !== '' && !in_array($classification, self::ALLOWED_CLASSIFICATIONS, true)) {
            throw new \InvalidArgumentException('Invalid discrepancy_classification.');
        }
        if (!isset($payload['original_amount']) || !is_numeric($payload['original_amount']) || !isset($payload['corrected_amount']) || !is_numeric($payload['corrected_amount'])) {
            throw new \InvalidArgumentException('Numeric original_amount and corrected_amount are required.');
        }

        $origAmt = round((float)$payload['original_amount'], 2);
        $corrAmt = round((float)$payload['corrected_amount'], 2);
        $deltaAmt = round($corrAmt - $origAmt, 2);

        $extCost = isset($payload['external_provider_cost']) && $payload['external_provider_cost'] !== '' && $payload['external_provider_cost'] !== null
            ? round(max(0.0, (float)$payload['external_provider_cost']), 2)
            : null;
        $intCost = isset($payload['internal_fulfilment_cost']) && $payload['internal_fulfilment_cost'] !== '' && $payload['internal_fulfilment_cost'] !== null
            ? round(max(0.0, (float)$payload['internal_fulfilment_cost']), 2)
            : null;
        $otherCost = isset($payload['other_direct_cost']) && $payload['other_direct_cost'] !== '' && $payload['other_direct_cost'] !== null
            ? round(max(0.0, (float)$payload['other_direct_cost']), 2)
            : null;

        if ($type === 'cost_separation') {
            if ($extCost === null && $intCost === null && $otherCost === null) {
                throw new \InvalidArgumentException('cost_separation adjustment requires external_provider_cost, internal_fulfilment_cost, or other_direct_cost.');
            }
            $sumSplit = round(($extCost ?? 0.0) + ($intCost ?? 0.0) + ($otherCost ?? 0.0), 2);
            if (abs($sumSplit - $corrAmt) > 0.01) {
                throw new \InvalidArgumentException(sprintf(
                    'Cost split (₦%.2f) must exactly equal corrected_amount (₦%.2f); unexplained balancing figures are not allowed.',
                    $sumSplit,
                    $corrAmt
                ));
            }
        }

        $actorId = (string)($actor['id'] ?? $actor['user_id'] ?? 'admin');
        $actorName = trim((string)($actor['full_name'] ?? $actor['name'] ?? $actor['email'] ?? $actorId));
        $actorRole = (string)($actor['role'] ?? 'admin');

        return $this->db->withTransaction(function (Database $db) use (
            $idempKey, $origRef, $payload, $type, $account, $origAmt, $corrAmt, $deltaAmt,
            $extCost, $intCost, $otherCost, $classification, $reason, $evidence,
            $actorId, $actorName, $actorRole, $ip
        ) {
            if ($idempKey !== '') {
                $existing = $db->fetchOne(
                    'SELECT * FROM accounting_adjustments WHERE idempotency_key = ? LIMIT 1 FOR UPDATE',
                    [$idempKey]
                );
                if ($existing) {
                    $existing['idempotent_replay'] = true;
                    return $existing;
                }
            }

            $id = self::uuid();
            $adjRef = self::generateAdjustmentRef();
            $origEntryId = !empty($payload['original_entry_id']) ? trim((string)$payload['original_entry_id']) : null;
            $userId = !empty($payload['user_id']) ? trim((string)$payload['user_id']) : null;

            $db->execute(
                'INSERT INTO accounting_adjustments
                    (id, adjustment_reference, idempotency_key, original_reference, original_entry_id,
                     adjustment_type, account_affected, user_id, original_amount, corrected_amount, delta_amount,
                     external_provider_cost, internal_fulfilment_cost, other_direct_cost,
                     discrepancy_classification, reason, supporting_evidence, approval_status,
                     created_by, created_by_name, metadata)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, "pending", ?, ?, ?)',
                [
                    $id,
                    $adjRef,
                    $idempKey !== '' ? $idempKey : null,
                    $origRef,
                    $origEntryId,
                    $type,
                    $account,
                    $userId,
                    $origAmt,
                    $corrAmt,
                    $deltaAmt,
                    $extCost,
                    $intCost,
                    $otherCost,
                    $classification !== '' ? $classification : null,
                    $reason,
                    $evidence,
                    $actorId,
                    substr($actorName, 0, 160),
                    json_encode(['wallet_balance_auto_mutated' => false], JSON_UNESCAPED_SLASHES),
                ]
            );

            $row = $db->fetchOne('SELECT * FROM accounting_adjustments WHERE id = ? LIMIT 1', [$id]);
            $this->writeAuditLog($db, $id, $adjRef, 'created', $actorId, $actorName, $actorRole, $ip, 'Created controlled adjustment entry', null, $row);
            return $row ?? ['id' => $id, 'adjustment_reference' => $adjRef];
        });
    }

    /**
     * Approves a pending controlled adjustment inside an ACID transaction with row locking.
     * NEVER auto-mutates any customer wallet balance; wallet_reconciliation adjustments
     * record the formal documented decision only.
     */
    public function approveAdjustment(string $id, string $note, array $actor, string $ip = ''): array
    {
        $actorId = (string)($actor['id'] ?? $actor['user_id'] ?? 'admin');
        $actorName = trim((string)($actor['full_name'] ?? $actor['name'] ?? $actor['email'] ?? $actorId));
        $actorRole = (string)($actor['role'] ?? 'admin');
        $cleanNote = substr(trim($note) !== '' ? trim($note) : 'Approved by authorized administrator', 0, 500);

        return $this->db->withTransaction(function (Database $db) use ($id, $cleanNote, $actorId, $actorName, $actorRole, $ip) {
            $row = $db->fetchOne('SELECT * FROM accounting_adjustments WHERE id = ? LIMIT 1 FOR UPDATE', [$id]);
            if (!$row) {
                throw new \RuntimeException('Accounting adjustment not found.');
            }
            if ($row['approval_status'] !== 'pending') {
                throw new \DomainException("Adjustment {$row['adjustment_reference']} is already {$row['approval_status']}.");
            }

            $postedEntryId = null;
            $delta = round((float)$row['delta_amount'], 2);
            $type = (string)$row['adjustment_type'];

            // Post an auditable entry to accounting_entries for P&L / cost-separation adjustments
            if (in_array($type, ['refund_correction', 'cost_separation', 'revenue_correction', 'provider_cost_correction', 'fee_correction', 'expense_correction'], true)) {
                $postedEntryId = self::uuid();
                $nowUtc = gmdate('Y-m-d H:i:s');
                $nowLagos = gmdate('Y-m-d H:i:s', time() + 3600);
                $revAmt = in_array($type, ['refund_correction', 'revenue_correction'], true) ? $delta : 0.0;
                $costAmt = in_array($type, ['cost_separation', 'provider_cost_correction'], true) ? $delta : 0.0;
                $feeAmt = ($type === 'fee_correction') ? $delta : 0.0;
                $expAmt = ($type === 'expense_correction') ? $delta : 0.0;
                $netImpact = round($revAmt - $costAmt - $feeAmt - $expAmt, 2);

                $meta = [
                    'adjustment_id' => $id,
                    'adjustment_reference' => $row['adjustment_reference'],
                    'original_reference' => $row['original_reference'],
                    'adjustment_type' => $type,
                    'discrepancy_classification' => $row['discrepancy_classification'],
                    'reason' => $row['reason'],
                    'supporting_evidence' => $row['supporting_evidence'],
                    'approved_by' => $actorId,
                    'external_provider_cost' => $row['external_provider_cost'] !== null ? round((float)$row['external_provider_cost'], 2) : null,
                    'internal_fulfilment_cost' => $row['internal_fulfilment_cost'] !== null ? round((float)$row['internal_fulfilment_cost'], 2) : null,
                    'other_direct_cost' => $row['other_direct_cost'] !== null ? round((float)$row['other_direct_cost'], 2) : null,
                    'cost_verified' => true,
                    'cost_classification' => 'controlled_accounting_adjustment',
                ];

                $db->execute(
                    'INSERT INTO accounting_entries
                        (id, entry_number, entry_date, occurred_at, occurred_lagos, source_origin, source_table, source_id,
                         entry_category, service_domain, title, description, reference, gross_amount, revenue_amount,
                         cost_amount, fee_amount, customer_borne_fee, expense_amount, net_profit_impact,
                         wallet_liability_delta, payment_channel, account_code, reconciliation_status, customer_id, metadata)
                     VALUES (?, ?, ?, ?, ?, "adjustment", "accounting_adjustments", ?, "accounting_adjustment", "reconciliation",
                             ?, ?, ?, ?, ?, ?, ?, 0.00, ?, ?, 0.00, "internal", ?, "reconciled", ?, ?)',
                    [
                        $postedEntryId,
                        (string)$row['adjustment_reference'],
                        substr($nowLagos, 0, 10),
                        $nowUtc,
                        $nowLagos,
                        $id,
                        'Controlled Adjustment: ' . str_replace('_', ' ', $type),
                        substr((string)$row['reason'], 0, 500),
                        (string)$row['original_reference'],
                        round(abs($delta), 2),
                        $revAmt,
                        $costAmt,
                        $feeAmt,
                        $expAmt,
                        $netImpact,
                        (string)$row['account_affected'],
                        $row['user_id'] ?: null,
                        json_encode($meta, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                    ]
                );
            }

            $db->execute(
                'UPDATE accounting_adjustments
                 SET approval_status = "approved", approved_by = ?, approved_by_name = ?,
                     approved_at = NOW(), approval_note = ?, posted_accounting_entry_id = ?
                 WHERE id = ?',
                [$actorId, substr($actorName, 0, 160), $cleanNote, $postedEntryId, $id]
            );

            $after = $db->fetchOne('SELECT * FROM accounting_adjustments WHERE id = ? LIMIT 1', [$id]);
            $this->writeAuditLog($db, $id, (string)$row['adjustment_reference'], $postedEntryId ? 'posted' : 'approved', $actorId, $actorName, $actorRole, $ip, $cleanNote, $row, $after);
            return $after ?? $row;
        });
    }

    public function rejectAdjustment(string $id, string $reason, array $actor, string $ip = ''): array
    {
        $cleanReason = trim($reason);
        if (strlen($cleanReason) < 5) {
            throw new \InvalidArgumentException('A rejection reason (at least 5 characters) is required.');
        }
        $actorId = (string)($actor['id'] ?? $actor['user_id'] ?? 'admin');
        $actorName = trim((string)($actor['full_name'] ?? $actor['name'] ?? $actor['email'] ?? $actorId));
        $actorRole = (string)($actor['role'] ?? 'admin');

        return $this->db->withTransaction(function (Database $db) use ($id, $cleanReason, $actorId, $actorName, $actorRole, $ip) {
            $row = $db->fetchOne('SELECT * FROM accounting_adjustments WHERE id = ? LIMIT 1 FOR UPDATE', [$id]);
            if (!$row) {
                throw new \RuntimeException('Accounting adjustment not found.');
            }
            if ($row['approval_status'] !== 'pending') {
                throw new \DomainException("Only pending adjustments can be rejected (current: {$row['approval_status']}).");
            }
            $db->execute(
                'UPDATE accounting_adjustments SET approval_status = "rejected", approved_by = ?, approved_by_name = ?, approved_at = NOW(), approval_note = ? WHERE id = ?',
                [$actorId, substr($actorName, 0, 160), substr($cleanReason, 0, 500), $id]
            );
            $after = $db->fetchOne('SELECT * FROM accounting_adjustments WHERE id = ? LIMIT 1', [$id]);
            $this->writeAuditLog($db, $id, (string)$row['adjustment_reference'], 'rejected', $actorId, $actorName, $actorRole, $ip, $cleanReason, $row, $after);
            return $after ?? $row;
        });
    }

    public function voidAdjustment(string $id, string $reason, array $actor, string $ip = ''): array
    {
        $cleanReason = trim($reason);
        if (strlen($cleanReason) < 5) {
            throw new \InvalidArgumentException('A void reason (at least 5 characters) is required.');
        }
        $actorId = (string)($actor['id'] ?? $actor['user_id'] ?? 'admin');
        $actorName = trim((string)($actor['full_name'] ?? $actor['name'] ?? $actor['email'] ?? $actorId));
        $actorRole = (string)($actor['role'] ?? 'admin');

        return $this->db->withTransaction(function (Database $db) use ($id, $cleanReason, $actorId, $actorName, $actorRole, $ip) {
            $row = $db->fetchOne('SELECT * FROM accounting_adjustments WHERE id = ? LIMIT 1 FOR UPDATE', [$id]);
            if (!$row) {
                throw new \RuntimeException('Accounting adjustment not found.');
            }
            if ($row['approval_status'] !== 'approved') {
                throw new \DomainException("Only approved adjustments can be voided (current: {$row['approval_status']}).");
            }
            if (!empty($row['posted_accounting_entry_id'])) {
                $db->execute(
                    'UPDATE accounting_entries SET is_reversed = 1, updated_at = NOW() WHERE id = ?',
                    [(string)$row['posted_accounting_entry_id']]
                );
            }
            $db->execute(
                'UPDATE accounting_adjustments SET approval_status = "voided", approval_note = ? WHERE id = ?',
                [substr($cleanReason, 0, 500), $id]
            );
            $after = $db->fetchOne('SELECT * FROM accounting_adjustments WHERE id = ? LIMIT 1', [$id]);
            $this->writeAuditLog($db, $id, (string)$row['adjustment_reference'], 'voided', $actorId, $actorName, $actorRole, $ip, $cleanReason, $row, $after);
            return $after ?? $row;
        });
    }

    private function writeAuditLog(
        Database $db,
        string $adjustmentId,
        string $adjustmentRef,
        string $action,
        string $actorId,
        string $actorName,
        string $actorRole,
        string $ip,
        string $note,
        ?array $before,
        ?array $after
    ): void {
        $db->execute(
            'INSERT INTO accounting_adjustment_audit_logs
                (id, adjustment_id, adjustment_reference, action, actor_id, actor_name, actor_role, ip_address, note, before_snapshot, after_snapshot)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [
                self::uuid(),
                $adjustmentId,
                $adjustmentRef,
                $action,
                $actorId,
                substr($actorName, 0, 160),
                substr($actorRole, 0, 40),
                substr($ip, 0, 64),
                substr($note, 0, 500),
                $before ? json_encode($before, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) : null,
                $after ? json_encode($after, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) : null,
            ]
        );
    }
}
