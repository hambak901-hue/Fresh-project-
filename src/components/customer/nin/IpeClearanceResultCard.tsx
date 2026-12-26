import React from 'react';
import {
  Download,
  FileText,
  Loader2,
  MoreVertical,
  RefreshCw,
} from 'lucide-react';
import { AdditionalServiceRequest } from '../../../types';
import { sanitizeCustomerReply } from '../../../lib/customerMessage';
import { getResultTypeLabel } from '../../../lib/resultFormat';
import { ProtectedResultPhoto } from './ProtectedResultPhoto';

export interface ParsedIpeClearanceResult {
  submittedTrackingId: string;
  sentLabel: string;
  statusKey: string;
  statusLabel: string;
  statusBadgeClass: string;
  newTrackingId: string | null;
  name: string | null;
  nin: string | null;
  dob: string | null;
  reply: string | null;
  subTypeLabel: string | null;
  priceLabel: string | null;
  photoUrl: string | null;
  photoDownloadUrl: string | null;
  photoFilename: string;
  extraFields: Array<{ label: string; value: string }>;
  providerLabel: string | null;
}

const IPE_OMITTED_EXTRA_KEYS = new Set([
  'tracking_id',
  'trackingid',
  'ticket_id',
  'ticketid',
  'new_tracking_id',
  'new_id',
  'cleared_tracking_id',
  'nin',
  'name',
  'full_name',
  'fullname',
  'firstname',
  'first_name',
  'middlename',
  'middle_name',
  'surname',
  'last_name',
  'dob',
  'birthdate',
  'date_of_birth',
  'status',
  'reply',
  'response',
  'remarks',
  'remark',
  'message',
  'note',
  'comment',
  'reason',
  'admin_note',
  'photo',
  'image',
  'picture',
  'passport',
  'passport_photo',
  'avatar',
  'face',
  'img',
  'base64image',
  'base64_image',
  'photo_base64',
  'photo_url',
  'image_url',
  'passport_url',
  'picture_url',
  'avatar_url',
  'photo_document_id',
  'secondary_document_id',
  'result_document_id',
  'result_photo_document',
  'has_photo',
  'success',
  'code',
  'error',
]);

const STALE_SUBMIT_BOILERPLATE_RE =
  /request submitted|will be delivered via webhook|submitted\s*[—–-]\s*our team will process|result not ready yet|please check back later|awaiting provider/i;

const RAW_STATUS_ECHO_RE =
  /^(?:success|successful|completed|complete|cleared|pending|processing|queued|submitted|failed|error|refunded|ok)$/i;

const TRACKING_TOKEN_RE = /^[A-Z0-9][A-Z0-9-]{7,28}$/i;

