/**
 * @file src/components/developer/apiManualData.ts
 * Single source of truth for the HAMBAK TECH Public Developer API technical manual.
 * Strictly documents only the 16 genuinely implemented `/api/v1/public/*` endpoints,
 * using safe placeholders only (zero real keys, secrets, customer PII, or internal provider names).
 */

export interface GateStatus {
  customer_api_access_enabled: boolean;
  live_wallet_billing_enabled: boolean;
  runware_standalone_api_blocked: boolean;
}

export interface EndpointFieldDoc {
  name: string;
  location: 'path' | 'query' | 'header' | 'body';
  type: string;
  required: boolean;
  acceptedValues?: string;
  validationRule: string;
  description: string;
}

export type EndpointCategory =
  | 'System'
  | 'Catalogue & Pricing'
  | 'Account & Transactions'
  | 'Telecom'
  | 'Bills'
  | 'Education'
  | 'Identity Verification'
  | 'Printing Catalogue';

export interface EndpointDoc {
  id: string;
  endpointKey: string;
  category: EndpointCategory;
  name: string;
  method: 'GET' | 'POST';
  path: string;
  openApiPath: string;
  summary: string;
  description: string;
  authRequired: boolean;
  scope: string;
  statusLabel: string;
  availability: 'sandbox_and_production' | 'sandbox_only_gated';
  enabledByDefault: boolean;
  requiresWalletBilling: boolean;
  linkedServiceCode: string | null;
  rateLimitRpm: number;
  maxPayloadBytes: number;
  processingMethod: string;
  billingBehavior: string;
  pendingNote: string;
  statusCheckingNote: string;
  resultFieldsNote: string;
  fields: EndpointFieldDoc[];
  requestExample?: Record<string, unknown>;
  sandboxSuccessExample: Record<string, unknown>;
  liveSuccessExample?: Record<string, unknown>;
  failedExample: Record<string, unknown>;
  errorCodes: string[];
  queryExample?: string;
}

export interface ErrorCodeEntry {
  httpStatus: number;
  code: string;
  category: string;
  meaning: string;
  action: string;
}

export interface ManualSectionMeta {
  id: string;
  number: string;
  title: string;
  group: 'guide' | 'reference';
}

export const PLACEHOLDER_SANDBOX_KEY = 'hbk_test_YOUR_SANDBOX_API_KEY';
export const PLACEHOLDER_LIVE_KEY = 'hbk_live_YOUR_LIVE_API_KEY';
export const DEFAULT_BASE_URL = 'https://hambaktech.com.ng';

export const MANUAL_SECTIONS: ManualSectionMeta[] = [
  { id: 'sec-1-overview', number: '1', title: 'API Introduction and Overview', group: 'guide' },
  { id: 'sec-2-auth', number: '2', title: 'Authentication and API Key Usage', group: 'guide' },
  { id: 'sec-3-quickstart', number: '3', title: 'Getting Started — First API Request', group: 'guide' },
  { id: 'sec-4-base-url', number: '4', title: 'Base URL and API Version', group: 'guide' },
  { id: 'sec-5-format', number: '5', title: 'General Request and Response Format', group: 'guide' },
  { id: 'sec-6-endpoint-guide', number: '6', title: 'Endpoint Guide', group: 'guide' },
  { id: 'sec-7-services', number: '7', title: 'Individual Service Documentation', group: 'reference' },
  { id: 'sec-8-request-examples', number: '8', title: 'JSON Request Examples', group: 'reference' },
  { id: 'sec-9-success-responses', number: '9', title: 'JSON Success Responses', group: 'reference' },
  { id: 'sec-10-pending-responses', number: '10', title: 'JSON Pending Responses', group: 'reference' },
  { id: 'sec-11-errors', number: '11', title: 'JSON Failed Responses and Error Codes', group: 'reference' },
  { id: 'sec-12-status', number: '12', title: 'Transaction Status Checking', group: 'reference' },
  { id: 'sec-13-webhooks', number: '13', title: 'Webhook Integration', group: 'reference' },
  { id: 'sec-14-pricing', number: '14', title: 'Pricing and Available Services', group: 'reference' },
  { id: 'sec-15-security', number: '15', title: 'Rate Limits and Security', group: 'reference' },
  { id: 'sec-16-billing', number: '16', title: 'Wallet, Billing and Transaction References', group: 'reference' },
  { id: 'sec-17-code-samples', number: '17', title: 'PHP, JavaScript and cURL Examples', group: 'reference' },
  { id: 'sec-18-faq', number: '18', title: 'Frequently Asked Questions', group: 'reference' },
];

export const ENDPOINT_CATEGORIES: EndpointCategory[] = [
  'System',
  'Catalogue & Pricing',
  'Account & Transactions',
  'Telecom',
  'Bills',
  'Education',
  'Identity Verification',
  'Printing Catalogue',
];

export const WEBHOOK_EVENTS = [
  { name: 'transaction.completed', description: 'Sent after a synchronous or sandbox-simulated API transaction finishes successfully.' },
  { name: 'transaction.failed', description: 'Sent when fulfillment fails and no wallet refund was applied (for example, sandbox errors or pre-refund failure).' },
  { name: 'transaction.refunded', description: 'Sent when a live wallet debit failed during fulfillment and was automatically refunded back to your wallet.' },
  { name: 'incident.resolved', description: 'Sent when a support incident opened by your developer account is marked resolved.' },
  { name: 'webhook.test', description: 'Triggered manually from the Webhooks tab so you can confirm HTTPS reachability and HMAC-SHA256 verification.' },
];

export const WEBHOOK_RETRY_SCHEDULE = [
  { attempt: 'Attempt 1', delay: 'Immediate' },
  { attempt: 'Attempt 2', delay: '30 seconds after failure' },
  { attempt: 'Attempt 3', delay: '2 minutes (120 seconds) after failure' },
  { attempt: 'Attempt 4', delay: '10 minutes (600 seconds) after failure' },
  { attempt: 'Attempt 5', delay: '1 hour (3,600 seconds) after failure — then moved to dead letter' },
];

export const ERROR_CODES: ErrorCodeEntry[] = [
  // Access & Authentication
  { httpStatus: 403, code: 'PUBLIC_API_DISABLED', category: 'Gateway Gate', meaning: 'External Public API access is currently closed pending CEO commercialization authorization.', action: 'Wait for launch activation or contact support. Sandbox documentation remains accessible.' },
  { httpStatus: 401, code: 'PUBLIC_API_KEY_REQUIRED', category: 'Authentication', meaning: 'No hbk_* consumer API key was supplied in X-Api-Key or Authorization: Bearer.', action: 'Include a valid hbk_test_* or hbk_live_* key. Human login JWTs are rejected on public endpoints.' },
  { httpStatus: 401, code: 'INVALID_API_KEY', category: 'Authentication', meaning: 'The supplied API key does not match any active hashed record.', action: 'Check for typos or whitespace, or issue a new key from the Apps & API Keys tab.' },
  { httpStatus: 401, code: 'API_KEY_REVOKED', category: 'Authentication', meaning: 'The API key has been permanently revoked or rotated.', action: 'Switch your integration to the replacement active key.' },
  { httpStatus: 401, code: 'API_KEY_EXPIRED', category: 'Authentication', meaning: 'The API key has passed its configured expiration timestamp.', action: 'Issue a new API key and update your environment secret.' },
  { httpStatus: 403, code: 'API_ACCOUNT_SUSPENDED', category: 'Account & App', meaning: 'The customer user account or developer API account is not active.', action: 'Contact HAMBAK Developer Support to review account status.' },
  { httpStatus: 403, code: 'PUBLIC_APP_NOT_ACTIVE', category: 'Account & App', meaning: 'The application bound to this API key is pending approval, suspended, or revoked.', action: 'Confirm sandbox app status or wait for CEO approval on production apps.' },
  { httpStatus: 403, code: 'ENVIRONMENT_MISMATCH', category: 'Environment', meaning: 'Key environment does not match the X-Api-Environment header, app environment, or requested billing_mode.', action: 'Use hbk_test_* only with sandbox_dry_run and hbk_live_* only with live_wallet.' },
  { httpStatus: 403, code: 'IP_NOT_ALLOWLISTED', category: 'Security', meaning: 'The calling IP address is not listed in the key or app IP allowlist (exact IP or CIDR).', action: 'Add your server egress IP or CIDR block to the application allowlist.' },

  // Endpoint Exposure & Permissions
  { httpStatus: 404, code: 'ENDPOINT_NOT_EXPOSED', category: 'Routing', meaning: 'The requested HTTP method and path are not registered on the Public API Gateway.', action: 'Verify the exact method and URL from Section 6 or Section 7.' },
  { httpStatus: 403, code: 'PUBLIC_ENDPOINT_DISABLED', category: 'Routing', meaning: 'The endpoint is registered but temporarily disabled by administration.', action: 'Retry later or check GET /api/v1/public/services for active endpoints.' },
  { httpStatus: 403, code: 'RUNWARE_STANDALONE_RESALE_BLOCKED', category: 'Policy', meaning: 'Standalone resale of restricted third-party media engines is permanently blocked by policy.', action: 'Use only approved endpoints listed in this manual.' },
  { httpStatus: 413, code: 'PAYLOAD_TOO_LARGE', category: 'Payload', meaning: 'Request body exceeded the endpoint or app max_payload_bytes limit.', action: 'Reduce JSON body size below the endpoint byte limit (8 KB – 32 KB).' },
  { httpStatus: 403, code: 'INSUFFICIENT_API_SCOPE', category: 'Permissions', meaning: 'The API key or bound application does not hold the required scope.', action: 'Grant the required scope (for example telecom:write or identity:verify) when issuing the app/key.' },
  { httpStatus: 403, code: 'SERVICE_NOT_ALLOWLISTED_FOR_KEY', category: 'Permissions', meaning: 'The key or account restricts access to specific commercial service codes and excludes this service.', action: 'Use a key permitted for this service code or request account allowlist update.' },

  // Rate Limits & Abuse Protection
  { httpStatus: 429, code: 'RATE_LIMIT_EXCEEDED', category: 'Rate Limits', meaning: 'Per-key requests-per-minute (RPM) limit exceeded.', action: 'Respect X-RateLimit-Reset and back off before retrying.' },
  { httpStatus: 429, code: 'QUOTA_EXCEEDED', category: 'Rate Limits', meaning: 'Daily or monthly successful request quota has been reached.', action: 'Wait for quota reset or request a higher plan tier from support.' },
  { httpStatus: 429, code: 'API_AUTH_ABUSE_LOCKOUT', category: 'Security', meaning: '5 or more invalid key attempts occurred within 15 minutes from the same IP/prefix.', action: 'Wait for retry_after_seconds (up to 15 minutes) and fix the invalid key before retrying.' },

  // Idempotency & Validation
  { httpStatus: 422, code: 'IDEMPOTENCY_KEY_REQUIRED', category: 'Idempotency', meaning: 'Mutating POST request did not supply an Idempotency-Key header (or body.idempotency_key).', action: 'Generate a unique key per logical transaction (up to 120 chars) and resend.' },
  { httpStatus: 409, code: 'IDEMPOTENCY_CONFLICT', category: 'Idempotency', meaning: 'The same Idempotency-Key was previously used with a different endpoint or request body.', action: 'Never reuse an Idempotency-Key for a different request; generate a new unique key.' },
  { httpStatus: 422, code: 'INVALID_INPUT', category: 'Validation', meaning: 'One or more required fields are missing or failed format validation.', action: 'Review the error message and endpoint parameter definitions in Section 7.' },
  { httpStatus: 404, code: 'TRANSACTION_NOT_FOUND', category: 'Transactions', meaning: 'No transaction matching the supplied reference belongs to your API account.', action: 'Verify the request_id (preq_*) or Idempotency-Key and confirm it was sent under this account.' },

  // Pricing, Gates & Wallet Billing
  { httpStatus: 403, code: 'LIVE_WALLET_BILLING_DISABLED', category: 'Billing Gate', meaning: 'Live wallet debits are currently locked pending CEO authorization.', action: 'Continue testing with hbk_test_* keys (sandbox_dry_run) until live billing opens.' },
  { httpStatus: 403, code: 'PRODUCTION_NOT_ENABLED_FOR_ENDPOINT', category: 'Billing Gate', meaning: 'This endpoint is active in sandbox only and has not been opened for live production calls.', action: 'Use sandbox testing until the endpoint is enabled for production.' },
  { httpStatus: 503, code: 'OUTBOUND_ROUTE_UNAVAILABLE', category: 'Fulfillment', meaning: 'No live fulfillment route is currently enabled for this service. Wallet is NOT debited.', action: 'Retry later or check gateway status before resubmitting.' },
  { httpStatus: 422, code: 'PLAN_LOSS_PROTECTED', category: 'Pricing Safeguard', meaning: 'The requested plan or tariff is held because calculated price is below wholesale cost.', action: 'Select another plan from GET /api/v1/public/telecom/plans or /pricing.' },
  { httpStatus: 422, code: 'DEVELOPER_PRICE_NOT_APPROVED', category: 'Pricing Safeguard', meaning: 'Developer API pricing for this service awaits CEO approval.', action: 'Query GET /api/v1/public/pricing to see approved items only.' },
  { httpStatus: 422, code: 'PLAN_UNAVAILABLE', category: 'Pricing Safeguard', meaning: 'No approved developer pricing record exists for the requested data plan_code.', action: 'Fetch valid plan codes from GET /api/v1/public/telecom/plans.' },
  { httpStatus: 422, code: 'PACKAGE_UNAVAILABLE', category: 'Pricing Safeguard', meaning: 'No approved developer pricing record exists for the requested cable package_code.', action: 'Fetch valid package codes from GET /api/v1/public/cable/packages.' },
  { httpStatus: 422, code: 'INVALID_AMOUNT_BOUNDS', category: 'Validation', meaning: 'amount_ngn is outside accepted bounds (Airtime: 50–50,000; Electricity: 500–500,000).', action: 'Adjust amount_ngn within the permitted range.' },
  { httpStatus: 422, code: 'INVALID_TARIFF_AMOUNT', category: 'Pricing Safeguard', meaning: 'Resolved server-side developer tariff must be strictly greater than zero.', action: 'Contact support if this persists for an approved service.' },
  { httpStatus: 429, code: 'MONTHLY_SPEND_CAP_EXCEEDED', category: 'Billing Guard', meaning: 'This transaction would exceed your API account monthly NGN spend cap.', action: 'Request a spend cap increase from HAMBAK administration.' },
  { httpStatus: 422, code: 'WALLET_DEBIT_FAILED', category: 'Billing', meaning: 'Your authoritative wallet could not be debited (for example, insufficient balance).', action: 'Fund your wallet and retry with a new or identical Idempotency-Key.' },
  { httpStatus: 502, code: 'FULFILLMENT_FAILED_REFUNDED', category: 'Fulfillment', meaning: 'Fulfillment failed after wallet debit; the charged amount has been automatically refunded.', action: 'Verify refund in GET /api/v1/public/transactions/:reference or wallet history before retrying.' },
  { httpStatus: 502, code: 'FULFILLMENT_FAILED', category: 'Fulfillment', meaning: 'Fulfillment failed without automatic wallet refund (or sandbox simulation returned an error).', action: 'Do not assume success. Check transaction status with your request_id or contact support.' },
];

