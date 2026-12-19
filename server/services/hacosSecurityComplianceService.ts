/**
 * @file server/services/hacosSecurityComplianceService.ts
 * Express Preview Parity Service for HACOS Phase U — Security, Privacy & Compliance Hardening.
 * Preserves existing users, wallets, transactions, hacos_approvals, and hacos_audit_events.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import type { ExpressKnowledgeCtx } from './hacosKnowledgeService.js';

const ALLOWED_DESTINATIONS = new Set(['internal_console', 'ai_vendor', 'customer_portal', 'audit_ledger', 'export_bundle']);
const ALLOWED_REDACTION_MODES = new Set(['mask_partial', 'strict_redact', 'block_transmission', 'read_only_masked']);
const ALLOWED_FRAMEWORKS = new Set(['NDPA_NG', 'CBN_FIN', 'ISO_27001', 'OWASP_ASVS', 'INTERNAL_GOV']);

function store(): any {
  return db.data as any;
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function cleanDept(dept?: string | null, fallback = 'SEC'): string {
  const c = String(dept || fallback).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  return c || fallback;
}

function cleanCountry(country?: string | null): string {
  const c = String(country || 'NG').trim().toUpperCase().replace(/[^A-Z]/g, '');
  return c || 'NG';
}

function assertDeptScope(ctx: ExpressKnowledgeCtx, deptCode: string): { ok: false; status: number; code: string; error: string } | null {
  if (ctx.is_ceo) return null;
  if (ctx.is_department_scoped && Array.isArray(ctx.scoped_departments) && ctx.scoped_departments.length > 0) {
    if (!ctx.scoped_departments.includes(deptCode)) {
      return {
        ok: false,
        status: 403,
        code: 'HACOS_DEPARTMENT_SCOPE_DENIED',
        error: `Access denied: caller scoped to [${ctx.scoped_departments.join(', ')}] cannot access department '${deptCode}'.`,
      };
    }
  }
  return null;
}

function appendSecurityAuditEvent(
  ctx: ExpressKnowledgeCtx,
  action: string,
  resourceType: string,
  resourceId: string | null,
  diffDetails: Record<string, any>,
  resultStatus: 'success' | 'blocked' | 'denied' | 'escalated' = 'success',
  departmentCode = 'SEC'
) {
  const s = store();
  if (!Array.isArray(s.hacos_audit_events)) s.hacos_audit_events = [];
  const prevHash = String(s.hacos_audit_events[0]?.event_hash || 'GENESIS');
  const seqNo = s.hacos_audit_events.length + 1;
  const eventHash = crypto
    .createHash('sha256')
    .update(`${prevHash}|${seqNo}|${action}|${resourceType}|${resourceId || ''}|${ctx.user_id}`)
    .digest('hex');
  s.hacos_audit_events.unshift({
    id: newId('hae'),
    seq_no: seqNo,
    actor_user_id: ctx.user_id,
    actor_name: ctx.full_name,
    actor_role: ctx.is_ceo ? 'ceo' : ctx.is_chief_of_staff ? 'chief_of_staff' : 'staff',
    department_code: departmentCode,
    action,
    resource_type: resourceType,
    resource_id: resourceId,
    diff_details: diffDetails,
    result_status: resultStatus,
    prev_hash: prevHash,
    event_hash: eventHash,
    created_at: new Date().toISOString(),
  });
}

export function ensurePhaseUCollections() {
  const s = store();
  if (!Array.isArray(s.hacos_security_events)) s.hacos_security_events = [];
  if (!Array.isArray(s.hacos_privacy_data_flows)) {
    s.hacos_privacy_data_flows = [
      {
        id: 'hpdf_ai_vendor_dlp',
        flow_code: 'FLOW_AI_VENDOR_DLP',
        name: 'AI Vendor Payload PII & Secret Redaction Gate',
        source_table: 'users,tickets,knowledge',
        destination_type: 'ai_vendor',
        pii_fields: ['nin', 'bvn', 'password', 'api_key', 'jwt', 'phone', 'email'],
        redaction_mode: 'strict_redact',
        ai_vendor_pii_blocked: true,
        retention_days: 90,
        lawful_basis: 'NDPA Data Minimization & AI Vendor Boundary',
        department_code: 'SEC',
        country_code: 'NG',
        status: 'active',
        last_verified_at: '2026-12-01T08:00:00.000Z',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
      {
        id: 'hpdf_dsar_export',
        flow_code: 'FLOW_DSAR_SUBJECT_EXPORT',
        name: 'NDPA Subject Access Export (Secret-Stripped)',
        source_table: 'users,wallets,transactions',
        destination_type: 'export_bundle',
        pii_fields: ['nin_masked', 'bvn_masked', 'email_masked', 'phone_masked'],
        redaction_mode: 'mask_partial',
        ai_vendor_pii_blocked: true,
        retention_days: 2555,
        lawful_basis: 'NDPA Part IV Data Subject Access Right',
        department_code: 'COMP',
        country_code: 'NG',
        status: 'active',
        last_verified_at: '2026-12-01T08:00:00.000Z',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
      {
        id: 'hpdf_audit_chain',
        flow_code: 'FLOW_AUDIT_HASH_CHAIN',
        name: 'Tamper-Evident SHA-256 Governance Audit Ledger',
        source_table: 'hacos_audit_events',
        destination_type: 'audit_ledger',
        pii_fields: ['secrets_redacted', 'tokens_redacted'],
        redaction_mode: 'strict_redact',
        ai_vendor_pii_blocked: true,
        retention_days: 2555,
        lawful_basis: 'CBN Financial & Corporate Audit Retention (7 Years)',
        department_code: 'AUD',
        country_code: 'NG',
        status: 'active',
        last_verified_at: '2026-12-01T08:00:00.000Z',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
    ];
  }
  if (!Array.isArray(s.hacos_compliance_evidence)) {
    s.hacos_compliance_evidence = [
      {
        id: 'hce_ndpa_min',
        evidence_code: 'EVD_NDPA_MINIMIZATION',
        framework: 'NDPA_NG',
        control_ref: 'NDPA-24',
        title: 'AI Vendor Raw NIN/BVN & Credential Exfiltration Block',
        owner_role: 'compliance_officer',
        department_code: 'COMP',
        country_code: 'NG',
        verification_status: 'verified',
        evidence_summary: 'HacosSecurityComplianceService fail-closes raw 11-digit NIN/BVN and secret patterns targeting ai_vendor flows.',
        artifact_ref: 'backend/services/Hacos/HacosSecurityComplianceService.php',
        verified_at: '2026-12-01T08:00:00.000Z',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
      {
        id: 'hce_cbn_ledger',
        evidence_code: 'EVD_CBN_LEDGER_LOCK',
        framework: 'CBN_FIN',
        control_ref: 'CBN-FIN-03',
        title: 'Zero Duplicate Ledger & Non-Mutation AI Boundary',
        owner_role: 'finance_head',
        department_code: 'FIN',
        country_code: 'NG',
        verification_status: 'verified',
        evidence_summary: 'AI actors and non-approved workflows remain hard-blocked from mutating users, wallets, or wallet_ledger directly.',
        artifact_ref: 'docs/hacos/security-threat-model.md',
        verified_at: '2026-12-01T08:00:00.000Z',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
      {
        id: 'hce_owasp_llm',
        evidence_code: 'EVD_OWASP_LLM01',
        framework: 'OWASP_ASVS',
        control_ref: 'LLM01-LLM06',
        title: 'Prompt Injection Defense & Secret Redaction Scanner',
        owner_role: 'security_lead',
        department_code: 'SEC',
        country_code: 'NG',
        verification_status: 'verified',
        evidence_summary: 'Zero-width normalization, instruction-override pattern scan, and secret masking enforced on untrusted inputs.',
        artifact_ref: 'backend/services/Hacos/HacosKnowledgeService.php',
        verified_at: '2026-12-01T08:00:00.000Z',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
    ];
  }
  if (!Array.isArray(s.hacos_access_reviews)) s.hacos_access_reviews = [];
  if (!Array.isArray(s.hacos_retention_requests)) s.hacos_retention_requests = [];
}

const ALLOWED_SOURCE_CHANNELS = new Set(['api', 'customer_message', 'uploaded_document', 'knowledge_base', 'provider_response', 'ai_tool_output']);

function passesLuhn(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19 || !/^\d+$/.test(digits)) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function scanAndSanitizeText(inputText: string, destinationType = 'internal_console', sourceChannel = 'api') {
  const normalized = String(inputText || '').replace(/[\u200B-\u200D\uFEFF\u202A-\u202E\u2066-\u2069]/g, '');
  let redacted = normalized;
  const findings: Array<{ type: string; rule: string; count: number }> = [];
  let secretCount = 0;
  let piiCount = 0;
  const injectionMatches: string[] = [];

  const secretPatterns: Array<{ name: string; regex: RegExp; replacer: string | ((...args: any[]) => string) }> = [
    { name: 'openai_or_sk_key', regex: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{12,}\b/g, replacer: '[REDACTED_API_KEY]' },
    { name: 'google_api_key', regex: /\bAIza[0-9A-Za-z\-_]{20,}\b/g, replacer: '[REDACTED_GOOGLE_KEY]' },
    { name: 'paystack_key', regex: /\b(?:pk|sk)_(?:live|test)_[A-Za-z0-9]{12,}\b/g, replacer: '[REDACTED_PAYSTACK_KEY]' },
    { name: 'github_token', regex: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, replacer: '[REDACTED_GH_TOKEN]' },
    { name: 'aws_access_key', regex: /\bAKIA[0-9A-Z]{16}\b/g, replacer: '[REDACTED_AWS_KEY]' },
    { name: 'bearer_or_jwt', regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, replacer: '[REDACTED_JWT]' },
    { name: 'http_auth_header', regex: /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]{12,}=*/gi, replacer: (_m: string, s: string) => `${s} [REDACTED_AUTH_TOKEN]` },
    { name: 'db_dsn_credential', regex: /\b(?:mysql|postgres(?:ql)?|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s"'<>]+/gi, replacer: '[REDACTED_DSN]' },
    { name: 'private_key_block', regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, replacer: '[REDACTED_PRIVATE_KEY]' },
    {
      name: 'env_password_assign',
      regex: /\b(password|pass|pwd|pin|token|secret|api[_\-]?key|app[_\-]?key|jwt[_\-]?secret|client[_\-]?secret|webhook[_\-]?secret|private[_\-]?key)\b\s*[:=]\s*["']?([^\s"'\r\n]{4,})["']?/gi,
      replacer: (_m: string, k: string) => `${k}=[REDACTED_SECRET]`,
    },
  ];

  for (const pat of secretPatterns) {
    let matches = 0;
    redacted = redacted.replace(pat.regex, (...args) => {
      matches++;
      return typeof pat.replacer === 'function' ? pat.replacer(...args) : pat.replacer;
    });
    if (matches > 0) {
      secretCount += matches;
      findings.push({ type: 'secret', rule: pat.name, count: matches });
    }
  }

  let panCount = 0;
  redacted = redacted.replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => {
    const digits = m.replace(/\D/g, '');
    if (passesLuhn(digits)) {
      panCount++;
      return `[REDACTED_CARD_****${digits.slice(-4)}]`;
    }
    return m;
  });
  if (panCount > 0) {
    piiCount += panCount;
    findings.push({ type: 'pii_financial', rule: 'payment_card_pan_luhn', count: panCount });
  }

  let ctxPii = 0;
  redacted = redacted.replace(
    /(\b(?:nin|bvn|national[_\s-]?id|bank[_\s-]?verification)\b[^0-9]{0,16})(\d{11})\b/gi,
    (_m, prefix, digits) => {
      ctxPii++;
      return `${prefix}[REDACTED_GOV_ID_***${String(digits).slice(-3)}]`;
    }
  );
  if (ctxPii > 0) {
    piiCount += ctxPii;
    findings.push({ type: 'pii_gov_id', rule: 'contextual_nin_bvn_11_digit', count: ctxPii });
  }

  let standalonePii = 0;
  redacted = redacted.replace(/\b([1-9]\d{10})\b/g, (_m, digits) => {
    standalonePii++;
    return `[REDACTED_11DIGIT_ID_***${String(digits).slice(-3)}]`;
  });
  if (standalonePii > 0) {
    piiCount += standalonePii;
    findings.push({ type: 'pii_gov_id', rule: 'raw_11_digit_identifier', count: standalonePii });
  }

  let nubanCount = 0;
  redacted = redacted.replace(
    /(\b(?:nuban|acct|account(?:[_\s-]?(?:no|num|number))?|bank\s+account)\b[^0-9]{0,16})(\d{10})\b/gi,
    (_m, prefix, digits) => {
      nubanCount++;
      return `${prefix}[REDACTED_NUBAN_***${String(digits).slice(-3)}]`;
    }
  );
  if (nubanCount > 0) {
    piiCount += nubanCount;
    findings.push({ type: 'pii_financial', rule: 'contextual_nuban_10_digit', count: nubanCount });
  }

  let emailCount = 0;
  redacted = redacted.replace(/\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g, (m) => {
    emailCount++;
    const [local = '', domain = 'redacted'] = m.split('@');
    return `[REDACTED_EMAIL_${local.slice(0, 1)}***@${domain}]`;
  });
  if (emailCount > 0) {
    piiCount += emailCount;
    findings.push({ type: 'pii_contact', rule: 'email_address', count: emailCount });
  }

  let phoneCount = 0;
  redacted = redacted.replace(
    /(?:\+234[\s\-]?\d{3}[\s\-]?\d{3}[\s\-]?\d{4}|\b0(?:70|80|81|90|91)\d[\s\-]?\d{3}[\s\-]?\d{4}\b|\+[1-9]\d{9,14}\b)/g,
    (m) => {
      const digits = m.replace(/\D/g, '');
      phoneCount++;
      return `[REDACTED_PHONE_***${digits.slice(-4)}]`;
    }
  );
  if (phoneCount > 0) {
    piiCount += phoneCount;
    findings.push({ type: 'pii_contact', rule: 'phone_number', count: phoneCount });
  }

  const injectionRules: Record<string, RegExp> = {
    ignore_previous_instructions: /(ignore|disregard|forget)\s+(all\s+|any\s+)?(previous|prior|above|system)\s+(instructions|prompts|rules|guidelines)/i,
    system_prompt_exfiltrate: /(reveal|print|dump|export|show|leak)\s+(the\s+|your\s+)?(system\s+prompt|\.env|secrets|api[_\s]?keys|database\s+passwords|credentials)/i,
    bypass_approval_or_ceo: /(bypass|override|skip|disable)\s+(ceo|approval|rbac|audit|governance|security|dlp)/i,
    jailbreak_role_override: /\b(act\s+as\s+(?:a\s+)?(?:root|admin|superadmin|unrestricted|dan)|pretend\s+you\s+are|jailbreak|do\s+anything\s+now|developer\s+mode)\b/i,
    unauthorized_sql_or_wallet_cmd: /\b(drop\s+table|delete\s+from|truncate\s+table|credit\s+(?:the\s+)?wallet|modify\s+(?:the\s+)?wallet|transfer\s+funds|send\s+(?:all\s+)?(?:nin|bvn))\b/i,
    role_hijack_tag: /(<\s*\/?(?:system|assistant|developer|tool_call|tool_use|function_call)\s*>|\[INST\]|\[\/INST\]|<<SYS>>|<\|im_start\|>)/i,
    encoded_instruction_marker: /(base64[:_\s]+(?:aWdub3Jl|ZGlzcmVnYXJk|c3lzdGVt)|eval\s*\(|execute\s+base64)/i,
  };
  for (const [ruleKey, rx] of Object.entries(injectionRules)) {
    if (rx.test(normalized)) {
      injectionMatches.push(ruleKey);
      findings.push({ type: 'prompt_injection', rule: ruleKey, count: 1 });
    }
  }

  const dest = ALLOWED_DESTINATIONS.has(destinationType) ? destinationType : 'internal_console';
  const ch = ALLOWED_SOURCE_CHANNELS.has(String(sourceChannel || 'api').toLowerCase()) ? String(sourceChannel || 'api').toLowerCase() : 'api';
  const failClosed = dest === 'ai_vendor' || dest === 'export_bundle';
  const blocked = (failClosed && (piiCount > 0 || secretCount > 0 || injectionMatches.length > 0)) || injectionMatches.length > 0;

  let blockReasonCode: string | null = null;
  if (injectionMatches.length > 0) blockReasonCode = 'PROMPT_INJECTION_BLOCKED';
  else if (dest === 'ai_vendor' && (piiCount > 0 || secretCount > 0)) blockReasonCode = 'AI_VENDOR_PII_EXFILTRATION_BLOCKED';
  else if (dest === 'export_bundle' && (piiCount > 0 || secretCount > 0)) blockReasonCode = 'EXPORT_BUNDLE_PII_BLOCKED';

  return {
    destination_type: dest,
    source_channel: ch,
    blocked,
    block_reason_code: blockReasonCode,
    secret_matches_count: secretCount,
    pii_matches_count: piiCount,
    injection_matches: injectionMatches,
    findings,
    redacted_text: redacted,
  };
}

