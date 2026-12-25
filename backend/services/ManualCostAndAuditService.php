<?php
/**
 * @file ManualCostAndAuditService.php
 * HAMBAK TECH & SERVICES — Confidential Manual Internal Cost Management,
 * Dual Margin Computation, Immutable Cost Audit Trails, and Read-Only
 * External Provider Price Audit Service.
 *
 * Security & Separation Guarantees:
 *   - Strict RBAC: intended exclusively for authorized routing/pricing admins
 *     (never returned to customer endpoints or dashboards).
 *   - Never alters customer selling_price, provider credentials, endpoints,
 *     provider_service_mappings, existing order rows, or routing_snapshot JSON.
 *   - Provider Price Audit is strictly read-only and NEVER copies local
 *     wholesale_cost numbers as live provider prices; unsupported or failed
 *     lookups are stored and displayed explicitly as 'NOT AVAILABLE' / 'ERROR'.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Adapters\Telecom\UlamaDataAdapter;
use HambakTech\Adapters\Telecom\VtpassAdapter;
use HambakTech\Adapters\Verification\TwoSureVerifyAdapter;
use HambakTech\Core\Database;
use HambakTech\Core\SchemaSync;
use HambakTech\Core\Security;
use Throwable;

class ManualCostAndAuditService
{
    public const PRIORITY_MANUAL_COST_KEYS = [
        'nin_personalization',
        'nin_personalization_2',
        'nin_mod_name',
        'nin_mod_phone',
        'nin_mod_address',
        'nin_mod_dob',
        'npc_attestation',
    ];

    private Database $db;
    private FulfilmentRouterService $routerService;

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
        $this->routerService = new FulfilmentRouterService($this->db);
    }

    public static function formatTurnaroundText(int $minVal, ?int $maxVal, string $unit): string
    {
        $uLower = strtolower(trim($unit)) === 'days' ? 'days' : 'hours';
        $label = $uLower === 'days'
            ? ($maxVal !== null && $maxVal > $minVal ? 'Days' : ($minVal === 1 ? 'Day' : 'Days'))
            : ($maxVal !== null && $maxVal > $minVal ? 'Hours' : ($minVal === 1 ? 'Hour' : 'Hours'));

        if ($maxVal !== null && $maxVal > $minVal) {
            return "{$minVal} – {$maxVal} {$label}";
        }
        return "{$minVal} {$label}";
    }

    public function listManualCostOverview(): array
    {
        SchemaSync::syncManualCostSchemaAndDefaults($this->db);

        $routingData = $this->routerService->listServicesWithRouting();
        $allServices = $routingData['services'] ?? [];
        $providers = $routingData['providers'] ?? [];

        $tiersByService = [];
        try {
            $tierRows = $this->db->fetchAll(
                'SELECT * FROM service_manual_cost_tiers ORDER BY service_key ASC, display_order ASC, is_default DESC, created_at ASC'
            );
            foreach ($tierRows as $tr) {
                $sk = (string)$tr['service_key'];
                $tiersByService[$sk][] = $tr;
            }
        } catch (Throwable) {
        }

        $servicesOut = [];
        foreach ($allServices as $svc) {
            $sk = (string)($svc['service_key'] ?? '');
            $isInstant = !empty($svc['is_instant_registry_sku']);
            $sellingPrice = round((float)($svc['selling_price'] ?? 0), 2);
            $manualCost = round((float)($svc['internal_fulfilment_cost'] ?? 0), 2);
            $wholesaleCost = round((float)($svc['wholesale_cost'] ?? 0), 2);

            $manualMargin = round($sellingPrice - $manualCost, 2);
            $manualMarginPct = $sellingPrice > 0 ? round(($manualMargin / $sellingPrice) * 100, 1) : 0.0;

            $hasWholesaleRef = $wholesaleCost > 0;
            $externalMargin = $hasWholesaleRef ? round($sellingPrice - $wholesaleCost, 2) : null;
            $externalMarginPct = ($hasWholesaleRef && $sellingPrice > 0)
                ? round(($externalMargin / $sellingPrice) * 100, 1)
                : null;

            $rawTiers = $tiersByService[$sk] ?? [];
            $formattedTiers = [];
            foreach ($rawTiers as $tr) {
                $tCost = round((float)($tr['internal_cost'] ?? 0), 2);
                $tSellingPrice = (isset($tr['selling_price']) && $tr['selling_price'] !== null && (float)$tr['selling_price'] > 0)
                    ? round((float)$tr['selling_price'], 2)
                    : null;
                $effectiveTierSelling = $tSellingPrice ?? $sellingPrice;
                $tMargin = round($effectiveTierSelling - $tCost, 2);
                $tMarginPct = $effectiveTierSelling > 0 ? round(($tMargin / $effectiveTierSelling) * 100, 1) : 0.0;
                $tMin = max(1, (int)($tr['turnaround_min_value'] ?? 24));
                $tMax = $tr['turnaround_max_value'] !== null ? max($tMin, (int)$tr['turnaround_max_value']) : null;
                $tUnit = strtolower((string)($tr['turnaround_unit'] ?? 'hours')) === 'days' ? 'days' : 'hours';

                $formattedTiers[] = [
                    'id' => (string)$tr['id'],
                    'service_key' => $sk,
                    'tier_key' => (string)$tr['tier_key'],
                    'tier_label' => (string)$tr['tier_label'],
                    'internal_cost' => $tCost,
                    'selling_price' => $tSellingPrice,
                    'is_customer_selectable' => !array_key_exists('is_customer_selectable', $tr) || !empty($tr['is_customer_selectable']),
                    'turnaround_min_value' => $tMin,
                    'turnaround_max_value' => $tMax,
                    'turnaround_unit' => $tUnit,
                    'turnaround_label' => self::formatTurnaroundText($tMin, $tMax, $tUnit),
                    'sla_hours' => max(1, (int)($tr['sla_hours'] ?? 24)),
                    'is_default' => !empty($tr['is_default']),
                    'display_order' => (int)($tr['display_order'] ?? 1),
                    'manual_margin' => $tMargin,
                    'manual_margin_percent' => $tMarginPct,
                    'updated_by' => $tr['updated_by'] ?? null,
                    'updated_at' => $tr['updated_at'] ?? null,
                ];
            }

            $turnaroundUnit = strtolower((string)($svc['turnaround_unit'] ?? ''));
            if ($turnaroundUnit !== 'hours' && $turnaroundUnit !== 'days') {
                $slaH = (int)($svc['sla_hours'] ?? 24);
                $turnaroundUnit = ($slaH >= 72 || str_contains(strtolower((string)($svc['estimated_turnaround'] ?? '')), 'day')) ? 'days' : 'hours';
            }

            $priorityIndex = array_search($sk, self::PRIORITY_MANUAL_COST_KEYS, true);

            $servicesOut[] = array_merge($svc, [
                'is_priority_cost_service' => $priorityIndex !== false,
                'priority_rank' => $priorityIndex !== false ? $priorityIndex : ($isInstant ? 200 : 100),
                'turnaround_unit' => $turnaroundUnit,
                'manual_margin' => $manualMargin,
                'manual_margin_percent' => $manualMarginPct,
                'external_margin' => $externalMargin,
                'external_margin_percent' => $externalMarginPct,
                'cost_tiers' => $formattedTiers,
            ]);
        }

        usort($servicesOut, static function (array $a, array $b): int {
            $pa = (int)($a['priority_rank'] ?? 100);
            $pb = (int)($b['priority_rank'] ?? 100);
            if ($pa !== $pb) {
                return $pa <=> $pb;
            }
            return strcmp((string)($a['name'] ?? ''), (string)($b['name'] ?? ''));
        });

        $auditLogs = $this->listManualCostAuditLogs(100);
        $providerAudit = $this->getProviderPriceAudit();

        return [
            'services' => $servicesOut,
            'providers' => $providers,
            'hambak_manual_active' => !empty($routingData['hambak_manual_active']),
            'audit_logs' => $auditLogs,
            'provider_price_audit' => $providerAudit,
        ];
    }

    public function updateManualCost(string $serviceKey, array $payload, array $actor, string $ipAddress): array
    {
        SchemaSync::syncManualCostSchemaAndDefaults($this->db);

        $sk = trim($serviceKey);
        if ($sk === '') {
            return ['ok' => false, 'code' => 422, 'message' => 'service_key is required.'];
        }

        $reason = trim((string)($payload['reason'] ?? ''));
        if (mb_strlen($reason) < 5) {
            return [
                'ok' => false,
                'code' => 422,
                'message' => 'A mandatory change reason (minimum 5 characters) is required when updating internal costs or turnaround SLA.',
            ];
        }

        if (in_array($sk, FulfilmentRouterService::INSTANT_REGISTRY_KEYS, true)) {
            return [
                'ok' => false,
                'code' => 422,
                'message' => "Instant registry lookup '{$sk}' is external-only and does not use HAMBAK MANUAL internal costs.",
            ];
        }

        $serviceRow = $this->db->fetchOne('SELECT * FROM service_catalogue WHERE service_key = :sk LIMIT 1', ['sk' => $sk]);
        if (!$serviceRow) {
            return ['ok' => false, 'code' => 404, 'message' => "Service '{$sk}' not found."];
        }

        $sellingPrice = round((float)($serviceRow['selling_price'] ?? 0), 2);
        $prevServiceCost = round((float)($serviceRow['internal_fulfilment_cost'] ?? 0), 2);
        $prevServiceSla = $serviceRow['sla_hours'] !== null ? (int)$serviceRow['sla_hours'] : null;
        $prevServiceEta = (string)($serviceRow['estimated_turnaround'] ?? '');
        $prevServiceUnit = (string)($serviceRow['turnaround_unit'] ?? 'hours');

        $tierKey = trim((string)($payload['tier_key'] ?? ''));
        $existingTier = null;
        if ($tierKey !== '') {
            $existingTier = $this->db->fetchOne(
                'SELECT * FROM service_manual_cost_tiers WHERE service_key = :sk AND tier_key = :tk LIMIT 1',
                ['sk' => $sk, 'tk' => $tierKey]
            );
        }

        $tierSellingPrice = null;
        if (array_key_exists('selling_price', $payload)) {
            $rawTierPrice = $payload['selling_price'];
            if ($rawTierPrice !== null && $rawTierPrice !== '') {
                $parsedPrice = (float)$rawTierPrice;
                if (!is_finite($parsedPrice) || $parsedPrice <= 0) {
                    return ['ok' => false, 'code' => 422, 'message' => 'Customer tier selling price must be greater than ₦0 when specified.'];
                }
                $tierSellingPrice = round($parsedPrice, 2);
            }
        } elseif ($existingTier && isset($existingTier['selling_price']) && $existingTier['selling_price'] !== null) {
            $tierSellingPrice = round((float)$existingTier['selling_price'], 2);
        }

        $isCustomerSelectable = array_key_exists('is_customer_selectable', $payload)
            ? !empty($payload['is_customer_selectable'])
            : ($existingTier && array_key_exists('is_customer_selectable', $existingTier) ? !empty($existingTier['is_customer_selectable']) : true);

        $newCost = array_key_exists('internal_cost', $payload)
            ? (float)$payload['internal_cost']
            : (array_key_exists('internal_fulfilment_cost', $payload) ? (float)$payload['internal_fulfilment_cost'] : ($existingTier ? (float)$existingTier['internal_cost'] : $prevServiceCost));

        if (!is_finite($newCost) || $newCost < 0) {
            return ['ok' => false, 'code' => 422, 'message' => 'Internal fulfilment cost must be ₦0 or greater.'];
        }
        $newCost = round($newCost, 2);

        $effectiveSellingFloor = $tierSellingPrice ?? $sellingPrice;
        if ($effectiveSellingFloor > 0 && $newCost > $effectiveSellingFloor) {
            return [
                'ok' => false,
                'code' => 422,
                'message' => sprintf(
                    'Internal manual cost (₦%s) cannot exceed customer selling price (₦%s).',
                    number_format($newCost, 2),
                    number_format($effectiveSellingFloor, 2)
                ),
            ];
        }

        $unitRaw = strtolower(trim((string)($payload['turnaround_unit'] ?? ($existingTier['turnaround_unit'] ?? $prevServiceUnit))));
        $unit = $unitRaw === 'days' ? 'days' : 'hours';

        $minVal = array_key_exists('turnaround_min_value', $payload)
            ? max(1, (int)$payload['turnaround_min_value'])
            : ($existingTier ? max(1, (int)$existingTier['turnaround_min_value']) : ($unit === 'days' ? max(1, (int)round(($prevServiceSla ?? 72) / 24)) : max(1, (int)($prevServiceSla ?? 24))));

        $maxVal = null;
        if (array_key_exists('turnaround_max_value', $payload) && $payload['turnaround_max_value'] !== '' && $payload['turnaround_max_value'] !== null) {
            $maxVal = max($minVal, (int)$payload['turnaround_max_value']);
        } elseif ($existingTier && $existingTier['turnaround_max_value'] !== null) {
            $maxVal = max($minVal, (int)$existingTier['turnaround_max_value']);
        }

        $slaBase = $maxVal ?? $minVal;
        $computedSlaHours = $unit === 'days' ? ($slaBase * 24) : $slaBase;
        $slaHours = (array_key_exists('sla_hours', $payload) && is_numeric($payload['sla_hours']) && (int)$payload['sla_hours'] > 0)
            ? (int)$payload['sla_hours']
            : $computedSlaHours;

        $tierLabel = trim((string)($payload['tier_label'] ?? ($existingTier['tier_label'] ?? ((string)$serviceRow['name'] . ' Standard Tier'))));
        $setAsDefault = array_key_exists('is_default', $payload)
            ? !empty($payload['is_default'])
            : ($existingTier ? !empty($existingTier['is_default']) : true);

        $customEta = trim((string)($payload['estimated_turnaround'] ?? ''));
        $formattedTurnaround = $customEta !== '' ? $customEta : self::formatTurnaroundText($minVal, $maxVal, $unit);

        $actorId = (string)($actor['id'] ?? '');
        $actorEmail = (string)($actor['email'] ?? '');
        $actorName = (string)($actor['full_name'] ?? '');
        $actorRole = (string)($actor['role'] ?? '');

        $prevLogCost = $existingTier ? round((float)$existingTier['internal_cost'], 2) : $prevServiceCost;
        $prevLogSla = $existingTier ? (int)$existingTier['sla_hours'] : $prevServiceSla;
        $prevLogUnit = $existingTier ? (string)$existingTier['turnaround_unit'] : $prevServiceUnit;
        $prevLogIsDef = $existingTier ? (!empty($existingTier['is_default']) ? 1 : 0) : 1;

        $this->db->withTransaction(function (Database $db) use (
            $sk,
            $tierKey,
            $existingTier,
            $tierLabel,
            $newCost,
            $tierSellingPrice,
            $isCustomerSelectable,
            $minVal,
            $maxVal,
            $unit,
            $slaHours,
            $setAsDefault,
            $formattedTurnaround,
            $prevLogCost,
            $prevLogSla,
            $prevServiceEta,
            $prevLogUnit,
            $prevLogIsDef,
            $reason,
            $actorId,
            $actorEmail,
            $actorName,
            $actorRole,
            $ipAddress
        ): void {
            $effectiveTierKey = $tierKey !== '' ? $tierKey : 'standard';

            if ($setAsDefault) {
                $db->execute(
                    'UPDATE service_manual_cost_tiers SET is_default = 0 WHERE service_key = :sk',
                    ['sk' => $sk]
                );
            }

            if ($existingTier) {
                $db->execute(
                    'UPDATE service_manual_cost_tiers
                     SET tier_label = :tl,
                         internal_cost = :ic,
                         selling_price = :sp,
                         is_customer_selectable = :sel,
                         turnaround_min_value = :tmin,
                         turnaround_max_value = :tmax,
                         turnaround_unit = :unit,
                         sla_hours = :sla,
                         is_default = :def,
                         updated_by = :uid,
                         updated_at = NOW()
                     WHERE id = :id',
                    [
                        'tl' => $tierLabel,
                        'ic' => $newCost,
                        'sp' => $tierSellingPrice,
                        'sel' => $isCustomerSelectable ? 1 : 0,
                        'tmin' => $minVal,
                        'tmax' => $maxVal,
                        'unit' => $unit,
                        'sla' => $slaHours,
                        'def' => $setAsDefault ? 1 : 0,
                        'uid' => $actorId ?: null,
                        'id' => $existingTier['id'],
                    ]
                );
            } else {
                // Ensure a tier record exists even for non-seeded eligible manual services
                $db->execute(
                    'INSERT INTO service_manual_cost_tiers
                     (id, service_key, tier_key, tier_label, internal_cost, selling_price, is_customer_selectable, turnaround_min_value, turnaround_max_value, turnaround_unit, sla_hours, is_default, display_order, updated_by)
                     VALUES (:id, :sk, :tk, :tl, :ic, :sp, :sel, :tmin, :tmax, :unit, :sla, :def, 1, :uid)
                     ON DUPLICATE KEY UPDATE
                         tier_label = VALUES(tier_label),
                         internal_cost = VALUES(internal_cost),
                         selling_price = VALUES(selling_price),
                         is_customer_selectable = VALUES(is_customer_selectable),
                         turnaround_min_value = VALUES(turnaround_min_value),
                         turnaround_max_value = VALUES(turnaround_max_value),
                         turnaround_unit = VALUES(turnaround_unit),
                         sla_hours = VALUES(sla_hours),
                         is_default = VALUES(is_default),
                         updated_by = VALUES(updated_by),
                         updated_at = NOW()',
                    [
                        'id' => Security::generateUuid(),
                        'sk' => $sk,
                        'tk' => $effectiveTierKey,
                        'tl' => $tierLabel,
                        'ic' => $newCost,
                        'sp' => $tierSellingPrice,
                        'sel' => $isCustomerSelectable ? 1 : 0,
                        'tmin' => $minVal,
                        'tmax' => $maxVal,
                        'unit' => $unit,
                        'sla' => $slaHours,
                        'def' => $setAsDefault ? 1 : 0,
                        'uid' => $actorId ?: null,
                    ]
                );
            }

            if ($setAsDefault) {
                $db->execute(
                    'UPDATE service_catalogue
                     SET internal_fulfilment_cost = :ic,
                         sla_hours = :sla,
                         turnaround_unit = :unit,
                         estimated_turnaround = :eta,
                         manual_cost_updated_at = NOW(),
                         manual_cost_updated_by = :uid,
                         updated_at = NOW()
                     WHERE service_key = :sk',
                    [
                        'ic' => $newCost,
                        'sla' => $slaHours,
                        'unit' => $unit,
                        'eta' => $formattedTurnaround,
                        'uid' => $actorId ?: null,
                        'sk' => $sk,
                    ]
                );
            } else {
                $db->execute(
                    'UPDATE service_catalogue
                     SET manual_cost_updated_at = NOW(),
                         manual_cost_updated_by = :uid
                     WHERE service_key = :sk',
                    [
                        'uid' => $actorId ?: null,
                        'sk' => $sk,
                    ]
                );
            }

            $db->execute(
                'INSERT INTO manual_cost_audit_logs
                 (id, service_key, tier_key, tier_label, action_type, previous_cost, new_cost,
                  previous_sla_hours, new_sla_hours, previous_turnaround, new_turnaround,
                  previous_turnaround_unit, new_turnaround_unit, previous_is_default, new_is_default,
                  reason, actor_user_id, actor_email, actor_name, actor_role, ip_address, created_at)
                 VALUES
                 (:id, :sk, :tk, :tl, :act, :pc, :nc, :psla, :nsla, :peta, :neta, :punit, :nunit, :pdef, :ndef, :rsn, :uid, :uem, :unm, :url, :ip, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'sk' => $sk,
                    'tk' => $effectiveTierKey,
                    'tl' => $tierLabel,
                    'act' => $setAsDefault ? 'MANUAL_COST_AND_ACTIVE_SLA_UPDATED' : 'MANUAL_COST_TIER_UPDATED',
                    'pc' => $prevLogCost,
                    'nc' => $newCost,
                    'psla' => $prevLogSla,
                    'nsla' => $slaHours,
                    'peta' => $prevServiceEta,
                    'neta' => $formattedTurnaround,
                    'punit' => $prevLogUnit,
                    'nunit' => $unit,
                    'pdef' => $prevLogIsDef,
                    'ndef' => $setAsDefault ? 1 : 0,
                    'rsn' => $reason,
                    'uid' => $actorId ?: null,
                    'uem' => $actorEmail ?: null,
                    'unm' => $actorName ?: null,
                    'url' => $actorRole ?: null,
                    'ip' => substr($ipAddress, 0, 45),
                ]
            );
        });

        AdminAuditService::record(
            $this->db,
            $actor,
            'ADMIN_MANUAL_INTERNAL_COST_UPDATED',
            'service_catalogue',
            $sk,
            [
                'service_key' => $sk,
                'tier_key' => $tierKey !== '' ? $tierKey : 'standard',
                'previous_cost' => $prevLogCost,
                'new_cost' => $newCost,
                'previous_sla_hours' => $prevLogSla,
                'new_sla_hours' => $slaHours,
                'previous_turnaround_unit' => $prevLogUnit,
                'new_turnaround_unit' => $unit,
                'new_estimated_turnaround' => $formattedTurnaround,
                'is_default' => $setAsDefault,
                'reason' => $reason,
                'source_ip' => substr($ipAddress, 0, 45),
            ],
            'success'
        );

        FootprintService::record([
            'user_id' => $actorId ?: null,
            'user_email' => $actorEmail ?: null,
            'user_name' => $actorName ?: null,
            'category' => 'admin',
            'action' => 'ADMIN_MANUAL_INTERNAL_COST_UPDATED',
            'service_type' => $sk,
            'reference' => $sk,
            'status' => 'successful',
            'amount' => $newCost,
            'metadata' => [
                'tier_key' => $tierKey !== '' ? $tierKey : 'standard',
                'previous_cost' => $prevLogCost,
                'new_cost' => $newCost,
                'sla_hours' => $slaHours,
                'turnaround_unit' => $unit,
                'reason' => $reason,
            ],
        ]);

        return [
            'ok' => true,
            'code' => 200,
            'message' => "Confidential manual cost configuration updated for '{$serviceRow['name']}'.",
        ];
    }

    public function listManualCostAuditLogs(int $limit = 100): array
    {
        $limit = max(1, min(200, $limit));
        try {
            $rows = $this->db->fetchAll('SELECT * FROM manual_cost_audit_logs ORDER BY created_at DESC LIMIT ' . $limit);
            foreach ($rows as &$r) {
                $r['previous_cost'] = $r['previous_cost'] !== null ? (float)$r['previous_cost'] : null;
                $r['new_cost'] = $r['new_cost'] !== null ? (float)$r['new_cost'] : null;
                $r['previous_sla_hours'] = $r['previous_sla_hours'] !== null ? (int)$r['previous_sla_hours'] : null;
                $r['new_sla_hours'] = $r['new_sla_hours'] !== null ? (int)$r['new_sla_hours'] : null;
                $r['previous_is_default'] = $r['previous_is_default'] !== null ? !empty($r['previous_is_default']) : null;
                $r['new_is_default'] = $r['new_is_default'] !== null ? !empty($r['new_is_default']) : null;
            }
            unset($r);
            return $rows;
        } catch (Throwable) {
            return [];
        }
    }

    public function getProviderPriceAudit(): array
    {
        SchemaSync::syncManualCostSchemaAndDefaults($this->db);
        SchemaSync::syncWholesalePricingAuditSchema($this->db);

        try {
            $rows = $this->db->fetchAll(
                'SELECT * FROM provider_price_audit_snapshots
                 ORDER BY CASE provider_id
                    WHEN "2sureverify" THEN 1
                    WHEN "veripine" THEN 2
                    WHEN "thegreendome" THEN 3
                    WHEN "ulamadata" THEN 4
                    WHEN "vtpass" THEN 5
                    ELSE 6
                 END, service_name ASC'
            );

            $optionData = ProviderOptionPriceService::getGroupedOptionPrices($this->db);
            $groupedOptions = $optionData['grouped'];
            $optSummary = $optionData['summary'];

            $catalogMap = [];
            try {
                foreach ($this->db->fetchAll('SELECT service_key, category, selling_price, provider_id, wholesale_cost FROM service_catalogue') as $sc) {
                    $catalogMap[strtolower((string)$sc['service_key'])] = $sc;
                }
            } catch (Throwable) {
            }

            $psmMap = [];
            try {
                foreach ($this->db->fetchAll('SELECT provider_id, service_key, wholesale_cost, failed_charge, price_verification_status, price_verification_source, last_verified_at FROM provider_service_mappings') as $pm) {
                    $psmMap[strtolower((string)$pm['provider_id']) . '|' . strtolower((string)$pm['service_key'])] = $pm;
                }
            } catch (Throwable) {
            }

            $lossCount = 0;
            foreach ($rows as &$r) {
                $pid = strtolower((string)($r['provider_id'] ?? ''));
                $sk = strtolower((string)($r['service_key'] ?? ''));
                $gKey = $pid . '|' . $sk;
                $pm = $psmMap[$gKey] ?? null;
                $sc = $catalogMap[$sk] ?? null;
                $opts = $groupedOptions[$gKey] ?? [];

                $provCost = $r['provider_cost'] !== null ? (float)$r['provider_cost'] : ($pm ? (float)$pm['wholesale_cost'] : null);
                $sellingPrice = $sc ? (float)$sc['selling_price'] : null;
                $expectedProfit = ($provCost !== null && $sellingPrice !== null && $sellingPrice > 0)
                    ? round($sellingPrice - $provCost, 2)
                    : null;
                $marginPct = ($expectedProfit !== null && $sellingPrice !== null && $sellingPrice > 0)
                    ? round(($expectedProfit / $sellingPrice) * 100, 2)
                    : null;
                $isLoss = $expectedProfit !== null && $expectedProfit < 0;
                if ($isLoss) {
                    $lossCount++;
                }

                $raw = !empty($r['raw_summary_json'])
                    ? (json_decode((string)$r['raw_summary_json'], true) ?: null)
                    : null;

                $lossOptCount = 0;
                foreach ($opts as $o) {
                    if (!empty($o['is_loss_making'])) {
                        $lossOptCount++;
                    }
                }

                $priceSource = $raw['price_source'] ?? (
                    $pid === 'thegreendome'
                        ? (($r['availability_status'] ?? '') === 'NOT AVAILABLE' ? 'unverified' : 'documentation_only')
                        : ($pid === 'veripine'
                            ? 'documentation_only'
                            : (($r['availability_status'] ?? '') === 'AVAILABLE' ? 'live_api' : 'unverified'))
                );
                $syncStatus = $raw['sync_status'] ?? (
                    $isLoss || $lossOptCount > 0
                        ? 'mismatch'
                        : (($r['availability_status'] ?? '') === 'NOT AVAILABLE'
                            ? ($pid === 'thegreendome' && str_contains($sk, 'express_personalization') ? 'not_supported' : 'unverified')
                            : ($priceSource === 'live_api' ? 'verified' : 'documentation_only'))
                );

                $r['provider_cost'] = $provCost;
                $r['selling_price'] = $sellingPrice;
                $r['expected_profit'] = $expectedProfit;
                $r['margin_percent'] = $marginPct;
                $r['is_loss_making'] = $isLoss;
                $r['failed_charge'] = isset($raw['failed_charge']) && is_numeric($raw['failed_charge'])
                    ? (float)$raw['failed_charge']
                    : ($pm ? (float)($pm['failed_charge'] ?? 0) : 0.0);
                $r['raw_summary'] = $raw;
                $r['price_verification_status'] = $raw['verification_status']
                    ?? ($pm['price_verification_status'] ?? ($priceSource === 'live_api' ? 'live_api_verified' : ($priceSource === 'documentation_only' ? 'documentation_only' : 'unverified')));
                $r['price_verification_source'] = $pm['price_verification_source'] ?? ($r['provider_endpoint'] ?? null);
                $r['last_verified_at'] = $pm['last_verified_at'] ?? ($r['last_successful_check_at'] ?? null);
                $r['main_category'] = $opts[0]['main_category'] ?? ($sc['category'] ?? null);
                $r['provider_service_id'] = $pid . ':' . ($r['provider_endpoint'] ?? $sk);
                $r['price_source'] = $priceSource;
                $r['sync_status'] = $syncStatus;
                $r['option_prices'] = $opts;
                $r['option_count'] = count($opts);
                $r['loss_option_count'] = $lossOptCount;
                unset($r['raw_summary_json']);
            }
            unset($r);

            $summary = array_merge([
                'total_audited_items' => count($rows),
                'available_count' => count(array_filter($rows, static fn ($x) => ($x['availability_status'] ?? '') === 'AVAILABLE')),
                'not_available_count' => count(array_filter($rows, static fn ($x) => ($x['availability_status'] ?? '') === 'NOT AVAILABLE')),
                'error_count' => count(array_filter($rows, static fn ($x) => ($x['availability_status'] ?? '') === 'ERROR')),
                'loss_making_count' => $lossCount,
                'last_checked_at' => $rows[0]['last_checked_at'] ?? null,
            ], $optSummary);

            return [
                'snapshots' => $rows,
                'summary' => $summary,
            ];
        } catch (Throwable) {
            return [
                'snapshots' => [],
                'summary' => [
                    'total_audited_items' => 0,
                    'available_count' => 0,
                    'not_available_count' => 0,
                    'error_count' => 0,
                    'loss_making_count' => 0,
                    'total_options' => 0,
                    'verified_options' => 0,
                    'doc_only_options' => 0,
                    'unverified_options' => 0,
                    'mismatch_options' => 0,
                    'loss_making_options' => 0,
                    'last_checked_at' => null,
                ],
            ];
        }
    }

    private function upsertAuditSnapshot(
        string $providerId,
        string $providerName,
        string $serviceKey,
        string $serviceName,
        ?string $endpoint,
        ?float $providerCost,
        string $availabilityStatus,
        ?string $retrievalError = null,
        ?array $rawSummary = null
    ): void {
        $existing = $this->db->fetchOne(
            'SELECT id, last_successful_check_at FROM provider_price_audit_snapshots WHERE provider_id = :pid AND service_key = :sk LIMIT 1',
            ['pid' => $providerId, 'sk' => $serviceKey]
        );
        $now = date('Y-m-d H:i:s');
        $lastSuccessAt = $availabilityStatus === 'AVAILABLE'
            ? $now
            : ($existing['last_successful_check_at'] ?? null);
        $rawJson = $rawSummary !== null ? json_encode($rawSummary, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) : null;

        if ($existing) {
            $this->db->execute(
                'UPDATE provider_price_audit_snapshots
                 SET provider_name = :pnm,
                     service_name = :snm,
                     provider_endpoint = :ep,
                     provider_cost = :pc,
                     availability_status = :st,
                     last_successful_check_at = :lsc,
                     last_checked_at = :lca,
                     retrieval_error = :err,
                     raw_summary_json = :raw,
                     updated_at = NOW()
                 WHERE id = :id',
                [
                    'pnm' => $providerName,
                    'snm' => $serviceName,
                    'ep' => $endpoint,
                    'pc' => $providerCost,
                    'st' => $availabilityStatus,
                    'lsc' => $lastSuccessAt,
                    'lca' => $now,
                    'err' => $retrievalError,
                    'raw' => $rawJson,
                    'id' => $existing['id'],
                ]
            );
        } else {
            $this->db->execute(
                'INSERT INTO provider_price_audit_snapshots
                 (id, provider_id, provider_name, service_key, service_name, provider_endpoint,
                  provider_cost, currency, availability_status, last_successful_check_at, last_checked_at,
                  retrieval_error, raw_summary_json)
                 VALUES
                 (:id, :pid, :pnm, :sk, :snm, :ep, :pc, "NGN", :st, :lsc, :lca, :err, :raw)',
                [
                    'id' => 'ppas_' . substr(hash('sha256', $providerId . '|' . $serviceKey), 0, 24),
                    'pid' => $providerId,
                    'pnm' => $providerName,
                    'sk' => $serviceKey,
                    'snm' => $serviceName,
                    'ep' => $endpoint,
                    'pc' => $providerCost,
                    'st' => $availabilityStatus,
                    'lsc' => $lastSuccessAt,
                    'lca' => $now,
                    'err' => $retrievalError,
                    'raw' => $rawJson,
                ]
            );
        }
    }

    /**
     * Strictly read-only External Provider Price Audit across existing configured
     * provider adapters. Never modifies credentials, endpoints, mappings, or
     * catalog/telecom selling prices, and never fabricates prices when unavailable.
     */
    public function runExternalProviderPriceAudit(array $actor, string $ipAddress): array
    {
        SchemaSync::syncManualCostSchemaAndDefaults($this->db);

        $catalogRows = $this->db->fetchAll(
            'SELECT service_key, name, endpoint FROM service_catalogue ORDER BY name ASC'
        );
        $twoSureLiveCatalog = [];
        $twoSureLiveModBanks = [];
        $twoSureLiveEnrollBanks = [];
        $tgdGatewayReachable = false;

        // ---------------------------------------------------------------------
        // 1. 2SureVerify (/api/v1/services.php + /api/v1/bvn_modification_banks.php)
        // ---------------------------------------------------------------------
        $twoSure = new TwoSureVerifyAdapter();
        if (!$twoSure->hasCredentials()) {
            foreach ($catalogRows as $cr) {
                $this->upsertAuditSnapshot(
                    '2sureverify',
                    '2SureVerify Identity API',
                    (string)$cr['service_key'],
                    (string)$cr['name'],
                    (string)($cr['endpoint'] ?? '/api/v1/services.php'),
                    null,
                    'NOT AVAILABLE',
                    '2SureVerify API credentials not configured on server; live provider pricing NOT AVAILABLE.'
                );
            }
        } else {
            try {
                $catRes = $twoSure->getServicesCatalog();
                $list = $catRes['data'] ?? $catRes['services'] ?? [];
                if (empty($catRes['success']) || !is_array($list)) {
                    $err = trim((string)($catRes['message'] ?? 'Unable to retrieve 2SureVerify services catalog.'));
                    foreach ($catalogRows as $cr) {
                        $this->upsertAuditSnapshot(
                            '2sureverify',
                            '2SureVerify Identity API',
                            (string)$cr['service_key'],
                            (string)$cr['name'],
                            '/api/v1/services.php',
                            null,
                            'ERROR',
                            $err
                        );
                    }
                } else {
                    $psm2s = $this->db->fetchAll(
                        'SELECT service_key, provider_endpoint FROM provider_service_mappings WHERE LOWER(provider_id) = "2sureverify"'
                    );
                    $psm2sEpMap = [];
                    foreach ($psm2s as $pm) {
                        $psm2sEpMap[strtolower((string)$pm['service_key'])] = (string)($pm['provider_endpoint'] ?? '');
                    }

                    foreach ($catalogRows as $cr) {
                        $localSk = strtolower((string)$cr['service_key']);
                        $lookupEp = !empty($psm2sEpMap[$localSk])
                            ? $psm2sEpMap[$localSk]
                            : (str_starts_with(strtolower(trim((string)($cr['endpoint'] ?? ''))), '/api/v1/') ? (string)$cr['endpoint'] : '');
                        $matched = TwoSureVerifyAdapter::matchCatalogEntry((string)$cr['service_key'], $lookupEp, $list);

                        if ($matched !== null) {
                            $this->upsertAuditSnapshot(
                                '2sureverify',
                                '2SureVerify Identity API',
                                (string)$cr['service_key'],
                                (string)$cr['name'],
                                $matched['endpoint'],
                                $matched['price'],
                                'AVAILABLE',
                                null,
                                $matched['entry']
                            );
                        } else {
                            $this->upsertAuditSnapshot(
                                '2sureverify',
                                '2SureVerify Identity API',
                                (string)$cr['service_key'],
                                (string)$cr['name'],
                                $lookupEp !== '' ? $lookupEp : '/api/v1/services.php',
                                null,
                                'NOT AVAILABLE',
                                'Service fee not returned in live 2SureVerify /api/v1/services.php response.'
                            );
                        }
                    }

                    // Also read BVN modification bank fee range & enrollment banks read-only
                    $twoSureModBanksList = [];
                    $twoSureEnrollBanksList = [];
                    try {
                        $banksRes = $twoSure->getBvnModificationBanks();
                        $banksList = $banksRes['data'] ?? $banksRes['banks'] ?? [];
                        if (!empty($banksRes['success']) && is_array($banksList) && count($banksList) > 0) {
                            $twoSureModBanksList = $banksList;
                            $fees = [];
                            foreach ($banksList as $bk) {
                                if (!is_array($bk)) continue;
                                $bf = $bk['fee'] ?? $bk['price'] ?? $bk['cost'] ?? $bk['amount'] ?? null;
                                if (is_numeric($bf) && (float)$bf > 0) {
                                    $fees[] = (float)$bf;
                                }
                            }
                            $this->upsertAuditSnapshot(
                                '2sureverify',
                                '2SureVerify Identity API',
                                'bvn_modification_banks_catalog',
                                'BVN Modification Banks Fee Schedule (' . count($banksList) . ' banks)',
                                '/api/v1/bvn_modification_banks.php',
                                !empty($fees) ? round(min($fees), 2) : null,
                                !empty($fees) ? 'AVAILABLE' : 'NOT AVAILABLE',
                                !empty($fees) ? null : 'Banks list retrieved without numeric fee column.',
                                !empty($fees) ? [
                                    'banks_count' => count($banksList),
                                    'min_fee' => min($fees),
                                    'max_fee' => max($fees),
                                    'price_source' => 'live_api_bank_catalog',
                                    'verification_status' => 'live_api_verified',
                                ] : null
                            );
                        }
                    } catch (Throwable) {
                    }

                    try {
                        $enrRes = $twoSure->getBvnEnrollmentBanks();
                        $enrList = $enrRes['data'] ?? $enrRes['banks'] ?? [];
                        if (!empty($enrRes['success']) && is_array($enrList) && count($enrList) > 0) {
                            $twoSureEnrollBanksList = $enrList;
                            $fees = [];
                            foreach ($enrList as $eb) {
                                if (!is_array($eb)) continue;
                                $bf = $eb['fee'] ?? $eb['price'] ?? $eb['cost'] ?? $eb['amount'] ?? null;
                                if (is_numeric($bf) && (float)$bf > 0) {
                                    $fees[] = (float)$bf;
                                }
                            }
                            $this->upsertAuditSnapshot(
                                '2sureverify',
                                '2SureVerify Identity API',
                                'bvn_enrollment_banks_catalog',
                                'BVN Enrollment Banks Fee Schedule (' . count($enrList) . ' banks)',
                                '/api/v1/bvn_enrollment_banks.php',
                                !empty($fees) ? round(min($fees), 2) : null,
                                !empty($fees) ? 'AVAILABLE' : 'NOT AVAILABLE',
                                !empty($fees) ? null : 'Enrollment banks retrieved without numeric fee column.',
                                !empty($fees) ? [
                                    'banks_count' => count($enrList),
                                    'min_fee' => min($fees),
                                    'max_fee' => max($fees),
                                    'price_source' => 'live_api_bank_catalog',
                                    'verification_status' => 'live_api_verified',
                                ] : null
                            );
                        }
                    } catch (Throwable) {
                    }

                    // Keep nin_over_age snapshot enriched with bracket summary & failed_charge
                    $oaEntry = TwoSureVerifyAdapter::matchCatalogEntry('nin_over_age', '/api/v1/nin_over_age.php', $list);
                    if ($oaEntry === null) {
                        foreach ($list as $rawIt) {
                            if (is_array($rawIt) && str_contains(strtolower((string)($rawIt['endpoint'] ?? '')), 'nin_over_age')) {
                                $oaEntry = ['endpoint' => (string)$rawIt['endpoint'], 'entry' => $rawIt];
                                break;
                            }
                        }
                    }
                    if ($oaEntry !== null) {
                        $oaTiers = [];
                        try {
                            $oaTiers = $this->db->fetchAll('SELECT age_range, provider_cost, customer_price, is_active FROM nin_over_age_tiers ORDER BY age_range ASC');
                        } catch (Throwable) {
                        }
                        $oaRaw = is_array($oaEntry['entry'] ?? null) ? $oaEntry['entry'] : [];
                        $oaRaw['price_source'] = 'unverified';
                        $oaRaw['sync_status'] = 'unverified';
                        $oaRaw['verification_status'] = 'variable_bracket_unverified';
                        $oaRaw['local_tiers'] = $oaTiers;
                        $this->upsertAuditSnapshot(
                            '2sureverify',
                            '2SureVerify Identity API',
                            'nin_over_age',
                            'NIN Over-Age Modification (Variable by Age Bracket)',
                            '/api/v1/nin_over_age.php',
                            null,
                            'NOT AVAILABLE',
                            'Live /api/v1/services.php omits per-bracket fees (failed_charge=₦' . number_format((float)($oaRaw['failed_charge'] ?? 1000), 0) . '). Local nin_over_age_tiers preserved pending confirmation.',
                            $oaRaw
                        );
                    }

                    $twoSureLiveCatalog = $list;
                    $twoSureLiveModBanks = $twoSureModBanksList;
                    $twoSureLiveEnrollBanks = $twoSureEnrollBanksList;
                }
            } catch (Throwable $e) {
                foreach ($catalogRows as $cr) {
                    $this->upsertAuditSnapshot(
                        '2sureverify',
                        '2SureVerify Identity API',
                        (string)$cr['service_key'],
                        (string)$cr['name'],
                        '/api/v1/services.php',
                        null,
                        'ERROR',
                        $e->getMessage()
                    );
                }
            }
        }

        // ---------------------------------------------------------------------
        // 2. Veripine (Official published pricing — API exposes no live tariff endpoint)
        // ---------------------------------------------------------------------
        $this->upsertAuditSnapshot(
            'veripine',
            'Veripine Identity API',
            'veripine_wholesale_catalog',
            'Veripine Official Published Pricing (No Live Tariff Endpoint)',
            'https://veripine.com/pricing',
            145.00,
            'AVAILABLE',
            'Verified from official veripine.com published pricing (API exposes no live tariff endpoint).',
            [
                'verification_status' => 'official_docs_verified',
                'bvn_verification_ngn' => 145.00,
                'nin_verification_ngn' => 145.00,
                'nin_phone_search_ngn' => 240.00,
                'nin_demography_ngn' => 250.00,
            ]
        );

        // ---------------------------------------------------------------------
        // 2B. TheGreenDome (Ping free health check + audit documented gateway tariff per supported SKU)
        // ---------------------------------------------------------------------
        $tgd = new \HambakTech\Adapters\Verification\TheGreenDomeAdapter();
        $tgdTariffs = \HambakTech\Adapters\Verification\TheGreenDomeAdapter::getCatalogTariffs();
        if (!$tgd->hasCredentials()) {
            $this->upsertAuditSnapshot(
                'thegreendome',
                'TheGreenDome Identity & NIMC Gateway',
                'thegreendome_wholesale_catalog',
                'TheGreenDome Documented Gateway Tariffs',
                '/ipe/ipe-webhook.php',
                null,
                'NOT AVAILABLE',
                'TheGreenDome API bearer token is not configured on server; live gateway audit NOT AVAILABLE.'
            );
            foreach ($catalogRows as $cr) {
                $sk = strtolower((string)$cr['service_key']);
                if (!isset($tgdTariffs[$sk])) {
                    continue;
                }
                $this->upsertAuditSnapshot(
                    'thegreendome',
                    'TheGreenDome Identity & NIMC Gateway',
                    (string)$cr['service_key'],
                    (string)$cr['name'],
                    (string)$tgdTariffs[$sk]['endpoint'],
                    null,
                    'NOT AVAILABLE',
                    'TheGreenDome API bearer token is not configured on server.'
                );
            }
        } else {
            try {
                $pingRes = $tgd->ping();
                $isOp = ($pingRes['status'] ?? '') === 'operational';
                $tgdGatewayReachable = $isOp;
                $pingErr = $isOp ? null : (string)($pingRes['message'] ?? 'TheGreenDome gateway ping failed.');
                $this->upsertAuditSnapshot(
                    'thegreendome',
                    'TheGreenDome Identity & NIMC Gateway',
                    'thegreendome_wholesale_catalog',
                    'TheGreenDome Gateway Tariffs (Documentation Only — No Live Tariff API)',
                    '/ipe/ipe-webhook.php',
                    55.00,
                    $isOp ? 'AVAILABLE' : 'ERROR',
                    $pingErr ?: 'TheGreenDome exposes no live pricing endpoint; tariffs reflect supplied OpenAPI 3.0 PDF.',
                    [
                        'gateway_status' => $pingRes['status'] ?? 'error',
                        'price_source' => 'documentation_only',
                        'sync_status' => 'documentation_only',
                        'verification_status' => 'documentation_only',
                        'documented_costs_ngn' => \HambakTech\Adapters\Verification\TheGreenDomeAdapter::SERVICE_COSTS,
                    ]
                );
                // Purge stale undocumented TheGreenDome alias snapshots (e.g. bvn_v2/v3, nin_v2/v3, phone_v2/v3, demo_v2/v3, vnin_verification)
                $allowedTgdKeys = array_merge(['thegreendome_wholesale_catalog'], array_keys($tgdTariffs));
                $placeholders = implode(',', array_fill(0, count($allowedTgdKeys), '?'));
                $this->db->execute(
                    "DELETE FROM provider_price_audit_snapshots WHERE LOWER(provider_id) = 'thegreendome' AND LOWER(service_key) NOT IN ({$placeholders})",
                    array_map('strtolower', $allowedTgdKeys)
                );
                foreach ($catalogRows as $cr) {
                    $sk = strtolower((string)$cr['service_key']);
                    if (!isset($tgdTariffs[$sk])) {
                        continue;
                    }
                    $spec = $tgdTariffs[$sk];
                    $isUnconfirmed = !empty($spec['unconfirmed']) || (float)$spec['wholesale_cost'] <= 0;
                    $this->upsertAuditSnapshot(
                        'thegreendome',
                        'TheGreenDome Identity & NIMC Gateway',
                        (string)$cr['service_key'],
                        (string)$cr['name'],
                        (string)$spec['endpoint'],
                        $isUnconfirmed ? null : (float)$spec['wholesale_cost'],
                        $isUnconfirmed ? 'NOT AVAILABLE' : ($isOp ? 'AVAILABLE' : 'ERROR'),
                        $isUnconfirmed
                            ? 'Undocumented endpoint — not present in supplied TheGreenDome OpenAPI 3.0 PDF.'
                            : ($pingErr ?: 'Documentation-only tariff (provider exposes no live pricing endpoint).'),
                        [
                            'documented_tariff_ngn' => $isUnconfirmed ? null : (float)$spec['wholesale_cost'],
                            'unconfirmed' => $isUnconfirmed,
                            'gateway_status' => $pingRes['status'] ?? 'error',
                            'price_source' => $isUnconfirmed ? 'unverified' : 'documentation_only',
                            'sync_status' => $isUnconfirmed ? 'not_supported' : 'documentation_only',
                            'verification_status' => $isUnconfirmed ? 'unconfirmed_endpoint_and_cost' : 'documentation_only',
                        ]
                    );
                }
            } catch (Throwable $e) {
                $this->upsertAuditSnapshot(
                    'thegreendome',
                    'TheGreenDome Identity & NIMC Gateway',
                    'thegreendome_wholesale_catalog',
                    'TheGreenDome Gateway Tariffs',
                    '/ipe/ipe-webhook.php',
                    null,
                    'ERROR',
                    $e->getMessage()
                );
            }
        }

        // Sync every nested option/version/tier/slip/bank/subtype price into provider_service_option_prices
        try {
            ProviderOptionPriceService::syncAllOptionPrices(
                $this->db,
                $twoSureLiveCatalog,
                $twoSureLiveModBanks,
                $twoSureLiveEnrollBanks,
                $tgdGatewayReachable
            );
        } catch (Throwable) {
        }

        // ---------------------------------------------------------------------
        // 3. UlamaData Telecom API (strictly read-only endpoints; zero DB writes)
        // ---------------------------------------------------------------------
        $ulama = new UlamaDataAdapter();
        if (!$ulama->hasCredentials()) {
            foreach ([
                ['ulamadata_data_plans', 'UlamaData Data Plans Tariff', '/api/data_plans'],
                ['ulamadata_airtime_pins', 'UlamaData Recharge PIN Catalogue', '/api/get-recharge-pins'],
                ['ulamadata_cable_plans', 'UlamaData Cable TV Plans', '/api/get-cable-plan'],
                ['ulamadata_exam_plans', 'UlamaData Exam PIN Plans', '/api/get-exam'],
            ] as [$sk, $snm, $ep]) {
                $this->upsertAuditSnapshot(
                    'ulamadata',
                    'UlamaData Telecom Gateway',
                    $sk,
                    $snm,
                    $ep,
                    null,
                    'NOT AVAILABLE',
                    'UlamaData API key is not configured on server; live wholesale tariff audit NOT AVAILABLE.'
                );
            }
        } else {
            $ulamaProbes = [
                [
                    'key' => 'ulamadata_data_plans',
                    'name' => 'UlamaData Data Plans Tariff (Min Plan Cost)',
                    'endpoint' => '/api/data_plans',
                    'fn' => static fn () => $ulama->fetchDataPlansSnapshot(),
                ],
                [
                    'key' => 'ulamadata_airtime_pins',
                    'name' => 'UlamaData Recharge PIN Catalogue (Min Cost)',
                    'endpoint' => '/api/get-recharge-pins',
                    'fn' => static fn () => $ulama->fetchAirtimePinCatalogue(),
                ],
                [
                    'key' => 'ulamadata_cable_plans',
                    'name' => 'UlamaData Cable TV Plans (Min Cost)',
                    'endpoint' => '/api/get-cable-plan',
                    'fn' => static fn () => $ulama->fetchCablePlans(),
                ],
                [
                    'key' => 'ulamadata_exam_plans',
                    'name' => 'UlamaData Exam PIN Plans (Min Cost)',
                    'endpoint' => '/api/get-exam',
                    'fn' => static fn () => $ulama->fetchExamPlans(),
                ],
            ];
            foreach ($ulamaProbes as $probe) {
                try {
                    $items = ($probe['fn'])();
                    $prices = [];
                    foreach ($items as $it) {
                        if (!is_array($it)) continue;
                        $p = $it['wholesale_cost'] ?? $it['price'] ?? $it['amount'] ?? null;
                        if (is_numeric($p) && (float)$p > 0) {
                            $prices[] = (float)$p;
                        }
                    }
                    $this->upsertAuditSnapshot(
                        'ulamadata',
                        'UlamaData Telecom Gateway',
                        $probe['key'],
                        $probe['name'] . ' (' . count($items) . ' items)',
                        $probe['endpoint'],
                        !empty($prices) ? round(min($prices), 2) : null,
                        !empty($prices) ? 'AVAILABLE' : 'NOT AVAILABLE',
                        !empty($prices) ? null : 'Endpoint returned 0 priced tariff entries.',
                        ['item_count' => count($items), 'min_cost' => !empty($prices) ? min($prices) : null, 'max_cost' => !empty($prices) ? max($prices) : null]
                    );
                } catch (Throwable $e) {
                    $this->upsertAuditSnapshot(
                        'ulamadata',
                        'UlamaData Telecom Gateway',
                        $probe['key'],
                        $probe['name'],
                        $probe['endpoint'],
                        null,
                        'ERROR',
                        $e->getMessage()
                    );
                }
            }
        }

        // ---------------------------------------------------------------------
        // 4. VTpass Telecom API (strictly read-only /service-variations)
        // ---------------------------------------------------------------------
        $vtpass = new VtpassAdapter();
        if (!$vtpass->hasCredentials()) {
            foreach ([
                ['vtpass_mtn_data', 'VTpass MTN Data Variations', '/service-variations?serviceID=mtn-data'],
                ['vtpass_dstv', 'VTpass DStv Bouquets', '/service-variations?serviceID=dstv'],
            ] as [$sk, $snm, $ep]) {
                $this->upsertAuditSnapshot(
                    'vtpass',
                    'VTpass Enterprise Gateway',
                    $sk,
                    $snm,
                    $ep,
                    null,
                    'NOT AVAILABLE',
                    'VTpass API credentials (api-key/public-key) are not configured on server; live pricing NOT AVAILABLE.'
                );
            }
        } else {
            foreach ([
                ['vtpass_mtn_data', 'VTpass MTN Data Variations (Min Cost)', 'mtn-data'],
                ['vtpass_dstv', 'VTpass DStv Bouquets (Min Cost)', 'dstv'],
            ] as [$sk, $snm, $sid]) {
                $ep = '/service-variations?serviceID=' . $sid;
                try {
                    $vars = $vtpass->fetchServiceVariations($sid);
                    $prices = [];
                    foreach ($vars as $v) {
                        if (!is_array($v)) continue;
                        $amt = $v['variation_amount'] ?? null;
                        if (is_numeric($amt) && (float)$amt > 0) {
                            $prices[] = (float)$amt;
                        }
                    }
                    $this->upsertAuditSnapshot(
                        'vtpass',
                        'VTpass Enterprise Gateway',
                        $sk,
                        $snm . ' (' . count($vars) . ' tiers)',
                        $ep,
                        !empty($prices) ? round(min($prices), 2) : null,
                        !empty($prices) ? 'AVAILABLE' : 'NOT AVAILABLE',
                        !empty($prices) ? null : 'Service variations endpoint returned no priced variations.',
                        ['variation_count' => count($vars), 'min_amount' => !empty($prices) ? min($prices) : null, 'max_amount' => !empty($prices) ? max($prices) : null]
                    );
                } catch (Throwable $e) {
                    $this->upsertAuditSnapshot(
                        'vtpass',
                        'VTpass Enterprise Gateway',
                        $sk,
                        $snm,
                        $ep,
                        null,
                        'ERROR',
                        $e->getMessage()
                    );
                }
            }
        }

        $auditData = $this->getProviderPriceAudit();

        AdminAuditService::record(
            $this->db,
            $actor,
            'ADMIN_PROVIDER_PRICE_AUDIT_EXECUTED',
            'provider_price_audit_snapshots',
            'global',
            ($auditData['summary'] ?? []) + ['source_ip' => substr($ipAddress, 0, 45)],
            'success'
        );

        return $auditData;
    }
}
