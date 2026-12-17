<?php
/**
 * @file HacosController.php
 * HACOS Phase C — Foundation REST Controller (`/api/v1/hacos/*`)
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    /**
     * GET /api/v1/hacos/access-context
     * Returns authenticated actor's resolved HACOS role, department scopes, capabilities, and active feature flags.
     */
    public function accessContext(Request $request): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        $flags = HacosFeatureFlagService::getFlags($this->db);

        Response::success([
            'actor' => [
                'user_id' => $ctx['user_id'],
                'full_name' => $user['full_name'] ?? '',
                'email' => $user['email'] ?? '',
                'platform_role' => $ctx['platform_role'],
                'hacos_role' => $ctx['hacos_role'],
                'is_ceo' => $ctx['is_ceo'],
                'is_primary_superadmin' => !empty($ctx['is_primary_superadmin']),
                'ceo_country_scope' => $ctx['ceo_country_scope'] ?? '*',
                'is_chief_of_staff' => $ctx['is_chief_of_staff'],
                'is_auditor' => $ctx['is_auditor'],
                'is_read_only' => $ctx['is_read_only'],
                'is_department_scoped' => $ctx['is_department_scoped'],
                'scoped_departments' => $ctx['scoped_departments'],
                'scoped_countries' => $ctx['scoped_countries'] ?? ['NG'],
                'country_scope' => $ctx['country_scope'],
                'permissions' => $ctx['permissions'],
                'denied_permissions' => $ctx['denied_permissions'] ?? [],
            ],
            'capabilities' => [
                'can_view_overview' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.overview.view'),
                'can_view_organization' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.organization.view'),
                'can_manage_org' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.org.manage'),
                'can_manage_employees' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.employees.manage'),
                'can_view_identity' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.identity.view'),
                'can_manage_roles' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.roles.manage'),
                'can_manage_permissions' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.permissions.manage'),
                'can_manage_sessions' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.sessions.manage'),
                'can_view_ai_employees' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.ai_employees.view'),
                'can_manage_ai_employees' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.ai_employees.manage'),
                'can_manage_providers' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.providers.manage'),
                'can_view_models' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.models.view'),
                'can_manage_models' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.models.manage'),
                'can_view_tools' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.tools.view'),
                'can_manage_tools' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.tools.manage'),
                'can_execute_tools' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.tools.execute'),
                'can_view_approvals' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.approvals.view'),
                'can_decide_approvals' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.approvals.decide'),
                'can_view_budgets' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.budgets.view'),
                'can_manage_budgets' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.budgets.manage'),
                'can_view_usage' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.usage.view'),
                'can_view_developer' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.developer.view'),
                'can_audit_developer' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.developer.audit'),
                'can_execute_developer' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.developer.execute'),
                'can_escalate_developer' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.developer.escalate'),
                'can_review_developer' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.developer.review'),
                'can_release_developer' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.developer.release'),
                'can_view_commercial' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.commercial.view'),
                'can_manage_commercial' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.commercial.manage'),
                'can_view_knowledge' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.knowledge.view'),
                'can_read_knowledge' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.knowledge.read'),
                'can_write_knowledge' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.knowledge.write'),
                'can_publish_knowledge' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.knowledge.publish'),
                'can_manage_knowledge' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.knowledge.manage'),
                'can_view_command_centre' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.command_centre.view'),
                'can_manage_command_centre' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.command_centre.manage'),
                'can_generate_briefs' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.briefs.generate'),
                'can_view_tasks' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.tasks.view'),
                'can_manage_tasks' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.tasks.manage'),
                'can_view_projects' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.projects.view'),
                'can_manage_projects' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.projects.manage'),
                'can_assign_tasks' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.tasks.assign'),
                'can_verify_tasks' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.tasks.verify'),
                'can_view_workflows' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.workflows.view'),
                'can_manage_workflows' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.workflows.manage'),
                'can_execute_workflows' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.workflows.execute'),
                'can_view_integrations' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.integrations.view'),
                'can_manage_integrations' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.integrations.manage'),
                'can_execute_integrations' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.integrations.execute'),
                'can_view_cs' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.cs.view'),
                'can_triage_cs' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.cs.triage'),
                'can_approve_cs_reply' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.cs.approve_reply'),
                'can_view_finance' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.finance.view'),
                'can_reconcile_finance' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.finance.reconcile'),
                'can_propose_finance_correction' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.finance.propose_correction'),
                'can_view_reports' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.reports.view'),
                'can_build_reports' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.reports.build'),
                'can_export_reports' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.reports.export'),
                'can_view_schedules' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.schedules.view'),
                'can_manage_schedules' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.schedules.manage'),
                'can_manage_automation' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.automation.manage'),
                'can_execute_automation' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.automation.execute'),
                'can_manage_dead_letters' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.dead_letters.manage'),
                'can_view_security' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.security.view'),
                'can_manage_security' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.security.manage'),
                'can_manage_compliance' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.compliance.manage'),
                'can_manage_privacy' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.privacy.manage'),
                'can_view_resilience' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.resilience.view'),
                'can_manage_resilience' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.resilience.manage'),
                'can_view_ops' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.ops.view'),
                'can_manage_ops' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.ops.manage'),
                'can_manage_incidents' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.incidents.manage'),
                'can_manage_changes' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.changes.manage'),
                'can_view_platform_scale' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.platform.tenants.view'),
                'can_manage_tenants' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.platform.tenants.manage'),
                'can_manage_countries' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.countries.manage'),
                'can_manage_mobile_api' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.mobile_api.manage'),
                'can_view_settings' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.settings.view'),
                'can_read_audit' => HacosPermissionService::hasPermissionInContext($ctx, 'hacos.audit.read'),
                'can_manage_ceo_governance' => $ctx['is_ceo'],
                'can_manage_ceo_appointments' => !empty($ctx['is_primary_superadmin']),
            ],
            'feature_flags' => $flags,
        ], 'HACOS access context resolved');
    }

    /**
     * GET /api/v1/hacos/overview
     */
    public function overview(Request $request): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        $flags = HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'overview', $request, false);
        HacosPermissionService::requirePermission($ctx, 'hacos.overview.view', $this->db, $request);

        $data = HacosFoundationService::getOverview($this->db, $ctx, $flags);
        Response::success($data, 'HACOS executive overview loaded');
    }

    /**
     * GET /api/v1/hacos/organization
     */
    public function organization(Request $request): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'organization', $request, false);
        HacosPermissionService::requirePermission($ctx, 'hacos.organization.view', $this->db, $request);

        $deptFilter = trim((string)$request->query('department', ''));
        $data = HacosFoundationService::getOrganization($this->db, $ctx, $request, $deptFilter !== '' ? $deptFilter : null);
        Response::success($data, 'HACOS organization governance loaded');
    }

    /**
     * GET /api/v1/hacos/departments/:code
     */
    public function departmentDetail(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'organization', $request, false);

        $code = strtoupper(trim((string)($params['code'] ?? '')));
        HacosPermissionService::requirePermission($ctx, 'hacos.organization.view', $this->db, $request, $code);

        $data = HacosFoundationService::getDepartmentDetail($this->db, $ctx, $code, $request);
        Response::success($data, 'Department detail loaded');
    }

    /**
     * PUT /api/v1/hacos/departments/:code (CEO-only)
     */
    public function updateDepartment(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'organization', $request, false);

        $code = strtoupper(trim((string)($params['code'] ?? '')));
        $dept = HacosFoundationService::updateDepartment($this->db, $ctx, $code, $request->getBody(), $request);
        Response::success(['department' => $dept], "Department {$code} updated");
    }

    /**
     * POST /api/v1/hacos/organization/scopes (CEO-only)
     */
    public function assignScope(Request $request): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'organization', $request, false);

        $scope = HacosFoundationService::assignUserDepartmentScope($this->db, $ctx, $request->getBody(), $request);
        Response::success(['scope' => $scope], 'Department governance scope assigned', 201);
    }

    /**
     * DELETE /api/v1/hacos/organization/scopes/:id (CEO-only)
     */
    public function revokeScope(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'organization', $request, false);

        $id = trim((string)($params['id'] ?? ''));
        HacosFoundationService::revokeUserDepartmentScope($this->db, $ctx, $id, $request);
        Response::success(['revoked_id' => $id], 'Department scope revoked');
    }

    /**
     * GET /api/v1/hacos/settings
     * Allows CEO recovery access even when master kill switch is OFF so the CEO can re-enable HACOS.
     */
    public function settings(Request $request): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        $flags = HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'settings', $request, true);
        HacosPermissionService::requirePermission($ctx, 'hacos.settings.view', $this->db, $request);

        $prereqs = HacosFeatureFlagService::evaluatePrerequisites($this->db, $flags);
        $commercialGate = \HambakTech\Services\Hacos\HacosCommercialService::getAuthorizationGate($this->db);

        Response::success([
            'feature_flags' => $flags,
            'prerequisites' => $prereqs,
            'commercial_authorizations' => $commercialGate,
            'immutable_locks' => HacosFeatureFlagService::IMMUTABLE_LOCK_KEYS,
            'future_phase_keys' => HacosFeatureFlagService::FUTURE_PHASE_KEYS,
            'controlled_safety_keys' => HacosFeatureFlagService::CONTROLLED_SAFETY_KEYS,
            'ceo_recovery_mode' => empty($flags['hacos_master_enabled']) && !empty($ctx['is_ceo']),
            'can_mutate_flags' => !empty($ctx['is_ceo']),
        ], 'HACOS settings and governance flags loaded');
    }

    /**
     * PUT /api/v1/hacos/settings/flags (CEO-only)
     * Explicitly permits CEO to toggle kill switch back ON when disabled.
     */
    public function updateFlags(Request $request): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);

        $updated = HacosFeatureFlagService::updateFlags($this->db, $ctx, $request->getBody(), $request);
        $prereqs = HacosFeatureFlagService::evaluatePrerequisites($this->db, $updated);
        Response::success([
            'feature_flags' => $updated,
            'prerequisites' => $prereqs,
        ], 'HACOS governance feature flags updated');
    }

    /**
     * GET /api/v1/hacos/audit
     */
    public function audit(Request $request): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'audit_preview', $request, false);
        HacosPermissionService::requirePermission($ctx, 'hacos.audit.read', $this->db, $request);

        $limit = max(1, min(200, (int)$request->query('limit', 50)));
        $events = HacosFoundationService::listAuditEvents($this->db, $limit);
        $chain = HacosFoundationService::verifyAuditChain($this->db, 200);

        Response::success([
            'events' => $events,
            'chain_integrity' => $chain,
        ], 'HACOS audit ledger loaded');
    }
}
