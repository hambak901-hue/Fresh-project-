/**
 * @file verification.ts
 * Phase 5 Complete Identity Verification, Modification & Enrolment Router.
 * Implements 2SureVerify as primary provider with Veripine failover,
 * wallet balance safety, automatic refunds, customer consent, and complete service coverage.
 */

import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { db, VerificationRecord, IdentityServiceConfig } from '../db/database.js';
import { CREDENTIALS } from '../config/credentials.js';
import { parseToken, requireVerifiedEmail, verifyCustomerTransactionPin } from './auth.js';
import { isConsoleRole } from '../services/dashboardConfig.js';
import { verificationManager } from '../adapters/verification/VerificationAdapter.js';
import { sanitizeCustomerError } from '../services/errorSanitizer.js';
import {
  THEGREENDOME_COSTS,
  THEGREENDOME_SUPPORTED_ENDPOINTS,
  TWOSUREVERIFY_IPE_SUBTYPES,
  TWOSUREVERIFY_VALIDATION_SUBTYPES,
  ensureCommercialDefaults,
  findIdentityServiceByKey,
  getProviderConfiguredStatus,
  getProviderServiceCapability,
  getVeripineEndpointForService,
} from '../services/commercialDefaults.js';
import {
  UPLOAD_DIR,
  extractAndPersistProviderArtifacts,
  identityWebhookRouter,
  performSingleAtomicVerificationRefund,
  stripCustomerVerificationRecord,
} from './identityWebhooks.js';

export const verificationRouter = Router();

// Webhook aliases (/api/verification/webhooks/2sureverify & /thegreendome)
verificationRouter.use('/webhooks', identityWebhookRouter);
verificationRouter.use('/webhook', identityWebhookRouter);

function requireAuth(req: any, res: any, next: any) {
  const session = parseToken(req.headers.authorization || (req.query?.token ? `Bearer ${req.query.token}` : ''));
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(401).json({ error: 'User does not exist' });
  }
  req.user = user;
  next();
}

// -------------------------------------------------------------
// 1. SERVICES CATALOGUE & PUBLIC PRICES (Never exposes wholesale costs)
// -------------------------------------------------------------
verificationRouter.get('/services', (req, res) => {
  ensureCommercialDefaults(db.data);
  const services: IdentityServiceConfig[] = (db.data.identity_services || []).filter((s: IdentityServiceConfig) => s.enabled);

  const safeServices = services.map((s: IdentityServiceConfig) => {
    const sk = String(s.key || '').toLowerCase();
    const provLower = String(s.provider || '').toLowerCase();
    const supportsSubtypes =
      provLower === '2sureverify' && (sk === 'validation' || sk === 'nin_validation' || sk === 'ipe_clearance');
    const subtypeList =
      supportsSubtypes && (sk === 'validation' || sk === 'nin_validation')
        ? TWOSUREVERIFY_VALIDATION_SUBTYPES.map((st) => ({
            key: st.key,
            label: st.label,
            description: st.description,
          }))
        : supportsSubtypes && sk === 'ipe_clearance'
          ? TWOSUREVERIFY_IPE_SUBTYPES.map((st) => ({
              key: st.key,
              label: st.label,
              description: st.description,
            }))
          : undefined;

    return {
      key: s.key,
      name: s.name,
      category: s.category,
      price: s.selling_price,
      selling_price: s.selling_price,
      required_fields: s.required_fields,
      description: s.description,
      slip_type_supported: s.slip_type_supported,
      fulfilment_mode: (s as any).fulfilment_mode,
      supports_subtypes: supportsSubtypes,
      ...(subtypeList ? { subtype_options: subtypeList } : {}),
    };
  });

  const categories = {
    nin_verification: safeServices.filter(s => s.category === 'NIN Verification'),
    bvn_verification: safeServices.filter(s => s.category === 'BVN Verification'),
    nin_modification: safeServices.filter(s => s.category === 'NIN Modification'),
    personalisation: safeServices.filter(s => s.category === 'Personalisation'),
    enrolment: safeServices.filter(s => s.category === 'Enrolment'),
    additional_services: safeServices.filter(s => s.category === 'Additional Services'),
  };

  const activeTemplates = db.getSlipTemplates(true);
  res.json({
    success: true,
    services: safeServices,
    categories,
    slipTypes: activeTemplates.map(t => ({
      id: (t as any).slip_code || t.id,
      name: t.name,
      price: Number(t.price || 0),
      description: t.description,
    })),
    slipTemplates: activeTemplates.map(t => ({
      ...t,
      is_demo_preview: true,
      watermark_notice: 'SAMPLE PREVIEW ONLY - Not actual identity record',
    })),
  });
});

verificationRouter.get('/slip-templates', (req, res) => {
  ensureCommercialDefaults(db.data);
  const { category } = req.query;
  let templates = db.getSlipTemplates(true);
  if (category && category !== 'ALL') {
    templates = templates.filter(t => t.category === category);
  }
  res.json({
    success: true,
    count: templates.length,
    templates: templates.map(t => ({
      ...t,
      is_demo_preview: true,
      watermark_notice: 'SAMPLE PREVIEW ONLY - Not actual identity record',
    })),
  });
});