function formatIpeSentTimestamp(iso?: string | null): string {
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

function getIpeStatusStyle(status: string): {
  key: string;
  label: string;
  badgeClass: string;
} {
  const st = String(status || 'pending').toLowerCase();
  if (st === 'completed' || st === 'cleared') {
    return {
      key: 'completed',
      label: 'Cleared',
      badgeClass:
        'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    };
  }
  if (st === 'processing') {
    return {
      key: 'processing',
      label: 'Processing',
      badgeClass:
        'bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-500/30',
    };
  }
  if (st === 'under_review') {
    return {
      key: 'under_review',
      label: 'Under Review',
      badgeClass:
        'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
    };
  }
  if (st === 'assigned') {
    return {
      key: 'assigned',
      label: 'Assigned',
      badgeClass:
        'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/30',
    };
  }
  if (st === 'query_required') {
    return {
      key: 'query_required',
      label: 'Query Needed',
      badgeClass:
        'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
    };
  }
  if (st === 'refunded') {
    return {
      key: 'refunded',
      label: 'Refunded',
      badgeClass:
        'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/30',
    };
  }
  if (st === 'failed' || st === 'rejected' || st === 'cancelled') {
    return {
      key: st,
      label: st === 'rejected' ? 'Rejected' : st === 'cancelled' ? 'Cancelled' : 'Failed',
      badgeClass:
        'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30',
    };
  }
  return {
    key: 'pending',
    label: 'Pending',
    badgeClass:
      'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/30',
  };
}

function formatSubTypeLabel(raw?: unknown): string | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'normal') return 'Normal';
  if (s === 'nc_or_hit') return 'NC / Hit';
  if (s === 'block') return 'Blocked';
  if (s === 'modification') return 'Modification';
  return s.replace(/_/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
}

function formatAdminProviderLabel(providerId?: string | null, fulfilmentMode?: string | null): string | null {
  const pid = String(providerId || '').trim().toLowerCase();
  if (!pid && String(fulfilmentMode || '').toLowerCase() === 'internal_manual') {
    return 'Manual Desk';
  }
  if (!pid) return null;
  if (pid === 'thegreendome') return 'TheGreenDome';
  if (pid === '2sureverify') return '2SureVerify';
  if (pid === 'hambak_manual') return 'Manual Desk';
  if (pid === 'veripine') return 'VeriPine';
  return providerId!.trim();
}

function cleanScalar(val: unknown): string | null {
  if (val === null || val === undefined || typeof val === 'object') return null;
  const s = String(val).trim();
  if (!s || s === '—') return null;
  if (s.toLowerCase().startsWith('data:image/')) return null;
  if (s.includes('[BINARY_OMITTED')) return null;
  return s;
}

/**
 * Extracts strictly the genuine fields returned by THIS order's own provider.
 * Never fabricates, guesses, or substitutes data from another provider.
 */
export function extractIpeClearanceDisplay(
  req: AdditionalServiceRequest,
  isAdmin = false
): ParsedIpeClearanceResult {
  const fields = (
    req.submitted_fields && typeof req.submitted_fields === 'object'
      ? req.submitted_fields
      : {}
  ) as Record<string, any>;
  const details = (
    req.result_details && typeof req.result_details === 'object'
      ? req.result_details
      : {}
  ) as Record<string, any>;

  const submittedTrackingId =
    cleanScalar(fields.tracking_id) ||
    cleanScalar(fields.ticket_id) ||
    cleanScalar(req.provider_tracking_id) ||
    cleanScalar(details.tracking_id) ||
    cleanScalar(req.masked_identifier) ||
    cleanScalar(req.request_number) ||
    '—';

  const st = getIpeStatusStyle(req.status);
  const isTerminal = ['completed', 'refunded', 'failed', 'rejected', 'cancelled'].includes(st.key);

  // Resolve cleared / new tracking ID ONLY from genuine returned fields
  let newTrackingId =
    cleanScalar(details.new_tracking_id) ||
    cleanScalar(details.new_id) ||
    cleanScalar(details.cleared_tracking_id) ||
    null;

  if (!newTrackingId) {
    const tokenCandidates = [details.reply, details.response, req.provider_remarks];
    for (const cand of tokenCandidates) {
      const s = cleanScalar(cand);
      if (
        s &&
        !s.includes(' ') &&
        TRACKING_TOKEN_RE.test(s) &&
        s.toUpperCase() !== submittedTrackingId.toUpperCase()
      ) {
        newTrackingId = s;
        break;
      }
    }
  }

  // Name: strictly from returned result_details
  let name =
    cleanScalar(details.name) ||
    cleanScalar(details.full_name) ||
    cleanScalar(details.fullname) ||
    null;
  if (!name) {
    const composed = [
      cleanScalar(details.firstname || details.first_name),
      cleanScalar(details.middlename || details.middle_name),
      cleanScalar(details.surname || details.last_name),
    ]
      .filter(Boolean)
      .join(' ');
    name = composed || null;
  }

  const nin = cleanScalar(details.nin);
  const dob =
    cleanScalar(details.dob) ||
    cleanScalar(details.birthdate) ||
    cleanScalar(details.date_of_birth) ||
    null;

  // Reply / Note / Reason: exclude duplicate newTrackingId, raw "success", and stale submit boilerplate
  const rawReplyCandidates = [
    details.reply,
    details.note,
    details.reason,
    details.comment,
    details.remarks,
    details.remark,
    req.provider_remarks,
    details.response,
    details.message,
  ];
  let reply: string | null = null;
  for (const cand of rawReplyCandidates) {
    const s = cleanScalar(cand);
    if (!s) continue;
    if (newTrackingId && s.toUpperCase() === newTrackingId.toUpperCase()) continue;
    if (s.toUpperCase() === submittedTrackingId.toUpperCase()) continue;
    if (RAW_STATUS_ECHO_RE.test(s)) continue;
    if (isTerminal && STALE_SUBMIT_BOILERPLATE_RE.test(s)) continue;
    const cleaned = isAdmin ? s : sanitizeCustomerReply(s);
    if (!cleaned || cleaned === '—' || RAW_STATUS_ECHO_RE.test(cleaned)) continue;
    if (isTerminal && STALE_SUBMIT_BOILERPLATE_RE.test(cleaned)) continue;
    reply = cleaned;
    break;
  }

  // Extra genuine provider-returned scalar fields (e.g., enrollment_type, old_tracking_id, phone, gender)
  const extraFields: Array<{ label: string; value: string }> = [];
  for (const [k, rawVal] of Object.entries(details)) {
    const lk = k.toLowerCase();
    if (IPE_OMITTED_EXTRA_KEYS.has(lk)) continue;
    const val = cleanScalar(rawVal);
    if (!val || val.length > 180) continue;
    if (newTrackingId && val.toUpperCase() === newTrackingId.toUpperCase()) continue;
    if (isTerminal && STALE_SUBMIT_BOILERPLATE_RE.test(val)) continue;
    const label = k.replace(/_/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
    extraFields.push({ label, value: val });
    if (extraFields.length >= 6) break;
  }

  const photoDoc = req.result_photo_document || null;
  const photoUrl = photoDoc?.preview_url || photoDoc?.file_url || null;
  const photoDownloadUrl = photoDoc?.download_url || photoUrl;
  const photoFilename = photoDoc?.original_name || `ipe_photo_${submittedTrackingId}.jpg`;

  const priceNum = Number(req.customer_price ?? 0);
  const priceLabel = priceNum > 0 ? `₦${priceNum.toLocaleString('en-NG')}` : null;

  return {
    submittedTrackingId,
    sentLabel: formatIpeSentTimestamp(req.created_at),
    statusKey: st.key,
    statusLabel: st.label,
    statusBadgeClass: st.badgeClass,
    newTrackingId,
    name,
    nin,
    dob,
    reply,
    subTypeLabel: formatSubTypeLabel(fields.sub_type),
    priceLabel,
    photoUrl,
    photoDownloadUrl,
    photoFilename,
    extraFields,
    providerLabel: isAdmin ? formatAdminProviderLabel(req.provider_id, req.fulfilment_mode) : null,
  };
}

export interface IpeClearanceResultCardProps {
  req: AdditionalServiceRequest;
  isAdmin?: boolean;
  /** 'list' renders hairline-divided row inside Sent IPE Clearances card; 'standalone' renders bordered card. */
  variant?: 'list' | 'standalone';
  polling?: boolean;
  downloadingKey?: string | null;
  onPollRow?: (req: AdditionalServiceRequest) => void;
  onOpenDetail?: (req: AdditionalServiceRequest) => void;
  onPreviewDoc?: (req: AdditionalServiceRequest) => void;
  onDownloadDoc?: (req: AdditionalServiceRequest) => void;
}

/**
 * Provider-aware IPE Clearance result card following the clean Sent IPE Clearances layout.
 * Displays ONLY the fields and photograph genuinely returned by that exact order's provider.
 */
export const IpeClearanceResultCard: React.FC<IpeClearanceResultCardProps> = ({
  req,
  isAdmin = false,
  variant = 'list',
  polling = false,
  downloadingKey = null,
  onPollRow,
  onOpenDetail,
  onPreviewDoc,
  onDownloadDoc,
}) => {
  const data = extractIpeClearanceDisplay(req, isAdmin);
  const isManualDesk =
    req.fulfilment_mode === 'internal_manual' || req.provider_id === 'hambak_manual';

  const hasRightCol = Boolean(data.newTrackingId || data.nin);
  const showActions = Boolean(
    (!isManualDesk && onPollRow) ||
      (req.has_result_document && (onPreviewDoc || onDownloadDoc))
  );

  const containerClass =
    variant === 'standalone'
      ? 'p-4 rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3'
      : 'p-4 sm:px-5 space-y-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors';

  return (
    <div className={containerClass}>
      {/* Header Row: optional genuine photo + bold Tracking ID + status pill + overflow menu */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          {data.photoUrl && (
            <ProtectedResultPhoto
              url={data.photoUrl}
              downloadUrl={data.photoDownloadUrl}
              downloadFilename={data.photoFilename}
              alt={`${data.name || data.submittedTrackingId} photograph`}
              className="w-11 h-11 rounded-xl object-cover object-top border border-slate-200 dark:border-slate-700 shrink-0"
              meta={{
                identifier: data.submittedTrackingId,
                name: data.name || undefined,
                trackingId: data.newTrackingId || data.submittedTrackingId,
              }}
            />
          )}
          <div className="min-w-0">
            <div className="font-mono text-sm font-bold text-amber-700 dark:text-emerald-400 tracking-wide truncate">
              {data.submittedTrackingId}
            </div>
            {(isAdmin && data.providerLabel) || (!hasRightCol && data.subTypeLabel) ? (
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex-wrap">
                {isAdmin && data.providerLabel && (
                  <span className="font-semibold text-slate-600 dark:text-slate-300">
                    {data.providerLabel}
                  </span>
                )}
                {isAdmin && data.providerLabel && data.subTypeLabel && (
                  <span aria-hidden="true">&middot;</span>
                )}
                {data.subTypeLabel && <span>{data.subTypeLabel}</span>}
                {data.priceLabel && variant === 'list' && (
                  <>
                    <span aria-hidden="true">&middot;</span>
                    <span className="font-mono tabular-nums">{data.priceLabel}</span>
                  </>
                )}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold whitespace-nowrap ${data.statusBadgeClass}`}
          >
            {data.statusLabel}
          </span>
          {onOpenDetail && (
            <button
              type="button"
              onClick={() => onOpenDetail(req)}
              aria-label={`View details for ${data.submittedTrackingId}`}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* 2-Column Clean Metadata Grid (only genuinely returned fields) */}
      <div
        className={`grid gap-x-4 gap-y-1.5 text-xs ${
          hasRightCol ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
        }`}
      >
        <div className="space-y-1.5 min-w-0">
          <div className="leading-snug">
            <span className="text-slate-500 dark:text-slate-400">Sent: </span>
            <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
              {data.sentLabel}
            </span>
          </div>
          {data.name && (
            <div className="leading-snug">
              <span className="text-slate-500 dark:text-slate-400">Name: </span>
              <span className="font-semibold text-slate-900 dark:text-white uppercase break-words">
                {data.name}
              </span>
            </div>
          )}
          {data.dob && (
            <div className="leading-snug">
              <span className="text-slate-500 dark:text-slate-400">DOB: </span>
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {data.dob}
              </span>
            </div>
          )}
        </div>

        {hasRightCol && (
          <div className="space-y-1.5 min-w-0">
            {data.newTrackingId && (
              <div className="leading-snug">
                <span className="text-slate-500 dark:text-slate-400 block sm:inline">
                  New ID:{' '}
                </span>
                <span className="font-mono font-bold text-slate-900 dark:text-white break-all">
                  {data.newTrackingId}
                </span>
              </div>
            )}
            {data.nin && (
              <div className="leading-snug">
                <span className="text-slate-500 dark:text-slate-400">NIN: </span>
                <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {data.nin}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Extra genuine provider-returned fields */}
      {data.extraFields.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
          {data.extraFields.map(field => (
            <div key={field.label} className="leading-snug min-w-0">
              <span className="text-slate-500 dark:text-slate-400">{field.label}: </span>
              <span className="font-medium text-slate-900 dark:text-slate-100 break-words">
                {field.value}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Reply / Provider note (shown only when meaningful and distinct from New ID) */}
      {data.reply && (
        <div className="text-xs leading-relaxed text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/70 rounded-xl px-3 py-2 border border-slate-200/70 dark:border-slate-800">
          <span className="text-slate-500 dark:text-slate-400 font-medium">Reply: </span>
          <span>{data.reply}</span>
        </div>
      )}

      {/* Compact Actions Row */}
      {showActions && (
        <div className="flex items-center gap-2 flex-wrap pt-0.5">
          {!isManualDesk && onPollRow && (
            <button
              type="button"
              onClick={() => onPollRow(req)}
              disabled={polling}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition"
            >
              {polling ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>CHECK</span>
            </button>
          )}

          {req.has_result_document && onPreviewDoc && (
            <button
              type="button"
              onClick={() => onPreviewDoc(req)}
              className="px-3 py-1.5 rounded-xl bg-emerald-600/12 hover:bg-emerald-600/20 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>
                Preview {getResultTypeLabel(req.result_document?.mime_type, req.result_document?.original_name)}
              </span>
            </button>
          )}

          {req.has_result_document && onDownloadDoc && (
            <button
              type="button"
              onClick={() => onDownloadDoc(req)}
              disabled={downloadingKey === `${req.id}_primary`}
              className="px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition"
            >
              {downloadingKey === `${req.id}_primary` ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                Download {getResultTypeLabel(req.result_document?.mime_type, req.result_document?.original_name)}
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
