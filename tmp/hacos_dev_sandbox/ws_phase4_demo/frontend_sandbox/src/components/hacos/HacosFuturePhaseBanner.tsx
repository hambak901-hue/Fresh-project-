/**
 * @file src/components/hacos/HacosFuturePhaseBanner.tsx
 * Honest executive runtime status banner reflecting live governance and AI inference health.
 */

import React from 'react';
import { AlertTriangle, CheckCircle2, Lock } from 'lucide-react';

interface HacosFuturePhaseBannerProps {
  title?: string;
  message?: string;
  tone?: 'healthy' | 'warning' | 'locked';
  action?: React.ReactNode;
}

const TONE_STYLES: Record<
  NonNullable<HacosFuturePhaseBannerProps['tone']>,
  { wrapper: string; iconWrap: string; title: string; message: string }
> = {
  healthy: {
    wrapper: 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30',
    iconWrap: 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300',
    title: 'text-emerald-950 dark:text-emerald-100',
    message: 'text-emerald-900/80 dark:text-emerald-200/85',
  },
  warning: {
    wrapper: 'bg-amber-50/80 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30',
    iconWrap: 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300',
    title: 'text-amber-950 dark:text-amber-100',
    message: 'text-amber-900/85 dark:text-amber-200/85',
  },
  locked: {
    wrapper: 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800',
    iconWrap: 'bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
    title: 'text-slate-900 dark:text-white',
    message: 'text-slate-600 dark:text-slate-400',
  },
};

export function HacosFuturePhaseBanner({
  title = 'HACOS Executive Operating System',
  message = 'Governance, organization structure, and safe tools are operational.',
  tone = 'locked',
  action,
}: HacosFuturePhaseBannerProps) {
  const styles = TONE_STYLES[tone];
  const Icon = tone === 'healthy' ? CheckCircle2 : tone === 'warning' ? AlertTriangle : Lock;

  return (
    <div className={`border rounded-2xl p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${styles.wrapper}`}>
      <div className="flex items-start gap-3 min-w-0">
        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${styles.iconWrap}`}>
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0 space-y-0.5">
          <p className={`text-xs font-bold ${styles.title}`}>{title}</p>
          <p className={`text-xs leading-relaxed ${styles.message}`}>{message}</p>
        </div>
      </div>
      {action && <div className="flex flex-wrap items-center gap-2 shrink-0 sm:pt-0.5">{action}</div>}
    </div>
  );
}
