import React from 'react';
import { Eye, FileText, Loader2, Star } from 'lucide-react';
import { SlipTemplateItem } from '../../../types';

interface SlipFormatPickerProps {
  slips: SlipTemplateItem[];
  selectedSlip: SlipTemplateItem | null;
  loading?: boolean;
  emptyMessage?: string;
  getPrice: (slip: SlipTemplateItem) => number;
  onSelect: (slipId: string) => void;
  onPreviewSpecimen: (slip: SlipTemplateItem) => void;
  stepLabel?: string;
}

function shortenSlipName(name: string): string {
  const cleaned = String(name || '')
    .replace(/\bNIN\b/gi, '')
    .replace(/\bBVN\b/gi, '')
    .replace(/\bSlip\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || name;
}

export const SlipFormatPicker: React.FC<SlipFormatPickerProps> = ({
  slips,
  selectedSlip,
  loading = false,
  emptyMessage = 'No active slip formats are currently available. Please contact support.',
  getPrice,
  onSelect,
  onPreviewSpecimen,
  stepLabel = 'Step 1: Choose Slip Format',
}) => {
  if (loading) {
    return (
      <div className="flex items-center gap-2 px-3.5 py-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
        <span>Loading slip formats...</span>
      </div>
    );
  }

  if (slips.length === 0) {
    return (
      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 text-xs text-amber-800 dark:text-amber-300">
        {emptyMessage}
      </div>
    );
  }

  const gridColsClass =
    slips.length <= 3
      ? 'grid-cols-3'
      : slips.length === 4
      ? 'grid-cols-2 sm:grid-cols-4'
      : 'grid-cols-3 sm:grid-cols-5';

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
          {stepLabel}
        </span>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Click to select format
        </span>
      </div>

      {/* Horizontal Thumbnail Card Grid */}
      <div role="radiogroup" aria-label={stepLabel} className={`grid ${gridColsClass} gap-2`}>
        {slips.map(slip => {
          const isSelected = selectedSlip?.id === slip.id;
          const slipPrice = getPrice(slip);
          const shortTitle = shortenSlipName(slip.name);
          return (
            <button
              key={slip.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => onSelect(slip.id)}
              className={`group relative rounded-xl p-2 border text-center transition-all flex flex-col items-center justify-between gap-1.5 min-h-[100px] ${
                isSelected
                  ? 'bg-blue-50/90 dark:bg-blue-500/15 border-blue-600 dark:border-blue-400 ring-1 ring-blue-600/30 shadow-xs'
                  : 'bg-slate-50/70 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-slate-600'
              }`}
            >
              <div className="w-11 h-8 rounded-lg overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                {slip.demo_image_url ? (
                  <img
                    src={slip.demo_image_url}
                    alt={slip.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                    onError={e => {
                      const img = e.currentTarget;
                      img.onerror = null;
                      img.style.display = 'none';
                    }}
                  />
                ) : (
                  <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                )}
              </div>

              <div className="w-full min-w-0 space-y-0.5">
                <div
                  className={`text-[11px] font-bold truncate ${
                    isSelected
                      ? 'text-blue-900 dark:text-white'
                      : 'text-slate-800 dark:text-slate-200'
                  }`}
                  title={slip.name}
                >
                  {shortTitle}
                </div>
                <div className="text-[11px] font-extrabold font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                  ₦{slipPrice.toLocaleString('en-NG')}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Slip Detail & Specimen Zoom Bar */}
      {selectedSlip && (
        <div className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                  {selectedSlip.name}
                </span>
                {(selectedSlip.is_recommended || selectedSlip.badge) && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 dark:text-blue-300">
                    {selectedSlip.is_recommended && <Star className="w-3 h-3 fill-current" />}
                    <span>{selectedSlip.badge || 'Recommended'}</span>
                  </span>
                )}
              </div>
              {selectedSlip.description && (
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                  {selectedSlip.description}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => onPreviewSpecimen(selectedSlip)}
              className="shrink-0 min-h-[34px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 text-[11px] font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 transition whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Preview Specimen</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
