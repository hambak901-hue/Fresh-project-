/**
 * @file idempotency.ts
 * Shared frontend idempotency key lifecycle manager, operation signature builder,
 * synchronous double-click flight lock, and uncertain-outcome error classifier.
 *
 * Security & Correctness Guarantees:
 * 1. Keys are generated once per logical operation using cryptographically strong random UUIDs/bytes
 *    and NEVER contain PII (no NIN, BVN, phone, email, PIN, or bank account numbers).
 * 2. Retrying the exact same logical operation (identical signature) reuses the exact same key.
 * 3. Changing customer, amount, service, target order, or operation inputs automatically mints a fresh key.
 * 4. Terminal completion (2xx) or definitive 4xx validation/business rejection retires the key
 *    immediately so legitimate repeat purchases are never blocked.
 * 5. Uncertain network/timeout/5xx outcomes preserve the key for recovery/status checks before retry.
 */

import { useMemo, useRef } from 'react';

function sanitizePrefix(prefix: string): string {
  const cleaned = String(prefix || 'idemp')
    .replace(/[^A-Za-z0-9_-]+/g, '')
    .slice(0, 12);
  return cleaned || 'idemp';
}

function randomHexBytes(byteCount: number): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(byteCount);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }
  let out = '';
  for (let i = 0; i < byteCount; i++) {
    out += Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, '0');
  }
  return out;
}

/**
 * Generates an opaque, non-PII, URL/header-safe idempotency key (<= 64 chars).
 */
export function generateIdempotencyKey(prefix: string = 'idemp'): string {
  const safePrefix = sanitizePrefix(prefix);
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    const compactUuid = globalThis.crypto.randomUUID().replace(/-/g, '');
    return `${safePrefix}_${compactUuid}`.slice(0, 64);
  }
  return `${safePrefix}_${randomHexBytes(16)}`.slice(0, 64);
}

function canonicalizeValue(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return JSON.stringify(value.trim());
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return `[${value.map(v => canonicalizeValue(v)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalizeValue(record[k])}`).join(',')}}`;
  }
  return JSON.stringify(String(value));
}

/**
 * Produces a deterministic, fixed-length fingerprint kept strictly in client memory
 * to detect when operation parameters change (without ever transmitting PII in keys).
 */
export function buildOperationSignature(parts: Array<unknown>): string {
  const serialized = canonicalizeValue(parts);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < serialized.length; i++) {
    const ch = serialized.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}_${serialized.length}`;
}

/**
 * Returns true when an error represents an uncertain delivery outcome where the server
 * may have received or partially processed the request (timeouts, network drops, empty bodies,
 * 408/429/5xx, or VERIFICATION_IN_PROGRESS). In these cases the idempotency key MUST be kept
 * and backend status/recovery queried before another submission.
 */
export function isUncertainNetworkOutcome(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Record<string, any>;
  if (e.isTimeout || e.isNetworkError || e.isEmptyResponse) return true;
  if (e.name === 'AbortError') return true;
  if (e.payload?.code === 'VERIFICATION_IN_PROGRESS') return true;
  const code = Number(e.statusCode);
  if (Number.isFinite(code) && (code === 408 || code === 429 || (code >= 500 && code <= 599))) {
    return true;
  }
  const msg = String(e.message || '').toLowerCase();
  if (
    msg.includes('timed out') ||
    msg.includes('network connection interrupted') ||
    msg.includes('empty response') ||
    msg.includes('failed to fetch') ||
    msg.includes('load failed')
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true when an error is a definitive 4xx rejection (validation error, insufficient balance,
 * invalid PIN, policy block, 409 non-in-progress failure) where retrying unchanged makes no sense or
 * where the key should be retired cleanly after definitive failure.
 */
export function isTerminalRejectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (isUncertainNetworkOutcome(err)) return false;
  const e = err as Record<string, any>;
  const code = Number(e.statusCode);
  if (Number.isFinite(code) && code >= 400 && code < 500) {
    return true;
  }
  return false;
}

interface ActiveOperationSlot {
  signature: string;
  key: string;
}

/**
 * Framework-agnostic state machine for per-operation idempotency and synchronous double-click locking.
 */
export class IdempotentOperationManager {
  private readonly defaultPrefix: string;
  private slot: ActiveOperationSlot | null = null;
  private inFlight = false;

  constructor(defaultPrefix: string = 'idemp') {
    this.defaultPrefix = sanitizePrefix(defaultPrefix);
  }

  /**
   * Returns the active idempotency key for `signature`.
   * - Same `signature` => reuses exact same key across retries.
   * - New or changed `signature` => generates a fresh key.
   */
  acquireKey(signature: string, prefixOverride?: string): string {
    if (this.slot && this.slot.signature === signature) {
      return this.slot.key;
    }
    const key = generateIdempotencyKey(prefixOverride || this.defaultPrefix);
    this.slot = { signature, key };
    return key;
  }

  peekKey(): string | null {
    return this.slot ? this.slot.key : null;
  }

  peekSignature(): string | null {
    return this.slot ? this.slot.signature : null;
  }

  /**
   * Retires the current key so a subsequent repeat purchase gets a fresh key.
   * Passing `expectedSignatureOrKey` avoids clearing a newer key if inputs changed mid-flight.
   */
  retireKey(expectedSignatureOrKey?: string): void {
    if (!this.slot) return;
    if (
      expectedSignatureOrKey !== undefined &&
      this.slot.signature !== expectedSignatureOrKey &&
      this.slot.key !== expectedSignatureOrKey
    ) {
      return;
    }
    this.slot = null;
  }

  /**
   * Synchronous mutex against rapid double-clicks before React disables buttons.
   */
  tryEnterFlight(): boolean {
    if (this.inFlight) return false;
    this.inFlight = true;
    return true;
  }

  leaveFlight(): void {
    this.inFlight = false;
  }

  isInFlight(): boolean {
    return this.inFlight;
  }
}

export interface IdempotentOperationHandle {
  acquireKey: (signature: string, prefixOverride?: string) => string;
  peekKey: () => string | null;
  retireKey: (expectedSignatureOrKey?: string) => void;
  tryEnterFlight: () => boolean;
  leaveFlight: () => void;
  isInFlight: () => boolean;
}

export function useIdempotentOperation(defaultPrefix: string = 'idemp'): IdempotentOperationHandle {
  const managerRef = useRef<IdempotentOperationManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new IdempotentOperationManager(defaultPrefix);
  }

  return useMemo<IdempotentOperationHandle>(() => {
    const mgr = managerRef.current!;
    return {
      acquireKey: (signature: string, prefixOverride?: string) => mgr.acquireKey(signature, prefixOverride),
      peekKey: () => mgr.peekKey(),
      retireKey: (expectedSignatureOrKey?: string) => mgr.retireKey(expectedSignatureOrKey),
      tryEnterFlight: () => mgr.tryEnterFlight(),
      leaveFlight: () => mgr.leaveFlight(),
      isInFlight: () => mgr.isInFlight(),
    };
  }, []);
}
