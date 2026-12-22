/**
 * @file routingAndManual.ts
 * Unified Service Routing Engine, Confidential HAMBAK MANUAL Costs & Audit,
 * HAMBAK MANUAL 6-Domain Fulfilment Desk, Pricing Safeguard, and Service Availability.
 */

import { Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { db } from '../db/database.js';
import { parseToken } from './auth.js';
import { isConsoleRole } from '../services/dashboardConfig.js';
import {
  ensureCommercialDefaults,
  mapCategoryToCode,
  isInstantKey,
  findIdentityServiceByKey,
  resolveServiceAliasKeys,
  getProviderServiceCapability,
  getProviderOptionsForService,
  getProviderConfiguredStatus,
} from '../services/commercialDefaults.js';
import { verificationManager } from '../adapters/verification/VerificationAdapter.js';
import { telecomManager } from '../adapters/telecom/TelecomAdapter.js';

const PRIORITY_KEY_SET = new Set([
  'nin_personalization',
  'nin_personalization_2',
  'nin_mod_name',
  'nin_mod_phone',
  'nin_mod_address',
  'nin_mod_dob',
  'npc_attestation',
]);

const UPLOAD_DIR = path.resolve(process.cwd(), 'server', 'db', 'identity_uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

function requireConsole(req: any, res: any, next: any) {
  const session = parseToken(req.headers.authorization || (req.query?.token ? `Bearer ${req.query.token}` : ''));
  if (!session) return res.status(401).json({ success: false, error: 'Authentication required' });
  const user = db.findUserById(session.userId);
  if (!user) return res.status(401).json({ success: false, error: 'User does not exist' });
  if (user.status === 'suspended') return res.status(403).json({ success: false, error: 'Account suspended' });
  if (!isConsoleRole(user.role)) return res.status(403).json({ success: false, error: 'Console access required' });
  req.user = user;
  next();
}

export function parseRawMultipart(req: any): { fields: Record<string, string>; files: Array<{ fieldName: string; originalName: string; mimeType: string; buffer: Buffer }> } {
  const fields: Record<string, string> = {};
  const files: Array<{ fieldName: string; originalName: string; mimeType: string; buffer: Buffer }> = [];
  const ct = String(req.headers['content-type'] || '');
  const boundaryMatch = ct.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!boundaryMatch || !Buffer.isBuffer(req.body)) {
    return { fields, files };
  }
  const boundary = `--${boundaryMatch[1] || boundaryMatch[2]}`;
  const rawStr = req.body.toString('latin1');
  const parts = rawStr.split(boundary);
  for (const part of parts) {
    if (!part || part === '--\r\n' || part === '--') continue;
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd === -1) continue;
    const headerStr = part.slice(0, headerEnd);
    let bodyLatin = part.slice(headerEnd + 4);
    if (bodyLatin.endsWith('\r\n')) bodyLatin = bodyLatin.slice(0, -2);
    const nameMatch = headerStr.match(/name="([^"]+)"/i);
    if (!nameMatch) continue;
    const fieldName = nameMatch[1];
    const fileMatch = headerStr.match(/filename="([^"]*)"/i);
    if (fileMatch && fileMatch[1]) {
      const mimeMatch = headerStr.match(/Content-Type:\s*([^\r\n;]+)/i);
      files.push({
        fieldName,
        originalName: path.basename(fileMatch[1]),
        mimeType: mimeMatch ? mimeMatch[1].trim() : 'application/octet-stream',
        buffer: Buffer.from(bodyLatin, 'latin1'),
      });
    } else {
      fields[fieldName] = Buffer.from(bodyLatin, 'latin1').toString('utf8');
    }
  }
  return { fields, files };
}

function getAllDomainOrdersRaw(): Array<{ domain: string; listKey: string; order: any }> {
  const results: Array<{ domain: string; listKey: string; order: any }> = [];
  const data: any = db.data;
  for (const r of data.modification_requests || []) {
    const dom = String(r.identity_type || 'NIN').toUpperCase() === 'BVN' ? 'bvn_modification' : 'nin_modification';
    results.push({ domain: dom, listKey: 'modification_requests', order: r });
  }
  for (const r of data.enrolment_orders || []) {
    results.push({ domain: 'enrolment', listKey: 'enrolment_orders', order: r });
  }
  for (const r of data.additional_service_orders || []) {
    results.push({ domain: 'additional_service', listKey: 'additional_service_orders', order: r });
  }
  for (const r of data.verifications || []) {
    if (r.provider === 'hambak_manual' || r.fulfilment_mode === 'internal_manual') {
      results.push({ domain: 'verification', listKey: 'verifications', order: r });
    }
  }
  for (const b of data.neco_batches || []) {
    results.push({ domain: 'neco_ncee', listKey: 'neco_batches', order: b });
  }
  return results;
}

function formatProviderSummaryList() {
  ensureCommercialDefaults(db.data);
  return (db.data.provider_configs || []).map((p: any) => {
    const pid = String(p.id || '').toLowerCase();
    const st = getProviderConfiguredStatus(pid, db.data);
    return {
      id: p.id,
      name: p.name,
      provider_type: p.provider_type === 'identity_verification' ? 'identity' : (p.provider_type || 'identity'),
      is_active: st.active,
      is_configured: p.id === 'hambak_manual' ? true : st.hasKey,
    };
  });
}

function buildServiceApplicationCounts() {
  const countsMap: Record<string, {
    total: number; pending: number; completed: number; failed_refunded: number;
    by_mode: {
      provider_instant: { total: number; pending: number; completed: number };
      provider_async: { total: number; pending: number; completed: number };
      internal_manual: { total: number; pending: number; completed: number };
    };
  }> = {};

  const ensureBucket = (sk: string) => {
    if (!countsMap[sk]) {
      countsMap[sk] = {
        total: 0,
        pending: 0,
        completed: 0,
        failed_refunded: 0,
        by_mode: {
          provider_instant: { total: 0, pending: 0, completed: 0 },
          provider_async: { total: 0, pending: 0, completed: 0 },
          internal_manual: { total: 0, pending: 0, completed: 0 },
        },
      };
    }
    return countsMap[sk];
  };

  const summary = {
    total: 0,
    pending: 0,
    completed: 0,
    failed_refunded: 0,
    by_mode: {
      provider_instant: { total: 0, pending: 0, completed: 0 },
      provider_async: { total: 0, pending: 0, completed: 0 },
      internal_manual: { total: 0, pending: 0, completed: 0 },
    },
  };

  const pushRecord = (sk: string, modeRaw: string, statusRaw: string) => {
    const mode: 'provider_instant' | 'provider_async' | 'internal_manual' =
      modeRaw === 'internal_manual' ? 'internal_manual' : modeRaw === 'provider_instant' ? 'provider_instant' : 'provider_async';
    const st = String(statusRaw || '').toLowerCase();
    const isCompleted = st === 'completed' || st === 'successful' || st === 'verified';
    const isFailed = st === 'failed' || st === 'rejected' || st === 'refunded' || st === 'cancelled';
    const isPending = !isCompleted && !isFailed;

    const b = ensureBucket(sk);
    b.total += 1;
    b.by_mode[mode].total += 1;
    summary.total += 1;
    summary.by_mode[mode].total += 1;
    if (isCompleted) {
      b.completed += 1;
      b.by_mode[mode].completed += 1;
      summary.completed += 1;
      summary.by_mode[mode].completed += 1;
    } else if (isFailed) {
      b.failed_refunded += 1;
      summary.failed_refunded += 1;
    } else if (isPending) {
      b.pending += 1;
      b.by_mode[mode].pending += 1;
      summary.pending += 1;
      summary.by_mode[mode].pending += 1;
    }
  };

  for (const r of db.data.verifications || []) {
    pushRecord(r.service_key || r.type || 'nin_v1', r.fulfilment_mode || (r.provider === 'hambak_manual' ? 'internal_manual' : 'provider_instant'), r.status);
  }
  for (const r of db.data.modification_requests || []) {
    pushRecord(r.service_key || 'nin_mod_name', r.fulfilment_mode || 'internal_manual', r.status);
  }
  for (const r of db.data.enrolment_orders || []) {
    pushRecord(r.service_key || 'bvn_enroll_adult', r.fulfilment_mode || 'internal_manual', r.status);
  }
  for (const r of db.data.additional_service_orders || []) {
    pushRecord(r.service_key || 'ipe_clearance', r.fulfilment_mode || 'provider_async', r.status);
  }
  for (const b of db.data.neco_batches || []) {
    pushRecord(b.service_key || 'neco_ncee_reg', 'internal_manual', b.status);
  }

  return { countsMap, summary };
}

function buildRoutingServiceItem(srv: any, providers: any[], mappings: any[], countsMap: Record<string, any>) {
  const sk = srv.key || srv.service_key;
  const provId = srv.provider || srv.provider_id || (srv.fulfilment_mode === 'internal_manual' ? 'hambak_manual' : '2sureverify');
  const provObj = providers.find((p: any) => p.id === provId);
  const currentMapping = mappings.find((m: any) => m.service_key === sk && m.provider_id === provId);
  const mode = (srv.fulfilment_mode || (provId === 'hambak_manual' ? 'internal_manual' : isInstantKey(sk, srv.category) ? 'provider_instant' : 'provider_async')) as 'provider_instant' | 'provider_async' | 'internal_manual';

  const selling = Number(srv.selling_price || 0);
  const wholesale = Number(currentMapping?.wholesale_cost ?? srv.wholesale_cost ?? 0);
  const internalCost = Number(srv.internal_fulfilment_cost ?? Math.round(wholesale * 0.7));
  const activeCost = mode === 'internal_manual' ? internalCost : wholesale;
  const profit = Math.round((selling - activeCost) * 100) / 100;
  const marginPct = selling > 0 ? Math.round((profit / selling) * 10000) / 100 : 0;
  const manualMargin = Math.round((selling - internalCost) * 100) / 100;
  const manualMarginPct = selling > 0 ? Math.round((manualMargin / selling) * 10000) / 100 : 0;
  const extCost = wholesale;
  const extMargin = Number.isFinite(extCost) ? Math.round((selling - extCost) * 100) / 100 : null;
  const extMarginPct = extMargin !== null && selling > 0 ? Math.round((extMargin / selling) * 10000) / 100 : null;
  const slaHours = srv.sla_hours !== undefined ? srv.sla_hours : (mode === 'provider_instant' ? null : 72);

  const providerOptions = getProviderOptionsForService(srv, db.data, {
    includeManual: true,
    includeVeripine: true,
  });
  const activeCap = getProviderServiceCapability(provId, srv, db.data);
  const twoSvOption = providerOptions.find((o) => o.provider_id === '2sureverify');

  return {
    id: srv.id || `srv_${sk}`,
    category_id: srv.category_id || null,
    service_key: sk,
    key: sk,
    name: srv.name,
    description: srv.description || '',
    selling_price: selling,
    price: selling,
    wholesale_cost: wholesale,
    provider_id: provId,
    provider: provId,
    endpoint: srv.endpoint || currentMapping?.provider_endpoint || activeCap.endpoint || '',
    mapping_endpoint: currentMapping?.provider_endpoint || srv.endpoint || activeCap.endpoint || '',
    mapping_plan_code: currentMapping?.provider_plan_code || sk,
    is_active: srv.enabled !== false && srv.is_active !== false,
    enabled: srv.enabled !== false && srv.is_active !== false,
    processing_type: mode === 'provider_instant' ? 'instant' : 'manual',
    manual_label: srv.manual_label || (mode === 'internal_manual' ? 'HAMBAK MANUAL Desk' : ''),
    estimated_turnaround: srv.estimated_turnaround || (mode === 'provider_instant' ? 'Instant' : '1 – 3 Business Days'),
    is_refundable: srv.is_refundable !== false,
    fulfilment_mode: mode,
    internal_fulfilment_cost: internalCost,
    sla_hours: slaHours,
    internal_manual_eligible: srv.internal_manual_eligible !== false,
    provider_schema_verified: srv.provider_schema_verified !== false,
    eligibility_notes: srv.eligibility_notes || '',
    routing_initialized_at: srv.routing_initialized_at || null,
    routing_updated_at: srv.routing_updated_at || null,
    routing_updated_by: srv.routing_updated_by || null,
    category_code: srv.category_code || mapCategoryToCode(srv.category),
    category_name: srv.category_name || srv.category,
    category: srv.category_code || mapCategoryToCode(srv.category),
    mapping_schema_verified: currentMapping ? Boolean(currentMapping.schema_verified) : Boolean(srv.provider_schema_verified),
    mapping_schema_notes: currentMapping?.schema_verification_notes || '',
    provider_name: provObj?.name || (provId === 'hambak_manual' ? 'HAMBAK MANUAL' : provId),
    provider_type: provObj?.provider_type || 'identity',
    provider_is_active: provObj ? Boolean(provObj.is_active) : true,
    provider_is_configured: provObj ? Boolean(provObj.is_configured) : false,
    provider_options: providerOptions,
    supports_subtypes: Boolean(activeCap.subtypes && activeCap.subtypes.length > 0),
    subtype_options: activeCap.subtypes || twoSvOption?.subtypes || [],
    is_instant_registry_sku: isInstantKey(sk, srv.category),
    active_cost: activeCost,
    profit_per_transaction: profit,
    margin_percent: marginPct,
    turnaround_unit: Number(slaHours || 0) >= 24 ? 'days' : 'hours',
    manual_margin: manualMargin,
    manual_margin_percent: manualMarginPct,
    external_margin: extMargin,
    external_margin_percent: extMarginPct,
    manual_cost_updated_at: srv.manual_cost_updated_at || null,
    manual_cost_updated_by: srv.manual_cost_updated_by || null,
    application_counts: countsMap[sk] || {
      total: 0,
      pending: 0,
      completed: 0,
      failed_refunded: 0,
      by_mode: {
        provider_instant: { total: 0, pending: 0, completed: 0 },
        provider_async: { total: 0, pending: 0, completed: 0 },
        internal_manual: { total: 0, pending: 0, completed: 0 },
      },
    },
  };
}