// -------------------------------------------------------------
// 2. HELPER ENDPOINTS: BVN MODIFICATION & ENROLMENT BANKS
// -------------------------------------------------------------
verificationRouter.get('/banks/modification', async (req, res) => {
  try {
    const adapter = verificationManager.getProvider('2sureverify') as any;
    const liveBanks = typeof adapter.getBvnModificationBanks === 'function'
      ? await adapter.getBvnModificationBanks()
      : { success: false, data: [] };
    if (liveBanks.success && Array.isArray(liveBanks.data) && liveBanks.data.length > 0) {
      const clientBanks = liveBanks.data.map((b: any) => ({
        bank_name: b.bank_name,
        price: Number(b.price || 0) + 4000,
      }));
      return res.json({ success: true, data: clientBanks });
    }
    res.json({
      success: true,
      data: [
        { bank_name: 'ACCESS BANK', price: 18000 },
        { bank_name: 'FIRST BANK', price: 18000 },
        { bank_name: 'GT BANK', price: 18000 },
        { bank_name: 'ZENITH BANK', price: 18000 },
        { bank_name: 'UBA', price: 18000 },
        { bank_name: 'FCMB', price: 18000 },
        { bank_name: 'STANBIC IBTC', price: 18000 },
        { bank_name: 'OPAY / PALMPAY (MICROFINANCE)', price: 18000 },
        { bank_name: 'NIBSS AGENCY', price: 10000 },
      ],
    });
  } catch {
    res.json({
      success: true,
      data: [
        { bank_name: 'ACCESS BANK', price: 18000 },
        { bank_name: 'FIRST BANK', price: 18000 },
        { bank_name: 'GT BANK', price: 18000 },
        { bank_name: 'ZENITH BANK', price: 18000 },
      ],
    });
  }
});

verificationRouter.get('/banks/enrollment', async (req, res) => {
  try {
    const provider = verificationManager.getProvider('2sureverify');
    const cfg = (db.data.provider_configs || []).find((p: any) => p.id === '2sureverify');
    const apiKey = String(
      cfg?.api_key ||
        CREDENTIALS.verification.sureverify.apiKey ||
        process.env.TWOSUREVERIFY_API_KEY ||
        process.env.SUREVERIFY_API_KEY ||
        process.env['2SUREVERIFY_API_KEY'] ||
        ''
    ).trim();
    const response = await fetch(`${provider.getBaseUrl()}/api/v1/bvn_enrollment_banks.php`, {
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'X-Api-Key': apiKey,
        'Accept': 'application/json',
      },
    });
    const json = await response.json();
    if (json.success && Array.isArray(json.data)) {
      const clientBanks = json.data.map((b: any) => ({
        bank_name: b.bank_name,
        price: b.price + 3000,
      }));
      return res.json({ success: true, data: clientBanks });
    }
    res.json({
      success: true,
      data: [
        { bank_name: 'Access Bank', price: 6000 },
        { bank_name: 'GTBank', price: 6000 },
        { bank_name: 'Zenith Bank', price: 6000 },
        { bank_name: 'First Bank', price: 6000 },
        { bank_name: 'UBA', price: 6000 },
        { bank_name: 'Fidelity Bank', price: 6000 },
      ],
    });
  } catch {
    res.json({
      success: true,
      data: [
        { bank_name: 'Access Bank', price: 6000 },
        { bank_name: 'GTBank', price: 6000 },
        { bank_name: 'Zenith Bank', price: 6000 },
      ],
    });
  }
});

const INSTANT_NIN_SKUS_FOR_FAILOVER = new Set([
  'nin_v1',
  'nin_v2',
  'nin_v3',
  'phone_v1',
  'phone_v2',
  'phone_v3',
  'demo_v1',
  'demo_v2',
  'demo_v3',
  'vnin_verification',
]);

const INSTANT_BVN_SKUS_FOR_FAILOVER = new Set(['bvn_v1', 'bvn_v2', 'bvn_v3']);

function parseBooleanSetting(raw: any, defaultVal = true): boolean {
  if (raw === undefined || raw === null || raw === '') return defaultVal;
  if (typeof raw === 'boolean') return raw;
  const s = String(raw).trim().toLowerCase();
  if (['0', 'false', 'off', 'no'].includes(s)) return false;
  if (['1', 'true', 'on', 'yes'].includes(s)) return true;
  return defaultVal;
}

function mapServiceKeyForTheGreenDomeFallback(sk: string): string {
  if (sk.startsWith('demo_')) return 'demo_v1';
  if (sk.startsWith('nin_')) return 'nin_v1';
  if (sk.startsWith('phone_')) return 'phone_v1';
  if (sk.startsWith('bvn_') && sk !== 'bvn_retrieval') return 'bvn_v1';
  return sk;
}