export const ENDPOINTS: EndpointDoc[] = [
  // 1. SYSTEM
  {
    id: 'ep-health',
    endpointKey: 'public.health',
    category: 'System',
    name: 'Gateway Health & Gate Status',
    method: 'GET',
    path: '/api/v1/public/health',
    openApiPath: '/api/v1/public/health',
    summary: 'Unauthenticated gateway availability check returning coarse launch-gate status.',
    description:
      'Use this endpoint for uptime checks and to detect whether external API access and live wallet billing are currently enabled or locked by the CEO commercialization gate. It never discloses internal infrastructure details or credentials.',
    authRequired: false,
    scope: 'public:read (no key required)',
    statusLabel: 'Sandbox + Production · Public',
    availability: 'sandbox_and_production',
    enabledByDefault: true,
    requiresWalletBilling: false,
    linkedServiceCode: null,
    rateLimitRpm: 120,
    maxPayloadBytes: 8192,
    processingMethod: 'Instant read — responds immediately without touching wallet balances.',
    billingBehavior: 'Free. Never charges your wallet.',
    pendingNote: 'Not applicable — this endpoint always responds synchronously.',
    statusCheckingNote: 'No transaction record is created for health checks.',
    resultFieldsNote: 'Returns gateway_access (enabled | disabled_by_ceo_gate), live_billing (enabled | disabled_by_ceo_gate), exposed_endpoints_count, version, and request_id.',
    fields: [],
    sandboxSuccessExample: {
      success: true,
      status: 'ok',
      version: 'v1',
      request_id: 'preq_a1b2c3d4e5f67890',
      gateway_access: 'disabled_by_ceo_gate',
      live_billing: 'disabled_by_ceo_gate',
      exposed_endpoints_count: 15,
      timestamp: '2026-12-27T12:00:00+00:00',
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Per-key rate limit exceeded.',
      request_id: 'preq_a1b2c3d4e5f67891',
      timestamp: '2026-12-27T12:00:05+00:00',
    },
    errorCodes: ['RATE_LIMIT_EXCEEDED'],
  },

  // 2. CATALOGUE & PRICING
  {
    id: 'ep-services',
    endpointKey: 'public.services.list',
    category: 'Catalogue & Pricing',
    name: 'List Approved Public Services',
    method: 'GET',
    path: '/api/v1/public/services',
    openApiPath: '/api/v1/public/services',
    summary: 'Lists active partner-callable endpoints, required scopes, limits, and sandbox/production flags.',
    description:
      'Returns the authoritative catalogue of enabled endpoints on the HAMBAK Public API Gateway. Restricted third-party engines are excluded automatically. Use the optional category query parameter to filter results.',
    authRequired: true,
    scope: 'catalog:read',
    statusLabel: 'Sandbox + Production',
    availability: 'sandbox_and_production',
    enabledByDefault: true,
    requiresWalletBilling: false,
    linkedServiceCode: null,
    rateLimitRpm: 60,
    maxPayloadBytes: 16384,
    processingMethod: 'Instant read from the live public endpoint catalogue.',
    billingBehavior: 'Free read call. Counts toward your daily/monthly request quota.',
    pendingNote: 'Not applicable — returns immediately.',
    statusCheckingNote: 'No fulfillment transaction is created.',
    resultFieldsNote: 'Returns services[] with endpoint_key, http_method, path_pattern, service_category, summary, required_scope, requires_wallet_billing, sandbox_supported, production_supported, rate_limit_rpm, and max_payload_bytes.',
    queryExample: '?category=telecom',
    fields: [
      {
        name: 'category',
        location: 'query',
        type: 'string',
        required: false,
        acceptedValues: 'system | catalog | account | transactions | telecom | cable | bills | education | identity | printing',
        validationRule: 'Case-insensitive exact match against service_category.',
        description: 'Filters the returned endpoint list to a single service category.',
      },
    ],
    sandboxSuccessExample: {
      success: true,
      services: [
        {
          endpoint_key: 'public.telecom.airtime',
          http_method: 'POST',
          path_pattern: '/api/v1/public/telecom/airtime',
          service_category: 'telecom',
          summary: 'Vend Telecom Airtime Top-Up',
          required_scope: 'telecom:write',
          requires_wallet_billing: true,
          sandbox_supported: true,
          production_supported: false,
          rate_limit_rpm: 30,
          max_payload_bytes: 32768,
        },
      ],
      count: 1,
      request_id: 'preq_1122334455667788',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'INSUFFICIENT_API_SCOPE',
      message: "API key lacks required scope 'catalog:read'.",
      request_id: 'preq_1122334455667789',
      timestamp: '2026-12-27T12:01:00+00:00',
    },
    errorCodes: ['PUBLIC_API_DISABLED', 'PUBLIC_API_KEY_REQUIRED', 'INVALID_API_KEY', 'INSUFFICIENT_API_SCOPE', 'RATE_LIMIT_EXCEEDED'],
  },
  {
    id: 'ep-pricing',
    endpointKey: 'public.pricing.list',
    category: 'Catalogue & Pricing',
    name: 'List Approved Developer API Pricing',
    method: 'GET',
    path: '/api/v1/public/pricing',
    openApiPath: '/api/v1/public/pricing',
    summary: 'Returns CEO-approved developer API pricing in NGN (strictly separate from retail prices).',
    description:
      'Publishes only CEO-approved developer API tariffs that have passed wholesale loss-protection checks. Internal wholesale costs, vendor margins, and unapproved plans are never returned.',
    authRequired: true,
    scope: 'catalog:read',
    statusLabel: 'Sandbox + Production',
    availability: 'sandbox_and_production',
    enabledByDefault: true,
    requiresWalletBilling: false,
    linkedServiceCode: null,
    rateLimitRpm: 60,
    maxPayloadBytes: 16384,
    processingMethod: 'Instant read from the separate developer pricing table.',
    billingBehavior: 'Free read call. Counts toward your request quota.',
    pendingNote: 'Not applicable — responds immediately.',
    statusCheckingNote: 'No transaction record is created.',
    resultFieldsNote: 'Returns currency ("NGN"), pricing[], count, and a governance note confirming retail prices remain separate.',
    queryExample: '?domain=data',
    fields: [
      {
        name: 'domain',
        location: 'query',
        type: 'string',
        required: false,
        acceptedValues: 'airtime | data | cable | electricity | education | identity',
        validationRule: 'Lowercase domain filter; omit to list all approved items.',
        description: 'Filters approved developer API pricing to one service domain.',
      },
    ],
    sandboxSuccessExample: {
      success: true,
      currency: 'NGN',
      pricing: [
        {
          service_key: 'MTN-1GB-30D',
          service_domain: 'data',
          label: 'MTN SME 1GB (30 Days)',
          developer_unit_price_ngn: 350,
          developer_fee_ngn: 0,
          total_charge_ngn: 350,
          status: 'approved',
        },
      ],
      count: 1,
      note: 'Only CEO-approved developer API pricing is published here. Retail prices remain separate.',
      request_id: 'preq_2233445566778899',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'INSUFFICIENT_API_SCOPE',
      message: "API key lacks required scope 'catalog:read'.",
      request_id: 'preq_223344556677889a',
      timestamp: '2026-12-27T12:02:00+00:00',
    },
    errorCodes: ['PUBLIC_API_DISABLED', 'PUBLIC_API_KEY_REQUIRED', 'INVALID_API_KEY', 'INSUFFICIENT_API_SCOPE', 'RATE_LIMIT_EXCEEDED'],
  },

  // 3. ACCOUNT & TRANSACTIONS
  {
    id: 'ep-account',
    endpointKey: 'public.account.summary',
    category: 'Account & Transactions',
    name: 'Developer Account & Quota Summary',
    method: 'GET',
    path: '/api/v1/public/account',
    openApiPath: '/api/v1/public/account',
    summary: 'Returns your API account code, plan tier, rate limits, quotas, spend cap, and active scopes.',
    description:
      'Inspect the operational limits attached to the authenticating API key and its parent developer account, including daily requests already consumed today and your monthly NGN spend cap.',
    authRequired: true,
    scope: 'account:read',
    statusLabel: 'Sandbox + Production',
    availability: 'sandbox_and_production',
    enabledByDefault: true,
    requiresWalletBilling: false,
    linkedServiceCode: null,
    rateLimitRpm: 60,
    maxPayloadBytes: 16384,
    processingMethod: 'Instant read scoped strictly to the authenticated API account.',
    billingBehavior: 'Free read call.',
    pendingNote: 'Not applicable — responds immediately.',
    statusCheckingNote: 'No transaction record is created.',
    resultFieldsNote: 'Returns account.account_code, plan_tier, environment, rpm_limit, daily_request_limit, monthly_request_limit, daily_requests_used, monthly_spend_cap_ngn, and scopes[].',
    fields: [],
    sandboxSuccessExample: {
      success: true,
      account: {
        account_code: 'API-EXAMPLE01',
        plan_tier: 'starter',
        environment: 'sandbox',
        rpm_limit: 30,
        daily_request_limit: 500,
        monthly_request_limit: 10000,
        daily_requests_used: 14,
        monthly_spend_cap_ngn: 50000,
        scopes: ['public:read', 'catalog:read', 'account:read', 'telecom:read', 'printing:read'],
      },
      request_id: 'preq_3344556677889900',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'API_ACCOUNT_SUSPENDED',
      message: 'Developer API account is not active.',
      request_id: 'preq_3344556677889901',
      timestamp: '2026-12-27T12:03:00+00:00',
    },
    errorCodes: ['PUBLIC_API_DISABLED', 'PUBLIC_API_KEY_REQUIRED', 'INVALID_API_KEY', 'API_ACCOUNT_SUSPENDED', 'INSUFFICIENT_API_SCOPE'],
  },
  {
    id: 'ep-tx-status',
    endpointKey: 'public.transactions.status',
    category: 'Account & Transactions',
    name: 'Check Transaction Status',
    method: 'GET',
    path: '/api/v1/public/transactions/:reference',
    openApiPath: '/api/v1/public/transactions/{reference}',
    summary: 'Tenant-isolated lookup of any API transaction by request_id or Idempotency-Key.',
    description:
      'Retrieve the recorded outcome, wallet charge, billing mode, error code, and normalized fulfillment or verification object for a request belonging strictly to your API account. Internal provider names and failover details are stripped before returning.',
    authRequired: true,
    scope: 'account:read',
    statusLabel: 'Sandbox + Production',
    availability: 'sandbox_and_production',
    enabledByDefault: true,
    requiresWalletBilling: false,
    linkedServiceCode: null,
    rateLimitRpm: 60,
    maxPayloadBytes: 8192,
    processingMethod: 'Instant read scoped strictly to your api_account_id.',
    billingBehavior: 'Free read call.',
    pendingNote: 'Not applicable — returns the latest stored snapshot immediately.',
    statusCheckingNote: 'Pass either the preq_* request_id returned by the gateway or your original Idempotency-Key in the :reference path segment.',
    resultFieldsNote: 'Returns transaction.reference, idempotency_key, endpoint_key, environment, billing_mode, sandbox_simulated, status, http_status, charged_amount_ngn, wallet_transaction_id, error_code, fulfillment (or null), verification (or null), and created_at.',
    fields: [
      {
        name: 'reference',
        location: 'path',
        type: 'string',
        required: true,
        validationRule: 'Matches ^[A-Za-z0-9._:-]{3,120}$',
        description: 'The gateway request_id (for example preq_0123456789abcdef) or the Idempotency-Key you sent on the original POST request.',
      },
    ],
    sandboxSuccessExample: {
      success: true,
      transaction: {
        reference: 'preq_0123456789abcdef',
        idempotency_key: 'ord_20261227_001',
        endpoint_key: 'public.telecom.airtime',
        environment: 'sandbox',
        billing_mode: 'sandbox_dry_run',
        sandbox_simulated: true,
        status: 'sandbox_simulated',
        http_status: 200,
        charged_amount_ngn: 0,
        wallet_transaction_id: null,
        error_code: null,
        fulfillment: {
          reference: 'SBX-TEL-1A2B3C4D',
          network: 'MTN',
          phone_masked: '0801****678',
          plan_code: null,
          face_value_ngn: 200,
          sandbox_simulated: true,
        },
        verification: null,
        created_at: '2026-12-27 12:04:10',
      },
      request_id: 'preq_4455667788990011',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'TRANSACTION_NOT_FOUND',
      message: 'Transaction not found for this API account.',
      request_id: 'preq_4455667788990012',
      timestamp: '2026-12-27T12:04:15+00:00',
    },
    errorCodes: ['TRANSACTION_NOT_FOUND', 'INVALID_INPUT', 'PUBLIC_API_DISABLED', 'PUBLIC_API_KEY_REQUIRED', 'INSUFFICIENT_API_SCOPE'],
  },
  {
    id: 'ep-tx-receipt',
    endpointKey: 'public.transactions.receipt',
    category: 'Account & Transactions',
    name: 'Retrieve Transaction Receipt / Slip JSON',
    method: 'GET',
    path: '/api/v1/public/transactions/:reference/receipt',
    openApiPath: '/api/v1/public/transactions/{reference}/receipt',
    summary: 'Returns a structured JSON receipt or slip summary for an owned API transaction.',
    description:
      'Companion endpoint to transaction status checking. Returns a formatted JSON receipt carrying a deterministic RCPT-* number, issuer name, NGN amount, wallet transaction ID, masked fulfillment or verification details, and a clear sandbox disclaimer when simulated. No PDF binary or base64 slip is currently generated by this endpoint.',
    authRequired: true,
    scope: 'account:read',
    statusLabel: 'Sandbox + Production',
    availability: 'sandbox_and_production',
    enabledByDefault: true,
    requiresWalletBilling: false,
    linkedServiceCode: null,
    rateLimitRpm: 60,
    maxPayloadBytes: 8192,
    processingMethod: 'Instant read scoped strictly to your api_account_id.',
    billingBehavior: 'Free read call.',
    pendingNote: 'Not applicable — returns immediately.',
    statusCheckingNote: 'Pass the same request_id (preq_*) or Idempotency-Key used with GET /api/v1/public/transactions/:reference.',
    resultFieldsNote: 'Returns receipt.receipt_number, issuer, issued_at, transaction_date, account_code, currency, amount_charged_ngn, billing_mode, sandbox_simulated, status, service, reference, wallet_transaction_id, details, and disclaimer. Always inspect sandbox_simulated before displaying a receipt to end users.',
    fields: [
      {
        name: 'reference',
        location: 'path',
        type: 'string',
        required: true,
        validationRule: 'Matches ^[A-Za-z0-9._:-]{3,120}$',
        description: 'The request_id (preq_*) or Idempotency-Key belonging to your API account.',
      },
    ],
    sandboxSuccessExample: {
      success: true,
      receipt: {
        receipt_number: 'RCPT-A1B2C3D4E5',
        issuer: 'HAMBAK TECH & SERVICES',
        issued_at: '2026-12-27T12:05:00+00:00',
        transaction_date: '2026-12-27 12:04:10',
        account_code: 'API-EXAMPLE01',
        currency: 'NGN',
        amount_charged_ngn: 0,
        billing_mode: 'sandbox_dry_run',
        sandbox_simulated: true,
        status: 'sandbox_simulated',
        service: 'public.telecom.airtime',
        reference: 'preq_0123456789abcdef',
        wallet_transaction_id: null,
        details: {
          reference: 'SBX-TEL-1A2B3C4D',
          network: 'MTN',
          phone_masked: '0801****678',
          plan_code: null,
          face_value_ngn: 200,
          sandbox_simulated: true,
        },
        disclaimer: 'SANDBOX RECEIPT — Not a valid proof of live payment or sovereign verification.',
      },
      request_id: 'preq_5566778899001122',
      idempotent_replay: false,
    },
    liveSuccessExample: {
      success: true,
      receipt: {
        receipt_number: 'RCPT-9F8E7D6C5B',
        issuer: 'HAMBAK TECH & SERVICES',
        issued_at: '2026-12-27T12:05:00+00:00',
        transaction_date: '2026-12-27 12:04:10',
        account_code: 'API-EXAMPLE01',
        currency: 'NGN',
        amount_charged_ngn: 200,
        billing_mode: 'live_wallet',
        sandbox_simulated: false,
        status: 'completed',
        service: 'public.telecom.airtime',
        reference: 'preq_fedcba9876543210',
        wallet_transaction_id: 'txn_example_001',
        details: {
          reference: 'LIVE-REF-EXAMPLE',
          network: 'MTN',
          phone_masked: '0801****678',
          plan_code: null,
          face_value_ngn: 200,
          sandbox_simulated: false,
        },
        disclaimer: 'Official API Transaction Receipt.',
      },
      request_id: 'preq_5566778899001123',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'TRANSACTION_NOT_FOUND',
      message: 'Transaction not found for this API account.',
      request_id: 'preq_5566778899001124',
      timestamp: '2026-12-27T12:05:10+00:00',
    },
    errorCodes: ['TRANSACTION_NOT_FOUND', 'PUBLIC_API_DISABLED', 'PUBLIC_API_KEY_REQUIRED', 'INSUFFICIENT_API_SCOPE'],
  },

  // 4. TELECOM
  {
    id: 'ep-telecom-plans',
    endpointKey: 'public.telecom.plans',
    category: 'Telecom',
    name: 'List Telecom Data Plans',
    method: 'GET',
    path: '/api/v1/public/telecom/plans',
    openApiPath: '/api/v1/public/telecom/plans',
    summary: 'Returns active public mobile data plans excluding wholesale costs and loss-making rows.',
    description:
      'Fetch live data plan codes before calling POST /api/v1/public/telecom/data. Loss-protected plans priced below wholesale cost are automatically omitted. Note: live data purchases also require an approved developer tariff in GET /api/v1/public/pricing.',
    authRequired: true,
    scope: 'telecom:read',
    statusLabel: 'Sandbox + Production',
    availability: 'sandbox_and_production',
    enabledByDefault: true,
    requiresWalletBilling: false,
    linkedServiceCode: null,
    rateLimitRpm: 60,
    maxPayloadBytes: 16384,
    processingMethod: 'Instant catalogue read (reads telecom_plans with fallback to data_plans; returns up to 250 active plans).',
    billingBehavior: 'Free read call.',
    pendingNote: 'Not applicable — responds immediately.',
    statusCheckingNote: 'No transaction record is created.',
    resultFieldsNote: 'Returns network (or "ALL"), source (live_telecom_plans | live_data_plans | catalogue_unavailable), plans[] with network, plan_code, name, validity, amount_ngn, currency, and count.',
    queryExample: '?network=MTN',
    fields: [
      {
        name: 'network',
        location: 'query',
        type: 'string',
        required: false,
        acceptedValues: 'MTN | AIRTEL | GLO | 9MOBILE',
        validationRule: 'Uppercased before matching.',
        description: 'Filters plans to a single mobile network operator.',
      },
    ],
    sandboxSuccessExample: {
      success: true,
      network: 'MTN',
      source: 'live_telecom_plans',
      plans: [
        {
          network: 'MTN',
          plan_code: 'MTN-1GB-30D',
          name: 'MTN SME 1GB (30 Days)',
          validity: '30 Days',
          amount_ngn: 350,
          currency: 'NGN',
        },
      ],
      count: 1,
      request_id: 'preq_6677889900112233',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'INSUFFICIENT_API_SCOPE',
      message: "API key lacks required scope 'telecom:read'.",
      request_id: 'preq_6677889900112234',
      timestamp: '2026-12-27T12:06:00+00:00',
    },
    errorCodes: ['PUBLIC_API_DISABLED', 'PUBLIC_API_KEY_REQUIRED', 'INSUFFICIENT_API_SCOPE', 'RATE_LIMIT_EXCEEDED'],
  },
  {
    id: 'ep-airtime',
    endpointKey: 'public.telecom.airtime',
    category: 'Telecom',
    name: 'Vend Telecom Airtime Top-Up',
    method: 'POST',
    path: '/api/v1/public/telecom/airtime',
    openApiPath: '/api/v1/public/telecom/airtime',
    summary: 'Idempotent airtime purchase with automatic refund on confirmed fulfillment failure.',
    description:
      'Sends mobile airtime top-up for MTN, AIRTEL, GLO, or 9MOBILE. With a sandbox key (hbk_test_*), no real airtime is sent and your wallet is not charged. Live execution (hbk_live_*) requires CEO gateway activation, live billing activation, endpoint production approval, an approved base developer tariff (PUB-AIRTIME), and an enabled outbound route.',
    authRequired: true,
    scope: 'telecom:write',
    statusLabel: 'Sandbox Only · CEO Gate for Live',
    availability: 'sandbox_only_gated',
    enabledByDefault: true,
    requiresWalletBilling: true,
    linkedServiceCode: 'PUB-AIRTIME',
    rateLimitRpm: 30,
    maxPayloadBytes: 32768,
    processingMethod: 'Synchronous adapter execution with Idempotency-Key replay protection and automatic outbound webhook dispatch.',
    billingBehavior: 'Sandbox: ₦0.00 (sandbox_dry_run). Live: debits authoritative wallet for amount_ngn + approved PUB-AIRTIME developer fee (reference PUBAPI-*). Confirmed post-debit failure triggers an automatic wallet refund (REFUND_PUBAPI-*).',
    pendingNote: 'Synchronous — this endpoint does not use a manual ticketed pending queue. Always handle HTTP 200 (sandbox_simulated or completed), 502 (failed/refunded), and 503 (route unavailable).',
    statusCheckingNote: 'Store the returned request_id (preq_*) and your Idempotency-Key. Query GET /api/v1/public/transactions/:reference or /receipt anytime.',
    resultFieldsNote: 'Returns fulfillment.reference (SBX-TEL-* in sandbox), network, phone_masked, plan_code (null), face_value_ngn, and sandbox_simulated. Recipient phone number is always masked in responses.',
    fields: [
      {
        name: 'Idempotency-Key',
        location: 'header',
        type: 'string',
        required: true,
        validationRule: '1 to 120 characters; unique per logical transaction.',
        description: 'Prevents duplicate debits on safe retries. May also be sent as body.idempotency_key.',
      },
      {
        name: 'network',
        location: 'body',
        type: 'string',
        required: true,
        acceptedValues: 'MTN | AIRTEL | GLO | 9MOBILE',
        validationRule: 'Non-empty string; normalized to uppercase.',
        description: 'Recipient mobile network operator code.',
      },
      {
        name: 'phone',
        location: 'body',
        type: 'string',
        required: true,
        validationRule: 'Non-empty Nigerian phone number string (for example 08012345678).',
        description: 'Mobile number receiving the airtime top-up.',
      },
      {
        name: 'amount_ngn',
        location: 'body',
        type: 'number',
        required: true,
        acceptedValues: '50 to 50000',
        validationRule: 'Must be >= 50 (input validation) and <= 50,000 in live billing bounds check.',
        description: 'Airtime face value in NGN.',
      },
      {
        name: 'billing_mode',
        location: 'body',
        type: 'string',
        required: false,
        acceptedValues: 'sandbox_dry_run | live_wallet',
        validationRule: 'Defaults to sandbox_dry_run for hbk_test_* keys and live_wallet for hbk_live_* keys.',
        description: 'Explicit billing mode selector. Sandbox keys cannot pass live_wallet.',
      },
    ],
    requestExample: {
      network: 'MTN',
      phone: '08012345678',
      amount_ngn: 200,
    },
    sandboxSuccessExample: {
      success: true,
      endpoint_key: 'public.telecom.airtime',
      status: 'sandbox_simulated',
      environment: 'sandbox',
      billing_mode: 'sandbox_dry_run',
      charged_amount_ngn: 0,
      wallet_transaction_id: null,
      execution: {
        mode: 'sandbox_simulated',
        reference: 'preq_0123456789abcdef',
      },
      fulfillment: {
        reference: 'SBX-TEL-1A2B3C4D',
        network: 'MTN',
        phone_masked: '0801****678',
        plan_code: null,
        face_value_ngn: 200,
        sandbox_simulated: true,
      },
      request_id: 'preq_0123456789abcdef',
      idempotent_replay: false,
    },
    liveSuccessExample: {
      success: true,
      endpoint_key: 'public.telecom.airtime',
      status: 'completed',
      environment: 'production',
      billing_mode: 'live_wallet',
      charged_amount_ngn: 200,
      wallet_transaction_id: 'txn_example_001',
      execution: {
        mode: 'live',
        reference: 'preq_fedcba9876543210',
      },
      fulfillment: {
        reference: 'LIVE-REF-EXAMPLE',
        network: 'MTN',
        phone_masked: '0801****678',
        plan_code: null,
        face_value_ngn: 200,
        sandbox_simulated: false,
      },
      request_id: 'preq_fedcba9876543210',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'LIVE_WALLET_BILLING_DISABLED',
      message: 'Live wallet billing for public API requests is disabled pending CEO/Owner authorization.',
      request_id: 'preq_0123456789abcde0',
      timestamp: '2026-12-27T12:07:00+00:00',
    },
    errorCodes: [
      'IDEMPOTENCY_KEY_REQUIRED',
      'IDEMPOTENCY_CONFLICT',
      'INVALID_INPUT',
      'INVALID_AMOUNT_BOUNDS',
      'LIVE_WALLET_BILLING_DISABLED',
      'PRODUCTION_NOT_ENABLED_FOR_ENDPOINT',
      'OUTBOUND_ROUTE_UNAVAILABLE',
      'DEVELOPER_PRICE_NOT_APPROVED',
      'WALLET_DEBIT_FAILED',
      'FULFILLMENT_FAILED_REFUNDED',
      'INSUFFICIENT_API_SCOPE',
    ],
  },
  {
    id: 'ep-data',
    endpointKey: 'public.telecom.data',
    category: 'Telecom',
    name: 'Vend Mobile Data Bundle',
    method: 'POST',
    path: '/api/v1/public/telecom/data',
    openApiPath: '/api/v1/public/telecom/data',
    summary: 'Idempotent mobile data bundle purchase validated strictly against server-side developer pricing.',
    description:
      'Purchases a mobile data bundle using a plan_code retrieved from GET /api/v1/public/telecom/plans. In live mode, the server never trusts a caller-supplied price; it resolves the CEO-approved unit price and fee strictly from hacos_developer_api_pricing and rejects loss-making or unapproved plans.',
    authRequired: true,
    scope: 'telecom:write',
    statusLabel: 'Sandbox Only · CEO Gate for Live',
    availability: 'sandbox_only_gated',
    enabledByDefault: true,
    requiresWalletBilling: true,
    linkedServiceCode: 'PUB-DATA',
    rateLimitRpm: 30,
    maxPayloadBytes: 32768,
    processingMethod: 'Synchronous adapter execution with server-side price resolution and Idempotency-Key replay.',
    billingBehavior: 'Sandbox: ₦0.00. Live: debits authoritative wallet for approved plan price + developer fee (PUBAPI-*). Post-debit failure refunds automatically.',
    pendingNote: 'Synchronous — does not create manual pending tickets.',
    statusCheckingNote: 'Query GET /api/v1/public/transactions/:reference or /receipt using request_id or Idempotency-Key.',
    resultFieldsNote: 'Returns fulfillment.reference (SBX-TEL-* in sandbox), network, phone_masked, plan_code, face_value_ngn (0 in sandbox, approved unit price in live), and sandbox_simulated.',
    fields: [
      {
        name: 'Idempotency-Key',
        location: 'header',
        type: 'string',
        required: true,
        validationRule: '1 to 120 characters; unique per logical purchase.',
        description: 'Prevents duplicate data bundle debits on retries.',
      },
      {
        name: 'network',
        location: 'body',
        type: 'string',
        required: true,
        acceptedValues: 'MTN | AIRTEL | GLO | 9MOBILE',
        validationRule: 'Non-empty string; normalized to uppercase.',
        description: 'Recipient mobile network code.',
      },
      {
        name: 'phone',
        location: 'body',
        type: 'string',
        required: true,
        validationRule: 'Non-empty Nigerian mobile number string.',
        description: 'Mobile number receiving the data bundle.',
      },
      {
        name: 'plan_code',
        location: 'body',
        type: 'string',
        required: true,
        validationRule: 'Must match an active approved plan_code for live billing.',
        description: 'Bundle identifier returned by GET /api/v1/public/telecom/plans.',
      },
      {
        name: 'billing_mode',
        location: 'body',
        type: 'string',
        required: false,
        acceptedValues: 'sandbox_dry_run | live_wallet',
        validationRule: 'Defaults based on key prefix (hbk_test_* vs hbk_live_*).',
        description: 'Optional explicit billing mode selector.',
      },
    ],
    requestExample: {
      network: 'MTN',
      phone: '08012345678',
      plan_code: 'MTN-1GB-30D',
    },
    sandboxSuccessExample: {
      success: true,
      endpoint_key: 'public.telecom.data',
      status: 'sandbox_simulated',
      environment: 'sandbox',
      billing_mode: 'sandbox_dry_run',
      charged_amount_ngn: 0,
      wallet_transaction_id: null,
      execution: {
        mode: 'sandbox_simulated',
        reference: 'preq_data_sbx_001',
      },
      fulfillment: {
        reference: 'SBX-TEL-2B3C4D5E',
        network: 'MTN',
        phone_masked: '0801****678',
        plan_code: 'MTN-1GB-30D',
        face_value_ngn: 0,
        sandbox_simulated: true,
      },
      request_id: 'preq_data_sbx_001',
      idempotent_replay: false,
    },
    liveSuccessExample: {
      success: true,
      endpoint_key: 'public.telecom.data',
      status: 'completed',
      environment: 'production',
      billing_mode: 'live_wallet',
      charged_amount_ngn: 350,
      wallet_transaction_id: 'txn_example_002',
      execution: {
        mode: 'live',
        reference: 'preq_data_live_001',
      },
      fulfillment: {
        reference: 'LIVE-REF-DATA-001',
        network: 'MTN',
        phone_masked: '0801****678',
        plan_code: 'MTN-1GB-30D',
        face_value_ngn: 350,
        sandbox_simulated: false,
      },
      request_id: 'preq_data_live_001',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'PLAN_UNAVAILABLE',
      message: "No approved developer API pricing found for data plan 'UNKNOWN-PLAN'.",
      request_id: 'preq_data_err_001',
      timestamp: '2026-12-27T12:08:00+00:00',
    },
    errorCodes: [
      'IDEMPOTENCY_KEY_REQUIRED',
      'IDEMPOTENCY_CONFLICT',
      'INVALID_INPUT',
      'PLAN_UNAVAILABLE',
      'PLAN_LOSS_PROTECTED',
      'DEVELOPER_PRICE_NOT_APPROVED',
      'LIVE_WALLET_BILLING_DISABLED',
      'PRODUCTION_NOT_ENABLED_FOR_ENDPOINT',
      'OUTBOUND_ROUTE_UNAVAILABLE',
      'FULFILLMENT_FAILED_REFUNDED',
    ],
  },

  // 5. BILLS (CABLE & ELECTRICITY)
  {
    id: 'ep-cable-packages',
    endpointKey: 'public.cable.packages',
    category: 'Bills',
    name: 'List Cable TV Packages',
    method: 'GET',
    path: '/api/v1/public/cable/packages',
    openApiPath: '/api/v1/public/cable/packages',
    summary: 'Lists active DSTV, GOtv, and Startimes packages without wholesale costs.',
    description:
      'Retrieve active cable TV bouquet codes before calling POST /api/v1/public/bills/cable. Returns up to 200 active packages from cable_packages.',
    authRequired: true,
    scope: 'bills:read',
    statusLabel: 'Sandbox + Production',
    availability: 'sandbox_and_production',
    enabledByDefault: true,
    requiresWalletBilling: false,
    linkedServiceCode: null,
    rateLimitRpm: 60,
    maxPayloadBytes: 16384,
    processingMethod: 'Instant read from live cable_packages catalogue.',
    billingBehavior: 'Free read call.',
    pendingNote: 'Not applicable — responds immediately.',
    statusCheckingNote: 'No transaction record is created.',
    resultFieldsNote: 'Returns provider (or "ALL"), source, packages[] with provider, package_code, name, amount_ngn, currency, and count.',
    queryExample: '?provider=DSTV',
    fields: [
      {
        name: 'provider',
        location: 'query',
        type: 'string',
        required: false,
        acceptedValues: 'DSTV | GOTV | STARTIMES',
        validationRule: 'Uppercased before matching.',
        description: 'Optional filter to return packages for a single TV provider.',
      },
    ],
    sandboxSuccessExample: {
      success: true,
      provider: 'DSTV',
      source: 'live_cable_packages',
      packages: [
        {
          provider: 'DSTV',
          package_code: 'DSTV-COMPACT',
          name: 'DStv Compact',
          amount_ngn: 15700,
          currency: 'NGN',
        },
      ],
      count: 1,
      request_id: 'preq_7788990011223344',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'INSUFFICIENT_API_SCOPE',
      message: "API key lacks required scope 'bills:read'.",
      request_id: 'preq_7788990011223345',
      timestamp: '2026-12-27T12:09:00+00:00',
    },
    errorCodes: ['PUBLIC_API_DISABLED', 'PUBLIC_API_KEY_REQUIRED', 'INSUFFICIENT_API_SCOPE', 'RATE_LIMIT_EXCEEDED'],
  },
  {
    id: 'ep-cable-pay',
    endpointKey: 'public.bills.cable',
    category: 'Bills',
    name: 'Pay Cable TV Subscription',
    method: 'POST',
    path: '/api/v1/public/bills/cable',
    openApiPath: '/api/v1/public/bills/cable',
    summary: 'Idempotent DSTV, GOtv, or Startimes subscription payment with masked smartcard output.',
    description:
      'Renews or activates a cable TV bouquet using a package_code from GET /api/v1/public/cable/packages. Live pricing is enforced strictly on the server from approved developer pricing.',
    authRequired: true,
    scope: 'bills:write',
    statusLabel: 'Sandbox Only · CEO Gate for Live',
    availability: 'sandbox_only_gated',
    enabledByDefault: true,
    requiresWalletBilling: true,
    linkedServiceCode: 'PUB-CABLE',
    rateLimitRpm: 20,
    maxPayloadBytes: 32768,
    processingMethod: 'Synchronous adapter execution with Idempotency-Key replay and automatic webhook dispatch.',
    billingBehavior: 'Sandbox: ₦0.00. Live: debits authoritative wallet for approved bouquet price + developer fee (PUBAPI-*). Confirmed failure refunds automatically.',
    pendingNote: 'Synchronous — does not use a manual ticket queue.',
    statusCheckingNote: 'Query GET /api/v1/public/transactions/:reference or /receipt with your request_id or Idempotency-Key.',
    resultFieldsNote: 'Returns fulfillment.reference (SBX-CBL-* in sandbox), provider, smartcard_masked, package_code, and sandbox_simulated.',
    fields: [
      {
        name: 'Idempotency-Key',
        location: 'header',
        type: 'string',
        required: true,
        validationRule: '1 to 120 characters; unique per subscription request.',
        description: 'Ensures retries never double-charge the customer wallet.',
      },
      {
        name: 'provider',
        location: 'body',
        type: 'string',
        required: true,
        acceptedValues: 'DSTV | GOTV | STARTIMES',
        validationRule: 'Case-insensitive enum validated strictly on the server.',
        description: 'Cable TV provider code.',
      },
      {
        name: 'smartcard_number',
        location: 'body',
        type: 'string',
        required: true,
        validationRule: 'Non-empty smartcard / IUC number string.',
        description: 'Decoder smartcard or IUC number (returned masked as smartcard_masked).',
      },
      {
        name: 'package_code',
        location: 'body',
        type: 'string',
        required: true,
        validationRule: 'Must match an approved cable package in developer pricing for live calls.',
        description: 'Bouquet code from GET /api/v1/public/cable/packages.',
      },
      {
        name: 'phone',
        location: 'body',
        type: 'string',
        required: false,
        validationRule: 'Optional Nigerian phone number string.',
        description: 'Customer contact phone number passed to fulfillment when required.',
      },
    ],
    requestExample: {
      provider: 'DSTV',
      smartcard_number: '1234567890',
      package_code: 'DSTV-COMPACT',
      phone: '08012345678',
    },
    sandboxSuccessExample: {
      success: true,
      endpoint_key: 'public.bills.cable',
      status: 'sandbox_simulated',
      environment: 'sandbox',
      billing_mode: 'sandbox_dry_run',
      charged_amount_ngn: 0,
      wallet_transaction_id: null,
      execution: {
        mode: 'sandbox_simulated',
        reference: 'preq_cbl_sbx_001',
      },
      fulfillment: {
        reference: 'SBX-CBL-3C4D5E6F',
        provider: 'DSTV',
        smartcard_masked: '123****890',
        package_code: 'DSTV-COMPACT',
        sandbox_simulated: true,
      },
      request_id: 'preq_cbl_sbx_001',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'PACKAGE_UNAVAILABLE',
      message: "No approved developer API pricing found for cable package 'INVALID-PKG'.",
      request_id: 'preq_cbl_err_001',
      timestamp: '2026-12-27T12:10:00+00:00',
    },
    errorCodes: [
      'IDEMPOTENCY_KEY_REQUIRED',
      'IDEMPOTENCY_CONFLICT',
      'INVALID_INPUT',
      'PACKAGE_UNAVAILABLE',
      'PLAN_LOSS_PROTECTED',
      'DEVELOPER_PRICE_NOT_APPROVED',
      'LIVE_WALLET_BILLING_DISABLED',
      'PRODUCTION_NOT_ENABLED_FOR_ENDPOINT',
      'OUTBOUND_ROUTE_UNAVAILABLE',
      'FULFILLMENT_FAILED_REFUNDED',
    ],
  },
  {
    id: 'ep-electricity',
    endpointKey: 'public.bills.electricity',
    category: 'Bills',
    name: 'Pay Electricity Utility Bill',
    method: 'POST',
    path: '/api/v1/public/bills/electricity',
    openApiPath: '/api/v1/public/bills/electricity',
    summary: 'Idempotent prepaid/postpaid electricity bill vending (no fabricated live tokens).',
    description:
      'Purchases electricity credit for Nigerian distribution companies (DISCOs). Sandbox returns token "SANDBOX-NO-LIVE-TOKEN" so integrators can test parsing without ever confusing a simulated token with real utility value.',
    authRequired: true,
    scope: 'bills:write',
    statusLabel: 'Sandbox Only · CEO Gate for Live',
    availability: 'sandbox_only_gated',
    enabledByDefault: true,
    requiresWalletBilling: true,
    linkedServiceCode: 'PUB-ELECTRICITY',
    rateLimitRpm: 20,
    maxPayloadBytes: 32768,
    processingMethod: 'Synchronous adapter execution with Idempotency-Key replay and automatic webhook dispatch.',
    billingBehavior: 'Sandbox: ₦0.00. Live: debits authoritative wallet for amount_ngn + approved PUB-ELECTRICITY developer fee. Confirmed post-debit failure refunds automatically.',
    pendingNote: 'Synchronous — does not create manual pending tickets.',
    statusCheckingNote: 'Use GET /api/v1/public/transactions/:reference or /receipt to re-read the token/receipt safely without re-vending.',
    resultFieldsNote: 'Returns fulfillment.reference (SBX-ELC-* in sandbox), disco, meter_type, token ("SANDBOX-NO-LIVE-TOKEN" in sandbox; genuine utility token or null in live), amount_ngn, and sandbox_simulated.',
    fields: [
      {
        name: 'Idempotency-Key',
        location: 'header',
        type: 'string',
        required: true,
        validationRule: '1 to 120 characters; unique per meter payment.',
        description: 'Prevents duplicate token generation or double debits.',
      },
      {
        name: 'disco',
        location: 'body',
        type: 'string',
        required: true,
        acceptedValues: 'DISCO code (e.g. IKEDC, EKEDC, AEDC, IBEDC, KEDCO, PHED)',
        validationRule: 'Non-empty string; normalized to uppercase.',
        description: 'Electricity distribution company identifier.',
      },
      {
        name: 'meter_number',
        location: 'body',
        type: 'string',
        required: true,
        validationRule: 'Non-empty string.',
        description: 'Customer prepaid or postpaid meter number.',
      },
      {
        name: 'meter_type',
        location: 'body',
        type: 'string',
        required: false,
        acceptedValues: 'prepaid | postpaid',
        validationRule: 'Defaults to prepaid when omitted in response formatting.',
        description: 'Utility meter classification.',
      },
      {
        name: 'amount_ngn',
        location: 'body',
        type: 'number',
        required: true,
        acceptedValues: '500 to 500000',
        validationRule: 'Must be >= 500 (input validation) and <= 500,000 in live billing bounds check.',
        description: 'Electricity purchase amount in NGN.',
      },
    ],
    requestExample: {
      disco: 'IKEDC',
      meter_number: '45012345678',
      meter_type: 'prepaid',
      amount_ngn: 2000,
    },
    sandboxSuccessExample: {
      success: true,
      endpoint_key: 'public.bills.electricity',
      status: 'sandbox_simulated',
      environment: 'sandbox',
      billing_mode: 'sandbox_dry_run',
      charged_amount_ngn: 0,
      wallet_transaction_id: null,
      execution: {
        mode: 'sandbox_simulated',
        reference: 'preq_elc_sbx_001',
      },
      fulfillment: {
        reference: 'SBX-ELC-4D5E6F7A',
        disco: 'IKEDC',
        meter_type: 'prepaid',
        token: 'SANDBOX-NO-LIVE-TOKEN',
        amount_ngn: 2000,
        sandbox_simulated: true,
      },
      request_id: 'preq_elc_sbx_001',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'INVALID_AMOUNT_BOUNDS',
      message: 'amount_ngn must be between 500 and 500000.',
      request_id: 'preq_elc_err_001',
      timestamp: '2026-12-27T12:11:00+00:00',
    },
    errorCodes: [
      'IDEMPOTENCY_KEY_REQUIRED',
      'IDEMPOTENCY_CONFLICT',
      'INVALID_INPUT',
      'INVALID_AMOUNT_BOUNDS',
      'DEVELOPER_PRICE_NOT_APPROVED',
      'LIVE_WALLET_BILLING_DISABLED',
      'PRODUCTION_NOT_ENABLED_FOR_ENDPOINT',
      'OUTBOUND_ROUTE_UNAVAILABLE',
      'FULFILLMENT_FAILED_REFUNDED',
    ],
  },

  // 6. EDUCATION
  {
    id: 'ep-exam-pin',
    endpointKey: 'public.education.exam_pin',
    category: 'Education',
    name: 'Purchase Education Exam PIN',
    method: 'POST',
    path: '/api/v1/public/education/exam-pin',
    openApiPath: '/api/v1/public/education/exam-pin',
    summary: 'Idempotent WAEC, NECO, or JAMB exam PIN fulfillment (never fabricates live PINs).',
    description:
      'Purchases between 1 and 10 official examination result-checker or registration PINs per call. Sandbox mode always returns an empty pins[] array to guarantee fake PINs are never leaked or confused with real stock.',
    authRequired: true,
    scope: 'education:write',
    statusLabel: 'Sandbox Only · CEO Gate for Live',
    availability: 'sandbox_only_gated',
    enabledByDefault: true,
    requiresWalletBilling: true,
    linkedServiceCode: 'PUB-EXAM-PIN',
    rateLimitRpm: 20,
    maxPayloadBytes: 32768,
    processingMethod: 'Synchronous adapter execution with Idempotency-Key protection.',
    billingBehavior: 'Sandbox: ₦0.00. Live: debits (unit_price + developer_fee) × quantity using CEO-approved education pricing. Confirmed failure refunds automatically.',
    pendingNote: 'Synchronous — does not create manual pending tickets.',
    statusCheckingNote: 'Query GET /api/v1/public/transactions/:reference or /receipt to retrieve stored PIN output safely.',
    resultFieldsNote: 'Returns fulfillment.reference (SBX-EDU-* in sandbox), exam_body, quantity, pins[] (always empty [] in sandbox; genuine PINs array in live), and sandbox_simulated.',
    fields: [
      {
        name: 'Idempotency-Key',
        location: 'header',
        type: 'string',
        required: true,
        validationRule: '1 to 120 characters; unique per PIN purchase.',
        description: 'Prevents duplicate PIN stock allocation on retries.',
      },
      {
        name: 'exam_body',
        location: 'body',
        type: 'string',
        required: true,
        acceptedValues: 'WAEC | NECO | JAMB',
        validationRule: 'Case-insensitive enum validated strictly on the server.',
        description: 'Target examination body.',
      },
      {
        name: 'quantity',
        location: 'body',
        type: 'integer',
        required: true,
        acceptedValues: '1 to 10',
        validationRule: 'Validated >= 1 and clamped to maximum 10 per request.',
        description: 'Number of exam PINs to purchase.',
      },
    ],
    requestExample: {
      exam_body: 'NECO',
      quantity: 1,
    },
    sandboxSuccessExample: {
      success: true,
      endpoint_key: 'public.education.exam_pin',
      status: 'sandbox_simulated',
      environment: 'sandbox',
      billing_mode: 'sandbox_dry_run',
      charged_amount_ngn: 0,
      wallet_transaction_id: null,
      execution: {
        mode: 'sandbox_simulated',
        reference: 'preq_edu_sbx_001',
      },
      fulfillment: {
        reference: 'SBX-EDU-5E6F7A8B',
        exam_body: 'NECO',
        quantity: 1,
        pins: [],
        sandbox_simulated: true,
      },
      request_id: 'preq_edu_sbx_001',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'INVALID_INPUT',
      message: 'exam_body (WAEC|NECO|JAMB) and quantity >= 1 are required.',
      request_id: 'preq_edu_err_001',
      timestamp: '2026-12-27T12:12:00+00:00',
    },
    errorCodes: [
      'IDEMPOTENCY_KEY_REQUIRED',
      'IDEMPOTENCY_CONFLICT',
      'INVALID_INPUT',
      'DEVELOPER_PRICE_NOT_APPROVED',
      'PLAN_LOSS_PROTECTED',
      'LIVE_WALLET_BILLING_DISABLED',
      'PRODUCTION_NOT_ENABLED_FOR_ENDPOINT',
      'OUTBOUND_ROUTE_UNAVAILABLE',
      'FULFILLMENT_FAILED_REFUNDED',
    ],
  },

  // 7. IDENTITY VERIFICATION
  {
    id: 'ep-nin-verify',
    endpointKey: 'public.identity.nin_verify',
    category: 'Identity Verification',
    name: 'Verify NIN (Masked Output)',
    method: 'POST',
    path: '/api/v1/public/identity/nin-verify',
    openApiPath: '/api/v1/public/identity/nin-verify',
    summary: 'Idempotent 11-digit NIN verification returning masked PII output only.',
    description:
      'Verifies a Nigerian 11-digit National Identification Number (NIN) with mandatory PII masking (nin_masked format: 123*******1). Sandbox mode always returns verified: false and match_status: "sandbox_simulated" so no simulated call can ever be mistaken for sovereign identity verification.',
    authRequired: true,
    scope: 'identity:verify',
    statusLabel: 'Sandbox Only · CEO Gate for Live',
    availability: 'sandbox_only_gated',
    enabledByDefault: true,
    requiresWalletBilling: true,
    linkedServiceCode: 'PUB-NIN-VERIFY',
    rateLimitRpm: 20,
    maxPayloadBytes: 32768,
    processingMethod: 'Synchronous adapter execution with mandatory PII masking.',
    billingBehavior: 'Sandbox: ₦0.00. Live: debits approved PUB-NIN-VERIFY developer unit rate + fee. Confirmed failure refunds automatically.',
    pendingNote: 'Synchronous — does not create manual pending queues.',
    statusCheckingNote: 'Query GET /api/v1/public/transactions/:reference or /receipt using request_id or Idempotency-Key.',
    resultFieldsNote: 'Returns verification.verified (boolean), sandbox_simulated, nin_masked, match_status, and in live mode full_name when supplied by the active verification adapter. Raw unmasked NIN, passport photo, and PDF base64 slips are NOT returned by this endpoint.',
    fields: [
      {
        name: 'Idempotency-Key',
        location: 'header',
        type: 'string',
        required: true,
        validationRule: '1 to 120 characters; unique per verification check.',
        description: 'Ensures retries never double-charge for the same lookup.',
      },
      {
        name: 'nin',
        location: 'body',
        type: 'string',
        required: true,
        validationRule: 'Exactly 11 numeric digits after stripping non-digits (^[0-9]{11}$).',
        description: 'National Identification Number to verify. Always masked in the response.',
      },
    ],
    requestExample: {
      nin: '12345678901',
    },
    sandboxSuccessExample: {
      success: true,
      endpoint_key: 'public.identity.nin_verify',
      status: 'sandbox_simulated',
      environment: 'sandbox',
      billing_mode: 'sandbox_dry_run',
      charged_amount_ngn: 0,
      wallet_transaction_id: null,
      execution: {
        mode: 'sandbox_simulated',
        reference: 'preq_nin_sbx_001',
      },
      verification: {
        verified: false,
        sandbox_simulated: true,
        nin_masked: '123*******1',
        match_status: 'sandbox_simulated',
        note: 'Sandbox simulation only — no live sovereign registry check performed.',
      },
      request_id: 'preq_nin_sbx_001',
      idempotent_replay: false,
    },
    liveSuccessExample: {
      success: true,
      endpoint_key: 'public.identity.nin_verify',
      status: 'completed',
      environment: 'production',
      billing_mode: 'live_wallet',
      charged_amount_ngn: 150,
      wallet_transaction_id: 'txn_example_003',
      execution: {
        mode: 'live',
        reference: 'preq_nin_live_001',
      },
      verification: {
        verified: true,
        sandbox_simulated: false,
        nin_masked: '123*******1',
        full_name: 'SAMPLE HOLDER NAME',
        match_status: 'verified',
      },
      request_id: 'preq_nin_live_001',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'INVALID_INPUT',
      message: 'A valid 11-digit NIN is required.',
      request_id: 'preq_nin_err_001',
      timestamp: '2026-12-27T12:13:00+00:00',
    },
    errorCodes: [
      'IDEMPOTENCY_KEY_REQUIRED',
      'IDEMPOTENCY_CONFLICT',
      'INVALID_INPUT',
      'DEVELOPER_PRICE_NOT_APPROVED',
      'PLAN_LOSS_PROTECTED',
      'LIVE_WALLET_BILLING_DISABLED',
      'PRODUCTION_NOT_ENABLED_FOR_ENDPOINT',
      'OUTBOUND_ROUTE_UNAVAILABLE',
      'FULFILLMENT_FAILED_REFUNDED',
    ],
  },
  {
    id: 'ep-bvn-verify',
    endpointKey: 'public.identity.bvn_verify',
    category: 'Identity Verification',
    name: 'Verify BVN (Masked Output)',
    method: 'POST',
    path: '/api/v1/public/identity/bvn-verify',
    openApiPath: '/api/v1/public/identity/bvn-verify',
    summary: 'Idempotent 11-digit BVN verification returning masked PII output only.',
    description:
      'Verifies a Nigerian 11-digit Bank Verification Number (BVN) with mandatory masking (bvn_masked format: 223*******1). Sandbox mode always returns verified: false and match_status: "sandbox_simulated".',
    authRequired: true,
    scope: 'identity:verify',
    statusLabel: 'Sandbox Only · CEO Gate for Live',
    availability: 'sandbox_only_gated',
    enabledByDefault: true,
    requiresWalletBilling: true,
    linkedServiceCode: 'PUB-BVN-VERIFY',
    rateLimitRpm: 20,
    maxPayloadBytes: 32768,
    processingMethod: 'Synchronous adapter execution with mandatory PII masking.',
    billingBehavior: 'Sandbox: ₦0.00. Live: debits approved PUB-BVN-VERIFY developer unit rate + fee. Confirmed failure refunds automatically.',
    pendingNote: 'Synchronous — does not create manual pending queues.',
    statusCheckingNote: 'Query GET /api/v1/public/transactions/:reference or /receipt using request_id or Idempotency-Key.',
    resultFieldsNote: 'Returns verification.verified (boolean), sandbox_simulated, bvn_masked, match_status, and in live mode full_name when supplied by the active adapter. Raw unmasked BVN and photos are never returned.',
    fields: [
      {
        name: 'Idempotency-Key',
        location: 'header',
        type: 'string',
        required: true,
        validationRule: '1 to 120 characters; unique per verification check.',
        description: 'Ensures retries never double-charge for the same lookup.',
      },
      {
        name: 'bvn',
        location: 'body',
        type: 'string',
        required: true,
        validationRule: 'Exactly 11 numeric digits after stripping non-digits (^[0-9]{11}$).',
        description: 'Bank Verification Number to verify. Always masked in the response.',
      },
    ],
    requestExample: {
      bvn: '22345678901',
    },
    sandboxSuccessExample: {
      success: true,
      endpoint_key: 'public.identity.bvn_verify',
      status: 'sandbox_simulated',
      environment: 'sandbox',
      billing_mode: 'sandbox_dry_run',
      charged_amount_ngn: 0,
      wallet_transaction_id: null,
      execution: {
        mode: 'sandbox_simulated',
        reference: 'preq_bvn_sbx_001',
      },
      verification: {
        verified: false,
        sandbox_simulated: true,
        bvn_masked: '223*******1',
        match_status: 'sandbox_simulated',
        note: 'Sandbox simulation only — no live bank registry check performed.',
      },
      request_id: 'preq_bvn_sbx_001',
      idempotent_replay: false,
    },
    liveSuccessExample: {
      success: true,
      endpoint_key: 'public.identity.bvn_verify',
      status: 'completed',
      environment: 'production',
      billing_mode: 'live_wallet',
      charged_amount_ngn: 150,
      wallet_transaction_id: 'txn_example_004',
      execution: {
        mode: 'live',
        reference: 'preq_bvn_live_001',
      },
      verification: {
        verified: true,
        sandbox_simulated: false,
        bvn_masked: '223*******1',
        full_name: 'SAMPLE HOLDER NAME',
        match_status: 'verified',
      },
      request_id: 'preq_bvn_live_001',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'INVALID_INPUT',
      message: 'A valid 11-digit BVN is required.',
      request_id: 'preq_bvn_err_001',
      timestamp: '2026-12-27T12:14:00+00:00',
    },
    errorCodes: [
      'IDEMPOTENCY_KEY_REQUIRED',
      'IDEMPOTENCY_CONFLICT',
      'INVALID_INPUT',
      'DEVELOPER_PRICE_NOT_APPROVED',
      'PLAN_LOSS_PROTECTED',
      'LIVE_WALLET_BILLING_DISABLED',
      'PRODUCTION_NOT_ENABLED_FOR_ENDPOINT',
      'OUTBOUND_ROUTE_UNAVAILABLE',
      'FULFILLMENT_FAILED_REFUNDED',
    ],
  },

  // 8. PRINTING CATALOGUE
  {
    id: 'ep-printing-catalog',
    endpointKey: 'public.printing.catalog',
    category: 'Printing Catalogue',
    name: 'List Printing Categories & Specifications',
    method: 'GET',
    path: '/api/v1/public/printing/catalog',
    openApiPath: '/api/v1/public/printing/catalog',
    summary: 'Read-only catalogue of active printing categories, unit labels, minimum quantities, and starting rates.',
    description:
      'Returns HAMBAK printing service categories directly from printing_categories. Note: this endpoint is read-only catalogue discovery — automated print-order submission is not currently exposed on the Public API.',
    authRequired: true,
    scope: 'printing:read',
    statusLabel: 'Sandbox + Production · Read-Only',
    availability: 'sandbox_and_production',
    enabledByDefault: true,
    requiresWalletBilling: false,
    linkedServiceCode: null,
    rateLimitRpm: 60,
    maxPayloadBytes: 16384,
    processingMethod: 'Instant read from active printing_categories (up to 100 categories).',
    billingBehavior: 'Free read call.',
    pendingNote: 'Not applicable — responds immediately.',
    statusCheckingNote: 'No transaction record is created.',
    resultFieldsNote: 'Returns source, categories[] with code, name, description, unit_label, starting_rate_ngn, min_quantity, currency, and count.',
    fields: [],
    sandboxSuccessExample: {
      success: true,
      source: 'live_printing_categories',
      categories: [
        {
          code: 'flyers-a5',
          name: 'A5 Promotional Flyers',
          description: 'Full-colour double-sided glossy flyers.',
          unit_label: 'pack',
          starting_rate_ngn: 12000,
          min_quantity: 1,
          currency: 'NGN',
        },
      ],
      count: 1,
      request_id: 'preq_8899001122334455',
      idempotent_replay: false,
    },
    failedExample: {
      success: false,
      status: 'error',
      code: 'INSUFFICIENT_API_SCOPE',
      message: "API key lacks required scope 'printing:read'.",
      request_id: 'preq_8899001122334456',
      timestamp: '2026-12-27T12:15:00+00:00',
    },
    errorCodes: ['PUBLIC_API_DISABLED', 'PUBLIC_API_KEY_REQUIRED', 'INSUFFICIENT_API_SCOPE', 'RATE_LIMIT_EXCEEDED'],
  },
];

