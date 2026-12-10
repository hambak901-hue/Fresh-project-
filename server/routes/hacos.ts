/**
 * @file server/routes/hacos.ts
 * Express preview routes for `/api/v1/hacos/*` AI Provider Gateway, Model Registry,
 * Policies, and HACOS Admin Workspace compatibility.
 */

import { Router } from 'express';
import crypto from 'crypto';
import { db } from '../db/database.js';
import { parseToken } from './auth.js';
import {
  assertSafeProviderUrl,
  encryptProviderSecret,
  fingerprintSecret,
  maskSecret,
} from '../services/aiGateway/cryptoAndSsrf.js';
import { listAdapterCapabilities, resolveAdapter } from '../services/aiGateway/providerAdapters.js';
import {
  executeGatewayRequest,
  inspectRoutingPlan,
  pollGatewayTask,
  resolveModelChain,
  resolveProviderSecret,
} from '../services/aiGateway/gateway.js';
import type {
  AiModelRecord,
  AiProviderRecord,
  AiRoutingRuleRecord,
  BudgetAlertRecord,
  BudgetRecord,
} from '../services/aiGateway/types.js';

export const hacosRouter = Router();

const CONSOLE_ROLES = new Set(['admin', 'superadmin', 'manager', 'staff', 'support']);

function requireHacosConsole(req: any, res: any) {
  const session = parseToken(req.headers?.authorization);
  if (!session) {
    res.status(401).json({ success: false, error: 'Authentication required.' });
    return null;
  }
  const user = db.findUserById(session.userId);
  if (!user || user.status !== 'active') {
    res.status(401).json({ success: false, error: 'User account not found or inactive.' });
    return null;
  }
  if (!CONSOLE_ROLES.has(String(user.role || '').toLowerCase())) {
    res.status(403).json({ success: false, error: 'HACOS console access restricted to authorized staff/admins.' });
    return null;
  }
  return { user, session };
}

function toSafeProvider(p: AiProviderRecord) {
  const c = (db.data.hacos_provider_circuits || {})[p.id] || {};
  const safe: any = { ...p };
  safe.has_api_key = Boolean(p.api_key_encrypted);
  safe.circuit_state = c.circuit_state || 'closed';
  safe.consecutive_failures = Number(c.consecutive_failures || 0);
  safe.last_latency_ms = Number(c.last_latency_ms || 0);
  safe.total_requests = Number(c.total_requests || 0);
  safe.total_failures = Number(c.total_failures || 0);
  delete safe.api_key_encrypted;
  return safe;
}

const DEFAULT_DEPARTMENTS = [
  { id: 'dept_exec', dept_code: 'EXEC', name: 'Executive & Strategy', reporting_line: 'CEO', status: 'active', is_independent_oversight: false },
  { id: 'dept_fin', dept_code: 'FIN', name: 'Finance & Reconciliation', reporting_line: 'Chief of Staff', status: 'active', is_independent_oversight: false },
  { id: 'dept_ops', dept_code: 'OPS', name: 'Service Operations', reporting_line: 'Chief of Staff', status: 'active', is_independent_oversight: false },
  { id: 'dept_cs', dept_code: 'CS', name: 'Customer Support', reporting_line: 'Chief of Staff', status: 'active', is_independent_oversight: false },
  { id: 'dept_tech', dept_code: 'TECH', name: 'Technology & Infrastructure', reporting_line: 'Chief of Staff', status: 'active', is_independent_oversight: false },
  { id: 'dept_mkt', dept_code: 'MKT', name: 'Marketing & Growth', reporting_line: 'Chief of Staff', status: 'active', is_independent_oversight: false },
  { id: 'dept_comp', dept_code: 'COMP', name: 'Compliance & Risk', reporting_line: 'CEO', status: 'active', is_independent_oversight: true },
];

hacosRouter.get('/access-context', (req, res) => {
  const auth = requireHacosConsole(req, res);
  if (!auth) return;
  const roleLower = String(auth.user.role || '').toLowerCase();
  const isCeo = roleLower === 'superadmin';
  const isAdmin = roleLower === 'superadmin' || roleLower === 'admin';
  const isReadOnly = roleLower === 'support';
  const canManage = isAdmin || roleLower === 'manager';
  return res.json({
    success: true,
    actor: {
      user_id: auth.user.id,
      email: auth.user.email,
      full_name: auth.user.full_name,
      platform_role: auth.user.role,
      hacos_role: isCeo ? 'ceo' : isAdmin ? 'admin' : roleLower === 'manager' ? 'manager' : 'auditor',
      role: auth.user.role,
      is_ceo: isCeo,
      is_primary_superadmin: isCeo,
      ceo_country_scope: 'GLOBAL',
      is_chief_of_staff: false,
      is_auditor: isReadOnly,
      is_read_only: isReadOnly,
      is_department_scoped: false,
      scoped_departments: [],
      scoped_countries: ['NG'],
      country_scope: 'NG',
      permissions: isAdmin
        ? ['*']
        : canManage
          ? [
              'hacos',
              'hacos.overview.view',
              'hacos.organization.view',
              'hacos.ai_employees.view',
              'hacos.ai_employees.manage',
              'hacos.providers.manage',
              'hacos.models.view',
              'hacos.models.manage',
              'hacos.tools.view',
              'hacos.approvals.view',
              'hacos.budgets.view',
              'hacos.budgets.manage',
              'hacos.usage.view',
              'hacos.audit.read',
            ]
          : [
              'hacos',
              'hacos.overview.view',
              'hacos.organization.view',
              'hacos.ai_employees.view',
              'hacos.models.view',
              'hacos.tools.view',
              'hacos.approvals.view',
              'hacos.budgets.view',
              'hacos.usage.view',
              'hacos.audit.read',
            ],
      denied_permissions: [],
    },
    capabilities: {
      can_view_overview: true,
      can_view_organization: true,
      can_manage_org: isAdmin,
      can_manage_employees: isAdmin,
      can_view_identity: isAdmin,
      can_manage_roles: isAdmin,
      can_manage_permissions: isAdmin,
      can_manage_sessions: isAdmin,
      can_view_ai_employees: true,
      can_manage_ai_employees: canManage,
      can_manage_providers: canManage,
      can_view_models: true,
      can_manage_models: canManage,
      can_view_tools: true,
      can_manage_tools: canManage,
      can_execute_tools: canManage,
      can_view_approvals: true,
      can_decide_approvals: isAdmin,
      can_view_budgets: true,
      can_manage_budgets: canManage,
      can_view_usage: true,
      can_view_settings: isAdmin,
      can_read_audit: true,
      can_manage_ceo_governance: isCeo,
      can_manage_ceo_appointments: isCeo,
    },
    feature_flags: {
      hacos_master_enabled: true,
      phase: 'Phase G - AI Model Management & Routing',
      subsections: {
        overview: true, organization: true, identity: true, ai_employees: true,
        ai_providers: true, ai_tools: true, approvals: true, budgets_usage: true,
        settings: true, audit_preview: true,
      },
      future_phases: {
        ai_employee_runtime: true,
        ai_provider_gateway: true,
        model_registry: true,
        approval_workflows: true,
        knowledge_rag: false,
        task_orchestration: false,
        cron_worker: false,
      },
      governance_locks: {
        ceo_override_protection: true,
        chief_of_staff_ceo_bypass_blocked: true,
        ai_actor_login_forbidden: true,
        ai_shell_execution_forbidden: true,
        ai_direct_wallet_write_forbidden: true,
        strict_server_rbac_enforcement: true,
      },
    },
  });
});

