<?php
/**
 * @file AdminOpsController.php
 * Private Admin NIN & BVN Operations API Controller.
 *
 * Strictly enforces server-side RBAC on every endpoint.
 * Reuses the existing VerificationController, AdditionalServicesController, ModificationController,
 * and EnrolmentController inside AdminOpsContext (ADMIN_INTERNAL mode) — zero duplicated
 * provider adapters or fulfilment engines.
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use Throwable;
use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\AdminOpsContext;
use HambakTech\Services\AdminOpsDailyReportService;
use HambakTech\Services\AdminOpsWalletService;
use HambakTech\Services\ServiceVisibilityService;

class AdminOpsController
{
    private AdminOpsWalletService $opsService;

    public function __construct()
    {
        $this->opsService = new AdminOpsWalletService();
    }

    private function requireOpsActor(Request $request): array
    {
        $user = Auth::requireRole($request, AdminOpsWalletService::OPS_ALLOWED_ROLES);
        return $user;
    }

    private function requireSuperAdminActor(Request $request): array
    {
        return Auth::requireSuperAdmin($request);
    }

    public function walletSummary(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        try {
            $summary = $this->opsService->getWalletSummary((string)$user['id']);
            $ledger = $this->opsService->listWalletLedger($user, ['entry_type' => (string)$request->query('entry_type', '')]);
            Response::success([
                'wallet' => $summary,
                'ledger' => $ledger,
            ]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), $e->getCode() >= 400 && $e->getCode() < 600 ? $e->getCode() : 500);
        }
    }

    public function pricingCatalog(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        $isSuperAdmin = AdminOpsWalletService::isSuperAdmin($user);
        ServiceVisibilityService::sendNoCacheHeaders();
        try {
            $items = $this->opsService->listCostCatalog($isSuperAdmin);
            if (!$isSuperAdmin) {
                $db = Database::getInstance();
                $items = ServiceVisibilityService::filterServicesForUser($db, $user, '*', $items);
            }
            Response::success([
                'execution_context' => AdminOpsContext::CONTEXT_ADMIN_INTERNAL,
                'pricing_mode' => $isSuperAdmin ? 'provider_api_cost_with_markup' : 'operations_rate',
                'services' => $items,
            ]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function ledger(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        try {
            $rows = $this->opsService->listWalletLedger($user, [
                'admin_id' => $request->query('admin_id'),
                'entry_type' => $request->query('entry_type'),
                'service_key' => $request->query('service_key'),
                'start_date' => $request->query('start_date'),
                'end_date' => $request->query('end_date'),
            ]);
            Response::success(['ledger' => $rows]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function transactions(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        try {
            $rows = $this->opsService->listTransactions($user, [
                'admin_id' => $request->query('admin_id'),
                'service_key' => $request->query('service_key'),
                'status' => $request->query('status'),
                'start_date' => $request->query('start_date'),
                'end_date' => $request->query('end_date'),
            ]);
            Response::success(['transactions' => $rows]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function listFundingRequests(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        try {
            $rows = $this->opsService->listFundingRequests($user, [
                'admin_id' => $request->query('admin_id'),
                'status' => $request->query('status'),
                'start_date' => $request->query('start_date'),
                'end_date' => $request->query('end_date'),
            ]);
            Response::success(['requests' => $rows]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function createFundingRequest(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        $body = $request->getBody();
        $amount = (float)($body['amount'] ?? 0);
        $reason = (string)($body['reason'] ?? '');
        $idempKey = (string)($request->header('X-Idempotency-Key') ?: ($body['idempotency_key'] ?? ''));

        try {
            $created = $this->opsService->createFundingRequest($user, $amount, $reason, $idempKey !== '' ? $idempKey : null);
            Response::success(['request' => $created], 'Operations Wallet funding request submitted for Super Admin approval.', 201);
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 422);
        }
    }

    public function approveFundingRequest(Request $request, array $params): void
    {
        $superAdmin = $this->requireSuperAdminActor($request);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();
        $source = (string)($body['funding_source'] ?? '');
        $ref = (string)($body['funding_reference'] ?? '');

        try {
            $result = $this->opsService->approveFundingRequest($id, $superAdmin, $source, $ref);
            Response::success($result, 'Funding request approved and Operations Wallet credited once.');
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 422);
        }
    }

    public function rejectFundingRequest(Request $request, array $params): void
    {
        $superAdmin = $this->requireSuperAdminActor($request);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();
        $reason = (string)($body['rejection_reason'] ?? $body['reason'] ?? '');

        try {
            $result = $this->opsService->rejectFundingRequest($id, $superAdmin, $reason);
            Response::success($result, 'Funding request rejected.');
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 422);
        }
    }

    public function accountingReport(Request $request): void
    {
        $this->requireSuperAdminActor($request);
        try {
            $report = $this->opsService->getAccountingReport([
                'start_date' => $request->query('start_date'),
                'end_date' => $request->query('end_date'),
                'admin_id' => $request->query('admin_id'),
                'service_key' => $request->query('service_key'),
            ]);
            Response::success($report);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function exportAccountingCsv(Request $request): void
    {
        $user = $this->requireSuperAdminActor($request);
        $kind = strtolower(trim((string)$request->query('kind', 'transactions')));
        $filters = [
            'start_date' => $request->query('start_date'),
            'end_date' => $request->query('end_date'),
            'admin_id' => $request->query('admin_id'),
            'service_key' => $request->query('service_key'),
        ];

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="admin_ops_' . ($kind === 'funding' ? 'funding' : ($kind === 'ledger' ? 'ledger' : 'transactions')) . '_' . date('Ymd_His') . '.csv"');
        $out = fopen('php://output', 'w');

        if ($kind === 'funding') {
            fputcsv($out, ['Request Ref', 'Status', 'Amount (NGN)', 'Requester', 'Approver/Rejector', 'Funding Source', 'Funding Ref', 'Reason', 'Rejection Reason', 'Created At', 'Reviewed At']);
            foreach ($this->opsService->listFundingRequests($user, $filters) as $r) {
                fputcsv($out, [
                    $r['request_reference'], $r['status'], $r['amount'],
                    $r['requester_email'] ?? $r['requested_by'],
                    $r['approver_email'] ?? $r['rejector_email'] ?? '',
                    $r['funding_source'] ?? '', $r['funding_reference'] ?? '',
                    $r['reason'] ?? '', $r['rejection_reason'] ?? '',
                    $r['created_at'], $r['reviewed_at'] ?? '',
                ]);
            }
        } elseif ($kind === 'ledger') {
            fputcsv($out, ['Reference', 'Entry Type', 'Category', 'Amount (NGN)', 'Before', 'After', 'Admin', 'Provider', 'Service Key', 'Description', 'Created At']);
            foreach ($this->opsService->listWalletLedger($user, $filters) as $r) {
                fputcsv($out, [
                    $r['reference'], $r['entry_type'], $r['category'], $r['amount'],
                    $r['balance_before'], $r['balance_after'],
                    $r['admin_email'] ?? $r['user_id'],
                    $r['provider_id'] ?? '', $r['service_key'] ?? '',
                    $r['description'], $r['created_at'],
                ]);
            }
        } else {
            fputcsv($out, ['Reference', 'Execution Context', 'Domain', 'Service Key', 'Provider', 'Provider Cost (NGN)', 'Actual Cost (NGN)', 'Markup Type', 'Markup Rate', 'Markup Amount (NGN)', 'Total Charged (NGN)', 'Wallet Debited', 'Refund Amount', 'Provider Cost Refunded', 'Markup Refunded', 'Realized Profit (NGN)', 'Status', 'Admin', 'Masked ID', 'Created At']);
            foreach ($this->opsService->listTransactions($user, $filters) as $r) {
                fputcsv($out, [
                    $r['reference'], $r['execution_context'], $r['domain'], $r['service_key'],
                    $r['provider_id'], $r['provider_cost'], $r['actual_provider_cost'] ?? '',
                    $r['markup_type'] ?? 'none', $r['markup_rate'] ?? 0, $r['markup_amount'] ?? 0,
                    $r['total_charged'] ?? $r['wallet_debited'], $r['wallet_debited'], $r['refund_amount'],
                    $r['provider_cost_refunded'] ?? 0, $r['markup_refunded'] ?? 0, $r['company_profit_realized'] ?? 0,
                    $r['status'], $r['admin_email'] ?? $r['user_id'], $r['masked_identifier'] ?? '', $r['created_at'],
                ]);
            }
        }
        fclose($out);
        exit;
    }

    // -------------------------------------------------------------------------
    // SUPER ADMIN CONFIDENTIAL: MARKUP SETTINGS & DAILY 10 PM EMAIL REPORT
    // Standard admins ALWAYS receive HTTP 403 on every endpoint below.
    // -------------------------------------------------------------------------

    public function getMarkupSettings(Request $request): void
    {
        $this->requireSuperAdminActor($request);
        try {
            $settings = $this->opsService->getMarkupSettings();
            Response::success(['settings' => $settings]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function saveMarkupSettings(Request $request): void
    {
        $superAdmin = $this->requireSuperAdminActor($request);
        $body = $request->getBody();
        $enabled = !empty($body['enabled']);
        $markupType = (string)($body['markup_type'] ?? 'none');
        $fixedAmount = (float)($body['fixed_amount'] ?? 0);
        $percentageRate = (float)($body['percentage_rate'] ?? 0);

        try {
            $settings = $this->opsService->saveMarkupSettings($superAdmin, $enabled, $markupType, $fixedAmount, $percentageRate);
            Response::success(['settings' => $settings], 'Global operations markup settings saved. Historical transactions remain unchanged.');
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 422);
        }
    }

    public function saveServiceMarkup(Request $request, array $params): void
    {
        $superAdmin = $this->requireSuperAdminActor($request);
        $serviceKey = trim((string)($params['serviceKey'] ?? ''));
        $body = $request->getBody();
        $markupType = (string)($body['markup_type'] ?? 'inherit');
        $fixedAmount = (float)($body['fixed_amount'] ?? 0);
        $percentageRate = (float)($body['percentage_rate'] ?? 0);
        $isActive = array_key_exists('is_active', $body) ? !empty($body['is_active']) : true;

        try {
            $settings = $this->opsService->saveServiceMarkup($superAdmin, $serviceKey, $markupType, $fixedAmount, $percentageRate, $isActive);
            Response::success(['settings' => $settings], "Per-service markup override for '{$serviceKey}' saved. Historical transactions remain unchanged.");
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 422);
        }
    }

    public function getDailyReportSettings(Request $request): void
    {
        $this->requireSuperAdminActor($request);
        try {
            $svc = new AdminOpsDailyReportService();
            Response::success(['settings' => $svc->getSettings()]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function saveDailyReportSettings(Request $request): void
    {
        $superAdmin = $this->requireSuperAdminActor($request);
        $body = $request->getBody();
        $enabled = !empty($body['daily_report_enabled']);
        $email = (string)($body['daily_report_email'] ?? '');

        try {
            $svc = new AdminOpsDailyReportService();
            $settings = $svc->saveSettings($superAdmin, $enabled, $email);
            Response::success(['settings' => $settings], 'Automated daily 10:00 PM Africa/Lagos accounting email settings saved.');
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 422);
        }
    }

    public function listDailyReportLogs(Request $request): void
    {
        $this->requireSuperAdminActor($request);
        $limit = (int)$request->query('limit', 30);
        try {
            $svc = new AdminOpsDailyReportService();
            Response::success(['logs' => $svc->listLogs($limit)]);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function sendDailyReportNow(Request $request): void
    {
        $this->requireSuperAdminActor($request);
        $body = $request->getBody();
        $date = isset($body['date']) && is_string($body['date']) && trim($body['date']) !== '' ? trim($body['date']) : null;
        $overrideEmail = isset($body['recipient_email']) && is_string($body['recipient_email']) && trim($body['recipient_email']) !== '' ? trim($body['recipient_email']) : null;

        try {
            $svc = new AdminOpsDailyReportService();
            $result = $svc->dispatchDailyReport(true, 'manual', $date, $overrideEmail);
            if (empty($result['success'])) {
                Response::error((string)($result['error'] ?? 'Failed to send daily accounting report email.'), 502);
                return;
            }
            Response::success($result, 'Daily operations accounting report sent successfully.');
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 500);
        }
    }

    private function extractRequestedProviderId(Request $request): ?string
    {
        $body = $request->getBody();
        $raw = $body['provider_id'] ?? ($body['payload']['provider_id'] ?? null);
        if ($raw === null) {
            return null;
        }
        $pid = strtolower(trim((string)$raw));
        if ($pid === '') {
            return null;
        }
        if (!preg_match('/^[a-z0-9_-]{2,50}$/', $pid)) {
            Response::error('Invalid provider_id format.', 422);
        }
        return $pid;
    }

    public function opsWalletSummary(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        try {
            Response::success($this->opsService->getOpsWalletSummaryForUi((string)$user['id']));
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 500);
        }
    }

    /**
     * Admin-only live read of the connected TheGreenDome account wallet balance.
     * Strictly gated by requireOpsActor() — customers and unauthenticated callers are blocked.
     */
    public function theGreenDomeWallet(Request $request): void
    {
        $this->requireOpsActor($request);
        try {
            $snapshot = $this->opsService->getLiveTheGreenDomeWallet();
            Response::success(['wallet' => $snapshot]);
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 500);
        }
    }

    public function verificationServices(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        $this->opsService->getOrCreateWallet((string)$user['id'], false);
        AdminOpsContext::enter($user, 'verification');
        try {
            (new VerificationController())->services($request);
        } finally {
            AdminOpsContext::clear();
        }
    }

    public function modificationBanks(Request $request): void
    {
        $this->requireOpsActor($request);
        (new VerificationController())->banks($request);
    }

    public function modificationServices(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        $this->opsService->getOrCreateWallet((string)$user['id'], false);
        AdminOpsContext::enter($user, 'modification');
        try {
            (new ModificationController())->services($request);
        } finally {
            AdminOpsContext::clear();
        }
    }

    public function modificationBvnTypes(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        $this->opsService->getOrCreateWallet((string)$user['id'], false);
        AdminOpsContext::enter($user, 'modification', 'bvn_modification');
        try {
            (new ModificationController())->bvnTypes($request);
        } finally {
            AdminOpsContext::clear();
        }
    }

    public function enrolmentServices(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        $this->opsService->getOrCreateWallet((string)$user['id'], false);
        AdminOpsContext::enter($user, 'enrolment');
        try {
            (new EnrolmentController())->services($request);
        } finally {
            AdminOpsContext::clear();
        }
    }

    public function additionalCatalog(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        $this->opsService->getOrCreateWallet((string)$user['id'], false);
        AdminOpsContext::enter($user, 'additional');
        try {
            (new AdditionalServicesController())->catalog($request);
        } finally {
            AdminOpsContext::clear();
        }
    }

    /**
     * Delegates to existing VerificationController::verify() inside ADMIN_INTERNAL context.
     */
    public function executeVerification(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        $body = $request->getBody();
        $reqSk = strtolower(trim((string)($body['service_key'] ?? $body['serviceKey'] ?? $body['search_type'] ?? '')));
        ServiceVisibilityService::assertAllowedOrForbidden(Database::getInstance(), $user, 'verification', null, $reqSk !== '' ? $reqSk : null);
        $this->opsService->getOrCreateWallet((string)$user['id'], false);
        $requestedProviderId = $this->extractRequestedProviderId($request);
        AdminOpsContext::enter($user, 'verification', null, null, $requestedProviderId);
        // Pre-fetch live TheGreenDome wallet outside any DB transaction when explicitly selected
        if ($requestedProviderId === 'thegreendome') {
            AdminOpsContext::setProviderWalletSnapshot('thegreendome', $this->opsService->getLiveTheGreenDomeWallet());
        }
        try {
            (new VerificationController())->verify($request);
        } finally {
            AdminOpsContext::clear();
        }
    }

    /**
     * Delegates to existing AdditionalServicesController::submit() inside ADMIN_INTERNAL context.
     */
    public function executeAdditional(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        $body = $request->getBody();
        $sk = trim((string)($body['service_key'] ?? ''));
        $optKey = trim((string)($body['type'] ?? ($body['slip_type'] ?? ($body['fields']['type'] ?? ($body['fields']['slip_type'] ?? '')))));
        $db = Database::getInstance();
        ServiceVisibilityService::assertAllowedOrForbidden($db, $user, 'additional_services', null, $sk !== '' ? $sk : null);
        if ($optKey !== '') {
            ServiceVisibilityService::assertAllowedOrForbidden($db, $user, 'additional_services', null, $sk !== '' ? $sk : null, $optKey);
        }
        $this->opsService->getOrCreateWallet((string)$user['id'], false);
        $requestedProviderId = $this->extractRequestedProviderId($request);
        try {
            $costSpec = $sk !== '' ? $this->opsService->resolveStrictProviderCost($sk, $requestedProviderId) : null;
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 422);
            return;
        }
        AdminOpsContext::enter($user, 'additional', $sk !== '' ? $sk : null, $costSpec, $requestedProviderId);
        if (strtolower((string)($costSpec['provider_id'] ?? '')) === 'thegreendome') {
            try {
                $this->opsService->preflightTheGreenDomeBalance((float)($costSpec['base_provider_cost'] ?? $costSpec['unit_cost'] ?? 0), true);
            } catch (Throwable $e) {
                AdminOpsContext::clear();
                $code = (int)$e->getCode();
                Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 402);
                return;
            }
        }
        try {
            (new AdditionalServicesController())->submit($request);
        } finally {
            AdminOpsContext::clear();
        }
    }

    /**
     * Delegates to existing AdditionalServicesController::submitBatchValidation() inside ADMIN_INTERNAL context.
     */
    public function executeBatchValidation(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        ServiceVisibilityService::assertAllowedOrForbidden(Database::getInstance(), $user, 'additional_services', 'additional_services', 'nin_validation');
        $this->opsService->getOrCreateWallet((string)$user['id'], false);
        $body = $request->getBody();
        $requestedProviderId = $this->extractRequestedProviderId($request);
        try {
            $costSpec = $this->opsService->resolveStrictProviderCost('nin_validation', $requestedProviderId);
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 422);
            return;
        }
        AdminOpsContext::enter($user, 'additional', 'nin_validation', $costSpec, $requestedProviderId);
        if (strtolower((string)($costSpec['provider_id'] ?? '')) === 'thegreendome') {
            AdminOpsContext::setProviderWalletSnapshot('thegreendome', $this->opsService->getLiveTheGreenDomeWallet());
        }
        try {
            (new AdditionalServicesController())->submitBatchValidation($request);
        } finally {
            AdminOpsContext::clear();
        }
    }

    /**
     * Delegates to existing AdditionalServicesController::submitBatchTracking() inside ADMIN_INTERNAL context.
     */
    public function executeBatchTracking(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        $body = $request->getBody();
        $sk = strtolower(trim((string)($body['service_key'] ?? '')));
        $optKey = trim((string)($body['type'] ?? ($body['slip_type'] ?? ($body['fields']['type'] ?? ($body['fields']['slip_type'] ?? '')))));
        $db = Database::getInstance();
        ServiceVisibilityService::assertAllowedOrForbidden($db, $user, 'additional_services', null, $sk !== '' ? $sk : null);
        if ($optKey !== '') {
            ServiceVisibilityService::assertAllowedOrForbidden($db, $user, 'additional_services', null, $sk !== '' ? $sk : null, $optKey);
        }
        $this->opsService->getOrCreateWallet((string)$user['id'], false);
        $requestedProviderId = $this->extractRequestedProviderId($request);
        try {
            $costSpec = $sk !== '' ? $this->opsService->resolveStrictProviderCost($sk, $requestedProviderId) : null;
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 422);
            return;
        }
        AdminOpsContext::enter($user, 'additional', $sk !== '' ? $sk : null, $costSpec, $requestedProviderId);
        if (strtolower((string)($costSpec['provider_id'] ?? '')) === 'thegreendome') {
            AdminOpsContext::setProviderWalletSnapshot('thegreendome', $this->opsService->getLiveTheGreenDomeWallet());
        }
        try {
            (new AdditionalServicesController())->submitBatchTracking($request);
        } finally {
            AdminOpsContext::clear();
        }
    }

    /**
     * Delegates to existing ModificationController::submit() inside ADMIN_INTERNAL context.
     */
    public function executeModification(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        $sk = trim((string)($request->getBody()['service_key'] ?? ''));
        ServiceVisibilityService::assertAllowedOrForbidden(Database::getInstance(), $user, 'modification', null, $sk !== '' ? $sk : null);
        $this->opsService->getOrCreateWallet((string)$user['id'], false);
        $requestedProviderId = $this->extractRequestedProviderId($request);
        try {
            $costSpec = $sk !== '' ? $this->opsService->resolveStrictProviderCost($sk, $requestedProviderId) : null;
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 422);
            return;
        }
        AdminOpsContext::enter($user, 'modification', $sk !== '' ? $sk : null, $costSpec, $requestedProviderId);
        if (strtolower((string)($costSpec['provider_id'] ?? '')) === 'thegreendome') {
            try {
                $this->opsService->preflightTheGreenDomeBalance((float)($costSpec['base_provider_cost'] ?? $costSpec['unit_cost'] ?? 0), true);
            } catch (Throwable $e) {
                AdminOpsContext::clear();
                $code = (int)$e->getCode();
                Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 402);
                return;
            }
        }
        try {
            (new ModificationController())->submit($request);
        } finally {
            AdminOpsContext::clear();
        }
    }

    /**
     * Delegates to existing EnrolmentController::submit() inside ADMIN_INTERNAL context.
     */
    public function executeEnrolment(Request $request): void
    {
        $user = $this->requireOpsActor($request);
        $sk = trim((string)($request->getBody()['service_key'] ?? ''));
        ServiceVisibilityService::assertAllowedOrForbidden(Database::getInstance(), $user, 'enrolment', 'enrolment', $sk !== '' ? $sk : null);
        $this->opsService->getOrCreateWallet((string)$user['id'], false);
        $requestedProviderId = $this->extractRequestedProviderId($request);
        try {
            $costSpec = $sk !== '' ? $this->opsService->resolveStrictProviderCost($sk, $requestedProviderId) : null;
        } catch (Throwable $e) {
            $code = (int)$e->getCode();
            Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 422);
            return;
        }
        AdminOpsContext::enter($user, 'enrolment', $sk !== '' ? $sk : null, $costSpec, $requestedProviderId);
        if (strtolower((string)($costSpec['provider_id'] ?? '')) === 'thegreendome') {
            try {
                $this->opsService->preflightTheGreenDomeBalance((float)($costSpec['base_provider_cost'] ?? $costSpec['unit_cost'] ?? 0), true);
            } catch (Throwable $e) {
                AdminOpsContext::clear();
                $code = (int)$e->getCode();
                Response::error($e->getMessage(), ($code >= 400 && $code < 600) ? $code : 402);
                return;
            }
        }
        try {
            (new EnrolmentController())->submit($request);
        } finally {
            AdminOpsContext::clear();
        }
    }
}
