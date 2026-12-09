/**
 * @file src/components/hacos/HacosFuturePhaseBanner.tsx
 * Honest non-overclaimed status notice separating Phase C Foundation from deferred Phase D+ AI runtime features.
 */

import React from 'react';
import { Lock } from 'lucide-react';

interface HacosFuturePhaseBannerProps {
  title?: string;
  message?: string;
}

export function HacosFuturePhaseBanner({
  title = 'Phase C Foundation Scope — AI Runtime Unavailable',
  message = 'AI Employee accounts, Provider Gateway, Model Registry, Knowledge RAG, Task Engine, 4-Tier Approval Queues, and Scheduled Cron Workers are deferred to Phases D–F and remain locked.',
}: HacosFuturePhaseBannerProps) {
  return (
    <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-start gap-3">
      <div className="w-8 h-8 rounded-lg bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
        <Lock className="w-4 h-4" />
      </div>
      <div className="min-w-0 space-y-0.5">
        <p className="text-xs font-bold text-slate-900 dark:text-white">{title}</p>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{message}</p>
      </div>
    </div>
  );
}