hacosRouter.get('/organization', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  return res.json({ success: true, departments: DEFAULT_DEPARTMENTS, scopes: [] });
});

hacosRouter.get('/overview', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  return res.json({
    success: true,
    summary: {
      departments_active: DEFAULT_DEPARTMENTS.length,
      providers_count: (db.data.hacos_providers || []).length,
      models_count: (db.data.hacos_models || []).length,
      gateway_jobs_count: (db.data.hacos_gateway_jobs || []).length,
    },
  });
});

hacosRouter.get('/providers', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const providers = ((db.data.hacos_providers || []) as AiProviderRecord[]).map(toSafeProvider);
  return res.json({ success: true, providers });
});

function handleSaveProvider(req: any, res: any) {
  const auth = requireHacosConsole(req, res);
  if (!auth) return;
  const providerId = req.params.id ? String(req.params.id).trim() : null;
  const body = req.body || {};

  const providerCode = String(body.provider_code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const displayName = String(body.display_name || '').trim().slice(0, 120);
  const vendorType = String(body.vendor_type || 'openai_compatible').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'custom_http';
  const baseUrl = String(body.base_url || '').trim();
  const authMode = String(body.auth_mode || 'bearer').trim().toLowerCase() as AiProviderRecord['auth_mode'];
  const authHeaderName = String(body.auth_header_name || 'Authorization').trim().slice(0, 64);
  const apiKeyPlain = String(body.api_key || '').trim();
  const rpmLimit = Math.max(1, Math.min(10000, Number(body.rpm_limit ?? 60)));
  const tpmLimit = Math.max(1000, Math.min(10_000_000, Number(body.tpm_limit ?? 120000)));
  const timeoutSec = Math.max(5, Math.min(120, Number(body.timeout_sec ?? 30)));
  const retention = String(body.data_retention_policy || 'Zero training retention').trim().slice(0, 160);
  const status = String(body.status || 'active').trim().toLowerCase() as AiProviderRecord['status'];
  const modalities = Array.isArray(body.modalities)
    ? body.modalities.map((m: any) => String(m).trim().toLowerCase()).filter(Boolean)
    : [];

  if (!providerCode || !displayName || !baseUrl) {
    return res.status(422).json({ success: false, error: 'provider_code, display_name, and base_url are required.' });
  }
  if (!['bearer', 'header_key', 'query_key', 'none'].includes(authMode)) {
    return res.status(422).json({ success: false, error: 'auth_mode must be bearer, header_key, query_key, or none.' });
  }
  if (!['active', 'paused', 'disabled'].includes(status)) {
    return res.status(422).json({ success: false, error: 'status must be active, paused, or disabled.' });
  }
  try {
    assertSafeProviderUrl(baseUrl);
  } catch (e: any) {
    return res.status(422).json({ success: false, error: e.message || 'Blocked SSRF URL.' });
  }

  if (!Array.isArray(db.data.hacos_providers)) db.data.hacos_providers = [];
  const providers = db.data.hacos_providers as AiProviderRecord[];
  let existing = providerId ? providers.find((p) => p.id === providerId) : undefined;
  if (providerId && !existing) {
    return res.status(404).json({ success: false, error: 'AI Provider not found.' });
  }
  const targetId = existing ? existing.id : `prv_${crypto.randomBytes(6).toString('hex')}`;
  if (providers.some((p) => p.provider_code === providerCode && p.id !== targetId)) {
    return res.status(409).json({ success: false, error: `Provider code '${providerCode}' already exists.` });
  }

  let encrypted = existing?.api_key_encrypted ?? null;
  let keyVersion = existing?.key_version ?? 1;
  let fingerprint = existing?.key_fingerprint ?? null;
  let masked = existing?.secret_masked ?? null;
  if (apiKeyPlain) {
    keyVersion = existing ? keyVersion + 1 : 1;
    encrypted = encryptProviderSecret(apiKeyPlain, keyVersion);
    fingerprint = fingerprintSecret(apiKeyPlain);
    masked = maskSecret(apiKeyPlain);
  }

  const now = new Date().toISOString();
  const record: AiProviderRecord = {
    id: targetId,
    provider_code: providerCode,
    display_name: displayName,
    vendor_type: vendorType,
    base_url: baseUrl,
    auth_mode: authMode,
    auth_header_name: authHeaderName,
    api_key_encrypted: encrypted,
    key_version: keyVersion,
    key_fingerprint: fingerprint,
    secret_masked: masked,
    modalities,
    rpm_limit: rpmLimit,
    tpm_limit: tpmLimit,
    timeout_sec: timeoutSec,
    data_retention_policy: retention,
    health_status: existing?.health_status || 'unknown',
    last_health_check_at: existing?.last_health_check_at || null,
    last_health_message: existing?.last_health_message || null,
    status,
    created_at: existing?.created_at || now,
    updated_at: now,
  };

  if (existing) {
    Object.assign(existing, record);
  } else {
    providers.push(record);
  }
  db.saveDatabase();
  db.logAudit(existing ? 'HACOS_AI_PROVIDER_UPDATED' : 'HACOS_AI_PROVIDER_CREATED', { provider_code: providerCode, vendor_type: vendorType }, auth.user.id, auth.user.email);

  return res.status(existing ? 200 : 201).json({ success: true, provider: toSafeProvider(record) });
}

hacosRouter.post('/providers', handleSaveProvider);
hacosRouter.put('/providers/:id', handleSaveProvider);

hacosRouter.post('/providers/:id/health-test', async (req, res) => {
  const auth = requireHacosConsole(req, res);
  if (!auth) return;
  const providers = (db.data.hacos_providers || []) as AiProviderRecord[];
  const provider = providers.find((p) => p.id === req.params.id);
  if (!provider) return res.status(404).json({ success: false, error: 'AI Provider not found.' });
  try {
    assertSafeProviderUrl(provider.base_url);
  } catch (e: any) {
    return res.status(422).json({ success: false, error: e.message });
  }
  const adapter = resolveAdapter(provider.vendor_type);
  const secret = resolveProviderSecret(provider);
  const probe = await adapter.healthCheck(provider, secret);
  provider.health_status = probe.health_status;
  provider.last_health_check_at = new Date().toISOString();
  provider.last_health_message = probe.message.slice(0, 250);
  db.saveDatabase();
  return res.json({ success: true, provider: toSafeProvider(provider), ...probe });
});

hacosRouter.get('/models', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const cat = String(req.query.category || '').toLowerCase();
  const pid = String(req.query.provider_id || '');
  const providers = (db.data.hacos_providers || []) as AiProviderRecord[];
  let models = (db.data.hacos_models || []) as AiModelRecord[];
  if (cat) models = models.filter((m) => m.category === cat);
  if (pid) models = models.filter((m) => m.provider_id === pid);
  const enriched = models.map((m) => {
    const p = providers.find((pr) => pr.id === m.provider_id);
    return {
      ...m,
      input_modalities: m.input_modalities || [],
      output_modalities: m.output_modalities || [],
      health_status: m.health_status || 'unknown',
      consecutive_failures: m.consecutive_failures || 0,
      avg_latency_ms: m.avg_latency_ms || 0,
      total_requests: m.total_requests || 0,
      total_failures: m.total_failures || 0,
      pricing_verified: Boolean(m.pricing_verified),
      provider_code: p?.provider_code,
      provider_name: p?.display_name,
      provider_status: p?.status,
    };
  });
  return res.json({ success: true, models: enriched });
});

