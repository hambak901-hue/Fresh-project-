/**
 * @file src/components/hacos/HacosHeader.tsx
 */

import React from 'react';
import { RefreshCw } from 'lucide-react';
import type { HacosActorContext, HacosFeatureFlags, HacosSectionKey } from '../../types/hacos';

interface HacosHeaderProps {
  section?: HacosSectionKey;
  actor?: HacosActorContext;
  flags?: HacosFeatureFlags;
  detailLabel?: string | null;
  refreshing?: boolean;
  onRefresh: () => void;
  onNavigateSection?: (sec: HacosSectionKey) => void;
}

export function HacosHeader({ refreshing = false, onRefresh }: HacosHeaderProps) {
  return (
    <div className="flex items-center justify-end">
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
  );
}
