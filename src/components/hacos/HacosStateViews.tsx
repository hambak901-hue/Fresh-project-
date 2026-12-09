/**
 * @file src/components/hacos/HacosStateViews.tsx
 * Loading, Empty, Error, Access Denied, Disabled Module & Disabled Subsection views.
 */

import React from 'react';
import { Loader2, AlertCircle, Lock, ShieldOff, PowerOff, RefreshCw, Inbox } from 'lucide-react';

export function HacosLoadingState({ label = 'Loading HACOS governance data...' }: { label?: string }) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 flex flex-col items-center justify-center gap-3 text-slate-600 dark:text-slate-400">
      <Loader2 className="w-6 h-6 animate-spin text-indigo-600 dark:text-indigo-400" />
      <p className="text-xs font-medium">{label}</p>
    </div>
  );
}

export function HacosEmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="bg-slate-50 dark:bg-slate-950/60 border border-dashed border-slate-300 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
      <Inbox className="w-7 h-7 text-slate-400 mx-auto" />
      <p className="text-xs font-semibold text-slate-900 dark:text-white">{title}</p>
      <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">{description}</p>
    </div>
  );
}

export function HacosErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-500/30 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
          <AlertCircle className="w-5 h-5" />
        </div>
        <div className="space-y-0.5">
          <p className="text-xs font-bold text-slate-900 dark:text-white">Unable to Load Governance Data</p>
          <p className="text-xs text-slate-600 dark:text-slate-400">{message}</p>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition shrink-0 whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      )}
    </div>
  );
}

export function HacosAccessDeniedView({
  title = 'Access Denied',
  message = 'You do not have permission to view this HACOS governance workspace.',
}: {
  title?: string;
  message?: string;
}) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-500/30 rounded-2xl p-8 text-center space-y-3">
      <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center justify-center mx-auto">
        <ShieldOff className="w-5 h-5" />
      </div>
      <h3 className="text-sm font-bold text-slate-900 dark:text-white">{title}</h3>
      <p className="text-xs text-slate-600 dark:text-slate-400 max-w-lg mx-auto leading-relaxed">{message}</p>
    </div>
  );
}

export function HacosDisabledModuleView({
  isCeo,
  onOpenSettings,
}: {
  isCeo: boolean;
  onOpenSettings?: () => void;
}) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-500/30 rounded-2xl p-8 text-center space-y-3">
      <div className="w-11 h-11 rounded-xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
        <PowerOff className="w-5 h-5" />
      </div>
      <h3 className="text-sm font-bold text-slate-900 dark:text-white">HACOS Module Disabled by CEO Kill Switch</h3>
      <p className="text-xs text-slate-600 dark:text-slate-400 max-w-lg mx-auto leading-relaxed">
        The HACOS Executive Operating System master feature flag is currently turned off. Operational HACOS endpoints are enforced offline until re-enabled by the CEO.
      </p>
      {isCeo && onOpenSettings && (
        <div className="pt-2">
          <button
            type="button"
            onClick={onOpenSettings}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-semibold transition whitespace-nowrap"
          >
            Open CEO Recovery Settings
          </button>
        </div>
      )}
    </div>
  );
}

export function HacosDisabledSubsectionView({
  subsectionLabel,
  isCeo,
  onOpenSettings,
}: {
  subsectionLabel: string;
  isCeo: boolean;
  onOpenSettings?: () => void;
}) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
      <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center mx-auto">
        <Lock className="w-5 h-5" />
      </div>
      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
        {subsectionLabel} Subsection Disabled
      </h3>
      <p className="text-xs text-slate-600 dark:text-slate-400 max-w-lg mx-auto leading-relaxed">
        This HACOS subsection is currently turned off by governance feature flags. Server endpoints for this view remain blocked until re-enabled by the CEO.
      </p>
      {isCeo && onOpenSettings && (
        <div className="pt-2">
          <button
            type="button"
            onClick={onOpenSettings}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-semibold transition whitespace-nowrap"
          >
            Manage Flags in Settings
          </button>
        </div>
      )}
    </div>
  );
}