function handleSaveModel(req: any, res: any) {
  if (!requireHacosConsole(req, res)) return;
  const modelId = req.params.id ? String(req.params.id).trim() : null;
  const body = req.body || {};
  const providerId = String(body.provider_id || '').trim();
  const providerModelId = String(body.provider_model_id || '').trim().slice(0, 120);
  const displayName = String(body.display_name || '').trim().slice(0, 150);
  const category = String(body.category || 'text').trim().toLowerCase() as AiModelRecord['category'];

  if (!providerId || !providerModelId || !displayName) {
    return res.status(422).json({ success: false, error: 'provider_id, provider_model_id, and display_name are required.' });
  }
  if (!['text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal'].includes(category)) {
    return res.status(422).json({ success: false, error: 'Invalid model category.' });
  }
  const providers = (db.data.hacos_providers || []) as AiProviderRecord[];
  if (!providers.some((p) => p.id === providerId)) {
    return res.status(404).json({ success: false, error: 'Selected AI Provider does not exist.' });
  }

  if (!Array.isArray(db.data.hacos_models)) db.data.hacos_models = [];
  const models = db.data.hacos_models as AiModelRecord[];
  const existing = modelId ? models.find((m) => m.id === modelId) : undefined;
  if (modelId && !existing) return res.status(404).json({ success: false, error: 'AI Model not found.' });
  const targetId = existing ? existing.id : `mdl_${crypto.randomBytes(6).toString('hex')}`;
  if (models.some((m) => m.provider_id === providerId && m.provider_model_id === providerModelId && m.id !== targetId)) {
    return res.status(409).json({ success: false, error: `Model '${providerModelId}' is already registered under this provider.` });
  }

  const rpmLimit = body.rpm_limit !== undefined && body.rpm_limit !== null && body.rpm_limit !== '' ? Math.max(1, Number(body.rpm_limit)) : null;
  const tpmLimit = body.tpm_limit !== undefined && body.tpm_limit !== null && body.tpm_limit !== '' ? Math.max(100, Number(body.tpm_limit)) : null;
  const dailyReqLimit = body.daily_request_limit !== undefined && body.daily_request_limit !== null && body.daily_request_limit !== '' ? Math.max(1, Number(body.daily_request_limit)) : null;
  const monthlyReqLimit = body.monthly_request_limit !== undefined && body.monthly_request_limit !== null && body.monthly_request_limit !== '' ? Math.max(dailyReqLimit || 1, Number(body.monthly_request_limit)) : null;

  const isDefault = Boolean(body.is_default_for_category);
  if (isDefault) {
    for (const m of models) {
      if (m.category === category && m.id !== targetId) m.is_default_for_category = false;
    }
  }
  const now = new Date().toISOString();
  const rec: AiModelRecord = {
    id: targetId,
    provider_id: providerId,
    provider_model_id: providerModelId,
    display_name: displayName,
    category,
    capabilities: Array.isArray(body.capabilities)
      ? Array.from(new Set(body.capabilities.map((c: any) => String(c).trim().toLowerCase()).filter(Boolean)))
      : [],
    input_modalities: Array.isArray(body.input_modalities)
      ? Array.from(new Set(body.input_modalities.map((m: any) => String(m).trim().toLowerCase()).filter(Boolean)))
      : [],
    output_modalities: Array.isArray(body.output_modalities)
      ? Array.from(new Set(body.output_modalities.map((m: any) => String(m).trim().toLowerCase()).filter(Boolean)))
      : [],
    context_window_tokens: Math.max(512, Number(body.context_window_tokens ?? 128000)),
    max_input_tokens: Math.max(256, Number(body.max_input_tokens ?? 100000)),
    max_output_tokens: Math.max(64, Number(body.max_output_tokens ?? 8192)),
    supports_tool_calling: Boolean(body.supports_tool_calling),
    supports_structured_output: Boolean(body.supports_structured_output),
    pricing_unit: String(body.pricing_unit || 'per_1m_tokens'),
    input_cost_usd: Math.max(0, Number(body.input_cost_usd ?? 0)),
    output_cost_usd: Math.max(0, Number(body.output_cost_usd ?? 0)),
    unit_cost_usd: Math.max(0, Number(body.unit_cost_usd ?? 0)),
    rpm_limit: rpmLimit,
    tpm_limit: tpmLimit,
    daily_request_limit: dailyReqLimit,
    monthly_request_limit: monthlyReqLimit,
    pricing_notes: body.pricing_notes ? String(body.pricing_notes).trim().slice(0, 255) : null,
    pricing_verified: Boolean(body.pricing_verified),
    is_default_for_category: isDefault,
    availability_status: (body.availability_status || 'available') as AiModelRecord['availability_status'],
    health_status: existing?.health_status || 'unknown',
    last_health_check_at: existing?.last_health_check_at || null,
    last_health_message: existing?.last_health_message || null,
    consecutive_failures: existing?.consecutive_failures || 0,
    avg_latency_ms: existing?.avg_latency_ms || 0,
    total_requests: existing?.total_requests || 0,
    total_failures: existing?.total_failures || 0,
    status: (body.status || 'active') as AiModelRecord['status'],
    created_at: existing?.created_at || now,
    updated_at: now,
  };
  if (existing) Object.assign(existing, rec);
  else models.push(rec);
  db.saveDatabase();
  return res.status(existing ? 200 : 201).json({ success: true, model: rec });
}

hacosRouter.post('/models', handleSaveModel);
hacosRouter.put('/models/:id', handleSaveModel);

hacosRouter.post('/models/:id/health-test', async (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const models = (db.data.hacos_models || []) as AiModelRecord[];
  const providers = (db.data.hacos_providers || []) as AiProviderRecord[];
  const model = models.find((m) => m.id === req.params.id);
  if (!model) return res.status(404).json({ success: false, error: 'AI Model not found.' });
  const provider = providers.find((p) => p.id === model.provider_id);
  if (!provider) return res.status(404).json({ success: false, error: 'Associated provider not found.' });
  try {
    assertSafeProviderUrl(provider.base_url);
  } catch (e: any) {
    return res.status(422).json({ success: false, error: e.message });
  }

  const adapter = resolveAdapter(provider.vendor_type);
  const secret = resolveProviderSecret(provider);
  const probe = await adapter.healthCheck(provider, secret);
  let health = probe.health_status;
  let message = probe.message.slice(0, 250);
  if (model.availability_status === 'unavailable' || model.status !== 'active' || provider.status !== 'active') {
    health = 'unhealthy';
    message = 'Model or provider is disabled/unavailable in catalogue.';
  }

  model.health_status = health;
  model.last_health_check_at = new Date().toISOString();
  model.last_health_message = message;
  model.consecutive_failures = health === 'healthy' ? 0 : Number(model.consecutive_failures || 0) + 1;
  if (probe.latency_ms > 0) {
    const prev = Number(model.avg_latency_ms || 0);
    model.avg_latency_ms = prev > 0 ? Math.round((prev + probe.latency_ms) / 2) : probe.latency_ms;
  }
  model.updated_at = new Date().toISOString();
  db.saveDatabase();
  return res.json({
    success: true,
    model: { ...model, provider_code: provider.provider_code, provider_name: provider.display_name, provider_status: provider.status },
    health_status: health,
    message,
    latency_ms: probe.latency_ms,
  });
});