export const FAQ_ITEMS = [
  {
    q: 'Why am I receiving 403 PUBLIC_API_DISABLED on my requests?',
    a: 'External Public API access is fail-closed by default until the CEO enables the commercialization gate. GET /api/v1/public/health still responds and reports gateway_access: "disabled_by_ceo_gate". You can still prepare apps, keys, and integrations inside this portal.',
  },
  {
    q: 'Can I use my normal HAMBAK account login token (JWT) to call /api/v1/public/*?',
    a: 'No. Human login JWTs are strictly rejected on the Public API Gateway. Always issue a dedicated hbk_test_* (sandbox) or hbk_live_* (production) key in Apps & API Keys and send it via X-Api-Key or Authorization: Bearer.',
  },
  {
    q: 'Do sandbox calls charge my wallet or perform real NIN/BVN checks?',
    a: 'No. Keys prefixed with hbk_test_* always run in sandbox_dry_run mode with charged_amount_ngn: 0. Electricity returns token "SANDBOX-NO-LIVE-TOKEN", Exam PIN returns an empty pins[] array, and NIN/BVN verification always returns verified: false.',
  },
  {
    q: 'Why are there no manual pending/ticketed endpoints or base64 PDF slips here?',
    a: 'All 7 current transactional Public API endpoints execute synchronously against configured adapters and return structured JSON. Receipts are returned as structured JSON via GET /api/v1/public/transactions/:reference/receipt rather than base64 PDF files. Services not yet exposed on the Public API are intentionally excluded from this manual.',
  },
  {
    q: 'What happens if a live wallet debit succeeds but fulfillment fails?',
    a: 'The gateway automatically credits the full charged amount back to your authoritative wallet (reference REFUND_PUBAPI-*), marks billing usage as refunded, dispatches a transaction.refunded webhook, and returns HTTP 502 with error code FULFILLMENT_FAILED_REFUNDED.',
  },
  {
    q: 'How should I safely retry a timed-out POST request?',
    a: 'Always resend with the exact same Idempotency-Key and identical JSON payload. The gateway replays the original response snapshot with idempotent_replay: true and never debits your wallet a second time. Changing the payload under the same key returns 409 IDEMPOTENCY_CONFLICT.',
  },
  {
    q: 'Are developer API prices identical to HAMBAK retail prices?',
    a: 'No. Developer API billing uses a separate CEO-approved pricing table published at GET /api/v1/public/pricing. Any plan priced below wholesale cost is blocked automatically by loss-protection safeguards.',
  },
  {
    q: 'How do I get my hbk_live_* production key activated?',
    a: 'Register a production application under Apps & API Keys, configure your required scopes and optional IP CIDR allowlist, and wait for CEO/Admin approval. Live billing also requires the live_wallet_billing_enabled gate and endpoint production support to be opened.',
  },
];

