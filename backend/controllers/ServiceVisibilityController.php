<?php
/**
 * @file ServiceVisibilityController.php
 * Superadmin-only controller for Service & Category Visibility Control
 * and Provider Revenue Allocation Audit inspection.
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use InvalidArgumentException;
use Throwable;
use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\AdminAuditService;
use HambakTech\Services\ExpressSlipChainService;
use HambakTech\Services\ProviderRevenueAllocationService;
use HambakTech\Services\ServiceVisibilityService;

class ServiceVisibilityController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    /**
     * GET /api/superadmin/service-visibility/rules
     */
    public function listRules(Request $request): void
    {
        Auth::requireSuperAdmin($request);
        $rules = ServiceVisibilityService::listRules($this->db);
        Response::success([
            'rules' => $rules,
            'count' => count($rules),
        ]);
    }

    /**
     * GET /api/superadmin/service-visibility/options
     * Returns all non-customer staff accounts, active services, and categories for Superadmin rule creation.
     */
    public function options(Request $request): void
    {
        Auth::requireSuperAdmin($request);

        $staffUsers = $this->db->fetchAll(
            'SELECT id, full_name, email, role, status
             FROM users
             WHERE LOWER(role) IN ("superadmin", "admin", "manager", "staff")
             ORDER BY FIELD(LOWER(role), "superadmin", "admin", "manager", "staff"), full_name ASC'
        );

        $services = $this->db->fetchAll(
            'SELECT s.service_key, s.name, s.provider_id, s.selling_price, s.is_active,
                    c.code AS category_code, c.name AS category_name
             FROM service_catalogue s
             JOIN service_categories c ON c.id = s.category_id
             ORDER BY c.code ASC, s.name ASC'
        );

        $categories = $this->db->fetchAll(
            'SELECT code, name FROM service_categories ORDER BY name ASC'
        );

        Response::success([
            'staff_users' => $staffUsers,
            'services' => $services,
            'categories' => $categories,
            'domains' => ServiceVisibilityService::VALID_DOMAINS,
            'scopes' => ServiceVisibilityService::VALID_SCOPES,
            'express_slip_options' => ExpressSlipChainService::getSlipOptions(),
        ]);
    }

    /**
     * POST /api/superadmin/service-visibility/rules
     */
    public function upsertRule(Request $request): void
    {
        $superadmin = Auth::requireSuperAdmin($request);
        $body = $request->getBody();

        try {
            $rule = ServiceVisibilityService::upsertRule($this->db, $superadmin, $body);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
            return;
        } catch (Throwable $e) {
            Response::error('Failed to save service visibility rule.', 500);
            return;
        }

        try {
            AdminAuditService::recordSecurityEvent(
                $this->db,
                'SERVICE_VISIBILITY_RULE_UPDATED',
                'service_visibility_rule',
                (string)($rule['id'] ?? ''),
                [
                    'scope_type' => $rule['scope_type'] ?? null,
                    'target_user_id' => $rule['target_user_id'] ?? null,
                    'target_group' => $rule['target_group'] ?? null,
                    'service_domain' => $rule['service_domain'] ?? null,
                    'service_key' => $rule['service_key'] ?? null,
                    'is_enabled' => $rule['is_enabled'] ?? null,
                    'reason' => $rule['reason'] ?? null,
                    'updated_by_id' => $superadmin['id'] ?? null,
                    'updated_by_name' => $superadmin['full_name'] ?? $superadmin['email'] ?? null,
                ],
                'success',
                $request
            );
        } catch (Throwable) {
        }

        Response::success(['rule' => $rule], 'Service visibility rule saved successfully.');
    }

    /**
     * DELETE /api/superadmin/service-visibility/rules/:id
     */
    public function deleteRule(Request $request, array $params): void
    {
        $superadmin = Auth::requireSuperAdmin($request);
        $id = trim((string)($params['id'] ?? ''));
        if ($id === '') {
            Response::error('Rule ID is required.', 422);
            return;
        }

        $deleted = ServiceVisibilityService::deleteRule($this->db, $id);
        if (!$deleted) {
            Response::notFound('Service visibility rule not found.');
            return;
        }

        try {
            AdminAuditService::recordSecurityEvent(
                $this->db,
                'SERVICE_VISIBILITY_RULE_DELETED',
                'service_visibility_rule',
                $id,
                ['deleted_by_id' => $superadmin['id'] ?? null],
                'success',
                $request
            );
        } catch (Throwable) {
        }

        Response::success(['deleted' => true, 'id' => $id], 'Service visibility rule removed.');
    }

    /**
     * GET /api/superadmin/revenue-allocations
     */
    public function revenueAllocations(Request $request): void
    {
        Auth::requireSuperAdmin($request);
        $limit = (int)($request->query('limit', 100) ?? 100);
        $providerId = $request->query('provider_id');
        $status = $request->query('status');
        $data = ProviderRevenueAllocationService::listRecentAndSummary(
            $this->db,
            $limit,
            is_string($providerId) ? $providerId : null,
            is_string($status) ? $status : null
        );
        Response::success($data);
    }

    /**
     * GET /api/me/service-visibility
     * Returns non-sensitive effective service/category/option restrictions for the authenticated user.
     */
    public function myRestrictions(Request $request): void
    {
        $user = Auth::requireAuth($request);
        ServiceVisibilityService::sendNoCacheHeaders();
        $restrictions = ServiceVisibilityService::getUserRestrictions($this->db, $user);
        Response::success($restrictions);
    }
}
