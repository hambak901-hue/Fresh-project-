<?php
/**
 * @file HacosBusinessIntegrationService.php
 * HACOS Phase L — Read-Only Business Integration Adapters & Approval-Gated Action Proposals.
 *
 * Strictly zero duplicated transaction or wallet ledgers; reads directly from authoritative
 * HambakTech tables with mandatory PII masking, and routes operational mutations through
 * SHA-256 Tier 3/4 Governance Approvals.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use Throwable;

class HacosBusinessIntegrationService
{
    public const HARD_FORBIDDEN_PROPOSAL_ACTIONS = [
        'direct_wallet_mutation',
        'wallet_credit',
        'wallet_debit',
        'customer_refund',
        'accounting_ledger_edit',
    ];

    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.integrations.view', $db, $request);

        $adapters = self::listAdapters($db, $ctx);
        $snapshots = self::listSnapshots($db, $ctx);
        $proposals = self::listProposals($db, $ctx);

        return [
            'summary' => [
                'adapters_count' => count($adapters),
                'enabled_adapters' => count(array_filter($adapters, fn($a) => !empty($a['is_enabled']))),
                'snapshots_count' => count($snapshots),
                'awaiting_approval_proposals' => count(array_filter($proposals, fn($p) => $p['status'] === 'awaiting_approval')),
                'zero_duplicate_ledgers' => true,
            ],
            'adapters' => $adapters,
            'snapshots' => $snapshots,
            'proposals' => $proposals,
        ];
    }

    public static function toggleAdapter(Database $db, array $ctx, string $adapterKey, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.integrations.manage', $db, $request);

        $row = $db->fetchOne('SELECT * FROM hacos_business_integration_adapters WHERE adapter_key = :ak LIMIT 1', ['ak' => $adapterKey]);
        if (!$row) {
            Response::notFound('Business integration adapter not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$row['department_code'], $db, $request);

        $enabled = !empty($payload['is_enabled']) ? 1 : 0;
        $db->execute('UPDATE hacos_business_integration_adapters SET is_enabled = :en WHERE id = :id', ['en' => $enabled, 'id' => $row['id']]);
        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_INTEGRATION_ADAPTER_UPDATED', 'integration_adapter', (string)$row['id'], ['adapter_key' => $adapterKey, 'is_enabled' => $enabled], 'success', $request);
        return $db->fetchOne('SELECT * FROM hacos_business_integration_adapters WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: [];
    }

    public static function captureSnapshot(Database $db, array $ctx, string $adapterKey, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.integrations.view', $db, $request);

        $adapter = $db->fetchOne('SELECT * FROM hacos_business_integration_adapters WHERE adapter_key = :ak LIMIT 1', ['ak' => $adapterKey]);
        if (!$adapter) {
            Response::notFound('Business integration adapter not found.');
        }
        if (empty($adapter['is_enabled'])) {
            Response::error('Integration adapter is currently disabled.', 422, ['adapter_key' => $adapterKey], 'ADAPTER_DISABLED');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$adapter['department_code'], $db, $request);

        [$metrics, $sample] = self::readDomainMetricsSafely($db, $adapterKey);

        $snapId = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_business_integration_snapshots
             (id, adapter_key, department_code, country_code, summary_metrics_json, masked_sample_json, captured_by_user_id)
             VALUES (:id, :ak, :dc, :cc, :met, :smp, :cby)',
            [
                'id' => $snapId,
                'ak' => $adapterKey,
                'dc' => $adapter['department_code'],
                'cc' => strtoupper((string)($ctx['country_scope'] ?? 'NG')),
                'met' => json_encode($metrics),
                'smp' => json_encode($sample),
                'cby' => $ctx['user_id'],
            ]
        );
        $db->execute('UPDATE hacos_business_integration_adapters SET last_synced_at = NOW() WHERE id = :id', ['id' => $adapter['id']]);

        return [
            'id' => $snapId,
            'adapter_key' => $adapterKey,
            'department_code' => $adapter['department_code'],
            'summary_metrics' => $metrics,
            'masked_sample' => $sample,
            'captured_at' => gmdate('c'),
        ];
    }

    public static function proposeAction(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.integrations.execute', $db, $request);

        $adapterKey = trim((string)($payload['adapter_key'] ?? ''));
        $actionType = strtolower(preg_replace('/[^a-z0-9_]/', '', strtolower(trim((string)($payload['action_type'] ?? '')))) ?: '');
        $rationale = mb_substr(trim((string)($payload['rationale'] ?? '')), 0, 1000);
        $targetRef = mb_substr(trim((string)($payload['target_ref'] ?? '')), 0, 120) ?: null;

        if ($adapterKey === '' || $actionType === '' || $rationale === '') {
            Response::error('adapter_key, action_type, and rationale are required.', 422);
        }
        if (in_array($actionType, self::HARD_FORBIDDEN_PROPOSAL_ACTIONS, true)) {
            Response::error("Prohibited integration mutation '{$actionType}' cannot be executed via Phase L adapters.", 403, ['action_type' => $actionType], 'AI_WALLET_MUTATION_FORBIDDEN');
        }

        $adapter = $db->fetchOne('SELECT * FROM hacos_business_integration_adapters WHERE adapter_key = :ak LIMIT 1', ['ak' => $adapterKey]);
        if (!$adapter) {
            Response::notFound('Business integration adapter not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$adapter['department_code'], $db, $request);

        $propId = Security::generateUuid();
        $propCode = 'BAP-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $tier = max(3, min(4, (int)($payload['approval_tier'] ?? 3)));

        $apr = HacosApprovalService::createApprovalRequest($db, $ctx, [
            'action_type' => 'business_adapter_' . $actionType,
            'resource_type' => 'business_action_proposal',
            'resource_id' => $propId,
            'department_code' => (string)$adapter['department_code'],
            'country_code' => (string)($ctx['country_scope'] ?? 'NG'),
            'tier' => $tier,
            'risk_level' => $tier >= 4 ? 'critical' : 'high',
            'reason' => "[{$adapterKey}] {$rationale}",
            'payload_snapshot' => [
                'adapter_key' => $adapterKey,
                'action_type' => $actionType,
                'target_ref' => $targetRef,
            ],
        ], $request);

        $db->execute(
            'INSERT INTO hacos_business_action_proposals
             (id, proposal_code, adapter_key, department_code, country_code, action_type, target_ref, rationale, proposed_payload_json, approval_tier, approval_id, status, proposed_by_user_id)
             VALUES (:id, :code, :ak, :dc, :cc, :at, :tr, :rsn, :pp, :tier, :aid, "awaiting_approval", :pby)',
            [
                'id' => $propId, 'code' => $propCode, 'ak' => $adapterKey,
                'dc' => $adapter['department_code'], 'cc' => strtoupper((string)($ctx['country_scope'] ?? 'NG')),
                'at' => $actionType, 'tr' => $targetRef, 'rsn' => $rationale,
                'pp' => json_encode($payload['proposed_payload'] ?? new \stdClass()),
                'tier' => $tier, 'aid' => $apr['id'] ?? null, 'pby' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_INTEGRATION_PROPOSAL_CREATED', 'business_action_proposal', $propId, ['proposal_code' => $propCode, 'adapter_key' => $adapterKey], 'success', $request);
        return $db->fetchOne('SELECT * FROM hacos_business_action_proposals WHERE id = :id LIMIT 1', ['id' => $propId]) ?: [];
    }

    /**
     * @return array{0: array<string, mixed>, 1: array<int, array<string, mixed>>}
     */
    private static function readDomainMetricsSafely(Database $db, string $adapterKey): array
    {
        $metrics = ['adapter_key' => $adapterKey, 'read_only' => true, 'pii_masked' => true];
        $samples = [];
        try {
            if ($adapterKey === 'telecom_vtu') {
                $row = $db->fetchOne('SELECT COUNT(*) AS total_tx, COALESCE(SUM(amount), 0) AS volume_ngn FROM transactions');
                $metrics['total_transactions'] = (int)($row['total_tx'] ?? 0);
                $metrics['total_volume_ngn'] = round((float)($row['volume_ngn'] ?? 0), 2);
                $txs = $db->fetchAll('SELECT id, category, type, gateway, status, amount, created_at FROM transactions ORDER BY created_at DESC LIMIT 5');
                foreach ($txs as $t) {
                    $samples[] = ['ref' => self::maskId((string)($t['id'] ?? '')), 'service' => $t['category'] ?? ($t['type'] ?? 'vtu'), 'status' => $t['status'] ?? 'unknown', 'amount_ngn' => (float)($t['amount'] ?? 0)];
                }
            } elseif ($adapterKey === 'identity_kyc') {
                $row = $db->fetchOne('SELECT COUNT(*) AS cnt FROM verification_records');
                $metrics['verification_count'] = (int)($row['cnt'] ?? 0);
            } elseif ($adapterKey === 'modifications_enrolment') {
                $row = $db->fetchOne('SELECT COUNT(*) AS cnt FROM modification_requests');
                $metrics['modification_requests_count'] = (int)($row['cnt'] ?? 0);
            } elseif ($adapterKey === 'neco_ncee') {
                $row = $db->fetchOne('SELECT COUNT(*) AS cnt FROM neco_registration_batches');
                $metrics['neco_batches_count'] = (int)($row['cnt'] ?? 0);
            } elseif ($adapterKey === 'printing_orders') {
                $row = $db->fetchOne('SELECT COUNT(*) AS cnt FROM printing_orders');
                $metrics['printing_orders_count'] = (int)($row['cnt'] ?? 0);
            } elseif ($adapterKey === 'academy_lms') {
                $rowStudents = $db->fetchOne('SELECT COUNT(*) AS cnt FROM academy_students');
                $rowApps = $db->fetchOne('SELECT COUNT(*) AS cnt FROM academy_applications');
                $metrics['academy_students_count'] = (int)($rowStudents['cnt'] ?? 0);
                $metrics['academy_applications_count'] = (int)($rowApps['cnt'] ?? 0);
                $metrics['academy_enrollments_count'] = $metrics['academy_students_count'];
            } elseif ($adapterKey === 'wallets_aggregate') {
                $row = $db->fetchOne('SELECT COUNT(*) AS active_wallets, COALESCE(SUM(wallet_balance), 0) AS total_liability_ngn FROM users WHERE status = "active"');
                $metrics['active_wallets_count'] = (int)($row['active_wallets'] ?? 0);
                $metrics['aggregate_liability_ngn'] = round((float)($row['total_liability_ngn'] ?? 0), 2);
            } elseif ($adapterKey === 'service_availability') {
                $row = $db->fetchOne('SELECT COUNT(*) AS cnt FROM service_availability_incidents');
                $metrics['incidents_count'] = (int)($row['cnt'] ?? 0);
            }
        } catch (Throwable $e) {
            $metrics['source_notice'] = 'Authoritative source table unavailable in current schema: ' . $e->getMessage();
        }
        return [$metrics, $samples];
    }

    private static function listAdapters(Database $db, array $ctx): array
    {
        if (empty($ctx['is_department_scoped'])) {
            return $db->fetchAll('SELECT * FROM hacos_business_integration_adapters ORDER BY department_code ASC');
        }
        $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
        if (empty($allowed)) {
            return [];
        }
        $ph = [];
        $params = [];
        foreach ($allowed as $i => $dc) {
            $k = 'adc_' . $i;
            $ph[] = ':' . $k;
            $params[$k] = $dc;
        }
        return $db->fetchAll('SELECT * FROM hacos_business_integration_adapters WHERE department_code IN (' . implode(', ', $ph) . ') ORDER BY department_code ASC', $params);
    }

    private static function listSnapshots(Database $db, array $ctx): array
    {
        $rows = $db->fetchAll('SELECT * FROM hacos_business_integration_snapshots ORDER BY captured_at DESC LIMIT 40');
        foreach ($rows as &$r) {
            $r['summary_metrics'] = json_decode((string)($r['summary_metrics_json'] ?? '{}'), true) ?: [];
            $r['masked_sample'] = json_decode((string)($r['masked_sample_json'] ?? '[]'), true) ?: [];
        }
        if (empty($ctx['is_department_scoped'])) {
            return $rows;
        }
        $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
        return array_values(array_filter($rows, fn($r) => in_array(strtoupper((string)$r['department_code']), $allowed, true)));
    }

    private static function listProposals(Database $db, array $ctx): array
    {
        $rows = $db->fetchAll('SELECT * FROM hacos_business_action_proposals ORDER BY created_at DESC LIMIT 50');
        if (empty($ctx['is_department_scoped'])) {
            return $rows;
        }
        $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
        return array_values(array_filter($rows, fn($r) => in_array(strtoupper((string)$r['department_code']), $allowed, true)));
    }

    public static function maskId(string $val): string
    {
        $clean = trim($val);
        if (strlen($clean) <= 6) {
            return '***' . substr($clean, -2);
        }
        return substr($clean, 0, 3) . '***' . substr($clean, -3);
    }
}