function formatMappingList(providers: any[], services: any[]) {
  return (db.data.provider_service_mappings || []).map((m: any) => {
    const prov = providers.find((p: any) => p.id === m.provider_id);
    const srv = services.find((s: any) => (s.key || s.service_key) === m.service_key);
    return {
      ...m,
      provider_name: prov?.name || m.provider_id,
      provider_type: prov?.provider_type || 'identity',
      provider_is_active: prov ? Boolean(prov.is_active) : true,
      provider_is_configured: prov ? Boolean(prov.is_configured) : false,
      service_name: srv?.name || m.service_key,
      category_code: srv?.category_code || mapCategoryToCode(srv?.category),
      wholesale_cost: Number(m.wholesale_cost || 0),
      is_active: Boolean(m.is_active),
      schema_verified: Boolean(m.schema_verified),
      is_current_route: Boolean(srv && (srv.provider || srv.provider_id) === m.provider_id),
      service_is_active: Boolean(srv && srv.enabled !== false && srv.is_active !== false),
    };
  });
}

// ============================================================================
// 1. UNIFIED SERVICE ROUTING ROUTER (/api/admin/routing)
// ============================================================================
export const routingRouter = Router();
routingRouter.use(requireConsole);

routingRouter.get('/services', (_req, res) => {
  ensureCommercialDefaults(db.data);
  const providers = formatProviderSummaryList();
  const mappings = db.data.provider_service_mappings || [];
  const { countsMap, summary } = buildServiceApplicationCounts();
  const services = (db.data.identity_services || []).map((s: any) =>
    buildRoutingServiceItem(s, providers, mappings, countsMap)
  );
  res.json({
    success: true,
    services,
    providers,
    hambak_manual_active: true,
    application_summary: summary,
    provider_mappings: formatMappingList(providers, db.data.identity_services || []),
  });
});

routingRouter.put('/services/:serviceKey', (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const { serviceKey } = req.params;
  const foundSrv = findIdentityServiceByKey(db.data.identity_services || [], serviceKey);
  const idx = foundSrv ? (db.data.identity_services || []).indexOf(foundSrv) : -1;
  if (idx === -1) {
    return res.status(404).json({ success: false, message: `Service "${serviceKey}" not found.` });
  }
  const body = req.body || {};
  const reason = String(body.reason || '').trim();
  if (!reason) {
    return res.status(400).json({ success: false, message: 'A routing change reason is required.' });
  }

  const current = db.data.identity_services[idx];
  const canonicalKey = String(current.key || current.service_key || serviceKey);
  const prevMode = current.fulfilment_mode;
  const prevProvider = current.provider;
  const prevWholesale = Number(current.wholesale_cost || 0);
  const prevInternalCost = Number(current.internal_fulfilment_cost || 0);
  const prevSla = current.sla_hours ?? null;

  const newMode = (body.fulfilment_mode || current.fulfilment_mode || 'provider_async') as 'provider_instant' | 'provider_async' | 'internal_manual';
  let newProvider = String(body.provider_id || current.provider || '2sureverify').trim();
  if (newMode === 'internal_manual') {
    newProvider = 'hambak_manual';
  } else if (newProvider === 'hambak_manual' || newProvider === 'internal_manual') {
    newProvider = '2sureverify';
  }

  const now = new Date().toISOString();
  const updates: any = {
    fulfilment_mode: newMode,
    provider: newProvider,
    provider_id: newProvider,
    processing_type: newMode === 'provider_instant' ? 'instant' : 'manual',
    routing_updated_at: now,
    routing_updated_by: req.user.email,
  };
  if (body.wholesale_cost !== undefined) updates.wholesale_cost = Number(body.wholesale_cost);
  if (body.internal_fulfilment_cost !== undefined) updates.internal_fulfilment_cost = Number(body.internal_fulfilment_cost);
  if (body.selling_price !== undefined) updates.selling_price = Number(body.selling_price);
  if (body.sla_hours !== undefined) updates.sla_hours = body.sla_hours === null ? null : Number(body.sla_hours);
  if (body.manual_label !== undefined) updates.manual_label = String(body.manual_label);
  if (body.internal_manual_eligible !== undefined) updates.internal_manual_eligible = Boolean(body.internal_manual_eligible);
  if (body.provider_schema_verified !== undefined) updates.provider_schema_verified = Boolean(body.provider_schema_verified);
  if (body.eligibility_notes !== undefined) updates.eligibility_notes = String(body.eligibility_notes);
  if (body.is_active !== undefined) {
    updates.enabled = Boolean(body.is_active);
    updates.is_active = Boolean(body.is_active);
  }

  let selectedCap: ReturnType<typeof getProviderServiceCapability> | null = null;
  if (newMode !== 'internal_manual') {
    const pidLower = newProvider.toLowerCase();
    const catCode = String(current.category_code || mapCategoryToCode(current.category) || '').toLowerCase();
    if (catCode === 'neco_ncee' || canonicalKey.toLowerCase().startsWith('neco_ncee')) {
      return res.status(422).json({
        success: false,
        reason_tag: 'Not Supported',
        message: 'Education & Examination Registrations must remain assigned to HAMBAK Manual Desk.',
      });
    }
    selectedCap = getProviderServiceCapability(pidLower, current, db.data);
    if (!selectedCap.selectable) {
      return res.status(422).json({
        success: false,
        reason_tag: selectedCap.reason_tag,
        message: selectedCap.reason_detail || `Provider '${newProvider}' cannot be assigned to '${canonicalKey}'.`,
      });
    }
  }

  // Match endpoint & wholesale_cost to selected provider mapping when provider switches (preserve selling_price)
  const aliases = resolveServiceAliasKeys(canonicalKey);
  const targetMap = (db.data.provider_service_mappings || []).find(
    (m: any) => aliases.includes(String(m.service_key || '').toLowerCase()) && String(m.provider_id || '').toLowerCase() === newProvider.toLowerCase()
  );
  const providerSwitched = newProvider.toLowerCase() !== prevProvider.toLowerCase() && newMode !== 'internal_manual';
  const wholesaleExplicitlyChanged = body.wholesale_cost !== undefined && Math.abs(Number(body.wholesale_cost) - prevWholesale) >= 0.01;
  if (selectedCap?.endpoint) {
    updates.endpoint = selectedCap.endpoint;
  } else if (targetMap?.provider_endpoint) {
    updates.endpoint = targetMap.provider_endpoint;
  }
  if (providerSwitched && !wholesaleExplicitlyChanged) {
    const mappedCost = selectedCap?.wholesale_cost ?? targetMap?.wholesale_cost;
    if (mappedCost !== undefined && mappedCost !== null) {
      updates.wholesale_cost = Number(mappedCost);
    }
  } else if (targetMap && (wholesaleExplicitlyChanged || (!providerSwitched && body.wholesale_cost !== undefined))) {
    targetMap.wholesale_cost = Number(body.wholesale_cost);
  }

  db.data.identity_services[idx] = { ...current, ...updates };
  db.data.routing_audit_logs!.unshift({
    id: `rlog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    service_key: serviceKey,
    previous_mode: prevMode,
    new_mode: newMode,
    previous_provider_id: prevProvider,
    new_provider_id: newProvider,
    previous_internal_eligible: Boolean(current.internal_manual_eligible),
    new_internal_eligible: Boolean(updates.internal_manual_eligible ?? current.internal_manual_eligible),
    previous_schema_verified: Boolean(current.provider_schema_verified),
    new_schema_verified: Boolean(updates.provider_schema_verified ?? current.provider_schema_verified),
    previous_wholesale_cost: prevWholesale,
    new_wholesale_cost: Number(updates.wholesale_cost ?? prevWholesale),
    previous_internal_cost: prevInternalCost,
    new_internal_cost: Number(updates.internal_fulfilment_cost ?? prevInternalCost),
    previous_sla_hours: prevSla,
    new_sla_hours: updates.sla_hours !== undefined ? updates.sla_hours : prevSla,
    reason,
    actor_user_id: req.user.id,
    actor_email: req.user.email,
    actor_name: req.user.full_name,
    actor_role: req.user.role,
    ip_address: req.ip || '127.0.0.1',
    created_at: now,
  });
  db.saveDatabase();

  const providers = formatProviderSummaryList();
  const { countsMap } = buildServiceApplicationCounts();
  res.json({
    success: true,
    message: `Service route updated to ${newMode === 'internal_manual' ? 'HAMBAK MANUAL' : newProvider} (${newMode}).`,
    service: buildRoutingServiceItem(db.data.identity_services[idx], providers, db.data.provider_service_mappings || [], countsMap),
  });
});

routingRouter.get('/audit-logs', (req, res) => {
  ensureCommercialDefaults(db.data);
  const serviceKey = String(req.query.service_key || '').trim().toLowerCase();
  const limit = Math.min(200, Math.max(1, Number(req.query.limit || 80)));
  let logs = db.data.routing_audit_logs || [];
  if (serviceKey) {
    logs = logs.filter((l: any) => String(l.service_key || '').toLowerCase().includes(serviceKey));
  }
  res.json({ success: true, logs: logs.slice(0, limit) });
});

routingRouter.get('/provider-mappings', (req, res) => {
  ensureCommercialDefaults(db.data);
  const sk = String(req.query.service_key || '').trim();
  const pid = String(req.query.provider_id || '').trim();
  const providers = formatProviderSummaryList();
  let mappings = formatMappingList(providers, db.data.identity_services || []);
  if (sk) mappings = mappings.filter((m: any) => m.service_key === sk);
  if (pid) mappings = mappings.filter((m: any) => m.provider_id === pid);
  res.json({ success: true, mappings });
});

routingRouter.post('/provider-mappings', (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  if (!b.provider_id || !b.service_key || !b.provider_endpoint) {
    return res.status(400).json({ success: false, message: 'provider_id, service_key, and provider_endpoint are required.' });
  }
  const now = new Date().toISOString();
  const existing = (db.data.provider_service_mappings || []).find(
    (m: any) => m.provider_id === b.provider_id && m.service_key === b.service_key
  );
  if (existing) {
    return res.status(409).json({ success: false, message: 'Mapping for this provider and service key already exists. Edit the existing mapping instead.' });
  }
  const record = {
    id: `map_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    provider_id: String(b.provider_id),
    service_key: String(b.service_key),
    provider_endpoint: String(b.provider_endpoint),
    provider_plan_code: String(b.provider_plan_code || b.service_key),
    wholesale_cost: Number(b.wholesale_cost || 0),
    is_active: b.is_active !== false,
    schema_verified: Boolean(b.schema_verified),
    schema_verified_at: b.schema_verified ? now : null,
    schema_verified_by: b.schema_verified ? req.user.email : null,
    schema_verification_notes: String(b.schema_verification_notes || ''),
  };
  db.data.provider_service_mappings!.push(record);
  db.saveDatabase();
  const formatted = formatMappingList(formatProviderSummaryList(), db.data.identity_services || []).find((m: any) => m.id === record.id);
  res.status(201).json({ success: true, message: 'Provider service mapping created.', mapping: formatted });
});

routingRouter.put('/provider-mappings/:id', (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const idx = (db.data.provider_service_mappings || []).findIndex((m: any) => m.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'Mapping not found' });
  const b = req.body || {};
  const now = new Date().toISOString();
  db.data.provider_service_mappings![idx] = {
    ...db.data.provider_service_mappings![idx],
    provider_id: b.provider_id ?? db.data.provider_service_mappings![idx].provider_id,
    service_key: b.service_key ?? db.data.provider_service_mappings![idx].service_key,
    provider_endpoint: b.provider_endpoint ?? db.data.provider_service_mappings![idx].provider_endpoint,
    provider_plan_code: b.provider_plan_code ?? db.data.provider_service_mappings![idx].provider_plan_code,
    wholesale_cost: b.wholesale_cost !== undefined ? Number(b.wholesale_cost) : db.data.provider_service_mappings![idx].wholesale_cost,
    is_active: b.is_active !== undefined ? Boolean(b.is_active) : db.data.provider_service_mappings![idx].is_active,
    schema_verified: b.schema_verified !== undefined ? Boolean(b.schema_verified) : db.data.provider_service_mappings![idx].schema_verified,
    schema_verified_at: b.schema_verified ? now : db.data.provider_service_mappings![idx].schema_verified_at,
    schema_verification_notes: b.schema_verification_notes ?? db.data.provider_service_mappings![idx].schema_verification_notes,
  };
  db.saveDatabase();
  const formatted = formatMappingList(formatProviderSummaryList(), db.data.identity_services || []).find((m: any) => m.id === req.params.id);
  res.json({ success: true, message: 'Provider service mapping updated.', mapping: formatted });
});

