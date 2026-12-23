/**
 * @file src/components/hacos/HacosStatusBadge.tsx
 * Consistent semantic status badges (light + dark contrast, single-line whitespace-nowrap).
 * Phase 4 isolated demo adds accurate AI provider billing/outage badge helpers.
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

export interface AiProviderBadgeMeta {
  label: string;
  tone: HacosBadgeTone;
  billingActionRequired: boolean;
}

export function resolveAiProviderStatusBadge(code?: string | null): AiProviderBadgeMeta {
  const normalized = (code ?? '').trim().toUpperCase();
  switch (normalized) {
    case '':
    case 'HEALTHY':
    case 'OK':
      return { label: 'Healthy', tone: 'emerald', billingActionRequired: false };
    case 'AI_INSUFFICIENT_CREDITS':
      return { label: 'Credits Exhausted', tone: 'red', billingActionRequired: true };
    case 'AI_SPENDING_LIMIT_REACHED':
      return { label: 'Spending Limit', tone: 'red', billingActionRequired: true };
    case 'AI_AUTH_ERROR':
      return { label: 'Auth Error', tone: 'red', billingActionRequired: false };
    case 'AI_RATE_LIMITED':
      return { label: 'Rate Limited', tone: 'amber', billingActionRequired: false };
    case 'AI_CIRCUIT_OPEN':
    case 'CIRCUIT_OPEN_OR_RATE_LIMITED':
      return { label: 'Circuit Open', tone: 'amber', billingActionRequired: false };
    case 'WAITING_FOR_AI_PROVIDER':
      return { label: 'Waiting for AI', tone: 'indigo', billingActionRequired: false };
    default:
      return { label: 'Unavailable', tone: 'slate', billingActionRequired: false };
  }
}

export function HacosStatusBadge({ label, tone = 'slate' }: HacosStatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-mono font-semibold uppercase tracking-wide whitespace-nowrap ${TONE_MAP[tone]}`}
    >
      {label}
    </span>
  );
}

export function AiProviderStatusBadge({ code }: { code?: string | null }) {
  const meta = resolveAiProviderStatusBadge(code);
  return <HacosStatusBadge label={meta.label} tone={meta.tone} />;
}
