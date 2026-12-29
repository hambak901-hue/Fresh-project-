<?php
/**
 * @file LlmRuntimeAdapterInterface.php
 * Provider-neutral runtime adapter contract for HAMBAK Private AI & LLM Development Studio.
 * Keeps controllers and UI strictly decoupled from llama.cpp, Ollama, vLLM, or any single vendor.
 */

declare(strict_types=1);

namespace HambakTech\Services\PrivateAiStudio;

interface LlmRuntimeAdapterInterface
{
    /**
     * Check live node health, version, hardware resources, and queue depth.
     * @return array<string, mixed>
     */
    public function health(): array;

    /**
     * Evaluate whether a registered model fits and matches this runtime adapter.
     * @param array<string, mixed> $model
     * @return array<string, mixed>
     */
    public function inspectModel(array $model): array;

    /**
     * Request model load on the runtime node.
     * @param array<string, mixed> $model
     * @param array<string, mixed> $options
     * @return array<string, mixed>
     */
    public function loadModel(array $model, array $options = []): array;

    /**
     * Unload a model from the runtime node.
     * @return array<string, mixed>
     */
    public function unloadModel(string $runtimeModelId): array;

    /**
     * List models currently loaded in memory on this node.
     * @return array<int, array<string, mixed>>
     */
    public function listLoadedModels(): array;

    /**
     * Generate a response (never fabricates model output when unavailable).
     * @param array<string, mixed> $request
     * @return array<string, mixed>
     */
    public function generate(array $request): array;

    /**
     * Cancel an active generation request when supported by the runtime.
     */
    public function stop(string $requestId): bool;
}
