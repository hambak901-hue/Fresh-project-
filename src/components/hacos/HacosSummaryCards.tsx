/**
 * @file src/components/hacos/HacosSummaryCards.tsx
 */

import React from 'react';

export interface HacosSummaryCardItem {
  id: string;
  label: string;
  value: string | number;
  helper: string;
  icon: React.FC<{ className?: string }>;
  tone?: 'default' | 'emerald' | 'indigo' | 'amber';
  onClick?: () => void;
}

interface HacosSummaryCardsProps {
  items: HacosSummaryCardItem[];
}

const ICON_TONE: Record<NonNullable<HacosSummaryCardItem['tone']>, string> = {
  default: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
  emerald: 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  indigo: 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-400',
  amber: 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400',
};

export function HacosSummaryCards({ items }: HacosSummaryCardsProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {items.map(item => {
        const Icon = item.icon;
        const tone = item.tone || 'default';
        const inner = (
          <>
            <div className="min-w-0 space-y-1 text-left">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {item.label}
              </p>
              <p className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight tabular-nums">
                {item.value}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                {item.helper}
              </p>
            </div>
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${ICON_TONE[tone]}`}>
              <Icon className="w-5 h-5" />
            </div>
          </>
        );

        if (item.onClick) {
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 rounded-2xl p-4 sm:p-5 flex items-start justify-between gap-3 transition text-left"
            >
              {inner}
            </button>
          );
        }

        return (
          <div
            key={item.id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex items-start justify-between gap-3"
          >
            {inner}
          </div>
        );
      })}
    </div>
  );
}
