/**
 * @file server/services/publicApiGatewayService.ts
 * Express Preview Parity Service for HACOS Phase Q — Inbound Public API Gateway.
 *
 * Security & Boundary Guarantees:
 * - Strictly serves approved consumer endpoints under `/api/v1/public/*` ONLY.
 * - Completely isolated from `/api/v1/hacos/*`, `/api/admin/*`, and internal workflows.
 * - Fail-closed master CEO gate (`customer_api_access_enabled = false` -> 403 PUBLIC_API_DISABLED).
 * - Fail-closed live wallet billing (`live_wallet_billing_enabled = false` -> 403 LIVE_WALLET_BILLING_DISABLED).
 * - Standalone Runware API resale remains hard-blocked (`403 RUNWARE_STANDALONE_RESALE_BLOCKED`).
 * - Rejects internal human JWTs; requires active SHA-256 hashed consumer API key (`hbk_*`).
 * - Enforces IP allowlist (exact & IPv4 CIDR), scope isolation, payload size limits, per-key RPM,
 *   daily & monthly quotas, abuse lockout throttling, correlation ID (`X-Request-Id`),
 *   and transaction idempotency (`Idempotency-Key` + `409 IDEMPOTENCY_CONFLICT`).
 * - Bridges outbound fulfillment through Phase P (`executeOutboundPreview`) without exposing
 *   internal credentials or wholesale provider costs.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import { executeOutboundPreview } from './hacosOutboundProviderService.js';
import type { ExpressKnowledgeCtx } from './hacosKnowledgeService.js';
import { dispatchWebhookEvent, listPublicApprovedPricing } from './hacosPhase5aService.js';

export const PUBLIC_API_VALID_SCOPES = [
  'public:read',
  'catalog:read',
  'account:read',
  'telecom:read',
  'telecom:write',
  'bills:read',
  'bills:write',
  'education:write',
  'identity:verify',
  'printing:read',
] as const;

const ABUSE_WINDOW_MS = 15 * 60 * 1000;
const ABUSE_THRESHOLD = 5;
const ABUSE_LOCKOUT_MS = 15 * 60 * 1000;

const SEEDED_DATA_PLANS = [
  { network: 'MTN', plan_code: 'MTN-500MB-30D', name: 'MTN SME 500MB (30 Days)', amount_ngn: 180 },
  { network: 'MTN', plan_code: 'MTN-1GB-30D', name: 'MTN SME 1GB (30 Days)', amount_ngn: 350 },
  { network: 'MTN', plan_code: 'MTN-2GB-30D', name: 'MTN SME 2GB (30 Days)', amount_ngn: 700 },
  { network: 'AIRTEL', plan_code: 'AIR-1GB-30D', name: 'Airtel Corporate 1GB (30 Days)', amount_ngn: 340 },
  { network: 'GLO', plan_code: 'GLO-1GB-30D', name: 'Glo Cloud 1GB (30 Days)', amount_ngn: 310 },
  { network: '9MOBILE', plan_code: '9MOB-1GB-30D', name: '9mobile Data 1GB (30 Days)', amount_ngn: 320 },
];

export interface PublicApiEndpointRecord {
  id: string;
  endpoint_key: string;
  http_method: 'GET' | 'POST';
  path_pattern: string;
  service_category: string;
  summary: string;
  description: string;
  required_scope: string;
  outbound_service_code: string | null;
  linked_commercial_service_code: string | null;
  requires_wallet_billing: boolean;
  is_runware_derived: boolean;
  sandbox_supported: boolean;
  production_supported: boolean;
  is_enabled: boolean;
  rate_limit_rpm: number;
  max_payload_bytes: number;
  request_schema: Record<string, any>;
  response_example: Record<string, any>;
  error_codes: string[];
  updated_at?: string;
}

function store(): any {
  return db.data as any;
}

function getGate() {
  const s = store();
  if (!s.hacos_commercial_authorizations) {
    s.hacos_commercial_authorizations = {
      id: 'hcauth_default_gate',
      policy_key: 'commercial_api_gate',
      customer_api_access_enabled: false,
      live_wallet_billing_enabled: false,
      runware_standalone_api_blocked: true,
      runware_written_permission_verified: false,
      written_permission_reference: null,
      terms_review_notes:
        'Provider-backed customer API commercialization disabled by default pending explicit CEO/Owner authorization.',
      approved_by_ceo_user_id: null,
      approved_by_ceo_name: null,
      approved_at: null,
    };
  }
  return s.hacos_commercial_authorizations;
}

function appendAudit(
  actorId: string,
  action: string,
  resourceType: string,
  resourceId: string,
  details: Record<string, unknown>,
  status = 'success'
) {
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

function seedPublicTariffs(s: any) {
  const services: any[] = (s.hacos_commercial_services ||= []);
  const seeds = [
    {
      id: 'csrv_pub_airtime',
      service_code: 'PUB-AIRTIME',
      service_name: 'Public API Telecom Airtime Vend',
      description: 'Approved partner airtime top-up tariff via Phase P telecom failover.',
      category: 'telecom',
      plan_tier: 'payg',
      pricing_unit: 'per_request',
      internal_provider_cost_usd: 0.005,
      customer_price_usd: 0.015,
      customer_price_ngn: 25.0,
      min_charge_usd: 0.01,
      usage_allowance: 0,
      currency_code: 'NGN',
      availability_status: 'paused',
      current_version: 1,
      effective_date: '2026-12-01',
    },
    {
      id: 'csrv_pub_data',
      service_code: 'PUB-DATA',
      service_name: 'Public API Mobile Data Vend',
      description: 'Approved partner data bundle tariff via Phase P telecom failover.',
      category: 'telecom',
      plan_tier: 'payg',
      pricing_unit: 'per_request',
      internal_provider_cost_usd: 0.01,
      customer_price_usd: 0.03,
      customer_price_ngn: 50.0,
      min_charge_usd: 0.01,
      usage_allowance: 0,
      currency_code: 'NGN',
      availability_status: 'paused',
      current_version: 1,
      effective_date: '2026-12-01',
    },
    {
      id: 'csrv_pub_elec',
      service_code: 'PUB-ELECTRICITY',
      service_name: 'Public API Electricity Bill Payment',
      description: 'Approved electricity meter vend tariff via VTpass outbound adapter.',
      category: 'bills',
      plan_tier: 'payg',
      pricing_unit: 'per_request',
      internal_provider_cost_usd: 0.02,
      customer_price_usd: 0.0625,
      customer_price_ngn: 100.0,
      min_charge_usd: 0.02,
      usage_allowance: 0,
      currency_code: 'NGN',
      availability_status: 'paused',
      current_version: 1,
      effective_date: '2026-12-01',
    },
    {
      id: 'csrv_pub_exam',
      service_code: 'PUB-EXAM-PIN',
      service_name: 'Public API Education Exam PIN',
      description: 'Approved WAEC/NECO/JAMB exam PIN purchase tariff.',
      category: 'education',
      plan_tier: 'payg',
      pricing_unit: 'per_request',
      internal_provider_cost_usd: 0.05,
      customer_price_usd: 0.125,
      customer_price_ngn: 200.0,
      min_charge_usd: 0.05,
      usage_allowance: 0,
      currency_code: 'NGN',
      availability_status: 'paused',
      current_version: 1,
      effective_date: '2026-12-01',
    },
    {
      id: 'csrv_pub_nin',
      service_code: 'PUB-NIN-VERIFY',
      service_name: 'Public API Masked NIN Verification',
      description: 'Approved NIMC NIN verification tariff with mandatory PII masking.',
      category: 'identity',
      plan_tier: 'payg',
      pricing_unit: 'per_request',
      internal_provider_cost_usd: 0.06,
      customer_price_usd: 0.15,
      customer_price_ngn: 250.0,
      min_charge_usd: 0.06,
      usage_allowance: 0,
      currency_code: 'NGN',
      availability_status: 'paused',
      current_version: 1,
      effective_date: '2026-12-01',
    },
    {
      id: 'csrv_pub_bvn',
      service_code: 'PUB-BVN-VERIFY',
      service_name: 'Public API Masked BVN Verification',
      description: 'Approved BVN verification tariff with mandatory PII masking.',
      category: 'identity',
      plan_tier: 'payg',
      pricing_unit: 'per_request',
      internal_provider_cost_usd: 0.05,
      customer_price_usd: 0.125,
      customer_price_ngn: 200.0,
      min_charge_usd: 0.05,
      usage_allowance: 0,
      currency_code: 'NGN',
      availability_status: 'paused',
      current_version: 1,
      effective_date: '2026-12-01',
    },
    {
      id: 'csrv_pub_cable',
      service_code: 'PUB-CABLE',
      service_name: 'Public API Cable TV Bouquet Payment',
      description: 'Approved DStv/GOtv/StarTimes/Showmax subscription payment tariff.',
      category: 'cable',
      plan_tier: 'payg',
      pricing_unit: 'per_request',
      internal_provider_cost_usd: 0.01,
      customer_price_usd: 0.0625,
      customer_price_ngn: 100.0,
      min_charge_usd: 0.01,
      usage_allowance: 0,
      currency_code: 'NGN',
      availability_status: 'paused',
      current_version: 1,
      effective_date: '2026-12-01',
    },
  ];
  for (const seed of seeds) {
    if (!services.some((x) => x.service_code === seed.service_code)) {
      services.push({ ...seed, created_at: new Date().toISOString() });
    }
  }
}

export function ensurePhaseQCollections() {
  const s = store();
  if (!Array.isArray(s.hacos_public_api_apps)) s.hacos_public_api_apps = [];
  if (!Array.isArray(s.hacos_public_api_requests)) s.hacos_public_api_requests = [];
  if (!Array.isArray(s.hacos_public_api_abuse_counters)) s.hacos_public_api_abuse_counters = [];
  if (!Array.isArray(s.hacos_customer_api_accounts)) s.hacos_customer_api_accounts = [];
  if (!Array.isArray(s.hacos_customer_api_keys)) s.hacos_customer_api_keys = [];
  seedPublicTariffs(s);

  if (!Array.isArray(s.hacos_public_api_endpoints) || s.hacos_public_api_endpoints.length === 0) {
    s.hacos_public_api_endpoints = [
      {
        id: 'hpae_health',
        endpoint_key: 'public.health',
        http_method: 'GET',
        path_pattern: '/api/v1/public/health',
        service_category: 'system',
        summary: 'Public API Gateway Health & Gate Status',
        description: 'Unauthenticated gateway availability check disclosing coarse gate posture without internal infrastructure details.',
        required_scope: 'public:read',
        outbound_service_code: null,
        linked_commercial_service_code: null,
        requires_wallet_billing: false,
        is_runware_derived: false,
        sandbox_supported: true,
        production_supported: true,
        is_enabled: true,
        rate_limit_rpm: 120,
        max_payload_bytes: 8192,
        request_schema: { type: 'object', properties: {} },
        response_example: { success: true, status: 'ok', version: 'v1', gateway_access: 'disabled_by_ceo_gate' },
        error_codes: ['RATE_LIMIT_EXCEEDED'],
      },
      {
        id: 'hpae_services',
        endpoint_key: 'public.services.list',
        http_method: 'GET',
        path_pattern: '/api/v1/public/services',
        service_category: 'catalog',
        summary: 'List Approved Public Services & Tariffs',
        description: 'Lists active partner-callable endpoints and published non-wholesale customer tariffs.',
        required_scope: 'catalog:read',
        outbound_service_code: null,
        linked_commercial_service_code: null,
        requires_wallet_billing: false,
        is_runware_derived: false,
        sandbox_supported: true,
        production_supported: true,
        is_enabled: true,
        rate_limit_rpm: 60,
        max_payload_bytes: 16384,
        request_schema: { type: 'object', properties: { category: { type: 'string' } } },
        response_example: {
          success: true,
          services: [{ endpoint_key: 'public.telecom.airtime', http_method: 'POST', path_pattern: '/api/v1/public/telecom/airtime' }],
        },
        error_codes: ['PUBLIC_API_DISABLED', 'PUBLIC_API_KEY_REQUIRED', 'INVALID_API_KEY'],
      },
      {
        id: 'hpae_account',
        endpoint_key: 'public.account.summary',
        http_method: 'GET',
        path_pattern: '/api/v1/public/account',
        service_category: 'account',
        summary: 'Developer API Account & Quota Summary',
        description: 'Returns authenticated partner account quota, spend cap, allowed scopes, and recent call counters.',
        required_scope: 'account:read',
        outbound_service_code: null,
        linked_commercial_service_code: null,
        requires_wallet_billing: false,
        is_runware_derived: false,
        sandbox_supported: true,
        production_supported: true,
        is_enabled: true,
        rate_limit_rpm: 60,
        max_payload_bytes: 16384,
        request_schema: { type: 'object', properties: {} },
        response_example: { success: true, account: { account_code: 'API-DEMO01', environment: 'sandbox', rpm_limit: 30 } },
        error_codes: ['PUBLIC_API_DISABLED', 'PUBLIC_API_KEY_REQUIRED', 'INSUFFICIENT_API_SCOPE'],
      },
      {
        id: 'hpae_tplans',
        endpoint_key: 'public.telecom.plans',
        http_method: 'GET',
        path_pattern: '/api/v1/public/telecom/plans',
        service_category: 'telecom',
        summary: 'Query Available Telecom Data & Bill Plans',
        description: 'Returns public data plans and network service codes without exposing wholesale margins.',
        required_scope: 'telecom:read',
        outbound_service_code: null,
        linked_commercial_service_code: null,
        requires_wallet_billing: false,
        is_runware_derived: false,
        sandbox_supported: true,
        production_supported: true,
        is_enabled: true,
        rate_limit_rpm: 60,
        max_payload_bytes: 16384,
        request_schema: { type: 'object', properties: { network: { type: 'string', enum: ['MTN', 'AIRTEL', 'GLO', '9MOBILE'] } } },
        response_example: { success: true, network: 'MTN', plans: [{ plan_code: 'MTN-1GB-30D', amount_ngn: 350 }] },
        error_codes: ['PUBLIC_API_DISABLED', 'INSUFFICIENT_API_SCOPE', 'RATE_LIMIT_EXCEEDED'],
      },
      {
        id: 'hpae_airtime',
        endpoint_key: 'public.telecom.airtime',
        http_method: 'POST',
        path_pattern: '/api/v1/public/telecom/airtime',
        service_category: 'telecom',
        summary: 'Vend Telecom Airtime Top-Up',
        description: 'Idempotent airtime purchase routed through Phase P outbound telecom failover.',
        required_scope: 'telecom:write',
        outbound_service_code: 'airtime',
        linked_commercial_service_code: 'PUB-AIRTIME',
        requires_wallet_billing: true,
        is_runware_derived: false,
        sandbox_supported: true,
        production_supported: false,
        is_enabled: true,
        rate_limit_rpm: 30,
        max_payload_bytes: 32768,
        request_schema: {
          type: 'object',
          required: ['network', 'phone', 'amount_ngn'],
          properties: {
            network: { type: 'string' },
            phone: { type: 'string' },
            amount_ngn: { type: 'number', minimum: 50, maximum: 50000 },
          },
        },
        response_example: { success: true, status: 'sandbox_simulated', charged_amount_ngn: 0 },
        error_codes: ['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_CONFLICT', 'LIVE_WALLET_BILLING_DISABLED', 'INSUFFICIENT_API_SCOPE'],
      },
      {
        id: 'hpae_data',
        endpoint_key: 'public.telecom.data',
        http_method: 'POST',
        path_pattern: '/api/v1/public/telecom/data',
        service_category: 'telecom',
        summary: 'Vend Mobile Data Bundle',
        description: 'Idempotent mobile data bundle purchase routed through Phase P outbound telecom failover.',
        required_scope: 'telecom:write',
        outbound_service_code: 'data',
        linked_commercial_service_code: 'PUB-DATA',
        requires_wallet_billing: true,
        is_runware_derived: false,
        sandbox_supported: true,
        production_supported: false,
        is_enabled: true,
        rate_limit_rpm: 30,
        max_payload_bytes: 32768,
        request_schema: {
          type: 'object',
          required: ['network', 'phone', 'plan_code'],
          properties: {
            network: { type: 'string' },
            phone: { type: 'string' },
            plan_code: { type: 'string' },
            amount_ngn: { type: 'number' },
          },
        },
        response_example: { success: true, status: 'sandbox_simulated', charged_amount_ngn: 0 },
        error_codes: ['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_CONFLICT', 'LIVE_WALLET_BILLING_DISABLED', 'INSUFFICIENT_API_SCOPE'],
      },
      {
        id: 'hpae_elec',
        endpoint_key: 'public.bills.electricity',
        http_method: 'POST',
        path_pattern: '/api/v1/public/bills/electricity',
        service_category: 'bills',
        summary: 'Pay Electricity Utility Bill',
        description: 'Idempotent electricity meter vend routed through approved Phase P utilities provider.',
        required_scope: 'bills:write',
        outbound_service_code: 'electricity',
        linked_commercial_service_code: 'PUB-ELECTRICITY',
        requires_wallet_billing: true,
        is_runware_derived: false,
        sandbox_supported: true,
        production_supported: false,
        is_enabled: true,
        rate_limit_rpm: 20,
        max_payload_bytes: 32768,
        request_schema: {
          type: 'object',
          required: ['disco', 'meter_number', 'meter_type', 'amount_ngn'],
          properties: {
            disco: { type: 'string' },
            meter_number: { type: 'string' },
            meter_type: { type: 'string', enum: ['prepaid', 'postpaid'] },
            amount_ngn: { type: 'number', minimum: 500 },
          },
        },
        response_example: { success: true, status: 'sandbox_simulated', charged_amount_ngn: 0 },
        error_codes: ['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_CONFLICT', 'LIVE_WALLET_BILLING_DISABLED', 'INSUFFICIENT_API_SCOPE'],
      },
      {
        id: 'hpae_exam',
        endpoint_key: 'public.education.exam_pin',
        http_method: 'POST',
        path_pattern: '/api/v1/public/education/exam-pin',
        service_category: 'education',
        summary: 'Purchase Education Exam PIN',
        description: 'Idempotent WAEC/NECO/JAMB PIN fulfillment via approved Phase P provider.',
        required_scope: 'education:write',
        outbound_service_code: 'exam_pin',
        linked_commercial_service_code: 'PUB-EXAM-PIN',
        requires_wallet_billing: true,
        is_runware_derived: false,
        sandbox_supported: true,
        production_supported: false,
        is_enabled: true,
        rate_limit_rpm: 20,
        max_payload_bytes: 32768,
        request_schema: {
          type: 'object',
          required: ['exam_body', 'quantity'],
          properties: {
            exam_body: { type: 'string', enum: ['WAEC', 'NECO', 'JAMB'] },
            quantity: { type: 'integer', minimum: 1, maximum: 10 },
          },
        },
        response_example: { success: true, status: 'sandbox_simulated', charged_amount_ngn: 0 },
        error_codes: ['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_CONFLICT', 'LIVE_WALLET_BILLING_DISABLED'],
      },
      {
        id: 'hpae_nin',
        endpoint_key: 'public.identity.nin_verify',
        http_method: 'POST',
        path_pattern: '/api/v1/public/identity/nin-verify',
        service_category: 'identity',
        summary: 'Verify NIN (Masked Output)',
        description: 'Idempotent NIN verification via Phase P failover with strict PII masking.',
        required_scope: 'identity:verify',
        outbound_service_code: 'nin_verify',
        linked_commercial_service_code: 'PUB-NIN-VERIFY',
        requires_wallet_billing: true,
        is_runware_derived: false,
        sandbox_supported: true,
        production_supported: false,
        is_enabled: true,
        rate_limit_rpm: 20,
        max_payload_bytes: 32768,
        request_schema: {
          type: 'object',
          required: ['nin'],
          properties: { nin: { type: 'string', pattern: '^[0-9]{11}$' } },
        },
        response_example: { success: true, verified: true, nin_masked: '123*******1', full_name: 'SANDBOX TEST VERIFIED IDENTITY' },
        error_codes: ['IDEMPOTENCY_KEY_REQUIRED', 'INVALID_INPUT', 'INSUFFICIENT_API_SCOPE', 'LIVE_WALLET_BILLING_DISABLED'],
      },
      {
        id: 'hpae_bvn',
        endpoint_key: 'public.identity.bvn_verify',
        http_method: 'POST',
        path_pattern: '/api/v1/public/identity/bvn-verify',
        service_category: 'identity',
        summary: 'Verify BVN (Masked Output)',
        description: 'Idempotent BVN verification via Phase P failover with strict PII masking.',
        required_scope: 'identity:verify',
        outbound_service_code: 'bvn_verify',
        linked_commercial_service_code: 'PUB-BVN-VERIFY',
        requires_wallet_billing: true,
        is_runware_derived: false,
        sandbox_supported: true,
        production_supported: false,
        is_enabled: true,
        rate_limit_rpm: 20,
        max_payload_bytes: 32768,
        request_schema: {
          type: 'object',
          required: ['bvn'],
          properties: { bvn: { type: 'string', pattern: '^[0-9]{11}$' } },
        },
        response_example: { success: true, verified: true, bvn_masked: '222*******2', full_name: 'SANDBOX TEST BVN HOLDER' },
        error_codes: ['IDEMPOTENCY_KEY_REQUIRED', 'INVALID_INPUT', 'INSUFFICIENT_API_SCOPE', 'LIVE_WALLET_BILLING_DISABLED'],
      },
      {
        id: 'hpae_print',
        endpoint_key: 'public.printing.catalog',
        http_method: 'GET',
        path_pattern: '/api/v1/public/printing/catalog',
        service_category: 'printing',
        summary: 'List Approved Printing Categories & Turnaround Tiers',
        description: 'Read-only public catalogue of approved HambakTech printing specifications.',
        required_scope: 'printing:read',
        outbound_service_code: null,
        linked_commercial_service_code: null,
        requires_wallet_billing: false,
        is_runware_derived: false,
        sandbox_supported: true,
        production_supported: true,
        is_enabled: true,
        rate_limit_rpm: 60,
        max_payload_bytes: 16384,
        request_schema: { type: 'object', properties: {} },
        response_example: {
          success: true,
          categories: [{ code: 'A4_DOC_PRINT', name: 'A4 Document Printing' }],
        },
        error_codes: ['PUBLIC_API_DISABLED', 'INSUFFICIENT_API_SCOPE'],
      },
    ] as PublicApiEndpointRecord[];
  }

  // Phase 5A additive idempotent upsert so existing stores also receive all 15 approved endpoints
  const extraEndpoints: PublicApiEndpointRecord[] = [
    {
      id: 'hpae_pricing',
      endpoint_key: 'public.pricing.list',
      http_method: 'GET',
      path_pattern: '/api/v1/public/pricing',
      service_category: 'catalog',
      summary: 'List Approved Developer API Pricing',
      description: 'Returns CEO-approved public developer API prices without exposing wholesale costs, margins, or loss-protected plans.',
      required_scope: 'catalog:read',
      outbound_service_code: null,
      linked_commercial_service_code: null,
      requires_wallet_billing: false,
      is_runware_derived: false,
      sandbox_supported: true,
      production_supported: true,
      is_enabled: true,
      rate_limit_rpm: 60,
      max_payload_bytes: 16384,
      request_schema: { type: 'object', properties: { domain: { type: 'string' } } },
      response_example: { success: true, pricing: [] },
      error_codes: ['PUBLIC_API_DISABLED', 'INSUFFICIENT_API_SCOPE'],
    },
    {
      id: 'hpae_tx_status',
      endpoint_key: 'public.transactions.status',
      http_method: 'GET',
      path_pattern: '/api/v1/public/transactions/:reference',
      service_category: 'account',
      summary: 'Get Public API Transaction Status',
      description: 'Returns tenant-isolated transaction status for a request_id or reference owned by the caller API account.',
      required_scope: 'account:read',
      outbound_service_code: null,
      linked_commercial_service_code: null,
      requires_wallet_billing: false,
      is_runware_derived: false,
      sandbox_supported: true,
      production_supported: true,
      is_enabled: true,
      rate_limit_rpm: 60,
      max_payload_bytes: 8192,
      request_schema: { type: 'object', properties: {} },
      response_example: { success: true, transaction: { request_id: 'preq_demo', status: 'success' } },
      error_codes: ['PUBLIC_API_DISABLED', 'INSUFFICIENT_API_SCOPE', 'NOT_FOUND'],
    },
    {
      id: 'hpae_cable_pkgs',
      endpoint_key: 'public.cable.packages',
      http_method: 'GET',
      path_pattern: '/api/v1/public/cable/packages',
      service_category: 'cable',
      summary: 'List Live Cable TV Packages',
      description: 'Returns active DStv, GOtv, StarTimes, and Showmax bouquet packages from the live catalogue.',
      required_scope: 'bills:read',
      outbound_service_code: null,
      linked_commercial_service_code: null,
      requires_wallet_billing: false,
      is_runware_derived: false,
      sandbox_supported: true,
      production_supported: true,
      is_enabled: true,
      rate_limit_rpm: 60,
      max_payload_bytes: 16384,
      request_schema: { type: 'object', properties: { provider: { type: 'string' } } },
      response_example: { success: true, packages: [] },
      error_codes: ['PUBLIC_API_DISABLED', 'INSUFFICIENT_API_SCOPE'],
    },
    {
      id: 'hpae_cable_pay',
      endpoint_key: 'public.bills.cable',
      http_method: 'POST',
      path_pattern: '/api/v1/public/bills/cable',
      service_category: 'cable',
      summary: 'Pay Cable TV Subscription',
      description: 'Idempotent DStv/GOtv/StarTimes/Showmax bouquet payment routed through approved outbound adapters.',
      required_scope: 'bills:write',
      outbound_service_code: 'cable',
      linked_commercial_service_code: 'PUB-CABLE',
      requires_wallet_billing: true,
      is_runware_derived: false,
      sandbox_supported: true,
      production_supported: false,
      is_enabled: true,
      rate_limit_rpm: 20,
      max_payload_bytes: 32768,
      request_schema: {
        type: 'object',
        required: ['provider', 'smartcard_number', 'variation_code'],
        properties: {
          provider: { type: 'string', enum: ['dstv', 'gotv', 'startimes', 'showmax'] },
          smartcard_number: { type: 'string' },
          variation_code: { type: 'string' },
          phone: { type: 'string' },
          amount_ngn: { type: 'number', minimum: 100 },
        },
      },
      response_example: { success: true, status: 'sandbox_simulated', charged_amount_ngn: 0 },
      error_codes: ['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_CONFLICT', 'LIVE_WALLET_BILLING_DISABLED'],
    },
  ];
  for (const extra of extraEndpoints) {
    if (!s.hacos_public_api_endpoints.some((e: PublicApiEndpointRecord) => e.endpoint_key === extra.endpoint_key)) {
      s.hacos_public_api_endpoints.push(extra);
    }
  }

  return s;
}

function resolveRequestId(rawHeader?: string | string[]): string {
  const val = String(Array.isArray(rawHeader) ? rawHeader[0] : rawHeader || '').trim();
  if (/^[a-zA-Z0-9_\-]{6,64}$/.test(val)) return val;
  return 'preq_' + crypto.randomBytes(8).toString('hex');
}

function normalizeClientIp(ip: string): string {
  const clean = String(ip || '127.0.0.1').trim();
  if (clean.startsWith('::ffff:')) return clean.slice(7);
  if (clean === '::1') return '127.0.0.1';
  return clean;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const oct = Number(part);
    if (oct < 0 || oct > 255) return null;
    num = ((num << 8) | oct) >>> 0;
  }
  return num;
}

export function ipMatchesAllowlist(clientIpRaw: string, allowlist: string[]): boolean {
  const clientIp = normalizeClientIp(clientIpRaw);
  for (const ruleRaw of allowlist) {
    const rule = String(ruleRaw || '').trim();
    if (!rule) continue;
    if (normalizeClientIp(rule) === clientIp) return true;
    if (rule.includes('/')) {
      const [subnet, bitsStr] = rule.split('/', 2);
      const bits = Number(bitsStr);
      const ipInt = ipv4ToInt(clientIp);
      const subInt = ipv4ToInt(normalizeClientIp(subnet));
      if (ipInt !== null && subInt !== null && Number.isInteger(bits) && bits >= 0 && bits <= 32) {
        const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
        if ((ipInt & mask) === (subInt & mask)) return true;
      }
    }
  }
  return false;
}

function recordAbuseFailure(s: any, subjectKey: string, errCode: string) {
  const list: any[] = (s.hacos_public_api_abuse_counters ||= []);
  const now = Date.now();
  let rec = list.find((c) => c.subject_key === subjectKey);
  if (!rec || now - Date.parse(rec.window_started_at || '') > ABUSE_WINDOW_MS) {
    if (rec) {
      rec.failure_count = 1;
      rec.window_started_at = new Date(now).toISOString();
      rec.blocked_until = null;
      rec.last_error_code = errCode;
      rec.updated_at = new Date(now).toISOString();
    } else {
      rec = {
        id: 'ab_' + crypto.randomBytes(6).toString('hex'),
        subject_key: subjectKey,
        failure_count: 1,
        window_started_at: new Date(now).toISOString(),
        blocked_until: null,
        last_error_code: errCode,
        updated_at: new Date(now).toISOString(),
      };
      list.unshift(rec);
    }
    return;
  }
  rec.failure_count = Number(rec.failure_count || 0) + 1;
  rec.last_error_code = errCode;
  rec.updated_at = new Date(now).toISOString();
  if (rec.failure_count >= ABUSE_THRESHOLD) {
    rec.blocked_until = new Date(now + ABUSE_LOCKOUT_MS).toISOString();
  }
}

function logRequest(s: any, entry: Record<string, any>) {
  const list: any[] = (s.hacos_public_api_requests ||= []);
  list.unshift({
    id: 'hpar_' + crypto.randomBytes(6).toString('hex'),
    request_id: entry.request_id,
    idempotency_key: entry.idempotency_key || null,
    payload_sha256: entry.payload_sha256 || null,
    api_account_id: entry.api_account_id || null,
    api_key_id: entry.api_key_id || null,
    app_id: entry.app_id || null,
    user_id: entry.user_id || null,
    endpoint_key: entry.endpoint_key || null,
    http_method: entry.http_method,
    request_path: String(entry.request_path || '').slice(0, 190),
    environment: entry.environment || 'sandbox',
    billing_mode: entry.billing_mode || 'none',
    sandbox_simulated: entry.sandbox_simulated !== false,
    status: entry.status || 'blocked',
    http_status: Number(entry.http_status || 403),
    latency_ms: Math.max(1, Number(entry.latency_ms || 1)),
    request_bytes: Number(entry.request_bytes || 0),
    error_code: entry.error_code || null,
    client_ip_hash: entry.client_ip_hash,
    units_consumed: Number(entry.units_consumed ?? 1),
    charged_amount_ngn: Number(entry.charged_amount_ngn ?? 0),
    wallet_transaction_id: entry.wallet_transaction_id || null,
    response_snapshot: entry.response_snapshot || null,
    created_at: new Date().toISOString(),
  });
  if (list.length > 500) list.length = 500;
}

export function getPublicHealth(rawRequestId?: string | string[]) {
  const s = ensurePhaseQCollections();
  const requestId = resolveRequestId(rawRequestId);
  const gate = getGate();
  const enabledCount = (s.hacos_public_api_endpoints as PublicApiEndpointRecord[]).filter((e) => e.is_enabled).length;
  return {
    requestId,
    status: 200,
    headers: { 'X-Request-Id': requestId },
    body: {
      success: true,
      status: 'ok',
      version: 'v1',
      request_id: requestId,
      gateway_access: gate.customer_api_access_enabled ? 'enabled' : 'disabled_by_ceo_gate',
      live_billing: gate.live_wallet_billing_enabled ? 'enabled' : 'disabled_by_ceo_gate',
      exposed_endpoints_count: enabledCount,
      timestamp: new Date().toISOString(),
    },
  };
}

function extractApiKey(headers: Record<string, any>): string | null {
  const xKey = String(headers['x-api-key'] || '').trim();
  if (xKey) return xKey;
  const auth = String(headers['authorization'] || '').trim();
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (match && match[1]) return match[1].trim();
  return null;
}

function validateEndpointInput(endpointKey: string, body: Record<string, any>): { valid: boolean; error?: string } {
  if (endpointKey === 'public.telecom.airtime') {
    if (!body.network || !body.phone || Number(body.amount_ngn || 0) < 50) {
      return { valid: false, error: 'network, phone, and amount_ngn >= 50 are required.' };
    }
  } else if (endpointKey === 'public.telecom.data') {
    if (!body.network || !body.phone || !body.plan_code) {
      return { valid: false, error: 'network, phone, and plan_code are required.' };
    }
  } else if (endpointKey === 'public.bills.electricity') {
    if (!body.disco || !body.meter_number || Number(body.amount_ngn || 0) < 500) {
      return { valid: false, error: 'disco, meter_number, and amount_ngn >= 500 are required.' };
    }
  } else if (endpointKey === 'public.education.exam_pin') {
    const bodyName = String(body.exam_body || '').toUpperCase();
    if (!['WAEC', 'NECO', 'JAMB'].includes(bodyName) || Number(body.quantity || 0) < 1) {
      return { valid: false, error: 'exam_body (WAEC|NECO|JAMB) and quantity >= 1 are required.' };
    }
  } else if (endpointKey === 'public.identity.nin_verify') {
    const nin = String(body.nin || '').replace(/\D/g, '');
    if (nin.length !== 11) {
      return { valid: false, error: 'A valid 11-digit NIN is required.' };
    }
  } else if (endpointKey === 'public.bills.cable') {
    const prov = String(body.provider || '').toLowerCase();
    if (!['dstv', 'gotv', 'startimes', 'showmax'].includes(prov) || !body.smartcard_number || !body.variation_code) {
      return { valid: false, error: 'provider (dstv|gotv|startimes|showmax), smartcard_number, and variation_code are required.' };
    }
  } else if (endpointKey === 'public.identity.bvn_verify') {
    const bvn = String(body.bvn || '').replace(/\D/g, '');
    if (bvn.length !== 11) {
      return { valid: false, error: 'A valid 11-digit BVN is required.' };
    }
  }
  return { valid: true };
}

export interface PublicDispatchResult {
  status: number;
  headers: Record<string, string>;
  body: Record<string, any>;
}

export function dispatchPublicApiRequest(params: {
  method: string;
  path: string;
  query: Record<string, any>;
  headers: Record<string, any>;
  body: Record<string, any>;
  clientIp: string;
  rawLength?: number;
}): PublicDispatchResult {
  const startedAt = Date.now();
  const s = ensurePhaseQCollections();
  const method = String(params.method || 'GET').toUpperCase();
  const normalizedPath = (params.path || '/').replace(/\/+$/, '') || '/';
  const requestId = resolveRequestId(params.headers['x-request-id']);
  const clientIp = normalizeClientIp(params.clientIp || '127.0.0.1');
  const ipHash = crypto.createHash('sha256').update(clientIp).digest('hex');
  const body = params.body && typeof params.body === 'object' ? params.body : {};
  const rawLen = Math.max(
    Number(params.rawLength || 0),
    Number(params.headers['content-length'] || 0),
    Buffer.byteLength(JSON.stringify(body), 'utf8')
  );
  const headersOut: Record<string, string> = { 'X-Request-Id': requestId };

  // 1. Health fast path
  if (method === 'GET' && normalizedPath === '/api/v1/public/health') {
    const h = getPublicHealth(requestId);
    return { status: h.status, headers: h.headers, body: h.body };
  }

  // 2. Abuse Lockout check per IP
  const ipSubject = `ip:${ipHash}`;
  const abuseRec = (s.hacos_public_api_abuse_counters as any[]).find((c) => c.subject_key === ipSubject);
  if (abuseRec && abuseRec.blocked_until && Date.parse(abuseRec.blocked_until) > Date.now()) {
    const retryAfter = Math.max(1, Math.ceil((Date.parse(abuseRec.blocked_until) - Date.now()) / 1000));
    headersOut['Retry-After'] = String(retryAfter);
    return {
      status: 429,
      headers: headersOut,
      body: {
        success: false,
        status: 'error',
        code: 'API_AUTH_ABUSE_LOCKOUT',
        message: 'Too many invalid API key attempts. Temporary security lockout active.',
        retry_after_seconds: retryAfter,
        request_id: requestId,
        timestamp: new Date().toISOString(),
      },
    };
  }

  // 3. Fail-Closed Master CEO Gate Check FIRST
  const gate = getGate();
  if (!gate.customer_api_access_enabled) {
    logRequest(s, {
      request_id: requestId,
      http_method: method,
      request_path: normalizedPath,
      status: 'blocked',
      http_status: 403,
      latency_ms: Date.now() - startedAt,
      request_bytes: rawLen,
      error_code: 'PUBLIC_API_DISABLED',
      client_ip_hash: ipHash,
    });
    db.saveDatabase();
    return {
      status: 403,
      headers: headersOut,
      body: {
        success: false,
        status: 'error',
        code: 'PUBLIC_API_DISABLED',
        message: 'External Public API access is disabled pending CEO/Owner authorization.',
        request_id: requestId,
        timestamp: new Date().toISOString(),
      },
    };
  }

  // 4. Reject human JWTs; require external hbk_* consumer API key
  const apiKeyRaw = extractApiKey(params.headers);
  if (!apiKeyRaw || !apiKeyRaw.startsWith('hbk_')) {
    recordAbuseFailure(s, ipSubject, 'PUBLIC_API_KEY_REQUIRED');
    logRequest(s, {
      request_id: requestId,
      http_method: method,
      request_path: normalizedPath,
      status: 'blocked',
      http_status: 401,
      latency_ms: Date.now() - startedAt,
      request_bytes: rawLen,
      error_code: 'PUBLIC_API_KEY_REQUIRED',
      client_ip_hash: ipHash,
    });
    db.saveDatabase();
    return {
      status: 401,
      headers: headersOut,
      body: {
        success: false,
        status: 'error',
        code: 'PUBLIC_API_KEY_REQUIRED',
        message: 'Valid external consumer API key required via X-Api-Key or Bearer hbk_* header.',
        request_id: requestId,
        timestamp: new Date().toISOString(),
      },
    };
  }

  // 5. Authenticate SHA-256 key digest
  const keyHash = crypto.createHash('sha256').update(apiKeyRaw).digest('hex');
  const keyRow = (s.hacos_customer_api_keys as any[]).find((k) => k.key_hash === keyHash);
  if (!keyRow) {
    recordAbuseFailure(s, ipSubject, 'INVALID_API_KEY');
    logRequest(s, {
      request_id: requestId,
      http_method: method,
      request_path: normalizedPath,
      status: 'blocked',
      http_status: 401,
      latency_ms: Date.now() - startedAt,
      request_bytes: rawLen,
      error_code: 'INVALID_API_KEY',
      client_ip_hash: ipHash,
    });
    db.saveDatabase();
    return {
      status: 401,
      headers: headersOut,
      body: {
        success: false,
        status: 'error',
        code: 'INVALID_API_KEY',
        message: 'Provided API key is invalid.',
        request_id: requestId,
        timestamp: new Date().toISOString(),
      },
    };
  }

  const acct = (s.hacos_customer_api_accounts as any[]).find((a) => a.id === keyRow.api_account_id);
  const app = keyRow.app_id
    ? (s.hacos_public_api_apps as any[]).find((ap) => ap.id === keyRow.app_id)
    : null;
  const user = (s.users || []).find((u: any) => u.id === keyRow.user_id);
  const keyEnv = String(keyRow.environment || 'sandbox').toLowerCase();

  const reject = (
    httpStatus: number,
    errorCode: string,
    message: string,
    endpointKey?: string,
    statusLabel = 'blocked'
  ): PublicDispatchResult => {
    logRequest(s, {
      request_id: requestId,
      api_account_id: acct?.id || keyRow.api_account_id,
      api_key_id: keyRow.id,
      app_id: app?.id || null,
      user_id: keyRow.user_id,
      endpoint_key: endpointKey || null,
      http_method: method,
      request_path: normalizedPath,
      environment: keyEnv,
      status: statusLabel,
      http_status: httpStatus,
      latency_ms: Date.now() - startedAt,
      request_bytes: rawLen,
      error_code: errorCode,
      client_ip_hash: ipHash,
    });
    db.saveDatabase();
    return {
      status: httpStatus,
      headers: headersOut,
      body: {
        success: false,
        status: 'error',
        code: errorCode,
        message,
        request_id: requestId,
        timestamp: new Date().toISOString(),
      },
    };
  };

  if (keyRow.status !== 'active') {
    return reject(401, 'API_KEY_REVOKED', 'API key has been revoked.');
  }
  if (keyRow.expires_at && Date.parse(keyRow.expires_at) <= Date.now()) {
    return reject(401, 'API_KEY_EXPIRED', 'API key has expired.');
  }
  if (!acct || acct.status !== 'active' || (user && user.status !== 'active')) {
    return reject(403, 'API_ACCOUNT_SUSPENDED', 'Developer API account is not active.');
  }
  if (app && app.status !== 'active') {
    return reject(403, 'PUBLIC_APP_NOT_ACTIVE', 'Associated public application is not active.');
  }

  // Environment isolation check
  const reqEnvHeader = String(params.headers['x-api-environment'] || '').trim().toLowerCase();
  if (reqEnvHeader && reqEnvHeader !== keyEnv) {
    return reject(
      403,
      'ENVIRONMENT_MISMATCH',
      `Key is bound to '${keyEnv}' environment and cannot target '${reqEnvHeader}'.`
    );
  }
  if (app && String(app.environment || '').toLowerCase() !== keyEnv) {
    return reject(403, 'ENVIRONMENT_MISMATCH', 'Key environment does not match application environment.');
  }

  // IP Allowlist enforcement
  const keyIps: string[] = Array.isArray(keyRow.ip_allowlist) ? keyRow.ip_allowlist : [];
  const appIps: string[] = Array.isArray(app?.ip_allowlist) ? app.ip_allowlist : [];
  const effectiveIps = keyIps.length > 0 ? keyIps : appIps;
  if (effectiveIps.length > 0 && !ipMatchesAllowlist(clientIp, effectiveIps)) {
    return reject(403, 'IP_NOT_ALLOWLISTED', 'Source IP address is not in the authorized API IP allowlist.');
  }

  // 6. Match exposed endpoint strictly from hacos_public_api_endpoints (exact or :reference)
  let pathParamRef: string | null = null;
  let endpoint = (s.hacos_public_api_endpoints as PublicApiEndpointRecord[]).find(
    (e) => e.http_method === method && e.path_pattern === normalizedPath
  );
  if (!endpoint && method === 'GET') {
    const txMatch = normalizedPath.match(/^\/api\/v1\/public\/transactions\/([a-zA-Z0-9_\-]{4,80})$/);
    if (txMatch) {
      pathParamRef = txMatch[1];
      endpoint = (s.hacos_public_api_endpoints as PublicApiEndpointRecord[]).find(
        (e) => e.http_method === 'GET' && e.endpoint_key === 'public.transactions.status'
      );
    }
  }
  if (!endpoint) {
    return reject(
      404,
      'ENDPOINT_NOT_EXPOSED',
      `Endpoint ${method} ${normalizedPath} is not exposed on the Public API Gateway.`
    );
  }
  const endpointKey = endpoint.endpoint_key;

  if (!endpoint.is_enabled) {
    return reject(403, 'PUBLIC_ENDPOINT_DISABLED', `Public endpoint '${endpointKey}' is currently disabled.`, endpointKey);
  }
  const linkedSvc = endpoint.linked_commercial_service_code
    ? (s.hacos_commercial_services || []).find((sv: any) => sv.service_code === endpoint.linked_commercial_service_code)
    : null;
  const linkedProv = linkedSvc?.provider_id
    ? (s.hacos_providers || []).find((p: any) => p.id === linkedSvc.provider_id)
    : null;
  const isRunwareEndpoint =
    Boolean(endpoint.is_runware_derived) ||
    endpointKey.toLowerCase().includes('runware') ||
    String(endpoint.outbound_service_code || '').toLowerCase().includes('runware') ||
    endpoint.path_pattern.toLowerCase().includes('runware') ||
    String(endpoint.linked_commercial_service_code || '').toLowerCase().includes('runware') ||
    String(linkedProv?.vendor_type || '').toLowerCase() === 'runware';
  if (isRunwareEndpoint && gate.runware_standalone_api_blocked) {
    return reject(
      403,
      'RUNWARE_STANDALONE_RESALE_BLOCKED',
      'Standalone Runware API resale is strictly prohibited.',
      endpointKey
    );
  }

  // Payload size limit check
  const maxAllowedBytes = app
    ? Math.min(Number(endpoint.max_payload_bytes || 65536), Number(app.max_payload_bytes || 65536))
    : Number(endpoint.max_payload_bytes || 65536);
  if (rawLen > maxAllowedBytes) {
    return reject(
      413,
      'PAYLOAD_TOO_LARGE',
      `Request payload exceeds maximum limit (${maxAllowedBytes} bytes).`,
      endpointKey
    );
  }

  // Scope validation
  const keyScopes = Array.isArray(keyRow.scopes) ? keyRow.scopes : null;
  const appScopes = Array.isArray(app?.allowed_scopes) ? app.allowed_scopes : [];
  const effectiveScopes: string[] =
    keyScopes && keyScopes.length > 0
      ? keyScopes
      : appScopes.length > 0
        ? appScopes
        : ['public:read', 'catalog:read', 'account:read', 'telecom:read', 'printing:read'];
  if (!effectiveScopes.includes(endpoint.required_scope) && !effectiveScopes.includes('*')) {
    return reject(
      403,
      'INSUFFICIENT_API_SCOPE',
      `API key lacks required scope '${endpoint.required_scope}'.`,
      endpointKey
    );
  }

  // Service allowlist check
  const keySvcs: string[] = Array.isArray(keyRow.allowed_service_codes) ? keyRow.allowed_service_codes : [];
  const acctSvcs: string[] = Array.isArray(acct.allowed_service_codes) ? acct.allowed_service_codes : [];
  const effectiveSvcs = keySvcs.length > 0 ? keySvcs : acctSvcs;
  if (
    endpoint.linked_commercial_service_code &&
    effectiveSvcs.length > 0 &&
    !effectiveSvcs.includes(endpoint.linked_commercial_service_code)
  ) {
    return reject(
      403,
      'SERVICE_NOT_ALLOWLISTED_FOR_KEY',
      `Commercial service '${endpoint.linked_commercial_service_code}' is not allowlisted for this key.`,
      endpointKey
    );
  }

  // 7. Per-key RPM & daily/monthly quotas
  const rpmLimit = Math.min(
    Number(keyRow.rpm_limit_override || acct.rpm_limit || 30),
    Number(endpoint.rate_limit_rpm || 30)
  );
  const nowMs = Date.now();
  const recentKeyReqs = (s.hacos_public_api_requests as any[]).filter(
    (r) => r.api_key_id === keyRow.id && nowMs - Date.parse(r.created_at) <= 60_000
  );
  headersOut['X-RateLimit-Limit'] = String(rpmLimit);
  headersOut['X-RateLimit-Remaining'] = String(Math.max(0, rpmLimit - recentKeyReqs.length - 1));
  headersOut['X-RateLimit-Reset'] = String(Math.floor(nowMs / 1000) + 60);

  if (recentKeyReqs.length >= rpmLimit) {
    return reject(429, 'RATE_LIMIT_EXCEEDED', `Per-key rate limit (${rpmLimit} rpm) exceeded.`, endpointKey, 'rate_limited');
  }

  const todayPrefix = new Date(nowMs).toISOString().slice(0, 10);
  const monthPrefix = todayPrefix.slice(0, 7);
  const dailyUsed = (s.hacos_public_api_requests as any[]).filter(
    (r) => r.api_account_id === acct.id && r.status === 'success' && String(r.created_at).startsWith(todayPrefix)
  ).length;
  if (dailyUsed >= Number(acct.daily_request_limit || 500)) {
    return reject(
      429,
      'QUOTA_EXCEEDED',
      `Daily request quota (${acct.daily_request_limit}) exceeded.`,
      endpointKey,
      'rate_limited'
    );
  }

  const monthlyUsed = (s.hacos_public_api_requests as any[]).filter(
    (r) => r.api_account_id === acct.id && r.status === 'success' && String(r.created_at).startsWith(monthPrefix)
  ).length;
  if (monthlyUsed >= Number(acct.monthly_request_limit || 10000)) {
    return reject(
      429,
      'QUOTA_EXCEEDED',
      `Monthly request quota (${acct.monthly_request_limit}) exceeded.`,
      endpointKey,
      'rate_limited'
    );
  }

  // 8. Transaction Idempotency for mutating POST endpoints
  let idempotencyKey: string | null = null;
  const payloadSha = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
  if (method === 'POST') {
    const rawIdem = String(
      params.headers['idempotency-key'] ||
        params.headers['x-idempotency-key'] ||
        body.idempotency_key ||
        ''
    ).trim();
    if (!rawIdem) {
      return reject(
        422,
        'IDEMPOTENCY_KEY_REQUIRED',
        'Idempotency-Key header or body.idempotency_key is required on mutating public API requests.',
        endpointKey
      );
    }
    idempotencyKey = rawIdem.slice(0, 120);
    const prior = (s.hacos_public_api_requests as any[]).find(
      (r) => r.api_account_id === acct.id && r.idempotency_key === idempotencyKey
    );
    if (prior) {
      if (prior.payload_sha256 !== payloadSha || prior.endpoint_key !== endpointKey) {
        return reject(
          409,
          'IDEMPOTENCY_CONFLICT',
          'Idempotency-Key was already used with a different endpoint or request payload.',
          endpointKey
        );
      }
      const snap = { ...(prior.response_snapshot || { success: true }) };
      snap.idempotent_replay = true;
      snap.original_request_id = prior.request_id;
      return { status: Number(prior.http_status || 200), headers: headersOut, body: snap };
    }
  }

  // 9. Environment & Live Wallet Gate Enforcement
  const requestedBilling = String(
    body.billing_mode || (keyEnv === 'production' ? 'live_wallet' : 'sandbox_dry_run')
  ).toLowerCase();
  const isSandbox = keyEnv !== 'production';
  let billingMode: 'none' | 'sandbox_dry_run' | 'live_wallet' = 'none';

  if (endpoint.requires_wallet_billing) {
    if (!isSandbox || requestedBilling === 'live_wallet') {
      if (isSandbox) {
        return reject(
          403,
          'ENVIRONMENT_MISMATCH',
          'Sandbox API key cannot invoke live_wallet billing mode.',
          endpointKey
        );
      }
      if (!gate.live_wallet_billing_enabled) {
        return reject(
          403,
          'LIVE_WALLET_BILLING_DISABLED',
          'Live wallet billing for public API requests is disabled pending CEO/Owner authorization.',
          endpointKey
        );
      }
      if (!endpoint.production_supported) {
        return reject(
          403,
          'PRODUCTION_NOT_ENABLED_FOR_ENDPOINT',
          `Endpoint '${endpointKey}' is currently restricted to sandbox testing.`,
          endpointKey
        );
      }
      billingMode = 'live_wallet';
    } else {
      billingMode = 'sandbox_dry_run';
    }
  }

  // 10. Execute approved endpoint
  let respPayload: Record<string, any> | null = null;
  let chargedAmountNgn = 0;
  let walletTxId: string | null = null;

  if (endpointKey === 'public.services.list') {
    const cat = String(params.query.category || '').trim().toLowerCase();
    const services = (s.hacos_public_api_endpoints as PublicApiEndpointRecord[])
      .filter((e) => e.is_enabled && !e.is_runware_derived && (!cat || e.service_category.toLowerCase() === cat))
      .map((e) => ({
        endpoint_key: e.endpoint_key,
        http_method: e.http_method,
        path_pattern: e.path_pattern,
        service_category: e.service_category,
        summary: e.summary,
        required_scope: e.required_scope,
        requires_wallet_billing: e.requires_wallet_billing,
        sandbox_supported: e.sandbox_supported,
        production_supported: e.production_supported,
        rate_limit_rpm: e.rate_limit_rpm,
        max_payload_bytes: e.max_payload_bytes,
      }));
    respPayload = { success: true, services, count: services.length };
  } else if (endpointKey === 'public.account.summary') {
    respPayload = {
      success: true,
      account: {
        account_code: acct.account_code,
        plan_tier: acct.plan_tier,
        environment: keyEnv,
        rpm_limit: rpmLimit,
        daily_request_limit: Number(acct.daily_request_limit || 500),
        monthly_request_limit: Number(acct.monthly_request_limit || 10000),
        daily_requests_used: dailyUsed,
        monthly_spend_cap_ngn: Number(acct.monthly_spend_cap_ngn || 50000),
        scopes: effectiveScopes,
      },
    };
  } else if (endpointKey === 'public.pricing.list') {
    const dom = String(params.query.domain || '').trim().toLowerCase() || undefined;
    const pricing = listPublicApprovedPricing(dom);
    respPayload = { success: true, pricing, count: pricing.length };
  } else if (endpointKey === 'public.transactions.status') {
    const ref = String(pathParamRef || params.query.reference || '').trim();
    const hit = (s.hacos_public_api_requests as any[]).find(
      (r) => r.api_account_id === acct.id && r.request_id === ref
    );
    if (!hit) {
      return reject(404, 'TRANSACTION_NOT_FOUND', 'Transaction reference not found for your API account.', endpointKey, 'failed');
    }
    const safeSnap = hit.response_snapshot && typeof hit.response_snapshot === 'object' ? { ...hit.response_snapshot } : null;
    if (safeSnap?.execution) {
      delete safeSnap.execution.provider_used;
      delete safeSnap.execution.failover_used;
    }
    respPayload = {
      success: true,
      transaction: {
        request_id: hit.request_id,
        endpoint_key: hit.endpoint_key,
        environment: hit.environment,
        billing_mode: hit.billing_mode,
        status: hit.status,
        http_status: hit.http_status,
        charged_amount_ngn: Number(hit.charged_amount_ngn || 0),
        created_at: hit.created_at,
        result: safeSnap,
      },
    };
  } else if (endpointKey === 'public.telecom.plans') {
    const net = String(params.query.network || '').trim().toUpperCase();
    const livePlans: any[] = Array.isArray(s.data_plans) ? s.data_plans : [];
    const plans = livePlans.length > 0
      ? livePlans
          .filter((p) => {
            if (p.is_active === false || p.status === 'inactive') return false;
            const cost = Number(p.cost_price ?? p.provider_cost ?? 0);
            const price = Number(p.selling_price ?? p.price ?? p.amount ?? 0);
            if (cost > 0 && price < cost) return false; // Exclude loss-making plans from public API!
            return !net || String(p.network || '').toUpperCase() === net;
          })
          .map((p) => ({
            network: String(p.network || '').toUpperCase(),
            plan_code: String(p.plan_code || p.id),
            name: String(p.plan_name || p.name),
            amount_ngn: Number(p.selling_price ?? p.price ?? p.amount ?? 0),
          }))
      : SEEDED_DATA_PLANS.filter((p) => !net || p.network === net);
    respPayload = { success: true, network: net || 'ALL', source: livePlans.length > 0 ? 'live_db' : 'catalog', plans };
  } else if (endpointKey === 'public.cable.packages') {
    const prov = String(params.query.provider || '').trim().toLowerCase();
    const livePkgs: any[] = Array.isArray(s.cable_packages) ? s.cable_packages : [];
    const packages = livePkgs
      .filter((p) => p.is_active !== false && (!prov || String(p.provider || '').toLowerCase() === prov))
      .map((p) => ({
        provider: String(p.provider || '').toLowerCase(),
        variation_code: String(p.variation_code || p.code || p.id),
        name: String(p.name || ''),
        amount_ngn: Number(p.selling_price ?? p.price ?? p.amount ?? 0),
      }));
    respPayload = { success: true, provider: prov || 'ALL', packages, count: packages.length };
  } else if (endpointKey === 'public.printing.catalog') {
    const liveCats: any[] = Array.isArray(s.printing_categories) ? s.printing_categories : [];
    const categories = liveCats.length > 0
      ? liveCats
          .filter((c) => c.is_active !== false)
          .map((c) => ({
            code: String(c.code || c.slug || c.id),
            name: String(c.name || ''),
            description: c.description || null,
            turnaround: c.turnaround || 'Standard',
          }))
      : [
          { code: 'A4_DOC_PRINT', name: 'A4 Document Printing', turnaround: 'Same-day / 24h' },
          { code: 'ID_CARD_PVC', name: 'PVC Identity Card Printing', turnaround: '24h' },
          { code: 'FLYER_BROCHURE', name: 'Marketing Flyers & Brochures', turnaround: '48h' },
        ];
    respPayload = { success: true, source: liveCats.length > 0 ? 'live_db' : 'catalog', categories };
  } else {
    const validation = validateEndpointInput(endpointKey, body);
    if (!validation.valid) {
      return reject(422, 'INVALID_INPUT', validation.error || 'Invalid request payload.', endpointKey, 'failed');
    }

    const svc = endpoint.linked_commercial_service_code
      ? (s.hacos_commercial_services || []).find(
          (sv: any) => sv.service_code === endpoint.linked_commercial_service_code
        )
      : null;

    if (billingMode === 'live_wallet') {
      const unitNgn = Number(svc?.customer_price_ngn || 0);
      const reqAmt = Number(body.amount_ngn || 0);
      chargedAmountNgn = Number(Math.max(0, reqAmt > 0 ? reqAmt + unitNgn : unitNgn).toFixed(2));
      const spentMonth = (s.hacos_public_api_requests as any[])
        .filter((r) => r.api_account_id === acct.id && r.status === 'success' && String(r.created_at).startsWith(monthPrefix))
        .reduce((acc, r) => acc + Number(r.charged_amount_ngn || 0), 0);
      if (spentMonth + chargedAmountNgn > Number(acct.monthly_spend_cap_ngn || 50000)) {
        return reject(
          429,
          'MONTHLY_SPEND_CAP_EXCEEDED',
          `Monthly NGN spend cap (${acct.monthly_spend_cap_ngn}) exceeded.`,
          endpointKey,
          'rate_limited'
        );
      }
      if (!user || Number(user.wallet_balance || 0) < chargedAmountNgn) {
        return reject(422, 'WALLET_DEBIT_FAILED', 'Insufficient authoritative wallet balance.', endpointKey, 'failed');
      }
      const before = Number(user.wallet_balance || 0);
      user.wallet_balance = Number((before - chargedAmountNgn).toFixed(2));
      walletTxId = 'tx_pub_' + crypto.randomBytes(6).toString('hex');
      if (!Array.isArray(s.transactions)) s.transactions = [];
      s.transactions.unshift({
        id: walletTxId,
        user_id: user.id,
        type: 'debit',
        category: 'public_api_gateway',
        amount: chargedAmountNgn,
        balance_before: before,
        balance_after: user.wallet_balance,
        reference: `PUBAPI-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
        idempotency_key: idempotencyKey,
        description: `Public API request (${endpointKey})`,
        status: 'completed',
        created_at: new Date().toISOString(),
      });
    }

    // Outbound bridge via Phase P — NEVER expose internal provider_key / failover_used externally!
    let execMeta: { mode: string; reference: string } = {
      mode: isSandbox ? 'sandbox_simulated' : 'live',
      reference: requestId,
    };
    let outData: Record<string, any> = {};
    const outKey = endpoint.outbound_service_code;
    if (outKey && ['airtime', 'data', 'cable', 'electricity', 'exam_pin', 'nin_verify', 'bvn_verify'].includes(outKey)) {
      const opMap: Record<string, string> = {
        airtime: 'airtime_purchase',
        data: 'data_purchase',
        cable: 'cable_purchase',
        electricity: 'electricity_purchase',
        exam_pin: 'exam_pin_purchase',
        nin_verify: 'nin_verify',
        bvn_verify: 'bvn_verify',
      };
      const sysCtx: ExpressKnowledgeCtx = {
        user_id: keyRow.user_id,
        full_name: 'Public API Gateway',
        is_ceo: false,
        is_chief_of_staff: false,
        is_auditor: false,
        is_read_only: false,
        is_department_scoped: false,
        scoped_departments: [],
        country_scope: 'NG',
        permissions: ['hacos.integrations.execute'],
      };
      const outRes = executeOutboundPreview(sysCtx, {
        business_service_key: outKey,
        operation: opMap[outKey],
        country_code: 'NG',
        mode: isSandbox ? 'sandbox_test' : 'live',
        idempotency_key: `pub_${requestId}`,
        payload: { ...body, country_code: 'NG' },
      });
      if (outRes.status === 200 && outRes.data) {
        outData = outRes.data;
        execMeta = {
          mode: isSandbox ? 'sandbox_simulated' : 'live',
          reference: String((outRes.data as any).execution_id || (outRes.data as any).request_id || requestId),
        };
      } else {
        if (billingMode === 'live_wallet' && chargedAmountNgn > 0 && user) {
          const refBefore = Number(user.wallet_balance || 0);
          user.wallet_balance = Number((refBefore + chargedAmountNgn).toFixed(2));
          const refundTxId = 'tx_pub_ref_' + crypto.randomBytes(6).toString('hex');
          s.transactions.unshift({
            id: refundTxId,
            user_id: user.id,
            type: 'credit',
            category: 'public_api_refund',
            amount: chargedAmountNgn,
            balance_before: refBefore,
            balance_after: user.wallet_balance,
            reference: `REFUND-PUBAPI-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
            idempotency_key: idempotencyKey ? `refund:${idempotencyKey}` : null,
            description: `Automatic refund for failed Public API outbound execution (${endpointKey})`,
            status: 'completed',
            created_at: new Date().toISOString(),
          });
          dispatchWebhookEvent({
            api_account_id: acct.id,
            user_id: keyRow.user_id,
            event_type: 'transaction.refunded',
            payload: { endpoint_key: endpointKey, status: 'refunded', refunded_amount_ngn: chargedAmountNgn, reference: requestId },
            request_id: requestId,
            environment: isSandbox ? 'sandbox' : 'production',
            idempotency_key: `tx_ref:${requestId}`,
          });
        }
        dispatchWebhookEvent({
          api_account_id: acct.id,
          user_id: keyRow.user_id,
          event_type: 'transaction.failed',
          payload: { endpoint_key: endpointKey, status: 'failed', reference: requestId },
          request_id: requestId,
          environment: isSandbox ? 'sandbox' : 'production',
          idempotency_key: `tx_fail:${requestId}`,
        });
        return reject(
          502,
          'OUTBOUND_PROVIDER_FAILED',
          String(outRes.error || 'Upstream fulfillment failed; any wallet charge has been refunded.'),
          endpointKey,
          'failed'
        );
      }
    }

    respPayload = {
      success: true,
      endpoint_key: endpointKey,
      status: isSandbox ? 'sandbox_simulated' : 'completed',
      environment: isSandbox ? 'sandbox' : 'production',
      billing_mode: billingMode,
      charged_amount_ngn: chargedAmountNgn,
      wallet_transaction_id: walletTxId,
      execution: execMeta,
    };

    if (endpointKey === 'public.identity.nin_verify') {
      const nin = String(body.nin || '').replace(/\D/g, '');
      respPayload.verification = isSandbox
        ? {
            verified: false,
            sandbox_simulated: true,
            nin_masked: `${nin.slice(0, 3)}*******${nin.slice(-1)}`,
            full_name: null,
            match_status: 'sandbox_simulated',
          }
        : {
            verified: Boolean(outData.verified),
            sandbox_simulated: false,
            nin_masked: `${nin.slice(0, 3)}*******${nin.slice(-1)}`,
            full_name: outData.full_name || null,
            match_status: outData.match_status || (outData.verified ? 'verified' : 'unverified'),
          };
    } else if (endpointKey === 'public.identity.bvn_verify') {
      const bvn = String(body.bvn || '').replace(/\D/g, '');
      respPayload.verification = isSandbox
        ? {
            verified: false,
            sandbox_simulated: true,
            bvn_masked: `${bvn.slice(0, 3)}*******${bvn.slice(-1)}`,
            full_name: null,
            match_status: 'sandbox_simulated',
          }
        : {
            verified: Boolean(outData.verified),
            sandbox_simulated: false,
            bvn_masked: `${bvn.slice(0, 3)}*******${bvn.slice(-1)}`,
            full_name: outData.full_name || null,
            match_status: outData.match_status || (outData.verified ? 'verified' : 'unverified'),
          };
    } else if (endpointKey === 'public.telecom.airtime' || endpointKey === 'public.telecom.data') {
      const phone = String(body.phone || '');
      respPayload.fulfillment = {
        reference: `PUB-TEL-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        network: String(body.network || 'MTN').toUpperCase(),
        phone_masked: phone.length >= 7 ? `${phone.slice(0, 4)}****${phone.slice(-3)}` : phone,
        plan_code: body.plan_code || null,
        face_value_ngn: Number(body.amount_ngn || 0),
      };
    } else if (endpointKey === 'public.bills.cable') {
      const smart = String(body.smartcard_number || '');
      respPayload.fulfillment = {
        reference: `PUB-CBL-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        provider: String(body.provider || '').toLowerCase(),
        smartcard_masked: smart.length >= 4 ? `****${smart.slice(-4)}` : smart,
        variation_code: body.variation_code || null,
        amount_ngn: Number(body.amount_ngn || 0),
      };
    } else if (endpointKey === 'public.bills.electricity') {
      respPayload.fulfillment = {
        reference: `PUB-ELC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        disco: String(body.disco || 'IKEDC').toUpperCase(),
        meter_type: String(body.meter_type || 'prepaid').toLowerCase(),
        token: isSandbox ? 'SANDBOX-0000-0000-0000' : (outData.token || null),
        amount_ngn: Number(body.amount_ngn || 0),
      };
    } else if (endpointKey === 'public.education.exam_pin') {
      const qty = Math.max(1, Math.min(10, Number(body.quantity || 1)));
      respPayload.fulfillment = {
        reference: `PUB-EDU-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        exam_body: String(body.exam_body || 'NECO').toUpperCase(),
        quantity: qty,
        pins: isSandbox
          ? Array.from({ length: qty }, (_, i) => ({
              serial: `SBX-DEMO-${i + 1}`,
              pin_masked: '****-DEMO',
            }))
          : (Array.isArray(outData.pins) ? outData.pins : []),
      };
    }

    dispatchWebhookEvent({
      api_account_id: acct.id,
      user_id: keyRow.user_id,
      event_type: 'transaction.completed',
      payload: {
        endpoint_key: endpointKey,
        status: respPayload.status,
        reference: requestId,
        charged_amount_ngn: chargedAmountNgn,
      },
      request_id: requestId,
      environment: isSandbox ? 'sandbox' : 'production',
      idempotency_key: `tx_ok:${requestId}`,
    });
  }

  respPayload.request_id = requestId;
  respPayload.idempotent_replay = false;
  keyRow.last_used_at = new Date().toISOString();

  logRequest(s, {
    request_id: requestId,
    idempotency_key: idempotencyKey,
    payload_sha256: payloadSha,
    api_account_id: acct.id,
    api_key_id: keyRow.id,
    app_id: app?.id || null,
    user_id: keyRow.user_id,
    endpoint_key: endpointKey,
    http_method: method,
    request_path: normalizedPath,
    environment: keyEnv,
    billing_mode: billingMode,
    sandbox_simulated: isSandbox,
    status: 'success',
    http_status: 200,
    latency_ms: Date.now() - startedAt,
    request_bytes: rawLen,
    client_ip_hash: ipHash,
    units_consumed: 1,
    charged_amount_ngn: chargedAmountNgn,
    wallet_transaction_id: walletTxId,
    response_snapshot: respPayload,
  });

  db.saveDatabase();
  return { status: 200, headers: headersOut, body: respPayload };
}

// ---- ADMIN CONTROL PLANE METHODS ----

export function getPublicGatewayAdminOverview() {
  const s = ensurePhaseQCollections();
  const gate = getGate();
  const apps = (s.hacos_public_api_apps as any[]).map((app) => {
    const acct = (s.hacos_customer_api_accounts || []).find((a: any) => a.id === app.api_account_id);
    const user = (s.users || []).find((u: any) => u.id === app.user_id);
    return {
      ...app,
      account_code: acct?.account_code || null,
      customer_name: user?.full_name || null,
      customer_email: user?.email || null,
    };
  });
  const endpoints = s.hacos_public_api_endpoints as PublicApiEndpointRecord[];
  const requests = (s.hacos_public_api_requests as any[]).slice(0, 100).map((r) => {
    const acct = (s.hacos_customer_api_accounts || []).find((a: any) => a.id === r.api_account_id);
    const user = (s.users || []).find((u: any) => u.id === r.user_id);
    const { response_snapshot, payload_sha256, ...safe } = r;
    return { ...safe, account_code: acct?.account_code || null, customer_email: user?.email || null };
  });
  const abuse = s.hacos_public_api_abuse_counters as any[];
  const now = Date.now();

  return {
    status: 200,
    data: {
      summary: {
        customer_api_access_enabled: Boolean(gate.customer_api_access_enabled),
        live_wallet_billing_enabled: Boolean(gate.live_wallet_billing_enabled),
        runware_standalone_api_blocked: Boolean(gate.runware_standalone_api_blocked),
        apps_total: apps.length,
        apps_active: apps.filter((a) => a.status === 'active').length,
        endpoints_total: endpoints.length,
        endpoints_enabled: endpoints.filter((e) => e.is_enabled).length,
        requests_logged: requests.length,
        blocked_abuse_subjects: abuse.filter((c) => c.blocked_until && Date.parse(c.blocked_until) > now).length,
      },
      apps,
      endpoints,
      requests,
      abuse_counters: abuse.slice(0, 50),
      valid_scopes: [...PUBLIC_API_VALID_SCOPES],
    },
  };
}

export function savePublicAppAdmin(
  ctx: ExpressKnowledgeCtx,
  body: Record<string, any>,
  id?: string,
  isPrimaryCeo = false
) {
  const s = ensurePhaseQCollections();
  const apps: any[] = s.hacos_public_api_apps;
  const existing = id ? apps.find((a) => a.id === id) : null;
  if (id && !existing) return { status: 404, error: 'Public API application not found.' };

  const accountId = String(body.api_account_id || existing?.api_account_id || '').trim();
  const appName = String(body.app_name || existing?.app_name || '').trim().slice(0, 120);
  if (!existing && (!accountId || !appName)) {
    return { status: 422, error: 'api_account_id and app_name are required.' };
  }

  const acct = (s.hacos_customer_api_accounts || []).find((a: any) => a.id === accountId);
  if (!acct) return { status: 404, error: 'Customer API account not found.' };

  const env = String(body.environment || existing?.environment || 'sandbox').toLowerCase();
  if (env !== 'sandbox' && env !== 'production') {
    return { status: 422, error: 'environment must be sandbox or production.' };
  }
  const status = String(body.status || existing?.status || 'pending_approval').toLowerCase();
  if (!['pending_approval', 'active', 'suspended', 'revoked'].includes(status)) {
    return { status: 422, error: 'Invalid app status.' };
  }

  const approvalId = body.approval_id || existing?.approval_id || null;
  if (env === 'production' && status === 'active' && !(ctx.is_ceo && isPrimaryCeo)) {
    if (!approvalId) {
      return {
        status: 403,
        code: 'CEO_AUTHORITY_REQUIRED',
        error: 'Activating a production Public API app requires Primary Super Admin CEO authority or an approved Tier 4 approval.',
      };
    }
    const approvals: any[] = Array.isArray(s.hacos_approvals) ? s.hacos_approvals : [];
    const apr = approvals.find((a: any) => a.id === approvalId);
    if (!apr) {
      return { status: 422, code: 'APPROVAL_NOT_FOUND', error: 'Referenced approval record does not exist.' };
    }
    if (!['approved', 'executed'].includes(String(apr.status || '').toLowerCase())) {
      return { status: 422, code: 'APPROVAL_NOT_APPROVED', error: `Approval status is '${apr.status}', not approved.` };
    }
    if (apr.expires_at && Date.parse(apr.expires_at) <= Date.now()) {
      return { status: 422, code: 'APPROVAL_EXPIRED', error: 'Referenced approval has expired.' };
    }
    const aprDept = String(apr.department_code || '').toUpperCase();
    if (aprDept !== 'TECH' && aprDept !== 'EXEC') {
      return { status: 422, code: 'APPROVAL_DEPT_MISMATCH', error: 'Approval department does not authorize public API activation.' };
    }
  }

  const validSet = new Set<string>(PUBLIC_API_VALID_SCOPES);
  const rawScopes: string[] = Array.isArray(body.allowed_scopes)
    ? body.allowed_scopes
    : existing?.allowed_scopes || ['public:read', 'catalog:read', 'telecom:read'];
  const allowed_scopes = rawScopes.filter((sc) => validSet.has(String(sc)));
  if (allowed_scopes.length === 0) allowed_scopes.push('public:read', 'catalog:read');

  const ip_allowlist = Array.isArray(body.ip_allowlist)
    ? [...new Set(body.ip_allowlist.map((ip: any) => String(ip).trim()).filter(Boolean))]
    : existing?.ip_allowlist || [];
  const max_payload_bytes = Math.max(1024, Math.min(524288, Number(body.max_payload_bytes ?? existing?.max_payload_bytes ?? 65536)));
  const now = new Date().toISOString();

  let saved: any;
  if (existing) {
    Object.assign(existing, {
      app_name: appName,
      description: body.description ?? existing.description ?? null,
      environment: env,
      allowed_scopes,
      ip_allowlist,
      webhook_url: body.webhook_url ?? existing.webhook_url ?? null,
      max_payload_bytes,
      status,
      approval_id: approvalId,
      approved_by_user_id: status === 'active' ? ctx.user_id : existing.approved_by_user_id,
      approved_at: status === 'active' && !existing.approved_at ? now : existing.approved_at,
      updated_at: now,
    });
    saved = existing;
  } else {
    saved = {
      id: 'happ_' + crypto.randomBytes(6).toString('hex'),
      api_account_id: accountId,
      user_id: acct.user_id,
      app_code: 'APP-' + crypto.randomBytes(3).toString('hex').toUpperCase(),
      app_name: appName,
      description: body.description || null,
      environment: env,
      allowed_scopes,
      ip_allowlist,
      webhook_url: body.webhook_url || null,
      max_payload_bytes,
      status,
      approval_id: approvalId,
      terms_accepted_at: body.terms_accepted_at || null,
      approved_by_user_id: status === 'active' ? ctx.user_id : null,
      approved_at: status === 'active' ? now : null,
      created_by_user_id: ctx.user_id,
      created_at: now,
      updated_at: now,
    };
    apps.unshift(saved);
  }

  appendAudit(
    ctx.user_id,
    existing ? 'HACOS_PUBLIC_API_APP_UPDATED' : 'HACOS_PUBLIC_API_APP_CREATED',
    'public_api_app',
    saved.id,
    { environment: env, status, allowed_scopes }
  );
  db.saveDatabase();
  return { status: existing ? 200 : 201, data: { app: saved } };
}

export function updatePublicEndpointAdmin(ctx: ExpressKnowledgeCtx, endpointKey: string, body: Record<string, any>) {
  const s = ensurePhaseQCollections();
  const ep = (s.hacos_public_api_endpoints as PublicApiEndpointRecord[]).find((e) => e.endpoint_key === endpointKey);
  if (!ep) return { status: 404, error: 'Public API endpoint not found.' };
  const gate = getGate();
  const nextEnabled = body.is_enabled !== undefined ? Boolean(body.is_enabled) : ep.is_enabled;
  if (ep.is_runware_derived && nextEnabled && gate.runware_standalone_api_blocked) {
    return {
      status: 403,
      code: 'RUNWARE_RESALE_LOCK_ENFORCED',
      error: 'Cannot enable a Runware-derived endpoint while standalone resale lock is active.',
    };
  }
  ep.is_enabled = nextEnabled;
  if (body.production_supported !== undefined) ep.production_supported = Boolean(body.production_supported);
  if (body.rate_limit_rpm !== undefined) ep.rate_limit_rpm = Math.max(1, Math.min(1000, Number(body.rate_limit_rpm)));
  if (body.max_payload_bytes !== undefined) {
    ep.max_payload_bytes = Math.max(1024, Math.min(524288, Number(body.max_payload_bytes)));
  }
  ep.updated_at = new Date().toISOString();
  appendAudit(ctx.user_id, 'HACOS_PUBLIC_ENDPOINT_UPDATED', 'public_api_endpoint', ep.id, {
    endpoint_key: endpointKey,
    is_enabled: ep.is_enabled,
    production_supported: ep.production_supported,
    rate_limit_rpm: ep.rate_limit_rpm,
  });
  db.saveDatabase();
  return { status: 200, data: { endpoint: ep } };
}

export function issueOrRotatePublicApiKey(
  ctx: ExpressKnowledgeCtx,
  accountId: string,
  body: Record<string, any>
) {
  const s = ensurePhaseQCollections();
  const acct = (s.hacos_customer_api_accounts || []).find((a: any) => a.id === accountId);
  if (!acct) return { status: 404, error: 'Customer API account not found.' };

  const appId = body.app_id ? String(body.app_id).trim() : null;
  let env = String(body.environment || 'sandbox').toLowerCase();
  if (env !== 'sandbox' && env !== 'production') {
    return { status: 422, error: 'environment must be sandbox or production.' };
  }
  if (appId) {
    const app = (s.hacos_public_api_apps as any[]).find((ap) => ap.id === appId && ap.api_account_id === accountId);
    if (!app) return { status: 404, error: 'Linked public API app not found for this account.' };
    env = String(app.environment).toLowerCase();
  }

  const rotateFrom = body.rotate_from_key_id ? String(body.rotate_from_key_id).trim() : null;
  if (rotateFrom) {
    const oldKey = (s.hacos_customer_api_keys || []).find(
      (k: any) => k.id === rotateFrom && k.api_account_id === accountId
    );
    if (oldKey) {
      oldKey.status = 'revoked';
      oldKey.revoked_at = new Date().toISOString();
    }
  }

  const prefixTag = env === 'production' ? 'hbk_live_' : 'hbk_test_';
  const plaintext = prefixTag + crypto.randomBytes(16).toString('hex');
  const key_hash = crypto.createHash('sha256').update(plaintext).digest('hex');
  const key_prefix = plaintext.slice(0, 14);
  const validSet = new Set<string>(PUBLIC_API_VALID_SCOPES);
  const scopes = Array.isArray(body.scopes)
    ? body.scopes.map(String).filter((sc) => validSet.has(sc))
    : null;
  const ip_allowlist = Array.isArray(body.ip_allowlist)
    ? [...new Set(body.ip_allowlist.map((ip: any) => String(ip).trim()).filter(Boolean))]
    : null;

  const keyRecord = {
    id: 'ckey_' + crypto.randomBytes(6).toString('hex'),
    api_account_id: accountId,
    app_id: appId,
    user_id: acct.user_id,
    account_code: acct.account_code,
    key_label: String(body.key_label || (env === 'sandbox' ? 'Sandbox Key' : 'Production Key')).slice(0, 100),
    key_prefix,
    key_hash,
    secret_masked: `${key_prefix}...${plaintext.slice(-4)}`,
    environment: env,
    allowed_service_codes: Array.isArray(body.allowed_service_codes) ? body.allowed_service_codes : null,
    scopes,
    ip_allowlist,
    rpm_limit_override: body.rpm_limit_override ? Number(body.rpm_limit_override) : null,
    status: 'active',
    expires_at: body.expires_at || null,
    rotated_from_key_id: rotateFrom,
    created_at: new Date().toISOString(),
  };

  s.hacos_customer_api_keys.unshift(keyRecord);
  appendAudit(
    ctx.user_id,
    rotateFrom ? 'HACOS_PUBLIC_API_KEY_ROTATED' : 'HACOS_PUBLIC_API_KEY_ISSUED',
    'customer_api_key',
    keyRecord.id,
    { api_account_id: accountId, app_id: appId, environment: env, rotated_from_key_id: rotateFrom }
  );
  db.saveDatabase();

  const { key_hash: _drop, ...safe } = keyRecord;
  return {
    status: 201,
    data: {
      api_key: safe,
      plaintext_key_once: plaintext,
      one_time_secret_warning: 'Copy this API key now. Only its SHA-256 digest is persisted on the server.',
    },
  };
}
