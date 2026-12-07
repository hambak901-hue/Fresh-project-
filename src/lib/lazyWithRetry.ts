/**
 * @file lazyWithRetry.ts
 * Resilient React.lazy wrapper for code-split routes/panels.
 * - Retries transient network errors twice with short backoff before failing.
 * - Handles chunk hash mismatch after a live deployment with at most ONE guarded reload per 10 minutes
 *   so stale tabs recover automatically without ever entering an infinite reload loop.
 */

import React, { ComponentType } from 'react';
import { recordStartupDiagnostic } from './startupDiagnostics';

const CHUNK_RELOAD_GUARD_KEY = 'hambak_chunk_reload_guard';
const CHUNK_RELOAD_COOLDOWN_MS = 10 * 60 * 1000;

function isChunkLoadFailure(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('loading chunk') ||
    msg.includes('expected a javascript module script')
  );
}

function canAttemptSingleChunkReload(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  try {
    const raw = sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY);
    if (!raw) return true;
    const last = Number(raw);
    return !Number.isFinite(last) || Date.now() - last > CHUNK_RELOAD_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function lazyRetry<
  TModule extends Record<string, any>,
  TName extends keyof TModule = 'default'
>(
  importer: () => Promise<TModule>,
  exportName?: TName
): React.LazyExoticComponent<
  TModule[TName] extends ComponentType<any> ? TModule[TName] : ComponentType<any>
> {
  type TargetComponent = TModule[TName] extends ComponentType<any> ? TModule[TName] : ComponentType<any>;
  return React.lazy(async () => {
    const delays = [0, 350, 900];
    let lastError: unknown;

    for (let attempt = 0; attempt < delays.length; attempt++) {
      if (delays[attempt] > 0) {
        await new Promise(resolve => window.setTimeout(resolve, delays[attempt]));
      }
      try {
        const mod = await importer();
        const resolved = exportName ? mod[exportName] : mod.default;
        if (!resolved) {
          throw new Error(`Lazy module missing expected export${exportName ? `: ${String(exportName)}` : ''}`);
        }
        return { default: resolved as TargetComponent };
      } catch (err) {
        lastError = err;
        // Do not retry syntax/runtime errors; only retry transient network/chunk failures
        if (!isChunkLoadFailure(err)) {
          break;
        }
      }
    }

    if (isChunkLoadFailure(lastError)) {
      recordStartupDiagnostic('asset_error', `lazy_chunk_failed: ${(lastError as any)?.message || 'unknown'}`);
      if (canAttemptSingleChunkReload()) {
        try {
          sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()));
        } catch {
          // Ignore
        }
        recordStartupDiagnostic('recovery_action', 'single_lazy_chunk_reload');
        window.location.reload();
        // Return a suspended promise briefly while browser reloads
        return new Promise<{ default: TargetComponent }>(() => {});
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError || 'Module failed to load'));
  });
}
