<?php
/**
 * @file ServiceVisibilityService.php
 * Superadmin-controlled, backend-enforced service & category visibility RBAC.
 *
 * Scopes (highest -> lowest precedence):
 *   1. staff  — applies strictly to the named staff/admin user ID (NEVER affects customers!)
 *   2. group  — applies to a matching user role group (e.g. 'admin', 'manager', 'staff', 'customer')
 *   3. global — applies to all non-superadmin users
 *
 * Match specificity within each scope:
 *   option_key > service_key > category_key > domain wildcard ('*')
 *
 * Category/alias normalization guarantees that rules saved with display/legacy
 * category keys (e.g. 'personalisation' vs 'personalization' vs 'additional_services')
 * or service aliases (e.g. 'express_personalization' vs 'nin_express_personalization')
 * match reliably everywhere across catalogs, pricing tables, and execution endpoints.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\Response;
use HambakTech\Core\Security;

class ServiceVisibilityService
{
    public const VALID_SCOPES = ['global', 'group', 'staff'];
    public const VALID_DOMAINS = [
        '*',
        'additional_services',
        'verification',
        'modification',
        'telecom',
        'enrolment',
    ];
    private const STAFF_ROLES = ['superadmin', 'admin', 'manager', 'staff'];

    private const SERVICE_KEY_ALIASES = [
        'express_personalization' => 'nin_express_personalization',
        'expresspersonalization' => 'nin_express_personalization',
        'nin_express_personalisation' => 'nin_express_personalization',
        'express_personalisation' => 'nin_express_personalization',
        'personalization' => 'nin_personalization',
        'nin_personalisation' => 'nin_personalization',
        'personalisation' => 'nin_personalization',
        'personalization_2' => 'nin_personalization_2',
        'nin_personalisation_2' => 'nin_personalization_2',
        'personalisation_2' => 'nin_personalization_2',
        'ipe' => 'ipe_clearance',
        'self_mod_ipe' => 'modification_clearance',
        'self_mod_ipe_clearance' => 'modification_clearance',
        'npc' => 'npc_attestation',
        'delinking' => 'nin_delinking',
        'adult_enrolment' => 'bvn_enroll_adult',
        'adult_enrollment' => 'bvn_enroll_adult',
        'child_enrolment' => 'bvn_enroll_child',
        'child_enrollment' => 'bvn_enroll_child',
    ];

    private const CATEGORY_ALIASES = [
        'personalization' => 'personalisation',
        'nin_personalization' => 'personalisation',
        'nin_personalisation' => 'personalisation',
        'express_personalization' => 'personalisation',
        'express_personalisation' => 'personalisation',
        'nin_express_personalization' => 'personalisation',
        'nin_express_personalisation' => 'personalisation',
        'ipe' => 'ipe_clearance',
        'validation' => 'nin_validation',
        'modifications' => 'modification',
        'enrolments' => 'enrolment',
        'enrollments' => 'enrolment',
        'enrollment' => 'enrolment',
        'nin_verifications' => 'nin_verification',
        'bvn_verifications' => 'bvn_verification',
        'nin_modifications' => 'nin_modification',
        'bvn_modifications' => 'bvn_modification',
        'additional' => 'additional_services',
        'clearance_additional' => 'additional_services',
        'clearance_and_additional' => 'additional_services',
    ];

    private const SERVICE_IMPLIED_CATEGORIES = [
        'nin_express_personalization' => ['personalisation', 'additional_services'],
        'nin_personalization' => ['personalisation', 'additional_services'],
        'nin_personalization_2' => ['personalisation', 'additional_services'],
        'ipe_clearance' => ['clearance', 'ipe_clearance', 'additional_services'],
        'modification_clearance' => ['clearance', 'additional_services'],
        'nin_validation' => ['validation', 'nin_validation', 'additional_services'],
        'npc_attestation' => ['attestation', 'npc_attestation', 'additional_services'],
        'nin_delinking' => ['delinking', 'nin_delinking', 'additional_services'],
        'bvn_enroll_adult' => ['enrolment'],
        'bvn_enroll_child' => ['enrolment'],
    ];

    private static bool $schemaEnsured = false;

    public static function sendNoCacheHeaders(): void
    {
        if (!headers_sent()) {
            header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
            header('Pragma: no-cache');
            header('Expires: 0');
        }
    }

    public static function normalizeToken(?string $value): ?string
    {
        if ($value === null) {
            return null;
        }
        $clean = strtolower(trim($value));
        if ($clean === '') {
            return null;
        }
        $clean = preg_replace('/[\s\-\/]+/', '_', $clean) ?? $clean;
        $clean = preg_replace('/_+/', '_', $clean) ?? $clean;
        $clean = trim($clean, '_');
        return $clean !== '' ? $clean : null;
    }

    public static function canonicalServiceKey(?string $serviceKey): ?string
    {
        $norm = self::normalizeToken($serviceKey);
        if ($norm === null) {
            return null;
        }
        return self::SERVICE_KEY_ALIASES[$norm] ?? $norm;
    }

    public static function canonicalCategoryKey(?string $categoryKey): ?string
    {
        $norm = self::normalizeToken($categoryKey);
        if ($norm === null) {
            return null;
        }
        return self::CATEGORY_ALIASES[$norm] ?? $norm;
    }

    public static function inferDomainForServiceKey(?string $serviceKey, string $fallback = 'additional_services'): string
    {
        $sk = self::canonicalServiceKey($serviceKey);
        if ($sk === null) {
            return $fallback;
        }
        if (isset(self::SERVICE_IMPLIED_CATEGORIES[$sk])) {
            return in_array($sk, ['bvn_enroll_adult', 'bvn_enroll_child'], true) ? 'enrolment' : 'additional_services';
        }
        if (str_starts_with($sk, 'nin_mod') || str_starts_with($sk, 'bvn_mod') || $sk === 'nin_modification' || $sk === 'bvn_modification') {
            return 'modification';
        }
        if (
            str_starts_with($sk, 'nin_v') || str_starts_with($sk, 'bvn_v')
            || str_starts_with($sk, 'phone_v') || str_starts_with($sk, 'demo_v')
            || in_array($sk, ['vnin_verification', 'bvn_retrieval'], true)
        ) {
            return 'verification';
        }
        if (in_array($sk, ['data', 'airtime', 'airtime_pin', 'data_pin', 'airtime_swap', 'cable', 'electricity', 'exam', 'bulksms'], true)) {
            return 'telecom';
        }
        return $fallback;
    }

    /**
     * Collects every canonical category token that applies to a service lookup.
     *
     * @param string|array<int, string|null>|null $categoryKeyOrList
     * @return array<int, string>
     */
    private static function buildCategoryAliases(string $domain, string|array|null $categoryKeyOrList, ?string $canonicalSvc): array
    {
        $aliases = [];
        $list = is_array($categoryKeyOrList) ? $categoryKeyOrList : [$categoryKeyOrList];
        foreach ($list as $c) {
            $norm = self::normalizeToken($c);
            if ($norm !== null) {
                $aliases[$norm] = true;
                $canon = self::canonicalCategoryKey($norm);
                if ($canon !== null) {
                    $aliases[$canon] = true;
                }
            }
        }
        if ($domain !== '*' && $domain !== '') {
            $dNorm = self::normalizeToken($domain);
            if ($dNorm !== null) {
                $aliases[$dNorm] = true;
            }
        }
        if ($canonicalSvc !== null && isset(self::SERVICE_IMPLIED_CATEGORIES[$canonicalSvc])) {
            foreach (self::SERVICE_IMPLIED_CATEGORIES[$canonicalSvc] as $implied) {
                $aliases[$implied] = true;
                $canon = self::canonicalCategoryKey($implied);
                if ($canon !== null) {
                    $aliases[$canon] = true;
                }
            }
        }
        // Heuristic fallback for future modification/verification keys
        if ($canonicalSvc !== null) {
            if (str_contains($canonicalSvc, 'personalization') || str_contains($canonicalSvc, 'personalisation')) {
                $aliases['personalisation'] = true;
                $aliases['additional_services'] = true;
            }
            if (str_starts_with($canonicalSvc, 'nin_mod')) {
                $aliases['nin_modification'] = true;
                $aliases['modification'] = true;
            } elseif (str_starts_with($canonicalSvc, 'bvn_mod')) {
                $aliases['bvn_modification'] = true;
                $aliases['modification'] = true;
            } elseif (str_starts_with($canonicalSvc, 'bvn_enroll') || str_starts_with($canonicalSvc, 'nin_enroll')) {
                $aliases['enrolment'] = true;
            }
        }
        return array_keys($aliases);
    }

    public static function ensureSchema(Database $db): void
    {
        if (self::$schemaEnsured) {
            return;
        }
        try {
            $db->execute(
                'CREATE TABLE IF NOT EXISTS `service_visibility_rules` (
                    `id` CHAR(36) NOT NULL,
                    `scope_type` VARCHAR(20) NOT NULL DEFAULT \'staff\',
                    `target_user_id` VARCHAR(64) NULL,
                    `target_group` VARCHAR(40) NULL,
                    `service_domain` VARCHAR(48) NOT NULL DEFAULT \'additional_services\',
                    `category_key` VARCHAR(64) NULL,
                    `service_key` VARCHAR(80) NULL,
                    `option_key` VARCHAR(64) NULL,
                    `is_enabled` TINYINT(1) NOT NULL DEFAULT 0,
                    `reason` VARCHAR(500) NULL,
                    `updated_by_id` VARCHAR(64) NULL,
                    `updated_by_name` VARCHAR(160) NULL,
                    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    PRIMARY KEY (`id`),
                    KEY `idx_vis_scope_user` (`scope_type`, `target_user_id`),
                    KEY `idx_vis_scope_group` (`scope_type`, `target_group`),
                    KEY `idx_vis_domain_svc` (`service_domain`, `service_key`),
                    KEY `idx_vis_enabled` (`is_enabled`)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            self::$schemaEnsured = true;
        } catch (Throwable $e) {
            Security::logPrivateError('ServiceVisibilitySchema', $e->getMessage());
        }
    }

    /**
     * Loads candidate rules relevant to a given user once.
     */
    private static function fetchCandidateRulesForUser(Database $db, ?array $user, ?string $domain = null): array
    {
        self::ensureSchema($db);
        $userId = trim((string)($user['id'] ?? ''));
        $role = strtolower(trim((string)($user['role'] ?? 'customer')));
        $isStaffUser = in_array($role, self::STAFF_ROLES, true);

        if ($role === 'superadmin') {
            return [];
        }

        $sql = 'SELECT id, scope_type, target_user_id, target_group, service_domain, category_key, service_key, option_key, is_enabled, reason
                FROM service_visibility_rules
                WHERE (
                  (scope_type = "global")
                  OR (scope_type = "group" AND LOWER(target_group) = :role)
                  OR (:is_staff = 1 AND scope_type = "staff" AND target_user_id = :uid)
                )';
        $params = [
            'role' => $role,
            'is_staff' => $isStaffUser ? 1 : 0,
            'uid' => $userId,
        ];
        if ($domain !== null && $domain !== '' && $domain !== '*') {
            $sql .= ' AND (service_domain = :dom OR service_domain = "*")';
            $params['dom'] = strtolower(trim($domain));
        }

        try {
            return $db->fetchAll($sql, $params);
        } catch (Throwable) {
            return [];
        }
    }

    /**
     * Checks whether a given user is allowed to see/use a service, category, or option.
     * Superadmin is NEVER locked out of their own platform by any rule.
     *
     * @param string|array<int, string|null>|null $categoryKey
     */
    public static function isAllowed(
        Database $db,
        ?array $user,
        string $domain,
        string|array|null $categoryKey = null,
        ?string $serviceKey = null,
        ?string $optionKey = null,
        ?array $preloadedRules = null
    ): array {
        $userId = trim((string)($user['id'] ?? ''));
        $role = strtolower(trim((string)($user['role'] ?? 'customer')));
        $isStaffUser = in_array($role, self::STAFF_ROLES, true);

        if ($role === 'superadmin') {
            return ['allowed' => true, 'reason' => null, 'rule_id' => null];
        }

        $dom = strtolower(trim($domain)) ?: '*';
        $canonSvc = self::canonicalServiceKey($serviceKey);
        $opt = self::normalizeToken($optionKey);
        $catAliases = self::buildCategoryAliases($dom, $categoryKey, $canonSvc);

        $rules = $preloadedRules ?? self::fetchCandidateRulesForUser($db, $user, $dom === '*' ? null : $dom);
        if (empty($rules)) {
            return ['allowed' => true, 'reason' => null, 'rule_id' => null];
        }

        $globalBest = null;
        $globalBestScore = -1;
        $globalOptBest = null;
        $globalOptBestScore = -1;
        $bestRule = null;
        $bestScore = -1;

        foreach ($rules as $r) {
            $rScope = strtolower(trim((string)($r['scope_type'] ?? '')));
            // Extra defense: staff rules NEVER affect non-staff customers or other staff
            if ($rScope === 'staff' && (!$isStaffUser || $userId === '' || (string)($r['target_user_id'] ?? '') !== $userId)) {
                continue;
            }
            if ($rScope === 'group' && strtolower(trim((string)($r['target_group'] ?? ''))) !== $role) {
                continue;
            }

            $rDom = strtolower(trim((string)($r['service_domain'] ?? '*')));
            $rCatRaw = self::normalizeToken($r['category_key'] ?? null);
            $rCatCanon = self::canonicalCategoryKey($rCatRaw);
            $rSvc = self::canonicalServiceKey($r['service_key'] ?? null);
            $rOpt = self::normalizeToken($r['option_key'] ?? null);

            if ($rDom !== '*' && $dom !== '*' && $rDom !== $dom) {
                continue;
            }

            // Option-level rules only apply when querying that exact option (never hide parent service).
            if ($rOpt !== null && $rOpt !== $opt) {
                continue;
            }

            if ($rSvc !== null) {
                // Match on canonical service_key regardless of whether category_key was stored as
                // 'personalisation' vs 'additional_services'.
                if ($rSvc !== $canonSvc) {
                    continue;
                }
            } elseif ($rCatRaw !== null) {
                // Category-level rule: match raw OR canonical token against all service category aliases.
                $catMatched = in_array($rCatRaw, $catAliases, true)
                    || ($rCatCanon !== null && in_array($rCatCanon, $catAliases, true));
                if (!$catMatched) {
                    continue;
                }
            }

            $specScore = ($rDom !== '*' ? 10 : 0)
                + ($rCatRaw !== null ? 20 : 0)
                + ($rSvc !== null ? 40 : 0)
                + ($rOpt !== null ? 80 : 0);

            if ($rScope === 'global') {
                if ($rOpt !== null) {
                    if ($specScore > $globalOptBestScore) {
                        $globalOptBestScore = $specScore;
                        $globalOptBest = $r;
                    }
                } else {
                    if ($specScore > $globalBestScore) {
                        $globalBestScore = $specScore;
                        $globalBest = $r;
                    }
                }
                continue;
            }

            $scopeWeight = match ($rScope) {
                'staff' => 300,
                'group' => 200,
                default => 0,
            };
            $totalScore = $scopeWeight + $specScore;

            if ($totalScore > $bestScore) {
                $bestScore = $totalScore;
                $bestRule = $r;
            }
        }

        // STRICT HIERARCHY: A matching Global block (is_enabled = 0) ALWAYS wins.
        // No group or staff allow rule (and no global option allow rule) can bypass it.
        if ($globalBest !== null && ((int)($globalBest['is_enabled'] ?? 1)) === 0) {
            $reason = trim((string)($globalBest['reason'] ?? ''));
            return [
                'allowed' => false,
                'reason' => $reason !== '' ? $reason : 'This service is currently disabled globally by the Superadmin.',
                'rule_id' => (string)($globalBest['id'] ?? ''),
            ];
        }
        if ($globalOptBest !== null && ((int)($globalOptBest['is_enabled'] ?? 1)) === 0) {
            $reason = trim((string)($globalOptBest['reason'] ?? ''));
            return [
                'allowed' => false,
                'reason' => $reason !== '' ? $reason : 'This service option is currently disabled globally by the Superadmin.',
                'rule_id' => (string)($globalOptBest['id'] ?? ''),
            ];
        }

        // No global block matched; apply staff/group override if present, otherwise global allow rule.
        $effectiveRule = $bestRule ?? $globalOptBest ?? $globalBest;
        if ($effectiveRule === null) {
            return ['allowed' => true, 'reason' => null, 'rule_id' => null];
        }

        $enabled = ((int)($effectiveRule['is_enabled'] ?? 1)) === 1;
        $reason = trim((string)($effectiveRule['reason'] ?? ''));
        return [
            'allowed' => $enabled,
            'reason' => !$enabled
                ? ($reason !== '' ? $reason : 'This service is restricted for your account by the Superadmin.')
                : null,
            'rule_id' => (string)($effectiveRule['id'] ?? ''),
        ];
    }

    /**
     * Backend gate: sends no-cache headers and responds HTTP 403 immediately if disabled.
     *
     * @param string|array<int, string|null>|null $categoryKey
     */
    public static function assertAllowedOrForbidden(
        Database $db,
        ?array $user,
        string $domain,
        string|array|null $categoryKey = null,
        ?string $serviceKey = null,
        ?string $optionKey = null
    ): void {
        $check = self::isAllowed($db, $user, $domain, $categoryKey, $serviceKey, $optionKey);
        if (empty($check['allowed'])) {
            self::sendNoCacheHeaders();
            $msg = !empty($check['reason'])
                ? (string)$check['reason']
                : 'You do not have permission to access this service.';
            Response::error($msg, 403, [
                'service_domain' => $domain,
                'service_key' => $serviceKey,
                'option_key' => $optionKey,
                'rule_id' => $check['rule_id'] ?? null,
            ], 'SERVICE_ACCESS_RESTRICTED');
        }
    }

    /**
     * Filters an array of catalog service rows for the authenticated user,
     * including stripping disabled option-level entries (slip types / subtypes).
     */
    public static function filterServicesForUser(Database $db, ?array $user, string $domain, array $services): array
    {
        $role = strtolower(trim((string)($user['role'] ?? 'customer')));
        if ($role === 'superadmin' || empty($services)) {
            return $services;
        }
        $preloaded = self::fetchCandidateRulesForUser($db, $user, $domain);
        if (empty($preloaded)) {
            return $services;
        }

        $hasOptionRules = false;
        foreach ($preloaded as $r) {
            if (!empty($r['option_key'])) {
                $hasOptionRules = true;
                break;
            }
        }

        $filtered = [];
        foreach ($services as $svc) {
            $sk = isset($svc['service_key'])
                ? (string)$svc['service_key']
                : (isset($svc['key']) ? (string)$svc['key'] : null);
            $catList = [
                $svc['category_code'] ?? null,
                $svc['category_label'] ?? null,
                $svc['category'] ?? null,
            ];
            $effDomain = $domain !== '*' ? $domain : self::inferDomainForServiceKey($sk, 'additional_services');
            $check = self::isAllowed($db, $user, $effDomain, $catList, $sk, null, $preloaded);
            if (empty($check['allowed'])) {
                continue;
            }

            if ($hasOptionRules && is_array($svc)) {
                foreach (['slip_type_options', 'slip_options', 'subtypes', 'subtype_options'] as $optField) {
                    if (!empty($svc[$optField]) && is_array($svc[$optField])) {
                        $keptOpts = [];
                        foreach ($svc[$optField] as $optItem) {
                            $optKey = is_array($optItem)
                                ? (string)($optItem['key'] ?? $optItem['id'] ?? $optItem['code'] ?? $optItem['value'] ?? '')
                                : (string)$optItem;
                            if ($optKey === '') {
                                $keptOpts[] = $optItem;
                                continue;
                            }
                            $optCheck = self::isAllowed($db, $user, $effDomain, $catList, $sk, $optKey, $preloaded);
                            if (!empty($optCheck['allowed'])) {
                                $keptOpts[] = $optItem;
                            }
                        }
                        $svc[$optField] = array_values($keptOpts);
                    }
                }
            }

            $filtered[] = $svc;
        }
        return array_values($filtered);
    }

    /**
     * Returns the effective non-sensitive restriction summary for the currently authenticated user.
     * Used by GET /api/me/service-visibility so dashboards/menus stay perfectly synced with backend rules.
     */
    public static function getUserRestrictions(Database $db, ?array $user): array
    {
        $role = strtolower(trim((string)($user['role'] ?? 'customer')));
        if ($role === 'superadmin') {
            return [
                'is_superadmin' => true,
                'disabled_domains' => [],
                'disabled_categories' => [],
                'disabled_services' => [],
                'disabled_options' => [],
                'active_rules_count' => 0,
            ];
        }

        $rules = self::fetchCandidateRulesForUser($db, $user, null);
        if (empty($rules)) {
            return [
                'is_superadmin' => false,
                'disabled_domains' => [],
                'disabled_categories' => [],
                'disabled_services' => [],
                'disabled_options' => [],
                'active_rules_count' => 0,
            ];
        }

        $disabledDomains = [];
        $disabledCategories = [];
        $disabledServices = [];
        $disabledOptions = [];

        foreach ($rules as $r) {
            if (((int)($r['is_enabled'] ?? 1)) !== 0) {
                continue;
            }
            $rDom = strtolower(trim((string)($r['service_domain'] ?? '*')));
            $rCat = self::canonicalCategoryKey($r['category_key'] ?? null);
            $rSvc = self::canonicalServiceKey($r['service_key'] ?? null);
            $rOpt = self::normalizeToken($r['option_key'] ?? null);

            if ($rOpt !== null) {
                $optCheck = self::isAllowed($db, $user, $rDom, $rCat, $rSvc, $rOpt, $rules);
                if (empty($optCheck['allowed'])) {
                    $disabledOptions[] = [
                        'service_domain' => $rDom,
                        'service_key' => $rSvc,
                        'option_key' => $rOpt,
                    ];
                }
            } elseif ($rSvc !== null) {
                $svcCheck = self::isAllowed($db, $user, $rDom, $rCat, $rSvc, null, $rules);
                if (empty($svcCheck['allowed'])) {
                    $disabledServices[$rSvc] = true;
                }
            } elseif ($rCat !== null) {
                $catCheck = self::isAllowed($db, $user, $rDom, $rCat, null, null, $rules);
                if (empty($catCheck['allowed'])) {
                    $disabledCategories[$rCat] = true;
                }
            } elseif ($rDom !== '*') {
                $domCheck = self::isAllowed($db, $user, $rDom, null, null, null, $rules);
                if (empty($domCheck['allowed'])) {
                    $disabledDomains[$rDom] = true;
                }
            }
        }

        // Also resolve concrete service_keys from service_catalogue blocked by category/domain rules
        try {
            $catalogRows = $db->fetchAll(
                'SELECT s.service_key, c.code AS category_code, c.name AS category_name
                 FROM service_catalogue s
                 LEFT JOIN service_categories c ON c.id = s.category_id
                 WHERE s.is_active = 1'
            );
            foreach ($catalogRows as $row) {
                $sk = self::canonicalServiceKey((string)($row['service_key'] ?? ''));
                if ($sk === null) {
                    continue;
                }
                $catCode = (string)($row['category_code'] ?? '');
                $effDomain = match ($catCode) {
                    'nin_verification', 'bvn_verification', 'verification' => 'verification',
                    'nin_modification', 'bvn_modification', 'modification' => 'modification',
                    'enrolment', 'enrollment' => 'enrolment',
                    'telecom' => 'telecom',
                    default => self::inferDomainForServiceKey($sk, 'additional_services'),
                };
                $check = self::isAllowed(
                    $db,
                    $user,
                    $effDomain,
                    [$catCode, $row['category_name'] ?? null],
                    $sk,
                    null,
                    $rules
                );
                if (empty($check['allowed'])) {
                    $disabledServices[$sk] = true;
                }
            }
        } catch (Throwable) {
        }

        return [
            'is_superadmin' => false,
            'disabled_domains' => array_keys($disabledDomains),
            'disabled_categories' => array_keys($disabledCategories),
            'disabled_services' => array_keys($disabledServices),
            'disabled_options' => $disabledOptions,
            'active_rules_count' => count($rules),
        ];
    }

    public static function listRules(Database $db): array
    {
        self::ensureSchema($db);
        return $db->fetchAll(
            'SELECT r.*,
                    u.full_name AS target_user_name,
                    u.email AS target_user_email,
                    u.role AS target_user_role
             FROM service_visibility_rules r
             LEFT JOIN users u ON u.id = r.target_user_id
             ORDER BY r.updated_at DESC, r.created_at DESC'
        );
    }

    public static function upsertRule(Database $db, array $superadmin, array $payload): array
    {
        self::ensureSchema($db);

        $scope = strtolower(trim((string)($payload['scope_type'] ?? 'staff')));
        if (!in_array($scope, self::VALID_SCOPES, true)) {
            throw new \InvalidArgumentException('Invalid scope_type. Use global, group, or staff.');
        }

        $targetUserId = null;
        $targetGroup = null;
        if ($scope === 'staff') {
            $targetUserId = trim((string)($payload['target_user_id'] ?? ''));
            if ($targetUserId === '') {
                throw new \InvalidArgumentException('Please select a target staff account.');
            }
            $staffRow = $db->fetchOne('SELECT id, role, full_name FROM users WHERE id = :id LIMIT 1', ['id' => $targetUserId]);
            if (!$staffRow) {
                throw new \InvalidArgumentException('Target staff account was not found.');
            }
            if (!in_array(strtolower((string)($staffRow['role'] ?? '')), self::STAFF_ROLES, true)) {
                throw new \InvalidArgumentException('Staff visibility rules can only target staff/admin/manager accounts (never customers).');
            }
        } elseif ($scope === 'group') {
            $targetGroup = strtolower(trim((string)($payload['target_group'] ?? '')));
            if (!in_array($targetGroup, ['admin', 'manager', 'staff', 'customer'], true)) {
                throw new \InvalidArgumentException('Invalid target_group. Use admin, manager, staff, or customer.');
            }
        }

        $domain = strtolower(trim((string)($payload['service_domain'] ?? 'additional_services')));
        if (!in_array($domain, self::VALID_DOMAINS, true)) {
            throw new \InvalidArgumentException('Invalid service_domain selected.');
        }

        $serviceKey = self::canonicalServiceKey(isset($payload['service_key']) ? (string)$payload['service_key'] : null);
        $rawCat = isset($payload['category_key']) ? (string)$payload['category_key'] : null;
        $categoryKey = self::canonicalCategoryKey($rawCat);
        $optionKey = self::normalizeToken(isset($payload['option_key']) ? (string)$payload['option_key'] : null);
        $isEnabled = !empty($payload['is_enabled']) ? 1 : 0;
        $reason = trim((string)($payload['reason'] ?? ''));
        $reason = $reason !== '' ? mb_substr($reason, 0, 500) : null;

        // If a specific service_key was selected and category_key is empty or mismatched with service_catalogue,
        // align domain automatically (preserving category_key only when meaningful for category-wide rules).
        if ($serviceKey !== null) {
            if ($domain === 'additional_services' || $domain === '*') {
                // Verify real catalog row if present
                try {
                    $svcCatRow = $db->fetchOne(
                        'SELECT c.code AS category_code FROM service_catalogue s
                         LEFT JOIN service_categories c ON c.id = s.category_id
                         WHERE s.service_key = :sk LIMIT 1',
                        ['sk' => $serviceKey]
                    );
                    if ($svcCatRow && !empty($svcCatRow['category_code'])) {
                        $catCode = strtolower(trim((string)$svcCatRow['category_code']));
                        if ($domain !== '*' && in_array($catCode, ['nin_verification', 'bvn_verification'], true)) {
                            $domain = 'verification';
                        } elseif ($domain !== '*' && in_array($catCode, ['nin_modification', 'bvn_modification'], true)) {
                            $domain = 'modification';
                        } elseif ($domain !== '*' && $catCode === 'enrolment') {
                            $domain = 'enrolment';
                        } elseif ($domain !== '*' && $catCode === 'telecom') {
                            $domain = 'telecom';
                        }
                    }
                } catch (Throwable) {
                }
            }
        }

        $actorId = (string)($superadmin['id'] ?? '');
        $actorName = trim((string)($superadmin['full_name'] ?? $superadmin['email'] ?? 'Superadmin'));

        $existingId = trim((string)($payload['id'] ?? ''));
        if ($existingId === '') {
            $existing = $db->fetchOne(
                'SELECT id FROM service_visibility_rules
                 WHERE scope_type = :scope
                   AND COALESCE(target_user_id, "") = :uid
                   AND COALESCE(target_group, "") = :grp
                   AND service_domain = :dom
                   AND COALESCE(category_key, "") = :cat
                   AND COALESCE(service_key, "") = :svc
                   AND COALESCE(option_key, "") = :opt
                 LIMIT 1',
                [
                    'scope' => $scope,
                    'uid' => $targetUserId ?? '',
                    'grp' => $targetGroup ?? '',
                    'dom' => $domain,
                    'cat' => $categoryKey ?? '',
                    'svc' => $serviceKey ?? '',
                    'opt' => $optionKey ?? '',
                ]
            );
            $existingId = (string)($existing['id'] ?? '');
        }

        if ($existingId !== '') {
            $db->execute(
                'UPDATE service_visibility_rules
                 SET scope_type = :scope,
                     target_user_id = :uid,
                     target_group = :grp,
                     service_domain = :dom,
                     category_key = :cat,
                     service_key = :svc,
                     option_key = :opt,
                     is_enabled = :en,
                     reason = :reason,
                     updated_by_id = :byid,
                     updated_by_name = :byname,
                     updated_at = NOW()
                 WHERE id = :id',
                [
                    'scope' => $scope,
                    'uid' => $targetUserId,
                    'grp' => $targetGroup,
                    'dom' => $domain,
                    'cat' => $categoryKey,
                    'svc' => $serviceKey,
                    'opt' => $optionKey,
                    'en' => $isEnabled,
                    'reason' => $reason,
                    'byid' => $actorId,
                    'byname' => $actorName,
                    'id' => $existingId,
                ]
            );
            $ruleId = $existingId;
        } else {
            $ruleId = Security::generateUuid();
            $db->execute(
                'INSERT INTO service_visibility_rules
                 (id, scope_type, target_user_id, target_group, service_domain, category_key, service_key, option_key, is_enabled, reason, updated_by_id, updated_by_name, created_at, updated_at)
                 VALUES
                 (:id, :scope, :uid, :grp, :dom, :cat, :svc, :opt, :en, :reason, :byid, :byname, NOW(), NOW())',
                [
                    'id' => $ruleId,
                    'scope' => $scope,
                    'uid' => $targetUserId,
                    'grp' => $targetGroup,
                    'dom' => $domain,
                    'cat' => $categoryKey,
                    'svc' => $serviceKey,
                    'opt' => $optionKey,
                    'en' => $isEnabled,
                    'reason' => $reason,
                    'byid' => $actorId,
                    'byname' => $actorName,
                ]
            );
        }

        return $db->fetchOne(
            'SELECT r.*, u.full_name AS target_user_name, u.email AS target_user_email, u.role AS target_user_role
             FROM service_visibility_rules r
             LEFT JOIN users u ON u.id = r.target_user_id
             WHERE r.id = :id LIMIT 1',
            ['id' => $ruleId]
        ) ?: [];
    }

    public static function deleteRule(Database $db, string $id): bool
    {
        self::ensureSchema($db);
        $affected = $db->execute('DELETE FROM service_visibility_rules WHERE id = :id', ['id' => trim($id)]);
        return ((int)$affected) > 0;
    }
}
