/**
 * @file VerificationAdapter.ts
 * Reusable Identity Verification Provider Adapter.
 * Integrates 2SureVerify (Primary) and Veripine (Secondary) with official endpoint mappings,
 * normalized response shapes, slip generation, transaction logging, and robust failure recovery.
 */

import { CREDENTIALS } from '../../config/credentials.js';
import { db, ProviderLog } from '../../db/database.js';
import {
  THEGREENDOME_SUPPORTED_ENDPOINTS,
  TWOSUREVERIFY_IPE_SUBTYPES,
  TWOSUREVERIFY_SUPPORTED_ENDPOINTS,
  TWOSUREVERIFY_VALIDATION_SUBTYPES,
  isSupportedByTheGreenDome,
  isSupportedByTwoSureVerify,
} from '../../services/commercialDefaults.js';

export interface VerificationResponse {
  success: boolean;
  pending?: boolean;
  lookup_not_found?: boolean;
  unsupported_service?: boolean;
  status?: string;
  refunded?: boolean;
  refunded_amount?: number;
  message: string;
  reference?: string;
  transaction_id?: string;
  provider: string;
  upstream_unavailable?: boolean;
  data?: any;
  raw_response?: any;
  http_status?: number;
  is_simulated?: boolean;
}

export interface VerificationProviderInterface {
  getId(): string;
  getName(): string;
  getBaseUrl(): string;
  testConnection(): Promise<{ success: boolean; message: string; latency_ms: number; services_count?: number }>;
  executeService(serviceKey: string, endpoint: string, payload: any, testMode?: boolean): Promise<VerificationResponse>;
  checkStatus(reference: string, serviceKey?: string, transactionId?: string, submittedFields?: Record<string, any>): Promise<VerificationResponse>;
}

const PLACEHOLDER_CREDENTIAL_MARKERS = ['your_', 'placeholder', 'example', 'changeme', 'dummy', 'replace_', 'xxxx'];

export function isValidCredentialValue(value?: string | null): boolean {
  const k = String(value ?? '').trim();
  if (k.length < 12) return false;
  const lower = k.toLowerCase();
  return !PLACEHOLDER_CREDENTIAL_MARKERS.some((marker) => lower.includes(marker));
}

/**
 * 2SureVerify Provider Adapter
 * Official Documentation: https://2sureverify.com/api_docs.php
 */
export class TwoSureVerifyAdapter implements VerificationProviderInterface {
  private apiKey: string;
  private baseUrl: string;

  constructor(apiKey?: string, baseUrl?: string) {
    this.apiKey =
      apiKey ||
      CREDENTIALS.verification.sureverify.apiKey ||
      process.env.TWOSUREVERIFY_API_KEY ||
      process.env.SUREVERIFY_API_KEY ||
      process.env['2SUREVERIFY_API_KEY'] ||
      '';
    this.baseUrl = String(baseUrl || CREDENTIALS.verification.sureverify.baseUrl || 'https://2sureverify.com')
      .trim()
      .replace(/\/+$/, '')
      .replace(/\/api(?:\/v1)?$/i, '') || 'https://2sureverify.com';
  }

  getId(): string {
    return '2sureverify';
  }

  getName(): string {
    return '2SureVerify Gateway';
  }

  private getConfig(): { apiKey: string; baseUrl: string } {
    const cfg = (db.data.provider_configs || []).find((p: any) => p.id === '2sureverify');
    const rawUrl = String(cfg?.base_url || this.baseUrl || 'https://2sureverify.com')
      .trim()
      .replace(/\/+$/, '')
      .replace(/\/api(?:\/v1)?$/i, '');
    const envKey =
      CREDENTIALS.verification.sureverify.apiKey ||
      process.env.TWOSUREVERIFY_API_KEY ||
      process.env.SUREVERIFY_API_KEY ||
      process.env['2SUREVERIFY_API_KEY'] ||
      '';
    const rawKey = String(cfg?.api_key || this.apiKey || envKey).trim();
    return {
      apiKey: isValidCredentialValue(rawKey) ? rawKey : '',
      baseUrl: rawUrl || 'https://2sureverify.com',
    };
  }

  hasCredentials(): boolean {
    return isValidCredentialValue(this.getConfig().apiKey);
  }

  getBaseUrl(): string {
    return this.getConfig().baseUrl;
  }

  setApiKey(key: string): void {
    this.apiKey = key;
  }

  setBaseUrl(url: string): void {
    this.baseUrl = String(url || 'https://2sureverify.com')
      .trim()
      .replace(/\/+$/, '')
      .replace(/\/api(?:\/v1)?$/i, '') || 'https://2sureverify.com';
  }

