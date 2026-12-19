<?php
/**
 * @file AccountingBiService.php
 * Unified Business Intelligence, Service & Provider Profitability, Automated Shortage Detection,
 * Periodic Email Reporting (Daily/Weekly/Monthly/Yearly), and Formula-Safe CSV/Excel Exports (Prompt 3).
 *
 * Strictly built on HAMBAK's existing single-source-of-truth accounting tables (`accounting_entries`,
 * `transactions`, `wallet_ledger`, `wallets`, `users`, order tables). NEVER invents provider balances
 * or demonstration figures.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use DateTimeImmutable;
use DateTimeZone;
use HambakTech\Core\Database;
use HambakTech\Core\SchemaSync;
use Throwable;

class AccountingBiService
{
    private Database $db;
    private AccountingService $accounting;
    private DateTimeZone $lagosTz;
    private DateTimeZone $utcTz;

    public const EXPENSE_CATEGORIES = [
        'staff_salaries' => 'Staff Salaries',
        'rent' => 'Rent',
        'electricity' => 'Electricity',
        'internet' => 'Internet',
        'hosting_software' => 'Hosting & Software',
        'transportation' => 'Transportation',
        'printing_materials' => 'Printing Materials',
        'office_supplies' => 'Office Supplies',
        'marketing' => 'Marketing',
        'maintenance' => 'Maintenance',
        'provider_expenses' => 'Provider-Related Expenses',
        'other_approved' => 'Other Approved Expenses',
    ];

    public const KNOWN_PROVIDERS = [
        'ulamadata' => 'UlamaData',
        '2sureverify' => '2SureVerify',
        'veripine' => 'Veripine',
        'thegreendome' => 'TheGreenDome',
        'dojah' => 'Dojah',
        'randa' => 'Randa',
        'nimc' => 'NIMC / AuthNIN',
        'authnin' => 'NIMC / AuthNIN',
        'nibss' => 'NIBSS BVN',
        'vtpass' => 'VTpass',
        'hambak_manual' => 'HAMBAK Internal Manual',
    ];

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
        $this->accounting = new AccountingService($this->db);
        $this->lagosTz = new DateTimeZone('Africa/Lagos');
        $this->utcTz = new DateTimeZone('UTC');
        SchemaSync::syncAccountingBiAndAlertsSchema($this->db);
    }

    private static function uuid(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
    }

    /**
     * Escapes CSV cell values to neutralize spreadsheet formula injection (=, +, -, @, tab, CR).
     */
    public static function escapeCsvCell(mixed $value): string
    {
        $str = (string)($value ?? '');
        if ($str !== '' && preg_match('/^[\s]*[=+\-@\t\r]/', $str) === 1) {
            $str = "'" . $str;
        }
        $escaped = str_replace('"', '""', $str);
        return '"' . $escaped . '"';
    }

    private function resolveWindow(?string $dateFrom, ?string $dateTo): array
    {
        $win = $this->accounting->resolveLagosDateWindow($dateFrom, $dateTo);
        return [
            'date_from' => (string)$win['date_from'],
            'date_to' => (string)$win['date_to'],
            'start_utc' => (string)$win['start_utc'],
            'end_utc' => (string)$win['end_utc'],
        ];
    }

    // =========================================================================
    // 1. EXECUTIVE FINANCIAL DASHBOARD (ALL 16 REAL METRICS + TRENDS)
    // =========================================================================

    public function getExecutiveSummary(?string $dateFrom = null, ?string $dateTo = null): array
    {
        $win = $this->resolveWindow($dateFrom, $dateTo);
        $s = $win['start_utc'];
        $e = $win['end_utc'];

        $period = $this->accounting->computePeriodSummary($s, $e, $win['date_from'], $win['date_to']);
        $liab = $this->accounting->getWalletLiabilitySummary();

        // Extra executive metrics directly from accounting_entries
        $extra = $this->db->fetchOne(
            'SELECT
                COALESCE(SUM(CASE WHEN is_reversed = 0 AND entry_category IN ("wallet_funding_reversal", "reversal") THEN gross_amount ELSE 0 END), 0) AS reversals_total,
                COALESCE(SUM(CASE WHEN is_reversed = 0 AND entry_category IN ("referral_payout", "referral_wallet_credit") THEN gross_amount ELSE 0 END), 0) AS commissions_total,
                COUNT(CASE WHEN is_reversed = 0 AND reconciliation_status = "unreconciled" THEN 1 END) AS unreconciled_count,
                COALESCE(SUM(CASE WHEN is_reversed = 0 AND reconciliation_status = "unreconciled" THEN gross_amount ELSE 0 END), 0) AS outstanding_settlements,
                COALESCE(SUM(CASE WHEN is_reversed = 0 AND entry_category = "website_service_sale" AND net_profit_impact < 0 THEN ABS(net_profit_impact) ELSE 0 END), 0) AS confirmed_negative_margin_loss
             FROM accounting_entries
             WHERE occurred_at >= ? AND occurred_at <= ?',
            [$s, $e]
        ) ?: [];

        // Open confirmed shortage alerts total
        $alertRow = $this->db->fetchOne(
            'SELECT
                COUNT(CASE WHEN status IN ("open", "acknowledged", "investigating") THEN 1 END) AS open_alerts_count,
                COUNT(CASE WHEN status IN ("open", "acknowledged", "investigating") AND severity = "critical" THEN 1 END) AS critical_alerts_count,
                COALESCE(SUM(CASE WHEN status IN ("open", "acknowledged", "investigating") AND difference_amount IS NOT NULL AND difference_amount < 0 THEN ABS(difference_amount) ELSE 0 END), 0) AS open_shortage_amount
             FROM financial_alerts'
        ) ?: [];

        // Daily revenue, cost, profit, refund, funding trend (Africa/Lagos entry_date)
        $dailyTrend = $this->db->fetchAll(
            'SELECT
                entry_date AS date,
                ROUND(COALESCE(SUM(CASE WHEN is_reversed = 0 AND (entry_category IN ("website_service_sale", "customer_refund") OR source_origin IN ("physical", "income")) THEN revenue_amount ELSE 0 END), 0), 2) AS revenue,
                ROUND(COALESCE(SUM(CASE WHEN is_reversed = 0 AND entry_category = "website_service_sale" THEN cost_amount ELSE 0 END), 0), 2) AS provider_cost,
                ROUND(COALESCE(SUM(CASE WHEN is_reversed = 0 AND (source_origin = "expense" OR entry_category = "referral_payout") THEN expense_amount ELSE 0 END), 0), 2) AS expenses,
                ROUND(COALESCE(SUM(CASE WHEN is_reversed = 0 AND entry_category = "customer_refund" THEN gross_amount ELSE 0 END), 0), 2) AS refunds,
                ROUND(COALESCE(SUM(CASE WHEN is_reversed = 0 AND entry_category = "wallet_funding" THEN gross_amount ELSE 0 END), 0), 2) AS wallet_funding,
                ROUND(COALESCE(SUM(CASE WHEN is_reversed = 0 THEN net_profit_impact ELSE 0 END), 0), 2) AS net_profit,
                COUNT(CASE WHEN is_reversed = 0 AND entry_category = "website_service_sale" THEN 1 END) AS tx_count
             FROM accounting_entries
             WHERE occurred_at >= ? AND occurred_at <= ?
             GROUP BY entry_date
             ORDER BY entry_date ASC',
            [$s, $e]
        );

        // Expenses by category
        $expenseByCategory = [];
        try {
            $expenseByCategory = $this->db->fetchAll(
                'SELECT category, COUNT(*) AS cnt, ROUND(COALESCE(SUM(amount), 0), 2) AS total
                 FROM accounting_expenses_income
                 WHERE record_type = "expense" AND status = "active" AND occurred_at >= ? AND occurred_at <= ?
                 GROUP BY category
                 ORDER BY total DESC',
                [$s, $e]
            );
        } catch (Throwable) {
        }

        // Service profitability summary (for top profitable vs loss-making callouts)
        $svcProf = $this->getServiceProfitability($win['date_from'], $win['date_to']);
        $servicesList = $svcProf['services'];
        $topProfitable = array_values(array_slice(
            array_filter($servicesList, static fn(array $r) => $r['net_contribution'] > 0),
            0,
            6
        ));
        $lossMaking = array_values(array_filter(
            $servicesList,
            static fn(array $r) => $r['net_contribution'] < 0 || $r['confirmed_loss'] > 0
        ));

        return [
            'period' => $win,
            'timezone' => 'Africa/Lagos',
            'kpis' => [
                'total_service_revenue' => $period['total_business_revenue'],
                'website_revenue' => $period['website_revenue'],
                'physical_revenue' => $period['physical_revenue'],
                'other_income' => $period['other_income'],
                'total_provider_costs' => $period['external_provider_costs'],
                'total_internal_fulfilment_costs' => $period['internal_fulfilment_costs'],
                'provider_expenditure' => $period['provider_costs'],
                'direct_inventory_cogs' => $period['direct_inventory_cogs'],
                'gross_profit' => $period['gross_margin'],
                'operating_expenses' => $period['operating_expenses'],
                'gateway_charges' => $period['gateway_pos_fees'],
                'adjustments_net_impact' => $period['adjustments_net_impact'] ?? 0.0,
                'net_profit' => $period['net_profit'],
                'profit_margin_percent' => $period['profit_margin_percent'],
                'customer_wallet_liabilities' => $liab['summary']['total_customer_liability'] ?? 0.0,
                'wallet_funding_received' => $period['customer_wallet_deposits'],
                'refunds' => $period['website_refunds'],
                'reversals' => round((float)($extra['reversals_total'] ?? 0), 2),
                'commissions' => round((float)($extra['commissions_total'] ?? 0), 2),
                'outstanding_settlements' => round((float)($extra['outstanding_settlements'] ?? 0), 2),
                'unreconciled_transactions' => (int)($extra['unreconciled_count'] ?? 0),
                'confirmed_financial_shortages' => round((float)($extra['confirmed_negative_margin_loss'] ?? 0), 2),
                'unverified_cost_count' => $period['unverified_cost_count'],
                'open_alerts_count' => (int)($alertRow['open_alerts_count'] ?? 0),
                'critical_alerts_count' => (int)($alertRow['critical_alerts_count'] ?? 0),
            ],
            'daily_trend' => array_map(static fn(array $r) => [
                'date' => (string)$r['date'],
                'revenue' => round((float)$r['revenue'], 2),
                'provider_cost' => round((float)$r['provider_cost'], 2),
                'expenses' => round((float)$r['expenses'], 2),
                'refunds' => round((float)$r['refunds'], 2),
                'wallet_funding' => round((float)$r['wallet_funding'], 2),
                'net_profit' => round((float)$r['net_profit'], 2),
                'tx_count' => (int)$r['tx_count'],
            ], $dailyTrend),
            'expense_by_category' => $expenseByCategory,
            'supported_expense_categories' => self::EXPENSE_CATEGORIES,
            'top_profitable_services' => $topProfitable,
            'loss_making_services' => $lossMaking,
        ];
    }

    // =========================================================================
    // 2. SERVICE-BY-SERVICE PROFITABILITY + DRILLDOWN
    // =========================================================================

    public function getServiceProfitability(?string $dateFrom = null, ?string $dateTo = null, ?string $serviceFilter = null): array
    {
        $win = $this->resolveWindow($dateFrom, $dateTo);
        $params = [$win['start_utc'], $win['end_utc']];
        $whereExtra = '';
        if ($serviceFilter !== null && trim($serviceFilter) !== '') {
            $whereExtra = ' AND service_domain = ?';
            $params[] = trim($serviceFilter);
        }

        $rows = $this->db->fetchAll(
            "SELECT
                COALESCE(NULLIF(service_domain, ''), 'other') AS service_domain,
                COUNT(CASE WHEN entry_category = 'website_service_sale' THEN 1 END) AS total_tx,
                COUNT(CASE WHEN entry_category = 'website_service_sale' AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.order_status')), 'successful') IN ('successful', 'completed', 'approved', 'delivered', 'null', '') THEN 1 END) AS success_tx,
                COUNT(CASE WHEN entry_category = 'website_service_sale' AND JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.order_status')) IN ('failed', 'rejected', 'cancelled', 'refunded') THEN 1 END) AS failed_tx,
                COUNT(CASE WHEN entry_category = 'website_service_sale' AND JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.order_status')) IN ('pending', 'processing', 'in_progress', 'queued') THEN 1 END) AS pending_tx,
                COUNT(CASE WHEN entry_category = 'customer_refund' THEN 1 END) AS refund_count,
                COALESCE(SUM(CASE WHEN entry_category = 'website_service_sale' THEN gross_amount ELSE 0 END), 0) AS total_charges,
                COALESCE(SUM(CASE WHEN entry_category = 'customer_refund' THEN gross_amount ELSE 0 END), 0) AS total_refunds,
                COALESCE(SUM(CASE WHEN entry_category IN ('website_service_sale', 'customer_refund') THEN revenue_amount ELSE 0 END), 0) AS net_revenue,
                COALESCE(SUM(CASE WHEN entry_category = 'website_service_sale' THEN COALESCE(CAST(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.external_provider_cost')) AS DECIMAL(15,2)), cost_amount) ELSE 0 END), 0) AS external_provider_cost,
                COALESCE(SUM(CASE WHEN entry_category = 'website_service_sale' THEN COALESCE(CAST(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.internal_fulfilment_cost')) AS DECIMAL(15,2)), 0) ELSE 0 END), 0) AS internal_fulfilment_cost,
                COALESCE(SUM(CASE WHEN entry_category = 'website_service_sale' THEN fee_amount ELSE 0 END), 0) AS fees,
                COALESCE(SUM(CASE WHEN entry_category IN ('website_service_sale', 'customer_refund') THEN net_profit_impact ELSE 0 END), 0) AS net_contribution,
                COALESCE(SUM(CASE WHEN entry_category = 'website_service_sale' AND net_profit_impact < 0 THEN ABS(net_profit_impact) ELSE 0 END), 0) AS confirmed_loss,
                COUNT(CASE WHEN entry_category = 'website_service_sale' AND JSON_EXTRACT(metadata, '$.cost_verified') = false THEN 1 END) AS unverified_cost_count,
                COUNT(CASE WHEN reconciliation_status = 'unreconciled' THEN 1 END) AS unreconciled_count
             FROM accounting_entries
             WHERE is_reversed = 0
               AND entry_category IN ('website_service_sale', 'customer_refund')
               AND occurred_at >= ? AND occurred_at <= ?{$whereExtra}
             GROUP BY service_domain
             ORDER BY net_contribution DESC",
            $params
        );

        $services = [];
        $totals = [
            'total_tx' => 0,
            'success_tx' => 0,
            'failed_tx' => 0,
            'pending_tx' => 0,
            'total_charges' => 0.0,
            'total_refunds' => 0.0,
            'net_revenue' => 0.0,
            'external_provider_cost' => 0.0,
            'internal_fulfilment_cost' => 0.0,
            'gross_profit' => 0.0,
            'net_contribution' => 0.0,
            'confirmed_loss' => 0.0,
        ];

        foreach ($rows as $r) {
            $netRev = round((float)$r['net_revenue'], 2);
            $ext = round((float)$r['external_provider_cost'], 2);
            $int = round((float)$r['internal_fulfilment_cost'], 2);
            $grossProfit = round($netRev - $ext - $int, 2);
            $netContrib = round((float)$r['net_contribution'], 2);
            $loss = round((float)$r['confirmed_loss'], 2);
            $marginPct = $netRev > 0 ? round(($netContrib / $netRev) * 100, 2) : 0.0;
            $unv = (int)$r['unverified_cost_count'];
            $unr = (int)$r['unreconciled_count'];

            $reconStatus = 'reconciled';
            if ($loss > 0) {
                $reconStatus = 'loss_detected';
            } elseif ($unv > 0) {
                $reconStatus = 'pending_cost_verification';
            } elseif ($unr > 0) {
                $reconStatus = 'unreconciled';
            }

            $item = [
                'service_domain' => (string)$r['service_domain'],
                'label' => ucwords(str_replace('_', ' ', (string)$r['service_domain'])),
                'total_transactions' => (int)$r['total_tx'],
                'successful_transactions' => (int)$r['success_tx'],
                'failed_transactions' => (int)$r['failed_tx'],
                'pending_transactions' => (int)$r['pending_tx'],
                'refund_count' => (int)$r['refund_count'],
                'total_customer_charges' => round((float)$r['total_charges'], 2),
                'total_refunds' => round((float)$r['total_refunds'], 2),
                'net_service_revenue' => $netRev,
                'external_provider_costs' => $ext,
                'internal_fulfilment_costs' => $int,
                'commissions' => 0.0,
                'fees' => round((float)$r['fees'], 2),
                'gross_profit' => $grossProfit,
                'net_contribution' => $netContrib,
                'profit_margin_percent' => $marginPct,
                'confirmed_loss' => $loss,
                'unverified_cost_count' => $unv,
                'reconciliation_status' => $reconStatus,
            ];
            $services[] = $item;

            $totals['total_tx'] += $item['total_transactions'];
            $totals['success_tx'] += $item['successful_transactions'];
            $totals['failed_tx'] += $item['failed_transactions'];
            $totals['pending_tx'] += $item['pending_transactions'];
            $totals['total_charges'] = round($totals['total_charges'] + $item['total_customer_charges'], 2);
            $totals['total_refunds'] = round($totals['total_refunds'] + $item['total_refunds'], 2);
            $totals['net_revenue'] = round($totals['net_revenue'] + $netRev, 2);
            $totals['external_provider_cost'] = round($totals['external_provider_cost'] + $ext, 2);
            $totals['internal_fulfilment_cost'] = round($totals['internal_fulfilment_cost'] + $int, 2);
            $totals['gross_profit'] = round($totals['gross_profit'] + $grossProfit, 2);
            $totals['net_contribution'] = round($totals['net_contribution'] + $netContrib, 2);
            $totals['confirmed_loss'] = round($totals['confirmed_loss'] + $loss, 2);
        }

        return [
            'period' => $win,
            'totals' => $totals,
            'services' => $services,
        ];
    }

    public function getServiceTransactionsDrilldown(
        string $serviceDomain,
        ?string $dateFrom = null,
        ?string $dateTo = null,
        int $page = 1,
        int $limit = 50,
        string $search = ''
    ): array {
        $win = $this->resolveWindow($dateFrom, $dateTo);
        $safeLimit = max(1, min(200, $limit));
        $safePage = max(1, $page);
        $offset = ($safePage - 1) * $safeLimit;

        $where = 'WHERE is_reversed = 0 AND service_domain = ? AND occurred_at >= ? AND occurred_at <= ?';
        $params = [trim($serviceDomain), $win['start_utc'], $win['end_utc']];
        if (trim($search) !== '') {
            $where .= ' AND (reference LIKE ? OR customer_name LIKE ? OR title LIKE ?)';
            $like = '%' . trim($search) . '%';
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
        }

        $cntRow = $this->db->fetchOne("SELECT COUNT(*) AS cnt FROM accounting_entries {$where}", $params);
        $total = (int)($cntRow['cnt'] ?? 0);

        $rows = $this->db->fetchAll(
            "SELECT id, entry_number, entry_date, occurred_lagos, entry_category, title, reference,
                    customer_id, customer_name, gross_amount, revenue_amount, cost_amount, fee_amount,
                    net_profit_impact, reconciliation_status, metadata
             FROM accounting_entries
             {$where}
             ORDER BY occurred_at DESC
             LIMIT {$safeLimit} OFFSET {$offset}",
            $params
        );

        return [
            'service_domain' => $serviceDomain,
            'period' => $win,
            'page' => $safePage,
            'limit' => $safeLimit,
            'total' => $total,
            'transactions' => $rows,
        ];
    }

    // =========================================================================
    // 3. PROVIDER EXPENDITURE & PERFORMANCE (ZERO INVENTED BALANCES)
    // =========================================================================

    public function getProviderPerformance(?string $dateFrom = null, ?string $dateTo = null): array
    {
        $win = $this->resolveWindow($dateFrom, $dateTo);
        $s = $win['start_utc'];
        $e = $win['end_utc'];

        $bucket = [];
        $init = static function (string $key) use (&$bucket): void {
            $k = strtolower(trim($key)) !== '' ? strtolower(trim($key)) : 'unspecified';
            if (!isset($bucket[$k])) {
                $bucket[$k] = [
                    'provider_id' => $k,
                    'provider_name' => self::KNOWN_PROVIDERS[$k] ?? ucfirst($k),
                    'services_supplied' => [],
                    'transaction_volume' => 0,
                    'successful_requests' => 0,
                    'failed_requests' => 0,
                    'pending_requests' => 0,
                    'customer_revenue' => 0.0,
                    'provider_costs' => 0.0,
                    'internal_costs' => 0.0,
                    'provider_fees' => 0.0,
                    'refunds_amount' => 0.0,
                    'net_profit' => 0.0,
                    'success_rate_percent' => 0.0,
                    'unreconciled_count' => 0,
                    'live_balance' => null,
                    'balance_endpoint_available' => false,
                    'balance_note' => 'Live balance not fetched here; never invented.',
                ];
            }
        };

        // Aggregate from telecom_orders
        try {
            $tRows = $this->db->fetchAll(
                'SELECT COALESCE(NULLIF(provider_id, ""), "ulamadata") AS pid, service_type, status,
                        COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS rev, COALESCE(SUM(cost_price), 0) AS cost
                 FROM telecom_orders
                 WHERE created_at >= ? AND created_at <= ?
                 GROUP BY pid, service_type, status',
                [$s, $e]
            );
            foreach ($tRows as $r) {
                $pid = strtolower((string)$r['pid']);
                $init($pid);
                $st = strtolower((string)$r['status']);
                $cnt = (int)$r['cnt'];
                $bucket[$pid]['services_supplied'][(string)$r['service_type']] = true;
                $bucket[$pid]['transaction_volume'] += $cnt;
                if ($st === 'successful') {
                    $bucket[$pid]['successful_requests'] += $cnt;
                    $bucket[$pid]['customer_revenue'] += (float)$r['rev'];
                    $bucket[$pid]['provider_costs'] += (float)$r['cost'];
                } elseif (in_array($st, ['failed', 'refunded', 'cancelled', 'rejected'], true)) {
                    $bucket[$pid]['failed_requests'] += $cnt;
                    $bucket[$pid]['refunds_amount'] += (float)$r['rev'];
                } else {
                    $bucket[$pid]['pending_requests'] += $cnt;
                    $bucket[$pid]['unreconciled_count'] += $cnt;
                }
            }
        } catch (Throwable) {
        }

        // Aggregate from verification_records
        try {
            $vRows = $this->db->fetchAll(
                'SELECT COALESCE(NULLIF(provider, ""), "2sureverify") AS pid, COALESCE(fulfilment_mode, "provider_instant") AS fmode, status,
                        COUNT(*) AS cnt, COALESCE(SUM(cost), 0) AS rev, COALESCE(SUM(provider_cost), 0) AS pcost, COALESCE(SUM(internal_fulfilment_cost), 0) AS icost
                 FROM verification_records
                 WHERE created_at >= ? AND created_at <= ?
                 GROUP BY pid, fmode, status',
                [$s, $e]
            );
            foreach ($vRows as $r) {
                $isManual = strtolower((string)$r['fmode']) === 'internal_manual';
                $pid = $isManual ? 'hambak_manual' : strtolower((string)$r['pid']);
                $init($pid);
                $st = strtolower((string)$r['status']);
                $cnt = (int)$r['cnt'];
                $bucket[$pid]['services_supplied']['identity_verification'] = true;
                $bucket[$pid]['transaction_volume'] += $cnt;
                if ($st === 'completed' || $st === 'successful') {
                    $bucket[$pid]['successful_requests'] += $cnt;
                    $bucket[$pid]['customer_revenue'] += (float)$r['rev'];
                    if ($isManual) {
                        $bucket[$pid]['internal_costs'] += (float)$r['icost'];
                    } else {
                        $bucket[$pid]['provider_costs'] += (float)$r['pcost'];
                    }
                } elseif (in_array($st, ['failed', 'rejected', 'refunded', 'cancelled'], true)) {
                    $bucket[$pid]['failed_requests'] += $cnt;
                    $bucket[$pid]['refunds_amount'] += (float)$r['rev'];
                } else {
                    $bucket[$pid]['pending_requests'] += $cnt;
                }
            }
        } catch (Throwable) {
        }

        // Aggregate from modification_requests & enrolment_orders
        foreach ([
            ['table' => 'modification_requests', 'label' => 'identity_modification'],
            ['table' => 'enrolment_orders', 'label' => 'enrolment'],
        ] as $cfg) {
            try {
                $mRows = $this->db->fetchAll(
                    "SELECT COALESCE(NULLIF(provider_id, ''), 'hambak_manual') AS pid, COALESCE(fulfilment_mode, 'internal_manual') AS fmode, status,
                            COUNT(*) AS cnt, COALESCE(SUM(customer_price), 0) AS rev, COALESCE(SUM(provider_cost), 0) AS pcost, COALESCE(SUM(internal_fulfilment_cost), 0) AS icost
                     FROM {$cfg['table']}
                     WHERE created_at >= ? AND created_at <= ?
                     GROUP BY pid, fmode, status",
                    [$s, $e]
                );
                foreach ($mRows as $r) {
                    $isManual = strtolower((string)$r['fmode']) === 'internal_manual';
                    $pid = $isManual ? 'hambak_manual' : strtolower((string)$r['pid']);
                    $init($pid);
                    $st = strtolower((string)$r['status']);
                    $cnt = (int)$r['cnt'];
                    $bucket[$pid]['services_supplied'][$cfg['label']] = true;
                    $bucket[$pid]['transaction_volume'] += $cnt;
                    if (in_array($st, ['completed', 'successful', 'approved', 'delivered'], true)) {
                        $bucket[$pid]['successful_requests'] += $cnt;
                        $bucket[$pid]['customer_revenue'] += (float)$r['rev'];
                        if ($isManual) {
                            $bucket[$pid]['internal_costs'] += (float)$r['icost'];
                        } else {
                            $bucket[$pid]['provider_costs'] += (float)$r['pcost'];
                        }
                    } elseif (in_array($st, ['failed', 'rejected', 'refunded', 'cancelled'], true)) {
                        $bucket[$pid]['failed_requests'] += $cnt;
                        $bucket[$pid]['refunds_amount'] += (float)$r['rev'];
                    } else {
                        $bucket[$pid]['pending_requests'] += $cnt;
                    }
                }
            } catch (Throwable) {
            }
        }

        $providers = [];
        foreach ($bucket as $p) {
            $rev = round($p['customer_revenue'], 2);
            $pc = round($p['provider_costs'], 2);
            $ic = round($p['internal_costs'], 2);
            $vol = $p['transaction_volume'];
            $p['services_supplied'] = array_values(array_keys($p['services_supplied']));
            $p['customer_revenue'] = $rev;
            $p['provider_costs'] = $pc;
            $p['internal_costs'] = $ic;
            $p['refunds_amount'] = round($p['refunds_amount'], 2);
            $p['net_profit'] = round($rev - $pc - $ic, 2);
            $p['success_rate_percent'] = $vol > 0 ? round(($p['successful_requests'] / $vol) * 100, 1) : 0.0;
            $providers[] = $p;
        }

        usort($providers, static fn(array $a, array $b) => $b['transaction_volume'] <=> $a['transaction_volume']);

        return [
            'period' => $win,
            'providers' => $providers,
        ];
    }

    // =========================================================================
    // 6. AUTOMATED FINANCIAL SHORTAGE DETECTION (DEDUPLICATED)
    // =========================================================================

    public function runShortageDetectionScan(bool $persist = true): array
    {
        $detected = [];

        // Trigger 1: Airtime discount > verified provider discount
        try {
            $sg = new PricingSafeguardService($this->db);
            $air = $sg->readAirtimeConfig();
            if (($air['pricing_status'] ?? '') === 'loss_blocked') {
                $detected[] = [
                    'dedupe_key' => 'airtime:negative_discount_config',
                    'alert_type' => 'negative_margin_service',
                    'severity' => 'critical',
                    'title' => 'Airtime VTU customer discount exceeds verified provider discount',
                    'explanation' => sprintf(
                        'Customer discount (%.2f%%) exceeds verified %s wholesale discount (%.2f%%). Every ₦100 airtime loses ₦%.2f unless adjusted or covered by an approved subsidy exception.',
                        $air['customer_discount_percent'],
                        strtoupper((string)$air['active_provider']),
                        $air['provider_wholesale_discount_percent'],
                        abs((float)$air['sample_100_margin'])
                    ),
                    'transaction_reference' => 'airtime:*',
                    'service_domain' => 'airtime',
                    'provider_id' => (string)$air['active_provider'],
                    'expected_amount' => (float)$air['sample_100_cost'],
                    'recorded_amount' => (float)$air['sample_100_charge'],
                    'difference_amount' => (float)$air['sample_100_margin'],
                ];
            }

            // Trigger 2: Negative-margin active telecom data plans
            $negPlans = $this->db->fetchAll(
                'SELECT id, network, name, price, wholesale_cost, provider_id FROM telecom_plans
                 WHERE is_active = 1 AND wholesale_cost > 0 AND price < wholesale_cost
                 ORDER BY (price - wholesale_cost) ASC LIMIT 50'
            );
            foreach ($negPlans as $np) {
                $diff = round((float)$np['price'] - (float)$np['wholesale_cost'], 2);
                $detected[] = [
                    'dedupe_key' => 'telecom_plan:neg:' . $np['id'],
                    'alert_type' => 'negative_margin_service',
                    'severity' => 'critical',
                    'title' => "Negative-margin data plan: {$np['network']} {$np['name']}",
                    'explanation' => sprintf(
                        'Active plan %s sells at ₦%.2f vs wholesale cost ₦%.2f (margin ₦%.2f). Blocked automatically by PricingSafeguardService.',
                        $np['id'],
                        (float)$np['price'],
                        (float)$np['wholesale_cost'],
                        $diff
                    ),
                    'transaction_reference' => (string)$np['id'],
                    'service_domain' => 'data',
                    'provider_id' => (string)($np['provider_id'] ?? 'ulamadata'),
                    'expected_amount' => round((float)$np['wholesale_cost'], 2),
                    'recorded_amount' => round((float)$np['price'], 2),
                    'difference_amount' => $diff,
                ];
            }
        } catch (Throwable) {
        }

        // Trigger 3: Historical negative-margin completed service entries (unexpected negative margins / overcharges)
        try {
            $negEntries = $this->db->fetchAll(
                'SELECT id, reference, service_domain, revenue_amount, cost_amount, net_profit_impact
                 FROM accounting_entries
                 WHERE is_reversed = 0 AND entry_category = "website_service_sale" AND net_profit_impact < -0.01
                 ORDER BY occurred_at DESC LIMIT 30'
            );
            foreach ($negEntries as $ne) {
                $detected[] = [
                    'dedupe_key' => 'entry:neg_margin:' . $ne['reference'],
                    'alert_type' => 'unexpected_negative_margin',
                    'severity' => 'high',
                    'title' => "Negative margin recorded on {$ne['reference']}",
                    'explanation' => sprintf(
                        'Revenue ₦%.2f minus cost ₦%.2f produced net impact ₦%.2f on %s.',
                        (float)$ne['revenue_amount'],
                        (float)$ne['cost_amount'],
                        (float)$ne['net_profit_impact'],
                        $ne['service_domain']
                    ),
                    'transaction_reference' => (string)$ne['reference'],
                    'service_domain' => (string)$ne['service_domain'],
                    'provider_id' => null,
                    'expected_amount' => round((float)$ne['cost_amount'], 2),
                    'recorded_amount' => round((float)$ne['revenue_amount'], 2),
                    'difference_amount' => round((float)$ne['net_profit_impact'], 2),
                ];
            }
        } catch (Throwable) {
        }

        // Trigger 4–7: Reuse AccountingReconciliationService (wallet drift, refund double-reversal, duplicate entries, unsynced tx)
        try {
            $recon = new AccountingReconciliationService($this->db);
            $wallets = $recon->reconcileWalletsVsLedger();
            foreach (array_slice($wallets['accounts'], 0, 30) as $w) {
                $diff = abs($w['drift_wallet_vs_ledger']) > 0.01 ? $w['drift_wallet_vs_ledger'] : $w['drift_user_vs_wallet'];
                $detected[] = [
                    'dedupe_key' => 'wallet:drift:' . $w['user_id'],
                    'alert_type' => 'wallet_ledger_mismatch',
                    'severity' => abs($diff) >= 1000 ? 'high' : 'medium',
                    'title' => "Wallet vs ledger mismatch: {$w['email']}",
                    'explanation' => sprintf(
                        'wallets.balance=₦%.2f, users.wallet_balance=₦%.2f, wallet_ledger net=₦%.2f (likely: %s). Requires documented decision.',
                        $w['wallets_balance'],
                        $w['users_wallet_balance'],
                        $w['wallet_ledger_net'],
                        $w['likely_classification']
                    ),
                    'transaction_reference' => 'WALLET-' . $w['user_id'],
                    'service_domain' => 'wallet',
                    'provider_id' => null,
                    'expected_amount' => $w['wallet_ledger_net'],
                    'recorded_amount' => $w['wallets_balance'],
                    'difference_amount' => round($diff, 2),
                ];
            }

            $refunds = $recon->reconcileRefundRecords();
            foreach ($refunds['over_refunded_original_refs'] as $overRef) {
                $detected[] = [
                    'dedupe_key' => 'refund:duplicate:' . $overRef,
                    'alert_type' => 'duplicate_refund',
                    'severity' => 'critical',
                    'title' => "Potential duplicate/over-refund on {$overRef}",
                    'explanation' => "Cumulative verified refund credits referencing {$overRef} exceed the original customer charge.",
                    'transaction_reference' => (string)$overRef,
                    'service_domain' => 'refund',
                    'provider_id' => null,
                    'expected_amount' => null,
                    'recorded_amount' => null,
                    'difference_amount' => null,
                ];
            }

            if ($refunds['double_reversal_count'] > 0) {
                $detected[] = [
                    'dedupe_key' => 'refund:double_reversal_sync_pending',
                    'alert_type' => 'refund_accounting_distortion',
                    'severity' => 'high',
                    'title' => "{$refunds['double_reversal_count']} refund entries have double-reversed revenue",
                    'explanation' => sprintf(
                        'Total phantom loss distortion: ₦%.2f. Run POST /api/admin/accounting/sync with force_refresh=true to apply the repaired reversal logic.',
                        $refunds['phantom_loss_distortion_total']
                    ),
                    'transaction_reference' => 'SYNC-REFUNDS',
                    'service_domain' => 'refund',
                    'provider_id' => null,
                    'expected_amount' => 0.0,
                    'recorded_amount' => -$refunds['phantom_loss_distortion_total'],
                    'difference_amount' => -$refunds['phantom_loss_distortion_total'],
                ];
            }

            $costs = $recon->reconcileCostSeparationAndManualCosts();
            if ($costs['incomplete_cost_separation_count'] > 0) {
                $detected[] = [
                    'dedupe_key' => 'cost:incomplete_separation_batch',
                    'alert_type' => 'missing_cost_separation',
                    'severity' => 'medium',
                    'title' => "{$costs['incomplete_cost_separation_count']} accounting entries missing full cost separation",
                    'explanation' => 'Entries lack explicit external_provider_cost / internal_fulfilment_cost metadata keys.',
                    'transaction_reference' => 'COST-SEPARATION',
                    'service_domain' => 'reconciliation',
                    'provider_id' => null,
                    'expected_amount' => null,
                    'recorded_amount' => null,
                    'difference_amount' => null,
                ];
            }
        } catch (Throwable) {
        }

        // Trigger 8: Successful transactions missing accounting_entries
        try {
            $unsynced = (int)(($this->db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM transactions t
                 LEFT JOIN accounting_entries ae ON ae.source_table = "transactions" AND ae.source_id = t.id AND ae.is_reversed = 0
                 WHERE t.status = "successful" AND ae.id IS NULL'
            ))['cnt'] ?? 0);
            if ($unsynced > 0) {
                $detected[] = [
                    'dedupe_key' => 'accounting:unsynced_transactions',
                    'alert_type' => 'missing_accounting_record',
                    'severity' => 'medium',
                    'title' => "{$unsynced} successful transaction(s) pending accounting sync",
                    'explanation' => 'Trigger Sync & Refresh in the accounting console to materialize these entries.',
                    'transaction_reference' => 'SYNC-PENDING',
                    'service_domain' => 'reconciliation',
                    'provider_id' => null,
                    'expected_amount' => null,
                    'recorded_amount' => null,
                    'difference_amount' => null,
                ];
            }
        } catch (Throwable) {
        }

        $createdCount = 0;
        $updatedCount = 0;
        if ($persist) {
            $now = gmdate('Y-m-d H:i:s');
            foreach ($detected as $a) {
                $existing = $this->db->fetchOne(
                    'SELECT id FROM financial_alerts WHERE dedupe_key = ? AND status IN ("open", "acknowledged", "investigating") LIMIT 1',
                    [$a['dedupe_key']]
                );
                if ($existing) {
                    $this->db->execute(
                        'UPDATE financial_alerts
                         SET severity = ?, title = ?, explanation = ?, expected_amount = ?, recorded_amount = ?, difference_amount = ?,
                             last_detected_at = ?, detection_count = detection_count + 1
                         WHERE id = ?',
                        [
                            $a['severity'], $a['title'], $a['explanation'],
                            $a['expected_amount'], $a['recorded_amount'], $a['difference_amount'],
                            $now, $existing['id'],
                        ]
                    );
                    $updatedCount++;
                } else {
                    $this->db->execute(
                        'INSERT INTO financial_alerts
                            (id, dedupe_key, alert_type, severity, title, explanation, transaction_reference,
                             service_domain, provider_id, expected_amount, recorded_amount, difference_amount,
                             status, first_detected_at, last_detected_at, detection_count)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, "open", ?, ?, 1)',
                        [
                            self::uuid(), $a['dedupe_key'], $a['alert_type'], $a['severity'],
                            $a['title'], $a['explanation'], $a['transaction_reference'],
                            $a['service_domain'], $a['provider_id'],
                            $a['expected_amount'], $a['recorded_amount'], $a['difference_amount'],
                            $now, $now,
                        ]
                    );
                    $createdCount++;
                }
            }
        }

        return [
            'scanned_at' => gmdate('c'),
            'detected_count' => count($detected),
            'new_alerts_created' => $createdCount,
            'existing_alerts_updated' => $updatedCount,
            'alerts' => $this->listAlerts(),
        ];
    }

    public function listAlerts(array $filters = []): array
    {
        $sql = 'SELECT * FROM financial_alerts WHERE 1=1';
        $params = [];
        if (!empty($filters['status']) && in_array($filters['status'], ['open', 'acknowledged', 'investigating', 'resolved', 'dismissed'], true)) {
            $sql .= ' AND status = ?';
            $params[] = (string)$filters['status'];
        }
        if (!empty($filters['severity']) && in_array($filters['severity'], ['critical', 'high', 'medium', 'info'], true)) {
            $sql .= ' AND severity = ?';
            $params[] = (string)$filters['severity'];
        }
        $sql .= ' ORDER BY FIELD(status, "open", "investigating", "acknowledged", "resolved", "dismissed"), FIELD(severity, "critical", "high", "medium", "info"), last_detected_at DESC LIMIT 200';
        return $this->db->fetchAll($sql, $params);
    }

    public function updateAlertStatus(string $id, array $payload, array $actor): array
    {
        $row = $this->db->fetchOne('SELECT * FROM financial_alerts WHERE id = ? LIMIT 1', [$id]);
        if (!$row) {
            throw new \RuntimeException('Financial alert not found.');
        }
        $status = trim((string)($payload['status'] ?? $row['status']));
        if (!in_array($status, ['open', 'acknowledged', 'investigating', 'resolved', 'dismissed'], true)) {
            throw new \InvalidArgumentException('Invalid alert status.');
        }

        $actorId = (string)($actor['id'] ?? $actor['user_id'] ?? 'admin');
        $actorName = trim((string)($actor['full_name'] ?? $actor['name'] ?? $actor['email'] ?? $actorId));
        $notes = array_key_exists('investigation_notes', $payload) ? trim((string)$payload['investigation_notes']) : $row['investigation_notes'];
        $resNote = array_key_exists('resolution_note', $payload) ? substr(trim((string)$payload['resolution_note']), 0, 500) : $row['resolution_note'];
        $assignedTo = array_key_exists('assigned_to', $payload) ? trim((string)$payload['assigned_to']) : $row['assigned_to'];
        $assignedName = array_key_exists('assigned_to_name', $payload) ? trim((string)$payload['assigned_to_name']) : $row['assigned_to_name'];

        $ackBy = $status === 'acknowledged' && empty($row['acknowledged_by']) ? $actorId : $row['acknowledged_by'];
        $ackAt = $status === 'acknowledged' && empty($row['acknowledged_at']) ? gmdate('Y-m-d H:i:s') : $row['acknowledged_at'];
        $resBy = in_array($status, ['resolved', 'dismissed'], true) ? $actorId : $row['resolved_by'];
        $resAt = in_array($status, ['resolved', 'dismissed'], true) ? gmdate('Y-m-d H:i:s') : $row['resolved_at'];

        $this->db->execute(
            'UPDATE financial_alerts
             SET status = ?, assigned_to = ?, assigned_to_name = ?, acknowledged_by = ?, acknowledged_at = ?,
                 investigation_notes = ?, resolved_by = ?, resolved_at = ?, resolution_note = ?
             WHERE id = ?',
            [
                $status,
                $assignedTo ?: null,
                $assignedName ?: ($assignedTo ? $actorName : null),
                $ackBy,
                $ackAt,
                $notes,
                $resBy,
                $resAt,
                $resNote,
                $id,
            ]
        );

        return $this->db->fetchOne('SELECT * FROM financial_alerts WHERE id = ? LIMIT 1', [$id]) ?? $row;
    }

    // =========================================================================
    // 7. DAILY, WEEKLY, MONTHLY & YEARLY REPORTS (Africa/Lagos, DEDUPLICATED)
    // =========================================================================

    public function buildPeriodicReport(string $periodType, ?string $anchorDate = null): array
    {
        $type = strtolower(trim($periodType));
        if (!in_array($type, ['daily', 'weekly', 'monthly', 'yearly'], true)) {
            throw new \InvalidArgumentException('period_type must be daily, weekly, monthly, or yearly.');
        }

        $nowLagos = $anchorDate
            ? new DateTimeImmutable($anchorDate . ' 12:00:00', $this->lagosTz)
            : new DateTimeImmutable('now', $this->lagosTz);

        if ($type === 'daily') {
            $curStart = $nowLagos->format('Y-m-d');
            $curEnd = $curStart;
            $prevStart = $nowLagos->modify('-1 day')->format('Y-m-d');
            $prevEnd = $prevStart;
            $reportKey = 'daily:' . $curStart;
        } elseif ($type === 'weekly') {
            $curEndDt = $nowLagos;
            $curStartDt = $nowLagos->modify('-6 days');
            $curStart = $curStartDt->format('Y-m-d');
            $curEnd = $curEndDt->format('Y-m-d');
            $prevEnd = $curStartDt->modify('-1 day')->format('Y-m-d');
            $prevStart = $curStartDt->modify('-7 days')->format('Y-m-d');
            $reportKey = 'weekly:' . $curEndDt->format('o-\WW');
        } elseif ($type === 'monthly') {
            $curStart = $nowLagos->format('Y-m-01');
            $curEnd = $nowLagos->format('Y-m-t');
            $prevDt = $nowLagos->modify('first day of last month');
            $prevStart = $prevDt->format('Y-m-01');
            $prevEnd = $prevDt->format('Y-m-t');
            $reportKey = 'monthly:' . $nowLagos->format('Y-m');
        } else {
            $curStart = $nowLagos->format('Y-01-01');
            $curEnd = $nowLagos->format('Y-12-31');
            $prevYear = (int)$nowLagos->format('Y') - 1;
            $prevStart = "{$prevYear}-01-01";
            $prevEnd = "{$prevYear}-12-31";
            $reportKey = 'yearly:' . $nowLagos->format('Y');
        }

        $current = $this->getExecutiveSummary($curStart, $curEnd);
        $prevWin = $this->resolveWindow($prevStart, $prevEnd);
        $previous = $this->accounting->computePeriodSummary($prevWin['start_utc'], $prevWin['end_utc'], $prevStart, $prevEnd);
        $providers = $this->getProviderPerformance($curStart, $curEnd);
        $services = $this->getServiceProfitability($curStart, $curEnd);

        $curRev = (float)$current['kpis']['total_service_revenue'];
        $prevRev = (float)($previous['total_business_revenue'] ?? 0);
        $curProfit = (float)$current['kpis']['net_profit'];
        $prevProfit = (float)($previous['net_profit'] ?? 0);

        return [
            'report_key' => $reportKey,
            'period_type' => $type,
            'timezone' => 'Africa/Lagos',
            'period_start' => $curStart,
            'period_end' => $curEnd,
            'previous_period_start' => $prevStart,
            'previous_period_end' => $prevEnd,
            'generated_at_lagos' => (new DateTimeImmutable('now', $this->lagosTz))->format('Y-m-d H:i:s') . ' WAT',
            'kpis' => $current['kpis'],
            'comparison' => [
                'previous_revenue' => round($prevRev, 2),
                'revenue_delta' => round($curRev - $prevRev, 2),
                'revenue_change_percent' => $prevRev > 0 ? round((($curRev - $prevRev) / $prevRev) * 100, 2) : null,
                'previous_net_profit' => round($prevProfit, 2),
                'net_profit_delta' => round($curProfit - $prevProfit, 2),
                'previous_expenses' => round((float)($previous['operating_expenses'] ?? 0), 2),
                'previous_refunds' => round((float)($previous['website_refunds'] ?? 0), 2),
            ],
            'daily_trend' => $current['daily_trend'],
            'expense_by_category' => $current['expense_by_category'],
            'services' => $services['services'],
            'providers' => $providers['providers'],
            'loss_making_services' => $current['loss_making_services'],
            'open_alerts' => array_slice($this->listAlerts(['status' => 'open']), 0, 25),
        ];
    }

    public function dispatchPeriodicEmailReport(
        string $periodType,
        bool $force = false,
        string $triggeredBy = 'admin',
        ?string $anchorDate = null
    ): array {
        // Preserve existing daily midday report engine for daily cron if needed
        $report = $this->buildPeriodicReport($periodType, $anchorDate);
        $reportKey = (string)$report['report_key'];

        if (!$force) {
            $sent = $this->db->fetchOne(
                'SELECT id, created_at FROM accounting_periodic_report_logs WHERE report_key = ? AND status = "sent" LIMIT 1',
                [$reportKey]
            );
            if ($sent) {
                return [
                    'success' => true,
                    'skipped' => true,
                    'reason' => "Report {$reportKey} already dispatched at {$sent['created_at']}.",
                    'report_key' => $reportKey,
                ];
            }
        }

        $cfg = $this->accounting->getConfig();
        $recipients = array_values(array_filter(array_map('trim', (array)($cfg['report_recipients'] ?? []))));
        if (empty($recipients)) {
            return [
                'success' => false,
                'skipped' => true,
                'reason' => 'No accounting report email recipients configured.',
                'report_key' => $reportKey,
            ];
        }

        $k = $report['kpis'];
        $subject = sprintf(
            'HAMBAK %s Financial Report (%s to %s WAT)',
            ucfirst($report['period_type']),
            $report['period_start'],
            $report['period_end']
        );
        $html = sprintf(
            '<h2>%s</h2><p>Reporting Period: <strong>%s</strong> to <strong>%s</strong> (%s)</p>'
            . '<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;font-family:sans-serif;font-size:13px;">'
            . '<tr><td>Total Service Revenue</td><td align="right">₦%s</td></tr>'
            . '<tr><td>External Provider Costs</td><td align="right">₦%s</td></tr>'
            . '<tr><td>Internal Fulfilment Costs</td><td align="right">₦%s</td></tr>'
            . '<tr><td>Gross Profit</td><td align="right">₦%s</td></tr>'
            . '<tr><td>Operating Expenses</td><td align="right">₦%s</td></tr>'
            . '<tr><td><strong>Net Profit</strong></td><td align="right"><strong>₦%s</strong></td></tr>'
            . '<tr><td>Customer Wallet Funding</td><td align="right">₦%s</td></tr>'
            . '<tr><td>Customer Wallet Liabilities</td><td align="right">₦%s</td></tr>'
            . '<tr><td>Refunds</td><td align="right">₦%s</td></tr>'
            . '<tr><td>Open Financial Alerts</td><td align="right">%d (%d critical)</td></tr>'
            . '</table>',
            htmlspecialchars($subject, ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($report['period_start'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($report['period_end'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($report['timezone'], ENT_QUOTES, 'UTF-8'),
            number_format((float)$k['total_service_revenue'], 2),
            number_format((float)$k['total_provider_costs'], 2),
            number_format((float)$k['total_internal_fulfilment_costs'], 2),
            number_format((float)$k['gross_profit'], 2),
            number_format((float)$k['operating_expenses'], 2),
            number_format((float)$k['net_profit'], 2),
            number_format((float)$k['wallet_funding_received'], 2),
            number_format((float)$k['customer_wallet_liabilities'], 2),
            number_format((float)$k['refunds'], 2),
            (int)$k['open_alerts_count'],
            (int)$k['critical_alerts_count']
        );

        $status = 'sent';
        $errMsg = null;
        $failures = [];
        try {
            $mailer = new EmailService();
            foreach ($recipients as $to) {
                $res = $mailer->send($to, $subject, $html, '', null, [
                    'category' => 'accounting_periodic_report',
                    'report_key' => $reportKey,
                    'period_type' => $report['period_type'],
                ]);
                if (is_array($res) && array_key_exists('success', $res) && !$res['success']) {
                    $failures[] = $to . ': ' . ($res['error'] ?? 'send failed');
                }
            }
            if (!empty($failures)) {
                $status = count($failures) === count($recipients) ? 'failed' : 'partial';
                $errMsg = substr(implode('; ', $failures), 0, 500);
            }
        } catch (Throwable $e) {
            $status = 'failed';
            $errMsg = substr($e->getMessage(), 0, 500);
        }

        $this->db->execute(
            'INSERT INTO accounting_periodic_report_logs
                (id, report_key, period_type, period_start, period_end, timezone, triggered_by, recipients, status, summary_snapshot, error_message)
             VALUES (?, ?, ?, ?, ?, "Africa/Lagos", ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                triggered_by = VALUES(triggered_by),
                recipients = VALUES(recipients),
                status = VALUES(status),
                summary_snapshot = VALUES(summary_snapshot),
                error_message = VALUES(error_message),
                created_at = CURRENT_TIMESTAMP',
            [
                self::uuid(),
                $reportKey,
                $report['period_type'],
                $report['period_start'],
                $report['period_end'],
                substr($triggeredBy, 0, 64),
                implode(', ', $recipients),
                $status,
                json_encode($k, JSON_UNESCAPED_SLASHES),
                $errMsg,
            ]
        );

        return [
            'success' => $status === 'sent',
            'skipped' => false,
            'report_key' => $reportKey,
            'recipients' => $recipients,
            'error' => $errMsg,
        ];
    }

    // =========================================================================
    // 8. FORMULA-SAFE CSV / EXCEL EXPORTS
    // =========================================================================

    public function buildSafeExport(string $dataset, ?string $dateFrom = null, ?string $dateTo = null, string $format = 'csv'): array
    {
        $ds = strtolower(trim($dataset));
        $fmt = strtolower(trim($format)) === 'xls' ? 'xls' : 'csv';
        $headers = [];
        $rows = [];

        if ($ds === 'services') {
            $data = $this->getServiceProfitability($dateFrom, $dateTo);
            $headers = ['Service', 'Total Tx', 'Success', 'Failed', 'Pending', 'Gross Charges', 'Refunds', 'Net Revenue', 'External Cost', 'Internal Cost', 'Gross Profit', 'Net Contribution', 'Margin %', 'Confirmed Loss', 'Status'];
            foreach ($data['services'] as $s) {
                $rows[] = [$s['label'], $s['total_transactions'], $s['successful_transactions'], $s['failed_transactions'], $s['pending_transactions'], $s['total_customer_charges'], $s['total_refunds'], $s['net_service_revenue'], $s['external_provider_costs'], $s['internal_fulfilment_costs'], $s['gross_profit'], $s['net_contribution'], $s['profit_margin_percent'], $s['confirmed_loss'], $s['reconciliation_status']];
            }
        } elseif ($ds === 'providers') {
            $data = $this->getProviderPerformance($dateFrom, $dateTo);
            $headers = ['Provider', 'Services', 'Volume', 'Success', 'Failed', 'Pending', 'Success Rate %', 'Customer Revenue', 'Provider Costs', 'Internal Costs', 'Refunds', 'Net Profit'];
            foreach ($data['providers'] as $p) {
                $rows[] = [$p['provider_name'], implode('; ', $p['services_supplied']), $p['transaction_volume'], $p['successful_requests'], $p['failed_requests'], $p['pending_requests'], $p['success_rate_percent'], $p['customer_revenue'], $p['provider_costs'], $p['internal_costs'], $p['refunds_amount'], $p['net_profit']];
            }
        } elseif ($ds === 'alerts') {
            $alerts = $this->listAlerts();
            $headers = ['Severity', 'Status', 'Type', 'Title', 'Reference', 'Expected', 'Recorded', 'Difference', 'Detections', 'Last Detected'];
            foreach ($alerts as $a) {
                $rows[] = [$a['severity'], $a['status'], $a['alert_type'], $a['title'], $a['transaction_reference'] ?? '', $a['expected_amount'] ?? '', $a['recorded_amount'] ?? '', $a['difference_amount'] ?? '', $a['detection_count'], $a['last_detected_at']];
            }
        } else {
            $exec = $this->getExecutiveSummary($dateFrom, $dateTo);
            $headers = ['Metric', 'Value'];
            foreach ($exec['kpis'] as $k => $v) {
                $rows[] = [ucwords(str_replace('_', ' ', $k)), $v];
            }
            $ds = 'executive';
        }

        $stamp = gmdate('Ymd-His');
        if ($fmt === 'xls') {
            $out = "<html><head><meta charset=\"UTF-8\"></head><body><table border=\"1\"><thead><tr>";
            foreach ($headers as $h) {
                $out .= '<th>' . htmlspecialchars((string)$h, ENT_QUOTES, 'UTF-8') . '</th>';
            }
            $out .= '</tr></thead><tbody>';
            foreach ($rows as $r) {
                $out .= '<tr>';
                foreach ($r as $cell) {
                    $str = (string)($cell ?? '');
                    if ($str !== '' && preg_match('/^[=+\-@\t\r]/', $str) === 1) {
                        $str = "'" . $str;
                    }
                    $out .= '<td>' . htmlspecialchars($str, ENT_QUOTES, 'UTF-8') . '</td>';
                }
                $out .= '</tr>';
            }
            $out .= '</tbody></table></body></html>';
            return [
                'filename' => "hambak-{$ds}-{$stamp}.xls",
                'content_type' => 'application/vnd.ms-excel; charset=utf-8',
                'content' => $out,
            ];
        }

        $lines = [implode(',', array_map([self::class, 'escapeCsvCell'], $headers))];
        foreach ($rows as $r) {
            $lines[] = implode(',', array_map([self::class, 'escapeCsvCell'], $r));
        }
        return [
            'filename' => "hambak-{$ds}-{$stamp}.csv",
            'content_type' => 'text/csv; charset=utf-8',
            'content' => "\xEF\xBB\xBF" . implode("\r\n", $lines) . "\r\n",
        ];
    }
}
