<?php
/**
 * @file HacosWorkforceProvisioningService.php
 * Idempotent MySQL Provisioner & Specialist Router for the complete 13-department,
 * 75-AI-employee HAMBAK TECH workforce (driven by single-source `workforce_blueprint.json`).
 *
 * Security & Governance Guarantees:
 * - Preserves ALL existing human staff, accounts, wallets, orders, KYC, and audit history.
 * - Retains MR CRIS (aie_e00a6ce5f3687c / AIDEV / DEV) — NEVER duplicates.
 * - Enforces login_blocked = 1 permanently on every AI employee.
 * - Strict least-privilege tool allowlists (never hard-blocked tools, never blanket all-tools).
 * - Preserves Compliance (COMP) independent direct escalation to CEO: Bakar Hambak.
 * - Honest live LLM text-model availability check (never fabricates AI operational status).
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Security;
use Throwable;

class HacosWorkforceProvisioningService
{
    private const BLUEPRINT_FILE = __DIR__ . '/workforce_blueprint.json';

    /** @return array<string, mixed> */
    public static function loadBlueprint(): array
    {
        if (!is_file(self::BLUEPRINT_FILE)) {
            throw new \RuntimeException('Missing workforce_blueprint.json.');
        }
        $raw = (string)file_get_contents(self::BLUEPRINT_FILE);
        $decoded = json_decode($raw, true);
        if (!is_array($decoded) || empty($decoded['departments']) || empty($decoded['roles'])) {
            throw new \RuntimeException('Invalid workforce_blueprint.json payload.');
        }
        return $decoded;
    }

    /** @return array{available: bool, note: string, model_id: ?string} */
    public static function checkLiveTextModelAvailability(Database $db): array
    {
        try {
            $row = $db->fetchOne(
                'SELECT m.id, m.display_name, m.provider_model_id, p.provider_code
                 FROM hacos_ai_models m
                 INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
                 LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
                 WHERE m.category = "text" AND m.status = "active" AND p.status = "active"
                   AND LOWER(p.vendor_type) NOT IN ("mock", "mock_sandbox", "sandbox")
                   AND UPPER(p.provider_code) NOT LIKE "STAGING_SANDBOX_%"
                   AND p.health_status = "healthy"
                   AND COALESCE(c.circuit_state, "closed") <> "open"
                 LIMIT 1'
            );
            if ($row) {
                return [
                    'available' => true,
                    'note' => sprintf('Live text model available via %s (%s).', $row['provider_code'] ?? 'provider', $row['display_name'] ?? $row['provider_model_id']),
                    'model_id' => (string)$row['id'],
                ];
            }
        } catch (Throwable) {
        }
        return [
            'available' => false,
            'note' => 'No funded healthy live AI text model provider is currently available; employees execute authorized read-only tools and department knowledge retrieval honestly without simulated LLM reasoning.',
            'model_id' => null,
        ];
    }

    /** @return array<string, mixed> */
    public static function getStatus(Database $db): array
    {
        $bp = self::loadBlueprint();
        $llm = self::checkLiveTextModelAvailability($db);
        $aiRows = [];
        try {
            $aiRows = $db->fetchAll('SELECT id, employee_code, display_name, department_code, is_department_head, status FROM hacos_ai_employees WHERE status != "archived"');
        } catch (Throwable) {
            $aiRows = $db->fetchAll('SELECT id, employee_code, display_name, department_code, status FROM hacos_ai_employees WHERE status != "archived"');
        }

        $mrCrisId = (string)($bp['mr_cris_id'] ?? 'aie_e00a6ce5f3687c');
        $mrCrisCode = strtoupper((string)($bp['mr_cris_code'] ?? 'AIDEV'));
        $mrCrisMatches = 0;
        $headsCount = 0;
        $activeCount = 0;
        $byDept = [];
        foreach ($aiRows as $a) {
            $dc = strtoupper((string)($a['department_code'] ?? ''));
            $byDept[$dc][] = $a;
            if (!empty($a['is_department_head'])) $headsCount++;
            if (($a['status'] ?? '') === 'active') $activeCount++;
            if ((string)$a['id'] === $mrCrisId || strtoupper((string)($a['employee_code'] ?? '')) === $mrCrisCode) {
                $mrCrisMatches++;
            }
        }

        $coverage = [];
        foreach ($bp['departments'] as $d) {
            $dc = strtoupper((string)$d['dept_code']);
            $list = $byDept[$dc] ?? [];
            $hasHead = false;
            foreach ($list as $item) {
                if (!empty($item['is_department_head'])) {
                    $hasHead = true;
                    break;
                }
            }
            $coverage[] = [
                'dept_code' => $dc,
                'name' => (string)$d['name'],
                'ai_count' => count($list),
                'has_ai_head' => $hasHead,
                'is_independent_oversight' => !empty($d['is_independent_oversight']),
                'readiness' => empty($list) ? 'not_provisioned' : ($llm['available'] ? 'operational' : 'tool_and_knowledge_ready_model_blocked'),
            ];
        }

        $posCount = 0;
        try {
            $posCount = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_positions WHERE status = "active"')['cnt'] ?? 0);
        } catch (Throwable) {
        }

        return [
            'departments_count' => count($coverage),
            'positions_count' => $posCount,
            'ai_employees_count' => count($aiRows),
            'active_ai_employees_count' => $activeCount,
            'department_heads_count' => $headsCount,
            'mr_cris_retained' => $mrCrisMatches === 1,
            'mr_cris_duplicate_count' => max(0, $mrCrisMatches - 1),
            'live_text_model_available' => $llm['available'],
            'live_text_model_note' => $llm['note'],
            'department_coverage' => $coverage,
        ];
    }

    /**
     * Idempotently ensure the 9 additive workforce hierarchy columns exist on hacos_ai_employees
     * (mirrors SchemaSync.php so provisioning self-heals even when cached SchemaSync hasn't re-run).
     */
    private static function ensureWorkforceColumns(Database $db): void
    {
        $cols = [
            'daily_request_limit' => 'ADD COLUMN `daily_request_limit` INT NULL AFTER `budget_monthly_usd`',
            'monthly_request_limit' => 'ADD COLUMN `monthly_request_limit` INT NULL AFTER `daily_request_limit`',
            'reports_to_ai_employee_id' => 'ADD COLUMN `reports_to_ai_employee_id` VARCHAR(36) NULL AFTER `supervisor_user_id`',
            'reports_to_label' => 'ADD COLUMN `reports_to_label` VARCHAR(160) NULL AFTER `reports_to_ai_employee_id`',
            'is_department_head' => 'ADD COLUMN `is_department_head` TINYINT(1) NOT NULL DEFAULT 0 AFTER `reports_to_label`',
            'assigned_dashboard_label' => 'ADD COLUMN `assigned_dashboard_label` VARCHAR(180) NULL AFTER `is_department_head`',
            'assigned_modules_json' => 'ADD COLUMN `assigned_modules_json` JSON NULL AFTER `assigned_dashboard_label`',
            'knowledge_domains_json' => 'ADD COLUMN `knowledge_domains_json` JSON NULL AFTER `assigned_modules_json`',
            'approval_boundaries_json' => 'ADD COLUMN `approval_boundaries_json` JSON NULL AFTER `knowledge_domains_json`',
            'measurable_kpis_json' => 'ADD COLUMN `measurable_kpis_json` JSON NULL AFTER `approval_boundaries_json`',
            'operational_readiness' => "ADD COLUMN `operational_readiness` VARCHAR(48) NOT NULL DEFAULT 'profile_configured' AFTER `measurable_kpis_json`",
        ];
        foreach ($cols as $col => $clause) {
            $exists = $db->fetchOne(
                "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = ? LIMIT 1",
                [$col]
            );
            if (!$exists) {
                $db->execute("ALTER TABLE `hacos_ai_employees` {$clause}");
            }
        }
    }

    /**
     * Idempotently provision all 13 departments, safe tools, positions, 75 AI employees
     * (preserving MR CRIS), reporting lines, permissions, and least-privilege tool allowlists.
     *
     * @return array<string, mixed>
     */
    public static function provisionAll(Database $db, ?string $actorUserId = null, ?Request $request = null, ?array $actorUser = null): array
    {
        self::ensureWorkforceColumns($db);
        $bp = self::loadBlueprint();
        $llm = self::checkLiveTextModelAvailability($db);
        $readiness = $llm['available'] ? 'operational' : 'tool_and_knowledge_ready_model_blocked';
        $mrCrisId = (string)($bp['mr_cris_id'] ?? 'aie_e00a6ce5f3687c');
        $mrCrisCode = strtoupper((string)($bp['mr_cris_code'] ?? 'AIDEV'));

        $positionsCreated = 0;
        $positionsReused = 0;
        $aiCreated = 0;
        $aiReused = 0;
        $toolsAssigned = 0;
        $mrCrisRetained = false;

        // 1. Ensure all 13 departments exist without clobbering human department heads
        foreach ($bp['departments'] as $d) {
            $db->execute(
                'INSERT IGNORE INTO hacos_departments
                 (id, tenant_id, country_code, dept_code, name, mission, reporting_line, is_independent_oversight, display_order, status)
                 VALUES (:id, "hambak_ng", "NG", :dc, :nm, :ms, :rl, :io, :ord, "active")',
                [
                    'id' => (string)$d['id'],
                    'dc' => strtoupper((string)$d['dept_code']),
                    'nm' => (string)$d['name'],
                    'ms' => (string)$d['mission'],
                    'rl' => (string)$d['reporting_line'],
                    'io' => !empty($d['is_independent_oversight']) ? 1 : 0,
                    'ord' => (int)($d['display_order'] ?? 99),
                ]
            );
        }

        // 2. Ensure safe tools and locked hard-blocked tools exist
        $toolRowsByKey = [];
        foreach ($bp['tools'] as $t) {
            $tk = strtolower((string)$t['tool_key']);
            $isBlocked = !empty($t['is_hard_blocked']) || HacosApprovalService::isHardBlockedAiAction($tk);
            $db->execute(
                'INSERT IGNORE INTO hacos_ai_tools
                 (id, tool_key, display_name, category, description, required_permission_key, permitted_departments_json,
                  risk_classification, requires_human_approval, approval_tier, rate_limit_per_hour, timeout_sec,
                  is_hard_blocked, availability_status, status, created_by_user_id)
                 VALUES (:id, :tk, :dn, :cat, :dsc, :rp, :pd, :rc, :rha, :at, :rl, :to, :hb, :av, :st, :cby)',
                [
                    'id' => (string)$t['id'],
                    'tk' => $tk,
                    'dn' => (string)$t['display_name'],
                    'cat' => (string)$t['category'],
                    'dsc' => (string)$t['description'],
                    'rp' => (string)$t['required_permission_key'],
                    'pd' => json_encode($isBlocked ? [] : ($t['permitted_departments'] ?? [])),
                    'rc' => (string)$t['risk_classification'],
                    'rha' => !empty($t['requires_human_approval']) ? 1 : 0,
                    'at' => (int)($t['approval_tier'] ?? 1),
                    'rl' => (int)($t['rate_limit_per_hour'] ?? 60),
                    'to' => (int)($t['timeout_sec'] ?? 15),
                    'hb' => $isBlocked ? 1 : 0,
                    'av' => $isBlocked ? 'disabled' : 'available',
                    'st' => $isBlocked ? 'disabled' : 'active',
                    'cby' => $actorUserId,
                ]
            );
            $existingTool = $db->fetchOne('SELECT * FROM hacos_ai_tools WHERE tool_key = :tk LIMIT 1', ['tk' => $tk]);
            if ($existingTool) {
                if (!$isBlocked && empty($existingTool['is_hard_blocked'])) {
                    $db->execute(
                        'UPDATE hacos_ai_tools SET permitted_departments_json = :pd WHERE id = :id AND is_hard_blocked = 0',
                        ['pd' => json_encode($t['permitted_departments'] ?? []), 'id' => $existingTool['id']]
                    );
                    $existingTool['permitted_departments_json'] = json_encode($t['permitted_departments'] ?? []);
                }
                $toolRowsByKey[$tk] = $existingTool;
            }
        }

        // 3. Ensure CEO apex position
        $ceoPos = $db->fetchOne('SELECT id FROM hacos_positions WHERE position_code = "POS-EXEC-CEO" LIMIT 1');
        if (!$ceoPos) {
            $ceoPosId = 'pos_ceo';
            $db->execute(
                'INSERT IGNORE INTO hacos_positions
                 (id, tenant_id, country_code, position_code, department_code, title, level_rank, reports_to_position_id, employment_type, description, is_head_position, status, created_by_user_id)
                 VALUES (:id, "hambak_ng", "NG", "POS-EXEC-CEO", "EXEC", "Chief Executive Officer (CEO)", 1, NULL, "human", "Bakar Hambak — ultimate executive authority and final decision-maker.", 1, "active", :cby)',
                ['id' => $ceoPosId, 'cby' => $actorUserId]
            );
            $positionsCreated++;
        } else {
            $ceoPosId = (string)$ceoPos['id'];
            $positionsReused++;
        }

        // 4. First pass: upsert positions
        $posIdByCode = [];
        foreach ($bp['roles'] as $r) {
            $posCode = (string)$r['position_code'];
            $existingPos = $db->fetchOne('SELECT id FROM hacos_positions WHERE position_code = :pc LIMIT 1', ['pc' => $posCode]);
            if (!$existingPos) {
                $posId = 'pos_' . preg_replace('/[^a-z0-9]+/', '_', strtolower($posCode));
                $db->execute(
                    'INSERT IGNORE INTO hacos_positions
                     (id, tenant_id, country_code, position_code, department_code, title, level_rank, reports_to_position_id, employment_type, description, is_head_position, status, created_by_user_id)
                     VALUES (:id, "hambak_ng", "NG", :pc, :dc, :ti, :lr, NULL, "ai_employee", :dsc, :ih, "active", :cby)',
                    [
                        'id' => substr((string)$posId, 0, 36),
                        'pc' => $posCode,
                        'dc' => (string)$r['department_code'],
                        'ti' => mb_substr((string)$r['job_title'], 0, 120),
                        'lr' => (int)($r['level_rank'] ?? 5),
                        'dsc' => implode('; ', (array)($r['responsibilities'] ?? [])),
                        'ih' => !empty($r['is_department_head']) ? 1 : 0,
                        'cby' => $actorUserId,
                    ]
                );
                $row = $db->fetchOne('SELECT id FROM hacos_positions WHERE position_code = :pc LIMIT 1', ['pc' => $posCode]);
                $posIdByCode[(string)$r['employee_code']] = (string)($row['id'] ?? $posId);
                $positionsCreated++;
            } else {
                $posIdByCode[(string)$r['employee_code']] = (string)$existingPos['id'];
                $positionsReused++;
            }
        }

        // 5. Link reports_to_position_id cleanly (no cycles; COMP head -> CEO)
        foreach ($bp['roles'] as $r) {
            $ec = (string)$r['employee_code'];
            $pid = $posIdByCode[$ec] ?? null;
            if (!$pid) continue;
            $parentPos = ($r['reports_to_code'] === 'CEO')
                ? $ceoPosId
                : ($posIdByCode[(string)$r['reports_to_code']] ?? $ceoPosId);
            if ($parentPos !== $pid) {
                $db->execute('UPDATE hacos_positions SET reports_to_position_id = :pp WHERE id = :id', ['pp' => $parentPos, 'id' => $pid]);
            }
        }

        // 6. Upsert AI employees, preserving MR CRIS verbatim (ZERO duplicates)
        $empIdByCode = [];
        foreach ($bp['roles'] as $r) {
            $ec = strtoupper((string)$r['employee_code']);
            $isMrCris = ($ec === $mrCrisCode);
            $existing = $isMrCris
                ? $db->fetchOne('SELECT * FROM hacos_ai_employees WHERE id = :id OR UPPER(employee_code) = :ec OR UPPER(display_name) LIKE "%MR CRIS%" LIMIT 1', ['id' => $mrCrisId, 'ec' => $mrCrisCode])
                : $db->fetchOne('SELECT * FROM hacos_ai_employees WHERE UPPER(employee_code) = :ec LIMIT 1', ['ec' => $ec]);

            $safeCeiling = array_values(array_diff((array)($r['permission_ceiling'] ?? ['hacos.data.read']), HacosAiEmployeeService::FORBIDDEN_AI_PERMISSIONS));
            $pid = $posIdByCode[$ec] ?? null;
            $sysInstructions = sprintf(
                'You are %s (%s) in HAMBAK TECH & SERVICES department %s. Report to: %s. Working Location: %s. Responsibilities: %s. Hard Boundaries: Never login interactively, never self-approve restricted actions, never expose secrets/PII, never mutate wallets or deploy to production.',
                (string)$r['display_name'],
                (string)$r['job_title'],
                (string)$r['department_code'],
                (string)$r['reports_to_label'],
                (string)$r['dashboard_label'],
                implode('; ', (array)($r['responsibilities'] ?? []))
            );

            if (!$existing) {
                $id = !empty($r['preserve_existing_id'])
                    ? (string)$r['preserve_existing_id']
                    : substr('aie_' . preg_replace('/[^a-z0-9]+/', '_', strtolower($ec)), 0, 36);
                $irId = Security::generateUuid();
                $db->execute(
                    'INSERT IGNORE INTO hacos_ai_identity_registry
                     (id, employee_code, display_name, department_code, country_code, permission_ceiling_json, login_blocked, status, created_by_user_id)
                     VALUES (:id, :ec, :dn, :dc, "NG", :ceil, 1, "active", :cby)',
                    [
                        'id' => $irId, 'ec' => $ec, 'dn' => mb_substr((string)$r['display_name'], 0, 120),
                        'dc' => (string)$r['department_code'], 'ceil' => json_encode($safeCeiling), 'cby' => $actorUserId,
                    ]
                );
                $db->execute(
                    'INSERT INTO hacos_ai_employees
                     (id, employee_code, identity_registry_id, display_name, job_title, tenant_id, country_code,
                      department_code, position_id, reports_to_label, is_department_head,
                      assigned_dashboard_label, assigned_modules_json, knowledge_domains_json,
                      approval_boundaries_json, measurable_kpis_json, operational_readiness,
                      primary_model_id, system_instructions, responsibilities_json, data_access_scopes_json,
                      permission_ceiling_json, budget_daily_usd, budget_monthly_usd,
                      daily_request_limit, monthly_request_limit, max_tokens_per_run, max_steps_per_run,
                      max_concurrent_tasks, timeout_sec, retry_limit, approval_required_risk_level,
                      status, login_blocked, created_by_user_id)
                     VALUES
                     (:id, :ec, :irid, :dn, :jt, "hambak_ng", "NG",
                      :dc, :pid, :rtl, :dh,
                      :dash, :mods, :kb,
                      :ab, :kpis, :rd,
                      :pmid, :si, :resp, :das,
                      :pc, :bd, :bm,
                      :drl, :mrl, 6000, 6,
                      2, 45, 1, :arrl,
                      "active", 1, :cby)',
                    [
                        'id' => $id, 'ec' => $ec, 'irid' => $irId,
                        'dn' => mb_substr((string)$r['display_name'], 0, 150),
                        'jt' => mb_substr((string)$r['job_title'], 0, 120),
                        'dc' => (string)$r['department_code'], 'pid' => $pid,
                        'rtl' => mb_substr((string)$r['reports_to_label'], 0, 160),
                        'dh' => !empty($r['is_department_head']) ? 1 : 0,
                        'dash' => mb_substr((string)$r['dashboard_label'], 0, 180),
                        'mods' => json_encode($r['assigned_modules'] ?? []),
                        'kb' => json_encode($r['knowledge_domains'] ?? []),
                        'ab' => json_encode($r['approval_boundaries'] ?? []),
                        'kpis' => json_encode($r['measurable_kpis'] ?? []),
                        'rd' => $readiness,
                        'pmid' => $llm['model_id'],
                        'si' => $sysInstructions,
                        'resp' => json_encode($r['responsibilities'] ?? []),
                        'das' => json_encode($r['data_access_scopes'] ?? ['department_readonly']),
                        'pc' => json_encode($safeCeiling),
                        'bd' => (float)($r['budget_daily_usd'] ?? 1.5),
                        'bm' => (float)($r['budget_monthly_usd'] ?? 30.0),
                        'drl' => !empty($r['is_department_head']) ? 60 : 30,
                        'mrl' => !empty($r['is_department_head']) ? 1200 : 600,
                        'arrl' => (string)($r['approval_required_risk_level'] ?? 'low'),
                        'cby' => $actorUserId,
                    ]
                );
                $empIdByCode[$ec] = $id;
                $aiCreated++;
                if ($isMrCris) $mrCrisRetained = true;
            } else {
                $id = (string)$existing['id'];
                $db->execute(
                    'UPDATE hacos_ai_employees
                     SET position_id = :pid, department_code = :dc, reports_to_label = :rtl,
                         is_department_head = :dh, assigned_dashboard_label = :dash,
                         assigned_modules_json = :mods, knowledge_domains_json = :kb,
                         approval_boundaries_json = :ab, measurable_kpis_json = :kpis,
                         operational_readiness = :rd, login_blocked = 1
                     WHERE id = :id',
                    [
                        'pid' => $pid, 'dc' => (string)$r['department_code'],
                        'rtl' => mb_substr((string)$r['reports_to_label'], 0, 160),
                        'dh' => !empty($r['is_department_head']) ? 1 : 0,
                        'dash' => mb_substr((string)$r['dashboard_label'], 0, 180),
                        'mods' => json_encode($r['assigned_modules'] ?? []),
                        'kb' => json_encode($r['knowledge_domains'] ?? []),
                        'ab' => json_encode($r['approval_boundaries'] ?? []),
                        'kpis' => json_encode($r['measurable_kpis'] ?? []),
                        'rd' => $readiness,
                        'id' => $id,
                    ]
                );
                $empIdByCode[$ec] = $id;
                $aiReused++;
                if ($isMrCris) $mrCrisRetained = true;
            }
        }

        // 7. Link reports_to_ai_employee_id hierarchy
        foreach ($bp['roles'] as $r) {
            $ec = strtoupper((string)$r['employee_code']);
            $id = $empIdByCode[$ec] ?? null;
            if (!$id) continue;
            $parentId = ($r['reports_to_code'] === 'CEO')
                ? null
                : ($empIdByCode[strtoupper((string)$r['reports_to_code'])] ?? null);
            $db->execute('UPDATE hacos_ai_employees SET reports_to_ai_employee_id = :pid WHERE id = :id', ['pid' => $parentId, 'id' => $id]);
        }

        // 8. Least-privilege permissions & tool allowlist assignments
        foreach ($bp['roles'] as $r) {
            $ec = strtoupper((string)$r['employee_code']);
            $id = $empIdByCode[$ec] ?? null;
            if (!$id) continue;

            foreach ((array)($r['permission_ceiling'] ?? ['hacos.data.read']) as $permKey) {
                $pk = (string)$permKey;
                if (in_array($pk, HacosAiEmployeeService::FORBIDDEN_AI_PERMISSIONS, true)) continue;
                $db->execute(
                    'INSERT IGNORE INTO hacos_ai_employee_permissions (id, ai_employee_id, permission_key, effect, granted_by_user_id, status)
                     VALUES (:id, :eid, :pk, "allow", :gby, "active")',
                    ['id' => Security::generateUuid(), 'eid' => $id, 'pk' => $pk, 'gby' => $actorUserId]
                );
            }

            foreach ((array)($r['allowed_tools'] ?? []) as $tk) {
                $cleanTk = strtolower((string)$tk);
                if (HacosApprovalService::isHardBlockedAiAction($cleanTk)) continue;
                $tool = $toolRowsByKey[$cleanTk] ?? null;
                if (!$tool || !empty($tool['is_hard_blocked']) || ($tool['status'] ?? '') !== 'active') continue;
                $db->execute(
                    'INSERT INTO hacos_ai_employee_tools
                     (id, ai_employee_id, tool_id, tool_key, max_calls_per_run, requires_approval_override, assigned_by_user_id, status)
                     VALUES (:id, :eid, :tid, :tk, 3, NULL, :aby, "active")
                     ON DUPLICATE KEY UPDATE status = IF(status = "revoked", status, "active")',
                    ['id' => Security::generateUuid(), 'eid' => $id, 'tid' => (string)$tool['id'], 'tk' => $cleanTk, 'aby' => $actorUserId]
                );
                $toolsAssigned++;
            }
        }

        // Refresh departmental knowledge playbooks automatically after provisioning
        try {
            HacosKnowledgeAutoSyncService::runIfNeeded($db, $actorUserId, true, $request);
        } catch (Throwable) {
        }

        if ($request && $actorUser) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $actorUser,
                'HACOS_COMPLETE_WORKFORCE_PROVISIONED',
                'ai_workforce',
                'all_13_departments',
                [
                    'departments_total' => count($bp['departments']),
                    'positions_created' => $positionsCreated,
                    'positions_reused' => $positionsReused,
                    'ai_created' => $aiCreated,
                    'ai_updated_or_reused' => $aiReused,
                    'mr_cris_retained' => $mrCrisRetained,
                    'live_text_model_available' => $llm['available'],
                ],
                'success',
                $request,
                'EXEC'
            );
        }

        return [
            'departments_total' => count($bp['departments']),
            'positions_created' => $positionsCreated,
            'positions_reused' => $positionsReused,
            'ai_created' => $aiCreated,
            'ai_updated_or_reused' => $aiReused,
            'mr_cris_retained' => $mrCrisRetained,
            'mr_cris_id' => $mrCrisId,
            'total_ai_employees' => count($empIdByCode),
            'tools_assigned_total' => $toolsAssigned,
            'live_text_model_available' => $llm['available'],
            'live_text_model_note' => $llm['note'],
        ];
    }

    /**
     * Select the best-matching active AI specialist (or department head) for a delegated task.
     *
     * @return array<string, mixed>|null
     */
    public static function selectBestSpecialist(Database $db, string $deptCode, string $taskText): ?array
    {
        $dc = strtoupper(trim($deptCode));
        $candidates = [];
        try {
            $candidates = $db->fetchAll(
                'SELECT * FROM hacos_ai_employees WHERE UPPER(department_code) = :dc AND status = "active" ORDER BY is_department_head DESC, display_name ASC',
                ['dc' => $dc]
            );
        } catch (Throwable) {
            $candidates = $db->fetchAll(
                'SELECT * FROM hacos_ai_employees WHERE UPPER(department_code) = :dc AND status = "active" ORDER BY display_name ASC',
                ['dc' => $dc]
            );
        }
        if (empty($candidates)) return null;

        $bp = self::loadBlueprint();
        $kwByCode = [];
        foreach ($bp['roles'] as $r) {
            $kwByCode[strtoupper((string)$r['employee_code'])] = (array)($r['keywords'] ?? []);
        }

        $lower = strtolower($taskText);
        $best = null;
        $bestScore = 0.0;
        foreach ($candidates as $c) {
            $ec = strtoupper((string)($c['employee_code'] ?? ''));
            $score = 0.0;
            foreach ($kwByCode[$ec] ?? [] as $kw) {
                $k = strtolower((string)$kw);
                if ($k !== '' && str_contains($lower, $k)) {
                    $score += str_contains($k, ' ') ? 3.0 : 2.0;
                }
            }
            if (empty($c['is_department_head']) && $score > 0) {
                $score += 0.5;
            }
            if ($score > $bestScore) {
                $bestScore = $score;
                $best = $c;
            }
        }
        if ($best !== null) return $best;
        foreach ($candidates as $c) {
            if (!empty($c['is_department_head'])) return $c;
        }
        return $candidates[0];
    }
}
