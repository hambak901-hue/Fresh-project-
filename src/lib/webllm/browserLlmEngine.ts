/**
 * @file src/lib/webllm/browserLlmEngine.ts
 * Singleton controller managing the @mlc-ai/web-llm Web Worker engine.
 *
 * Lifecycle states:
 *   stored -> validated -> prepared -> downloading_to_device -> loaded_locally -> running -> unloaded / failed
 *
 * Zero cloud compute guarantee:
 * - Prompts & outputs never leave the user's device during inference.
 * - Weight files are downloaded directly to browser CacheStorage / IndexedDB via WebLLM.
 * - cPanel / PHP never executes model weights.
 */

import {
  CreateWebWorkerMLCEngine,
  deleteModelAllInfoInCache,
  hasModelInCache,
  prebuiltAppConfig,
  type InitProgressReport,
  type MLCEngineInterface,
} from '@mlc-ai/web-llm';
import type {
  BrowserModelLifecycleState,
  BrowserRuntimeMetrics,
} from '../../components/private-ai/types';
import { findCatalogModel } from './modelCatalog';

export interface BrowserEngineSnapshot {
  lifecycle: BrowserModelLifecycleState;
  loadedModelId: string | null;
  selectedModelId: string;
  progressPercent: number;
  progressText: string;
  cachedModels: Record<string, boolean>;
  error: string | null;
  deviceLabel: string;
  metrics: BrowserRuntimeMetrics;
  isGenerating: boolean;
  lastStatsText: string | null;
}

type Listener = (snap: BrowserEngineSnapshot) => void;

const DEFAULT_MODEL_ID = 'Llama-3.2-1B-Instruct-q4f16_1-MLC';

function initialMetrics(): BrowserRuntimeMetrics {
  return {
    last_load_ms: null,
    last_ttft_ms: null,
    last_latency_ms: null,
    last_prompt_tokens: 0,
    last_completion_tokens: 0,
    last_tokens_per_sec: null,
    js_heap_used_mb: null,
    js_heap_limit_mb: null,
    estimated_vram_mb: null,
    runtime_stats_text: null,
    total_local_turns: 0,
  };
}

function readJsHeap(): { used: number | null; limit: number | null } {
  const perf = typeof performance !== 'undefined' ? (performance as any) : null;
  const mem = perf?.memory;
  if (!mem) return { used: null, limit: null };
  return {
    used: typeof mem.usedJSHeapSize === 'number' ? Math.round(mem.usedJSHeapSize / (1024 * 1024)) : null,
    limit: typeof mem.jsHeapSizeLimit === 'number' ? Math.round(mem.jsHeapSizeLimit / (1024 * 1024)) : null,
  };
}

function guessSimpleDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Browser';
  const ua = navigator.userAgent || '';
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
    ? 'Chrome'
    : /Firefox\//.test(ua)
    ? 'Firefox'
    : /Safari/.test(ua)
    ? 'Safari'
    : 'Browser';
  return `${browser} (${mobile ? 'Mobile' : 'Desktop'})`;
}

class BrowserLlmEngineManager {
  private engine: MLCEngineInterface | null = null;
  private worker: Worker | null = null;
  private listeners = new Set<Listener>();
  private aborted = false;

