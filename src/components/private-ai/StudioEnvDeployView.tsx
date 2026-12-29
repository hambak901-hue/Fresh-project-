/**
 * @file src/components/private-ai/StudioEnvDeployView.tsx
 * Safe .env Variable Key Locator (names & configured status ONLY — zero raw secret values!)
 * and Google AI Studio style Deploy Gate (recognizes cPanel/FTP readiness and asks only where to deploy).
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Check, KeyRound, Rocket, Search, ShieldCheck, X } from 'lucide-react';
import { privateAiStudioApi } from '../../lib/privateAiStudioApi';
import type {
  DeployReadiness,
  EnvKeyEntry,
  StagedWorkspaceFile,
  StudioToolRun,
} from './types';

interface StudioEnvDeployViewProps {
  onRefreshCounts: () => Promise<void>;
}

export const StudioEnvDeployView: React.FC<StudioEnvDeployViewProps> = ({ onRefreshCounts }) => {
  const [tab, setTab] = useState<'deploy' | 'env' | 'staged'>('deploy');
  const [keys, setKeys] = useState<EnvKeyEntry[]>([]);
  const [readiness, setReadiness] = useState<DeployReadiness | null>(null);
  const [requests, setRequests] = useState<StudioToolRun[]>([]);
  const [stagedFiles, setStagedFiles] = useState<StagedWorkspaceFile[]>([]);
  const [filter, setFilter] = useState('');

  const [target, setTarget] = useState('staging');
  const [method, setMethod] = useState<'cpanel_api' | 'ftp' | 'sftp'>('cpanel_api');
  const [remotePath, setRemotePath] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    setError(null);
    try {
      const [inv, dep, stg] = await Promise.all([
        privateAiStudioApi.getEnvInventory(),
        privateAiStudioApi.getDeployStatus(),
        privateAiStudioApi.listStagedFiles(),
      ]);
      setKeys(inv.keys);
      setReadiness(dep.deploy_readiness);
      setRequests(dep.requests);
      setStagedFiles(stg.files);
      if (dep.default_deploy_target) setTarget(dep.default_deploy_target);
    } catch (err: any) {
      setError(err?.message || 'Unable to load environment and deployment status.');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const filteredKeys = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return keys;
    return keys.filter(
      (k) => k.key.toLowerCase().includes(q) || k.category.toLowerCase().includes(q)
    );
  }, [keys, filter]);

  const handleRequestDeploy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await privateAiStudioApi.requestDeploy({
        target: target.trim() || 'staging',
        method,
        remote_path: remotePath.trim() || undefined,
      });
      setNotice(`Deployment to '${target}' via ${method} queued for explicit superadmin approval.`);
      await loadAll();
      await onRefreshCounts();
    } catch (err: any) {
      setError(err?.message || 'Failed to queue deployment request.');
    } finally {
      setBusy(false);
    }
  };

  const handleDecide = async (id: string, decision: 'approved' | 'rejected') => {
    setError(null);
    try {
      await privateAiStudioApi.decideToolRun(id, decision);
      setNotice(`Deployment request marked ${decision}.`);
      await loadAll();
      await onRefreshCounts();
    } catch (err: any) {
      setError(err?.message || 'Failed to update deployment request.');
    }
  };

  const configuredCount = keys.filter((k) => k.configured).length;

  return (
    <div className="flex-1 overflow-y-auto bg-[#131314] text-[#E3E3E3] px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h2 className="text-[22px] font-semibold tracking-tight text-white">Deploy &amp; .env Locator</h2>
            <p className="text-[13px] text-[#9AA0A6] mt-1">
              Detects configured server keys by name (raw secret values are never exposed) and gates live cPanel/FTP deploys behind your approval.
            </p>
          </div>
          <div className="flex items-center gap-1 bg-[#1E1F20] p-1 rounded-xl border border-white/[0.08] self-start">
            {([
              ['deploy', 'Deploy gate'],
              ['env', `.env keys (${configuredCount}/${keys.length})`],
              ['staged', `Staged (${stagedFiles.length})`],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 h-9 rounded-lg text-[12.5px] font-medium transition ${
                  tab === id ? 'bg-[#2E3033] text-white' : 'text-[#9AA0A6] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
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

        {/* TAB 1: DEPLOY GATE */}
        {tab === 'deploy' && (
          <div className="space-y-5">
            {readiness && (
              <div className="p-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08] flex flex-wrap gap-x-6 gap-y-2 text-[12.5px] text-[#C4C7C5]">
                <span>
                  cPanel API: <strong className={readiness.cpanel_api_configured ? 'text-emerald-300' : 'text-amber-300'}>
                    {readiness.cpanel_api_configured ? 'Configured' : 'Missing env keys'}
                  </strong>
                </span>
                <span>
                  FTP: <strong className={readiness.ftp_configured ? 'text-emerald-300' : 'text-amber-300'}>
                    {readiness.ftp_configured ? 'Configured' : 'Missing env keys'}
                  </strong>
                </span>
                <span>
                  SFTP: <strong className={readiness.sftp_configured ? 'text-emerald-300' : 'text-amber-300'}>
                    {readiness.sftp_configured ? 'Configured' : 'Missing env keys'}
                  </strong>
                </span>
                <span className="flex items-center gap-1.5 text-[#9AA0A6]">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Secret values never leave the server</span>
                </span>
              </div>
            )}

            <form
              onSubmit={handleRequestDeploy}
              className="p-6 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-4"
            >
              <div>
                <h3 className="text-[15px] font-semibold text-white">Where should we deploy?</h3>
                <p className="text-[12.5px] text-[#9AA0A6] mt-1">
                  Everything else uses your server-side environment credentials automatically. Confirm the target environment and method to queue approval.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="space-y-1.5">
                  <span className="text-[12px] text-[#C4C7C5]">Target environment</span>
                  <select
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                  >
                    <option value="staging">staging (recommended first)</option>
                    <option value="production_public_html">production (public_html)</option>
                    <option value="custom_path">custom remote folder</option>
                  </select>
                </label>
                <label className="space-y-1.5">
                  <span className="text-[12px] text-[#C4C7C5]">Deploy method</span>
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value as 'cpanel_api' | 'ftp' | 'sftp')}
                    className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                  >
                    <option value="cpanel_api">cPanel UAPI / File Manager</option>
                    <option value="ftp">FTP</option>
                    <option value="sftp">SFTP</option>
                  </select>
                </label>
                <label className="space-y-1.5">
                  <span className="text-[12px] text-[#C4C7C5]">Remote path (optional)</span>
                  <input
                    value={remotePath}
                    onChange={(e) => setRemotePath(e.target.value)}
                    placeholder="e.g. /public_html/staging"
                    className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white font-mono"
                  />
                </label>
              </div>

              {readiness && !readiness.any_method_ready && readiness.missing_keys.length > 0 && (
                <p className="text-[12px] text-amber-200">
                  Missing server-side keys: <span className="font-mono">{readiness.missing_keys.join(', ')}</span>. Set them inside your server <code className="font-mono">.env</code> (never paste raw passwords into chat).
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="h-10 px-5 rounded-full bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[13px] font-medium inline-flex items-center gap-2 disabled:opacity-40"
              >
                <Rocket className="w-4 h-4" />
                <span>Request deployment approval</span>
              </button>
            </form>

            <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.08]">
                <h3 className="text-[13.5px] font-semibold text-white">Deployment approval queue</h3>
              </div>
              {requests.length === 0 ? (
                <p className="p-5 text-[13px] text-[#9AA0A6]">No deployment requests queued yet.</p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {requests.map((r) => (
                    <div key={r.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-white">
                          Target: <span className="font-mono">{String(r.arguments_redacted?.target || 'staging')}</span> · {String(r.arguments_redacted?.method || 'cpanel_api')}
                        </p>
                        <p className="text-[12px] text-[#9AA0A6] mt-0.5">
                          {r.approval_status.replace(/_/g, ' ')} · {new Date(r.created_at).toLocaleString()}
                        </p>
                      </div>
                      {r.approval_status === 'pending_approval' && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDecide(r.id, 'approved')}
                            className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[12px] inline-flex items-center gap-1"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Approve</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDecide(r.id, 'rejected')}
                            className="h-8 px-3 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-300 text-[12px] inline-flex items-center gap-1"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: .ENV KEY LOCATOR (NAMES ONLY) */}
        {tab === 'env' && (
          <div className="space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-[#8E918F] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Search key name or category (e.g. CPANEL, FTP, PAYSTACK, SMTP)..."
                className="w-full h-10 pl-10 pr-4 rounded-xl bg-[#1E1F20] border border-white/[0.08] text-[13px] text-white placeholder:text-[#8E918F] focus:outline-none focus:border-white/[0.2]"
              />
            </div>

            <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead className="border-b border-white/[0.08] text-[#9AA0A6]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Variable Name</th>
                    <th className="px-4 py-3 font-medium">Category</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredKeys.map((k) => (
                    <tr key={k.key}>
                      <td className="px-4 py-2.5 font-mono text-[12px] text-white flex items-center gap-2">
                        <KeyRound className="w-3.5 h-3.5 text-[#8E918F] shrink-0" />
                        <span>{k.key}</span>
                      </td>
                      <td className="px-4 py-2.5 text-[#C4C7C5]">{k.category}</td>
                      <td className={`px-4 py-2.5 font-medium ${k.configured ? 'text-emerald-300' : 'text-[#8E918F]'}`}>
                        {k.configured ? 'Configured' : 'Not set'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11.5px] text-[#8E918F]">{k.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: STAGED ISOLATED WORKSPACE */}
        {tab === 'staged' && (
          <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] overflow-hidden">
            {stagedFiles.length === 0 ? (
              <p className="p-6 text-[13px] text-[#9AA0A6]">
                No staged edits yet. Open <strong>Code editor</strong> and click <strong>Stage edit</strong> to save changes safely inside the isolated workspace before deploying.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {stagedFiles.map((f) => (
                  <div key={f.path} className="p-4 flex items-center justify-between gap-3">
                    <span className="font-mono text-[12.5px] text-white truncate">{f.path}</span>
                    <span className="text-[11.5px] text-[#8E918F] tabular-nums shrink-0">
                      {f.size_bytes} B · {new Date(f.updated_at).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
