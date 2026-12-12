<?php
/**
 * @file OutboundProviderAdapterInterface.php
 * HACOS Phase P — Common Reusable Interface for Outbound External Provider Integrations.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos\Outbound;

interface OutboundProviderAdapterInterface
{
    public function getAdapterKey(): string;

    /**
     * Probe provider connectivity & credential readiness without mutating customer state.
     *
     * @param array<string, mixed> $provider
     * @param array<string, string> $credentials
     * @return array{ok: bool, health_status: string, execution_mode: string, latency_ms: int, http_status: int|null, message: string, normalized_error_code: string|null}
     */
    public function healthCheck(array $provider, array $credentials): array;

    /**
     * Validate request payload against provider supported operations and limits.
     *
     * @param array<string, mixed> $provider
     * @param array<string, mixed> $requestPayload
     * @return array{valid: bool, error: string|null}
     */
    public function validateRequest(array $provider, string $operation, array $requestPayload): array;

    /**
     * Execute a single outbound operation or deterministic sandbox check with normalized response/error format.
     *
     * @param array<string, mixed> $provider
     * @param array<string, string> $credentials
     * @param array<string, mixed> $requestPayload
     * @return array{ok: bool, retryable: bool, execution_mode: string, http_status: int|null, latency_ms: int, normalized_error_code: string|null, message: string, usage_units: float, estimated_cost_ngn: float, estimated_cost_usd: float, data: array<string, mixed>}
     */
    public function execute(array $provider, array $credentials, string $operation, array $requestPayload): array;
}
