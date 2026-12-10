<?php
/**
 * @file OpenAiCompatibleAdapter.php
 * Reusable adapter for OpenAI and OpenAI-schema compatible HTTPS providers.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos\Adapters;

class OpenAiCompatibleAdapter extends BaseHttpAiAdapter
{
    public const SUPPORTED_CATEGORIES = ['text', 'multimodal', 'image', 'embedding'];

    public function getVendorType(): string
    {
        return 'openai_compatible';
    }

    public function getCapabilityMatrix(): array
    {
        return [
            'vendor_type' => 'openai_compatible',
            'display_name' => 'OpenAI-Compatible REST API',
            'supported_categories' => self::SUPPORTED_CATEGORIES,
            'unsupported_categories' => ['video'],
            'supports_tool_calling' => true,
            'supports_structured_output' => true,
            'supports_async_polling' => false,
            'supports_provider_cost_reporting' => false,
            'auth_modes' => ['bearer', 'header_key'],
        ];
    }

    public function validateRequest(array $model, array $request): ?array
    {
        $category = strtolower((string)($request['category'] ?? $model['category'] ?? 'text'));
        if (!in_array($category, self::SUPPORTED_CATEGORIES, true)) {
            return ['code' => 'CAPABILITY_NOT_SUPPORTED', 'message' => "OpenAI-compatible adapter does not support '{$category}'."];
        }
        if (!empty($request['tools']) && empty($model['supports_tool_calling'])) {
            return ['code' => 'TOOL_CALLING_NOT_SUPPORTED', 'message' => 'Registered model does not support tool calling.'];
        }
        return null;
    }

    public function execute(
        array $provider,
        array $model,
        array $request,
        ?string $apiKey,
        ?callable $httpTransport = null
    ): array {
        $category = strtolower((string)($request['category'] ?? $model['category'] ?? 'text'));
        $validation = $this->validateRequest($model, $request);
        if ($validation !== null) {
            return $this->normalizeFailure('openai_compatible', $category, $validation['code'], $validation['message'], 422);
        }
        if (($provider['auth_mode'] ?? 'bearer') !== 'none' && ($apiKey === null || $apiKey === '')) {
            return $this->normalizeFailure('openai_compatible', $category, 'MISSING_CREDENTIALS', 'OpenAI-compatible provider API key is missing.', 401);
        }

        $baseUrl = rtrim((string)($provider['base_url'] ?? 'https://api.openai.com/v1'), '/');
        $modelId = (string)($model['provider_model_id'] ?? '');
        $headers = $this->buildAuthHeaders($provider, $apiKey);
        $timeout = max(5, min(120, (int)($request['timeout_sec'] ?? $provider['timeout_sec'] ?? 30)));

        if ($category === 'embedding') {
            $endpoint = str_ends_with($baseUrl, '/embeddings') ? $baseUrl : $baseUrl . '/embeddings';
            $payload = ['model' => $modelId, 'input' => $request['input'] ?? (string)($request['prompt'] ?? '')];
        } elseif ($category === 'image') {
            $endpoint = str_ends_with($baseUrl, '/images/generations') ? $baseUrl : $baseUrl . '/images/generations';
            $payload = [
                'model' => $modelId,
                'prompt' => trim((string)($request['prompt'] ?? '')),
                'n' => max(1, min(4, (int)($request['number_results'] ?? 1))),
                'size' => ((int)($request['width'] ?? 1024)) . 'x' . ((int)($request['height'] ?? 1024)),
            ];
        } else {
            $endpoint = str_ends_with($baseUrl, '/chat/completions') ? $baseUrl : $baseUrl . '/chat/completions';
            $messages = is_array($request['messages'] ?? null) && !empty($request['messages'])
                ? $request['messages']
                : [['role' => 'user', 'content' => trim((string)($request['prompt'] ?? ''))]];
            if (!empty($request['system_prompt'])) {
                array_unshift($messages, ['role' => 'system', 'content' => (string)$request['system_prompt']]);
            }
            $payload = [
                'model' => $modelId,
                'messages' => $messages,
                'max_tokens' => min(max(64, (int)($model['max_output_tokens'] ?? 4096)), max(64, (int)($request['max_tokens'] ?? 1024))),
                'temperature' => max(0.0, min(2.0, (float)($request['temperature'] ?? 0.3))),
            ];
            if (!empty($request['tools']) && is_array($request['tools'])) {
                $payload['tools'] = $request['tools'];
            }
            if (!empty($request['response_format']) && !empty($model['supports_structured_output'])) {
                $payload['response_format'] = $request['response_format'];
            }
        }

        $http = $this->sendHttp('POST', $endpoint, $headers, json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $timeout, $httpTransport);
        if (!empty($http['ssrf_blocked'])) {
            return $this->normalizeFailure('openai_compatible', $category, 'SSRF_BLOCKED', $http['error'] ?: 'Blocked SSRF provider endpoint.', 422, 0, false);
        }
        if ($http['errno'] !== 0) {
            return $this->normalizeFailure('openai_compatible', $category, 'AI_NETWORK_ERROR', $http['error'] ?: 'Transport error', 0, $http['latency_ms'], true, 1);
        }
        $decoded = json_decode($http['body'], true);
        if (!$http['ok'] || !is_array($decoded)) {
            $msg = (string)($decoded['error']['message'] ?? "HTTP {$http['http_status']} error");
            $code = $http['http_status'] === 429 ? 'AI_RATE_LIMITED' : ($http['http_status'] === 401 ? 'AI_AUTH_ERROR' : 'AI_PROVIDER_ERROR');
            return $this->normalizeFailure('openai_compatible', $category, $code, $msg, $http['http_status'], $http['latency_ms'], $this->isTransientHttpStatus($http['http_status'], 0), $this->extractRetryAfterSeconds($http['headers']));
        }

        $usage = is_array($decoded['usage'] ?? null) ? $decoded['usage'] : [];
        $inTokens = (int)($usage['prompt_tokens'] ?? 0);
        $outTokens = (int)($usage['completion_tokens'] ?? 0);

        if ($category === 'embedding') {
            $embCount = count($decoded['data'] ?? []);
            return [
                'ok' => true, 'vendor_type' => 'openai_compatible', 'category' => $category, 'status' => 'completed',
                'task_uuid' => null, 'output_text' => "Generated {$embCount} embedding vector(s).", 'tool_calls' => [], 'media' => [],
                'embeddings' => $decoded['data'] ?? [],
                'input_tokens' => $inTokens, 'output_tokens' => 0, 'media_units' => 0,
                'actual_cost_usd' => null, 'cost_basis' => 'estimated',
                'latency_ms' => $http['latency_ms'], 'http_status' => $http['http_status'], 'finish_reason' => 'stop',
            ];
        }

        if ($category === 'image') {
            $media = [];
            foreach (($decoded['data'] ?? []) as $item) {
                $media[] = ['kind' => 'image', 'url' => $item['url'] ?? null, 'base64_data' => $item['b64_json'] ?? null];
            }
            return [
                'ok' => true, 'vendor_type' => 'openai_compatible', 'category' => $category, 'status' => 'completed',
                'task_uuid' => null, 'output_text' => '', 'tool_calls' => [], 'media' => $media,
                'input_tokens' => 0, 'output_tokens' => 0, 'media_units' => count($media),
                'actual_cost_usd' => null, 'cost_basis' => 'estimated',
                'latency_ms' => $http['latency_ms'], 'http_status' => $http['http_status'], 'finish_reason' => 'stop',
            ];
        }

        $choice = $decoded['choices'][0] ?? [];
        $msgObj = is_array($choice['message'] ?? null) ? $choice['message'] : [];
        return [
            'ok' => true, 'vendor_type' => 'openai_compatible', 'category' => $category, 'status' => 'completed',
            'task_uuid' => (string)($decoded['id'] ?? ''),
            'output_text' => (string)($msgObj['content'] ?? ''),
            'tool_calls' => is_array($msgObj['tool_calls'] ?? null) ? $msgObj['tool_calls'] : [],
            'media' => [],
            'input_tokens' => $inTokens, 'output_tokens' => $outTokens, 'media_units' => 0,
            'actual_cost_usd' => null, 'cost_basis' => 'estimated',
            'latency_ms' => $http['latency_ms'], 'http_status' => $http['http_status'],
            'finish_reason' => (string)($choice['finish_reason'] ?? 'stop'),
        ];
    }

    public function pollTask(array $provider, array $model, string $taskUuid, ?string $apiKey, ?callable $httpTransport = null): array
    {
        return $this->normalizeFailure('openai_compatible', 'text', 'POLL_NOT_SUPPORTED', 'OpenAI-compatible adapter executes synchronously.', 400);
    }

    public function healthCheck(array $provider, ?string $apiKey, ?callable $httpTransport = null): array
    {
        $baseUrl = rtrim((string)($provider['base_url'] ?? 'https://api.openai.com/v1'), '/');
        $modelsUrl = preg_replace('#/(chat/completions|embeddings|images/generations)$#', '', $baseUrl) . '/models';
        $http = $this->sendHttp('GET', $modelsUrl, $this->buildAuthHeaders($provider, $apiKey), null, 10, $httpTransport);
        if ($http['errno'] !== 0) {
            return ['health_status' => 'unhealthy', 'http_status' => 0, 'latency_ms' => $http['latency_ms'], 'message' => 'Transport failure: ' . $http['error']];
        }
        if ($http['http_status'] === 401 || $http['http_status'] === 403) {
            return ['health_status' => 'unhealthy', 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'], 'message' => "Auth rejected (HTTP {$http['http_status']})."];
        }
        if ($http['http_status'] >= 500 || $http['http_status'] === 429) {
            return ['health_status' => 'degraded', 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'], 'message' => "Degraded (HTTP {$http['http_status']})."];
        }
        return ['health_status' => 'healthy', 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'], 'message' => "OpenAI-compatible endpoint verified in {$http['latency_ms']}ms."];
    }
}