export const WEBHOOK_PHP_VERIFY = `<?php
// Verify HAMBAK webhook signature using raw request body bytes
$rawBody   = file_get_contents('php://input');
$sigHeader = $_SERVER['HTTP_X_HAMBAK_SIGNATURE'] ?? '';
$secret    = getenv('HAMBAK_WEBHOOK_SECRET'); // whsec_YOUR_SIGNING_SECRET

$parts = [];
foreach (explode(',', $sigHeader) as $item) {
    $kv = explode('=', trim($item), 2);
    if (count($kv) === 2) {
        $parts[$kv[0]] = $kv[1];
    }
}

$timestamp = $parts['t'] ?? '';
$received  = $parts['v1'] ?? '';

// Reject missing or stale signatures (> 5 minutes replay window)
if ($timestamp === '' || $received === '' || abs(time() - (int)$timestamp) > 300) {
    http_response_code(401);
    exit('Invalid signature timestamp');
}

$expected = hash_hmac('sha256', $timestamp . '.' . $rawBody, $secret);
if (!hash_equals($expected, $received)) {
    http_response_code(401);
    exit('Signature mismatch');
}

$event = json_decode($rawBody, true);
// Handle idempotently using $_SERVER['HTTP_X_HAMBAK_EVENT_ID'] or $event['event_id']
// Event types: transaction.completed, transaction.failed, transaction.refunded, incident.resolved, webhook.test
http_response_code(200);
echo json_encode(['received' => true]);`;

