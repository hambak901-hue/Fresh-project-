<?php
/**
 * @file DisconnectedRuntimeAdapter.php
 * Honest default adapter for Shared Hosting Management Mode when no inference node is connected.
 * Guarantees server-side generation is explicitly reported as unavailable (never faked).
 */

declare(strict_types=1);

namespace HambakTech\Services\PrivateAiStudio;

class DisconnectedRuntimeAdapter implements LlmRuntimeAdapterInterface
{
    public function health(): array
    {
        return [
            'status' => 'offline',
            'mode' => 'shared_hosting_management',
            'runtime_type' => 'none',
            'runtime_version' => null,
            'message' => 'No inference node is connected. Shared hosting can manage models, storage, metadata, and project tools, but server-side model generation is unavailable until a compatible local, VPS, or GPU node is registered.',
            'loaded_models' => [],
            'queue_depth' => 0,
            'hardware' => null,
            'checked_at_utc' => gmdate('c'),
        ];
    }

    public function inspectModel(array $model): array
    {
        return [
            'compatibility_status' => 'no_node_connected',
            'compatible' => false,
            'reason' => 'Model is stored in the registry, but no inference node is currently connected to verify runtime loading or execute inference.',
            'estimated_ram_mb' => PrivateAiStudioService::estimateModelRamMb($model),
        ];
    }

    public function loadModel(array $model, array $options = []): array
    {
        return [
            'ok' => false,
            'status' => 'unavailable',
            'code' => 'RUNTIME_NODE_DISCONNECTED',
            'message' => 'Cannot load model: no inference node is connected.',
        ];
    }

    public function unloadModel(string $runtimeModelId): array
    {
        return [
            'ok' => false,
            'status' => 'unavailable',
            'code' => 'RUNTIME_NODE_DISCONNECTED',
            'message' => 'No inference node is connected.',
        ];
    }

    public function listLoadedModels(): array
    {
        return [];
    }

    public function generate(array $request): array
    {
        return [
            'ok' => false,
            'status' => 'unavailable',
            'is_mock' => false,
            'code' => 'RUNTIME_NODE_DISCONNECTED',
            'content' => 'Inference is unavailable because no compatible runtime node is currently connected. Upload and validate models now, connect a local/VPS/GPU runtime node to run real inference, or switch explicitly to the labelled Mock Test adapter for UI testing only.',
            'token_count' => 0,
            'latency_ms' => 0,
        ];
    }

    public function stop(string $requestId): bool
    {
        return false;
    }
}
