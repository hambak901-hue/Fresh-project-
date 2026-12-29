<?php
/**
 * @file BrowserWebLlmRuntimeAdapter.php
 * Provider-neutral adapter representing the Zero-Cloud-Compute in-browser WebLLM / MLC runtime.
 *
 * Architectural guarantee:
 * - PHP / cPanel NEVER executes neural-network inference for this runtime.
 * - Inference runs strictly inside the administrator's browser Web Worker using WebGPU.
 * - Remote adapters (llama.cpp, Ollama, vLLM) remain completely intact alongside this adapter.
 */

declare(strict_types=1);

namespace HambakTech\Services\PrivateAiStudio;

class BrowserWebLlmRuntimeAdapter implements LlmRuntimeAdapterInterface
{
    public function health(): array
    {
        return [
            'status' => 'client_managed',
            'mode' => 'browser_webllm',
            'runtime_type' => 'browser_webllm',
            'runtime_version' => '@mlc-ai/web-llm',
            'server_executes_inference' => false,
            'message' => 'Zero-Cloud-Compute Browser Runtime executes inside the administrator browser via WebGPU. cPanel serves dashboard & metadata only; PHP never runs model inference.',
            'checked_at_utc' => gmdate('c'),
        ];
    }

    public function inspectModel(array $model): array
    {
        $report = PrivateAiStudioService::evaluateBrowserPreparation($model);
        return [
            'compatible' => !empty($report['browser_ready']),
            'compatibility_status' => !empty($report['browser_ready']) ? 'compatible' : 'conversion_required',
            'reason' => (string)($report['summary'] ?? ''),
            'estimated_ram_mb' => (int)($report['required_vram_mb'] ?? 0),
            'original_format' => (string)($report['original_format'] ?? 'unknown'),
            'prepared_format' => (string)($report['prepared_format'] ?? 'mlc-webgpu'),
        ];
    }

    public function loadModel(array $model, array $options = []): array
    {
        return [
            'loaded' => false,
            'status' => 'client_action_required',
            'message' => 'Browser models load directly inside your browser Web Worker via "Load on This Device". PHP cannot load WebGPU weights on the server.',
        ];
    }

    public function unloadModel(string $runtimeModelId): array
    {
        return [
            'unloaded' => false,
            'status' => 'client_action_required',
            'message' => 'Use "Unload Model" inside AI Studio to release WebGPU memory on your device.',
        ];
    }

    public function listLoadedModels(): array
    {
        return [];
    }

    public function generate(array $request): array
    {
        return [
            'status' => 'client_action_required',
            'is_mock' => false,
            'runtime_mode' => 'local_browser_webllm',
            'model_name' => (string)($request['model_name'] ?? 'Local Browser Model'),
            'content' => 'Browser WebLLM generation must run directly inside the administrator browser session using WebGPU. Select "Local Browser Model (This Device)" in AI Studio Chat to execute locally with zero cloud compute.',
            'token_count' => 0,
            'latency_ms' => 0,
        ];
    }

    public function stop(string $requestId): bool
    {
        return false;
    }
}