export const WEBHOOK_JS_VERIFY = `import crypto from 'node:crypto';
import express from 'express';

const app = express();

// Capture exact raw body before JSON parsing
app.post('/webhooks/hambak', express.raw({ type: 'application/json' }), (req, res) => {
  const sigHeader = req.get('X-Hambak-Signature') || '';
  const secret = process.env.HAMBAK_WEBHOOK_SECRET; // whsec_YOUR_SIGNING_SECRET

  const parts = Object.fromEntries(
    sigHeader.split(',').map((kv) => kv.trim().split('='))
  );
  const timestamp = Number(parts.t);
  const receivedHex = parts.v1 || '';

  if (!timestamp || !receivedHex || Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 300) {
    return res.status(401).send('Invalid signature timestamp');
  }

  const signedPayload = \`\${timestamp}.\${req.body.toString('utf8')}\`;
  const expectedHex = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');

  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(receivedHex, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).send('Signature mismatch');
  }

  const event = JSON.parse(req.body.toString('utf8'));
  // Deduplicate by req.get('X-Hambak-Event-Id') or event.event_id
  console.log('Verified HAMBAK event:', event.event_type, event.request_id);
  return res.status(200).json({ received: true });
});`;

export const WEBHOOK_SAMPLE_PAYLOAD = {
  event_id: 'evt_0123456789abcdef',
  event_type: 'transaction.completed',
  environment: 'sandbox',
  request_id: 'preq_0123456789abcdef',
  timestamp: '2026-12-27T12:04:11+00:00',
  data: {
    reference: 'preq_0123456789abcdef',
    endpoint_key: 'public.telecom.airtime',
    status: 'sandbox_simulated',
    environment: 'sandbox',
    charged_amount_ngn: 0,
    sandbox_simulated: true,
  },
};

