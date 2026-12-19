/**
 * @file server/services/devPortalService.ts
 * Express Parity Service for HACOS Phase R — Customer Developer Portal & OpenAPI 3.1 Spec.
 * Strictly isolated to authenticated customers managing ONLY their own apps/keys/usage/docs.
 * OpenAPI 3.1 specification is generated dynamically from Phase Q's `hacos_public_api_endpoints`.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import { ensurePhaseQCollections, PUBLIC_API_VALID_SCOPES } from './publicApiGatewayService.js';
import {
  listIncidentsForDeveloper,
  listWebhooksForDeveloper,
  VALID_WEBHOOK_EVENTS,
} from './hacosPhase5aService.js';

export const DEV_PORTAL_TERMS_VERSION = '2026-12-v1';

function ensurePhaseRCollections(): any {
  const s = ensurePhaseQCollections();
  if (!Array.isArray(s.hacos_developer_portal_profiles)) s.hacos_developer_portal_profiles = [];
  if (!Array.isArray(s.hacos_developer_doc_feedback)) s.hacos_developer_doc_feedback = [];
  return s;
}

function getGate() {
  const s = db.data as any;
  return (
    s.hacos_commercial_authorizations || {
      customer_api_access_enabled: false,
      live_wallet_billing_enabled: false,
      runware_standalone_api_blocked: true,
    }
  );
}

function schemaForEndpoint(endpointKey: string): Record<string, any> {
  switch (endpointKey) {
    case 'public.telecom.airtime':
      return {
        type: 'object',
        required: ['network', 'phone', 'amount_ngn'],
        properties: {
          network: { type: 'string', example: 'MTN' },
          phone: { type: 'string', example: '08030000000' },
          amount_ngn: { type: 'number', minimum: 50, example: 200 },
        },
      };
    case 'public.telecom.data':
      return {
        type: 'object',
        required: ['network', 'phone', 'plan_code'],
        properties: {
          network: { type: 'string', example: 'MTN' },
          phone: { type: 'string', example: '08030000000' },
          plan_code: { type: 'string', example: 'MTN-1GB-SME' },
        },
      };
    case 'public.bills.electricity':
      return {
        type: 'object',
        required: ['disco', 'meter_number', 'amount_ngn'],
        properties: {
          disco: { type: 'string', example: 'IKEDC' },
          meter_number: { type: 'string', example: '45012345678' },
          meter_type: { type: 'string', enum: ['prepaid', 'postpaid'], example: 'prepaid' },
          amount_ngn: { type: 'number', minimum: 500, example: 2000 },
        },
      };
    case 'public.education.exam_pin':
      return {
        type: 'object',
        required: ['exam_body', 'quantity'],
        properties: {
          exam_body: { type: 'string', enum: ['WAEC', 'NECO', 'JAMB'], example: 'NECO' },
          quantity: { type: 'integer', minimum: 1, maximum: 10, example: 1 },
        },
      };
    case 'public.identity.nin_verify':
      return {
        type: 'object',
        required: ['nin'],
        properties: {
          nin: { type: 'string', pattern: '^[0-9]{11}$', example: '12345678901' },
        },
      };
    case 'public.bills.cable':
      return {
        type: 'object',
        required: ['provider', 'smartcard_number', 'variation_code'],
        properties: {
          provider: { type: 'string', enum: ['dstv', 'gotv', 'startimes', 'showmax'], example: 'dstv' },
          smartcard_number: { type: 'string', example: '1212121212' },
          variation_code: { type: 'string', example: 'dstv-padi' },
          phone: { type: 'string', example: '08030000000' },
          amount_ngn: { type: 'number', minimum: 100, example: 3600 },
        },
      };
    case 'public.identity.bvn_verify':
      return {
        type: 'object',
        required: ['bvn'],
        properties: {
          bvn: { type: 'string', pattern: '^[0-9]{11}$', example: '22345678901' },
        },
      };
    default:
      return { type: 'object' };
  }
}

export function buildOpenApiSpec() {
  const s = ensurePhaseQCollections();
  const gate = getGate();
  const endpoints = (s.hacos_public_api_endpoints as any[]).filter((e) => !e.is_runware_derived);
  const paths: Record<string, Record<string, any>> = {};

  for (const ep of endpoints) {
    const method = String(ep.http_method || 'GET').toLowerCase();
    const pathPattern = String(ep.path_pattern || '');
    if (!pathPattern) continue;

    const op: Record<string, any> = {
      operationId: String(ep.endpoint_key).replace(/\./g, '_'),
      summary: ep.summary,
      tags: [String(ep.service_category || 'general').replace(/^\w/, (c) => c.toUpperCase())],
      'x-endpoint-key': ep.endpoint_key,
      'x-required-scope': ep.required_scope,
      'x-enabled': Boolean(ep.is_enabled),
      'x-requires-wallet-billing': Boolean(ep.requires_wallet_billing),
      'x-sandbox-supported': Boolean(ep.sandbox_supported),
      'x-production-supported': Boolean(ep.production_supported),
      'x-rate-limit-rpm': Number(ep.rate_limit_rpm || 30),
      'x-max-payload-bytes': Number(ep.max_payload_bytes || 65536),
      security: pathPattern === '/api/v1/public/health' ? [] : [{ ApiKeyHeader: [] }, { BearerApiKey: [] }],
      responses: {
        '200': { description: 'Successful response with X-Request-Id correlation header.' },
        '401': { description: 'Missing, invalid, revoked, or expired hbk_* API key.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        '403': { description: 'Gateway disabled by CEO gate, missing scope, IP blocked, or billing disabled.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        '404': { description: 'Resource or endpoint not found.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        '409': { description: 'Idempotency conflict on reused key with different payload.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        '413': { description: 'Request payload exceeded max_payload_bytes.' },
        '422': { description: 'Validation error or missing Idempotency-Key on POST.' },
        '429': { description: 'Rate limit, quota, or abuse lockout exceeded.' },
      },
    };
    const params: any[] = [];
    if (pathPattern.includes('{reference}') || pathPattern.includes(':reference')) {
      params.push({ name: 'reference', in: 'path', required: true, schema: { type: 'string' }, description: 'Request ID or transaction reference owned by caller.' });
    }
    if (ep.endpoint_key === 'public.telecom.plans') {
      params.push({ name: 'network', in: 'query', required: false, schema: { type: 'string', enum: ['MTN', 'AIRTEL', 'GLO', '9MOBILE'] } });
    } else if (ep.endpoint_key === 'public.cable.packages') {
      params.push({ name: 'provider', in: 'query', required: false, schema: { type: 'string', enum: ['dstv', 'gotv', 'startimes', 'showmax'] } });
    } else if (ep.endpoint_key === 'public.pricing.list') {
      params.push({ name: 'domain', in: 'query', required: false, schema: { type: 'string' } });
    }
    if (method === 'post') {
      params.push({
        name: 'Idempotency-Key',
        in: 'header',
        required: true,
        schema: { type: 'string', maxLength: 120 },
        description: 'Unique idempotency key for safe retries.',
      });
      op.requestBody = {
        required: true,
        content: { 'application/json': { schema: schemaForEndpoint(ep.endpoint_key) } },
      };
    }
    if (params.length > 0) op.parameters = params;
    paths[pathPattern] ||= {};
    paths[pathPattern][method] = op;
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'HambakTech Public API Gateway',
      version: '1.1.0',
      description:
        'Official consumer API specification driven directly from approved gateway endpoints, including telecom, cable TV, electricity, exam PINs, identity verification, printing catalogue, transaction status lookup, approved developer pricing, and signed webhooks.',
    },
    'x-governance': {
      gateway_enabled: Boolean(gate.customer_api_access_enabled),
      live_billing_enabled: Boolean(gate.live_wallet_billing_enabled),
      runware_standalone_blocked: Boolean(gate.runware_standalone_api_blocked),
    },
    'x-webhooks': {
      signature_header: 'X-Hambak-Signature',
      signature_format: 't={unix_ts},v1={hmac_sha256(t + "." + raw_body, signing_secret)}',
      events: [...VALID_WEBHOOK_EVENTS],
      ssrf_policy: 'HTTPS-only; private/loopback/reserved/metadata IP targets blocked.',
      retry_policy: 'Bounded exponential backoff (max 5 attempts) then dead_letter.',
    },
    servers: [
      { url: '/', description: 'Current Environment (Sandbox / Production isolated by hbk_test_* vs hbk_live_*)' },
    ],
    components: {
      securitySchemes: {
        ApiKeyHeader: { type: 'apiKey', in: 'header', name: 'X-Api-Key' },
        BearerApiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'hbk_*' },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            status: { type: 'string', example: 'error' },
            code: { type: 'string', example: 'INVALID_INPUT' },
            message: { type: 'string' },
            request_id: { type: 'string' },
            timestamp: { type: 'string', format: 'date-time' },
          },
        },
        WebhookEvent: {
          type: 'object',
          properties: {
            id: { type: 'string', example: 'evt_a1b2c3d4e5f6' },
            type: { type: 'string', enum: [...VALID_WEBHOOK_EVENTS] },
            environment: { type: 'string', enum: ['sandbox', 'production'] },
            request_id: { type: 'string', nullable: true },
            created_at: { type: 'string', format: 'date-time' },
            data: { type: 'object' },
          },
        },
      },
    },
    paths,
  };
}

export function getDeveloperPortalOverview(userId: string) {
  const s = ensurePhaseRCollections();
  const gate = getGate();
  const profile = (s.hacos_developer_portal_profiles as any[]).find((p) => p.user_id === userId) || null;
  const account = (s.hacos_customer_api_accounts as any[]).find((a) => a.user_id === userId) || null;
  const apps = (s.hacos_public_api_apps as any[]).filter((a) => a.user_id === userId);
  const keys = (s.hacos_customer_api_keys as any[])
    .filter((k) => k.user_id === userId)
    .map((k) => {
      const { key_hash, ...safe } = k;
      return safe;
    });
  const requests = (s.hacos_public_api_requests as any[])
    .filter((r) => r.user_id === userId)
    .slice(0, 50)
    .map(({ response_snapshot, payload_sha256, ...safe }) => safe);
  const feedback = (s.hacos_developer_doc_feedback as any[]).filter((f) => f.user_id === userId).slice(0, 25);

  const today = new Date().toISOString().slice(0, 10);
  const errorCount = requests.filter((r) => Number(r.http_status || 200) >= 400).length;
  const todaySuccess = requests.filter((r) => r.status === 'success' && String(r.created_at || '').startsWith(today)).length;

  const whData = listWebhooksForDeveloper(userId);
  const incidents = listIncidentsForDeveloper(userId);

  return {
    success: true,
    terms_version: DEV_PORTAL_TERMS_VERSION,
    gate_status: {
      customer_api_access_enabled: Boolean(gate.customer_api_access_enabled),
      live_wallet_billing_enabled: Boolean(gate.live_wallet_billing_enabled),
      runware_standalone_api_blocked: Boolean(gate.runware_standalone_api_blocked),
    },
    profile,
    api_account: account,
    apps,
    api_keys: keys,
    recent_requests: requests,
    feedback,
    webhooks: whData.webhooks,
    webhook_deliveries: whData.deliveries,
    valid_webhook_events: whData.valid_events,
    incidents,
    analytics: {
      total_recent_requests: requests.length,
      error_count: errorCount,
      error_rate_pct: requests.length > 0 ? Number(((errorCount / requests.length) * 100).toFixed(1)) : 0,
      daily_requests_used: todaySuccess,
      daily_request_limit: Number(account?.daily_request_limit || 500),
      monthly_request_limit: Number(account?.monthly_request_limit || 10000),
      active_apps_count: apps.filter((a) => a.status === 'active').length,
      active_keys_count: keys.filter((k) => k.status === 'active').length,
      active_webhooks_count: whData.webhooks.filter((w) => w.status === 'active').length,
    },
    valid_scopes: [...PUBLIC_API_VALID_SCOPES],
    openapi_spec: buildOpenApiSpec(),
  };
}

export function saveDeveloperPortalProfile(userId: string, body: Record<string, any>) {
  const s = ensurePhaseRCollections();
  const list: any[] = s.hacos_developer_portal_profiles;
  const now = new Date().toISOString();
  let profile = list.find((p) => p.user_id === userId);
  const acceptTerms = Boolean(body.accept_terms);

  if (!profile) {
    profile = {
      id: 'hdpp_' + crypto.randomBytes(6).toString('hex'),
      user_id: userId,
      api_account_id: null,
      organization_name: null,
      website_url: null,
      primary_use_case: null,
      technical_contact_email: null,
      webhook_default_url: null,
      terms_version: DEV_PORTAL_TERMS_VERSION,
      terms_accepted_at: null,
      onboarding_step: 'profile',
      portal_status: 'pending',
      created_at: now,
      updated_at: now,
    };
    list.unshift(profile);
  }

  if (body.organization_name !== undefined) profile.organization_name = String(body.organization_name).trim().slice(0, 160) || null;
  if (body.website_url !== undefined) profile.website_url = String(body.website_url).trim().slice(0, 255) || null;
  if (body.primary_use_case !== undefined) profile.primary_use_case = String(body.primary_use_case).trim().slice(0, 255) || null;
  if (body.technical_contact_email !== undefined) {
    profile.technical_contact_email = String(body.technical_contact_email).trim().slice(0, 191) || null;
  }
  if (body.webhook_default_url !== undefined) {
    profile.webhook_default_url = String(body.webhook_default_url).trim().slice(0, 255) || null;
  }
  profile.terms_version = DEV_PORTAL_TERMS_VERSION;
  if (acceptTerms && !profile.terms_accepted_at) profile.terms_accepted_at = now;
  profile.onboarding_step = profile.terms_accepted_at ? (profile.api_account_id ? 'ready' : 'sandbox_app') : 'terms';
  if (profile.terms_accepted_at && profile.portal_status === 'pending') profile.portal_status = 'sandbox_active';
  profile.updated_at = now;

  db.saveDatabase();
  return { status: 200, data: { profile } };
}

export function createSelfServiceDeveloperApp(userId: string, body: Record<string, any>) {
  const s = ensurePhaseRCollections();
  const profile = (s.hacos_developer_portal_profiles as any[]).find((p) => p.user_id === userId);
  if (!profile || !profile.terms_accepted_at) {
    return { status: 422, code: 'DEVELOPER_TERMS_REQUIRED', error: 'Accept Developer Terms before registering an application.' };
  }
  const appName = String(body.app_name || '').trim().slice(0, 120);
  if (!appName) return { status: 422, error: 'app_name is required.' };
  const env = String(body.environment || 'sandbox').toLowerCase();
  if (env !== 'sandbox' && env !== 'production') {
    return { status: 422, error: 'environment must be sandbox or production.' };
  }

  let acct = (s.hacos_customer_api_accounts as any[]).find((a) => a.user_id === userId);
  if (!acct) {
    acct = {
      id: 'capi_' + crypto.randomBytes(6).toString('hex'),
      user_id: userId,
      account_code: 'API-' + crypto.randomBytes(3).toString('hex').toUpperCase(),
      plan_tier: 'developer',
      allowed_service_codes: [],
      rpm_limit: 30,
      daily_request_limit: 500,
      monthly_request_limit: 10000,
      monthly_spend_cap_ngn: 50000,
      status: 'active',
      notes: 'Created via Phase R Developer Portal self-service',
      created_at: new Date().toISOString(),
    };
    s.hacos_customer_api_accounts.unshift(acct);
    profile.api_account_id = acct.id;
  }

  const validSet = new Set<string>([...PUBLIC_API_VALID_SCOPES]);
  const rawScopes: string[] = Array.isArray(body.allowed_scopes)
    ? body.allowed_scopes
    : ['public:read', 'catalog:read', 'account:read', 'telecom:read', 'printing:read'];
  const allowed_scopes = rawScopes.map(String).filter((sc) => validSet.has(sc));
  if (allowed_scopes.length === 0) allowed_scopes.push('public:read', 'catalog:read');
  const ip_allowlist = Array.isArray(body.ip_allowlist)
    ? [...new Set(body.ip_allowlist.map((ip: any) => String(ip).trim()).filter(Boolean))]
    : [];

  const status = env === 'production' ? 'pending_approval' : 'active';
  const now = new Date().toISOString();
  const app = {
    id: 'happ_' + crypto.randomBytes(6).toString('hex'),
    api_account_id: acct.id,
    user_id: userId,
    app_code: 'APP-' + crypto.randomBytes(3).toString('hex').toUpperCase(),
    app_name: appName,
    description: body.description ? String(body.description).trim().slice(0, 255) : null,
    environment: env,
    allowed_scopes,
    ip_allowlist,
    webhook_url: null,
    max_payload_bytes: 65536,
    status,
    approval_id: null,
    terms_accepted_at: profile.terms_accepted_at,
    approved_by_user_id: null,
    approved_at: null,
    created_by_user_id: userId,
    created_at: now,
    updated_at: now,
  };
  s.hacos_public_api_apps.unshift(app);
  profile.onboarding_step = 'ready';
  profile.portal_status = env === 'production' ? 'production_requested' : 'sandbox_active';
  profile.updated_at = now;

  db.saveDatabase();
  return { status: 201, data: { app } };
}

export function issueOrRotateSelfServiceKey(userId: string, body: Record<string, any>) {
  const s = ensurePhaseRCollections();
  const acct = (s.hacos_customer_api_accounts as any[]).find((a) => a.user_id === userId);
  if (!acct) return { status: 404, error: 'Create a sandbox developer app first before issuing API keys.' };
  const appId = String(body.app_id || '').trim();
  if (!appId) return { status: 422, error: 'app_id is required.' };
  const app = (s.hacos_public_api_apps as any[]).find((a) => a.id === appId && a.user_id === userId);
  if (!app) return { status: 404, error: 'Developer application not found.' };
  if (app.environment === 'production' && app.status !== 'active') {
    return {
      status: 403,
      code: 'PRODUCTION_APP_PENDING_APPROVAL',
      error: 'Production keys cannot be issued until CEO/Admin approves the production application.',
    };
  }

  const rotateFrom = String(body.rotate_from_key_id || '').trim() || null;
  if (rotateFrom) {
    const oldKey = (s.hacos_customer_api_keys as any[]).find((k) => k.id === rotateFrom && k.user_id === userId);
    if (!oldKey) return { status: 404, error: 'Original API key not found for rotation.' };
    oldKey.status = 'revoked';
    oldKey.revoked_at = new Date().toISOString();
  }

  const env = String(app.environment || 'sandbox').toLowerCase();
  const prefixTag = env === 'production' ? 'hbk_live_' : 'hbk_test_';
  const plaintext = prefixTag + crypto.randomBytes(16).toString('hex');
  const key_hash = crypto.createHash('sha256').update(plaintext).digest('hex');
  const key_prefix = plaintext.slice(0, 14);
  const appScopes: string[] = Array.isArray(app.allowed_scopes) ? app.allowed_scopes : ['public:read'];
  const requestedScopes = Array.isArray(body.scopes) ? body.scopes.map(String) : appScopes;
  const effectiveScopes = requestedScopes.filter((sc) => appScopes.includes(sc));
  const ip_allowlist = Array.isArray(body.ip_allowlist)
    ? [...new Set(body.ip_allowlist.map((ip: any) => String(ip).trim()).filter(Boolean))]
    : null;

  const keyRec = {
    id: 'ckey_' + crypto.randomBytes(6).toString('hex'),
    api_account_id: acct.id,
    app_id: appId,
    user_id: userId,
    account_code: acct.account_code,
    key_label: String(body.key_label || (env === 'production' ? 'Production Key' : 'Sandbox Key')).slice(0, 100),
    key_prefix,
    key_hash,
    secret_masked: `${key_prefix}...${plaintext.slice(-4)}`,
    environment: env,
    allowed_service_codes: null,
    scopes: effectiveScopes.length > 0 ? effectiveScopes : appScopes,
    ip_allowlist: ip_allowlist && ip_allowlist.length > 0 ? ip_allowlist : null,
    rpm_limit_override: null,
    status: 'active',
    expires_at: null,
    rotated_from_key_id: rotateFrom,
    created_at: new Date().toISOString(),
  };
  s.hacos_customer_api_keys.unshift(keyRec);
  db.saveDatabase();

  const { key_hash: _drop, ...safe } = keyRec;
  return {
    status: 201,
    data: {
      api_key: safe,
      plaintext_key_once: plaintext,
      one_time_secret_warning: 'Store this key securely now. Only its SHA-256 hash is kept on the server.',
    },
  };
}

export function revokeSelfServiceKey(userId: string, keyId: string) {
  const s = ensurePhaseRCollections();
  const key = (s.hacos_customer_api_keys as any[]).find((k) => k.id === keyId && k.user_id === userId);
  if (!key) return { status: 404, error: 'API key not found.' };
  key.status = 'revoked';
  key.revoked_at = new Date().toISOString();
  db.saveDatabase();
  return { status: 200, data: { id: keyId, status: 'revoked' } };
}

export function submitDeveloperDocFeedback(userId: string, body: Record<string, any>) {
  const s = ensurePhaseRCollections();
  const comment = String(body.comment || '').trim().slice(0, 2000);
  if (!comment) return { status: 422, error: 'comment is required.' };
  const rawCat = String(body.category || 'clarity').toLowerCase();
  const category = ['clarity', 'accuracy', 'bug_report', 'feature_request', 'support'].includes(rawCat)
    ? rawCat
    : 'clarity';
  const feedback = {
    id: 'hddf_' + crypto.randomBytes(6).toString('hex'),
    user_id: userId,
    endpoint_key: body.endpoint_key ? String(body.endpoint_key).trim().slice(0, 120) : null,
    rating: Math.max(1, Math.min(5, Number(body.rating || 5))),
    category,
    comment,
    support_ticket_id: null,
    status: 'open',
    created_at: new Date().toISOString(),
  };
  s.hacos_developer_doc_feedback.unshift(feedback);
  db.saveDatabase();
  return { status: 201, data: { feedback } };
}
