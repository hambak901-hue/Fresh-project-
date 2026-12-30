/**
 * @file src/components/private-ai/StudioManageViews.tsx
 * Knowledge base approval/re-indexing, AI usage & audit logs, and system settings
 * (including the master Private Local Models Only toggle and VPS/GPU readiness checklist).
 */

import React, { useEffect, useState } from 'react';
import { Check, Download, RefreshCw, Save, Search, ShieldCheck, X } from 'lucide-react';
import { privateAiStudioApi } from '../../lib/privateAiStudioApi';
import type {
  StudioAuditLog,
  StudioInferenceJob,
  StudioKnowledgeHit,
  StudioKnowledgeSource,
  StudioSettings,
  StudioUsageLogsResponse,
  StudioViewSection,
} from './types';

interface StudioManageViewsProps {
  section: Extract<StudioViewSection, 'knowledge' | 'logs' | 'settings'>;
  settings: StudioSettings | null;
  onSettingsUpdated: (next: StudioSettings) => void;
}

export const StudioManageViews: React.FC<StudioManageViewsProps> = ({
  section,
  settings,
  onSettingsUpdated,
}) => {
  const [sources, setSources] = useState<StudioKnowledgeSource[]>([]);
  const [logs, setLogs] = useState<StudioAuditLog[]>([]);
  const [usageSummary, setUsageSummary] = useState<StudioUsageLogsResponse['summary'] | null>(null);
  const [inferenceJobs, setInferenceJobs] = useState<StudioInferenceJob[]>([]);
  const [kbQuery, setKbQuery] = useState('');
  const [kbHits, setKbHits] = useState<StudioKnowledgeHit[]>([]);
  const [kbSearching, setKbSearching] = useState(false);
  const [draft, setDraft] = useState<StudioSettings>(
    settings || {
      private_local_models_only: true,
      storage_quota_mb: 0,
      chunk_size_mb: 10,
      retention_days_conversations: 180,
      retention_days_uploads: 7,
      allow_mock_test_adapter: true,
    }
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (settings) setDraft(settings);
  }, [settings]);

  useEffect(() => {
    setNotice(null);
    setError(null);
    if (section === 'knowledge') {
      privateAiStudioApi
        .listKnowledgeSources()
        .then((res) => setSources(res.sources))
        .catch((err) => setError(err?.message || 'Failed to load knowledge sources.'));
    } else if (section === 'logs') {
      privateAiStudioApi
        .listUsageLogs()
        .then((res) => {
          setUsageSummary(res.summary);
          setInferenceJobs(res.jobs || []);
          setLogs(res.audit_logs || []);
        })
        .catch(() => {
          privateAiStudioApi
            .listAuditLogs()
            .then((res) => setLogs(res.logs))
            .catch((err) => setError(err?.message || 'Failed to load usage & audit logs.'));
        });
    }
  }, [section]);

  const handleDecision = async (id: string, status: 'approved' | 'rejected') => {
    setError(null);
    try {
      const res = await privateAiStudioApi.decideKnowledgeSource(id, status);
      setSources((prev) => prev.map((s) => (s.id === id ? res.source : s)));
      setNotice(`Source marked ${status}.`);
    } catch (err: any) {
      setError(err?.message || 'Update failed.');
    }
  };

  const handleReindex = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await privateAiStudioApi.reindexKnowledge();
      setSources(res.sources);
      setNotice(`Re-hashed ${res.reindexed} approved knowledge sources.`);
    } catch (err: any) {
      setError(err?.message || 'Re-index failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncHacos = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await privateAiStudioApi.syncHacosKnowledge();
      setSources(res.sources);
      setNotice(`Synced ${res.added} new and ${res.updated} updated HACOS docs (${res.total_sources} total sources, ${res.total_chunks} searchable chunks). Zero paid embedding API used.`);
    } catch (err: any) {
      setError(err?.message || 'HACOS knowledge sync failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleKbSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kbQuery.trim()) return;
    setKbSearching(true);
    setError(null);
    try {
      const res = await privateAiStudioApi.searchKnowledge(kbQuery.trim(), 6);
      setKbHits(res.results || []);
    } catch (err: any) {
      setError(err?.message || 'Knowledge search failed.');
    } finally {
      setKbSearching(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await privateAiStudioApi.updateSettings(draft);
      onSettingsUpdated(res.settings);
      setNotice('System settings saved and audit-logged.');
    } catch (err: any) {
      setError(err?.message || 'Failed to save settings.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#131314] text-[#E3E3E3] px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-[22px] font-semibold tracking-tight text-white">
              {section === 'knowledge' && 'Knowledge base'}
              {section === 'logs' && 'AI usage & audit logs'}
              {section === 'settings' && 'System settings'}
            </h2>
            <p className="text-[13px] text-[#9AA0A6] mt-1">
              {section === 'knowledge' && 'Approve sources for retrieval with version hashes; secrets and PII are excluded.'}
              {section === 'logs' && 'Immutable record of model uploads, node registrations, chat actions, and patch approvals.'}
              {section === 'settings' && 'Control privacy policy, quotas, retention, and VPS/GPU upgrade readiness.'}
            </p>
          </div>
          {section === 'knowledge' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSyncHacos}
                disabled={busy}
                className="h-9 px-4 rounded-full bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[12.5px] font-medium inline-flex items-center gap-2 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Sync HACOS Docs</span>
              </button>
              <button
                type="button"
                onClick={handleReindex}
                disabled={busy}
                className="h-9 px-4 rounded-full bg-[#2E3033] hover:bg-[#3A3C40] text-white text-[12.5px] inline-flex items-center gap-2"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>Re-index approved</span>
              </button>
            </div>
          )}
        </div>

        {notice && (
          <div className="px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-400/25 text-emerald-200 text-[12.5px]">
            {notice}
          </div>
        )}
        {error && (
          <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-400/25 text-red-200 text-[12.5px]">
            {error}
          </div>
        )}

        {/* KNOWLEDGE BASE */}
        {section === 'knowledge' && (
          <div className="space-y-4">
            <form onSubmit={handleKbSearch} className="p-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-3">
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#8E918F] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={kbQuery}
                    onChange={(e) => setKbQuery(e.target.value)}
                    placeholder="Test local citation retrieval across approved HAMBAK docs..."
                    className="w-full h-10 pl-10 pr-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={kbSearching}
                  className="h-10 px-4 rounded-full bg-[#2E3033] hover:bg-[#3A3C40] text-white text-[12.5px] font-medium"
                >
                  {kbSearching ? 'Searching...' : 'Search citations'}
                </button>
              </div>
              {kbHits.length > 0 && (
                <div className="space-y-2 pt-1">
                  {kbHits.map((hit) => (
                    <div key={hit.chunk_id} className="p-3 rounded-xl bg-[#131314] border border-white/[0.06] space-y-1">
                      <p className="text-[12px] text-white font-medium">
                        [{hit.citation}] {hit.title}{' '}
                        <span className="font-mono text-[#8E918F] text-[11px]">· score {hit.score}</span>
                      </p>
                      <p className="text-[12px] text-[#9AA0A6] leading-relaxed">{hit.snippet}</p>
                    </div>
                  ))}
                </div>
              )}
            </form>

            <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] divide-y divide-white/[0.06]">
              {sources.length === 0 ? (
                <p className="p-6 text-[13px] text-[#9AA0A6]">
                  No indexed sources yet. Click <strong>Sync HACOS Docs</strong> above to index your published HAMBAK knowledge documents locally with SHA-256 incremental hashing (zero paid embedding API).
                </p>
              ) : (
                sources.map((src) => (
                  <div key={src.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-medium text-white">{src.title}</p>
                      <p className="text-[11.5px] font-mono text-[#8E918F] truncate mt-0.5">{src.source_key}</p>
                      <p className="text-[11.5px] text-[#9AA0A6] mt-1 tabular-nums">
                        {src.source_type} · {src.chunk_count} chunks · sha256 {src.version_hash.slice(0, 12)}… · {src.approval_status}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {src.approval_status !== 'approved' && (
                        <button
                          type="button"
                          onClick={() => handleDecision(src.id, 'approved')}
                          className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[12px] inline-flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>
                      )}
                      {src.approval_status !== 'rejected' && (
                        <button
                          type="button"
                          onClick={() => handleDecision(src.id, 'rejected')}
                          className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-red-500/20 text-[#C4C7C5] hover:text-red-200 text-[12px] inline-flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* UNIFIED USAGE, LIFECYCLE & AUDIT LOGS */}
        {section === 'logs' && (
          <div className="space-y-4">
            {usageSummary && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {[
                  ['Downloaded', usageSummary.downloaded_models],
                  ['Compatible LLMs', usageSummary.compatible_llm_models],
                  ['Projector Only', usageSummary.projector_only_models],
                  ['Nodes Online / Off', `${usageSummary.online_nodes} / ${usageSummary.offline_nodes}`],
                  ['Done / Fail / Cancel', `${usageSummary.jobs_completed} / ${usageSummary.jobs_failed} / ${usageSummary.jobs_cancelled}`],
                ].map(([label, val]) => (
                  <div key={String(label)} className="p-3.5 rounded-2xl bg-[#1E1F20] border border-white/[0.08]">
                    <p className="text-[11px] text-[#8E918F]">{label}</p>
                    <p className="text-[18px] font-semibold text-white tabular-nums mt-1">{val}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] overflow-x-auto">
              <div className="px-4 py-3 border-b border-white/[0.08]">
                <h3 className="text-[13.5px] font-semibold text-white">Inference queue history</h3>
              </div>
              {inferenceJobs.length === 0 ? (
                <p className="p-5 text-[12.5px] text-[#9AA0A6]">No pull-queue inference jobs recorded yet.</p>
              ) : (
                <table className="w-full text-left text-[12px]">
                  <thead className="border-b border-white/[0.08] text-[#9AA0A6]">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Request ID</th>
                      <th className="px-4 py-2.5 font-medium">Source / Model</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium">Tokens / Speed</th>
                      <th className="px-4 py-2.5 font-medium">Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {inferenceJobs.map((j) => (
                      <tr key={j.id}>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-white">{j.id}</td>
                        <td className="px-4 py-2.5 text-[#C4C7C5]">
                          {j.request_source} · <span className="text-white">{j.model_name || '—'}</span>
                        </td>
                        <td className="px-4 py-2.5 capitalize text-[#E3E3E3]">{j.status}</td>
                        <td className="px-4 py-2.5 tabular-nums font-mono text-[#C4C7C5]">
                          {j.total_tokens} tok {j.tokens_per_sec ? `· ${j.tokens_per_sec} tok/s` : ''} {j.latency_ms ? `· ${j.latency_ms}ms` : ''}
                        </td>
                        <td className="px-4 py-2.5 text-red-300 text-[11px] max-w-[220px] truncate">{j.error_message || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] overflow-x-auto">
              <div className="px-4 py-3 border-b border-white/[0.08]">
                <h3 className="text-[13.5px] font-semibold text-white">Audit trail</h3>
              </div>
              {logs.length === 0 ? (
                <p className="p-6 text-[13px] text-[#9AA0A6]">No audit events yet.</p>
              ) : (
                <table className="w-full text-left text-[12.5px]">
                  <thead className="border-b border-white/[0.08] text-[#9AA0A6]">
                    <tr>
                      <th className="px-4 py-3 font-medium">Timestamp</th>
                      <th className="px-4 py-3 font-medium">Action</th>
                      <th className="px-4 py-3 font-medium">Target</th>
                      <th className="px-4 py-3 font-medium">Actor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {logs.map((log) => (
                      <tr key={log.id}>
                        <td className="px-4 py-2.5 text-[#9AA0A6] tabular-nums whitespace-nowrap">
                          {new Date(log.created_at).toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[12px] text-white">{log.action}</td>
                        <td className="px-4 py-2.5 font-mono text-[12px] text-[#C4C7C5]">
                          {log.target_type}:{log.target_id}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11.5px] text-[#8E918F]">{log.actor_user_id}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* SETTINGS */}
        {section === 'settings' && (
          <div className="space-y-5">
            <form
              onSubmit={handleSaveSettings}
              className="p-6 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-5"
            >
              <label className="flex items-start justify-between gap-4 cursor-pointer pb-4 border-b border-white/[0.08]">
                <div>
                  <p className="text-[14px] font-medium text-white">Private Local Models Only</p>
                  <p className="text-[12.5px] text-[#9AA0A6] mt-0.5">
                    When enabled, external API nodes and third-party fallbacks are strictly rejected. Zero prompts leave HAMBAK infrastructure.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={draft.private_local_models_only}
                  onChange={(e) => setDraft({ ...draft, private_local_models_only: e.target.checked })}
                  className="mt-1 w-5 h-5 accent-[#2F6FED]"
                />
              </label>

              <label className="flex items-start justify-between gap-4 cursor-pointer pb-4 border-b border-white/[0.08]">
                <div>
                  <p className="text-[14px] font-medium text-white">Allow Mock Test Adapter</p>
                  <p className="text-[12.5px] text-[#9AA0A6] mt-0.5">
                    Permits clearly labelled mock responses for interface testing before a real runtime node is connected.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={draft.allow_mock_test_adapter}
                  onChange={(e) => setDraft({ ...draft, allow_mock_test_adapter: e.target.checked })}
                  className="mt-1 w-5 h-5 accent-[#2F6FED]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1.5">
                  <span className="text-[12px] text-[#C4C7C5]">Storage quota MB (0 = unlimited)</span>
                  <input
                    type="number"
                    min={0}
                    value={draft.storage_quota_mb}
                    onChange={(e) => setDraft({ ...draft, storage_quota_mb: Number(e.target.value) })}
                    className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-[12px] text-[#C4C7C5]">Upload chunk size (MB)</span>
                  <input
                    type="number"
                    min={1}
                    max={128}
                    value={draft.chunk_size_mb}
                    onChange={(e) => setDraft({ ...draft, chunk_size_mb: Number(e.target.value) })}
                    className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-[12px] text-[#C4C7C5]">Conversation retention (days)</span>
                  <input
                    type="number"
                    min={7}
                    max={3650}
                    value={draft.retention_days_conversations}
                    onChange={(e) => setDraft({ ...draft, retention_days_conversations: Number(e.target.value) })}
                    className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-[12px] text-[#C4C7C5]">Abandoned upload retention (days)</span>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={draft.retention_days_uploads}
                    onChange={(e) => setDraft({ ...draft, retention_days_uploads: Number(e.target.value) })}
                    className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="h-10 px-5 rounded-full bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[13px] font-medium inline-flex items-center gap-2"
              >
                <Save className="w-4 h-4" />
                <span>Save settings</span>
              </button>
            </form>

            <div className="p-6 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-3">
              <div className="flex items-center gap-2 text-white">
                <ShieldCheck className="w-4 h-4 text-[#C4C7C5]" />
                <h3 className="text-[14px] font-semibold">VPS / GPU upgrade readiness checklist</h3>
              </div>
              <ul className="space-y-1.5 text-[12.5px] text-[#9AA0A6] list-disc pl-5">
                <li>Run the additive SQL migration (`2026_12_private_ai_studio_upgrade.sql`) on cPanel MySQL 8.0.</li>
                <li>Verify private storage root resolves outside `public_html` with writable permissions.</li>
                <li>Install `llama.cpp`, `Ollama`, or `vLLM` on your local machine, VPS, or dedicated GPU node.</li>
                <li>Protect the node behind TLS and register it under Model Management → Runtime nodes.</li>
                <li>Keep model metadata and chat history inside HAMBAK while moving only inference compute.</li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
