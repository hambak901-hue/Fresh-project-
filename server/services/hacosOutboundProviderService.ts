/**
 * @file server/services/hacosOutboundProviderService.ts
 * Express Preview Parity Service for HACOS Phase P — Outbound External Provider Integrations.
 *
 * Security & Architectural Guarantees:
 * - Outbound-only boundary strictly isolated from Phase Q public gateway & Phase R dev portal.
 * - AEAD HKDF + AES-256-GCM encryption envelope using isolated context 'hacos_outbound_provider_secret_v1'.
 * - Strict SSRF protection, Tier 3/4 production/limit governance proposals, bounded retry,
 *   circuit breaker, priority failover, idempotency replay, and honest simulated_sandbox reporting.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import { CREDENTIALS } from '../config/credentials.js';
import { assertSafeProviderUrl, maskSecret } from './aiGateway/cryptoAndSsrf.js';
import type { ExpressKnowledgeCtx } from './hacosKnowledgeService.js';

const SECRET_CONTEXT = 'hacos_outbound_provider_secret_v1';
const HKDF_SALT = Buffer.from('hambak_hacos_aead_salt_2026', 'utf8');
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 60_000;
const SAFE_SINGLE_AMOUNT_CEILING_NGN = 250_000;
const SAFE_DAILY_REQUESTS_CEILING = 25_000;

export const OUTBOUND_CATEGORIES = [
  'telecom',
  'payment',
  'identity',
  'messaging_sms',
  'messaging_email',
  'ai',
  'education',
  'storage_media',
  'custom_http',
] as const;

export const OUTBOUND_AUTH_METHODS = [
  'bearer',
  'header_key',
  'basic',
  'hmac',
  'query_key',
  'smtp_auth',
  'none',
] as const;

function deriveSubKey(purpose: string, keyVersion = 1): Buffer {
  const master = process.env.ENCRYPTION_KEY || CREDENTIALS.app.jwtSecret;
  const ikm = crypto.createHash('sha256').update(master, 'utf8').digest();
  const info = Buffer.from(`hambak:${SECRET_CONTEXT}:${purpose}:v${keyVersion}`, 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', ikm, HKDF_SALT, info, 32));
}

function encryptOutboundSecret(plainJson: string, keyVersion = 1): string {
  const key = deriveSubKey('enc', keyVersion);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(SECRET_CONTEXT, 'utf8'));
  const ct = Buffer.concat([cipher.update(plainJson, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v2gcm:${keyVersion}:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
}

export function decryptOutboundSecret(payload?: string | null): Record<string, string> {
  if (!payload || !payload.startsWith('v2gcm:')) return {};
  const parts = payload.split(':');
  if (parts.length !== 5) return {};
  const kv = Math.max(1, Number(parts[1]) || 1);
  try {
    const iv = Buffer.from(parts[2], 'base64');
    const tag = Buffer.from(parts[3], 'base64');
    const ct = Buffer.from(parts[4], 'base64');
    const key = deriveSubKey('enc', kv);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(SECRET_CONTEXT, 'utf8'));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plain);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function fingerprintOutboundSecret(plain: string): string {
  const key = deriveSubKey('fp', 1);
  return crypto.createHmac('sha256', key).update(plain, 'utf8').digest('hex');
}

function store(): any {
  return db.data as any;
}

function appendAudit(actorId: string, action: string, resourceType: string, resourceId: string, details: Record<string, unknown>, status = 'success') {
  const s = store();
  if (!Array.isArray(s.hacos_audit_events)) s.hacos_audit_events = [];
  const prevHash = String(s.hacos_audit_events[0]?.event_hash || 'GENESIS');
  const seqNo = s.hacos_audit_events.length + 1;
  const createdAt = new Date().toISOString();
  const id = 'haud_' + crypto.randomBytes(6).toString('hex');
  const eventHash = crypto
    .createHash('sha256')
    .update(`${seqNo}|${prevHash}|${actorId}|${action}|${resourceType}|${resourceId}|${createdAt}`)
    .digest('hex');
  s.hacos_audit_events.unshift({
    id,
    seq_no: seqNo,
    prev_event_hash: prevHash,
    event_hash: eventHash,
    actor_type: 'human',
    human_user_id: actorId,
    action,
    resource_type: resourceType,
    resource_id: resourceId,
    before_after_diff: details,
    result_status: status,
    created_at_utc: createdAt,
  });
}

function seedProvidersAndRoutes(s: any) {
  const now = new Date().toISOString();
  if (!Array.isArray(s.hacos_outbound_providers) || s.hacos_outbound_providers.length === 0) {
    s.hacos_outbound_providers = [
      {
        id: 'hop_vtpass',
        provider_key: 'vtpass',
        display_name: 'VTpass Enterprise VTU & Bills',
        category: 'telecom',
        service_description: 'Airtime, data bundles, cable TV, electricity meter validation/vending bridged to VtpassAdapter.',
        adapter_class: 'VtpassAdapter',
        base_url: 'https://api-service.vtpass.com/api',
        auth_method: 'header_key',
        auth_header_name: 'api-key',
        api_version: 'v1',
        supported_operations: ['airtime_purchase', 'data_purchase', 'verify_meter', 'electricity_pay', 'cable_tv_pay', 'requery', 'balance_check'],
        supported_countries: ['NG'],
        capabilities: { supports_failover: true, supports_requery: true, supports_webhooks: true, idempotency_key_field: 'request_id' },
        timeout_ms: 30000,
        retry_max: 2,
        retry_backoff_ms: 400,
        rate_limit_rpm: 180,
        health_status: 'unknown',
        availability_status: 'paused',
        environment_assignment: 'sandbox',
        pricing_metadata: { currency: 'NGN', billing_model: 'wallet_deduction_with_commission', estimated_unit_cost_ngn: 100 },
        docs_ref: 'https://www.vtpass.com/documentation',
        operational_limits: { max_single_amount_ngn: 100000, max_daily_requests: 5000, require_approval_for_production: true },
        linked_core_provider_id: 'vtpass',
        linked_ai_provider_id: null,
        credentials_encrypted: null,
        key_version: 1,
        key_fingerprint: null,
        secret_masked: null,
        last_rotated_at: null,
        revoked_at: null,
        circuit_state: 'closed',
        consecutive_failures: 0,
        circuit_opened_at: null,
        last_health_check_at: null,
        last_health_message: null,
        last_latency_ms: 0,
        department_code: 'OPS',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'hop_ulamadata',
        provider_key: 'ulamadata',
        display_name: 'UlamaData Telecom VTU',
        category: 'telecom',
        service_description: 'Nigerian SME/gifting data and airtime fulfilment provider bridged to UlamaDataAdapter.',
        adapter_class: 'UlamaDataAdapter',
        base_url: 'https://api.ulamadata.com',
        auth_method: 'bearer',
        auth_header_name: 'Authorization',
        api_version: 'v1',
        supported_operations: ['airtime_purchase', 'data_purchase', 'balance_check', 'requery'],
        supported_countries: ['NG'],
        capabilities: { supports_failover: true, supports_requery: true, supports_webhooks: true },
        timeout_ms: 30000,
        retry_max: 2,
        retry_backoff_ms: 400,
        rate_limit_rpm: 120,
        health_status: 'unknown',
        availability_status: 'paused',
        environment_assignment: 'sandbox',
        pricing_metadata: { currency: 'NGN', billing_model: 'wholesale_plan_tariff', estimated_unit_cost_ngn: 270 },
        docs_ref: 'https://api.ulamadata.com',
        operational_limits: { max_single_amount_ngn: 50000, max_daily_requests: 3000, require_approval_for_production: true },
        linked_core_provider_id: 'ulamadata',
        linked_ai_provider_id: null,
        credentials_encrypted: null,
        key_version: 1,
        key_fingerprint: null,
        secret_masked: null,
        last_rotated_at: null,
        revoked_at: null,
        circuit_state: 'closed',
        consecutive_failures: 0,
        circuit_opened_at: null,
        last_health_check_at: null,
        last_health_message: null,
        last_latency_ms: 0,
        department_code: 'OPS',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'hop_paystack',
        provider_key: 'paystack',
        display_name: 'Paystack Merchant Checkout',
        category: 'payment',
        service_description: 'Card/bank transfer checkout initialization and verification bridged to PaystackAdapter.',
        adapter_class: 'PaystackAdapter',
        base_url: 'https://api.paystack.co',
        auth_method: 'bearer',
        auth_header_name: 'Authorization',
        api_version: 'v1',
        supported_operations: ['initialize_checkout', 'verify_payment', 'webhook_verify'],
        supported_countries: ['NG', 'GH', 'ZA', 'KE'],
        capabilities: { supports_failover: true, supports_webhooks: true, idempotency_safe_verify: true },
        timeout_ms: 30000,
        retry_max: 2,
        retry_backoff_ms: 350,
        rate_limit_rpm: 240,
        health_status: 'unknown',
        availability_status: 'paused',
        environment_assignment: 'sandbox',
        pricing_metadata: { currency: 'NGN', fee_note: '1.5% + NGN 100 local capped at NGN 2000' },
        docs_ref: 'https://paystack.com/docs/api',
        operational_limits: { max_single_amount_ngn: 5000000, max_daily_requests: 10000, require_approval_for_production: true },
        linked_core_provider_id: 'paystack',
        linked_ai_provider_id: null,
        credentials_encrypted: null,
        key_version: 1,
        key_fingerprint: null,
        secret_masked: null,
        last_rotated_at: null,
        revoked_at: null,
        circuit_state: 'closed',
        consecutive_failures: 0,
        circuit_opened_at: null,
        last_health_check_at: null,
        last_health_message: null,
        last_latency_ms: 0,
        department_code: 'FIN',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'hop_flutterwave',
        provider_key: 'flutterwave',
        display_name: 'Flutterwave Payments Gateway',
        category: 'payment',
        service_description: 'Fallback/multi-currency payment checkout and verification bridged to FlutterwaveAdapter.',
        adapter_class: 'FlutterwaveAdapter',
        base_url: 'https://api.flutterwave.com/v3',
        auth_method: 'bearer',
        auth_header_name: 'Authorization',
        api_version: 'v3',
        supported_operations: ['initialize_checkout', 'verify_payment', 'webhook_verify'],
        supported_countries: ['NG', 'GH', 'KE', 'ZA', 'GB', 'US'],
        capabilities: { supports_failover: true, supports_webhooks: true },
        timeout_ms: 30000,
        retry_max: 2,
        retry_backoff_ms: 350,
        rate_limit_rpm: 240,
        health_status: 'unknown',
        availability_status: 'paused',
        environment_assignment: 'sandbox',
        pricing_metadata: { currency: 'NGN', fee_note: 'Standard gateway percentage per transaction' },
        docs_ref: 'https://developer.flutterwave.com/docs',
        operational_limits: { max_single_amount_ngn: 5000000, max_daily_requests: 10000, require_approval_for_production: true },
        linked_core_provider_id: 'flutterwave',
        linked_ai_provider_id: null,
        credentials_encrypted: null,
        key_version: 1,
        key_fingerprint: null,
        secret_masked: null,
        last_rotated_at: null,
        revoked_at: null,
        circuit_state: 'closed',
        consecutive_failures: 0,
        circuit_opened_at: null,
        last_health_check_at: null,
        last_health_message: null,
        last_latency_ms: 0,
        department_code: 'FIN',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'hop_2sureverify',
        provider_key: '2sureverify',
        display_name: '2SureVerify Identity API',
        category: 'identity',
        service_description: 'NIN, vNIN, phone search, demographic search, and BVN verification bridged to TwoSureVerifyAdapter.',
        adapter_class: 'TwoSureVerifyAdapter',
        base_url: 'https://2sureverify.com',
        auth_method: 'header_key',
        auth_header_name: 'X-Api-Key',
        api_version: 'v1',
        supported_operations: ['nin_verify', 'vnin_verify', 'nin_phone_search', 'nin_demography', 'bvn_verify'],
        supported_countries: ['NG'],
        capabilities: { supports_failover: true, slip_tiers: ['basic', 'regular', 'standard', 'premium', 'vnin'] },
        timeout_ms: 35000,
        retry_max: 1,
        retry_backoff_ms: 500,
        rate_limit_rpm: 90,
        health_status: 'unknown',
        availability_status: 'paused',
        environment_assignment: 'sandbox',
        pricing_metadata: { currency: 'NGN', unit: 'per_lookup', estimated_unit_cost_ngn: 150 },
        docs_ref: 'https://2sureverify.com/api_docs.php',
        operational_limits: { max_single_amount_ngn: 10000, max_daily_requests: 2500, pii_redaction_required: true },
        linked_core_provider_id: '2sureverify',
        linked_ai_provider_id: null,
        credentials_encrypted: null,
        key_version: 1,
        key_fingerprint: null,
        secret_masked: null,
        last_rotated_at: null,
        revoked_at: null,
        circuit_state: 'closed',
        consecutive_failures: 0,
        circuit_opened_at: null,
        last_health_check_at: null,
        last_health_message: null,
        last_latency_ms: 0,
        department_code: 'COMP',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'hop_veripine',
        provider_key: 'veripine',
        display_name: 'Veripine Identity Verification',
        category: 'identity',
        service_description: 'NIN & BVN identity verification fallback provider bridged to VeripineAdapter.',
        adapter_class: 'VeripineAdapter',
        base_url: 'https://veripine.com/api',
        auth_method: 'header_key',
        auth_header_name: 'x-api-key',
        api_version: 'v1',
        supported_operations: ['nin_verify', 'bvn_verify', 'nin_phone_search'],
        supported_countries: ['NG'],
        capabilities: { supports_failover: true },
        timeout_ms: 35000,
        retry_max: 1,
        retry_backoff_ms: 500,
        rate_limit_rpm: 90,
        health_status: 'unknown',
        availability_status: 'paused',
        environment_assignment: 'sandbox',
        pricing_metadata: { currency: 'NGN', unit: 'per_lookup', estimated_unit_cost_ngn: 160 },
        docs_ref: 'https://veripine.com/documentation',
        operational_limits: { max_single_amount_ngn: 10000, max_daily_requests: 2500, pii_redaction_required: true },
        linked_core_provider_id: 'veripine',
        linked_ai_provider_id: null,
        credentials_encrypted: null,
        key_version: 1,
        key_fingerprint: null,
        secret_masked: null,
        last_rotated_at: null,
        revoked_at: null,
        circuit_state: 'closed',
        consecutive_failures: 0,
        circuit_opened_at: null,
        last_health_check_at: null,
        last_health_message: null,
        last_latency_ms: 0,
        department_code: 'COMP',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'hop_termii_sms',
        provider_key: 'termii_sms',
        display_name: 'Termii OTP & Transactional SMS',
        category: 'messaging_sms',
        service_description: 'OTP and transactional SMS dispatch bridged to HambakTech SmsService.',
        adapter_class: 'TermiiSmsBridge',
        base_url: 'https://api.ng.termii.com/api',
        auth_method: 'query_key',
        auth_header_name: 'api_key',
        api_version: 'v1',
        supported_operations: ['send_sms', 'send_otp', 'balance_check'],
        supported_countries: ['NG', 'GH'],
        capabilities: { supports_failover: false, routes: ['generic', 'dnd'] },
        timeout_ms: 20000,
        retry_max: 2,
        retry_backoff_ms: 300,
        rate_limit_rpm: 300,
        health_status: 'unknown',
        availability_status: 'paused',
        environment_assignment: 'sandbox',
        pricing_metadata: { currency: 'NGN', estimated_unit_cost_ngn: 4.5, unit: 'per_sms_page' },
        docs_ref: 'https://developers.termii.com',
        operational_limits: { max_daily_requests: 15000, require_sender_id_approval: true },
        linked_core_provider_id: null,
        linked_ai_provider_id: null,
        credentials_encrypted: null,
        key_version: 1,
        key_fingerprint: null,
        secret_masked: null,
        last_rotated_at: null,
        revoked_at: null,
        circuit_state: 'closed',
        consecutive_failures: 0,
        circuit_opened_at: null,
        last_health_check_at: null,
        last_health_message: null,
        last_latency_ms: 0,
        department_code: 'CS',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'hop_hambak_smtp',
        provider_key: 'hambak_smtp',
        display_name: 'HambakTech Transactional SMTP/Mail',
        category: 'messaging_email',
        service_description: 'Transactional notification, receipt, and OTP email delivery bridged to HambakTech MailService.',
        adapter_class: 'SmtpMailBridge',
        base_url: 'https://mail.hambaktech.com.ng',
        auth_method: 'smtp_auth',
        auth_header_name: 'Authorization',
        api_version: 'smtp-tls',
        supported_operations: ['send_email', 'send_template', 'connection_probe'],
        supported_countries: ['NG', 'GLOBAL'],
        capabilities: { supports_failover: false, tls_ports: [465, 587] },
        timeout_ms: 20000,
        retry_max: 2,
        retry_backoff_ms: 300,
        rate_limit_rpm: 300,
        health_status: 'unknown',
        availability_status: 'paused',
        environment_assignment: 'sandbox',
        pricing_metadata: { currency: 'NGN', estimated_unit_cost_ngn: 0.0, unit: 'per_email' },
        docs_ref: 'https://hambaktech.com.ng',
        operational_limits: { max_daily_requests: 20000 },
        linked_core_provider_id: null,
        linked_ai_provider_id: null,
        credentials_encrypted: null,
        key_version: 1,
        key_fingerprint: null,
        secret_masked: null,
        last_rotated_at: null,
        revoked_at: null,
        circuit_state: 'closed',
        consecutive_failures: 0,
        circuit_opened_at: null,
        last_health_check_at: null,
        last_health_message: null,
        last_latency_ms: 0,
        department_code: 'TECH',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'hop_runware_ai',
        provider_key: 'runware_ai',
        display_name: 'Runware AI Media Gateway (Internal HACOS Only)',
        category: 'ai',
        service_description: 'Internal image/video generation routed exclusively through Phase F/G AiProviderGateway with CEO standalone resale lock.',
        adapter_class: 'AiGatewayBridge',
        base_url: 'https://api.runware.ai/v1',
        auth_method: 'bearer',
        auth_header_name: 'Authorization',
        api_version: 'v1',
        supported_operations: ['image_generation', 'video_generation', 'async_poll', 'health_check'],
        supported_countries: ['GLOBAL'],
        capabilities: { internal_hacos_only: true, standalone_customer_resale_blocked: true, supports_provider_cost_reporting: true },
        timeout_ms: 45000,
        retry_max: 1,
        retry_backoff_ms: 600,
        rate_limit_rpm: 60,
        health_status: 'unknown',
        availability_status: 'paused',
        environment_assignment: 'sandbox',
        pricing_metadata: { currency: 'USD', cost_basis: 'provider_reported', estimated_unit_cost_usd: 0.015 },
        docs_ref: 'https://runware.ai/docs',
        operational_limits: { require_ceo_gate_for_customer_exposure: true, max_daily_requests: 1000 },
        linked_core_provider_id: null,
        linked_ai_provider_id: null,
        credentials_encrypted: null,
        key_version: 1,
        key_fingerprint: null,
        secret_masked: null,
        last_rotated_at: null,
        revoked_at: null,
        circuit_state: 'closed',
        consecutive_failures: 0,
        circuit_opened_at: null,
        last_health_check_at: null,
        last_health_message: null,
        last_latency_ms: 0,
        department_code: 'TECH',
        created_at: now,
        updated_at: now,
      },
    ];
  }

  if (!Array.isArray(s.hacos_service_provider_routes) || s.hacos_service_provider_routes.length === 0) {
    s.hacos_service_provider_routes = [
      { id: 'hspr_airtime_1', route_code: 'RTE-AIRTIME-VTPASS', business_service_key: 'airtime', linked_adapter_key: 'telecom_vtu', country_code: 'NG', provider_key: 'vtpass', priority_order: 1, is_primary: true, is_enabled: true, failover_enabled: true, operational_limits: { max_amount_ngn: 50000 } },
      { id: 'hspr_airtime_2', route_code: 'RTE-AIRTIME-ULAMA', business_service_key: 'airtime', linked_adapter_key: 'telecom_vtu', country_code: 'NG', provider_key: 'ulamadata', priority_order: 2, is_primary: false, is_enabled: true, failover_enabled: true, operational_limits: { max_amount_ngn: 50000 } },
      { id: 'hspr_data_1', route_code: 'RTE-DATA-ULAMA', business_service_key: 'data', linked_adapter_key: 'telecom_vtu', country_code: 'NG', provider_key: 'ulamadata', priority_order: 1, is_primary: true, is_enabled: true, failover_enabled: true, operational_limits: { max_amount_ngn: 100000 } },
      { id: 'hspr_data_2', route_code: 'RTE-DATA-VTPASS', business_service_key: 'data', linked_adapter_key: 'telecom_vtu', country_code: 'NG', provider_key: 'vtpass', priority_order: 2, is_primary: false, is_enabled: true, failover_enabled: true, operational_limits: { max_amount_ngn: 100000 } },
      { id: 'hspr_nin_1', route_code: 'RTE-NIN-2SURE', business_service_key: 'nin_verify', linked_adapter_key: 'identity_kyc', country_code: 'NG', provider_key: '2sureverify', priority_order: 1, is_primary: true, is_enabled: true, failover_enabled: true, operational_limits: { require_consent: true } },
      { id: 'hspr_nin_2', route_code: 'RTE-NIN-VERIPINE', business_service_key: 'nin_verify', linked_adapter_key: 'identity_kyc', country_code: 'NG', provider_key: 'veripine', priority_order: 2, is_primary: false, is_enabled: true, failover_enabled: true, operational_limits: { require_consent: true } },
      { id: 'hspr_bvn_1', route_code: 'RTE-BVN-2SURE', business_service_key: 'bvn_verify', linked_adapter_key: 'identity_kyc', country_code: 'NG', provider_key: '2sureverify', priority_order: 1, is_primary: true, is_enabled: true, failover_enabled: true, operational_limits: { require_consent: true } },
      { id: 'hspr_pay_1', route_code: 'RTE-PAY-PAYSTACK', business_service_key: 'payment_checkout', linked_adapter_key: 'wallets_aggregate', country_code: 'NG', provider_key: 'paystack', priority_order: 1, is_primary: true, is_enabled: true, failover_enabled: true, operational_limits: { min_ngn: 100, max_ngn: 5000000 } },
      { id: 'hspr_pay_2', route_code: 'RTE-PAY-FLW', business_service_key: 'payment_checkout', linked_adapter_key: 'wallets_aggregate', country_code: 'NG', provider_key: 'flutterwave', priority_order: 2, is_primary: false, is_enabled: true, failover_enabled: true, operational_limits: { min_ngn: 100, max_ngn: 5000000 } },
      { id: 'hspr_sms_1', route_code: 'RTE-SMS-TERMII', business_service_key: 'sms_otp', linked_adapter_key: 'service_availability', country_code: 'NG', provider_key: 'termii_sms', priority_order: 1, is_primary: true, is_enabled: true, failover_enabled: false, operational_limits: { otp_only: false } },
      { id: 'hspr_mail_1', route_code: 'RTE-MAIL-SMTP', business_service_key: 'email_otp', linked_adapter_key: 'service_availability', country_code: 'NG', provider_key: 'hambak_smtp', priority_order: 1, is_primary: true, is_enabled: true, failover_enabled: false, operational_limits: { tls_required: true } },
      { id: 'hspr_ai_1', route_code: 'RTE-AI-RUNWARE', business_service_key: 'ai_media', linked_adapter_key: 'service_availability', country_code: 'NG', provider_key: 'runware_ai', priority_order: 1, is_primary: true, is_enabled: true, failover_enabled: false, operational_limits: { internal_hacos_only: true } },
    ];
  }
  if (!Array.isArray(s.hacos_outbound_provider_logs)) s.hacos_outbound_provider_logs = [];
  if (!Array.isArray(s.hacos_outbound_provider_proposals)) s.hacos_outbound_provider_proposals = [];
}

function ensurePhasePCollections() {
  const s = store();
  seedProvidersAndRoutes(s);
  return s;
}

function sanitizeProvider(p: any) {
  const { credentials_encrypted, ...safe } = p;
  return {
    ...safe,
    has_credentials: Boolean(credentials_encrypted && String(credentials_encrypted).trim() !== ''),
  };
}

function scrubSensitive(val: any): any {
  if (!val || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(scrubSensitive);
  const blocked = new Set(['api_key', 'secret_key', 'public_key', 'password', 'webhook_secret', 'token', 'authorization', 'credentials', 'credentials_encrypted']);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(val)) {
    if (blocked.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else if (v && typeof v === 'object') {
      out[k] = scrubSensitive(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function isDeptAllowed(ctx: ExpressKnowledgeCtx, deptCode: string): boolean {
  if (!ctx.is_department_scoped) return true;
  return ctx.scoped_departments.map((d) => d.toUpperCase()).includes(deptCode.toUpperCase());
}

export function getOutboundOverview(ctx: ExpressKnowledgeCtx) {
  const s = ensurePhasePCollections();
  const visibleProviders = (s.hacos_outbound_providers as any[])
    .filter((p) => isDeptAllowed(ctx, String(p.department_code || 'TECH')))
    .map(sanitizeProvider);

  const routes = s.hacos_service_provider_routes as any[];
  const logs = (s.hacos_outbound_provider_logs as any[]).slice(0, 60);
  const proposals = (s.hacos_outbound_provider_proposals as any[]).filter((pr) =>
    isDeptAllowed(ctx, String(pr.department_code || 'TECH'))
  );

  return {
    status: 200,
    data: {
      summary: {
        providers_count: visibleProviders.length,
        active_providers_count: visibleProviders.filter((p) => p.availability_status === 'active').length,
        healthy_providers_count: visibleProviders.filter((p) => p.health_status === 'healthy').length,
        open_circuits_count: visibleProviders.filter((p) => p.circuit_state === 'open').length,
        credentials_configured_count: visibleProviders.filter((p) => p.has_credentials).length,
        routes_count: routes.length,
        logs_count: logs.length,
        awaiting_approval_proposals: proposals.filter((pr) => pr.status === 'awaiting_approval').length,
        outbound_boundary_isolated: true,
      },
      providers: visibleProviders,
      routes,
      logs,
      proposals,
      categories: [...OUTBOUND_CATEGORIES],
      auth_methods: [...OUTBOUND_AUTH_METHODS],
    },
  };
}

export function saveOutboundProvider(
  ctx: ExpressKnowledgeCtx,
  body: Record<string, any>,
  existingProviderKey?: string
) {
  const s = ensurePhasePCollections();
  const providerKey = String(existingProviderKey || body.provider_key || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  const existing = providerKey
    ? (s.hacos_outbound_providers as any[]).find((p) => p.provider_key === providerKey)
    : null;

  if (existingProviderKey && !existing) {
    return { status: 404, error: 'Outbound provider not found.' };
  }
  if (!providerKey || (!existing && (!body.display_name || !body.base_url))) {
    return { status: 422, error: 'provider_key, display_name, and base_url are required.' };
  }

  const targetUrl = String(body.base_url || existing?.base_url || '').trim();
  try {
    assertSafeProviderUrl(targetUrl);
  } catch (err: any) {
    return { status: 422, code: 'SSRF_HOST_BLOCKED', error: err?.message || 'Blocked SSRF URL.' };
  }

  const deptCode = String(body.department_code || existing?.department_code || 'TECH').toUpperCase();
  if (!isDeptAllowed(ctx, deptCode)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const envAssign = String(body.environment_assignment || existing?.environment_assignment || 'sandbox').toLowerCase();
  if (!['sandbox', 'staging', 'production'].includes(envAssign)) {
    return { status: 422, error: 'Invalid environment_assignment.' };
  }

  const oldLimits = existing?.operational_limits || {};
  const newLimits = body.operational_limits && typeof body.operational_limits === 'object' ? body.operational_limits : oldLimits;
  const maxSingle = Number(newLimits.max_single_amount_ngn || 0);
  const maxDaily = Number(newLimits.max_daily_requests || 0);

  const promotingProd = envAssign === 'production' && (!existing || existing.environment_assignment !== 'production');
  const raisingCeiling =
    (maxSingle > SAFE_SINGLE_AMOUNT_CEILING_NGN && maxSingle > Number(oldLimits.max_single_amount_ngn || 0)) ||
    (maxDaily > SAFE_DAILY_REQUESTS_CEILING && maxDaily > Number(oldLimits.max_daily_requests || 0));

  if (promotingProd || raisingCeiling) {
    const approvalId = String(body.approval_id || '').trim();
    const changeType = promotingProd ? 'outbound_provider_production_promote' : 'outbound_provider_limit_raise';
    let verified = false;
    if (approvalId) {
      const apr = (s.hacos_approvals || []).find((a: any) => a.id === approvalId);
      if (!apr) return { status: 422, code: 'APPROVAL_NOT_FOUND', error: 'Referenced approval record does not exist.' };
      if (!['approved', 'executed'].includes(String(apr.status))) {
        return { status: 422, code: 'APPROVAL_NOT_APPROVED', error: `Approval status is '${apr.status}', not approved.` };
      }
      verified = true;
    }
    if (!verified) {
      const now = new Date().toISOString();
      const propId = 'opp_' + crypto.randomBytes(6).toString('hex');
      const propCode = `OPP-${now.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const tier = promotingProd ? 4 : 3;
      const aprId = 'apr_' + crypto.randomBytes(6).toString('hex');
      const reqChanges = {
        provider_key: providerKey,
        environment_assignment: envAssign,
        operational_limits: newLimits,
        base_url: targetUrl,
      };
      const sha = crypto.createHash('sha256').update(JSON.stringify(reqChanges)).digest('hex');
      const apr = {
        id: aprId,
        approval_code: `APR-${now.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        tier,
        action_type: changeType,
        resource_type: 'outbound_provider',
        resource_id: existing?.id || propId,
        department_code: deptCode,
        country_code: ctx.country_scope || 'NG',
        risk_level: promotingProd ? 'critical' : 'high',
        reason: String(body.rationale || `Requesting ${changeType} for '${providerKey}'.`),
        requested_by_type: 'human',
        requested_by_user_id: ctx.user_id,
        required_role: promotingProd ? 'ceo' : 'dept_head',
        payload_snapshot: reqChanges,
        payload_sha256: sha,
        status: 'pending',
        expires_at: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
        created_at: now,
      };
      if (!Array.isArray(s.hacos_approvals)) s.hacos_approvals = [];
      s.hacos_approvals.unshift(apr);

      const proposal = {
        id: propId,
        proposal_code: propCode,
        provider_key: providerKey,
        change_type: changeType,
        department_code: deptCode,
        country_code: ctx.country_scope || 'NG',
        rationale: apr.reason,
        requested_changes: reqChanges,
        approval_tier: tier,
        approval_id: aprId,
        status: 'awaiting_approval',
        proposed_by_user_id: ctx.user_id,
        created_at: now,
      };
      s.hacos_outbound_provider_proposals.unshift(proposal);
      appendAudit(ctx.user_id, 'HACOS_OUTBOUND_PROVIDER_APPROVAL_REQUIRED', 'outbound_provider_proposal', propId, { provider_key: providerKey, change_type: changeType }, 'escalated');
      db.saveDatabase();
      return { status: 201, data: { approval_required: true, proposal, approval: apr } };
    }
  }

  const credsIn = body.credentials && typeof body.credentials === 'object' ? body.credentials : null;
  if (credsIn && Object.keys(credsIn).length > 0 && !ctx.permissions.includes('*') && !ctx.is_ceo && !ctx.permissions.includes('hacos.providers.manage')) {
    return { status: 403, code: 'FORBIDDEN', error: 'hacos.providers.manage permission required to store credentials.' };
  }

  const now = new Date().toISOString();
  let credEncrypted = existing?.credentials_encrypted || null;
  let keyVersion = Number(existing?.key_version || 1);
  let keyFingerprint = existing?.key_fingerprint || null;
  let secretMasked = existing?.secret_masked || null;
  let lastRotatedAt = existing?.last_rotated_at || null;
  let revokedAt = existing?.revoked_at || null;

  if (credsIn && Object.keys(credsIn).length > 0) {
    const cleanCreds: Record<string, string> = {};
    for (const [k, v] of Object.entries(credsIn)) {
      if (typeof v === 'string' && v.trim()) cleanCreds[k] = v.trim();
    }
    const primary = cleanCreds.secret_key || cleanCreds.api_key || cleanCreds.password || Object.values(cleanCreds)[0] || '';
    if (primary) {
      credEncrypted = encryptOutboundSecret(JSON.stringify(cleanCreds), keyVersion);
      keyFingerprint = fingerprintOutboundSecret(primary);
      secretMasked = maskSecret(primary);
      lastRotatedAt = now;
      revokedAt = null;
    }
  }

  if (existing) {
    Object.assign(existing, {
      display_name: body.display_name ? String(body.display_name).trim().slice(0, 120) : existing.display_name,
      category: OUTBOUND_CATEGORIES.includes(body.category) ? body.category : existing.category,
      service_description: body.service_description !== undefined ? String(body.service_description) : existing.service_description,
      adapter_class: body.adapter_class ? String(body.adapter_class) : existing.adapter_class,
      base_url: targetUrl,
      auth_method: OUTBOUND_AUTH_METHODS.includes(body.auth_method) ? body.auth_method : existing.auth_method,
      auth_header_name: body.auth_header_name ? String(body.auth_header_name) : existing.auth_header_name,
      api_version: body.api_version ? String(body.api_version) : existing.api_version,
      supported_operations: Array.isArray(body.supported_operations) ? body.supported_operations : existing.supported_operations,
      supported_countries: Array.isArray(body.supported_countries) ? body.supported_countries : existing.supported_countries,
      capabilities: body.capabilities && typeof body.capabilities === 'object' ? body.capabilities : existing.capabilities,
      timeout_ms: body.timeout_ms ? Math.max(1000, Math.min(60000, Number(body.timeout_ms))) : existing.timeout_ms,
      retry_max: body.retry_max !== undefined ? Math.max(0, Math.min(5, Number(body.retry_max))) : existing.retry_max,
      rate_limit_rpm: body.rate_limit_rpm ? Math.max(1, Math.min(10000, Number(body.rate_limit_rpm))) : existing.rate_limit_rpm,
      availability_status: ['active', 'paused', 'degraded', 'disabled', 'maintenance'].includes(body.availability_status)
        ? body.availability_status
        : existing.availability_status,
      environment_assignment: envAssign,
      pricing_metadata: body.pricing_metadata && typeof body.pricing_metadata === 'object' ? body.pricing_metadata : existing.pricing_metadata,
      docs_ref: body.docs_ref !== undefined ? body.docs_ref : existing.docs_ref,
      operational_limits: newLimits,
      credentials_encrypted: credEncrypted,
      key_version: keyVersion,
      key_fingerprint: keyFingerprint,
      secret_masked: secretMasked,
      last_rotated_at: lastRotatedAt,
      revoked_at: revokedAt,
      department_code: deptCode,
      updated_at: now,
    });
    appendAudit(ctx.user_id, 'HACOS_OUTBOUND_PROVIDER_UPDATED', 'outbound_provider', existing.id, { provider_key: providerKey, environment_assignment: envAssign });
    db.saveDatabase();
    return { status: 200, data: { approval_required: false, provider: sanitizeProvider(existing) } };
  }

  const created = {
    id: 'hop_' + crypto.randomBytes(6).toString('hex'),
    provider_key: providerKey,
    display_name: String(body.display_name).trim().slice(0, 120),
    category: OUTBOUND_CATEGORIES.includes(body.category) ? body.category : 'custom_http',
    service_description: String(body.service_description || ''),
    adapter_class: String(body.adapter_class || 'CoreProviderBridgeAdapter'),
    base_url: targetUrl,
    auth_method: OUTBOUND_AUTH_METHODS.includes(body.auth_method) ? body.auth_method : 'bearer',
    auth_header_name: String(body.auth_header_name || 'Authorization'),
    api_version: String(body.api_version || 'v1'),
    supported_operations: Array.isArray(body.supported_operations) ? body.supported_operations : ['health_check'],
    supported_countries: Array.isArray(body.supported_countries) ? body.supported_countries : ['NG'],
    capabilities: body.capabilities || {},
    timeout_ms: Math.max(1000, Math.min(60000, Number(body.timeout_ms || 30000))),
    retry_max: Math.max(0, Math.min(5, Number(body.retry_max ?? 2))),
    retry_backoff_ms: 350,
    rate_limit_rpm: Math.max(1, Math.min(10000, Number(body.rate_limit_rpm || 120))),
    health_status: 'unknown',
    availability_status: ['active', 'paused', 'degraded', 'disabled', 'maintenance'].includes(body.availability_status)
      ? body.availability_status
      : 'paused',
    environment_assignment: envAssign,
    pricing_metadata: body.pricing_metadata || {},
    docs_ref: body.docs_ref || null,
    operational_limits: newLimits,
    linked_core_provider_id: null,
    linked_ai_provider_id: null,
    credentials_encrypted: credEncrypted,
    key_version: keyVersion,
    key_fingerprint: keyFingerprint,
    secret_masked: secretMasked,
    last_rotated_at: lastRotatedAt,
    revoked_at: null,
    circuit_state: 'closed',
    consecutive_failures: 0,
    circuit_opened_at: null,
    last_health_check_at: null,
    last_health_message: null,
    last_latency_ms: 0,
    department_code: deptCode,
    created_at: now,
    updated_at: now,
  };
  s.hacos_outbound_providers.push(created);
  appendAudit(ctx.user_id, 'HACOS_OUTBOUND_PROVIDER_CREATED', 'outbound_provider', created.id, { provider_key: providerKey });
  db.saveDatabase();
  return { status: 201, data: { approval_required: false, provider: sanitizeProvider(created) } };
}

export function rotateOutboundCredentials(ctx: ExpressKnowledgeCtx, providerKey: string, body: Record<string, any>) {
  const s = ensurePhasePCollections();
  const prov = (s.hacos_outbound_providers as any[]).find((p) => p.provider_key === providerKey);
  if (!prov) return { status: 404, error: 'Outbound provider not found.' };
  if (!isDeptAllowed(ctx, String(prov.department_code || 'TECH'))) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const creds: Record<string, string> = {};
  const sourceObj = body.credentials && typeof body.credentials === 'object' ? body.credentials : body;
  for (const k of ['api_key', 'secret_key', 'public_key', 'password', 'webhook_secret']) {
    if (typeof sourceObj[k] === 'string' && sourceObj[k].trim()) {
      creds[k] = sourceObj[k].trim();
    }
  }
  const primary = creds.secret_key || creds.api_key || creds.password;
  if (!primary) return { status: 422, error: 'New credentials (api_key or secret_key) required for rotation.' };

  const nextVersion = Number(prov.key_version || 1) + 1;
  const now = new Date().toISOString();
  prov.credentials_encrypted = encryptOutboundSecret(JSON.stringify(creds), nextVersion);
  prov.key_version = nextVersion;
  prov.key_fingerprint = fingerprintOutboundSecret(primary);
  prov.secret_masked = maskSecret(primary);
  prov.last_rotated_at = now;
  prov.revoked_at = null;
  prov.updated_at = now;

  appendAudit(ctx.user_id, 'HACOS_OUTBOUND_CREDENTIAL_ROTATED', 'outbound_provider', prov.id, { provider_key: providerKey, key_version: nextVersion, secret_masked: prov.secret_masked });
  db.saveDatabase();
  return { status: 200, data: { provider: sanitizeProvider(prov) } };
}

export function revokeOutboundCredentials(ctx: ExpressKnowledgeCtx, providerKey: string, body: Record<string, any>) {
  const s = ensurePhasePCollections();
  const prov = (s.hacos_outbound_providers as any[]).find((p) => p.provider_key === providerKey);
  if (!prov) return { status: 404, error: 'Outbound provider not found.' };
  if (!isDeptAllowed(ctx, String(prov.department_code || 'TECH'))) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const now = new Date().toISOString();
  prov.credentials_encrypted = null;
  prov.key_fingerprint = null;
  prov.secret_masked = null;
  prov.revoked_at = now;
  prov.availability_status = 'paused';
  prov.health_status = 'unknown';
  prov.updated_at = now;

  appendAudit(ctx.user_id, 'HACOS_OUTBOUND_CREDENTIAL_REVOKED', 'outbound_provider', prov.id, { provider_key: providerKey, reason: String(body.reason || 'Operator revocation') });
  db.saveDatabase();
  return { status: 200, data: { provider: sanitizeProvider(prov) } };
}

export function saveOutboundRoute(ctx: ExpressKnowledgeCtx, body: Record<string, any>) {
  const s = ensurePhasePCollections();
  const serviceKey = String(body.business_service_key || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  const providerKey = String(body.provider_key || '').trim().toLowerCase();
  const countryCode = String(body.country_code || 'NG').trim().toUpperCase() || 'NG';
  const adapterKey = String(body.linked_adapter_key || 'service_availability').trim();
  const priorityOrder = Math.max(1, Math.min(100, Number(body.priority_order || 1)));
  const isPrimary = Boolean(body.is_primary);
  const isEnabled = body.is_enabled !== undefined ? Boolean(body.is_enabled) : true;
  const failoverEnabled = body.failover_enabled !== undefined ? Boolean(body.failover_enabled) : true;

  if (!serviceKey || !providerKey) return { status: 422, error: 'business_service_key and provider_key are required.' };
  const prov = (s.hacos_outbound_providers as any[]).find((p) => p.provider_key === providerKey);
  if (!prov) return { status: 404, error: `Provider '${providerKey}' not found.` };
  if (!isDeptAllowed(ctx, String(prov.department_code || 'TECH'))) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const routes: any[] = s.hacos_service_provider_routes;
  if (isPrimary) {
    for (const r of routes) {
      if (r.business_service_key === serviceKey && r.country_code === countryCode) r.is_primary = false;
    }
  }

  let route = routes.find((r) => r.business_service_key === serviceKey && r.provider_key === providerKey && r.country_code === countryCode);
  if (route) {
    Object.assign(route, {
      linked_adapter_key: adapterKey,
      priority_order: priorityOrder,
      is_primary: isPrimary,
      is_enabled: isEnabled,
      failover_enabled: failoverEnabled,
      operational_limits: body.operational_limits || route.operational_limits || {},
    });
  } else {
    route = {
      id: 'hspr_' + crypto.randomBytes(6).toString('hex'),
      route_code: `RTE-${serviceKey.slice(0, 6).toUpperCase()}-${providerKey.slice(0, 6).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      business_service_key: serviceKey,
      linked_adapter_key: adapterKey,
      country_code: countryCode,
      provider_key: providerKey,
      priority_order: priorityOrder,
      is_primary: isPrimary,
      is_enabled: isEnabled,
      failover_enabled: failoverEnabled,
      operational_limits: body.operational_limits || {},
    };
    routes.push(route);
  }

  appendAudit(ctx.user_id, 'HACOS_OUTBOUND_ROUTE_SAVED', 'outbound_route', route.id, { business_service_key: serviceKey, provider_key: providerKey, priority_order: priorityOrder, is_enabled: isEnabled });
  db.saveDatabase();
  return { status: 200, data: { route } };
}

export function testOutboundProviderHealth(ctx: ExpressKnowledgeCtx, providerKey: string) {
  const s = ensurePhasePCollections();
  const prov = (s.hacos_outbound_providers as any[]).find((p) => p.provider_key === providerKey);
  if (!prov) return { status: 404, error: 'Outbound provider not found.' };
  if (!isDeptAllowed(ctx, String(prov.department_code || 'TECH'))) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const creds = decryptOutboundSecret(prov.credentials_encrypted);
  const hasVaultCreds = Boolean(creds.api_key || creds.secret_key || creds.password);
  const hasCoreCreds = Boolean(prov.linked_core_provider_id && (s.providers || []).some((cp: any) => cp.id === prov.linked_core_provider_id && (cp.api_key || cp.secret_key)));
  const configured = hasVaultCreds || hasCoreCreds;
  const now = new Date().toISOString();

  const healthResult = !configured
    ? {
        ok: false,
        health_status: 'degraded',
        execution_mode: 'unconfigured',
        latency_ms: 1,
        http_status: null,
        message: 'No active encrypted vault or core credentials configured; live upstream call blocked.',
        normalized_error_code: 'CREDENTIALS_NOT_CONFIGURED',
      }
    : {
        ok: true,
        health_status: 'healthy',
        execution_mode: 'simulated_sandbox',
        latency_ms: 14,
        http_status: 200,
        message: 'Outbound provider adapter validated in preview sandbox with encrypted credential presence (no external live charge).',
        normalized_error_code: null,
      };

  prov.health_status = healthResult.health_status;
  prov.last_health_check_at = now;
  prov.last_health_message = healthResult.message;
  prov.last_latency_ms = healthResult.latency_ms;

  s.hacos_outbound_provider_logs.unshift({
    id: 'hopl_' + crypto.randomBytes(6).toString('hex'),
    request_id: 'hlth_' + crypto.randomBytes(4).toString('hex'),
    idempotency_key: null,
    business_service_key: 'health_probe',
    operation: 'health_check',
    provider_key: providerKey,
    fallback_from_provider_key: null,
    attempt_number: 1,
    execution_mode: 'health_probe',
    environment_assignment: prov.environment_assignment,
    status: healthResult.ok ? 'success' : 'unconfigured',
    normalized_error_code: healthResult.normalized_error_code,
    http_status: healthResult.http_status,
    latency_ms: healthResult.latency_ms,
    usage_units: 0,
    estimated_cost_ngn: 0,
    estimated_cost_usd: 0,
    request_summary: { probe: 'health_check' },
    response_summary: { message: healthResult.message, execution_mode: healthResult.execution_mode },
    actor_user_id: ctx.user_id,
    created_at: now,
  });

  db.saveDatabase();
  return { status: 200, data: { provider: sanitizeProvider(prov), health_result: healthResult } };
}

export function resetOutboundCircuit(ctx: ExpressKnowledgeCtx, providerKey: string) {
  const s = ensurePhasePCollections();
  const prov = (s.hacos_outbound_providers as any[]).find((p) => p.provider_key === providerKey);
  if (!prov) return { status: 404, error: 'Outbound provider not found.' };
  if (!isDeptAllowed(ctx, String(prov.department_code || 'TECH'))) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }
  prov.circuit_state = 'closed';
  prov.consecutive_failures = 0;
  prov.circuit_opened_at = null;
  prov.health_status = 'unknown';
  appendAudit(ctx.user_id, 'HACOS_OUTBOUND_CIRCUIT_RESET', 'outbound_provider', prov.id, { provider_key: providerKey });
  db.saveDatabase();
  return { status: 200, data: { provider: sanitizeProvider(prov) } };
}

export function executeOutboundPreview(ctx: ExpressKnowledgeCtx, body: Record<string, any>) {
  const s = ensurePhasePCollections();
  const serviceKey = String(body.business_service_key || '').trim().toLowerCase();
  const operation = String(body.operation || '').trim().toLowerCase();
  const countryCode = String(body.country_code || 'NG').trim().toUpperCase();
  const mode = String(body.mode || 'sandbox_test').trim().toLowerCase();
  const idempotencyKey = body.idempotency_key ? String(body.idempotency_key).trim() : null;

  if (!serviceKey || !operation) return { status: 422, error: 'business_service_key and operation are required.' };

  // 1. Idempotency replay guard FIRST
  if (idempotencyKey) {
    const prior = (s.hacos_outbound_provider_logs as any[]).find(
      (l) => l.business_service_key === serviceKey && l.idempotency_key === idempotencyKey
    );
    if (prior) {
      return {
        status: 200,
        data: {
          ok: prior.status === 'success',
          idempotent_replay: true,
          request_id: prior.request_id,
          provider_key: prior.provider_key,
          fallback_from_provider_key: prior.fallback_from_provider_key,
          execution_mode: prior.execution_mode,
          status: prior.status,
          normalized_error_code: prior.normalized_error_code,
          estimated_cost_ngn: Number(prior.estimated_cost_ngn || 0),
          estimated_cost_usd: Number(prior.estimated_cost_usd || 0),
          response_summary: prior.response_summary || {},
        },
      };
    }
  }

  const routes = (s.hacos_service_provider_routes as any[])
    .filter((r) => r.business_service_key === serviceKey && r.country_code === countryCode && r.is_enabled)
    .sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0) || Number(a.priority_order) - Number(b.priority_order));

  if (routes.length === 0) {
    return { status: 422, code: 'OUTBOUND_ROUTE_UNAVAILABLE', error: `No enabled routes for '${serviceKey}' (${countryCode}).` };
  }

  const reqId = 'out_' + crypto.randomBytes(6).toString('hex');
  const now = new Date().toISOString();
  const simMap = body.simulate_provider_failures && typeof body.simulate_provider_failures === 'object' ? body.simulate_provider_failures : {};
  const scrubbedReq = scrubSensitive(body.payload || { operation, country_code: countryCode });
  let fallbackFrom: string | null = null;
  let attemptsTotal = 0;
  let lastFailMsg = 'All routes failed';
  let lastErrCode = 'OUTBOUND_EXECUTION_FAILED';
  let lastMode = mode === 'dry_run' ? 'dry_run' : 'simulated_sandbox';

  for (let i = 0; i < routes.length; i++) {
    const r = routes[i];
    const prov = (s.hacos_outbound_providers as any[]).find((p) => p.provider_key === r.provider_key);
    if (!prov || prov.availability_status === 'disabled') continue;
    if (mode === 'live' && prov.environment_assignment !== 'production') continue;

    if (prov.circuit_state === 'open') {
      const openedMs = prov.circuit_opened_at ? Date.parse(prov.circuit_opened_at) : 0;
      if (Date.now() - openedMs < CIRCUIT_COOLDOWN_MS) {
        if (!fallbackFrom) fallbackFrom = prov.provider_key;
        continue;
      }
      prov.circuit_state = 'half_open';
    }

    if (Array.isArray(prov.supported_operations) && prov.supported_operations.length > 0 && !prov.supported_operations.includes(operation)) {
      return {
        status: 422,
        code: 'PROVIDER_VALIDATION_ERROR',
        error: `Operation '${operation}' is not supported by provider '${prov.provider_key}'.`,
      };
    }

    const reqPayload = body.payload && typeof body.payload === 'object' ? body.payload : {};
    const maxSingle = Number(prov.operational_limits?.max_single_amount_ngn || 0);
    if (maxSingle > 0 && Number(reqPayload.amount_ngn || 0) > maxSingle) {
      return {
        status: 422,
        code: 'PROVIDER_VALIDATION_ERROR',
        error: `Requested amount exceeds operational ceiling (NGN ${maxSingle}).`,
      };
    }

    const maxRetries = Math.max(0, Math.min(3, Number(prov.retry_max ?? 1)));
    let succeeded = false;
    let simErr = simMap[prov.provider_key] || (i === 0 ? body.simulate_error : '');

    for (let t = 0; t <= maxRetries; t++) {
      attemptsTotal++;
      if (simErr) {
        const errUp = String(simErr).toUpperCase();
        lastErrCode = errUp === 'PROVIDER_RATE_LIMITED' ? 'PROVIDER_RATE_LIMITED' : errUp === 'PROVIDER_AUTH_FAILED' ? 'PROVIDER_AUTH_FAILED' : 'UPSTREAM_TIMEOUT';
        lastFailMsg = `Simulated provider error (${errUp}) triggered on '${prov.provider_key}'.`;
        const retryable = lastErrCode !== 'PROVIDER_AUTH_FAILED';
        if (!retryable) break;
      } else {
        succeeded = true;
        break;
      }
    }

    if (succeeded) {
      const creds = decryptOutboundSecret(prov.credentials_encrypted);
      const hasCreds = Boolean(creds.api_key || creds.secret_key || creds.password);
      if (mode === 'live' && !hasCreds) {
        lastMode = 'unconfigured';
        lastErrCode = 'CREDENTIALS_NOT_CONFIGURED';
        lastFailMsg = `Live execution blocked: '${prov.provider_key}' has no active encrypted credentials in vault.`;
        if (!fallbackFrom) fallbackFrom = prov.provider_key;
        if (!r.failover_enabled) break;
        continue;
      }

      prov.circuit_state = 'closed';
      prov.consecutive_failures = 0;
      prov.circuit_opened_at = null;
      prov.health_status = 'healthy';
      prov.last_latency_ms = 18;

      const execMode = mode === 'dry_run' ? 'dry_run' : 'simulated_sandbox';
      const estNgn = Number(reqPayload.estimated_cost_ngn ?? prov.pricing_metadata?.estimated_unit_cost_ngn ?? 0);
      const estUsd = Number(reqPayload.estimated_cost_usd ?? prov.pricing_metadata?.estimated_unit_cost_usd ?? 0);
      const message = `Sandbox/dry-run validation completed via ${prov.adapter_class} (not a live customer/provider charge).`;

      s.hacos_outbound_provider_logs.unshift({
        id: 'hopl_' + crypto.randomBytes(6).toString('hex'),
        request_id: reqId,
        idempotency_key: idempotencyKey,
        business_service_key: serviceKey,
        operation,
        provider_key: prov.provider_key,
        fallback_from_provider_key: fallbackFrom,
        attempt_number: attemptsTotal,
        execution_mode: execMode,
        environment_assignment: prov.environment_assignment,
        status: 'success',
        normalized_error_code: null,
        http_status: 200,
        latency_ms: 18,
        usage_units: Number(reqPayload.usage_units || 1),
        estimated_cost_ngn: estNgn,
        estimated_cost_usd: estUsd,
        request_summary: scrubbedReq,
        response_summary: scrubSensitive({ message, simulated_sandbox: true, provider_key: prov.provider_key }),
        actor_user_id: ctx.user_id,
        created_at: now,
      });
      db.saveDatabase();

      return {
        status: 200,
        data: {
          ok: true,
          idempotent_replay: false,
          failover_used: Boolean(fallbackFrom),
          attempts_total: attemptsTotal,
          request_id: reqId,
          provider_key: prov.provider_key,
          fallback_from_provider_key: fallbackFrom,
          execution_mode: execMode,
          status: 'success',
          latency_ms: 18,
          estimated_cost_ngn: estNgn,
          estimated_cost_usd: estUsd,
          message,
          data: { simulated_sandbox: true, provider_key: prov.provider_key, adapter_class: prov.adapter_class, operation },
        },
      };
    }

    prov.consecutive_failures = Number(prov.consecutive_failures || 0) + 1;
    if (prov.consecutive_failures >= CIRCUIT_FAILURE_THRESHOLD) {
      prov.circuit_state = 'open';
      prov.circuit_opened_at = now;
      prov.health_status = 'unhealthy';
    } else {
      prov.health_status = 'degraded';
    }
    if (!fallbackFrom) fallbackFrom = prov.provider_key;
    if (!r.failover_enabled) break;
  }

  const finalProv = fallbackFrom || routes[0].provider_key;
  s.hacos_outbound_provider_logs.unshift({
    id: 'hopl_' + crypto.randomBytes(6).toString('hex'),
    request_id: reqId,
    idempotency_key: idempotencyKey,
    business_service_key: serviceKey,
    operation,
    provider_key: finalProv,
    fallback_from_provider_key: fallbackFrom,
    attempt_number: Math.max(1, attemptsTotal),
    execution_mode: lastMode,
    environment_assignment: 'sandbox',
    status: lastMode === 'unconfigured' ? 'unconfigured' : 'failed',
    normalized_error_code: lastErrCode,
    http_status: 504,
    latency_ms: 25,
    usage_units: 0,
    estimated_cost_ngn: 0,
    estimated_cost_usd: 0,
    request_summary: scrubbedReq,
    response_summary: scrubSensitive({ message: lastFailMsg }),
    actor_user_id: ctx.user_id,
    created_at: now,
  });
  db.saveDatabase();

  return {
    status: 200,
    data: {
      ok: false,
      idempotent_replay: false,
      failover_used: routes.length > 1,
      attempts_total: attemptsTotal,
      request_id: reqId,
      provider_key: finalProv,
      execution_mode: lastMode,
      status: lastMode === 'unconfigured' ? 'unconfigured' : 'failed',
      normalized_error_code: lastErrCode,
      message: lastFailMsg,
    },
  };
}
