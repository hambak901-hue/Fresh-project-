/**
 * Centralized customer-facing message sanitization & terminology standard.
 * Keeps admin/HACOS diagnostic routes completely untouched while ensuring
 * customers never see raw technical errors, provider names, SQL, or tokens.
 */

export const CUSTOMER_MESSAGES = {
  generic: 'Something went wrong while processing your request. Please try again shortly.',
  unavailable: 'This service is temporarily unavailable. Please try again later.',
  timeout: 'The request is taking longer than expected. Please check your transaction status before trying again.',
  dataUnavailable: "We couldn't retrieve this information right now. Please try again shortly.",
  invalidInput: 'Please check the information you entered and try again.',
  sessionExpired: 'Your session has expired. Please sign in again.',
  forbidden: "You don't have permission to access this feature.",
  notFound: "We couldn't find what you were looking for.",
  insufficientBalance: 'Your wallet balance is insufficient for this transaction. Please fund your wallet and try again.',
  pending: 'Your transaction is being processed. Please check your transaction history shortly.',
  paymentPending: 'Your payment is still awaiting confirmation. If you have paid, please check again in a few moments.',
  serviceInterruption: 'We are experiencing a temporary service interruption. Please try again shortly.',
} as const;

export function isAdminOrDiagnosticPath(path: string): boolean {
  const normalized = String(path || '').trim().toLowerCase();
  return (
    normalized.includes('/api/admin/') ||
    normalized.includes('/api/v1/hacos/') ||
    normalized.includes('/api/system/admin')
  );
}

const TECHNICAL_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:authentication\s+token|jwt|bearer\s+token|session\s+token|access\s+token)\b.*\b(?:expired|invalid|missing|required)\b|\btoken\s+(?:expired|invalid)\b/i, CUSTOMER_MESSAGES.sessionExpired],
  [/\b(?:gateway\s+timeout|connection\s+timed\s+out|timed?\s*out|request\s+timeout|read\s+timeout)\b/i, CUSTOMER_MESSAGES.timeout],
  [/\b(?:pdoexception|sqlstate|mariadb|mysql|database\s+error|sql\s+error|syntax\s+error|unknown\s+column|duplicate\s+entry|foreign\s+key\s+constraint|integrity\s+constraint)\b/i, CUSTOMER_MESSAGES.dataUnavailable],
  [/\b(?:invalid\s+payload|malformed\s+json|json\s+decode|validation\s+exception)\b/i, CUSTOMER_MESSAGES.invalidInput],
  [/\b(?:internal\s+server\s+error|server\s+error|backend\s+error|production\s+backend|uncaught\s+(?:exception|error|throwable)|fatal\s+error|stack\s+trace|php\s+(?:warning|error|notice|fatal))\b/i, CUSTOMER_MESSAGES.generic],
  [/\b(?:provider\s+(?:error|timeout|unavailable|rejected|failed|api|route|cost|endpoint)|upstream|selected\s+provider|active\s+provider|api\s+(?:error|provider|route|cost|endpoint|key|credentials)|fulfillment\s+endpoint|endpoint\s+(?:not\s+found|is\s+not)|2sureverify|twosureverify|veripine|thegreendome|greendome|ulamadata|olamiconnect|vtpass|randa|runware|termii|internal_manual|curl\s+error|failed\s+to\s+fetch|networkerror)\b/i, CUSTOMER_MESSAGES.serviceInterruption],
  [/(?:\/home\/|\/var\/|\/app\/|\/usr\/|\.php(?::\d+)?)/i, CUSTOMER_MESSAGES.generic],
  [/^\s*[\{\[]/, CUSTOMER_MESSAGES.generic],
];

export function sanitizeCustomerMessage(raw: unknown, fallback: string = CUSTOMER_MESSAGES.generic): string {
  const msg = String(raw ?? '').trim();
  if (!msg) return fallback;

  for (const [pattern, replacement] of TECHNICAL_PATTERNS) {
    if (pattern.test(msg)) return replacement;
  }

  // Strip stray "gateway" mentions only when phrased as technical errors
  if (/\bgateway\s+(?:error|rejection|credentials|failed|returned)\b/i.test(msg)) {
    return CUSTOMER_MESSAGES.serviceInterruption;
  }

  if (msg.length > 260) return fallback;
  return msg;
}
