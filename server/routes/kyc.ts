/**
 * @file kyc.ts
 * Enterprise KYC (Know Your Customer), Customer Verification, and Transaction PIN System.
 * Implements Stage 4 Business Functionality:
 * 1. Configurable 4-tier KYC Levels (0: Unverified, 1: Basic, 2: Identity Verified, 3: Enhanced).
 * 2. Automated API Verification (2SureVerify / Veripine) and Manual Compliance Review.
 * 3. NDPR-compliant consent capture, data minimization, and sensitive identity protection.
 * 4. Dedicated Administrator KYC Management Dashboard endpoints.
 * 5. Service-specific PIN and KYC Level enforcement policy engine.
 * 6. Future Virtual Bank Account assignment and provisioning architecture.
 */

import { Router } from 'express';
import { db, User, KycSubmission, ServiceSecurityRule, VirtualAccountItem, isValidPinHash } from '../db/database.js';
import { parseToken, hasUserPermission, requireVerifiedEmail, verifyCustomerTransactionPin } from './auth.js';
import { validateUploadFile } from '../services/security.js';
import { sendEmail } from '../services/mailer.js';
import { verificationManager } from '../adapters/verification/VerificationAdapter.js';
import { CREDENTIALS } from '../config/credentials.js';
import { sanitizeCustomerError } from '../services/errorSanitizer.js';
import {
  buildCustomerVirtualAccountState,
  provisionCustomerVirtualAccount,
} from '../services/paystackDvaLocal.js';

export const kycRouter = Router();

// -------------------------------------------------------------
// Dedicated KYC Automated Verification Provider & Matching Helpers
// -------------------------------------------------------------

const ALLOWED_KYC_PROVIDERS = ['veripine', '2sureverify', 'thegreendome'] as const;
type KycProviderId = (typeof ALLOWED_KYC_PROVIDERS)[number];

type ProviderErrorType =
  | 'insufficient_funds'
  | 'identifier_restricted'
  | 'no_record_found'
  | 'invalid_identifier'
  | 'provider_timeout'
  | 'provider_unconfigured'
  | 'provider_error';

function kycProviderLabel(providerId: string): string {
  switch (String(providerId || '').toLowerCase().trim()) {
    case 'veripine':
      return 'Veripine';
    case '2sureverify':
      return '2SureVerify';
    case 'thegreendome':
      return 'TheGreenDome';
    default: {
      const clean = String(providerId || '').trim();
      return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Selected Provider';
    }
  }
}

function getSelectedKycProvider(): KycProviderId {
  const settings = (db.data as any)?.kyc_settings;
  const val = String(settings?.auto_verify_provider || '').toLowerCase().trim();
  if ((ALLOWED_KYC_PROVIDERS as readonly string[]).includes(val)) {
    return val as KycProviderId;
  }
  return 'veripine';
}

function hasKycProviderCredentials(providerId: KycProviderId, adapter: any): boolean {
  if (adapter && typeof adapter.hasCredentials === 'function') {
    return Boolean(adapter.hasCredentials());
  }
  const cfg = (db.data.provider_configs || []).find((p: any) => p.id === providerId);
  if (cfg?.api_key && String(cfg.api_key).trim() !== '') return true;
  if (providerId === 'veripine') {
    return Boolean(String(CREDENTIALS.verification.veripine.apiKey || process.env.VERIPINE_API_KEY || '').trim());
  }
  if (providerId === '2sureverify') {
    return Boolean(
      String(
        CREDENTIALS.verification.sureverify.apiKey ||
          process.env.TWOSUREVERIFY_API_KEY ||
          process.env.SUREVERIFY_API_KEY ||
          process.env['2SUREVERIFY_API_KEY'] ||
          ''
      ).trim()
    );
  }
  if (providerId === 'thegreendome') {
    return Boolean(String(CREDENTIALS.verification.thegreendome.apiKey || process.env.THEGREENDOME_API_KEY || '').trim());
  }
  return false;
}

function classifyProviderError(message: string, httpCode: number = 0, raw: unknown = null): ProviderErrorType {
  let rawText = '';
  if (typeof raw === 'string') rawText = raw;
  else if (raw && typeof raw === 'object') {
    try {
      rawText = JSON.stringify(raw);
    } catch {
      rawText = '';
    }
  }
  const combined = `${message || ''} ${rawText}`.trim();

  if (
    httpCode === 402 ||
    /insufficient|low\s*balance|not\s+enough|no\s+funds|fund.*wallet|credit.*low|wallet.*balance/i.test(combined)
  ) {
    return 'insufficient_funds';
  }
  if (/restricted\s+by\s+the\s+user|user.?restricted|verification\s+type\s+restricted|blocked\s+by\s+user/i.test(combined)) {
    return 'identifier_restricted';
  }
  if (
    httpCode === 404 ||
    /no\s+records?\s+found|record\s+not\s+found|not\s+found|does\s+not\s+exist|no\s+matching\s+identity/i.test(combined)
  ) {
    return 'no_record_found';
  }
  if (
    httpCode === 422 ||
    /valid\s+11[- ]digit|invalid\s+(?:nin|bvn)|must\s+be\s+(?:exactly\s+)?11/i.test(combined)
  ) {
    return 'invalid_identifier';
  }
  if (httpCode === 0 || httpCode === 504 || /timed?\s*out|timeout/i.test(combined)) {
    return 'provider_timeout';
  }
  if (httpCode === 503 && /not\s+configured|api\s+key/i.test(combined)) {
    return 'provider_unconfigured';
  }
  return 'provider_error';
}