export function resolveExpressProviderChain(
  service: any,
  assignedProvId: string,
  dbData: any
): Array<{
  providerId: string;
  dispatchServiceKey: string;
  endpoint: string;
  wholesaleCost: number;
}> {
  const sk = String(service?.key || service?.service_key || '').toLowerCase().trim();
  const isInstantNinSku = INSTANT_NIN_SKUS_FOR_FAILOVER.has(sk);
  const isInstantBvnSku = INSTANT_BVN_SKUS_FOR_FAILOVER.has(sk);

  // Strict Single-Provider Dispatch for non-2SV providers, bvn_retrieval, and non-instant/manual SKUs
  if (assignedProvId !== '2sureverify' || (!isInstantNinSku && !isInstantBvnSku)) {
    const cap = getProviderServiceCapability(assignedProvId, service, dbData);
    if (!cap.supported || !cap.configured) return [];
    return [
      {
        providerId: assignedProvId,
        dispatchServiceKey: sk,
        endpoint: cap.endpoint || service.endpoint || '',
        wholesaleCost: Number(cap.wholesale_cost ?? service.wholesale_cost ?? 0),
      },
    ];
  }

  const chain: Array<{
    providerId: string;
    dispatchServiceKey: string;
    endpoint: string;
    wholesaleCost: number;
  }> = [];

  const primaryCap = getProviderServiceCapability('2sureverify', service, dbData);
  if (primaryCap.supported && primaryCap.configured) {
    chain.push({
      providerId: '2sureverify',
      dispatchServiceKey: sk,
      endpoint: primaryCap.endpoint || service.endpoint || '',
      wholesaleCost: Number(primaryCap.wholesale_cost ?? service.wholesale_cost ?? 0),
    });
  }

  const settings: any = dbData?.settings || {};
  const integ: any = settings.provider_integration_settings || {};

  let autoFallback = true;
  let candidateOrder: string[] = [];

  if (isInstantBvnSku) {
    autoFallback = parseBooleanSetting(settings.bvn_auto_fallback ?? integ.auto_failover_enabled, true);
    const fbCfg = String(settings.bvn_fallback_provider ?? integ.fallback_bvn_provider ?? 'veripine')
      .toLowerCase()
      .trim();
    if (autoFallback && fbCfg !== 'none') {
      candidateOrder = [fbCfg, 'thegreendome', 'veripine'];
    }
  } else {
    autoFallback = parseBooleanSetting(settings.identity_auto_fallback ?? integ.auto_failover_enabled, true);
    const fbCfg = String(settings.fallback_identity_provider ?? integ.fallback_identity_provider ?? '')
      .toLowerCase()
      .trim();
    if (autoFallback && fbCfg !== 'none') {
      candidateOrder = sk === 'vnin_verification' ? ['veripine'] : [fbCfg, 'thegreendome', 'veripine'];
    }
  }

  const seen = new Set<string>(chain.map((c) => c.providerId));
  for (const rawCand of candidateOrder) {
    const candId = String(rawCand || '').toLowerCase().trim();
    if (!candId || candId === 'none' || candId === '2sureverify' || candId === 'hambak_manual' || seen.has(candId)) {
      continue;
    }

    if (candId === 'thegreendome') {
      if (sk === 'vnin_verification') continue;
      const mappedSk = mapServiceKeyForTheGreenDomeFallback(sk);
      const tgdCap = getProviderServiceCapability(
        'thegreendome',
        { ...service, key: mappedSk, service_key: mappedSk },
        dbData
      );
      if (tgdCap.supported && tgdCap.configured) {
        seen.add('thegreendome');
        chain.push({
          providerId: 'thegreendome',
          dispatchServiceKey: mappedSk,
          endpoint: tgdCap.endpoint || THEGREENDOME_SUPPORTED_ENDPOINTS[mappedSk] || '',
          wholesaleCost: Number(tgdCap.wholesale_cost ?? THEGREENDOME_COSTS[mappedSk] ?? service.wholesale_cost ?? 0),
        });
      }
      continue;
    }

    if (candId === 'veripine') {
      const vpStatus = getProviderConfiguredStatus('veripine', dbData);
      if (vpStatus.configured) {
        seen.add('veripine');
        const mappings: any[] = dbData?.provider_service_mappings || [];
        const mapRow = mappings.find(
          (m: any) =>
            String(m.provider_id || '').toLowerCase() === 'veripine' &&
            String(m.service_key || '').toLowerCase() === sk
        );
        const vpEp =
          mapRow?.provider_endpoint && !String(mapRow.provider_endpoint).startsWith('/verify/')
            ? String(mapRow.provider_endpoint)
            : getVeripineEndpointForService(sk);
        chain.push({
          providerId: 'veripine',
          dispatchServiceKey: sk,
          endpoint: vpEp,
          wholesaleCost:
            mapRow?.wholesale_cost !== undefined && mapRow?.wholesale_cost !== null
              ? Number(mapRow.wholesale_cost)
              : Number(service.wholesale_cost ?? 0),
        });
      }
    }
  }

  return chain;
}

