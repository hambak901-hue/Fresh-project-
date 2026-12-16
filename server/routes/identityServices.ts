/**
 * @file identityServices.ts
 * Complete Customer & Admin engines for:
 *   1. NIN & BVN Modifications (/api/modifications, /api/admin/modifications)
 *   2. Enrolment Centre (/api/enrolments, /api/admin/enrolments)
 *   3. Clearance & Additional Services (/api/additional-services, /api/admin/additional-services)
 *   4. NECO NCEE Individual, Bulk, Checkout, Admin Desk & Tracking (/api/neco, /api/admin/neco)
 * Supports routing to ANY compatible provider (2SureVerify, Veripine, TheGreenDome)
 * with automatic pre-acceptance failover OR direct HAMBAK MANUAL dispatch.
 */

import { Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { db } from '../db/database.js';
import { parseToken, verifyCustomerTransactionPin } from './auth.js';
import { isConsoleRole } from '../services/dashboardConfig.js';
import {
  TWOSUREVERIFY_IPE_SUBTYPES,
  TWOSUREVERIFY_VALIDATION_SUBTYPES,
  canonicalizeIdentityServiceKey,
  ensureCommercialDefaults,
  findIdentityServiceByKey,
  getProviderServiceCapability,
  isInstantKey,
  mapCategoryToCode,
  resolveServiceAliasKeys,
} from '../services/commercialDefaults.js';
import { verificationManager } from '../adapters/verification/VerificationAdapter.js';
import { sanitizeCustomerError } from '../services/errorSanitizer.js';
import { parseRawMultipart, performSingleAtomicManualRefund } from './routingAndManual.js';
import {
  UPLOAD_DIR,
  extractAndPersistProviderArtifacts,
  stripCustomerServiceOrder,
} from './identityWebhooks.js';

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// ---------- Middleware ----------
function requireAuth(req: any, res: any, next: any) {
  const session = parseToken(req.headers.authorization || (req.query?.token ? `Bearer ${req.query.token}` : ''));
  if (!session) return res.status(401).json({ success: false, message: 'Authentication required' });
  const user = db.findUserById(session.userId);
  if (!user) return res.status(401).json({ success: false, message: 'User does not exist' });
  if (user.status === 'suspended') return res.status(403).json({ success: false, message: 'Account suspended' });
  req.user = user;
  next();
}

function requireConsole(req: any, res: any, next: any) {
  requireAuth(req, res, () => {
    if (!isConsoleRole(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Administrator console access required' });
    }
    next();
  });
}

// ---------- Pure Node Helpers: CRC32 ZIP & Minimal PDF ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function createZipBuffer(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    const size = e.data.length;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, e.data);
    centralParts.push(central);
    offset += local.length + size;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function createMinimalPdfBuffer(title: string, lines: string[]): Buffer {
  const safe = (s: string) => String(s).replace(/[^\x20-\x7e]/g, ' ').replace(/([\\()])/g, '\\$1');
  const streamLines = [
    'BT',
    '/F1 14 Tf',
    '50 750 Td',
    `(${safe(title)}) Tj`,
    '/F1 10 Tf',
    ...lines.map((line, i) => `0 ${i === 0 ? -24 : -16} Td (${safe(line)}) Tj`),
    'ET',
  ].join('\n');
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(streamLines)} >> stream\n${streamLines}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(body));
    body += o + '\n';
  }
  const xrefPos = Buffer.byteLength(body);
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    body += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(body, 'utf8');
}

function enforceIdentityTransactionPin(req: any, res: any, user: any, pin: any, categoryKey?: string): boolean {
  return verifyCustomerTransactionPin(req, res, user, pin, categoryKey);
}

function maskIdValue(val?: string | null): string {
  const s = String(val || '').trim();
  if (!s) return 'N/A';
  if (s.length <= 4) return s;
  return `${s.slice(0, 3)}****${s.slice(-4)}`;
}

function resolveFileAttachment(req: any, fallbackField = 'file'): { originalName: string; mimeType: string; buffer: Buffer; fields: Record<string, string> } | null {
  if (Buffer.isBuffer(req.body)) {
    const parsed = parseRawMultipart(req);
    const f = parsed.files.find(x => x.fieldName === fallbackField) || parsed.files[0];
    if (!f) return null;
    return { ...f, fields: parsed.fields };
  }
  if (req.body && typeof req.body === 'object' && req.body.file_base64) {
    return {
      originalName: req.body.file_name || 'upload.pdf',
      mimeType: req.body.mime_type || 'application/pdf',
      buffer: Buffer.from(String(req.body.file_base64), 'base64'),
      fields: req.body,
    };
  }
  return null;
}

function saveIdentityUpload(userId: string, docKey: string, serviceKey: string, file: { originalName: string; mimeType: string; buffer: Buffer }, downloadPrefix: string) {
  const id = `idoc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const ext = path.extname(file.originalName) || '.bin';
  const storedName = `${id}${ext}`;
  const fullPath = path.join(UPLOAD_DIR, storedName);
  fs.writeFileSync(fullPath, file.buffer);
  const sha = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const meta = {
    id,
    user_id: userId,
    doc_key: docKey,
    service_key: serviceKey,
    original_name: file.originalName,
    stored_name: storedName,
    file_path: fullPath,
    mime_type: file.mimeType,
    file_size: file.buffer.length,
    sha256_hash: sha,
    download_url: `/api/${downloadPrefix}/files/${id}`,
    created_at: new Date().toISOString(),
  };
  if (!Array.isArray(db.data.identity_documents)) db.data.identity_documents = [];
  db.data.identity_documents.unshift(meta);
  db.saveDatabase();
  return meta;
}

function detectDocumentMagic(buf: Buffer): { mime: string; ext: string } | null {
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
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: '.webp' };
  }
  return null;
}

function resolveDownloadPrefixForOrder(rec: any): string {
  const sk = String(rec?.service_key || '').toLowerCase();
  const cat = String(rec?.category || rec?.category_code || '').toLowerCase();
  if (cat.includes('enrol') || sk.startsWith('bvn_enroll')) return 'enrolments';
  if (cat.includes('mod') || sk.startsWith('nin_mod') || sk === 'bvn_modification' || sk === 'bvn_generated_modification') {
    return 'modifications';
  }
  return 'additional-services';
}

function extractAndSaveProviderDocument(rec: any, statusRes: any): any | null {
  if (!rec) return null;
  const prefix = resolveDownloadPrefixForOrder(rec) as
    | 'verification'
    | 'additional-services'
    | 'modifications'
    | 'enrolments';
  const { primaryDoc, secondaryDoc, photoDoc } = extractAndPersistProviderArtifacts(
    rec,
    statusRes?.data,
    statusRes?.raw_response,
    prefix
  );
  return primaryDoc || secondaryDoc || photoDoc || rec.result_document || null;
}

function serveProtectedIdentityFile(req: any, res: any, id: string) {
  const doc = (db.data.identity_documents || []).find((d: any) => d.id === id);
  if (!doc) return res.status(404).json({ success: false, message: 'Document not found' });
  if (!isConsoleRole(req.user.role) && doc.user_id !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Access denied' });
  }
  const safeFileName = String(doc.original_name || doc.stored_name || 'document.pdf')
    .replace(/[\r\n"\\/]+/g, '_')
    .slice(0, 120);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const resolvedPath = doc.file_path ? path.resolve(doc.file_path) : '';
  if (resolvedPath && resolvedPath.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(resolvedPath)) {
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${safeFileName}"`);
    return fs.createReadStream(resolvedPath).pipe(res);
  }
  return res.status(404).json({ success: false, message: 'Stored document file is unavailable' });
}

// Strict Single-Provider Dispatch (NO cross-provider automatic failover)
async function dispatchServiceOrder(
  service: any,
  type: 'NIN' | 'BVN' | 'TRACKING',
  value: string,
  extraPayload: Record<string, any>
): Promise<{
  mode: 'internal_manual' | 'provider_async' | 'provider_instant';
  provider_id: string;
  accepted: boolean;
  status: 'pending' | 'processing' | 'completed';
  provider_reference?: string;
  provider_transaction_id?: string;
  provider_tracking_id?: string;
  provider_status?: string;
  provider_response?: any;
  raw_provider_response?: any;
  provider_remarks?: string;
  error?: string;
}> {
  const sk = String(service.key || service.service_key || '').trim();
  if (service.fulfilment_mode === 'internal_manual' || service.provider === 'hambak_manual') {
    return {
      mode: 'internal_manual',
      provider_id: 'hambak_manual',
      accepted: true,
      status: 'pending',
      provider_remarks: 'Queued directly to HAMBAK MANUAL fulfilment desk.',
    };
  }

  const assignedProvId = String(service.provider || '2sureverify').toLowerCase().trim();
  const cap = getProviderServiceCapability(assignedProvId, service, db.data);
  if (!cap.supported || !cap.configured) {
    return {
      mode: (service.fulfilment_mode || 'provider_async') as any,
      provider_id: assignedProvId,
      accepted: false,
      status: 'pending',
      error: sanitizeCustomerError(cap.reason_detail || 'Selected service gateway is currently unconfigured or unavailable.'),
    };
  }

  const adapter = verificationManager.getProvider(assignedProvId);
  try {
    const endpoint = cap.endpoint || service.endpoint || '';
    const sanitizedExtra = { ...(extraPayload && typeof extraPayload === 'object' ? extraPayload : {}) };
    // Never send 2SureVerify subtype fields to TheGreenDome
    if (assignedProvId === 'thegreendome') {
      delete sanitizedExtra.sub_type;
      delete sanitizedExtra.ticket_id;
    }

    const execPayload = {
      service_key: sk,
      ...(String(type).toUpperCase() === 'BVN'
        ? { bvn: value }
        : String(type).toUpperCase() === 'NIN'
        ? { nin: value }
        : {}),
      value,
      ...sanitizedExtra,
    };
    const result = await adapter.executeService(sk, endpoint, execPayload, Boolean((db.data.settings as any)?.test_mode));
    if (result.success || result.pending) {
      const isPending = Boolean(result.pending) || service.fulfilment_mode === 'provider_async';
      return {
        mode: isPending ? 'provider_async' : 'provider_instant',
        provider_id: assignedProvId,
        accepted: true,
        status: isPending ? 'processing' : 'completed',
        provider_reference: result.reference,
        provider_transaction_id: result.transaction_id,
        provider_tracking_id: (result.data as any)?.tracking_id || (result.data as any)?.trackingId || result.reference,
        provider_status: isPending ? 'queued' : 'completed',
        provider_response: result.data || result.raw_response,
        raw_provider_response: result.raw_response || result.data || null,
        provider_remarks: result.message || 'Submitted cleanly to upstream provider.',
      };
    }
    return {
      mode: (service.fulfilment_mode || 'provider_async') as any,
      provider_id: assignedProvId,
      accepted: false,
      status: 'pending',
      raw_provider_response: result.raw_response || null,
      error: sanitizeCustomerError(result.message),
    };
  } catch (err: any) {
    return {
      mode: (service.fulfilment_mode || 'provider_async') as any,
      provider_id: assignedProvId,
      accepted: false,
      status: 'pending',
      error: sanitizeCustomerError(err?.message),
    };
  }
}

async function pollUpstreamOrderRecord(rec: any, actorEmail = 'system') {
  if (!rec || rec.provider_id === 'hambak_manual' || rec.fulfilment_mode === 'internal_manual') {
    return {
      updated: false,
      message: `Current status: ${rec?.status || 'pending'} (HAMBAK MANUAL desk).`,
      refund: null,
    };
  }
  const pinnedProvId = String(rec.provider_id || '').toLowerCase().trim();
  if (!pinnedProvId) {
    return { updated: false, message: 'No assigned provider recorded for this order.', refund: null };
  }
  const sk = String(rec.service_key || '').toLowerCase();
  const isValidationTgd = pinnedProvId === 'thegreendome' && (sk === 'nin_validation' || sk === 'validation');
  const refToCheck = isValidationTgd
    ? String(rec.submitted_fields?.nin || rec.provider_tracking_id || rec.provider_reference || rec.reference || '').trim()
    : String(rec.provider_tracking_id || rec.provider_reference || rec.reference || '').trim();
  if (!refToCheck) {
    return { updated: false, message: `Current status: ${rec.status}`, refund: null };
  }
  const adapter = verificationManager.getProvider(pinnedProvId) as any;
  try {
    const statusRes = await adapter.checkStatus(
      refToCheck,
      rec.service_key,
      rec.provider_transaction_id,
      rec.submitted_fields
    );
    const now = new Date().toISOString();
    let updated = false;
    let refund: any = null;

    if (statusRes.raw_response) {
      rec.raw_provider_response = statusRes.raw_response;
    }

    const normalizedStatus = String(
      statusRes.status ||
      statusRes.raw_response?.data?.status ||
      statusRes.raw_response?.status ||
      ''
    ).toLowerCase().trim();

    if (statusRes.lookup_not_found || normalizedStatus === 'not_found') {
      return {
        updated: false,
        message: `Current status: ${rec.status} (provider lookup pending synchronization).`,
        refund: null,
      };
    }

    const nested = (statusRes.data && typeof statusRes.data === 'object') ? statusRes.data : {};
    const rawNested = (statusRes.raw_response?.data && typeof statusRes.raw_response.data === 'object') ? statusRes.raw_response.data : {};
    const deepResp = (nested.response && typeof nested.response === 'object') ? nested.response : {};
    const merged: Record<string, any> = { ...(statusRes.raw_response || {}), ...rawNested, ...nested, ...deepResp };
    const fullName = String(
      merged.name ||
      merged.full_name ||
      merged.fullname ||
      [merged.firstname || merged.first_name || '', merged.middlename || merged.middle_name || '', merged.surname || merged.last_name || '']
        .map((s: any) => String(s || '').trim())
        .filter(Boolean)
        .join(' ')
    ).trim();
    const dobVal = String(merged.dob || merged.birthdate || merged.date_of_birth || '').trim();
    const trkVal = String(merged.tracking_id || merged.trackingId || merged.nimc_tracking_id || merged.new_tracking_id || rec.provider_tracking_id || '').trim();
    const replyVal = String(merged.reply || merged.remarks || merged.remark || merged.note || merged.admin_note || statusRes.message || '').trim();

    const hasSubstantiveFields = Boolean(fullName || dobVal || trkVal || merged.old_tracking_id || merged.new_tracking_id);
    if (statusRes.success && !statusRes.pending && (hasSubstantiveFields || replyVal)) {
      rec.result_details = {
        ...(rec.result_details || {}),
        ...(fullName ? { name: fullName } : {}),
        ...(dobVal ? { dob: dobVal } : {}),
        ...(trkVal ? { tracking_id: trkVal } : {}),
        ...(merged.old_tracking_id ? { old_tracking_id: String(merged.old_tracking_id).trim() } : {}),
        ...(merged.new_tracking_id ? { new_tracking_id: String(merged.new_tracking_id).trim() } : {}),
        ...(replyVal ? { reply: sanitizeCustomerError(replyVal) } : {}),
      };
      if (trkVal) rec.provider_tracking_id = trkVal;
      if (replyVal) rec.provider_remarks = sanitizeCustomerError(replyVal);
      updated = true;
    } else if (hasSubstantiveFields) {
      rec.result_details = {
        ...(rec.result_details || {}),
        ...(fullName ? { name: fullName } : {}),
        ...(dobVal ? { dob: dobVal } : {}),
        ...(trkVal ? { tracking_id: trkVal } : {}),
        ...(merged.old_tracking_id ? { old_tracking_id: String(merged.old_tracking_id).trim() } : {}),
        ...(merged.new_tracking_id ? { new_tracking_id: String(merged.new_tracking_id).trim() } : {}),
      };
      if (trkVal) rec.provider_tracking_id = trkVal;
      updated = true;
    } else if (replyVal) {
      rec.provider_remarks = sanitizeCustomerError(replyVal);
      updated = true;
    }

    if (statusRes.refunded_amount !== undefined && Number.isFinite(statusRes.refunded_amount)) {
      rec.provider_refunded_amount = statusRes.refunded_amount;
      updated = true;
    }

    const savedDoc = extractAndSaveProviderDocument(rec, statusRes);
    if (savedDoc) {
      updated = true;
    }

    if (statusRes.success && !statusRes.pending) {
      if (rec.status !== 'completed') {
        rec.status = 'completed';
        rec.provider_status = 'completed';
        rec.completed_at = rec.completed_at || now;
        rec.result_availability_state = savedDoc || rec.has_result_document ? 'ready' : (rec.result_availability_state || 'ready');
        updated = true;
      }
      if (statusRes.data) {
        rec.provider_response = statusRes.data;
      }
      rec.provider_remarks = statusRes.message ? sanitizeCustomerError(statusRes.message) : rec.provider_remarks;
    } else if (statusRes.pending) {
      if (rec.status === 'pending') {
        rec.status = 'processing';
        rec.provider_status = 'processing';
        updated = true;
      }
    } else if (
      !statusRes.upstream_unavailable &&
      ['failed', 'rejected', 'refunded', 'cancelled'].includes(normalizedStatus)
    ) {
      if (!rec.refund_reference && rec.is_refundable !== false) {
        refund = performSingleAtomicManualRefund(
          rec,
          actorEmail,
          statusRes.message || 'Upstream provider rejected request',
          normalizedStatus === 'refunded' ? 'refunded' : 'rejected'
        );
        updated = true;
      }
    }
    if (updated) {
      rec.updated_at = now;
      db.saveDatabase();
    }
    return {
      updated,
      message: statusRes.message ? sanitizeCustomerError(statusRes.message) : `Current status: ${rec.status}`,
      refund,
    };
  } catch (err: any) {
    return {
      updated: false,
      message: sanitizeCustomerError(err?.message || `Current status: ${rec.status}`),
      refund: null,
    };
  }
}

function applyIdentitySubRouterServiceUpdate(srv: any, rawBody: Record<string, any>) {
  const b = rawBody || {};
  const prevProv = String(srv.provider || '2sureverify');
  const prevCost = Number(srv.wholesale_cost ?? 0);
  const requestedProv = b.provider_id !== undefined ? b.provider_id : b.provider;
  if (requestedProv !== undefined) {
    const nextProv = String(requestedProv).trim().toLowerCase() === 'internal_manual'
      ? 'hambak_manual'
      : String(requestedProv).trim().toLowerCase();
    const sk = String(srv.key || srv.service_key || '');
    const cap = getProviderServiceCapability(nextProv, srv, db.data);
    if (nextProv !== 'hambak_manual' && (!cap.supported || !cap.configured)) {
      return { ok: false as const, error: cap.reason_detail || `Provider '${nextProv}' cannot be selected (${cap.reason_tag || 'unavailable'}).` };
    }
    srv.provider = nextProv;
    srv.provider_id = nextProv;
    const provChanged = nextProv !== prevProv.toLowerCase();
    if (nextProv === 'hambak_manual') {
      srv.fulfilment_mode = 'internal_manual';
      srv.processing_type = 'manual';
      srv.endpoint = 'internal://hambak-manual-desk';
    } else {
      const instant = isInstantKey(sk, srv.category_code || srv.category);
      srv.fulfilment_mode = instant ? 'provider_instant' : 'provider_async';
      srv.processing_type = b.processing_type || (instant ? 'instant' : 'manual');
      if (provChanged) {
        if (cap.endpoint && b.endpoint === undefined) {
          srv.endpoint = cap.endpoint;
        }
        if (cap.wholesale_cost !== null && (b.wholesale_cost === undefined || Number(b.wholesale_cost) === prevCost)) {
          srv.wholesale_cost = Number(cap.wholesale_cost);
        }
      }
    }
    srv.routing_updated_at = new Date().toISOString();
  }

  for (const [k, v] of Object.entries(b)) {
    if (k === 'provider' || k === 'provider_id') continue;
    if (k === 'wholesale_cost' && srv.provider !== prevProv && Number(v) === prevCost) continue;
    srv[k] = v;
  }
  if (b.is_active !== undefined) srv.enabled = Boolean(b.is_active);
  if (b.enabled !== undefined) srv.is_active = Boolean(b.enabled);
  db.saveDatabase();
  return { ok: true as const, service: srv };
}

function buildModificationServiceList(filterCat?: 'NIN' | 'BVN') {
  ensureCommercialDefaults(db.data);
  const all = (db.data.identity_services || []).filter((s: any) => {
    const code = s.category_code || '';
    const cat = String(s.category || '').toLowerCase();
    const isMod = code === 'nin_modification' || code === 'bvn_modification' || cat.includes('modification');
    if (!isMod) return false;
    if (filterCat === 'BVN') return code === 'bvn_modification' || s.key.includes('bvn');
    if (filterCat === 'NIN') return code === 'nin_modification' && !s.key.includes('bvn');
    return true;
  });

  return all.map((s: any) => {
    const sk = s.key || s.service_key;
    const isBvn = sk.includes('bvn') || s.category_code === 'bvn_modification';
    return {
      id: s.id || `srv_${sk}`,
      key: sk,
      service_key: sk,
      category: isBvn ? 'bvn_modification' : 'nin_modification',
      identity_domain: isBvn ? 'BVN' : 'NIN',
      name: s.name,
      description: s.description || '',
      selling_price: Number(s.selling_price || 0),
      price: Number(s.selling_price || 0),
      is_active: s.enabled !== false,
      enabled: s.enabled !== false,
      verified_provider_service: true,
      processing_type: s.fulfilment_mode === 'provider_instant' ? 'instant' : 'manual',
      manual_label: s.manual_label || (s.fulfilment_mode === 'internal_manual' ? 'HAMBAK MANUAL Desk' : 'Manual Queue'),
      estimated_turnaround: s.estimated_turnaround || '1 – 3 Business Days',
      required_fields: s.required_fields || (isBvn ? ['bvn', 'enrollment_type'] : ['nin']),
      required_documents: s.required_documents || [
        { key: 'supporting_id', label: 'Valid Supporting ID / Affidavit', required: false },
      ],
      form_schema: s.form_schema || [
        { key: isBvn ? 'bvn' : 'nin', label: isBvn ? '11-Digit BVN' : '11-Digit NIN', type: 'text', required: true },
        { key: 'reason', label: 'Modification Details', type: 'textarea', required: true },
      ],
      fulfilment_mode: s.fulfilment_mode || 'internal_manual',
      provider_id: s.provider || 'hambak_manual',
      provider: s.provider || 'hambak_manual',
      wholesale_cost: Number(s.wholesale_cost || 0),
      internal_fulfilment_cost: Number(s.internal_fulfilment_cost ?? s.wholesale_cost ?? 0),
      sla_hours: s.sla_hours ?? 72,
    };
  });
}

