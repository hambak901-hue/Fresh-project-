/**
 * @file src/components/hacos/HacosCosProcessingSteps.tsx
 * Renders only real, backend-emitted processing stages for Chief of Staff replies.
 * Never fabricates steps, percentages, or simulated audits.
 */

import React, { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Loader2, Minus, AlertCircle } from 'lucide-react';
import type { HacosCosProcessingStage } from '../../types/hacos';

interface HacosCosProcessingStepsProps {
  stages: HacosCosProcessingStage[];
  active?: boolean;
  defaultOpen?: boolean;
}

export function HacosCosProcessingSteps({
  stages,
  active = false,
  defaultOpen = false,
}: HacosCosProcessingStepsProps) {
  const [open, setOpen] = useState(defaultOpen || active);

  if (!stages || stages.length === 0) return null;

  const isExpanded = active || open;
  const activeStage = stages[stages.length - 1];

  return (
    <div className="text-xs text-slate-600 dark:text-slate-400">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="inline-flex items-center gap-1.5 py-1 text-left font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition"
      >
        {active ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600 dark:text-indigo-400 shrink-0" />
        ) : isExpanded ? (
          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
        )}
        <span className="truncate max-w-[300px] sm:max-w-[520px]">
          {active ? activeStage?.message || 'Processing request...' : `${stages.length} live check${stages.length === 1 ? '' : 's'} completed`}
        </span>
      </button>

      {isExpanded && (
        <ul className="mt-1.5 pl-1 space-y-1">
          {stages.map((st, idx) => (
            <li key={`${st.stage}-${idx}`} className="flex items-start gap-2 text-[12px] leading-snug">
              {st.status === 'active' ? (
                <Loader2 className="w-3.5 h-3.5 mt-0.5 animate-spin text-indigo-600 dark:text-indigo-400 shrink-0" />
              ) : st.status === 'done' ? (
                <Check className="w-3.5 h-3.5 mt-0.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : st.status === 'error' ? (
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : (
                <Minus className="w-3.5 h-3.5 mt-0.5 text-slate-400 shrink-0" />
              )}
              <span className={st.status === 'active' ? 'text-slate-900 dark:text-slate-100 font-medium' : 'text-slate-600 dark:text-slate-400'}>
                {st.message}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
