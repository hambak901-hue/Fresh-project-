<?php
/**
 * @file HacosOrgService.php
 * HACOS Phase E — Organisation Management:
 * Departments (create/edit/enable/disable/hierarchy), Positions (with cycle prevention),
 * Human Employees (CRUD/link/suspend/reactivate/archive/history), Transfers, & Auth-Filtered Org Chart.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\AdminAuditService;
use Throwable;

class HacosOrgService
{
    public static function createDepartment(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.org.manage', $db, $request);

        $deptCode = strtoupper(preg_replace('/[^A-Z0-9_]/', '', strtoupper(trim((string)($payload['dept_code'] ?? '')))) ?: '');
        $name = mb_substr(trim((string)($payload['name'] ?? '')), 0, 120);
        $mission = mb_substr(trim((string)($payload['mission'] ?? '')), 0, 1000);
        $reportingLine = mb_substr(trim((string)($payload['reporting_line'] ?? 'Chief of Staff -> CEO')), 0, 120) ?: 'Chief of Staff -> CEO';
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? $ctx['country_scope'] ?? 'NG'))) ?: 'NG';
        $parentDeptId = trim((string)($payload['parent_dept_id'] ?? '')) ?: null;
        $headUserId = trim((string)($payload['head_user_id'] ?? '')) ?: null;
        $isOversight = !empty($payload['is_independent_oversight']) ? 1 : 0;
        $displayOrder = max(1, min(999, (int)($payload['display_order'] ?? 20)));
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));

        if ($deptCode === '' || strlen($deptCode) < 2 || strlen($deptCode) > 24) {
            Response::error('dept_code must be 2–24 alphanumeric/underscore characters.', 422);
        }
        if ($name === '') {
            Response::error('Department name is required.', 422);
        }
        if (!in_array($status, ['active', 'paused', 'disabled'], true)) {
            Response::error('Department status must be active, paused, or disabled.', 422);
        }
        if (!preg_match('/^[A-Z]{2}$/', $countryCode)) {
            Response::error('country_code must be a 2-letter ISO code.', 422);
        }
        HacosPermissionService::assertCountryScope($ctx, $countryCode, $db, $request);

        if (!empty($ctx['is_department_scoped'])) {
            Response::error('Department-scoped accounts cannot create new top-level corporate departments.', 403, null, 'CEO_AUTHORITY_REQUIRED');
        }

        $dup = $db->fetchOne(
            'SELECT id FROM hacos_departments WHERE tenant_id = "hambak_ng" AND country_code = :cc AND dept_code = :dc LIMIT 1',
            ['cc' => $countryCode, 'dc' => $deptCode]
        );
        if ($dup) {
            Response::error("Department '{$deptCode}' already exists in {$countryCode}.", 409);
        }

        if ($parentDeptId !== null) {
            $parent = $db->fetchOne('SELECT id FROM hacos_departments WHERE id = :pid LIMIT 1', ['pid' => $parentDeptId]);
            if (!$parent) {
                Response::error('Selected parent department does not exist.', 422);
            }
        }

        if ($headUserId !== null) {
            $target = $db->fetchOne('SELECT id, role, status FROM users WHERE id = :id LIMIT 1', ['id' => $headUserId]);
            if (!$target || ($target['status'] ?? '') !== 'active' || !Auth::isConsoleRole((string)($target['role'] ?? ''))) {
                Response::error('Department head must be an active internal console user.', 422);
            }
        }

        $kpis = is_array($payload['kpi_summary'] ?? null)
            ? array_values(array_filter(array_map(fn($v) => mb_substr(trim((string)$v), 0, 120), $payload['kpi_summary'])))
            : [];

        $id = 'dept_' . strtolower($deptCode) . '_' . substr(bin2hex(random_bytes(4)), 0, 6);
        $db->execute(
            'INSERT INTO hacos_departments
             (id, tenant_id, country_code, dept_code, name, mission, reporting_line, head_user_id, parent_dept_id, is_independent_oversight, kpi_summary_json, display_order, status)
             VALUES (:id, "hambak_ng", :cc, :dc, :nm, :mis, :rep, :huid, :pid, :ind, :kpi, :ord, :st)',
            [
                'id' => $id,
                'cc' => $countryCode,
                'dc' => $deptCode,
                'nm' => $name,
                'mis' => $mission,
                'rep' => $reportingLine,
                'huid' => $headUserId,
                'pid' => $parentDeptId,
                'ind' => $isOversight,
                'kpi' => json_encode($kpis, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                'ord' => $displayOrder,
                'st' => $status,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DEPARTMENT_CREATED',
            'department',
            $deptCode,
            ['id' => $id, 'dept_code' => $deptCode, 'name' => $name, 'country_code' => $countryCode, 'status' => $status],
            'success',
            $request,
            $id
        );

        return self::getDepartmentByCode($db, $deptCode);
    }

    public static function updateDepartmentFull(Database $db, array $ctx, string $deptCode, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        $cleanCode = strtoupper(trim($deptCode));
        HacosPermissionService::requirePermission($ctx, 'hacos.org.manage', $db, $request, $cleanCode);

        $existing = $db->fetchOne('SELECT * FROM hacos_departments WHERE dept_code = :c LIMIT 1', ['c' => $cleanCode]);
        if (!$existing) {
            Response::notFound("Department '{$cleanCode}' was not found.");
        }

        $updates = [];
        $params = ['id' => $existing['id']];
        $nextSnap = [];

        if (isset($payload['name']) && is_string($payload['name'])) {
            $nm = mb_substr(trim($payload['name']), 0, 120);
            if ($nm === '') {
                Response::error('Department name cannot be empty.', 422);
            }
            $updates[] = 'name = :nm';
            $params['nm'] = $nm;
            $nextSnap['name'] = $nm;
        }
        if (isset($payload['mission']) && is_string($payload['mission'])) {
            $mis = mb_substr(trim($payload['mission']), 0, 1000);
            $updates[] = 'mission = :mis';
            $params['mis'] = $mis;
            $nextSnap['mission'] = $mis;
        }
        if (isset($payload['reporting_line']) && is_string($payload['reporting_line'])) {
            $rep = mb_substr(trim($payload['reporting_line']), 0, 120);
            if ($rep !== '') {
                $updates[] = 'reporting_line = :rep';
                $params['rep'] = $rep;
                $nextSnap['reporting_line'] = $rep;
            }
        }
        if (isset($payload['status'])) {
            $st = strtolower(trim((string)$payload['status']));
            if (!in_array($st, ['active', 'paused', 'disabled'], true)) {
                Response::error('Department status must be active, paused, or disabled.', 422);
            }
            if ($st === 'disabled' && empty($ctx['is_ceo'])) {
                Response::error('Only CEO can disable an entire corporate department.', 403, null, 'CEO_AUTHORITY_REQUIRED');
            }
            $updates[] = 'status = :st';
            $params['st'] = $st;
            $nextSnap['status'] = $st;
        }
        if (array_key_exists('head_user_id', $payload)) {
            $huid = trim((string)($payload['head_user_id'] ?? ''));
            if ($huid === '') {
                $updates[] = 'head_user_id = NULL';
                $nextSnap['head_user_id'] = null;
            } else {
                $target = $db->fetchOne('SELECT id, role, status FROM users WHERE id = :id LIMIT 1', ['id' => $huid]);
                if (!$target || ($target['status'] ?? '') !== 'active' || !Auth::isConsoleRole((string)($target['role'] ?? ''))) {
                    Response::error('Department head must be an active internal console user.', 422);
                }
                $updates[] = 'head_user_id = :huid';
                $params['huid'] = $huid;
                $nextSnap['head_user_id'] = $huid;
            }
        }
        if (array_key_exists('parent_dept_id', $payload)) {
            $pid = trim((string)($payload['parent_dept_id'] ?? ''));
            if ($pid === '') {
                $updates[] = 'parent_dept_id = NULL';
                $nextSnap['parent_dept_id'] = null;
            } else {
                if ($pid === (string)$existing['id']) {
                    Response::error('A department cannot report to itself.', 422);
                }
                self::assertNoDepartmentCycle($db, (string)$existing['id'], $pid);
                $updates[] = 'parent_dept_id = :pid';
                $params['pid'] = $pid;
                $nextSnap['parent_dept_id'] = $pid;
            }
        }
        if (isset($payload['display_order'])) {
            $ord = max(1, min(999, (int)$payload['display_order']));
            $updates[] = 'display_order = :ord';
            $params['ord'] = $ord;
            $nextSnap['display_order'] = $ord;
        }

        if (!empty($updates)) {
            $db->execute('UPDATE hacos_departments SET ' . implode(', ', $updates) . ' WHERE id = :id', $params);
            $diff = AdminAuditService::buildDiff($existing, array_merge($existing, $nextSnap), array_keys($nextSnap));
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEPARTMENT_UPDATED', 'department', $cleanCode, $diff, 'success', $request, (string)$existing['id']);
        }

        return self::getDepartmentByCode($db, $cleanCode);
    }

    public static function listPositions(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.organization.view', $db, $request);

        $dept = strtoupper(trim((string)($filters['department'] ?? '')));
        $status = strtolower(trim((string)($filters['status'] ?? '')));

        if ($dept !== '') {
            HacosPermissionService::assertDepartmentScope($ctx, $dept, $db, $request);
        }

        $sql = 'SELECT p.*, d.name AS department_name, rp.title AS reports_to_title, rp.position_code AS reports_to_code
                FROM hacos_positions p
                LEFT JOIN hacos_departments d ON d.dept_code = p.department_code
                LEFT JOIN hacos_positions rp ON rp.id = p.reports_to_position_id
                WHERE 1=1';
        $params = [];

        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'pdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $sql .= ' AND p.department_code IN (' . implode(', ', $ph) . ')';
        }
        if ($dept !== '') {
            $sql .= ' AND p.department_code = :dept';
            $params['dept'] = $dept;
        }
        if ($status !== '') {
            $sql .= ' AND p.status = :st';
            $params['st'] = $status;
        }

        $sql .= ' ORDER BY p.level_rank ASC, p.department_code ASC, p.title ASC';
        $rows = $db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $r['is_head_position'] = (bool)($r['is_head_position'] ?? false);
            $r['level_rank'] = (int)($r['level_rank'] ?? 5);
        }
        unset($r);
        return $rows;
    }

    public static function savePosition(Database $db, array $ctx, array $payload, Request $request, ?string $positionId = null): array
    {
        HacosFoundationService::ensureInitialized($db);

        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? '')));
        $posCode = strtoupper(preg_replace('/[^A-Z0-9_-]/', '', strtoupper(trim((string)($payload['position_code'] ?? '')))) ?: '');
        $title = mb_substr(trim((string)($payload['title'] ?? '')), 0, 120);
        $levelRank = max(1, min(20, (int)($payload['level_rank'] ?? 5)));
        $reportsToId = trim((string)($payload['reports_to_position_id'] ?? '')) ?: null;
        $empType = strtolower(trim((string)($payload['employment_type'] ?? 'human')));
        $description = mb_substr(trim((string)($payload['description'] ?? '')), 0, 1000);
        $isHead = !empty($payload['is_head_position']) ? 1 : 0;
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? 'NG'))) ?: 'NG';

        if ($title === '' || $deptCode === '') {
            Response::error('department_code and title are required.', 422);
        }
        if (!in_array($empType, ['human', 'ai_employee', 'hybrid'], true)) {
            Response::error('employment_type must be human, ai_employee, or hybrid.', 422);
        }
        if (!in_array($status, ['active', 'paused', 'archived'], true)) {
            Response::error('Position status must be active, paused, or archived.', 422);
        }

        HacosPermissionService::requirePermission($ctx, 'hacos.org.manage', $db, $request, $deptCode, $countryCode);

        $dept = $db->fetchOne('SELECT id FROM hacos_departments WHERE dept_code = :dc LIMIT 1', ['dc' => $deptCode]);
        if (!$dept) {
            Response::notFound("Department '{$deptCode}' does not exist.");
        }

        $existing = null;
        if ($positionId !== null && $positionId !== '') {
            $existing = $db->fetchOne('SELECT * FROM hacos_positions WHERE id = :id LIMIT 1', ['id' => $positionId]);
            if (!$existing) {
                Response::notFound('Position not found.');
            }
            HacosPermissionService::assertDepartmentScope($ctx, (string)$existing['department_code'], $db, $request);
        }

        $targetId = $existing ? (string)$existing['id'] : ('pos_' . substr(bin2hex(random_bytes(8)), 0, 16));
        if ($reportsToId !== null) {
            if ($reportsToId === $targetId) {
                Response::error('Hierarchy error: A position cannot report to itself.', 422, null, 'HIERARCHY_CYCLE_BLOCKED');
            }
            $parentPos = $db->fetchOne('SELECT id FROM hacos_positions WHERE id = :id LIMIT 1', ['id' => $reportsToId]);
            if (!$parentPos) {
                Response::error('reports_to_position_id does not exist.', 422);
            }
            self::assertNoPositionCycle($db, $targetId, $reportsToId);
        }

        if ($posCode === '') {
            $posCode = 'POS-' . $deptCode . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        }

        $dup = $db->fetchOne(
            'SELECT id FROM hacos_positions WHERE position_code = :pc AND id != :id LIMIT 1',
            ['pc' => $posCode, 'id' => $targetId]
        );
        if ($dup) {
            Response::error("Position code '{$posCode}' already exists.", 409);
        }

        if ($existing) {
            $db->execute(
                'UPDATE hacos_positions
                 SET country_code = :cc, position_code = :pc, department_code = :dc, title = :ti, level_rank = :lr,
                     reports_to_position_id = :rtp, employment_type = :et, description = :dsc, is_head_position = :ihp, status = :st
                 WHERE id = :id',
                [
                    'cc' => $countryCode,
                    'pc' => $posCode,
                    'dc' => $deptCode,
                    'ti' => $title,
                    'lr' => $levelRank,
                    'rtp' => $reportsToId,
                    'et' => $empType,
                    'dsc' => $description,
                    'ihp' => $isHead,
                    'st' => $status,
                    'id' => $targetId,
                ]
            );
            $act = 'HACOS_POSITION_UPDATED';
        } else {
            $db->execute(
                'INSERT INTO hacos_positions
                 (id, tenant_id, country_code, position_code, department_code, title, level_rank, reports_to_position_id, employment_type, description, is_head_position, status, created_by_user_id)
                 VALUES (:id, "hambak_ng", :cc, :pc, :dc, :ti, :lr, :rtp, :et, :dsc, :ihp, :st, :cby)',
                [
                    'id' => $targetId,
                    'cc' => $countryCode,
                    'pc' => $posCode,
                    'dc' => $deptCode,
                    'ti' => $title,
                    'lr' => $levelRank,
                    'rtp' => $reportsToId,
                    'et' => $empType,
                    'dsc' => $description,
                    'ihp' => $isHead,
                    'st' => $status,
                    'cby' => $ctx['user_id'],
                ]
            );
            $act = 'HACOS_POSITION_CREATED';
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $act,
            'position',
            $targetId,
            ['position_code' => $posCode, 'department_code' => $deptCode, 'title' => $title, 'status' => $status],
            'success',
            $request,
            (string)$dept['id']
        );

        return $db->fetchOne('SELECT * FROM hacos_positions WHERE id = :id LIMIT 1', ['id' => $targetId]) ?: [];
    }

    public static function listHumanEmployees(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.organization.view', $db, $request);

        $q = strtolower(trim((string)($filters['q'] ?? '')));
        $dept = strtoupper(trim((string)($filters['department'] ?? '')));
        $status = strtolower(trim((string)($filters['status'] ?? '')));
        $page = max(1, (int)($filters['page'] ?? 1));
        $limit = max(1, min(100, (int)($filters['limit'] ?? 25)));
        $offset = ($page - 1) * $limit;

        if ($dept !== '') {
            HacosPermissionService::assertDepartmentScope($ctx, $dept, $db, $request);
        }

        $where = ['1=1'];
        $params = [];

        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return ['employees' => [], 'total' => 0, 'page' => $page, 'limit' => $limit, 'transfers' => []];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'hdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = 'e.department_code IN (' . implode(', ', $ph) . ')';
        }
        if ($dept !== '') {
            $where[] = 'e.department_code = :dept';
            $params['dept'] = $dept;
        }
        if ($status !== '') {
            $where[] = 'e.employment_status = :st';
            $params['st'] = $status;
        }
        if ($q !== '') {
            $where[] = '(LOWER(e.full_name) LIKE :q1 OR LOWER(e.work_email) LIKE :q2 OR LOWER(e.employee_code) LIKE :q3 OR LOWER(e.job_title) LIKE :q4)';
            $like = '%' . $q . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
            $params['q4'] = $like;
        }

        $whereSql = implode(' AND ', $where);
        $countRow = $db->fetchOne("SELECT COUNT(*) AS cnt FROM hacos_human_employees e WHERE {$whereSql}", $params);
        $total = (int)($countRow['cnt'] ?? 0);

        $rows = $db->fetchAll(
            "SELECT e.*, d.name AS department_name, p.title AS position_title, p.position_code,
                    u.role AS platform_role, u.status AS user_account_status,
                    m.full_name AS manager_name, m.employee_code AS manager_code
             FROM hacos_human_employees e
             LEFT JOIN hacos_departments d ON d.dept_code = e.department_code
             LEFT JOIN hacos_positions p ON p.id = e.position_id
             LEFT JOIN users u ON u.id = e.user_id
             LEFT JOIN hacos_human_employees m ON m.id = e.manager_employee_id
             WHERE {$whereSql}
             ORDER BY e.department_code ASC, e.full_name ASC
             LIMIT {$limit} OFFSET {$offset}",
            $params
        );

        $transfers = $db->fetchAll(
            'SELECT t.*, au.full_name AS authorized_by_name
             FROM hacos_employee_transfers t
             LEFT JOIN users au ON au.id = t.authorized_by_user_id
             ORDER BY t.created_at DESC
             LIMIT 40'
        );

        return [
            'employees' => $rows,
            'total' => $total,
            'page' => $page,
            'limit' => $limit,
            'transfers' => $transfers,
        ];
    }

    public static function saveHumanEmployee(Database $db, array $ctx, array $payload, Request $request, ?string $empId = null): array
    {
        HacosFoundationService::ensureInitialized($db);

        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? '')));
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? 'NG'))) ?: 'NG';
        $fullName = mb_substr(trim((string)($payload['full_name'] ?? '')), 0, 150);
        $workEmail = strtolower(trim((string)($payload['work_email'] ?? '')));
        $jobTitle = mb_substr(trim((string)($payload['job_title'] ?? '')), 0, 120);
        $positionId = trim((string)($payload['position_id'] ?? '')) ?: null;
        $managerId = trim((string)($payload['manager_employee_id'] ?? '')) ?: null;
        $userId = trim((string)($payload['user_id'] ?? '')) ?: null;
        $hiredAt = trim((string)($payload['hired_at'] ?? '')) ?: null;
        $notes = mb_substr(trim((string)($payload['notes'] ?? '')), 0, 1000);
        $empCode = strtoupper(preg_replace('/[^A-Z0-9_-]/', '', strtoupper(trim((string)($payload['employee_code'] ?? '')))) ?: '');

        if ($fullName === '' || $workEmail === '' || $jobTitle === '' || $deptCode === '') {
            Response::error('full_name, work_email, job_title, and department_code are required.', 422);
        }
        if (!filter_var($workEmail, FILTER_VALIDATE_EMAIL)) {
            Response::error('Valid work_email is required.', 422);
        }

        HacosPermissionService::requirePermission($ctx, 'hacos.employees.manage', $db, $request, $deptCode, $countryCode);

        $dept = $db->fetchOne('SELECT id FROM hacos_departments WHERE dept_code = :dc LIMIT 1', ['dc' => $deptCode]);
        if (!$dept) {
            Response::notFound("Department '{$deptCode}' does not exist.");
        }

        if ($userId !== null) {
            $u = $db->fetchOne('SELECT id, role, status FROM users WHERE id = :id LIMIT 1', ['id' => $userId]);
            if (!$u || !Auth::isConsoleRole((string)($u['role'] ?? ''))) {
                Response::error('Linked user_id must be an internal console staff account (portal accounts cannot be linked).', 422);
            }
            $dupLink = $db->fetchOne(
                'SELECT id FROM hacos_human_employees WHERE user_id = :uid AND id != :eid LIMIT 1',
                ['uid' => $userId, 'eid' => $empId ?? '']
            );
            if ($dupLink) {
                Response::error('This console user is already linked to another human employee profile.', 409);
            }
        }

        if ($positionId !== null) {
            $pos = $db->fetchOne('SELECT id FROM hacos_positions WHERE id = :pid LIMIT 1', ['pid' => $positionId]);
            if (!$pos) {
                Response::error('Selected position_id does not exist.', 422);
            }
        }

        $existing = null;
        if ($empId !== null && $empId !== '') {
            $existing = $db->fetchOne('SELECT * FROM hacos_human_employees WHERE id = :id LIMIT 1', ['id' => $empId]);
            if (!$existing) {
                Response::notFound('Human employee profile not found.');
            }
            HacosPermissionService::assertDepartmentScope($ctx, (string)$existing['department_code'], $db, $request);
        }

        $targetId = $existing ? (string)$existing['id'] : ('hemp_' . substr(bin2hex(random_bytes(8)), 0, 16));
        if ($managerId !== null) {
            if ($managerId === $targetId) {
                Response::error('An employee cannot be their own manager.', 422);
            }
            $mgr = $db->fetchOne('SELECT id FROM hacos_human_employees WHERE id = :mid LIMIT 1', ['mid' => $managerId]);
            if (!$mgr) {
                Response::error('Selected manager_employee_id does not exist.', 422);
            }
            self::assertNoManagerCycle($db, $targetId, $managerId);
        }

        if ($empCode === '') {
            $empCode = $existing ? (string)$existing['employee_code'] : ('EMP-' . $deptCode . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5)));
        }

        $dupCode = $db->fetchOne(
            'SELECT id FROM hacos_human_employees WHERE employee_code = :ec AND id != :id LIMIT 1',
            ['ec' => $empCode, 'id' => $targetId]
        );
        if ($dupCode) {
            Response::error("Employee code '{$empCode}' is already assigned.", 409);
        }

        if ($hiredAt !== null && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $hiredAt)) {
            Response::error('hired_at must use YYYY-MM-DD format.', 422);
        }

        if ($existing) {
            $db->execute(
                'UPDATE hacos_human_employees
                 SET employee_code = :ec, user_id = :uid, country_code = :cc, department_code = :dc,
                     position_id = :pid, manager_employee_id = :mid, full_name = :fn, work_email = :em,
                     job_title = :jt, hired_at = :ha, notes = :nt
                 WHERE id = :id',
                [
                    'ec' => $empCode,
                    'uid' => $userId,
                    'cc' => $countryCode,
                    'dc' => $deptCode,
                    'pid' => $positionId,
                    'mid' => $managerId,
                    'fn' => $fullName,
                    'em' => $workEmail,
                    'jt' => $jobTitle,
                    'ha' => $hiredAt,
                    'nt' => $notes,
                    'id' => $targetId,
                ]
            );
            $act = 'HACOS_HUMAN_EMPLOYEE_UPDATED';
        } else {
            $db->execute(
                'INSERT INTO hacos_human_employees
                 (id, employee_code, user_id, tenant_id, country_code, department_code, position_id, manager_employee_id, full_name, work_email, job_title, employment_status, hired_at, notes, created_by_user_id)
                 VALUES (:id, :ec, :uid, "hambak_ng", :cc, :dc, :pid, :mid, :fn, :em, :jt, "active", :ha, :nt, :cby)',
                [
                    'id' => $targetId,
                    'ec' => $empCode,
                    'uid' => $userId,
                    'cc' => $countryCode,
                    'dc' => $deptCode,
                    'pid' => $positionId,
                    'mid' => $managerId,
                    'fn' => $fullName,
                    'em' => $workEmail,
                    'jt' => $jobTitle,
                    'ha' => $hiredAt ?: gmdate('Y-m-d'),
                    'nt' => $notes,
                    'cby' => $ctx['user_id'],
                ]
            );
            $act = 'HACOS_HUMAN_EMPLOYEE_CREATED';
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $act,
            'human_employee',
            $targetId,
            ['employee_code' => $empCode, 'department_code' => $deptCode, 'user_id' => $userId],
            'success',
            $request,
            (string)$dept['id']
        );

        return $db->fetchOne('SELECT * FROM hacos_human_employees WHERE id = :id LIMIT 1', ['id' => $targetId]) ?: [];
    }

    public static function updateHumanEmployeeStatus(Database $db, array $ctx, string $empId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        $nextStatus = strtolower(trim((string)($payload['employment_status'] ?? '')));
        $reason = mb_substr(trim((string)($payload['reason'] ?? 'Employment lifecycle update')), 0, 255);

        if (!in_array($nextStatus, ['active', 'suspended', 'on_leave', 'archived'], true)) {
            Response::error('employment_status must be active, suspended, on_leave, or archived.', 422);
        }

        $existing = $db->fetchOne('SELECT * FROM hacos_human_employees WHERE id = :id LIMIT 1', ['id' => $empId]);
        if (!$existing) {
            Response::notFound('Human employee profile not found.');
        }

        HacosPermissionService::requirePermission($ctx, 'hacos.employees.manage', $db, $request, (string)$existing['department_code']);

        $suspendedAt = $nextStatus === 'suspended' ? gmdate('Y-m-d H:i:s') : ($nextStatus === 'active' ? null : $existing['suspended_at']);
        $archivedAt = $nextStatus === 'archived' ? gmdate('Y-m-d H:i:s') : ($nextStatus === 'active' ? null : $existing['archived_at']);

        $db->execute(
            'UPDATE hacos_human_employees SET employment_status = :st, suspended_at = :sa, archived_at = :aa WHERE id = :id',
            ['st' => $nextStatus, 'sa' => $suspendedAt, 'aa' => $archivedAt, 'id' => $empId]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_HUMAN_EMPLOYEE_STATUS_CHANGED',
            'human_employee',
            $empId,
            ['from_status' => $existing['employment_status'], 'to_status' => $nextStatus, 'reason' => $reason],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_human_employees WHERE id = :id LIMIT 1', ['id' => $empId]) ?: [];
    }

    public static function transferEmployee(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);

        $employeeType = strtolower(trim((string)($payload['employee_type'] ?? 'human')));
        $employeeId = trim((string)($payload['employee_id'] ?? ''));
        $toDeptCode = strtoupper(trim((string)($payload['to_department_code'] ?? '')));
        $toPositionId = trim((string)($payload['to_position_id'] ?? '')) ?: null;
        $toManagerId = trim((string)($payload['to_manager_id'] ?? '')) ?: null;
        $reason = mb_substr(trim((string)($payload['reason'] ?? '')), 0, 500);

        if (!in_array($employeeType, ['human', 'ai_employee'], true) || $employeeId === '' || $toDeptCode === '' || $reason === '') {
            Response::error('employee_type, employee_id, to_department_code, and reason are required.', 422);
        }

        $targetDept = $db->fetchOne('SELECT id, dept_code FROM hacos_departments WHERE dept_code = :dc LIMIT 1', ['dc' => $toDeptCode]);
        if (!$targetDept) {
            Response::notFound("Target department '{$toDeptCode}' does not exist.");
        }

        if ($toPositionId !== null) {
            $pos = $db->fetchOne('SELECT id FROM hacos_positions WHERE id = :pid LIMIT 1', ['pid' => $toPositionId]);
            if (!$pos) {
                Response::error('Target position_id does not exist.', 422);
            }
        }

        $reqPerm = $employeeType === 'ai_employee' ? 'hacos.ai_employees.manage' : 'hacos.employees.manage';
        HacosPermissionService::requirePermission($ctx, $reqPerm, $db, $request, $toDeptCode);

        $reqId = AdminAuditService::resolveRequestReference($request);

        return $db->withTransaction(function (Database $tx) use ($ctx, $request, $employeeType, $employeeId, $toDeptCode, $toPositionId, $toManagerId, $reason, $reqId, $targetDept) {
            if ($employeeType === 'human') {
                $emp = $tx->fetchOne('SELECT * FROM hacos_human_employees WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $employeeId]);
                if (!$emp) {
                    Response::notFound('Human employee not found.');
                }
                HacosPermissionService::assertDepartmentScope($ctx, (string)$emp['department_code'], $tx, $request);
                if ($toManagerId !== null) {
                    if ($toManagerId === $employeeId) {
                        Response::error('Employee cannot manage themselves.', 422);
                    }
                    self::assertNoManagerCycle($tx, $employeeId, $toManagerId);
                }

                $before = [
                    'department_code' => $emp['department_code'],
                    'position_id' => $emp['position_id'],
                    'manager_employee_id' => $emp['manager_employee_id'],
                ];
                $after = [
                    'department_code' => $toDeptCode,
                    'position_id' => $toPositionId ?? $emp['position_id'],
                    'manager_employee_id' => $toManagerId ?? $emp['manager_employee_id'],
                ];

                $tx->execute(
                    'UPDATE hacos_human_employees
                     SET department_code = :dc, position_id = :pid, manager_employee_id = :mid
                     WHERE id = :id',
                    [
                        'dc' => $after['department_code'],
                        'pid' => $after['position_id'],
                        'mid' => $after['manager_employee_id'],
                        'id' => $employeeId,
                    ]
                );

                // Sync active department scope binding cleanly if linked to a console user
                if (!empty($emp['user_id']) && $emp['department_code'] !== $toDeptCode) {
                    $tx->execute(
                        'UPDATE hacos_user_department_scopes SET status = "revoked" WHERE user_id = :uid AND department_code = :old_dc AND status = "active"',
                        ['uid' => $emp['user_id'], 'old_dc' => $emp['department_code']]
                    );
                }

                $trId = Security::generateUuid();
                $tx->execute(
                    'INSERT INTO hacos_employee_transfers
                     (id, employee_type, employee_id, user_id, from_department_code, to_department_code, from_position_id, to_position_id, from_manager_id, to_manager_id, reason, authorized_by_user_id, before_snapshot_json, after_snapshot_json, request_id)
                     VALUES (:id, "human", :eid, :uid, :fdc, :tdc, :fpid, :tpid, :fmid, :tmid, :rsn, :aby, :bjson, :ajson, :req)',
                    [
                        'id' => $trId,
                        'eid' => $employeeId,
                        'uid' => $emp['user_id'],
                        'fdc' => $emp['department_code'],
                        'tdc' => $toDeptCode,
                        'fpid' => $emp['position_id'],
                        'tpid' => $after['position_id'],
                        'fmid' => $emp['manager_employee_id'],
                        'tmid' => $after['manager_employee_id'],
                        'rsn' => $reason,
                        'aby' => $ctx['user_id'],
                        'bjson' => json_encode($before),
                        'ajson' => json_encode($after),
                        'req' => $reqId,
                    ]
                );
            } else {
                $ai = $tx->fetchOne('SELECT * FROM hacos_ai_employees WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $employeeId]);
                if (!$ai) {
                    Response::notFound('AI employee not found.');
                }
                HacosPermissionService::assertDepartmentScope($ctx, (string)$ai['department_code'], $tx, $request);

                $before = [
                    'department_code' => $ai['department_code'],
                    'position_id' => $ai['position_id'],
                    'supervisor_user_id' => $ai['supervisor_user_id'],
                ];
                $after = [
                    'department_code' => $toDeptCode,
                    'position_id' => $toPositionId ?? $ai['position_id'],
                    'supervisor_user_id' => $toManagerId ?? $ai['supervisor_user_id'],
                ];

                $tx->execute(
                    'UPDATE hacos_ai_employees SET department_code = :dc, position_id = :pid WHERE id = :id',
                    ['dc' => $after['department_code'], 'pid' => $after['position_id'], 'id' => $employeeId]
                );
                if (!empty($ai['identity_registry_id'])) {
                    $tx->execute(
                        'UPDATE hacos_ai_identity_registry SET department_code = :dc WHERE id = :rid',
                        ['dc' => $toDeptCode, 'rid' => $ai['identity_registry_id']]
                    );
                }

                $trId = Security::generateUuid();
                $tx->execute(
                    'INSERT INTO hacos_employee_transfers
                     (id, employee_type, employee_id, user_id, from_department_code, to_department_code, from_position_id, to_position_id, from_manager_id, to_manager_id, reason, authorized_by_user_id, before_snapshot_json, after_snapshot_json, request_id)
                     VALUES (:id, "ai_employee", :eid, NULL, :fdc, :tdc, :fpid, :tpid, :fmid, :tmid, :rsn, :aby, :bjson, :ajson, :req)',
                    [
                        'id' => $trId,
                        'eid' => $employeeId,
                        'fdc' => $ai['department_code'],
                        'tdc' => $toDeptCode,
                        'fpid' => $ai['position_id'],
                        'tpid' => $after['position_id'],
                        'fmid' => $ai['supervisor_user_id'],
                        'tmid' => $after['supervisor_user_id'],
                        'rsn' => $reason,
                        'aby' => $ctx['user_id'],
                        'bjson' => json_encode($before),
                        'ajson' => json_encode($after),
                        'req' => $reqId,
                    ]
                );
            }

            HacosFoundationService::appendAuditEvent(
                $tx,
                $ctx['user'],
                'HACOS_EMPLOYEE_TRANSFERRED',
                $employeeType,
                $employeeId,
                ['before' => $before, 'after' => $after, 'reason' => $reason, 'transfer_id' => $trId],
                'success',
                $request,
                (string)$targetDept['id']
            );

            return $tx->fetchOne('SELECT * FROM hacos_employee_transfers WHERE id = :id LIMIT 1', ['id' => $trId]) ?: [];
        });
    }

    public static function getOrgChart(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.organization.view', $db, $request);

        $isScoped = !empty($ctx['is_department_scoped']);
        $allowedDepts = array_map('strtoupper', $ctx['scoped_departments'] ?? []);

        $ceos = [];
        $chiefsOfStaff = [];
        if (!$isScoped) {
            $ceos = $db->fetchAll(
                'SELECT a.id, a.user_id, a.title, a.country_code, a.is_primary, u.full_name, u.email
                 FROM hacos_ceo_appointments a
                 INNER JOIN users u ON u.id = a.user_id
                 WHERE a.status = "active" AND u.status = "active"
                 ORDER BY a.is_primary DESC, u.full_name ASC'
            );
            $chiefsOfStaff = $db->fetchAll(
                'SELECT ra.user_id, u.full_name, u.email, ra.country_code
                 FROM hacos_user_role_assignments ra
                 INNER JOIN users u ON u.id = ra.user_id
                 WHERE ra.role_slug = "chief_of_staff" AND ra.status = "active" AND u.status = "active"'
            );
        }

        $deptSql = 'SELECT d.id, d.dept_code, d.name, d.reporting_line, d.parent_dept_id, d.head_user_id,
                           d.is_independent_oversight, d.status, u.full_name AS head_name, u.email AS head_email
                    FROM hacos_departments d
                    LEFT JOIN users u ON u.id = d.head_user_id
                    WHERE 1=1';
        $params = [];
        if ($isScoped) {
            if (empty($allowedDepts)) {
                return ['ceos' => [], 'chiefs_of_staff' => [], 'departments' => []];
            }
            $ph = [];
            foreach ($allowedDepts as $i => $dc) {
                $k = 'odc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $deptSql .= ' AND d.dept_code IN (' . implode(', ', $ph) . ')';
        }
        $deptSql .= ' ORDER BY d.display_order ASC, d.dept_code ASC';
        $depts = $db->fetchAll($deptSql, $params);

        $humans = $db->fetchAll(
            'SELECT id, employee_code, full_name, job_title, department_code, position_id, manager_employee_id, employment_status
             FROM hacos_human_employees
             WHERE employment_status != "archived"
             ORDER BY full_name ASC'
        );
        $ais = [];
        try {
            $ais = $db->fetchAll(
                'SELECT id, employee_code, display_name, job_title, department_code, position_id, status,
                        reports_to_ai_employee_id, reports_to_label, is_department_head,
                        assigned_dashboard_label, assigned_modules_json, knowledge_domains_json,
                        operational_readiness, login_blocked
                 FROM hacos_ai_employees
                 WHERE status != "archived"
                 ORDER BY is_department_head DESC, display_name ASC'
            );
        } catch (Throwable) {
            // Backward-compatible fallback if additive workforce columns haven't been synced yet
            $ais = $db->fetchAll(
                'SELECT id, employee_code, display_name, job_title, department_code, position_id, status
                 FROM hacos_ai_employees
                 WHERE status != "archived"
                 ORDER BY display_name ASC'
            );
        }

        $toolMap = [];
        try {
            $tRows = $db->fetchAll('SELECT ai_employee_id, tool_key FROM hacos_ai_employee_tools WHERE status = "active"');
            foreach ($tRows as $tr) {
                $toolMap[(string)$tr['ai_employee_id']][] = (string)$tr['tool_key'];
            }
        } catch (Throwable) {
        }

        $aiChiefsOfStaff = [];
        $activeAiCount = 0;
        $headsCount = 0;
        $mrCrisMatches = 0;
        $humansByDept = [];
        foreach ($humans as $h) {
            $humansByDept[strtoupper((string)$h['department_code'])][] = $h;
        }
        $aisByDept = [];
        foreach ($ais as $a) {
            $a['is_department_head'] = !empty($a['is_department_head']);
            $a['assigned_modules'] = json_decode((string)($a['assigned_modules_json'] ?? '[]'), true) ?: [];
            $a['knowledge_domains'] = json_decode((string)($a['knowledge_domains_json'] ?? '[]'), true) ?: [];
            $a['assigned_tools'] = $toolMap[(string)$a['id']] ?? [];
            $a['login_blocked'] = true;
            unset($a['assigned_modules_json'], $a['knowledge_domains_json']);

            if (($a['status'] ?? '') === 'active') $activeAiCount++;
            if ($a['is_department_head']) $headsCount++;
            $ec = strtoupper((string)($a['employee_code'] ?? ''));
            if ($ec === 'AIDEV' || (string)$a['id'] === 'aie_e00a6ce5f3687c') $mrCrisMatches++;
            if ($ec === 'AIE-EXEC-COS') $aiChiefsOfStaff[] = $a;

            $aisByDept[strtoupper((string)$a['department_code'])][] = $a;
        }

        foreach ($depts as &$d) {
            $dc = strtoupper((string)$d['dept_code']);
            $d['is_independent_oversight'] = (bool)($d['is_independent_oversight'] ?? false);
            $d['human_employees'] = $humansByDept[$dc] ?? [];
            $d['ai_employees'] = $aisByDept[$dc] ?? [];
            $aiHead = null;
            foreach ($d['ai_employees'] as $ae) {
                if (!empty($ae['is_department_head'])) {
                    $aiHead = $ae;
                    break;
                }
            }
            $d['ai_head'] = $aiHead;
        }
        unset($d);

        $liveTextAvailable = false;
        try {
            $healthyText = $db->fetchOne(
                'SELECT m.id FROM hacos_ai_models m
                 INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
                 WHERE m.category = "text" AND m.status = "active" AND p.status = "active"
                   AND p.vendor_type != "mock" AND p.health_status = "healthy"
                 LIMIT 1'
            );
            $liveTextAvailable = (bool)$healthyText;
        } catch (Throwable) {
        }

        $posCount = 0;
        try {
            $posCount = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_positions WHERE status = "active"')['cnt'] ?? 0);
        } catch (Throwable) {
        }

        return [
            'ceos' => $ceos,
            'chiefs_of_staff' => $chiefsOfStaff,
            'ai_chiefs_of_staff' => $aiChiefsOfStaff,
            'workforce_summary' => [
                'departments_count' => count($depts),
                'positions_count' => $posCount,
                'human_employees_count' => count($humans),
                'ai_employees_count' => count($ais),
                'active_ai_employees_count' => $activeAiCount,
                'department_heads_count' => $headsCount,
                'mr_cris_retained' => $mrCrisMatches === 1,
                'live_text_model_available' => $liveTextAvailable,
                'live_text_model_note' => $liveTextAvailable
                    ? 'Healthy live text model provider is connected.'
                    : 'No funded healthy live AI text model provider is currently available; employees execute deterministic tools & department knowledge retrieval honestly.',
            ],
            'departments' => $depts,
        ];
    }

    private static function getDepartmentByCode(Database $db, string $code): array
    {
        $row = $db->fetchOne(
            'SELECT d.*, u.full_name AS head_name, u.email AS head_email
             FROM hacos_departments d
             LEFT JOIN users u ON u.id = d.head_user_id
             WHERE d.dept_code = :c LIMIT 1',
            ['c' => strtoupper(trim($code))]
        );
        if (!$row) {
            return [];
        }
        $row['kpi_summary'] = json_decode((string)($row['kpi_summary_json'] ?? '[]'), true) ?: [];
        $row['is_independent_oversight'] = (bool)($row['is_independent_oversight'] ?? false);
        unset($row['kpi_summary_json']);
        return $row;
    }

    private static function assertNoDepartmentCycle(Database $db, string $deptId, string $candidateParentId): void
    {
        $visited = [$deptId => true];
        $curr = $candidateParentId;
        for ($i = 0; $i < 25 && $curr !== ''; $i++) {
            if (isset($visited[$curr])) {
                Response::error('Department hierarchy cycle detected.', 422, null, 'HIERARCHY_CYCLE_BLOCKED');
            }
            $visited[$curr] = true;
            $row = $db->fetchOne('SELECT parent_dept_id FROM hacos_departments WHERE id = :id LIMIT 1', ['id' => $curr]);
            $curr = (string)($row['parent_dept_id'] ?? '');
        }
    }

    private static function assertNoPositionCycle(Database $db, string $posId, string $candidateParentId): void
    {
        $visited = [$posId => true];
        $curr = $candidateParentId;
        for ($i = 0; $i < 30 && $curr !== ''; $i++) {
            if (isset($visited[$curr])) {
                Response::error('Position reporting hierarchy cycle detected and blocked.', 422, null, 'HIERARCHY_CYCLE_BLOCKED');
            }
            $visited[$curr] = true;
            $row = $db->fetchOne('SELECT reports_to_position_id FROM hacos_positions WHERE id = :id LIMIT 1', ['id' => $curr]);
            $curr = (string)($row['reports_to_position_id'] ?? '');
        }
    }

    private static function assertNoManagerCycle(Database $db, string $empId, string $candidateManagerId): void
    {
        $visited = [$empId => true];
        $curr = $candidateManagerId;
        for ($i = 0; $i < 30 && $curr !== ''; $i++) {
            if (isset($visited[$curr])) {
                Response::error('Reporting manager cycle detected and blocked.', 422, null, 'HIERARCHY_CYCLE_BLOCKED');
            }
            $visited[$curr] = true;
            $row = $db->fetchOne('SELECT manager_employee_id FROM hacos_human_employees WHERE id = :id LIMIT 1', ['id' => $curr]);
            $curr = (string)($row['manager_employee_id'] ?? '');
        }
    }
}