function buildEnrolmentServiceList() {
  ensureCommercialDefaults(db.data);
  const samples = db.data.enrolment_samples || [];
  let list = (db.data.identity_services || []).filter(
    (s: any) => s.category_code === 'enrolment' || String(s.category || '').toLowerCase() === 'enrolment'
  );
  if (list.length === 0) {
    const defaults: any[] = [
      {
        id: 'srv_bvn_enroll_adult',
        key: 'bvn_enroll_adult',
        service_key: 'bvn_enroll_adult',
        name: 'NIN Enrolment (Adult 16+ Years)',
        category: 'Enrolment',
        category_code: 'enrolment',
        enrolment_type: 'NIN_ADULT',
        wholesale_cost: 6000,
        internal_fulfilment_cost: 4500,
        selling_price: 8500,
        provider: 'hambak_manual',
        endpoint: 'internal://hambak-manual-desk',
        fulfilment_mode: 'internal_manual',
        enabled: true,
        required_fields: ['surname', 'first_name', 'date_of_birth', 'phone_number', 'state'],
      },
      {
        id: 'srv_bvn_enroll_child',
        key: 'bvn_enroll_child',
        service_key: 'bvn_enroll_child',
        name: 'NIN Enrolment (Child Under 16)',
        category: 'Enrolment',
        category_code: 'enrolment',
        enrolment_type: 'NIN_CHILD',
        wholesale_cost: 5500,
        internal_fulfilment_cost: 4000,
        selling_price: 7500,
        provider: 'hambak_manual',
        endpoint: 'internal://hambak-manual-desk',
        fulfilment_mode: 'internal_manual',
        enabled: true,
        required_fields: ['surname', 'first_name', 'date_of_birth', 'parent_nin', 'state'],
      },
    ];
    list = defaults;
    db.data.identity_services.push(...defaults);
    db.saveDatabase();
  }

  return list.map((s: any) => {
    const sk = s.key || s.service_key;
    const isChild = sk.includes('child');
    return {
      id: s.id || `srv_${sk}`,
      key: sk,
      service_key: sk,
      category: 'enrolment',
      identity_domain: 'NIN',
      enrolment_type: isChild ? 'NIN_CHILD' : 'NIN_ADULT',
      name: s.name,
      description: s.description || '',
      selling_price: Number(s.selling_price || 0),
      price: Number(s.selling_price || 0),
      is_active: s.enabled !== false,
      enabled: s.enabled !== false,
      verified_provider_service: true,
      processing_type: 'manual',
      manual_label: s.manual_label || 'HAMBAK MANUAL Enrolment Desk',
      estimated_turnaround: s.estimated_turnaround || '2 – 5 Business Days',
      required_fields: s.required_fields || ['surname', 'first_name', 'date_of_birth'],
      required_documents: s.required_documents || [
        { key: 'birth_certificate', label: isChild ? 'Birth Certificate / Parent NIN' : 'Supporting Identity Document', required: false },
      ],
      form_schema: s.form_schema || [
        { key: 'surname', label: 'Surname', type: 'text', required: true },
        { key: 'first_name', label: 'First Name', type: 'text', required: true },
        { key: 'date_of_birth', label: 'Date of Birth', type: 'date', required: true },
        { key: 'phone_number', label: 'Contact Phone', type: 'text', required: true },
      ],
      sample_documents: samples.filter((sp: any) => sp.service_key === sk),
      provider_id: s.provider || 'hambak_manual',
      provider: s.provider || 'hambak_manual',
      fulfilment_mode: s.fulfilment_mode || 'internal_manual',
      wholesale_cost: Number(s.wholesale_cost || 0),
      internal_fulfilment_cost: Number(s.internal_fulfilment_cost ?? s.wholesale_cost ?? 0),
      sla_hours: s.sla_hours ?? 96,
    };
  });
}

function buildAdditionalServiceCatalog(forAdmin = false) {
  ensureCommercialDefaults(db.data);
  const all = (db.data.identity_services || []).filter((s: any) => {
    const code = s.category_code || '';
    return code === 'additional_services' || code === 'personalisation';
  });
  const verified = all.map((s: any) => {
    const sk = String(s.key || s.service_key || '').toLowerCase();
    const provLower = String(s.provider || '2sureverify').toLowerCase();
    const isValidation = sk === 'validation' || sk === 'nin_validation';
    const isIpe = sk === 'ipe_clearance';
    const supportsSubtypes = provLower === '2sureverify' && (isValidation || isIpe);
    const sellingPrice = Number(s.selling_price || 0);
    const baseWholesale = Number(s.wholesale_cost || 0);
    const storedSubtypePrices =
      s.subtype_prices ||
      (isValidation
        ? db.data.settings?.validation_subtype_prices
        : isIpe
          ? db.data.settings?.ipe_subtype_prices
          : null) ||
      {};

    const subtypeOptions = supportsSubtypes
      ? (isValidation ? TWOSUREVERIFY_VALIDATION_SUBTYPES : TWOSUREVERIFY_IPE_SUBTYPES).map((st) => {
          const stWholesale = Number(storedSubtypePrices[st.key] ?? st.base_wholesale_cost);
          const customerPrice =
            baseWholesale > 0 && Math.abs(stWholesale - baseWholesale) >= 0.01
              ? Math.max(sellingPrice, Math.round((sellingPrice + (stWholesale - baseWholesale)) * 100) / 100)
              : sellingPrice;
          return {
            key: st.key,
            label: st.label,
            description: st.description,
            price: customerPrice,
            ...(forAdmin ? { wholesale_cost: stWholesale } : {}),
          };
        })
      : [];

    const dynamicRequiredFields = isIpe
      ? (supportsSubtypes ? ['ticket_id', 'sub_type'] : ['tracking_id'])
      : isValidation
        ? (supportsSubtypes ? ['nin', 'sub_type'] : ['nin'])
        : (s.required_fields || ['tracking_id']);

    const item: any = {
      id: s.id || `srv_${sk}`,
      key: sk,
      service_key: sk,
      category: s.category_code || 'additional_services',
      name: s.name,
      description: s.description || '',
      selling_price: sellingPrice,
      price: sellingPrice,
      is_active: s.enabled !== false,
      enabled: s.enabled !== false,
      verified_provider_service: true,
      processing_type: s.fulfilment_mode === 'provider_instant' ? 'instant' : 'manual',
      manual_label: s.manual_label || 'HAMBAK MANUAL Desk',
      estimated_turnaround: s.estimated_turnaround || '1 – 3 Business Days',
      required_fields: dynamicRequiredFields,
      required_documents: s.required_documents || [],
      form_schema: s.form_schema || [
        { key: dynamicRequiredFields[0] || 'tracking_id', label: 'Tracking ID / NIN', type: 'text', required: true },
      ],
      fulfilment_mode: s.fulfilment_mode || 'provider_async',
      supports_subtypes: supportsSubtypes,
      subtype_options: subtypeOptions,
      sla_hours: s.sla_hours ?? 72,
    };
    if (forAdmin) {
      item.provider_id = s.provider || '2sureverify';
      item.provider = s.provider || '2sureverify';
      item.wholesale_cost = baseWholesale;
      item.internal_fulfilment_cost = Number(s.internal_fulfilment_cost ?? s.wholesale_cost ?? 0);
      item.subtype_prices = storedSubtypePrices;
    }
    return item;
  });
  return { services: verified, unverified_services: [] };
}

// ============================================================================
// 1. MODIFICATIONS ROUTER (/api/modifications & /api/admin/modifications)
// ============================================================================
export const modificationsRouter = Router();
export const adminModificationsRouter = Router();

modificationsRouter.get('/services', (_req, res) => {
  const nin = buildModificationServiceList('NIN');
  const bvn = buildModificationServiceList('BVN');
  res.json({ success: true, nin_modification: nin, bvn_modification: bvn, counts: { nin: nin.length, bvn: bvn.length } });
});

modificationsRouter.get('/bvn-types', (_req, res) => {
  ensureCommercialDefaults(db.data);
  res.json({ success: true, bvn_types: db.data.modification_bvn_types || [], count: (db.data.modification_bvn_types || []).length, live_synced: false });
});

modificationsRouter.use(requireAuth);

modificationsRouter.get('/files/:id', (req, res) => serveProtectedIdentityFile(req, res, req.params.id));

modificationsRouter.post('/upload-document', (req: any, res) => {
  const file = resolveFileAttachment(req);
  if (!file) return res.status(400).json({ success: false, message: 'No document file received.' });
  const meta = saveIdentityUpload(req.user.id, file.fields.doc_key || 'supporting', file.fields.service_key || 'modification', file, 'modifications');
  res.json({ success: true, message: 'Document uploaded.', document: meta });
});

modificationsRouter.post('/submit', async (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  const idempKey = String(req.headers['x-idempotency-key'] || b.idempotency_key || '').trim();
  if (idempKey) {
    const existing = (db.data.modification_requests || []).find((r: any) => r.user_id === req.user.id && r.idempotency_key === idempKey);
    if (existing) {
      return res.json({ success: true, message: 'Request already processed.', request: existing, status: existing.status, idempotent_replay: true });
    }
  }
  if (!enforceIdentityTransactionPin(req, res, req.user, b.pin || b.transaction_pin, 'identity_modification')) return;

  const serviceKey = String(b.service_key || '').trim();
  const srv = findIdentityServiceByKey(db.data.identity_services || [], serviceKey);
  if (!srv || srv.enabled === false) {
    return res.status(404).json({ success: false, message: 'Modification service is unavailable.' });
  }

  let amount = Number(srv.selling_price || 0);
  if (b.identity_type === 'BVN' && b.fields?.enrollment_type) {
    const bvnType = (db.data.modification_bvn_types || []).find((t: any) => t.enrollment_type === b.fields.enrollment_type);
    if (bvnType) amount = Number(bvnType.selling_price || amount);
  }
  if (req.user.wallet_balance < amount) {
    return res.status(400).json({ success: false, message: `Insufficient wallet balance. Need ₦${amount.toLocaleString()}.` });
  }

  const ref = `MOD_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const debit = db.adjustBalance(req.user.id, -amount, 'modification', `${srv.name} submission (${ref})`, 'internal', { reference: ref, service_key: srv.key });

  const idVal = String(b.fields?.nin || b.fields?.bvn || b.fields?.tracking_id || '');
  const dispatch = await dispatchServiceOrder(srv, b.identity_type === 'BVN' ? 'BVN' : 'NIN', idVal, b.fields || {});

  if (!dispatch.accepted) {
    const rfdRef = `RFD_${ref}`;
    const refund = db.adjustBalance(req.user.id, amount, 'service_refund', `Automatic refund for failed ${srv.name}`, 'internal', { reference: rfdRef, source_reference: ref });
    return res.status(502).json({
      success: false,
      message: dispatch.error || 'Service gateway is temporarily unavailable. Your wallet has been refunded automatically.',
      balance_after: refund.user.wallet_balance,
      refund_reference: rfdRef,
    });
  }

  const docsList = (b.supporting_documents || []).map((sd: any) => {
    const found = (db.data.identity_documents || []).find((d: any) => d.id === sd.id);
    return found ? { ...found, doc_key: sd.doc_key } : { id: sd.id, doc_key: sd.doc_key };
  });

  const now = new Date().toISOString();
  const slaHours = Number(srv.sla_hours ?? 72);
  const record: any = {
    id: `mod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    request_number: ref,
    reference: ref,
    idempotency_key: idempKey || null,
    user_id: req.user.id,
    identity_type: b.identity_type === 'BVN' ? 'BVN' : 'NIN',
    service_key: srv.key,
    service_name: srv.name,
    applicant_name: b.fields?.full_name || `${b.fields?.first_name || ''} ${b.fields?.surname || ''}`.trim() || req.user.full_name,
    nin_bvn_masked: maskIdValue(idVal),
    submitted_fields: b.fields || {},
    supporting_documents: docsList,
    customer_price: amount,
    wholesale_cost: Number(srv.wholesale_cost || 0),
    internal_fulfilment_cost: Number(srv.internal_fulfilment_cost ?? srv.wholesale_cost ?? 0),
    payment_reference: ref,
    provider_id: dispatch.provider_id,
    provider_reference: dispatch.provider_reference || null,
    provider_transaction_id: dispatch.provider_transaction_id || null,
    provider_tracking_id: dispatch.provider_tracking_id || null,
    provider_status: dispatch.provider_status || null,
    provider_remarks: dispatch.provider_remarks || null,
    provider_response: dispatch.provider_response || null,
    raw_provider_response: dispatch.raw_provider_response || null,
    fulfilment_mode: dispatch.mode,
    estimated_completion_text: srv.estimated_turnaround || '1 – 3 Business Days',
    sla_due_at: new Date(Date.now() + slaHours * 3600000).toISOString(),
    status: dispatch.status,
    status_history: [
      { id: `h_${Date.now()}`, previous_status: null, new_status: dispatch.status, actor_type: 'customer', actor_name: req.user.full_name, remarks: 'Request submitted & paid', created_at: now },
    ],
    created_at: now,
    updated_at: now,
  };

  if (dispatch.provider_response || dispatch.raw_provider_response) {
    extractAndPersistProviderArtifacts(record, dispatch.provider_response, dispatch.raw_provider_response, 'modifications');
  }

  db.data.modification_requests!.unshift(record);
  db.saveDatabase();

  res.status(201).json({
    success: true,
    message: `${srv.name} submitted successfully.`,
    request: stripCustomerServiceOrder(record),
    pending: record.status !== 'completed',
    status: record.status,
    balance_after: debit.user.wallet_balance,
    newBalance: debit.user.wallet_balance,
    payment_reference: ref,
    provider_reference: record.provider_reference,
  });
});

modificationsRouter.get('/history', (req: any, res) => {
  ensureCommercialDefaults(db.data);
  let list = (db.data.modification_requests || []).filter((r: any) => r.user_id === req.user.id);
  const idType = String(req.query.identity_type || 'ALL').toUpperCase();
  if (idType === 'NIN' || idType === 'BVN') list = list.filter((r: any) => r.identity_type === idType);
  if (req.query.status && req.query.status !== 'all') list = list.filter((r: any) => r.status === req.query.status);
  if (req.query.search) {
    const q = String(req.query.search).toLowerCase();
    list = list.filter((r: any) => (r.request_number || '').toLowerCase().includes(q) || (r.service_name || '').toLowerCase().includes(q));
  }
  res.json({ success: true, count: list.length, requests: list.slice(0, Number(req.query.limit || 50)).map(stripCustomerServiceOrder) });
});

modificationsRouter.post('/:id/poll', async (req: any, res) => {
  const rec = (db.data.modification_requests || []).find((r: any) => r.id === req.params.id && r.user_id === req.user.id);
  if (!rec) return res.status(404).json({ success: false, message: 'Request not found' });
  const outcome = await pollUpstreamOrderRecord(rec, req.user.email);
  res.json({ success: true, message: outcome.message, updated: outcome.updated, request: stripCustomerServiceOrder(rec), refund: outcome.refund });
});

modificationsRouter.post('/:id/submit-info', (req: any, res) => {
  const rec = (db.data.modification_requests || []).find((r: any) => r.id === req.params.id && r.user_id === req.user.id);
  if (!rec) return res.status(404).json({ success: false, message: 'Request not found' });
  const note = String(req.body?.note || '').trim();
  const docIdsMap = req.body?.document_ids && typeof req.body.document_ids === 'object' ? req.body.document_ids : {};
  const attachedDocs = Object.entries(docIdsMap)
    .map(([docKey, docId]) => {
      const found = (db.data.identity_documents || []).find((d: any) => d.id === docId);
      return found ? { ...found, doc_key: docKey } : null;
    })
    .filter(Boolean);
  const now = new Date().toISOString();
  if (!Array.isArray(rec.additional_info_history)) rec.additional_info_history = [];
  rec.additional_info_history.unshift({
    id: `info_${Date.now()}`,
    note,
    documents: attachedDocs,
    submitted_at: now,
    submitted_by: req.user.full_name,
  });
  if (attachedDocs.length > 0) {
    rec.supporting_documents = [...(rec.supporting_documents || []), ...attachedDocs];
  }
  rec.query_review_status = 'submitted_for_admin_review';
  rec.status = 'under_review';
  rec.updated_at = now;
  db.saveDatabase();
  res.json({ success: true, message: 'Additional information submitted for review.', request: rec });
});

// Admin Modifications
adminModificationsRouter.use(requireConsole);

adminModificationsRouter.get('/services', (_req, res) => {
  const nin = buildModificationServiceList('NIN');
  const bvn = buildModificationServiceList('BVN');
  res.json({ success: true, nin_modification: nin, bvn_modification: bvn, services: [...nin, ...bvn] });
});

adminModificationsRouter.put('/services/:key', (req, res) => {
  const srv = (db.data.identity_services || []).find((s: any) => s.key === req.params.key);
  if (!srv) return res.status(404).json({ success: false, message: 'Service not found' });
  const result = applyIdentitySubRouterServiceUpdate(srv, req.body || {});
  if (!result.ok) return res.status(422).json({ success: false, message: result.error });
  res.json({ success: true, message: 'Modification service updated.', service: result.service });
});

adminModificationsRouter.get('/bvn-types', (_req, res) => {
  ensureCommercialDefaults(db.data);
  res.json({ success: true, bvn_types: db.data.modification_bvn_types || [], live_synced: false });
});

adminModificationsRouter.post('/bvn-types', (req, res) => {
  const b = req.body || {};
  const item = {
    id: `bvn_t_${Date.now()}`,
    enrollment_type: String(b.enrollment_type || '').toUpperCase(),
    label: String(b.label || ''),
    wholesale_cost: Number(b.wholesale_cost || 0),
    selling_price: Number(b.selling_price || 0),
    is_active: b.is_active !== false,
    updated_at: new Date().toISOString(),
  };
  db.data.modification_bvn_types!.push(item);
  db.saveDatabase();
  res.status(201).json({ success: true, message: 'BVN type created.', bvn_type: item });
});

adminModificationsRouter.put('/bvn-types/:id', (req, res) => {
  const item = (db.data.modification_bvn_types || []).find((t: any) => t.id === req.params.id);
  if (!item) return res.status(404).json({ success: false, message: 'BVN type not found' });
  Object.assign(item, req.body || {}, { updated_at: new Date().toISOString() });
  db.saveDatabase();
  res.json({ success: true, message: 'BVN type updated.', bvn_type: item });
});

adminModificationsRouter.post('/sync-catalog', (_req, res) => {
  ensureCommercialDefaults(db.data);
  res.json({
    success: true,
    message: 'Modification catalog synchronized.',
    updated_services: buildModificationServiceList().length,
    bvn_types_count: (db.data.modification_bvn_types || []).length,
    bvn_live_synced: false,
  });
});

adminModificationsRouter.get('/staff', (_req, res) => {
  const staff = (db.data.users || []).filter((u: any) => isConsoleRole(u.role)).map((u: any) => ({
    id: u.id, full_name: u.full_name, email: u.email, role: u.role,
  }));
  res.json({ success: true, staff });
});

adminModificationsRouter.get('/', (req, res) => {
  ensureCommercialDefaults(db.data);
  let list = db.data.modification_requests || [];
  if (req.query.identity_type && req.query.identity_type !== 'ALL') list = list.filter((r: any) => r.identity_type === req.query.identity_type);
  if (req.query.status && req.query.status !== 'all') list = list.filter((r: any) => r.status === req.query.status);
  if (req.query.search) {
    const q = String(req.query.search).toLowerCase();
    list = list.filter((r: any) => (r.request_number || '').toLowerCase().includes(q) || (r.applicant_name || '').toLowerCase().includes(q));
  }
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.max(1, Number(req.query.limit || 25));
  res.json({
    success: true,
    requests: list.slice((page - 1) * limit, page * limit),
    pagination: { total: list.length, page, limit, total_pages: Math.max(1, Math.ceil(list.length / limit)) },
    stats: {
      total_all: list.length,
      nin_count: list.filter((r: any) => r.identity_type === 'NIN').length,
      bvn_count: list.filter((r: any) => r.identity_type === 'BVN').length,
      pending_count: list.filter((r: any) => r.status === 'pending').length,
      processing_count: list.filter((r: any) => r.status === 'processing' || r.status === 'under_review').length,
      query_count: list.filter((r: any) => r.status === 'query_required').length,
      completed_count: list.filter((r: any) => r.status === 'completed').length,
      failed_count: list.filter((r: any) => r.status === 'failed' || r.status === 'rejected').length,
      refunded_count: list.filter((r: any) => r.status === 'refunded').length,
      total_revenue: list.reduce((a: number, r: any) => a + Number(r.customer_price || 0), 0),
      total_provider_cost: list.reduce((a: number, r: any) => a + Number(r.wholesale_cost || 0), 0),
      total_margin: list.reduce((a: number, r: any) => a + (Number(r.customer_price || 0) - Number(r.wholesale_cost || 0)), 0),
    },
  });
});

