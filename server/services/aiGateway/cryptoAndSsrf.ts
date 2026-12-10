/**
 * @file server/services/aiGateway/cryptoAndSsrf.ts
 * HKDF + AES-256-GCM secret encryption, secret masking, strict HTTPS SSRF validation, and fetch wrapper.
 */

import crypto from 'crypto';
import dns from 'dns';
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

export function isPrivateOrReservedIp(rawIp: string): boolean {
  let ip = rawIp.trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (ip.includes('%')) return true;
  if (ip.startsWith('::ffff:')) {
    const v4Candidate = ip.slice(7);
    if (net.isIP(v4Candidate) === 4) {
      ip = v4Candidate;
    } else if (/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(v4Candidate)) {
      const [hi, lo] = v4Candidate.split(':').map((h) => parseInt(h, 16));
      ip = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
  }
  const v = net.isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }
  if (v === 6) {
    return (
      ip === '::1' ||
      ip === '::' ||
      ip.startsWith('fc') ||
      ip.startsWith('fd') ||
      ip.startsWith('fe8') ||
      ip.startsWith('fe9') ||
      ip.startsWith('fea') ||
      ip.startsWith('feb') ||
      ip.startsWith('ff')
    );
  }
  return false;
}

export function sanitizeTransportMessage(message: string): string {
  return message
    .replace(/([?&](?:key|api_key|apikey|token|secret)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]');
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
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials (userinfo) are prohibited in provider URLs.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Non-standard ports are prohibited for external AI provider URLs.');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host.includes('%')) {
    throw new Error('Blocked SSRF host or zone index in provider base_url.');
  }
  if (
    ['localhost', '127.0.0.1', '::1', '0.0.0.0', 'metadata.google.internal', '169.254.169.254', 'metadata.azure.internal'].includes(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Blocked SSRF host in provider base_url.');
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    throw new Error('Private or reserved IP ranges are not permitted for provider endpoints.');
  }
  return parsed;
}

export async function assertSafeProviderUrlAsync(
  rawUrl: string,
  lookupFn: (hostname: string) => Promise<Array<{ address: string; family: number }>> = (h) =>
    dns.promises.lookup(h, { all: true })
): Promise<URL> {
  const parsed = assertSafeProviderUrl(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!net.isIP(host)) {
    try {
      const records = await lookupFn(host);
      for (const rec of records) {
        if (rec?.address && isPrivateOrReservedIp(rec.address)) {
          throw new Error('DNS resolution returned a private or reserved IP address (SSRF blocked).');
        }
      }
    } catch (err: any) {
      if (err?.message?.includes('SSRF blocked') || err?.message?.includes('Private or reserved')) {
        throw err;
      }
      // Allow fetch/transport layer to report unreachable hostname cleanly without masking DNS outages as SSRF
    }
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
  try {
    await assertSafeProviderUrlAsync(url);
  } catch (err: any) {
    return {
      ok: false,
      http_status: 422,
      headers: {},
      body: '',
      error: sanitizeTransportMessage(err?.message || 'Blocked SSRF URL.'),
      ssrf_blocked: true,
      latency_ms: 0,
    };
  }
  if (httpTransport) {
    return httpTransport(method, url, headers, body, timeoutSec);
  }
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
    const rawMsg = err?.name === 'AbortError' ? `Request timed out after ${timeoutSec}s` : (err?.message || 'Network error');
    return {
      ok: false,
      http_status: 0,
      headers: {},
      body: '',
      error: sanitizeTransportMessage(rawMsg),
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