// ---- ROUTING RULES & SIMULATION ----

hacosRouter.get('/routing-rules', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const models = (db.data.hacos_models || []) as AiModelRecord[];
  const employees = (db.data.hacos_ai_employees || []) as any[];
  const rules = ([...(db.data.hacos_routing_rules || [])] as AiRoutingRuleRecord[])
    .sort((a, b) => Number(a.priority || 100) - Number(b.priority || 100))
    .map((r) => {
      const pm = models.find((m) => m.id === r.primary_model_id);
      const ae = employees.find((e) => e.id === r.ai_employee_id);
      return {
        ...r,
        primary_model_name: pm?.display_name || null,
        primary_provider_model_id: pm?.provider_model_id || null,
        ai_employee_name: ae?.display_name || null,
        ai_employee_code: ae?.employee_code || null,
      };
    });
  return res.json({ success: true, routing_rules: rules });
});

function handleSaveRoutingRule(req: any, res: any) {
  const auth = requireHacosConsole(req, res);
  if (!auth) return;
  const ruleId = req.params.id ? String(req.params.id).trim() : null;
  const body = req.body || {};
  const name = String(body.name || '').trim().slice(0, 150);
  if (!name) return res.status(422).json({ success: false, error: 'Routing rule name is required.' });

  const taskCat = String(body.task_category || 'text').trim().toLowerCase() as AiRoutingRuleRecord['task_category'];
  const strategy = String(body.routing_strategy || 'priority_order').trim().toLowerCase() as AiRoutingRuleRecord['routing_strategy'];
  const status = String(body.status || 'active').trim().toLowerCase() as AiRoutingRuleRecord['status'];
  if (!['text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal', '*'].includes(taskCat)) {
    return res.status(422).json({ success: false, error: 'Invalid task_category.' });
  }
  if (!['priority_order', 'lowest_cost', 'lowest_latency', 'capability_match'].includes(strategy)) {
    return res.status(422).json({ success: false, error: 'Invalid routing_strategy.' });
  }
  if (!['active', 'paused', 'disabled'].includes(status)) {
    return res.status(422).json({ success: false, error: 'Invalid status.' });
  }

  if (!Array.isArray(db.data.hacos_routing_rules)) db.data.hacos_routing_rules = [];
  const rules = db.data.hacos_routing_rules as AiRoutingRuleRecord[];
  const existing = ruleId ? rules.find((r) => r.id === ruleId) : undefined;
  if (ruleId && !existing) return res.status(404).json({ success: false, error: 'Routing rule not found.' });

  const targetId = existing ? existing.id : `rrl_${crypto.randomBytes(6).toString('hex')}`;
  let ruleCode = String(body.rule_code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!ruleCode) ruleCode = existing ? existing.rule_code : `RTE-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  if (rules.some((r) => r.rule_code === ruleCode && r.id !== targetId)) {
    return res.status(409).json({ success: false, error: `Rule code '${ruleCode}' already exists.` });
  }

  const primaryModelId = body.primary_model_id ? String(body.primary_model_id).trim() : null;
  const fallbackModelIds: string[] = Array.isArray(body.fallback_model_ids)
    ? Array.from(
        new Set<string>(
          body.fallback_model_ids
            .map((v: any) => String(v || '').trim())
            .filter((id: string) => Boolean(id) && id !== primaryModelId)
        )
      )
    : [];

  const now = new Date().toISOString();
  const rec: AiRoutingRuleRecord = {
    id: targetId,
    rule_code: ruleCode,
    name,
    priority: Math.max(1, Math.min(10000, Number(body.priority ?? 100))),
    country_code: String(body.country_code || '*').trim().toUpperCase().slice(0, 2) || '*',
    department_code: String(body.department_code || '*').trim().toUpperCase().slice(0, 24) || '*',
    ai_employee_id: body.ai_employee_id ? String(body.ai_employee_id).trim() : null,
    task_type: String(body.task_type || '*').trim().toLowerCase().slice(0, 64) || '*',
    task_category: taskCat,
    routing_strategy: strategy,
    primary_model_id: primaryModelId,
    fallback_model_ids: fallbackModelIds,
    required_capabilities: Array.isArray(body.required_capabilities)
      ? Array.from(new Set(body.required_capabilities.map((c: any) => String(c).trim().toLowerCase()).filter(Boolean)))
      : [],
    required_input_modalities: Array.isArray(body.required_input_modalities)
      ? Array.from(new Set(body.required_input_modalities.map((m: any) => String(m).trim().toLowerCase()).filter(Boolean)))
      : [],
    required_output_modalities: Array.isArray(body.required_output_modalities)
      ? Array.from(new Set(body.required_output_modalities.map((m: any) => String(m).trim().toLowerCase()).filter(Boolean)))
      : [],
    require_tool_calling: Boolean(body.require_tool_calling),
    require_structured_output: Boolean(body.require_structured_output),
    max_tokens_cap: Math.max(128, Number(body.max_tokens_cap ?? 8192)),
    temperature_cap: Math.max(0, Math.min(2, Number(body.temperature_cap ?? 0.7))),
    status,
    created_at: existing?.created_at || now,
    updated_at: now,
  };

  if (existing) Object.assign(existing, rec);
  else rules.push(rec);
  db.saveDatabase();
  return res.status(existing ? 200 : 201).json({ success: true, routing_rule: rec });
}

hacosRouter.post('/routing-rules', handleSaveRoutingRule);
hacosRouter.put('/routing-rules/:id', handleSaveRoutingRule);

hacosRouter.delete('/routing-rules/:id', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const rules = (db.data.hacos_routing_rules || []) as AiRoutingRuleRecord[];
  const idx = rules.findIndex((r) => r.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, error: 'Routing rule not found.' });
  rules.splice(idx, 1);
  db.saveDatabase();
  return res.json({ success: true, deleted: true, id: req.params.id });
});

hacosRouter.post('/routing/simulate', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const plan = inspectRoutingPlan(req.body || {});
  return res.json({ success: true, ...plan });
});

// ---- AI EMPLOYEES (EXPRESS PARITY) ----

function hydrateEmployee(emp: any) {
  const models = (db.data.hacos_models || []) as AiModelRecord[];
  const providers = (db.data.hacos_providers || []) as AiProviderRecord[];
  const logs = ((db.data.hacos_usage_logs || []) as any[]).filter((l) => l.ai_employee_id === emp.id);
  const runs = ((db.data.hacos_ai_task_runs || []) as any[]).filter((r) => r.ai_employee_id === emp.id);
  const pm = models.find((m) => m.id === emp.primary_model_id);
  const fm = models.find((m) => m.id === emp.fallback_model_id);
  const prv = providers.find((p) => p.id === (emp.provider_id || pm?.provider_id));
  const totalSpend = logs
    .filter((l) => l.status === 'success')
    .reduce((acc, l) => acc + Number(l.actual_cost_usd ?? l.estimated_cost_usd ?? 0), 0);

  return {
    ...emp,
    provider_code: prv?.provider_code || null,
    provider_name: prv?.display_name || null,
    primary_model_name: pm?.display_name || null,
    primary_provider_model_id: pm?.provider_model_id || null,
    fallback_model_name: fm?.display_name || null,
    total_runs_count: runs.length,
    total_spend_usd: Number(totalSpend.toFixed(6)),
    login_blocked: true,
  };
}

hacosRouter.get('/ai-employees', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const dept = String(req.query.department || '').trim().toUpperCase();
  const status = String(req.query.status || '').trim().toLowerCase();
  const q = String(req.query.q || '').trim().toLowerCase();
  let list = (db.data.hacos_ai_employees || []) as any[];
  if (dept) list = list.filter((e) => String(e.department_code || '').toUpperCase() === dept);
  if (status) list = list.filter((e) => e.status === status);
  if (q) list = list.filter((e) => `${e.display_name} ${e.employee_code} ${e.job_title}`.toLowerCase().includes(q));
  const hydrated = list.map(hydrateEmployee);
  return res.json({ success: true, ai_employees: hydrated, total: hydrated.length, page: 1, limit: 100 });
});

hacosRouter.get('/ai-employees/:id', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const emp = ((db.data.hacos_ai_employees || []) as any[]).find((e) => e.id === req.params.id);
  if (!emp) return res.status(404).json({ success: false, error: 'AI Employee not found.' });
  const runs = ((db.data.hacos_ai_task_runs || []) as any[]).filter((r) => r.ai_employee_id === emp.id).slice(0, 20);
  const transitions: Record<string, string[]> = {
    draft: ['active', 'paused', 'disabled', 'archived'],
    active: ['paused', 'suspended', 'disabled', 'archived'],
    paused: ['active', 'suspended', 'disabled', 'archived'],
    suspended: ['active', 'paused', 'disabled', 'archived'],
    disabled: ['paused', 'archived'],
    archived: [],
  };
  return res.json({
    success: true,
    ai_employee: hydrateEmployee(emp),
    permissions: [],
    assigned_tools: [],
    recent_runs: runs,
    allowed_transitions: transitions[emp.status] || [],
  });
});

function handleSaveAiEmployee(req: any, res: any) {
  if (!requireHacosConsole(req, res)) return;
  const aiId = req.params.id ? String(req.params.id).trim() : null;
  const body = req.body || {};
  const displayName = String(body.display_name || '').trim().slice(0, 150);
  const jobTitle = String(body.job_title || '').trim().slice(0, 120);
  const deptCode = String(body.department_code || '').trim().toUpperCase();
  if (!displayName || !jobTitle || !deptCode) {
    return res.status(422).json({ success: false, error: 'display_name, job_title, and department_code are required.' });
  }
  if (!Array.isArray(db.data.hacos_ai_employees)) db.data.hacos_ai_employees = [];
  const emps = db.data.hacos_ai_employees as any[];
  const existing = aiId ? emps.find((e) => e.id === aiId) : undefined;
  if (aiId && !existing) return res.status(404).json({ success: false, error: 'AI Employee not found.' });

  const targetId = existing ? existing.id : `aie_${crypto.randomBytes(6).toString('hex')}`;
  let empCode = String(body.employee_code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!empCode) empCode = existing ? existing.employee_code : `AI-${deptCode}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  if (emps.some((e) => e.employee_code === empCode && e.id !== targetId)) {
    return res.status(409).json({ success: false, error: `AI employee code '${empCode}' is already assigned.` });
  }

  const budgetDaily = Number(Math.max(0.05, Number(body.budget_daily_usd ?? 5)).toFixed(4));
  const budgetMonthly = Number(Math.max(budgetDaily, Number(body.budget_monthly_usd ?? 100)).toFixed(4));
  const dailyReqLimit = body.daily_request_limit !== undefined && body.daily_request_limit !== null && body.daily_request_limit !== '' ? Math.max(1, Number(body.daily_request_limit)) : null;
  const monthlyReqLimit = body.monthly_request_limit !== undefined && body.monthly_request_limit !== null && body.monthly_request_limit !== '' ? Math.max(dailyReqLimit || 1, Number(body.monthly_request_limit)) : null;

  const models = (db.data.hacos_models || []) as AiModelRecord[];
  const pm = body.primary_model_id ? models.find((m) => m.id === body.primary_model_id) : null;
  const now = new Date().toISOString();

  const rec = {
    id: targetId,
    employee_code: empCode,
    identity_registry_id: existing?.identity_registry_id || crypto.randomUUID(),
    display_name: displayName,
    job_title: jobTitle,
    country_code: String(body.country_code || 'NG').trim().toUpperCase().slice(0, 2) || 'NG',
    department_code: deptCode,
    position_id: body.position_id || null,
    supervisor_user_id: body.supervisor_user_id || null,
    provider_id: body.provider_id || pm?.provider_id || existing?.provider_id || null,
    primary_model_id: body.primary_model_id || null,
    fallback_model_id: body.fallback_model_id || null,
    system_instructions: String(body.system_instructions || '').slice(0, 4000),
    responsibilities: Array.isArray(body.responsibilities) ? body.responsibilities : [],
    data_access_scopes: Array.isArray(body.data_access_scopes) ? body.data_access_scopes : ['department_readonly'],
    permission_ceiling: Array.isArray(body.permission_ceiling) ? body.permission_ceiling : ['hacos.data.read'],
    budget_daily_usd: budgetDaily,
    budget_monthly_usd: budgetMonthly,
    daily_request_limit: dailyReqLimit,
    monthly_request_limit: monthlyReqLimit,
    max_tokens_per_run: Math.max(256, Number(body.max_tokens_per_run ?? 8000)),
    max_steps_per_run: Math.max(1, Number(body.max_steps_per_run ?? 8)),
    max_concurrent_tasks: Math.max(1, Number(body.max_concurrent_tasks ?? 2)),
    timeout_sec: Math.max(5, Number(body.timeout_sec ?? 45)),
    retry_limit: Math.max(0, Math.min(3, Number(body.retry_limit ?? 1))),
    schedule_cron: body.schedule_cron || null,
    approval_required_risk_level: body.approval_required_risk_level || 'medium',
    status: existing?.status || 'draft',
    login_blocked: true,
    created_at: existing?.created_at || now,
    updated_at: now,
  };
  if (existing) Object.assign(existing, rec);
  else emps.push(rec);
  db.saveDatabase();
  return res.status(existing ? 200 : 201).json({ success: true, ai_employee: hydrateEmployee(rec) });
}

