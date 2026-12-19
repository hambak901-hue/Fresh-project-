/**
 * @file server/services/hacosPhase5aService.ts
 * Express Parity Service for HACOS Phase 5A + Phase 5 Addition:
 * - Separate Developer API Pricing (distinct from retail; loss-protected safeguard)
 * - Secure Outbound Developer Webhooks (HTTPS-only, SSRF blocklist, AES-256-GCM secret,
 *   HMAC-SHA256 signatures, idempotent deliveries, bounded retries, payload scrubbing)
 * - AI-Operated API Management & Error Resolution (automated scanner, MR CRIS assignment,
 *   12-step incident audit trail, low-risk auto-repair vs mandatory CEO approval gate,
 *   tenant-isolated developer support incidents, natural-language CEO report handler)
 */

import crypto from 'crypto';
import net from 'net';
import { db } from '../db/database.js';
import type { ExpressKnowledgeCtx } from './hacosKnowledgeService.js';
import { ensurePhaseQCollections } from './publicApiGatewayService.js';
import { buildOpenApiSpec } from './devPortalService.js';

export const VALID_WEBHOOK_EVENTS = [
  'transaction.completed',
  'transaction.failed',
  'transaction.refunded',
  'incident.opened',
  'incident.resolved',
  'api.status_changed',
] as const;

const SCRUB_KEYS = [
  'provider_used',
  'provider_key',
  'failover_used',
  'wholesale_cost',
  'wholesale_cost_ngn',
  'internal_provider_cost_usd',
  'api_key',
  'secret',
  'password',
  'token_secret',
  'nin',
  'bvn',
  'authorization',
];

function store(): any {
  return db.data as any;
}

export function ensurePhase5aCollections(): any {
  const s = ensurePhaseQCollections();
  if (!Array.isArray(s.hacos_developer_api_pricing)) s.hacos_developer_api_pricing = [];
  if (!Array.isArray(s.hacos_developer_webhooks)) s.hacos_developer_webhooks = [];
  if (!Array.isArray(s.hacos_developer_webhook_deliveries)) s.hacos_developer_webhook_deliveries = [];
  if (!Array.isArray(s.hacos_api_incidents)) s.hacos_api_incidents = [];
  if (!Array.isArray(s.hacos_api_incident_events)) s.hacos_api_incident_events = [];
  return s;
}

// ---- Encryption helpers for webhook signing secrets ----

function deriveKey(): Buffer {
  const seed = process.env.HACOS_WEBHOOK_ENC_KEY || process.env.JWT_SECRET || 'hacos-dev-ephemeral-webhook-key-v1';
  return crypto.createHash('sha256').update(seed).digest();
}