// -------------------------------------------------------------
// 3. MAIN VERIFICATION & PROVIDER DISPATCH ENGINE
// -------------------------------------------------------------
verificationRouter.post('/verify', requireAuth, async (req: any, res) => {
  if (!requireVerifiedEmail(req, res)) return;
  ensureCommercialDefaults(db.data);
  try {
    const serviceKey = req.body.serviceKey || req.body.service_key;
    const consent = Boolean(req.body.consent || req.body.ndpr_consent);
    const payload = req.body.payload ? { ...req.body.payload } : { ...req.body };
    const idempKey = String(
      req.headers['x-idempotency-key'] || req.body.idempotency_key || payload.idempotency_key || ''
    ).trim();
    const submittedPin = String(req.body.pin || req.body.transaction_pin || payload.pin || '').trim();
    delete payload.serviceKey;
    delete payload.service_key;
    delete payload.consent;
    delete payload.ndpr_consent;
    delete payload.testSandbox;
    delete payload.pin;
    delete payload.transaction_pin;

    if (!serviceKey) {
      return res.status(400).json({ error: 'Service key is required' });
    }

    // Idempotent replay check before PIN/debit so retries never double-charge
    if (idempKey) {
      const existing: any = (db.data.verifications || []).find(
        (v: any) => v.user_id === req.user.id && v.idempotency_key === idempKey
      );
      if (existing) {
        if (existing.status === 'failed' || existing.refunded === true) {
          return res.status(409).json({
            success: false,
            idempotent_replay: true,
            refunded: Boolean(existing.refunded),
            status: 'failed',
            reference: existing.reference,
            recordId: existing.id,
            newBalance: req.user.wallet_balance,
            balance_after: req.user.wallet_balance,
            error:
              existing.error_message ||
              'This verification request failed and was already refunded. Please start a fresh request.',
          });
        }
        return res.json({
          success: true,
          idempotent_replay: true,
          pending: existing.status === 'pending',
          status: existing.status,
          fulfilment_mode: existing.fulfilment_mode || 'provider_instant',
          reference: existing.reference,
          recordId: existing.id,
          slip_type: existing.slip_type,
          slip_name: existing.slip_name || null,
          newBalance: req.user.wallet_balance,
          record: stripCustomerVerificationRecord(existing),
          result: existing.result,
          message: 'Verification request retrieved safely (idempotent replay).',
        });
      }
    }

    if (!verifyCustomerTransactionPin(req, res, req.user, submittedPin, 'identity_verification')) {
      return;
    }

    if (!consent) {
      return res.status(400).json({
        error: 'Customer consent is required. You must certify that the individual has authorized this verification in accordance with NDPR regulations.',
      });
    }

    const service: any = findIdentityServiceByKey(db.data.identity_services || [], String(serviceKey));
    if (!service) {
      return res.status(404).json({ error: `Service "${serviceKey}" is not recognized` });
    }

    if (!service.enabled) {
      return res.status(400).json({ error: `Service "${service.name}" is currently disabled by administrator` });
    }

    for (const field of service.required_fields || []) {
      if (payload[field] === undefined || String(payload[field]).trim() === '') {
        return res.status(400).json({ error: `Missing required field: ${field}` });
      }
    }

    const fulfilmentMode =
      (service as any).fulfilment_mode || (service.provider === 'hambak_manual' ? 'internal_manual' : 'provider_instant');
    const isManualRoute = fulfilmentMode === 'internal_manual' || service.provider === 'hambak_manual';
    const assignedProvId = String(service.provider || '2sureverify').toLowerCase().trim();

    let providerChain: Array<{
      providerId: string;
      dispatchServiceKey: string;
      endpoint: string;
      wholesaleCost: number;
    }> = [];
    if (!isManualRoute) {
      providerChain = resolveExpressProviderChain(service, assignedProvId, db.data);
      if (providerChain.length === 0) {
        return res.status(422).json({
          success: false,
          error: 'This identity service is currently unavailable on its assigned gateway. Please contact support or try again shortly.',
        });
      }
    }

    const activeSlips = db.getSlipTemplates(true);
    const requestedSlipIdOrCode = String(payload.slip_template_id || payload.slip_type || '').trim();
    const matchedSlip: any = requestedSlipIdOrCode
      ? activeSlips.find(
          (t: any) => t.id === requestedSlipIdOrCode || t.slip_code === requestedSlipIdOrCode
        )
      : null;
    const baseServicePrice = Number(service.selling_price || 0);
    const slipPrice = matchedSlip && Number(matchedSlip.price || 0) > 0 ? Number(matchedSlip.price) : 0;
    const customerPrice =
      service.slip_type_supported !== false && slipPrice > 0
        ? (service.key === 'bvn_retrieval' ? Math.max(baseServicePrice, slipPrice) : slipPrice)
        : baseServicePrice;
    const resolvedSlipType = matchedSlip?.slip_code || payload.slip_type || (service.key.startsWith('bvn_') ? 'bvnBasic' : 'ninStandard');
    const resolvedSlipName = matchedSlip?.name || null;

    const searchValue = String(
      payload.nin || payload.bvn || payload.phone || payload.firstname || payload.identifier || payload.ticket_id || payload.tracking_id || 'Request'
    ).trim();

    if (customerPrice <= 0) {
      return res.status(422).json({ error: 'Service selling price is not configured.' });
    }

    if (req.user.wallet_balance < customerPrice) {
      return res.status(400).json({
        error: `Insufficient wallet balance. This service costs ₦${customerPrice.toLocaleString()}. Your current balance is ₦${req.user.wallet_balance.toLocaleString()}. Please fund your wallet.`,
      });
    }

    const txnRef = `VRF_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    let debitResult;
    try {
      debitResult = db.adjustBalance(
        req.user.id,
        -customerPrice,
        String(service.category || '').includes('BVN') ? 'bvn_verification' : 'nin_verification',
        `${service.name}: ${searchValue}`,
        'internal',
        { serviceKey: service.key, payload, reference: txnRef, slip_type: resolvedSlipType }
      );
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }

    if (isManualRoute) {
      const record: any = {
        id: `vrf_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        user_id: req.user.id,
        type: service.category,
        service_key: service.key,
        service_name: service.name,
        search_value: searchValue,
        provider: 'hambak_manual',
        fulfilment_mode: 'internal_manual',
        cost: customerPrice,
        provider_cost: 0,
        internal_fulfilment_cost: Number((service as any).internal_fulfilment_cost || 0),
        status: 'pending',
        reference: txnRef,
        payment_reference: txnRef,
        provider_reference: null,
        provider_transaction_id: null,
        refunded: false,
        idempotency_key: idempKey || null,
        slip_type: resolvedSlipType,
        slip_name: resolvedSlipName,
        has_slip: false,
        submitted_fields: payload,
        supporting_documents: [],
        document_review_checklist: {},
        additional_info_history: [],
        status_history: [
          {
            id: `vsh_${Date.now()}`,
            previous_status: null,
            new_status: 'pending',
            actor_type: 'customer',
            actor_id: req.user.id,
            note: 'Queued for HAMBAK MANUAL fulfilment desk.',
            customer_visible: true,
            created_at: new Date().toISOString(),
          },
        ],
        sla_due_at: new Date(Date.now() + Number((service as any).sla_hours || 24) * 3600000).toISOString(),
        result: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      if (!db.data.verifications) db.data.verifications = [];
      db.data.verifications.unshift(record);
      db.saveDatabase();

      db.logAudit(
        'IDENTITY_MANUAL_QUEUED',
        { serviceKey: service.key, reference: record.reference, cost: customerPrice },
        req.user.id,
        req.user.email
      );
      db.addNotification(
        req.user.id,
        `${service.name} Queued for Processing`,
        `Your request (${record.reference}) has been queued with our fulfilment desk.`,
        'info'
      );

      return res.json({
        success: true,
        pending: true,
        status: 'pending',
        fulfilment_mode: 'internal_manual',
        message: `${service.name} queued with our internal fulfilment desk.`,
        reference: record.reference,
        slip_type: resolvedSlipType,
        slip_name: resolvedSlipName,
        newBalance: debitResult.user.wallet_balance,
        recordId: record.id,
        record: stripCustomerVerificationRecord(record),
        service: { key: service.key, name: service.name, category: service.category },
      });
    }

    let providerResult: any = {
      success: false,
      pending: false,
      message: 'Upstream identity verification failed.',
      http_status: 502,
    };
    let usedProvId = providerChain[0].providerId;
    let usedWholesaleCost = providerChain[0].wholesaleCost;
    let primaryErrorMsg: string | null = null;
    const attemptErrors: string[] = [];

    for (let idx = 0; idx < providerChain.length; idx++) {
      const candidate = providerChain[idx];
      usedProvId = candidate.providerId;
      usedWholesaleCost = candidate.wholesaleCost;
      const adapter = verificationManager.getProvider(candidate.providerId);
      const attemptPayload = idx === 0 ? payload : { ...payload, reference: `${txnRef}_FB${idx}` };
      const attemptRes = await adapter.executeService(
        candidate.dispatchServiceKey,
        candidate.endpoint,
        attemptPayload,
        false
      );

      if (attemptRes.success || attemptRes.pending) {
        providerResult = attemptRes;
        break;
      }

      const rawCandMsg = String(attemptRes.message || 'Verification failed').trim();
      const candCode = Number(attemptRes.http_status || 502);
      attemptErrors.push(`[${candidate.providerId} HTTP ${candCode}] ${rawCandMsg}`);

      if (idx === 0 && rawCandMsg !== '') {
        primaryErrorMsg = rawCandMsg;
      }

      providerResult = attemptRes;
      const candLower = rawCandMsg.toLowerCase();
      const isCustomerValidationErr =
        candCode === 422 &&
        /(must be|required|invalid format|11-digit|11 digit|valid nigerian)/i.test(candLower) &&
        !attemptRes.upstream_unavailable;
      if (isCustomerValidationErr) {
        break;
      }

      const isFallbackOutageOrFunds =
        Boolean(attemptRes.upstream_unavailable) ||
        candCode >= 500 ||
        candLower.includes('insufficient') ||
        candLower.includes('unavailable') ||
        candLower.includes('connection failed') ||
        candLower.includes('timed out');
      if (
        idx > 0 &&
        primaryErrorMsg &&
        primaryErrorMsg.toLowerCase().includes('no record found') &&
        isFallbackOutageOrFunds
      ) {
        providerResult = { ...attemptRes, message: primaryErrorMsg };
      }
    }

    if (!providerResult.success && !providerResult.pending) {
      const safeError = sanitizeCustomerError(providerResult.message);
      const rfdRef = `REFUND_${txnRef}`;
      const rfd = db.adjustBalance(
        req.user.id,
        customerPrice,
        'service_refund',
        `REFUND: Failed ${service.name}`,
        'internal',
        { serviceKey: service.key, failedRef: txnRef, reference: rfdRef, provider: usedProvId }
      );

      const failedNow = new Date().toISOString();
      const failedRecord: any = {
        id: `vrf_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        user_id: req.user.id,
        type: service.category,
        service_key: service.key,
        service_name: service.name,
        search_value: searchValue,
        provider: usedProvId,
        fulfilment_mode: fulfilmentMode,
        cost: customerPrice,
        provider_cost: 0,
        status: 'failed',
        reference: txnRef,
        provider_reference: providerResult.reference || txnRef,
        provider_transaction_id: providerResult.transaction_id || null,
        refunded: true,
        refund_reference: rfdRef,
        refund_tx_id: rfd.transaction.id,
        refunded_at: failedNow,
        idempotency_key: idempKey || null,
        slip_type: resolvedSlipType,
        slip_name: resolvedSlipName,
        has_slip: false,
        error_message: safeError,
        result: null,
        raw_response: providerResult.raw_response || null,
        created_at: failedNow,
        updated_at: failedNow,
      };
      if (!db.data.verifications) db.data.verifications = [];
      db.data.verifications.unshift(failedRecord);
      db.saveDatabase();

      db.logAudit(
        'IDENTITY_SERVICE_FAILED_REFUNDED',
        {
          serviceKey: service.key,
          reference: txnRef,
          provider: usedProvId,
          providerChain: providerChain.map((c) => c.providerId),
          attemptErrors,
          httpStatus: providerResult.http_status || 502,
          reason: providerResult.message || safeError,
        },
        req.user.id,
        req.user.email
      );

      db.addNotification(
        req.user.id,
        `${service.name} Failed - ₦${customerPrice.toLocaleString()} Refunded`,
        `Your verification request could not be completed (${safeError}). Your wallet has been immediately refunded.`,
        'alert'
      );

      return res.status(providerResult.http_status === 422 ? 422 : 502).json({
        success: false,
        error: safeError,
        refunded: true,
        refundedAmount: customerPrice,
        refund_tx_id: rfd.transaction.id,
        reference: txnRef,
        recordId: failedRecord.id,
        newBalance: rfd.user.wallet_balance,
        balance_after: rfd.user.wallet_balance,
      });
    }

    const now = new Date().toISOString();
    const record: any = {
      id: `vrf_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      user_id: req.user.id,
      type: service.category,
      service_key: service.key,
      service_name: service.name,
      search_value: searchValue,
      provider: usedProvId,
      fulfilment_mode: providerResult.pending ? 'provider_async' : fulfilmentMode,
      cost: customerPrice,
      provider_cost: usedWholesaleCost,
      status: providerResult.pending ? 'pending' : 'completed',
      reference: providerResult.reference || txnRef,
      provider_reference: providerResult.reference || txnRef,
      provider_transaction_id: providerResult.transaction_id || null,
      refunded: false,
      idempotency_key: idempKey || null,
      slip_type: resolvedSlipType,
      slip_name: resolvedSlipName,
      has_slip: Boolean(providerResult.data?.pdf_base64 || providerResult.data?.has_pdf_slip),
      result:
        providerResult.data && typeof providerResult.data === 'object'
          ? providerResult.data
          : { raw: providerResult.data },
      raw_response: providerResult.raw_response || providerResult.data || null,
      created_at: now,
      updated_at: now,
    };

    extractAndPersistProviderArtifacts(record, providerResult.data, providerResult.raw_response, 'verification');

    if (!db.data.verifications) {
      db.data.verifications = [];
    }
    db.data.verifications.unshift(record);
    db.saveDatabase();

    db.logAudit(
      'IDENTITY_SERVICE_EXECUTED',
      {
        serviceKey: service.key,
        serviceName: service.name,
        reference: record.reference,
        providerReference: record.provider_reference,
        providerTransactionId: record.provider_transaction_id,
        cost: customerPrice,
        provider: usedProvId,
        primaryProvider: assignedProvId,
        fallbackUsed: usedProvId !== assignedProvId,
      },
      req.user.id,
      req.user.email
    );

    db.addNotification(
      req.user.id,
      `${service.name} ${providerResult.pending ? 'Submitted' : 'Successful'}`,
      `Verification record for ${searchValue} Reference: ${record.reference}`,
      providerResult.pending ? 'info' : 'success'
    );

    res.json({
      success: true,
      pending: Boolean(providerResult.pending),
      status: record.status,
      fulfilment_mode: record.fulfilment_mode,
      message: providerResult.message || `${service.name} completed successfully`,
      reference: record.reference,
      slip_type: resolvedSlipType,
      slip_name: resolvedSlipName,
      has_original_pdf: Boolean(record.document_id || record.secondary_document_id || record.result?.pdf_base64),
      result_document: record.result_document || null,
      secondary_result_document: record.secondary_result_document || null,
      result_photo_document: record.result_photo_document || null,
      newBalance: debitResult.user.wallet_balance,
      recordId: record.id,
      record: stripCustomerVerificationRecord(record),
      result: record.result,
      service: {
        key: service.key,
        name: service.name,
        category: service.category,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: sanitizeCustomerError(error?.message) });
  }
});

// -------------------------------------------------------------
// 3B. VERIFICATION RECOVERY (?idempotency_key=...&reference=...)
// -------------------------------------------------------------
verificationRouter.get('/recover', requireAuth, (req: any, res) => {
  const isAdmin = isConsoleRole(req.user.role);
  const ikey = String(req.query.idempotency_key || '').trim();
  const ref = String(req.query.reference || '').trim();
  if (!ikey && !ref) {
    return res.status(422).json({ success: false, error: 'Please provide an idempotency_key or reference to check recovery.' });
  }

  let record: any = null;
  if (ikey) {
    record = (db.data.verifications || []).find(
      (v: any) => v.user_id === req.user.id && v.idempotency_key === ikey
    );
  }
  if (!record && ref) {
    record = (db.data.verifications || []).find((v: any) =>
      isAdmin ? (v.reference === ref || v.id === ref) : (v.user_id === req.user.id && (v.reference === ref || v.id === ref))
    );
  }

  const targetUser = record ? db.findUserById(record.user_id) : req.user;
  const bal = Number(targetUser?.wallet_balance ?? req.user.wallet_balance ?? 0);

  if (!record) {
    return res.json({
      success: true,
      found: false,
      status: 'not_found',
      record_status: 'not_found',
      balance_after: bal,
      newBalance: bal,
      record: null,
      result: null,
      message: 'No matching verification transaction was recorded for this attempt.',
    });
  }

  const safeRecord = stripCustomerVerificationRecord(record);
  const templates = db.getSlipTemplates(false);
  const tpl: any = record.slip_type
    ? templates.find((t: any) => t.slip_code === record.slip_type || t.id === record.slip_type)
    : null;
  const ledgerTx = (db.data.transactions || []).filter(
    (t: any) =>
      t.user_id === record.user_id &&
      (t.metadata?.reference === record.reference ||
        t.metadata?.reference === `REFUND_${record.reference}` ||
        t.reference === record.reference)
  );

  res.json({
    success: true,
    found: true,
    status: record.status,
    record_status: record.status,
    fulfilment_mode: record.fulfilment_mode || 'provider_instant',
    sla_due_at: record.sla_due_at || null,
    recordId: record.id,
    reference: record.reference,
    slip_type: record.slip_type,
    slip_name: tpl?.name || record.slip_name || null,
    has_original_pdf: Boolean(record.document_id || record.secondary_document_id || record.result?.pdf_base64 || record.result?.pdf_url || record.has_slip),
    has_result_document: Boolean(record.result_document?.download_url || record.result_document?.file_url),
    result_document: record.result_document || null,
    secondary_result_document: record.secondary_result_document || null,
    result_photo_document: record.result_photo_document || null,
    balance_after: bal,
    newBalance: bal,
    record: safeRecord,
    result: record.result || null,
    ledger_transactions: ledgerTx,
  });
});

// -------------------------------------------------------------
// 4. POLL REFERENCE STATUS (Strictly pinned to submitting provider)
// -------------------------------------------------------------
async function handlePollVerification(req: any, res: any) {
  try {
    const idOrRef = req.params.idOrRef || req.params.reference;
    const record: any = (db.data.verifications || []).find(
      (v: any) => v.reference === idOrRef || v.id === idOrRef || v.provider_reference === idOrRef
    );
    if (record && record.user_id !== req.user.id && !isConsoleRole(req.user.role)) {
      return res.status(403).json({ error: 'Access denied' });
    }
    if (record && (record.provider === 'hambak_manual' || record.fulfilment_mode === 'internal_manual')) {
      return res.json({
        success: true,
        status: record.status,
        pending: record.status === 'pending',
        message: 'Order is handled by the internal fulfilment desk.',
        record_id: record.id,
        reference: record.reference,
        record: stripCustomerVerificationRecord(record),
      });
    }

    const pinnedProviderId = record?.provider;
    if (!pinnedProviderId) {
      return res.status(404).json({ success: false, error: 'Verification record or assigned provider not found.' });
    }

    const adapter = verificationManager.getProvider(pinnedProviderId);
    const result = await adapter.checkStatus(
      record.provider_reference || record.reference || idOrRef,
      record.service_key,
      record.provider_transaction_id || (record as any).transaction_id,
      { search_value: record.search_value, ...((record as any).submitted_fields || {}), ...((record as any).demographic_data || {}) }
    );

    const normalizedSt = String(result.status || '').toLowerCase().trim();
    if (record && result.raw_response) {
      record.raw_response = result.raw_response;
    }

    if (record && result.success && !result.pending) {
      record.status = 'completed';
      if (result.data) {
        record.result = { ...(record.result || {}), ...result.data };
      }
      extractAndPersistProviderArtifacts(record, result.data, result.raw_response, 'verification');
      record.updated_at = new Date().toISOString();
      db.saveDatabase();
    } else if (record && result.pending) {
      record.status = 'pending';
      record.updated_at = new Date().toISOString();
      db.saveDatabase();
    } else if (
      record &&
      !result.upstream_unavailable &&
      !result.lookup_not_found &&
      ['failed', 'rejected', 'refunded', 'cancelled'].includes(normalizedSt)
    ) {
      performSingleAtomicVerificationRefund(
        record,
        result.message || 'Verification rejected by upstream provider',
        normalizedSt === 'refunded' ? 'refunded' : 'failed'
      );
      db.saveDatabase();
    }

    if (!result.success && !result.pending) {
      return res.json({
        success: false,
        pending: false,
        refunded: Boolean(record?.refunded),
        status: record?.status || 'failed',
        record_id: record?.id,
        record: stripCustomerVerificationRecord(record),
        message: sanitizeCustomerError(result.message),
      });
    }

    res.json({
      success: true,
      pending: Boolean(result.pending),
      status: record?.status || (result.pending ? 'pending' : 'completed'),
      record_id: record?.id,
      record: stripCustomerVerificationRecord(record),
      result: record?.result || result.data || null,
      message: result.message || 'Status refreshed.',
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: sanitizeCustomerError(err?.message) });
  }
}

verificationRouter.get('/status/:reference', requireAuth, handlePollVerification);
verificationRouter.post('/:idOrRef/poll', requireAuth, handlePollVerification);

// -------------------------------------------------------------
// 5. PROTECTED DOCUMENT & PROVIDER PDF RETRIEVAL
// -------------------------------------------------------------
verificationRouter.get('/files/:id', requireAuth, (req: any, res) => {
  const doc = (db.data.identity_documents || []).find((d: any) => d.id === req.params.id);
  if (!doc) {
    return res.status(404).json({ success: false, message: 'Document not found' });
  }
  if (!isConsoleRole(req.user.role) && doc.user_id !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Access denied' });
  }
  const resolvedPath = doc.file_path ? path.resolve(doc.file_path) : '';
  if (!resolvedPath || !resolvedPath.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
    return res.status(404).json({ success: false, message: 'Stored document file is unavailable' });
  }
  const safeFileName = String(doc.original_name || doc.stored_name || 'document.pdf')
    .replace(/[\r\n"\\/]+/g, '_')
    .slice(0, 120);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${safeFileName}"`);
  return fs.createReadStream(resolvedPath).pipe(res);
});

verificationRouter.get('/record/:id/pdf', requireAuth, (req: any, res) => {
  const record: any = (db.data.verifications || []).find(
    (v: any) => (v.id === req.params.id || v.reference === req.params.id) &&
      (isConsoleRole(req.user.role) || v.user_id === req.user.id)
  );
  if (!record) {
    return res.status(404).json({ success: false, message: 'Verification record not found' });
  }

  const docId = record.document_id || record.result_document_id || record.secondary_document_id;
  if (docId) {
    const doc = (db.data.identity_documents || []).find((d: any) => d.id === docId);
    const resolvedPath = doc?.file_path ? path.resolve(doc.file_path) : '';
    if (resolvedPath && resolvedPath.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(resolvedPath)) {
      const safeName = String(doc.original_name || `verification_${record.reference}.pdf`).replace(/[\r\n"\\/]+/g, '_');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', doc.mime_type || 'application/pdf');
      res.setHeader('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${safeName}"`);
      return fs.createReadStream(resolvedPath).pipe(res);
    }
  }

  const rawPdfB64 = String(
    record.result?.pdf_base64 || record.result?.report_pdf_base64 || record.raw_response?.data?.pdf_base64 || ''
  ).trim();
  if (rawPdfB64) {
    const clean = rawPdfB64.replace(/^data:application\/pdf;base64,/i, '').replace(/\s+/g, '');
    const buf = Buffer.from(clean, 'base64');
    if (buf.subarray(0, 5).toString('ascii') === '%PDF-') {
      const safeName = `verification_${String(record.reference || record.id).replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${safeName}"`);
      return res.send(buf);
    }
  }

  return res.status(404).json({
    success: false,
    message: 'No official provider PDF document was returned for this verification record.',
  });
});

// -------------------------------------------------------------
// 6. USER'S VERIFICATION HISTORY & RECORDS
// -------------------------------------------------------------
verificationRouter.get('/history', (req: any, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.json({
      success: true,
      count: 0,
      verifications: [],
    });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.json({
      success: true,
      count: 0,
      verifications: [],
    });
  }

  const { category, search } = req.query;
  let list = (db.data.verifications || []).filter(v => v.user_id === user.id);

  if (category && category !== 'all') {
    list = list.filter(v => v.type === category || v.service_key === category);
  }

  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter(v =>
      v.search_value.toLowerCase().includes(q) ||
      (v.reference && v.reference.toLowerCase().includes(q))
    );
  }

  const safeList = list.map((v) => stripCustomerVerificationRecord(v));

  res.json({
    success: true,
    count: safeList.length,
    verifications: safeList,
  });
});

verificationRouter.get('/record/:id', requireAuth, (req: any, res) => {
  const record = (db.data.verifications || []).find(
    v => (v.id === req.params.id || v.reference === req.params.id) && (isConsoleRole(req.user.role) || v.user_id === req.user.id)
  );
  if (!record) {
    return res.status(404).json({ error: 'Record not found' });
  }

  res.json({
    success: true,
    record: stripCustomerVerificationRecord(record),
  });
});

