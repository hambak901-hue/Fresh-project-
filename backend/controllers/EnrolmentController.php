<?php
/**
 * @file EnrolmentController.php
 * Stage 4 — HAMBAK ENROLMENT CENTRE Controller
 *
 * Manages verified 2SureVerify manual NIN Enrolment workflows:
 * - NIN Enrolment (Adult): bvn_enroll_adult -> /api/v1/bvn_enroll_adult.php (₦10,000 wholesale)
 * - NIN Enrolment (Child): bvn_enroll_child -> /api/v1/bvn_enroll_child.php (₦8,000 wholesale)
 *
 * Explicitly preserves NIN Enrolment naming (never miscategorised as BVN Enrolment)
 * and enforces strict unverified-service guardrails for BVN Enrolment & Arrangement
 * until confirmed submission endpoints exist in provider API documentation.
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use Throwable;
use RuntimeException;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Core\Auth;
use HambakTech\Core\SchemaSync;
use HambakTech\Services\WalletService;
use HambakTech\Services\FootprintService;
use HambakTech\Services\CustomerNotificationDispatcher;
use HambakTech\Services\PinSecurityService;
use HambakTech\Services\ReferralEngineService;
use HambakTech\Services\ResultDocumentService;
use HambakTech\Services\FulfilmentRouterService;
use HambakTech\Services\StatusNormalizationService;
use HambakTech\Services\ProviderCostExtractor;
use HambakTech\Services\ProviderResponseSanitizer;
use HambakTech\Services\AdminAuditService;
use HambakTech\Services\AdminOpsWalletService;
use HambakTech\Services\ServiceVisibilityService;
use HambakTech\Adapters\Verification\TwoSureVerifyAdapter;
use HambakTech\Adapters\Verification\TheGreenDomeAdapter;

class EnrolmentController
{
    private Database $db;
    private WalletService $walletService;

    /**
     * Only confirmed 2SureVerify submission endpoints are permitted for live customer enrolment orders.
     */
    private const VERIFIED_SERVICE_KEYS = [
        'bvn_enroll_adult',
        'bvn_enroll_child',
    ];

    public function __construct()
    {
        $this->db = Database::getInstance();
        $this->walletService = new WalletService();
    }

    private function resolveAdapter(?string $providerId): TwoSureVerifyAdapter|TheGreenDomeAdapter
    {
        $pid = strtolower(trim((string)$providerId));
        if ($pid === 'thegreendome') {
            return new TheGreenDomeAdapter();
        }
        return new TwoSureVerifyAdapter();
    }

    private function maskDigits(string $val): string
    {
        $clean = preg_replace('/\s+/', '', trim($val)) ?? '';
        if ($clean === '') {
            return 'N/A';
        }
        $len = strlen($clean);
        if ($len <= 5) {
            return str_repeat('•', $len);
        }
        return substr($clean, 0, 3) . str_repeat('•', max(3, $len - 6)) . substr($clean, -3);
    }

    private function decodeJsonColumn(mixed $val, array $default = []): array
    {
        if (is_array($val)) {
            return $val;
        }
        if (is_string($val) && trim($val) !== '') {
            $decoded = json_decode($val, true);
            if (is_array($decoded)) {
                return $decoded;
            }
        }
        return $default;
    }

    private function sanitizeCustomerError(string $message): string
    {
        return Security::sanitizeCustomerError($message);
    }

    private function normalizeFormSchema(array $schema, bool $includeProviderParams = false): array
    {
        $out = [];
        foreach ($schema as $f) {
            if (!is_array($f) || empty($f['key'])) {
                continue;
            }
            $item = $f;
            if (isset($item['helper']) && empty($item['help_text'])) {
                $item['help_text'] = $item['helper'];
            }
            unset($item['helper']);
            if (!$includeProviderParams) {
                unset($item['provider_param']);
            }
            $out[] = $item;
        }
        return $out;
    }

    private function normalizeRequiredDocuments(array $docs, bool $includeProviderParams = false): array
    {
        $out = [];
        foreach ($docs as $d) {
            if (!is_array($d) || empty($d['key'])) {
                continue;
            }
            $item = $d;
            if (empty($item['accepted_formats']) || !is_array($item['accepted_formats'])) {
                $item['accepted_formats'] = ['JPG', 'PNG', 'WEBP', 'PDF'];
            }
            if (empty($item['max_size_mb'])) {
                $item['max_size_mb'] = 5;
            }
            if (!$includeProviderParams) {
                unset($item['provider_file_param']);
            }
            $out[] = $item;
        }
        return $out;
    }

    private function getUnverifiedServiceNotices(): array
    {
        return [
            [
                'service_key' => 'unverified_bvn_enrolment',
                'name' => 'BVN Enrolment (Bank-Assisted)',
                'identity_domain' => 'BVN',
                'status' => 'unverified_disabled',
                'reason' => 'Provider API documentation exposes only the read-only helper /api/v1/bvn_enrollment_banks.php (bank list and ₦3,000 fee). No confirmed BVN Enrolment submission endpoint exists on 2SureVerify /api/v1/services.php.',
            ],
            [
                'service_key' => 'unverified_nin_bvn_arrangement',
                'name' => 'NIN / BVN Arrangement',
                'identity_domain' => 'NIN/BVN',
                'status' => 'unverified_disabled',
                'reason' => 'No NIN Arrangement or BVN Arrangement submission endpoint exists in 2SureVerify /api/v1/services.php or API documentation. /api/v1/bvn_modification_banks.php is strictly a helper list for BVN Modification.',
            ],
        ];
    }

    private function fetchSamplesByService(?string $serviceKey = null, bool $activeOnly = true): array
    {
        try {
            $sql = 'SELECT * FROM enrolment_sample_documents WHERE 1=1 ';
            $params = [];
            if ($serviceKey !== null && $serviceKey !== '') {
                $sql .= 'AND service_key = :sk ';
                $params['sk'] = $serviceKey;
            }
            if ($activeOnly) {
                $sql .= 'AND is_active = 1 ';
            }
            $sql .= 'ORDER BY created_at DESC';
            $rows = $this->db->fetchAll($sql, $params);
            $grouped = [];
            foreach ($rows as $r) {
                $sk = (string)$r['service_key'];
                $grouped[$sk][] = [
                    'id' => (string)$r['id'],
                    'service_key' => $sk,
                    'title' => (string)$r['title'],
                    'description' => (string)($r['description'] ?? ''),
                    'original_name' => (string)$r['original_name'],
                    'mime_type' => (string)$r['mime_type'],
                    'file_size' => (int)($r['file_size'] ?? 0),
                    'is_active' => (bool)$r['is_active'],
                    'file_url' => '/api/enrolments/sample/' . $r['id'],
                    'created_at' => $r['created_at'] ?? null,
                ];
            }
            return $serviceKey !== null && $serviceKey !== '' ? ($grouped[$serviceKey] ?? []) : $grouped;
        } catch (Throwable) {
            return [];
        }
    }

    private function formatServiceRow(array $row, bool $isAdmin = false, array $samples = []): array
    {
        $serviceKey = (string)($row['service_key'] ?? $row['key'] ?? '');
        $selling = (float)($row['selling_price'] ?? $row['price'] ?? 0);
        $wholesale = (float)($row['wholesale_cost'] ?? 0);
        $rawDocs = $this->decodeJsonColumn($row['required_documents'] ?? null, []);
        $rawSchema = $this->decodeJsonColumn($row['form_schema'] ?? null, []);
        $endpoint = trim((string)($row['endpoint'] ?? ''));
        $fulfilmentMode = strtolower(trim((string)($row['fulfilment_mode'] ?? '')));
        if (!in_array($fulfilmentMode, FulfilmentRouterService::VALID_MODES, true)) {
            $fulfilmentMode = ($row['provider_id'] ?? '') === 'hambak_manual' ? 'internal_manual' : 'provider_async';
        }
        $slaHours = isset($row['sla_hours']) && $row['sla_hours'] !== null ? (int)$row['sla_hours'] : null;
        $internalCost = (float)($row['internal_fulfilment_cost'] ?? 0);
        $isVerified = in_array($serviceKey, self::VERIFIED_SERVICE_KEYS, true) && ($endpoint !== '' || $fulfilmentMode === 'internal_manual');

        // Guardrail: never allow misleading BVN label on verified NIN Enrolment endpoints
        $displayName = (string)($row['name'] ?? '');
        if ($serviceKey === 'bvn_enroll_adult' && ($displayName === '' || stripos($displayName, 'bvn') !== false)) {
            $displayName = 'NIN Enrolment (Adult)';
        } elseif ($serviceKey === 'bvn_enroll_child' && ($displayName === '' || stripos($displayName, 'bvn') !== false)) {
            $displayName = 'NIN Enrolment (Child)';
        }

        $formatted = [
            'id' => (string)($row['id'] ?? ''),
            'key' => $serviceKey,
            'service_key' => $serviceKey,
            'category' => 'enrolment',
            'identity_domain' => 'NIN',
            'enrolment_type' => $serviceKey === 'bvn_enroll_child' ? 'NIN_CHILD' : 'NIN_ADULT',
            'name' => $displayName,
            'description' => (string)($row['description'] ?? ''),
            'selling_price' => $selling,
            'price' => $selling,
            'is_active' => $isVerified && (bool)($row['is_active'] ?? true),
            'enabled' => $isVerified && (bool)($row['is_active'] ?? true),
            'verified_provider_service' => $isVerified,
            'processing_type' => 'manual',
            'fulfilment_mode' => $fulfilmentMode,
            'sla_hours' => $slaHours,
            'manual_label' => (string)(!empty($row['manual_label']) ? $row['manual_label'] : 'Manual Processing'),
            'estimated_turnaround' => (string)(!empty($row['estimated_turnaround']) ? $row['estimated_turnaround'] : '3 – 7 Business Days (Manual Processing)'),
            'supported_notes' => (string)($row['supported_notes'] ?? ''),
            'required_fields' => $this->decodeJsonColumn($row['required_fields'] ?? null, []),
            'required_documents' => $this->normalizeRequiredDocuments($rawDocs, $isAdmin),
            'form_schema' => $this->normalizeFormSchema($rawSchema, $isAdmin),
            'sample_documents' => $samples,
            'updated_at' => $row['updated_at'] ?? null,
        ];

        if ($isAdmin) {
            $provId = (string)($row['provider_id'] ?? '2sureverify');
            $provLower = strtolower(trim($provId));
            if ($fulfilmentMode === 'internal_manual' || $provLower === 'hambak_manual') {
                $mappingSpec = [
                    'service_key' => $serviceKey,
                    'endpoint' => 'internal://hambak-manual',
                    'method' => 'INTERNAL',
                    'provider_schema_verified' => true,
                    'verification_note' => 'Routed to HAMBAK Internal Fulfilment Desk (internal_manual). External provider payload mapping does not apply.',
                    'fields' => [],
                    'files' => [],
                ];
            } elseif (in_array($provLower, ['veripine', 'thegreendome'], true)) {
                $mappingSpec = [
                    'service_key' => $serviceKey,
                    'endpoint' => $endpoint,
                    'method' => 'UNSUPPORTED',
                    'provider_schema_verified' => false,
                    'verification_note' => 'Configured external provider does not support NIN enrolment submissions.',
                    'fields' => [],
                    'files' => [],
                ];
            } else {
                $mappingSpec = TwoSureVerifyAdapter::getEnrolmentMappingSpec($serviceKey, $rawSchema, $rawDocs);
            }
            $formatted['provider_id'] = $provId;
            $formatted['provider'] = $formatted['provider_id'];
            $formatted['endpoint'] = $endpoint;
            $formatted['wholesale_cost'] = $wholesale;
            $formatted['internal_fulfilment_cost'] = $internalCost;
            $effectiveCost = $fulfilmentMode === 'internal_manual' ? $internalCost : $wholesale;
            $formatted['profit'] = round($selling - $effectiveCost, 2);
            $formatted['margin_percent'] = $selling > 0 ? round((($selling - $effectiveCost) / $selling) * 100, 1) : 0.0;
            $formatted['internal_manual_eligible'] = !empty($row['internal_manual_eligible']);
            $formatted['provider_schema_verified'] = (bool)($mappingSpec['provider_schema_verified'] ?? false);
            $formatted['payload_mapping'] = $mappingSpec;
        }

        if (\HambakTech\Services\AdminOpsContext::isActive()) {
            $opsWalletSvc = new \HambakTech\Services\AdminOpsWalletService($this->db);
            $isSuperAdminOps = \HambakTech\Services\AdminOpsWalletService::isSuperAdmin(\HambakTech\Services\AdminOpsContext::getActor());
            $defaultPid = (string)($row['provider_id'] ?? '2sureverify');
            $formatted['provider_options'] = $opsWalletSvc->listProviderCostOptions($serviceKey, $isSuperAdminOps, $defaultPid);
            try {
                $opsCostSpec = $opsWalletSvc->resolveStrictProviderCost($serviceKey);
                $opsCharge = round((float)($opsCostSpec['total_charge'] ?? $opsCostSpec['unit_cost']), 2);
                $formatted['selling_price'] = $opsCharge;
                $formatted['price'] = $opsCharge;
                $formatted['provider_id'] = (string)$opsCostSpec['provider_id'];
                $formatted['provider'] = $formatted['provider_id'];
                $formatted['selected_provider_id'] = $formatted['provider_id'];
                $formatted['fulfilment_mode'] = (string)($opsCostSpec['fulfilment_mode'] ?? $fulfilmentMode);
                $formatted['provider_cost'] = $isSuperAdminOps ? (float)$opsCostSpec['base_provider_cost'] : $opsCharge;
                $formatted['cost_configured'] = true;
                $formatted['cost_error'] = null;
            } catch (Throwable $opsEx) {
                $formatted['selling_price'] = 0.0;
                $formatted['price'] = 0.0;
                $formatted['provider_id'] = $defaultPid;
                $formatted['provider'] = $defaultPid;
                $formatted['selected_provider_id'] = $defaultPid;
                $formatted['provider_cost'] = null;
                $formatted['cost_configured'] = false;
                $formatted['cost_error'] = $opsEx->getMessage();
            }
            $formatted['execution_context'] = 'ADMIN_INTERNAL';
            unset($formatted['profit'], $formatted['margin_percent']);
        }

        return $formatted;
    }

    private function formatOrderRow(array $row, bool $isAdmin = false): array
    {
        $fields = $this->decodeJsonColumn($row['submitted_fields'] ?? null, []);
        foreach (['password', 'pin', 'transaction_pin'] as $secKey) {
            if (isset($fields[$secKey]) && $fields[$secKey] !== '') {
                $fields[$secKey] = '[PROTECTED]';
            }
        }
        $clarReq = is_array($fields['clarification_request'] ?? null) ? $fields['clarification_request'] : null;
        if (!$isAdmin && is_array($clarReq)) {
            unset($clarReq['requested_by_id'], $clarReq['requested_by_name']);
            $fields['clarification_request'] = $clarReq;
        }
        $docs = $this->decodeJsonColumn($row['supporting_documents'] ?? null, []);
        $customerPrice = (float)($row['customer_price'] ?? 0);
        $providerCost = (float)($row['provider_cost'] ?? 0);
        $internalFulfilmentCost = (float)($row['internal_fulfilment_cost'] ?? 0);
        $fulfilmentMode = strtolower(trim((string)($row['fulfilment_mode'] ?? '')));
        if (!in_array($fulfilmentMode, FulfilmentRouterService::VALID_MODES, true)) {
            $fulfilmentMode = FulfilmentRouterService::isInternalManualOrder($row) ? 'internal_manual' : 'provider_async';
        }
        $effectiveCost = $fulfilmentMode === 'internal_manual' ? $internalFulfilmentCost : $providerCost;
        $profit = (float)($row['profit'] ?? ($customerPrice - $effectiveCost));

        $resultMeta = ResultDocumentService::formatResultMetadata($this->db, $row, 'enrolment', $isAdmin);
        $infoHistory = $this->decodeJsonColumn($row['additional_info_history'] ?? null, []);
        if (!$isAdmin && is_array($infoHistory)) {
            $infoHistory = array_map(static function ($entry) {
                if (!is_array($entry)) {
                    return $entry;
                }
                unset($entry['reviewed_by'], $entry['staff_name'], $entry['assigned_staff_name'], $entry['actor_id']);
                return $entry;
            }, $infoHistory);
        }
        $queryReviewStatus = (string)($fields['query_review_status'] ?? '');

        $checklist = $this->decodeJsonColumn($row['document_review_checklist'] ?? null, []);
        if (!$isAdmin && is_array($checklist)) {
            $cleanChecklist = [];
            foreach ($checklist as $ck => $cv) {
                if (is_array($cv)) {
                    unset($cv['reviewed_by'], $cv['staff_name'], $cv['assigned_staff_name'], $cv['actor_id']);
                }
                $cleanChecklist[$ck] = $cv;
            }
            $checklist = $cleanChecklist;
        }
        $isRefundable = array_key_exists('is_refundable', $row) ? (bool)(int)$row['is_refundable'] : true;

        $statusHistory = [];
        try {
            $histSql = $isAdmin
                ? 'SELECT id, order_id, previous_status, new_status, actor_type, actor_id, remarks, is_customer_visible, created_at FROM enrolment_status_history WHERE order_id = :oid ORDER BY created_at ASC'
                : 'SELECT id, order_id, previous_status, new_status, actor_type, remarks, created_at FROM enrolment_status_history WHERE order_id = :oid AND is_customer_visible = 1 ORDER BY created_at ASC';
            $histRows = $this->db->fetchAll($histSql, ['oid' => (string)($row['id'] ?? '')]);
            foreach ($histRows as $hr) {
                $remarkText = (string)($hr['remarks'] ?? '');
                if (!$isAdmin && $remarkText !== '') {
                    $remarkText = $this->sanitizeCustomerError($remarkText);
                    $remarkText = str_ireplace(
                        ['HAMBAK Manual Desk', 'HAMBAK MANUAL', 'HAMBAK Desk', 'hambak_manual', '2SureVerify', 'Veripine'],
                        ['Manual Processing', 'manual processing', 'processing team', 'manual', 'verification provider', 'verification provider'],
                        $remarkText
                    );
                }
                $entry = [
                    'id' => (string)($hr['id'] ?? ''),
                    'previous_status' => $hr['previous_status'] ?? null,
                    'new_status' => (string)($hr['new_status'] ?? ''),
                    'actor_type' => (string)($hr['actor_type'] ?? 'system'),
                    'remarks' => $remarkText !== '' ? $remarkText : null,
                    'created_at' => $hr['created_at'] ?? null,
                ];
                if ($isAdmin) {
                    $entry['actor_id'] = $hr['actor_id'] ?? null;
                    $entry['is_customer_visible'] = (bool)(int)($hr['is_customer_visible'] ?? 1);
                }
                $statusHistory[] = $entry;
            }
        } catch (Throwable) {
        }

        $item = array_merge([
            'id' => (string)($row['id'] ?? ''),
            'order_number' => (string)($row['order_number'] ?? ''),
            'user_id' => (string)($row['user_id'] ?? ''),
            'enrolment_type' => (string)($row['enrolment_type'] ?? 'NIN_ADULT'),
            'identity_domain' => (string)($row['identity_domain'] ?? 'NIN'),
            'service_key' => (string)($row['service_key'] ?? ''),
            'service_name' => (string)($row['service_name'] ?? ''),
            'applicant_name' => (string)($row['applicant_name'] ?? ''),
            'applicant_phone_masked' => (string)($row['applicant_phone_masked'] ?? ''),
            'submitted_fields' => $fields,
            'supporting_documents' => $docs,
            'document_review_checklist' => is_array($checklist) ? $checklist : [],
            'customer_price' => $customerPrice,
            'is_refundable' => $isRefundable,
            'fulfilment_mode' => $fulfilmentMode,
            'sla_due_at' => $row['sla_due_at'] ?? null,
            'awaiting_admin_review' => !empty($row['awaiting_admin_review']),
            'payment_reference' => (string)($row['payment_reference'] ?? ''),
            'refund_reference' => $row['refund_reference'] ?? null,
            'provider_remarks' => $row['provider_remarks'] ?? null,
            'requested_corrections' => $row['requested_corrections'] ?? null,
            'clarification_request' => $clarReq,
            'clarification_deadline' => $row['clarification_deadline'] ?? ($clarReq['submission_deadline'] ?? null),
            'cancelled_at' => $row['cancelled_at'] ?? null,
            'cancellation_reason' => $row['cancellation_reason'] ?? null,
            'estimated_completion_text' => (string)($row['estimated_completion_text'] ?? '3 – 7 Business Days (Manual Processing)'),
            'status' => (string)($row['status'] ?? 'pending'),
            'query_review_status' => $queryReviewStatus !== '' ? $queryReviewStatus : null,
            'additional_info_history' => $infoHistory,
            'status_history' => $statusHistory,
            'reviewed_at' => $row['reviewed_at'] ?? null,
            'completed_at' => $row['completed_at'] ?? null,
            'created_at' => $row['created_at'] ?? null,
            'updated_at' => $row['updated_at'] ?? null,
        ], $resultMeta);

        if ($isAdmin) {
            $item['claimed_by'] = $row['claimed_by'] ?? null;
            $item['claimed_at'] = $row['claimed_at'] ?? null;
            $item['assigned_by'] = $row['assigned_by'] ?? null;
            $item['assigned_to'] = $row['assigned_to'] ?? null;
            $item['assigned_staff_name'] = $row['assigned_staff_name'] ?? null;
            $item['assigned_at'] = $row['assigned_at'] ?? null;
            $item['assignment_accepted_at'] = $row['assignment_accepted_at'] ?? null;
            $item['provider_reference'] = $row['provider_reference'] ?? null;
            $item['provider_transaction_id'] = $row['provider_transaction_id'] ?? null;
            $item['provider_status'] = $row['provider_status'] ?? null;
            $item['provider_refunded'] = isset($row['provider_refunded']) ? (bool)(int)$row['provider_refunded'] : null;
            $item['provider_refunded_amount'] = (float)($row['provider_refunded_amount'] ?? 0);
            $item['customer_name'] = $row['customer_name'] ?? null;
            $item['customer_email'] = $row['customer_email'] ?? null;
            $item['customer_phone'] = $row['customer_phone'] ?? null;
            $item['provider_cost'] = $providerCost;
            $item['internal_fulfilment_cost'] = $internalFulfilmentCost;
            $item['routing_snapshot'] = FulfilmentRouterService::extractOrderRoutingSnapshot($row);
            $item['profit'] = round($profit, 2);
            $item['provider_id'] = (string)($row['provider_id'] ?? '2sureverify');
            $item['endpoint'] = (string)($row['endpoint'] ?? '');
            $item['admin_notes'] = $row['admin_notes'] ?? null;
            $item['reviewed_by'] = $row['reviewed_by'] ?? null;
            $item['result_verification_status'] = $row['result_verification_status'] ?? 'none';
            $item['result_verified_by'] = $row['result_verified_by'] ?? null;
            $item['result_verified_at'] = $row['result_verified_at'] ?? null;
            $item['result_verification_notes'] = $row['result_verification_notes'] ?? null;
            $item['completion_approved_by'] = $row['completion_approved_by'] ?? null;
            $item['completion_approved_at'] = $row['completion_approved_at'] ?? null;
            $item['cancelled_by'] = $row['cancelled_by'] ?? null;
            $decodedProvResp = $this->decodeJsonColumn($row['provider_response'] ?? null, []);
            $item['provider_response'] = !empty($decodedProvResp)
                ? ProviderResponseSanitizer::sanitizePayload($decodedProvResp)
                : [];
            $item['cost_breakdown'] = ProviderCostExtractor::buildOrderCostBreakdown($row, 'enrolment');
        } else {
            if (!empty($item['provider_remarks'])) {
                $item['provider_remarks'] = $this->sanitizeCustomerError((string)$item['provider_remarks']);
            }
        }

        return StatusNormalizationService::attachStatusFields($item, 'enrolment', $row, $isAdmin);
    }

    private function appendStatusHistory(
        string $orderId,
        ?string $previousStatus,
        string $newStatus,
        string $actorType = 'system',
        ?string $actorId = null,
        ?string $remarks = null,
        bool $isCustomerVisible = true
    ): void {
        try {
            $this->db->execute(
                'INSERT INTO enrolment_status_history
                    (id, order_id, previous_status, new_status, actor_type, actor_id, remarks, is_customer_visible, created_at)
                 VALUES (:id, :oid, :prev, :newst, :atype, :aid, :rem, :vis, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'oid' => $orderId,
                    'prev' => $previousStatus,
                    'newst' => $newStatus,
                    'atype' => in_array($actorType, ['customer', 'provider', 'admin', 'system'], true) ? $actorType : 'system',
                    'aid' => $actorId,
                    'rem' => $remarks !== null && trim($remarks) !== '' ? trim($remarks) : null,
                    'vis' => $isCustomerVisible ? 1 : 0,
                ]
            );
        } catch (Throwable) {
        }
    }

    private function recordAudit(array $admin, string $action, array $details, ?Request $request = null): void
    {
        try {
            $this->db->execute(
                'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
                 VALUES (:id, :uid, :email, :act, :det, :ip, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'uid' => (string)($admin['id'] ?? ''),
                    'email' => (string)($admin['email'] ?? ''),
                    'act' => $action,
                    'det' => json_encode($details, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                    'ip' => $request ? $request->getIp() : ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0'),
                ]
            );
        } catch (Throwable) {
        }
    }

    private function notifyCustomer(string $userId, string $title, string $body, string $notifType, string $reference, array $emailMeta = []): void
    {
        $statusVal = strtolower(trim((string)($emailMeta['status'] ?? 'pending')));
        $event = strtolower(trim((string)($emailMeta['event'] ?? match ($statusVal) {
            'completed' => 'application_completed',
            'query_required' => 'additional_info_required',
            'rejected' => 'application_rejected',
            'refunded' => 'application_refunded',
            'failed' => 'application_failed',
            'processing', 'under_review', 'assigned' => 'status_updated',
            default => 'application_received',
        })));
        $rec = is_array($emailMeta['record'] ?? null) ? $emailMeta['record'] : null;
        $recordId = trim((string)($emailMeta['record_id'] ?? ($rec['id'] ?? '')));
        $scope = $recordId !== '' ? $recordId : $reference;
        $defaultKey = "{$event}:enrolment:{$scope}" . ($event === 'status_updated' ? ":{$statusVal}" : '');

        CustomerNotificationDispatcher::dispatch($this->db, [
            'user_id' => $userId,
            'event' => $event,
            'event_key' => (string)($emailMeta['event_key'] ?? $defaultKey),
            'domain' => 'enrolment',
            'record_id' => $recordId !== '' ? $recordId : null,
            'reference' => (string)($emailMeta['order_number'] ?? $reference),
            'title' => $title,
            'message' => $body,
            'notif_type' => $notifType,
            'category' => 'service',
            'action_link' => (string)($emailMeta['action_link'] ?? ($reference !== '' ? '#services?ref=' . urlencode($reference) : '#services')),
            'action_label' => (string)($emailMeta['action_label'] ?? 'View Order'),
            'service_name' => (string)($emailMeta['service_name'] ?? 'NIN Enrolment'),
            'status_label' => strtoupper(str_replace('_', ' ', $statusVal ?: 'PENDING')),
            'email_subject' => "HAMBAKTECH: {$title} (" . (string)($emailMeta['order_number'] ?? $reference) . ")",
            'email_heading' => 'HAMBAKTECH Enrolment Centre',
            'audit_action' => 'ENROLMENT_NOTIFICATION_EMAIL',
            'document_id' => $emailMeta['document_id'] ?? ($rec['result_document_id'] ?? null),
            'document_version' => $emailMeta['document_version'] ?? null,
            'record' => $rec,
            'require_released_document' => !empty($emailMeta['require_released_document']),
            'send_in_app' => !array_key_exists('send_in_app', $emailMeta) || !empty($emailMeta['send_in_app']),
            'send_message' => !array_key_exists('send_message', $emailMeta) || !empty($emailMeta['send_message']),
            'send_email' => !array_key_exists('send_email', $emailMeta) || !empty($emailMeta['send_email']),
        ]);
    }

    /**
     * Issue AT MOST ONE atomic refund for a failed or rejected enrolment order.
     */
    private function issueSingleAtomicRefund(string $orderId, string $reason, ?string $actorId = null, string $targetStatus = 'refunded'): array
    {
        return $this->db->withTransaction(function (Database $db) use ($orderId, $reason, $actorId, $targetStatus) {
            $order = $db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id FOR UPDATE', ['id' => $orderId]);
            if (!$order) {
                throw new RuntimeException('Enrolment order not found for refund.');
            }

            if (!empty($order['refund_reference']) || $order['status'] === 'refunded') {
                $wallet = $db->fetchOne('SELECT balance FROM wallets WHERE user_id = :uid', ['uid' => $order['user_id']]);
                return [
                    'refunded' => false,
                    'already_refunded' => true,
                    'refund_reference' => $order['refund_reference'],
                    'balance_after' => $wallet ? (float)$wallet['balance'] : null,
                ];
            }

            if ($order['status'] === 'completed') {
                throw new RuntimeException('Completed enrolment orders cannot be auto-refunded.');
            }

            $refundRef = 'REFUND_' . $order['payment_reference'];
            $amount = (float)$order['customer_price'];

            $refundRes = $this->walletService->attemptConfirmedRefund(
                (string)$order['user_id'],
                $amount,
                'enrolment_refund',
                $refundRef,
                "Refund for {$order['service_name']} ({$order['order_number']})",
                [
                    'enrolment_order_id' => $order['id'],
                    'order_number' => $order['order_number'],
                    'payment_reference' => $order['payment_reference'],
                    'actor_id' => $actorId,
                ],
                [
                    'original_reference' => (string)$order['payment_reference'],
                    'idempotency_key' => 'refund:' . mb_substr((string)$order['payment_reference'], 0, 90),
                ]
            );

            if (!empty($refundRes['blocked'])) {
                $wallet = $db->fetchOne('SELECT balance FROM wallets WHERE user_id = :uid', ['uid' => $order['user_id']]);
                return [
                    'refunded' => false,
                    'blocked' => true,
                    'already_reversed' => !empty($refundRes['already_reversed']),
                    'already_refunded' => !empty($refundRes['already_refunded']),
                    'refund_reference' => $refundRes['refund_reference'] ?? null,
                    'balance_after' => $wallet ? (float)$wallet['balance'] : null,
                ];
            }

            $refundConfirmed = !empty($refundRes['confirmed']);
            $balanceAfter = $refundRes['balance_after'] ?? null;
            if ($refundConfirmed && !empty($refundRes['refund_reference'])) {
                $refundRef = (string)$refundRes['refund_reference'];
            }

            $finalStatus = $refundConfirmed
                ? (in_array($targetStatus, ['failed', 'rejected', 'refunded'], true) ? $targetStatus : 'refunded')
                : 'failed';
            $safeRem = Security::sanitizeCustomerError($reason, '');
            $db->execute(
                'UPDATE enrolment_orders
                 SET status = :st,
                     refund_reference = :rref,
                     provider_remarks = COALESCE(NULLIF(:rem, ""), provider_remarks),
                     provider_cost = 0.00,
                     profit = 0.00,
                     reviewed_by = COALESCE(:rby, reviewed_by),
                     reviewed_at = CASE WHEN :rby2 IS NOT NULL THEN NOW() ELSE reviewed_at END,
                     updated_at = NOW()
                 WHERE id = :id',
                [
                    'st' => $finalStatus,
                    'rref' => $refundConfirmed ? $refundRef : null,
                    'rem' => $safeRem,
                    'rby' => $actorId,
                    'rby2' => $actorId,
                    'id' => $order['id'],
                ]
            );

            return [
                'refunded' => $refundConfirmed,
                'refund_pending' => !$refundConfirmed,
                'already_refunded' => false,
                'refund_reference' => $refundRef,
                'balance_after' => $balanceAfter,
            ];
        });
    }

    /**
     * GET /api/enrolments/services
     * Returns strictly verified and enabled NIN Enrolment services (Adult & Child).
     */
    public function services(Request $request): void
    {
        SchemaSync::syncEnrolmentCatalog($this->db);
        $user = Auth::user($request);
        $isAdmin = $user && Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));

        $rows = $this->db->fetchAll(
            'SELECT s.*, c.code as category_code
             FROM service_catalogue s
             JOIN service_categories c ON c.id = s.category_id
             WHERE c.code = "enrolment"
               AND s.is_active = 1
               AND s.service_key IN ("bvn_enroll_adult", "bvn_enroll_child")
             ORDER BY s.selling_price DESC, s.name ASC'
        );

        $samplesByService = $this->fetchSamplesByService(null, true);
        $services = [];
        foreach ($rows as $row) {
            if (empty(trim((string)($row['endpoint'] ?? ''))) && ($row['fulfilment_mode'] ?? '') !== 'internal_manual') {
                continue;
            }
            $sk = (string)$row['service_key'];
            $services[] = $this->formatServiceRow($row, $isAdmin, $samplesByService[$sk] ?? []);
        }

        ServiceVisibilityService::sendNoCacheHeaders();
        $services = ServiceVisibilityService::filterServicesForUser($this->db, $user, 'enrolment', $services);
        Response::success([
            'services' => $services,
            'count' => count($services),
            'execution_context' => \HambakTech\Services\AdminOpsContext::isActive() ? 'ADMIN_INTERNAL' : 'CUSTOMER',
        ]);
    }

    /**
     * POST /api/enrolments/upload-document
     */
    public function uploadDocument(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $docKey = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$request->input('doc_key', 'enrolment_doc')) ?: 'enrolment_doc';
        $serviceKey = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$request->input('service_key', ''));
        $rawAppId = trim((string)($request->input('application_id', $request->input('order_id', ''))));

        if (!isset($_FILES['file']) || ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            Response::error('Please attach a valid supporting document file.', 422);
        }

        $linkedAppId = null;
        if ($rawAppId !== '') {
            $appRow = $this->db->fetchOne(
                'SELECT id, user_id FROM enrolment_orders WHERE id = :id1 OR order_number = :id2 LIMIT 1',
                ['id1' => $rawAppId, 'id2' => $rawAppId]
            );
            if (!$appRow) {
                Response::notFound('Referenced enrolment order not found.');
            }
            if ((string)$appRow['user_id'] !== (string)$user['id']) {
                Response::forbidden('You do not have permission to attach documents to this enrolment order.');
            }
            $linkedAppId = (string)$appRow['id'];
        }

        $maxSizeMb = 5;
        $configuredFormats = ['JPG', 'PNG', 'WEBP', 'PDF'];
        if ($serviceKey !== '') {
            $srv = $this->db->fetchOne(
                'SELECT s.required_documents FROM service_catalogue s
                 JOIN service_categories c ON c.id = s.category_id
                 WHERE s.service_key = :sk AND c.code = "enrolment"
                 LIMIT 1',
                ['sk' => $serviceKey]
            );
            if ($srv) {
                $docsSpec = $this->decodeJsonColumn($srv['required_documents'] ?? null, []);
                foreach ($docsSpec as $ds) {
                    if (is_array($ds) && (string)($ds['key'] ?? '') === $docKey) {
                        if (!empty($ds['accepted_formats']) && is_array($ds['accepted_formats'])) {
                            $configuredFormats = array_values(array_filter(array_map('strtoupper', $ds['accepted_formats'])));
                        }
                        if (!empty($ds['max_size_mb']) && is_numeric($ds['max_size_mb'])) {
                            $maxSizeMb = max(1, min(25, (int)$ds['max_size_mb']));
                        }
                        break;
                    }
                }
            }
        }

        $safeExtMap = [
            'jpg'  => ['jpg', 'jpeg'],
            'jpeg' => ['jpg', 'jpeg'],
            'png'  => ['png'],
            'webp' => ['webp'],
            'pdf'  => ['pdf'],
        ];
        $allowedExts = [];
        foreach ($configuredFormats as $fmt) {
            $lf = strtolower(trim((string)$fmt));
            if (isset($safeExtMap[$lf])) {
                foreach ($safeExtMap[$lf] as $e) {
                    $allowedExts[] = $e;
                }
            }
        }
        $allowedExts = array_values(array_unique($allowedExts ?: ['jpg', 'jpeg', 'png', 'webp', 'pdf']));

        try {
            $stored = ResultDocumentService::storeUploadedDocument($this->db, $_FILES['file'], (string)$user['id'], [
                'document_type' => 'enrolment_' . $docKey,
                'application_domain' => $linkedAppId !== null ? 'enrolment' : null,
                'application_id' => $linkedAppId,
                'subdir' => 'uploads',
                'prefix' => 'enr_' . $docKey,
                'file_url_prefix' => '/api/enrolments/document/',
                'max_bytes' => $maxSizeMb * 1024 * 1024,
                'allowed_exts' => $allowedExts,
            ]);
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (Throwable $e) {
            Security::logPrivateError('EnrolmentDocUpload', $e, ['user_id' => $user['id'], 'doc_key' => $docKey]);
            Response::error('Failed to store uploaded document securely.', 500);
        }

        ResultDocumentService::recordDocumentAudit($this->db, $user, 'ENROLMENT_DOCUMENT_UPLOADED', [
            'document_id' => $stored['id'],
            'doc_key' => $docKey,
            'service_key' => $serviceKey ?: null,
            'application_id' => $linkedAppId,
            'sha256_hash' => $stored['sha256_hash'],
            'file_size' => $stored['file_size'],
        ], $request->getIp());

        Response::success([
            'document' => [
                'id' => $stored['id'],
                'doc_key' => $docKey,
                'original_name' => $stored['original_name'],
                'mime_type' => $stored['mime_type'],
                'file_size' => $stored['file_size'],
                'sha256_hash' => $stored['sha256_hash'],
                'file_url' => $stored['file_url'],
            ],
        ], 'Supporting document uploaded securely.');
    }

    /**
     * GET /api/enrolments/document/:id
     */
    public function getDocument(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $docId = trim((string)($params['id'] ?? ''));

        $doc = $this->db->fetchOne('SELECT * FROM uploaded_documents WHERE id = :id LIMIT 1', ['id' => $docId]);
        if (!$doc) {
            Response::notFound('Supporting document not found.');
        }

        $isOwner = (string)$doc['user_id'] === (string)$user['id'];
        if (!$isOwner) {
            $authorizedStaff = false;
            if (Auth::isAdmin($user)) {
                if (Auth::hasPermission($user, 'services') || Auth::isManualFulfilmentSupervisor($user)) {
                    $authorizedStaff = true;
                } elseif (Auth::hasPermission($user, 'manual_fulfilment.view')) {
                    if (!empty($doc['application_id']) && ($doc['application_domain'] ?? '') === 'enrolment') {
                        $linkedRec = $this->db->fetchOne(
                            'SELECT id, user_id, fulfilment_mode, provider_id, assigned_to, claimed_by, result_verification_status
                             FROM enrolment_orders WHERE id = :id LIMIT 1',
                            ['id' => $doc['application_id']]
                        );
                        if ($linkedRec && Auth::canAccessManualRecord($user, $linkedRec)) {
                            $authorizedStaff = true;
                        }
                    }
                    if (!$authorizedStaff) {
                        $enrRows = $this->db->fetchAll(
                            'SELECT id, user_id, fulfilment_mode, provider_id, assigned_to, claimed_by, result_verification_status
                             FROM enrolment_orders WHERE user_id = :uid AND supporting_documents LIKE :doclike LIMIT 10',
                            ['uid' => $doc['user_id'], 'doclike' => '%' . $docId . '%']
                        );
                        foreach ($enrRows as $er) {
                            if (Auth::canAccessManualRecord($user, $er)) {
                                $authorizedStaff = true;
                                break;
                            }
                        }
                    }
                }
            }
            if (!$authorizedStaff) {
                Response::forbidden('Unauthorized access to document.');
            }
        }

        $resolved = ResultDocumentService::resolveStoredFilePath($doc);
        if ($resolved === null) {
            Response::notFound('Document file missing from storage.');
        }

        ResultDocumentService::streamUploadedFile($doc, $resolved['path'], 'inline');
    }

    /**
     * GET /api/enrolments/:id/result-document
     */
    public function downloadResultDocument(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $id = trim((string)($params['id'] ?? ''));
        $forceDownload = in_array((string)$request->query('download', ''), ['1', 'true', 'yes'], true);
        ResultDocumentService::streamResultDocument($this->db, $user, 'enrolment', $id, $forceDownload);
    }

    /**
     * GET /api/enrolments/sample/:id
     */
    public function getSampleDocument(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $isStaff = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $id = trim((string)($params['id'] ?? ''));

        $sample = $this->db->fetchOne('SELECT * FROM enrolment_sample_documents WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$sample || (!$isStaff && empty($sample['is_active']))) {
            Response::notFound('Sample document not found.');
        }

        $resolved = ResultDocumentService::resolveStoredFilePath(['file_path' => (string)($sample['file_path'] ?? '')]);
        if ($resolved === null) {
            Response::notFound('Sample document file missing from storage.');
        }

        ResultDocumentService::streamUploadedFile($sample, $resolved['path'], 'inline');
    }

    /**
     * POST /api/enrolments/submit
     */
    public function submit(Request $request): void
    {
        SchemaSync::syncEnrolmentCatalog($this->db);

        $user = Auth::requireVerifiedEmail($request);
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $body = $request->getBody();

        // 1. Consent & idempotency checks first
        if (empty($body['consent'])) {
            Response::error('You must accept the applicant authorization and declaration checkbox before submitting.', 422);
        }

        $idempotencyKey = trim((string)($request->header('x-idempotency-key') ?? $body['idempotency_key'] ?? $body['idempotencyKey'] ?? ''));
        $idempKeyNorm = $idempotencyKey !== '' ? substr($idempotencyKey, 0, 120) : null;
        if ($idempKeyNorm !== null) {
            $existingIdemp = $this->db->fetchOne(
                'SELECT * FROM enrolment_orders WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1',
                ['uid' => $user['id'], 'ikey' => $idempKeyNorm]
            );
            if ($existingIdemp) {
                $bal = \HambakTech\Services\AdminOpsContext::getCurrentWalletBalance($this->db, (string)$user['id']);
                Response::success([
                    'idempotent_replay' => true,
                    'order' => $this->formatOrderRow($existingIdemp, $isAdmin),
                    'balance_after' => $bal,
                ], 'NIN Enrolment order already submitted.');
            }
        }

        // 2. Verified service check
        $serviceKey = trim((string)($body['service_key'] ?? ''));
        if ($serviceKey === '' || !in_array($serviceKey, self::VERIFIED_SERVICE_KEYS, true)) {
            Response::error('Please select a verified NIN Enrolment service (NIN Enrolment Adult or Child). Unverified enrolment services cannot be submitted.', 422);
        }

        $serviceRow = $this->db->fetchOne(
            'SELECT s.*, c.code as category_code
             FROM service_catalogue s
             JOIN service_categories c ON c.id = s.category_id
             WHERE s.service_key = :sk AND c.code = "enrolment"
             LIMIT 1',
            ['sk' => $serviceKey]
        );
        if (!$serviceRow) {
            Response::error('Selected enrolment service does not exist.', 404);
        }
        if (empty($serviceRow['is_active'])) {
            Response::error('This NIN Enrolment service is currently disabled by administration.', 503);
        }
        ServiceVisibilityService::assertAllowedOrForbidden(
            $this->db,
            $user,
            'enrolment',
            (string)($serviceRow['category_code'] ?? 'enrolment'),
            $serviceKey
        );

        // 3. Validate all fields against service schema
        $rawFields = is_array($body['fields'] ?? null) ? $body['fields'] : $body;
        $formSchema = $this->decodeJsonColumn($serviceRow['form_schema'] ?? null, []);
        $requiredFieldKeys = $this->decodeJsonColumn($serviceRow['required_fields'] ?? null, []);
        $requiredDocsSchema = $this->decodeJsonColumn($serviceRow['required_documents'] ?? null, []);

        $submittedFields = [];
        foreach ($formSchema as $fDef) {
            if (!is_array($fDef) || empty($fDef['key'])) {
                continue;
            }
            $fk = (string)$fDef['key'];
            $val = isset($rawFields[$fk]) ? trim((string)$rawFields[$fk]) : '';
            if (!empty($fDef['required']) && $val === '') {
                Response::error(($fDef['label'] ?? $fk) . ' is required.', 422);
            }
            if ($val !== '') {
                if (in_array($fk, ['nin', 'parent_nin', 'bvn'], true)) {
                    $digits = preg_replace('/\D/', '', $val) ?? '';
                    if (strlen($digits) !== 11) {
                        Response::error(($fDef['label'] ?? strtoupper($fk)) . ' must be exactly 11 digits.', 422);
                    }
                    $val = $digits;
                } elseif (in_array($fk, ['phone', 'previous_phone'], true)) {
                    $digits = preg_replace('/\D/', '', $val) ?? '';
                    if (strlen($digits) < 10 || strlen($digits) > 13) {
                        Response::error(($fDef['label'] ?? 'Phone number') . ' must be a valid Nigerian phone number.', 422);
                    }
                    $val = $digits;
                } elseif ($fk === 'email' && !filter_var($val, FILTER_VALIDATE_EMAIL)) {
                    Response::error('Please provide a valid email address.', 422);
                } elseif (($fDef['type'] ?? '') === 'date') {
                    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $val)) {
                        Response::error(($fDef['label'] ?? 'Date of Birth') . ' must be in YYYY-MM-DD format.', 422);
                    }
                    $parts = explode('-', $val);
                    if (!checkdate((int)$parts[1], (int)$parts[2], (int)$parts[0]) || $val > date('Y-m-d')) {
                        Response::error(($fDef['label'] ?? 'Date of Birth') . ' must be a valid calendar date not in the future.', 422);
                    }
                } elseif (($fDef['type'] ?? '') === 'select' && !empty($fDef['options']) && is_array($fDef['options'])) {
                    $allowedOptions = array_map(static fn ($opt) => (string)($opt['value'] ?? ''), $fDef['options']);
                    if (!in_array($val, $allowedOptions, true)) {
                        Response::error('Invalid selection for ' . ($fDef['label'] ?? $fk) . '.', 422);
                    }
                }
                $submittedFields[$fk] = $val;
            }
        }

        foreach ($requiredFieldKeys as $rk) {
            $rkStr = (string)$rk;
            if (!isset($submittedFields[$rkStr]) || trim((string)$submittedFields[$rkStr]) === '') {
                if (isset($rawFields[$rkStr]) && trim((string)$rawFields[$rkStr]) !== '') {
                    $submittedFields[$rkStr] = trim((string)$rawFields[$rkStr]);
                } else {
                    Response::error("Missing required field: {$rkStr}.", 422);
                }
            }
        }

        // 4. Validate uploaded supporting documents ownership & required documents
        $docIds = [];
        $docKeyMap = [];
        if (is_array($body['document_ids'] ?? null)) {
            foreach ($body['document_ids'] as $k => $v) {
                if (is_string($v) && trim($v) !== '') {
                    $cleanId = trim($v);
                    $docIds[] = $cleanId;
                    if (is_string($k) && $k !== '') {
                        $docKeyMap[$cleanId] = preg_replace('/[^a-zA-Z0-9_-]/', '', $k) ?: 'document';
                    }
                } elseif (is_array($v) && !empty($v['id'])) {
                    $cleanId = trim((string)$v['id']);
                    $docIds[] = $cleanId;
                    $docKeyMap[$cleanId] = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)($v['doc_key'] ?? 'document')) ?: 'document';
                }
            }
        }
        if (is_array($body['supporting_documents'] ?? null)) {
            foreach ($body['supporting_documents'] as $sd) {
                if (is_array($sd) && !empty($sd['id'])) {
                    $cleanId = trim((string)$sd['id']);
                    $docIds[] = $cleanId;
                    $docKeyMap[$cleanId] = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)($sd['doc_key'] ?? 'document')) ?: 'document';
                }
            }
        }
        $docIds = array_values(array_unique(array_filter($docIds)));

        $attachedFiles = [];
        $storedDocsMeta = [];
        if (!empty($docIds)) {
            try {
                $docRows = ResultDocumentService::validateDocumentsForLinking(
                    $this->db,
                    (string)$user['id'],
                    $docIds,
                    'enrolment',
                    null,
                    true
                );
            } catch (\RuntimeException $e) {
                Response::error($e->getMessage(), 409);
            } catch (\InvalidArgumentException $e) {
                Response::error($e->getMessage(), 422);
            }
            foreach ($docRows as $dr) {
                $filePath = (string)($dr['_resolved_path'] ?? '');
                $dKey = $docKeyMap[$dr['id']] ?? str_replace('enrolment_', '', (string)$dr['document_type']);
                $attachedFiles[] = [
                    'id' => $dr['id'],
                    'doc_key' => $dKey,
                    'original_name' => $dr['original_name'],
                    'mime_type' => $dr['mime_type'],
                    'file_path' => $filePath,
                    'file_url' => '/api/enrolments/document/' . $dr['id'],
                ];
                $storedDocsMeta[] = [
                    'id' => $dr['id'],
                    'doc_key' => $dKey,
                    'original_name' => $dr['original_name'],
                    'mime_type' => $dr['mime_type'],
                    'file_size' => (int)($dr['file_size'] ?? 0),
                    'file_url' => '/api/enrolments/document/' . $dr['id'],
                ];
            }
        }

        $uploadedDocKeys = array_column($storedDocsMeta, 'doc_key');
        foreach ($requiredDocsSchema as $reqDoc) {
            if (!empty($reqDoc['required'])) {
                $rKey = (string)($reqDoc['key'] ?? '');
                if ($rKey !== '' && !in_array($rKey, $uploadedDocKeys, true)) {
                    Response::error('Please upload required supporting document: ' . ($reqDoc['label'] ?? $rKey), 422);
                }
            }
        }

        // 5. Account status, security policy & Transaction PIN verification BEFORE debit
        $userRow = $this->db->fetchOne(
            'SELECT id, email, full_name, status, kyc_level, tier, transaction_pin_hash FROM users WHERE id = :id LIMIT 1',
            ['id' => $user['id']]
        );
        if (!$userRow || ($userRow['status'] ?? 'active') !== 'active') {
            Response::forbidden('Your account is currently not permitted to submit enrolment orders.');
        }

        try {
            $secRule = $this->db->fetchOne(
                'SELECT * FROM service_security_rules WHERE service_key IN (:sk1, "enrolment", "nin_enrolment") AND is_active = 1 ORDER BY CASE WHEN service_key = :sk2 THEN 0 ELSE 1 END LIMIT 1',
                ['sk1' => $serviceKey, 'sk2' => $serviceKey]
            );
            if ($secRule) {
                $minKyc = (int)($secRule['min_kyc_level'] ?? $secRule['min_tier'] ?? 1);
                $userKyc = (int)($userRow['kyc_level'] ?? $userRow['tier'] ?? 1);
                if ($userKyc < $minKyc) {
                    Response::error("KYC Tier {$minKyc} is required before submitting this NIN Enrolment order.", 403);
                }
            }
        } catch (Throwable) {
        }

        $pinService = new PinSecurityService($this->db);
        $pinService->requireValidPin($userRow, $body, 'identity_enrolment', $serviceKey);

        // 6. Pricing & Unified Routing Check BEFORE touching wallet
        $customerPrice = (float)$serviceRow['selling_price'];
        $expectedWholesale = (float)$serviceRow['wholesale_cost'];
        $opsProviderOverride = \HambakTech\Services\AdminOpsContext::isActive()
            ? \HambakTech\Services\AdminOpsContext::getRequestedProviderId()
            : null;
        if (\HambakTech\Services\AdminOpsContext::isActive()) {
            $customerPrice = \HambakTech\Services\AdminOpsContext::requireUnitCost($serviceKey, $opsProviderOverride);
            $costSpec = \HambakTech\Services\AdminOpsContext::getCostSpec() ?? [];
            $expectedWholesale = round((float)($costSpec['base_provider_cost'] ?? $costSpec['unit_cost'] ?? $customerPrice), 2);
        }
        if ($customerPrice <= 0) {
            Response::error('Service pricing is not yet configured. Please contact support.', 422);
        }

        $routerService = new FulfilmentRouterService($this->db);
        $route = $routerService->resolveRoute($serviceKey, $opsProviderOverride);
        if (!$route) {
            Response::error('Enrolment routing configuration could not be loaded.', 503);
        }

        $isManualRoute = (($route['fulfilment_mode'] ?? '') === 'internal_manual');
        if ($isManualRoute) {
            $check = $routerService->canRouteManual($route);
            if (empty($check['allowed'])) {
                Security::logPrivateError('EnrolmentRouting', (string)($check['reason'] ?? 'Manual routing rejected'), ['service_key' => $serviceKey]);
                Response::error((string)($check['customer_message'] ?? 'This service is temporarily unavailable.'), (int)($check['code'] ?? 503));
            }
        } else {
            $check = $routerService->canDispatchExternal($route);
            if (empty($check['allowed'])) {
                Security::logPrivateError('EnrolmentRouting', (string)($check['reason'] ?? 'External dispatch rejected'), ['service_key' => $serviceKey]);
                Response::error((string)($check['customer_message'] ?? Security::ERR_PROVIDER_UNAVAILABLE), (int)($check['code'] ?? 503));
            }
        }

        $orderMeta = $routerService->buildOrderRoutingMetadata($route);

        $applicantName = trim(implode(' ', array_filter([
            $submittedFields['first_name'] ?? '',
            $submittedFields['middle_name'] ?? '',
            $submittedFields['last_name'] ?? '',
        ]))) ?: 'Applicant';
        $maskedPhone = $this->maskDigits((string)($submittedFields['phone'] ?? ''));

        $enrolmentTypeEnum = $serviceKey === 'bvn_enroll_child' ? 'NIN_CHILD' : 'NIN_ADULT';
        $displayServiceName = $serviceKey === 'bvn_enroll_child' ? 'NIN Enrolment (Child)' : 'NIN Enrolment (Adult)';
        if (!empty($serviceRow['name']) && stripos((string)$serviceRow['name'], 'bvn') === false) {
            $displayServiceName = (string)$serviceRow['name'];
        }

        $orderId = Security::generateUuid();
        $orderNumber = 'ENR-NIN-' . date('ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
        $paymentRef = $idempKeyNorm !== null
            ? 'ENRPAY_' . strtoupper(substr(hash('sha256', (string)$user['id'] . '|enr|' . $idempKeyNorm), 0, 12))
            : 'ENRPAY_' . date('YmdHis') . '_' . strtoupper(bin2hex(random_bytes(4)));
        $txIdempKey = $idempKeyNorm !== null
            ? 'enr:' . hash('sha256', (string)$user['id'] . '|' . $idempKeyNorm)
            : null;
        $etaText = (string)(!empty($serviceRow['estimated_turnaround']) ? $serviceRow['estimated_turnaround'] : '3 – 7 Business Days (Manual Processing)');
        $endpoint = (string)$orderMeta['endpoint'];
        $providerId = (string)$orderMeta['provider_id'];
        $persistedCost = $isManualRoute ? (float)$orderMeta['internal_fulfilment_cost'] : $expectedWholesale;
        $initialProfit = max(0.0, round($customerPrice - $persistedCost, 2));

        $pricingSafeguard = new \HambakTech\Services\PricingSafeguardService($this->db);
        $sgEval = $pricingSafeguard->enforceOrRespond([
            'service_domain' => 'service_catalogue',
            'service_key' => (string)$serviceKey,
            'service_name' => (string)($displayServiceName ?? $serviceKey),
            'provider_id' => $providerId,
            'fulfilment_mode' => $isManualRoute ? 'internal_manual' : (string)($orderMeta['fulfilment_mode'] ?? 'provider_async'),
            'is_active' => true,
            'customer_price' => (float)$customerPrice,
            'provider_cost' => (float)$expectedWholesale,
            'internal_fulfilment_cost' => (float)($orderMeta['internal_fulfilment_cost'] ?? $serviceRow['internal_fulfilment_cost'] ?? 0),
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        // 7. Atomic Wallet Debit + Persist enrolment_orders inside DB transaction
        try {
            $debitResult = $this->db->withTransaction(function (Database $db) use (
                $user,
                $customerPrice,
                $paymentRef,
                $txIdempKey,
                $displayServiceName,
                $applicantName,
                $maskedPhone,
                $orderNumber,
                $orderId,
                $enrolmentTypeEnum,
                $serviceKey,
                $submittedFields,
                $storedDocsMeta,
                $docIds,
                $isManualRoute,
                $expectedWholesale,
                $initialProfit,
                $providerId,
                $endpoint,
                $idempKeyNorm,
                $etaText,
                $orderMeta
            ) {
                if ($idempKeyNorm !== null) {
                    $lockedExisting = $db->fetchOne(
                        'SELECT * FROM enrolment_orders WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1 FOR UPDATE',
                        ['uid' => $user['id'], 'ikey' => $idempKeyNorm]
                    );
                    if ($lockedExisting) {
                        return ['existing_record' => $lockedExisting];
                    }
                }

                $debitRes = $this->walletService->debit(
                    (string)$user['id'],
                    $customerPrice,
                    'nin_enrolment',
                    $paymentRef,
                    "{$displayServiceName} — {$applicantName} [{$orderNumber}]",
                    'internal',
                    [
                        'enrolment_order_id' => $orderId,
                        'order_number' => $orderNumber,
                        'service_key' => $serviceKey,
                        'enrolment_type' => $enrolmentTypeEnum,
                        'identity_domain' => 'NIN',
                        'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                    ],
                    $txIdempKey
                );

                try {
                    $db->execute(
                        'INSERT INTO enrolment_orders
                         (id, order_number, user_id, enrolment_type, identity_domain, service_key, service_name, applicant_name, applicant_phone_masked,
                          submitted_fields, supporting_documents, customer_price, provider_cost, internal_fulfilment_cost, profit, provider_id, endpoint,
                          fulfilment_mode, routing_snapshot, sla_due_at,
                          payment_reference, idempotency_key, estimated_completion_text, status, created_at)
                         VALUES
                         (:id, :ono, :uid, :etype, "NIN", :sk, :snm, :aname, :aphone,
                          :sfields, :sdocs, :cprice, :pcost, :icost, :profit, :pid, :ep,
                          :fmode, :rsnap, :sladue,
                          :pref, :ikey, :eta, "pending", NOW())',
                        [
                            'id' => $orderId,
                            'ono' => $orderNumber,
                            'uid' => $user['id'],
                            'etype' => $enrolmentTypeEnum,
                            'sk' => $serviceKey,
                            'snm' => $displayServiceName,
                            'aname' => $applicantName,
                            'aphone' => $maskedPhone,
                            'sfields' => json_encode($submittedFields),
                            'sdocs' => json_encode($storedDocsMeta),
                            'cprice' => $customerPrice,
                            'pcost' => $isManualRoute ? 0.00 : $expectedWholesale,
                            'icost' => $orderMeta['internal_fulfilment_cost'],
                            'profit' => $initialProfit,
                            'pid' => $providerId,
                            'ep' => $endpoint,
                            'fmode' => $orderMeta['fulfilment_mode'],
                            'rsnap' => $orderMeta['routing_snapshot_json'],
                            'sladue' => $orderMeta['sla_due_at'],
                            'pref' => $paymentRef,
                            'ikey' => $idempKeyNorm,
                            'eta' => $etaText,
                        ]
                    );
                } catch (Throwable $insEx) {
                    $isDup = ($insEx instanceof \PDOException && ((string)$insEx->getCode() === '23000' || (int)($insEx->errorInfo[1] ?? 0) === 1062))
                        || str_contains(strtolower($insEx->getMessage()), 'duplicate entry');
                    if ($isDup) {
                        throw $insEx;
                    }
                    $db->execute(
                        'INSERT INTO enrolment_orders
                         (id, order_number, user_id, enrolment_type, identity_domain, service_key, service_name, applicant_name, applicant_phone_masked,
                          submitted_fields, supporting_documents, customer_price, provider_cost, profit, provider_id, endpoint, payment_reference, idempotency_key,
                          estimated_completion_text, status, created_at)
                         VALUES
                         (:id, :ono, :uid, :etype, "NIN", :sk, :snm, :aname, :aphone,
                          :sfields, :sdocs, :cprice, :pcost, :profit, :pid, :ep, :pref, :ikey,
                          :eta, "pending", NOW())',
                        [
                            'id' => $orderId,
                            'ono' => $orderNumber,
                            'uid' => $user['id'],
                            'etype' => $enrolmentTypeEnum,
                            'sk' => $serviceKey,
                            'snm' => $displayServiceName,
                            'aname' => $applicantName,
                            'aphone' => $maskedPhone,
                            'sfields' => json_encode($submittedFields),
                            'sdocs' => json_encode($storedDocsMeta),
                            'cprice' => $customerPrice,
                            'pcost' => $isManualRoute ? 0.00 : $expectedWholesale,
                            'profit' => $initialProfit,
                            'pid' => $providerId,
                            'ep' => $endpoint,
                            'pref' => $paymentRef,
                            'ikey' => $idempKeyNorm,
                            'eta' => $etaText,
                        ]
                    );
                }

                if (!empty($docIds)) {
                    ResultDocumentService::linkUploadedDocuments($db, (string)$user['id'], $docIds, 'enrolment', $orderId, true);
                }

                return $debitRes;
            });
        } catch (\RuntimeException $e) {
            if ((int)$e->getCode() === 409) {
                Response::error($e->getMessage(), 409);
            }
            if (str_contains($e->getMessage(), 'already linked')) {
                Response::error($e->getMessage(), 409);
            }
            $errMsg = Security::sanitizeWalletDebitError($e);
            $status = Security::isCustomerWalletInsufficient($e) ? 400 : 500;
            Response::error($errMsg, $status);
        } catch (Throwable $e) {
            $isDupRace = $idempKeyNorm !== null && (
                ($e instanceof \PDOException && ((string)$e->getCode() === '23000' || (int)($e->errorInfo[1] ?? 0) === 1062))
                || str_contains(strtolower($e->getMessage()), 'duplicate entry')
            );
            if ($isDupRace) {
                $existingIdemp = $this->db->fetchOne(
                    'SELECT * FROM enrolment_orders WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1',
                    ['uid' => $user['id'], 'ikey' => $idempKeyNorm]
                );
                if ($existingIdemp) {
                    $bal = \HambakTech\Services\AdminOpsContext::getCurrentWalletBalance($this->db, (string)$user['id']);
                    Response::success([
                        'idempotent_replay' => true,
                        'order' => $this->formatOrderRow($existingIdemp, $isAdmin),
                        'balance_after' => $bal,
                    ], 'NIN Enrolment order already submitted.');
                    return;
                }
            }
            $errMsg = Security::sanitizeWalletDebitError($e);
            $status = Security::isCustomerWalletInsufficient($e) ? 400 : 500;
            Response::error($errMsg, $status);
        }

        if (!empty($debitResult['existing_record'])) {
            $bal = \HambakTech\Services\AdminOpsContext::getCurrentWalletBalance($this->db, (string)$user['id']);
            Response::success([
                'idempotent_replay' => true,
                'order' => $this->formatOrderRow($debitResult['existing_record'], $isAdmin),
                'balance_after' => $bal,
            ], 'NIN Enrolment order already submitted.');
            return;
        }

        // 7B. Internal Manual Path: Queue directly for HAMBAK MANUAL desk without calling external APIs
        if ($isManualRoute) {
            $this->appendStatusHistory($orderId, null, 'pending', 'customer', (string)$user['id'], 'Order submitted for manual processing', true);

            FootprintService::record([
                'user_id' => $user['id'],
                'user_email' => $user['email'] ?? null,
                'user_name' => $user['full_name'] ?? null,
                'category' => 'service',
                'action' => 'NIN_ENROLMENT_MANUAL_SUBMITTED',
                'service_type' => $serviceKey,
                'reference' => $orderNumber,
                'provider' => 'hambak_manual',
                'status' => 'pending',
                'amount' => $customerPrice,
                'metadata' => [
                    'enrolment_type' => $enrolmentTypeEnum,
                    'payment_reference' => $paymentRef,
                    'fulfilment_mode' => 'internal_manual',
                    'sla_due_at' => $orderMeta['sla_due_at'],
                ],
            ]);

            try {
                \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('enrolment_orders', (string)$orderId);
            } catch (Throwable) {
            }

            $this->notifyCustomer(
                (string)$user['id'],
                "{$displayServiceName} Order Queued",
                "Your {$displayServiceName} order ({$orderNumber}) for {$applicantName} has been received by our internal fulfilment desk. Estimated turnaround: {$etaText}.",
                'info',
                $orderNumber,
                ['order_number' => $orderNumber, 'status' => 'pending', 'service_name' => $displayServiceName, 'record_id' => $orderId, 'event' => 'application_received']
            );

            $savedRow = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id LIMIT 1', ['id' => $orderId]);
            Response::success([
                'order' => $savedRow ? $this->formatOrderRow($savedRow, $isAdmin) : null,
                'pending' => true,
                'status' => 'pending',
                'fulfilment_mode' => 'internal_manual',
                'sla_due_at' => $orderMeta['sla_due_at'],
                'balance_after' => $debitResult['balance_after'] ?? null,
                'newBalance' => $debitResult['balance_after'] ?? null,
                'payment_reference' => $paymentRef,
            ], "{$displayServiceName} order queued with our fulfilment desk. Track live status updates in your Enrolment Order History.");
            return;
        }

        // 8. Dispatch to 2SureVerify via X-Api-Key and explicit NIN Enrolment field/file mapping
        if (!$routerService->acquireDispatchLock('enrolment_orders', $orderId)) {
            $savedRow = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id LIMIT 1', ['id' => $orderId]);
            Response::success([
                'order' => $savedRow ? $this->formatOrderRow($savedRow, $isAdmin) : null,
                'pending' => true,
                'dispatch_locked' => true,
                'status' => $savedRow['status'] ?? 'pending',
                'balance_after' => $debitResult['balance_after'] ?? null,
                'newBalance' => $debitResult['balance_after'] ?? null,
                'payment_reference' => $paymentRef,
            ], 'NIN Enrolment order recorded and awaiting upstream dispatch.');
            return;
        }
        $adapter = $this->resolveAdapter($providerId);
        $providerRes = $adapter->submitEnrolment(
            $endpoint,
            $submittedFields,
            $attachedFiles,
            $paymentRef,
            $serviceKey,
            $formSchema,
            $requiredDocsSchema
        );

        $failoverTrace = [];
        $isPreAcceptanceFail = empty($providerRes['success'])
            && empty($providerRes['pending'])
            && empty($providerRes['accepted']);
        if ($isPreAcceptanceFail && in_array(strtolower($providerId), ['thegreendome', '2sureverify'], true)) {
            $altPid = strtolower($providerId) === 'thegreendome' ? '2sureverify' : 'thegreendome';
            if ($altPid !== 'thegreendome' || FulfilmentRouterService::isSupportedByTheGreenDome($serviceKey, 'nin_enrolment')) {
                try {
                    $altProvRow = $this->db->fetchOne('SELECT * FROM providers WHERE id = :id LIMIT 1', ['id' => $altPid]);
                    if ($altProvRow && !empty($altProvRow['is_active']) && $routerService->hasProviderCredentials($altPid, $altProvRow)) {
                        $altMap = $this->db->fetchOne(
                            'SELECT provider_endpoint, wholesale_cost FROM provider_service_mappings WHERE LOWER(provider_id) = :pid AND service_key = :sk AND is_active = 1 LIMIT 1',
                            ['pid' => $altPid, 'sk' => $serviceKey]
                        );
                        if ($altMap) {
                            $altWholesale = is_numeric($altMap['wholesale_cost'] ?? null) && (float)$altMap['wholesale_cost'] > 0
                                ? (float)$altMap['wholesale_cost']
                                : $expectedWholesale;
                            $altSg = $pricingSafeguard->evaluate([
                                'service_domain' => 'service_catalogue',
                                'service_key' => (string)$serviceKey,
                                'service_name' => (string)($displayServiceName ?? $serviceKey),
                                'provider_id' => $altPid,
                                'fulfilment_mode' => (string)($orderMeta['fulfilment_mode'] ?? 'provider_async'),
                                'is_active' => true,
                                'customer_price' => (float)$customerPrice,
                                'provider_cost' => $altWholesale,
                                'internal_fulfilment_cost' => 0.0,
                                'user_id' => (string)$user['id'],
                                'include_referral_commission' => true,
                            ]);
                            if (!empty($altSg['allowed'])) {
                                $failoverTrace[] = [
                                    'from_provider' => $providerId,
                                    'to_provider' => $altPid,
                                    'reason' => (string)($providerRes['message'] ?? 'Pre-acceptance failure'),
                                ];
                                $altAdapter = $this->resolveAdapter($altPid);
                                $altEndpoint = trim((string)($altMap['provider_endpoint'] ?? $endpoint)) ?: $endpoint;
                                $altRes = $altAdapter->submitEnrolment(
                                    $altEndpoint,
                                    $submittedFields,
                                    $attachedFiles,
                                    $paymentRef . '_FB1',
                                    $serviceKey,
                                    $formSchema,
                                    $requiredDocsSchema
                                );
                                if (!empty($altRes['success']) || !empty($altRes['pending']) || !empty($altRes['accepted'])) {
                                    $adapter = $altAdapter;
                                    $providerId = $altPid;
                                    $endpoint = $altEndpoint;
                                    $expectedWholesale = $altWholesale;
                                    $providerRes = $altRes;
                                }
                            }
                        }
                    }
                } catch (Throwable $fbEx) {
                    Security::logPrivateError('EnrolmentFailover', $fbEx, ['order_id' => $orderId, 'from' => $providerId]);
                }
            }
        }

        $routerService->releaseDispatchLock(
            'enrolment_orders',
            $orderId,
            empty($providerRes['success']) && empty($providerRes['pending']) ? (string)($providerRes['message'] ?? '') : null
        );

        $provRef = (string)($providerRes['reference'] ?? $paymentRef);
        $provTxId = !empty($providerRes['provider_transaction_id']) ? (string)$providerRes['provider_transaction_id'] : null;
        $costInfo = ProviderCostExtractor::extract($providerId, $providerRes, $expectedWholesale, $customerPrice, $orderMeta);
        $actualCost = (float)$costInfo['external_provider_cost'];
        $actualProfit = (float)$costInfo['hambak_margin'];
        $provMsg = (string)($providerRes['message'] ?? '');
        $rawForSanitize = $providerRes['raw'] ?? $providerRes;
        if (!empty($failoverTrace) && is_array($rawForSanitize)) {
            $rawForSanitize['_failover_trace'] = $failoverTrace;
        }
        $sanitizedInitResp = ProviderResponseSanitizer::appendEventHistory(
            null,
            'initial_submit',
            $rawForSanitize,
            (string)($providerRes['provider_status'] ?? $providerRes['status'] ?? 'pending')
        );

        // 9. Manual NIN Enrolment MUST remain pending until provider/admin confirms completion
        if (!empty($providerRes['pending']) || !empty($providerRes['success'])) {
            $provStatus = (string)($providerRes['provider_status'] ?? 'pending');

            $this->db->execute(
                'UPDATE enrolment_orders
                 SET provider_id = :pid,
                     endpoint = :ep,
                     provider_reference = :pr,
                     provider_transaction_id = COALESCE(:ptx, provider_transaction_id),
                     provider_status = :pst,
                     provider_remarks = :prem,
                     provider_response = :pres,
                     provider_cost = :pcost,
                     profit = :profit,
                     status = "pending",
                     updated_at = NOW()
                 WHERE id = :id',
                [
                    'pid' => $providerId,
                    'ep' => $endpoint,
                    'pr' => $provRef,
                    'ptx' => $provTxId,
                    'pst' => $provStatus,
                    'prem' => $provMsg,
                    'pres' => $sanitizedInitResp,
                    'pcost' => $actualCost,
                    'profit' => $actualProfit,
                    'id' => $orderId,
                ]
            );
            $this->appendStatusHistory($orderId, null, 'pending', 'customer', (string)$user['id'], 'Order submitted for Manual Processing', true);

            FootprintService::record([
                'user_id' => $user['id'],
                'user_email' => $user['email'] ?? null,
                'user_name' => $user['full_name'] ?? null,
                'category' => 'service',
                'action' => 'NIN_ENROLMENT_SUBMITTED',
                'service_type' => $serviceKey,
                'reference' => $orderNumber,
                'provider' => $providerId,
                'status' => 'pending',
                'amount' => $customerPrice,
                'metadata' => [
                    'enrolment_type' => $enrolmentTypeEnum,
                    'payment_reference' => $paymentRef,
                    'provider_reference' => $provRef,
                    'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                ],
            ]);

            try {
                \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('enrolment_orders', (string)$orderId);
            } catch (Throwable) {
            }

            $this->notifyCustomer(
                (string)$user['id'],
                "{$displayServiceName} Order Submitted",
                "Your {$displayServiceName} order ({$orderNumber}) for {$applicantName} has been submitted for Manual Processing. Estimated turnaround: {$etaText}.",
                'info',
                $orderNumber,
                ['order_number' => $orderNumber, 'status' => 'pending', 'service_name' => $displayServiceName, 'record_id' => $orderId, 'event' => 'application_received']
            );

            $savedRow = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id LIMIT 1', ['id' => $orderId]);
            $payload = [
                'order' => $savedRow ? $this->formatOrderRow($savedRow, $isAdmin) : null,
                'pending' => true,
                'status' => 'pending',
                'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                'sla_due_at' => $orderMeta['sla_due_at'],
                'balance_after' => $debitResult['balance_after'] ?? null,
                'newBalance' => $debitResult['balance_after'] ?? null,
                'payment_reference' => $paymentRef,
            ];
            if ($isAdmin) {
                $payload['provider_reference'] = $provRef;
            }

            Response::success($payload, "{$displayServiceName} order submitted for manual processing. Track live status updates in your Enrolment Order History.");
        }

        // 10. Confirmed immediate provider rejection/failure -> issue AT MOST ONE atomic refund
        $refundRes = $this->issueSingleAtomicRefund(
            $orderId,
            $provMsg ?: 'NIN Enrolment submission rejected by provider.',
            null,
            'refunded'
        );
        $refundConfirmed = !empty($refundRes['refunded']);

        Security::logPrivateError('EnrolmentSubmitFailed', $provMsg ?: 'Provider rejected enrolment order', [
            'user_id' => $user['id'],
            'service_key' => $serviceKey,
            'order_number' => $orderNumber,
            'provider' => $providerId,
            'refund_confirmed' => $refundConfirmed,
        ]);

        FootprintService::record([
            'user_id' => $user['id'],
            'user_email' => $user['email'] ?? null,
            'user_name' => $user['full_name'] ?? null,
            'category' => 'service',
            'action' => $refundConfirmed ? 'NIN_ENROLMENT_FAILED_REFUNDED' : 'NIN_ENROLMENT_FAILED',
            'service_type' => $serviceKey,
            'reference' => $orderNumber,
            'provider' => $providerId,
            'status' => $refundConfirmed ? 'refunded' : 'failed',
            'amount' => $customerPrice,
            'error_message' => $provMsg,
            'metadata' => [
                'refund_reference' => $refundRes['refund_reference'] ?? null,
                'refund_confirmed' => $refundConfirmed,
            ],
        ]);

        try {
            \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('enrolment_orders', (string)$orderId);
        } catch (Throwable) {
        }

        $this->notifyCustomer(
            (string)$user['id'],
            $refundConfirmed ? "{$displayServiceName} Failed & Refunded" : "{$displayServiceName} Failed",
            $refundConfirmed
                ? "Your {$displayServiceName} order ({$orderNumber}) could not be accepted. Your wallet has been refunded."
                : "Your {$displayServiceName} order ({$orderNumber}) could not be accepted. Your refund is being processed.",
            'warning',
            $orderNumber,
            ['order_number' => $orderNumber, 'status' => $refundConfirmed ? 'refunded' : 'failed', 'service_name' => $displayServiceName, 'record_id' => $orderId]
        );

        $errMsg = $refundConfirmed ? Security::ERR_TXN_REFUNDED : Security::ERR_TXN_REFUND_PENDING;
        Response::error(
            $errMsg,
            502,
            [
                'refunded' => $refundConfirmed,
                'refund_pending' => !$refundConfirmed,
                'refund_reference' => $refundRes['refund_reference'] ?? null,
                'balance_after' => $refundRes['balance_after'] ?? null,
                'newBalance' => $refundRes['balance_after'] ?? null,
                'order_number' => $orderNumber,
            ]
        );
    }

    /**
     * GET /api/enrolments/history
     */
    public function history(Request $request): void
    {
        SchemaSync::syncEnrolmentCatalog($this->db);

        $user = Auth::requireAuth($request);
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $status = strtolower(trim((string)$request->query('status', 'all')));
        $search = trim((string)$request->query('search', ''));
        $limit = min(100, max(1, (int)$request->query('limit', 40)));

        $where = 'WHERE user_id = :uid ';
        $params = ['uid' => $user['id']];

        if ($status !== '' && $status !== 'all') {
            $where .= 'AND status = :st ';
            $params['st'] = $status;
        }
        if ($search !== '') {
            $where .= 'AND (order_number LIKE :q1 OR service_name LIKE :q2 OR applicant_name LIKE :q3 OR payment_reference LIKE :q4) ';
            $like = '%' . $search . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
            $params['q4'] = $like;
        }

        // Two-step deferred ID fetch to minimize MySQL sort buffer memory usage
        $idRows = $this->db->fetchAll(
            "SELECT id FROM enrolment_orders {$where} ORDER BY created_at DESC LIMIT " . (int)$limit,
            $params
        );

        $rows = [];
        if (!empty($idRows)) {
            $ids = array_column($idRows, 'id');
            $phs = [];
            $idParams = [];
            foreach ($ids as $idx => $id) {
                $ph = ':eid_' . $idx;
                $phs[] = $ph;
                $idParams['eid_' . $idx] = $id;
            }
            $rows = $this->db->fetchAll(
                'SELECT * FROM enrolment_orders WHERE id IN (' . implode(', ', $phs) . ') ORDER BY created_at DESC',
                $idParams
            );
        }

        $formatted = [];
        foreach ($rows as $r) {
            $formatted[] = $this->formatOrderRow($r, $isAdmin);
        }

        Response::success([
            'count' => count($formatted),
            'orders' => $formatted,
        ]);
    }

    /**
     * GET /api/enrolments/:id/status
     */
    public function orderStatus(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT * FROM enrolment_orders WHERE id = :id1 OR order_number = :id2 LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Enrolment order not found.');
        }
        $isOwner = ((string)($row['user_id'] ?? '') === (string)($user['id'] ?? ''));
        $canStaffAccess = $isAdmin && Auth::canAccessManualRecord($user, $row);
        if (!$isOwner && !$canStaffAccess) {
            Response::forbidden('Unauthorized access to enrolment order.');
        }

        Response::success([
            'order' => $this->formatOrderRow($row, $canStaffAccess),
        ]);
    }

    private function syncProviderStatusForRow(array $row, ?string $actorId = null): array
    {
        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            return ['updated' => false, 'message' => 'This order is handled via manual processing and cannot be polled against external providers.', 'row' => $row];
        }

        $lookupRef = trim((string)($row['provider_reference'] ?: $row['payment_reference']));
        if ($lookupRef === '') {
            return ['updated' => false, 'message' => 'No provider reference attached to this order.', 'row' => $row];
        }

        $provId = strtolower(trim((string)($row['provider_id'] ?? '2sureverify')));
        $adapter = $this->resolveAdapter($provId);
        if (!$adapter->hasCredentials()) {
            Security::logPrivateError('EnrolmentPollStatus', 'Live provider credentials not configured on host', [
                'order_id' => $row['id'] ?? null,
                'provider_id' => $provId,
            ]);
            return ['updated' => false, 'message' => Security::ERR_PROVIDER_AUTH, 'row' => $row];
        }

        $lookupTxId = trim((string)($row['provider_transaction_id'] ?? ''));
        $res = $adapter->checkStatus($lookupRef, (string)($row['service_key'] ?? ''), $lookupTxId !== '' ? $lookupTxId : null);
        $rawStatus = strtolower(trim((string)($res['data']['status'] ?? $res['order_status'] ?? $res['status'] ?? '')));
        $remarks = trim((string)($res['message'] ?? $res['remarks'] ?? $res['data']['remarks'] ?? $res['data']['message'] ?? ''));
        $resolvedTxId = trim((string)($res['provider_transaction_id'] ?? $res['transaction_id'] ?? $res['data']['transaction_id'] ?? $lookupTxId));
        $provRefundedVal = array_key_exists('provider_refunded', $res) && $res['provider_refunded'] !== null
            ? ($res['provider_refunded'] ? 1 : 0)
            : null;
        $provRefundedAmt = (float)($res['provider_refunded_amount'] ?? 0);

        $isLookupError = !empty($res['upstream_unavailable']) || (empty($res['success']) && (
            $rawStatus === ''
            || $rawStatus === 'error'
            || $rawStatus === 'unconfigured'
            || ((int)($res['code'] ?? 0) >= 400)
            || stripos($remarks, 'not found') !== false
            || stripos($remarks, 'no record') !== false
            || stripos($remarks, 'invalid reference') !== false
        ));

        if ($isLookupError || ($rawStatus === '' && empty($res['success']))) {
            Security::logPrivateError('EnrolmentPollStatus', $remarks ?: 'Invalid/empty status response', [
                'order_id' => $row['id'] ?? null,
                'provider_id' => $provId,
                'raw_status' => $rawStatus,
            ]);
            return [
                'updated' => false,
                'message' => Security::ERR_PROVIDER_UNAVAILABLE,
                'row' => $row,
            ];
        }

        $prevStatus = (string)$row['status'];
        $isTerminal = StatusNormalizationService::isTerminalStatus($prevStatus);
        $newStatus = $prevStatus;

        if (!$isTerminal && $rawStatus !== '') {
            $normProv = StatusNormalizationService::normalizeFromProvider($rawStatus);
            if ($normProv === StatusNormalizationService::STATUS_COMPLETED) {
                $newStatus = 'completed';
            } elseif ($normProv === StatusNormalizationService::STATUS_PROCESSING) {
                $newStatus = 'processing';
            } elseif ($normProv === StatusNormalizationService::STATUS_QUERY_REQUIRED) {
                $newStatus = 'query_required';
            } elseif ($normProv === StatusNormalizationService::STATUS_PENDING) {
                $newStatus = 'pending';
            } elseif (in_array($normProv, [
                StatusNormalizationService::STATUS_REFUNDED,
                StatusNormalizationService::STATUS_FAILED,
                StatusNormalizationService::STATUS_REJECTED,
                StatusNormalizationService::STATUS_CANCELLED,
            ], true) && !empty($res['success'])) {
                $newStatus = $normProv === StatusNormalizationService::STATUS_FAILED ? 'failed' : 'rejected';
            }
        }

        $pollCostInfo = ProviderCostExtractor::extract(
            (string)($row['provider_id'] ?? '2sureverify'),
            $res,
            (float)($row['provider_cost'] ?? 0),
            (float)($row['customer_price'] ?? 0)
        );
        $updatedProvCost = !empty($pollCostInfo['actual_cost_available'])
            ? (float)$pollCostInfo['external_provider_cost']
            : (float)($row['provider_cost'] ?? 0);
        $updatedProfit = round((float)($row['customer_price'] ?? 0) - $updatedProvCost, 2);
        $sanitizedPollResp = ProviderResponseSanitizer::appendEventHistory(
            is_string($row['provider_response'] ?? null) ? $row['provider_response'] : null,
            'status_poll',
            $res['raw'] ?? $res,
            $rawStatus ?: ($row['provider_status'] ?? null)
        );

        $refundInfo = null;
        $rowIsRefundable = !array_key_exists('is_refundable', $row) || (int)$row['is_refundable'] === 1;
        if (!$isTerminal && in_array($newStatus, ['failed', 'rejected'], true) && empty($row['refund_reference']) && $rowIsRefundable) {
            $refundInfo = $this->issueSingleAtomicRefund(
                (string)$row['id'],
                $remarks ?: 'Provider marked order as ' . $newStatus,
                $actorId,
                'refunded'
            );
            $newStatus = !empty($refundInfo['refunded']) ? 'refunded' : 'failed';
            $postRem = Security::sanitizeCustomerError(
                $remarks !== '' ? $remarks : (string)($refundInfo['reason'] ?? ('Provider marked order as ' . $newStatus)),
                'Provider confirmed this order could not be completed.'
            );
            $this->db->execute(
                'UPDATE enrolment_orders
                 SET status = CASE WHEN status IN ("completed", "refunded", "cancelled") THEN status ELSE :st END,
                     provider_transaction_id = COALESCE(NULLIF(:ptx, ""), provider_transaction_id),
                     provider_status = COALESCE(NULLIF(:pst, ""), provider_status),
                     provider_remarks = COALESCE(NULLIF(:prem, ""), provider_remarks),
                     provider_response = :pres,
                     provider_refunded = COALESCE(:pref, provider_refunded),
                     provider_refunded_amount = CASE WHEN :prefa > 0 THEN :prefa2 ELSE provider_refunded_amount END,
                     updated_at = NOW()
                 WHERE id = :id',
                ['st' => $newStatus, 'ptx' => $resolvedTxId, 'pst' => $rawStatus ?: ($row['provider_status'] ?? ''), 'prem' => $postRem, 'pres' => $sanitizedPollResp, 'pref' => $provRefundedVal, 'prefa' => $provRefundedAmt, 'prefa2' => $provRefundedAmt, 'id' => $row['id']]
            );
        } elseif (!$isTerminal) {
            $this->db->execute(
                'UPDATE enrolment_orders
                 SET status = :st,
                     provider_status = :pst,
                     provider_transaction_id = COALESCE(NULLIF(:ptx, ""), provider_transaction_id),
                     provider_refunded = COALESCE(:pref, provider_refunded),
                     provider_refunded_amount = CASE WHEN :prefa > 0 THEN :prefa2 ELSE provider_refunded_amount END,
                     provider_remarks = COALESCE(NULLIF(:prem, ""), provider_remarks),
                     provider_response = :pres,
                     provider_cost = :pcost,
                     profit = :profit,
                     completed_at = CASE WHEN :st2 = "completed" AND completed_at IS NULL THEN NOW() ELSE completed_at END,
                     updated_at = NOW()
                 WHERE id = :id AND status NOT IN ("completed", "refunded", "cancelled")',
                [
                    'st' => $newStatus,
                    'pst' => $rawStatus ?: $row['provider_status'],
                    'ptx' => $resolvedTxId,
                    'pref' => $provRefundedVal,
                    'prefa' => $provRefundedAmt,
                    'prefa2' => $provRefundedAmt,
                    'prem' => $remarks,
                    'pres' => $sanitizedPollResp,
                    'pcost' => $updatedProvCost,
                    'profit' => $updatedProfit,
                    'st2' => $newStatus,
                    'id' => $row['id'],
                ]
            );
        } elseif ($resolvedTxId !== '' && empty($row['provider_transaction_id'])) {
            $this->db->execute('UPDATE enrolment_orders SET provider_transaction_id = :ptx, provider_response = :pres WHERE id = :id', ['ptx' => $resolvedTxId, 'pres' => $sanitizedPollResp, 'id' => $row['id']]);
        }

        if ($newStatus === 'completed' || $prevStatus === 'completed') {
            $freshForDoc = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: $row;
            ResultDocumentService::syncFromProviderPayload($this->db, 'enrolment', $freshForDoc, $res, $adapter->getAuthHeaders());
        }

        $updatedRow = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: $row;

        if ($newStatus !== $prevStatus) {
            $safeRemarks = $remarks !== '' ? Security::sanitizeCustomerError($remarks, '') : '';
            $this->appendStatusHistory(
                (string)$row['id'],
                $prevStatus,
                $newStatus,
                'provider',
                $actorId,
                $safeRemarks !== '' ? $safeRemarks : 'Status synchronized to ' . strtoupper(str_replace('_', ' ', $newStatus)),
                true
            );
            $titleMap = [
                'processing' => "{$row['service_name']} In Processing",
                'query_required' => "{$row['service_name']}: Additional Info Required",
                'completed' => "{$row['service_name']} Completed",
                'refunded' => "{$row['service_name']} Rejected & Refunded",
                'failed' => "{$row['service_name']} Failed",
            ];
            $msgMap = [
                'processing' => "Your {$row['service_name']} order ({$row['order_number']}) is now actively processing." . ($safeRemarks ? " Note: {$safeRemarks}" : ''),
                'query_required' => "Action required for {$row['order_number']}: " . ($safeRemarks ?: 'Please contact support with requested details/documents.'),
                'completed' => "Great news! Your {$row['service_name']} order ({$row['order_number']}) has been completed." . (!empty($updatedRow['result_document_id']) ? ' Your official result PDF is now ready in your portal.' : ($safeRemarks ? " Details: {$safeRemarks}" : '')),
                'refunded' => "Your {$row['service_name']} order ({$row['order_number']}) was not approved and ₦" . number_format((float)$row['customer_price'], 2) . " has been refunded to your wallet.",
                'failed' => "Your {$row['service_name']} order ({$row['order_number']}) could not be completed. Your refund is being processed.",
            ];
            $this->notifyCustomer(
                (string)$row['user_id'],
                $titleMap[$newStatus] ?? 'Enrolment Order Status Updated',
                $msgMap[$newStatus] ?? "Status changed to {$newStatus}.",
                $newStatus === 'completed' ? 'success' : (in_array($newStatus, ['query_required', 'refunded', 'failed'], true) ? 'warning' : 'info'),
                (string)$row['order_number'],
                [
                    'order_number' => $row['order_number'],
                    'status' => $newStatus,
                    'service_name' => $row['service_name'],
                    'record_id' => $updatedRow['id'] ?? $row['id'],
                    'record' => $updatedRow,
                    'document_id' => $updatedRow['result_document_id'] ?? null,
                ]
            );
            try {
                $refEngine = new ReferralEngineService($this->db);
                $srcRef = (string)($row['payment_reference'] ?: $row['order_number']);
                if ($newStatus === 'completed') {
                    $refEngine->recordQualifyingTransaction([
                        'user_id' => (string)$row['user_id'],
                        'service_category' => 'enrolment',
                        'service_key' => (string)$row['service_key'],
                        'source_reference' => $srcRef,
                        'gross_amount' => (float)($updatedRow['customer_price'] ?? $row['customer_price']),
                        'wholesale_cost' => (float)($updatedRow['provider_cost'] ?? $updatedProvCost ?? $row['provider_cost'] ?? 0),
                        'gateway_fee' => 0.0,
                    ]);
                } elseif ($newStatus === 'refunded') {
                    $refEngine->reverseRewardsForSource($srcRef, 'Enrolment order refunded on poll', $actorId);
                }
            } catch (Throwable) {
            }
        }

        if (!empty($updatedRow['payment_reference']) || !empty($row['payment_reference'])) {
            try {
                (new AdminOpsWalletService($this->db))->syncParentStatusForReference((string)($updatedRow['payment_reference'] ?? $row['payment_reference']));
            } catch (Throwable) {
            }
        }

        try {
            \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('enrolment_orders', (string)$row['id']);
        } catch (Throwable) {
        }

        return [
            'updated' => true,
            'previous_status' => $prevStatus,
            'current_status' => $updatedRow['status'],
            'refund' => $refundInfo,
            'message' => 'Live provider status synchronized: ' . strtoupper((string)$updatedRow['status']),
            'row' => $updatedRow,
        ];
    }

    /**
     * POST /api/enrolments/:id/poll
     */
    public function pollStatus(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $isStaff = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT * FROM enrolment_orders WHERE id = :id1 OR order_number = :id2 LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Enrolment order not found.');
        }
        $isOwner = ((string)($row['user_id'] ?? '') === (string)($user['id'] ?? ''));
        $canStaffAccess = $isStaff && Auth::canAccessManualRecord($user, $row);
        if (!$isOwner && !$canStaffAccess) {
            Response::forbidden('Unauthorized access to enrolment order.');
        }

        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            Response::error('Manual processing orders cannot be polled against external providers.', 422);
        }

        $sync = $this->syncProviderStatusForRow($row, $canStaffAccess ? (string)$user['id'] : null);

        Response::success([
            'updated' => $sync['updated'],
            'order' => $this->formatOrderRow($sync['row'], $canStaffAccess),
            'refund' => $sync['refund'] ?? null,
        ], $sync['message']);
    }

    /**
     * POST /api/enrolments/:id/submit-info
     * POST /api/enrolments/:id/submit-additional-info
     * Records customer clarification/document response and queues for HAMBAK administrator review.
     */
    public function submitAdditionalInfo(Request $request, array $params): void
    {
        SchemaSync::syncEnrolmentCatalog($this->db);

        $user = Auth::requireAuth($request);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $row = $this->db->fetchOne(
            'SELECT * FROM enrolment_orders WHERE (id = :id1 OR order_number = :id2) AND user_id = :uid LIMIT 1',
            ['id1' => $id, 'id2' => $id, 'uid' => $user['id']]
        );
        if (!$row) {
            Response::notFound('Enrolment order not found.');
        }
        SchemaSync::syncManualFulfilmentPhase5Schema($this->db);

        if ($row['status'] !== 'query_required') {
            Response::error('Additional information can only be submitted when the order status is Query / Info Required.', 422);
        }

        $deadlineRaw = trim((string)($row['clarification_deadline'] ?? ''));
        if ($deadlineRaw !== '') {
            $deadlineTs = strtotime($deadlineRaw);
            if ($deadlineTs !== false && $deadlineTs < time()) {
                Response::error('The clarification submission deadline has passed.', 422);
            }
        }

        $existingFields = $this->decodeJsonColumn($row['submitted_fields'] ?? null, []);
        if (($existingFields['query_review_status'] ?? '') === 'submitted_for_admin_review') {
            Response::error('Additional clarification has already been submitted and is currently queued for administrator review.', 409);
        }

        $note = trim((string)($body['note'] ?? $body['response_note'] ?? ''));
        $newDocIds = [];
        if (is_array($body['document_ids'] ?? null)) {
            foreach ($body['document_ids'] as $k => $v) {
                if (is_string($v) && trim($v) !== '') {
                    $newDocIds[] = ['id' => trim($v), 'doc_key' => is_string($k) ? $k : 'query_response'];
                } elseif (is_array($v) && !empty($v['id'])) {
                    $newDocIds[] = ['id' => trim((string)$v['id']), 'doc_key' => (string)($v['doc_key'] ?? 'query_response')];
                }
            }
        }

        if ($note === '' && empty($newDocIds)) {
            Response::error('Please provide an explanation note or attach the requested document.', 422);
        }

        $now = date('Y-m-d H:i:s');
        $existingFields['query_review_status'] = 'submitted_for_admin_review';
        $existingFields['customer_query_responded_at'] = $now;
        if ($note !== '') {
            $existingFields['customer_query_response'] = $note;
        }

        $existingDocs = $this->decodeJsonColumn($row['supporting_documents'] ?? null, []);
        $attachedDocMeta = [];
        if (!empty($newDocIds)) {
            $onlyIds = array_values(array_unique(array_column($newDocIds, 'id')));
            try {
                $docRows = ResultDocumentService::linkUploadedDocuments(
                    $this->db,
                    (string)$user['id'],
                    $onlyIds,
                    'enrolment',
                    (string)$row['id'],
                    true
                );
            } catch (\RuntimeException $e) {
                Response::error($e->getMessage(), 409);
            } catch (\InvalidArgumentException $e) {
                Response::error($e->getMessage(), 422);
            }
            $existingDocIds = array_column($existingDocs, 'id');
            foreach ($docRows as $dr) {
                $docEntry = [
                    'id' => $dr['id'],
                    'doc_key' => str_replace('enrolment_', '', (string)$dr['document_type']),
                    'original_name' => $dr['original_name'],
                    'mime_type' => $dr['mime_type'],
                    'file_size' => (int)($dr['file_size'] ?? 0),
                    'file_url' => '/api/enrolments/document/' . $dr['id'],
                ];
                $attachedDocMeta[] = ['id' => $dr['id'], 'original_name' => $dr['original_name']];
                if (!in_array($dr['id'], $existingDocIds, true)) {
                    $existingDocs[] = $docEntry;
                }
            }
        }

        $infoHistory = $this->decodeJsonColumn($row['additional_info_history'] ?? null, []);
        $infoHistory[] = [
            'id' => Security::generateUuid(),
            'submitted_at' => $now,
            'note' => $note,
            'documents' => $attachedDocMeta,
            'review_state' => 'submitted_for_admin_review',
        ];

        $this->db->execute(
            'UPDATE enrolment_orders
             SET submitted_fields = :sf,
                 supporting_documents = :sd,
                 additional_info_history = :aih,
                 updated_at = NOW()
             WHERE id = :id',
            [
                'sf' => json_encode($existingFields),
                'sd' => json_encode($existingDocs),
                'aih' => json_encode($infoHistory),
                'id' => $row['id'],
            ]
        );

        FootprintService::record([
            'user_id' => $user['id'],
            'user_email' => $user['email'] ?? null,
            'user_name' => $user['full_name'] ?? null,
            'category' => 'services',
            'action' => 'CUSTOMER_ENROLMENT_QUERY_RESPONDED',
            'service_type' => $row['service_key'] ?? 'enrolment',
            'reference' => $row['order_number'] ?? $row['id'],
            'status' => 'processing',
            'metadata' => [
                'review_state' => 'submitted_for_admin_review',
                'documents_attached' => count($attachedDocMeta),
            ],
        ]);

        try {
            $notifyIds = [];
            $assignedId = trim((string)($row['assigned_to'] ?? $row['claimed_by'] ?? ''));
            if ($assignedId !== '') {
                $notifyIds[] = $assignedId;
            }
            $adminRow = $this->db->fetchOne('SELECT id FROM users WHERE role IN ("superadmin", "admin") ORDER BY created_at ASC LIMIT 1');
            if ($adminRow && !in_array((string)$adminRow['id'], $notifyIds, true)) {
                $notifyIds[] = (string)$adminRow['id'];
            }
            foreach ($notifyIds as $nUid) {
                $this->db->execute(
                    'INSERT INTO notifications (id, user_id, title, message, type, is_read, action_link, created_at)
                     VALUES (:id, :uid, :title, :msg, "info", 0, "#manual-fulfilment", NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $nUid,
                        'title' => 'Enrolment Clarification Submitted: ' . ($row['order_number'] ?? $row['id']),
                        'msg' => 'Customer submitted additional clarification/documents for enrolment order ' . ($row['order_number'] ?? $row['id']) . '. Manual administrator review required.',
                    ]
                );
            }
        } catch (Throwable) {
        }

        $updated = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id LIMIT 1', ['id' => $row['id']]);
        Response::success([
            'review_state' => 'submitted_for_admin_review',
            'order' => $updated ? $this->formatOrderRow($updated, false) : null,
        ], 'Additional clarification submitted and queued for administrator review.');
    }

    /**
     * POST /api/enrolments/webhook
     */
    public function webhook(Request $request): void
    {
        SchemaSync::syncEnrolmentCatalog($this->db);

        $rawInput = file_get_contents('php://input') ?: '';
        $sigHeader = trim((string)(
            $request->header('x-2sureverify-signature')
            ?: $request->header('x-webhook-signature')
            ?: $request->header('x-signature')
            ?: ''
        ));
        $authHeader = trim((string)($request->header('authorization') ?: ''));
        $adapter = new TwoSureVerifyAdapter();
        $sigCheck = $adapter->verifyWebhookSignature($rawInput, $sigHeader, $authHeader);
        if (empty($sigCheck['valid'])) {
            Security::logPrivateError('EnrolmentWebhookRejected', (string)($sigCheck['reason'] ?? 'Invalid webhook signature'), [
                'ip' => Security::resolveClientIp(),
                'configured' => (bool)($sigCheck['configured'] ?? false),
            ]);
            AdminAuditService::recordSecurityEvent(
                $this->db,
                !empty($sigCheck['configured']) ? 'IDENTITY_WEBHOOK_INVALID_SIGNATURE' : 'IDENTITY_WEBHOOK_SECRET_UNCONFIGURED',
                'webhook',
                '2sureverify',
                [
                    'domain' => 'enrolment',
                    'configured' => (bool)($sigCheck['configured'] ?? false),
                    'reason' => (string)($sigCheck['reason'] ?? 'Invalid webhook signature'),
                ],
                'rejected',
                $request
            );
            Response::unauthorized('Invalid or missing webhook signature.');
            return;
        }

        $body = $request->getBody();
        if (empty($body) && $rawInput !== '') {
            $decoded = json_decode($rawInput, true);
            if (is_array($decoded)) {
                $body = $decoded;
            }
        }

        $deliveryId = trim((string)(
            $request->header('x-delivery-id')
            ?: $request->header('x-webhook-id')
            ?: $body['delivery_id']
            ?: $body['data']['delivery_id']
            ?: $body['event_id']
            ?: ''
        ));
        if ($deliveryId === '') {
            $deliveryId = 'sha256_' . hash('sha256', $rawInput !== '' ? $rawInput : (json_encode($body) ?: 'enrolment'));
        }
        try {
            $existingDelivery = $this->db->fetchOne(
                'SELECT id, status_received, record_id FROM identity_webhook_deliveries WHERE delivery_id = :did LIMIT 1',
                ['did' => $deliveryId]
            );
            if ($existingDelivery) {
                AdminAuditService::recordSecurityEvent(
                    $this->db,
                    'IDENTITY_WEBHOOK_REPLAY_IGNORED',
                    'webhook',
                    (string)($existingDelivery['record_id'] ?? $deliveryId),
                    ['domain' => 'enrolment', 'delivery_id' => $deliveryId],
                    'ignored',
                    $request
                );
                Response::success([
                    'processed' => false,
                    'duplicate_delivery' => true,
                    'delivery_id' => $deliveryId,
                    'status' => $existingDelivery['status_received'] ?? null,
                ], 'Duplicate webhook delivery safely ignored.');
                return;
            }
        } catch (Throwable) {
        }

        $res = $this->handleWebhookPayload($body, $deliveryId, $rawInput);
        if (empty($res['matched'])) {
            Response::notFound('No matching enrolment order found for reference/transaction_id.');
            return;
        }
        if (!empty($res['duplicate_delivery'])) {
            AdminAuditService::recordSecurityEvent(
                $this->db,
                'IDENTITY_WEBHOOK_REPLAY_IGNORED',
                'enrolment_order',
                (string)($res['record_id'] ?? $deliveryId),
                ['domain' => 'enrolment', 'delivery_id' => $deliveryId],
                'ignored',
                $request
            );
            Response::success($res, 'Duplicate webhook delivery safely ignored.');
            return;
        }

        Response::success($res);
    }

    public function handleWebhookPayload(array $body, string $deliveryId = '', string $rawInput = ''): array
    {
        $ref = trim((string)($body['reference'] ?? $body['data']['reference'] ?? $body['request_id'] ?? $body['data']['request_id'] ?? ''));
        $txId = trim((string)($body['transaction_id'] ?? $body['data']['transaction_id'] ?? ''));
        $eventType = trim((string)($body['event'] ?? $body['event_type'] ?? ''));
        $statusRawPre = strtolower(trim((string)($body['status'] ?? $body['data']['status'] ?? '')));
        if ($ref === '' && $txId === '') {
            return ['matched' => false, 'processed' => false];
        }

        $row = null;
        if ($ref !== '' && $txId !== '') {
            $row = $this->db->fetchOne(
                'SELECT * FROM enrolment_orders WHERE provider_reference = :r1 OR payment_reference = :r2 OR order_number = :r3 OR provider_transaction_id = :tx1 LIMIT 1',
                ['r1' => $ref, 'r2' => $ref, 'r3' => $ref, 'tx1' => $txId]
            );
        } elseif ($ref !== '') {
            $row = $this->db->fetchOne(
                'SELECT * FROM enrolment_orders WHERE provider_reference = :r1 OR payment_reference = :r2 OR order_number = :r3 OR provider_transaction_id = :r4 LIMIT 1',
                ['r1' => $ref, 'r2' => $ref, 'r3' => $ref, 'r4' => $ref]
            );
        } else {
            $row = $this->db->fetchOne(
                'SELECT * FROM enrolment_orders WHERE provider_transaction_id = :tx1 OR provider_reference = :tx2 LIMIT 1',
                ['tx1' => $txId, 'tx2' => $txId]
            );
        }
        if (!$row) {
            return ['matched' => false, 'processed' => false];
        }

        $effectiveDeliveryId = trim($deliveryId);
        if ($effectiveDeliveryId === '') {
            $effectiveDeliveryId = 'sha256_' . hash('sha256', $rawInput !== '' ? $rawInput : (json_encode($body) ?: ($ref . '|' . $txId . '|' . $statusRawPre)));
        }

        try {
            $claimed = (bool)$this->db->withTransaction(function (Database $db) use ($effectiveDeliveryId, $ref, $txId, $eventType, $statusRawPre, $rawInput, $body, $row) {
                $exists = $db->fetchOne(
                    'SELECT id FROM identity_webhook_deliveries WHERE delivery_id = :did LIMIT 1 FOR UPDATE',
                    ['did' => $effectiveDeliveryId]
                );
                if ($exists) {
                    return false;
                }
                $db->execute(
                    'INSERT INTO identity_webhook_deliveries
                        (id, delivery_id, provider_id, reference, transaction_id, event_type, status_received, payload_hash, domain, record_id, created_at)
                     VALUES (:id, :did, "2sureverify", :ref, :tx, :ev, :st, :ph, "enrolment", :rid, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'did' => $effectiveDeliveryId,
                        'ref' => $ref !== '' ? $ref : null,
                        'tx' => $txId !== '' ? $txId : null,
                        'ev' => $eventType !== '' ? $eventType : null,
                        'st' => $statusRawPre !== '' ? $statusRawPre : null,
                        'ph' => hash('sha256', $rawInput !== '' ? $rawInput : (json_encode($body) ?: '')),
                        'rid' => $row['id'],
                    ]
                );
                return true;
            });
            if (!$claimed) {
                return [
                    'matched' => true,
                    'processed' => false,
                    'duplicate_delivery' => true,
                    'delivery_id' => $effectiveDeliveryId,
                    'record_id' => $row['id'],
                    'status' => (string)$row['status'],
                ];
            }
        } catch (Throwable $e) {
            Security::logPrivateError('EnrolmentWebhookClaim', $e, ['delivery_id' => $effectiveDeliveryId]);
            return [
                'matched' => true,
                'processed' => false,
                'duplicate_delivery' => true,
                'delivery_id' => $effectiveDeliveryId,
                'record_id' => $row['id'],
                'status' => (string)$row['status'],
            ];
        }

        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            return [
                'matched' => true,
                'processed' => false,
                'record_id' => $row['id'],
                'status' => (string)$row['status'],
                'message' => 'Internal manual order ignores external webhooks.',
            ];
        }

        $prevStatus = (string)$row['status'];
        $isTerminal = StatusNormalizationService::isTerminalStatus($prevStatus);
        $adapter = new TwoSureVerifyAdapter();
        $sanitizedWebhookResp = ProviderResponseSanitizer::appendEventHistory(
            is_string($row['provider_response'] ?? null) ? $row['provider_response'] : null,
            'webhook',
            $body,
            $statusRawPre !== '' ? $statusRawPre : ($row['provider_status'] ?? null)
        );

        if ($isTerminal) {
            if ($txId !== '' && empty($row['provider_transaction_id'])) {
                $this->db->execute('UPDATE enrolment_orders SET provider_transaction_id = :ptx WHERE id = :id', ['ptx' => $txId, 'id' => $row['id']]);
            }
            if ($prevStatus === 'completed' && empty($row['result_document_id'])) {
                ResultDocumentService::syncFromProviderPayload($this->db, 'enrolment', $row, $body, $adapter->getAuthHeaders());
                $recoveredRow = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id LIMIT 1', ['id' => $row['id']]);
                if ($recoveredRow && !empty($recoveredRow['result_document_id'])) {
                    $this->notifyCustomer(
                        (string)$row['user_id'],
                        "{$row['service_name']} Result Ready",
                        "Your official result document for {$row['service_name']} ({$row['order_number']}) is now available to preview and download in your dashboard.",
                        'success',
                        (string)$row['order_number'],
                        [
                            'event' => 'result_available',
                            'order_number' => $row['order_number'],
                            'status' => 'completed',
                            'service_name' => $row['service_name'],
                            'record_id' => $recoveredRow['id'],
                            'record' => $recoveredRow,
                            'document_id' => $recoveredRow['result_document_id'],
                            'require_released_document' => true,
                        ]
                    );
                }
            }
            return ['matched' => true, 'processed' => false, 'record_id' => $row['id'], 'status' => $prevStatus, 'message' => 'Terminal state preserved.'];
        }

        $statusRaw = $statusRawPre;
        $remarks = trim((string)($body['message'] ?? $body['remarks'] ?? $body['data']['remarks'] ?? $body['data']['admin_note'] ?? ''));
        $rawRefunded = $body['refunded'] ?? $body['data']['refunded'] ?? null;
        $provRefundedVal = $rawRefunded !== null ? (filter_var($rawRefunded, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) ? 1 : 0) : null;
        $provRefundedAmt = is_numeric($body['refund_amount'] ?? $body['data']['refund_amount'] ?? null)
            ? (float)($body['refund_amount'] ?? $body['data']['refund_amount'])
            : 0.0;
        $newStatus = $prevStatus;

        if ($statusRaw !== '') {
            $normProv = StatusNormalizationService::normalizeFromProvider($statusRaw);
            if ($normProv === StatusNormalizationService::STATUS_COMPLETED) {
                $newStatus = 'completed';
            } elseif ($normProv === StatusNormalizationService::STATUS_PROCESSING) {
                $newStatus = 'processing';
            } elseif ($normProv === StatusNormalizationService::STATUS_QUERY_REQUIRED) {
                $newStatus = 'query_required';
            } elseif (in_array($normProv, [
                StatusNormalizationService::STATUS_REFUNDED,
                StatusNormalizationService::STATUS_FAILED,
                StatusNormalizationService::STATUS_REJECTED,
                StatusNormalizationService::STATUS_CANCELLED,
            ], true)) {
                $newStatus = $normProv === StatusNormalizationService::STATUS_FAILED ? 'failed' : 'rejected';
            }
        }

        $whCostInfo = ProviderCostExtractor::extract(
            (string)($row['provider_id'] ?? '2sureverify'),
            $body,
            (float)($row['provider_cost'] ?? 0),
            (float)($row['customer_price'] ?? 0)
        );
        $updatedProvCost = !empty($whCostInfo['actual_cost_available'])
            ? (float)$whCostInfo['external_provider_cost']
            : (float)($row['provider_cost'] ?? 0);
        $updatedProfit = round((float)($row['customer_price'] ?? 0) - $updatedProvCost, 2);

        $rowIsRefundable = !array_key_exists('is_refundable', $row) || (int)$row['is_refundable'] === 1;
        if (in_array($newStatus, ['failed', 'rejected'], true) && empty($row['refund_reference']) && $rowIsRefundable) {
            $refundRes = $this->issueSingleAtomicRefund((string)$row['id'], $remarks ?: 'Provider webhook reported failure', null, 'refunded');
            $newStatus = !empty($refundRes['refunded']) ? 'refunded' : 'failed';
            $this->db->execute(
                'UPDATE enrolment_orders SET provider_transaction_id = COALESCE(NULLIF(:ptx, ""), provider_transaction_id), provider_status = COALESCE(NULLIF(:pst, ""), provider_status), provider_response = :pres, provider_refunded = COALESCE(:pref, provider_refunded), provider_refunded_amount = CASE WHEN :prefa > 0 THEN :prefa2 ELSE provider_refunded_amount END WHERE id = :id',
                ['ptx' => $txId, 'pst' => $statusRaw, 'pres' => $sanitizedWebhookResp, 'pref' => $provRefundedVal, 'prefa' => $provRefundedAmt, 'prefa2' => $provRefundedAmt, 'id' => $row['id']]
            );
        } else {
            $this->db->execute(
                'UPDATE enrolment_orders
                 SET status = :st,
                     provider_status = COALESCE(NULLIF(:pst, ""), provider_status),
                     provider_transaction_id = COALESCE(NULLIF(:ptx, ""), provider_transaction_id),
                     provider_refunded = COALESCE(:pref, provider_refunded),
                     provider_refunded_amount = CASE WHEN :prefa > 0 THEN :prefa2 ELSE provider_refunded_amount END,
                     provider_remarks = COALESCE(NULLIF(:prem, ""), provider_remarks),
                     provider_response = :pres,
                     provider_cost = :pcost,
                     profit = :profit,
                     completed_at = CASE WHEN :st2 = "completed" AND completed_at IS NULL THEN NOW() ELSE completed_at END,
                     updated_at = NOW()
                 WHERE id = :id AND status NOT IN ("completed", "refunded", "cancelled")',
                [
                    'st' => $newStatus,
                    'pst' => $statusRaw,
                    'ptx' => $txId,
                    'pref' => $provRefundedVal,
                    'prefa' => $provRefundedAmt,
                    'prefa2' => $provRefundedAmt,
                    'prem' => $remarks,
                    'pres' => $sanitizedWebhookResp,
                    'pcost' => $updatedProvCost,
                    'profit' => $updatedProfit,
                    'st2' => $newStatus,
                    'id' => $row['id'],
                ]
            );
        }

        if ($newStatus === 'completed') {
            $freshForDoc = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: $row;
            $docSync = ResultDocumentService::syncFromProviderPayload($this->db, 'enrolment', $freshForDoc, $body, $adapter->getAuthHeaders());
            if (empty($docSync['document']) && (!empty($row['provider_reference']) || $txId !== '' || !empty($row['provider_transaction_id']))) {
                $polled = $adapter->checkStatus(
                    (string)($row['provider_reference'] ?? ''),
                    (string)($row['service_key'] ?? ''),
                    $txId !== '' ? $txId : ($row['provider_transaction_id'] ?? null)
                );
                if (!empty($polled)) {
                    ResultDocumentService::syncFromProviderPayload($this->db, 'enrolment', $freshForDoc, $polled, $adapter->getAuthHeaders());
                }
            }
        }

        $updatedRow = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: $row;

        if ($newStatus !== $prevStatus) {
            $safeRemarks = $remarks !== '' ? Security::sanitizeCustomerError($remarks, '') : '';
            $this->appendStatusHistory(
                (string)$row['id'],
                $prevStatus,
                $newStatus,
                'provider',
                null,
                $safeRemarks !== '' ? $safeRemarks : 'Webhook status update: ' . strtoupper(str_replace('_', ' ', $newStatus)),
                true
            );
            $completedNote = !empty($updatedRow['result_document_id'])
                ? ' Your official PDF result is now ready in your portal.'
                : ($safeRemarks ?: 'Status changed to completed.');
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Status: " . strtoupper(str_replace('_', ' ', $newStatus)),
                $newStatus === 'completed'
                    ? "Great news! Your {$row['service_name']} order ({$row['order_number']}) has been completed.{$completedNote}"
                    : "Update on order {$row['order_number']} ({$row['service_name']}): " . ($safeRemarks ?: "Status changed to {$newStatus}."),
                $newStatus === 'completed' ? 'success' : ($newStatus === 'refunded' || $newStatus === 'query_required' ? 'warning' : 'info'),
                (string)$row['order_number'],
                [
                    'order_number' => $row['order_number'],
                    'status' => $newStatus,
                    'service_name' => $row['service_name'],
                    'record_id' => $updatedRow['id'] ?? $row['id'],
                    'record' => $updatedRow,
                    'document_id' => $updatedRow['result_document_id'] ?? null,
                ]
            );
            try {
                $refEngine = new ReferralEngineService($this->db);
                $srcRef = (string)($row['payment_reference'] ?: $row['order_number']);
                if ($newStatus === 'completed') {
                    $refEngine->recordQualifyingTransaction([
                        'user_id' => (string)$row['user_id'],
                        'service_category' => 'enrolment',
                        'service_key' => (string)$row['service_key'],
                        'source_reference' => $srcRef,
                        'gross_amount' => (float)($updatedRow['customer_price'] ?? $row['customer_price']),
                        'wholesale_cost' => (float)($updatedRow['provider_cost'] ?? $updatedProvCost ?? $row['provider_cost'] ?? 0),
                        'gateway_fee' => 0.0,
                    ]);
                } elseif ($newStatus === 'refunded') {
                    $refEngine->reverseRewardsForSource($srcRef, 'Enrolment refunded via webhook');
                }
            } catch (Throwable) {
            }
        }

        if (!empty($updatedRow['payment_reference']) || !empty($row['payment_reference'])) {
            try {
                (new AdminOpsWalletService($this->db))->syncParentStatusForReference((string)($updatedRow['payment_reference'] ?? $row['payment_reference']));
            } catch (Throwable) {
            }
        }

        try {
            \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('enrolment_orders', (string)$row['id']);
        } catch (Throwable) {
        }

        return ['matched' => true, 'processed' => true, 'record_id' => $row['id'], 'status' => $newStatus];
    }

    // =========================================================================
    // ADMIN MANAGEMENT ENDPOINTS (Super Admin / Admin)
    // =========================================================================

    /**
     * GET /api/admin/enrolments
     */
    public function adminList(Request $request): void
    {
        Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        SchemaSync::syncEnrolmentCatalog($this->db);

        $serviceKey = trim((string)$request->query('service_key', 'all'));
        $status = strtolower(trim((string)$request->query('status', 'all')));
        $providerId = trim((string)$request->query('provider_id', 'all'));
        $rawFrom = trim((string)$request->query('date_from', ''));
        $rawTo = trim((string)$request->query('date_to', ''));
        $dateFrom = preg_match('/^\d{4}-\d{2}-\d{2}$/', $rawFrom) ? $rawFrom : '';
        $dateTo = preg_match('/^\d{4}-\d{2}-\d{2}$/', $rawTo) ? $rawTo : '';
        $search = trim((string)$request->query('search', ''));
        $page = max(1, (int)$request->query('page', 1));
        $limit = min(100, max(10, (int)$request->query('limit', 25)));
        $offset = ($page - 1) * $limit;

        $where = 'WHERE 1=1 ';
        $params = [];

        if ($serviceKey !== '' && $serviceKey !== 'all') {
            $where .= 'AND eo.service_key = :sk ';
            $params['sk'] = $serviceKey;
        }
        if ($status !== '' && $status !== 'all') {
            $where .= 'AND eo.status = :st ';
            $params['st'] = $status;
        }
        if ($providerId !== '' && $providerId !== 'all') {
            $where .= 'AND eo.provider_id = :pid ';
            $params['pid'] = $providerId;
        }
        if ($dateFrom !== '') {
            $where .= 'AND eo.created_at >= :df ';
            $params['df'] = $dateFrom . ' 00:00:00';
        }
        if ($dateTo !== '') {
            $where .= 'AND eo.created_at <= :dt ';
            $params['dt'] = $dateTo . ' 23:59:59';
        }
        if ($search !== '') {
            $where .= 'AND (eo.order_number LIKE :q1 OR eo.service_name LIKE :q2 OR eo.applicant_name LIKE :q3 OR eo.payment_reference LIKE :q4 OR eo.provider_reference LIKE :q5 OR u.full_name LIKE :q6 OR u.email LIKE :q7) ';
            $like = '%' . $search . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
            $params['q4'] = $like;
            $params['q5'] = $like;
            $params['q6'] = $like;
            $params['q7'] = $like;
        }

        $countRow = $this->db->fetchOne(
            "SELECT COUNT(*) as total FROM enrolment_orders eo LEFT JOIN users u ON u.id = eo.user_id {$where}",
            $params
        );
        $total = (int)($countRow['total'] ?? 0);

        $idRows = $this->db->fetchAll(
            "SELECT eo.id FROM enrolment_orders eo LEFT JOIN users u ON u.id = eo.user_id {$where} ORDER BY eo.created_at DESC LIMIT " . (int)$limit . " OFFSET " . (int)$offset,
            $params
        );

        $items = [];
        if (!empty($idRows)) {
            $ids = array_column($idRows, 'id');
            $phs = [];
            $idParams = [];
            foreach ($ids as $idx => $id) {
                $phs[] = ':aeid_' . $idx;
                $idParams['aeid_' . $idx] = $id;
            }
            $rows = $this->db->fetchAll(
                'SELECT eo.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
                 FROM enrolment_orders eo
                 LEFT JOIN users u ON u.id = eo.user_id
                 WHERE eo.id IN (' . implode(', ', $phs) . ')
                 ORDER BY eo.created_at DESC',
                $idParams
            );
            foreach ($rows as $r) {
                $items[] = $this->formatOrderRow($r, true);
            }
        }

        $statsRow = $this->db->fetchOne(
            'SELECT
                COUNT(*) as total_all,
                SUM(CASE WHEN service_key = "bvn_enroll_adult" THEN 1 ELSE 0 END) as adult_count,
                SUM(CASE WHEN service_key = "bvn_enroll_child" THEN 1 ELSE 0 END) as child_count,
                SUM(CASE WHEN status IN ("pending", "under_review", "assigned") THEN 1 ELSE 0 END) as pending_count,
                SUM(CASE WHEN status = "processing" THEN 1 ELSE 0 END) as processing_count,
                SUM(CASE WHEN status = "query_required" THEN 1 ELSE 0 END) as query_count,
                SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) as completed_count,
                SUM(CASE WHEN status IN ("failed", "rejected") THEN 1 ELSE 0 END) as failed_count,
                SUM(CASE WHEN status = "refunded" THEN 1 ELSE 0 END) as refunded_count,
                COALESCE(SUM(CASE WHEN status = "completed" THEN customer_price ELSE 0 END), 0) as total_revenue,
                COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN 0 ELSE COALESCE(provider_cost, 0) END ELSE 0 END), 0) as total_external_provider_cost,
                COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE 0 END ELSE 0 END), 0) as total_internal_fulfilment_cost,
                COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END ELSE 0 END), 0) as total_provider_cost,
                COALESCE(SUM(CASE WHEN status = "completed" THEN customer_price - (CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END) ELSE 0 END), 0) as total_margin
             FROM enrolment_orders'
        );

        Response::success([
            'orders' => $items,
            'pagination' => [
                'total' => $total,
                'page' => $page,
                'limit' => $limit,
                'total_pages' => max(1, (int)ceil($total / $limit)),
            ],
            'stats' => [
                'total_all' => (int)($statsRow['total_all'] ?? 0),
                'adult_count' => (int)($statsRow['adult_count'] ?? 0),
                'child_count' => (int)($statsRow['child_count'] ?? 0),
                'pending_count' => (int)($statsRow['pending_count'] ?? 0),
                'processing_count' => (int)($statsRow['processing_count'] ?? 0),
                'query_count' => (int)($statsRow['query_count'] ?? 0),
                'completed_count' => (int)($statsRow['completed_count'] ?? 0),
                'failed_count' => (int)($statsRow['failed_count'] ?? 0),
                'refunded_count' => (int)($statsRow['refunded_count'] ?? 0),
                'total_revenue' => (float)($statsRow['total_revenue'] ?? 0),
                'total_external_provider_cost' => (float)($statsRow['total_external_provider_cost'] ?? 0),
                'total_internal_fulfilment_cost' => (float)($statsRow['total_internal_fulfilment_cost'] ?? 0),
                'total_provider_cost' => (float)($statsRow['total_provider_cost'] ?? 0),
                'total_margin' => (float)($statsRow['total_margin'] ?? 0),
            ],
        ]);
    }

    /**
     * GET /api/admin/enrolments/:id
     */
    public function adminDetail(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT eo.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM enrolment_orders eo
             LEFT JOIN users u ON u.id = eo.user_id
             WHERE eo.id = :id1 OR eo.order_number = :id2 LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Enrolment order not found.');
        }
        if (!Auth::canAccessManualRecord($admin, $row)) {
            Response::forbidden('You are not authorized to access this enrolment order.');
        }

        Response::success([
            'order' => $this->formatOrderRow($row, true),
        ]);
    }

    /**
     * POST /api/admin/enrolments/:id/poll
     */
    public function adminPollStatus(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT eo.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM enrolment_orders eo
             LEFT JOIN users u ON u.id = eo.user_id
             WHERE eo.id = :id LIMIT 1',
            ['id' => $id]
        );
        if (!$row) {
            Response::notFound('Enrolment order not found.');
        }
        if (!Auth::canAccessManualRecord($admin, $row)) {
            Response::forbidden('You are not authorized to access this enrolment order.');
        }

        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            Response::error('Manual processing orders cannot be polled against external providers.', 422);
        }

        $sync = $this->syncProviderStatusForRow($row, (string)$admin['id']);
        $fresh = $this->db->fetchOne(
            'SELECT eo.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM enrolment_orders eo
             LEFT JOIN users u ON u.id = eo.user_id
             WHERE eo.id = :id LIMIT 1',
            ['id' => $id]
        ) ?: $sync['row'];

        Response::success([
            'updated' => $sync['updated'],
            'order' => $this->formatOrderRow($fresh, true),
            'refund' => $sync['refund'] ?? null,
        ], $sync['message']);
    }

    /**
     * POST /api/admin/enrolments/:id/update
     */
    public function adminUpdateOrder(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $row = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$row) {
            Response::notFound('Enrolment order not found.');
        }
        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            Response::error('Internal manual orders must be transitioned through the Manual Fulfilment Desk workflow.', 422);
        }
        if (!Auth::hasPermission($admin, 'services')) {
            Response::forbidden('Access denied. Missing required services permission.');
        }

        $allowedStatuses = ['pending', 'under_review', 'assigned', 'processing', 'query_required', 'completed', 'failed', 'rejected', 'cancelled', 'refunded'];
        $targetStatus = strtolower(trim((string)($body['status'] ?? $row['status'])));
        if (!in_array($targetStatus, $allowedStatuses, true)) {
            Response::error('Invalid target status specified.', 422);
        }

        $remarks = array_key_exists('provider_remarks', $body) ? trim((string)$body['provider_remarks']) : (string)($row['provider_remarks'] ?? '');
        $adminNotes = array_key_exists('admin_notes', $body) ? trim((string)$body['admin_notes']) : (string)($row['admin_notes'] ?? '');
        $requestedCorrections = array_key_exists('requested_corrections', $body)
            ? trim((string)$body['requested_corrections'])
            : (string)($row['requested_corrections'] ?? '');
        $etaText = array_key_exists('estimated_completion_text', $body) ? trim((string)$body['estimated_completion_text']) : (string)($row['estimated_completion_text'] ?? '');
        $triggerRefund = !array_key_exists('trigger_refund', $body) || (bool)$body['trigger_refund'];

        $prevStatus = (string)$row['status'];
        $refundRes = null;
        $docAudit = [];

        if (!StatusNormalizationService::canTransition($prevStatus, $targetStatus)) {
            Response::error('This order is in a terminal state (' . strtoupper($prevStatus) . ') and cannot transition to ' . strtoupper($targetStatus) . '.', 422);
        }

        if (in_array($targetStatus, ['failed', 'rejected', 'refunded'], true) && $triggerRefund) {
            $refundRes = $this->issueSingleAtomicRefund(
                $id,
                $remarks ?: ($adminNotes ?: 'Rejected by administrator'),
                (string)$admin['id'],
                'refunded'
            );
            if ($adminNotes !== '') {
                $this->db->execute('UPDATE enrolment_orders SET admin_notes = :an WHERE id = :id', ['an' => $adminNotes, 'id' => $id]);
            }
        } else {
            $txResult = $this->db->withTransaction(function (Database $db) use ($id, $admin, $targetStatus, $remarks, $adminNotes, &$requestedCorrections, $etaText) {
                $locked = $db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $id]);
                if (!$locked) {
                    return ['error' => 'Enrolment order not found.', 'code' => 404];
                }
                if (FulfilmentRouterService::isInternalManualOrder($locked)) {
                    return ['error' => 'Internal manual orders must be transitioned through the Manual Fulfilment Desk workflow.', 'code' => 422];
                }
                $lockedPrev = (string)$locked['status'];
                if (!StatusNormalizationService::canTransition($lockedPrev, $targetStatus)) {
                    return ['error' => 'Terminal orders (' . strtoupper($lockedPrev) . ') cannot be transitioned to another status.', 'code' => 422];
                }

                $gateAudit = [];
                if ($targetStatus === 'completed') {
                    $gate = ResultDocumentService::validateAndReleaseForCompletion($db, 'enrolment', $locked, $admin, [
                        'is_manual' => false,
                    ]);
                    if (empty($gate['ok'])) {
                        return [
                            'error' => (string)($gate['error'] ?? 'Completion gate requirements not met.'),
                            'code' => (int)($gate['code'] ?? 422),
                        ];
                    }
                    $gateAudit = $gate['audit'] ?? [];
                }

                $submittedFields = $this->decodeJsonColumn($locked['submitted_fields'] ?? null, []);
                if ($targetStatus === 'query_required') {
                    $submittedFields['query_review_status'] = 'awaiting_customer_response';
                    if ($requestedCorrections === '' && $remarks !== '') {
                        $requestedCorrections = $remarks;
                    }
                } elseif (in_array($targetStatus, ['processing', 'completed', 'under_review', 'assigned'], true) && !empty($submittedFields['query_review_status'])) {
                    $submittedFields['query_review_status'] = 'approved';
                }
                $db->execute(
                    'UPDATE enrolment_orders
                     SET status = :st,
                         submitted_fields = :sf,
                         provider_remarks = :prem,
                         admin_notes = :anotes,
                         requested_corrections = :reqcorr,
                         estimated_completion_text = :eta,
                         reviewed_by = :rby,
                         reviewed_at = NOW(),
                         completed_at = CASE WHEN :st2 = "completed" AND completed_at IS NULL THEN NOW() ELSE completed_at END,
                         updated_at = NOW()
                     WHERE id = :id',
                    [
                        'st' => $targetStatus,
                        'sf' => json_encode($submittedFields),
                        'prem' => $remarks,
                        'anotes' => $adminNotes,
                        'reqcorr' => $requestedCorrections !== '' ? $requestedCorrections : null,
                        'eta' => $etaText,
                        'rby' => $admin['full_name'] ?? $admin['email'] ?? $admin['id'],
                        'st2' => $targetStatus,
                        'id' => $id,
                    ]
                );

                return ['ok' => true, 'prev_status' => $lockedPrev, 'audit' => $gateAudit];
            });

            if (empty($txResult['ok'])) {
                Response::error((string)($txResult['error'] ?? 'Unable to update enrolment order.'), (int)($txResult['code'] ?? 422));
            }
            $prevStatus = (string)($txResult['prev_status'] ?? $prevStatus);
            $docAudit = is_array($txResult['audit'] ?? null) ? $txResult['audit'] : [];
        }

        $fresh = $this->db->fetchOne(
            'SELECT eo.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM enrolment_orders eo
             LEFT JOIN users u ON u.id = eo.user_id
             WHERE eo.id = :id LIMIT 1',
            ['id' => $id]
        );

        $finalStatus = (string)($fresh['status'] ?? $targetStatus);

        if ($finalStatus !== $prevStatus || $remarks !== (string)($row['provider_remarks'] ?? '')) {
            $this->appendStatusHistory(
                (string)$id,
                $prevStatus,
                $finalStatus,
                'admin',
                (string)$admin['id'],
                $remarks !== '' ? $remarks : 'Administrator updated order status to ' . strtoupper(str_replace('_', ' ', $finalStatus)),
                true
            );
        }

        $footprintStatus = in_array($finalStatus, ['pending', 'processing', 'successful', 'failed'], true)
            ? $finalStatus
            : ($finalStatus === 'completed' ? 'successful' : ($finalStatus === 'query_required' ? 'processing' : 'failed'));

        FootprintService::record([
            'user_id' => $admin['id'],
            'user_email' => $admin['email'] ?? null,
            'user_name' => $admin['full_name'] ?? null,
            'category' => 'admin',
            'action' => 'ADMIN_ENROLMENT_ORDER_UPDATED',
            'service_type' => $row['service_key'],
            'reference' => $row['order_number'],
            'status' => $footprintStatus,
            'amount' => (float)$row['customer_price'],
            'metadata' => ['previous_status' => $prevStatus, 'new_status' => $finalStatus, 'refund' => $refundRes, 'document' => $docAudit],
        ]);
        $this->recordAudit($admin, 'ADMIN_ENROLMENT_ORDER_UPDATED', [
            'order_id' => $id,
            'order_number' => $row['order_number'],
            'previous_status' => $prevStatus,
            'new_status' => $finalStatus,
            'refunded' => !empty($refundRes['refunded']),
            'document_id' => $docAudit['document_id'] ?? ($fresh['result_document_id'] ?? null),
            'document_version' => $docAudit['version_number'] ?? null,
            'sha256_hash' => $docAudit['sha256_hash'] ?? null,
            'uploaded_by' => $docAudit['uploaded_by'] ?? null,
            'verified_by' => $docAudit['verified_by'] ?? null,
            'approved_by' => $docAudit['approved_by'] ?? null,
            'released_at' => $docAudit['released_at'] ?? null,
        ], $request);

        if ($finalStatus !== $prevStatus || $remarks !== (string)($row['provider_remarks'] ?? '')) {
            $title = "{$row['service_name']} Update: " . strtoupper(str_replace('_', ' ', $finalStatus));
            $bodyMsg = "Your {$row['service_name']} order ({$row['order_number']}) status is now " . strtoupper(str_replace('_', ' ', $finalStatus)) . ".";
            if ($finalStatus === 'completed' && !empty($fresh['result_document_id'])) {
                $bodyMsg .= ' Your official PDF result is now ready to view and download in your dashboard.';
            }
            if ($finalStatus === 'refunded') {
                $bodyMsg .= ' ₦' . number_format((float)$row['customer_price'], 2) . ' has been refunded to your wallet.';
            }
            if ($remarks !== '') {
                $bodyMsg .= " Remarks: {$remarks}";
            }
            $this->notifyCustomer(
                (string)$row['user_id'],
                $title,
                $bodyMsg,
                $finalStatus === 'completed' ? 'success' : ($finalStatus === 'query_required' || $finalStatus === 'refunded' ? 'warning' : 'info'),
                (string)$row['order_number'],
                [
                    'order_number' => $row['order_number'],
                    'status' => $finalStatus,
                    'service_name' => $row['service_name'],
                    'record_id' => $id,
                    'record' => $fresh,
                    'document_id' => $fresh['result_document_id'] ?? ($docAudit['document_id'] ?? null),
                    'document_version' => $docAudit['version_number'] ?? null,
                    'event_key' => $finalStatus === 'completed'
                        ? "application_completed:enrolment:{$id}"
                        : "admin_update:enrolment:{$id}:{$finalStatus}:" . substr(hash('sha256', $remarks), 0, 12),
                ]
            );
        }

        try {
            $refEngine = new ReferralEngineService($this->db);
            $srcRef = (string)($row['payment_reference'] ?: $row['order_number']);
            if ($finalStatus === 'completed' && $prevStatus !== 'completed') {
                $refEngine->recordQualifyingTransaction([
                    'user_id' => (string)$row['user_id'],
                    'service_category' => 'enrolment',
                    'service_key' => (string)$row['service_key'],
                    'source_reference' => $srcRef,
                    'gross_amount' => (float)($fresh['customer_price'] ?? $row['customer_price']),
                    'wholesale_cost' => (float)($fresh['provider_cost'] ?? $row['provider_cost'] ?? 0),
                    'gateway_fee' => 0.0,
                ]);
            } elseif (in_array($finalStatus, ['refunded', 'rejected', 'failed'], true)) {
                $refEngine->reverseRewardsForSource($srcRef, 'Enrolment order marked ' . $finalStatus . ' by admin', (string)$admin['id']);
            }
        } catch (Throwable) {
        }

        if (!empty($fresh['payment_reference']) || !empty($row['payment_reference'])) {
            try {
                (new AdminOpsWalletService($this->db))->syncParentStatusForReference((string)($fresh['payment_reference'] ?? $row['payment_reference']));
            } catch (Throwable) {
            }
        }

        try {
            \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('enrolment_orders', (string)$id);
        } catch (Throwable) {
        }

        Response::success([
            'order' => $fresh ? $this->formatOrderRow($fresh, true) : null,
            'refund' => $refundRes,
        ], 'Enrolment order updated successfully.');
    }

    /**
     * POST /api/admin/enrolments/:id/retry-result
     */
    public function adminRetryResultFetch(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT eo.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM enrolment_orders eo
             LEFT JOIN users u ON u.id = eo.user_id
             WHERE eo.id = :id1 OR eo.order_number = :id2 LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Enrolment order not found.');
        }
        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            Response::error('Manual processing orders receive PDF results from processing staff rather than upstream provider fetch.', 422);
        }

        $sync = $this->syncProviderStatusForRow($row, (string)$admin['id']);
        $fresh = $this->db->fetchOne(
            'SELECT eo.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM enrolment_orders eo
             LEFT JOIN users u ON u.id = eo.user_id
             WHERE eo.id = :id LIMIT 1',
            ['id' => $row['id']]
        ) ?: $sync['row'];

        if (empty($row['result_document_id']) && !empty($fresh['result_document_id']) && ($fresh['status'] ?? '') === 'completed') {
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Result Ready",
                "Your official result document for {$row['service_name']} ({$row['order_number']}) is now available to preview and download in your dashboard.",
                'success',
                (string)$row['order_number'],
                [
                    'event' => 'result_available',
                    'order_number' => $row['order_number'],
                    'status' => 'completed',
                    'service_name' => $row['service_name'],
                    'record_id' => $fresh['id'],
                    'record' => $fresh,
                    'document_id' => $fresh['result_document_id'],
                    'require_released_document' => true,
                ]
            );
        }

        FootprintService::record([
            'user_id' => $admin['id'],
            'user_email' => $admin['email'] ?? null,
            'user_name' => $admin['full_name'] ?? null,
            'category' => 'admin',
            'action' => 'ADMIN_ENROLMENT_RESULT_RETRY',
            'service_type' => $row['service_key'],
            'reference' => $row['order_number'],
            'status' => !empty($fresh['result_document_id']) ? 'successful' : 'processing',
            'metadata' => [
                'has_result_document' => !empty($fresh['result_document_id']),
                'result_retrieval_status' => $fresh['result_retrieval_status'] ?? null,
            ],
        ]);

        Response::success([
            'updated' => $sync['updated'],
            'order' => $this->formatOrderRow($fresh, true),
        ], !empty($fresh['result_document_id'])
            ? 'Provider result document retrieved and saved securely.'
            : ($sync['message'] ?? 'Provider checked; no result document attached upstream yet.'));
    }

    /**
     * POST /api/admin/enrolments/:id/result-document
     */
    public function adminUploadResultDocument(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT * FROM enrolment_orders WHERE id = :id1 OR order_number = :id2 LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Enrolment order not found.');
        }

        $isManualOrder = FulfilmentRouterService::isInternalManualOrder($row);
        if ($isManualOrder) {
            if (!Auth::hasPermission($admin, 'manual_fulfilment.upload_result')) {
                Response::forbidden('Access denied. Missing required manual_fulfilment.upload_result permission.');
            }
            if (!Auth::canAccessManualRecord($admin, $row)) {
                Response::forbidden('You are not authorized to upload a result for this manual order.');
            }
            SchemaSync::syncManualFulfilmentPhase5Schema($this->db);
        } elseif (!Auth::hasPermission($admin, 'services')) {
            Response::forbidden('Access denied. Missing required services permission.');
        }

        if ($isManualOrder && in_array(strtolower(trim((string)($row['status'] ?? ''))), ['completed', 'rejected', 'refunded', 'cancelled'], true)) {
            Response::error('Cannot upload result documents for completed, rejected, refunded, or cancelled manual orders.', 422);
        }

        $file = $_FILES['file'] ?? $_FILES['result_pdf'] ?? [];
        $trackingId = trim((string)($request->input('tracking_id', '')));
        $remarks = trim((string)($request->input('provider_remarks', '')));
        $markCompleted = !$isManualOrder && in_array((string)$request->input('mark_completed', '1'), ['1', 'true', 'yes'], true);
        $notifyCustomerFlag = !$isManualOrder && in_array((string)$request->input('notify_customer', '1'), ['1', 'true', 'yes'], true);

        $doc = ResultDocumentService::storeAdminUploadedResultDocument(
            $this->db,
            'enrolment',
            $row,
            $file,
            (string)$admin['id'],
            $trackingId !== '' ? $trackingId : null,
            true
        );

        $prevStatus = (string)$row['status'];
        $docAudit = [];
        if ($isManualOrder) {
            $this->db->execute(
                'UPDATE enrolment_orders
                 SET result_verification_status = "pending_verification",
                     result_verified_by = NULL,
                     result_verified_at = NULL,
                     result_verification_notes = NULL,
                     awaiting_admin_review = 1,
                     provider_remarks = COALESCE(NULLIF(:prem, ""), provider_remarks),
                     updated_at = NOW()
                 WHERE id = :id',
                ['prem' => $remarks, 'id' => $row['id']]
            );
        } elseif ($markCompleted && $prevStatus !== 'refunded') {
            $uploadTx = $this->db->withTransaction(function (Database $db) use ($row, $admin, $remarks) {
                $locked = $db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $row['id']]);
                if (!$locked) {
                    return ['error' => 'Enrolment order not found.', 'code' => 404];
                }
                if (($locked['status'] ?? '') === 'refunded') {
                    return ['error' => 'Refunded orders cannot be marked completed.', 'code' => 422];
                }
                $gate = ResultDocumentService::validateAndReleaseForCompletion($db, 'enrolment', $locked, $admin, [
                    'is_manual' => false,
                    'auto_verify_non_manual' => true,
                ]);
                if (empty($gate['ok'])) {
                    return [
                        'error' => (string)($gate['error'] ?? 'Uploaded document failed completion gate validation.'),
                        'code' => (int)($gate['code'] ?? 422),
                    ];
                }
                $db->execute(
                    'UPDATE enrolment_orders
                     SET status = "completed",
                         provider_remarks = COALESCE(NULLIF(:prem, ""), provider_remarks),
                         reviewed_by = :rby,
                         reviewed_at = NOW(),
                         completed_at = COALESCE(completed_at, NOW()),
                         updated_at = NOW()
                     WHERE id = :id AND status != "refunded"',
                    [
                        'prem' => $remarks,
                        'rby' => $admin['full_name'] ?? $admin['email'] ?? $admin['id'],
                        'id' => $row['id'],
                    ]
                );
                return ['ok' => true, 'audit' => $gate['audit'] ?? []];
            });
            if (empty($uploadTx['ok'])) {
                Response::error((string)($uploadTx['error'] ?? 'Unable to release uploaded result document.'), (int)($uploadTx['code'] ?? 422));
            }
            $docAudit = is_array($uploadTx['audit'] ?? null) ? $uploadTx['audit'] : [];
        } elseif ($remarks !== '') {
            $this->db->execute(
                'UPDATE enrolment_orders SET provider_remarks = :prem, updated_at = NOW() WHERE id = :id',
                ['prem' => $remarks, 'id' => $row['id']]
            );
        }

        $fresh = $this->db->fetchOne(
            'SELECT eo.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM enrolment_orders eo
             LEFT JOIN users u ON u.id = eo.user_id
             WHERE eo.id = :id LIMIT 1',
            ['id' => $row['id']]
        ) ?: $row;

        $this->appendStatusHistory(
            (string)$row['id'],
            $prevStatus,
            (string)($fresh['status'] ?? $prevStatus),
            'admin',
            (string)$admin['id'],
            $remarks !== '' ? $remarks : 'Official result document uploaded by administrator',
            !$isManualOrder
        );

        FootprintService::record([
            'user_id' => $admin['id'],
            'user_email' => $admin['email'] ?? null,
            'user_name' => $admin['full_name'] ?? null,
            'category' => 'admin',
            'action' => 'ADMIN_ENROLMENT_RESULT_UPLOADED',
            'service_type' => $row['service_key'],
            'reference' => $row['order_number'],
            'status' => 'successful',
            'metadata' => [
                'document_id' => $doc['id'],
                'document_version' => $doc['version_number'] ?? ($docAudit['version_number'] ?? null),
                'sha256_hash' => $doc['sha256_hash'] ?? ($docAudit['sha256_hash'] ?? null),
                'document_source' => 'admin_uploaded',
                'is_provider_issued' => false,
                'tracking_id' => $trackingId !== '' ? $trackingId : null,
            ],
        ]);
        $this->recordAudit($admin, 'ADMIN_ENROLMENT_RESULT_UPLOADED', [
            'order_id' => $row['id'],
            'order_number' => $row['order_number'],
            'document_id' => $doc['id'],
            'document_version' => $doc['version_number'] ?? ($docAudit['version_number'] ?? null),
            'sha256_hash' => $doc['sha256_hash'] ?? ($docAudit['sha256_hash'] ?? null),
            'mark_completed' => $markCompleted,
            'released_at' => $docAudit['released_at'] ?? null,
        ], $request);

        if (!$isManualOrder && $notifyCustomerFlag && (($fresh['status'] ?? '') === 'completed')) {
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Result Ready",
                "Your official result document for {$row['service_name']} ({$row['order_number']}) is now available to preview and download in your dashboard.",
                'success',
                (string)$row['order_number'],
                [
                    'event' => 'result_available',
                    'order_number' => $row['order_number'],
                    'status' => $fresh['status'],
                    'service_name' => $row['service_name'],
                    'record_id' => $row['id'],
                    'record' => $fresh,
                    'document_id' => $doc['id'],
                    'document_version' => $doc['version_number'] ?? ($docAudit['version_number'] ?? null),
                    'require_released_document' => true,
                    'event_key' => "result_available:enrolment:{$row['id']}:" . ($doc['id'] ?? ''),
                ]
            );
        }

        Response::success([
            'order' => $this->formatOrderRow($fresh, true),
        ], 'Official result document uploaded (Admin-Uploaded) and linked to order.');
    }

    /**
     * GET /api/admin/enrolments/services
     */
    public function adminServices(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        SchemaSync::syncEnrolmentCatalog($this->db);

        $rows = $this->db->fetchAll(
            'SELECT s.*, c.code as category_code
             FROM service_catalogue s
             JOIN service_categories c ON c.id = s.category_id
             WHERE c.code = "enrolment"
               AND s.service_key IN ("bvn_enroll_adult", "bvn_enroll_child")
             ORDER BY s.selling_price DESC, s.name ASC'
        );

        $samplesByService = $this->fetchSamplesByService(null, false);
        $services = [];
        foreach ($rows as $row) {
            $sk = (string)$row['service_key'];
            $services[] = $this->formatServiceRow($row, true, $samplesByService[$sk] ?? []);
        }

        Response::success([
            'services' => $services,
            'unverified_services' => $this->getUnverifiedServiceNotices(),
        ]);
    }

    /**
     * PUT /api/admin/enrolments/services/:key
     */
    public function adminUpdateService(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'services');
        SchemaSync::syncEnrolmentCatalog($this->db);

        $key = trim((string)($params['key'] ?? ''));
        if (!in_array($key, self::VERIFIED_SERVICE_KEYS, true)) {
            Response::error('Only verified NIN Enrolment services can be configured and enabled here.', 422);
        }
        $body = $request->getBody();

        $existing = $this->db->fetchOne(
            'SELECT s.*, c.code as category_code
             FROM service_catalogue s
             JOIN service_categories c ON c.id = s.category_id
             WHERE s.service_key = :sk AND c.code = "enrolment"
             LIMIT 1',
            ['sk' => $key]
        );
        if (!$existing) {
            Response::notFound('Enrolment service not found.');
        }

        $updates = [];
        $dbParams = ['id' => $existing['id']];

        if (isset($body['name']) && trim((string)$body['name']) !== '') {
            $cleanName = trim((string)$body['name']);
            if (stripos($cleanName, 'bvn') !== false) {
                Response::error('Verified endpoints bvn_enroll_adult and bvn_enroll_child are NIN Enrolment services and cannot be renamed as BVN Enrolment.', 422);
            }
            $updates[] = 'name = :nm';
            $dbParams['nm'] = $cleanName;
        }
        if (array_key_exists('description', $body)) {
            $updates[] = 'description = :desc';
            $dbParams['desc'] = trim((string)$body['description']);
        }
        if (isset($body['selling_price']) || isset($body['price'])) {
            $price = isset($body['selling_price']) ? (float)$body['selling_price'] : (float)$body['price'];
            $updates[] = 'selling_price = :sp';
            $dbParams['sp'] = max(0.0, $price);
        }
        $isManual = strtolower((string)($existing['fulfilment_mode'] ?? '')) === 'internal_manual'
            || strtolower((string)($existing['provider_id'] ?? '')) === 'hambak_manual';

        foreach (['fulfilment_mode', 'internal_manual_eligible', 'sla_hours', 'provider_schema_verified'] as $protectedField) {
            if (array_key_exists($protectedField, $body)) {
                $incomingVal = is_bool($body[$protectedField]) ? ($body[$protectedField] ? '1' : '0') : trim((string)$body[$protectedField]);
                $existingVal = is_bool($existing[$protectedField] ?? null) ? (!empty($existing[$protectedField]) ? '1' : '0') : trim((string)($existing[$protectedField] ?? ''));
                if ($incomingVal !== '' && $incomingVal !== $existingVal) {
                    Response::error('Protected routing field (' . $protectedField . ') must be configured through the Unified Service Routing panel.', 422);
                }
            }
        }

        if (isset($body['wholesale_cost'])) {
            $reqWholesale = max(0.0, (float)$body['wholesale_cost']);
            if ($isManual) {
                if (abs($reqWholesale - (float)$existing['wholesale_cost']) >= 0.01) {
                    Response::error('External wholesale_cost cannot be overwritten on an internal_manual service.', 422);
                }
            } else {
                $updates[] = 'wholesale_cost = :wc';
                $dbParams['wc'] = $reqWholesale;
            }
        }
        if (isset($body['internal_fulfilment_cost'])) {
            $updates[] = 'internal_fulfilment_cost = :ifc';
            $dbParams['ifc'] = max(0.0, (float)$body['internal_fulfilment_cost']);
        }
        if (isset($body['is_active']) || isset($body['enabled'])) {
            $active = isset($body['is_active']) ? (bool)$body['is_active'] : (bool)$body['enabled'];
            $updates[] = 'is_active = :act';
            $dbParams['act'] = $active ? 1 : 0;
        }
        if (array_key_exists('manual_label', $body)) {
            $updates[] = 'manual_label = :ml';
            $dbParams['ml'] = trim((string)$body['manual_label']) ?: 'Manual Processing';
        }
        if (array_key_exists('estimated_turnaround', $body)) {
            $updates[] = 'estimated_turnaround = :eta';
            $dbParams['eta'] = trim((string)$body['estimated_turnaround']);
        }
        if (array_key_exists('supported_notes', $body)) {
            $updates[] = 'supported_notes = :notes';
            $dbParams['notes'] = trim((string)$body['supported_notes']);
        }
        $providerChanged = false;
        $newProviderLower = strtolower(trim((string)($existing['provider_id'] ?? '')));
        if (array_key_exists('provider_id', $body) && trim((string)$body['provider_id']) !== '') {
            $reqProvRaw = trim((string)$body['provider_id']);
            $reqProv = strtolower($reqProvRaw);
            $existingProv = strtolower(trim((string)($existing['provider_id'] ?? '')));
            if ($reqProv !== $existingProv) {
                if ($isManual || in_array($reqProv, ['hambak_manual', 'internal_manual'], true)) {
                    Response::error('Fulfilment mode and HAMBAK MANUAL routing must be configured through the Unified Service Routing panel.', 422);
                }
                if ($reqProv === 'veripine') {
                    Response::error('Veripine does not support NIN enrolment services.', 422);
                }
                if ($reqProv === 'thegreendome' && !FulfilmentRouterService::isSupportedByTheGreenDome($key, 'enrolment')) {
                    Response::error("TheGreenDome does not support service '{$key}'.", 422);
                }
                $providerChanged = true;
                $newProviderLower = $reqProv;
                $updates[] = 'provider_id = :pid';
                $dbParams['pid'] = $reqProvRaw;
            }
        }

        $existingEp = trim((string)($existing['endpoint'] ?? ''));
        $submittedEp = array_key_exists('endpoint', $body) ? trim((string)$body['endpoint']) : '';
        $epExplicitlyChanged = $submittedEp !== '' && $submittedEp !== $existingEp;
        $wholesaleExplicitlyChanged = array_key_exists('wholesale_cost', $body)
            && abs((float)$body['wholesale_cost'] - (float)($existing['wholesale_cost'] ?? 0)) >= 0.01;

        if ($epExplicitlyChanged) {
            if ($isManual) {
                Response::error('External provider endpoint cannot be modified on an internal_manual service.', 422);
            }
            $updates[] = 'endpoint = :ep';
            $dbParams['ep'] = $submittedEp;
        }

        if ($providerChanged) {
            try {
                $mapRow = $this->db->fetchOne(
                    'SELECT provider_endpoint, wholesale_cost FROM provider_service_mappings WHERE LOWER(provider_id) = :pid AND service_key = :sk LIMIT 1',
                    ['pid' => $newProviderLower, 'sk' => $key]
                );
                if ($mapRow) {
                    if (!$epExplicitlyChanged && !empty($mapRow['provider_endpoint'])) {
                        $updates = array_values(array_filter($updates, static fn($u) => !str_starts_with($u, 'endpoint =')));
                        $updates[] = 'endpoint = :ep';
                        $dbParams['ep'] = (string)$mapRow['provider_endpoint'];
                    }
                    if (!$wholesaleExplicitlyChanged && isset($mapRow['wholesale_cost']) && (float)$mapRow['wholesale_cost'] >= 0) {
                        $updates = array_values(array_filter($updates, static fn($u) => !str_starts_with($u, 'wholesale_cost =')));
                        $updates[] = 'wholesale_cost = :wc';
                        $dbParams['wc'] = (float)$mapRow['wholesale_cost'];
                    }
                }
            } catch (Throwable) {
            }
        }
        if (isset($body['required_fields']) && is_array($body['required_fields'])) {
            $cleanReqFields = [];
            foreach ($body['required_fields'] as $rf) {
                $s = trim((string)$rf);
                if ($s !== '') {
                    $cleanReqFields[] = $s;
                }
            }
            $updates[] = 'required_fields = :rf';
            $dbParams['rf'] = json_encode(array_values(array_unique($cleanReqFields)));
        }
        if (isset($body['required_documents']) && is_array($body['required_documents'])) {
            $normalizedDocs = $this->normalizeRequiredDocuments($body['required_documents'], true);
            $updates[] = 'required_documents = :rdoc';
            $dbParams['rdoc'] = json_encode($normalizedDocs);
        }
        if (isset($body['form_schema']) && is_array($body['form_schema'])) {
            $normalizedSchema = $this->normalizeFormSchema($body['form_schema'], true);
            $updates[] = 'form_schema = :fsc';
            $dbParams['fsc'] = json_encode($normalizedSchema);
        }

        $targetSelling = isset($dbParams['sp']) ? (float)$dbParams['sp'] : (float)$existing['selling_price'];
        $targetWholesale = isset($dbParams['wc']) ? (float)$dbParams['wc'] : (float)$existing['wholesale_cost'];
        $targetInternalCost = isset($dbParams['ifc']) ? (float)$dbParams['ifc'] : (float)($existing['internal_fulfilment_cost'] ?? 0);
        $costFloor = $isManual ? $targetInternalCost : $targetWholesale;
        $costLabel = $isManual ? 'internal fulfilment cost' : 'wholesale cost';

        if ($targetSelling < $costFloor) {
            Response::error(
                'Customer selling price (₦' . number_format($targetSelling, 2) . ') cannot be lower than ' . $costLabel . ' (₦' . number_format($costFloor, 2) . ').',
                422
            );
        }

        if (!empty($updates)) {
            $updates[] = 'updated_at = NOW()';
            $this->db->execute('UPDATE service_catalogue SET ' . implode(', ', $updates) . ' WHERE id = :id', $dbParams);
        }

        $fresh = $this->db->fetchOne(
            'SELECT s.*, c.code as category_code FROM service_catalogue s JOIN service_categories c ON c.id = s.category_id WHERE s.id = :id LIMIT 1',
            ['id' => $existing['id']]
        );
        $samples = $this->fetchSamplesByService($key, false);

        if ($fresh) {
            $freshIsManual = strtolower((string)($fresh['fulfilment_mode'] ?? '')) === 'internal_manual'
                || strtolower((string)($fresh['provider_id'] ?? '')) === 'hambak_manual';
            if (!$freshIsManual) {
                SchemaSync::syncProviderServiceMapping(
                    $this->db,
                    (string)($fresh['provider_id'] ?? '2sureverify'),
                    $key,
                    (string)($fresh['endpoint'] ?? ''),
                    (float)($fresh['wholesale_cost'] ?? 0),
                    !empty($fresh['is_active']) ? 1 : 0
                );
            }
        }

        FootprintService::record([
            'user_id' => $admin['id'],
            'user_email' => $admin['email'] ?? null,
            'user_name' => $admin['full_name'] ?? null,
            'category' => 'admin',
            'action' => 'ADMIN_ENROLMENT_SERVICE_UPDATED',
            'service_type' => $key,
            'reference' => $key,
            'status' => 'successful',
        ]);
        $this->recordAudit($admin, 'ADMIN_ENROLMENT_SERVICE_UPDATED', [
            'service_key' => $key,
            'selling_price' => $targetSelling,
            'wholesale_cost' => $targetWholesale,
            'internal_fulfilment_cost' => $targetInternalCost,
            'fulfilment_mode' => $fresh['fulfilment_mode'] ?? null,
            'is_active' => $fresh ? (bool)$fresh['is_active'] : null,
        ], $request);

        Response::success([
            'service' => $fresh ? $this->formatServiceRow($fresh, true, $samples) : null,
        ], 'Enrolment service configuration saved.');
    }

    /**
     * POST /api/admin/enrolments/services/:key/sample
     */
    public function adminUploadSample(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'services');
        SchemaSync::syncEnrolmentCatalog($this->db);

        $key = trim((string)($params['key'] ?? ''));
        if (!in_array($key, self::VERIFIED_SERVICE_KEYS, true)) {
            Response::error('Invalid enrolment service key.', 422);
        }

        if (!isset($_FILES['file']) || ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            Response::error('Please choose a sample document file (JPG, PNG, WEBP, or PDF).', 422);
        }

        $title = trim((string)$request->input('title', ''));
        $description = trim((string)$request->input('description', ''));

        try {
            $sample = ResultDocumentService::storeEnrolmentSampleFile(
                $this->db,
                $_FILES['file'],
                $key,
                $title,
                $description,
                (string)$admin['id']
            );
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (Throwable $e) {
            Security::logPrivateError('EnrolmentSampleUpload', $e, ['service_key' => $key, 'admin_id' => $admin['id']]);
            Response::error('Failed to store sample document securely.', 500);
        }

        $sampleId = (string)$sample['id'];
        FootprintService::record([
            'user_id' => $admin['id'],
            'user_email' => $admin['email'] ?? null,
            'user_name' => $admin['full_name'] ?? null,
            'category' => 'admin',
            'action' => 'ADMIN_ENROLMENT_SAMPLE_UPLOADED',
            'service_type' => $key,
            'reference' => $sampleId,
            'status' => 'successful',
        ]);
        ResultDocumentService::recordDocumentAudit($this->db, $admin, 'ADMIN_ENROLMENT_SAMPLE_UPLOADED', [
            'sample_id' => $sampleId,
            'service_key' => $key,
            'file_size' => $sample['file_size'],
        ], $request->getIp());

        Response::success(['sample' => $sample], 'Sample guide document uploaded.');
    }

    /**
     * DELETE /api/admin/enrolments/samples/:id
     */
    public function adminDeleteSample(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $id = trim((string)($params['id'] ?? ''));

        $sample = $this->db->fetchOne('SELECT * FROM enrolment_sample_documents WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$sample) {
            Response::notFound('Sample document not found.');
        }

        $resolved = ResultDocumentService::resolveStoredFilePath(['file_path' => (string)($sample['file_path'] ?? '')]);
        if ($resolved !== null && is_file($resolved['path'])) {
            @unlink($resolved['path']);
        }

        $this->db->execute('DELETE FROM enrolment_sample_documents WHERE id = :id', ['id' => $id]);

        FootprintService::record([
            'user_id' => $admin['id'],
            'user_email' => $admin['email'] ?? null,
            'user_name' => $admin['full_name'] ?? null,
            'category' => 'admin',
            'action' => 'ADMIN_ENROLMENT_SAMPLE_DELETED',
            'service_type' => $sample['service_key'] ?? 'enrolment',
            'reference' => $id,
            'status' => 'successful',
        ]);

        Response::success(['deleted' => true], 'Sample document removed.');
    }

    /**
     * POST /api/admin/enrolments/sync-catalog
     * Syncs live wholesale provider prices from 2SureVerify /api/v1/services.php.
     */
    public function adminSyncCatalog(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        SchemaSync::syncEnrolmentCatalog($this->db, true);

        $adapter = new TwoSureVerifyAdapter();
        if (!$adapter->hasCredentials()) {
            Response::error('2SureVerify API key is not configured on this server. Local enrolment schema verified, but live provider costs require API credentials.', 503);
        }

        $updatedServices = 0;
        $srvRes = $adapter->getServicesCatalog();
        $list = $srvRes['data'] ?? $srvRes['services'] ?? [];
        if (is_array($list) && !empty($list['services']) && is_array($list['services'])) {
            $list = $list['services'];
        }

        if (!empty($srvRes['success']) && is_array($list)) {
            $localRows = $this->db->fetchAll(
                'SELECT s.id, s.service_key, s.endpoint, s.provider_id, s.wholesale_cost, s.is_active,
                        COALESCE(s.fulfilment_mode, "provider_async") AS fulfilment_mode
                 FROM service_catalogue s
                 JOIN service_categories c ON c.id = s.category_id
                 WHERE c.code = "enrolment"
                   AND s.service_key IN ("bvn_enroll_adult", "bvn_enroll_child")'
            );
            $psmRows = $this->db->fetchAll(
                'SELECT id, service_key, provider_endpoint, wholesale_cost
                 FROM provider_service_mappings
                 WHERE LOWER(provider_id) = "2sureverify"'
            );
            $psmBySk = [];
            foreach ($psmRows as $pm) {
                $psmBySk[strtolower((string)$pm['service_key'])] = $pm;
            }

            foreach ($localRows as $lr) {
                $sk = (string)$lr['service_key'];
                $skLower = strtolower($sk);
                $curPid = strtolower(trim((string)($lr['provider_id'] ?? '')));
                $curMode = strtolower(trim((string)($lr['fulfilment_mode'] ?? 'provider_async')));
                $psm = $psmBySk[$skLower] ?? null;

                $matchEp = $psm && !empty($psm['provider_endpoint'])
                    ? (string)$psm['provider_endpoint']
                    : ($curPid === '2sureverify' ? (string)($lr['endpoint'] ?? '') : '');

                $matched = TwoSureVerifyAdapter::matchCatalogEntry($sk, $matchEp, $list);
                if (!$matched) {
                    continue;
                }

                $newWc = (float)$matched['price'];
                $newEp = (string)$matched['endpoint'];

                if ($psm) {
                    $curMapWc = (float)($psm['wholesale_cost'] ?? 0);
                    $curMapEp = trim((string)($psm['provider_endpoint'] ?? ''));
                    if (abs($curMapWc - $newWc) >= 0.01 || ($newEp !== '' && $curMapEp !== $newEp)) {
                        $this->db->execute(
                            'UPDATE provider_service_mappings
                             SET wholesale_cost = :wc,
                                 provider_endpoint = COALESCE(NULLIF(:ep, ""), provider_endpoint)
                             WHERE id = :id',
                            ['wc' => $newWc, 'ep' => $newEp, 'id' => $psm['id']]
                        );
                        $updatedServices++;
                    }
                } else {
                    SchemaSync::syncProviderServiceMapping(
                        $this->db,
                        '2sureverify',
                        $sk,
                        $newEp !== '' ? $newEp : (string)($lr['endpoint'] ?? ''),
                        $newWc,
                        !empty($lr['is_active']) ? 1 : 0
                    );
                    $updatedServices++;
                }

                if ($curPid === '2sureverify' && $curMode !== 'internal_manual') {
                    $curCatWc = (float)($lr['wholesale_cost'] ?? 0);
                    if (abs($curCatWc - $newWc) >= 0.01) {
                        $this->db->execute(
                            'UPDATE service_catalogue
                             SET wholesale_cost = :wc, updated_at = NOW()
                             WHERE id = :id
                               AND LOWER(COALESCE(provider_id, "")) = "2sureverify"
                               AND COALESCE(fulfilment_mode, "provider_async") <> "internal_manual"',
                            ['wc' => $newWc, 'id' => $lr['id']]
                        );
                        $updatedServices++;
                    }
                }
            }
        }

        FootprintService::record([
            'user_id' => $admin['id'],
            'user_email' => $admin['email'] ?? null,
            'user_name' => $admin['full_name'] ?? null,
            'category' => 'admin',
            'action' => 'ADMIN_ENROLMENT_CATALOG_SYNCED',
            'service_type' => 'enrolment',
            'reference' => 'ENR_SYNC_' . date('YmdHis'),
            'status' => 'successful',
            'metadata' => ['updated_services' => $updatedServices],
        ]);

        Response::success([
            'updated_services' => $updatedServices,
        ], "Synchronized {$updatedServices} NIN Enrolment wholesale provider costs.");
    }

    /**
     * GET /api/admin/enrolments/staff
     */
    public function adminStaffList(Request $request): void
    {
        Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $rows = $this->db->fetchAll(
            'SELECT id, full_name, email, role FROM users WHERE role IN ("support", "staff", "manager", "admin", "superadmin") AND status = "active" ORDER BY full_name ASC'
        );
        Response::success(['staff' => $rows ?: []]);
    }

    /**
     * POST /api/admin/enrolments/:id/assign
     */
    public function adminAssign(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $row = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id1 OR order_number = :id2 LIMIT 1', ['id1' => $id, 'id2' => $id]);
        if (!$row) {
            Response::notFound('Enrolment order not found.');
        }
        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            if (!Auth::hasPermission($admin, 'manual_fulfilment.assign')) {
                Response::forbidden('Access denied. Missing required manual_fulfilment.assign permission.');
            }
            $prevAssignee = trim((string)($row['assigned_to'] ?? $row['claimed_by'] ?? ''));
            $reqAssignee = trim((string)($body['staff_id'] ?? $body['assigned_to'] ?? ''));
            if ($prevAssignee !== '' && $prevAssignee !== $reqAssignee && !Auth::isManualFulfilmentSupervisor($admin)) {
                Response::forbidden('Only a supervisor or manager can reassign an already-assigned manual order.');
            }
        }

        $staffId = trim((string)($body['staff_id'] ?? $body['assigned_to'] ?? ''));
        $staffName = null;
        if ($staffId !== '') {
            $staffRow = $this->db->fetchOne(
                'SELECT id, full_name, email FROM users WHERE id = :sid AND role IN ("support", "staff", "manager", "admin", "superadmin") AND status = "active" LIMIT 1',
                ['sid' => $staffId]
            );
            if (!$staffRow) {
                Response::error('Selected staff assignee was not found or is inactive.', 422);
            }
            $staffName = (string)($staffRow['full_name'] ?: $staffRow['email']);
        }

        $prevStatus = (string)$row['status'];
        $transitionToAssigned = ($staffId !== '') && in_array($prevStatus, ['pending', 'under_review'], true) && (!array_key_exists('set_assigned_status', $body) || (bool)$body['set_assigned_status']);
        $newStatus = $transitionToAssigned ? 'assigned' : $prevStatus;

        $this->db->execute(
            'UPDATE enrolment_orders
             SET assigned_to = :ato,
                 assigned_staff_name = :aname,
                 assigned_at = CASE WHEN :ato2 IS NOT NULL THEN NOW() ELSE NULL END,
                 status = :st,
                 updated_at = NOW()
             WHERE id = :id',
            [
                'ato' => $staffId !== '' ? $staffId : null,
                'aname' => $staffName,
                'ato2' => $staffId !== '' ? $staffId : null,
                'st' => $newStatus,
                'id' => $row['id'],
            ]
        );

        $this->appendStatusHistory((string)$row['id'], $prevStatus, $newStatus, 'admin', (string)$admin['id'], $staffId !== '' ? "Assigned to {$staffName}" : 'Staff assignment cleared', false);
        $this->recordAudit($admin, 'ADMIN_ENROLMENT_ASSIGNED', [
            'order_id' => $row['id'],
            'order_number' => $row['order_number'],
            'assigned_to' => $staffId !== '' ? $staffId : null,
            'assigned_staff_name' => $staffName,
        ], $request);

        $fresh = $this->db->fetchOne(
            'SELECT eo.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM enrolment_orders eo LEFT JOIN users u ON u.id = eo.user_id WHERE eo.id = :id LIMIT 1',
            ['id' => $row['id']]
        );
        Response::success(['order' => $fresh ? $this->formatOrderRow($fresh, true) : null], $staffId !== '' ? "Assigned to {$staffName}." : 'Assignment cleared.');
    }

    /**
     * POST /api/admin/enrolments/:id/checklist
     */
    public function adminUpdateChecklist(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $row = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id1 OR order_number = :id2 LIMIT 1', ['id1' => $id, 'id2' => $id]);
        if (!$row) {
            Response::notFound('Enrolment order not found.');
        }
        if (!Auth::canAccessManualRecord($admin, $row)) {
            Response::forbidden('You are not authorized to update this order checklist.');
        }
        if (FulfilmentRouterService::isInternalManualOrder($row) && !Auth::hasPermission($admin, 'manual_fulfilment.process')) {
            Response::forbidden('Access denied. Missing required manual_fulfilment.process permission.');
        }

        $rawChecklist = $body['checklist'] ?? [];
        if (!is_array($rawChecklist)) {
            Response::error('Invalid document checklist payload.', 422);
        }

        $normalized = [];
        $reviewerLabel = (string)($admin['full_name'] ?? $admin['email'] ?? $admin['id']);
        $now = date('Y-m-d H:i:s');
        $allowedStates = ['pending', 'verified', 'rejected', 'needs_reupload'];

        foreach ($rawChecklist as $docKey => $entry) {
            $k = preg_replace('/[^A-Za-z0-9_\-]/', '', (string)$docKey) ?? '';
            if ($k === '' || !is_array($entry)) {
                continue;
            }
            $st = strtolower(trim((string)($entry['status'] ?? 'pending')));
            if (!in_array($st, $allowedStates, true)) {
                $st = 'pending';
            }
            $normalized[$k] = [
                'status' => $st,
                'note' => trim((string)($entry['note'] ?? '')),
                'reviewed_by' => $reviewerLabel,
                'reviewed_at' => $now,
            ];
        }

        $this->db->execute(
            'UPDATE enrolment_orders SET document_review_checklist = :chk, reviewed_by = :rby, reviewed_at = NOW(), updated_at = NOW() WHERE id = :id',
            ['chk' => json_encode($normalized), 'rby' => $reviewerLabel, 'id' => $row['id']]
        );
        $this->recordAudit($admin, 'ADMIN_ENROLMENT_CHECKLIST_UPDATED', ['order_id' => $row['id'], 'order_number' => $row['order_number']], $request);

        $fresh = $this->db->fetchOne(
            'SELECT eo.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM enrolment_orders eo LEFT JOIN users u ON u.id = eo.user_id WHERE eo.id = :id LIMIT 1',
            ['id' => $row['id']]
        );
        Response::success(['order' => $fresh ? $this->formatOrderRow($fresh, true) : null], 'Enrolment document verification checklist saved.');
    }

    /**
     * POST /api/admin/enrolments/:id/review-info
     */
    public function adminReviewInfo(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $row = $this->db->fetchOne('SELECT * FROM enrolment_orders WHERE id = :id1 OR order_number = :id2 LIMIT 1', ['id1' => $id, 'id2' => $id]);
        if (!$row) {
            Response::notFound('Enrolment order not found.');
        }
        if (!Auth::canAccessManualRecord($admin, $row)) {
            Response::forbidden('You are not authorized to review clarifications for this order.');
        }
        if (FulfilmentRouterService::isInternalManualOrder($row) && !Auth::hasPermission($admin, 'manual_fulfilment.process')) {
            Response::forbidden('Access denied. Missing required manual_fulfilment.process permission.');
        }

        $decision = strtolower(trim((string)($body['decision'] ?? $body['action'] ?? '')));
        if (!in_array($decision, ['approve', 'request_more', 'reject'], true)) {
            Response::error('Invalid decision. Use approve, request_more, or reject.', 422);
        }

        $remarks = trim((string)($body['remarks'] ?? $body['requested_corrections'] ?? $body['note'] ?? ''));
        $prevStatus = (string)$row['status'];
        if (in_array($prevStatus, ['completed', 'refunded'], true)) {
            Response::error('Terminal enrolment order cannot be modified.', 422);
        }

        $submittedFields = $this->decodeJsonColumn($row['submitted_fields'] ?? null, []);
        $infoHistory = $this->decodeJsonColumn($row['additional_info_history'] ?? null, []);
        if (!empty($infoHistory)) {
            $lastIdx = count($infoHistory) - 1;
            $infoHistory[$lastIdx]['review_state'] = $decision === 'approve'
                ? 'approved'
                : ($decision === 'request_more' ? 'needs_more_correction' : 'rejected');
            $infoHistory[$lastIdx]['reviewed_at'] = date('Y-m-d H:i:s');
            if ($remarks !== '') {
                $infoHistory[$lastIdx]['admin_feedback'] = $remarks;
            }
        }

        $refundRes = null;
        if ($decision === 'approve') {
            $targetStatus = strtolower(trim((string)($body['next_status'] ?? 'processing')));
            if (!in_array($targetStatus, ['under_review', 'assigned', 'processing'], true)) {
                $targetStatus = 'processing';
            }
            $submittedFields['query_review_status'] = 'approved';
            $this->db->execute(
                'UPDATE enrolment_orders
                 SET status = :st, submitted_fields = :sf, additional_info_history = :aih, requested_corrections = NULL,
                     provider_remarks = COALESCE(NULLIF(:prem, ""), provider_remarks), reviewed_by = :rby, reviewed_at = NOW(), updated_at = NOW()
                 WHERE id = :id',
                [
                    'st' => $targetStatus,
                    'sf' => json_encode($submittedFields),
                    'aih' => json_encode($infoHistory),
                    'prem' => $remarks,
                    'rby' => $admin['full_name'] ?? $admin['email'] ?? $admin['id'],
                    'id' => $row['id'],
                ]
            );
            $this->appendStatusHistory((string)$row['id'], $prevStatus, $targetStatus, 'admin', (string)$admin['id'], $remarks ?: 'Clarification approved by administrator; resumed processing.', true);
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Clarification Approved",
                "Your additional information for {$row['order_number']} was approved and enrolment processing has resumed.",
                'success',
                (string)$row['order_number'],
                [
                    'event' => 'clarification_approved',
                    'status' => $targetStatus,
                    'service_name' => $row['service_name'],
                    'record_id' => $row['id'],
                    'event_key' => "clarification_approved:enrolment:{$row['id']}:" . count($infoHistory),
                ]
            );
        } elseif ($decision === 'request_more') {
            if ($remarks === '') {
                Response::error('Please specify what corrections or missing documents the customer must re-submit.', 422);
            }
            $submittedFields['query_review_status'] = 'awaiting_customer_response';
            $this->db->execute(
                'UPDATE enrolment_orders
                 SET status = "query_required", submitted_fields = :sf, additional_info_history = :aih, requested_corrections = :reqcorr,
                     provider_remarks = :prem, reviewed_by = :rby, reviewed_at = NOW(), updated_at = NOW()
                 WHERE id = :id',
                [
                    'sf' => json_encode($submittedFields),
                    'aih' => json_encode($infoHistory),
                    'reqcorr' => $remarks,
                    'prem' => $remarks,
                    'rby' => $admin['full_name'] ?? $admin['email'] ?? $admin['id'],
                    'id' => $row['id'],
                ]
            );
            $this->appendStatusHistory((string)$row['id'], $prevStatus, 'query_required', 'admin', (string)$admin['id'], 'Further correction requested: ' . $remarks, true);
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Correction Needed",
                "Further information is required for {$row['order_number']}: {$remarks}",
                'warning',
                (string)$row['order_number'],
                [
                    'event' => 'additional_info_required',
                    'status' => 'query_required',
                    'service_name' => $row['service_name'],
                    'record_id' => $row['id'],
                    'event_key' => "additional_info_required:enrolment:{$row['id']}:" . count($infoHistory) . ':' . substr(hash('sha256', $remarks), 0, 10),
                ]
            );
        } else {
            $rejectReason = $remarks ?: 'Clarification rejected by administrator';
            $refundRes = $this->issueSingleAtomicRefund((string)$row['id'], $rejectReason, (string)$admin['id'], 'refunded');
            $finalSt = !empty($refundRes['refunded']) ? 'refunded' : 'rejected';
            $submittedFields['query_review_status'] = 'rejected';
            $this->db->execute(
                'UPDATE enrolment_orders SET submitted_fields = :sf, additional_info_history = :aih WHERE id = :id',
                ['sf' => json_encode($submittedFields), 'aih' => json_encode($infoHistory), 'id' => $row['id']]
            );
            $this->appendStatusHistory((string)$row['id'], $prevStatus, $finalSt, 'admin', (string)$admin['id'], $rejectReason, true);
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Order Rejected",
                "Your order {$row['order_number']} was rejected ({$rejectReason})." . (!empty($refundRes['refunded']) ? ' Your wallet has been refunded.' : ''),
                'warning',
                (string)$row['order_number'],
                [
                    'event' => $finalSt === 'refunded' ? 'application_refunded' : 'application_rejected',
                    'status' => $finalSt,
                    'service_name' => $row['service_name'],
                    'record_id' => $row['id'],
                ]
            );
        }

        $this->recordAudit($admin, 'ADMIN_ENROLMENT_CLARIFICATION_REVIEWED', [
            'order_id' => $row['id'],
            'order_number' => $row['order_number'],
            'decision' => $decision,
            'remarks' => $remarks,
            'refunded' => !empty($refundRes['refunded']),
        ], $request);

        $fresh = $this->db->fetchOne(
            'SELECT eo.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM enrolment_orders eo LEFT JOIN users u ON u.id = eo.user_id WHERE eo.id = :id LIMIT 1',
            ['id' => $row['id']]
        );
        Response::success([
            'order' => $fresh ? $this->formatOrderRow($fresh, true) : null,
            'refund' => $refundRes,
        ], 'Clarification review recorded.');
    }
}
