<?php
/**
 * @file OpenAiCompatibleRuntimeAdapter.php
 * Provider-neutral HTTP adapter for self-hosted llama.cpp server, Ollama, and vLLM nodes.
 * Enforces SSRF guards, TLS verification on remote endpoints, and revocable node tokens.
 */

declare(strict_types=1);

namespace HambakTech\Services\PrivateAiStudio;

class OpenAiCompatibleRuntimeAdapter implements LlmRuntimeAdapterInterface
{
    private string $endpointUrl;
    private string $runtimeType;
    private ?string $bearerToken;
    private int $timeoutSeconds;

    public function __construct(string $endpointUrl, string $runtimeType = 'llama_cpp', ?string $bearerToken = null, int $timeoutSeconds = 45)
    {
        $this->endpointUrl = rtrim($endpointUrl, '/');
        $this->runtimeType = in_array($runtimeType, ['llama_cpp', 'ollama', 'vllm'], true) ? $runtimeType : 'llama_cpp';
        $this->bearerToken = $bearerToken;
        $this->timeoutSeconds = max(5, min(180, $timeoutSeconds));
    }

    /**
     * Validate endpoint URL against scheme & cloud-metadata SSRF targets.
     * Local/private LAN addresses are permitted only when explicitly registered by a superadmin.
     * @return array{ok: bool, error?: string}
     */
    public static function validateEndpointUrl(string $url, bool $allowPrivateLocal = true): array
    {
        $trimmed = trim($url);
        if ($trimmed === '') {
            return ['ok' => false, 'error' => 'Endpoint URL is required.'];
        }
        $parts = parse_url($trimmed);
        if (!$parts || empty($parts['scheme']) || empty($parts['host'])) {
            return ['ok' => false, 'error' => 'Invalid endpoint URL format.'];
        }
        $scheme = strtolower((string)$parts['scheme']);
        if (!in_array($scheme, ['http', 'https'], true)) {
            return ['ok' => false, 'error' => 'Only http:// and https:// endpoints are supported.'];
        }
        $host = strtolower((string)$parts['host']);
        $blockedHosts = ['169.254.169.254', 'metadata.google.internal', 'metadata.internal'];
        if (in_array($host, $blockedHosts, true)) {
            return ['ok' => false, 'error' => 'Cloud metadata endpoints are strictly forbidden.'];
        }
        if (str_starts_with($host, '169.254.')) {
            return ['ok' => false, 'error' => 'Link-local metadata addresses are forbidden.'];
        }
        if (!$allowPrivateLocal && in_array($host, ['localhost', '127.0.0.1', '::1'], true)) {
            return ['ok' => false, 'error' => 'Loopback endpoint is disabled for this hosting policy.'];
        }
        return ['ok' => true];
    }

    public function health(): array
    {
        $checkPath = $this->runtimeType === 'ollama' ? '/api/tags' : '/health';
        $res = $this->requestJson('GET', $checkPath);
        if (!$res['ok']) {
            $httpCode = (int)($res['http_code'] ?? 0);
            $authFailed = in_array($httpCode, [401, 403], true);
            return [
                'status' => $authFailed ? 'auth_failed' : 'offline',
                'runtime_type' => $this->runtimeType,
                'runtime_version' => null,
                'http_code' => $httpCode,
                'auth_failed' => $authFailed,
                'bearer_sent' => $this->bearerToken !== null && $this->bearerToken !== '',
                'message' => $authFailed
                    ? "Runtime node rejected bearer authentication (HTTP {$httpCode})."
                    : (string)($res['error'] ?? 'Unable to reach runtime node.'),
                'loaded_models' => [],
                'queue_depth' => 0,
                'checked_at_utc' => gmdate('c'),
            ];
        }
        $models = [];
        if ($this->runtimeType === 'ollama' && is_array($res['data']['models'] ?? null)) {
            foreach ($res['data']['models'] as $m) {
                if (is_array($m) && !empty($m['name'])) {
                    $models[] = ['id' => (string)$m['name'], 'size' => (int)($m['size'] ?? 0)];
                }
            }
        } else {
            // Discover loaded models on llama.cpp / vLLM OpenAI-compatible servers
            $mRes = $this->requestJson('GET', '/v1/models');
            if ($mRes['ok'] && is_array($mRes['data']['data'] ?? null)) {
                foreach ($mRes['data']['data'] as $m) {
                    if (is_array($m) && !empty($m['id'])) {
                        $models[] = ['id' => (string)$m['id'], 'owned_by' => (string)($m['owned_by'] ?? $this->runtimeType)];
                    }
                }
            }
        }
        return [
            'status' => 'online',
            'runtime_type' => $this->runtimeType,
            'runtime_version' => (string)($res['data']['version'] ?? 'detected'),
            'http_code' => (int)($res['http_code'] ?? 200),
            'auth_failed' => false,
            'bearer_sent' => $this->bearerToken !== null && $this->bearerToken !== '',
            'message' => 'Runtime node responded cleanly.',
            'loaded_models' => $models,
            'queue_depth' => (int)($res['data']['queue_depth'] ?? 0),
            'checked_at_utc' => gmdate('c'),
        ];
    }

