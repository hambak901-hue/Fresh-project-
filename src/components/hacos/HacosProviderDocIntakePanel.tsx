/**
 * @file src/components/hacos/HacosProviderDocIntakePanel.tsx
 * CEO-facing UI for AI-Independent Provider & API Documentation Intake,
 * Deterministic Endpoint Extraction, Gap Assessment, DEV Task Assignment,
 * Knowledge Base Draft Publishing, and Staging Approval Gate.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Code2,
  FileUp,
  Globe,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { hacosApi } from '../../lib/hacos/api';
import { HacosDataPanel } from './HacosDataPanel';
import { HacosStatusBadge, type HacosBadgeTone } from './HacosStatusBadge';
import { HacosEmptyState } from './HacosStateViews';

interface HacosProviderDocIntakePanelProps {
  isCeo: boolean;
  canManageProviders: boolean;
  canManageKnowledge: boolean;
  onNotice: (notice: { type: 'success' | 'error'; text: string }) => void;
  onKbUpdated?: () => void;
}

type IntakeInputMode = 'file' | 'text' | 'url';

const SERVICE_DOMAINS = [
  'general',
  'identity_nin_bvn',
  'telecom_vtu',
  'payments_wallet',
  'sms_notifications',
  'email_smtp',
  'education_neco',
  'printing_logistics',
  'ai_models',
];

function intakeStatusTone(status: string): HacosBadgeTone {
  switch (status) {
    case 'approved_for_staging':
      return 'emerald';
    case 'awaiting_ceo_approval':
    case 'plan_ready':
    case 'dev_assigned':
      return 'amber';
    case 'rejected':
    case 'archived':
      return 'red';
    default:
      return 'indigo';
  }
}

export function HacosProviderDocIntakePanel({
  isCeo,
  canManageProviders,
  canManageKnowledge,
  onNotice,
  onKbUpdated,
}: HacosProviderDocIntakePanelProps) {
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<{
    capability_status: string;
    ai_model_required: boolean;
    supported_formats: string[];
    max_file_mb: number;
    total_intakes: number;
    by_status: Record<string, number>;
  } | null>(null);
  const [intakes, setIntakes] = useState<Array<Record<string, any>>>([]);
  const [selected, setSelected] = useState<Record<string, any> | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [approvalNote, setApprovalNote] = useState('');

  const [mode, setMode] = useState<IntakeInputMode>('file');
  const [providerName, setProviderName] = useState('');
  const [serviceDomain, setServiceDomain] = useState('general');
  const [contentText, setContentText] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [filename, setFilename] = useState('');
  const [fileBase64, setFileBase64] = useState('');
  const [notes, setNotes] = useState('');
  const [createDevTask, setCreateDevTask] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, list] = await Promise.all([
        hacosApi.getProviderIntakeOverview(),
        hacosApi.listProviderIntakes(undefined, 50),
      ]);
      setOverview(ov);
      setIntakes(list.intakes || []);
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Unable to load Provider API Documentation Intake.' });
    } finally {
      setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openDetail = async (idOrCode: string) => {
    setDetailLoading(true);
    setApprovalNote('');
    try {
      const res = await hacosApi.getProviderIntakeDetail(idOrCode);
      setSelected(res.intake || null);
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Unable to load intake assessment detail.' });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      onNotice({ type: 'error', text: 'File exceeds the 8 MB deterministic intake limit.' });
      return;
    }
    setFilename(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      setFileBase64(res);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'file' && !fileBase64) {
      onNotice({ type: 'error', text: 'Select a provider documentation file to upload.' });
      return;
    }
    if (mode === 'text' && !contentText.trim()) {
      onNotice({ type: 'error', text: 'Paste API documentation text, OpenAPI JSON, or Postman JSON.' });
      return;
    }
    if (mode === 'url' && !sourceUrl.trim().startsWith('https://')) {
      onNotice({ type: 'error', text: 'Only HTTPS documentation URLs are permitted.' });
      return;
    }

    setBusyKey('submit');
    try {
      const res = await hacosApi.submitProviderIntake({
        provider_name: providerName.trim() || undefined,
        service_domain: serviceDomain,
        content_text: mode === 'text' ? contentText : undefined,
        source_url: mode === 'url' ? sourceUrl.trim() : undefined,
        filename: mode === 'file' ? filename : undefined,
        file_base64: mode === 'file' ? fileBase64 : undefined,
        notes: notes.trim() || undefined,
        create_dev_task: createDevTask,
      });

      if (res.duplicate_document && res.existing_intake) {
        onNotice({
          type: 'error',
          text: res.message || `Duplicate documentation already submitted as ${res.existing_intake.intake_code}.`,
        });
        await openDetail(String(res.existing_intake.id || res.existing_intake.intake_code));
      } else if (res.intake) {
        onNotice({
          type: 'success',
          text: `Processed ${res.intake.intake_code} deterministically (no AI credits required). Staging approval required before build/activation.`,
        });
        setSelected(res.intake);
        setProviderName('');
        setContentText('');
        setSourceUrl('');
        setFilename('');
        setFileBase64('');
        setNotes('');
        await loadData();
      }
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Provider documentation intake failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAssignDev = async (idOrCode: string) => {
    setBusyKey(`dev:${idOrCode}`);
    try {
      const res = await hacosApi.assignProviderIntakeDevTask(idOrCode);
      onNotice({
        type: 'success',
        text: res.already_assigned
          ? `Already assigned to DEV task ${res.task_code}.`
          : `Assigned 16-step DEV task ${res.task_code} and placed intake awaiting CEO approval.`,
      });
      await Promise.all([loadData(), openDetail(idOrCode)]);
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Failed to assign DEV task.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handlePublishKb = async (idOrCode: string) => {
    setBusyKey(`kb:${idOrCode}`);
    try {
      const res = await hacosApi.publishProviderIntakeToKb(idOrCode);
      onNotice({
        type: 'success',
        text: res.already_published
          ? `Summary already drafted in Knowledge Base as ${res.doc_code}.`
          : `Sanitized summary drafted in Master Knowledge Base (${res.doc_code}) pending approval.`,
      });
      await Promise.all([loadData(), openDetail(idOrCode)]);
      onKbUpdated?.();
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Failed to publish summary to Knowledge Base.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCeoDecision = async (idOrCode: string, decision: 'approve' | 'reject') => {
    setBusyKey(`ceo:${decision}:${idOrCode}`);
    try {
      const res = await hacosApi.approveProviderIntake(idOrCode, {
        decision,
        notes: approvalNote.trim() || undefined,
      });
      onNotice({
        type: 'success',
        text:
          decision === 'approve'
            ? `CEO approved ${res.intake_code} for staging implementation only. Production remains gated.`
            : `CEO rejected ${res.intake_code}.`,
      });
      await Promise.all([loadData(), openDetail(idOrCode)]);
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Failed to record CEO decision.' });
    } finally {
      setBusyKey(null);
    }
  };

  const spec = selected?.extracted_spec_json || {};
  const dup = selected?.duplicate_match_json || {};
  const gaps: Array<Record<string, any>> = Array.isArray(selected?.ambiguities_json) ? selected.ambiguities_json : [];
  const plan = selected?.implementation_plan_json || {};
  const manifest = selected?.deployment_manifest_json || {};

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 p-4 text-xs text-indigo-900 dark:text-indigo-100 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 max-w-3xl">
          <p className="font-semibold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span>AI-Independent Provider &amp; API Documentation Intake</span>
          </p>
          <p className="text-indigo-800/90 dark:text-indigo-200/80 leading-relaxed">
            Upload PDF, DOCX, ZIP, OpenAPI/Postman JSON, YAML, CSV, HTML, Markdown, images, or supply an HTTPS documentation URL.
            Files are stored outside public web directories with secret redaction and duplicate checking.
            Submitting documentation authorizes assessment and staging planning only — live credentials, pricing, and activation require explicit CEO approval.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <HacosStatusBadge label="Deterministic · No AI Credits Required" tone="emerald" />
          <span className="px-2 py-1 rounded-md bg-white/80 dark:bg-slate-900 border border-indigo-200 dark:border-indigo-500/30">
            Max {overview?.max_file_mb ?? 8} MB
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-1">
          <HacosDataPanel
            title="Submit API Documentation"
            description="Extract endpoints, auth schemes, gaps, and a 16-step DEV plan."
          >
            {!canManageProviders ? (
              <HacosEmptyState
                title="Submission Restricted"
                description="Your role can view intake records but requires provider management permission to submit new documentation."
              />
            ) : (
              <form onSubmit={handleSubmit} className="space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-slate-950 p-1 rounded-xl">
                  {(
                    [
                      { id: 'file', label: 'File Upload', icon: FileUp },
                      { id: 'text', label: 'Spec Text', icon: Code2 },
                      { id: 'url', label: 'HTTPS URL', icon: Globe },
                    ] as const
                  ).map(opt => {
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMode(opt.id)}
                        className={`px-2 py-1.5 rounded-lg font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap ${
                          mode === opt.id
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        <Icon className="w-3 h-3 shrink-0" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div>
                  <label className="block font-semibold mb-1">Provider Name (optional if inside spec)</label>
                  <input
                    type="text"
                    value={providerName}
                    onChange={e => setProviderName(e.target.value)}
                    placeholder="e.g., Termii, Mono, Anchor"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">Service Domain</label>
                  <select
                    value={serviceDomain}
                    onChange={e => setServiceDomain(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                  >
                    {SERVICE_DOMAINS.map(dom => (
                      <option key={dom} value={dom}>
                        {dom}
                      </option>
                    ))}
                  </select>
                </div>

                {mode === 'file' && (
                  <div>
                    <label className="block font-semibold mb-1">Documentation File</label>
                    <input
                      type="file"
                      accept=".pdf,.docx,.txt,.md,.markdown,.json,.yaml,.yml,.csv,.html,.htm,.xml,.zip,.png,.jpg,.jpeg,.webp"
                      onChange={handleFilePick}
                      className="w-full text-[11px] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:font-semibold file:bg-indigo-600 file:text-white hover:file:bg-indigo-500"
                    />
                    {filename && (
                      <p className="mt-1 font-mono text-[10px] text-emerald-700 dark:text-emerald-300 truncate">
                        Selected: {filename}
                      </p>
                    )}
                  </div>
                )}

                {mode === 'text' && (
                  <div>
                    <label className="block font-semibold mb-1">OpenAPI / Postman JSON or Text Spec</label>
                    <textarea
                      rows={6}
                      value={contentText}
                      onChange={e => setContentText(e.target.value)}
                      placeholder="Paste API endpoints, headers, sample payloads, error codes, webhook docs..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                    />
                  </div>
                )}

                {mode === 'url' && (
                  <div>
                    <label className="block font-semibold mb-1">Public HTTPS Documentation URL</label>
                    <input
                      type="url"
                      value={sourceUrl}
                      onChange={e => setSourceUrl(e.target.value)}
                      placeholder="https://provider.example/docs/openapi.json"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                    />
                  </div>
                )}

                <div>
                  <label className="block font-semibold mb-1">Notes / Business Goal (optional)</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    placeholder="e.g., Evaluate as backup verification provider"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                  />
                </div>

                <label className="flex items-center gap-2 cursor-pointer text-[11px]">
                  <input
                    type="checkbox"
                    checked={createDevTask}
                    onChange={e => setCreateDevTask(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Auto-create linked 16-step DEV task (routes to CEO approval)</span>
                </label>

                <button
                  type="submit"
                  disabled={busyKey === 'submit'}
                  className="w-full px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {busyKey === 'submit' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5" />}
                  <span>Run Deterministic Assessment</span>
                </button>
              </form>
            )}
          </HacosDataPanel>
        </div>

        <div className="lg:col-span-2 space-y-5">
          <HacosDataPanel
            title={`Submitted Provider Intakes (${intakes.length})`}
            description="Every intake records SHA-256 deduplication, secret redaction count, and DEV/KB linkage."
            actions={
              <button
                type="button"
                onClick={loadData}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Refresh</span>
              </button>
            }
          >
            {loading ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading provider documentation intakes...</span>
              </div>
            ) : intakes.length === 0 ? (
              <HacosEmptyState
                title="No Provider Docs Submitted Yet"
                description="Upload an API specification on the left to test deterministic extraction, gap detection, and DEV planning."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-3">Intake / Provider</th>
                      <th className="py-2 pr-3">Domain</th>
                      <th className="py-2 pr-3">Mode</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {intakes.map(row => (
                      <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{row.provider_name}</div>
                          <div className="font-mono text-[10px] text-slate-500">{row.intake_code}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px]">{row.service_domain}</td>
                        <td className="py-2.5 pr-3 text-[11px]">{row.analysis_mode}</td>
                        <td className="py-2.5 pr-3">
                          <HacosStatusBadge label={String(row.status)} tone={intakeStatusTone(String(row.status))} />
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => openDetail(String(row.id))}
                            className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-semibold"
                          >
                            Inspect
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>

          {detailLoading && (
            <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs flex items-center justify-center gap-2 text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading assessment detail...</span>
            </div>
          )}

          {selected && !detailLoading && (
            <HacosDataPanel
              title={`${selected.provider_name} (${selected.intake_code})`}
              description={`Domain: ${selected.service_domain} · Redactions applied: ${selected.redactions_count || 0} · Stored outside public_html: ${selected.stored_securely ? 'Yes' : 'No'}`}
              actions={
                <HacosStatusBadge label={String(selected.status)} tone={intakeStatusTone(String(selected.status))} />
              }
            >
              <div className="space-y-4 text-xs">
                {Boolean(dup?.has_existing_match) && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Existing platform match detected — avoid duplicate adapter development.</p>
                      <p className="text-[11px] opacity-90">{dup.recommendation || 'Extend existing adapter instead of creating a parallel integration.'}</p>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[10px] font-mono uppercase text-slate-500">Endpoints</div>
                    <div className="text-lg font-bold tabular-nums">{Array.isArray(spec.endpoints) ? spec.endpoints.length : 0}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[10px] font-mono uppercase text-slate-500">Auth Schemes</div>
                    <div className="text-sm font-semibold truncate">{(spec.auth_methods || []).join(', ') || 'Unknown'}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[10px] font-mono uppercase text-slate-500">Gaps / Ambiguities</div>
                    <div className="text-lg font-bold tabular-nums">{gaps.length}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[10px] font-mono uppercase text-slate-500">Format</div>
                    <div className="text-sm font-semibold truncate">{spec.format_detected || 'text'}</div>
                  </div>
                </div>

                {Array.isArray(spec.endpoints) && spec.endpoints.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="font-semibold text-slate-800 dark:text-slate-200">Extracted Endpoints</p>
                    <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
                      {spec.endpoints.slice(0, 30).map((ep: any, idx: number) => (
                        <div key={idx} className="px-3 py-1.5 flex items-center justify-between gap-2 font-mono text-[11px]">
                          <span className="truncate">
                            <span className="font-bold text-indigo-600 dark:text-indigo-400 mr-2">{ep.method || 'ANY'}</span>
                            {ep.path || '/'}
                          </span>
                          <span className="text-slate-500 truncate max-w-[45%]">{ep.summary || ''}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {gaps.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="font-semibold text-amber-700 dark:text-amber-300">Missing / Ambiguous Documentation</p>
                    <ul className="space-y-1">
                      {gaps.map((g, idx) => (
                        <li key={idx} className="p-2 rounded-lg bg-amber-50/70 dark:bg-amber-500/5 border border-amber-200/70 dark:border-amber-500/20 text-[11px]">
                          <span className="font-mono font-bold uppercase mr-1.5">[{g.severity || 'review'}]</span>
                          <span className="font-semibold">{g.item}:</span> {g.detail}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <p className="font-semibold mb-1">Assigned DEV Specialists</p>
                    <p className="font-mono text-slate-600 dark:text-slate-300">
                      {(plan.assigned_specialists || ['AIDEV', 'AIE-DEV-INT']).join(', ')}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <p className="font-semibold mb-1">Rollback &amp; Backup Plan</p>
                    <p className="text-slate-600 dark:text-slate-300 truncate">
                      {manifest.backup_strategy || 'Timestamped backup + mirror SHA-256 verification before staging activation'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  {canManageProviders && (
                    <button
                      type="button"
                      disabled={Boolean(selected.linked_dev_task_code) || busyKey === `dev:${selected.id}`}
                      onClick={() => handleAssignDev(String(selected.id))}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <ClipboardList className="w-3.5 h-3.5" />
                      <span>{selected.linked_dev_task_code ? `DEV: ${selected.linked_dev_task_code}` : 'Assign DEV Task'}</span>
                    </button>
                  )}
                  {canManageKnowledge && (
                    <button
                      type="button"
                      disabled={Boolean(selected.linked_kb_doc_code) || busyKey === `kb:${selected.id}`}
                      onClick={() => handlePublishKb(String(selected.id))}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>{selected.linked_kb_doc_code ? `KB: ${selected.linked_kb_doc_code}` : 'Draft KB Summary'}</span>
                    </button>
                  )}
                </div>

                {isCeo && selected.status !== 'approved_for_staging' && selected.status !== 'rejected' && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={approvalNote}
                      onChange={e => setApprovalNote(e.target.value)}
                      placeholder="CEO staging decision note..."
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => handleCeoDecision(String(selected.id), 'approve')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve for Staging</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => handleCeoDecision(String(selected.id), 'reject')}
                      className="px-3 py-1.5 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                )}
              </div>
            </HacosDataPanel>
          )}
        </div>
      </div>
    </div>
  );
}
