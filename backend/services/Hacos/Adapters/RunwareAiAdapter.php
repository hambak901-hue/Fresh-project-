<?php
/**
 * @file RunwareAiAdapter.php
 * Official Runware API v1 Adapter (https://api.runware.ai/v1).
 *
 * Verified Capabilities (Official Docs 2026-12):
 *  - Task-array REST protocol: POST JSON array [{taskType, taskUUID, model, includeCost, ...}]
 *  - Auth: Authorization: Bearer <RUNWARE_API_KEY>
 *  - Supported modalities: imageInference, videoInference (+ getResponse async polling),
 *    textInference (with messages, tools, responseFormat when model supports tool calling),
 *    audioInference (TTS/audio generation).
 *  - NOT Assumed / Rejected cleanly: embedding, audio_stt (Speech-to-Text).
 *  - Always sends includeCost: true to capture provider-reported actual USD cost.
 *  - Output media URLs have short TTL; defaults image outputType to base64Data or flags URL expiry.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos\Adapters;

class RunwareAiAdapter extends BaseHttpAiAdapter
{
    public const DEFAULT_ENDPOINT = 'https://api.runware.ai/v1';

    public const SUPPORTED_CATEGORIES = ['image', 'video', 'text', 'audio_tts'];

    public function getVendorType(): string
    {
        return 'runware';
    }

    public function getCapabilityMatrix(): array
    {
        return [
            'vendor_type' => 'runware',
            'display_name' => 'Runware Unified Media & Inference API (v1)',
            'official_endpoint' => self::DEFAULT_ENDPOINT,
            'supported_categories' => self::SUPPORTED_CATEGORIES,
            'unsupported_categories' => ['embedding', 'audio_stt', 'multimodal'],
            'supports_tool_calling' => true, // Only for eligible textInference LLM models
            'supports_structured_output' => true, // textInference responseFormat
            'supports_async_polling' => true, // getResponse taskType for videoInference/long tasks
            'supports_provider_cost_reporting' => true, // includeCost: true
            'auth_modes' => ['bearer'],
            'url_retention_note' => 'Runware media URLs are short-lived (TTL ~60s); gateway prefers base64Data for images and immediate retrieval for video/audio.',
        ];
    }

    public function validateRequest(array $model, array $request): ?array
    {
        $category = strtolower((string)($request['category'] ?? $model['category'] ?? 'image'));
        if (!in_array($category, self::SUPPORTED_CATEGORIES, true)) {
            return [
                'code' => 'CAPABILITY_NOT_SUPPORTED',
                'message' => "Runware adapter does not support '{$category}' tasks. Route embeddings or STT to a compatible text/multimodal provider.",
            ];
        }

        if (!empty($request['tools']) && is_array($request['tools'])) {
            if ($category !== 'text' || empty($model['supports_tool_calling'])) {
                return [
                    'code' => 'TOOL_CALLING_NOT_SUPPORTED',
                    'message' => 'Tool calling is only permitted on Runware textInference models with supports_tool_calling enabled.',
                ];
            }
        }

        if ($category === 'image') {
            $prompt = trim((string)($request['prompt'] ?? ''));
            if ($prompt === '') {
                return ['code' => 'INVALID_REQUEST', 'message' => 'positivePrompt is required for Runware imageInference.'];
            }
            $width = (int)($request['width'] ?? 1024);
            $height = (int)($request['height'] ?? 1024);
            if ($width < 128 || $width > 2048 || $height < 128 || $height > 2048 || ($width % 64) !== 0 || ($height % 64) !== 0) {
                return ['code' => 'INVALID_DIMENSIONS', 'message' => 'Runware image width and height must be 128..2048 and multiples of 64.'];
            }
            $fmt = strtoupper((string)($request['output_format'] ?? 'PNG'));
            if (!in_array($fmt, ['JPG', 'PNG', 'WEBP'], true)) {
                return ['code' => 'INVALID_FORMAT', 'message' => 'Runware image outputFormat must be JPG, PNG, or WEBP.'];
            }
            $outType = (string)($request['output_type'] ?? 'base64Data');
            if (!in_array($outType, ['URL', 'base64Data', 'dataURI'], true)) {
                return ['code' => 'INVALID_OUTPUT_TYPE', 'message' => 'Runware outputType must be URL, base64Data, or dataURI.'];
            }
        } elseif ($category === 'video') {
            $prompt = trim((string)($request['prompt'] ?? ''));
            if ($prompt === '') {
                return ['code' => 'INVALID_REQUEST', 'message' => 'positivePrompt is required for Runware videoInference.'];
            }
            $duration = (int)($request['duration'] ?? 5);
            if ($duration < 1 || $duration > 30) {
                return ['code' => 'INVALID_DURATION', 'message' => 'Runware video duration must be between 1 and 30 seconds.'];
            }
        } elseif ($category === 'text') {
            $messages = $request['messages'] ?? null;
            $prompt = trim((string)($request['prompt'] ?? ''));
            if ((!is_array($messages) || empty($messages)) && $prompt === '') {
                return ['code' => 'INVALID_REQUEST', 'message' => 'messages or prompt is required for Runware textInference.'];
            }
        } elseif ($category === 'audio_tts') {
            $prompt = trim((string)($request['prompt'] ?? ''));
            if ($prompt === '') {
                return ['code' => 'INVALID_REQUEST', 'message' => 'positivePrompt is required for Runware audioInference.'];
            }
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
        $category = strtolower((string)($request['category'] ?? $model['category'] ?? 'image'));
        $validationError = $this->validateRequest($model, $request);
        if ($validationError !== null) {
            return $this->normalizeFailure('runware', $category, $validationError['code'], $validationError['message'], 422, 0, false);
        }

        if (($provider['auth_mode'] ?? 'bearer') !== 'none' && ($apiKey === null || $apiKey === '')) {
            return $this->normalizeFailure('runware', $category, 'MISSING_CREDENTIALS', 'Runware API key is not configured.', 401, 0, false);
        }

        $url = trim((string)($provider['base_url'] ?? '')) ?: self::DEFAULT_ENDPOINT;
        $taskUuid = $this->generateUuidV4();
        $modelIdentifier = (string)($model['provider_model_id'] ?? 'auto');

        $task = $this->buildTaskPayload($category, $taskUuid, $modelIdentifier, $model, $request);
        $headers = $this->buildAuthHeaders($provider, $apiKey);
        $timeout = max(5, min(120, (int)($request['timeout_sec'] ?? $provider['timeout_sec'] ?? 30)));

        $http = $this->sendHttp('POST', $url, $headers, json_encode([$task], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $timeout, $httpTransport);

        return $this->normalizeRunwareResponse($category, $taskUuid, $http);
    }

    public function pollTask(
        array $provider,
        array $model,
        string $taskUuid,
        ?string $apiKey,
        ?callable $httpTransport = null
    ): array {
        $category = strtolower((string)($model['category'] ?? 'video'));
        if ($taskUuid === '') {
            return $this->normalizeFailure('runware', $category, 'INVALID_TASK_UUID', 'task_uuid is required for Runware getResponse polling.', 422, 0, false);
        }
        if (($provider['auth_mode'] ?? 'bearer') !== 'none' && ($apiKey === null || $apiKey === '')) {
            return $this->normalizeFailure('runware', $category, 'MISSING_CREDENTIALS', 'Runware API key is not configured.', 401, 0, false);
        }

        $url = trim((string)($provider['base_url'] ?? '')) ?: self::DEFAULT_ENDPOINT;
        $headers = $this->buildAuthHeaders($provider, $apiKey);
        $timeout = max(5, min(60, (int)($provider['timeout_sec'] ?? 20)));

        $payload = [[
            'taskType' => 'getResponse',
            'taskUUID' => $taskUuid,
        ]];
        $http = $this->sendHttp('POST', $url, $headers, json_encode($payload), $timeout, $httpTransport);
        return $this->normalizeRunwareResponse($category, $taskUuid, $http);
    }

    public function healthCheck(
        array $provider,
        ?string $apiKey,
        ?callable $httpTransport = null
    ): array {
        $url = trim((string)($provider['base_url'] ?? '')) ?: self::DEFAULT_ENDPOINT;
        if (($provider['auth_mode'] ?? 'bearer') !== 'none' && ($apiKey === null || $apiKey === '')) {
            return ['health_status' => 'unhealthy', 'http_status' => 0, 'latency_ms' => 0, 'message' => 'Missing encrypted Runware API key.'];
        }
        // Lightweight non-billable JSON probe: invalid empty task batch returns 400 if auth succeeds, 401/403 if key is invalid
        $headers = $this->buildAuthHeaders($provider, $apiKey);
        $http = $this->sendHttp('POST', $url, $headers, '[]', max(5, min(15, (int)($provider['timeout_sec'] ?? 10))), $httpTransport);
        if ($http['errno'] !== 0) {
            return ['health_status' => 'unhealthy', 'http_status' => 0, 'latency_ms' => $http['latency_ms'], 'message' => 'Runware TLS transport error (curl errno ' . $http['errno'] . ').'];
        }
        if ($http['http_status'] === 401 || $http['http_status'] === 403) {
            return ['health_status' => 'unhealthy', 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'], 'message' => "Runware authentication failed (HTTP {$http['http_status']})."];
        }
        if ($http['http_status'] >= 500 || $http['http_status'] === 429) {
            return ['health_status' => 'degraded', 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'], 'message' => "Runware endpoint degraded (HTTP {$http['http_status']})."];
        }
        return ['health_status' => 'healthy', 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'], 'message' => "Runware API v1 TLS & auth verified in {$http['latency_ms']}ms."];
    }

    /**
     * @return array<string, mixed>
     */
    private function buildTaskPayload(string $category, string $taskUuid, string $modelId, array $model, array $request): array
    {
        if ($category === 'image') {
            $task = [
                'taskType' => 'imageInference',
                'taskUUID' => $taskUuid,
                'model' => $modelId,
                'positivePrompt' => trim((string)$request['prompt']),
                'width' => (int)($request['width'] ?? 1024),
                'height' => (int)($request['height'] ?? 1024),
                'steps' => max(1, min(100, (int)($request['steps'] ?? 20))),
                'numberResults' => max(1, min(4, (int)($request['number_results'] ?? 1))),
                'outputFormat' => strtoupper((string)($request['output_format'] ?? 'PNG')),
                'outputType' => (string)($request['output_type'] ?? 'base64Data'),
                'includeCost' => true,
            ];
            if (!empty($request['negative_prompt'])) {
                $task['negativePrompt'] = trim((string)$request['negative_prompt']);
            }
            if (isset($request['cfg_scale'])) {
                $task['CFGScale'] = max(1.0, min(30.0, (float)$request['cfg_scale']));
            }
            if (isset($request['seed']) && is_numeric($request['seed'])) {
                $task['seed'] = (int)$request['seed'];
            }
            return $task;
        }

        if ($category === 'video') {
            return [
                'taskType' => 'videoInference',
                'taskUUID' => $taskUuid,
                'model' => $modelId,
                'positivePrompt' => trim((string)$request['prompt']),
                'duration' => max(1, min(30, (int)($request['duration'] ?? 5))),
                'width' => (int)($request['width'] ?? 1280),
                'height' => (int)($request['height'] ?? 720),
                'deliveryMethod' => (string)($request['delivery_method'] ?? 'async'),
                'includeCost' => true,
            ];
        }

        if ($category === 'audio_tts') {
            $settings = [];
            if (!empty($request['voice'])) {
                $settings['voice'] = (string)$request['voice'];
            }
            if (isset($request['speed'])) {
                $settings['speed'] = max(0.5, min(2.0, (float)$request['speed']));
            }
            $task = [
                'taskType' => 'audioInference',
                'taskUUID' => $taskUuid,
                'model' => $modelId,
                'positivePrompt' => trim((string)$request['prompt']),
                'includeCost' => true,
            ];
            if (!empty($settings)) {
                $task['settings'] = $settings;
            }
            return $task;
        }

        // textInference
        $rawMessages = is_array($request['messages'] ?? null) && !empty($request['messages'])
            ? $request['messages']
            : [['role' => 'user', 'content' => trim((string)($request['prompt'] ?? ''))]];
        $messages = [];
        $systemBlocks = [];
        if (!empty($request['system_prompt'])) {
            $systemBlocks[] = trim((string)$request['system_prompt']);
        }
        foreach ($rawMessages as $m) {
            if (!is_array($m)) {
                continue;
            }
            $role = strtolower(trim((string)($m['role'] ?? 'user')));
            $content = trim((string)($m['content'] ?? ''));
            if ($content === '') {
                continue;
            }
            if ($role === 'system') {
                $systemBlocks[] = $content;
                continue;
            }
            $messages[] = [
                'role' => $role === 'assistant' ? 'assistant' : 'user',
                'content' => $content,
            ];
        }
        if (empty($messages)) {
            $messages[] = ['role' => 'user', 'content' => trim((string)($request['prompt'] ?? ''))];
        }
        if (!empty($systemBlocks)) {
            array_unshift($messages, ['role' => 'system', 'content' => implode("\n\n", $systemBlocks)]);
        }

        $maxTokens = min(
            max(64, (int)($model['max_output_tokens'] ?? 4096)),
            max(64, (int)($request['max_tokens'] ?? 1024))
        );
        $task = [
            'taskType' => 'textInference',
            'taskUUID' => $taskUuid,
            'model' => $modelId,
            'deliveryMethod' => 'sync',
            'messages' => $messages,
            'settings' => [
                'maxTokens' => $maxTokens,
                'temperature' => max(0.0, min(2.0, (float)($request['temperature'] ?? 0.3))),
            ],
            'includeCost' => true,
        ];
        if (!empty($request['tools']) && is_array($request['tools'])) {
            $task['tools'] = $request['tools'];
        }
        if (!empty($request['response_format']) && !empty($model['supports_structured_output'])) {
            $task['responseFormat'] = $request['response_format'];
        }
        return $task;
    }

    /**
     * @param array{ok: bool, http_status: int, headers: array<string, string>, body: string, errno: int, error: string, latency_ms: int} $http
     * @return array<string, mixed>
     */
    private function normalizeRunwareResponse(string $category, string $taskUuid, array $http): array
    {
        if (!empty($http['ssrf_blocked'])) {
            return $this->normalizeFailure(
                'runware',
                $category,
                'SSRF_BLOCKED',
                $http['error'] ?: 'Blocked SSRF provider endpoint.',
                422,
                0,
                false,
                0,
                $taskUuid
            );
        }
        if ($http['errno'] !== 0) {
            return $this->normalizeFailure(
                'runware',
                $category,
                'AI_NETWORK_ERROR',
                'Runware transport error: ' . ($http['error'] ?: ('errno ' . $http['errno'])),
                0,
                $http['latency_ms'],
                true,
                1,
                $taskUuid
            );
        }

        $decoded = json_decode($http['body'], true);
        if (!is_array($decoded)) {
            $transient = $this->isTransientHttpStatus($http['http_status'], 0);
            return $this->normalizeFailure(
                'runware',
                $category,
                $http['http_status'] === 429 ? 'AI_RATE_LIMITED' : 'AI_INVALID_RESPONSE',
                "Runware returned HTTP {$http['http_status']} with non-JSON body.",
                $http['http_status'],
                $http['latency_ms'],
                $transient,
                $this->extractRetryAfterSeconds($http['headers']),
                $taskUuid
            );
        }

        // Check Runware structured errors array or RFC 9457 error payload
        if (!empty($decoded['errors']) && is_array($decoded['errors'])) {
            $err = $decoded['errors'][0];
            $code = strtoupper((string)($err['code'] ?? 'RUNWARE_ERROR'));
            $msg = (string)($err['message'] ?? 'Runware request failed.');
            $isCreditErr = $code === 'INSUFFICIENTCREDITS' || stripos($msg, 'insufficient credits') !== false;
            $retryable = $isCreditErr
                ? false
                : (array_key_exists('retryable', $err)
                    ? (bool)$err['retryable']
                    : $this->isTransientHttpStatus($http['http_status'], 0));
            $retryAfter = $this->extractRetryAfterSeconds(
                $http['headers'],
                isset($err['retryAfter']) ? (int)$err['retryAfter'] : null
            );
            $mappedCode = $http['http_status'] === 429
                ? 'AI_RATE_LIMITED'
                : ($http['http_status'] === 401 || $http['http_status'] === 403
                    ? 'AI_AUTH_ERROR'
                    : ($isCreditErr ? 'AI_INSUFFICIENT_CREDITS' : $code));
            return $this->normalizeFailure('runware', $category, $mappedCode, $msg, $http['http_status'], $http['latency_ms'], $retryable, $retryAfter, $taskUuid);
        }

        if ($http['http_status'] < 200 || $http['http_status'] >= 300) {
            $errMsg = (string)($decoded['detail'] ?? $decoded['message'] ?? $decoded['title'] ?? "Runware HTTP {$http['http_status']}");
            $transient = $this->isTransientHttpStatus($http['http_status'], 0);
            $mapped = $http['http_status'] === 429 ? 'AI_RATE_LIMITED' : ($http['http_status'] === 401 || $http['http_status'] === 403 ? 'AI_AUTH_ERROR' : 'AI_PROVIDER_ERROR');
            return $this->normalizeFailure(
                'runware',
                $category,
                $mapped,
                $errMsg,
                $http['http_status'],
                $http['latency_ms'],
                $transient,
                $this->extractRetryAfterSeconds($http['headers']),
                $taskUuid
            );
        }

        $items = is_array($decoded['data'] ?? null) ? $decoded['data'] : [];
        if (empty($items)) {
            return $this->normalizeFailure('runware', $category, 'AI_EMPTY_RESPONSE', 'Runware returned empty data array.', $http['http_status'], $http['latency_ms'], false, 0, $taskUuid);
        }

        $first = $items[0];
        $statusStr = strtolower((string)($first['status'] ?? ''));
        $isProcessing = $statusStr === 'processing' || $statusStr === 'queued';

        $actualCost = 0.0;
        $hasCost = false;
        $media = [];
        foreach ($items as $item) {
            if (isset($item['cost']) && is_numeric($item['cost'])) {
                $actualCost += (float)$item['cost'];
                $hasCost = true;
            }
            if (!empty($item['imageUUID']) || !empty($item['imageURL']) || !empty($item['imageBase64Data']) || !empty($item['imageDataURI'])) {
                $media[] = [
                    'kind' => 'image',
                    'uuid' => $item['imageUUID'] ?? null,
                    'url' => $item['imageURL'] ?? null,
                    'base64_data' => $item['imageBase64Data'] ?? null,
                    'data_uri' => $item['imageDataURI'] ?? null,
                    'url_ephemeral_ttl_warning' => !empty($item['imageURL']),
                ];
            } elseif (!empty($item['videoUUID']) || !empty($item['videoURL'])) {
                $media[] = [
                    'kind' => 'video',
                    'uuid' => $item['videoUUID'] ?? null,
                    'url' => $item['videoURL'] ?? null,
                    'url_ephemeral_ttl_warning' => true,
                ];
            } elseif (!empty($item['audioUUID']) || !empty($item['audioURL'])) {
                $media[] = [
                    'kind' => 'audio',
                    'uuid' => $item['audioUUID'] ?? null,
                    'url' => $item['audioURL'] ?? null,
                    'url_ephemeral_ttl_warning' => true,
                ];
            }
        }

        $toolCalls = [];
        $outputText = (string)($first['text'] ?? '');
        if (!empty($first['message']) && is_array($first['message'])) {
            if ($outputText === '' && isset($first['message']['content']) && is_string($first['message']['content'])) {
                $outputText = $first['message']['content'];
            }
            if (!empty($first['message']['tool_calls']) && is_array($first['message']['tool_calls'])) {
                $toolCalls = $first['message']['tool_calls'];
            }
        }
        if ($outputText === '' && !empty($first['choices'][0]['message']) && is_array($first['choices'][0]['message'])) {
            $choiceMsg = $first['choices'][0]['message'];
            if (isset($choiceMsg['content']) && is_string($choiceMsg['content'])) {
                $outputText = $choiceMsg['content'];
            }
            if (empty($toolCalls) && !empty($choiceMsg['tool_calls']) && is_array($choiceMsg['tool_calls'])) {
                $toolCalls = $choiceMsg['tool_calls'];
            }
        }

        $usage = is_array($first['usage'] ?? null)
            ? $first['usage']
            : (is_array($decoded['usage'] ?? null) ? $decoded['usage'] : []);
        $inTokens = (int)($usage['inputTokens'] ?? $usage['prompt_tokens'] ?? 0);
        $outTokens = (int)($usage['outputTokens'] ?? $usage['completion_tokens'] ?? 0);
        $cachedTokens = (int)($usage['cachedTokens'] ?? $usage['cached_tokens'] ?? ($usage['prompt_tokens_details']['cached_tokens'] ?? 0));

        return [
            'ok' => true,
            'vendor_type' => 'runware',
            'category' => $category,
            'status' => $isProcessing ? 'processing' : 'completed',
            'progress' => isset($first['progress']) ? (int)$first['progress'] : ($isProcessing ? 0 : 100),
            'task_uuid' => (string)($first['taskUUID'] ?? $taskUuid),
            'output_text' => $outputText,
            'tool_calls' => $toolCalls,
            'media' => $media,
            'input_tokens' => max(0, $inTokens),
            'output_tokens' => max(0, $outTokens),
            'cached_tokens' => max(0, $cachedTokens),
            'media_units' => count($media),
            'actual_cost_usd' => $hasCost ? round(max(0.0, $actualCost), 6) : null,
            'cost_basis' => $hasCost ? 'provider_reported' : 'estimated',
            'latency_ms' => $http['latency_ms'],
            'http_status' => $http['http_status'],
            'finish_reason' => (string)($first['finishReason'] ?? ($isProcessing ? 'processing' : 'stop')),
        ];
    }
}