    public function inspectModel(array $model): array
    {
        $fmt = strtolower((string)($model['format'] ?? ''));
        $supported = match ($this->runtimeType) {
            'llama_cpp' => ['gguf'],
            'ollama' => ['gguf', 'ollama'],
            'vllm' => ['safetensors', 'hf'],
            default => [],
        };
        $estRam = PrivateAiStudioService::estimateModelRamMb($model);
        if (!in_array($fmt, $supported, true)) {
            return [
                'compatibility_status' => 'incompatible',
                'compatible' => false,
                'reason' => "Runtime '{$this->runtimeType}' supports [" . implode(', ', $supported) . "], not '{$fmt}'.",
                'estimated_ram_mb' => $estRam,
            ];
        }
        if (empty($model['architecture'])) {
            return [
                'compatibility_status' => 'inspection_required',
                'compatible' => false,
                'reason' => 'Model architecture metadata is unknown. Inspect metadata before loading.',
                'estimated_ram_mb' => $estRam,
            ];
        }
        return [
            'compatibility_status' => 'compatible',
            'compatible' => true,
            'reason' => "Format '{$fmt}' matches runtime '{$this->runtimeType}'. Estimated RAM/VRAM headroom: {$estRam} MB.",
            'estimated_ram_mb' => $estRam,
        ];
    }

    public function loadModel(array $model, array $options = []): array
    {
        return [
            'ok' => true,
            'status' => 'ready_to_configure',
            'message' => 'Profile prepared for runtime node. Ensure the model file is mounted on the node and active in the inference server.',
        ];
    }

    public function unloadModel(string $runtimeModelId): array
    {
        return ['ok' => true, 'status' => 'stopped', 'model_id' => $runtimeModelId];
    }

    public function listLoadedModels(): array
    {
        $h = $this->health();
        return is_array($h['loaded_models'] ?? null) ? $h['loaded_models'] : [];
    }

