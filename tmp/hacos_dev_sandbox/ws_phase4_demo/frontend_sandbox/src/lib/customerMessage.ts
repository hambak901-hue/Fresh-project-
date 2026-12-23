const SAFE_PROVIDER_VERIFYING_MESSAGE =
  'We are currently verifying the status of your transaction with the service provider. Please check back shortly.';

const INTERNAL_ERROR_PATTERNS: RegExp[] = [
  /non-json/i,
  /malformed json/i,
  /json decode/i,
  /configuration error/i,
  /gateway exception/i,
  /gateway error/i,
  /upstream/i,
  /undefined index/i,
  /undefined variable/i,
  /undefined array key/i,
  /php warning/i,
  /php notice/i,
  /fatal error/i,
  /stack trace/i,
  /sqlstate/i,
  /curl error/i,
  /<!doctype/i,
  /<html\b/i,
  /thegreendome/i,
  /2sureverify/i,
  /veripine/i,
  /s8v credentials/i,
  /api auth failure/i,
  /invalid api key/i,
  /val-webhook/i,
];

export function isInternalProviderError(raw: unknown): boolean {
  const text = String(raw ?? '').trim();
  if (!text) return false;
  return INTERNAL_ERROR_PATTERNS.some((pattern) => pattern.test(text));
}

export function sanitizeCustomerReply(raw: unknown, fallback = '—'): string {
  const text = String(raw ?? '').trim();
  if (!text) return fallback;
  if (isInternalProviderError(text)) {
    return SAFE_PROVIDER_VERIFYING_MESSAGE;
  }
  return text;
}
