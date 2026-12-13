/**
 * @file verification.ts
 * Phase 5 Complete Identity Verification, Modification & Enrolment Router.
 * Implements 2SureVerify as primary provider with Veripine failover,
 * wallet balance safety, automatic refunds, customer consent, and complete service coverage.
 */

import { Router } from 'express';
import { db, VerificationRecord, IdentityServiceConfig } from '../db/database.js';
import { CREDENTIALS } from '../config/credentials.js';
import { parseToken, requireVerifiedEmail } from './auth.js';
import { verificationManager } from '../adapters/verification/VerificationAdapter.js';
import { sanitizeCustomerError } from '../services/errorSanitizer.js';

export const verificationRouter = Router();

function requireAuth(req: any, res: any, next: any) {
  const session = parseToken(req.headers.authorization);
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
  const services: IdentityServiceConfig[] = (db.data.identity_services || []).filter((s: IdentityServiceConfig) => s.enabled);

  // Safe client list without wholesale_cost or provider endpoint internals
  const safeServices = services.map((s: IdentityServiceConfig) => ({
    key: s.key,
    name: s.name,
    category: s.category,
    price: s.selling_price,
    selling_price: s.selling_price,
    required_fields: s.required_fields,
    description: s.description,
    slip_type_supported: s.slip_type_supported,
  }));

  // Group by category for customer navigation
  const categories = {
    nin_verification: safeServices.filter(s => s.category === 'NIN Verification'),
    bvn_verification: safeServices.filter(s => s.category === 'BVN Verification'),
    nin_modification: safeServices.filter(s => s.category === 'NIN Modification'),
    personalisation: safeServices.filter(s => s.category === 'Personalisation'),
    enrolment: safeServices.filter(s => s.category === 'Enrolment'),
    additional_services: safeServices.filter(s => s.category === 'Additional Services'),
  };

  res.json({
    success: true,
    services: safeServices,
    categories,
    slipTypes: [
      { id: 'ninStandard', name: 'NIMC Standard Slip (Recommended)', description: 'Full colored official NIMC verifiable slip with QR code' },
      { id: 'ninPremium', name: 'NIMC Premium Digital ID Slip', description: 'Plastic-style card layout with security seal and watermark' },
      { id: 'ninBasic', name: 'NIMC Basic Slip', description: 'Lightweight summary verification slip' },
      { id: 'ninVnin', name: 'NIMC Virtual NIN Slip', description: 'Enterprise masked identity certificate' },
      { id: 'bvnStandard', name: 'CBN BVN Official Certificate', description: 'Central Bank of Nigeria biometric validation certificate' },
      { id: 'plasticBvn', name: 'Plastic BVN Digital Card Layout', description: 'Wallet-sized photo card design' },
    ],
    slipTemplates: db.getSlipTemplates(true).map(t => ({
      ...t,
      is_demo_preview: true,
      watermark_notice: 'SAMPLE PREVIEW ONLY - Not actual identity record',
    })),
  });
});