hacosRouter.post('/ai-employees', handleSaveAiEmployee);
hacosRouter.put('/ai-employees/:id', handleSaveAiEmployee);

function handleEmployeeStatus(req: any, res: any) {
  if (!requireHacosConsole(req, res)) return;
  const emp = ((db.data.hacos_ai_employees || []) as any[]).find((e) => e.id === req.params.id);
  if (!emp) return res.status(404).json({ success: false, error: 'AI Employee not found.' });
  const nextStatus = String(req.body?.status || '').trim().toLowerCase();
  if (!['draft', 'active', 'paused', 'suspended', 'disabled', 'archived'].includes(nextStatus)) {
    return res.status(422).json({ success: false, error: 'Invalid AI employee lifecycle status.' });
  }
  if (nextStatus === 'active') {
    const chain = resolveModelChain(emp.department_code, 'text', emp.primary_model_id || undefined, { ai_employee_id: emp.id });
    if (chain.length === 0) {
      return res.status(422).json({ success: false, code: 'MODEL_POLICY_REQUIRED', error: 'Cannot activate AI Employee until an active Provider & Model (or Department Model Policy) is configured.' });
    }
  }
  emp.status = nextStatus;
  emp.login_blocked = true;
  emp.updated_at = new Date().toISOString();
  db.saveDatabase();
  return res.json({ success: true, ai_employee: hydrateEmployee(emp) });
}

