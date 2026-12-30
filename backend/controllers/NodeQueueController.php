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
        $version = isset($body['runtime_version']) ? mb_substr(trim((string)$body['runtime_version']), 0, 64) : null;
        $queueDepth = max(0, (int)($body['active_requests'] ?? $body['queue_depth'] ?? 0));

        // Never store unexpected secrets sent in heartbeat telemetry
        if ($hardware !== null) {
            unset($hardware['env'], $hardware['token'], $hardware['credential']);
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
     * Returns metadata list ONLY — never exposes model weights or server credentials.
     */
    public function listRegisteredModels(Request $request): void
    {
        $this->requireNode($request);
        try {
            $models = $this->db->fetchAll(
                'SELECT id, name, alias, architecture, parameter_count, format, quantization, context_length, licence, size_bytes, status, validation_notes
                 FROM ai_models
                 ORDER BY created_at DESC'
            );
            Response::success(['models' => $models]);
        } catch (Throwable $e) {
            Response::error('Failed to list registered models: ' . $e->getMessage(), 500);
        }
    }
}
