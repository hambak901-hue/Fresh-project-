import React, { useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Download,
  X,
  XCircle,
} from 'lucide-react';
import { ProtectedResultPhoto } from './ProtectedResultPhoto';

export interface TrackingLookupResultData {
  service_group: string;
  service_key: string;
  tracking_id: string;
  new_tracking_id?: string | null;
  name?: string | null;
  nin?: string | null;
  dob?: string | null;
  date?: string | null;
  status: string;
  is_express?: boolean;
  reply?: string | null;
  has_photo?: boolean;
  photo?: string | null;
  result_photo_document?: {
    preview_url?: string | null;
    download_url?: string | null;
    file_url?: string | null;
    original_name?: string | null;
  } | null;
  report_layout?: string | null;
}

export interface TrackingLookupResultModalProps {
  isOpen: boolean;
  onClose: () => void;
  lookup: TrackingLookupResultData | null;
  onOpenSlip?: () => void;
}

function getModalHeaderMeta(status: string, serviceGroup: string): {
  tone: 'success' | 'pending' | 'failed';
  title: string;
} {
  const st = String(status || '').trim().toLowerCase();
  const groupName =
    serviceGroup === 'personalization'
      ? 'Personalization'
      : serviceGroup === 'modification_clearance'
        ? 'Modification Clearance'
        : 'Clearance';

  if (['completed', 'complete', 'successful', 'success', 'cleared', 'done', 'delivered'].includes(st)) {
    return { tone: 'success', title: `${groupName} Successful!` };
  }
  if (['not_found'].includes(st)) {
    return { tone: 'failed', title: 'Record Not Found' };
  }
  if (['failed', 'rejected', 'cancelled', 'canceled', 'declined'].includes(st)) {
    return { tone: 'failed', title: `${groupName} Failed` };
  }
  if (st === 'refunded') {
    return { tone: 'pending', title: `${groupName} Refunded` };
  }
  return { tone: 'pending', title: `${groupName} In-Progress` };
}

function buildCopyText(lookup: TrackingLookupResultData): string {
  const lines: string[] = [];
  if (lookup.tracking_id) lines.push(`Tracking ID:     ${lookup.tracking_id}`);
  if (lookup.new_tracking_id) lines.push(`New Tracking ID: ${lookup.new_tracking_id}`);
  if (lookup.name) lines.push(`Name:            ${lookup.name.toUpperCase()}`);
  if (lookup.nin) lines.push(`NIN:             ${lookup.nin}`);
  if (lookup.dob) lines.push(`DOB:             ${lookup.dob}`);
  if (lines.length === 1 && lookup.reply) {
    lines.push(`Status:          ${lookup.reply}`);
  }
  return lines.join('\n');
}

/**
 * Exact visual clone of TheGreenDome Console result popup modal
 * ("Clearance Successful!" / "Personalization Successful!" with monospace summary box, Copy Result, and Close).
 */
export const TrackingLookupResultModal: React.FC<TrackingLookupResultModalProps> = ({
  isOpen,
  onClose,
  lookup,
  onOpenSlip,
}) => {
  const [copied, setCopied] = useState(false);

  if (!isOpen || !lookup) return null;

  const meta = getModalHeaderMeta(lookup.status, lookup.service_group);
  const summaryRows: Array<{ label: string; value: string }> = [];
  if (lookup.tracking_id) summaryRows.push({ label: 'Tracking ID:', value: lookup.tracking_id });
  if (lookup.new_tracking_id) summaryRows.push({ label: 'New Tracking ID:', value: lookup.new_tracking_id });
  if (lookup.name) summaryRows.push({ label: 'Name:', value: lookup.name.toUpperCase() });
  if (lookup.nin) summaryRows.push({ label: 'NIN:', value: lookup.nin });
  if (lookup.dob) summaryRows.push({ label: 'DOB:', value: lookup.dob });

  const photoUrl =
    lookup.result_photo_document?.preview_url ||
    lookup.result_photo_document?.file_url ||
    null;
  const directPhoto = lookup.photo || null;
  const hasAnyPhoto = Boolean(photoUrl || directPhoto);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(buildCopyText(lookup));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-5 relative"
        onClick={e => e.stopPropagation()}
      >
        {/* Top Icon + Title */}
        <div className="flex flex-col items-center text-center space-y-3 pt-1">
          {meta.tone === 'success' ? (
            <div className="w-16 h-16 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/70 dark:border-emerald-500/30 flex items-center justify-center">
              <Check className="w-8 h-8 text-emerald-600 dark:text-emerald-400 stroke-[2.5]" />
            </div>
          ) : meta.tone === 'failed' ? (
            <div className="w-16 h-16 rounded-full bg-rose-50 dark:bg-rose-500/15 border border-rose-200/70 dark:border-rose-500/30 flex items-center justify-center">
              <XCircle className="w-8 h-8 text-rose-600 dark:text-rose-400 stroke-[2.2]" />
            </div>
          ) : (
            <div className="w-16 h-16 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-200/70 dark:border-amber-500/30 flex items-center justify-center">
              <Clock className="w-8 h-8 text-amber-600 dark:text-amber-400 stroke-[2.2]" />
            </div>
          )}

          <h3 className="text-lg font-bold text-slate-900 dark:text-white">
            {meta.title}
          </h3>
        </div>

        {/* Optional genuine passport photo for Personalization / IPE */}
        {hasAnyPhoto && (
          <div className="flex justify-center">
            <ProtectedResultPhoto
              url={photoUrl}
              downloadUrl={lookup.result_photo_document?.download_url || null}
              downloadFilename={lookup.result_photo_document?.original_name || `photo_${lookup.tracking_id}.jpg`}
              directDataUri={directPhoto}
              alt={`${lookup.name || lookup.tracking_id} photograph`}
              className="w-20 h-20 rounded-xl object-cover object-top border border-slate-200 dark:border-slate-700 shadow-sm"
              meta={{
                identifier: lookup.tracking_id,
                name: lookup.name || undefined,
                trackingId: lookup.new_tracking_id || lookup.tracking_id,
              }}
            />
          </div>
        )}

        {/* Monospace Preformatted Summary Box (exact match to TheGreenDome popup) */}
        <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 p-4 font-mono text-[12.5px] leading-relaxed text-slate-800 dark:text-slate-100 space-y-1">
          {summaryRows.map(row => (
            <div key={row.label} className="grid grid-cols-[126px_1fr] gap-2 items-start">
              <span className="text-slate-600 dark:text-slate-400 whitespace-nowrap">{row.label}</span>
              <span className="font-semibold text-slate-900 dark:text-white break-words">
                {row.value}
              </span>
            </div>
          ))}

          {summaryRows.length <= 1 && lookup.reply && (
            <p className="font-sans text-xs text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-200/70 dark:border-slate-800 mt-2">
              {lookup.reply}
            </p>
          )}
        </div>

        {/* Action Buttons: Copy Result, optional Slip, Close */}
        <div className="space-y-2.5">
          {meta.tone === 'success' && onOpenSlip && (
            <button
              type="button"
              onClick={onOpenSlip}
              className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition"
            >
              <Download className="w-4 h-4" />
              <span>Slip</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-2 transition"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Copied!</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                <span>Copy Result</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition shadow-sm"
          >
            <span>Close</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
