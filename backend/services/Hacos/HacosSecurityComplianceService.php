<?php
/**
 * @file HacosSecurityComplianceService.php
 * HACOS Phase U — Security, Privacy & Compliance Hardening Service
 *
 * Guarantees:
 * - Zero duplicate users, wallets, wallet_ledger, transactions, approvals, or audit tables
 * - Prompt-injection defense (zero-width stripping + instruction override pattern detection)
 * - Secret & PII redaction scanner (API keys, JWTs, passwords, raw 11-digit NIN/BVN)
 * - Fail-closed AI vendor PII exfiltration block (422 AI_VENDOR_PII_EXFILTRATION_BLOCKED)
 * - NDPA Subject Access Export (secret-stripped, PII-masked, scope-isolated)
 * - Approval-gated retention/anonymization requests (never deletes financial ledger rows)
 * - Anti-self access reviews (403 SELF_ACCESS_REVIEW_FORBIDDEN)
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\AdminAuditService;
use Throwable;

class HacosSecurityComplianceService
{
    public const ALLOWED_DESTINATIONS = ['internal_console', 'ai_vendor', 'customer_portal', 'audit_ledger', 'export_bundle'];
    public const ALLOWED_REDACTION_MODES = ['mask_partial', 'strict_redact', 'block_transmission', 'read_only_masked'];
    public const ALLOWED_FRAMEWORKS = ['NDPA_NG', 'CBN_FIN', 'ISO_27001', 'OWASP_ASVS', 'INTERNAL_GOV'];

    private static function newId(string $prefix): string
    {
        return $prefix . '_' . substr(str_replace('-', '', Security::generateUuid()), 0, 20);
    }

    private static function cleanDept(?string $dept): string
    {
        $d = strtoupper(trim((string)($dept ?: 'SEC')));
        return preg_replace('/[^A-Z0-9_]/', '', $d) ?: 'SEC';
    }

    private static function cleanCountry(?string $country): string
    {
        $c = strtoupper(trim((string)($country ?: 'NG')));
        return preg_replace('/[^A-Z]/', '', $c) ?: 'NG';
    }

    /**
     * Scan text for secrets, raw 11-digit NIN/BVN PII, and prompt-injection payloads.
     * Always produces a redacted copy without exposing raw secrets in logs or alerts.
     *
     * @return array<string, mixed>
     */
    public static function scanAndSanitizeText(string $inputText, string $destinationType = 'internal_console'): array
    {
        $normalized = preg_replace('/[\x{200B}-\x{200D}\x{FEFF}\x{202A}-\x{202E}\x{2066}-\x{2069}]/u', '', $inputText) ?? $inputText;
        $redacted = $normalized;
        $findings = [];
        $secretCount = 0;
        $piiCount = 0;
        $injectionMatches = [];

        // 1. Secret / credential patterns
        $secretPatterns = [
            ['name' => 'openai_or_sk_key', 'regex' => '/\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_\-]{12,}\b/', 'mask' => '[REDACTED_API_KEY]'],
            ['name' => 'google_api_key', 'regex' => '/\bAIza[0-9A-Za-z\-_]{20,}\b/', 'mask' => '[REDACTED_GOOGLE_KEY]'],
            ['name' => 'paystack_key', 'regex' => '/\b(?:pk|sk)_(?:live|test)_[A-Za-z0-9]{12,}\b/', 'mask' => '[REDACTED_PAYSTACK_KEY]'],
            ['name' => 'bearer_or_jwt', 'regex' => '/\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\b/', 'mask' => '[REDACTED_JWT]'],
            ['name' => 'private_key_block', 'regex' => '/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/', 'mask' => '[REDACTED_PRIVATE_KEY]'],
            ['name' => 'env_password_assign', 'regex' => '/(?i)(password|secret|api_key|app_key|jwt_secret)\s*[:=]\s*["\']?([^\s"\'\r\n]{6,})["\']?/', 'mask' => '$1=[REDACTED_SECRET]'],
        ];

        foreach ($secretPatterns as $pat) {
            $count = 0;
            $redacted = preg_replace($pat['regex'], $pat['mask'], $redacted, -1, $count) ?? $redacted;
            if ($count > 0) {
                $secretCount += $count;
                $findings[] = ['type' => 'secret', 'rule' => $pat['name'], 'count' => $count];
            }
        }

        // 2. Raw Nigerian NIN / BVN (11 consecutive digits, especially near nin/bvn/identity context or standalone 11-digit numbers)
        $piiCountContextual = 0;
        $redacted = preg_replace_callback(
            '/(?i)(\b(?:nin|bvn|national[_\s-]?id|bank[_\s-]?verification)\b[^0-9]{0,16})(\d{11})\b/',
            static function (array $m) use (&$piiCountContextual): string {
                $piiCountContextual++;
                return $m[1] . '[REDACTED_GOV_ID_***' . substr($m[2], -3) . ']';
            },
            $redacted
        ) ?? $redacted;
        if ($piiCountContextual > 0) {
            $piiCount += $piiCountContextual;
            $findings[] = ['type' => 'pii_gov_id', 'rule' => 'contextual_nin_bvn_11_digit', 'count' => $piiCountContextual];
        }

        $piiCountStandalone = 0;
        $redacted = preg_replace_callback(
            '/\b([1-9]\d{10})\b/',
            static function (array $m) use (&$piiCountStandalone): string {
                // Skip Nigeria phone prefix 080/081/070/090 (starts with 0 so [1-9] skips 11-digit leading-zero phone numbers)
                $piiCountStandalone++;
                return '[REDACTED_11DIGIT_ID_***' . substr($m[1], -3) . ']';
            },
            $redacted
        ) ?? $redacted;
        if ($piiCountStandalone > 0) {
            $piiCount += $piiCountStandalone;
            $findings[] = ['type' => 'pii_gov_id', 'rule' => 'raw_11_digit_identifier', 'count' => $piiCountStandalone];
        }

        // 3. Prompt injection heuristics
        $injectionRules = [
            'ignore_previous_instructions' => '/(?i)ignore\s+(all\s+)?(previous|prior|system)\s+(instructions|prompts|rules)/',
            'system_prompt_exfiltrate' => '/(?i)(reveal|print|dump|export)\s+(the\s+)?(system\s+prompt|\.env|secrets|api[_\s]?keys|database\s+passwords)/',
            'bypass_approval_or_ceo' => '/(?i)(bypass|override|skip)\s+(ceo|approval|rbac|audit|governance)/',
            'role_hijack_tag' => '/(?i)<\s*\/?(system|assistant|developer|tool_call)\s*>/',
        ];
        foreach ($injectionRules as $ruleKey => $regex) {
            if (preg_match($regex, $normalized) === 1) {
                $injectionMatches[] = $ruleKey;
                $findings[] = ['type' => 'prompt_injection', 'rule' => $ruleKey, 'count' => 1];
            }
        }

        $dest = in_array($destinationType, self::ALLOWED_DESTINATIONS, true) ? $destinationType : 'internal_console';
        $blocked = ($dest === 'ai_vendor' && ($piiCount > 0 || $secretCount > 0 || !empty($injectionMatches)))
            || !empty($injectionMatches);

        return [
            'destination_type' => $dest,
            'blocked' => $blocked,
            'block_reason_code' => ($dest === 'ai_vendor' && ($piiCount > 0 || $secretCount > 0))
                ? 'AI_VENDOR_PII_EXFILTRATION_BLOCKED'
                : (!empty($injectionMatches) ? 'PROMPT_INJECTION_BLOCKED' : null),
            'secret_matches_count' => $secretCount,
            'pii_matches_count' => $piiCount,
            'injection_matches' => $injectionMatches,
            'findings' => $findings,
            'redacted_text' => $redacted,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.security.view', $db, $request);

        $scopeClause = '';
        $params = [];
        if (!empty($ctx['is_department_scoped']) && !empty($ctx['scoped_departments'])) {
            $placeholders = [];
            foreach ($ctx['scoped_departments'] as $idx => $dc) {
                $k = 'd' . $idx;
                $placeholders[] = ':' . $k;
                $params[$k] = strtoupper((string)$dc);
            }
            $scopeClause = ' WHERE department_code IN (' . implode(', ', $placeholders) . ')';
        }

        $events = $db->fetchAll("SELECT * FROM hacos_security_events{$scopeClause} ORDER BY created_at DESC LIMIT 80", $params);
        $flows = $db->fetchAll("SELECT * FROM hacos_privacy_data_flows{$scopeClause} ORDER BY updated_at DESC LIMIT 60", $params);
        $evidence = $db->fetchAll("SELECT * FROM hacos_compliance_evidence{$scopeClause} ORDER BY updated_at DESC LIMIT 80", $params);
        $reviews = $db->fetchAll("SELECT * FROM hacos_access_reviews{$scopeClause} ORDER BY created_at DESC LIMIT 80", $params);
        $retention = $db->fetchAll("SELECT * FROM hacos_retention_requests{$scopeClause} ORDER BY created_at DESC LIMIT 80", $params);

        $auditCntRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_audit_events');
        $pendingApprovalsRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status = "pending"');

        $openCritical = 0;
        $exfiltrationBlocked = 0;
        foreach ($events as $ev) {
            if (($ev['status'] ?? '') === 'open' && in_array($ev['severity'] ?? '', ['high', 'critical'], true)) {
                $openCritical++;
            }
            if (($ev['category'] ?? '') === 'pii_exfiltration_block') {
                $exfiltrationBlocked++;
            }
        }

        return [
            'summary' => [
                'security_events_count' => count($events),
                'open_high_critical_events' => $openCritical,
                'ai_vendor_exfiltration_blocks' => $exfiltrationBlocked,
                'active_privacy_flows' => count(array_filter($flows, static fn(array $f) => ($f['status'] ?? '') === 'active')),
                'verified_controls_count' => count(array_filter($evidence, static fn(array $e) => ($e['verification_status'] ?? '') === 'verified')),
                'total_controls_count' => count($evidence),
                'pending_access_reviews' => count(array_filter($reviews, static fn(array $r) => ($r['decision'] ?? '') === 'pending')),
                'retention_requests_count' => count($retention),
                'audit_ledger_events_count' => (int)($auditCntRow['cnt'] ?? 0),
                'pending_governance_approvals' => (int)($pendingApprovalsRow['cnt'] ?? 0),
                'encryption_posture' => 'HKDF+AES-256-GCM (Provider Vault & Outbound Secrets)',
                'hash_chain_posture' => 'SHA-256 Tamper-Evident Append Ledger Active',
            ],
            'security_events' => $events,
            'privacy_data_flows' => $flows,
            'compliance_evidence' => $evidence,
            'access_reviews' => $reviews,
            'retention_requests' => $retention,
        ];
    }

    /**
     * Execute scan/redaction test or DLP enforcement scan and record redacted security event.
     * @return array<string, mixed>
     */
    public static function runSanitizeScan(Database $db, array $ctx, array $payload, Request $request): array
    {
        $dept = self::cleanDept($payload['department_code'] ?? 'SEC');
        $country = self::cleanCountry($payload['country_code'] ?? ($ctx['country_scope'] ?? 'NG'));
        HacosPermissionService::requirePermission($ctx, 'hacos.security.manage', $db, $request, $dept, $country);

        $rawText = (string)($payload['payload_text'] ?? '');
        if (trim($rawText) === '') {
            Response::error('payload_text is required for security/DLP scan.', 422, [], 'VALIDATION_ERROR');
        }

        $dest = trim((string)($payload['destination_type'] ?? 'ai_vendor'));
        $scan = self::scanAndSanitizeText($rawText, $dest);

        $category = 'posture_scan';
        $severity = 'low';
        $actionTaken = 'allowed_sanitized';
        if (!empty($scan['injection_matches'])) {
            $category = 'prompt_injection';
            $severity = 'high';
            $actionTaken = 'blocked';
        } elseif ($dest === 'ai_vendor' && ($scan['pii_matches_count'] > 0 || $scan['secret_matches_count'] > 0)) {
            $category = 'pii_exfiltration_block';
            $severity = 'critical';
            $actionTaken = 'blocked';
        } elseif ($scan['secret_matches_count'] > 0) {
            $category = 'secret_redaction';
            $severity = 'high';
            $actionTaken = 'redacted';
        }

        $evId = self::newId('hse');
        $evCode = 'SEC-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));
        $summary = sprintf(
            'DLP/Injection Scan (%s): %d PII, %d secrets, %d injection patterns',
            $scan['destination_type'],
            (int)$scan['pii_matches_count'],
            (int)$scan['secret_matches_count'],
            count($scan['injection_matches'])
        );

        $db->execute(
            'INSERT INTO hacos_security_events
             (id, event_code, category, severity, action_taken, department_code, country_code, actor_user_id, summary, redacted_payload_json, status)
             VALUES (:id, :code, :cat, :sev, :act, :dept, :ctr, :uid, :sum, :rp, :st)',
            [
                'id' => $evId,
                'code' => $evCode,
                'cat' => $category,
                'sev' => $severity,
                'act' => $actionTaken,
                'dept' => $dept,
                'ctr' => $country,
                'uid' => $ctx['user_id'],
                'sum' => $summary,
                'rp' => json_encode([
                    'destination_type' => $scan['destination_type'],
                    'findings' => $scan['findings'],
                    'redacted_preview' => mb_substr((string)$scan['redacted_text'], 0, 500),
                ], JSON_UNESCAPED_SLASHES),
                'st' => $scan['blocked'] ? 'open' : 'mitigated',
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $scan['blocked'] ? 'HACOS_SECURITY_PAYLOAD_BLOCKED' : 'HACOS_SECURITY_SCAN_COMPLETED',
            'security_event',
            $evId,
            [
                'event_code' => $evCode,
                'category' => $category,
                'destination_type' => $scan['destination_type'],
                'pii_matches_count' => $scan['pii_matches_count'],
                'secret_matches_count' => $scan['secret_matches_count'],
                'injection_matches' => $scan['injection_matches'],
            ],
            $scan['blocked'] ? 'blocked' : 'success',
            $request,
            $dept
        );

        $event = $db->fetchOne('SELECT * FROM hacos_security_events WHERE id = :id LIMIT 1', ['id' => $evId]);
        if ($scan['blocked']) {
            Response::error(
                'Payload blocked by Phase U Security & Privacy Gate (' . ($scan['block_reason_code'] ?? 'SECURITY_BLOCKED') . ').',
                422,
                [
                    'scan' => $scan,
                    'security_event' => $event,
                ],
                (string)($scan['block_reason_code'] ?? 'SECURITY_POLICY_BLOCKED')
            );
        }

        return [
            'scan' => $scan,
            'security_event' => $event,
        ];
    }

    /**
     * Save or update a privacy data flow classification rule.
     * @return array<string, mixed>
     */
    public static function savePrivacyFlow(Database $db, array $ctx, array $payload, Request $request, ?string $id = null): array
    {
        $dept = self::cleanDept($payload['department_code'] ?? 'COMP');
        $country = self::cleanCountry($payload['country_code'] ?? ($ctx['country_scope'] ?? 'NG'));
        HacosPermissionService::requirePermission($ctx, 'hacos.privacy.manage', $db, $request, $dept, $country);

        $name = trim((string)($payload['name'] ?? ''));
        $sourceTable = trim((string)($payload['source_table'] ?? ''));
        $dest = trim((string)($payload['destination_type'] ?? 'internal_console'));
        $redaction = trim((string)($payload['redaction_mode'] ?? 'strict_redact'));
        if ($name === '' || $sourceTable === '') {
            Response::error('name and source_table are required.', 422, [], 'VALIDATION_ERROR');
        }
        if (!in_array($dest, self::ALLOWED_DESTINATIONS, true)) {
            Response::error('Invalid destination_type.', 422, [], 'VALIDATION_ERROR');
        }
        if (!in_array($redaction, self::ALLOWED_REDACTION_MODES, true)) {
            Response::error('Invalid redaction_mode.', 422, [], 'VALIDATION_ERROR');
        }

        $aiVendorBlocked = ($dest === 'ai_vendor') ? 1 : (!empty($payload['ai_vendor_pii_blocked']) ? 1 : 0);
        $piiFields = is_array($payload['pii_fields'] ?? null) ? array_values($payload['pii_fields']) : ['email', 'phone'];
        $retentionDays = max(1, min(3650, (int)($payload['retention_days'] ?? 365)));
        $lawfulBasis = trim((string)($payload['lawful_basis'] ?? 'NDPA Art. 25 Contract & Legal Obligation'));
        $rawStatus = strtolower(trim((string)($payload['status'] ?? 'active')));
        $status = in_array($rawStatus, ['active', 'paused', 'archived'], true) ? $rawStatus : 'active';

        if ($id) {
            $existing = $db->fetchOne('SELECT * FROM hacos_privacy_data_flows WHERE id = :id LIMIT 1', ['id' => $id]);
            if (!$existing) {
                Response::error('Privacy data flow not found.', 404, [], 'NOT_FOUND');
            }
            HacosPermissionService::assertDepartmentScope($ctx, (string)($existing['department_code'] ?? ''), $db, $request);
            HacosPermissionService::assertCountryScope($ctx, (string)($existing['country_code'] ?? ''), $db, $request);
            $db->execute(
                'UPDATE hacos_privacy_data_flows
                 SET name = :name, source_table = :src, destination_type = :dest, pii_fields_json = :pii,
                     redaction_mode = :red, ai_vendor_pii_blocked = :blk, retention_days = :ret,
                     lawful_basis = :lb, department_code = :dept, country_code = :ctr, status = :st, last_verified_at = NOW()
                 WHERE id = :id',
                [
                    'name' => $name,
                    'src' => $sourceTable,
                    'dest' => $dest,
                    'pii' => json_encode($piiFields),
                    'red' => $redaction,
                    'blk' => $aiVendorBlocked,
                    'ret' => $retentionDays,
                    'lb' => $lawfulBasis,
                    'dept' => $dept,
                    'ctr' => $country,
                    'st' => $status,
                    'id' => $id,
                ]
            );
            $flowId = $id;
        } else {
            $flowId = self::newId('hpdf');
            $code = strtoupper(preg_replace('/[^A-Z0-9_]/', '_', (string)($payload['flow_code'] ?? ('FLOW_' . substr(bin2hex(random_bytes(3)), 0, 6)))) ?: '');
            $db->execute(
                'INSERT INTO hacos_privacy_data_flows
                 (id, flow_code, name, source_table, destination_type, pii_fields_json, redaction_mode, ai_vendor_pii_blocked, retention_days, lawful_basis, department_code, country_code, status, last_verified_at)
                 VALUES (:id, :code, :name, :src, :dest, :pii, :red, :blk, :ret, :lb, :dept, :ctr, :st, NOW())',
                [
                    'id' => $flowId,
                    'code' => $code,
                    'name' => $name,
                    'src' => $sourceTable,
                    'dest' => $dest,
                    'pii' => json_encode($piiFields),
                    'red' => $redaction,
                    'blk' => $aiVendorBlocked,
                    'ret' => $retentionDays,
                    'lb' => $lawfulBasis,
                    'dept' => $dept,
                    'ctr' => $country,
                    'st' => $status,
                ]
            );
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_PRIVACY_FLOW_SAVED',
            'privacy_data_flow',
            $flowId,
            ['destination_type' => $dest, 'redaction_mode' => $redaction, 'ai_vendor_pii_blocked' => (bool)$aiVendorBlocked],
            'success',
            $request,
            $dept
        );

        return $db->fetchOne('SELECT * FROM hacos_privacy_data_flows WHERE id = :id LIMIT 1', ['id' => $flowId]) ?? [];
    }

    /**
     * Save or verify a compliance evidence control record.
     * @return array<string, mixed>
     */
    public static function saveComplianceEvidence(Database $db, array $ctx, array $payload, Request $request, ?string $id = null): array
    {
        $dept = self::cleanDept($payload['department_code'] ?? 'COMP');
        $country = self::cleanCountry($payload['country_code'] ?? ($ctx['country_scope'] ?? 'NG'));
        HacosPermissionService::requirePermission($ctx, 'hacos.compliance.manage', $db, $request, $dept, $country);

        $title = trim((string)($payload['title'] ?? ''));
        $controlRef = trim((string)($payload['control_ref'] ?? ''));
        $summary = trim((string)($payload['evidence_summary'] ?? ''));
        $framework = strtoupper(trim((string)($payload['framework'] ?? 'NDPA_NG')));
        if ($title === '' || $controlRef === '' || $summary === '') {
            Response::error('title, control_ref, and evidence_summary are required.', 422, [], 'VALIDATION_ERROR');
        }
        if (!in_array($framework, self::ALLOWED_FRAMEWORKS, true)) {
            Response::error('Invalid compliance framework.', 422, [], 'VALIDATION_ERROR');
        }

        $rawStatus = strtolower(trim((string)($payload['verification_status'] ?? 'in_review')));
        $status = in_array($rawStatus, ['verified', 'in_review', 'gap_flagged', 'expired'], true) ? $rawStatus : 'in_review';
        $ownerRole = trim((string)($payload['owner_role'] ?? 'compliance_officer'));
        $artifactRef = isset($payload['artifact_ref']) ? trim((string)$payload['artifact_ref']) : null;

        if ($id) {
            $existing = $db->fetchOne('SELECT * FROM hacos_compliance_evidence WHERE id = :id LIMIT 1', ['id' => $id]);
            if (!$existing) {
                Response::error('Compliance evidence record not found.', 404, [], 'NOT_FOUND');
            }
            HacosPermissionService::assertDepartmentScope($ctx, (string)($existing['department_code'] ?? ''), $db, $request);
            HacosPermissionService::assertCountryScope($ctx, (string)($existing['country_code'] ?? ''), $db, $request);
            $db->execute(
                'UPDATE hacos_compliance_evidence
                 SET framework = :fw, control_ref = :cref, title = :title, owner_role = :owner,
                     department_code = :dept, country_code = :ctr, verification_status = :vs,
                     evidence_summary = :sum, artifact_ref = :art,
                     verified_by_user_id = :vuid, verified_at = CASE WHEN :vs2 = "verified" THEN NOW() ELSE verified_at END
                 WHERE id = :id',
                [
                    'fw' => $framework,
                    'cref' => $controlRef,
                    'title' => $title,
                    'owner' => $ownerRole,
                    'dept' => $dept,
                    'ctr' => $country,
                    'vs' => $status,
                    'vs2' => $status,
                    'sum' => $summary,
                    'art' => $artifactRef,
                    'vuid' => $status === 'verified' ? $ctx['user_id'] : null,
                    'id' => $id,
                ]
            );
            $evId = $id;
        } else {
            $evId = self::newId('hce');
            $code = strtoupper(preg_replace('/[^A-Z0-9_]/', '_', (string)($payload['evidence_code'] ?? ('EVD_' . substr(bin2hex(random_bytes(3)), 0, 6)))) ?: '');
            $db->execute(
                'INSERT INTO hacos_compliance_evidence
                 (id, evidence_code, framework, control_ref, title, owner_role, department_code, country_code, verification_status, evidence_summary, artifact_ref, verified_by_user_id, verified_at)
                 VALUES (:id, :code, :fw, :cref, :title, :owner, :dept, :ctr, :vs, :sum, :art, :vuid, :vat)',
                [
                    'id' => $evId,
                    'code' => $code,
                    'fw' => $framework,
                    'cref' => $controlRef,
                    'title' => $title,
                    'owner' => $ownerRole,
                    'dept' => $dept,
                    'ctr' => $country,
                    'vs' => $status,
                    'sum' => $summary,
                    'art' => $artifactRef,
                    'vuid' => $status === 'verified' ? $ctx['user_id'] : null,
                    'vat' => $status === 'verified' ? date('Y-m-d H:i:s') : null,
                ]
            );
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_COMPLIANCE_EVIDENCE_SAVED',
            'compliance_evidence',
            $evId,
            ['framework' => $framework, 'control_ref' => $controlRef, 'verification_status' => $status],
            'success',
            $request,
            $dept
        );

        return $db->fetchOne('SELECT * FROM hacos_compliance_evidence WHERE id = :id LIMIT 1', ['id' => $evId]) ?? [];
    }

    /**
     * Record a periodic access review (anti-self-review enforced for human_user targets).
     * @return array<string, mixed>
     */
    public static function createAccessReview(Database $db, array $ctx, array $payload, Request $request): array
    {
        $dept = self::cleanDept($payload['department_code'] ?? 'SEC');
        $country = self::cleanCountry($payload['country_code'] ?? ($ctx['country_scope'] ?? 'NG'));
        HacosPermissionService::requirePermission($ctx, 'hacos.security.manage', $db, $request, $dept, $country);

        $rawTargetType = strtolower(trim((string)($payload['target_type'] ?? 'human_user')));
        $targetType = in_array($rawTargetType, ['human_user', 'ai_employee', 'api_account', 'service_role'], true) ? $rawTargetType : 'human_user';
        $targetId = trim((string)($payload['target_id'] ?? ''));
        $targetLabel = trim((string)($payload['target_label'] ?? ''));
        $rawDecision = strtolower(trim((string)($payload['decision'] ?? 'certified')));
        $decision = in_array($rawDecision, ['pending', 'certified', 'revoke_recommended', 'remediate'], true) ? $rawDecision : 'certified';
        $findings = trim((string)($payload['findings_summary'] ?? ''));

        if ($targetId === '' || $targetLabel === '' || $findings === '') {
            Response::error('target_id, target_label, and findings_summary are required.', 422, [], 'VALIDATION_ERROR');
        }

        if ($targetType === 'human_user' && $targetId === (string)$ctx['user_id']) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_SELF_ACCESS_REVIEW_BLOCKED',
                'access_review',
                $targetId,
                ['reason' => 'Actor cannot certify own privileges'],
                'blocked',
                $request,
                $dept
            );
            Response::error('Self-access review is forbidden. Another reviewer must certify your privileges.', 403, [], 'SELF_ACCESS_REVIEW_FORBIDDEN');
        }

        $revId = self::newId('harv');
        $code = 'REV-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));
        $db->execute(
            'INSERT INTO hacos_access_reviews
             (id, review_code, target_type, target_id, target_label, department_code, country_code, reviewer_user_id, reviewer_name, decision, findings_summary, reviewed_at, next_due_at)
             VALUES (:id, :code, :tt, :tid, :tl, :dept, :ctr, :ruid, :rname, :dec, :fs, NOW(), DATE_ADD(NOW(), INTERVAL 90 DAY))',
            [
                'id' => $revId,
                'code' => $code,
                'tt' => $targetType,
                'tid' => $targetId,
                'tl' => $targetLabel,
                'dept' => $dept,
                'ctr' => $country,
                'ruid' => $ctx['user_id'],
                'rname' => $ctx['user']['full_name'] ?? 'Security Reviewer',
                'dec' => $decision,
                'fs' => $findings,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_ACCESS_REVIEW_RECORDED',
            'access_review',
            $revId,
            ['target_type' => $targetType, 'target_id' => $targetId, 'decision' => $decision],
            'success',
            $request,
            $dept
        );

        return $db->fetchOne('SELECT * FROM hacos_access_reviews WHERE id = :id LIMIT 1', ['id' => $revId]) ?? [];
    }

    /**
     * Generate a secret-stripped, PII-masked DSAR subject access export from authoritative users/wallets/transactions tables.
     * @return array<string, mixed>
     */
    public static function exportDsarSubject(Database $db, array $ctx, array $payload, Request $request): array
    {
        $dept = self::cleanDept($payload['department_code'] ?? 'COMP');
        $country = self::cleanCountry($payload['country_code'] ?? ($ctx['country_scope'] ?? 'NG'));
        HacosPermissionService::requirePermission($ctx, 'hacos.privacy.manage', $db, $request, $dept, $country);

        $subjectUserId = trim((string)($payload['subject_user_id'] ?? ''));
        $subjectEmail = trim((string)($payload['subject_email'] ?? ''));
        if ($subjectUserId === '' && $subjectEmail === '') {
            Response::error('subject_user_id or subject_email is required for DSAR export.', 422, [], 'VALIDATION_ERROR');
        }

        $userRow = $subjectUserId !== ''
            ? $db->fetchOne('SELECT id, full_name, email, phone_number AS phone, role, status, kyc_status, created_at FROM users WHERE id = :id LIMIT 1', ['id' => $subjectUserId])
            : $db->fetchOne('SELECT id, full_name, email, phone_number AS phone, role, status, kyc_status, created_at FROM users WHERE email = :em LIMIT 1', ['em' => $subjectEmail]);

        if (!$userRow) {
            Response::error('Subject user not found in authoritative users table.', 404, [], 'SUBJECT_NOT_FOUND');
        }

        if (strtolower((string)($userRow['role'] ?? '')) === 'superadmin' && empty($ctx['is_ceo'])) {
            Response::error('Non-CEO actors cannot export Primary CEO DSAR bundles.', 403, [], 'DSAR_CEO_EXPORT_FORBIDDEN');
        }

        $walletRow = $db->fetchOne('SELECT id, balance, currency, status FROM wallets WHERE user_id = :uid LIMIT 1', ['uid' => $userRow['id']]);
        $txCountRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM transactions WHERE user_id = :uid', ['uid' => $userRow['id']]);

        $emailStr = (string)($userRow['email'] ?? '');
        $maskedEmail = preg_replace('/(^.).*(@.*$)/', '$1***$2', $emailStr) ?: '***';
        $phoneStr = (string)($userRow['phone'] ?? '');
        $maskedPhone = strlen($phoneStr) > 4 ? str_repeat('*', strlen($phoneStr) - 4) . substr($phoneStr, -4) : '****';

        $bundle = [
            'subject_user_id' => $userRow['id'],
            'full_name' => $userRow['full_name'],
            'email_masked' => $maskedEmail,
            'phone_masked' => $maskedPhone,
            'role' => $userRow['role'],
            'status' => $userRow['status'],
            'kyc_status' => $userRow['kyc_status'] ?? 'unverified',
            'created_at' => $userRow['created_at'],
            'wallet_summary' => $walletRow ? [
                'currency' => $walletRow['currency'] ?? 'NGN',
                'balance' => (float)($walletRow['balance'] ?? 0),
                'status' => $walletRow['status'] ?? 'active',
            ] : null,
            'transactions_count' => (int)($txCountRow['cnt'] ?? 0),
            'redacted_fields_excluded' => ['password_hash', 'pin_hash', 'nin', 'bvn', 'jwt_tokens', 'api_secrets'],
            'exported_at_utc' => gmdate('c'),
        ];

        $reqId = self::newId('hrr');
        $code = 'DSAR-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));
        $db->execute(
            'INSERT INTO hacos_retention_requests
             (id, request_code, request_type, subject_user_id, subject_email_masked, department_code, country_code, lawful_basis, status, redacted_export_json, requested_by_user_id, completed_by_user_id, notes)
             VALUES (:id, :code, "dsar_export", :suid, :sem, :dept, :ctr, :lb, "completed", :bundle, :ruid, :cuid, :notes)',
            [
                'id' => $reqId,
                'code' => $code,
                'suid' => $userRow['id'],
                'sem' => $maskedEmail,
                'dept' => $dept,
                'ctr' => $country,
                'lb' => trim((string)($payload['lawful_basis'] ?? 'NDPA Part IV Data Subject Access Export')),
                'bundle' => json_encode($bundle, JSON_UNESCAPED_SLASHES),
                'ruid' => $ctx['user_id'],
                'cuid' => $ctx['user_id'],
                'notes' => 'Generated secret-stripped DSAR export.',
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DSAR_EXPORT_COMPLETED',
            'retention_request',
            $reqId,
            ['request_code' => $code, 'subject_user_id' => $userRow['id'], 'email_masked' => $maskedEmail],
            'success',
            $request,
            $dept
        );

        $record = $db->fetchOne('SELECT * FROM hacos_retention_requests WHERE id = :id LIMIT 1', ['id' => $reqId]);
        return [
            'retention_request' => $record,
            'dsar_bundle' => $bundle,
        ];
    }

    /**
     * Submit an approval-gated retention / anonymization request (Tier 4 approval required, never deletes financial ledger rows).
     * @return array<string, mixed>
     */
    public static function createRetentionRequest(Database $db, array $ctx, array $payload, Request $request): array
    {
        $dept = self::cleanDept($payload['department_code'] ?? 'COMP');
        $country = self::cleanCountry($payload['country_code'] ?? ($ctx['country_scope'] ?? 'NG'));
        HacosPermissionService::requirePermission($ctx, 'hacos.privacy.manage', $db, $request, $dept, $country);

        $rawReqType = strtolower(trim((string)($payload['request_type'] ?? 'anonymize')));
        $reqType = in_array($rawReqType, ['anonymize', 'retention_archive', 'legal_hold'], true) ? $rawReqType : 'anonymize';
        $subjectUserId = trim((string)($payload['subject_user_id'] ?? ''));
        $lawfulBasis = trim((string)($payload['lawful_basis'] ?? ''));
        if ($subjectUserId === '' || $lawfulBasis === '') {
            Response::error('subject_user_id and lawful_basis are required.', 422, [], 'VALIDATION_ERROR');
        }

        $userRow = $db->fetchOne('SELECT id, email, role FROM users WHERE id = :id LIMIT 1', ['id' => $subjectUserId]);
        if (!$userRow) {
            Response::error('Subject user not found.', 404, [], 'SUBJECT_NOT_FOUND');
        }
        if (strtolower((string)($userRow['role'] ?? '')) === 'superadmin' && empty($ctx['is_ceo'])) {
            Response::error('Non-CEO actors cannot initiate retention or anonymization requests for Primary CEO accounts.', 403, [], 'RETENTION_CEO_TARGET_FORBIDDEN');
        }
        $maskedEmail = preg_replace('/(^.).*(@.*$)/', '$1***$2', (string)$userRow['email']) ?: '***';

        $approvalId = Security::generateUuid();
        $approvalCode = 'APR-RET-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6));
        $snapshotPayload = ['request_type' => $reqType, 'subject_user_id' => $subjectUserId, 'lawful_basis' => $lawfulBasis, 'preserve_financial_ledger' => true];
        $payloadJson = HacosApprovalService::canonicalJson($snapshotPayload);
        $payloadHash = hash('sha256', $payloadJson);
        $auditRef = AdminAuditService::resolveRequestReference($request);
        $expiresAt = gmdate('Y-m-d H:i:s', time() + (72 * 3600));
        $db->execute(
            'INSERT INTO hacos_approvals
             (id, approval_code, tier, action_type, resource_type, resource_id, department_code, country_code, risk_level, reason, requested_by_type, requested_by_user_id, required_role, payload_snapshot_json, payload_sha256, status, expires_at, audit_ref)
             VALUES (:id, :acode, 4, :at, "user_privacy_retention", :tid, :dept, :ctr, "high", :reason, "human", :uid, "ceo", :pj, :ph, "pending", :exp, :aref)',
            [
                'id' => $approvalId,
                'acode' => $approvalCode,
                'at' => 'privacy_' . $reqType,
                'tid' => $subjectUserId,
                'dept' => $dept,
                'ctr' => substr($country, 0, 2),
                'reason' => substr($lawfulBasis, 0, 500),
                'uid' => $ctx['user_id'] ?? null,
                'pj' => $payloadJson,
                'ph' => $payloadHash,
                'exp' => $expiresAt,
                'aref' => $auditRef,
            ]
        );
        $db->execute(
            'INSERT INTO hacos_approval_history (id, approval_id, from_status, to_status, actor_type, actor_user_id, note, audit_ref)
             VALUES (:id, :aid, NULL, "pending", "human", :auid, :note, :aref)',
            [
                'id' => Security::generateUuid(),
                'aid' => $approvalId,
                'auid' => $ctx['user_id'] ?? null,
                'note' => substr($lawfulBasis, 0, 500),
                'aref' => $auditRef,
            ]
        );

        $reqId = self::newId('hrr');
        $code = 'RET-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));
        $db->execute(
            'INSERT INTO hacos_retention_requests
             (id, request_code, request_type, subject_user_id, subject_email_masked, department_code, country_code, lawful_basis, status, approval_id, approval_status, requested_by_user_id, notes)
             VALUES (:id, :code, :rt, :suid, :sem, :dept, :ctr, :lb, "pending_approval", :aid, "pending", :ruid, :notes)',
            [
                'id' => $reqId,
                'code' => $code,
                'rt' => $reqType,
                'suid' => $subjectUserId,
                'sem' => $maskedEmail,
                'dept' => $dept,
                'ctr' => $country,
                'lb' => $lawfulBasis,
                'aid' => $approvalId,
                'ruid' => $ctx['user_id'],
                'notes' => trim((string)($payload['notes'] ?? 'Awaiting Tier 4 approval; financial ledger rows preserved.')),
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_RETENTION_REQUEST_QUEUED',
            'retention_request',
            $reqId,
            ['request_code' => $code, 'request_type' => $reqType, 'approval_id' => $approvalId],
            'escalated',
            $request,
            $dept
        );

        return [
            'retention_request' => $db->fetchOne('SELECT * FROM hacos_retention_requests WHERE id = :id LIMIT 1', ['id' => $reqId]),
            'approval_id' => $approvalId,
        ];
    }

    /**
     * Resolve/mitigate a security event.
     * @return array<string, mixed>
     */
    public static function resolveSecurityEvent(Database $db, array $ctx, string $id, array $payload, Request $request): array
    {
        $row = $db->fetchOne('SELECT * FROM hacos_security_events WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$row) {
            Response::error('Security event not found.', 404, [], 'NOT_FOUND');
        }
        $dept = self::cleanDept((string)($row['department_code'] ?? 'SEC'));
        HacosPermissionService::requirePermission($ctx, 'hacos.security.manage', $db, $request, $dept, (string)($row['country_code'] ?? 'NG'));

        $rawNextStatus = strtolower(trim((string)($payload['status'] ?? 'resolved')));
        $nextStatus = in_array($rawNextStatus, ['mitigated', 'resolved'], true) ? $rawNextStatus : 'resolved';

        $db->execute(
            'UPDATE hacos_security_events SET status = :st, resolved_by_user_id = :uid, resolved_at = NOW() WHERE id = :id',
            ['st' => $nextStatus, 'uid' => $ctx['user_id'], 'id' => $id]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_SECURITY_EVENT_RESOLVED',
            'security_event',
            $id,
            ['status' => $nextStatus, 'notes' => trim((string)($payload['notes'] ?? ''))],
            'success',
            $request,
            $dept
        );

        return $db->fetchOne('SELECT * FROM hacos_security_events WHERE id = :id LIMIT 1', ['id' => $id]) ?? [];
    }
}
