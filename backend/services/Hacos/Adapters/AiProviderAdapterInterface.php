<?php
/**
 * @file AiProviderAdapterInterface.php
 * Contract for reusable vendor-agnostic AI provider adapters in HACOS Phase F.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos\Adapters;

interface AiProviderAdapterInterface
{
    public function getVendorType(): string;

    /**
     * Explicit verified capability matrix (zero unverified assumptions).
     *
     * @return array<string, mixed>
     */
    public function getCapabilityMatrix(): array;

    /**
     * Validate request parameters and capability support BEFORE outbound network calls.
     * Returns null when valid, or an error array ['code' => ..., 'message' => ...].
     *
     * @param array<string, mixed> $model
     * @param array<string, mixed> $request
     * @return array<string, string>|null
     */
    public function validateRequest(array $model, array $request): ?array;

    /**
     * Execute normalized AI request against upstream vendor API (or injected test transport).
     *
     * @param array<string, mixed> $provider
     * @param array<string, mixed> $model
     * @param array<string, mixed> $request
     * @param callable|null $httpTransport fn(string $method, string $url, array $headers, ?string $body, int $timeoutSec): array
     * @return array<string, mixed>
     */
    public function execute(
        array $provider,
        array $model,
        array $request,
        ?string $apiKey,
        ?callable $httpTransport = null
    ): array;

    /**
     * Poll an asynchronous task (e.g. Runware videoInference getResponse).
     *
     * @param array<string, mixed> $provider
     * @param array<string, mixed> $model
     * @param callable|null $httpTransport
     * @return array<string, mixed>
     */
    public function pollTask(
        array $provider,
        array $model,
        string $taskUuid,
        ?string $apiKey,
        ?callable $httpTransport = null
    ): array;

    /**
     * Verify endpoint reachability and credential readiness without incurring heavy inference spend.
     *
     * @param array<string, mixed> $provider
     * @param callable|null $httpTransport
     * @return array<string, mixed>
     */
    public function healthCheck(
        array $provider,
        ?string $apiKey,
        ?callable $httpTransport = null
    ): array;
}
