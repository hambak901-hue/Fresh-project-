/**
 * @file server/services/aiGateway/cryptoAndSsrf.ts
 * HKDF + AES-256-GCM secret encryption, secret masking, strict HTTPS SSRF validation, and fetch wrapper.
 */

import crypto from 'crypto';
import net from 'net';
import { CREDENTIALS } from '../../config/credentials.js';
import type { HttpTransportFn, HttpTransportResult } from './types.js';

const SECRET_CONTEXT = 'hacos_ai_provider_secret_v1';
const HKDF_SALT = Buffer.from('hambak_hacos_aead_salt_2026', 'utf8');

function deriveSubKey(purpose: string, keyVersion = 1): Buffer {
  const master = process.env.ENCRYPTION_KEY || CREDENTIALS.app.jwtSecret;
  const ikm = crypto.createHash('sha256').update(master, 'utf8').digest();
  const info = Buffer.from(`hambak:${SECRET_CONTEXT}:${purpose}:v${keyVersion}`, 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', ikm, HKDF_SALT, info, 32));
}

export function encryptProviderSecret(plainText: string, keyVersion = 1): string {
  if (!plainText) return '';
  const key = deriveSubKey('enc', keyVersion);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `aead_v1:${keyVersion}:${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
}

export function decryptProviderSecret(payload?: string | null): string | null {
  if (!payload || !payload.startsWith('aead_v1:')) return null;
  const parts = payload.split(':');
  if (parts.length !== 5) return null;
  const keyVersion = Number(parts[1]) || 1;
  try {
    const iv = Buffer.from(parts[2], 'base64url');
    const tag = Buffer.from(parts[3], 'base64url');
    const ciphertext = Buffer.from(parts[4], 'base64url');
    const key = deriveSubKey('enc', keyVersion);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function fingerprintSecret(plainText: string): string {
  const key = deriveSubKey('fp', 1);
  return crypto.createHmac('sha256', key).update(plainText, 'utf8').digest('hex');
}

export function maskSecret(plainText: string): string {
  const clean = plainText.trim();
  if (clean.length <= 4) return '••••';
  if (clean.length <= 10) return `${clean.slice(0, 2)}••••${clean.slice(-2)}`;
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }
  if (v === 6) {
    const norm = ip.toLowerCase();
    return norm === '::1' || norm === '::' || norm.startsWith('fc') || norm.startsWith('fd') || norm.startsWith('fe80');
  }
  return false;
}

export function assertSafeProviderUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Provider base_url must be a valid URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Security policy requires HTTPS URLs for external AI providers.');
  }
  const host = parsed.hostname.toLowerCase();
  if (['localhost', '127.0.0.1', '::1', '0.0.0.0', 'metadata.google.internal', '169.254.169.254'].includes(host)) {
    throw new Error('Blocked SSRF host in provider base_url.');
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    throw new Error('Private or reserved IP ranges are not permitted for provider endpoints.');
  }
  return parsed;
}

export async function performSafeHttp(
  method: string,
  url: string,
  headers: Record<string, string>,
  body: string | null,
  timeoutSec: number,
  httpTransport?: HttpTransportFn
): Promise<HttpTransportResult> {
  if (httpTransport) {
    return httpTransport(method, url, headers, body, timeoutSec);
  }
  assertSafeProviderUrl(url);
  const controller = new AbortController();
  const timeoutMs = Math.max(5000, Math.min(120000, timeoutSec * 1000));
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: method.toUpperCase(),
      headers,
      body: method.toUpperCase() === 'GET' || method.toUpperCase() === 'HEAD' ? undefined : body ?? undefined,
      redirect: 'manual',
      signal: controller.signal,
    });
    const text = await res.text();
    const hdrObj: Record<string, string> = {};
    res.headers.forEach((val, key) => {
      hdrObj[key.toLowerCase()] = val;
    });
    return {
      ok: res.status >= 200 && res.status < 300,
      http_status: res.status,
      headers: hdrObj,
      body: text,
      latency_ms: Math.max(0, Date.now() - start),
    };
  } catch (err: any) {
    return {
      ok: false,
      http_status: 0,
      headers: {},
      body: '',
      error: err?.name === 'AbortError' ? `Request timed out after ${timeoutSec}s` : (err?.message || 'Network error'),
      latency_ms: Math.max(0, Date.now() - start),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function extractRetryAfterSec(headers: Record<string, string>, bodyRetryAfter?: number): number {
  if (typeof bodyRetryAfter === 'number' && Number.isFinite(bodyRetryAfter) && bodyRetryAfter > 0) {
    return Math.min(30, Math.ceil(bodyRetryAfter));
  }
  const hdr = headers['retry-after'];
  if (hdr && !Number.isNaN(Number(hdr))) {
    return Math.max(1, Math.min(30, Math.ceil(Number(hdr))));
  }
  return 0;
}

export function isTransientStatus(httpStatus: number): boolean {
  return httpStatus === 0 || [408, 429, 500, 502, 503, 504].includes(httpStatus);
}
