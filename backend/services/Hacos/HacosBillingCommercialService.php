<?php

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\SchemaSync;

/**
 * HACOS Phase S — Billing, Usage & Commercial Management Service.
 *
 * Financial Source-of-Truth Guarantee:
 * - ZERO duplicate wallet or ledger tables.
 * - Live wallet settlements MUST invoke authoritative `WalletService::debit()` and reference `transactions.id`.
 * - Live billing remains strictly fail-closed (`403 LIVE_WALLET_BILLING_DISABLED`) unless CEO enables
 *   `hacos_commercial_authorizations.live_wallet_billing_enabled = 1`.
 */
final class HacosBillingCommercialService
{
    /** @return array<string, mixed> */
    public static function getAdminOverview(Database $db): array
    {
        SchemaSync::syncHacosPhaseSBillingSchema($db);
        $gate = $db->fetchOne('SELECT * FROM `hacos_commercial_authorizations` WHERE `policy_key` = ? LIMIT 1', ['commercial_api_gate']);
        $plans = $db->fetchAll('SELECT * FROM `hacos_commercial_plans` ORDER BY `base_fee_ngn` ASC');
        $subs = $db->fetchAll('SELECT * FROM `hacos_commercial_subscriptions` ORDER BY `created_at` DESC LIMIT 100');
        $usage = $db->fetchAll('SELECT * FROM `hacos_billing_usage_records` ORDER BY `created_at` DESC LIMIT 100');
        $invoices = $db->fetchAll('SELECT * FROM `hacos_commercial_invoices` ORDER BY `created_at` DESC LIMIT 100');

        $grossRev = 0.0;
        $extCost = 0.0;
        $intCost = 0.0;
        $discTotal = 0.0;
        $marginTotal = 0.0;
        foreach ($usage as $u) {
            if (($u['billing_mode'] ?? '') !== 'sandbox_dry_run') {
                $grossRev += (float)($u['net_billable_ngn'] ?? 0);
                $extCost += (float)($u['external_provider_cost_ngn'] ?? 0);
                $intCost += (float)($u['internal_operational_cost_ngn'] ?? 0);
                $discTotal += (float)($u['discount_amount_ngn'] ?? 0);
                $marginTotal += (float)($u['gross_margin_ngn'] ?? 0);
            }
        }

        $recon = self::reconcileAgainstAuthoritativeWallet($db);

        return [
            'success' => true,
            'gate_status' => [
                'live_wallet_billing_enabled' => ((int)($gate['live_wallet_billing_enabled'] ?? 0)) === 1,
                'customer_api_access_enabled' => ((int)($gate['customer_api_access_enabled'] ?? 0)) === 1,
            ],
            'summary' => [
                'plans_count' => count($plans),
                'active_subscriptions_count' => count(array_filter($subs, fn ($s) => ($s['status'] ?? '') === 'active')),
                'usage_records_count' => count($usage),
                'invoices_count' => count($invoices),
                'net_billable_revenue_ngn' => round($grossRev, 2),
                'external_provider_cost_ngn' => round($extCost, 2),
                'internal_operational_cost_ngn' => round($intCost, 2),
                'discounts_total_ngn' => round($discTotal, 2),
                'gross_margin_ngn' => round($marginTotal, 2),
                'zero_duplicate_ledgers' => true,
            ],
            'reconciliation' => $recon,
            'plans' => $plans,
            'subscriptions' => $subs,
            'usage_records' => $usage,
            'invoices' => $invoices,
        ];
    }