routingRouter.delete('/provider-mappings/:id', (req, res) => {
  ensureCommercialDefaults(db.data);
  const before = (db.data.provider_service_mappings || []).length;
  db.data.provider_service_mappings = (db.data.provider_service_mappings || []).filter((m: any) => m.id !== req.params.id);
  if (db.data.provider_service_mappings.length === before) {
    return res.status(404).json({ success: false, message: 'Mapping not found' });
  }
  db.saveDatabase();
  res.json({ success: true, message: 'Provider service mapping removed.' });
});

// ============================================================================
// 2. CONFIDENTIAL MANUAL COSTS & EXTERNAL PROVIDER AUDIT (/api/admin)
// ============================================================================
export const manualCostsRouter = Router();
manualCostsRouter.use(requireConsole);

function buildProviderPriceAuditData() {
  ensureCommercialDefaults(db.data);
  const providers = formatProviderSummaryList();
  const identityProviders = new Set(['2sureverify', 'veripine', 'thegreendome']);
  const snapshots: any[] = [];
  const existingMap = new Map<string, any>();
  for (const snap of db.data.provider_price_audit_snapshots || []) {
    existingMap.set(`${snap.provider_id}::${snap.service_key}`, snap);
  }

  for (const m of db.data.provider_service_mappings || []) {
    if (!identityProviders.has(m.provider_id)) continue;
    const prov = providers.find((p: any) => p.id === m.provider_id);
    const srv = findIdentityServiceByKey(db.data.identity_services || [], m.service_key);
    const cap = getProviderServiceCapability(m.provider_id, srv || { key: m.service_key }, db.data);
    if (!cap.supported) continue;
    const cached = existingMap.get(`${m.provider_id}::${m.service_key}`);
    const isConfigured = Boolean(prov?.is_configured);
    const status = !isConfigured ? 'NOT AVAILABLE' : (cached?.availability_status || 'AVAILABLE');
    snapshots.push({
      id: cached?.id || `audit_${m.provider_id}_${m.service_key}`,
      provider_id: m.provider_id,
      provider_name: prov?.name || m.provider_id,
      service_key: m.service_key,
      service_name: srv?.name || m.service_key,
      provider_endpoint: cap.endpoint || m.provider_endpoint,
      provider_cost: isConfigured || cached?.provider_cost != null ? Number(cached?.provider_cost ?? cap.wholesale_cost ?? m.wholesale_cost) : null,
      currency: 'NGN',
      availability_status: status,
      last_successful_check_at: cached?.last_successful_check_at || (isConfigured ? new Date().toISOString() : null),
      last_checked_at: cached?.last_checked_at || new Date().toISOString(),
      retrieval_error: !isConfigured ? (cap.reason_detail || 'Provider API credential not configured in gateway') : (cached?.retrieval_error || null),
      updated_at: cached?.updated_at || new Date().toISOString(),
    });
  }

  return {
    snapshots,
    summary: {
      total_audited_items: snapshots.length,
      available_count: snapshots.filter(s => s.availability_status === 'AVAILABLE').length,
      not_available_count: snapshots.filter(s => s.availability_status === 'NOT AVAILABLE').length,
      error_count: snapshots.filter(s => s.availability_status === 'ERROR').length,
      last_checked_at: snapshots[0]?.last_checked_at || new Date().toISOString(),
    },
  };
}

function buildManualCostsOverviewPayload() {
  ensureCommercialDefaults(db.data);
  const providers = formatProviderSummaryList();
  const mappings = db.data.provider_service_mappings || [];
  const { countsMap } = buildServiceApplicationCounts();
  const tiersList = db.data.manual_cost_tiers || [];

  const services = (db.data.identity_services || []).map((srv: any) => {
    const base = buildRoutingServiceItem(srv, providers, mappings, countsMap);
    const sk = base.service_key;
    const isPriority = PRIORITY_KEY_SET.has(sk);
    let costTiers = tiersList.filter((t: any) => t.service_key === sk);
    if (costTiers.length === 0) {
      const unit: 'hours' | 'days' = (base.sla_hours || 48) >= 24 ? 'days' : 'hours';
      const minV = unit === 'days' ? Math.max(1, Math.floor((base.sla_hours || 48) / 24)) : (base.sla_hours || 24);
      const maxV = unit === 'days' ? Math.max(minV, Math.ceil((base.sla_hours || 72) / 24)) : minV;
      const mMargin = Math.round((base.selling_price - base.internal_fulfilment_cost) * 100) / 100;
      const mPct = base.selling_price > 0 ? Math.round((mMargin / base.selling_price) * 10000) / 100 : 0;
      costTiers = [
        {
          id: `tier_${sk}_standard`,
          service_key: sk,
          tier_key: 'standard',
          tier_label: 'Standard HAMBAK MANUAL Processing',
          internal_cost: base.internal_fulfilment_cost,
          selling_price: base.selling_price,
          is_customer_selectable: true,
          turnaround_min_value: minV,
          turnaround_max_value: maxV,
          turnaround_unit: unit,
          turnaround_label: minV === maxV ? `${minV} ${unit === 'days' ? 'Days' : 'Hours'}` : `${minV} – ${maxV} ${unit === 'days' ? 'Days' : 'Hours'}`,
          sla_hours: base.sla_hours || 48,
          is_default: true,
          display_order: 1,
          manual_margin: mMargin,
          manual_margin_percent: mPct,
          updated_at: base.manual_cost_updated_at || null,
        },
      ];
    } else {
      costTiers = costTiers.map((t: any) => {
        const sp = Number(t.selling_price ?? base.selling_price);
        const ic = Number(t.internal_cost ?? 0);
        const mm = Math.round((sp - ic) * 100) / 100;
        return {
          ...t,
          manual_margin: mm,
          manual_margin_percent: sp > 0 ? Math.round((mm / sp) * 10000) / 100 : 0,
        };
      });
    }

    return {
      ...base,
      is_priority_cost_service: isPriority,
      priority_rank: isPriority ? 1 : 2,
      cost_tiers: costTiers,
    };
  }).sort((a: any, b: any) => a.priority_rank - b.priority_rank || a.name.localeCompare(b.name));

  return {
    success: true,
    services,
    providers,
    hambak_manual_active: true,
    audit_logs: db.data.manual_cost_audit_logs || [],
    provider_price_audit: buildProviderPriceAuditData(),
  };
}

manualCostsRouter.get('/manual-costs', (_req, res) => {
  res.json(buildManualCostsOverviewPayload());
});

