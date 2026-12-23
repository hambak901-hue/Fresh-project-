/**
 * @file NecoNceeHub.tsx
 * Unified NECO NCEE Registration Hub switching cleanly between:
 *  - Individual Candidate Registration (Phase 2)
 *  - School Bulk Registration (Phase 3 — Draft Batch, Excel/CSV Import & Multi-Passport Upload)
 *  - Tracking & Downloads (Phase 6 — Individual History, School Batch Dashboard, Photo Cards & Notifications)
 */

import React, { useEffect, useState } from 'react';
import { Building2, ClipboardList, CreditCard, GraduationCap, ShieldCheck, UserCheck } from 'lucide-react';
import { NecoNceeIndividualSection } from './NecoNceeIndividualSection';
import { NecoSchoolBulkSection } from './NecoSchoolBulkSection';
import { NecoTrackingDashboard } from './NecoTrackingDashboard';
import { NecoPaymentHistorySection } from './NecoPaymentHistorySection';
import { navHistory } from '../../../lib/navigationHistory';

type NecoWorkspaceMode = 'individual' | 'school_bulk' | 'tracking' | 'payments';

function parseHashParams(): { tab: NecoWorkspaceMode | null; ref: string | null } {
  if (typeof window === 'undefined') return { tab: null, ref: null };
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  if (qIdx === -1) return { tab: null, ref: null };
  const params = new URLSearchParams(hash.slice(qIdx + 1));
  const rawTab = (params.get('tab') || '').toLowerCase();
  const ref = params.get('ref');
  if (rawTab === 'tracking' || rawTab === 'school_bulk' || rawTab === 'individual' || rawTab === 'payments') {
    return { tab: rawTab, ref };
  }
  return { tab: null, ref };
}

export function NecoNceeHub() {
  const initial = parseHashParams();
  const initialEntryMode = navHistory.getCurrentEntry().necoMode as NecoWorkspaceMode | undefined;
  const [mode, setMode] = useState<NecoWorkspaceMode>(initial.tab || initialEntryMode || 'individual');
  const [initialRef, setInitialRef] = useState<string | null>(initial.ref);

  const handleSelectMode = (nextMode: NecoWorkspaceMode) => {
    setMode(nextMode);
    const nextUrl = nextMode === 'individual' ? '/#neco-ncee' : `/#neco-ncee?tab=${encodeURIComponent(nextMode)}`;
    navHistory.pushRoute({ phase: '03', customerPage: 'neco_ncee', necoMode: nextMode }, nextUrl);
  };

  useEffect(() => {
    return navHistory.subscribe(({ entry, source }) => {
      if (source !== 'pop' && source !== 'hash') return;
      const parsed = parseHashParams();
      if (parsed.tab) {
        setMode(parsed.tab);
      } else if (
        entry.necoMode &&
        (entry.necoMode === 'individual' ||
          entry.necoMode === 'school_bulk' ||
          entry.necoMode === 'tracking' ||
          entry.necoMode === 'payments')
      ) {
        setMode(entry.necoMode);
      } else if ((entry.url || '').toLowerCase().includes('neco-ncee')) {
        setMode('individual');
      }
      if (parsed.ref !== null) setInitialRef(parsed.ref);
    });
  }, []);

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3.5 sm:px-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-500/10 border border-blue-200/80 dark:border-blue-500/20 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
            <GraduationCap className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
                NECO NCEE Registration Portal
              </h1>
              <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                HAMBAK Manual Desk
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Federal Unity Colleges entrance registration — single submissions, school cohorts up to 500 students, and secure photo card tracking.
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="NECO Registration Mode"
          className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 self-start lg:self-auto overflow-x-auto max-w-full"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'individual'}
            onClick={() => handleSelectMode('individual')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition whitespace-nowrap shrink-0 ${
              mode === 'individual'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs border border-slate-200/80 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>Individual</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'school_bulk'}
            onClick={() => handleSelectMode('school_bulk')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition whitespace-nowrap shrink-0 ${
              mode === 'school_bulk'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs border border-slate-200/80 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>School Bulk</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'tracking'}
            onClick={() => handleSelectMode('tracking')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition whitespace-nowrap shrink-0 ${
              mode === 'tracking'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs border border-slate-200/80 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            <span>Tracking &amp; Downloads</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'payments'}
            onClick={() => handleSelectMode('payments')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition whitespace-nowrap shrink-0 ${
              mode === 'payments'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs border border-slate-200/80 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>Payment History</span>
          </button>
        </div>
      </div>

      {mode === 'individual' ? (
        <NecoNceeIndividualSection />
      ) : mode === 'school_bulk' ? (
        <NecoSchoolBulkSection />
      ) : mode === 'tracking' ? (
        <NecoTrackingDashboard initialRef={initialRef} />
      ) : (
        <NecoPaymentHistorySection />
      )}
    </div>
  );
}