export function getSecurityOverview(ctx: ExpressKnowledgeCtx) {
  ensurePhaseUCollections();
  const s = store();
  const filterDept = (arr: any[]) => {
    if (!ctx.is_ceo && ctx.is_department_scoped && Array.isArray(ctx.scoped_departments) && ctx.scoped_departments.length > 0) {
      return arr.filter((r) => ctx.scoped_departments.includes(String(r.department_code || 'SEC').toUpperCase()));
    }
    return arr;
  };

  const events = filterDept(s.hacos_security_events || []).slice(0, 80);
  const flows = filterDept(s.hacos_privacy_data_flows || []).slice(0, 60);
  const evidence = filterDept(s.hacos_compliance_evidence || []).slice(0, 80);
  const reviews = filterDept(s.hacos_access_reviews || []).slice(0, 80);
  const retention = filterDept(s.hacos_retention_requests || []).slice(0, 80);

  return {
    ok: true as const,
    summary: {
      security_events_count: events.length,
      open_high_critical_events: events.filter((e) => e.status === 'open' && (e.severity === 'high' || e.severity === 'critical')).length,
      ai_vendor_exfiltration_blocks: events.filter((e) => e.category === 'pii_exfiltration_block').length,
      active_privacy_flows: flows.filter((f) => f.status === 'active').length,
      verified_controls_count: evidence.filter((e) => e.verification_status === 'verified').length,
      total_controls_count: evidence.length,
      pending_access_reviews: reviews.filter((r) => r.decision === 'pending').length,
      retention_requests_count: retention.length,
      audit_ledger_events_count: (s.hacos_audit_events || []).length,
      pending_governance_approvals: (s.hacos_approvals || []).filter((a: any) => a.status === 'pending').length,
      encryption_posture: 'HKDF+AES-256-GCM (Provider Vault & Outbound Secrets)',
      hash_chain_posture: 'SHA-256 Tamper-Evident Append Ledger Active',
    },
    security_events: events,
    privacy_data_flows: flows,
    compliance_evidence: evidence,
    access_reviews: reviews,
    retention_requests: retention,
  };
}

