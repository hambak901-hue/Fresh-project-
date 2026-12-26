<?php
/**
 * @file HacosToolRegistryService.php
 * HACOS Phase E — AI Tool Registry, Allowlist Assignments & Governed Tool Execution.
 *
 * Security Guarantees:
 * - Tools explicitly classify risk (`low|medium|high|critical`) and permitted departments.
 * - Hard-blocked financial/wallet/credential/deployment/DDL tools CANNOT be assigned or executed by AI.
 * - Backend validates active status, assignment allowlist, AI permission matrix (deny overrides allow),
 *   hourly rate limits, and active human/CEO approvals before any execution occurs.
 * - Zero shell execution, zero raw SQL interpolation, zero unapproved financial mutations.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\AdminAuditService;
use Throwable;

class HacosToolRegistryService
{
    public static function listTools(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.tools.view', $db, $request);

        $rows = $db->fetchAll(
            'SELECT t.*,
                    (SELECT COUNT(*) FROM hacos_ai_employee_tools et WHERE et.tool_id = t.id AND et.status = "active") AS assigned_ai_count
             FROM hacos_ai_tools t
             ORDER BY t.is_hard_blocked ASC, t.risk_classification DESC, t.tool_key ASC'
        );
        foreach ($rows as &$r) {
            $r['permitted_departments'] = json_decode((string)($r['permitted_departments_json'] ?? '[]'), true) ?: [];
            $r['requires_human_approval'] = (bool)$r['requires_human_approval'];
            $r['is_hard_blocked'] = (bool)$r['is_hard_blocked'];
            $r['approval_tier'] = (int)$r['approval_tier'];
            $r['rate_limit_per_hour'] = (int)$r['rate_limit_per_hour'];
            $r['timeout_sec'] = (int)$r['timeout_sec'];
            $r['assigned_ai_count'] = (int)$r['assigned_ai_count'];
            unset($r['permitted_departments_json']);
        }
        unset($r);
        return $rows;
    }

    public static function saveTool(Database $db, array $ctx, array $payload, Request $request, ?string $toolId = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.tools.manage', $db, $request);

        $toolKey = strtolower(preg_replace('/[^a-z0-9_]/', '', strtolower(trim((string)($payload['tool_key'] ?? '')))) ?: '');
        $displayName = mb_substr(trim((string)($payload['display_name'] ?? '')), 0, 120);
        $category = strtolower(mb_substr(trim((string)($payload['category'] ?? 'analytics')), 0, 48));
        $description = mb_substr(trim((string)($payload['description'] ?? '')), 0, 1000);
        $reqPerm = trim((string)($payload['required_permission_key'] ?? 'hacos.data.read')) ?: 'hacos.data.read';
        $permittedDepts = is_array($payload['permitted_departments'] ?? null)
            ? array_values(array_unique(array_map(fn($d) => strtoupper(trim((string)$d)), $payload['permitted_departments'])))
            : [];
        $risk = strtolower(trim((string)($payload['risk_classification'] ?? 'low')));
        $reqApproval = !empty($payload['requires_human_approval']) ? 1 : 0;
        $approvalTier = max(1, min(4, (int)($payload['approval_tier'] ?? ($risk === 'critical' ? 4 : 1))));
        $rateLimit = max(0, min(5000, (int)($payload['rate_limit_per_hour'] ?? 60)));
        $timeoutSec = max(3, min(120, (int)($payload['timeout_sec'] ?? 30)));
        $avail = strtolower(trim((string)($payload['availability_status'] ?? 'available')));
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));

        if ($toolKey === '' || $displayName === '') {
            Response::error('tool_key and display_name are required.', 422);
        }
        if (!in_array($risk, ['low', 'medium', 'high', 'critical'], true)) {
            Response::error('risk_classification must be low, medium, high, or critical.', 422);
        }
        if (!in_array($avail, ['available', 'maintenance', 'disabled'], true) || !in_array($status, ['active', 'paused', 'disabled'], true)) {
            Response::error('Invalid tool status or availability_status.', 422);
        }

        // Force-lock restricted / hard-blocked tools regardless of input
        $isHardBlocked = HacosApprovalService::isHardBlockedAiAction($toolKey) ? 1 : (!empty($payload['is_hard_blocked']) ? 1 : 0);
        if ($isHardBlocked === 1) {
            $status = 'disabled';
            $avail = 'disabled';
            $reqApproval = 1;
            $approvalTier = 4;
            $permittedDepts = [];
        }

        $existing = null;
        if ($toolId !== null && $toolId !== '') {
            $existing = $db->fetchOne('SELECT * FROM hacos_ai_tools WHERE id = :id LIMIT 1', ['id' => $toolId]);
            if (!$existing) {
                Response::notFound('AI Tool not found.');
            }
            if (!empty($existing['is_hard_blocked']) && ($status !== 'disabled' || $isHardBlocked === 0)) {
                Response::error('Hard-blocked restricted safety tools cannot be unlocked or enabled.', 403, null, 'HARD_BLOCKED_TOOL_IMMUTABLE');
            }
        }

        $targetId = $existing ? (string)$existing['id'] : ('tool_' . substr(bin2hex(random_bytes(8)), 0, 14));
        $dup = $db->fetchOne('SELECT id FROM hacos_ai_tools WHERE tool_key = :tk AND id != :id LIMIT 1', ['tk' => $toolKey, 'id' => $targetId]);
        if ($dup) {
            Response::error("Tool key '{$toolKey}' already exists.", 409);
        }

        if ($existing) {
            $db->execute(
                'UPDATE hacos_ai_tools
                 SET tool_key = :tk, display_name = :dn, category = :cat, description = :dsc,
                     required_permission_key = :rp, permitted_departments_json = :pd, risk_classification = :rc,
                     requires_human_approval = :rha, approval_tier = :at, rate_limit_per_hour = :rl,
                     timeout_sec = :to, is_hard_blocked = :hb, availability_status = :av, status = :st
                 WHERE id = :id',
                [
                    'tk' => $toolKey, 'dn' => $displayName, 'cat' => $category, 'dsc' => $description,
                    'rp' => $reqPerm, 'pd' => json_encode($permittedDepts), 'rc' => $risk,
                    'rha' => $reqApproval, 'at' => $approvalTier, 'rl' => $rateLimit,
                    'to' => $timeoutSec, 'hb' => $isHardBlocked, 'av' => $avail, 'st' => $status, 'id' => $targetId,
                ]
            );
            $act = 'HACOS_AI_TOOL_UPDATED';
        } else {
            $db->execute(
                'INSERT INTO hacos_ai_tools
                 (id, tool_key, display_name, category, description, required_permission_key, permitted_departments_json, risk_classification, requires_human_approval, approval_tier, rate_limit_per_hour, timeout_sec, is_hard_blocked, availability_status, status, created_by_user_id)
                 VALUES (:id, :tk, :dn, :cat, :dsc, :rp, :pd, :rc, :rha, :at, :rl, :to, :hb, :av, :st, :cby)',
                [
                    'id' => $targetId, 'tk' => $toolKey, 'dn' => $displayName, 'cat' => $category, 'dsc' => $description,
                    'rp' => $reqPerm, 'pd' => json_encode($permittedDepts), 'rc' => $risk,
                    'rha' => $reqApproval, 'at' => $approvalTier, 'rl' => $rateLimit,
                    'to' => $timeoutSec, 'hb' => $isHardBlocked, 'av' => $avail, 'st' => $status, 'cby' => $ctx['user_id'],
                ]
            );
            $act = 'HACOS_AI_TOOL_CREATED';
        }

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], $act, 'ai_tool', $targetId, ['tool_key' => $toolKey, 'status' => $status, 'is_hard_blocked' => (bool)$isHardBlocked], 'success', $request);
        return $db->fetchOne('SELECT * FROM hacos_ai_tools WHERE id = :id LIMIT 1', ['id' => $targetId]) ?: [];
    }

    public static function listEmployeeTools(Database $db, array $ctx, Request $request, string $aiEmpId): array
    {
        HacosFoundationService::ensureInitialized($db);
        $ai = $db->fetchOne('SELECT id, department_code FROM hacos_ai_employees WHERE id = :id LIMIT 1', ['id' => $aiEmpId]);
        if (!$ai) {
            Response::notFound('AI Employee not found.');
        }
        HacosPermissionService::requirePermission($ctx, 'hacos.tools.view', $db, $request, (string)$ai['department_code']);

        return $db->fetchAll(
            'SELECT et.*, t.display_name, t.category, t.risk_classification, t.requires_human_approval,
                    t.is_hard_blocked, t.status AS tool_status, t.availability_status
             FROM hacos_ai_employee_tools et
             INNER JOIN hacos_ai_tools t ON t.id = et.tool_id
             WHERE et.ai_employee_id = :eid AND et.status = "active"
             ORDER BY t.tool_key ASC',
            ['eid' => $aiEmpId]
        );
    }

    public static function assignToolToAiEmployee(Database $db, array $ctx, string $aiEmpId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        $ai = $db->fetchOne('SELECT * FROM hacos_ai_employees WHERE id = :id LIMIT 1', ['id' => $aiEmpId]);
        if (!$ai) {
            Response::notFound('AI Employee not found.');
        }
        HacosPermissionService::requirePermission($ctx, 'hacos.tools.manage', $db, $request, (string)$ai['department_code']);

        $toolId = trim((string)($payload['tool_id'] ?? ''));
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));
        $maxCalls = max(1, min(25, (int)($payload['max_calls_per_run'] ?? 3)));
        $approvalOverride = array_key_exists('requires_approval_override', $payload) && $payload['requires_approval_override'] !== null
            ? (!empty($payload['requires_approval_override']) ? 1 : 0)
            : null;

        if ($toolId === '' || !in_array($status, ['active', 'revoked'], true)) {
            Response::error('Valid tool_id and status (active|revoked) are required.', 422);
        }

        $tool = $db->fetchOne('SELECT * FROM hacos_ai_tools WHERE id = :id LIMIT 1', ['id' => $toolId]);
        if (!$tool) {
            Response::notFound('AI Tool not found.');
        }

        if ($status === 'active') {
            if (!empty($tool['is_hard_blocked']) || HacosApprovalService::isHardBlockedAiAction((string)$tool['tool_key'])) {
                HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_BLOCKED_TOOL_ASSIGN_REJECTED', 'ai_employee_tool', $aiEmpId, ['tool_key' => $tool['tool_key']], 'blocked', $request);
                Response::error("Tool '{$tool['tool_key']}' is hard-blocked and cannot be assigned to AI employees.", 403, null, 'HARD_BLOCKED_TOOL');
            }
            $permittedDepts = json_decode((string)($tool['permitted_departments_json'] ?? '[]'), true) ?: [];
            $aiDept = strtoupper((string)$ai['department_code']);
            if (!empty($permittedDepts) && !in_array($aiDept, $permittedDepts, true)) {
                Response::error("Tool '{$tool['tool_key']}' is not permitted for department '{$aiDept}'.", 403, null, 'TOOL_DEPARTMENT_FORBIDDEN');
            }
        }

        $id = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_ai_employee_tools
             (id, ai_employee_id, tool_id, tool_key, max_calls_per_run, requires_approval_override, assigned_by_user_id, status)
             VALUES (:id, :eid, :tid, :tk, :mc, :rao, :aby, :st)
             ON DUPLICATE KEY UPDATE
               max_calls_per_run = :mc2, requires_approval_override = :rao2, assigned_by_user_id = :aby2, status = :st2',
            [
                'id' => $id, 'eid' => $aiEmpId, 'tid' => $toolId, 'tk' => $tool['tool_key'],
                'mc' => $maxCalls, 'rao' => $approvalOverride, 'aby' => $ctx['user_id'], 'st' => $status,
                'mc2' => $maxCalls, 'rao2' => $approvalOverride, 'aby2' => $ctx['user_id'], 'st2' => $status,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $status === 'active' ? 'HACOS_AI_TOOL_ASSIGNED' : 'HACOS_AI_TOOL_REVOKED',
            'ai_employee_tool',
            $aiEmpId,
            ['tool_id' => $toolId, 'tool_key' => $tool['tool_key'], 'status' => $status],
            'success',
            $request
        );

        return self::listEmployeeTools($db, $ctx, $request, $aiEmpId);
    }

    public static function listToolLogs(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.tools.view', $db, $request);

        $aiId = trim((string)($filters['ai_employee_id'] ?? ''));
        $toolKey = trim((string)($filters['tool_key'] ?? ''));
        $status = strtolower(trim((string)($filters['result_status'] ?? '')));
        $limit = max(1, min(150, (int)($filters['limit'] ?? 50)));

        $where = ['1=1'];
        $params = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'tldc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = 'l.department_code IN (' . implode(', ', $ph) . ')';
        }
        if ($aiId !== '') {
            $where[] = 'l.ai_employee_id = :eid';
            $params['eid'] = $aiId;
        }
        if ($toolKey !== '') {
            $where[] = 'l.tool_key = :tk';
            $params['tk'] = $toolKey;
        }
        if ($status !== '') {
            $where[] = 'l.result_status = :st';
            $params['st'] = $status;
        }

        $whereSql = implode(' AND ', $where);
        $rows = $db->fetchAll(
            "SELECT l.*, ae.employee_code, ae.display_name AS ai_employee_name, u.full_name AS actor_name
             FROM hacos_ai_tool_execution_logs l
             LEFT JOIN hacos_ai_employees ae ON ae.id = l.ai_employee_id
             LEFT JOIN users u ON u.id = l.actor_user_id
             WHERE {$whereSql}
             ORDER BY l.executed_at DESC
             LIMIT {$limit}",
            $params
        );
        foreach ($rows as &$r) {
            $r['input_summary'] = json_decode((string)($r['input_summary_json'] ?? '{}'), true) ?: [];
            $r['output_summary'] = json_decode((string)($r['output_summary_json'] ?? 'null'), true);
            unset($r['input_summary_json'], $r['output_summary_json']);
        }
        unset($r);
        return $rows;
    }

    /**
     * Validate ALL security checks and execute a registered safe tool on behalf of an active AI employee.
     *
     * @return array<string, mixed>
     */
    public static function executeToolForAiEmployee(
        Database $db,
        array $ctx,
        array $aiEmployee,
        string $toolKey,
        array $params,
        Request $request,
        ?string $runId = null,
        ?string $approvalId = null
    ): array {
        $start = microtime(true);
        $cleanKey = strtolower(trim($toolKey));
        $aiId = (string)$aiEmployee['id'];
        $deptCode = strtoupper((string)$aiEmployee['department_code']);
        $reqId = AdminAuditService::resolveRequestReference($request);

        $tool = $db->fetchOne('SELECT * FROM hacos_ai_tools WHERE tool_key = :tk LIMIT 1', ['tk' => $cleanKey]);
        if (!$tool) {
            self::logToolExecution($db, $reqId, $runId, $aiId, null, $cleanKey, $deptCode, $approvalId, $ctx['user_id'] ?? null, $params, null, 'denied', 'TOOL_NOT_FOUND', 'Tool is not registered.', $start);
            return ['ok' => false, 'status' => 'denied', 'error_code' => 'TOOL_NOT_FOUND', 'message' => "Tool '{$cleanKey}' is not registered."];
        }

        // 1. Hard-block / disabled checks
        if (!empty($tool['is_hard_blocked']) || HacosApprovalService::isHardBlockedAiAction($cleanKey)) {
            self::logToolExecution($db, $reqId, $runId, $aiId, (string)$tool['id'], $cleanKey, $deptCode, $approvalId, $ctx['user_id'] ?? null, $params, null, 'blocked', 'HARD_BLOCKED_TOOL', 'AI execution of this restricted tool is hard-blocked.', $start);
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_AI_TOOL_HARD_BLOCKED', 'ai_tool', (string)$tool['id'], ['ai_employee_id' => $aiId, 'tool_key' => $cleanKey], 'blocked', $request);
            return ['ok' => false, 'status' => 'blocked', 'error_code' => 'HARD_BLOCKED_TOOL', 'message' => "Tool '{$cleanKey}' is hard-blocked by HACOS security policy."];
        }

        if (($aiEmployee['status'] ?? '') !== 'active') {
            self::logToolExecution($db, $reqId, $runId, $aiId, (string)$tool['id'], $cleanKey, $deptCode, $approvalId, $ctx['user_id'] ?? null, $params, null, 'denied', 'AI_NOT_ACTIVE', 'AI Employee must be active to execute tools.', $start);
            return ['ok' => false, 'status' => 'denied', 'error_code' => 'AI_NOT_ACTIVE', 'message' => 'AI Employee must be in active lifecycle state.'];
        }

        if (($tool['status'] ?? '') !== 'active' || ($tool['availability_status'] ?? '') !== 'available') {
            self::logToolExecution($db, $reqId, $runId, $aiId, (string)$tool['id'], $cleanKey, $deptCode, $approvalId, $ctx['user_id'] ?? null, $params, null, 'denied', 'TOOL_UNAVAILABLE', 'Tool is paused or under maintenance.', $start);
            return ['ok' => false, 'status' => 'denied', 'error_code' => 'TOOL_UNAVAILABLE', 'message' => "Tool '{$cleanKey}' is currently unavailable."];
        }

        // 2. Department boundary check
        $permittedDepts = json_decode((string)($tool['permitted_departments_json'] ?? '[]'), true) ?: [];
        if (!empty($permittedDepts) && !in_array($deptCode, $permittedDepts, true)) {
            self::logToolExecution($db, $reqId, $runId, $aiId, (string)$tool['id'], $cleanKey, $deptCode, $approvalId, $ctx['user_id'] ?? null, $params, null, 'denied', 'TOOL_DEPARTMENT_FORBIDDEN', 'AI employee department is not allowed to invoke this tool.', $start);
            return ['ok' => false, 'status' => 'denied', 'error_code' => 'TOOL_DEPARTMENT_FORBIDDEN', 'message' => "Tool '{$cleanKey}' is not allowed in department '{$deptCode}'."];
        }

        // 3. Explicit tool assignment allowlist check
        $assignment = $db->fetchOne(
            'SELECT * FROM hacos_ai_employee_tools WHERE ai_employee_id = :eid AND tool_id = :tid AND status = "active" LIMIT 1',
            ['eid' => $aiId, 'tid' => $tool['id']]
        );
        if (!$assignment) {
            self::logToolExecution($db, $reqId, $runId, $aiId, (string)$tool['id'], $cleanKey, $deptCode, $approvalId, $ctx['user_id'] ?? null, $params, null, 'denied', 'TOOL_NOT_ASSIGNED', 'Tool is not on this AI employee allowlist.', $start);
            return ['ok' => false, 'status' => 'denied', 'error_code' => 'TOOL_NOT_ASSIGNED', 'message' => "Tool '{$cleanKey}' is not assigned to this AI employee."];
        }

        // 4. AI permission matrix check (explicit deny overrides allow)
        $reqPerm = (string)$tool['required_permission_key'];
        $permRows = $db->fetchAll(
            'SELECT permission_key, effect FROM hacos_ai_employee_permissions WHERE ai_employee_id = :eid AND status = "active"',
            ['eid' => $aiId]
        );
        $explicitDeny = false;
        $explicitAllow = false;
        foreach ($permRows as $pr) {
            if ((string)$pr['permission_key'] === $reqPerm) {
                if ((string)$pr['effect'] === 'deny') {
                    $explicitDeny = true;
                } elseif ((string)$pr['effect'] === 'allow') {
                    $explicitAllow = true;
                }
            }
        }
        $ceiling = json_decode((string)($aiEmployee['permission_ceiling_json'] ?? '[]'), true) ?: [];
        $inCeiling = in_array($reqPerm, $ceiling, true);
        if ($explicitDeny || (!$explicitAllow && !$inCeiling)) {
            self::logToolExecution($db, $reqId, $runId, $aiId, (string)$tool['id'], $cleanKey, $deptCode, $approvalId, $ctx['user_id'] ?? null, $params, null, 'denied', 'AI_PERMISSION_DENIED', "AI employee lacks '{$reqPerm}' or it is explicitly denied.", $start);
            return ['ok' => false, 'status' => 'denied', 'error_code' => 'AI_PERMISSION_DENIED', 'message' => "AI Employee lacks permission '{$reqPerm}'."];
        }

        // 5. Hourly rate-limit check
        $rateCap = (int)($tool['rate_limit_per_hour'] ?? 60);
        if ($rateCap > 0) {
            $hourlyRow = $db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM hacos_ai_tool_execution_logs
                 WHERE tool_key = :tk AND ai_employee_id = :eid AND result_status = "success" AND executed_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)',
                ['tk' => $cleanKey, 'eid' => $aiId]
            );
            if ((int)($hourlyRow['cnt'] ?? 0) >= $rateCap) {
                self::logToolExecution($db, $reqId, $runId, $aiId, (string)$tool['id'], $cleanKey, $deptCode, $approvalId, $ctx['user_id'] ?? null, $params, null, 'denied', 'TOOL_RATE_LIMIT_EXCEEDED', 'Hourly tool execution limit reached.', $start);
                return ['ok' => false, 'status' => 'denied', 'error_code' => 'TOOL_RATE_LIMIT_EXCEEDED', 'message' => 'Hourly tool execution rate limit exceeded.'];
            }
        }

        // 6. Human approval check when required
        $needsApproval = !empty($tool['requires_human_approval']) || ($assignment['requires_approval_override'] !== null && !empty($assignment['requires_approval_override']));
        if ($needsApproval) {
            if ($approvalId === null || $approvalId === '') {
                self::logToolExecution($db, $reqId, $runId, $aiId, (string)$tool['id'], $cleanKey, $deptCode, null, $ctx['user_id'] ?? null, $params, null, 'pending_approval', 'HUMAN_APPROVAL_REQUIRED', 'Human approval ID required before executing this tool.', $start);
                return ['ok' => false, 'status' => 'pending_approval', 'error_code' => 'HUMAN_APPROVAL_REQUIRED', 'message' => "Tool '{$cleanKey}' requires an approved human governance request before execution."];
            }
            $checkAppr = HacosApprovalService::assertExecutableApproval($db, $approvalId, $deptCode, $aiId);
            if (!$checkAppr['ok']) {
                self::logToolExecution($db, $reqId, $runId, $aiId, (string)$tool['id'], $cleanKey, $deptCode, $approvalId, $ctx['user_id'] ?? null, $params, null, 'denied', (string)$checkAppr['code'], (string)$checkAppr['message'], $start);
                return ['ok' => false, 'status' => 'denied', 'error_code' => $checkAppr['code'], 'message' => $checkAppr['message']];
            }
        }

        // 7. Execute strictly scoped, safe, read-only/draft handler
        $output = self::runSafeToolHandler($db, $cleanKey, $deptCode, $params);
        self::logToolExecution($db, $reqId, $runId, $aiId, (string)$tool['id'], $cleanKey, $deptCode, $approvalId, $ctx['user_id'] ?? null, $params, $output, 'success', null, null, $start);

        return [
            'ok' => true,
            'status' => 'success',
            'tool_key' => $cleanKey,
            'output' => $output,
        ];
    }

    /**
     * Safely ensure an active AI employee has its permitted, non-hard-blocked, low-risk
     * read-only tools assigned according to department allowlist and permission ceiling.
     *
     * @return array<int, string> Newly or already active tool keys
     */
    public static function ensureDepartmentToolsForAiEmployee(Database $db, array $aiEmployee, ?string $actorUserId = null): array
    {
        $aiId = (string)($aiEmployee['id'] ?? '');
        $deptCode = strtoupper(trim((string)($aiEmployee['department_code'] ?? '')));
        if ($aiId === '' || $deptCode === '' || ($aiEmployee['status'] ?? '') !== 'active') {
            return [];
        }

        // Ensure read_department_kpis permits DES as well (additive allowlist fix)
        try {
            $kpiTool = $db->fetchOne('SELECT id, permitted_departments_json FROM hacos_ai_tools WHERE tool_key = "read_department_kpis" LIMIT 1');
            if ($kpiTool) {
                $pd = json_decode((string)($kpiTool['permitted_departments_json'] ?? '[]'), true) ?: [];
                if (!in_array('DES', $pd, true)) {
                    $pd[] = 'DES';
                    $db->execute('UPDATE hacos_ai_tools SET permitted_departments_json = :pd WHERE id = :id', ['pd' => json_encode(array_values(array_unique($pd))), 'id' => $kpiTool['id']]);
                }
            }
        } catch (Throwable) {
        }

        $ceiling = json_decode((string)($aiEmployee['permission_ceiling_json'] ?? '[]'), true) ?: [];
        $permRows = $db->fetchAll(
            'SELECT permission_key, effect FROM hacos_ai_employee_permissions WHERE ai_employee_id = :eid AND status = "active"',
            ['eid' => $aiId]
        );
        $explicitAllow = [];
        $explicitDeny = [];
        foreach ($permRows as $pr) {
            if (($pr['effect'] ?? '') === 'deny') {
                $explicitDeny[(string)$pr['permission_key']] = true;
            } elseif (($pr['effect'] ?? '') === 'allow') {
                $explicitAllow[(string)$pr['permission_key']] = true;
            }
        }

        // Check if this AI employee already has explicit active tool assignments (preserve least privilege!)
        $existingActive = $db->fetchAll(
            'SELECT tool_key FROM hacos_ai_employee_tools WHERE ai_employee_id = :eid AND status = "active"',
            ['eid' => $aiId]
        );
        if (!empty($existingActive)) {
            return array_values(array_map(fn($r) => (string)$r['tool_key'], $existingActive));
        }

        $blueprintAllowed = null;
        try {
            $bp = HacosWorkforceProvisioningService::loadBlueprint();
            $empCode = strtoupper(trim((string)($aiEmployee['employee_code'] ?? '')));
            foreach ($bp['roles'] as $r) {
                if (strtoupper((string)$r['employee_code']) === $empCode) {
                    $blueprintAllowed = array_map('strtolower', (array)($r['allowed_tools'] ?? []));
                    break;
                }
            }
        } catch (Throwable) {
        }

        $tools = $db->fetchAll(
            'SELECT * FROM hacos_ai_tools WHERE status = "active" AND availability_status = "available" AND is_hard_blocked = 0 AND requires_human_approval = 0'
        );
        $assigned = [];
        foreach ($tools as $tool) {
            $tk = strtolower((string)$tool['tool_key']);
            if (HacosApprovalService::isHardBlockedAiAction($tk)) {
                continue;
            }
            if ($blueprintAllowed !== null && !in_array($tk, $blueprintAllowed, true)) {
                continue;
            }
            $reqPerm = (string)$tool['required_permission_key'];
            if (!empty($explicitDeny[$reqPerm])) {
                continue;
            }
            if (empty($explicitAllow[$reqPerm]) && !in_array($reqPerm, $ceiling, true)) {
                continue;
            }
            $pd = json_decode((string)($tool['permitted_departments_json'] ?? '[]'), true) ?: [];
            if (!empty($pd) && !in_array($deptCode, array_map('strtoupper', $pd), true)) {
                continue;
            }
            $db->execute(
                'INSERT INTO hacos_ai_employee_tools
                 (id, ai_employee_id, tool_id, tool_key, max_calls_per_run, requires_approval_override, assigned_by_user_id, status)
                 VALUES (:id, :eid, :tid, :tk, 3, NULL, :aby, "active")
                 ON DUPLICATE KEY UPDATE status = IF(status = "revoked", status, "active")',
                [
                    'id' => Security::generateUuid(),
                    'eid' => $aiId,
                    'tid' => (string)$tool['id'],
                    'tk' => $tk,
                    'aby' => $actorUserId,
                ]
            );
            $assigned[] = $tk;
        }
        return $assigned;
    }

    private static function runSafeToolHandler(Database $db, string $toolKey, string $deptCode, array $params): array
    {
        switch ($toolKey) {
            case 'read_department_kpis':
                $dept = $db->fetchOne('SELECT dept_code, name, status, kpi_summary_json FROM hacos_departments WHERE dept_code = :dc LIMIT 1', ['dc' => $deptCode]);
                $empCount = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_human_employees WHERE department_code = :dc AND employment_status = "active"', ['dc' => $deptCode]);
                $aiCount = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_ai_employees WHERE department_code = :dc AND status = "active"', ['dc' => $deptCode]);
                $openTasks = 0;
                $kbDocs = 0;
                try {
                    $openTasks = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE department_code = :dc AND status IN ("open","in_progress","blocked","escalated")', ['dc' => $deptCode])['cnt'] ?? 0);
                } catch (Throwable) {
                }
                try {
                    $kbDocs = (int)($db->fetchOne(
                        'SELECT COUNT(*) AS cnt FROM hacos_knowledge_documents WHERE lifecycle_status = "published" AND (department_code = :dc OR JSON_CONTAINS(shared_departments_json, :dj))',
                        ['dc' => $deptCode, 'dj' => json_encode($deptCode)]
                    )['cnt'] ?? 0);
                } catch (Throwable) {
                }
                return [
                    'department' => $dept['name'] ?? $deptCode,
                    'department_code' => $deptCode,
                    'department_status' => $dept['status'] ?? 'active',
                    'active_humans' => (int)($empCount['cnt'] ?? 0),
                    'active_ai_employees' => (int)($aiCount['cnt'] ?? 0),
                    'open_department_tasks' => $openTasks,
                    'published_kb_documents' => $kbDocs,
                    'kpis' => json_decode((string)($dept['kpi_summary_json'] ?? '[]'), true) ?: [],
                ];

            case 'check_provider_health':
                $providers = $db->fetchAll('SELECT provider_code, display_name, vendor_type, health_status, status, last_health_check_at, last_health_message FROM hacos_ai_providers ORDER BY provider_code ASC');
                $serviceProviders = [];
                try {
                    $serviceProviders = $db->fetchAll('SELECT provider_id, is_active, COUNT(*) AS service_count FROM service_catalogue GROUP BY provider_id, is_active ORDER BY provider_id ASC, is_active DESC');
                } catch (Throwable) {
                }
                $unhealthyAi = count(array_filter($providers, fn($p) => ($p['health_status'] ?? '') !== 'healthy' && ($p['vendor_type'] ?? '') !== 'mock'));
                return [
                    'ai_providers_total' => count($providers),
                    'ai_providers_unhealthy' => $unhealthyAi,
                    'providers' => $providers,
                    'service_catalogue_providers' => $serviceProviders,
                ];

            case 'reconciliation_variance_scan':
                $usageSummary = $db->fetchOne(
                    'SELECT COUNT(*) AS entries, COALESCE(SUM(estimated_cost_usd), 0) AS est_usd, COALESCE(SUM(COALESCE(actual_cost_usd, estimated_cost_usd)), 0) AS eff_usd
                     FROM hacos_ai_usage_logs WHERE department_code = :dc',
                    ['dc' => $deptCode]
                );
                $agg = [];
                try {
                    $agg['pending_deposits'] = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM wallet_deposits WHERE status IN ("pending","processing")')['cnt'] ?? 0);
                } catch (Throwable) {
                }
                try {
                    $agg['transactions_24h'] = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM transactions WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)')['cnt'] ?? 0);
                    $agg['failed_transactions_24h'] = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM transactions WHERE status IN ("failed","error") AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)')['cnt'] ?? 0);
                } catch (Throwable) {
                }
                return ['scope' => $deptCode, 'read_only' => true, 'ai_usage_totals' => $usageSummary, 'platform_aggregates' => $agg];

            case 'triage_support_ticket':
                $byStatus = [];
                $byPriority = [];
                try {
                    $byStatus = $db->fetchAll('SELECT status, COUNT(*) AS cnt FROM support_tickets GROUP BY status ORDER BY cnt DESC LIMIT 10');
                } catch (Throwable) {
                }
                try {
                    $byPriority = $db->fetchAll('SELECT priority, COUNT(*) AS cnt FROM support_tickets WHERE status NOT IN ("closed","resolved") GROUP BY priority ORDER BY cnt DESC LIMIT 10');
                } catch (Throwable) {
                }
                return [
                    'tool_key' => $toolKey,
                    'department_code' => $deptCode,
                    'mode' => 'safe_read_only_aggregate',
                    'tickets_by_status' => $byStatus,
                    'open_by_priority' => $byPriority,
                    'topic' => mb_substr(trim((string)($params['topic'] ?? 'Support queue summary')), 0, 200),
                ];

            case 'retrieve_dept_knowledge':
                $topic = mb_substr(trim((string)($params['topic'] ?? $deptCode . ' operating playbook')), 0, 180);
                $docs = [];
                try {
                    $docs = $db->fetchAll(
                        'SELECT doc_code, title, summary, department_code, lifecycle_status
                         FROM hacos_knowledge_documents
                         WHERE lifecycle_status = "published"
                           AND (department_code = :dc OR JSON_CONTAINS(shared_departments_json, :dj))
                           AND (classification NOT IN ("restricted") OR :dc2 = "EXEC")
                         ORDER BY updated_at DESC
                         LIMIT 5',
                        ['dc' => $deptCode, 'dj' => json_encode($deptCode), 'dc2' => $deptCode]
                    );
                } catch (Throwable) {
                }
                return [
                    'tool_key' => $toolKey,
                    'department_code' => $deptCode,
                    'mode' => 'safe_read_only_knowledge',
                    'query' => $topic,
                    'documents_found' => count($docs),
                    'documents' => $docs,
                ];

            case 'draft_executive_briefing':
            default:
                $snapshot = ['active_departments' => 0, 'open_tasks' => 0, 'pending_approvals' => 0, 'open_alerts' => 0, 'published_kb_docs' => 0, 'active_ai_employees' => 0];
                try {
                    $snapshot['active_departments'] = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_departments WHERE status = "active"')['cnt'] ?? 0);
                    $snapshot['open_tasks'] = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status IN ("open","in_progress","blocked","escalated")')['cnt'] ?? 0);
                    $snapshot['pending_approvals'] = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status IN ("pending","clarification_requested")')['cnt'] ?? 0);
                    $snapshot['open_alerts'] = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_executive_alerts WHERE status = "open"')['cnt'] ?? 0);
                    $snapshot['published_kb_docs'] = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_knowledge_documents WHERE lifecycle_status = "published"')['cnt'] ?? 0);
                    $snapshot['active_ai_employees'] = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_ai_employees WHERE status = "active"')['cnt'] ?? 0);
                } catch (Throwable) {
                }
                return [
                    'tool_key' => $toolKey,
                    'department_code' => $deptCode,
                    'mode' => 'safe_read_only_briefing',
                    'draft_ready' => true,
                    'snapshot' => $snapshot,
                    'note' => mb_substr(trim((string)($params['topic'] ?? 'Executive governance summary prepared from live records.')), 0, 200),
                ];
        }
    }

    private static function logToolExecution(
        Database $db,
        string $requestId,
        ?string $runId,
        string $aiEmployeeId,
        ?string $toolId,
        string $toolKey,
        string $deptCode,
        ?string $approvalId,
        ?string $actorUserId,
        array $inputParams,
        ?array $output,
        string $status,
        ?string $errorCode,
        ?string $errorMessage,
        float $startMicro
    ): void {
        try {
            $duration = (int)round((microtime(true) - $startMicro) * 1000);
            $safeIn = AdminAuditService::redactDetails($inputParams);
            $safeOut = $output !== null ? AdminAuditService::redactDetails($output) : null;
            $db->execute(
                'INSERT INTO hacos_ai_tool_execution_logs
                 (id, request_id, run_id, ai_employee_id, tool_id, tool_key, department_code, approval_id, actor_user_id,
                  input_summary_json, output_summary_json, result_status, error_code, error_message, duration_ms)
                 VALUES
                 (:id, :rid, :run, :eid, :tid, :tk, :dc, :aid, :auid, :injson, :outjson, :st, :ec, :emsg, :dur)',
                [
                    'id' => Security::generateUuid(),
                    'rid' => substr($requestId, 0, 120),
                    'run' => $runId !== null && trim($runId) !== '' ? substr(trim($runId), 0, 36) : null,
                    'eid' => $aiEmployeeId,
                    'tid' => $toolId,
                    'tk' => substr($toolKey, 0, 64),
                    'dc' => substr($deptCode, 0, 24),
                    'aid' => $approvalId,
                    'auid' => $actorUserId,
                    'injson' => json_encode($safeIn, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                    'outjson' => $safeOut !== null ? json_encode($safeOut, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) : null,
                    'st' => $status,
                    'ec' => $errorCode ? substr($errorCode, 0, 64) : null,
                    'emsg' => $errorMessage ? mb_substr($errorMessage, 0, 255) : null,
                    'dur' => max(0, $duration),
                ]
            );
        } catch (Throwable $e) {
            Security::logPrivateError('HacosLogToolExec', $e);
        }
    }
}