adminModificationsRouter.get('/:id', (req, res) => {
  const r = (db.data.modification_requests || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  res.json({ success: true, request: r });
});

adminModificationsRouter.post('/:id/poll', async (req: any, res) => {
  const r = (db.data.modification_requests || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  const outcome = await pollUpstreamOrderRecord(r, req.user?.email || 'admin');
  res.json({ success: true, message: outcome.message, updated: outcome.updated, request: r, refund: outcome.refund });
});

adminModificationsRouter.post('/:id/update', (req: any, res) => {
  const r = (db.data.modification_requests || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  const b = req.body || {};
  r.status = b.status || r.status;
  if (b.provider_remarks !== undefined) r.provider_remarks = b.provider_remarks;
  if (b.admin_notes !== undefined) r.admin_notes = b.admin_notes;
  if (b.requested_corrections !== undefined) r.requested_corrections = b.requested_corrections;
  let refund = null;
  if (b.trigger_refund && !r.refund_reference) {
    refund = performSingleAtomicManualRefund(r, req.user.email, b.admin_notes || 'Admin modification refund');
  }
  r.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, message: 'Modification request updated.', request: r, refund });
});

adminModificationsRouter.post('/:id/assign', (req: any, res) => {
  const r = (db.data.modification_requests || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  const st = db.findUserById(req.body?.staff_id);
  r.assigned_to = st?.id || req.body?.staff_id;
  r.assigned_staff_name = st?.full_name || 'Staff';
  if (req.body?.set_assigned_status !== false) r.status = 'assigned';
  r.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, message: 'Staff assigned.', request: r });
});

adminModificationsRouter.post('/:id/checklist', (req: any, res) => {
  const r = (db.data.modification_requests || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  r.document_review_checklist = req.body?.checklist || {};
  r.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, message: 'Checklist saved.', request: r });
});

adminModificationsRouter.post('/:id/review-info', (req: any, res) => {
  const r = (db.data.modification_requests || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  const d = req.body?.decision;
  let refund = null;
  if (d === 'reject') {
    refund = performSingleAtomicManualRefund(r, req.user.email, req.body?.remarks || 'Rejected during info review');
  } else if (d === 'request_more') {
    r.status = 'query_required';
    r.requested_corrections = req.body?.remarks || '';
  } else {
    r.status = req.body?.next_status || 'processing';
    r.query_review_status = 'approved';
  }
  r.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, message: `Info review (${d}) applied.`, request: r, refund });
});

adminModificationsRouter.post('/:id/retry-result', (req, res) => {
  const r = (db.data.modification_requests || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  res.json({ success: true, message: 'Result retrieval check completed.', request: r });
});

adminModificationsRouter.post('/:id/result-document', (req: any, res) => {
  const r = (db.data.modification_requests || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  const file = resolveFileAttachment(req);
  if (!file) return res.status(400).json({ success: false, message: 'Result file required' });
  const doc = saveIdentityUpload(r.user_id, 'official_result', r.service_key, file, 'modifications');
  r.has_result_document = true;
  r.result_document_id = doc.id;
  r.result_document = doc;
  r.status = 'completed';
  r.result_availability_state = 'ready';
  r.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, message: 'Result document uploaded.', request: r });
});

// ============================================================================
// 2. ENROLMENT CENTRE ROUTER (/api/enrolments & /api/admin/enrolments)
// ============================================================================
export const enrolmentsRouter = Router();
export const adminEnrolmentsRouter = Router();

enrolmentsRouter.get('/services', (_req, res) => {
  const services = buildEnrolmentServiceList();
  res.json({ success: true, services, count: services.length });
});

enrolmentsRouter.use(requireAuth);
enrolmentsRouter.get('/files/:id', (req, res) => serveProtectedIdentityFile(req, res, req.params.id));

enrolmentsRouter.post('/upload-document', (req: any, res) => {
  const file = resolveFileAttachment(req);
  if (!file) return res.status(400).json({ success: false, message: 'No file received' });
  const meta = saveIdentityUpload(req.user.id, file.fields.doc_key || 'enrolment_doc', file.fields.service_key || 'bvn_enroll_adult', file, 'enrolments');
  res.json({ success: true, message: 'Enrolment document uploaded.', document: meta });
});

enrolmentsRouter.post('/submit', async (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  const idempKey = String(req.headers['x-idempotency-key'] || b.idempotency_key || '').trim();
  if (idempKey) {
    const existing = (db.data.enrolment_orders || []).find((r: any) => r.user_id === req.user.id && r.idempotency_key === idempKey);
    if (existing) {
      return res.json({ success: true, message: 'Order already processed.', order: stripCustomerServiceOrder(existing), status: existing.status, idempotent_replay: true });
    }
  }
  if (!enforceIdentityTransactionPin(req, res, req.user, b.pin || b.transaction_pin, 'identity_enrolment')) return;

  const srvList = buildEnrolmentServiceList();
  const aliasMap: Record<string, string> = {
    nin_enrolment_adult: 'bvn_enroll_adult',
    nin_enrolment_child: 'bvn_enroll_child',
  };
  const requestedKey = aliasMap[String(b.service_key || '').trim()] || String(b.service_key || '').trim();
  const srv = srvList.find((s: any) => s.service_key === requestedKey) || srvList[0];
  const amount = Number(srv.selling_price || 0);
  if (req.user.wallet_balance < amount) {
    return res.status(400).json({ success: false, message: `Insufficient wallet balance. Need ₦${amount.toLocaleString()}.` });
  }

  const ref = `ENR_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const debit = db.adjustBalance(req.user.id, -amount, 'enrolment', `${srv.name} enrolment (${ref})`, 'internal', { reference: ref, service_key: srv.service_key });

  const dispatch = await dispatchServiceOrder(srv, 'NIN', String(b.fields?.phone_number || b.fields?.nin || ''), b.fields || {});
  if (!dispatch.accepted) {
    const rfdRef = `RFD_${ref}`;
    const refund = db.adjustBalance(req.user.id, amount, 'service_refund', `Refund for failed ${srv.name}`, 'internal', { reference: rfdRef });
    return res.status(502).json({ success: false, message: dispatch.error, balance_after: refund.user.wallet_balance });
  }

  const now = new Date().toISOString();
  const order = {
    id: `enr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    order_number: ref,
    reference: ref,
    idempotency_key: idempKey || null,
    user_id: req.user.id,
    enrolment_type: srv.enrolment_type,
    identity_domain: 'NIN',
    service_key: srv.service_key,
    service_name: srv.name,
    applicant_name: `${b.fields?.first_name || ''} ${b.fields?.surname || ''}`.trim() || req.user.full_name,
    applicant_phone_masked: maskIdValue(b.fields?.phone_number || req.user.phone_number),
    submitted_fields: b.fields || {},
    supporting_documents: b.supporting_documents || [],
    customer_price: amount,
    wholesale_cost: Number(srv.wholesale_cost || 0),
    internal_fulfilment_cost: Number(srv.internal_fulfilment_cost ?? srv.wholesale_cost ?? 0),
    payment_reference: ref,
    provider_id: dispatch.provider_id,
    fulfilment_mode: dispatch.mode,
    estimated_completion_text: srv.estimated_turnaround,
    status: dispatch.status,
    sla_due_at: new Date(Date.now() + Number(srv.sla_hours || 96) * 3600000).toISOString(),
    status_history: [{ id: `h_${Date.now()}`, previous_status: null, new_status: dispatch.status, actor_type: 'customer', actor_name: req.user.full_name, remarks: 'Enrolment submitted & paid', created_at: now }],
    created_at: now,
    updated_at: now,
  };
  db.data.enrolment_orders!.unshift(order);
  db.saveDatabase();

  res.status(201).json({
    success: true,
    message: `${srv.name} submitted successfully.`,
    order: stripCustomerServiceOrder(order),
    pending: order.status !== 'completed',
    status: order.status,
    balance_after: debit.user.wallet_balance,
    newBalance: debit.user.wallet_balance,
    payment_reference: ref,
  });
});

enrolmentsRouter.get('/history', (req: any, res) => {
  let orders = (db.data.enrolment_orders || []).filter((o: any) => o.user_id === req.user.id);
  if (req.query.status && req.query.status !== 'all') orders = orders.filter((o: any) => o.status === req.query.status);
  res.json({ success: true, count: orders.length, orders: orders.slice(0, Number(req.query.limit || 50)).map(stripCustomerServiceOrder) });
});

enrolmentsRouter.get('/:id/status', (req: any, res) => {
  const order = (db.data.enrolment_orders || []).find((o: any) => o.id === req.params.id && (o.user_id === req.user.id || isConsoleRole(req.user.role)));
  if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
  res.json({ success: true, order: isConsoleRole(req.user.role) ? order : stripCustomerServiceOrder(order) });
});

enrolmentsRouter.post('/:id/poll', async (req: any, res) => {
  const order = (db.data.enrolment_orders || []).find((o: any) => o.id === req.params.id && o.user_id === req.user.id);
  if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
  const outcome = await pollUpstreamOrderRecord(order, req.user.email);
  res.json({ success: true, message: outcome.message, updated: outcome.updated, order: stripCustomerServiceOrder(order), refund: outcome.refund });
});

enrolmentsRouter.post('/:id/submit-additional-info', (req: any, res) => {
  const order = (db.data.enrolment_orders || []).find((o: any) => o.id === req.params.id && o.user_id === req.user.id);
  if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
  const docIdsMap = req.body?.document_ids && typeof req.body.document_ids === 'object' ? req.body.document_ids : {};
  const attachedDocs = Object.entries(docIdsMap)
    .map(([docKey, docId]) => {
      const found = (db.data.identity_documents || []).find((d: any) => d.id === docId);
      return found ? { ...found, doc_key: docKey } : null;
    })
    .filter(Boolean);
  if (!Array.isArray(order.additional_info_history)) order.additional_info_history = [];
  order.additional_info_history.unshift({
    id: `info_${Date.now()}`,
    note: req.body?.note || '',
    documents: attachedDocs,
    submitted_at: new Date().toISOString(),
  });
  if (attachedDocs.length > 0) {
    order.supporting_documents = [...(order.supporting_documents || []), ...attachedDocs];
  }
  order.query_review_status = 'submitted_for_admin_review';
  order.status = 'under_review';
  order.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, message: 'Additional information submitted.', review_state: 'submitted_for_admin_review', order: stripCustomerServiceOrder(order) });
});

// Admin Enrolments
adminEnrolmentsRouter.use(requireConsole);

adminEnrolmentsRouter.get('/services', (_req, res) => {
  res.json({ success: true, services: buildEnrolmentServiceList(), unverified_services: [] });
});

adminEnrolmentsRouter.put('/services/:key', (req, res) => {
  const srv = (db.data.identity_services || []).find((s: any) => s.key === req.params.key || s.service_key === req.params.key);
  if (!srv) return res.status(404).json({ success: false, message: 'Enrolment service not found' });
  const result = applyIdentitySubRouterServiceUpdate(srv, req.body || {});
  if (!result.ok) return res.status(422).json({ success: false, message: result.error });
  res.json({ success: true, message: 'Enrolment service updated.', service: result.service });
});

adminEnrolmentsRouter.post('/services/:key/sample', (req: any, res) => {
  const file = resolveFileAttachment(req);
  if (!file) return res.status(400).json({ success: false, message: 'Sample file required' });
  const doc = saveIdentityUpload(req.user.id, 'sample', req.params.key, file, 'enrolments');
  const sample = {
    id: doc.id,
    service_key: req.params.key,
    title: file.fields.title || file.originalName,
    description: file.fields.description || '',
    file_name: file.originalName,
    mime_type: file.mimeType,
    file_size: file.buffer.length,
    is_active: true,
    file_url: doc.download_url,
    created_at: new Date().toISOString(),
  };
  db.data.enrolment_samples!.unshift(sample);
  db.saveDatabase();
  res.json({ success: true, message: 'Sample document uploaded.', sample });
});

adminEnrolmentsRouter.delete('/samples/:id', (req, res) => {
  const before = (db.data.enrolment_samples || []).length;
  db.data.enrolment_samples = (db.data.enrolment_samples || []).filter((s: any) => s.id !== req.params.id);
  db.saveDatabase();
  res.json({ success: true, deleted: db.data.enrolment_samples.length < before, message: 'Sample removed.' });
});

adminEnrolmentsRouter.post('/sync-catalog', (_req, res) => {
  res.json({ success: true, message: 'Enrolment catalog synced.', updated_services: buildEnrolmentServiceList().length });
});

adminEnrolmentsRouter.get('/staff', (_req, res) => {
  res.json({
    success: true,
    staff: (db.data.users || []).filter((u: any) => isConsoleRole(u.role)).map((u: any) => ({ id: u.id, full_name: u.full_name, email: u.email, role: u.role })),
  });
});

adminEnrolmentsRouter.get('/', (req, res) => {
  const orders = db.data.enrolment_orders || [];
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.max(1, Number(req.query.limit || 25));
  res.json({
    success: true,
    orders: orders.slice((page - 1) * limit, page * limit),
    pagination: { total: orders.length, page, limit, total_pages: Math.max(1, Math.ceil(orders.length / limit)) },
    stats: {
      total_all: orders.length,
      adult_count: orders.filter((o: any) => o.enrolment_type === 'NIN_ADULT').length,
      child_count: orders.filter((o: any) => o.enrolment_type === 'NIN_CHILD').length,
      pending_count: orders.filter((o: any) => o.status === 'pending').length,
      processing_count: orders.filter((o: any) => o.status === 'processing' || o.status === 'under_review').length,
      query_count: orders.filter((o: any) => o.status === 'query_required').length,
      completed_count: orders.filter((o: any) => o.status === 'completed').length,
      failed_count: orders.filter((o: any) => o.status === 'failed' || o.status === 'rejected').length,
      refunded_count: orders.filter((o: any) => o.status === 'refunded').length,
      total_revenue: orders.reduce((a: number, o: any) => a + Number(o.customer_price || 0), 0),
      total_provider_cost: orders.reduce((a: number, o: any) => a + Number(o.wholesale_cost || 0), 0),
      total_margin: orders.reduce((a: number, o: any) => a + (Number(o.customer_price || 0) - Number(o.wholesale_cost || 0)), 0),
    },
  });
});

adminEnrolmentsRouter.get('/:id', (req, res) => {
  const order = (db.data.enrolment_orders || []).find((o: any) => o.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, message: 'Enrolment order not found' });
  res.json({ success: true, order });
});

adminEnrolmentsRouter.post('/:id/poll', async (req: any, res) => {
  const order = (db.data.enrolment_orders || []).find((o: any) => o.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, message: 'Not found' });
  const outcome = await pollUpstreamOrderRecord(order, req.user?.email || 'admin');
  res.json({ success: true, message: outcome.message, updated: outcome.updated, order, refund: outcome.refund });
});

adminEnrolmentsRouter.post('/:id/update', (req: any, res) => {
  const order = (db.data.enrolment_orders || []).find((o: any) => o.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, message: 'Not found' });
  const b = req.body || {};
  order.status = b.status || order.status;
  if (b.provider_remarks !== undefined) order.provider_remarks = b.provider_remarks;
  if (b.admin_notes !== undefined) order.admin_notes = b.admin_notes;
  let refund = null;
  if (b.trigger_refund && !order.refund_reference) {
    refund = performSingleAtomicManualRefund(order, req.user.email, b.admin_notes || 'Admin enrolment refund');
  }
  order.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, message: 'Enrolment order updated.', order, refund });
});

adminEnrolmentsRouter.post('/:id/assign', (req, res) => {
  const order = (db.data.enrolment_orders || []).find((o: any) => o.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, message: 'Not found' });
  const st = db.findUserById(req.body?.staff_id);
  order.assigned_to = st?.id || req.body?.staff_id;
  order.assigned_staff_name = st?.full_name || 'Staff';
  if (req.body?.set_assigned_status !== false) order.status = 'assigned';
  db.saveDatabase();
  res.json({ success: true, message: 'Staff assigned.', order });
});

adminEnrolmentsRouter.post('/:id/checklist', (req, res) => {
  const order = (db.data.enrolment_orders || []).find((o: any) => o.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, message: 'Not found' });
  order.document_review_checklist = req.body?.checklist || {};
  db.saveDatabase();
  res.json({ success: true, message: 'Checklist saved.', order });
});

adminEnrolmentsRouter.post('/:id/review-info', (req: any, res) => {
  const order = (db.data.enrolment_orders || []).find((o: any) => o.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, message: 'Not found' });
  const d = req.body?.decision;
  let refund = null;
  if (d === 'reject') refund = performSingleAtomicManualRefund(order, req.user.email, req.body?.remarks || 'Rejected');
  else if (d === 'request_more') order.status = 'query_required';
  else order.status = req.body?.next_status || 'processing';
  db.saveDatabase();
  res.json({ success: true, message: 'Review decision applied.', order, refund });
});

adminEnrolmentsRouter.post('/:id/retry-result', (req, res) => {
  const order = (db.data.enrolment_orders || []).find((o: any) => o.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, message: 'Not found' });
  res.json({ success: true, message: 'Result retrieval checked.', order });
});

adminEnrolmentsRouter.post('/:id/result-document', (req: any, res) => {
  const order = (db.data.enrolment_orders || []).find((o: any) => o.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, message: 'Not found' });
  const file = resolveFileAttachment(req);
  if (!file) return res.status(400).json({ success: false, message: 'Result file required' });
  const doc = saveIdentityUpload(order.user_id, 'official_result', order.service_key, file, 'enrolments');
  order.has_result_document = true;
  order.result_document_id = doc.id;
  order.result_document = doc;
  order.status = 'completed';
  order.result_availability_state = 'ready';
  db.saveDatabase();
  res.json({ success: true, message: 'Result document uploaded.', order });
});

// ============================================================================
// 3. ADDITIONAL & CLEARANCE SERVICES (/api/additional-services & /api/admin/additional-services)
// ============================================================================
export const additionalServicesRouter = Router();
export const adminAdditionalServicesRouter = Router();

additionalServicesRouter.get('/catalog', (_req, res) => {
  const cat = buildAdditionalServiceCatalog();
  res.json({ success: true, services: cat.services, count: cat.services.length, unverified_services: cat.unverified_services });
});

additionalServicesRouter.use(requireAuth);
additionalServicesRouter.get('/files/:id', (req, res) => serveProtectedIdentityFile(req, res, req.params.id));

additionalServicesRouter.post('/upload', (req: any, res) => {
  const file = resolveFileAttachment(req);
  if (!file) return res.status(400).json({ success: false, message: 'File required' });
  const meta = saveIdentityUpload(req.user.id, file.fields.doc_key || 'supporting', file.fields.service_key || 'ipe_clearance', file, 'additional-services');
  res.json({ success: true, message: 'Document uploaded.', document: meta });
});

