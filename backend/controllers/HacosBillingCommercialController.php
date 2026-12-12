<?php

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosBillingCommercialService;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;

/**
 * HACOS Phase S — Billing, Usage & Commercial Management Controller.
 */
final class HacosBillingCommercialController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    private function authorizeAdmin(Request $request, string $permission): array
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'commercial_admin', $request, false);
        HacosPermissionService::requirePermission($ctx, $permission, $this->db, $request);
        return $ctx;
    }

    public function adminOverview(Request $request): void
    {
        $this->authorizeAdmin($request, 'hacos.commercial.view');
        Response::json(HacosBillingCommercialService::getAdminOverview($this->db), 200);
    }

    public function savePlan(Request $request, array $params = []): void
    {
        $ctx = $this->authorizeAdmin($request, 'hacos.commercial.manage');
        $rawId = trim((string)($params['id'] ?? $request->param('id', '')));
        $id = $rawId !== '' ? $rawId : null;
        $res = HacosBillingCommercialService::savePlan($this->db, $request->getBody(), $id);
        if ($res['status'] < 400) {
            $plan = $res['data']['plan'] ?? [];
            HacosFoundationService::appendAuditEvent(
                $this->db,
                $ctx['user'],
                $id ? 'HACOS_COMMERCIAL_PLAN_UPDATED' : 'HACOS_COMMERCIAL_PLAN_CREATED',
                'commercial_plan',
                isset($plan['id']) ? (string)$plan['id'] : $id,
                ['plan_code' => $plan['plan_code'] ?? null, 'status' => $plan['status'] ?? null],
                'success',
                $request
            );
        }
        $this->emit($res);
    }

    public function assignSubscription(Request $request): void
    {
        $ctx = $this->authorizeAdmin($request, 'hacos.commercial.manage');
        $res = HacosBillingCommercialService::assignSubscription($this->db, $request->getBody());
        if ($res['status'] < 400) {
            $sub = $res['data']['subscription'] ?? [];
            HacosFoundationService::appendAuditEvent(
                $this->db,
                $ctx['user'],
                'HACOS_COMMERCIAL_SUBSCRIPTION_ASSIGNED',
                'commercial_subscription',
                isset($sub['id']) ? (string)$sub['id'] : null,
                ['api_account_id' => $sub['api_account_id'] ?? null, 'plan_code' => $sub['plan_code'] ?? null, 'period_key' => $sub['period_key'] ?? null],
                'success',
                $request
            );
        }
        $this->emit($res);
    }

    public function recordUsage(Request $request): void
    {
        $ctx = $this->authorizeAdmin($request, 'hacos.commercial.manage');
        $res = HacosBillingCommercialService::recordAndRateUsage($this->db, $request->getBody());
        if ($res['status'] < 400) {
            $rec = $res['data']['usage_record'] ?? [];
            if (empty($res['data']['idempotent_replay'])) {
                HacosFoundationService::appendAuditEvent(
                    $this->db,
                    $ctx['user'],
                    'HACOS_COMMERCIAL_USAGE_RATED',
                    'billing_usage_record',
                    isset($rec['id']) ? (string)$rec['id'] : null,
                    ['billing_mode' => $rec['billing_mode'] ?? null, 'net_billable_ngn' => $rec['net_billable_ngn'] ?? 0],
                    'success',
                    $request
                );
            }
        } elseif (($res['code'] ?? '') === 'LIVE_WALLET_BILLING_DISABLED') {
            HacosFoundationService::appendAuditEvent(
                $this->db,
                $ctx['user'],
                'HACOS_LIVE_BILLING_BLOCKED',
                'billing_usage_record',
                null,
                ['billing_mode' => 'live_wallet'],
                'blocked',
                $request
            );
        }
        $this->emit($res);
    }

    public function generateInvoice(Request $request): void
    {
        $ctx = $this->authorizeAdmin($request, 'hacos.commercial.manage');
        $res = HacosBillingCommercialService::generateInvoiceStatement($this->db, (string)$ctx['user_id'], $request->getBody());
        if ($res['status'] < 400) {
            $inv = $res['data']['invoice'] ?? [];
            HacosFoundationService::appendAuditEvent(
                $this->db,
                $ctx['user'],
                'HACOS_COMMERCIAL_INVOICE_GENERATED',
                'commercial_invoice',
                isset($inv['id']) ? (string)$inv['id'] : null,
                ['invoice_number' => $inv['invoice_number'] ?? null, 'net_total_ngn' => $inv['net_total_ngn'] ?? 0, 'status' => $inv['status'] ?? 'draft'],
                'success',
                $request
            );
        }
        $this->emit($res);
    }

    public function customerBillingSummary(Request $request): void
    {
        $user = Auth::requireAuth($request);
        Response::json(HacosBillingCommercialService::getCustomerBillingSummary($this->db, (string)$user['id']), 200);
    }

    /** @param array<string, mixed> $res */
    private function emit(array $res): void
    {
        $status = (int)($res['status'] ?? 500);
        if ($status >= 400) {
            $err = (string)($res['error'] ?? 'Request failed.');
            Response::json([
                'success' => false,
                'code' => $res['code'] ?? null,
                'error' => $err,
                'message' => $err,
            ], $status);
        }
        Response::json(['success' => true] + ($res['data'] ?? []), $status);
    }
}