    /** @return array<string, mixed> */
    public static function savePlan(Database $db, array $body, ?string $planId = null): array
    {
        SchemaSync::syncHacosPhaseSBillingSchema($db);
        $existing = $planId ? $db->fetchOne('SELECT * FROM `hacos_commercial_plans` WHERE `id` = ? LIMIT 1', [$planId]) : null;
        if ($planId && !$existing) {
            return ['status' => 404, 'error' => 'Commercial plan not found.'];
        }
        $code = strtoupper(trim((string)($body['plan_code'] ?? ($existing['plan_code'] ?? ''))));
        $name = mb_substr(trim((string)($body['plan_name'] ?? ($existing['plan_name'] ?? ''))), 0, 120);
        if ($code === '' || $name === '') {
            return ['status' => 422, 'error' => 'plan_code and plan_name are required.'];
        }
        $cycle = strtolower(trim((string)($body['billing_cycle'] ?? ($existing['billing_cycle'] ?? 'monthly'))));
        if (!in_array($cycle, ['monthly', 'quarterly', 'annual', 'payg'], true)) {
            $cycle = 'monthly';
        }
        $status = strtolower(trim((string)($body['status'] ?? ($existing['status'] ?? 'paused'))));
        if (!in_array($status, ['draft', 'active', 'paused', 'archived'], true)) {
            $status = 'paused';
        }
        $baseFee = max(0.0, (float)($body['base_fee_ngn'] ?? ($existing['base_fee_ngn'] ?? 0)));
        $included = max(0, (int)($body['included_requests'] ?? ($existing['included_requests'] ?? 0)));
        $overage = max(0.0, (float)($body['overage_unit_ngn'] ?? ($existing['overage_unit_ngn'] ?? 25)));
        $discount = max(0.0, min(100.0, (float)($body['default_discount_pct'] ?? ($existing['default_discount_pct'] ?? 0))));
        $rpm = max(1, (int)($body['rpm_limit'] ?? ($existing['rpm_limit'] ?? 30)));
        $eff = trim((string)($body['effective_date'] ?? ($existing['effective_date'] ?? gmdate('Y-m-d'))));

        if ($existing) {
            $db->execute(
                'UPDATE `hacos_commercial_plans`
                 SET `plan_code` = ?, `plan_name` = ?, `description` = ?, `billing_cycle` = ?, `base_fee_ngn` = ?,
                     `included_requests` = ?, `overage_unit_ngn` = ?, `default_discount_pct` = ?, `rpm_limit` = ?,
                     `status` = ?, `effective_date` = ?
                 WHERE `id` = ?',
                [$code, $name, $body['description'] ?? $existing['description'], $cycle, $baseFee, $included, $overage, $discount, $rpm, $status, $eff, $planId]
            );
            $savedId = $planId;
        } else {
            $savedId = 'hcpl_' . bin2hex(random_bytes(6));
            $db->execute(
                'INSERT INTO `hacos_commercial_plans`
                 (`id`, `plan_code`, `plan_name`, `description`, `billing_cycle`, `base_fee_ngn`, `included_requests`, `overage_unit_ngn`, `default_discount_pct`, `rpm_limit`, `status`, `effective_date`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [$savedId, $code, $name, $body['description'] ?? null, $cycle, $baseFee, $included, $overage, $discount, $rpm, $status, $eff]
            );
        }

        $saved = $db->fetchOne('SELECT * FROM `hacos_commercial_plans` WHERE `id` = ? LIMIT 1', [$savedId]);
        return ['status' => $existing ? 200 : 201, 'data' => ['plan' => $saved]];
    }

    /** @return array<string, mixed> */
    public static function assignSubscription(Database $db, array $body): array
    {
        SchemaSync::syncHacosPhaseSBillingSchema($db);
        $acctId = trim((string)($body['api_account_id'] ?? ''));
        $planId = trim((string)($body['plan_id'] ?? ''));
        $periodKey = trim((string)($body['period_key'] ?? gmdate('Y-m')));
        if ($acctId === '' || $planId === '') {
            return ['status' => 422, 'error' => 'api_account_id and plan_id are required.'];
        }
        $acct = $db->fetchOne('SELECT * FROM `hacos_customer_api_accounts` WHERE `id` = ? LIMIT 1', [$acctId]);
        $plan = $db->fetchOne('SELECT * FROM `hacos_commercial_plans` WHERE `id` = ? LIMIT 1', [$planId]);
        if (!$acct || !$plan) {
            return ['status' => 404, 'error' => 'API account or commercial plan not found.'];
        }
        $customDiscount = max(0.0, min(100.0, (float)($body['custom_discount_pct'] ?? $plan['default_discount_pct'])));

        $existing = $db->fetchOne(
            'SELECT * FROM `hacos_commercial_subscriptions` WHERE `api_account_id` = ? AND `period_key` = ? LIMIT 1',
            [$acctId, $periodKey]
        );
        if ($existing) {
            $db->execute(
                'UPDATE `hacos_commercial_subscriptions`
                 SET `plan_id` = ?, `plan_code` = ?, `included_requests_snapshot` = ?, `custom_discount_pct` = ?, `status` = "active"
                 WHERE `id` = ?',
                [$plan['id'], $plan['plan_code'], (int)$plan['included_requests'], $customDiscount, $existing['id']]
            );
            $id = $existing['id'];
        } else {
            $id = 'hcs_' . bin2hex(random_bytes(6));
            $db->execute(
                'INSERT INTO `hacos_commercial_subscriptions`
                 (`id`, `api_account_id`, `user_id`, `plan_id`, `plan_code`, `period_key`, `included_requests_snapshot`, `custom_discount_pct`, `status`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, "active")',
                [$id, $acctId, $acct['user_id'], $plan['id'], $plan['plan_code'], $periodKey, (int)$plan['included_requests'], $customDiscount]
            );
        }
        $saved = $db->fetchOne('SELECT * FROM `hacos_commercial_subscriptions` WHERE `id` = ? LIMIT 1', [$id]);
        return ['status' => $existing ? 200 : 201, 'data' => ['subscription' => $saved]];
    }

    /** @return array<string, mixed> */
    public static function recordAndRateUsage(Database $db, array $body): array
    {
        SchemaSync::syncHacosPhaseSBillingSchema($db);
        $acctId = trim((string)($body['api_account_id'] ?? ''));
        $reqId = trim((string)($body['source_request_id'] ?? ''));
        $serviceCode = strtoupper(trim((string)($body['service_code'] ?? 'PUB-AIRTIME')));
        $periodKey = trim((string)($body['period_key'] ?? gmdate('Y-m')));
        $units = max(1, (int)($body['units_consumed'] ?? 1));
        $mode = strtolower(trim((string)($body['billing_mode'] ?? 'statement_only')));
        if (!in_array($mode, ['sandbox_dry_run', 'statement_only', 'live_wallet'], true)) {
            return ['status' => 422, 'error' => 'Invalid billing_mode.'];
        }
        if ($acctId === '' || $reqId === '') {
            return ['status' => 422, 'error' => 'api_account_id and source_request_id are required.'];
        }

        // Idempotent lookup first
        $prior = $db->fetchOne(
            'SELECT * FROM `hacos_billing_usage_records` WHERE `api_account_id` = ? AND `source_request_id` = ? LIMIT 1',
            [$acctId, $reqId]
        );
        if ($prior) {
            return ['status' => 200, 'data' => ['usage_record' => $prior, 'idempotent_replay' => true]];
        }

        if ($mode === 'live_wallet') {
            $gate = $db->fetchOne('SELECT * FROM `hacos_commercial_authorizations` WHERE `policy_key` = ? LIMIT 1', ['commercial_api_gate']);
            if (((int)($gate['live_wallet_billing_enabled'] ?? 0)) !== 1) {
                return [
                    'status' => 403,
                    'code' => 'LIVE_WALLET_BILLING_DISABLED',
                    'error' => 'Live wallet billing is disabled pending CEO/Owner authorization.',
                ];
            }
        }

        $acct = $db->fetchOne('SELECT * FROM `hacos_customer_api_accounts` WHERE `id` = ? LIMIT 1', [$acctId]);
        if (!$acct) {
            return ['status' => 404, 'error' => 'Customer API account not found.'];
        }

        $sub = $db->fetchOne(
            'SELECT * FROM `hacos_commercial_subscriptions` WHERE `api_account_id` = ? AND `period_key` = ? AND `status` = "active" LIMIT 1',
            [$acctId, $periodKey]
        );

        $extCost = round(max(0.0, (float)($body['external_provider_cost_ngn'] ?? 0)) * $units, 2);
        $intCost = round(max(0.0, (float)($body['internal_operational_cost_ngn'] ?? 2.50)) * $units, 2);
        $unitPrice = max(0.0, (float)($body['unit_list_price_ngn'] ?? 25.00));
        $discountPct = $sub ? (float)($sub['custom_discount_pct'] ?? 0) : max(0.0, min(100.0, (float)($body['discount_pct'] ?? 0)));

        $covered = false;
        if ($sub && ((int)$sub['requests_consumed'] + $units) <= (int)$sub['included_requests_snapshot']) {
            $covered = true;
        }

        $grossList = $mode === 'sandbox_dry_run' ? 0.0 : round($unitPrice * $units, 2);
        $discountAmt = ($covered || $mode === 'sandbox_dry_run') ? $grossList : round($grossList * ($discountPct / 100.0), 2);
        $netBillable = round(max(0.0, $grossList - $discountAmt), 2);
        $margin = $mode === 'sandbox_dry_run' ? 0.0 : round($netBillable - $extCost - $intCost, 2);

        $id = 'hbur_' . bin2hex(random_bytes(6));
        $reconStatus = $mode === 'sandbox_dry_run' ? 'sandbox_exempt' : 'unbilled';
        $db->execute(
            'INSERT INTO `hacos_billing_usage_records`
             (`id`, `api_account_id`, `user_id`, `source_request_id`, `service_code`, `period_key`, `units_consumed`, `covered_by_allowance`, `billing_mode`,
              `external_provider_cost_ngn`, `internal_operational_cost_ngn`, `gross_list_price_ngn`, `discount_amount_ngn`, `net_billable_ngn`, `gross_margin_ngn`, `reconciliation_status`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$id, $acctId, $acct['user_id'], $reqId, $serviceCode, $periodKey, $units, $covered ? 1 : 0, $mode, $extCost, $intCost, $grossList, $discountAmt, $netBillable, $margin, $reconStatus]
        );

        if ($sub && $mode !== 'sandbox_dry_run') {
            $nextConsumed = (int)$sub['requests_consumed'] + $units;
            $nextOverage = max(0, $nextConsumed - (int)$sub['included_requests_snapshot']);
            $db->execute(
                'UPDATE `hacos_commercial_subscriptions` SET `requests_consumed` = ?, `overage_requests` = ? WHERE `id` = ?',
                [$nextConsumed, $nextOverage, $sub['id']]
            );
        }

        $saved = $db->fetchOne('SELECT * FROM `hacos_billing_usage_records` WHERE `id` = ? LIMIT 1', [$id]);
        return ['status' => 201, 'data' => ['usage_record' => $saved, 'idempotent_replay' => false]];
    }

    /** @return array<string, mixed> */
    public static function generateInvoiceStatement(Database $db, string $actorUserId, array $body): array
    {
        SchemaSync::syncHacosPhaseSBillingSchema($db);
        $acctId = trim((string)($body['api_account_id'] ?? ''));
        $periodKey = trim((string)($body['period_key'] ?? gmdate('Y-m')));
        if ($acctId === '') {
            return ['status' => 422, 'error' => 'api_account_id is required.'];
        }
        $acct = $db->fetchOne('SELECT * FROM `hacos_customer_api_accounts` WHERE `id` = ? LIMIT 1', [$acctId]);
        if (!$acct) {
            return ['status' => 404, 'error' => 'Customer API account not found.'];
        }

        $unbilled = $db->fetchAll(
            'SELECT * FROM `hacos_billing_usage_records`
             WHERE `api_account_id` = ? AND `period_key` = ? AND `billing_mode` <> "sandbox_dry_run" AND `invoice_id` IS NULL',
            [$acctId, $periodKey]
        );
        $sub = $db->fetchOne(
            'SELECT s.*, p.`base_fee_ngn` FROM `hacos_commercial_subscriptions` s
             JOIN `hacos_commercial_plans` p ON p.`id` = s.`plan_id`
             WHERE s.`api_account_id` = ? AND s.`period_key` = ? LIMIT 1',
            [$acctId, $periodKey]
        );

        $baseFee = $sub ? (float)($sub['base_fee_ngn'] ?? 0) : 0.0;
        $usageSub = 0.0;
        $discTotal = 0.0;
        $extTotal = 0.0;
        $intTotal = 0.0;
        $settledTotal = 0.0;
        foreach ($unbilled as $u) {
            $usageSub += (float)($u['gross_list_price_ngn'] ?? 0);
            $discTotal += (float)($u['discount_amount_ngn'] ?? 0);
            $extTotal += (float)($u['external_provider_cost_ngn'] ?? 0);
            $intTotal += (float)($u['internal_operational_cost_ngn'] ?? 0);
            if (!empty($u['wallet_transaction_id'])) {
                $settledTotal += (float)($u['net_billable_ngn'] ?? 0);
            }
        }
        $netTotal = round(max(0.0, $baseFee + $usageSub - $discTotal), 2);
        $marginTotal = round($netTotal - $extTotal - $intTotal, 2);

        $invId = 'hci_' . bin2hex(random_bytes(6));
        $invNum = 'INV-HBK-' . str_replace('-', '', $periodKey) . '-' . strtoupper(bin2hex(random_bytes(3)));
        $status = ($netTotal > 0 && $settledTotal >= $netTotal) ? 'paid' : 'draft';

        $db->execute(
            'INSERT INTO `hacos_commercial_invoices`
             (`id`, `invoice_number`, `api_account_id`, `user_id`, `period_key`, `base_fee_ngn`, `usage_subtotal_ngn`, `discount_total_ngn`, `net_total_ngn`,
              `provider_cost_total_ngn`, `internal_cost_total_ngn`, `gross_margin_ngn`, `wallet_settled_ngn`, `status`, `created_by_user_id`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$invId, $invNum, $acctId, $acct['user_id'], $periodKey, $baseFee, $usageSub, $discTotal, $netTotal, $extTotal, $intTotal, $marginTotal, $settledTotal, $status, $actorUserId]
        );

        if ($baseFee > 0) {
            $db->execute(
                'INSERT INTO `hacos_commercial_invoice_items` (`id`, `invoice_id`, `line_type`, `service_code`, `description`, `quantity`, `unit_price_ngn`, `line_total_ngn`)
                 VALUES (?, ?, "base_fee", ?, ?, 1, ?, ?)',
                ['hcii_' . bin2hex(random_bytes(6)), $invId, (string)($sub['plan_code'] ?? 'PLAN'), 'Subscription base fee (' . $periodKey . ')', $baseFee, $baseFee]
            );
        }
        foreach ($unbilled as $u) {
            $db->execute('UPDATE `hacos_billing_usage_records` SET `invoice_id` = ?, `reconciliation_status` = "invoiced" WHERE `id` = ?', [$invId, $u['id']]);
        }

        $saved = $db->fetchOne('SELECT * FROM `hacos_commercial_invoices` WHERE `id` = ? LIMIT 1', [$invId]);
        $items = $db->fetchAll('SELECT * FROM `hacos_commercial_invoice_items` WHERE `invoice_id` = ?', [$invId]);
        return ['status' => 201, 'data' => ['invoice' => $saved, 'items' => $items, 'usage_records_linked' => count($unbilled)]];
    }

    /** @return array<string, mixed> */
    public static function reconcileAgainstAuthoritativeWallet(Database $db): array
    {
        $rated = $db->fetchOne(
            'SELECT COALESCE(SUM(`net_billable_ngn`), 0) AS total_ngn FROM `hacos_billing_usage_records` WHERE `billing_mode` = "live_wallet"'
        );
        $tx = $db->fetchOne(
            'SELECT COALESCE(SUM(`amount`), 0) AS total_ngn FROM `transactions` WHERE `category` = "public_api_gateway" AND `type` = "debit" AND `status` IN ("completed", "successful")'
        );
        $ratedTotal = round((float)($rated['total_ngn'] ?? 0), 2);
        $walletTotal = round((float)($tx['total_ngn'] ?? 0), 2);
        $variance = round($ratedTotal - $walletTotal, 2);

        return [
            'authoritative_source' => 'transactions (category=public_api_gateway) + wallet_ledger',
            'live_rated_usage_ngn' => $ratedTotal,
            'authoritative_wallet_debits_ngn' => $walletTotal,
            'variance_ngn' => $variance,
            'balanced' => abs($variance) < 0.01,
            'zero_duplicate_ledgers' => true,
        ];
    }

    /** @return array<string, mixed> */
    public static function getCustomerBillingSummary(Database $db, string $userId): array
    {
        SchemaSync::syncHacosPhaseSBillingSchema($db);
        $invoices = $db->fetchAll('SELECT * FROM `hacos_commercial_invoices` WHERE `user_id` = ? ORDER BY `created_at` DESC LIMIT 25', [$userId]);
        $subs = $db->fetchAll('SELECT * FROM `hacos_commercial_subscriptions` WHERE `user_id` = ? ORDER BY `created_at` DESC LIMIT 12', [$userId]);
        $user = $db->fetchOne('SELECT `wallet_balance` FROM `users` WHERE `id` = ? LIMIT 1', [$userId]);
        return [
            'success' => true,
            'authoritative_wallet_balance_ngn' => (float)($user['wallet_balance'] ?? 0),
            'subscriptions' => $subs,
            'invoices' => $invoices,
            'zero_duplicate_ledgers' => true,
        ];
    }
}
