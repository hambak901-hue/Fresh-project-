<?php
/**
 * @file CoreProviderBridgeAdapter.php
 * HACOS Phase P — Reusable Bridge Adapter delegating to HambakTech Core Adapters,
 * SmsService, MailService, Phase F/G AiProviderGateway, or Generic HTTP Config.
 *
 * Strictly distinguishes live_provider execution from simulated_sandbox and unconfigured states.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos\Outbound;

use HambakTech\Core\Database;
use HambakTech\Services\SmsService;
use Throwable;

class CoreProviderBridgeAdapter extends AbstractOutboundAdapter
{
    public function getAdapterKey(): string
    {
        return 'core_bridge';
    }

    public function healthCheck(array $provider, array $credentials): array
    {
        $hasVaultCreds = !empty($credentials['api_key']) || !empty($credentials['secret_key']) || !empty($credentials['password']);
        $envAssign = strtolower((string)($provider['environment_assignment'] ?? 'sandbox'));
        $coreLinked = trim((string)($provider['linked_core_provider_id'] ?? ''));

        $coreConfigured = false;
        if ($coreLinked !== '') {
            try {
                $row = Database::getInstance()->fetchOne(
                    'SELECT api_key, secret_key, public_key, is_active FROM providers WHERE id = :id LIMIT 1',
                    ['id' => $coreLinked]
                );
                $coreConfigured = !empty($row) && (!empty($row['api_key']) || !empty($row['secret_key']));
            } catch (Throwable) {
            }
        } elseif (($provider['provider_key'] ?? '') === 'termii_sms') {
            try {
                $sms = (new SmsService())->getDiagnosticsSummary();
                $coreConfigured = !empty($sms['configured']);
            } catch (Throwable) {
            }
        } elseif (($provider['provider_key'] ?? '') === 'hambak_smtp') {
            try {
                $row = Database::getInstance()->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "smtp_config" LIMIT 1');
                $cfg = $row ? (json_decode((string)$row['setting_value'], true) ?: []) : [];
                $coreConfigured = !empty($cfg['host']) && !empty($cfg['username']);
            } catch (Throwable) {
            }
        }

        $configured = $hasVaultCreds || $coreConfigured;
        if (!$configured) {
            return [
                'ok' => false,
                'health_status' => 'degraded',
                'execution_mode' => 'unconfigured',
                'latency_ms' => 1,
                'http_status' => null,
                'message' => 'No active encrypted vault or core environment credentials configured; live upstream call blocked.',
                'normalized_error_code' => 'CREDENTIALS_NOT_CONFIGURED',
            ];
        }

        if ($envAssign !== 'production') {
            return [
                'ok' => true,
                'health_status' => 'healthy',
                'execution_mode' => 'simulated_sandbox',
                'latency_ms' => 12,
                'http_status' => 200,
                'message' => 'Provider adapter validated in non-production sandbox posture with encrypted credential presence.',
                'normalized_error_code' => null,
            ];
        }

        $probePath = (string)($provider['health_probe_path'] ?? '/');
        $res = $this->sendHttpRequest($provider, $credentials, 'GET', $probePath);
        if ($res['ok']) {
            return [
                'ok' => true,
                'health_status' => 'healthy',
                'execution_mode' => 'live_provider',
                'latency_ms' => $res['latency_ms'],
                'http_status' => $res['http_status'],
                'message' => 'Live outbound HTTPS health probe succeeded.',
                'normalized_error_code' => null,
            ];
        }

        return [
            'ok' => false,
            'health_status' => 'unhealthy',
            'execution_mode' => 'live_provider',
            'latency_ms' => $res['latency_ms'],
            'http_status' => $res['http_status'],
            'message' => 'Live provider probe failed: ' . $res['raw_message'],
            'normalized_error_code' => $this->normalizeErrorCode($res['http_status'], $res['raw_message']),
        ];
    }

    public function execute(array $provider, array $credentials, string $operation, array $requestPayload): array
    {
        $mode = strtolower(trim((string)($requestPayload['mode'] ?? 'sandbox_test')));
        $simulateErr = trim((string)($requestPayload['simulate_error'] ?? ''));

        if ($simulateErr !== '') {
            $errUpper = strtoupper($simulateErr);
            $http = match ($errUpper) {
                'UPSTREAM_TIMEOUT', 'TIMEOUT' => 504,
                'PROVIDER_RATE_LIMITED', 'RATE_LIMIT' => 429,
                'PROVIDER_AUTH_FAILED', 'AUTH' => 401,
                default => 502,
            };
            return [
                'ok' => false,
                'retryable' => in_array($http, [429, 502, 503, 504], true),
                'execution_mode' => 'simulated_sandbox',
                'http_status' => $http,
                'latency_ms' => 25,
                'normalized_error_code' => $this->normalizeErrorCode($http, $errUpper),
                'message' => "Simulated provider error ({$errUpper}) triggered in sandbox test.",
                'usage_units' => 1.0,
                'estimated_cost_ngn' => 0.0,
                'estimated_cost_usd' => 0.0,
                'data' => ['simulated' => true, 'operation' => $operation],
            ];
        }

        $pricing = is_array($provider['pricing_metadata'] ?? null)
            ? $provider['pricing_metadata']
            : (json_decode((string)($provider['pricing_metadata_json'] ?? '{}'), true) ?: []);
        $estNgn = (float)($requestPayload['estimated_cost_ngn'] ?? ($pricing['estimated_unit_cost_ngn'] ?? 0));
        $estUsd = (float)($requestPayload['estimated_cost_usd'] ?? ($pricing['estimated_unit_cost_usd'] ?? 0));

        // Sandbox / Dry-run never fakes live provider execution
        if ($mode !== 'live' || strtolower((string)($provider['environment_assignment'] ?? 'sandbox')) !== 'production') {
            return [
                'ok' => true,
                'retryable' => false,
                'execution_mode' => $mode === 'dry_run' ? 'dry_run' : 'simulated_sandbox',
                'http_status' => 200,
                'latency_ms' => 18,
                'normalized_error_code' => null,
                'message' => "Sandbox/dry-run validation completed via {$provider['adapter_class']} (not a live customer/provider charge).",
                'usage_units' => (float)($requestPayload['usage_units'] ?? 1),
                'estimated_cost_ngn' => round($estNgn, 4),
                'estimated_cost_usd' => round($estUsd, 6),
                'data' => [
                    'simulated_sandbox' => true,
                    'provider_key' => $provider['provider_key'],
                    'adapter_class' => $provider['adapter_class'],
                    'operation' => $operation,
                ],
            ];
        }

        $hasCreds = !empty($credentials['api_key']) || !empty($credentials['secret_key']) || !empty($credentials['password']);
        if (!$hasCreds) {
            return [
                'ok' => false,
                'retryable' => false,
                'execution_mode' => 'unconfigured',
                'http_status' => null,
                'latency_ms' => 1,
                'normalized_error_code' => 'CREDENTIALS_NOT_CONFIGURED',
                'message' => "Live execution blocked: '{$provider['provider_key']}' has no active encrypted credentials in vault.",
                'usage_units' => 0.0,
                'estimated_cost_ngn' => 0.0,
                'estimated_cost_usd' => 0.0,
                'data' => ['unconfigured' => true],
            ];
        }

        // Delegate live execution over safe HTTPS transport
        $path = trim((string)($requestPayload['endpoint_path'] ?? '/'));
        $method = strtoupper(trim((string)($requestPayload['http_method'] ?? 'GET')));
        $httpRes = $this->sendHttpRequest($provider, $credentials, $method, $path, $method === 'GET' ? null : ($requestPayload['payload'] ?? []));
        if (!$httpRes['ok']) {
            $errCode = $this->normalizeErrorCode($httpRes['http_status'], $httpRes['raw_message']);
            return [
                'ok' => false,
                'retryable' => $this->isRetryableError($httpRes['http_status'], $errCode),
                'execution_mode' => 'live_provider',
                'http_status' => $httpRes['http_status'],
                'latency_ms' => $httpRes['latency_ms'],
                'normalized_error_code' => $errCode,
                'message' => 'Live provider execution failed: ' . $httpRes['raw_message'],
                'usage_units' => 1.0,
                'estimated_cost_ngn' => 0.0,
                'estimated_cost_usd' => 0.0,
                'data' => ['http_status' => $httpRes['http_status']],
            ];
        }

        return [
            'ok' => true,
            'retryable' => false,
            'execution_mode' => 'live_provider',
            'http_status' => $httpRes['http_status'],
            'latency_ms' => $httpRes['latency_ms'],
            'normalized_error_code' => null,
            'message' => 'Live provider request completed.',
            'usage_units' => (float)($requestPayload['usage_units'] ?? 1),
            'estimated_cost_ngn' => round($estNgn, 4),
            'estimated_cost_usd' => round($estUsd, 6),
            'data' => ['live' => true, 'http_status' => $httpRes['http_status']],
        ];
    }
}