  async testConnection(): Promise<{ success: boolean; message: string; latency_ms: number; services_count?: number }> {
    const start = Date.now();
    const { apiKey, baseUrl } = this.getConfig();
    if (!apiKey) {
      return {
        success: false,
        message: '2SureVerify API key is not configured.',
        latency_ms: 0,
      };
    }
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 12000);
      const response = await fetch(`${baseUrl}/api/v1/services.php`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'X-Api-Key': apiKey,
          'Accept': 'application/json',
        },
        signal: controller.signal,
      });
      clearTimeout(t);

      const latency_ms = Date.now() - start;
      const json: any = await response.json().catch(() => null);
      const ok = response.ok && Boolean(json && (json.success === true || String(json.status || '').toLowerCase() === 'success'));

      if (ok) {
        return {
          success: true,
          message: 'Connection verified: 2SureVerify API reachable & authenticated',
          latency_ms,
          services_count: Array.isArray(json.data) ? json.data.length : 0,
        };
      }

      return {
        success: false,
        message: json?.message || `HTTP ${response.status}: Failed to authenticate with 2SureVerify`,
        latency_ms,
      };
    } catch (err: any) {
      return {
        success: false,
        message: err.message || 'Network error connecting to 2SureVerify',
        latency_ms: Date.now() - start,
      };
    }
  }

  private servicesCache: { fetchedAt: number; data: any[] } | null = null;
  private bvnBanksCache: { fetchedAt: number; data: any[] } | null = null;

  async getServicesCatalog(forceRefresh = false): Promise<{ success: boolean; data: any[]; message?: string }> {
    if (!forceRefresh && this.servicesCache && Date.now() - this.servicesCache.fetchedAt < 300_000) {
      return { success: true, data: this.servicesCache.data };
    }
    const { apiKey, baseUrl } = this.getConfig();
    if (!apiKey) {
      return { success: false, data: [], message: '2SureVerify API key is not configured.' };
    }
    try {
      const response = await fetch(`${baseUrl}/api/v1/services.php`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'X-Api-Key': apiKey,
          'Accept': 'application/json',
        },
      });
      const json: any = await response.json().catch(() => null);
      if (response.ok && json && json.success && Array.isArray(json.data)) {
        this.servicesCache = { fetchedAt: Date.now(), data: json.data };
        return { success: true, data: json.data };
      }
      return { success: false, data: [], message: json?.message || `HTTP ${response.status}` };
    } catch (err: any) {
      return { success: false, data: [], message: err?.message || 'Failed to fetch 2SureVerify services catalog' };
    }
  }

  async getBvnModificationBanks(forceRefresh = false): Promise<{ success: boolean; data: any[]; message?: string }> {
    if (!forceRefresh && this.bvnBanksCache && Date.now() - this.bvnBanksCache.fetchedAt < 300_000) {
      return { success: true, data: this.bvnBanksCache.data };
    }
    const { apiKey, baseUrl } = this.getConfig();
    if (!apiKey) {
      return { success: false, data: [], message: '2SureVerify API key is not configured.' };
    }
    try {
      const response = await fetch(`${baseUrl}/api/v1/bvn_modification_banks.php`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'X-Api-Key': apiKey,
          'Accept': 'application/json',
        },
      });
      const json: any = await response.json().catch(() => null);
      const rows = Array.isArray(json?.data) ? json.data : (Array.isArray(json?.banks) ? json.banks : []);
      if (response.ok && json?.success !== false && rows.length > 0) {
        this.bvnBanksCache = { fetchedAt: Date.now(), data: rows };
        return { success: true, data: rows };
      }
      return { success: false, data: [], message: json?.message || `HTTP ${response.status}` };
    } catch (err: any) {
      return { success: false, data: [], message: err?.message || 'Failed to fetch 2SureVerify BVN modification banks' };
    }
  }

  private resolveEndpoint(serviceKey: string, endpoint: string): string {
    const sk = String(serviceKey || '').trim().toLowerCase();
    let clean = String(endpoint || '').trim();
    if (clean && clean.toLowerCase().endsWith('.php')) {
      if (!clean.startsWith('/')) clean = `/${clean}`;
      if (!clean.startsWith('/api/')) clean = `/api/v1${clean}`;
      return clean;
    }
    if (sk && TWOSUREVERIFY_SUPPORTED_ENDPOINTS[sk]) {
      return TWOSUREVERIFY_SUPPORTED_ENDPOINTS[sk];
    }
    if (!clean) return '/api/v1/status.php';
    if (!clean.startsWith('/')) clean = `/${clean}`;
    if (!clean.startsWith('/api/')) clean = `/api/v1${clean}`;
    return clean;
  }

  private getStatusEndpointForService(serviceKey?: string): string {
    const sk = String(serviceKey || '').trim().toLowerCase();
    const map: Record<string, string> = {
      ipe_clearance: '/api/v1/ipe_status.php',
      ipe: '/api/v1/ipe_status.php',
      nin_validation: '/api/v1/validation_status.php',
      validation: '/api/v1/validation_status.php',
      modification_clearance: '/api/v1/modification_clearance_status.php',
      nin_personalization: '/api/v1/personalization_status.php',
      nin_personalization_2: '/api/v1/personalization_status.php',
      personalization: '/api/v1/personalization_status.php',
      personalization_2: '/api/v1/personalization_status.php',
      npc_attestation: '/api/v1/npc_attestation_status.php',
      nin_delinking: '/api/v1/delinking_status.php',
      delinking: '/api/v1/delinking_status.php',
      bvn_modification: '/api/v1/bvn_modification_status.php',
      bvn_retrieval: '/api/v1/bvn_retrieval_status.php',
      bvn_generated_modification: '/api/v1/bvn_generated_modification_status.php',
      bvn_crm: '/api/v1/bvn_crm_status.php',
      bvn_user_creation: '/api/v1/bvn_user_creation_status.php',
      cac_business: '/api/v1/cac_status.php',
      cac_company: '/api/v1/cac_status.php',
      tin_registration: '/api/v1/tin_status.php',
      newspaper: '/api/v1/newspaper_status.php',
      newspaper_physical: '/api/v1/newspaper_status.php',
    };
    if (map[sk]) return map[sk];
    if (sk.startsWith('nin_mod') || sk === 'nin_over_age') {
      return '/api/v1/nin_modification_status.php';
    }
    if (sk.startsWith('bvn_enroll')) {
      return '/api/v1/bvn_enrollment_status.php';
    }
    if (sk.includes('modification')) {
      return '/api/v1/nin_modification_status.php';
    }
    return '/api/v1/status.php';
  }

  private buildRequestPayload(serviceKey: string, endpoint: string, payload: any): Record<string, any> {
    const sk = String(serviceKey || '').toLowerCase().trim();
    const ep = endpoint.toLowerCase();
    const cleanDigits = (v: any) => String(v || '').replace(/\D/g, '');
    const ninRaw = String(payload.nin || payload.vnin || payload.value || payload.search_value || '').trim();
    const nin = sk === 'vnin_verification' ? ninRaw.replace(/[^A-Za-z0-9]/g, '') : cleanDigits(ninRaw);
    const bvn = cleanDigits(payload.bvn || payload.value || payload.search_value);
    const phone = cleanDigits(payload.phone || payload.phone_number || payload.telephoneno || payload.value || payload.search_value);
    const rawGender = String(payload.gender || '').trim().toLowerCase();
    const shortGender = rawGender === 'f' || rawGender === 'female' ? 'F' : (rawGender === 'm' || rawGender === 'male' ? 'M' : '');
    const rawSlipType = String(payload.slip_type || '').trim();
    const validNinSlips = new Set(['ninBasic', 'ninRegular', 'ninStandard', 'ninPremium', 'ninVnin', 'ninSpecial']);
    const slipType = validNinSlips.has(rawSlipType) ? rawSlipType : 'ninStandard';
    const bvnSlipMap: Record<string, string> = {
      bvnBasic: 'bvnBasic',
      bvnAdvanced: 'bvnAdvanced',
      plasticBvn: 'plasticBvn',
      bankBvn: 'bvnAdvanced',
    };
    const bvnSlip = bvnSlipMap[rawSlipType] || 'bvnBasic';
    const ninSlipToV2Tier: Record<string, string> = {
      ninBasic: 'basic',
      ninRegular: 'regular',
      ninStandard: 'standard',
      ninPremium: 'premium',
      ninVnin: 'vnin',
      ninSpecial: 'vip',
    };
    const phoneSlipToV2Tier: Record<string, string> = {
      ninBasic: 'regular',
      ninRegular: 'regular',
      ninStandard: 'standard',
      ninPremium: 'premium',
      ninVnin: 'vnin',
      ninSpecial: 'premium',
    };
    const explicitTier = String(payload.tier || '').trim().toLowerCase();

    if (ep.includes('nin_v1.php')) return { nin, slip_type: slipType };
    if (ep.includes('phone_v1.php')) return { phone, slip_type: slipType };
    if (ep.includes('nin_v2.php')) {
      const v2Tier =
        sk === 'vnin_verification'
          ? 'vnin'
          : (['basic', 'standard', 'premium', 'regular', 'vnin', 'vip'].includes(explicitTier)
              ? explicitTier
              : (ninSlipToV2Tier[slipType] || 'standard'));
      const targetNin = v2Tier === 'vnin' ? (ninRaw.replace(/[^A-Za-z0-9]/g, '') || nin) : cleanDigits(ninRaw);
      return { nin: targetNin, tier: v2Tier };
    }
    if (ep.includes('phone_v2.php')) {
      const v2PhoneTier = ['lookup', 'premium', 'standard', 'regular', 'vnin'].includes(explicitTier)
        ? explicitTier
        : (phoneSlipToV2Tier[slipType] || 'standard');
      return { phone, tier: v2PhoneTier };
    }
    if (ep.includes('nin_v3.php')) return { nin, tier: ['v1', 'v2', 'v3', 'v4', 'v5'].includes(explicitTier) ? explicitTier : 'v1', slip_type: slipType };
    if (ep.includes('phone_v3.php')) return { phone, tier: ['v1', 'v2', 'v3', 'v4', 'v5'].includes(explicitTier) ? explicitTier : 'v1', slip_type: slipType };
    if (ep.includes('demo_v1.php')) {
      return {
        firstname: String(payload.firstname || payload.first_name || '').trim(),
        lastname: String(payload.lastname || payload.surname || payload.last_name || '').trim(),
        dob: String(payload.dob || payload.birthdate || '').trim(),
        gender: shortGender || 'M',
        slip_type: slipType,
      };
    }
    if (ep.includes('demo_v2.php')) {
      return {
        firstname: String(payload.firstname || payload.first_name || '').trim(),
        lastname: String(payload.lastname || payload.surname || payload.last_name || '').trim(),
        dob: String(payload.dob || payload.birthdate || '').trim(),
        gender: (shortGender || 'm').toLowerCase(),
      };
    }
    if (ep.includes('demo_v3.php')) {
      return {
        firstname: String(payload.firstname || payload.first_name || '').trim(),
        lastname: String(payload.lastname || payload.surname || payload.last_name || '').trim(),
        dob: String(payload.dob || payload.birthdate || '').trim(),
        gender: (shortGender || 'm').toLowerCase(),
        tier: ['v1', 'v2'].includes(explicitTier) ? explicitTier : 'v1',
        slip_type: slipType,
      };
    }
    if (ep.includes('bvn_v1.php')) return { bvn, slip_type: bvnSlip };
    if (ep.includes('bvn_v2.php')) {
      const defaultTier = bvnSlip === 'bvnBasic' ? 'standard' : 'premium';
      return { bvn, tier: ['standard', 'premium'].includes(explicitTier) ? explicitTier : defaultTier };
    }
    if (ep.includes('bvn_v3.php')) return { bvn, tier: ['v1', 'v2', 'v3', 'v4', 'v5'].includes(explicitTier) ? explicitTier : 'v1', slip_type: bvnSlip };
    if (ep.includes('bvn_retrieval.php')) {
      return {
        first_name: String(payload.first_name || payload.firstname || '').trim(),
        last_name: String(payload.last_name || payload.lastname || payload.surname || '').trim(),
        phone_number: phone,
      };
    }
    if (ep.includes('bvn_crm.php')) {
      return {
        ticket_id: String(payload.ticket_id || payload.tracking_id || payload.value || payload.search_value || '').trim(),
        ...(bvn ? { bvn } : {}),
      };
    }
    if (ep.includes('bvn_user_creation.php')) {
      return {
        bvn,
        full_name: String(payload.full_name || `${payload.first_name || ''} ${payload.last_name || ''}`).trim(),
        email: String(payload.email || '').trim(),
        phone_number: phone,
        ...(payload.state ? { state: String(payload.state).trim() } : {}),
        ...(payload.lga ? { lga: String(payload.lga).trim() } : {}),
        ...(payload.address ? { address: String(payload.address).trim() } : {}),
      };
    }
    if (ep.includes('validation.php')) {
      return {
        nin: cleanDigits(payload.nin || payload.value || payload.search_value),
        sub_type: String(payload.sub_type || 'fast').trim(),
      };
    }
    if (ep.includes('ipe_clearance.php')) {
      return {
        ticket_id: String(payload.ticket_id || payload.tracking_id || payload.value || payload.search_value || '').trim(),
        sub_type: String(payload.sub_type || 'normal').trim(),
      };
    }
    if (ep.includes('modification_clearance.php')) {
      const trk = String(payload.tracking_id || payload.ticket_id || '').trim();
      const ninClean = cleanDigits(payload.nin || payload.value || payload.search_value);
      return {
        ...(ninClean ? { nin: ninClean } : {}),
        ...(trk ? { tracking_id: trk } : {}),
        ...(payload.modification_type ? { modification_type: String(payload.modification_type).trim() } : {}),
      };
    }
    if (ep.includes('personalization_2.php')) {
      return {
        tracking_id: String(payload.tracking_id || payload.value || payload.search_value || '').trim(),
        type: String(payload.type || 'info').trim() || 'info',
      };
    }
    if (ep.includes('personalization.php')) {
      return { tracking_id: String(payload.tracking_id || payload.value || payload.search_value || '').trim() };
    }
    if (ep.includes('delinking.php')) {
      return {
        nin: cleanDigits(payload.nin || payload.value || payload.search_value),
        sub_type: String(payload.sub_type || 'delinking').trim(),
        ...(payload.email ? { email: String(payload.email).trim() } : {}),
      };
    }

    const clean = { ...(payload || {}) };
    delete clean.service_key;
    delete clean.search_value;
    delete clean.consent;
    delete clean.idempotency_key;
    delete clean.slip_template_id;
    delete clean.value;
    return clean;
  }

  private validatePayload(serviceKey: string, endpoint: string, requestBody: Record<string, any>): string | null {
    const sk = String(serviceKey || '').toLowerCase().trim();
    const ep = endpoint.toLowerCase();
    if (!isSupportedByTwoSureVerify(sk)) {
      return `2SureVerify does not support service '${sk || ep}'.`;
    }
    if (ep.includes('validation.php')) {
      if (!/^\d{11}$/.test(String(requestBody.nin || ''))) {
        return '11-digit NIN is required for 2SureVerify NIN Validation.';
      }
      const allowed = new Set<string>(TWOSUREVERIFY_VALIDATION_SUBTYPES.map((s) => s.key));
      if (!allowed.has(String(requestBody.sub_type || ''))) {
        return `Invalid 2SureVerify validation sub_type '${requestBody.sub_type}'.`;
      }
    }
    if (ep.includes('ipe_clearance.php')) {
      if (!String(requestBody.ticket_id || '').trim()) {
        return 'Ticket ID / Tracking ID is required for 2SureVerify IPE Clearance.';
      }
      const allowed = new Set<string>(TWOSUREVERIFY_IPE_SUBTYPES.map((s) => s.key));
      if (!allowed.has(String(requestBody.sub_type || ''))) {
        return `Invalid 2SureVerify IPE sub_type '${requestBody.sub_type}'.`;
      }
    }
    if (ep.includes('bvn_crm.php') && !String(requestBody.ticket_id || '').trim()) {
      return 'CRM Ticket ID is required for BVN CRM.';
    }
    if (ep.includes('bvn_user_creation.php')) {
      if (!/^\d{11}$/.test(String(requestBody.bvn || ''))) return '11-digit BVN is required for BVN User Creation.';
      if (!String(requestBody.email || '').trim()) return 'Email address is required for BVN User Creation.';
    }
    if (ep.includes('modification_clearance.php') && !requestBody.nin && !requestBody.tracking_id) {
      return 'NIN or Modification Tracking ID is required for Modification Clearance.';
    }
    return null;
  }

  async checkStatus(reference: string, serviceKey?: string, transactionId?: string): Promise<VerificationResponse> {
    const start = Date.now();
    const { apiKey, baseUrl } = this.getConfig();
    if (!apiKey) {
      return {
        success: false,
        pending: false,
        upstream_unavailable: true,
        message: '2SureVerify API key is not configured.',
        reference,
        transaction_id: transactionId || reference,
        provider: this.getName(),
        data: null,
      };
    }

    const refClean = String(reference || '').trim();
    const txClean = String(transactionId || '').trim();
    const primaryEp = this.getStatusEndpointForService(serviceKey);
    const qsParts: string[] = [];
    if (refClean) qsParts.push(`reference=${encodeURIComponent(refClean)}`);
    if (txClean && txClean !== refClean) qsParts.push(`transaction_id=${encodeURIComponent(txClean)}`);
    const primaryQs = qsParts.join('&') || `reference=${encodeURIComponent(refClean)}`;

    const fetchJson = async (epPath: string, qs: string) => {
      const response = await fetch(`${baseUrl}${epPath}?${qs}`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'X-Api-Key': apiKey,
          'Accept': 'application/json',
        },
      });
      const json: any = await response.json().catch(() => null);
      return { response, json };
    };

    const isLookupNotFound = (status: number, payload: any): boolean => {
      if (status === 404) return true;
      const d = payload?.data && typeof payload.data === 'object' ? payload.data : {};
      const s = String(d.status || payload?.status || '').toLowerCase().trim();
      const msg = String(payload?.message || d.note || '').toLowerCase();
      return s === 'not_found' || /no (matching )?request found|reference not found|not found on your account/.test(msg);
    };

    try {
      let usedEp = primaryEp;
      let usedQs = primaryQs;
      let { response, json } = await fetchJson(primaryEp, primaryQs);

      // Retry using distinct transaction_id as reference if primary lookup returned not_found
      if (isLookupNotFound(response.status, json) && txClean && txClean !== refClean) {
        const retryQs = `reference=${encodeURIComponent(txClean)}`;
        const retry = await fetchJson(primaryEp, retryQs);
        if (!isLookupNotFound(retry.response.status, retry.json)) {
          response = retry.response;
          json = retry.json;
          usedQs = retryQs;
        }
      }

      // Fall back to unified status.php on 404/405 OR not_found
      if (
        primaryEp !== '/api/v1/status.php' &&
        (response.status === 404 || response.status === 405 || isLookupNotFound(response.status, json))
      ) {
        const fallback = await fetchJson('/api/v1/status.php', primaryQs);
        if (fallback.response.ok || !isLookupNotFound(fallback.response.status, fallback.json)) {
          response = fallback.response;
          json = fallback.json;
          usedEp = '/api/v1/status.php';
          usedQs = primaryQs;
        }
      }

      const latency = Date.now() - start;
      this.logTransaction(
        'GET',
        `${usedEp}?${usedQs}`,
        null,
        json,
        response.status,
        latency,
        refClean
      );

      const nested = json?.data && typeof json.data === 'object' ? json.data : {};
      const st = String(nested.status || json?.status || '').toLowerCase().trim();
      const notFound = isLookupNotFound(response.status, json);
      const isPending = !notFound && Boolean(json?.pending || nested?.pending || ['pending', 'processing', 'queued', 'submitted', 'in_progress'].includes(st));
      const isRefunded = !notFound && !isPending && st === 'refunded';
      const isFailed = !notFound && !isPending && ['failed', 'error', 'rejected', 'declined', 'refunded', 'cancelled'].includes(st);
      const isDone = !notFound && !isPending && !isFailed && (st === 'success' || st === 'completed' || st === 'complete' || (Boolean(json?.success) && st !== '' && st !== 'not_found'));
      const rawRefundAmt = nested.refunded_amount ?? json?.refunded_amount ?? nested.refund_amount ?? json?.refund_amount;
      const refundedAmount = rawRefundAmt !== undefined && rawRefundAmt !== null && rawRefundAmt !== '' ? Number(rawRefundAmt) : undefined;

      return {
        success: isDone,
        pending: isPending,
        lookup_not_found: notFound,
        status: notFound ? 'not_found' : (isDone ? 'success' : (isRefunded ? 'refunded' : (isFailed ? (st || 'failed') : (isPending ? 'pending' : st)))),
        refunded: isRefunded,
        refunded_amount: Number.isFinite(refundedAmount as number) ? refundedAmount : undefined,
        message: nested.remarks || nested.note || json?.remarks || json?.message || (notFound ? 'Request reference not found on provider account' : isDone ? 'Request completed' : isPending ? 'Request still in progress' : 'Status check completed'),
        reference: json?.reference || nested.reference || refClean,
        transaction_id: json?.transaction_id || txClean || refClean,
        provider: this.getName(),
        data: json?.data || null,
        raw_response: json,
      };
    } catch (err: any) {
      return {
        success: false,
        pending: false,
        upstream_unavailable: true,
        message: err.message || 'Status check request failed',
        reference: refClean,
        transaction_id: txClean || refClean,
        provider: this.getName(),
        data: null,
      };
    }
  }

  private normalizePhotoField(obj: Record<string, any>): Record<string, any> {
    const out: Record<string, any> = { ...obj };
    const rawPhoto = out.photo ?? out.base64Image ?? out.image ?? null;
    if (typeof rawPhoto === 'string') {
      const p = rawPhoto.trim();
      const isUrlOrAsset =
        p.startsWith('data:') ||
        p.startsWith('http://') ||
        p.startsWith('https://') ||
        p.startsWith('/assets/') ||
        p.startsWith('/uploads/');
      if (p.length > 32 && !isUrlOrAsset) {
        const mime = p.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
        out.photo = `data:${mime};base64,${p.replace(/\s+/g, '')}`;
      } else if (p) {
        out.photo = p;
      }
    }
    if (out.user_data && typeof out.user_data === 'object') {
      out.user_data = this.normalizePhotoField(out.user_data);
    }
    if (out.data && typeof out.data === 'object') {
      out.data = this.normalizePhotoField(out.data);
    }
    return out;
  }

  private normalizeResponseData(rawData: any): any {
    if (!rawData || typeof rawData !== 'object') return rawData;

    const unwrapOne = (item: any): Record<string, any> => {
      if (!item || typeof item !== 'object') return {};
      const userData = item.user_data && typeof item.user_data === 'object' ? item.user_data : {};
      const innerData = item.data && typeof item.data === 'object' && !Array.isArray(item.data) ? item.data : {};
      const merged: Record<string, any> = this.normalizePhotoField({ ...userData, ...innerData, ...item });
      if (!merged.firstname && (merged.firstName || merged.first_name)) merged.firstname = merged.firstName || merged.first_name;
      if (!merged.surname && (merged.lastName || merged.last_name || merged.lastname)) merged.surname = merged.lastName || merged.last_name || merged.lastname;
      if (!merged.middlename && (merged.middleName || merged.middle_name)) merged.middlename = merged.middleName || merged.middle_name;
      if (!merged.birthdate && (merged.dateOfBirth || merged.dob)) merged.birthdate = merged.dateOfBirth || merged.dob;
      if (!merged.telephoneno && (merged.phoneNumber1 || merged.phone_number || merged.phone)) {
        merged.telephoneno = merged.phoneNumber1 || merged.phone_number || merged.phone;
      }
      return merged;
    };

    let rawMatches: any[] | null = null;
    if (Array.isArray(rawData) && rawData.length > 0 && typeof rawData[0] === 'object') {
      rawMatches = rawData;
    } else if (Array.isArray(rawData.matches) && rawData.matches.length > 0 && typeof rawData.matches[0] === 'object') {
      rawMatches = rawData.matches;
    } else if (Array.isArray(rawData.matched_records) && rawData.matched_records.length > 0 && typeof rawData.matched_records[0] === 'object') {
      rawMatches = rawData.matched_records;
    }

    if (rawMatches) {
      const normMatches = rawMatches.filter((m) => m && typeof m === 'object').map((m) => unwrapOne(m));
      if (normMatches.length > 0) {
        const primary = Array.isArray(rawData) ? { ...normMatches[0] } : { ...unwrapOne(rawData), ...normMatches[0] };
        if (normMatches.length > 1) {
          primary.matched_records = normMatches;
          primary.multiple_results = true;
          primary.results_count = normMatches.length;
        }
        return primary;
      }
    }

    const base = Array.isArray(rawData) ? rawData[0] : rawData;
    if (!base || typeof base !== 'object') return rawData;
    return unwrapOne(base);
  }

  private async executeSingleCall(
    serviceKey: string,
    cleanEndpoint: string,
    payload: any,
    apiKey: string,
    baseUrl: string
  ): Promise<VerificationResponse> {
    const start = Date.now();
    const url = `${baseUrl}${cleanEndpoint}`;
    const requestBody = this.buildRequestPayload(serviceKey, cleanEndpoint, payload);
    const validationErr = this.validatePayload(serviceKey, cleanEndpoint, requestBody);
    if (validationErr) {
      return {
        success: false,
        unsupported_service: validationErr.includes('does not support'),
        http_status: 422,
        message: validationErr,
        provider: this.getName(),
      };
    }

    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 35000);
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'X-Api-Key': apiKey,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({ ...requestBody, api_key: apiKey }),
        signal: controller.signal,
      });
      clearTimeout(t);

      const latency = Date.now() - start;
      const rawText = await response.text();
      let json: any = null;
      if (rawText) {
        try {
          json = JSON.parse(rawText);
        } catch {
          json = null;
        }
      }

      this.logTransaction(
        'POST',
        cleanEndpoint,
        requestBody,
        json ?? { raw_text: rawText.slice(0, 600) },
        response.status,
        latency,
        json?.reference || json?.transaction_id
      );

      if (!json || typeof json !== 'object') {
        const cleanSnippet = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
        return {
          success: false,
          pending: false,
          upstream_unavailable: true,
          status: 'failed',
          message: cleanSnippet
            ? `2SureVerify gateway returned an invalid non-JSON response: ${cleanSnippet}`
            : `2SureVerify gateway returned HTTP ${response.status}`,
          reference: payload?.reference || '',
          transaction_id: '',
          provider: this.getName(),
          http_status: response.status >= 400 ? response.status : 502,
          data: null,
          raw_response: rawText ? { raw_text: rawText.slice(0, 1000) } : null,
        };
      }

      const nested = json?.data && typeof json.data === 'object' && !Array.isArray(json.data) ? json.data : {};
      const topStatus = String(json?.status || '').toLowerCase().trim();
      const nestedStatus = String(nested?.status || '').toLowerCase().trim();
      const badStatuses = new Set(['failed', 'error', 'not_found', 'no_record', 'rejected', 'declined', 'cancelled']);
      const pendingStatuses = new Set(['pending', 'processing', 'queued', 'submitted', 'in_progress']);
      const isPending = Boolean(json?.pending || nested?.pending || pendingStatuses.has(topStatus) || pendingStatuses.has(nestedStatus));
      const hasDataKeys = Array.isArray(json?.data) ? json.data.length > 0 : Object.keys(nested).length > 0;
      const hasUserDataKeys = Boolean(
        json?.user_data && typeof json.user_data === 'object' && Object.keys(json.user_data).length > 0
      );
      const hasEmptyObjectData =
        !isPending &&
        !hasUserDataKeys &&
        json?.data &&
        typeof json.data === 'object' &&
        !Array.isArray(json.data) &&
        !hasDataKeys;
      const okStatuses = new Set(['success', 'completed', 'complete', 'successful', 'ok', 'true']);
      const isSuccess =
        response.ok &&
        json.success !== false &&
        json.status !== false &&
        !badStatuses.has(topStatus) &&
        !badStatuses.has(nestedStatus) &&
        !hasEmptyObjectData &&
        (Boolean(json.success) ||
          json.status === true ||
          isPending ||
          okStatuses.has(topStatus) ||
          okStatuses.has(nestedStatus) ||
          hasDataKeys ||
          hasUserDataKeys);

      if (isSuccess) {
        const normalizedData = this.normalizeResponseData(json.data ?? json);
        if (!isPending && /(?:nin|phone|demo|bvn)_v[123]\.php$/i.test(cleanEndpoint)) {
          const checkObj = normalizedData && typeof normalizedData === 'object' ? normalizedData : {};
          const identityKeys = [
            'firstname', 'first_name', 'firstName', 'surname', 'lastname', 'last_name', 'lastName',
            'full_name', 'name', 'nin', 'bvn', 'telephoneno', 'phone', 'phone_number',
            'photo', 'pdf_base64', 'pdf_url', 'tracking_id', 'matched_records',
          ];
          const hasIdentityField = identityKeys.some((k) => {
            const v = checkObj[k];
            if (Array.isArray(v)) return v.length > 0;
            if (typeof v === 'string') {
              const tVal = v.trim().toLowerCase();
              return tVal !== '' && tVal !== 'null' && tVal !== 'undefined' && tVal !== 'n/a';
            }
            return false;
          });
          if (!hasIdentityField) {
            return {
              success: false,
              pending: false,
              upstream_unavailable: true,
              status: 'failed',
              message: json.message || 'Provider returned an empty identity record.',
              reference: json.reference || payload?.reference || '',
              transaction_id: json.transaction_id || '',
              provider: this.getName(),
              http_status: 502,
              data: null,
              raw_response: json,
            };
          }
        }
        return {
          success: true,
          pending: isPending,
          status: isPending ? 'pending' : (nestedStatus || topStatus || 'success'),
          message: json.message || (isPending ? 'Request submitted for processing.' : 'Request completed successfully.'),
          reference: json.reference || nested.reference || payload?.reference || `2SV_${Date.now()}`,
          transaction_id: json.transaction_id || nested.transaction_id || `TXN_${Date.now()}`,
          provider: this.getName(),
          http_status: response.status,
          data: normalizedData,
          raw_response: json,
        };
      }

      return {
        success: false,
        pending: false,
        upstream_unavailable: response.status >= 500 || response.status === 0,
        status: nestedStatus || topStatus || 'failed',
        message: json?.message || json?.error || nested?.note || nested?.remarks || nested?.message || `Provider returned status ${response.status}`,
        reference: json?.reference || payload?.reference || '',
        transaction_id: json?.transaction_id || '',
        provider: this.getName(),
        http_status: response.status,
        data: json?.data || null,
        raw_response: json,
      };
    } catch (err: any) {
      return {
        success: false,
        upstream_unavailable: true,
        http_status: err?.name === 'AbortError' ? 504 : 502,
        message: `Provider network failure: ${err?.name === 'AbortError' ? 'Request timed out' : (err.message || 'Gateway unreachable')}`,
        provider: this.getName(),
      };
    }
  }

  async executeService(serviceKey: string, endpoint: string, payload: any, testMode: boolean = false): Promise<VerificationResponse> {
    if (testMode) {
      return this.generateSimulatedResponse(serviceKey, payload);
    }

    const { apiKey, baseUrl } = this.getConfig();
    if (!apiKey) {
      return {
        success: false,
        upstream_unavailable: true,
        http_status: 503,
        message: '2SureVerify API key is not configured.',
        provider: this.getName(),
      };
    }

    const skLower = String(serviceKey || '').trim().toLowerCase();
    const epLower = String(endpoint || '').trim().toLowerCase();
    const isVninRoute =
      epLower.includes('vnin_verification') ||
      skLower === 'vnin_verification' ||
      String(payload?.tier || '').trim().toLowerCase() === 'vnin';

    let cleanEndpoint = this.resolveEndpoint(serviceKey, endpoint);
    let workingPayload = payload ? { ...payload } : {};
    if (epLower.includes('vnin_verification')) {
      cleanEndpoint = '/api/v1/nin_v2.php';
      workingPayload.tier = 'vnin';
    }

    const result = await this.executeSingleCall(serviceKey, cleanEndpoint, workingPayload, apiKey, baseUrl);
    if (result.success) {
      return result;
    }

    const isInsufficient = (res: VerificationResponse): boolean =>
      String(res.message || '').toLowerCase().includes('insufficient');

    const isNoRecord = (res: VerificationResponse): boolean => {
      const m = String(res.message || '').toLowerCase();
      return (
        m.includes('no record found') ||
        m.includes('record not found') ||
        m.includes('not found in nimc') ||
        m.includes('no matching record') ||
        m.includes('no match found')
      );
    };

    const isTransientFail = (res: VerificationResponse): boolean => {
      if (isInsufficient(res) || isNoRecord(res)) return false;
      const msgLower = String(res.message || '').toLowerCase();
      const code = Number(res.http_status || 0);
      if (
        code === 401 ||
        msgLower.includes('unauthorized') ||
        msgLower.includes('invalid api key') ||
        msgLower.includes('api key is invalid') ||
        msgLower.includes('must be 11') ||
        msgLower.includes('must be exactly 11')
      ) {
        return false;
      }
      if (res.upstream_unavailable) return true;
      return (
        msgLower.includes('try a different version') ||
        msgLower.includes('different version') ||
        msgLower.includes('another version') ||
        msgLower.includes('other version') ||
        msgLower.includes('could not be completed right now') ||
        msgLower.includes('busy right now') ||
        msgLower.includes('please use') ||
        msgLower.includes('switch to') ||
        msgLower.includes('use v1') ||
        msgLower.includes('use v2') ||
        msgLower.includes('use v3') ||
        msgLower.includes('version 1') ||
        msgLower.includes('version 2') ||
        msgLower.includes('version 3') ||
        msgLower.includes('currently unavailable') ||
        msgLower.includes('not available') ||
        msgLower.includes('unavailable') ||
        msgLower.includes('disabled') ||
        msgLower.includes('offline') ||
        msgLower.includes('inactive') ||
        msgLower.includes('not active') ||
        msgLower.includes('deprecated') ||
        msgLower.includes('is down') ||
        msgLower.includes('temporarily') ||
        msgLower.includes('service unavailable') ||
        msgLower.includes('try again') ||
        msgLower.includes('maintenance') ||
        msgLower.includes('timed out') ||
        msgLower.includes('too many requests') ||
        msgLower.includes('connection error') ||
        msgLower.includes('network failure') ||
        msgLower.includes('upstream') ||
        msgLower.includes('gateway') ||
        msgLower.includes('non-json') ||
        msgLower.includes('provider verification request failed') ||
        code === 0 ||
        code === 404 ||
        code === 408 ||
        code === 410 ||
        code === 429 ||
        code >= 500
      );
    };

    const getAlternateV3Tiers = (targetEp: string, basePayload: any): string[] => {
      const isDemoV3 = targetEp.toLowerCase().endsWith('demo_v3.php');
      const validTiers = isDemoV3 ? ['v1', 'v2'] : ['v1', 'v2', 'v3', 'v4', 'v5'];
      const rawTier = String(basePayload?.tier || '').trim().toLowerCase();
      const initialTier = validTiers.includes(rawTier) ? rawTier : 'v1';
      if (initialTier !== 'v1') return [];
      return isDemoV3 ? ['v2'] : ['v2', 'v3'];
    };

    if (isInsufficient(result)) {
      return result;
    }

    // VNIN fallback: V2 (tier=vnin) -> V1 (ninVnin) -> V3 (v1, v2)
    if (isVninRoute && isTransientFail(result)) {
      const vninFallbacks: Array<[string, any]> = [
        ['/api/v1/nin_v1.php', { ...workingPayload, slip_type: 'ninVnin' }],
        ['/api/v1/nin_v3.php', { ...workingPayload, tier: 'v1', slip_type: 'ninVnin' }],
        ['/api/v1/nin_v3.php', { ...workingPayload, tier: 'v2', slip_type: 'ninVnin' }],
      ];
      let firstNoRec: VerificationResponse | null = null;
      for (const [idx, [fbEp, fbPayload]] of vninFallbacks.entries()) {
        const fbRef = workingPayload.reference ? `${workingPayload.reference}_VNFB${idx + 1}` : undefined;
        const fbRes = await this.executeSingleCall(
          serviceKey,
          fbEp,
          fbRef ? { ...fbPayload, reference: fbRef } : fbPayload,
          apiKey,
          baseUrl
        );
        if (fbRes.success) return fbRes;
        if (isInsufficient(fbRes)) return fbRes;
        if (isNoRecord(fbRes) && !firstNoRec) firstNoRec = fbRes;
      }
      return firstNoRec || result;
    }

    // Generalized sibling version failover: V1 -> V2 -> V3, V2 -> V3 -> V1, V3 (tiers) -> V2 -> V1
    const epMatch = cleanEndpoint.match(/^(.*)_(?:v([123])|verification)\.php$/i);
    if (isTransientFail(result) && epMatch) {
      const prefix = epMatch[1];
      const verNum = epMatch[2] || '1';
      let firstNoRec: VerificationResponse | null = null;

      if (verNum === '3') {
        for (const [tIdx, altTier] of getAlternateV3Tiers(cleanEndpoint, workingPayload).entries()) {
          const tRef = workingPayload.reference ? `${workingPayload.reference}_T${tIdx + 2}` : undefined;
          const v3Res = await this.executeSingleCall(
            serviceKey,
            cleanEndpoint,
            tRef ? { ...workingPayload, tier: altTier, reference: tRef } : { ...workingPayload, tier: altTier },
            apiKey,
            baseUrl
          );
          if (v3Res.success) return v3Res;
          if (isInsufficient(v3Res)) return v3Res;
          if (isNoRecord(v3Res)) {
            if (!firstNoRec) firstNoRec = v3Res;
            break;
          }
          if (!isTransientFail(v3Res)) break;
        }
      }

      const siblings =
        verNum === '2'
          ? [`${prefix}_v3.php`, `${prefix}_v1.php`]
          : verNum === '3'
            ? [`${prefix}_v2.php`, `${prefix}_v1.php`]
            : [`${prefix}_v2.php`, `${prefix}_v3.php`];

      for (const [idx, fallbackEp] of siblings.entries()) {
        const fbRef = workingPayload.reference ? `${workingPayload.reference}_VFB${idx + 1}` : undefined;
        const fbRes = await this.executeSingleCall(
          serviceKey,
          fallbackEp,
          fbRef ? { ...workingPayload, reference: fbRef } : workingPayload,
          apiKey,
          baseUrl
        );
        if (fbRes.success) return fbRes;
        if (isInsufficient(fbRes)) return fbRes;
        if (isNoRecord(fbRes) && !firstNoRec) firstNoRec = fbRes;

        if (fallbackEp.toLowerCase().endsWith('_v3.php') && isTransientFail(fbRes)) {
          for (const [tIdx, altTier] of getAlternateV3Tiers(fallbackEp, workingPayload).entries()) {
            const tRef = workingPayload.reference ? `${workingPayload.reference}_VFB${idx + 1}T${tIdx + 2}` : undefined;
            const v3TRes = await this.executeSingleCall(
              serviceKey,
              fallbackEp,
              tRef ? { ...workingPayload, tier: altTier, reference: tRef } : { ...workingPayload, tier: altTier },
              apiKey,
              baseUrl
            );
            if (v3TRes.success) return v3TRes;
            if (isInsufficient(v3TRes)) return v3TRes;
            if (isNoRecord(v3TRes)) {
              if (!firstNoRec) firstNoRec = v3TRes;
              break;
            }
            if (!isTransientFail(v3TRes)) break;
          }
        }
      }
      if (firstNoRec) return firstNoRec;
    }

    return result;
  }

  private logTransaction(
    method: string,
    endpoint: string,
    request: any,
    response: any,
    statusCode: number,
    latency: number,
    reference?: string
  ): void {
    if (!db.data.provider_logs) {
      db.data.provider_logs = [];
    }

    const log: ProviderLog = {
      id: `plog_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      provider: '2sureverify',
      endpoint,
      method,
      status_code: statusCode,
      request_body: request ? JSON.stringify(request) : null,
      response_body: response ? JSON.stringify(response) : null,
      latency_ms: latency,
      reference: reference || null,
      created_at: new Date().toISOString(),
    };

    db.data.provider_logs.unshift(log);
    // Keep max 200 logs
    if (db.data.provider_logs.length > 200) {
      db.data.provider_logs.pop();
    }
    db.saveDatabase();
  }

  /**
   * Generates realistic Nigerian NIMC/BVN identity biodata, high-resolution slip, and verified metadata
   */
  private generateSimulatedResponse(serviceKey: string, payload: any): VerificationResponse {
    const ref = `${serviceKey.toUpperCase()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}-${Date.now()}`;
    const nin = payload.nin || payload.identifier || '35359517922';
    const bvn = payload.bvn || payload.identifier || '22334455667';
    const phone = payload.phone || payload.telephoneno || '08032503238';

    const firstNames = ['FATIMOH', 'CHIOMA', 'IBRAHIM', 'OLUWASEUN', 'CHIDINMA', 'BABATUNDE', 'MARYAM'];
    const middleNames = ['VICTORIA', 'KABIRU', 'FOLASHADE', 'EMMANUEL', 'AYO', 'ZAINAB'];
    const surnames = ['MUSBAU', 'OBIAGWU', 'BELLO', 'ADELEKE', 'DANJUMA', 'OKONKWO', 'YUSUF'];

    const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)];
    const firstName = payload.first_name || payload.firstname || pick(firstNames);
    const middleName = payload.middle_name || payload.middlename || pick(middleNames);
    const surname = payload.last_name || payload.surname || pick(surnames);
    const gender = payload.gender ? (payload.gender === 'F' || payload.gender === 'Female' ? 'Female' : 'Male') : 'Female';
    const dob = payload.dob || payload.birthdate || '1995-08-14';

    const samplePhotos = [
      '/assets/aistudio/IMG_0486_66e12609.jpeg',
      '/assets/aistudio/IMG_0485_9e5b9616.png',
      '/assets/aistudio/IMG_0484_0fb633df.png',
    ];

    const data: any = {
      firstname: firstName,
      middlename: middleName,
      surname: surname,
      gender: gender,
      birthdate: dob,
      nin: nin,
      bvn: bvn,
      telephoneno: phone,
      residence_state: 'Lagos',
      residence_lga: 'Ikeja',
      state_of_origin: 'Oyo',
      lga_of_origin: 'Ibadan North',
      photo: samplePhotos[Math.floor(Math.random() * samplePhotos.length)],
      tracking_id: `NIMC-${Math.floor(100000000 + Math.random() * 900000000)}`,
      user_data: {
        firstname: firstName,
        middlename: middleName,
        surname: surname,
        gender: gender,
        birthdate: dob,
        nin: nin,
        telephoneno: phone,
        residence_state: 'Lagos',
        residence_lga: 'Ikeja',
      },
      amount_charged: '130.00',
      balance_before: '2500.00',
      balance_after: '2370.00',
    };

    // If slip type specified, attach simulated base64 slip marker
    if (payload.slip_type || serviceKey.includes('nin_') || serviceKey.includes('vnin')) {
      data.slip_type = payload.slip_type || 'ninStandard';
      data.has_pdf_slip = true;
    }

    return {
      success: true,
      pending: false,
      message: 'Request completed successfully.',
      reference: ref,
      transaction_id: ref,
      provider: this.getName(),
      data,
    };
  }
}

/**
 * Veripine Secondary Provider Adapter
 * Official Documentation: https://veripine.com/documentation
 * Base URL: https://veripine.com/api
 * Auth Header: x-api-key
 */
export class VeripineAdapter implements VerificationProviderInterface {
  private apiKey: string;
  private baseUrl: string;

  constructor(apiKey?: string, baseUrl?: string) {
    this.apiKey = apiKey || CREDENTIALS.verification.veripine.apiKey || process.env.VERIPINE_API_KEY || '';
    const candidate = String(baseUrl || CREDENTIALS.verification.veripine.baseUrl || process.env.VERIPINE_BASE_URL || 'https://veripine.com/api').replace(/\/+$/, '');
    this.baseUrl = candidate.includes('api.veripine.com') ? 'https://veripine.com/api' : candidate;
    if (!this.baseUrl.toLowerCase().endsWith('/api')) {
      this.baseUrl = `${this.baseUrl}/api`;
    }
  }

  private getConfig(): { apiKey: string; baseUrl: string } {
    const cfg = (db.data.provider_configs || []).find((p: any) => p.id === 'veripine');
    const rawUrl = String(
      cfg?.base_url || this.baseUrl || process.env.VERIPINE_BASE_URL || 'https://veripine.com/api'
    )
      .trim()
      .replace(/\/+$/, '');
    let safeUrl =
      rawUrl && !rawUrl.includes('api.veripine.com') && !rawUrl.includes('api.example.com')
        ? rawUrl
        : 'https://veripine.com/api';
    if (!safeUrl.toLowerCase().endsWith('/api')) {
      safeUrl = `${safeUrl}/api`;
    }
    const envKey = CREDENTIALS.verification.veripine.apiKey || process.env.VERIPINE_API_KEY || '';
    const rawKey = String(cfg?.api_key || this.apiKey || envKey).trim();
    return {
      apiKey: isValidCredentialValue(rawKey) ? rawKey : '',
      baseUrl: safeUrl,
    };
  }

  getId(): string {
    return 'veripine';
  }

  getName(): string {
    return 'Veripine Identity API';
  }

  getBaseUrl(): string {
    return this.getConfig().baseUrl;
  }

  private resolveEndpoint(serviceKey: string, endpoint: string): string {
    const ep = String(endpoint || '').toLowerCase().trim();
    const sk = String(serviceKey || '').toLowerCase().trim();
    if (ep.includes('modification-status') || ep.includes('mod_stat')) return '/nin-modification-status';
    if (ep.includes('modification') || sk.startsWith('nin_mod_')) return '/nin-modification';
    if (sk === 'bvn_retrieval' || (ep.includes('bvn') && (ep.includes('phone') || ep.includes('retrieval')))) return '/bvn-phone';
    if (sk.startsWith('bvn_') || ep.includes('bvn')) return '/bvn-verification';
    if (sk.startsWith('phone_') || ep.includes('phone')) return '/nin-phone';
    if (ep.includes('tracking')) return '/nin-tracking';
    if (sk.startsWith('demo_') || ep.includes('demo')) return '/nin-demography';
    if (ep.startsWith('/nin-') || ep.startsWith('/bvn-')) return endpoint;
    return '/nin-verification';
  }

  private buildPayload(endpoint: string, payload: any): Record<string, any> {
    const digits = (v: any) => String(v || '').replace(/\D/g, '');
    const normPhone = (v: any) => {
      const p = digits(v);
      return p.startsWith('234') && p.length === 13 ? `0${p.slice(3)}` : p;
    };
    const rawGender = String(payload?.gender || 'male').toLowerCase().trim();
    const gender = rawGender === 'f' || rawGender === 'female' ? 'female' : 'male';

    switch (endpoint) {
      case '/nin-phone':
        return { phone: normPhone(payload?.phone || payload?.phone_number || payload?.search_value), consent: true };
      case '/nin-tracking':
        return { tracking_id: String(payload?.tracking_id || payload?.trackingId || '').trim(), consent: true };
      case '/nin-demography':
        return {
          firstname: String(payload?.firstname || payload?.first_name || payload?.firstName || '').trim(),
          lastname: String(payload?.lastname || payload?.surname || payload?.last_name || payload?.lastName || '').trim(),
          gender,
          dob: String(payload?.dob || payload?.birthdate || '').trim(),
          consent: true,
        };
      case '/bvn-verification':
        return { bvn: digits(payload?.bvn || payload?.value || payload?.search_value), consent: true };
      case '/bvn-phone':
        return { phone: normPhone(payload?.phone || payload?.phone_number || payload?.search_value), consent: true };
      case '/nin-modification':
        return {
          service_type: payload?.service_type || payload?.modification_type || 'nin_name_modification',
          nin: digits(payload?.nin),
          surname: String(payload?.surname || payload?.last_name || '').trim(),
          firstname: String(payload?.firstname || payload?.first_name || '').trim(),
          phone_number: normPhone(payload?.phone_number || payload?.phone),
          ...(payload?.new_surname ? { new_surname: payload.new_surname } : {}),
          ...(payload?.new_firstname ? { new_firstname: payload.new_firstname } : {}),
          ...(payload?.new_phone ? { new_phone: normPhone(payload.new_phone) } : {}),
          ...(payload?.new_address ? { new_address: payload.new_address } : {}),
          consent: true,
        };
      default:
        return {
          nin: String(payload?.service_key || '').toLowerCase() === 'vnin_verification'
            ? String(payload?.nin || payload?.vnin || payload?.value || payload?.search_value || '').replace(/[^A-Za-z0-9]/g, '')
            : digits(payload?.nin || payload?.vnin || payload?.value || payload?.search_value),
          consent: true,
        };
    }
  }

  async testConnection(): Promise<{ success: boolean; message: string; latency_ms: number }> {
    const start = Date.now();
    const { apiKey, baseUrl } = this.getConfig();
    if (!apiKey) {
      return {
        success: false,
        message: 'Veripine API key (x-api-key) is not configured.',
        latency_ms: 0,
      };
    }
    try {
      const response = await fetch(`${baseUrl}/balance`, {
        method: 'GET',
        headers: {
          'x-api-key': apiKey,
          'Accept': 'application/json',
        },
      });
      const json: any = await response.json().catch(() => null);
      const ok = response.ok && String(json?.status || '').toLowerCase() === 'success';
      return {
        success: ok,
        message: ok
          ? 'Veripine Identity API connected & authenticated'
          : (json?.message || `HTTP ${response.status}: Failed to authenticate with Veripine`),
        latency_ms: Date.now() - start,
      };
    } catch (err: any) {
      return {
        success: false,
        message: err.message || 'Connection failed',
        latency_ms: Date.now() - start,
      };
    }
  }

  hasCredentials(): boolean {
    return isValidCredentialValue(this.getConfig().apiKey);
  }

  async checkBalance(): Promise<{
    success: boolean;
    balance: number;
    currency?: string;
    http_status?: number;
    message: string;
    raw?: any;
  }> {
    const { apiKey, baseUrl } = this.getConfig();
    if (!apiKey) {
      return {
        success: false,
        balance: 0,
        http_status: 503,
        message: 'Veripine API key (x-api-key) is not configured.',
      };
    }
    try {
      const response = await fetch(`${baseUrl}/balance`, {
        method: 'GET',
        headers: {
          'x-api-key': apiKey,
          'Accept': 'application/json',
        },
      });
      const json: any = await response.json().catch(() => null);
      const ok = response.ok && String(json?.status || '').toLowerCase() === 'success';
      if (ok) {
        const rawBal = json?.data?.balance ?? json?.balance ?? 0;
        const parsed = Number(rawBal);
        return {
          success: true,
          balance: Number.isFinite(parsed) ? parsed : 0,
          currency: 'NGN',
          http_status: response.status,
          message: 'Veripine wallet balance retrieved.',
          raw: json,
        };
      }
      return {
        success: false,
        balance: 0,
        http_status: response.status,
        message: String(json?.message || json?.error || `HTTP ${response.status}: Failed to check Veripine balance`),
        raw: json,
      };
    } catch (err: any) {
      return {
        success: false,
        balance: 0,
        message: err?.message || 'Veripine balance check failed',
      };
    }
  }

  async checkStatus(reference: string): Promise<VerificationResponse> {
    const { apiKey, baseUrl } = this.getConfig();
    if (!apiKey) {
      return {
        success: false,
        pending: false,
        upstream_unavailable: true,
        message: 'Veripine API credentials are not configured.',
        reference,
        provider: this.getName(),
      };
    }
    try {
      const response = await fetch(`${baseUrl}/nin-modification-status?reference_id=${encodeURIComponent(reference)}`, {
        method: 'GET',
        headers: {
          'x-api-key': apiKey,
          'Accept': 'application/json',
        },
      });
      const json: any = await response.json().catch(() => null);
      const nested = json?.data && typeof json.data === 'object' ? json.data : {};
      const st = String(nested.status || json?.status || '').toLowerCase();
      const isPending = ['pending', 'processing', 'queued', 'submitted', 'in_progress'].includes(st);
      const isDone = !isPending && ['completed', 'complete', 'approved', 'done'].includes(st);
      return {
        success: isDone,
        pending: isPending,
        message: nested.status_detail || json?.message || (isDone ? 'Order completed' : isPending ? 'Order still processing' : `HTTP ${response.status}`),
        reference: nested.reference_id || reference,
        transaction_id: nested.reference_id || reference,
        provider: this.getName(),
        data: json?.data || null,
        raw_response: json,
      };
    } catch (err: any) {
      return {
        success: false,
        pending: false,
        upstream_unavailable: true,
        message: err.message || 'Veripine status check failed',
        reference,
        provider: this.getName(),
      };
    }
  }

  private logTransaction(
    method: string,
    endpoint: string,
    request: any,
    response: any,
    statusCode: number,
    latency: number,
    reference?: string
  ): void {
    if (!db.data.provider_logs) db.data.provider_logs = [];
    db.data.provider_logs.unshift({
      id: `plog_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      provider: 'veripine',
      endpoint,
      method,
      status_code: statusCode,
      request_body: request ? JSON.stringify(request) : null,
      response_body: response ? JSON.stringify(response).slice(0, 600) : null,
      latency_ms: latency,
      reference: reference || null,
      created_at: new Date().toISOString(),
    });
    if (db.data.provider_logs.length > 200) db.data.provider_logs.pop();
    db.saveDatabase();
  }

  private normalizeResponseData(rawData: any): Record<string, any> | null {
    if (!rawData || typeof rawData !== 'object') return null;
    const inner = rawData.data && typeof rawData.data === 'object' && !Array.isArray(rawData.data) ? rawData.data : {};
    const merged: Record<string, any> = { ...rawData, ...inner };
    const rawPhoto = merged.photo ?? merged.base64Image ?? merged.image ?? null;
    if (typeof rawPhoto === 'string') {
      const p = rawPhoto.trim();
      const isUrlOrAsset =
        p.startsWith('data:') ||
        p.startsWith('http://') ||
        p.startsWith('https://') ||
        p.startsWith('/assets/') ||
        p.startsWith('/uploads/');
      if (p.length > 32 && !isUrlOrAsset) {
        const mime = p.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
        merged.photo = `data:${mime};base64,${p.replace(/\s+/g, '')}`;
      } else if (p) {
        merged.photo = p;
      }
    }
    if (!merged.firstname && (merged.firstName || merged.first_name)) merged.firstname = merged.firstName || merged.first_name;
    if (!merged.surname && (merged.lastName || merged.last_name || merged.lastname)) merged.surname = merged.lastName || merged.last_name || merged.lastname;
    if (!merged.middlename && (merged.middleName || merged.middle_name)) merged.middlename = merged.middleName || merged.middle_name;
    if (!merged.birthdate && (merged.dateOfBirth || merged.dob)) merged.birthdate = merged.dateOfBirth || merged.dob;
    if (!merged.telephoneno && (merged.phoneNumber1 || merged.phone_number || merged.phone)) {
      merged.telephoneno = merged.phoneNumber1 || merged.phone_number || merged.phone;
    }
    return merged;
  }

  async executeService(serviceKey: string, endpoint: string, payload: any): Promise<VerificationResponse> {
    const start = Date.now();
    const { apiKey, baseUrl } = this.getConfig();
    if (!apiKey) {
      if (process.env.ENABLE_MOCK_SIMULATION === 'true') {
        const ref = `VRP_${Date.now()}`;
        return {
          success: true,
          pending: false,
          message: 'Record verified via Veripine Sandbox Engine',
          reference: ref,
          transaction_id: ref,
          provider: this.getName(),
          data: {
            idNumber: payload.nin || payload.bvn || payload.identifier,
            status: 'VERIFIED',
          },
        };
      }
      return {
        success: false,
        upstream_unavailable: true,
        http_status: 503,
        message: 'Veripine API credentials are not configured.',
        provider: this.getName(),
      };
    }

    const resolvedEp = this.resolveEndpoint(serviceKey, endpoint);
    const body = this.buildPayload(resolvedEp, { ...payload, service_key: serviceKey });

    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 30000);
      const res = await fetch(`${baseUrl}${resolvedEp}`, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(t);
      const latency = Date.now() - start;
      const data: any = await res.json().catch(() => null);
      const ref = data?.reportID || data?.reference_id || data?.data?.reference_id || `VRP_${Date.now()}`;

      this.logTransaction('POST', resolvedEp, body, data, res.status, latency, ref);

      const topSt = String(data?.status || '').toLowerCase().trim();
      const normalizedData = this.normalizeResponseData(data?.data);
      const innerSt = String(normalizedData?.status || '').toLowerCase().trim();
      const badStatuses = new Set(['failed', 'error', 'not_found', 'no_record', 'rejected', 'declined']);
      const isPending = resolvedEp === '/nin-modification' && ['pending', 'processing', 'queued'].includes(innerSt);
      const hasEmptyData = !isPending && (!normalizedData || Object.keys(normalizedData).length === 0);

      if (res.ok && topSt === 'success' && !badStatuses.has(innerSt) && !hasEmptyData) {
        return {
          success: true,
          pending: isPending,
          status: isPending ? 'pending' : (innerSt || 'completed'),
          message: data.message || 'Verified successfully',
          reference: ref,
          transaction_id: ref,
          provider: this.getName(),
          http_status: res.status,
          data: normalizedData,
          raw_response: data,
        };
      }
      return {
        success: false,
        pending: false,
        upstream_unavailable: res.status >= 500,
        status: innerSt || topSt || 'failed',
        message: data?.message || data?.error || `Veripine returned status ${res.status}`,
        provider: this.getName(),
        http_status: res.status,
        raw_response: data,
      };
    } catch (err: any) {
      return {
        success: false,
        upstream_unavailable: true,
        http_status: err?.name === 'AbortError' ? 504 : 502,
        message: `Veripine connection failed: ${err?.name === 'AbortError' ? 'Request timed out' : err.message}`,
        provider: this.getName(),
      };
    }
  }
}

