<?php
/**
 * @file NodeQueueController.php
 * Authenticated outbound-pull API for HAMBAK Private AI Node (Windows CPU llama.cpp).
 * Route prefix: /api/node/v1/*
 * Auth: Authorization: Bearer hbk_node_... verified strictly against SHA-256 hash in ai_runtime_nodes.
 * Never exposes .env secrets, customer PII, wallet data, or model weight files.
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\PrivateAiStudio\NodePullQueueService;
use Throwable;

class NodeQueueController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    /**
     * @return array<string, mixed>
     */
    private function requireNode(Request $request): array
    {
        $authHeader = (string)($request->header('Authorization') ?? ($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? ''));
        $token = '';
        if (preg_match('/^Bearer\s+(.+)$/i', trim($authHeader), $m)) {
            $token = trim($m[1]);
        }
        if ($token === '') {
            $token = trim((string)($request->header('X-Hambak-Node-Token') ?? ''));
        }
        $node = NodePullQueueService::authenticateNodeToken($this->db, $token);
        if (!$node) {
            Response::error('Invalid, missing, or revoked runtime node credential.', 401, null, 'NODE_AUTH_FAILED');
        }
        return $node;
    }

    /**
     * POST /api/node/v1/heartbeat
     */
    public function heartbeat(Request $request): void
    {
        $node = $this->requireNode($request);
        $body = $request->getBody() ?: [];
        $nodeId = (string)$node['id'];

        $hardware = is_array($body['hardware'] ?? null) ? $body['hardware'] : null;
        $loadedModels = is_array($body['loaded_models'] ?? null) ? $body['loaded_models'] : null;
        $localModelsRaw = is_array($body['local_models'] ?? null) ? $body['local_models'] : null;
        $version = isset($body['runtime_version']) ? mb_substr(trim((string)$body['runtime_version']), 0, 64) : null;
        $queueDepth = max(0, (int)($body['active_requests'] ?? $body['queue_depth'] ?? 0));

        // Never store unexpected secrets sent in heartbeat telemetry
        if ($hardware !== null) {
            unset($hardware['env'], $hardware['token'], $hardware['credential']);
        }
        $deviceClassRaw = strtolower(trim((string)($body['device_class'] ?? '')));
        $hasDeviceMeta = $deviceClassRaw !== ''
            || array_key_exists('is_always_on', $body)
            || array_key_exists('accepts_tasks', $body)
            || array_key_exists('max_concurrent', $body)
            || array_key_exists('gpu_name', $body)
            || array_key_exists('storage_total_gb', $body)
            || array_key_exists('cpu_load_pct', $body)
            || array_key_exists('os_platform', $body);
        if ($hasDeviceMeta || $localModelsRaw !== null) {
            if ($hardware === null) {
                $existingHw = json_decode((string)($node['hardware_json'] ?? '{}'), true);
                $hardware = is_array($existingHw) ? $existingHw : [];
            }
            if ($deviceClassRaw !== '' && in_array($deviceClassRaw, \HambakTech\Services\PrivateAiStudio\RuntimeRouterService::VALID_DEVICE_CLASSES, true)) {
                $hardware['device_class'] = $deviceClassRaw;
            }
            if (array_key_exists('is_always_on', $body)) {
                $hardware['is_always_on'] = !empty($body['is_always_on']);
            }
            if (array_key_exists('accepts_tasks', $body)) {
                $hardware['accepts_tasks'] = !empty($body['accepts_tasks']);
            }
            if (isset($body['max_concurrent']) && is_numeric($body['max_concurrent'])) {
                $hardware['max_concurrent'] = max(1, min(32, (int)$body['max_concurrent']));
            }
            if (isset($body['cpu_load_pct']) && is_numeric($body['cpu_load_pct'])) {
                $hardware['cpu_load_pct'] = round(max(0.0, min(100.0, (float)$body['cpu_load_pct'])), 1);
            }
            if (isset($body['storage_total_gb']) && is_numeric($body['storage_total_gb'])) {
                $hardware['storage_total_gb'] = round(max(0.0, (float)$body['storage_total_gb']), 2);
            }
            if (isset($body['gpu_name'])) {
                $hardware['gpu_name'] = mb_substr(trim((string)$body['gpu_name']), 0, 120);
            }
            if (isset($body['gpu_vram_total_gb']) && is_numeric($body['gpu_vram_total_gb'])) {
                $hardware['gpu_vram_total_gb'] = round(max(0.0, (float)$body['gpu_vram_total_gb']), 2);
            }
            if (isset($body['gpu_vram_free_gb']) && is_numeric($body['gpu_vram_free_gb'])) {
                $hardware['gpu_vram_free_gb'] = round(max(0.0, (float)$body['gpu_vram_free_gb']), 2);
            }
            if (isset($body['os_platform'])) {
                $hardware['os_platform'] = mb_substr(trim((string)$body['os_platform']), 0, 120);
            }
        }
        if ($localModelsRaw !== null) {
            $sanitizedLocal = [];
            foreach (array_slice($localModelsRaw, 0, 50) as $lm) {
                if (!is_array($lm)) {
                    continue;
                }
                $fn = basename(str_replace('\\', '/', trim((string)($lm['filename'] ?? ''))));
                if ($fn === '') {
                    continue;
                }
                $sanitizedLocal[] = [
                    'filename' => mb_substr($fn, 0, 180),
                    'size_mb' => isset($lm['size_mb']) && is_numeric($lm['size_mb']) ? round((float)$lm['size_mb'], 2) : null,
                    'architecture' => isset($lm['architecture']) ? mb_substr(trim((string)$lm['architecture']), 0, 48) : null,
                    'quantization' => isset($lm['quantization']) ? mb_substr(trim((string)$lm['quantization']), 0, 32) : null,
                    'is_mmproj' => !empty($lm['is_mmproj']),
                    'standalone_llm' => !empty($lm['standalone_llm']),
                ];
            }
            $hardware['local_models'] = $sanitizedLocal;
            $hardware['local_models_updated_at'] = gmdate('c');
        }

        $this->db->execute(
            'UPDATE ai_runtime_nodes
             SET status = "online",
                 last_heartbeat_at = NOW(),
                 runtime_version = COALESCE(:rv, runtime_version),
                 hardware_json = COALESCE(:hw, hardware_json),
                 loaded_models_json = COALESCE(:lm, loaded_models_json),
                 queue_depth = :qd
             WHERE id = :id',
            [
                'rv' => $version ?: null,
                'hw' => $hardware !== null ? json_encode($hardware, JSON_UNESCAPED_SLASHES) : null,
                'lm' => $loadedModels !== null ? json_encode($loadedModels, JSON_UNESCAPED_SLASHES) : null,
                'qd' => $queueDepth,
                'id' => $nodeId,
            ]
        );

        NodePullQueueService::markStaleNodesOffline($this->db);
        $pendingRow = $this->db->fetchOne(
            "SELECT COUNT(*) AS cnt FROM ai_inference_jobs
             WHERE status = 'queued' AND cancel_requested = 0
               AND (node_id IS NULL OR node_id = '' OR node_id = :nid)",
            ['nid' => $nodeId]
        );

        Response::success([
            'node_id' => $nodeId,
            'status' => 'online',
            'server_time_utc' => gmdate('c'),
            'pending_jobs' => (int)($pendingRow['cnt'] ?? 0),
            'heartbeat_timeout_sec' => NodePullQueueService::HEARTBEAT_TIMEOUT_SEC,
        ]);
    }

    /**
     * POST /api/node/v1/jobs/claim
     */
    public function claimJob(Request $request): void
    {
        $node = $this->requireNode($request);
        $nodeId = (string)$node['id'];
        // Refresh heartbeat on active poll
        $this->db->execute('UPDATE ai_runtime_nodes SET status = "online", last_heartbeat_at = NOW() WHERE id = :id', ['id' => $nodeId]);
        $job = NodePullQueueService::claimNextJob($this->db, $nodeId);
        Response::success(['job' => $job]);
    }

    /**
     * POST /api/node/v1/jobs/:id/chunk
     */
    public function pushChunk(Request $request, array $params = []): void
    {
        $node = $this->requireNode($request);
        $jobId = trim((string)($params['id'] ?? ''));
        $body = $request->getBody() ?: [];
        $delta = (string)($body['delta'] ?? '');
        $tps = isset($body['tokens_per_sec']) && is_numeric($body['tokens_per_sec']) ? (float)$body['tokens_per_sec'] : null;
        $compTok = isset($body['completion_tokens']) && is_numeric($body['completion_tokens']) ? (int)$body['completion_tokens'] : null;

        $this->db->execute('UPDATE ai_runtime_nodes SET status = "online", last_heartbeat_at = NOW() WHERE id = :id', ['id' => (string)$node['id']]);
        $res = NodePullQueueService::appendChunk($this->db, (string)$node['id'], $jobId, $delta, $tps, $compTok);
        if (empty($res['ok'])) {
            Response::error((string)($res['error'] ?? 'Unable to append chunk.'), 409, $res);
        }
        Response::success($res);
    }

    /**
     * POST /api/node/v1/jobs/:id/complete
     */
    public function completeJob(Request $request, array $params = []): void
    {
        $node = $this->requireNode($request);
        $jobId = trim((string)($params['id'] ?? ''));
        $body = $request->getBody() ?: [];
        $res = NodePullQueueService::completeJob($this->db, (string)$node['id'], $jobId, $body);
        if (empty($res['ok'])) {
            Response::error((string)($res['error'] ?? 'Unable to complete job.'), 409, $res);
        }
        Response::success($res);
    }

    /**
     * POST /api/node/v1/jobs/:id/fail
     */
    public function failJob(Request $request, array $params = []): void
    {
        $node = $this->requireNode($request);
        $jobId = trim((string)($params['id'] ?? ''));
        $body = $request->getBody() ?: [];
        $err = (string)($body['error'] ?? $body['error_message'] ?? 'Unknown node error.');
        $res = NodePullQueueService::failJob($this->db, (string)$node['id'], $jobId, $err);
        if (empty($res['ok'])) {
            Response::error((string)($res['error'] ?? 'Unable to record failure.'), 409, $res);
        }
        Response::success($res);
    }

    /**
     * GET /api/node/v1/models
     * Returns metadata list with download readiness — never exposes server credentials or paths.
     */
    public function listRegisteredModels(Request $request): void
    {
        $this->requireNode($request);
        try {
            $models = $this->db->fetchAll(
                'SELECT id, name, alias, architecture, parameter_count, format, quantization, context_length, licence, checksum_sha256, storage_key, size_bytes, status, validation_notes
                 FROM ai_models
                 ORDER BY created_at DESC'
            );
            $filesByModel = [];
            try {
                foreach ($this->db->fetchAll('SELECT model_id, relative_name FROM ai_model_files') as $fr) {
                    $filesByModel[(string)$fr['model_id']] = $fr;
                }
            } catch (Throwable) {
            }
            $out = [];
            foreach ($models as $m) {
                $resolved = PrivateAiStudioController::resolveVerifiedModelPath($m);
                $arch = strtolower((string)($m['architecture'] ?? ''));
                $nameLow = strtolower((string)($m['name'] ?? ''));
                $isMmproj = in_array($arch, ['mmproj_clip', 'clip', 'mmproj', 'vision'], true) || str_contains($nameLow, 'mmproj');
                $origName = PrivateAiStudioController::resolveDownloadFilename($m, $filesByModel[(string)$m['id']] ?? null);
                unset($m['storage_key']);
                $m['original_filename'] = $origName;
                $m['download_ready'] = !empty($resolved['ok']) && (int)($resolved['size_bytes'] ?? 0) > 0;
                $m['actual_size_bytes'] = (int)($resolved['size_bytes'] ?? 0);
                $m['is_mmproj'] = $isMmproj;
                $m['download_endpoint'] = '/api/node/v1/models/' . rawurlencode((string)$m['id']) . '/download';
                $m['download_recommended_chunk_bytes'] = 16 * 1024 * 1024;
                $out[] = $m;
            }
            Response::success(['models' => $out]);
        } catch (Throwable $e) {
            Response::error('Failed to list registered models: ' . $e->getMessage(), 500);
        }
    }

    /**
     * GET /api/node/v1/models/:id/download
     * Authenticated outbound model pull for the connected Windows node (SHA-256 node token required).
     */
    public function downloadModel(Request $request, array $params = []): void
    {
        $this->requireNode($request);
        $id = trim((string)($params['id'] ?? ''));
        if ($id === '') {
            Response::error('Model id is required.', 422);
        }
        $model = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$model) {
            Response::notFound('Model not found.');
        }
        PrivateAiStudioController::streamModelFileResponse($this->db, $model);
    }

    /**
     * GET /api/node/v1/runtime/manifest
     * Returns versioned ABI/ISA runtime binary catalogue (no secrets or server paths).
     */
    public function runtimeManifest(Request $request): void
    {
        $this->requireNode($request);
        $manifest = \HambakTech\Services\PrivateAiStudio\RuntimeBinaryCatalogService::getManifest();
        Response::success($manifest);
    }

    /**
     * GET /api/node/v1/runtime/download/:id
     * Authenticated HTTP Range-capable runtime artifact download.
     */
    public function downloadRuntimeArtifact(Request $request, array $params = []): void
    {
        $this->requireNode($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = \HambakTech\Services\PrivateAiStudio\RuntimeBinaryCatalogService::streamArtifact($id);
        if (empty($res['ok'])) {
            Response::error((string)($res['error'] ?? 'Artifact unavailable.'), (int)($res['status'] ?? 404));
        }
    }
}