additionalServicesRouter.post('/submit', async (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  const idempKey = String(req.headers['x-idempotency-key'] || b.idempotency_key || '').trim();
  if (idempKey) {
    const existing = (db.data.additional_service_orders || []).find((r: any) => r.user_id === req.user.id && r.idempotency_key === idempKey);
    if (existing) {
      return res.json({ success: true, message: 'Request already processed.', request: stripCustomerServiceOrder(existing), status: existing.status, idempotent_replay: true });
    }
  }
  if (!enforceIdentityTransactionPin(req, res, req.user, b.pin || b.transaction_pin, 'identity_modification')) return;

  const srv = findIdentityServiceByKey(db.data.identity_services || [], String(b.service_key || ''));
  if (!srv || srv.enabled === false) {
    return res.status(404).json({ success: false, message: 'Selected service is unavailable.' });
  }

  const skLower = String(srv.key || srv.service_key || '').toLowerCase();
  const assignedProvId = String(srv.provider || '2sureverify').toLowerCase().trim();
  const isManual = srv.fulfilment_mode === 'internal_manual' || assignedProvId === 'hambak_manual';

  if (!isManual) {
    const cap = getProviderServiceCapability(assignedProvId, srv, db.data);
    if (!cap.supported || !cap.configured) {
      return res.status(422).json({
        success: false,
        message: 'Selected service is currently unavailable on its assigned gateway.',
      });
    }
  }

  const rawFields = { ...(b.fields && typeof b.fields === 'object' ? b.fields : {}) };
  let amount = Number(srv.selling_price || 0);
  let wholesaleApplied = Number(srv.wholesale_cost || 0);

  // Provider-specific subtype validation & dynamic pricing for 2SureVerify vs clean payload for TheGreenDome
  if (!isManual && (skLower === 'nin_validation' || skLower === 'validation')) {
    if (assignedProvId === '2sureverify') {
      const st = String(rawFields.sub_type || b.sub_type || 'fast').trim().toLowerCase() || 'fast';
      const allowed = new Set<string>(TWOSUREVERIFY_VALIDATION_SUBTYPES.map((x) => x.key));
      if (!allowed.has(st)) {
        return res.status(422).json({ success: false, message: `Invalid NIN Validation sub_type '${st}'.` });
      }
      rawFields.sub_type = st;
      const storedPrices = srv.subtype_prices || db.data.settings?.validation_subtype_prices || {};
      const stWholesale = Number(storedPrices[st] ?? wholesaleApplied);
      if (wholesaleApplied > 0 && Math.abs(stWholesale - wholesaleApplied) >= 0.01) {
        amount = Math.max(amount, Math.round((amount + (stWholesale - wholesaleApplied)) * 100) / 100);
        wholesaleApplied = stWholesale;
      }
    } else if (assignedProvId === 'thegreendome') {
      delete rawFields.sub_type;
    }
  } else if (!isManual && skLower === 'ipe_clearance') {
    if (assignedProvId === '2sureverify') {
      const st = String(rawFields.sub_type || b.sub_type || 'normal').trim().toLowerCase() || 'normal';
      const allowed = new Set<string>(TWOSUREVERIFY_IPE_SUBTYPES.map((x) => x.key));
      if (!allowed.has(st)) {
        return res.status(422).json({ success: false, message: `Invalid IPE Clearance sub_type '${st}'.` });
      }
      rawFields.sub_type = st;
      rawFields.ticket_id = String(rawFields.ticket_id || rawFields.tracking_id || '').trim();
      const storedPrices = srv.subtype_prices || db.data.settings?.ipe_subtype_prices || {};
      const stWholesale = Number(storedPrices[st] ?? wholesaleApplied);
      if (wholesaleApplied > 0 && Math.abs(stWholesale - wholesaleApplied) >= 0.01) {
        amount = Math.max(amount, Math.round((amount + (stWholesale - wholesaleApplied)) * 100) / 100);
        wholesaleApplied = stWholesale;
      }
    } else if (assignedProvId === 'thegreendome') {
      delete rawFields.sub_type;
      rawFields.tracking_id = String(rawFields.tracking_id || rawFields.ticket_id || '').trim();
      delete rawFields.ticket_id;
    }
  }

  if (req.user.wallet_balance < amount) {
    return res.status(400).json({ success: false, message: `Insufficient wallet balance. Need ₦${amount.toLocaleString()}.` });
  }

  const ref = `ADD_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const debit = db.adjustBalance(req.user.id, -amount, 'additional_service', `${srv.name} (${ref})`, 'internal', { reference: ref, service_key: srv.key });

  const idVal = String(rawFields.ticket_id || rawFields.tracking_id || rawFields.nin || rawFields.bvn || '');
  const idTypeHint: 'NIN' | 'BVN' | 'TRACKING' =
    rawFields.bvn && !rawFields.nin ? 'BVN' : (rawFields.tracking_id || rawFields.ticket_id ? 'TRACKING' : 'NIN');
  const dispatch = await dispatchServiceOrder(srv, idTypeHint, idVal, rawFields);
  if (!dispatch.accepted) {
    const rfdRef = `RFD_${ref}`;
    const refund = db.adjustBalance(req.user.id, amount, 'service_refund', `Refund for failed ${srv.name}`, 'internal', { reference: rfdRef });
    return res.status(502).json({
      success: false,
      message: dispatch.error || 'Gateway error. Your wallet has been refunded automatically.',
      balance_after: refund.user.wallet_balance,
      refund_reference: rfdRef,
    });
  }

  const now = new Date().toISOString();
  const respData = (dispatch.provider_response && typeof dispatch.provider_response === 'object') ? dispatch.provider_response : {};
  const fullName = String(
    respData.name ||
    respData.full_name ||
    [respData.firstname || respData.first_name || '', respData.middlename || respData.middle_name || '', respData.surname || respData.last_name || '']
      .filter(Boolean)
      .join(' ')
  ).trim();

  const record: any = {
    id: `add_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    request_number: ref,
    reference: ref,
    idempotency_key: idempKey || null,
    user_id: req.user.id,
    service_key: srv.key,
    service_name: srv.name,
    applicant_name: rawFields.full_name || req.user.full_name,
    masked_identifier: maskIdValue(idVal),
    nin_bvn_masked: maskIdValue(idVal),
    submitted_fields: rawFields,
    supporting_documents: b.supporting_documents || [],
    customer_price: amount,
    wholesale_cost: wholesaleApplied,
    internal_fulfilment_cost: Number(srv.internal_fulfilment_cost ?? srv.wholesale_cost ?? 0),
    payment_reference: ref,
    provider_id: dispatch.provider_id,
    provider_reference: dispatch.provider_reference || null,
    provider_transaction_id: dispatch.provider_transaction_id || null,
    provider_tracking_id: dispatch.provider_tracking_id || null,
    provider_remarks: dispatch.provider_remarks || null,
    provider_response: dispatch.provider_response || null,
    raw_provider_response: dispatch.raw_provider_response || null,
    result_details: {
      ...(fullName ? { name: fullName } : {}),
      ...(respData.dob || respData.birthdate ? { dob: String(respData.dob || respData.birthdate) } : {}),
      ...(respData.bvn ? { bvn: String(respData.bvn) } : {}),
      ...(dispatch.provider_tracking_id ? { tracking_id: dispatch.provider_tracking_id } : {}),
      ...(dispatch.provider_remarks ? { reply: sanitizeCustomerError(dispatch.provider_remarks) } : {}),
    },
    fulfilment_mode: dispatch.mode,
    estimated_completion_text: srv.estimated_turnaround || '1 – 3 Business Days',
    sla_due_at: new Date(Date.now() + Number(srv.sla_hours || 72) * 3600000).toISOString(),
    status: dispatch.status,
    status_history: [{ id: `h_${Date.now()}`, previous_status: null, new_status: dispatch.status, actor_type: 'customer', actor_name: req.user.full_name, remarks: 'Submitted & paid', created_at: now }],
    created_at: now,
    updated_at: now,
  };

  if (dispatch.provider_response || dispatch.raw_provider_response) {
    extractAndSaveProviderDocument(record, {
      data: dispatch.provider_response,
      raw_response: dispatch.raw_provider_response,
    });
  }

  db.data.additional_service_orders!.unshift(record);
  db.saveDatabase();

  res.status(201).json({
    success: true,
    message: `${srv.name} submitted successfully.`,
    request: stripCustomerServiceOrder(record),
    pending: record.status !== 'completed',
    status: record.status,
    balance_after: debit.user.wallet_balance,
    newBalance: debit.user.wallet_balance,
    payment_reference: ref,
    provider_reference: record.provider_reference,
  });
});