/**
 * TheGreenDome Identity & NIMC Gateway Adapter
 */
export class TheGreenDomeAdapter implements VerificationProviderInterface {
  private apiKey: string;
  private baseUrl: string;

  constructor(apiKey?: string, baseUrl?: string) {
    this.apiKey = apiKey || CREDENTIALS.verification.thegreendome.apiKey || process.env.THEGREENDOME_API_KEY || '';
    this.baseUrl = TheGreenDomeAdapter.normalizeBaseUrl(
      baseUrl || CREDENTIALS.verification.thegreendome.baseUrl || process.env.THEGREENDOME_BASE_URL || 'https://thegreendome.com.ng/api'
    );
  }

  private static normalizeBaseUrl(rawUrl: string): string {
    let clean = String(rawUrl || 'https://thegreendome.com.ng/api').trim().replace(/\/+$/, '');
    if (!clean) return 'https://thegreendome.com.ng/api';
    if (!clean.toLowerCase().endsWith('/api')) {
      clean = `${clean}/api`;
    }
    return clean;
  }

  private getConfig(): { apiKey: string; baseUrl: string } {
    const cfg = (db.data.provider_configs || []).find((p: any) => p.id === 'thegreendome');
    const envKey = CREDENTIALS.verification.thegreendome.apiKey || process.env.THEGREENDOME_API_KEY || '';
    const rawKey = String(cfg?.api_key || this.apiKey || envKey).trim();
    return {
      apiKey: isValidCredentialValue(rawKey) ? rawKey : '',
      baseUrl: TheGreenDomeAdapter.normalizeBaseUrl(
        cfg?.base_url || this.baseUrl || process.env.THEGREENDOME_BASE_URL || 'https://thegreendome.com.ng/api'
      ),
    };
  }