hacosRouter.patch('/ai-employees/:id/status', handleEmployeeStatus);
hacosRouter.post('/ai-employees/:id/status', handleEmployeeStatus);

hacosRouter.post('/ai-employees/:id/run', async (req, res) => {
  const auth = requireHacosConsole(req, res);
  if (!auth) return;
  const emp = ((db.data.hacos_ai_employees || []) as any[]).find((e) => e.id === req.params.id);
  if (!emp) return res.status(404).json({ success: false, error: 'AI Employee not found.' });
  if (emp.status !== 'active') {
    return res.status(422).json({ success: false, code: 'AI_NOT_ACTIVE', error: `AI Employee '${emp.display_name}' is '${emp.status}' and cannot run tasks.` });
  }
  const title = String(req.body?.task_title || '').trim();
  const inputSummary = String(req.body?.input_summary || '').trim();
  if (!title) return res.status(422).json({ success: false, error: 'task_title is required.' });

  const start = Date.now();
  const gwRes = await executeGatewayRequest({
    category: (req.body?.category || 'text') as any,
    task_type: req.body?.task_type,
    ai_employee_id: emp.id,
    department_code: emp.department_code,
    country_code: emp.country_code,
    prompt: `${title} — ${inputSummary}`,
    max_tokens: emp.max_tokens_per_run,
  });

  if (!Array.isArray(db.data.hacos_ai_task_runs)) db.data.hacos_ai_task_runs = [];
  const run = {
    id: crypto.randomUUID(),
    run_code: `RUN-${Date.now()}`,
    ai_employee_id: emp.id,
    employee_code: emp.employee_code,
    ai_employee_name: emp.display_name,
    department_code: emp.department_code,
    initiated_by_user_id: auth.user.id,
    initiated_by_name: auth.user.full_name,
    task_title: title,
    input_summary: inputSummary,
    provider_id: gwRes.provider_id || null,
    provider_code: gwRes.provider_code || null,
    model_id: gwRes.model_id || null,
    model_name: gwRes.model_display_name || null,
    output_summary: gwRes.output_text || null,
    status: gwRes.ok ? 'completed' : 'failed',
    steps_taken: 1,
    tool_calls_count: 0,
    tokens_used: (gwRes.input_tokens || 0) + (gwRes.output_tokens || 0),
    estimated_cost_usd: gwRes.estimated_cost_usd || 0,
    actual_cost_usd: gwRes.actual_cost_usd,
    duration_ms: Date.now() - start,
    error_code: gwRes.ok ? null : gwRes.error_code,
    error_message: gwRes.ok ? null : gwRes.message,
    created_at: new Date().toISOString(),
  };
  db.data.hacos_ai_task_runs.unshift(run);
  db.data.hacos_ai_task_runs = db.data.hacos_ai_task_runs.slice(0, 200);
  db.saveDatabase();
  return res.status(201).json({ success: true, task_run: run });
});

hacosRouter.get('/ai-task-runs', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const empId = String(req.query.ai_employee_id || '').trim();
  let runs = (db.data.hacos_ai_task_runs || []) as any[];
  if (empId) runs = runs.filter((r) => r.ai_employee_id === empId);
  return res.json({ success: true, task_runs: runs.slice(0, 50) });
});

// ---- BUDGETS, ALERTS, USAGE LEDGER & PERFORMANCE ----

hacosRouter.get('/budgets', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const scopeType = String(req.query.scope_type || '').trim().toLowerCase();
  const periodType = String(req.query.period_type || '').trim().toLowerCase();
  let list = (db.data.hacos_budgets || []) as BudgetRecord[];
  if (scopeType) list = list.filter((b) => b.scope_type === scopeType);
  if (periodType) list = list.filter((b) => b.period_type === periodType);
  const budgets = list.map((b) => {
    const reserved = Number(b.reserved_usd || 0);
    const spent = Math.max(Number(b.spent_estimated_usd || 0), Number(b.spent_actual_usd || 0)) + reserved;
    const utilization_pct = b.limit_usd > 0 ? Number(((spent / b.limit_usd) * 100).toFixed(2)) : 0;
    return { ...b, reserved_usd: Number(reserved.toFixed(6)), utilization_pct };
  });
  return res.json({ success: true, budgets });
});

function handleSaveBudget(req: any, res: any) {
  if (!requireHacosConsole(req, res)) return;
  const budgetId = req.params.id ? String(req.params.id).trim() : null;
  const body = req.body || {};
  const scopeType = String(body.scope_type || 'department').trim().toLowerCase() as BudgetRecord['scope_type'];
  let scopeId = String(body.scope_id || '').trim();
  if (scopeType === 'global') scopeId = 'GLOBAL';
  else if (scopeType === 'department') scopeId = scopeId.toUpperCase();
  const periodType = String(body.period_type || 'monthly').trim().toLowerCase() as BudgetRecord['period_type'];
  const periodKey = String(body.period_key || '').trim() || (periodType === 'daily' ? new Date().toISOString().slice(0, 10) : new Date().toISOString().slice(0, 7));

  if (!['global', 'department', 'ai_employee', 'provider', 'model'].includes(scopeType) || !scopeId) {
    return res.status(422).json({ success: false, error: 'Valid scope_type and scope_id are required.' });
  }
  if (!['daily', 'monthly'].includes(periodType)) {
    return res.status(422).json({ success: false, error: 'period_type must be daily or monthly.' });
  }

  if (!Array.isArray(db.data.hacos_budgets)) db.data.hacos_budgets = [];
  const budgets = db.data.hacos_budgets as BudgetRecord[];
  const existing = budgetId ? budgets.find((b) => b.id === budgetId) : undefined;
  if (budgetId && !existing) return res.status(404).json({ success: false, error: 'Budget record not found.' });

  if (!existing && budgets.some((b) => b.scope_type === scopeType && b.scope_id === scopeId && b.period_type === periodType && b.period_key === periodKey)) {
    return res.status(409).json({ success: false, error: 'A budget already exists for that scope and period.' });
  }

  const targetId = existing ? existing.id : `bdg_${crypto.randomBytes(6).toString('hex')}`;
  const budgetCode = String(body.budget_code || existing?.budget_code || `BDG-${scopeType.slice(0, 4).toUpperCase()}-${scopeId.replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toUpperCase()}-${periodKey.replace(/-/g, '')}`);
  const now = new Date().toISOString();

  const rec: BudgetRecord = {
    id: targetId,
    budget_code: budgetCode,
    scope_type: scopeType,
    scope_id: scopeId,
    period_type: periodType,
    period_key: periodKey,
    currency_code: 'USD',
    limit_usd: Number(Math.max(0.01, Number(body.limit_usd ?? 50)).toFixed(4)),
    spent_estimated_usd: existing?.spent_estimated_usd ?? 0,
    spent_actual_usd: existing?.spent_actual_usd ?? 0,
    reserved_usd: Number(existing?.reserved_usd ?? 0),
    warning_threshold_pct: Math.max(10, Math.min(100, Number(body.warning_threshold_pct ?? 80))),
    hard_stop_enabled: body.hard_stop_enabled !== undefined ? Boolean(body.hard_stop_enabled) : true,
    status: (body.status || 'active') as BudgetRecord['status'],
    last_warning_at: existing?.last_warning_at || null,
    created_at: existing?.created_at || now,
    updated_at: now,
  };
  if (existing) Object.assign(existing, rec);
  else budgets.push(rec);
  db.saveDatabase();
  return res.status(existing ? 200 : 201).json({ success: true, budget: rec });
}

