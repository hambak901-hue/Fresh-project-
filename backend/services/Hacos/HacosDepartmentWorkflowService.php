<?php
/**
 * @file HacosDepartmentWorkflowService.php
 * HACOS Phase K — Department Workflows & 40 Canonical Position Templates across 12 Departments.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;

class HacosDepartmentWorkflowService
{
    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.view', $db, $request);

        $templates = self::listPositionTemplates($db, $ctx, $request);
        $workflows = self::listWorkflows($db, $ctx, $request);
        $runs = self::listWorkflowRuns($db, $ctx, $request);

        $deptCounts = [];
        foreach ($templates as $tpl) {
            $dc = strtoupper((string)$tpl['department_code']);
            $deptCounts[$dc] = ($deptCounts[$dc] ?? 0) + 1;
        }

        return [
            'summary' => [
                'position_templates_count' => count($templates),
                'departments_covered' => count($deptCounts),
                'workflows_count' => count($workflows),
                'active_workflows' => count(array_filter($workflows, fn($w) => $w['status'] === 'active')),
                'workflow_runs_count' => count($runs),
                'awaiting_approval_runs' => count(array_filter($runs, fn($r) => $r['status'] === 'awaiting_approval')),
            ],
            'department_template_counts' => $deptCounts,
            'position_templates' => $templates,
            'workflows' => $workflows,
            'runs' => $runs,
        ];
    }

    public static function listPositionTemplates(Database $db, array $ctx, Request $request, string $deptFilter = ''): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.view', $db, $request);

        $where = ['is_active = 1'];
        $params = [];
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
        foreach ($rows as &$r) {
            $r['default_permissions'] = json_decode((string)($r['default_permissions_json'] ?? '[]'), true) ?: [];
            $r['responsibilities'] = json_decode((string)($r['responsibilities_json'] ?? '[]'), true) ?: [];
            $r['restrictions'] = json_decode((string)($r['restrictions_json'] ?? '[]'), true) ?: [];
        }
        return $rows;
    }

    public static function instantiateTemplate(Database $db, array $ctx, string $templateCode, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.org.manage', $db, $request);

        $tpl = $db->fetchOne('SELECT * FROM hacos_position_templates WHERE template_code = :tc LIMIT 1', ['tc' => strtoupper(trim($templateCode))]);
        if (!$tpl) {
            Response::notFound('Position template not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$tpl['department_code'], $db, $request);

        $posId = Security::generateUuid();
        $code = substr(strtoupper((string)$tpl['template_code']) . '_' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4)), 0, 48);
        $countryCode = substr(strtoupper(trim((string)($payload['country_code'] ?? $ctx['country_scope'] ?? 'NG'))) ?: 'NG', 0, 2);
        $title = mb_substr(trim((string)($payload['title'] ?? $tpl['title'])), 0, 120);
        $employmentType = ($tpl['actor_class'] ?? 'human') === 'ai_employee' ? 'ai_employee' : 'human';
        $levelRank = max(1, (int)($tpl['hierarchy_level'] ?? 5));
        $isHead = $levelRank <= 2 ? 1 : 0;
        $description = 'Instantiated from canonical template ' . (string)$tpl['template_code'] . ' (' . (string)$tpl['department_code'] . ')';

        $db->execute(
            'INSERT INTO hacos_positions
             (id, tenant_id, country_code, position_code, department_code, title, level_rank, employment_type, description, is_head_position, status, created_by_user_id)
             VALUES (:id, "hambak_ng", :cc, :pc, :dc, :ttl, :lr, :et, :dsc, :head, "active", :cby)',
            [
                'id' => $posId,
                'cc' => $countryCode,
                'pc' => $code,
                'dc' => $tpl['department_code'],
                'ttl' => $title,
                'lr' => $levelRank,
                'et' => $employmentType,
                'dsc' => $description,
                'head' => $isHead,
                'cby' => $ctx['user_id'] ?? null,
            ]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_POSITION_TEMPLATE_INSTANTIATED', 'position', $posId, ['template_code' => $tpl['template_code'], 'department_code' => $tpl['department_code']], 'success', $request);
        return ['position_id' => $posId, 'position_code' => $code, 'template_code' => $tpl['template_code'], 'department_code' => $tpl['department_code']];
    }

    public static function listWorkflows(Database $db, array $ctx, Request $request): array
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
                $k = 'wdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = 'department_code IN (' . implode(', ', $ph) . ')';
        }
        $workflows = $db->fetchAll('SELECT * FROM hacos_department_workflows WHERE ' . implode(' AND ', $where) . ' ORDER BY created_at DESC LIMIT 100', $params);
        foreach ($workflows as &$w) {
            $w['steps'] = $db->fetchAll('SELECT * FROM hacos_department_workflow_steps WHERE workflow_id = :wid ORDER BY step_order ASC', ['wid' => $w['id']]);
        }
        return $workflows;
    }

    public static function createWorkflow(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.manage', $db, $request);

        $dept = strtoupper(trim((string)($payload['department_code'] ?? 'EXEC'))) ?: 'EXEC';
        $country = strtoupper(trim((string)($payload['country_code'] ?? $ctx['country_scope'] ?? 'NG'))) ?: 'NG';
        $name = mb_substr(trim((string)($payload['name'] ?? '')), 0, 160);
        $description = mb_substr(trim((string)($payload['description'] ?? '')), 0, 2000);
        $triggerType = strtolower(trim((string)($payload['trigger_type'] ?? 'manual')));
        $slaHours = max(1, min(720, (int)($payload['sla_hours'] ?? 24)));
        $steps = is_array($payload['steps'] ?? null) ? $payload['steps'] : [];

        if ($name === '') {
            Response::error('Workflow name is required.', 422);
        }
        if (!in_array($triggerType, ['manual', 'ticket_event', 'discrepancy_event', 'scheduled_review', 'project_milestone'], true)) {
            $triggerType = 'manual';
        }
        HacosPermissionService::assertDepartmentScope($ctx, $dept, $db, $request);

        $wid = Security::generateUuid();
        $code = 'WFL-' . $dept . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));

        $db->withTransaction(function (Database $tx) use ($wid, $code, $dept, $country, $name, $description, $triggerType, $slaHours, $ctx, $steps): void {
            $tx->execute(
                'INSERT INTO hacos_department_workflows
                 (id, workflow_code, department_code, country_code, name, description, trigger_type, sla_hours, status, created_by_user_id)
                 VALUES (:id, :code, :dc, :cc, :nm, :dsc, :tt, :sla, "active", :cby)',
                ['id' => $wid, 'code' => $code, 'dc' => $dept, 'cc' => substr($country, 0, 8), 'nm' => $name, 'dsc' => $description, 'tt' => $triggerType, 'sla' => $slaHours, 'cby' => $ctx['user_id']]
            );
            $order = 1;
            foreach ($steps as $st) {
                $tx->execute(
                    'INSERT INTO hacos_department_workflow_steps
                     (id, workflow_id, step_order, step_title, owner_template_code, actor_type, requires_approval, approval_tier, instructions)
                     VALUES (:id, :wid, :ord, :ttl, :otc, :at, :ra, :tier, :ins)',
                    [
                        'id' => Security::generateUuid(),
                        'wid' => $wid,
                        'ord' => $order++,
                        'ttl' => mb_substr(trim((string)($st['step_title'] ?? 'Step')), 0, 160),
                        'otc' => !empty($st['owner_template_code']) ? strtoupper(trim((string)$st['owner_template_code'])) : null,
                        'at' => in_array((string)($st['actor_type'] ?? 'human'), ['human', 'ai_employee', 'human_approval'], true) ? (string)$st['actor_type'] : 'human',
                        'ra' => !empty($st['requires_approval']) ? 1 : 0,
                        'tier' => max(1, min(4, (int)($st['approval_tier'] ?? 2))),
                        'ins' => mb_substr(trim((string)($st['instructions'] ?? '')), 0, 2000),
                    ]
                );
            }
        });

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEPARTMENT_WORKFLOW_CREATED', 'department_workflow', $wid, ['workflow_code' => $code, 'department_code' => $dept], 'success', $request);
        $row = $db->fetchOne('SELECT * FROM hacos_department_workflows WHERE id = :id LIMIT 1', ['id' => $wid]) ?: [];
        $row['steps'] = $db->fetchAll('SELECT * FROM hacos_department_workflow_steps WHERE workflow_id = :wid ORDER BY step_order ASC', ['wid' => $wid]);
        return $row;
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
            $where[] = 'department_code IN (' . implode(', ', $ph) . ')';
        }
        return $db->fetchAll('SELECT * FROM hacos_department_workflow_runs WHERE ' . implode(' AND ', $where) . ' ORDER BY created_at DESC LIMIT 100', $params);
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
            Response::error('Workflow must be active to launch a run.', 422);
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$wf['department_code'], $db, $request);

        $steps = $db->fetchAll('SELECT * FROM hacos_department_workflow_steps WHERE workflow_id = :wid ORDER BY step_order ASC', ['wid' => $workflowId]);
        $firstStep = $steps[0] ?? null;
        $needsApproval = $firstStep && (!empty($firstStep['requires_approval']) || ($firstStep['actor_type'] ?? '') === 'human_approval');

        $runId = Security::generateUuid();
        $runCode = 'WFR-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $approvalId = null;
        $status = 'running';

        if ($needsApproval) {
            $apr = HacosApprovalService::createApprovalRequest($db, $ctx, [
                'action_type' => 'workflow_step_approval',
                'resource_type' => 'workflow_run',
                'resource_id' => $runId,
                'department_code' => (string)$wf['department_code'],
                'country_code' => (string)$wf['country_code'],
                'tier' => (int)($firstStep['approval_tier'] ?? 3),
                'risk_level' => (int)($firstStep['approval_tier'] ?? 3) >= 4 ? 'critical' : 'high',
                'reason' => 'Workflow gate step: ' . (string)$firstStep['step_title'],
                'payload_snapshot' => ['workflow_id' => $workflowId, 'run_id' => $runId, 'step_order' => 1],
            ], $request);
            $approvalId = $apr['id'] ?? null;
            $status = 'awaiting_approval';
        }

        $db->execute(
            'INSERT INTO hacos_department_workflow_runs
             (id, run_code, workflow_id, department_code, country_code, current_step_order, status, approval_id, context_payload_json, started_by_user_id)
             VALUES (:id, :rc, :wid, :dc, :cc, 1, :st, :aid, :cp, :sby)',
            [
                'id' => $runId, 'rc' => $runCode, 'wid' => $workflowId,
                'dc' => $wf['department_code'], 'cc' => $wf['country_code'],
                'st' => $status, 'aid' => $approvalId,
                'cp' => json_encode($payload['context'] ?? new \stdClass()),
                'sby' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_WORKFLOW_RUN_STARTED', 'workflow_run', $runId, ['workflow_code' => $wf['workflow_code'], 'status' => $status], 'success', $request);
        return $db->fetchOne('SELECT * FROM hacos_department_workflow_runs WHERE id = :id LIMIT 1', ['id' => $runId]) ?: [];
    }

    public static function advanceWorkflowRun(Database $db, array $ctx, string $runId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.workflows.execute', $db, $request);

        $run = $db->fetchOne('SELECT * FROM hacos_department_workflow_runs WHERE id = :id LIMIT 1', ['id' => $runId]);
        if (!$run) {
            Response::notFound('Workflow run not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$run['department_code'], $db, $request);

        if ((string)$run['status'] === 'awaiting_approval' && !empty($run['approval_id'])) {
            $apr = $db->fetchOne('SELECT status FROM hacos_approvals WHERE id = :id LIMIT 1', ['id' => $run['approval_id']]);
            if (!$apr || !in_array((string)$apr['status'], ['approved', 'executed'], true)) {
                Response::error('Linked workflow governance approval is still pending.', 422, ['approval_id' => $run['approval_id']], 'APPROVAL_PENDING');
            }
        }

        $steps = $db->fetchAll('SELECT * FROM hacos_department_workflow_steps WHERE workflow_id = :wid ORDER BY step_order ASC', ['wid' => $run['workflow_id']]);
        $nextOrder = ((int)$run['current_step_order']) + 1;
        $nextStep = null;
        foreach ($steps as $s) {
            if ((int)$s['step_order'] === $nextOrder) {
                $nextStep = $s;
                break;
            }
        }

        if ($nextStep === null) {
            $db->execute('UPDATE hacos_department_workflow_runs SET status = "completed", completed_at = NOW() WHERE id = :id', ['id' => $runId]);
        } else {
            $needsApproval = !empty($nextStep['requires_approval']) || ($nextStep['actor_type'] ?? '') === 'human_approval';
            $nextStatus = 'running';
            $nextApprovalId = null;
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
            $db->execute(
                'UPDATE hacos_department_workflow_runs SET current_step_order = :ord, status = :st, approval_id = :aid WHERE id = :id',
                ['ord' => $nextOrder, 'st' => $nextStatus, 'aid' => $nextApprovalId, 'id' => $runId]
            );
        }

        return $db->fetchOne('SELECT * FROM hacos_department_workflow_runs WHERE id = :id LIMIT 1', ['id' => $runId]) ?: [];
    }
}