export function buildCurlExample(ep: EndpointDoc, baseUrl: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const path = ep.path.replace(':reference', 'preq_0123456789abcdef') + (ep.queryExample || '');
  const url = `${cleanBase}${path}`;

  if (ep.method === 'GET' && !ep.authRequired) {
    return `curl -s "${url}"`;
  }
  if (ep.method === 'GET') {
    return `curl -s "${url}" \\\n  -H "X-Api-Key: ${PLACEHOLDER_SANDBOX_KEY}"`;
  }
  const bodyStr = JSON.stringify(ep.requestExample || {}, null, 2);
  return `curl -X POST "${url}" \\\n  -H "X-Api-Key: ${PLACEHOLDER_SANDBOX_KEY}" \\\n  -H "Content-Type: application/json" \\\n  -H "Idempotency-Key: idem_${ep.endpointKey.replace(/[^a-z0-9]/gi, '_')}_001" \\\n  -d '${bodyStr}'`;
}

export function buildPhpFullExample(baseUrl: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return `<?php
// Example: Purchase MTN airtime in Sandbox and then check receipt
$baseUrl        = '${cleanBase}';
$apiKey         = getenv('HAMBAK_API_KEY') ?: '${PLACEHOLDER_SANDBOX_KEY}';
$idempotencyKey = 'airtime_' . bin2hex(random_bytes(8));

$payload = json_encode([
    'network'    => 'MTN',
    'phone'      => '08012345678',
    'amount_ngn' => 200,
]);

$ch = curl_init($baseUrl . '/api/v1/public/telecom/airtime');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => [
        'Content-Type: application/json',
        'X-Api-Key: ' . $apiKey,
        'Idempotency-Key: ' . $idempotencyKey,
    ],
    CURLOPT_POSTFIELDS     => $payload,
]);

$raw    = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

$data = json_decode((string)$raw, true);
if ($status !== 200 || empty($data['success'])) {
    error_log('HAMBAK API error: ' . ($data['code'] ?? 'HTTP_' . $status));
    exit(1);
}

$requestId = $data['request_id'];

// Optional: fetch structured receipt JSON
$receiptCh = curl_init($baseUrl . '/api/v1/public/transactions/' . rawurlencode($requestId) . '/receipt');
curl_setopt_array($receiptCh, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER     => ['X-Api-Key: ' . $apiKey],
]);
$receipt = json_decode((string)curl_exec($receiptCh), true);
curl_close($receiptCh);

print_r($receipt);`;
}

export function buildJsFullExample(baseUrl: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return `// Example: Node.js 18+ fetch — Airtime purchase + Status & Receipt lookup
const BASE_URL = '${cleanBase}';
const API_KEY = process.env.HAMBAK_API_KEY || '${PLACEHOLDER_SANDBOX_KEY}';

async function runExample() {
  const idempotencyKey = \`airtime_\${Date.now()}_\${Math.random().toString(36).slice(2, 10)}\`;

  const response = await fetch(\`\${BASE_URL}/api/v1/public/telecom/airtime\`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': API_KEY,
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({
      network: 'MTN',
      phone: '08012345678',
      amount_ngn: 200,
    }),
  });

  const result = await response.json();
  if (!response.ok || !result.success) {
    throw new Error(\`HAMBAK API Error [\${result.code}]: \${result.message}\`);
  }

  // Always check whether the response was simulated
  console.log('Status:', result.status, 'Request ID:', result.request_id);

  // Retrieve structured receipt JSON
  const receiptRes = await fetch(
    \`\${BASE_URL}/api/v1/public/transactions/\${encodeURIComponent(result.request_id)}/receipt\`,
    { headers: { 'X-Api-Key': API_KEY } }
  );
  const receipt = await receiptRes.json();
  console.log('Receipt:', receipt.receipt);
}

runExample().catch(console.error);`;
}

export function buildCurlQuickstart(baseUrl: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return `# Step 1: Check gateway availability (no API key needed)
curl -s "${cleanBase}/api/v1/public/health"

# Step 2: Check your account quota and scopes
curl -s "${cleanBase}/api/v1/public/account" \\
  -H "X-Api-Key: ${PLACEHOLDER_SANDBOX_KEY}"

# Step 3: Execute a safe sandbox airtime request (0 NGN charged)
curl -X POST "${cleanBase}/api/v1/public/telecom/airtime" \\
  -H "X-Api-Key: ${PLACEHOLDER_SANDBOX_KEY}" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: first_test_001" \\
  -d '{"network":"MTN","phone":"08012345678","amount_ngn":200}'`;
}

