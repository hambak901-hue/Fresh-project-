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
            unset($hardware['env'], $hardware['token'], $hardware['credential'], $hardware['node_token']);
            foreach (['last_error', 'last_exit_reason', 'last_stderr_tail', 'paused_reason'] as $diagKey) {
                if (isset($hardware[$diagKey]) && is_string($hardware[$diagKey])) {
                    $limit = $diagKey === 'last_stderr_tail' ? 2000 : 500;
                    $hardware[$diagKey] = mb_substr(NodePullQueueService::redactSecrets($hardware[$diagKey]), 0, $limit);
                }
            }
        }
        $deviceClassRaw = strtolower(trim((string)($body['device_class'] ?? '')));
        $hasDeviceMeta = $deviceClassRaw !== ''
            || array_key_exists('is_always_on', $body)
            || array_key_exists('accepts_tasks', $body)
            || array_key_exists('max_concurrent', $body)
            || array_key_exists('gpu_name', $body)
            || array_key_exists('storage_total_gb', $body)
            || array_key_exists('cpu_load_pct', $body)
            || array_key_exists('os_platform', $body)
            || array_key_exists('runtime_phase', $body)
            || array_key_exists('llama_running', $body)
            || array_key_exists('active_model', $body)
            || array_key_exists('last_error', $body)
            || array_key_exists('last_exit_code', $body)
            || array_key_exists('last_exit_reason', $body)
            || array_key_exists('last_stderr_tail', $body)
            || array_key_exists('restart_count', $body)
            || array_key_exists('auto_restart_allowed', $body)
            || array_key_exists('user_stopped', $body)
            || array_key_exists('standby_ready', $body)
            || array_key_exists('backend_load_ok', $body)
            || array_key_exists('backends_colocated_with_exe', $body)
            || array_key_exists('cpu_backends_installed', $body)
            || array_key_exists('gguf_inference_verified', $body)
            || array_key_exists('credential_auth_ok', $body)
            || array_key_exists('job_claim_auth_ok', $body)
            || array_key_exists('last_claim_ok_at', $body)
            || array_key_exists('last_auth_error', $body)
            || array_key_exists('last_auth_failure_at', $body);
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
            if (isset($body['runtime_phase'])) {
                $hardware['runtime_phase'] = mb_substr(trim((string)$body['runtime_phase']), 0, 48);
            }
            if (array_key_exists('llama_running', $body)) {
                $hardware['llama_running'] = !empty($body['llama_running']);
            }
            if (array_key_exists('standby_ready', $body)) {
                $hardware['standby_ready'] = !empty($body['standby_ready']);
            }
            if (array_key_exists('auto_restart_allowed', $body)) {
                $hardware['auto_restart_allowed'] = !empty($body['auto_restart_allowed']);
            }
            if (array_key_exists('user_stopped', $body)) {
                $hardware['user_stopped'] = !empty($body['user_stopped']);
            }
            if (array_key_exists('active_model', $body)) {
                $hardware['active_model'] = $body['active_model'] !== null ? mb_substr(basename(str_replace('\\', '/', trim((string)$body['active_model']))), 0, 180) : null;
            }
            if (array_key_exists('last_exit_code', $body)) {
                $hardware['last_exit_code'] = is_numeric($body['last_exit_code']) ? (int)$body['last_exit_code'] : null;
            }
            if (isset($body['restart_count']) && is_numeric($body['restart_count'])) {
                $hardware['restart_count'] = max(0, (int)$body['restart_count']);
            }
            if (array_key_exists('last_error', $body)) {
                $hardware['last_error'] = $body['last_error'] !== null ? mb_substr(NodePullQueueService::redactSecrets(trim((string)$body['last_error'])), 0, 500) : null;
            }
            if (array_key_exists('last_exit_reason', $body)) {
                $hardware['last_exit_reason'] = $body['last_exit_reason'] !== null ? mb_substr(NodePullQueueService::redactSecrets(trim((string)$body['last_exit_reason'])), 0, 500) : null;
            }
            if (array_key_exists('last_stderr_tail', $body)) {
                $hardware['last_stderr_tail'] = $body['last_stderr_tail'] !== null ? mb_substr(NodePullQueueService::redactSecrets(trim((string)$body['last_stderr_tail'])), 0, 2000) : null;
            }
            // Optional v1.2.2 Android backend verification telemetry (strictly sanitized)
            if (isset($body['cpu_backends_installed']) && is_array($body['cpu_backends_installed'])) {
                $backends = [];
                foreach (array_slice($body['cpu_backends_installed'], 0, 20) as $bn) {
                    $bs = basename(str_replace('\\', '/', trim((string)$bn)));
                    if ($bs !== '' && preg_match('/^[A-Za-z0-9._-]+\.so(\.[0-9]+)*$/i', $bs)) {
                        $backends[] = mb_substr($bs, 0, 120);
                    }
                }
                $hardware['cpu_backends_installed'] = $backends;
            }
            if (array_key_exists('cpu_backends_dir', $body)) {
                $hardware['cpu_backends_dir'] = $body['cpu_backends_dir'] !== null
                    ? mb_substr(basename(str_replace('\\', '/', trim((string)$body['cpu_backends_dir']))), 0, 48)
                    : null;
            }
            if (array_key_exists('backends_colocated_with_exe', $body)) {
                $hardware['backends_colocated_with_exe'] = $body['backends_colocated_with_exe'] === null ? null : (bool)$body['backends_colocated_with_exe'];
            }
            if (array_key_exists('backend_load_ok', $body)) {
                $hardware['backend_load_ok'] = $body['backend_load_ok'] === null ? null : (bool)$body['backend_load_ok'];
            }
            if (array_key_exists('loaded_backend_name', $body)) {
                $hardware['loaded_backend_name'] = $body['loaded_backend_name'] !== null
                    ? mb_substr(NodePullQueueService::redactSecrets(trim((string)$body['loaded_backend_name'])), 0, 80)
                    : null;
            }
            if (array_key_exists('backend_error', $body)) {
                $hardware['backend_error'] = $body['backend_error'] !== null
                    ? mb_substr(NodePullQueueService::redactSecrets(trim((string)$body['backend_error'])), 0, 400)
                    : null;
            }
            if (array_key_exists('backend_warning', $body)) {
                $hardware['backend_warning'] = $body['backend_warning'] !== null
                    ? mb_substr(NodePullQueueService::redactSecrets(trim((string)$body['backend_warning'])), 0, 400)
                    : null;
            }
            if (array_key_exists('gguf_inference_verified', $body)) {
                $hardware['gguf_inference_verified'] = !empty($body['gguf_inference_verified']);
            }
            if (array_key_exists('credential_auth_ok', $body)) {
                $hardware['credential_auth_ok'] = $body['credential_auth_ok'] === null ? null : (bool)$body['credential_auth_ok'];
            }
            if (array_key_exists('job_claim_auth_ok', $body)) {
                $hardware['job_claim_auth_ok'] = $body['job_claim_auth_ok'] === null ? null : (bool)$body['job_claim_auth_ok'];
            }
            if (array_key_exists('last_claim_ok_at', $body)) {
                $hardware['last_claim_ok_at'] = $body['last_claim_ok_at'] !== null && trim((string)$body['last_claim_ok_at']) !== ''
                    ? mb_substr(trim((string)$body['last_claim_ok_at']), 0, 48)
                    : ($hardware['last_claim_ok_at'] ?? null);
            }
            if (array_key_exists('last_auth_error', $body)) {
                $hardware['last_auth_error'] = $body['last_auth_error'] !== null && trim((string)$body['last_auth_error']) !== ''
                    ? mb_substr(NodePullQueueService::redactSecrets(trim((string)$body['last_auth_error'])), 0, 500)
                    : null;
            }
            if (array_key_exists('last_auth_failure_at', $body)) {
                $hardware['last_auth_failure_at'] = $body['last_auth_failure_at'] !== null && trim((string)$body['last_auth_failure_at']) !== ''
                    ? mb_substr(trim((string)$body['last_auth_failure_at']), 0, 48)
                    : null;
            }
            // If node explicitly reports a 401/NODE_AUTH_FAILED last_error without a newer claim success, record failure timestamp
            if (
                isset($hardware['last_error'])
                && is_string($hardware['last_error'])
                && \HambakTech\Services\PrivateAiStudio\RuntimeRouterService::isAuthFailureMessage($hardware['last_error'])
                && (($hardware['job_claim_auth_ok'] ?? null) !== true)
            ) {
                $hardware['job_claim_auth_ok'] = false;
                if (empty($hardware['last_auth_error'])) {
                    $hardware['last_auth_error'] = $hardware['last_error'];
                }
                if (empty($hardware['last_auth_failure_at'])) {
                    $hardware['last_auth_failure_at'] = gmdate('c');
                }
            }
            // This heartbeat endpoint itself passed authenticateNodeToken()
            if (($hardware['job_claim_auth_ok'] ?? null) !== false) {
                $hardware['credential_auth_ok'] = true;
            }
            // If node confirms job claim auth succeeded, clear any stale 401/NODE_AUTH_FAILED error
            if (($hardware['job_claim_auth_ok'] ?? null) === true) {
                $hardware['credential_auth_ok'] = true;
                $hardware['last_auth_error'] = null;
                $hardware['last_auth_failure_at'] = null;
                if (isset($hardware['last_error']) && is_string($hardware['last_error']) && \HambakTech\Services\PrivateAiStudio\RuntimeRouterService::isAuthFailureMessage($hardware['last_error'])) {
                    $hardware['last_error'] = null;
                }
            }
        }
        if ($localModelsRaw !== null) {
            $sanitizedLocal = [];
            $validLifecycle = ['downloaded', 'ready_to_load', 'loading', 'loaded', 'generating', 'unloaded', 'failed', 'insufficient_memory', 'unsupported'];
            foreach (array_slice($localModelsRaw, 0, 50) as $lm) {
                if (!is_array($lm)) {
                    continue;
                }
                $fn = basename(str_replace('\\', '/', trim((string)($lm['filename'] ?? ''))));
                if ($fn === '') {
                    continue;
                }
                $lcRaw = strtolower(trim((string)($lm['lifecycle_state'] ?? '')));
                $sanitizedLocal[] = [
                    'filename' => mb_substr($fn, 0, 180),
                    'size_mb' => isset($lm['size_mb']) && is_numeric($lm['size_mb']) ? round((float)$lm['size_mb'], 2) : null,
                    'architecture' => isset($lm['architecture']) ? mb_substr(trim((string)$lm['architecture']), 0, 48) : null,
                    'quantization' => isset($lm['quantization']) ? mb_substr(trim((string)$lm['quantization']), 0, 32) : null,
                    'context_length' => isset($lm['context_length']) && is_numeric($lm['context_length']) ? (int)$lm['context_length'] : null,
                    'is_mmproj' => !empty($lm['is_mmproj']),
                    'standalone_llm' => !empty($lm['standalone_llm']),
                    'lifecycle_state' => in_array($lcRaw, $validLifecycle, true) ? $lcRaw : null,
                    'sha256_verified' => array_key_exists('sha256_verified', $lm) ? (bool)$lm['sha256_verified'] : null,
                    'sha256' => isset($lm['sha256']) && preg_match('/^[a-fA-F0-9]{64}$/', (string)$lm['sha256']) ? strtolower((string)$lm['sha256']) : null,
                    'inference_verified' => array_key_exists('inference_verified', $lm) ? (bool)$lm['inference_verified'] : null,
                    'error_message' => isset($lm['error_message']) && $lm['error_message'] !== null ? mb_substr(NodePullQueueService::redactSecrets(trim((string)$lm['error_message'])), 0, 400) : null,
                    'fit' => isset($lm['fit']) && is_array($lm['fit']) ? $lm['fit'] : null,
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
        $body = $request->getBody() ?: [];
        $commandsOnly = !empty($body['commands_only']);
        // Refresh heartbeat AND record confirmed job-claim authentication state
        $hw = json_decode((string)($node['hardware_json'] ?? '{}'), true);
        if (!is_array($hw)) {
            $hw = [];
        }
        $hwChanged = (($hw['job_claim_auth_ok'] ?? null) !== true)
            || !empty($hw['last_auth_error'])
            || !empty($hw['last_auth_failure_at'])
            || (isset($hw['last_error']) && is_string($hw['last_error']) && \HambakTech\Services\PrivateAiStudio\RuntimeRouterService::isAuthFailureMessage($hw['last_error']));
        $nowUtc = gmdate('c');
        $prevClaimTs = isset($hw['last_claim_ok_at']) ? strtotime((string)$hw['last_claim_ok_at']) : false;
        if ($hwChanged || $prevClaimTs === false || (time() - $prevClaimTs) >= 10) {
            $hw['credential_auth_ok'] = true;
            $hw['job_claim_auth_ok'] = true;
            $hw['last_claim_ok_at'] = $nowUtc;
            $hw['last_auth_error'] = null;
            $hw['last_auth_failure_at'] = null;
            if (isset($hw['last_error']) && is_string($hw['last_error']) && \HambakTech\Services\PrivateAiStudio\RuntimeRouterService::isAuthFailureMessage($hw['last_error'])) {
                $hw['last_error'] = null;
            }
            $this->db->execute(
                'UPDATE ai_runtime_nodes SET status = "online", last_heartbeat_at = NOW(), hardware_json = :hw WHERE id = :id',
                ['hw' => json_encode($hw, JSON_UNESCAPED_SLASHES), 'id' => $nodeId]
            );
        } else {
            $this->db->execute('UPDATE ai_runtime_nodes SET status = "online", last_heartbeat_at = NOW() WHERE id = :id', ['id' => $nodeId]);
        }
        $job = NodePullQueueService::claimNextJob($this->db, $nodeId, $commandsOnly);
        Response::success(['job' => $job, 'commands_only' => $commandsOnly]);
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
        $fullContent = array_key_exists('full_content', $body) && is_string($body['full_content']) ? $body['full_content'] : null;
        $tps = isset($body['tokens_per_sec']) && is_numeric($body['tokens_per_sec']) ? (float)$body['tokens_per_sec'] : null;
        $compTok = isset($body['completion_tokens']) && is_numeric($body['completion_tokens']) ? (int)$body['completion_tokens'] : null;

        $this->db->execute('UPDATE ai_runtime_nodes SET status = "online", last_heartbeat_at = NOW() WHERE id = :id', ['id' => (string)$node['id']]);
        $res = NodePullQueueService::appendChunk($this->db, (string)$node['id'], $jobId, $delta, $tps, $compTok, $fullContent);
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

