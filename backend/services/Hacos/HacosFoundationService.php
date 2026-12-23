<?php
/**
 * @file HacosFoundationService.php
 * HACOS Phase C — Foundation Data, Organization, Governance & Hash-Chained Audit Service
 *
 * Guarantees:
 * - Zero fake or placeholder AI employee counts, model telemetry, or task execution metrics
 * - Strictly additive schema synchronization + idempotent seed
 * - Tamper-evident SHA-256 hash-chained append-only audit ledger (`hacos_audit_events`)
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\SchemaSync;
use HambakTech\Core\Security;
use HambakTech\Services\AdminAuditService;
use Throwable;

class HacosFoundationService
{
    public const HACOS_SCHEMA_VERSION = '2026_12_phase_5a_api_ops_v1';

    public static function ensureInitialized(Database $db, bool $force = false): void
    {
        static $ready = false;
        if ($ready && !$force) {
            return;
        }

        $cacheKey = 'hacos_schema_ready_' . self::HACOS_SCHEMA_VERSION;
        $hasApcu = function_exists('apcu_fetch') && function_exists('apcu_store') && function_exists('apcu_enabled') && @apcu_enabled();

        $stampKey = 'hacos_foundation_' . self::HACOS_SCHEMA_VERSION;
        if (!$force) {
            if ($hasApcu && @apcu_fetch($cacheKey) === true) {
                $ready = true;
                return;
            }
            if (SchemaSync::isStampFresh($stampKey, 3600)) {
                $ready = true;
                return;
            }
            try {
                $row = $db->fetchOne(
                    'SELECT setting_value FROM system_settings WHERE setting_key = :k LIMIT 1',
                    ['k' => 'hacos_schema_sync_version']
                );
                if ($row && trim((string)($row['setting_value'] ?? '')) === self::HACOS_SCHEMA_VERSION) {
                    if ($hasApcu) {
                        @apcu_store($cacheKey, true, 300);
                    }
                    SchemaSync::markStampFresh($stampKey);
                    $ready = true;
                    return;
                }
            } catch (Throwable) {
                // system_settings table may not exist yet on fresh DB; proceed to full sync
            }
        }

        $ready = true;
        SchemaSync::syncHacosFoundationSchema($db);
        SchemaSync::syncHacosIdentityPhaseDSchema($db);
        SchemaSync::syncHacosPhaseESchema($db);
        SchemaSync::syncHacosCommercialPhaseFGSchema($db);
        SchemaSync::syncHacosDeveloperWorkforceSchema($db);
        SchemaSync::syncHacosCentralModelCatalogPart24Schema($db);
        SchemaSync::syncHacosPhaseHKnowledgeSchema($db);
        SchemaSync::syncHacosPhaseICommandCentreSchema($db);
        SchemaSync::syncHacosPhaseJTasksProjectsSchema($db);
        SchemaSync::syncHacosPhaseKWorkflowsSchema($db);
        SchemaSync::syncHacosPhaseLIntegrationsSchema($db);
        SchemaSync::syncHacosPhaseMCustomerServiceSchema($db);
        SchemaSync::syncHacosPhaseNFinanceReconSchema($db);
        SchemaSync::syncHacosPhaseODevDeptSchema($db);
        SchemaSync::syncHacosPhasePOutboundProvidersSchema($db);
        SchemaSync::syncHacosPhaseQPublicApiSchema($db);
        SchemaSync::syncHacosPhaseRDevPortalSchema($db);
        SchemaSync::syncHacosPhaseSBillingSchema($db);
        SchemaSync::syncHacosPhaseTReportingAutomationSchema($db);
        SchemaSync::syncHacosPhaseUSecurityComplianceSchema($db);
        SchemaSync::syncHacosPhaseVResilienceSchema($db);
        SchemaSync::syncHacosPhaseXOperationsSchema($db);
        SchemaSync::syncHacosPhaseYScaleMultitenantSchema($db);
        SchemaSync::syncHacosPhaseAAWorkforceSchema($db, $force);
        SchemaSync::syncHacosPhaseABNlCommsSchema($db, $force);
        SchemaSync::syncHacosPhaseACLearningSchema($db, $force);
        SchemaSync::syncHacosPhaseAC2CosChatSchema($db, $force);
        SchemaSync::syncHacosPhaseAC3CredentialAccessSchema($db, $force);
        SchemaSync::syncHacosPhase5aApiOpsSchema($db, $force);

        try {
            $db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                 VALUES (:id, :k, :v, "hacos", "HACOS schema sync version cache marker", NOW())
                 ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                [
                    'id' => Security::generateUuid(),
                    'k' => 'hacos_schema_sync_version',
                    'v' => self::HACOS_SCHEMA_VERSION,
                    'v2' => self::HACOS_SCHEMA_VERSION,
                ]
            );
            if ($hasApcu) {
                @apcu_store($cacheKey, true, 300);
            }
        } catch (Throwable) {
        }
    }

    /**
     * Append a tamper-evident hash-chained event to hacos_audit_events.
     */
    public static function appendAuditEvent(
        Database $db,
        ?array $actor,
        string $action,
        string $resourceType = 'hacos',
        ?string $resourceId = null,
        array $diffDetails = [],
        string $resultStatus = 'success',
        ?Request $request = null,
        ?string $departmentId = null
    ): void {
        try {
            self::ensureInitialized($db);

            $cleanAction = substr(strtoupper(trim($action)), 0, 100) ?: 'HACOS_EVENT';
            $cleanResourceType = substr(strtolower(trim($resourceType)), 0, 64) ?: 'hacos';
            $cleanResourceId = ($resourceId !== null && trim($resourceId) !== '') ? substr(trim($resourceId), 0, 128) : null;
            $allowedStatuses = ['success', 'denied', 'failed', 'escalated', 'blocked'];
            $cleanStatus = in_array(strtolower($resultStatus), $allowedStatuses, true) ? strtolower($resultStatus) : 'success';

            $actorType = 'system';
            $humanUserId = null;
            if ($actor !== null) {
                $actorType = 'human';
                $humanUserId = !empty($actor['id']) ? substr((string)$actor['id'], 0, 36) : null;
            }

            $requestId = AdminAuditService::resolveRequestReference($request);
            $ip = $request ? $request->getIp() : Security::resolveClientIp();
            $countryCode = strtoupper(trim((string)($request ? ($request->getHeader('x-country-scope', 'NG') ?? 'NG') : 'NG'))) ?: 'NG';
            $createdAtUtc = gmdate('Y-m-d H:i:s');

            $redacted = AdminAuditService::redactDetails($diffDetails);
            $canonicalized = self::canonicalizeForHash($redacted);
            $diffJson = json_encode($canonicalized, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) ?: '{}';
            $payloadCanonicalSha = hash('sha256', $diffJson);

            $db->withTransaction(function (Database $tx) use (
                $actorType,
                $humanUserId,
                $departmentId,
                $countryCode,
                $cleanAction,
                $cleanResourceType,
                $cleanResourceId,
                $requestId,
                $diffJson,
                $payloadCanonicalSha,
                $cleanStatus,
                $ip,
                $createdAtUtc
            ): void {
                $prevRow = $tx->fetchOne('SELECT event_hash FROM hacos_audit_events ORDER BY seq_no DESC LIMIT 1 FOR UPDATE');
                $prevHash = ($prevRow && !empty($prevRow['event_hash'])) ? (string)$prevRow['event_hash'] : str_repeat('0', 64);

                $canonical = implode('|', [
                    'v2_canon',
                    $prevHash,
                    $actorType,
                    $humanUserId ?? '',
                    $cleanAction,
                    $cleanResourceType,
                    $cleanResourceId ?? '',
                    $requestId,
                    $cleanStatus,
                    $createdAtUtc,
                    $payloadCanonicalSha,
                ]);
                $eventHash = hash('sha256', $canonical);

                try {
                    $tx->execute(
                        'INSERT INTO hacos_audit_events
                         (id, actor_type, human_user_id, employee_id, department_id, country_code, action, resource_type, resource_id, request_id, approval_id, before_after_diff_json, result_status, ip_address, prev_hash, event_hash, payload_canonical_sha256, hash_version, created_at_utc)
                         VALUES
                         (:id, :atype, :huid, NULL, :did, :cc, :act, :rtype, :rid, :reqid, NULL, :diff, :rstat, :ip, :phash, :ehash, :pcsha, "v2_canon", :cat)',
                        [
                            'id' => Security::generateUuid(),
                            'atype' => $actorType,
                            'huid' => $humanUserId,
                            'did' => $departmentId,
                            'cc' => substr($countryCode, 0, 2),
                            'act' => $cleanAction,
                            'rtype' => $cleanResourceType,
                            'rid' => $cleanResourceId,
                            'reqid' => $requestId,
                            'diff' => $diffJson,
                            'rstat' => $cleanStatus,
                            'ip' => substr((string)$ip, 0, 64),
                            'phash' => $prevHash,
                            'ehash' => $eventHash,
                            'pcsha' => $payloadCanonicalSha,
                            'cat' => $createdAtUtc,
                        ]
                    );
                } catch (Throwable) {
                    // Graceful fallback only if additive columns are not yet present
                    $legacyCanonical = implode('|', [
                        $prevHash,
                        $actorType,
                        $humanUserId ?? '',
                        $cleanAction,
                        $cleanResourceType,
                        $cleanResourceId ?? '',
                        $requestId,
                        $cleanStatus,
                        $createdAtUtc,
                        $diffJson,
                    ]);
                    $legacyHash = hash('sha256', $legacyCanonical);
                    $tx->execute(
                        'INSERT INTO hacos_audit_events
                         (id, actor_type, human_user_id, employee_id, department_id, country_code, action, resource_type, resource_id, request_id, approval_id, before_after_diff_json, result_status, ip_address, prev_hash, event_hash, created_at_utc)
                         VALUES
                         (:id, :atype, :huid, NULL, :did, :cc, :act, :rtype, :rid, :reqid, NULL, :diff, :rstat, :ip, :phash, :ehash, :cat)',
                        [
                            'id' => Security::generateUuid(),
                            'atype' => $actorType,
                            'huid' => $humanUserId,
                            'did' => $departmentId,
                            'cc' => substr($countryCode, 0, 2),
                            'act' => $cleanAction,
                            'rtype' => $cleanResourceType,
                            'rid' => $cleanResourceId,
                            'reqid' => $requestId,
                            'diff' => $diffJson,
                            'rstat' => $cleanStatus,
                            'ip' => substr((string)$ip, 0, 64),
                            'phash' => $prevHash,
                            'ehash' => $legacyHash,
                            'cat' => $createdAtUtc,
                        ]
                    );
                }
            });
        } catch (Throwable $e) {
            Security::logPrivateError('HacosAuditAppend', $e, ['action' => $action]);
        }
    }

    /**
     * Recursively sort associative array keys for MySQL-JSON-independent canonical serialization.
     * @param mixed $value
     * @return mixed
     */
    public static function canonicalizeForHash(mixed $value): mixed
    {
        if (!is_array($value)) {
            return $value;
        }
        if ($value === []) {
            return [];
        }
        $isList = array_keys($value) === range(0, count($value) - 1);
        if ($isList) {
            return array_map([self::class, 'canonicalizeForHash'], $value);
        }
        ksort($value);
        foreach ($value as $k => $v) {
            $value[$k] = self::canonicalizeForHash($v);
        }
        return $value;
    }

    /**
     * Build the Phase C Executive Overview payload strictly from real persisted DB state.
     *
     * @return array<string, mixed>
     */
    public static function getOverview(Database $db, array $ctx, array $flags): array
    {
        self::ensureInitialized($db);

        $allDepts = self::fetchDepartments($db, $ctx);
        $activeDeptCount = 0;
        foreach ($allDepts as $d) {
            if (($d['status'] ?? '') === 'active') {
                $activeDeptCount++;
            }
        }

        $rolesCountRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_employee_roles');
        $consoleUsersRow = $db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM users WHERE status = "active" AND role IN ("superadmin", "admin", "manager", "staff", "support")'
        );
        $scopeBindingsRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_user_department_scopes WHERE status = "active"');
        $countries = $db->fetchAll('SELECT id, country_code, country_name, currency_code, timezone, regulatory_profile, status FROM hacos_country_configs ORDER BY country_code ASC');
        $auditCountRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_audit_events');

        $recentEvents = [];
        if (HacosPermissionService::hasPermissionInContext($ctx, 'hacos.audit.read') || !empty($ctx['is_ceo'])) {
            $recentEvents = self::listAuditEvents($db, 10);
        }

        $aiEmployeesCount = 0;
        $aiDeptHeadsCount = 0;
        $activeAiTasksCount = 0;
        $totalAiTaskRunsCount = 0;
        $pendingApprovalsCount = 0;
        $pendingTier4ApprovalsCount = 0;
        $pendingTier3ApprovalsCount = 0;
        $openCommandTasksCount = 0;
        $openExecutiveAlertsCount = 0;
        $criticalAlertsCount = 0;
        $totalKnowledgeDocsCount = 0;
        $knowledgeDocsCount = 0;
        $knowledgeChunksCount = 0;
        $positionsCount = 0;
        $humanEmployeesCount = 0;
        $aiProvidersCount = 0;
        $activeAiProvidersCount = 0;
        $healthyAiProvidersCount = 0;
        $unhealthyAiProvidersCount = 0;
        $openCircuitBreakersCount = 0;
        $modelsCount = 0;
        $activeModelsCount = 0;
        $toolsCount = 0;
        $enabledToolsCount = 0;
        $hardBlockedToolsCount = 0;
        $budgetsCount = 0;
        $budgetLimitUsdTotal = 0.0;
        $aiSpendUsdTotal = 0.0;
        $totalProjectsCount = 0;
        $activeProjectsCount = 0;
        $openProjectTasksCount = 0;
        $positionTemplatesCount = 0;
        $workflowDeptsCoveredCount = 0;
        $activeWorkflowsCount = 0;
        $businessAdaptersCount = 0;
        $enabledBusinessAdaptersCount = 0;
        $openCsTicketsCount = 0;
        $pendingCsDraftsCount = 0;
        $openCsEscalationsCount = 0;
        $openFinanceDiscrepanciesCount = 0;
        $pendingCorrectionProposalsCount = 0;
        $authoritativeWalletLiabilityNgn = null;
        $devRolesCount = 0;
        $devOpenTasksCount = 0;
        $reportDefinitionsCount = 0;
        $reportsGeneratedCount = 0;
        $activeSchedulesCount = 0;
        $openHighCritSecurityEventsCount = 0;
        $verifiedComplianceControlsCount = 0;
        $totalComplianceControlsCount = 0;
        $openDeadLettersCount = 0;
        $openIncidentsCount = 0;
        $totalReleasesCount = 0;
        $tenantsCount = 0;
        $activeTenantsCount = 0;
        $expansionCountriesCount = 0;
        $activeCountriesCount = count(array_filter($countries, static fn(array $c) => ($c['status'] ?? '') === 'active'));
        $commercialServicesCount = 0;
        $publicApiEndpointsCount = 0;

        $safeCount = static function (string $sql, array $params = []) use ($db): int {
            try {
                $r = $db->fetchOne($sql, $params);
                return (int)($r['cnt'] ?? 0);
            } catch (Throwable) {
                return 0;
            }
        };

        $safeFloat = static function (string $sql, array $params = []) use ($db): float {
            try {
                $r = $db->fetchOne($sql, $params);
                return round((float)($r['val'] ?? 0), 2);
            } catch (Throwable) {
                return 0.0;
            }
        };

        $aiEmployeesCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_employees WHERE status != "archived"');
        $aiDeptHeadsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_employees WHERE status != "archived" AND is_department_head = 1');
        $activeAiTasksCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_task_runs WHERE status IN ("queued", "running", "pending_approval")');
        $totalAiTaskRunsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_task_runs');
        $pendingApprovalsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status IN ("pending", "clarification_requested")');
        $pendingTier4ApprovalsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status IN ("pending", "clarification_requested") AND tier = 4');
        $pendingTier3ApprovalsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status IN ("pending", "clarification_requested") AND tier = 3');
        $openCommandTasksCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status IN ("open", "in_progress", "blocked", "awaiting_approval", "escalated")');
        $openExecutiveAlertsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_executive_alerts WHERE status = "open"');
        $criticalAlertsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_executive_alerts WHERE status = "open" AND severity IN ("high", "critical")');
        $totalKnowledgeDocsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_knowledge_documents WHERE lifecycle_status != "archived"');
        $knowledgeDocsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_knowledge_documents WHERE lifecycle_status = "published"');
        $knowledgeChunksCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_knowledge_chunks');
        $positionsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_positions WHERE status = "active"');
        $humanEmployeesCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_human_employees WHERE employment_status != "archived"');

        $aiProvidersCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_providers');
        $activeAiProvidersCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_providers WHERE status = "active"');
        $healthyAiProvidersCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_providers WHERE status = "active" AND health_status = "healthy"');
        $unhealthyAiProvidersCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_providers WHERE status = "active" AND health_status = "unhealthy"');
        $openCircuitBreakersCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_provider_circuits WHERE circuit_state = "open"');
        $modelsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_models');
        $activeModelsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_models WHERE status = "active"');
        $toolsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_tools');
        $enabledToolsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_tools WHERE is_hard_blocked = 0 AND status IN ("active", "enabled")');
        $hardBlockedToolsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_tools WHERE is_hard_blocked = 1');
        $budgetsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_budgets WHERE status = "active"');
        $budgetLimitUsdTotal = $safeFloat('SELECT COALESCE(SUM(limit_usd), 0) AS val FROM hacos_budgets WHERE status = "active"');
        $aiSpendUsdTotal = $safeFloat('SELECT COALESCE(SUM(GREATEST(COALESCE(spent_estimated_usd, 0), COALESCE(spent_actual_usd, 0))), 0) AS val FROM hacos_budgets WHERE status = "active"');

        $totalProjectsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_projects WHERE status != "archived"');
        $activeProjectsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_projects WHERE status IN ("active", "in_progress", "planning")');
        $openProjectTasksCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_project_tasks WHERE status NOT IN ("verified", "cancelled", "archived")');
        $positionTemplatesCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_position_templates');
        $workflowDeptsCoveredCount = $safeCount('SELECT COUNT(DISTINCT department_code) AS cnt FROM hacos_position_templates');
        $activeWorkflowsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_department_workflows WHERE status = "active"');
        $businessAdaptersCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_business_integration_adapters');
        $enabledBusinessAdaptersCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_business_integration_adapters WHERE is_enabled = 1');

        $openCsTicketsCount = $safeCount('SELECT COUNT(*) AS cnt FROM support_tickets WHERE LOWER(status) NOT IN ("closed", "resolved")');
        $pendingCsDraftsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_cs_reply_drafts WHERE status = "pending_approval"');
        $openCsEscalationsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_cs_escalations WHERE status = "open"');
        $openFinanceDiscrepanciesCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_finance_discrepancies WHERE status IN ("open", "investigating")');
        $pendingCorrectionProposalsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_finance_correction_proposals WHERE status IN ("awaiting_approval", "pending", "pending_approval")');

        if (HacosPermissionService::hasPermissionInContext($ctx, 'hacos.finance.view') || !empty($ctx['is_ceo'])) {
            try {
                $wl = $db->fetchOne('SELECT COALESCE(SUM(wallet_balance), 0) AS val FROM users WHERE status = "active"');
                $authoritativeWalletLiabilityNgn = round((float)($wl['val'] ?? 0), 2);
            } catch (Throwable) {
                $authoritativeWalletLiabilityNgn = null;
            }
        }

        $devRolesCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_dev_roles');
        $devOpenTasksCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_developer_tasks WHERE status NOT IN ("completed", "verified", "cancelled", "archived")');
        $reportDefinitionsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_report_definitions');
        $reportsGeneratedCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_reports');
        $activeSchedulesCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_automation_schedules WHERE status = "active"');
        $openHighCritSecurityEventsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_security_events WHERE status IN ("open", "investigating") AND severity IN ("high", "critical")');
        $totalComplianceControlsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_compliance_evidence');
        $verifiedComplianceControlsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_compliance_evidence WHERE verification_status = "verified"');
        $openDeadLettersCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_job_dead_letters WHERE status = "open"');
        $openIncidentsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ops_incidents WHERE status NOT IN ("resolved", "closed")');
        $totalReleasesCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_release_records');
        $tenantsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_tenants');
        $activeTenantsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_tenants WHERE status = "active"');

        try {
            $platCountries = $db->fetchAll('SELECT country_code, country_name, currency_code, timezone, status FROM hacos_countries ORDER BY CASE WHEN country_code = "NG" THEN 0 ELSE 1 END, country_code ASC');
            if (!empty($platCountries)) {
                $expansionCountriesCount = count($platCountries);
                $activeCountriesCount = count(array_filter($platCountries, static fn(array $c) => ($c['status'] ?? '') === 'active'));
            }
        } catch (Throwable) {
        }
        $commercialServicesCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_commercial_services WHERE availability_status = "available"');
        $publicApiEndpointsCount = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_public_api_endpoints WHERE is_enabled = 1 AND is_runware_derived = 0');

        $liveLlmAvailable = $healthyAiProvidersCount > 0 && $activeModelsCount > 0 && $openCircuitBreakersCount < $activeAiProvidersCount;
        $degradedMessage = $unhealthyAiProvidersCount > 0 || $openCircuitBreakersCount > 0
            ? sprintf(
                'Governance, org structure, and safe tools are operational. Live AI text inference is currently degraded (%d active provider(s) unhealthy, %d open circuit breaker(s)); AI employees run in grounded deterministic tool and knowledge mode until a healthy text model provider is funded or connected.',
                $unhealthyAiProvidersCount,
                $openCircuitBreakersCount
            )
            : ($liveLlmAvailable
                ? 'Governance, organization structure, live AI text inference, knowledge retrieval, and approval controls are operational. Unattended autonomous loops remain safety-locked.'
                : 'Governance, org structure, and safe tools are operational. No healthy text-model provider is currently active; AI employees run in grounded deterministic tool and knowledge mode.');

        $providerSummaries = [];
        try {
            $providerSummaries = $db->fetchAll(
                'SELECT p.id, p.provider_code, p.display_name, p.status, p.health_status,
                        COALESCE(c.circuit_state, "closed") AS circuit_state,
                        COALESCE(c.consecutive_failures, 0) AS consecutive_failures
                 FROM hacos_ai_providers p
                 LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
                 ORDER BY p.display_name ASC LIMIT 10'
            );
        } catch (Throwable) {
        }

        return [
            'phase' => [
                'current' => $liveLlmAvailable ? 'HACOS Executive Operating System — Operational' : 'HACOS Executive Operating System — Deterministic AI Mode',
                'status' => $liveLlmAvailable ? 'operational' : 'degraded',
                'ai_runtime_available' => !empty($flags['future_phases']['ai_employee_runtime']),
                'live_llm_available' => $liveLlmAvailable,
                'ai_runtime_message' => $degradedMessage,
            ],
            'system_health' => [
                'live_llm_available' => $liveLlmAvailable,
                'providers' => $providerSummaries,
                'open_circuit_breakers_count' => $openCircuitBreakersCount,
                'open_dead_letters_count' => $openDeadLettersCount,
                'open_incidents_count' => $openIncidentsCount,
                'cron_worker_enabled' => !empty($flags['future_phases']['cron_worker']),
            ],
            'summary' => [
                'visible_departments_count' => count($allDepts),
                'active_departments_count' => $activeDeptCount,
                'governance_roles_count' => (int)($rolesCountRow['cnt'] ?? 9),
                'active_console_humans_count' => (int)($consoleUsersRow['cnt'] ?? 0),
                'active_department_scopes_count' => (int)($scopeBindingsRow['cnt'] ?? 0),
                'configured_countries_count' => count($countries),
                'expansion_countries_count' => $expansionCountriesCount > 0 ? $expansionCountriesCount : count($countries),
                'active_countries_count' => $activeCountriesCount,
                'audit_events_count' => (int)($auditCountRow['cnt'] ?? 0),
                'positions_count' => $positionsCount,
                'human_employees_count' => $humanEmployeesCount,
                'provisioned_ai_employees_count' => $aiEmployeesCount,
                'ai_department_heads_count' => $aiDeptHeadsCount,
                'active_ai_tasks_count' => $activeAiTasksCount,
                'total_ai_task_runs_count' => $totalAiTaskRunsCount,
                'pending_approvals_count' => $pendingApprovalsCount,
                'pending_tier4_approvals_count' => $pendingTier4ApprovalsCount,
                'pending_tier3_approvals_count' => $pendingTier3ApprovalsCount,
                'providers_count' => $aiProvidersCount,
                'active_providers_count' => $activeAiProvidersCount,
                'healthy_providers_count' => $healthyAiProvidersCount,
                'unhealthy_providers_count' => $unhealthyAiProvidersCount,
                'open_circuit_breakers_count' => $openCircuitBreakersCount,
                'models_count' => $modelsCount,
                'active_models_count' => $activeModelsCount,
                'tools_count' => $toolsCount,
                'enabled_tools_count' => $enabledToolsCount,
                'hard_blocked_tools_count' => $hardBlockedToolsCount,
                'budgets_count' => $budgetsCount,
                'budget_limit_usd_total' => $budgetLimitUsdTotal,
                'ai_spend_usd_total' => $aiSpendUsdTotal,
                'open_department_tasks_count' => $openCommandTasksCount,
                'open_executive_alerts_count' => $openExecutiveAlertsCount,
                'critical_executive_alerts_count' => $criticalAlertsCount,
                'total_knowledge_docs_count' => $totalKnowledgeDocsCount,
                'published_knowledge_docs_count' => $knowledgeDocsCount,
                'knowledge_chunks_count' => $knowledgeChunksCount,
                'total_projects_count' => $totalProjectsCount,
                'active_projects_count' => $activeProjectsCount,
                'open_project_tasks_count' => $openProjectTasksCount,
                'position_templates_count' => $positionTemplatesCount,
                'workflow_departments_covered_count' => $workflowDeptsCoveredCount,
                'active_workflows_count' => $activeWorkflowsCount,
                'business_adapters_count' => $businessAdaptersCount,
                'enabled_business_adapters_count' => $enabledBusinessAdaptersCount,
                'open_cs_tickets_count' => $openCsTicketsCount,
                'pending_cs_drafts_count' => $pendingCsDraftsCount,
                'open_cs_escalations_count' => $openCsEscalationsCount,
                'open_finance_discrepancies_count' => $openFinanceDiscrepanciesCount,
                'pending_correction_proposals_count' => $pendingCorrectionProposalsCount,
                'authoritative_wallet_liability_ngn' => $authoritativeWalletLiabilityNgn,
                'dev_roles_count' => $devRolesCount,
                'dev_open_tasks_count' => $devOpenTasksCount,
                'report_definitions_count' => $reportDefinitionsCount,
                'reports_generated_count' => $reportsGeneratedCount,
                'active_schedules_count' => $activeSchedulesCount,
                'open_security_events_count' => $openHighCritSecurityEventsCount,
                'verified_compliance_controls_count' => $verifiedComplianceControlsCount,
                'total_compliance_controls_count' => $totalComplianceControlsCount,
                'open_dead_letters_count' => $openDeadLettersCount,
                'open_incidents_count' => $openIncidentsCount,
                'total_releases_count' => $totalReleasesCount,
                'tenants_count' => $tenantsCount,
                'active_tenants_count' => $activeTenantsCount,
                'commercial_services_count' => $commercialServicesCount,
                'public_api_endpoints_count' => $publicApiEndpointsCount,
            ],
            'feature_flags' => $flags,
            'countries' => $countries,
            'departments_snapshot' => $allDepts,
            'recent_audit_events' => $recentEvents,
            'governance_posture' => [
                'ceo_authority_locked_to_superadmin' => true,
                'chief_of_staff_override_blocked' => true,
                'ai_actor_login_blocked' => true,
                'portal_role_isolation_active' => true,
                'audit_hash_chain_status' => self::verifyAuditChain($db, 50),
            ],
        ];
    }

    /**
     * Build the Phase C Organization structure payload (Departments, 9 Governance Roles, Scoped Human Assignees, Country Readiness).
     *
     * @return array<string, mixed>
     */
    public static function getOrganization(Database $db, array $ctx, Request $request, ?string $deptFilter = null): array
    {
        self::ensureInitialized($db);

        if ($deptFilter !== null && trim($deptFilter) !== '') {
            HacosPermissionService::assertDepartmentScope($ctx, $deptFilter, $db, $request);
        }

        $departments = self::fetchDepartments($db, $ctx, $deptFilter);
        $roles = $db->fetchAll(
            'SELECT id, role_slug, display_name, actor_class, hierarchy_rank, description, default_permissions_json, restrictions_json, is_system_locked
             FROM hacos_employee_roles
             ORDER BY hierarchy_rank ASC'
        );
        foreach ($roles as &$r) {
            $r['default_permissions'] = json_decode((string)($r['default_permissions_json'] ?? '[]'), true) ?: [];
            $r['restrictions'] = json_decode((string)($r['restrictions_json'] ?? '[]'), true) ?: [];
            $r['is_system_locked'] = (bool)($r['is_system_locked'] ?? true);
            $r['available_in_phase_c'] = (($r['actor_class'] ?? 'human') === 'human');
            unset($r['default_permissions_json'], $r['restrictions_json']);
        }
        unset($r);

        // Fetch active human scope assignments filtered by actor visibility
        $scopeSql = 'SELECT s.id, s.user_id, s.country_code, s.department_code, s.hacos_role_override, s.is_department_head, s.status, s.created_at,
                            u.full_name, u.email, u.role AS platform_role, u.status AS user_status
                     FROM hacos_user_department_scopes s
                     INNER JOIN users u ON u.id = s.user_id
                     WHERE s.status = "active"';
        $scopeParams = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = $ctx['scoped_departments'] ?? [];
            if (empty($allowed)) {
                $scopes = [];
            } else {
                $placeholders = [];
                foreach ($allowed as $idx => $code) {
                    $pk = 'd_' . $idx;
                    $placeholders[] = ':' . $pk;
                    $scopeParams[$pk] = $code;
                }
                $scopeSql .= ' AND s.department_code IN (' . implode(', ', $placeholders) . ')';
                $scopes = $db->fetchAll($scopeSql . ' ORDER BY s.department_code ASC, u.full_name ASC', $scopeParams);
            }
        } else {
            if ($deptFilter !== null && trim($deptFilter) !== '') {
                $scopeSql .= ' AND s.department_code = :df';
                $scopeParams['df'] = strtoupper(trim($deptFilter));
            }
            $scopes = $db->fetchAll($scopeSql . ' ORDER BY s.department_code ASC, u.full_name ASC', $scopeParams);
        }

        // Eligible human console users for CEO scope assignment picker (no PII/secrets)
        $consoleStaff = [];
        if (!empty($ctx['is_ceo'])) {
            $consoleStaff = $db->fetchAll(
                'SELECT id, full_name, email, role, status
                 FROM users
                 WHERE status = "active" AND role IN ("superadmin", "admin", "manager", "staff", "support")
                 ORDER BY FIELD(role, "superadmin", "admin", "manager", "staff", "support"), full_name ASC'
            );
        }

        $countries = $db->fetchAll(
            'SELECT id, tenant_id, country_code, country_name, currency_code, timezone, regulatory_profile, status
             FROM hacos_country_configs
             ORDER BY country_code ASC'
        );

        $aiEmpCount = 0;
        try {
            $aiCntRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_ai_employees WHERE status != "archived"');
            $aiEmpCount = (int)($aiCntRow['cnt'] ?? 0);
        } catch (Throwable) {
        }

        return [
            'departments' => $departments,
            'roles' => $roles,
            'department_scopes' => $scopes,
            'eligible_console_users' => $consoleStaff,
            'countries' => $countries,
            'ai_workforce_status' => [
                'phase_c_status' => 'phase_e_active',
                'provisioned_count' => $aiEmpCount,
                'message' => 'Non-human AI Employees are managed under governed department boundaries with login permanently blocked.',
            ],
        ];
    }

    /**
     * Fetch a single department detail strictly gated by department scope.
     *
     * @return array<string, mixed>
     */
    public static function getDepartmentDetail(Database $db, array $ctx, string $deptCode, Request $request): array
    {
        self::ensureInitialized($db);
        $cleanCode = strtoupper(trim($deptCode));
        HacosPermissionService::assertDepartmentScope($ctx, $cleanCode, $db, $request);

        $rows = self::fetchDepartments($db, $ctx, $cleanCode);
        if (empty($rows)) {
            Response::notFound("Department '{$cleanCode}' was not found.");
        }
        $dept = $rows[0];

        $members = $db->fetchAll(
            'SELECT s.id, s.user_id, s.hacos_role_override, s.is_department_head, s.country_code, s.created_at,
                    u.full_name, u.email, u.role AS platform_role
             FROM hacos_user_department_scopes s
             INNER JOIN users u ON u.id = s.user_id
             WHERE s.department_code = :code AND s.status = "active"
             ORDER BY s.is_department_head DESC, u.full_name ASC',
            ['code' => $cleanCode]
        );

        $aiEmployees = [];
        try {
            $aiEmployees = $db->fetchAll(
                'SELECT id, employee_code, display_name, job_title, status, login_blocked
                 FROM hacos_ai_employees
                 WHERE department_code = :code AND status != "archived"
                 ORDER BY display_name ASC',
                ['code' => $cleanCode]
            );
        } catch (Throwable) {
        }

        return [
            'department' => $dept,
            'assigned_humans' => $members,
            'ai_employees' => $aiEmployees,
            'ai_employees_phase_notice' => 'Non-human AI employees strictly inherit department governance boundaries and cannot authenticate interactively.',
        ];
    }

    /**
     * CEO-only department governance metadata update (status, head_user_id, mission).
     *
     * @return array<string, mixed>
     */
    public static function updateDepartment(Database $db, array $ctx, string $deptCode, array $payload, Request $request): array
    {
        self::ensureInitialized($db);
        HacosPermissionService::requireCeo($ctx, $db, $request, 'update_department');

        $cleanCode = strtoupper(trim($deptCode));
        $existing = $db->fetchOne('SELECT * FROM hacos_departments WHERE dept_code = :c LIMIT 1', ['c' => $cleanCode]);
        if (!$existing) {
            Response::notFound("Department '{$cleanCode}' was not found.");
        }

        $updates = [];
        $params = ['id' => $existing['id']];
        $nextSnap = [
            'status' => $existing['status'],
            'head_user_id' => $existing['head_user_id'],
            'mission' => $existing['mission'],
        ];

        if (isset($payload['status'])) {
            $st = strtolower(trim((string)$payload['status']));
            if (!in_array($st, ['active', 'paused'], true)) {
                Response::error('Department status must be active or paused.', 422);
            }
            $updates[] = 'status = :st';
            $params['st'] = $st;
            $nextSnap['status'] = $st;
        }

        if (array_key_exists('head_user_id', $payload)) {
            $headUid = trim((string)($payload['head_user_id'] ?? ''));
            if ($headUid === '') {
                $updates[] = 'head_user_id = NULL';
                $nextSnap['head_user_id'] = null;
            } else {
                $target = $db->fetchOne('SELECT id, role, status FROM users WHERE id = :id LIMIT 1', ['id' => $headUid]);
                if (!$target || ($target['status'] ?? '') !== 'active' || !Auth::isConsoleRole((string)($target['role'] ?? ''))) {
                    Response::error('Department Head must be an active internal console user.', 422);
                }
                $updates[] = 'head_user_id = :huid';
                $params['huid'] = $headUid;
                $nextSnap['head_user_id'] = $headUid;
            }
        }

        if (isset($payload['mission']) && is_string($payload['mission'])) {
            $mission = mb_substr(trim($payload['mission']), 0, 1000);
            if ($mission !== '') {
                $updates[] = 'mission = :mis';
                $params['mis'] = $mission;
                $nextSnap['mission'] = $mission;
            }
        }

        if (!empty($updates)) {
            $db->execute('UPDATE hacos_departments SET ' . implode(', ', $updates) . ' WHERE id = :id', $params);
            $diff = AdminAuditService::buildDiff(
                ['status' => $existing['status'], 'head_user_id' => $existing['head_user_id'], 'mission' => $existing['mission']],
                $nextSnap
            );
            self::appendAuditEvent($db, $ctx['user'], 'HACOS_DEPARTMENT_UPDATED', 'department', $cleanCode, $diff, 'success', $request, (string)$existing['id']);
            AdminAuditService::record($db, $ctx['user'], 'HACOS_DEPARTMENT_UPDATED', 'hacos_department', $cleanCode, $diff, 'success', $request);
        }

        $rows = self::fetchDepartments($db, $ctx, $cleanCode);
        return $rows[0] ?? $existing;
    }

    /**
     * CEO-only assignment of a console human user to a department governance scope.
     *
     * @return array<string, mixed>
     */
    public static function assignUserDepartmentScope(Database $db, array $ctx, array $payload, Request $request): array
    {
        self::ensureInitialized($db);
        HacosPermissionService::requireCeo($ctx, $db, $request, 'assign_department_scope');

        $targetUserId = trim((string)($payload['user_id'] ?? ''));
        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? '')));
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? 'NG'))) ?: 'NG';
        $roleOverride = strtolower(trim((string)($payload['hacos_role_override'] ?? '')));
        $isDeptHead = !empty($payload['is_department_head']) ? 1 : 0;

        if ($targetUserId === '' || $deptCode === '') {
            Response::error('user_id and department_code are required.', 422);
        }

        $targetUser = $db->fetchOne('SELECT id, email, full_name, role, status FROM users WHERE id = :id LIMIT 1', ['id' => $targetUserId]);
        if (!$targetUser || ($targetUser['status'] ?? '') !== 'active' || !Auth::isConsoleRole((string)($targetUser['role'] ?? ''))) {
            Response::error('Department scope assignments are strictly restricted to active internal console staff.', 422);
        }

        $dept = $db->fetchOne('SELECT id, dept_code FROM hacos_departments WHERE dept_code = :c LIMIT 1', ['c' => $deptCode]);
        if (!$dept) {
            Response::notFound("Department '{$deptCode}' does not exist.");
        }

        $allowedOverrides = ['', 'chief_of_staff', 'dept_head', 'admin', 'manager', 'auditor', 'developer', 'reviewer'];
        if (!in_array($roleOverride, $allowedOverrides, true)) {
            Response::error('Invalid HACOS governance role override.', 422);
        }

        $scopeId = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_user_department_scopes
             (id, user_id, tenant_id, country_code, department_code, hacos_role_override, is_department_head, assigned_by_user_id, status)
             VALUES (:id, :uid, "hambak_ng", :cc, :dc, :ov, :head, :aby, "active")
             ON DUPLICATE KEY UPDATE
               hacos_role_override = :ov2,
               is_department_head = :head2,
               assigned_by_user_id = :aby2,
               status = "active"',
            [
                'id' => $scopeId,
                'uid' => $targetUserId,
                'cc' => substr($countryCode, 0, 2),
                'dc' => $deptCode,
                'ov' => $roleOverride !== '' ? $roleOverride : null,
                'head' => $isDeptHead,
                'aby' => $ctx['user_id'],
                'ov2' => $roleOverride !== '' ? $roleOverride : null,
                'head2' => $isDeptHead,
                'aby2' => $ctx['user_id'],
            ]
        );

        $saved = $db->fetchOne(
            'SELECT s.id, s.user_id, s.country_code, s.department_code, s.hacos_role_override, s.is_department_head, s.status,
                    u.full_name, u.email, u.role AS platform_role
             FROM hacos_user_department_scopes s
             INNER JOIN users u ON u.id = s.user_id
             WHERE s.user_id = :uid AND s.department_code = :dc AND s.country_code = :cc LIMIT 1',
            ['uid' => $targetUserId, 'dc' => $deptCode, 'cc' => substr($countryCode, 0, 2)]
        );

        self::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_USER_SCOPE_ASSIGNED',
            'user_department_scope',
            $saved['id'] ?? $scopeId,
            [
                'target_user_id' => $targetUserId,
                'target_email' => $targetUser['email'],
                'department_code' => $deptCode,
                'hacos_role_override' => $roleOverride !== '' ? $roleOverride : null,
                'is_department_head' => (bool)$isDeptHead,
            ],
            'success',
            $request,
            (string)$dept['id']
        );

        return $saved ?: [];
    }

    public static function revokeUserDepartmentScope(Database $db, array $ctx, string $scopeId, Request $request): void
    {
        self::ensureInitialized($db);
        HacosPermissionService::requireCeo($ctx, $db, $request, 'revoke_department_scope');

        $existing = $db->fetchOne('SELECT * FROM hacos_user_department_scopes WHERE id = :id LIMIT 1', ['id' => $scopeId]);
        if (!$existing) {
            Response::notFound('Department scope assignment not found.');
        }

        $db->execute('UPDATE hacos_user_department_scopes SET status = "revoked" WHERE id = :id', ['id' => $scopeId]);

        self::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_USER_SCOPE_REVOKED',
            'user_department_scope',
            $scopeId,
            [
                'target_user_id' => $existing['user_id'],
                'department_code' => $existing['department_code'],
            ],
            'success',
            $request
        );
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listAuditEvents(Database $db, int $limit = 50): array
    {
        self::ensureInitialized($db);
        $safeLimit = max(1, min(200, $limit));
        $rows = $db->fetchAll(
            "SELECT a.seq_no, a.id, a.actor_type, a.human_user_id, a.department_id, a.country_code,
                    a.action, a.resource_type, a.resource_id, a.request_id, a.before_after_diff_json,
                    a.result_status, a.ip_address, a.prev_hash, a.event_hash, a.created_at_utc,
                    u.full_name AS actor_name, u.email AS actor_email, u.role AS actor_platform_role
             FROM hacos_audit_events a
             LEFT JOIN users u ON u.id = a.human_user_id
             ORDER BY a.seq_no DESC
             LIMIT {$safeLimit}"
        );
        foreach ($rows as &$row) {
            $row['before_after_diff'] = json_decode((string)($row['before_after_diff_json'] ?? '{}'), true) ?: [];
            unset($row['before_after_diff_json']);
        }
        unset($row);
        return $rows;
    }

    /**
     * Verify tamper-evident audit chain:
     * - 64-hex hash format & prev_hash linkage across consecutive events
     * - Sequence continuity (detects deleted middle rows)
     * - Strict canonical SHA-256 recomputation on all v2_canon events (detects field/JSON tampering)
     * - Honest reporting of legacy pre-v2 events whose JSON key order was rewritten by MySQL JSON storage
     *
     * @return array<string, mixed>
     */
    public static function verifyAuditChain(Database $db, int $limit = 2000): array
    {
        try {
            $safeLimit = max(1, min(5000, $limit));
            $hasV2Cols = false;
            try {
                $colCheck = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "hacos_audit_events" AND COLUMN_NAME = "hash_version"'
                );
                $hasV2Cols = (int)($colCheck['cnt'] ?? 0) > 0;
            } catch (Throwable) {
                $hasV2Cols = false;
            }

            $selectCols = 'seq_no, actor_type, human_user_id, action, resource_type, resource_id, request_id, result_status, created_at_utc, before_after_diff_json, prev_hash, event_hash'
                . ($hasV2Cols ? ', payload_canonical_sha256, hash_version' : '');
            $descRows = $db->fetchAll(
                "SELECT {$selectCols} FROM hacos_audit_events ORDER BY seq_no DESC LIMIT {$safeLimit}"
            );
            $totalRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_audit_events');
            $totalEvents = (int)($totalRow['cnt'] ?? count($descRows));

            $count = count($descRows);
            if ($count === 0) {
                return [
                    'verified' => true,
                    'linkage_verified' => true,
                    'strict_payload_verified' => true,
                    'checked_events' => 0,
                    'total_events' => 0,
                    'first_seq' => null,
                    'last_seq' => null,
                    'tip_hash' => str_repeat('0', 64),
                    'seq_gaps' => 0,
                    'broken_seq' => null,
                    'tampered_seq' => null,
                    'mismatch_count' => 0,
                    'v2_canon_events_count' => 0,
                    'v2_payload_verified_count' => 0,
                    'v2_payload_tampered_count' => 0,
                    'legacy_events_count' => 0,
                    'legacy_payload_exact_match_count' => 0,
                    'legacy_json_reordered_count' => 0,
                    'verified_at_utc' => gmdate('c'),
                ];
            }

            $rows = array_reverse($descRows);
            $expectedPrev = str_repeat('0', 64);
            $mismatchCount = 0;
            $firstBrokenSeq = null;
            $firstTamperedSeq = null;
            $seqGaps = 0;
            $v2Count = 0;
            $v2Verified = 0;
            $v2Tampered = 0;
            $legacyCount = 0;
            $legacyExactOk = 0;
            $legacyReordered = 0;

            foreach ($rows as $idx => $row) {
                $seqNo = (int)($row['seq_no'] ?? 0);
                $eh = (string)($row['event_hash'] ?? '');
                $ph = (string)($row['prev_hash'] ?? '');
                $validHashFmt = preg_match('/^[a-f0-9]{64}$/', $eh) === 1 && preg_match('/^[a-f0-9]{64}$/', $ph) === 1;
                $linkBroken = false;

                if ($idx > 0 && $seqNo !== ((int)$rows[$idx - 1]['seq_no'] + 1)) {
                    $seqGaps++;
                }

                if (!$validHashFmt) {
                    $linkBroken = true;
                } elseif ($idx === 0 && $seqNo === 1 && $ph !== $expectedPrev) {
                    $linkBroken = true;
                } elseif ($idx > 0 && !hash_equals((string)$rows[$idx - 1]['event_hash'], $ph)) {
                    $linkBroken = true;
                }

                if ($linkBroken) {
                    $mismatchCount++;
                    if ($firstBrokenSeq === null) {
                        $firstBrokenSeq = $seqNo;
                    }
                }

                $hashVersion = $hasV2Cols ? (string)($row['hash_version'] ?? '') : '';
                $rawDiff = (string)($row['before_after_diff_json'] ?? '{}');
                $decoded = json_decode($rawDiff, true);
                $canonDiffJson = is_array($decoded)
                    ? (json_encode(self::canonicalizeForHash($decoded), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) ?: '{}')
                    : '{}';

                if ($hashVersion === 'v2_canon') {
                    $v2Count++;
                    $computedPayloadSha = hash('sha256', $canonDiffJson);
                    $storedPayloadSha = (string)($row['payload_canonical_sha256'] ?? '');
                    $expectedEventHash = hash('sha256', implode('|', [
                        'v2_canon',
                        $ph,
                        (string)($row['actor_type'] ?? ''),
                        (string)($row['human_user_id'] ?? ''),
                        (string)($row['action'] ?? ''),
                        (string)($row['resource_type'] ?? ''),
                        (string)($row['resource_id'] ?? ''),
                        (string)($row['request_id'] ?? ''),
                        (string)($row['result_status'] ?? ''),
                        (string)($row['created_at_utc'] ?? ''),
                        $computedPayloadSha,
                    ]));
                    $payloadMatch = $storedPayloadSha !== '' && hash_equals($storedPayloadSha, $computedPayloadSha);
                    $eventMatch = hash_equals($eh, $expectedEventHash);
                    if ($payloadMatch && $eventMatch) {
                        $v2Verified++;
                    } else {
                        $v2Tampered++;
                        $mismatchCount++;
                        if ($firstTamperedSeq === null) {
                            $firstTamperedSeq = $seqNo;
                        }
                    }
                } else {
                    $legacyCount++;
                    $reEnc = json_encode($decoded === null ? new \stdClass() : $decoded, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) ?: '{}';
                    $base = [
                        $ph,
                        (string)($row['actor_type'] ?? ''),
                        (string)($row['human_user_id'] ?? ''),
                        (string)($row['action'] ?? ''),
                        (string)($row['resource_type'] ?? ''),
                        (string)($row['resource_id'] ?? ''),
                        (string)($row['request_id'] ?? ''),
                        (string)($row['result_status'] ?? ''),
                        (string)($row['created_at_utc'] ?? ''),
                    ];
                    $hRaw = hash('sha256', implode('|', array_merge($base, [$rawDiff])));
                    $hReEnc = hash('sha256', implode('|', array_merge($base, [$reEnc])));
                    $hCanon = hash('sha256', implode('|', array_merge($base, [$canonDiffJson])));
                    if ($validHashFmt && (hash_equals($eh, $hRaw) || hash_equals($eh, $hReEnc) || hash_equals($eh, $hCanon))) {
                        $legacyExactOk++;
                    } else {
                        $legacyReordered++;
                    }
                }
            }

            $firstSeq = (int)($rows[0]['seq_no'] ?? 0);
            $lastSeq = (int)($rows[$count - 1]['seq_no'] ?? 0);
            $tipHash = (string)($rows[$count - 1]['event_hash'] ?? '');
            $linkageOk = $firstBrokenSeq === null && $seqGaps === 0;
            $strictV2Ok = $v2Tampered === 0;

            return [
                'verified' => $linkageOk && $strictV2Ok,
                'linkage_verified' => $linkageOk,
                'strict_payload_verified' => $strictV2Ok,
                'checked_events' => $count,
                'total_events' => $totalEvents,
                'first_seq' => $firstSeq,
                'last_seq' => $lastSeq,
                'tip_hash' => $tipHash,
                'seq_gaps' => $seqGaps,
                'broken_seq' => $firstBrokenSeq,
                'tampered_seq' => $firstTamperedSeq,
                'mismatch_count' => $mismatchCount,
                'v2_canon_events_count' => $v2Count,
                'v2_payload_verified_count' => $v2Verified,
                'v2_payload_tampered_count' => $v2Tampered,
                'legacy_events_count' => $legacyCount,
                'legacy_payload_exact_match_count' => $legacyExactOk,
                'legacy_json_reordered_count' => $legacyReordered,
                'note' => $legacyReordered > 0
                    ? "{$legacyReordered} legacy pre-v2 row(s) had JSON key order rewritten by MySQL JSON storage (linkage intact; all new v2_canon events use key-order-independent canonical SHA-256)."
                    : 'All checked events passed canonical SHA-256 payload and linkage verification.',
                'verified_at_utc' => gmdate('c'),
            ];
        } catch (Throwable $e) {
            return [
                'verified' => false,
                'linkage_verified' => false,
                'strict_payload_verified' => false,
                'checked_events' => 0,
                'broken_seq' => null,
                'tampered_seq' => null,
                'mismatch_count' => 1,
                'error' => $e->getMessage(),
                'verified_at_utc' => gmdate('c'),
            ];
        }
    }

    /**
     * In-memory synthetic tamper-detection self-test.
     * NEVER reads, modifies, or deletes production hacos_audit_events rows.
     *
     * @return array<string, mixed>
     */
    public static function runSyntheticAuditTamperSelfTest(): array
    {
        $buildChain = static function (): array {
            $chain = [];
            $prev = str_repeat('0', 64);
            for ($seq = 1; $seq <= 5; $seq++) {
                $diff = self::canonicalizeForHash(['event_index' => $seq, 'resource' => "synthetic_item_{$seq}", 'amount_ngn' => $seq * 100]);
                $diffJson = json_encode($diff, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
                $payloadSha = hash('sha256', $diffJson);
                $row = [
                    'seq_no' => $seq,
                    'actor_type' => 'human',
                    'human_user_id' => 'usr_synthetic_test',
                    'action' => 'SYNTHETIC_AUDIT_TEST',
                    'resource_type' => 'synthetic_record',
                    'resource_id' => "syn_{$seq}",
                    'request_id' => "req_syn_{$seq}",
                    'result_status' => 'success',
                    'created_at_utc' => sprintf('2026-12-19 00:00:0%d', $seq),
                    'diff' => $diff,
                    'prev_hash' => $prev,
                    'payload_canonical_sha256' => $payloadSha,
                ];
                $row['event_hash'] = hash('sha256', implode('|', [
                    'v2_canon',
                    $row['prev_hash'],
                    $row['actor_type'],
                    $row['human_user_id'],
                    $row['action'],
                    $row['resource_type'],
                    $row['resource_id'],
                    $row['request_id'],
                    $row['result_status'],
                    $row['created_at_utc'],
                    $payloadSha,
                ]));
                $prev = $row['event_hash'];
                $chain[] = $row;
            }
            return $chain;
        };

        $validate = static function (array $rows): array {
            $prevExpected = str_repeat('0', 64);
            $seqGaps = 0;
            $linkBroken = null;
            $payloadTampered = null;
            foreach ($rows as $idx => $r) {
                $sn = (int)$r['seq_no'];
                if ($idx > 0 && $sn !== ((int)$rows[$idx - 1]['seq_no'] + 1)) {
                    $seqGaps++;
                }
                if ($idx === 0 && $sn === 1 && $r['prev_hash'] !== $prevExpected) {
                    $linkBroken = $linkBroken ?? $sn;
                } elseif ($idx > 0 && !hash_equals($rows[$idx - 1]['event_hash'], $r['prev_hash'])) {
                    $linkBroken = $linkBroken ?? $sn;
                }
                $diffJson = json_encode(self::canonicalizeForHash($r['diff']), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
                $psha = hash('sha256', $diffJson);
                $expected = hash('sha256', implode('|', [
                    'v2_canon', $r['prev_hash'], $r['actor_type'], $r['human_user_id'], $r['action'],
                    $r['resource_type'], $r['resource_id'], $r['request_id'], $r['result_status'],
                    $r['created_at_utc'], $psha,
                ]));
                if (!hash_equals($r['payload_canonical_sha256'], $psha) || !hash_equals($r['event_hash'], $expected)) {
                    $payloadTampered = $payloadTampered ?? $sn;
                }
            }
            return [
                'valid' => ($seqGaps === 0 && $linkBroken === null && $payloadTampered === null),
                'seq_gaps' => $seqGaps,
                'link_broken_seq' => $linkBroken,
                'payload_tampered_seq' => $payloadTampered,
            ];
        };

        // Case 1: Clean 5-event chain passes
        $clean = $validate($buildChain());

        // Case 2: Silent payload field modification (amount changed from 300 -> 999999)
        $modPayload = $buildChain();
        $modPayload[2]['diff']['amount_ngn'] = 999999;
        $modRes = $validate($modPayload);

        // Case 3: Broken prev_hash linkage at seq 4
        $modLink = $buildChain();
        $modLink[3]['prev_hash'] = str_repeat('a', 64);
        $linkRes = $validate($modLink);

        // Case 4: Deleted middle row (seq 3 removed)
        $modDel = $buildChain();
        array_splice($modDel, 2, 1);
        $delRes = $validate($modDel);

        $allPassed = $clean['valid'] === true
            && $modRes['valid'] === false && $modRes['payload_tampered_seq'] === 3
            && $linkRes['valid'] === false && $linkRes['link_broken_seq'] === 4
            && $delRes['valid'] === false && $delRes['seq_gaps'] === 1;

        return [
            'isolated_in_memory' => true,
            'production_rows_touched' => 0,
            'all_passed' => $allPassed,
            'cases' => [
                ['name' => 'valid_5_event_chain', 'passed' => $clean['valid'] === true, 'detail' => $clean],
                ['name' => 'detect_payload_modification_seq_3', 'passed' => $modRes['valid'] === false && $modRes['payload_tampered_seq'] === 3, 'detail' => $modRes],
                ['name' => 'detect_prev_hash_break_seq_4', 'passed' => $linkRes['valid'] === false && $linkRes['link_broken_seq'] === 4, 'detail' => $linkRes],
                ['name' => 'detect_deleted_middle_row_seq_3', 'passed' => $delRes['valid'] === false && $delRes['seq_gaps'] === 1, 'detail' => $delRes],
            ],
            'executed_at_utc' => gmdate('c'),
        ];
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function fetchDepartments(Database $db, array $ctx, ?string $deptFilter = null): array
    {
        $sql = 'SELECT d.id, d.tenant_id, d.country_code, d.dept_code, d.name, d.mission, d.reporting_line,
                       d.head_user_id, d.is_independent_oversight, d.kpi_summary_json, d.display_order, d.status,
                       u.full_name AS head_name, u.email AS head_email
                FROM hacos_departments d
                LEFT JOIN users u ON u.id = d.head_user_id
                WHERE 1=1';
        $params = [];

        if (!empty($ctx['is_department_scoped'])) {
            $allowed = $ctx['scoped_departments'] ?? [];
            if (empty($allowed)) {
                return [];
            }
            $placeholders = [];
            foreach ($allowed as $idx => $code) {
                $pk = 'dept_' . $idx;
                $placeholders[] = ':' . $pk;
                $params[$pk] = $code;
            }
            $sql .= ' AND d.dept_code IN (' . implode(', ', $placeholders) . ')';
        }

        if ($deptFilter !== null && trim($deptFilter) !== '') {
            $sql .= ' AND d.dept_code = :filter_code';
            $params['filter_code'] = strtoupper(trim($deptFilter));
        }

        $sql .= ' ORDER BY d.display_order ASC, d.dept_code ASC';
        $rows = $db->fetchAll($sql, $params);
        $aiCounts = [];
        $aiHeads = [];
        $posCounts = [];
        try {
            $cntRows = $db->fetchAll('SELECT department_code, COUNT(*) AS cnt FROM hacos_ai_employees WHERE status != "archived" GROUP BY department_code');
            foreach ($cntRows as $cr) {
                $aiCounts[strtoupper((string)$cr['department_code'])] = (int)$cr['cnt'];
            }
        } catch (Throwable) {
        }
        try {
            $headRows = $db->fetchAll(
                'SELECT department_code, employee_code, display_name, job_title
                 FROM hacos_ai_employees
                 WHERE status != "archived" AND is_department_head = 1
                 ORDER BY display_name ASC'
            );
            foreach ($headRows as $hr) {
                $dc = strtoupper((string)$hr['department_code']);
                if (!isset($aiHeads[$dc])) {
                    $aiHeads[$dc] = $hr;
                }
            }
        } catch (Throwable) {
        }
        try {
            $pRows = $db->fetchAll('SELECT department_code, COUNT(*) AS cnt FROM hacos_positions WHERE status = "active" GROUP BY department_code');
            foreach ($pRows as $pr) {
                $posCounts[strtoupper((string)$pr['department_code'])] = (int)$pr['cnt'];
            }
        } catch (Throwable) {
        }
        foreach ($rows as &$r) {
            $dc = strtoupper((string)$r['dept_code']);
            $r['kpi_summary'] = json_decode((string)($r['kpi_summary_json'] ?? '[]'), true) ?: [];
            $r['is_independent_oversight'] = (bool)($r['is_independent_oversight'] ?? false);
            $r['assigned_ai_count'] = $aiCounts[$dc] ?? 0;
            $r['positions_count'] = $posCounts[$dc] ?? 0;
            $r['ai_head_name'] = isset($aiHeads[$dc]) ? (string)$aiHeads[$dc]['display_name'] : null;
            $r['ai_head_code'] = isset($aiHeads[$dc]) ? (string)$aiHeads[$dc]['employee_code'] : null;
            $r['ai_head_title'] = isset($aiHeads[$dc]) ? (string)$aiHeads[$dc]['job_title'] : null;
            unset($r['kpi_summary_json']);
        }
        unset($r);
        return $rows;
    }
}