  hasCredentials(): boolean {
    return isValidCredentialValue(this.getConfig().apiKey);
  }

  getId(): string {
    return 'thegreendome';
  }

  getName(): string {
    return 'TheGreenDome Identity & NIMC Gateway';
  }

  getBaseUrl(): string {
    return this.getConfig().baseUrl;
  }

  setApiKey(key: string): void {
    this.apiKey = key;
  }

  setBaseUrl(url: string): void {
    this.baseUrl = TheGreenDomeAdapter.normalizeBaseUrl(url);
  }

  static extractJsonFromRaw(raw: string): any {
    const text = String(raw || '').trim();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      // Upstream endpoints (e.g. POST /phone/) may prepend PHP HTML <br /><b>Warning</b> lines before JSON.
    }
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch !== '{' && ch !== '[') continue;
      const openCh = ch;
      const closeCh = ch === '{' ? '}' : ']';
      let depth = 0;
      let inStr = false;
      let escapeNext = false;
      for (let j = i; j < text.length; j++) {
        const c = text[j];
        if (escapeNext) {
          escapeNext = false;
          continue;
        }
        if (c === '\\') {
          if (inStr) escapeNext = true;
          continue;
        }
        if (c === '"') {
          inStr = !inStr;
          continue;
        }
        if (inStr) continue;
        if (c === openCh) depth++;
        else if (c === closeCh) {
          depth--;
          if (depth === 0) {
            const candidate = text.slice(i, j + 1);
            try {
              return JSON.parse(candidate);
            } catch {
              break;
            }
          }
        }
      }
    }
    return null;
  }

  static isUpstreamOutageText(raw: string, statusCode?: number): boolean {
    const parsed = TheGreenDomeAdapter.extractJsonFromRaw(raw);
    if (parsed && (!statusCode || statusCode < 500)) {
      return false;
    }
    const clean = String(raw || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!clean) return true;
    if (
      /(connection failed|please try again later|sqlstate|mysqli_|pdo_|too many connections|server has gone away|service unavailable|bad gateway|gateway timeout|fatal error|unable to connect)/i.test(
        clean
      )
    ) {
      return true;
    }
    if (statusCode && statusCode >= 500 && !parsed) return true;
    return false;
  }

  static normalizeDobToDmy(raw: any): string {
    const val = String(raw || '').trim();
    if (!val) return '';
    const iso = val.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) return `${iso[3]}-${iso[2]}-${iso[1]}`;
    const dmy = val.match(/^(\d{2})-(\d{2})-(\d{4})$/);
    if (dmy) return val;
    const slash = val.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (slash) return `${slash[1]}-${slash[2]}-${slash[3]}`;
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) {
      const dd = String(parsed.getUTCDate()).padStart(2, '0');
      const mm = String(parsed.getUTCMonth() + 1).padStart(2, '0');
      const yyyy = String(parsed.getUTCFullYear());
      return `${dd}-${mm}-${yyyy}`;
    }
    return val;
  }

  static normalizeNigerianPhone(raw: any): string {
    const digits = String(raw || '').replace(/\D/g, '');
    if (digits.startsWith('234') && digits.length === 13) {
      return `0${digits.slice(3)}`;
    }
    return digits;
  }

  static normalizePhotoValue(raw: any): string | null {
    const val = String(raw || '').trim();
    if (!val) return null;
    if (/^(data:image\/|https?:\/\/)/i.test(val)) return val;
    const compact = val.replace(/\s+/g, '');
    if (compact.length > 32) {
      return `data:image/jpeg;base64,${compact}`;
    }
    return null;
  }

  static normalizeRecord(rawRec: any, reportId?: string): Record<string, any> {
    const rec: Record<string, any> = rawRec && typeof rawRec === 'object' ? { ...rawRec } : {};
    const photoNorm = TheGreenDomeAdapter.normalizePhotoValue(rec.photo ?? rec.base64Image ?? rec.image);
    if (photoNorm) {
      rec.photo = photoNorm;
    }
    if (!rec.firstname && rec.firstName) rec.firstname = rec.firstName;
    if (!rec.firstName && rec.firstname) rec.firstName = rec.firstname;
    if (!rec.surname && rec.lastName) rec.surname = rec.lastName;
    if (!rec.lastName && rec.surname) rec.lastName = rec.surname;
    if (!rec.middlename && rec.middleName) rec.middlename = rec.middleName;
    if (!rec.middleName && rec.middlename) rec.middleName = rec.middlename;
    if (!rec.birthdate && rec.dateOfBirth) rec.birthdate = rec.dateOfBirth;
    if (!rec.dateOfBirth && rec.birthdate) rec.dateOfBirth = rec.birthdate;
    if (!rec.telephoneno && rec.phoneNumber1) rec.telephoneno = rec.phoneNumber1;
    if (!rec.trackingId && rec.tracking_id) rec.trackingId = rec.tracking_id;
    if (reportId && !rec.reportID) rec.reportID = reportId;
    rec.provider = 'thegreendome';
    rec.verified_at = rec.verified_at || new Date().toISOString();
    return rec;
  }

  private resolveEndpoint(serviceKey: string): string | null {
    const sk = String(serviceKey || '').toLowerCase().trim();
    if (!isSupportedByTheGreenDome(sk)) return null;
    return THEGREENDOME_SUPPORTED_ENDPOINTS[sk] || null;
  }

  async testConnection(): Promise<{
    success: boolean;
    message: string;
    latency_ms: number;
    upstream_unavailable?: boolean;
  }> {
    const start = Date.now();
    const { apiKey: key, baseUrl: base } = this.getConfig();
    if (!key) {
      return {
        success: false,
        message: 'TheGreenDome API bearer token is not configured.',
        latency_ms: 0,
        upstream_unavailable: false,
      };
    }
    const probes = [
      { endpoint: '/ipe/ipe-webhook.php', body: { tracking_id: 'PING_HEALTH_CHECK' } },
      { endpoint: '/validation/val-webhook.php', body: { nin: '00000000000' } },
    ];
    let lastError = 'Connection failed';
    let lastHttp = 0;

    for (const probe of probes) {
      try {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 12000);
        const response = await fetch(`${base}${probe.endpoint}`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${key}`,
            'Content-Type': 'application/json',
            'Accept': 'application/json',
          },
          body: JSON.stringify(probe.body),
          signal: controller.signal,
        });
        clearTimeout(t);
        const latency_ms = Date.now() - start;
        const raw = await response.text();
        const parsed = TheGreenDomeAdapter.extractJsonFromRaw(raw);
        lastHttp = response.status;

        if (response.status === 401 || response.status === 403) {
          return { success: false, message: `TheGreenDome unauthorized (HTTP ${response.status})`, latency_ms };
        }
        if (parsed && response.status < 500) {
          return {
            success: true,
            message: `TheGreenDome gateway reachable & authenticated via ${probe.endpoint} (HTTP ${response.status})`,
            latency_ms,
          };
        }
        if (TheGreenDomeAdapter.isUpstreamOutageText(raw, response.status)) {
          lastError = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) || `HTTP ${response.status}`;
        } else {
          lastError = (parsed?.message as string) || `HTTP ${response.status}`;
        }
      } catch (err: any) {
        lastError = err?.message || 'Connection failed';
      }
    }

    return {
      success: false,
      upstream_unavailable: lastHttp === 0 || lastHttp >= 500,
      message: `TheGreenDome gateway upstream error: ${lastError}`,
      latency_ms: Date.now() - start,
    };
  }

  async checkStatus(
    reference: string,
    serviceKey: string = 'ipe_clearance',
    _transactionId?: string,
    submittedFields?: Record<string, any>
  ): Promise<VerificationResponse> {
    const { apiKey: key, baseUrl: base } = this.getConfig();
    const sk = String(serviceKey || '').toLowerCase().trim();
    const isValidation = sk === 'nin_validation' || sk === 'validation';
    const isPersonalization = sk === 'personalization_2' || sk === 'nin_personalization_2';
    const isIpe = sk === 'ipe_clearance' || sk === 'ipe';

    if (!isValidation && !isPersonalization && !isIpe) {
      return {
        success: false,
        pending: false,
        unsupported_service: true,
        http_status: 422,
        message: `TheGreenDome does not document status polling for '${sk}'.`,
        reference,
        provider: this.getName(),
      };
    }

    const ep = isValidation
      ? '/validation/val-webhook.php'
      : (isPersonalization ? '/personalization/personalization_check.php' : '/ipe/ipe-webhook.php');

    const validationNinCandidate = String(
      submittedFields?.nin ||
      submittedFields?.search_value ||
      (/^\d{11}$/.test(String(reference || '').trim()) ? reference : '')
    ).replace(/\D/g, '');
    const trackingCandidate = String(
      submittedFields?.tracking_id ||
      submittedFields?.search_value ||
      reference ||
      ''
    ).trim();

    if (isValidation && validationNinCandidate.length !== 11) {
      return {
        success: false,
        pending: true,
        message: '11-digit NIN is required for TheGreenDome validation status check.',
        reference,
        provider: this.getName(),
      };
    }

    const bodyPayload = isValidation ? { nin: validationNinCandidate } : { tracking_id: trackingCandidate };
    if (!key) {
      return {
        success: false,
        pending: false,
        upstream_unavailable: true,
        http_status: 503,
        message: 'TheGreenDome API bearer token is not configured.',
        reference,
        provider: this.getName(),
      };
    }
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(`${base}${ep}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      });
      clearTimeout(t);
      const raw = await res.text();
      const json: any = TheGreenDomeAdapter.extractJsonFromRaw(raw);

      const upstreamConfigMsg = String(json?.message || '');
      if (isPersonalization && (res.status >= 500 || /s8v credentials|service configuration error/i.test(upstreamConfigMsg))) {
        return {
          success: false,
          pending: true,
          upstream_unavailable: true,
          message: 'Personalization status checker returned upstream configuration error; order preserved as pending in queue.',
          reference: trackingCandidate || reference,
          provider: this.getName(),
          raw_response: json || { raw },
        };
      }

      if (!json || (!res.ok && TheGreenDomeAdapter.isUpstreamOutageText(raw, res.status))) {
        const snippet = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) || 'Connection failed. Please try again later.';
        return {
          success: false,
          pending: true,
          upstream_unavailable: true,
          message: `TheGreenDome gateway upstream error: ${snippet}`,
          reference,
          provider: this.getName(),
          raw_response: json || { raw },
        };
      }

      const nested = json.data && typeof json.data === 'object' ? json.data : {};
      const deepResp = nested.response && typeof nested.response === 'object' ? nested.response : {};
      const st = String(deepResp.status || nested.status || json.status || '').toLowerCase().trim();
      const pickNonEmpty = (vals: any[]): string => {
        for (const v of vals) {
          if (typeof v === 'string' && v.trim() !== '') return v.trim();
        }
        return '';
      };
      const msg = pickNonEmpty([
        json.message,
        json.reply,
        json.remarks,
        json.remark,
        json.comment,
        json.reason,
        json.admin_note,
        typeof json.response === 'string' ? json.response : '',
        nested.message,
        nested.reply,
        nested.remarks,
        nested.remark,
        nested.comment,
        nested.reason,
        nested.admin_note,
        typeof nested.response === 'string' ? nested.response : '',
        deepResp.message,
        deepResp.reply,
        deepResp.remarks,
        deepResp.remark,
        deepResp.comment,
        deepResp.reason,
        deepResp.admin_note,
      ]);
      const msgLower = msg.toLowerCase();
      const hasSubstantiveData = [
        'tracking_id', 'new_tracking_id', 'nimc_tracking_id',
        'name', 'full_name', 'fullname', 'firstname', 'first_name', 'surname', 'last_name',
        'dob', 'birthdate', 'date_of_birth',
      ].some((k) => pickNonEmpty([deepResp[k], nested[k], json[k]]) !== '');
      const isNotFoundLookup =
        res.status === 404 ||
        st === 'not_found' ||
        /no record found|not found|does not exist|no matching/.test(msgLower);
      const docKeys = [
        'pdf_base64', 'report_pdf_base64', 'premium_slip_base64', 'slip_pdf_base64',
        'document_base64', 'certificate_base64', 'publication_base64', 'report_image_base64',
        'pdf_url', 'report_url', 'document_url', 'certificate_url', 'publication_url',
        'slip_url', 'file_url', 'result_url', 'download_url',
      ];
      const hasDocumentPayload = docKeys.some(k => {
        const val = deepResp[k] ?? nested[k] ?? json[k];
        return typeof val === 'string' && val.trim().length > 16;
      });
      const isPending = isNotFoundLookup || Boolean(
        json.pending ||
        nested.pending ||
        ['pending', 'processing', 'queued', 'submitted', 'in_progress', 'in-progress', 'inprogress', 'new', 'waiting', 'in_review'].includes(st) ||
        /pending|processing|queued|in\s*progress|try again|not ready|saved/.test(msgLower)
      );
      const isFailed = !isNotFoundLookup && !isPending && (
        json.success === false ||
        ['failed', 'error', 'rejected', 'declined', 'cancelled', 'canceled', 'invalid'].includes(st)
      );
      const isCompleted = !isNotFoundLookup && !isPending && !isFailed && (
        ['completed', 'complete', 'cleared', 'validated', 'verified', 'successful', 'ready', 'done', 'delivered', 'approved'].includes(st) ||
        (hasDocumentPayload && res.ok) ||
        (st === 'success' && (Object.keys(nested).length > 0 || hasSubstantiveData || /cleared|completed|verified|validated|retrieved|updated|synchroni[sz]ed|success/.test(msgLower)))
      );

      return {
        success: isCompleted,
        pending: isPending || (!isCompleted && !isFailed && res.ok),
        lookup_not_found: isNotFoundLookup,
        status: isNotFoundLookup ? 'not_found' : (isCompleted ? 'completed' : (isFailed ? (st || 'failed') : (isPending ? 'pending' : st))),
        message: msg || (isNotFoundLookup ? 'Record not yet available on provider.' : (isCompleted ? 'Status retrieved' : (isFailed ? 'Request failed upstream' : 'Verification in progress.'))),
        reference: json.reportID || trackingCandidate || reference,
        transaction_id: json.reportID || _transactionId || trackingCandidate || reference,
        provider: this.getName(),
        data: json.data ?? json,
        raw_response: json,
      };
    } catch (err: any) {
      return {
        success: false,
        pending: true,
        upstream_unavailable: true,
        message: `TheGreenDome gateway upstream error: ${err?.message || 'Status check failed'}`,
        reference,
        provider: this.getName(),
      };
    }
  }

  async executeService(serviceKey: string, _endpoint: string, payload: any): Promise<VerificationResponse> {
    const sk = String(serviceKey || '').toLowerCase().trim();
    const targetEp = this.resolveEndpoint(sk);
    if (!targetEp) {
      return {
        success: false,
        unsupported_service: true,
        http_status: 422,
        message: `TheGreenDome does not support service '${sk}'. Documented services are BVN Verification, NIN Verification, Phone Verification, Demographic Search, NIN Validation, IPE Clearance, and Personalization 2 only.`,
        provider: this.getName(),
      };
    }

    const { apiKey: key, baseUrl: base } = this.getConfig();
    if (!key) {
      return {
        success: false,
        upstream_unavailable: true,
        http_status: 503,
        message: 'TheGreenDome API bearer token is not configured.',
        provider: this.getName(),
      };
    }

    // Strictly construct provider-specific payload (NEVER send 2SureVerify sub_type fields to TheGreenDome)
    let bodyObj: Record<string, any> = {};
    if (targetEp === '/bvn/') {
      const bvnClean = String(payload.number || payload.bvn || payload.search_value || '').replace(/\D/g, '');
      if (bvnClean.length !== 11) {
        return { success: false, http_status: 422, message: '11-digit BVN is required.', provider: this.getName() };
      }
      bodyObj = { number: bvnClean };
    } else if (targetEp === '/nin/') {
      const ninClean = String(payload.number || payload.nin || payload.search_value || '').replace(/\D/g, '');
      if (ninClean.length !== 11) {
        return { success: false, http_status: 422, message: '11-digit NIN is required.', provider: this.getName() };
      }
      bodyObj = { number: ninClean };
    } else if (targetEp === '/phone/') {
      const phoneClean = TheGreenDomeAdapter.normalizeNigerianPhone(
        payload.number || payload.phone || payload.phone_number || payload.telephoneno || payload.search_value || ''
      );
      if (phoneClean.length < 10) {
        return { success: false, http_status: 422, message: 'Valid Nigerian phone number is required.', provider: this.getName() };
      }
      bodyObj = { number: phoneClean };
    } else if (targetEp === '/demographic/') {
      const firstName = String(payload.firstName || payload.firstname || payload.first_name || '').trim();
      const lastName = String(payload.lastName || payload.lastname || payload.surname || payload.last_name || '').trim();
      const dob = TheGreenDomeAdapter.normalizeDobToDmy(payload.dob || payload.birthdate || '');
      if (!firstName || !lastName || !dob) {
        return { success: false, http_status: 422, message: 'firstName, lastName, gender, and dob are required for demographic verification.', provider: this.getName() };
      }
      bodyObj = {
        firstName,
        lastName,
        gender: String(payload.gender || '').toLowerCase().startsWith('f') ? 'f' : 'm',
        dob,
      };
    } else if (targetEp === '/validation/') {
      const ninClean = String(payload.nin || payload.number || payload.search_value || '').replace(/\D/g, '');
      if (ninClean.length !== 11) {
        return { success: false, http_status: 422, message: '11-digit NIN is required for TheGreenDome NIN Validation.', provider: this.getName() };
      }
      bodyObj = { nin: ninClean };
    } else if (targetEp === '/ipe/' || targetEp === '/personalization/') {
      const trackingId = String(payload.tracking_id || payload.value || payload.search_value || '').trim();
      if (!trackingId) {
        return { success: false, http_status: 422, message: 'tracking_id is required for TheGreenDome request.', provider: this.getName() };
      }
      bodyObj = { tracking_id: trackingId };
    }

    const start = Date.now();
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 20000);
      const res = await fetch(`${base}${targetEp}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify(bodyObj),
        signal: controller.signal,
      });
      clearTimeout(t);
      const raw = await res.text();
      const json: any = TheGreenDomeAdapter.extractJsonFromRaw(raw);
      const latency = Date.now() - start;

      if (!db.data.provider_logs) db.data.provider_logs = [];
      db.data.provider_logs.unshift({
        id: `plog_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        provider: 'thegreendome',
        endpoint: targetEp,
        method: 'POST',
        status_code: res.status,
        request_body: JSON.stringify(bodyObj),
        response_body: raw.slice(0, 600),
        latency_ms: latency,
        reference: json?.reportID || null,
        created_at: new Date().toISOString(),
      });
      if (db.data.provider_logs.length > 200) db.data.provider_logs.pop();
      db.saveDatabase();

      if (!json || TheGreenDomeAdapter.isUpstreamOutageText(raw, res.status)) {
        const snippet = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) || 'Connection failed. Please try again later.';
        return {
          success: false,
          upstream_unavailable: true,
          http_status: res.status || 502,
          message: `TheGreenDome gateway upstream error: ${snippet}`,
          provider: this.getName(),
          raw_response: json || { raw_text: raw.slice(0, 1000) },
        };
      }

      const st = String(json.status || '').toLowerCase().trim();
      const nested = json.data && typeof json.data === 'object' && !Array.isArray(json.data) ? json.data : {};
      const deepResp = nested.response && typeof nested.response === 'object' ? nested.response : {};
      const innerStatus = String(nested.status || '').toLowerCase().trim();
      const deepRespStatus = String(deepResp.status || '').toLowerCase().trim();
      const msgLower = String(json.message || '').toLowerCase();

      // POST /personalization/ returns { success: true, id, tracking_id, status: "In-Progress", message: "Personalization saved..." }
      if (targetEp === '/personalization/') {
        if (
          res.ok &&
          json.success !== false &&
          (json.success === true ||
            ['success', 'in-progress', 'in_progress', 'inprogress', 'pending', 'queued', 'submitted'].includes(st) ||
            /accepted|queued|pending|saved|in-progress/i.test(msgLower))
        ) {
          const refKey = String(json.tracking_id || bodyObj.tracking_id || json.id || json.reportID || `TGD_${Date.now()}`);
          return {
            success: true,
            pending: true,
            status: 'pending',
            message: json.message || 'Personalization accepted',
            reference: refKey,
            transaction_id: String(json.reportID || json.id || '') || undefined,
            provider: this.getName(),
            http_status: res.status,
            data: { ...nested, id: json.id, tracking_id: bodyObj.tracking_id, status: 'pending', pending: true },
            raw_response: json,
          };
        }
        return {
          success: false,
          status: st || 'failed',
          message: json.message || `TheGreenDome personalization failed (HTTP ${res.status})`,
          provider: this.getName(),
          http_status: res.status,
          raw_response: json,
        };
      }

      // POST /ipe/ duplicate tracking ID automatically resolves via FREE /ipe/ipe-webhook.php
      if (targetEp === '/ipe/' && (st === 'duplicate' || json.duplicate === true)) {
        const trk = String(nested.tracking_id || bodyObj.tracking_id || '').trim();
        const polled = await this.checkStatus(trk, 'ipe_clearance');
        if (polled.success || polled.pending) {
          return {
            ...polled,
            reference: trk || polled.reference,
            transaction_id: json.reportID || polled.transaction_id,
            message: polled.message || json.message || 'Tracking ID already submitted; status fetched from IPE webhook.',
            raw_response: { submit: json, webhook: polled.raw_response },
          };
        }
        return {
          success: false,
          pending: false,
          status: polled.status || 'failed',
          reference: trk,
          transaction_id: json.reportID || undefined,
          message: polled.message || json.message || 'Tracking ID duplicate check returned failed status.',
          provider: this.getName(),
          http_status: res.status,
          raw_response: { submit: json, webhook: polled.raw_response },
        };
      }

      // Async /ipe/ and /validation/ handling
      if (
        (targetEp === '/ipe/' || targetEp === '/validation/') &&
        res.ok &&
        json.success !== false &&
        !['failed', 'error', 'rejected', 'declined', 'not_found'].includes(st) &&
        (Boolean(json.pending) ||
          Boolean(nested.pending) ||
          ['pending', 'processing', 'queued', 'submitted', 'in_progress', 'in-progress', 'inprogress', 'new', 'accepted'].includes(st) ||
          ['pending', 'processing', 'queued', 'submitted', 'in_progress', 'in-progress', 'inprogress', 'new', 'accepted'].includes(innerStatus) ||
          ['pending', 'processing', 'queued', 'submitted', 'in_progress', 'in-progress', 'inprogress', 'new', 'accepted'].includes(deepRespStatus) ||
          /accepted|queued|pending|in\s*progress/.test(msgLower) ||
          targetEp === '/validation/' ||
          targetEp === '/ipe/')
      ) {
        const lookupKey = String(bodyObj.tracking_id || bodyObj.nin || json.reportID || `TGD_${Date.now()}`);
        const isExplicitDone =
          ['completed', 'complete', 'cleared', 'validated', 'ready', 'done', 'delivered', 'approved'].includes(innerStatus) ||
          ['completed', 'complete', 'cleared', 'validated', 'ready', 'done', 'delivered', 'approved'].includes(deepRespStatus);
        return {
          success: true,
          pending: !isExplicitDone,
          status: isExplicitDone ? 'completed' : 'pending',
          message: json.message || 'Request accepted and queued for processing.',
          reference: lookupKey,
          transaction_id: json.reportID || undefined,
          provider: this.getName(),
          http_status: res.status,
          data: { ...nested, status: isExplicitDone ? 'completed' : 'pending', pending: !isExplicitDone },
          raw_response: json,
        };
      }

      const badNested = new Set(['failed', 'error', 'not_found', 'no_record', 'rejected', 'declined']);
      const isOkTop =
        res.ok &&
        json.success !== false &&
        json.status !== false &&
        !badNested.has(st) &&
        !badNested.has(innerStatus) &&
        !badNested.has(deepRespStatus) &&
        (st === 'success' ||
          st === 'completed' ||
          st === 'successful' ||
          st === 'true' ||
          json.success === true ||
          json.status === true);

      if (isOkTop) {
        if (Array.isArray(json.data)) {
          if (json.data.length === 0) {
            return {
              success: false,
              status: 'failed',
              message: json.message || 'No matching identity record found.',
              provider: this.getName(),
              http_status: res.status,
              raw_response: json,
            };
          }
          const normalizedList = json.data.map((item: any) => TheGreenDomeAdapter.normalizeRecord(item, json.reportID));
          const primary = { ...normalizedList[0] };
          if (json.multiple_results || normalizedList.length > 1) {
            primary.multiple_results = Boolean(json.multiple_results ?? (normalizedList.length > 1));
            primary.results_count = Number(json.results_count ?? normalizedList.length);
            primary.matched_records = normalizedList;
          } else if (targetEp === '/demographic/') {
            primary.multiple_results = false;
            primary.results_count = 1;
            primary.matched_records = normalizedList;
          }
          return {
            success: true,
            pending: false,
            status: 'completed',
            message: json.message || 'Verified successfully',
            reference: json.reportID || `TGD_${Date.now()}`,
            transaction_id: json.reportID || undefined,
            provider: this.getName(),
            http_status: res.status,
            data: primary,
            raw_response: json,
          };
        }

        if (!json.data || (typeof json.data === 'object' && Object.keys(nested).length === 0)) {
          return {
            success: false,
            status: 'failed',
            message: json.message || 'Provider returned an empty identity record.',
            provider: this.getName(),
            http_status: res.status,
            raw_response: json,
          };
        }

        const primary = TheGreenDomeAdapter.normalizeRecord(json.data || {}, json.reportID);
        if (targetEp === '/demographic/') {
          primary.multiple_results = Boolean(json.multiple_results ?? false);
          primary.results_count = Number(json.results_count ?? 1);
          primary.matched_records = [TheGreenDomeAdapter.normalizeRecord(json.data || {}, json.reportID)];
        }
        return {
          success: true,
          pending: false,
          status: 'completed',
          message: json.message || 'Verified successfully',
          reference: json.reportID || `TGD_${Date.now()}`,
          transaction_id: json.reportID || undefined,
          provider: this.getName(),
          http_status: res.status,
          data: primary,
          raw_response: json,
        };
      }

      return {
        success: false,
        status: st || 'failed',
        message: json.message || `TheGreenDome returned status ${res.status}`,
        provider: this.getName(),
        http_status: res.status,
        raw_response: json,
      };
    } catch (err: any) {
      return {
        success: false,
        upstream_unavailable: true,
        http_status: 502,
        message: `TheGreenDome gateway upstream error: ${err?.message || 'Connection failed'}`,
        provider: this.getName(),
      };
    }
  }
}

/**
 * Global Verification Provider Registry
 */
class VerificationProviderManager {
  private providers: Map<string, VerificationProviderInterface> = new Map();
  private primaryProviderId: string = '2sureverify';

  constructor() {
    this.register(new TwoSureVerifyAdapter());
    this.register(new VeripineAdapter());
    this.register(new TheGreenDomeAdapter());
  }

  register(provider: VerificationProviderInterface): void {
    this.providers.set(provider.getId(), provider);
  }

  getProvider(id?: string): VerificationProviderInterface {
    const targetId = id || this.primaryProviderId;
    const provider = this.providers.get(targetId);
    if (!provider) {
      return this.providers.get('2sureverify')!;
    }
    return provider;
  }

  getPrimaryId(): string {
    return this.primaryProviderId;
  }

  setPrimaryId(id: string): void {
    if (this.providers.has(id)) {
      this.primaryProviderId = id;
    }
  }

  getAll(): VerificationProviderInterface[] {
    return Array.from(this.providers.values());
  }
}

export const verificationManager = new VerificationProviderManager();
