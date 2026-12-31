import React from 'react';
import {
  Clock,
  Download,
  Loader2,
  MoreVertical,
  RefreshCw,
  User,
  Zap,
} from 'lucide-react';
import { AdditionalServiceRequest } from '../../../types';
import { ProtectedResultPhoto } from './ProtectedResultPhoto';

const TGD_PERSONALIZATION_KEYS = new Set([
  'nin_personalization',
  'personalization',
  'nin_personalization_2',
  'personalization_2',
  'nin_express_personalization',
  'express_personalization',
  'expresspersonalization',
]);

const TGD_EXPRESS_KEYS = new Set([
  'nin_express_personalization',
  'express_personalization',
  'expresspersonalization',
]);

/**
 * Strictly matches ONLY TheGreenDome personalization / express-personalization records.
 * Other providers (2SureVerify, VeriPine, Manual Desk) return false and keep their own layouts.
 */
export function isTheGreenDomePersonalizationReport(
  req?: Partial<AdditionalServiceRequest> | null
): boolean {
  if (!req) return false;
  if (req.report_layout === 'thegreendome_personalization') return true;
  const pid = String(req.provider_id || '').trim().toLowerCase();
  const sk = String(req.service_key || '').trim().toLowerCase();
  return pid === 'thegreendome' && TGD_PERSONALIZATION_KEYS.has(sk);
}

function cleanScalar(val: unknown): string | null {
  if (val === null || val === undefined || typeof val === 'object') return null;
  const s = String(val).trim();
  if (!s || s === '—') return null;
  if (s.toLowerCase().startsWith('data:image/')) return null;
  if (s.includes('[BINARY_OMITTED')) return null;
  return s;
}

function extractInlinePhoto(obj: Record<string, any>): string | null {
  const keys = [
    'photo',
    'base64Image',
    'base64_image',
    'photo_base64',
    'image',
    'picture',
    'passport',
    'passport_photo',
    'avatar',
    'face',
    'img',
    'photo_url',
    'image_url',
    'passport_url',
    'picture_url',
    'avatar_url',
  ];
  for (const k of keys) {
    const raw = obj[k];
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('data:image/')) return trimmed;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    // Heuristic for raw base64 JPEG/PNG payloads returned by TheGreenDome
    if (trimmed.length > 100 && /^[A-Za-z0-9+/=\s]+$/.test(trimmed)) {
      const compact = trimmed.replace(/\s+/g, '');
      const mime = compact.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
      return `data:${mime};base64,${compact}`;
    }
  }
  return null;
}

