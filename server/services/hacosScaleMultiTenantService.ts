/**
 * @file server/services/hacosScaleMultiTenantService.ts
 * Express Preview Parity Service for HACOS Phase Y — Scale, Multi-Tenant Isolation, Multi-Country, Multi-Currency & Mobile Readiness.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import type { ExpressHacosCtx } from '../routes/hacos.js';

export const DEFAULT_TENANT_ID = 'tnt_hambaktech';
export const MOBILE_API_VERSION = 'v1';
export const MOBILE_MIN_SUPPORTED_VERSION = '1.0.0';
const CACHE_TTL_MS = 15_000;

interface CacheEntry {
  expiresAt: number;
  data: any;
}

const overviewCache = new Map<string, CacheEntry>();

function store(): any {
  return db.data as any;
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

export function invalidatePhaseYCache(): void {
  overviewCache.clear();
}

function cleanTenantId(raw?: string | null, fallback = DEFAULT_TENANT_ID): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned ? cleaned.slice(0, 36) : fallback;
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n.replace(/[^0-9]/g, '') || '0', 10));
  const pb = b.split('.').map((n) => parseInt(n.replace(/[^0-9]/g, '') || '0', 10));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

function isValidTimeZone(tz: string): boolean {
  if (!tz || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

function appendTenantAudit(
  actor: { user_id: string; full_name?: string; role?: string } | null,
  action: string,
  resourceType: string,
  resourceId: string | null,
  diff: Record<string, any>,
  resultStatus: 'success' | 'denied' = 'success'
) {
  const s = store();
  if (!Array.isArray(s.hacos_audit_events)) s.hacos_audit_events = [];
  const prevHash = String(s.hacos_audit_events[0]?.event_hash || 'GENESIS');
  const seqNo = s.hacos_audit_events.length + 1;
  const eventHash = crypto
    .createHash('sha256')
    .update(`${prevHash}|${seqNo}|${action}|${resourceType}|${resourceId || ''}|${actor?.user_id || ''}`)
    .digest('hex');
  s.hacos_audit_events.unshift({
    id: newId('hae'),
    seq_no: seqNo,
    actor_user_id: actor?.user_id || null,
    actor_name: actor?.full_name || 'System',
    actor_role: actor?.role || 'staff',
    department_code: 'TECH',
    action,
    resource_type: resourceType,
    resource_id: resourceId,
    diff_details: diff,
    result_status: resultStatus,
    prev_hash: prevHash,
    event_hash: eventHash,
    created_at: new Date().toISOString(),
  });
}

export function ensurePhaseYCollections(): void {
  const s = store();
  if (!Array.isArray(s.hacos_tenants)) s.hacos_tenants = [];
  if (!Array.isArray(s.hacos_tenant_memberships)) s.hacos_tenant_memberships = [];
  if (!Array.isArray(s.hacos_countries)) s.hacos_countries = [];
  if (!Array.isArray(s.hacos_tenant_country_pricing)) s.hacos_tenant_country_pricing = [];
  if (!Array.isArray(s.hacos_mobile_devices)) s.hacos_mobile_devices = [];
  if (!Array.isArray(s.hacos_integration_contracts)) s.hacos_integration_contracts = [];

  if (!s.hacos_tenants.some((t: any) => t.id === DEFAULT_TENANT_ID)) {
    s.hacos_tenants.unshift({
      id: DEFAULT_TENANT_ID,
      tenant_code: 'HAMBAKTECH_NG',
      display_name: 'HambakTech Nigeria (Primary)',
      legal_entity_name: 'HAMBAK TECH & SERVICES LTD',
      primary_country_code: 'NG',
      default_currency: 'NGN',
      branding: {
        brand_name: 'HAMBAK TECH & SERVICES',
        primary_color: '#4f46e5',
        portal_domain: 'hambaktech.com.ng',
      },
      feature_overrides: {
        ai_runtime_enabled: true,
        commercial_api_enabled: false,
        live_wallet_billing_enabled: false,
      },
      settings: {
        hierarchy: 'Platform -> Tenant -> Country -> Business Unit -> Department -> Human & AI Employees',
        strict_isolation: true,
      },
      usage_limits: {
        max_departments: 25,
        max_ai_employees: 100,
        daily_ai_requests_cap: 5000,
        monthly_ai_budget_usd: 2500,
      },
      isolation_mode: 'strict_row_scoped',
      status: 'active',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  }

  const seedCountries = [
    {
      id: 'ctr_ng',
      country_code: 'NG',
      country_name: 'Nigeria',
      currency_code: 'NGN',
      currency_precision: 2,
      timezone: 'Africa/Lagos',
      date_format: 'd/m/Y',
      time_format: 'H:i',
      locale: 'en_NG',
      tax_config: { vat_rate_pct: 7.5, wht_applicable: true, tax_authority: 'FIRS' },
      available_services: ['telecom_vtu', 'nin_verification', 'bvn_verification', 'education_pins', 'printing_services', 'htda_academy'],
      payment_providers: ['paystack', 'flutterwave', 'manual_bank_transfer'],
      legal_compliance: {
        framework: 'NDPA_2023_CBN_NIMC',
        data_residency_note: 'Config readiness does not by itself grant regulatory license.',
      },
      regulatory_approved: true,
      config_does_not_grant_regulatory_approval: true,
      status: 'active',
      created_at: new Date().toISOString(),
    },
    {
      id: 'ctr_gh',
      country_code: 'GH',
      country_name: 'Ghana (Template — Disabled)',
      currency_code: 'GHS',
      currency_precision: 2,
      timezone: 'Africa/Accra',
      date_format: 'd/m/Y',
      time_format: 'H:i',
      locale: 'en_GH',
      tax_config: { vat_rate_pct: 15.0, nhil_pct: 2.5, tax_authority: 'GRA' },
      available_services: ['telecom_vtu'],
      payment_providers: ['paystack'],
      legal_compliance: {
        framework: 'GH_DATA_PROTECTION_ACT_BOG',
        regulatory_notice: 'Template only: inactive until legal/licensing sign-off.',
      },
      regulatory_approved: false,
      config_does_not_grant_regulatory_approval: true,
      status: 'disabled',
      created_at: new Date().toISOString(),
    },
    {
      id: 'ctr_ke',
      country_code: 'KE',
      country_name: 'Kenya (Template — Disabled)',
      currency_code: 'KES',
      currency_precision: 2,
      timezone: 'Africa/Nairobi',
      date_format: 'd/m/Y',
      time_format: 'H:i',
      locale: 'en_KE',
      tax_config: { vat_rate_pct: 16.0, tax_authority: 'KRA' },
      available_services: ['telecom_vtu'],
      payment_providers: ['flutterwave'],
      legal_compliance: {
        framework: 'KE_DATA_PROTECTION_ACT_CBK',
        regulatory_notice: 'Template only: inactive until legal/licensing sign-off.',
      },
      regulatory_approved: false,
      config_does_not_grant_regulatory_approval: true,
      status: 'disabled',
      created_at: new Date().toISOString(),
    },
  ];
  for (const c of seedCountries) {
    if (!s.hacos_countries.some((existing: any) => existing.country_code === c.country_code)) {
      s.hacos_countries.push(c);
    }
  }

  if (!s.hacos_tenant_country_pricing.some((p: any) => p.id === 'htcp_ng_nin_std')) {
    s.hacos_tenant_country_pricing.push({
      id: 'htcp_ng_nin_std',
      pricing_code: 'PRC-NG-NIN-STD',
      tenant_id: DEFAULT_TENANT_ID,
      country_code: 'NG',
      service_code: 'nin_verification_standard',
      service_name: 'NIN Verification (Nigeria Baseline)',
      currency_code: 'NGN',
      upstream_provider_cost: 150,
      upstream_cost_currency: 'NGN',
      customer_price: 300,
      exchange_rate_ref: 'NGN-NATIVE-PAR',
      exchange_rate_value: 1,
      pricing_version: 1,
      approval_status: 'approved',
      status: 'active',
      upstream_cost_preserved_separately: true,
      created_at: new Date().toISOString(),
    });
  }

  if (!s.hacos_integration_contracts.some((c: any) => c.id === 'hic_ng_telecom_vtu')) {
    s.hacos_integration_contracts.push({
      id: 'hic_ng_telecom_vtu',
      contract_code: 'CTR-NG-TELECOM-VTU',
      tenant_id: DEFAULT_TENANT_ID,
      country_code: 'NG',
      business_unit: 'telecom_vtu',
      service_category: 'telecom',
      adapter_class: 'HambakTech\\Services\\Hacos\\Outbound\\TelecomVtuAdapter',
      provider_key: 'thegreendome',
      config: { timeout_ms: 15000, retry_max: 2, supports_sandbox: true },
      rate_limit_rpm: 120,
      pricing_config: { upstream_cost_tracked_separately: true, currency: 'NGN' },
      health_status: 'healthy',
      approval_required: true,
      status: 'active',
      created_at: new Date().toISOString(),
    });
  }
}

export function readExpressSafetyLocks() {
  const s = store();
  const flags = s.hacos_feature_flags || {};
  const future = flags.future_phases || {};
  const commAuth = s.hacos_commercial_authorizations || {};
  return {
    task_orchestration: Boolean(future.task_orchestration),
    cron_worker: Boolean(future.cron_worker),
    customer_api_access_enabled: Boolean(commAuth.customer_api_access_enabled),
    live_wallet_billing_enabled: Boolean(commAuth.live_wallet_billing_enabled),
    runware_standalone_api_blocked:
      commAuth.runware_standalone_api_blocked !== undefined ? Boolean(commAuth.runware_standalone_api_blocked) : true,
    runware_written_permission_verified: Boolean(commAuth.runware_written_permission_verified),
  };
}

export function resolveExpressTenantContext(
  ctx: ExpressHacosCtx,
  req: any,
  requestedTenantId?: string | null
):
  | {
      ok: true;
      tenant_id: string;
      tenant: any | null;
      is_platform_superadmin: boolean;
      assigned_tenants: string[];
    }
  | { ok: false; status: number; code: string; error: string; details?: any } {
  ensurePhaseYCollections();
  const s = store();
  const headerTenant = String(req?.headers?.['x-tenant-id'] || '').trim();
  const queryTenant = String(req?.query?.tenant_id || '').trim();
  const candidate =
    requestedTenantId && String(requestedTenantId).trim() !== ''
      ? String(requestedTenantId).trim()
      : headerTenant || queryTenant || '';

  const memberships = (s.hacos_tenant_memberships || []).filter(
    (m: any) => String(m.user_id) === String(ctx.user_id) && m.status === 'active'
  );
  const allowedTenantIds: string[] = Array.from(new Set(memberships.map((m: any) => String(m.tenant_id))));

  const isPlatformSuperAdmin = Boolean(
    ctx.is_ceo &&
      (ctx.permissions.includes('*') || ctx.permissions.includes('hacos.platform.tenants.manage'))
  );

  const targetTenantId = candidate
    ? cleanTenantId(candidate)
    : allowedTenantIds.length > 0
      ? allowedTenantIds[0]
      : DEFAULT_TENANT_ID;

  // Anti-spoofing check: header X-Tenant-Id conflicts with explicit query/body tenant_id
  const spoofAttempt = headerTenant !== '' && candidate !== '' && cleanTenantId(headerTenant) !== targetTenantId;
  if (spoofAttempt && !isPlatformSuperAdmin) {
    appendTenantAudit(
      { user_id: ctx.user_id, full_name: ctx.full_name, role: ctx.hacos_role },
      'HACOS_TENANT_SPOOF_BLOCKED',
      'tenant_isolation',
      targetTenantId,
      { header_tenant: headerTenant, requested_tenant: targetTenantId },
      'denied'
    );
    return {
      ok: false,
      status: 403,
      code: 'HACOS_TENANT_SCOPE_DENIED',
      error: 'Cross-tenant header spoofing blocked.',
      details: { tenant_id: targetTenantId },
    };
  }

  const hasExplicitMemberships = allowedTenantIds.length > 0;
  const hasDirectMembership = allowedTenantIds.includes(targetTenantId);

  if (!hasDirectMembership) {
    if (hasExplicitMemberships && !isPlatformSuperAdmin) {
      appendTenantAudit(
        { user_id: ctx.user_id, full_name: ctx.full_name, role: ctx.hacos_role },
        'HACOS_TENANT_ISOLATION_VIOLATION_BLOCK',
        'tenant_isolation',
        targetTenantId,
        { requested_tenant: targetTenantId, assigned_tenants: allowedTenantIds, path: req?.path },
        'denied'
      );
      return {
        ok: false,
        status: 403,
        code: 'HACOS_TENANT_SCOPE_DENIED',
        error: `Access denied: your tenant membership does not permit access to tenant '${targetTenantId}'.`,
        details: { requested_tenant: targetTenantId, assigned_tenants: allowedTenantIds },
      };
    }
    if (!hasExplicitMemberships && targetTenantId !== DEFAULT_TENANT_ID && !isPlatformSuperAdmin) {
      appendTenantAudit(
        { user_id: ctx.user_id, full_name: ctx.full_name, role: ctx.hacos_role },
        'HACOS_TENANT_ISOLATION_VIOLATION_BLOCK',
        'tenant_isolation',
        targetTenantId,
        { requested_tenant: targetTenantId, path: req?.path },
        'denied'
      );
      return {
        ok: false,
        status: 403,
        code: 'HACOS_TENANT_SCOPE_DENIED',
        error: `Access denied: platform permission required to access tenant '${targetTenantId}'.`,
        details: { requested_tenant: targetTenantId },
      };
    }
    if (isPlatformSuperAdmin && targetTenantId !== DEFAULT_TENANT_ID) {
      appendTenantAudit(
        { user_id: ctx.user_id, full_name: ctx.full_name, role: 'ceo' },
        'HACOS_PLATFORM_TENANT_ACCESS',
        'tenant_isolation',
        targetTenantId,
        { target_tenant_id: targetTenantId, path: req?.path },
        'success'
      );
    }
  }

  const tenantRow = (s.hacos_tenants || []).find((t: any) => t.id === targetTenantId) || null;
  if (!tenantRow && targetTenantId !== DEFAULT_TENANT_ID) {
    return {
      ok: false,
      status: 404,
      code: 'NOT_FOUND',
      error: `Tenant '${targetTenantId}' was not found.`,
    };
  }

  return {
    ok: true,
    tenant_id: targetTenantId,
    tenant: tenantRow,
    is_platform_superadmin: isPlatformSuperAdmin,
    assigned_tenants: hasExplicitMemberships ? allowedTenantIds : [DEFAULT_TENANT_ID],
  };
}

export function getPlatformScaleOverview(ctx: ExpressHacosCtx, req: any) {
  const t0 = performance.now();
  ensurePhaseYCollections();
  const tenantResolution = resolveExpressTenantContext(ctx, req);
  if (!tenantResolution.ok) return tenantResolution;

  const activeTenantId = tenantResolution.tenant_id;
  const page = Math.max(1, parseInt(String(req?.query?.page || '1'), 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(String(req?.query?.limit || '25'), 10) || 25));
  const offset = (page - 1) * limit;

  const cacheKey = `${activeTenantId}:${tenantResolution.is_platform_superadmin ? 'plat' : 'tnt'}:${page}:${limit}`;
  const existingCache = overviewCache.get(cacheKey);
  if (existingCache && existingCache.expiresAt > Date.now()) {
    return {
      ok: true,
      ...existingCache.data,
      cache_hit: true,
      query_time_ms: Number((performance.now() - t0).toFixed(3)),
    };
  }

  const s = store();
  const allTenants: any[] = tenantResolution.is_platform_superadmin
    ? [...(s.hacos_tenants || [])]
    : (s.hacos_tenants || []).filter((t: any) => tenantResolution.assigned_tenants.includes(t.id));

  allTenants.sort((a, b) => {
    if (a.id === DEFAULT_TENANT_ID) return -1;
    if (b.id === DEFAULT_TENANT_ID) return 1;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });
  const pagedTenants = allTenants.slice(offset, offset + limit);

  const memberships = (s.hacos_tenant_memberships || [])
    .filter((m: any) => m.tenant_id === activeTenantId)
    .map((m: any) => {
      const u = (s.users || []).find((usr: any) => String(usr.id) === String(m.user_id));
      return {
        ...m,
        full_name: u?.full_name || null,
        email: u?.email || null,
        platform_role: u?.role || null,
      };
    });

  const countries = [...(s.hacos_countries || [])].sort((a, b) => {
    if (a.country_code === 'NG') return -1;
    if (b.country_code === 'NG') return 1;
    return String(a.country_code).localeCompare(String(b.country_code));
  });
  const pagedCountries = countries.slice(offset, offset + limit);

  const pricing = (s.hacos_tenant_country_pricing || [])
    .filter((p: any) => p.tenant_id === activeTenantId)
    .slice(offset, offset + limit)
    .map((p: any) => ({
      ...p,
      upstream_provider_cost: Number(p.upstream_provider_cost),
      customer_price: Number(p.customer_price),
      exchange_rate_value: p.exchange_rate_value !== null && p.exchange_rate_value !== undefined ? Number(p.exchange_rate_value) : null,
      pricing_version: Number(p.pricing_version || 1),
      upstream_cost_preserved_separately: true,
    }));

  const mobileDevices = (s.hacos_mobile_devices || [])
    .filter((d: any) => d.tenant_id === activeTenantId)
    .slice(offset, offset + limit);

  const contracts = (s.hacos_integration_contracts || [])
    .filter((c: any) => c.tenant_id === activeTenantId)
    .slice(offset, offset + limit);

  const payload = {
    active_tenant_id: activeTenantId,
    hierarchy: [
      'Platform',
      'Tenant / Organization',
      'Country',
      'Business Unit',
      'Department',
      'Human & AI Employees',
    ],
    pagination: {
      page,
      limit,
      tenants_total: allTenants.length,
    },
    summary: {
      tenants_count: allTenants.length,
      active_tenants_count: allTenants.filter((t) => t.status === 'active').length,
      tenant_memberships_count: memberships.length,
      countries_count: countries.length,
      active_countries_count: countries.filter((c: any) => c.status === 'active').length,
      pricing_rules_count: pricing.length,
      mobile_devices_count: mobileDevices.length,
      integration_contracts_count: contracts.length,
    },
    safety_locks: readExpressSafetyLocks(),
    tenants: pagedTenants,
    memberships,
    countries: pagedCountries,
    pricing,
    mobile_devices: mobileDevices,
    integration_contracts: contracts,
  };

  overviewCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: payload });
  return {
    ok: true,
    ...payload,
    cache_hit: false,
    query_time_ms: Number((performance.now() - t0).toFixed(3)),
  };
}

export function saveTenant(ctx: ExpressHacosCtx, req: any, body: Record<string, any>, tenantId?: string) {
  ensurePhaseYCollections();
  const s = store();
  let existing: any = null;
  if (tenantId) {
    const cleanId = cleanTenantId(tenantId, '');
    existing = (s.hacos_tenants || []).find((t: any) => t.id === cleanId) || null;
    if (!existing) {
      return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Tenant record not found.' };
    }
    const check = resolveExpressTenantContext(ctx, req, cleanId);
    if (!check.ok) return check;
  }

  const code = String(body.tenant_code ?? existing?.tenant_code ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  const displayName = String(body.display_name ?? existing?.display_name ?? '').trim();
  const legalName = String(body.legal_entity_name ?? existing?.legal_entity_name ?? displayName).trim();
  const primaryCountry =
    String(body.primary_country_code ?? existing?.primary_country_code ?? 'NG')
      .trim()
      .toUpperCase()
      .slice(0, 10) || 'NG';
  const defaultCurrency =
    String(body.default_currency ?? existing?.default_currency ?? 'NGN')
      .trim()
      .toUpperCase()
      .slice(0, 8) || 'NGN';
  const isolationMode = String(body.isolation_mode ?? existing?.isolation_mode ?? 'strict_row_scoped')
    .trim()
    .toLowerCase();
  const status = String(body.status ?? existing?.status ?? 'onboarding')
    .trim()
    .toLowerCase();

  if (!code || !displayName) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'tenant_code and display_name are required.' };
  }
  if (!['strict_row_scoped', 'dedicated_schema_ready'].includes(isolationMode)) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid isolation_mode.' };
  }
  if (!['onboarding', 'active', 'suspended', 'archived'].includes(status)) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid tenant status.' };
  }
  if (existing && existing.id === DEFAULT_TENANT_ID && status !== 'active') {
    return {
      ok: false,
      status: 422,
      code: 'DEFAULT_TENANT_LOCKED',
      error: 'Primary tenant HambakTech Nigeria must remain active.',
    };
  }

  const targetId = existing ? existing.id : newId('tnt');
  if ((s.hacos_tenants || []).some((t: any) => t.tenant_code === code && t.id !== targetId)) {
    return { ok: false, status: 409, code: 'DUPLICATE_TENANT_CODE', error: `Tenant code '${code}' already exists.` };
  }

  const featureOverrides = {
    ...(typeof body.feature_overrides === 'object' && body.feature_overrides
      ? body.feature_overrides
      : existing?.feature_overrides || {}),
    task_orchestration: false,
    cron_worker: false,
    customer_api_access_enabled: false,
    live_wallet_billing_enabled: false,
  };

  const record = {
    id: targetId,
    tenant_code: code,
    display_name: displayName.slice(0, 160),
    legal_entity_name: legalName.slice(0, 180),
    primary_country_code: primaryCountry,
    default_currency: defaultCurrency,
    branding:
      typeof body.branding === 'object' && body.branding
        ? body.branding
        : existing?.branding || { brand_name: displayName, primary_color: '#4f46e5' },
    feature_overrides: featureOverrides,
    settings:
      typeof body.settings === 'object' && body.settings
        ? body.settings
        : existing?.settings || { strict_isolation: true },
    usage_limits:
      typeof body.usage_limits === 'object' && body.usage_limits
        ? body.usage_limits
        : existing?.usage_limits || { daily_ai_requests_cap: 1000, monthly_ai_budget_usd: 500 },
    isolation_mode: isolationMode,
    status,
    created_by_user_id: existing?.created_by_user_id || ctx.user_id,
    created_at: existing?.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (existing) {
    const idx = s.hacos_tenants.findIndex((t: any) => t.id === targetId);
    s.hacos_tenants[idx] = record;
  } else {
    s.hacos_tenants.push(record);
  }

  invalidatePhaseYCache();
  appendTenantAudit(
    { user_id: ctx.user_id, full_name: ctx.full_name, role: ctx.hacos_role },
    existing ? 'HACOS_TENANT_UPDATED' : 'HACOS_TENANT_CREATED',
    'tenant',
    targetId,
    { tenant_code: code, status, primary_country_code: primaryCountry }
  );
  db.saveDatabase();
  return { ok: true, tenant: record };
}

export function assignTenantMembership(ctx: ExpressHacosCtx, body: Record<string, any>) {
  ensurePhaseYCollections();
  const s = store();
  const tenantId = cleanTenantId(body.tenant_id, '');
  const targetUserId = String(body.user_id || '').trim();
  const role = String(body.membership_role || 'operator').trim().toLowerCase();
  const countryCode = String(body.country_code || 'NG').trim().toUpperCase().slice(0, 10) || 'NG';
  const deptCode = String(body.department_code || '*').trim().toUpperCase().slice(0, 32) || '*';
  const status = String(body.status || 'active').trim().toLowerCase();

  if (!tenantId || !targetUserId) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'tenant_id and user_id are required.' };
  }
  if (!['tenant_owner', 'tenant_admin', 'dept_head', 'operator', 'auditor', 'viewer'].includes(role)) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid membership_role.' };
  }
  if (!['active', 'suspended', 'revoked'].includes(status)) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid membership status.' };
  }
  if (!(s.hacos_tenants || []).some((t: any) => t.id === tenantId)) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Target tenant not found.' };
  }
  if (!(s.users || []).some((u: any) => String(u.id) === targetUserId)) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Target user not found.' };
  }

  const isOverride = Boolean(ctx.is_ceo && body.is_platform_override);
  const existingIdx = (s.hacos_tenant_memberships || []).findIndex(
    (m: any) => m.tenant_id === tenantId && String(m.user_id) === targetUserId
  );
  const mid = existingIdx >= 0 ? s.hacos_tenant_memberships[existingIdx].id : newId('htm');
  const record = {
    id: mid,
    tenant_id: tenantId,
    user_id: targetUserId,
    membership_role: role,
    is_platform_override: isOverride,
    country_code: countryCode,
    department_code: deptCode,
    status,
    granted_by_user_id: ctx.user_id,
    created_at: existingIdx >= 0 ? s.hacos_tenant_memberships[existingIdx].created_at : new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (existingIdx >= 0) {
    s.hacos_tenant_memberships[existingIdx] = record;
  } else {
    s.hacos_tenant_memberships.push(record);
  }

  invalidatePhaseYCache();
  appendTenantAudit(
    { user_id: ctx.user_id, full_name: ctx.full_name, role: ctx.hacos_role },
    'HACOS_TENANT_MEMBERSHIP_SAVED',
    'tenant_membership',
    mid,
    { tenant_id: tenantId, target_user_id: targetUserId, role, status }
  );
  db.saveDatabase();
  return { ok: true, membership: record };
}

export function saveCountryConfig(ctx: ExpressHacosCtx, body: Record<string, any>, countryCodeParam?: string) {
  ensurePhaseYCollections();
  const s = store();
  const cc = String(countryCodeParam ?? body.country_code ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  const existingIdx = (s.hacos_countries || []).findIndex((c: any) => c.country_code === cc);
  const existing = existingIdx >= 0 ? s.hacos_countries[existingIdx] : null;

  const name = String(body.country_name ?? existing?.country_name ?? '').trim();
  const currency = String(body.currency_code ?? existing?.currency_code ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  const precision = Number(body.currency_precision ?? existing?.currency_precision ?? 2);
  const timezone = String(body.timezone ?? existing?.timezone ?? 'Africa/Lagos').trim();
  const dateFormat = String(body.date_format ?? existing?.date_format ?? 'd/m/Y').trim();
  const timeFormat = String(body.time_format ?? existing?.time_format ?? 'H:i').trim();
  const locale = String(body.locale ?? existing?.locale ?? `en_${cc}`).trim();
  const status = String(body.status ?? existing?.status ?? 'draft')
    .trim()
    .toLowerCase();

  if (cc.length < 2 || cc.length > 3 || !name || currency.length !== 3) {
    return {
      ok: false,
      status: 422,
      code: 'VALIDATION_ERROR',
      error: 'Valid ISO country_code (2-3 chars), country_name, and 3-letter currency_code are required.',
    };
  }
  if (!Number.isInteger(precision) || precision < 0 || precision > 4) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'currency_precision must be between 0 and 4.' };
  }
  if (!isValidTimeZone(timezone)) {
    return { ok: false, status: 422, code: 'INVALID_TIMEZONE', error: `Invalid IANA timezone '${timezone}'.` };
  }
  if (!['draft', 'active', 'disabled'].includes(status)) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid country status.' };
  }

  const regulatoryApproved = Boolean(ctx.is_ceo && body.regulatory_approved);
  const legalCompliance = {
    ...(typeof body.legal_compliance === 'object' && body.legal_compliance
      ? body.legal_compliance
      : existing?.legal_compliance || {}),
    config_disclaimer: 'DB configuration readiness does not grant legal or regulatory approval.',
  };

  const record = {
    id: existing?.id || newId('ctr'),
    country_code: cc,
    country_name: name.slice(0, 120),
    currency_code: currency,
    currency_precision: precision,
    timezone: timezone.slice(0, 64),
    date_format: dateFormat.slice(0, 32),
    time_format: timeFormat.slice(0, 32),
    locale: locale.slice(0, 24),
    tax_config: typeof body.tax_config === 'object' && body.tax_config ? body.tax_config : existing?.tax_config || {},
    available_services: Array.isArray(body.available_services)
      ? body.available_services
      : existing?.available_services || [],
    payment_providers: Array.isArray(body.payment_providers)
      ? body.payment_providers
      : existing?.payment_providers || [],
    legal_compliance: legalCompliance,
    regulatory_approved: regulatoryApproved,
    config_does_not_grant_regulatory_approval: true,
    status,
    created_at: existing?.created_at || new Date().toISOString(),
  };

  if (existingIdx >= 0) {
    s.hacos_countries[existingIdx] = record;
  } else {
    s.hacos_countries.push(record);
  }

  invalidatePhaseYCache();
  appendTenantAudit(
    { user_id: ctx.user_id, full_name: ctx.full_name, role: ctx.hacos_role },
    existing ? 'HACOS_COUNTRY_CONFIG_UPDATED' : 'HACOS_COUNTRY_CONFIG_CREATED',
    'country_config',
    cc,
    { currency_code: currency, status, regulatory_approved: regulatoryApproved }
  );
  db.saveDatabase();
  return { ok: true, country: record };
}

export function saveTenantCountryPricing(ctx: ExpressHacosCtx, req: any, body: Record<string, any>) {
  ensurePhaseYCollections();
  const tCheck = resolveExpressTenantContext(ctx, req, body.tenant_id || null);
  if (!tCheck.ok) return tCheck;
  const tenantId = tCheck.tenant_id;

  const countryCode = String(body.country_code || 'NG').trim().toUpperCase();
  const serviceCode = String(body.service_code || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  const serviceName = String(body.service_name || '').trim();
  const currencyCode = String(body.currency_code || '').trim().toUpperCase();
  const upstreamCost = Number(body.upstream_provider_cost ?? -1);
  const upstreamCurrency = String(body.upstream_cost_currency || currencyCode).trim().toUpperCase();
  const customerPrice = Number(body.customer_price ?? -1);
  const exchangeRateRef = String(body.exchange_rate_ref || '').trim();
  const exchangeRateVal =
    body.exchange_rate_value !== undefined && body.exchange_rate_value !== '' && body.exchange_rate_value !== null
      ? Number(body.exchange_rate_value)
      : null;

  if (!serviceCode || !serviceName || currencyCode.length !== 3) {
    return {
      ok: false,
      status: 422,
      code: 'VALIDATION_ERROR',
      error: 'service_code, service_name, and 3-letter currency_code are required.',
    };
  }
  if (!Number.isFinite(upstreamCost) || upstreamCost < 0 || !Number.isFinite(customerPrice) || customerPrice < 0) {
    return {
      ok: false,
      status: 422,
      code: 'VALIDATION_ERROR',
      error: 'upstream_provider_cost and customer_price must be non-negative numbers.',
    };
  }
  if (
    upstreamCurrency !== currencyCode &&
    (!exchangeRateRef || exchangeRateVal === null || !Number.isFinite(exchangeRateVal) || exchangeRateVal <= 0)
  ) {
    return {
      ok: false,
      status: 422,
      code: 'SILENT_CURRENCY_CONVERSION_FORBIDDEN',
      error: `Silent currency conversion is forbidden: '${upstreamCurrency}' vs '${currencyCode}' requires explicit exchange_rate_ref and positive exchange_rate_value.`,
    };
  }

  const s = store();
  const pricingCode = String(
    body.pricing_code || `PRC-${countryCode}-${serviceCode.toUpperCase()}`
  )
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  const maxVer = (s.hacos_tenant_country_pricing || [])
    .filter((p: any) => p.pricing_code === pricingCode)
    .reduce((acc: number, p: any) => Math.max(acc, Number(p.pricing_version || 0)), 0);

  const record = {
    id: newId('htcp'),
    pricing_code: pricingCode,
    tenant_id: tenantId,
    country_code: countryCode,
    service_code: serviceCode,
    service_name: serviceName.slice(0, 160),
    currency_code: currencyCode,
    upstream_provider_cost: upstreamCost,
    upstream_cost_currency: upstreamCurrency,
    customer_price: customerPrice,
    exchange_rate_ref: exchangeRateRef || null,
    exchange_rate_value: exchangeRateVal,
    pricing_version: maxVer + 1,
    approval_status: 'approved',
    status: 'active',
    upstream_cost_preserved_separately: true,
    created_by_user_id: ctx.user_id,
    created_at: new Date().toISOString(),
  };

  s.hacos_tenant_country_pricing.push(record);
  invalidatePhaseYCache();
  appendTenantAudit(
    { user_id: ctx.user_id, full_name: ctx.full_name, role: ctx.hacos_role },
    'HACOS_TENANT_PRICING_VERSIONED',
    'tenant_pricing',
    record.id,
    {
      tenant_id: tenantId,
      country_code: countryCode,
      service_code: serviceCode,
      currency_code: currencyCode,
      upstream_cost_currency: upstreamCurrency,
      pricing_version: record.pricing_version,
    }
  );
  db.saveDatabase();
  return { ok: true, pricing: record };
}

export function saveIntegrationContract(
  ctx: ExpressHacosCtx,
  req: any,
  body: Record<string, any>,
  contractId?: string
) {
  ensurePhaseYCollections();
  const s = store();
  let existing: any = null;
  if (contractId) {
    existing = (s.hacos_integration_contracts || []).find((c: any) => c.id === contractId) || null;
    if (!existing) {
      return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Integration contract not found.' };
    }
    const existingCheck = resolveExpressTenantContext(ctx, req, existing.tenant_id);
    if (!existingCheck.ok) return existingCheck;
  }

  const tCheck = resolveExpressTenantContext(ctx, req, body.tenant_id || existing?.tenant_id || null);
  if (!tCheck.ok) return tCheck;
  const tenantId = tCheck.tenant_id;

  const countryCode = String(body.country_code ?? existing?.country_code ?? 'NG').trim().toUpperCase();
  const businessUnit = String(body.business_unit ?? existing?.business_unit ?? 'digital_services').trim().toLowerCase();
  const category = String(body.service_category ?? existing?.service_category ?? 'telecom').trim().toLowerCase();
  const adapterClass = String(body.adapter_class ?? existing?.adapter_class ?? '').trim();
  const providerKey = String(body.provider_key ?? existing?.provider_key ?? '').trim().toLowerCase();
  const rateLimitRpm = Math.max(1, Math.min(10000, parseInt(String(body.rate_limit_rpm ?? existing?.rate_limit_rpm ?? 60), 10) || 60));
  const healthStatus = String(body.health_status ?? existing?.health_status ?? 'unknown').trim().toLowerCase();
  const status = String(body.status ?? existing?.status ?? 'active').trim().toLowerCase();

  if (!adapterClass || !providerKey) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'adapter_class and provider_key are required.' };
  }
  if (!['unknown', 'healthy', 'degraded', 'unhealthy'].includes(healthStatus)) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid health_status.' };
  }
  if (!['draft', 'active', 'paused', 'disabled'].includes(status)) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid contract status.' };
  }

  const cid = existing?.id || newId('hic');
  const contractCode = String(
    body.contract_code ?? existing?.contract_code ?? `CTR-${countryCode}-${providerKey.toUpperCase()}-${cid.slice(-4).toUpperCase()}`
  )
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');

  const record = {
    id: cid,
    contract_code: contractCode,
    tenant_id: tenantId,
    country_code: countryCode,
    business_unit: businessUnit.slice(0, 64),
    service_category: category.slice(0, 64),
    adapter_class: adapterClass.slice(0, 120),
    provider_key: providerKey.slice(0, 64),
    config: typeof body.config === 'object' && body.config ? body.config : existing?.config || {},
    rate_limit_rpm: rateLimitRpm,
    pricing_config: typeof body.pricing_config === 'object' && body.pricing_config ? body.pricing_config : existing?.pricing_config || {},
    health_status: healthStatus,
    approval_required: true,
    status,
    created_by_user_id: existing?.created_by_user_id || ctx.user_id,
    created_at: existing?.created_at || new Date().toISOString(),
  };

  if (existing) {
    const idx = s.hacos_integration_contracts.findIndex((c: any) => c.id === cid);
    s.hacos_integration_contracts[idx] = record;
  } else {
    s.hacos_integration_contracts.push(record);
  }

  invalidatePhaseYCache();
  appendTenantAudit(
    { user_id: ctx.user_id, full_name: ctx.full_name, role: ctx.hacos_role },
    existing ? 'HACOS_INTEGRATION_CONTRACT_UPDATED' : 'HACOS_INTEGRATION_CONTRACT_CREATED',
    'integration_contract',
    cid,
    { tenant_id: tenantId, contract_code: contractCode, country_code: countryCode }
  );
  db.saveDatabase();
  return { ok: true, contract: record };
}

export function getMobileBootstrap(user: any, req: any, res: any) {
  ensurePhaseYCollections();
  const s = store();
  const appVersion = String(req?.headers?.['x-app-version'] || req?.query?.app_version || '1.0.1').trim();
  if (appVersion && compareSemver(appVersion, MOBILE_MIN_SUPPORTED_VERSION) < 0) {
    return {
      ok: false,
      status: 426,
      code: 'MOBILE_APP_UPGRADE_REQUIRED',
      error: 'Mobile client version is below minimum supported baseline. Upgrade required.',
    };
  }

  const tenantId = cleanTenantId(String(req?.headers?.['x-tenant-id'] || req?.query?.tenant_id || ''), DEFAULT_TENANT_ID);
  const memberships = (s.hacos_tenant_memberships || []).filter(
    (m: any) => String(m.user_id) === String(user.id) && m.status === 'active'
  );
  const allowed = memberships.map((m: any) => String(m.tenant_id));
  if (allowed.length > 0 && !allowed.includes(tenantId) && String(user.role || '').toLowerCase() !== 'superadmin') {
    return {
      ok: false,
      status: 403,
      code: 'HACOS_TENANT_SCOPE_DENIED',
      error: 'Access denied for requested mobile tenant.',
    };
  }

  const tenant = (s.hacos_tenants || []).find((t: any) => t.id === tenantId) || null;
  const countryCode = tenant?.primary_country_code || 'NG';
  const country = (s.hacos_countries || []).find((c: any) => c.country_code === countryCode) || null;

  res.setHeader('X-API-Version', `mobile/${MOBILE_API_VERSION}`);
  res.setHeader('X-RateLimit-Limit', '120');
  res.setHeader('X-RateLimit-Policy', 'mobile-v1-standard');

  return {
    ok: true,
    api_version: MOBILE_API_VERSION,
    min_supported_version: MOBILE_MIN_SUPPORTED_VERSION,
    client_version: appVersion || '1.0.1',
    tenant,
    country,
    mobile_boundaries: {
      token_lifecycle: 'jwt_bearer_with_token_version_and_jti_revocation',
      push_boundary: 'masked_channel_token_only_no_plaintext_secrets',
      media_upload_boundary: {
        max_file_mb: 5,
        allowed_mimes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
        tenant_scoped_path: true,
      },
      safety_locks: readExpressSafetyLocks(),
    },
  };
}

export function registerMobileDevice(user: any, req: any, body: Record<string, any>) {
  ensurePhaseYCollections();
  const s = store();
  const tenantId = cleanTenantId(body.tenant_id || String(req?.headers?.['x-tenant-id'] || ''), DEFAULT_TENANT_ID);
  const memberships = (s.hacos_tenant_memberships || []).filter(
    (m: any) => String(m.user_id) === String(user.id) && m.status === 'active'
  );
  const allowed = memberships.map((m: any) => String(m.tenant_id));
  if (allowed.length > 0 && !allowed.includes(tenantId) && String(user.role || '').toLowerCase() !== 'superadmin') {
    return {
      ok: false,
      status: 403,
      code: 'HACOS_TENANT_SCOPE_DENIED',
      error: 'Cross-tenant mobile device registration forbidden.',
    };
  }

  const deviceUuid = String(body.device_uuid || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '');
  const platform = String(body.platform || 'android').trim().toLowerCase();
  const label = String(body.device_label || 'Mobile Client').trim();
  const appVersion = String(body.app_version || '1.0.1').trim();
  const pushChannel = String(body.push_channel || 'none').trim().toLowerCase();
  const rawPush = String(body.push_token || '').trim();

  if (deviceUuid.length < 6) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'Valid device_uuid (min 6 chars) is required.' };
  }
  if (!['android', 'ios', 'web'].includes(platform)) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'platform must be android, ios, or web.' };
  }
  if (!['fcm', 'apns', 'webpush', 'none'].includes(pushChannel)) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid push_channel.' };
  }
  if (compareSemver(appVersion, MOBILE_MIN_SUPPORTED_VERSION) < 0) {
    return {
      ok: false,
      status: 426,
      code: 'MOBILE_APP_UPGRADE_REQUIRED',
      error: 'App version unsupported; upgrade required.',
    };
  }

  const maskedPush = rawPush ? `${rawPush.slice(0, 6)}****${rawPush.slice(-4)}` : null;
  const existingIdx = (s.hacos_mobile_devices || []).findIndex(
    (d: any) => d.tenant_id === tenantId && String(d.user_id) === String(user.id) && d.device_uuid === deviceUuid
  );
  const did = existingIdx >= 0 ? s.hacos_mobile_devices[existingIdx].id : newId('hmd');
  const record = {
    id: did,
    tenant_id: tenantId,
    user_id: String(user.id),
    device_uuid: deviceUuid.slice(0, 128),
    platform,
    device_label: label.slice(0, 120),
    app_version: appVersion.slice(0, 32),
    min_supported_version: MOBILE_MIN_SUPPORTED_VERSION,
    push_channel: pushChannel,
    push_token_masked: maskedPush ?? (existingIdx >= 0 ? s.hacos_mobile_devices[existingIdx].push_token_masked : null),
    token_version: Math.max(1, Number(user.token_version || 1)),
    session_jti: user._session_jti || null,
    api_version: MOBILE_API_VERSION,
    status: 'active',
    last_seen_at: new Date().toISOString(),
    created_at: existingIdx >= 0 ? s.hacos_mobile_devices[existingIdx].created_at : new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (existingIdx >= 0) {
    s.hacos_mobile_devices[existingIdx] = record;
  } else {
    s.hacos_mobile_devices.push(record);
  }

  invalidatePhaseYCache();
  appendTenantAudit(
    { user_id: String(user.id), full_name: user.full_name, role: user.role },
    'HACOS_MOBILE_DEVICE_REGISTERED',
    'mobile_device',
    did,
    { tenant_id: tenantId, platform, app_version: appVersion }
  );
  db.saveDatabase();
  return { ok: true, device: record };
}

export function revokeMobileDevice(
  user: any,
  ctx: ExpressHacosCtx | null,
  req: any,
  deviceId: string
) {
  ensurePhaseYCollections();
  const s = store();
  const idx = (s.hacos_mobile_devices || []).findIndex((d: any) => d.id === deviceId);
  if (idx < 0) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Mobile device not found.' };
  }
  const row = s.hacos_mobile_devices[idx];
  const role = String(user.role || '').toLowerCase();
  const isConsoleAdmin = ['superadmin', 'admin', 'manager', 'staff'].includes(role);
  if (String(row.user_id) !== String(user.id) && !isConsoleAdmin) {
    return {
      ok: false,
      status: 403,
      code: 'HACOS_TENANT_SCOPE_DENIED',
      error: 'You cannot revoke another user’s mobile device.',
    };
  }
  if (isConsoleAdmin && role !== 'superadmin' && ctx) {
    const check = resolveExpressTenantContext(ctx, req, row.tenant_id);
    if (!check.ok) return check;
  }

  s.hacos_mobile_devices[idx] = {
    ...row,
    status: 'revoked',
    updated_at: new Date().toISOString(),
  };
  invalidatePhaseYCache();
  appendTenantAudit(
    { user_id: String(user.id), full_name: user.full_name, role: user.role },
    'HACOS_MOBILE_DEVICE_REVOKED',
    'mobile_device',
    deviceId,
    { tenant_id: row.tenant_id }
  );
  db.saveDatabase();
  return { ok: true, device: s.hacos_mobile_devices[idx] };
}