verificationRouter.get('/slip-templates', (req, res) => {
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
    const provider = verificationManager.getProvider('2sureverify');
    const response = await fetch(`${provider.getBaseUrl()}/api/v1/bvn_modification_banks.php`, {
      headers: {
        'X-Api-Key': CREDENTIALS.verification.sureverify.apiKey || '',
        'Accept': 'application/json',
      },
    });
    const json = await response.json();
    if (json.success && Array.isArray(json.data)) {
      // Return bank options with customer markup (wholesale + ₦4,000 margin)
      const clientBanks = json.data.map((b: any) => ({
        bank_name: b.bank_name,
        price: b.price + 4000,
      }));
      return res.json({ success: true, data: clientBanks });
    }
    // Fallback if upstream unreachable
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
  } catch (err: any) {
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
    const response = await fetch(`${provider.getBaseUrl()}/api/v1/bvn_enrollment_banks.php`, {
      headers: {
        'X-Api-Key': CREDENTIALS.verification.sureverify.apiKey || '',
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

// -------------------------------------------------------------
// 3. MAIN VERIFICATION & DISPATCH ENGINE
// -------------------------------------------------------------
verificationRouter.post('/verify', requireAuth, async (req: any, res) => {
  if (!requireVerifiedEmail(req, res)) return;
  try {
    const serviceKey = req.body.serviceKey || req.body.service_key;
    const consent = Boolean(req.body.consent || req.body.ndpr_consent);
    const payload = req.body.payload || { ...req.body };
    delete payload.serviceKey;
    delete payload.service_key;
    delete payload.consent;
    delete payload.ndpr_consent;
    delete payload.testSandbox;

    if (!serviceKey) {
      return res.status(400).json({ error: 'Service key is required' });
    }

    // Enforce consent per regulatory compliance
    if (!consent) {
      return res.status(400).json({
        error: 'Customer consent is required. You must certify that the individual has authorized this verification in accordance with NDPR regulations.',
      });
    }

    // Lookup service configuration
    const service = (db.data.identity_services || []).find(s => s.key === serviceKey);
    if (!service) {
      return res.status(404).json({ error: `Service "${serviceKey}" is not recognized` });
    }

    if (!service.enabled) {
      return res.status(400).json({ error: `Service "${service.name}" is currently disabled by administrator` });
    }

    // Validate required fields
    for (const field of service.required_fields) {
      if (payload[field] === undefined || String(payload[field]).trim() === '') {
        return res.status(400).json({ error: `Missing required field: ${field}` });
      }
    }

    // Customer selling price & active route
    const customerPrice = Number(service.selling_price || 0);
    const searchValue = String(
      payload.nin || payload.bvn || payload.phone || payload.firstname || payload.identifier || 'Request'
    ).trim();

    if (customerPrice <= 0) {
      return res.status(422).json({ error: 'Service selling price is not configured.' });
    }

    // Check user wallet balance
    if (req.user.wallet_balance < customerPrice) {
      return res.status(400).json({
        error: `Insufficient wallet balance. This service costs ₦${customerPrice.toLocaleString()}. Your current balance is ₦${req.user.wallet_balance.toLocaleString()}. Please fund your wallet.`,
      });
    }

    const txnRef = `VRF_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    // Debit customer wallet with transaction reference
    let debitResult;
    try {
      debitResult = db.adjustBalance(
        req.user.id,
        -customerPrice,
        String(service.category || '').includes('BVN') ? 'bvn_verification' : 'nin_verification',
        `${service.name}: ${searchValue}`,
        'internal',
        { serviceKey, payload, reference: txnRef }
      );
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }

    const fulfilmentMode = (service as any).fulfilment_mode || (service.provider === 'hambak_manual' ? 'internal_manual' : 'provider_instant');
    const isManualRoute = fulfilmentMode === 'internal_manual' || service.provider === 'hambak_manual';

    // Handle Internal HAMBAK MANUAL Desk routing cleanly without external API call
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
        slip_type: payload.slip_type || 'ninStandard',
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
        newBalance: debitResult.user.wallet_balance,
        recordId: record.id,
        record,
        service: { key: service.key, name: service.name, category: service.category },
      });
    }

    // Build provider failover chain (primary first, then active mapped providers)
    const primaryProvId = String(service.provider || '2sureverify').toLowerCase();
    const mappedProviders = (db.data.provider_service_mappings || [])
      .filter((m: any) => m.service_key === service.key && m.is_active && m.provider_id !== 'hambak_manual')
      .map((m: any) => String(m.provider_id).toLowerCase());
    const chain = Array.from(new Set([primaryProvId, ...mappedProviders, '2sureverify', 'veripine']));

    let usedProviderId = primaryProvId;
    let providerResult: any = { success: false, message: 'No active identity provider available' };
    const failoverTrace: any[] = [];

    for (const pid of chain) {
      if (!['2sureverify', 'veripine', 'thegreendome'].includes(pid)) continue;
      const cfg = (db.data.provider_configs || []).find((p: any) => p.id === pid);
      if (cfg && cfg.is_active === false && pid !== primaryProvId) continue;

      const adapter = verificationManager.getProvider(pid);
      const mapRow = (db.data.provider_service_mappings || []).find(
        (m: any) => m.service_key === service.key && String(m.provider_id).toLowerCase() === pid && m.is_active
      );
      const targetEndpoint = mapRow?.provider_endpoint || service.endpoint;
      const attempt = await adapter.executeService(service.key, targetEndpoint, payload, false);

      if (attempt.success || attempt.pending) {
        usedProviderId = pid;
        providerResult = attempt;
        break;
      }

      failoverTrace.push({
        from_provider: pid,
        reason: attempt.message || 'Pre-acceptance upstream failure',
        upstream_unavailable: Boolean(attempt.upstream_unavailable),
      });
      providerResult = attempt;
    }

    // If all compatible providers rejected / failed pre-acceptance -> single atomic refund
    if (!providerResult.success && !providerResult.pending) {
      const safeError = sanitizeCustomerError(providerResult.message);
      db.adjustBalance(
        req.user.id,
        customerPrice,
        'manual_adjustment',
        `REFUND: Failed ${service.name}`,
        'internal',
        { serviceKey, failedRef: txnRef, providerMessage: providerResult.message, failoverTrace }
      );

      db.addNotification(
        req.user.id,
        `${service.name} Failed - ₦${customerPrice.toLocaleString()} Refunded`,
        `Your verification request could not be completed (${safeError}). Your wallet has been immediately refunded.`,
        'alert'
      );

      return res.status(502).json({
        success: false,
        error: safeError,
        refunded: true,
        refundedAmount: customerPrice,
        newBalance: req.user.wallet_balance,
      });
    }

    const usedMap = (db.data.provider_service_mappings || []).find(
      (m: any) => m.service_key === service.key && String(m.provider_id).toLowerCase() === usedProviderId
    );
    const record: VerificationRecord = {
      id: `vrf_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      user_id: req.user.id,
      type: service.category,
      service_key: service.key,
      search_value: searchValue,
      provider: usedProviderId,
      fulfilment_mode: fulfilmentMode,
      cost: customerPrice,
      provider_cost: Number(usedMap?.wholesale_cost ?? service.wholesale_cost ?? 0),
      status: providerResult.pending ? 'pending' : 'completed',
      reference: providerResult.reference || txnRef,
      slip_type: payload.slip_type || 'ninStandard',
      has_slip: Boolean(providerResult.data?.pdf_base64 || providerResult.data?.has_pdf_slip),
      result: {
        ...(providerResult.data && typeof providerResult.data === 'object' ? providerResult.data : { raw: providerResult.data }),
        ...(failoverTrace.length > 0 ? { _failover_trace: failoverTrace } : {}),
      },
      created_at: new Date().toISOString(),
    };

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
        cost: customerPrice,
        provider: usedProviderId,
        failover_used: failoverTrace.length > 0,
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
      message: providerResult.message || `${service.name} completed successfully`,
      reference: record.reference,
      newBalance: debitResult.user.wallet_balance,
      recordId: record.id,
      result: providerResult.data,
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
// 4. POLL REFERENCE STATUS (GET /status/:reference & POST /:idOrRef/poll)
// -------------------------------------------------------------
async function handlePollVerification(req: any, res: any) {
  try {
    const idOrRef = req.params.idOrRef || req.params.reference;
    const record = (db.data.verifications || []).find(
      (v: any) => v.reference === idOrRef || v.id === idOrRef
    );
    if (record && record.user_id !== req.user.id && req.user.role === 'customer') {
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
        record,
      });
    }
    const provider = verificationManager.getProvider(record?.provider || '2sureverify');
    const result = await (provider as any).checkStatus(record?.reference || idOrRef, record?.service_key);

    if (record && result.success) {
      record.status = result.pending ? 'pending' : 'completed';
      if (result.data) {
        record.result = { ...(record.result || {}), ...result.data };
      }
      db.saveDatabase();
    }

    if (!result.success && !result.pending) {
      return res.json({
        ...result,
        status: record?.status || 'pending',
        record_id: record?.id,
        message: sanitizeCustomerError(result.message),
      });
    }

    res.json({
      ...result,
      status: result.pending ? 'pending' : 'completed',
      record_id: record?.id,
      record,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: sanitizeCustomerError(err?.message) });
  }
}

verificationRouter.get('/status/:reference', requireAuth, handlePollVerification);
verificationRouter.post('/:idOrRef/poll', requireAuth, handlePollVerification);

// -------------------------------------------------------------
// 5. USER'S VERIFICATION HISTORY & RECORDS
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

  const safeList = list.map(v => {
    const { provider_cost, provider, ...safe } = v;
    return {
      ...safe,
      gateway: 'Sovereign NIMC Identity Gateway',
    };
  });

  res.json({
    success: true,
    count: safeList.length,
    verifications: safeList,
  });
});

verificationRouter.get('/record/:id', requireAuth, (req: any, res) => {
  const record = (db.data.verifications || []).find(v => v.id === req.params.id && v.user_id === req.user.id);
  if (!record) {
    return res.status(404).json({ error: 'Record not found' });
  }

  const { provider_cost, provider, ...safeRecord } = record;

  res.json({
    success: true,
    record: {
      ...safeRecord,
      gateway: 'Sovereign NIMC Identity Gateway',
    },
  });
});
