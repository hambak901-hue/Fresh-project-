/**
 * @file src/lib/webllm/deviceCompatibility.ts
 * Real browser/device capability inspector for Zero-Cloud-Compute WebLLM inference.
 *
 * Honesty guarantees:
 * - Never pretends WebGPU exists when unavailable.
 * - Never treats virtual/extended phone RAM ("RAM Plus" / "Memory Extension") as physical RAM.
 * - Explicitly notes that browsers cap `navigator.deviceMemory` (typically max 8 GB).
 */

import type { BrowserDeviceCapabilities, BrowserRuntimeCatalogEntry } from '../../components/private-ai/types';

function detectBrowserName(ua: string): { name: string; version: string; isMobile: boolean } {
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  let name = 'Unknown Browser';
  let version = '';

  if (/Edg\/([\d.]+)/.test(ua)) {
    name = 'Microsoft Edge';
    version = RegExp.$1;
  } else if (/Chrome\/([\d.]+)/.test(ua) && !/Edg\//.test(ua)) {
    name = 'Google Chrome';
    version = RegExp.$1;
  } else if (/Firefox\/([\d.]+)/.test(ua)) {
    name = 'Mozilla Firefox';
    version = RegExp.$1;
  } else if (/Version\/([\d.]+).*Safari/.test(ua)) {
    name = 'Safari';
    version = RegExp.$1;
  }
  return { name, version, isMobile };
}

function buildDeviceLabel(
  browserName: string,
  isMobile: boolean,
  adapterLabel: string | null
): string {
  const form = isMobile ? 'Mobile' : 'Desktop';
  if (adapterLabel) return `${adapterLabel} · ${browserName} (${form})`;
  return `${browserName} (${form})`;
}

