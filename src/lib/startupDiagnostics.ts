/**
 * @file startupDiagnostics.ts
 * Zero-PII Startup, Service Worker, Cache & Asset Diagnostic Recorder
 * Bridges pre-mount <head> instrumentation (window.__hambakStartup) with React/PWA/API lifecycle.
 * Strictly strips tokens, secrets, emails, NIN/BVN numbers, and query parameters before logging.
 */

export type StartupDiagCategory =
  | 'boot_start'
  | 'dom_ready'
  | 'js_mount_start'
  | 'js_mount_complete'
  | 'sw_register_start'
  | 'sw_register_success'
  | 'sw_register_error'
  | 'sw_activate'
  | 'sw_controller_change'
  | 'sw_cache_version'
  | 'asset_error'
  | 'runtime_error'
  | 'startup_slow_warning'
  | 'startup_timeout'
  | 'api_bootstrap_error'
  | 'recovery_action';

export interface StartupDiagEvent {
  ts: string;
  elapsedMs: number;
  category: StartupDiagCategory;
  build: string;
  online: boolean;
  swControlled: boolean;
  detail?: string;
}

const DIAG_STORAGE_KEY = 'hambak_startup_diagnostics';
const RECOVERY_GUARD_KEY = 'hambak_recovery_guard';
const MAX_DIAG_ENTRIES = 15;

export function sanitizeDiagText(input: unknown, maxLen = 180): string {
  const raw = String(input ?? '').trim();
  if (!raw) return '';
  return raw
    // Strip URL query strings & hashes to avoid leaking tokens/OTPs/references
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, '$1')
    // Redact JWTs
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9._-]+/g, '[redacted-jwt]')
    // Redact emails
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    // Redact 9+ consecutive digits (NIN, BVN, phone, card, account numbers)
    .replace(/\b\d{9,}\b/g, '[redacted-id]')
    .slice(0, maxLen);
}

export function getAppBuildVersion(): string {
  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="hambak-build"]');
    const content = meta?.getAttribute('content')?.trim();
    if (content) return content;
  }
  return '1.0.2';
}

export function recordStartupDiagnostic(
  category: StartupDiagCategory,
  detail?: string,
  extraElapsedMs?: number
): void {
  if (typeof window === 'undefined') return;
  const cleanDetail = detail ? sanitizeDiagText(detail) : undefined;
  const bridge = (window as any).__hambakStartup;
  if (bridge && typeof bridge.log === 'function') {
    bridge.log(category, cleanDetail, extraElapsedMs);
    return;
  }

  try {
    const startMark = Number((window as any).__HAMBAK_BOOT_START_MS__ || Date.now());
    const entry: StartupDiagEvent = {
      ts: new Date().toISOString(),
      elapsedMs: typeof extraElapsedMs === 'number' ? extraElapsedMs : Math.max(0, Date.now() - startMark),
      category,
      build: getAppBuildVersion(),
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
      swControlled: typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? Boolean(navigator.serviceWorker.controller)
        : false,
      ...(cleanDetail ? { detail: cleanDetail } : {}),
    };
    const existingRaw = localStorage.getItem(DIAG_STORAGE_KEY);
    const list: StartupDiagEvent[] = existingRaw ? JSON.parse(existingRaw) : [];
    const next = Array.isArray(list) ? [...list.slice(-(MAX_DIAG_ENTRIES - 1)), entry] : [entry];
    localStorage.setItem(DIAG_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Non-fatal if storage is restricted
  }
}

export function getStartupDiagnosticsReport(): {
  build: string;
  mounted: boolean;
  online: boolean;
  swControlled: boolean;
  events: StartupDiagEvent[];
} {
  if (typeof window === 'undefined') {
    return { build: '1.0.2', mounted: false, online: true, swControlled: false, events: [] };
  }
  let events: StartupDiagEvent[] = [];
  try {
    const raw = localStorage.getItem(DIAG_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) events = parsed;
  } catch {
    events = [];
  }
  return {
    build: getAppBuildVersion(),
    mounted: Boolean((window as any).__HAMBAK_APP_MOUNTED__),
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    swControlled: typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? Boolean(navigator.serviceWorker.controller)
      : false,
    events,
  };
}

export function clearRecoveryGuardAfterHealthyMount(): void {
  if (typeof window === 'undefined') return;
  window.setTimeout(() => {
    if ((window as any).__HAMBAK_APP_MOUNTED__) {
      try {
        localStorage.removeItem(RECOVERY_GUARD_KEY);
      } catch {
        // Ignore
      }
    }
  }, 4000);
}

/**
 * Targeted cache repair: removes ONLY HAMBAK application & Workbox asset caches.
 * Strictly preserves auth tokens, user preferences, theme, and IndexedDB customer/offline records.
 */
export async function repairHambakAppCaches(): Promise<void> {
  if (typeof window === 'undefined') return;
  recordStartupDiagnostic('recovery_action', 'targeted_cache_repair');
  try {
    const clearFn = (window as any).__hambakClearCacheAndReload;
    if (typeof clearFn === 'function') {
      clearFn();
      return;
    }
    if ('caches' in window && typeof caches.keys === 'function') {
      const keys = await caches.keys();
      const targetKeys = keys.filter(k =>
        /^(hambak-|workbox-precache|workbox-runtime|vite-pwa)/i.test(k)
      );
      await Promise.all(targetKeys.map(k => caches.delete(k)));
    }
    if ('serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistrations === 'function') {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r => r.unregister().catch(() => {})));
    }
  } catch {
    // Non-fatal fallback
  }
  window.location.reload();
}