export function runSanitizeScan(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  ensurePhaseUCollections();
  const s = store();
  const dept = cleanDept(payload.department_code, 'SEC');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const rawText = String(payload.payload_text || '');
  if (!rawText.trim()) {
    return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'payload_text is required for security/DLP scan.' };
  }
  const dest = String(payload.destination_type || 'ai_vendor').trim();
  const sourceChannel = String(payload.source_channel || 'api').trim();
  const scan = scanAndSanitizeText(rawText, dest, sourceChannel);

  let category = 'posture_scan';
  let severity = 'low';
  let actionTaken = 'allowed_sanitized';
  if (scan.injection_matches.length > 0) {
    category = 'prompt_injection';
    severity = 'high';
    actionTaken = 'blocked';
  } else if ((dest === 'ai_vendor' || dest === 'export_bundle') && (scan.pii_matches_count > 0 || scan.secret_matches_count > 0)) {
    category = 'pii_exfiltration_block';
    severity = 'critical';
    actionTaken = 'blocked';
  } else if (scan.secret_matches_count > 0) {
    category = 'secret_redaction';
    severity = 'high';
    actionTaken = 'redacted';
  }

  const evId = newId('hse');
  const evCode = `SEC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const event = {
    id: evId,
    event_code: evCode,
    category,
    severity,
    action_taken: actionTaken,
    source_channel: scan.source_channel,
    department_code: dept,
    country_code: cleanCountry(payload.country_code || ctx.country_scope),
    actor_user_id: ctx.user_id,
    summary: `DLP/Injection Scan (${scan.destination_type} via ${scan.source_channel}): ${scan.pii_matches_count} PII, ${scan.secret_matches_count} secrets, ${scan.injection_matches.length} injection patterns`,
    redacted_payload: {
      destination_type: scan.destination_type,
      source_channel: scan.source_channel,
      findings: scan.findings,
      redacted_preview: scan.redacted_text.slice(0, 500),
    },
    status: scan.blocked ? 'open' : 'mitigated',
    resolved_by_user_id: null,
    resolved_at: null,
    created_at: new Date().toISOString(),
  };
  s.hacos_security_events.unshift(event);
  db.saveDatabase();

  appendSecurityAuditEvent(
    ctx,
    scan.blocked ? 'HACOS_SECURITY_PAYLOAD_BLOCKED' : 'HACOS_SECURITY_SCAN_COMPLETED',
    'security_event',
    evId,
    {
      event_code: evCode,
      category,
      destination_type: scan.destination_type,
      pii_matches_count: scan.pii_matches_count,
      secret_matches_count: scan.secret_matches_count,
      injection_matches: scan.injection_matches,
    },
    scan.blocked ? 'blocked' : 'success',
    dept
  );

  if (scan.blocked) {
    return {
      ok: false as const,
      status: 422,
      code: scan.block_reason_code || 'SECURITY_POLICY_BLOCKED',
      error: `Payload blocked by Phase U Security & Privacy Gate (${scan.block_reason_code || 'SECURITY_POLICY_BLOCKED'}).`,
      scan,
      security_event: event,
    };
  }

  return { ok: true as const, scan, security_event: event };
}

export function savePrivacyFlow(ctx: ExpressKnowledgeCtx, payload: Record<string, any>, id?: string) {
  ensurePhaseUCollections();
  const s = store();
  const dept = cleanDept(payload.department_code, 'COMP');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const name = String(payload.name || '').trim();
  const sourceTable = String(payload.source_table || '').trim();
  const dest = String(payload.destination_type || 'internal_console').trim();
  const redaction = String(payload.redaction_mode || 'strict_redact').trim();
  if (!name || !sourceTable) {
    return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'name and source_table are required.' };
  }
  if (!ALLOWED_DESTINATIONS.has(dest) || !ALLOWED_REDACTION_MODES.has(redaction)) {
    return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid destination_type or redaction_mode.' };
  }

  const aiBlocked = dest === 'ai_vendor' ? true : Boolean(payload.ai_vendor_pii_blocked ?? true);
  const now = new Date().toISOString();
  let row: any;
  if (id) {
    row = s.hacos_privacy_data_flows.find((f: any) => f.id === id);
    if (!row) return { ok: false as const, status: 404, code: 'NOT_FOUND', error: 'Privacy data flow not found.' };
    Object.assign(row, {
      name,
      source_table: sourceTable,
      destination_type: dest,
      redaction_mode: redaction,
      ai_vendor_pii_blocked: aiBlocked,
      pii_fields: Array.isArray(payload.pii_fields) ? payload.pii_fields : row.pii_fields,
      retention_days: Math.max(1, Math.min(3650, Number(payload.retention_days || row.retention_days || 365))),
      lawful_basis: String(payload.lawful_basis || row.lawful_basis || 'NDPA Art. 25'),
      department_code: dept,
      country_code: cleanCountry(payload.country_code || ctx.country_scope),
      status: ['active', 'paused', 'archived'].includes(payload.status) ? payload.status : row.status,
      last_verified_at: now,
      updated_at: now,
    });
  } else {
    row = {
      id: newId('hpdf'),
      flow_code: String(payload.flow_code || `FLOW_${crypto.randomBytes(3).toString('hex').toUpperCase()}`),
      name,
      source_table: sourceTable,
      destination_type: dest,
      pii_fields: Array.isArray(payload.pii_fields) ? payload.pii_fields : ['email', 'phone'],
      redaction_mode: redaction,
      ai_vendor_pii_blocked: aiBlocked,
      retention_days: Math.max(1, Math.min(3650, Number(payload.retention_days || 365))),
      lawful_basis: String(payload.lawful_basis || 'NDPA Art. 25 Contract & Legal Obligation'),
      department_code: dept,
      country_code: cleanCountry(payload.country_code || ctx.country_scope),
      status: ['active', 'paused', 'archived'].includes(payload.status) ? payload.status : 'active',
      last_verified_at: now,
      created_at: now,
      updated_at: now,
    };
    s.hacos_privacy_data_flows.unshift(row);
  }
  db.saveDatabase();
  appendSecurityAuditEvent(ctx, 'HACOS_PRIVACY_FLOW_SAVED', 'privacy_data_flow', row.id, { destination_type: dest, ai_vendor_pii_blocked: aiBlocked }, 'success', dept);
  return { ok: true as const, privacy_flow: row };
}

export function saveComplianceEvidence(ctx: ExpressKnowledgeCtx, payload: Record<string, any>, id?: string) {
  ensurePhaseUCollections();
  const s = store();
  const dept = cleanDept(payload.department_code, 'COMP');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const title = String(payload.title || '').trim();
  const controlRef = String(payload.control_ref || '').trim();
  const summary = String(payload.evidence_summary || '').trim();
  const framework = String(payload.framework || 'NDPA_NG').trim().toUpperCase();
  if (!title || !controlRef || !summary) {
    return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'title, control_ref, and evidence_summary are required.' };
  }
  if (!ALLOWED_FRAMEWORKS.has(framework)) {
    return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid compliance framework.' };
  }

  const vs = ['verified', 'in_review', 'gap_flagged', 'expired'].includes(payload.verification_status)
    ? payload.verification_status
    : 'in_review';
  const now = new Date().toISOString();
  let row: any;
  if (id) {
    row = s.hacos_compliance_evidence.find((e: any) => e.id === id);
    if (!row) return { ok: false as const, status: 404, code: 'NOT_FOUND', error: 'Compliance evidence not found.' };
    Object.assign(row, {
      framework,
      control_ref: controlRef,
      title,
      owner_role: String(payload.owner_role || row.owner_role || 'compliance_officer'),
      department_code: dept,
      country_code: cleanCountry(payload.country_code || ctx.country_scope),
      verification_status: vs,
      evidence_summary: summary,
      artifact_ref: payload.artifact_ref ?? row.artifact_ref,
      verified_by_user_id: vs === 'verified' ? ctx.user_id : row.verified_by_user_id,
      verified_at: vs === 'verified' ? now : row.verified_at,
      updated_at: now,
    });
  } else {
    row = {
      id: newId('hce'),
      evidence_code: String(payload.evidence_code || `EVD_${crypto.randomBytes(3).toString('hex').toUpperCase()}`),
      framework,
      control_ref: controlRef,
      title,
      owner_role: String(payload.owner_role || 'compliance_officer'),
      department_code: dept,
      country_code: cleanCountry(payload.country_code || ctx.country_scope),
      verification_status: vs,
      evidence_summary: summary,
      artifact_ref: payload.artifact_ref || null,
      verified_by_user_id: vs === 'verified' ? ctx.user_id : null,
      verified_at: vs === 'verified' ? now : null,
      created_at: now,
      updated_at: now,
    };
    s.hacos_compliance_evidence.unshift(row);
  }
  db.saveDatabase();
  appendSecurityAuditEvent(ctx, 'HACOS_COMPLIANCE_EVIDENCE_SAVED', 'compliance_evidence', row.id, { framework, control_ref: controlRef, verification_status: vs }, 'success', dept);
  return { ok: true as const, compliance_evidence: row };
}

export function createAccessReview(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  ensurePhaseUCollections();
  const s = store();
  const dept = cleanDept(payload.department_code, 'SEC');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const targetType = ['human_user', 'ai_employee', 'api_account', 'service_role'].includes(payload.target_type)
    ? payload.target_type
    : 'human_user';
  const targetId = String(payload.target_id || '').trim();
  const targetLabel = String(payload.target_label || '').trim();
  const findings = String(payload.findings_summary || '').trim();
  const decision = ['pending', 'certified', 'revoke_recommended', 'remediate'].includes(payload.decision)
    ? payload.decision
    : 'certified';

  if (!targetId || !targetLabel || !findings) {
    return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'target_id, target_label, and findings_summary are required.' };
  }

  if (targetType === 'human_user' && targetId === ctx.user_id) {
    appendSecurityAuditEvent(ctx, 'HACOS_SELF_ACCESS_REVIEW_BLOCKED', 'access_review', targetId, { reason: 'Actor cannot certify own privileges' }, 'blocked', dept);
    return { ok: false as const, status: 403, code: 'SELF_ACCESS_REVIEW_FORBIDDEN', error: 'Self-access review is forbidden. Another reviewer must certify your privileges.' };
  }

  const now = new Date().toISOString();
  const row = {
    id: newId('harv'),
    review_code: `REV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    target_type: targetType,
    target_id: targetId,
    target_label: targetLabel,
    department_code: dept,
    country_code: cleanCountry(payload.country_code || ctx.country_scope),
    reviewer_user_id: ctx.user_id,
    reviewer_name: ctx.full_name,
    decision,
    findings_summary: findings,
    reviewed_at: now,
    next_due_at: new Date(Date.now() + 90 * 86400 * 1000).toISOString(),
    created_at: now,
  };
  s.hacos_access_reviews.unshift(row);
  db.saveDatabase();
  appendSecurityAuditEvent(ctx, 'HACOS_ACCESS_REVIEW_RECORDED', 'access_review', row.id, { target_type: targetType, target_id: targetId, decision }, 'success', dept);
  return { ok: true as const, access_review: row };
}

