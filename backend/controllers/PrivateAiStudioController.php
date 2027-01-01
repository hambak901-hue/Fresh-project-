<?php
/**
 * @file PrivateAiStudioController.php
 * Strictly superadmin-only REST controller for HAMBAK Private AI & LLM Development Studio.
 * Route prefix: /api/admin/ai/* (matches PDF Specification Section 12).
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\SchemaSync;
use HambakTech\Services\PrivateAiStudio\GgufMetadataInspector;
use HambakTech\Services\PrivateAiStudio\NodePullQueueService;
use HambakTech\Services\PrivateAiStudio\OpenAiCompatibleRuntimeAdapter;
use HambakTech\Services\PrivateAiStudio\PrivateAiKnowledgeService;
use HambakTech\Services\PrivateAiStudio\PrivateAiStudioService;
use HambakTech\Services\PrivateAiStudio\RuntimeRouterService;
use Throwable;
use ZipArchive;

class PrivateAiStudioController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    /**
     * Strictly superadmin-only gate; blocks customers, agents, support, and non-superadmin staff.
     * @return array<string, mixed>
     */
    private function requireSuperAdmin(Request $request): array
    {
        $user = Auth::requireAuth($request);
        $role = strtolower(trim((string)($user['role'] ?? '')));
        if (!in_array($role, ['superadmin', 'super_admin'], true)) {
            Response::error('Access denied. Private AI Development Studio is restricted to Super Admin accounts.', 403, null, 'SUPERADMIN_REQUIRED');
        }
        SchemaSync::syncPrivateAiStudioSchema($this->db);
        return $user;
    }

    public function overview(Request $request): void
    {
        $this->requireSuperAdmin($request);
        PrivateAiStudioService::ensureRuntimeNodeBearerColumn($this->db);
        NodePullQueueService::markStaleNodesOffline($this->db);
        $nodes = $this->db->fetchAll(
            'SELECT id, name, mode, endpoint_url, credential_hint, (outbound_bearer_encrypted IS NOT NULL AND outbound_bearer_encrypted <> "") AS has_outbound_bearer, runtime_type, runtime_version, hardware_json, loaded_models_json, queue_depth, is_external_api, status, last_heartbeat_at, revoked_at, created_at
             FROM ai_runtime_nodes ORDER BY created_at DESC'
        );
        $models = $this->enrichModelsForLibrary($this->db->fetchAll('SELECT * FROM ai_models ORDER BY created_at DESC'), $nodes);
        $settings = PrivateAiStudioService::getSettings($this->db);
        $hosting = PrivateAiStudioService::getHostingCapabilities();
        $usedStorageBytes = 0;
        foreach ($models as $m) {
            $usedStorageBytes += max(0, (int)(!empty($m['file_exists']) ? ($m['actual_size_bytes'] ?? 0) : ($m['size_bytes'] ?? 0)));
        }
        $quotaMb = max(0, (int)($settings['storage_quota_mb'] ?? 0));
        $hosting['used_storage_bytes'] = $usedStorageBytes;
        $hosting['quota_bytes'] = $quotaMb > 0 ? $quotaMb * 1024 * 1024 : 0;
        $pendingToolApprovals = 0;
        try {
            $paRow = $this->db->fetchOne('SELECT COUNT(*) AS cnt FROM ai_tool_runs WHERE status = "pending_approval"');
            $pendingToolApprovals = (int)($paRow['cnt'] ?? 0);
        } catch (Throwable) {
        }
        Response::success([
            'hosting' => $hosting,
            'hardware' => PrivateAiStudioService::probeServerHardware(),
            'scaling_matrix' => PrivateAiStudioService::getScalingMatrix(),
            'settings' => $settings,
            'models_count' => count($models),
            'nodes_count' => count($nodes),
            'online_nodes' => count(array_filter(
                $nodes,
                static fn(array $n): bool => ($n['runtime_type'] ?? '') === 'llama_cpp_pull'
                    ? NodePullQueueService::isNodeFreshlyOnline($n)
                    : ($n['status'] ?? '') === 'online'
            )),
            'pending_tool_approvals' => $pendingToolApprovals,
            'models' => $models,
            'nodes' => $nodes,
        ]);
    }

    public function initUpload(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        try {
            $session = PrivateAiStudioService::initUpload($this->db, (string)$user['id'], $request->getBody() ?: [], $request);
            Response::success(['upload' => $session], 'Upload session created', 201);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    public function listUploads(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $uploads = PrivateAiStudioService::listUploadSessions($this->db, (string)$user['id']);
        Response::success(['uploads' => $uploads]);
    }

    public function cancelUpload(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $uploadId = (string)($params['upload_id'] ?? '');
        $cancelled = PrivateAiStudioService::cancelUpload($this->db, (string)$user['id'], $uploadId, $request);
        if (!$cancelled) {
            Response::notFound('Active upload session not found.');
        }
        Response::success(['cancelled' => true, 'upload_id' => $uploadId]);
    }

    public function uploadChunk(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $uploadId = (string)($params['upload_id'] ?? '');
        $chunkNo = (int)($params['chunk_no'] ?? -1);
        $input = null;
        if (!empty($_FILES['chunk']['tmp_name']) && is_uploaded_file((string)$_FILES['chunk']['tmp_name'])) {
            $input = @fopen((string)$_FILES['chunk']['tmp_name'], 'rb');
        } else {
            $input = @fopen('php://input', 'rb');
        }
        if ($input === false) {
            Response::error('Unable to read uploaded chunk stream.', 422);
        }
        try {
            $res = PrivateAiStudioService::putUploadChunkStream($this->db, (string)$user['id'], $uploadId, $chunkNo, $input);
            Response::success($res, 'Chunk stored');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        } finally {
            if (is_resource($input)) {
                fclose($input);
            }
        }
    }

    public function completeUpload(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        try {
            $model = PrivateAiStudioService::completeUpload(
                $this->db,
                (string)$user['id'],
                (string)($params['upload_id'] ?? ''),
                $request,
                $request->getBody() ?: []
            );
            Response::success(['model' => $model], 'Model verified and registered (not running until loaded on a node)', 201);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    public function listModels(Request $request): void
    {
        $this->requireSuperAdmin($request);
        NodePullQueueService::markStaleNodesOffline($this->db);
        $nodes = $this->db->fetchAll(
            'SELECT id, name, runtime_type, status, hardware_json, loaded_models_json, last_heartbeat_at FROM ai_runtime_nodes WHERE status <> "revoked"'
        );
        $rawModels = $this->db->fetchAll('SELECT * FROM ai_models ORDER BY created_at DESC');
        $models = $this->enrichModelsForLibrary($rawModels, $nodes);
        Response::success([
            'models' => $models,
            'node_detected_models' => $this->collectUnregisteredNodeModels($models, $nodes),
        ]);
    }

    public function getModel(Request $request, array $params = []): void
    {
        $this->requireSuperAdmin($request);
        $id = (string)($params['id'] ?? '');
        $model = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$model) {
            Response::notFound('Model not found.');
        }
        $files = $this->db->fetchAll('SELECT * FROM ai_model_files WHERE model_id = :id', ['id' => $id]);
        $profiles = $this->db->fetchAll('SELECT * FROM ai_runtime_profiles WHERE model_id = :id', ['id' => $id]);
        Response::success(['model' => $model, 'files' => $files, 'profiles' => $profiles]);
    }

    public function validateModel(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = (string)($params['id'] ?? '');
        $model = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$model) {
            Response::notFound('Model not found.');
        }
        $node = $this->db->fetchOne('SELECT * FROM ai_runtime_nodes WHERE status = "online" ORDER BY last_heartbeat_at DESC LIMIT 1');
        $settings = PrivateAiStudioService::getSettings($this->db);
        $adapter = PrivateAiStudioService::resolveAdapterForNode($node, null, !empty($settings['private_local_models_only']));
        $report = $adapter->inspectModel($model);
        $hardwareReport = PrivateAiStudioService::evaluateHardwareCompatibility($model, $node);
        $nextStatus = $report['compatible'] ? 'ready_to_configure' : 'compatibility_checked';
        $this->db->execute(
            'UPDATE ai_models SET status = :st, validation_notes = :notes WHERE id = :id',
            ['st' => $nextStatus, 'notes' => (string)($hardwareReport['explanation'] ?? $report['reason'] ?? ''), 'id' => $id]
        );
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'model_validated', 'model', $id, ['status' => $model['status']], $report, $request);
        $updatedModel = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        Response::success(['model' => $updatedModel, 'report' => $report, 'hardware_report' => $hardwareReport, 'model_status' => $nextStatus]);
    }

    public function deleteModel(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = (string)($params['id'] ?? '');
        $model = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$model) {
            Response::notFound('Model not found.');
        }

        // Protect models currently loaded on an online node or referenced by queued/running inference jobs
        $inUseReasons = $this->checkModelInUse($model);
        if (!empty($inUseReasons)) {
            Response::error(
                'Cannot remove server copy while model is in use: ' . implode('; ', $inUseReasons),
                409,
                ['in_use_reasons' => $inUseReasons],
                'MODEL_IN_USE'
            );
        }

        $fileRemoved = false;
        $freedBytes = 0;
        $resolved = self::resolveVerifiedModelPath($model);
        if (!empty($resolved['ok']) && !empty($resolved['path']) && is_file($resolved['path'])) {
            $freedBytes = (int)(@filesize($resolved['path']) ?: 0);
            $fileRemoved = @unlink($resolved['path']);
        }

        try {
            $this->db->execute('DELETE FROM ai_model_files WHERE model_id = :id', ['id' => $id]);
        } catch (Throwable) {
        }
        $this->db->execute('DELETE FROM ai_models WHERE id = :id', ['id' => $id]);
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'model_deleted', 'model', $id, ['name' => $model['name'], 'storage_key' => $model['storage_key'] ?? null], [
            'file_removed' => $fileRemoved,
            'freed_bytes' => $freedBytes,
        ], $request);
        Response::success(['deleted' => true, 'id' => $id, 'file_removed' => $fileRemoved, 'freed_bytes' => $freedBytes]);
    }

    public function listNodes(Request $request): void
    {
        $this->requireSuperAdmin($request);
        PrivateAiStudioService::ensureRuntimeNodeBearerColumn($this->db);
        NodePullQueueService::markStaleNodesOffline($this->db);
        $nodes = $this->db->fetchAll(
            'SELECT id, name, mode, endpoint_url, credential_hint, (outbound_bearer_encrypted IS NOT NULL AND outbound_bearer_encrypted <> "") AS has_outbound_bearer, runtime_type, runtime_version, hardware_json, loaded_models_json, queue_depth, is_external_api, status, last_heartbeat_at, revoked_at, created_at
             FROM ai_runtime_nodes ORDER BY created_at DESC'
        );
        $enriched = array_map(static fn(array $n): array => array_merge($n, RuntimeRouterService::enrichNode($n)), $nodes);
        Response::success(['nodes' => $enriched]);
    }

    /**
     * GET /api/admin/ai/devices
     * Unified device & runtime management overview (always-on server, HP, Toshiba, optional Android).
     */
    public function listDevices(Request $request): void
    {
        $this->requireSuperAdmin($request);
        PrivateAiStudioService::ensureRuntimeNodeBearerColumn($this->db);
        NodePullQueueService::markStaleNodesOffline($this->db);
        $rows = $this->db->fetchAll(
            'SELECT id, name, mode, endpoint_url, credential_hint, (outbound_bearer_encrypted IS NOT NULL AND outbound_bearer_encrypted <> "") AS has_outbound_bearer, runtime_type, runtime_version, hardware_json, loaded_models_json, queue_depth, is_external_api, status, last_heartbeat_at, revoked_at, created_at
             FROM ai_runtime_nodes
             ORDER BY created_at DESC'
        );
        $devices = array_map(static fn(array $n): array => RuntimeRouterService::enrichNode($n), $rows);
        $infra = RuntimeRouterService::buildInfrastructureStatus($devices);

        $recentJobs = [];
        try {
            $recentJobs = $this->db->fetchAll(
                'SELECT id, request_source, conversation_id, node_id, model_id, model_name, runtime_type,
                        status, prompt_tokens, completion_tokens, total_tokens, tokens_per_sec, latency_ms,
                        error_message, created_at, completed_at
                 FROM ai_inference_jobs
                 ORDER BY created_at DESC
                 LIMIT 20'
            );
        } catch (Throwable) {
        }

        $activeDecision = RuntimeRouterService::selectBestRuntime(
            $this->db,
            null,
            null,
            'chat',
            !empty(PrivateAiStudioService::getSettings($this->db)['private_local_models_only'])
        );

        Response::success([
            'devices' => $devices,
            'infrastructure' => $infra,
            'recommended_node' => $activeDecision['selected_enriched'],
            'routing_summary' => $activeDecision['explanation'],
            'recent_jobs' => $recentJobs,
            'android_runtime_assessment' => [
                'windows_kit_supported_on_android' => false,
                'android_kit_available' => true,
                'android_kit_version' => '1.2.2',
                'android_kit_endpoint' => '/api/admin/ai/android-kit/download',
                'runtime_binaries_endpoint' => '/api/admin/ai/runtime/binaries',
                'recommended_mobile_mode' => 'Dedicated HAMBAK Android Runtime v1.2.2 (Termux + standalone ARM64 llama.cpp, canonical flat bin/ layout) controlled directly inside Private AI Studio, or Always-On HAMBAK Server when available.',
                'optional_local_options' => [
                    'HAMBAK Android Runtime Complete Bundle v1.2.2 (76.2 MB): canonical flat bin/ layout — bin/llama-server (7,192 B ELF64 ARM64 launcher) co-located with 6 core .so libs & 7 ARM64 CPU backends (292.63 MB uncompressed) + remote Studio model Load/Unload/Download/Verify/Delete, crash diagnostics without restart loops, secret redaction, and 127.0.0.1:8090 local diagnostics/offline mode.',
                    'Native Kotlin + CMake + llama.cpp JNI project (android-ai-runtime/) is currently a scaffold only — requires Android Studio / JDK 17 / NDK r26+ for APK compilation.',
                    'Browser WebLLM (WebGPU) on compatible Chrome devices only (runs pre-converted MLC models, not raw .gguf).',
                ],
                'ram_sizing_note' => 'Always size GGUF models using PHYSICAL RAM only — extended/virtual RAM (e.g. RAM Plus, MemFusion, Memory Extension, DRE) is flash swap and too slow for model weights.',
                'storage_note' => 'Keep models inside Termux home (~/hambak-ai/models/) or app-scoped storage. Set Android battery optimization to Unrestricted for Termux.',
            ],
            'ios_runtime_assessment' => [
                'android_kit_supported_on_ios' => false,
                'safari_webllm_available' => true,
                'native_ios_project_path' => 'ios-ai-runtime/',
                'recommended_ios_mode' => 'Safari 18+ WebGPU (WebLLM) today in browser, or native SwiftUI + Metal / llama.cpp XCFramework companion (ios-ai-runtime/, requires macOS/Xcode + Apple signing).',
                'signing_note' => 'Building or signing an installable iOS IPA requires macOS, Xcode 15+, and an Apple Developer signing identity/provisioning profile.',
            ],
            'runtime_binaries' => \HambakTech\Services\PrivateAiStudio\RuntimeBinaryCatalogService::getManifest(),
            'checked_at_utc' => gmdate('c'),
        ]);
    }

    /**
     * GET /api/admin/ai/runtime/binaries
     */
    public function listRuntimeBinaries(Request $request): void
    {
        $this->requireSuperAdmin($request);
        Response::success(\HambakTech\Services\PrivateAiStudio\RuntimeBinaryCatalogService::getManifest());
    }

    /**
     * POST /api/admin/ai/runtime/select
     * Transparent preview of intelligent runtime selection for a given model/node/task.
     */
    public function routePreview(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $body = $request->getBody() ?: [];
        $modelRow = !empty($body['model_id'])
            ? $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => (string)$body['model_id']])
            : null;
        if ($modelRow && $this->isVisionProjectorModel($modelRow)) {
            Response::error('Vision projector (mmproj/CLIP) is NOT a standalone text LLM.', 422, null, 'MODEL_NOT_STANDALONE_LLM');
        }
        $settings = PrivateAiStudioService::getSettings($this->db);
        $decision = RuntimeRouterService::selectBestRuntime(
            $this->db,
            $modelRow ?: null,
            isset($body['node_id']) ? (string)$body['node_id'] : null,
            (string)($body['task_type'] ?? 'chat'),
            !empty($settings['private_local_models_only'])
        );
        Response::success([
            'selected_device' => $decision['selected_enriched'],
            'fallback_used' => $decision['fallback_used'],
            'fallback_reason' => $decision['fallback_reason'],
            'requested_node_status' => $decision['requested_node_status'],
            'explanation' => $decision['explanation'],
            'alternatives' => $decision['alternatives'],
        ]);
    }

    public function registerNode(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $body = $request->getBody() ?: [];
        $name = mb_substr(trim((string)($body['name'] ?? '')), 0, 150);
        $runtimeType = strtolower(trim((string)($body['runtime_type'] ?? 'llama_cpp_pull')));
        $mode = strtolower(trim((string)($body['mode'] ?? 'local_runtime')));
        $endpoint = trim((string)($body['endpoint_url'] ?? ''));
        $isExternal = !empty($body['is_external_api']) ? 1 : 0;
        $settings = PrivateAiStudioService::getSettings($this->db);

        if ($name === '') {
            Response::error('Node name is required.', 422);
        }
        if (!in_array($runtimeType, ['llama_cpp_pull', 'llama_cpp', 'ollama', 'vllm', 'browser_webllm', 'mock_test'], true)) {
            Response::error('Unsupported runtime_type.', 422);
        }
        if ($isExternal && !empty($settings['private_local_models_only'])) {
            Response::error('Blocked by Private Local Models Only policy: external API nodes cannot be registered.', 403, null, 'PRIVATE_LOCAL_ONLY');
        }
        $needsEndpoint = !in_array($runtimeType, ['mock_test', 'browser_webllm', 'llama_cpp_pull'], true);
        if ($needsEndpoint) {
            $check = OpenAiCompatibleRuntimeAdapter::validateEndpointUrl($endpoint);
            if (!$check['ok']) {
                Response::error((string)($check['error'] ?? 'Invalid endpoint URL.'), 422);
            }
        }
        PrivateAiStudioService::ensureRuntimeNodeBearerColumn($this->db);
        NodePullQueueService::ensureSchema($this->db);
        $rawToken = 'hbk_node_' . bin2hex(random_bytes(18));
        $outboundBearer = trim((string)($body['outbound_bearer_token'] ?? $body['api_key'] ?? ''));
        $outboundEnc = ($needsEndpoint && $outboundBearer !== '')
            ? PrivateAiStudioService::encryptNodeBearer($outboundBearer)
            : null;
        $deviceClassRaw = strtolower(trim((string)($body['device_class'] ?? '')));
        $initialHw = null;
        if ($deviceClassRaw !== '' && in_array($deviceClassRaw, RuntimeRouterService::VALID_DEVICE_CLASSES, true)) {
            $initialHw = json_encode([
                'device_class' => $deviceClassRaw,
                'is_always_on' => $deviceClassRaw === 'always_on_server' || !empty($body['is_always_on']),
            ], JSON_UNESCAPED_SLASHES);
        }
        $nodeId = 'nod_' . bin2hex(random_bytes(8));
        $this->db->execute(
            'INSERT INTO ai_runtime_nodes
             (id, name, mode, endpoint_url, credential_hash, credential_hint, outbound_bearer_encrypted, runtime_type, hardware_json, is_external_api, status, created_by_user_id)
             VALUES (:id, :name, :mode, :ep, :ch, :hint, :ob, :rt, :hw, :ext, :st, :uid)',
            [
                'id' => $nodeId, 'name' => $name,
                'mode' => in_array($mode, ['shared_hosting_management', 'local_runtime', 'vps_cpu', 'gpu'], true) ? $mode : 'local_runtime',
                'ep' => $needsEndpoint ? $endpoint : null,
                'ch' => hash('sha256', $rawToken),
                'hint' => substr($rawToken, 0, 12) . '…',
                'ob' => $outboundEnc,
                'rt' => $runtimeType,
                'hw' => $initialHw,
                'ext' => in_array($runtimeType, ['browser_webllm', 'llama_cpp_pull'], true) ? 0 : $isExternal,
                'st' => in_array($runtimeType, ['mock_test', 'browser_webllm'], true) ? 'online' : 'offline',
                'uid' => (string)$user['id'],
            ]
        );
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'runtime_node_registered', 'runtime_node', $nodeId, null, ['name' => $name, 'runtime_type' => $runtimeType, 'device_class' => $deviceClassRaw ?: null, 'has_outbound_bearer' => $outboundEnc !== null], $request);
        $node = $this->db->fetchOne('SELECT id, name, mode, endpoint_url, credential_hint, (outbound_bearer_encrypted IS NOT NULL AND outbound_bearer_encrypted <> "") AS has_outbound_bearer, runtime_type, hardware_json, is_external_api, status, created_at FROM ai_runtime_nodes WHERE id = :id', ['id' => $nodeId]);
        Response::success(['node' => $node ? array_merge($node, RuntimeRouterService::enrichNode($node)) : $node, 'one_time_credential' => $rawToken], 'Runtime node registered. Store this credential now; it will not be shown again.', 201);
    }

    public function updateNodeBearer(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        PrivateAiStudioService::ensureRuntimeNodeBearerColumn($this->db);
        $id = trim((string)($params['id'] ?? ''));
        $node = $this->db->fetchOne('SELECT id, status, runtime_type FROM ai_runtime_nodes WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$node) {
            Response::notFound('Runtime node not found.');
        }
        if (($node['status'] ?? '') === 'revoked') {
            Response::error('Cannot attach a bearer token to a revoked runtime node.', 422, null, 'NODE_REVOKED');
        }
        $body = $request->getBody() ?: [];
        $bearer = trim((string)($body['outbound_bearer_token'] ?? $body['bearer_token'] ?? ''));
        $clear = !empty($body['clear']);
        if (!$clear && $bearer === '') {
            Response::error('Provide outbound_bearer_token or set clear=true.', 422);
        }
        $enc = $clear ? null : PrivateAiStudioService::encryptNodeBearer($bearer);
        $this->db->execute('UPDATE ai_runtime_nodes SET outbound_bearer_encrypted = :ob WHERE id = :id', ['ob' => $enc, 'id' => $id]);
        PrivateAiStudioService::audit($this->db, (string)$user['id'], $clear ? 'runtime_node_bearer_cleared' : 'runtime_node_bearer_updated', 'runtime_node', $id, null, ['has_outbound_bearer' => $enc !== null], $request);
        Response::success(['id' => $id, 'has_outbound_bearer' => $enc !== null], $clear ? 'Node bearer token cleared.' : 'Node bearer token encrypted and saved.');
    }

    public function rotateNodeCredential(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = trim((string)($params['id'] ?? ''));
        $rawToken = 'hbk_node_' . bin2hex(random_bytes(18));
        $newHash = hash('sha256', $rawToken);
        $hint = substr($rawToken, 0, 12) . '…';

        $txOutcome = null;
        try {
            $txOutcome = $this->db->withTransaction(function ($db) use ($id, $newHash, $hint): string {
                $existing = $db->fetchOne('SELECT id, name, status, runtime_type, hardware_json FROM ai_runtime_nodes WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $id]);
                if (!$existing) {
                    return 'not_found';
                }
                if (($existing['status'] ?? '') === 'revoked') {
                    return 'revoked';
                }
                $hw = json_decode((string)($existing['hardware_json'] ?? '{}'), true);
                if (!is_array($hw)) {
                    $hw = [];
                }
                // Clear stale auth errors belonging to the previous credential so the new key starts clean
                unset($hw['last_auth_error'], $hw['last_auth_failure_at'], $hw['job_claim_auth_ok'], $hw['credential_auth_ok'], $hw['last_claim_ok_at']);
                if (isset($hw['last_error']) && is_string($hw['last_error']) && RuntimeRouterService::isAuthFailureMessage($hw['last_error'])) {
                    unset($hw['last_error']);
                }
                $hw['credential_rotated_at'] = gmdate('c');

                $db->execute(
                    'UPDATE ai_runtime_nodes
                     SET credential_hash = :ch,
                         credential_hint = :hint,
                         hardware_json = :hw,
                         status = IF(runtime_type = "llama_cpp_pull", "offline", status)
                     WHERE id = :id AND status <> "revoked"',
                    ['ch' => $newHash, 'hint' => $hint, 'hw' => json_encode($hw, JSON_UNESCAPED_SLASHES), 'id' => $id]
                );
                $verify = $db->fetchOne('SELECT credential_hash FROM ai_runtime_nodes WHERE id = :id LIMIT 1', ['id' => $id]);
                if (!$verify || !hash_equals(strtolower((string)($verify['credential_hash'] ?? '')), $newHash)) {
                    throw new \RuntimeException('Credential hash verification failed after update.');
                }
                return 'ok';
            });
        } catch (\Throwable $e) {
            Response::error('Failed to rotate node API key atomically; previous key was preserved.', 500, null, 'KEY_ROTATION_FAILED');
        }
        if ($txOutcome === 'not_found') {
            Response::notFound('Runtime node not found.');
        }
        if ($txOutcome === 'revoked') {
            Response::error('Cannot rotate the API key of a revoked runtime node. Register a new node instead.', 422, null, 'NODE_REVOKED');
        }

        PrivateAiStudioService::audit(
            $this->db,
            (string)$user['id'],
            'runtime_node_credential_rotated',
            'runtime_node',
            $id,
            null,
            ['credential_hint' => $hint],
            $request
        );
        $node = $this->db->fetchOne(
            'SELECT id, name, mode, endpoint_url, credential_hint, (outbound_bearer_encrypted IS NOT NULL AND outbound_bearer_encrypted <> "") AS has_outbound_bearer, runtime_type, runtime_version, hardware_json, loaded_models_json, queue_depth, is_external_api, status, last_heartbeat_at, revoked_at, created_at FROM ai_runtime_nodes WHERE id = :id',
            ['id' => $id]
        );
        Response::success(
            [
                'node' => $node ? array_merge($node, RuntimeRouterService::enrichNode($node)) : $node,
                'one_time_credential' => $rawToken,
            ],
            'New node API key generated. Copy and store it now; it will not be shown again.'
        );
    }

    public function sendNodeCommand(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = trim((string)($params['id'] ?? ''));
        $existing = $this->db->fetchOne('SELECT id, name, status, runtime_type, last_heartbeat_at FROM ai_runtime_nodes WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$existing) {
            Response::notFound('Runtime node not found.');
        }
        if (($existing['status'] ?? '') === 'revoked') {
            Response::error('Cannot send commands to a revoked runtime node.', 422, null, 'NODE_REVOKED');
        }
        $body = $request->getBody() ?: [];
        $command = strtolower(trim((string)($body['command'] ?? '')));
        $allowed = ['load_model', 'unload_model', 'stop_runtime', 'verify_model', 'delete_model', 'download_model'];
        if (!in_array($command, $allowed, true)) {
            Response::error('Unsupported node command. Allowed: ' . implode(', ', $allowed), 422, null, 'INVALID_COMMAND');
        }
        $filename = isset($body['filename']) ? basename(str_replace('\\', '/', trim((string)$body['filename']))) : '';
        $modelId = isset($body['model_id']) ? trim((string)$body['model_id']) : '';
        $confirm = !empty($body['confirm']);

        if (in_array($command, ['load_model', 'verify_model', 'delete_model'], true)) {
            if ($filename === '' || !preg_match('/^[A-Za-z0-9._-]+\.gguf$/i', $filename)) {
                Response::error("Command '{$command}' requires a valid .gguf model filename.", 422, null, 'INVALID_FILENAME');
            }
        }
        if ($command === 'delete_model' && !$confirm) {
            Response::error('delete_model requires explicit confirm=true.', 422, null, 'CONFIRM_REQUIRED');
        }
        $targetModelLabel = null;
        if ($command === 'download_model') {
            if ($modelId === '') {
                Response::error('download_model requires a HAMBAK Library model_id.', 422);
            }
            $mRow = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $modelId]);
            if (!$mRow) {
                Response::notFound('Requested HAMBAK Library model was not found.');
            }
            $enriched = $this->enrichModelsForLibrary([$mRow], [])[0] ?? $mRow;
            if (strtolower((string)($enriched['format'] ?? '')) !== 'gguf') {
                Response::error('Only GGUF models can be downloaded to remote llama.cpp devices.', 422, null, 'UNSUPPORTED_FORMAT');
            }
            if (isset($enriched['is_standalone_llm']) && $enriched['is_standalone_llm'] === false) {
                Response::error('Vision projectors (mmproj) or config files cannot be queued as standalone device LLMs.', 422, null, 'NOT_STANDALONE_LLM');
            }
            if (empty($enriched['download_ready'])) {
                Response::error('Requested model file is not completely stored on the HAMBAK server yet.', 422, null, 'MODEL_NOT_DOWNLOAD_READY');
            }
            $targetModelLabel = (string)($enriched['name'] ?? $enriched['original_filename'] ?? $modelId);
            if ($filename === '' && !empty($enriched['original_filename'])) {
                $filename = basename(str_replace('\\', '/', (string)$enriched['original_filename']));
            }
        }

        $args = [];
        if ($filename !== '') {
            $args['filename'] = mb_substr($filename, 0, 180);
        }
        if ($modelId !== '') {
            $args['model_id'] = mb_substr($modelId, 0, 64);
        }
        if ($command === 'delete_model') {
            $args['confirm'] = true;
        }
        if (isset($body['ctx_size']) && is_numeric($body['ctx_size'])) {
            $args['ctx_size'] = max(512, min(8192, (int)$body['ctx_size']));
        }

        $job = NodePullQueueService::enqueueNodeCommand($this->db, $id, $command, $args, (string)$user['id']);
        PrivateAiStudioService::audit(
            $this->db,
            (string)$user['id'],
            'runtime_node_command_queued',
            'runtime_node',
            $id,
            null,
            ['command' => $command, 'job_id' => $job['id'] ?? null, 'filename' => $filename ?: null, 'model_id' => $modelId ?: null],
            $request
        );
        $subject = $targetModelLabel ?: ($filename ?: null);
        $msgSuffix = $subject ? " ({$subject})" : '';
        Response::success(
            ['job' => $job, 'command' => $command, 'node_id' => $id, 'filename' => $filename ?: null, 'model_name' => $targetModelLabel],
            NodePullQueueService::isNodeFreshlyOnline($existing)
                ? "Command '{$command}'{$msgSuffix} queued for device '{$existing['name']}'."
                : "Command '{$command}'{$msgSuffix} queued — device is currently offline and will pick it up when reconnected."
        );
    }

    public function runtimeHealth(Request $request): void
    {
        $this->requireSuperAdmin($request);
        PrivateAiStudioService::ensureRuntimeNodeBearerColumn($this->db);
        $nodeId = trim((string)$request->query('node_id', ''));
        $node = $nodeId !== ''
            ? $this->db->fetchOne('SELECT * FROM ai_runtime_nodes WHERE id = :id LIMIT 1', ['id' => $nodeId])
            : $this->db->fetchOne('SELECT * FROM ai_runtime_nodes WHERE status <> "revoked" ORDER BY last_heartbeat_at DESC, created_at DESC LIMIT 1');
        if ($nodeId !== '' && !$node) {
            Response::notFound('Runtime node not found.');
        }
        if ($node && ($node['status'] ?? '') === 'revoked') {
            Response::success([
                'node_id' => $node['id'],
                'node_status' => 'revoked',
                'health' => [
                    'status' => 'revoked',
                    'runtime_type' => $node['runtime_type'] ?? 'unknown',
                    'message' => 'This runtime node has been revoked and cannot accept health checks or inference requests.',
                    'loaded_models' => [],
                    'checked_at_utc' => gmdate('c'),
                ],
            ]);
        }
        if ($node && ($node['runtime_type'] ?? '') === 'llama_cpp_pull') {
            NodePullQueueService::markStaleNodesOffline($this->db);
            $fresh = NodePullQueueService::isNodeFreshlyOnline($node);
            $loaded = json_decode((string)($node['loaded_models_json'] ?? '[]'), true) ?: [];
            $hw = json_decode((string)($node['hardware_json'] ?? '{}'), true) ?: [];
            Response::success([
                'node_id' => $node['id'],
                'node_status' => $fresh ? 'online' : 'offline',
                'has_outbound_bearer' => false,
                'health' => [
                    'status' => $fresh ? 'online' : 'offline',
                    'mode' => 'local_runtime',
                    'runtime_type' => 'llama_cpp_pull',
                    'runtime_version' => $node['runtime_version'] ?? 'hambak-node-1.0',
                    'node_name' => $node['name'] ?? 'HAMBAK Private AI Node',
                    'loaded_models' => $loaded,
                    'hardware' => $hw,
                    'message' => $fresh
                        ? 'Windows CPU Private AI Node is online and polling via outbound HTTPS queue (no inbound port required).'
                        : 'Windows CPU Private AI Node is currently offline (no heartbeat within the last 60 seconds). Start start_hambak_node.bat on your PC.',
                    'checked_at_utc' => gmdate('c'),
                ],
            ]);
        }
        $settings = PrivateAiStudioService::getSettings($this->db);
        $adapter = PrivateAiStudioService::resolveAdapterForNode($node, null, !empty($settings['private_local_models_only']));
        $health = $adapter->health();
        if ($node && ($node['status'] ?? '') !== 'revoked') {
            $newSt = ($health['status'] ?? 'offline') === 'online' ? 'online' : 'offline';
            $this->db->execute('UPDATE ai_runtime_nodes SET status = :st, last_heartbeat_at = NOW() WHERE id = :id', ['st' => $newSt, 'id' => $node['id']]);
        }
        Response::success([
            'health' => $health,
            'node_id' => $node['id'] ?? null,
            'node_status' => $node ? (($health['status'] ?? 'offline') === 'online' ? 'online' : 'offline') : 'disconnected',
            'has_outbound_bearer' => $node ? (!empty($node['outbound_bearer_encrypted'])) : false,
        ]);
    }

    public function hardwareCheck(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $modelId = trim((string)$request->query('model_id', ''));
        $ctxOverride = (int)$request->query('context_length', '0');
        $paramsOverride = trim((string)$request->query('params_b', ''));
        $quantOverride = trim((string)$request->query('quantization', ''));
        $sizeOverride = (int)$request->query('size_bytes', '0');

        $node = $this->db->fetchOne('SELECT * FROM ai_runtime_nodes WHERE status = "online" AND runtime_type <> "mock_test" ORDER BY last_heartbeat_at DESC LIMIT 1');
        if ($modelId !== '') {
            $model = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $modelId]);
            if (!$model) {
                Response::notFound('Model not found.');
            }
            if ($ctxOverride >= 512) {
                $model['context_length'] = $ctxOverride;
            }
            if ($quantOverride !== '') {
                $model['quantization'] = $quantOverride;
            }
        } else {
            $pLabel = $paramsOverride !== '' ? (rtrim($paramsOverride, 'bB') . 'B') : '8B';
            $model = [
                'name' => "Simulated {$pLabel} Model",
                'parameter_count' => $pLabel,
                'quantization' => $quantOverride !== '' ? $quantOverride : 'Q4_K_M',
                'context_length' => $ctxOverride >= 512 ? $ctxOverride : 4096,
                'size_bytes' => $sizeOverride > 0 ? $sizeOverride : 0,
                'status' => 'simulated',
            ];
        }
        $eval = PrivateAiStudioService::evaluateHardwareCompatibility($model, $node ?: null);
        Response::success(['compatibility' => $eval]);
    }

    public function revokeNode(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        PrivateAiStudioService::ensureRuntimeNodeBearerColumn($this->db);
        $id = (string)($params['id'] ?? '');
        $this->db->execute('UPDATE ai_runtime_nodes SET status = "revoked", revoked_at = NOW(), credential_hash = NULL, outbound_bearer_encrypted = NULL WHERE id = :id', ['id' => $id]);
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'runtime_node_revoked', 'runtime_node', $id, null, ['status' => 'revoked', 'bearer_wiped' => true], $request);
        Response::success(['revoked' => true, 'id' => $id]);
    }

    public function listConversations(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $rows = $this->db->fetchAll(
            'SELECT * FROM ai_conversations WHERE owner_user_id = :uid AND is_archived = 0 ORDER BY updated_at DESC LIMIT 100',
            ['uid' => (string)$user['id']]
        );
        Response::success(['conversations' => $rows]);
    }

    public function getConversation(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = (string)($params['id'] ?? '');
        $conv = $this->db->fetchOne('SELECT * FROM ai_conversations WHERE id = :id AND owner_user_id = :uid LIMIT 1', ['id' => $id, 'uid' => (string)$user['id']]);
        if (!$conv) {
            Response::notFound('Conversation not found.');
        }
        $messages = $this->db->fetchAll('SELECT * FROM ai_messages WHERE conversation_id = :id ORDER BY created_at ASC', ['id' => $id]);
        Response::success(['conversation' => $conv, 'messages' => $messages]);
    }

    public function deleteConversation(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = (string)($params['id'] ?? '');
        $this->db->execute('DELETE FROM ai_conversations WHERE id = :id AND owner_user_id = :uid', ['id' => $id, 'uid' => (string)$user['id']]);
        Response::success(['deleted' => true, 'id' => $id]);
    }

    public function chat(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $body = $request->getBody() ?: [];
        $prompt = trim((string)($body['message'] ?? ''));
        if ($prompt === '') {
            Response::error('Message is required.', 422);
        }
        $convId = trim((string)($body['conversation_id'] ?? ''));
        if ($convId !== '') {
            $ownedConv = $this->db->fetchOne(
                'SELECT id FROM ai_conversations WHERE id = :id AND owner_user_id = :uid LIMIT 1',
                ['id' => $convId, 'uid' => (string)$user['id']]
            );
            if (!$ownedConv) {
                Response::notFound('Conversation not found.');
            }
        } else {
            $convId = 'cnv_' . bin2hex(random_bytes(8));
            $title = mb_substr(preg_replace('/\s+/', ' ', $prompt) ?: 'New conversation', 0, 72);
            $modeRaw = strtolower(trim((string)($body['mode'] ?? 'chat')));
            $safeMode = in_array($modeRaw, ['chat', 'coding', 'file_analysis', 'database', 'api_dev', 'debugging'], true) ? $modeRaw : 'chat';
            $this->db->execute(
                'INSERT INTO ai_conversations (id, owner_user_id, title, mode, model_id, system_prompt)
                 VALUES (:id, :uid, :t, :mode, :mid, :sp)',
                [
                    'id' => $convId, 'uid' => (string)$user['id'], 't' => $title,
                    'mode' => $safeMode,
                    'mid' => ($body['model_id'] ?? null) ?: null,
                    'sp' => ($body['system_prompt'] ?? null) ?: null,
                ]
            );
        }

        $userMsgId = 'msg_' . bin2hex(random_bytes(8));
        $this->db->execute(
            'INSERT INTO ai_messages (id, conversation_id, role, content, status) VALUES (:id, :cid, "user", :c, "completed")',
            ['id' => $userMsgId, 'cid' => $convId, 'c' => $prompt]
        );

        $settings = PrivateAiStudioService::getSettings($this->db);
        $nodeId = trim((string)($body['node_id'] ?? ''));

        // Automatically retrieve relevant approved HAMBAK Knowledge Base chunks (zero paid embeddings)
        $kbHits = !empty($body['use_knowledge_base'] ?? true)
            ? PrivateAiKnowledgeService::searchApproved($this->db, $prompt, 4)
            : [];
        $kbContext = PrivateAiKnowledgeService::formatContextBlock($kbHits);

        $history = $this->db->fetchAll('SELECT role, content FROM ai_messages WHERE conversation_id = :cid ORDER BY created_at ASC LIMIT 24', ['cid' => $convId]);
        $modelRow = !empty($body['model_id']) ? $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => (string)$body['model_id']]) : null;
        if ($modelRow && $this->isVisionProjectorModel($modelRow)) {
            Response::error('Selected file is a multimodal vision projector (mmproj/CLIP), NOT a standalone text LLM. Select a standalone language model such as SmolLM2 or Qwen2.5.', 422, null, 'MODEL_NOT_STANDALONE_LLM');
        }

        $routing = RuntimeRouterService::selectBestRuntime(
            $this->db,
            $modelRow ?: null,
            $nodeId !== '' ? $nodeId : null,
            strtolower(trim((string)($body['mode'] ?? 'chat'))),
            !empty($settings['private_local_models_only'])
        );
        $node = $routing['selected'];

        if ($node && !empty($node['is_external_api']) && !empty($settings['private_local_models_only'])) {
            Response::error('Blocked by Private Local Models Only policy.', 403, null, 'PRIVATE_LOCAL_ONLY');
        }

        // If selected/routed node is an online outbound-pull runtime (always-on server, HP/Toshiba laptop, or optional Android), enqueue async job
        if ($node && ($node['runtime_type'] ?? '') === 'llama_cpp_pull' && NodePullQueueService::isNodeFreshlyOnline($node)) {
            $sysLines = [];
            $modeRaw = strtolower(trim((string)($body['mode'] ?? 'chat')));
            $runtimeMode = RuntimeRouterService::resolveRuntimeMode($node);
            if (!empty($body['system_prompt'])) {
                $sysLines[] = trim((string)$body['system_prompt']);
            } elseif ($modeRaw === 'coding') {
                $sysLines[] = 'You are HAMBAK Coding Assistant running on a private self-hosted llama.cpp runtime. Never request or fabricate production passwords or .env secrets.';
            } else {
                $sysLines[] = 'You are HAMBAK Private AI Studio assistant running strictly on a private self-hosted runtime (zero third-party APIs).';
            }
            if ($kbContext !== '') {
                $sysLines[] = $kbContext;
            }
            $jobMessages = [['role' => 'system', 'content' => implode("\n\n", $sysLines)]];
            foreach ($history as $h) {
                $jobMessages[] = ['role' => (string)$h['role'], 'content' => (string)$h['content']];
            }

            $astMsgId = 'msg_' . bin2hex(random_bytes(8));
            $modelLabel = (string)($modelRow['name'] ?? 'Private Local GGUF');
            $this->db->execute(
                'INSERT INTO ai_messages (id, conversation_id, role, content, model_name, runtime_mode, is_mock, token_count, latency_ms, status)
                 VALUES (:id, :cid, "assistant", "", :mn, :rm, 0, 0, 0, "completed")',
                ['id' => $astMsgId, 'cid' => $convId, 'mn' => $modelLabel, 'rm' => $runtimeMode]
            );

            $job = NodePullQueueService::enqueueJob($this->db, [
                'request_source' => $modeRaw === 'coding' ? 'studio_coding' : 'studio_chat',
                'conversation_id' => $convId,
                'assistant_message_id' => $astMsgId,
                'node_id' => (string)$node['id'],
                'model_id' => $modelRow['id'] ?? null,
                'model_name' => $modelLabel,
                'messages' => $jobMessages,
                'options' => is_array($body['options'] ?? null) ? $body['options'] : [],
                'citations' => $kbHits,
                'created_by_user_id' => (string)$user['id'],
            ]);

            PrivateAiStudioService::audit($this->db, (string)$user['id'], 'chat_job_queued', 'inference_job', (string)$job['id'], null, [
                'node_id' => $node['id'],
                'device_class' => $routing['selected_enriched']['device_class'] ?? null,
                'fallback_used' => $routing['fallback_used'],
                'model' => $modelLabel,
                'kb_citations' => count($kbHits),
            ], $request);
            Response::success([
                'queued' => true,
                'job_id' => (string)$job['id'],
                'conversation_id' => $convId,
                'node_id' => (string)$node['id'],
                'node_name' => (string)$node['name'],
                'routing' => [
                    'device_class' => $routing['selected_enriched']['device_class'] ?? null,
                    'device_label' => $routing['selected_enriched']['device_label'] ?? null,
                    'fallback_used' => $routing['fallback_used'],
                    'fallback_reason' => $routing['fallback_reason'],
                    'explanation' => $routing['explanation'],
                    'alternatives' => $routing['alternatives'],
                ],
                'citations' => $kbHits,
                'user_message' => $this->db->fetchOne('SELECT * FROM ai_messages WHERE id = :id', ['id' => $userMsgId]),
                'assistant_message' => $this->db->fetchOne('SELECT * FROM ai_messages WHERE id = :id', ['id' => $astMsgId]),
            ], $routing['fallback_used'] ? (string)$routing['fallback_reason'] : 'Inference job queued for private HAMBAK runtime.', 202);
        }

        // If no compatible private runtime is online, return honest explanation without queuing to offline laptops or calling external APIs
        if (!$node) {
            $astMsgId = 'msg_' . bin2hex(random_bytes(8));
            $offlineText = (string)$routing['explanation'];
            $this->db->execute(
                'INSERT INTO ai_messages (id, conversation_id, role, content, model_name, runtime_mode, is_mock, token_count, latency_ms, status)
                 VALUES (:id, :cid, "assistant", :c, :mn, "shared_hosting_management", 0, 0, 0, "unavailable")',
                ['id' => $astMsgId, 'cid' => $convId, 'c' => $offlineText, 'mn' => $modelRow['name'] ?? 'No online runtime']
            );
            $this->db->execute('UPDATE ai_conversations SET updated_at = NOW() WHERE id = :id', ['id' => $convId]);
            Response::success([
                'queued' => false,
                'unavailable' => true,
                'conversation_id' => $convId,
                'routing' => [
                    'device_class' => null,
                    'fallback_used' => false,
                    'fallback_reason' => null,
                    'requested_node_status' => $routing['requested_node_status'],
                    'explanation' => $offlineText,
                    'alternatives' => [],
                ],
                'citations' => $kbHits,
                'user_message' => $this->db->fetchOne('SELECT * FROM ai_messages WHERE id = :id', ['id' => $userMsgId]),
                'assistant_message' => $this->db->fetchOne('SELECT * FROM ai_messages WHERE id = :id', ['id' => $astMsgId]),
            ]);
        }

        $adapter = PrivateAiStudioService::resolveAdapterForNode($node, null, !empty($settings['private_local_models_only']));
        if ($kbContext !== '') {
            array_unshift($history, ['role' => 'system', 'content' => $kbContext]);
        }

        $gen = $adapter->generate([
            'prompt' => $prompt,
            'messages' => $history,
            'model_name' => $modelRow['name'] ?? 'Unselected',
            'runtime_model_id' => $modelRow['alias'] ?? $modelRow['name'] ?? 'default',
            'options' => is_array($body['options'] ?? null) ? $body['options'] : [],
        ]);

        $astMsgId = 'msg_' . bin2hex(random_bytes(8));
        $this->db->execute(
            'INSERT INTO ai_messages (id, conversation_id, role, content, model_name, runtime_mode, is_mock, token_count, latency_ms, status)
             VALUES (:id, :cid, "assistant", :c, :mn, :rm, :mk, :tc, :lm, :st)',
            [
                'id' => $astMsgId, 'cid' => $convId, 'c' => (string)($gen['content'] ?? ''),
                'mn' => (string)($gen['model_name'] ?? ($modelRow['name'] ?? null)),
                'rm' => (string)($gen['runtime_mode'] ?? 'shared_hosting_management'),
                'mk' => !empty($gen['is_mock']) ? 1 : 0,
                'tc' => (int)($gen['token_count'] ?? 0),
                'lm' => (int)($gen['latency_ms'] ?? 0),
                'st' => (string)($gen['status'] ?? 'unavailable'),
            ]
        );
        $this->db->execute('UPDATE ai_conversations SET updated_at = NOW() WHERE id = :id', ['id' => $convId]);
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'chat_request', 'conversation', $convId, null, ['status' => $gen['status'] ?? 'unavailable', 'is_mock' => !empty($gen['is_mock'])], $request);
        Response::success([
            'conversation_id' => $convId,
            'user_message' => $this->db->fetchOne('SELECT * FROM ai_messages WHERE id = :id', ['id' => $userMsgId]),
            'assistant_message' => $this->db->fetchOne('SELECT * FROM ai_messages WHERE id = :id', ['id' => $astMsgId]),
            'runtime' => $gen,
        ]);
    }

    public function listFiles(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $dir = (string)$request->query('dir', '');
        try {
            $res = PrivateAiStudioService::listProjectFiles($dir);
            Response::success($res);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    public function proposeTool(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $tool = trim((string)($params['tool'] ?? ''));
        $body = $request->getBody() ?: [];
        try {
            if ($tool === 'read_file') {
                $res = PrivateAiStudioService::readProjectFile((string)($body['path'] ?? ''));
                $runId = 'trn_' . bin2hex(random_bytes(8));
                $this->db->execute(
                    'INSERT INTO ai_tool_runs (id, conversation_id, tool_name, arguments_redacted_json, result_summary, approval_status, actor_user_id)
                     VALUES (:id, :cid, "read_file", :args, :sum, "not_required", :uid)',
                    ['id' => $runId, 'cid' => ($body['conversation_id'] ?? null) ?: null, 'args' => json_encode(['path' => $res['path']]), 'sum' => "Read {$res['size_bytes']} bytes (read-only).", 'uid' => (string)$user['id']]
                );
                Response::success(['file' => $res, 'tool_run_id' => $runId]);
            }
            if ($tool === 'propose_patch') {
                $file = PrivateAiStudioService::readProjectFile((string)($body['path'] ?? ''));
                $diff = PrivateAiStudioService::buildUnifiedDiff($file['path'], $file['content'], (string)($body['proposed_content'] ?? ''));
                $runId = 'trn_' . bin2hex(random_bytes(8));
                $this->db->execute(
                    'INSERT INTO ai_tool_runs (id, conversation_id, tool_name, arguments_redacted_json, result_summary, diff_payload, approval_status, actor_user_id)
                     VALUES (:id, :cid, "propose_patch", :args, :sum, :diff, "pending_approval", :uid)',
                    ['id' => $runId, 'cid' => ($body['conversation_id'] ?? null) ?: null, 'args' => json_encode(['path' => $file['path']]), 'sum' => 'Patch proposal generated (requires superadmin approval; live file untouched).', 'diff' => $diff, 'uid' => (string)$user['id']]
                );
                $toolRun = $this->db->fetchOne('SELECT * FROM ai_tool_runs WHERE id = :id LIMIT 1', ['id' => $runId]);
                PrivateAiStudioService::audit($this->db, (string)$user['id'], 'patch_proposed', 'tool_run', $runId, null, ['path' => $file['path']], $request);
                Response::success(['tool_run' => $toolRun, 'tool_run_id' => $runId, 'diff' => $diff, 'approval_status' => 'pending_approval'], 'Patch proposal created', 201);
            }
            if ($tool === 'inspect_db_schema') {
                $rows = $this->db->fetchAll('SHOW TABLES');
                $tables = [];
                foreach (array_slice($rows, 0, 120) as $r) {
                    $tableName = (string)array_values($r)[0];
                    if (!preg_match('/^[a-zA-Z0-9_]+$/', $tableName)) {
                        continue;
                    }
                    $cols = $this->db->fetchAll("SHOW COLUMNS FROM `{$tableName}`");
                    $tables[] = [
                        'table' => $tableName,
                        'columns' => array_map(static fn(array $c): string => (string)($c['Field'] ?? ''), $cols),
                    ];
                }
                Response::success(['read_only' => true, 'tables' => $tables]);
            }
            Response::error("Unsupported tool '{$tool}'.", 422);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    public function listToolRuns(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $rows = $this->db->fetchAll('SELECT * FROM ai_tool_runs ORDER BY created_at DESC LIMIT 100');
        Response::success(['tool_runs' => $rows]);
    }

    public function approveToolRun(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = (string)($params['id'] ?? '');
        $decision = strtolower(trim((string)(($request->getBody() ?: [])['decision'] ?? 'approved')));
        $next = $decision === 'rejected' ? 'rejected' : 'approved';
        $this->db->execute(
            'UPDATE ai_tool_runs SET approval_status = :st, approved_by_user_id = :uid, approved_at = NOW() WHERE id = :id',
            ['st' => $next, 'uid' => (string)$user['id'], 'id' => $id]
        );
        $toolRun = $this->db->fetchOne('SELECT * FROM ai_tool_runs WHERE id = :id LIMIT 1', ['id' => $id]);
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'tool_run_' . $next, 'tool_run', $id, null, ['approval_status' => $next], $request);
        Response::success(['id' => $id, 'approval_status' => $next, 'tool_run' => $toolRun]);
    }

    public function listKnowledgeSources(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $rows = $this->db->fetchAll('SELECT * FROM ai_knowledge_sources ORDER BY updated_at DESC');
        Response::success(['sources' => $rows]);
    }

    public function decideKnowledgeSource(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = (string)($params['id'] ?? '');
        $status = strtolower(trim((string)(($request->getBody() ?: [])['status'] ?? 'approved')));
        if (!in_array($status, ['approved', 'rejected', 'pending'], true)) {
            Response::error('Invalid status.', 422);
        }
        $this->db->execute(
            'UPDATE ai_knowledge_sources SET approval_status = :st, approved_by_user_id = :uid, updated_at = NOW() WHERE id = :id',
            ['st' => $status, 'uid' => (string)$user['id'], 'id' => $id]
        );
        $source = $this->db->fetchOne('SELECT * FROM ai_knowledge_sources WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$source) {
            Response::notFound('Knowledge source not found.');
        }
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'knowledge_source_' . $status, 'knowledge_source', $id, null, ['approval_status' => $status], $request);
        Response::success(['source' => $source]);
    }

    public function reindexKnowledge(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $approved = $this->db->fetchAll("SELECT id FROM ai_knowledge_sources WHERE approval_status = 'approved'");
        foreach ($approved as $row) {
            $this->db->execute('UPDATE ai_knowledge_sources SET indexed_at = NOW(), updated_at = NOW() WHERE id = :id', ['id' => $row['id']]);
        }
        $sources = $this->db->fetchAll('SELECT * FROM ai_knowledge_sources ORDER BY updated_at DESC');
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'knowledge_reindexed', 'knowledge_source', 'all', null, ['reindexed' => count($approved)], $request);
        Response::success(['reindexed' => count($approved), 'sources' => $sources]);
    }

    public function listAuditLogs(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $rows = $this->db->fetchAll('SELECT * FROM ai_audit_logs ORDER BY created_at DESC LIMIT 150');
        Response::success(['logs' => $rows]);
    }

    public function updateSettings(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $updated = PrivateAiStudioService::updateSettings($this->db, (string)$user['id'], $request->getBody() ?: [], $request);
        Response::success(['settings' => $updated], 'Settings updated');
    }

    public function envInventory(Request $request): void
    {
        $this->requireSuperAdmin($request);
        Response::success(PrivateAiStudioService::getEnvKeyInventory());
    }

    public function deployStatus(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $inv = PrivateAiStudioService::getEnvKeyInventory();
        $settings = PrivateAiStudioService::getSettings($this->db);
        $requests = $this->db->fetchAll(
            "SELECT * FROM ai_tool_runs WHERE tool_name = 'deploy_request' ORDER BY created_at DESC LIMIT 30"
        );
        Response::success([
            'deploy_readiness' => $inv['deploy_readiness'],
            'default_deploy_target' => (string)($settings['default_deploy_target'] ?? 'staging'),
            'requests' => $requests,
        ]);
    }

    public function requestDeploy(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $body = $request->getBody() ?: [];
        $target = mb_substr(trim((string)($body['target'] ?? 'staging')), 0, 120);
        $method = strtolower(trim((string)($body['method'] ?? 'cpanel_api')));
        $remotePath = mb_substr(trim((string)($body['remote_path'] ?? '')), 0, 180);
        if (!in_array($method, ['cpanel_api', 'ftp', 'sftp'], true)) {
            Response::error('Invalid deployment method.', 422);
        }
        $inv = PrivateAiStudioService::getEnvKeyInventory();
        $runId = 'dep_' . bin2hex(random_bytes(8));
        $args = [
            'target' => $target,
            'method' => $method,
            'remote_path' => $remotePath,
            'credentials_ready' => !empty($inv['deploy_readiness']['any_method_ready']),
        ];
        $this->db->execute(
            'INSERT INTO ai_tool_runs (id, conversation_id, tool_name, arguments_redacted_json, result_summary, approval_status, actor_user_id)
             VALUES (:id, NULL, "deploy_request", :args, :sum, "pending_approval", :uid)',
            [
                'id' => $runId,
                'args' => json_encode($args, JSON_UNESCAPED_SLASHES),
                'sum' => "Deployment requested to '{$target}' via {$method}. Awaiting explicit superadmin approval.",
                'uid' => (string)$user['id'],
            ]
        );
        $row = $this->db->fetchOne('SELECT * FROM ai_tool_runs WHERE id = :id LIMIT 1', ['id' => $runId]);
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'deploy_requested', 'deploy_request', $runId, null, $args, $request);
        Response::success([
            'id' => $runId,
            'request' => $row,
            'approval_status' => 'pending_approval',
            'deploy_readiness' => $inv['deploy_readiness'],
        ], 'Deployment request queued for explicit approval.', 201);
    }

    public function listWorkspaceFiles(Request $request): void
    {
        $this->requireSuperAdmin($request);
        Response::success(['files' => PrivateAiStudioService::listStagedWorkspaceFiles()]);
    }

    public function stageWorkspace(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $body = $request->getBody() ?: [];
        try {
            $staged = PrivateAiStudioService::stageWorkspaceFile(
                (string)($body['path'] ?? ''),
                (string)($body['content'] ?? '')
            );
            PrivateAiStudioService::audit($this->db, (string)$user['id'], 'workspace_staged', 'workspace_file', $staged['path'], null, $staged, $request);
            Response::success(['staged' => $staged], 'File staged inside isolated workspace (live files untouched).', 201);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    public function hacosBridgeStatus(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $settings = PrivateAiStudioService::getSettings($this->db);
        $requests = $this->db->fetchAll(
            "SELECT * FROM ai_tool_runs WHERE tool_name = 'hacos_bridge_request' ORDER BY created_at DESC LIMIT 50"
        );
        NodePullQueueService::markStaleNodesOffline($this->db);
        $onlineNodes = $this->db->fetchAll(
            'SELECT id, name, mode, runtime_type, runtime_version, status, last_heartbeat_at FROM ai_runtime_nodes WHERE status = "online"'
        );
        Response::success([
            'enabled' => !empty($settings['hacos_bridge_enabled']),
            'require_approval' => !empty($settings['hacos_bridge_require_approval']),
            'browser_bridge_enabled' => !empty($settings['hacos_browser_bridge_enabled']),
            'online_nodes' => $onlineNodes,
            'requests' => $requests,
        ]);
    }

    public function submitHacosBridgeRequest(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $body = $request->getBody() ?: [];
        $prompt = trim((string)($body['prompt'] ?? ''));
        $department = mb_substr(trim((string)($body['department'] ?? 'EXEC')), 0, 32);
        if ($prompt === '') {
            Response::error('Prompt is required.', 422);
        }
        $settings = PrivateAiStudioService::getSettings($this->db);
        if (empty($settings['hacos_bridge_enabled'])) {
            Response::error('HACOS Private Runtime Bridge is disabled in System Settings.', 403, null, 'BRIDGE_DISABLED');
        }
        $safePrompt = PrivateAiStudioService::sanitizePromptForBrowserSession($prompt);
        $runId = 'hbr_' . bin2hex(random_bytes(8));
        $status = !empty($settings['hacos_bridge_require_approval']) ? 'pending_approval' : 'approved';
        $this->db->execute(
            'INSERT INTO ai_tool_runs (id, conversation_id, tool_name, arguments_redacted_json, result_summary, approval_status, actor_user_id)
             VALUES (:id, NULL, "hacos_bridge_request", :args, :sum, :st, :uid)',
            [
                'id' => $runId,
                'args' => json_encode([
                    'department' => $department,
                    'prompt_preview' => mb_substr($safePrompt, 0, 240),
                    'prompt_safe' => $safePrompt,
                ], JSON_UNESCAPED_SLASHES),
                'sum' => $status === 'pending_approval' ? 'Queued for superadmin approval before calling private runtime node.' : 'Pre-approved for private runtime dispatch.',
                'st' => $status,
                'uid' => (string)$user['id'],
            ]
        );
        $row = $this->db->fetchOne('SELECT * FROM ai_tool_runs WHERE id = :id LIMIT 1', ['id' => $runId]);
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'hacos_bridge_requested', 'hacos_bridge_request', $runId, null, ['department' => $department, 'status' => $status], $request);
        Response::success(['id' => $runId, 'request' => $row, 'approval_status' => $status], 'HACOS bridge request logged.', 201);
    }

    // =========================================================================
    // Live Model Downloader (Hugging Face GGUF Hub Search + Streaming HTTPS Pull)
    // =========================================================================

    public function searchHubModels(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $q = trim((string)$request->query('q', 'gguf coder'));
        if ($q === '') {
            $q = 'gguf coder';
        }
        $hfToken = trim((string)(getenv('HF_TOKEN') ?: ''));
        $headers = $hfToken !== '' ? ["Authorization: Bearer {$hfToken}"] : [];
        $url = 'https://huggingface.co/api/models?search=' . rawurlencode($q) . '&filter=gguf&sort=downloads&direction=-1&limit=12';
        $res = PrivateAiStudioService::httpGetJson($url, $headers, 12);
        if (!$res['ok']) {
            Response::error($res['error'] ?? ('Hugging Face Hub returned HTTP ' . $res['status'] . '.'), 502);
        }
        $items = [];
        foreach (is_array($res['data']) ? $res['data'] : [] as $m) {
            if (!is_array($m)) {
                continue;
            }
            $items[] = [
                'id' => (string)($m['id'] ?? $m['modelId'] ?? ''),
                'downloads' => (int)($m['downloads'] ?? 0),
                'likes' => (int)($m['likes'] ?? 0),
                'private' => !empty($m['private']),
                'gated' => !empty($m['gated']),
                'last_modified' => $m['lastModified'] ?? null,
            ];
        }
        Response::success(['query' => $q, 'results' => $items, 'hf_token_configured' => $hfToken !== '']);
    }

    public function listHubFiles(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $repoId = trim((string)$request->query('repo', ''));
        if (!preg_match('/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/', $repoId)) {
            Response::error('Invalid Hugging Face repository id (expected owner/repo).', 422);
        }
        $hfToken = trim((string)(getenv('HF_TOKEN') ?: ''));
        $headers = $hfToken !== '' ? ["Authorization: Bearer {$hfToken}"] : [];
        $url = "https://huggingface.co/api/models/{$repoId}/tree/main";
        $res = PrivateAiStudioService::httpGetJson($url, $headers, 12);
        if (!$res['ok']) {
            Response::error($res['error'] ?? ('Hugging Face tree lookup returned HTTP ' . $res['status'] . '.'), 502);
        }
        $files = [];
        foreach (is_array($res['data']) ? $res['data'] : [] as $item) {
            if (!is_array($item) || ($item['type'] ?? '') !== 'file') {
                continue;
            }
            $filePath = (string)($item['path'] ?? '');
            $ext = strtolower(pathinfo($filePath, PATHINFO_EXTENSION));
            if ($filePath === '' || !in_array($ext, PrivateAiStudioService::ALLOWED_EXTENSIONS, true)) {
                continue;
            }
            $encodedPath = str_replace('%2F', '/', rawurlencode($filePath));
            $files[] = [
                'path' => $filePath,
                'size_bytes' => (int)($item['size'] ?? ($item['lfs']['size'] ?? 0)),
                'download_url' => "https://huggingface.co/{$repoId}/resolve/main/{$encodedPath}",
            ];
        }
        usort($files, static fn(array $a, array $b): int => (int)$a['size_bytes'] <=> (int)$b['size_bytes']);
        Response::success(['repo' => $repoId, 'files' => $files]);
    }

    public function listDownloadJobs(Request $request): void
    {
        $this->requireSuperAdmin($request);
        Response::success(['jobs' => PrivateAiStudioService::loadDownloadJobs()]);
    }

    public function startModelDownload(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $body = $request->getBody() ?: [];
        $sourceUrl = trim((string)($body['url'] ?? ''));
        $check = PrivateAiStudioService::isSafePublicDownloadUrl($sourceUrl);
        if (!$check['ok'] || empty($check['parts'])) {
            Response::error((string)($check['error'] ?? 'Invalid download URL.'), 422);
        }
        if (!function_exists('curl_init')) {
            Response::error('PHP cURL extension is required for live model downloads.', 500);
        }
        $urlPath = (string)($check['parts']['path'] ?? '');
        $rawName = basename(rawurldecode($urlPath ?: 'model.gguf'));
        $rawName = explode('?', $rawName)[0];
        $ext = strtolower(pathinfo($rawName, PATHINFO_EXTENSION));
        if ($rawName === '' || !in_array($ext, PrivateAiStudioService::ALLOWED_EXTENSIONS, true)) {
            Response::error("URL filename extension '.{$ext}' is not allowed. Allowed: " . implode(', ', PrivateAiStudioService::ALLOWED_EXTENSIONS), 422);
        }

        $modelName = mb_substr(trim((string)($body['model_name'] ?? pathinfo($rawName, PATHINFO_FILENAME))), 0, 180);
        $format = in_array($ext, PrivateAiStudioService::ALLOWED_FORMATS, true) ? $ext : 'gguf';
        $jobId = 'dlj_' . bin2hex(random_bytes(7));
        $storageKey = 'mdl_' . bin2hex(random_bytes(10)) . '.' . $ext;
        $now = gmdate('c');
        $expectedSize = max(0, (int)($body['expected_size_bytes'] ?? 0));

        $job = [
            'id' => $jobId,
            'model_name' => $modelName !== '' ? $modelName : $rawName,
            'source_url' => $sourceUrl,
            'target_filename' => $rawName,
            'format' => $format,
            'storage_key' => $storageKey,
            'downloaded_bytes' => 0,
            'total_bytes' => $expectedSize,
            'percent' => 0,
            'speed_mbps' => 0,
            'status' => 'queued',
            'error_message' => null,
            'model_id' => null,
            'created_at' => $now,
            'updated_at' => $now,
        ];

        $jobs = PrivateAiStudioService::loadDownloadJobs();
        array_unshift($jobs, $job);
        PrivateAiStudioService::saveDownloadJobs($jobs);
        $host = strtolower((string)($check['parts']['host'] ?? ''));
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'model_download_started', 'download_job', $jobId, null, [
            'model_name' => $job['model_name'],
            'target_filename' => $rawName,
            'host' => $host,
        ], $request);

        // Return 202 immediately so the UI can poll progress while PHP streams the file to disk
        $responseJson = json_encode(['success' => true, 'message' => 'Download queued', 'data' => ['job' => $job], 'job' => $job], JSON_UNESCAPED_SLASHES) ?: '{}';
        while (ob_get_level() > 0) {
            @ob_end_clean();
        }
        http_response_code(202);
        header('Content-Type: application/json; charset=utf-8');
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: no-store');
        header('Content-Length: ' . strlen($responseJson));
        if (function_exists('litespeed_finish_request')) {
            echo $responseJson;
            litespeed_finish_request();
        } elseif (function_exists('fastcgi_finish_request')) {
            echo $responseJson;
            fastcgi_finish_request();
        } else {
            @ignore_user_abort(true);
            header('Connection: close');
            echo $responseJson;
            @flush();
        }

        // Stream directly to private storage with redirect SSRF checks & live SHA-256
        @set_time_limit(0);
        @ignore_user_abort(true);
        $storage = PrivateAiStudioService::resolvePrivateStorageRoot();
        $finalPath = rtrim($storage['path'], '/') . '/' . basename($storageKey);
        $cancelFlag = PrivateAiStudioService::getDownloadsDir() . '/' . basename($jobId) . '.cancel';
        $hfToken = trim((string)(getenv('HF_TOKEN') ?: ''));
        $startedAt = microtime(true);
        $lastUpdateAt = 0.0;
        $downloaded = 0;
        $totalBytes = $expectedSize;
        $out = null;

        $downloadCompleted = false;
        try {
            PrivateAiStudioService::patchDownloadJob($jobId, ['status' => 'downloading']);
            // Resolve up to 5 safe public redirects manually (blocks open-redirect SSRF)
            $effectiveUrl = $sourceUrl;
            $effectiveHost = $host;
            for ($hop = 0; $hop < 5; $hop++) {
                $hopCheck = PrivateAiStudioService::isSafePublicDownloadUrl($effectiveUrl);
                if (!$hopCheck['ok']) {
                    throw new \RuntimeException($hopCheck['error'] ?? 'Blocked redirect destination.');
                }
                $effectiveHost = strtolower((string)($hopCheck['parts']['host'] ?? ''));
                $hCh = curl_init($effectiveUrl);
                if ($hCh === false) {
                    throw new \RuntimeException('Failed to initialize redirect check.');
                }
                $reqHeaders = ['User-Agent: HAMBAK-Private-AI-Studio/1.0'];
                if ($hfToken !== '' && str_ends_with($effectiveHost, 'huggingface.co')) {
                    $reqHeaders[] = "Authorization: Bearer {$hfToken}";
                }
                curl_setopt_array($hCh, [
                    CURLOPT_NOBODY => true,
                    CURLOPT_HEADER => true,
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_FOLLOWLOCATION => false,
                    CURLOPT_TIMEOUT => 15,
                    CURLOPT_SSL_VERIFYPEER => true,
                    CURLOPT_SSL_VERIFYHOST => 2,
                    CURLOPT_HTTPHEADER => $reqHeaders,
                ]);
                $headRaw = (string)curl_exec($hCh);
                $code = (int)curl_getinfo($hCh, CURLINFO_HTTP_CODE);
                $contentLen = (int)curl_getinfo($hCh, CURLINFO_CONTENT_LENGTH_DOWNLOAD);
                curl_close($hCh);
                if ($code >= 300 && $code < 400 && preg_match('/^location:\s*(.+)$/im', $headRaw, $m)) {
                    $loc = trim($m[1]);
                    if (str_starts_with($loc, '/')) {
                        $scheme = (string)($hopCheck['parts']['scheme'] ?? 'https');
                        $loc = "{$scheme}://{$effectiveHost}{$loc}";
                    }
                    $effectiveUrl = $loc;
                    continue;
                }
                if ($contentLen > 0) {
                    $totalBytes = $contentLen;
                }
                break;
            }

            $finalCheck = PrivateAiStudioService::isSafePublicDownloadUrl($effectiveUrl);
            if (!$finalCheck['ok']) {
                throw new \RuntimeException($finalCheck['error'] ?? 'Final download URL blocked.');
            }
            $out = @fopen($finalPath, 'wb');
            if ($out === false) {
                throw new \RuntimeException('Unable to write to private model storage.');
            }
            $hashCtx = hash_init('sha256');
            $dlCh = curl_init($effectiveUrl);
            if ($dlCh === false) {
                throw new \RuntimeException('Failed to initialize model download stream.');
            }
            $dlHeaders = ['User-Agent: HAMBAK-Private-AI-Studio/1.0'];
            $finalHost = strtolower((string)($finalCheck['parts']['host'] ?? ''));
            if ($hfToken !== '' && str_ends_with($finalHost, 'huggingface.co')) {
                $dlHeaders[] = "Authorization: Bearer {$hfToken}";
            }

            curl_setopt_array($dlCh, [
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_CONNECTTIMEOUT => 15,
                CURLOPT_TIMEOUT => 0,
                CURLOPT_BUFFERSIZE => 524288,
                CURLOPT_TCP_KEEPALIVE => 1,
                CURLOPT_HTTPHEADER => $dlHeaders,
                CURLOPT_WRITEFUNCTION => static function ($ch, string $chunk) use ($out, $hashCtx, &$downloaded, &$totalBytes, &$lastUpdateAt, $startedAt, $jobId, $cancelFlag): int {
                    if (is_file($cancelFlag)) {
                        return 0; // aborts cURL cleanly
                    }
                    $len = strlen($chunk);
                    $written = fwrite($out, $chunk);
                    if ($written !== $len) {
                        return 0;
                    }
                    hash_update($hashCtx, $chunk);
                    $downloaded += $len;
                    $nowTs = microtime(true);
                    if (($nowTs - $lastUpdateAt) >= 1.0) {
                        $lastUpdateAt = $nowTs;
                        $elapsed = max(0.25, $nowTs - $startedAt);
                        $speed = round(($downloaded / (1024 * 1024)) / $elapsed, 2);
                        $pct = $totalBytes > 0 ? min(99, (int)round(($downloaded / $totalBytes) * 100)) : 0;
                        PrivateAiStudioService::patchDownloadJob($jobId, [
                            'downloaded_bytes' => $downloaded,
                            'total_bytes' => $totalBytes,
                            'percent' => $pct,
                            'speed_mbps' => $speed,
                        ]);
                    }
                    return $len;
                },
            ]);
            $ok = curl_exec($dlCh);
            $httpCode = (int)curl_getinfo($dlCh, CURLINFO_HTTP_CODE);
            $curlErr = curl_error($dlCh);
            curl_close($dlCh);
            fclose($out);
            $out = null;

            if (is_file($cancelFlag)) {
                @unlink($cancelFlag);
                @unlink($finalPath);
                PrivateAiStudioService::patchDownloadJob($jobId, [
                    'status' => 'cancelled',
                    'error_message' => 'Cancelled by superadmin.',
                ]);
                exit;
            }
            if ($ok === false || $httpCode < 200 || $httpCode >= 300) {
                throw new \RuntimeException($curlErr !== '' ? $curlErr : "Remote server returned HTTP {$httpCode}.");
            }
            $downloadCompleted = true;

            PrivateAiStudioService::patchDownloadJob($jobId, [
                'status' => 'verifying',
                'downloaded_bytes' => $downloaded,
                'total_bytes' => $downloaded,
                'percent' => 100,
            ]);
            $sha = hash_final($hashCtx);
            $modelId = 'mdl_' . bin2hex(random_bytes(8));

            // Reconnect MySQL because large downloads commonly exceed shared-hosting wait_timeout (100s)
            $this->db->reconnect();

            $this->db->execute(
                'INSERT INTO ai_models
                 (id, name, format, architecture, parameter_count, quantization, context_length, checksum_sha256, storage_key, size_bytes, file_count, upload_owner_id, status, validation_notes)
                 VALUES (:id, :name, :fmt, :arch, :pc, :q, :ctx, :sha, :sk, :sz, 1, :oid, "integrity_checked", :notes)',
                [
                    'id' => $modelId,
                    'name' => $job['model_name'],
                    'fmt' => $format,
                    'arch' => ($body['architecture'] ?? null) ?: null,
                    'pc' => ($body['parameter_count'] ?? null) ?: null,
                    'q' => ($body['quantization'] ?? null) ?: null,
                    'ctx' => 4096,
                    'sha' => $sha,
                    'sk' => $storageKey,
                    'sz' => $downloaded,
                    'oid' => (string)$user['id'],
                    'notes' => "Downloaded live from {$host} and verified via streaming SHA-256. Stored privately outside webroot; NOT running until loaded by a compatible runtime node.",
                ]
            );
            $this->db->execute(
                'INSERT INTO ai_model_files (id, model_id, relative_name, size_bytes, checksum_sha256, storage_key, detected_type)
                 VALUES (:id, :mid, :rn, :sz, :sha, :sk, :dt)',
                [
                    'id' => 'mlf_' . bin2hex(random_bytes(8)),
                    'mid' => $modelId,
                    'rn' => $rawName,
                    'sz' => $downloaded,
                    'sha' => $sha,
                    'sk' => $storageKey,
                    'dt' => $format,
                ]
            );
            PrivateAiStudioService::patchDownloadJob($jobId, [
                'status' => 'completed',
                'model_id' => $modelId,
                'downloaded_bytes' => $downloaded,
                'total_bytes' => $downloaded,
                'percent' => 100,
                'error_message' => null,
            ]);
            PrivateAiStudioService::audit($this->db, (string)$user['id'], 'model_download_completed', 'model', $modelId, null, [
                'job_id' => $jobId,
                'size_bytes' => $downloaded,
                'checksum_sha256' => $sha,
            ], $request);
        } catch (Throwable $e) {
            if (is_resource($out)) {
                fclose($out);
            }
            // Never delete a fully downloaded model file if only DB registration failed
            if (!$downloadCompleted) {
                @unlink($finalPath);
            }
            @unlink($cancelFlag);
            PrivateAiStudioService::patchDownloadJob($jobId, [
                'status' => 'failed',
                'error_message' => $downloadCompleted
                    ? 'File downloaded to private storage but DB registration failed: ' . $e->getMessage()
                    : $e->getMessage(),
                'file_preserved' => $downloadCompleted,
            ]);
        }
        exit;
    }

    public function cancelModelDownload(Request $request, array $params = []): void
    {
        $this->requireSuperAdmin($request);
        $jobId = basename(trim((string)($params['job_id'] ?? '')));
        if ($jobId === '') {
            Response::error('Invalid job id.', 422);
        }
        $jobs = PrivateAiStudioService::loadDownloadJobs();
        $found = false;
        foreach ($jobs as $j) {
            if (($j['id'] ?? '') === $jobId) {
                $found = true;
                break;
            }
        }
        if (!$found) {
            Response::notFound('Download job not found.');
        }
        @file_put_contents(PrivateAiStudioService::getDownloadsDir() . '/' . $jobId . '.cancel', '1');
        PrivateAiStudioService::patchDownloadJob($jobId, [
            'status' => 'cancelled',
            'error_message' => 'Cancelled by superadmin.',
        ]);
        Response::success(['cancelled' => true, 'id' => $jobId]);
    }

    // =========================================================================
    // GitHub Public Repo Browser / Importer (strictly pinned to api.github.com)
    // =========================================================================

    public function importGithub(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $body = $request->getBody() ?: [];
        $rawRepo = trim((string)($body['repo'] ?? ''));
        $subPath = trim((string)($body['path'] ?? ''), '/');
        $repo = $rawRepo;
        if (preg_match('#github\.com/([a-zA-Z0-9._-]+/[a-zA-Z0-9._-]+)#i', $rawRepo, $m)) {
            $repo = preg_replace('/\.git$/i', '', $m[1]) ?: $m[1];
        }
        if (!preg_match('/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/', $repo)) {
            Response::error('Enter a valid GitHub repo (owner/name) or URL.', 422);
        }
        $encodedPath = $subPath !== '' ? str_replace('%2F', '/', rawurlencode($subPath)) : '';
        $apiUrl = "https://api.github.com/repos/{$repo}/contents/{$encodedPath}";
        $ghToken = trim((string)(getenv('GITHUB_TOKEN') ?: ''));
        $headers = ['Accept: application/vnd.github+json'];
        if ($ghToken !== '') {
            $headers[] = "Authorization: Bearer {$ghToken}";
        }
        $res = PrivateAiStudioService::httpGetJson($apiUrl, $headers, 12);
        if (!$res['ok']) {
            $code = (int)$res['status'];
            $msg = $code === 404
                ? 'Repository or path not found (for private repos, set GITHUB_TOKEN in server .env).'
                : ($res['error'] ?? "GitHub returned HTTP {$code}.");
            Response::error($msg, $code === 404 ? 404 : 502);
        }
        $payload = $res['data'];
        if (is_array($payload) && array_is_list($payload)) {
            $entries = [];
            foreach (array_slice($payload, 0, 120) as $e) {
                if (!is_array($e)) {
                    continue;
                }
                $entries[] = [
                    'name' => (string)($e['name'] ?? ''),
                    'path' => (string)($e['path'] ?? ''),
                    'type' => ($e['type'] ?? '') === 'dir' ? 'dir' : 'file',
                    'size' => (int)($e['size'] ?? 0),
                ];
            }
            Response::success(['repo' => $repo, 'type' => 'dir', 'path' => $subPath, 'entries' => $entries]);
        }
        $content = '';
        if (is_array($payload) && ($payload['encoding'] ?? '') === 'base64' && !empty($payload['content'])) {
            $decoded = base64_decode(str_replace("\n", '', (string)$payload['content']), true);
            if ($decoded !== false) {
                $content = substr($decoded, 0, 200000);
            }
        }
        Response::success([
            'repo' => $repo,
            'type' => 'file',
            'path' => (string)($payload['path'] ?? $subPath),
            'name' => (string)($payload['name'] ?? basename($subPath)),
            'size' => (int)($payload['size'] ?? strlen($content)),
            'content' => $content,
        ]);
    }

    // =========================================================================
    // Zero-Cloud-Compute Browser Runtime (WebLLM / MLC-LLM)
    // PHP serves catalog, preparation validation, and DB persistence ONLY.
    // Model weights & inference execute strictly inside the admin's browser.
    // =========================================================================

    public function prepareModelForBrowser(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = (string)($params['id'] ?? '');
        $model = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$model) {
            Response::notFound('Model not found.');
        }
        $prep = PrivateAiStudioService::evaluateBrowserPreparation($model);
        $nextStatus = !empty($prep['browser_ready']) ? 'ready_to_configure' : 'compatibility_checked';
        $this->db->execute(
            'UPDATE ai_models SET status = :st, validation_notes = :notes WHERE id = :id',
            ['st' => $nextStatus, 'notes' => (string)$prep['summary'], 'id' => $id]
        );
        PrivateAiStudioService::audit(
            $this->db,
            (string)$user['id'],
            'model_browser_prepared',
            'model',
            $id,
            ['status' => $model['status'] ?? null],
            ['preparation_status' => $prep['preparation_status'], 'browser_ready' => $prep['browser_ready']],
            $request
        );
        $updated = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        Response::success(['model' => $updated, 'preparation' => $prep]);
    }

    public function browserRuntimeCatalog(Request $request): void
    {
        $this->requireSuperAdmin($request);
        Response::success([
            'runtime' => 'browser_webllm',
            'server_executes_inference' => false,
            'models' => PrivateAiStudioService::getBrowserRuntimeCatalog(),
            'note' => 'Verified prebuilt MLC-WebGPU models download directly into the admin browser cache and execute on your device GPU. cPanel/PHP never runs inference.',
        ]);
    }

    public function persistBrowserChatTurn(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $body = $request->getBody() ?: [];
        $userPrompt = trim((string)($body['user_message'] ?? ''));
        $assistantReply = (string)($body['assistant_message'] ?? '');
        $modelId = mb_substr(trim((string)($body['model_id'] ?? 'WebLLM Local')), 0, 180);
        $deviceLabel = mb_substr(trim((string)($body['device_label'] ?? 'Browser Device')), 0, 140);
        $tokenCount = max(0, (int)($body['token_count'] ?? 0));
        $latencyMs = max(0, (int)($body['latency_ms'] ?? 0));
        $stopped = !empty($body['stopped']);

        if ($userPrompt === '' || trim($assistantReply) === '') {
            Response::error('user_message and assistant_message are required.', 422);
        }

        $convId = trim((string)($body['conversation_id'] ?? ''));
        if ($convId !== '') {
            $existing = $this->db->fetchOne(
                'SELECT id FROM ai_conversations WHERE id = :id AND owner_user_id = :uid LIMIT 1',
                ['id' => $convId, 'uid' => (string)$user['id']]
            );
            if (!$existing) {
                $convId = '';
            }
        }
        $convModelId = mb_substr($modelId, 0, 64);
        if ($convId === '') {
            $convId = 'cnv_' . bin2hex(random_bytes(8));
            $title = mb_substr(preg_replace('/\s+/', ' ', $userPrompt) ?: 'Local browser chat', 0, 72);
            $modeRaw = strtolower(trim((string)($body['mode'] ?? 'chat')));
            $safeMode = in_array($modeRaw, ['chat', 'coding'], true) ? $modeRaw : 'chat';
            $this->db->execute(
                'INSERT INTO ai_conversations (id, owner_user_id, title, mode, model_id, system_prompt)
                 VALUES (:id, :uid, :t, :mode, :mid, NULL)',
                ['id' => $convId, 'uid' => (string)$user['id'], 't' => $title, 'mode' => $safeMode, 'mid' => $convModelId]
            );
        }

        $userMsgId = 'msg_' . bin2hex(random_bytes(8));
        $this->db->execute(
            'INSERT INTO ai_messages (id, conversation_id, role, content, status)
             VALUES (:id, :cid, "user", :c, "completed")',
            ['id' => $userMsgId, 'cid' => $convId, 'c' => $userPrompt]
        );

        $astMsgId = 'msg_' . bin2hex(random_bytes(8));
        $prefix = 'local_browser_webllm';
        $maxDevLen = 64 - strlen($prefix) - 3; // space + "(" + ")"
        $cleanDev = trim(preg_replace('/\s+/', ' ', $deviceLabel) ?: 'WebGPU');
        $runtimeModeTag = $maxDevLen > 3
            ? "{$prefix} (" . mb_substr($cleanDev, 0, $maxDevLen) . ')'
            : $prefix;
        $this->db->execute(
            'INSERT INTO ai_messages (id, conversation_id, role, content, model_name, runtime_mode, is_mock, token_count, latency_ms, status)
             VALUES (:id, :cid, "assistant", :c, :mn, :rm, 0, :tc, :lm, :st)',
            [
                'id' => $astMsgId,
                'cid' => $convId,
                'c' => $assistantReply,
                'mn' => mb_substr($modelId, 0, 191),
                'rm' => $runtimeModeTag,
                'tc' => $tokenCount,
                'lm' => $latencyMs,
                'st' => $stopped ? 'stopped' : 'completed',
            ]
        );
        $this->db->execute('UPDATE ai_conversations SET updated_at = NOW() WHERE id = :id', ['id' => $convId]);

        PrivateAiStudioService::audit(
            $this->db,
            (string)$user['id'],
            'local_browser_chat_saved',
            'conversation',
            $convId,
            null,
            ['model_id' => $modelId, 'device_label' => $deviceLabel, 'token_count' => $tokenCount, 'latency_ms' => $latencyMs, 'server_executes_inference' => false],
            $request
        );

        Response::success([
            'conversation_id' => $convId,
            'user_message' => $this->db->fetchOne('SELECT * FROM ai_messages WHERE id = :id', ['id' => $userMsgId]),
            'assistant_message' => $this->db->fetchOne('SELECT * FROM ai_messages WHERE id = :id', ['id' => $astMsgId]),
        ], 'Local browser conversation turn saved.', 201);
    }

    public function listHacosLocalTasks(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $settings = PrivateAiStudioService::getSettings($this->db);
        $enabled = !empty($settings['hacos_bridge_enabled']) && !empty($settings['hacos_browser_bridge_enabled']);
        if (!$enabled) {
            Response::success([
                'enabled' => false,
                'execution_notice' => 'Browser-session HACOS worker is disabled. Enable both HACOS Private Bridge and Browser-Session Local Worker to claim tasks. Note: this is NOT server-side HACOS inference.',
                'tasks' => [],
            ]);
        }
        $rows = $this->db->fetchAll(
            "SELECT id, arguments_redacted_json, approval_status, created_at
             FROM ai_tool_runs
             WHERE tool_name = 'hacos_bridge_request' AND approval_status = 'approved'
             ORDER BY created_at ASC LIMIT 20"
        );
        $tasks = [];
        foreach ($rows as $row) {
            $args = is_string($row['arguments_redacted_json'] ?? null)
                ? (json_decode($row['arguments_redacted_json'], true) ?: [])
                : [];
            $rawPrompt = (string)($args['prompt_safe'] ?? $args['prompt_preview'] ?? '');
            $tasks[] = [
                'id' => (string)$row['id'],
                'department' => (string)($args['department'] ?? 'EXEC'),
                'prompt' => PrivateAiStudioService::sanitizePromptForBrowserSession($rawPrompt),
                'approval_status' => (string)$row['approval_status'],
                'created_at' => (string)$row['created_at'],
            ];
        }
        Response::success([
            'enabled' => true,
            'execution_notice' => 'Tasks execute strictly inside your active browser WebGPU session (browser_session_local). Unavailable when this tab closes; NOT server-side HACOS inference. Backend secrets are never included.',
            'tasks' => $tasks,
        ]);
    }

    public function completeHacosLocalTask(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $taskId = (string)($params['id'] ?? '');
        $settings = PrivateAiStudioService::getSettings($this->db);
        if (empty($settings['hacos_bridge_enabled']) || empty($settings['hacos_browser_bridge_enabled'])) {
            Response::error('HACOS Browser-Session Local Worker is disabled.', 403, null, 'BROWSER_BRIDGE_DISABLED');
        }
        $row = $this->db->fetchOne(
            "SELECT * FROM ai_tool_runs WHERE id = :id AND tool_name = 'hacos_bridge_request' AND approval_status = 'approved' LIMIT 1",
            ['id' => $taskId]
        );
        if (!$row) {
            Response::notFound('Approved HACOS task not found or already executed.');
        }
        $body = $request->getBody() ?: [];
        $responseText = mb_substr(trim((string)($body['response_text'] ?? '')), 0, 12000);
        if ($responseText === '') {
            Response::error('response_text is required.', 422);
        }
        $modelId = mb_substr(trim((string)($body['model_id'] ?? 'WebLLM Local')), 0, 160);
        $deviceLabel = mb_substr(trim((string)($body['device_label'] ?? 'Browser Device')), 0, 140);
        $tokenCount = max(0, (int)($body['token_count'] ?? 0));
        $latencyMs = max(0, (int)($body['latency_ms'] ?? 0));

        $summary = "Completed via browser_session_local ({$deviceLabel}, model: {$modelId}, {$tokenCount} tok, {$latencyMs} ms). NOT server-side HACOS inference.\n\n{$responseText}";
        $this->db->execute(
            'UPDATE ai_tool_runs SET approval_status = "executed", result_summary = :sum, approved_by_user_id = :uid, approved_at = NOW() WHERE id = :id',
            ['sum' => $summary, 'uid' => (string)$user['id'], 'id' => $taskId]
        );
        $updated = $this->db->fetchOne('SELECT * FROM ai_tool_runs WHERE id = :id LIMIT 1', ['id' => $taskId]);
        PrivateAiStudioService::audit(
            $this->db,
            (string)$user['id'],
            'hacos_local_task_completed',
            'hacos_bridge_request',
            $taskId,
            ['approval_status' => 'approved'],
            ['approval_status' => 'executed', 'execution_source' => 'browser_session_local', 'model_id' => $modelId, 'device_label' => $deviceLabel],
            $request
        );
        Response::success([
            'task_id' => $taskId,
            'execution_source' => 'browser_session_local',
            'request' => $updated,
        ]);
    }

    // =========================================================================
    // Phase 2-8: GGUF Metadata Inspector, Pull Queue Polling, KB Sync/Search,
    // File Analysis Extraction, Workspace Shared Gateway, Unified Logs & Node Kit
    // =========================================================================

    public function inspectGgufModel(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = trim((string)($params['id'] ?? ''));
        $model = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$model) {
            Response::notFound('Model not found.');
        }
        $res = GgufMetadataInspector::inspectAndPersistModel($this->db, $model);
        if (empty($res['ok'])) {
            Response::error((string)($res['error'] ?? 'GGUF inspection failed.'), 422);
        }
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'model_gguf_inspected', 'model', $id, null, [
            'architecture' => $res['inspection']['architecture'] ?? null,
            'quantization' => $res['inspection']['quantization'] ?? null,
            'is_mmproj' => !empty($res['inspection']['is_mmproj']),
        ], $request);
        Response::success($res, !empty($res['inspection']['is_mmproj'])
            ? 'Inspected: Multimodal vision projector (mmproj), NOT a standalone text LLM.'
            : 'GGUF header metadata parsed and saved.');
    }

    public function getInferenceJob(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $jobId = trim((string)($params['id'] ?? ''));
        $job = NodePullQueueService::getJobForUser($this->db, $jobId, (string)$user['id']);
        if (!$job) {
            Response::notFound('Inference job not found.');
        }
        Response::success(['job' => $job]);
    }

    public function cancelInferenceJob(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $jobId = trim((string)($params['id'] ?? ''));
        $ok = NodePullQueueService::requestCancel($this->db, $jobId, (string)$user['id']);
        if (!$ok) {
            Response::notFound('Inference job not found.');
        }
        Response::success(['cancelled' => true, 'job_id' => $jobId]);
    }

    public function listUsageLogs(Request $request): void
    {
        $this->requireSuperAdmin($request);
        NodePullQueueService::markStaleNodesOffline($this->db);
        $jobs = $this->db->fetchAll(
            'SELECT id, request_source, node_id, model_id, model_name, runtime_type, status,
                    prompt_tokens, completion_tokens, total_tokens, tokens_per_sec, latency_ms,
                    error_message, claimed_at, started_at, completed_at, created_at
             FROM ai_inference_jobs
             ORDER BY created_at DESC
             LIMIT 100'
        );
        $models = $this->db->fetchAll('SELECT id, name, format, architecture, quantization, size_bytes, status, validation_notes FROM ai_models ORDER BY created_at DESC');
        $nodes = $this->db->fetchAll('SELECT id, name, runtime_type, runtime_version, status, last_heartbeat_at, queue_depth, hardware_json, loaded_models_json FROM ai_runtime_nodes ORDER BY created_at DESC');
        $auditLogs = $this->db->fetchAll('SELECT * FROM ai_audit_logs ORDER BY created_at DESC LIMIT 80');
        $summary = [
            'downloaded_models' => count($models),
            'compatible_llm_models' => count(array_filter($models, static fn(array $m): bool => strtolower((string)($m['architecture'] ?? '')) !== 'mmproj_clip')),
            'projector_only_models' => count(array_filter($models, static fn(array $m): bool => strtolower((string)($m['architecture'] ?? '')) === 'mmproj_clip')),
            'online_nodes' => count(array_filter($nodes, static fn(array $n): bool => ($n['status'] ?? '') === 'online')),
            'offline_nodes' => count(array_filter($nodes, static fn(array $n): bool => ($n['status'] ?? '') === 'offline')),
            'revoked_nodes' => count(array_filter($nodes, static fn(array $n): bool => ($n['status'] ?? '') === 'revoked')),
            'jobs_completed' => count(array_filter($jobs, static fn(array $j): bool => ($j['status'] ?? '') === 'completed')),
            'jobs_failed' => count(array_filter($jobs, static fn(array $j): bool => ($j['status'] ?? '') === 'failed')),
            'jobs_cancelled' => count(array_filter($jobs, static fn(array $j): bool => ($j['status'] ?? '') === 'cancelled')),
            'jobs_active' => count(array_filter($jobs, static fn(array $j): bool => in_array((string)($j['status'] ?? ''), ['queued', 'claimed', 'generating'], true))),
        ];
        Response::success([
            'summary' => $summary,
            'jobs' => $jobs,
            'models' => $models,
            'nodes' => $nodes,
            'audit_logs' => $auditLogs,
        ]);
    }

    public function syncHacosKnowledge(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $res = PrivateAiKnowledgeService::syncFromHacosDocuments($this->db, (string)$user['id'], true);
        if (empty($res['ok'])) {
            Response::error((string)($res['error'] ?? 'Knowledge sync failed.'), 500);
        }
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'knowledge_synced_hacos', 'knowledge_source', 'hacos_docs', null, $res, $request);
        $sources = $this->db->fetchAll('SELECT * FROM ai_knowledge_sources ORDER BY updated_at DESC LIMIT 200');
        Response::success(array_merge($res, ['sources' => $sources]), 'Synced published HACOS knowledge documents into Private AI Studio.');
    }

    public function searchKnowledge(Request $request): void
    {
        $this->requireSuperAdmin($request);
        $body = $request->getBody() ?: [];
        $q = trim((string)($body['query'] ?? $request->query('q', '')));
        $limit = max(1, min(12, (int)($body['limit'] ?? 5)));
        if ($q === '') {
            Response::error('Query is required.', 422);
        }
        $hits = PrivateAiKnowledgeService::searchApproved($this->db, $q, $limit);
        Response::success(['query' => $q, 'method' => 'local_bm25_lexical', 'results' => $hits]);
    }

    public function addKnowledgeSource(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $body = $request->getBody() ?: [];
        $res = PrivateAiKnowledgeService::indexCustomSource(
            $this->db,
            (string)$user['id'],
            (string)($body['source_type'] ?? 'doc'),
            (string)($body['source_key'] ?? ''),
            (string)($body['title'] ?? ''),
            (string)($body['content'] ?? ''),
            !empty($body['approve'] ?? true)
        );
        if (empty($res['ok'])) {
            Response::error((string)($res['error'] ?? 'Unable to index source.'), 422);
        }
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'knowledge_source_indexed', 'knowledge_source', (string)($res['source']['id'] ?? ''), null, ['chunks' => $res['chunks_created'] ?? 0], $request);
        Response::success($res, 'Knowledge source indexed locally.', 201);
    }

    public function extractFileForAnalysis(Request $request): void
    {
        $this->requireSuperAdmin($request);
        if (!empty($_FILES['file']['tmp_name']) && is_uploaded_file((string)$_FILES['file']['tmp_name'])) {
            $name = basename((string)($_FILES['file']['name'] ?? 'document.txt'));
            $res = PrivateAiKnowledgeService::extractTextFromFile((string)$_FILES['file']['tmp_name'], $name);
        } else {
            $body = $request->getBody() ?: [];
            $name = basename((string)($body['filename'] ?? 'note.txt'));
            $content = (string)($body['content'] ?? '');
            $tmp = tempnam(sys_get_temp_dir(), 'hbk_fa_');
            if ($tmp === false) {
                Response::error('Unable to create temp buffer for extraction.', 500);
            }
            file_put_contents($tmp, $content);
            $res = PrivateAiKnowledgeService::extractTextFromFile($tmp, $name);
            @unlink($tmp);
        }
        if (empty($res['ok'])) {
            Response::error((string)($res['error'] ?? 'Extraction failed.'), 422);
        }
        Response::success($res);
    }

    public function askWorkspace(Request $request): void
    {
        $user = $this->requireSuperAdmin($request);
        $body = $request->getBody() ?: [];
        $prompt = trim((string)($body['prompt'] ?? ''));
        $toolContext = trim((string)($body['context'] ?? ''));
        $module = strtolower(trim((string)($body['module'] ?? 'workspace_tool')));
        if ($prompt === '') {
            Response::error('Prompt is required.', 422);
        }
        $safeContext = mb_substr(PrivateAiStudioService::sanitizePromptForBrowserSession($toolContext), 0, 12000);
        $kbHits = PrivateAiKnowledgeService::searchApproved($this->db, $prompt, 3);
        $kbBlock = PrivateAiKnowledgeService::formatContextBlock($kbHits);

        $rolePrompts = [
            'coding' => 'You are HAMBAK Coding Assistant. Explain code accurately, propose unified diffs when asked, never fabricate secrets.',
            'file_analysis' => 'You are HAMBAK File Analysis Assistant. Answer strictly using the extracted document content below.',
            'database' => 'You are HAMBAK Read-Only Database Assistant. Analyze schema structure and suggest safe SELECT/migration SQL without modifying production directly.',
            'api_dev' => 'You are HAMBAK API Architecture Assistant. Design clean REST endpoints, auth checks, and payload schemas.',
            'debugging' => 'You are HAMBAK Debugging Centre Assistant. Identify root causes from logs/code and propose minimal safe fixes.',
            'terminal' => 'You are HAMBAK Safe Terminal & Test Advisor. Suggest verification commands for local/sandbox runs only; never claim commands ran on cPanel.',
        ];
        $sys = ($rolePrompts[$module] ?? 'You are HAMBAK Private AI Studio workspace assistant.') . ($kbBlock !== '' ? "\n\n{$kbBlock}" : '');
        $userMsg = $safeContext !== '' ? "Context:\n```\n{$safeContext}\n```\n\nTask:\n{$prompt}" : $prompt;

        $settings = PrivateAiStudioService::getSettings($this->db);
        $modelRow = !empty($body['model_id']) ? $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => (string)$body['model_id']]) : null;
        if ($modelRow && $this->isVisionProjectorModel($modelRow)) {
            Response::error('Selected file is a multimodal vision projector (mmproj/CLIP), NOT a standalone text LLM.', 422, null, 'MODEL_NOT_STANDALONE_LLM');
        }

        $routing = RuntimeRouterService::selectBestRuntime(
            $this->db,
            $modelRow ?: null,
            isset($body['node_id']) ? (string)$body['node_id'] : null,
            $module,
            !empty($settings['private_local_models_only'])
        );
        $selectedNode = $routing['selected'];
        if (!$selectedNode) {
            Response::success([
                'status' => 'offline',
                'queued' => false,
                'message' => (string)$routing['explanation'],
                'routing' => [
                    'fallback_used' => false,
                    'alternatives' => [],
                ],
                'citations' => $kbHits,
            ]);
        }

        if (($selectedNode['runtime_type'] ?? '') === 'llama_cpp_pull') {
            $job = NodePullQueueService::enqueueJob($this->db, [
                'request_source' => $module === 'file_analysis' ? 'file_analysis' : 'workspace_tool',
                'node_id' => (string)$selectedNode['id'],
                'model_id' => $modelRow['id'] ?? null,
                'model_name' => (string)($modelRow['name'] ?? 'Private Local GGUF'),
                'messages' => [
                    ['role' => 'system', 'content' => $sys],
                    ['role' => 'user', 'content' => $userMsg],
                ],
                'options' => is_array($body['options'] ?? null) ? $body['options'] : ['max_tokens' => 768, 'temperature' => 0.25],
                'citations' => $kbHits,
                'created_by_user_id' => (string)$user['id'],
            ]);

            Response::success([
                'status' => 'queued',
                'queued' => true,
                'job_id' => (string)$job['id'],
                'node_id' => (string)$selectedNode['id'],
                'node_name' => (string)$selectedNode['name'],
                'routing' => [
                    'device_class' => $routing['selected_enriched']['device_class'] ?? null,
                    'fallback_used' => $routing['fallback_used'],
                    'fallback_reason' => $routing['fallback_reason'],
                    'explanation' => $routing['explanation'],
                ],
                'citations' => $kbHits,
            ], $routing['fallback_used'] ? (string)$routing['fallback_reason'] : 'Workspace request queued for private HAMBAK runtime.', 202);
        }

        // Direct online OpenAI-compatible runtime (e.g. always-on llama.cpp/Ollama/vLLM)
        $adapter = PrivateAiStudioService::resolveAdapterForNode($selectedNode, null, !empty($settings['private_local_models_only']));
        $gen = $adapter->generate([
            'prompt' => $userMsg,
            'messages' => [
                ['role' => 'system', 'content' => $sys],
                ['role' => 'user', 'content' => $userMsg],
            ],
            'model_name' => $modelRow['name'] ?? 'default',
            'runtime_model_id' => $modelRow['alias'] ?? $modelRow['name'] ?? 'default',
            'options' => is_array($body['options'] ?? null) ? $body['options'] : ['max_tokens' => 768, 'temperature' => 0.25],
        ]);
        Response::success([
            'status' => (string)($gen['status'] ?? 'completed'),
            'queued' => false,
            'node_id' => (string)$selectedNode['id'],
            'node_name' => (string)$selectedNode['name'],
            'content' => (string)($gen['content'] ?? ''),
            'model_name' => (string)($gen['model_name'] ?? ''),
            'latency_ms' => (int)($gen['latency_ms'] ?? 0),
            'routing' => [
                'device_class' => $routing['selected_enriched']['device_class'] ?? null,
                'fallback_used' => $routing['fallback_used'],
                'fallback_reason' => $routing['fallback_reason'],
                'explanation' => $routing['explanation'],
            ],
            'citations' => $kbHits,
        ]);
    }

    public function downloadNodeKit(Request $request): void
    {
        $this->requireSuperAdmin($request);
        if (!class_exists(ZipArchive::class)) {
            Response::error('PHP ZipArchive extension is required to bundle the Windows Node kit.', 500);
        }
        $candidates = [
            dirname(__DIR__, 2) . '/tools/hambak-private-ai-node',
            dirname(__DIR__) . '/tools/hambak-private-ai-node',
            dirname(__DIR__, 2) . '/public/downloads/hambak-private-ai-node',
        ];
        $kitDir = null;
        foreach ($candidates as $cand) {
            if (is_dir($cand) && is_file($cand . '/hambak_node.py')) {
                $kitDir = $cand;
                break;
            }
        }
        if ($kitDir === null) {
            Response::error('Windows Node Kit files are not yet deployed on the server.', 404);
        }
        $tmpZip = tempnam(sys_get_temp_dir(), 'hbk_nodekit_');
        if ($tmpZip === false) {
            Response::error('Unable to create temporary ZIP buffer.', 500);
        }
        $zip = new ZipArchive();
        if ($zip->open($tmpZip, ZipArchive::OVERWRITE | ZipArchive::CREATE) !== true) {
            @unlink($tmpZip);
            Response::error('Unable to initialize ZIP archive.', 500);
        }
        $allowedFiles = ['hambak_node.py', 'setup_windows.ps1', 'start_hambak_node.bat', 'config.example.json', 'README_WINDOWS.md'];
        foreach ($allowedFiles as $fname) {
            $path = $kitDir . '/' . $fname;
            if (is_file($path)) {
                $zip->addFile($path, 'hambak-private-ai-node/' . $fname);
            }
        }
        $zip->close();

        header('Content-Type: application/zip');
        header('Content-Disposition: attachment; filename="hambak-private-ai-node-windows.zip"');
        header('Content-Length: ' . (string)filesize($tmpZip));
        header('Cache-Control: no-store');
        readfile($tmpZip);
        @unlink($tmpZip);
        exit;
    }

    public function downloadAndroidKit(Request $request): void
    {
        $this->requireSuperAdmin($request);
        if (!class_exists(ZipArchive::class)) {
            Response::error('PHP ZipArchive extension is required to bundle the Android AI Runtime kit.', 500);
        }
        $candidates = [
            dirname(__DIR__, 2) . '/tools/hambak-android-ai-node',
            dirname(__DIR__) . '/tools/hambak-android-ai-node',
            dirname(__DIR__, 2) . '/public/downloads/hambak-android-ai-node',
        ];
        $kitDir = null;
        foreach ($candidates as $cand) {
            if (is_dir($cand) && is_file($cand . '/hambak_android_node.py')) {
                $kitDir = $cand;
                break;
            }
        }
        if ($kitDir === null) {
            Response::error('Android AI Runtime Kit files are not yet deployed on the server.', 404);
        }
        $tmpZip = tempnam(sys_get_temp_dir(), 'hbk_androidkit_');
        if ($tmpZip === false) {
            Response::error('Unable to create temporary ZIP buffer.', 500);
        }
        $zip = new ZipArchive();
        if ($zip->open($tmpZip, ZipArchive::OVERWRITE | ZipArchive::CREATE) !== true) {
            @unlink($tmpZip);
            Response::error('Unable to initialize ZIP archive.', 500);
        }
        $allowedFiles = [
            'hambak_android_node.py',
            'install_android_termux.sh',
            'start_hambak_android.sh',
            'diagnostics_android.sh',
            'uninstall_android.sh',
            'package_prebuilt_android.sh',
            'config.android.example.json',
            'runtime_checksums.json',
            'runtime_manifest.json',
            'README_ANDROID_TERMUX.md',
            'UPGRADE_AND_ROLLBACK.md',
            'TROUBLESHOOTING.md',
        ];
        foreach ($allowedFiles as $fname) {
            $path = $kitDir . '/' . $fname;
            if (is_file($path)) {
                $zip->addFile($path, 'hambak-android-ai-node/' . $fname);
            }
        }
        $zip->close();

        header('Content-Type: application/zip');
        header('Content-Disposition: attachment; filename="hambak-android-ai-node.zip"');
        header('Content-Length: ' . (string)filesize($tmpZip));
        header('Cache-Control: no-store');
        readfile($tmpZip);
        @unlink($tmpZip);
        exit;
    }

    // =========================================================================
    // Model Library Audit, Local Streaming Download, Integrity Verify & Helpers
    // =========================================================================

    /**
     * Resolve and strictly verify a model file resides inside the private storage root.
     * @param array<string, mixed> $model
     * @return array{ok: bool, path: string, real_root: string, outside_webroot: bool, size_bytes: int, error?: string}
     */
    public static function resolveVerifiedModelPath(array $model): array
    {
        $storage = PrivateAiStudioService::resolvePrivateStorageRoot();
        $rootReal = realpath($storage['path']) ?: rtrim($storage['path'], '/');
        $rootNorm = rtrim(str_replace('\\', '/', $rootReal), '/');
        $key = basename(trim((string)($model['storage_key'] ?? '')));
        if ($key === '' || $key === '.' || $key === '..') {
            return ['ok' => false, 'path' => '', 'real_root' => $rootNorm, 'outside_webroot' => (bool)$storage['outside_webroot'], 'size_bytes' => 0, 'error' => 'Model record has no valid storage_key.'];
        }
        $candidate = $rootNorm . '/' . $key;
        if (!is_file($candidate)) {
            return ['ok' => false, 'path' => $candidate, 'real_root' => $rootNorm, 'outside_webroot' => (bool)$storage['outside_webroot'], 'size_bytes' => 0, 'error' => 'Model file not found on server disk.'];
        }
        $fileReal = realpath($candidate);
        if ($fileReal === false) {
            return ['ok' => false, 'path' => $candidate, 'real_root' => $rootNorm, 'outside_webroot' => (bool)$storage['outside_webroot'], 'size_bytes' => 0, 'error' => 'Unable to resolve real file path.'];
        }
        $fileNorm = str_replace('\\', '/', $fileReal);
        if (!str_starts_with($fileNorm, $rootNorm . '/')) {
            return ['ok' => false, 'path' => '', 'real_root' => $rootNorm, 'outside_webroot' => false, 'size_bytes' => 0, 'error' => 'Blocked unsafe storage path outside private model root.'];
        }
        $sz = (int)(@filesize($fileNorm) ?: 0);
        return ['ok' => true, 'path' => $fileNorm, 'real_root' => $rootNorm, 'outside_webroot' => !str_contains($fileNorm, '/public_html/'), 'size_bytes' => $sz];
    }

    /**
     * Sanitize a downloadable filename preserving the real model extension (e.g. .gguf).
     * @param array<string, mixed> $model
     */
    public static function resolveDownloadFilename(array $model, ?array $fileRow = null): string
    {
        $fmt = strtolower(trim((string)($model['format'] ?? 'gguf')));
        if ($fmt === '' || !preg_match('/^[a-z0-9]{1,16}$/', $fmt)) {
            $fmt = 'gguf';
        }
        $candidate = trim((string)($fileRow['relative_name'] ?? ''));
        if ($candidate === '') {
            $candidate = trim((string)($model['name'] ?? 'model'));
        }
        $candidate = basename(str_replace('\\', '/', $candidate));
        $candidate = preg_replace('/[^A-Za-z0-9._-]+/', '-', $candidate) ?: 'model';
        $candidate = trim($candidate, '.-_');
        if ($candidate === '') {
            $candidate = (string)($model['id'] ?? 'model');
        }
        if ($fmt !== '' && !str_ends_with(strtolower($candidate), '.' . $fmt) && !preg_match('/\.(gguf|safetensors|onnx|json|bin)$/i', $candidate)) {
            $candidate .= '.' . $fmt;
        }
        return $candidate;
    }

    /**
     * Stream a verified private model file with HTTP Range resume support and SHA-256 header.
     * Shared by super-admin browser downloads and authenticated Windows node pulls.
     * @param array<string, mixed> $model
     */
    public static function streamModelFileResponse(Database $db, array $model, ?string $expectedHeaderChecksum = null): void
    {
        $resolved = self::resolveVerifiedModelPath($model);
        if (empty($resolved['ok']) || empty($resolved['path'])) {
            Response::error((string)($resolved['error'] ?? 'Model file is unavailable on server disk.'), 404, null, 'MODEL_FILE_MISSING');
        }
        $filePath = $resolved['path'];
        $fileSize = (int)$resolved['size_bytes'];
        if ($fileSize <= 0) {
            Response::error('Model file on server is empty (0 bytes).', 422, null, 'MODEL_FILE_EMPTY');
        }
        $fileRow = null;
        try {
            $fileRow = $db->fetchOne('SELECT * FROM ai_model_files WHERE model_id = :id LIMIT 1', ['id' => (string)$model['id']]);
        } catch (Throwable) {
        }
        $downloadName = self::resolveDownloadFilename($model, $fileRow);
        $sha = strtolower(trim((string)($expectedHeaderChecksum ?? ($model['checksum_sha256'] ?? ''))));

        // Release PHP session lock and clear output buffers so multi-GB files never exhaust RAM
        if (session_status() === PHP_SESSION_ACTIVE) {
            @session_write_close();
        }
        @set_time_limit(0);
        @ignore_user_abort(false);
        while (ob_get_level() > 0) {
            @ob_end_clean();
        }

        $start = 0;
        $end = $fileSize - 1;
        $isPartial = false;
        $rangeHeader = (string)($_SERVER['HTTP_RANGE'] ?? '');
        if ($rangeHeader !== '' && preg_match('/bytes=(\d*)-(\d*)/i', $rangeHeader, $m)) {
            if ($m[1] !== '') {
                $start = (int)$m[1];
                $end = $m[2] !== '' ? min((int)$m[2], $fileSize - 1) : ($fileSize - 1);
            } elseif ($m[2] !== '') {
                $suffix = (int)$m[2];
                $start = max(0, $fileSize - $suffix);
                $end = $fileSize - 1;
            }
            if ($start > $end || $start >= $fileSize || $start < 0) {
                http_response_code(416);
                header("Content-Range: bytes */{$fileSize}");
                exit;
            }
            $isPartial = true;
        }

        $length = ($end - $start) + 1;
        $isHead = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET')) === 'HEAD';
        $recommendedChunkBytes = 16 * 1024 * 1024; // 16 MiB — stays safely below LiteSpeed's ~500 MiB dynamic response cap

        http_response_code($isPartial ? 206 : 200);
        header('Content-Type: application/octet-stream');
        header("Content-Disposition: attachment; filename=\"{$downloadName}\"; filename*=UTF-8''" . rawurlencode($downloadName));
        header('Accept-Ranges: bytes');
        header('Content-Length: ' . (string)$length);
        if ($isPartial) {
            header("Content-Range: bytes {$start}-{$end}/{$fileSize}");
        }
        header('X-Content-Type-Options: nosniff');
        header('X-Model-Filename: ' . $downloadName);
        header('X-Model-Size-Bytes: ' . (string)$fileSize);
        header('X-Max-Chunk-Bytes: ' . (string)$recommendedChunkBytes);
        if ($sha !== '') {
            header('X-Checksum-SHA256: ' . $sha);
        }
        header('Access-Control-Expose-Headers: Content-Disposition, Content-Length, Content-Range, Accept-Ranges, X-Checksum-SHA256, X-Model-Filename, X-Model-Size-Bytes, X-Max-Chunk-Bytes');
        header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
        header('Pragma: no-cache');
        header('X-LiteSpeed-Cache-Control: no-cache');
        header('X-Accel-Buffering: no');
        if (function_exists('apache_setenv')) {
            @apache_setenv('no-gzip', '1');
        }
        if ($isHead) {
            exit;
        }

        $fh = @fopen($filePath, 'rb');
        if ($fh === false) {
            Response::error('Unable to open model file for reading.', 500, null, 'MODEL_FILE_UNREADABLE');
        }
        if ($start > 0 && @fseek($fh, $start) !== 0) {
            fclose($fh);
            Response::error('Unable to seek to requested byte range.', 500);
        }

        $remaining = $length;
        $chunkSize = 1024 * 1024; // 1 MB streaming chunks
        while ($remaining > 0 && !feof($fh) && !connection_aborted()) {
            $toRead = min($chunkSize, $remaining);
            $buf = @fread($fh, $toRead);
            if ($buf === false || $buf === '') {
                break;
            }
            echo $buf;
            $remaining -= strlen($buf);
            if (ob_get_level() > 0) {
                @ob_flush();
            }
            flush();
        }
        fclose($fh);
        exit;
    }

    /**
     * GET /api/admin/ai/models/:id/download
     */
    public function downloadModelFile(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = trim((string)($params['id'] ?? ''));
        $model = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$model) {
            Response::notFound('Model not found.');
        }
        $resolved = self::resolveVerifiedModelPath($model);
        if (empty($resolved['ok'])) {
            Response::error((string)($resolved['error'] ?? 'Model file is missing on server disk.'), 404, null, 'MODEL_FILE_MISSING');
        }
        $rangeHeader = trim((string)($_SERVER['HTTP_RANGE'] ?? ''));
        $isInitialChunk = ($rangeHeader === '' || preg_match('/^bytes=0-/i', $rangeHeader) === 1);
        if ($isInitialChunk) {
            PrivateAiStudioService::audit($this->db, (string)$user['id'], 'model_file_downloaded', 'model', $id, null, [
                'name' => $model['name'] ?? null,
                'storage_key' => $model['storage_key'] ?? null,
                'size_bytes' => $resolved['size_bytes'],
                'range' => $rangeHeader,
            ], $request);
        }
        self::streamModelFileResponse($this->db, $model);
    }

    /**
     * Derive a domain-separated HMAC-SHA256 signing key for short-lived model download links.
     * Fails closed if no server secret (ENCRYPTION_KEY / APP_KEY / JWT_SECRET) is configured.
     */
    private static function deriveDownloadSigningKey(): string
    {
        $secret = $_ENV['ENCRYPTION_KEY']
            ?? $_ENV['APP_KEY']
            ?? $_ENV['JWT_SECRET']
            ?? getenv('ENCRYPTION_KEY')
            ?? getenv('APP_KEY')
            ?? getenv('JWT_SECRET');
        if (!is_string($secret) || trim($secret) === '') {
            Response::error('Server download signing secret is not configured.', 500, null, 'DOWNLOAD_SIGNING_UNCONFIGURED');
        }
        return hash_hkdf('sha256', trim($secret), 32, 'hambak-model-dl-v1');
    }

    /**
     * Build the canonical signed payload for a short-lived model download URL.
     */
    private static function signDownloadToken(string $modelId, int $exp, string $uid, string $nonce): string
    {
        $payload = "v1|{$modelId}|{$exp}|{$uid}|{$nonce}";
        return hash_hmac('sha256', $payload, self::deriveDownloadSigningKey());
    }

    /**
     * POST /api/admin/ai/models/:id/download-link
     * Issues a 15-minute HMAC-SHA256 signed direct HTTPS URL so mobile browsers,
     * Android DownloadManager, Safari, and Termux can download natively without Bearer headers.
     */
    public function createModelDownloadLink(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = trim((string)($params['id'] ?? ''));
        if ($id === '' || strlen($id) > 128) {
            Response::error('Invalid model identifier.', 400, null, 'INVALID_MODEL_ID');
        }
        $model = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$model) {
            Response::notFound('Model not found.');
        }
        $resolved = self::resolveVerifiedModelPath($model);
        if (empty($resolved['ok'])) {
            Response::error((string)($resolved['error'] ?? 'Model file is missing on server disk.'), 404, null, 'MODEL_FILE_MISSING');
        }
        $fileSize = (int)$resolved['size_bytes'];
        if ($fileSize <= 0) {
            Response::error('Model file on server is empty (0 bytes).', 422, null, 'MODEL_FILE_EMPTY');
        }
        $fileRow = null;
        try {
            $fileRow = $this->db->fetchOne('SELECT * FROM ai_model_files WHERE model_id = :id LIMIT 1', ['id' => $id]);
        } catch (Throwable) {
        }
        $downloadName = self::resolveDownloadFilename($model, $fileRow);
        $sha = strtolower(trim((string)($model['checksum_sha256'] ?? '')));
        $ttlSec = 900; // 15 minutes
        $exp = time() + $ttlSec;
        $uid = preg_replace('/[^A-Za-z0-9_-]/', '', (string)($user['id'] ?? 'admin')) ?: 'admin';
        $uid = substr($uid, 0, 64);
        $nonce = bin2hex(random_bytes(16));
        $sig = self::signDownloadToken($id, $exp, $uid, $nonce);

        $url = '/api/public-ai/models/' . rawurlencode($id) . '/download'
            . '?exp=' . $exp
            . '&uid=' . rawurlencode($uid)
            . '&nonce=' . $nonce
            . '&sig=' . $sig;

        $expiresAtUtc = gmdate('Y-m-d\TH:i:s\Z', $exp);
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'model_download_link_created', 'model', $id, null, [
            'name' => $model['name'] ?? null,
            'filename' => $downloadName,
            'size_bytes' => $fileSize,
            'expires_at_utc' => $expiresAtUtc,
        ], $request);

        Response::json([
            'success' => true,
            'url' => $url,
            'filename' => $downloadName,
            'size_bytes' => $fileSize,
            'checksum_sha256' => preg_match('/^[a-f0-9]{64}$/', $sha) ? $sha : null,
            'expires_in_sec' => $ttlSec,
            'expires_at_utc' => $expiresAtUtc,
        ]);
    }

    /**
     * GET|HEAD /api/public-ai/models/:id/download
     * Verifies a short-lived HMAC-SHA256 signature and streams the model file natively from disk
     * with HTTP Range resume support and zero PHP RAM buffering.
     */
    public function downloadModelSigned(Request $request, array $params = []): void
    {
        $id = trim((string)($params['id'] ?? ''));
        $expRaw = trim((string)$request->query('exp', ''));
        $uid = trim((string)$request->query('uid', ''));
        $nonce = strtolower(trim((string)$request->query('nonce', '')));
        $sig = strtolower(trim((string)$request->query('sig', '')));

        if (
            $id === '' || strlen($id) > 128
            || preg_match('/^\d{10,12}$/', $expRaw) !== 1
            || preg_match('/^[A-Za-z0-9_-]{1,64}$/', $uid) !== 1
            || preg_match('/^[a-f0-9]{16,64}$/', $nonce) !== 1
            || preg_match('/^[a-f0-9]{64}$/', $sig) !== 1
        ) {
            Response::error('Invalid or missing download signature.', 403, null, 'DOWNLOAD_SIGNATURE_INVALID');
        }

        $now = time();
        $exp = (int)$expRaw;
        if ($exp < $now || $exp > $now + 960) {
            Response::error('This download link has expired. Generate a fresh link in Private AI Studio.', 403, null, 'DOWNLOAD_LINK_EXPIRED');
        }

        $expectedSig = self::signDownloadToken($id, $exp, $uid, $nonce);
        if (!hash_equals($expectedSig, $sig)) {
            Response::error('Download signature verification failed.', 403, null, 'DOWNLOAD_SIGNATURE_INVALID');
        }

        $model = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$model) {
            Response::notFound('Model not found.');
        }
        $resolved = self::resolveVerifiedModelPath($model);
        if (empty($resolved['ok'])) {
            Response::error((string)($resolved['error'] ?? 'Model file is missing on server disk.'), 404, null, 'MODEL_FILE_MISSING');
        }

        $isHead = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET')) === 'HEAD';
        $rangeHeader = trim((string)($_SERVER['HTTP_RANGE'] ?? ''));
        $isInitialChunk = ($rangeHeader === '' || preg_match('/^bytes=0-/i', $rangeHeader) === 1);
        if (!$isHead && $isInitialChunk) {
            PrivateAiStudioService::audit($this->db, $uid, 'model_file_downloaded_signed', 'model', $id, null, [
                'name' => $model['name'] ?? null,
                'storage_key' => $model['storage_key'] ?? null,
                'size_bytes' => $resolved['size_bytes'],
                'range' => $rangeHeader,
            ], $request);
        }

        self::streamModelFileResponse($this->db, $model);
    }

    /**
     * POST /api/admin/ai/models/:id/verify-integrity
     * Streams SHA-256 directly from disk and validates GGUF magic header without loading weights into RAM.
     */
    public function verifyModelIntegrity(Request $request, array $params = []): void
    {
        $user = $this->requireSuperAdmin($request);
        $id = trim((string)($params['id'] ?? ''));
        $model = $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$model) {
            Response::notFound('Model not found.');
        }
        $resolved = self::resolveVerifiedModelPath($model);
        if (empty($resolved['ok']) || empty($resolved['path'])) {
            Response::success([
                'ok' => false,
                'file_exists' => false,
                'actual_size_bytes' => 0,
                'expected_size_bytes' => (int)($model['size_bytes'] ?? 0),
                'size_matches' => false,
                'checksum_matches' => false,
                'magic_valid' => false,
                'message' => (string)($resolved['error'] ?? 'Model file not found on server disk.'),
                'verified_at' => gmdate('c'),
            ]);
        }

        @set_time_limit(0);
        $path = $resolved['path'];
        $actualSize = (int)$resolved['size_bytes'];
        $expectedSize = (int)($model['size_bytes'] ?? 0);
        $expectedSha = strtolower(trim((string)($model['checksum_sha256'] ?? '')));
        $actualSha = strtolower((string)(@hash_file('sha256', $path) ?: ''));

        $fmt = strtolower(trim((string)($model['format'] ?? '')));
        $magicValid = true;
        $isGguf = false;
        if ($fmt === 'gguf' || str_ends_with(strtolower($path), '.gguf')) {
            $fh = @fopen($path, 'rb');
            $magic = $fh ? (string)@fread($fh, 4) : '';
            if ($fh) {
                fclose($fh);
            }
            $isGguf = ($magic === 'GGUF');
            $magicValid = $isGguf;
        }

        $sizeMatches = ($expectedSize <= 0) || ($actualSize === $expectedSize);
        $checksumMatches = ($expectedSha !== '') ? hash_equals($expectedSha, $actualSha) : null;
        $allOk = $sizeMatches && $magicValid && ($checksumMatches !== false);
        $verifiedAt = gmdate('c');

        $report = [
            'ok' => $allOk,
            'file_exists' => true,
            'storage_path' => $path,
            'outside_webroot' => $resolved['outside_webroot'],
            'actual_size_bytes' => $actualSize,
            'expected_size_bytes' => $expectedSize,
            'size_matches' => $sizeMatches,
            'actual_sha256' => $actualSha,
            'expected_sha256' => $expectedSha !== '' ? $expectedSha : null,
            'checksum_matches' => $checksumMatches,
            'is_gguf' => $isGguf,
            'magic_valid' => $magicValid,
            'verified_at' => $verifiedAt,
            'message' => $allOk
                ? ($checksumMatches === true
                    ? 'Integrity PASSED: SHA-256 checksum, file size, and binary header match.'
                    : 'File exists and binary header is valid (no prior SHA-256 recorded; newly computed checksum returned).')
                : 'Integrity WARNING: ' . (!$magicValid ? 'invalid GGUF magic header; ' : '') . (!$sizeMatches ? 'file size mismatch; ' : '') . ($checksumMatches === false ? 'SHA-256 mismatch;' : ''),
        ];

        $meta = [];
        if (!empty($model['metadata_json'])) {
            $dec = json_decode((string)$model['metadata_json'], true);
            if (is_array($dec)) {
                $meta = $dec;
            }
        }
        $meta['integrity_check'] = $report;
        $this->db->execute(
            'UPDATE ai_models SET metadata_json = :meta, updated_at = NOW() WHERE id = :id',
            ['meta' => json_encode($meta, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), 'id' => $id]
        );
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'model_integrity_verified', 'model', $id, null, [
            'ok' => $allOk,
            'size_bytes' => $actualSize,
            'checksum_matches' => $checksumMatches,
        ], $request);
        Response::success($report);
    }

    /**
     * GET /api/admin/ai/models/storage
     * Real server storage audit: DB records vs actual files on disk, orphans, failed jobs, and node-side models.
     */
    public function storageAudit(Request $request): void
    {
        $this->requireSuperAdmin($request);
        NodePullQueueService::markStaleNodesOffline($this->db);
        $storage = PrivateAiStudioService::resolvePrivateStorageRoot();
        $rootReal = realpath($storage['path']) ?: rtrim($storage['path'], '/');
        $nodes = $this->db->fetchAll(
            'SELECT id, name, runtime_type, status, hardware_json, loaded_models_json, last_heartbeat_at FROM ai_runtime_nodes WHERE status <> "revoked"'
        );
        $rawModels = $this->db->fetchAll('SELECT * FROM ai_models ORDER BY created_at DESC');
        $models = $this->enrichModelsForLibrary($rawModels, $nodes);

        $linkedKeys = [];
        $filesPresent = 0;
        $filesMissing = 0;
        $totalDbBytes = 0;
        $totalDiskLinkedBytes = 0;
        foreach ($models as $m) {
            if (!empty($m['storage_key'])) {
                $linkedKeys[basename((string)$m['storage_key'])] = true;
            }
            $totalDbBytes += max(0, (int)($m['size_bytes'] ?? 0));
            if (!empty($m['file_exists'])) {
                $filesPresent++;
                $totalDiskLinkedBytes += max(0, (int)($m['actual_size_bytes'] ?? 0));
            } else {
                $filesMissing++;
            }
        }

        $orphanFiles = [];
        $totalDiskBytes = $totalDiskLinkedBytes;
        if (is_dir($rootReal)) {
            $entries = @scandir($rootReal) ?: [];
            foreach ($entries as $entry) {
                if ($entry === '.' || $entry === '..' || str_starts_with($entry, '.')) {
                    continue;
                }
                $fp = $rootReal . '/' . $entry;
                if (!is_file($fp)) {
                    continue;
                }
                if (!isset($linkedKeys[$entry])) {
                    $sz = (int)(@filesize($fp) ?: 0);
                    $totalDiskBytes += $sz;
                    $orphanFiles[] = [
                        'filename' => $entry,
                        'size_bytes' => $sz,
                        'modified_at' => gmdate('c', (int)(@filemtime($fp) ?: time())),
                    ];
                }
            }
        }

        $failedJobs = array_values(array_filter(
            PrivateAiStudioService::loadDownloadJobs(),
            static fn(array $j): bool => ($j['status'] ?? '') === 'failed'
        ));

        $diskFree = @disk_free_space($rootReal);
        $diskTotal = @disk_total_space($rootReal);
        Response::success([
            'storage_root' => $rootReal,
            'outside_webroot' => (bool)$storage['outside_webroot'],
            'writable' => (bool)$storage['writable'],
            'disk_free_bytes' => $diskFree !== false ? (int)$diskFree : null,
            'disk_total_bytes' => $diskTotal !== false ? (int)$diskTotal : null,
            'total_registered_models' => count($models),
            'files_present_count' => $filesPresent,
            'files_missing_count' => $filesMissing,
            'total_db_bytes' => $totalDbBytes,
            'total_disk_bytes' => $totalDiskBytes,
            'orphan_files' => $orphanFiles,
            'failed_download_jobs' => $failedJobs,
            'node_detected_models' => $this->collectUnregisteredNodeModels($models, $nodes),
            'models' => $models,
            'checked_at_utc' => gmdate('c'),
        ]);
    }

    /**
     * @param array<string, mixed> $model
     */
    private function isVisionProjectorModel(array $model): bool
    {
        $arch = strtolower(trim((string)($model['architecture'] ?? '')));
        $name = strtolower(trim((string)($model['name'] ?? '')));
        if (in_array($arch, ['mmproj_clip', 'clip', 'mmproj', 'vision', 'mllama_vision'], true)) {
            return true;
        }
        if (str_contains($name, 'mmproj') || str_contains($name, 'vision-projector') || str_contains($name, 'vision_projector')) {
            return true;
        }
        if (!empty($model['metadata_json'])) {
            $meta = json_decode((string)$model['metadata_json'], true);
            if (!empty($meta['gguf_inspection']['is_mmproj'])) {
                return true;
            }
        }
        return false;
    }

    /**
     * @param array<string, mixed> $model
     * @return array<int, string>
     */
    private function checkModelInUse(array $model): array
    {
        $reasons = [];
        $modelId = (string)($model['id'] ?? '');
        $modelName = strtolower(trim((string)($model['name'] ?? '')));
        try {
            $onlineNodes = $this->db->fetchAll('SELECT id, name, loaded_models_json FROM ai_runtime_nodes WHERE status = "online"');
            foreach ($onlineNodes as $node) {
                $loaded = json_decode((string)($node['loaded_models_json'] ?? '[]'), true);
                if (!is_array($loaded)) {
                    continue;
                }
                foreach ($loaded as $lm) {
                    $lid = strtolower(trim((string)(is_array($lm) ? ($lm['id'] ?? '') : $lm)));
                    if ($lid !== '' && ($lid === strtolower($modelId) || ($modelName !== '' && str_contains($lid, $modelName)))) {
                        $reasons[] = "Currently loaded on online node '{$node['name']}'";
                    }
                }
            }
        } catch (Throwable) {
        }
        try {
            $activeJob = $this->db->fetchOne(
                "SELECT id, status FROM ai_inference_jobs WHERE model_id = :mid AND status IN ('queued', 'claimed', 'generating', 'running') LIMIT 1",
                ['mid' => $modelId]
            );
            if ($activeJob) {
                $reasons[] = "Referenced by active inference job {$activeJob['id']} ({$activeJob['status']})";
            }
        } catch (Throwable) {
        }
        return $reasons;
    }

    /**
     * @param array<int, array<string, mixed>> $rawModels
     * @param array<int, array<string, mixed>> $nodes
     * @return array<int, array<string, mixed>>
     */
    private function enrichModelsForLibrary(array $rawModels, array $nodes): array
    {
        $filesByModel = [];
        try {
            $rows = $this->db->fetchAll('SELECT * FROM ai_model_files');
            foreach ($rows as $r) {
                $filesByModel[(string)$r['model_id']] = $r;
            }
        } catch (Throwable) {
        }

        $jobsByModel = [];
        foreach (PrivateAiStudioService::loadDownloadJobs() as $j) {
            $mid = (string)($j['model_id'] ?? '');
            if ($mid !== '' && !isset($jobsByModel[$mid])) {
                $jobsByModel[$mid] = $j;
            }
        }

        $inUseByModel = [];
        try {
            $activeJobs = $this->db->fetchAll("SELECT id, model_id, status FROM ai_inference_jobs WHERE status IN ('queued', 'claimed', 'generating', 'running')");
            foreach ($activeJobs as $aj) {
                $mid = (string)($aj['model_id'] ?? '');
                if ($mid !== '') {
                    $inUseByModel[$mid][] = "Active inference job {$aj['id']} ({$aj['status']})";
                }
            }
        } catch (Throwable) {
        }

        $out = [];
        foreach ($rawModels as $m) {
            $mid = (string)($m['id'] ?? '');
            $fileRow = $filesByModel[$mid] ?? null;
            $resolved = self::resolveVerifiedModelPath($m);
            $fileExists = !empty($resolved['ok']);
            $actualSize = (int)($resolved['size_bytes'] ?? 0);
            $dbSize = (int)($m['size_bytes'] ?? 0);
            $origName = self::resolveDownloadFilename($m, $fileRow);
            $fmt = strtolower(trim((string)($m['format'] ?? 'gguf')));

            $meta = [];
            if (!empty($m['metadata_json'])) {
                $dec = json_decode((string)$m['metadata_json'], true);
                if (is_array($dec)) {
                    $meta = $dec;
                }
            }
            $insp = is_array($meta['gguf_inspection'] ?? null) ? $meta['gguf_inspection'] : null;
            $integrity = is_array($meta['integrity_check'] ?? null) ? $meta['integrity_check'] : null;

            $isProjector = $this->isVisionProjectorModel($m);
            $isProbe = ($fmt === 'json') || str_contains(strtolower((string)($m['name'] ?? '')), 'e2e-probe');
            $modelRole = $isProjector ? 'vision_projector' : ($isProbe ? 'probe_or_config' : 'text_llm');

            $nameLow = strtolower((string)($m['name'] ?? '') . ' ' . $origName . ' ' . (string)($insp['gguf_name'] ?? ''));
            $effectiveSize = $actualSize > 0 ? $actualSize : $dbSize;
            $recRamMb = PrivateAiStudioService::estimateModelRamMb(array_merge($m, ['size_bytes' => $effectiveSize]));

            if ($isProjector) {
                $compat = [
                    'tier' => 'vision_projector',
                    'label' => 'Vision projector (NOT standalone LLM)',
                    'warning' => 'This is a multimodal vision projector (mmproj/CLIP), NOT a standalone language model. Do not load it alone for chat or coding.',
                    'recommended_ram_mb' => $recRamMb,
                ];
            } elseif ($isProbe) {
                $compat = [
                    'tier' => 'unsupported_file',
                    'label' => 'Config / probe file (not a model)',
                    'warning' => 'This record is a small JSON probe/config file, not loadable LLM weights.',
                    'recommended_ram_mb' => 0,
                ];
            } elseif (str_contains($nameLow, 'cuda') || str_contains($nameLow, 'awq') || str_contains($nameLow, 'gptq') || $effectiveSize > 6 * 1024 * 1024 * 1024) {
                $compat = [
                    'tier' => 'gpu_cuda_required',
                    'label' => str_contains($nameLow, 'qwen2.5-coder-3b') && $fmt === 'gguf'
                        ? 'GGUF (check header: AWQ/CUDA metadata)'
                        : 'Requires NVIDIA GPU / CUDA',
                    'warning' => str_contains($nameLow, 'qwen2.5-coder-3b') && $fmt === 'gguf'
                        ? 'Header metadata mentions AWQ/Q8_1 while filename says q5_0 (~2.22 GB). Requires compatible GPU/CUDA or 8+ GB RAM CPU with context_size=2048 — test SmolLM2 135M first.'
                        : 'Requires a compatible NVIDIA GPU/CUDA runtime; not suitable for typical CPU-only laptops.',
                    'recommended_ram_mb' => $recRamMb,
                ];
            } elseif (str_contains($nameLow, 'smollm2') || ($fmt === 'gguf' && $effectiveSize > 0 && $effectiveSize <= 500 * 1024 * 1024)) {
                $compat = [
                    'tier' => 'cpu_recommended',
                    'label' => 'Recommended initial CPU test',
                    'warning' => null,
                    'recommended_ram_mb' => $recRamMb,
                ];
            } else {
                $compat = [
                    'tier' => 'cpu_moderate',
                    'label' => 'CPU / RAM check recommended',
                    'warning' => $effectiveSize > 2 * 1024 * 1024 * 1024
                        ? 'Model exceeds 2 GB. Keep context_size conservative (e.g. 2048) on 8 GB RAM CPU PCs.'
                        : null,
                    'recommended_ram_mb' => $recRamMb,
                ];
            }

            // Detect model presence on registered Windows nodes (loaded OR present in models\)
            $nodeLocations = [];
            $inUseReasons = $inUseByModel[$mid] ?? [];
            $matchKey = strtolower(pathinfo($origName, PATHINFO_FILENAME));
            $nameKey = strtolower(trim((string)($m['name'] ?? '')));

            foreach ($nodes as $node) {
                $hw = is_array($node['hardware_json'] ?? null)
                    ? $node['hardware_json']
                    : (json_decode((string)($node['hardware_json'] ?? '{}'), true) ?: []);
                $loadedList = is_array($node['loaded_models_json'] ?? null)
                    ? $node['loaded_models_json']
                    : (json_decode((string)($node['loaded_models_json'] ?? '[]'), true) ?: []);

                $matchedLoaded = false;
                foreach ($loadedList as $lm) {
                    $lid = strtolower(trim((string)(is_array($lm) ? ($lm['id'] ?? '') : $lm)));
                    if ($lid !== '' && ($lid === strtolower($mid) || str_contains($lid, $matchKey) || ($nameKey !== '' && str_contains($lid, $nameKey)))) {
                        $matchedLoaded = true;
                        if (($node['status'] ?? '') === 'online') {
                            $inUseReasons[] = "Loaded on online node '{$node['name']}'";
                        }
                        break;
                    }
                }

                $localModels = is_array($hw['local_models'] ?? null) ? $hw['local_models'] : [];
                $matchedLocal = null;
                $nameAlnum = preg_replace('/[^a-z0-9]+/', '', $nameKey) ?: '';
                $matchAlnum = preg_replace('/[^a-z0-9]+/', '', $matchKey) ?: '';
                foreach ($localModels as $loc) {
                    $lfn = strtolower(trim((string)($loc['filename'] ?? '')));
                    $lbase = pathinfo($lfn, PATHINFO_FILENAME);
                    $lbaseAlnum = preg_replace('/[^a-z0-9]+/', '', $lbase) ?: '';
                    $alnumMatch = ($lbaseAlnum !== '' && (($matchAlnum !== '' && $lbaseAlnum === $matchAlnum) || ($nameAlnum !== '' && strlen($nameAlnum) >= 6 && str_contains($lbaseAlnum, $nameAlnum))));
                    if ($lfn !== '' && ($lfn === strtolower($origName) || $lbase === $matchKey || $alnumMatch)) {
                        $matchedLocal = $loc;
                        break;
                    }
                }

                if ($matchedLoaded || $matchedLocal !== null) {
                    $nodeLocations[] = [
                        'node_id' => (string)$node['id'],
                        'node_name' => (string)$node['name'],
                        'node_status' => (string)$node['status'],
                        'filename' => (string)($matchedLocal['filename'] ?? $origName),
                        'size_mb' => isset($matchedLocal['size_mb']) ? (float)$matchedLocal['size_mb'] : null,
                        'is_loaded' => $matchedLoaded,
                        'is_local_detected' => $matchedLocal !== null,
                    ];
                }
            }

            $dlJob = $jobsByModel[$mid] ?? null;
            $m['file_exists'] = $fileExists;
            $m['actual_size_bytes'] = $actualSize;
            $m['size_matches'] = $fileExists && ($dbSize <= 0 || $actualSize === $dbSize);
            $m['download_ready'] = $fileExists && $actualSize > 0;
            $m['storage_root'] = $resolved['real_root'];
            $m['storage_path'] = $fileExists ? $resolved['path'] : null;
            $m['outside_webroot'] = (bool)$resolved['outside_webroot'];
            $m['original_filename'] = $origName;
            $m['model_role'] = $modelRole;
            $m['is_standalone_llm'] = ($modelRole === 'text_llm');
            $m['compatibility'] = $compat;
            $m['gguf_inspection'] = $insp;
            $m['integrity_check'] = $integrity;
            $m['download_job'] = $dlJob ? [
                'id' => $dlJob['id'] ?? null,
                'status' => $dlJob['status'] ?? null,
                'percent' => $dlJob['percent'] ?? null,
                'downloaded_bytes' => $dlJob['downloaded_bytes'] ?? null,
                'total_bytes' => $dlJob['total_bytes'] ?? null,
                'updated_at' => $dlJob['updated_at'] ?? null,
            ] : null;
            $m['in_use'] = !empty($inUseReasons);
            $m['in_use_reasons'] = array_values(array_unique($inUseReasons));
            $m['node_locations'] = $nodeLocations;
            $m['windows_node_dir'] = 'hambak-private-ai-node\\models\\';
            $m['android_node_dir'] = '~/hambak-ai/models/';
            $m['node_download_endpoint'] = '/api/node/v1/models/' . rawurlencode($mid) . '/download';
            $out[] = $m;
        }
        return $out;
    }

    /**
     * Collect .gguf files reported by Windows nodes that are not yet matched to an ai_models row.
     * @param array<int, array<string, mixed>> $enrichedModels
     * @param array<int, array<string, mixed>> $nodes
     * @return array<int, array<string, mixed>>
     */
    private function collectUnregisteredNodeModels(array $enrichedModels, array $nodes): array
    {
        $matched = [];
        foreach ($enrichedModels as $m) {
            foreach (($m['node_locations'] ?? []) as $nl) {
                $matched[strtolower((string)($nl['node_id'] ?? '') . '::' . (string)($nl['filename'] ?? ''))] = true;
            }
        }
        $unreg = [];
        foreach ($nodes as $node) {
            $hw = is_array($node['hardware_json'] ?? null)
                ? $node['hardware_json']
                : (json_decode((string)($node['hardware_json'] ?? '{}'), true) ?: []);
            $localModels = is_array($hw['local_models'] ?? null) ? $hw['local_models'] : [];
            foreach ($localModels as $loc) {
                $fn = trim((string)($loc['filename'] ?? ''));
                if ($fn === '') {
                    continue;
                }
                $key = strtolower((string)$node['id'] . '::' . $fn);
                if (isset($matched[$key])) {
                    continue;
                }
                $unreg[] = [
                    'node_id' => (string)$node['id'],
                    'node_name' => (string)$node['name'],
                    'node_status' => (string)$node['status'],
                    'filename' => $fn,
                    'size_mb' => isset($loc['size_mb']) ? (float)$loc['size_mb'] : null,
                    'architecture' => $loc['architecture'] ?? null,
                    'quantization' => $loc['quantization'] ?? null,
                    'is_mmproj' => !empty($loc['is_mmproj']),
                    'standalone_llm' => !empty($loc['standalone_llm']),
                ];
            }
        }
        return $unreg;
    }
}