hacosRouter.post('/budgets', handleSaveBudget);
hacosRouter.put('/budgets/:id', handleSaveBudget);

hacosRouter.get('/budgets/alerts', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const status = String(req.query.status || '').trim().toLowerCase();
  const alertType = String(req.query.alert_type || '').trim().toLowerCase();
  let alerts = ([...(db.data.hacos_budget_alerts || [])] as BudgetAlertRecord[]);
  if (status) alerts = alerts.filter((a) => a.status === status);
  if (alertType) alerts = alerts.filter((a) => a.alert_type === alertType);
  alerts.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'unread' ? -1 : 1;
    return b.created_at.localeCompare(a.created_at);
  });
  return res.json({ success: true, alerts: alerts.slice(0, 100) });
});

hacosRouter.post('/budgets/alerts/:id/ack', (req, res) => {
  const auth = requireHacosConsole(req, res);
  if (!auth) return;
  const alerts = (db.data.hacos_budget_alerts || []) as BudgetAlertRecord[];
  const alert = alerts.find((a) => a.id === req.params.id);
  if (!alert) return res.status(404).json({ success: false, error: 'Budget alert not found.' });
  alert.status = 'acknowledged';
  alert.acknowledged_by_user_id = auth.user.id;
  alert.acknowledged_at = new Date().toISOString();
  db.saveDatabase();
  return res.json({ success: true, alert });
});

hacosRouter.post('/budgets/:id/request-increase', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const budgets = (db.data.hacos_budgets || []) as BudgetRecord[];
  const b = budgets.find((x) => x.id === req.params.id);
  if (!b) return res.status(404).json({ success: false, error: 'Budget record not found.' });
  const requested = Number(req.body?.requested_limit_usd || 0);
  const reason = String(req.body?.reason || '').trim();
  if (requested <= b.limit_usd || !reason) {
    return res.status(422).json({ success: false, error: 'requested_limit_usd (greater than current limit) and reason are required.' });
  }
  return res.status(201).json({
    success: true,
    approval: {
      id: `apr_${crypto.randomBytes(6).toString('hex')}`,
      action_type: 'budget_increase',
      resource_id: b.id,
      status: 'pending',
      requested_limit_usd: requested,
      reason,
    },
  });
});

hacosRouter.get('/model-policies', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const models = (db.data.hacos_models || []) as AiModelRecord[];
  const policies = (db.data.hacos_model_policies || []).map((pol: any) => {
    const pm = models.find((m) => m.id === pol.primary_model_id);
    const fm = models.find((m) => m.id === pol.fallback_model_id);
    return {
      ...pol,
      primary_model_name: pm?.display_name || null,
      fallback_model_name: fm?.display_name || null,
    };
  });
  return res.json({ success: true, policies });
});

hacosRouter.post('/model-policies', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const body = req.body || {};
  const deptCode = String(body.department_code || '').trim().toUpperCase();
  const taskCat = String(body.task_category || 'text').trim().toLowerCase();
  if (!deptCode) return res.status(422).json({ success: false, error: 'department_code is required.' });
  if (body.primary_model_id && body.fallback_model_id && body.primary_model_id === body.fallback_model_id) {
    return res.status(422).json({ success: false, error: 'Fallback model should differ from primary model.' });
  }
  if (!Array.isArray(db.data.hacos_model_policies)) db.data.hacos_model_policies = [];
  const policies = db.data.hacos_model_policies as any[];
  const existing = policies.find((p) => p.department_code === deptCode && p.task_category === taskCat);
  const rec = {
    id: existing?.id || `dmp_${crypto.randomBytes(6).toString('hex')}`,
    department_code: deptCode,
    country_code: String(body.country_code || 'NG').toUpperCase(),
    task_category: taskCat,
    primary_model_id: body.primary_model_id || null,
    fallback_model_id: body.fallback_model_id || null,
    max_tokens_cap: Math.max(128, Number(body.max_tokens_cap ?? 4096)),
    temperature_cap: Math.max(0, Math.min(2, Number(body.temperature_cap ?? 0.7))),
    require_human_review: Boolean(body.require_human_review),
    allowed_model_ids: Array.isArray(body.allowed_model_ids) ? body.allowed_model_ids : [],
    status: body.status === 'paused' ? 'paused' : 'active',
  };
  if (existing) Object.assign(existing, rec);
  else policies.push(rec);
  db.saveDatabase();
  return res.json({ success: true, policy: rec });
});

hacosRouter.get('/gateway/adapters', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  return res.json({ success: true, adapters: listAdapterCapabilities() });
});

hacosRouter.get('/gateway/jobs', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const limit = Math.max(1, Math.min(100, Number(req.query.limit ?? 25)));
  const jobs = (db.data.hacos_gateway_jobs || []).slice(0, limit);
  return res.json({ success: true, jobs });
});

hacosRouter.post('/gateway/execute', async (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const result = await executeGatewayRequest(req.body || {});
  if (!result.ok) {
    const statusCode = result.http_status && result.http_status >= 400 ? result.http_status : 422;
    return res.status(statusCode).json({ success: false, error: result.message, code: result.error_code, ...result });
  }
  return res.json({ success: true, ...result });
});

hacosRouter.post('/gateway/poll', async (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const taskUuid = String(req.body?.task_uuid || '').trim();
  const result = await pollGatewayTask(taskUuid);
  if (!result.ok) {
    return res.status(422).json({ success: false, error: result.message, code: result.error_code, ...result });
  }
  return res.json({ success: true, ...result });
});

hacosRouter.get('/usage-logs', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const dept = String(req.query.department || '').trim().toUpperCase();
  const empId = String(req.query.ai_employee_id || '').trim();
  const modelId = String(req.query.model_id || '').trim();
  const status = String(req.query.status || '').trim().toLowerCase();
  const page = Math.max(1, Number(req.query.page ?? 1));
  const limit = Math.max(1, Math.min(100, Number(req.query.limit ?? 30)));
  let logs = (db.data.hacos_usage_logs || []) as any[];
  if (dept) logs = logs.filter((l) => String(l.department_code || '').toUpperCase() === dept);
  if (empId) logs = logs.filter((l) => l.ai_employee_id === empId);
  if (modelId) logs = logs.filter((l) => l.model_id === modelId);
  if (status) logs = logs.filter((l) => l.status === status);
  const sliced = logs.slice((page - 1) * limit, page * limit);
  return res.json({ success: true, logs: sliced, usage_logs: sliced, total: logs.length, page, limit });
});