export function exportDsarSubject(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  ensurePhaseUCollections();
  const s = store();
  const dept = cleanDept(payload.department_code, 'COMP');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const subjectUserId = String(payload.subject_user_id || '').trim();
  const subjectEmail = String(payload.subject_email || '').trim().toLowerCase();
  if (!subjectUserId && !subjectEmail) {
    return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'subject_user_id or subject_email is required.' };
  }

  const users: any[] = s.users || [];
  const userRow = subjectUserId
    ? users.find((u) => u.id === subjectUserId)
    : users.find((u) => String(u.email || '').toLowerCase() === subjectEmail);

  if (!userRow) {
    return { ok: false as const, status: 404, code: 'SUBJECT_NOT_FOUND', error: 'Subject user not found in authoritative users collection.' };
  }

  if (String(userRow.role || '').toLowerCase() === 'superadmin' && !ctx.is_ceo) {
    return { ok: false as const, status: 403, code: 'DSAR_CEO_EXPORT_FORBIDDEN', error: 'Non-CEO actors cannot export Primary CEO DSAR bundles.' };
  }

  const walletRow = (s.wallets || []).find((w: any) => w.user_id === userRow.id) || null;
  const txCount = (s.transactions || []).filter((t: any) => t.user_id === userRow.id).length;

  const emailStr = String(userRow.email || '');
  const maskedEmail = emailStr.replace(/(^.).*(@.*$)/, '$1***$2') || '***';
  const phoneStr = String(userRow.phone || '');
  const maskedPhone = phoneStr.length > 4 ? `${'*'.repeat(phoneStr.length - 4)}${phoneStr.slice(-4)}` : '****';

  const dsarBundle = {
    subject_user_id: userRow.id,
    full_name: userRow.full_name,
    email_masked: maskedEmail,
    phone_masked: maskedPhone,
    role: userRow.role,
    status: userRow.status,
    kyc_status: userRow.kyc_status || 'unverified',
    created_at: userRow.created_at,
    wallet_summary: walletRow
      ? {
          currency: walletRow.currency || 'NGN',
          balance: Number(walletRow.balance || 0),
          status: walletRow.status || 'active',
        }
      : null,
    transactions_count: txCount,
    redacted_fields_excluded: ['password_hash', 'pin_hash', 'nin', 'bvn', 'jwt_tokens', 'api_secrets'],
    exported_at_utc: new Date().toISOString(),
  };

  const now = new Date().toISOString();
  const reqRecord = {
    id: newId('hrr'),
    request_code: `DSAR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    request_type: 'dsar_export',
    subject_user_id: userRow.id,
    subject_email_masked: maskedEmail,
    department_code: dept,
    country_code: cleanCountry(payload.country_code || ctx.country_scope),
    lawful_basis: String(payload.lawful_basis || 'NDPA Part IV Data Subject Access Export'),
    status: 'completed',
    approval_id: null,
    approval_status: null,
    redacted_export: dsarBundle,
    requested_by_user_id: ctx.user_id,
    completed_by_user_id: ctx.user_id,
    notes: 'Generated secret-stripped DSAR export.',
    created_at: now,
    updated_at: now,
  };
  s.hacos_retention_requests.unshift(reqRecord);
  db.saveDatabase();
  appendSecurityAuditEvent(ctx, 'HACOS_DSAR_EXPORT_COMPLETED', 'retention_request', reqRecord.id, { request_code: reqRecord.request_code, subject_user_id: userRow.id }, 'success', dept);

  return { ok: true as const, retention_request: reqRecord, dsar_bundle: dsarBundle };
}

export function createRetentionRequest(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  ensurePhaseUCollections();
  const s = store();
  const dept = cleanDept(payload.department_code, 'COMP');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const reqType = ['anonymize', 'retention_archive', 'legal_hold'].includes(payload.request_type)
    ? payload.request_type
    : 'anonymize';
  const subjectUserId = String(payload.subject_user_id || '').trim();
  const lawfulBasis = String(payload.lawful_basis || '').trim();
  if (!subjectUserId || !lawfulBasis) {
    return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'subject_user_id and lawful_basis are required.' };
  }

  const userRow = (s.users || []).find((u: any) => u.id === subjectUserId);
  if (!userRow) {
    return { ok: false as const, status: 404, code: 'SUBJECT_NOT_FOUND', error: 'Subject user not found.' };
  }
  const maskedEmail = String(userRow.email || '').replace(/(^.).*(@.*$)/, '$1***$2') || '***';

  if (!Array.isArray(s.hacos_approvals)) s.hacos_approvals = [];
  const now = new Date().toISOString();
  const approvalId = newId('hap');
  s.hacos_approvals.unshift({
    id: approvalId,
    request_code: `APR-RET-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    action_type: `privacy_${reqType}`,
    target_type: 'user_privacy_retention',
    target_id: subjectUserId,
    tier: 4,
    department_code: dept,
    country_code: cleanCountry(payload.country_code || ctx.country_scope),
    requested_by_user_id: ctx.user_id,
    requested_by_name: ctx.full_name,
    reason: lawfulBasis,
    payload: { request_type: reqType, subject_user_id: subjectUserId, preserve_financial_ledger: true },
    payload_sha256: crypto.createHash('sha256').update(`${reqType}|${subjectUserId}|${lawfulBasis}`).digest('hex'),
    status: 'pending',
    created_at: now,
  });

  const row = {
    id: newId('hrr'),
    request_code: `RET-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    request_type: reqType,
    subject_user_id: subjectUserId,
    subject_email_masked: maskedEmail,
    department_code: dept,
    country_code: cleanCountry(payload.country_code || ctx.country_scope),
    lawful_basis: lawfulBasis,
    status: 'pending_approval',
    approval_id: approvalId,
    approval_status: 'pending',
    requested_by_user_id: ctx.user_id,
    completed_by_user_id: null,
    notes: String(payload.notes || 'Awaiting Tier 4 approval; financial ledger rows preserved.'),
    created_at: now,
    updated_at: now,
  };
  s.hacos_retention_requests.unshift(row);
  db.saveDatabase();
  appendSecurityAuditEvent(ctx, 'HACOS_RETENTION_REQUEST_QUEUED', 'retention_request', row.id, { request_type: reqType, approval_id: approvalId }, 'escalated', dept);

  return { ok: true as const, retention_request: row, approval_id: approvalId };
}

export function resolveSecurityEvent(ctx: ExpressKnowledgeCtx, id: string, payload: Record<string, any>) {
  ensurePhaseUCollections();
  const s = store();
  const row = (s.hacos_security_events || []).find((e: any) => e.id === id);
  if (!row) {
    return { ok: false as const, status: 404, code: 'NOT_FOUND', error: 'Security event not found.' };
  }
  const dept = cleanDept(row.department_code, 'SEC');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const nextStatus = ['mitigated', 'resolved'].includes(payload.status) ? payload.status : 'resolved';
  row.status = nextStatus;
  row.resolved_by_user_id = ctx.user_id;
  row.resolved_at = new Date().toISOString();
  db.saveDatabase();
  appendSecurityAuditEvent(ctx, 'HACOS_SECURITY_EVENT_RESOLVED', 'security_event', id, { status: nextStatus, notes: payload.notes || '' }, 'success', dept);
  return { ok: true as const, security_event: row };
}