function formatTgdTimestamp(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getTgdStatusMeta(status?: string | null): {
  key: 'successful' | 'in_progress' | 'failed' | 'refunded';
  label: string;
  badgeClass: string;
} {
  const st = String(status || 'pending').trim().toLowerCase();
  if (['completed', 'complete', 'successful', 'success', 'cleared', 'done', 'delivered'].includes(st)) {
    return {
      key: 'successful',
      label: 'Successful',
      badgeClass:
        'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
    };
  }
  if (st === 'refunded') {
    return {
      key: 'refunded',
      label: 'Refunded',
      badgeClass:
        'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30',
    };
  }
  if (['failed', 'rejected', 'cancelled', 'canceled', 'declined'].includes(st)) {
    return {
      key: 'failed',
      label: st === 'rejected' ? 'Rejected' : st === 'cancelled' || st === 'canceled' ? 'Cancelled' : 'Failed',
      badgeClass:
        'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
    };
  }
  return {
    key: 'in_progress',
    label: 'In-Progress',
    badgeClass:
      'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  };
}

export interface ParsedTgdPersonalizationData {
  trackingId: string;
  isExpress: boolean;
  dateLabel: string;
  statusKey: 'successful' | 'in_progress' | 'failed' | 'refunded';
  statusLabel: string;
  statusBadgeClass: string;
  nin: string | null;
  name: string | null;
  dob: string | null;
  photoUrl: string | null;
  photoDownloadUrl: string | null;
  photoFilename: string;
  statusMessage: string | null;
  priceLabel: string | null;
  slipType: string | null;
  slipLabel: string | null;
  hasSlipData: boolean;
}

export function extractTheGreenDomePersonalization(
  req: AdditionalServiceRequest
): ParsedTgdPersonalizationData {
  const fields = (req.submitted_fields && typeof req.submitted_fields === 'object'
    ? req.submitted_fields
    : {}) as Record<string, any>;
  const details = (req.result_details && typeof req.result_details === 'object'
    ? req.result_details
    : {}) as Record<string, any>;
  const nestedResp = (details.response && typeof details.response === 'object'
    ? details.response
    : {}) as Record<string, any>;

  const sk = String(req.service_key || '').trim().toLowerCase();
  const detailService = String(details.service || nestedResp.service || '').trim().toLowerCase();
  const isExpress =
    Boolean(req.is_express_report) ||
    TGD_EXPRESS_KEYS.has(sk) ||
    detailService.includes('express');

  const trackingId =
    cleanScalar(details.new_tracking_id) ||
    cleanScalar(details.tracking_id) ||
    cleanScalar(nestedResp.tracking_id) ||
    cleanScalar(fields.tracking_id) ||
    cleanScalar(req.provider_tracking_id) ||
    cleanScalar(req.masked_identifier) ||
    cleanScalar(req.request_number) ||
    '—';

  const statusMeta = getTgdStatusMeta(req.status);

  // Extract NIN strictly from returned result fields
  const nin =
    cleanScalar(details.nin) ||
    cleanScalar(nestedResp.nin) ||
    cleanScalar(details.idNumber) ||
    null;

  // Extract full name strictly from returned result fields
  let name =
    cleanScalar(details.name) ||
    cleanScalar(details.full_name) ||
    cleanScalar(details.fullname) ||
    cleanScalar(nestedResp.name) ||
    cleanScalar(nestedResp.full_name) ||
    cleanScalar(nestedResp.fullname) ||
    null;
  if (!name) {
    const fn = cleanScalar(details.firstname ?? details.first_name ?? nestedResp.firstname ?? nestedResp.first_name);
    const mn = cleanScalar(details.middlename ?? details.middle_name ?? nestedResp.middlename ?? nestedResp.middle_name);
    const sn = cleanScalar(details.surname ?? details.last_name ?? nestedResp.surname ?? nestedResp.last_name);
    const joined = [fn, mn, sn].filter(Boolean).join(' ').trim();
    if (joined) name = joined;
  }

  // Extract DOB strictly from returned result fields
  const dob =
    cleanScalar(details.dob) ||
    cleanScalar(details.birthdate) ||
    cleanScalar(details.date_of_birth) ||
    cleanScalar(nestedResp.dob) ||
    cleanScalar(nestedResp.birthdate) ||
    cleanScalar(nestedResp.date_of_birth) ||
    null;

  // Extract photo URL from protected document first, then inline base64/URL
  const photoDoc = req.result_photo_document;
  const protectedPhotoUrl = photoDoc?.preview_url || photoDoc?.file_url || null;
  const inlinePhoto = extractInlinePhoto(details) || extractInlinePhoto(nestedResp);
  const photoUrl = protectedPhotoUrl || inlinePhoto;
  const photoDownloadUrl = photoDoc?.download_url || (inlinePhoto?.startsWith('data:') ? inlinePhoto : null);
  const photoFilename = photoDoc?.original_name || `nin_photo_${trackingId}.jpg`;

  // Pick a single clean human-readable message (no duplicate REPLY + MESSAGE + PENDING spam)
  const rawMsg =
    cleanScalar(details.message) ||
    cleanScalar(details.reply) ||
    cleanScalar(req.provider_remarks) ||
    null;
  const statusMessage = rawMsg && !/^(?:true|false|null|ok|success|successful|pending|in-progress|inprogress)$/i.test(rawMsg)
    ? rawMsg
    : null;

  const dateLabel = formatTgdTimestamp(req.completed_at || req.created_at);
  const priceNum = Number(req.customer_price || 0);
  const priceLabel = Number.isFinite(priceNum) && priceNum > 0
    ? `₦${priceNum.toLocaleString('en-NG')}`
    : null;

  const slipTypeRaw = (
    cleanScalar((req as any).slip_type) ||
    cleanScalar(fields.type) ||
    cleanScalar(fields.slip_type) ||
    cleanScalar(details.slip_type) ||
    cleanScalar(details.type) ||
    ''
  ).toLowerCase();
  const slipLabelMap: Record<string, string> = {
    info: 'Information Slip',
    standard: 'Standard Slip',
    premium: 'Premium Slip',
    ninstandard: 'Standard Slip',
    ninregular: 'Regular Slip',
    ninbasic: 'Basic Slip',
    ninpremium: 'Premium Slip',
    ninvnin: 'VNIN Slip',
    ninspecial: 'Special Slip',
  };
  const slipType = req.express_slip?.slip_type || (slipLabelMap[slipTypeRaw] ? slipTypeRaw : null);
  const slipLabel =
    req.express_slip?.slip_label ||
    cleanScalar((req as any).slip_label) ||
    (slipType ? slipLabelMap[slipType.toLowerCase()] : null);

  const hasSlipData = Boolean(req.has_result_document || nin || name || dob || photoUrl);

  return {
    trackingId,
    isExpress,
    dateLabel,
    statusKey: statusMeta.key,
    statusLabel: statusMeta.label,
    statusBadgeClass: statusMeta.badgeClass,
    nin,
    name,
    dob,
    photoUrl,
    photoDownloadUrl,
    photoFilename,
    statusMessage,
    priceLabel,
    slipType,
    slipLabel,
    hasSlipData,
  };
}

/**
 * Builds a clean verification-shaped record for HAMBAK's existing IdentitySlipModal
 * using strictly the genuine fields returned by TheGreenDome.
 */
export function buildTheGreenDomeSlipRecord(req: AdditionalServiceRequest): Record<string, any> {
  const d = extractTheGreenDomePersonalization(req);
  const nameParts = (d.name || '').trim().split(/\s+/).filter(Boolean);
  const surname = nameParts.length > 1 ? nameParts[nameParts.length - 1] : nameParts[0] || '';
  const firstname = nameParts.length > 1 ? nameParts[0] : '';
  const middlename = nameParts.length > 2 ? nameParts.slice(1, -1).join(' ') : '';

  return {
    id: req.id,
    reference: req.request_number || d.trackingId,
    service_key: req.service_key || 'nin_personalization',
    service_name: d.isExpress ? 'NIN Personalisation (Express)' : 'NIN Personalisation',
    status: d.statusKey === 'successful' ? 'successful' : req.status,
    created_at: req.completed_at || req.created_at,
    verified_at: req.completed_at || req.updated_at || req.created_at,
    nin: d.nin || undefined,
    tracking_id: d.trackingId,
    photo: d.photoUrl || undefined,
    full_name: d.name || undefined,
    firstname: firstname || undefined,
    middlename: middlename || undefined,
    surname: surname || undefined,
    birthdate: d.dob || undefined,
    dob: d.dob || undefined,
    result_data: {
      nin: d.nin || undefined,
      tracking_id: d.trackingId,
      full_name: d.name || undefined,
      firstname: firstname || undefined,
      middlename: middlename || undefined,
      surname: surname || undefined,
      birthdate: d.dob || undefined,
      dob: d.dob || undefined,
      photo: d.photoUrl || undefined,
      date: d.dateLabel,
      service: d.isExpress ? 'express_personalization' : 'personalization',
    },
    has_result_document: Boolean(req.has_result_document),
    result_document: req.result_document || null,
  };
}

export interface TheGreenDomePersonalizationCardProps {
  req: AdditionalServiceRequest;
  isAdmin?: boolean;
  polling?: boolean;
  retryingSlip?: boolean;
  downloading?: boolean;
  downloadingPhoto?: boolean;
  onPollRow?: (req: AdditionalServiceRequest) => void;
  onRetrySlip?: (req: AdditionalServiceRequest) => void;
  onOpenDetail?: (req: AdditionalServiceRequest) => void;
  onDownloadSlip?: (req: AdditionalServiceRequest) => void;
  onDownloadPhoto?: (req: AdditionalServiceRequest) => void;
  onOpenSlipModal?: (req: AdditionalServiceRequest) => void;
}

/**
 * Displays TheGreenDome personalization and express-personalization reports strictly
 * from genuine returned provider fields. Never substitutes a local preview modal
 * when the provider did not supply a downloadable slip.
 */
export const TheGreenDomePersonalizationCard: React.FC<TheGreenDomePersonalizationCardProps> = ({
  req,
  isAdmin = false,
  polling = false,
  retryingSlip = false,
  downloading = false,
  downloadingPhoto = false,
  onPollRow,
  onRetrySlip,
  onOpenDetail,
  onDownloadSlip,
  onDownloadPhoto,
}) => {
  const data = extractTheGreenDomePersonalization(req);
  const canPoll = data.statusKey === 'in_progress' && Boolean(onPollRow);
  const expressSlip = req.express_slip || null;
  const canRetrySlip =
    data.statusKey === 'successful' &&
    Boolean(expressSlip?.can_retry_slip) &&
    !req.has_result_document &&
    Boolean(onRetrySlip);
  const showSlipDownload =
    data.statusKey === 'successful' &&
    Boolean(req.has_result_document) &&
    Boolean(onDownloadSlip);
  const showPhotoDownload =
    data.statusKey === 'successful' &&
    Boolean(req.result_photo_document) &&
    Boolean(onDownloadPhoto);
  const showNoSlipNotice =
    data.statusKey === 'successful' && !req.has_result_document;

  const hasDetailFields = Boolean(data.nin || data.name || data.dob);

  return (
    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-4 shadow-sm space-y-3">
      {/* Top Row: Passport Photo + Bold Monospace Tracking ID + Status Pill + Overflow Menu */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {data.photoUrl ? (
            <ProtectedResultPhoto
              url={data.photoUrl}
              downloadUrl={data.photoDownloadUrl}
              downloadFilename={data.photoFilename}
              alt={`${data.name || data.trackingId} photograph`}
              className="w-12 h-12 rounded-lg object-cover object-top border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800"
              meta={{
                identifier: data.trackingId,
                name: data.name || undefined,
                trackingId: data.trackingId,
              }}
            />
          ) : (
            <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 text-slate-400">
              {data.statusKey === 'in_progress' ? (
                <Clock className="w-5 h-5" />
              ) : (
                <User className="w-5 h-5" />
              )}
            </div>
          )}

          <div className="min-w-0">
            <div className="font-mono text-sm font-bold text-slate-900 dark:text-white tracking-wider truncate">
              {data.trackingId}
            </div>
            {isAdmin && data.priceLabel && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5 flex-wrap">
                <span className="font-semibold text-teal-700 dark:text-teal-300">TheGreenDome</span>
                <span aria-hidden="true">&middot;</span>
                <span className="font-mono tabular-nums">{data.priceLabel}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={`px-3 py-1 rounded-full border text-xs font-semibold whitespace-nowrap ${data.statusBadgeClass}`}
          >
            {data.statusLabel}
          </span>
          {onOpenDetail && (
            <button
              type="button"
              onClick={() => onOpenDetail(req)}
              aria-label={`View details for ${data.trackingId}`}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Tier Badge Row (shows slip format ONLY for new Express orders with an express_slip chain record) */}
      <div className="flex items-center gap-2 flex-wrap">
        {data.isExpress ? (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 dark:bg-amber-500/15 dark:border-amber-500/30 dark:text-amber-300 text-xs font-semibold">
            <Zap className="w-3 h-3 fill-amber-500 text-amber-500" />
            <span>Express</span>
          </span>
        ) : (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-700 dark:bg-teal-500/15 dark:border-teal-500/30 dark:text-teal-300 text-xs font-semibold">
            Personalization
          </span>
        )}
        {expressSlip?.slip_label && (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-blue-700 dark:bg-blue-500/15 dark:border-blue-500/30 dark:text-blue-300 text-xs font-semibold">
            {expressSlip.slip_label}
          </span>
        )}
      </div>

      {/* Clean 2-Column Report Grid (matches TheGreenDome: Date | NIN, Name | DOB) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2 text-[13px] pt-0.5">
        <div className="leading-snug min-w-0">
          <span className="text-slate-500 dark:text-slate-400">Date: </span>
          <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
            {data.dateLabel}
          </span>
        </div>

        {data.nin && (
          <div className="leading-snug min-w-0">
            <span className="text-slate-500 dark:text-slate-400">NIN: </span>
            <span className="font-mono font-medium text-slate-900 dark:text-slate-100 tabular-nums">
              {data.nin}
            </span>
          </div>
        )}

        {data.name && (
          <div className="leading-snug min-w-0">
            <span className="text-slate-500 dark:text-slate-400">Name: </span>
            <span className="font-semibold text-slate-900 dark:text-white uppercase break-words">
              {data.name}
            </span>
          </div>
        )}

        {data.dob && (
          <div className="leading-snug min-w-0">
            <span className="text-slate-500 dark:text-slate-400">DOB: </span>
            <span className="font-mono font-medium text-slate-900 dark:text-slate-100 tabular-nums">
              {data.dob}
            </span>
          </div>
        )}
      </div>

      {/* Single clean status message when still processing / no biodata returned yet */}
      {!hasDetailFields && data.statusMessage && (
        <div className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 rounded-xl px-3 py-2 leading-relaxed">
          {data.statusMessage}
        </div>
      )}

      {/* Original provider slip download button — shown ONLY when provider actually issued a slip file */}
      {(showSlipDownload || (showPhotoDownload && !showNoSlipNotice)) && (
        <div className="space-y-2 pt-0.5">
          {showSlipDownload && (
            <button
              type="button"
              onClick={() => onDownloadSlip && onDownloadSlip(req)}
              disabled={downloading}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition shadow-sm"
            >
              {downloading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>Download Provider Slip</span>
            </button>
          )}
          {showPhotoDownload && !showNoSlipNotice && (
            <button
              type="button"
              onClick={() => onDownloadPhoto && onDownloadPhoto(req)}
              disabled={downloadingPhoto}
              className="w-full py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/80 dark:hover:bg-slate-800 disabled:opacity-60 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center justify-center gap-2 transition"
            >
              {downloadingPhoto ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Download Provider Photo</span>
            </button>
          )}
        </div>
      )}

      {/* Honest limitation notice, retry action for new Express orders, & direct portrait download */}
      {showNoSlipNotice && (
        <div className="space-y-2 pt-0.5">
          {expressSlip?.slip_status === 'failed_retryable' ? (
            <div className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-xl px-3 py-2 leading-relaxed">
              {expressSlip.last_error ||
                'Your Express result is completed, but the official PDF slip could not be generated yet. You can safely retry without affecting your result.'}
            </div>
          ) : (
            <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 rounded-xl px-3 py-2 leading-relaxed">
              {req.document_status_message ||
                (data.photoUrl
                  ? 'This provider returns verified biodata and passport photograph only — no downloadable PDF slip is issued by this provider.'
                  : 'This provider returns verified biodata only — no downloadable PDF slip is issued by this provider.')}
            </div>
          )}
          {canRetrySlip && (
            <button
              type="button"
              onClick={() => onRetrySlip && onRetrySlip(req)}
              disabled={retryingSlip}
              className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition shadow-sm"
            >
              {retryingSlip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{retryingSlip ? 'Generating Official Slip...' : `Retry Official Slip (${expressSlip?.slip_label || 'PDF'})`}</span>
            </button>
          )}
          {showPhotoDownload && (
            <button
              type="button"
              onClick={() => onDownloadPhoto && onDownloadPhoto(req)}
              disabled={downloadingPhoto}
              className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition"
            >
              {downloadingPhoto ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Download Provider Photo</span>
            </button>
          )}
        </div>
      )}

      {/* Full-width Check Result button while In-Progress */}
      {canPoll && (
        <button
          type="button"
          onClick={() => onPollRow && onPollRow(req)}
          disabled={polling}
          className="w-full py-2.5 rounded-xl border border-emerald-600 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 disabled:opacity-60 text-sm font-semibold inline-flex items-center justify-center gap-2 transition"
        >
          {polling ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <RefreshCw className="w-4 h-4" />
          )}
          <span>{polling ? 'Checking Result...' : 'Check Result'}</span>
        </button>
      )}
    </div>
  );
};