hacosRouter.post('/usage-logs/:id/reconcile', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const logs = (db.data.hacos_usage_logs || []) as any[];
  const row = logs.find((l) => l.id === req.params.id);
  if (!row) return res.status(404).json({ success: false, error: 'Usage log entry not found.' });
  const act = Number(req.body?.actual_cost_usd);
  if (!Number.isFinite(act) || act < 0) {
    return res.status(422).json({ success: false, error: 'Numeric actual_cost_usd is required.' });
  }

  const prevEffective = Number(row.actual_cost_usd ?? row.estimated_cost_usd ?? 0);
  const newActual = Number(act.toFixed(6));
  const delta = Number((newActual - prevEffective).toFixed(6));

  row.actual_cost_usd = newActual;
  row.cost_basis = 'reconciled';

  if (delta !== 0) {
    const createdAt = String(row.created_at || new Date().toISOString());
    const dailyKey = createdAt.slice(0, 10);
    const monthlyKey = createdAt.slice(0, 7);
    const deptCode = String(row.department_code || 'EXEC').toUpperCase();
    const now = new Date().toISOString();

    for (const b of (db.data.hacos_budgets || []) as BudgetRecord[]) {
      if (b.period_key !== dailyKey && b.period_key !== monthlyKey) continue;
      const matchesScope =
        (b.scope_type === 'global' && b.scope_id === 'GLOBAL') ||
        (b.scope_type === 'department' && b.scope_id === deptCode) ||
        (b.scope_type === 'ai_employee' && row.ai_employee_id && b.scope_id === row.ai_employee_id) ||
        (b.scope_type === 'provider' && row.provider_id && b.scope_id === row.provider_id) ||
        (b.scope_type === 'model' && row.model_id && b.scope_id === row.model_id);
      if (!matchesScope) continue;
      b.spent_actual_usd = Number(Math.max(0, Number(b.spent_actual_usd || 0) + delta).toFixed(6));
      b.updated_at = now;
    }
  }

  if (row.request_id && Array.isArray(db.data.hacos_budget_reservations)) {
    for (const r of db.data.hacos_budget_reservations as any[]) {
      if (r.request_id === row.request_id && r.status === 'settled') {
        r.settled_actual_usd = newActual;
        r.updated_at = new Date().toISOString();
      }
    }
  }

  db.saveDatabase();
  return res.json({ success: true, usage_log: row });
});

hacosRouter.get('/performance', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  const dept = String(req.query.department || '').trim().toUpperCase();
  let logs = (db.data.hacos_usage_logs || []) as any[];
  if (dept) logs = logs.filter((l) => String(l.department_code || '').toUpperCase() === dept);
  const runs = (db.data.hacos_ai_task_runs || []) as any[];

  const totalRequests = logs.length;
  const successfulRequests = logs.filter((l) => l.status === 'success').length;
  const failedRequests = logs.filter((l) => ['failed', 'blocked'].includes(l.status)).length;
  const budgetBlocked = logs.filter((l) => l.status === 'budget_blocked').length;
  const totalTokens = logs.reduce((a, l) => a + Number(l.total_tokens || 0), 0);
  const estimatedCost = logs.reduce((a, l) => a + Number(l.estimated_cost_usd || 0), 0);
  const actualCost = logs.reduce((a, l) => a + Number(l.actual_cost_usd || 0), 0);
  const reconciledCount = logs.filter((l) => l.actual_cost_usd !== null && l.actual_cost_usd !== undefined).length;
  const avgLatency = totalRequests > 0 ? Math.round(logs.reduce((a, l) => a + Number(l.latency_ms || 0), 0) / totalRequests) : 0;

  const byDeptMap = new Map<string, any>();
  const byModelMap = new Map<string, any>();
  const byAiMap = new Map<string, any>();

  for (const l of logs) {
    const dc = l.department_code || 'EXEC';
    if (!byDeptMap.has(dc)) byDeptMap.set(dc, { department_code: dc, requests_count: 0, total_tokens: 0, estimated_cost_usd: 0, actual_cost_usd: 0, _latSum: 0 });
    const dObj = byDeptMap.get(dc);
    dObj.requests_count++;
    dObj.total_tokens += Number(l.total_tokens || 0);
    dObj.estimated_cost_usd += Number(l.estimated_cost_usd || 0);
    dObj.actual_cost_usd += Number(l.actual_cost_usd || 0);
    dObj._latSum += Number(l.latency_ms || 0);

    const mk = `${l.provider_id || ''}:${l.model_id || ''}`;
    if (!byModelMap.has(mk)) {
      byModelMap.set(mk, {
        provider_id: l.provider_id,
        model_id: l.model_id,
        provider_code: l.provider_code,
        provider_name: l.provider_name || l.provider_code,
        provider_model_id: l.provider_model_id || l.model_id,
        model_name: l.model_name || l.model_id,
        requests_count: 0,
        total_tokens: 0,
        estimated_cost_usd: 0,
        actual_cost_usd: 0,
        _latSum: 0,
      });
    }
    const mObj = byModelMap.get(mk);
    mObj.requests_count++;
    mObj.total_tokens += Number(l.total_tokens || 0);
    mObj.estimated_cost_usd += Number(l.estimated_cost_usd || 0);
    mObj.actual_cost_usd += Number(l.actual_cost_usd || 0);
    mObj._latSum += Number(l.latency_ms || 0);

    if (l.ai_employee_id) {
      if (!byAiMap.has(l.ai_employee_id)) {
        byAiMap.set(l.ai_employee_id, {
          ai_employee_id: l.ai_employee_id,
          employee_code: l.employee_code || l.ai_employee_id,
          ai_employee_name: l.ai_employee_name || l.ai_employee_id,
          department_code: dc,
          requests_count: 0,
          successful_requests: 0,
          total_tokens: 0,
          estimated_cost_usd: 0,
          actual_cost_usd: 0,
          _latSum: 0,
        });
      }
      const aObj = byAiMap.get(l.ai_employee_id);
      aObj.requests_count++;
      if (l.status === 'success') aObj.successful_requests++;
      aObj.total_tokens += Number(l.total_tokens || 0);
      aObj.estimated_cost_usd += Number(l.estimated_cost_usd || 0);
      aObj.actual_cost_usd += Number(l.actual_cost_usd || 0);
      aObj._latSum += Number(l.latency_ms || 0);
    }
  }

  return res.json({
    success: true,
    totals: {
      total_requests: totalRequests,
      successful_requests: successfulRequests,
      failed_requests: failedRequests,
      budget_blocked_requests: budgetBlocked,
      total_tokens: totalTokens,
      estimated_cost_usd: Number(estimatedCost.toFixed(6)),
      actual_cost_usd: Number(actualCost.toFixed(6)),
      reconciled_count: reconciledCount,
      avg_latency_ms: avgLatency,
      completed_runs: runs.filter((r) => r.status === 'completed').length,
      failed_runs: runs.filter((r) => ['failed', 'blocked'].includes(r.status)).length,
    },
    by_department: Array.from(byDeptMap.values()).map((d) => ({ ...d, avg_latency_ms: Math.round(d._latSum / d.requests_count) })),
    by_provider_model: Array.from(byModelMap.values()).map((m) => ({ ...m, avg_latency_ms: Math.round(m._latSum / m.requests_count) })),
    by_ai_employee: Array.from(byAiMap.values()).map((e) => ({ ...e, avg_latency_ms: Math.round(e._latSum / e.requests_count) })),
  });
});

hacosRouter.get('/org/positions', (req, res) => {
  if (!requireHacosConsole(req, res)) return;
  return res.json({ success: true, positions: [] });
});