export async function inspectBrowserDevice(
  selectedModel?: BrowserRuntimeCatalogEntry | null
): Promise<BrowserDeviceCapabilities> {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const { name: browserName, version: browserVersion, isMobile } = detectBrowserName(ua);

  const nav = typeof navigator !== 'undefined' ? (navigator as any) : {};
  const deviceMemoryGb: number | null =
    typeof nav.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;
  const cpuCores: number | null =
    typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null;

  let storageQuotaMb: number | null = null;
  let storageUsageMb: number | null = null;
  let storageFreeMb: number | null = null;
  let cacheSupported = typeof caches !== 'undefined';

  if (nav.storage && typeof nav.storage.estimate === 'function') {
    try {
      const est = await nav.storage.estimate();
      if (typeof est.quota === 'number') storageQuotaMb = Math.round(est.quota / (1024 * 1024));
      if (typeof est.usage === 'number') storageUsageMb = Math.round(est.usage / (1024 * 1024));
      if (storageQuotaMb !== null && storageUsageMb !== null) {
        storageFreeMb = Math.max(0, storageQuotaMb - storageUsageMb);
      }
    } catch {
      // Storage estimate blocked in private browsing or restricted iframe
    }
  }

  let webgpuSupported = false;
  let webgpuAdapterAvailable = false;
  let hasShaderF16 = false;
  let maxBufferSizeMb: number | null = null;
  let maxStorageBufferBindingMb: number | null = null;
  let adapterVendor: string | null = null;
  let adapterArch: string | null = null;
  let adapterDevice: string | null = null;
  let adapterDescription: string | null = null;
  const warnings: string[] = [];

  if (nav.gpu && typeof nav.gpu.requestAdapter === 'function') {
    webgpuSupported = true;
    try {
      const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (adapter) {
        webgpuAdapterAvailable = true;
        hasShaderF16 = Boolean(adapter.features?.has?.('shader-f16'));
        const maxBuf = adapter.limits?.maxBufferSize;
        const maxBind = adapter.limits?.maxStorageBufferBindingSize;
        if (typeof maxBuf === 'number') maxBufferSizeMb = Math.round(maxBuf / (1024 * 1024));
        if (typeof maxBind === 'number') {
          maxStorageBufferBindingMb = Math.round(maxBind / (1024 * 1024));
        }
        const info = (adapter as any).info || null;
        if (info) {
          adapterVendor = info.vendor || null;
          adapterArch = info.architecture || null;
          adapterDevice = info.device || null;
          adapterDescription = info.description || null;
        }
      }
    } catch {
      webgpuAdapterAvailable = false;
    }
  }

  const webasmSupported = typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
  const workerSupported = typeof Worker === 'function';
  const crossOriginIsolated = typeof window !== 'undefined' ? Boolean(window.crossOriginIsolated) : false;

  if (!webgpuSupported) {
    warnings.push(
      'WebGPU is not available in this browser. Use a recent Chrome, Edge, or Safari (18+) with hardware acceleration enabled, or connect a remote llama.cpp / Ollama / vLLM server.'
    );
  } else if (!webgpuAdapterAvailable) {
    warnings.push(
      'This browser exposes navigator.gpu, but no usable WebGPU hardware adapter was granted. Check GPU drivers, hardware acceleration, or browser flags.'
    );
  }

  if (deviceMemoryGb !== null) {
    warnings.push(
      `Browser reports ${deviceMemoryGb} GB via navigator.deviceMemory (browsers cap this value for privacy — typically at 8 GB). Note: Android "RAM Plus" / extended virtual RAM uses slow storage and is NOT real physical RAM or GPU VRAM.`
    );
  } else {
    warnings.push(
      'Your browser hides exact RAM via navigator.deviceMemory (common on Safari/Firefox). Note: phone extended/virtual RAM is NOT physical RAM and cannot reliably hold LLM weights.'
    );
  }

  if (!cacheSupported) {
    warnings.push('CacheStorage API is unavailable (e.g., strict private/incognito mode). Model weights may not persist between reloads.');
  }

  const adapterLabel = adapterDescription || [adapterVendor, adapterArch].filter(Boolean).join(' ') || null;
  const deviceLabel = buildDeviceLabel(browserName, isMobile, adapterLabel);

  // Per-model compatibility evaluation
  let verdict: BrowserDeviceCapabilities['verdict'] = 'compatible';
  let verdictReason = 'This device supports WebGPU and can run compatible compact MLC models locally with zero cloud compute.';
  let modelFitsMemory: boolean | null = null;
  let modelFitsStorage: boolean | null = null;
  let modelFeaturesMet: boolean | null = null;

  if (!workerSupported || !webasmSupported) {
    verdict = 'unsupported_browser';
    verdictReason = 'Web Workers or WebAssembly are disabled in this browser environment.';
  } else if (!webgpuSupported || !webgpuAdapterAvailable) {
    verdict = 'unsupported_no_webgpu';
    verdictReason = 'No usable WebGPU adapter detected. WebLLM requires WebGPU for local LLM execution (it does not fall back to pure PHP or arbitrary .gguf execution on cPanel).';
  } else if (selectedModel) {
    const missingFeatures = selectedModel.required_features.filter(
      (f) => f === 'shader-f16' && !hasShaderF16
    );
    modelFeaturesMet = missingFeatures.length === 0;

    if (deviceMemoryGb !== null) {
      modelFitsMemory = deviceMemoryGb * 1024 >= selectedModel.vram_required_mb * 1.15;
    } else {
      modelFitsMemory = maxBufferSizeMb !== null ? maxBufferSizeMb >= 256 : null;
    }

    if (storageFreeMb !== null) {
      modelFitsStorage = storageFreeMb >= selectedModel.approx_download_mb * 1.2;
    }

    if (!modelFeaturesMet) {
      verdict = 'unsupported_features';
      verdictReason = `${selectedModel.display_name} requires WebGPU feature(s): ${missingFeatures.join(', ')}. Choose a q4f32_1 variant (e.g. SmolLM2 360M Q4F32 or Llama 3.2 1B Q4F32).`;
    } else if (modelFitsStorage === false) {
      verdict = 'insufficient_storage';
      verdictReason = `Browser reports ~${storageFreeMb} MB free storage, but ${selectedModel.display_name} needs ~${selectedModel.approx_download_mb} MB download space. Clear local model cache or choose a smaller model.`;
    } else if (modelFitsMemory === false) {
      verdict = 'tight_memory';
      verdictReason = `Reported device memory (${deviceMemoryGb} GB) is tight for ${selectedModel.display_name} (~${selectedModel.vram_required_mb} MB VRAM/memory est.). Prefer SmolLM2 360M or Llama 3.2 1B to avoid tab crashes.`;
    } else if (selectedModel.vram_required_mb >= 4000) {
      verdict = 'tight_memory';
      verdictReason = `${selectedModel.display_name} (~${(selectedModel.vram_required_mb / 1024).toFixed(1)} GB VRAM) is intended for desktop GPUs with 16 GB+ system RAM. Browsers cannot verify exact physical VRAM above privacy caps.`;
    } else {
      verdict = 'compatible';
      verdictReason = `${selectedModel.display_name} is compatible with WebGPU on ${deviceLabel}. Zero cloud compute will be used.`;
    }
  }

  return {
    checked_at: new Date().toISOString(),
    device_label: deviceLabel,
    browser_name: browserName,
    browser_version: browserVersion,
    is_mobile: isMobile,
    webgpu_supported: webgpuSupported,
    webgpu_adapter_available: webgpuAdapterAvailable,
    has_shader_f16: hasShaderF16,
    max_buffer_size_mb: maxBufferSizeMb,
    max_storage_buffer_binding_mb: maxStorageBufferBindingMb,
    adapter_vendor: adapterVendor,
    adapter_architecture: adapterArch,
    adapter_device: adapterDevice,
    adapter_description: adapterDescription,
    webassembly_supported: webasmSupported,
    worker_supported: workerSupported,
    cross_origin_isolated: crossOriginIsolated,
    cache_storage_supported: cacheSupported,
    device_memory_gb: deviceMemoryGb,
    device_memory_note:
      'navigator.deviceMemory is privacy-capped by browsers and does NOT measure dedicated GPU VRAM or distinguish extended virtual phone RAM from real physical RAM.',
    cpu_cores: cpuCores,
    storage_quota_mb: storageQuotaMb,
    storage_usage_mb: storageUsageMb,
    storage_free_mb: storageFreeMb,
    model_id: selectedModel?.model_id ?? null,
    model_fits_memory: modelFitsMemory,
    model_fits_storage: modelFitsStorage,
    model_features_met: modelFeaturesMet,
    verdict,
    verdict_reason: verdictReason,
    warnings,
  };
}
