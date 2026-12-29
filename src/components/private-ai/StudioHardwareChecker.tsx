/**
 * @file src/components/private-ai/StudioHardwareChecker.tsx
 * Live Hardware Compatibility Checker & Universal Scaling Matrix (3B → 7B/8B → 14B → 32B → 70B → 120B+).
 * Reports real server memory/GPU limits, installed runtimes, multi-user capacity, and strict 4-stage lifecycle state.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  HardDrive,
  RefreshCw,
  Server,
  Users,
  XCircle,
} from 'lucide-react';
import { privateAiStudioApi } from '../../lib/privateAiStudioApi';
import type { HardwareCompatibilityReport, StudioModel } from './types';

interface StudioHardwareCheckerProps {
  models: StudioModel[];
}

const TIER_PRESETS = [
  { label: '3B', paramsB: 3 },
  { label: '7B', paramsB: 7 },
  { label: '8B (Target)', paramsB: 8 },
  { label: '14B', paramsB: 14 },
  { label: '32B', paramsB: 32 },
  { label: '70B', paramsB: 70 },
  { label: '120B+', paramsB: 120 },
];

const QUANT_OPTIONS = ['Q4_K_M', 'Q5_K_M', 'Q6_K', 'Q8_0', 'FP16'];
const CTX_OPTIONS = [2048, 4096, 8192, 16384, 32768, 65536, 131072];

const LIFECYCLE_STEPS: Array<{ key: HardwareCompatibilityReport['lifecycle_state']; label: string }> = [
  { key: 'stored', label: 'Stored' },
  { key: 'validated', label: 'Validated' },
  { key: 'loaded', label: 'Loaded' },
  { key: 'running', label: 'Running' },
];

export const StudioHardwareChecker: React.FC<StudioHardwareCheckerProps> = ({ models }) => {
  const [selectedModelId, setSelectedModelId] = useState<string>('');
  const [simParamsB, setSimParamsB] = useState<number>(8);
  const [quantization, setQuantization] = useState<string>('Q4_K_M');
  const [contextLength, setContextLength] = useState<number>(8192);
  const [report, setReport] = useState<HardwareCompatibilityReport | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const runCheck = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await privateAiStudioApi.checkHardwareCompatibility(
        selectedModelId
          ? { model_id: selectedModelId, quantization, context_length: contextLength }
          : { params_b: simParamsB, quantization, context_length: contextLength }
      );
      setReport(res.compatibility);
    } catch (err: any) {
      setError(err?.message || 'Unable to run hardware compatibility check.');
    } finally {
      setLoading(false);
    }
  }, [selectedModelId, simParamsB, quantization, contextLength]);

  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  const activeStageIndex = report
    ? LIFECYCLE_STEPS.findIndex((s) => s.key === report.lifecycle_state)
    : 0;

  return (
    <div className="space-y-6">
      {/* Direct architectural status banner */}
      {report && (
        <div
          className={`p-4 rounded-2xl border ${
            report.can_load_and_run
              ? 'bg-emerald-500/10 border-emerald-400/25 text-emerald-100'
              : 'bg-amber-500/10 border-amber-400/25 text-amber-100'
          }`}
        >
          <div className="flex items-start gap-3">
            {report.can_load_and_run ? (
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-300" />
            ) : (
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-300" />
            )}
            <div className="space-y-1 text-[12.5px] leading-relaxed">
              <div className="font-semibold text-white">
                {report.can_load_and_run
                  ? 'Ready to load & run on the connected inference runtime'
                  : 'Studio management runs 100% on cPanel — inference requires a runtime engine'}
              </div>
              <p className="text-[#E3E3E3]/90">{report.explanation}</p>
              {!report.host.any_local_runtime_installed && !report.connected_node && (
                <p className="text-[12px] text-amber-200/90">
                  A <code className="font-mono text-white">.gguf</code> file contains neural network weights, not an executable program. It cannot run directly inside PHP requests without <strong className="text-white">llama.cpp</strong>, <strong className="text-white">Ollama</strong>, or <strong className="text-white">vLLM</strong> on a connected VPS/GPU node. To run compatible MLC models using your own device GPU with zero cloud compute, open the <strong className="text-white">Browser Runtime (WebLLM)</strong> tab.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Controls: inspect real model OR simulate 3B-120B+ tier */}
      <div className="p-5 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold text-white">Hardware Compatibility Checker</h3>
            <p className="text-[12px] text-[#9AA0A6] mt-0.5">
              Inspect a stored model or simulate any size from 3B to 120B+ before downloading weights.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void runCheck()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 h-9 rounded-xl bg-[#2E3033] hover:bg-[#3A3C40] text-white text-[12.5px] font-medium transition disabled:opacity-50 self-start"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Re-check host
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] uppercase tracking-wider text-[#9AA0A6] mb-1.5">
              Model source
            </label>
            <select
              value={selectedModelId}
              onChange={(e) => setSelectedModelId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white focus:outline-none focus:border-[#A8C7FA]"
            >
              <option value="">Simulate parameter tier</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.parameter_count || 'Auto'})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-[#9AA0A6] mb-1.5">
              Quantization
            </label>
            <select
              value={quantization}
              onChange={(e) => setQuantization(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white focus:outline-none focus:border-[#A8C7FA]"
            >
              {QUANT_OPTIONS.map((q) => (
                <option key={q} value={q}>
                  {q}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-[#9AA0A6] mb-1.5">
              Context window (tokens)
            </label>
            <select
              value={contextLength}
              onChange={(e) => setContextLength(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white focus:outline-none focus:border-[#A8C7FA]"
            >
              {CTX_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c >= 1024 ? `${c / 1024}K` : c} tokens
                </option>
              ))}
            </select>
          </div>
        </div>

        {!selectedModelId && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {TIER_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => setSimParamsB(preset.paramsB)}
                className={`px-3 h-8 rounded-lg text-[12px] font-medium border transition ${
                  simParamsB === preset.paramsB
                    ? 'bg-[#A8C7FA]/15 border-[#A8C7FA]/50 text-[#A8C7FA]'
                    : 'bg-[#131314] border-white/[0.08] text-[#C4C7C5] hover:text-white'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}

        {error && (
          <div className="px-3 py-2.5 rounded-xl bg-red-500/10 border border-red-400/25 text-red-200 text-[12.5px]">
            {error}
          </div>
        )}
      </div>

      {/* Live compatibility report */}
      {report && (
        <>
          {/* Lifecycle pipeline: Stored -> Validated -> Loaded -> Running */}
          <div className="p-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08]">
            <div className="flex items-center justify-between mb-3">
              <span className="text-[12px] font-medium text-[#9AA0A6]">Model lifecycle state</span>
              <span className="text-[12px] text-white font-semibold uppercase tracking-wide">
                {report.lifecycle_state}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {LIFECYCLE_STEPS.map((step, idx) => {
                const active = idx === activeStageIndex;
                const reached = idx <= activeStageIndex;
                return (
                  <div
                    key={step.key}
                    className={`px-3 py-2 rounded-xl border text-center text-[12px] font-medium ${
                      active
                        ? 'bg-[#A8C7FA]/15 border-[#A8C7FA]/50 text-[#A8C7FA]'
                        : reached
                        ? 'bg-emerald-500/10 border-emerald-400/25 text-emerald-200'
                        : 'bg-[#131314] border-white/[0.06] text-[#6E7379]'
                    }`}
                  >
                    {step.label}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Core metric cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08]">
              <div className="text-[11px] uppercase tracking-wider text-[#9AA0A6]">Model & Quantization</div>
              <div className="text-[20px] font-semibold text-white mt-1 tabular-nums">
                {report.parameter_count} · {report.quantization}
              </div>
              <div className="text-[12px] text-[#9AA0A6] mt-1 tabular-nums">
                Weights ≈ {(report.weights_mb / 1024).toFixed(1)} GB · KV ≈ {(report.kv_cache_mb / 1024).toFixed(1)} GB
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08]">
              <div className="text-[11px] uppercase tracking-wider text-[#9AA0A6]">Required RAM / VRAM</div>
              <div className="text-[20px] font-semibold text-white mt-1 tabular-nums">
                {report.required_ram_gb} GB / {report.required_vram_gb} GB
              </div>
              <div className="text-[12px] text-[#9AA0A6] mt-1">
                Tier target: <strong className="text-white">{report.recommended_tier}</strong>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08]">
              <div className="text-[11px] uppercase tracking-wider text-[#9AA0A6]">Available RAM / VRAM</div>
              <div className="text-[20px] font-semibold text-white mt-1 tabular-nums">
                {report.available_ram_gb} GB / {report.available_vram_gb} GB
              </div>
              <div className="text-[12px] text-[#9AA0A6] mt-1 truncate" title={report.available_source}>
                Source: {report.available_source}
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08]">
              <div className="text-[11px] uppercase tracking-wider text-[#9AA0A6]">Multi-user capacity</div>
              <div className="text-[20px] font-semibold text-white mt-1 tabular-nums">
                {report.estimated_concurrent_users > 0 ? `${report.estimated_concurrent_users} slots` : '0 slots'}
              </div>
              <div className="text-[12px] text-[#9AA0A6] mt-1">
                {report.multi_user_verdict === 'multi_user_ready'
                  ? 'Multi-user ready'
                  : report.multi_user_verdict === 'single_user_only'
                  ? 'Single user only'
                  : 'Not runnable on current host'}
              </div>
            </div>
          </div>

          {/* Explicit Yes/No verdicts */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              {
                label: 'Compatible with installed runtime',
                ok: report.runtime_compatible,
                detail: report.runtime_compatible
                  ? `Active runtime: ${report.installed_runtime}`
                  : 'No llama.cpp / Ollama / vLLM runtime connected',
                icon: Server,
              },
              {
                label: 'Can load and run here',
                ok: report.can_load_and_run,
                detail: report.can_load_and_run
                  ? 'Sufficient memory & compatible engine detected'
                  : `Requires ${report.required_ram_gb} GB RAM or ${report.required_vram_gb} GB VRAM node`,
                icon: Cpu,
              },
              {
                label: 'Can handle multiple users',
                ok: report.can_handle_multiple_users,
                detail: report.can_handle_multiple_users
                  ? `Estimated ${report.estimated_concurrent_users} concurrent sessions`
                  : 'Scale to a dedicated GPU node (vLLM / llama-server)',
                icon: Users,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className="p-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08] flex items-start gap-3"
                >
                  <Icon className="w-4 h-4 text-[#9AA0A6] shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-medium text-white">{item.label}</span>
                      {item.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-400 shrink-0" />
                      )}
                    </div>
                    <p className="text-[12px] text-[#9AA0A6] mt-1">{item.detail}</p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Real live host hardware probe */}
          <div className="p-5 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-white">
                <HardDrive className="w-4 h-4 text-[#A8C7FA]" />
                Live host probe
              </div>
              <span className="text-[11.5px] text-[#9AA0A6] font-mono">
                {report.host.environment_type.replace(/_/g, ' ')}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
              <div>
                <div className="text-[#9AA0A6]">CPU</div>
                <div className="text-white font-medium mt-0.5 truncate" title={report.host.cpu_model || 'Unavailable'}>
                  {report.host.cpu_cores_visible ? `${report.host.cpu_cores_visible} cores` : 'Unknown'}
                </div>
              </div>
              <div>
                <div className="text-[#9AA0A6]">GPU VRAM</div>
                <div className="text-white font-medium mt-0.5">
                  {report.host.gpu_detected ? `${report.host.gpu_vram_free_mb} MB free` : 'None (CPU-only)'}
                </div>
              </div>
              <div>
                <div className="text-[#9AA0A6]">PHP request limit</div>
                <div className="text-white font-medium mt-0.5">
                  {report.host.php_memory_limit || 'Node preview'}
                </div>
              </div>
              <div>
                <div className="text-[#9AA0A6]">Free disk</div>
                <div className="text-white font-medium mt-0.5 tabular-nums">
                  {report.host.disk_free_gb !== null ? `${report.host.disk_free_gb} GB` : '—'}
                </div>
              </div>
            </div>
            <div className="pt-2 border-t border-white/[0.06] flex flex-wrap gap-x-5 gap-y-1.5 text-[11.5px] text-[#9AA0A6]">
              <span>
                llama.cpp: <strong className={report.host.installed_runtimes.llama_cpp ? 'text-emerald-300' : 'text-[#C4C7C5]'}>{report.host.installed_runtimes.llama_cpp ? 'Installed' : 'Not installed'}</strong>
              </span>
              <span>
                Ollama: <strong className={report.host.installed_runtimes.ollama ? 'text-emerald-300' : 'text-[#C4C7C5]'}>{report.host.installed_runtimes.ollama ? 'Installed' : 'Not installed'}</strong>
              </span>
              <span>
                vLLM: <strong className={report.host.installed_runtimes.vllm ? 'text-emerald-300' : 'text-[#C4C7C5]'}>{report.host.installed_runtimes.vllm ? 'Installed' : 'Not installed'}</strong>
              </span>
              <span>
                shell_exec: <strong className={report.host.shell_exec_allowed ? 'text-emerald-300' : 'text-amber-300'}>{report.host.shell_exec_allowed ? 'Allowed' : 'Disabled'}</strong>
              </span>
              <span>
                FFI: <strong className={report.host.ffi_loaded ? 'text-emerald-300' : 'text-amber-300'}>{report.host.ffi_loaded ? 'Loaded' : 'Unavailable'}</strong>
              </span>
            </div>
            <p className="text-[11.5px] text-[#9AA0A6]">{report.host.host_ram_note}</p>
          </div>

          {/* Universal 3B -> 7B/8B -> 14B -> 32B -> 70B -> 120B+ Scaling Matrix */}
          <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] overflow-hidden">
            <div className="p-5 border-b border-white/[0.08]">
              <h3 className="text-[15px] font-semibold text-white">
                Universal Scaling Matrix (3B to 120B+)
              </h3>
              <p className="text-[12px] text-[#9AA0A6] mt-0.5">
                Start with <strong className="text-white">7B/8B</strong> as the next practical target. Scale up to 14B, 32B, 70B, or larger simply by connecting a bigger runtime node — no redesign required.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead className="bg-[#17181A] text-[#9AA0A6] text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="px-4 py-3 font-medium">Tier</th>
                    <th className="px-4 py-3 font-medium">Q4 Weights</th>
                    <th className="px-4 py-3 font-medium">RAM Needed</th>
                    <th className="px-4 py-3 font-medium">VRAM (Q4 / FP16)</th>
                    <th className="px-4 py-3 font-medium">Recommended Hardware</th>
                    <th className="px-4 py-3 font-medium">Multi-user</th>
                    <th className="px-4 py-3 font-medium">Runtime</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {report.scaling_matrix.map((row) => {
                    const isSelectedTier = row.tier === report.recommended_tier;
                    return (
                      <tr
                        key={row.tier}
                        className={
                          row.is_next_target
                            ? 'bg-[#A8C7FA]/[0.07]'
                            : isSelectedTier
                            ? 'bg-white/[0.04]'
                            : 'hover:bg-white/[0.02]'
                        }
                      >
                        <td className="px-4 py-3 font-semibold text-white whitespace-nowrap">
                          {row.tier}
                          {row.is_next_target && (
                            <span className="block text-[10px] font-medium text-[#A8C7FA] uppercase tracking-wider mt-0.5">
                              Next target
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-[#C4C7C5] tabular-nums whitespace-nowrap">
                          ~{row.q4_weights_gb} GB
                        </td>
                        <td className="px-4 py-3 text-[#C4C7C5] tabular-nums whitespace-nowrap">
                          {row.ram_required_gb} GB
                        </td>
                        <td className="px-4 py-3 text-[#C4C7C5] tabular-nums whitespace-nowrap">
                          {row.vram_required_gb} GB / {row.fp16_vram_gb} GB
                        </td>
                        <td className="px-4 py-3 text-[#E3E3E3] min-w-[200px]">
                          {row.recommended_hardware}
                        </td>
                        <td className="px-4 py-3 text-[#9AA0A6] min-w-[180px]">
                          {row.multi_user_profile}
                        </td>
                        <td className="px-4 py-3 text-[#C4C7C5] whitespace-nowrap">
                          {row.preferred_runtime}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