export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateManualMarkdown(baseUrl: string, gateStatus: GateStatus): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const lines: string[] = [];

  lines.push('# HAMBAK TECH Public Developer API — Technical Manual');
  lines.push('');
  lines.push(`**API Version:** v1 (\`1.2.0\` OpenAPI \`3.1.0\`)  `);
  lines.push(`**Base URL:** \`${cleanBase}\`  `);
  lines.push(`**Gateway Posture:** ${gateStatus.customer_api_access_enabled ? 'Enabled' : 'Pre-Launch (Disabled by CEO Gate)'}  `);
  lines.push(`**Live Wallet Billing:** ${gateStatus.live_wallet_billing_enabled ? 'Enabled' : 'Locked (Sandbox Only)'}  `);
  lines.push(`**Published Endpoints:** ${ENDPOINTS.length} genuinely implemented endpoints`);
  lines.push('');
  lines.push('---');
  lines.push('');

  lines.push('## 1. API Introduction and Overview');
  lines.push('The HAMBAK TECH Public API Gateway lets approved developer applications integrate Nigerian telecom airtime and data bundles, cable TV subscriptions, electricity utility bills, WAEC/NECO/JAMB exam PINs, masked NIN/BVN verification, printing catalogue discovery, transaction status/receipts, separate developer pricing, and HMAC-SHA256 webhooks.');
  lines.push('');

  lines.push('## 2. Authentication and API Key Usage');
  lines.push(`- **Recommended header:** \`X-Api-Key: ${PLACEHOLDER_SANDBOX_KEY}\``);
  lines.push(`- **Alternative header:** \`Authorization: Bearer ${PLACEHOLDER_SANDBOX_KEY}\``);
  lines.push('- **Key prefixes:** `hbk_test_*` (sandbox only, zero wallet charges) and `hbk_live_*` (production only, requires CEO approval).');
  lines.push('- Human user login JWTs are strictly rejected on `/api/v1/public/*`.');
  lines.push('- Never commit API keys to source control or embed them in browser/mobile client code.');
  lines.push('');

  lines.push('## 3. Getting Started — First API Request');
  lines.push('```bash');
  lines.push(buildCurlQuickstart(cleanBase));
  lines.push('```');
  lines.push('');

  lines.push('## 4. Base URL and API Version');
  lines.push(`All endpoints are served under \`${cleanBase}/api/v1/public\`. Only JSON payloads (\`Content-Type: application/json\`) are accepted for POST requests.`);
  lines.push('');

  lines.push('## 5. General Request and Response Format');
  lines.push('- Every response includes the `X-Request-Id` header and a matching `request_id` (`preq_*`) field.');
  lines.push('- Mutating POST requests require an `Idempotency-Key` header (max 120 chars; optional `body.idempotency_key` fallback).');
  lines.push('- Responses omit internal provider names, wholesale costs, and failover routing flags.');
  lines.push('');

  lines.push('## 6. Endpoint Guide');
  for (const ep of ENDPOINTS) {
    lines.push(`- **${ep.method} \`${ep.path}\`** — ${ep.name} (\`${ep.scope}\`, ${ep.statusLabel}, ${ep.rateLimitRpm} rpm)`);
  }
  lines.push('');

  lines.push('## 7. Individual Service Documentation');
  lines.push('');
  for (const ep of ENDPOINTS) {
    lines.push(`### ${ep.name}`);
    lines.push(`**${ep.method} \`${cleanBase}${ep.path}\`**  `);
    lines.push(`Status: ${ep.statusLabel} · Scope: \`${ep.scope}\` · Rate limit: ${ep.rateLimitRpm} rpm · Max payload: ${ep.maxPayloadBytes} bytes`);
    lines.push('');
    lines.push(ep.description);
    lines.push('');
    if (ep.fields.length > 0) {
      lines.push('**Parameters:**');
      for (const f of ep.fields) {
        const req = f.required ? 'required' : 'optional';
        const acc = f.acceptedValues ? ` Accepted: \`${f.acceptedValues}\`.` : '';
        lines.push(`- \`${f.name}\` (${f.location}, ${f.type}, **${req}**): ${f.description} Validation: ${f.validationRule}${acc}`);
      }
      lines.push('');
    }
    if (ep.requestExample) {
      lines.push('**JSON Request Example:**');
      lines.push('```json');
      lines.push(JSON.stringify(ep.requestExample, null, 2));
      lines.push('```');
      lines.push('');
    }
    lines.push('**JSON Success Response (Sandbox):**');
    lines.push('```json');
    lines.push(JSON.stringify(ep.sandboxSuccessExample, null, 2));
    lines.push('```');
    lines.push('');
    if (ep.liveSuccessExample) {
      lines.push('**JSON Success Response (Live Format):**');
      lines.push('```json');
      lines.push(JSON.stringify(ep.liveSuccessExample, null, 2));
      lines.push('```');
      lines.push('');
    }
    lines.push(`**Pending Behavior:** ${ep.pendingNote}  `);
    lines.push(`**Processing Method:** ${ep.processingMethod}  `);
    lines.push(`**Billing & Refunds:** ${ep.billingBehavior}  `);
    lines.push(`**Status Checking:** ${ep.statusCheckingNote}  `);
    lines.push(`**Result Fields:** ${ep.resultFieldsNote}`);
    lines.push('');
    lines.push('**JSON Failed Response Example:**');
    lines.push('```json');
    lines.push(JSON.stringify(ep.failedExample, null, 2));
    lines.push('```');
    lines.push(`Error codes: ${ep.errorCodes.map(c => `\`${c}\``).join(', ')}`);
    lines.push('');
    lines.push('**cURL Example:**');
    lines.push('```bash');
    lines.push(buildCurlExample(ep, cleanBase));
    lines.push('```');
    lines.push('');
    lines.push('---');
    lines.push('');
  }

  lines.push('## 8. JSON Request Examples');
  lines.push('See Section 7 for the exact JSON request body of every POST endpoint. All POST calls also require the `Idempotency-Key` header.');
  lines.push('');

  lines.push('## 9. JSON Success Responses');
  lines.push('Always inspect `environment` (`sandbox` | `production`), `billing_mode` (`sandbox_dry_run` | `live_wallet`), and `sandbox_simulated` (boolean) before treating a response as live fulfillment.');
  lines.push('');

  lines.push('## 10. JSON Pending Responses');
  lines.push('HAMBAK Public API endpoints currently execute synchronously against configured adapters (or sandbox simulation). There is no manual ticketed `pending: true` workflow exposed on `/api/v1/public/*` at this time. For uncertain network timeouts, retry with the same `Idempotency-Key` or check `GET /api/v1/public/transactions/:reference`.');
  lines.push('');

  lines.push('## 11. JSON Failed Responses and Error Codes');
  for (const err of ERROR_CODES) {
    lines.push(`- **\`${err.httpStatus} ${err.code}\`** (${err.category}): ${err.meaning} Action: ${err.action}`);
  }
  lines.push('');

  lines.push('## 12. Transaction Status Checking');
  lines.push(`- Status: \`GET ${cleanBase}/api/v1/public/transactions/:reference\``);
  lines.push(`- Structured Receipt JSON: \`GET ${cleanBase}/api/v1/public/transactions/:reference/receipt\``);
  lines.push('Pass either `request_id` (`preq_*`) or your original `Idempotency-Key`.');
  lines.push('');

  lines.push('## 13. Webhook Integration');
  lines.push('Signature header: `X-Hambak-Signature: t=<unix_ts>,v1=<hmac_sha256(secret, ts + "." + raw_body)>`');
  lines.push('Additional headers: `X-Hambak-Event`, `X-Hambak-Event-Id`, `X-Hambak-Idempotency-Key`.');
  lines.push('Valid events: ' + WEBHOOK_EVENTS.map(e => `\`${e.name}\``).join(', '));
  lines.push('Retry schedule: up to 5 attempts (immediate, 30s, 120s, 600s, 3600s), then `dead_letter`.');
  lines.push('');
  lines.push('```php');
  lines.push(WEBHOOK_PHP_VERIFY);
  lines.push('```');
  lines.push('');
  lines.push('```javascript');
  lines.push(WEBHOOK_JS_VERIFY);
  lines.push('```');
  lines.push('');

  lines.push('## 14. Pricing and Available Services');
  lines.push('Query `GET /api/v1/public/pricing` for CEO-approved developer API pricing (separate from retail pricing). Items priced below wholesale cost are blocked automatically (`PLAN_LOSS_PROTECTED`).');
  lines.push('');

  lines.push('## 15. Rate Limits and Security');
  lines.push('- Per-key RPM enforced (`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`).');
  lines.push('- Daily/monthly request quotas and monthly NGN spend cap per account.');
  lines.push('- Payload limits: 8 KB (health/status/receipt), 16 KB (catalogue/account), 32 KB (POST transactions).');
  lines.push('- Optional IP allowlist (exact IP or CIDR), 15-minute abuse lockout after 5 invalid auth attempts, HTTPS-only SSRF-protected webhooks, and permanent Runware standalone resale block.');
  lines.push('');

  lines.push('## 16. Wallet, Billing and Transaction References');
  lines.push('- Live debits use the authoritative HAMBAK wallet ledger with reference `PUBAPI-*`.');
  lines.push('- Confirmed post-debit fulfillment failures automatically refund (`REFUND_PUBAPI-*`).');
  lines.push('- Reuse `Idempotency-Key` only for exact retries; mismatched payloads return `409 IDEMPOTENCY_CONFLICT`.');
  lines.push('');

  lines.push('## 17. PHP, JavaScript and cURL Examples');
  lines.push('```php');
  lines.push(buildPhpFullExample(cleanBase));
  lines.push('```');
  lines.push('');
  lines.push('```javascript');
  lines.push(buildJsFullExample(cleanBase));
  lines.push('```');
  lines.push('');

  lines.push('## 18. Frequently Asked Questions');
  for (const faq of FAQ_ITEMS) {
    lines.push(`### ${faq.q}`);
    lines.push(faq.a);
    lines.push('');
  }

  return lines.join('\n');
}