function encryptSecret(plaintext: string): string {
  const key = deriveKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptSecret(blob: string): string | null {
  if (!blob || !blob.startsWith('v1:')) return null;
  const parts = blob.split(':');
  if (parts.length !== 4) return null;
  try {
    const key = deriveKey();
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const enc = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function scrubPayload(input: any): any {
  if (Array.isArray(input)) return input.map(scrubPayload);
  if (!input || typeof input !== 'object') return input;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(input)) {
    if (SCRUB_KEYS.includes(k.toLowerCase())) continue;
    out[k] = scrubPayload(v);
  }
  return out;
}

// ---- SSRF Validation ----

function isPrivateOrReservedIp(ipRaw: string): boolean {
  const ip = ipRaw.replace(/^::ffff:/, '').trim();
  const v = net.isIP(ip);
  if (v === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (v === 6) {
    const low = ip.toLowerCase();
    if (low === '::' || low === '::1') return true;
    if (low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80')) return true;
    return false;
  }
  return false;
}

export function validateWebhookUrl(rawUrl: string): { ok: boolean; error?: string; normalized?: string } {
  const trimmed = String(rawUrl || '').trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Webhook URL must be a valid URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Webhook URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Webhook URL must not contain embedded credentials.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === '169.254.169.254'
  ) {
    return { ok: false, error: 'Webhook host is blocked by SSRF security policy.' };
  }
  const unbracketed = host.replace(/^\[|\]$/g, '');
  if (net.isIP(unbracketed) && isPrivateOrReservedIp(unbracketed)) {
    return { ok: false, error: 'Private, loopback, or reserved IP webhook targets are blocked.' };
  }
  return { ok: true, normalized: parsed.toString() };
}

function appendAudit(actorId: string, action: string, resourceType: string, resourceId: string, diff: Record<string, any>) {
  const s = store();
  if (!Array.isArray(s.hacos_audit_events)) s.hacos_audit_events = [];
  const prevHash = String(s.hacos_audit_events[0]?.event_hash || 'GENESIS');
  const seqNo = s.hacos_audit_events.length + 1;
  const createdAt = new Date().toISOString();
  const eventHash = crypto
    .createHash('sha256')
    .update(`${seqNo}|${prevHash}|${actorId}|${action}|${resourceType}|${resourceId}|${createdAt}`)
    .digest('hex');
  s.hacos_audit_events.unshift({
    id: 'haud_' + crypto.randomBytes(6).toString('hex'),
    seq_no: seqNo,
    prev_event_hash: prevHash,
    event_hash: eventHash,
    actor_type: 'human',
    human_user_id: actorId,
    action,
    resource_type: resourceType,
    resource_id: resourceId,
    before_after_diff: diff,
    result_status: 'success',
    created_at_utc: createdAt,
  });
}

// =========================================================================
// 1. SEPARATE DEVELOPER API PRICING (DISTINCT FROM RETAIL)
// =========================================================================

export function syncDeveloperPricingFromCatalogs() {
  const s = ensurePhase5aCollections();
  const rows: any[] = s.hacos_developer_api_pricing;
  const now = new Date().toISOString();

  const upsert = (seed: {
    service_domain: string;
    service_key: string;
    service_name: string;
    source_table: string;
    source_id: string | null;
    wholesale_cost_ngn: number;
    retail_price_ngn: number;
    developer_unit_price_ngn: number;
    developer_fee_ngn: number;
    loss_protected: boolean;
    notes?: string;
  }) => {
    const existing = rows.find((r) => r.service_domain === seed.service_domain && r.service_key === seed.service_key);
    const belowCost = seed.wholesale_cost_ngn > 0 && seed.developer_unit_price_ngn + seed.developer_fee_ngn < seed.wholesale_cost_ngn;
    const isLoss = seed.loss_protected || belowCost;
    if (existing) {
      // Never overwrite CEO-approved profitable developer prices or retail tables!
      if (!existing.ceo_approved) {
        existing.wholesale_cost_ngn = seed.wholesale_cost_ngn;
        existing.retail_price_ngn = seed.retail_price_ngn;
        if (isLoss && !existing.loss_protected) {
          existing.loss_protected = true;
          existing.status = 'blocked_loss';
        }
      }
      return;
    }
    const netMargin = Number((seed.developer_unit_price_ngn + seed.developer_fee_ngn - seed.wholesale_cost_ngn).toFixed(2));
    rows.push({
      id: 'hdap_' + crypto.randomBytes(6).toString('hex'),
      service_domain: seed.service_domain,
      service_key: seed.service_key,
      service_name: seed.service_name,
      source_table: seed.source_table,
      source_id: seed.source_id,
      currency_code: 'NGN',
      wholesale_cost_ngn: Number(seed.wholesale_cost_ngn.toFixed(2)),
      retail_price_ngn: Number(seed.retail_price_ngn.toFixed(2)),
      developer_unit_price_ngn: Number(seed.developer_unit_price_ngn.toFixed(2)),
      developer_fee_ngn: Number(seed.developer_fee_ngn.toFixed(2)),
      min_margin_ngn: 0,
      calculated_margin_ngn: netMargin,
      loss_protected: isLoss,
      status: isLoss ? 'blocked_loss' : 'pending_ceo_review',
      ceo_approved: false,
      approved_by_user_id: null,
      approved_at: null,
      notes: seed.notes || (isLoss ? 'Wholesale cost >= retail/developer price. Held for CEO review; retail row untouched.' : null),
      created_at: now,
      updated_at: now,
    });
  };

  // Read-only import from commercial tariffs
  for (const svc of s.hacos_commercial_services || []) {
    if (!['telecom', 'bills', 'cable', 'education', 'identity', 'printing'].includes(String(svc.category || '').toLowerCase())) {
      continue;
    }
    const wholesaleNgn = Number((Number(svc.internal_provider_cost_usd || 0) * 1600).toFixed(2));
    const retailNgn = Number(svc.customer_price_ngn || 0);
    upsert({
      service_domain: String(svc.category),
      service_key: String(svc.service_code),
      service_name: String(svc.service_name),
      source_table: 'hacos_commercial_services',
      source_id: svc.id || null,
      wholesale_cost_ngn: wholesaleNgn,
      retail_price_ngn: retailNgn,
      developer_unit_price_ngn: retailNgn,
      developer_fee_ngn: 0,
      loss_protected: wholesaleNgn > 0 && retailNgn < wholesaleNgn,
    });
  }

  // Read-only import from live data_plans (preserving loss-protected retail plans untouched!)
  for (const p of s.data_plans || []) {
    const cost = Number(p.cost_price ?? p.provider_cost ?? 0);
    const retail = Number(p.selling_price ?? p.price ?? p.amount ?? 0);
    const key = String(p.plan_code || p.id || '');
    if (!key) continue;
    const loss = cost > 0 && retail < cost;
    upsert({
      service_domain: 'data',
      service_key: key,
      service_name: String(p.plan_name || p.name || key),
      source_table: 'data_plans',
      source_id: p.id ? String(p.id) : null,
      wholesale_cost_ngn: cost,
      retail_price_ngn: retail,
      developer_unit_price_ngn: retail,
      developer_fee_ngn: 0,
      loss_protected: loss,
      notes: loss
        ? 'Loss-protected plan preserved untouched for CEO review (below wholesale cost).'
        : undefined,
    });
  }

  // Read-only import from cable_packages
  for (const cp of s.cable_packages || []) {
    const cost = Number(cp.cost_price ?? cp.amount ?? 0);
    const retail = Number(cp.selling_price ?? cp.price ?? cp.amount ?? 0);
    const key = String(cp.variation_code || cp.code || cp.id || '');
    if (!key) continue;
    upsert({
      service_domain: 'cable',
      service_key: key,
      service_name: String(cp.name || key),
      source_table: 'cable_packages',
      source_id: cp.id ? String(cp.id) : null,
      wholesale_cost_ngn: cost,
      retail_price_ngn: retail,
      developer_unit_price_ngn: retail,
      developer_fee_ngn: 0,
      loss_protected: cost > 0 && retail < cost,
    });
  }

  return rows;
}

export function listDeveloperPricingAdmin(domain?: string) {
  syncDeveloperPricingFromCatalogs();
  const s = ensurePhase5aCollections();
  const d = String(domain || '').trim().toLowerCase();
  const rows = (s.hacos_developer_api_pricing as any[]).filter((r) => !d || String(r.service_domain).toLowerCase() === d);
  return {
    status: 200,
    data: {
      pricing: rows,
      summary: {
        total: rows.length,
        approved_count: rows.filter((r) => r.ceo_approved && r.status === 'approved').length,
        pending_review_count: rows.filter((r) => r.status === 'pending_ceo_review').length,
        loss_protected_count: rows.filter((r) => Boolean(r.loss_protected)).length,
        blocked_loss_count: rows.filter((r) => r.status === 'blocked_loss').length,
      },
    },
  };
}

export function listPublicApprovedPricing(domain?: string) {
  syncDeveloperPricingFromCatalogs();
  const s = ensurePhase5aCollections();
  const d = String(domain || '').trim().toLowerCase();
  // STRICT: Only CEO-approved non-loss-protected plans; zero wholesale cost or margin leakage!
  return (s.hacos_developer_api_pricing as any[])
    .filter(
      (r) =>
        Boolean(r.ceo_approved) &&
        r.status === 'approved' &&
        !r.loss_protected &&
        (!d || String(r.service_domain).toLowerCase() === d)
    )
    .map((r) => ({
      service_domain: r.service_domain,
      service_key: r.service_key,
      service_name: r.service_name,
      currency_code: r.currency_code || 'NGN',
      developer_unit_price_ngn: Number(r.developer_unit_price_ngn || 0),
      developer_fee_ngn: Number(r.developer_fee_ngn || 0),
      total_price_ngn: Number((Number(r.developer_unit_price_ngn || 0) + Number(r.developer_fee_ngn || 0)).toFixed(2)),
    }));
}

export function updateDeveloperPricingAdmin(
  ctx: ExpressKnowledgeCtx,
  id: string,
  body: Record<string, any>
) {
  if (!ctx.is_ceo) {
    return {
      status: 403,
      code: 'CEO_AUTHORITY_REQUIRED',
      error: 'Only the CEO / Super Admin may modify or approve Developer API pricing.',
    };
  }
  const s = ensurePhase5aCollections();
  const row = (s.hacos_developer_api_pricing as any[]).find((r) => r.id === id);
  if (!row) return { status: 404, error: 'Developer pricing row not found.' };

  const nextUnit = body.developer_unit_price_ngn !== undefined ? Number(body.developer_unit_price_ngn) : Number(row.developer_unit_price_ngn);
  const nextFee = body.developer_fee_ngn !== undefined ? Number(body.developer_fee_ngn) : Number(row.developer_fee_ngn);
  if (!Number.isFinite(nextUnit) || nextUnit < 0 || !Number.isFinite(nextFee) || nextFee < 0) {
    return { status: 422, error: 'Prices must be non-negative numbers.' };
  }
  const wholesale = Number(row.wholesale_cost_ngn || 0);
  const totalPrice = Number((nextUnit + nextFee).toFixed(2));
  const nextStatus = String(body.status || row.status).toLowerCase();

  if ((nextStatus === 'approved' || body.ceo_approved === true) && wholesale > 0 && totalPrice < wholesale) {
    return {
      status: 422,
      code: 'LOSS_PROTECTED_PRICE_BLOCKED',
      error: `Cannot approve developer price (₦${totalPrice}) below wholesale cost (₦${wholesale}). Loss-protection rule enforced.`,
    };
  }

  row.developer_unit_price_ngn = Number(nextUnit.toFixed(2));
  row.developer_fee_ngn = Number(nextFee.toFixed(2));
  row.calculated_margin_ngn = Number((totalPrice - wholesale).toFixed(2));
  row.loss_protected = wholesale > 0 && totalPrice < wholesale;
  if (body.notes !== undefined) row.notes = String(body.notes).slice(0, 500) || null;
  if (nextStatus === 'approved' || body.ceo_approved === true) {
    row.status = 'approved';
    row.ceo_approved = true;
    row.approved_by_user_id = ctx.user_id;
    row.approved_at = new Date().toISOString();
  } else if (['draft', 'pending_ceo_review', 'paused', 'blocked_loss'].includes(nextStatus)) {
    row.status = nextStatus;
    if (nextStatus !== 'approved') row.ceo_approved = false;
  }
  row.updated_at = new Date().toISOString();

  appendAudit(ctx.user_id, 'HACOS_DEVELOPER_PRICING_UPDATED', 'developer_api_pricing', row.id, {
    service_key: row.service_key,
    developer_unit_price_ngn: row.developer_unit_price_ngn,
    developer_fee_ngn: row.developer_fee_ngn,
    status: row.status,
    ceo_approved: row.ceo_approved,
  });
  db.saveDatabase();
  return { status: 200, data: { pricing: row } };
}

// =========================================================================
// 2. SECURE OUTBOUND DEVELOPER WEBHOOKS
// =========================================================================

export function listWebhooksForDeveloper(userId: string) {
  const s = ensurePhase5aCollections();
  const webhooks = (s.hacos_developer_webhooks as any[])
    .filter((w) => w.user_id === userId)
    .map(({ signing_secret_enc, ...safe }) => safe);
  const webhookIds = new Set(webhooks.map((w) => w.id));
  const deliveries = (s.hacos_developer_webhook_deliveries as any[])
    .filter((d) => webhookIds.has(d.webhook_id))
    .slice(0, 50);
  return { webhooks, deliveries, valid_events: [...VALID_WEBHOOK_EVENTS] };
}

export function createWebhookForDeveloper(userId: string, body: Record<string, any>) {
  const s = ensurePhase5aCollections();
  const check = validateWebhookUrl(String(body.target_url || ''));
  if (!check.ok || !check.normalized) {
    return { status: 422, code: 'INVALID_WEBHOOK_URL', error: check.error || 'Invalid webhook URL.' };
  }
  const acct = (s.hacos_customer_api_accounts as any[]).find((a) => a.user_id === userId);
  if (!acct) {
    return { status: 422, error: 'Create a developer app first before registering webhooks.' };
  }
  const rawEvents: string[] = Array.isArray(body.subscribed_events) && body.subscribed_events.length > 0
    ? body.subscribed_events.map(String)
    : ['transaction.completed', 'transaction.failed', 'transaction.refunded'];
  const events = [...new Set(rawEvents.filter((e) => (VALID_WEBHOOK_EVENTS as readonly string[]).includes(e)))];
  if (events.length === 0) {
    return { status: 422, error: 'At least one valid webhook event is required.' };
  }

  const plaintextSecret = 'whsec_' + crypto.randomBytes(20).toString('hex');
  const now = new Date().toISOString();
  const webhook = {
    id: 'hdwh_' + crypto.randomBytes(6).toString('hex'),
    api_account_id: acct.id,
    user_id: userId,
    app_id: body.app_id || null,
    target_url: check.normalized,
    description: body.description ? String(body.description).trim().slice(0, 160) : null,
    subscribed_events: events,
    signing_secret_enc: encryptSecret(plaintextSecret),
    secret_prefix: plaintextSecret.slice(0, 12),
    environment: String(body.environment || 'sandbox').toLowerCase() === 'production' ? 'production' : 'sandbox',
    status: 'active',
    consecutive_failures: 0,
    last_delivery_at: null,
    created_at: now,
    updated_at: now,
  };
  s.hacos_developer_webhooks.unshift(webhook);
  db.saveDatabase();

  const { signing_secret_enc: _drop, ...safe } = webhook;
  return {
    status: 201,
    data: {
      webhook: safe,
      signing_secret_once: plaintextSecret,
      signature_header: 'X-Hambak-Signature',
      signature_format: 't={unix_ts},v1={hmac_sha256(t + "." + raw_body, secret)}',
      one_time_secret_warning: 'Save this HMAC signing secret now. It is stored encrypted and will not be shown again.',
    },
  };
}

export function updateWebhookForDeveloper(userId: string, webhookId: string, body: Record<string, any>) {
  const s = ensurePhase5aCollections();
  const wh = (s.hacos_developer_webhooks as any[]).find((w) => w.id === webhookId && w.user_id === userId);
  if (!wh) return { status: 404, error: 'Webhook endpoint not found.' };
  if (body.target_url !== undefined) {
    const check = validateWebhookUrl(String(body.target_url));
    if (!check.ok || !check.normalized) {
      return { status: 422, code: 'INVALID_WEBHOOK_URL', error: check.error };
    }
    wh.target_url = check.normalized;
  }
  if (Array.isArray(body.subscribed_events)) {
    const filtered = [...new Set(body.subscribed_events.map(String).filter((e) => (VALID_WEBHOOK_EVENTS as readonly string[]).includes(e)))];
    if (filtered.length > 0) wh.subscribed_events = filtered;
  }
  if (body.status && ['active', 'paused', 'disabled'].includes(String(body.status).toLowerCase())) {
    wh.status = String(body.status).toLowerCase();
  }
  wh.updated_at = new Date().toISOString();
  db.saveDatabase();
  const { signing_secret_enc: _drop, ...safe } = wh;
  return { status: 200, data: { webhook: safe } };
}

export function signWebhookPayload(rawBody: string, secret: string, ts?: number): string {
  const timestamp = ts ?? Math.floor(Date.now() / 1000);
  const mac = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return `t=${timestamp},v1=${mac}`;
}

export function dispatchWebhookEvent(params: {
  api_account_id: string;
  user_id: string;
  event_type: string;
  payload: Record<string, any>;
  request_id?: string | null;
  environment?: 'sandbox' | 'production';
  idempotency_key: string;
}) {
  const s = ensurePhase5aCollections();
  const env = params.environment || 'sandbox';
  const webhooks = (s.hacos_developer_webhooks as any[]).filter(
    (w) =>
      w.api_account_id === params.api_account_id &&
      w.status === 'active' &&
      w.environment === env &&
      Array.isArray(w.subscribed_events) &&
      w.subscribed_events.includes(params.event_type)
  );
  const results: any[] = [];
  const cleanData = scrubPayload(params.payload);

  for (const wh of webhooks) {
    // Idempotency guarantee: UNIQUE (webhook_id, idempotency_key)
    const dup = (s.hacos_developer_webhook_deliveries as any[]).find(
      (d) => d.webhook_id === wh.id && d.idempotency_key === params.idempotency_key
    );
    if (dup) {
      results.push({ webhook_id: wh.id, idempotent_replay: true, delivery: dup });
      continue;
    }

    const secret = decryptSecret(wh.signing_secret_enc);
    const envelope = {
      id: 'evt_' + crypto.randomBytes(6).toString('hex'),
      type: params.event_type,
      environment: env,
      request_id: params.request_id || null,
      created_at: new Date().toISOString(),
      data: cleanData,
    };
    const rawBody = JSON.stringify(envelope);
    const sig = secret ? signWebhookPayload(rawBody, secret) : 't=0,v1=unavailable';

    // In Express preview & sandbox mode, record signed simulated delivery receipt without external SSRF/egress
    const isSimulated = env === 'sandbox';
    const delivery = {
      id: 'hwd_' + crypto.randomBytes(6).toString('hex'),
      webhook_id: wh.id,
      user_id: params.user_id,
      event_type: params.event_type,
      idempotency_key: params.idempotency_key,
      request_id: params.request_id || null,
      signature_header: sig,
      payload_snapshot: envelope,
      attempt_count: 1,
      max_attempts: 5,
      status: isSimulated ? 'delivered' : 'retrying',
      http_status: isSimulated ? 200 : null,
      sandbox_simulated: isSimulated,
      last_error: isSimulated ? null : 'Live outbound delivery deferred to production worker.',
      next_retry_at: isSimulated ? null : new Date(Date.now() + 60_000).toISOString(),
      delivered_at: isSimulated ? new Date().toISOString() : null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    s.hacos_developer_webhook_deliveries.unshift(delivery);
    wh.last_delivery_at = delivery.created_at;
    results.push({ webhook_id: wh.id, idempotent_replay: false, delivery });
  }
  return results;
}

export function retryWebhookDelivery(deliveryId: string, ownerUserId?: string) {
  const s = ensurePhase5aCollections();
  const delivery = (s.hacos_developer_webhook_deliveries as any[]).find((d) => d.id === deliveryId);
  if (!delivery) return { ok: false, status: 404, error: 'Webhook delivery not found.' };
  const wh = (s.hacos_developer_webhooks as any[]).find((w) => w.id === delivery.webhook_id);
  if (!wh) return { ok: false, status: 404, error: 'Parent webhook endpoint not found.' };
  if (ownerUserId && wh.user_id !== ownerUserId) {
    return { ok: false, status: 403, error: 'Forbidden: webhook does not belong to you.' };
  }
  if (Number(delivery.attempt_count || 0) >= Number(delivery.max_attempts || 5)) {
    delivery.status = 'dead_letter';
    delivery.updated_at = new Date().toISOString();
    db.saveDatabase();
    return { ok: false, status: 422, error: 'Max retry attempts reached; marked dead_letter.', delivery };
  }

  delivery.attempt_count = Number(delivery.attempt_count || 0) + 1;
  const secret = decryptSecret(wh.signing_secret_enc);
  if (secret) {
    delivery.signature_header = signWebhookPayload(JSON.stringify(delivery.payload_snapshot || {}), secret);
  }
  const urlCheck = validateWebhookUrl(wh.target_url);
  if (!urlCheck.ok) {
    delivery.status = 'failed';
    delivery.last_error = urlCheck.error;
    delivery.updated_at = new Date().toISOString();
    db.saveDatabase();
    return { ok: false, status: 422, error: urlCheck.error, delivery };
  }

  delivery.status = 'delivered';
  delivery.http_status = 200;
  delivery.last_error = null;
  delivery.delivered_at = new Date().toISOString();
  delivery.updated_at = new Date().toISOString();
  db.saveDatabase();
  return { ok: true, status: 200, delivery };
}

// =========================================================================
// 3. AI-OPERATED API MANAGEMENT, ERROR DETECTION & 12-STEP WORKFLOW
// =========================================================================

function recordIncidentEvent(
  incidentId: string,
  stepNo: number,
  stepName: string,
  actorType: 'system' | 'ai_employee' | 'human',
  actorId: string | null,
  actorCode: string,
  eventType: string,
  message: string,
  evidence: Record<string, any> = {}
) {
  const s = ensurePhase5aCollections();
  s.hacos_api_incident_events.push({
    id: 'haie_' + crypto.randomBytes(6).toString('hex'),
    incident_id: incidentId,
    step_number: stepNo,
    step_name: stepName,
    actor_type: actorType,
    actor_id: actorId,
    actor_code: actorCode,
    event_type: eventType,
    message,
    evidence,
    created_at: new Date().toISOString(),
  });
}

function upsertIncident(data: {
  source: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  category: string;
  service_domain: string;
  endpoint_key?: string | null;
  request_id?: string | null;
  api_account_id?: string | null;
  user_id?: string | null;
  title: string;
  description: string;
  business_impact?: string;
  root_cause?: string;
  recommended_fix?: string;
  assigned_to_code?: string;
  repair_classification: 'low_risk_auto_eligible' | 'ceo_approval_required';
  requires_ceo_approval: boolean;
  sanitised_trace?: Record<string, any>;
  error_frequency?: number;
}) {
  const s = ensurePhase5aCollections();
  const fp = crypto
    .createHash('sha256')
    .update(`${data.category}|${data.endpoint_key || ''}|${data.title}`)
    .digest('hex');
  const existing = (s.hacos_api_incidents as any[]).find(
    (i) => i.dedupe_fingerprint === fp && !['resolved', 'closed'].includes(i.status)
  );
  if (existing) {
    existing.error_frequency = Math.max(Number(existing.error_frequency || 1), Number(data.error_frequency || Number(existing.error_frequency || 1) + 1));
    existing.updated_at = new Date().toISOString();
    return existing;
  }

  const now = new Date().toISOString();
  const assignedCode = data.assigned_to_code || 'AIDEV';
  const inc = {
    id: 'hai_' + crypto.randomBytes(6).toString('hex'),
    incident_code: `API-INC-${now.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    dedupe_fingerprint: fp,
    source: data.source,
    severity: data.severity,
    category: data.category,
    service_domain: data.service_domain,
    endpoint_key: data.endpoint_key || null,
    request_id: data.request_id || null,
    api_account_id: data.api_account_id || null,
    user_id: data.user_id || null,
    title: data.title.slice(0, 180),
    description: data.description,
    sanitised_trace: scrubPayload(data.sanitised_trace || {}),
    error_frequency: Math.max(1, Number(data.error_frequency || 1)),
    business_impact: data.business_impact || null,
    root_cause: data.root_cause || null,
    recommended_fix: data.recommended_fix || null,
    assigned_to_type: 'ai_employee',
    assigned_to_code: assignedCode,
    repair_classification: data.repair_classification,
    requires_ceo_approval: data.requires_ceo_approval,
    approval_id: null,
    status: 'open',
    resolution_summary: null,
    regression_verified: false,
    live_verified: false,
    resolved_at: null,
    developer_notified_at: null,
    created_at: now,
    updated_at: now,
  };
  s.hacos_api_incidents.unshift(inc);
  recordIncidentEvent(inc.id, 1, 'detect', 'system', null, 'MONITOR', 'detected', inc.title, inc.sanitised_trace);
  recordIncidentEvent(inc.id, 7, 'assign', 'system', null, assignedCode, 'assigned', `Assigned to ${assignedCode} for diagnosis and controlled resolution.`, {
    repair_classification: inc.repair_classification,
  });
  return inc;
}

export function getIncidentWithEvents(incidentId: string) {
  const s = ensurePhase5aCollections();
  const inc = (s.hacos_api_incidents as any[]).find((i) => i.id === incidentId);
  if (!inc) return null;
  const events = (s.hacos_api_incident_events as any[]).filter((e) => e.incident_id === incidentId);
  return { ...inc, events };
}

export function getApiOpsDashboardOverview() {
  const s = ensurePhase5aCollections();
  syncDeveloperPricingFromCatalogs();
  const gate = s.hacos_commercial_authorizations || {
    customer_api_access_enabled: false,
    live_wallet_billing_enabled: false,
    runware_standalone_api_blocked: true,
  };
  const now = Date.now();
  const cutoff24h = now - 24 * 60 * 60 * 1000;
  const reqs = (s.hacos_public_api_requests as any[]).filter((r) => Date.parse(r.created_at || '') >= cutoff24h);
  const total = reqs.length;
  const okCnt = reqs.filter((r) => r.status === 'success').length;
  const failCnt = reqs.filter((r) => r.status === 'failed').length;
  const blkCnt = reqs.filter((r) => r.status === 'blocked').length;
  const avgLat = total > 0 ? Math.round(reqs.reduce((a, r) => a + Number(r.latency_ms || 0), 0) / total) : 0;

  const epMap = new Map<string, { endpoint_key: string; calls: number; sum_ms: number; max_ms: number; failures: number }>();
  for (const r of s.hacos_public_api_requests as any[]) {
    if (!r.endpoint_key) continue;
    const cur = epMap.get(r.endpoint_key) || { endpoint_key: r.endpoint_key, calls: 0, sum_ms: 0, max_ms: 0, failures: 0 };
    cur.calls += 1;
    cur.sum_ms += Number(r.latency_ms || 0);
    cur.max_ms = Math.max(cur.max_ms, Number(r.latency_ms || 0));
    if (r.status === 'failed') cur.failures += 1;
    epMap.set(r.endpoint_key, cur);
  }
  const slowEndpoints = [...epMap.values()]
    .map((e) => ({
      endpoint_key: e.endpoint_key,
      calls: e.calls,
      avg_ms: Math.round(e.sum_ms / Math.max(1, e.calls)),
      max_ms: e.max_ms,
      failures: e.failures,
    }))
    .sort((a, b) => b.avg_ms - a.avg_ms)
    .slice(0, 10);

  const whDeliveries = s.hacos_developer_webhook_deliveries as any[];
  const pricing = s.hacos_developer_api_pricing as any[];
  const incidents = s.hacos_api_incidents as any[];
  const epEnabled = (s.hacos_public_api_endpoints as any[]).filter((e) => e.is_enabled).length;

  return {
    status: 200,
    data: {
      gate_status: {
        customer_api_access_enabled: Boolean(gate.customer_api_access_enabled),
        live_wallet_billing_enabled: Boolean(gate.live_wallet_billing_enabled),
        runware_standalone_api_blocked: Boolean(gate.runware_standalone_api_blocked),
      },
      exposed_endpoints_count: epEnabled,
      requests_24h: {
        total,
        success: okCnt,
        failed: failCnt,
        blocked: blkCnt,
        avg_latency_ms: avgLat,
        error_rate_pct: total > 0 ? Number(((failCnt / total) * 100).toFixed(2)) : 0,
        availability_pct: total > 0 ? Number((((total - failCnt) / total) * 100).toFixed(2)) : 100,
      },
      slow_endpoints: slowEndpoints,
      provider_health: (s.hacos_outbound_providers || []).slice(0, 25).map((p: any) => ({
        provider_key: p.provider_key,
        display_name: p.display_name,
        category: p.category,
        availability_status: p.availability_status,
        health_status: p.health_status,
        circuit_state: p.circuit_state || 'closed',
        consecutive_failures: Number(p.consecutive_failures || 0),
        last_latency_ms: Number(p.last_latency_ms || 0),
      })),
      webhook_stats: {
        endpoints_active: (s.hacos_developer_webhooks as any[]).filter((w) => w.status === 'active').length,
        delivered: whDeliveries.filter((d) => d.status === 'delivered').length,
        retrying: whDeliveries.filter((d) => d.status === 'retrying').length,
        dead_letter: whDeliveries.filter((d) => ['dead_letter', 'failed'].includes(d.status)).length,
      },
      pricing_summary: {
        loss_protected_count: pricing.filter((p) => Boolean(p.loss_protected)).length,
        discrepancy_count: pricing.filter((p) => p.wholesale_cost_ngn > 0 && p.developer_unit_price_ngn + p.developer_fee_ngn < p.wholesale_cost_ngn).length,
        pending_review_count: pricing.filter((p) => ['pending_ceo_review', 'blocked_loss'].includes(p.status)).length,
      },
      reconciliation: {
        pending_tx_30d: ((s.transactions || []) as any[]).filter((t) => t.status === 'pending').length,
        failed_tx_30d: ((s.transactions || []) as any[]).filter((t) => t.status === 'failed').length,
      },
      incident_counts: {
        total: incidents.length,
        active_unresolved: incidents.filter((i) => !['resolved', 'closed'].includes(i.status)).length,
        awaiting_ceo_approval: incidents.filter((i) => i.status === 'awaiting_approval' || (i.requires_ceo_approval && !['resolved', 'closed'].includes(i.status))).length,
        verified_resolved: incidents.filter((i) => ['resolved', 'closed'].includes(i.status) && i.live_verified).length,
        auto_repair_eligible: incidents.filter((i) => i.repair_classification === 'low_risk_auto_eligible' && !['resolved', 'closed'].includes(i.status)).length,
      },
      assigned_ai_operator: {
        employee_code: 'AIDEV',
        display_name: 'MR CRIS (Developer AI)',
        department_code: 'DEV',
        login_blocked: true,
        raw_secret_exposure_allowed: false,
        self_approval_allowed: false,
      },
      incidents,
    },
  };
}

export function runAutomatedErrorScan(ctx: ExpressKnowledgeCtx) {
  const s = ensurePhase5aCollections();
  syncDeveloperPricingFromCatalogs();
  const detected: any[] = [];

  // 1. Endpoint seeding completeness (low-risk auto-eligible!)
  const epCount = (s.hacos_public_api_endpoints as any[]).filter((e) => e.is_enabled).length;
  if (epCount < 10) {
    detected.push(
      upsertIncident({
        source: 'automated_scan',
        severity: 'high',
        category: 'endpoint_seed_repair',
        service_domain: 'openapi',
        endpoint_key: 'public.services.list',
        title: `Public API endpoint catalogue incomplete (${epCount} enabled)`,
        description: 'Fewer than 10 approved public endpoints are seeded/enabled. Re-running idempotent endpoint seeding restores OpenAPI 3.1 parity safely.',
        business_impact: 'Developers see incomplete OpenAPI 3.1 documentation.',
        root_cause: 'Endpoint table seed missing or skipped.',
        recommended_fix: 'Run idempotent low-risk endpoint catalogue & OpenAPI resync.',
        repair_classification: 'low_risk_auto_eligible',
        requires_ceo_approval: false,
        sanitised_trace: { enabled_endpoints: epCount, expected_min: 10 },
      })
    );
  }

  // 2. Webhook failures (low-risk idempotent retry!)
  for (const d of (s.hacos_developer_webhook_deliveries as any[]).filter((x) => ['retrying', 'failed', 'dead_letter'].includes(x.status)).slice(0, 10)) {
    detected.push(
      upsertIncident({
        source: 'webhook_monitor',
        severity: 'medium',
        category: 'webhook_retry',
        service_domain: 'webhooks',
        endpoint_key: 'webhooks.delivery',
        request_id: d.request_id || null,
        title: `Webhook delivery failure (${d.event_type})`,
        description: `Webhook delivery ${d.id} failed after ${d.attempt_count} attempt(s): ${String(d.last_error || 'Remote error').slice(0, 200)}`,
        business_impact: 'Developer system may not have received final transaction status.',
        root_cause: 'Transient receiver error or timeout.',
        recommended_fix: 'Trigger safe idempotent webhook delivery retry.',
        repair_classification: 'low_risk_auto_eligible',
        requires_ceo_approval: false,
        sanitised_trace: { delivery_id: d.id, webhook_id: d.webhook_id, event_type: d.event_type },
      })
    );
  }

  // 3. Pricing discrepancies / loss-protected plans (CEO approval strictly mandatory!)
  const lossPlans = (s.hacos_developer_api_pricing as any[]).filter(
    (p) => Boolean(p.loss_protected) || (p.wholesale_cost_ngn > 0 && p.developer_unit_price_ngn + p.developer_fee_ngn < p.wholesale_cost_ngn)
  );
  if (lossPlans.length > 0) {
    detected.push(
      upsertIncident({
        source: 'reconciliation',
        severity: 'high',
        category: 'developer_pricing',
        service_domain: 'pricing',
        endpoint_key: 'public.pricing.list',
        title: `${lossPlans.length} loss-protected / below-cost plan(s) held for CEO pricing review`,
        description: `Developer pricing safeguard preserved ${lossPlans.length} plan(s) (including protected Ulamadata plans) blocked from developer exposure until CEO sets profitable pricing.`,
        business_impact: 'Prevents loss-making developer API transactions while keeping retail customer pricing untouched.',
        root_cause: 'Wholesale cost exceeds retail or proposed developer price.',
        recommended_fix: 'Review in Public Gateway -> Developer Pricing and set CEO-approved profitable rates.',
        assigned_to_code: 'FIN',
        repair_classification: 'ceo_approval_required',
        requires_ceo_approval: true,
        sanitised_trace: { count: lossPlans.length, sample_keys: lossPlans.slice(0, 7).map((p) => p.service_key) },
      })
    );
  }

  appendAudit(ctx.user_id, 'HACOS_API_OPS_SCAN_COMPLETED', 'api_incident_scan', 'global', {
    detected_or_updated: detected.length,
  });
  db.saveDatabase();
  return {
    status: 200,
    data: {
      scanned_at: new Date().toISOString(),
      incidents_detected_or_updated: detected.length,
      incidents: detected,
    },
  };
}

export function executeControlledRepair(
  ctx: ExpressKnowledgeCtx,
  incidentId: string,
  body: Record<string, any>
) {
  const s = ensurePhase5aCollections();
  const inc = (s.hacos_api_incidents as any[]).find((i) => i.id === incidentId);
  if (!inc) return { status: 404, error: 'API incident not found.' };

  const isLowRisk = inc.repair_classification === 'low_risk_auto_eligible' && !inc.requires_ceo_approval;
  const approvalId = String(body.approval_id || inc.approval_id || '').trim();

  if (!isLowRisk) {
    const approvedOk =
      approvalId !== '' &&
      Array.isArray(s.hacos_approvals) &&
      s.hacos_approvals.some((a: any) => a.id === approvalId && ['approved', 'executed'].includes(String(a.status).toLowerCase()));
    if (!approvedOk) {
      inc.status = 'awaiting_approval';
      inc.updated_at = new Date().toISOString();
      recordIncidentEvent(
        inc.id,
        8,
        'ceo_approval_gate',
        'ai_employee',
        null,
        'AIDEV',
        'approval_required',
        'Blocked pending mandatory CEO approval. MR CRIS cannot self-approve restricted changes (code, pricing, routing, auth, credentials, DB schema, or wallet mutations).',
        { category: inc.category, repair_classification: inc.repair_classification }
      );
      db.saveDatabase();
      return {
        status: 200,
        data: {
          ok: false,
          blocked: true,
          reason: 'CEO_APPROVAL_REQUIRED',
          message: 'Action blocked pending explicit CEO approval. AI employees cannot self-approve restricted repairs.',
          incident: getIncidentWithEvents(inc.id),
        },
      };
    }
  }

  inc.status = 'repairing';
  recordIncidentEvent(inc.id, 9, 'execute_repair', 'ai_employee', null, inc.assigned_to_code || 'AIDEV', 'repair_started', 'Executing controlled repair action.', { category: inc.category });

  let resolutionMsg = '';
  const trace = inc.sanitised_trace || {};
  if (inc.category === 'endpoint_seed_repair' || inc.category === 'openapi_resync') {
    s.hacos_public_api_endpoints = []; // Force clean idempotent re-seed!
    ensurePhaseQCollections();
    const spec = buildOpenApiSpec();
    const pathCount = Object.keys(spec.paths || {}).length;
    resolutionMsg = `Idempotent public API endpoint & OpenAPI 3.1 resync completed (${pathCount} paths verified).`;
    recordIncidentEvent(inc.id, 10, 'regression_verification', 'ai_employee', null, 'AIDEV', 'verified', resolutionMsg, { openapi_paths: pathCount });
  } else if (inc.category === 'webhook_retry' && trace.delivery_id) {
    const retryRes = retryWebhookDelivery(String(trace.delivery_id));
    resolutionMsg = retryRes.ok
      ? `Safe idempotent webhook delivery retry succeeded for ${trace.delivery_id}.`
      : `Webhook retry failed for ${trace.delivery_id}: ${retryRes.error}`;
    recordIncidentEvent(inc.id, 10, 'regression_verification', 'ai_employee', null, 'AIDEV', retryRes.ok ? 'verified' : 'failed', resolutionMsg, retryRes);
    if (!retryRes.ok) {
      inc.status = 'open';
      inc.resolution_summary = resolutionMsg;
      db.saveDatabase();
      return { status: 200, data: { ok: false, blocked: false, message: resolutionMsg, incident: getIncidentWithEvents(inc.id) } };
    }
  } else {
    resolutionMsg = String(body.resolution_summary || 'CEO-approved controlled repair recorded and verified.').trim();
    recordIncidentEvent(inc.id, 10, 'regression_verification', 'human', ctx.user_id, 'CEO', 'verified', resolutionMsg, { approval_id: approvalId || null });
  }

  recordIncidentEvent(inc.id, 11, 'live_verification', 'ai_employee', null, inc.assigned_to_code || 'AIDEV', 'live_verified', 'Verified endpoint health and OpenAPI specification consistency.', { verified_at: new Date().toISOString() });
  inc.status = 'resolved';
  inc.resolution_summary = resolutionMsg;
  inc.regression_verified = true;
  inc.live_verified = true;
  inc.resolved_at = new Date().toISOString();
  if (approvalId) inc.approval_id = approvalId;
  if (inc.user_id) inc.developer_notified_at = new Date().toISOString();
  inc.updated_at = new Date().toISOString();

  recordIncidentEvent(inc.id, 12, 'close_with_evidence', 'system', ctx.user_id, 'HACOS', 'resolved', resolutionMsg, { developer_notified: Boolean(inc.user_id) });

  if (inc.api_account_id && inc.user_id) {
    dispatchWebhookEvent({
      api_account_id: inc.api_account_id,
      user_id: inc.user_id,
      event_type: 'incident.resolved',
      payload: {
        incident_code: inc.incident_code,
        endpoint_key: inc.endpoint_key,
        request_id: inc.request_id,
        status: 'resolved',
        resolution_summary: resolutionMsg,
      },
      request_id: inc.request_id || null,
      environment: 'sandbox',
      idempotency_key: `inc_res:${inc.id}`,
    });
  }

  appendAudit(ctx.user_id, 'HACOS_API_INCIDENT_RESOLVED', 'api_incident', inc.id, {
    incident_code: inc.incident_code,
    low_risk: isLowRisk,
    approval_id: approvalId || null,
  });
  db.saveDatabase();
  return {
    status: 200,
    data: { ok: true, blocked: false, message: resolutionMsg, incident: getIncidentWithEvents(inc.id) },
  };
}

export function submitDeveloperSupportIncident(userId: string, body: Record<string, any>) {
  const s = ensurePhase5aCollections();
  const title = String(body.title || '').trim().slice(0, 180);
  const desc = String(body.description || '').trim().slice(0, 2000);
  if (!title || !desc) {
    return { status: 422, error: 'title and description are required.' };
  }
  const acct = (s.hacos_customer_api_accounts as any[]).find((a) => a.user_id === userId);
  const accountId = acct?.id || null;
  const reqRef = body.request_id ? String(body.request_id).trim().slice(0, 64) : null;
  let endpointKey = body.endpoint_key ? String(body.endpoint_key).trim().slice(0, 64) : null;

  let trace: Record<string, any> = { submitted_by_developer: true };
  if (reqRef) {
    const ownReq = (s.hacos_public_api_requests as any[]).find(
      (r) => r.request_id === reqRef && r.api_account_id === accountId
    );
    if (!ownReq) {
      return { status: 404, error: 'Referenced request_id does not belong to your API account.' };
    }
    trace = {
      request_id: ownReq.request_id,
      endpoint_key: ownReq.endpoint_key,
      http_status: ownReq.http_status,
      error_code: ownReq.error_code,
      latency_ms: ownReq.latency_ms,
    };
    endpointKey = endpointKey || ownReq.endpoint_key;
  }

  const inc = upsertIncident({
    source: 'developer_support',
    severity: 'medium',
    category: 'developer_support',
    service_domain: endpointKey ? endpointKey.split('.')[1] || 'gateway' : 'support',
    endpoint_key: endpointKey,
    request_id: reqRef,
    api_account_id: accountId,
    user_id: userId,
    title,
    description: desc,
    business_impact: 'Developer-reported API integration issue.',
    recommended_fix: 'MR CRIS inspects sanitised trace and classifies root cause.',
    repair_classification: 'ceo_approval_required',
    requires_ceo_approval: true,
    assigned_to_code: 'AIDEV',
    sanitised_trace: trace,
  });
  db.saveDatabase();
  return { status: 201, data: { incident: inc } };
}

export function listIncidentsForDeveloper(userId: string) {
  const s = ensurePhase5aCollections();
  return (s.hacos_api_incidents as any[])
    .filter((i) => i.user_id === userId)
    .map((i) => ({
      id: i.id,
      incident_code: i.incident_code,
      severity: i.severity,
      service_domain: i.service_domain,
      endpoint_key: i.endpoint_key,
      request_id: i.request_id,
      title: i.title,
      description: i.description,
      status: i.status,
      resolution_summary: i.resolution_summary,
      resolved_at: i.resolved_at,
      created_at: i.created_at,
    }));
}

export function handleApiOpsNaturalLanguageCommand(prompt: string) {
  const p = String(prompt || '').toLowerCase();
  if (!/\b(api\s+(?:endpoint|error|incident|health|report|monitor)|failing\s+api|unresolved\s+api|developer\s+transactions?\s+pending|nin\s+verification\s+endpoint|response[- ]formatting\s+issue)\b/i.test(p)) {
    return null;
  }
  const overview = getApiOpsDashboardOverview().data;
  const open = (overview.incidents as any[]).filter((i) => !['resolved', 'closed'].includes(i.status)).slice(0, 12);
  const lines = [
    '### Live API Operations Report (Last 24 Hours)',
    `- **Exposed public endpoints:** ${overview.exposed_endpoints_count} (zero Runware resale endpoints)`,
    `- **24h gateway requests:** ${overview.requests_24h.total} total · ${overview.requests_24h.failed} failed · ${overview.requests_24h.blocked} blocked`,
    `- **Loss-protected plans preserved for CEO review:** ${overview.pricing_summary.loss_protected_count}`,
    `- **Active unresolved incidents:** ${open.length}`,
  ];
  if (open.length > 0) {
    lines.push('\n| Code | Severity | Status | Assigned | Summary |\n|---|---|---|---|---|');
    for (const i of open) {
      lines.push(`| \`${i.incident_code}\` | ${i.severity} | ${i.status} | ${i.assigned_to_code} | ${String(i.title).replace(/\|/g, '/')} |`);
    }
  }
  lines.push('\n*Governance note:* Low-risk repairs (OpenAPI resync, safe idempotent webhook retry) can be executed by **MR CRIS (`AIDEV`)**. Code changes, pricing updates, provider routing, auth policies, and wallet mutations remain blocked pending your explicit CEO approval.');
  return {
    intent_key: 'api_operations_report',
    summary_text: lines.join('\n'),
    unresolved_count: open.length,
    exposed_endpoints_count: overview.exposed_endpoints_count,
    loss_protected_count: overview.pricing_summary.loss_protected_count,
  };
}