additionalServicesRouter.post('/validation/batch', async (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  if (!b.consent) {
    return res.status(422).json({ success: false, message: 'Customer authorization consent is required.' });
  }
  if (!enforceIdentityTransactionPin(req, res, req.user, b.pin || b.transaction_pin, 'identity_modification')) return;

  const srv = findIdentityServiceByKey(db.data.identity_services || [], 'nin_validation');
  if (!srv || srv.enabled === false) {
    return res.status(404).json({ success: false, message: 'NIN Validation service is currently unavailable.' });
  }

  const assignedProvId = String(srv.provider || '2sureverify').toLowerCase().trim();
  const isManual = srv.fulfilment_mode === 'internal_manual' || assignedProvId === 'hambak_manual';
  if (!isManual) {
    const cap = getProviderServiceCapability(assignedProvId, srv, db.data);
    if (!cap.supported || !cap.configured) {
      return res.status(422).json({ success: false, message: 'NIN Validation gateway is currently unavailable.' });
    }
  }

  const rawTokens: string[] = [];
  if (Array.isArray(b.nins)) rawTokens.push(...b.nins.map((x: any) => String(x || '').trim()));
  const textInput = String(b.nins_text || b.nin_numbers || '').trim();
  if (textInput) rawTokens.push(...textInput.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean));

  const seen = new Set<string>();
  const validNins: string[] = [];
  let duplicatesIgnored = 0;
  const invalidTokens: string[] = [];
  for (const tok of rawTokens) {
    const digits = tok.replace(/\D/g, '');
    if (digits.length === 11 && /^[0-9\-\s]+$/.test(tok)) {
      if (seen.has(digits)) duplicatesIgnored++;
      else {
        seen.add(digits);
        validNins.push(digits);
      }
    } else if (invalidTokens.length < 25) {
      invalidTokens.push(tok.slice(0, 24));
    }
  }

  if (validNins.length === 0) {
    return res.status(422).json({ success: false, message: 'Please enter at least one valid 11-digit NIN.', invalid_tokens: invalidTokens });
  }
  if (validNins.length > 100) {
    return res.status(422).json({ success: false, message: 'Maximum of 100 unique 11-digit NINs allowed per batch.' });
  }

  let unitPrice = Number(srv.selling_price || 0);
  let wholesaleApplied = Number(srv.wholesale_cost || 0);
  let subType: string | undefined = undefined;

  if (assignedProvId === '2sureverify') {
    const candidateSubType = String(b.sub_type || 'fast').trim().toLowerCase() || 'fast';
    const allowedSubTypes = new Set<string>(TWOSUREVERIFY_VALIDATION_SUBTYPES.map((x) => x.key));
    if (!allowedSubTypes.has(candidateSubType)) {
      return res.status(422).json({ success: false, message: `Invalid 2SureVerify validation type '${candidateSubType}'.` });
    }
    subType = candidateSubType;
    const storedPrices = srv.subtype_prices || db.data.settings?.validation_subtype_prices || {};
    const stWholesale = Number(storedPrices[subType] ?? wholesaleApplied);
    if (wholesaleApplied > 0 && Math.abs(stWholesale - wholesaleApplied) >= 0.01) {
      unitPrice = Math.max(unitPrice, Math.round((unitPrice + (stWholesale - wholesaleApplied)) * 100) / 100);
      wholesaleApplied = stWholesale;
    }
  }

  const totalAmount = Number((unitPrice * validNins.length).toFixed(2));
  if (req.user.wallet_balance < totalAmount) {
    return res.status(400).json({ success: false, message: `Insufficient wallet balance. Need ₦${totalAmount.toLocaleString()}.` });
  }

  const idempKey = String(req.headers['x-idempotency-key'] || b.idempotency_key || b.batch_idempotency_key || '').trim();
  if (idempKey) {
    const existingBatch = (db.data.additional_service_orders || []).filter(
      (r: any) =>
        r.user_id === req.user.id &&
        (r.service_key === 'nin_validation' || r.service_key === 'validation') &&
        r.submitted_fields?.batch_idempotency_key === idempKey
    );
    if (existingBatch.length > 0) {
      return res.json({
        success: true,
        idempotent_replay: true,
        batch_id: existingBatch[0].submitted_fields?.batch_id || idempKey,
        submitted_count: existingBatch.length,
        duplicates_ignored: duplicatesIgnored,
        invalid_count: invalidTokens.length,
        unit_price: unitPrice,
        total_charged: Number((existingBatch.length * unitPrice).toFixed(2)),
        requests: existingBatch.map(stripCustomerServiceOrder),
        balance_after: req.user.wallet_balance,
        newBalance: req.user.wallet_balance,
      });
    }
  }

  const batchId = `VALBATCH_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const batchPayRef = `ADDBATCH_${Date.now()}`;
  let debit = db.adjustBalance(
    req.user.id,
    -totalAmount,
    'additional_service',
    `${srv.name} Batch (${validNins.length} NINs) [${batchId}]`,
    'internal',
    { reference: batchPayRef, batch_id: batchId, service_key: srv.key }
  );

  let completedCount = 0;
  let pendingCount = 0;
  let failedRefundedCount = 0;
  let refundedAmount = 0;
  const createdRecords: any[] = [];
  const now = new Date().toISOString();

  for (let i = 0; i < validNins.length; i++) {
    const nin = validNins[i];
    const ref = `ADD-VALB-${Date.now().toString().slice(-6)}-${String(i + 1).padStart(3, '0')}`;
    const itemFields: Record<string, any> = {
      nin,
      ...(subType ? { sub_type: subType } : {}),
      batch_id: batchId,
      batch_idempotency_key: idempKey || null,
    };
    const dispatch = await dispatchServiceOrder(srv, 'NIN', nin, itemFields);

    if (!dispatch.accepted) {
      const rfdRef = `RFD_${ref}`;
      debit = db.adjustBalance(req.user.id, unitPrice, 'service_refund', `Refund for failed NIN Validation (${maskIdValue(nin)})`, 'internal', { reference: rfdRef });
      failedRefundedCount++;
      refundedAmount += unitPrice;
      const failedRec = {
        id: `add_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
        request_number: ref,
        reference: ref,
        user_id: req.user.id,
        service_key: srv.key,
        service_name: srv.name,
        masked_identifier: maskIdValue(nin),
        submitted_fields: itemFields,
        customer_price: unitPrice,
        provider_id: dispatch.provider_id,
        provider_remarks: dispatch.error || 'Gateway submission failed; refunded automatically.',
        raw_provider_response: dispatch.raw_provider_response || null,
        result_details: { reply: dispatch.error || 'Gateway submission failed; refunded automatically.' },
        refund_reference: rfdRef,
        status: 'refunded',
        created_at: now,
        updated_at: now,
      };
      db.data.additional_service_orders!.unshift(failedRec);
      createdRecords.push(failedRec);
      continue;
    }

    const respData = (dispatch.provider_response && typeof dispatch.provider_response === 'object') ? dispatch.provider_response : {};
    const fullName = String(
      respData.name ||
      respData.full_name ||
      [respData.firstname || respData.first_name || '', respData.middlename || respData.middle_name || '', respData.surname || respData.last_name || '']
        .filter(Boolean)
        .join(' ')
    ).trim();

    const record: any = {
      id: `add_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
      request_number: ref,
      reference: ref,
      idempotency_key: idempKey ? `${idempKey}:${i + 1}` : null,
      user_id: req.user.id,
      service_key: srv.key,
      service_name: srv.name,
      applicant_name: req.user.full_name,
      masked_identifier: maskIdValue(nin),
      nin_bvn_masked: maskIdValue(nin),
      submitted_fields: itemFields,
      supporting_documents: [],
      customer_price: unitPrice,
      wholesale_cost: wholesaleApplied,
      payment_reference: `${batchPayRef}_${i + 1}`,
      provider_id: dispatch.provider_id,
      provider_reference: dispatch.provider_reference || nin,
      provider_transaction_id: dispatch.provider_transaction_id || null,
      provider_tracking_id: dispatch.provider_tracking_id || respData.tracking_id || null,
      provider_remarks: dispatch.provider_remarks || 'Submitted cleanly to upstream provider.',
      provider_response: dispatch.provider_response || null,
      raw_provider_response: dispatch.raw_provider_response || null,
      result_details: (dispatch.status === 'completed' || fullName || respData.dob || respData.birthdate || dispatch.provider_tracking_id)
        ? {
            ...(fullName ? { name: fullName } : {}),
            ...(respData.dob || respData.birthdate ? { dob: String(respData.dob || respData.birthdate) } : {}),
            ...(dispatch.provider_tracking_id ? { tracking_id: dispatch.provider_tracking_id } : {}),
            ...(dispatch.status === 'completed' && dispatch.provider_remarks ? { reply: sanitizeCustomerError(dispatch.provider_remarks) } : {}),
          }
        : {},
      fulfilment_mode: dispatch.mode,
      estimated_completion_text: srv.estimated_turnaround || '24 – 72 Hours',
      status: dispatch.status,
      created_at: now,
      updated_at: now,
    };
    extractAndSaveProviderDocument(record, {
      data: dispatch.provider_response,
      raw_response: dispatch.raw_provider_response,
    });
    db.data.additional_service_orders!.unshift(record);
    createdRecords.push(record);
    if (record.status === 'completed') completedCount++;
    else pendingCount++;
  }
  db.saveDatabase();

  res.status(201).json({
    success: true,
    message: (completedCount + pendingCount) > 0
      ? `Submitted ${completedCount + pendingCount} of ${validNins.length} NIN validation request(s).`
      : 'All submitted validation requests failed and were refunded.',
    batch_id: batchId,
    submitted_count: validNins.length,
    accepted_count: completedCount + pendingCount,
    completed_count: completedCount,
    pending_count: pendingCount,
    failed_refunded_count: failedRefundedCount,
    duplicates_ignored: duplicatesIgnored,
    invalid_count: invalidTokens.length,
    invalid_tokens: invalidTokens,
    unit_price: unitPrice,
    total_charged: totalAmount,
    refunded_amount: Number(refundedAmount.toFixed(2)),
    requests: createdRecords.map(stripCustomerServiceOrder),
    balance_after: debit.user.wallet_balance,
    newBalance: debit.user.wallet_balance,
  });
});

additionalServicesRouter.post('/batch', async (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  const requestedServiceKey = String(b.service_key || '').trim().toLowerCase();
  const canonicalKey = canonicalizeIdentityServiceKey(requestedServiceKey);
  if (!['ipe_clearance', 'personalization', 'personalization_2'].includes(canonicalKey)) {
    return res.status(422).json({
      success: false,
      message: 'Batch tracking submission is supported for IPE Clearance and NIN Personalisation services.',
    });
  }
  if (!b.consent) {
    return res.status(422).json({ success: false, message: 'Customer authorization consent is required.' });
  }
  if (!enforceIdentityTransactionPin(req, res, req.user, b.pin || b.transaction_pin, 'identity_modification')) return;

  const srv = findIdentityServiceByKey(db.data.identity_services || [], requestedServiceKey);
  if (!srv || srv.enabled === false) {
    return res.status(404).json({ success: false, message: 'Selected service is currently unavailable.' });
  }

  const assignedProvId = String(srv.provider || '2sureverify').toLowerCase().trim();
  const isManual = srv.fulfilment_mode === 'internal_manual' || assignedProvId === 'hambak_manual';
  if (!isManual) {
    const cap = getProviderServiceCapability(assignedProvId, srv, db.data);
    if (!cap.supported || !cap.configured) {
      return res.status(422).json({ success: false, message: 'Selected service gateway is currently unavailable.' });
    }
  }

  let unitPrice = Number(srv.selling_price || 0);
  let wholesaleApplied = Number(srv.wholesale_cost || 0);
  let subType: string | undefined = undefined;

  if (canonicalKey === 'ipe_clearance' && assignedProvId === '2sureverify') {
    const candidateSubType = String(b.sub_type || b.fields?.sub_type || 'normal').trim().toLowerCase() || 'normal';
    const allowedIpe = new Set<string>(TWOSUREVERIFY_IPE_SUBTYPES.map((x) => x.key));
    if (!allowedIpe.has(candidateSubType)) {
      return res.status(422).json({ success: false, message: 'Invalid IPE clearance category selected.' });
    }
    subType = candidateSubType;
    const storedPrices = srv.subtype_prices || db.data.settings?.ipe_subtype_prices || {};
    const stWholesale = Number(storedPrices[subType] ?? wholesaleApplied);
    if (wholesaleApplied > 0 && Math.abs(stWholesale - wholesaleApplied) >= 0.01) {
      unitPrice = Math.max(unitPrice, Math.round((unitPrice + (stWholesale - wholesaleApplied)) * 100) / 100);
      wholesaleApplied = stWholesale;
    }
  }

  const slipType = String(b.type || b.fields?.type || 'info').trim().toLowerCase() || 'info';
  if (canonicalKey === 'personalization_2' && assignedProvId === '2sureverify' && !['info', 'standard', 'premium'].includes(slipType)) {
    return res.status(422).json({ success: false, message: 'Invalid personalisation slip type selected.' });
  }

  const rawTokens: string[] = [];
  for (const k of ['tracking_ids', 'ticket_ids', 'ids']) {
    if (Array.isArray(b[k])) rawTokens.push(...b[k].map((x: any) => String(x || '').trim()));
  }
  for (const src of [b.tracking_ids_text, b.ticket_ids_text, b.tracking_id, b.ticket_id, b.fields?.tracking_id, b.fields?.ticket_id]) {
    const s = String(src || '').trim();
    if (s) rawTokens.push(...s.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean));
  }

  const seen = new Set<string>();
  const validIds: string[] = [];
  let duplicatesIgnored = 0;
  const invalidTokens: string[] = [];
  for (const tok of rawTokens) {
    const clean = tok.replace(/\s+/g, '');
    if (!clean) continue;
    if (/^[A-Za-z0-9\-_]{1,20}$/.test(clean)) {
      const upper = clean.toUpperCase();
      if (seen.has(upper)) duplicatesIgnored++;
      else {
        seen.add(upper);
        validIds.push(upper);
      }
    } else if (invalidTokens.length < 25) {
      invalidTokens.push(tok.slice(0, 24));
    }
  }

  if (validIds.length === 0) {
    return res.status(422).json({
      success: false,
      message: 'Please enter at least one valid NIMC Tracking / Ticket ID (1–20 alphanumeric characters).',
      invalid_tokens: invalidTokens,
    });
  }
  if (validIds.length > 100) {
    return res.status(422).json({ success: false, message: 'Maximum of 100 unique tracking IDs allowed per batch.' });
  }

  const totalAmount = Number((unitPrice * validIds.length).toFixed(2));
  if (req.user.wallet_balance < totalAmount) {
    return res.status(400).json({ success: false, message: `Insufficient wallet balance. Need ₦${totalAmount.toLocaleString()}.` });
  }

  const aliases = resolveServiceAliasKeys(requestedServiceKey);
  const idempKey = String(req.headers['x-idempotency-key'] || b.idempotency_key || b.batch_idempotency_key || '').trim();
  if (idempKey) {
    const existingBatch = (db.data.additional_service_orders || []).filter(
      (r: any) => r.user_id === req.user.id && aliases.includes(String(r.service_key || '').toLowerCase()) && r.submitted_fields?.batch_idempotency_key === idempKey
    );
    if (existingBatch.length > 0) {
      return res.json({
        success: true,
        idempotent_replay: true,
        batch_id: existingBatch[0].submitted_fields?.batch_id || idempKey,
        service_key: srv.key,
        submitted_count: existingBatch.length,
        accepted_count: existingBatch.filter((r: any) => ['completed', 'processing', 'pending'].includes(r.status)).length,
        completed_count: existingBatch.filter((r: any) => r.status === 'completed').length,
        pending_count: existingBatch.filter((r: any) => ['processing', 'pending'].includes(r.status)).length,
        failed_count: existingBatch.filter((r: any) => r.status === 'failed').length,
        failed_refunded_count: existingBatch.filter((r: any) => r.status === 'refunded').length,
        duplicates_ignored: duplicatesIgnored,
        invalid_count: invalidTokens.length,
        unit_price: unitPrice,
        total_charged: Number((existingBatch.length * unitPrice).toFixed(2)),
        requests: existingBatch.map(stripCustomerServiceOrder),
        balance_after: req.user.wallet_balance,
        newBalance: req.user.wallet_balance,
      });
    }
  }

  const isRefundable = srv.is_refundable !== false;
  const prefix = canonicalKey === 'ipe_clearance' ? 'IPEB' : 'PRSB';
  const batchId = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const batchPayRef = `ADDBATCH_${Date.now()}`;
  let debit = db.adjustBalance(
    req.user.id,
    -totalAmount,
    'additional_service',
    `${srv.name} Batch (${validIds.length} Tracking IDs) [${batchId}]`,
    'internal',
    { reference: batchPayRef, batch_id: batchId, service_key: srv.key }
  );

  let completedCount = 0;
  let pendingCount = 0;
  let failedCount = 0;
  let failedRefundedCount = 0;
  let refundedAmount = 0;
  const createdRecords: any[] = [];
  const now = new Date().toISOString();

  for (let i = 0; i < validIds.length; i++) {
    const trkId = validIds[i];
    const ref = `ADD-${prefix}-${Date.now().toString().slice(-6)}-${String(i + 1).padStart(3, '0')}`;
    const itemFields: Record<string, any> = {
      batch_id: batchId,
      batch_index: i + 1,
      batch_size: validIds.length,
      batch_idempotency_key: idempKey || null,
      ...(canonicalKey === 'ipe_clearance'
        ? (assignedProvId === '2sureverify'
            ? { ticket_id: trkId, tracking_id: trkId, sub_type: subType || 'normal' }
            : { tracking_id: trkId })
        : canonicalKey === 'personalization_2' && assignedProvId === '2sureverify'
        ? { tracking_id: trkId, type: slipType }
        : { tracking_id: trkId }),
    };

    const dispatch = await dispatchServiceOrder(srv, 'TRACKING', trkId, itemFields);
    if (!dispatch.accepted) {
      const rfdRef = `RFD_${ref}`;
      debit = db.adjustBalance(
        req.user.id,
        unitPrice,
        'service_refund',
        `Refund for failed ${srv.name} (${maskIdValue(trkId)})`,
        'internal',
        { reference: rfdRef }
      );
      failedRefundedCount++;
      refundedAmount += unitPrice;
      const failedRec = {
        id: `add_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
        request_number: ref,
        reference: ref,
        user_id: req.user.id,
        service_key: srv.key,
        service_name: srv.name,
        masked_identifier: maskIdValue(trkId),
        submitted_fields: itemFields,
        customer_price: unitPrice,
        is_refundable: isRefundable,
        provider_id: dispatch.provider_id,
        provider_remarks: dispatch.error || 'Gateway submission failed; refunded automatically.',
        raw_provider_response: dispatch.raw_provider_response || null,
        refund_reference: rfdRef,
        status: 'refunded',
        created_at: now,
        updated_at: now,
      };
      db.data.additional_service_orders!.unshift(failedRec);
      createdRecords.push(failedRec);
      continue;
    }

    const record: any = {
      id: `add_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
      request_number: ref,
      reference: ref,
      idempotency_key: idempKey ? `${idempKey}:${i + 1}` : null,
      user_id: req.user.id,
      service_key: srv.key,
      service_name: srv.name,
      applicant_name: req.user.full_name,
      masked_identifier: maskIdValue(trkId),
      nin_bvn_masked: maskIdValue(trkId),
      submitted_fields: itemFields,
      supporting_documents: [],
      customer_price: unitPrice,
      wholesale_cost: wholesaleApplied,
      is_refundable: isRefundable,
      payment_reference: `${batchPayRef}_${i + 1}`,
      provider_id: dispatch.provider_id,
      provider_reference: dispatch.provider_reference || trkId,
      provider_transaction_id: dispatch.provider_transaction_id || null,
      provider_tracking_id: dispatch.provider_tracking_id || trkId,
      provider_remarks: dispatch.provider_remarks || 'Submitted cleanly to upstream provider.',
      provider_response: dispatch.provider_response || null,
      raw_provider_response: dispatch.raw_provider_response || null,
      fulfilment_mode: dispatch.mode,
      estimated_completion_text: srv.estimated_turnaround || '24 – 72 Hours',
      status: dispatch.status,
      created_at: now,
      updated_at: now,
    };
    extractAndSaveProviderDocument(record, {
      data: dispatch.provider_response,
      raw_response: dispatch.raw_provider_response,
    });
    db.data.additional_service_orders!.unshift(record);
    createdRecords.push(record);
    if (record.status === 'completed') completedCount++;
    else pendingCount++;
  }
  db.saveDatabase();

  const acceptedCount = completedCount + pendingCount;
  res.status(201).json({
    success: true,
    message: acceptedCount > 0
      ? `Submitted ${acceptedCount} of ${validIds.length} ${srv.name} request(s).`
      : 'All submitted requests failed before acceptance and were refunded.',
    batch_id: batchId,
    service_key: srv.key,
    submitted_count: validIds.length,
    accepted_count: acceptedCount,
    completed_count: completedCount,
    pending_count: pendingCount,
    failed_count: failedCount,
    failed_refunded_count: failedRefundedCount,
    duplicates_ignored: duplicatesIgnored,
    invalid_count: invalidTokens.length,
    invalid_tokens: invalidTokens,
    unit_price: unitPrice,
    total_charged: totalAmount,
    refunded_amount: Number(refundedAmount.toFixed(2)),
    requests: createdRecords.map(stripCustomerServiceOrder),
    balance_after: debit.user.wallet_balance,
    newBalance: debit.user.wallet_balance,
  });
});

additionalServicesRouter.post('/validation/check-nin', async (req: any, res) => {
  const ninDigits = String(req.body?.nin || '').replace(/\D/g, '');
  if (ninDigits.length !== 11) {
    return res.status(422).json({ success: false, message: 'Please enter a valid 11-digit NIN to check result.' });
  }
  const existing = (db.data.additional_service_orders || []).find(
    (r: any) =>
      r.user_id === req.user.id &&
      (r.service_key === 'nin_validation' || r.service_key === 'validation') &&
      (
        String(r.submitted_fields?.nin || '') === ninDigits ||
        (!r.submitted_fields?.nin && r.masked_identifier === maskIdValue(ninDigits))
      )
  );
  if (existing) {
    const outcome = await pollUpstreamOrderRecord(existing, req.user.email);
    return res.json({
      success: true,
      found: true,
      message: outcome.message,
      request: stripCustomerServiceOrder(existing),
      lookup: {
        nin: ninDigits,
        status: existing.status,
        sent_at: existing.created_at,
        name: existing.result_details?.name || null,
        dob: existing.result_details?.dob || null,
        tracking_id: existing.provider_tracking_id || existing.result_details?.tracking_id || null,
        reply: existing.result_details?.reply || existing.provider_remarks || null,
      },
    });
  }
  const valSrv = findIdentityServiceByKey(db.data.identity_services || [], 'nin_validation');
  const activeValProv = String(valSrv?.provider || '2sureverify').toLowerCase();
  const isAdminUser = isConsoleRole(req.user?.role);
  const gdCfg = (isAdminUser || activeValProv === 'thegreendome')
    ? (db.data.provider_configs || []).find((p: any) => p.id === 'thegreendome')
    : null;
  if (gdCfg && gdCfg.is_active && String(gdCfg.api_key || '').trim()) {
    try {
      const gdAdapter = verificationManager.getProvider('thegreendome');
      const gdRes = await gdAdapter.checkStatus(ninDigits, 'nin_validation');
      if (!gdRes.upstream_unavailable) {
        const d = gdRes.data && typeof gdRes.data === 'object' ? gdRes.data : {};
        const name = String(d.name || d.full_name || d.fullname || [d.firstname || d.first_name || '', d.middlename || d.middle_name || '', d.surname || d.last_name || ''].filter(Boolean).join(' ')).trim();
        const dob = String(d.dob || d.birthdate || d.date_of_birth || '').trim();
        const trackingId = String(d.tracking_id || d.trackingId || d.nimc_tracking_id || '').trim();
        const reply = String(d.reply || d.remarks || d.remark || gdRes.message || '').trim();
        const found = Boolean(gdRes.success || trackingId || name);
        return res.json({
          success: true,
          found,
          message: reply ? sanitizeCustomerError(reply) : 'Validation check completed.',
          request: null,
          lookup: {
            nin: ninDigits,
            status: gdRes.success ? 'completed' : gdRes.pending ? 'pending' : 'not_found',
            sent_at: d.created_at || null,
            name: name || null,
            dob: dob || null,
            tracking_id: trackingId || null,
            reply: reply ? sanitizeCustomerError(reply) : null,
          },
        });
      }
    } catch {
      // Fall through to not_found response below
    }
  }
  return res.json({
    success: true,
    found: false,
    message: 'No previous validation submission found for this NIN in your ledger.',
    request: null,
    lookup: {
      nin: ninDigits,
      status: 'not_found',
      sent_at: null,
      name: null,
      dob: null,
      tracking_id: null,
      reply: 'No previous validation submission found for this NIN in your history.',
    },
  });
});

additionalServicesRouter.get('/history', (req: any, res) => {
  let list = (db.data.additional_service_orders || []).filter((r: any) => r.user_id === req.user.id);
  if (req.query.status && req.query.status !== 'all') list = list.filter((r: any) => r.status === req.query.status);
  if (req.query.service_key && req.query.service_key !== 'all') {
    const aliases = resolveServiceAliasKeys(String(req.query.service_key));
    list = list.filter((r: any) => aliases.includes(String(r.service_key || '').toLowerCase()));
  }
  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 200)));
  res.json({ success: true, count: list.length, requests: list.slice(0, limit).map(stripCustomerServiceOrder) });
});

additionalServicesRouter.get('/:id/status', (req: any, res) => {
  const isConsole = isConsoleRole(req.user.role);
  const r = (db.data.additional_service_orders || []).find((x: any) => x.id === req.params.id && (x.user_id === req.user.id || isConsole));
  if (!r) return res.status(404).json({ success: false, message: 'Request not found' });
  res.json({ success: true, request: isConsole ? r : stripCustomerServiceOrder(r) });
});

additionalServicesRouter.post('/:id/poll', async (req: any, res) => {
  const r = (db.data.additional_service_orders || []).find((x: any) => x.id === req.params.id && x.user_id === req.user.id);
  if (!r) return res.status(404).json({ success: false, message: 'Request not found' });
  const outcome = await pollUpstreamOrderRecord(r, req.user.email);
  res.json({ success: true, message: outcome.message, updated: outcome.updated, request: stripCustomerServiceOrder(r), refund: outcome.refund });
});

additionalServicesRouter.post('/:id/submit-info', (req: any, res) => {
  const r = (db.data.additional_service_orders || []).find((x: any) => x.id === req.params.id && x.user_id === req.user.id);
  if (!r) return res.status(404).json({ success: false, message: 'Request not found' });
  const docIdsMap = req.body?.document_ids && typeof req.body.document_ids === 'object' ? req.body.document_ids : {};
  const attachedDocs = Object.entries(docIdsMap)
    .map(([docKey, docId]) => {
      const found = (db.data.identity_documents || []).find((d: any) => d.id === docId);
      return found ? { ...found, doc_key: docKey } : null;
    })
    .filter(Boolean);
  if (!Array.isArray(r.additional_info_history)) r.additional_info_history = [];
  r.additional_info_history.unshift({
    id: `info_${Date.now()}`,
    note: req.body?.note || '',
    documents: attachedDocs,
    submitted_at: new Date().toISOString(),
  });
  if (attachedDocs.length > 0) {
    r.supporting_documents = [...(r.supporting_documents || []), ...attachedDocs];
  }
  r.query_review_status = 'submitted_for_admin_review';
  r.status = 'under_review';
  r.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, message: 'Additional info submitted.', review_state: 'submitted_for_admin_review', request: stripCustomerServiceOrder(r) });
});

// Admin Additional Services
adminAdditionalServicesRouter.use(requireConsole);

adminAdditionalServicesRouter.get('/services', (_req, res) => {
  const cat = buildAdditionalServiceCatalog(true);
  res.json({ success: true, services: cat.services, unverified_services: cat.unverified_services });
});

adminAdditionalServicesRouter.put('/services/:key', (req, res) => {
  const srv = findIdentityServiceByKey(db.data.identity_services || [], req.params.key);
  if (!srv) return res.status(404).json({ success: false, message: 'Service not found' });
  const result = applyIdentitySubRouterServiceUpdate(srv, req.body || {});
  if (!result.ok) return res.status(422).json({ success: false, message: result.error });
  res.json({ success: true, message: 'Additional service config updated.', service: result.service });
});

adminAdditionalServicesRouter.post('/sync-catalog', (_req, res) => {
  res.json({ success: true, message: 'Additional services catalog synced.', updated_services: buildAdditionalServiceCatalog(true).services.length });
});

adminAdditionalServicesRouter.get('/staff', (_req, res) => {
  res.json({
    success: true,
    staff: (db.data.users || []).filter((u: any) => isConsoleRole(u.role)).map((u: any) => ({ id: u.id, full_name: u.full_name, email: u.email, role: u.role })),
  });
});

adminAdditionalServicesRouter.get('/', (req, res) => {
  const list = db.data.additional_service_orders || [];
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.max(1, Number(req.query.limit || 25));
  res.json({
    success: true,
    requests: list.slice((page - 1) * limit, page * limit),
    pagination: { total: list.length, page, limit, total_pages: Math.max(1, Math.ceil(list.length / limit)) },
    stats: {
      total_all: list.length,
      pending_count: list.filter((r: any) => r.status === 'pending').length,
      processing_count: list.filter((r: any) => r.status === 'processing' || r.status === 'under_review').length,
      query_count: list.filter((r: any) => r.status === 'query_required').length,
      completed_count: list.filter((r: any) => r.status === 'completed').length,
      failed_count: list.filter((r: any) => r.status === 'failed' || r.status === 'rejected').length,
      refunded_count: list.filter((r: any) => r.status === 'refunded').length,
      total_revenue: list.reduce((a: number, r: any) => a + Number(r.customer_price || 0), 0),
      total_provider_cost: list.reduce((a: number, r: any) => a + Number(r.wholesale_cost || 0), 0),
      total_margin: list.reduce((a: number, r: any) => a + (Number(r.customer_price || 0) - Number(r.wholesale_cost || 0)), 0),
    },
  });
});

adminAdditionalServicesRouter.get('/:id', (req, res) => {
  const r = (db.data.additional_service_orders || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  res.json({ success: true, request: r });
});

adminAdditionalServicesRouter.post('/:id/poll', async (req: any, res) => {
  const r = (db.data.additional_service_orders || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  const outcome = await pollUpstreamOrderRecord(r, req.user?.email || 'admin');
  res.json({ success: true, message: outcome.message, updated: outcome.updated, request: r, refund: outcome.refund });
});

adminAdditionalServicesRouter.post('/:id/update', (req: any, res) => {
  const r = (db.data.additional_service_orders || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  const b = req.body || {};
  r.status = b.status || r.status;
  if (b.provider_remarks !== undefined) r.provider_remarks = b.provider_remarks;
  if (b.admin_notes !== undefined) r.admin_notes = b.admin_notes;
  let refund = null;
  if (b.trigger_refund && !r.refund_reference) {
    refund = performSingleAtomicManualRefund(r, req.user.email, b.admin_notes || 'Admin refund');
  }
  r.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, message: 'Updated.', request: r, refund });
});

adminAdditionalServicesRouter.post('/:id/assign', (req, res) => {
  const r = (db.data.additional_service_orders || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  const st = db.findUserById(req.body?.staff_id);
  r.assigned_to = st?.id || req.body?.staff_id;
  r.assigned_staff_name = st?.full_name || 'Staff';
  if (req.body?.set_assigned_status !== false) r.status = 'assigned';
  db.saveDatabase();
  res.json({ success: true, message: 'Assigned.', request: r });
});

adminAdditionalServicesRouter.post('/:id/checklist', (req, res) => {
  const r = (db.data.additional_service_orders || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  r.document_review_checklist = req.body?.checklist || {};
  db.saveDatabase();
  res.json({ success: true, message: 'Checklist saved.', request: r });
});

adminAdditionalServicesRouter.post('/:id/review-info', (req: any, res) => {
  const r = (db.data.additional_service_orders || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  const d = req.body?.decision;
  let refund = null;
  if (d === 'reject') refund = performSingleAtomicManualRefund(r, req.user.email, req.body?.remarks || 'Rejected');
  else if (d === 'request_more') r.status = 'query_required';
  else r.status = req.body?.next_status || 'processing';
  db.saveDatabase();
  res.json({ success: true, message: 'Info review applied.', request: r, refund });
});

adminAdditionalServicesRouter.post('/:id/retry-result', (req, res) => {
  const r = (db.data.additional_service_orders || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  res.json({ success: true, message: 'Checked.', request: r });
});

adminAdditionalServicesRouter.post('/:id/result-document', (req: any, res) => {
  const r = (db.data.additional_service_orders || []).find((x: any) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Not found' });
  const file = resolveFileAttachment(req);
  if (!file) return res.status(400).json({ success: false, message: 'Result file required' });
  const doc = saveIdentityUpload(r.user_id, 'official_result', r.service_key, file, 'additional-services');
  r.has_result_document = true;
  r.result_document_id = doc.id;
  r.result_document = doc;
  r.status = 'completed';
  r.result_availability_state = 'ready';
  db.saveDatabase();
  res.json({ success: true, message: 'Result document uploaded.', request: r });
});

// ============================================================================
// 4. NECO NCEE REGISTRATION & ADMIN DESK (/api/neco & /api/admin/neco)
// ============================================================================
export const necoRouter = Router();
export const adminNecoRouter = Router();

function normalizeNecoSession(s: any) {
  return {
    id: s.id,
    session_code: s.session_code,
    exam_year: Number(s.exam_year || 2026),
    title: s.title,
    age_cutoff_date: s.age_cutoff_date || null,
    registration_opens_at: s.registration_opens_at || s.registration_start_date || null,
    registration_closes_at: s.registration_closes_at || s.registration_end_date || null,
    late_registration_closes_at: s.late_registration_closes_at || null,
    exam_date: s.exam_date || null,
    official_neco_fee: Number(s.official_neco_fee ?? 4800),
    individual_selling_price: Number(s.individual_selling_price ?? s.hambak_individual_price ?? 8500),
    bulk_selling_price_per_candidate: Number(s.bulk_selling_price_per_candidate ?? s.hambak_bulk_unit_price ?? 7500),
    internal_fulfilment_cost_per_candidate: Number(s.internal_fulfilment_cost_per_candidate ?? s.internal_processing_cost ?? 5500),
    sla_hours: Number(s.sla_hours ?? 96),
    status: s.status || 'open',
    created_at: s.created_at || null,
    updated_at: s.updated_at || null,
  };
}

function normalizeUnityCollege(c: any) {
  const gp = String(c.gender_policy || 'coed').toLowerCase();
  const normGp = gp === 'boys' ? 'boys' : gp === 'girls' ? 'girls' : 'coed';
  return {
    id: c.id,
    college_code: c.college_code || '',
    name: c.name,
    geopolitical_zone: c.geopolitical_zone,
    state: c.state,
    gender_policy: normGp,
    is_active: c.is_active !== false ? 1 : 0,
  };
}

function normalizeExamCentre(c: any) {
  return {
    id: c.id,
    session_id: c.session_id,
    centre_code: c.centre_code,
    centre_name: c.centre_name,
    country: c.country || 'Nigeria',
    state: c.state,
    lga: c.lga,
    max_capacity: c.max_capacity != null ? Number(c.max_capacity) : 250,
    hambak_committed_count: Number(c.hambak_committed_count || 0),
    portal_status: c.portal_status || 'open',
    is_active: c.is_active !== false ? 1 : 0,
  };
}

function recomputeBatchSummary(batchId: string) {
  const batch = (db.data.neco_batches || []).find((b: any) => b.id === batchId);
  if (!batch) return null;
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === batchId);
  batch.candidate_count = cands.length;
  batch.paid_candidate_count = cands.filter((c: any) => c.payment_status === 'paid').length;
  batch.completed_candidate_count = cands.filter((c: any) => c.application_status === 'completed').length;
  batch.failed_or_cancelled_count = cands.filter((c: any) => ['rejected', 'refunded', 'cancelled'].includes(c.application_status)).length;
  batch.total_amount = cands.reduce((a: number, c: any) => a + Number(c.unit_price || 0), 0);
  return batch;
}

function buildBatchKpi(batchId: string) {
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === batchId);
  const unmatched = (db.data.neco_documents || []).filter((d: any) => d.batch_id === batchId && d.doc_role === 'unmatched_passport');
  return {
    total_candidates: cands.length,
    valid_count: cands.filter((c: any) => c.validation_status === 'valid').length,
    needs_passport_count: cands.filter((c: any) => !c.passport_document_ref).length,
    invalid_count: cands.filter((c: any) => c.validation_status === 'invalid').length,
    completed_count: cands.filter((c: any) => c.application_status === 'completed').length,
    pending_count: cands.filter((c: any) => c.application_status === 'pending' || c.application_status === 'paid').length,
    processing_count: cands.filter((c: any) => c.application_status === 'processing' || c.application_status === 'under_review').length,
    query_required_count: cands.filter((c: any) => c.application_status === 'query_required').length,
    unmatched_passports_count: unmatched.length,
    duplicate_photo_warnings: 0,
    estimated_total_amount: cands.reduce((a: number, c: any) => a + Number(c.unit_price || 0), 0),
  };
}

function recordNecoNotification(userId: string, eventType: string, title: string, message: string, type = 'info') {
  if (!Array.isArray(db.data.neco_notifications)) db.data.neco_notifications = [];
  db.data.neco_notifications.unshift({
    id: `neco_n_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    user_id: userId,
    event_type: eventType,
    event_key: eventType,
    title,
    message,
    type,
    action_link: 'neco',
    is_read: false,
    created_at: new Date().toISOString(),
  });
}

