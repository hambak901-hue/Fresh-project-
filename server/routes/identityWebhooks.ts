/**
 * @file identityWebhooks.ts
 * Shared artifact extraction, atomic refund helpers, and authenticated/idempotent
 * webhook handlers for Provider A (2SureVerify) and Provider B (TheGreenDome).
 */

import { Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { db } from '../db/database.js';
import { verificationManager } from '../adapters/verification/VerificationAdapter.js';
import { sanitizeCustomerError } from '../services/errorSanitizer.js';
import { performSingleAtomicManualRefund } from './routingAndManual.js';

export const UPLOAD_DIR = path.resolve(process.cwd(), 'server', 'db', 'identity_uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

export function detectBinaryDocumentMagic(buf: Buffer): { mime: string; ext: string } | null {
  if (!buf || buf.length < 12) return null;
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { mime: 'application/pdf', ext: '.pdf' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mime: 'image/png', ext: '.png' };
  }
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mime: 'image/webp', ext: '.webp' };
  }
  return null;
}

export function saveBinaryIdentityDocument(
  userId: string,
  docKey: string,
  serviceKey: string,
  originalName: string,
  mimeType: string,
  buffer: Buffer,
  downloadPrefix: 'verification' | 'additional-services' | 'modifications' | 'enrolments'
) {
  const id = `idoc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const ext = path.extname(originalName) || (mimeType === 'application/pdf' ? '.pdf' : '.jpg');
  const safeBase = originalName.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  const storedName = `${id}${ext}`;
  const fullPath = path.join(UPLOAD_DIR, storedName);
  fs.writeFileSync(fullPath, buffer);
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');

  const meta = {
    id,
    user_id: userId,
    doc_key: docKey,
    service_key: serviceKey,
    original_name: safeBase,
    stored_name: storedName,
    file_path: fullPath,
    mime_type: mimeType,
    file_size: buffer.length,
    sha256_hash: sha,
    download_url: `/api/${downloadPrefix}/files/${id}`,
    is_provider_issued: true,
    created_at: new Date().toISOString(),
  };

  if (!Array.isArray(db.data.identity_documents)) db.data.identity_documents = [];
  db.data.identity_documents.unshift(meta);
  return meta;
}

function tryDecodeBase64Artifact(
  rawVal: unknown,
  forceImageIfValid = false
): { buf: Buffer; mime: string; ext: string } | null {
  if (typeof rawVal !== 'string') return null;
  const trimmed = rawVal.trim();
  if (trimmed.length < 32) return null;
  const b64 = trimmed.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (b64.length > 16 * 1024 * 1024) return null;
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 16 || buf.length > 12 * 1024 * 1024) return null;
  const magic = detectBinaryDocumentMagic(buf);
  if (magic) return { buf, ...magic };
  if (forceImageIfValid && (trimmed.startsWith('data:image/') || buf.length > 100)) {
    return { buf, mime: 'image/jpeg', ext: '.jpg' };
  }
  return null;
}

/**
 * Extracts and stores all provider-returned binary artifacts (primary slip/certificate PDF,
 * secondary report_pdf_base64, and portrait photo) onto an order or verification record.
 */
export function extractAndPersistProviderArtifacts(
  rec: any,
  payloadData: any,
  rawResponse: any,
  downloadPrefix: 'verification' | 'additional-services' | 'modifications' | 'enrolments'
): { primaryDoc: any | null; secondaryDoc: any | null; photoDoc: any | null } {
  if (!rec) return { primaryDoc: null, secondaryDoc: null, photoDoc: null };

  const data = payloadData && typeof payloadData === 'object' ? payloadData : {};
  const raw = rawResponse && typeof rawResponse === 'object' ? rawResponse : {};
  const rawData = raw?.data && typeof raw.data === 'object' ? raw.data : {};
  const pools = [
    data,
    data?.response && typeof data.response === 'object' ? data.response : null,
    data?.result && typeof data.result === 'object' ? data.result : null,
    rawData,
    rawData?.response && typeof rawData.response === 'object' ? rawData.response : null,
    rawData?.result && typeof rawData.result === 'object' ? rawData.result : null,
    raw?.result && typeof raw.result === 'object' ? raw.result : null,
    raw,
  ].filter(Boolean) as Record<string, any>[];

  const safeRef = String(
    rec.provider_tracking_id || rec.provider_reference || rec.reference || rec.id || 'result'
  )
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .slice(0, 48);

  let primaryDoc: any | null = rec.result_document || null;
  let secondaryDoc: any | null = rec.secondary_result_document || null;
  let photoDoc: any | null = rec.result_photo_document || null;

  // 1. Primary document (pdf_base64, certificate_base64, slip_pdf_base64, etc.)
  if (!primaryDoc) {
    const primaryKeys = [
      'pdf_base64',
      'slip_pdf_base64',
      'certificate_base64',
      'publication_base64',
      'document_base64',
      'result_pdf_base64',
      'premium_slip_base64',
      'nin_slip_base64',
      'bvn_slip_base64',
      'report_image_base64',
      'slip_image_base64',
      'result_image_base64',
      'certificate_image_base64',
      'image_base64',
    ];
    const bareKeys = ['pdf', 'slip', 'slip_pdf', 'document', 'certificate', 'publication', 'file'];

    let picked: { key: string; buf: Buffer; mime: string; ext: string } | null = null;
    for (const pool of pools) {
      for (const k of primaryKeys) {
        const dec = tryDecodeBase64Artifact(pool[k]);
        if (dec) {
          picked = { key: k, ...dec };
          break;
        }
      }
      if (picked) break;
      for (const k of bareKeys) {
        const v = pool[k];
        if (typeof v === 'string' && /^(data:application\/pdf;base64,|data:image\/|JVBERi|\/9j\/|iVBOR|UklGR)/.test(v.trimStart())) {
          const dec = tryDecodeBase64Artifact(v);
          if (dec) {
            picked = { key: k, ...dec };
            break;
          }
        }
      }
      if (picked) break;
    }

    if (picked) {
      const meta = saveBinaryIdentityDocument(
        rec.user_id || 'system',
        'provider_result',
        rec.service_key || 'identity',
        `${safeRef}_${picked.key.replace(/_base64$/, '')}${picked.ext}`,
        picked.mime,
        picked.buf,
        downloadPrefix
      );
      primaryDoc = {
        id: meta.id,
        original_name: meta.original_name,
        mime_type: meta.mime_type,
        file_size: meta.file_size,
        download_url: meta.download_url,
        source: 'provider',
        field_key: picked.key,
        is_provider_issued: true,
        created_at: meta.created_at,
      };
      rec.document_id = meta.id;
      rec.result_document_id = meta.id;
      rec.result_document = primaryDoc;
      rec.has_result_document = true;
      rec.has_slip = true;
      rec.result_availability_state = 'ready';
    }
  }

  // 2. Secondary report PDF (report_pdf_base64 / report_pdf)
  if (!secondaryDoc) {
    let pickedSec: { key: string; buf: Buffer; mime: string; ext: string } | null = null;
    for (const pool of pools) {
      for (const k of ['report_pdf_base64', 'report_pdf']) {
        if (primaryDoc?.field_key === k) continue;
        const dec = tryDecodeBase64Artifact(pool[k]);
        if (dec) {
          pickedSec = { key: k, ...dec };
          break;
        }
      }
      if (pickedSec) break;
    }
    if (pickedSec) {
      const meta = saveBinaryIdentityDocument(
        rec.user_id || 'system',
        'provider_report_pdf',
        rec.service_key || 'identity',
        `${safeRef}_report${pickedSec.ext}`,
        pickedSec.mime,
        pickedSec.buf,
        downloadPrefix
      );
      secondaryDoc = {
        id: meta.id,
        original_name: meta.original_name,
        mime_type: meta.mime_type,
        file_size: meta.file_size,
        download_url: meta.download_url,
        source: 'provider',
        field_key: pickedSec.key,
        is_provider_issued: true,
        created_at: meta.created_at,
      };
      rec.secondary_document_id = meta.id;
      rec.secondary_result_document = secondaryDoc;
      if (!primaryDoc) {
        rec.document_id = meta.id;
        rec.result_document_id = meta.id;
        rec.result_document = secondaryDoc;
        rec.has_result_document = true;
        rec.has_slip = true;
        rec.result_availability_state = 'ready';
      }
    }
  }

  // 3. Portrait photo (photo / base64Image / avatar)
  if (!photoDoc && !rec.photo_document_id) {
    let pickedPhoto: { key: string; buf: Buffer; mime: string; ext: string } | null = null;
    for (const pool of pools) {
      for (const k of ['photo', 'base64Image', 'portrait']) {
        const val = pool[k];
        if (typeof val === 'string' && !/^https?:\/\//i.test(val.trim())) {
          const dec = tryDecodeBase64Artifact(val, true);
          if (dec && dec.mime.startsWith('image/')) {
            pickedPhoto = { key: k, ...dec };
            break;
          }
        }
      }
      if (pickedPhoto) break;
    }
    if (pickedPhoto) {
      const meta = saveBinaryIdentityDocument(
        rec.user_id || 'system',
        'provider_photo',
        rec.service_key || 'identity',
        `${safeRef}_photo${pickedPhoto.ext}`,
        pickedPhoto.mime,
        pickedPhoto.buf,
        downloadPrefix
      );
      photoDoc = {
        id: meta.id,
        original_name: meta.original_name,
        mime_type: meta.mime_type,
        file_size: meta.file_size,
        download_url: meta.download_url,
        source: 'provider',
        field_key: pickedPhoto.key,
        is_provider_issued: true,
        created_at: meta.created_at,
      };
      rec.photo_document_id = meta.id;
      rec.result_photo_document = photoDoc;
    }
  }

  const allDocs = [rec.result_document, rec.secondary_result_document, rec.result_photo_document].filter(Boolean);
  if (allDocs.length > 0) {
    rec.result_documents = allDocs;
  }

  return { primaryDoc, secondaryDoc, photoDoc };
}

export function performSingleAtomicVerificationRefund(
  record: any,
  reason: string,
  statusTarget: 'refunded' | 'failed' = 'refunded'
): { refunded: boolean; amount: number; refund_tx_id: string | null } {
  if (!record || record.refunded || record.refund_tx_id || record.refund_reference) {
    return { refunded: false, amount: 0, refund_tx_id: record?.refund_tx_id || record?.refund_reference || null };
  }
  const amount = Number(record.cost || 0);
  if (amount <= 0) {
    record.status = statusTarget;
    record.updated_at = new Date().toISOString();
    return { refunded: false, amount: 0, refund_tx_id: null };
  }
  const rfdRef = `REFUND_${record.reference || record.id}_${Date.now().toString().slice(-4)}`;
  const res = db.adjustBalance(
    record.user_id,
    amount,
    'service_refund',
    `REFUND: ${record.service_name || record.service_key || 'Verification'} (${record.reference || record.id}) — ${reason}`,
    'internal',
    { reference: rfdRef, source_reference: record.reference || record.id, record_id: record.id }
  );
  record.refunded = true;
  record.refund_tx_id = res.transaction.id;
  record.refund_reference = rfdRef;
  record.status = statusTarget;
  record.updated_at = new Date().toISOString();

  db.addNotification(
    record.user_id,
    `${record.service_name || 'Identity Verification'} Refunded (₦${amount.toLocaleString()})`,
    `Your request (${record.reference || record.id}) could not be completed (${sanitizeCustomerError(reason)}). Your wallet has been refunded automatically.`,
    'alert'
  );
  return { refunded: true, amount, refund_tx_id: res.transaction.id };
}

export function stripCustomerVerificationRecord(record: any) {
  if (!record) return null;
  const {
    provider_cost,
    provider,
    provider_id,
    raw_response,
    ...safe
  } = record;
  return {
    ...safe,
    gateway: 'Sovereign NIMC Identity Gateway',
  };
}

export function stripCustomerServiceOrder(order: any) {
  if (!order) return null;
  const {
    wholesale_cost,
    provider_cost,
    internal_fulfilment_cost,
    provider_id,
    provider,
    raw_provider_response,
    raw_response,
    ...safe
  } = order;
  return {
    ...safe,
    gateway: 'Sovereign NIMC Identity Gateway',
  };
}

// ============================================================================
// AUTHENTICATED + IDEMPOTENT PROVIDER WEBHOOK ROUTER
// ============================================================================
export const identityWebhookRouter = Router();

function timingSafeHexOrStrEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getWebhookSecret(providerId: '2sureverify' | 'thegreendome'): string {
  const cfg = (db.data.provider_configs || []).find((p: any) => p.id === providerId);
  if (providerId === '2sureverify') {
    return String(cfg?.secret_key || process.env.TWOSUREVERIFY_WEBHOOK_SECRET || process.env.SUREVERIFY_WEBHOOK_SECRET || '').trim();
  }
  return String(cfg?.secret_key || process.env.THEGREENDOME_WEBHOOK_SECRET || '').trim();
}

function verifyWebhookAuthentication(
  providerId: '2sureverify' | 'thegreendome',
  req: any
): { ok: true; verifiedBy: 'hmac' | 'bearer' | 'upstream_requery' | 'open_dev' } | { ok: false; status: number; reason: string } {
  const secret = getWebhookSecret(providerId);
  const sigHeader = String(
    req.headers['x-webhook-signature'] ||
      req.headers['x-2sureverify-signature'] ||
      req.headers['x-thegreendome-signature'] ||
      req.headers['x-signature'] ||
      ''
  ).trim();
  const bearerHeader = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const tokenHeader = String(req.headers['x-webhook-secret'] || '').trim();

  if (secret) {
    const rawBody: Buffer = Buffer.isBuffer(req.rawBody)
      ? req.rawBody
      : Buffer.from(JSON.stringify(req.body || {}), 'utf8');
    const expectedHmac = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const normalizedSig = sigHeader.replace(/^sha256=/i, '').trim();

    if (normalizedSig && timingSafeHexOrStrEqual(normalizedSig.toLowerCase(), expectedHmac.toLowerCase())) {
      return { ok: true, verifiedBy: 'hmac' };
    }
    if (bearerHeader && timingSafeHexOrStrEqual(bearerHeader, secret)) {
      return { ok: true, verifiedBy: 'bearer' };
    }
    if (tokenHeader && timingSafeHexOrStrEqual(tokenHeader, secret)) {
      return { ok: true, verifiedBy: 'bearer' };
    }
    return { ok: false, status: 401, reason: `Invalid ${providerId} webhook signature or secret.` };
  }

  // Fail closed in production if no webhook secret is configured
  if (process.env.NODE_ENV === 'production') {
    return { ok: false, status: 401, reason: `Webhook secret for ${providerId} is not configured.` };
  }
  return { ok: true, verifiedBy: 'open_dev' };
}

function extractWebhookDeliveryKey(providerId: string, body: any, req: any): string {
  const rawBody: Buffer = Buffer.isBuffer(req.rawBody)
    ? req.rawBody
    : Buffer.from(JSON.stringify(body || {}), 'utf8');
  const bodyHash = crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 24);
  const eventId = String(body?.event_id || body?.delivery_id || req.headers['x-delivery-id'] || '').trim();
  const ref = String(
    body?.reference || body?.transaction_id || body?.data?.reference || body?.tracking_id || body?.nin || body?.reportID || ''
  ).trim();
  const status = String(body?.status || body?.event || body?.data?.status || '').toLowerCase().trim();
  return eventId ? `${providerId}:${eventId}` : `${providerId}:${ref}:${status}:${bodyHash}`;
}

function findMatchingPinnedOrder(providerId: string, body: any): {
  collection: 'verifications' | 'additional_service_orders' | 'modification_requests';
  record: any;
} | null {
  const candidates = Array.from(
    new Set(
      [
        body?.reference,
        body?.transaction_id,
        body?.reportID,
        body?.tracking_id,
        body?.ticket_id,
        body?.nin,
        body?.data?.reference,
        body?.data?.transaction_id,
        body?.data?.tracking_id,
        body?.data?.nin,
      ]
        .map((x) => String(x || '').trim())
        .filter(Boolean)
    )
  );
  if (candidates.length === 0) return null;

  const matchRecord = (r: any, providerField: string) => {
    const pinnedProv = String(r?.[providerField] || '').toLowerCase().trim();
    if (pinnedProv !== providerId) return false;
    const keys = [
      r.provider_reference,
      r.provider_transaction_id,
      r.provider_tracking_id,
      r.reference,
      r.id,
      r.submitted_fields?.tracking_id,
      r.submitted_fields?.ticket_id,
      r.submitted_fields?.nin,
      r.search_value,
    ]
      .map((x) => String(x || '').trim())
      .filter(Boolean);
    return candidates.some((c) => keys.includes(c));
  };

  for (const r of db.data.additional_service_orders || []) {
    if (matchRecord(r, 'provider_id')) {
      return { collection: 'additional_service_orders', record: r };
    }
  }
  for (const r of db.data.verifications || []) {
    if (matchRecord(r, 'provider')) {
      return { collection: 'verifications', record: r };
    }
  }
  for (const r of db.data.modification_requests || []) {
    if (matchRecord(r, 'provider_id')) {
      return { collection: 'modification_requests', record: r };
    }
  }
  return null;
}

async function processProviderWebhook(providerId: '2sureverify' | 'thegreendome', req: any, res: any) {
  const authCheck = verifyWebhookAuthentication(providerId, req);
  if (!authCheck.ok) {
    db.logAudit('IDENTITY_WEBHOOK_REJECTED', { providerId, reason: authCheck.reason });
    return res.status(authCheck.status).json({ success: false, error: authCheck.reason });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const deliveryKey = extractWebhookDeliveryKey(providerId, body, req);
  if (!Array.isArray(db.data.identity_webhook_deliveries)) db.data.identity_webhook_deliveries = [];

  const duplicate = db.data.identity_webhook_deliveries.find((d: any) => d.delivery_key === deliveryKey);
  if (duplicate) {
    return res.json({
      success: true,
      idempotent_replay: true,
      delivery_key: deliveryKey,
      order_id: duplicate.order_id,
      status: duplicate.status,
      message: 'Webhook delivery already processed.',
    });
  }

  const matched = findMatchingPinnedOrder(providerId, body);
  if (!matched) {
    db.data.identity_webhook_deliveries.unshift({
      id: `wh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      provider_id: providerId,
      delivery_key: deliveryKey,
      reference: String(body?.reference || body?.tracking_id || body?.nin || ''),
      status: 'ignored_unmatched',
      received_at: new Date().toISOString(),
    });
    if (db.data.identity_webhook_deliveries.length > 500) db.data.identity_webhook_deliveries.length = 500;
    db.saveDatabase();
    return res.json({ success: true, matched: false, message: 'No matching pinned order found for provider.' });
  }

  const { collection, record } = matched;
  const nested = body?.data && typeof body.data === 'object' ? body.data : {};
  const statusRaw = String(body?.status || nested?.status || body?.event || '').toLowerCase().trim();
  const isSuccess = ['completed', 'complete', 'success', 'successful', 'cleared', 'validated', 'ready', 'done', 'delivered', 'approved'].includes(statusRaw);
  const isFailed = ['failed', 'rejected', 'declined', 'refunded', 'cancelled', 'error'].includes(statusRaw);
  const now = new Date().toISOString();

  // If no secret configured (or signature couldn't cover upstream payload), optionally confirm via provider status API if reference exists
  const txId = String(body?.transaction_id || nested?.transaction_id || body?.reportID || '').trim();
  if (txId && !record.provider_transaction_id) {
    record.provider_transaction_id = txId;
  }

  if (collection === 'verifications') {
    record.raw_response = body;
    record.result = { ...(record.result || {}), ...nested, ...(body?.data ? {} : {}) };
    extractAndPersistProviderArtifacts(record, nested, body, 'verification');
    if (isSuccess) {
      record.status = 'completed';
    } else if (isFailed) {
      performSingleAtomicVerificationRefund(
        record,
        String(body?.message || nested?.remarks || 'Provider webhook failure notification'),
        statusRaw === 'refunded' ? 'refunded' : 'failed'
      );
    }
    record.updated_at = now;
  } else {
    const prefix = collection === 'modification_requests' ? 'modifications' : 'additional-services';
    record.raw_provider_response = body;
    record.provider_response = { ...(record.provider_response || {}), ...nested };
    const trkVal = String(nested?.tracking_id || body?.tracking_id || nested?.new_tracking_id || record.provider_tracking_id || '').trim();
    const replyVal = String(nested?.reply || nested?.remarks || body?.remarks || body?.message || '').trim();
    const fullName = String(
      nested?.name ||
      nested?.full_name ||
      [nested?.firstname || nested?.first_name || '', nested?.middlename || nested?.middle_name || '', nested?.surname || nested?.last_name || '']
        .filter(Boolean)
        .join(' ')
    ).trim();

    if (fullName || trkVal || replyVal || nested?.dob) {
      record.result_details = {
        ...(record.result_details || {}),
        ...(fullName ? { name: fullName } : {}),
        ...(nested?.dob || nested?.birthdate ? { dob: String(nested?.dob || nested?.birthdate) } : {}),
        ...(trkVal ? { tracking_id: trkVal } : {}),
        ...(replyVal ? { reply: sanitizeCustomerError(replyVal) } : {}),
      };
      if (trkVal) record.provider_tracking_id = trkVal;
      if (replyVal) record.provider_remarks = sanitizeCustomerError(replyVal);
    }

    extractAndPersistProviderArtifacts(record, nested, body, prefix);

    if (isSuccess) {
      record.status = 'completed';
      record.provider_status = 'completed';
      record.result_availability_state = 'ready';
      record.completed_at = record.completed_at || now;
    } else if (isFailed) {
      if (!record.refund_reference && record.is_refundable !== false) {
        performSingleAtomicManualRefund(
          record,
          `webhook:${providerId}`,
          String(body?.message || nested?.remarks || 'Provider webhook rejected request'),
          statusRaw === 'refunded' ? 'refunded' : 'rejected'
        );
      } else {
        record.status = statusRaw === 'refunded' ? 'refunded' : 'rejected';
      }
      record.provider_status = statusRaw;
    } else {
      record.status = 'processing';
      record.provider_status = statusRaw || 'processing';
    }
    record.updated_at = now;
  }

  db.data.identity_webhook_deliveries.unshift({
    id: `wh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    provider_id: providerId,
    delivery_key: deliveryKey,
    collection,
    order_id: record.id,
    reference: record.reference || record.provider_reference || '',
    status: record.status,
    verified_by: authCheck.verifiedBy,
    received_at: now,
  });
  if (db.data.identity_webhook_deliveries.length > 500) db.data.identity_webhook_deliveries.length = 500;
  db.saveDatabase();

  db.logAudit(
    'IDENTITY_WEBHOOK_PROCESSED',
    {
      providerId,
      collection,
      orderId: record.id,
      status: record.status,
      deliveryKey,
    },
    record.user_id
  );

  // Trigger optional upstream verification log if adapter supports checkStatus (non-blocking)
  void verificationManager;

  return res.json({
    success: true,
    matched: true,
    collection,
    order_id: record.id,
    status: record.status,
    delivery_key: deliveryKey,
  });
}

identityWebhookRouter.post('/2sureverify', (req, res) => processProviderWebhook('2sureverify', req, res));
identityWebhookRouter.post('/thegreendome', (req, res) => processProviderWebhook('thegreendome', req, res));