  private state: BrowserEngineSnapshot = {
    lifecycle: 'prepared',
    loadedModelId: null,
    selectedModelId: DEFAULT_MODEL_ID,
    progressPercent: 0,
    progressText: 'Idle — click Load on This Device to download & initialize via WebGPU.',
    cachedModels: {},
    error: null,
    deviceLabel: guessSimpleDeviceLabel(),
    metrics: initialMetrics(),
    isGenerating: false,
    lastStatsText: null,
  };

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): BrowserEngineSnapshot {
    return { ...this.state, metrics: { ...this.state.metrics }, cachedModels: { ...this.state.cachedModels } };
  }

  private emit(patch: Partial<BrowserEngineSnapshot>) {
    this.state = { ...this.state, ...patch };
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  setDeviceLabel(label: string) {
    if (label && label !== this.state.deviceLabel) {
      this.emit({ deviceLabel: label });
    }
  }

  setSelectedModel(modelId: string) {
    if (modelId === this.state.selectedModelId) return;
    if (this.state.lifecycle === 'downloading_to_device') {
      return;
    }
    const isAlreadyLoaded = this.state.loadedModelId === modelId;
    this.emit({
      selectedModelId: modelId,
      error: null,
      lifecycle: isAlreadyLoaded ? 'loaded_locally' : this.state.loadedModelId ? this.state.lifecycle : 'prepared',
      progressPercent: isAlreadyLoaded ? 100 : 0,
      progressText: isAlreadyLoaded
        ? `Loaded locally on ${this.state.deviceLabel}. Zero cloud compute.`
        : `Ready — click Load on This Device to download & initialize ${modelId} via WebGPU.`,
    });
  }

  async refreshCacheFlags(modelIds: string[]): Promise<Record<string, boolean>> {
    const flags: Record<string, boolean> = { ...this.state.cachedModels };
    for (const id of modelIds) {
      try {
        flags[id] = await hasModelInCache(id, prebuiltAppConfig);
      } catch {
        flags[id] = false;
      }
    }
    this.emit({ cachedModels: flags });
    return flags;
  }

  async loadModel(modelId?: string): Promise<void> {
    const targetId = modelId || this.state.selectedModelId;
    if (this.state.lifecycle === 'downloading_to_device') {
      throw new Error('A browser model is already downloading. Wait for completion or unload first.');
    }
    if (typeof navigator === 'undefined' || !(navigator as any).gpu) {
      const msg = 'WebGPU is unavailable in this browser. Open HAMBAK AI Studio in Chrome, Edge, or Safari 18+ on a WebGPU-capable device.';
      this.emit({ lifecycle: 'failed', error: msg, progressText: msg });
      throw new Error(msg);
    }

    // Verify model exists in installed WebLLM prebuilt catalog
    const inCatalog = prebuiltAppConfig.model_list.some((m) => m.model_id === targetId);
    if (!inCatalog) {
      const msg = `Model '${targetId}' is not present in the installed @mlc-ai/web-llm prebuilt MLC registry.`;
      this.emit({ lifecycle: 'failed', error: msg, progressText: msg });
      throw new Error(msg);
    }

    const startedAt = performance.now();
    this.emit({
      selectedModelId: targetId,
      lifecycle: 'downloading_to_device',
      progressPercent: 1,
      progressText: `Initializing Web Worker for ${targetId}...`,
      error: null,
    });

    try {
      // Reuse existing worker or spin up a fresh one cleanly
      if (this.engine && this.state.loadedModelId && this.state.loadedModelId !== targetId) {
        try {
          await this.engine.unload();
        } catch {
          // ignore
        }
      }

      let workerInitTimer: number | null = null;
      let rejectWorkerError: ((err: Error) => void) | null = null;
      const workerErrorPromise = new Promise<never>((_, reject) => {
        rejectWorkerError = reject;
      });

      if (!this.worker) {
        this.worker = new Worker(new URL('./webllm.worker.ts', import.meta.url), { type: 'module' });
      }
      const onWorkerError = (ev: ErrorEvent) => {
        const msg = ev?.message || 'WebLLM Web Worker failed to start (check browser console or network).';
        rejectWorkerError?.(new Error(msg));
      };
      const onWorkerMsgError = () => {
        rejectWorkerError?.(new Error('WebLLM Web Worker message serialization failed.'));
      };
      this.worker.addEventListener('error', onWorkerError);
      this.worker.addEventListener('messageerror', onWorkerMsgError);

      let gotAnyProgress = false;
      const initProgressCallback = (report: InitProgressReport) => {
        gotAnyProgress = true;
        if (workerInitTimer !== null) {
          window.clearTimeout(workerInitTimer);
          workerInitTimer = null;
        }
        const pct = Math.max(0, Math.min(100, Math.round((report.progress || 0) * 100)));
        this.emit({
          progressPercent: pct,
          progressText: report.text || `Downloading / compiling shaders (${pct}%)...`,
        });
      };

      workerInitTimer = window.setTimeout(() => {
        if (!gotAnyProgress && this.state.lifecycle === 'downloading_to_device') {
          this.emit({
            progressText: `Still initializing Web Worker for ${targetId}… If this hangs on mobile Chrome, tap Cancel download and retry on Wi-Fi or a desktop Chrome/Edge browser.`,
          });
        }
      }, 25000);

      try {
        if (!this.engine) {
          this.engine = await Promise.race([
            CreateWebWorkerMLCEngine(this.worker, targetId, {
              appConfig: prebuiltAppConfig,
              initProgressCallback,
            }),
            workerErrorPromise,
          ]);
        } else {
          this.engine.setInitProgressCallback(initProgressCallback);
          await Promise.race([this.engine.reload(targetId), workerErrorPromise]);
        }
      } finally {
        if (workerInitTimer !== null) {
          window.clearTimeout(workerInitTimer);
          workerInitTimer = null;
        }
        this.worker?.removeEventListener('error', onWorkerError);
        this.worker?.removeEventListener('messageerror', onWorkerMsgError);
      }

      const loadMs = Math.round(performance.now() - startedAt);
      const heap = readJsHeap();
      const cat = findCatalogModel(targetId);

      this.emit({
        lifecycle: 'loaded_locally',
        loadedModelId: targetId,
        progressPercent: 100,
        progressText: `Loaded locally on ${this.state.deviceLabel} in ${(loadMs / 1000).toFixed(1)}s. Zero cloud compute.`,
        error: null,
        cachedModels: { ...this.state.cachedModels, [targetId]: true },
        metrics: {
          ...this.state.metrics,
          last_load_ms: loadMs,
          js_heap_used_mb: heap.used,
          js_heap_limit_mb: heap.limit,
          estimated_vram_mb: cat?.vram_required_mb ?? null,
        },
      });
    } catch (err: any) {
      const rawMsg = err?.message || String(err || 'Failed to load browser model.');
      const friendlyMsg = /out of memory|allocation|oom|buffer/i.test(rawMsg)
        ? `Insufficient GPU/device memory for ${targetId}. Try a smaller model (e.g. SmolLM2 360M or Llama 3.2 1B). Detail: ${rawMsg}`
        : rawMsg;

      // Reset broken worker cleanly so retry works reliably
      this.destroyWorkerSilently();
      this.emit({
        lifecycle: 'failed',
        loadedModelId: null,
        error: friendlyMsg,
        progressText: `Load failed: ${friendlyMsg}`,
      });
      throw new Error(friendlyMsg);
    }
  }

  async unloadModel(): Promise<void> {
    if (this.engine) {
      try {
        await this.engine.interruptGenerate();
      } catch {
        // ignore
      }
      try {
        await this.engine.unload();
      } catch {
        // ignore
      }
    }
    this.destroyWorkerSilently();
    const heap = readJsHeap();
    this.emit({
      lifecycle: 'unloaded',
      loadedModelId: null,
      isGenerating: false,
      progressPercent: 0,
      progressText: 'Model unloaded from device GPU/memory. Cache retained for instant reload.',
      error: null,
      metrics: {
        ...this.state.metrics,
        js_heap_used_mb: heap.used,
        js_heap_limit_mb: heap.limit,
        estimated_vram_mb: null,
      },
    });
  }

  async clearCacheForModel(modelId?: string): Promise<void> {
    const targetId = modelId || this.state.selectedModelId;
    if (this.state.loadedModelId === targetId) {
      await this.unloadModel();
    }
    await deleteModelAllInfoInCache(targetId, prebuiltAppConfig);
    this.emit({
      cachedModels: { ...this.state.cachedModels, [targetId]: false },
      progressText: `Cleared cached weights for ${targetId} from this browser.`,
    });
  }

  async clearAllCatalogCaches(modelIds: string[]): Promise<number> {
    if (this.state.loadedModelId) {
      await this.unloadModel();
    }
    let cleared = 0;
    const nextFlags = { ...this.state.cachedModels };
    for (const id of modelIds) {
      try {
        await deleteModelAllInfoInCache(id, prebuiltAppConfig);
        nextFlags[id] = false;
        cleared++;
      } catch {
        // ignore uncached
      }
    }
    this.emit({
      cachedModels: nextFlags,
      progressText: `Cleared browser cache for ${cleared} model entries.`,
    });
    return cleared;
  }

  async refreshMemoryMetrics(): Promise<BrowserRuntimeMetrics> {
    const heap = readJsHeap();
    let statsText = this.state.metrics.runtime_stats_text;
    if (this.engine && this.state.loadedModelId) {
      try {
        statsText = await this.engine.runtimeStatsText();
      } catch {
        // ignore if unsupported
      }
    }
    const next: BrowserRuntimeMetrics = {
      ...this.state.metrics,
      js_heap_used_mb: heap.used,
      js_heap_limit_mb: heap.limit,
      runtime_stats_text: statsText,
    };
    this.emit({ metrics: next, lastStatsText: statsText });
    return next;
  }

  stopGeneration(): void {
    this.aborted = true;
    if (this.engine) {
      try {
        this.engine.interruptGenerate();
      } catch {
        // ignore
      }
    }
  }

  async generateStream(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    onDelta: (partialText: string, tokenCount: number) => void,
    options?: { temperature?: number; maxTokens?: number }
  ): Promise<{
    content: string;
    tokenCount: number;
    promptTokens: number;
    latencyMs: number;
    ttftMs: number | null;
    tokensPerSec: number;
    modelId: string;
    statsText: string | null;
    stopped: boolean;
  }> {
    if (!this.engine || !this.state.loadedModelId) {
      throw new Error('No local browser model is loaded. Open Model management → Browser Runtime (WebLLM) and click "Load on This Device".');
    }

    const activeModelId = this.state.loadedModelId;
    this.aborted = false;
    this.emit({ lifecycle: 'running', isGenerating: true, error: null });

    const startMs = performance.now();
    let ttftMs: number | null = null;
    let accumulated = '';
    let tokenCount = 0;

    try {
      const stream = await this.engine.chat.completions.create({
        messages,
        stream: true,
        stream_options: { include_usage: true },
        temperature: options?.temperature ?? 0.4,
        max_tokens: options?.maxTokens ?? 512,
      });

      let usagePrompt = 0;
      let usageCompletion = 0;

      for await (const chunk of stream) {
        if (this.aborted) break;
        const delta = chunk.choices?.[0]?.delta?.content || '';
        if (delta) {
          if (ttftMs === null) {
            ttftMs = Math.round(performance.now() - startMs);
          }
          accumulated += delta;
          tokenCount += Math.max(1, Math.round(delta.length / 4));
          onDelta(accumulated, tokenCount);
        }
        if (chunk.usage) {
          usagePrompt = chunk.usage.prompt_tokens || usagePrompt;
          usageCompletion = chunk.usage.completion_tokens || usageCompletion;
        }
      }

      const latencyMs = Math.max(1, Math.round(performance.now() - startMs));
      const finalTokens = usageCompletion > 0 ? usageCompletion : tokenCount;
      const tps = Number(((finalTokens / latencyMs) * 1000).toFixed(1));
      let statsText: string | null = null;
      try {
        statsText = await this.engine.runtimeStatsText();
      } catch {
        statsText = null;
      }
      const heap = readJsHeap();

      this.emit({
        lifecycle: 'loaded_locally',
        isGenerating: false,
        lastStatsText: statsText,
        metrics: {
          ...this.state.metrics,
          last_ttft_ms: ttftMs,
          last_latency_ms: latencyMs,
          last_prompt_tokens: usagePrompt,
          last_completion_tokens: finalTokens,
          last_tokens_per_sec: tps,
          js_heap_used_mb: heap.used,
          js_heap_limit_mb: heap.limit,
          runtime_stats_text: statsText,
          total_local_turns: this.state.metrics.total_local_turns + 1,
        },
      });

      return {
        content: accumulated,
        tokenCount: finalTokens,
        promptTokens: usagePrompt,
        latencyMs,
        ttftMs,
        tokensPerSec: tps,
        modelId: activeModelId,
        statsText,
        stopped: this.aborted,
      };
    } catch (err: any) {
      const msg = err?.message || 'Local WebLLM inference error.';
      this.emit({
        lifecycle: this.state.loadedModelId ? 'loaded_locally' : 'failed',
        isGenerating: false,
        error: msg,
      });
      throw new Error(msg);
    }
  }

  private destroyWorkerSilently() {
    this.engine = null;
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
  }
}

export const browserLlmEngine = new BrowserLlmEngineManager();
