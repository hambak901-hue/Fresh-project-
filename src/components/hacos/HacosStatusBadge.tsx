/**
 * @file src/components/hacos/HacosStatusBadge.tsx
 * Consistent semantic status badges (light + dark contrast, single-line whitespace-nowrap).
 */

import React from 'react';

export type HacosBadgeTone = 'emerald' | 'amber' | 'red' | 'indigo' | 'slate';

interface HacosStatusBadgeProps {
  label: string;
  tone?: HacosBadgeTone;
}

const TONE_MAP: Record<HacosBadgeTone, string> = {
  emerald: 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
  amber: 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30',
  red: 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/30',
  indigo: 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/30',
  slate: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
};

export function HacosStatusBadge({ label, tone = 'slate' }: HacosStatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-mono font-semibold uppercase tracking-wide whitespace-nowrap ${TONE_MAP[tone]}`}
    >
      {label}
    </span>
  );
}
