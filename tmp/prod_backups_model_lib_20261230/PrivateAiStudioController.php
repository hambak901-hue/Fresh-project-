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
        $models = $this->db->fetchAll('SELECT * FROM ai_models ORDER BY created_at DESC');
        $settings = PrivateAiStudioService::getSettings($this->db);
        $hosting = PrivateAiStudioService::getHostingCapabilities();
        $usedStorageBytes = 0;
        foreach ($models as $m) {
            $usedStorageBytes += max(0, (int)($m['size_bytes'] ?? 0));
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
            'online_nodes' => count(array_filter($nodes, static fn(array $n): bool => ($n['status'] ?? '') === 'online')),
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
        $models = $this->db->fetchAll('SELECT * FROM ai_models ORDER BY created_at DESC');
        Response::success(['models' => $models]);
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
        if (!empty($model['storage_key'])) {
            $storage = PrivateAiStudioService::resolvePrivateStorageRoot();
            $path = $storage['path'] . '/' . basename((string)$model['storage_key']);
            if (is_file($path)) {
                @unlink($path);
            }
        }
        $this->db->execute('DELETE FROM ai_models WHERE id = :id', ['id' => $id]);
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'model_deleted', 'model', $id, ['name' => $model['name']], null, $request);
        Response::success(['deleted' => true, 'id' => $id]);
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
        Response::success(['nodes' => $nodes]);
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
        $nodeId = 'nod_' . bin2hex(random_bytes(8));
        $this->db->execute(
            'INSERT INTO ai_runtime_nodes
             (id, name, mode, endpoint_url, credential_hash, credential_hint, outbound_bearer_encrypted, runtime_type, is_external_api, status, created_by_user_id)
             VALUES (:id, :name, :mode, :ep, :ch, :hint, :ob, :rt, :ext, :st, :uid)',
            [
                'id' => $nodeId, 'name' => $name,
                'mode' => in_array($mode, ['shared_hosting_management', 'local_runtime', 'vps_cpu', 'gpu'], true) ? $mode : 'local_runtime',
                'ep' => $needsEndpoint ? $endpoint : null,
                'ch' => hash('sha256', $rawToken),
                'hint' => substr($rawToken, 0, 12) . '…',
                'ob' => $outboundEnc,
                'rt' => $runtimeType,
                'ext' => in_array($runtimeType, ['browser_webllm', 'llama_cpp_pull'], true) ? 0 : $isExternal,
                'st' => in_array($runtimeType, ['mock_test', 'browser_webllm'], true) ? 'online' : 'offline',
                'uid' => (string)$user['id'],
            ]
        );
        PrivateAiStudioService::audit($this->db, (string)$user['id'], 'runtime_node_registered', 'runtime_node', $nodeId, null, ['name' => $name, 'runtime_type' => $runtimeType, 'has_outbound_bearer' => $outboundEnc !== null], $request);
        $node = $this->db->fetchOne('SELECT id, name, mode, endpoint_url, credential_hint, (outbound_bearer_encrypted IS NOT NULL AND outbound_bearer_encrypted <> "") AS has_outbound_bearer, runtime_type, is_external_api, status, created_at FROM ai_runtime_nodes WHERE id = :id', ['id' => $nodeId]);
        Response::success(['node' => $node, 'one_time_credential' => $rawToken], 'Runtime node registered. Store this credential now; it will not be shown again.', 201);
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
        NodePullQueueService::markStaleNodesOffline($this->db);
        $nodeId = trim((string)($body['node_id'] ?? ''));
        $node = $nodeId !== ''
            ? $this->db->fetchOne('SELECT * FROM ai_runtime_nodes WHERE id = :id AND status <> "revoked" LIMIT 1', ['id' => $nodeId])
            : (NodePullQueueService::findOnlinePullNode($this->db)
                ?: $this->db->fetchOne('SELECT * FROM ai_runtime_nodes WHERE status = "online" ORDER BY last_heartbeat_at DESC LIMIT 1'));

        if ($node && !empty($node['is_external_api']) && !empty($settings['private_local_models_only'])) {
            Response::error('Blocked by Private Local Models Only policy.', 403, null, 'PRIVATE_LOCAL_ONLY');
        }

        // Automatically retrieve relevant approved HAMBAK Knowledge Base chunks (zero paid embeddings)
        $kbHits = !empty($body['use_knowledge_base'] ?? true)
            ? PrivateAiKnowledgeService::searchApproved($this->db, $prompt, 4)
            : [];
        $kbContext = PrivateAiKnowledgeService::formatContextBlock($kbHits);

        $history = $this->db->fetchAll('SELECT role, content FROM ai_messages WHERE conversation_id = :cid ORDER BY created_at ASC LIMIT 24', ['cid' => $convId]);
        $modelRow = !empty($body['model_id']) ? $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => (string)$body['model_id']]) : null;

        // If selected/active node is an online outbound-pull Windows CPU node, enqueue async job (works for BOTH laptop & Android phone!)
        if ($node && ($node['runtime_type'] ?? '') === 'llama_cpp_pull' && NodePullQueueService::isNodeFreshlyOnline($node)) {
            $sysLines = [];
            $modeRaw = strtolower(trim((string)($body['mode'] ?? 'chat')));
            if (!empty($body['system_prompt'])) {
                $sysLines[] = trim((string)$body['system_prompt']);
            } elseif ($modeRaw === 'coding') {
                $sysLines[] = 'You are HAMBAK Coding Assistant running on the CEO private local CPU node (llama.cpp). Never request or fabricate production passwords or .env secrets.';
            } else {
                $sysLines[] = 'You are HAMBAK Private AI Studio assistant running strictly on the private local CPU node (zero third-party APIs).';
            }
            if ($kbContext !== '') {
                $sysLines[] = $kbContext;
            }
            $jobMessages = [['role' => 'system', 'content' => implode("\n\n", $sysLines)]];
            foreach ($history as $h) {
                $jobMessages[] = ['role' => (string)$h['role'], 'content' => (string)$h['content']];
            }

            $astMsgId = 'msg_' . bin2hex(random_bytes(8));
            $modelLabel = (string)($modelRow['name'] ?? 'Windows Local GGUF');
            $this->db->execute(
                'INSERT INTO ai_messages (id, conversation_id, role, content, model_name, runtime_mode, is_mock, token_count, latency_ms, status)
                 VALUES (:id, :cid, "assistant", "", :mn, "llama_cpp_pull_windows", 0, 0, 0, "completed")',
                ['id' => $astMsgId, 'cid' => $convId, 'mn' => $modelLabel]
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

            PrivateAiStudioService::audit($this->db, (string)$user['id'], 'chat_job_queued', 'inference_job', (string)$job['id'], null, ['node_id' => $node['id'], 'model' => $modelLabel, 'kb_citations' => count($kbHits)], $request);
            Response::success([
                'queued' => true,
                'job_id' => (string)$job['id'],
                'conversation_id' => $convId,
                'node_id' => (string)$node['id'],
                'node_name' => (string)$node['name'],
                'citations' => $kbHits,
                'user_message' => $this->db->fetchOne('SELECT * FROM ai_messages WHERE id = :id', ['id' => $userMsgId]),
                'assistant_message' => $this->db->fetchOne('SELECT * FROM ai_messages WHERE id = :id', ['id' => $astMsgId]),
            ], 'Inference job queued for HAMBAK Private AI Node.', 202);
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

        $pullNode = NodePullQueueService::findOnlinePullNode($this->db, isset($body['node_id']) ? (string)$body['node_id'] : null);
        if (!$pullNode) {
            Response::success([
                'status' => 'offline',
                'queued' => false,
                'message' => 'No online HAMBAK Private AI Node detected (heartbeat > 60s). Start start_hambak_node.bat on your Windows PC, or use Browser WebLLM if your device supports WebGPU.',
                'citations' => $kbHits,
            ]);
        }

        $modelRow = !empty($body['model_id']) ? $this->db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => (string)$body['model_id']]) : null;
        $job = NodePullQueueService::enqueueJob($this->db, [
            'request_source' => $module === 'file_analysis' ? 'file_analysis' : 'workspace_tool',
            'node_id' => (string)$pullNode['id'],
            'model_id' => $modelRow['id'] ?? null,
            'model_name' => (string)($modelRow['name'] ?? 'Windows Local GGUF'),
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
            'node_id' => (string)$pullNode['id'],
            'node_name' => (string)$pullNode['name'],
            'citations' => $kbHits,
        ], 'Workspace request queued for HAMBAK Private AI Node.', 202);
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
}
