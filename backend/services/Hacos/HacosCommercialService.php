<?php
/**
 * @file HacosCommercialService.php
 * HACOS Phase F/G — Live Provider Catalogue Sync, Immutable Cost Snapshots,
 * Guided Internal Staff/Department/AI Model Assignments, Commercial Customer Pricing Engine,
 * Owner/CEO Commercialization Safeguard Gate (with Standalone Runware Resale Lock),
 * Customer API Accounts, SHA-256 Hashed Keys & Idempotent Usage/Billing Ledger.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\WalletService;
use RuntimeException;
use Throwable;

class HacosCommercialService
{
    public const ASSIGNMENT_WORKFLOW_STEPS = [
        'catalogue',
        'model_selected',
        'department_assigned',
        'employee_assigned',
        'budget_configured',
        'activated',
    ];

    public const TEN_STEP_WORKFLOW_STAGES = [
        'provider_ready',
        'catalogue_synced',
        'model_discovered',
        'schema_inspected',
        'cost_verified',
        'department_assigned',
        'employee_assigned',
        'ai_employee_assigned',
        'budget_configured',
        'activated',
    ];

    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.view', $db, $request);

        $authGate = self::getAuthorizationGate($db);
        $providers = HacosAiProviderService::listProviders($db, $ctx, $request);
        $models = HacosAiProviderService::listModels($db, $ctx, $request);

        $costSnapshots = $db->fetchAll(
            'SELECT s.*, m.display_name AS model_name, m.provider_model_id, p.provider_code
             FROM hacos_provider_cost_snapshots s
             LEFT JOIN hacos_ai_models m ON m.id = s.model_id
             LEFT JOIN hacos_ai_providers p ON p.id = s.provider_id
             ORDER BY s.created_at DESC, s.version_number DESC
             LIMIT 100'
        );
        foreach ($costSnapshots as &$cs) {
            $cs['version_number'] = (int)$cs['version_number'];
            $cs['input_cost_usd'] = (float)$cs['input_cost_usd'];
            $cs['output_cost_usd'] = (float)$cs['output_cost_usd'];
            $cs['unit_cost_usd'] = (float)$cs['unit_cost_usd'];
            $cs['pricing_verified'] = (bool)$cs['pricing_verified'];
            $cs['schema_pricing_rules'] = json_decode((string)($cs['schema_pricing_rules_json'] ?? 'null'), true);
            unset($cs['schema_pricing_rules_json']);
        }
        unset($cs);

        $staffAssignments = self::listStaffAssignments($db);
        $services = self::listCommercialServices($db);
        $pricingVersions = $db->fetchAll(
            'SELECT v.*, s.service_code, s.service_name
             FROM hacos_commercial_pricing_versions v
             LEFT JOIN hacos_commercial_services s ON s.id = v.service_id
             ORDER BY v.created_at DESC, v.version_number DESC
             LIMIT 120'
        );
        foreach ($pricingVersions as &$pv) {
            $pv['version_number'] = (int)$pv['version_number'];
            $pv['internal_provider_cost_usd'] = (float)$pv['internal_provider_cost_usd'];
            $pv['customer_price_usd'] = (float)$pv['customer_price_usd'];
            $pv['customer_price_ngn'] = (float)$pv['customer_price_ngn'];
            $pv['min_charge_usd'] = (float)$pv['min_charge_usd'];
            $pv['usage_allowance'] = (int)$pv['usage_allowance'];
            $pv['usage_limit'] = $pv['usage_limit'] !== null ? (int)$pv['usage_limit'] : null;
        }
        unset($pv);

        $overrides = $db->fetchAll(
            'SELECT o.*, u.full_name AS customer_name, u.email AS customer_email,
                    s.service_code, s.service_name
             FROM hacos_commercial_customer_overrides o
             LEFT JOIN users u ON u.id = o.user_id
             LEFT JOIN hacos_commercial_services s ON s.id = o.service_id
             ORDER BY o.updated_at DESC
             LIMIT 100'
        );
        foreach ($overrides as &$ov) {
            $ov['custom_price_usd'] = $ov['custom_price_usd'] !== null ? (float)$ov['custom_price_usd'] : null;
            $ov['custom_price_ngn'] = $ov['custom_price_ngn'] !== null ? (float)$ov['custom_price_ngn'] : null;
            $ov['custom_min_charge_usd'] = $ov['custom_min_charge_usd'] !== null ? (float)$ov['custom_min_charge_usd'] : null;
            $ov['custom_usage_allowance'] = $ov['custom_usage_allowance'] !== null ? (int)$ov['custom_usage_allowance'] : null;
            $ov['custom_usage_limit'] = $ov['custom_usage_limit'] !== null ? (int)$ov['custom_usage_limit'] : null;
            $ov['discount_pct'] = (float)$ov['discount_pct'];
        }
        unset($ov);

        $apiAccounts = $db->fetchAll(
            'SELECT a.*, u.full_name AS customer_name, u.email AS customer_email, u.wallet_balance AS user_wallet_balance
             FROM hacos_customer_api_accounts a
             LEFT JOIN users u ON u.id = a.user_id
             ORDER BY a.created_at DESC
             LIMIT 100'
        );
        foreach ($apiAccounts as &$acc) {
            $acc['allowed_service_codes'] = json_decode((string)($acc['allowed_service_codes_json'] ?? '[]'), true) ?: [];
            $acc['rpm_limit'] = (int)$acc['rpm_limit'];
            $acc['daily_request_limit'] = (int)$acc['daily_request_limit'];
            $acc['monthly_request_limit'] = (int)$acc['monthly_request_limit'];
            $acc['monthly_spend_cap_ngn'] = (float)$acc['monthly_spend_cap_ngn'];
            $acc['user_wallet_balance'] = (float)($acc['user_wallet_balance'] ?? 0);
            unset($acc['allowed_service_codes_json']);
        }
        unset($acc);

        // NEVER select key_hash in overview responses
        $apiKeys = $db->fetchAll(
            'SELECT k.id, k.api_account_id, k.user_id, k.key_label, k.key_prefix, k.secret_masked,
                    k.allowed_service_codes_json, k.rpm_limit_override, k.status, k.last_used_at,
                    k.expires_at, k.revoked_at, k.created_at,
                    a.account_code, u.email AS customer_email
             FROM hacos_customer_api_keys k
             LEFT JOIN hacos_customer_api_accounts a ON a.id = k.api_account_id
             LEFT JOIN users u ON u.id = k.user_id
             ORDER BY k.created_at DESC
             LIMIT 120'
        );
        foreach ($apiKeys as &$ak) {
            $ak['allowed_service_codes'] = json_decode((string)($ak['allowed_service_codes_json'] ?? 'null'), true);
            $ak['rpm_limit_override'] = $ak['rpm_limit_override'] !== null ? (int)$ak['rpm_limit_override'] : null;
            unset($ak['allowed_service_codes_json']);
        }
        unset($ak);

        $usageLogs = $db->fetchAll(
            'SELECT l.*, u.full_name AS customer_name, u.email AS customer_email,
                    a.account_code, s.service_code, s.service_name,
                    p.provider_code, m.display_name AS model_name
             FROM hacos_customer_api_usage_logs l
             LEFT JOIN users u ON u.id = l.user_id
             LEFT JOIN hacos_customer_api_accounts a ON a.id = l.api_account_id
             LEFT JOIN hacos_commercial_services s ON s.id = l.service_id
             LEFT JOIN hacos_ai_providers p ON p.id = l.provider_id
             LEFT JOIN hacos_ai_models m ON m.id = l.model_id
             ORDER BY l.created_at DESC
             LIMIT 100'
        );
        foreach ($usageLogs as &$ul) {
            $ul['units_consumed'] = (int)$ul['units_consumed'];
            $ul['internal_provider_cost_usd'] = (float)$ul['internal_provider_cost_usd'];
            $ul['customer_selling_price_usd'] = (float)$ul['customer_selling_price_usd'];
            $ul['customer_charged_amount_ngn'] = (float)$ul['customer_charged_amount_ngn'];
            $ul['actual_provider_cost_usd'] = $ul['actual_provider_cost_usd'] !== null ? (float)$ul['actual_provider_cost_usd'] : null;
            $ul['gross_margin_usd'] = (float)$ul['gross_margin_usd'];
        }
        unset($ul);

        $departments = $db->fetchAll('SELECT dept_code, name, status FROM hacos_departments ORDER BY display_order ASC');
        $roles = $db->fetchAll('SELECT role_slug, display_name, actor_class FROM hacos_employee_roles ORDER BY hierarchy_rank ASC');
        $consoleUsers = $db->fetchAll(
            'SELECT id, full_name, email, role, status
             FROM users
             WHERE role IN ("superadmin", "admin", "manager", "auditor", "developer", "reviewer")
               AND status = "active"
             ORDER BY full_name ASC
             LIMIT 100'
        );
        $aiEmployees = $db->fetchAll(
            'SELECT id, employee_code, display_name, department_code, status
             FROM hacos_ai_employees
             ORDER BY display_name ASC
             LIMIT 100'
        );
        $customerUsers = $db->fetchAll(
            'SELECT id, full_name, email, role, status, wallet_balance
             FROM users
             WHERE status = "active"
             ORDER BY created_at DESC
             LIMIT 100'
        );
        foreach ($customerUsers as &$cu) {
            $cu['wallet_balance'] = (float)($cu['wallet_balance'] ?? 0);
        }
        unset($cu);

        return [
            'authorizations' => $authGate,
            'prerequisites' => self::evaluateCommercialPrerequisites($db, $authGate),
            'providers' => $providers,
            'models' => $models,
            'cost_snapshots' => $costSnapshots,
            'staff_assignments' => $staffAssignments,
            'services' => $services,
            'pricing_versions' => $pricingVersions,
            'customer_overrides' => $overrides,
            'api_accounts' => $apiAccounts,
            'api_keys' => $apiKeys,
            'usage_logs' => $usageLogs,
            'reference_lists' => [
                'departments' => $departments,
                'roles' => $roles,
                'console_users' => $consoleUsers,
                'ai_employees' => $aiEmployees,
                'customer_users' => $customerUsers,
                'workflow_steps' => self::ASSIGNMENT_WORKFLOW_STEPS,
                'workflow_stages' => self::TEN_STEP_WORKFLOW_STAGES,
            ],
        ];
    }

    /**
     * Evaluate live DB & governance prerequisites for customer API access, live wallet billing, and Runware unlock.
     *
     * @param array<string, mixed>|null $candidateGate
     * @param array<string, mixed>|null $candidateFlags
     * @return array<string, mixed>
     */
    public static function evaluateCommercialPrerequisites(Database $db, ?array $candidateGate = null, ?array $candidateFlags = null): array
    {
        $flags = $candidateFlags ?? HacosFeatureFlagService::getFlags($db);
        $gate = $candidateGate ?? self::getAuthorizationGate($db);
        $masterOn = !empty($flags['hacos_master_enabled']);
        $commSubOn = !empty($flags['subsections']['commercial_admin']);

        $exposedEndpointsCount = 0;
        $activeServicesCount = 0;
        $pricedPlansOrServicesCount = 0;
        try {
            $r = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_public_api_endpoints WHERE is_enabled = 1 AND is_runware_derived = 0');
            $exposedEndpointsCount = (int)($r['cnt'] ?? 0);
        } catch (Throwable) {
        }
        try {
            $r = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_commercial_services WHERE availability_status = "available"');
            $activeServicesCount = (int)($r['cnt'] ?? 0);
            $r2 = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_commercial_services WHERE availability_status = "available" AND customer_price_ngn > 0');
            $pricedPlansOrServicesCount += (int)($r2['cnt'] ?? 0);
        } catch (Throwable) {
        }
        try {
            $r = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_billing_plans WHERE is_active = 1');
            $pricedPlansOrServicesCount += (int)($r['cnt'] ?? 0);
        } catch (Throwable) {
        }

        $apiChecks = [
            ['key' => 'master_enabled', 'label' => 'HACOS Master Kill Switch is ON', 'met' => $masterOn],
            ['key' => 'commercial_admin_subsection', 'label' => 'Commercial Admin subsection is active', 'met' => $commSubOn],
            ['key' => 'exposed_endpoints_ready', 'label' => "Public API endpoints or commercial services configured ({$exposedEndpointsCount} endpoints, {$activeServicesCount} services)", 'met' => ($exposedEndpointsCount >= 1 || $activeServicesCount >= 1)],
        ];
        $apiMissing = array_values(array_map(fn($c) => $c['label'], array_filter($apiChecks, fn($c) => !$c['met'])));

        $custApiReady = !empty($gate['customer_api_access_enabled']);
        $billingChecks = [
            ['key' => 'master_enabled', 'label' => 'HACOS Master Kill Switch is ON', 'met' => $masterOn],
            ['key' => 'customer_api_access_enabled', 'label' => 'Customer API Access gate is enabled', 'met' => $custApiReady],
            ['key' => 'billing_tariffs_configured', 'label' => "Active billing plans or non-zero NGN tariffs exist ({$pricedPlansOrServicesCount} ready)", 'met' => $pricedPlansOrServicesCount >= 1],
        ];
        $billingMissing = array_values(array_map(fn($c) => $c['label'], array_filter($billingChecks, fn($c) => !$c['met'])));

        $permRef = trim((string)($gate['written_permission_reference'] ?? ''));
        $rwChecks = [
            ['key' => 'written_permission_verified', 'label' => 'Runware written consent verified by owner', 'met' => !empty($gate['runware_written_permission_verified'])],
            ['key' => 'permission_reference_valid', 'label' => 'Written permission contract/reference ID (>= 8 chars)', 'met' => strlen($permRef) >= 8],
        ];
        $rwMissing = array_values(array_map(fn($c) => $c['label'], array_filter($rwChecks, fn($c) => !$c['met'])));

        return [
            'customer_api_access_enabled' => [
                'ready' => count($apiMissing) === 0,
                'checks' => $apiChecks,
                'missing' => $apiMissing,
            ],
            'live_wallet_billing_enabled' => [
                'ready' => count($billingMissing) === 0,
                'checks' => $billingChecks,
                'missing' => $billingMissing,
            ],
            'runware_standalone_api_blocked' => [
                'unlock_ready' => count($rwMissing) === 0,
                'ready' => count($rwMissing) === 0,
                'checks' => $rwChecks,
                'missing' => $rwMissing,
            ],
        ];
    }

    public static function getAuthorizationGate(Database $db): array
    {
        $row = $db->fetchOne(
            'SELECT a.*, u.full_name AS approved_by_ceo_name, u.email AS approved_by_ceo_email
             FROM hacos_commercial_authorizations a
             LEFT JOIN users u ON u.id = a.approved_by_ceo_user_id
             WHERE a.policy_key = "commercial_api_gate"
             LIMIT 1'
        );
        if (!$row) {
            return [
                'id' => 'hcauth_default_gate',
                'policy_key' => 'commercial_api_gate',
                'customer_api_access_enabled' => false,
                'live_wallet_billing_enabled' => false,
                'runware_standalone_api_blocked' => true,
                'runware_written_permission_verified' => false,
                'written_permission_reference' => null,
                'terms_review_notes' => 'Commercialization gate initialized with default fail-closed locks.',
                'approved_by_ceo_user_id' => null,
                'approved_by_ceo_name' => null,
                'approved_at' => null,
            ];
        }
        $row['customer_api_access_enabled'] = (bool)$row['customer_api_access_enabled'];
        $row['live_wallet_billing_enabled'] = (bool)$row['live_wallet_billing_enabled'];
        $row['runware_standalone_api_blocked'] = (bool)$row['runware_standalone_api_blocked'];
        $row['runware_written_permission_verified'] = (bool)$row['runware_written_permission_verified'];
        return $row;
    }

    public static function updateAuthorizations(Database $db, array $ctx, array $payload, Request $request): array
    {
        // Only the Primary Super Admin CEO may alter commercialization authorization or standalone resale gates
        HacosPermissionService::requireCeo($ctx, $db, $request, 'commercial_authorization_gate', true);

        $previous = self::getAuthorizationGate($db);
        $customerApiEnabled = array_key_exists('customer_api_access_enabled', $payload)
            ? !empty($payload['customer_api_access_enabled'])
            : (bool)$previous['customer_api_access_enabled'];
        $liveWalletBilling = array_key_exists('live_wallet_billing_enabled', $payload)
            ? !empty($payload['live_wallet_billing_enabled'])
            : (bool)$previous['live_wallet_billing_enabled'];
        $runwareBlocked = array_key_exists('runware_standalone_api_blocked', $payload)
            ? !empty($payload['runware_standalone_api_blocked'])
            : (bool)$previous['runware_standalone_api_blocked'];
        $runwarePermissionVerified = array_key_exists('runware_written_permission_verified', $payload)
            ? !empty($payload['runware_written_permission_verified'])
            : (bool)$previous['runware_written_permission_verified'];
        $permissionRef = mb_substr(trim((string)($payload['written_permission_reference'] ?? ($previous['written_permission_reference'] ?? ''))), 0, 160);
        $termsNotes = trim((string)($payload['terms_review_notes'] ?? ($previous['terms_review_notes'] ?? '')));

        if (!$runwareBlocked) {
            if (!$runwarePermissionVerified || strlen($permissionRef) < 8) {
                HacosFoundationService::appendAuditEvent(
                    $db,
                    $ctx['user'],
                    'HACOS_RUNWARE_RESALE_UNLOCK_BLOCKED',
                    'commercial_authorization',
                    'commercial_api_gate',
                    ['runware_written_permission_verified' => $runwarePermissionVerified, 'has_ref' => $permissionRef !== ''],
                    'blocked',
                    $request
                );
                Response::error(
                    'Standalone Runware API resale remains strictly locked until written Runware owner consent is verified with a valid reference ID (min 8 characters).',
                    422,
                    ['runware_standalone_api_blocked' => true],
                    'RUNWARE_RESALE_LOCK_ENFORCED'
                );
            }
        }

        $candidateGate = [
            'customer_api_access_enabled' => $customerApiEnabled,
            'live_wallet_billing_enabled' => $liveWalletBilling,
            'runware_standalone_api_blocked' => $runwareBlocked,
            'runware_written_permission_verified' => $runwarePermissionVerified,
            'written_permission_reference' => $permissionRef,
        ];
        $prereqs = self::evaluateCommercialPrerequisites($db, $candidateGate);

        if ($customerApiEnabled && empty($previous['customer_api_access_enabled']) && empty($prereqs['customer_api_access_enabled']['ready'])) {
            $missing = $prereqs['customer_api_access_enabled']['missing'] ?? [];
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_COMMERCIAL_PREREQ_BLOCKED',
                'commercial_authorization',
                'customer_api_access_enabled',
                ['missing' => $missing],
                'blocked',
                $request
            );
            Response::error(
                'Cannot enable Customer API Access because required prerequisites are not met: ' . implode('; ', $missing),
                422,
                ['field' => 'customer_api_access_enabled', 'missing_prerequisites' => $missing],
                'PREREQUISITE_NOT_SATISFIED'
            );
        }

        if ($liveWalletBilling && !$customerApiEnabled) {
            Response::error('Enable Customer API Access before enabling live wallet billing.', 422, ['field' => 'live_wallet_billing_enabled'], 'PREREQUISITE_NOT_SATISFIED');
        }

        if ($liveWalletBilling && empty($previous['live_wallet_billing_enabled']) && empty($prereqs['live_wallet_billing_enabled']['ready'])) {
            $missing = $prereqs['live_wallet_billing_enabled']['missing'] ?? [];
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_COMMERCIAL_PREREQ_BLOCKED',
                'commercial_authorization',
                'live_wallet_billing_enabled',
                ['missing' => $missing],
                'blocked',
                $request
            );
            Response::error(
                'Cannot enable Live Wallet Billing because required prerequisites are not met: ' . implode('; ', $missing),
                422,
                ['field' => 'live_wallet_billing_enabled', 'missing_prerequisites' => $missing],
                'PREREQUISITE_NOT_SATISFIED'
            );
        }

        $db->execute(
            'INSERT INTO hacos_commercial_authorizations
             (id, policy_key, customer_api_access_enabled, live_wallet_billing_enabled, runware_standalone_api_blocked,
              runware_written_permission_verified, written_permission_reference, terms_review_notes, approved_by_ceo_user_id, approved_at)
             VALUES
             ("hcauth_default_gate", "commercial_api_gate", :cae, :lwb, :rsb, :rwp, :ref, :notes, :ceo, NOW())
             ON DUPLICATE KEY UPDATE
              customer_api_access_enabled = :cae2,
              live_wallet_billing_enabled = :lwb2,
              runware_standalone_api_blocked = :rsb2,
              runware_written_permission_verified = :rwp2,
              written_permission_reference = :ref2,
              terms_review_notes = :notes2,
              approved_by_ceo_user_id = :ceo2,
              approved_at = NOW()',
            [
                'cae' => $customerApiEnabled ? 1 : 0,
                'lwb' => $liveWalletBilling ? 1 : 0,
                'rsb' => $runwareBlocked ? 1 : 0,
                'rwp' => $runwarePermissionVerified ? 1 : 0,
                'ref' => $permissionRef !== '' ? $permissionRef : null,
                'notes' => $termsNotes !== '' ? $termsNotes : null,
                'ceo' => $ctx['user_id'],
                'cae2' => $customerApiEnabled ? 1 : 0,
                'lwb2' => $liveWalletBilling ? 1 : 0,
                'rsb2' => $runwareBlocked ? 1 : 0,
                'rwp2' => $runwarePermissionVerified ? 1 : 0,
                'ref2' => $permissionRef !== '' ? $permissionRef : null,
                'notes2' => $termsNotes !== '' ? $termsNotes : null,
                'ceo2' => $ctx['user_id'],
            ]
        );

        $updated = self::getAuthorizationGate($db);
        $diff = \HambakTech\Services\AdminAuditService::buildDiff($previous, $updated, [
            'customer_api_access_enabled',
            'live_wallet_billing_enabled',
            'runware_standalone_api_blocked',
            'runware_written_permission_verified',
        ]);
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_COMMERCIAL_AUTH_UPDATED',
            'commercial_authorization',
            'commercial_api_gate',
            $diff,
            'success',
            $request
        );
        \HambakTech\Services\AdminAuditService::record(
            $db,
            $ctx['user'],
            'HACOS_COMMERCIAL_AUTH_UPDATED',
            'hacos_commercial_authorizations',
            'commercial_api_gate',
            $diff,
            'success',
            $request
        );

        return $updated;
    }

    /**
     * Live Provider Catalogue Sync (Runware modelSearch when live key is stored, or truthful provider audit).
     * Never invents fake models or fake unverified costs.
     */
    public static function syncProviderCatalogue(Database $db, array $ctx, string $providerId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $provider = $db->fetchOne('SELECT * FROM hacos_ai_providers WHERE id = :id LIMIT 1', ['id' => $providerId]);
        if (!$provider) {
            Response::notFound('AI Provider not found.');
        }

        HacosAiProviderService::assertSafeProviderUrl((string)$provider['base_url']);
        $vendorType = strtolower((string)($provider['vendor_type'] ?? 'custom_http'));
        $apiKey = AiProviderGateway::resolveProviderSecret($provider);

        $syncedModels = [];
        $discoveredItems = [];
        $syncMessage = '';
        $syncSource = $vendorType . '_live_check';
        $page = max(1, (int)($payload['page'] ?? 1));
        $limit = max(1, min(50, (int)($payload['limit'] ?? 20)));
        $offset = isset($payload['offset']) ? max(0, (int)$payload['offset']) : (($page - 1) * $limit);
        $totalResults = 0;

        if ($vendorType === 'runware') {
            if ($apiKey === null || $apiKey === '') {
                return [
                    'synced' => false,
                    'provider_code' => $provider['provider_code'],
                    'synced_count' => 0,
                    'models' => [],
                    'page' => $page,
                    'limit' => $limit,
                    'offset' => $offset,
                    'total_results' => 0,
                    'message' => 'Runware provider API key is not configured yet. Store an encrypted Runware key under AI Providers to pull live modelSearch entries.',
                ];
            }

            $search = trim((string)($payload['search'] ?? ''));
            $categoryFilter = strtolower(trim((string)($payload['category'] ?? '')));
            $taskUuid = self::generateUuidV4();
            $reqPayload = [
                'taskType' => 'modelSearch',
                'taskUUID' => $taskUuid,
                'limit' => $limit,
                'offset' => $offset,
            ];
            if ($search !== '') {
                $reqPayload['search'] = $search;
            } elseif ($categoryFilter === '') {
                $reqPayload['search'] = 'flux';
            }
            if ($categoryFilter !== '' && in_array($categoryFilter, ['checkpoint', 'video', 'lora', 'controlnet', 'vae', 'lycoris', 'embeddings', 'audio', 'text'], true)) {
                $reqPayload['category'] = $categoryFilter;
            }
            $reqBody = json_encode([$reqPayload], JSON_UNESCAPED_SLASHES);

            try {
                HacosAiProviderService::validateSafeProviderUrl((string)$provider['base_url'], true);
            } catch (\InvalidArgumentException $e) {
                Response::error($e->getMessage(), 422, null, 'SSRF_BLOCKED');
            }

            $ch = curl_init((string)$provider['base_url']);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => $reqBody,
                CURLOPT_HTTPHEADER => [
                    'Accept: application/json',
                    'Content-Type: application/json',
                    'Authorization: Bearer ' . $apiKey,
                ],
                CURLOPT_TIMEOUT => min(20, max(5, (int)($provider['timeout_sec'] ?? 15))),
                CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
            ]);
            $raw = curl_exec($ch);
            $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $errno = curl_errno($ch);
            curl_close($ch);

            $decoded = is_string($raw) ? json_decode($raw, true) : null;
            if ($errno !== 0 || $httpCode < 200 || $httpCode >= 300 || !is_array($decoded) || !empty($decoded['errors'])) {
                $errDetail = is_array($decoded['errors'][0] ?? null)
                    ? (string)($decoded['errors'][0]['message'] ?? "HTTP {$httpCode}")
                    : "Runware HTTP {$httpCode} (curl errno {$errno})";
                return [
                    'synced' => false,
                    'provider_code' => $provider['provider_code'],
                    'synced_count' => 0,
                    'models' => [],
                    'page' => $page,
                    'limit' => $limit,
                    'offset' => $offset,
                    'total_results' => 0,
                    'message' => 'Live Runware catalogue sync returned an error without inventing data: ' . mb_substr($errDetail, 0, 180),
                ];
            }

            $results = $decoded['data'][0]['results'] ?? ($decoded['data'] ?? []);
            if (!is_array($results)) {
                $results = [];
            }
            $totalResults = (int)($decoded['data'][0]['totalResults'] ?? count($results));

            $syncSource = 'runware_model_search_api';
            foreach ($results as $item) {
                if (!is_array($item) || empty($item['air'])) {
                    continue;
                }
                $airId = mb_substr(trim((string)$item['air']), 0, 120);
                $name = mb_substr(trim((string)($item['name'] ?? $airId)), 0, 150);
                $cat = self::mapRunwareCategory((string)($item['category'] ?? ($item['type'] ?? 'image')));
                $schema = [
                    'air' => $airId,
                    'architecture' => $item['architecture'] ?? null,
                    'type' => $item['type'] ?? null,
                    'category' => $item['category'] ?? null,
                    'default_width' => $item['defaultWidth'] ?? null,
                    'default_height' => $item['defaultHeight'] ?? null,
                    'default_steps' => $item['defaultSteps'] ?? null,
                    'default_cfg' => $item['defaultCFG'] ?? null,
                    'tags' => $item['tags'] ?? [],
                ];
                $params = array_values(array_filter(array_keys(array_filter([
                    'positivePrompt' => true,
                    'width' => $cat === 'image' || $cat === 'video',
                    'height' => $cat === 'image' || $cat === 'video',
                    'steps' => isset($item['defaultSteps']),
                    'CFGScale' => isset($item['defaultCFG']),
                    'seed' => $cat === 'image',
                    'includeCost' => true,
                ]))));
                $discoveryMeta = [
                    'air' => $airId,
                    'source' => $syncSource,
                    'architecture' => $item['architecture'] ?? null,
                    'raw_category' => $item['category'] ?? null,
                    'raw_type' => $item['type'] ?? null,
                    'hero_image' => $item['heroImage'] ?? null,
                    'synced_at' => gmdate('c'),
                ];

                $existing = $db->fetchOne(
                    'SELECT id FROM hacos_ai_models WHERE provider_id = :pid AND provider_model_id = :pmid LIMIT 1',
                    ['pid' => $providerId, 'pmid' => $airId]
                );
                if ($existing) {
                    $db->execute(
                        'UPDATE hacos_ai_models
                         SET display_name = :dn, model_schema_json = :ms, supported_parameters_json = :sp,
                             last_synced_at = NOW(), provider_sync_source = :src, discovery_metadata_json = :dm
                         WHERE id = :id',
                        [
                            'dn' => $name,
                            'ms' => json_encode($schema),
                            'sp' => json_encode($params),
                            'src' => $syncSource,
                            'dm' => json_encode($discoveryMeta),
                            'id' => $existing['id'],
                        ]
                    );
                    $targetMdlId = (string)$existing['id'];
                } else {
                    $targetMdlId = 'mdl_' . substr(bin2hex(random_bytes(8)), 0, 16);
                    $isTextCat = $cat === 'text';
                    $capsArr = $isTextCat
                        ? ['chat', 'reasoning']
                        : [$cat === 'video' ? 'video_generation' : ($cat === 'audio_tts' ? 'audio_tts' : 'image_generation')];
                    $db->execute(
                        'INSERT INTO hacos_ai_models
                         (id, provider_id, provider_model_id, display_name, description, category, capabilities_json,
                          input_modalities_json, output_modalities_json, context_window_tokens, max_input_tokens, max_output_tokens,
                          supports_tool_calling, model_schema_json, supported_parameters_json,
                          pricing_unit, cost_currency, pricing_basis, pricing_source, pricing_verified,
                          availability_status, health_status, last_synced_at, provider_sync_source, discovery_metadata_json, status, created_by_user_id)
                         VALUES
                         (:id, :pid, :pmid, :dn, :desc, :cat, :caps, :imod, :omod, :ctxw, :maxin, :maxout, :stools, :ms, :sp,
                          :punit, "USD", :pbasis, "runware_model_search_unpriced", 0,
                          "available", "unknown", NOW(), :src, :dm, "active", :cby)',
                        [
                            'id' => $targetMdlId,
                            'pid' => $providerId,
                            'pmid' => $airId,
                            'dn' => $name,
                            'desc' => mb_substr((string)($item['comment'] ?? ('Synced from Runware modelSearch (' . ($item['architecture'] ?? 'air') . ')')), 0, 500),
                            'cat' => $cat,
                            'caps' => json_encode($capsArr),
                            'imod' => json_encode(['text']),
                            'omod' => json_encode([$isTextCat ? 'text' : $cat]),
                            'ctxw' => $isTextCat ? 128000 : 4096,
                            'maxin' => $isTextCat ? 64000 : 2048,
                            'maxout' => $isTextCat ? 8192 : 1024,
                            'stools' => $isTextCat ? 1 : 0,
                            'ms' => json_encode($schema),
                            'sp' => json_encode($params),
                            'punit' => $isTextCat ? 'per_1m_tokens' : 'per_request',
                            'pbasis' => $isTextCat ? 'per_1m_tokens' : 'provider_reported_include_cost',
                            'src' => $syncSource,
                            'dm' => json_encode($discoveryMeta),
                            'cby' => $ctx['user_id'],
                        ]
                    );
                }
                $syncedModels[] = $targetMdlId;
                $discoveredItems[] = [
                    'id' => $targetMdlId,
                    'provider_id' => $providerId,
                    'provider_code' => $provider['provider_code'],
                    'provider_model_id' => $airId,
                    'display_name' => $name,
                    'category' => $cat,
                    'architecture' => $item['architecture'] ?? null,
                    'model_schema' => $schema,
                    'supported_parameters' => $params,
                    'pricing_verified' => false,
                ];
            }

            $syncMessage = sprintf('Synced %d Runware model descriptor(s) with pricing_verified=0 (awaiting verified cost snapshot).', count($syncedModels));
        } elseif ($vendorType === 'openai_compatible') {
            return HacosAiProviderService::syncProviderModels($db, $ctx, $providerId, $payload, $request);
        } else {
            // Other providers: update last_synced_at on registered models for this provider
            $existingRows = $db->fetchAll(
                'SELECT id, provider_model_id, display_name, category, pricing_verified FROM hacos_ai_models WHERE provider_id = :pid',
                ['pid' => $providerId]
            );
            $db->execute(
                'UPDATE hacos_ai_models SET last_synced_at = NOW(), provider_sync_source = :src WHERE provider_id = :pid',
                ['src' => $syncSource, 'pid' => $providerId]
            );
            $totalResults = count($existingRows);
            foreach ($existingRows as $er) {
                $syncedModels[] = (string)$er['id'];
                $discoveredItems[] = [
                    'id' => (string)$er['id'],
                    'provider_id' => $providerId,
                    'provider_code' => $provider['provider_code'],
                    'provider_model_id' => (string)$er['provider_model_id'],
                    'display_name' => (string)$er['display_name'],
                    'category' => (string)$er['category'],
                    'pricing_verified' => !empty($er['pricing_verified']),
                ];
            }
            $syncMessage = sprintf('Refreshed catalogue sync timestamps for %d registered model(s) under %s without inventing prices.', count($syncedModels), $provider['provider_code']);
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_PROVIDER_CATALOGUE_SYNCED',
            'ai_provider',
            $providerId,
            ['provider_code' => $provider['provider_code'], 'synced_count' => count($syncedModels), 'source' => $syncSource],
            'success',
            $request
        );

        return [
            'synced' => true,
            'provider_code' => $provider['provider_code'],
            'synced_count' => count($syncedModels),
            'model_ids' => $syncedModels,
            'models' => $discoveredItems,
            'page' => $page,
            'limit' => $limit,
            'offset' => $offset,
            'total_results' => $totalResults,
            'message' => $syncMessage,
        ];
    }

    public static function discoverProviderModels(Database $db, array $ctx, string $providerId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.models.view', $db, $request);

        $provider = $db->fetchOne('SELECT * FROM hacos_ai_providers WHERE id = :id LIMIT 1', ['id' => $providerId]);
        if (!$provider) {
            Response::notFound('AI Provider not found.');
        }

        $search = trim((string)($payload['search'] ?? ''));
        $page = max(1, (int)($payload['page'] ?? 1));
        $limit = max(1, min(50, (int)($payload['limit'] ?? 20)));
        $offset = isset($payload['offset']) ? max(0, (int)$payload['offset']) : (($page - 1) * $limit);
        $persist = !array_key_exists('persist', $payload) || !empty($payload['persist']);

        if ($persist && HacosPermissionService::hasPermissionInContext($ctx, 'hacos.commercial.manage')) {
            return self::syncProviderCatalogue($db, $ctx, $providerId, array_merge($payload, [
                'search' => $search,
                'page' => $page,
                'limit' => $limit,
                'offset' => $offset,
            ]), $request);
        }

        // Read-only / non-persisting filtered catalogue search from registered models
        $where = ' WHERE m.provider_id = :pid';
        $params = ['pid' => $providerId];
        if ($search !== '') {
            $where .= ' AND (m.display_name LIKE :q1 OR m.provider_model_id LIKE :q2 OR m.description LIKE :q3)';
            $like = '%' . $search . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
        }
        $cnt = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_ai_models m' . $where, $params);
        $total = (int)($cnt['cnt'] ?? 0);
        $rows = $db->fetchAll(
            'SELECT m.*, p.provider_code, p.display_name AS provider_name, p.status AS provider_status
             FROM hacos_ai_models m
             INNER JOIN hacos_ai_providers p ON p.id = m.provider_id' . $where .
            ' ORDER BY m.display_name ASC LIMIT ' . (int)$limit . ' OFFSET ' . (int)$offset,
            $params
        );
        return [
            'synced' => true,
            'provider_code' => $provider['provider_code'],
            'synced_count' => count($rows),
            'models' => $rows,
            'page' => $page,
            'limit' => $limit,
            'offset' => $offset,
            'total_results' => $total,
            'message' => sprintf('Loaded %d registered model(s) for %s.', count($rows), $provider['provider_code']),
        ];
    }

    public static function listModelCostSnapshots(Database $db, array $ctx, string $modelId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.view', $db, $request);

        $model = $db->fetchOne(
            'SELECT m.id, m.provider_id, m.provider_model_id, m.display_name, m.pricing_unit, m.pricing_basis,
                    m.pricing_source, m.pricing_verified, m.pricing_version, m.input_cost_usd, m.output_cost_usd, m.unit_cost_usd,
                    p.provider_code
             FROM hacos_ai_models m
             LEFT JOIN hacos_ai_providers p ON p.id = m.provider_id
             WHERE m.id = :id LIMIT 1',
            ['id' => $modelId]
        );
        if (!$model) {
            Response::notFound('AI Model not found.');
        }

        $snapshots = $db->fetchAll(
            'SELECT s.*, u.full_name AS created_by_name, u.email AS created_by_email
             FROM hacos_provider_cost_snapshots s
             LEFT JOIN users u ON u.id = s.created_by_user_id
             WHERE s.model_id = :mid
             ORDER BY s.version_number DESC, s.created_at DESC
             LIMIT 100',
            ['mid' => $modelId]
        );
        foreach ($snapshots as &$sn) {
            $sn['version_number'] = (int)$sn['version_number'];
            $sn['input_cost_usd'] = (float)$sn['input_cost_usd'];
            $sn['output_cost_usd'] = (float)$sn['output_cost_usd'];
            $sn['unit_cost_usd'] = (float)$sn['unit_cost_usd'];
            $sn['pricing_verified'] = (bool)$sn['pricing_verified'];
            $sn['schema_pricing_rules'] = json_decode((string)($sn['schema_pricing_rules_json'] ?? 'null'), true);
            unset($sn['schema_pricing_rules_json']);
        }
        unset($sn);

        return [
            'model' => [
                'id' => $model['id'],
                'provider_id' => $model['provider_id'],
                'provider_code' => $model['provider_code'],
                'provider_model_id' => $model['provider_model_id'],
                'display_name' => $model['display_name'],
                'pricing_unit' => $model['pricing_unit'],
                'pricing_basis' => $model['pricing_basis'],
                'pricing_source' => $model['pricing_source'],
                'pricing_verified' => !empty($model['pricing_verified']),
                'pricing_version' => isset($model['pricing_version']) ? (int)$model['pricing_version'] : null,
                'input_cost_usd' => (float)$model['input_cost_usd'],
                'output_cost_usd' => (float)$model['output_cost_usd'],
                'unit_cost_usd' => (float)$model['unit_cost_usd'],
            ],
            'snapshots' => $snapshots,
        ];
    }

    public static function recordCostSnapshot(Database $db, array $ctx, string $modelId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $model = $db->fetchOne('SELECT * FROM hacos_ai_models WHERE id = :id LIMIT 1', ['id' => $modelId]);
        if (!$model) {
            Response::notFound('AI Model not found.');
        }

        $pricingUnit = mb_substr(trim((string)($payload['pricing_unit'] ?? ($model['pricing_unit'] ?? 'per_1m_tokens'))), 0, 32);
        $pricingBasis = mb_substr(trim((string)($payload['pricing_basis'] ?? ($model['pricing_basis'] ?? $pricingUnit))), 0, 48);
        $costCurrency = strtoupper(substr(trim((string)($payload['cost_currency'] ?? 'USD')), 0, 3)) ?: 'USD';
        $inputCost = max(0.0, (float)($payload['input_cost_usd'] ?? $model['input_cost_usd'] ?? 0));
        $outputCost = max(0.0, (float)($payload['output_cost_usd'] ?? $model['output_cost_usd'] ?? 0));
        $unitCost = max(0.0, (float)($payload['unit_cost_usd'] ?? $model['unit_cost_usd'] ?? 0));
        $pricingSource = mb_substr(trim((string)($payload['pricing_source'] ?? 'manual_verified')), 0, 64);
        $pricingNotes = mb_substr(trim((string)($payload['pricing_notes'] ?? '')), 0, 255) ?: null;
        $pricingVerified = array_key_exists('pricing_verified', $payload) ? (!empty($payload['pricing_verified']) ? 1 : 0) : 1;
        $effectiveDate = trim((string)($payload['effective_date'] ?? gmdate('Y-m-d')));
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $effectiveDate)) {
            $effectiveDate = gmdate('Y-m-d');
        }
        $description = array_key_exists('description', $payload) ? trim((string)$payload['description']) : ($model['description'] ?? null);
        $schemaRules = is_array($payload['schema_pricing_rules'] ?? null)
            ? json_encode($payload['schema_pricing_rules'], JSON_UNESCAPED_SLASHES)
            : ($model['schema_pricing_rules_json'] ?? null);
        $modelSchema = is_array($payload['model_schema'] ?? null)
            ? json_encode($payload['model_schema'], JSON_UNESCAPED_SLASHES)
            : ($model['model_schema_json'] ?? null);
        $supportedParams = is_array($payload['supported_parameters'] ?? null)
            ? json_encode(array_values($payload['supported_parameters']), JSON_UNESCAPED_SLASHES)
            : ($model['supported_parameters_json'] ?? null);

        $maxVerRow = $db->fetchOne(
            'SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM hacos_provider_cost_snapshots WHERE model_id = :mid',
            ['mid' => $modelId]
        );
        $nextVer = ((int)($maxVerRow['max_ver'] ?? 0)) + 1;
        $snapId = 'pcs_' . substr(bin2hex(random_bytes(8)), 0, 16);

        $db->execute(
            'INSERT INTO hacos_provider_cost_snapshots
             (id, model_id, provider_id, version_number, cost_currency, pricing_unit, pricing_basis,
              input_cost_usd, output_cost_usd, unit_cost_usd, schema_pricing_rules_json, pricing_source,
              pricing_notes, pricing_verified, effective_date, created_by_user_id)
             VALUES
             (:id, :mid, :pid, :ver, :cur, :pu, :pb, :ic, :oc, :uc, :spr, :psrc, :pnote, :pv, :ed, :cby)',
            [
                'id' => $snapId,
                'mid' => $modelId,
                'pid' => $model['provider_id'],
                'ver' => $nextVer,
                'cur' => $costCurrency,
                'pu' => $pricingUnit,
                'pb' => $pricingBasis,
                'ic' => $inputCost,
                'oc' => $outputCost,
                'uc' => $unitCost,
                'spr' => $schemaRules,
                'psrc' => $pricingSource,
                'pnote' => $pricingNotes,
                'pv' => $pricingVerified,
                'ed' => $effectiveDate,
                'cby' => $ctx['user_id'],
            ]
        );

        $db->execute(
            'UPDATE hacos_ai_models
             SET description = :desc,
                 model_schema_json = :ms,
                 supported_parameters_json = :sp,
                 pricing_unit = :pu,
                 cost_currency = :cur,
                 pricing_basis = :pb,
                 pricing_source = :psrc,
                 input_cost_usd = :ic,
                 output_cost_usd = :oc,
                 unit_cost_usd = :uc,
                 pricing_notes = :pnote,
                 pricing_verified = :pv,
                 pricing_version = :ver,
                 pricing_effective_date = :ed,
                 schema_pricing_rules_json = :spr
             WHERE id = :id',
            [
                'desc' => $description,
                'ms' => $modelSchema,
                'sp' => $supportedParams,
                'pu' => $pricingUnit,
                'cur' => $costCurrency,
                'pb' => $pricingBasis,
                'psrc' => $pricingSource,
                'ic' => $inputCost,
                'oc' => $outputCost,
                'uc' => $unitCost,
                'pnote' => $pricingNotes,
                'pv' => $pricingVerified,
                'ver' => $nextVer,
                'ed' => $effectiveDate,
                'spr' => $schemaRules,
                'id' => $modelId,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_PROVIDER_COST_SNAPSHOT_RECORDED',
            'provider_cost_snapshot',
            $snapId,
            [
                'model_id' => $modelId,
                'version_number' => $nextVer,
                'input_cost_usd' => $inputCost,
                'output_cost_usd' => $outputCost,
                'unit_cost_usd' => $unitCost,
                'pricing_verified' => (bool)$pricingVerified,
            ],
            'success',
            $request
        );

        $savedSnap = $db->fetchOne(
            'SELECT s.*, m.display_name AS model_name, m.provider_model_id, p.provider_code
             FROM hacos_provider_cost_snapshots s
             LEFT JOIN hacos_ai_models m ON m.id = s.model_id
             LEFT JOIN hacos_ai_providers p ON p.id = s.provider_id
             WHERE s.id = :id LIMIT 1',
            ['id' => $snapId]
        );
        if ($savedSnap) {
            $savedSnap['version_number'] = (int)$savedSnap['version_number'];
            $savedSnap['input_cost_usd'] = (float)$savedSnap['input_cost_usd'];
            $savedSnap['output_cost_usd'] = (float)$savedSnap['output_cost_usd'];
            $savedSnap['unit_cost_usd'] = (float)$savedSnap['unit_cost_usd'];
            $savedSnap['pricing_verified'] = (bool)$savedSnap['pricing_verified'];
            $savedSnap['schema_pricing_rules'] = json_decode((string)($savedSnap['schema_pricing_rules_json'] ?? 'null'), true);
            unset($savedSnap['schema_pricing_rules_json']);
        }
        return $savedSnap ?: [];
    }

    public static function listStaffAssignments(Database $db): array
    {
        $rows = $db->fetchAll(
            'SELECT a.*, d.name AS department_name,
                    u.full_name AS user_name, u.email AS user_email,
                    ae.display_name AS ai_employee_name, ae.employee_code AS ai_employee_code,
                    m.display_name AS primary_model_name, m.provider_model_id AS primary_provider_model_id,
                    m.pricing_verified AS model_pricing_verified, m.capabilities_verified AS model_capabilities_verified,
                    p.provider_code
             FROM hacos_staff_model_assignments a
             LEFT JOIN hacos_departments d ON d.dept_code = a.department_code
             LEFT JOIN users u ON u.id = a.user_id
             LEFT JOIN hacos_ai_employees ae ON ae.id = a.ai_employee_id
             LEFT JOIN hacos_ai_models m ON m.id = a.primary_model_id
             LEFT JOIN hacos_ai_providers p ON p.id = COALESCE(a.provider_id, m.provider_id)
             ORDER BY a.updated_at DESC, a.created_at DESC'
        );
        foreach ($rows as &$r) {
            $r['fallback_model_ids'] = json_decode((string)($r['fallback_model_ids_json'] ?? '[]'), true) ?: [];
            $r['required_capabilities'] = json_decode((string)($r['required_capabilities_json'] ?? '[]'), true) ?: [];
            $r['max_tokens_cap'] = (int)$r['max_tokens_cap'];
            $r['temperature_cap'] = (float)$r['temperature_cap'];
            $r['budget_daily_usd'] = $r['budget_daily_usd'] !== null ? (float)$r['budget_daily_usd'] : null;
            $r['budget_monthly_usd'] = $r['budget_monthly_usd'] !== null ? (float)$r['budget_monthly_usd'] : null;
            $r['daily_request_limit'] = $r['daily_request_limit'] !== null ? (int)$r['daily_request_limit'] : null;
            $r['monthly_request_limit'] = isset($r['monthly_request_limit']) && $r['monthly_request_limit'] !== null ? (int)$r['monthly_request_limit'] : null;
            $r['require_human_review'] = (bool)$r['require_human_review'];
            $r['workflow_stage'] = (string)($r['workflow_stage'] ?? 'activated');
            $r['activation_readiness'] = json_decode((string)($r['activation_readiness_json'] ?? 'null'), true);
            $r['model_pricing_verified'] = !empty($r['model_pricing_verified']);
            $r['model_capabilities_verified'] = !empty($r['model_capabilities_verified']);
            unset($r['fallback_model_ids_json'], $r['required_capabilities_json'], $r['activation_readiness_json']);
        }
        unset($r);
        return $rows;
    }

    public static function saveStaffAssignment(Database $db, array $ctx, array $payload, Request $request, ?string $id = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $scope = strtolower(trim((string)($payload['assignment_scope'] ?? 'department')));
        if (!in_array($scope, ['department', 'role', 'human_user', 'ai_employee'], true)) {
            Response::error('Invalid assignment_scope.', 422);
        }

        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? 'EXEC'))) ?: 'EXEC';
        $roleSlug = trim((string)($payload['role_slug'] ?? '')) ?: null;
        $userId = trim((string)($payload['user_id'] ?? '')) ?: null;
        $aiEmpId = trim((string)($payload['ai_employee_id'] ?? '')) ?: null;
        $taskCat = strtolower(trim((string)($payload['task_category'] ?? 'text'))) ?: 'text';
        $primaryModelId = trim((string)($payload['primary_model_id'] ?? ''));

        if ($primaryModelId === '') {
            Response::error('primary_model_id is required.', 422);
        }
        $model = $db->fetchOne(
            'SELECT m.id, m.provider_id, m.status AS model_status, m.availability_status,
                    m.pricing_verified, m.capabilities_verified, m.model_schema_json,
                    p.status AS provider_status
             FROM hacos_ai_models m
             INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
             WHERE m.id = :id LIMIT 1',
            ['id' => $primaryModelId]
        );
        if (!$model) {
            Response::notFound('Selected primary_model_id does not exist.');
        }

        if ($scope === 'department' && !$db->fetchOne('SELECT id FROM hacos_departments WHERE dept_code = :dc LIMIT 1', ['dc' => $deptCode])) {
            Response::notFound("Department '{$deptCode}' does not exist.");
        }
        if ($scope === 'role' && ($roleSlug === null || !$db->fetchOne('SELECT id FROM hacos_employee_roles WHERE role_slug = :rs LIMIT 1', ['rs' => $roleSlug]))) {
            Response::error('Valid role_slug is required for role-scoped assignment.', 422);
        }
        if ($scope === 'human_user' && ($userId === null || !$db->fetchOne('SELECT id FROM users WHERE id = :uid LIMIT 1', ['uid' => $userId]))) {
            Response::error('Valid user_id is required for human_user assignment.', 422);
        }
        if ($scope === 'ai_employee' && ($aiEmpId === null || !$db->fetchOne('SELECT id FROM hacos_ai_employees WHERE id = :aid LIMIT 1', ['aid' => $aiEmpId]))) {
            Response::error('Valid ai_employee_id is required for ai_employee assignment.', 422);
        }

        $fallbackIds = is_array($payload['fallback_model_ids'] ?? null)
            ? array_values(array_unique(array_filter(array_map('strval', $payload['fallback_model_ids']), fn($x) => $x !== '' && $x !== $primaryModelId)))
            : [];
        $reqCaps = is_array($payload['required_capabilities'] ?? null)
            ? array_values(array_unique(array_filter(array_map('strval', $payload['required_capabilities']))))
            : [];
        $maxTokens = max(128, min(1000000, (int)($payload['max_tokens_cap'] ?? 8192)));
        $tempCap = max(0.0, min(2.0, (float)($payload['temperature_cap'] ?? 0.7)));
        $dailyUsd = isset($payload['budget_daily_usd']) && $payload['budget_daily_usd'] !== '' && $payload['budget_daily_usd'] !== null ? max(0.0, (float)$payload['budget_daily_usd']) : null;
        $monthlyUsd = isset($payload['budget_monthly_usd']) && $payload['budget_monthly_usd'] !== '' && $payload['budget_monthly_usd'] !== null ? max(0.0, (float)$payload['budget_monthly_usd']) : null;
        $dailyReq = isset($payload['daily_request_limit']) && $payload['daily_request_limit'] !== '' && $payload['daily_request_limit'] !== null ? max(1, (int)$payload['daily_request_limit']) : null;
        $monthlyReq = isset($payload['monthly_request_limit']) && $payload['monthly_request_limit'] !== '' && $payload['monthly_request_limit'] !== null ? max($dailyReq ?? 1, (int)$payload['monthly_request_limit']) : null;
        $reqReview = !empty($payload['require_human_review']) ? 1 : 0;
        $step = strtolower(trim((string)($payload['workflow_step'] ?? 'activated')));
        if (!in_array($step, self::ASSIGNMENT_WORKFLOW_STEPS, true)) {
            $step = 'activated';
        }
        $workflowStage = strtolower(trim((string)($payload['workflow_stage'] ?? '')));
        if (!in_array($workflowStage, self::TEN_STEP_WORKFLOW_STAGES, true)) {
            $workflowStage = match ($step) {
                'catalogue' => 'catalogue_synced',
                'model_selected' => 'model_discovered',
                'department_assigned' => 'department_assigned',
                'employee_assigned' => $scope === 'ai_employee' ? 'ai_employee_assigned' : 'employee_assigned',
                'budget_configured' => 'budget_configured',
                default => 'activated',
            };
        }
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));
        if (!in_array($status, ['draft', 'active', 'paused', 'disabled'], true)) {
            Response::error('Invalid assignment status.', 422);
        }
        $notes = mb_substr(trim((string)($payload['notes'] ?? '')), 0, 500) ?: null;
        $selectionReason = mb_substr(trim((string)($payload['staff_selection_reason'] ?? '')), 0, 255) ?: null;

        $providerActive = (($model['provider_status'] ?? '') === 'active');
        $modelActive = (($model['model_status'] ?? '') === 'active' && ($model['availability_status'] ?? '') !== 'unavailable' && ($model['availability_status'] ?? '') !== 'deprecated');
        $pricingVerified = !empty($model['pricing_verified']);
        $capabilitiesVerified = !empty($model['capabilities_verified']);
        $schemaInspected = !empty($model['model_schema_json']);
        $budgetConfigured = ($dailyUsd !== null || $monthlyUsd !== null || $dailyReq !== null || $monthlyReq !== null);
        $warnings = [];
        if (!$pricingVerified) {
            $warnings[] = 'Model pricing snapshot is not yet marked verified.';
        }
        if (!$capabilitiesVerified) {
            $warnings[] = 'Model capabilities are not yet marked verified.';
        }
        if (!$budgetConfigured) {
            $warnings[] = 'No assignment spend or request cap configured; department/global budget applies.';
        }

        if ($status === 'active' && $step === 'activated' && (!$providerActive || !$modelActive)) {
            Response::error(
                'Cannot activate staff model assignment while the provider or primary model is disabled/unavailable.',
                422,
                ['provider_active' => $providerActive, 'model_active' => $modelActive],
                'ASSIGNMENT_READINESS_FAILED'
            );
        }

        $readiness = [
            'provider_active' => $providerActive,
            'model_active' => $modelActive,
            'schema_inspected' => $schemaInspected,
            'pricing_verified' => $pricingVerified,
            'capabilities_verified' => $capabilitiesVerified,
            'budget_configured' => $budgetConfigured,
            'ready_for_activation' => ($providerActive && $modelActive),
            'warnings' => $warnings,
            'checked_at' => gmdate('c'),
        ];

        $existing = null;
        if ($id !== null && $id !== '') {
            $existing = $db->fetchOne('SELECT * FROM hacos_staff_model_assignments WHERE id = :id LIMIT 1', ['id' => $id]);
            if (!$existing) {
                Response::notFound('Staff model assignment not found.');
            }
        }
        $targetId = $existing ? (string)$existing['id'] : ('sma_' . substr(bin2hex(random_bytes(8)), 0, 14));
        $code = $existing
            ? (string)$existing['assignment_code']
            : strtoupper(preg_replace('/[^A-Z0-9_-]/', '', strtoupper(trim((string)($payload['assignment_code'] ?? '')))) ?: ('ASN-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6))));

        $params = [
            'code' => $code,
            'scope' => $scope,
            'dc' => $deptCode,
            'rs' => $roleSlug,
            'uid' => $userId,
            'aid' => $aiEmpId,
            'tc' => $taskCat,
            'pid' => $model['provider_id'],
            'pmid' => $primaryModelId,
            'fb' => json_encode($fallbackIds),
            'caps' => json_encode($reqCaps),
            'mt' => $maxTokens,
            'temp' => $tempCap,
            'bd' => $dailyUsd,
            'bm' => $monthlyUsd,
            'drl' => $dailyReq,
            'mrl' => $monthlyReq,
            'rhr' => $reqReview,
            'ws' => $step,
            'wstage' => $workflowStage,
            'st' => $status,
            'ar' => json_encode($readiness, JSON_UNESCAPED_SLASHES),
            'notes' => $notes,
            'ssr' => $selectionReason,
            'uby' => $ctx['user_id'],
        ];

        if ($existing) {
            $db->execute(
                'UPDATE hacos_staff_model_assignments
                 SET assignment_code = :code, assignment_scope = :scope, department_code = :dc, role_slug = :rs,
                     user_id = :uid, ai_employee_id = :aid, task_category = :tc, provider_id = :pid,
                     primary_model_id = :pmid, fallback_model_ids_json = :fb, required_capabilities_json = :caps,
                     max_tokens_cap = :mt, temperature_cap = :temp, budget_daily_usd = :bd, budget_monthly_usd = :bm,
                     daily_request_limit = :drl, monthly_request_limit = :mrl, require_human_review = :rhr,
                     workflow_step = :ws, workflow_stage = :wstage, status = :st, activation_readiness_json = :ar,
                     notes = :notes, staff_selection_reason = :ssr, updated_by_user_id = :uby
                 WHERE id = :id',
                array_merge($params, ['id' => $targetId])
            );
            $act = 'HACOS_STAFF_MODEL_ASSIGNMENT_UPDATED';
        } else {
            $db->execute(
                'INSERT INTO hacos_staff_model_assignments
                 (id, assignment_code, assignment_scope, department_code, role_slug, user_id, ai_employee_id,
                  task_category, provider_id, primary_model_id, fallback_model_ids_json, required_capabilities_json,
                  max_tokens_cap, temperature_cap, budget_daily_usd, budget_monthly_usd, daily_request_limit, monthly_request_limit,
                  require_human_review, workflow_step, workflow_stage, status, activation_readiness_json, notes, staff_selection_reason, created_by_user_id, updated_by_user_id)
                 VALUES
                 (:id, :code, :scope, :dc, :rs, :uid, :aid,
                  :tc, :pid, :pmid, :fb, :caps,
                  :mt, :temp, :bd, :bm, :drl, :mrl,
                  :rhr, :ws, :wstage, :st, :ar, :notes, :ssr, :cby, :uby)',
                array_merge($params, ['id' => $targetId, 'cby' => $ctx['user_id']])
            );
            $act = 'HACOS_STAFF_MODEL_ASSIGNMENT_CREATED';
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $act,
            'staff_model_assignment',
            $targetId,
            [
                'assignment_code' => $code,
                'scope' => $scope,
                'department_code' => $deptCode,
                'workflow_step' => $step,
                'workflow_stage' => $workflowStage,
                'status' => $status,
            ],
            'success',
            $request
        );

        $all = self::listStaffAssignments($db);
        foreach ($all as $item) {
            if ($item['id'] === $targetId) {
                return $item;
            }
        }
        return [];
    }

    public static function listCommercialServices(Database $db): array
    {
        $rows = $db->fetchAll(
            'SELECT s.*, p.provider_code, p.vendor_type, m.display_name AS model_name, m.provider_model_id
             FROM hacos_commercial_services s
             LEFT JOIN hacos_ai_providers p ON p.id = s.provider_id
             LEFT JOIN hacos_ai_models m ON m.id = s.model_id
             ORDER BY s.category ASC, s.service_name ASC'
        );
        foreach ($rows as &$r) {
            $r['internal_provider_cost_usd'] = (float)$r['internal_provider_cost_usd'];
            $r['customer_price_usd'] = (float)$r['customer_price_usd'];
            $r['customer_price_ngn'] = (float)$r['customer_price_ngn'];
            $r['min_charge_usd'] = (float)$r['min_charge_usd'];
            $r['usage_allowance'] = (int)$r['usage_allowance'];
            $r['usage_limit'] = $r['usage_limit'] !== null ? (int)$r['usage_limit'] : null;
            $r['current_version'] = (int)$r['current_version'];
            $marginUsd = round($r['customer_price_usd'] - $r['internal_provider_cost_usd'], 6);
            $r['gross_margin_usd'] = $marginUsd;
            $r['margin_pct'] = $r['customer_price_usd'] > 0
                ? round(($marginUsd / $r['customer_price_usd']) * 100, 2)
                : 0.0;
        }
        unset($r);
        return $rows;
    }

    public static function saveCommercialService(Database $db, array $ctx, array $payload, Request $request, ?string $id = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $serviceCode = strtoupper(preg_replace('/[^A-Z0-9_-]/', '', strtoupper(trim((string)($payload['service_code'] ?? '')))) ?: '');
        $serviceName = mb_substr(trim((string)($payload['service_name'] ?? '')), 0, 150);
        $description = trim((string)($payload['description'] ?? '')) ?: null;
        $category = strtolower(trim((string)($payload['category'] ?? 'text')));
        $modelId = trim((string)($payload['model_id'] ?? '')) ?: null;
        $providerId = trim((string)($payload['provider_id'] ?? '')) ?: null;

        if ($modelId !== null) {
            $mdl = $db->fetchOne('SELECT id, provider_id, unit_cost_usd FROM hacos_ai_models WHERE id = :id LIMIT 1', ['id' => $modelId]);
            if (!$mdl) {
                Response::notFound('Linked model_id does not exist.');
            }
            $providerId = (string)$mdl['provider_id'];
        }

        $planTier = mb_substr(strtolower(trim((string)($payload['plan_tier'] ?? 'payg'))), 0, 48) ?: 'payg';
        $packageName = mb_substr(trim((string)($payload['package_name'] ?? '')), 0, 100) ?: null;
        $pricingUnit = mb_substr(trim((string)($payload['pricing_unit'] ?? 'per_request')), 0, 32) ?: 'per_request';
        $internalCostUsd = max(0.0, (float)($payload['internal_provider_cost_usd'] ?? 0));
        $customerPriceUsd = max(0.0, (float)($payload['customer_price_usd'] ?? 0));
        $customerPriceNgn = max(0.0, (float)($payload['customer_price_ngn'] ?? 0));
        $minChargeUsd = max(0.0, (float)($payload['min_charge_usd'] ?? 0));
        $usageAllowance = max(0, (int)($payload['usage_allowance'] ?? 0));
        $usageLimit = isset($payload['usage_limit']) && $payload['usage_limit'] !== '' && $payload['usage_limit'] !== null ? max(1, (int)$payload['usage_limit']) : null;
        $currencyCode = strtoupper(substr(trim((string)($payload['currency_code'] ?? 'USD')), 0, 3)) ?: 'USD';
        $availability = strtolower(trim((string)($payload['availability_status'] ?? 'paused')));
        $effectiveDate = trim((string)($payload['effective_date'] ?? gmdate('Y-m-d')));
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $effectiveDate)) {
            $effectiveDate = gmdate('Y-m-d');
        }
        $changeReason = mb_substr(trim((string)($payload['change_reason'] ?? 'Commercial tariff update')), 0, 255);

        if ($serviceCode === '' || $serviceName === '') {
            Response::error('service_code and service_name are required.', 422);
        }
        if (!in_array($category, ['text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal', 'telecom', 'bills', 'cable', 'education', 'identity', 'printing'], true)) {
            Response::error('Invalid service category.', 422);
        }
        if (!in_array($availability, ['available', 'paused', 'disabled'], true)) {
            Response::error('Invalid availability_status.', 422);
        }

        $existing = null;
        if ($id !== null && $id !== '') {
            $existing = $db->fetchOne('SELECT * FROM hacos_commercial_services WHERE id = :id LIMIT 1', ['id' => $id]);
            if (!$existing) {
                Response::notFound('Commercial service not found.');
            }
        }
        $targetId = $existing ? (string)$existing['id'] : ('csrv_' . substr(bin2hex(random_bytes(8)), 0, 15));

        $dup = $db->fetchOne(
            'SELECT id FROM hacos_commercial_services WHERE service_code = :sc AND id != :id LIMIT 1',
            ['sc' => $serviceCode, 'id' => $targetId]
        );
        if ($dup) {
            Response::error("Service code '{$serviceCode}' already exists.", 409);
        }

        $nextVersion = $existing ? ((int)$existing['current_version'] + 1) : 1;

        if ($existing) {
            $db->execute(
                'UPDATE hacos_commercial_services
                 SET service_code = :sc, service_name = :sn, description = :desc, category = :cat,
                     provider_id = :pid, model_id = :mid, plan_tier = :pt, package_name = :pkg,
                     pricing_unit = :pu, internal_provider_cost_usd = :ipc, customer_price_usd = :cpu,
                     customer_price_ngn = :cpn, min_charge_usd = :mcu, usage_allowance = :ua,
                     usage_limit = :ul, currency_code = :cc, availability_status = :av,
                     current_version = :ver, effective_date = :ed, updated_by_user_id = :uby
                 WHERE id = :id',
                [
                    'sc' => $serviceCode, 'sn' => $serviceName, 'desc' => $description, 'cat' => $category,
                    'pid' => $providerId, 'mid' => $modelId, 'pt' => $planTier, 'pkg' => $packageName,
                    'pu' => $pricingUnit, 'ipc' => $internalCostUsd, 'cpu' => $customerPriceUsd,
                    'cpn' => $customerPriceNgn, 'mcu' => $minChargeUsd, 'ua' => $usageAllowance,
                    'ul' => $usageLimit, 'cc' => $currencyCode, 'av' => $availability,
                    'ver' => $nextVersion, 'ed' => $effectiveDate, 'uby' => $ctx['user_id'], 'id' => $targetId,
                ]
            );
            $act = 'HACOS_COMMERCIAL_SERVICE_UPDATED';
        } else {
            $db->execute(
                'INSERT INTO hacos_commercial_services
                 (id, service_code, service_name, description, category, provider_id, model_id, plan_tier,
                  package_name, pricing_unit, internal_provider_cost_usd, customer_price_usd, customer_price_ngn,
                  min_charge_usd, usage_allowance, usage_limit, currency_code, availability_status,
                  current_version, effective_date, updated_by_user_id)
                 VALUES
                 (:id, :sc, :sn, :desc, :cat, :pid, :mid, :pt,
                  :pkg, :pu, :ipc, :cpu, :cpn,
                  :mcu, :ua, :ul, :cc, :av,
                  :ver, :ed, :uby)',
                [
                    'id' => $targetId, 'sc' => $serviceCode, 'sn' => $serviceName, 'desc' => $description, 'cat' => $category,
                    'pid' => $providerId, 'mid' => $modelId, 'pt' => $planTier, 'pkg' => $packageName,
                    'pu' => $pricingUnit, 'ipc' => $internalCostUsd, 'cpu' => $customerPriceUsd,
                    'cpn' => $customerPriceNgn, 'mcu' => $minChargeUsd, 'ua' => $usageAllowance,
                    'ul' => $usageLimit, 'cc' => $currencyCode, 'av' => $availability,
                    'ver' => $nextVersion, 'ed' => $effectiveDate, 'uby' => $ctx['user_id'],
                ]
            );
            $act = 'HACOS_COMMERCIAL_SERVICE_CREATED';
        }

        // Record immutable pricing version snapshot
        $verId = 'cpv_' . substr(bin2hex(random_bytes(8)), 0, 16);
        $db->execute(
            'INSERT INTO hacos_commercial_pricing_versions
             (id, service_id, version_number, pricing_unit, internal_provider_cost_usd, customer_price_usd,
              customer_price_ngn, min_charge_usd, usage_allowance, usage_limit, effective_date, change_reason, created_by_user_id)
             VALUES
             (:id, :sid, :ver, :pu, :ipc, :cpu, :cpn, :mcu, :ua, :ul, :ed, :reason, :cby)',
            [
                'id' => $verId, 'sid' => $targetId, 'ver' => $nextVersion, 'pu' => $pricingUnit,
                'ipc' => $internalCostUsd, 'cpu' => $customerPriceUsd, 'cpn' => $customerPriceNgn,
                'mcu' => $minChargeUsd, 'ua' => $usageAllowance, 'ul' => $usageLimit,
                'ed' => $effectiveDate, 'reason' => $changeReason, 'cby' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $act,
            'commercial_service',
            $targetId,
            [
                'service_code' => $serviceCode,
                'version' => $nextVersion,
                'internal_provider_cost_usd' => $internalCostUsd,
                'customer_price_usd' => $customerPriceUsd,
                'customer_price_ngn' => $customerPriceNgn,
                'availability_status' => $availability,
            ],
            'success',
            $request
        );

        foreach (self::listCommercialServices($db) as $srv) {
            if ($srv['id'] === $targetId) {
                return $srv;
            }
        }
        return [];
    }

    public static function saveCustomerOverride(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $userId = trim((string)($payload['user_id'] ?? ''));
        $serviceId = trim((string)($payload['service_id'] ?? ''));
        if ($userId === '' || $serviceId === '') {
            Response::error('user_id and service_id are required.', 422);
        }
        if (!$db->fetchOne('SELECT id FROM users WHERE id = :uid LIMIT 1', ['uid' => $userId])) {
            Response::notFound('Customer user not found.');
        }
        if (!$db->fetchOne('SELECT id FROM hacos_commercial_services WHERE id = :sid LIMIT 1', ['sid' => $serviceId])) {
            Response::notFound('Commercial service not found.');
        }

        $customUsd = isset($payload['custom_price_usd']) && $payload['custom_price_usd'] !== '' && $payload['custom_price_usd'] !== null ? max(0.0, (float)$payload['custom_price_usd']) : null;
        $customNgn = isset($payload['custom_price_ngn']) && $payload['custom_price_ngn'] !== '' && $payload['custom_price_ngn'] !== null ? max(0.0, (float)$payload['custom_price_ngn']) : null;
        $customMinUsd = isset($payload['custom_min_charge_usd']) && $payload['custom_min_charge_usd'] !== '' && $payload['custom_min_charge_usd'] !== null ? max(0.0, (float)$payload['custom_min_charge_usd']) : null;
        $customAllowance = isset($payload['custom_usage_allowance']) && $payload['custom_usage_allowance'] !== '' && $payload['custom_usage_allowance'] !== null ? max(0, (int)$payload['custom_usage_allowance']) : null;
        $customLimit = isset($payload['custom_usage_limit']) && $payload['custom_usage_limit'] !== '' && $payload['custom_usage_limit'] !== null ? max(1, (int)$payload['custom_usage_limit']) : null;
        $discountPct = max(0.0, min(95.0, (float)($payload['discount_pct'] ?? 0)));
        $effectiveDate = trim((string)($payload['effective_date'] ?? gmdate('Y-m-d')));
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $effectiveDate)) {
            $effectiveDate = gmdate('Y-m-d');
        }
        $expiresAt = trim((string)($payload['expires_at'] ?? '')) ?: null;
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));
        if (!in_array($status, ['active', 'paused', 'revoked'], true)) {
            Response::error('Invalid override status.', 422);
        }
        $notes = mb_substr(trim((string)($payload['notes'] ?? '')), 0, 255) ?: null;

        $ovId = 'cco_' . substr(bin2hex(random_bytes(8)), 0, 16);
        $db->execute(
            'INSERT INTO hacos_commercial_customer_overrides
             (id, user_id, service_id, custom_price_usd, custom_price_ngn, custom_min_charge_usd,
              custom_usage_allowance, custom_usage_limit, discount_pct, effective_date, expires_at, status, notes, created_by_user_id)
             VALUES
             (:id, :uid, :sid, :cpu, :cpn, :cmcu, :cua, :cul, :disc, :ed, :exp, :st, :notes, :cby)
             ON DUPLICATE KEY UPDATE
              custom_price_usd = :cpu2, custom_price_ngn = :cpn2, custom_min_charge_usd = :cmcu2,
              custom_usage_allowance = :cua2, custom_usage_limit = :cul2, discount_pct = :disc2,
              effective_date = :ed2, expires_at = :exp2, status = :st2, notes = :notes2',
            [
                'id' => $ovId, 'uid' => $userId, 'sid' => $serviceId,
                'cpu' => $customUsd, 'cpn' => $customNgn, 'cmcu' => $customMinUsd,
                'cua' => $customAllowance, 'cul' => $customLimit, 'disc' => $discountPct,
                'ed' => $effectiveDate, 'exp' => $expiresAt, 'st' => $status, 'notes' => $notes, 'cby' => $ctx['user_id'],
                'cpu2' => $customUsd, 'cpn2' => $customNgn, 'cmcu2' => $customMinUsd,
                'cua2' => $customAllowance, 'cul2' => $customLimit, 'disc2' => $discountPct,
                'ed2' => $effectiveDate, 'exp2' => $expiresAt, 'st2' => $status, 'notes2' => $notes,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_COMMERCIAL_CUSTOMER_OVERRIDE_SAVED',
            'commercial_customer_override',
            $userId . ':' . $serviceId,
            ['discount_pct' => $discountPct, 'status' => $status],
            'success',
            $request
        );

        return $db->fetchOne(
            'SELECT o.*, u.full_name AS customer_name, u.email AS customer_email, s.service_code, s.service_name
             FROM hacos_commercial_customer_overrides o
             LEFT JOIN users u ON u.id = o.user_id
             LEFT JOIN hacos_commercial_services s ON s.id = o.service_id
             WHERE o.user_id = :uid AND o.service_id = :sid LIMIT 1',
            ['uid' => $userId, 'sid' => $serviceId]
        ) ?: [];
    }

    public static function saveApiAccount(Database $db, array $ctx, array $payload, Request $request, ?string $id = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $userId = trim((string)($payload['user_id'] ?? ''));
        if ($userId === '' && $id === null) {
            Response::error('user_id is required to provision a customer API account.', 422);
        }

        $existing = null;
        if ($id !== null && $id !== '') {
            $existing = $db->fetchOne('SELECT * FROM hacos_customer_api_accounts WHERE id = :id LIMIT 1', ['id' => $id]);
            if (!$existing) {
                Response::notFound('Customer API account not found.');
            }
            $userId = (string)$existing['user_id'];
        } else {
            if (!$db->fetchOne('SELECT id FROM users WHERE id = :uid LIMIT 1', ['uid' => $userId])) {
                Response::notFound('Selected customer user does not exist.');
            }
            $existingByUser = $db->fetchOne('SELECT * FROM hacos_customer_api_accounts WHERE user_id = :uid LIMIT 1', ['uid' => $userId]);
            if ($existingByUser) {
                $existing = $existingByUser;
            }
        }

        $planTier = mb_substr(strtolower(trim((string)($payload['plan_tier'] ?? ($existing['plan_tier'] ?? 'payg')))), 0, 48) ?: 'payg';
        $allowedCodes = is_array($payload['allowed_service_codes'] ?? null)
            ? array_values(array_unique(array_filter(array_map('strval', $payload['allowed_service_codes']))))
            : (json_decode((string)($existing['allowed_service_codes_json'] ?? '[]'), true) ?: []);
        $rpm = max(1, min(10000, (int)($payload['rpm_limit'] ?? ($existing['rpm_limit'] ?? 30))));
        $dailyLim = max(1, min(1000000, (int)($payload['daily_request_limit'] ?? ($existing['daily_request_limit'] ?? 500))));
        $monthlyLim = max($dailyLim, min(10000000, (int)($payload['monthly_request_limit'] ?? ($existing['monthly_request_limit'] ?? 10000))));
        $monthlyCapNgn = max(0.0, (float)($payload['monthly_spend_cap_ngn'] ?? ($existing['monthly_spend_cap_ngn'] ?? 50000)));
        $status = strtolower(trim((string)($payload['status'] ?? ($existing['status'] ?? 'disabled'))));
        if (!in_array($status, ['disabled', 'active', 'suspended', 'revoked'], true)) {
            Response::error('Invalid API account status.', 422);
        }
        $notes = mb_substr(trim((string)($payload['notes'] ?? ($existing['notes'] ?? ''))), 0, 255) ?: null;

        $targetId = $existing ? (string)$existing['id'] : ('cacc_' . substr(bin2hex(random_bytes(8)), 0, 15));
        $accountCode = $existing ? (string)$existing['account_code'] : ('API-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6)));

        if ($existing) {
            $db->execute(
                'UPDATE hacos_customer_api_accounts
                 SET plan_tier = :pt, allowed_service_codes_json = :asc, rpm_limit = :rpm,
                     daily_request_limit = :drl, monthly_request_limit = :mrl,
                     monthly_spend_cap_ngn = :msc, status = :st, notes = :notes
                 WHERE id = :id',
                [
                    'pt' => $planTier, 'asc' => json_encode($allowedCodes), 'rpm' => $rpm,
                    'drl' => $dailyLim, 'mrl' => $monthlyLim, 'msc' => $monthlyCapNgn,
                    'st' => $status, 'notes' => $notes, 'id' => $targetId,
                ]
            );
            $act = 'HACOS_CUSTOMER_API_ACCOUNT_UPDATED';
        } else {
            $db->execute(
                'INSERT INTO hacos_customer_api_accounts
                 (id, user_id, account_code, plan_tier, allowed_service_codes_json, rpm_limit,
                  daily_request_limit, monthly_request_limit, monthly_spend_cap_ngn, status, notes, created_by_user_id)
                 VALUES
                 (:id, :uid, :ac, :pt, :asc, :rpm, :drl, :mrl, :msc, :st, :notes, :cby)',
                [
                    'id' => $targetId, 'uid' => $userId, 'ac' => $accountCode, 'pt' => $planTier,
                    'asc' => json_encode($allowedCodes), 'rpm' => $rpm, 'drl' => $dailyLim,
                    'mrl' => $monthlyLim, 'msc' => $monthlyCapNgn, 'st' => $status,
                    'notes' => $notes, 'cby' => $ctx['user_id'],
                ]
            );
            $act = 'HACOS_CUSTOMER_API_ACCOUNT_CREATED';
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $act,
            'customer_api_account',
            $targetId,
            ['account_code' => $accountCode, 'user_id' => $userId, 'status' => $status],
            'success',
            $request
        );

        $saved = $db->fetchOne(
            'SELECT a.*, u.full_name AS customer_name, u.email AS customer_email, u.wallet_balance AS user_wallet_balance
             FROM hacos_customer_api_accounts a
             LEFT JOIN users u ON u.id = a.user_id
             WHERE a.id = :id LIMIT 1',
            ['id' => $targetId]
        );
        if ($saved) {
            $saved['allowed_service_codes'] = json_decode((string)($saved['allowed_service_codes_json'] ?? '[]'), true) ?: [];
            $saved['rpm_limit'] = (int)$saved['rpm_limit'];
            $saved['daily_request_limit'] = (int)$saved['daily_request_limit'];
            $saved['monthly_request_limit'] = (int)$saved['monthly_request_limit'];
            $saved['monthly_spend_cap_ngn'] = (float)$saved['monthly_spend_cap_ngn'];
            $saved['user_wallet_balance'] = (float)($saved['user_wallet_balance'] ?? 0);
            unset($saved['allowed_service_codes_json']);
        }
        return $saved ?: [];
    }

    /**
     * Generates a cryptographically strong API key, stores ONLY its SHA-256 hash & prefix,
     * and returns the plaintext secret ONCE.
     */
    public static function issueApiKey(Database $db, array $ctx, string $accountId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $account = $db->fetchOne('SELECT * FROM hacos_customer_api_accounts WHERE id = :id LIMIT 1', ['id' => $accountId]);
        if (!$account) {
            Response::notFound('Customer API account not found.');
        }

        $label = mb_substr(trim((string)($payload['key_label'] ?? 'Primary API Key')), 0, 100) ?: 'Primary API Key';
        $allowedCodes = is_array($payload['allowed_service_codes'] ?? null)
            ? json_encode(array_values(array_unique(array_filter(array_map('strval', $payload['allowed_service_codes'])))))
            : null;
        $rpmOverride = isset($payload['rpm_limit_override']) && $payload['rpm_limit_override'] !== '' && $payload['rpm_limit_override'] !== null
            ? max(1, min(10000, (int)$payload['rpm_limit_override']))
            : null;
        $expiresAt = trim((string)($payload['expires_at'] ?? '')) ?: null;

        $plaintextKey = 'hbk_live_' . bin2hex(random_bytes(16));
        $keyPrefix = substr($plaintextKey, 0, 14);
        $keyHash = hash('sha256', $plaintextKey);
        $secretMasked = $keyPrefix . '...' . substr($plaintextKey, -4);
        $keyId = 'ckey_' . substr(bin2hex(random_bytes(8)), 0, 15);

        $db->execute(
            'INSERT INTO hacos_customer_api_keys
             (id, api_account_id, user_id, key_label, key_prefix, key_hash, secret_masked,
              allowed_service_codes_json, rpm_limit_override, status, expires_at, created_by_user_id)
             VALUES
             (:id, :aid, :uid, :lbl, :pfx, :kh, :msk, :asc, :rpm, "active", :exp, :cby)',
            [
                'id' => $keyId,
                'aid' => $accountId,
                'uid' => $account['user_id'],
                'lbl' => $label,
                'pfx' => $keyPrefix,
                'kh' => $keyHash,
                'msk' => $secretMasked,
                'asc' => $allowedCodes,
                'rpm' => $rpmOverride,
                'exp' => $expiresAt,
                'cby' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_CUSTOMER_API_KEY_ISSUED',
            'customer_api_key',
            $keyId,
            ['api_account_id' => $accountId, 'key_label' => $label, 'key_prefix' => $keyPrefix],
            'success',
            $request
        );

        $safeRecord = $db->fetchOne(
            'SELECT k.id, k.api_account_id, k.user_id, k.key_label, k.key_prefix, k.secret_masked,
                    k.allowed_service_codes_json, k.rpm_limit_override, k.status, k.expires_at, k.created_at,
                    a.account_code
             FROM hacos_customer_api_keys k
             LEFT JOIN hacos_customer_api_accounts a ON a.id = k.api_account_id
             WHERE k.id = :id LIMIT 1',
            ['id' => $keyId]
        );
        if ($safeRecord) {
            $safeRecord['allowed_service_codes'] = json_decode((string)($safeRecord['allowed_service_codes_json'] ?? 'null'), true);
            unset($safeRecord['allowed_service_codes_json']);
        }

        return [
            'api_key' => $safeRecord ?: [],
            'plaintext_key_once' => $plaintextKey,
            'one_time_secret_warning' => 'Copy this API key now. Only its SHA-256 digest is stored on the server.',
        ];
    }

    public static function revokeApiKey(Database $db, array $ctx, string $keyId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $existing = $db->fetchOne('SELECT id, api_account_id, key_prefix, status FROM hacos_customer_api_keys WHERE id = :id LIMIT 1', ['id' => $keyId]);
        if (!$existing) {
            Response::notFound('Customer API key not found.');
        }

        $db->execute(
            'UPDATE hacos_customer_api_keys SET status = "revoked", revoked_by_user_id = :rby, revoked_at = NOW() WHERE id = :id',
            ['rby' => $ctx['user_id'], 'id' => $keyId]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_CUSTOMER_API_KEY_REVOKED',
            'customer_api_key',
            $keyId,
            ['key_prefix' => $existing['key_prefix']],
            'success',
            $request
        );

        return ['id' => $keyId, 'status' => 'revoked'];
    }

    /**
     * Evaluate pricing, safeguard locks, idempotency, and optionally execute atomic NGN wallet debit.
     */
    public static function executeCustomerUsage(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $accountId = trim((string)($payload['api_account_id'] ?? ''));
        $serviceId = trim((string)($payload['service_id'] ?? ''));
        $units = max(1, min(10000, (int)($payload['units_consumed'] ?? 1)));
        $mode = strtolower(trim((string)($payload['mode'] ?? 'dry_run')));
        $fxNgnPerUsd = max(100.0, (float)($payload['fx_ngn_per_usd'] ?? 1600.0));
        $idempotencyKey = mb_substr(trim((string)($payload['idempotency_key'] ?? '')), 0, 120) ?: null;

        if (!in_array($mode, ['dry_run', 'live_charge'], true)) {
            Response::error('mode must be dry_run or live_charge.', 422);
        }
        if ($accountId === '' || $serviceId === '') {
            Response::error('api_account_id and service_id are required.', 422);
        }

        // Idempotency check BEFORE executing or debiting
        if ($idempotencyKey !== null) {
            $existingLog = $db->fetchOne(
                'SELECT * FROM hacos_customer_api_usage_logs WHERE idempotency_key = :ik LIMIT 1',
                ['ik' => $idempotencyKey]
            );
            if ($existingLog) {
                $existingLog['units_consumed'] = (int)$existingLog['units_consumed'];
                $existingLog['internal_provider_cost_usd'] = (float)$existingLog['internal_provider_cost_usd'];
                $existingLog['customer_selling_price_usd'] = (float)$existingLog['customer_selling_price_usd'];
                $existingLog['customer_charged_amount_ngn'] = (float)$existingLog['customer_charged_amount_ngn'];
                $existingLog['gross_margin_usd'] = (float)$existingLog['gross_margin_usd'];
                return [
                    'usage_log' => $existingLog,
                    'idempotent_replay' => true,
                    'blocked' => $existingLog['status'] === 'blocked',
                    'block_reason' => $existingLog['block_reason'],
                ];
            }
        }

        $account = $db->fetchOne('SELECT * FROM hacos_customer_api_accounts WHERE id = :id LIMIT 1', ['id' => $accountId]);
        $service = $db->fetchOne(
            'SELECT s.*, p.vendor_type, p.provider_code, m.pricing_version AS model_pricing_version
             FROM hacos_commercial_services s
             LEFT JOIN hacos_ai_providers p ON p.id = s.provider_id
             LEFT JOIN hacos_ai_models m ON m.id = s.model_id
             WHERE s.id = :id LIMIT 1',
            ['id' => $serviceId]
        );
        if (!$account || !$service) {
            Response::notFound('Customer API account or commercial service not found.');
        }

        $authGate = self::getAuthorizationGate($db);
        $userId = (string)$account['user_id'];

        // Pricing calculation (check active override first)
        $override = $db->fetchOne(
            'SELECT * FROM hacos_commercial_customer_overrides
             WHERE user_id = :uid AND service_id = :sid AND status = "active"
               AND (expires_at IS NULL OR expires_at > NOW())
             LIMIT 1',
            ['uid' => $userId, 'sid' => $serviceId]
        );

        $unitCustomerUsd = ($override && $override['custom_price_usd'] !== null)
            ? (float)$override['custom_price_usd']
            : (float)$service['customer_price_usd'];
        $discountPct = $override ? (float)$override['discount_pct'] : 0.0;
        if ($discountPct > 0) {
            $unitCustomerUsd = round($unitCustomerUsd * (1.0 - ($discountPct / 100.0)), 6);
        }
        $minChargeUsd = ($override && $override['custom_min_charge_usd'] !== null)
            ? (float)$override['custom_min_charge_usd']
            : (float)$service['min_charge_usd'];

        $totalInternalCostUsd = round(((float)$service['internal_provider_cost_usd']) * $units, 6);
        $totalCustomerUsd = round(max($minChargeUsd, $unitCustomerUsd * $units), 6);

        $unitCustomerNgn = ($override && $override['custom_price_ngn'] !== null)
            ? (float)$override['custom_price_ngn']
            : (float)$service['customer_price_ngn'];
        if ($discountPct > 0 && $unitCustomerNgn > 0) {
            $unitCustomerNgn = round($unitCustomerNgn * (1.0 - ($discountPct / 100.0)), 2);
        }
        $totalChargeNgn = $unitCustomerNgn > 0
            ? round(max($minChargeUsd * $fxNgnPerUsd, $unitCustomerNgn * $units), 2)
            : round($totalCustomerUsd * $fxNgnPerUsd, 2);

        $grossMarginUsd = round($totalCustomerUsd - $totalInternalCostUsd, 6);

        // Determine latest pricing version & provider cost snapshot ids
        $pvRow = $db->fetchOne(
            'SELECT id FROM hacos_commercial_pricing_versions WHERE service_id = :sid ORDER BY version_number DESC LIMIT 1',
            ['sid' => $serviceId]
        );
        $csRow = !empty($service['model_id'])
            ? $db->fetchOne('SELECT id FROM hacos_provider_cost_snapshots WHERE model_id = :mid ORDER BY version_number DESC LIMIT 1', ['mid' => $service['model_id']])
            : null;

        // Enforce Commercialization & Runware Standalone Resale Safeguards
        $blockReason = null;
        $isRunware = strtolower((string)($service['vendor_type'] ?? '')) === 'runware';
        if ($isRunware && !empty($authGate['runware_standalone_api_blocked'])) {
            $blockReason = 'RUNWARE_STANDALONE_RESALE_BLOCKED';
        } elseif (empty($authGate['customer_api_access_enabled'])) {
            $blockReason = 'CUSTOMER_API_ACCESS_DISABLED_BY_CEO_GATE';
        } elseif ($mode === 'live_charge' && empty($authGate['live_wallet_billing_enabled'])) {
            $blockReason = 'LIVE_WALLET_BILLING_DISABLED_BY_CEO_GATE';
        } elseif (($account['status'] ?? '') !== 'active') {
            $blockReason = 'CUSTOMER_API_ACCOUNT_NOT_ACTIVE';
        } elseif (($service['availability_status'] ?? '') !== 'available') {
            $blockReason = 'COMMERCIAL_SERVICE_NOT_AVAILABLE';
        } else {
            $acctAllowed = json_decode((string)($account['allowed_service_codes_json'] ?? '[]'), true) ?: [];
            if (!empty($acctAllowed) && !in_array($service['service_code'], $acctAllowed, true)) {
                $blockReason = 'SERVICE_NOT_ALLOWLISTED_FOR_ACCOUNT';
            }
        }

        $logId = 'cul_' . substr(bin2hex(random_bytes(8)), 0, 16);
        $requestId = 'creq_' . bin2hex(random_bytes(6));

        if ($blockReason !== null) {
            $db->execute(
                'INSERT INTO hacos_customer_api_usage_logs
                 (id, request_id, idempotency_key, api_account_id, user_id, service_id, pricing_version_id,
                  provider_id, model_id, cost_snapshot_id, units_consumed, internal_provider_cost_usd,
                  customer_selling_price_usd, customer_charged_amount_ngn, gross_margin_usd, status, block_reason)
                 VALUES
                 (:id, :req, :ik, :aid, :uid, :sid, :pvid, :pid, :mid, :csid, :uc, :ipc, :csp, :ccn, :gm, "blocked", :br)',
                [
                    'id' => $logId, 'req' => $requestId, 'ik' => $idempotencyKey, 'aid' => $accountId,
                    'uid' => $userId, 'sid' => $serviceId, 'pvid' => $pvRow['id'] ?? null,
                    'pid' => $service['provider_id'], 'mid' => $service['model_id'], 'csid' => $csRow['id'] ?? null,
                    'uc' => $units, 'ipc' => $totalInternalCostUsd, 'csp' => $totalCustomerUsd,
                    'ccn' => $totalChargeNgn, 'gm' => $grossMarginUsd, 'br' => $blockReason,
                ]
            );
            $logged = $db->fetchOne('SELECT * FROM hacos_customer_api_usage_logs WHERE id = :id LIMIT 1', ['id' => $logId]);
            if ($mode === 'live_charge') {
                Response::error(
                    "Commercial billing execution blocked: {$blockReason}.",
                    403,
                    ['usage_log' => $logged, 'block_reason' => $blockReason],
                    $blockReason
                );
            }
            return [
                'usage_log' => $logged,
                'idempotent_replay' => false,
                'blocked' => true,
                'block_reason' => $blockReason,
            ];
        }

        $walletTxId = null;
        $finalStatus = 'dry_run';
        if ($mode === 'live_charge') {
            if ($totalChargeNgn <= 0) {
                Response::error('Calculated NGN charge must be greater than zero for live_charge.', 422);
            }
            try {
                $walletService = new WalletService();
                $tx = $walletService->debit(
                    $userId,
                    $totalChargeNgn,
                    'hacos_commercial_api',
                    'HCAPI-' . strtoupper(substr(bin2hex(random_bytes(5)), 0, 10)),
                    "Commercial AI API usage: {$service['service_name']} ({$units} unit(s))",
                    'internal',
                    [
                        'service_id' => $serviceId,
                        'service_code' => $service['service_code'],
                        'units_consumed' => $units,
                        'customer_price_usd' => $totalCustomerUsd,
                    ],
                    $idempotencyKey
                );
                $walletTxId = (string)($tx['transaction_id'] ?? '');
                $finalStatus = 'success';
            } catch (Throwable $e) {
                $db->execute(
                    'INSERT INTO hacos_customer_api_usage_logs
                     (id, request_id, idempotency_key, api_account_id, user_id, service_id, pricing_version_id,
                      provider_id, model_id, cost_snapshot_id, units_consumed, internal_provider_cost_usd,
                      customer_selling_price_usd, customer_charged_amount_ngn, gross_margin_usd, status, block_reason)
                     VALUES
                     (:id, :req, :ik, :aid, :uid, :sid, :pvid, :pid, :mid, :csid, :uc, :ipc, :csp, :ccn, :gm, "failed", :br)',
                    [
                        'id' => $logId, 'req' => $requestId, 'ik' => $idempotencyKey, 'aid' => $accountId,
                        'uid' => $userId, 'sid' => $serviceId, 'pvid' => $pvRow['id'] ?? null,
                        'pid' => $service['provider_id'], 'mid' => $service['model_id'], 'csid' => $csRow['id'] ?? null,
                        'uc' => $units, 'ipc' => $totalInternalCostUsd, 'csp' => $totalCustomerUsd,
                        'ccn' => $totalChargeNgn, 'gm' => $grossMarginUsd, 'br' => mb_substr($e->getMessage(), 0, 160),
                    ]
                );
                Response::error('Wallet billing failed: ' . $e->getMessage(), 422, null, 'COMMERCIAL_WALLET_DEBIT_FAILED');
            }
        }

        $db->execute(
            'INSERT INTO hacos_customer_api_usage_logs
             (id, request_id, idempotency_key, api_account_id, user_id, service_id, pricing_version_id,
              provider_id, model_id, cost_snapshot_id, units_consumed, internal_provider_cost_usd,
              customer_selling_price_usd, customer_charged_amount_ngn, actual_provider_cost_usd, gross_margin_usd,
              wallet_transaction_id, status)
             VALUES
             (:id, :req, :ik, :aid, :uid, :sid, :pvid, :pid, :mid, :csid, :uc, :ipc, :csp, :ccn, :ipc2, :gm, :wtx, :st)',
            [
                'id' => $logId, 'req' => $requestId, 'ik' => $idempotencyKey, 'aid' => $accountId,
                'uid' => $userId, 'sid' => $serviceId, 'pvid' => $pvRow['id'] ?? null,
                'pid' => $service['provider_id'], 'mid' => $service['model_id'], 'csid' => $csRow['id'] ?? null,
                'uc' => $units, 'ipc' => $totalInternalCostUsd, 'csp' => $totalCustomerUsd,
                'ccn' => $totalChargeNgn, 'ipc2' => $finalStatus === 'success' ? $totalInternalCostUsd : null,
                'gm' => $grossMarginUsd, 'wtx' => $walletTxId, 'st' => $finalStatus,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_COMMERCIAL_USAGE_' . strtoupper($finalStatus),
            'customer_api_usage',
            $logId,
            [
                'service_code' => $service['service_code'],
                'units_consumed' => $units,
                'customer_charged_amount_ngn' => $totalChargeNgn,
                'gross_margin_usd' => $grossMarginUsd,
            ],
            'success',
            $request
        );

        $logged = $db->fetchOne('SELECT * FROM hacos_customer_api_usage_logs WHERE id = :id LIMIT 1', ['id' => $logId]);
        return [
            'usage_log' => $logged,
            'idempotent_replay' => false,
            'blocked' => false,
            'block_reason' => null,
        ];
    }

    private static function mapRunwareCategory(string $raw): string
    {
        $v = strtolower(trim($raw));
        if (str_contains($v, 'video')) return 'video';
        if (str_contains($v, 'audio') || str_contains($v, 'tts')) return 'audio_tts';
        if (str_contains($v, 'text') || str_contains($v, 'llm')) return 'text';
        return 'image';
    }

    private static function generateUuidV4(): string
    {
        $data = random_bytes(16);
        $data[6] = chr((ord($data[6]) & 0x0f) | 0x40);
        $data[8] = chr((ord($data[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));
    }
}