function parseDateToYmd(rawDate?: string | null): string | null {
  const val = String(rawDate || '').trim();
  if (!val || ['null', 'undefined', 'n/a', '0000-00-00'].includes(val.toLowerCase())) {
    return null;
  }
  const iso = val.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (iso) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const dmy = val.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${dmy[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const ymdCompact = val.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (ymdCompact) {
    return `${ymdCompact[1]}-${ymdCompact[2]}-${ymdCompact[3]}`;
  }
  const monthNames: Record<string, string> = {
    jan: '01', january: '01',
    feb: '02', february: '02',
    mar: '03', march: '03',
    apr: '04', april: '04',
    may: '05',
    jun: '06', june: '06',
    jul: '07', july: '07',
    aug: '08', august: '08',
    sep: '09', sept: '09', september: '09',
    oct: '10', october: '10',
    nov: '11', november: '11',
    dec: '12', december: '12',
  };
  const dMonY = val.match(/^(\d{1,2})[-\s]([A-Za-z]+)[-\s](\d{4})$/);
  if (dMonY) {
    const mm = monthNames[dMonY[2].toLowerCase()];
    if (mm) {
      return `${dMonY[3]}-${mm}-${String(Number(dMonY[1])).padStart(2, '0')}`;
    }
  }
  const parsed = new Date(val);
  if (!Number.isNaN(parsed.getTime())) {
    const yyyy = parsed.getUTCFullYear();
    const mm = String(parsed.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(parsed.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  return null;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : Math.min(prev, dp[j], dp[j - 1]) + 1;
      prev = temp;
    }
  }
  return dp[n];
}

function tokenizeName(name: string): string[] {
  const honorifics = new Set(['mr', 'mrs', 'miss', 'ms', 'dr', 'prof', 'engr', 'alhaji', 'alhaja', 'chief', 'pastor', 'rev']);
  const cleaned = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const p of cleaned.split(' ')) {
    if (p.length <= 1 || honorifics.has(p) || seen.has(p)) continue;
    seen.add(p);
    tokens.push(p);
  }
  return tokens;
}

function namesMatch(candidateName: string, ...registryVariants: string[]): boolean {
  const candTokens = tokenizeName(candidateName);
  if (candTokens.length === 0) return false;
  for (const regVariant of registryVariants) {
    const regTokens = tokenizeName(regVariant);
    if (regTokens.length === 0) continue;
    let hits = 0;
    for (const ct of candTokens) {
      if (regTokens.includes(ct)) {
        hits++;
        continue;
      }
      if (ct.length >= 5) {
        for (const rt of regTokens) {
          if (rt.length >= 5 && levenshtein(ct, rt) === 1) {
            hits++;
            break;
          }
        }
      }
    }
    const requiredHits = Math.min(2, candTokens.length, regTokens.length);
    if (requiredHits > 0 && hits >= requiredHits) return true;
  }
  return false;
}

function pickNonEmptyField(src: any, keys: string[]): string {
  if (!src || typeof src !== 'object') return '';
  for (const k of keys) {
    const val = src[k];
    if (val === null || val === undefined || typeof val === 'object') continue;
    const str = String(val).trim();
    if (str !== '' && !['null', 'undefined'].includes(str.toLowerCase())) {
      return str;
    }
  }
  return '';
}

function evaluateKycMatch(
  rawPayload: any,
  submittedLegalName: string,
  accountFullName?: string | null,
  submittedDob?: string | null
) {
  const d =
    rawPayload && typeof rawPayload.data === 'object' && !Array.isArray(rawPayload.data)
      ? rawPayload.data
      : (rawPayload && typeof rawPayload === 'object' ? rawPayload : {});
  const src = d.user_data && typeof d.user_data === 'object' ? { ...d, ...d.user_data } : d;

  const firstName = pickNonEmptyField(src, ['firstname', 'firstName', 'first_name']);
  const middleName = pickNonEmptyField(src, ['middlename', 'middleName', 'middle_name', 'otherNames', 'other_names']);
  const surname = pickNonEmptyField(src, ['surname', 'lastName', 'last_name', 'lastname']);
  const nameOnCard = pickNonEmptyField(src, ['nameOnCard', 'name_on_card', 'full_legal_name', 'fullName', 'full_name']);
  const registryDobRaw = pickNonEmptyField(src, ['birthdate', 'dateOfBirth', 'dob', 'date_of_birth']);
  const gender = pickNonEmptyField(src, ['gender', 'sex']);
  const registryFullName = [firstName, middleName, surname].filter(Boolean).join(' ').trim();

  const registryHasName = Boolean(registryFullName || nameOnCard);
  const legalMatched = registryHasName && namesMatch(submittedLegalName, registryFullName, nameOnCard);
  const accountNameStr = String(accountFullName || '').trim();
  const accountMatched = accountNameStr === ''
    ? true
    : (registryHasName && namesMatch(accountNameStr, registryFullName, nameOnCard));

  const subYmd = parseDateToYmd(submittedDob);
  const regYmd = parseDateToYmd(registryDobRaw);
  let dobChecked = false;
  let dobMatched = true;
  if (subYmd !== null && registryDobRaw !== '') {
    dobChecked = true;
    dobMatched = regYmd !== null && subYmd === regYmd;
  }

  let reasonCode = 'matched';
  if (!registryHasName) reasonCode = 'incomplete_registry_data';
  else if (!legalMatched || !accountMatched) reasonCode = 'name_mismatch';
  else if (dobChecked && !dobMatched) reasonCode = 'dob_mismatch';

  const verified = registryHasName && legalMatched && accountMatched && dobMatched;

  return {
    verified,
    legal_name_matched: legalMatched,
    account_name_matched: accountMatched,
    name_matched: legalMatched,
    dob_checked: dobChecked,
    dob_matched: dobChecked ? dobMatched : null,
    registry_has_name: registryHasName,
    registry_name: (registryFullName || nameOnCard).toLowerCase(),
    registry_dob: registryDobRaw || undefined,
    gender: gender || undefined,
    first_name: firstName || undefined,
    surname: surname || undefined,
    reason_code: reasonCode,
  };
}

function executeSelectedKycLookup(
  providerId: KycProviderId,
  adapter: any,
  nin: string,
  bvn: string
) {
  const isNin = Boolean(nin);
  if (providerId === '2sureverify') {
    return isNin
      ? adapter.executeService('nin_v1', '/api/v1/nin_v1.php', { nin, slip_type: 'ninStandard' })
      : adapter.executeService('bvn_v1', '/api/v1/bvn_v1.php', { bvn, slip_type: 'bvnBasic' });
  }
  if (providerId === 'thegreendome') {
    return isNin
      ? adapter.executeService('nin_verification', '/nin/', { nin })
      : adapter.executeService('bvn_verification', '/bvn/', { bvn });
  }
  return isNin
    ? adapter.executeService('nin_verification', '/nin-verification', { nin })
    : adapter.executeService('bvn_verification', '/bvn-verification', { bvn });
}

async function buildKycProviderConfigPayload(checkBalances: boolean = false) {
  const selected = getSelectedKycProvider();
  const dbRows = new Map<string, any>();
  for (const row of (db.data.provider_configs || [])) {
    if (row && (ALLOWED_KYC_PROVIDERS as readonly string[]).includes(String(row.id || '').toLowerCase())) {
      dbRows.set(String(row.id).toLowerCase(), row);
    }
  }

  const catalog: Array<{
    id: KycProviderId;
    label: string;
    default_name: string;
    default_url: string;
    supports_balance_check: boolean;
  }> = [
    {
      id: 'veripine',
      label: 'Veripine',
      default_name: 'Veripine Identity API',
      default_url: 'https://veripine.com/api',
      supports_balance_check: true,
    },
    {
      id: '2sureverify',
      label: '2SureVerify',
      default_name: '2SureVerify Identity Gateway',
      default_url: 'https://2sureverify.com',
      supports_balance_check: false,
    },
    {
      id: 'thegreendome',
      label: 'TheGreenDome',
      default_name: 'TheGreenDome Identity Gateway',
      default_url: 'https://thegreendome.com.ng/api',
      supports_balance_check: false,
    },
  ];

  const providers = [];
  for (const meta of catalog) {
    const row = dbRows.get(meta.id);
    const adapter: any = verificationManager.getProvider(meta.id);
    const hasCreds = hasKycProviderCredentials(meta.id, adapter);
    let walletBalance: number | null = null;
    let balanceStatus = meta.supports_balance_check ? 'not_checked' : 'unsupported';
    let balanceMessage: string | null = null;

    if (checkBalances && hasCreds && meta.supports_balance_check && typeof adapter?.checkBalance === 'function') {
      const bal = await adapter.checkBalance();
      if (bal?.success) {
        walletBalance = Number(bal.balance ?? 0);
        balanceStatus = walletBalance <= 0 ? 'insufficient' : 'ok';
        balanceMessage = String(bal.message || 'Connected');
      } else {
        balanceStatus = 'error';
        balanceMessage = String(bal?.message || 'Balance check failed');
      }
    } else if (checkBalances && !hasCreds) {
      balanceStatus = 'unconfigured';
      balanceMessage = `${meta.label} API credentials are not configured.`;
    }

    providers.push({
      id: meta.id,
      label: meta.label,
      name: String(row?.name || meta.default_name),
      base_url: String(row?.base_url || adapter?.getBaseUrl?.() || meta.default_url),
      is_active: row ? row.is_active !== false : true,
      has_credentials: hasCreds,
      configured: hasCreds,
      selected: meta.id === selected,
      supports_balance_check: meta.supports_balance_check,
      wallet_balance: walletBalance,
      currency: meta.supports_balance_check ? 'NGN' : null,
      balance_status: balanceStatus,
      balance_message: balanceMessage,
    });
  }

  return {
    selected_provider: selected,
    selected_provider_label: kycProviderLabel(selected),
    allow_fallback: false,
    providers,
  };
}

// -------------------------------------------------------------
// Middlewares
// -------------------------------------------------------------

function requireAuth(req: any, res: any, next: any) {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(401).json({ error: 'User does not exist' });
  }
  if (user.status === 'suspended') {
    return res.status(403).json({ error: 'Account is suspended' });
  }
  req.user = user;
  next();
}

function requireAdmin(req: any, res: any, next: any) {
  requireAuth(req, res, () => {
    if (!['admin', 'staff', 'superadmin'].includes(req.user.role) || !hasUserPermission(req.user, 'kyc')) {
      return res.status(403).json({ error: 'Access denied. KYC compliance permission required.' });
    }
    next();
  });
}

function sanitizeUser(u: any) {
  if (!u) return u;
  const { password_hash, transaction_pin_hash, reset_password_token, reset_password_expires, ...safe } = u;
  return safe;
}

// -------------------------------------------------------------
// 1. CUSTOMER KYC ENDPOINTS
// -------------------------------------------------------------

// GET /api/kyc/status - Customer verification status, limits, and rules
kycRouter.get('/status', requireAuth, (req: any, res) => {
  const user = req.user;
  const currentTier = user.tier || 1;
  const submission = db.findKycSubmissionByUserId(user.id);
  const virtualAccount = db.getVirtualAccount(user.id);
  const rules = db.getServiceSecurityRules();

  const tierLimits = {
    0: { level: 0, name: 'Level 0 — Unverified', label: 'Level 0 — Unverified', daily_limit: 0, description: 'Restricted dashboard access. Verification required for financial operations.', allowed_services: ['Profile'] },
    1: { level: 1, name: 'Level 1 — Basic', label: 'Level 1 — Basic', daily_limit: 20000, description: 'Basic profile verified. Standard telecom and utility airtime vending.', allowed_services: ['Airtime', 'Data', 'Cable TV', 'Electricity'] },
    2: { level: 2, name: 'Level 2 — Identity Verified', label: 'Level 2 — Identity Verified', daily_limit: 200000, description: 'NIN / BVN verified with official document. High-speed VTU, Virtual Bank Account, and Digital Services.', allowed_services: ['All VTU', 'NIN/BVN Verification', 'Paystack Dedicated Bank Account', 'Printing Services'] },
    3: { level: 3, name: 'Level 3 — Enhanced Tier', label: 'Level 3 — Enhanced Tier', daily_limit: 2000000, description: 'Proof of address and biometric selfie verified. Enterprise volume and unrestricted digital utilities.', allowed_services: ['Unlimited Services', 'Modification & Enrolment', 'Priority Settlement'] },
  };
  const levelInfo = tierLimits[currentTier as keyof typeof tierLimits] || tierLimits[1];
  const virtualAccountState = buildCustomerVirtualAccountState(user, false);

  res.json({
    success: true,
    user: sanitizeUser(user),
    kyc_status: user.kyc_status,
    current_tier: currentTier,
    tier_info: levelInfo,
    level_info: levelInfo,
    submission: submission || null,
    active_submission: submission || null,
    has_transaction_pin: isValidPinHash(user.transaction_pin_hash),
    virtual_account: virtualAccountState.virtual_account || virtualAccount || null,
    virtual_account_state: virtualAccountState,
    service_security_rules: rules,
    rules,
  });
});

// POST /api/kyc/submit - Customer submits KYC identity verification
kycRouter.post('/submit', requireAuth, async (req: any, res) => {
  if (!requireVerifiedEmail(req, res)) return;
  try {
    const {
      target_level = 2,
      full_legal_name,
      date_of_birth,
      phone_number,
      residential_address,
      state,
      lga,
      nin,
      bvn,
      id_type,
      id_number,
      id_document_url,
      selfie_url,
      proof_of_address_url,
      consent_obtained,
    } = req.body;

    const numLevel = Number(target_level) as 1 | 2 | 3;
    if (![1, 2, 3].includes(numLevel)) {
      return res.status(400).json({ error: 'Target verification level must be 1, 2, or 3' });
    }

    // Strict NDPR Consent requirement
    if (consent_obtained !== true && consent_obtained !== 'true') {
      return res.status(400).json({
        error: 'Explicit customer consent is required under the Nigeria Data Protection Act (NDPR). You must acknowledge how your identity data is used.',
      });
    }

    // Level 1 Requirements
    if (!full_legal_name || !date_of_birth || !residential_address) {
      return res.status(400).json({ error: 'Full legal name, date of birth, and residential address are required for all KYC levels.' });
    }

    // Level 2 Requirements (Identity Verified)
    if (numLevel >= 2) {
      if (!id_type || !id_number) {
        return res.status(400).json({ error: 'Government ID type and ID number are required for Level 2 verification.' });
      }
      if (!nin && !bvn) {
        return res.status(400).json({ error: 'At least one sovereign identity number (NIN or BVN) is required for Level 2 verification.' });
      }
      if (nin && !/^\d{11}$/.test(String(nin).trim())) {
        return res.status(400).json({ error: 'National Identity Number (NIN) must be exactly 11 numeric digits.' });
      }
      if (bvn && !/^\d{11}$/.test(String(bvn).trim())) {
        return res.status(400).json({ error: 'Bank Verification Number (BVN) must be exactly 11 numeric digits.' });
      }
    }

    // Level 3 Requirements (Enhanced Tier)
    if (numLevel === 3) {
      if (!proof_of_address_url) {
        return res.status(400).json({ error: 'Proof of residential address (utility bill or bank statement within 3 months) is required for Level 3.' });
      }
      if (!selfie_url) {
        return res.status(400).json({ error: 'A live photograph or biometric selfie is required for Level 3 Enhanced verification.' });
      }
    }

    // Validate uploaded document URLs
    if (id_document_url) {
      const check = validateUploadFile(id_document_url);
      if (!check.valid) return res.status(400).json({ error: `Identity document file: ${check.error}` });
    }
    if (selfie_url) {
      const check = validateUploadFile(selfie_url);
      if (!check.valid) return res.status(400).json({ error: `Selfie photograph file: ${check.error}` });
    }
    if (proof_of_address_url) {
      const check = validateUploadFile(proof_of_address_url);
      if (!check.valid) return res.status(400).json({ error: `Proof of address file: ${check.error}` });
    }

    const submissionId = `kyc_sub_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const nowIso = new Date().toISOString();

    // Execute automated verification strictly via Admin-selected KYC provider (zero fallback).
    let automatedResult: any = null;
    let initialStatus: 'pending' | 'approved' = 'pending';
    let reviewNotes = 'Submitted for administrative compliance review.';
    let reviewerLabel = 'Automated Verification Engine';

    const cleanNin = nin ? String(nin).replace(/\D/g, '') : '';
    const cleanBvn = bvn ? String(bvn).replace(/\D/g, '') : '';

    if ((cleanNin || cleanBvn) && numLevel === 2) {
      const selectedProvider = getSelectedKycProvider();
      const selectedLabel = kycProviderLabel(selectedProvider);
      const idKind = cleanNin ? 'NIN' : 'BVN';
      reviewerLabel = `Automated ${selectedLabel} Engine`;

      try {
        const provider: any = verificationManager.getProvider(selectedProvider);
        if (!hasKycProviderCredentials(selectedProvider, provider)) {
          automatedResult = {
            verified: false,
            provider: selectedProvider,
            provider_label: selectedLabel,
            id_type_checked: idKind,
            reference: '',
            name_matched: false,
            dob_checked: false,
            dob_matched: null,
            reason_code: 'provider_unconfigured',
            error_type: 'provider_unconfigured',
            timestamp: nowIso,
          };
          reviewNotes = 'Submitted for compliance review. Automated verification could not be completed at this time.';
        } else {
          let blockedByBalance = false;
          if (typeof provider.checkBalance === 'function') {
            const balRes = await provider.checkBalance();
            const balErrType = classifyProviderError(String(balRes?.message || ''), Number(balRes?.http_status || 0), balRes?.raw);
            if ((balRes?.success && Number(balRes.balance) <= 0) || (!balRes?.success && balErrType === 'insufficient_funds')) {
              blockedByBalance = true;
              automatedResult = {
                verified: false,
                provider: selectedProvider,
                provider_label: selectedLabel,
                id_type_checked: idKind,
                reference: '',
                name_matched: false,
                dob_checked: false,
                dob_matched: null,
                reason_code: 'provider_unavailable',
                error_type: 'insufficient_funds',
                timestamp: nowIso,
              };
              reviewNotes = 'Submitted for manual compliance review. Automated verification is temporarily unavailable.';
            }
          }

          if (!blockedByBalance) {
            const autoCheck = await executeSelectedKycLookup(selectedProvider, provider, cleanNin, cleanBvn);
            if (autoCheck?.success && autoCheck.data) {
              const match = evaluateKycMatch(
                autoCheck.data,
                String(full_legal_name),
                req.user.full_name,
                String(date_of_birth || '')
              );
              automatedResult = {
                verified: match.verified,
                provider: selectedProvider,
                provider_label: selectedLabel,
                id_type_checked: idKind,
                reference: autoCheck.reference || `AUTO_${selectedProvider.toUpperCase()}_${Date.now()}`,
                name_matched: match.name_matched,
                dob_checked: match.dob_checked,
                dob_matched: match.dob_matched,
                reason_code: match.reason_code,
                registry_name: match.registry_name || undefined,
                timestamp: nowIso,
              };

              if (match.verified) {
                initialStatus = 'approved';
                reviewNotes = 'Automated identity verification passed with matching legal details. Instant Tier 2 upgrade.';
              } else if (match.reason_code === 'dob_mismatch') {
                reviewNotes = 'Submitted for compliance review. Your date of birth did not match the identity registry record.';
              } else if (match.reason_code === 'incomplete_registry_data') {
                reviewNotes = 'Submitted for compliance review. Registry returned incomplete identity details for automated matching.';
              } else {
                reviewNotes = 'Submitted for compliance review. Your submitted name did not match the identity registry record.';
              }
            } else {
              const httpCode = Number(autoCheck?.http_status || 0);
              const errType = classifyProviderError(String(autoCheck?.message || ''), httpCode, autoCheck?.raw_response);
              automatedResult = {
                verified: false,
                provider: selectedProvider,
                provider_label: selectedLabel,
                id_type_checked: idKind,
                reference: autoCheck?.reference || '',
                name_matched: false,
                dob_checked: false,
                dob_matched: null,
                reason_code: errType === 'insufficient_funds' ? 'provider_unavailable' : errType,
                error_type: errType,
                timestamp: nowIso,
              };
              if (errType === 'no_record_found') {
                reviewNotes = `No matching identity record was found for the submitted ${idKind}. Your submission has been routed for manual review.`;
              } else if (errType === 'identifier_restricted') {
                reviewNotes = `Automated lookup is restricted for this ${idKind}. Your submission has been routed for manual compliance review.`;
              } else if (errType === 'invalid_identifier') {
                reviewNotes = `The submitted ${idKind} could not be validated. Please ensure it is a valid 11-digit ${idKind}.`;
              } else {
                reviewNotes = 'Submitted for manual compliance review. Automated verification is temporarily unavailable.';
              }
            }
          }
        }
      } catch {
        initialStatus = 'pending';
        reviewNotes = 'Submitted for manual compliance review. Automated verification is temporarily unavailable.';
      }
    }

    const newSubmission: KycSubmission = {
      id: submissionId,
      user_id: req.user.id,
      user_email: req.user.email,
      user_name: req.user.full_name,
      target_level: numLevel,
      status: initialStatus,
      verification_method: automatedResult && automatedResult.reference ? 'automated' : 'manual',
      verification_reference: automatedResult?.reference || `MAN_${Date.now()}`,
      full_legal_name: String(full_legal_name).trim(),
      date_of_birth: String(date_of_birth).trim(),
      phone_number: String(phone_number || req.user.phone_number).trim(),
      email: req.user.email,
      residential_address: String(residential_address).trim(),
      state: String(state || '').trim(),
      lga: String(lga || '').trim(),
      nin: cleanNin || undefined,
      bvn: cleanBvn || undefined,
      id_type: id_type || 'nin_slip',
      id_number: id_number ? String(id_number).trim() : 'N/A',
      id_document_url: id_document_url ? String(id_document_url).trim() : undefined,
      selfie_url,
      proof_of_address_url,
      consent_obtained: true,
      consent_timestamp: nowIso,
      submitted_at: nowIso,
      reviewed_at: initialStatus === 'approved' ? nowIso : undefined,
      reviewer_name: initialStatus === 'approved' ? 'Automated Verification Engine' : undefined,
      review_notes: reviewNotes,
      automated_verification_result: automatedResult,
      review_history: [
        {
          id: `rh_${Date.now()}`,
          action: 'submitted',
          reviewer: 'Customer Self-Service',
          notes: `Submitted Level ${numLevel} verification package.`,
          timestamp: nowIso,
        },
      ],
    };

    if (initialStatus === 'approved') {
      newSubmission.review_history?.push({
        id: `rh_${Date.now() + 1}`,
        action: 'approved',
        reviewer: reviewerLabel,
        notes: reviewNotes,
        timestamp: nowIso,
      });
    }

    db.createKycSubmission(newSubmission);

    // Update customer entity
    const userUpdates: Partial<User> = {
      full_name: newSubmission.full_legal_name,
      address: newSubmission.residential_address,
      state: newSubmission.state,
      lga: newSubmission.lga,
      dob: newSubmission.date_of_birth,
      kyc_status: initialStatus === 'approved' ? 'verified' : 'pending',
    };
    if (newSubmission.nin) userUpdates.nin = newSubmission.nin;
    if (newSubmission.bvn) userUpdates.bvn = newSubmission.bvn;
    if (initialStatus === 'approved') {
      userUpdates.tier = numLevel;
    }

    const updatedUser = db.updateUser(req.user.id, userUpdates);

    // Audit log & Notifications
    db.logAudit('KYC_SUBMISSION_CREATED', {
      submissionId,
      targetLevel: numLevel,
      status: initialStatus,
      method: newSubmission.verification_method,
    }, req.user.id, req.user.email);

    db.addNotification(
      req.user.id,
      initialStatus === 'approved' ? `KYC Level ${numLevel} Verified!` : `KYC Level ${numLevel} Under Review`,
      initialStatus === 'approved'
        ? `Congratulations! Your identity was verified automatically. Your account is now upgraded to Tier ${numLevel}.`
        : `Your Level ${numLevel} documentation was received and is currently under compliance review by our verification desk.`,
      initialStatus === 'approved' ? 'success' : 'info'
    );

    sendEmail(
      req.user.email,
      initialStatus === 'approved' ? 'KYC Verification Approved' : 'KYC Verification Submitted',
      `<div style="font-family: Arial, sans-serif; padding: 20px;">
        <h3>${initialStatus === 'approved' ? 'Verification Approved' : 'Verification Under Review'}</h3>
        <p>Hello ${newSubmission.full_legal_name},</p>
        <p>${reviewNotes}</p>
        <p><strong>Reference:</strong> ${newSubmission.verification_reference}</p>
        <p><strong>Submitted Tier:</strong> Level ${numLevel}</p>
      </div>`
    ).catch(() => {});

    res.status(201).json({
      success: true,
      message: initialStatus === 'approved'
        ? `Verification approved automatically! Upgraded to KYC Level ${numLevel}.`
        : `KYC submission received successfully. Status: PENDING review by compliance officer.`,
      submission: newSubmission,
      user: sanitizeUser(updatedUser),
    });
  } catch (err: any) {
    res.status(500).json({ error: sanitizeCustomerError(err?.message) });
  }
});

// -------------------------------------------------------------
// 2. TRANSACTION AUTHORIZATION & PIN VERIFICATION PIPELINE
// -------------------------------------------------------------

// POST /api/kyc/authorize-purchase - Comprehensive step 1-11 purchase authorization check
kycRouter.post('/authorize-purchase', requireAuth, (req: any, res) => {
  if (!requireVerifiedEmail(req, res)) return;
  const { serviceKey, pin, amount } = req.body;
  const user = req.user;
  const numAmount = Number(amount || 0);

  if (!serviceKey) {
    return res.status(400).json({ error: 'Service key is required for purchase authorization' });
  }

  // 1. Fetch service security rule
  const rule = db.getServiceSecurityRule(serviceKey);
  const minKycLevel = rule ? rule.min_kyc_level : 1;
  const requiresPin = rule ? rule.requires_pin : true;
  const userKycLevel = user.tier || 1;

  // 2. Check KYC Level Eligibility
  if (userKycLevel < minKycLevel) {
    return res.status(403).json({
      error: `Access Denied: This service requires KYC Level ${minKycLevel}. Your current verification tier is Level ${userKycLevel}. Please upgrade your KYC verification in the KYC Portal.`,
      code: 'KYC_TIER_INSUFFICIENT',
      required_level: minKycLevel,
      current_level: userKycLevel,
    });
  }

  // 3. Check Transaction PIN requirement (unified lockout + dynamic length)
  if (requiresPin) {
    if (!verifyCustomerTransactionPin(req, res, user, pin)) {
      return;
    }
  }

  // 4. Check Wallet Balance
  if (numAmount > 0 && user.wallet_balance < numAmount) {
    return res.status(400).json({
      error: `Insufficient wallet balance. Total debit is ₦${numAmount.toLocaleString()}, but your balance is ₦${user.wallet_balance.toLocaleString()}. Please fund your wallet.`,
      code: 'INSUFFICIENT_FUNDS',
      required: numAmount,
      balance: user.wallet_balance,
    });
  }

  // 5. Authorized!
  res.json({
    success: true,
    authorized: true,
    service_key: serviceKey,
    user_id: user.id,
    current_tier: userKycLevel,
    requires_pin: requiresPin,
    message: 'Purchase pre-authorization verified successfully.',
  });
});

// -------------------------------------------------------------
// 3. PAYSTACK DEDICATED VIRTUAL ACCOUNTS (DVA)
// -------------------------------------------------------------

// GET /api/kyc/virtual-account - Retrieve customer Paystack DVA state
kycRouter.get('/virtual-account', requireAuth, (req: any, res) => {
  const syncPending = req.query.sync === '1' || req.query.sync === 'true' || req.query.sync_pending === '1';
  res.json(buildCustomerVirtualAccountState(req.user, syncPending));
});

// POST /api/kyc/virtual-account/provision - Request Paystack DVA assignment
kycRouter.post('/virtual-account/provision', requireAuth, (req: any, res) => {
  if (!requireVerifiedEmail(req, res)) return;
  try {
    const result = provisionCustomerVirtualAccount(req.user, req.body || {});
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Unable to provision Paystack Dedicated Virtual Account right now.' });
  }
});

// -------------------------------------------------------------
// 4. ADMINISTRATOR KYC DASHBOARD & REVIEW WORKFLOW
// -------------------------------------------------------------

// GET /api/kyc/admin/submissions - List KYC submissions with filters
kycRouter.get('/admin/submissions', requireAdmin, (req: any, res) => {
  const { status, level, search } = req.query;
  const submissions = db.getKycSubmissions({
    status: status ? String(status) : undefined,
    level: level ? String(level) : undefined,
    search: search ? String(search) : undefined,
  });

  const all = db.data.kyc_submissions || [];
  const metrics = {
    total: all.length,
    pending: all.filter(s => s.status === 'pending').length,
    approved: all.filter(s => s.status === 'approved').length,
    rejected: all.filter(s => s.status === 'rejected').length,
    info_requested: all.filter(s => s.status === 'info_requested').length,
  };

  res.json({
    success: true,
    metrics,
    count: submissions.length,
    submissions,
  });
});

// GET /api/kyc/admin/submissions/:id - Detailed submission inspection
kycRouter.get('/admin/submissions/:id', requireAdmin, (req: any, res) => {
  const submission = db.findKycSubmissionById(req.params.id);
  if (!submission) {
    return res.status(404).json({ error: 'KYC submission not found' });
  }

  const user = db.findUserById(submission.user_id);
  const txns = (db.data.transactions || []).filter(t => t.user_id === submission.user_id).slice(0, 5);

  res.json({
    success: true,
    submission,
    customer: sanitizeUser(user),
    recent_transactions: txns,
  });
});

// POST /api/kyc/admin/submissions/:id/review - Compliance officer decision
kycRouter.post('/admin/submissions/:id/review', requireAdmin, (req: any, res) => {
  const submission = db.findKycSubmissionById(req.params.id);
  if (!submission) {
    return res.status(404).json({ error: 'KYC submission not found' });
  }

  const { action, assigned_tier, review_notes, rejection_reason, additional_info_requested } = req.body;

  if (!['approve', 'reject', 'request_info'].includes(action)) {
    return res.status(400).json({ error: 'Action must be approve, reject, or request_info' });
  }

  const nowIso = new Date().toISOString();
  const reviewerName = req.user.full_name || 'Compliance Officer';
  const targetUser = db.findUserById(submission.user_id);

  if (action === 'approve') {
    const tier = Number(assigned_tier || submission.target_level) as 1 | 2 | 3;
    submission.status = 'approved';
    submission.reviewed_at = nowIso;
    submission.reviewer_id = req.user.id;
    submission.reviewer_email = req.user.email;
    submission.reviewer_name = reviewerName;
    submission.review_notes = review_notes || `Approved to Level ${tier} by compliance officer.`;

    if (!submission.review_history) submission.review_history = [];
    submission.review_history.push({
      id: `rh_${Date.now()}`,
      action: 'approved',
      reviewer: reviewerName,
      notes: submission.review_notes || 'Approved to Level ' + tier,
      timestamp: nowIso,
    });

    // Upgrade customer in database
    if (targetUser) {
      targetUser.kyc_status = 'verified';
      targetUser.tier = tier;
      targetUser.kyc_level = tier;
      targetUser.updated_at = nowIso;
    }

    db.addNotification(
      submission.user_id,
      `KYC Level ${tier} Approved!`,
      `Your identity documents have been approved by the compliance desk. Your account is now upgraded to Tier ${tier}.`,
      'success'
    );
  } else if (action === 'reject') {
    if (!rejection_reason) {
      return res.status(400).json({ error: 'A specific reason is required to reject a customer verification submission.' });
    }

    submission.status = 'rejected';
    submission.reviewed_at = nowIso;
    submission.reviewer_id = req.user.id;
    submission.reviewer_email = req.user.email;
    submission.reviewer_name = reviewerName;
    submission.rejection_reason = rejection_reason;
    submission.review_notes = review_notes || `Declined: ${rejection_reason}`;

    if (!submission.review_history) submission.review_history = [];
    submission.review_history.push({
      id: `rh_${Date.now()}`,
      action: 'rejected',
      reviewer: reviewerName,
      notes: rejection_reason,
      timestamp: nowIso,
    });

    if (targetUser) {
      targetUser.kyc_status = 'rejected';
      targetUser.updated_at = nowIso;
    }

    db.addNotification(
      submission.user_id,
      'KYC Verification Rejected',
      `Your identity submission was declined. Reason: ${rejection_reason}. Please correct and re-submit in the KYC Portal.`,
      'alert'
    );
  } else if (action === 'request_info') {
    if (!additional_info_requested) {
      return res.status(400).json({ error: 'Please specify the exact additional information or documents needed.' });
    }

    submission.status = 'info_requested';
    submission.reviewed_at = nowIso;
    submission.reviewer_id = req.user.id;
    submission.reviewer_name = reviewerName;
    submission.additional_info_requested = additional_info_requested;
    submission.review_notes = `Action required: ${additional_info_requested}`;

    if (!submission.review_history) submission.review_history = [];
    submission.review_history.push({
      id: `rh_${Date.now()}`,
      action: 'info_requested',
      reviewer: reviewerName,
      notes: additional_info_requested,
      timestamp: nowIso,
    });

    db.addNotification(
      submission.user_id,
      'Additional KYC Information Requested',
      `The verification desk requires additional documentation: "${additional_info_requested}". Please visit your KYC portal to update.`,
      'warning'
    );
  }

  db.saveDatabase();

  db.logAudit('KYC_COMPLIANCE_REVIEW', {
    submissionId: submission.id,
    targetUserId: submission.user_id,
    action,
    notes: review_notes || rejection_reason || additional_info_requested,
  }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: `KYC submission updated to ${submission.status.toUpperCase()}`,
    submission,
  });
});

// GET /api/kyc/admin/provider-config - Load dedicated automated KYC provider configuration
kycRouter.get('/admin/provider-config', requireAdmin, async (req: any, res) => {
  try {
    const checkBalances = ['1', 'true', 'yes'].includes(String(req.query.check_balance || '').toLowerCase());
    const payload = await buildKycProviderConfigPayload(checkBalances);
    res.json({
      success: true,
      message: 'KYC provider configuration loaded.',
      ...payload,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to load KYC provider configuration.',
    });
  }
});

// PUT /api/kyc/admin/provider-config - Select the single automated KYC provider (no fallback)
kycRouter.put('/admin/provider-config', requireAdmin, async (req: any, res) => {
  const provider = String(req.body?.provider || '').toLowerCase().trim();
  if (!(ALLOWED_KYC_PROVIDERS as readonly string[]).includes(provider)) {
    return res.status(422).json({
      success: false,
      error: 'Invalid KYC verification provider selected. Choose Veripine, 2SureVerify, or TheGreenDome.',
      message: 'Invalid KYC verification provider selected. Choose Veripine, 2SureVerify, or TheGreenDome.',
    });
  }

  const previous = getSelectedKycProvider();
  const dataRef: any = db.data;
  if (!dataRef.kyc_settings || typeof dataRef.kyc_settings !== 'object') {
    dataRef.kyc_settings = {};
  }
  dataRef.kyc_settings.auto_verify_provider = provider;
  db.saveDatabase();

  db.logAudit('ADMIN_KYC_PROVIDER_CHANGED', {
    previous_provider: previous,
    selected_provider: provider,
    allow_fallback: false,
  }, req.user.id, req.user.email);

  const label = kycProviderLabel(provider);
  const payload = await buildKycProviderConfigPayload(false);
  res.json({
    success: true,
    message: `Automated KYC verification provider updated to ${label}. No automatic fallback is enabled.`,
    ...payload,
  });
});

// POST /api/kyc/admin/submissions/:id/auto-verify - Run automated check exclusively via selected KYC provider
kycRouter.post('/admin/submissions/:id/auto-verify', requireAdmin, async (req: any, res) => {
  const submission = db.findKycSubmissionById(req.params.id);
  if (!submission) {
    return res.status(404).json({ error: 'KYC submission not found' });
  }

  const nin = String(submission.nin || '').replace(/\D/g, '').trim();
  const bvn = String(submission.bvn || '').replace(/\D/g, '').trim();
  if (!nin && !bvn) {
    return res.status(400).json({ error: 'Submission does not contain a NIN or BVN for automated verification' });
  }

  const isNin = Boolean(nin);
  const idKind = isNin ? 'NIN' : 'BVN';
  const providerId = getSelectedKycProvider();
  const providerLabel = kycProviderLabel(providerId);
  const insufficientFundsMsg = `Insufficient funds in ${providerLabel} provider wallet. Please fund the provider wallet.`;
  const startTime = Date.now();

  try {
    // Strictly instantiate ONLY the Admin-selected provider — zero automatic fallback under any circumstances.
    const adapter: any = verificationManager.getProvider(providerId);
    if (!adapter || !hasKycProviderCredentials(providerId, adapter)) {
      db.logAudit('ADMIN_KYC_AUTO_VERIFY_FAILED', {
        submission_id: submission.id,
        customer_id: submission.user_id,
        provider: providerId,
        reason: 'provider_unconfigured',
      }, req.user.id, req.user.email);
      return res.status(503).json({
        success: false,
        error: `${providerLabel} API key is not configured for automated KYC verification.`,
        message: `${providerLabel} API key is not configured for automated KYC verification.`,
        code: 'KYC_PROVIDER_UNCONFIGURED',
        error_type: 'provider_unconfigured',
        provider: providerId,
        provider_label: providerLabel,
      });
    }

    // Pre-check provider wallet balance when supported (Veripine).
    if (typeof adapter.checkBalance === 'function') {
      const balRes = await adapter.checkBalance();
      const balErrType = classifyProviderError(String(balRes?.message || ''), Number(balRes?.http_status || 0), balRes?.raw);
      const balExhausted =
        (balRes?.success && Number(balRes.balance) <= 0) ||
        (!balRes?.success && balErrType === 'insufficient_funds');

      if (balExhausted) {
        db.logAudit('ADMIN_KYC_AUTO_VERIFY_FAILED', {
          submission_id: submission.id,
          customer_id: submission.user_id,
          provider: providerId,
          reason: 'insufficient_funds',
        }, req.user.id, req.user.email);
        return res.status(402).json({
          success: false,
          error: insufficientFundsMsg,
          message: insufficientFundsMsg,
          code: 'KYC_PROVIDER_INSUFFICIENT_FUNDS',
          error_type: 'insufficient_funds',
          provider: providerId,
          provider_label: providerLabel,
        });
      }
    }

    const result = await executeSelectedKycLookup(providerId, adapter, nin, bvn);
    const latency = Date.now() - startTime;

    if (!result?.success) {
      const httpCode = Number(result?.http_status || 0);
      const errMsg = String(result?.message || `${providerLabel} automated verification check failed.`);
      const errorType = classifyProviderError(errMsg, httpCode, result?.raw_response);

      db.logAudit('ADMIN_KYC_AUTO_VERIFY_FAILED', {
        submission_id: submission.id,
        customer_id: submission.user_id,
        provider: providerId,
        reason: errorType,
        http_code: httpCode || 502,
      }, req.user.id, req.user.email);

      if (errorType === 'insufficient_funds') {
        return res.status(402).json({
          success: false,
          error: insufficientFundsMsg,
          message: insufficientFundsMsg,
          code: 'KYC_PROVIDER_INSUFFICIENT_FUNDS',
          error_type: 'insufficient_funds',
          provider: providerId,
          provider_label: providerLabel,
          latency_ms: latency,
        });
      }
      if (errorType === 'no_record_found') {
        const msg = `No matching identity record was found for the submitted ${idKind} via ${providerLabel}. Please verify the ${idKind} digits or inspect the uploaded document manually.`;
        return res.status(404).json({
          success: false,
          error: msg,
          message: msg,
          code: 'KYC_NO_RECORD_FOUND',
          error_type: 'no_record_found',
          id_type: idKind,
          provider: providerId,
          provider_label: providerLabel,
          latency_ms: latency,
        });
      }
      if (errorType === 'identifier_restricted') {
        const msg = `The submitted ${idKind} is restricted by the holder for automated checks via ${providerLabel}. Manual compliance review is required.`;
        return res.status(403).json({
          success: false,
          error: msg,
          message: msg,
          code: 'KYC_IDENTIFIER_RESTRICTED',
          error_type: 'identifier_restricted',
          id_type: idKind,
          provider: providerId,
          provider_label: providerLabel,
          latency_ms: latency,
        });
      }
      if (errorType === 'invalid_identifier') {
        const msg = `The submitted ${idKind} was rejected as invalid by ${providerLabel}. Ensure it is a valid 11-digit ${idKind}.`;
        return res.status(422).json({
          success: false,
          error: msg,
          message: msg,
          code: 'KYC_INVALID_IDENTIFIER',
          error_type: 'invalid_identifier',
          id_type: idKind,
          provider: providerId,
          provider_label: providerLabel,
          latency_ms: latency,
        });
      }
      if (errorType === 'provider_timeout') {
        const msg = `Technical timeout while querying ${providerLabel} for ${idKind} verification. Please retry shortly.`;
        return res.status(504).json({
          success: false,
          error: msg,
          message: msg,
          code: 'KYC_PROVIDER_TIMEOUT',
          error_type: 'provider_timeout',
          id_type: idKind,
          provider: providerId,
          provider_label: providerLabel,
          latency_ms: latency,
        });
      }

      const statusCode = httpCode >= 400 ? httpCode : 502;
      const techMsg = `${providerLabel} technical error: ${errMsg}`;
      return res.status(statusCode).json({
        success: false,
        error: techMsg,
        message: techMsg,
        code: 'KYC_PROVIDER_ERROR',
        error_type: 'provider_error',
        id_type: idKind,
        provider: providerId,
        provider_label: providerLabel,
        latency_ms: latency,
      });
    }

    const match = evaluateKycMatch(
      result.data,
      String(submission.full_legal_name || ''),
      null,
      String(submission.date_of_birth || '')
    );

    const verificationStatus = match.verified
      ? 'VERIFIED'
      : match.reason_code === 'dob_mismatch'
        ? 'DOB_MISMATCH'
        : match.reason_code === 'incomplete_registry_data'
          ? 'INCOMPLETE_DATA'
          : 'MISMATCH';

    submission.automated_verification_result = {
      verified: match.verified,
      provider: providerId,
      provider_label: providerLabel,
      id_type_checked: idKind,
      reference: result.reference || `KYC_AUTO_${Date.now()}`,
      name_matched: match.name_matched,
      dob_checked: match.dob_checked,
      dob_matched: match.dob_matched,
      reason_code: match.reason_code,
      registry_name: match.registry_name || undefined,
      timestamp: new Date().toISOString(),
    };
    db.saveDatabase();

    db.logAudit('ADMIN_KYC_AUTO_VERIFIED', {
      submission_id: submission.id,
      customer_id: submission.user_id,
      provider: providerId,
      id_type_checked: idKind,
      verified: match.verified,
      reason_code: match.reason_code,
    }, req.user.id, req.user.email);

    const message =
      match.reason_code === 'matched'
        ? `Identity validated via ${providerLabel} (${idKind}). Submitted details match registry record.`
        : match.reason_code === 'dob_mismatch'
          ? `Lookup via ${providerLabel} matched legal name, but submitted Date of Birth differs from registry record.`
          : match.reason_code === 'incomplete_registry_data'
            ? `Lookup succeeded via ${providerLabel}, but registry returned incomplete name details for manual review.`
            : `Query completed via ${providerLabel}, but submitted legal name differs from ${idKind} registry record (genuine mismatch).`;

    res.json({
      success: true,
      provider: providerId,
      provider_label: providerLabel,
      id_type_checked: idKind,
      latency_ms: latency,
      verified: match.verified,
      verification_status: verificationStatus,
      name_match: match.name_matched,
      dob_checked: match.dob_checked,
      dob_matched: match.dob_matched,
      reason_code: match.reason_code,
      result: submission.automated_verification_result,
      registry_data: {
        firstname: match.first_name,
        surname: match.surname,
        birthdate: match.registry_dob,
        gender: match.gender,
      },
      message,
    });
  } catch (err: any) {
    const errMsg = String(err?.message || 'Automated verification check failed');
    const errorType = classifyProviderError(errMsg);
    if (errorType === 'insufficient_funds') {
      db.logAudit('ADMIN_KYC_AUTO_VERIFY_FAILED', {
        submission_id: submission.id,
        customer_id: submission.user_id,
        provider: providerId,
        reason: 'insufficient_funds',
      }, req.user.id, req.user.email);
      return res.status(402).json({
        success: false,
        error: insufficientFundsMsg,
        message: insufficientFundsMsg,
        code: 'KYC_PROVIDER_INSUFFICIENT_FUNDS',
        error_type: 'insufficient_funds',
        provider: providerId,
        provider_label: providerLabel,
      });
    }
    res.status(errorType === 'provider_timeout' ? 504 : 500).json({
      success: false,
      error: `${providerLabel} technical error: ${errMsg}`,
      message: `${providerLabel} technical error: ${errMsg}`,
      code: errorType === 'provider_timeout' ? 'KYC_PROVIDER_TIMEOUT' : 'KYC_PROVIDER_ERROR',
      error_type: errorType,
      provider: providerId,
      provider_label: providerLabel,
    });
  }
});

// -------------------------------------------------------------
// 5. SERVICE SECURITY & PIN CONFIGURATION ENDPOINTS
// -------------------------------------------------------------

// GET /api/kyc/admin/service-rules
kycRouter.get('/admin/service-rules', requireAdmin, (req, res) => {
  res.json({
    success: true,
    rules: db.getServiceSecurityRules(),
  });
});

// PUT /api/kyc/admin/service-rules/:key
kycRouter.put('/admin/service-rules/:key', requireAdmin, (req: any, res) => {
  const { requires_pin, min_kyc_level, daily_limit, description } = req.body;
  const updates: Partial<ServiceSecurityRule> = {};

  if (requires_pin !== undefined) updates.requires_pin = Boolean(requires_pin);
  if (min_kyc_level !== undefined) updates.min_kyc_level = Number(min_kyc_level) as any;
  if (daily_limit !== undefined) updates.daily_limit = Number(daily_limit);
  if (description !== undefined) updates.description = String(description);
  updates.updated_by = req.user.email;

  const updated = db.updateServiceSecurityRule(req.params.key, updates);
  if (!updated) {
    return res.status(404).json({ error: 'Service security rule not found' });
  }

  db.logAudit('SERVICE_SECURITY_RULE_UPDATED', {
    serviceKey: req.params.key,
    updates,
  }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: `Security & PIN policy for "${updated.service_name}" updated successfully`,
    rule: updated,
  });
});
