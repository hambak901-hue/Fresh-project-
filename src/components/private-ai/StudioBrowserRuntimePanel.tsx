/**
 * @file src/components/private-ai/StudioBrowserRuntimePanel.tsx
 * Zero-Cloud-Compute Browser Runtime (WebLLM / MLC-LLM) control panel.
 *
 * Includes all required controls:
 * - Prepare for Browser Runtime
 * - Check This Device
 * - Load on This Device
 * - Unload Model
 * - Test Inference
 * - Clear Local Model Cache
 * - View Memory Usage
 * - View Inference Speed
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  Gauge,
  HardDrive,
  Laptop,
  Loader2,
  Play,
  Power,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { privateAiStudioApi } from '../../lib/privateAiStudioApi';
import { browserLlmEngine, type BrowserEngineSnapshot } from '../../lib/webllm/browserLlmEngine';
import { inspectBrowserDevice } from '../../lib/webllm/deviceCompatibility';
import { findCatalogModel, WEBLLM_MODEL_CATALOG } from '../../lib/webllm/modelCatalog';
import type {
  BrowserDeviceCapabilities,
  BrowserModelLifecycleState,
  BrowserModelPrepReport,
  BrowserRuntimeCatalogEntry,
  StudioModel,
} from './types';

interface StudioBrowserRuntimePanelProps {
  models: StudioModel[];
  onRefresh: () => Promise<void>;
  onJumpToChat?: () => void;
}

const LIFECYCLE_STAGES: Array<{ key: BrowserModelLifecycleState; label: string }> = [
  { key: 'stored', label: 'Stored' },
  { key: 'validated', label: 'Validated' },
  { key: 'prepared', label: 'Prepared' },
  { key: 'downloading_to_device', label: 'Downloading' },
  { key: 'loaded_locally', label: 'Loaded Locally' },
  { key: 'running', label: 'Running' },
  { key: 'unloaded', label: 'Unloaded' },
  { key: 'failed', label: 'Failed' },
];

export const StudioBrowserRuntimePanel: React.FC<StudioBrowserRuntimePanelProps> = ({
  models,
  onRefresh,
  onJumpToChat,
}) => {
  const [snap, setSnap] = useState<BrowserEngineSnapshot>(() => browserLlmEngine.getSnapshot());
  const [catalog, setCatalog] = useState<BrowserRuntimeCatalogEntry[]>(WEBLLM_MODEL_CATALOG);
  const [device, setDevice] = useState<BrowserDeviceCapabilities | null>(null);
  const [checkingDevice, setCheckingDevice] = useState(false);

  const [selectedStoredModelId, setSelectedStoredModelId] = useState<string>(models[0]?.id || '');
  const [prepReport, setPrepReport] = useState<BrowserModelPrepReport | null>(null);
  const [preparing, setPreparing] = useState(false);

  const [showMemoryPanel, setShowMemoryPanel] = useState(false);
  const [showSpeedPanel, setShowSpeedPanel] = useState(false);

  const [testPrompt, setTestPrompt] = useState('Reply in one concise sentence confirming you are running locally inside my browser.');
  const [testOutput, setTestOutput] = useState<string | null>(null);
  const [testMeta, setTestMeta] = useState<{ modelId: string; device: string; tokens: number; latencyMs: number; tps: number } | null>(null);
  const [testing, setTesting] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const appliedMobileDefaultRef = useRef(false);

  useEffect(() => {
    const unsub = browserLlmEngine.subscribe(setSnap);
    return () => unsub();
  }, []);

  useEffect(() => {
    privateAiStudioApi
      .getBrowserRuntimeCatalog()
      .then((res) => {
        if (Array.isArray(res.models) && res.models.length > 0) setCatalog(res.models);
      })
      .catch(() => {
        // Use bundled verified catalog seamlessly
      });
  }, []);

  useEffect(() => {
    void browserLlmEngine.refreshCacheFlags(catalog.map((m) => m.model_id));
  }, [catalog]);

  // Default mobile / <=4 GB RAM devices to a compact model so users don't accidentally stall on a 1.95 GB pull
  useEffect(() => {
    if (appliedMobileDefaultRef.current || snap.loadedModelId || snap.lifecycle === 'downloading_to_device') {
      return;
    }
    appliedMobileDefaultRef.current = true;
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
    const isMobileUa = Boolean(nav?.userAgent && /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent));
    const memGb = typeof nav?.deviceMemory === 'number' ? nav.deviceMemory : null;
    if (isMobileUa || (memGb !== null && memGb <= 4)) {
      const compactId = 'SmolLM2-360M-Instruct-q4f16_1-MLC';
      if (snap.selectedModelId !== compactId) {
        browserLlmEngine.setSelectedModel(compactId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedCatalogModel =
    catalog.find((m) => m.model_id === snap.selectedModelId) ||
    findCatalogModel(snap.selectedModelId) ||
    catalog[0];

  const runDeviceCheck = useCallback(async (modelOverride?: BrowserRuntimeCatalogEntry | null) => {
    setCheckingDevice(true);
    setError(null);
    try {
      const caps = await inspectBrowserDevice(modelOverride ?? selectedCatalogModel);
      setDevice(caps);
      browserLlmEngine.setDeviceLabel(caps.device_label);
    } catch (err: any) {
      setError(err?.message || 'Unable to inspect browser hardware.');
    } finally {
      setCheckingDevice(false);
    }
  }, [selectedCatalogModel]);

  useEffect(() => {
    void runDeviceCheck(selectedCatalogModel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.selectedModelId]);

  const handlePrepareStoredModel = async () => {
    if (!selectedStoredModelId) {
      setError('Select a stored model from your registry first, or pick a verified prebuilt MLC model below.');
      return;
    }
    setPreparing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await privateAiStudioApi.prepareModelForBrowser(selectedStoredModelId);
      setPrepReport(res.preparation);
      if (res.preparation.suggested_prebuilt_model_id) {
        browserLlmEngine.setSelectedModel(res.preparation.suggested_prebuilt_model_id);
      }
      setNotice(
        res.preparation.browser_ready
          ? `Prepared '${res.preparation.model_name}' for WebLLM browser execution.`
          : `Validated '${res.preparation.model_name}' (${res.preparation.original_format}): conversion to MLC-WebGPU is required. We suggested '${res.preparation.suggested_prebuilt_model_id}' for immediate browser testing.`
      );
      await onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Preparation check failed.');
    } finally {
      setPreparing(false);
    }
  };

  const handleLoadOnDevice = async () => {
    setError(null);
    setNotice(null);
    const caps = await inspectBrowserDevice(selectedCatalogModel);
    setDevice(caps);
    browserLlmEngine.setDeviceLabel(caps.device_label);
    if (!caps.webgpu_supported || !caps.webgpu_adapter_available) {
      setError(caps.verdict_reason);
      return;
    }
    if (caps.verdict === 'unsupported_features' || caps.verdict === 'insufficient_storage') {
      setError(caps.verdict_reason);
      return;
    }
    try {
      await browserLlmEngine.loadModel(selectedCatalogModel.model_id);
      setNotice(`Loaded ${selectedCatalogModel.display_name} locally on ${caps.device_label}. Zero cloud compute is active.`);
    } catch (err: any) {
      setError(err?.message || 'Failed to load browser model.');
    }
  };

  const handleUnload = async () => {
    setError(null);
    setNotice(null);
    await browserLlmEngine.unloadModel();
    setNotice('Model unloaded from WebGPU memory. Cached weights remain on your device for faster reload.');
  };

  const handleClearCache = async () => {
    setError(null);
    setNotice(null);
    try {
      await browserLlmEngine.clearCacheForModel(selectedCatalogModel.model_id);
      setNotice(`Cleared local browser cache for ${selectedCatalogModel.display_name}.`);
    } catch (err: any) {
      setError(err?.message || 'Failed to clear local browser cache.');
    }
  };

  const handleTestInference = async () => {
    if (!snap.loadedModelId) {
      setError('Click "Load on This Device" first before running Test Inference.');
      return;
    }
    setTesting(true);
    setError(null);
    setNotice(null);
    setTestOutput('');
    setTestMeta(null);
    try {
      const result = await browserLlmEngine.generateStream(
        [
          {
            role: 'system',
            content: 'You are a concise, private assistant running locally inside the user browser via WebLLM WebGPU. Never mention cloud APIs.',
          },
          { role: 'user', content: testPrompt.trim() || 'Say hello from local WebGPU.' },
        ],
        (partial) => setTestOutput(partial),
        { temperature: 0.3, maxTokens: 160 }
      );
      setTestOutput(result.content);
      setTestMeta({
        modelId: result.modelId,
        device: snap.deviceLabel,
        tokens: result.tokenCount,
        latencyMs: result.latencyMs,
        tps: result.tokensPerSec,
      });
      setNotice(`Verified real local inference on ${snap.deviceLabel} (${result.tokensPerSec} tok/s, zero cloud calls).`);
    } catch (err: any) {
      setError(err?.message || 'Local test inference failed.');
    } finally {
      setTesting(false);
    }
  };

  const handleToggleMemory = async () => {
    const next = !showMemoryPanel;
    setShowMemoryPanel(next);
    if (next) {
      await browserLlmEngine.refreshMemoryMetrics();
    }
  };

  const isCached = Boolean(snap.cachedModels[selectedCatalogModel.model_id]);
  const isLoaded = snap.loadedModelId === selectedCatalogModel.model_id;
  const isDownloading = snap.lifecycle === 'downloading_to_device';

  return (
    <div className="space-y-5">
      {/* Architecture honesty banner */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#1E1F20] border border-[#2F6FED]/35 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-white">
            <Laptop className="w-4 h-4 text-[#A8C7FA]" />
            <h3 className="text-[15px] font-semibold">Zero-Cloud-Compute Browser Runtime (WebLLM / MLC-LLM)</h3>
          </div>
          <span className="text-[11px] font-mono text-[#A8C7FA]">
            cPanel = storage &amp; dashboard · Your device = GPU inference
          </span>
        </div>
        <p className="text-[12.5px] text-[#C4C7C5] leading-relaxed">
          Downloads compatible MLC-WebGPU models directly into <strong className="text-white">this browser’s local cache</strong> and executes inference inside a dedicated Web Worker using your device’s GPU. <strong className="text-white">Zero PHP inference, zero OpenAI/Runware calls, zero prompts leaving your device.</strong>
        </p>
        <p className="text-[11.5px] text-[#9AA0A6]">
          Important: WebLLM cannot execute raw <code className="font-mono text-[#E3E3E3]">.gguf</code> files directly — models must be in MLC-WebGPU format (<code className="font-mono text-[#E3E3E3]">mlc-chat-config.json</code> + shards + WASM library). Remote server adapters (<code className="font-mono text-[#E3E3E3]">llama.cpp</code>, <code className="font-mono text-[#E3E3E3]">Ollama</code>, <code className="font-mono text-[#E3E3E3]">vLLM</code>) stay fully intact under Runtime nodes.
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

      {/* 8-Stage Lifecycle Pipeline */}
      <div className="p-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-[#9AA0A6]">Browser model lifecycle</span>
          <span className="text-[12px] font-semibold uppercase tracking-wide text-white">
            {snap.lifecycle.replace(/_/g, ' ')}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1.5">
          {LIFECYCLE_STAGES.map((stage) => {
            const active = snap.lifecycle === stage.key;
            const isFailed = active && stage.key === 'failed';
            const isLive = active && (stage.key === 'loaded_locally' || stage.key === 'running');
            return (
              <div
                key={stage.key}
                className={`px-2 py-2 rounded-xl border text-center text-[11px] font-medium leading-tight ${
                  isFailed
                    ? 'bg-red-500/15 border-red-400/40 text-red-200'
                    : isLive
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                    : active
                    ? 'bg-[#A8C7FA]/15 border-[#A8C7FA]/50 text-[#A8C7FA]'
                    : 'bg-[#131314] border-white/[0.06] text-[#7D8287]'
                }`}
              >
                {stage.label}
              </div>
            );
          })}
        </div>
        {isDownloading && (
          <div className="space-y-2 pt-1">
            <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full bg-[#2F6FED] transition-all duration-200"
                style={{ width: `${snap.progressPercent}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11.5px] text-[#C4C7C5] font-mono tabular-nums min-w-0 flex-1">
                {snap.progressPercent}% · {snap.progressText}
              </p>
              <button
                type="button"
                onClick={() => void handleUnload()}
                className="h-8 px-3 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-200 text-[12px] font-medium shrink-0"
              >
                Cancel download
              </button>
            </div>
          </div>
        )}
        {!isDownloading && (
          <p className="text-[11.5px] text-[#9AA0A6]">{snap.progressText}</p>
        )}
      </div>

      {/* Model Selector + Primary 8 Controls */}
      <div className="p-5 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <label className="flex-1 space-y-1.5">
            <span className="text-[12px] font-medium text-[#C4C7C5]">
              Select verified MLC-WebGPU model to load on this device
            </span>
            <select
              value={selectedCatalogModel.model_id}
              onChange={(e) => browserLlmEngine.setSelectedModel(e.target.value)}
              disabled={isDownloading}
              className="w-full h-11 px-3 rounded-xl bg-[#131314] border border-white/[0.12] text-[13px] text-white focus:outline-none focus:border-[#A8C7FA]"
            >
              {catalog.map((m) => (
                <option key={m.model_id} value={m.model_id}>
                  {m.display_name} — ~{m.approx_download_mb} MB dl / {m.vram_required_mb} MB VRAM
                  {snap.cachedModels[m.model_id] ? ' [Cached]' : ''}
                </option>
              ))}
            </select>
          </label>
          <div className="text-[11.5px] text-[#9AA0A6] sm:text-right shrink-0">
            <div>
              Cache status:{' '}
              <strong className={isCached ? 'text-emerald-300' : 'text-[#C4C7C5]'}>
                {isCached ? 'Cached in browser' : 'Not downloaded'}
              </strong>
            </div>
            <div>
              Format: <strong className="text-white">{selectedCatalogModel.quantization}</strong>
              {selectedCatalogModel.is_coding_focused ? ' · Coding' : ''}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[12px] bg-[#131314] border border-white/[0.07] rounded-xl p-3.5">
          <div>
            <span className="text-[#8E918F]">Approx. download</span>
            <p className="text-white font-semibold tabular-nums mt-0.5">{selectedCatalogModel.approx_download_mb} MB</p>
          </div>
          <div>
            <span className="text-[#8E918F]">Est. GPU VRAM / memory</span>
            <p className="text-white font-semibold tabular-nums mt-0.5">{selectedCatalogModel.vram_required_mb} MB ({selectedCatalogModel.recommended_ram_gb} GB+ RAM)</p>
          </div>
          <div>
            <span className="text-[#8E918F]">Best for</span>
            <p className="text-white font-medium mt-0.5">{selectedCatalogModel.recommended_for}</p>
          </div>
        </div>

        {device &&
          device.device_memory_gb !== null &&
          selectedCatalogModel.recommended_ram_gb > device.device_memory_gb && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-500/10 border border-amber-400/25 text-amber-200 text-[12px]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
              <div className="space-y-0.5">
                <p className="font-medium">
                  Memory warning: {selectedCatalogModel.display_name} recommends {selectedCatalogModel.recommended_ram_gb} GB+ RAM,
                  but this device reports ~{device.device_memory_gb} GB.
                </p>
                <p className="text-amber-200/80">
                  Downloads may be slow or crash the tab on memory-constrained devices. Consider{' '}
                  <strong>SmolLM2 360M Instruct (Q4F16)</strong> (~240 MB) or{' '}
                  <strong>Qwen2.5 Coder 0.5B Instruct (Q4F16)</strong> (~420 MB).
                </p>
              </div>
            </div>
          )}

        {/* All Required Action Controls */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void runDeviceCheck(selectedCatalogModel)}
            disabled={checkingDevice}
            className="h-10 px-4 rounded-full bg-[#2E3033] hover:bg-[#3A3C40] text-white text-[12.5px] font-medium inline-flex items-center gap-2 disabled:opacity-50"
          >
            {checkingDevice ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Laptop className="w-3.5 h-3.5" />}
            <span>Check This Device</span>
          </button>

          <button
            type="button"
            onClick={() => void handleLoadOnDevice()}
            disabled={isDownloading}
            className="h-10 px-5 rounded-full bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[12.5px] font-medium inline-flex items-center gap-2 disabled:opacity-50"
          >
            {isDownloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            <span>{isLoaded ? 'Reload on This Device' : 'Load on This Device'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleUnload()}
            disabled={!snap.loadedModelId && !isDownloading}
            className="h-10 px-4 rounded-full bg-[#2E3033] hover:bg-[#3A3C40] text-white text-[12.5px] font-medium inline-flex items-center gap-2 disabled:opacity-40"
          >
            <Power className="w-3.5 h-3.5" />
            <span>Unload Model</span>
          </button>

          <button
            type="button"
            onClick={() => void handleTestInference()}
            disabled={!snap.loadedModelId || testing}
            className="h-10 px-4 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-[12.5px] font-medium inline-flex items-center gap-2 disabled:opacity-40"
          >
            {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span>Test Inference</span>
          </button>

          <button
            type="button"
            onClick={() => void handleClearCache()}
            disabled={isDownloading}
            className="h-10 px-4 rounded-full bg-red-500/15 hover:bg-red-500/25 text-red-200 text-[12.5px] font-medium inline-flex items-center gap-2 disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Local Model Cache</span>
          </button>

          <button
            type="button"
            onClick={() => void handleToggleMemory()}
            className={`h-10 px-4 rounded-full text-[12.5px] font-medium inline-flex items-center gap-2 border ${
              showMemoryPanel
                ? 'bg-[#A8C7FA]/15 border-[#A8C7FA]/40 text-[#A8C7FA]'
                : 'bg-[#2E3033] border-transparent text-white hover:bg-[#3A3C40]'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>View Memory Usage</span>
          </button>

          <button
            type="button"
            onClick={() => setShowSpeedPanel((v) => !v)}
            className={`h-10 px-4 rounded-full text-[12.5px] font-medium inline-flex items-center gap-2 border ${
              showSpeedPanel
                ? 'bg-[#A8C7FA]/15 border-[#A8C7FA]/40 text-[#A8C7FA]'
                : 'bg-[#2E3033] border-transparent text-white hover:bg-[#3A3C40]'
            }`}
          >
            <Gauge className="w-3.5 h-3.5" />
            <span>View Inference Speed</span>
          </button>

          {isLoaded && onJumpToChat && (
            <button
              type="button"
              onClick={onJumpToChat}
              className="h-10 px-4 rounded-full bg-white text-[#131314] hover:bg-[#E3E3E3] text-[12.5px] font-semibold inline-flex items-center gap-2"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Open Local Chat</span>
            </button>
          )}
        </div>

        {/* Memory panel */}
        {showMemoryPanel && (
          <div className="p-4 rounded-xl bg-[#131314] border border-white/[0.08] space-y-2 text-[12px]">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">Local device &amp; browser memory usage</span>
              <button
                type="button"
                onClick={() => void browserLlmEngine.refreshMemoryMetrics()}
                className="text-[#A8C7FA] hover:underline inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" /> Refresh
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <div>
                <span className="text-[#8E918F]">Est. model VRAM</span>
                <p className="text-white font-mono mt-0.5">{snap.metrics.estimated_vram_mb ? `${snap.metrics.estimated_vram_mb} MB` : '0 MB (unloaded)'}</p>
              </div>
              <div>
                <span className="text-[#8E918F]">JS heap used</span>
                <p className="text-white font-mono mt-0.5">
                  {snap.metrics.js_heap_used_mb !== null ? `${snap.metrics.js_heap_used_mb} / ${snap.metrics.js_heap_limit_mb ?? '?'} MB` : 'Hidden by browser'}
                </p>
              </div>
              <div>
                <span className="text-[#8E918F]">Cache quota free</span>
                <p className="text-white font-mono mt-0.5">
                  {device?.storage_free_mb !== null && device?.storage_free_mb !== undefined
                    ? `${device.storage_free_mb} MB`
                    : 'Unknown'}
                </p>
              </div>
              <div>
                <span className="text-[#8E918F]">Cache used</span>
                <p className="text-white font-mono mt-0.5">
                  {device?.storage_usage_mb !== null && device?.storage_usage_mb !== undefined
                    ? `${device.storage_usage_mb} MB`
                    : 'Unknown'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Speed panel */}
        {showSpeedPanel && (
          <div className="p-4 rounded-xl bg-[#131314] border border-white/[0.08] space-y-2 text-[12px]">
            <div className="flex items-center gap-2 font-semibold text-white">
              <Activity className="w-4 h-4 text-[#A8C7FA]" />
              <span>Local WebGPU inference speed telemetry</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <div>
                <span className="text-[#8E918F]">Tokens / sec</span>
                <p className="text-white font-mono mt-0.5">{snap.metrics.last_tokens_per_sec !== null ? `${snap.metrics.last_tokens_per_sec} tok/s` : '—'}</p>
              </div>
              <div>
                <span className="text-[#8E918F]">Time to first token</span>
                <p className="text-white font-mono mt-0.5">{snap.metrics.last_ttft_ms !== null ? `${snap.metrics.last_ttft_ms} ms` : '—'}</p>
              </div>
              <div>
                <span className="text-[#8E918F]">Last load time</span>
                <p className="text-white font-mono mt-0.5">{snap.metrics.last_load_ms !== null ? `${(snap.metrics.last_load_ms / 1000).toFixed(1)} s` : '—'}</p>
              </div>
              <div>
                <span className="text-[#8E918F]">Local turns run</span>
                <p className="text-white font-mono mt-0.5">{snap.metrics.total_local_turns}</p>
              </div>
            </div>
            {snap.lastStatsText && (
              <p className="text-[11px] font-mono text-[#9AA0A6] pt-1">{snap.lastStatsText}</p>
            )}
          </div>
        )}

        {/* Quick Test Inference prompt box */}
        <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
          <label className="block space-y-1">
            <span className="text-[12px] text-[#9AA0A6]">Test Inference prompt (runs strictly inside this browser)</span>
            <input
              value={testPrompt}
              onChange={(e) => setTestPrompt(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[12.5px] text-white"
            />
          </label>
          {testOutput !== null && (
            <div className="p-3.5 rounded-xl bg-[#131314] border border-emerald-400/25 space-y-1.5">
              <div className="text-[11px] text-emerald-300 font-medium">
                Local Browser Response · Zero Cloud Compute
                {testMeta ? ` · ${testMeta.modelId} · ${testMeta.device} · ${testMeta.tokens} tok · ${testMeta.tps} tok/s` : ''}
              </div>
              <p className="text-[13px] text-[#E3E3E3] whitespace-pre-wrap">{testOutput || 'Generating...'}</p>
            </div>
          )}
        </div>
      </div>

      {/* Device Compatibility Checker Report */}
      {device && (
        <div className="p-5 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {device.verdict === 'compatible' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
              ) : device.verdict === 'tight_memory' ? (
                <AlertTriangle className="w-5 h-5 text-amber-400" />
              ) : (
                <XCircle className="w-5 h-5 text-red-400" />
              )}
              <div>
                <h4 className="text-[14.5px] font-semibold text-white">
                  Device Compatibility Report — {device.device_label}
                </h4>
                <p className="text-[12px] text-[#9AA0A6]">{device.verdict_reason}</p>
              </div>
            </div>
            <span className="text-[11px] uppercase font-mono text-[#C4C7C5]">
              {device.verdict.replace(/_/g, ' ')}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
            <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.06]">
              <span className="text-[#8E918F]">WebGPU</span>
              <p className={`font-semibold mt-0.5 ${device.webgpu_adapter_available ? 'text-emerald-300' : 'text-red-300'}`}>
                {device.webgpu_adapter_available ? 'Ready' : device.webgpu_supported ? 'No adapter' : 'Unavailable'}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.06]">
              <span className="text-[#8E918F]">shader-f16</span>
              <p className="font-semibold text-white mt-0.5">{device.has_shader_f16 ? 'Supported' : 'Not supported'}</p>
            </div>
            <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.06]">
              <span className="text-[#8E918F]">Reported RAM (capped)</span>
              <p className="font-semibold text-white mt-0.5">
                {device.device_memory_gb !== null ? `${device.device_memory_gb} GB` : 'Hidden'}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.06]">
              <span className="text-[#8E918F]">Browser free storage</span>
              <p className="font-semibold text-white mt-0.5 tabular-nums">
                {device.storage_free_mb !== null ? `${device.storage_free_mb} MB` : 'Unknown'}
              </p>
            </div>
          </div>

          {device.warnings.length > 0 && (
            <div className="space-y-1.5 text-[11.5px] text-amber-200/90 bg-amber-500/10 border border-amber-400/20 rounded-xl p-3.5">
              {device.warnings.map((w, i) => (
                <p key={i}>• {w}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Prepare Stored Model for Browser Runtime */}
      <div className="p-5 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-4">
        <div className="flex items-center gap-2 text-white">
          <Cpu className="w-4 h-4 text-[#A8C7FA]" />
          <h4 className="text-[14.5px] font-semibold">Prepare Stored Server Model for Browser Runtime</h4>
        </div>
        <p className="text-[12.5px] text-[#9AA0A6]">
          Checks whether a model uploaded to your private cPanel storage is already in MLC-WebGPU format or requires offline conversion. Original uploaded files remain untouched.
        </p>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <select
            value={selectedStoredModelId}
            onChange={(e) => setSelectedStoredModelId(e.target.value)}
            className="flex-1 h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
          >
            <option value="">Select a stored model...</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.format.toUpperCase()} · {m.parameter_count || 'Auto'})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void handlePrepareStoredModel()}
            disabled={!selectedStoredModelId || preparing}
            className="h-10 px-5 rounded-full bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[12.5px] font-medium inline-flex items-center gap-2 disabled:opacity-40 shrink-0"
          >
            {preparing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
            <span>Prepare for Browser Runtime</span>
          </button>
        </div>

        {prepReport && (
          <div className="p-4 rounded-xl bg-[#131314] border border-white/[0.08] space-y-2.5 text-[12.5px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-white">{prepReport.model_name}</strong>
              <span className={prepReport.browser_ready ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>
                {prepReport.browser_ready ? 'Browser Ready (MLC)' : 'Conversion Required'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11.5px]">
              <div><span className="text-[#8E918F]">Original format:</span> <strong className="text-white">{prepReport.original_format}</strong></div>
              <div><span className="text-[#8E918F]">Prepared format:</span> <strong className="text-white">{prepReport.prepared_format}</strong></div>
              <div><span className="text-[#8E918F]">Download est.:</span> <strong className="text-white">~{prepReport.download_size_mb} MB</strong></div>
              <div><span className="text-[#8E918F]">Device req.:</span> <strong className="text-white">{prepReport.recommended_device_ram_gb} GB+ RAM</strong></div>
            </div>
            <p className="text-[#C4C7C5]">{prepReport.summary}</p>
            <p className="text-[11.5px] text-[#8E918F]">{prepReport.technical_reason}</p>
            {prepReport.conversion_commands.length > 0 && (
              <pre className="p-3 rounded-lg bg-[#0D0E0F] border border-white/[0.06] overflow-x-auto text-[11px] font-mono text-[#E3E3E3]">
                {prepReport.conversion_commands.join('\n')}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