// Public / Config NECO endpoints
necoRouter.get('/config', (req, res) => {
  ensureCommercialDefaults(db.data);
  const sessions = (db.data.neco_sessions || []).map(normalizeNecoSession);
  const openSess = sessions.find(s => s.status === 'open' || s.status === 'late_open') || sessions[0];
  let colleges = (db.data.neco_unity_colleges || []).map(normalizeUnityCollege);
  let centres = (db.data.neco_exam_centres || []).map(normalizeExamCentre);
  if (req.query.session_id) centres = centres.filter(c => c.session_id === req.query.session_id);
  if (req.query.state) centres = centres.filter(c => c.state.toLowerCase() === String(req.query.state).toLowerCase());

  const necoSrv = (db.data.identity_services || []).find((s: any) => s.key === 'neco_ncee_reg');
  res.json({
    success: true,
    services: necoSrv ? [{
      id: necoSrv.id || 'srv_neco_ncee_reg',
      service_key: 'neco_ncee_reg',
      name: necoSrv.name,
      description: necoSrv.description || '',
      selling_price: Number(openSess?.individual_selling_price ?? necoSrv.selling_price ?? 8500),
      fulfilment_mode: 'internal_manual',
      provider_id: 'hambak_manual',
      sla_hours: Number(openSess?.sla_hours ?? 96),
      is_active: necoSrv.enabled !== false,
    }] : [],
    sessions,
    unity_colleges: colleges,
    exam_centres: centres,
    pricing: {
      service_key: 'neco_ncee_reg',
      individual_price: Number(openSess?.individual_selling_price ?? 8500),
      currency: 'NGN',
      sla_target_hours: Number(openSess?.sla_hours ?? 96),
    },
    disclosures: {
      manual_processing: true,
      manual_notice: 'Processed end-to-end by HAMBAK MANUAL Examination Desk.',
      timeline_notice: 'Official NECO NCEE Photo Cards are released once candidate registration completes.',
    },
    fulfilment_policy: {
      fulfilment_mode: 'internal_manual',
      provider_id: 'hambak_manual',
      external_api_allowed: false,
      geopolitical_zones: ['NC', 'NE', 'NW', 'SE', 'SS', 'SW'],
    },
  });
});

necoRouter.get('/sessions', (req, res) => {
  ensureCommercialDefaults(db.data);
  let sessions = (db.data.neco_sessions || []).map(normalizeNecoSession);
  if (req.query.status) sessions = sessions.filter(s => s.status === req.query.status);
  res.json({ success: true, sessions });
});

necoRouter.use(requireAuth);

necoRouter.get('/template', (req, res) => {
  const csv = [
    'serial_no,surname,first_name,middle_name,gender,date_of_birth,nin,state_of_origin,lga_of_origin,primary_school_name,exam_centre_code,passport_filename',
    '1,ADEYEMI,ZAINAB,OMOLARA,F,2015-05-12,12345678901,Lagos,Ikeja,Lagos Model Primary School,LAG-IKJ-01,zainab.jpg',
  ].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="neco_ncee_bulk_template.csv"');
  res.send(csv);
});

necoRouter.post('/passport/upload', (req: any, res) => {
  const file = resolveFileAttachment(req, 'passport');
  if (!file) return res.status(400).json({ success: false, message: 'Passport file is required.' });
  const id = `np_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const ext = path.extname(file.originalName) || '.jpg';
  const stored = `${id}${ext}`;
  const fullPath = path.join(UPLOAD_DIR, stored);
  fs.writeFileSync(fullPath, file.buffer);
  const sha = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const doc = {
    id,
    document_ref: id,
    user_id: req.user.id,
    doc_role: 'passport',
    original_name: file.originalName,
    stored_name: stored,
    file_path: fullPath,
    mime_type: file.mimeType,
    file_size: file.buffer.length,
    width: 300,
    height: 360,
    sha256_hash: sha,
    file_url: `/api/neco/passport/${id}`,
    created_at: new Date().toISOString(),
  };
  db.data.neco_documents!.unshift(doc);
  db.saveDatabase();
  res.json({ success: true, message: 'Passport uploaded.', passport: doc });
});

necoRouter.get('/passport/:id', (req: any, res) => {
  const doc = (db.data.neco_documents || []).find((d: any) => d.id === req.params.id || d.document_ref === req.params.id);
  if (!doc) return res.status(404).json({ success: false, message: 'Passport not found' });
  if (!isConsoleRole(req.user.role) && doc.user_id !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Access denied' });
  }
  if (doc.file_path && fs.existsSync(doc.file_path)) {
    res.setHeader('Content-Type', doc.mime_type || 'image/jpeg');
    return fs.createReadStream(doc.file_path).pipe(res);
  }
  res.status(404).end();
});

// Individual NECO Applications
necoRouter.post('/applications/individual', (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  const idemp = String(req.headers['x-idempotency-key'] || b.idempotency_key || '').trim();
  if (idemp) {
    const dup = (db.data.neco_candidates || []).find((c: any) => c.user_id === req.user.id && c.idempotency_key === idemp);
    if (dup) return res.json({ success: true, message: 'Application retrieved.', application: dup, idempotent_replay: true });
  }
  const sess = (db.data.neco_sessions || []).find((s: any) => s.id === b.session_id) || db.data.neco_sessions?.[0];
  const nSess = sess ? normalizeNecoSession(sess) : null;
  const centre = (db.data.neco_exam_centres || []).find((c: any) => c.id === b.exam_centre_id);
  const ref = `NECO_IND_${Date.now()}_${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
  const now = new Date().toISOString();
  const isSubmit = b.mode === 'submit';

  const appObj = {
    id: `ncand_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    application_reference: ref,
    idempotency_key: idemp || null,
    batch_id: null,
    user_id: req.user.id,
    session_id: nSess?.id || b.session_id,
    session_code: nSess?.session_code,
    session_title: nSess?.title,
    exam_year: nSess?.exam_year,
    service_key: 'neco_ncee_reg',
    registration_type: 'individual',
    surname: String(b.surname || ''),
    first_name: String(b.first_name || ''),
    middle_name: b.middle_name || null,
    gender: b.gender === 'F' ? 'F' : 'M',
    date_of_birth: String(b.date_of_birth || ''),
    nin_masked: maskIdValue(b.nin),
    nin_last4: b.nin ? String(b.nin).slice(-4) : null,
    state_of_origin: String(b.state_of_origin || ''),
    lga_of_origin: String(b.lga_of_origin || ''),
    primary_school_name: b.primary_school_name || '',
    contact_address: b.contact_address || '',
    guardian_name: b.guardian_name || req.user.full_name,
    guardian_phone: b.guardian_phone || req.user.phone_number,
    guardian_email: b.guardian_email || req.user.email,
    disability_status: b.disability_status || 'None',
    exam_country: b.exam_country || 'Nigeria',
    exam_state: b.exam_state || centre?.state || '',
    exam_lga: b.exam_lga || centre?.lga || '',
    exam_centre_id: b.exam_centre_id || centre?.id || null,
    centre_name: centre?.centre_name || null,
    centre_code: centre?.centre_code || null,
    choice_nc_college_id: b.choice_nc_college_id || null,
    choice_ne_college_id: b.choice_ne_college_id || null,
    choice_nw_college_id: b.choice_nw_college_id || null,
    choice_se_college_id: b.choice_se_college_id || null,
    choice_ss_college_id: b.choice_ss_college_id || null,
    choice_sw_college_id: b.choice_sw_college_id || null,
    passport_document_ref: b.passport_document_ref || null,
    passport_url: b.passport_document_ref ? `/api/neco/passport/${b.passport_document_ref}` : null,
    declaration_accepted: Boolean(b.declaration_accepted),
    declaration_accepted_at: b.declaration_accepted ? now : null,
    fulfilment_mode: 'internal_manual',
    provider_id: 'hambak_manual',
    validation_status: b.surname && b.first_name ? 'valid' : 'draft',
    payment_status: 'unpaid',
    unit_price: Number(nSess?.individual_selling_price ?? 8500),
    internal_cost: Number(nSess?.internal_fulfilment_cost_per_candidate ?? 5500),
    application_status: isSubmit ? 'submitted' : 'draft',
    photocard_released: false,
    submitted_at: isSubmit ? now : null,
    created_at: now,
    updated_at: now,
  };
  db.data.neco_candidates!.unshift(appObj);
  db.saveDatabase();
  res.status(201).json({ success: true, message: isSubmit ? 'Application submitted for checkout.' : 'Draft saved.', application: appObj });
});

necoRouter.put('/applications/:idOrRef', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find(
    (x: any) => (x.id === req.params.idOrRef || x.application_reference === req.params.idOrRef) && x.user_id === req.user.id
  );
  if (!c) return res.status(404).json({ success: false, message: 'Application not found' });
  Object.assign(c, req.body || {}, { updated_at: new Date().toISOString() });
  db.saveDatabase();
  res.json({ success: true, message: 'Application updated.', application: c });
});

necoRouter.post('/applications/:idOrRef/submit', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find(
    (x: any) => (x.id === req.params.idOrRef || x.application_reference === req.params.idOrRef) && x.user_id === req.user.id
  );
  if (!c) return res.status(404).json({ success: false, message: 'Application not found' });
  const now = new Date().toISOString();
  Object.assign(c, req.body || {}, {
    validation_status: 'valid',
    application_status: c.payment_status === 'paid' ? c.application_status : 'submitted',
    submitted_at: c.submitted_at || now,
    updated_at: now,
  });
  db.saveDatabase();
  res.json({ success: true, message: 'Application ready for wallet payment.', application: c });
});

necoRouter.get('/applications', (req: any, res) => {
  let apps = (db.data.neco_candidates || []).filter((c: any) => c.user_id === req.user.id);
  if (req.query.registration_type) apps = apps.filter((c: any) => c.registration_type === req.query.registration_type);
  if (req.query.session_id) apps = apps.filter((c: any) => c.session_id === req.query.session_id);
  res.json({ success: true, total: apps.length, applications: apps });
});

necoRouter.get('/applications/:idOrRef', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find(
    (x: any) => (x.id === req.params.idOrRef || x.application_reference === req.params.idOrRef) && (x.user_id === req.user.id || isConsoleRole(req.user.role))
  );
  if (!c) return res.status(404).json({ success: false, message: 'Application not found' });
  const hist = (db.data.neco_status_history || []).filter((h: any) => h.target_id === c.id);
  res.json({ success: true, application: c, status_history: hist });
});

// Quote & Pay Individual NECO
necoRouter.get('/applications/:idOrRef/quote', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find(
    (x: any) => (x.id === req.params.idOrRef || x.application_reference === req.params.idOrRef) && x.user_id === req.user.id
  );
  if (!c) return res.status(404).json({ success: false, message: 'Application not found' });
  const centre = (db.data.neco_exam_centres || []).find((ec: any) => ec.id === c.exam_centre_id);
  const cap = centre?.max_capacity ?? 250;
  const committed = Number(centre?.hambak_committed_count || 0);
  const remaining = Math.max(0, cap - committed);
  const price = Number(c.unit_price || 8500);
  const bal = Number(req.user.wallet_balance || 0);
  const issues: string[] = [];
  if (c.payment_status === 'paid') issues.push('Application is already paid.');
  if (centre && remaining < 1) issues.push('Selected exam centre has no remaining slots.');

  res.json({
    success: true,
    quote: {
      registration_type: 'individual',
      candidate_id: c.id,
      application_reference: c.application_reference,
      session_id: c.session_id,
      session_title: c.session_title || 'NECO NCEE',
      payment_status: c.payment_status,
      application_status: c.application_status,
      candidate_count: 1,
      unit_price: price,
      total_amount: price,
      currency: 'NGN',
      wallet_balance: bal,
      wallet_status: req.user.status || 'active',
      has_sufficient_balance: bal >= price,
      shortfall: Math.max(0, price - bal),
      centre: centre ? {
        id: centre.id,
        centre_code: centre.centre_code,
        centre_name: centre.centre_name,
        remaining_slots: remaining,
        needed_slots: 1,
        available: remaining >= 1,
      } : null,
      eligible: issues.length === 0,
      can_pay: issues.length === 0 && bal >= price,
      issues,
      fulfilment_mode: 'internal_manual',
    },
  });
});

necoRouter.post('/applications/:idOrRef/pay', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find(
    (x: any) => (x.id === req.params.idOrRef || x.application_reference === req.params.idOrRef) && x.user_id === req.user.id
  );
  if (!c) return res.status(404).json({ success: false, message: 'Application not found' });
  const idemp = String(req.headers['x-idempotency-key'] || req.body?.idempotency_key || '').trim();
  if (c.payment_status === 'paid') {
    const existingPay = (db.data.neco_payments || []).find((p: any) => p.payment_reference === c.payment_reference);
    return res.json({ success: true, message: 'Payment already confirmed.', payment: existingPay, application: c, wallet_balance_after: req.user.wallet_balance, idempotent_replay: true });
  }
  if (!enforceIdentityTransactionPin(req, res, req.user, req.body?.transaction_pin ?? req.body?.pin, 'neco_ncee_registration')) return;

  const amount = Number(c.unit_price || 8500);
  if (req.user.wallet_balance < amount) {
    return res.status(400).json({ success: false, message: 'Insufficient wallet balance.' });
  }
  const payRef = `NECO_PAY_${Date.now()}_${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
  const debit = db.adjustBalance(req.user.id, -amount, 'neco_ncee', `NECO NCEE Registration (${c.application_reference})`, 'internal', { reference: payRef });
  const now = new Date().toISOString();

  // Reserve slot
  const centre = (db.data.neco_exam_centres || []).find((ec: any) => ec.id === c.exam_centre_id);
  if (centre) centre.hambak_committed_count = Number(centre.hambak_committed_count || 0) + 1;

  // Create/link single-candidate batch so HAMBAK MANUAL Desk & Admin NECO Queue sees it uniformly
  let batch = (db.data.neco_batches || []).find((b: any) => b.id === c.batch_id);
  if (!batch) {
    batch = {
      id: `nbatch_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      batch_reference: `NCEE-IND-${c.application_reference.slice(-6)}`,
      user_id: req.user.id,
      school_profile_id: null,
      session_id: c.session_id,
      session_code: c.session_code,
      session_title: c.session_title,
      exam_year: c.exam_year,
      service_key: 'neco_ncee_reg',
      registration_type: 'individual',
      batch_title: `Individual: ${c.surname} ${c.first_name}`.trim(),
      candidate_count: 1,
      paid_candidate_count: 1,
      completed_candidate_count: 0,
      failed_or_cancelled_count: 0,
      total_amount: amount,
      total_refunded: 0,
      total_internal_cost: Number(c.internal_cost || 5500),
      fulfilment_mode: 'internal_manual',
      provider_id: 'hambak_manual',
      sla_due_at: new Date(Date.now() + 96 * 3600000).toISOString(),
      payment_reference: payRef,
      status: 'pending',
      submitted_at: now,
      created_at: now,
      updated_at: now,
    };
    db.data.neco_batches!.unshift(batch);
    c.batch_id = batch.id;
  }

  c.payment_status = 'paid';
  c.payment_reference = payRef;
  c.paid_at = now;
  c.application_status = 'pending';
  c.updated_at = now;

  const payment = {
    id: `npay_${Date.now()}`,
    payment_reference: payRef,
    idempotency_key: idemp || null,
    user_id: req.user.id,
    registration_type: 'individual',
    batch_id: batch.id,
    batch_reference: batch.batch_reference,
    batch_title: batch.batch_title,
    batch_status: 'pending',
    source_batch_id: null,
    transaction_id: debit.transaction.id,
    candidate_count: 1,
    unit_price: amount,
    total_amount: amount,
    refunded_amount: 0,
    currency: 'NGN',
    status: 'successful',
    fulfilment_mode: 'internal_manual',
    paid_at: now,
    refunded_at: null,
    created_at: now,
  };
  db.data.neco_payments!.unshift(payment);
  recordNecoNotification(req.user.id, 'payment_confirmed', 'NECO Payment Confirmed', `Payment ${payRef} confirmed. Your application is queued at HAMBAK MANUAL Desk.`, 'success');
  db.saveDatabase();

  res.json({ success: true, message: 'NECO registration payment confirmed.', payment, application: c, wallet_balance_after: debit.user.wallet_balance });
});

necoRouter.post('/applications/:idOrRef/cancel', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find(
    (x: any) => (x.id === req.params.idOrRef || x.application_reference === req.params.idOrRef) && x.user_id === req.user.id
  );
  if (!c) return res.status(404).json({ success: false, message: 'Application not found' });
  if (c.refund_reference || c.payment_status === 'refunded') {
    return res.json({
      success: true,
      message: 'Already refunded.',
      cancellation: { candidate_id: c.id, application_reference: c.application_reference, payment_reference: c.payment_reference, refund_reference: c.refund_reference, refund_amount: 0, wallet_balance_after: req.user.wallet_balance, status: 'refunded', already_refunded: true, cancelled_at: c.cancelled_at },
      application: c,
    });
  }
  const now = new Date().toISOString();
  let rfdRef = '';
  let refundAmount = 0;
  let walletAfter = req.user.wallet_balance;

  if (c.payment_status === 'paid') {
    refundAmount = Number(c.unit_price || 0);
    rfdRef = `RFD_NECO_${Date.now()}`;
    const rfd = db.adjustBalance(req.user.id, refundAmount, 'service_refund', `NECO cancellation refund (${c.application_reference})`, 'internal', { reference: rfdRef });
    walletAfter = rfd.user.wallet_balance;
    const centre = (db.data.neco_exam_centres || []).find((ec: any) => ec.id === c.exam_centre_id);
    if (centre && Number(centre.hambak_committed_count || 0) > 0) centre.hambak_committed_count -= 1;
    const pay = (db.data.neco_payments || []).find((p: any) => p.payment_reference === c.payment_reference);
    if (pay) {
      pay.status = 'refunded';
      pay.refunded_amount = refundAmount;
      pay.refunded_at = now;
    }
  }
  c.payment_status = c.payment_status === 'paid' ? 'refunded' : c.payment_status;
  c.application_status = 'cancelled';
  c.refund_reference = rfdRef || null;
  c.refunded_at = rfdRef ? now : null;
  c.cancelled_at = now;
  c.cancellation_reason = req.body?.reason || 'Cancelled by applicant';
  if (c.batch_id) {
    const b = (db.data.neco_batches || []).find((x: any) => x.id === c.batch_id);
    if (b) { b.status = 'cancelled'; b.total_refunded = refundAmount; }
  }
  db.saveDatabase();

  res.json({
    success: true,
    message: 'Application cancelled and refunded.',
    cancellation: {
      candidate_id: c.id,
      application_reference: c.application_reference,
      payment_reference: c.payment_reference || '',
      refund_reference: rfdRef,
      refund_amount: refundAmount,
      slots_released: refundAmount > 0 ? 1 : 0,
      wallet_balance_after: walletAfter,
      status: 'refunded',
      already_refunded: false,
      cancelled_at: now,
    },
    application: c,
  });
});

// School Profile & Batches
necoRouter.get('/school-profile', (req: any, res) => {
  const sp = (db.data.neco_school_profiles || []).find((p: any) => p.user_id === req.user.id) || null;
  res.json({ success: true, school_profile: sp });
});

necoRouter.post('/school-profile', (req: any, res) => {
  const b = req.body || {};
  let sp = (db.data.neco_school_profiles || []).find((p: any) => p.user_id === req.user.id);
  const now = new Date().toISOString();
  if (!sp) {
    sp = { id: `nsp_${Date.now()}`, user_id: req.user.id, verification_status: 'verified', created_at: now };
    db.data.neco_school_profiles!.push(sp);
  }
  Object.assign(sp, b, { updated_at: now });
  db.saveDatabase();
  res.json({ success: true, message: 'School profile saved.', school_profile: sp });
});

necoRouter.get('/batches', (req: any, res) => {
  const batches = (db.data.neco_batches || []).filter((b: any) => b.user_id === req.user.id && b.registration_type === 'school_bulk');
  res.json({ success: true, batches });
});

necoRouter.post('/batches', (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  const sess = (db.data.neco_sessions || []).find((s: any) => s.id === b.session_id) || db.data.neco_sessions?.[0];
  const nSess = sess ? normalizeNecoSession(sess) : null;
  const now = new Date().toISOString();
  const batch = {
    id: `nbatch_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    batch_reference: `NCEE-BLK-${Date.now().toString().slice(-6)}`,
    user_id: req.user.id,
    school_profile_id: b.school_profile_id || '',
    session_id: nSess?.id || b.session_id,
    session_code: nSess?.session_code,
    session_title: nSess?.title,
    exam_year: nSess?.exam_year,
    service_key: 'neco_ncee_reg',
    registration_type: 'school_bulk',
    batch_title: b.batch_title || 'School Bulk NCEE Batch',
    candidate_count: 0,
    paid_candidate_count: 0,
    completed_candidate_count: 0,
    failed_or_cancelled_count: 0,
    total_amount: 0,
    total_refunded: 0,
    fulfilment_mode: 'internal_manual',
    provider_id: 'hambak_manual',
    status: 'draft',
    created_at: now,
    updated_at: now,
  };
  db.data.neco_batches!.unshift(batch);
  db.saveDatabase();
  res.status(201).json({ success: true, message: 'Bulk batch created.', batch, candidates: [] });
});

necoRouter.get('/batches/:idOrRef', (req: any, res) => {
  const batch = (db.data.neco_batches || []).find(
    (b: any) => (b.id === req.params.idOrRef || b.batch_reference === req.params.idOrRef) && (b.user_id === req.user.id || isConsoleRole(req.user.role))
  );
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === batch.id);
  res.json({ success: true, batch, kpi: buildBatchKpi(batch.id), candidates: cands, status_history: batch.status_history || [] });
});

necoRouter.put('/batches/:idOrRef', (req: any, res) => {
  const batch = (db.data.neco_batches || []).find((b: any) => (b.id === req.params.idOrRef || b.batch_reference === req.params.idOrRef) && b.user_id === req.user.id);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });
  batch.batch_title = req.body?.batch_title || batch.batch_title;
  batch.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, message: 'Batch updated.', batch });
});

necoRouter.delete('/batches/:idOrRef', (req: any, res) => {
  const batch = (db.data.neco_batches || []).find((b: any) => (b.id === req.params.idOrRef || b.batch_reference === req.params.idOrRef) && b.user_id === req.user.id);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });
  db.data.neco_batches = (db.data.neco_batches || []).filter((b: any) => b.id !== batch.id);
  db.data.neco_candidates = (db.data.neco_candidates || []).filter((c: any) => c.batch_id !== batch.id);
  db.saveDatabase();
  res.json({ success: true, message: 'Batch deleted.', deleted_batch_id: batch.id });
});

