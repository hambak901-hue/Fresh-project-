<?php
/**
 * @file HacosDepartmentWorkflowService.php
 * HACOS Phase K — Department Workflows & 40 Canonical Position Templates (Enterprise Edition).
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use Throwable;

class HacosDepartmentWorkflowService
{
    private const ALLOWED_TRIGGERS = ['manual', 'ticket_event', 'discrepancy_event', 'scheduled_review', 'project_milestone'];
    private const ALLOWED_ACTOR_TYPES = ['human', 'ai_employee', 'human_approval'];
    private const ALLOWED_WF_STATUSES = ['draft', 'active', 'paused', 'archived'];

    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.view', $db, $request);

        $includeInactive = in_array(strtolower((string)$request->query('include_inactive', '1')), ['1', 'true', 'yes'], true);
        $includeArchived = in_array(strtolower((string)$request->query('include_archived', '0')), ['1', 'true', 'yes'], true);

        $departments = self::listLiveDepartments($db, $ctx);
        $templates = self::listPositionTemplates($db, $ctx, $request, '', $includeInactive);
        $workflows = self::listWorkflows($db, $ctx, $request, $includeArchived);
        $runs = self::listWorkflowRuns($db, $ctx, $request);

        $deptCounts = [];
        $activeTemplateCount = 0;
        $inactiveTemplateCount = 0;
        $instantiatedTemplateCount = 0;
        foreach ($templates as $tpl) {
            $dc = strtoupper((string)$tpl['department_code']);
            if ((int)($tpl['is_active'] ?? 1) === 1) {
                $activeTemplateCount++;
                $deptCounts[$dc] = ($deptCounts[$dc] ?? 0) + 1;
            } else {
                $inactiveTemplateCount++;
            }
            if ((int)($tpl['active_instances_count'] ?? 0) > 0) {
                $instantiatedTemplateCount++;
            }
        }

        return [
            'summary' => [
                'position_templates_count' => $activeTemplateCount,
                'position_templates_inactive' => $inactiveTemplateCount,
                'templates_instantiated_count' => $instantiatedTemplateCount,
                'departments_covered' => count($deptCounts),
                'live_departments_count' => count($departments),
                'workflows_count' => count($workflows),
                'active_workflows' => count(array_filter($workflows, fn($w) => $w['status'] === 'active')),
                'paused_workflows' => count(array_filter($workflows, fn($w) => $w['status'] === 'paused')),
                'workflow_runs_count' => count($runs),
                'running_runs' => count(array_filter($runs, fn($r) => $r['status'] === 'running')),
                'awaiting_approval_runs' => count(array_filter($runs, fn($r) => $r['status'] === 'awaiting_approval')),
                'completed_runs' => count(array_filter($runs, fn($r) => $r['status'] === 'completed')),
                'failed_runs' => count(array_filter($runs, fn($r) => $r['status'] === 'failed')),
            ],
            'departments' => $departments,
            'department_template_counts' => $deptCounts,
            'position_templates' => $templates,
            'workflows' => $workflows,
            'runs' => $runs,
        ];
    }

    public static function listLiveDepartments(Database $db, array $ctx): array
    {
        try {
            $where = ['status = "active"'];
            $params = [];
            if (!empty($ctx['is_department_scoped'])) {
                $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
                if (empty($allowed)) {
                    return [];
                }
                $ph = [];
                foreach ($allowed as $i => $dc) {
                    $k = 'lddc_' . $i;
                    $ph[] = ':' . $k;
                    $params[$k] = $dc;
                }
                $where[] = 'dept_code IN (' . implode(', ', $ph) . ')';
            }
            return $db->fetchAll(
                'SELECT dept_code, name, country_code, reporting_line, is_independent_oversight, display_order
                 FROM hacos_departments
                 WHERE ' . implode(' AND ', $where) . '
                 ORDER BY display_order ASC, dept_code ASC',
                $params
            );
        } catch (Throwable) {
            return [];
        }
    }

    private static function assertValidDepartment(Database $db, array $ctx, string $deptCode, Request $request): string
    {
        $dept = strtoupper(trim($deptCode));
        if ($dept === '') {
            Response::error('Department code is required.', 422);
        }
        $row = $db->fetchOne('SELECT dept_code, status FROM hacos_departments WHERE dept_code = :dc LIMIT 1', ['dc' => $dept]);
        if (!$row) {
            Response::error('Department does not exist in active organization directory: ' . $dept, 422, ['department_code' => $dept], 'INVALID_DEPARTMENT');
        }
        HacosPermissionService::assertDepartmentScope($ctx, $dept, $db, $request);
        return $dept;
    }

    private static function normalizeCountry(array $ctx, ?string $rawCountry, Database $db, Request $request): string
    {
        $cc = strtoupper(trim((string)($rawCountry ?: ($ctx['country_scope'] ?? 'NG'))));
        if ($cc === '' || $cc === '*') {
            $cc = 'NG';
        }
        $cc = substr($cc, 0, 2);
        HacosPermissionService::assertCountryScope($ctx, $cc, $db, $request);
        return $cc;
    }

    public static function listPositionTemplates(Database $db, array $ctx, Request $request, string $deptFilter = '', bool $includeInactive = true): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.view', $db, $request);

        $where = ['1=1'];
        $params = [];
        if (!$includeInactive) {
            $where[] = 'is_active = 1';
        }
        $dept = strtoupper(trim($deptFilter));
        if ($dept !== '') {
            HacosPermissionService::assertDepartmentScope($ctx, $dept, $db, $request);
            $where[] = 'department_code = :dc';
            $params['dc'] = $dept;
        } elseif (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'ptdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = 'department_code IN (' . implode(', ', $ph) . ')';
        }

        $rows = $db->fetchAll(
            'SELECT * FROM hacos_position_templates WHERE ' . implode(' AND ', $where) . ' ORDER BY department_code ASC, hierarchy_level ASC, template_code ASC',
            $params
        );

        // Map live active positions by template_code (exact column + fallback prefix match for legacy instantiated rows)
        $positions = [];
        try {
            $positions = $db->fetchAll(
                'SELECT id, position_code, template_code, department_code, title, reports_to_position_id, country_code, status
                 FROM hacos_positions
                 WHERE status = "active"
                 ORDER BY created_at ASC'
            );
        } catch (Throwable) {
            $positions = [];
        }

        $byTemplate = [];
        foreach ($positions as $pos) {
            $tc = strtoupper(trim((string)($pos['template_code'] ?? '')));
            if ($tc === '') {
                foreach ($rows as $tplRow) {
                    $candidate = strtoupper((string)$tplRow['template_code']);
                    $pc = strtoupper((string)$pos['position_code']);
                    if ($pc === $candidate || str_starts_with($pc, $candidate . '_')) {
                        $tc = $candidate;
                        break;
                    }
                }
            }
            if ($tc !== '') {
                $byTemplate[$tc][] = $pos;
            }
        }

        foreach ($rows as &$r) {
            $tc = strtoupper((string)$r['template_code']);
            $parentCode = strtoupper(trim((string)($r['reports_to_template_code'] ?? '')));
            $r['default_permissions'] = json_decode((string)($r['default_permissions_json'] ?? '[]'), true) ?: [];
            $r['responsibilities'] = json_decode((string)($r['responsibilities_json'] ?? '[]'), true) ?: [];
            $r['restrictions'] = json_decode((string)($r['restrictions_json'] ?? '[]'), true) ?: [];
            $r['qualifications'] = json_decode((string)($r['qualifications_json'] ?? '[]'), true) ?: [];
            $r['instantiated_positions'] = $byTemplate[$tc] ?? [];
            $r['active_instances_count'] = count($r['instantiated_positions']);
            $r['parent_position_id'] = ($parentCode !== '' && !empty($byTemplate[$parentCode][0]['id']))
                ? (string)$byTemplate[$parentCode][0]['id']
                : null;
        }
        return $rows;
    }

    public static function toggleTemplateStatus(Database $db, array $ctx, string $templateCode, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.org.manage', $db, $request);

        $tc = strtoupper(trim($templateCode));
        $tpl = $db->fetchOne('SELECT * FROM hacos_position_templates WHERE template_code = :tc LIMIT 1', ['tc' => $tc]);
        if (!$tpl) {
            Response::notFound('Position template not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$tpl['department_code'], $db, $request);

        $isActive = array_key_exists('is_active', $payload) ? (!empty($payload['is_active']) ? 1 : 0) : ((int)$tpl['is_active'] === 1 ? 0 : 1);
        $db->execute(
            'UPDATE hacos_position_templates SET is_active = :ia WHERE template_code = :tc LIMIT 1',
            ['ia' => $isActive, 'tc' => $tc]
        );
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $isActive === 1 ? 'HACOS_POSITION_TEMPLATE_ACTIVATED' : 'HACOS_POSITION_TEMPLATE_DEACTIVATED',
            'position_template',
            (string)$tpl['id'],
            ['template_code' => $tc, 'is_active' => $isActive],
            'success',
            $request,
            (string)$tpl['department_code']
        );

        $updated = $db->fetchOne('SELECT * FROM hacos_position_templates WHERE template_code = :tc LIMIT 1', ['tc' => $tc]) ?: [];
        $updated['default_permissions'] = json_decode((string)($updated['default_permissions_json'] ?? '[]'), true) ?: [];
        $updated['responsibilities'] = json_decode((string)($updated['responsibilities_json'] ?? '[]'), true) ?: [];
        $updated['restrictions'] = json_decode((string)($updated['restrictions_json'] ?? '[]'), true) ?: [];
        $updated['qualifications'] = json_decode((string)($updated['qualifications_json'] ?? '[]'), true) ?: [];
        return $updated;
    }

    public static function instantiateTemplate(Database $db, array $ctx, string $templateCode, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.org.manage', $db, $request);

        $tc = strtoupper(trim($templateCode));
        $tpl = $db->fetchOne('SELECT * FROM hacos_position_templates WHERE template_code = :tc LIMIT 1', ['tc' => $tc]);
        if (!$tpl) {
            Response::notFound('Position template not found.');
        }
        if ((int)($tpl['is_active'] ?? 1) !== 1) {
            Response::error('Cannot instantiate an inactive position template. Reactivate it first.', 422, ['template_code' => $tc], 'TEMPLATE_INACTIVE');
        }

        $dept = self::assertValidDepartment($db, $ctx, (string)$tpl['department_code'], $request);
        $countryCode = self::normalizeCountry($ctx, isset($payload['country_code']) ? (string)$payload['country_code'] : null, $db, $request);
        $allowMultiple = !empty($payload['allow_multiple']);

        // Prevent duplicate active positions unless explicitly overridden
        if (!$allowMultiple) {
            $existing = $db->fetchOne(
                'SELECT id, position_code, title, status FROM hacos_positions
                 WHERE status = "active" AND country_code = :cc
                   AND (template_code = :tc1 OR position_code = :tc2 OR position_code LIKE :tc3)
                 LIMIT 1',
                ['cc' => $countryCode, 'tc1' => $tc, 'tc2' => $tc, 'tc3' => $tc . '_%']
            );
            if ($existing) {
                Response::error(
                    'An active position already exists for template ' . $tc . ' (' . $existing['position_code'] . ').',
                    409,
                    ['existing_position' => $existing, 'template_code' => $tc],
                    'DUPLICATE_ACTIVE_POSITION'
                );
            }
        }

        // Automatically resolve parent reporting position from reports_to_template_code
        $reportsToPosId = null;
        $parentTemplateCode = strtoupper(trim((string)($tpl['reports_to_template_code'] ?? '')));
        if ($parentTemplateCode !== '') {
            $parentPos = $db->fetchOne(
                'SELECT id FROM hacos_positions
                 WHERE status = "active" AND country_code = :cc
                   AND (template_code = :pt1 OR position_code = :pt2 OR position_code LIKE :pt3)
                 ORDER BY created_at ASC LIMIT 1',
                ['cc' => $countryCode, 'pt1' => $parentTemplateCode, 'pt2' => $parentTemplateCode, 'pt3' => $parentTemplateCode . '_%']
            );
            if ($parentPos && !empty($parentPos['id'])) {
                $reportsToPosId = (string)$parentPos['id'];
            }
        }

        $posId = Security::generateUuid();
        $code = substr($tc . '_' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4)), 0, 48);
        $title = mb_substr(trim((string)($payload['title'] ?? $tpl['title'])), 0, 120);
        $employmentType = in_array((string)($tpl['actor_class'] ?? 'human'), ['human', 'ai_employee', 'hybrid'], true)
            ? (string)$tpl['actor_class']
            : 'human';
        $levelRank = max(1, (int)($tpl['hierarchy_level'] ?? 5));
        $isHead = $levelRank <= 2 ? 1 : 0;
        $description = 'Instantiated from canonical template ' . $tc . ' (' . $dept . ')';

        $db->withTransaction(function (Database $tx) use ($posId, $countryCode, $code, $tc, $dept, $title, $levelRank, $reportsToPosId, $employmentType, $description, $isHead, $ctx): void {
            $tx->execute(
                'INSERT INTO hacos_positions
                 (id, tenant_id, country_code, position_code, template_code, department_code, title, level_rank, reports_to_position_id, employment_type, description, is_head_position, status, created_by_user_id)
                 VALUES (:id, "hambak_ng", :cc, :pc, :tc, :dc, :ttl, :lr, :rtp, :et, :dsc, :head, "active", :cby)',
                [
                    'id' => $posId,
                    'cc' => $countryCode,
                    'pc' => $code,
                    'tc' => $tc,
                    'dc' => $dept,
                    'ttl' => $title,
                    'lr' => $levelRank,
                    'rtp' => $reportsToPosId,
                    'et' => $employmentType,
                    'dsc' => $description,
                    'head' => $isHead,
                    'cby' => $ctx['user_id'] ?? null,
                ]
            );

            // Retroactively link any active child positions whose template reports to this template and currently lack reports_to_position_id
            $childTpls = $tx->fetchAll(
                'SELECT template_code FROM hacos_position_templates WHERE reports_to_template_code = :ptc',
                ['ptc' => $tc]
            );
            foreach ($childTpls as $ct) {
                $ctc = strtoupper(trim((string)$ct['template_code']));
                if ($ctc !== '') {
                    $tx->execute(
                        'UPDATE hacos_positions
                         SET reports_to_position_id = :pid
                         WHERE status = "active" AND country_code = :cc AND reports_to_position_id IS NULL
                           AND (template_code = :c1 OR position_code = :c2 OR position_code LIKE :c3)',
                        ['pid' => $posId, 'cc' => $countryCode, 'c1' => $ctc, 'c2' => $ctc, 'c3' => $ctc . '_%']
                    );
                }
            }
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_POSITION_TEMPLATE_INSTANTIATED',
            'position',
            $posId,
            [
                'template_code' => $tc,
                'position_code' => $code,
                'department_code' => $dept,
                'country_code' => $countryCode,
                'reports_to_position_id' => $reportsToPosId,
                'allow_multiple' => $allowMultiple,
            ],
            'success',
            $request,
            $dept
        );
        return [
            'position_id' => $posId,
            'position_code' => $code,
            'template_code' => $tc,
            'department_code' => $dept,
            'country_code' => $countryCode,
            'reports_to_position_id' => $reportsToPosId,
        ];
    }

    private static function hydrateWorkflow(Database $db, array $wf): array
    {
        $steps = $db->fetchAll(
            'SELECT * FROM hacos_department_workflow_steps WHERE workflow_id = :wid ORDER BY step_order ASC',
            ['wid' => $wf['id']]
        );
        foreach ($steps as &$st) {
            $st['expected_inputs'] = json_decode((string)($st['expected_inputs_json'] ?? '[]'), true) ?: [];
            $st['expected_outputs'] = json_decode((string)($st['expected_outputs_json'] ?? '[]'), true) ?: [];
        }
        $wf['steps'] = $steps;
        $runStats = $db->fetchOne(
            'SELECT COUNT(*) AS total_runs,
                    SUM(CASE WHEN status IN ("running", "awaiting_approval") THEN 1 ELSE 0 END) AS active_runs,
                    SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) AS completed_runs
             FROM hacos_department_workflow_runs WHERE workflow_id = :wid',
            ['wid' => $wf['id']]
        );
        $wf['runs_count'] = (int)($runStats['total_runs'] ?? 0);
        $wf['active_runs_count'] = (int)($runStats['active_runs'] ?? 0);
        $wf['completed_runs_count'] = (int)($runStats['completed_runs'] ?? 0);
        return $wf;
    }

    public static function listWorkflows(Database $db, array $ctx, Request $request, bool $includeArchived = false): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.view', $db, $request);

        $where = ['1=1'];
        $params = [];
        if (!$includeArchived) {
            $where[] = 'status != "archived"';
        }
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'wdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = 'department_code IN (' . implode(', ', $ph) . ')';
        }
        $workflows = $db->fetchAll(
            'SELECT * FROM hacos_department_workflows WHERE ' . implode(' AND ', $where) . ' ORDER BY updated_at DESC, created_at DESC LIMIT 100',
            $params
        );
        foreach ($workflows as &$w) {
            $w = self::hydrateWorkflow($db, $w);
        }
        return $workflows;
    }

    public static function getWorkflowDetail(Database $db, array $ctx, string $workflowId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.view', $db, $request);

        $wf = $db->fetchOne('SELECT * FROM hacos_department_workflows WHERE id = :id LIMIT 1', ['id' => $workflowId]);
        if (!$wf) {
            Response::notFound('Department workflow not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$wf['department_code'], $db, $request);
        HacosPermissionService::assertCountryScope($ctx, (string)$wf['country_code'], $db, $request);

        $wf = self::hydrateWorkflow($db, $wf);
        $wf['recent_runs'] = $db->fetchAll(
            'SELECT * FROM hacos_department_workflow_runs WHERE workflow_id = :wid ORDER BY created_at DESC LIMIT 20',
            ['wid' => $workflowId]
        );
        return $wf;
    }

    private static function validateAndInsertSteps(Database $tx, string $workflowId, array $steps): void
    {
        if (empty($steps)) {
            Response::error('At least one workflow step is required.', 422, [], 'STEPS_REQUIRED');
        }
        $order = 1;
        foreach ($steps as $st) {
            $title = mb_substr(trim((string)($st['step_title'] ?? '')), 0, 160);
            if ($title === '') {
                Response::error('Each workflow step requires a step_title.', 422, ['step_order' => $order], 'INVALID_STEP');
            }
            $ownerCode = !empty($st['owner_template_code']) ? strtoupper(trim((string)$st['owner_template_code'])) : null;
            if ($ownerCode !== null) {
                $exists = $tx->fetchOne('SELECT template_code FROM hacos_position_templates WHERE template_code = :tc LIMIT 1', ['tc' => $ownerCode]);
                if (!$exists) {
                    Response::error('Unknown owner_template_code on step ' . $order . ': ' . $ownerCode, 422, ['owner_template_code' => $ownerCode], 'INVALID_TEMPLATE_CODE');
                }
            }
            $actorType = in_array((string)($st['actor_type'] ?? 'human'), self::ALLOWED_ACTOR_TYPES, true)
                ? (string)$st['actor_type']
                : 'human';
            $requiresApproval = (!empty($st['requires_approval']) || $actorType === 'human_approval') ? 1 : 0;
            $approvalTier = max(1, min(4, (int)($st['approval_tier'] ?? ($requiresApproval ? 3 : 1))));
            $dependsOn = isset($st['depends_on_step_order']) && $st['depends_on_step_order'] !== '' && $st['depends_on_step_order'] !== null
                ? max(1, (int)$st['depends_on_step_order'])
                : ($order > 1 ? $order - 1 : null);
            if ($dependsOn !== null && $dependsOn >= $order) {
                Response::error('Step ' . $order . ' cannot depend on itself or a later step.', 422, ['step_order' => $order], 'INVALID_DEPENDENCY');
            }
            $sla = isset($st['sla_hours']) && $st['sla_hours'] !== '' && $st['sla_hours'] !== null
                ? max(1, min(720, (int)$st['sla_hours']))
                : null;
            $retryLimit = max(0, min(10, (int)($st['retry_limit'] ?? 2)));
            $inputs = self::normalizeStringList($st['expected_inputs'] ?? []);
            $outputs = self::normalizeStringList($st['expected_outputs'] ?? []);

            $tx->execute(
                'INSERT INTO hacos_department_workflow_steps
                 (id, workflow_id, step_order, step_title, description, owner_template_code, actor_type, requires_approval, approval_tier, instructions, expected_inputs_json, expected_outputs_json, sla_hours, depends_on_step_order, retry_limit)
                 VALUES (:id, :wid, :ord, :ttl, :dsc, :otc, :at, :ra, :tier, :ins, :ein, :eout, :sla, :dep, :rl)',
                [
                    'id' => Security::generateUuid(),
                    'wid' => $workflowId,
                    'ord' => $order,
                    'ttl' => $title,
                    'dsc' => mb_substr(trim((string)($st['description'] ?? '')), 0, 1000) ?: null,
                    'otc' => $ownerCode,
                    'at' => $actorType,
                    'ra' => $requiresApproval,
                    'tier' => $approvalTier,
                    'ins' => mb_substr(trim((string)($st['instructions'] ?? '')), 0, 2000),
                    'ein' => json_encode($inputs),
                    'eout' => json_encode($outputs),
                    'sla' => $sla,
                    'dep' => $dependsOn,
                    'rl' => $retryLimit,
                ]
            );
            $order++;
        }
    }

    private static function normalizeStringList($raw): array
    {
        if (is_string($raw)) {
            $raw = preg_split('/[\r\n,]+/', $raw) ?: [];
        }
        if (!is_array($raw)) {
            return [];
        }
        $out = [];
        foreach ($raw as $item) {
            $val = mb_substr(trim((string)$item), 0, 200);
            if ($val !== '') {
                $out[] = $val;
            }
        }
        return array_values(array_slice($out, 0, 20));
    }

    public static function createWorkflow(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.manage', $db, $request);

        $dept = self::assertValidDepartment($db, $ctx, (string)($payload['department_code'] ?? 'EXEC'), $request);
        $country = self::normalizeCountry($ctx, isset($payload['country_code']) ? (string)$payload['country_code'] : null, $db, $request);
        $name = mb_substr(trim((string)($payload['name'] ?? '')), 0, 160);
        $description = mb_substr(trim((string)($payload['description'] ?? '')), 0, 2000);
        $objective = mb_substr(trim((string)($payload['objective'] ?? '')), 0, 1500) ?: null;
        $triggerType = strtolower(trim((string)($payload['trigger_type'] ?? 'manual')));
        $slaHours = max(1, min(720, (int)($payload['sla_hours'] ?? 24)));
        $status = in_array((string)($payload['status'] ?? 'active'), ['draft', 'active', 'paused'], true) ? (string)$payload['status'] : 'active';
        $steps = is_array($payload['steps'] ?? null) ? $payload['steps'] : [];

        if ($name === '') {
            Response::error('Workflow name is required.', 422);
        }
        if (!in_array($triggerType, self::ALLOWED_TRIGGERS, true)) {
            $triggerType = 'manual';
        }

        $wid = Security::generateUuid();
        $code = 'WFL-' . $dept . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));

        $db->withTransaction(function (Database $tx) use ($wid, $code, $dept, $country, $name, $description, $objective, $triggerType, $slaHours, $status, $ctx, $steps): void {
            $tx->execute(
                'INSERT INTO hacos_department_workflows
                 (id, workflow_code, department_code, country_code, name, description, objective, trigger_type, sla_hours, version, is_latest_version, status, created_by_user_id, updated_by_user_id)
                 VALUES (:id, :code, :dc, :cc, :nm, :dsc, :obj, :tt, :sla, 1, 1, :st, :cby, :uby)',
                [
                    'id' => $wid, 'code' => $code, 'dc' => $dept, 'cc' => $country,
                    'nm' => $name, 'dsc' => $description, 'obj' => $objective,
                    'tt' => $triggerType, 'sla' => $slaHours, 'st' => $status,
                    'cby' => $ctx['user_id'], 'uby' => $ctx['user_id'],
                ]
            );
            self::validateAndInsertSteps($tx, $wid, $steps);
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DEPARTMENT_WORKFLOW_CREATED',
            'department_workflow',
            $wid,
            ['workflow_code' => $code, 'department_code' => $dept, 'steps_count' => count($steps), 'version' => 1],
            'success',
            $request,
            $dept
        );
        return self::getWorkflowDetail($db, $ctx, $wid, $request);
    }

    public static function updateWorkflow(Database $db, array $ctx, string $workflowId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.manage', $db, $request);

        $wf = $db->fetchOne('SELECT * FROM hacos_department_workflows WHERE id = :id LIMIT 1', ['id' => $workflowId]);
        if (!$wf) {
            Response::notFound('Department workflow not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$wf['department_code'], $db, $request);
        HacosPermissionService::assertCountryScope($ctx, (string)$wf['country_code'], $db, $request);

        if ((string)$wf['status'] === 'archived') {
            Response::error('Archived workflows cannot be edited. Create a new version instead.', 422, [], 'WORKFLOW_ARCHIVED');
        }

        $name = isset($payload['name']) ? mb_substr(trim((string)$payload['name']), 0, 160) : (string)$wf['name'];
        $description = array_key_exists('description', $payload) ? mb_substr(trim((string)$payload['description']), 0, 2000) : (string)($wf['description'] ?? '');
        $objective = array_key_exists('objective', $payload) ? (mb_substr(trim((string)$payload['objective']), 0, 1500) ?: null) : ($wf['objective'] ?? null);
        $triggerType = isset($payload['trigger_type']) && in_array((string)$payload['trigger_type'], self::ALLOWED_TRIGGERS, true)
            ? (string)$payload['trigger_type']
            : (string)$wf['trigger_type'];
        $slaHours = isset($payload['sla_hours']) ? max(1, min(720, (int)$payload['sla_hours'])) : (int)$wf['sla_hours'];
        if ($name === '') {
            Response::error('Workflow name cannot be empty.', 422);
        }

        $hasRuns = (int)(($db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_department_workflow_runs WHERE workflow_id = :wid', ['wid' => $workflowId])['cnt']) ?? 0) > 0;
        $replaceSteps = is_array($payload['steps'] ?? null);
        if ($replaceSteps && $hasRuns) {
            Response::error(
                'This workflow already has execution history. Use "Create New Version" to modify its steps safely.',
                409,
                ['workflow_id' => $workflowId],
                'VERSION_REQUIRED_FOR_STEPS'
            );
        }

        $db->withTransaction(function (Database $tx) use ($workflowId, $name, $description, $objective, $triggerType, $slaHours, $ctx, $replaceSteps, $payload): void {
            $tx->execute(
                'UPDATE hacos_department_workflows
                 SET name = :nm, description = :dsc, objective = :obj, trigger_type = :tt, sla_hours = :sla, updated_by_user_id = :uby
                 WHERE id = :id LIMIT 1',
                [
                    'nm' => $name, 'dsc' => $description, 'obj' => $objective,
                    'tt' => $triggerType, 'sla' => $slaHours, 'uby' => $ctx['user_id'], 'id' => $workflowId,
                ]
            );
            if ($replaceSteps) {
                $tx->execute('DELETE FROM hacos_department_workflow_steps WHERE workflow_id = :wid', ['wid' => $workflowId]);
                self::validateAndInsertSteps($tx, $workflowId, $payload['steps']);
            }
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DEPARTMENT_WORKFLOW_UPDATED',
            'department_workflow',
            $workflowId,
            ['workflow_code' => $wf['workflow_code'], 'steps_replaced' => $replaceSteps],
            'success',
            $request,
            (string)$wf['department_code']
        );
        return self::getWorkflowDetail($db, $ctx, $workflowId, $request);
    }

    public static function setWorkflowStatus(Database $db, array $ctx, string $workflowId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.manage', $db, $request);

        $wf = $db->fetchOne('SELECT * FROM hacos_department_workflows WHERE id = :id LIMIT 1', ['id' => $workflowId]);
        if (!$wf) {
            Response::notFound('Department workflow not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$wf['department_code'], $db, $request);
        HacosPermissionService::assertCountryScope($ctx, (string)$wf['country_code'], $db, $request);

        $target = strtolower(trim((string)($payload['status'] ?? '')));
        if (!in_array($target, self::ALLOWED_WF_STATUSES, true)) {
            Response::error('Invalid workflow status. Allowed: draft, active, paused, archived.', 422);
        }

        $archivedClause = $target === 'archived' ? ', archived_at = NOW()' : '';
        $db->execute(
            'UPDATE hacos_department_workflows SET status = :st, updated_by_user_id = :uby' . $archivedClause . ' WHERE id = :id LIMIT 1',
            ['st' => $target, 'uby' => $ctx['user_id'], 'id' => $workflowId]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DEPARTMENT_WORKFLOW_STATUS_CHANGED',
            'department_workflow',
            $workflowId,
            ['workflow_code' => $wf['workflow_code'], 'from' => $wf['status'], 'to' => $target],
            'success',
            $request,
            (string)$wf['department_code']
        );
        return self::getWorkflowDetail($db, $ctx, $workflowId, $request);
    }

    public static function versionWorkflow(Database $db, array $ctx, string $workflowId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.manage', $db, $request);

        $source = $db->fetchOne('SELECT * FROM hacos_department_workflows WHERE id = :id LIMIT 1', ['id' => $workflowId]);
        if (!$source) {
            Response::notFound('Department workflow not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$source['department_code'], $db, $request);
        HacosPermissionService::assertCountryScope($ctx, (string)$source['country_code'], $db, $request);

        $newVersion = ((int)($source['version'] ?? 1)) + 1;
        $newWid = Security::generateUuid();
        $baseCode = preg_replace('/-V\d+$/', '', (string)$source['workflow_code']);
        $newCode = substr($baseCode . '-V' . $newVersion, 0, 64);
        $name = isset($payload['name']) ? mb_substr(trim((string)$payload['name']), 0, 160) : (string)$source['name'];
        $description = array_key_exists('description', $payload) ? mb_substr(trim((string)$payload['description']), 0, 2000) : (string)($source['description'] ?? '');
        $objective = array_key_exists('objective', $payload) ? (mb_substr(trim((string)$payload['objective']), 0, 1500) ?: null) : ($source['objective'] ?? null);
        $slaHours = isset($payload['sla_hours']) ? max(1, min(720, (int)$payload['sla_hours'])) : (int)$source['sla_hours'];
        $triggerType = isset($payload['trigger_type']) && in_array((string)$payload['trigger_type'], self::ALLOWED_TRIGGERS, true)
            ? (string)$payload['trigger_type']
            : (string)$source['trigger_type'];

        $steps = is_array($payload['steps'] ?? null)
            ? $payload['steps']
            : $db->fetchAll('SELECT * FROM hacos_department_workflow_steps WHERE workflow_id = :wid ORDER BY step_order ASC', ['wid' => $workflowId]);

        $db->withTransaction(function (Database $tx) use ($workflowId, $source, $newWid, $newCode, $newVersion, $name, $description, $objective, $triggerType, $slaHours, $ctx, $steps): void {
            $tx->execute(
                'UPDATE hacos_department_workflows SET is_latest_version = 0, status = IF(status = "active", "paused", status), updated_by_user_id = :uby WHERE id = :id LIMIT 1',
                ['uby' => $ctx['user_id'], 'id' => $workflowId]
            );
            $tx->execute(
                'INSERT INTO hacos_department_workflows
                 (id, workflow_code, department_code, country_code, name, description, objective, trigger_type, sla_hours, version, parent_workflow_id, is_latest_version, status, created_by_user_id, updated_by_user_id)
                 VALUES (:id, :code, :dc, :cc, :nm, :dsc, :obj, :tt, :sla, :ver, :pwid, 1, "active", :cby, :uby)',
                [
                    'id' => $newWid, 'code' => $newCode, 'dc' => $source['department_code'], 'cc' => $source['country_code'],
                    'nm' => $name, 'dsc' => $description, 'obj' => $objective,
                    'tt' => $triggerType, 'sla' => $slaHours, 'ver' => $newVersion,
                    'pwid' => $workflowId, 'cby' => $ctx['user_id'], 'uby' => $ctx['user_id'],
                ]
            );
            self::validateAndInsertSteps($tx, $newWid, $steps);
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DEPARTMENT_WORKFLOW_VERSIONED',
            'department_workflow',
            $newWid,
            ['source_workflow_id' => $workflowId, 'new_code' => $newCode, 'version' => $newVersion],
            'success',
            $request,
            (string)$source['department_code']
        );
        return self::getWorkflowDetail($db, $ctx, $newWid, $request);
    }

    public static function listWorkflowRuns(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.view', $db, $request);

        $where = ['1=1'];
        $params = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'wrdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = 'r.department_code IN (' . implode(', ', $ph) . ')';
        }
        $rows = $db->fetchAll(
            'SELECT r.*, w.name AS workflow_name, w.workflow_code, w.version AS workflow_version,
                    (SELECT COUNT(*) FROM hacos_department_workflow_steps s WHERE s.workflow_id = r.workflow_id) AS total_steps
             FROM hacos_department_workflow_runs r
             LEFT JOIN hacos_department_workflows w ON w.id = r.workflow_id
             WHERE ' . implode(' AND ', $where) . '
             ORDER BY r.created_at DESC LIMIT 100',
            $params
        );
        return $rows;
    }

    public static function getWorkflowRunDetail(Database $db, array $ctx, string $runId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.view', $db, $request);

        $run = $db->fetchOne(
            'SELECT r.*, w.name AS workflow_name, w.workflow_code, w.version AS workflow_version, w.sla_hours AS workflow_sla_hours
             FROM hacos_department_workflow_runs r
             LEFT JOIN hacos_department_workflows w ON w.id = r.workflow_id
             WHERE r.id = :id LIMIT 1',
            ['id' => $runId]
        );
        if (!$run) {
            Response::notFound('Workflow run not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$run['department_code'], $db, $request);
        HacosPermissionService::assertCountryScope($ctx, (string)$run['country_code'], $db, $request);

        $steps = $db->fetchAll(
            'SELECT * FROM hacos_department_workflow_run_steps WHERE run_id = :rid ORDER BY step_order ASC',
            ['rid' => $runId]
        );
        $run['steps'] = $steps;
        $run['approval'] = null;
        if (!empty($run['approval_id'])) {
            $run['approval'] = $db->fetchOne(
                'SELECT id, action_type, status, tier, risk_level, reason, reviewed_at FROM hacos_approvals WHERE id = :id LIMIT 1',
                ['id' => $run['approval_id']]
            );
        }
        return $run;
    }

    public static function startWorkflowRun(Database $db, array $ctx, string $workflowId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.execute', $db, $request);

        $wf = $db->fetchOne('SELECT * FROM hacos_department_workflows WHERE id = :id LIMIT 1', ['id' => $workflowId]);
        if (!$wf) {
            Response::notFound('Department workflow not found.');
        }
        if ((string)$wf['status'] !== 'active') {
            Response::error('Workflow must be active to launch a run.', 422, ['status' => $wf['status']], 'WORKFLOW_NOT_ACTIVE');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$wf['department_code'], $db, $request);
        HacosPermissionService::assertCountryScope($ctx, (string)$wf['country_code'], $db, $request);

        $steps = $db->fetchAll('SELECT * FROM hacos_department_workflow_steps WHERE workflow_id = :wid ORDER BY step_order ASC', ['wid' => $workflowId]);
        if (empty($steps)) {
            Response::error('Workflow has no configured steps and cannot be launched.', 422, [], 'NO_STEPS');
        }

        $firstStep = $steps[0];
        $needsApproval = !empty($firstStep['requires_approval']) || ($firstStep['actor_type'] ?? '') === 'human_approval';
        $runId = Security::generateUuid();
        $runCode = 'WFR-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $approvalId = null;
        $status = 'running';

        // Optionally link a Phase J task for unified execution visibility
        $linkedTaskId = null;
        if (!empty($payload['create_linked_task'])) {
            try {
                $tId = Security::generateUuid();
                $tCode = 'TSK-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
                $db->execute(
                    'INSERT INTO hacos_project_tasks
                     (id, task_code, title, description, department_code, country_code, priority, status, assignee_type, requires_approval, created_by_user_id, updated_by_user_id)
                     VALUES (:id, :code, :ttl, :dsc, :dc, :cc, "high", "in_progress", "human", :ra, :cby, :uby)',
                    [
                        'id' => $tId, 'code' => $tCode,
                        'ttl' => mb_substr('Workflow ' . $wf['workflow_code'] . ': ' . $wf['name'], 0, 180),
                        'dsc' => 'Auto-linked execution task for workflow run ' . $runCode,
                        'dc' => $wf['department_code'], 'cc' => substr((string)$wf['country_code'], 0, 8),
                        'ra' => $needsApproval ? 1 : 0,
                        'cby' => $ctx['user_id'], 'uby' => $ctx['user_id'],
                    ]
                );
                $linkedTaskId = $tId;
            } catch (Throwable) {
                $linkedTaskId = null;
            }
        }

        if ($needsApproval) {
            $apr = HacosApprovalService::createApprovalRequest($db, $ctx, [
                'action_type' => 'workflow_step_approval',
                'resource_type' => 'workflow_run',
                'resource_id' => $runId,
                'department_code' => (string)$wf['department_code'],
                'country_code' => (string)$wf['country_code'],
                'tier' => (int)($firstStep['approval_tier'] ?? 3),
                'risk_level' => (int)($firstStep['approval_tier'] ?? 3) >= 4 ? 'critical' : 'high',
                'reason' => 'Workflow gate step 1: ' . (string)$firstStep['step_title'],
                'payload_snapshot' => ['workflow_id' => $workflowId, 'run_id' => $runId, 'step_order' => 1],
            ], $request);
            $approvalId = $apr['id'] ?? null;
            $status = 'awaiting_approval';
        }

        $contextJson = json_encode($payload['context'] ?? new \stdClass());

        $db->withTransaction(function (Database $tx) use ($runId, $runCode, $workflowId, $wf, $status, $approvalId, $linkedTaskId, $contextJson, $ctx, $steps): void {
            $tx->execute(
                'INSERT INTO hacos_department_workflow_runs
                 (id, run_code, workflow_id, department_code, country_code, current_step_order, status, approval_id, linked_task_id, context_payload_json, started_by_user_id)
                 VALUES (:id, :rc, :wid, :dc, :cc, 1, :st, :aid, :tid, :cp, :sby)',
                [
                    'id' => $runId, 'rc' => $runCode, 'wid' => $workflowId,
                    'dc' => $wf['department_code'], 'cc' => $wf['country_code'],
                    'st' => $status, 'aid' => $approvalId, 'tid' => $linkedTaskId,
                    'cp' => $contextJson, 'sby' => $ctx['user_id'],
                ]
            );
            foreach ($steps as $idx => $st) {
                $isFirst = $idx === 0;
                $stepStatus = $isFirst ? $status : 'pending';
                $tx->execute(
                    'INSERT INTO hacos_department_workflow_run_steps
                     (id, run_id, workflow_id, step_order, step_title, owner_template_code, actor_type, requires_approval, approval_tier, depends_on_step_order, retry_limit, attempt_count, sla_hours, status, linked_task_id, approval_id, input_json, started_at)
                     VALUES (:id, :rid, :wid, :ord, :ttl, :otc, :at, :ra, :tier, :dep, :rl, :ac, :sla, :st, :tid, :aid, :inp, :sat)',
                    [
                        'id' => Security::generateUuid(),
                        'rid' => $runId,
                        'wid' => $workflowId,
                        'ord' => (int)$st['step_order'],
                        'ttl' => (string)$st['step_title'],
                        'otc' => $st['owner_template_code'] ?? null,
                        'at' => (string)($st['actor_type'] ?? 'human'),
                        'ra' => !empty($st['requires_approval']) ? 1 : 0,
                        'tier' => (int)($st['approval_tier'] ?? 2),
                        'dep' => $st['depends_on_step_order'] ?? null,
                        'rl' => (int)($st['retry_limit'] ?? 2),
                        'ac' => $isFirst ? 1 : 0,
                        'sla' => $st['sla_hours'] ?? null,
                        'st' => $stepStatus,
                        'tid' => $isFirst ? $linkedTaskId : null,
                        'aid' => $isFirst ? $approvalId : null,
                        'inp' => $isFirst ? $contextJson : null,
                        'sat' => $isFirst ? gmdate('Y-m-d H:i:s') : null,
                    ]
                );
            }
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_WORKFLOW_RUN_STARTED',
            'workflow_run',
            $runId,
            ['workflow_code' => $wf['workflow_code'], 'run_code' => $runCode, 'status' => $status, 'linked_task_id' => $linkedTaskId],
            'success',
            $request,
            (string)$wf['department_code']
        );
        return self::getWorkflowRunDetail($db, $ctx, $runId, $request);
    }

    public static function advanceWorkflowRun(Database $db, array $ctx, string $runId, Request $request, array $payload = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.execute', $db, $request);

        $run = $db->fetchOne('SELECT * FROM hacos_department_workflow_runs WHERE id = :id LIMIT 1', ['id' => $runId]);
        if (!$run) {
            Response::notFound('Workflow run not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$run['department_code'], $db, $request);
        HacosPermissionService::assertCountryScope($ctx, (string)$run['country_code'], $db, $request);

        if (in_array((string)$run['status'], ['completed', 'cancelled', 'failed'], true)) {
            Response::error('Workflow run is already in terminal state: ' . $run['status'], 422, ['status' => $run['status']], 'RUN_TERMINAL');
        }

        if ((string)$run['status'] === 'awaiting_approval' && !empty($run['approval_id'])) {
            $apr = $db->fetchOne('SELECT status FROM hacos_approvals WHERE id = :id LIMIT 1', ['id' => $run['approval_id']]);
            if (!$apr || !in_array((string)$apr['status'], ['approved', 'executed'], true)) {
                Response::error('Linked workflow governance approval is still pending.', 422, ['approval_id' => $run['approval_id']], 'APPROVAL_PENDING');
            }
        }

        $currentOrder = (int)$run['current_step_order'];
        $outputSummary = mb_substr(trim((string)($payload['output_summary'] ?? 'Step completed')), 0, 2000);
        $steps = $db->fetchAll('SELECT * FROM hacos_department_workflow_steps WHERE workflow_id = :wid ORDER BY step_order ASC', ['wid' => $run['workflow_id']]);
        $nextOrder = $currentOrder + 1;
        $nextStep = null;
        foreach ($steps as $s) {
            if ((int)$s['step_order'] === $nextOrder) {
                $nextStep = $s;
                break;
            }
        }

        $nextApprovalId = null;
        $nextStatus = 'completed';
        if ($nextStep !== null) {
            $needsApproval = !empty($nextStep['requires_approval']) || ($nextStep['actor_type'] ?? '') === 'human_approval';
            $nextStatus = 'running';
            if ($needsApproval) {
                $apr = HacosApprovalService::createApprovalRequest($db, $ctx, [
                    'action_type' => 'workflow_step_approval',
                    'resource_type' => 'workflow_run',
                    'resource_id' => $runId,
                    'department_code' => (string)$run['department_code'],
                    'country_code' => (string)$run['country_code'],
                    'tier' => (int)($nextStep['approval_tier'] ?? 3),
                    'risk_level' => (int)($nextStep['approval_tier'] ?? 3) >= 4 ? 'critical' : 'high',
                    'reason' => 'Workflow gate step ' . $nextOrder . ': ' . (string)$nextStep['step_title'],
                    'payload_snapshot' => ['workflow_id' => $run['workflow_id'], 'run_id' => $runId, 'step_order' => $nextOrder],
                ], $request);
                $nextApprovalId = $apr['id'] ?? null;
                $nextStatus = 'awaiting_approval';
            }
        }

        $db->withTransaction(function (Database $tx) use ($runId, $currentOrder, $nextOrder, $nextStep, $nextStatus, $nextApprovalId, $outputSummary, $ctx, $run): void {
            // Mark current step completed in execution ledger
            $tx->execute(
                'UPDATE hacos_department_workflow_run_steps
                 SET status = "completed", output_summary = :out, completed_at = NOW(), completed_by_user_id = :cby, error_message = NULL
                 WHERE run_id = :rid AND step_order = :ord LIMIT 1',
                ['out' => $outputSummary, 'cby' => $ctx['user_id'], 'rid' => $runId, 'ord' => $currentOrder]
            );

            if ($nextStep === null) {
                $tx->execute(
                    'UPDATE hacos_department_workflow_runs SET status = "completed", outcome_summary = :out, completed_at = NOW(), approval_id = NULL WHERE id = :id LIMIT 1',
                    ['out' => $outputSummary, 'id' => $runId]
                );
                if (!empty($run['linked_task_id'])) {
                    try {
                        $tx->execute(
                            'UPDATE hacos_project_tasks SET status = "completed_pending_verify", deliverable_summary = :out WHERE id = :tid AND status NOT IN ("verified", "cancelled")',
                            ['out' => $outputSummary, 'tid' => $run['linked_task_id']]
                        );
                    } catch (Throwable) {
                        // non-blocking link sync
                    }
                }
            } else {
                $tx->execute(
                    'UPDATE hacos_department_workflow_run_steps
                     SET status = :st, approval_id = :aid, attempt_count = GREATEST(attempt_count, 1), started_at = COALESCE(started_at, NOW())
                     WHERE run_id = :rid AND step_order = :ord LIMIT 1',
                    ['st' => $nextStatus, 'aid' => $nextApprovalId, 'rid' => $runId, 'ord' => $nextOrder]
                );
                $tx->execute(
                    'UPDATE hacos_department_workflow_runs SET current_step_order = :ord, status = :st, approval_id = :aid WHERE id = :id LIMIT 1',
                    ['ord' => $nextOrder, 'st' => $nextStatus, 'aid' => $nextApprovalId, 'id' => $runId]
                );
            }
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $nextStep === null ? 'HACOS_WORKFLOW_RUN_COMPLETED' : 'HACOS_WORKFLOW_RUN_ADVANCED',
            'workflow_run',
            $runId,
            ['run_code' => $run['run_code'], 'completed_step' => $currentOrder, 'next_step' => $nextStep ? $nextOrder : null, 'status' => $nextStatus],
            'success',
            $request,
            (string)$run['department_code']
        );
        return self::getWorkflowRunDetail($db, $ctx, $runId, $request);
    }

    public static function failWorkflowStep(Database $db, array $ctx, string $runId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.execute', $db, $request);

        $run = $db->fetchOne('SELECT * FROM hacos_department_workflow_runs WHERE id = :id LIMIT 1', ['id' => $runId]);
        if (!$run) {
            Response::notFound('Workflow run not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$run['department_code'], $db, $request);
        if (in_array((string)$run['status'], ['completed', 'cancelled'], true)) {
            Response::error('Cannot fail a completed or cancelled workflow run.', 422);
        }

        $reason = mb_substr(trim((string)($payload['error_message'] ?? $payload['reason'] ?? 'Step execution failed')), 0, 1500);
        $currentOrder = (int)$run['current_step_order'];

        $db->withTransaction(function (Database $tx) use ($runId, $currentOrder, $reason): void {
            $tx->execute(
                'UPDATE hacos_department_workflow_run_steps SET status = "failed", error_message = :err WHERE run_id = :rid AND step_order = :ord LIMIT 1',
                ['err' => $reason, 'rid' => $runId, 'ord' => $currentOrder]
            );
            $tx->execute(
                'UPDATE hacos_department_workflow_runs SET status = "failed", failure_reason = :err WHERE id = :id LIMIT 1',
                ['err' => $reason, 'id' => $runId]
            );
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_WORKFLOW_RUN_FAILED',
            'workflow_run',
            $runId,
            ['run_code' => $run['run_code'], 'step_order' => $currentOrder, 'reason' => $reason],
            'failure',
            $request,
            (string)$run['department_code']
        );
        return self::getWorkflowRunDetail($db, $ctx, $runId, $request);
    }

    public static function retryWorkflowStep(Database $db, array $ctx, string $runId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.execute', $db, $request);

        $run = $db->fetchOne('SELECT * FROM hacos_department_workflow_runs WHERE id = :id LIMIT 1', ['id' => $runId]);
        if (!$run) {
            Response::notFound('Workflow run not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$run['department_code'], $db, $request);
        if ((string)$run['status'] !== 'failed') {
            Response::error('Only failed workflow runs can be retried.', 422);
        }

        $currentOrder = (int)$run['current_step_order'];
        $step = $db->fetchOne(
            'SELECT * FROM hacos_department_workflow_run_steps WHERE run_id = :rid AND step_order = :ord LIMIT 1',
            ['rid' => $runId, 'ord' => $currentOrder]
        );
        if (!$step) {
            Response::notFound('Current workflow run step not found.');
        }
        $attempts = (int)($step['attempt_count'] ?? 1);
        $limit = max(0, (int)($step['retry_limit'] ?? 2));
        if ($attempts > $limit) {
            Response::error('Retry limit exceeded for step ' . $currentOrder . ' (' . $attempts . '/' . ($limit + 1) . ' attempts).', 422, ['attempt_count' => $attempts, 'retry_limit' => $limit], 'RETRY_LIMIT_EXCEEDED');
        }

        $targetStatus = (!empty($step['requires_approval']) || ($step['actor_type'] ?? '') === 'human_approval') ? 'awaiting_approval' : 'running';

        $db->withTransaction(function (Database $tx) use ($runId, $currentOrder, $targetStatus): void {
            $tx->execute(
                'UPDATE hacos_department_workflow_run_steps
                 SET status = :st, attempt_count = attempt_count + 1, error_message = NULL
                 WHERE run_id = :rid AND step_order = :ord LIMIT 1',
                ['st' => $targetStatus, 'rid' => $runId, 'ord' => $currentOrder]
            );
            $tx->execute(
                'UPDATE hacos_department_workflow_runs SET status = :st, failure_reason = NULL WHERE id = :id LIMIT 1',
                ['st' => $targetStatus, 'id' => $runId]
            );
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_WORKFLOW_RUN_RETRIED',
            'workflow_run',
            $runId,
            ['run_code' => $run['run_code'], 'step_order' => $currentOrder, 'attempt_count' => $attempts + 1],
            'success',
            $request,
            (string)$run['department_code']
        );
        return self::getWorkflowRunDetail($db, $ctx, $runId, $request);
    }

    public static function cancelWorkflowRun(Database $db, array $ctx, string $runId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.manage', $db, $request);

        $run = $db->fetchOne('SELECT * FROM hacos_department_workflow_runs WHERE id = :id LIMIT 1', ['id' => $runId]);
        if (!$run) {
            Response::notFound('Workflow run not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$run['department_code'], $db, $request);
        if (in_array((string)$run['status'], ['completed', 'cancelled'], true)) {
            Response::error('Workflow run is already completed or cancelled.', 422);
        }

        $reason = mb_substr(trim((string)($payload['reason'] ?? 'Cancelled by operator')), 0, 1000);
        $db->withTransaction(function (Database $tx) use ($runId, $reason): void {
            $tx->execute(
                'UPDATE hacos_department_workflow_run_steps
                 SET status = "cancelled"
                 WHERE run_id = :rid AND status IN ("pending", "running", "awaiting_approval", "failed")',
                ['rid' => $runId]
            );
            $tx->execute(
                'UPDATE hacos_department_workflow_runs SET status = "cancelled", failure_reason = :rsn WHERE id = :id LIMIT 1',
                ['rsn' => $reason, 'id' => $runId]
            );
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_WORKFLOW_RUN_CANCELLED',
            'workflow_run',
            $runId,
            ['run_code' => $run['run_code'], 'reason' => $reason],
            'success',
            $request,
            (string)$run['department_code']
        );
        return self::getWorkflowRunDetail($db, $ctx, $runId, $request);
    }
}
