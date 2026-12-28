<?php

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\SchemaSync;

/**
 * HACOS Phase R — Customer Developer Portal & OpenAPI 3.1 Specification Service.
 * Strictly isolated to authenticated customers managing THEIR OWN sandbox apps,
 * keys, usage analytics, OpenAPI docs, and doc feedback.
 * Never exposes provider secrets, internal admin routes, or live wallet charges.
 */
final class HacosDevPortalService
{
    public const TERMS_VERSION = '2026-12-v1';

    private const VALID_SANDBOX_SCOPES = [
        'public:read',
        'catalog:read',
        'account:read',
        'telecom:read',
        'telecom:write',
        'bills:read',
        'bills:write',
        'education:write',
        'identity:verify',
        'printing:read',
    ];

    /**
     * Generates an authoritative OpenAPI 3.1 document dynamically from Phase Q's
     * `hacos_public_api_endpoints` catalogue (zero hardcoded drift, zero Runware resale endpoints).
     *
     * @return array<string, mixed>
     */
    public static function buildOpenApiSpec(Database $db): array
    {
        SchemaSync::syncHacosPhaseQPublicApiSchema($db);
        $gate = $db->fetchOne('SELECT * FROM `hacos_commercial_authorizations` WHERE `policy_key` = ? LIMIT 1', ['commercial_api_gate']);
        $rows = $db->fetchAll(
            'SELECT * FROM `hacos_public_api_endpoints` WHERE `is_runware_derived` = 0 ORDER BY `service_category` ASC, `path_pattern` ASC'
        );

        $errorRef = ['$ref' => '#/components/schemas/ErrorResponse'];
        $errorResponses = static function (array $codes) use ($errorRef): array {
            $map = [];
            foreach ($codes as $code => $desc) {
                $map[(string)$code] = [
                    'description' => $desc,
                    'content' => ['application/json' => ['schema' => $errorRef]],
                ];
            }
            return $map;
        };

        $paths = [];
        foreach ($rows as $row) {
            $method = strtolower((string)($row['http_method'] ?? 'get'));
            $rawPath = (string)($row['path_pattern'] ?? '');
            if ($rawPath === '') {
                continue;
            }
            $endpointKey = (string)$row['endpoint_key'];
            $openApiPath = str_replace(':reference', '{reference}', $rawPath);

            $responses = array_merge(
                [
                    '200' => [
                        'description' => 'Successful response with X-Request-Id correlation header.',
                        'content' => [
                            'application/json' => [
                                'schema' => self::responseSchemaForEndpoint($endpointKey),
                            ],
                        ],
                    ],
                ],
                $errorResponses([
                    401 => 'Missing, invalid, revoked, or expired hbk_* API key.',
                    403 => 'Gateway disabled by CEO gate, missing scope, IP blocked, environment mismatch, or live billing disabled.',
                    413 => 'Request payload exceeded max_payload_bytes.',
                    422 => 'Validation error, missing Idempotency-Key on POST, or pricing safeguard rejection.',
                    429 => 'Rate limit, daily/monthly quota, spend cap, or abuse lockout exceeded.',
                ])
            );
            if ($rawPath === '/api/v1/public/health') {
                $responses = [
                    '200' => [
                        'description' => 'Gateway health and coarse commercialization gate posture.',
                        'content' => ['application/json' => ['schema' => self::responseSchemaForEndpoint($endpointKey)]],
                    ],
                ];
            } elseif ($rawPath === '/api/v1/public/transactions/:reference') {
                $responses['404'] = [
                    'description' => 'Transaction not found for this API account.',
                    'content' => ['application/json' => ['schema' => $errorRef]],
                ];
            } elseif ($method === 'post') {
                $responses['409'] = [
                    'description' => 'Idempotency-Key was previously used with a different endpoint or payload.',
                    'content' => ['application/json' => ['schema' => $errorRef]],
                ];
                $responses['502'] = [
                    'description' => 'Fulfillment failed. Live wallet charges are automatically refunded when debited.',
                    'content' => ['application/json' => ['schema' => $errorRef]],
                ];
                $responses['503'] = [
                    'description' => 'Live outbound fulfillment route is not enabled or currently unavailable.',
                    'content' => ['application/json' => ['schema' => $errorRef]],
                ];
            }

            $op = [
                'operationId' => str_replace('.', '_', $endpointKey),
                'summary' => (string)$row['summary'],
                'description' => (string)($row['description'] ?? $row['summary']),
                'tags' => [ucfirst((string)$row['service_category'])],
                'x-endpoint-key' => $endpointKey,
                'x-route-pattern' => $rawPath,
                'x-required-scope' => (string)$row['required_scope'],
                'x-enabled' => ((int)($row['is_enabled'] ?? 0)) === 1,
                'x-requires-wallet-billing' => ((int)($row['requires_wallet_billing'] ?? 0)) === 1,
                'x-sandbox-supported' => ((int)($row['sandbox_supported'] ?? 1)) === 1,
                'x-production-supported' => ((int)($row['production_supported'] ?? 0)) === 1,
                'x-rate-limit-rpm' => (int)($row['rate_limit_rpm'] ?? 30),
                'x-max-payload-bytes' => (int)($row['max_payload_bytes'] ?? 65536),
                'x-processing-mode' => $method === 'post' ? 'synchronous_adapter' : 'instant_read',
                'security' => $rawPath === '/api/v1/public/health'
                    ? []
                    : [['ApiKeyHeader' => []], ['BearerApiKey' => []]],
                'responses' => $responses,
            ];

            if ($method === 'post') {
                $op['parameters'] = [[
                    'name' => 'Idempotency-Key',
                    'in' => 'header',
                    'required' => true,
                    'schema' => ['type' => 'string', 'minLength' => 1, 'maxLength' => 120],
                    'description' => 'Unique client-generated key (max 120 chars) for safe retries. Can also be supplied as body.idempotency_key.',
                ]];
                $op['requestBody'] = [
                    'required' => true,
                    'content' => ['application/json' => ['schema' => self::schemaForEndpoint($endpointKey)]],
                ];
            }
            if ($rawPath === '/api/v1/public/transactions/:reference') {
                $op['parameters'] = [[
                    'name' => 'reference',
                    'in' => 'path',
                    'required' => true,
                    'schema' => ['type' => 'string', 'pattern' => '^[A-Za-z0-9._:-]{3,120}$'],
                    'description' => 'Request ID (preq_*) or Idempotency-Key belonging to your API account.',
                ]];
            } elseif ($rawPath === '/api/v1/public/telecom/plans') {
                $op['parameters'] = [['name' => 'network', 'in' => 'query', 'required' => false, 'schema' => ['type' => 'string', 'enum' => ['MTN', 'AIRTEL', 'GLO', '9MOBILE']], 'description' => 'Optional network filter.']];
            } elseif ($rawPath === '/api/v1/public/cable/packages') {
                $op['parameters'] = [['name' => 'provider', 'in' => 'query', 'required' => false, 'schema' => ['type' => 'string', 'enum' => ['DSTV', 'GOTV', 'STARTIMES']], 'description' => 'Optional cable TV provider filter.']];
            } elseif ($rawPath === '/api/v1/public/pricing') {
                $op['parameters'] = [['name' => 'domain', 'in' => 'query', 'required' => false, 'schema' => ['type' => 'string'], 'description' => 'Optional service domain filter (e.g. airtime, data, cable, electricity, education, identity).']];
            } elseif ($rawPath === '/api/v1/public/services') {
                $op['parameters'] = [['name' => 'category', 'in' => 'query', 'required' => false, 'schema' => ['type' => 'string'], 'description' => 'Optional service category filter (e.g. telecom, cable, bills, education, identity, printing).']];
            }
            $paths[$openApiPath][$method] = $op;
        }

        // Tenant-isolated receipt / slip retrieval companion endpoint
        $paths['/api/v1/public/transactions/{reference}/receipt']['get'] = [
            'operationId' => 'public_transactions_receipt',
            'summary' => 'Retrieve Transaction Receipt / Slip JSON',
            'description' => 'Returns a structured JSON receipt for a completed or sandbox-simulated transaction owned by your API account. Internal provider names and wholesale costs are never exposed.',
            'tags' => ['Transactions'],
            'x-endpoint-key' => 'public.transactions.receipt',
            'x-route-pattern' => '/api/v1/public/transactions/:reference/receipt',
            'x-required-scope' => 'account:read',
            'x-enabled' => true,
            'x-requires-wallet-billing' => false,
            'x-sandbox-supported' => true,
            'x-production-supported' => true,
            'x-rate-limit-rpm' => 60,
            'x-max-payload-bytes' => 8192,
            'x-processing-mode' => 'instant_read',
            'security' => [['ApiKeyHeader' => []], ['BearerApiKey' => []]],
            'parameters' => [[
                'name' => 'reference',
                'in' => 'path',
                'required' => true,
                'schema' => ['type' => 'string', 'pattern' => '^[A-Za-z0-9._:-]{3,120}$'],
                'description' => 'Request ID (preq_*) or Idempotency-Key belonging to your API account.',
            ]],
            'responses' => array_merge(
                [
                    '200' => [
                        'description' => 'Structured receipt/slip JSON without internal provider details.',
                        'content' => ['application/json' => ['schema' => self::responseSchemaForEndpoint('public.transactions.receipt')]],
                    ],
                ],
                $errorResponses([
                    401 => 'Missing, invalid, revoked, or expired hbk_* API key.',
                    403 => 'Gateway disabled by CEO gate, missing scope, or IP blocked.',
                    404 => 'Transaction not found for this API account.',
                    429 => 'Rate limit or quota exceeded.',
                ])
            ),
        ];

        return [
            'openapi' => '3.1.0',
            'info' => [
                'title' => 'HAMBAK TECH Public API Gateway',
                'version' => '1.2.0',
                'summary' => 'Developer API for telecom, bills, exam PINs, masked NIN/BVN verification, printing catalog, transactions, pricing, and signed webhooks.',
                'description' => 'Official consumer API specification driven directly from live approved endpoints. Includes telecom, cable TV, electricity, exam PINs, masked NIN/BVN verification, printing catalog, transaction status & receipts, separate developer pricing, and HMAC-SHA256 outbound webhooks. Live access and billing remain governed by CEO commercialization gates.',
                'contact' => [
                    'name' => 'HAMBAK TECH & SERVICES Developer Support',
                    'email' => 'support@hambaktech.com.ng',
                    'url' => 'https://hambaktech.com.ng',
                ],
            ],
            'x-governance' => [
                'gateway_enabled' => ((int)($gate['customer_api_access_enabled'] ?? 0)) === 1,
                'live_billing_enabled' => ((int)($gate['live_wallet_billing_enabled'] ?? 0)) === 1,
                'runware_standalone_blocked' => ((int)($gate['runware_standalone_api_blocked'] ?? 1)) === 1,
            ],
            'servers' => [
                ['url' => 'https://hambaktech.com.ng', 'description' => 'Production Gateway (Sandbox / Production isolated by hbk_test_* vs hbk_live_*)'],
                ['url' => '/', 'description' => 'Current Origin'],
            ],
            'components' => [
                'securitySchemes' => [
                    'ApiKeyHeader' => ['type' => 'apiKey', 'in' => 'header', 'name' => 'X-Api-Key', 'description' => 'Recommended header carrying your hbk_test_* or hbk_live_* API key.'],
                    'BearerApiKey' => ['type' => 'http', 'scheme' => 'bearer', 'bearerFormat' => 'hbk_*', 'description' => 'Alternative Authorization: Bearer hbk_* header.'],
                ],
                'schemas' => [
                    'ErrorResponse' => [
                        'type' => 'object',
                        'required' => ['success', 'status', 'code', 'message', 'request_id', 'timestamp'],
                        'properties' => [
                            'success' => ['type' => 'boolean', 'const' => false],
                            'status' => ['type' => 'string', 'const' => 'error'],
                            'code' => ['type' => 'string', 'examples' => ['PUBLIC_API_DISABLED', 'INVALID_INPUT', 'IDEMPOTENCY_CONFLICT']],
                            'message' => ['type' => 'string'],
                            'retry_after_seconds' => ['type' => 'integer', 'description' => 'Present on API_AUTH_ABUSE_LOCKOUT (429) responses.'],
                            'request_id' => ['type' => 'string', 'examples' => ['preq_0123456789abcdef']],
                            'timestamp' => ['type' => 'string', 'format' => 'date-time'],
                        ],
                    ],
                    'FulfillmentResponse' => [
                        'type' => 'object',
                        'required' => ['success', 'endpoint_key', 'status', 'environment', 'billing_mode', 'charged_amount_ngn', 'request_id', 'idempotent_replay'],
                        'properties' => [
                            'success' => ['type' => 'boolean', 'const' => true],
                            'endpoint_key' => ['type' => 'string'],
                            'status' => ['type' => 'string', 'enum' => ['sandbox_simulated', 'completed']],
                            'environment' => ['type' => 'string', 'enum' => ['sandbox', 'production']],
                            'billing_mode' => ['type' => 'string', 'enum' => ['sandbox_dry_run', 'live_wallet']],
                            'charged_amount_ngn' => ['type' => 'number'],
                            'wallet_transaction_id' => ['type' => ['string', 'null']],
                            'execution' => [
                                'type' => 'object',
                                'properties' => [
                                    'mode' => ['type' => 'string', 'enum' => ['sandbox_simulated', 'live']],
                                    'reference' => ['type' => 'string'],
                                ],
                            ],
                            'fulfillment' => ['type' => 'object'],
                            'verification' => ['type' => 'object'],
                            'request_id' => ['type' => 'string'],
                            'idempotent_replay' => ['type' => 'boolean'],
                        ],
                    ],
                    'HealthResponse' => [
                        'type' => 'object',
                        'properties' => [
                            'success' => ['type' => 'boolean'],
                            'status' => ['type' => 'string', 'const' => 'ok'],
                            'version' => ['type' => 'string', 'const' => 'v1'],
                            'request_id' => ['type' => 'string'],
                            'gateway_access' => ['type' => 'string', 'enum' => ['enabled', 'disabled_by_ceo_gate']],
                            'live_billing' => ['type' => 'string', 'enum' => ['enabled', 'disabled_by_ceo_gate']],
                            'exposed_endpoints_count' => ['type' => 'integer'],
                            'timestamp' => ['type' => 'string', 'format' => 'date-time'],
                        ],
                    ],
                    'ReceiptResponse' => [
                        'type' => 'object',
                        'properties' => [
                            'success' => ['type' => 'boolean'],
                            'receipt' => [
                                'type' => 'object',
                                'properties' => [
                                    'receipt_number' => ['type' => 'string', 'examples' => ['RCPT-A1B2C3D4E5']],
                                    'issuer' => ['type' => 'string', 'const' => 'HAMBAK TECH & SERVICES'],
                                    'issued_at' => ['type' => 'string', 'format' => 'date-time'],
                                    'transaction_date' => ['type' => 'string'],
                                    'account_code' => ['type' => 'string'],
                                    'currency' => ['type' => 'string', 'const' => 'NGN'],
                                    'amount_charged_ngn' => ['type' => 'number'],
                                    'billing_mode' => ['type' => 'string'],
                                    'sandbox_simulated' => ['type' => 'boolean'],
                                    'status' => ['type' => 'string'],
                                    'service' => ['type' => 'string'],
                                    'reference' => ['type' => 'string'],
                                    'wallet_transaction_id' => ['type' => ['string', 'null']],
                                    'details' => ['type' => 'object'],
                                    'disclaimer' => ['type' => 'string'],
                                ],
                            ],
                            'request_id' => ['type' => 'string'],
                            'idempotent_replay' => ['type' => 'boolean'],
                        ],
                    ],
                    'WebhookEvent' => [
                        'type' => 'object',
                        'required' => ['event_id', 'event_type', 'environment', 'request_id', 'timestamp', 'data'],
                        'properties' => [
                            'event_id' => ['type' => 'string', 'examples' => ['evt_abc123def456']],
                            'event_type' => ['type' => 'string', 'enum' => HacosWebhookService::VALID_EVENTS],
                            'environment' => ['type' => 'string', 'enum' => ['sandbox', 'production']],
                            'request_id' => ['type' => 'string'],
                            'timestamp' => ['type' => 'string', 'format' => 'date-time'],
                            'data' => ['type' => 'object'],
                        ],
                    ],
                ],
            ],
            'x-webhooks' => [
                'signature_header' => 'X-Hambak-Signature',
                'signature_format' => 't=<unix_timestamp>,v1=<hmac_sha256(signing_secret, timestamp + "." + raw_body)>',
                'additional_headers' => ['X-Hambak-Event', 'X-Hambak-Event-Id', 'X-Hambak-Idempotency-Key'],
                'events' => HacosWebhookService::VALID_EVENTS,
                'retry_schedule_seconds' => [30, 120, 600, 3600],
                'max_attempts' => 5,
                'security' => 'HTTPS required; private/loopback/link-local/metadata IPs blocked; signing secrets encrypted with AES-256-GCM at rest.',
            ],
            'paths' => $paths,
        ];
    }