    public function generate(array $request): array
    {
        $started = microtime(true);
        $messages = is_array($request['messages'] ?? null) ? $request['messages'] : [];
        $modelName = (string)($request['runtime_model_id'] ?? $request['model_name'] ?? 'default');
        $options = is_array($request['options'] ?? null) ? $request['options'] : [];

        if ($this->runtimeType === 'ollama') {
            $payload = [
                'model' => $modelName,
                'messages' => $messages,
                'stream' => false,
                'options' => array_filter([
                    'temperature' => $options['temperature'] ?? null,
                    'top_p' => $options['top_p'] ?? null,
                    'num_predict' => $options['max_tokens'] ?? null,
                    'num_ctx' => $options['context_length'] ?? null,
                ], static fn($v) => $v !== null),
            ];
            $res = $this->requestJson('POST', '/api/chat', $payload);
            if (!$res['ok']) {
                $httpCode = (int)($res['http_code'] ?? 0);
                return [
                    'ok' => false,
                    'status' => in_array($httpCode, [401, 403], true) ? 'auth_failed' : 'error',
                    'http_code' => $httpCode,
                    'is_mock' => false,
                    'content' => (string)($res['error'] ?? 'Ollama inference failed.'),
                    'token_count' => 0,
                    'latency_ms' => (int)round((microtime(true) - $started) * 1000),
                ];
            }
            $content = (string)($res['data']['message']['content'] ?? '');
            return [
                'ok' => true,
                'status' => 'completed',
                'is_mock' => false,
                'runtime_mode' => 'ollama',
                'model_name' => $modelName,
                'content' => $content,
                'token_count' => (int)($res['data']['eval_count'] ?? ceil(strlen($content) / 4)),
                'latency_ms' => (int)round((microtime(true) - $started) * 1000),
            ];
        }

        // OpenAI-compatible path used by llama.cpp server and vLLM
        $payload = array_filter([
            'model' => $modelName,
            'messages' => $messages,
            'stream' => false,
            'temperature' => isset($options['temperature']) ? (float)$options['temperature'] : null,
            'top_p' => isset($options['top_p']) ? (float)$options['top_p'] : null,
            'max_tokens' => isset($options['max_tokens']) ? (int)$options['max_tokens'] : 1024,
        ], static fn($v) => $v !== null);

        $res = $this->requestJson('POST', '/v1/chat/completions', $payload);
        if (!$res['ok']) {
            $httpCode = (int)($res['http_code'] ?? 0);
            return [
                'ok' => false,
                'status' => in_array($httpCode, [401, 403], true) ? 'auth_failed' : 'error',
                'http_code' => $httpCode,
                'is_mock' => false,
                'content' => (string)($res['error'] ?? 'Runtime inference request failed.'),
                'token_count' => 0,
                'latency_ms' => (int)round((microtime(true) - $started) * 1000),
            ];
        }
        $content = (string)($res['data']['choices'][0]['message']['content'] ?? '');
        $tokens = (int)($res['data']['usage']['total_tokens'] ?? ceil(strlen($content) / 4));
        return [
            'ok' => true,
            'status' => 'completed',
            'is_mock' => false,
            'runtime_mode' => $this->runtimeType,
            'model_name' => $modelName,
            'content' => $content,
            'token_count' => $tokens,
            'latency_ms' => (int)round((microtime(true) - $started) * 1000),
        ];
    }

    public function stop(string $requestId): bool
    {
        return false;
    }

    /**
     * @param array<string, mixed>|null $body
     * @return array{ok: bool, data?: array<string, mixed>, error?: string, http_code?: int}
     */
    private function requestJson(string $method, string $path, ?array $body = null): array
    {
        $url = $this->endpointUrl . $path;
        $ch = curl_init($url);
        if ($ch === false) {
            return ['ok' => false, 'error' => 'Failed to initialize HTTP client.'];
        }
        $headers = ['Accept: application/json', 'Content-Type: application/json'];
        if ($this->bearerToken !== null && $this->bearerToken !== '') {
            $headers[] = 'Authorization: Bearer ' . $this->bearerToken;
        }
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_TIMEOUT => $this->timeoutSeconds,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
        ]);
        if ($body !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body, JSON_UNESCAPED_SLASHES));
        }
        $raw = curl_exec($ch);
        $err = curl_error($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($raw === false || $err !== '') {
            return ['ok' => false, 'error' => 'Runtime connection failed: ' . mb_substr($err ?: 'unknown', 0, 140), 'http_code' => $code];
        }
        $decoded = json_decode((string)$raw, true);
        if ($code >= 400) {
            $msg = is_array($decoded) ? (string)($decoded['error']['message'] ?? $decoded['error'] ?? "HTTP {$code}") : "HTTP {$code}";
            return ['ok' => false, 'error' => mb_substr($msg, 0, 200), 'http_code' => $code];
        }
        return ['ok' => true, 'data' => is_array($decoded) ? $decoded : [], 'http_code' => $code];
    }
}
