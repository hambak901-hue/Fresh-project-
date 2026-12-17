<?php
/**
 * @file GeminiAiAdapter.php
 * Google Gemini REST Adapter (generativelanguage.googleapis.com/v1beta).
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos\Adapters;

class GeminiAiAdapter extends BaseHttpAiAdapter
{
    public const SUPPORTED_CATEGORIES = ['text', 'multimodal', 'embedding', 'audio_stt'];

    public function getVendorType(): string
    {
        return 'google_gemini';
    }

    public function getCapabilityMatrix(): array
    {
        return [
            'vendor_type' => 'google_gemini',
            'display_name' => 'Google Gemini REST API',
            'supported_categories' => self::SUPPORTED_CATEGORIES,
            'unsupported_categories' => ['video'],
            'supports_tool_calling' => true,
            'supports_structured_output' => true,
            'supports_async_polling' => false,
            'supports_provider_cost_reporting' => false,
            'auth_modes' => ['header_key', 'query_key', 'bearer'],
        ];
    }

    public function validateRequest(array $model, array $request): ?array
    {
        $category = strtolower((string)($request['category'] ?? $model['category'] ?? 'text'));
        if (!in_array($category, self::SUPPORTED_CATEGORIES, true)) {
            return ['code' => 'CAPABILITY_NOT_SUPPORTED', 'message' => "Google Gemini REST adapter does not support '{$category}'."];
        }
        if (!empty($request['tools']) && empty($model['supports_tool_calling'])) {
            return ['code' => 'TOOL_CALLING_NOT_SUPPORTED', 'message' => 'Registered Gemini model does not support tool calling.'];
        }
        return null;
    }

    public function execute(array $provider, array $model, array $request, ?string $apiKey, ?callable $httpTransport = null): array
    {
        $category = strtolower((string)($request['category'] ?? $model['category'] ?? 'text'));
        $validation = $this->validateRequest($model, $request);
        if ($validation !== null) {
            return $this->normalizeFailure('google_gemini', $category, $validation['code'], $validation['message'], 422);
        }
        if (($provider['auth_mode'] ?? 'header_key') !== 'none' && ($apiKey === null || $apiKey === '')) {
            return $this->normalizeFailure('google_gemini', $category, 'MISSING_CREDENTIALS', 'Google Gemini API key is missing.', 401);
        }

        $baseUrl = rtrim((string)($provider['base_url'] ?? 'https://generativelanguage.googleapis.com/v1beta'), '/');
        $modelId = rawurlencode((string)($model['provider_model_id'] ?? 'gemini-2.5-flash'));
        $action = $category === 'embedding' ? 'embedContent' : 'generateContent';
        $url = str_contains($baseUrl, ':generateContent') || str_contains($baseUrl, ':embedContent')
            ? $baseUrl
            : "{$baseUrl}/models/{$modelId}:{$action}";
        $url = $this->appendQueryApiKeyIfNeeded($url, $provider, $apiKey);

        $headers = ['Accept: application/json', 'Content-Type: application/json'];
        $authMode = strtolower((string)($provider['auth_mode'] ?? 'header_key'));
        if ($authMode === 'header_key' && $apiKey) {
            $headers[] = (($provider['auth_header_name'] ?: 'x-goog-api-key') . ': ' . $apiKey);
        } elseif ($authMode === 'bearer' && $apiKey) {
            $headers[] = 'Authorization: Bearer ' . $apiKey;
        }

        $promptText = trim((string)($request['prompt'] ?? ''));
        $contents = [];
        $systemTexts = [];
        if (!empty($request['system_prompt'])) {
            $systemTexts[] = (string)$request['system_prompt'];
        }

        if (!empty($request['messages']) && is_array($request['messages'])) {
            foreach ($request['messages'] as $msg) {
                $role = strtolower((string)($msg['role'] ?? 'user'));
                $textVal = trim((string)($msg['content'] ?? ''));
                if ($role === 'system') {
                    if ($textVal !== '') {
                        $systemTexts[] = $textVal;
                    }
                    continue;
                }
                if ($textVal !== '') {
                    $contents[] = [
                        'role' => $role === 'assistant' ? 'model' : 'user',
                        'parts' => [['text' => $textVal]],
                    ];
                }
            }
            if ($promptText === '') {
                $promptText = implode("\n", array_map(fn($m) => (string)($m['content'] ?? ''), $request['messages']));
            }
        }
        if (empty($contents)) {
            $contents = [['role' => 'user', 'parts' => [['text' => $promptText]]]];
        }

        if ($category === 'embedding') {
            $payload = ['content' => ['parts' => [['text' => $promptText]]]];
        } else {
            $genConfig = [
                'maxOutputTokens' => min(max(64, (int)($model['max_output_tokens'] ?? 4096)), max(64, (int)($request['max_tokens'] ?? 1024))),
                'temperature' => max(0.0, min(2.0, (float)($request['temperature'] ?? 0.3))),
            ];
            if (!empty($request['response_format']) && !empty($model['supports_structured_output'])) {
                $genConfig['responseMimeType'] = 'application/json';
                if (is_array($request['response_format']['json_schema']['schema'] ?? null)) {
                    $genConfig['responseSchema'] = $request['response_format']['json_schema']['schema'];
                }
            }
            $payload = [
                'contents' => $contents,
                'generationConfig' => $genConfig,
            ];
            if (!empty($systemTexts)) {
                $payload['systemInstruction'] = ['parts' => [['text' => implode("\n", $systemTexts)]]];
            }
            if (!empty($request['tools']) && is_array($request['tools'])) {
                $declarations = [];
                foreach ($request['tools'] as $t) {
                    $fn = is_array($t['function'] ?? null) ? $t['function'] : $t;
                    if (!empty($fn['name'])) {
                        $decl = [
                            'name' => (string)$fn['name'],
                            'description' => (string)($fn['description'] ?? ''),
                        ];
                        if (is_array($fn['parameters'] ?? null)) {
                            $decl['parameters'] = $fn['parameters'];
                        }
                        $declarations[] = $decl;
                    }
                }
                if (!empty($declarations)) {
                    $payload['tools'] = [['functionDeclarations' => $declarations]];
                }
            }
        }

        $timeout = max(5, min(120, (int)($request['timeout_sec'] ?? $provider['timeout_sec'] ?? 30)));
        $http = $this->sendHttp('POST', $url, $headers, json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $timeout, $httpTransport);
        if (!empty($http['ssrf_blocked'])) {
            return $this->normalizeFailure('google_gemini', $category, 'SSRF_BLOCKED', $http['error'] ?: 'Blocked SSRF provider endpoint.', 422, 0, false);
        }
        if ($http['errno'] !== 0) {
            return $this->normalizeFailure('google_gemini', $category, 'AI_NETWORK_ERROR', $http['error'] ?: 'Transport error', 0, $http['latency_ms'], true, 1);
        }
        $decoded = json_decode($http['body'], true);
        if (!$http['ok'] || !is_array($decoded)) {
            $msg = (string)($decoded['error']['message'] ?? "HTTP {$http['http_status']}");
            $code = $http['http_status'] === 429 ? 'AI_RATE_LIMITED' : ($http['http_status'] === 401 || $http['http_status'] === 403 ? 'AI_AUTH_ERROR' : 'AI_PROVIDER_ERROR');
            return $this->normalizeFailure('google_gemini', $category, $code, $msg, $http['http_status'], $http['latency_ms'], $this->isTransientHttpStatus($http['http_status'], 0), $this->extractRetryAfterSeconds($http['headers']));
        }

        $usage = is_array($decoded['usageMetadata'] ?? null) ? $decoded['usageMetadata'] : [];
        $candidate = is_array($decoded['candidates'][0] ?? null) ? $decoded['candidates'][0] : [];
        $parts = $candidate['content']['parts'] ?? [];
        $answerParts = [];
        $thoughtFallback = [];
        $toolCalls = [];
        if (is_array($parts)) {
            foreach ($parts as $idx => $p) {
                if (isset($p['text']) && is_string($p['text']) && $p['text'] !== '') {
                    if (!empty($p['thought'])) {
                        $thoughtFallback[] = $p['text'];
                    } else {
                        $answerParts[] = $p['text'];
                    }
                }
                if (is_array($p['functionCall'] ?? null)) {
                    $fc = $p['functionCall'];
                    $toolCalls[] = [
                        'id' => 'gemini_call_' . $idx,
                        'type' => 'function',
                        'function' => [
                            'name' => (string)($fc['name'] ?? ''),
                            'arguments' => json_encode($fc['args'] ?? new \stdClass(), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                        ],
                    ];
                }
            }
        }
        $text = !empty($answerParts) ? implode('', $answerParts) : (!empty($toolCalls) ? '' : implode('', $thoughtFallback));
        $finishReason = (string)($candidate['finishReason'] ?? 'STOP');
        if ($category !== 'embedding' && trim($text) === '' && empty($toolCalls)) {
            return $this->normalizeFailure(
                'google_gemini',
                $category,
                'AI_EMPTY_RESPONSE',
                "Gemini returned no output text (finishReason: {$finishReason}).",
                $http['http_status'],
                $http['latency_ms'],
                false
            );
        }

        return [
            'ok' => true, 'vendor_type' => 'google_gemini', 'category' => $category, 'status' => 'completed',
            'task_uuid' => null, 'output_text' => $text, 'tool_calls' => $toolCalls, 'media' => [],
            'embeddings' => $decoded['embedding'] ?? null,
            'input_tokens' => (int)($usage['promptTokenCount'] ?? 0),
            'output_tokens' => (int)($usage['candidatesTokenCount'] ?? 0),
            'cached_tokens' => max(0, (int)($usage['cachedContentTokenCount'] ?? 0)),
            'media_units' => 0, 'actual_cost_usd' => null, 'cost_basis' => 'estimated',
            'latency_ms' => $http['latency_ms'], 'http_status' => $http['http_status'],
            'finish_reason' => $finishReason,
        ];
    }

    public function pollTask(array $provider, array $model, string $taskUuid, ?string $apiKey, ?callable $httpTransport = null): array
    {
        return $this->normalizeFailure('google_gemini', 'text', 'POLL_NOT_SUPPORTED', 'Gemini REST adapter executes synchronously.', 400);
    }

    public function healthCheck(array $provider, ?string $apiKey, ?callable $httpTransport = null): array
    {
        $baseUrl = rtrim((string)($provider['base_url'] ?? 'https://generativelanguage.googleapis.com/v1beta'), '/');
        $url = $this->appendQueryApiKeyIfNeeded("{$baseUrl}/models", $provider, $apiKey);
        $headers = ['Accept: application/json'];
        $authMode = strtolower((string)($provider['auth_mode'] ?? 'header_key'));
        if ($authMode === 'header_key' && $apiKey) {
            $headers[] = (($provider['auth_header_name'] ?: 'x-goog-api-key') . ': ' . $apiKey);
        } elseif ($authMode === 'bearer' && $apiKey) {
            $headers[] = 'Authorization: Bearer ' . $apiKey;
        }
        $http = $this->sendHttp('GET', $url, $headers, null, 10, $httpTransport);
        if (!empty($http['ssrf_blocked'])) {
            return ['health_status' => 'unhealthy', 'http_status' => 422, 'latency_ms' => 0, 'message' => 'SSRF blocked: ' . $http['error']];
        }
        if ($http['errno'] !== 0) {
            return ['health_status' => 'unhealthy', 'http_status' => 0, 'latency_ms' => $http['latency_ms'], 'message' => 'Transport failure: ' . $http['error']];
        }
        if ($http['http_status'] === 401 || $http['http_status'] === 403) {
            return ['health_status' => 'unhealthy', 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'], 'message' => "Gemini auth failed (HTTP {$http['http_status']})."];
        }
        return ['health_status' => $http['http_status'] >= 500 ? 'degraded' : 'healthy', 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'], 'message' => "Gemini REST verified in {$http['latency_ms']}ms."];
    }
}
