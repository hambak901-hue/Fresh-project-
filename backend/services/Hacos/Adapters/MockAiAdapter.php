<?php
/**
 * @file MockAiAdapter.php
 * Deterministic Sandbox & Test AI Adapter supporting zero-cost gateway testing without external API spend.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos\Adapters;

class MockAiAdapter extends BaseHttpAiAdapter
{
    public const SUPPORTED_CATEGORIES = ['text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal'];

    public function getVendorType(): string
    {
        return 'mock_sandbox';
    }

    public function getCapabilityMatrix(): array
    {
        return [
            'vendor_type' => 'mock_sandbox',
            'display_name' => 'HACOS Deterministic Sandbox Adapter',
            'supported_categories' => self::SUPPORTED_CATEGORIES,
            'unsupported_categories' => [],
            'supports_tool_calling' => true,
            'supports_structured_output' => true,
            'supports_async_polling' => true,
            'supports_provider_cost_reporting' => true,
            'auth_modes' => ['none', 'bearer'],
        ];
    }

    public static function isProductionEnvironment(): bool
    {
        $isStaging = defined('HAMBAKTECH_ENV_IS_STAGING') && HAMBAKTECH_ENV_IS_STAGING === true;
        if ($isStaging) {
            return false;
        }
        $appEnv = strtolower(trim((string)(getenv('APP_ENV') ?: ($_ENV['APP_ENV'] ?? ''))));
        $hambakEnv = strtolower(trim((string)(getenv('HAMBAK_ENV') ?: ($_ENV['HAMBAK_ENV'] ?? ''))));
        if ($appEnv === 'production' || $hambakEnv === 'production') {
            return true;
        }
        if (defined('HAMBAKTECH_ENV_IS_STAGING') && HAMBAKTECH_ENV_IS_STAGING === false) {
            return true;
        }
        $host = strtolower(trim((string)($_SERVER['HTTP_HOST'] ?? '')));
        return $host !== '' && !str_starts_with($host, 'staging.') && str_ends_with($host, 'hambaktech.com.ng');
    }

    public function validateRequest(array $model, array $request): ?array
    {
        if (self::isProductionEnvironment()) {
            return [
                'code' => 'SANDBOX_DISABLED_IN_PRODUCTION',
                'message' => 'mock_sandbox provider is strictly disabled in production environments.',
            ];
        }
        $category = strtolower((string)($request['category'] ?? $model['category'] ?? 'text'));
        if (!in_array($category, self::SUPPORTED_CATEGORIES, true)) {
            return ['code' => 'CAPABILITY_NOT_SUPPORTED', 'message' => "Unsupported category '{$category}'."];
        }
        return null;
    }

    public function execute(array $provider, array $model, array $request, ?string $apiKey, ?callable $httpTransport = null): array
    {
        $category = strtolower((string)($request['category'] ?? $model['category'] ?? 'text'));
        if (self::isProductionEnvironment()) {
            return $this->normalizeFailure(
                'mock_sandbox',
                $category,
                'SANDBOX_DISABLED_IN_PRODUCTION',
                'mock_sandbox provider is strictly disabled in production environments.',
                403,
                1,
                false
            );
        }
        $taskUuid = $this->generateUuidV4();
        $simErr = strtolower((string)($request['simulate_error'] ?? ''));
        if ($simErr === '429' || $simErr === 'rate_limit') {
            return $this->normalizeFailure('mock_sandbox', $category, 'AI_RATE_LIMITED', 'Simulated sandbox rate limit (429).', 429, 12, true, 1, $taskUuid);
        }
        if ($simErr === '503' || $simErr === 'unavailable') {
            return $this->normalizeFailure('mock_sandbox', $category, 'AI_PROVIDER_ERROR', 'Simulated sandbox service unavailable (503).', 503, 18, true, 1, $taskUuid);
        }

        if ($category === 'video') {
            return [
                'ok' => true, 'vendor_type' => 'mock_sandbox', 'category' => 'video', 'status' => 'processing',
                'progress' => 25, 'task_uuid' => $taskUuid, 'output_text' => '', 'tool_calls' => [], 'media' => [],
                'input_tokens' => 0, 'output_tokens' => 0, 'media_units' => 1,
                'actual_cost_usd' => 0.05, 'cost_basis' => 'provider_reported',
                'latency_ms' => 15, 'http_status' => 200, 'finish_reason' => 'processing',
            ];
        }

        $media = $category === 'image'
            ? [['kind' => 'image', 'uuid' => $taskUuid, 'base64_data' => 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==']]
            : [];

        $prompt = trim((string)($request['prompt'] ?? 'Sandbox test prompt'));
        return [
            'ok' => true, 'vendor_type' => 'mock_sandbox', 'category' => $category, 'status' => 'completed',
            'task_uuid' => $taskUuid,
            'output_text' => $category === 'image' ? '' : "[Sandbox:{$model['display_name']}] Normalized response for: " . mb_substr($prompt, 0, 120),
            'tool_calls' => [],
            'media' => $media,
            'input_tokens' => max(16, (int)ceil(strlen($prompt) / 4)),
            'output_tokens' => $category === 'image' ? 0 : 48,
            'media_units' => count($media),
            'actual_cost_usd' => 0.0005,
            'cost_basis' => 'provider_reported',
            'latency_ms' => 10,
            'http_status' => 200,
            'finish_reason' => 'stop',
        ];
    }

    public function pollTask(array $provider, array $model, string $taskUuid, ?string $apiKey, ?callable $httpTransport = null): array
    {
        if (self::isProductionEnvironment()) {
            return $this->normalizeFailure(
                'mock_sandbox',
                'video',
                'SANDBOX_DISABLED_IN_PRODUCTION',
                'mock_sandbox provider is strictly disabled in production environments.',
                403,
                1,
                false,
                0,
                $taskUuid
            );
        }
        return [
            'ok' => true, 'vendor_type' => 'mock_sandbox', 'category' => 'video', 'status' => 'completed',
            'progress' => 100, 'task_uuid' => $taskUuid, 'output_text' => '', 'tool_calls' => [],
            'media' => [['kind' => 'video', 'uuid' => $taskUuid, 'url' => 'https://example.invalid/sandbox-video.mp4']],
            'input_tokens' => 0, 'output_tokens' => 0, 'media_units' => 1,
            'actual_cost_usd' => 0.05, 'cost_basis' => 'provider_reported',
            'latency_ms' => 8, 'http_status' => 200, 'finish_reason' => 'stop',
        ];
    }

    public function healthCheck(array $provider, ?string $apiKey, ?callable $httpTransport = null): array
    {
        if (self::isProductionEnvironment()) {
            return ['health_status' => 'unhealthy', 'http_status' => 403, 'latency_ms' => 1, 'message' => 'mock_sandbox is blocked in production environments.'];
        }
        return ['health_status' => 'healthy', 'http_status' => 200, 'latency_ms' => 5, 'message' => 'Sandbox adapter healthy (no external call).'];
    }
}