necoRouter.post('/batches/:idOrRef/candidates', (req: any, res) => {
  const batch = (db.data.neco_batches || []).find((b: any) => (b.id === req.params.idOrRef || b.batch_reference === req.params.idOrRef) && b.user_id === req.user.id);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });
  const sess = (db.data.neco_sessions || []).find((s: any) => s.id === batch.session_id);
  const unitPrice = sess ? normalizeNecoSession(sess).bulk_selling_price_per_candidate : 7500;
  const inputs = Array.isArray(req.body?.candidates) ? req.body.candidates : [req.body];
  const now = new Date().toISOString();
  const added: any[] = [];

  for (const inp of inputs) {
    if (!inp || (!inp.surname && !inp.first_name)) continue;
    const cand = {
      id: `ncand_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      application_reference: `NCEE_BLK_${Date.now().toString().slice(-6)}_${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
      batch_id: batch.id,
      user_id: req.user.id,
      session_id: batch.session_id,
      service_key: 'neco_ncee_reg',
      registration_type: 'school_bulk',
      row_number: (db.data.neco_candidates || []).filter((x: any) => x.batch_id === batch.id).length + 1,
      surname: String(inp.surname || ''),
      first_name: String(inp.first_name || ''),
      middle_name: inp.middle_name || null,
      gender: inp.gender === 'F' ? 'F' : 'M',
      date_of_birth: String(inp.date_of_birth || ''),
      state_of_origin: String(inp.state_of_origin || ''),
      lga_of_origin: String(inp.lga_of_origin || ''),
      exam_country: 'Nigeria',
      exam_state: String(inp.exam_state || ''),
      exam_lga: String(inp.exam_lga || ''),
      exam_centre_id: inp.exam_centre_id || null,
      passport_document_ref: inp.passport_document_ref || null,
      passport_url: inp.passport_document_ref ? `/api/neco/passport/${inp.passport_document_ref}` : null,
      fulfilment_mode: 'internal_manual',
      provider_id: 'hambak_manual',
      validation_status: inp.passport_document_ref ? 'valid' : 'needs_passport',
      payment_status: 'unpaid',
      unit_price: unitPrice,
      application_status: 'draft',
      created_at: now,
      updated_at: now,
    };
    db.data.neco_candidates!.push(cand);
    added.push(cand);
  }
  recomputeBatchSummary(batch.id);
  db.saveDatabase();
  res.status(201).json({ success: true, message: `${added.length} candidate(s) added.`, batch, kpi: buildBatchKpi(batch.id), added_candidates: added, added_count: added.length });
});

necoRouter.put('/batches/:idOrRef/candidates/:cid', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find((x: any) => (x.id === req.params.cid || x.application_reference === req.params.cid) && x.user_id === req.user.id);
  if (!c) return res.status(404).json({ success: false, message: 'Candidate not found' });
  Object.assign(c, req.body || {}, { updated_at: new Date().toISOString() });
  const batch = recomputeBatchSummary(c.batch_id);
  db.saveDatabase();
  res.json({ success: true, message: 'Candidate updated.', candidate: c, batch, kpi: buildBatchKpi(c.batch_id) });
});

necoRouter.delete('/batches/:idOrRef/candidates/:cid', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find((x: any) => (x.id === req.params.cid || x.application_reference === req.params.cid) && x.user_id === req.user.id);
  if (!c) return res.status(404).json({ success: false, message: 'Candidate not found' });
  const bId = c.batch_id;
  db.data.neco_candidates = (db.data.neco_candidates || []).filter((x: any) => x.id !== c.id);
  const batch = recomputeBatchSummary(bId);
  db.saveDatabase();
  res.json({ success: true, message: 'Candidate deleted.', deleted_candidate_id: c.id, batch, kpi: buildBatchKpi(bId) });
});

necoRouter.post('/batches/:idOrRef/import-excel', (req: any, res) => {
  const batch = (db.data.neco_batches || []).find((b: any) => (b.id === req.params.idOrRef || b.batch_reference === req.params.idOrRef) && b.user_id === req.user.id);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });
  const file = resolveFileAttachment(req);
  if (!file) return res.status(400).json({ success: false, message: 'CSV file required.' });
  const mode = (file.fields.mode || 'preview') as 'preview' | 'commit';
  const lines = file.buffer.toString('utf8').split(/\r?\n/).filter(l => l.trim() !== '');
  const header = (lines[0] || '').split(',').map(h => h.trim().toLowerCase());
  const rows: any[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map(v => v.trim());
    const obj: Record<string, string> = {};
    header.forEach((h, idx) => { obj[h] = cols[idx] || ''; });
    rows.push({
      excel_row_number: i + 1,
      serial_no: obj.serial_no || String(i),
      surname: obj.surname || '',
      first_name: obj.first_name || '',
      middle_name: obj.middle_name || '',
      gender: obj.gender === 'F' ? 'F' : 'M',
      date_of_birth: obj.date_of_birth || '',
      state_of_origin: obj.state_of_origin || '',
      lga_of_origin: obj.lga_of_origin || '',
      primary_school_name: obj.primary_school_name || '',
      exam_centre_code: obj.exam_centre_code || '',
      passport_filename: obj.passport_filename || '',
      validation_status: obj.surname && obj.first_name ? 'valid' : 'invalid',
      status: obj.surname && obj.first_name ? 'valid' : 'invalid',
      errors: obj.surname && obj.first_name ? [] : ['Missing surname or first_name'],
    });
  }
  if (mode === 'commit') {
    for (const r of rows) {
      if (r.status === 'valid') {
        db.data.neco_candidates!.push({
          id: `ncand_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          application_reference: `NCEE_IMP_${Date.now().toString().slice(-6)}_${Math.random().toString(36).slice(2, 4).toUpperCase()}`,
          batch_id: batch.id,
          user_id: req.user.id,
          session_id: batch.session_id,
          service_key: 'neco_ncee_reg',
          registration_type: 'school_bulk',
          ...r,
          payment_status: 'unpaid',
          unit_price: 7500,
          application_status: 'draft',
          created_at: new Date().toISOString(),
        });
      }
    }
    recomputeBatchSummary(batch.id);
    db.saveDatabase();
  }
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === batch.id);
  res.json({
    success: true,
    mode,
    format: 'csv',
    total_rows: rows.length,
    imported_count: mode === 'commit' ? rows.filter(r => r.status === 'valid').length : 0,
    valid_count: rows.filter(r => r.status === 'valid').length,
    invalid_count: rows.filter(r => r.status === 'invalid').length,
    rows,
    batch,
    kpi: buildBatchKpi(batch.id),
    candidates: cands,
  });
});

necoRouter.post('/batches/:idOrRef/passports/upload', (req: any, res) => {
  const batch = (db.data.neco_batches || []).find((b: any) => (b.id === req.params.idOrRef || b.batch_reference === req.params.idOrRef) && b.user_id === req.user.id);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });
  const parsed = Buffer.isBuffer(req.body) ? parseRawMultipart(req) : { fields: {}, files: [] };
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === batch.id);
  const results: any[] = [];
  for (const f of parsed.files) {
    const id = `np_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const stored = `${id}${path.extname(f.originalName) || '.jpg'}`;
    const fullPath = path.join(UPLOAD_DIR, stored);
    fs.writeFileSync(fullPath, f.buffer);
    const matchCand = cands.find((c: any) => !c.passport_document_ref);
    db.data.neco_documents!.unshift({
      id,
      document_ref: id,
      batch_id: batch.id,
      user_id: req.user.id,
      doc_role: matchCand ? 'passport' : 'unmatched_passport',
      original_name: f.originalName,
      stored_name: stored,
      file_path: fullPath,
      mime_type: f.mimeType,
      file_size: f.buffer.length,
      file_url: `/api/neco/passport/${id}`,
      created_at: new Date().toISOString(),
    });
    if (matchCand) {
      matchCand.passport_document_ref = id;
      matchCand.passport_url = `/api/neco/passport/${id}`;
      matchCand.validation_status = 'valid';
    }
    results.push({ original_name: f.originalName, document_id: id, status: matchCand ? 'matched' : 'unmatched', matched_candidate_id: matchCand?.id });
  }
  db.saveDatabase();
  const unmatched = (db.data.neco_documents || []).filter((d: any) => d.batch_id === batch.id && d.doc_role === 'unmatched_passport');
  res.json({
    success: true,
    uploaded_count: parsed.files.length,
    matched_count: results.filter(r => r.status === 'matched').length,
    unmatched_count: unmatched.length,
    rejected_count: 0,
    duplicate_warnings: [],
    results,
    unmatched_passports: unmatched,
    kpi: buildBatchKpi(batch.id),
    candidates: cands,
  });
});

necoRouter.get('/batches/:idOrRef/passports/unmatched', (req: any, res) => {
  const unmatched = (db.data.neco_documents || []).filter((d: any) => d.batch_id === req.params.idOrRef && d.doc_role === 'unmatched_passport');
  res.json({ success: true, batch_id: req.params.idOrRef, unmatched_passports: unmatched, total: unmatched.length });
});

necoRouter.post('/batches/:idOrRef/passports/assign', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find((x: any) => x.id === req.body?.candidate_id && x.user_id === req.user.id);
  const d = (db.data.neco_documents || []).find((x: any) => x.id === req.body?.document_id);
  if (!c || !d) return res.status(404).json({ success: false, message: 'Candidate or passport not found' });
  d.doc_role = 'passport';
  c.passport_document_ref = d.id;
  c.passport_url = d.file_url;
  c.validation_status = 'valid';
  db.saveDatabase();
  const unmatched = (db.data.neco_documents || []).filter((x: any) => x.batch_id === c.batch_id && x.doc_role === 'unmatched_passport');
  res.json({ success: true, message: 'Passport assigned.', candidate: c, unmatched_passports: unmatched, kpi: buildBatchKpi(c.batch_id) });
});

necoRouter.get('/candidates/:idOrRef/document', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find((x: any) => x.id === req.params.idOrRef || x.application_reference === req.params.idOrRef);
  if (!c) return res.status(404).json({ success: false, message: 'Candidate not found' });
  const pdf = createMinimalPdfBuffer('NECO NCEE Candidate Summary', [`Reference: ${c.application_reference}`, `Candidate: ${c.surname} ${c.first_name}`, `Status: ${c.application_status}`]);
  res.setHeader('Content-Type', 'application/pdf');
  res.send(pdf);
});

necoRouter.get('/batches/:idOrRef/report', (req: any, res) => {
  const batch = (db.data.neco_batches || []).find((b: any) => b.id === req.params.idOrRef || b.batch_reference === req.params.idOrRef);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === batch.id);
  if (req.query.format === 'csv') {
    const csv = ['row_number,application_reference,surname,first_name,gender,date_of_birth,payment_status,application_status',
      ...cands.map((c: any, idx: number) => `${idx + 1},${c.application_reference},${c.surname},${c.first_name},${c.gender},${c.date_of_birth},${c.payment_status},${c.application_status}`),
    ].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    return res.send(csv);
  }
  res.json({ success: true, school_profile: null, batch, summary: buildBatchKpi(batch.id), candidates: cands, generated_at: new Date().toISOString() });
});

necoRouter.post('/batches/:idOrRef/checkout-quote', (req: any, res) => {
  const batch = (db.data.neco_batches || []).find((b: any) => (b.id === req.params.idOrRef || b.batch_reference === req.params.idOrRef) && b.user_id === req.user.id);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });
  const all = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === batch.id);
  const reqIds: string[] | null = Array.isArray(req.body?.candidate_ids) ? req.body.candidate_ids : null;
  const selected = reqIds ? all.filter((c: any) => reqIds.includes(c.id)) : all;
  const eligible = selected.filter((c: any) => c.payment_status !== 'paid');
  const unitPrice = eligible[0]?.unit_price || 7500;
  const total = eligible.reduce((a: number, c: any) => a + Number(c.unit_price || unitPrice), 0);
  const bal = Number(req.user.wallet_balance || 0);
  res.json({
    success: true,
    quote: {
      registration_type: 'school_bulk',
      batch_id: batch.id,
      batch_reference: batch.batch_reference,
      batch_title: batch.batch_title,
      total_in_batch: all.length,
      selected_count: selected.length,
      eligible_count: eligible.length,
      eligible_candidate_ids: eligible.map((c: any) => c.id),
      ineligible_count: 0,
      ineligible_candidates: [],
      missing_candidate_ids: [],
      already_paid_candidate_ids: selected.filter((c: any) => c.payment_status === 'paid').map((c: any) => c.id),
      will_split_batch: eligible.length < all.length && eligible.length > 0,
      unit_price: unitPrice,
      total_amount: total,
      currency: 'NGN',
      wallet_balance: bal,
      wallet_status: req.user.status || 'active',
      has_sufficient_balance: bal >= total,
      shortfall: Math.max(0, total - bal),
      centres: [],
      all_centres_available: true,
      can_pay: eligible.length > 0 && bal >= total,
      fulfilment_mode: 'internal_manual',
    },
  });
});

necoRouter.post('/batches/:idOrRef/pay', (req: any, res) => {
  const batch = (db.data.neco_batches || []).find((b: any) => (b.id === req.params.idOrRef || b.batch_reference === req.params.idOrRef) && b.user_id === req.user.id);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });
  if (!enforceIdentityTransactionPin(req, res, req.user, req.body?.transaction_pin ?? req.body?.pin, 'neco_ncee_registration')) return;
  const all = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === batch.id);
  const reqIds: string[] | null = Array.isArray(req.body?.candidate_ids) ? req.body.candidate_ids : null;
  const toPay = (reqIds ? all.filter((c: any) => reqIds.includes(c.id)) : all).filter((c: any) => c.payment_status !== 'paid');
  const total = toPay.reduce((a: number, c: any) => a + Number(c.unit_price || 7500), 0);
  if (toPay.length === 0) return res.status(400).json({ success: false, message: 'No unpaid candidates selected.' });
  if (req.user.wallet_balance < total) return res.status(400).json({ success: false, message: 'Insufficient wallet balance.' });

  const payRef = `NECO_BLKPAY_${Date.now()}`;
  const debit = db.adjustBalance(req.user.id, -total, 'neco_ncee', `NECO Bulk Checkout (${batch.batch_reference})`, 'internal', { reference: payRef });
  const now = new Date().toISOString();
  for (const c of toPay) {
    c.payment_status = 'paid';
    c.payment_reference = payRef;
    c.paid_at = now;
    c.application_status = 'pending';
  }
  batch.payment_reference = payRef;
  batch.status = 'pending';
  batch.submitted_at = now;
  recomputeBatchSummary(batch.id);

  const payment = {
    id: `npay_${Date.now()}`,
    payment_reference: payRef,
    user_id: req.user.id,
    registration_type: 'school_bulk',
    batch_id: batch.id,
    batch_reference: batch.batch_reference,
    batch_title: batch.batch_title,
    batch_status: 'pending',
    source_batch_id: null,
    transaction_id: debit.transaction.id,
    candidate_count: toPay.length,
    total_amount: total,
    refunded_amount: 0,
    currency: 'NGN',
    status: 'successful',
    fulfilment_mode: 'internal_manual',
    paid_at: now,
    refunded_at: null,
    created_at: now,
  };
  db.data.neco_payments!.unshift(payment);
  db.saveDatabase();
  res.json({ success: true, message: 'Bulk batch payment confirmed.', payment, committed_batch: batch, source_batch: null, was_split: false, wallet_balance_after: debit.user.wallet_balance });
});

necoRouter.post('/batches/:idOrRef/cancel', (req: any, res) => {
  const batch = (db.data.neco_batches || []).find((b: any) => (b.id === req.params.idOrRef || b.batch_reference === req.params.idOrRef) && b.user_id === req.user.id);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });
  const now = new Date().toISOString();
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === batch.id);
  let refundAmt = 0;
  let rfdCount = 0;
  for (const c of cands) {
    if (c.payment_status === 'paid' && !c.refund_reference) {
      refundAmt += Number(c.unit_price || 0);
      rfdCount += 1;
      c.payment_status = 'refunded';
    }
    c.application_status = 'cancelled';
  }
  let rfdRef = '';
  let balAfter = req.user.wallet_balance;
  if (refundAmt > 0 && !batch.refund_reference) {
    rfdRef = `RFD_NBLK_${Date.now()}`;
    const r = db.adjustBalance(req.user.id, refundAmt, 'service_refund', `NECO Bulk Cancellation (${batch.batch_reference})`, 'internal', { reference: rfdRef });
    balAfter = r.user.wallet_balance;
    batch.refund_reference = rfdRef;
    batch.total_refunded = refundAmt;
  }
  batch.status = 'cancelled';
  batch.cancelled_at = now;
  db.saveDatabase();
  res.json({
    success: true,
    message: 'Batch cancelled.',
    cancellation: { batch_id: batch.id, batch_reference: batch.batch_reference, payment_reference: batch.payment_reference || '', refund_reference: rfdRef, refund_amount: refundAmt, candidates_refunded: rfdCount, slots_released: rfdCount, wallet_balance_after: balAfter, status: 'refunded', already_refunded: false, cancelled_at: now },
    batch,
  });
});

necoRouter.get('/payments', (req: any, res) => {
  const payments = (db.data.neco_payments || []).filter((p: any) => p.user_id === req.user.id).slice(0, Number(req.query.limit || 50));
  res.json({ success: true, payments });
});

necoRouter.get('/payments/:ref', (req: any, res) => {
  const p = (db.data.neco_payments || []).find((x: any) => x.payment_reference === req.params.ref && x.user_id === req.user.id);
  if (!p) return res.status(404).json({ success: false, message: 'Receipt not found' });
  res.json({ success: true, payment: p });
});

// Customer NECO Tracking & Photocard Downloads
necoRouter.get('/tracking/overview', (req: any, res) => {
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.user_id === req.user.id);
  const batches = (db.data.neco_batches || []).filter((b: any) => b.user_id === req.user.id && b.registration_type === 'school_bulk');
  const mapTrackingCand = (c: any) => ({
    id: c.id,
    application_reference: c.application_reference,
    batch_id: c.batch_id,
    batch_reference: c.batch_reference || null,
    row_number: c.row_number || 1,
    registration_type: c.registration_type,
    candidate_name: `${c.surname} ${c.first_name}`.trim(),
    surname: c.surname,
    first_name: c.first_name,
    middle_name: c.middle_name || null,
    gender: c.gender,
    date_of_birth: c.date_of_birth,
    exam_year: c.exam_year || 2026,
    session_title: c.session_title || 'NECO NCEE',
    exam_state: c.exam_state,
    exam_centre_code: c.centre_code || null,
    exam_centre_name: c.centre_name || null,
    payment_status: c.payment_status,
    payment_reference: c.payment_reference || null,
    paid_at: c.paid_at || null,
    unit_price: Number(c.unit_price || 0),
    application_status: c.application_status,
    neco_exam_number: c.neco_exam_number || null,
    clarification_note: c.clarification_note || null,
    cancellation_reason: c.cancellation_reason || null,
    refund_reference: c.refund_reference || null,
    submitted_at: c.submitted_at || null,
    updated_at: c.updated_at || null,
    completed_at: c.completed_at || null,
    latest_status_update: c.application_status,
    photocard_released: Boolean(c.photocard_released),
    document_version: c.result_document_ref ? 1 : null,
    document_mime_type: 'application/pdf',
    document_released_at: c.photocard_released ? (c.completed_at || c.updated_at) : null,
    photocard_download_url: c.photocard_released ? `/api/neco/candidates/${c.id}/photocard` : null,
    download_count: Number(c.download_count || 0),
    last_downloaded_at: c.last_downloaded_at || null,
  });

  const indApps = cands.filter((c: any) => c.registration_type === 'individual').map(mapTrackingCand);
  const schoolBatches = batches.map((b: any) => {
    const bc = cands.filter((c: any) => c.batch_id === b.id).map(mapTrackingCand);
    const total = bc.length || 1;
    const comp = bc.filter((c: any) => c.application_status === 'completed').length;
    return {
      ...b,
      totals: {
        total_registered: bc.length,
        paid_candidates: bc.filter((c: any) => c.payment_status === 'paid').length,
        unpaid_candidates: bc.filter((c: any) => c.payment_status !== 'paid').length,
        completed_candidates: comp,
        outstanding_candidates: bc.length - comp,
        in_progress_candidates: bc.filter((c: any) => ['pending', 'processing', 'under_review'].includes(c.application_status)).length,
        query_required_candidates: bc.filter((c: any) => c.application_status === 'query_required').length,
        rejected_cancelled_candidates: bc.filter((c: any) => ['rejected', 'cancelled', 'refunded'].includes(c.application_status)).length,
        released_photocards_count: bc.filter((c: any) => c.photocard_released).length,
        progress_percent: Math.round((comp / total) * 100),
        is_partially_completed: comp > 0 && comp < bc.length,
        is_fully_completed: bc.length > 0 && comp === bc.length,
        batch_completion_state: comp === bc.length && bc.length > 0 ? 'completed' : b.status,
      },
      report_json_url: `/api/neco/batches/${b.id}/report?format=json`,
      report_csv_url: `/api/neco/batches/${b.id}/report?format=csv`,
      photocards_zip_url: bc.some((c: any) => c.photocard_released) ? `/api/neco/batches/${b.id}/photocards-zip` : null,
      candidates: bc,
    };
  });

  res.json({
    success: true,
    summary: {
      total_candidates: cands.length,
      individual_count: indApps.length,
      school_batch_count: schoolBatches.length,
      paid_candidates: cands.filter((c: any) => c.payment_status === 'paid').length,
      in_progress_candidates: cands.filter((c: any) => ['pending', 'processing', 'under_review'].includes(c.application_status)).length,
      query_required_candidates: cands.filter((c: any) => c.application_status === 'query_required').length,
      completed_candidates: cands.filter((c: any) => c.application_status === 'completed').length,
      rejected_cancelled_candidates: cands.filter((c: any) => ['rejected', 'cancelled', 'refunded'].includes(c.application_status)).length,
      released_photocards_count: cands.filter((c: any) => c.photocard_released).length,
    },
    school_profile: (db.data.neco_school_profiles || []).find((p: any) => p.user_id === req.user.id) || null,
    individual_applications: indApps,
    school_batches: schoolBatches,
  });
});