    /** @return array<string, mixed> */
    private static function responseSchemaForEndpoint(string $endpointKey): array
    {
        return match ($endpointKey) {
            'public.health' => ['$ref' => '#/components/schemas/HealthResponse'],
            'public.transactions.receipt' => ['$ref' => '#/components/schemas/ReceiptResponse'],
            'public.telecom.airtime',
            'public.telecom.data',
            'public.bills.cable',
            'public.bills.electricity',
            'public.education.exam_pin',
            'public.identity.nin_verify',
            'public.identity.bvn_verify' => ['$ref' => '#/components/schemas/FulfillmentResponse'],
            default => [
                'type' => 'object',
                'properties' => [
                    'success' => ['type' => 'boolean', 'const' => true],
                    'request_id' => ['type' => 'string'],
                    'idempotent_replay' => ['type' => 'boolean'],
                ],
            ],
        };
    }

    /** @return array<string, mixed> */
    private static function schemaForEndpoint(string $endpointKey): array
    {
        return match ($endpointKey) {
            'public.telecom.airtime' => [
                'type' => 'object',
                'required' => ['network', 'phone', 'amount_ngn'],
                'properties' => [
                    'network' => ['type' => 'string', 'description' => 'Mobile network code (e.g. MTN, AIRTEL, GLO, 9MOBILE).', 'examples' => ['MTN']],
                    'phone' => ['type' => 'string', 'description' => 'Recipient Nigerian mobile number.', 'examples' => ['08012345678']],
                    'amount_ngn' => ['type' => 'number', 'minimum' => 50, 'maximum' => 50000, 'description' => 'Face value in NGN (50 to 50,000).', 'examples' => [200]],
                    'billing_mode' => ['type' => 'string', 'enum' => ['sandbox_dry_run', 'live_wallet'], 'description' => 'Defaults to sandbox_dry_run for hbk_test_* keys and live_wallet for hbk_live_* keys.'],
                    'idempotency_key' => ['type' => 'string', 'maxLength' => 120, 'description' => 'Optional body fallback for the Idempotency-Key header.'],
                ],
            ],
            'public.telecom.data' => [
                'type' => 'object',
                'required' => ['network', 'phone', 'plan_code'],
                'properties' => [
                    'network' => ['type' => 'string', 'examples' => ['MTN']],
                    'phone' => ['type' => 'string', 'examples' => ['08012345678']],
                    'plan_code' => ['type' => 'string', 'description' => 'Plan code from GET /api/v1/public/telecom/plans.', 'examples' => ['MTN-1GB-30D']],
                    'billing_mode' => ['type' => 'string', 'enum' => ['sandbox_dry_run', 'live_wallet']],
                    'idempotency_key' => ['type' => 'string', 'maxLength' => 120],
                ],
            ],
            'public.bills.electricity' => [
                'type' => 'object',
                'required' => ['disco', 'meter_number', 'amount_ngn'],
                'properties' => [
                    'disco' => ['type' => 'string', 'description' => 'Electricity distribution company code (e.g. IKEDC, EKEDC, AEDC, IBEDC, KEDCO).', 'examples' => ['IKEDC']],
                    'meter_number' => ['type' => 'string', 'examples' => ['45012345678']],
                    'meter_type' => ['type' => 'string', 'enum' => ['prepaid', 'postpaid'], 'default' => 'prepaid', 'examples' => ['prepaid']],
                    'amount_ngn' => ['type' => 'number', 'minimum' => 500, 'maximum' => 500000, 'description' => 'Amount in NGN (500 to 500,000).', 'examples' => [2000]],
                    'billing_mode' => ['type' => 'string', 'enum' => ['sandbox_dry_run', 'live_wallet']],
                    'idempotency_key' => ['type' => 'string', 'maxLength' => 120],
                ],
            ],
            'public.bills.cable' => [
                'type' => 'object',
                'required' => ['provider', 'smartcard_number', 'package_code'],
                'properties' => [
                    'provider' => ['type' => 'string', 'enum' => ['DSTV', 'GOTV', 'STARTIMES'], 'examples' => ['DSTV']],
                    'smartcard_number' => ['type' => 'string', 'examples' => ['1234567890']],
                    'package_code' => ['type' => 'string', 'description' => 'Package code from GET /api/v1/public/cable/packages.', 'examples' => ['DSTV-COMPACT']],
                    'phone' => ['type' => 'string', 'description' => 'Optional customer phone number for notifications.', 'examples' => ['08012345678']],
                    'billing_mode' => ['type' => 'string', 'enum' => ['sandbox_dry_run', 'live_wallet']],
                    'idempotency_key' => ['type' => 'string', 'maxLength' => 120],
                ],
            ],
            'public.education.exam_pin' => [
                'type' => 'object',
                'required' => ['exam_body', 'quantity'],
                'properties' => [
                    'exam_body' => ['type' => 'string', 'enum' => ['WAEC', 'NECO', 'JAMB'], 'examples' => ['NECO']],
                    'quantity' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 10, 'description' => 'Number of exam PINs to purchase (1 to 10).', 'examples' => [1]],
                    'billing_mode' => ['type' => 'string', 'enum' => ['sandbox_dry_run', 'live_wallet']],
                    'idempotency_key' => ['type' => 'string', 'maxLength' => 120],
                ],
            ],
            'public.identity.nin_verify' => [
                'type' => 'object',
                'required' => ['nin'],
                'properties' => [
                    'nin' => ['type' => 'string', 'pattern' => '^[0-9]{11}$', 'description' => '11-digit National Identification Number.', 'examples' => ['12345678901']],
                    'billing_mode' => ['type' => 'string', 'enum' => ['sandbox_dry_run', 'live_wallet']],
                    'idempotency_key' => ['type' => 'string', 'maxLength' => 120],
                ],
            ],
            'public.identity.bvn_verify' => [
                'type' => 'object',
                'required' => ['bvn'],
                'properties' => [
                    'bvn' => ['type' => 'string', 'pattern' => '^[0-9]{11}$', 'description' => '11-digit Bank Verification Number.', 'examples' => ['22345678901']],
                    'billing_mode' => ['type' => 'string', 'enum' => ['sandbox_dry_run', 'live_wallet']],
                    'idempotency_key' => ['type' => 'string', 'maxLength' => 120],
                ],
            ],
            default => ['type' => 'object'],
        };
    }

    /** @return array<string, mixed> */
    public static function getOverview(Database $db, string $userId): array
    {
        SchemaSync::syncHacosPhaseQPublicApiSchema($db);
        SchemaSync::syncHacosPhaseRDevPortalSchema($db);

        $gate = $db->fetchOne('SELECT * FROM `hacos_commercial_authorizations` WHERE `policy_key` = ? LIMIT 1', ['commercial_api_gate']);
        $profile = $db->fetchOne('SELECT * FROM `hacos_developer_portal_profiles` WHERE `user_id` = ? LIMIT 1', [$userId]);
        $account = $db->fetchOne('SELECT * FROM `hacos_customer_api_accounts` WHERE `user_id` = ? LIMIT 1', [$userId]);
        $apps = $db->fetchAll('SELECT * FROM `hacos_public_api_apps` WHERE `user_id` = ? ORDER BY `created_at` DESC', [$userId]);
        $keys = $db->fetchAll(
            'SELECT `id`, `api_account_id`, `app_id`, `key_label`, `key_prefix`, `secret_masked`, `environment`, `scopes_json`, `ip_allowlist_json`, `status`, `last_used_at`, `expires_at`, `revoked_at`, `rotated_from_key_id`, `created_at`
             FROM `hacos_customer_api_keys` WHERE `user_id` = ? ORDER BY `created_at` DESC',
            [$userId]
        );
        $requests = $db->fetchAll(
            'SELECT `id`, `request_id`, `endpoint_key`, `http_method`, `request_path`, `environment`, `billing_mode`, `status`, `http_status`, `latency_ms`, `error_code`, `charged_amount_ngn`, `created_at`
             FROM `hacos_public_api_requests` WHERE `user_id` = ? ORDER BY `created_at` DESC LIMIT 50',
            [$userId]
        );
        $feedback = $db->fetchAll(
            'SELECT * FROM `hacos_developer_doc_feedback` WHERE `user_id` = ? ORDER BY `created_at` DESC LIMIT 25',
            [$userId]
        );

        $total = count($requests);
        $errors = 0;
        $today = gmdate('Y-m-d');
        $todaySuccess = 0;
        foreach ($requests as $r) {
            if ((int)($r['http_status'] ?? 200) >= 400) {
                $errors++;
            }
            if (($r['status'] ?? '') === 'success' && str_starts_with((string)($r['created_at'] ?? ''), $today)) {
                $todaySuccess++;
            }
        }

        $webhooks = HacosWebhookService::listWebhooksForUser($db, $userId);
        $deliveries = HacosWebhookService::listDeliveriesForUser($db, $userId, 25);
        $incidents = HacosApiOpsService::listIncidentsForDeveloper($db, $userId);

        return [
            'success' => true,
            'terms_version' => self::TERMS_VERSION,
            'gate_status' => [
                'customer_api_access_enabled' => ((int)($gate['customer_api_access_enabled'] ?? 0)) === 1,
                'live_wallet_billing_enabled' => ((int)($gate['live_wallet_billing_enabled'] ?? 0)) === 1,
                'runware_standalone_api_blocked' => ((int)($gate['runware_standalone_api_blocked'] ?? 1)) === 1,
            ],
            'profile' => $profile ?: null,
            'api_account' => $account ? self::safeAccount($account) : null,
            'apps' => array_map([self::class, 'safeApp'], $apps),
            'api_keys' => array_map([self::class, 'safeKey'], $keys),
            'recent_requests' => $requests,
            'webhooks' => $webhooks,
            'webhook_deliveries' => $deliveries,
            'incidents' => $incidents,
            'feedback' => $feedback,
            'analytics' => [
                'total_recent_requests' => $total,
                'error_count' => $errors,
                'error_rate_pct' => $total > 0 ? round(($errors / $total) * 100, 1) : 0.0,
                'daily_requests_used' => $todaySuccess,
                'daily_request_limit' => (int)($account['daily_request_limit'] ?? 500),
                'monthly_request_limit' => (int)($account['monthly_request_limit'] ?? 10000),
                'active_apps_count' => count(array_filter($apps, fn ($a) => ($a['status'] ?? '') === 'active')),
                'active_keys_count' => count(array_filter($keys, fn ($k) => ($k['status'] ?? '') === 'active')),
                'active_webhooks_count' => count(array_filter($webhooks, fn ($w) => ($w['status'] ?? '') === 'active')),
            ],
            'valid_scopes' => self::VALID_SANDBOX_SCOPES,
            'valid_webhook_events' => HacosWebhookService::VALID_EVENTS,
            'openapi_spec' => self::buildOpenApiSpec($db),
        ];
    }

    /** @return array<string, mixed> */
    public static function saveProfile(Database $db, string $userId, array $body): array
    {
        SchemaSync::syncHacosPhaseRDevPortalSchema($db);
        $existing = $db->fetchOne('SELECT * FROM `hacos_developer_portal_profiles` WHERE `user_id` = ? LIMIT 1', [$userId]);
        $org = mb_substr(trim((string)($body['organization_name'] ?? ($existing['organization_name'] ?? ''))), 0, 160);
        $website = mb_substr(trim((string)($body['website_url'] ?? ($existing['website_url'] ?? ''))), 0, 255);
        $useCase = mb_substr(trim((string)($body['primary_use_case'] ?? ($existing['primary_use_case'] ?? ''))), 0, 255);
        $email = mb_substr(trim((string)($body['technical_contact_email'] ?? ($existing['technical_contact_email'] ?? ''))), 0, 191);
        $webhook = mb_substr(trim((string)($body['webhook_default_url'] ?? ($existing['webhook_default_url'] ?? ''))), 0, 255);
        $acceptTerms = !empty($body['accept_terms']);

        $termsAt = $existing['terms_accepted_at'] ?? null;
        if ($acceptTerms && !$termsAt) {
            $termsAt = gmdate('Y-m-d H:i:s');
        }
        $step = $termsAt ? 'sandbox_app' : 'terms';
        $status = $existing['portal_status'] ?? ($termsAt ? 'sandbox_active' : 'pending');
        if ($termsAt && $status === 'pending') {
            $status = 'sandbox_active';
        }

        if ($existing) {
            $db->execute(
                'UPDATE `hacos_developer_portal_profiles`
                 SET `organization_name` = ?, `website_url` = ?, `primary_use_case` = ?, `technical_contact_email` = ?,
                     `webhook_default_url` = ?, `terms_version` = ?, `terms_accepted_at` = ?, `onboarding_step` = ?, `portal_status` = ?
                 WHERE `user_id` = ?',
                [$org ?: null, $website ?: null, $useCase ?: null, $email ?: null, $webhook ?: null, self::TERMS_VERSION, $termsAt, $step, $status, $userId]
            );
        } else {
            $id = 'hdpp_' . bin2hex(random_bytes(6));
            $db->execute(
                'INSERT INTO `hacos_developer_portal_profiles`
                 (`id`, `user_id`, `organization_name`, `website_url`, `primary_use_case`, `technical_contact_email`, `webhook_default_url`, `terms_version`, `terms_accepted_at`, `onboarding_step`, `portal_status`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [$id, $userId, $org ?: null, $website ?: null, $useCase ?: null, $email ?: null, $webhook ?: null, self::TERMS_VERSION, $termsAt, $step, $status]
            );
        }

        $saved = $db->fetchOne('SELECT * FROM `hacos_developer_portal_profiles` WHERE `user_id` = ? LIMIT 1', [$userId]);
        return ['status' => 200, 'data' => ['profile' => $saved]];
    }

    /** @return array<string, mixed> */
    public static function createSelfServiceSandboxApp(Database $db, string $userId, array $body): array
    {
        SchemaSync::syncHacosPhaseQPublicApiSchema($db);
        SchemaSync::syncHacosPhaseRDevPortalSchema($db);

        $profile = $db->fetchOne('SELECT * FROM `hacos_developer_portal_profiles` WHERE `user_id` = ? LIMIT 1', [$userId]);
        if (!$profile || empty($profile['terms_accepted_at'])) {
            return ['status' => 422, 'code' => 'DEVELOPER_TERMS_REQUIRED', 'error' => 'Accept Developer Terms before registering an application.'];
        }

        $appName = mb_substr(trim((string)($body['app_name'] ?? '')), 0, 120);
        if ($appName === '') {
            return ['status' => 422, 'error' => 'app_name is required.'];
        }

        $env = strtolower(trim((string)($body['environment'] ?? 'sandbox')));
        if ($env !== 'sandbox' && $env !== 'production') {
            return ['status' => 422, 'error' => 'environment must be sandbox or production.'];
        }

        // Ensure single API account per user exists
        $acct = $db->fetchOne('SELECT * FROM `hacos_customer_api_accounts` WHERE `user_id` = ? LIMIT 1', [$userId]);
        if (!$acct) {
            $acctId = 'capi_' . bin2hex(random_bytes(6));
            $acctCode = 'API-' . strtoupper(bin2hex(random_bytes(3)));
            $db->execute(
                'INSERT INTO `hacos_customer_api_accounts` (`id`, `user_id`, `account_code`, `plan_tier`, `allowed_service_codes_json`, `rpm_limit`, `daily_request_limit`, `monthly_request_limit`, `monthly_spend_cap_ngn`, `status`)
                 VALUES (?, ?, ?, "developer", ?, 30, 500, 10000, 50000.00, "active")',
                [$acctId, $userId, $acctCode, json_encode([])]
            );
            $acct = $db->fetchOne('SELECT * FROM `hacos_customer_api_accounts` WHERE `id` = ? LIMIT 1', [$acctId]);
            $db->execute('UPDATE `hacos_developer_portal_profiles` SET `api_account_id` = ? WHERE `user_id` = ?', [$acctId, $userId]);
        }

        $rawScopes = is_array($body['allowed_scopes'] ?? null) ? $body['allowed_scopes'] : ['public:read', 'catalog:read', 'account:read', 'telecom:read', 'printing:read'];
        $scopes = array_values(array_intersect(array_map('strval', $rawScopes), self::VALID_SANDBOX_SCOPES));
        if (empty($scopes)) {
            $scopes = ['public:read', 'catalog:read'];
        }
        $ips = array_values(array_filter(array_map('trim', is_array($body['ip_allowlist'] ?? null) ? $body['ip_allowlist'] : [])));

        // Production apps ALWAYS start pending_approval (CEO/Admin gate required)
        $status = $env === 'production' ? 'pending_approval' : 'active';
        $appId = 'happ_' . bin2hex(random_bytes(6));
        $appCode = 'APP-' . strtoupper(bin2hex(random_bytes(3)));

        $db->execute(
            'INSERT INTO `hacos_public_api_apps`
             (`id`, `api_account_id`, `user_id`, `app_code`, `app_name`, `description`, `environment`, `allowed_scopes_json`, `ip_allowlist_json`, `max_payload_bytes`, `status`, `terms_accepted_at`, `created_by_user_id`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 65536, ?, ?, ?)',
            [
                $appId,
                $acct['id'],
                $userId,
                $appCode,
                $appName,
                mb_substr(trim((string)($body['description'] ?? '')), 0, 255) ?: null,
                $env,
                json_encode($scopes),
                json_encode($ips),
                $status,
                $profile['terms_accepted_at'],
                $userId,
            ]
        );

        $db->execute(
            'UPDATE `hacos_developer_portal_profiles` SET `onboarding_step` = "ready", `portal_status` = ? WHERE `user_id` = ?',
            [$env === 'production' ? 'production_requested' : 'sandbox_active', $userId]
        );

        $saved = $db->fetchOne('SELECT * FROM `hacos_public_api_apps` WHERE `id` = ? LIMIT 1', [$appId]);
        return ['status' => 201, 'data' => ['app' => self::safeApp($saved)]];
    }

    /** @return array<string, mixed> */
    public static function issueOrRotateSelfServiceKey(Database $db, string $userId, array $body): array
    {
        SchemaSync::syncHacosPhaseQPublicApiSchema($db);
        $acct = $db->fetchOne('SELECT * FROM `hacos_customer_api_accounts` WHERE `user_id` = ? LIMIT 1', [$userId]);
        if (!$acct) {
            return ['status' => 404, 'error' => 'Create a sandbox developer app first before issuing API keys.'];
        }
        $appId = trim((string)($body['app_id'] ?? ''));
        if ($appId === '') {
            return ['status' => 422, 'error' => 'app_id is required.'];
        }
        $app = $db->fetchOne('SELECT * FROM `hacos_public_api_apps` WHERE `id` = ? AND `user_id` = ? LIMIT 1', [$appId, $userId]);
        if (!$app) {
            return ['status' => 404, 'error' => 'Developer application not found.'];
        }
        if (($app['environment'] ?? 'sandbox') === 'production' && ($app['status'] ?? '') !== 'active') {
            return ['status' => 403, 'code' => 'PRODUCTION_APP_PENDING_APPROVAL', 'error' => 'Production keys cannot be issued until CEO/Admin approves the production application.'];
        }

        $rotateFrom = trim((string)($body['rotate_from_key_id'] ?? ''));
        if ($rotateFrom !== '') {
            $oldKey = $db->fetchOne('SELECT * FROM `hacos_customer_api_keys` WHERE `id` = ? AND `user_id` = ? LIMIT 1', [$rotateFrom, $userId]);
            if (!$oldKey) {
                return ['status' => 404, 'error' => 'Original API key not found for rotation.'];
            }
            $db->execute('UPDATE `hacos_customer_api_keys` SET `status` = "revoked", `revoked_at` = NOW() WHERE `id` = ?', [$rotateFrom]);
        }

        $env = strtolower((string)($app['environment'] ?? 'sandbox'));
        $prefixTag = $env === 'production' ? 'hbk_live_' : 'hbk_test_';
        $plaintext = $prefixTag . bin2hex(random_bytes(16));
        $keyHash = hash('sha256', $plaintext);
        $keyPrefix = substr($plaintext, 0, 14);
        $secretMasked = $keyPrefix . '...' . substr($plaintext, -4);
        $keyId = 'ckey_' . bin2hex(random_bytes(6));

        $appScopes = json_decode((string)($app['allowed_scopes_json'] ?? '[]'), true) ?: ['public:read'];
        $requestedScopes = is_array($body['scopes'] ?? null) ? array_map('strval', $body['scopes']) : $appScopes;
        $effectiveScopes = array_values(array_intersect($requestedScopes, $appScopes));
        if (empty($effectiveScopes)) {
            $effectiveScopes = $appScopes;
        }
        $ips = array_values(array_filter(array_map('trim', is_array($body['ip_allowlist'] ?? null) ? $body['ip_allowlist'] : [])));

        $db->execute(
            'INSERT INTO `hacos_customer_api_keys`
             (`id`, `api_account_id`, `app_id`, `user_id`, `key_label`, `key_prefix`, `key_hash`, `secret_masked`, `environment`, `scopes_json`, `ip_allowlist_json`, `status`, `rotated_from_key_id`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, "active", ?)',
            [
                $keyId,
                $acct['id'],
                $appId,
                $userId,
                mb_substr(trim((string)($body['key_label'] ?? ($env === 'production' ? 'Production Key' : 'Sandbox Key'))), 0, 100),
                $keyPrefix,
                $keyHash,
                $secretMasked,
                $env,
                json_encode($effectiveScopes),
                empty($ips) ? null : json_encode($ips),
                $rotateFrom !== '' ? $rotateFrom : null,
            ]
        );

        $saved = $db->fetchOne(
            'SELECT `id`, `api_account_id`, `app_id`, `key_label`, `key_prefix`, `secret_masked`, `environment`, `scopes_json`, `ip_allowlist_json`, `status`, `last_used_at`, `expires_at`, `revoked_at`, `rotated_from_key_id`, `created_at`
             FROM `hacos_customer_api_keys` WHERE `id` = ? LIMIT 1',
            [$keyId]
        );

        return [
            'status' => 201,
            'data' => [
                'api_key' => self::safeKey($saved),
                'plaintext_key_once' => $plaintext,
                'one_time_secret_warning' => 'Store this key securely now. Only its SHA-256 hash is kept on the server.',
            ],
        ];
    }

    /** @return array<string, mixed> */
    public static function revokeSelfServiceKey(Database $db, string $userId, string $keyId): array
    {
        $row = $db->fetchOne('SELECT `id` FROM `hacos_customer_api_keys` WHERE `id` = ? AND `user_id` = ? LIMIT 1', [$keyId, $userId]);
        if (!$row) {
            return ['status' => 404, 'error' => 'API key not found.'];
        }
        $db->execute('UPDATE `hacos_customer_api_keys` SET `status` = "revoked", `revoked_at` = NOW() WHERE `id` = ?', [$keyId]);
        return ['status' => 200, 'data' => ['id' => $keyId, 'status' => 'revoked']];
    }

    /** @return array<string, mixed> */
    public static function submitFeedback(Database $db, string $userId, array $body): array
    {
        SchemaSync::syncHacosPhaseRDevPortalSchema($db);
        $rating = max(1, min(5, (int)($body['rating'] ?? 5)));
        $category = strtolower(trim((string)($body['category'] ?? 'clarity')));
        if (!in_array($category, ['clarity', 'accuracy', 'bug_report', 'feature_request', 'support'], true)) {
            $category = 'clarity';
        }
        $comment = mb_substr(trim((string)($body['comment'] ?? '')), 0, 2000);
        if ($comment === '') {
            return ['status' => 422, 'error' => 'comment is required.'];
        }
        $id = 'hddf_' . bin2hex(random_bytes(6));
        $endpointKey = mb_substr(trim((string)($body['endpoint_key'] ?? '')), 0, 120) ?: null;

        $db->execute(
            'INSERT INTO `hacos_developer_doc_feedback` (`id`, `user_id`, `endpoint_key`, `rating`, `category`, `comment`, `status`)
             VALUES (?, ?, ?, ?, ?, ?, "open")',
            [$id, $userId, $endpointKey, $rating, $category, $comment]
        );
        $saved = $db->fetchOne('SELECT * FROM `hacos_developer_doc_feedback` WHERE `id` = ? LIMIT 1', [$id]);
        return ['status' => 201, 'data' => ['feedback' => $saved]];
    }

    /** @param array<string, mixed> $row */
    private static function safeAccount(array $row): array
    {
        $row['allowed_service_codes'] = json_decode((string)($row['allowed_service_codes_json'] ?? '[]'), true) ?: [];
        return $row;
    }

    /** @param array<string, mixed> $row */
    private static function safeApp(array $row): array
    {
        $row['allowed_scopes'] = json_decode((string)($row['allowed_scopes_json'] ?? '[]'), true) ?: [];
        $row['ip_allowlist'] = json_decode((string)($row['ip_allowlist_json'] ?? '[]'), true) ?: [];
        return $row;
    }

    /** @param array<string, mixed> $row */
    private static function safeKey(array $row): array
    {
        $row['scopes'] = isset($row['scopes_json']) && $row['scopes_json'] !== null
            ? (json_decode((string)$row['scopes_json'], true) ?: null)
            : null;
        $row['ip_allowlist'] = isset($row['ip_allowlist_json']) && $row['ip_allowlist_json'] !== null
            ? (json_decode((string)$row['ip_allowlist_json'], true) ?: null)
            : null;
        unset($row['key_hash']);
        return $row;
    }
}
