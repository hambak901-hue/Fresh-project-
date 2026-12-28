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
            $isReasoningModel = (bool)preg_match('/^(o[134](-|$)|gpt-[56]([.\-]|$))/i', $modelId);
            $modelCap = max(1024, (int)($model['max_output_tokens'] ?? 8192));
            $maxOut = min($modelCap, max(64, (int)($request['max_tokens'] ?? 1024)));
            $payload = [
                'model' => $modelId,
                'messages' => $messages,
            ];
            if ($isReasoningModel) {
                $payload['max_completion_tokens'] = $maxOut;
            } else {
                $payload['max_tokens'] = $maxOut;
                $payload['temperature'] = max(0.0, min(2.0, (float)($request['temperature'] ?? 0.3)));
            }
            if ($isReasoningModel) {
                $hasTools = !empty($request['tools']) && is_array($request['tools']);
                $isGpt5Family = (bool)preg_match('/^gpt-[56]([.\-]|$)/i', $modelId);
                if ($hasTools && $isGpt5Family) {
                    // OpenAI Chat Completions rejects function tools combined with non-none reasoning_effort on GPT-5.x.
                    $payload['reasoning_effort'] = 'none';
                } elseif (!empty($request['reasoning_effort'])) {
                    $eff = strtolower(trim((string)$request['reasoning_effort']));
                    if (in_array($eff, ['none', 'minimal', 'low', 'medium', 'high'], true)) {
                        $payload['reasoning_effort'] = $eff;
                    }
                }
            }
            if (!empty($request['tools']) && is_array($request['tools'])) {
                $payload['tools'] = $request['tools'];
                if (isset($request['tool_choice'])) {
                    $payload['tool_choice'] = $request['tool_choice'];
                }
                if (array_key_exists('parallel_tool_calls', $request)) {
                    $payload['parallel_tool_calls'] = (bool)$request['parallel_tool_calls'];
                }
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
            $errObj = is_array($decoded['error'] ?? null) ? $decoded['error'] : [];
            $rawMsg = (string)($errObj['message'] ?? "HTTP {$http['http_status']} error");
            $msg = (string)(preg_replace('/\b(sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+)/i', '[REDACTED]', $rawMsg) ?? $rawMsg);
            $msgLower = strtolower($msg);
            $rawErrCode = strtolower(trim((string)($errObj['code'] ?? '')));
            $rawErrType = strtolower(trim((string)($errObj['type'] ?? '')));
            $isCreditExhausted = (
                in_array($rawErrCode, ['insufficient_quota', 'credit_balance_exhausted', 'billing_not_active', 'account_deactivated'], true)
                || in_array($rawErrType, ['insufficient_quota'], true)
                || $http['http_status'] === 402
                || str_contains($msgLower, 'exceeded your current quota')
                || str_contains($msgLower, 'no credits remaining')
                || str_contains($msgLower, 'add credits')
                || str_contains($msgLower, 'insufficient credits')
                || str_contains($msgLower, 'credit balance')
                || str_contains($msgLower, 'out of credits')
                || str_contains($msgLower, 'check your plan and billing')
                || str_contains($msgLower, 'billing details')
                || str_contains($msgLower, 'payment required')
            );
            $isSpendingLimit = (
                $rawErrCode === 'billing_hard_limit_reached'
                || str_contains($msgLower, 'billing hard limit')
                || str_contains($msgLower, 'hard limit reached')
                || str_contains($msgLower, 'spending limit')
                || str_contains($msgLower, 'monthly limit')
            );
            if ($isCreditExhausted) {
                $code = 'AI_INSUFFICIENT_CREDITS';
                $retryable = false;
            } elseif ($isSpendingLimit) {
                $code = 'AI_SPENDING_LIMIT_REACHED';
                $retryable = false;
            } elseif ($rawErrCode === 'model_not_found' || ($http['http_status'] === 404 && str_contains($msgLower, 'model'))) {
                $code = 'AI_MODEL_NOT_FOUND';
                $retryable = false;
            } elseif (in_array($rawErrCode, ['invalid_project', 'project_not_found', 'organization_not_found', 'invalid_project_id'], true) || str_contains($msgLower, 'project not found') || str_contains($msgLower, 'invalid project')) {
                $code = 'AI_INVALID_PROJECT_CONFIG';
                $retryable = false;
            } elseif (in_array($rawErrCode, ['invalid_api_key', 'invalid_organization'], true) || $http['http_status'] === 401 || $http['http_status'] === 403) {
                $code = 'AI_AUTH_ERROR';
                $retryable = false;
            } elseif ($http['http_status'] === 429 || $rawErrCode === 'rate_limit_exceeded') {
                $code = 'AI_RATE_LIMITED';
                $retryable = true;
            } else {
                $code = 'AI_PROVIDER_ERROR';
                $retryable = $this->isTransientHttpStatus($http['http_status'], 0);
            }
            return $this->normalizeFailure('openai_compatible', $category, $code, $msg, $http['http_status'], $http['latency_ms'], $retryable, $this->extractRetryAfterSeconds($http['headers']));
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
        $toolCallsOut = is_array($msgObj['tool_calls'] ?? null) ? $msgObj['tool_calls'] : [];
        $rawAssistantMsg = [
            'role' => 'assistant',
            'content' => array_key_exists('content', $msgObj) ? $msgObj['content'] : null,
        ];
        if (!empty($toolCallsOut)) {
            $rawAssistantMsg['tool_calls'] = $toolCallsOut;
        }
        $reasoningTokens = (int)($usage['completion_tokens_details']['reasoning_tokens'] ?? 0);
        return [
            'ok' => true, 'vendor_type' => 'openai_compatible', 'category' => $category, 'status' => 'completed',
            'task_uuid' => (string)($decoded['id'] ?? ''),
            'output_text' => (string)($msgObj['content'] ?? ''),
            'tool_calls' => $toolCallsOut,
            'raw_assistant_message' => $rawAssistantMsg,
            'media' => [],
            'input_tokens' => $inTokens, 'output_tokens' => $outTokens, 'reasoning_tokens' => $reasoningTokens, 'media_units' => 0,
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
        if (($provider['auth_mode'] ?? 'bearer') !== 'none' && ($apiKey === null || $apiKey === '')) {
            return ['health_status' => 'unhealthy', 'http_status' => 401, 'latency_ms' => 0, 'message' => 'API key not configured on server (enter encrypted key in AI Providers or set OPENAI_API_KEY env var).'];
        }
        $baseUrl = rtrim((string)($provider['base_url'] ?? 'https://api.openai.com/v1'), '/');
        $modelsUrl = preg_replace('#/(chat/completions|embeddings|images/generations|responses)$#', '', $baseUrl) . '/models';
        $http = $this->sendHttp('GET', $modelsUrl, $this->buildAuthHeaders($provider, $apiKey), null, 10, $httpTransport);
        if (!empty($http['ssrf_blocked'])) {
            return ['health_status' => 'unhealthy', 'http_status' => 422, 'latency_ms' => 0, 'message' => 'Blocked unsafe provider endpoint URL.'];
        }
        if ($http['errno'] !== 0) {
            return ['health_status' => 'unhealthy', 'http_status' => 0, 'latency_ms' => $http['latency_ms'], 'message' => 'Transport failure: ' . $http['error']];
        }
        $decoded = json_decode((string)$http['body'], true);
        if ($http['http_status'] === 401 || $http['http_status'] === 403) {
            return ['health_status' => 'unhealthy', 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'], 'message' => "Auth rejected (HTTP {$http['http_status']}). Check project API key and permissions."];
        }
        if ($http['http_status'] === 429) {
            $errCode = strtolower((string)($decoded['error']['code'] ?? ''));
            $msg = $errCode === 'insufficient_quota'
                ? 'OpenAI quota exhausted (insufficient_quota). Check project billing/spend limits.'
                : "Rate limited (HTTP 429).";
            return ['health_status' => $errCode === 'insufficient_quota' ? 'unhealthy' : 'degraded', 'http_status' => 429, 'latency_ms' => $http['latency_ms'], 'message' => $msg];
        }
        if ($http['http_status'] >= 500 || $http['http_status'] < 200 || $http['http_status'] >= 300) {
            return ['health_status' => 'degraded', 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'], 'message' => "Degraded (HTTP {$http['http_status']})."];
        }
        $modelCount = is_array($decoded['data'] ?? null) ? count($decoded['data']) : 0;
        return [
            'health_status' => 'healthy',
            'reachable' => true,
            'billable_verified' => false,
            'http_status' => $http['http_status'],
            'latency_ms' => $http['latency_ms'],
            'model_count' => $modelCount,
            'message' => "Endpoint reachable in {$http['latency_ms']}ms ({$modelCount} model(s) listed via GET /models; billing credits verified only on live inference).",
        ];
    }

    /**
     * Dynamically discover accessible models from GET /v1/models without hardcoding unverified models or prices.
     *
     * @return array{ok: bool, http_status: int, latency_ms: int, error_code: ?string, message: string, models: array<int, array<string, mixed>>}
     */
    public function listModels(array $provider, ?string $apiKey, ?callable $httpTransport = null): array
    {
        if (($provider['auth_mode'] ?? 'bearer') !== 'none' && ($apiKey === null || $apiKey === '')) {
            return [
                'ok' => false,
                'http_status' => 401,
                'latency_ms' => 0,
                'error_code' => 'MISSING_CREDENTIALS',
                'message' => 'Provider API key is not configured on the server. Store an encrypted key in AI Providers or set OPENAI_API_KEY in server environment.',
                'models' => [],
            ];
        }
        $baseUrl = rtrim((string)($provider['base_url'] ?? 'https://api.openai.com/v1'), '/');
        $modelsUrl = preg_replace('#/(chat/completions|embeddings|images/generations|responses)$#', '', $baseUrl) . '/models';
        $http = $this->sendHttp('GET', $modelsUrl, $this->buildAuthHeaders($provider, $apiKey), null, 15, $httpTransport);
        if (!empty($http['ssrf_blocked'])) {
            return [
                'ok' => false, 'http_status' => 422, 'latency_ms' => 0,
                'error_code' => 'SSRF_BLOCKED', 'message' => 'Blocked unsafe provider endpoint URL.', 'models' => [],
            ];
        }
        if ($http['errno'] !== 0) {
            return [
                'ok' => false, 'http_status' => 0, 'latency_ms' => $http['latency_ms'],
                'error_code' => 'AI_NETWORK_ERROR', 'message' => 'Transport failure: ' . $http['error'], 'models' => [],
            ];
        }
        $decoded = json_decode((string)$http['body'], true);
        if (!$http['ok'] || !is_array($decoded) || !is_array($decoded['data'] ?? null)) {
            $errObj = is_array($decoded['error'] ?? null) ? $decoded['error'] : [];
            $errMsg = (string)($errObj['message'] ?? "HTTP {$http['http_status']} returned while listing models.");
            $rawCode = strtolower(trim((string)($errObj['code'] ?? $errObj['type'] ?? '')));
            $errCode = ($http['http_status'] === 401 || $http['http_status'] === 403 || $rawCode === 'invalid_api_key')
                ? 'AI_AUTH_ERROR'
                : ($rawCode === 'insufficient_quota' ? 'AI_INSUFFICIENT_CREDITS' : 'AI_PROVIDER_ERROR');
            return [
                'ok' => false, 'http_status' => $http['http_status'], 'latency_ms' => $http['latency_ms'],
                'error_code' => $errCode, 'message' => mb_substr($errMsg, 0, 240), 'models' => [],
            ];
        }

        $discovered = [];
        foreach ($decoded['data'] as $item) {
            if (!is_array($item) || empty($item['id'])) {
                continue;
            }
            $id = trim((string)$item['id']);
            if ($id === '') {
                continue;
            }
            $meta = self::classifyOpenAiModelId($id);
            $discovered[] = [
                'provider_model_id' => $id,
                'display_name' => $id,
                'owned_by' => (string)($item['owned_by'] ?? 'unknown'),
                'created' => isset($item['created']) ? (int)$item['created'] : null,
                'category' => $meta['category'],
                'capabilities' => $meta['capabilities'],
                'input_modalities' => $meta['input_modalities'],
                'output_modalities' => $meta['output_modalities'],
                'supports_tool_calling' => $meta['supports_tool_calling'],
                'supports_structured_output' => $meta['supports_structured_output'],
                'is_reasoning' => $meta['is_reasoning'],
                'is_legacy_or_excluded' => $meta['is_legacy_or_excluded'],
                'recommended_api' => $meta['recommended_api'],
            ];
        }

        usort($discovered, static fn(array $a, array $b): int => strcmp((string)$a['provider_model_id'], (string)$b['provider_model_id']));

        return [
            'ok' => true,
            'http_status' => $http['http_status'],
            'latency_ms' => $http['latency_ms'],
            'error_code' => null,
            'message' => sprintf('Discovered %d live model(s) from GET /v1/models in %dms.', count($discovered), $http['latency_ms']),
            'models' => $discovered,
        ];
    }

    /**
     * Heuristic classification of an OpenAI-compatible model ID (capabilities stay unverified until admin confirms/tests).
     *
     * @return array<string, mixed>
     */
    public static function classifyOpenAiModelId(string $modelId): array
    {
        $low = strtolower($modelId);
        $isLegacy = (bool)preg_match('/^(davinci|babbage|curie|ada|text-|code-|ft:|whisper-1|tts-1|gpt-3\.5-turbo-instruct)/', $low)
            || str_contains($low, 'realtime')
            || str_contains($low, 'moderation');

        if (str_contains($low, 'embedding')) {
            return [
                'category' => 'embedding',
                'capabilities' => ['embedding'],
                'input_modalities' => ['text'],
                'output_modalities' => ['embedding'],
                'supports_tool_calling' => false,
                'supports_structured_output' => false,
                'is_reasoning' => false,
                'is_legacy_or_excluded' => false,
                'recommended_api' => 'embeddings',
            ];
        }
        if (str_starts_with($low, 'dall-e') || str_starts_with($low, 'gpt-image')) {
            return [
                'category' => 'image',
                'capabilities' => ['image_generation'],
                'input_modalities' => ['text'],
                'output_modalities' => ['image'],
                'supports_tool_calling' => false,
                'supports_structured_output' => false,
                'is_reasoning' => false,
                'is_legacy_or_excluded' => str_starts_with($low, 'dall-e-2'),
                'recommended_api' => 'images/generations',
            ];
        }
        if (str_starts_with($low, 'tts-') || str_contains($low, '-tts')) {
            return [
                'category' => 'audio_tts',
                'capabilities' => ['audio_tts'],
                'input_modalities' => ['text'],
                'output_modalities' => ['audio'],
                'supports_tool_calling' => false,
                'supports_structured_output' => false,
                'is_reasoning' => false,
                'is_legacy_or_excluded' => false,
                'recommended_api' => 'audio/speech',
            ];
        }
        if (str_starts_with($low, 'whisper') || str_contains($low, 'transcribe')) {
            return [
                'category' => 'audio_stt',
                'capabilities' => ['audio_stt'],
                'input_modalities' => ['audio'],
                'output_modalities' => ['text'],
                'supports_tool_calling' => false,
                'supports_structured_output' => false,
                'is_reasoning' => false,
                'is_legacy_or_excluded' => false,
                'recommended_api' => 'audio/transcriptions',
            ];
        }

        $isReasoning = (bool)preg_match('/^(o[134](-|$)|gpt-[56]([.\-]|$))/', $low);
        $supportsChat = !$isLegacy && (str_starts_with($low, 'gpt-') || str_starts_with($low, 'o1') || str_starts_with($low, 'o3') || str_starts_with($low, 'o4') || str_starts_with($low, 'chatgpt-') || str_contains($low, 'llama') || str_contains($low, 'mistral') || str_contains($low, 'qwen') || str_contains($low, 'deepseek') || str_contains($low, 'gemini'));
        $isMultimodal = $supportsChat && (str_contains($low, 'gpt-4o') || str_contains($low, 'gpt-4.1') || str_contains($low, 'gpt-5') || str_contains($low, 'vision') || str_contains($low, 'omni'));

        return [
            'category' => $isMultimodal ? 'multimodal' : 'text',
            'capabilities' => $isReasoning ? ['chat', 'reasoning'] : ($supportsChat ? ['chat', 'structured_output'] : ['text']),
            'input_modalities' => $isMultimodal ? ['text', 'image'] : ['text'],
            'output_modalities' => ['text'],
            'supports_tool_calling' => $supportsChat && !$isLegacy,
            'supports_structured_output' => $supportsChat && !$isLegacy,
            'is_reasoning' => $isReasoning,
            'is_legacy_or_excluded' => $isLegacy || str_contains($low, 'audio-preview') || str_contains($low, 'search-preview'),
            'recommended_api' => $isReasoning ? 'responses_or_chat_completions' : 'chat/completions',
        ];
    }
}
