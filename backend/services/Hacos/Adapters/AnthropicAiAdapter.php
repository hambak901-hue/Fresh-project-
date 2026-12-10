<?php
/**
 * @file AnthropicAiAdapter.php
 * Anthropic Messages API Adapter (/v1/messages).
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos\Adapters;

class AnthropicAiAdapter extends BaseHttpAiAdapter
{
    public const SUPPORTED_CATEGORIES = ['text', 'multimodal'];

    public function getVendorType(): string
    {
        return 'anthropic';
    }

    public function getCapabilityMatrix(): array
    {
        return [
            'vendor_type' => 'anthropic',
            'display_name' => 'Anthropic Messages API',
            'supported_categories' => self::SUPPORTED_CATEGORIES,
            'unsupported_categories' => ['image', 'video', 'embedding', 'audio_tts', 'audio_stt'],
            'supports_tool_calling' => true,
            'supports_structured_output' => true,
            'supports_async_polling' => false,
            'supports_provider_cost_reporting' => false,
            'auth_modes' => ['header_key'],
        ];
    }

    public function validateRequest(array $model, array $request): ?array
    {
        $category = strtolower((string)($request['category'] ?? $model['category'] ?? 'text'));
        if (!in_array($category, self::SUPPORTED_CATEGORIES, true)) {
            return ['code' => 'CAPABILITY_NOT_SUPPORTED', 'message' => "Anthropic adapter supports text/multimodal only, not '{$category}'."];
        }
        return null;
    }

    public function execute(array $provider, array $model, array $request, ?string $apiKey, ?callable $httpTransport = null): array
    {
        $category = strtolower((string)($request['category'] ?? $model['category'] ?? 'text'));
        $validation = $this->validateRequest($model, $request);
        if ($validation !== null) {
            return $this->normalizeFailure('anthropic', $category, $validation['code'], $validation['message'], 422);
        }

        $baseUrl = rtrim((string)($provider['base_url'] ?? 'https://api.anthropic.com/v1'), '/');
        $endpoint = str_ends_with($baseUrl, '/messages') ? $baseUrl : $baseUrl . '/messages';
        $headers = [
            'Accept: application/json',
            'Content-Type: application/json',
            'anthropic-version: 2023-06-01',
        ];
        if ($apiKey) {
            $headers[] = (($provider['auth_header_name'] ?: 'x-api-key') . ': ' . $apiKey);
        }

        $messages = is_array($request['messages'] ?? null) && !empty($request['messages'])
            ? $request['messages']
            : [['role' => 'user', 'content' => trim((string)($request['prompt'] ?? ''))]];
        $payload = [
            'model' => (string)($model['provider_model_id'] ?? ''),
            'max_tokens' => min(max(64, (int)($model['max_output_tokens'] ?? 4096)), max(64, (int)($request['max_tokens'] ?? 1024))),
            'messages' => $messages,
        ];
        if (!empty($request['system_prompt'])) {
            $payload['system'] = (string)$request['system_prompt'];
        }

        $timeout = max(5, min(120, (int)($request['timeout_sec'] ?? $provider['timeout_sec'] ?? 30)));
        $http = $this->sendHttp('POST', $endpoint, $headers, json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $timeout, $httpTransport);
        if ($http['errno'] !== 0) {
            return $this->normalizeFailure('anthropic', $category, 'AI_NETWORK_ERROR', $http['error'] ?: 'Transport error', 0, $http['latency_ms'], true, 1);
        }
        $decoded = json_decode($http['body'], true);
        if (!$http['ok'] || !is_array($decoded)) {
            $msg = (string)($decoded['error']['message'] ?? "HTTP {$http['http_status']}");
            $code = $http['http_status'] === 429 ? 'AI_RATE_LIMITED' : ($http['http_status'] === 401 ? 'AI_AUTH_ERROR' : 'AI_PROVIDER_ERROR');
            return $this->normalizeFailure('anthropic', $category, $code, $msg, $http['http_status'], $http['latency_ms'], $this->isTransientHttpStatus($http['http_status'], 0), $this->extractRetryAfterSeconds($http['headers']));
        }

        $text = '';
        $toolCalls = [];
        foreach (($decoded['content'] ?? []) as $block) {
            if (($block['type'] ?? '') === 'text') {
                $text .= (string)($block['text'] ?? '');
            } elseif (($block['type'] ?? '') === 'tool_use') {
                $toolCalls[] = [
                    'id' => $block['id'] ?? null,
                    'type' => 'function',
                    'function' => ['name' => $block['name'] ?? '', 'arguments' => json_encode($block['input'] ?? [])],
                ];
            }
        }
        $usage = is_array($decoded['usage'] ?? null) ? $decoded['usage'] : [];
        return [
            'ok' => true, 'vendor_type' => 'anthropic', 'category' => $category, 'status' => 'completed',
            'task_uuid' => (string)($decoded['id'] ?? ''), 'output_text' => $text, 'tool_calls' => $toolCalls, 'media' => [],
            'input_tokens' => (int)($usage['input_tokens'] ?? 0),
            'output_tokens' => (int)($usage['output_tokens'] ?? 0),
            'media_units' => 0, 'actual_cost_usd' => null, 'cost_basis' => 'estimated',
            'latency_ms' => $http['latency_ms'], 'http_status' => $http['http_status'],
            'finish_reason' => (string)($decoded['stop_reason'] ?? 'end_turn'),
        ];
    }

    public function pollTask(array $provider, array $model, string $taskUuid, ?string $apiKey, ?callable $httpTransport = null): array
    {
        return $this->normalizeFailure('anthropic', 'text', 'POLL_NOT_SUPPORTED', 'Anthropic adapter executes synchronously.', 400);
    }

    public function healthCheck(array $provider, ?string $apiKey, ?callable $httpTransport = null): array
    {
        $baseUrl = rtrim((string)($provider['base_url'] ?? 'https://api.anthropic.com/v1'), '/');
        $modelsUrl = preg_replace('#/messages$#', '', $baseUrl) . '/models';
        $headers = ['Accept: application/json', 'anthropic-version: 2023-06-01'];
        if ($apiKey) {
            $headers[] = (($provider['auth_header_name'] ?: 'x-api-key') . ': ' . $apiKey);
        }
        $http = $this->sendHttp('GET', $modelsUrl, $headers, null, 10, $httpTransport);
        if ($http['errno'] !== 0) {
            return ['health_status' => 'unhealthy', 'http_status' => 0, 'latency_ms' => $http['latency_ms'], 'message' => 'Transport failure: ' . $http['error']];
        }
        if ($http['http_status'] === 401 || $http['http_status'] === 403) {
            return ['health_status' => 'unhealthy', 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'], 'message' => "Anthropic auth rejected (HTTP {$http['http_status']})."];
        }
        return ['health_status' => $http['http_status'] >= 500 ? 'degraded' : 'healthy', 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'], 'message' => "Anthropic endpoint verified in {$http['latency_ms']}ms."];
    }
}
