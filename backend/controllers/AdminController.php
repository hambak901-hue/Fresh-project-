<?php
/**
 * @file AdminController.php
 * Super Administrator Global Management Controller
 * Real-time financial analytics, customer registry, staff RBAC, and gateway management
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use Exception;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Core\Auth;
use HambakTech\Core\SchemaSync;
use HambakTech\Services\WalletService;
use HambakTech\Services\FootprintService;
use HambakTech\Services\MailService;
use HambakTech\Services\ReferralEngineService;
use HambakTech\Services\SmsService;
use HambakTech\Services\DashboardConfigService;
use HambakTech\Services\AdminAuditService;
use HambakTech\Services\CustomerNotificationDispatcher;
use HambakTech\Services\IdentityNormalizationService;
use HambakTech\Services\FulfilmentRouterService;
use HambakTech\Adapters\Verification\VeripineAdapter;
use HambakTech\Adapters\Verification\TwoSureVerifyAdapter;
use HambakTech\Adapters\Verification\TheGreenDomeAdapter;
use HambakTech\Adapters\Telecom\UlamaDataAdapter;
use HambakTech\Adapters\Telecom\VtpassAdapter;
use HambakTech\Adapters\Payment\PaystackAdapter;
use HambakTech\Adapters\Payment\FlutterwaveAdapter;
use Throwable;

class AdminController
{
    private Database $db;
    private WalletService $walletService;

    public function __construct()
    {
        $this->db = Database::getInstance();
        $this->walletService = new WalletService();
        SchemaSync::syncSecurityAndReferralSchema($this->db);
    }

    private function recordAdminAudit(
        array $admin,
        string $action,
        array $details,
        ?Request $request = null,
        string $entityType = 'admin',
        ?string $entityId = null,
        ?string $outcome = null,
        ?string $requestReference = null
    ): void {
        if ($outcome === null || trim($outcome) === '') {
            $actUpper = strtoupper(trim($action));
            if (
                str_ends_with($actUpper, '_FAILED') ||
                str_ends_with($actUpper, '_ERROR') ||
                str_contains($actUpper, '_FAILURE')
            ) {
                $outcome = 'failed';
            } elseif (
                str_ends_with($actUpper, '_REJECTED') ||
                str_ends_with($actUpper, '_DENIED') ||
                str_ends_with($actUpper, '_BLOCKED')
            ) {
                $outcome = 'rejected';
            } else {
                $outcome = 'success';
            }
        }
        AdminAuditService::record(
            $this->db,
            $admin,
            $action,
            $entityType,
            $entityId,
            $details,
            $outcome,
            $request,
            $requestReference
        );
    }

    private function hydrateCustomerRow(string $customerId): ?array
    {
        try {
            $row = $this->db->fetchOne(
                'SELECT u.id, u.email, u.full_name, u.phone_number, u.role, u.assigned_dashboard, u.assigned_permissions, u.wallet_balance,
                        u.kyc_status, u.tier, u.kyc_level, u.referral_code, u.status, u.avatar_url, u.email_verified,
                        u.must_change_password, u.password_reset_required_at, u.password_last_changed_at,
                        u.last_login_at, u.created_at, u.updated_at,
                        w.balance as live_balance,
                        p.nin, p.bvn, p.address, p.state, p.lga, p.bio, p.date_of_birth
                 FROM users u
                 LEFT JOIN wallets w ON w.user_id = u.id
                 LEFT JOIN user_profiles p ON p.user_id = u.id
                 WHERE u.id = :id',
                ['id' => $customerId]
            );
        } catch (Throwable) {
            $row = $this->db->fetchOne(
                'SELECT u.id, u.email, u.full_name, u.phone_number, u.role, u.wallet_balance,
                        u.kyc_status, u.tier, u.referral_code, u.status, u.avatar_url, u.email_verified,
                        u.created_at, u.updated_at,
                        w.balance as live_balance,
                        p.nin, p.bvn, p.address, p.state, p.lga, p.bio
                 FROM users u
                 LEFT JOIN wallets w ON w.user_id = u.id
                 LEFT JOIN user_profiles p ON p.user_id = u.id
                 WHERE u.id = :id',
                ['id' => $customerId]
            );
        }

        if (!$row) {
            return null;
        }

        $roleNorm = DashboardConfigService::normalizeRole((string)($row['role'] ?? 'customer'));
        $row['role'] = $roleNorm;
        $row['assigned_dashboard'] = DashboardConfigService::normalizeDashboardKey($row['assigned_dashboard'] ?? null, $roleNorm);
        $decodedPerms = is_string($row['assigned_permissions'] ?? null) ? json_decode($row['assigned_permissions'], true) : [];
        $row['permissions'] = ($roleNorm === 'superadmin')
            ? ['*']
            : (!empty($decodedPerms) && is_array($decodedPerms) ? $decodedPerms : DashboardConfigService::getDefaultPermissionsForRole($roleNorm));
        unset($row['assigned_permissions']);
        $row['wallet_balance'] = (float)($row['live_balance'] ?? $row['wallet_balance'] ?? 0);
        $row['tier'] = (int)($row['tier'] ?? 1);
        $row['kyc_level'] = (int)($row['kyc_level'] ?? $row['tier']);
        $row['email_verified'] = (bool)($row['email_verified'] ?? false);
        $row['must_change_password'] = !empty($row['must_change_password']);
        $row['password_reset_required_at'] = $row['password_reset_required_at'] ?? null;
        $row['password_last_changed_at'] = $row['password_last_changed_at'] ?? null;
        $createdTs = !empty($row['created_at']) ? strtotime((string)$row['created_at']) : false;
        $row['is_new'] = $createdTs !== false && $createdTs >= (time() - 72 * 3600);
        unset($row['live_balance']);

        $kycIdRows = $this->db->fetchAll(
            'SELECT id FROM kyc_submissions WHERE user_id = :uid ORDER BY created_at DESC',
            ['uid' => $customerId]
        );
        $kycRows = [];
        if (!empty($kycIdRows)) {
            $kycIds = array_values(array_filter(array_column($kycIdRows, 'id')));
            if (!empty($kycIds)) {
                $phList = [];
                $kParams = [];
                foreach ($kycIds as $kIdx => $kId) {
                    $phList[] = ':kid_' . $kIdx;
                    $kParams['kid_' . $kIdx] = $kId;
                }
                $kycRows = $this->db->fetchAll(
                    'SELECT * FROM kyc_submissions WHERE id IN (' . implode(', ', $phList) . ')',
                    $kParams
                );
                $kMap = array_flip($kycIds);
                usort($kycRows, static fn($a, $b) => ($kMap[$a['id']] ?? PHP_INT_MAX) <=> ($kMap[$b['id']] ?? PHP_INT_MAX));
            }
        }
        $row['kyc_documents'] = array_map(function ($k) {
            return [
                'id' => $k['id'],
                'id_type' => $k['id_type'] ?? 'NIN',
                'id_number' => $k['id_number'] ?? ($k['nin'] ?: ($k['bvn'] ?: 'N/A')),
                'doc_url' => $k['id_document_url'] ?? $k['doc_url'] ?? null,
                'selfie_url' => $k['selfie_url'] ?? null,
                'proof_of_address_url' => $k['proof_of_address_url'] ?? null,
                'nin' => $k['nin'] ?? null,
                'bvn' => $k['bvn'] ?? null,
                'residential_address' => $k['residential_address'] ?? null,
                'state' => $k['state'] ?? null,
                'lga' => $k['lga'] ?? null,
                'date_of_birth' => $k['date_of_birth'] ?? null,
                'target_level' => (int)($k['target_level'] ?? 2),
                'submitted_at' => $k['submitted_at'] ?? $k['created_at'],
                'status' => $k['status'] ?? 'pending',
                'review_notes' => $k['review_notes'] ?? null,
            ];
        }, $kycRows);

        return $row;
    }

    public function overview(Request $request): void
    {
        $actor = Auth::requireRole($request, Auth::CONSOLE_ROLES);
        $isSuperActor = ($actor['role'] === 'superadmin') || in_array('*', $actor['permissions'] ?? [], true);
        $canCustomers = $isSuperActor || Auth::hasPermission($actor, 'customers');
        $canKyc = $isSuperActor || Auth::hasPermission($actor, 'kyc') || $canCustomers;
        $canWallet = $isSuperActor || Auth::hasPermission($actor, 'wallet');
        $canFinance = $isSuperActor || Auth::hasPermission($actor, 'accounting') || Auth::hasPermission($actor, 'reports') || $canWallet;
        $canServices = $isSuperActor || Auth::hasPermission($actor, 'services') || Auth::hasPermission($actor, 'settings');
        $canPrinting = $isSuperActor || Auth::hasPermission($actor, 'printing') || Auth::hasPermission($actor, 'printing_pricing');

        // 1. User Metrics
        $userStats = $this->db->fetchOne(
            'SELECT 
                SUM(CASE WHEN role IN ("customer", "student", "agent") THEN 1 ELSE 0 END) as total_customers,
                SUM(CASE WHEN status = "active" AND role IN ("customer", "student", "agent") THEN 1 ELSE 0 END) as active_customers,
                SUM(CASE WHEN status = "suspended" AND role IN ("customer", "student", "agent") THEN 1 ELSE 0 END) as suspended_customers,
                SUM(CASE WHEN role IN ("support", "staff", "manager", "admin", "superadmin") THEN 1 ELSE 0 END) as total_staff,
                SUM(CASE WHEN role IN ("customer", "student", "agent") AND DATE(created_at) = CURDATE() THEN 1 ELSE 0 END) as today_registrations,
                SUM(CASE WHEN role IN ("customer", "student", "agent") AND kyc_status = "pending" THEN 1 ELSE 0 END) as pending_kyc_users
             FROM users'
        );

        $pendingKycSubRow = $this->db->fetchOne(
            'SELECT COUNT(*) as count FROM kyc_submissions WHERE status = "pending"'
        );
        $pendingKycCount = max((int)($pendingKycSubRow['count'] ?? 0), (int)($userStats['pending_kyc_users'] ?? 0));

        // 2. Financial Metrics (exclude internal console/admin wallets from customer float liability)
        $walletStats = $this->db->fetchOne(
            'SELECT 
                COALESCE(SUM(w.balance), 0) as total_wallet_balances 
             FROM wallets w
             INNER JOIN users u ON u.id = w.user_id
             WHERE w.status = "active" AND u.role IN ("customer", "student", "agent")'
        );

        $txStats = $this->db->fetchOne(
            'SELECT 
                COALESCE(SUM(CASE WHEN type = "credit" AND category = "funding" AND status = "successful" THEN amount ELSE 0 END), 0) as total_wallet_funding,
                COALESCE(SUM(CASE WHEN type = "credit" AND (category IN ("refund", "modification_refund", "enrolment_refund", "printing_refund") OR reference LIKE "REFUND\_%" OR reference LIKE "MREF\_%" OR reference LIKE "PRT\_REF\_%") AND status = "successful" THEN amount ELSE 0 END), 0) as total_refunds,
                COALESCE(SUM(CASE WHEN type = "debit" AND status = "successful" AND COALESCE(category, "") NOT IN ("withdrawal", "manual_adjustment", "reversal", "refund", "referral_withdrawal") AND reference NOT LIKE "REFUND\_%" AND reference NOT LIKE "REV\_%" THEN amount ELSE 0 END), 0) as total_service_sales,
                COUNT(CASE WHEN status = "successful" THEN 1 END) as successful_transactions,
                COUNT(CASE WHEN status = "pending" THEN 1 END) as pending_transactions,
                COUNT(CASE WHEN status = "failed" THEN 1 END) as failed_transactions
             FROM transactions'
        );

        // 3. Telecom Order Profits
        $orderStats = $this->db->fetchOne(
            'SELECT 
                COALESCE(SUM(cost_price), 0) as provider_expenditure,
                COALESCE(SUM(profit), 0) as gross_profit
             FROM telecom_orders 
             WHERE status = "successful"'
        );

        // 4. Verification, Modification & Enrolment Revenue & Separated Cost (external provider_cost vs internal_fulfilment_cost)
        $vrfStats = $this->db->fetchOne(
            'SELECT 
                COALESCE(SUM(cost), 0) as vrf_revenue,
                COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_instant") = "internal_manual" OR COALESCE(provider, "") = "hambak_manual" THEN 0 ELSE COALESCE(provider_cost, 0) END), 0) as vrf_external_cost,
                COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_instant") = "internal_manual" OR COALESCE(provider, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE 0 END), 0) as vrf_internal_cost,
                COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_instant") = "internal_manual" OR COALESCE(provider, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END), 0) as vrf_wholesale
             FROM verification_records 
             WHERE status = "completed"'
        );
        $modOverview = ['rev' => 0.0, 'cost' => 0.0, 'ext' => 0.0, 'int' => 0.0];
        try {
            $mr = $this->db->fetchOne(
                'SELECT COALESCE(SUM(customer_price), 0) as rev,
                        COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN 0 ELSE COALESCE(provider_cost, 0) END), 0) as ext_cost,
                        COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE 0 END), 0) as int_cost,
                        COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END), 0) as cost
                 FROM modification_requests WHERE status = "completed"'
            );
            if ($mr) {
                $modOverview = ['rev' => (float)$mr['rev'], 'cost' => (float)$mr['cost'], 'ext' => (float)$mr['ext_cost'], 'int' => (float)$mr['int_cost']];
            }
        } catch (Throwable) {
        }
        $enrOverview = ['rev' => 0.0, 'cost' => 0.0, 'ext' => 0.0, 'int' => 0.0];
        try {
            $er = $this->db->fetchOne(
                'SELECT COALESCE(SUM(customer_price), 0) as rev,
                        COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN 0 ELSE COALESCE(provider_cost, 0) END), 0) as ext_cost,
                        COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE 0 END), 0) as int_cost,
                        COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END), 0) as cost
                 FROM enrolment_orders WHERE status = "completed"'
            );
            if ($er) {
                $enrOverview = ['rev' => (float)$er['rev'], 'cost' => (float)$er['cost'], 'ext' => (float)$er['ext_cost'], 'int' => (float)$er['int_cost']];
            }
        } catch (Throwable) {
        }

        $pendingFundingCount = (int)$this->db->fetchOne(
            'SELECT COUNT(*) as count FROM manual_funding_requests WHERE status = "pending"'
        )['count'];

        $pendingFundings = $this->db->fetchAll(
            'SELECT m.*, u.full_name, u.email, u.phone_number,
                    COALESCE(w.balance, u.wallet_balance, 0) as current_balance,
                    m.payment_reference as reference
             FROM manual_funding_requests m
             LEFT JOIN users u ON u.id = m.user_id
             LEFT JOIN wallets w ON w.user_id = m.user_id
             WHERE m.status = "pending"
             ORDER BY m.created_at DESC LIMIT 5'
        );
        foreach ($pendingFundings as &$pf) {
            $amt = (float)($pf['amount'] ?? 0);
            $curBal = (float)($pf['current_balance'] ?? 0);
            $pf['amount'] = $amt;
            $pf['description'] = $pf['remarks'] ?: ("Manual bank transfer deposit to {$pf['bank_name']}");
            $pf['customer'] = [
                'id' => $pf['user_id'] ?? '',
                'full_name' => $pf['full_name'] ?: ($pf['depositor_name'] ?: 'Customer'),
                'email' => $pf['email'] ?: '',
                'phone_number' => $pf['phone_number'] ?: '',
                'current_balance' => $curBal,
            ];
            $pf['metadata'] = [
                'sender_name' => $pf['depositor_name'] ?: ($pf['full_name'] ?: 'Customer'),
                'bank_name' => $pf['bank_name'] ?: 'Moniepoint MFB',
                'account_number' => preg_replace('/\s+/', '', (string)($pf['account_number'] ?? '5210741634')) ?: '5210741634',
                'payment_date' => $pf['payment_date'] ?: '',
                'payment_method' => $pf['payment_method'] ?: 'Bank Transfer',
                'customer_remarks' => $pf['remarks'] ?: '',
                'payment_proof_url' => $pf['teller_proof_url'] ?: '',
                'proof_filename' => $pf['proof_filename'] ?: '',
            ];
        }
        unset($pf);

        // 5. Recent Registrations & Orders
        $recentUsers = $this->db->fetchAll(
            'SELECT u.id, u.full_name, u.email, u.phone_number, u.role, u.assigned_dashboard, COALESCE(w.balance, u.wallet_balance, 0) as wallet_balance,
                    u.kyc_status, u.tier, u.status, u.created_at 
             FROM users u
             LEFT JOIN wallets w ON w.user_id = u.id
             WHERE u.role IN ("customer", "student", "agent") 
             ORDER BY u.created_at DESC LIMIT 8'
        );
        foreach ($recentUsers as &$ru) {
            $ru['wallet_balance'] = (float)$ru['wallet_balance'];
            $ru['tier'] = (int)($ru['tier'] ?? 1);
            $ruRole = DashboardConfigService::normalizeRole((string)($ru['role'] ?? 'customer'));
            $ru['role'] = $ruRole;
            $ru['assigned_dashboard'] = DashboardConfigService::normalizeDashboardKey($ru['assigned_dashboard'] ?? null, $ruRole);
            $ts = !empty($ru['created_at']) ? strtotime((string)$ru['created_at']) : false;
            $ru['is_new'] = $ts !== false && $ts >= (time() - 72 * 3600);
        }

        $recentOrders = $this->db->fetchAll(
            'SELECT o.id, u.full_name as customer_name, o.service_type, o.plan, o.amount, o.status, o.created_at
             FROM telecom_orders o
             LEFT JOIN users u ON u.id = o.user_id
             ORDER BY o.created_at DESC LIMIT 5'
        );

        // 6. Provider Operational Status
        $providers = $this->db->fetchAll(
            'SELECT id, name, provider_type, is_active, is_default, balance, last_ping_status, last_ping_latency, last_ping_at 
             FROM providers'
        );

        // 4b. Additional business verticals (Printing, NECO, Academy) — realized/paid figures ONLY
        // Unpaid printing quotes must NEVER be deducted as realized cost from platform margin.
        $extraVerticals = [
            'printing' => ['revenue' => 0.0, 'cost' => 0.0, 'profit' => 0.0, 'unpaid_quote_cost' => 0.0, 'unpaid_quote_value' => 0.0, 'included' => false],
            'neco' => ['revenue' => 0.0, 'cost' => 0.0, 'profit' => 0.0, 'included' => false],
            'academy' => ['revenue' => 0.0, 'cost' => 0.0, 'profit' => 0.0, 'included' => false],
            'store' => ['revenue' => 0.0, 'cost' => 0.0, 'profit' => 0.0, 'included' => false, 'note' => 'No settled store_orders table yet'],
        ];
        try {
            $prRev = $this->db->fetchOne(
                'SELECT
                    COALESCE(SUM(CASE
                        WHEN status = "Completed" THEN GREATEST(amount_paid, total_amount)
                        WHEN amount_paid > 0 THEN amount_paid
                        ELSE 0 END), 0) AS rev,
                    COALESCE(SUM(CASE
                        WHEN status = "Completed" OR amount_paid > 0 THEN internal_production_cost
                        ELSE 0 END), 0) AS realized_cost,
                    COALESCE(SUM(CASE
                        WHEN status NOT IN ("Completed", "Rejected", "Cancelled", "Refunded") AND COALESCE(amount_paid, 0) <= 0 THEN internal_production_cost
                        ELSE 0 END), 0) AS unpaid_cost,
                    COALESCE(SUM(CASE
                        WHEN status NOT IN ("Completed", "Rejected", "Cancelled", "Refunded") AND COALESCE(amount_paid, 0) <= 0 THEN total_amount
                        ELSE 0 END), 0) AS unpaid_val
                 FROM printing_orders WHERE status NOT IN ("Rejected", "Cancelled", "Refunded")'
            );
            if ($prRev) {
                $rVal = (float)$prRev['rev'];
                $cVal = (float)$prRev['realized_cost'];
                $extraVerticals['printing'] = [
                    'revenue' => $rVal,
                    'cost' => $cVal,
                    'profit' => round($rVal - $cVal, 2),
                    'unpaid_quote_cost' => (float)$prRev['unpaid_cost'],
                    'unpaid_quote_value' => (float)$prRev['unpaid_val'],
                    'included' => true,
                ];
            }
        } catch (Throwable) {
        }
        try {
            $necoRev = $this->db->fetchOne(
                'SELECT COALESCE(SUM(total_amount - COALESCE(refunded_amount, 0)), 0) AS rev,
                        COALESCE(SUM(COALESCE(portal_cost_total, 0) + COALESCE(internal_cost_total, 0)), 0) AS cost
                 FROM neco_batch_payments
                 WHERE status IN ("paid", "confirmed", "successful", "verified", "approved")'
            );
            if ($necoRev) {
                $rVal = (float)$necoRev['rev'];
                $cVal = (float)$necoRev['cost'];
                $extraVerticals['neco'] = ['revenue' => $rVal, 'cost' => $cVal, 'profit' => round($rVal - $cVal, 2), 'included' => true];
            }
        } catch (Throwable) {
        }
        try {
            $acadRev = $this->db->fetchOne(
                'SELECT COALESCE(SUM(amount), 0) AS rev FROM academy_payments WHERE status IN ("paid", "confirmed", "successful", "verified", "approved")'
            );
            if ($acadRev) {
                $rVal = (float)$acadRev['rev'];
                $extraVerticals['academy'] = ['revenue' => $rVal, 'cost' => 0.0, 'profit' => $rVal, 'included' => true];
            }
        } catch (Throwable) {
        }

        $totalSales = (float)($txStats['total_service_sales'] ?? 0);
        $telecomRev = round((float)($orderStats['provider_expenditure'] ?? 0) + (float)($orderStats['gross_profit'] ?? 0), 2);
        $identityExternalCost = (float)($vrfStats['vrf_external_cost'] ?? 0) + (float)$modOverview['ext'] + (float)$enrOverview['ext'];
        $identityInternalCost = (float)($vrfStats['vrf_internal_cost'] ?? 0) + (float)$modOverview['int'] + (float)$enrOverview['int'];
        $identityWholesale = (float)($vrfStats['vrf_wholesale'] ?? 0) + (float)$modOverview['cost'] + (float)$enrOverview['cost'];
        $identityRevenue = (float)($vrfStats['vrf_revenue'] ?? 0) + (float)$modOverview['rev'] + (float)$enrOverview['rev'];
        $extraRevSum = $extraVerticals['printing']['revenue'] + $extraVerticals['neco']['revenue'] + $extraVerticals['academy']['revenue'];
        $extraCostSum = $extraVerticals['printing']['cost'] + $extraVerticals['neco']['cost'] + $extraVerticals['academy']['cost'];
        $unpaidPrintCost = (float)($extraVerticals['printing']['unpaid_quote_cost'] ?? 0);
        $completedServiceRevenue = round($telecomRev + $identityRevenue + $extraRevSum, 2);
        $totalExternalExpenditure = round((float)($orderStats['provider_expenditure'] ?? 0) + $identityExternalCost, 2);
        $totalExpenditure = round((float)($orderStats['provider_expenditure'] ?? 0) + $identityWholesale + $extraCostSum, 2);
        $grossProfit = round($completedServiceRevenue - $totalExpenditure, 2);
        $walletTxRevenueGap = round($completedServiceRevenue - $totalSales, 2);
        $marginReconciliationNote = null;
        if (abs($walletTxRevenueGap) >= 1.0) {
            $marginReconciliationNote = sprintf(
                'Completed-order revenue (₦%s) differs from wallet-debit transactions (₦%s) by ₦%s due to historical/manual/batch settlements outside standard wallet debits. Net margin matches completed orders strictly%s.',
                number_format($completedServiceRevenue, 2),
                number_format($totalSales, 2),
                number_format(abs($walletTxRevenueGap), 2),
                $unpaidPrintCost > 0 ? sprintf('; unpaid printing quote est. cost (₦%s) is excluded until paid', number_format($unpaidPrintCost, 2)) : ''
            );
        } elseif ($unpaidPrintCost > 0) {
            $marginReconciliationNote = sprintf('Unpaid printing quote estimated cost (₦%s) is excluded from realized margin until payment is confirmed.', number_format($unpaidPrintCost, 2));
        }

        $printingSummary = null;
        if ($canPrinting) {
            try {
                $pr = $this->db->fetchOne(
                    'SELECT
                        COUNT(*) as total_orders,
                        SUM(CASE WHEN status IN ("Pending Review", "Under Review", "Awaiting Quotation") THEN 1 ELSE 0 END) as pending_review,
                        SUM(CASE WHEN status IN ("Quotation Sent", "Awaiting Payment") THEN 1 ELSE 0 END) as awaiting_payment,
                        SUM(CASE WHEN status IN ("Payment Confirmed", "Processing", "On Hold") THEN 1 ELSE 0 END) as processing,
                        SUM(CASE WHEN status IN ("Ready for Collection", "Ready for Dispatch", "Out for Delivery") THEN 1 ELSE 0 END) as ready_or_transit,
                        SUM(CASE WHEN status = "Completed" THEN 1 ELSE 0 END) as completed
                     FROM printing_orders'
                );
                if ($pr) {
                    $printingSummary = [
                        'total_orders' => (int)($pr['total_orders'] ?? 0),
                        'pending_review' => (int)($pr['pending_review'] ?? 0),
                        'awaiting_payment' => (int)($pr['awaiting_payment'] ?? 0),
                        'processing' => (int)($pr['processing'] ?? 0),
                        'ready_or_transit' => (int)($pr['ready_or_transit'] ?? 0),
                        'completed' => (int)($pr['completed'] ?? 0),
                    ];
                }
            } catch (Throwable) {
            }
        }

        $totalCustomersVal = $canCustomers ? (int)($userStats['total_customers'] ?? 0) : 0;
        $activeCustomersVal = $canCustomers ? (int)($userStats['active_customers'] ?? 0) : 0;
        $suspendedCustomersVal = $canCustomers ? (int)($userStats['suspended_customers'] ?? 0) : 0;
        $todayRegVal = $canCustomers ? (int)($userStats['today_registrations'] ?? 0) : 0;
        $pendingKycVal = $canKyc ? $pendingKycCount : 0;
        $walletFloatVal = $canFinance ? (float)($walletStats['total_wallet_balances'] ?? 0) : 0.0;
        $walletFundingVal = $canFinance ? (float)($txStats['total_wallet_funding'] ?? 0) : 0.0;
        $refundsVal = $canFinance ? (float)($txStats['total_refunds'] ?? 0) : 0.0;
        $salesVal = $canFinance ? $completedServiceRevenue : 0.0;
        $walletTxSalesVal = $canFinance ? $totalSales : 0.0;
        $expenditureVal = $canFinance ? $totalExpenditure : 0.0;
        $profitVal = $canFinance ? $grossProfit : 0.0;
        $succTxVal = $canFinance ? (int)($txStats['successful_transactions'] ?? 0) : 0;
        $pendTxVal = $canFinance ? (int)($txStats['pending_transactions'] ?? 0) : 0;
        $failTxVal = $canFinance ? (int)($txStats['failed_transactions'] ?? 0) : 0;
        $pendFundVal = $canWallet ? $pendingFundingCount : 0;

        $metrics = [
            'total_users' => $totalCustomersVal,
            'total_customers' => $totalCustomersVal,
            'totalCustomers' => $totalCustomersVal,
            'active_customers' => $activeCustomersVal,
            'activeCustomers' => $activeCustomersVal,
            'suspended_customers' => $suspendedCustomersVal,
            'suspendedCustomers' => $suspendedCustomersVal,
            'total_staff' => ($isSuperActor || Auth::hasPermission($actor, 'staff')) ? (int)($userStats['total_staff'] ?? 0) : 0,
            'totalStaff' => ($isSuperActor || Auth::hasPermission($actor, 'staff')) ? (int)($userStats['total_staff'] ?? 0) : 0,
            'today_registrations' => $todayRegVal,
            'todayRegistrations' => $todayRegVal,
            'pending_kyc_count' => $pendingKycVal,
            'pendingKycCount' => $pendingKycVal,
            'total_wallet_balances' => $walletFloatVal,
            'totalWalletBalances' => $walletFloatVal,
            'total_wallet_funding' => $walletFundingVal,
            'totalWalletFunding' => $walletFundingVal,
            'total_refunds' => $refundsVal,
            'totalRefunds' => $refundsVal,
            'total_service_sales' => $salesVal,
            'totalServiceSales' => $salesVal,
            'completed_service_revenue' => $salesVal,
            'wallet_tx_service_sales' => $walletTxSalesVal,
            'wallet_tx_revenue_gap' => $canFinance ? $walletTxRevenueGap : 0.0,
            'printing_unpaid_quote_cost' => $canFinance ? $unpaidPrintCost : 0.0,
            'reconciliation_note' => $canFinance ? $marginReconciliationNote : null,
            'provider_expenditure' => $expenditureVal,
            'providerExpenditure' => $expenditureVal,
            'external_provider_cost' => $canFinance ? $totalExternalExpenditure : 0.0,
            'internal_fulfilment_cost' => $canFinance ? $identityInternalCost : 0.0,
            'hambak_margin' => $profitVal,
            'gross_profit' => $profitVal,
            'grossProfit' => $profitVal,
            'successful_transactions' => $succTxVal,
            'successfulTransactions' => $succTxVal,
            'pending_transactions' => $pendTxVal,
            'pendingTransactions' => $pendTxVal,
            'failed_transactions' => $failTxVal,
            'failedTransactions' => $failTxVal,
            'pending_funding_approvals' => $pendFundVal,
            'pendingFundingApprovals' => $pendFundVal,
        ];

        $paystackDvaSummary = null;
        if ($canFinance || $canWallet) {
            $dvaSummary = [
                'eligible_customers' => 0,
                'active_accounts' => 0,
                'pending_accounts' => 0,
                'failed_accounts' => 0,
                'successful_deposits' => 0,
                'gross_deposits' => 0.0,
                'total_fees' => 0.0,
                'net_settlements' => 0.0,
                'wallet_credits' => 0.0,
                'quarantined_count' => 0,
                'quarantined_amount' => 0.0,
                'reversed_disputed_count' => 0,
                'reversed_disputed_amount' => 0.0,
                'enable_paystack_dva' => false,
                'dva_rollout_mode' => 'paused',
                'last_successful_webhook_at' => null,
            ];
            try {
                $gwRaw = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "payment_gateways_settings" LIMIT 1');
                $gwCfg = $gwRaw && !empty($gwRaw['setting_value']) ? json_decode((string)$gwRaw['setting_value'], true) : [];
                if (is_array($gwCfg)) {
                    $dvaSummary['enable_paystack_dva'] = !empty($gwCfg['enable_paystack_dva']);
                    $dvaSummary['dva_rollout_mode'] = (string)($gwCfg['dva_rollout_mode'] ?? 'paused');
                }
                $requireBvn = is_array($gwCfg) && array_key_exists('dva_require_bvn', $gwCfg) ? !empty($gwCfg['dva_require_bvn']) : true;
                $bvnSql = $requireBvn
                    ? ' AND EXISTS (SELECT 1 FROM user_profiles up WHERE up.user_id = u.id AND up.bvn IS NOT NULL AND CHAR_LENGTH(TRIM(up.bvn)) >= 11)'
                    : '';
                $eligRow = $this->db->fetchOne(
                    'SELECT COUNT(*) AS cnt
                     FROM users u
                     WHERE u.role IN ("customer", "student", "agent")
                       AND u.status = "active"
                       AND (COALESCE(u.email_verified, 0) = 1 OR COALESCE(u.email_verification_required, 0) = 0)
                       AND COALESCE(u.kyc_level, u.tier, 1) >= 2' . $bvnSql
                );
                $dvaSummary['eligible_customers'] = (int)($eligRow['cnt'] ?? 0);

                $vaRow = $this->db->fetchOne(
                    'SELECT
                        COUNT(CASE WHEN (provisioning_status = "active" OR (assignment_status = "assigned" AND account_status = "active" AND account_number != "")) THEN 1 END) AS active_cnt,
                        COUNT(CASE WHEN (provisioning_status IN ("processing", "pending_identification") OR (provisioning_status = "not_requested" AND assignment_status = "pending")) THEN 1 END) AS pending_cnt,
                        COUNT(CASE WHEN (provisioning_status = "failed" OR (provisioning_status = "not_requested" AND assignment_status = "failed")) THEN 1 END) AS failed_cnt
                     FROM customer_virtual_accounts
                     WHERE provider = "paystack"'
                );
                if ($vaRow) {
                    $dvaSummary['active_accounts'] = (int)($vaRow['active_cnt'] ?? 0);
                    $dvaSummary['pending_accounts'] = (int)($vaRow['pending_cnt'] ?? 0);
                    $dvaSummary['failed_accounts'] = (int)($vaRow['failed_cnt'] ?? 0);
                }

                $stRow = $this->db->fetchOne(
                    'SELECT
                        COUNT(CASE WHEN settlement_status = "settled" THEN 1 END) AS settled_cnt,
                        COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN gross_amount ELSE 0 END), 0) AS gross_sum,
                        COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN paystack_fee ELSE 0 END), 0) AS fee_sum,
                        COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN CASE WHEN net_settlement_amount > 0 THEN net_settlement_amount ELSE GREATEST(0, gross_amount - paystack_fee) END ELSE 0 END), 0) AS net_set_sum,
                        COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN net_credit_amount ELSE 0 END), 0) AS credit_sum,
                        COUNT(CASE WHEN settlement_status = "under_review" THEN 1 END) AS quar_cnt,
                        COALESCE(SUM(CASE WHEN settlement_status = "under_review" THEN gross_amount ELSE 0 END), 0) AS quar_sum,
                        COUNT(CASE WHEN settlement_status IN ("reversed", "disputed") THEN 1 END) AS rev_disp_cnt,
                        COALESCE(SUM(CASE WHEN settlement_status IN ("reversed", "disputed") THEN gross_amount ELSE 0 END), 0) AS rev_disp_sum
                     FROM paystack_dva_settlements'
                );
                if ($stRow) {
                    $dvaSummary['successful_deposits'] = (int)($stRow['settled_cnt'] ?? 0);
                    $dvaSummary['gross_deposits'] = round((float)($stRow['gross_sum'] ?? 0), 2);
                    $dvaSummary['total_fees'] = round((float)($stRow['fee_sum'] ?? 0), 2);
                    $dvaSummary['net_settlements'] = round((float)($stRow['net_set_sum'] ?? 0), 2);
                    $dvaSummary['wallet_credits'] = round((float)($stRow['credit_sum'] ?? 0), 2);
                    $dvaSummary['quarantined_count'] = (int)($stRow['quar_cnt'] ?? 0);
                    $dvaSummary['quarantined_amount'] = round((float)($stRow['quar_sum'] ?? 0), 2);
                    $dvaSummary['reversed_disputed_count'] = (int)($stRow['rev_disp_cnt'] ?? 0);
                    $dvaSummary['reversed_disputed_amount'] = round((float)($stRow['rev_disp_sum'] ?? 0), 2);
                }

                $whRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "paystack_dva_last_webhook_at" LIMIT 1');
                if ($whRow && !empty($whRow['setting_value'])) {
                    $dvaSummary['last_successful_webhook_at'] = (string)$whRow['setting_value'];
                }
            } catch (Throwable) {
            }
            $paystackDvaSummary = $dvaSummary;
        }

        // 7. Real Analytics Time Series (daily 14d, weekly 8w, monthly 6m) for executive charts
        $analyticsSeries = null;
        if ($canFinance) {
            $analyticsSeries = ['daily' => [], 'weekly' => [], 'monthly' => []];
            try {
                // Helper: map date-bucketed rows for completed revenue/cost across operational tables
                $buildBuckets = function (string $sqlFmt, string $sinceSql, array $keys, callable $labelFn) use ($canCustomers): array {
                    $map = [];
                    foreach ($keys as $k) {
                        $map[$k] = [
                            'key' => $k,
                            'label' => $labelFn($k),
                            'revenue' => 0.0,
                            'cost' => 0.0,
                            'margin' => 0.0,
                            'funding' => 0.0,
                            'tx_count' => 0,
                            'new_customers' => 0,
                        ];
                    }
                    // Telecom completed
                    foreach ($this->db->fetchAll("SELECT DATE_FORMAT(created_at, '{$sqlFmt}') AS bk, COALESCE(SUM(amount),0) AS rev, COALESCE(SUM(cost_price),0) AS cost FROM telecom_orders WHERE status = 'successful' AND created_at >= {$sinceSql} GROUP BY bk") as $r) {
                        $k = (string)$r['bk'];
                        if (isset($map[$k])) {
                            $map[$k]['revenue'] += (float)$r['rev'];
                            $map[$k]['cost'] += (float)$r['cost'];
                        }
                    }
                    // Verification completed
                    foreach ($this->db->fetchAll("SELECT DATE_FORMAT(created_at, '{$sqlFmt}') AS bk, COALESCE(SUM(cost),0) AS rev, COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode,'provider_instant')='internal_manual' OR COALESCE(provider,'')='hambak_manual' THEN COALESCE(internal_fulfilment_cost,0) ELSE COALESCE(provider_cost,0) END),0) AS cost FROM verification_records WHERE status = 'completed' AND created_at >= {$sinceSql} GROUP BY bk") as $r) {
                        $k = (string)$r['bk'];
                        if (isset($map[$k])) {
                            $map[$k]['revenue'] += (float)$r['rev'];
                            $map[$k]['cost'] += (float)$r['cost'];
                        }
                    }
                    // Modification completed
                    foreach ($this->db->fetchAll("SELECT DATE_FORMAT(created_at, '{$sqlFmt}') AS bk, COALESCE(SUM(customer_price),0) AS rev, COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode,'provider_async')='internal_manual' OR COALESCE(provider_id,'')='hambak_manual' THEN COALESCE(internal_fulfilment_cost,0) ELSE COALESCE(provider_cost,0) END),0) AS cost FROM modification_requests WHERE status = 'completed' AND created_at >= {$sinceSql} GROUP BY bk") as $r) {
                        $k = (string)$r['bk'];
                        if (isset($map[$k])) {
                            $map[$k]['revenue'] += (float)$r['rev'];
                            $map[$k]['cost'] += (float)$r['cost'];
                        }
                    }
                    // Wallet funding & transaction counts
                    foreach ($this->db->fetchAll("SELECT DATE_FORMAT(created_at, '{$sqlFmt}') AS bk, COALESCE(SUM(CASE WHEN type='credit' AND category='funding' AND status='successful' THEN amount ELSE 0 END),0) AS fund, COUNT(*) AS cnt FROM transactions WHERE created_at >= {$sinceSql} GROUP BY bk") as $r) {
                        $k = (string)$r['bk'];
                        if (isset($map[$k])) {
                            $map[$k]['funding'] += (float)$r['fund'];
                            $map[$k]['tx_count'] += (int)$r['cnt'];
                        }
                    }
                    // Customer signups
                    if ($canCustomers) {
                        foreach ($this->db->fetchAll("SELECT DATE_FORMAT(created_at, '{$sqlFmt}') AS bk, COUNT(*) AS cnt FROM users WHERE role IN ('customer','student','agent') AND created_at >= {$sinceSql} GROUP BY bk") as $r) {
                            $k = (string)$r['bk'];
                            if (isset($map[$k])) {
                                $map[$k]['new_customers'] += (int)$r['cnt'];
                            }
                        }
                    }
                    $out = [];
                    foreach ($map as $row) {
                        $row['revenue'] = round($row['revenue'], 2);
                        $row['cost'] = round($row['cost'], 2);
                        $row['margin'] = round($row['revenue'] - $row['cost'], 2);
                        $row['funding'] = round($row['funding'], 2);
                        $out[] = $row;
                    }
                    return $out;
                };

                // Daily: last 14 days
                $dailyKeys = [];
                for ($i = 13; $i >= 0; $i--) {
                    $dailyKeys[] = gmdate('Y-m-d', strtotime("-{$i} days"));
                }
                $analyticsSeries['daily'] = $buildBuckets(
                    '%Y-%m-%d',
                    'DATE_SUB(CURDATE(), INTERVAL 13 DAY)',
                    $dailyKeys,
                    static fn(string $k): string => date('j M', strtotime($k) ?: time())
                );

                // Weekly: last 8 ISO weeks
                $weeklyKeys = [];
                for ($i = 7; $i >= 0; $i--) {
                    $ts = strtotime("-{$i} weeks");
                    $weeklyKeys[] = gmdate('o-W', $ts);
                }
                $weeklyKeys = array_values(array_unique($weeklyKeys));
                $analyticsSeries['weekly'] = $buildBuckets(
                    '%x-%v',
                    'DATE_SUB(CURDATE(), INTERVAL 56 DAY)',
                    $weeklyKeys,
                    static function (string $k): string {
                        [$yr, $wk] = array_pad(explode('-', $k), 2, '1');
                        $dt = new \DateTimeImmutable();
                        $dt = $dt->setISODate((int)$yr, (int)$wk);
                        return $dt->format('j M');
                    }
                );

                // Monthly: last 6 calendar months
                $monthlyKeys = [];
                for ($i = 5; $i >= 0; $i--) {
                    $monthlyKeys[] = gmdate('Y-m', strtotime("first day of -{$i} months"));
                }
                $analyticsSeries['monthly'] = $buildBuckets(
                    '%Y-%m',
                    'DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 5 MONTH), "%Y-%m-01")',
                    $monthlyKeys,
                    static fn(string $k): string => date('M Y', strtotime($k . '-01') ?: time())
                );
            } catch (Throwable) {
            }
        }

        // 8. Compact HACOS Executive Intelligence summary & top open alerts
        $hacosSummary = null;
        $openAlertsPreview = [];
        if ($isSuperActor || Auth::hasPermission($actor, 'hacos') || Auth::hasPermission($actor, 'reports')) {
            try {
                $deptCnt = (int)(($this->db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_departments WHERE status = "active"'))['cnt'] ?? 0);
                $aiCnt = (int)(($this->db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_ai_employees WHERE status = "active"'))['cnt'] ?? 0);
                $openAlertCnt = (int)(($this->db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_executive_alerts WHERE status = "open"'))['cnt'] ?? 0);
                $pendApprCnt = (int)(($this->db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status = "pending"'))['cnt'] ?? 0);
                $openTaskCnt = (int)(($this->db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status IN ("open","in_progress","blocked","awaiting_approval")'))['cnt'] ?? 0);
                $overdueTaskCnt = (int)(($this->db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status IN ("open","in_progress","blocked") AND due_at IS NOT NULL AND due_at < NOW()'))['cnt'] ?? 0);
                $openTicketCnt = (int)(($this->db->fetchOne('SELECT COUNT(*) AS cnt FROM support_tickets WHERE status IN ("open","pending","in_progress")'))['cnt'] ?? 0);
                $cosRow = $this->db->fetchOne('SELECT MAX(updated_at) AS last_at FROM hacos_cos_threads');
                $llmHealthyRow = $this->db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_ai_providers p LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id WHERE p.status = "active" AND COALESCE(c.circuit_state, "closed") <> "open" AND (c.last_error_code IS NULL OR c.last_error_code <> "AI_INSUFFICIENT_CREDITS") AND (c.last_error_message IS NULL OR c.last_error_message NOT LIKE "%Insufficient credits%")');
                $hacosSummary = [
                    'active_departments' => $deptCnt,
                    'active_ai_staff' => $aiCnt,
                    'open_alerts' => $openAlertCnt,
                    'pending_approvals' => $pendApprCnt,
                    'open_tasks' => $openTaskCnt,
                    'overdue_tasks' => $overdueTaskCnt,
                    'open_tickets' => $openTicketCnt,
                    'last_cos_update' => $cosRow['last_at'] ?? null,
                    'llm_providers_funded' => ((int)($llmHealthyRow['cnt'] ?? 0)) > 0,
                ];
                $openAlertsPreview = $this->db->fetchAll(
                    'SELECT alert_code, department_code, severity, title, created_at
                     FROM hacos_executive_alerts
                     WHERE status = "open"
                     ORDER BY FIELD(severity, "critical", "high", "warning", "medium", "low"), created_at DESC
                     LIMIT 8'
                );
            } catch (Throwable) {
            }
        }

        $scopedRegistrations = $canCustomers ? $recentUsers : [];
        $scopedFundings = $canWallet ? $pendingFundings : [];
        $scopedOrders = $canFinance ? $recentOrders : [];
        $scopedProviders = $canServices ? $providers : [];

        Response::success([
            'generated_at' => gmdate('c'),
            'metrics' => $metrics,
            'stats' => $metrics,
            'vertical_breakdown' => $canFinance ? $extraVerticals : null,
            'analytics_series' => $analyticsSeries,
            'hacos_summary' => $hacosSummary,
            'open_alerts_preview' => $openAlertsPreview,
            'recent_registrations' => $scopedRegistrations,
            'recentRegistrations' => $scopedRegistrations,
            'pending_fundings' => $scopedFundings,
            'pendingFundings' => $scopedFundings,
            'recent_orders' => $scopedOrders,
            'providers' => $scopedProviders,
            'printing_summary' => $printingSummary,
            'printingSummary' => $printingSummary,
            'paystack_dva_summary' => $paystackDvaSummary,
            'paystackDvaSummary' => $paystackDvaSummary,
        ]);
    }

    public function customers(Request $request): void
    {
        Auth::requirePermission($request, 'customers');

        $search = trim((string)$request->query('search', ''));
        $status = trim((string)$request->query('status', ''));
        $tier = trim((string)$request->query('tier', ''));
        $kycStatus = trim((string)$request->query('kyc_status', ''));
        $roleFilter = strtolower(trim((string)$request->query('role', '')));
        $includeAll = (string)$request->query('include_all', '') === '1' || $roleFilter === 'all';
        $filter = trim((string)$request->query('filter', ''));
        $page = max(1, (int)$request->query('page', 1));
        $limit = min(200, max(1, (int)$request->query('limit', 50)));
        $offset = ($page - 1) * $limit;

        $params = [];
        if ($roleFilter === 'all' || $roleFilter === 'all_users' || $includeAll) {
            $where = 'WHERE 1=1 ';
        } elseif ($roleFilter !== '' && in_array($roleFilter, DashboardConfigService::ALL_ROLES, true)) {
            $where = 'WHERE u.role = :rfilter ';
            $params['rfilter'] = $roleFilter;
        } else {
            $where = 'WHERE u.role IN ("customer", "student", "agent", "instructor") ';
        }

        if (!empty($search)) {
            $where .= 'AND (u.full_name LIKE :s1 OR u.email LIKE :s2 OR u.phone_number LIKE :s3 OR COALESCE(u.referral_code, "") LIKE :s4 OR COALESCE(p.nin, "") LIKE :s5 OR COALESCE(p.bvn, "") LIKE :s6) ';
            $like = "%{$search}%";
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $params['s4'] = $like;
            $params['s5'] = $like;
            $params['s6'] = $like;
        }

        if (!empty($status) && $status !== 'all') {
            $where .= 'AND u.status = :st ';
            $params['st'] = $status;
        }

        if (!empty($tier) && $tier !== 'all' && is_numeric($tier)) {
            $where .= 'AND u.tier = :tr ';
            $params['tr'] = (int)$tier;
        }

        if (!empty($kycStatus) && $kycStatus !== 'all') {
            if ($kycStatus === 'approved' || $kycStatus === 'verified') {
                $where .= 'AND u.kyc_status IN ("verified", "approved") ';
            } else {
                $where .= 'AND u.kyc_status = :ks ';
                $params['ks'] = $kycStatus;
            }
        }

        if ($filter === 'new') {
            $where .= 'AND u.created_at >= DATE_SUB(NOW(), INTERVAL 72 HOUR) ';
        }

        $totalMatched = 0;
        try {
            $cntRow = $this->db->fetchOne(
                'SELECT COUNT(*) as total FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id ' . $where,
                $params
            );
            $totalMatched = (int)($cntRow['total'] ?? 0);
        } catch (Throwable) {
        }

        try {
            $sql = 'SELECT u.id, u.email, u.full_name, u.phone_number, u.role, u.assigned_dashboard, u.assigned_permissions, u.wallet_balance, 
                           u.kyc_status, u.tier, u.kyc_level, u.referral_code, u.status, u.avatar_url, u.email_verified,
                           u.must_change_password, u.password_reset_required_at, u.password_last_changed_at,
                           u.last_login_at, u.created_at, u.updated_at,
                           w.balance as live_balance,
                           p.nin, p.bvn, p.address, p.state, p.lga, p.date_of_birth,
                           (SELECT COUNT(*) FROM transactions tx WHERE tx.user_id = u.id) as tx_count,
                           (SELECT COUNT(*) FROM telecom_orders ord WHERE ord.user_id = u.id) as orders_count,
                           (SELECT COUNT(*) FROM verification_records vr WHERE vr.user_id = u.id) as verifications_count
                    FROM users u
                    LEFT JOIN wallets w ON w.user_id = u.id
                    LEFT JOIN user_profiles p ON p.user_id = u.id ' . $where . 'ORDER BY u.created_at DESC LIMIT ' . (int)$limit . ' OFFSET ' . (int)$offset;
            $rows = $this->db->fetchAll($sql, $params);
        } catch (Throwable) {
            $sql = 'SELECT u.id, u.email, u.full_name, u.phone_number, u.role, u.wallet_balance, 
                           u.kyc_status, u.tier, u.referral_code, u.status, u.avatar_url, u.email_verified,
                           u.created_at, u.updated_at,
                           w.balance as live_balance,
                           p.nin, p.bvn, p.address, p.state, p.lga
                    FROM users u
                    LEFT JOIN wallets w ON w.user_id = u.id
                    LEFT JOIN user_profiles p ON p.user_id = u.id ' . $where . 'ORDER BY u.created_at DESC LIMIT ' . (int)$limit . ' OFFSET ' . (int)$offset;
            $rows = $this->db->fetchAll($sql, $params);
        }

        $nowCutoff = time() - (72 * 3600);
        foreach ($rows as &$r) {
            $rRole = DashboardConfigService::normalizeRole((string)($r['role'] ?? 'customer'));
            $r['role'] = $rRole;
            $r['assigned_dashboard'] = DashboardConfigService::normalizeDashboardKey($r['assigned_dashboard'] ?? null, $rRole);
            $decodedPerms = is_string($r['assigned_permissions'] ?? null) ? json_decode($r['assigned_permissions'], true) : [];
            $r['permissions'] = ($rRole === 'superadmin')
                ? ['*']
                : (!empty($decodedPerms) && is_array($decodedPerms) ? $decodedPerms : DashboardConfigService::getDefaultPermissionsForRole($rRole));
            unset($r['assigned_permissions']);
            $r['wallet_balance'] = (float)($r['live_balance'] ?? $r['wallet_balance'] ?? 0);
            $r['tier'] = (int)($r['tier'] ?? 1);
            $r['kyc_level'] = (int)($r['kyc_level'] ?? $r['tier']);
            $r['tx_count'] = (int)($r['tx_count'] ?? 0);
            $r['orders_count'] = (int)($r['orders_count'] ?? 0);
            $r['verifications_count'] = (int)($r['verifications_count'] ?? 0);
            $r['must_change_password'] = !empty($r['must_change_password']);
            $r['password_reset_required_at'] = $r['password_reset_required_at'] ?? null;
            $r['password_last_changed_at'] = $r['password_last_changed_at'] ?? null;
            // Mask sensitive NIN / BVN in list payloads — use authorized click-to-reveal endpoint
            $rawNin = trim((string)($r['nin'] ?? ''));
            $rawBvn = trim((string)($r['bvn'] ?? ''));
            $r['has_nin'] = $rawNin !== '';
            $r['has_bvn'] = $rawBvn !== '';
            $r['nin'] = $rawNin !== '' ? Security::maskId($rawNin) : null;
            $r['bvn'] = $rawBvn !== '' ? Security::maskId($rawBvn) : null;
            $r['nin_masked'] = $r['nin'];
            $r['bvn_masked'] = $r['bvn'];
            $createdTs = !empty($r['created_at']) ? strtotime((string)$r['created_at']) : false;
            $r['is_new'] = $createdTs !== false && $createdTs >= $nowCutoff;
            unset($r['live_balance']);
        }

        $summary = $this->db->fetchOne(
            'SELECT
                SUM(CASE WHEN role IN ("customer", "student", "agent", "instructor") THEN 1 ELSE 0 END) as total,
                SUM(CASE WHEN role IN ("customer", "student", "agent", "instructor") AND status = "active" THEN 1 ELSE 0 END) as active,
                SUM(CASE WHEN role IN ("customer", "student", "agent", "instructor") AND status = "suspended" THEN 1 ELSE 0 END) as suspended,
                SUM(CASE WHEN role IN ("customer", "student", "agent", "instructor") AND kyc_status = "pending" THEN 1 ELSE 0 END) as pending_kyc,
                SUM(CASE WHEN role IN ("customer", "student", "agent", "instructor") AND kyc_status IN ("verified", "approved") THEN 1 ELSE 0 END) as verified_kyc,
                SUM(CASE WHEN role IN ("customer", "student", "agent", "instructor") AND created_at >= DATE_SUB(NOW(), INTERVAL 72 HOUR) THEN 1 ELSE 0 END) as new_registrations,
                COUNT(*) as all_accounts,
                SUM(CASE WHEN role = "student" THEN 1 ELSE 0 END) as students,
                SUM(CASE WHEN role = "agent" THEN 1 ELSE 0 END) as agents,
                SUM(CASE WHEN role = "instructor" THEN 1 ELSE 0 END) as instructors,
                SUM(CASE WHEN role IN ("support", "staff", "manager", "admin", "superadmin") THEN 1 ELSE 0 END) as console_accounts
             FROM users'
        );

        $totalOut = $totalMatched > 0 ? $totalMatched : count($rows);
        Response::success([
            'customers' => $rows,
            'count' => count($rows),
            'pagination' => [
                'page' => $page,
                'limit' => $limit,
                'total' => $totalOut,
                'total_pages' => max(1, (int)ceil($totalOut / max(1, $limit))),
                'has_more' => ($offset + count($rows)) < $totalOut,
            ],
            'summary' => [
                'total' => (int)($summary['total'] ?? count($rows)),
                'active' => (int)($summary['active'] ?? 0),
                'suspended' => (int)($summary['suspended'] ?? 0),
                'pending_kyc' => (int)($summary['pending_kyc'] ?? 0),
                'verified_kyc' => (int)($summary['verified_kyc'] ?? 0),
                'new_registrations' => (int)($summary['new_registrations'] ?? 0),
                'all_accounts' => (int)($summary['all_accounts'] ?? count($rows)),
                'students' => (int)($summary['students'] ?? 0),
                'agents' => (int)($summary['agents'] ?? 0),
                'instructors' => (int)($summary['instructors'] ?? 0),
                'console_accounts' => (int)($summary['console_accounts'] ?? 0),
            ],
        ]);
    }

    public function updateCustomerStatus(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'customers');
        $customerId = $params['id'] ?? '';
        $newStatus = strtolower(trim((string)$request->input('status', 'active')));
        $reason = trim((string)$request->input('reason', ''));

        if (!in_array($newStatus, ['active', 'suspended'], true)) {
            Response::error('Invalid customer status.', 422);
        }

        $existing = $this->db->fetchOne('SELECT id, email, full_name, role, tier FROM users WHERE id = :id', ['id' => $customerId]);
        if (!$existing) {
            Response::error('Customer account not found.', 404);
        }

        if (in_array(strtolower((string)$existing['role']), ['admin', 'superadmin'], true) && $admin['role'] !== 'superadmin') {
            Response::forbidden('Only a Super Admin can modify an administrator account.');
        }
        if ($customerId === $admin['id'] && $newStatus === 'suspended') {
            Response::forbidden('You cannot suspend your own active administrator account.');
        }
        if (strtolower((string)$existing['role']) === 'superadmin' && $newStatus === 'suspended') {
            $activeSupers = $this->db->fetchOne('SELECT COUNT(*) AS cnt FROM users WHERE role = "superadmin" AND status = "active" AND id != :id', ['id' => $customerId]);
            if ((int)($activeSupers['cnt'] ?? 0) < 1) {
                Response::forbidden('At least one active Super Admin account must remain on the platform.');
            }
        }

        $explicitTier = $request->input('tier');
        $newTier = ($explicitTier !== null && $explicitTier !== '') ? max(1, min(3, (int)$explicitTier)) : (int)($existing['tier'] ?? 1);

        $this->db->execute(
            'UPDATE users SET status = :st, tier = :tier, updated_at = NOW() WHERE id = :id',
            ['st' => $newStatus, 'tier' => $newTier, 'id' => $customerId]
        );

        if ($newStatus === 'suspended') {
            Auth::revokeAllUserSessions($customerId, 'account_suspended', true);
        }

        $this->db->execute(
            'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
             VALUES (:id, :uid, :email, "CUSTOMER_STATUS_UPDATED", :meta, :ip, NOW())',
            [
                'id' => Security::generateUuid(),
                'uid' => $admin['id'],
                'email' => $admin['email'],
                'meta' => json_encode(['customer_id' => $customerId, 'customer_email' => $existing['email'], 'status' => $newStatus, 'tier' => $newTier, 'reason' => $reason]),
                'ip' => $request->getIp(),
            ]
        );

        FootprintService::record(
            'admin',
            'CUSTOMER_STATUS_UPDATED',
            $admin,
            'customer_management',
            $customerId,
            null,
            'successful',
            null,
            null,
            ['customer_email' => $existing['email'], 'status' => $newStatus, 'reason' => $reason],
            $request->getIp()
        );

        $updated = $this->hydrateCustomerRow($customerId);
        Response::success(['customer' => $updated], "Customer account updated to {$newStatus}");
    }

    public function creditDebitUser(Request $request): void
    {
        $this->executeAdminWalletAdjustment($request, null);
    }

    private function executeAdminWalletAdjustment(Request $request, ?string $routeCustomerId = null): void
    {
        $admin = Auth::requirePermission($request, 'wallet');
        $customerId = trim((string)(
            $routeCustomerId
            ?? $request->input('customerId')
            ?? $request->input('customer_id')
            ?? $request->input('user_id')
            ?? $request->input('userId')
            ?? $request->input('id', '')
        ));
        $rawType = $request->input('type');
        $type = $rawType !== null ? strtolower(trim((string)$rawType)) : '';
        $rawAmount = $request->input('amount', 0);
        $amount = is_numeric($rawAmount) ? round((float)$rawAmount, 2) : 0.0;
        $currencyRaw = $request->input('currency');
        $currency = $currencyRaw !== null ? strtoupper(trim((string)$currencyRaw)) : 'NGN';
        $reason = trim((string)$request->input('reason', ''));
        $idempRaw = trim((string)($request->header('x-idempotency-key') ?? $request->input('idempotency_key') ?? $request->input('idempotencyKey') ?? ''));

        if ($customerId === '') {
            $this->recordAdminAudit($admin, 'ADMIN_WALLET_ADJUSTMENT_FAILED', [
                'reason_code' => 'missing_customer_id',
                'type' => $type,
                'amount' => $amount,
            ], $request, 'wallet', null, 'rejected');
            Response::error('Valid customer ID (customerId or user_id) is required.', 422);
            return;
        }
        if (!in_array($type, ['credit', 'debit'], true)) {
            $this->recordAdminAudit($admin, 'ADMIN_WALLET_ADJUSTMENT_FAILED', [
                'reason_code' => 'invalid_type',
                'provided_type' => $type,
                'amount' => $amount,
            ], $request, 'wallet', $customerId, 'rejected');
            Response::error('Explicit adjustment type (credit or debit) is required.', 422);
            return;
        }
        if ($amount <= 0) {
            $this->recordAdminAudit($admin, 'ADMIN_WALLET_ADJUSTMENT_FAILED', [
                'reason_code' => 'invalid_amount',
                'type' => $type,
                'amount' => $amount,
            ], $request, 'wallet', $customerId, 'rejected');
            Response::error('Positive adjustment amount (> 0) is required.', 422);
            return;
        }
        if ($currency !== '' && $currency !== 'NGN') {
            $this->recordAdminAudit($admin, 'ADMIN_WALLET_ADJUSTMENT_FAILED', [
                'reason_code' => 'unsupported_currency',
                'currency' => $currency,
                'type' => $type,
                'amount' => $amount,
            ], $request, 'wallet', $customerId, 'rejected');
            Response::error('Only NGN currency is supported for wallet adjustments.', 422);
            return;
        }
        if (mb_strlen($reason) < 3) {
            $this->recordAdminAudit($admin, 'ADMIN_WALLET_ADJUSTMENT_FAILED', [
                'reason_code' => 'missing_reason',
                'type' => $type,
                'amount' => $amount,
            ], $request, 'wallet', $customerId, 'rejected');
            Response::error('A clear adjustment reason (at least 3 characters) is required.', 422);
            return;
        }

        $targetUser = $this->db->fetchOne(
            'SELECT u.id, u.email, u.role, COALESCE(w.balance, u.wallet_balance, 0) AS current_balance
             FROM users u
             LEFT JOIN wallets w ON w.user_id = u.id
             WHERE u.id = :id LIMIT 1',
            ['id' => $customerId]
        );
        if (!$targetUser) {
            $this->recordAdminAudit($admin, 'ADMIN_WALLET_ADJUSTMENT_FAILED', [
                'reason_code' => 'customer_not_found',
                'type' => $type,
                'amount' => $amount,
            ], $request, 'wallet', $customerId, 'rejected');
            Response::error('Customer not found.', 404);
            return;
        }
        if (in_array(strtolower((string)$targetUser['role']), ['admin', 'superadmin'], true) && $admin['role'] !== 'superadmin') {
            $this->recordAdminAudit($admin, 'ADMIN_WALLET_ADJUSTMENT_FAILED', [
                'reason_code' => 'privileged_target_forbidden',
                'target_role' => $targetUser['role'],
                'type' => $type,
                'amount' => $amount,
            ], $request, 'wallet', $customerId, 'rejected');
            Response::forbidden('Only a Super Admin can adjust privileged administrator wallets.');
        }

        $balanceBefore = round((float)($targetUser['current_balance'] ?? 0), 2);
        $txIdempKey = $idempRaw !== ''
            ? 'adminadj:' . hash('sha256', (string)$admin['id'] . '|' . $customerId . '|' . $type . '|' . $idempRaw)
            : null;
        $reference = $idempRaw !== ''
            ? 'ADMIN_ADJ_' . strtoupper(substr(hash('sha256', $customerId . '|' . $type . '|' . $idempRaw), 0, 12))
            : 'ADMIN_ADJ_' . strtoupper(bin2hex(random_bytes(6)));

        try {
            if ($type === 'credit') {
                $res = $this->walletService->credit(
                    $customerId,
                    $amount,
                    'manual_adjustment',
                    $reference,
                    "Admin adjustment: {$reason}",
                    'internal',
                    ['admin_id' => $admin['id'], 'admin_email' => $admin['email'], 'reason' => $reason],
                    $txIdempKey
                );
            } else {
                $res = $this->walletService->debit(
                    $customerId,
                    $amount,
                    'manual_adjustment',
                    $reference,
                    "Admin adjustment: {$reason}",
                    'internal',
                    ['admin_id' => $admin['id'], 'admin_email' => $admin['email'], 'reason' => $reason],
                    $txIdempKey
                );
            }
        } catch (Throwable $e) {
            $code = (int)$e->getCode() === 409 ? 409 : 422;
            $this->recordAdminAudit($admin, 'ADMIN_WALLET_ADJUSTMENT_FAILED', [
                'target_user_id' => $customerId,
                'target_email' => $targetUser['email'] ?? null,
                'type' => $type,
                'amount' => $amount,
                'currency' => 'NGN',
                'reason' => $reason,
                'previous_value' => ['wallet_balance' => $balanceBefore],
                'error' => $e->getMessage(),
            ], $request, 'wallet', $customerId, 'failed', $reference);
            Response::error($e->getMessage(), $code);
            return;
        }

        $balanceAfter = round((float)($res['balance_after'] ?? $balanceBefore), 2);
        $finalRef = (string)($res['reference'] ?? $reference);
        $auditAction = $type === 'credit' ? 'ADMIN_WALLET_CREDITED' : 'ADMIN_WALLET_DEBITED';
        $this->recordAdminAudit($admin, $auditAction, [
            'target_user_id' => $customerId,
            'target_email' => $targetUser['email'] ?? null,
            'type' => $type,
            'amount' => $amount,
            'currency' => 'NGN',
            'reason' => $reason,
            'reference' => $finalRef,
            'duplicate' => !empty($res['duplicate']),
            'previous_value' => ['wallet_balance' => $balanceBefore],
            'new_value' => ['wallet_balance' => $balanceAfter],
        ], $request, 'wallet', $customerId, 'success', $finalRef);

        if (empty($res['duplicate'])) {
            try {
                $fmtAmt = '₦' . number_format($amount, 2);
                $fmtBal = '₦' . number_format($balanceAfter, 2);
                $isCredit = ($type === 'credit');
                CustomerNotificationDispatcher::dispatch($this->db, [
                    'user_id' => $customerId,
                    'event' => $isCredit ? 'wallet_credited' : 'wallet_debited',
                    'event_key' => "wallet_adj:{$type}:{$finalRef}",
                    'domain' => 'wallet',
                    'record_id' => $finalRef,
                    'reference' => $finalRef,
                    'title' => $isCredit ? 'Wallet Credited' : 'Wallet Debited',
                    'message' => $isCredit
                        ? "Your wallet has been credited with {$fmtAmt}. New balance: {$fmtBal}. Reference: {$finalRef}."
                        : "Your wallet has been debited {$fmtAmt}. New balance: {$fmtBal}. Reference: {$finalRef}.",
                    'notif_type' => $isCredit ? 'success' : 'warning',
                    'category' => 'wallet',
                    'action_link' => '#wallet',
                    'action_label' => 'View Wallet',
                    'service_name' => $isCredit ? 'Wallet Credit' : 'Wallet Adjustment',
                    'status_label' => 'Completed',
                    'email_subject' => ($isCredit ? "Wallet Credited: {$fmtAmt}" : "Wallet Debited: {$fmtAmt}") . ' — HAMBAK TECH',
                    'email_meta_rows' => [
                        'Transaction Type' => $isCredit ? 'Wallet Credit' : 'Wallet Debit',
                        'Amount' => $fmtAmt,
                        'New Balance' => $fmtBal,
                        'Reference' => $finalRef,
                        'Note' => $reason !== '' ? $reason : 'Account wallet adjustment',
                        'Status' => 'Completed',
                    ],
                    'send_in_app' => true,
                    'send_message' => true,
                    'send_email' => true,
                    'audit_action' => $isCredit ? 'WALLET_ADJUST_CREDIT_EMAIL' : 'WALLET_ADJUST_DEBIT_EMAIL',
                ]);
            } catch (Throwable) {
            }
        }

        Response::success(array_merge($res, [
            'newBalance' => $balanceAfter,
            'balance_after' => $balanceAfter,
            'transaction' => $res,
            'reference' => $finalRef,
            'duplicate' => !empty($res['duplicate']),
        ]), "Customer wallet successfully {$type}ed with ₦" . number_format($amount, 2));
    }

    public function manualFundingRequests(Request $request): void
    {
        Auth::requirePermission($request, 'wallet');

        $statusFilter = strtolower(trim((string)$request->query('status', 'pending')));
        if (!in_array($statusFilter, ['pending', 'approved', 'rejected', 'all'], true)) {
            $statusFilter = 'pending';
        }

        $whereClause = $statusFilter === 'all' ? '' : 'WHERE m.status = :st ';
        $idParams = $statusFilter === 'all' ? [] : ['st' => $statusFilter];

        $idRows = $this->db->fetchAll(
            "SELECT id FROM manual_funding_requests m {$whereClause}ORDER BY FIELD(m.status, \"pending\", \"approved\", \"rejected\"), m.created_at DESC LIMIT 100",
            $idParams
        );
        $rows = [];
        if (!empty($idRows)) {
            $ids = array_values(array_filter(array_column($idRows, 'id')));
            if (!empty($ids)) {
                $placeholders = [];
                $inParams = [];
                foreach ($ids as $idx => $idVal) {
                    $ph = ':mf_' . $idx;
                    $placeholders[] = $ph;
                    $inParams['mf_' . $idx] = $idVal;
                }
                $rows = $this->db->fetchAll(
                    'SELECT m.*, u.full_name, u.email, u.phone_number,
                            COALESCE(w.balance, u.wallet_balance, 0) as current_balance,
                            m.payment_reference as reference,
                            "credit" as type,
                            "manual_transfer" as gateway
                     FROM manual_funding_requests m
                     LEFT JOIN users u ON u.id = m.user_id
                     LEFT JOIN wallets w ON w.user_id = m.user_id
                     WHERE m.id IN (' . implode(', ', $placeholders) . ')',
                    $inParams
                );
                $orderMap = array_flip($ids);
                usort($rows, static fn($a, $b) => ($orderMap[$a['id']] ?? PHP_INT_MAX) <=> ($orderMap[$b['id']] ?? PHP_INT_MAX));
            }
        }

        foreach ($rows as &$r) {
            $r['amount'] = (float)$r['amount'];
            $curBal = (float)($r['current_balance'] ?? 0);
            $r['description'] = $r['remarks'] ?: ("Manual bank transfer deposit to {$r['bank_name']}");
            $r['customer'] = [
                'id' => $r['user_id'] ?? '',
                'full_name' => $r['full_name'] ?: ($r['depositor_name'] ?: 'Customer'),
                'email' => $r['email'] ?: '',
                'phone_number' => $r['phone_number'] ?: '',
                'current_balance' => $curBal,
            ];
            $r['metadata'] = [
                'sender_name' => $r['depositor_name'] ?: ($r['full_name'] ?: 'Customer'),
                'bank_name' => $r['bank_name'] ?: 'Moniepoint MFB',
                'account_number' => preg_replace('/\s+/', '', (string)($r['account_number'] ?? '5210741634')) ?: '5210741634',
                'payment_date' => $r['payment_date'] ?: '',
                'payment_method' => $r['payment_method'] ?: 'Bank Transfer',
                'customer_remarks' => $r['remarks'] ?: '',
                'payment_proof_url' => $r['teller_proof_url'] ?: '',
                'proof_filename' => $r['proof_filename'] ?: '',
            ];
        }
        unset($r);

        Response::success([
            'requests' => $rows,
            'pending' => $rows,
            'count' => count($rows),
            'status' => $statusFilter,
        ]);
    }

    public function approveFunding(Request $request, array $params, ?string $forcedAction = null): void
    {
        $admin = Auth::requirePermission($request, 'wallet');
        $requestId = $params['id'] ?? '';
        $action = strtolower((string)($forcedAction ?? $request->input('action', 'approve'))); // approve or reject
        $reason = trim((string)$request->input('reason', 'Receipt verification could not be validated with receiving bank records'));

        $reference = 'MAN_CRED_' . strtoupper(str_replace('-', '', (string)$requestId));

        $outcome = $this->db->withTransaction(function (Database $db) use ($requestId, $action, $reason, $admin, $reference) {
            $req = $db->fetchOne('SELECT * FROM manual_funding_requests WHERE id = :id FOR UPDATE', ['id' => $requestId]);
            if (!$req) {
                return ['error' => 'Funding request not found.', 'code' => 404];
            }
            if ($req['status'] !== 'pending') {
                return ['error' => "Request already {$req['status']}. Duplicate decision prevented.", 'code' => 400];
            }

            $amount = (float)$req['amount'];
            $custRef = $req['payment_reference'] ?: ('REQ_' . substr((string)$req['id'], 0, 8));

            if ($action === 'approve') {
                $existingLedger = $db->fetchOne('SELECT id FROM transactions WHERE reference = :ref LIMIT 1', ['ref' => $reference]);
                if ($existingLedger) {
                    return ['error' => 'Duplicate credit prevented for this manual funding request.', 'code' => 409];
                }

                $txResult = $this->walletService->credit(
                    $req['user_id'],
                    $amount,
                    'funding',
                    $reference,
                    "Approved manual transfer deposit ({$req['bank_name']}) - Ref: {$custRef}",
                    'manual_transfer',
                    [
                        'funding_request_id' => $requestId,
                        'approved_by' => $admin['email'],
                        'customer_reference' => $custRef,
                    ]
                );

                $db->execute(
                    'UPDATE manual_funding_requests 
                     SET status = "approved", reviewed_by = :admin, reviewed_at = NOW(), admin_notes = :notes 
                     WHERE id = :id',
                    ['admin' => $admin['id'], 'notes' => 'Approved by ' . $admin['email'], 'id' => $requestId]
                );

                $db->execute(
                    'INSERT INTO notifications (id, user_id, title, message, type, is_read, created_at)
                     VALUES (:id, :uid, "Funding Approved", :msg, "success", 0, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $req['user_id'],
                        'msg' => "Your manual transfer deposit of ₦" . number_format($amount, 2) . " (Ref: {$custRef}) has been verified and credited to your wallet balance.",
                    ]
                );

                $updatedReq = $db->fetchOne('SELECT * FROM manual_funding_requests WHERE id = :id', ['id' => $requestId]);
                return [
                    'ok' => true,
                    'action' => 'approve',
                    'req' => $req,
                    'updatedReq' => $updatedReq,
                    'txResult' => $txResult,
                    'amount' => $amount,
                    'custRef' => $custRef,
                ];
            }

            $db->execute(
                'UPDATE manual_funding_requests 
                 SET status = "rejected", reviewed_by = :admin, reviewed_at = NOW(), admin_notes = :reason 
                 WHERE id = :id',
                ['admin' => $admin['id'], 'reason' => $reason, 'id' => $requestId]
            );

            $db->execute(
                'INSERT INTO notifications (id, user_id, title, message, type, is_read, created_at)
                 VALUES (:id, :uid, "Funding Request Rejected", :msg, "alert", 0, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'uid' => $req['user_id'],
                    'msg' => "Your manual deposit request for ₦" . number_format($amount, 2) . " (Ref: {$custRef}) was rejected. Reason: {$reason}",
                ]
            );

            $updatedReq = $db->fetchOne('SELECT * FROM manual_funding_requests WHERE id = :id', ['id' => $requestId]);
            return [
                'ok' => true,
                'action' => 'reject',
                'req' => $req,
                'updatedReq' => $updatedReq,
                'amount' => $amount,
                'custRef' => $custRef,
            ];
        });

        if (!empty($outcome['error'])) {
            $this->recordAdminAudit($admin, 'ADMIN_MANUAL_FUNDING_REVIEW_FAILED', [
                'request_id' => $requestId,
                'action' => $action,
                'error' => $outcome['error'],
            ], $request, 'manual_funding_request', (string)$requestId, 'rejected', $reference);
            Response::error($outcome['error'], (int)($outcome['code'] ?? 400));
            return;
        }

        $req = $outcome['req'];
        $amount = (float)$outcome['amount'];
        $custRef = (string)$outcome['custRef'];

        $this->recordAdminAudit(
            $admin,
            $outcome['action'] === 'approve' ? 'ADMIN_MANUAL_FUNDING_APPROVED' : 'ADMIN_MANUAL_FUNDING_REJECTED',
            [
                'request_id' => $requestId,
                'target_user_id' => $req['user_id'] ?? null,
                'amount' => $amount,
                'customer_reference' => $custRef,
                'ledger_reference' => $outcome['action'] === 'approve' ? $reference : null,
                'reason' => $outcome['action'] === 'reject' ? $reason : null,
                'previous_value' => ['status' => $req['status'] ?? 'pending'],
                'new_value' => [
                    'status' => $outcome['action'] === 'approve' ? 'approved' : 'rejected',
                    'balance_after' => $outcome['action'] === 'approve' ? (float)($outcome['txResult']['balance_after'] ?? 0) : null,
                ],
            ],
            $request,
            'manual_funding_request',
            (string)$requestId,
            'success',
            $outcome['action'] === 'approve' ? $reference : $custRef
        );

        // Notify customer via HAMBAKTECH Notifications (notification@hambaktech.com.ng)
        try {
            $cust = $this->db->fetchOne('SELECT email, full_name FROM users WHERE id = :uid', ['uid' => $req['user_id']]);
            if ($cust && !empty($cust['email'])) {
                $mailer = new MailService();
                $safeName = htmlspecialchars((string)($cust['full_name'] ?: 'Valued Customer'), ENT_QUOTES, 'UTF-8');
                $amtFmt = '₦' . number_format($amount, 2);
                if ($outcome['action'] === 'approve') {
                    $balFmt = '₦' . number_format((float)($outcome['txResult']['balance_after'] ?? 0), 2);
                    $html = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                        . "<h2 style='margin:0 0 12px;color:#059669;'>Manual Funding Approved: {$amtFmt}</h2>"
                        . "<p style='color:#334155;'>Hello <strong>{$safeName}</strong>,</p>"
                        . "<p style='color:#334155;'>Your bank transfer deposit of <strong>{$amtFmt}</strong> (Ref: <code>{$custRef}</code>) has been verified and credited to your wallet.</p>"
                        . "<p style='color:#334155;'><strong>New Wallet Balance:</strong> {$balFmt}</p>"
                        . "<p style='color:#64748b;font-size:12px;margin-top:20px;'>Need assistance? Reply to this email to reach HAMBAKTECH Support.</p></div>";
                    $mailer->send((string)$cust['email'], (string)($cust['full_name'] ?: 'Customer'), "Wallet Funding Approved ({$amtFmt}) — HAMBAKTECH", $html, null, MailService::NOTIFICATION_OPTIONS + ['audit_action' => 'MANUAL_FUNDING_APPROVED_EMAIL']);
                } else {
                    $safeReason = htmlspecialchars($reason, ENT_QUOTES, 'UTF-8');
                    $html = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                        . "<h2 style='margin:0 0 12px;color:#dc2626;'>Manual Funding Request Declined</h2>"
                        . "<p style='color:#334155;'>Hello <strong>{$safeName}</strong>,</p>"
                        . "<p style='color:#334155;'>Your manual transfer submission for <strong>{$amtFmt}</strong> (Ref: <code>{$custRef}</code>) could not be approved.</p>"
                        . "<p style='color:#334155;'><strong>Reason:</strong> {$safeReason}</p>"
                        . "<p style='color:#64748b;font-size:12px;margin-top:20px;'>If you have proof of debit, reply to this email or open a Support ticket.</p></div>";
                    $mailer->send((string)$cust['email'], (string)($cust['full_name'] ?: 'Customer'), "Manual Funding Update ({$amtFmt}) — HAMBAKTECH", $html, null, MailService::NOTIFICATION_OPTIONS + ['audit_action' => 'MANUAL_FUNDING_REJECTED_EMAIL']);
                }
            }
        } catch (Throwable) {
        }

        if ($outcome['action'] === 'approve') {
            try {
                (new \HambakTech\Services\AccountingService($this->db))->syncWebsiteTransactions();
            } catch (Throwable) {
            }

            $txResult = $outcome['txResult'];
            $txObj = [
                'id' => $txResult['transaction_id'] ?? $reference,
                'reference' => $reference,
                'amount' => $amount,
                'type' => 'credit',
                'status' => 'successful',
                'balance_after' => (float)$txResult['balance_after'],
            ];

            Response::success([
                'request_id' => $requestId,
                'request' => $outcome['updatedReq'],
                'status' => 'approved',
                'amount' => $amount,
                'balance_after' => (float)$txResult['balance_after'],
                'userBalance' => (float)$txResult['balance_after'],
                'transaction' => $txObj,
            ], "Manual funding request approved and ₦{$amount} credited to customer.");
        } else {
            Response::success([
                'request_id' => $requestId,
                'request' => $outcome['updatedReq'],
                'status' => 'rejected',
                'reason' => $reason,
                'transaction' => [
                    'id' => $requestId,
                    'reference' => $custRef,
                    'amount' => $amount,
                    'type' => 'credit',
                    'status' => 'rejected',
                ],
            ], 'Manual funding request marked as rejected.');
        }
    }

    public function rejectFunding(Request $request, array $params): void
    {
        $request->setBody(array_merge($request->getBody(), ['action' => 'reject']));
        $this->approveFunding($request, $params);
    }

    /**
     * Financial Ledger Reversals
     */
    public function reverseTransaction(Request $request): void
    {
        $admin = Auth::requireSuperAdmin($request);
        $txId = trim((string)$request->input('transaction_id', ''));
        $reason = trim((string)$request->input('reason', ''));

        if ($txId === '') {
            Response::error('Transaction ID required.', 422);
        }
        if ($reason === '' || mb_strlen($reason) < 4) {
            Response::error('A reversal reason (at least 4 characters) is required.', 422);
        }

        try {
            $txRow = $this->db->fetchOne('SELECT id, type, reference, category FROM transactions WHERE id = :id LIMIT 1', ['id' => $txId]);
            $res = $this->walletService->reverseTransaction($txId, $admin['id'], $reason);
            if ($txRow && ($txRow['type'] ?? '') === 'debit' && !empty($txRow['reference'])) {
                try {
                    (new ReferralEngineService($this->db))->reverseRewardsForSource(
                        (string)$txRow['reference'],
                        'Admin transaction reversal: ' . $reason,
                        (string)$admin['id']
                    );
                } catch (Throwable) {
                }
            }
            $this->recordAdminAudit($admin, 'ADMIN_TRANSACTION_REVERSED', [
                'transaction_id' => $txId,
                'original_reference' => $txRow['reference'] ?? null,
                'original_type' => $txRow['type'] ?? null,
                'reason' => $reason,
                'previous_value' => ['status' => 'completed', 'transaction_id' => $txId],
                'new_value' => ['status' => 'reversed', 'reversal_reference' => $res['reference'] ?? ($res['reversal_reference'] ?? null)],
            ], $request, 'transaction', $txId, 'success', $res['reference'] ?? ($txRow['reference'] ?? null));
            Response::success($res, 'Transaction reversed and ledger updated successfully.');
        } catch (Throwable $e) {
            $msg = $e->getMessage();
            $code = str_contains($msg, 'not found') ? 404 : (str_contains($msg, 'already been') ? 409 : 422);
            $this->recordAdminAudit($admin, 'ADMIN_TRANSACTION_REVERSAL_FAILED', [
                'transaction_id' => $txId,
                'reason' => $reason,
                'error' => $msg,
            ], $request, 'transaction', $txId, 'failed');
            Response::error($msg, $code);
        }
    }

    /**
     * Financial Reports & Treasury Aggregates
     */
    public function financialReports(Request $request): void
    {
        $actor = Auth::requireRole($request, Auth::CONSOLE_ROLES);
        $isSuper = ($actor['role'] === 'superadmin') || in_array('*', $actor['permissions'] ?? [], true);
        if (!$isSuper && !Auth::hasPermission($actor, 'reports') && !Auth::hasPermission($actor, 'wallet')) {
            Response::error('Forbidden: reports or wallet permission required.', 403);
            return;
        }

        $fundingStats = $this->db->fetchOne(
            'SELECT 
                COALESCE(SUM(CASE WHEN type = "credit" AND category = "funding" AND status = "successful" THEN amount ELSE 0 END), 0) as total_funding,
                COALESCE(SUM(CASE
                    WHEN type = "credit" AND category = "funding" AND gateway = "paystack" AND status = "successful"
                     AND NOT EXISTS (SELECT 1 FROM paystack_dva_settlements s WHERE s.paystack_reference = transactions.reference)
                     AND (metadata IS NULL OR (metadata NOT LIKE \'%"funding_method":"paystack_dva"%\' AND metadata NOT LIKE \'%"channel":"dedicated_nuban"%\'))
                    THEN amount ELSE 0 END), 0) as paystack_checkout_funding,
                COUNT(CASE
                    WHEN type = "credit" AND category = "funding" AND gateway = "paystack" AND status = "successful"
                     AND NOT EXISTS (SELECT 1 FROM paystack_dva_settlements s WHERE s.paystack_reference = transactions.reference)
                     AND (metadata IS NULL OR (metadata NOT LIKE \'%"funding_method":"paystack_dva"%\' AND metadata NOT LIKE \'%"channel":"dedicated_nuban"%\'))
                    THEN 1 END) as paystack_checkout_count,
                COALESCE(SUM(CASE WHEN type = "credit" AND category = "funding" AND gateway = "flutterwave" AND status = "successful" THEN amount ELSE 0 END), 0) as flutterwave_funding,
                COALESCE(SUM(CASE WHEN type = "credit" AND category = "funding" AND gateway = "manual_transfer" AND status = "successful" THEN amount ELSE 0 END), 0) as manual_funding,
                COALESCE(SUM(CASE WHEN type = "credit" AND category = "funding" AND gateway NOT IN ("paystack", "flutterwave", "manual_transfer") AND status = "successful" THEN amount ELSE 0 END), 0) as other_gateway_funding,
                COALESCE(SUM(CASE WHEN type = "credit" AND status = "successful" AND (reference LIKE "REFUND\_%" OR reference LIKE "MREF\_%" OR reference LIKE "PRT\_REF\_%" OR category IN ("refund", "modification_refund", "enrolment_refund", "additional_service_refund", "printing_refund")) THEN amount ELSE 0 END), 0) as total_refunds,
                COUNT(CASE WHEN type = "credit" AND status = "successful" AND (reference LIKE "REFUND\_%" OR reference LIKE "MREF\_%" OR reference LIKE "PRT\_REF\_%" OR category IN ("refund", "modification_refund", "enrolment_refund", "additional_service_refund", "printing_refund")) THEN 1 END) as count_refunds,
                COALESCE(SUM(CASE WHEN status = "successful" AND (category = "reversal" OR reference LIKE "REV\_%") THEN amount ELSE 0 END), 0) as total_reversals,
                COUNT(CASE WHEN status = "successful" AND (category = "reversal" OR reference LIKE "REV\_%") THEN 1 END) as count_reversals,
                COALESCE(SUM(CASE WHEN type = "credit" AND category = "manual_adjustment" AND reference NOT LIKE "REFUND\_%" AND reference NOT LIKE "MREF\_%" AND reference NOT LIKE "PRT\_REF\_%" AND status = "successful" THEN amount ELSE 0 END), 0) as manual_adjustments,
                COALESCE(SUM(CASE WHEN type = "debit" AND category = "manual_adjustment" AND status = "successful" THEN amount ELSE 0 END), 0) as manual_adjustment_debits,
                COUNT(CASE WHEN type = "credit" AND category = "funding" AND status = "successful" THEN 1 END) as count_funding
             FROM transactions'
        );

        $gatewayFeeAgg = ['checkout_fees' => 0.0, 'other_fees' => 0.0];
        try {
            $prRow = $this->db->fetchOne(
                'SELECT
                    COALESCE(SUM(CASE
                        WHEN LOWER(COALESCE(gateway, "")) = "paystack" AND status = "successful"
                         AND NOT EXISTS (SELECT 1 FROM paystack_dva_settlements s WHERE s.paystack_reference = payment_records.reference)
                         AND (raw_response IS NULL OR (raw_response NOT LIKE \'%"funding_method":"paystack_dva"%\' AND raw_response NOT LIKE \'%"channel":"dedicated_nuban"%\'))
                        THEN COALESCE(fee, 0) ELSE 0 END), 0) as checkout_fees,
                    COALESCE(SUM(CASE
                        WHEN LOWER(COALESCE(gateway, "")) != "paystack" AND status = "successful"
                        THEN COALESCE(fee, 0) ELSE 0 END), 0) as other_fees
                 FROM payment_records'
            );
            if ($prRow) {
                $gatewayFeeAgg = [
                    'checkout_fees' => round((float)($prRow['checkout_fees'] ?? 0), 2),
                    'other_fees' => round((float)($prRow['other_fees'] ?? 0), 2),
                ];
            }
        } catch (Throwable) {
        }

        $telecomAgg = $this->db->fetchOne(
            'SELECT 
                COALESCE(SUM(amount), 0) as telecom_sales,
                COALESCE(SUM(cost_price), 0) as telecom_cost,
                COALESCE(SUM(profit), 0) as telecom_profit
             FROM telecom_orders WHERE status = "successful"'
        );

        $vrfAgg = $this->db->fetchOne(
            'SELECT 
                COALESCE(SUM(cost), 0) as vrf_sales,
                COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_instant") = "internal_manual" OR COALESCE(provider, "") = "hambak_manual" THEN 0 ELSE COALESCE(provider_cost, 0) END), 0) as vrf_ext_cost,
                COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_instant") = "internal_manual" OR COALESCE(provider, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE 0 END), 0) as vrf_int_cost,
                COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_instant") = "internal_manual" OR COALESCE(provider, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END), 0) as vrf_cost
             FROM verification_records WHERE status = "completed"'
        );
        $modAgg = ['sales' => 0.0, 'cost' => 0.0, 'ext' => 0.0, 'int' => 0.0];
        try {
            $r = $this->db->fetchOne(
                'SELECT COALESCE(SUM(customer_price), 0) as s,
                        COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN 0 ELSE COALESCE(provider_cost, 0) END), 0) as ec,
                        COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE 0 END), 0) as ic,
                        COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END), 0) as c
                 FROM modification_requests WHERE status = "completed"'
            );
            if ($r) {
                $modAgg = ['sales' => (float)$r['s'], 'cost' => (float)$r['c'], 'ext' => (float)$r['ec'], 'int' => (float)$r['ic']];
            }
        } catch (Throwable) {
        }
        $enrAgg = ['sales' => 0.0, 'cost' => 0.0, 'ext' => 0.0, 'int' => 0.0];
        try {
            $r = $this->db->fetchOne(
                'SELECT COALESCE(SUM(customer_price), 0) as s,
                        COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN 0 ELSE COALESCE(provider_cost, 0) END), 0) as ec,
                        COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE 0 END), 0) as ic,
                        COALESCE(SUM(CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END), 0) as c
                 FROM enrolment_orders WHERE status = "completed"'
            );
            if ($r) {
                $enrAgg = ['sales' => (float)$r['s'], 'cost' => (float)$r['c'], 'ext' => (float)$r['ec'], 'int' => (float)$r['ic']];
            }
        } catch (Throwable) {
        }

        // Printing Orders & Payments (realized active revenue & production cost without double-counting wallet deposits)
        $printingAgg = ['sales' => 0.0, 'cost' => 0.0, 'orders_count' => 0, 'completed_count' => 0];
        $printingChannels = [];
        try {
            $pRow = $this->db->fetchOne(
                'SELECT
                    COUNT(*) as orders_count,
                    SUM(CASE WHEN status = "Completed" THEN 1 ELSE 0 END) as completed_count,
                    COALESCE(SUM(CASE WHEN status = "Completed" THEN GREATEST(amount_paid, total_amount) ELSE amount_paid END), 0) as realized_sales,
                    COALESCE(SUM(internal_production_cost), 0) as total_cost
                 FROM printing_orders
                 WHERE status NOT IN ("Rejected", "Cancelled", "Refunded")'
            );
            if ($pRow) {
                $printingAgg = [
                    'sales' => round((float)($pRow['realized_sales'] ?? 0), 2),
                    'cost' => round((float)($pRow['total_cost'] ?? 0), 2),
                    'orders_count' => (int)($pRow['orders_count'] ?? 0),
                    'completed_count' => (int)($pRow['completed_count'] ?? 0),
                ];
            }
            $printingChannels = $this->db->fetchAll(
                'SELECT LOWER(COALESCE(NULLIF(payment_gateway, ""), NULLIF(payment_method, ""), "cash")) as channel,
                        COUNT(*) as payment_count,
                        COALESCE(SUM(amount), 0) as collected_amount
                 FROM printing_payments
                 WHERE LOWER(status) IN ("confirmed", "paid", "successful")
                 GROUP BY LOWER(COALESCE(NULLIF(payment_gateway, ""), NULLIF(payment_method, ""), "cash"))'
            );
        } catch (Throwable) {
        }

        // Strictly exclude internal admin/console wallets from Customer Wallet Float Liability
        $floatStats = $this->db->fetchOne(
            'SELECT 
                COALESCE(SUM(w.balance), 0) as total_customer_float,
                COUNT(*) as total_customers
             FROM wallets w
             INNER JOIN users u ON u.id = w.user_id
             WHERE w.status = "active" AND u.role IN ("customer", "student", "agent")'
        );

        $recon = ['wallets_total' => 0.0, 'users_total' => 0.0, 'drift' => 0.0, 'is_balanced' => true];
        try {
            $rRow = $this->db->fetchOne(
                'SELECT
                    (SELECT COALESCE(SUM(balance), 0) FROM wallets) as wallets_total,
                    (SELECT COALESCE(SUM(wallet_balance), 0) FROM users) as users_total'
            );
            if ($rRow) {
                $wt = (float)$rRow['wallets_total'];
                $ut = (float)$rRow['users_total'];
                $drift = round($wt - $ut, 2);
                $recon = [
                    'wallets_total' => $wt,
                    'users_total' => $ut,
                    'drift' => $drift,
                    'is_balanced' => abs($drift) < 0.01,
                ];
            }
        } catch (Throwable) {
        }

        $telecomSales = (float)($telecomAgg['telecom_sales'] ?? 0);
        $telecomCost = (float)($telecomAgg['telecom_cost'] ?? 0);
        $telecomProfit = (float)($telecomAgg['telecom_profit'] ?? 0);

        $identitySales = (float)($vrfAgg['vrf_sales'] ?? 0) + $modAgg['sales'] + $enrAgg['sales'];
        $identityExternalCost = (float)($vrfAgg['vrf_ext_cost'] ?? 0) + $modAgg['ext'] + $enrAgg['ext'];
        $identityInternalCost = (float)($vrfAgg['vrf_int_cost'] ?? 0) + $modAgg['int'] + $enrAgg['int'];
        $identityCost = (float)($vrfAgg['vrf_cost'] ?? 0) + $modAgg['cost'] + $enrAgg['cost'];

        $printingSales = (float)$printingAgg['sales'];
        $printingCost = (float)$printingAgg['cost'];
        $printingProfit = round($printingSales - $printingCost, 2);

        $totalSales = $telecomSales + $identitySales + $printingSales;
        $externalProviderCostTotal = $telecomCost + $identityExternalCost;
        $internalFulfilmentCostTotal = $identityInternalCost + $printingCost;
        $totalExpenditure = $telecomCost + $identityCost + $printingCost;
        $grossProfit = $telecomProfit + ($identitySales - $identityCost) + $printingProfit;
        $profitMargin = $totalSales > 0 ? round(($grossProfit / $totalSales) * 100, 2) : 0;

        $dvaStats = [
            'gross' => 0.0,
            'fees' => 0.0,
            'customer_fees' => 0.0,
            'merchant_fees' => 0.0,
            'net_settlement' => 0.0,
            'net' => 0.0,
            'reversed' => 0.0,
            'quarantined_count' => 0,
            'disputed_count' => 0,
            'count' => 0,
            'assigned_accounts' => 0,
        ];
        try {
            $dvaRow = $this->db->fetchOne(
                'SELECT
                    COUNT(CASE WHEN settlement_status = "settled" THEN 1 END) as cnt,
                    COUNT(CASE WHEN settlement_status = "under_review" THEN 1 END) as quarantined_cnt,
                    COUNT(CASE WHEN settlement_status = "disputed" THEN 1 END) as disputed_cnt,
                    COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN gross_amount ELSE 0 END), 0) as gross_sum,
                    COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN paystack_fee ELSE 0 END), 0) as fee_sum,
                    COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN CASE WHEN customer_borne_fee > 0 THEN customer_borne_fee WHEN fee_bearer = "customer" THEN paystack_fee ELSE 0 END ELSE 0 END), 0) as cust_fee_sum,
                    COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN CASE WHEN merchant_borne_fee > 0 THEN merchant_borne_fee WHEN fee_bearer = "merchant" THEN paystack_fee ELSE 0 END ELSE 0 END), 0) as merch_fee_sum,
                    COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN CASE WHEN net_settlement_amount > 0 THEN net_settlement_amount ELSE GREATEST(0, gross_amount - paystack_fee) END ELSE 0 END), 0) as net_settlement_sum,
                    COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN net_credit_amount ELSE 0 END), 0) as net_sum,
                    COALESCE(SUM(CASE WHEN settlement_status = "reversed" THEN net_credit_amount ELSE 0 END), 0) as reversed_sum
                 FROM paystack_dva_settlements'
            );
            $vaCountRow = $this->db->fetchOne(
                'SELECT COUNT(*) as cnt FROM customer_virtual_accounts WHERE provider = "paystack" AND assignment_status = "assigned" AND account_status = "active"'
            );
            if ($dvaRow) {
                $dvaStats = [
                    'gross' => (float)($dvaRow['gross_sum'] ?? 0),
                    'fees' => (float)($dvaRow['fee_sum'] ?? 0),
                    'customer_fees' => (float)($dvaRow['cust_fee_sum'] ?? 0),
                    'merchant_fees' => (float)($dvaRow['merch_fee_sum'] ?? 0),
                    'net_settlement' => (float)($dvaRow['net_settlement_sum'] ?? 0),
                    'net' => (float)($dvaRow['net_sum'] ?? 0),
                    'reversed' => (float)($dvaRow['reversed_sum'] ?? 0),
                    'quarantined_count' => (int)($dvaRow['quarantined_cnt'] ?? 0),
                    'disputed_count' => (int)($dvaRow['disputed_cnt'] ?? 0),
                    'count' => (int)($dvaRow['cnt'] ?? 0),
                    'assigned_accounts' => (int)($vaCountRow['cnt'] ?? 0),
                ];
            }
        } catch (Throwable) {
        }

        $checkoutFundingNet = round((float)($fundingStats['paystack_checkout_funding'] ?? 0), 2);
        $checkoutFees = round((float)($gatewayFeeAgg['checkout_fees'] ?? 0), 2);
        $checkoutGross = round($checkoutFundingNet + $checkoutFees, 2);
        $flutterwaveFunding = round((float)($fundingStats['flutterwave_funding'] ?? 0), 2);
        $manualFunding = round((float)($fundingStats['manual_funding'] ?? 0), 2);
        $otherGatewayFunding = round($flutterwaveFunding + $manualFunding + (float)($fundingStats['other_gateway_funding'] ?? 0), 2);
        $otherGatewayFees = round((float)($gatewayFeeAgg['other_fees'] ?? 0), 2);
        $totalWalletCredits = round((float)($fundingStats['total_funding'] ?? ($checkoutFundingNet + $dvaStats['net'] + $otherGatewayFunding)), 2);
        $totalGrossDeposits = round($checkoutGross + $dvaStats['gross'] + $otherGatewayFunding + $otherGatewayFees, 2);
        $totalGatewayFees = round($checkoutFees + $dvaStats['fees'] + $otherGatewayFees, 2);
        $totalNetSettlements = round(max(0.0, $totalGrossDeposits - $totalGatewayFees), 2);

        Response::success([
            'reports' => [
                'funding' => [
                    'totalFunding' => $totalWalletCredits,
                    'paystackFunding' => $checkoutFundingNet,
                    'paystackCheckoutFunding' => $checkoutFundingNet,
                    'paystackCheckoutGross' => $checkoutGross,
                    'paystackCheckoutFees' => $checkoutFees,
                    'paystackCheckoutCount' => (int)($fundingStats['paystack_checkout_count'] ?? 0),
                    'paystackDvaNet' => $dvaStats['net'],
                    'paystackDvaGross' => $dvaStats['gross'],
                    'paystackDvaFees' => $dvaStats['fees'],
                    'paystackDvaCustomerFees' => $dvaStats['customer_fees'],
                    'paystackDvaMerchantFees' => $dvaStats['merchant_fees'],
                    'paystackDvaNetSettlement' => $dvaStats['net_settlement'],
                    'paystackDvaReversed' => $dvaStats['reversed'],
                    'paystackDvaQuarantinedCount' => $dvaStats['quarantined_count'],
                    'paystackDvaDisputedCount' => $dvaStats['disputed_count'],
                    'paystackDvaCount' => $dvaStats['count'],
                    'paystackDvaAccounts' => $dvaStats['assigned_accounts'],
                    'flutterwaveFunding' => $flutterwaveFunding,
                    'manualFunding' => $manualFunding,
                    'otherGatewaysFunding' => $otherGatewayFunding,
                    'otherGatewaysFees' => $otherGatewayFees,
                    'totalGrossDeposits' => $totalGrossDeposits,
                    'totalGatewayFees' => $totalGatewayFees,
                    'totalNetSettlements' => $totalNetSettlements,
                    'totalWalletCredits' => $totalWalletCredits,
                    'totalRefunds' => (float)($fundingStats['total_refunds'] ?? 0),
                    'refundsCount' => (int)($fundingStats['count_refunds'] ?? 0),
                    'totalReversals' => (float)($fundingStats['total_reversals'] ?? 0),
                    'reversalsCount' => (int)($fundingStats['count_reversals'] ?? 0),
                    'manualAdjustments' => (float)($fundingStats['manual_adjustments'] ?? 0),
                    'manualAdjustmentDebits' => (float)($fundingStats['manual_adjustment_debits'] ?? 0),
                    'fundingTransactionsCount' => (int)($fundingStats['count_funding'] ?? 0),
                ],
                'sales' => [
                    'totalServiceSales' => $totalSales,
                    'telecomSales' => $telecomSales,
                    'identityVerificationSales' => $identitySales,
                    'printingSales' => $printingSales,
                ],
                'expenditure' => [
                    'totalProviderExpenditure' => $totalExpenditure,
                    'externalProviderCost' => $externalProviderCostTotal,
                    'internalFulfilmentCost' => $internalFulfilmentCostTotal,
                    'telecomProviderCost' => $telecomCost,
                    'identityProviderCost' => $identityCost,
                    'identityExternalProviderCost' => $identityExternalCost,
                    'identityInternalFulfilmentCost' => $identityInternalCost,
                    'printingCost' => $printingCost,
                ],
                'profit' => [
                    'grossProfit' => $grossProfit,
                    'hambakMargin' => $grossProfit,
                    'profitMarginPercent' => $profitMargin,
                    'printingProfit' => $printingProfit,
                ],
                'printing' => [
                    'ordersCount' => $printingAgg['orders_count'],
                    'completedCount' => $printingAgg['completed_count'],
                    'sales' => $printingSales,
                    'cost' => $printingCost,
                    'profit' => $printingProfit,
                    'paymentChannels' => $printingChannels,
                ],
                'float' => [
                    'totalCustomerFloat' => (float)($floatStats['total_customer_float'] ?? 0),
                    'totalCustomers' => (int)($floatStats['total_customers'] ?? 0),
                    'ledgerReconciliation' => $recon,
                ],
            ]
        ]);
    }

    /**
     * Update Bank Transfer Payment Instructions
     */
    public function updateBankSettings(Request $request): void
    {
        $admin = Auth::requireRole($request, ['admin', 'superadmin']);

        $prevRows = $this->db->fetchAll(
            'SELECT setting_key, setting_value FROM system_settings WHERE setting_key IN ("bank_transfer_bank", "bank_transfer_account_number", "bank_transfer_account_name")'
        );
        $prevMap = [];
        foreach ($prevRows as $pr) {
            $prevMap[(string)$pr['setting_key']] = (string)($pr['setting_value'] ?? '');
        }

        $bank = trim((string)$request->input('bank', 'Moniepoint MFB')) ?: 'Moniepoint MFB';
        $accountNumber = preg_replace('/\s+/', '', trim((string)$request->input('account_number', '5210741634'))) ?: '5210741634';
        $accountName = trim((string)$request->input('account_name', 'Hambaktech_Services')) ?: 'Hambaktech_Services';

        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
             VALUES ("set_bank_name", "bank_transfer_bank", :v1, "payment", "Bank Name")
             ON DUPLICATE KEY UPDATE setting_value = :v1_dup',
            ['v1' => $bank, 'v1_dup' => $bank]
        );

        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
             VALUES ("set_bank_acc", "bank_transfer_account_number", :v2, "payment", "Account Number")
             ON DUPLICATE KEY UPDATE setting_value = :v2_dup',
            ['v2' => $accountNumber, 'v2_dup' => $accountNumber]
        );

        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
             VALUES ("set_bank_title", "bank_transfer_account_name", :v3, "payment", "Account Name")
             ON DUPLICATE KEY UPDATE setting_value = :v3_dup',
            ['v3' => $accountName, 'v3_dup' => $accountName]
        );

        // Keep wallet_settings JSON and accounting BANK_MAIN in sync
        try {
            $wRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "wallet_settings" LIMIT 1');
            $wCfg = ($wRow && !empty($wRow['setting_value'])) ? (json_decode((string)$wRow['setting_value'], true) ?: []) : [];
            $wCfg['bank_name'] = $bank;
            $wCfg['bank_account_number'] = $accountNumber;
            $wCfg['bank_account_name'] = $accountName;
            $wJson = json_encode($wCfg, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            $this->db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                 VALUES (UUID(), "wallet_settings", :v, "wallet", "Configuration for wallet", NOW())
                 ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                ['v' => $wJson, 'v2' => $wJson]
            );
            $this->db->execute(
                'UPDATE accounting_accounts SET bank_name = :b, account_number = :a WHERE account_code = "BANK_MAIN"',
                ['b' => $bank, 'a' => $accountNumber]
            );
        } catch (Throwable) {
        }

        $diff = AdminAuditService::buildDiff(
            [
                'bank' => $prevMap['bank_transfer_bank'] ?? null,
                'account_number' => $prevMap['bank_transfer_account_number'] ?? null,
                'account_name' => $prevMap['bank_transfer_account_name'] ?? null,
            ],
            [
                'bank' => $bank,
                'account_number' => $accountNumber,
                'account_name' => $accountName,
            ]
        );
        $this->recordAdminAudit($admin, 'ADMIN_BANK_SETTINGS_UPDATED', $diff, $request, 'system_settings', 'bank_transfer');

        Response::success([
            'bank' => $bank,
            'accountNumber' => $accountNumber,
            'accountName' => $accountName,
        ], 'Bank transfer instructions updated successfully.');
    }

    private function maskEmailForReport(?string $email): string
    {
        $clean = trim((string)$email);
        if ($clean === '' || !str_contains($clean, '@')) {
            return $clean ?: 'system';
        }
        [$local, $domain] = explode('@', $clean, 2);
        $prefix = strlen($local) > 2 ? substr($local, 0, 2) : substr($local, 0, 1);
        return $prefix . '***@' . $domain;
    }

    private function csvSafeCell($value): string
    {
        if (is_bool($value)) {
            $value = $value ? 'true' : 'false';
        } elseif (is_array($value) || is_object($value)) {
            $value = json_encode($value);
        }
        $str = (string)($value ?? '');
        if ($str !== '' && in_array($str[0], ['=', '+', '-', '@', "\t", "\r"], true)) {
            $str = "'" . $str;
        }
        return $str;
    }

    /**
     * All 12 Detailed System Reports (with global start_date/end_date filtering & CSV export)
     */
    public function detailedReports(Request $request): void
    {
        Auth::requirePermission($request, 'reports');

        $rawStart = trim((string)$request->query('start_date', ''));
        $rawEnd = trim((string)$request->query('end_date', ''));
        $startDate = preg_match('/^\d{4}-\d{2}-\d{2}$/', $rawStart) ? $rawStart : '';
        $endDate = preg_match('/^\d{4}-\d{2}-\d{2}$/', $rawEnd) ? $rawEnd : '';

        $buildRange = static function (string $col, string $prefix) use ($startDate, $endDate): array {
            $sql = '';
            $params = [];
            if ($startDate !== '') {
                $sql .= " AND {$col} >= :{$prefix}_s";
                $params["{$prefix}_s"] = $startDate . ' 00:00:00';
            }
            if ($endDate !== '') {
                $sql .= " AND {$col} <= :{$prefix}_e";
                $params["{$prefix}_e"] = $endDate . ' 23:59:59';
            }
            return ['sql' => $sql, 'params' => $params];
        };

        // 1. Customer Report
        $custRange = $buildRange('created_at', 'cust');
        $customerSummary = $this->db->fetchOne(
            'SELECT 
                COUNT(*) as total_customers,
                SUM(CASE WHEN status = "active" THEN 1 ELSE 0 END) as active_customers,
                SUM(CASE WHEN status = "suspended" THEN 1 ELSE 0 END) as suspended_customers,
                SUM(CASE WHEN kyc_status IN ("verified", "approved") THEN 1 ELSE 0 END) as verified_customers,
                SUM(CASE WHEN kyc_status NOT IN ("verified", "approved") THEN 1 ELSE 0 END) as unverified_customers,
                SUM(CASE WHEN tier >= 2 THEN 1 ELSE 0 END) as tier2_plus_customers,
                COALESCE(SUM(wallet_balance), 0) as total_customer_balance
             FROM users WHERE role IN ("customer", "student", "agent")' . $custRange['sql'],
            $custRange['params']
        );

        // 2. Transaction Report (strict separation of funding credits vs refunds vs service debits)
        $txRange = $buildRange('created_at', 'tx');
        $txSummary = $this->db->fetchOne(
            'SELECT 
                COUNT(*) as total_count,
                COALESCE(SUM(amount), 0) as total_volume,
                SUM(CASE WHEN status = "successful" THEN 1 ELSE 0 END) as successful_count,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) as pending_count,
                SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) as failed_count,
                COALESCE(SUM(CASE WHEN status = "successful" THEN amount ELSE 0 END), 0) as successful_volume,
                COALESCE(SUM(CASE WHEN status = "successful" AND type = "credit" AND category = "funding" THEN amount ELSE 0 END), 0) as credit_funding_volume,
                COALESCE(SUM(CASE WHEN status = "successful" AND type = "credit" AND (reference LIKE "REFUND\_%" OR reference LIKE "MREF\_%" OR reference LIKE "PRT\_REF\_%" OR category IN ("refund", "modification_refund", "enrolment_refund", "additional_service_refund", "printing_refund")) THEN amount ELSE 0 END), 0) as refund_credit_volume,
                SUM(CASE WHEN status = "successful" AND type = "credit" AND (reference LIKE "REFUND\_%" OR reference LIKE "MREF\_%" OR reference LIKE "PRT\_REF\_%" OR category IN ("refund", "modification_refund", "enrolment_refund", "additional_service_refund", "printing_refund")) THEN 1 ELSE 0 END) as refund_count,
                COALESCE(SUM(CASE WHEN status = "successful" AND (category = "reversal" OR reference LIKE "REV\_%") THEN amount ELSE 0 END), 0) as reversal_volume,
                SUM(CASE WHEN status = "successful" AND (category = "reversal" OR reference LIKE "REV\_%") THEN 1 ELSE 0 END) as reversal_count,
                COALESCE(SUM(CASE WHEN status = "successful" AND type = "credit" AND category = "manual_adjustment" AND reference NOT LIKE "REFUND\_%" AND reference NOT LIKE "MREF\_%" AND reference NOT LIKE "PRT\_REF\_%" THEN amount ELSE 0 END), 0) as manual_adjustment_credit_volume,
                COALESCE(SUM(CASE WHEN status = "successful" AND type = "debit" AND category = "manual_adjustment" THEN amount ELSE 0 END), 0) as manual_adjustment_debit_volume,
                COALESCE(SUM(CASE WHEN status = "successful" AND type = "debit" THEN amount ELSE 0 END), 0) as debit_sales_volume
             FROM transactions WHERE 1=1' . $txRange['sql'],
            $txRange['params']
        );

        $txCatRange = $buildRange('created_at', 'txc');
        $txCategories = $this->db->fetchAll(
            'SELECT category, type, COUNT(*) as count, COALESCE(SUM(amount), 0) as volume 
             FROM transactions WHERE status = "successful"' . $txCatRange['sql'] . ' 
             GROUP BY category, type ORDER BY volume DESC',
            $txCatRange['params']
        );

        // 3. Wallet Report
        $walRange = $buildRange('created_at', 'wal');
        $walletSummary = $this->db->fetchOne(
            'SELECT 
                COUNT(*) as total_wallets,
                COALESCE(SUM(balance), 0) as system_float,
                COALESCE(AVG(balance), 0) as average_balance,
                COALESCE(MAX(balance), 0) as highest_balance,
                SUM(CASE WHEN balance < 0 THEN 1 ELSE 0 END) as negative_wallets
             FROM wallets WHERE 1=1' . $walRange['sql'],
            $walRange['params']
        );
        try {
            $reconRow = $this->db->fetchOne(
                'SELECT
                    (SELECT COALESCE(SUM(balance), 0) FROM wallets) as wallets_total,
                    (SELECT COALESCE(SUM(wallet_balance), 0) FROM users) as users_total'
            );
            if ($reconRow && is_array($walletSummary)) {
                $wt = (float)$reconRow['wallets_total'];
                $ut = (float)$reconRow['users_total'];
                $walletSummary['ledger_reconciliation'] = [
                    'wallets_total' => $wt,
                    'users_total' => $ut,
                    'drift' => round($wt - $ut, 2),
                    'is_balanced' => abs($wt - $ut) < 0.01,
                ];
            }
        } catch (Throwable) {
        }

        // 4. Payment Report (strictly separated: Paystack Checkout vs Paystack DVA vs Other Gateways, zero double-counting)
        $payOnlineRange = $buildRange('created_at', 'pr');
        $onlineGatewayRows = $this->db->fetchAll(
            'SELECT 
                CASE
                    WHEN COALESCE(NULLIF(LOWER(gateway), ""), "online") = "paystack" THEN "paystack_checkout"
                    ELSE COALESCE(NULLIF(LOWER(gateway), ""), "online")
                END as gateway,
                COUNT(*) as transaction_count,
                COALESCE(SUM(CASE WHEN status = "successful" THEN amount ELSE 0 END), 0) as settled_amount,
                COALESCE(SUM(CASE WHEN status = "successful" THEN amount + COALESCE(fee, 0) ELSE amount END), 0) as gross_amount,
                COALESCE(SUM(CASE WHEN status = "successful" THEN COALESCE(fee, 0) ELSE 0 END), 0) as fees,
                COALESCE(SUM(amount), 0) as total_amount,
                SUM(CASE WHEN status = "successful" THEN 1 ELSE 0 END) as successful_count,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) as pending_count,
                SUM(CASE WHEN status = "abandoned" THEN 1 ELSE 0 END) as abandoned_count,
                COALESCE(SUM(CASE WHEN status = "abandoned" THEN amount ELSE 0 END), 0) as abandoned_amount,
                SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) as failed_count
             FROM payment_records
             WHERE NOT EXISTS (SELECT 1 FROM paystack_dva_settlements s WHERE s.paystack_reference = payment_records.reference)
               AND (raw_response IS NULL OR (raw_response NOT LIKE \'%"funding_method":"paystack_dva"%\' AND raw_response NOT LIKE \'%"channel":"dedicated_nuban"%\'))'
            . $payOnlineRange['sql'] . '
             GROUP BY CASE
                WHEN COALESCE(NULLIF(LOWER(gateway), ""), "online") = "paystack" THEN "paystack_checkout"
                ELSE COALESCE(NULLIF(LOWER(gateway), ""), "online")
             END',
            $payOnlineRange['params']
        );

        $dvaPayRange = $buildRange('created_at', 'dva');
        $dvaPayRow = null;
        try {
            $dvaPayRow = $this->db->fetchOne(
                'SELECT
                    COUNT(*) as transaction_count,
                    COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN net_credit_amount ELSE 0 END), 0) as settled_amount,
                    COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN gross_amount ELSE 0 END), 0) as gross_amount,
                    COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN paystack_fee ELSE 0 END), 0) as fees,
                    COALESCE(SUM(CASE WHEN settlement_status IN ("settled", "disputed") THEN CASE WHEN net_settlement_amount > 0 THEN net_settlement_amount ELSE GREATEST(0, gross_amount - paystack_fee) END ELSE 0 END), 0) as net_settlement,
                    COALESCE(SUM(gross_amount), 0) as total_amount,
                    SUM(CASE WHEN settlement_status = "settled" THEN 1 ELSE 0 END) as successful_count,
                    SUM(CASE WHEN settlement_status IN ("under_review", "disputed") THEN 1 ELSE 0 END) as pending_count,
                    SUM(CASE WHEN settlement_status IN ("failed", "reversed") THEN 1 ELSE 0 END) as failed_count
                 FROM paystack_dva_settlements WHERE 1=1' . $dvaPayRange['sql'],
                $dvaPayRange['params']
            );
        } catch (Throwable) {
        }

        $manPayRange = $buildRange('created_at', 'mp');
        $manualPayRow = $this->db->fetchOne(
            'SELECT 
                COUNT(*) as transaction_count,
                COALESCE(SUM(CASE WHEN status = "approved" THEN amount ELSE 0 END), 0) as settled_amount,
                COALESCE(SUM(amount), 0) as total_amount,
                SUM(CASE WHEN status = "approved" THEN 1 ELSE 0 END) as successful_count,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) as pending_count,
                SUM(CASE WHEN status = "rejected" THEN 1 ELSE 0 END) as failed_count
             FROM manual_funding_requests WHERE 1=1' . $manPayRange['sql'],
            $manPayRange['params']
        );

        $gatewayStats = [];
        $checkoutSummary = ['gross' => 0.0, 'fees' => 0.0, 'net_settlement' => 0.0, 'wallet_credits' => 0.0, 'count' => 0];
        $dvaSummaryReport = ['gross' => 0.0, 'fees' => 0.0, 'net_settlement' => 0.0, 'wallet_credits' => 0.0, 'count' => 0];
        $otherGatewaySummary = ['gross' => 0.0, 'fees' => 0.0, 'net_settlement' => 0.0, 'wallet_credits' => 0.0, 'count' => 0];

        foreach ($onlineGatewayRows as $gwRow) {
            $gwKey = (string)($gwRow['gateway'] ?? 'online');
            $settledAmt = round((float)($gwRow['settled_amount'] ?? 0), 2);
            $feesAmt = round((float)($gwRow['fees'] ?? 0), 2);
            $grossAmt = round((float)($gwRow['gross_amount'] ?? ($settledAmt + $feesAmt)), 2);
            $netSet = round(max(0.0, $grossAmt - $feesAmt), 2);
            $succCnt = (int)($gwRow['successful_count'] ?? 0);
            $gatewayStats[] = [
                'gateway' => $gwKey,
                'transaction_count' => (int)($gwRow['transaction_count'] ?? 0),
                'settled_amount' => $settledAmt,
                'gross_amount' => $grossAmt,
                'fees' => $feesAmt,
                'net_settlement' => $netSet,
                'total_amount' => round((float)($gwRow['total_amount'] ?? 0), 2),
                'successful_count' => $succCnt,
                'pending_count' => (int)($gwRow['pending_count'] ?? 0),
                'abandoned_count' => (int)($gwRow['abandoned_count'] ?? 0),
                'abandoned_amount' => round((float)($gwRow['abandoned_amount'] ?? 0), 2),
                'failed_count' => (int)($gwRow['failed_count'] ?? 0),
            ];
            if ($gwKey === 'paystack_checkout') {
                $checkoutSummary['gross'] += $grossAmt;
                $checkoutSummary['fees'] += $feesAmt;
                $checkoutSummary['net_settlement'] += $netSet;
                $checkoutSummary['wallet_credits'] += $settledAmt;
                $checkoutSummary['count'] += $succCnt;
            } else {
                $otherGatewaySummary['gross'] += $grossAmt;
                $otherGatewaySummary['fees'] += $feesAmt;
                $otherGatewaySummary['net_settlement'] += $netSet;
                $otherGatewaySummary['wallet_credits'] += $settledAmt;
                $otherGatewaySummary['count'] += $succCnt;
            }
        }

        if ($dvaPayRow && (int)($dvaPayRow['transaction_count'] ?? 0) > 0) {
            $dSettled = round((float)($dvaPayRow['settled_amount'] ?? 0), 2);
            $dGross = round((float)($dvaPayRow['gross_amount'] ?? 0), 2);
            $dFees = round((float)($dvaPayRow['fees'] ?? 0), 2);
            $dNetSet = round((float)($dvaPayRow['net_settlement'] ?? 0), 2);
            $dSucc = (int)($dvaPayRow['successful_count'] ?? 0);
            $gatewayStats[] = [
                'gateway' => 'paystack_dva',
                'transaction_count' => (int)$dvaPayRow['transaction_count'],
                'settled_amount' => $dSettled,
                'gross_amount' => $dGross,
                'fees' => $dFees,
                'net_settlement' => $dNetSet,
                'total_amount' => round((float)($dvaPayRow['total_amount'] ?? 0), 2),
                'successful_count' => $dSucc,
                'pending_count' => (int)($dvaPayRow['pending_count'] ?? 0),
                'failed_count' => (int)($dvaPayRow['failed_count'] ?? 0),
            ];
            $dvaSummaryReport = [
                'gross' => $dGross,
                'fees' => $dFees,
                'net_settlement' => $dNetSet,
                'wallet_credits' => $dSettled,
                'count' => $dSucc,
            ];
        }

        if ((int)($manualPayRow['transaction_count'] ?? 0) > 0) {
            $mSettled = round((float)($manualPayRow['settled_amount'] ?? 0), 2);
            $mSucc = (int)($manualPayRow['successful_count'] ?? 0);
            $gatewayStats[] = [
                'gateway' => 'manual_transfer',
                'transaction_count' => (int)$manualPayRow['transaction_count'],
                'settled_amount' => $mSettled,
                'gross_amount' => $mSettled,
                'fees' => 0.0,
                'net_settlement' => $mSettled,
                'total_amount' => round((float)($manualPayRow['total_amount'] ?? 0), 2),
                'successful_count' => $mSucc,
                'pending_count' => (int)($manualPayRow['pending_count'] ?? 0),
                'failed_count' => (int)($manualPayRow['failed_count'] ?? 0),
            ];
            $otherGatewaySummary['gross'] += $mSettled;
            $otherGatewaySummary['net_settlement'] += $mSettled;
            $otherGatewaySummary['wallet_credits'] += $mSettled;
            $otherGatewaySummary['count'] += $mSucc;
        }

        $paymentSummary = [
            'paystack_checkout' => $checkoutSummary,
            'paystack_dva' => $dvaSummaryReport,
            'other_gateways' => $otherGatewaySummary,
            'total_gross_deposits' => round($checkoutSummary['gross'] + $dvaSummaryReport['gross'] + $otherGatewaySummary['gross'], 2),
            'total_fees' => round($checkoutSummary['fees'] + $dvaSummaryReport['fees'] + $otherGatewaySummary['fees'], 2),
            'total_net_settlement' => round($checkoutSummary['net_settlement'] + $dvaSummaryReport['net_settlement'] + $otherGatewaySummary['net_settlement'], 2),
            'total_wallet_credits' => round($checkoutSummary['wallet_credits'] + $dvaSummaryReport['wallet_credits'] + $otherGatewaySummary['wallet_credits'], 2),
        ];

        // 5. Identity Service Report (Verification + Modification + Enrolment, completed revenue/wholesale only)
        $vrfRange = $buildRange('created_at', 'vrf');
        $ninSummary = $this->db->fetchOne(
            'SELECT 
                COUNT(*) as total_requests,
                SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) as completed_requests,
                SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) as failed_requests,
                COALESCE(SUM(CASE WHEN status = "completed" THEN cost ELSE 0 END), 0) as total_revenue,
                COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_instant") = "internal_manual" OR COALESCE(provider, "") = "hambak_manual" THEN 0 ELSE COALESCE(provider_cost, 0) END ELSE 0 END), 0) as external_provider_cost,
                COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_instant") = "internal_manual" OR COALESCE(provider, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE 0 END ELSE 0 END), 0) as internal_fulfilment_cost,
                COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_instant") = "internal_manual" OR COALESCE(provider, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END ELSE 0 END), 0) as total_wholesale_cost
             FROM verification_records WHERE 1=1' . $vrfRange['sql'],
            $vrfRange['params']
        );

        $ninServiceBreakdown = $this->db->fetchAll(
            'SELECT 
                COALESCE(service_key, type) as service_code,
                COUNT(*) as count,
                COALESCE(SUM(CASE WHEN status = "completed" THEN cost ELSE 0 END), 0) as revenue,
                COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_instant") = "internal_manual" OR COALESCE(provider, "") = "hambak_manual" THEN 0 ELSE COALESCE(provider_cost, 0) END ELSE 0 END), 0) as external_provider_cost,
                COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_instant") = "internal_manual" OR COALESCE(provider, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE 0 END ELSE 0 END), 0) as internal_fulfilment_cost,
                COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_instant") = "internal_manual" OR COALESCE(provider, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END ELSE 0 END), 0) as wholesale_cost,
                SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) as completed
             FROM verification_records WHERE 1=1' . $vrfRange['sql'] . ' 
             GROUP BY COALESCE(service_key, type) ORDER BY count DESC',
            $vrfRange['params']
        );

        $modStats = ['completed_requests' => 0, 'total_revenue' => 0.0, 'total_wholesale_cost' => 0.0, 'external_provider_cost' => 0.0, 'internal_fulfilment_cost' => 0.0];
        try {
            $modRange = $buildRange('created_at', 'mod');
            $modRow = $this->db->fetchOne(
                'SELECT 
                    SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) as completed_requests,
                    COALESCE(SUM(CASE WHEN status = "completed" THEN customer_price ELSE 0 END), 0) as total_revenue,
                    COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN 0 ELSE COALESCE(provider_cost, 0) END ELSE 0 END), 0) as external_provider_cost,
                    COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE 0 END ELSE 0 END), 0) as internal_fulfilment_cost,
                    COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END ELSE 0 END), 0) as total_wholesale_cost
                 FROM modification_requests WHERE 1=1' . $modRange['sql'],
                $modRange['params']
            );
            if ($modRow) {
                $modStats = [
                    'completed_requests' => (int)($modRow['completed_requests'] ?? 0),
                    'total_revenue' => (float)($modRow['total_revenue'] ?? 0),
                    'external_provider_cost' => (float)($modRow['external_provider_cost'] ?? 0),
                    'internal_fulfilment_cost' => (float)($modRow['internal_fulfilment_cost'] ?? 0),
                    'total_wholesale_cost' => (float)($modRow['total_wholesale_cost'] ?? 0),
                ];
            }
        } catch (Throwable) {
        }

        $enrStats = ['completed_requests' => 0, 'total_revenue' => 0.0, 'total_wholesale_cost' => 0.0, 'external_provider_cost' => 0.0, 'internal_fulfilment_cost' => 0.0];
        try {
            $enrRange = $buildRange('created_at', 'enr');
            $enrRow = $this->db->fetchOne(
                'SELECT 
                    SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) as completed_requests,
                    COALESCE(SUM(CASE WHEN status = "completed" THEN customer_price ELSE 0 END), 0) as total_revenue,
                    COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN 0 ELSE COALESCE(provider_cost, 0) END ELSE 0 END), 0) as external_provider_cost,
                    COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE 0 END ELSE 0 END), 0) as internal_fulfilment_cost,
                    COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END ELSE 0 END), 0) as total_wholesale_cost
                 FROM enrolment_orders WHERE 1=1' . $enrRange['sql'],
                $enrRange['params']
            );
            if ($enrRow) {
                $enrStats = [
                    'completed_requests' => (int)($enrRow['completed_requests'] ?? 0),
                    'total_revenue' => (float)($enrRow['total_revenue'] ?? 0),
                    'external_provider_cost' => (float)($enrRow['external_provider_cost'] ?? 0),
                    'internal_fulfilment_cost' => (float)($enrRow['internal_fulfilment_cost'] ?? 0),
                    'total_wholesale_cost' => (float)($enrRow['total_wholesale_cost'] ?? 0),
                ];
            }
        } catch (Throwable) {
        }

        // 6. Telecom Report (completed/successful orders only for revenue, cost, profit)
        $telRange = $buildRange('created_at', 'tel');
        $telecomSummary = $this->db->fetchOne(
            'SELECT 
                COUNT(*) as total_orders,
                SUM(CASE WHEN status = "successful" THEN 1 ELSE 0 END) as successful_orders,
                SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) as failed_orders,
                COALESCE(SUM(CASE WHEN status = "successful" THEN amount ELSE 0 END), 0) as total_sales,
                COALESCE(SUM(CASE WHEN status = "successful" THEN cost_price ELSE 0 END), 0) as total_cost,
                COALESCE(SUM(CASE WHEN status = "successful" THEN profit ELSE 0 END), 0) as gross_profit
             FROM telecom_orders WHERE 1=1' . $telRange['sql'],
            $telRange['params']
        );

        $telecomNetworks = $this->db->fetchAll(
            'SELECT 
                network,
                COUNT(*) as orders_count,
                COALESCE(SUM(amount), 0) as sales,
                COALESCE(SUM(cost_price), 0) as cost,
                COALESCE(SUM(profit), 0) as profit
             FROM telecom_orders 
             WHERE status = "successful"' . $telRange['sql'] . '
             GROUP BY network',
            $telRange['params']
        );

        // 7. Provider Expenditure Report
        $providerExpenditures = $this->db->fetchAll(
            'SELECT 
                name,
                provider_type,
                is_active,
                balance,
                last_ping_status,
                last_ping_latency,
                last_ping_at
             FROM providers'
        );

        // 7B. Printing Hub Orders & Payments Report (reconciled without double-counting wallet deposits)
        $printingSummary = [
            'total_orders' => 0,
            'completed_orders' => 0,
            'active_orders' => 0,
            'cancelled_or_rejected_orders' => 0,
            'total_revenue' => 0.0,
            'total_cost' => 0.0,
            'gross_profit' => 0.0,
            'outstanding_balance' => 0.0,
        ];
        $printingCategories = [];
        $printingPaymentChannels = [];
        try {
            $prtRange = $buildRange('created_at', 'prt');
            $prtRow = $this->db->fetchOne(
                'SELECT
                    COUNT(*) as total_orders,
                    SUM(CASE WHEN status = "Completed" THEN 1 ELSE 0 END) as completed_orders,
                    SUM(CASE WHEN status NOT IN ("Completed", "Rejected", "Cancelled", "Refunded") THEN 1 ELSE 0 END) as active_orders,
                    SUM(CASE WHEN status IN ("Rejected", "Cancelled", "Refunded") THEN 1 ELSE 0 END) as cancelled_or_rejected_orders,
                    COALESCE(SUM(CASE WHEN status NOT IN ("Rejected", "Cancelled", "Refunded") THEN CASE WHEN status = "Completed" THEN GREATEST(amount_paid, total_amount) ELSE amount_paid END ELSE 0 END), 0) as total_revenue,
                    COALESCE(SUM(CASE WHEN status NOT IN ("Rejected", "Cancelled", "Refunded") THEN internal_production_cost ELSE 0 END), 0) as total_cost,
                    COALESCE(SUM(CASE WHEN status NOT IN ("Rejected", "Cancelled", "Refunded") THEN GREATEST(0, balance_due) ELSE 0 END), 0) as outstanding_balance
                 FROM printing_orders WHERE 1=1' . $prtRange['sql'],
                $prtRange['params']
            );
            if ($prtRow) {
                $pRev = round((float)($prtRow['total_revenue'] ?? 0), 2);
                $pCost = round((float)($prtRow['total_cost'] ?? 0), 2);
                $printingSummary = [
                    'total_orders' => (int)($prtRow['total_orders'] ?? 0),
                    'completed_orders' => (int)($prtRow['completed_orders'] ?? 0),
                    'active_orders' => (int)($prtRow['active_orders'] ?? 0),
                    'cancelled_or_rejected_orders' => (int)($prtRow['cancelled_or_rejected_orders'] ?? 0),
                    'total_revenue' => $pRev,
                    'total_cost' => $pCost,
                    'gross_profit' => round($pRev - $pCost, 2),
                    'outstanding_balance' => round((float)($prtRow['outstanding_balance'] ?? 0), 2),
                ];
            }
            $printingCategories = $this->db->fetchAll(
                'SELECT service_category as category,
                        COUNT(*) as orders_count,
                        COALESCE(SUM(CASE WHEN status = "Completed" THEN GREATEST(amount_paid, total_amount) ELSE amount_paid END), 0) as revenue,
                        COALESCE(SUM(internal_production_cost), 0) as cost
                 FROM printing_orders
                 WHERE status NOT IN ("Rejected", "Cancelled", "Refunded")' . $prtRange['sql'] . '
                 GROUP BY service_category ORDER BY revenue DESC',
                $prtRange['params']
            );
            $prtpRange = $buildRange('created_at', 'prtp');
            $printingPaymentChannels = $this->db->fetchAll(
                'SELECT LOWER(COALESCE(NULLIF(payment_gateway, ""), NULLIF(payment_method, ""), "cash")) as channel,
                        COUNT(*) as payment_count,
                        COALESCE(SUM(amount), 0) as collected_amount
                 FROM printing_payments
                 WHERE LOWER(status) IN ("confirmed", "paid", "successful")' . $prtpRange['sql'] . '
                 GROUP BY LOWER(COALESCE(NULLIF(payment_gateway, ""), NULLIF(payment_method, ""), "cash"))',
                $prtpRange['params']
            );
        } catch (Throwable) {
        }

        // 8. Profit Report (true completed service sales & wholesale COGS across all vertical lines incl. Printing)
        $telecomRevenue = (float)($telecomSummary['total_sales'] ?? 0);
        $telecomCost = (float)($telecomSummary['total_cost'] ?? 0);
        $telecomProfit = (float)($telecomSummary['gross_profit'] ?? 0);

        $vrfRevenue = (float)($ninSummary['total_revenue'] ?? 0);
        $vrfCost = (float)($ninSummary['total_wholesale_cost'] ?? 0);
        $modRevenue = (float)$modStats['total_revenue'];
        $modCost = (float)$modStats['total_wholesale_cost'];
        $enrRevenue = (float)$enrStats['total_revenue'];
        $enrCost = (float)$enrStats['total_wholesale_cost'];

        $identityTotalRevenue = $vrfRevenue + $modRevenue + $enrRevenue;
        $ninCost = $vrfCost + $modCost + $enrCost;
        $identityProfit = $identityTotalRevenue - $ninCost;

        $printingRevenue = (float)$printingSummary['total_revenue'];
        $printingCost = (float)$printingSummary['total_cost'];
        $printingProfit = (float)$printingSummary['gross_profit'];

        $identityExternalCost = (float)($ninSummary['external_provider_cost'] ?? 0) + (float)$modStats['external_provider_cost'] + (float)$enrStats['external_provider_cost'];
        $identityInternalCost = (float)($ninSummary['internal_fulfilment_cost'] ?? 0) + (float)$modStats['internal_fulfilment_cost'] + (float)$enrStats['internal_fulfilment_cost'];
        $totalServiceRevenue = $telecomRevenue + $identityTotalRevenue + $printingRevenue;
        $totalExpenditure = $telecomCost + $ninCost + $printingCost;
        $totalGrossProfit = $telecomProfit + $identityProfit + $printingProfit;
        $marginPercent = $totalServiceRevenue > 0 ? round(($totalGrossProfit / $totalServiceRevenue) * 100, 2) : 0;

        // 9. Manual Funding Report
        $manRange = $buildRange('created_at', 'man');
        $manualFundingSummary = $this->db->fetchOne(
            'SELECT 
                COUNT(*) as total_requests,
                SUM(CASE WHEN status = "approved" THEN 1 ELSE 0 END) as approved_count,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) as pending_count,
                SUM(CASE WHEN status = "rejected" THEN 1 ELSE 0 END) as rejected_count,
                COALESCE(SUM(CASE WHEN status = "approved" THEN amount ELSE 0 END), 0) as approved_amount
             FROM manual_funding_requests WHERE 1=1' . $manRange['sql'],
            $manRange['params']
        );

        // 10. KYC Report (normalized submissions + account-level users KYC visibility)
        $kycRange = $buildRange('created_at', 'kyc');
        $kycSummary = $this->db->fetchOne(
            'SELECT 
                COUNT(*) as total_submissions,
                SUM(CASE WHEN status IN ("verified", "approved") THEN 1 ELSE 0 END) as approved_count,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) as pending_count,
                SUM(CASE WHEN status = "info_requested" THEN 1 ELSE 0 END) as info_requested_count,
                SUM(CASE WHEN status = "rejected" THEN 1 ELSE 0 END) as rejected_count,
                SUM(CASE WHEN COALESCE(target_level, CASE WHEN id_type = "nin" THEN 1 WHEN id_type = "bvn" THEN 2 ELSE 2 END) = 1 THEN 1 ELSE 0 END) as tier1_count,
                SUM(CASE WHEN COALESCE(target_level, 2) = 2 THEN 1 ELSE 0 END) as tier2_count,
                SUM(CASE WHEN COALESCE(target_level, 2) >= 3 THEN 1 ELSE 0 END) as tier3_count
             FROM kyc_submissions WHERE 1=1' . $kycRange['sql'],
            $kycRange['params']
        ) ?: [];
        $kycUsersOverview = $this->db->fetchOne(
            'SELECT
                COUNT(*) as total_accounts,
                SUM(CASE WHEN kyc_status IN ("verified", "approved") THEN 1 ELSE 0 END) as verified_users,
                SUM(CASE WHEN kyc_status = "pending" THEN 1 ELSE 0 END) as pending_users,
                SUM(CASE WHEN kyc_status NOT IN ("verified", "approved", "pending") THEN 1 ELSE 0 END) as unverified_users,
                SUM(CASE WHEN tier >= 2 THEN 1 ELSE 0 END) as tier2_plus_users
             FROM users WHERE role IN ("customer", "student", "agent")' . $custRange['sql'],
            $custRange['params']
        ) ?: [];
        $kycSummary['users_kyc_overview'] = [
            'total_accounts' => (int)($kycUsersOverview['total_accounts'] ?? 0),
            'verified_users' => (int)($kycUsersOverview['verified_users'] ?? 0),
            'pending_users' => (int)($kycUsersOverview['pending_users'] ?? 0),
            'unverified_users' => (int)($kycUsersOverview['unverified_users'] ?? 0),
            'tier2_plus_users' => (int)($kycUsersOverview['tier2_plus_users'] ?? 0),
        ];

        // 11. Staff Activity Report (masked user emails)
        $audRange = $buildRange('created_at', 'aud');
        $staffActivitySummary = $this->db->fetchOne(
            'SELECT COUNT(*) as total_logs FROM audit_logs WHERE 1=1' . $audRange['sql'],
            $audRange['params']
        );
        $rawLogs = $this->db->fetchAll(
            'SELECT id, user_email as entity, action, ip_address, created_at 
             FROM audit_logs WHERE 1=1' . $audRange['sql'] . ' ORDER BY created_at DESC LIMIT 25',
            $audRange['params']
        );
        $recentLogs = array_map(function (array $row) {
            $row['entity'] = $this->maskEmailForReport($row['entity'] ?? '');
            return $row;
        }, $rawLogs);

        $staffBreakdownRaw = $this->db->fetchAll(
            'SELECT COALESCE(NULLIF(user_email, ""), "system") as actor, COUNT(*) as actions_count, MAX(created_at) as last_active
             FROM audit_logs WHERE 1=1' . $audRange['sql'] . '
             GROUP BY COALESCE(NULLIF(user_email, ""), "system")
             ORDER BY actions_count DESC LIMIT 15',
            $audRange['params']
        );
        $staffBreakdown = array_map(function (array $row) {
            $row['actor'] = $this->maskEmailForReport($row['actor'] ?? '');
            $row['actions_count'] = (int)($row['actions_count'] ?? 0);
            return $row;
        }, $staffBreakdownRaw);

        // 12. Referral Growth & ROI Report
        $referralReport = (new ReferralEngineService($this->db))->getReferralGrowthReport([
            'start_date' => $startDate,
            'end_date' => $endDate,
        ]);

        $reportsPayload = [
            'generated_at' => date('c'),
            'date_range' => ['start_date' => $startDate ?: null, 'end_date' => $endDate ?: null],
            'customer_report' => $customerSummary,
            'transaction_report' => [
                'summary' => $txSummary,
                'categories' => $txCategories,
            ],
            'wallet_report' => $walletSummary,
            'payment_report' => $gatewayStats,
            'payment_summary' => $paymentSummary,
            'nin_service_report' => [
                'summary' => $ninSummary,
                'breakdown' => $ninServiceBreakdown,
                'modification_summary' => $modStats,
                'enrolment_summary' => $enrStats,
            ],
            'telecom_report' => [
                'summary' => $telecomSummary,
                'networks' => $telecomNetworks,
            ],
            'provider_expenditure_report' => [
                'telecom_cost' => $telecomCost,
                'nin_wholesale_cost' => $ninCost,
                'identity_wholesale_cost' => $ninCost,
                'identity_external_provider_cost' => $identityExternalCost,
                'identity_internal_fulfilment_cost' => $identityInternalCost,
                'external_provider_cost_total' => round($telecomCost + $identityExternalCost, 2),
                'internal_fulfilment_cost_total' => round($identityInternalCost + $printingCost, 2),
                'printing_cost' => $printingCost,
                'total_cost' => $totalExpenditure,
                'providers' => $providerExpenditures,
            ],
            'profit_report' => [
                'total_revenue' => $totalServiceRevenue,
                'funding_credits_volume' => (float)($txSummary['credit_funding_volume'] ?? 0),
                'refund_credits_volume' => (float)($txSummary['refund_credit_volume'] ?? 0),
                'debit_sales_volume' => (float)($txSummary['debit_sales_volume'] ?? 0),
                'total_expenditure' => $totalExpenditure,
                'external_provider_cost' => round($telecomCost + $identityExternalCost, 2),
                'internal_fulfilment_cost' => round($identityInternalCost + $printingCost, 2),
                'hambak_margin' => $totalGrossProfit,
                'gross_profit' => $totalGrossProfit,
                'margin_percent' => $marginPercent,
                'telecom_profit' => $telecomProfit,
                'nin_profit' => $identityProfit,
                'printing_revenue' => $printingRevenue,
                'printing_cost' => $printingCost,
                'printing_profit' => $printingProfit,
                'modification_revenue' => $modRevenue,
                'enrolment_revenue' => $enrRevenue,
            ],
            'printing_report' => [
                'summary' => $printingSummary,
                'categories' => $printingCategories,
                'payment_channels' => $printingPaymentChannels,
            ],
            'manual_funding_report' => $manualFundingSummary,
            'kyc_report' => $kycSummary,
            'staff_activity_report' => [
                'total_audit_events' => (int)($staffActivitySummary['total_logs'] ?? 0),
                'recent_events' => $recentLogs,
                'staff_breakdown' => $staffBreakdown,
            ],
            'referral_growth_report' => $referralReport,
        ];

        $format = strtolower(trim((string)$request->query('format', 'json')));
        if ($format === 'csv') {
            $reportKey = trim((string)$request->query('report', 'all'));
            $filename = 'hambaktech_' . preg_replace('/[^a-zA-Z0-9_-]/', '_', $reportKey) . '_' . date('Ymd_His') . '.csv';
            header('Content-Type: text/csv; charset=utf-8');
            header('Content-Disposition: attachment; filename="' . $filename . '"');
            header('Cache-Control: no-store, no-cache, must-revalidate');

            $out = fopen('php://output', 'wb');
            fprintf($out, "\xEF\xBB\xBF");
            fputcsv($out, ['Report', 'Section', 'Metric / Record', 'Value / Detail 1', 'Detail 2', 'Detail 3', 'Timestamp']);

            $emitKey = function (string $key, $section) use ($out, &$emitKey) {
                if (!is_array($section)) {
                    fputcsv($out, [$this->csvSafeCell($key), 'summary', 'value', $this->csvSafeCell($section), '', '', '']);
                    return;
                }
                if (array_is_list($section)) {
                    foreach ($section as $idx => $item) {
                        if (is_array($item)) {
                            $cols = array_values($item);
                            fputcsv($out, [
                                $this->csvSafeCell($key),
                                'row_' . ($idx + 1),
                                $this->csvSafeCell($cols[0] ?? ''),
                                $this->csvSafeCell($cols[1] ?? ''),
                                $this->csvSafeCell($cols[2] ?? ''),
                                $this->csvSafeCell($cols[3] ?? ''),
                                $this->csvSafeCell($cols[4] ?? ''),
                            ]);
                        }
                    }
                    return;
                }
                foreach ($section as $k => $v) {
                    if (is_array($v)) {
                        $emitKey("{$key}.{$k}", $v);
                    } else {
                        fputcsv($out, [$this->csvSafeCell($key), 'summary', $this->csvSafeCell($k), $this->csvSafeCell($v), '', '', '']);
                    }
                }
            };

            if ($reportKey !== 'all' && array_key_exists($reportKey, $reportsPayload)) {
                $emitKey($reportKey, $reportsPayload[$reportKey]);
            } else {
                foreach ($reportsPayload as $rKey => $rVal) {
                    if ($rKey === 'generated_at' || $rKey === 'date_range') {
                        continue;
                    }
                    $emitKey($rKey, $rVal);
                }
            }
            fclose($out);
            exit;
        }

        Response::success(['reports' => $reportsPayload]);
    }

    // =========================================================================
    // 12. CUSTOMER MANAGEMENT (DETAILED VIEWS & ACTIONS)
    // =========================================================================
    public function customerDetail(Request $request, array $params): void
    {
        Auth::requirePermission($request, 'customers');
        $customerId = $params['id'] ?? '';

        $user = $this->hydrateCustomerRow($customerId);

        if (!$user) {
            Response::error('Customer not found.', 404);
            return;
        }

        $wallet = $this->db->fetchOne('SELECT * FROM wallets WHERE user_id = :uid', ['uid' => $customerId]);
        if ($wallet) {
            $user['wallet_balance'] = (float)$wallet['balance'];
        }

        $txns = $this->db->fetchAll(
            'SELECT id, type, amount, balance_before, balance_after, category, reference, gateway, status, description, metadata, created_at 
             FROM transactions 
             WHERE user_id = :uid 
             ORDER BY created_at DESC LIMIT 50',
            ['uid' => $customerId]
        );
        foreach ($txns as &$t) {
            $t['amount'] = (float)$t['amount'];
            $t['balance_before'] = (float)($t['balance_before'] ?? 0);
            $t['balance_after'] = (float)($t['balance_after'] ?? 0);
            $t['category'] = $t['category'] ?: 'general';
            if (is_string($t['metadata'] ?? null) && $t['metadata'] !== '') {
                $decodedMeta = json_decode($t['metadata'], true);
                $t['metadata'] = is_array($decodedMeta) ? $decodedMeta : null;
            }
        }

        $verifications = $this->db->fetchAll(
            'SELECT id, type, service_key, search_value, provider, cost, status, reference, slip_type, has_slip, created_at 
             FROM verification_records 
             WHERE user_id = :uid 
             ORDER BY created_at DESC LIMIT 30',
            ['uid' => $customerId]
        );

        $orders = $this->db->fetchAll(
            'SELECT id, service_type, network, phone, plan, amount, status, provider_id, provider_ref, created_at 
             FROM telecom_orders 
             WHERE user_id = :uid 
             ORDER BY created_at DESC LIMIT 30',
            ['uid' => $customerId]
        );

        $kycIdRows = $this->db->fetchAll(
            'SELECT id FROM kyc_submissions WHERE user_id = :uid ORDER BY created_at DESC',
            ['uid' => $customerId]
        );
        $kycSubmissions = [];
        if (!empty($kycIdRows)) {
            $kycIds = array_values(array_filter(array_column($kycIdRows, 'id')));
            if (!empty($kycIds)) {
                $phList = [];
                $kParams = [];
                foreach ($kycIds as $kIdx => $kId) {
                    $phList[] = ':kid_' . $kIdx;
                    $kParams['kid_' . $kIdx] = $kId;
                }
                $kycSubmissions = $this->db->fetchAll(
                    'SELECT * FROM kyc_submissions WHERE id IN (' . implode(', ', $phList) . ')',
                    $kParams
                );
                $kMap = array_flip($kycIds);
                usort($kycSubmissions, static fn($a, $b) => ($kMap[$a['id']] ?? PHP_INT_MAX) <=> ($kMap[$b['id']] ?? PHP_INT_MAX));
                foreach ($kycSubmissions as &$ksRow) {
                    foreach (['nin', 'bvn', 'id_number'] as $idField) {
                        if (!empty($ksRow[$idField]) && is_string($ksRow[$idField])) {
                            $ksRow[$idField] = Security::maskId($ksRow[$idField]);
                        }
                    }
                }
                unset($ksRow);
            }
        }
        $kyc = $kycSubmissions[0] ?? null;

        $supportTickets = $this->db->fetchAll(
            'SELECT id, ticket_number, subject, COALESCE(NULLIF(category, ""), "general") as category, priority, status, created_at, updated_at
             FROM support_tickets
             WHERE user_id = :uid
             ORDER BY updated_at DESC LIMIT 20',
            ['uid' => $customerId]
        );

        $auditLogs = $this->db->fetchAll(
            'SELECT id, user_id, user_email, action, details, ip_address, created_at
             FROM audit_logs
             WHERE user_id = :uid OR details LIKE :uidLike
             ORDER BY created_at DESC LIMIT 25',
            ['uid' => $customerId, 'uidLike' => "%{$customerId}%"]
        );

        $statTotals = $this->db->fetchOne(
            'SELECT
                COALESCE(SUM(CASE WHEN type = "credit" AND status = "successful" THEN amount ELSE 0 END), 0) as total_funded,
                COALESCE(SUM(CASE WHEN type = "debit" AND status = "successful" THEN amount ELSE 0 END), 0) as total_spent,
                COUNT(*) as tx_count
             FROM transactions WHERE user_id = :uid',
            ['uid' => $customerId]
        );

        // True aggregate counts (never capped at LIMIT 30)
        $ordersTotal = (int)($this->db->fetchOne('SELECT COUNT(*) as c FROM telecom_orders WHERE user_id = :uid', ['uid' => $customerId])['c'] ?? 0);
        $verifsTotal = (int)($this->db->fetchOne('SELECT COUNT(*) as c FROM verification_records WHERE user_id = :uid', ['uid' => $customerId])['c'] ?? 0);
        $ticketsTotal = (int)($this->db->fetchOne('SELECT COUNT(*) as c FROM support_tickets WHERE user_id = :uid', ['uid' => $customerId])['c'] ?? 0);
        $modsTotal = 0; $enrolsTotal = 0; $printsTotal = 0; $dvasTotal = 0;
        $virtualAccounts = [];
        try { $modsTotal = (int)($this->db->fetchOne('SELECT COUNT(*) as c FROM modification_requests WHERE user_id = :uid', ['uid' => $customerId])['c'] ?? 0); } catch (Throwable) {}
        try { $enrolsTotal = (int)($this->db->fetchOne('SELECT COUNT(*) as c FROM enrolment_orders WHERE user_id = :uid', ['uid' => $customerId])['c'] ?? 0); } catch (Throwable) {}
        try { $printsTotal = (int)($this->db->fetchOne('SELECT COUNT(*) as c FROM printing_orders WHERE user_id = :uid', ['uid' => $customerId])['c'] ?? 0); } catch (Throwable) {}
        try {
            $virtualAccounts = $this->db->fetchAll('SELECT id, bank_name, account_number, account_name, account_status, assignment_status, provisioning_status, created_at FROM customer_virtual_accounts WHERE user_id = :uid', ['uid' => $customerId]);
            $dvasTotal = count($virtualAccounts);
        } catch (Throwable) {}

        // Mask sensitive NIN / BVN by default; authorized click-to-reveal uses /reveal-identity
        $rawNin = trim((string)($user['nin'] ?? ''));
        $rawBvn = trim((string)($user['bvn'] ?? ''));
        $user['has_nin'] = $rawNin !== '';
        $user['has_bvn'] = $rawBvn !== '';
        $user['nin'] = $rawNin !== '' ? Security::maskId($rawNin) : null;
        $user['bvn'] = $rawBvn !== '' ? Security::maskId($rawBvn) : null;
        $user['nin_masked'] = $user['nin'];
        $user['bvn_masked'] = $user['bvn'];

        Response::success([
            'customer' => $user,
            'user' => $user,
            'wallet' => $wallet,
            'transactions' => $txns,
            'verifications' => $verifications,
            'orders' => $orders,
            'virtual_accounts' => $virtualAccounts,
            'kyc' => $kyc,
            'kyc_submissions' => $kycSubmissions,
            'support_tickets' => $supportTickets,
            'auditLogs' => $auditLogs,
            'stats' => [
                'total_funded' => (float)($statTotals['total_funded'] ?? 0),
                'total_spent' => (float)($statTotals['total_spent'] ?? 0),
                'tx_count' => (int)($statTotals['tx_count'] ?? count($txns)),
                'orders_count' => $ordersTotal,
                'verifications_count' => $verifsTotal,
                'modifications_count' => $modsTotal,
                'enrolments_count' => $enrolsTotal,
                'printing_orders_count' => $printsTotal,
                'dva_count' => $dvasTotal,
                'tickets_count' => $ticketsTotal,
            ],
        ]);
    }

    public function revealCustomerIdentity(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'customers');
        $customerId = trim((string)($params['id'] ?? ''));
        $field = strtolower(trim((string)$request->input('field', 'both')));
        $reason = trim((string)$request->input('reason', 'Authorized customer verification review'));
        if ($customerId === '' || !in_array($field, ['nin', 'bvn', 'both'], true)) {
            Response::error('Customer ID and valid field (nin|bvn|both) are required.', 422);
            return;
        }
        $row = $this->db->fetchOne('SELECT nin, bvn FROM user_profiles WHERE user_id = :uid LIMIT 1', ['uid' => $customerId]);
        if (!$row) {
            Response::error('Customer identity profile not found.', 404);
            return;
        }
        $data = [];
        if ($field === 'nin' || $field === 'both') $data['nin'] = $row['nin'] ?? null;
        if ($field === 'bvn' || $field === 'both') $data['bvn'] = $row['bvn'] ?? null;

        // Immutable audit record — NEVER log raw NIN/BVN values
        $this->recordAdminAudit($admin, 'CUSTOMER_IDENTITY_REVEALED', [
            'customer_id' => $customerId,
            'field' => $field,
            'reason' => substr($reason, 0, 200),
        ], $request, 'user_profile', $customerId);

        FootprintService::record(
            'admin',
            'CUSTOMER_IDENTITY_REVEALED',
            $admin,
            'customer_management',
            $customerId,
            null,
            'successful',
            0,
            null,
            ['field' => $field, 'reason' => substr($reason, 0, 120)],
            $request->getIp()
        );

        Response::success($data, 'Identity field revealed and audit-logged.');
    }

    public function updateCustomer(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'customers');
        $customerId = $params['id'] ?? '';
        $body = $request->getBody();

        $existing = $this->db->fetchOne('SELECT * FROM users WHERE id = :id', ['id' => $customerId]);
        if (!$existing) {
            Response::error('Customer not found.', 404);
            return;
        }
        $existingRoleCheck = DashboardConfigService::normalizeRole((string)($existing['role'] ?? 'customer'));
        if (Auth::isConsoleRole($existingRoleCheck) && $admin['role'] !== 'superadmin') {
            Response::forbidden('Only a Super Admin can modify internal staff or administrator accounts.');
        }

        $fullName = isset($body['full_name']) ? trim((string)$body['full_name']) : null;
        $email = isset($body['email']) ? strtolower(trim((string)$body['email'])) : null;
        $phoneNumber = isset($body['phone_number']) ? trim((string)$body['phone_number']) : null;
        $tier = isset($body['tier']) ? max(1, min(3, (int)$body['tier'])) : null;
        $kycStatus = isset($body['kyc_status']) ? strtolower(trim((string)$body['kyc_status'])) : null;
        $status = isset($body['status']) ? strtolower(trim((string)$body['status'])) : null;
        $newPassword = isset($body['new_password']) ? (string)$body['new_password'] : '';
        $requestedRole = isset($body['role']) ? strtolower(trim((string)$body['role'])) : null;
        $requestedDashboard = isset($body['assigned_dashboard']) ? strtolower(trim((string)$body['assigned_dashboard'])) : null;

        $address = $body['address'] ?? $body['residential_address'] ?? null;
        $state = $body['state'] ?? null;
        $lga = $body['lga'] ?? null;
        $dob = $body['date_of_birth'] ?? $body['dob'] ?? null;
        $rawNinInput = isset($body['nin']) ? trim((string)$body['nin']) : null;
        $rawBvnInput = isset($body['bvn']) ? trim((string)$body['bvn']) : null;
        $nin = ($rawNinInput !== null && $rawNinInput !== '' && !str_contains($rawNinInput, '*'))
            ? (preg_match('/^\d{11}$/', preg_replace('/\D/', '', $rawNinInput)) ? preg_replace('/\D/', '', $rawNinInput) : null)
            : null;
        $bvn = ($rawBvnInput !== null && $rawBvnInput !== '' && !str_contains($rawBvnInput, '*'))
            ? (preg_match('/^\d{11}$/', preg_replace('/\D/', '', $rawBvnInput)) ? preg_replace('/\D/', '', $rawBvnInput) : null)
            : null;
        $bio = $body['bio'] ?? null;

        $updates = [];
        $paramsDb = ['id' => $customerId];

        $existingRoleNorm = DashboardConfigService::normalizeRole((string)$existing['role']);
        if ($requestedRole !== null && $requestedRole !== '' && $requestedRole !== $existingRoleNorm) {
            if (!in_array($requestedRole, DashboardConfigService::ALL_ROLES, true)) {
                Response::error('Invalid role specified.', 422);
            }
            if ((Auth::isConsoleRole($existingRoleNorm) || Auth::isConsoleRole($requestedRole)) && $admin['role'] !== 'superadmin') {
                Response::forbidden('Only a Super Admin can assign or modify internal staff or administrator roles.');
            }
            if ($customerId === $admin['id'] && $existingRoleNorm === 'superadmin' && $requestedRole !== 'superadmin') {
                Response::forbidden('You cannot demote your own Super Admin account.');
            }
            if ($existingRoleNorm === 'superadmin' && $requestedRole !== 'superadmin') {
                $activeSupers = $this->db->fetchOne('SELECT COUNT(*) AS cnt FROM users WHERE role = "superadmin" AND status = "active" AND id != :id', ['id' => $customerId]);
                if ((int)($activeSupers['cnt'] ?? 0) < 1) {
                    Response::forbidden('At least one active Super Admin account must remain on the platform.');
                }
            }
            $updates[] = 'role = :roleVal';
            $paramsDb['roleVal'] = $requestedRole;
            if ($requestedDashboard === null || $requestedDashboard === '') {
                $requestedDashboard = DashboardConfigService::normalizeDashboardKey(null, $requestedRole);
            }
            if ($requestedRole === 'superadmin') {
                $updates[] = 'assigned_permissions = :permsVal';
                $paramsDb['permsVal'] = json_encode(['*']);
            } elseif (Auth::isConsoleRole($requestedRole)) {
                $updates[] = 'assigned_permissions = :permsVal';
                $paramsDb['permsVal'] = json_encode(DashboardConfigService::getDefaultPermissionsForRole($requestedRole));
            } else {
                $updates[] = 'assigned_permissions = :permsVal';
                $paramsDb['permsVal'] = json_encode([]);
            }
        }

        if ($requestedDashboard !== null && $requestedDashboard !== '') {
            if ($admin['role'] !== 'superadmin') {
                Response::forbidden('Only a Super Admin can change assigned dashboards.');
            }
            if (!in_array($requestedDashboard, DashboardConfigService::DASHBOARD_KEYS, true)) {
                Response::error('Invalid assigned dashboard.', 422);
            }
            $updates[] = 'assigned_dashboard = :dashVal';
            $paramsDb['dashVal'] = $requestedDashboard;
        }

        if ($fullName !== null && $fullName !== '') {
            $updates[] = 'full_name = :fn';
            $paramsDb['fn'] = $fullName;
        }
        if ($email !== null && $email !== '' && $email !== strtolower((string)$existing['email'])) {
            if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
                Response::error('Invalid email address format.', 422);
            }
            $dup = $this->db->fetchOne('SELECT id FROM users WHERE LOWER(email) = :e AND id != :id', ['e' => $email, 'id' => $customerId]);
            if ($dup) {
                Response::error('Another account already uses this email address.', 409);
            }
            $updates[] = 'email = :em';
            $paramsDb['em'] = $email;
        }
        if ($phoneNumber !== null && $phoneNumber !== '') {
            $phoneNorm = ReferralEngineService::normalizePhone($phoneNumber);
            if ($phoneNorm !== '') {
                $dupPhone = $this->db->fetchOne(
                    'SELECT id FROM users WHERE (phone_number = :p OR phone_normalized = :pn) AND id != :id',
                    ['p' => $phoneNumber, 'pn' => $phoneNorm, 'id' => $customerId]
                );
                if ($dupPhone) {
                    Response::error('Another account already uses this phone number.', 409);
                }
            }
            $updates[] = 'phone_number = :pn';
            $paramsDb['pn'] = $phoneNumber;
            $updates[] = 'phone_normalized = :pnorm';
            $paramsDb['pnorm'] = $phoneNorm ?: null;
        }
        if ($tier !== null) {
            $updates[] = 'tier = :tr';
            $paramsDb['tr'] = $tier;
        }
        if ($kycStatus !== null && in_array($kycStatus, ['unverified', 'pending', 'verified', 'approved', 'rejected'], true)) {
            $updates[] = 'kyc_status = :ks';
            $paramsDb['ks'] = ($kycStatus === 'approved') ? 'verified' : $kycStatus;
        }
        if ($status !== null && in_array($status, ['active', 'suspended'], true)) {
            $updates[] = 'status = :st';
            $paramsDb['st'] = $status;
        }
        if ($newPassword !== '') {
            if ($admin['role'] !== 'superadmin') {
                Response::forbidden('Restricted action. Only a Super Admin can reset another user password.');
            }
            if ($existingRoleNorm === 'superadmin') {
                Response::forbidden('Super Admin accounts are protected against administrative password resets.');
            }
            if (strlen($newPassword) < 8) {
                Response::error('New password must be at least 8 characters long.', 422);
            }
            $updates[] = 'password_hash = :ph';
            $paramsDb['ph'] = Security::hashPassword($newPassword);
            $updates[] = 'must_change_password = 1';
            $updates[] = 'password_reset_required_at = NOW()';
            $updates[] = 'password_reset_by = :prby';
            $paramsDb['prby'] = $admin['id'];
        }

        if ($nin !== null && $nin !== '' && !preg_match('/^\d{11}$/', $nin)) {
            Response::error('NIN must be exactly 11 numeric digits.', 422);
        }
        if ($bvn !== null && $bvn !== '' && !preg_match('/^\d{11}$/', $bvn)) {
            Response::error('BVN must be exactly 11 numeric digits.', 422);
        }

        if (!empty($updates)) {
            $updates[] = 'updated_at = NOW()';
            $sql = 'UPDATE users SET ' . implode(', ', $updates) . ' WHERE id = :id';
            try {
                $this->db->execute($sql, $paramsDb);
            } catch (Throwable) {
                // Fallback if additive columns have not yet synced
                $fallbackUpdates = array_values(array_filter(
                    $updates,
                    static fn($u) => !str_starts_with($u, 'must_change_password')
                        && !str_starts_with($u, 'password_reset_required_at')
                        && !str_starts_with($u, 'password_reset_by')
                ));
                unset($paramsDb['prby']);
                $this->db->execute('UPDATE users SET ' . implode(', ', $fallbackUpdates) . ' WHERE id = :id', $paramsDb);
            }
            if ($tier !== null) {
                try {
                    $this->db->execute('UPDATE users SET kyc_level = :kl WHERE id = :id', ['kl' => $tier, 'id' => $customerId]);
                } catch (Throwable) {
                }
            }
            if ($newPassword !== '') {
                $this->clearUserRecoveryState((string)$existing['email'], (string)($existing['phone_number'] ?? ''));
            }
            if ($status === 'suspended' || $newPassword !== '' || isset($paramsDb['roleVal']) || isset($paramsDb['dashVal'])) {
                Auth::revokeAllUserSessions($customerId, $status === 'suspended' ? 'account_suspended' : ($newPassword !== '' ? 'superadmin_password_reset' : 'admin_account_security_update'), true);
            }
        }

        // Update user_profiles if any profile/KYC fields provided
        if ($address !== null || $state !== null || $lga !== null || $dob !== null || $nin !== null || $bvn !== null || $bio !== null) {
            $existingProfile = $this->db->fetchOne('SELECT * FROM user_profiles WHERE user_id = :uid', ['uid' => $customerId]);
            $pAddr = $address !== null ? trim((string)$address) : ($existingProfile['address'] ?? null);
            $pState = $state !== null ? trim((string)$state) : ($existingProfile['state'] ?? null);
            $pLga = $lga !== null ? trim((string)$lga) : ($existingProfile['lga'] ?? null);
            $pDob = $dob !== null ? (trim((string)$dob) ?: null) : ($existingProfile['date_of_birth'] ?? null);
            $pNin = $nin !== null ? ($nin ?: null) : ($existingProfile['nin'] ?? null);
            $pBvn = $bvn !== null ? ($bvn ?: null) : ($existingProfile['bvn'] ?? null);
            $pBio = $bio !== null ? trim((string)$bio) : ($existingProfile['bio'] ?? null);

            try {
                $this->db->execute(
                    'INSERT INTO user_profiles (user_id, nin, bvn, address, state, lga, bio, date_of_birth, created_at, updated_at)
                     VALUES (:uid, :nin, :bvn, :addr, :st, :lga, :bio, :dob, NOW(), NOW())
                     ON DUPLICATE KEY UPDATE nin = :nin2, bvn = :bvn2, address = :addr2, state = :st2, lga = :lga2, bio = :bio2, date_of_birth = :dob2, updated_at = NOW()',
                    [
                        'uid' => $customerId,
                        'nin' => $pNin, 'bvn' => $pBvn, 'addr' => $pAddr, 'st' => $pState, 'lga' => $pLga, 'bio' => $pBio, 'dob' => $pDob,
                        'nin2' => $pNin, 'bvn2' => $pBvn, 'addr2' => $pAddr, 'st2' => $pState, 'lga2' => $pLga, 'bio2' => $pBio, 'dob2' => $pDob,
                    ]
                );
            } catch (Throwable) {
                $this->db->execute(
                    'INSERT INTO user_profiles (user_id, nin, bvn, address, state, lga, bio, created_at, updated_at)
                     VALUES (:uid, :nin, :bvn, :addr, :st, :lga, :bio, NOW(), NOW())
                     ON DUPLICATE KEY UPDATE nin = :nin2, bvn = :bvn2, address = :addr2, state = :st2, lga = :lga2, bio = :bio2, updated_at = NOW()',
                    [
                        'uid' => $customerId,
                        'nin' => $pNin, 'bvn' => $pBvn, 'addr' => $pAddr, 'st' => $pState, 'lga' => $pLga, 'bio' => $pBio,
                        'nin2' => $pNin, 'bvn2' => $pBvn, 'addr2' => $pAddr, 'st2' => $pState, 'lga2' => $pLga, 'bio2' => $pBio,
                    ]
                );
            }
        }

        if ($newPassword !== '') {
            $this->dispatchPasswordResetAlerts(
                $existing,
                'temporary_password',
                null,
                null,
                'Updated by Super Administrator via Account Profile',
                $admin
            );
        }

        $this->recordAdminAudit($admin, $newPassword !== '' ? 'SUPERADMIN_PASSWORD_RESET' : 'CUSTOMER_UPDATED', [
            'customer_id' => $customerId,
            'target_user_id' => $customerId,
            'target_user_email' => $existing['email'] ?? null,
            'target_role' => $existingRoleNorm,
            'password_changed' => ($newPassword !== ''),
            'must_change_password' => ($newPassword !== ''),
            'sessions_revoked' => ($newPassword !== ''),
            'fields' => array_keys($body),
            'previous_value' => [
                'full_name' => $existing['full_name'] ?? null,
                'email' => $existing['email'] ?? null,
                'role' => $existing['role'] ?? null,
                'assigned_dashboard' => $existing['assigned_dashboard'] ?? null,
                'status' => $existing['status'] ?? null,
                'tier' => $existing['tier'] ?? null,
                'kyc_status' => $existing['kyc_status'] ?? null,
            ],
            'new_value' => [
                'full_name' => $paramsDb['fn'] ?? ($existing['full_name'] ?? null),
                'email' => $paramsDb['em'] ?? ($existing['email'] ?? null),
                'role' => $paramsDb['roleVal'] ?? ($existing['role'] ?? null),
                'assigned_dashboard' => $paramsDb['dashVal'] ?? ($existing['assigned_dashboard'] ?? null),
                'status' => $paramsDb['st'] ?? ($existing['status'] ?? null),
                'tier' => $paramsDb['tr'] ?? ($existing['tier'] ?? null),
                'kyc_status' => $paramsDb['ks'] ?? ($existing['kyc_status'] ?? null),
            ],
        ], $request, 'user', $customerId);

        $updated = $this->hydrateCustomerRow($customerId);
        Response::success(['customer' => $updated], 'Customer account updated successfully');
    }

    private function clearUserRecoveryState(string $email, string $phone = ''): void
    {
        $cleanEmail = strtolower(trim($email));
        try {
            $this->db->execute('UPDATE password_resets SET is_used = 1 WHERE LOWER(email) = LOWER(:email) AND is_used = 0', ['email' => $cleanEmail]);
        } catch (Throwable) {
        }
        try {
            $this->db->execute('DELETE FROM login_attempts WHERE LOWER(identifier) = LOWER(:ident)', ['ident' => substr($cleanEmail, 0, 190)]);
            if (trim($phone) !== '') {
                $this->db->execute('DELETE FROM login_attempts WHERE LOWER(identifier) = LOWER(:ident)', ['ident' => substr(strtolower(trim($phone)), 0, 190)]);
            }
        } catch (Throwable) {
        }
    }

    private function generateSecureTemporaryPassword(int $length = 14): string
    {
        $upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
        $lower = 'abcdefghjkmnpqrstuvwxyz';
        $digits = '23456789';
        $symbols = '@#$%&*!?';
        $all = $upper . $lower . $digits . $symbols;

        $chars = [
            $upper[random_int(0, strlen($upper) - 1)],
            $lower[random_int(0, strlen($lower) - 1)],
            $digits[random_int(0, strlen($digits) - 1)],
            $symbols[random_int(0, strlen($symbols) - 1)],
        ];
        for ($i = count($chars); $i < max(12, $length); $i++) {
            $chars[] = $all[random_int(0, strlen($all) - 1)];
        }
        // Cryptographic Fisher-Yates shuffle
        for ($i = count($chars) - 1; $i > 0; $i--) {
            $j = random_int(0, $i);
            [$chars[$i], $chars[$j]] = [$chars[$j], $chars[$i]];
        }
        return implode('', $chars);
    }

    private function dispatchPasswordResetAlerts(
        array $targetUser,
        string $mode,
        ?string $resetUrl,
        ?string $otpCode,
        string $reason,
        array $initiator
    ): bool {
        $targetId = (string)($targetUser['id'] ?? '');
        $targetEmail = strtolower(trim((string)($targetUser['email'] ?? '')));
        $targetName = (string)($targetUser['full_name'] ?? 'User');
        $initiatorEmail = (string)($initiator['email'] ?? 'Super Admin');

        $notifTitle = $mode === 'reset_link'
            ? 'Password Recovery Link Issued'
            : 'Account Password Reset by Super Admin';
        $notifMsg = $mode === 'reset_link'
            ? "A Super Administrator ({$initiatorEmail}) issued a single-use password recovery link for your account and signed out prior active sessions. Reason: {$reason}."
            : "A Super Administrator ({$initiatorEmail}) reset your account password with a temporary credential and signed out all prior active sessions. You will be required to set a new private password on next sign-in.";

        try {
            $this->db->execute(
                'INSERT INTO notifications (id, user_id, title, message, type, is_read, created_at)
                 VALUES (:id, :uid, :title, :msg, "alert", 0, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'uid' => $targetId,
                    'title' => $notifTitle,
                    'msg' => $notifMsg,
                ]
            );
        } catch (Throwable) {
        }

        if ($targetEmail === '') {
            return false;
        }
        try {
            $mailer = new MailService();
            $mailRes = $mailer->sendSuperAdminPasswordResetEmail(
                $targetEmail,
                $targetName,
                $mode,
                $resetUrl,
                $otpCode,
                $reason,
                60
            );
            return !empty($mailRes['sent']);
        } catch (Throwable) {
            return false;
        }
    }

    /**
     * POST /api/admin/users/:id/reset-password
     * POST /api/admin/customers/:id/reset-password
     * POST /api/admin/staff/:id/reset-password
     *
     * Authorizes ONLY Super Admin to recover/reset another user's password (including Admin accounts).
     * Never retrieves or exposes existing plaintext passwords.
     */
    public function superAdminResetUserPassword(Request $request, array $params): void
    {
        $super = Auth::requireSuperAdmin($request);
        $targetId = trim((string)($params['id'] ?? ''));
        if ($targetId === '') {
            Response::error('Target user ID is required.', 422);
            return;
        }

        $target = $this->db->fetchOne(
            'SELECT id, email, full_name, phone_number, role, assigned_dashboard, status
             FROM users WHERE id = :id LIMIT 1',
            ['id' => $targetId]
        );
        if (!$target) {
            Response::error('Target user account not found.', 404);
            return;
        }

        $targetRole = DashboardConfigService::normalizeRole((string)($target['role'] ?? 'customer'));
        if ($targetId === (string)$super['id']) {
            Response::forbidden('You cannot run administrative password recovery on your own Super Admin account. Use Security Settings to update your password.');
            return;
        }
        if ($targetRole === 'superadmin') {
            Response::forbidden('Super Admin accounts are strictly protected against administrative password resets by another user.');
            return;
        }
        if ($targetRole === 'ai_employee') {
            Response::forbidden('AI workforce accounts do not support interactive password login.');
            return;
        }
        try {
            $aiReg = $this->db->fetchOne(
                'SELECT id FROM hacos_ai_identity_registry WHERE LOWER(employee_code) = :ec LIMIT 1',
                ['ec' => strtolower((string)$target['email'])]
            );
            if ($aiReg) {
                Response::forbidden('AI workforce accounts do not support interactive password login.');
                return;
            }
        } catch (Throwable) {
        }

        $targetStatus = strtolower(trim((string)($target['status'] ?? 'active')));
        if ($targetStatus !== 'active') {
            Response::error('This account is currently suspended or inactive. Reactivate the account before initiating password recovery.', 409);
            return;
        }

        $confirmReset = filter_var($request->input('confirm_reset', false), FILTER_VALIDATE_BOOLEAN);
        if (!$confirmReset) {
            Response::error('Explicit confirmation is required before resetting another user\'s password.', 422);
            return;
        }

        $reason = trim((string)$request->input('reason', ''));
        if (strlen($reason) < 5) {
            Response::error('Please provide an administrative audit reason (at least 5 characters).', 422);
            return;
        }

        $mode = strtolower(trim((string)$request->input('mode', 'temporary_password')));
        if (!in_array($mode, ['temporary_password', 'reset_link'], true)) {
            Response::error('Invalid reset mode. Choose temporary_password or reset_link.', 422);
            return;
        }

        $targetEmail = strtolower(trim((string)$target['email']));
        $ip = $request->getIp();

        if ($mode === 'reset_link') {
            $rawToken = bin2hex(random_bytes(32));
            $otpCode = str_pad((string)random_int(100000, 999999), 6, '0', STR_PAD_LEFT);
            $tokenHash = hash('sha256', $rawToken);
            $otpHash = password_hash($otpCode, PASSWORD_BCRYPT, ['cost' => 10]);

            $this->clearUserRecoveryState($targetEmail, (string)($target['phone_number'] ?? ''));

            try {
                $this->db->execute(
                    'INSERT INTO password_resets
                     (id, email, otp_code, otp_hash, token, token_hash, otp_verified, otp_verified_at, attempts, max_attempts, delivery_channel, initiated_by_user_id, reset_mode, delivered_at, is_used, expires_at, created_at)
                     VALUES
                     (:id, :email, "******", :oh, "", :th, 1, NOW(), 0, 5, "superadmin_reset", :by, "reset_link", NOW(), 0, DATE_ADD(NOW(), INTERVAL 60 MINUTE), NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'email' => $targetEmail,
                        'oh' => $otpHash,
                        'th' => $tokenHash,
                        'by' => $super['id'],
                    ]
                );
            } catch (Throwable) {
                $this->db->execute(
                    'INSERT INTO password_resets
                     (id, email, otp_code, otp_hash, token, token_hash, otp_verified, otp_verified_at, attempts, max_attempts, delivery_channel, delivered_at, is_used, expires_at, created_at)
                     VALUES
                     (:id, :email, "******", :oh, "", :th, 1, NOW(), 0, 5, "superadmin_reset", NOW(), 0, DATE_ADD(NOW(), INTERVAL 60 MINUTE), NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'email' => $targetEmail,
                        'oh' => $otpHash,
                        'th' => $tokenHash,
                    ]
                );
            }

            try {
                $this->db->execute(
                    'UPDATE users SET password_reset_required_at = NOW(), password_reset_by = :by, updated_at = NOW() WHERE id = :id',
                    ['by' => $super['id'], 'id' => $targetId]
                );
            } catch (Throwable) {
            }

            Auth::revokeAllUserSessions($targetId, 'superadmin_password_reset_link', true);

            $cfg = require __DIR__ . '/../config/config.php';
            $baseUrl = rtrim((string)($cfg['app']['url'] ?? 'https://hambaktech.com.ng'), '/');
            $resetUrl = $baseUrl . '/#reset-password?token=' . rawurlencode($rawToken) . '&email=' . rawurlencode($targetEmail);

            $emailSent = $this->dispatchPasswordResetAlerts($target, 'reset_link', $resetUrl, $otpCode, $reason, $super);

            $this->recordAdminAudit($super, 'SUPERADMIN_PASSWORD_RESET_LINK_ISSUED', [
                'target_user_id' => $targetId,
                'target_user_email' => $targetEmail,
                'target_role' => $targetRole,
                'mode' => 'reset_link',
                'reason' => $reason,
                'expires_in_minutes' => 60,
                'sessions_revoked' => true,
                'email_dispatched' => $emailSent,
                'ip_address' => $ip,
            ], $request, 'user', $targetId);

            FootprintService::record(
                'security',
                'SUPERADMIN_PASSWORD_RESET_LINK_ISSUED',
                ['id' => $super['id'], 'email' => $super['email'], 'full_name' => $super['full_name'] ?? 'Super Admin'],
                $targetRole,
                $targetId,
                null,
                'successful',
                null,
                null,
                ['target_email' => $targetEmail, 'reason' => $reason, 'sessions_revoked' => true],
                $ip
            );

            Response::success([
                'mode' => 'reset_link',
                'target_user' => [
                    'id' => $targetId,
                    'email' => $targetEmail,
                    'full_name' => $target['full_name'],
                    'role' => $targetRole,
                ],
                'expires_in_minutes' => 60,
                'sessions_revoked' => true,
                'email_dispatched' => $emailSent,
                'reset_url' => $resetUrl,
                'recovery_code' => $otpCode,
            ], "Single-use password recovery link generated for {$target['full_name']} and all active sessions revoked.");
            return;
        }

        // Mode: temporary_password
        $suppliedTemp = (string)$request->input('temporary_password', $request->input('new_password', ''));
        $generateRandom = filter_var($request->input('generate_random', $suppliedTemp === ''), FILTER_VALIDATE_BOOLEAN);
        $requireChange = filter_var($request->input('require_password_change', true), FILTER_VALIDATE_BOOLEAN);

        $wasAutoGenerated = false;
        if ($suppliedTemp === '' || $generateRandom) {
            $plainTemp = $this->generateSecureTemporaryPassword(14);
            $wasAutoGenerated = true;
        } else {
            if (strlen($suppliedTemp) < 8) {
                Response::error('Temporary password must be at least 8 characters long.', 422);
                return;
            }
            $plainTemp = $suppliedTemp;
        }

        $newHash = Security::hashPassword($plainTemp);
        $resetReqAt = $requireChange ? date('Y-m-d H:i:s') : null;
        try {
            $this->db->execute(
                'UPDATE users
                 SET password_hash = :ph,
                     must_change_password = :mcp,
                     password_reset_required_at = :reqAt,
                     password_reset_by = :by,
                     updated_at = NOW()
                 WHERE id = :id',
                [
                    'ph' => $newHash,
                    'mcp' => $requireChange ? 1 : 0,
                    'reqAt' => $resetReqAt,
                    'by' => $super['id'],
                    'id' => $targetId,
                ]
            );
        } catch (Throwable) {
            $this->db->execute(
                'UPDATE users SET password_hash = :ph, updated_at = NOW() WHERE id = :id',
                ['ph' => $newHash, 'id' => $targetId]
            );
        }

        $this->clearUserRecoveryState($targetEmail, (string)($target['phone_number'] ?? ''));
        Auth::revokeAllUserSessions($targetId, 'superadmin_password_reset', true);
        $emailSent = $this->dispatchPasswordResetAlerts($target, 'temporary_password', null, null, $reason, $super);

        $this->recordAdminAudit($super, 'SUPERADMIN_PASSWORD_RESET', [
            'target_user_id' => $targetId,
            'target_user_email' => $targetEmail,
            'target_role' => $targetRole,
            'mode' => 'temporary_password',
            'auto_generated' => $wasAutoGenerated,
            'must_change_password' => $requireChange,
            'reason' => $reason,
            'sessions_revoked' => true,
            'email_dispatched' => $emailSent,
            'ip_address' => $ip,
        ], $request, 'user', $targetId);

        FootprintService::record(
            'security',
            'SUPERADMIN_PASSWORD_RESET',
            ['id' => $super['id'], 'email' => $super['email'], 'full_name' => $super['full_name'] ?? 'Super Admin'],
            $targetRole,
            $targetId,
            null,
            'successful',
            null,
            null,
            ['target_email' => $targetEmail, 'reason' => $reason, 'must_change_password' => $requireChange, 'sessions_revoked' => true],
            $ip
        );

        Response::success([
            'mode' => 'temporary_password',
            'target_user' => [
                'id' => $targetId,
                'email' => $targetEmail,
                'full_name' => $target['full_name'],
                'role' => $targetRole,
                'must_change_password' => $requireChange,
            ],
            'temporary_password' => $wasAutoGenerated ? $plainTemp : null,
            'temporary_password_issued' => true,
            'must_change_password' => $requireChange,
            'sessions_revoked' => true,
            'email_dispatched' => $emailSent,
        ], "Password reset completed for {$target['full_name']} ({$targetRole}). All active sessions were revoked.");
    }

    public function deleteCustomer(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'customers');
        $customerId = trim((string)($params['id'] ?? ''));

        if (empty($customerId)) {
            Response::error('Customer ID is required.', 422);
        }

        if ($customerId === $admin['id']) {
            Response::error('You cannot archive your own active administrator session account.', 403);
        }

        $target = $this->db->fetchOne('SELECT u.*, COALESCE(w.balance, u.wallet_balance, 0) as live_balance FROM users u LEFT JOIN wallets w ON w.user_id = u.id WHERE u.id = :id', ['id' => $customerId]);
        if (!$target) {
            Response::error('Customer account not found.', 404);
        }

        if (in_array(strtolower((string)$target['role']), ['superadmin', 'admin'], true)) {
            Response::error('Administrator accounts cannot be archived from Customer Management.', 403);
        }

        $balance = (float)($target['live_balance'] ?? 0);
        if ($balance > 0) {
            Response::error('Customer has a positive wallet balance of ₦' . number_format($balance, 2) . '. Financial records cannot be erased — reconcile and settle the wallet through Treasury before archiving.', 409);
        }

        // Controlled deactivation/archival: NEVER permanently erase financial, KYC, payment, or ledger history
        $this->db->withTransaction(function (Database $db) use ($customerId) {
            $db->execute(
                'UPDATE users SET status = "suspended", token_version = COALESCE(token_version, 0) + 1, updated_at = NOW() WHERE id = :uid',
                ['uid' => $customerId]
            );
            try {
                $db->execute('DELETE FROM user_sessions WHERE user_id = :uid', ['uid' => $customerId]);
            } catch (Throwable) {
            }
        });

        $this->recordAdminAudit($admin, 'CUSTOMER_ARCHIVED', [
            'archived_id' => $customerId,
            'archived_email' => $target['email'] ?? null,
            'archived_name' => $target['full_name'] ?? null,
            'balance_at_archive' => $balance,
            'financial_records_preserved' => true,
        ], $request, 'user', $customerId);

        FootprintService::record(
            'admin',
            'CUSTOMER_ARCHIVED',
            $admin,
            'customer_management',
            $customerId,
            null,
            'successful',
            $balance,
            null,
            ['archived_email' => $target['email'], 'financial_records_preserved' => true],
            $request->getIp()
        );

        Response::success([
            'archived_id' => $customerId,
            'deleted_id' => $customerId,
            'status' => 'suspended',
            'financial_records_preserved' => true,
        ], "Customer account {$target['email']} deactivated and archived. All financial, ledger, KYC, and transaction records were preserved.");
    }

    public function customerWalletAdjust(Request $request, array $params): void
    {
        $routeId = isset($params['id']) && trim((string)$params['id']) !== '' ? trim((string)$params['id']) : null;
        $this->executeAdminWalletAdjustment($request, $routeId);
    }

    public function reviewCustomerKyc(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'kyc');
        $customerId = $params['id'] ?? '';
        $status = strtolower(trim((string)$request->input('status', 'verified')));
        $tier = max(1, min(3, (int)$request->input('tier', $status === 'verified' ? 2 : 1)));
        $notes = trim((string)($request->input('review_notes') ?? $request->input('notes', 'Reviewed by compliance administrator')));

        if (!in_array($status, ['verified', 'rejected', 'pending'], true)) {
            Response::error('Invalid KYC decision status.', 422);
        }

        $existing = $this->db->fetchOne('SELECT id, email, full_name FROM users WHERE id = :id', ['id' => $customerId]);
        if (!$existing) {
            Response::error('Customer account not found.', 404);
        }

        $this->db->execute(
            'UPDATE users SET kyc_status = :ks, tier = :tier, updated_at = NOW() WHERE id = :id',
            ['ks' => $status, 'tier' => $tier, 'id' => $customerId]
        );
        try {
            $this->db->execute('UPDATE users SET kyc_level = :kl WHERE id = :id', ['kl' => $tier, 'id' => $customerId]);
        } catch (Throwable) {
        }

        $this->db->execute(
            'UPDATE kyc_submissions SET status = :ks, review_notes = :notes, reviewed_by = :adm, reviewed_at = NOW() WHERE user_id = :id',
            ['ks' => $status, 'notes' => $notes, 'adm' => $admin['email'], 'id' => $customerId]
        );

        $this->db->execute(
            'INSERT INTO notifications (id, user_id, title, message, type, is_read, created_at)
             VALUES (:id, :uid, :title, :msg, :type, 0, NOW())',
            [
                'id' => Security::generateUuid(),
                'uid' => $customerId,
                'title' => $status === 'verified' ? 'Identity & KYC Approved' : 'KYC Verification Update',
                'msg' => $status === 'verified'
                    ? "Your Level {$tier} KYC verification has been approved. Notes: {$notes}"
                    : "Your KYC status was updated to {$status}. Notes: {$notes}",
                'type' => $status === 'verified' ? 'success' : 'warning',
            ]
        );

        try {
            if (!empty($existing['email'])) {
                $mailer = new MailService();
                $safeName = htmlspecialchars((string)($existing['full_name'] ?: 'Customer'), ENT_QUOTES, 'UTF-8');
                $safeNotes = htmlspecialchars($notes, ENT_QUOTES, 'UTF-8');
                $subject = $status === 'verified' ? "KYC Tier {$tier} Approved — HAMBAKTECH" : 'KYC Verification Update — HAMBAKTECH';
                $color = $status === 'verified' ? '#059669' : '#d97706';
                $html = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                    . "<h2 style='margin:0 0 12px;color:{$color};'>" . ($status === 'verified' ? "KYC Level {$tier} Approved" : 'KYC Status Updated: ' . strtoupper($status)) . "</h2>"
                    . "<p style='color:#334155;'>Hello <strong>{$safeName}</strong>,</p>"
                    . "<p style='color:#334155;'>" . ($status === 'verified' ? "Your Identity & KYC verification has been approved and your account is active at Level {$tier}." : "Your KYC status has been updated to <strong>" . strtoupper($status) . "</strong>.") . "</p>"
                    . "<p style='color:#475569;font-size:13px;'><strong>Reviewer Notes:</strong> {$safeNotes}</p></div>";
                $mailer->send((string)$existing['email'], (string)($existing['full_name'] ?: 'Customer'), $subject, $html, null, MailService::NOTIFICATION_OPTIONS + ['audit_action' => 'KYC_DECISION_EMAIL']);
            }
        } catch (Throwable) {
        }

        $this->recordAdminAudit($admin, 'ADMIN_CUSTOMER_KYC_REVIEWED', [
            'customer_id' => $customerId,
            'status' => $status,
            'tier' => $tier,
            'notes' => $notes,
        ], $request);

        $updated = $this->hydrateCustomerRow($customerId);
        Response::success(['customer' => $updated], "Customer KYC status updated to {$status}");
    }

    public function notifyCustomer(Request $request, array $params): void
    {
        Auth::requirePermission($request, 'customers');
        $customerId = $params['id'] ?? '';
        $title = trim((string)$request->input('title', 'Administrative Notice'));
        $message = trim((string)$request->input('message', ''));
        $type = (string)$request->input('type', 'info');

        if (empty($message)) {
            Response::error('Notification message is required.', 422);
            return;
        }

        $this->db->execute(
            'INSERT INTO notifications (id, user_id, title, message, type, is_read, created_at)
             VALUES (:id, :uid, :title, :msg, :type, 0, NOW())',
            [
                'id' => Security::generateUuid(),
                'uid' => $customerId,
                'title' => $title,
                'msg' => $message,
                'type' => $type,
            ]
        );

        Response::success(null, 'Notification delivered to customer account.');
    }

    // =========================================================================
    // 13. CORE SERVICES & PRICING
    // =========================================================================
    public function services(Request $request): void
    {
        Auth::requirePermission($request, 'services');

        // 1. Fetch system pricing & routing settings
        $settingsRows = $this->db->fetchAll('SELECT setting_key, setting_value FROM system_settings WHERE category IN ("pricing", "payment", "general", "telecom", "identity", "providers")');
        $settings = [
            'nin_fee' => 200,
            'bvn_fee' => 250,
            'mtn_sme_1gb' => 270,
            'airtel_1gb' => 290,
            'glo_1gb' => 260,
            'nine_mobile_1gb' => 250,
            'airtime_discount_percent' => \HambakTech\Controllers\TelecomController::readAirtimeDiscountPercent($this->db),
            'data_default_markup_percent' => 15,
            'active_verification_provider' => '2sureverify',
            'bvn_primary_provider' => '2sureverify',
            'bvn_fallback_provider' => 'veripine',
            'bvn_auto_fallback' => true,
            'identity_auto_fallback' => true,
            'active_telecom_provider' => 'ulamadata',
            'active_payment_gateway' => 'paystack',
        ];
        foreach ($settingsRows as $sr) {
            $val = $sr['setting_value'];
            if (in_array($sr['setting_key'], ['bvn_auto_fallback', 'identity_auto_fallback'], true)) {
                $val = filter_var($val, FILTER_VALIDATE_BOOLEAN);
            } elseif (is_numeric($val)) {
                $val = strpos($val, '.') !== false ? (float)$val : (int)$val;
            }
            $settings[$sr['setting_key']] = $val;
        }

        $storeItems = $this->db->fetchAll('SELECT * FROM store_items ORDER BY created_at DESC');
        foreach ($storeItems as &$si) {
            $si['price'] = (float)$si['price'];
            $si['stock'] = (int)$si['stock'];
        }

        \HambakTech\Services\AcademyService::ensureSeeded($this->db);
        $academyCourses = $this->db->fetchAll('SELECT * FROM academy_courses ORDER BY display_order ASC, created_at DESC');
        foreach ($academyCourses as &$ac) {
            $ac['price'] = $ac['price'] !== null ? (float)$ac['price'] : null;
            $ac['modules_count'] = (int)$ac['modules_count'];
            $ac['is_available'] = isset($ac['is_available']) ? (bool)$ac['is_available'] : true;
        }

        Response::success([
            'settings' => $settings,
            'store_items' => $storeItems,
            'academy_courses' => $academyCourses,
        ]);
    }

    public function updateServicePrice(Request $request): void
    {
        $admin = Auth::requireSuperAdmin($request);
        $serviceKey = trim((string)$request->input('serviceKey', $request->input('service_key', '')));
        $rawPrice = $request->input('sellingPrice', $request->input('selling_price', null));
        $reason = trim((string)$request->input('reason', ''));
        $allowBelowCost = filter_var($request->input('allow_below_cost', false), FILTER_VALIDATE_BOOLEAN);

        if ($serviceKey === '' || $rawPrice === null || $rawPrice === '' || !is_numeric($rawPrice)) {
            Response::error('Valid serviceKey and numeric selling price are required.', 422);
            return;
        }
        $price = round((float)$rawPrice, 2);
        if (!is_finite($price) || $price <= 0) {
            Response::error('Selling price must be a finite amount greater than ₦0.00.', 422);
            return;
        }

        $existing = $this->db->fetchOne(
            'SELECT id, provider_id, endpoint, wholesale_cost, internal_fulfilment_cost, fulfilment_mode, selling_price, is_active FROM service_catalogue WHERE service_key = :k LIMIT 1',
            ['k' => $serviceKey]
        );
        if (!$existing) {
            Response::notFound('Service not found in catalogue.');
        }

        $isManual = strtolower((string)($existing['fulfilment_mode'] ?? '')) === 'internal_manual'
            || strtolower((string)($existing['provider_id'] ?? '')) === 'hambak_manual';
        $wholesale = (float)($existing['wholesale_cost'] ?? 0);
        $internalCost = (float)($existing['internal_fulfilment_cost'] ?? 0);
        $costFloor = $isManual ? $internalCost : $wholesale;
        $costLabel = $isManual ? 'internal fulfilment cost' : 'wholesale cost';

        $belowCostOverride = false;
        if ($costFloor > 0 && $price < $costFloor) {
            if (!$allowBelowCost) {
                Response::error(
                    'Customer selling price (₦' . number_format($price, 2) . ') cannot be lower than ' . $costLabel . ' (₦' . number_format($costFloor, 2) . '). Enable explicit Super Admin exception and provide a reason if a subsidy is intended.',
                    422
                );
            }
            if (mb_strlen($reason) < 5) {
                Response::error('A clear reason (minimum 5 characters) is required for a Super Admin below-cost pricing exception.', 422);
            }
            $belowCostOverride = true;
        }

        $this->db->execute(
            'UPDATE service_catalogue SET selling_price = :pr, updated_at = NOW() WHERE service_key = :k',
            ['pr' => $price, 'k' => $serviceKey]
        );

        if (!$isManual) {
            SchemaSync::syncProviderServiceMapping(
                $this->db,
                (string)($existing['provider_id'] ?? '2sureverify'),
                $serviceKey,
                (string)($existing['endpoint'] ?? ''),
                $wholesale,
                !empty($existing['is_active']) ? 1 : 0
            );
        }

        $this->recordAdminAudit($admin, 'ADMIN_SERVICE_PRICE_UPDATED', [
            'service_key' => $serviceKey,
            'previous_value' => [
                'selling_price' => (float)$existing['selling_price'],
                'wholesale_cost' => $wholesale,
                'internal_fulfilment_cost' => $internalCost,
            ],
            'new_value' => [
                'selling_price' => $price,
                'wholesale_cost' => $wholesale,
                'internal_fulfilment_cost' => $internalCost,
            ],
            'reason' => $reason !== '' ? $reason : null,
            'below_cost_override' => $belowCostOverride,
            'fulfilment_mode' => (string)($existing['fulfilment_mode'] ?? 'provider_instant'),
        ], $request, 'service_catalogue', $serviceKey);

        $srv = $this->db->fetchOne('SELECT * FROM service_catalogue WHERE service_key = :k', ['k' => $serviceKey]);
        Response::success(['service' => $srv], 'Service price updated successfully');
    }

    public function updatePricing(Request $request): void
    {
        $admin = Auth::requireSuperAdmin($request);
        $b = $request->getBody();
        if (!is_array($b) || empty($b)) {
            Response::error('No pricing settings provided.', 422);
            return;
        }

        $reason = trim((string)($b['reason'] ?? ''));
        unset($b['reason']);

        // Strict allowlist — blocks arbitrary system_settings key/value writes
        $allowedRules = [
            'nin_fee' => ['min' => 0.0, 'max' => 1000000.0],
            'bvn_fee' => ['min' => 0.0, 'max' => 1000000.0],
            'mtn_sme_1gb' => ['min' => 0.0, 'max' => 100000.0],
            'airtel_1gb' => ['min' => 0.0, 'max' => 100000.0],
            'glo_1gb' => ['min' => 0.0, 'max' => 100000.0],
            'nine_mobile_1gb' => ['min' => 0.0, 'max' => 100000.0],
            'airtime_discount_percent' => ['min' => 0.0, 'max' => 50.0],
            'airtime_wholesale_discount_percent' => ['min' => 0.0, 'max' => 50.0],
            'data_default_markup_percent' => ['min' => -50.0, 'max' => 500.0],
        ];

        $validated = [];
        foreach ($b as $k => $v) {
            $key = trim((string)$k);
            if (!array_key_exists($key, $allowedRules)) {
                Response::error("Unsupported pricing setting key '{$key}'. Use dedicated service-specific pricing controls.", 422);
                return;
            }
            if ($v === null || $v === '' || !is_numeric($v)) {
                Response::error("Pricing setting '{$key}' must be a numeric value.", 422);
                return;
            }
            $num = (float)$v;
            $rule = $allowedRules[$key];
            if (!is_finite($num) || $num < $rule['min'] || $num > $rule['max']) {
                Response::error(sprintf("Pricing setting '%s' must be between %.2f and %.2f.", $key, $rule['min'], $rule['max']), 422);
                return;
            }
            $validated[$key] = (string)round($num, 4);
        }

        if (empty($validated)) {
            Response::error('No valid pricing settings provided.', 422);
            return;
        }

        $prevMap = [];
        $keys = array_keys($validated);
        $placeholders = implode(', ', array_map(static fn($i) => ':k_' . $i, array_keys($keys)));
        $kParams = [];
        foreach ($keys as $idx => $keyName) {
            $kParams['k_' . $idx] = $keyName;
        }
        $prevRows = $this->db->fetchAll("SELECT setting_key, setting_value FROM system_settings WHERE setting_key IN ({$placeholders})", $kParams);
        foreach ($prevRows as $pr) {
            $prevMap[(string)$pr['setting_key']] = $pr['setting_value'];
        }

        foreach ($validated as $k => $v) {
            $this->db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                 VALUES (:id, :k, :v, "pricing", "Pricing tariff", NOW())
                 ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                [
                    'id' => Security::generateUuid(),
                    'k' => $k,
                    'v' => $v,
                    'v2' => $v,
                ]
            );
        }

        $diff = AdminAuditService::buildDiff($prevMap, $validated);
        $diff['reason'] = $reason !== '' ? $reason : null;
        $this->recordAdminAudit($admin, 'ADMIN_PLATFORM_PRICING_UPDATED', $diff, $request, 'system_settings', 'pricing');
        Response::success(['updated' => $validated], 'Platform tariffs and pricing updated successfully');
    }

    public function updateProviders(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'routing_config');
        $b = $request->getBody();

        $prevMap = [];
        if (!empty($b)) {
            $keys = array_map('strval', array_keys($b));
            $placeholders = implode(', ', array_map(static fn($i) => ':pk_' . $i, array_keys($keys)));
            $kParams = [];
            foreach ($keys as $idx => $keyName) {
                $kParams['pk_' . $idx] = $keyName;
            }
            $prevRows = $this->db->fetchAll("SELECT setting_key, setting_value FROM system_settings WHERE setting_key IN ({$placeholders})", $kParams);
            foreach ($prevRows as $pr) {
                $prevMap[(string)$pr['setting_key']] = $pr['setting_value'];
            }
        }

        foreach ($b as $k => $v) {
            $storeVal = is_bool($v) ? ($v ? '1' : '0') : (string)$v;
            $this->db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
                 VALUES (:id, :k, :v, "providers", "Active provider routing")
                 ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                [
                    'id' => Security::generateUuid(),
                    'k' => (string)$k,
                    'v' => $storeVal,
                    'v2' => $storeVal,
                ]
            );
        }

        $primaryIdentity = strtolower(trim((string)($b['active_verification_provider'] ?? $b['primary_identity_provider'] ?? $b['primaryProviderId'] ?? '')));
        if (in_array($primaryIdentity, ['2sureverify', 'veripine', 'thegreendome'], true)) {
            $this->syncIdentityProviderState($primaryIdentity);
        }

        $bvnPrimary = strtolower(trim((string)($b['bvn_primary_provider'] ?? '')));
        if (in_array($bvnPrimary, ['2sureverify', 'veripine', 'thegreendome'], true)) {
            if ($bvnPrimary === 'thegreendome') {
                SchemaSync::syncTheGreenDomeMappings($this->db);
            }
            $this->db->execute(
                'UPDATE service_catalogue s
                 LEFT JOIN provider_service_mappings psm
                   ON LOWER(psm.provider_id) = :pid_psm AND psm.service_key = s.service_key
                 SET s.provider_id = :pid,
                     s.endpoint = CASE WHEN psm.provider_endpoint IS NOT NULL AND psm.provider_endpoint <> "" THEN psm.provider_endpoint ELSE s.endpoint END,
                     s.wholesale_cost = CASE WHEN psm.wholesale_cost IS NOT NULL AND psm.wholesale_cost >= 0 THEN psm.wholesale_cost ELSE s.wholesale_cost END,
                     s.provider_schema_verified = CASE WHEN psm.provider_endpoint IS NOT NULL AND psm.provider_endpoint <> "" THEN 1 ELSE s.provider_schema_verified END,
                     s.updated_at = NOW()
                 WHERE s.service_key IN ("bvn_v1", "bvn_v2", "bvn_v3")
                   AND COALESCE(s.fulfilment_mode, "provider_instant") = "provider_instant"
                   AND COALESCE(s.provider_id, "") <> "hambak_manual"',
                ['pid' => $bvnPrimary, 'pid_psm' => $bvnPrimary]
            );
        }

        $this->recordAdminAudit($admin, 'ADMIN_PROVIDER_ROUTING_UPDATED', AdminAuditService::buildDiff($prevMap, $b), $request, 'provider_routing', 'global');
        Response::success(['routing' => $b], 'Provider routing configuration updated successfully');
    }

    private function syncIdentityProviderState(string $primaryId): void
    {
        $fallbackId = $primaryId === '2sureverify' ? 'veripine' : '2sureverify';
        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
             VALUES ("set_act_verif", "active_verification_provider", :v1, "providers", "Active Verification Provider")
             ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
            ['v1' => $primaryId, 'v2' => $primaryId]
        );
        $this->db->execute(
            'UPDATE providers SET is_default = CASE WHEN id = :id1 THEN 1 ELSE 0 END, is_active = CASE WHEN id = :id2 THEN 1 ELSE is_active END WHERE provider_type IN ("identity", "verification")',
            ['id1' => $primaryId, 'id2' => $primaryId]
        );
        if ($primaryId === 'thegreendome') {
            SchemaSync::syncTheGreenDomeMappings($this->db);
            $this->db->execute(
                'UPDATE service_catalogue s
                 LEFT JOIN provider_service_mappings psm
                   ON LOWER(psm.provider_id) = "thegreendome" AND psm.service_key = s.service_key
                 SET s.provider_id = "thegreendome",
                     s.endpoint = CASE WHEN psm.provider_endpoint IS NOT NULL AND psm.provider_endpoint <> "" THEN psm.provider_endpoint ELSE s.endpoint END,
                     s.wholesale_cost = CASE WHEN psm.wholesale_cost IS NOT NULL AND psm.wholesale_cost >= 0 THEN psm.wholesale_cost ELSE s.wholesale_cost END,
                     s.provider_schema_verified = CASE WHEN psm.provider_endpoint IS NOT NULL AND psm.provider_endpoint <> "" THEN 1 ELSE s.provider_schema_verified END,
                     s.updated_at = NOW()
                 WHERE (s.processing_type = "instant" OR s.processing_type IS NULL)
                   AND COALESCE(s.fulfilment_mode, "provider_instant") = "provider_instant"
                   AND COALESCE(s.provider_id, "") <> "hambak_manual"
                   AND s.service_key IN ("nin_v1", "nin_v2", "nin_v3", "vnin_verification", "phone_v1", "phone_v2", "phone_v3", "demo_v1", "demo_v2", "demo_v3", "bvn_v1", "bvn_v2", "bvn_v3")'
            );
        } else {
            $this->db->execute(
                'UPDATE service_catalogue s
                 LEFT JOIN provider_service_mappings psm
                   ON LOWER(psm.provider_id) = :pid_psm AND psm.service_key = s.service_key
                 SET s.provider_id = :pid,
                     s.endpoint = CASE WHEN psm.provider_endpoint IS NOT NULL AND psm.provider_endpoint <> "" THEN psm.provider_endpoint ELSE s.endpoint END,
                     s.wholesale_cost = CASE WHEN psm.wholesale_cost IS NOT NULL AND psm.wholesale_cost >= 0 THEN psm.wholesale_cost ELSE s.wholesale_cost END,
                     s.provider_schema_verified = CASE WHEN psm.provider_endpoint IS NOT NULL AND psm.provider_endpoint <> "" THEN 1 ELSE s.provider_schema_verified END,
                     s.updated_at = NOW()
                 WHERE (s.processing_type = "instant" OR s.processing_type IS NULL)
                   AND COALESCE(s.fulfilment_mode, "provider_instant") = "provider_instant"
                   AND COALESCE(s.provider_id, "") <> "hambak_manual"
                   AND (s.service_key LIKE "nin\_%" OR s.service_key LIKE "phone\_%" OR s.service_key LIKE "demo\_%" OR s.service_key LIKE "bvn\_%" OR s.service_key = "vnin_verification")
                   AND s.service_key NOT IN ("bvn_modification", "bvn_enroll_adult", "bvn_enroll_child", "bvn_retrieval")',
                ['pid' => $primaryId, 'pid_psm' => $primaryId]
            );
        }

        try {
            $row = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "provider_integration_settings"');
            $existing = ($row && !empty($row['setting_value'])) ? (json_decode((string)$row['setting_value'], true) ?: []) : [];
            $merged = array_merge([
                'primary_telecom_provider' => 'ulamadata',
                'fallback_telecom_provider' => 'vtpass',
                'auto_failover_enabled' => true,
                'request_timeout_seconds' => 30,
            ], $existing, [
                'primary_identity_provider' => $primaryId,
                'fallback_identity_provider' => $fallbackId,
            ]);
            $jsonVal = json_encode($merged, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            $this->db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                 VALUES (:id, "provider_integration_settings", :v1, "provider_integration", "Configuration for provider_integration", NOW())
                 ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                ['id' => Security::generateUuid(), 'v1' => $jsonVal, 'v2' => $jsonVal]
            );
        } catch (Throwable) {
        }
    }

    public function verificationServices(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        \HambakTech\Core\SchemaSync::syncModificationCatalog($this->db);
        \HambakTech\Core\SchemaSync::syncEnrolmentCatalog($this->db);
        \HambakTech\Core\SchemaSync::syncTheGreenDomeMappings($this->db);

        $rows = $this->db->fetchAll(
            'SELECT s.id, s.category_id, s.service_key as `key`, s.service_key, s.name, s.description,
                    s.selling_price as price, s.wholesale_cost,
                    s.provider_id as provider, s.provider_id, s.endpoint as endpoint, s.is_active,
                    s.required_fields, s.slip_type_supported,
                    s.processing_type, s.manual_label, s.estimated_turnaround,
                    s.fulfilment_mode, s.internal_fulfilment_cost, s.sla_hours,
                    s.internal_manual_eligible, s.provider_schema_verified,
                    s.eligibility_notes, s.routing_updated_at,
                    COALESCE(c.code, c.name, "nin_verification") as category, c.name as category_name
             FROM service_catalogue s
             LEFT JOIN service_categories c ON c.id = s.category_id
             ORDER BY c.display_order ASC, s.selling_price ASC'
        );

        foreach ($rows as &$r) {
            $r['price'] = (float)$r['price'];
            $r['wholesale_cost'] = (float)$r['wholesale_cost'];
            $r['internal_fulfilment_cost'] = (float)($r['internal_fulfilment_cost'] ?? 0);
            $r['sla_hours'] = isset($r['sla_hours']) && $r['sla_hours'] !== null ? (int)$r['sla_hours'] : null;
            $r['internal_manual_eligible'] = (bool)($r['internal_manual_eligible'] ?? false);
            $r['provider_schema_verified'] = (bool)($r['provider_schema_verified'] ?? false);
            $r['fulfilment_mode'] = (string)($r['fulfilment_mode'] ?? 'provider_instant');
            $r['is_active'] = (bool)$r['is_active'];
            $r['enabled'] = (bool)$r['is_active'];
            $r['slip_type_supported'] = (bool)($r['slip_type_supported'] ?? false);
            $rf = is_string($r['required_fields'] ?? null) ? json_decode($r['required_fields'], true) : ($r['required_fields'] ?? []);
            $r['required_fields'] = is_array($rf) ? array_values($rf) : [];
            $effectiveCost = $r['fulfilment_mode'] === 'internal_manual' ? $r['internal_fulfilment_cost'] : $r['wholesale_cost'];
            $profit = $r['price'] - $effectiveCost;
            $r['profit_per_transaction'] = round($profit, 2);
            $r['margin_percent'] = $r['price'] > 0 ? round(($profit / $r['price']) * 100) : 0;
        }

        Response::success(['services' => $rows, 'count' => count($rows)]);
    }

    public function updateVerificationService(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $key = trim((string)($params['key'] ?? ''));
        $body = $request->getBody();

        $existingRow = $this->db->fetchOne(
            'SELECT s.*, COALESCE(c.code, "") AS category_code
             FROM service_catalogue s
             LEFT JOIN service_categories c ON c.id = s.category_id
             WHERE s.service_key = :k LIMIT 1',
            ['k' => $key]
        );
        if (!$existingRow) {
            Response::notFound('Verification service not found.');
        }

        $updates = [];
        $paramsDb = ['k' => $key];

        if (isset($body['name']) && trim((string)$body['name']) !== '') {
            $updates[] = 'name = :nm';
            $paramsDb['nm'] = trim((string)$body['name']);
        }
        if (array_key_exists('description', $body)) {
            $updates[] = 'description = :desc';
            $paramsDb['desc'] = trim((string)$body['description']);
        }
        if (isset($body['category_id']) && trim((string)$body['category_id']) !== '') {
            $updates[] = 'category_id = :cid';
            $paramsDb['cid'] = trim((string)$body['category_id']);
        }
        $isManual = strtolower((string)($existingRow['fulfilment_mode'] ?? '')) === 'internal_manual'
            || strtolower((string)($existingRow['provider_id'] ?? '')) === 'hambak_manual';
        $catCodeForChk = strtolower(trim((string)($existingRow['category_code'] ?? '')));

        foreach (['fulfilment_mode', 'internal_manual_eligible', 'sla_hours', 'provider_schema_verified'] as $protectedField) {
            if (array_key_exists($protectedField, $body)) {
                $incomingVal = is_bool($body[$protectedField]) ? ($body[$protectedField] ? '1' : '0') : trim((string)$body[$protectedField]);
                $existingVal = is_bool($existingRow[$protectedField] ?? null) ? (!empty($existingRow[$protectedField]) ? '1' : '0') : trim((string)($existingRow[$protectedField] ?? ''));
                if ($incomingVal !== '' && $incomingVal !== $existingVal) {
                    Response::error('Protected routing field (' . $protectedField . ') must be configured through the Unified Service Routing panel.', 422);
                }
            }
        }

        $targetIsManual = $isManual;
        $providerChanged = false;
        $canonicalProvId = (string)($existingRow['provider_id'] ?? '2sureverify');
        $canonicalProvLower = strtolower(trim($canonicalProvId));

        if (isset($body['provider']) || isset($body['provider_id'])) {
            $reqProvRaw = trim((string)($body['provider_id'] ?? $body['provider']));
            $reqProv = strtolower($reqProvRaw);
            if ($reqProv === 'internal_manual') {
                $reqProv = 'hambak_manual';
                $reqProvRaw = 'hambak_manual';
            }
            if ($reqProv !== '') {
                if (FulfilmentRouterService::isManualOnlyService($key, $catCodeForChk) && $reqProv !== 'hambak_manual') {
                    Response::error('Education & Examination Registrations must remain assigned exclusively to HAMBAK Manual Desk.', 422);
                }
                $provRow = $this->db->fetchOne('SELECT id, provider_type FROM providers WHERE LOWER(id) = :pid LIMIT 1', ['pid' => $reqProv]);
                if (!$provRow) {
                    Response::error("Assigned provider '{$reqProvRaw}' does not exist.", 422);
                }
                $provType = strtolower(trim((string)($provRow['provider_type'] ?? '')));
                if (!in_array($provType, ['identity', 'verification', 'identity_verification', 'internal', 'internal_manual'], true)) {
                    Response::error("Provider '{$provRow['id']}' cannot be assigned to identity/verification services.", 422);
                }
                $canonicalProvId = (string)$provRow['id'];
                $canonicalProvLower = strtolower(trim($canonicalProvId));
                $targetIsManual = ($canonicalProvLower === 'hambak_manual');

                if ($canonicalProvLower === 'thegreendome' && !FulfilmentRouterService::isSupportedByTheGreenDome($key, $catCodeForChk)) {
                    Response::error("TheGreenDome does not support service '{$key}'.", 422);
                }
                if (in_array($key, ['express_personalization', 'nin_express_personalization', 'expresspersonalization'], true) && !in_array($canonicalProvLower, ['thegreendome', 'hambak_manual'], true)) {
                    Response::error("Express Personalisation ('{$key}') is only supported via TheGreenDome or HAMBAK Internal Fulfilment.", 422);
                }
                if ($canonicalProvLower === 'veripine' && !in_array($key, FulfilmentRouterService::INSTANT_REGISTRY_KEYS, true)) {
                    Response::error("Veripine only supports instant NIN, BVN, Phone, and Demographic verification services.", 422);
                }
                if ($canonicalProvLower === 'thegreendome') {
                    SchemaSync::syncTheGreenDomeMappings($this->db);
                }

                if ($canonicalProvLower !== strtolower(trim((string)($existingRow['provider_id'] ?? '')))) {
                    $providerChanged = true;
                    $updates[] = 'provider_id = :prov';
                    $paramsDb['prov'] = $canonicalProvId;

                    if ($targetIsManual) {
                        $updates[] = 'fulfilment_mode = "internal_manual"';
                        if (!isset($body['processing_type'])) {
                            $updates[] = 'processing_type = "manual"';
                        }
                        $updates[] = 'internal_manual_eligible = 1';
                        $updates[] = 'sla_hours = COALESCE(NULLIF(sla_hours, 0), 48)';
                    } else {
                        $nextMode = in_array($key, FulfilmentRouterService::INSTANT_REGISTRY_KEYS, true) ? 'provider_instant' : 'provider_async';
                        $updates[] = 'fulfilment_mode = :fmode';
                        $paramsDb['fmode'] = $nextMode;
                        if (!isset($body['processing_type'])) {
                            $updates[] = 'processing_type = :pt_auto';
                            $paramsDb['pt_auto'] = ($nextMode === 'provider_instant' ? 'instant' : 'manual');
                        }
                    }
                    $updates[] = 'routing_updated_at = NOW()';
                    $updates[] = 'routing_updated_by = :rub';
                    $paramsDb['rub'] = $admin['id'] ?? null;
                }
            }
        }

        $existingEp = trim((string)($existingRow['endpoint'] ?? ''));
        $submittedEp = isset($body['endpoint']) ? trim((string)$body['endpoint']) : '';
        $epExplicitlyChanged = $submittedEp !== '' && $submittedEp !== $existingEp;
        $wholesaleExplicitlyChanged = array_key_exists('wholesale_cost', $body)
            && abs((float)$body['wholesale_cost'] - (float)($existingRow['wholesale_cost'] ?? 0)) >= 0.01;
        $autoMappedWholesale = false;

        if ($epExplicitlyChanged) {
            if ($targetIsManual) {
                Response::error('External provider endpoint cannot be modified on an internal_manual service.', 422);
            }
            $updates[] = 'endpoint = :ep';
            $paramsDb['ep'] = $submittedEp;
        } elseif ($providerChanged && !$targetIsManual) {
            try {
                $mapRow = $this->db->fetchOne(
                    'SELECT provider_endpoint, wholesale_cost FROM provider_service_mappings WHERE LOWER(provider_id) = :pid AND service_key = :sk LIMIT 1',
                    ['pid' => $canonicalProvLower, 'sk' => $key]
                );
                if ($mapRow) {
                    if (!empty($mapRow['provider_endpoint'])) {
                        $updates[] = 'endpoint = :ep';
                        $paramsDb['ep'] = (string)$mapRow['provider_endpoint'];
                        $updates[] = 'provider_schema_verified = 1';
                    }
                    if (!$wholesaleExplicitlyChanged && isset($mapRow['wholesale_cost']) && (float)$mapRow['wholesale_cost'] >= 0) {
                        $updates[] = 'wholesale_cost = :wc';
                        $paramsDb['wc'] = (float)$mapRow['wholesale_cost'];
                        $autoMappedWholesale = true;
                    }
                }
            } catch (Throwable) {
            }
        }

        if (isset($body['processing_type']) && in_array($body['processing_type'], ['instant', 'manual'], true)) {
            $updates[] = 'processing_type = :pt';
            $paramsDb['pt'] = $body['processing_type'];
        }
        if (array_key_exists('manual_label', $body)) {
            $updates[] = 'manual_label = :ml';
            $paramsDb['ml'] = trim((string)$body['manual_label']) ?: 'Manual Processing';
        }
        if (array_key_exists('estimated_turnaround', $body)) {
            $updates[] = 'estimated_turnaround = :eta';
            $paramsDb['eta'] = trim((string)$body['estimated_turnaround']);
        }
        if (isset($body['slip_type_supported'])) {
            $updates[] = 'slip_type_supported = :sts';
            $paramsDb['sts'] = !empty($body['slip_type_supported']) ? 1 : 0;
        }
        if (isset($body['required_fields']) && is_array($body['required_fields'])) {
            $cleanRf = [];
            foreach ($body['required_fields'] as $rf) {
                $s = trim((string)$rf);
                if ($s !== '') {
                    $cleanRf[] = $s;
                }
            }
            $updates[] = 'required_fields = :rf';
            $paramsDb['rf'] = json_encode(array_values(array_unique($cleanRf)));
        }
        $reason = trim((string)($body['reason'] ?? ''));
        $allowBelowCost = !empty($body['allow_below_cost']) && filter_var($body['allow_below_cost'], FILTER_VALIDATE_BOOLEAN);

        $priceOrCostModified = false;
        if (array_key_exists('price', $body)) {
            if (!is_numeric($body['price']) || !is_finite((float)$body['price']) || (float)$body['price'] < 0) {
                Response::error('Service price must be a finite non-negative number.', 422);
            }
            $val = round((float)$body['price'], 2);
            if (abs($val - (float)$existingRow['selling_price']) >= 0.01) {
                $priceOrCostModified = true;
            }
            $updates[] = 'selling_price = :pr';
            $paramsDb['pr'] = $val;
        }
        if (array_key_exists('selling_price', $body)) {
            if (!is_numeric($body['selling_price']) || !is_finite((float)$body['selling_price']) || (float)$body['selling_price'] < 0) {
                Response::error('Selling price must be a finite non-negative number.', 422);
            }
            $val = round((float)$body['selling_price'], 2);
            if (abs($val - (float)$existingRow['selling_price']) >= 0.01) {
                $priceOrCostModified = true;
            }
            $updates[] = 'selling_price = :spr';
            $paramsDb['spr'] = $val;
        }
        if (array_key_exists('wholesale_cost', $body) && !$autoMappedWholesale) {
            if (!is_numeric($body['wholesale_cost']) || !is_finite((float)$body['wholesale_cost']) || (float)$body['wholesale_cost'] < 0) {
                Response::error('Wholesale cost must be a finite non-negative number.', 422);
            }
            $reqWholesale = max(0.0, round((float)$body['wholesale_cost'], 2));
            if ($targetIsManual) {
                if (abs($reqWholesale - (float)$existingRow['wholesale_cost']) >= 0.01) {
                    Response::error('External wholesale_cost cannot be overwritten on an internal_manual service.', 422);
                }
            } else {
                if (abs($reqWholesale - (float)$existingRow['wholesale_cost']) >= 0.01) {
                    $priceOrCostModified = true;
                }
                $updates[] = 'wholesale_cost = :wc';
                $paramsDb['wc'] = $reqWholesale;
            }
        }
        if (array_key_exists('internal_fulfilment_cost', $body)) {
            if (!is_numeric($body['internal_fulfilment_cost']) || !is_finite((float)$body['internal_fulfilment_cost']) || (float)$body['internal_fulfilment_cost'] < 0) {
                Response::error('Internal fulfilment cost must be a finite non-negative number.', 422);
            }
            $reqIfc = max(0.0, round((float)$body['internal_fulfilment_cost'], 2));
            if (abs($reqIfc - (float)($existingRow['internal_fulfilment_cost'] ?? 0)) >= 0.01) {
                $priceOrCostModified = true;
            }
            $updates[] = 'internal_fulfilment_cost = :ifc';
            $paramsDb['ifc'] = $reqIfc;
        }
        if ($priceOrCostModified && ($admin['role'] ?? '') !== 'superadmin') {
            Response::forbidden('Only Super Admin can change service selling prices or costs.');
        }

        $targetActive = (bool)($existingRow['is_active'] ?? false);
        if (isset($body['is_active']) || isset($body['enabled'])) {
            $activeVal = isset($body['is_active']) ? (bool)$body['is_active'] : (bool)$body['enabled'];
            $targetActive = $activeVal;
            $updates[] = 'is_active = :act';
            $paramsDb['act'] = $activeVal ? 1 : 0;
        }

        $targetSelling = $paramsDb['spr'] ?? ($paramsDb['pr'] ?? (float)$existingRow['selling_price']);
        $targetWholesale = $paramsDb['wc'] ?? (float)$existingRow['wholesale_cost'];
        $targetInternalCost = $paramsDb['ifc'] ?? (float)($existingRow['internal_fulfilment_cost'] ?? 0);
        $costFloor = $targetIsManual ? $targetInternalCost : $targetWholesale;
        $costLabel = $targetIsManual ? 'internal fulfilment cost' : 'wholesale cost';

        if ($targetActive && (float)$targetSelling <= 0) {
            Response::error('Cannot activate a service without a positive configured selling price.', 422);
        }

        $belowCostOverrideUsed = false;
        if (($priceOrCostModified || $targetActive) && (float)$targetSelling < (float)$costFloor) {
            if (($admin['role'] ?? '') === 'superadmin' && $allowBelowCost && strlen($reason) >= 5) {
                $belowCostOverrideUsed = true;
            } else {
                Response::error(
                    'Customer selling price (₦' . number_format((float)$targetSelling, 2) . ') cannot be lower than ' . $costLabel . ' (₦' . number_format((float)$costFloor, 2) . ') without an explicit Super Admin override and reason (min 5 characters).',
                    422
                );
            }
        }

        if (!empty($updates)) {
            $updates[] = 'updated_at = NOW()';
            $this->db->execute('UPDATE service_catalogue SET ' . implode(', ', $updates) . ' WHERE service_key = :k', $paramsDb);
        }

        $srv = $this->db->fetchOne(
            'SELECT s.id, s.category_id, s.service_key as `key`, s.name, s.description,
                    s.selling_price as price, s.wholesale_cost, s.internal_fulfilment_cost, s.fulfilment_mode,
                    s.sla_hours, s.internal_manual_eligible, s.provider_schema_verified,
                    s.provider_id as provider, s.provider_id,
                    s.endpoint as endpoint, s.is_active, s.required_fields, s.slip_type_supported,
                    s.processing_type, s.manual_label, s.estimated_turnaround,
                    COALESCE(c.code, c.name, "nin_verification") as category
             FROM service_catalogue s
             LEFT JOIN service_categories c ON c.id = s.category_id
             WHERE s.service_key = :k',
            ['k' => $key]
        );
        if ($srv) {
            $srvIsManual = strtolower((string)($srv['fulfilment_mode'] ?? '')) === 'internal_manual'
                || strtolower((string)($srv['provider_id'] ?? '')) === 'hambak_manual';
            if (!$srvIsManual) {
                SchemaSync::syncProviderServiceMapping(
                    $this->db,
                    (string)$srv['provider'],
                    $key,
                    (string)$srv['endpoint'],
                    (float)$srv['wholesale_cost'],
                    !empty($srv['is_active']) ? 1 : 0
                );
            }
            $srv['price'] = (float)$srv['price'];
            $srv['wholesale_cost'] = (float)$srv['wholesale_cost'];
            $srv['internal_fulfilment_cost'] = (float)($srv['internal_fulfilment_cost'] ?? 0);
            $srv['fulfilment_mode'] = (string)($srv['fulfilment_mode'] ?? 'provider_instant');
            $srv['is_active'] = (bool)$srv['is_active'];
            $srv['enabled'] = (bool)$srv['is_active'];
            $srv['slip_type_supported'] = (bool)($srv['slip_type_supported'] ?? false);
            $rf = is_string($srv['required_fields'] ?? null) ? json_decode($srv['required_fields'], true) : [];
            $srv['required_fields'] = is_array($rf) ? array_values($rf) : [];
        }

        $this->recordAdminAudit($admin, 'ADMIN_VERIFICATION_SERVICE_UPDATED', [
            'service_key' => $key,
            'previous_value' => [
                'selling_price' => (float)$existingRow['selling_price'],
                'wholesale_cost' => (float)$existingRow['wholesale_cost'],
                'internal_fulfilment_cost' => (float)($existingRow['internal_fulfilment_cost'] ?? 0),
                'provider_id' => $existingRow['provider_id'] ?? null,
                'fulfilment_mode' => $existingRow['fulfilment_mode'] ?? null,
                'endpoint' => $existingRow['endpoint'] ?? null,
                'is_active' => (bool)$existingRow['is_active'],
            ],
            'new_value' => [
                'selling_price' => (float)$targetSelling,
                'wholesale_cost' => (float)$targetWholesale,
                'internal_fulfilment_cost' => (float)$targetInternalCost,
                'provider_id' => $srv['provider'] ?? null,
                'fulfilment_mode' => $srv['fulfilment_mode'] ?? null,
                'endpoint' => $srv['endpoint'] ?? null,
                'is_active' => $srv['is_active'] ?? null,
            ],
            'fulfilment_mode' => $srv['fulfilment_mode'] ?? null,
            'below_cost_override' => $belowCostOverrideUsed,
            'reason' => $reason !== '' ? $reason : null,
        ], $request, 'service_catalogue', $key);

        Response::success(['service' => $srv], 'Verification service configuration updated');
    }

    public function syncWholesalePrices(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        \HambakTech\Core\SchemaSync::syncModificationCatalog($this->db);
        \HambakTech\Core\SchemaSync::syncEnrolmentCatalog($this->db);
        \HambakTech\Core\SchemaSync::syncAdditionalServicesCatalog($this->db);

        // 1. Synchronize documented TheGreenDome gateway tariffs cleanly across provider_service_mappings & routed service_catalogue rows
        $tgdUpdated = \HambakTech\Core\SchemaSync::syncTheGreenDomeMappings($this->db);

        // 2. Synchronize live 2SureVerify wholesale tariffs across provider_service_mappings & 2sureverify-routed service_catalogue rows
        $adapter = new \HambakTech\Adapters\Verification\TwoSureVerifyAdapter();
        $twoSureUpdated = 0;
        $twoSureConfigured = $adapter->hasCredentials();

        if ($twoSureConfigured) {
            $res = $adapter->getServicesCatalog();
            $list = $res['data'] ?? $res['services'] ?? [];
            if (is_array($list) && !empty($list['services']) && is_array($list['services'])) {
                $list = $list['services'];
            }

            if (!empty($res['success']) && is_array($list)) {
                $localRows = $this->db->fetchAll(
                    'SELECT id, service_key, endpoint, provider_id, wholesale_cost, selling_price, is_active,
                            COALESCE(fulfilment_mode, "provider_instant") AS fulfilment_mode
                     FROM service_catalogue'
                );

                $psmRows = $this->db->fetchAll(
                    'SELECT id, service_key, provider_endpoint, wholesale_cost
                     FROM provider_service_mappings
                     WHERE LOWER(provider_id) = "2sureverify"'
                );
                $psmBySk = [];
                foreach ($psmRows as $pm) {
                    $psmBySk[strtolower((string)$pm['service_key'])] = $pm;
                }

                foreach ($localRows as $lr) {
                    $sk = (string)$lr['service_key'];
                    $skLower = strtolower($sk);
                    $curPid = strtolower(trim((string)($lr['provider_id'] ?? '')));
                    $curMode = strtolower(trim((string)($lr['fulfilment_mode'] ?? 'provider_instant')));
                    $psm = $psmBySk[$skLower] ?? null;

                    $matchEp = $psm && !empty($psm['provider_endpoint'])
                        ? (string)$psm['provider_endpoint']
                        : ($curPid === '2sureverify' ? (string)($lr['endpoint'] ?? '') : '');

                    $matched = \HambakTech\Adapters\Verification\TwoSureVerifyAdapter::matchCatalogEntry($sk, $matchEp, $list);
                    if (!$matched) {
                        continue;
                    }

                    $newWc = (float)$matched['price'];
                    $newEp = (string)$matched['endpoint'];

                    // Always update 2SureVerify standby/active row in provider_service_mappings
                    if ($psm) {
                        $curMapWc = (float)($psm['wholesale_cost'] ?? 0);
                        $curMapEp = trim((string)($psm['provider_endpoint'] ?? ''));
                        if (abs($curMapWc - $newWc) >= 0.01 || ($newEp !== '' && $curMapEp !== $newEp)) {
                            $this->db->execute(
                                'UPDATE provider_service_mappings
                                 SET wholesale_cost = :wc,
                                     provider_endpoint = COALESCE(NULLIF(:ep, ""), provider_endpoint)
                                 WHERE id = :id',
                                ['wc' => $newWc, 'ep' => $newEp, 'id' => $psm['id']]
                            );
                            $twoSureUpdated++;
                        }
                    } else {
                        SchemaSync::syncProviderServiceMapping(
                            $this->db,
                            '2sureverify',
                            $sk,
                            $newEp !== '' ? $newEp : (string)($lr['endpoint'] ?? ''),
                            $newWc,
                            !empty($lr['is_active']) ? 1 : 0
                        );
                        $twoSureUpdated++;
                    }

                    // Update service_catalogue ONLY when currently routed to 2sureverify and not internal_manual
                    if ($curPid === '2sureverify' && $curMode !== 'internal_manual') {
                        $curCatWc = (float)($lr['wholesale_cost'] ?? 0);
                        $curCatSp = (float)($lr['selling_price'] ?? 0);
                        $nextSp = $curCatSp < $newWc ? $newWc : $curCatSp;
                        if (abs($curCatWc - $newWc) >= 0.01 || abs($nextSp - $curCatSp) >= 0.01) {
                            $this->db->execute(
                                'UPDATE service_catalogue
                                 SET wholesale_cost = :wc,
                                     selling_price = :sp,
                                     updated_at = NOW()
                                 WHERE id = :id
                                   AND LOWER(COALESCE(provider_id, "")) = "2sureverify"
                                   AND COALESCE(fulfilment_mode, "provider_instant") <> "internal_manual"',
                                ['wc' => $newWc, 'sp' => $nextSp, 'id' => $lr['id']]
                            );
                            $twoSureUpdated++;
                        }
                    }
                }
            }
        }

        $updatedCount = $twoSureUpdated + $tgdUpdated;
        $this->recordAdminAudit($admin, 'ADMIN_WHOLESALE_PRICES_SYNCED', [
            'updated_count' => $updatedCount,
            'updated_2sureverify' => $twoSureUpdated,
            'updated_thegreendome' => $tgdUpdated,
            'twosureverify_configured' => $twoSureConfigured,
        ], $request);

        Response::success(
            [
                'updatedCount' => $updatedCount,
                'updated_2sureverify' => $twoSureUpdated,
                'updated_thegreendome' => $tgdUpdated,
            ],
            $updatedCount > 0
                ? "Synchronized {$updatedCount} wholesale tariff updates (2SureVerify: {$twoSureUpdated}, TheGreenDome: {$tgdUpdated})."
                : 'Checked live provider catalogs; all 2SureVerify and TheGreenDome wholesale tariffs are already up to date.'
        );
    }

    // =========================================================================
    // 13B. SERVICE CATEGORIES & UNIFIED CATALOG CRUD (PHASE 3)
    // =========================================================================

    public function listServiceCategories(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $rows = $this->db->fetchAll('SELECT * FROM service_categories ORDER BY display_order ASC, name ASC');
        foreach ($rows as &$r) {
            $r['display_order'] = (int)($r['display_order'] ?? 1);
            $r['is_active'] = (bool)($r['is_active'] ?? true);
        }
        Response::success(['categories' => $rows]);
    }

    public function saveServiceCategory(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $b = $request->getBody();
        $code = strtolower(preg_replace('/[^a-z0-9_]+/i', '_', trim((string)($b['code'] ?? ''))) ?? '');
        $name = trim((string)($b['name'] ?? ''));
        $description = trim((string)($b['description'] ?? ''));
        $icon = trim((string)($b['icon'] ?? 'Cpu')) ?: 'Cpu';
        $displayOrder = max(1, (int)($b['display_order'] ?? 1));
        $isActive = array_key_exists('is_active', $b) ? (!empty($b['is_active']) ? 1 : 0) : 1;

        if ($code === '' || $name === '') {
            Response::error('Category code and name are required.', 422);
        }

        $existing = $this->db->fetchOne('SELECT id FROM service_categories WHERE code = :c LIMIT 1', ['c' => $code]);
        if ($existing) {
            $this->db->execute(
                'UPDATE service_categories SET name = :nm, description = :desc, icon = :ic, display_order = :ord, is_active = :act WHERE id = :id',
                ['nm' => $name, 'desc' => $description, 'ic' => $icon, 'ord' => $displayOrder, 'act' => $isActive, 'id' => $existing['id']]
            );
            $catId = (string)$existing['id'];
        } else {
            $catId = 'cat_' . substr(md5($code), 0, 8);
            $this->db->execute(
                'INSERT INTO service_categories (id, code, name, description, icon, display_order, is_active)
                 VALUES (:id, :c, :nm, :desc, :ic, :ord, :act)',
                ['id' => $catId, 'c' => $code, 'nm' => $name, 'desc' => $description, 'ic' => $icon, 'ord' => $displayOrder, 'act' => $isActive]
            );
        }

        $this->recordAdminAudit($admin, 'ADMIN_SERVICE_CATEGORY_SAVED', ['id' => $catId, 'code' => $code, 'name' => $name], $request);
        $fresh = $this->db->fetchOne('SELECT * FROM service_categories WHERE id = :id LIMIT 1', ['id' => $catId]);
        if ($fresh) {
            $fresh['display_order'] = (int)$fresh['display_order'];
            $fresh['is_active'] = (bool)$fresh['is_active'];
        }
        Response::success(['category' => $fresh], 'Service category saved.');
    }

    public function createCatalogService(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        SchemaSync::syncModificationCatalog($this->db);
        SchemaSync::syncEnrolmentCatalog($this->db);

        $b = $request->getBody();
        $serviceKey = strtolower(trim((string)($b['service_key'] ?? $b['key'] ?? '')));
        $serviceKey = preg_replace('/[^a-z0-9_]+/', '_', $serviceKey) ?? '';
        $serviceKey = trim($serviceKey, '_');
        $name = trim((string)($b['name'] ?? ''));
        $description = trim((string)($b['description'] ?? ''));
        $providerId = trim((string)($b['provider_id'] ?? $b['provider'] ?? '2sureverify')) ?: '2sureverify';
        if (strtolower($providerId) === 'internal_manual') {
            $providerId = 'hambak_manual';
        }
        $categoryCodeForCheck = strtolower(trim((string)($b['category_code'] ?? $b['category'] ?? 'nin_verification')));
        if (FulfilmentRouterService::isManualOnlyService($serviceKey, $categoryCodeForCheck) && strtolower($providerId) !== 'hambak_manual') {
            Response::error('Education & Examination Registrations must remain assigned exclusively to HAMBAK Manual Desk.', 422);
        }
        $isManualNew = strtolower($providerId) === 'hambak_manual';
        $endpoint = trim((string)($b['endpoint'] ?? ''));
        if ($isManualNew && $endpoint === '') {
            $endpoint = 'internal://hambak-manual/' . $serviceKey;
        }
        $wholesale = max(0.0, (float)($b['wholesale_cost'] ?? 0));
        $selling = max(0.0, (float)($b['selling_price'] ?? $b['price'] ?? 0));
        $processingType = $isManualNew ? 'manual' : (($b['processing_type'] ?? 'instant') === 'manual' ? 'manual' : 'instant');
        $manualLabel = trim((string)($b['manual_label'] ?? 'Manual Processing')) ?: 'Manual Processing';
        $estimatedTurnaround = trim((string)($b['estimated_turnaround'] ?? ''));
        $slipTypeSupported = !empty($b['slip_type_supported']) ? 1 : 0;
        $isActive = array_key_exists('is_active', $b) ? (!empty($b['is_active']) ? 1 : 0) : 1;

        if ($serviceKey === '' || strlen($serviceKey) < 2) {
            Response::error('Valid service_key (letters, numbers, underscores) is required.', 422);
        }
        if ($name === '' || (!$isManualNew && $endpoint === '')) {
            Response::error('Service name and provider endpoint are required.', 422);
        }
        if ($selling <= 0) {
            Response::error('Customer selling price must be greater than zero.', 422);
        }
        if ($selling < $wholesale) {
            Response::error(
                'Customer selling price (₦' . number_format($selling, 2) . ') cannot be lower than wholesale cost (₦' . number_format($wholesale, 2) . ').',
                422
            );
        }

        $dup = $this->db->fetchOne('SELECT id FROM service_catalogue WHERE service_key = :sk LIMIT 1', ['sk' => $serviceKey]);
        if ($dup) {
            Response::error("A service with key '{$serviceKey}' already exists.", 409);
        }

        // Resolve category_id either directly or via category_code / category
        $categoryId = trim((string)($b['category_id'] ?? ''));
        $categoryCode = trim((string)($b['category_code'] ?? $b['category'] ?? 'nin_verification'));
        if ($categoryId === '') {
            $catRow = $this->db->fetchOne('SELECT id FROM service_categories WHERE code = :c OR id = :id LIMIT 1', ['c' => $categoryCode, 'id' => $categoryCode]);
            if (!$catRow) {
                $catRow = $this->db->fetchOne('SELECT id FROM service_categories ORDER BY display_order ASC LIMIT 1');
            }
            $categoryId = $catRow ? (string)$catRow['id'] : 'cat_nin';
        }

        $reqFields = [];
        if (isset($b['required_fields']) && is_array($b['required_fields'])) {
            foreach ($b['required_fields'] as $rf) {
                $s = trim((string)$rf);
                if ($s !== '') {
                    $reqFields[] = $s;
                }
            }
        }
        $reqFieldsJson = json_encode(array_values(array_unique($reqFields)));
        $id = 'srv_' . substr(Security::generateUuid(), 0, 12);

        $this->db->execute(
            'INSERT INTO service_catalogue
                (id, category_id, service_key, name, description, provider_id, endpoint, wholesale_cost, selling_price,
                 required_fields, processing_type, manual_label, estimated_turnaround, slip_type_supported, is_active, created_at, updated_at)
             VALUES
                (:id, :cid, :sk, :nm, :desc, :pid, :ep, :wc, :sp, :rf, :pt, :ml, :eta, :sts, :act, NOW(), NOW())',
            [
                'id' => $id,
                'cid' => $categoryId,
                'sk' => $serviceKey,
                'nm' => $name,
                'desc' => $description,
                'pid' => $providerId,
                'ep' => $endpoint,
                'wc' => $wholesale,
                'sp' => $selling,
                'rf' => $reqFieldsJson !== false ? $reqFieldsJson : '[]',
                'pt' => $processingType,
                'ml' => $manualLabel,
                'eta' => $estimatedTurnaround !== '' ? $estimatedTurnaround : null,
                'sts' => $slipTypeSupported,
                'act' => $isActive,
            ]
        );

        SchemaSync::syncProviderServiceMapping($this->db, $providerId, $serviceKey, $endpoint, $wholesale, $isActive);

        $this->recordAdminAudit($admin, 'ADMIN_CATALOG_SERVICE_CREATED', [
            'id' => $id,
            'service_key' => $serviceKey,
            'new_value' => [
                'name' => $name,
                'provider_id' => $providerId,
                'selling_price' => $selling,
                'wholesale_cost' => $wholesale,
                'is_active' => (bool)$isActive,
            ],
        ], $request, 'service_catalogue', $serviceKey);

        $srv = $this->db->fetchOne(
            'SELECT s.id, s.category_id, s.service_key as `key`, s.service_key, s.name, s.description,
                    s.selling_price as price, s.selling_price, s.wholesale_cost, s.provider_id as provider,
                    s.provider_id, s.endpoint, s.is_active, s.required_fields, s.slip_type_supported,
                    s.processing_type, s.manual_label, s.estimated_turnaround,
                    COALESCE(c.code, c.name, "nin_verification") as category, c.name as category_name
             FROM service_catalogue s
             LEFT JOIN service_categories c ON c.id = s.category_id
             WHERE s.id = :id LIMIT 1',
            ['id' => $id]
        );
        if ($srv) {
            $srv['price'] = (float)$srv['price'];
            $srv['selling_price'] = (float)$srv['selling_price'];
            $srv['wholesale_cost'] = (float)$srv['wholesale_cost'];
            $srv['is_active'] = (bool)$srv['is_active'];
            $srv['enabled'] = (bool)$srv['is_active'];
            $srv['slip_type_supported'] = (bool)$srv['slip_type_supported'];
            $rfDecoded = is_string($srv['required_fields'] ?? null) ? json_decode($srv['required_fields'], true) : [];
            $srv['required_fields'] = is_array($rfDecoded) ? array_values($rfDecoded) : [];
        }

        Response::success(['service' => $srv], 'Service created in catalog successfully.', 201);
    }

    public function updateCatalogService(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $keyOrId = trim((string)($params['key'] ?? ''));
        $b = $request->getBody();

        $existing = $this->db->fetchOne(
            'SELECT * FROM service_catalogue WHERE service_key = :sk OR id = :id LIMIT 1',
            ['sk' => $keyOrId, 'id' => $keyOrId]
        );
        if (!$existing) {
            Response::notFound('Service not found in catalog.');
        }

        $updates = [];
        $dbParams = ['id' => $existing['id']];

        if (isset($b['name']) && trim((string)$b['name']) !== '') {
            $updates[] = 'name = :nm';
            $dbParams['nm'] = trim((string)$b['name']);
        }
        if (array_key_exists('description', $b)) {
            $updates[] = 'description = :desc';
            $dbParams['desc'] = trim((string)$b['description']);
        }
        if (isset($b['category_id']) && trim((string)$b['category_id']) !== '') {
            $updates[] = 'category_id = :cid';
            $dbParams['cid'] = trim((string)$b['category_id']);
        } elseif (isset($b['category_code']) || isset($b['category'])) {
            $cCode = trim((string)($b['category_code'] ?? $b['category']));
            $catRow = $this->db->fetchOne('SELECT id FROM service_categories WHERE code = :c LIMIT 1', ['c' => $cCode]);
            if ($catRow) {
                $updates[] = 'category_id = :cid';
                $dbParams['cid'] = (string)$catRow['id'];
            }
        }
        $isManual = strtolower((string)($existing['fulfilment_mode'] ?? '')) === 'internal_manual'
            || strtolower((string)($existing['provider_id'] ?? '')) === 'hambak_manual';

        foreach (['fulfilment_mode', 'internal_manual_eligible', 'sla_hours', 'provider_schema_verified'] as $protectedField) {
            if (array_key_exists($protectedField, $b)) {
                $incomingVal = is_bool($b[$protectedField]) ? ($b[$protectedField] ? '1' : '0') : trim((string)$b[$protectedField]);
                $existingVal = is_bool($existing[$protectedField] ?? null) ? (!empty($existing[$protectedField]) ? '1' : '0') : trim((string)($existing[$protectedField] ?? ''));
                if ($incomingVal !== '' && $incomingVal !== $existingVal) {
                    Response::error('Protected routing field (' . $protectedField . ') must be configured through the Unified Service Routing panel.', 422);
                }
            }
        }

        $catCodeForChk = strtolower(trim((string)($b['category_code'] ?? $b['category'] ?? '')));
        if ($catCodeForChk === '' && !empty($existing['category_id'])) {
            $cRow = $this->db->fetchOne('SELECT code FROM service_categories WHERE id = :id LIMIT 1', ['id' => $existing['category_id']]);
            $catCodeForChk = strtolower((string)($cRow['code'] ?? ''));
        }

        $targetIsManual = $isManual;
        $providerChanged = false;
        $canonicalProvLower = strtolower(trim((string)($existing['provider_id'] ?? '')));

        if (isset($b['provider_id']) || isset($b['provider'])) {
            $reqProvRaw = trim((string)($b['provider_id'] ?? $b['provider']));
            $reqProv = strtolower($reqProvRaw);
            if ($reqProv === 'internal_manual') {
                $reqProv = 'hambak_manual';
                $reqProvRaw = 'hambak_manual';
            }
            if ($reqProv !== '') {
                if (FulfilmentRouterService::isManualOnlyService((string)$existing['service_key'], $catCodeForChk) && $reqProv !== 'hambak_manual') {
                    Response::error('Education & Examination Registrations must remain assigned exclusively to HAMBAK Manual Desk.', 422);
                }
                $provRow = $this->db->fetchOne('SELECT id, provider_type FROM providers WHERE LOWER(id) = :pid LIMIT 1', ['pid' => $reqProv]);
                if (!$provRow) {
                    Response::error("Assigned provider '{$reqProvRaw}' does not exist.", 422);
                }
                $provType = strtolower(trim((string)($provRow['provider_type'] ?? '')));
                if (!in_array($provType, ['identity', 'verification', 'identity_verification', 'internal', 'internal_manual'], true)) {
                    Response::error("Provider '{$provRow['id']}' cannot be assigned to identity/verification services.", 422);
                }
                $canonicalProvId = (string)$provRow['id'];
                $canonicalProvLower = strtolower(trim($canonicalProvId));
                $targetIsManual = ($canonicalProvLower === 'hambak_manual');
                $skExisting = (string)$existing['service_key'];

                if ($canonicalProvLower === 'thegreendome' && !FulfilmentRouterService::isSupportedByTheGreenDome($skExisting, $catCodeForChk)) {
                    Response::error("TheGreenDome does not support service '{$skExisting}'.", 422);
                }
                if (in_array(strtolower($skExisting), ['express_personalization', 'nin_express_personalization', 'expresspersonalization'], true) && !in_array($canonicalProvLower, ['thegreendome', 'hambak_manual'], true)) {
                    Response::error("Express Personalisation ('{$skExisting}') is only supported via TheGreenDome or HAMBAK Internal Fulfilment.", 422);
                }
                if ($canonicalProvLower === 'veripine' && !in_array($skExisting, FulfilmentRouterService::INSTANT_REGISTRY_KEYS, true)) {
                    Response::error("Veripine only supports instant NIN, BVN, Phone, and Demographic verification services.", 422);
                }
                if ($canonicalProvLower === 'thegreendome') {
                    SchemaSync::syncTheGreenDomeMappings($this->db);
                }

                if ($canonicalProvLower !== strtolower(trim((string)($existing['provider_id'] ?? '')))) {
                    $providerChanged = true;
                    $updates[] = 'provider_id = :pid';
                    $dbParams['pid'] = $canonicalProvId;

                    if ($targetIsManual) {
                        $updates[] = 'fulfilment_mode = "internal_manual"';
                        if (!isset($b['processing_type'])) {
                            $updates[] = 'processing_type = "manual"';
                        }
                        $updates[] = 'internal_manual_eligible = 1';
                        $updates[] = 'sla_hours = COALESCE(NULLIF(sla_hours, 0), 48)';
                    } else {
                        $nextMode = in_array($skExisting, FulfilmentRouterService::INSTANT_REGISTRY_KEYS, true) ? 'provider_instant' : 'provider_async';
                        $updates[] = 'fulfilment_mode = :fmode';
                        $dbParams['fmode'] = $nextMode;
                        if (!isset($b['processing_type'])) {
                            $updates[] = 'processing_type = :pt_auto';
                            $dbParams['pt_auto'] = ($nextMode === 'provider_instant' ? 'instant' : 'manual');
                        }
                    }
                    $updates[] = 'routing_updated_at = NOW()';
                    $updates[] = 'routing_updated_by = :rub';
                    $dbParams['rub'] = $admin['id'] ?? null;
                }
            }
        }

        $existingEp = trim((string)($existing['endpoint'] ?? ''));
        $submittedEp = isset($b['endpoint']) ? trim((string)$b['endpoint']) : '';
        $epExplicitlyChanged = $submittedEp !== '' && $submittedEp !== $existingEp;
        $wholesaleExplicitlyChanged = array_key_exists('wholesale_cost', $b)
            && abs((float)$b['wholesale_cost'] - (float)($existing['wholesale_cost'] ?? 0)) >= 0.01;
        $autoMappedWholesale = false;

        if ($epExplicitlyChanged) {
            if ($targetIsManual) {
                Response::error('External provider endpoint cannot be modified on an internal_manual service.', 422);
            }
            $updates[] = 'endpoint = :ep';
            $dbParams['ep'] = $submittedEp;
        } elseif ($providerChanged && !$targetIsManual) {
            try {
                $mapRow = $this->db->fetchOne(
                    'SELECT provider_endpoint, wholesale_cost FROM provider_service_mappings WHERE LOWER(provider_id) = :pid AND service_key = :sk LIMIT 1',
                    ['pid' => $canonicalProvLower, 'sk' => (string)$existing['service_key']]
                );
                if ($mapRow) {
                    if (!empty($mapRow['provider_endpoint'])) {
                        $updates[] = 'endpoint = :ep';
                        $dbParams['ep'] = (string)$mapRow['provider_endpoint'];
                        $updates[] = 'provider_schema_verified = 1';
                    }
                    if (!$wholesaleExplicitlyChanged && isset($mapRow['wholesale_cost']) && (float)$mapRow['wholesale_cost'] >= 0) {
                        $updates[] = 'wholesale_cost = :wc';
                        $dbParams['wc'] = (float)$mapRow['wholesale_cost'];
                        $autoMappedWholesale = true;
                    }
                }
            } catch (Throwable) {
            }
        }
        $reason = trim((string)($b['reason'] ?? ''));
        $allowBelowCost = !empty($b['allow_below_cost']) && filter_var($b['allow_below_cost'], FILTER_VALIDATE_BOOLEAN);
        $priceOrCostModified = false;

        if (array_key_exists('wholesale_cost', $b) && !$autoMappedWholesale) {
            if (!is_numeric($b['wholesale_cost']) || !is_finite((float)$b['wholesale_cost']) || (float)$b['wholesale_cost'] < 0) {
                Response::error('Wholesale cost must be a finite non-negative number.', 422);
            }
            $reqWholesale = max(0.0, round((float)$b['wholesale_cost'], 2));
            if ($targetIsManual) {
                if (abs($reqWholesale - (float)$existing['wholesale_cost']) >= 0.01) {
                    Response::error('External wholesale_cost cannot be overwritten on an internal_manual service.', 422);
                }
            } else {
                if (abs($reqWholesale - (float)$existing['wholesale_cost']) >= 0.01) {
                    $priceOrCostModified = true;
                }
                $updates[] = 'wholesale_cost = :wc';
                $dbParams['wc'] = $reqWholesale;
            }
        }
        if (array_key_exists('internal_fulfilment_cost', $b)) {
            if (!is_numeric($b['internal_fulfilment_cost']) || !is_finite((float)$b['internal_fulfilment_cost']) || (float)$b['internal_fulfilment_cost'] < 0) {
                Response::error('Internal fulfilment cost must be a finite non-negative number.', 422);
            }
            $reqIfc = max(0.0, round((float)$b['internal_fulfilment_cost'], 2));
            if (abs($reqIfc - (float)($existing['internal_fulfilment_cost'] ?? 0)) >= 0.01) {
                $priceOrCostModified = true;
            }
            $updates[] = 'internal_fulfilment_cost = :ifc';
            $dbParams['ifc'] = $reqIfc;
        }
        if (array_key_exists('selling_price', $b) || array_key_exists('price', $b)) {
            $rawSp = array_key_exists('selling_price', $b) ? $b['selling_price'] : $b['price'];
            if (!is_numeric($rawSp) || !is_finite((float)$rawSp) || (float)$rawSp < 0) {
                Response::error('Selling price must be a finite non-negative number.', 422);
            }
            $reqSp = max(0.0, round((float)$rawSp, 2));
            if (abs($reqSp - (float)$existing['selling_price']) >= 0.01) {
                $priceOrCostModified = true;
            }
            $updates[] = 'selling_price = :sp';
            $dbParams['sp'] = $reqSp;
        }
        if ($priceOrCostModified && ($admin['role'] ?? '') !== 'superadmin') {
            Response::forbidden('Only Super Admin can change service selling prices or costs.');
        }
        if (isset($b['processing_type']) && in_array($b['processing_type'], ['instant', 'manual'], true)) {
            $updates[] = 'processing_type = :pt';
            $dbParams['pt'] = $b['processing_type'];
        }
        if (array_key_exists('manual_label', $b)) {
            $updates[] = 'manual_label = :ml';
            $dbParams['ml'] = trim((string)$b['manual_label']) ?: 'Manual Processing';
        }
        if (array_key_exists('estimated_turnaround', $b)) {
            $updates[] = 'estimated_turnaround = :eta';
            $dbParams['eta'] = trim((string)$b['estimated_turnaround']) ?: null;
        }
        if (isset($b['slip_type_supported'])) {
            $updates[] = 'slip_type_supported = :sts';
            $dbParams['sts'] = !empty($b['slip_type_supported']) ? 1 : 0;
        }
        $targetActive = (bool)($existing['is_active'] ?? false);
        if (isset($b['is_active']) || isset($b['enabled'])) {
            $act = isset($b['is_active']) ? (bool)$b['is_active'] : (bool)$b['enabled'];
            $targetActive = $act;
            $updates[] = 'is_active = :act';
            $dbParams['act'] = $act ? 1 : 0;
        }
        if (isset($b['required_fields']) && is_array($b['required_fields'])) {
            $cleanRf = [];
            foreach ($b['required_fields'] as $rf) {
                $s = trim((string)$rf);
                if ($s !== '') {
                    $cleanRf[] = $s;
                }
            }
            $updates[] = 'required_fields = :rf';
            $dbParams['rf'] = json_encode(array_values(array_unique($cleanRf)));
        }

        $targetSelling = $dbParams['sp'] ?? (float)$existing['selling_price'];
        $targetWholesale = $dbParams['wc'] ?? (float)$existing['wholesale_cost'];
        $targetInternalCost = $dbParams['ifc'] ?? (float)($existing['internal_fulfilment_cost'] ?? 0);
        $costFloor = $targetIsManual ? $targetInternalCost : $targetWholesale;
        $costLabel = $targetIsManual ? 'internal fulfilment cost' : 'wholesale cost';

        if ($targetActive && (float)$targetSelling <= 0) {
            Response::error('Cannot activate a service without a positive configured selling price.', 422);
        }

        $belowCostOverrideUsed = false;
        if (($priceOrCostModified || $targetActive) && (float)$targetSelling < (float)$costFloor) {
            if (($admin['role'] ?? '') === 'superadmin' && $allowBelowCost && strlen($reason) >= 5) {
                $belowCostOverrideUsed = true;
            } else {
                Response::error(
                    'Customer selling price (₦' . number_format((float)$targetSelling, 2) . ') cannot be lower than ' . $costLabel . ' (₦' . number_format((float)$costFloor, 2) . ') without an explicit Super Admin override and reason (min 5 characters).',
                    422
                );
            }
        }

        if (!empty($updates)) {
            $updates[] = 'updated_at = NOW()';
            $this->db->execute('UPDATE service_catalogue SET ' . implode(', ', $updates) . ' WHERE id = :id', $dbParams);
        }

        $fresh = $this->db->fetchOne(
            'SELECT s.id, s.category_id, s.service_key as `key`, s.service_key, s.name, s.description,
                    s.selling_price as price, s.selling_price, s.wholesale_cost, s.internal_fulfilment_cost, s.fulfilment_mode,
                    s.sla_hours, s.internal_manual_eligible, s.provider_schema_verified,
                    s.provider_id as provider, s.provider_id, s.endpoint, s.is_active, s.required_fields, s.slip_type_supported,
                    s.processing_type, s.manual_label, s.estimated_turnaround,
                    COALESCE(c.code, c.name, "nin_verification") as category, c.name as category_name
             FROM service_catalogue s
             LEFT JOIN service_categories c ON c.id = s.category_id
             WHERE s.id = :id LIMIT 1',
            ['id' => $existing['id']]
        );
        if ($fresh) {
            $freshIsManual = strtolower((string)($fresh['fulfilment_mode'] ?? '')) === 'internal_manual'
                || strtolower((string)($fresh['provider_id'] ?? '')) === 'hambak_manual';
            if (!$freshIsManual) {
                SchemaSync::syncProviderServiceMapping(
                    $this->db,
                    (string)$fresh['provider_id'],
                    (string)$fresh['service_key'],
                    (string)$fresh['endpoint'],
                    (float)$fresh['wholesale_cost'],
                    !empty($fresh['is_active']) ? 1 : 0
                );
            }
            $fresh['price'] = (float)$fresh['price'];
            $fresh['selling_price'] = (float)$fresh['selling_price'];
            $fresh['wholesale_cost'] = (float)$fresh['wholesale_cost'];
            $fresh['internal_fulfilment_cost'] = (float)($fresh['internal_fulfilment_cost'] ?? 0);
            $fresh['fulfilment_mode'] = (string)($fresh['fulfilment_mode'] ?? 'provider_instant');
            $fresh['is_active'] = (bool)$fresh['is_active'];
            $fresh['enabled'] = (bool)$fresh['is_active'];
            $fresh['slip_type_supported'] = (bool)$fresh['slip_type_supported'];
            $rfDecoded = is_string($fresh['required_fields'] ?? null) ? json_decode($fresh['required_fields'], true) : [];
            $fresh['required_fields'] = is_array($rfDecoded) ? array_values($rfDecoded) : [];
        }

        $this->recordAdminAudit($admin, 'ADMIN_CATALOG_SERVICE_UPDATED', [
            'service_key' => $existing['service_key'],
            'previous_value' => [
                'selling_price' => (float)$existing['selling_price'],
                'wholesale_cost' => (float)$existing['wholesale_cost'],
                'internal_fulfilment_cost' => (float)($existing['internal_fulfilment_cost'] ?? 0),
                'provider_id' => $existing['provider_id'] ?? null,
                'is_active' => (bool)$existing['is_active'],
            ],
            'new_value' => [
                'selling_price' => (float)$targetSelling,
                'wholesale_cost' => (float)$targetWholesale,
                'internal_fulfilment_cost' => (float)$targetInternalCost,
                'provider_id' => $fresh['provider_id'] ?? null,
                'is_active' => $fresh['is_active'] ?? null,
            ],
            'fulfilment_mode' => $fresh['fulfilment_mode'] ?? null,
            'below_cost_override' => $belowCostOverrideUsed,
            'reason' => $reason !== '' ? $reason : null,
        ], $request, 'service_catalogue', (string)$existing['service_key']);

        Response::success(['service' => $fresh], 'Catalog service updated successfully.');
    }

    public function deleteCatalogService(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $keyOrId = trim((string)($params['key'] ?? ''));

        $existing = $this->db->fetchOne(
            'SELECT id, service_key, name, selling_price, wholesale_cost, provider_id FROM service_catalogue WHERE service_key = :sk OR id = :id LIMIT 1',
            ['sk' => $keyOrId, 'id' => $keyOrId]
        );
        if (!$existing) {
            Response::notFound('Service not found in catalog.');
        }

        $sk = (string)$existing['service_key'];
        $refChecks = 0;
        foreach (['verification_records', 'modification_requests', 'enrolment_orders'] as $tbl) {
            try {
                $cRow = $this->db->fetchOne("SELECT COUNT(*) as cnt FROM {$tbl} WHERE service_key = :sk", ['sk' => $sk]);
                $refChecks += (int)($cRow['cnt'] ?? 0);
            } catch (Throwable) {
            }
        }

        if ($refChecks > 0) {
            Response::error(
                "This service has {$refChecks} historical order/verification record(s) and cannot be permanently deleted. Deactivate it instead.",
                409
            );
        }

        $this->db->execute('DELETE FROM provider_service_mappings WHERE service_key = :sk', ['sk' => $sk]);
        $this->db->execute('DELETE FROM service_catalogue WHERE id = :id', ['id' => $existing['id']]);

        $this->recordAdminAudit($admin, 'ADMIN_CATALOG_SERVICE_DELETED', [
            'id' => $existing['id'],
            'service_key' => $sk,
            'previous_value' => [
                'name' => $existing['name'],
                'provider_id' => $existing['provider_id'] ?? null,
                'selling_price' => isset($existing['selling_price']) ? (float)$existing['selling_price'] : null,
                'wholesale_cost' => isset($existing['wholesale_cost']) ? (float)$existing['wholesale_cost'] : null,
            ],
        ], $request, 'service_catalogue', $sk);

        Response::success(['deleted_key' => $sk], 'Service deleted from catalog.');
    }

    private function maskSecret(string $val): string
    {
        if ($val === '') {
            return '';
        }
        $len = strlen($val);
        if ($len <= 8) {
            return str_repeat('•', $len);
        }
        return substr($val, 0, 5) . '••••••••' . substr($val, -4);
    }

    private function sanitizeProviderRow(array $p): array
    {
        $cfgFile = __DIR__ . '/../config/config.php';
        $baseCfg = file_exists($cfgFile) ? require $cfgFile : [];
        $id = strtolower((string)($p['id'] ?? ''));
        $envCfg = $baseCfg['providers'][$id] ?? [];

        $apiKey = (string)($p['api_key'] ?? '') ?: (string)($envCfg['api_key'] ?? '');
        $secKey = (string)($p['secret_key'] ?? '') ?: (string)($envCfg['secret_key'] ?? '');
        $pubKey = (string)($p['public_key'] ?? '') ?: (string)($envCfg['public_key'] ?? '');

        $p['is_active'] = (bool)$p['is_active'];
        $p['is_default'] = (bool)$p['is_default'];
        $p['balance'] = (float)$p['balance'];
        $p['timeout_seconds'] = (int)($p['timeout_seconds'] ?? 30);

        $p['has_api_key'] = !empty($apiKey);
        $p['has_secret_key'] = !empty($secKey);
        $p['has_public_key'] = !empty($pubKey);
        $p['is_configured'] = ($id === 'hambak_manual')
            ? $p['is_active']
            : ($p['has_api_key'] || $p['has_secret_key']);

        $p['api_key_masked'] = $this->maskSecret($apiKey ?: $secKey);
        $p['secret_key_masked'] = $this->maskSecret($secKey);
        $p['public_key_masked'] = $this->maskSecret($pubKey);

        // Do not leak raw secret values in GET listings
        $p['api_key'] = '';
        $p['secret_key'] = '';
        $p['public_key'] = $pubKey !== '' ? $this->maskSecret($pubKey) : '';
        return $p;
    }

    public function providers(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $providers = $this->db->fetchAll('SELECT * FROM providers ORDER BY provider_type ASC, is_default DESC, name ASC');
        $primaryId = '2sureverify';

        $manualMeta = null;
        try {
            $staffCntRow = $this->db->fetchOne(
                'SELECT COUNT(*) as c FROM users WHERE status = "active" AND (role = "staff" OR assigned_permissions LIKE "%manual_fulfilment%" OR assigned_permissions LIKE "%modifications%" OR assigned_permissions LIKE "%enrolments%" OR assigned_permissions LIKE "%printing%")'
            );
            $skuCntRow = $this->db->fetchOne(
                'SELECT COUNT(*) as c FROM service_catalogue WHERE is_active = 1 AND (LOWER(COALESCE(provider_id, "")) = "hambak_manual" OR LOWER(COALESCE(fulfilment_mode, "")) = "internal_manual")'
            );
            $openManualModRow = $this->db->fetchOne(
                'SELECT COUNT(*) as c FROM modification_requests WHERE status IN ("pending", "under_review", "assigned", "processing", "query_required") AND (LOWER(COALESCE(provider_id, "")) = "hambak_manual" OR LOWER(COALESCE(fulfilment_mode, "")) = "internal_manual")'
            );
            $manualMeta = [
                'active_staff_count' => (int)($staffCntRow['c'] ?? 0),
                'manual_services_count' => (int)($skuCntRow['c'] ?? 0),
                'open_manual_orders' => (int)($openManualModRow['c'] ?? 0),
            ];
        } catch (Throwable) {
        }

        foreach ($providers as &$p) {
            if (!empty($p['is_default']) && in_array($p['provider_type'] ?? '', ['identity', 'verification'], true)) {
                $primaryId = $p['id'];
            }
            $p = $this->sanitizeProviderRow($p);
            if (strtolower((string)($p['id'] ?? '')) === 'hambak_manual' && $manualMeta !== null) {
                $p['desk_stats'] = $manualMeta;
            }
        }

        $routing = [
            'active_verification_provider' => $primaryId,
            'bvn_primary_provider' => $primaryId,
            'bvn_fallback_provider' => $primaryId === '2sureverify' ? 'veripine' : '2sureverify',
            'bvn_auto_fallback' => true,
            'identity_auto_fallback' => true,
        ];
        try {
            $rRows = $this->db->fetchAll(
                'SELECT setting_key, setting_value FROM system_settings WHERE setting_key IN ("active_verification_provider", "bvn_primary_provider", "bvn_fallback_provider", "bvn_auto_fallback", "identity_auto_fallback")'
            );
            foreach ($rRows as $rr) {
                $k = (string)$rr['setting_key'];
                $v = (string)$rr['setting_value'];
                if (in_array($k, ['bvn_auto_fallback', 'identity_auto_fallback'], true)) {
                    $routing[$k] = filter_var($v, FILTER_VALIDATE_BOOLEAN);
                } elseif ($v !== '') {
                    $routing[$k] = $v;
                }
            }
        } catch (Throwable) {
        }

        $mappings = [];
        try {
            $mapRows = $this->db->fetchAll(
                'SELECT psm.*, s.name as service_name, s.selling_price
                 FROM provider_service_mappings psm
                 LEFT JOIN service_catalogue s ON s.service_key = psm.service_key
                 WHERE LOWER(COALESCE(psm.provider_id, "")) NOT IN ("hambak_manual", "internal_manual")
                 ORDER BY psm.provider_id ASC, psm.service_key ASC'
            );
            foreach ($mapRows as $mr) {
                $mr['wholesale_cost'] = (float)($mr['wholesale_cost'] ?? 0);
                $mr['selling_price'] = isset($mr['selling_price']) ? (float)$mr['selling_price'] : null;
                $mr['is_active'] = (bool)($mr['is_active'] ?? true);
                $mappings[] = $mr;
            }
        } catch (Throwable) {
        }

        Response::success([
            'primaryProviderId' => $primaryId,
            'providers' => $providers,
            'routing' => $routing,
            'provider_service_mappings' => $mappings,
        ]);
    }

    public function saveProvider(Request $request, array $params = []): void
    {
        $admin = Auth::requireRole($request, ['superadmin']);
        $id = $params['id'] ?? (string)$request->input('id', '');
        $body = $request->getBody();

        if (empty($id)) {
            Response::error('Provider ID required.', 422);
            return;
        }

        $existing = $this->db->fetchOne('SELECT * FROM providers WHERE id = :id', ['id' => $id]);

        $cleanSecret = static function ($submitted, ?string $fallback) {
            if ($submitted === null) {
                return $fallback ?? '';
            }
            $val = trim((string)$submitted);
            if ($val === '' || str_contains($val, '••••')) {
                return $fallback ?? '';
            }
            return $val;
        };

        $name = isset($body['name']) && trim((string)$body['name']) !== ''
            ? trim((string)$body['name'])
            : ($existing['name'] ?? ucfirst($id));
        $type = isset($body['provider_type']) && trim((string)$body['provider_type']) !== ''
            ? trim((string)$body['provider_type'])
            : ($existing['provider_type'] ?? 'telecom');
        $url = isset($body['base_url']) && trim((string)$body['base_url']) !== ''
            ? trim((string)$body['base_url'])
            : ($existing['base_url'] ?? 'https://api.example.com');
        $apiKey = $cleanSecret($body['api_key'] ?? null, $existing['api_key'] ?? '');
        $secretKey = $cleanSecret($body['secret_key'] ?? null, $existing['secret_key'] ?? '');
        $publicKey = $cleanSecret($body['public_key'] ?? null, $existing['public_key'] ?? '');
        $isActive = isset($body['is_active']) ? ($body['is_active'] ? 1 : 0) : (int)($existing['is_active'] ?? 1);
        $isDefault = isset($body['is_default']) ? ($body['is_default'] ? 1 : 0) : (int)($existing['is_default'] ?? 0);
        $timeout = isset($body['timeout_seconds']) ? max(5, (int)$body['timeout_seconds']) : (int)($existing['timeout_seconds'] ?? 30);

        if (strtolower(trim((string)$id)) === 'hambak_manual') {
            $type = 'internal';
            $url = 'internal://hambak-manual';
            $apiKey = '';
            $secretKey = '';
            $publicKey = '';
            $isDefault = 0;
            $timeout = 0;
        }

        if ($isDefault === 1) {
            $this->db->execute(
                'UPDATE providers SET is_default = 0 WHERE provider_type = :pt AND id != :id',
                ['pt' => $type, 'id' => $id]
            );
            if ($type === 'telecom') {
                $this->db->execute(
                    'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
                     VALUES ("set_act_tel", "active_telecom_provider", :v1, "providers", "Active Telecom Provider")
                     ON DUPLICATE KEY UPDATE setting_value = :v2',
                    ['v1' => $id, 'v2' => $id]
                );
            } elseif ($type === 'identity' || $type === 'verification') {
                $this->syncIdentityProviderState(strtolower($id));
            } elseif ($type === 'payment') {
                $this->db->execute(
                    'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
                     VALUES ("set_act_pay", "active_payment_gateway", :v1, "payment", "Active Payment Gateway")
                     ON DUPLICATE KEY UPDATE setting_value = :v2',
                    ['v1' => $id, 'v2' => $id]
                );
            }
        }

        $this->db->execute(
            'INSERT INTO providers (id, name, provider_type, base_url, api_key, secret_key, public_key, is_active, is_default, timeout_seconds, balance, last_ping_status)
             VALUES (:id, :name, :type, :url, :key, :skey, :pkey, :act, :def, :to, :bal, "untested")
             ON DUPLICATE KEY UPDATE
                name = :name2,
                provider_type = :type2,
                base_url = :url2,
                api_key = :key2,
                secret_key = :skey2,
                public_key = :pkey2,
                is_active = :act2,
                is_default = :def2,
                timeout_seconds = :to2,
                updated_at = NOW()',
            [
                'id' => $id,
                'name' => $name,
                'type' => $type,
                'url' => $url,
                'key' => $apiKey,
                'skey' => $secretKey,
                'pkey' => $publicKey,
                'act' => $isActive,
                'def' => $isDefault,
                'to' => $timeout,
                'bal' => (float)($existing['balance'] ?? 0.00),
                'name2' => $name,
                'type2' => $type,
                'url2' => $url,
                'key2' => $apiKey,
                'skey2' => $secretKey,
                'pkey2' => $publicKey,
                'act2' => $isActive,
                'def2' => $isDefault,
                'to2' => $timeout,
            ]
        );

        $this->recordAdminAudit($admin, 'ADMIN_PROVIDER_SAVED', [
            'provider_id' => $id,
            'credentials_updated' => ($apiKey !== ($existing['api_key'] ?? '') || $secretKey !== ($existing['secret_key'] ?? '') || $publicKey !== ($existing['public_key'] ?? '')),
            'previous_value' => $existing ? [
                'name' => $existing['name'] ?? null,
                'provider_type' => $existing['provider_type'] ?? null,
                'base_url' => $existing['base_url'] ?? null,
                'is_active' => (bool)($existing['is_active'] ?? false),
                'is_default' => (bool)($existing['is_default'] ?? false),
                'timeout_seconds' => (int)($existing['timeout_seconds'] ?? 30),
            ] : null,
            'new_value' => [
                'name' => $name,
                'provider_type' => $type,
                'base_url' => $url,
                'is_active' => (bool)$isActive,
                'is_default' => (bool)$isDefault,
                'timeout_seconds' => $timeout,
            ],
        ], $request, 'provider', (string)$id);

        $row = $this->db->fetchOne('SELECT * FROM providers WHERE id = :id', ['id' => $id]);
        Response::success(['provider' => $row ? $this->sanitizeProviderRow($row) : null], "Provider {$name} configuration saved");
    }

    public function testProvider(Request $request, array $params): void
    {
        $admin = Auth::requireSuperAdmin($request);
        $id = strtolower(trim((string)($params['id'] ?? '')));
        $prov = $this->db->fetchOne('SELECT * FROM providers WHERE id = :id', ['id' => $id]);

        if (!$prov) {
            Response::error('Provider not found', 404);
            return;
        }

        $operational = false;
        $latency = 0;
        $balance = null;
        $message = '';

        $diagnostics = null;

        try {
            if ($id === 'veripine') {
                $adapter = new VeripineAdapter();
                $ping = $adapter->ping();
                $operational = ($ping['status'] ?? '') === 'operational';
                $latency = (int)($ping['latency_ms'] ?? 0);
                $balance = isset($ping['balance']) ? (float)$ping['balance'] : null;
                $message = (string)($ping['message'] ?? 'Veripine connectivity test completed.');
            } elseif ($id === '2sureverify') {
                $adapter = new TwoSureVerifyAdapter();
                $ping = $adapter->ping();
                $operational = ($ping['status'] ?? '') === 'operational';
                $latency = (int)($ping['latency_ms'] ?? 0);
                $message = (string)($ping['message'] ?? '2SureVerify connectivity test completed.');
            } elseif ($id === 'thegreendome') {
                $adapter = new TheGreenDomeAdapter();
                $ping = $adapter->ping();
                $operational = ($ping['status'] ?? '') === 'operational';
                $latency = (int)($ping['latency_ms'] ?? 0);
                $diagnostics = is_array($ping['diagnostics'] ?? null) ? $ping['diagnostics'] : null;
                $message = (string)($ping['message'] ?? 'TheGreenDome connectivity test completed.');
            } elseif ($id === 'ulamadata') {
                $adapter = new UlamaDataAdapter();
                $balRes = $adapter->checkBalance();
                $operational = !empty($balRes['success']);
                $latency = (int)($balRes['latency_ms'] ?? 0);
                $balance = isset($balRes['balance']) ? (float)$balRes['balance'] : null;
                $message = "UlamaData gateway connected (Balance: ₦" . number_format((float)$balance, 2) . ")";
            } elseif ($id === 'vtpass') {
                $adapter = new VtpassAdapter();
                $balRes = $adapter->checkBalance();
                $operational = !empty($balRes['success']);
                $latency = (int)($balRes['latency_ms'] ?? 0);
                $balance = isset($balRes['balance']) ? (float)$balRes['balance'] : null;
                $message = "VTpass gateway connected (Balance: ₦" . number_format((float)$balance, 2) . ")";
            } elseif ($id === 'paystack') {
                $cfg = file_exists(__DIR__ . '/../config/config.php') ? require __DIR__ . '/../config/config.php' : [];
                $secret = getenv('PAYSTACK_SECRET_KEY') ?: (!empty($prov['secret_key']) ? (string)$prov['secret_key'] : (!empty($prov['api_key']) ? (string)$prov['api_key'] : (string)($cfg['providers']['paystack']['secret_key'] ?? '')));
                if ($secret === '') {
                    throw new Exception('Paystack Secret Key is not configured.');
                }
                $start = microtime(true);
                $ch = curl_init(rtrim((string)($prov['base_url'] ?: 'https://api.paystack.co'), '/') . '/balance');
                curl_setopt_array($ch, [
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $secret, 'Accept: application/json'],
                    CURLOPT_TIMEOUT => 12,
                    CURLOPT_SSL_VERIFYPEER => true,
                ]);
                $raw = curl_exec($ch);
                $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
                $err = curl_error($ch);
                curl_close($ch);
                $latency = (int)round((microtime(true) - $start) * 1000);
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if ($raw === false || $code >= 400 || empty($decoded['status'])) {
                    $errMsg = is_array($decoded) ? ($decoded['message'] ?? "HTTP {$code}") : ($err ?: "HTTP {$code}");
                    throw new Exception("Paystack error: {$errMsg}");
                }
                $operational = true;
                if (isset($decoded['data'][0]['balance'])) {
                    $balance = ((float)$decoded['data'][0]['balance']) / 100.0;
                }
                $message = "Paystack API authenticated successfully ({$latency}ms).";
            } elseif ($id === 'flutterwave') {
                $start = microtime(true);
                $adapter = new \HambakTech\Adapters\Payment\FlutterwaveAdapter();
                $testRes = $adapter->testConnection();
                $latency = (int)($testRes['latency_ms'] ?? round((microtime(true) - $start) * 1000));
                if (empty($testRes['operational'])) {
                    throw new Exception((string)($testRes['message'] ?? 'Flutterwave authentication failed.'));
                }
                $operational = true;
                $balance = isset($testRes['balance']) ? (float)$testRes['balance'] : null;
                $message = (string)($testRes['message'] ?? "Flutterwave API authenticated successfully ({$latency}ms).");
            } elseif ($id === 'termii') {
                $smsCfgRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "sms_config" LIMIT 1');
                $smsCfg = ($smsCfgRow && !empty($smsCfgRow['setting_value'])) ? json_decode((string)$smsCfgRow['setting_value'], true) : [];
                $termiiKey = trim((string)($prov['api_key'] ?: ($smsCfg['termii_api_key'] ?? (getenv('TERMII_API_KEY') ?: ''))));
                if ($termiiKey === '') {
                    throw new Exception('Termii API key is not configured in Providers or Messaging settings.');
                }
                $start = microtime(true);
                $baseUrl = rtrim((string)(!empty($prov['base_url']) && $prov['base_url'] !== 'https://api.example.com' ? $prov['base_url'] : 'https://api.ng.termii.com'), '/');
                $ch = curl_init($baseUrl . '/api/get-balance?api_key=' . urlencode($termiiKey));
                curl_setopt_array($ch, [
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_HTTPHEADER => ['Accept: application/json'],
                    CURLOPT_TIMEOUT => 12,
                    CURLOPT_SSL_VERIFYPEER => true,
                ]);
                $raw = curl_exec($ch);
                $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
                $err = curl_error($ch);
                curl_close($ch);
                $latency = (int)round((microtime(true) - $start) * 1000);
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if ($raw === false || $code >= 400 || !is_array($decoded) || !isset($decoded['balance'])) {
                    $errMsg = is_array($decoded) ? ($decoded['message'] ?? "HTTP {$code}") : ($err ?: "HTTP {$code}");
                    throw new Exception("Termii error: {$errMsg}");
                }
                $operational = true;
                $balance = (float)$decoded['balance'];
                $currency = (string)($decoded['currency'] ?? 'NGN');
                $message = "Termii SMS gateway connected (Balance: {$currency} " . number_format($balance, 2) . ", {$latency}ms).";
            } elseif ($id === 'hambak_manual') {
                $start = microtime(true);
                $staffRow = $this->db->fetchOne(
                    'SELECT COUNT(*) as c FROM users WHERE status = "active" AND (role = "staff" OR assigned_permissions LIKE "%manual_fulfilment%" OR assigned_permissions LIKE "%modifications%" OR assigned_permissions LIKE "%enrolments%" OR assigned_permissions LIKE "%printing%")'
                );
                $skuRow = $this->db->fetchOne(
                    'SELECT COUNT(*) as c FROM service_catalogue WHERE is_active = 1 AND (LOWER(COALESCE(provider_id, "")) = "hambak_manual" OR LOWER(COALESCE(fulfilment_mode, "")) = "internal_manual")'
                );
                $queueRow = $this->db->fetchOne(
                    'SELECT COUNT(*) as c FROM modification_requests WHERE status IN ("pending", "under_review", "assigned", "processing", "query_required") AND (LOWER(COALESCE(provider_id, "")) = "hambak_manual" OR LOWER(COALESCE(fulfilment_mode, "")) = "internal_manual")'
                );
                $staffCnt = (int)($staffRow['c'] ?? 0);
                $skuCnt = (int)($skuRow['c'] ?? 0);
                $openCnt = (int)($queueRow['c'] ?? 0);
                $latency = (int)round((microtime(true) - $start) * 1000);
                if (empty($prov['is_active'])) {
                    throw new Exception('HAMBAK MANUAL Internal Fulfilment Desk is currently disabled.');
                }
                $operational = true;
                $message = "HAMBAK MANUAL Desk operational ({$staffCnt} active operators, {$skuCnt} routed SKUs, {$openCnt} active desk orders).";
            } else {
                $message = "Unknown provider '{$id}'";
            }
        } catch (Throwable $e) {
            $operational = false;
            $message = $e->getMessage();
        }

        $pingStatus = $operational ? 'operational' : (str_contains(strtolower($message), 'not configured') ? 'unconfigured' : 'error');
        $this->db->execute(
            'UPDATE providers
             SET last_ping_status = :st,
                 last_ping_latency = :lat,
                 balance = COALESCE(:bal, balance),
                 last_ping_at = NOW()
             WHERE id = :id',
            [
                'st' => $pingStatus,
                'lat' => $latency,
                'bal' => $balance,
                'id' => $id,
            ]
        );

        $this->recordAdminAudit($admin, 'ADMIN_PROVIDER_TESTED', [
            'provider_id' => $id,
            'operational' => $operational,
            'status' => $pingStatus,
            'latency_ms' => $latency,
        ], $request);

        if (!$operational) {
            $httpStatus = ($pingStatus === 'unconfigured') ? 400 : 502;
            Response::error($message ?: "Provider {$prov['name']} test failed.", $httpStatus, [
                'operational' => false,
                'provider' => $id,
                'latency_ms' => $latency,
                'status' => $pingStatus,
                'diagnostics' => $diagnostics,
            ]);
            return;
        }

        Response::success([
            'success' => true,
            'operational' => true,
            'provider' => $id,
            'balance' => $balance,
            'message' => $message,
            'latency_ms' => $latency,
        ]);
    }

    public function providerLogs(Request $request): void
    {
        Auth::requirePermission($request, 'services');

        $provider = strtolower(trim((string)$request->query('provider', 'all')));
        $statusGroup = strtolower(trim((string)$request->query('status_group', 'all')));
        $search = trim((string)$request->query('search', ''));
        $rawFrom = trim((string)$request->query('date_from', ''));
        $rawTo = trim((string)$request->query('date_to', ''));
        $dateFrom = preg_match('/^\d{4}-\d{2}-\d{2}$/', $rawFrom) ? $rawFrom : '';
        $dateTo = preg_match('/^\d{4}-\d{2}-\d{2}$/', $rawTo) ? $rawTo : '';
        $page = max(1, (int)$request->query('page', 1));
        $limit = min(100, max(10, (int)$request->query('limit', 50)));
        $offset = ($page - 1) * $limit;

        $where = 'WHERE 1=1 ';
        $params = [];

        if ($provider !== '' && $provider !== 'all') {
            $where .= 'AND LOWER(provider_id) = :prov ';
            $params['prov'] = $provider;
        }
        if ($statusGroup === '2xx') {
            $where .= 'AND status_code BETWEEN 200 AND 299 ';
        } elseif ($statusGroup === '4xx') {
            $where .= 'AND status_code BETWEEN 400 AND 499 ';
        } elseif ($statusGroup === '5xx') {
            $where .= 'AND (status_code >= 500 OR status_code = 0) ';
        } elseif ($statusGroup === 'error') {
            $where .= 'AND (status_code >= 400 OR status_code = 0) ';
        }
        if ($dateFrom !== '') {
            $where .= 'AND created_at >= :df ';
            $params['df'] = $dateFrom . ' 00:00:00';
        }
        if ($dateTo !== '') {
            $where .= 'AND created_at <= :dt ';
            $params['dt'] = $dateTo . ' 23:59:59';
        }
        if ($search !== '') {
            $where .= 'AND (endpoint LIKE :q1 OR reference LIKE :q2 OR provider_id LIKE :q3 OR method LIKE :q4) ';
            $like = '%' . $search . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
            $params['q4'] = $like;
        }

        $countRow = $this->db->fetchOne("SELECT COUNT(*) as total FROM provider_logs {$where}", $params);
        $total = (int)($countRow['total'] ?? 0);

        // Two-step deferred ID fetch prevents MySQL SQLSTATE[HY001]: 1038 Out of sort memory on LONGTEXT blobs
        $idRows = $this->db->fetchAll(
            "SELECT id FROM provider_logs {$where} ORDER BY created_at DESC LIMIT " . (int)$limit . " OFFSET " . (int)$offset,
            $params
        );
        $logs = [];
        if (!empty($idRows)) {
            $ids = array_values(array_filter(array_column($idRows, 'id')));
            if (!empty($ids)) {
                $placeholders = [];
                $idParams = [];
                foreach ($ids as $idx => $lid) {
                    $ph = ':pl_' . $idx;
                    $placeholders[] = $ph;
                    $idParams['pl_' . $idx] = $lid;
                }
                $logs = $this->db->fetchAll(
                    'SELECT id, provider_id, provider_id AS provider, endpoint, method, status_code,
                            LEFT(request_body, 8000) as request_body,
                            LEFT(response_body, 8000) as response_body,
                            latency_ms, reference, created_at
                     FROM provider_logs
                     WHERE id IN (' . implode(', ', $placeholders) . ')',
                    $idParams
                );
                foreach ($logs as &$logRow) {
                    $logRow['provider'] = (string)($logRow['provider'] ?? $logRow['provider_id'] ?? 'unknown');
                    $logRow['endpoint'] = Security::sanitizeProviderUrl((string)($logRow['endpoint'] ?? ''));
                    if (isset($logRow['request_body']) && $logRow['request_body'] !== null) {
                        $logRow['request_body'] = Security::sanitizeProviderLogPayload($logRow['request_body'], 4000);
                    }
                    if (isset($logRow['response_body']) && $logRow['response_body'] !== null) {
                        $logRow['response_body'] = Security::sanitizeProviderLogPayload($logRow['response_body'], 4000);
                    }
                }
                unset($logRow);
                $orderMap = array_flip($ids);
                usort($logs, static fn($a, $b) => ($orderMap[$a['id']] ?? PHP_INT_MAX) <=> ($orderMap[$b['id']] ?? PHP_INT_MAX));
            }
        }
        Response::success([
            'logs' => $logs,
            'pagination' => [
                'total' => $total,
                'page' => $page,
                'limit' => $limit,
                'total_pages' => max(1, (int)ceil($total / $limit)),
            ],
        ]);
    }

    // =========================================================================
    // 14. SLIP TEMPLATES & NIN SLIP MANAGEMENT
    // =========================================================================
    public function slipTemplates(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        VerificationController::ensureSlipSchemaAndDefaults($this->db);

        $rows = $this->db->fetchAll('SELECT * FROM slip_templates ORDER BY display_order ASC, name ASC');
        $templates = array_map([VerificationController::class, 'formatSlipRow'], $rows);

        Response::success(['templates' => $templates]);
    }

    public function uploadSlipSpecimen(Request $request): void
    {
        Auth::requirePermission($request, 'services');

        $decoded = null;
        $ext = null;
        $allowedMimes = [
            'image/png'  => 'png',
            'image/jpeg' => 'jpg',
            'image/jpg'  => 'jpg',
            'image/webp' => 'webp',
        ];

        // 1. Check multipart file upload first
        if (!empty($_FILES['file']['tmp_name']) && is_uploaded_file($_FILES['file']['tmp_name'])) {
            $tmpPath = $_FILES['file']['tmp_name'];
            $size = (int)($_FILES['file']['size'] ?? 0);
            if ($size <= 0 || $size > 5 * 1024 * 1024) {
                Response::error('Specimen image must be under 5MB.', 422);
            }
            $decoded = file_get_contents($tmpPath);
        } else {
            // 2. Base64 data URI upload
            $fileData = (string)($request->input('file_data') ?? $request->input('file_base64') ?? '');
            if (!preg_match('/^data:([a-zA-Z0-9\/\+.-]+);base64,(.+)$/s', $fileData, $matches)) {
                Response::error('Please choose a valid PNG, JPG, JPEG, or WebP specimen image.', 422);
            }
            $declaredMime = strtolower($matches[1]);
            if (!isset($allowedMimes[$declaredMime])) {
                Response::error('Unsupported image format. Please upload a PNG, JPG, JPEG, or WebP file.', 422);
            }
            $decoded = base64_decode($matches[2], true);
            if ($decoded === false || $decoded === '') {
                Response::error('Could not decode uploaded image data.', 422);
            }
            if (strlen($decoded) > 5 * 1024 * 1024) {
                Response::error('Specimen image exceeds the 5MB maximum limit.', 422);
            }
        }

        if ($decoded === false || $decoded === null || $decoded === '') {
            Response::error('Failed to process uploaded specimen image.', 422);
        }

        // Inspect decoded bytes with finfo + getimagesizefromstring + active-script guard
        $finfo = finfo_open(FILEINFO_MIME_TYPE);
        $detectedMime = $finfo ? strtolower((string)finfo_buffer($finfo, $decoded)) : '';
        if ($finfo) {
            finfo_close($finfo);
        }
        if (!isset($allowedMimes[$detectedMime])) {
            Response::error('Unsupported or disguised image format. Please upload a genuine PNG, JPG, JPEG, or WebP file.', 422);
        }
        $imgInfo = @getimagesizefromstring($decoded);
        if (!$imgInfo || empty($imgInfo[0]) || empty($imgInfo[1])) {
            Response::error('Uploaded file is not a valid raster image.', 422);
        }
        if (preg_match('/<\?php|<\?=|<script\b/i', $decoded)) {
            Response::error('Uploaded file contains disallowed active content.', 422);
        }
        $ext = $allowedMimes[$detectedMime];

        $parentUploads = dirname(HAMBAKTECH_ROOT) . '/uploads';
        $uploadDir = is_dir($parentUploads)
            ? ($parentUploads . '/slips')
            : (HAMBAKTECH_ROOT . '/uploads/slips');
        if (!is_dir($uploadDir) && !mkdir($uploadDir, 0750, true) && !is_dir($uploadDir)) {
            Response::error('Failed to initialize server upload directory.', 500);
        }
        $htaccessPath = $uploadDir . '/.htaccess';
        if (!file_exists($htaccessPath)) {
            @file_put_contents($htaccessPath, "<IfModule mod_php.c>\n    php_flag engine off\n</IfModule>\nOptions -Indexes -ExecCGI\n<FilesMatch \"\\.(php[0-9]?|phtml|phar|cgi|pl|sh)$\">\n    Require all denied\n</FilesMatch>\n");
        }

        $safeFilename = 'specimen_' . time() . '_' . bin2hex(random_bytes(6)) . '.' . $ext;
        $targetPath = $uploadDir . '/' . $safeFilename;
        if (file_put_contents($targetPath, $decoded) === false) {
            Response::error('Failed to store uploaded specimen image.', 500);
        }
        @chmod($targetPath, 0640);

        Response::success([
            'url' => '/uploads/slips/' . $safeFilename,
            'filename' => $safeFilename,
        ], 'Specimen image uploaded successfully.');
    }

    public function saveSlipTemplate(Request $request, array $params = []): void
    {
        $admin = Auth::requirePermission($request, 'services');
        VerificationController::ensureSlipSchemaAndDefaults($this->db);

        $id = trim((string)($params['id'] ?? $request->input('id', '')));
        $body = $request->getBody();
        $reason = trim((string)($body['reason'] ?? ''));

        if (empty($id)) {
            $id = 'tpl_' . strtolower(bin2hex(random_bytes(4)));
        }

        $existing = $this->db->fetchOne('SELECT * FROM slip_templates WHERE id = :id LIMIT 1', ['id' => $id]);

        $name = array_key_exists('name', $body) ? trim((string)$body['name']) : ($existing['name'] ?? 'Slip Template');
        if ($name === '') {
            Response::error('Slip name cannot be empty.', 422);
        }

        $slipCode = array_key_exists('slip_code', $body)
            ? (trim((string)$body['slip_code']) ?: null)
            : ($existing['slip_code'] ?? null);
        $category = array_key_exists('category', $body)
            ? strtoupper(trim((string)$body['category']))
            : ($existing['category'] ?? 'NIN');

        $existingPrice = isset($existing['price']) && $existing['price'] !== null ? round((float)$existing['price'], 2) : null;
        $priceChanged = false;
        if (array_key_exists('price', $body)) {
            if ($body['price'] === '' || $body['price'] === null) {
                $price = null;
                $priceChanged = ($existingPrice !== null);
            } else {
                if (!is_numeric($body['price']) || !is_finite((float)$body['price']) || (float)$body['price'] < 0) {
                    Response::error('Slip price must be a finite non-negative number or blank.', 422);
                }
                $price = max(0.0, round((float)$body['price'], 2));
                $priceChanged = ($existingPrice === null || abs($price - $existingPrice) >= 0.01);
            }
        } else {
            $price = $existingPrice;
        }

        if ($priceChanged && ($admin['role'] ?? '') !== 'superadmin') {
            Response::forbidden('Only Super Admin can configure or modify slip prices.');
        }

        $demoImg = array_key_exists('demo_image_url', $body)
            ? trim((string)$body['demo_image_url'])
            : ($existing['demo_image_url'] ?? '/assets/aistudio/IMG_0483_23e1a1e1.png');
        $description = array_key_exists('description', $body)
            ? trim((string)$body['description'])
            : ($existing['description'] ?? '');
        $supportedService = array_key_exists('supported_service', $body)
            ? trim((string)$body['supported_service'])
            : ($existing['supported_service'] ?? 'all_nin');
        $isActive = array_key_exists('is_active', $body)
            ? (filter_var($body['is_active'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0)
            : (int)($existing['is_active'] ?? 0);
        if ($isActive === 1 && ($price === null || $price <= 0)) {
            Response::error('Cannot activate a slip template without a positive configured price.', 422);
        }

        $displayOrder = array_key_exists('display_order', $body)
            ? max(0, (int)$body['display_order'])
            : (int)($existing['display_order'] ?? 1);
        $isRecommended = array_key_exists('is_recommended', $body)
            ? (filter_var($body['is_recommended'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0)
            : (int)($existing['is_recommended'] ?? 0);
        $badge = array_key_exists('badge', $body)
            ? (trim((string)$body['badge']) ?: null)
            : ($existing['badge'] ?? null);
        if ($isRecommended && empty($badge)) {
            $badge = 'Recommended';
        }
        $watermark = array_key_exists('watermark_text', $body)
            ? (trim((string)$body['watermark_text']) ?: 'SAMPLE SPECIMEN')
            : ($existing['watermark_text'] ?? 'SAMPLE SPECIMEN');

        $this->db->execute(
            'INSERT INTO slip_templates
             (id, slip_code, name, category, price, demo_image_url, description, supported_service, is_active, display_order, is_recommended, badge, watermark_text)
             VALUES
             (:id, :scode, :name, :cat, :price, :img, :desc, :sup, :act, :ord, :rec, :bdg, :wmark)
             ON DUPLICATE KEY UPDATE
                slip_code = VALUES(slip_code),
                name = VALUES(name),
                category = VALUES(category),
                price = VALUES(price),
                demo_image_url = VALUES(demo_image_url),
                description = VALUES(description),
                supported_service = VALUES(supported_service),
                is_active = VALUES(is_active),
                display_order = VALUES(display_order),
                is_recommended = VALUES(is_recommended),
                badge = VALUES(badge),
                watermark_text = VALUES(watermark_text)',
            [
                'id' => $id,
                'scode' => $slipCode,
                'name' => $name,
                'cat' => $category,
                'price' => $price,
                'img' => $demoImg,
                'desc' => $description,
                'sup' => $supportedService,
                'act' => $isActive,
                'ord' => $displayOrder,
                'rec' => $isRecommended,
                'bdg' => $badge,
                'wmark' => $watermark,
            ]
        );

        $row = $this->db->fetchOne('SELECT * FROM slip_templates WHERE id = :id', ['id' => $id]);
        $this->recordAdminAudit($admin, 'ADMIN_SLIP_TEMPLATE_SAVED', [
            'previous_value' => $existing ? [
                'name' => $existing['name'] ?? null,
                'price' => $existingPrice,
                'is_active' => (bool)($existing['is_active'] ?? false),
            ] : null,
            'new_value' => [
                'name' => $name,
                'price' => $price,
                'is_active' => (bool)$isActive,
            ],
            'price_changed' => $priceChanged,
            'reason' => $reason !== '' ? $reason : null,
        ], $request, 'slip_template', $id);

        Response::success([
            'template' => $row ? VerificationController::formatSlipRow($row) : null,
        ], 'Slip template saved successfully');
    }

    public function deleteSlipTemplate(Request $request, array $params): void
    {
        $admin = Auth::requireSuperAdmin($request);
        $id = trim((string)($params['id'] ?? ''));
        $prevRow = $id !== '' ? $this->db->fetchOne('SELECT * FROM slip_templates WHERE id = :id LIMIT 1', ['id' => $id]) : null;
        $this->db->execute('DELETE FROM slip_templates WHERE id = :id', ['id' => $id]);
        $this->recordAdminAudit($admin, 'ADMIN_SLIP_TEMPLATE_DELETED', [
            'previous_value' => $prevRow ?: null,
        ], $request, 'slip_template', $id);
        Response::success(null, 'Slip template deleted');
    }

    // =========================================================================
    // 15. DIGITAL UTILITIES (CABLE & DISCO)
    // =========================================================================
    public function digitalServices(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $cable = $this->db->fetchAll('SELECT * FROM cable_packages ORDER BY provider ASC, price ASC');
        $discos = $this->db->fetchAll('SELECT * FROM electricity_discos ORDER BY name ASC');

        $activeTelecomProvider = 'ulamadata';
        try {
            $tpRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "active_telecom_provider" LIMIT 1');
            if ($tpRow && !empty($tpRow['setting_value'])) {
                $activeTelecomProvider = strtolower(trim((string)$tpRow['setting_value']));
            } else {
                $defTp = $this->db->fetchOne('SELECT id FROM providers WHERE provider_type = "telecom" AND is_default = 1 AND is_active = 1 LIMIT 1');
                if ($defTp && !empty($defTp['id'])) {
                    $activeTelecomProvider = strtolower(trim((string)$defTp['id']));
                }
            }
        } catch (Throwable) {
        }

        $telecomProviders = [];
        try {
            $tpRows = $this->db->fetchAll('SELECT id, name, is_active, is_default, last_ping_status FROM providers WHERE provider_type = "telecom" ORDER BY is_default DESC, name ASC');
            foreach ($tpRows as $tr) {
                $telecomProviders[] = [
                    'id' => (string)$tr['id'],
                    'name' => (string)$tr['name'],
                    'is_active' => (bool)$tr['is_active'],
                    'is_default' => (bool)$tr['is_default'],
                    'last_ping_status' => (string)($tr['last_ping_status'] ?? 'untested'),
                ];
            }
        } catch (Throwable) {
        }

        foreach ($cable as &$c) {
            $c['price'] = (float)$c['price'];
            $c['wholesale_cost'] = (float)($c['wholesale_cost'] ?? 0);
            $c['cost_price'] = $c['wholesale_cost'];
            $c['is_active'] = (bool)$c['is_active'];
            $c['enabled'] = (bool)$c['is_active'];
        }
        foreach ($discos as &$d) {
            $d['minimum_amount'] = (float)$d['minimum_amount'];
            $d['api_discount'] = (float)($d['api_discount'] ?? 0);
            $d['state'] = (string)($d['state'] ?? '');
            $d['is_active'] = (bool)$d['is_active'];
            $d['enabled'] = (bool)$d['is_active'];
        }

        Response::success([
            'active_telecom_provider' => $activeTelecomProvider,
            'telecom_providers' => $telecomProviders,
            'cable_packages' => $cable,
            'electricity_discos' => $discos,
        ]);
    }

    public function syncDigitalServices(Request $request): void
    {
        $tc = new TelecomController();
        $target = strtolower(trim((string)$request->input('target', 'all')));
        $recalc = filter_var($request->input('recalculate_unlocked', false), FILTER_VALIDATE_BOOLEAN);
        if ($target === 'cable') {
            $tc->adminSyncCablePackages($request);
            return;
        }
        if ($target === 'disco' || $target === 'electricity') {
            $tc->adminSyncElectricityDiscos($request);
            return;
        }

        $admin = Auth::requirePermission($request, 'services');
        $tc->ensureDataSchema();

        $activeTp = 'ulamadata';
        try {
            $tpRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "active_telecom_provider" LIMIT 1');
            if ($tpRow && !empty($tpRow['setting_value'])) {
                $activeTp = strtolower(trim((string)$tpRow['setting_value']));
            }
        } catch (Throwable) {
        }

        $adapter = $activeTp === 'vtpass' ? new VtpassAdapter() : new UlamaDataAdapter();
        $cableRes = $adapter->syncCablePackages($recalc);
        $discoRes = $adapter->syncElectricityDiscos();

        $this->recordAdminAudit($admin, 'ADMIN_DIGITAL_SERVICES_SYNCED', [
            'provider' => $activeTp,
            'cable_synced' => (int)($cableRes['synced_count'] ?? 0),
            'disco_synced' => (int)($discoRes['synced_count'] ?? 0),
        ], $request, 'digital_services', $activeTp);

        Response::success([
            'provider' => $activeTp,
            'cable' => $cableRes,
            'disco' => $discoRes,
        ], sprintf(
            'Synced %d cable packages and %d electricity DISCOs from %s.',
            (int)($cableRes['synced_count'] ?? 0),
            (int)($discoRes['synced_count'] ?? 0),
            strtoupper($activeTp)
        ));
    }

    public function saveCablePackage(Request $request, array $params = []): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $id = $params['id'] ?? (string)$request->input('id', '');
        $body = $request->getBody();
        $reason = trim((string)($body['reason'] ?? ''));
        $allowBelowCost = !empty($body['allow_below_cost']) && filter_var($body['allow_below_cost'], FILTER_VALIDATE_BOOLEAN);

        if (empty($id)) {
            $id = 'cab_' . strtolower(bin2hex(random_bytes(4)));
        }
        $prevRow = $this->db->fetchOne('SELECT * FROM cable_packages WHERE id = :id LIMIT 1', ['id' => $id]);

        $priceProvided = array_key_exists('price', $body);
        $wcProvided = array_key_exists('wholesale_cost', $body);
        $newPrice = $prevRow ? (float)$prevRow['price'] : 0.0;
        $newWc = $prevRow ? (float)($prevRow['wholesale_cost'] ?? 0) : 0.0;
        $priceOrCostChanged = false;

        if ($priceProvided) {
            if (!is_numeric($body['price']) || !is_finite((float)$body['price']) || (float)$body['price'] < 0) {
                Response::error('Cable package selling price must be a finite non-negative number.', 422);
            }
            $newPrice = round((float)$body['price'], 2);
            if (!$prevRow || abs($newPrice - (float)$prevRow['price']) >= 0.01) {
                $priceOrCostChanged = true;
            }
        }
        if ($wcProvided) {
            if (!is_numeric($body['wholesale_cost']) || !is_finite((float)$body['wholesale_cost']) || (float)$body['wholesale_cost'] < 0) {
                Response::error('Cable package wholesale cost must be a finite non-negative number.', 422);
            }
            $newWc = round((float)$body['wholesale_cost'], 2);
            if (!$prevRow || abs($newWc - (float)($prevRow['wholesale_cost'] ?? 0)) >= 0.01) {
                $priceOrCostChanged = true;
            }
        }

        if ($priceOrCostChanged && ($admin['role'] ?? '') !== 'superadmin') {
            Response::forbidden('Only Super Admin can change cable package selling prices or wholesale costs.');
        }

        $targetActive = isset($body['is_active'])
            ? (filter_var($body['is_active'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0)
            : (isset($body['enabled'])
                ? (filter_var($body['enabled'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0)
                : ($prevRow ? (int)$prevRow['is_active'] : 0));

        if ($targetActive === 1 && $newPrice <= 0) {
            Response::error('Cannot activate a cable package without a positive configured selling price.', 422);
        }

        $belowCostOverrideUsed = false;
        if ($targetActive === 1 && $newWc > 0 && $newPrice < $newWc) {
            if (($admin['role'] ?? '') === 'superadmin' && $allowBelowCost && mb_strlen($reason) >= 5) {
                $belowCostOverrideUsed = true;
            } else {
                Response::error(
                    sprintf('Cable package selling price (₦%s) cannot be lower than wholesale cost (₦%s) without an explicit Super Admin override and reason (min 5 characters).', number_format($newPrice, 2), number_format($newWc, 2)),
                    409
                );
            }
        }

        $this->db->execute(
            'INSERT INTO cable_packages (id, provider, name, code, channels, wholesale_cost, price, is_active)
             VALUES (:id, :prov, :name, :code, :chan, :wc, :pr, :act)
             ON DUPLICATE KEY UPDATE
                provider = COALESCE(:prov2, provider),
                name = COALESCE(:name2, name),
                code = COALESCE(:code2, code),
                channels = COALESCE(:chan2, channels),
                wholesale_cost = COALESCE(:wc2, wholesale_cost),
                price = COALESCE(:pr2, price),
                is_active = COALESCE(:act2, is_active)',
            [
                'id' => $id,
                'prov' => $body['provider'] ?? 'dstv',
                'name' => $body['name'] ?? 'Cable Package',
                'code' => $body['code'] ?? 'pkg-' . $id,
                'chan' => (int)($body['channels'] ?? 0),
                'wc' => $newWc,
                'pr' => $newPrice,
                'act' => $targetActive,
                'prov2' => $body['provider'] ?? null,
                'name2' => $body['name'] ?? null,
                'code2' => $body['code'] ?? null,
                'chan2' => isset($body['channels']) ? (int)$body['channels'] : null,
                'wc2' => $wcProvided ? $newWc : null,
                'pr2' => $priceProvided ? $newPrice : null,
                'act2' => (isset($body['is_active']) || isset($body['enabled'])) ? $targetActive : null,
            ]
        );

        $row = $this->db->fetchOne('SELECT * FROM cable_packages WHERE id = :id', ['id' => $id]);
        $this->recordAdminAudit($admin, 'ADMIN_CABLE_PACKAGE_SAVED', [
            'previous_value' => $prevRow ?: null,
            'new_value' => $row ?: null,
            'below_cost_override' => $belowCostOverrideUsed,
            'reason' => $reason !== '' ? $reason : null,
        ], $request, 'cable_package', (string)$id);
        Response::success(['package' => $row], 'Cable package saved');
    }

    public function deleteCablePackage(Request $request, array $params): void
    {
        $admin = Auth::requireSuperAdmin($request);
        $id = (string)($params['id'] ?? '');
        $prevRow = $id !== '' ? $this->db->fetchOne('SELECT * FROM cable_packages WHERE id = :id LIMIT 1', ['id' => $id]) : null;
        $this->db->execute('DELETE FROM cable_packages WHERE id = :id', ['id' => $id]);
        $this->recordAdminAudit($admin, 'ADMIN_CABLE_PACKAGE_DELETED', [
            'previous_value' => $prevRow ?: null,
        ], $request, 'cable_package', $id);
        Response::success(null, 'Cable package deleted');
    }

    public function saveElectricityDisco(Request $request, array $params = []): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $id = $params['id'] ?? (string)$request->input('id', '');
        $body = $request->getBody();
        $reason = trim((string)($body['reason'] ?? ''));

        if (empty($id)) {
            $id = 'disc_' . strtolower(bin2hex(random_bytes(4)));
        }
        $prevRow = $this->db->fetchOne('SELECT * FROM electricity_discos WHERE id = :id LIMIT 1', ['id' => $id]);

        $pricingChanged = false;
        $minAmount = $prevRow ? (float)$prevRow['minimum_amount'] : 500.00;
        if (array_key_exists('minimum_amount', $body)) {
            if (!is_numeric($body['minimum_amount']) || !is_finite((float)$body['minimum_amount']) || (float)$body['minimum_amount'] < 100) {
                Response::error('Minimum vending amount must be a finite number of at least ₦100.', 422);
            }
            $minAmount = round((float)$body['minimum_amount'], 2);
            if (!$prevRow || abs($minAmount - (float)$prevRow['minimum_amount']) >= 0.01) {
                $pricingChanged = true;
            }
        }

        $apiDiscountProvided = array_key_exists('api_discount', $body);
        $apiDiscount = null;
        if ($apiDiscountProvided) {
            if (!is_numeric($body['api_discount']) || !is_finite((float)$body['api_discount'])) {
                Response::error('API discount must be a finite number between 0 and 50.', 422);
            }
            $apiDiscount = max(0.0, min(50.0, round((float)$body['api_discount'], 2)));
            if (!$prevRow || !array_key_exists('api_discount', $prevRow) || abs($apiDiscount - (float)($prevRow['api_discount'] ?? 0)) >= 0.01) {
                $pricingChanged = true;
            }
        }

        $feeProvided = array_key_exists('convenience_fee', $body);
        $convenienceFee = null;
        if ($feeProvided) {
            if (!is_numeric($body['convenience_fee']) || !is_finite((float)$body['convenience_fee']) || (float)$body['convenience_fee'] < 0) {
                Response::error('Convenience fee must be a finite non-negative number.', 422);
            }
            $convenienceFee = round((float)$body['convenience_fee'], 2);
            if (!$prevRow || !array_key_exists('convenience_fee', $prevRow) || abs($convenienceFee - (float)($prevRow['convenience_fee'] ?? 0)) >= 0.01) {
                $pricingChanged = true;
            }
        }

        $maxAmtProvided = array_key_exists('max_amount', $body);
        $maxAmount = null;
        if ($maxAmtProvided) {
            if (!is_numeric($body['max_amount']) || !is_finite((float)$body['max_amount']) || (float)$body['max_amount'] < $minAmount) {
                Response::error('Maximum vending amount must be a finite number greater than or equal to minimum amount.', 422);
            }
            $maxAmount = round((float)$body['max_amount'], 2);
            if (!$prevRow || !array_key_exists('max_amount', $prevRow) || abs($maxAmount - (float)($prevRow['max_amount'] ?? 0)) >= 0.01) {
                $pricingChanged = true;
            }
        }

        $feeTypeProvided = array_key_exists('fee_type', $body);
        $feeType = null;
        if ($feeTypeProvided) {
            $ftRaw = strtolower(trim((string)$body['fee_type']));
            if (!in_array($ftRaw, ['fixed_fee', 'flat', 'percent', 'none'], true)) {
                Response::error('Fee type must be one of fixed_fee, flat, percent, or none.', 422);
            }
            $feeType = $ftRaw;
            if (!$prevRow || strtolower((string)($prevRow['fee_type'] ?? '')) !== $feeType) {
                $pricingChanged = true;
            }
        }

        $discountPctProvided = array_key_exists('discount_percent', $body);
        $discountPercent = null;
        if ($discountPctProvided) {
            if (!is_numeric($body['discount_percent']) || !is_finite((float)$body['discount_percent'])) {
                Response::error('Discount percent must be a finite number between 0 and 50.', 422);
            }
            $discountPercent = max(0.0, min(50.0, round((float)$body['discount_percent'], 2)));
            if (!$prevRow || !array_key_exists('discount_percent', $prevRow) || abs($discountPercent - (float)($prevRow['discount_percent'] ?? 0)) >= 0.01) {
                $pricingChanged = true;
            }
        }

        if ($pricingChanged && ($admin['role'] ?? '') !== 'superadmin') {
            Response::forbidden('Only Super Admin can change electricity DISCO minimum/maximum amounts, discounts, or fees.');
        }

        $targetActive = isset($body['is_active'])
            ? (filter_var($body['is_active'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0)
            : (isset($body['enabled'])
                ? (filter_var($body['enabled'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0)
                : ($prevRow ? (int)$prevRow['is_active'] : 1));

        // Read existing columns without running runtime DDL (migrations manage schema changes).
        $colNames = [];
        try {
            $cols = $this->db->fetchAll('SHOW COLUMNS FROM electricity_discos');
            foreach ($cols as $col) {
                if (!empty($col['Field'])) {
                    $colNames[] = (string)$col['Field'];
                }
            }
        } catch (Throwable) {
        }

        $this->db->execute(
            'INSERT INTO electricity_discos (id, name, code, minimum_amount, is_active)
             VALUES (:id, :name, :code, :min, :act)
             ON DUPLICATE KEY UPDATE
                name = COALESCE(:name2, name),
                code = COALESCE(:code2, code),
                minimum_amount = COALESCE(:min2, minimum_amount),
                is_active = COALESCE(:act2, is_active)',
            [
                'id' => $id,
                'name' => $body['name'] ?? 'Electricity Disco',
                'code' => $body['code'] ?? 'disco-' . $id,
                'min' => $minAmount,
                'act' => $targetActive,
                'name2' => $body['name'] ?? null,
                'code2' => $body['code'] ?? null,
                'min2' => array_key_exists('minimum_amount', $body) ? $minAmount : null,
                'act2' => (isset($body['is_active']) || isset($body['enabled'])) ? $targetActive : null,
            ]
        );

        if (isset($body['state']) && in_array('state', $colNames, true)) {
            $this->db->execute('UPDATE electricity_discos SET state = :st WHERE id = :id', [
                'st' => trim((string)$body['state']),
                'id' => $id,
            ]);
        }
        if ($apiDiscountProvided && $apiDiscount !== null && in_array('api_discount', $colNames, true)) {
            $this->db->execute('UPDATE electricity_discos SET api_discount = :disc WHERE id = :id', [
                'disc' => $apiDiscount,
                'id' => $id,
            ]);
        }
        if ($feeProvided && $convenienceFee !== null && in_array('convenience_fee', $colNames, true)) {
            $this->db->execute('UPDATE electricity_discos SET convenience_fee = :fee WHERE id = :id', [
                'fee' => $convenienceFee,
                'id' => $id,
            ]);
        }
        if ($maxAmtProvided && $maxAmount !== null && in_array('max_amount', $colNames, true)) {
            $this->db->execute('UPDATE electricity_discos SET max_amount = :mx WHERE id = :id', [
                'mx' => $maxAmount,
                'id' => $id,
            ]);
        }
        if ($feeTypeProvided && $feeType !== null && in_array('fee_type', $colNames, true)) {
            $this->db->execute('UPDATE electricity_discos SET fee_type = :ft WHERE id = :id', [
                'ft' => $feeType,
                'id' => $id,
            ]);
        }
        if ($discountPctProvided && $discountPercent !== null && in_array('discount_percent', $colNames, true)) {
            $this->db->execute('UPDATE electricity_discos SET discount_percent = :dp WHERE id = :id', [
                'dp' => $discountPercent,
                'id' => $id,
            ]);
        }

        $row = $this->db->fetchOne('SELECT * FROM electricity_discos WHERE id = :id', ['id' => $id]);
        $this->recordAdminAudit($admin, 'ADMIN_ELECTRICITY_DISCO_SAVED', [
            'previous_value' => $prevRow ?: null,
            'new_value' => $row ?: null,
            'reason' => $reason !== '' ? $reason : null,
        ], $request, 'electricity_disco', (string)$id);
        Response::success(['disco' => $row], 'Electricity disco saved');
    }

    public function deleteElectricityDisco(Request $request, array $params): void
    {
        $admin = Auth::requireSuperAdmin($request);
        $id = (string)($params['id'] ?? '');
        $prevRow = $id !== '' ? $this->db->fetchOne('SELECT * FROM electricity_discos WHERE id = :id LIMIT 1', ['id' => $id]) : null;
        $this->db->execute('DELETE FROM electricity_discos WHERE id = :id', ['id' => $id]);
        $this->recordAdminAudit($admin, 'ADMIN_ELECTRICITY_DISCO_DELETED', [
            'previous_value' => $prevRow ?: null,
        ], $request, 'electricity_disco', $id);
        Response::success(null, 'Electricity disco deleted');
    }

    // =========================================================================
    // 16. HARDWARE STORE & AGENCY ACADEMY
    // =========================================================================
    public function store(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $items = $this->db->fetchAll('SELECT * FROM store_items ORDER BY created_at DESC');
        if (empty($items)) {
            $defaults = [
                ['item_001', 'HambakTech High-Speed Thermal Receipt Printer', 'Hardware', 48500.00, 15, 'Direct USB/Bluetooth ESC/POS thermal receipt printer for NIN slips and bills.', 'active'],
                ['item_002', 'HambakTech Bluetooth Biometric Fingerprint Scanner', 'Hardware', 85000.00, 45, 'NIMC-certified optical biometric scanner with USB-C and Bluetooth for mobile NIN enrollments.', 'active'],
                ['item_003', 'Enterprise Heavy-Duty Thermal Paper Rolls (Pack of 50)', 'Consumables', 22000.00, 80, 'High-contrast 80mm premium thermal rolls engineered for barcode and slip longevity.', 'active'],
                ['item_004', 'Dual-Sided PVC ID Card Printing Machine', 'Hardware', 320000.00, 5, 'High-resolution dye-sublimation PVC card printer for authorized NIN/BVN digital plastic cards.', 'active'],
            ];
            foreach ($defaults as $d) {
                $this->db->execute(
                    'INSERT IGNORE INTO store_items (id, name, category, price, stock, description, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
                    $d
                );
            }
            $items = $this->db->fetchAll('SELECT * FROM store_items ORDER BY created_at DESC');
        }

        foreach ($items as &$i) {
            $i['price'] = (float)$i['price'];
            $i['stock'] = (int)$i['stock'];
        }

        $storeSettingsSetting = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "store_settings"');
        $settings = $storeSettingsSetting ? json_decode($storeSettingsSetting['setting_value'], true) : [
            'coming_soon' => true,
            'store_banner_url' => '',
            'contact_whatsapp' => '09155104724',
            'minimum_order_amount' => 5000,
        ];

        Response::success([
            'items' => $items,
            'settings' => $settings,
        ]);
    }

    public function storeSettings(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $storeSettingsSetting = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "store_settings"');
        $settings = $storeSettingsSetting ? json_decode($storeSettingsSetting['setting_value'], true) : [
            'coming_soon' => true,
            'store_banner_url' => '',
            'contact_whatsapp' => '09155104724',
            'minimum_order_amount' => 5000,
        ];
        Response::success(['settings' => $settings]);
    }

    public function updateStoreSettings(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $body = $request->getBody();
        $prevRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "store_settings" LIMIT 1');
        $prevSettings = $prevRow ? json_decode((string)$prevRow['setting_value'], true) : null;

        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
             VALUES ("set_store_config", "store_settings", :val, "store", "Store configurations")
             ON DUPLICATE KEY UPDATE setting_value = :val2',
            [
                'val' => json_encode($body),
                'val2' => json_encode($body),
            ]
        );

        $this->recordAdminAudit($admin, 'ADMIN_STORE_SETTINGS_UPDATED', [
            'previous_value' => $prevSettings,
            'new_value' => $body,
        ], $request, 'system_settings', 'store_settings');

        Response::success(['settings' => $body], 'Store settings saved');
    }

    public function saveStoreItem(Request $request, array $params = []): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $id = $params['id'] ?? (string)$request->input('id', '');
        $body = $request->getBody();
        $reason = trim((string)($body['reason'] ?? ''));

        if (empty($id)) {
            $id = 'item_' . strtolower(bin2hex(random_bytes(4)));
        }
        $prevRow = $this->db->fetchOne('SELECT * FROM store_items WHERE id = :id LIMIT 1', ['id' => $id]);

        $priceProvided = array_key_exists('price', $body);
        $newPrice = $prevRow ? (float)$prevRow['price'] : 0.0;
        $priceChanged = false;
        if ($priceProvided) {
            if (!is_numeric($body['price']) || !is_finite((float)$body['price']) || (float)$body['price'] < 0) {
                Response::error('Store product price must be a finite non-negative number.', 422);
            }
            $newPrice = round((float)$body['price'], 2);
            if (!$prevRow || abs($newPrice - (float)$prevRow['price']) >= 0.01) {
                $priceChanged = true;
            }
        }
        if ($priceChanged && ($admin['role'] ?? '') !== 'superadmin') {
            Response::forbidden('Only Super Admin can change store product prices.');
        }

        $targetStatus = isset($body['status']) ? trim((string)$body['status']) : ($prevRow['status'] ?? 'draft');
        if ($targetStatus === 'active' && $newPrice <= 0) {
            Response::error('Cannot activate a store product without a positive configured price.', 422);
        }

        $stockVal = isset($body['stock']) ? max(0, (int)$body['stock']) : ($prevRow ? (int)$prevRow['stock'] : 0);

        $this->db->execute(
            'INSERT INTO store_items (id, name, category, price, stock, description, image_url, status)
             VALUES (:id, :name, :cat, :pr, :stk, :desc, :img, :st)
             ON DUPLICATE KEY UPDATE
                name = COALESCE(:name2, name),
                category = COALESCE(:cat2, category),
                price = COALESCE(:pr2, price),
                stock = COALESCE(:stk2, stock),
                description = COALESCE(:desc2, description),
                image_url = COALESCE(:img2, image_url),
                status = COALESCE(:st2, status),
                updated_at = NOW()',
            [
                'id' => $id,
                'name' => $body['name'] ?? 'Store Item',
                'cat' => $body['category'] ?? 'Hardware',
                'pr' => $newPrice,
                'stk' => $stockVal,
                'desc' => $body['description'] ?? '',
                'img' => $body['image_url'] ?? '',
                'st' => $targetStatus,
                'name2' => $body['name'] ?? null,
                'cat2' => $body['category'] ?? null,
                'pr2' => $priceProvided ? $newPrice : null,
                'stk2' => isset($body['stock']) ? $stockVal : null,
                'desc2' => $body['description'] ?? null,
                'img2' => $body['image_url'] ?? null,
                'st2' => isset($body['status']) ? $targetStatus : null,
            ]
        );

        $row = $this->db->fetchOne('SELECT * FROM store_items WHERE id = :id', ['id' => $id]);
        $this->recordAdminAudit($admin, 'ADMIN_STORE_ITEM_SAVED', [
            'previous_value' => $prevRow ?: null,
            'new_value' => $row ?: null,
            'price_changed' => $priceChanged,
            'reason' => $reason !== '' ? $reason : null,
        ], $request, 'store_item', (string)$id);
        Response::success(['item' => $row], 'Store product saved');
    }

    public function deleteStoreItem(Request $request, array $params): void
    {
        $admin = Auth::requireSuperAdmin($request);
        $id = (string)($params['id'] ?? '');
        $prevRow = $id !== '' ? $this->db->fetchOne('SELECT * FROM store_items WHERE id = :id LIMIT 1', ['id' => $id]) : null;
        $this->db->execute('DELETE FROM store_items WHERE id = :id', ['id' => $id]);
        $this->recordAdminAudit($admin, 'ADMIN_STORE_ITEM_DELETED', [
            'previous_value' => $prevRow ?: null,
        ], $request, 'store_item', $id);
        Response::success(null, 'Store product deleted');
    }

    public function academy(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $courses = $this->db->fetchAll('SELECT * FROM academy_courses ORDER BY created_at DESC');
        if (empty($courses)) {
            $defaults = [
                ['crs_001', 'Nigerian VTU Business Mastery & Automated Sells', 'Beginner to Pro', '4 Weeks', 8, 15000.00, 'Learn how to generate ₦150k - ₦500k monthly reselling data, airtime, and utility tokens with zero upfront inventory.', 'enrolling'],
                ['crs_002', 'NIMC Identity Verification Agent Licensing Course', 'Professional', '6 Weeks', 12, 35000.00, 'Comprehensive compliance and software operating certification for authorized NIN and BVN slip enrollment centers.', 'enrolling'],
                ['crs_003', 'API Integration & Telecom Webhook Architecture', 'Developer', '3 Weeks', 6, 25000.00, 'Hands-on training for software engineers connecting telecommunication and fintech payment APIs.', 'draft'],
            ];
            foreach ($defaults as $d) {
                $this->db->execute(
                    'INSERT IGNORE INTO academy_courses (id, title, level, duration, modules_count, price, description, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                    $d
                );
            }
            $courses = $this->db->fetchAll('SELECT * FROM academy_courses ORDER BY created_at DESC');
        }

        foreach ($courses as &$c) {
            $c['price'] = ($c['price'] !== null && $c['price'] !== '') ? (float)$c['price'] : null;
            $c['modules_count'] = (int)$c['modules_count'];
        }

        $academySettingsSetting = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "academy_settings"');
        $settings = $academySettingsSetting ? json_decode($academySettingsSetting['setting_value'], true) : [
            'coming_soon' => true,
            'banner_url' => '',
            'enrollment_open' => true,
            'contact_email' => 'hambak901@gmail.com',
        ];

        Response::success([
            'courses' => $courses,
            'settings' => $settings,
        ]);
    }

    public function academySettings(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $academySettingsSetting = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "academy_settings"');
        $settings = $academySettingsSetting ? json_decode($academySettingsSetting['setting_value'], true) : [
            'coming_soon' => true,
            'banner_url' => '',
            'enrollment_open' => true,
            'contact_email' => 'hambak901@gmail.com',
        ];
        Response::success(['settings' => $settings]);
    }

    public function updateAcademySettings(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $body = $request->getBody();
        $prevRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "academy_settings" LIMIT 1');
        $prevSettings = $prevRow ? json_decode((string)$prevRow['setting_value'], true) : null;

        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
             VALUES ("set_academy_config", "academy_settings", :val, "academy", "Academy configurations")
             ON DUPLICATE KEY UPDATE setting_value = :val2',
            [
                'val' => json_encode($body),
                'val2' => json_encode($body),
            ]
        );

        $this->recordAdminAudit($admin, 'ADMIN_ACADEMY_SETTINGS_UPDATED', [
            'previous_value' => $prevSettings,
            'new_value' => $body,
        ], $request, 'system_settings', 'academy_settings');

        Response::success(['settings' => $body], 'Academy settings saved');
    }

    public function saveAcademyCourse(Request $request, array $params = []): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $id = $params['id'] ?? (string)$request->input('id', '');
        $body = $request->getBody();
        $reason = trim((string)($body['reason'] ?? ''));

        if (empty($id)) {
            $id = 'crs_' . strtolower(bin2hex(random_bytes(4)));
        }
        $prevRow = $this->db->fetchOne('SELECT * FROM academy_courses WHERE id = :id LIMIT 1', ['id' => $id]);
        $existingPrice = ($prevRow && $prevRow['price'] !== null) ? round((float)$prevRow['price'], 2) : null;

        $priceProvided = array_key_exists('price', $body);
        $newPrice = $existingPrice;
        $priceChanged = false;
        if ($priceProvided) {
            if ($body['price'] === '' || $body['price'] === null) {
                $newPrice = null;
                $priceChanged = ($existingPrice !== null);
            } else {
                if (!is_numeric($body['price']) || !is_finite((float)$body['price']) || (float)$body['price'] < 0) {
                    Response::error('Course tuition price must be a finite non-negative number or blank.', 422);
                }
                $newPrice = round((float)$body['price'], 2);
                $priceChanged = ($existingPrice === null || abs($newPrice - $existingPrice) >= 0.01);
            }
        }
        if ($priceChanged && ($admin['role'] ?? '') !== 'superadmin') {
            Response::forbidden('Only Super Admin can change academy course tuition prices.');
        }

        $targetStatus = isset($body['status']) ? trim((string)$body['status']) : ($prevRow['status'] ?? 'draft');
        $prevStatus = $prevRow ? (string)($prevRow['status'] ?? '') : '';
        if ($targetStatus === 'enrolling' && $newPrice === null && (!$prevRow || $prevStatus !== 'enrolling')) {
            Response::error('Cannot open enrollment for a course without a configured tuition price. Save as draft until priced.', 422);
        }
        $this->db->execute(
            'INSERT INTO academy_courses (id, title, level, duration, modules_count, price, description, status)
             VALUES (:id, :tit, :lvl, :dur, :mod, :pr, :desc, :st)
             ON DUPLICATE KEY UPDATE
                title = COALESCE(:tit2, title),
                level = COALESCE(:lvl2, level),
                duration = COALESCE(:dur2, duration),
                modules_count = COALESCE(:mod2, modules_count),
                price = :pr2,
                description = COALESCE(:desc2, description),
                status = COALESCE(:st2, status),
                updated_at = NOW()',
            [
                'id' => $id,
                'tit' => $body['title'] ?? 'Course Title',
                'lvl' => $body['level'] ?? 'Beginner',
                'dur' => $body['duration'] ?? '4 Weeks',
                'mod' => max(1, (int)($body['modules_count'] ?? 1)),
                'pr' => $newPrice,
                'desc' => $body['description'] ?? '',
                'st' => $targetStatus,
                'tit2' => $body['title'] ?? null,
                'lvl2' => $body['level'] ?? null,
                'dur2' => $body['duration'] ?? null,
                'mod2' => isset($body['modules_count']) ? max(1, (int)$body['modules_count']) : null,
                'pr2' => $priceProvided ? $newPrice : $existingPrice,
                'desc2' => $body['description'] ?? null,
                'st2' => isset($body['status']) ? $targetStatus : null,
            ]
        );

        $row = $this->db->fetchOne('SELECT * FROM academy_courses WHERE id = :id', ['id' => $id]);
        $this->recordAdminAudit($admin, 'ADMIN_ACADEMY_COURSE_SAVED', [
            'previous_value' => $prevRow ?: null,
            'new_value' => $row ?: null,
            'price_changed' => $priceChanged,
            'reason' => $reason !== '' ? $reason : null,
        ], $request, 'academy_course', (string)$id);
        Response::success(['course' => $row], 'Academy course saved');
    }

    public function deleteAcademyCourse(Request $request, array $params): void
    {
        $admin = Auth::requireSuperAdmin($request);
        $id = (string)($params['id'] ?? '');
        $prevRow = $id !== '' ? $this->db->fetchOne('SELECT * FROM academy_courses WHERE id = :id LIMIT 1', ['id' => $id]) : null;
        $this->db->execute('DELETE FROM academy_courses WHERE id = :id', ['id' => $id]);
        $this->recordAdminAudit($admin, 'ADMIN_ACADEMY_COURSE_DELETED', [
            'previous_value' => $prevRow ?: null,
        ], $request, 'academy_course', $id);
        Response::success(null, 'Academy course deleted');
    }

    public function reportsSettings(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'reports');
        $body = $request->getBody();
        $prevRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "reports_settings" LIMIT 1');
        $prevDecoded = ($prevRow && is_string($prevRow['setting_value'] ?? null)) ? (json_decode($prevRow['setting_value'], true) ?: []) : [];

        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
             VALUES ("set_reports_config", "reports_settings", :val, "reports", "Reports configurations")
             ON DUPLICATE KEY UPDATE setting_value = :val2',
            [
                'val' => json_encode($body),
                'val2' => json_encode($body),
            ]
        );

        $this->recordAdminAudit($admin, 'ADMIN_REPORTS_SETTINGS_UPDATED', AdminAuditService::buildDiff($prevDecoded, $body), $request, 'system_settings', 'reports_settings');
        Response::success(['settings' => $body], 'Reports settings saved');
    }

    // =========================================================================
    // 17. SMTP SERVER SETTINGS & EMAIL TEMPLATES
    // =========================================================================
    public function smtpConfig(Request $request): void
    {
        Auth::requirePermission($request, 'settings');
        $row = $this->db->fetchOne('SELECT * FROM smtp_configs LIMIT 1');
        $cfgFile = __DIR__ . '/../config/config.php';
        $baseCfg = file_exists($cfgFile) ? require $cfgFile : [];
        $mailDefaults = $baseCfg['mail'] ?? [];

        $logs = [];
        try {
            $emailLogIds = $this->db->fetchAll('SELECT id FROM email_logs ORDER BY created_at DESC LIMIT 30');
            if (!empty($emailLogIds)) {
                $ids = array_values(array_filter(array_column($emailLogIds, 'id')));
                if (!empty($ids)) {
                    $placeholders = [];
                    $idParams = [];
                    foreach ($ids as $idx => $eid) {
                        $ph = ':el_' . $idx;
                        $placeholders[] = $ph;
                        $idParams['el_' . $idx] = $eid;
                    }
                    $logs = $this->db->fetchAll(
                        'SELECT * FROM email_logs WHERE id IN (' . implode(', ', $placeholders) . ')',
                        $idParams
                    );
                    $orderMap = array_flip($ids);
                    usort($logs, static fn($a, $b) => ($orderMap[$a['id']] ?? PHP_INT_MAX) <=> ($orderMap[$b['id']] ?? PHP_INT_MAX));
                }
            }
        } catch (Throwable) {
            $logs = [];
        }

        if (!$row) {
            $defaultHost = (string)($mailDefaults['host'] ?? 'mail.hambaktech.com.ng');
            $defaultPort = (int)($mailDefaults['port'] ?? 465);
            $defaultEnc = (string)($mailDefaults['encryption'] ?? ($defaultPort === 465 ? 'ssl' : 'tls'));
            $defaultUser = (string)($mailDefaults['user'] ?? 'support@hambaktech.com.ng');
            $defaultPass = (string)($mailDefaults['password'] ?? '');
            $defaultFrom = (string)($mailDefaults['from_email'] ?? 'support@hambaktech.com.ng');
            $defaultName = (string)($mailDefaults['from_name'] ?? 'HambakTech Enterprise Mailer');

            $config = [
                'host' => $defaultHost,
                'port' => $defaultPort,
                'username' => $defaultUser,
                'password' => $defaultPass !== '' ? '••••••••' : '',
                'has_password' => $defaultPass !== '',
                'encryption' => $defaultEnc,
                'sender_email' => $defaultFrom,
                'sender_name' => $defaultName,
                'reply_to_email' => $defaultFrom,
                'reply_to' => $defaultFrom,
                'is_active' => true,
                'is_configured' => $defaultHost !== '' && $defaultPass !== '',
                'last_tested_at' => null,
                'last_test_status' => 'untested',
                'logs' => $logs,
            ];
        } else {
            $hasPw = !empty($row['password']) || !empty($mailDefaults['password']);
            $config = [
                'host' => $row['host'],
                'port' => (int)$row['port'],
                'username' => $row['username'],
                'password' => $hasPw ? '••••••••' : '',
                'has_password' => $hasPw,
                'encryption' => $row['encryption'],
                'sender_email' => $row['sender_email'],
                'sender_name' => $row['sender_name'],
                'reply_to' => $row['reply_to'],
                'reply_to_email' => $row['reply_to'],
                'is_active' => (bool)$row['is_active'],
                'is_configured' => !empty($row['host']) && $hasPw,
                'last_tested_at' => $row['last_tested_at'],
                'last_test_status' => $row['last_test_status'],
                'logs' => $logs,
            ];
        }

        Response::success([
            'config' => $config,
            'logs' => $logs,
        ]);
    }

    public function updateSmtpConfig(Request $request): void
    {
        Auth::requireRole($request, ['superadmin']);
        $b = $request->getBody();

        $host = trim((string)($b['host'] ?? 'mail.hambaktech.com.ng'));
        $port = (int)($b['port'] ?? 465);
        $user = trim((string)($b['username'] ?? 'support@hambaktech.com.ng'));
        $pw = (string)($b['password'] ?? '');
        $enc = strtolower(trim((string)($b['encryption'] ?? ($port === 465 ? 'ssl' : 'tls'))));
        if (!in_array($enc, ['ssl', 'tls', 'none'], true)) {
            $enc = 'ssl';
        }
        $from = trim((string)($b['sender_email'] ?? 'support@hambaktech.com.ng'));
        $name = trim((string)($b['sender_name'] ?? 'HambakTech Enterprise'));
        $reply = trim((string)($b['reply_to'] ?? ($b['reply_to_email'] ?? $from)));
        $isActive = isset($b['is_active']) ? ($b['is_active'] ? 1 : 0) : 1;

        $this->db->execute(
            'INSERT INTO smtp_configs (id, host, port, username, password, encryption, sender_email, sender_name, reply_to, is_active, updated_at)
             VALUES ("cfg_smtp_main", :host, :port, :user, :pw, :enc, :from, :name, :reply, :act, NOW())
             ON DUPLICATE KEY UPDATE
                host = :host2, port = :port2, username = :user2,
                password = CASE WHEN :pw2 != "" AND :pw2 != "••••••••" THEN :pw3 ELSE password END,
                encryption = :enc2, sender_email = :from2, sender_name = :name2, reply_to = :reply2, is_active = :act2, updated_at = NOW()',
            [
                'host' => $host,
                'port' => $port,
                'user' => $user,
                'pw' => ($pw === '••••••••') ? '' : $pw,
                'enc' => $enc,
                'from' => $from,
                'name' => $name,
                'reply' => $reply,
                'act' => $isActive,
                'host2' => $host,
                'port2' => $port,
                'user2' => $user,
                'pw2' => $pw,
                'pw3' => $pw,
                'enc2' => $enc,
                'from2' => $from,
                'name2' => $name,
                'reply2' => $reply,
                'act2' => $isActive,
            ]
        );

        Response::success(null, 'SMTP configuration credentials securely saved.');
    }

    public function testSmtpConnection(Request $request): void
    {
        Auth::requirePermission($request, 'settings');
        $cfgFile = __DIR__ . '/../config/config.php';
        $baseCfg = file_exists($cfgFile) ? require $cfgFile : [];
        $mailDefaults = $baseCfg['mail'] ?? [];
        $row = $this->db->fetchOne('SELECT * FROM smtp_configs WHERE is_active = 1 LIMIT 1');

        $host = trim((string)($row['host'] ?? $mailDefaults['host'] ?? 'mail.hambaktech.com.ng'));
        $port = (int)($row['port'] ?? $mailDefaults['port'] ?? 465);
        $enc = strtolower(trim((string)($row['encryption'] ?? $mailDefaults['encryption'] ?? ($port === 465 ? 'ssl' : 'tls'))));
        $user = trim((string)($row['username'] ?? $mailDefaults['user'] ?? ''));
        $pass = (string)(!empty($row['password']) ? $row['password'] : ($mailDefaults['password'] ?? ''));

        if ($host === '') {
            Response::error('SMTP host is not configured.', 400);
            return;
        }

        $target = ($enc === 'ssl') ? ('ssl://' . $host) : ('tcp://' . $host);
        $sslOptions = [
            'verify_peer' => true,
            'verify_peer_name' => true,
            'allow_self_signed' => false,
            'peer_name' => $host,
        ];
        $context = stream_context_create([
            'ssl' => $sslOptions,
        ]);
        $errno = 0;
        $errstr = '';
        $start = microtime(true);
        $socket = @stream_socket_client("{$target}:{$port}", $errno, $errstr, 12.0, STREAM_CLIENT_CONNECT, $context);
        $latencyMs = (int)round((microtime(true) - $start) * 1000);

        if (!$socket) {
            if ($row) {
                $this->db->execute('UPDATE smtp_configs SET last_tested_at = NOW(), last_test_status = "error" WHERE id = :id', ['id' => $row['id']]);
            }
            Response::error("SMTP connection failed to {$host}:{$port} ({$errstr})", 502, [
                'operational' => false,
                'host' => $host,
                'port' => $port,
                'latency_ms' => $latencyMs,
            ]);
            return;
        }

        stream_set_timeout($socket, 10);
        $readSmtp = static function ($sock): array {
            $lines = [];
            $code = 0;
            while (($line = @fgets($sock, 1024)) !== false) {
                $lines[] = trim($line);
                if (strlen($line) >= 3 && is_numeric(substr($line, 0, 3))) {
                    $code = (int)substr($line, 0, 3);
                }
                if (strlen($line) >= 4 && $line[3] === ' ') {
                    break;
                }
                if (strlen($line) < 4) {
                    break;
                }
            }
            return ['code' => $code, 'text' => implode(' | ', $lines)];
        };

        $banner = $readSmtp($socket);
        $ehloOk = false;
        $lastStep = '';
        if ($banner['code'] === 220) {
            @fwrite($socket, "EHLO hambaktech.com.ng\r\n");
            $ehlo = $readSmtp($socket);
            $ehloOk = ($ehlo['code'] === 250);
            $lastStep = $ehlo['text'];
            if ($ehloOk && $enc === 'tls') {
                @fwrite($socket, "STARTTLS\r\n");
                $startTlsResp = $readSmtp($socket);
                if ($startTlsResp['code'] === 220) {
                    foreach ($sslOptions as $optKey => $optVal) {
                        stream_context_set_option($socket, 'ssl', $optKey, $optVal);
                    }
                    $cryptoMethod = STREAM_CRYPTO_METHOD_TLS_CLIENT;
                    if (defined('STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT')) {
                        $cryptoMethod |= STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT;
                    }
                    if (defined('STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT')) {
                        $cryptoMethod |= STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT;
                    }
                    $tlsOk = @stream_socket_enable_crypto($socket, true, $cryptoMethod);
                    if (!$tlsOk) {
                        $ehloOk = false;
                        $lastStep = 'SMTP STARTTLS certificate verification failed';
                    } else {
                        @fwrite($socket, "EHLO hambaktech.com.ng\r\n");
                        $ehlo2 = $readSmtp($socket);
                        $ehloOk = ($ehlo2['code'] === 250);
                        $lastStep = $ehlo2['text'];
                    }
                } else {
                    $ehloOk = false;
                    $lastStep = 'STARTTLS rejected: ' . $startTlsResp['text'];
                }
            }
            @fwrite($socket, "QUIT\r\n");
        } else {
            $lastStep = $banner['text'] ?: 'No 220 banner received';
        }
        @fclose($socket);

        $status = $ehloOk ? 'operational' : 'error';
        if ($row) {
            $this->db->execute('UPDATE smtp_configs SET last_tested_at = NOW(), last_test_status = :st WHERE id = :id', ['st' => $status, 'id' => $row['id']]);
        }

        if (!$ehloOk) {
            Response::error("SMTP connected to {$host}:{$port} ({$enc}) but handshake failed: {$lastStep}", 502);
            return;
        }

        Response::success([
            'operational' => true,
            'host' => $host,
            'port' => $port,
            'encryption' => $enc,
            'auth_configured' => $user !== '' && $pass !== '',
            'latency_ms' => $latencyMs,
            'message' => "SMTP handshake to {$host}:{$port} ({$enc}) succeeded in {$latencyMs}ms.",
            'timestamp' => date('c'),
        ]);
    }

    public function sendTestSmtpEmail(Request $request): void
    {
        Auth::requirePermission($request, 'settings');
        $recipient = trim((string)$request->input('toEmail', $request->input('recipient', '')));
        if ($recipient === '' || !filter_var($recipient, FILTER_VALIDATE_EMAIL)) {
            Response::error('Valid recipient email address is required.', 422);
            return;
        }

        $subject = trim((string)$request->input('subject', 'HambakTech Enterprise SMTP Verification Test'));
        $bodyText = trim((string)$request->input('body', 'This is an authenticated SMTP verification message dispatched from the HambakTech Super Admin console.'));

        $mailer = new MailService();
        $res = $mailer->send(
            $recipient,
            'HambakTech Administrator',
            $subject,
            '<div style="font-family:sans-serif;padding:20px;background:#0f172a;color:#f8fafc;border-radius:8px;"><h2>HambakTech SMTP Test</h2><p>' . htmlspecialchars($bodyText) . '</p><p style="color:#94a3b8;font-size:12px;">Dispatched at ' . date('c') . '</p></div>'
        );

        if (empty($res['sent'])) {
            Response::error((string)($res['error'] ?? $res['message'] ?? 'SMTP email delivery failed.'), 502, $res);
            return;
        }

        Response::success([
            'sent' => true,
            'recipient' => $recipient,
            'details' => $res,
            'message' => "Test email delivered to {$recipient} via authenticated SMTP relay.",
        ]);
    }

    public function emailTemplates(Request $request): void
    {
        Auth::requirePermission($request, 'settings');
        $templates = $this->db->fetchAll('SELECT * FROM email_templates ORDER BY category ASC, name ASC');

        if (empty($templates)) {
            $defaultTemplates = [
                ['tpl_reg', 'registration', 'Registration & Welcome', 'Auth', 'Welcome to HambakTech Enterprise - Your Account is Ready', 'Dear {{name}}, Welcome to HambakTech Enterprise Portal. Your registered email is {{email}}.', 'Sent immediately upon customer registration.', '["name", "email", "login_url"]'],
                ['tpl_email_verif', 'email_verification', 'Email Verification', 'Auth', 'Verify Your HambakTech Email Address', 'Dear {{name}}, Please verify your email using this code: {{code}}.', 'Used for 2FA or email activation.', '["name", "code", "expiry"]'],
                ['tpl_pw_reset', 'password_reset', 'Password Reset', 'Auth', 'HambakTech Password Reset Request', 'Dear {{name}}, Reset your account password by visiting: {{reset_url}}.', 'Security password reset token.', '["name", "reset_url", "expiry"]'],
                ['tpl_wallet_fund', 'wallet_funding', 'Wallet Funding Credit', 'Wallet', 'Wallet Credit Alert: ₦{{amount}} Received', 'Dear {{name}}, Your wallet has been credited with ₦{{amount}}. New Balance: ₦{{balance}}.', 'Instant receipt for wallet funding.', '["name", "amount", "balance", "reference"]'],
                ['tpl_pay_appr', 'payment_approval', 'Payment Approval Notice', 'Wallet', 'Your Manual Deposit of ₦{{amount}} Has Been Approved', 'Dear {{name}}, Your manual transfer deposit (Ref: {{reference}}) has been verified.', 'Sent when admin approves manual transfer.', '["name", "amount", "reference", "date"]'],
                ['tpl_pay_rej', 'payment_rejection', 'Payment Rejection Notice', 'Wallet', 'Notice Concerning Your Manual Funding Request', 'Dear {{name}}, Your funding request for ₦{{amount}} was declined. Reason: {{reason}}.', 'Sent when admin rejects manual proof.', '["name", "amount", "reason", "reference"]'],
                ['tpl_txn_succ', 'transaction_success', 'Successful Transaction Receipt', 'Transactions', 'Receipt: {{service_name}} Completed Successfully', 'Dear {{name}}, Your purchase of {{service_name}} for ₦{{amount}} was delivered. Token/PIN: {{token_pin}}.', 'Delivered upon successful airtime, data, or verification.', '["name", "service_name", "amount", "token_pin", "reference"]'],
                ['tpl_txn_fail', 'transaction_failed', 'Failed Transaction Notice', 'Transactions', 'Transaction Failed - Refund Processed', 'Dear {{name}}, Your request for {{service_name}} could not be fulfilled. ₦{{amount}} has been refunded.', 'Dispatched on provider error.', '["name", "service_name", "amount", "reason", "reference"]'],
                ['tpl_txn_pend', 'transaction_pending', 'Pending Transaction Advisory', 'Transactions', 'Transaction Advisory: Order In Processing', 'Dear {{name}}, Your order for {{service_name}} (Ref: {{reference}}) is processing upstream.', 'Issued during provider queuing.', '["name", "service_name", "reference"]'],
                ['tpl_serv_res', 'service_results', 'Identity Service Result Slip', 'Services', 'Sovereign Verification Result: {{service_name}}', 'Dear {{name}}, Your NIMC/BVN verification request has concluded. Find your sovereign verification document attached.', 'Delivered with slip PDF.', '["name", "service_name", "nin", "slip_url"]'],
                ['tpl_acc_sec', 'account_security', 'Account Security Alert', 'Security', 'Security Alert: {{event_type}} on Your Account', 'Dear {{name}}, A security event ({{event_type}}) was logged from IP {{ip_address}}.', 'Instant fraud and security notice.', '["name", "event_type", "ip_address", "timestamp"]'],
                ['tpl_adm_alert', 'admin_alert', 'Administrative System Alert', 'Admin', '[URGENT] System Event Alert: {{alert_title}}', 'Attention Administrator, {{alert_message}} occurred on HambakTech production server at {{timestamp}}.', 'Critical telemetry alert for administrators.', '["alert_title", "alert_message", "severity", "timestamp"]'],
            ];

            foreach ($defaultTemplates as $dt) {
                $this->db->execute(
                    'INSERT IGNORE INTO email_templates (id, template_key, name, category, subject, html_body, description, variables, is_active)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)',
                    $dt
                );
            }
            $templates = $this->db->fetchAll('SELECT * FROM email_templates ORDER BY category ASC, name ASC');
        }

        foreach ($templates as &$t) {
            $t['variables'] = is_string($t['variables']) ? json_decode($t['variables'], true) : $t['variables'];
            $t['is_active'] = (bool)$t['is_active'];
        }

        Response::success(['templates' => $templates]);
    }

    public function updateEmailTemplate(Request $request, array $params): void
    {
        Auth::requirePermission($request, 'settings');
        $id = $params['id'] ?? '';
        $body = $request->getBody();

        $this->db->execute(
            'UPDATE email_templates 
             SET subject = COALESCE(:sub, subject),
                 html_body = COALESCE(:body, html_body),
                 is_active = COALESCE(:act, is_active),
                 updated_at = NOW()
             WHERE id = :id',
            [
                'sub' => $body['subject'] ?? null,
                'body' => $body['html_body'] ?? null,
                'act' => isset($body['is_active']) ? ($body['is_active'] ? 1 : 0) : null,
                'id' => $id,
            ]
        );

        $row = $this->db->fetchOne('SELECT * FROM email_templates WHERE id = :id', ['id' => $id]);
        Response::success(['template' => $row], 'Email template saved');
    }

    public function testEmailTemplate(Request $request, array $params): void
    {
        Auth::requirePermission($request, 'settings');
        $id = $params['id'] ?? '';
        $recipient = trim((string)$request->input('toEmail', $request->input('recipient', '')));

        if ($recipient === '' || !filter_var($recipient, FILTER_VALIDATE_EMAIL)) {
            Response::error('Valid recipient email address is required.', 422);
            return;
        }

        $tpl = $this->db->fetchOne('SELECT * FROM email_templates WHERE id = :id OR template_key = :k LIMIT 1', ['id' => $id, 'k' => $id]);
        if (!$tpl) {
            Response::error('Email template not found.', 404);
            return;
        }

        $sampleReplacements = [
            '{{name}}' => 'HambakTech Administrator',
            '{{email}}' => $recipient,
            '{{login_url}}' => 'https://www.hambaktech.com.ng/',
            '{{code}}' => '482910',
            '{{expiry}}' => '15 minutes',
            '{{reset_url}}' => 'https://www.hambaktech.com.ng/',
            '{{amount}}' => '5,000.00',
            '{{balance}}' => '12,500.00',
            '{{reference}}' => 'TEST_TPL_' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8)),
            '{{date}}' => date('Y-m-d H:i'),
            '{{reason}}' => 'Test compliance notice',
            '{{service_name}}' => 'MTN 2GB SME Data',
            '{{token_pin}}' => 'TEST-TOKEN-0000',
            '{{nin}}' => '00000000000',
            '{{slip_url}}' => 'https://www.hambaktech.com.ng/',
            '{{event_type}}' => 'Template Dispatch Test',
            '{{ip_address}}' => $request->getIp(),
            '{{timestamp}}' => date('c'),
            '{{alert_title}}' => 'System Template Preview',
            '{{alert_message}}' => 'Testing live SMTP dispatch for template ' . $tpl['name'],
            '{{severity}}' => 'INFO',
        ];

        $subject = strtr((string)$tpl['subject'], $sampleReplacements);
        $html = strtr((string)$tpl['html_body'], $sampleReplacements);

        $mailer = new MailService();
        $res = $mailer->send($recipient, 'HambakTech Administrator', '[TEST] ' . $subject, $html);

        if (empty($res['sent'])) {
            Response::error((string)($res['error'] ?? $res['message'] ?? 'Failed to dispatch template test email.'), 502, $res);
            return;
        }

        Response::success([
            'sent' => true,
            'recipient' => $recipient,
            'details' => $res,
            'message' => "Rendered test of email template #{$tpl['name']} delivered to {$recipient}.",
        ]);
    }

    // =========================================================================
    // 18. SMS GATEWAY & TEMPLATES
    // =========================================================================
    private function defaultSmsConfig(): array
    {
        return [
            'provider' => 'termii',
            'api_key' => '',
            'sender_id' => 'HAMBAKTECH',
            'route' => 'generic',
            'webhook_url' => 'https://www.hambaktech.com.ng/api/telecom/bulksms/webhook',
            'enabled' => false,
            'balance_units' => 0,
            'templates' => [
                ['id' => 'sms_tpl_1', 'key' => 'registration', 'title' => 'Welcome SMS', 'content' => 'Welcome to HambakTech Enterprise, {{user_name}}! Your wallet is active. Top up and verify NIN/data instantly at hambaktech.com.ng', 'variables' => ['user_name'], 'is_active' => true],
                ['id' => 'sms_tpl_2', 'key' => 'otp', 'title' => 'OTP Authorization Code', 'content' => 'Your HambakTech security code is {{otp_code}}. Valid for 10 minutes. NEVER disclose this code to anyone.', 'variables' => ['otp_code'], 'is_active' => true],
                ['id' => 'sms_tpl_3', 'key' => 'wallet_funding', 'title' => 'Wallet Credit Alert', 'content' => 'Credit Alert: ₦{{amount}} credited to your HambakTech wallet. Balance: ₦{{balance}}. Ref: {{reference}}', 'variables' => ['amount', 'balance', 'reference'], 'is_active' => true],
                ['id' => 'sms_tpl_4', 'key' => 'transaction_receipt', 'title' => 'Transaction Delivery Receipt', 'content' => 'Delivered: {{service_name}} of ₦{{amount}} for {{recipient}} processed. Token/Pin: {{token_or_pin}}. Ref: {{reference}}', 'variables' => ['service_name', 'amount', 'recipient', 'token_or_pin', 'reference'], 'is_active' => true],
                ['id' => 'sms_tpl_5', 'key' => 'security_alert', 'title' => 'Security Alert SMS', 'content' => 'HambakTech Security: {{security_event}} updated on your account. If unauthorized, call support immediately.', 'variables' => ['security_event'], 'is_active' => true],
            ],
        ];
    }

    public function smsConfig(Request $request): void
    {
        Auth::requirePermission($request, 'settings');
        $configSetting = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "sms_config"');
        $defaults = $this->defaultSmsConfig();
        $decoded = $configSetting ? json_decode((string)$configSetting['setting_value'], true) : [];
        if (!is_array($decoded)) {
            $decoded = [];
        }
        $config = array_merge($defaults, $decoded);
        if (empty($config['templates']) || !is_array($config['templates'])) {
            $config['templates'] = $defaults['templates'];
        }

        // Fetch real Termii wallet balance if an API key is configured
        $rawApiKey = trim((string)($config['api_key'] ?? (getenv('TERMII_API_KEY') ?: '')));
        if ($rawApiKey !== '' && ($config['provider'] ?? 'termii') === 'termii') {
            try {
                $ch = curl_init('https://api.ng.termii.com/api/get-balance?api_key=' . urlencode($rawApiKey));
                curl_setopt_array($ch, [
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_TIMEOUT => 8,
                    CURLOPT_SSL_VERIFYPEER => true,
                ]);
                $balRaw = curl_exec($ch);
                $balCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
                curl_close($ch);
                if ($balRaw !== false && $balCode >= 200 && $balCode < 300) {
                    $balData = json_decode((string)$balRaw, true);
                    if (is_array($balData) && isset($balData['balance'])) {
                        $config['balance_units'] = (float)$balData['balance'];
                    }
                }
            } catch (Throwable) {
            }
        }

        $logs = [];
        try {
            $logRows = $this->db->fetchAll('SELECT id, created_at as timestamp, recipient, message, units, status, provider, provider_reference FROM sms_logs ORDER BY created_at DESC LIMIT 50');
            foreach ($logRows as $lr) {
                $lr['units'] = (int)$lr['units'];
                $logs[] = $lr;
            }
        } catch (Throwable) {
            $logs = [];
        }

        $config['has_api_key'] = $rawApiKey !== '';
        $config['api_key_masked'] = $this->maskSecret($rawApiKey);
        $config['api_key'] = $rawApiKey !== '' ? '••••••••' : '';
        $config['logs'] = $logs;

        Response::success([
            'config' => $config,
            'logs' => $logs,
        ]);
    }

    public function updateSmsConfig(Request $request): void
    {
        Auth::requireRole($request, ['superadmin']);
        $body = $request->getBody();

        $existingRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "sms_config"');
        $existing = $existingRow ? json_decode((string)$existingRow['setting_value'], true) : [];
        if (!is_array($existing)) {
            $existing = [];
        }
        $merged = array_merge($this->defaultSmsConfig(), $existing);

        foreach (['provider', 'sender_id', 'route', 'webhook_url', 'enabled', 'balance_units', 'templates'] as $field) {
            if (array_key_exists($field, $body)) {
                $merged[$field] = $body[$field];
            }
        }

        if (isset($body['api_key'])) {
            $submittedKey = trim((string)$body['api_key']);
            if ($submittedKey !== '' && !str_contains($submittedKey, '••••')) {
                $merged['api_key'] = $submittedKey;
            }
        }

        $json = json_encode($merged);
        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
             VALUES ("set_sms_config", "sms_config", :val, "sms", "SMS gateway config")
             ON DUPLICATE KEY UPDATE setting_value = :val2',
            ['val' => $json, 'val2' => $json]
        );

        $safe = $merged;
        $safe['has_api_key'] = !empty($merged['api_key']);
        $safe['api_key'] = !empty($merged['api_key']) ? '••••••••' : '';

        Response::success(['config' => $safe], 'SMS gateway configurations updated');
    }

    public function updateSmsTemplate(Request $request, array $params): void
    {
        Auth::requirePermission($request, 'settings');
        $id = $params['id'] ?? '';
        $body = $request->getBody();

        $existingRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "sms_config"');
        $existing = $existingRow ? json_decode((string)$existingRow['setting_value'], true) : [];
        if (!is_array($existing)) {
            $existing = [];
        }
        $merged = array_merge($this->defaultSmsConfig(), $existing);
        $templates = $merged['templates'] ?? [];

        $updatedTemplate = null;
        foreach ($templates as &$tpl) {
            if (($tpl['id'] ?? '') === $id || ($tpl['key'] ?? '') === $id) {
                if (isset($body['title'])) {
                    $tpl['title'] = (string)$body['title'];
                }
                if (isset($body['content'])) {
                    $tpl['content'] = (string)$body['content'];
                }
                if (isset($body['is_active'])) {
                    $tpl['is_active'] = (bool)$body['is_active'];
                }
                $updatedTemplate = $tpl;
                break;
            }
        }

        if (!$updatedTemplate) {
            Response::error('SMS template not found.', 404);
            return;
        }

        $merged['templates'] = $templates;
        $json = json_encode($merged);
        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
             VALUES ("set_sms_config", "sms_config", :val, "sms", "SMS gateway config")
             ON DUPLICATE KEY UPDATE setting_value = :val2',
            ['val' => $json, 'val2' => $json]
        );

        Response::success(['template' => $updatedTemplate], 'SMS template text updated');
    }

    public function testSms(Request $request): void
    {
        Auth::requirePermission($request, 'settings');
        $recipient = trim((string)$request->input('phone', $request->input('recipient', '')));
        $message = trim((string)$request->input('message', ''));

        if ($recipient === '' || $message === '') {
            Response::error('Recipient phone number and message are required.', 422);
            return;
        }

        $smsService = new SmsService($this->db);
        if (!$smsService->isConfigured()) {
            Response::error('SMS Gateway API key is not configured. Save a valid Termii API key first.', 400);
            return;
        }

        $config = $smsService->getConfig();
        $res = $smsService->send($recipient, $message);
        $ok = !empty($res['sent']);
        $units = (int)($res['units'] ?? 1);
        $providerRef = (string)($res['provider_reference'] ?? '');
        $errMsg = (string)($res['error'] ?? '');

        $logEntry = [
            'id' => (string)($res['log_id'] ?? Security::generateUuid()),
            'timestamp' => date('c'),
            'recipient' => $recipient,
            'message' => $message,
            'units' => $units,
            'status' => $ok ? 'delivered' : 'failed',
            'provider_reference' => $providerRef,
        ];

        if (!$ok) {
            Response::error("SMS gateway error: {$errMsg}", 502, [
                'delivered' => false,
                'log' => $logEntry,
            ]);
            return;
        }

        $newBalance = max(0, (float)($config['balance_units'] ?? 0) - $units);
        Response::success([
            'delivered' => true,
            'recipient' => $recipient,
            'units' => $units,
            'log' => $logEntry,
            'balance_units' => $newBalance,
            'message' => "Test SMS submitted to Termii for {$recipient} (Ref: {$providerRef}).",
        ]);
    }

    // =========================================================================
    // 19. DASHBOARD MODULES
    // =========================================================================
    public function dashboardModules(Request $request): void
    {
        Auth::requirePermission($request, 'settings');
        $modules = $this->db->fetchAll('SELECT * FROM dashboard_modules ORDER BY display_order ASC');

        if (empty($modules)) {
            $defaults = [
                ['nin', 'nin', 'NIN Services', 'NIMC & BVN Sovereign Identity Verification Engine', 'ShieldCheck', 'active', 1, null, 1],
                ['telecom', 'telecom', 'Telecommunications', 'High-speed automated SME data & airtime top-up', 'Smartphone', 'active', 1, null, 2],
                ['wallet', 'wallet', 'My Wallet', 'Instant funding via Paystack, dedicated virtual account & ledger history', 'Wallet', 'active', 1, null, 3],
                ['store', 'store', 'Commercial Hardware Store', 'Certified biometric scanners, POS terminals and thermal printers', 'ShoppingBag', 'active', 1, 'Hardware devices catalogue open for pre-orders.', 4],
                ['digital', 'digital', 'Digital Services', 'Cable TV renewal, electricity token vending and scratch cards', 'Tv', 'active', 1, null, 5],
                ['academy', 'academy', 'Digital Training Academy', 'Practical ICT, design, data analysis & software development training courses', 'GraduationCap', 'active', 1, 'Online admissions and student ID verification available.', 6],
                ['reports', 'reports', 'Reports & Analytics', 'Exportable transaction statements, audit trails, and financial analytics', 'BarChart3', 'active', 1, null, 7],
                ['transactions', 'transactions', 'Transactions Ledger', 'Real-time immutable double-entry ledger records', 'Clock', 'active', 1, null, 8],
                ['orders', 'orders', 'Orders & History', 'Live status updates and vendor reference tracking', 'Layers', 'active', 1, null, 9],
                ['support', 'support', 'Support / Help Centre', '24/7 dedicated ticketing desk and agent resolution centre', 'LifeBuoy', 'active', 1, null, 10],
            ];
            foreach ($defaults as $d) {
                $this->db->execute(
                    'INSERT IGNORE INTO dashboard_modules (id, module_key, name, description, icon, status, is_visible, coming_soon_message, display_order)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    $d
                );
            }
            $modules = $this->db->fetchAll('SELECT * FROM dashboard_modules ORDER BY display_order ASC');
        }

        foreach ($modules as &$m) {
            $m['visible'] = (bool)$m['is_visible'];
            $m['order'] = (int)$m['display_order'];
        }

        Response::success(['modules' => $modules]);
    }

    public function updateDashboardModule(Request $request, array $params): void
    {
        $actor = Auth::requirePermission($request, 'settings');
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $existing = $this->db->fetchOne(
            'SELECT * FROM dashboard_modules WHERE id = :id OR module_key = :id2 LIMIT 1',
            ['id' => $id, 'id2' => $id]
        );
        if (!$existing) {
            Response::error('Dashboard module not found.', 404);
            return;
        }

        $nextName = array_key_exists('name', $body) && is_string($body['name']) && trim($body['name']) !== ''
            ? mb_substr(trim($body['name']), 0, 120)
            : (string)$existing['name'];
        $nextDesc = array_key_exists('description', $body) && is_string($body['description'])
            ? mb_substr(trim($body['description']), 0, 300)
            : (string)($existing['description'] ?? '');
        $nextIcon = array_key_exists('icon', $body) && is_string($body['icon']) && trim($body['icon']) !== ''
            ? mb_substr(trim($body['icon']), 0, 60)
            : (string)($existing['icon'] ?? 'Layers');
        $nextStatus = (string)($existing['status'] ?? 'active');
        if (array_key_exists('status', $body) && $body['status'] !== null) {
            $candStatus = strtolower(trim((string)$body['status']));
            if (!in_array($candStatus, ['active', 'coming_soon', 'disabled'], true)) {
                Response::error('Invalid module status. Use active, coming_soon, or disabled.', 422);
                return;
            }
            $nextStatus = $candStatus;
        }
        $nextVisible = array_key_exists('visible', $body)
            ? (filter_var($body['visible'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0)
            : (int)($existing['is_visible'] ?? 1);
        $nextComingSoon = array_key_exists('coming_soon_message', $body)
            ? (trim((string)($body['coming_soon_message'] ?? '')) !== '' ? mb_substr(trim((string)$body['coming_soon_message']), 0, 300) : null)
            : ($existing['coming_soon_message'] ?? null);
        $nextOrder = array_key_exists('order', $body) && $body['order'] !== null
            ? max(1, (int)$body['order'])
            : (int)($existing['display_order'] ?? 1);

        $this->db->execute(
            'UPDATE dashboard_modules
             SET name = :name,
                 description = :desc,
                 icon = :icon,
                 status = :st,
                 is_visible = :vis,
                 coming_soon_message = :cs,
                 display_order = :ord
             WHERE id = :id OR module_key = :id2',
            [
                'name' => $nextName,
                'desc' => $nextDesc,
                'icon' => $nextIcon,
                'st' => $nextStatus,
                'vis' => $nextVisible,
                'cs' => $nextComingSoon,
                'ord' => $nextOrder,
                'id' => $existing['id'],
                'id2' => $existing['module_key'],
            ]
        );

        // Keep authoritative Customer Portal config aligned when legacy module is edited
        $moduleKey = (string)($existing['module_key'] ?? $id);
        try {
            $custCfg = DashboardConfigService::getConfig($this->db, 'customer', 'published');
            $changed = false;
            foreach ($custCfg['modules'] as &$cm) {
                if (($cm['id'] ?? '') === $moduleKey) {
                    $cm['label'] = $nextName;
                    $cm['description'] = $nextDesc;
                    $cm['status'] = $nextStatus;
                    $cm['visible'] = (bool)$nextVisible;
                    if ($nextComingSoon !== null) {
                        $cm['coming_soon_message'] = $nextComingSoon;
                    } else {
                        unset($cm['coming_soon_message']);
                    }
                    $changed = true;
                    break;
                }
            }
            unset($cm);
            if ($changed) {
                DashboardConfigService::publish($this->db, 'customer', (string)$actor['email'], $custCfg);
            }
        } catch (Throwable) {
        }

        $row = $this->db->fetchOne('SELECT * FROM dashboard_modules WHERE id = :id LIMIT 1', ['id' => $existing['id']]);
        if ($row) {
            $row['visible'] = (bool)$row['is_visible'];
            $row['order'] = (int)$row['display_order'];
        }

        $this->recordAdminAudit(
            $actor,
            'LEGACY_DASHBOARD_MODULE_UPDATED',
            [
                'module_key' => $moduleKey,
                'previous' => [
                    'name' => $existing['name'] ?? null,
                    'status' => $existing['status'] ?? null,
                    'visible' => (bool)($existing['is_visible'] ?? false),
                ],
                'next' => [
                    'name' => $nextName,
                    'status' => $nextStatus,
                    'visible' => (bool)$nextVisible,
                ],
            ],
            $request,
            'dashboard_modules',
            $moduleKey
        );
        FootprintService::record(
            'admin',
            'LEGACY_DASHBOARD_MODULE_UPDATED',
            $actor,
            'dashboard_management',
            $moduleKey,
            null,
            'successful',
            null,
            null,
            ['module_key' => $moduleKey, 'status' => $nextStatus, 'visible' => (bool)$nextVisible],
            $request->getIp()
        );

        Response::success(['module' => $row], 'Dashboard module configuration saved');
    }

    // =========================================================================
    // 20. STAFF & RBAC PERMISSIONS + ROLE CATALOG / DASHBOARD ASSIGNMENT
    // =========================================================================
    public function rolesCatalog(Request $request): void
    {
        $actor = Auth::requireAnyPermission($request, ['customers', 'staff', 'settings']);
        Response::success([
            'roles' => DashboardConfigService::getRolesCatalog(),
            'dashboards' => DashboardConfigService::getDashboardsCatalog(),
            'permissions' => DashboardConfigService::ALLOWED_PERMISSIONS,
            'permission_modules' => DashboardConfigService::ALLOWED_PERMISSIONS,
            'can_assign_console_roles' => ($actor['role'] === 'superadmin'),
            'can_assign_superadmin' => ($actor['role'] === 'superadmin'),
        ]);
    }

    public function assignCustomerRole(Request $request, array $params): void
    {
        $super = Auth::requireAnyPermission($request, ['customers', 'staff']);
        $userId = trim((string)($params['id'] ?? ''));
        $newRole = strtolower(trim((string)$request->input('role', '')));
        $rawDashboard = strtolower(trim((string)$request->input('assigned_dashboard', '')));
        $rawPerms = $request->input('permissions', $request->input('assigned_permissions', null));

        if ($userId === '' || !in_array($newRole, DashboardConfigService::ALL_ROLES, true)) {
            Response::error('Valid user ID and role are required.', 422);
        }

        $targetDashboard = DashboardConfigService::normalizeDashboardKey($rawDashboard !== '' ? $rawDashboard : null, $newRole);
        if (!in_array($targetDashboard, DashboardConfigService::DASHBOARD_KEYS, true)) {
            Response::error('Invalid assigned dashboard selected.', 422);
        }

        $existing = $this->db->fetchOne('SELECT id, email, full_name, role, status, assigned_dashboard, assigned_permissions FROM users WHERE id = :id LIMIT 1', ['id' => $userId]);
        if (!$existing) {
            Response::notFound('User account not found.');
        }

        $currentRole = DashboardConfigService::normalizeRole((string)$existing['role']);
        if ((Auth::isConsoleRole($currentRole) || Auth::isConsoleRole($newRole)) && $super['role'] !== 'superadmin') {
            Response::forbidden('Only a Super Admin can assign or modify internal staff or administrator roles.');
        }

        if ($userId === $super['id'] && $currentRole === 'superadmin' && $newRole !== 'superadmin') {
            Response::forbidden('You cannot demote your own active Super Admin account.');
        }

        if ($currentRole === 'superadmin' && $newRole !== 'superadmin') {
            $activeSupers = $this->db->fetchOne('SELECT COUNT(*) AS cnt FROM users WHERE role = "superadmin" AND status = "active" AND id != :id', ['id' => $userId]);
            if ((int)($activeSupers['cnt'] ?? 0) < 1) {
                Response::forbidden('At least one active Super Admin account must remain on the platform.');
            }
        }

        if ($newRole === 'superadmin') {
            $cleanPerms = ['*'];
        } elseif (Auth::isConsoleRole($newRole)) {
            if (is_array($rawPerms)) {
                $cleanPerms = array_values(array_intersect(DashboardConfigService::ALLOWED_PERMISSIONS, array_map('strval', $rawPerms)));
                $cleanPerms = array_values(array_diff($cleanPerms, ['hacos.ceo.governance', 'hacos.role.ceo']));
            } elseif ($newRole === $currentRole && is_string($existing['assigned_permissions'] ?? null)) {
                $decoded = json_decode((string)$existing['assigned_permissions'], true);
                $cleanPerms = is_array($decoded)
                    ? array_values(array_diff($decoded, ['hacos.ceo.governance', 'hacos.role.ceo']))
                    : DashboardConfigService::getDefaultPermissionsForRole($newRole);
            } else {
                $cleanPerms = DashboardConfigService::getDefaultPermissionsForRole($newRole);
            }
        } else {
            $cleanPerms = [];
        }
        $permsJson = json_encode($cleanPerms);

        $this->db->withTransaction(function (Database $db) use ($userId, $newRole, $targetDashboard, $permsJson) {
            $db->execute(
                'UPDATE users SET role = :r, assigned_dashboard = :d, assigned_permissions = :p, updated_at = NOW() WHERE id = :id',
                ['r' => $newRole, 'd' => $targetDashboard, 'p' => $permsJson, 'id' => $userId]
            );
            $db->execute(
                'INSERT INTO user_profiles (user_id, assigned_permissions, created_at, updated_at)
                 VALUES (:uid, :p1, NOW(), NOW())
                 ON DUPLICATE KEY UPDATE assigned_permissions = :p2, updated_at = NOW()',
                ['uid' => $userId, 'p1' => $permsJson, 'p2' => $permsJson]
            );
        });

        Auth::revokeAllUserSessions($userId, 'role_or_dashboard_reassigned', true);

        $this->recordAdminAudit($super, 'ROLE_DASHBOARD_ASSIGNED', [
            'target_user_id' => $userId,
            'target_email' => $existing['email'] ?? null,
            'previous_value' => [
                'role' => $existing['role'],
                'assigned_dashboard' => $existing['assigned_dashboard'] ?? null,
            ],
            'new_value' => [
                'role' => $newRole,
                'assigned_dashboard' => $targetDashboard,
                'permissions' => $cleanPerms,
            ],
        ], $request, 'user', $userId);

        try {
            if (!empty($existing['email'])) {
                $mailer = new MailService();
                $safeName = htmlspecialchars((string)($existing['full_name'] ?: 'User'), ENT_QUOTES, 'UTF-8');
                $html = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                    . "<h2 style='margin:0 0 12px;color:#0f172a;'>Account Role & Workspace Updated</h2>"
                    . "<p style='color:#334155;'>Hello <strong>{$safeName}</strong>,</p>"
                    . "<p style='color:#334155;'>Your HAMBAKTECH account role is now <strong>" . strtoupper($newRole) . "</strong> with access to the <strong>" . strtoupper($targetDashboard) . " Dashboard</strong>.</p>"
                    . "<p style='color:#475569;font-size:13px;'>For your security, please sign in again on your next visit to activate your updated workspace permissions.</p></div>";
                $mailer->send((string)$existing['email'], (string)($existing['full_name'] ?: 'User'), 'HAMBAKTECH Access Role Updated', $html, null, MailService::NOTIFICATION_OPTIONS + ['audit_action' => 'ROLE_REASSIGN_EMAIL']);
            }
        } catch (Throwable) {
        }

        $updated = $this->hydrateCustomerRow($userId);
        Response::success([
            'customer' => $updated,
            'user' => $updated,
            'role' => $newRole,
            'assigned_dashboard' => $targetDashboard,
            'permissions' => $cleanPerms,
        ], "Role updated to {$newRole} ({$targetDashboard} dashboard). Existing sessions revoked.");
    }

    public function staff(Request $request): void
    {
        Auth::requirePermission($request, 'staff');
        try {
            $staff = $this->db->fetchAll(
                'SELECT u.id, u.email, u.full_name, u.phone_number, u.role, u.assigned_dashboard, u.kyc_status, u.tier, u.status,
                        u.assigned_permissions, u.mfa_enabled, u.must_change_password, u.password_reset_required_at, u.password_last_changed_at,
                        u.last_login_at, u.created_at,
                        p.assigned_permissions AS profile_permissions
                 FROM users u
                 LEFT JOIN user_profiles p ON p.user_id = u.id
                 WHERE u.role IN ("support", "staff", "manager", "admin", "superadmin")
                 ORDER BY FIELD(u.role, "superadmin", "admin", "manager", "staff", "support"), u.full_name ASC'
            );
        } catch (Throwable) {
            $staff = $this->db->fetchAll(
                'SELECT u.id, u.email, u.full_name, u.phone_number, u.role, u.assigned_dashboard, u.kyc_status, u.tier, u.status,
                        u.assigned_permissions, u.mfa_enabled, u.last_login_at, u.created_at,
                        p.assigned_permissions AS profile_permissions
                 FROM users u
                 LEFT JOIN user_profiles p ON p.user_id = u.id
                 WHERE u.role IN ("support", "staff", "manager", "admin", "superadmin")
                 ORDER BY FIELD(u.role, "superadmin", "admin", "manager", "staff", "support"), u.full_name ASC'
            );
        }

        foreach ($staff as &$s) {
            $r = strtolower(trim((string)($s['role'] ?? 'staff')));
            $perms = [];
            foreach ([$s['assigned_permissions'] ?? null, $s['profile_permissions'] ?? null] as $raw) {
                if (is_string($raw) && $raw !== '') {
                    $decoded = json_decode($raw, true);
                    if (is_array($decoded)) {
                        $perms = $decoded;
                        break;
                    }
                }
            }
            $r = DashboardConfigService::normalizeRole($r);
            $s['role'] = $r;
            if ($r === 'superadmin') {
                $perms = ['*'];
            } elseif (empty($perms)) {
                $perms = DashboardConfigService::getDefaultPermissionsForRole($r);
            }
            $s['assigned_dashboard'] = DashboardConfigService::normalizeDashboardKey($s['assigned_dashboard'] ?? null, $r);
            $s['permissions'] = array_values(array_unique($perms));
            $s['mfa_enabled'] = (bool)($s['mfa_enabled'] ?? false);
            $s['must_change_password'] = !empty($s['must_change_password']);
            $s['password_reset_required_at'] = $s['password_reset_required_at'] ?? null;
            $s['password_last_changed_at'] = $s['password_last_changed_at'] ?? null;
            unset($s['assigned_permissions'], $s['profile_permissions']);
        }

        Response::success(['staff' => $staff]);
    }

    public function createStaff(Request $request): void
    {
        $super = Auth::requireSuperAdmin($request);
        $fullName = trim((string)$request->input('full_name', ''));
        $email = trim(strtolower((string)$request->input('email', '')));
        $password = (string)$request->input('password', '');
        $phone = trim((string)$request->input('phone_number', '')) ?: '+2348000000000';
        $role = strtolower(trim((string)$request->input('role', 'staff')));
        $rawDashboard = strtolower(trim((string)$request->input('assigned_dashboard', '')));
        $rawPerms = $request->input('permissions', $request->input('assigned_permissions', null));
        $requirePasswordChange = filter_var($request->input('require_password_change', false), FILTER_VALIDATE_BOOLEAN);

        if (empty($fullName) || empty($email) || empty($password)) {
            Response::error('Name, email, and password are required.', 422);
            return;
        }
        if (strlen($password) < 8) {
            Response::error('Staff password must be at least 8 characters long.', 422);
            return;
        }

        $phoneNorm = ReferralEngineService::normalizePhone($phone);
        $existing = $this->db->fetchOne('SELECT id FROM users WHERE LOWER(email) = :email', ['email' => $email]);
        if ($existing) {
            Response::error('A user with this email already exists.', 409);
            return;
        }

        $dbRole = in_array($role, Auth::CONSOLE_ROLES, true) ? $role : 'staff';
        $assignedDashboard = DashboardConfigService::normalizeDashboardKey($rawDashboard !== '' ? $rawDashboard : null, $dbRole);

        $cleanPerms = DashboardConfigService::getDefaultPermissionsForRole($dbRole);
        if (is_array($rawPerms)) {
            $filtered = array_values(array_intersect(DashboardConfigService::ALLOWED_PERMISSIONS, array_map('strval', $rawPerms)));
            $filtered = array_values(array_diff($filtered, ['hacos.ceo.governance', 'hacos.role.ceo']));
            if (!empty($filtered)) {
                $cleanPerms = $filtered;
            }
        }
        if ($dbRole === 'superadmin') {
            $cleanPerms = ['*'];
        }
        $permsJson = json_encode($cleanPerms);

        $id = Security::generateUuid();
        $hash = Security::hashPassword($password);
        $refCode = (new ReferralEngineService($this->db))->generateUniqueCode('STF', 6);
        $createdById = $super['id'];

        $this->db->withTransaction(function (Database $db) use ($id, $email, $hash, $fullName, $phone, $phoneNorm, $dbRole, $assignedDashboard, $refCode, $permsJson, $requirePasswordChange, $createdById) {
            $resetReqAt = $requirePasswordChange ? date('Y-m-d H:i:s') : null;
            try {
                $db->execute(
                    'INSERT INTO users (id, email, password_hash, full_name, phone_number, phone_normalized, role, assigned_dashboard, wallet_balance, kyc_status, tier, kyc_level, referral_code, assigned_permissions, status, email_verified, must_change_password, password_reset_required_at, password_reset_by, token_version, created_at)
                     VALUES (:id, :email, :hash, :name, :phone, :pnorm, :role, :dash, 0.00, "verified", 3, 3, :ref, :perms, "active", 1, :mcp, :reqAt, :prby, 1, NOW())',
                    [
                        'id' => $id,
                        'email' => $email,
                        'hash' => $hash,
                        'name' => $fullName,
                        'phone' => $phone,
                        'pnorm' => $phoneNorm ?: null,
                        'role' => $dbRole,
                        'dash' => $assignedDashboard,
                        'ref' => $refCode,
                        'perms' => $permsJson,
                        'mcp' => $requirePasswordChange ? 1 : 0,
                        'reqAt' => $resetReqAt,
                        'prby' => $requirePasswordChange ? $createdById : null,
                    ]
                );
            } catch (Throwable) {
                $db->execute(
                    'INSERT INTO users (id, email, password_hash, full_name, phone_number, phone_normalized, role, assigned_dashboard, wallet_balance, kyc_status, tier, kyc_level, referral_code, assigned_permissions, status, email_verified, token_version, created_at)
                     VALUES (:id, :email, :hash, :name, :phone, :pnorm, :role, :dash, 0.00, "verified", 3, 3, :ref, :perms, "active", 1, 1, NOW())',
                    [
                        'id' => $id,
                        'email' => $email,
                        'hash' => $hash,
                        'name' => $fullName,
                        'phone' => $phone,
                        'pnorm' => $phoneNorm ?: null,
                        'role' => $dbRole,
                        'dash' => $assignedDashboard,
                        'ref' => $refCode,
                        'perms' => $permsJson,
                    ]
                );
            }
            $db->execute(
                'INSERT INTO user_profiles (user_id, assigned_permissions, created_at, updated_at)
                 VALUES (:uid, :perms, NOW(), NOW())
                 ON DUPLICATE KEY UPDATE assigned_permissions = :perms2, updated_at = NOW()',
                ['uid' => $id, 'perms' => $permsJson, 'perms2' => $permsJson]
            );
            $db->execute(
                'INSERT IGNORE INTO wallets (id, user_id, balance, currency, ledger_version, status, created_at)
                 VALUES (:wid, :uid, 0.00, "NGN", 0, "active", NOW())',
                ['wid' => Security::generateUuid(), 'uid' => $id]
            );
        });

        $this->recordAdminAudit($super, 'STAFF_CREATED', [
            'staff_id' => $id,
            'staff_email' => $email,
            'new_value' => [
                'role' => $dbRole,
                'assigned_dashboard' => $assignedDashboard,
                'permissions' => $cleanPerms,
                'status' => 'active',
            ],
        ], $request, 'user', $id);

        try {
            $mailer = new MailService();
            $safeName = htmlspecialchars($fullName, ENT_QUOTES, 'UTF-8');
            $html = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                . "<h2 style='margin:0 0 12px;color:#0f172a;'>Staff Account Provisioned</h2>"
                . "<p style='color:#334155;'>Hello <strong>{$safeName}</strong>,</p>"
                . "<p style='color:#334155;'>A HAMBAKTECH staff/console account has been created for <strong>{$email}</strong> with role <strong>" . strtoupper($dbRole) . "</strong> ({$assignedDashboard} workspace).</p>"
                . "<p style='color:#475569;font-size:13px;'>Sign in at <a href='https://hambaktech.com.ng/#login'>https://hambaktech.com.ng</a> using the credentials provided by your administrator.</p></div>";
            $mailer->send($email, $fullName, 'Welcome to HAMBAKTECH Operations Team', $html, null, MailService::NOTIFICATION_OPTIONS + ['audit_action' => 'STAFF_ONBOARDING_EMAIL']);
        } catch (Throwable) {
        }

        $row = $this->db->fetchOne('SELECT id, email, full_name, phone_number, role, assigned_dashboard, status, assigned_permissions FROM users WHERE id = :id', ['id' => $id]);
        if ($row) {
            $row['permissions'] = $cleanPerms;
            unset($row['assigned_permissions']);
        }
        Response::success(['staff' => $row], "Staff member {$fullName} created successfully", 201);
    }

    public function updateStaff(Request $request, array $params): void
    {
        $super = Auth::requireSuperAdmin($request);
        $id = $params['id'] ?? '';
        $body = $request->getBody();

        $existing = $this->db->fetchOne('SELECT id, email, full_name, role, assigned_dashboard, status, assigned_permissions FROM users WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$existing) {
            Response::notFound('Staff account not found.');
        }

        if ($id === $super['id'] && (
            (isset($body['status']) && $body['status'] === 'suspended') ||
            (isset($body['role']) && $body['role'] !== 'superadmin')
        )) {
            Response::forbidden('You cannot demote or suspend your own active Super Admin account.');
        }

        if (($existing['role'] ?? '') === 'superadmin' && (
            (isset($body['status']) && $body['status'] === 'suspended') ||
            (isset($body['role']) && $body['role'] !== 'superadmin')
        )) {
            $activeSupers = $this->db->fetchOne('SELECT COUNT(*) AS cnt FROM users WHERE role = "superadmin" AND status = "active" AND id != :id', ['id' => $id]);
            if ((int)($activeSupers['cnt'] ?? 0) < 1) {
                Response::forbidden('At least one active Super Admin account must remain on the platform.');
            }
        }

        $updates = [];
        $paramsDb = ['id' => $id];
        $securitySensitiveChanged = false;

        if (isset($body['role']) && in_array(strtolower((string)$body['role']), DashboardConfigService::ALL_ROLES, true)) {
            $newRole = strtolower((string)$body['role']);
            if ($newRole !== $existing['role']) {
                $securitySensitiveChanged = true;
            }
            $updates[] = 'role = :r';
            $paramsDb['r'] = $newRole;
            if (!isset($body['assigned_dashboard'])) {
                $updates[] = 'assigned_dashboard = :dash_auto';
                $paramsDb['dash_auto'] = DashboardConfigService::normalizeDashboardKey(null, $newRole);
            }
        }
        if (isset($body['assigned_dashboard']) && in_array(strtolower((string)$body['assigned_dashboard']), DashboardConfigService::DASHBOARD_KEYS, true)) {
            $newDash = strtolower((string)$body['assigned_dashboard']);
            if ($newDash !== ($existing['assigned_dashboard'] ?? '')) {
                $securitySensitiveChanged = true;
            }
            $updates[] = 'assigned_dashboard = :dash';
            $paramsDb['dash'] = $newDash;
        }
        if (isset($body['status']) && in_array($body['status'], ['active', 'suspended'], true)) {
            if ($body['status'] !== $existing['status']) {
                $securitySensitiveChanged = true;
            }
            $updates[] = 'status = :st';
            $paramsDb['st'] = $body['status'];
        }
        if (!empty($body['full_name'])) {
            $updates[] = 'full_name = :fn';
            $paramsDb['fn'] = trim((string)$body['full_name']);
        }
        if (!empty($body['phone_number'])) {
            $updates[] = 'phone_number = :pn';
            $paramsDb['pn'] = trim((string)$body['phone_number']);
            $updates[] = 'phone_normalized = :pnorm';
            $paramsDb['pnorm'] = ReferralEngineService::normalizePhone((string)$body['phone_number']) ?: null;
        }

        $rawPerms = $body['permissions'] ?? ($body['assigned_permissions'] ?? null);
        $cleanPerms = null;
        if (is_array($rawPerms)) {
            $effectiveRole = $paramsDb['r'] ?? $existing['role'];
            $filtered = array_values(array_intersect(DashboardConfigService::ALLOWED_PERMISSIONS, array_map('strval', $rawPerms)));
            if ($effectiveRole !== 'superadmin') {
                $filtered = array_values(array_diff($filtered, ['hacos.ceo.governance', 'hacos.role.ceo']));
            }
            $cleanPerms = ($effectiveRole === 'superadmin')
                ? ['*']
                : $filtered;
            $permsJson = json_encode($cleanPerms);
            $updates[] = 'assigned_permissions = :perms';
            $paramsDb['perms'] = $permsJson;
            $securitySensitiveChanged = true;
        }

        if (!empty($updates)) {
            $updates[] = 'updated_at = NOW()';
            $this->db->execute('UPDATE users SET ' . implode(', ', $updates) . ' WHERE id = :id', $paramsDb);
            if ($cleanPerms !== null) {
                $this->db->execute(
                    'INSERT INTO user_profiles (user_id, assigned_permissions, created_at, updated_at)
                     VALUES (:uid, :perms, NOW(), NOW())
                     ON DUPLICATE KEY UPDATE assigned_permissions = :perms2, updated_at = NOW()',
                    ['uid' => $id, 'perms' => json_encode($cleanPerms), 'perms2' => json_encode($cleanPerms)]
                );
            }
            if ($securitySensitiveChanged) {
                Auth::revokeAllUserSessions($id, 'staff_role_or_permissions_updated', true);
            }
        }

        $this->recordAdminAudit($super, 'STAFF_UPDATED', [
            'staff_id' => $id,
            'staff_email' => $existing['email'],
            'changes' => array_keys($body),
            'previous_value' => [
                'role' => $existing['role'] ?? null,
                'assigned_dashboard' => $existing['assigned_dashboard'] ?? null,
                'status' => $existing['status'] ?? null,
            ],
            'new_value' => [
                'role' => $paramsDb['r'] ?? ($existing['role'] ?? null),
                'assigned_dashboard' => $paramsDb['dash'] ?? ($paramsDb['dash_auto'] ?? ($existing['assigned_dashboard'] ?? null)),
                'status' => $paramsDb['st'] ?? ($existing['status'] ?? null),
                'permissions' => $cleanPerms,
            ],
        ], $request, 'user', (string)$id);

        $updated = $this->db->fetchOne('SELECT id, email, full_name, phone_number, role, assigned_dashboard, status, assigned_permissions FROM users WHERE id = :id', ['id' => $id]);
        if ($updated) {
            $rNorm = DashboardConfigService::normalizeRole((string)$updated['role']);
            $updated['role'] = $rNorm;
            $decoded = is_string($updated['assigned_permissions'] ?? null) ? json_decode($updated['assigned_permissions'], true) : [];
            $updated['permissions'] = ($rNorm === 'superadmin') ? ['*'] : ((is_array($decoded) && !empty($decoded)) ? $decoded : DashboardConfigService::getDefaultPermissionsForRole($rNorm));
            $updated['assigned_dashboard'] = DashboardConfigService::normalizeDashboardKey($updated['assigned_dashboard'] ?? null, $rNorm);
            unset($updated['assigned_permissions']);
        }
        Response::success(['staff' => $updated], 'Staff account updated');
    }

    // =========================================================================
    // 21. AUDIT LOGS
    // =========================================================================
    private function buildAuditLogFilter(Request $request): array
    {
        $search = trim((string)$request->query('search', ''));
        $action = trim((string)$request->query('action', ''));
        $outcome = strtolower(trim((string)$request->query('outcome', '')));
        $actorRole = strtolower(trim((string)$request->query('actor_role', '')));
        $startDate = trim((string)$request->query('start_date', ''));
        $endDate = trim((string)$request->query('end_date', ''));

        $where = ['1=1'];
        $params = [];

        if ($search !== '') {
            $where[] = '(user_email LIKE :s1 OR action LIKE :s2 OR ip_address LIKE :s3 OR COALESCE(details, "") LIKE :s4 OR COALESCE(entity_id, "") LIKE :s5 OR COALESCE(entity_type, "") LIKE :s6 OR COALESCE(request_reference, "") LIKE :s7)';
            $like = "%{$search}%";
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $params['s4'] = $like;
            $params['s5'] = $like;
            $params['s6'] = $like;
            $params['s7'] = $like;
        }
        if ($action !== '' && $action !== 'all') {
            $where[] = 'action = :act';
            $params['act'] = $action;
        }
        if ($outcome !== '' && $outcome !== 'all') {
            if ($outcome === 'legacy' || $outcome === 'unknown') {
                $where[] = '(outcome IS NULL OR outcome = "")';
            } else {
                $where[] = 'LOWER(COALESCE(outcome, "")) = :outc';
                $params['outc'] = $outcome;
            }
        }
        if ($actorRole !== '' && $actorRole !== 'all') {
            $where[] = 'LOWER(COALESCE(actor_role, "")) = :arole';
            $params['arole'] = $actorRole;
        }
        if ($startDate !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $startDate)) {
            $where[] = 'created_at >= :start';
            $params['start'] = $startDate . ' 00:00:00';
        }
        if ($endDate !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $endDate)) {
            $where[] = 'created_at <= :end';
            $params['end'] = $endDate . ' 23:59:59';
        }

        return ['sql' => 'WHERE ' . implode(' AND ', $where) . ' ', 'params' => $params];
    }

    public function auditLogs(Request $request): void
    {
        Auth::requirePermission($request, 'audit');
        $limit = min(200, max(10, (int)$request->query('limit', 50)));
        $page = max(1, (int)$request->query('page', 1));
        $offset = ($page - 1) * $limit;

        $filter = $this->buildAuditLogFilter($request);
        $whereSql = $filter['sql'];
        $params = $filter['params'];

        $filteredRow = $this->db->fetchOne('SELECT COUNT(*) as total FROM audit_logs ' . $whereSql, $params);
        $filteredTotal = (int)($filteredRow['total'] ?? 0);

        $idRows = $this->db->fetchAll(
            'SELECT id FROM audit_logs ' . $whereSql . 'ORDER BY created_at DESC LIMIT ' . (int)$limit . ' OFFSET ' . (int)$offset,
            $params
        );
        $logs = [];
        if (!empty($idRows)) {
            $ids = array_values(array_filter(array_column($idRows, 'id')));
            if (!empty($ids)) {
                $placeholders = [];
                $idParams = [];
                foreach ($ids as $idx => $aid) {
                    $ph = ':al_' . $idx;
                    $placeholders[] = $ph;
                    $idParams['al_' . $idx] = $aid;
                }
                $logs = $this->db->fetchAll(
                    'SELECT * FROM audit_logs WHERE id IN (' . implode(', ', $placeholders) . ')',
                    $idParams
                );
                $orderMap = array_flip($ids);
                usort($logs, static fn($a, $b) => ($orderMap[$a['id']] ?? PHP_INT_MAX) <=> ($orderMap[$b['id']] ?? PHP_INT_MAX));
            }
        }

        foreach ($logs as &$l) {
            $dec = is_string($l['details']) ? json_decode($l['details'], true) : $l['details'];
            $l['details'] = is_array($dec) ? AdminAuditService::redactDetails($dec) : $dec;
            if (empty($l['actor_role']) && is_array($dec) && !empty($dec['actor_role'])) {
                $l['actor_role'] = $dec['actor_role'];
            }
            if (empty($l['entity_type']) && is_array($dec) && !empty($dec['entity_type'])) {
                $l['entity_type'] = $dec['entity_type'];
            }
            if (empty($l['entity_id']) && is_array($dec) && isset($dec['entity_id'])) {
                $l['entity_id'] = $dec['entity_id'];
            }
            if (empty($l['outcome']) && is_array($dec) && !empty($dec['outcome'])) {
                $l['outcome'] = $dec['outcome'];
            }
            if (empty($l['request_reference']) && is_array($dec) && !empty($dec['request_reference'])) {
                $l['request_reference'] = $dec['request_reference'];
            }
        }

        $totalRow = $this->db->fetchOne('SELECT COUNT(*) as total FROM audit_logs');
        $actionRows = $this->db->fetchAll('SELECT DISTINCT action FROM audit_logs WHERE action IS NOT NULL AND action != "" ORDER BY action ASC');
        $actions = array_values(array_filter(array_column($actionRows, 'action')));
        $pages = max(1, (int)ceil($filteredTotal / $limit));

        Response::success([
            'logs' => $logs,
            'count' => count($logs),
            'total' => $filteredTotal,
            'overall_total' => (int)($totalRow['total'] ?? $filteredTotal),
            'page' => $page,
            'limit' => $limit,
            'pages' => $pages,
            'pagination' => [
                'total' => $filteredTotal,
                'page' => $page,
                'limit' => $limit,
                'pages' => $pages,
            ],
            'actions' => $actions,
        ]);
    }

    /**
     * GET /api/admin/audit-logs/export
     * Bearer-authenticated append-only audit log CSV export (never accepts JWT in query string).
     */
    public function exportAuditLogs(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'audit');
        $filter = $this->buildAuditLogFilter($request);

        $idRows = $this->db->fetchAll(
            'SELECT id FROM audit_logs ' . $filter['sql'] . 'ORDER BY created_at DESC LIMIT 2000',
            $filter['params']
        );
        $rows = [];
        if (!empty($idRows)) {
            $ids = array_values(array_filter(array_column($idRows, 'id')));
            if (!empty($ids)) {
                $placeholders = [];
                $idParams = [];
                foreach ($ids as $idx => $aid) {
                    $ph = ':ale_' . $idx;
                    $placeholders[] = $ph;
                    $idParams['ale_' . $idx] = $aid;
                }
                $rows = $this->db->fetchAll(
                    'SELECT id, created_at, action, actor_role, user_email, entity_type, entity_id, outcome, request_reference, ip_address, details
                     FROM audit_logs
                     WHERE id IN (' . implode(', ', $placeholders) . ')',
                    $idParams
                );
                $orderMap = array_flip($ids);
                usort($rows, static fn($a, $b) => ($orderMap[$a['id']] ?? PHP_INT_MAX) <=> ($orderMap[$b['id']] ?? PHP_INT_MAX));
            }
        }

        $this->recordAdminAudit($admin, 'ADMIN_AUDIT_LOGS_EXPORTED', [
            'exported_count' => count($rows),
            'action_filter' => (string)$request->query('action', 'all'),
            'outcome_filter' => (string)$request->query('outcome', 'all'),
            'start_date' => (string)$request->query('start_date', ''),
            'end_date' => (string)$request->query('end_date', ''),
        ], $request, 'audit_logs', null, 'success');

        while (ob_get_level() > 0) {
            @ob_end_clean();
        }

        $sanitizeCsv = static function (mixed $val): string {
            $str = (string)($val ?? '');
            if ($str !== '' && preg_match('/^[=+\-@\t\r]/', $str) === 1) {
                return "'" . $str;
            }
            return $str;
        };

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="hambaktech_audit_logs_' . date('Ymd_His') . '.csv"');
        header('Cache-Control: no-store, no-cache, must-revalidate');
        header('Pragma: no-cache');
        header('X-Content-Type-Options: nosniff');

        $out = fopen('php://output', 'w');
        fputcsv($out, ['ID', 'Timestamp', 'Action', 'Actor Role', 'Actor Email', 'Entity Type', 'Entity ID', 'Outcome', 'Request Ref', 'IP Address', 'Redacted Details']);
        foreach ($rows as $r) {
            $dec = is_string($r['details'] ?? null) ? json_decode($r['details'], true) : ($r['details'] ?? null);
            $safeDetails = is_array($dec) ? json_encode(AdminAuditService::redactDetails($dec), JSON_UNESCAPED_SLASHES) : (string)($r['details'] ?? '');
            fputcsv($out, [
                $sanitizeCsv($r['id'] ?? ''),
                $sanitizeCsv($r['created_at'] ?? ''),
                $sanitizeCsv($r['action'] ?? ''),
                $sanitizeCsv($r['actor_role'] ?? ''),
                $sanitizeCsv($r['user_email'] ?? 'System Internal'),
                $sanitizeCsv($r['entity_type'] ?? ''),
                $sanitizeCsv($r['entity_id'] ?? ''),
                $sanitizeCsv($r['outcome'] ?? ''),
                $sanitizeCsv($r['request_reference'] ?? ''),
                $sanitizeCsv($r['ip_address'] ?? ''),
                $sanitizeCsv($safeDetails),
            ]);
        }
        fclose($out);
        exit;
    }

    // =========================================================================
    // 22. KYC SUBMISSIONS & SERVICE SECURITY RULES
    // =========================================================================
    public function kycSubmissions(Request $request): void
    {
        Auth::requirePermission($request, 'kyc');
        $status = trim((string)$request->query('status', ''));
        $level = trim((string)$request->query('level', ''));
        $search = trim((string)$request->query('search', ''));

        $sql = 'SELECT k.*, u.full_name as user_name, u.email as user_email, u.phone_number,
                       COALESCE(u.kyc_level, u.tier, 1) as current_tier
                FROM kyc_submissions k
                LEFT JOIN users u ON u.id = k.user_id ';
        $conds = [];
        $params = [];

        if ($status !== '' && $status !== 'all') {
            if ($status === 'approved' || $status === 'verified') {
                $conds[] = 'k.status IN ("verified", "approved")';
            } else {
                $conds[] = 'k.status = :st';
                $params['st'] = $status;
            }
        }
        if ($level !== '' && $level !== 'all') {
            $conds[] = 'k.target_level = :lvl';
            $params['lvl'] = (int)$level;
        }
        if ($search !== '') {
            $conds[] = '(u.full_name LIKE :q1 OR u.email LIKE :q2 OR u.phone_number LIKE :q3 OR k.full_legal_name LIKE :q4 OR k.phone_number LIKE :q5 OR k.email LIKE :q6 OR k.nin LIKE :q7 OR k.bvn LIKE :q8 OR k.id_number LIKE :q9 OR k.verification_reference LIKE :q10 OR k.payment_reference LIKE :q11)';
            $like = "%{$search}%";
            for ($i = 1; $i <= 11; $i++) {
                $params['q' . $i] = $like;
            }
        }
        $whereSql = '';
        if (!empty($conds)) {
            $whereSql = 'WHERE ' . implode(' AND ', $conds) . ' ';
        }

        $page = max(1, (int)$request->query('page', 1));
        $limit = min(100, max(10, (int)$request->query('limit', 50)));
        $offset = ($page - 1) * $limit;

        $filteredRow = $this->db->fetchOne(
            'SELECT COUNT(*) as cnt FROM kyc_submissions k LEFT JOIN users u ON u.id = k.user_id ' . $whereSql,
            $params
        );
        $filteredTotal = (int)($filteredRow['cnt'] ?? 0);

        $idRows = $this->db->fetchAll(
            'SELECT k.id FROM kyc_submissions k LEFT JOIN users u ON u.id = k.user_id ' . $whereSql . 'ORDER BY k.created_at DESC LIMIT ' . (int)$limit . ' OFFSET ' . (int)$offset,
            $params
        );
        $rows = [];
        if (!empty($idRows)) {
            $ids = array_values(array_filter(array_column($idRows, 'id')));
            if (!empty($ids)) {
                $placeholders = [];
                $idParams = [];
                foreach ($ids as $idx => $kid) {
                    $ph = ':kyc_' . $idx;
                    $placeholders[] = $ph;
                    $idParams['kyc_' . $idx] = $kid;
                }
                $rows = $this->db->fetchAll(
                    'SELECT k.*, u.full_name as user_name, u.email as user_email, u.phone_number,
                            COALESCE(u.kyc_level, u.tier, 1) as current_tier
                     FROM kyc_submissions k
                     LEFT JOIN users u ON u.id = k.user_id
                     WHERE k.id IN (' . implode(', ', $placeholders) . ')',
                    $idParams
                );
                $orderMap = array_flip($ids);
                usort($rows, static fn($a, $b) => ($orderMap[$a['id']] ?? PHP_INT_MAX) <=> ($orderMap[$b['id']] ?? PHP_INT_MAX));
            }
        }
        foreach ($rows as &$row) {
            if (is_string($row['automated_verification_result'] ?? null)) {
                $row['automated_verification_result'] = json_decode($row['automated_verification_result'], true);
            }
            if (is_string($row['review_history'] ?? null)) {
                $row['review_history'] = json_decode($row['review_history'], true);
            }
        }

        $statsRow = $this->db->fetchOne(
            'SELECT 
                COUNT(*) as total,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) as pending,
                SUM(CASE WHEN status IN ("verified", "approved") THEN 1 ELSE 0 END) as approved,
                SUM(CASE WHEN status = "rejected" THEN 1 ELSE 0 END) as rejected,
                SUM(CASE WHEN status = "info_requested" THEN 1 ELSE 0 END) as info_requested
             FROM kyc_submissions'
        );

        $metrics = [
            'total' => (int)($statsRow['total'] ?? count($rows)),
            'pending' => (int)($statsRow['pending'] ?? 0),
            'approved' => (int)($statsRow['approved'] ?? 0),
            'rejected' => (int)($statsRow['rejected'] ?? 0),
            'info_requested' => (int)($statsRow['info_requested'] ?? 0),
        ];

        $pages = max(1, (int)ceil($filteredTotal / $limit));
        Response::success([
            'submissions' => $rows,
            'metrics' => $metrics,
            'stats' => $metrics,
            'total' => $filteredTotal,
            'page' => $page,
            'limit' => $limit,
            'pages' => $pages,
            'pagination' => [
                'total' => $filteredTotal,
                'page' => $page,
                'limit' => $limit,
                'pages' => $pages,
            ],
        ]);
    }

    public function kycSubmissionDetail(Request $request, array $params): void
    {
        Auth::requirePermission($request, 'kyc');
        $id = $params['id'] ?? '';

        $row = $this->db->fetchOne(
            'SELECT k.*, u.full_name as user_name, u.email as user_email, u.phone_number,
                    COALESCE(u.kyc_level, u.tier, 1) as current_tier
             FROM kyc_submissions k
             LEFT JOIN users u ON u.id = k.user_id
             WHERE k.id = :id',
            ['id' => $id]
        );

        if (!$row) {
            Response::error('KYC submission not found', 404);
            return;
        }

        if (is_string($row['automated_verification_result'] ?? null)) {
            $row['automated_verification_result'] = json_decode($row['automated_verification_result'], true);
        }
        if (is_string($row['review_history'] ?? null)) {
            $row['review_history'] = json_decode($row['review_history'], true);
        }

        $user = $this->db->fetchOne(
            'SELECT u.id, u.email, u.full_name, u.phone_number, u.role, u.kyc_status,
                    COALESCE(u.kyc_level, u.tier, 1) as kyc_level, u.tier, u.status, u.created_at,
                    p.address as residential_address, p.state, p.lga, p.nin, p.bvn, p.date_of_birth
             FROM users u
             LEFT JOIN user_profiles p ON p.user_id = u.id
             WHERE u.id = :uid',
            ['uid' => $row['user_id']]
        );

        Response::success([
            'submission' => $row,
            'user' => $user,
        ]);
    }

    public function reviewKycSubmission(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'kyc');
        $id = $params['id'] ?? '';
        $action = strtolower(trim((string)$request->input('action', 'approve')));
        $notes = trim((string)$request->input('notes', $request->input('review_notes', 'Compliance review completed')));
        $rejectionReason = trim((string)$request->input('rejection_reason', $request->input('reason', $notes)));
        $additionalInfo = trim((string)$request->input('additional_info_requested', $notes));

        $sub = $this->db->fetchOne('SELECT * FROM kyc_submissions WHERE id = :id', ['id' => $id]);
        if (!$sub) {
            Response::error('KYC submission not found', 404);
            return;
        }

        if (!in_array($action, ['approve', 'reject', 'request_info'], true)) {
            Response::error('Invalid review action. Use approve, reject, or request_info.', 422);
            return;
        }

        $newStatus = match ($action) {
            'approve' => 'verified',
            'request_info' => 'info_requested',
            default => 'rejected',
        };
        $targetLevel = max(2, (int)($sub['target_level'] ?? 2));
        $history = is_string($sub['review_history'] ?? null) ? json_decode($sub['review_history'], true) : [];
        if (!is_array($history)) {
            $history = [];
        }
        $history[] = [
            'action' => $action,
            'status' => $newStatus,
            'notes' => $notes,
            'reviewer' => $admin['email'],
            'timestamp' => date('c'),
        ];

        $this->db->execute(
            'UPDATE kyc_submissions
             SET status = :st,
                 review_notes = :notes,
                 rejection_reason = :rej,
                 additional_info_requested = :info,
                 reviewed_by = :adm,
                 reviewer_name = :rname,
                 review_history = :hist,
                 reviewed_at = NOW()
             WHERE id = :id',
            [
                'st' => $newStatus,
                'notes' => $notes,
                'rej' => $action === 'reject' ? $rejectionReason : null,
                'info' => $action === 'request_info' ? $additionalInfo : null,
                'adm' => $admin['email'],
                'rname' => $admin['full_name'] ?? $admin['email'],
                'hist' => json_encode($history),
                'id' => $id,
            ]
        );

        if ($action === 'approve') {
            $this->db->execute(
                'UPDATE users SET kyc_status = "verified", tier = GREATEST(tier, :t), kyc_level = GREATEST(kyc_level, :kl), updated_at = NOW() WHERE id = :uid',
                ['t' => $targetLevel, 'kl' => $targetLevel, 'uid' => $sub['user_id']]
            );
            // Sync verified KYC identity details to user_profiles (protecting BVN/NIN uniqueness)
            try {
                $subNin = preg_replace('/\D/', '', (string)($sub['nin'] ?? ''));
                $subBvn = preg_replace('/\D/', '', (string)($sub['bvn'] ?? ''));
                if ($subNin !== '' && $this->db->fetchOne('SELECT user_id FROM user_profiles WHERE nin = :n AND user_id != :u LIMIT 1', ['n' => $subNin, 'u' => $sub['user_id']])) {
                    $subNin = '';
                }
                if ($subBvn !== '' && $this->db->fetchOne('SELECT user_id FROM user_profiles WHERE bvn = :b AND user_id != :u LIMIT 1', ['b' => $subBvn, 'u' => $sub['user_id']])) {
                    $subBvn = '';
                }
                $dvaConsentVal = !empty($sub['consent_obtained']) ? 1 : 0;
                $this->db->execute(
                    'INSERT INTO user_profiles (user_id, nin, bvn, address, state, lga, date_of_birth, dva_consent, dva_consent_at, updated_at)
                     VALUES (:uid, :nin, :bvn, :addr, :st, :lga, :dob, :dc1, CASE WHEN :dc2 = 1 THEN NOW() ELSE NULL END, NOW())
                     ON DUPLICATE KEY UPDATE
                        nin = COALESCE(NULLIF(:nin2, ""), nin),
                        bvn = COALESCE(NULLIF(:bvn2, ""), bvn),
                        address = COALESCE(NULLIF(:addr2, ""), address),
                        state = COALESCE(NULLIF(:st2, ""), state),
                        lga = COALESCE(NULLIF(:lga2, ""), lga),
                        date_of_birth = COALESCE(NULLIF(:dob2, ""), date_of_birth),
                        dva_consent = CASE WHEN :dc3 = 1 THEN 1 ELSE dva_consent END,
                        dva_consent_at = CASE WHEN :dc4 = 1 AND dva_consent_at IS NULL THEN NOW() ELSE dva_consent_at END,
                        updated_at = NOW()',
                    [
                        'uid' => $sub['user_id'],
                        'nin' => $subNin ?: null,
                        'bvn' => $subBvn ?: null,
                        'addr' => ($sub['residential_address'] ?? null) ?: null,
                        'st' => ($sub['state'] ?? null) ?: null,
                        'lga' => ($sub['lga'] ?? null) ?: null,
                        'dob' => ($sub['date_of_birth'] ?? null) ?: null,
                        'dc1' => $dvaConsentVal,
                        'dc2' => $dvaConsentVal,
                        'nin2' => $subNin,
                        'bvn2' => $subBvn,
                        'addr2' => (string)($sub['residential_address'] ?? ''),
                        'st2' => (string)($sub['state'] ?? ''),
                        'lga2' => (string)($sub['lga'] ?? ''),
                        'dob2' => (string)($sub['date_of_birth'] ?? ''),
                        'dc3' => $dvaConsentVal,
                        'dc4' => $dvaConsentVal,
                    ]
                );
                $profileSyncStatus = 'synced';
            } catch (Throwable $syncEx) {
                $profileSyncStatus = 'failed';
                Security::logPrivateError('KycProfileSyncReview', $syncEx, [
                    'submission_id' => $id,
                    'customer_id' => $sub['user_id'] ?? null,
                ]);
            }
            // Best-effort automatic Paystack DVA provisioning when customer reaches KYC Tier 2+
            try {
                $promotedUser = $this->db->fetchOne('SELECT * FROM users WHERE id = :uid LIMIT 1', ['uid' => $sub['user_id']]);
                if ($promotedUser) {
                    (new WalletController())->autoProvisionDvaIfEligible($promotedUser);
                }
            } catch (Throwable) {
            }
        } elseif ($action === 'reject') {
            $this->db->execute(
                'UPDATE users SET kyc_status = "rejected", updated_at = NOW() WHERE id = :uid',
                ['uid' => $sub['user_id']]
            );
        } else {
            $this->db->execute(
                'UPDATE users SET kyc_status = "pending", updated_at = NOW() WHERE id = :uid',
                ['uid' => $sub['user_id']]
            );
        }

        $notifTitle = match ($action) {
            'approve' => 'KYC Verification Approved',
            'request_info' => 'Additional KYC Information Required',
            default => 'KYC Verification Declined',
        };
        $notifMsg = match ($action) {
            'approve' => "Your KYC verification has been approved. Account upgraded to Level {$targetLevel}.",
            'request_info' => "Compliance requested additional details: {$additionalInfo}",
            default => "Your KYC submission was declined: {$rejectionReason}",
        };
        $notifType = ($action === 'approve') ? 'success' : (($action === 'request_info') ? 'warning' : 'alert');

        $this->db->execute(
            'INSERT INTO notifications (id, user_id, title, message, type, is_read, created_at)
             VALUES (:id, :uid, :title, :msg, :type, 0, NOW())',
            [
                'id' => Security::generateUuid(),
                'uid' => $sub['user_id'],
                'title' => $notifTitle,
                'msg' => $notifMsg,
                'type' => $notifType,
            ]
        );

        try {
            $cust = $this->db->fetchOne('SELECT email, full_name FROM users WHERE id = :uid', ['uid' => $sub['user_id']]);
            if ($cust && !empty($cust['email'])) {
                $mailer = new MailService();
                $safeName = htmlspecialchars((string)($cust['full_name'] ?: 'Valued Customer'), ENT_QUOTES, 'UTF-8');
                $safeMsg = htmlspecialchars($notifMsg, ENT_QUOTES, 'UTF-8');
                $color = ($action === 'approve') ? '#059669' : (($action === 'request_info') ? '#d97706' : '#dc2626');
                $html = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                    . "<h2 style='margin:0 0 12px;color:{$color};'>{$notifTitle}</h2>"
                    . "<p style='color:#334155;'>Hello <strong>{$safeName}</strong>,</p>"
                    . "<p style='color:#334155;'>{$safeMsg}</p>"
                    . "<p style='color:#64748b;font-size:12px;margin-top:20px;'>Log into your HAMBAKTECH portal under Identity &amp; KYC for details.</p></div>";
                $mailer->send((string)$cust['email'], (string)($cust['full_name'] ?: 'Customer'), "{$notifTitle} — HAMBAKTECH", $html, null, MailService::NOTIFICATION_OPTIONS + ['audit_action' => 'KYC_SUBMISSION_REVIEW_EMAIL']);
            }
        } catch (Throwable) {
        }

        $this->recordAdminAudit($admin, 'ADMIN_KYC_SUBMISSION_REVIEWED', [
            'submission_id' => $id,
            'customer_id' => $sub['user_id'] ?? null,
            'action' => $action,
            'new_status' => $newStatus,
            'target_level' => $targetLevel,
            'profile_sync_status' => $action === 'approve' ? ($profileSyncStatus ?? 'skipped') : 'not_applicable',
        ], $request, 'kyc_submission', $id, 'success');

        $updated = $this->db->fetchOne('SELECT * FROM kyc_submissions WHERE id = :id', ['id' => $id]);
        Response::success([
            'submission' => $updated,
            'profile_sync_status' => $action === 'approve' ? ($profileSyncStatus ?? 'skipped') : 'not_applicable',
        ], "KYC submission marked as {$newStatus}");
    }

    private function resolveSelectedKycAutoProviderMeta(): array
    {
        $allowed = ['veripine', '2sureverify', 'thegreendome'];
        try {
            $row = $this->db->fetchOne(
                'SELECT setting_value FROM system_settings WHERE setting_key = "kyc_auto_verify_provider" LIMIT 1'
            );
            $val = strtolower(trim((string)($row['setting_value'] ?? '')));
            if (in_array($val, $allowed, true)) {
                return ['provider' => $val, 'is_explicit' => true];
            }
        } catch (Throwable) {
        }
        return ['provider' => 'veripine', 'is_explicit' => false];
    }

    private function resolveSelectedKycAutoProvider(): string
    {
        return $this->resolveSelectedKycAutoProviderMeta()['provider'];
    }

    private function buildKycProviderConfigPayload(bool $checkBalances = false): array
    {
        $selMeta = $this->resolveSelectedKycAutoProviderMeta();
        $selected = $selMeta['provider'];
        $isExplicitlyConfigured = $selMeta['is_explicit'];
        $dbRows = [];
        try {
            $rows = $this->db->fetchAll('SELECT id, name, base_url, is_active FROM providers WHERE id IN ("veripine", "2sureverify", "thegreendome")');
            foreach ($rows as $r) {
                $dbRows[strtolower((string)$r['id'])] = $r;
            }
        } catch (Throwable) {
        }

        $catalog = [
            'veripine' => [
                'id' => 'veripine',
                'label' => 'Veripine',
                'default_name' => 'Veripine Identity API',
                'default_url' => 'https://veripine.com/api',
                'supports_balance_check' => true,
                'adapter' => new VeripineAdapter(),
            ],
            '2sureverify' => [
                'id' => '2sureverify',
                'label' => '2SureVerify',
                'default_name' => '2SureVerify Identity Gateway',
                'default_url' => 'https://2sureverify.com',
                'supports_balance_check' => false,
                'adapter' => new TwoSureVerifyAdapter(),
            ],
            'thegreendome' => [
                'id' => 'thegreendome',
                'label' => 'TheGreenDome',
                'default_name' => 'TheGreenDome Identity Gateway',
                'default_url' => 'https://thegreendome.com.ng/api',
                'supports_balance_check' => false,
                'adapter' => new TheGreenDomeAdapter(),
            ],
        ];

        $providers = [];
        foreach ($catalog as $pid => $meta) {
            $dbRow = $dbRows[$pid] ?? null;
            $adapter = $meta['adapter'];
            $hasCreds = $adapter->hasCredentials();
            $walletBalance = null;
            $balanceStatus = $meta['supports_balance_check'] ? 'not_checked' : 'unsupported';
            $balanceMessage = null;

            if ($checkBalances && $hasCreds && $meta['supports_balance_check'] && method_exists($adapter, 'checkBalance')) {
                $bal = $adapter->checkBalance();
                if (!empty($bal['success'])) {
                    $walletBalance = (float)($bal['balance'] ?? 0);
                    $balanceStatus = $walletBalance <= 0 ? 'insufficient' : 'ok';
                    $balanceMessage = (string)($bal['message'] ?? 'Connected');
                } else {
                    $balanceStatus = 'error';
                    $balanceMessage = (string)($bal['message'] ?? 'Balance check failed');
                }
            } elseif ($checkBalances && !$hasCreds) {
                $balanceStatus = 'unconfigured';
                $balanceMessage = "{$meta['label']} API credentials are not configured.";
            }

            $providers[] = [
                'id' => $pid,
                'label' => $meta['label'],
                'name' => (string)($dbRow['name'] ?? $meta['default_name']),
                'base_url' => (string)($dbRow['base_url'] ?? $meta['default_url']),
                'is_active' => $dbRow !== null ? ((int)($dbRow['is_active'] ?? 0) === 1) : true,
                'has_credentials' => $hasCreds,
                'configured' => $hasCreds,
                'selected' => ($pid === $selected),
                'supports_balance_check' => $meta['supports_balance_check'],
                'wallet_balance' => $walletBalance,
                'currency' => $meta['supports_balance_check'] ? 'NGN' : null,
                'balance_status' => $balanceStatus,
                'balance_message' => $balanceMessage,
            ];
        }

        return [
            'selected_provider' => $selected,
            'selected_provider_label' => IdentityNormalizationService::kycProviderLabel($selected),
            'is_explicitly_configured' => $isExplicitlyConfigured,
            'allow_fallback' => false,
            'providers' => $providers,
        ];
    }

    public function getKycProviderConfig(Request $request): void
    {
        Auth::requirePermission($request, 'kyc');
        $checkBalances = filter_var($request->query('check_balance', '0'), FILTER_VALIDATE_BOOLEAN);
        Response::success($this->buildKycProviderConfigPayload($checkBalances), 'KYC provider configuration loaded.');
    }

    public function updateKycProviderConfig(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'kyc');
        $provider = strtolower(trim((string)$request->input('provider', '')));
        $allowed = ['veripine', '2sureverify', 'thegreendome'];

        if (!in_array($provider, $allowed, true)) {
            Response::error('Invalid KYC verification provider selected. Choose Veripine, 2SureVerify, or TheGreenDome.', 422);
            return;
        }

        $previous = $this->resolveSelectedKycAutoProvider();

        // Persist strictly in dedicated kyc_auto_verify_provider key — never mutate active_verification_provider or other services.
        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
             VALUES ("set_kyc_auto_provider", "kyc_auto_verify_provider", :val, "kyc", "Dedicated provider for automated KYC verification (no automatic fallback)", NOW())
             ON DUPLICATE KEY UPDATE setting_value = :val_dup, category = "kyc", updated_at = NOW()',
            ['val' => $provider, 'val_dup' => $provider]
        );

        $this->recordAdminAudit($admin, 'ADMIN_KYC_PROVIDER_CHANGED', [
            'previous_provider' => $previous,
            'selected_provider' => $provider,
            'allow_fallback' => false,
        ], $request);

        $label = IdentityNormalizationService::kycProviderLabel($provider);
        Response::success(
            $this->buildKycProviderConfigPayload(false),
            "Automated KYC verification provider updated to {$label}. No automatic fallback is enabled."
        );
    }

    public function autoVerifyKycSubmission(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'kyc');
        $id = $params['id'] ?? '';

        $sub = $this->db->fetchOne('SELECT * FROM kyc_submissions WHERE id = :id', ['id' => $id]);
        if (!$sub) {
            Response::error('KYC submission not found', 404);
            return;
        }

        $nin = preg_replace('/\D/', '', trim((string)($sub['nin'] ?? '')));
        $bvn = preg_replace('/\D/', '', trim((string)($sub['bvn'] ?? '')));
        if ($nin === '' && $bvn === '') {
            Response::error('No NIN or BVN present on this submission for automated lookup.', 422);
            return;
        }

        $isBvnLookup = ($nin === '' && $bvn !== '');
        $idKind = $isBvnLookup ? 'BVN' : 'NIN';
        $providerName = $this->resolveSelectedKycAutoProvider();
        $providerLabel = IdentityNormalizationService::kycProviderLabel($providerName);
        $insufficientFundsMsg = "Insufficient funds in {$providerLabel} provider wallet. Please fund the provider wallet.";

        // Strictly instantiate ONLY the Admin-selected provider — zero automatic fallback under any circumstances.
        $adapter = match ($providerName) {
            '2sureverify' => new TwoSureVerifyAdapter(),
            'thegreendome' => new TheGreenDomeAdapter(),
            default => new VeripineAdapter(),
        };

        if (!$adapter->hasCredentials()) {
            $this->recordAdminAudit($admin, 'ADMIN_KYC_AUTO_VERIFY_FAILED', [
                'submission_id' => $id,
                'customer_id' => $sub['user_id'] ?? null,
                'provider' => $providerName,
                'reason' => 'provider_unconfigured',
            ], $request);
            Response::error(
                "{$providerLabel} API key is not configured for automated KYC verification.",
                503,
                ['provider' => $providerName, 'error_type' => 'provider_unconfigured'],
                'KYC_PROVIDER_UNCONFIGURED'
            );
            return;
        }

        // Pre-check provider wallet balance when supported (Veripine).
        if (method_exists($adapter, 'checkBalance')) {
            $balRes = $adapter->checkBalance();
            $balMsg = (string)($balRes['message'] ?? '');
            $balRaw = $balRes['raw'] ?? null;
            $balErrType = IdentityNormalizationService::classifyProviderError($balMsg, (int)($balRes['code'] ?? 0), $balRaw);
            $balExhausted = (!empty($balRes['success']) && (float)($balRes['balance'] ?? 0) <= 0)
                || (empty($balRes['success']) && $balErrType === 'insufficient_funds');

            if ($balExhausted) {
                $this->recordAdminAudit($admin, 'ADMIN_KYC_AUTO_VERIFY_FAILED', [
                    'submission_id' => $id,
                    'customer_id' => $sub['user_id'] ?? null,
                    'provider' => $providerName,
                    'reason' => 'insufficient_funds',
                ], $request);
                Response::error(
                    $insufficientFundsMsg,
                    402,
                    ['provider' => $providerName, 'error_type' => 'insufficient_funds'],
                    'KYC_PROVIDER_INSUFFICIENT_FUNDS'
                );
                return;
            }
        }

        $providerRes = match ($providerName) {
            '2sureverify' => $adapter->verify(
                $nin !== '' ? 'api/v1/nin_v1.php' : 'api/v1/bvn_v1.php',
                $nin !== '' ? ['nin' => $nin, 'slip_type' => 'ninStandard'] : ['bvn' => $bvn, 'slip_type' => 'bvnBasic']
            ),
            'thegreendome' => $adapter->verify(
                $nin !== '' ? '/nin/' : '/bvn/',
                $nin !== '' ? ['nin' => $nin] : ['bvn' => $bvn]
            ),
            default => $adapter->verify(
                $nin !== '' ? '/nin-verification' : '/bvn-verification',
                $nin !== '' ? ['nin' => $nin] : ['bvn' => $bvn]
            ),
        };

        $isOk = is_array($providerRes) && (!empty($providerRes['success']) || (($providerRes['status'] ?? '') === 'success'));
        if (!$isOk) {
            $code = (int)($providerRes['code'] ?? 502);
            $errMsg = (string)($providerRes['message'] ?? 'Automated identity lookup failed.');
            $errorType = (string)($providerRes['error_type'] ?? IdentityNormalizationService::classifyProviderError(
                $errMsg,
                $code,
                $providerRes['raw_error'] ?? null
            ));

            $this->recordAdminAudit($admin, 'ADMIN_KYC_AUTO_VERIFY_FAILED', [
                'submission_id' => $id,
                'customer_id' => $sub['user_id'] ?? null,
                'provider' => $providerName,
                'reason' => $errorType,
                'http_code' => $code,
            ], $request);

            if ($errorType === 'insufficient_funds') {
                Response::error(
                    $insufficientFundsMsg,
                    402,
                    ['provider' => $providerName, 'error_type' => 'insufficient_funds'],
                    'KYC_PROVIDER_INSUFFICIENT_FUNDS'
                );
                return;
            }
            if ($errorType === 'no_record_found') {
                Response::error(
                    "No matching identity record was found for the submitted {$idKind} via {$providerLabel}. Please verify the {$idKind} digits or inspect the uploaded document manually.",
                    404,
                    ['provider' => $providerName, 'error_type' => 'no_record_found', 'id_type' => $idKind],
                    'KYC_NO_RECORD_FOUND'
                );
                return;
            }
            if ($errorType === 'identifier_restricted') {
                Response::error(
                    "The submitted {$idKind} is restricted by the holder for automated checks via {$providerLabel}. Manual compliance review is required.",
                    403,
                    ['provider' => $providerName, 'error_type' => 'identifier_restricted', 'id_type' => $idKind],
                    'KYC_IDENTIFIER_RESTRICTED'
                );
                return;
            }
            if ($errorType === 'invalid_identifier') {
                Response::error(
                    "The submitted {$idKind} was rejected as invalid by {$providerLabel}. Ensure it is a valid 11-digit {$idKind}.",
                    422,
                    ['provider' => $providerName, 'error_type' => 'invalid_identifier', 'id_type' => $idKind],
                    'KYC_INVALID_IDENTIFIER'
                );
                return;
            }
            if ($errorType === 'provider_timeout') {
                Response::error(
                    "Technical timeout while querying {$providerLabel} for {$idKind} verification. Please retry shortly.",
                    504,
                    ['provider' => $providerName, 'error_type' => 'provider_timeout', 'id_type' => $idKind],
                    'KYC_PROVIDER_TIMEOUT'
                );
                return;
            }

            Response::error(
                "{$providerLabel} technical error: {$errMsg}",
                $code >= 400 ? $code : 502,
                ['provider' => $providerName, 'error_type' => 'provider_error', 'id_type' => $idKind],
                'KYC_PROVIDER_ERROR'
            );
            return;
        }

        $match = IdentityNormalizationService::matchKycIdentity(
            $providerRes,
            (string)($sub['full_legal_name'] ?? ''),
            null,
            (string)($sub['date_of_birth'] ?? ''),
            $isBvnLookup
        );

        $verifiedName = (string)($match['registry_name'] ?? '');
        $nameMatched = !empty($match['name_matched']);
        $dobChecked = !empty($match['dob_checked']);
        $dobMatched = $match['dob_matched'];
        $identityMatched = !empty($match['verified']);
        $reasonCode = (string)($match['reason_code'] ?? ($identityMatched ? 'matched' : 'name_mismatch'));

        $resultMeta = [
            'verified' => $identityMatched,
            'provider' => $providerName,
            'provider_label' => $providerLabel,
            'id_type_checked' => $idKind,
            'reference' => (string)($providerRes['reference'] ?? 'KYC_AUTO_' . time()),
            'name_matched' => $nameMatched,
            'dob_checked' => $dobChecked,
            'dob_matched' => $dobMatched,
            'reason_code' => $reasonCode,
            'registry_name' => $verifiedName,
            'timestamp' => date('c'),
        ];

        $targetLevel = max(2, (int)($sub['target_level'] ?? 2));
        $newStatus = $identityMatched ? 'verified' : 'pending';
        $reviewNotes = match ($reasonCode) {
            'matched' => "Automated {$idKind} verification passed via {$providerLabel} ({$resultMeta['reference']})",
            'incomplete_registry_data' => "Lookup succeeded via {$providerLabel}, but registry returned incomplete name details for manual review.",
            'dob_mismatch' => "Lookup via {$providerLabel} matched legal name, but submitted Date of Birth differs from registry record.",
            default => "Lookup succeeded via {$providerLabel}, but submitted legal name does not match the {$idKind} registry record (genuine mismatch).",
        };

        $this->db->execute(
            'UPDATE kyc_submissions
             SET status = :st,
                 verification_reference = :vref,
                 automated_verification_result = :ares,
                 review_notes = :notes,
                 reviewed_by = "Automated Engine",
                 reviewed_at = NOW()
             WHERE id = :id',
            [
                'st' => $newStatus,
                'vref' => $resultMeta['reference'],
                'ares' => json_encode($resultMeta),
                'notes' => $reviewNotes,
                'id' => $id,
            ]
        );

        if ($identityMatched) {
            $this->db->execute(
                'UPDATE users SET kyc_status = "verified", tier = GREATEST(tier, :t), kyc_level = GREATEST(kyc_level, :kl), updated_at = NOW() WHERE id = :uid',
                ['t' => $targetLevel, 'kl' => $targetLevel, 'uid' => $sub['user_id']]
            );
            try {
                $subNin = preg_replace('/\D/', '', (string)($sub['nin'] ?? ''));
                $subBvn = preg_replace('/\D/', '', (string)($sub['bvn'] ?? ''));
                if ($subNin !== '' && $this->db->fetchOne('SELECT user_id FROM user_profiles WHERE nin = :n AND user_id != :u LIMIT 1', ['n' => $subNin, 'u' => $sub['user_id']])) {
                    $subNin = '';
                }
                if ($subBvn !== '' && $this->db->fetchOne('SELECT user_id FROM user_profiles WHERE bvn = :b AND user_id != :u LIMIT 1', ['b' => $subBvn, 'u' => $sub['user_id']])) {
                    $subBvn = '';
                }
                $dvaConsentVal = !empty($sub['consent_obtained']) ? 1 : 0;
                $this->db->execute(
                    'INSERT INTO user_profiles (user_id, nin, bvn, dva_consent, dva_consent_at, updated_at)
                     VALUES (:uid, :nin, :bvn, :dc1, CASE WHEN :dc2 = 1 THEN NOW() ELSE NULL END, NOW())
                     ON DUPLICATE KEY UPDATE
                        nin = COALESCE(NULLIF(:nin2, ""), nin),
                        bvn = COALESCE(NULLIF(:bvn2, ""), bvn),
                        dva_consent = CASE WHEN :dc3 = 1 THEN 1 ELSE dva_consent END,
                        dva_consent_at = CASE WHEN :dc4 = 1 AND dva_consent_at IS NULL THEN NOW() ELSE dva_consent_at END,
                        updated_at = NOW()',
                    [
                        'uid' => $sub['user_id'],
                        'nin' => $subNin ?: null,
                        'bvn' => $subBvn ?: null,
                        'dc1' => $dvaConsentVal,
                        'dc2' => $dvaConsentVal,
                        'nin2' => $subNin,
                        'bvn2' => $subBvn,
                        'dc3' => $dvaConsentVal,
                        'dc4' => $dvaConsentVal,
                    ]
                );
                $profileSyncStatus = 'synced';
                $promotedUser = $this->db->fetchOne('SELECT * FROM users WHERE id = :uid LIMIT 1', ['uid' => $sub['user_id']]);
                if ($promotedUser) {
                    (new WalletController())->autoProvisionDvaIfEligible($promotedUser);
                }
            } catch (Throwable $syncEx) {
                $profileSyncStatus = 'failed';
                Security::logPrivateError('KycProfileSyncAutoVerify', $syncEx, [
                    'submission_id' => $id,
                    'customer_id' => $sub['user_id'] ?? null,
                ]);
            }
        }

        $this->recordAdminAudit($admin, 'ADMIN_KYC_AUTO_VERIFIED', [
            'submission_id' => $id,
            'customer_id' => $sub['user_id'] ?? null,
            'provider' => $providerName,
            'id_type_checked' => $idKind,
            'verified' => $identityMatched,
            'reason_code' => $reasonCode,
            'new_status' => $newStatus,
            'profile_sync_status' => $identityMatched ? ($profileSyncStatus ?? 'skipped') : 'not_applicable',
        ], $request, 'kyc_submission', $id, $identityMatched ? 'success' : 'failed');

        Response::success([
            'verified' => $identityMatched,
            'result' => $resultMeta,
            'profile_sync_status' => $identityMatched ? ($profileSyncStatus ?? 'skipped') : 'not_applicable',
            'message' => $reviewNotes,
        ]);
    }

    public function serviceSecurityRules(Request $request): void
    {
        $user = Auth::requireRole($request, Auth::CONSOLE_ROLES);
        if (!Auth::hasPermission($user, 'kyc') && !Auth::hasPermission($user, 'security')) {
            Response::forbidden("Access denied. Missing required 'kyc' or 'security' permission.");
        }
        $canEdit = strtolower(trim((string)($user['role'] ?? ''))) === 'superadmin';
        $this->db->execute(
            'CREATE TABLE IF NOT EXISTS service_security_rules (
                id VARCHAR(50) PRIMARY KEY,
                service_key VARCHAR(100) NOT NULL UNIQUE,
                name VARCHAR(191) NOT NULL,
                service_name VARCHAR(191) NULL,
                category VARCHAR(50) NOT NULL DEFAULT "general",
                require_pin TINYINT(1) NOT NULL DEFAULT 0,
                requires_pin TINYINT(1) NULL,
                min_tier INT NOT NULL DEFAULT 1,
                min_kyc_level INT NULL,
                max_daily_limit DECIMAL(16,2) NOT NULL DEFAULT 100000.00,
                daily_limit DECIMAL(16,2) NULL,
                description TEXT NULL,
                updated_by VARCHAR(191) NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
        );
        $rules = $this->db->fetchAll('SELECT * FROM service_security_rules ORDER BY name ASC');

        if (empty($rules)) {
            $defaultRules = [
                ['sec_nin', 'nin_v1', 'NIN Verification Standard', 'identity', 1, 1, 100000.00, 1],
                ['sec_nin_v2', 'nin_v2', 'NIN Verification V2', 'identity', 1, 1, 100000.00, 1],
                ['sec_bvn', 'bvn_v1', 'BVN Verification', 'identity', 1, 1, 200000.00, 1],
                ['sec_nin_mod', 'nin_mod_dob', 'NIN Date of Birth Modification', 'modification', 1, 2, 500000.00, 1],
                ['sec_nin_name', 'nin_mod_name', 'NIN Name Modification', 'modification', 1, 2, 300000.00, 1],
                ['sec_data_mtn', 'data_mtn', 'MTN SME Data Top-Up', 'telecom', 0, 1, 250000.00, 1],
                ['sec_airtime', 'airtime_vending', 'Airtime VTU Top-Up', 'telecom', 0, 1, 150000.00, 1],
                ['sec_cable', 'cable_subscription', 'Cable TV Subscription', 'telecom', 0, 1, 200000.00, 1],
                ['sec_disco', 'electricity_bill', 'Electricity Bill Payment', 'telecom', 0, 1, 300000.00, 1],
                ['sec_swap', 'airtime_swap', 'Airtime to Cash Swap', 'telecom', 1, 2, 200000.00, 1],
                ['sec_wallet_transfer', 'wallet_transfer', 'Peer to Peer Wallet Transfer', 'wallet', 1, 2, 500000.00, 1],
                ['sec_manual_fund', 'manual_funding', 'Direct Bank Transfer Deposit', 'wallet', 0, 1, 1000000.00, 1],
                ['sec_api_access', 'api_developer', 'Developer API Access', 'system', 1, 3, 5000000.00, 1],
            ];

            foreach ($defaultRules as $r) {
                $this->db->execute(
                    'INSERT IGNORE INTO service_security_rules (id, service_key, name, category, require_pin, min_tier, max_daily_limit, is_active)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                    $r
                );
            }
            $rules = $this->db->fetchAll('SELECT * FROM service_security_rules ORDER BY name ASC');
        }

        foreach ($rules as &$rl) {
            $reqPin = (bool)($rl['requires_pin'] ?? $rl['require_pin'] ?? false);
            $minLvl = (int)($rl['min_kyc_level'] ?? $rl['min_tier'] ?? 1);
            $dLimit = (float)($rl['daily_limit'] ?? $rl['max_daily_limit'] ?? 100000);
            $rl['service_name'] = $rl['service_name'] ?: $rl['name'];
            $rl['require_pin'] = $reqPin;
            $rl['requires_pin'] = $reqPin;
            $rl['min_tier'] = $minLvl;
            $rl['min_kyc_level'] = $minLvl;
            $rl['max_daily_limit'] = $dLimit;
            $rl['daily_limit'] = $dLimit;
            $rl['is_active'] = (bool)$rl['is_active'];
        }

        Response::success([
            'rules' => $rules,
            'can_edit' => $canEdit,
        ]);
    }

    public function updateServiceSecurityRule(Request $request, array $params): void
    {
        $admin = Auth::requireSuperAdmin($request);
        $key = $params['key'] ?? '';
        $body = $request->getBody();

        $pinVal = null;
        if (array_key_exists('requires_pin', $body)) {
            $pinVal = $body['requires_pin'] ? 1 : 0;
        } elseif (array_key_exists('require_pin', $body)) {
            $pinVal = $body['require_pin'] ? 1 : 0;
        }

        $levelVal = null;
        if (array_key_exists('min_kyc_level', $body)) {
            $levelVal = (int)$body['min_kyc_level'];
        } elseif (array_key_exists('min_tier', $body)) {
            $levelVal = (int)$body['min_tier'];
        }

        $limitVal = null;
        if (array_key_exists('daily_limit', $body)) {
            $limitVal = (float)$body['daily_limit'];
        } elseif (array_key_exists('max_daily_limit', $body)) {
            $limitVal = (float)$body['max_daily_limit'];
        }

        $actVal = array_key_exists('is_active', $body) ? ($body['is_active'] ? 1 : 0) : null;
        $descVal = array_key_exists('description', $body) ? (string)$body['description'] : null;

        $prevRule = $this->db->fetchOne('SELECT * FROM service_security_rules WHERE service_key = :k OR id = :id LIMIT 1', ['k' => $key, 'id' => $key]);

        $this->db->execute(
            'UPDATE service_security_rules 
             SET require_pin = COALESCE(:pin1, require_pin),
                 requires_pin = COALESCE(:pin2, requires_pin),
                 min_tier = COALESCE(:tier1, min_tier),
                 min_kyc_level = COALESCE(:tier2, min_kyc_level),
                 max_daily_limit = COALESCE(:lim1, max_daily_limit),
                 daily_limit = COALESCE(:lim2, daily_limit),
                 description = COALESCE(:desc, description),
                 updated_by = :uby,
                 is_active = COALESCE(:act, is_active),
                 updated_at = NOW()
             WHERE service_key = :k OR id = :id',
            [
                'pin1' => $pinVal,
                'pin2' => $pinVal,
                'tier1' => $levelVal,
                'tier2' => $levelVal,
                'lim1' => $limitVal,
                'lim2' => $limitVal,
                'desc' => $descVal,
                'uby' => $admin['email'],
                'act' => $actVal,
                'k' => $key,
                'id' => $key,
            ]
        );

        $row = $this->db->fetchOne('SELECT * FROM service_security_rules WHERE service_key = :k OR id = :id', ['k' => $key, 'id' => $key]);
        if ($row) {
            $reqPin = (bool)($row['requires_pin'] ?? $row['require_pin'] ?? false);
            $minLvl = (int)($row['min_kyc_level'] ?? $row['min_tier'] ?? 1);
            $dLimit = (float)($row['daily_limit'] ?? $row['max_daily_limit'] ?? 100000);
            $row['service_name'] = $row['service_name'] ?: $row['name'];
            $row['require_pin'] = $reqPin;
            $row['requires_pin'] = $reqPin;
            $row['min_tier'] = $minLvl;
            $row['min_kyc_level'] = $minLvl;
            $row['max_daily_limit'] = $dLimit;
            $row['daily_limit'] = $dLimit;
            $row['is_active'] = (bool)$row['is_active'];
        }
        $this->recordAdminAudit($admin, 'ADMIN_SERVICE_SECURITY_RULE_UPDATED', [
            'previous_value' => $prevRule ? [
                'requires_pin' => (bool)($prevRule['requires_pin'] ?? $prevRule['require_pin'] ?? false),
                'min_kyc_level' => (int)($prevRule['min_kyc_level'] ?? $prevRule['min_tier'] ?? 1),
                'daily_limit' => (float)($prevRule['daily_limit'] ?? $prevRule['max_daily_limit'] ?? 100000),
                'is_active' => (bool)($prevRule['is_active'] ?? true),
            ] : null,
            'new_value' => $row ? [
                'requires_pin' => $row['requires_pin'],
                'min_kyc_level' => $row['min_kyc_level'],
                'daily_limit' => $row['daily_limit'],
                'is_active' => $row['is_active'],
            ] : null,
        ], $request, 'service_security_rule', (string)$key);
        Response::success(['rule' => $row], 'Service security rule updated');
    }

    /**
     * POST /api/admin/maintenance/clean-demo-data
     * Backs up production database to storage/backups/ and safely cleans test/demo accounts
     */
    public function cleanDemoData(Request $request): void
    {
        $admin = Auth::requireRole($request, ['superadmin']);

        // 1. Create an encrypted AES-256-GCM database backup first (never plaintext SQL)
        require_once HAMBAKTECH_ROOT . '/database/backup.php';
        $backupDir = HAMBAKTECH_ROOT . '/storage/backups';
        \HambakTech\Database\BackupManager::ensureBackupDirProtection($backupDir);
        $backupFilename = 'hambaktech_backup_pre_cleanup_' . date('Ymd_His') . '.sql.enc';
        $backupFile = $backupDir . '/' . $backupFilename;

        try {
            $bm = new \HambakTech\Database\BackupManager($this->db->getPdo());
            $ok = $bm->backup($backupFile, (string)$admin['email']);
            if (!$ok) {
                Response::error('Unable to write encrypted pre-cleanup backup. Cleanup aborted for safety.', 500);
                return;
            }
        } catch (Throwable $e) {
            Response::error('Encrypted backup creation failed (' . $e->getMessage() . '). Cleanup aborted for safety.', 500);
            return;
        }

        // 2. Genuine users whitelist - strictly protected
        $genuineEmails = [
            'okamaldeen832@gmail.com',
            'ifedayophilip@gmail.com',
            'dakomajid123@gmail.com',
            'uche4039@gmail.com',
            'alabistephen498@gmail.com',
            'emmanuelchidi1999@gmail.com',
            'uwemedimogenerous@gmail.com',
            'earr.music@gmaill.com',
            'adebisiabdul96@gmail.com',
            'fatimohmusbau34@gmail.com',
            'hamohullahaamoda@gmail.com',
            'fatimohmusbau@gmail.com',
            'oyemi19@gmail.com',
            'hambak19@gmail.com',
            'admin@hambaktech.com.ng',
            'hambak901@gmail.com',
        ];

        // Also protect any user with real gateway funding/financial history
        $gatewayRows = $this->db->fetchAll(
            'SELECT DISTINCT user_id FROM transactions WHERE gateway IN ("paystack", "flutterwave") AND status = "successful"'
        );
        $gatewayUserIds = array_column($gatewayRows, 'user_id');

        // 3. Classify users
        $allUsers = $this->db->fetchAll('SELECT id, email, full_name, role FROM users');
        $testUserIds = [];
        $testEmails = [];
        $deletedList = [];
        $keptList = [];

        foreach ($allUsers as $u) {
            $e = strtolower(trim((string)$u['email']));
            $role = strtolower((string)($u['role'] ?? 'customer'));
            $isWhitelisted = in_array($e, $genuineEmails, true) || $role === 'superadmin' || in_array($u['id'], $gatewayUserIds, true);

            $isTestPattern = (
                str_contains($e, '@test.hambaktech.com.ng') ||
                str_contains($e, '@hambaktest.com') ||
                str_ends_with($e, '@example.com') ||
                str_ends_with($e, '@mailinator.com') ||
                $e === 'customer@hambaktech.com.ng' ||
                $e === 'amina.yusuf.test@gmail.com' ||
                str_starts_with($e, 'e2e_') ||
                str_starts_with($e, 'probe_') ||
                str_starts_with($e, 'synthetic_') ||
                str_starts_with($e, 'live_vtu_') ||
                str_starts_with($e, 'customer_phase6_') ||
                str_starts_with($e, 'vtpass_test_') ||
                str_starts_with($e, 'audit_cust_') ||
                str_starts_with($e, 'audit_staff_') ||
                str_starts_with($e, 'agent.verified.') ||
                str_starts_with($e, 'vtpass.customer.') ||
                str_starts_with($e, 'vtpass_live_') ||
                str_starts_with($e, 'test_bal_') ||
                str_starts_with($e, 'debug_') ||
                str_starts_with($e, 'cust_live_') ||
                str_starts_with($e, 'cust_test_') ||
                str_starts_with($e, 'check_dash_') ||
                str_starts_with($e, 'test_cust_') ||
                str_starts_with($e, 'testcust_')
            );

            $isGenuine = $isWhitelisted || (!$isTestPattern && !empty($e));

            if ($isGenuine) {
                $keptList[] = ['id' => $u['id'], 'email' => $e, 'name' => $u['full_name']];
            } else {
                $testUserIds[] = $u['id'];
                if ($e !== '') {
                    $testEmails[] = $e;
                }
                $deletedList[] = ['id' => $u['id'], 'email' => $e, 'name' => $u['full_name']];
            }
        }

        // 4. Safely delete test users' records from dependent tables
        if (!empty($testUserIds)) {
            $placeholders = implode(',', array_fill(0, count($testUserIds), '?'));
            $ticketRows = $this->db->fetchAll("SELECT id FROM support_tickets WHERE user_id IN ($placeholders)", $testUserIds);
            foreach ($ticketRows as $tr) {
                $this->db->execute('DELETE FROM support_replies WHERE ticket_id = :tid', ['tid' => $tr['id']]);
            }
            $this->db->execute("DELETE FROM support_replies WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute("DELETE FROM support_tickets WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute("DELETE FROM transactions WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute(
                "DELETE FROM wallet_ledger WHERE user_id IN ($placeholders) OR wallet_id IN (SELECT id FROM wallets WHERE user_id IN ($placeholders))",
                array_merge($testUserIds, $testUserIds)
            );
            $this->db->execute("DELETE FROM wallets WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute("DELETE FROM manual_funding_requests WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute("DELETE FROM telecom_orders WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute("DELETE FROM verification_records WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute("DELETE FROM kyc_submissions WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute("DELETE FROM customer_virtual_accounts WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute("DELETE FROM payment_records WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute("DELETE FROM bulk_sms_records WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute("DELETE FROM customer_messages WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute("DELETE FROM user_profiles WHERE user_id IN ($placeholders)", $testUserIds);
            $this->db->execute("DELETE FROM notifications WHERE user_id IN ($placeholders)", $testUserIds);
            foreach ([
                'modification_requests',
                'enrolment_orders',
                'printing_orders',
                'academy_enrollments',
                'academy_applications',
            ] as $extraTbl) {
                try {
                    $this->db->execute("DELETE FROM {$extraTbl} WHERE user_id IN ($placeholders)", $testUserIds);
                } catch (Throwable) {
                }
            }
            $this->db->execute("DELETE FROM users WHERE id IN ($placeholders)", $testUserIds);
        }

        if (!empty($testEmails)) {
            $emPlaceholders = implode(',', array_fill(0, count($testEmails), '?'));
            $this->db->execute("DELETE FROM password_resets WHERE LOWER(email) IN ($emPlaceholders)", $testEmails);
        }

        // Clean up synthetic/audit support tickets left over from prior automated audits
        $syntheticTickets = $this->db->fetchAll(
            'SELECT id FROM support_tickets
             WHERE subject LIKE "%E2E Automated Audit%"
                OR subject LIKE "Audit Support%"
                OR (subject = "Inquiry regarding bulk verification API" AND (category IS NULL OR category = ""))'
        );
        $deletedTicketCount = 0;
        foreach ($syntheticTickets as $st) {
            $this->db->execute('DELETE FROM support_replies WHERE ticket_id = :tid', ['tid' => $st['id']]);
            $this->db->execute('DELETE FROM support_tickets WHERE id = :tid', ['tid' => $st['id']]);
            $deletedTicketCount++;
        }

        $this->recordAdminAudit($admin, 'ADMIN_DEMO_DATA_CLEANED', [
            'backup_file' => $backupFilename,
            'deleted_count' => count($testUserIds),
            'deleted_test_tickets' => $deletedTicketCount,
            'preserved_count' => count($keptList),
            'audit_logs_preserved' => true,
        ], $request, 'maintenance', 'demo_cleanup');

        FootprintService::record(
            'admin',
            'CLEAN_DEMO_DATA',
            $admin,
            null,
            null,
            null,
            'successful',
            null,
            null,
            [
                'backup_file' => $backupFilename,
                'deleted_count' => count($testUserIds),
                'deleted_test_tickets' => $deletedTicketCount,
                'preserved_count' => count($keptList),
            ],
            $request->getIp()
        );

        Response::success([
            'backup_file' => $backupFilename,
            'deleted_count' => count($testUserIds),
            'deleted_test_users' => count($testUserIds),
            'deleted_test_tickets' => $deletedTicketCount,
            'deleted_accounts' => $deletedList,
            'preserved_count' => count($keptList),
            'preserved_genuine_count' => count($keptList),
            'preserved_emails' => array_column($keptList, 'email'),
            'preserved_accounts' => $keptList,
        ], 'Production database successfully backed up and test records cleaned.');
    }

    /**
     * GET /api/admin/footprints
     * Centralized Activity Monitoring audit trail
     */
    public function footprints(Request $request): void
    {
        Auth::requirePermission($request, 'audit');
        FootprintService::ensureTable();

        $category = trim((string)$request->query('category', ''));
        $status = trim((string)$request->query('status', ''));
        $search = trim((string)$request->query('search', ''));
        $startDate = trim((string)$request->query('start_date', ''));
        $endDate = trim((string)$request->query('end_date', ''));
        $page = max(1, (int)$request->query('page', 1));
        $limit = min(200, max(10, (int)$request->query('limit', 50)));
        $offset = ($page - 1) * $limit;

        $conditions = ['1=1'];
        $params = [];

        if (!empty($category) && $category !== 'all') {
            $conditions[] = 'category = :cat';
            $params['cat'] = $category;
        }

        if (!empty($status) && $status !== 'all') {
            $conditions[] = 'status = :st';
            $params['st'] = $status;
        }

        if (!empty($search)) {
            $conditions[] = '(user_email LIKE :s1 OR user_name LIKE :s2 OR action LIKE :s3 OR reference LIKE :s4 OR ip_address LIKE :s5 OR service_type LIKE :s6)';
            $searchPattern = '%' . $search . '%';
            $params['s1'] = $searchPattern;
            $params['s2'] = $searchPattern;
            $params['s3'] = $searchPattern;
            $params['s4'] = $searchPattern;
            $params['s5'] = $searchPattern;
            $params['s6'] = $searchPattern;
        }

        if (!empty($startDate)) {
            $conditions[] = 'created_at >= :start';
            $params['start'] = $startDate . ' 00:00:00';
        }

        if (!empty($endDate)) {
            $conditions[] = 'created_at <= :end';
            $params['end'] = $endDate . ' 23:59:59';
        }

        $whereClause = implode(' AND ', $conditions);

        $totalRow = $this->db->fetchOne("SELECT COUNT(*) as cnt FROM activity_footprints WHERE {$whereClause}", $params);
        $total = (int)($totalRow['cnt'] ?? 0);

        $idRows = $this->db->fetchAll(
            "SELECT id FROM activity_footprints WHERE {$whereClause} ORDER BY created_at DESC LIMIT {$limit} OFFSET {$offset}",
            $params
        );
        $rows = [];
        if (!empty($idRows)) {
            $ids = array_values(array_filter(array_column($idRows, 'id')));
            if (!empty($ids)) {
                $placeholders = [];
                $idParams = [];
                foreach ($ids as $idx => $fid) {
                    $ph = ':fp_' . $idx;
                    $placeholders[] = $ph;
                    $idParams['fp_' . $idx] = $fid;
                }
                $rows = $this->db->fetchAll(
                    'SELECT * FROM activity_footprints WHERE id IN (' . implode(', ', $placeholders) . ')',
                    $idParams
                );
                $orderMap = array_flip($ids);
                usort($rows, static fn($a, $b) => ($orderMap[$a['id']] ?? PHP_INT_MAX) <=> ($orderMap[$b['id']] ?? PHP_INT_MAX));
            }
        }

        foreach ($rows as &$r) {
            if (!empty($r['metadata']) && is_string($r['metadata'])) {
                $r['metadata'] = json_decode($r['metadata'], true);
            }
            $r['amount'] = $r['amount'] !== null ? (float)$r['amount'] : null;
        }

        $pages = max(1, (int)ceil($total / $limit));
        Response::success([
            'footprints' => $rows,
            'total' => $total,
            'page' => $page,
            'limit' => $limit,
            'pages' => $pages,
            'pagination' => [
                'total' => $total,
                'page' => $page,
                'limit' => $limit,
                'pages' => $pages,
            ],
        ]);
    }

    /**
     * GET /api/admin/footprints/stats
     */
    public function footprintStats(Request $request): void
    {
        Auth::requirePermission($request, 'audit');
        FootprintService::ensureTable();

        $stats = $this->db->fetchOne(
            'SELECT 
                COUNT(*) as total_activities,
                SUM(CASE WHEN action IN ("CUSTOMER_LOGIN", "ADMIN_LOGIN", "SUPERADMIN_LOGIN", "STUDENT_LOGIN", "INSTRUCTOR_LOGIN", "STAFF_LOGIN") AND created_at >= CURDATE() THEN 1 ELSE 0 END) as today_logins,
                SUM(CASE WHEN action = "CUSTOMER_LOGIN" AND created_at >= CURDATE() THEN 1 ELSE 0 END) as today_customer_logins,
                SUM(CASE WHEN action IN ("ADMIN_LOGIN", "SUPERADMIN_LOGIN", "STAFF_LOGIN") AND created_at >= CURDATE() THEN 1 ELSE 0 END) as today_staff_logins,
                SUM(CASE WHEN category = "service" AND created_at >= CURDATE() THEN 1 ELSE 0 END) as today_services,
                SUM(CASE WHEN category = "wallet" THEN 1 ELSE 0 END) as wallet_operations,
                SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) as failed_activities,
                COUNT(DISTINCT ip_address) as unique_ips
             FROM activity_footprints'
        );

        $recentIdRows = $this->db->fetchAll('SELECT id FROM activity_footprints ORDER BY created_at DESC LIMIT 6');
        $recent = [];
        if (!empty($recentIdRows)) {
            $ids = array_values(array_filter(array_column($recentIdRows, 'id')));
            if (!empty($ids)) {
                $placeholders = [];
                $idParams = [];
                foreach ($ids as $idx => $fid) {
                    $ph = ':fpr_' . $idx;
                    $placeholders[] = $ph;
                    $idParams['fpr_' . $idx] = $fid;
                }
                $recent = $this->db->fetchAll(
                    'SELECT * FROM activity_footprints WHERE id IN (' . implode(', ', $placeholders) . ')',
                    $idParams
                );
                $orderMap = array_flip($ids);
                usort($recent, static fn($a, $b) => ($orderMap[$a['id']] ?? PHP_INT_MAX) <=> ($orderMap[$b['id']] ?? PHP_INT_MAX));
            }
        }
        foreach ($recent as &$rc) {
            if (!empty($rc['metadata']) && is_string($rc['metadata'])) {
                $rc['metadata'] = json_decode($rc['metadata'], true);
            }
            $rc['amount'] = $rc['amount'] !== null ? (float)$rc['amount'] : null;
        }

        Response::success([
            'stats' => [
                'total_activities' => (int)($stats['total_activities'] ?? 0),
                'today_logins' => (int)($stats['today_logins'] ?? 0),
                'today_customer_logins' => (int)($stats['today_customer_logins'] ?? 0),
                'today_staff_logins' => (int)($stats['today_staff_logins'] ?? 0),
                'today_services' => (int)($stats['today_services'] ?? 0),
                'wallet_operations' => (int)($stats['wallet_operations'] ?? 0),
                'failed_activities' => (int)($stats['failed_activities'] ?? 0),
                'unique_ips' => (int)($stats['unique_ips'] ?? 0),
            ],
            'recent' => $recent,
        ]);
    }

    /**
     * GET /api/admin/footprints/export
     */
    public function exportFootprints(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'audit');
        FootprintService::ensureTable();

        $category = trim((string)$request->query('category', ''));
        $status = trim((string)$request->query('status', ''));
        $search = trim((string)$request->query('search', ''));
        $startDate = trim((string)$request->query('start_date', ''));
        $endDate = trim((string)$request->query('end_date', ''));

        $conditions = ['1=1'];
        $params = [];

        if (!empty($category) && $category !== 'all') {
            $conditions[] = 'category = :cat';
            $params['cat'] = $category;
        }
        if (!empty($status) && $status !== 'all') {
            $conditions[] = 'status = :st';
            $params['st'] = $status;
        }
        if (!empty($search)) {
            $conditions[] = '(user_email LIKE :s1 OR user_name LIKE :s2 OR action LIKE :s3 OR reference LIKE :s4 OR ip_address LIKE :s5 OR service_type LIKE :s6)';
            $searchPattern = '%' . $search . '%';
            $params['s1'] = $searchPattern;
            $params['s2'] = $searchPattern;
            $params['s3'] = $searchPattern;
            $params['s4'] = $searchPattern;
            $params['s5'] = $searchPattern;
            $params['s6'] = $searchPattern;
        }
        if (!empty($startDate)) {
            $conditions[] = 'created_at >= :start';
            $params['start'] = $startDate . ' 00:00:00';
        }
        if (!empty($endDate)) {
            $conditions[] = 'created_at <= :end';
            $params['end'] = $endDate . ' 23:59:59';
        }

        $whereClause = implode(' AND ', $conditions);
        $exportIdRows = $this->db->fetchAll(
            "SELECT id FROM activity_footprints WHERE {$whereClause} ORDER BY created_at DESC LIMIT 2000",
            $params
        );
        $rows = [];
        if (!empty($exportIdRows)) {
            $ids = array_values(array_filter(array_column($exportIdRows, 'id')));
            if (!empty($ids)) {
                $placeholders = [];
                $idParams = [];
                foreach ($ids as $idx => $fid) {
                    $ph = ':fpe_' . $idx;
                    $placeholders[] = $ph;
                    $idParams['fpe_' . $idx] = $fid;
                }
                $rows = $this->db->fetchAll(
                    'SELECT id, created_at, category, action, user_email, user_name, service_type, reference, provider, status, amount, ip_address, device_info, browser_info, error_message
                     FROM activity_footprints
                     WHERE id IN (' . implode(', ', $placeholders) . ')',
                    $idParams
                );
                $orderMap = array_flip($ids);
                usort($rows, static fn($a, $b) => ($orderMap[$a['id']] ?? PHP_INT_MAX) <=> ($orderMap[$b['id']] ?? PHP_INT_MAX));
            }
        }

        $this->recordAdminAudit($admin, 'ADMIN_FOOTPRINTS_EXPORTED', [
            'exported_count' => count($rows),
            'category' => $category ?: 'all',
            'status' => $status ?: 'all',
            'start_date' => $startDate,
            'end_date' => $endDate,
        ], $request, 'activity_footprints', null, 'success');

        while (ob_get_level() > 0) {
            @ob_end_clean();
        }

        $sanitizeCsv = static function (mixed $val): string {
            $str = (string)($val ?? '');
            if ($str !== '' && preg_match('/^[=+\-@\t\r]/', $str) === 1) {
                return "'" . $str;
            }
            return $str;
        };

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="hambaktech_footprints_' . date('Ymd_His') . '.csv"');
        header('Cache-Control: no-store, no-cache, must-revalidate');
        header('Pragma: no-cache');
        header('X-Content-Type-Options: nosniff');

        $out = fopen('php://output', 'w');
        fputcsv($out, ['ID', 'Timestamp', 'Category', 'Action', 'User Email', 'User Name', 'Service Type', 'Reference', 'Provider', 'Status', 'Amount (NGN)', 'IP Address', 'Device', 'Browser', 'Error']);
        foreach ($rows as $r) {
            fputcsv($out, [
                $sanitizeCsv($r['id']),
                $sanitizeCsv($r['created_at']),
                $sanitizeCsv($r['category']),
                $sanitizeCsv($r['action']),
                $sanitizeCsv($r['user_email'] ?? 'N/A'),
                $sanitizeCsv($r['user_name'] ?? 'N/A'),
                $sanitizeCsv($r['service_type'] ?? 'N/A'),
                $sanitizeCsv($r['reference'] ?? 'N/A'),
                $sanitizeCsv($r['provider'] ?? 'N/A'),
                $sanitizeCsv($r['status']),
                $sanitizeCsv($r['amount'] ?? '0.00'),
                $sanitizeCsv($r['ip_address'] ?? 'N/A'),
                $sanitizeCsv($r['device_info'] ?? 'N/A'),
                $sanitizeCsv($r['browser_info'] ?? 'N/A'),
                $sanitizeCsv($r['error_message'] ?? ''),
            ]);
        }
        fclose($out);
        exit;
    }

    /**
     * POST /api/admin/customers/create
     * Administrator Create Customer Account with mandatory Level 2 KYC & wallet provisioning
     */
    public function createCustomer(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'customers');

        $fullName = trim((string)$request->input('full_name', ''));
        $email = strtolower(trim((string)$request->input('email', '')));
        $phone = trim((string)($request->input('phone_number') ?? $request->input('phone', '')));
        $role = strtolower(trim((string)$request->input('role', 'customer')));
        $status = strtolower(trim((string)$request->input('status', 'active')));
        $tier = max(1, min(3, (int)$request->input('tier', 1)));
        $password = (string)$request->input('password', '');
        $initialBalance = max(0, (float)$request->input('initial_balance', 0));
        $notifyCustomer = (bool)$request->input('notify_customer', true);
        $referredByCode = strtoupper(trim((string)($request->input('referral_code') ?? $request->input('referred_by', ''))));
        $campaignCode = strtoupper(trim((string)$request->input('campaign_code', '')));

        // Optional KYC / Profile fields (not required for Level 1 onboarding; required only if Tier 2+ chosen)
        $dateOfBirth = trim((string)($request->input('date_of_birth') ?? $request->input('dob', '')));
        $residentialAddress = trim((string)($request->input('residential_address') ?? $request->input('address', '')));
        $state = trim((string)$request->input('state', ''));
        $lga = trim((string)$request->input('lga', ''));
        $idTypeRaw = strtolower(trim((string)$request->input('id_type', 'nin_slip')));
        $idNumber = trim((string)$request->input('id_number', ''));
        $nin = preg_replace('/\D/', '', (string)$request->input('nin', ''));
        $bvn = preg_replace('/\D/', '', (string)$request->input('bvn', ''));

        if (empty($fullName) || empty($email) || empty($phone)) {
            Response::error('Full name, email address, and phone number are required.', 422);
        }

        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Response::error('Please enter a valid email address.', 422);
        }

        if (!in_array($role, DashboardConfigService::ALL_ROLES, true)) {
            $role = 'customer';
        }
        if (in_array($role, Auth::CONSOLE_ROLES, true) && $admin['role'] !== 'superadmin') {
            Response::forbidden('Only a Super Admin can assign console or administrator roles.');
        }

        if (!in_array($status, ['active', 'pending', 'suspended'], true)) {
            $status = 'active';
        }

        if (!empty($nin) && !preg_match('/^\d{11}$/', $nin)) {
            Response::error('NIN must be exactly 11 numeric digits.', 422);
        }
        if (!empty($bvn) && !preg_match('/^\d{11}$/', $bvn)) {
            Response::error('BVN must be exactly 11 numeric digits.', 422);
        }

        $allowedIdTypes = ['nin_slip', 'drivers_license', 'voters_card', 'international_passport', 'nin', 'bvn'];
        $idType = in_array($idTypeRaw, $allowedIdTypes, true) ? $idTypeRaw : 'nin_slip';
        if ($idType === 'nin') $idType = 'nin_slip';

        if (($idType === 'nin_slip' || $idType === 'nin') && empty($nin) && preg_match('/^\d{11}$/', preg_replace('/\D/', '', $idNumber))) {
            $nin = preg_replace('/\D/', '', $idNumber);
        }
        if ($idType === 'bvn' && empty($bvn) && preg_match('/^\d{11}$/', preg_replace('/\D/', '', $idNumber))) {
            $bvn = preg_replace('/\D/', '', $idNumber);
        }
        if (empty($idNumber)) {
            $idNumber = $nin ?: $bvn;
        }

        $hasIdentityDocs = !empty($nin) || !empty($bvn) || !empty($idNumber);
        if (in_array($role, ['customer', 'agent', 'student'], true) && $tier >= 2 && !$hasIdentityDocs) {
            Response::error('Providing Tier 2+ verified status requires an 11-digit NIN/BVN or official ID number.', 422);
        }

        // Duplicate checks including canonical normalized phone number
        $phoneNorm = ReferralEngineService::normalizePhone($phone);
        $existingEmail = $this->db->fetchOne('SELECT id FROM users WHERE LOWER(email) = :email', ['email' => $email]);
        if ($existingEmail) {
            Response::error('An account with this email address already exists.', 409);
        }

        $existingPhone = $this->db->fetchOne(
            'SELECT id FROM users WHERE phone_number = :phone OR (phone_normalized IS NOT NULL AND phone_normalized = :pnorm)',
            ['phone' => $phone, 'pnorm' => $phoneNorm ?: '__none__']
        );
        if ($existingPhone) {
            Response::error('An account with this phone number already exists.', 409);
        }

        $passwordAutoGenerated = empty($password);
        $effectivePassword = $passwordAutoGenerated ? bin2hex(random_bytes(32)) : $password;
        $setupOtp = str_pad((string)random_int(100000, 999999), 6, '0', STR_PAD_LEFT);
        $setupToken = bin2hex(random_bytes(24));

        $refEngine = new ReferralEngineService($this->db);
        $userId = Security::generateUuid();
        $kycId = Security::generateUuid();
        $dbRole = $role;
        $rawDashboard = strtolower(trim((string)$request->input('assigned_dashboard', '')));
        $assignedDashboard = DashboardConfigService::normalizeDashboardKey($rawDashboard !== '' ? $rawDashboard : null, $dbRole);
        $rawPerms = $request->input('permissions', $request->input('assigned_permissions', null));
        if ($dbRole === 'superadmin') {
            $cleanPerms = ['*'];
        } elseif ($admin['role'] === 'superadmin' && is_array($rawPerms)) {
            $cleanPerms = array_values(array_intersect(DashboardConfigService::ALLOWED_PERMISSIONS, array_map('strval', $rawPerms)));
        } elseif (Auth::isConsoleRole($dbRole)) {
            $cleanPerms = DashboardConfigService::getDefaultPermissionsForRole($dbRole);
        } else {
            $cleanPerms = [];
        }
        $assignedPermsJson = json_encode($cleanPerms);
        $dbStatus = ($status === 'suspended') ? 'suspended' : 'active';
        $emailVerified = ($status === 'active') ? 1 : 0;
        $kycStatus = ($tier >= 2) ? 'verified' : ($hasIdentityDocs ? 'pending' : 'unverified');
        $passwordHash = Security::hashPassword($effectivePassword);
        $referralCode = $refEngine->generateUniqueCode();

        $this->db->withTransaction(function (Database $db) use (
            $userId, $kycId, $email, $passwordHash, $fullName, $phone, $phoneNorm, $dbRole, $assignedDashboard, $assignedPermsJson, $dbStatus, $tier, $kycStatus,
            $referralCode, $emailVerified, $initialBalance, $admin,
            $dateOfBirth, $residentialAddress, $state, $lga, $nin, $bvn, $idType, $idNumber
        ) {
            // 1. Create User
            $db->execute(
                'INSERT INTO users (id, email, password_hash, full_name, phone_number, phone_normalized, role, assigned_dashboard, assigned_permissions, kyc_status, tier, referral_code, status, email_verified, created_at)
                 VALUES (:id, :email, :pass, :name, :phone, :pnorm, :role, :dash, :perms, :ks, :tier, :ref, :st, :ev, NOW())',
                [
                    'id' => $userId,
                    'email' => $email,
                    'pass' => $passwordHash,
                    'name' => $fullName,
                    'phone' => $phone,
                    'pnorm' => $phoneNorm ?: null,
                    'role' => $dbRole,
                    'dash' => $assignedDashboard,
                    'perms' => $assignedPermsJson,
                    'ks' => $kycStatus,
                    'tier' => $tier,
                    'ref' => $referralCode,
                    'st' => $dbStatus,
                    'ev' => $emailVerified,
                ]
            );
            try {
                $db->execute('UPDATE users SET kyc_level = :kl WHERE id = :id', ['kl' => $tier, 'id' => $userId]);
            } catch (Throwable) {
            }

            // 2. Profile with Level 2 KYC data
            try {
                $db->execute(
                    'INSERT INTO user_profiles (user_id, nin, bvn, address, state, lga, date_of_birth, created_at, updated_at)
                     VALUES (:uid, :nin, :bvn, :addr, :st, :lga, :dob, NOW(), NOW())',
                    [
                        'uid' => $userId,
                        'nin' => $nin ?: null,
                        'bvn' => $bvn ?: null,
                        'addr' => $residentialAddress ?: null,
                        'st' => $state ?: null,
                        'lga' => $lga ?: null,
                        'dob' => $dateOfBirth ?: null,
                    ]
                );
            } catch (Throwable) {
                $db->execute(
                    'INSERT INTO user_profiles (user_id, nin, bvn, address, state, lga, created_at)
                     VALUES (:uid, :nin, :bvn, :addr, :st, :lga, NOW())',
                    [
                        'uid' => $userId,
                        'nin' => $nin ?: null,
                        'bvn' => $bvn ?: null,
                        'addr' => $residentialAddress ?: null,
                        'st' => $state ?: null,
                        'lga' => $lga ?: null,
                    ]
                );
            }

            // 3. Level 2 KYC Submission Record
            if (!empty($nin) || !empty($bvn) || !empty($idNumber)) {
                $historyEntry = [[
                    'action' => $kycStatus === 'verified' ? 'approved' : 'submitted',
                    'status' => $kycStatus,
                    'by' => $admin['email'],
                    'notes' => 'Level 2 KYC recorded during administrator onboarding.',
                    'timestamp' => date('c'),
                ]];
                try {
                    $db->execute(
                        'INSERT INTO kyc_submissions
                         (id, user_id, target_level, verification_method, full_legal_name, date_of_birth,
                          phone_number, email, residential_address, state, lga, nin, bvn, id_type, id_number,
                          consent_obtained, consent_timestamp, status, review_notes, reviewed_by, reviewed_at, review_history, submitted_at, created_at)
                         VALUES
                         (:id, :uid, 2, "manual", :fname, :dob,
                          :phone, :email, :addr, :st, :lga, :nin, :bvn, :itype, :inum,
                          1, NOW(), :ks, :notes, :rby, NOW(), :hist, NOW(), NOW())',
                        [
                            'id' => $kycId,
                            'uid' => $userId,
                            'fname' => $fullName,
                            'dob' => $dateOfBirth ?: null,
                            'phone' => $phone,
                            'email' => $email,
                            'addr' => $residentialAddress,
                            'st' => $state,
                            'lga' => $lga,
                            'nin' => $nin ?: null,
                            'bvn' => $bvn ?: null,
                            'itype' => strtoupper($idType),
                            'inum' => $idNumber ?: ($nin ?: $bvn),
                            'ks' => $kycStatus,
                            'notes' => 'Level 2 KYC recorded during administrator onboarding.',
                            'rby' => $kycStatus === 'verified' ? $admin['email'] : null,
                            'hist' => json_encode($historyEntry),
                        ]
                    );
                } catch (Throwable) {
                    $db->execute(
                        'INSERT INTO kyc_submissions (id, user_id, id_type, id_number, status, created_at)
                         VALUES (:id, :uid, :itype, :inum, :ks, NOW())',
                        [
                            'id' => $kycId,
                            'uid' => $userId,
                            'itype' => strtoupper($idType),
                            'inum' => $idNumber ?: ($nin ?: $bvn),
                            'ks' => $kycStatus,
                        ]
                    );
                }
            }

            // 4. Wallet
            $walletId = Security::generateUuid();
            $db->execute(
                'INSERT INTO wallets (id, user_id, balance, currency, ledger_version, status, created_at)
                 VALUES (:id, :uid, :bal, "NGN", 0, "active", NOW())',
                ['id' => $walletId, 'uid' => $userId, 'bal' => $initialBalance]
            );

            // 5. Initial balance ledger entry if > 0
            if ($initialBalance > 0) {
                $ref = 'ADM-ALLOC-' . strtoupper(substr(md5(uniqid()), 0, 10));
                $db->execute(
                    'INSERT INTO transactions (id, user_id, reference, type, amount, balance_before, balance_after, status, category, gateway, description, created_at)
                     VALUES (:id, :uid, :ref, "credit", :amt, 0.00, :amt2, "successful", "administrative_adjustment", "internal", "Initial account balance allocation by administrator", NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $userId,
                        'ref' => $ref,
                        'amt' => $initialBalance,
                        'amt2' => $initialBalance,
                    ]
                );
            }

            // 6. Welcome notification
            $db->execute(
                'INSERT INTO notifications (id, user_id, title, message, type, is_read, created_at)
                 VALUES (:id, :uid, "Account Provisioned by Administrator", :msg, "success", 0, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'uid' => $userId,
                    'msg' => $tier >= 2
                        ? 'Your HAMBAKTECH Enterprise portal account is ready with Level 2 KYC active.'
                        : 'Your HAMBAKTECH Enterprise portal account is ready at KYC Level 1. Complete Level 2 KYC anytime in Identity & KYC to unlock higher limits.',
                ]
            );
        });

        // 6B. Optional referral attribution for admin-created customer
        if ($referredByCode !== '' && $dbRole === 'customer') {
            try {
                $refEngine->bindReferralOnSignup(
                    $userId,
                    $email,
                    $phone,
                    $referredByCode,
                    'admin_create',
                    $campaignCode !== '' ? $campaignCode : null,
                    $request->getIp(),
                    (string)($request->header('User-Agent') ?? '')
                );
            } catch (Throwable $e) {
                error_log('[createCustomer Referral Bind Error] ' . $e->getMessage());
            }
        }

        // 7. Admin notification & email alert for new registration
        $nowStr = date('Y-m-d H:i:s');
        try {
            $superAdmins = $this->db->fetchAll(
                'SELECT id FROM users WHERE role IN ("superadmin", "admin") AND status = "active"'
            );
            foreach ($superAdmins as $sa) {
                $this->db->execute(
                    'INSERT INTO notifications (id, user_id, title, message, type, is_read, action_link, created_at)
                     VALUES (:id, :uid, :title, :msg, "alert", 0, "#admin", NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $sa['id'],
                        'title' => "New Customer Provisioned (KYC Level {$tier}): {$fullName}",
                        'msg' => "Customer {$fullName} ({$email}, {$phone}) was registered by {$admin['email']} at {$nowStr}. KYC Status: {$kycStatus}.",
                    ]
                );
            }
        } catch (Throwable $e) {
            error_log('[createCustomer Admin Notification DB Error] ' . $e->getMessage());
        }

        try {
            $adminEmailSetting = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "admin_notification_email"');
            $decodedSetting = $adminEmailSetting ? json_decode($adminEmailSetting['setting_value'], true) : null;
            $adminEmail = is_string($decodedSetting) ? $decodedSetting : ($adminEmailSetting['setting_value'] ?? null);
            if (empty($adminEmail) || !filter_var($adminEmail, FILTER_VALIDATE_EMAIL)) {
                $adminEmail = 'admin@hambaktech.com.ng';
            }

            $mailService = new MailService();
            $safeName = htmlspecialchars($fullName, ENT_QUOTES, 'UTF-8');
            $locationText = trim(implode(', ', array_filter([$residentialAddress, $lga, $state])));
            $safeLocation = $locationText !== '' ? htmlspecialchars($locationText, ENT_QUOTES, 'UTF-8') : 'Not provided (KYC Level 1)';
            $adminAlertHtml = "
            <div style='font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;'>
                <div style='background: #1d4ed8; color: #ffffff; padding: 16px 20px; border-radius: 8px 8px 0 0;'>
                    <h2 style='margin: 0; font-size: 18px;'>New Customer Account Provisioned (KYC Level {$tier})</h2>
                </div>
                <div style='padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;'>
                    <p>A new customer account (KYC Level {$tier}) was created by <strong>{$admin['email']}</strong>.</p>
                    <table style='width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 14px;'>
                        <tr><td style='padding: 6px 0; color: #64748b;'><strong>Name:</strong></td><td>{$safeName}</td></tr>
                        <tr><td style='padding: 6px 0; color: #64748b;'><strong>Email:</strong></td><td>{$email}</td></tr>
                        <tr><td style='padding: 6px 0; color: #64748b;'><strong>Phone:</strong></td><td>{$phone}</td></tr>
                        <tr><td style='padding: 6px 0; color: #64748b;'><strong>Location:</strong></td><td>{$safeLocation}</td></tr>
                        <tr><td style='padding: 6px 0; color: #64748b;'><strong>Tier / KYC:</strong></td><td>Level {$tier} ({$kycStatus})</td></tr>
                        <tr><td style='padding: 6px 0; color: #64748b;'><strong>Timestamp:</strong></td><td>{$nowStr} (WAT)</td></tr>
                    </table>
                </div>
            </div>";
            $mailService->send($adminEmail, 'Administrator', "[HAMBAKTECH] New Customer Provisioned (KYC Level {$tier}): {$fullName}", $adminAlertHtml, null, MailService::NOTIFICATION_OPTIONS + ['audit_action' => 'ADMIN_NEW_CUSTOMER_ALERT']);
        } catch (Throwable $e) {
            error_log('[createCustomer Admin Email Error] ' . $e->getMessage());
        }

        // Create one-time password setup token (valid 24 hours) with hashed OTP/token (never store plaintext OTP)
        $setupTokenPersisted = false;
        try {
            $setupOtpHash = password_hash($setupOtp, PASSWORD_BCRYPT, ['cost' => 10]);
            $setupTokenHash = hash('sha256', $setupToken);
            $this->db->execute('DELETE FROM password_resets WHERE LOWER(email) = LOWER(:email)', ['email' => strtolower($email)]);
            $this->db->execute(
                'INSERT INTO password_resets (id, email, otp_code, otp_hash, token, token_hash, otp_verified, attempts, max_attempts, delivery_channel, is_used, expires_at, created_at)
                 VALUES (:id, :email, "******", :ohash, :tokmarker, :thash, 0, 0, 5, "admin_onboarding", 0, DATE_ADD(NOW(), INTERVAL 24 HOUR), NOW())',
                [
                    'id' => Security::generateUuid(),
                    'email' => strtolower($email),
                    'ohash' => $setupOtpHash,
                    'tokmarker' => substr($setupTokenHash, 0, 32),
                    'thash' => $setupTokenHash,
                ]
            );
            $setupTokenPersisted = true;
        } catch (Throwable $e) {
            error_log('[createCustomer Password Setup Token Error] ' . $e->getMessage());
        }

        if ($notifyCustomer) {
            try {
                $mailService = new MailService();
                $safeCustomerName = htmlspecialchars($fullName, ENT_QUOTES, 'UTF-8');
                $credentialNoticeHtml = $passwordAutoGenerated
                    ? "<p style='margin: 8px 0;'>For your security, temporary passwords are never emailed in plaintext.</p>
                       <p style='margin: 4px 0;'><strong>One-Time Password Setup Code (valid 24h):</strong> <code style='background: #e2e8f0; padding: 2px 6px; border-radius: 4px; font-weight: bold;'>{$setupOtp}</code></p>
                       <p style='font-size: 13px; color: #334155;'>Open the portal sign-in page, click <strong>Forgot / Set Password</strong>, enter your email and the 6-digit setup code above to choose your private password.</p>"
                    : "<p style='margin: 8px 0;'>Your account password was configured during onboarding. Please sign in and update your password immediately if needed.</p>";
                $body = "
                <div style='font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;'>
                    <h2 style='color: #1d4ed8;'>Welcome to HAMBAKTECH Enterprise</h2>
                    <p>Dear <strong>{$safeCustomerName}</strong>,</p>
                    <p>Your enterprise customer account has been created by our administration team.</p>
                    <div style='background: #f8fafc; padding: 16px; border-radius: 8px; margin: 20px 0;'>
                        <p style='margin: 4px 0;'><strong>Login Email:</strong> {$email}</p>
                        {$credentialNoticeHtml}
                        <p style='margin: 4px 0;'><strong>Account Tier:</strong> KYC Level {$tier} ({$kycStatus})</p>
                        <p style='margin: 4px 0;'><strong>Initial Wallet Balance:</strong> ₦" . number_format($initialBalance, 2) . "</p>
                    </div>
                    <p><a href='https://hambaktech.com.ng/#login' style='display: inline-block; padding: 10px 20px; background: #1d4ed8; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: bold;'>Open HambakTech Portal</a></p>
                    <p style='font-size: 12px; color: #64748b; margin-top: 24px;'>Never share your password or setup code with anyone.</p>
                </div>";
                $mailService->send($email, $fullName, 'Welcome to HAMBAKTECH — Complete Your Account Setup', $body, null, MailService::NOTIFICATION_OPTIONS + ['is_otp' => $passwordAutoGenerated, 'audit_action' => 'ADMIN_CUSTOMER_WELCOME_EMAIL']);
            } catch (Throwable $e) {
                error_log('[createCustomer Mail Error] ' . $e->getMessage());
            }
        }

        FootprintService::record(
            'admin',
            'ADMIN_CREATE_USER',
            $admin,
            'user_management',
            $userId,
            null,
            'successful',
            $initialBalance,
            null,
            ['created_email' => $email, 'role' => $dbRole, 'tier' => $tier, 'kyc_status' => $kycStatus, 'password_setup_token_issued' => $setupTokenPersisted],
            $request->getIp()
        );

        $created = $this->hydrateCustomerRow($userId);
        if ($created) {
            $created['password_setup_required'] = $passwordAutoGenerated;
            $created['setup_token_issued'] = $setupTokenPersisted;
        }

        Response::success([
            'customer' => $created,
            'user' => $created,
            'wallet' => ['balance' => $initialBalance],
        ], "Customer account created successfully at KYC Level {$tier}.", 201);
    }

    private function validateSafeLogoUrl(string $rawUrl): ?string
    {
        $url = trim($rawUrl);
        if ($url === '' || strlen($url) > 1000) {
            return null;
        }
        if (preg_match('/[\x00-\x1F\x7F"\'<>`\\\\]/', $url) || str_contains($url, '..')) {
            return null;
        }
        $lower = strtolower($url);
        if (str_starts_with($lower, 'javascript:') || str_starts_with($lower, 'data:') || str_starts_with($lower, 'vbscript:') || str_starts_with($lower, 'file:')) {
            return null;
        }
        if (str_starts_with($url, '/') && !str_starts_with($url, '//')) {
            return !preg_match('/\s/', $url) ? $url : null;
        }
        $scheme = strtolower((string)(parse_url($url, PHP_URL_SCHEME) ?? ''));
        if (filter_var($url, FILTER_VALIDATE_URL) !== false && in_array($scheme, ['http', 'https'], true)) {
            return $url;
        }
        return null;
    }

    /**
     * POST /api/admin/settings/upload-logo
     * Secure rectangular logo upload supporting multipart/form-data, base64 raster payloads, and validated image URLs
     */
    public function uploadLogo(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'cms');

        $existing = $this->db->fetchOne('SELECT id, logo_url FROM website_branding LIMIT 1');
        $previousUrl = (string)($existing['logo_url'] ?? '/logo.png');

        $imageUrl = trim((string)$request->input('image_url', ''));
        $fileData = $request->input('file_data') ?? $request->input('file_base64');
        $uploadedFile = $_FILES['file'] ?? $_FILES['logo'] ?? null;
        $finalUrl = '';
        $uploadMeta = [];

        if ($imageUrl !== '') {
            $safeUrl = $this->validateSafeLogoUrl($imageUrl);
            if ($safeUrl === null) {
                Response::error('Invalid logo URL provided. Only valid http/https URLs or root-relative paths are allowed.', 422);
            }
            $finalUrl = $safeUrl;
            $uploadMeta = ['mode' => 'url'];
        } elseif ((is_array($uploadedFile) && isset($uploadedFile['tmp_name']) && (string)$uploadedFile['tmp_name'] !== '') || !empty($fileData)) {
            $decoded = '';
            $declaredMime = strtolower(trim((string)$request->input('mime_type', '')));

            if (is_array($uploadedFile) && isset($uploadedFile['tmp_name']) && (string)$uploadedFile['tmp_name'] !== '') {
                $errCode = (int)($uploadedFile['error'] ?? UPLOAD_ERR_NO_FILE);
                if ($errCode !== UPLOAD_ERR_OK) {
                    Response::error('File upload failed during transfer. Please try again.', 422);
                }
                if ((int)($uploadedFile['size'] ?? 0) > 5 * 1024 * 1024) {
                    Response::error('Logo file size exceeds the 5MB maximum limit.', 422);
                }
                $tmpPath = (string)$uploadedFile['tmp_name'];
                $rawBytes = @file_get_contents($tmpPath);
                if (!is_string($rawBytes) || $rawBytes === '') {
                    Response::error('Could not read uploaded logo file.', 422);
                }
                $decoded = $rawBytes;
                if (!empty($uploadedFile['type'])) {
                    $declaredMime = strtolower(trim((string)$uploadedFile['type']));
                }
            } else {
                $rawInput = (string)$fileData;
                if (preg_match('/^data:([a-zA-Z0-9\/\+.-]+);base64,(.+)$/s', $rawInput, $matches)) {
                    $declaredMime = strtolower($matches[1]);
                    $rawB64 = $matches[2];
                } else {
                    $rawB64 = $rawInput;
                }
                $decoded = base64_decode($rawB64, true);
                if (!is_string($decoded) || $decoded === '') {
                    Response::error('Could not decode uploaded logo file data.', 422);
                }
            }

            if (strlen($decoded) > 5 * 1024 * 1024) {
                Response::error('Logo file size exceeds the 5MB maximum limit.', 422);
            }

            if (preg_match('/<\?php|<\?=|<script\b|<svg\b/i', $decoded)) {
                Response::error('SVG, script, or executable payloads are not allowed. Upload a clean PNG, JPG, JPEG, or WebP image.', 422);
            }

            $rasterMimes = [
                'image/png'  => 'png',
                'image/jpeg' => 'jpg',
                'image/jpg'  => 'jpg',
                'image/webp' => 'webp',
            ];

            if ($declaredMime !== '' && !isset($rasterMimes[$declaredMime])) {
                Response::error('Unsupported file format. Only PNG, JPG, JPEG, and WebP images are allowed.', 422);
            }

            $finfo = function_exists('finfo_open') ? finfo_open(FILEINFO_MIME_TYPE) : false;
            $detectedMime = $finfo ? strtolower((string)finfo_buffer($finfo, $decoded)) : $declaredMime;
            if ($finfo) {
                finfo_close($finfo);
            }

            if (!isset($rasterMimes[$detectedMime])) {
                Response::error('Uploaded file bytes do not match a valid PNG, JPG, or WebP image.', 422);
            }

            $imgInfo = @getimagesizefromstring($decoded);
            if (!$imgInfo || empty($imgInfo[0]) || empty($imgInfo[1])) {
                Response::error('Uploaded logo image is corrupted or unreadable.', 422);
            }
            $width = (int)$imgInfo[0];
            $height = (int)$imgInfo[1];
            if ($width < 24 || $height < 16 || $width > 4096 || $height > 4096 || ($width * $height) > 16000000) {
                Response::error('Logo dimensions must be between 24x16 and 4096x4096 pixels.', 422);
            }

            $ext = $rasterMimes[$detectedMime];
            $rootBase = strtolower(basename(HAMBAKTECH_ROOT));
            $parentDir = dirname(HAMBAKTECH_ROOT);
            if (in_array($rootBase, ['api', 'backend'], true) || is_dir($parentDir . '/uploads')) {
                $uploadDir = $parentDir . '/uploads/logos';
            } else {
                $uploadDir = HAMBAKTECH_ROOT . '/uploads/logos';
            }
            if (!is_dir($uploadDir)) {
                @mkdir($uploadDir, 0755, true);
            }
            @chmod(dirname($uploadDir), 0755);
            @chmod($uploadDir, 0755);

            $htaccessPath = $uploadDir . '/.htaccess';
            $htaccessRules = "<IfModule mod_php.c>\n    php_flag engine off\n</IfModule>\nOptions -Indexes -ExecCGI\n<FilesMatch \"\\.(php[0-9]?|phtml|phar|cgi|pl|sh|svg)$\">\n    Require all denied\n</FilesMatch>\n";
            if (!file_exists($htaccessPath)) {
                @file_put_contents($htaccessPath, $htaccessRules);
                @chmod($htaccessPath, 0644);
            }

            $safeFilename = 'logo_' . time() . '_' . bin2hex(random_bytes(6)) . '.' . $ext;
            $targetPath = $uploadDir . '/' . $safeFilename;

            // Safely decode & re-encode via GD to strip embedded metadata/payloads while preserving alpha
            $written = false;
            if (function_exists('imagecreatefromstring')) {
                $gdImage = @imagecreatefromstring($decoded);
                if ($gdImage === false) {
                    Response::error('Uploaded image could not be decoded safely. Please re-export as PNG, JPG, or WebP.', 422);
                }
                if ($ext === 'png' && function_exists('imagepng')) {
                    imagealphablending($gdImage, false);
                    imagesavealpha($gdImage, true);
                    $written = @imagepng($gdImage, $targetPath, 6);
                } elseif ($ext === 'webp' && function_exists('imagewebp')) {
                    imagealphablending($gdImage, false);
                    imagesavealpha($gdImage, true);
                    $written = @imagewebp($gdImage, $targetPath, 92);
                } elseif ($ext === 'webp' && function_exists('imagepng')) {
                    $ext = 'png';
                    $safeFilename = 'logo_' . time() . '_' . bin2hex(random_bytes(6)) . '.png';
                    $targetPath = $uploadDir . '/' . $safeFilename;
                    imagealphablending($gdImage, false);
                    imagesavealpha($gdImage, true);
                    $written = @imagepng($gdImage, $targetPath, 6);
                } elseif (function_exists('imagejpeg')) {
                    $written = @imagejpeg($gdImage, $targetPath, 92);
                }
                if (PHP_VERSION_ID < 80000 && is_resource($gdImage)) {
                    imagedestroy($gdImage);
                }
            } else {
                $written = file_put_contents($targetPath, $decoded) !== false;
            }

            if (!$written || !file_exists($targetPath)) {
                Response::error('Failed to store uploaded logo image cleanly.', 500);
            }
            @chmod($targetPath, 0644);

            $finalUrl = '/uploads/logos/' . $safeFilename;
            $uploadMeta = ['mode' => 'file', 'format' => $ext, 'width' => $width, 'height' => $height];
        } else {
            Response::error('Please select a PNG, JPG, or WebP image file or provide a valid image URL.', 422);
        }

        // 1. Commit to website_branding
        if (!$existing) {
            $this->db->execute(
                'INSERT INTO website_branding (id, company_name, logo_url, updated_at) VALUES (:id, "HAMBAK TECH & SERVICES", :url, NOW())',
                ['id' => Security::generateUuid(), 'url' => $finalUrl]
            );
        } else {
            $this->db->execute(
                'UPDATE website_branding SET logo_url = :url, updated_at = NOW() WHERE id = :id',
                ['id' => $existing['id'], 'url' => $finalUrl]
            );
        }

        // 2. Sync to system_settings branding_settings
        $brandingSetting = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "branding_settings"');
        $bVals = $brandingSetting ? json_decode((string)$brandingSetting['setting_value'], true) : [];
        if (!is_array($bVals)) {
            $bVals = [];
        }
        $bVals['logo_url'] = $finalUrl;
        $bJson = json_encode($bVals, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
             VALUES ("set_brand_cfg", "branding_settings", :val, "branding", "Branding assets", NOW())
             ON DUPLICATE KEY UPDATE setting_value = :val2, updated_at = NOW()',
            ['val' => $bJson, 'val2' => $bJson]
        );

        $this->recordAdminAudit(
            $admin,
            'BRAND_LOGO_UPDATED',
            [
                'previous_value' => ['logo_url' => $previousUrl],
                'new_value' => ['logo_url' => $finalUrl],
                'upload' => $uploadMeta,
            ],
            $request,
            'branding',
            (string)($existing['id'] ?? 'website_branding'),
            'success'
        );

        FootprintService::record(
            'admin',
            'ADMIN_UPLOAD_LOGO',
            $admin,
            'branding',
            null,
            null,
            'successful',
            null,
            null,
            ['logo_url' => $finalUrl],
            $request->getIp()
        );

        Response::success(
            array_merge(['logo_url' => $finalUrl], $uploadMeta),
            'Logo uploaded and published successfully across the platform.'
        );
    }

    /**
     * POST /api/admin/settings/remove-logo
     */
    public function removeLogo(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'cms');

        $defaultLogo = '/logo.png';
        $existing = $this->db->fetchOne('SELECT id, logo_url FROM website_branding LIMIT 1');
        $previousUrl = (string)($existing['logo_url'] ?? $defaultLogo);

        if (!$existing) {
            $this->db->execute(
                'INSERT INTO website_branding (id, company_name, logo_url, updated_at) VALUES (:id, "HAMBAK TECH & SERVICES", :url, NOW())',
                ['id' => Security::generateUuid(), 'url' => $defaultLogo]
            );
        } else {
            $this->db->execute(
                'UPDATE website_branding SET logo_url = :url, updated_at = NOW() WHERE id = :id',
                ['id' => $existing['id'], 'url' => $defaultLogo]
            );
        }

        $brandingSetting = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "branding_settings"');
        $bVals = $brandingSetting ? json_decode((string)$brandingSetting['setting_value'], true) : [];
        if (!is_array($bVals)) {
            $bVals = [];
        }
        $bVals['logo_url'] = $defaultLogo;
        $bJson = json_encode($bVals, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
             VALUES ("set_brand_cfg", "branding_settings", :val, "branding", "Branding assets", NOW())
             ON DUPLICATE KEY UPDATE setting_value = :val2, updated_at = NOW()',
            ['val' => $bJson, 'val2' => $bJson]
        );

        $this->recordAdminAudit(
            $admin,
            'BRAND_LOGO_RESET',
            [
                'previous_value' => ['logo_url' => $previousUrl],
                'new_value' => ['logo_url' => $defaultLogo],
            ],
            $request,
            'branding',
            (string)($existing['id'] ?? 'website_branding'),
            'success'
        );

        FootprintService::record(
            'admin',
            'ADMIN_REMOVE_LOGO',
            $admin,
            'branding',
            null,
            null,
            'successful',
            null,
            null,
            ['reverted_to' => $defaultLogo],
            $request->getIp()
        );

        Response::success(['logo_url' => $defaultLogo], 'Logo removed. Restored system default logo.');
    }


    /**
     * GET /api/admin/dashboard-configs
     */
    public function dashboardConfigs(Request $request): void
    {
        Auth::requireAnyPermission($request, ['settings', 'staff']);
        Response::success([
            'configs' => DashboardConfigService::listAllConfigs($this->db),
            'dashboards' => DashboardConfigService::getDashboardsCatalog(),
            'roles' => DashboardConfigService::getRolesCatalog(),
        ]);
    }

    /**
     * PUT /api/admin/dashboard-configs/:role
     */
    public function saveDashboardConfigDraft(Request $request, array $params): void
    {
        $actor = Auth::requirePermission($request, 'settings');
        $key = DashboardConfigService::normalizeDashboardKey((string)($params['role'] ?? 'customer'), 'customer');
        $body = $request->getBody();
        $payload = isset($body['config']) && is_array($body['config']) ? $body['config'] : $body;

        $record = DashboardConfigService::saveDraft($this->db, $key, $payload, (string)$actor['email']);

        $this->db->execute(
            'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
             VALUES (:id, :uid, :email, "DASHBOARD_CONFIG_DRAFT_SAVED", :meta, :ip, NOW())',
            [
                'id' => Security::generateUuid(),
                'uid' => $actor['id'],
                'email' => $actor['email'],
                'meta' => json_encode(['dashboard_key' => $key]),
                'ip' => $request->getIp(),
            ]
        );

        Response::success([
            'record' => $record,
            'configs' => DashboardConfigService::listAllConfigs($this->db),
        ], "Draft configuration saved for {$record['name']}.");
    }

    /**
     * POST /api/admin/dashboard-configs/:role/publish
     */
    public function publishDashboardConfig(Request $request, array $params): void
    {
        $actor = Auth::requirePermission($request, 'settings');
        $key = DashboardConfigService::normalizeDashboardKey((string)($params['role'] ?? 'customer'), 'customer');
        $body = $request->getBody();
        $optionalPayload = isset($body['config']) && is_array($body['config']) ? $body['config'] : (isset($body['modules']) ? $body : null);

        $record = DashboardConfigService::publish($this->db, $key, (string)$actor['email'], $optionalPayload);

        $this->db->execute(
            'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
             VALUES (:id, :uid, :email, "DASHBOARD_CONFIG_PUBLISHED", :meta, :ip, NOW())',
            [
                'id' => Security::generateUuid(),
                'uid' => $actor['id'],
                'email' => $actor['email'],
                'meta' => json_encode(['dashboard_key' => $key]),
                'ip' => $request->getIp(),
            ]
        );
        FootprintService::record(
            'admin',
            'DASHBOARD_CONFIG_PUBLISHED',
            $actor,
            'dashboard_management',
            $key,
            null,
            'successful',
            null,
            null,
            ['dashboard_key' => $key],
            $request->getIp()
        );

        Response::success([
            'record' => $record,
            'configs' => DashboardConfigService::listAllConfigs($this->db),
        ], "{$record['name']} published live to users.");
    }

    /**
     * POST /api/admin/dashboard-configs/:role/discard-draft
     */
    public function discardDashboardConfigDraft(Request $request, array $params): void
    {
        $actor = Auth::requirePermission($request, 'settings');
        $key = DashboardConfigService::normalizeDashboardKey((string)($params['role'] ?? 'customer'), 'customer');

        $record = DashboardConfigService::discardDraft($this->db, $key, (string)$actor['email']);

        $this->recordAdminAudit(
            $actor,
            'DASHBOARD_CONFIG_DRAFT_DISCARDED',
            ['dashboard_key' => $key],
            $request,
            'role_dashboard_configs',
            $key
        );
        FootprintService::record(
            'admin',
            'DASHBOARD_CONFIG_DRAFT_DISCARDED',
            $actor,
            'dashboard_management',
            $key,
            null,
            'successful',
            null,
            null,
            ['dashboard_key' => $key],
            $request->getIp()
        );

        Response::success([
            'record' => $record,
            'configs' => DashboardConfigService::listAllConfigs($this->db),
        ], "Unpublished draft discarded for {$record['name']}. Restored live published version.");
    }

    /**
     * POST /api/admin/dashboard-configs/:role/reset-default
     */
    public function resetDashboardConfigDefault(Request $request, array $params): void
    {
        $actor = Auth::requirePermission($request, 'settings');
        $key = DashboardConfigService::normalizeDashboardKey((string)($params['role'] ?? 'customer'), 'customer');

        $record = DashboardConfigService::resetToDefault($this->db, $key, (string)$actor['email']);

        $this->recordAdminAudit(
            $actor,
            'DASHBOARD_CONFIG_RESET_TO_DEFAULT_DRAFT',
            ['dashboard_key' => $key],
            $request,
            'role_dashboard_configs',
            $key
        );
        FootprintService::record(
            'admin',
            'DASHBOARD_CONFIG_RESET_TO_DEFAULT_DRAFT',
            $actor,
            'dashboard_management',
            $key,
            null,
            'successful',
            null,
            null,
            ['dashboard_key' => $key],
            $request->getIp()
        );

        Response::success([
            'record' => $record,
            'configs' => DashboardConfigService::listAllConfigs($this->db),
        ], "Factory defaults loaded into draft for {$record['name']}. Review and Publish Live to apply.");
    }

    /**
     * GET|POST /api/admin/dashboard-preview
     * Allows admin/superadmin to safely preview any role dashboard without changing accounts or credentials.
     */
    public function previewDashboard(Request $request): void
    {
        $actor = Auth::requireAuth($request);
        if (!in_array($actor['role'] ?? '', ['admin', 'superadmin'], true) && !Auth::hasPermission($actor, 'settings') && !Auth::hasPermission($actor, 'staff')) {
            Response::forbidden('Administrative preview permission required.');
        }
        $rawTarget = (string)($request->input('dashboard') ?? $request->input('role') ?? $request->query('dashboard') ?? $request->query('role') ?? 'customer');
        $mode = strtolower(trim((string)($request->input('mode') ?? $request->query('mode') ?? 'published')));
        if ($mode !== 'draft') {
            $mode = 'published';
        }

        $targetRole = DashboardConfigService::normalizeRole($rawTarget);
        $targetDashboard = DashboardConfigService::normalizeDashboardKey($rawTarget, $targetRole);
        $config = DashboardConfigService::getConfig($this->db, $targetDashboard, $mode);

        $academyPreview = null;
        if ($targetDashboard === 'student') {
            try {
                \HambakTech\Services\AcademyService::ensureSeeded($this->db);
                $courses = $this->db->fetchAll('SELECT id, title, category, level, duration, price FROM academy_courses WHERE status != "draft" ORDER BY display_order ASC LIMIT 6');
                $sampleStudent = $this->db->fetchOne('SELECT student_id, full_name, academic_status, enrollment_date, id_card_issued_at FROM academy_students ORDER BY created_at DESC LIMIT 1');
                $coursesCountRow = $this->db->fetchOne('SELECT COUNT(*) as c FROM academy_courses WHERE status != "draft"');
                $enrollCountRow = $this->db->fetchOne('SELECT COUNT(*) as c FROM academy_students');
                $sampleStudents = $this->db->fetchAll('SELECT student_id, full_name, academic_status, enrollment_date, id_card_issued_at FROM academy_students ORDER BY created_at DESC LIMIT 3');
                $academyPreview = [
                    'courses_count' => (int)($coursesCountRow['c'] ?? count($courses)),
                    'enrollments_count' => (int)($enrollCountRow['c'] ?? count($sampleStudents)),
                    'courses' => $courses,
                    'sample_student' => $sampleStudent ?: null,
                    'sample_students' => $sampleStudents,
                ];
            } catch (Throwable) {
            }
        }

        $meta = ['target_role' => $targetRole, 'target_dashboard' => $targetDashboard, 'mode' => $mode];
        $this->db->execute(
            'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
             VALUES (:id, :uid, :email, "ADMIN_DASHBOARD_PREVIEW", :meta, :ip, NOW())',
            [
                'id' => Security::generateUuid(),
                'uid' => $actor['id'],
                'email' => $actor['email'],
                'meta' => json_encode($meta),
                'ip' => $request->getIp(),
            ]
        );
        FootprintService::record(
            'admin',
            'ADMIN_DASHBOARD_PREVIEW',
            $actor,
            'dashboard_preview',
            $targetDashboard,
            null,
            'successful',
            null,
            null,
            $meta,
            $request->getIp()
        );

        $previewPayload = [
            'target_role' => $targetRole,
            'target_dashboard' => $targetDashboard,
            'category' => $config['category'] ?? (in_array($targetDashboard, ['customer', 'student', 'agent', 'instructor'], true) ? 'portal' : 'console'),
            'mode' => $mode,
            'config' => $config,
            'academy_preview' => $academyPreview,
        ];
        Response::success(array_merge([
            'preview' => $previewPayload,
        ], $previewPayload));
    }

    // =========================================================================
    // FINANCIAL LOSS PREVENTION & PRICING SAFEGUARD GOVERNANCE (PROMPT 1)
    // =========================================================================

    public function pricingSafeguardOverview(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $service = new \HambakTech\Services\PricingSafeguardService($this->db);
        Response::success($service->getPricingGovernanceOverview());
    }

    public function updateAirtimeSafeguardConfig(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $custDisc = $request->input('customer_discount_percent');
        $provDisc = $request->input('provider_wholesale_discount_percent');
        $evidenceNote = trim((string)$request->input('evidence_note', ''));

        if ($custDisc === null || $custDisc === '' || !is_numeric($custDisc) || $provDisc === null || $provDisc === '' || !is_numeric($provDisc)) {
            Response::error('customer_discount_percent and provider_wholesale_discount_percent are required numeric values.', 422);
            return;
        }

        $service = new \HambakTech\Services\PricingSafeguardService($this->db);
        try {
            $updated = $service->updateAirtimeConfig((float)$custDisc, (float)$provDisc, $admin, $evidenceNote);
            Response::success([
                'airtime' => $updated,
                'message' => 'Airtime pricing configuration updated and verified.',
            ]);
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (\DomainException $e) {
            Response::error($e->getMessage(), 409);
        }
    }

    public function approvePricingException(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $service = new \HambakTech\Services\PricingSafeguardService($this->db);
        try {
            $exception = $service->approveException($request->all(), $admin);
            Response::success([
                'exception' => $exception,
            ], 'Promotional subsidy exception approved and logged.', 201);
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    public function revokePricingException(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $id = trim((string)$request->param('id', ''));
        $reason = trim((string)$request->input('reason', 'Revoked by administrator'));
        if ($id === '') {
            Response::error('Exception ID is required.', 422);
            return;
        }
        $service = new \HambakTech\Services\PricingSafeguardService($this->db);
        try {
            $exception = $service->revokeException($id, $reason, $admin);
            Response::success([
                'exception' => $exception,
                'message' => 'Promotional subsidy exception revoked.',
            ]);
        } catch (\RuntimeException $e) {
            Response::error($e->getMessage(), 404);
        }
    }

    public function verifyServiceCost(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $service = new \HambakTech\Services\PricingSafeguardService($this->db);
        try {
            $result = $service->verifyOrUpdateServicePricing($request->all(), $admin);
            Response::success([
                'result' => $result,
                'message' => 'Service cost verification recorded (historical transactions preserved).',
            ]);
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (\DomainException $e) {
            Response::error($e->getMessage(), 409);
        } catch (\RuntimeException $e) {
            Response::error($e->getMessage(), 404);
        }
    }


    // =========================================================================
    // CENTRALIZED SERVICE AVAILABILITY & CUSTOMER VISIBILITY ENGINE
    // =========================================================================

    public function publicServiceAvailability(Request $request): void
    {
        \HambakTech\Services\ServiceAvailabilityService::sendNoCacheHeaders();
        $service = new \HambakTech\Services\ServiceAvailabilityService($this->db);
        Response::success($service->getPublicSummary());
    }

    public function adminAvailabilityOverview(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        \HambakTech\Services\ServiceAvailabilityService::sendNoCacheHeaders();
        $service = new \HambakTech\Services\ServiceAvailabilityService($this->db);
        $data = $service->getAdminOverview([
            'bucket' => (string)$request->query('bucket', 'all'),
            'domain' => (string)$request->query('domain', 'all'),
            'search' => (string)$request->query('search', ''),
        ]);
        Response::success($data);
    }

    public function adminUpdateServiceAvailability(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $domain = trim((string)$request->input('service_domain', ''));
        $key = trim((string)$request->input('service_key', ''));
        $status = strtoupper(trim((string)$request->input('admin_status', '')));
        $reason = trim((string)$request->input('reason', ''));

        if ($domain === '' || $key === '' || $status === '') {
            Response::error('service_domain, service_key, and admin_status are required.', 422);
            return;
        }

        $service = new \HambakTech\Services\ServiceAvailabilityService($this->db);
        try {
            $res = $service->adminUpdateStatus($domain, $key, $status, $admin, $reason);
            AdminAuditService::record(
                $this->db,
                $admin,
                'ADMIN_SERVICE_AVAILABILITY_' . $status,
                $domain,
                $key,
                ['admin_status' => $status, 'reason' => $reason, 'catalog_version' => $res['catalog_version']],
                'success',
                $request
            );
            Response::success($res, "Service availability status updated to {$status}.");
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (\DomainException $e) {
            Response::error($e->getMessage(), 409);
        }
    }

    public function adminMarkServiceRecovered(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $domain = trim((string)$request->input('service_domain', ''));
        $key = trim((string)$request->input('service_key', ''));
        $note = trim((string)$request->input('note', 'Provider confirmed service recovery; pending explicit administrator activation.'));

        if ($domain === '' || $key === '') {
            Response::error('service_domain and service_key are required.', 422);
            return;
        }

        $service = new \HambakTech\Services\ServiceAvailabilityService($this->db);
        $state = $service->markProviderRecovered($domain, $key, $admin, $note);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_SERVICE_MARKED_RECOVERED',
            $domain,
            $key,
            ['new_status' => 'PENDING_ACTIVATION', 'note' => $note],
            'success',
            $request
        );
        Response::success(['state' => $state], 'Service marked as recovered and moved to Pending Activation. Activate explicitly to restore customer visibility.');
    }

    public function adminAvailabilityEvents(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $domain = trim((string)$request->query('domain', ''));
        $key = trim((string)$request->query('key', ''));
        $limit = (int)$request->query('limit', 40);
        if ($domain === '' || $key === '') {
            Response::error('domain and key query parameters are required.', 422);
            return;
        }
        $service = new \HambakTech\Services\ServiceAvailabilityService($this->db);
        Response::success(['events' => $service->getServiceEvents($domain, $key, $limit)]);
    }

    public function adminRunProviderHealthCheck(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $service = new \HambakTech\Services\ServiceAvailabilityService($this->db);
        Response::success($service->runProviderHealthCheck($admin));
    }

    public function adminSyncUlamadataMonitor(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $service = new \HambakTech\Services\ServiceAvailabilityService($this->db);
        $summary = $service->syncUlamadataAvailability($admin);
        Response::success($summary, 'Automated Ulamadata availability sync completed.');
    }

    public function adminAvailabilityNotificationsOverview(Request $request): void
    {
        Auth::requirePermission($request, 'notifications');
        $svc = new \HambakTech\Services\AvailabilityNotificationService($this->db);
        Response::success($svc->getAdminOverview([
            'view' => (string)$request->query('view', 'all'),
            'search' => (string)$request->query('search', ''),
        ]));
    }

    public function adminAvailabilityNotificationsSettings(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'notifications');
        $svc = new \HambakTech\Services\AvailabilityNotificationService($this->db);
        $updated = $svc->updateSettings($request->all(), $admin);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_AVAILABILITY_NOTIF_SETTINGS_UPDATED',
            'system',
            'availability_notifications',
            ['channels' => $updated['channels'] ?? [], 'cooldown_minutes' => $updated['cooldown_minutes'] ?? 30],
            'success',
            $request
        );
        Response::success(['settings' => $updated], 'Notification channel and smart alert settings updated.');
    }

    public function adminMarkAvailabilityIncidentRead(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'notifications');
        $id = trim((string)($params['id'] ?? ''));
        if ($id === '') {
            Response::error('Incident ID is required.', 422);
            return;
        }
        $svc = new \HambakTech\Services\AvailabilityNotificationService($this->db);
        $svc->markIncidentRead($id, $admin);
        Response::success(['id' => $id, 'is_read' => true], 'Incident marked as read.');
    }

    public function adminMarkAllAvailabilityIncidentsRead(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'notifications');
        $svc = new \HambakTech\Services\AvailabilityNotificationService($this->db);
        $svc->markAllIncidentsRead($admin);
        Response::success(['marked_all' => true], 'All incident notifications marked as read.');
    }

    public function adminRetryAvailabilityDelivery(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'notifications');
        $id = trim((string)($params['id'] ?? ''));
        if ($id === '') {
            Response::error('Delivery ID is required.', 422);
            return;
        }
        try {
            $svc = new \HambakTech\Services\AvailabilityNotificationService($this->db);
            $res = $svc->retryDelivery($id, $admin);
            Response::success($res, ($res['status'] ?? '') === 'sent' ? 'Notification delivery retried successfully.' : 'Retry attempted; see delivery status.');
        } catch (\Throwable $e) {
            Response::error($e->getMessage(), $e->getCode() === 404 ? 404 : 400);
        }
    }

    public function adminProcessAvailabilityNotificationQueue(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'notifications');
        $svc = new \HambakTech\Services\AvailabilityNotificationService($this->db);
        Response::success($svc->processRemindersAndRetries($admin), 'Reminder and retry sweep completed.');
    }
}