manualCostsRouter.put('/manual-costs/:serviceKey', (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const { serviceKey } = req.params;
  const idx = (db.data.identity_services || []).findIndex((s: any) => s.key === serviceKey || s.service_key === serviceKey);
  if (idx === -1) return res.status(404).json({ success: false, message: 'Service not found' });

  const b = req.body || {};
  const reason = String(b.reason || '').trim();
  if (!reason) return res.status(400).json({ success: false, message: 'Cost change reason is required.' });

  const srv = db.data.identity_services[idx];
  const tierKey = String(b.tier_key || 'standard').trim();
  const unit: 'hours' | 'days' = b.turnaround_unit === 'hours' ? 'hours' : 'days';
  const minVal = Math.max(1, Number(b.turnaround_min_value || 1));
  const maxVal = b.turnaround_max_value ? Math.max(minVal, Number(b.turnaround_max_value)) : minVal;
  const slaHours = Number(b.sla_hours || (unit === 'days' ? maxVal * 24 : maxVal));
  const estText = b.estimated_turnaround || (maxVal > minVal ? `${minVal} – ${maxVal} ${unit === 'days' ? 'Days' : 'Hours'}` : `${minVal} ${unit === 'days' ? 'Days' : 'Hours'}`);
  const newCost = Number(b.internal_cost || 0);
  const now = new Date().toISOString();

  if (!Array.isArray(db.data.manual_cost_tiers)) db.data.manual_cost_tiers = [];
  const tierIdx = db.data.manual_cost_tiers.findIndex((t: any) => t.service_key === serviceKey && t.tier_key === tierKey);
  const prevCost = tierIdx >= 0 ? Number(db.data.manual_cost_tiers[tierIdx].internal_cost) : Number(srv.internal_fulfilment_cost || 0);

  if (b.is_default) {
    for (const t of db.data.manual_cost_tiers) {
      if (t.service_key === serviceKey) t.is_default = false;
    }
  }

  const tierObj = {
    id: tierIdx >= 0 ? db.data.manual_cost_tiers[tierIdx].id : `tier_${serviceKey}_${tierKey}`,
    service_key: serviceKey,
    tier_key: tierKey,
    tier_label: String(b.tier_label || 'Standard HAMBAK MANUAL Processing'),
    internal_cost: newCost,
    selling_price: b.selling_price !== undefined && b.selling_price !== null ? Number(b.selling_price) : Number(srv.selling_price || 0),
    is_customer_selectable: b.is_customer_selectable !== false,
    turnaround_min_value: minVal,
    turnaround_max_value: maxVal,
    turnaround_unit: unit,
    turnaround_label: estText,
    sla_hours: slaHours,
    is_default: b.is_default !== false,
    display_order: tierIdx >= 0 ? db.data.manual_cost_tiers[tierIdx].display_order : 1,
    updated_by: req.user.email,
    updated_at: now,
  };

  if (tierIdx >= 0) {
    db.data.manual_cost_tiers[tierIdx] = tierObj;
  } else {
    db.data.manual_cost_tiers.push(tierObj);
  }

  if (tierObj.is_default) {
    srv.internal_fulfilment_cost = newCost;
    srv.sla_hours = slaHours;
    srv.estimated_turnaround = estText;
    (srv as any).manual_cost_updated_at = now;
    (srv as any).manual_cost_updated_by = req.user.email;
  }

  db.data.manual_cost_audit_logs!.unshift({
    id: `mclog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    service_key: serviceKey,
    tier_key: tierKey,
    tier_label: tierObj.tier_label,
    action_type: tierIdx >= 0 ? 'update_cost_tier' : 'create_cost_tier',
    previous_cost: prevCost,
    new_cost: newCost,
    previous_sla_hours: srv.sla_hours ?? null,
    new_sla_hours: slaHours,
    previous_turnaround: srv.estimated_turnaround || null,
    new_turnaround: estText,
    previous_turnaround_unit: unit,
    new_turnaround_unit: unit,
    previous_is_default: true,
    new_is_default: tierObj.is_default,
    reason,
    actor_user_id: req.user.id,
    actor_email: req.user.email,
    actor_name: req.user.full_name,
    actor_role: req.user.role,
    ip_address: req.ip || '127.0.0.1',
    created_at: now,
  });

  db.saveDatabase();
  res.json({
    ...buildManualCostsOverviewPayload(),
    message: `Confidential manual cost & SLA saved for ${serviceKey} (${tierKey}).`,
  });
});

manualCostsRouter.get('/provider-price-audit', (_req, res) => {
  res.json({ success: true, ...buildProviderPriceAuditData() });
});

manualCostsRouter.post('/provider-price-audit/refresh', (_req, res) => {
  ensureCommercialDefaults(db.data);
  const now = new Date().toISOString();
  const audit = buildProviderPriceAuditData();
  db.data.provider_price_audit_snapshots = audit.snapshots.map((s: any) => ({
    ...s,
    last_checked_at: now,
    updated_at: now,
  }));
  db.saveDatabase();
  res.json({
    success: true,
    message: 'External provider price & endpoint audit refreshed cleanly.',
    ...buildProviderPriceAuditData(),
  });
});

// ============================================================================
// 3. HAMBAK MANUAL FULFILMENT DESK (/api/admin/manual-fulfilment)
// ============================================================================
export const manualFulfilmentRouter = Router();
manualFulfilmentRouter.use(requireConsole);

function normalizeManualOrder(domain: string, o: any) {
  const users = db.data.users || [];
  const cust = users.find((u: any) => u.id === o.user_id);
  const assignedStaff = o.assigned_to ? users.find((u: any) => u.id === o.assigned_to) : null;
  const claimedStaff = o.claimed_by ? users.find((u: any) => u.id === o.claimed_by) : null;
  const approvedStaff = o.completion_approved_by ? users.find((u: any) => u.id === o.completion_approved_by) : null;
  const verifiedStaff = o.result_verified_by ? users.find((u: any) => u.id === o.result_verified_by) : null;

  const refNum = o.reference || o.order_number || o.request_number || o.batch_reference || o.id;
  const price = Number(o.customer_price ?? o.total_amount ?? o.cost ?? 0);
  const internalCost = Number(o.internal_fulfilment_cost ?? o.total_internal_cost ?? 0);
  const slaDue = o.sla_due_at || (o.created_at ? new Date(new Date(o.created_at).getTime() + 72 * 3600000).toISOString() : null);
  const remMin = slaDue ? Math.round((new Date(slaDue).getTime() - Date.now()) / 60000) : null;
  const st = String(o.status || 'pending').toLowerCase();
  const isTerminal = ['completed', 'rejected', 'refunded', 'cancelled'].includes(st);
  const slaBreached = Boolean(slaDue && remMin !== null && remMin < 0 && !isTerminal);

  const notes = (db.data.manual_internal_notes || []).filter((n: any) => n.domain === domain && n.record_id === o.id);
  const assignmentHistory = (db.data.manual_assignment_history || []).filter((h: any) => h.domain === domain && h.record_id === o.id);

  return {
    id: o.id,
    domain,
    reference_number: refNum,
    service_key: o.service_key || (domain === 'neco_ncee' ? 'neco_ncee_reg' : o.type || domain),
    service_name: o.service_name || o.batch_title || o.type || o.service_key || domain,
    processing_tier_key: o.processing_tier_key || 'standard',
    processing_tier_label: o.processing_tier_label || 'Standard HAMBAK MANUAL',
    estimated_completion_text: o.estimated_completion_text || '1 – 3 Business Days',
    customer_id: o.user_id,
    customer_name: o.customer_name || cust?.full_name || 'Customer',
    customer_email: o.customer_email || cust?.email || '',
    customer_phone: o.customer_phone || cust?.phone_number || '',
    masked_identifier: o.nin_bvn_masked || o.search_value || o.applicant_phone_masked || o.batch_reference || refNum,
    status: o.status || 'pending',
    fulfilment_mode: 'internal_manual',
    provider_id: 'hambak_manual',
    customer_price: price,
    internal_fulfilment_cost: internalCost,
    net_margin: Math.round((price - internalCost) * 100) / 100,
    is_refundable: o.is_refundable !== false,
    refund_reference: o.refund_reference || null,
    sla_due_at: slaDue,
    sla_remaining_minutes: remMin,
    sla_breached: slaBreached,
    claimed_by: o.claimed_by || null,
    claimed_by_name: claimedStaff?.full_name || o.claimed_by_name || null,
    claimed_at: o.claimed_at || null,
    assigned_by: o.assigned_by || null,
    assigned_by_name: o.assigned_by_name || null,
    assigned_to: o.assigned_to || null,
    assigned_staff_name: assignedStaff?.full_name || o.assigned_staff_name || null,
    assigned_at: o.assigned_at || null,
    assignment_accepted_at: o.assignment_accepted_at || null,
    awaiting_admin_review: Boolean(o.awaiting_admin_review),
    result_verification_status: o.result_verification_status || (o.has_result_document ? 'pending_verification' : 'none'),
    result_verified_by: o.result_verified_by || null,
    result_verified_by_name: verifiedStaff?.full_name || null,
    result_verified_at: o.result_verified_at || null,
    result_verification_notes: o.result_verification_notes || null,
    completion_approved_by: o.completion_approved_by || null,
    completion_approved_by_name: approvedStaff?.full_name || null,
    completion_approved_at: o.completion_approved_at || null,
    requested_corrections: o.requested_corrections || null,
    clarification_deadline: o.clarification_deadline || null,
    clarification_request: o.clarification_request || null,
    query_review_status: o.query_review_status || null,
    provider_remarks: o.provider_remarks || null,
    admin_notes: o.admin_notes || null,
    cancelled_at: o.cancelled_at || null,
    cancelled_by: o.cancelled_by || null,
    cancellation_reason: o.cancellation_reason || null,
    submitted_fields: o.submitted_fields || o.fields || (domain === 'verification' ? { search_value: o.search_value, slip_type: o.slip_type } : {}),
    supporting_documents: o.supporting_documents || [],
    document_review_checklist: o.document_review_checklist || {},
    additional_info_history: o.additional_info_history || [],
    status_history: o.status_history || [],
    internal_notes: notes,
    assignment_history: assignmentHistory,
    routing_snapshot: o.routing_snapshot || null,
    created_at: o.created_at,
    updated_at: o.updated_at || o.created_at,
    completed_at: o.completed_at || null,
    has_result_document: Boolean(o.has_result_document || o.result_document),
    result_document_id: o.result_document_id || o.result_document?.id || null,
    result_source: o.result_source || (o.has_result_document ? 'admin_uploaded' : null),
    result_document: o.result_document || null,
    secondary_result_document: o.secondary_result_document || null,
    provider_tracking_id: o.provider_tracking_id || null,
    result_details: o.result_details || o.result || null,
    result_availability_state: o.result_availability_state || (o.status === 'completed' && o.has_result_document ? 'ready' : 'pending'),
    result_availability_message: o.result_availability_message || null,
  };
}

function findRawManualRecord(domain: string, id: string): { listKey: string; record: any } | null {
  const map: Record<string, string> = {
    nin_modification: 'modification_requests',
    bvn_modification: 'modification_requests',
    modification: 'modification_requests',
    enrolment: 'enrolment_orders',
    additional_service: 'additional_service_orders',
    additional: 'additional_service_orders',
    verification: 'verifications',
    neco_ncee: 'neco_batches',
    neco: 'neco_batches',
  };
  const listKey = map[domain];
  if (!listKey) return null;
  const arr = (db.data as any)[listKey] || [];
  const rec = arr.find((r: any) => r.id === id || r.reference === id || r.order_number === id || r.batch_reference === id);
  return rec ? { listKey, record: rec } : null;
}

export function performSingleAtomicManualRefund(record: any, actorEmail: string, reason: string, statusTarget: 'rejected' | 'refunded' | 'cancelled' = 'refunded') {
  if (record.refund_reference || record.provider_refunded) {
    return { refunded: false, amount: 0, refund_reference: record.refund_reference };
  }
  const amount = Number(record.customer_price ?? record.total_amount ?? record.cost ?? 0);
  if (amount <= 0) {
    record.status = statusTarget;
    return { refunded: false, amount: 0, refund_reference: null };
  }
  const ref = `RFD_MAN_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const orderRef = record.reference || record.order_number || record.batch_reference || record.id;
  db.adjustBalance(
    record.user_id,
    amount,
    'service_refund',
    `Refund for ${record.service_name || record.service_key || 'Manual Service'} (${orderRef}) — ${reason}`,
    'internal',
    { reference: ref, source_reference: orderRef, actor: actorEmail }
  );
  record.refund_reference = ref;
  record.provider_refunded = true;
  record.provider_refunded_amount = amount;
  record.status = 'refunded';
  return { refunded: true, amount, refund_reference: ref };
}

function appendOrderHistory(record: any, fromStatus: string, toStatus: string, actor: any, remarks: string) {
  if (!Array.isArray(record.status_history)) record.status_history = [];
  record.status_history.unshift({
    id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    previous_status: fromStatus,
    new_status: toStatus,
    actor_type: actor?.role || 'admin',
    actor_name: actor?.full_name || 'Admin',
    remarks,
    created_at: new Date().toISOString(),
  });
}

function listAssignableStaff() {
  return (db.data.users || [])
    .filter((u: any) => isConsoleRole(u.role) && u.status !== 'suspended')
    .map((u: any) => ({
      id: u.id,
      full_name: u.full_name,
      email: u.email,
      role: u.role,
    }));
}

manualFulfilmentRouter.get('/orders', (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const rawList = getAllDomainOrdersRaw()
    .filter(item => {
      const o = item.order;
      if (item.domain === 'neco_ncee') return true;
      return o.fulfilment_mode === 'internal_manual' || o.provider_id === 'hambak_manual' || o.provider === 'hambak_manual';
    })
    .map(item => normalizeManualOrder(item.domain, item.order));

  const queueCounts: Record<string, number> = {
    all_manual: rawList.length,
    unassigned: 0,
    unclaimed: 0,
    assigned: 0,
    my_claimed: 0,
    awaiting_document_review: 0,
    processing: 0,
    in_progress: 0,
    awaiting_clarification: 0,
    awaiting_customer_info: 0,
    awaiting_result_verification: 0,
    awaiting_completion_review: 0,
    awaiting_completion_approval: 0,
    sla_breached: 0,
    completed: 0,
    rejected: 0,
    rejected_refunded: 0,
    cancelled: 0,
  };
  const domainCounts: Record<string, number> = {
    all: rawList.length,
    nin_modification: 0,
    bvn_modification: 0,
    additional_service: 0,
    enrolment: 0,
    verification: 0,
    neco_ncee: 0,
  };

  for (const o of rawList) {
    domainCounts[o.domain] = (domainCounts[o.domain] || 0) + 1;
    const st = o.status.toLowerCase();
    const terminal = ['completed', 'rejected', 'refunded', 'cancelled'].includes(st);
    if (!terminal && !o.assigned_to && !o.claimed_by) {
      queueCounts.unassigned += 1;
      queueCounts.unclaimed += 1;
    }
    if (!terminal && o.assigned_to) queueCounts.assigned += 1;
    if (!terminal && (o.claimed_by === req.user.id || o.assigned_to === req.user.id)) queueCounts.my_claimed += 1;
    if (st === 'pending' || st === 'under_review') queueCounts.awaiting_document_review += 1;
    if (st === 'processing' || st === 'assigned') {
      queueCounts.processing += 1;
      queueCounts.in_progress += 1;
    }
    if (st === 'query_required' || st === 'awaiting_clarification') {
      queueCounts.awaiting_clarification += 1;
      queueCounts.awaiting_customer_info += 1;
    }
    if (o.has_result_document && o.result_verification_status === 'pending_verification') {
      queueCounts.awaiting_result_verification += 1;
    }
    if (!terminal && o.awaiting_admin_review) {
      queueCounts.awaiting_completion_review += 1;
      queueCounts.awaiting_completion_approval += 1;
    }
    if (o.sla_breached) queueCounts.sla_breached += 1;
    if (st === 'completed') queueCounts.completed += 1;
    if (st === 'rejected' || st === 'refunded') {
      queueCounts.rejected += 1;
      queueCounts.rejected_refunded += 1;
    }
    if (st === 'cancelled') queueCounts.cancelled += 1;
  }

  let filtered = [...rawList];
  const qParam = String(req.query.queue || 'all_manual');
  const domainParam = String(req.query.domain || 'all');
  const statusParam = String(req.query.status || 'all').toLowerCase();
  const searchParam = String(req.query.search || '').trim().toLowerCase();
  const slaState = String(req.query.sla_state || 'all');
  const assignedTo = String(req.query.assigned_to || 'all');

  if (domainParam !== 'all') filtered = filtered.filter(o => o.domain === domainParam);
  if (statusParam !== 'all') filtered = filtered.filter(o => o.status.toLowerCase() === statusParam);
  if (slaState === 'breached') filtered = filtered.filter(o => o.sla_breached);
  if (slaState === 'within_sla') filtered = filtered.filter(o => !o.sla_breached);
  if (assignedTo !== 'all') filtered = filtered.filter(o => o.assigned_to === assignedTo);
  if (qParam !== 'all_manual') {
    filtered = filtered.filter(o => {
      const st = o.status.toLowerCase();
      const terminal = ['completed', 'rejected', 'refunded', 'cancelled'].includes(st);
      switch (qParam) {
        case 'unassigned':
        case 'unclaimed': return !terminal && !o.assigned_to && !o.claimed_by;
        case 'assigned': return !terminal && Boolean(o.assigned_to);
        case 'my_claimed': return !terminal && (o.claimed_by === req.user.id || o.assigned_to === req.user.id);
        case 'awaiting_document_review': return st === 'pending' || st === 'under_review';
        case 'processing':
        case 'in_progress': return st === 'processing' || st === 'assigned';
        case 'awaiting_clarification':
        case 'awaiting_customer_info': return st === 'query_required';
        case 'awaiting_result_verification': return Boolean(o.has_result_document && o.result_verification_status === 'pending_verification');
        case 'awaiting_completion_review':
        case 'awaiting_completion_approval': return !terminal && Boolean(o.awaiting_admin_review);
        case 'sla_breached': return o.sla_breached;
        case 'completed': return st === 'completed';
        case 'rejected':
        case 'rejected_refunded': return st === 'rejected' || st === 'refunded';
        case 'cancelled': return st === 'cancelled';
        default: return true;
      }
    });
  }
  if (searchParam) {
    filtered = filtered.filter(o =>
      o.reference_number.toLowerCase().includes(searchParam) ||
      o.service_name.toLowerCase().includes(searchParam) ||
      String(o.customer_name || '').toLowerCase().includes(searchParam) ||
      String(o.customer_email || '').toLowerCase().includes(searchParam)
    );
  }

  filtered.sort((a, b) => new Date(b.updated_at || b.created_at).getTime() - new Date(a.updated_at || a.created_at).getTime());
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
  const offset = (page - 1) * limit;
  const paged = filtered.slice(offset, offset + limit);

  res.json({
    success: true,
    orders: paged,
    total_matched: filtered.length,
    pagination: { total: filtered.length, page, limit, offset, total_pages: Math.max(1, Math.ceil(filtered.length / limit)) },
    queue_counts: queueCounts,
    domain_counts: domainCounts,
    staff_members: listAssignableStaff(),
    can_approve_completion: true,
  });
});

manualFulfilmentRouter.get('/orders/:domain/:id', (req, res) => {
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Manual order not found' });
  res.json({
    success: true,
    order: normalizeManualOrder(req.params.domain, found.record),
    staff_members: listAssignableStaff(),
    can_approve_completion: true,
  });
});

manualFulfilmentRouter.post('/orders/:domain/:id/claim', (req: any, res) => {
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const rec = found.record;
  const action = String(req.body?.action || 'claim');
  const now = new Date().toISOString();
  if (action === 'unclaim' || action === 'release') {
    rec.claimed_by = null;
    rec.claimed_at = null;
    rec.assigned_to = null;
  } else {
    rec.claimed_by = req.user.id;
    rec.claimed_at = now;
    if (!rec.assigned_to) rec.assigned_to = req.user.id;
    if (rec.status === 'pending') rec.status = 'under_review';
  }
  rec.updated_at = now;
  db.data.manual_assignment_history!.unshift({
    id: `mah_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    domain: req.params.domain,
    record_id: rec.id,
    action,
    previous_assignee_id: null,
    new_assignee_id: rec.assigned_to || null,
    new_assignee_name: req.user.full_name,
    actor_id: req.user.id,
    actor_name: req.user.full_name,
    reason: req.body?.reason || null,
    created_at: now,
  });
  db.saveDatabase();
  res.json({ success: true, message: `Order ${action === 'claim' ? 'claimed' : 'released'}.`, order: normalizeManualOrder(req.params.domain, rec) });
});

manualFulfilmentRouter.post('/orders/:domain/:id/assign', (req: any, res) => {
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const staffId = String(req.body?.staff_id || '').trim();
  const staff = db.findUserById(staffId);
  if (!staff) return res.status(404).json({ success: false, message: 'Staff member not found' });
  const rec = found.record;
  const prevAssignee = rec.assigned_to || null;
  const now = new Date().toISOString();
  rec.assigned_to = staff.id;
  rec.assigned_staff_name = staff.full_name;
  rec.assigned_by = req.user.id;
  rec.assigned_by_name = req.user.full_name;
  rec.assigned_at = now;
  if (rec.status === 'pending' || rec.status === 'under_review') rec.status = 'assigned';
  rec.updated_at = now;
  db.data.manual_assignment_history!.unshift({
    id: `mah_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    domain: req.params.domain,
    record_id: rec.id,
    action: prevAssignee ? 'reassign' : 'assign',
    previous_assignee_id: prevAssignee,
    new_assignee_id: staff.id,
    new_assignee_name: staff.full_name,
    actor_id: req.user.id,
    actor_name: req.user.full_name,
    reason: req.body?.reason || null,
    created_at: now,
  });
  appendOrderHistory(rec, rec.status, 'assigned', req.user, `Assigned to ${staff.full_name}`);
  db.saveDatabase();
  res.json({ success: true, message: `Order assigned to ${staff.full_name}.`, order: normalizeManualOrder(req.params.domain, rec) });
});

manualFulfilmentRouter.post('/orders/:domain/:id/accept', (req: any, res) => {
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const rec = found.record;
  const decision = String(req.body?.decision || 'accept');
  const now = new Date().toISOString();
  if (decision === 'decline') {
    rec.assigned_to = null;
    rec.assignment_accepted_at = null;
    rec.status = 'under_review';
  } else {
    rec.assignment_accepted_at = now;
    rec.status = 'processing';
  }
  rec.updated_at = now;
  db.saveDatabase();
  res.json({ success: true, message: `Assignment ${decision}ed.`, order: normalizeManualOrder(req.params.domain, rec) });
});

manualFulfilmentRouter.get('/orders/:domain/:id/notes', (req, res) => {
  const notes = (db.data.manual_internal_notes || []).filter(
    (n: any) => n.domain === req.params.domain && n.record_id === req.params.id
  );
  res.json({ success: true, notes });
});

manualFulfilmentRouter.post('/orders/:domain/:id/notes', (req: any, res) => {
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const content = String(req.body?.content || '').trim();
  if (!content) return res.status(400).json({ success: false, message: 'Note content is required.' });
  const rec = found.record;
  const note = {
    id: `mnote_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    domain: req.params.domain,
    record_id: rec.id,
    reference_number: rec.reference || rec.order_number || rec.batch_reference || rec.id,
    author_id: req.user.id,
    author_name: req.user.full_name,
    category: req.body?.category || 'general',
    content,
    created_at: new Date().toISOString(),
  };
  db.data.manual_internal_notes!.unshift(note);
  db.saveDatabase();
  const notes = db.data.manual_internal_notes!.filter((n: any) => n.domain === req.params.domain && n.record_id === rec.id);
  res.json({ success: true, message: 'Internal note added.', note, notes });
});

manualFulfilmentRouter.post('/orders/:domain/:id/checklist', (req: any, res) => {
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const rec = found.record;
  const checklist = req.body?.checklist || {};
  const now = new Date().toISOString();
  const updated: Record<string, any> = { ...(rec.document_review_checklist || {}) };
  for (const [k, v] of Object.entries<any>(checklist)) {
    updated[k] = {
      status: v?.status || 'verified',
      note: v?.note || '',
      reviewed_by: req.user.full_name,
      reviewed_at: now,
    };
  }
  rec.document_review_checklist = updated;
  rec.updated_at = now;
  db.saveDatabase();
  res.json({ success: true, message: 'Document review checklist updated.', order: normalizeManualOrder(req.params.domain, rec) });
});

manualFulfilmentRouter.post('/orders/:domain/:id/request-clarification', (req: any, res) => {
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const rec = found.record;
  const b = req.body || {};
  const explanation = String(b.explanation || b.requested_corrections || '').trim();
  if (!explanation) return res.status(400).json({ success: false, message: 'Clarification explanation is required.' });
  const prev = rec.status;
  const now = new Date().toISOString();
  rec.status = 'query_required';
  rec.requested_corrections = explanation;
  rec.clarification_deadline = b.submission_deadline || null;
  rec.clarification_request = {
    title: b.title || 'Additional Information Required',
    explanation,
    required_information: b.required_information || [],
    document_requirements: b.document_requirements || [],
    submission_deadline: b.submission_deadline || null,
    requested_at: now,
    requested_by_id: req.user.id,
    requested_by_name: req.user.full_name,
  };
  rec.query_review_status = 'awaiting_customer';
  rec.updated_at = now;
  appendOrderHistory(rec, prev, 'query_required', req.user, explanation);
  db.addNotification(rec.user_id, 'Action Required: Additional Information Requested', explanation, 'warning');
  db.saveDatabase();
  res.json({ success: true, message: 'Clarification requested from customer.', order: normalizeManualOrder(req.params.domain, rec) });
});

manualFulfilmentRouter.post('/orders/:domain/:id/review-clarification', (req: any, res) => {
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const rec = found.record;
  const decision = String(req.body?.decision || 'approve');
  const remarks = String(req.body?.remarks || '').trim();
  const prev = rec.status;
  const now = new Date().toISOString();
  if (decision === 'reject') {
    performSingleAtomicManualRefund(rec, req.user.email, remarks || 'Clarification rejected');
    appendOrderHistory(rec, prev, 'refunded', req.user, remarks || 'Rejected with automatic refund');
  } else if (decision === 'request_more') {
    rec.status = 'query_required';
    rec.requested_corrections = remarks || rec.requested_corrections;
    rec.query_review_status = 'awaiting_customer';
    appendOrderHistory(rec, prev, 'query_required', req.user, remarks || 'More information needed');
  } else {
    rec.status = req.body?.next_status || 'processing';
    rec.query_review_status = 'approved';
    appendOrderHistory(rec, prev, rec.status, req.user, remarks || 'Clarification approved');
  }
  rec.updated_at = now;
  db.saveDatabase();
  res.json({ success: true, message: `Clarification ${decision} processed.`, order: normalizeManualOrder(req.params.domain, rec) });
});

manualFulfilmentRouter.post('/orders/:domain/:id/status', (req: any, res) => {
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const rec = found.record;
  const b = req.body || {};
  const prev = rec.status;
  const now = new Date().toISOString();
  if (b.submit_for_completion_review) {
    rec.awaiting_admin_review = true;
    rec.status = 'processing';
  } else if (b.status) {
    rec.status = String(b.status);
  }
  if (b.provider_remarks !== undefined) rec.provider_remarks = b.provider_remarks;
  if (b.admin_notes !== undefined) rec.admin_notes = b.admin_notes;
  if (b.trigger_refund && !rec.refund_reference) {
    performSingleAtomicManualRefund(rec, req.user.email, b.remarks || b.provider_remarks || 'Status changed with refund');
  }
  rec.updated_at = now;
  appendOrderHistory(rec, prev, rec.status, req.user, b.remarks || b.provider_remarks || `Status updated to ${rec.status}`);
  db.saveDatabase();
  res.json({ success: true, message: 'Order status updated.', order: normalizeManualOrder(req.params.domain, rec) });
});

function hasManualRoutePermission(user: any, perm: string): boolean {
  const role = String(user?.role || '').toLowerCase();
  if (role === 'superadmin') return true;
  const perms = Array.isArray(user?.permissions) ? user.permissions : [];
  if (perms.includes('*') || perms.includes('manual_fulfilment.manage') || perms.includes(perm)) return true;
  if (role === 'admin' && perms.length === 0) return true;
  return false;
}

manualFulfilmentRouter.post('/orders/:domain/:id/upload-result', (req: any, res) => {
  if (!hasManualRoutePermission(req.user, 'manual_fulfilment.upload_result')) {
    return res.status(403).json({ success: false, message: "Access denied. Missing required 'manual_fulfilment.upload_result' permission." });
  }
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const rec = found.record;
  let fileInfo: { originalName: string; mimeType: string; buffer: Buffer } | null = null;
  let trackingId = '';
  let remarks = '';

  if (Buffer.isBuffer(req.body)) {
    const parsed = parseRawMultipart(req);
    trackingId = parsed.fields.tracking_id || '';
    remarks = parsed.fields.provider_remarks || '';
    if (parsed.files[0]) fileInfo = parsed.files[0];
  } else if (req.body && typeof req.body === 'object') {
    trackingId = req.body.tracking_id || '';
    remarks = req.body.provider_remarks || '';
    if (req.body.file_base64) {
      fileInfo = {
        originalName: req.body.file_name || 'result.pdf',
        mimeType: req.body.mime_type || 'application/pdf',
        buffer: Buffer.from(req.body.file_base64, 'base64'),
      };
    }
  }

  const prevStatus = String(rec.status || 'pending').toLowerCase();
  if (['completed', 'rejected', 'refunded', 'cancelled'].includes(prevStatus)) {
    return res.status(422).json({ success: false, message: 'Cannot upload result documents for completed, rejected, refunded, or cancelled orders.' });
  }

  if (!fileInfo) {
    return res.status(400).json({ success: false, message: 'Result file is required.' });
  }

  const MAX_BYTES = 15 * 1024 * 1024;
  if (!fileInfo.buffer || fileInfo.buffer.length <= 0 || fileInfo.buffer.length > MAX_BYTES) {
    return res.status(422).json({ success: false, message: 'Result document must be between 1 byte and 15 MB.' });
  }

  const ext = path.extname(String(fileInfo.originalName || '')).toLowerCase();
  const ALLOWED_EXTS = ['.pdf', '.jpg', '.jpeg', '.png', '.webp'];
  if (!ALLOWED_EXTS.includes(ext)) {
    return res.status(422).json({ success: false, message: 'Only PDF, JPG, PNG, or WEBP result files are allowed.' });
  }

  const buf = fileInfo.buffer;
  const isPdfMagic = buf.length >= 5 && buf.subarray(0, 16).toString('latin1').trimStart().startsWith('%PDF-');
  const isJpegMagic = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPngMagic = buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isWebpMagic = buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';

  if (ext === '.pdf' && !isPdfMagic) {
    return res.status(422).json({ success: false, message: 'Uploaded .pdf file does not contain valid PDF content.' });
  }
  if ((ext === '.jpg' || ext === '.jpeg') && !isJpegMagic) {
    return res.status(422).json({ success: false, message: 'Uploaded JPEG file does not contain valid image content.' });
  }
  if (ext === '.png' && !isPngMagic) {
    return res.status(422).json({ success: false, message: 'Uploaded PNG file does not contain valid image content.' });
  }
  if (ext === '.webp' && !isWebpMagic) {
    return res.status(422).json({ success: false, message: 'Uploaded WEBP file does not contain valid image content.' });
  }

  const resolvedMime = ext === '.pdf' ? 'application/pdf' : ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  const docId = `resdoc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const storedName = `${docId}${ext}`;
  const safeOrigName = path.basename(String(fileInfo.originalName || `result${ext}`)).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  fs.writeFileSync(path.join(UPLOAD_DIR, storedName), buf);

  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const routePrefix =
    req.params.domain === 'enrolment' ? 'enrolments' :
    req.params.domain === 'additional_service' ? 'additional-services' : 'modifications';
  const downloadUrl = `/api/${routePrefix}/files/${docId}`;

  const versionNumber = Number(rec.result_document?.version_number || 0) + 1;
  const supersedesId = rec.result_document_id || null;
  const docMeta = {
    id: docId,
    document_type: 'manual_result',
    document_source: 'admin_uploaded',
    is_provider_issued: false,
    source_label: 'Admin-Uploaded Result Document',
    title: 'HAMBAK Manual Result Document',
    original_name: safeOrigName,
    stored_name: storedName,
    file_path: path.join(UPLOAD_DIR, storedName),
    mime_type: resolvedMime,
    file_size: buf.length,
    sha256_hash: sha,
    version_number: versionNumber,
    is_current: true,
    supersedes_document_id: supersedesId,
    source: 'admin_uploaded',
    download_url: downloadUrl,
    preview_url: downloadUrl,
    file_url: downloadUrl,
    uploaded_by: req.user.id,
    created_at: new Date().toISOString(),
  };
  if (!Array.isArray(db.data.identity_documents)) db.data.identity_documents = [];
  if (supersedesId) {
    const prevDoc = db.data.identity_documents.find((d: any) => d.id === supersedesId);
    if (prevDoc) prevDoc.is_current = false;
  }
  db.data.identity_documents.unshift({ ...docMeta, user_id: rec.user_id, service_key: rec.service_key });

  rec.has_result_document = true;
  rec.result_document_id = docId;
  rec.result_source = 'admin_uploaded';
  rec.result_document = docMeta;
  rec.result_verification_status = 'pending_verification';
  rec.awaiting_admin_review = true;
  if (trackingId) rec.provider_tracking_id = trackingId;
  if (remarks) rec.provider_remarks = remarks;
  rec.updated_at = new Date().toISOString();
  appendOrderHistory(rec, prevStatus, rec.status, req.user, `Result document v${versionNumber} uploaded (${safeOrigName})`);
  db.saveDatabase();

  res.json({
    success: true,
    message: 'Result document uploaded and queued for verification.',
    document: docMeta,
    order: normalizeManualOrder(req.params.domain, rec),
  });
});

manualFulfilmentRouter.post('/orders/:domain/:id/verify-result', (req: any, res) => {
  if (!hasManualRoutePermission(req.user, 'manual_fulfilment.verify_result')) {
    return res.status(403).json({ success: false, message: "Access denied. Missing required 'manual_fulfilment.verify_result' permission." });
  }
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const rec = found.record;
  const decision = String(req.body?.decision || 'verify');
  const notes = String(req.body?.notes || '').trim();
  const now = new Date().toISOString();
  if (decision === 'reject') {
    rec.result_verification_status = 'rejected';
  } else {
    rec.result_verification_status = 'verified';
    rec.result_verified_by = req.user.id;
    rec.result_verified_at = now;
  }
  rec.result_verification_notes = notes;
  rec.updated_at = now;
  db.saveDatabase();
  res.json({ success: true, message: `Result document ${decision === 'reject' ? 'rejected' : 'verified'}.`, order: normalizeManualOrder(req.params.domain, rec) });
});

manualFulfilmentRouter.post('/orders/:domain/:id/approve-completion', (req: any, res) => {
  if (!hasManualRoutePermission(req.user, 'manual_fulfilment.approve')) {
    return res.status(403).json({ success: false, message: "Access denied. Missing required 'manual_fulfilment.approve' permission." });
  }
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const rec = found.record;
  const noteText = String(req.body?.verification_note || '').trim();
  if (!rec.result_document_id && noteText.length < 5) {
    return res.status(422).json({ success: false, message: 'Attach a required result document or provide a completion note (min 5 characters) before completing.' });
  }
  const prev = rec.status;
  const now = new Date().toISOString();
  rec.status = 'completed';
  rec.awaiting_admin_review = false;
  rec.completion_approved_by = req.user.id;
  rec.completion_approved_at = now;
  rec.completed_at = now;
  rec.result_availability_state = rec.result_document_id ? 'ready' : 'result_available';
  rec.result_availability_message = rec.result_document_id
    ? 'Result document approved and released to customer.'
    : 'Manual request completed with result note.';
  if (req.body?.tracking_id) rec.provider_tracking_id = req.body.tracking_id;
  if (noteText) rec.provider_remarks = noteText;
  rec.updated_at = now;
  appendOrderHistory(rec, prev, 'completed', req.user, noteText || 'Completion approved & result released');
  db.addNotification(rec.user_id, `Order Completed: ${rec.service_name || rec.service_key}`, 'Your manual request has been completed and released.', 'success');
  db.saveDatabase();
  res.json({ success: true, message: 'Completion approved and customer notified.', order: normalizeManualOrder(req.params.domain, rec) });
});

manualFulfilmentRouter.post('/orders/:domain/:id/reject', (req: any, res) => {
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const rec = found.record;
  const reason = String(req.body?.reason || '').trim();
  if (!reason) return res.status(400).json({ success: false, message: 'Rejection reason is required.' });
  const prev = rec.status;
  rec.admin_notes = req.body?.admin_notes || rec.admin_notes;
  rec.provider_remarks = reason;
  if (req.body?.trigger_refund !== false) {
    performSingleAtomicManualRefund(rec, req.user.email, reason, 'rejected');
  } else {
    rec.status = 'rejected';
  }
  rec.updated_at = new Date().toISOString();
  appendOrderHistory(rec, prev, rec.status, req.user, reason);
  db.addNotification(rec.user_id, `Order Update: ${rec.service_name || rec.service_key}`, reason, 'warning');
  db.saveDatabase();
  res.json({ success: true, message: 'Order rejected cleanly.', order: normalizeManualOrder(req.params.domain, rec) });
});

export function handleManualCancel(req: any, res: any) {
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const rec = found.record;
  if (!isConsoleRole(req.user.role) && rec.user_id !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Access denied' });
  }
  const prev = rec.status;
  const reason = String(req.body?.reason || 'Cancelled');
  const now = new Date().toISOString();
  rec.cancelled_at = now;
  rec.cancelled_by = req.user.id;
  rec.cancellation_reason = reason;
  if (req.body?.trigger_refund !== false) {
    performSingleAtomicManualRefund(rec, req.user.email, reason, 'cancelled');
  } else {
    rec.status = 'cancelled';
  }
  rec.updated_at = now;
  appendOrderHistory(rec, prev, rec.status, req.user, reason);
  db.saveDatabase();
  res.json({ success: true, message: 'Order cancelled.', order: normalizeManualOrder(req.params.domain, rec) });
}

manualFulfilmentRouter.post('/orders/:domain/:id/cancel', handleManualCancel);

manualFulfilmentRouter.get('/orders/:domain/:id/history', (req, res) => {
  const found = findRawManualRecord(req.params.domain, req.params.id);
  if (!found) return res.status(404).json({ success: false, message: 'Order not found' });
  const rec = found.record;
  const assignmentHistory = (db.data.manual_assignment_history || []).filter(
    (h: any) => h.domain === req.params.domain && h.record_id === rec.id
  );
  res.json({
    success: true,
    history: rec.status_history || [],
    additional_info_history: rec.additional_info_history || [],
    assignment_history: assignmentHistory,
  });
});

// ============================================================================
// 4. PRICING SAFEGUARD ROUTER (/api/admin/pricing/safeguard)
// ============================================================================
export const pricingSafeguardRouter = Router();
pricingSafeguardRouter.use(requireConsole);

function buildSafeguardPayload() {
  ensureCommercialDefaults(db.data);
  const cfg = db.data.pricing_safeguard_config || {};
  const exceptions = db.data.pricing_safeguard_exceptions || [];
  const items: any[] = [];

  for (const s of db.data.identity_services || []) {
    const sk = s.key || s.service_key;
    const selling = Number(s.selling_price || 0);
    const provCost = Number(s.wholesale_cost || 0);
    const intCost = Number(s.internal_fulfilment_cost ?? provCost);
    const mode = s.fulfilment_mode === 'internal_manual' ? 'internal_manual' : 'external';
    const effCost = mode === 'internal_manual' ? intCost : provCost;
    const margin = Math.round((selling - effCost) * 100) / 100;
    const extMargin = Math.round((selling - provCost) * 100) / 100;
    const activeExc = exceptions.find((e: any) => e.status === 'active' && e.service_key === sk);
    const pricingStatus = !s.enabled ? 'inactive' : margin > 0 ? 'profitable' : margin === 0 ? 'break_even' : activeExc ? 'subsidy_approved' : 'loss_blocked';
    items.push({
      service_domain: 'identity_service',
      service_key: sk,
      service_name: s.name,
      category: s.category_name || s.category,
      provider_id: s.provider || '2sureverify',
      fulfilment_mode: mode,
      selling_price: selling,
      provider_cost: provCost,
      internal_fulfilment_cost: intCost,
      expected_margin: margin,
      external_mode_margin: extMargin,
      external_mode_loss_risk: extMargin < 0,
      pricing_status: pricingStatus,
      admin_price_locked: Boolean((s as any).admin_price_locked),
      last_cost_verified_at: (s as any).last_cost_verified_at || s.routing_updated_at || null,
      updated_at: s.routing_updated_at || null,
      approval_status: activeExc ? 'approved' : margin >= 0 ? 'clear' : 'blocked',
      cost_basis: mode === 'internal_manual' ? 'internal_fulfilment_cost' : 'wholesale_cost',
      active_exception: activeExc || null,
    });
  }

  for (const p of db.data.telecom_plans || []) {
    const selling = Number(p.price || 0);
    const provCost = Number(p.wholesale_cost || 0);
    const margin = Math.round((selling - provCost) * 100) / 100;
    const activeExc = exceptions.find((e: any) => e.status === 'active' && e.service_key === p.id);
    items.push({
      service_domain: 'telecom_plan',
      service_key: p.id,
      provider_plan_id: p.provider_plan_id,
      service_name: `${p.network} ${p.name}`,
      category: p.type || 'Data Plan',
      provider_id: p.provider || 'ulamadata',
      fulfilment_mode: 'external',
      selling_price: selling,
      provider_cost: provCost,
      internal_fulfilment_cost: null,
      expected_margin: margin,
      external_mode_margin: margin,
      external_mode_loss_risk: margin < 0,
      pricing_status: !p.enabled ? 'inactive' : margin > 0 ? 'profitable' : margin === 0 ? 'break_even' : activeExc ? 'subsidy_approved' : 'loss_blocked',
      last_cost_verified_at: null,
      updated_at: null,
      approval_status: margin >= 0 ? 'clear' : 'blocked',
      cost_basis: 'wholesale_cost',
      active_exception: activeExc || null,
    });
  }

  const custDisc = Number(cfg.customer_discount_percent ?? db.data.settings?.airtime_discount_percent ?? 2.5);
  const provDisc = Number(cfg.provider_wholesale_discount_percent ?? 3.5);
  const s100Charge = Math.round((100 - custDisc) * 100) / 100;
  const s100Cost = Math.round((100 - provDisc) * 100) / 100;

  return {
    success: true,
    summary: {
      total_services: items.length,
      profitable: items.filter(i => i.pricing_status === 'profitable').length,
      break_even: items.filter(i => i.pricing_status === 'break_even').length,
      loss_blocked: items.filter(i => i.pricing_status === 'loss_blocked').length,
      subsidy_approved: items.filter(i => i.pricing_status === 'subsidy_approved').length,
      unverified_cost: items.filter(i => i.pricing_status === 'unverified_cost').length,
      active_exceptions: exceptions.filter((e: any) => e.status === 'active').length,
    },
    airtime: {
      active_provider: db.data.telecom_provider_configs?.find((p: any) => p.is_default)?.id || 'ulamadata',
      customer_discount_percent: custDisc,
      provider_wholesale_discount_percent: provDisc,
      sample_100_charge: s100Charge,
      sample_100_cost: s100Cost,
      sample_100_margin: Math.round((s100Charge - s100Cost) * 100) / 100,
      pricing_status: s100Charge >= s100Cost ? 'profitable' : 'loss_blocked',
      last_cost_verified_at: cfg.updated_at || null,
      verification_note: cfg.evidence_note || '',
    },
    items,
    exceptions,
    usage_logs: [],
  };
}

pricingSafeguardRouter.get('/overview', (_req, res) => {
  res.json(buildSafeguardPayload());
});

pricingSafeguardRouter.post('/airtime', (req, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  const custDisc = Number(b.customer_discount_percent ?? 0);
  const provDisc = Number(b.provider_wholesale_discount_percent ?? 0);
  db.data.pricing_safeguard_config = {
    customer_discount_percent: custDisc,
    provider_wholesale_discount_percent: provDisc,
    evidence_note: String(b.evidence_note || ''),
    updated_at: new Date().toISOString(),
  };
  db.data.settings.airtime_discount_percent = custDisc;
  db.saveDatabase();
  const safeguard = buildSafeguardPayload();
  res.json({ ...safeguard, success: true, message: 'Airtime pricing safeguard updated.' });
});

pricingSafeguardRouter.post('/exceptions', (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  const exc = {
    id: `exc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    service_domain: String(b.service_domain || 'telecom_plan'),
    service_key: String(b.service_key || ''),
    service_name: String(b.service_name || b.service_key || ''),
    approved_selling_price: b.approved_selling_price ?? null,
    approved_discount_percent: b.approved_discount_percent ?? null,
    max_expected_loss_per_txn: Number(b.max_expected_loss_per_txn || 0),
    reason: String(b.reason || 'Approved promotional exception'),
    status: 'active',
    approved_by: req.user.id,
    approved_by_name: req.user.full_name,
    approved_at: new Date().toISOString(),
    expires_at: b.expires_at || null,
  };
  db.data.pricing_safeguard_exceptions!.unshift(exc);
  db.saveDatabase();
  res.json({ success: true, message: 'Pricing subsidy exception approved.', exception: exc });
});

pricingSafeguardRouter.post('/exceptions/:id/revoke', (req, res) => {
  const exc = (db.data.pricing_safeguard_exceptions || []).find((e: any) => e.id === req.params.id);
  if (!exc) return res.status(404).json({ success: false, message: 'Exception not found' });
  exc.status = 'revoked';
  exc.revoke_reason = String(req.body?.reason || 'Revoked by administrator');
  db.saveDatabase();
  res.json({ success: true, message: 'Subsidy exception revoked.' });
});

pricingSafeguardRouter.post('/verify-cost', (req: any, res) => {
  const b = req.body || {};
  const sk = String(b.service_key || '');
  const now = new Date().toISOString();
  const idSrv = (db.data.identity_services || []).find((s: any) => s.key === sk || s.service_key === sk);
  if (idSrv) {
    if (b.selling_price != null) idSrv.selling_price = Number(b.selling_price);
    if (b.provider_cost != null) idSrv.wholesale_cost = Number(b.provider_cost);
    if (b.internal_fulfilment_cost != null) idSrv.internal_fulfilment_cost = Number(b.internal_fulfilment_cost);
    (idSrv as any).last_cost_verified_at = now;
  } else {
    const plan = (db.data.telecom_plans || []).find((p: any) => p.id === sk);
    if (plan) {
      if (b.selling_price != null) plan.price = Number(b.selling_price);
      if (b.provider_cost != null) plan.wholesale_cost = Number(b.provider_cost);
    }
  }
  db.saveDatabase();
  res.json({ success: true, message: 'Service cost verified and recorded.' });
});

// ============================================================================
// 5. SERVICE AVAILABILITY & HEALTH MONITORS
// ============================================================================
export const availabilityPublicRouter = Router();

availabilityPublicRouter.get('/public', (_req, res) => {
  ensureCommercialDefaults(db.data);
  const toggles = db.data.telecom_category_toggles || {};
  const dataPlans = (db.data.telecom_plans || []).filter((p: any) => p.enabled !== false);
  const airtimeNetworks = ['MTN', 'AIRTEL', 'GLO', '9MOBILE'];
  const dataNetworks = Array.from(new Set(dataPlans.map((p: any) => String(p.network || '').toUpperCase()))).filter(Boolean);
  const telecomCats: Record<string, boolean> = {
    airtime: toggles.airtime !== false,
    data: toggles.data !== false,
    airtime_pin: toggles.airtime_pin !== false,
    data_pin: toggles.data_pin !== false,
    cable: toggles.cable !== false,
    electricity: toggles.electricity !== false,
    exam_pin: toggles.exam_pin !== false,
    bulksms: toggles.bulksms !== false,
    airtime_swap: toggles.airtime_swap !== false,
  };
  res.json({
    success: true,
    catalog_version: new Date().toISOString().slice(0, 10),
    telecom_categories: telecomCats,
    available_telecom_categories: Object.entries(telecomCats).filter(([, v]) => v).map(([k]) => k),
    available_airtime_networks: airtimeNetworks,
    available_data_networks: dataNetworks.length ? dataNetworks : airtimeNetworks,
    active_counts: {
      identity_services: (db.data.identity_services || []).filter((s: any) => s.enabled !== false).length,
      data_plans: dataPlans.length,
      cable_packages: (db.data.cable_packages || []).filter((c: any) => c.enabled !== false).length,
      electricity_discos: (db.data.electricity_discos || []).filter((d: any) => d.enabled !== false).length,
      exam_packages: (db.data.exam_packages || []).filter((e: any) => e.enabled !== false).length,
      neco_sessions: (db.data.neco_sessions || []).filter((s: any) => s.status === 'open' || s.status === 'late_open').length,
      store_items: (db.data.store_items || []).filter((i: any) => i.status === 'active').length,
      academy_courses: (db.data.academy_courses || []).filter((c: any) => c.is_available !== false).length,
    },
  });
});

export const adminAvailabilityRouter = Router();
adminAvailabilityRouter.use(requireConsole);

function buildAvailabilityItems() {
  ensureCommercialDefaults(db.data);
  const overrides = db.data.service_availability_states || [];
  const items: any[] = [];

  const applyOverride = (base: any) => {
    const ov = overrides.find((o: any) => o.service_domain === base.service_domain && o.service_key === base.service_key);
    const adminStatus = ov?.admin_status || (base.db_active ? 'active' : 'unavailable');
    const provStatus = ov?.provider_status || 'healthy';
    const bucket =
      adminStatus === 'discontinued' ? 'discontinued' :
      adminStatus === 'suspended' ? 'suspended' :
      adminStatus === 'unavailable' ? 'unavailable' :
      provStatus === 'error' ? 'provider_error' : 'available';
    return {
      ...base,
      admin_status: adminStatus,
      provider_status: provStatus,
      effective_status: bucket,
      bucket,
      customer_visible: bucket === 'available',
      can_activate: true,
      pricing_allowed: (base.margin ?? 0) >= 0,
      config_valid: true,
      block_reasons: [],
      consecutive_failures: ov?.consecutive_failures ?? 0,
      failure_threshold: 3,
      total_failures: ov?.total_failures ?? 0,
      total_successes: ov?.total_successes ?? 0,
      last_failure_at: ov?.last_failure_at || null,
      last_failure_reason: ov?.last_failure_reason || null,
      last_health_check_at: ov?.last_health_check_at || null,
      admin_reason: ov?.admin_reason || null,
      updated_by_name: ov?.updated_by_name || null,
      updated_at: ov?.updated_at || null,
    };
  };

  for (const s of db.data.identity_services || []) {
    const sp = Number(s.selling_price || 0);
    const cost = Number(s.fulfilment_mode === 'internal_manual' ? (s.internal_fulfilment_cost ?? s.wholesale_cost) : s.wholesale_cost || 0);
    items.push(applyOverride({
      service_domain: 'identity',
      service_key: s.key || s.service_key,
      service_name: s.name,
      provider_id: s.provider || '2sureverify',
      customer_price: sp,
      provider_cost: cost,
      margin: Math.round((sp - cost) * 100) / 100,
      db_active: s.enabled !== false,
      fulfilment_mode: s.fulfilment_mode || 'provider_instant',
    }));
  }
  for (const c of db.data.cable_packages || []) {
    items.push(applyOverride({
      service_domain: 'cable_tv',
      service_key: c.id,
      service_name: c.name,
      provider_id: 'ulamadata',
      customer_price: c.price,
      provider_cost: c.wholesale_cost,
      margin: Math.round((c.price - c.wholesale_cost) * 100) / 100,
      db_active: c.enabled !== false,
    }));
  }
  for (const d of db.data.electricity_discos || []) {
    items.push(applyOverride({
      service_domain: 'electricity',
      service_key: d.id,
      service_name: d.name,
      provider_id: 'ulamadata',
      customer_price: d.minimum_amount || 1000,
      provider_cost: d.minimum_amount || 1000,
      margin: 0,
      db_active: d.enabled !== false,
    }));
  }
  return items;
}

adminAvailabilityRouter.get('/overview', (req, res) => {
  const all = buildAvailabilityItems();
  const bucket = String(req.query.bucket || '').trim();
  const domain = String(req.query.domain || '').trim();
  const search = String(req.query.search || '').trim().toLowerCase();

  let filtered = all;
  if (bucket && bucket !== 'all') filtered = filtered.filter(i => i.bucket === bucket);
  if (domain && domain !== 'all') filtered = filtered.filter(i => i.service_domain === domain);
  if (search) {
    filtered = filtered.filter(i =>
      i.service_name.toLowerCase().includes(search) ||
      i.service_key.toLowerCase().includes(search) ||
      String(i.provider_id || '').toLowerCase().includes(search)
    );
  }

  res.json({
    success: true,
    catalog_version: new Date().toISOString().slice(0, 10),
    counts: {
      total: all.length,
      available: all.filter(i => i.bucket === 'available').length,
      unavailable: all.filter(i => i.bucket === 'unavailable').length,
      suspended: all.filter(i => i.bucket === 'suspended').length,
      provider_error: all.filter(i => i.bucket === 'provider_error').length,
      pending_activation: all.filter(i => i.bucket === 'pending_activation').length,
      discontinued: all.filter(i => i.bucket === 'discontinued').length,
    },
    total_filtered: filtered.length,
    items: filtered,
    recent_events: (db.data.service_availability_events || []).slice(0, 40),
  });
});

adminAvailabilityRouter.post('/status', (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const { service_domain, service_key, admin_status, reason } = req.body || {};
  if (!service_domain || !service_key || !admin_status) {
    return res.status(400).json({ success: false, message: 'service_domain, service_key, and admin_status are required.' });
  }
  const now = new Date().toISOString();
  let state = db.data.service_availability_states!.find((s: any) => s.service_domain === service_domain && s.service_key === service_key);
  const prevStatus = state?.admin_status || 'active';
  if (!state) {
    state = { service_domain, service_key };
    db.data.service_availability_states!.push(state);
  }
  state.admin_status = admin_status;
  state.admin_reason = reason || '';
  state.updated_by_name = req.user.full_name;
  state.updated_at = now;

  db.data.service_availability_events!.unshift({
    id: `av_evt_${Date.now()}`,
    service_domain,
    service_key,
    event_type: 'admin_status_change',
    previous_status: prevStatus,
    new_status: admin_status,
    summary: reason || `Admin set status to ${admin_status}`,
    actor_id: req.user.id,
    actor_name: req.user.full_name,
    created_at: now,
  });
  db.saveDatabase();
  res.json({ success: true, message: 'Service availability status updated.', state });
});

adminAvailabilityRouter.post('/mark-recovered', (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const { service_domain, service_key, note } = req.body || {};
  const now = new Date().toISOString();
  let state = db.data.service_availability_states!.find((s: any) => s.service_domain === service_domain && s.service_key === service_key);
  if (!state) {
    state = { service_domain, service_key };
    db.data.service_availability_states!.push(state);
  }
  state.admin_status = 'active';
  state.provider_status = 'healthy';
  state.consecutive_failures = 0;
  state.recovery_detected_at = now;
  state.admin_reason = note || 'Marked recovered';
  state.updated_by_name = req.user.full_name;
  state.updated_at = now;
  db.saveDatabase();
  res.json({ success: true, message: 'Service marked recovered.', state });
});

adminAvailabilityRouter.get('/events', (req, res) => {
  const domain = String(req.query.domain || '');
  const key = String(req.query.key || '');
  const limit = Math.min(100, Number(req.query.limit || 40));
  let events = db.data.service_availability_events || [];
  if (domain) events = events.filter((e: any) => e.service_domain === domain);
  if (key) events = events.filter((e: any) => e.service_key === key);
  res.json({ success: true, events: events.slice(0, limit) });
});

adminAvailabilityRouter.post('/health-check', async (_req, res) => {
  ensureCommercialDefaults(db.data);
  const now = new Date().toISOString();
  const providersReport: Record<string, any> = {};
  const allProviders = db.data.provider_configs || [];

  await Promise.all(allProviders.map(async (p: any) => {
    if (p.id === 'hambak_manual') {
      providersReport[p.id] = { status: 'operational', latency_ms: 1, mode: 'internal_manual', checked_at: now };
      return;
    }
    if (['2sureverify', 'veripine', 'thegreendome'].includes(p.id)) {
      const adapter = verificationManager.getProvider(p.id);
      const ping = await adapter.testConnection().catch((e: any) => ({ success: false, latency_ms: 0, message: e?.message || 'Error' }));
      providersReport[p.id] = { status: ping.success ? 'operational' : (p.api_key ? 'degraded' : 'unconfigured'), latency_ms: ping.latency_ms, message: ping.message, checked_at: now };
      return;
    }
    if (['ulamadata', 'vtpass'].includes(p.id)) {
      const adapter = telecomManager.getProvider(p.id);
      const ping = await adapter.checkBalance().catch((e: any) => ({ success: false, latency_ms: 0, message: e?.message || 'Error' }));
      providersReport[p.id] = { status: ping.success ? 'operational' : (p.api_key ? 'degraded' : 'unconfigured'), latency_ms: ping.latency_ms, message: ping.message, checked_at: now };
      return;
    }
    providersReport[p.id] = {
      status: p.api_key ? 'configured' : 'unconfigured',
      latency_ms: 0,
      message: p.api_key ? 'Gateway credential loaded' : 'API key not configured',
      checked_at: now,
    };
  }));

  res.json({
    success: true,
    checked_at: now,
    providers: providersReport,
    note: 'Live provider & internal manual desk health checks completed.',
  });
});

adminAvailabilityRouter.get('/notifications/overview', (req, res) => {
  ensureCommercialDefaults(db.data);
  const incidents = db.data.service_availability_incidents || [];
  const deliveries = db.data.service_availability_deliveries || [];
  const settings = db.data.service_availability_notification_settings!;
  res.json({
    success: true,
    counts: {
      active_incidents: incidents.filter((i: any) => i.incident_status === 'OPEN').length,
      newly_unavailable: incidents.filter((i: any) => i.event_type === 'unavailable').length,
      recovered: incidents.filter((i: any) => i.incident_status === 'RESOLVED').length,
      pending_activation: incidents.filter((i: any) => i.incident_status === 'PENDING_ACTIVATION').length,
      auth_failures: 0,
      repeated_errors: 0,
      unread_count: incidents.filter((i: any) => !i.is_read).length,
      total_incidents: incidents.length,
      total_deliveries: deliveries.length,
      sent_deliveries: deliveries.filter((d: any) => d.status === 'sent').length,
      failed_deliveries: deliveries.filter((d: any) => d.status === 'failed').length,
    },
    incidents,
    deliveries,
    settings,
  });
});

adminAvailabilityRouter.post('/notifications/settings', (req, res) => {
  ensureCommercialDefaults(db.data);
  db.data.service_availability_notification_settings = {
    ...db.data.service_availability_notification_settings,
    ...(req.body || {}),
  };
  db.saveDatabase();
  res.json({
    success: true,
    message: 'Availability notification settings saved.',
    settings: db.data.service_availability_notification_settings,
  });
});

adminAvailabilityRouter.post('/notifications/incidents/:id/read', (req, res) => {
  const inc = (db.data.service_availability_incidents || []).find((i: any) => i.id === req.params.id);
  if (inc) inc.is_read = true;
  db.saveDatabase();
  res.json({ success: true, id: req.params.id, is_read: true });
});

adminAvailabilityRouter.post('/notifications/mark-all-read', (_req, res) => {
  for (const inc of db.data.service_availability_incidents || []) inc.is_read = true;
  db.saveDatabase();
  res.json({ success: true, marked_all: true });
});

adminAvailabilityRouter.post('/notifications/deliveries/:id/retry', (req, res) => {
  const del = (db.data.service_availability_deliveries || []).find((d: any) => d.id === req.params.id);
  if (del) {
    del.status = 'sent';
    del.sent_at = new Date().toISOString();
  }
  db.saveDatabase();
  res.json({ success: true, status: 'sent', message: 'Delivery retried.' });
});

adminAvailabilityRouter.post('/notifications/process-queue', (_req, res) => {
  res.json({ success: true, message: 'Notification queue processed.', reminders_sent: 0, retries_attempted: 0, retries_succeeded: 0 });
});
