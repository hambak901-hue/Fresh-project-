/**
 * @file src/pages/admin/hacos/HacosAuditPreviewPanel.tsx
 * Phase C — Tamper-Evident Hash-Chained Audit Ledger Viewer
 */

import React, { useEffect, useState, useCallback } from 'react';
import { ShieldCheck, ShieldAlert } from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import type { HacosAuditResponse } from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosAuditPreviewPanelProps {
  refreshSignal: number;
}

export function HacosAuditPreviewPanel({ refreshSignal }: HacosAuditPreviewPanelProps) {
  const [data, setData] = useState<HacosAuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAudit = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getAuditEvents(50);
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load HACOS audit trail.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAudit();
  }, [loadAudit, refreshSignal]);

  if (loading) return <HacosLoadingState label="Verifying SHA-256 governance audit chain..." />;
  if (error || !data) {
    return <HacosErrorState message={error || 'Audit stream unavailable.'} onRetry={loadAudit} />;
  }

  return (
    <HacosDataPanel
      title="Tamper-Evident HACOS Audit Ledger"
      description="Append-only governance events linked via sequential SHA-256 hashes (secrets and PII redacted)."
      actions={
        <div className="flex items-center gap-2">
          {data.chain_integrity.verified ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
              <ShieldCheck className="w-4 h-4" />
              <span>Chain Verified ({data.chain_integrity.checked_events} events)</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 dark:text-red-400 whitespace-nowrap">
              <ShieldAlert className="w-4 h-4" />
              <span>Chain Alert (Seq #{data.chain_integrity.broken_seq})</span>
            </span>
          )}
        </div>
      }
    >
      {data.events.length === 0 ? (
        <HacosEmptyState
          title="No Governance Events Recorded Yet"
          description="Governance mutations, feature flag updates, and denied authorization attempts are automatically written here."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-3">Seq</th>
                <th className="py-2 pr-3">Timestamp (UTC)</th>
                <th className="py-2 pr-3">Actor</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2 pr-3">Result</th>
                <th className="py-2">Event Hash (Prefix)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
              {data.events.map(ev => (
                <tr key={ev.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                  <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    #{ev.seq_no}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {ev.created_at_utc}
                  </td>
                  <td className="py-2.5 pr-3">
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {ev.actor_name || ev.actor_email || ev.actor_type}
                    </p>
                    <p className="text-[10px] font-mono text-slate-500">
                      {ev.actor_platform_role || ev.actor_type}
                    </p>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] font-semibold text-slate-900 dark:text-white">
                    {ev.action}
                    {ev.resource_id && (
                      <span className="block text-[10px] font-normal text-slate-500">
                        {ev.resource_type}: {ev.resource_id}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    <HacosStatusBadge
                      label={ev.result_status}
                      tone={
                        ev.result_status === 'success'
                          ? 'emerald'
                          : ev.result_status === 'denied' || ev.result_status === 'blocked'
                          ? 'amber'
                          : 'red'
                      }
                    />
                  </td>
                  <td className="py-2.5 font-mono text-[10px] text-slate-500 whitespace-nowrap">
                    {String(ev.event_hash || 'pending_sha256').slice(0, 16)}&hellip;
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </HacosDataPanel>
  );
}
