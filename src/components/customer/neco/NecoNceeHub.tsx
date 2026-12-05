/**
 * @file NecoNceeHub.tsx
 * Unified NECO NCEE Registration Hub switching cleanly between:
 *  - Individual Candidate Registration (Phase 2)
 *  - School Bulk Registration (Phase 3 — Draft Batch, Excel/CSV Import & Multi-Passport Upload)
 */

import React, { useState } from 'react';
import { Building2, GraduationCap, ShieldCheck, UserCheck } from 'lucide-react';
import { NecoNceeIndividualSection } from './NecoNceeIndividualSection';
import { NecoSchoolBulkSection } from './NecoSchoolBulkSection';

type NecoWorkspaceMode = 'individual' | 'school_bulk';

export function NecoNceeHub() {
  const [mode, setMode] = useState<NecoWorkspaceMode>('individual');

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
              Federal Unity Colleges entrance registration — single candidate submissions or school bulk cohorts up to 500 students.
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="NECO Registration Mode"
          className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 self-start lg:self-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'individual'}
            onClick={() => setMode('individual')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition whitespace-nowrap shrink-0 ${
              mode === 'individual'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs border border-slate-200/80 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>Individual Candidate</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'school_bulk'}
            onClick={() => setMode('school_bulk')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition whitespace-nowrap shrink-0 ${
              mode === 'school_bulk'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs border border-slate-200/80 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>School Bulk (Up to 500)</span>
          </button>
        </div>
      </div>

      {mode === 'individual' ? <NecoNceeIndividualSection /> : <NecoSchoolBulkSection />}
    </div>
  );
}