necoRouter.get('/notifications', (req: any, res) => {
  const list = (db.data.neco_notifications || []).filter((n: any) => n.user_id === req.user.id).slice(0, Number(req.query.limit || 40));
  res.json({ success: true, notifications: list, count: list.length });
});

necoRouter.get('/candidates/:idOrRef/photocard', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find(
    (x: any) => (x.id === req.params.idOrRef || x.application_reference === req.params.idOrRef) && (x.user_id === req.user.id || isConsoleRole(req.user.role))
  );
  if (!c) return res.status(404).json({ success: false, message: 'Candidate not found' });
  if (!isConsoleRole(req.user.role) && !c.photocard_released) {
    return res.status(403).json({ success: false, message: 'Photo card has not been released yet.' });
  }
  c.download_count = Number(c.download_count || 0) + 1;
  c.last_downloaded_at = new Date().toISOString();
  db.saveDatabase();

  if (c.result_document_ref) {
    const doc = (db.data.neco_documents || []).find((d: any) => d.id === c.result_document_ref);
    if (doc?.file_path && fs.existsSync(doc.file_path) && (req.query?.format !== 'pdf' || doc.mime_type === 'application/pdf')) {
      const ext = path.extname(doc.original_name || '') || (doc.mime_type?.includes('png') ? '.png' : '.pdf');
      res.setHeader('Content-Type', doc.mime_type || 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="NECO_PhotoCard_${c.application_reference}${ext}"`);
      return fs.createReadStream(doc.file_path).pipe(res);
    }
  }
  const pdf = createMinimalPdfBuffer('NECO NCEE Official Photo Card', [
    `Reference: ${c.application_reference}`,
    `NECO Exam No: ${c.neco_exam_number || 'PENDING'}`,
    `Candidate: ${c.surname} ${c.first_name}`,
    `Centre: ${c.centre_name || c.exam_state}`,
  ]);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="NECO_PhotoCard_${c.application_reference}.pdf"`);
  res.send(pdf);
});

necoRouter.get('/batches/:idOrRef/photocards-zip', (req: any, res) => {
  const batch = (db.data.neco_batches || []).find((b: any) => (b.id === req.params.idOrRef || b.batch_reference === req.params.idOrRef) && (b.user_id === req.user.id || isConsoleRole(req.user.role)));
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === batch.id && (isConsoleRole(req.user.role) || c.photocard_released));
  const entries = (cands.length > 0 ? cands : [{ application_reference: batch.batch_reference, surname: 'Batch', first_name: 'Summary', neco_exam_number: 'N/A' }]).map((c: any) => ({
    name: `${c.application_reference}_photocard.pdf`,
    data: createMinimalPdfBuffer('NECO Photo Card', [`Ref: ${c.application_reference}`, `Name: ${c.surname} ${c.first_name}`, `Exam No: ${c.neco_exam_number || 'N/A'}`]),
  }));
  const zip = createZipBuffer(entries);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="NECO_PhotoCards_${batch.batch_reference}.zip"`);
  res.send(zip);
});

necoRouter.post('/photocards/download-zip', (req: any, res) => {
  const ids: string[] = Array.isArray(req.body?.candidate_ids) ? req.body.candidate_ids : [];
  const cands = (db.data.neco_candidates || []).filter((c: any) => ids.includes(c.id) && (c.user_id === req.user.id || isConsoleRole(req.user.role)));
  const entries = (cands.length > 0 ? cands : [{ application_reference: 'EMPTY', surname: 'Selection', first_name: 'None', neco_exam_number: '' }]).map((c: any) => ({
    name: `${c.application_reference}_photocard.pdf`,
    data: createMinimalPdfBuffer('NECO Photo Card', [`Ref: ${c.application_reference}`, `Name: ${c.surname} ${c.first_name}`]),
  }));
  const zip = createZipBuffer(entries);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="NECO_Selected_PhotoCards.zip"');
  res.send(zip);
});

// Admin NECO Management & Catalog Configuration
adminNecoRouter.use(requireConsole);

adminNecoRouter.get('/sessions', (_req, res) => {
  ensureCommercialDefaults(db.data);
  res.json({ success: true, sessions: (db.data.neco_sessions || []).map(normalizeNecoSession) });
});

adminNecoRouter.post('/sessions', (req, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  const now = new Date().toISOString();
  const sess = {
    id: `neco_sess_${Date.now()}`,
    session_code: b.session_code || `NCEE-${b.exam_year || 2026}`,
    exam_year: Number(b.exam_year || 2026),
    title: String(b.title || 'NECO NCEE Session'),
    age_cutoff_date: b.age_cutoff_date || null,
    registration_opens_at: b.registration_opens_at || null,
    registration_closes_at: b.registration_closes_at || null,
    late_registration_closes_at: b.late_registration_closes_at || null,
    exam_date: b.exam_date || null,
    official_neco_fee: Number(b.official_neco_fee ?? 4800),
    individual_selling_price: Number(b.individual_selling_price ?? 8500),
    bulk_selling_price_per_candidate: Number(b.bulk_selling_price_per_candidate ?? 7500),
    internal_fulfilment_cost_per_candidate: Number(b.internal_fulfilment_cost_per_candidate ?? 5500),
    sla_hours: Number(b.sla_hours ?? 96),
    status: b.status || 'open',
    created_at: now,
    updated_at: now,
  };
  db.data.neco_sessions!.unshift(sess);
  db.saveDatabase();
  res.status(201).json({ success: true, message: 'NECO session created.', session: normalizeNecoSession(sess) });
});

adminNecoRouter.put('/sessions/:id', (req, res) => {
  const s = (db.data.neco_sessions || []).find((x: any) => x.id === req.params.id);
  if (!s) return res.status(404).json({ success: false, message: 'Session not found' });
  Object.assign(s, req.body || {}, { updated_at: new Date().toISOString() });
  db.saveDatabase();
  res.json({ success: true, message: 'NECO session updated.', session: normalizeNecoSession(s) });
});

adminNecoRouter.get('/unity-colleges', (_req, res) => {
  ensureCommercialDefaults(db.data);
  res.json({ success: true, unity_colleges: (db.data.neco_unity_colleges || []).map(normalizeUnityCollege) });
});

adminNecoRouter.post('/unity-colleges', (req, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  let uc = b.id ? (db.data.neco_unity_colleges || []).find((x: any) => x.id === b.id) : null;
  if (uc) {
    Object.assign(uc, b);
  } else {
    uc = {
      id: `uc_${Date.now()}`,
      college_code: b.college_code || String(Math.floor(1000 + Math.random() * 8999)),
      name: String(b.name || 'Unity College'),
      geopolitical_zone: b.geopolitical_zone || 'NC',
      state: String(b.state || 'FCT'),
      gender_policy: b.gender_policy || 'coed',
      is_active: b.is_active !== false,
    };
    db.data.neco_unity_colleges!.unshift(uc);
  }
  db.saveDatabase();
  res.json({ success: true, message: 'Unity College saved.', unity_college: normalizeUnityCollege(uc) });
});

adminNecoRouter.get('/exam-centres', (req, res) => {
  ensureCommercialDefaults(db.data);
  let centres = (db.data.neco_exam_centres || []).map(normalizeExamCentre);
  if (req.query.session_id) centres = centres.filter(c => c.session_id === req.query.session_id);
  res.json({ success: true, exam_centres: centres });
});

adminNecoRouter.post('/exam-centres', (req, res) => {
  ensureCommercialDefaults(db.data);
  const b = req.body || {};
  let ctr = b.id ? (db.data.neco_exam_centres || []).find((x: any) => x.id === b.id) : null;
  if (ctr) {
    Object.assign(ctr, b);
  } else {
    ctr = {
      id: `ctr_${Date.now()}`,
      session_id: b.session_id || db.data.neco_sessions?.[0]?.id || 'neco_sess_2026',
      centre_code: String(b.centre_code || ''),
      centre_name: String(b.centre_name || ''),
      country: b.country || 'Nigeria',
      state: String(b.state || 'FCT'),
      lga: String(b.lga || ''),
      max_capacity: b.max_capacity != null ? Number(b.max_capacity) : 250,
      hambak_committed_count: 0,
      portal_status: b.portal_status || 'open',
      is_active: b.is_active !== false,
    };
    db.data.neco_exam_centres!.unshift(ctr);
  }
  db.saveDatabase();
  res.json({ success: true, message: 'Exam centre saved.', exam_centre: normalizeExamCentre(ctr) });
});

adminNecoRouter.get('/queue', (req, res) => {
  ensureCommercialDefaults(db.data);
  let batches = db.data.neco_batches || [];
  if (req.query.registration_type && req.query.registration_type !== 'all') {
    batches = batches.filter((b: any) => b.registration_type === req.query.registration_type);
  }
  if (req.query.status && req.query.status !== 'all') {
    batches = batches.filter((b: any) => b.status === req.query.status);
  }
  if (req.query.search) {
    const q = String(req.query.search).toLowerCase();
    batches = batches.filter((b: any) => (b.batch_reference || '').toLowerCase().includes(q) || (b.batch_title || '').toLowerCase().includes(q));
  }
  const orders = batches.map((b: any) => {
    const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === b.id);
    const cust = db.findUserById(b.user_id);
    return {
      ...b,
      customer_name: cust?.full_name || null,
      customer_email: cust?.email || null,
      primary_candidate_name: cands[0] ? `${cands[0].surname} ${cands[0].first_name}` : null,
      primary_candidate_ref: cands[0]?.application_reference || null,
      uploaded_photocard_count: cands.filter((c: any) => c.result_document_ref).length,
      pending_verification_count: cands.filter((c: any) => c.result_verification_status === 'pending_verification').length,
      verified_candidate_count: cands.filter((c: any) => c.result_verification_status === 'verified').length,
      query_candidate_count: cands.filter((c: any) => c.application_status === 'query_required').length,
      sla_breached: false,
      result_verification_status: b.result_verification_status || 'none',
    };
  });

  res.json({
    success: true,
    orders,
    total: orders.length,
    limit: Number(req.query.limit || 50),
    offset: Number(req.query.offset || 0),
    can_view_financial_costs: true,
    is_supervisor: true,
    is_senior_approver: true,
    kpis: {
      total: orders.length,
      individual_count: orders.filter(o => o.registration_type === 'individual').length,
      bulk_count: orders.filter(o => o.registration_type === 'school_bulk').length,
      pending_count: orders.filter(o => o.status === 'pending').length,
      in_progress_count: orders.filter(o => o.status === 'processing' || o.status === 'under_review').length,
      query_required_count: orders.filter(o => o.status === 'query_required').length,
      pending_verification_count: orders.filter(o => o.pending_verification_count > 0).length,
      ready_for_approval_count: orders.filter(o => o.verified_candidate_count > 0 && o.status !== 'completed').length,
      completed_count: orders.filter(o => o.status === 'completed').length,
      rejected_or_refunded_count: orders.filter(o => ['rejected', 'refunded', 'cancelled'].includes(o.status)).length,
      unassigned_count: orders.filter(o => !o.assigned_to).length,
      sla_breached_count: 0,
      total_paid_candidates: orders.reduce((a, o) => a + Number(o.paid_candidate_count || 0), 0),
      total_completed_candidates: orders.reduce((a, o) => a + Number(o.completed_candidate_count || 0), 0),
    },
  });
});

function buildAdminBatchDetailPayload(batchIdOrRef: string) {
  const batch = (db.data.neco_batches || []).find((b: any) => b.id === batchIdOrRef || b.batch_reference === batchIdOrRef);
  if (!batch) return null;
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === batch.id);
  const cust = db.findUserById(batch.user_id);
  const school = (db.data.neco_school_profiles || []).find((p: any) => p.id === batch.school_profile_id || p.user_id === batch.user_id) || null;
  const payments = (db.data.neco_payments || []).filter((p: any) => p.batch_id === batch.id);
  const assignableStaff = (db.data.users || []).filter((u: any) => isConsoleRole(u.role)).map((u: any) => ({ id: u.id, full_name: u.full_name, email: u.email, role: u.role }));
  const detailedCands = cands.map((c: any, idx: number) => ({
    ...c,
    row_number: c.row_number || idx + 1,
    full_name: `${c.surname} ${c.first_name} ${c.middle_name || ''}`.trim(),
    result_verification_status: c.result_verification_status || 'none',
    photocard_url: c.result_document_ref ? `/api/neco/candidates/${c.id}/photocard` : null,
  }));
  return {
    success: true,
    batch: { ...batch, customer_name: cust?.full_name || null, customer_email: cust?.email || null },
    school,
    candidates: detailedCands,
    payments,
    notes: [],
    assignment_history: [],
    assignable_staff: assignableStaff,
    can_view_financial_costs: true,
    is_senior_approver: true,
  };
}

adminNecoRouter.get('/batches/:idOrRef', (req, res) => {
  const detail = buildAdminBatchDetailPayload(req.params.idOrRef);
  if (!detail) return res.status(404).json({ success: false, message: 'Batch not found' });
  res.json(detail);
});

adminNecoRouter.post('/batches/:idOrRef/quota-reference', (req, res) => {
  const b = (db.data.neco_batches || []).find((x: any) => x.id === req.params.idOrRef || x.batch_reference === req.params.idOrRef);
  if (!b) return res.status(404).json({ success: false, message: 'Batch not found' });
  if (req.body?.remita_rrr !== undefined) b.remita_rrr = req.body.remita_rrr;
  if (req.body?.neco_quota_reference !== undefined) b.neco_quota_reference = req.body.neco_quota_reference;
  if (req.body?.quota_slots_purchased !== undefined) b.quota_slots_purchased = req.body.quota_slots_purchased;
  if (req.body?.mark_processing) b.status = 'processing';
  b.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json(buildAdminBatchDetailPayload(b.id));
});

adminNecoRouter.get('/batches/:idOrRef/export-sheet', (req, res) => {
  const b = (db.data.neco_batches || []).find((x: any) => x.id === req.params.idOrRef || x.batch_reference === req.params.idOrRef);
  if (!b) return res.status(404).json({ success: false, message: 'Batch not found' });
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === b.id);
  const csv = ['ref,surname,first_name,gender,dob,exam_state,status', ...cands.map((c: any) => `${c.application_reference},${c.surname},${c.first_name},${c.gender},${c.date_of_birth},${c.exam_state},${c.application_status}`)].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.send(csv);
});

adminNecoRouter.get('/batches/:idOrRef/passports-zip', (req, res) => {
  const b = (db.data.neco_batches || []).find((x: any) => x.id === req.params.idOrRef || x.batch_reference === req.params.idOrRef);
  if (!b) return res.status(404).json({ success: false, message: 'Batch not found' });
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === b.id);
  const entries = cands.map((c: any) => {
    const doc = c.passport_document_ref ? (db.data.neco_documents || []).find((d: any) => d.id === c.passport_document_ref) : null;
    const data = doc?.file_path && fs.existsSync(doc.file_path) ? fs.readFileSync(doc.file_path) : Buffer.from(`${c.application_reference} ${c.surname}`);
    return { name: `${c.application_reference}.txt`, data };
  });
  res.setHeader('Content-Type', 'application/zip');
  res.send(createZipBuffer(entries.length ? entries : [{ name: 'empty.txt', data: Buffer.from('No passports') }]));
});

adminNecoRouter.post('/candidates/:idOrRef/status', (req, res) => {
  const c = (db.data.neco_candidates || []).find((x: any) => x.id === req.params.idOrRef || x.application_reference === req.params.idOrRef);
  if (!c) return res.status(404).json({ success: false, message: 'Candidate not found' });
  c.application_status = req.body?.status || c.application_status;
  if (req.body?.clarification_note !== undefined) c.clarification_note = req.body.clarification_note;
  if (req.body?.neco_exam_number !== undefined) c.neco_exam_number = req.body.neco_exam_number;
  c.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json(buildAdminBatchDetailPayload(c.batch_id) || { success: true, candidate: c });
});

adminNecoRouter.post('/candidates/:idOrRef/upload-photocard', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find((x: any) => x.id === req.params.idOrRef || x.application_reference === req.params.idOrRef);
  if (!c) return res.status(404).json({ success: false, message: 'Candidate not found' });
  const file = resolveFileAttachment(req);
  if (!file) return res.status(400).json({ success: false, message: 'Photocard file required' });
  const docId = `npcard_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
  const stored = `${docId}${path.extname(file.originalName) || '.pdf'}`;
  const fullPath = path.join(UPLOAD_DIR, stored);
  fs.writeFileSync(fullPath, file.buffer);
  const sha = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const doc = {
    id: docId,
    document_ref: docId,
    user_id: c.user_id,
    doc_role: 'photocard',
    original_name: file.originalName,
    stored_name: stored,
    file_path: fullPath,
    mime_type: file.mimeType,
    file_size: file.buffer.length,
    sha256_hash: sha,
    version_number: 1,
    verification_status: 'pending_verification',
    release_status: 'locked',
    created_at: new Date().toISOString(),
  };
  db.data.neco_documents!.unshift(doc);
  c.result_document_ref = docId;
  c.result_verification_status = 'pending_verification';
  if (file.fields.neco_exam_number) c.neco_exam_number = file.fields.neco_exam_number;
  c.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, message: 'Photocard uploaded for verification.', document: doc, detail: buildAdminBatchDetailPayload(c.batch_id) });
});

adminNecoRouter.post('/candidates/:idOrRef/verify-photocard', (req: any, res) => {
  const c = (db.data.neco_candidates || []).find((x: any) => x.id === req.params.idOrRef || x.application_reference === req.params.idOrRef);
  if (!c) return res.status(404).json({ success: false, message: 'Candidate not found' });
  const d = req.body?.decision === 'reject' ? 'rejected' : 'verified';
  c.result_verification_status = d;
  c.result_verified_by = req.user.id;
  c.result_verified_at = new Date().toISOString();
  c.result_verification_notes = req.body?.notes || '';
  const doc = (db.data.neco_documents || []).find((x: any) => x.id === c.result_document_ref);
  if (doc) doc.verification_status = d;
  db.saveDatabase();
  res.json(buildAdminBatchDetailPayload(c.batch_id));
});

adminNecoRouter.post('/batches/:idOrRef/approve-completion', (req: any, res) => {
  const b = (db.data.neco_batches || []).find((x: any) => x.id === req.params.idOrRef || x.batch_reference === req.params.idOrRef);
  if (!b) return res.status(404).json({ success: false, message: 'Batch not found' });
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === b.id);
  const now = new Date().toISOString();
  let released = 0;
  for (const c of cands) {
    if (req.body?.candidate_id && c.id !== req.body.candidate_id) continue;
    c.application_status = 'completed';
    c.photocard_released = true;
    c.completion_approved_by = req.user.id;
    c.completion_approved_at = now;
    c.completed_at = now;
    const doc = (db.data.neco_documents || []).find((d: any) => d.id === c.result_document_ref);
    if (doc) { doc.release_status = 'released'; doc.released_at = now; }
    released += 1;
  }
  b.status = 'completed';
  b.completed_at = now;
  b.completion_approved_by = req.user.id;
  b.completion_approved_at = now;
  recomputeBatchSummary(b.id);
  recordNecoNotification(b.user_id, 'photocard_available', 'NECO NCEE Photo Card Released', `Your NECO registration (${b.batch_reference}) is completed and your Photo Card is ready for download.`, 'success');
  db.saveDatabase();
  res.json({
    success: true,
    message: 'NECO completion approved and Photo Card released.',
    approval: { released_count: released, completed_candidate_count: b.completed_candidate_count, total_active_candidates: cands.length, batch_completed: true },
    detail: buildAdminBatchDetailPayload(b.id),
  });
});

adminNecoRouter.post('/batches/:idOrRef/reject', (req: any, res) => {
  const b = (db.data.neco_batches || []).find((x: any) => x.id === req.params.idOrRef || x.batch_reference === req.params.idOrRef);
  if (!b) return res.status(404).json({ success: false, message: 'Batch not found' });
  const reason = String(req.body?.reason || 'Rejected by HAMBAK MANUAL Desk');
  const cands = (db.data.neco_candidates || []).filter((c: any) => c.batch_id === b.id);
  let rfdAmt = 0;
  let rfdCount = 0;
  for (const c of cands) {
    if (c.payment_status === 'paid' && !c.refund_reference) {
      rfdAmt += Number(c.unit_price || 0);
      rfdCount += 1;
      c.payment_status = 'refunded';
    }
    c.application_status = 'rejected';
  }
  let rfdRef = '';
  if (rfdAmt > 0 && !b.refund_reference) {
    rfdRef = `RFD_NECO_REJ_${Date.now()}`;
    db.adjustBalance(b.user_id, rfdAmt, 'service_refund', `NECO Rejection Refund (${b.batch_reference}) — ${reason}`, 'internal', { reference: rfdRef });
    b.refund_reference = rfdRef;
    b.total_refunded = rfdAmt;
  }
  b.status = 'rejected';
  db.saveDatabase();
  res.json({
    success: true,
    message: 'Batch rejected and refunded.',
    rejection: { batch_id: b.id, batch_reference: b.batch_reference, payment_reference: b.payment_reference || null, refund_reference: rfdRef || null, refund_amount: rfdAmt, candidates_refunded: rfdCount, slots_released: rfdCount, reason },
    detail: buildAdminBatchDetailPayload(b.id),
  });
});
