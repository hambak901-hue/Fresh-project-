/**
 * @file src/components/hacos/HacosHeader.tsx
 */

import React from 'react';
import { RefreshCw, ShieldCheck, Globe2 } from 'lucide-react';
import type { HacosActorContext, HacosFeatureFlags, HacosSectionKey } from '../../types/hacos';
import { getHacosRoleLabel } from '../../lib/hacos/permissions';
import { HacosBreadcrumbs } from './HacosBreadcrumbs';
import { HacosStatusBadge } from './HacosStatusBadge';

interface HacosHeaderProps {
  section: HacosSectionKey;
  actor: HacosActorContext;
  flags: HacosFeatureFlags;
  detailLabel?: string | null;
  refreshing?: boolean;
  onRefresh: () => void;
  onNavigateSection: (sec: HacosSectionKey) => void;
}

export function HacosHeader({
  section,
  actor,
  flags,
  detailLabel,
  refreshing = false,
  onRefresh,
  onNavigateSection,
}: HacosHeaderProps) {
  const currencyByCountry: Record<string, string> = { NG: 'NGN', GH: 'GHS', KE: 'KES' };
  const countryCode = (actor.country_scope || 'NG').toUpperCase();
  const countryCurrency = currencyByCountry[countryCode] || '';

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-6 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <HacosBreadcrumbs
            section={section}
            detailLabel={detailLabel}
            onNavigateSection={onNavigateSection}
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
              HAMBAK Executive Operating System (HACOS)
            </h2>
            <HacosStatusBadge
              label={flags.hacos_master_enabled ? 'Operational' : 'Module Disabled'}
              tone={flags.hacos_master_enabled ? 'emerald' : 'red'}
            />
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-3xl">
            Enterprise governance and AI Company OS: corporate departments, positions, human and non-login AI workforce, encrypted multi-provider gateway, tool registry, approval queues, budgets, and tamper-evident audit ledger.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs">
            <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <div className="leading-tight">
              <p className="text-[10px] font-mono uppercase text-slate-500 dark:text-slate-400">Active Governance Role</p>
              <p className="font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                {getHacosRoleLabel(actor.hacos_role)}
              </p>
            </div>
          </div>

          <div className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs">
            <Globe2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div className="leading-tight">
              <p className="text-[10px] font-mono uppercase text-slate-500 dark:text-slate-400">Country Scope</p>
              <p className="font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                {countryCurrency ? `${countryCode} (${countryCurrency})` : countryCode}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="px-3 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>
    </div>
  );
}
