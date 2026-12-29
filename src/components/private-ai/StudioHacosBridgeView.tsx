/**
 * @file src/components/private-ai/StudioHacosBridgeView.tsx
 * Direct HACOS Private Runtime Bridge panel — allows HACOS to use your active self-hosted
 * private LLM node without external OpenAI/Runware credits, governed by superadmin approval.
 */

import React, { useEffect, useState } from 'react';
import { Bot, Check, Laptop, Loader2, Play, Send, X } from 'lucide-react';
import { privateAiStudioApi } from '../../lib/privateAiStudioApi';
import { browserLlmEngine, type BrowserEngineSnapshot } from '../../lib/webllm/browserLlmEngine';
import type { HacosBridgeStatus, HacosLocalTask, StudioSettings } from './types';

interface StudioHacosBridgeViewProps {
  settings: StudioSettings | null;
  onSettingsUpdated: (next: StudioSettings) => void;
}

export const StudioHacosBridgeView: React.FC<StudioHacosBridgeViewProps> = ({
  settings,
  onSettingsUpdated,
}) => {
  const [bridge, setBridge] = useState<HacosBridgeStatus | null>(null);
  const [engineSnap, setEngineSnap] = useState<BrowserEngineSnapshot>(() => browserLlmEngine.getSnapshot());
  const [localTasks, setLocalTasks] = useState<HacosLocalTask[]>([]);
  const [localWorkerNotice, setLocalWorkerNotice] = useState<string | null>(null);
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);

  const [department, setDepartment] = useState('DEV');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = browserLlmEngine.subscribe(setEngineSnap);
    return () => unsub();
  }, []);

  const load = async () => {
    try {
      const [res, tasksRes] = await Promise.all([
        privateAiStudioApi.getHacosBridge(),
        privateAiStudioApi.listHacosLocalTasks().catch(() => null),
      ]);
      setBridge(res);
      if (tasksRes) {
        setLocalTasks(tasksRes.tasks || []);
        setLocalWorkerNotice(tasksRes.execution_notice);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load HACOS Private Runtime Bridge.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const toggleSetting = async (
    key: 'hacos_bridge_enabled' | 'hacos_bridge_require_approval' | 'hacos_browser_bridge_enabled',
    val: boolean
  ) => {
    setError(null);
    setNotice(null);
    try {
      const res = await privateAiStudioApi.updateSettings({ [key]: val });
      onSettingsUpdated(res.settings);
      await load();
      setNotice('HACOS bridge policy updated.');
    } catch (err: any) {
      setError(err?.message || 'Failed to update bridge policy.');
    }
  };

  const submitTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await privateAiStudioApi.submitHacosBridgeRequest({ department, prompt: prompt.trim() });
      setPrompt('');
      setNotice(`HACOS request queued (${res.request.approval_status.replace(/_/g, ' ')}).`);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit HACOS request.');
    } finally {
      setBusy(false);
    }
  };

  const decide = async (id: string, decision: 'approved' | 'rejected') => {
    setError(null);
    try {
      await privateAiStudioApi.decideToolRun(id, decision);
      setNotice(`HACOS request ${decision}.`);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Decision failed.');
    }
  };

  const runTaskLocallyInBrowser = async (task: HacosLocalTask) => {
    if (!engineSnap.loadedModelId) {
      setError('No local browser model is loaded. Open Model management → Browser Runtime (WebLLM) and click "Load on This Device" first.');
      return;
    }
    setRunningTaskId(task.id);
    setError(null);
    setNotice(null);
    try {
      const result = await browserLlmEngine.generateStream(
        [
          {
            role: 'system',
            content: `You are answering a HACOS [${task.department}] task strictly inside an administrator's browser session via WebLLM. You have no access to backend secrets, databases, or credentials.`,
          },
          { role: 'user', content: task.prompt },
        ],
        () => {},
        { temperature: 0.3, maxTokens: 320 }
      );
      await privateAiStudioApi.completeHacosLocalTask(task.id, {
        response_text: result.content,
        model_id: result.modelId,
        device_label: engineSnap.deviceLabel,
        token_count: result.tokenCount,
        latency_ms: result.latencyMs,
        tokens_per_sec: result.tokensPerSec,
      });
      setNotice(`Completed task ${task.id} via browser_session_local on ${engineSnap.deviceLabel} (${result.tokensPerSec} tok/s). Clearly tagged as NOT server-side HACOS inference.`);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Local browser HACOS execution failed.');
    } finally {
      setRunningTaskId(null);
    }
  };

  const browserWorkerEnabled = Boolean(
    bridge?.browser_bridge_enabled ?? settings?.hacos_browser_bridge_enabled
  );

  return (
    <div className="flex-1 overflow-y-auto bg-[#131314] text-[#E3E3E3] px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <div>
          <h2 className="text-[22px] font-semibold tracking-tight text-white">HACOS Private Runtime Bridge</h2>
          <p className="text-[13px] text-[#9AA0A6] mt-1">
            Lets HACOS call your active self-hosted private model directly with zero paid third-party API dependency, gated by superadmin approval.
          </p>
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

        <div className="p-6 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-4">
          <label className="flex items-start justify-between gap-4 cursor-pointer pb-4 border-b border-white/[0.08]">
            <div>
              <p className="text-[14px] font-medium text-white">Enable HACOS Private API Bridge</p>
              <p className="text-[12.5px] text-[#9AA0A6] mt-0.5">
                Allows HACOS departments to route inference requests to your online private runtime nodes.
              </p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(bridge?.enabled ?? settings?.hacos_bridge_enabled)}
              onChange={(e) => toggleSetting('hacos_bridge_enabled', e.target.checked)}
              className="mt-1 w-5 h-5 accent-[#2F6FED]"
            />
          </label>

          <label className="flex items-start justify-between gap-4 cursor-pointer pb-4 border-b border-white/[0.08]">
            <div>
              <p className="text-[14px] font-medium text-white">Require Super Admin Approval per Request</p>
              <p className="text-[12.5px] text-[#9AA0A6] mt-0.5">
                Keep enabled to review and approve every HACOS dispatch before it runs on your private node.
              </p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(bridge?.require_approval ?? settings?.hacos_bridge_require_approval ?? true)}
              onChange={(e) => toggleSetting('hacos_bridge_require_approval', e.target.checked)}
              className="mt-1 w-5 h-5 accent-[#2F6FED]"
            />
          </label>

          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-[14px] font-medium text-white flex items-center gap-2">
                <Laptop className="w-4 h-4 text-[#A8C7FA]" />
                Enable Active Browser Session as Local HACOS Worker (Opt-In)
              </p>
              <p className="text-[12.5px] text-[#9AA0A6] mt-0.5">
                Runs approved HACOS prompts strictly inside this open browser tab via WebLLM. <strong className="text-amber-200">Unavailable when the browser closes and NOT server-side HACOS inference.</strong> Zero backend passwords, API keys, or raw <code className="font-mono">.env</code> secrets are ever sent to browser models.
              </p>
            </div>
            <input
              type="checkbox"
              checked={browserWorkerEnabled}
              onChange={(e) => toggleSetting('hacos_browser_bridge_enabled', e.target.checked)}
              className="mt-1 w-5 h-5 accent-[#2F6FED]"
            />
          </label>

          <div className="pt-2 flex flex-wrap gap-x-6 gap-y-1 text-[12px] text-[#8E918F]">
            <span>
              Online private nodes ready for HACOS: <strong className="text-white tabular-nums">{bridge?.online_nodes.length ?? 0}</strong>
            </span>
            <span>
              Active browser WebLLM model:{' '}
              <strong className={engineSnap.loadedModelId ? 'text-emerald-300' : 'text-[#C4C7C5]'}>
                {engineSnap.loadedModelId || 'Not loaded'}
              </strong>
            </span>
          </div>
        </div>

        {/* Browser-session local queue runner */}
        {browserWorkerEnabled && (
          <div className="p-5 rounded-2xl bg-[#1E1F20] border border-[#2F6FED]/30 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[14px] font-semibold text-white">Approved Tasks for This Browser Session</h3>
              <button
                type="button"
                onClick={() => void load()}
                className="text-[12px] text-[#A8C7FA] hover:underline"
              >
                Refresh queue
              </button>
            </div>
            {localWorkerNotice && (
              <p className="text-[11.5px] text-amber-200/90 bg-amber-500/10 border border-amber-400/20 rounded-xl px-3 py-2">
                {localWorkerNotice}
              </p>
            )}
            {localTasks.length === 0 ? (
              <p className="text-[12.5px] text-[#9AA0A6]">No approved HACOS tasks waiting for browser-session execution.</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {localTasks.map((task) => (
                  <div key={task.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[13px] text-white font-medium">
                        [{task.department}] {task.prompt}
                      </p>
                      <p className="text-[11px] text-[#8E918F] mt-0.5">
                        Queued {new Date(task.created_at).toLocaleString()} · Tagged: browser_session_local
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={runningTaskId === task.id || !engineSnap.loadedModelId}
                      onClick={() => void runTaskLocallyInBrowser(task)}
                      className="h-8 px-3.5 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] disabled:opacity-40 text-white text-[12px] inline-flex items-center gap-1.5 shrink-0"
                    >
                      {runningTaskId === task.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      <span>Run on This Device</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <form onSubmit={submitTest} className="p-6 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-4">
          <div className="flex items-center gap-2 text-white">
            <Bot className="w-4 h-4 text-[#C4C7C5]" />
            <h3 className="text-[14.5px] font-semibold">Dispatch HACOS request</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <select
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
            >
              <option value="EXEC">EXEC</option>
              <option value="DEV">DEV</option>
              <option value="TECH">TECH</option>
              <option value="FIN">FIN</option>
              <option value="OPS">OPS</option>
              <option value="SEC">SEC</option>
              <option value="CS">CS</option>
            </select>
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Instruction for HACOS private runtime node..."
              className="sm:col-span-3 h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !bridge?.enabled}
            className="h-10 px-5 rounded-full bg-[#2F6FED] hover:bg-[#3B7BFA] disabled:opacity-40 text-white text-[13px] font-medium inline-flex items-center gap-2"
          >
            <Send className="w-4 h-4" />
            <span>Submit HACOS request</span>
          </button>
        </form>

        <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.08]">
            <h3 className="text-[13.5px] font-semibold text-white">HACOS bridge queue</h3>
          </div>
          {!bridge || bridge.requests.length === 0 ? (
            <p className="p-5 text-[13px] text-[#9AA0A6]">No HACOS bridge requests yet.</p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {bridge.requests.map((r) => (
                <div key={r.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13px] text-white font-medium">
                      [{String(r.arguments_redacted?.department || 'EXEC')}] {String(r.arguments_redacted?.prompt_preview || '')}
                    </p>
                    <p className="text-[11.5px] text-[#8E918F] mt-0.5 whitespace-pre-wrap">
                      {r.approval_status.replace(/_/g, ' ')} · {new Date(r.created_at).toLocaleString()}
                      {r.result_summary ? `\n${r.result_summary}` : ''}
                    </p>
                  </div>
                  {r.approval_status === 'pending_approval' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => decide(r.id, 'approved')}
                        className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[12px] inline-flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => decide(r.id, 'rejected')}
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
    </div>
  );
};

