import React from 'react';
import { Info } from 'lucide-react';

interface ServiceSubmissionCalloutProps {
  title: string;
  description: string;
  exampleLabel?: string;
  exampleText?: string;
  footnote?: string;
}

export const ServiceSubmissionCallout: React.FC<ServiceSubmissionCalloutProps> = ({
  title,
  description,
  exampleLabel,
  exampleText,
  footnote,
}) => {
  return (
    <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900 to-blue-950 text-white p-4 sm:p-5 border border-slate-800 shadow-sm space-y-3">
      <div className="flex items-start gap-2.5">
        <div className="w-6 h-6 rounded-full bg-blue-500/20 border border-blue-400/30 text-blue-300 flex items-center justify-center shrink-0 mt-0.5">
          <Info className="w-3.5 h-3.5" />
        </div>
        <div className="min-w-0 space-y-1">
          <div className="text-xs font-extrabold uppercase tracking-wider text-blue-300">
            {title}
          </div>
          <p className="text-xs sm:text-[13px] text-slate-200 leading-relaxed">
            {description}
          </p>
        </div>
      </div>

      {exampleText && (
        <div className="rounded-xl bg-slate-950/85 border border-slate-800 px-3.5 py-2.5 space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            {exampleLabel || 'Example'}
          </span>
          <div className="font-mono text-xs text-blue-300 break-words tabular-nums">
            {exampleText}
          </div>
        </div>
      )}

      {footnote && (
        <p className="text-[11px] text-slate-300/90 leading-relaxed pt-1 border-t border-slate-800/80">
          {footnote}
        </p>
      )}
    </div>
  );
};