export function generateManualHtml(baseUrl: string, gateStatus: GateStatus): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const e = escapeHtml;

  const tocLinks = [
    ...MANUAL_SECTIONS.slice(0, 6).map(s => `<li><a href="#${e(s.id)}">${e(s.number)}. ${e(s.title)}</a></li>`),
    `<li class="toc-group">Endpoints (${ENDPOINTS.length})</li>`,
    ...ENDPOINTS.map(ep => `<li><a href="#${e(ep.id)}"><span class="m-${ep.method.toLowerCase()}">${e(ep.method)}</span> ${e(ep.path.replace('/api/v1/public', ''))}</a></li>`),
    `<li class="toc-group">Reference</li>`,
    ...MANUAL_SECTIONS.slice(7).map(s => `<li><a href="#${e(s.id)}">${e(s.number)}. ${e(s.title)}</a></li>`),
  ].join('\n');

  const endpointSections = ENDPOINTS.map(ep => {
    const fieldsHtml = ep.fields.length
      ? `<dl class="params">${ep.fields
          .map(
            f => `<div class="param-row">
              <dt><code>${e(f.name)}</code> <span class="${f.required ? 'req' : 'opt'}">${f.required ? 'required' : 'optional'}</span> <span class="meta">${e(f.location)} · ${e(f.type)}</span></dt>
              <dd>${e(f.description)}<div class="meta">Validation: ${e(f.validationRule)}${f.acceptedValues ? ` · Accepted: <code>${e(f.acceptedValues)}</code>` : ''}</div></dd>
            </div>`
          )
          .join('')}</dl>`
      : `<p class="meta">This endpoint accepts no request parameters.</p>`;

    return `<article id="${e(ep.id)}" class="endpoint">
      <h3>${e(ep.name)}</h3>
      <div class="ep-line"><span class="m-${ep.method.toLowerCase()}">${e(ep.method)}</span> <code>${e(cleanBase + ep.path)}</code></div>
      <p class="meta">Status: ${e(ep.statusLabel)} · Scope: <code>${e(ep.scope)}</code> · ${ep.rateLimitRpm} rpm · Max payload: ${ep.maxPayloadBytes} bytes</p>
      <p>${e(ep.description)}</p>
      <h4>Parameters</h4>
      ${fieldsHtml}
      ${ep.requestExample ? `<h4>JSON Request Example</h4><pre><code>${e(JSON.stringify(ep.requestExample, null, 2))}</code></pre>` : ''}
      <h4>JSON Success Response (Sandbox)</h4>
      <pre><code>${e(JSON.stringify(ep.sandboxSuccessExample, null, 2))}</code></pre>
      ${ep.liveSuccessExample ? `<h4>JSON Success Response (Live Format)</h4><pre><code>${e(JSON.stringify(ep.liveSuccessExample, null, 2))}</code></pre>` : ''}
      <p><strong>Pending note:</strong> ${e(ep.pendingNote)}</p>
      <p><strong>Processing method:</strong> ${e(ep.processingMethod)}</p>
      <p><strong>Billing &amp; refunds:</strong> ${e(ep.billingBehavior)}</p>
      <p><strong>Status checking:</strong> ${e(ep.statusCheckingNote)}</p>
      <p><strong>Result fields:</strong> ${e(ep.resultFieldsNote)}</p>
      <h4>JSON Failed Response Example</h4>
      <pre><code>${e(JSON.stringify(ep.failedExample, null, 2))}</code></pre>
      <p class="meta">Error codes: ${ep.errorCodes.map(c => `<code>${e(c)}</code>`).join(', ')}</p>
      <h4>cURL Example</h4>
      <pre><code>${e(buildCurlExample(ep, cleanBase))}</code></pre>
    </article>`;
  }).join('\n');

  const errorsHtml = ERROR_CODES.map(
    err => `<div class="err-row"><strong><code>${err.httpStatus} ${e(err.code)}</code></strong> <span class="meta">${e(err.category)}</span><div>${e(err.meaning)} <span class="meta">Action: ${e(err.action)}</span></div></div>`
  ).join('\n');

  const faqsHtml = FAQ_ITEMS.map(
    f => `<div class="faq-item"><h3>${e(f.q)}</h3><p>${e(f.a)}</p></div>`
  ).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>HAMBAK TECH Public Developer API — Technical Manual</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #ffffff; line-height: 1.65; }
  .layout { display: grid; grid-template-columns: 270px minmax(0, 1fr); min-height: 100vh; }
  nav { position: sticky; top: 0; height: 100vh; overflow-y: auto; border-right: 1px solid #e2e8f0; padding: 24px 18px; background: #f8fafc; font-size: 13px; }
  nav .brand { font-weight: 700; font-size: 14px; color: #0f172a; margin-bottom: 4px; }
  nav .sub { color: #64748b; font-size: 12px; margin-bottom: 16px; }
  nav ul { list-style: none; padding: 0; margin: 0; }
  nav li { margin: 4px 0; }
  nav li.toc-group { margin-top: 14px; font-weight: 600; font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.04em; }
  nav a { color: #334155; text-decoration: none; display: block; padding: 3px 6px; border-radius: 6px; }
  nav a:hover { background: #e2e8f0; color: #0f172a; }
  main { max-width: 860px; padding: 40px 44px 80px; }
  h1 { font-size: 28px; line-height: 1.25; margin: 0 0 8px; }
  h2 { font-size: 20px; margin: 40px 0 12px; padding-top: 24px; border-top: 1px solid #e2e8f0; }
  h3 { font-size: 16px; margin: 20px 0 6px; }
  h4 { font-size: 13px; margin: 16px 0 6px; color: #334155; }
  p { margin: 0 0 12px; font-size: 14px; color: #334155; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12.5px; background: #f1f5f9; padding: 1px 5px; border-radius: 4px; }
  pre { background: #0f172a; color: #f1f5f9; padding: 14px 16px; border-radius: 10px; overflow-x: auto; font-size: 12px; line-height: 1.55; margin: 8px 0 16px; }
  pre code { background: transparent; padding: 0; color: inherit; }
  .meta { font-size: 12.5px; color: #64748b; }
  .ep-line { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; margin: 4px 0 6px; }
  .m-get { color: #1d4ed8; font-weight: 700; margin-right: 6px; }
  .m-post { color: #047857; font-weight: 700; margin-right: 6px; }
  .endpoint { padding: 20px 0; border-bottom: 1px solid #e2e8f0; }
  .params { margin: 8px 0 14px; border-top: 1px solid #e2e8f0; }
  .param-row { padding: 10px 0; border-bottom: 1px solid #f1f5f9; }
  .param-row dt { font-size: 13.5px; margin-bottom: 2px; }
  .param-row dd { margin: 0; font-size: 13px; color: #334155; }
  .req { color: #b91c1c; font-weight: 600; font-size: 12px; margin-left: 6px; }
  .opt { color: #64748b; font-size: 12px; margin-left: 6px; }
  .err-row { padding: 10px 0; border-bottom: 1px solid #f1f5f9; font-size: 13px; }
  .faq-item { padding: 10px 0; border-bottom: 1px solid #f1f5f9; }
  @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } nav { position: static; height: auto; border-right: none; border-bottom: 1px solid #e2e8f0; } main { padding: 24px 18px 60px; } }
  @media print { nav { display: none; } .layout { display: block; } main { max-width: 100%; padding: 0; } pre { white-space: pre-wrap; word-break: break-word; } }
</style>
</head>
<body>
<div class="layout">
  <nav>
    <div class="brand">HAMBAK TECH API</div>
    <div class="sub">Technical Manual · OpenAPI 3.1.0</div>
    <ul>${tocLinks}</ul>
  </nav>
  <main>
    <h1>HAMBAK TECH Public Developer API</h1>
    <p class="meta">Version 1.2.0 · OpenAPI 3.1.0 · Base URL: <code>${e(cleanBase)}</code> · ${ENDPOINTS.length} endpoints · Gateway: ${gateStatus.customer_api_access_enabled ? 'Enabled' : 'Pre-Launch (CEO Gate)'} · Live Billing: ${gateStatus.live_wallet_billing_enabled ? 'Enabled' : 'Locked (Sandbox Only)'}</p>

    <h2 id="sec-1-overview">1. API Introduction and Overview</h2>
    <p>This manual documents the genuinely implemented external endpoints under <code>/api/v1/public/*</code>. Applications authenticate with environment-isolated API keys to query approved catalogues and developer pricing, execute telecom, bills, exam PIN, and masked NIN/BVN verification transactions, check transaction receipts, and verify signed webhooks.</p>

    <h2 id="sec-2-auth">2. Authentication and API Key Usage</h2>
    <p>Send your API key via <code>X-Api-Key: ${e(PLACEHOLDER_SANDBOX_KEY)}</code> (recommended) or <code>Authorization: Bearer ${e(PLACEHOLDER_SANDBOX_KEY)}</code>. Keys starting with <code>hbk_test_</code> are isolated to sandbox simulation; keys starting with <code>hbk_live_</code> target production and require CEO approval. Human login JWTs are strictly rejected.</p>

    <h2 id="sec-3-quickstart">3. Getting Started — First API Request</h2>
    <pre><code>${e(buildCurlQuickstart(cleanBase))}</code></pre>

    <h2 id="sec-4-base-url">4. Base URL and API Version</h2>
    <p>Production &amp; Sandbox gateway base URL: <code>${e(cleanBase)}</code>. Current API version: <code>v1</code> (<code>/api/v1/public/*</code>). OpenAPI specification version: <code>3.1.0</code>.</p>

    <h2 id="sec-5-format">5. General Request and Response Format</h2>
    <p>POST requests must send <code>Content-Type: application/json</code> and a unique <code>Idempotency-Key</code> header (max 120 chars). Every response returns <code>X-Request-Id</code> and a JSON body with <code>success</code>, <code>request_id</code>, and structured fields. Internal provider names and wholesale costs are never disclosed.</p>

    <h2 id="sec-6-endpoint-guide">6. Endpoint Guide</h2>
    ${ENDPOINTS.map(ep => `<div class="err-row"><span class="m-${ep.method.toLowerCase()}">${e(ep.method)}</span> <code>${e(ep.path)}</code> — ${e(ep.name)} <span class="meta">· ${e(ep.scope)} · ${e(ep.statusLabel)}</span></div>`).join('\n')}

    <h2 id="sec-7-services">7. Individual Service Documentation</h2>
    ${endpointSections}

    <h2 id="sec-8-request-examples">8. JSON Request Examples</h2>
    <p>Complete JSON request payloads for all 7 transactional POST endpoints appear inside Section 7 above. Use placeholders only in test environments and replace values with verified inputs from catalogue endpoints.</p>

    <h2 id="sec-9-success-responses">9. JSON Success Responses</h2>
    <p>Always verify <code>environment</code>, <code>billing_mode</code>, and <code>sandbox_simulated</code> before acting on a 200 OK response.</p>

    <h2 id="sec-10-pending-responses">10. JSON Pending Responses</h2>
    <p>HAMBAK's current Public API endpoints run synchronously rather than creating manual ticketed pending queues. Handle <code>200</code>, <code>502</code>, and <code>503</code> directly, and retry uncertain network timeouts using the exact same <code>Idempotency-Key</code>.</p>

    <h2 id="sec-11-errors">11. JSON Failed Responses and Error Codes</h2>
    ${errorsHtml}

    <h2 id="sec-12-status">12. Transaction Status Checking</h2>
    <p>Poll any transaction owned by your account using <code>GET ${e(cleanBase)}/api/v1/public/transactions/:reference</code> or fetch its formatted receipt JSON at <code>GET ${e(cleanBase)}/api/v1/public/transactions/:reference/receipt</code>.</p>

    <h2 id="sec-13-webhooks">13. Webhook Integration</h2>
    <p>Every delivery is signed via <code>X-Hambak-Signature: t=&lt;unix_ts&gt;,v1=&lt;hmac_sha256(secret, ts + "." + raw_body)&gt;</code>. Additional headers: <code>X-Hambak-Event</code>, <code>X-Hambak-Event-Id</code>, <code>X-Hambak-Idempotency-Key</code>. Valid events: ${WEBHOOK_EVENTS.map(ev => `<code>${e(ev.name)}</code>`).join(', ')}. Failed deliveries retry up to 5 attempts (immediate, 30s, 120s, 600s, 3600s) before moving to <code>dead_letter</code>.</p>
    <h4>Sample Webhook Payload</h4>
    <pre><code>${e(JSON.stringify(WEBHOOK_SAMPLE_PAYLOAD, null, 2))}</code></pre>
    <h4>PHP Signature Verification</h4>
    <pre><code>${e(WEBHOOK_PHP_VERIFY)}</code></pre>
    <h4>Node.js Signature Verification</h4>
    <pre><code>${e(WEBHOOK_JS_VERIFY)}</code></pre>

    <h2 id="sec-14-pricing">14. Pricing and Available Services</h2>
    <p>Use <code>GET ${e(cleanBase)}/api/v1/public/pricing</code> to inspect CEO-approved developer API pricing in NGN. Developer pricing is maintained separately from retail customer prices, and below-cost plans are blocked automatically.</p>

    <h2 id="sec-15-security">15. Rate Limits and Security</h2>
    <p>Per-key RPM limits return <code>X-RateLimit-Limit</code>, <code>X-RateLimit-Remaining</code>, and <code>X-RateLimit-Reset</code>. Payload sizes are capped (8 KB / 16 KB / 32 KB). Optional IP CIDR allowlists, 15-minute auth abuse lockouts after 5 invalid attempts, HTTPS-only SSRF-protected webhooks, and permanent standalone Runware resale blocks are enforced server-side.</p>

    <h2 id="sec-16-billing">16. Wallet, Billing and Transaction References</h2>
    <p>Live debits execute exclusively against the authoritative HAMBAK wallet ledger (<code>PUBAPI-*</code>). Confirmed post-debit fulfillment failures automatically credit a full refund (<code>REFUND_PUBAPI-*</code>). Monthly NGN spend caps are checked before every debit.</p>

    <h2 id="sec-17-code-samples">17. PHP, JavaScript and cURL Examples</h2>
    <h4>PHP</h4>
    <pre><code>${e(buildPhpFullExample(cleanBase))}</code></pre>
    <h4>JavaScript (fetch)</h4>
    <pre><code>${e(buildJsFullExample(cleanBase))}</code></pre>

    <h2 id="sec-18-faq">18. Frequently Asked Questions</h2>
    ${faqsHtml}
  </main>
</div>
</body>
</html>`;
}

export function buildDownloadableOpenApiSpec(
  baseUrl: string,
  gateStatus: GateStatus,
  liveSpec?: Record<string, any> | null
): Record<string, any> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  if (liveSpec && liveSpec.openapi === '3.1.0' && liveSpec.paths && Object.keys(liveSpec.paths).length > 0) {
    // Ensure {reference} OpenAPI path templating even if served by an older backend snapshot
    const normalizedPaths: Record<string, any> = {};
    for (const [k, v] of Object.entries(liveSpec.paths)) {
      normalizedPaths[k.replace(':reference', '{reference}')] = v;
    }
    return {
      ...liveSpec,
      servers: [
        { url: cleanBase, description: 'Current Gateway (Sandbox / Production isolated by hbk_test_* vs hbk_live_*)' },
        { url: '/', description: 'Relative Origin' },
      ],
      paths: normalizedPaths,
    };
  }

  const paths: Record<string, Record<string, unknown>> = {};
  for (const ep of ENDPOINTS) {
    const parameters: Array<Record<string, unknown>> = [];
    for (const f of ep.fields) {
      if (f.location === 'body') continue;
      parameters.push({
        name: f.name,
        in: f.location,
        required: f.required,
        description: f.description,
        schema: { type: f.type === 'integer' ? 'integer' : 'string' },
      });
    }
    const op: Record<string, unknown> = {
      operationId: ep.endpointKey.replace(/\./g, '_'),
      summary: ep.summary,
      description: ep.description,
      tags: [ep.category],
      'x-endpoint-key': ep.endpointKey,
      'x-route-pattern': ep.path,
      'x-required-scope': ep.scope,
      'x-requires-wallet-billing': ep.requiresWalletBilling,
      'x-sandbox-supported': true,
      'x-production-supported': ep.availability === 'sandbox_and_production',
      'x-rate-limit-rpm': ep.rateLimitRpm,
      'x-max-payload-bytes': ep.maxPayloadBytes,
      security: ep.authRequired ? [{ ApiKeyHeader: [] }, { BearerApiKey: [] }] : [],
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(ep.method === 'POST'
        ? {
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  example: ep.requestExample || {},
                  schema: {
                    type: 'object',
                    required: ep.fields.filter(f => f.location === 'body' && f.required).map(f => f.name),
                    properties: Object.fromEntries(
                      ep.fields
                        .filter(f => f.location === 'body')
                        .map(f => [
                          f.name,
                          {
                            type: f.type,
                            description: `${f.description} (${f.validationRule})`,
                          },
                        ])
                    ),
                  },
                },
              },
            },
          }
        : {}),
      responses: {
        '200': {
          description: 'Successful response with X-Request-Id header.',
          content: {
            'application/json': {
              example: ep.sandboxSuccessExample,
              schema: { type: 'object' },
            },
          },
        },
        ...(ep.authRequired
          ? {
              '401': {
                description: 'Missing, invalid, revoked, or expired hbk_* API key.',
                content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
              },
              '403': {
                description: 'Gateway disabled, missing scope, IP blocked, or live billing locked.',
                content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
              },
              '422': {
                description: 'Validation error or missing Idempotency-Key.',
                content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
              },
              '429': {
                description: 'Rate limit, quota, spend cap, or abuse lockout exceeded.',
                content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
              },
            }
          : {}),
      },
    };
    paths[ep.openApiPath] = {
      ...(paths[ep.openApiPath] || {}),
      [ep.method.toLowerCase()]: op,
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'HAMBAK TECH Public API Gateway',
      version: '1.2.0',
      description: 'Official consumer API specification documenting all 16 implemented endpoints, separate developer pricing, transaction receipts, and HMAC-SHA256 webhooks.',
    },
    'x-governance': {
      gateway_enabled: gateStatus.customer_api_access_enabled,
      live_billing_enabled: gateStatus.live_wallet_billing_enabled,
      runware_standalone_blocked: gateStatus.runware_standalone_api_blocked,
    },
    servers: [{ url: cleanBase, description: 'Gateway Base URL' }],
    components: {
      securitySchemes: {
        ApiKeyHeader: { type: 'apiKey', in: 'header', name: 'X-Api-Key' },
        BearerApiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'hbk_*' },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          required: ['success', 'status', 'code', 'message', 'request_id', 'timestamp'],
          properties: {
            success: { type: 'boolean', const: false },
            status: { type: 'string', const: 'error' },
            code: { type: 'string' },
            message: { type: 'string' },
            request_id: { type: 'string' },
            timestamp: { type: 'string', format: 'date-time' },
          },
        },
        WebhookEvent: {
          type: 'object',
          properties: {
            event_id: { type: 'string' },
            event_type: { type: 'string', enum: WEBHOOK_EVENTS.map(e => e.name) },
            environment: { type: 'string', enum: ['sandbox', 'production'] },
            request_id: { type: 'string' },
            timestamp: { type: 'string', format: 'date-time' },
            data: { type: 'object' },
          },
        },
      },
    },
    paths,
  };
}
