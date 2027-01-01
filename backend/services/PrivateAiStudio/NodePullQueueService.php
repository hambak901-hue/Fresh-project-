<?php
/**
 * @file NodePullQueueService.php
 * Outbound HTTPS pull-based job queue connecting shared cPanel control plane
 * (laptop browser, Android phone, Workspace tools, HACOS, HambakAI) to the CEO's
 * Windows CPU HAMBAK Private AI Node — NO public inbound port, NO GPU required.
 */

declare(strict_types=1);

namespace HambakTech\Services\PrivateAiStudio;

use HambakTech\Core\Database;
use Throwable;

final class NodePullQueueService
{
    public const HEARTBEAT_TIMEOUT_SEC = 60;
    public const STALE_JOB_TIMEOUT_SEC = 300;
    private static bool $schemaEnsured = false;

    public static function ensureSchema(Database $db): void
    {
        if (self::$schemaEnsured) {
            return;
        }
        try {
            $db->execute(
                "CREATE TABLE IF NOT EXISTS `ai_inference_jobs` (
                    `id` VARCHAR(64) NOT NULL,
                    `request_source` ENUM('studio_chat', 'studio_coding', 'file_analysis', 'workspace_tool', 'hacos_bridge', 'hambakai_api') NOT NULL DEFAULT 'studio_chat',
                    `conversation_id` VARCHAR(64) NULL,
                    `assistant_message_id` VARCHAR(64) NULL,
                    `node_id` VARCHAR(64) NULL,
                    `model_id` VARCHAR(64) NULL,
                    `model_name` VARCHAR(191) NULL,
                    `runtime_type` VARCHAR(64) NOT NULL DEFAULT 'llama_cpp_pull',
                    `messages_json` LONGTEXT NOT NULL,
                    `options_json` JSON NULL,
                    `citations_json` JSON NULL,
                    `status` ENUM('queued', 'claimed', 'generating', 'completed', 'failed', 'cancelled', 'expired') NOT NULL DEFAULT 'queued',
                    `streamed_content` LONGTEXT NULL,
                    `result_content` LONGTEXT NULL,
                    `prompt_tokens` INT UNSIGNED NOT NULL DEFAULT 0,
                    `completion_tokens` INT UNSIGNED NOT NULL DEFAULT 0,
                    `total_tokens` INT UNSIGNED NOT NULL DEFAULT 0,
                    `tokens_per_sec` DECIMAL(10,2) NULL,
                    `latency_ms` INT UNSIGNED NOT NULL DEFAULT 0,
                    `error_message` TEXT NULL,
                    `cancel_requested` TINYINT(1) NOT NULL DEFAULT 0,
                    `created_by_user_id` VARCHAR(64) NULL,
                    `claimed_at` DATETIME NULL,
                    `started_at` DATETIME NULL,
                    `completed_at` DATETIME NULL,
                    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    PRIMARY KEY (`id`),
                    KEY `idx_ai_inf_jobs_status` (`status`, `created_at`),
                    KEY `idx_ai_inf_jobs_node` (`node_id`, `status`),
                    KEY `idx_ai_inf_jobs_conv` (`conversation_id`),
                    KEY `idx_ai_inf_jobs_owner` (`created_by_user_id`, `created_at`)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
            );

            // Idempotently ensure runtime_type ENUM includes llama_cpp_pull and browser_webllm
            $col = $db->fetchOne("SHOW COLUMNS FROM `ai_runtime_nodes` LIKE 'runtime_type'");
            $typeDef = strtolower((string)($col['Type'] ?? ''));
            if ($typeDef !== '' && (!str_contains($typeDef, 'llama_cpp_pull') || !str_contains($typeDef, 'browser_webllm'))) {
                $db->execute(
                    "ALTER TABLE `ai_runtime_nodes`
                     MODIFY COLUMN `runtime_type` ENUM('llama_cpp', 'llama_cpp_pull', 'ollama', 'vllm', 'browser_webllm', 'mock_test')
                     NOT NULL DEFAULT 'llama_cpp_pull'"
                );
            }
            self::$schemaEnsured = true;
        } catch (Throwable) {
            // Do not crash callers if migration is still running
        }
    }

    /**
     * Flip stale pull nodes (>60s without heartbeat) to offline honestly, and expire dead jobs.
     */
    public static function markStaleNodesOffline(Database $db, int $maxAgeSec = self::HEARTBEAT_TIMEOUT_SEC): void
    {
        self::ensureSchema($db);
        try {
            $maxAgeSec = max(20, min(600, $maxAgeSec));
            $db->execute(
                "UPDATE ai_runtime_nodes
                 SET status = 'offline'
                 WHERE runtime_type = 'llama_cpp_pull'
                   AND status = 'online'
                   AND (last_heartbeat_at IS NULL OR last_heartbeat_at < DATE_SUB(NOW(), INTERVAL {$maxAgeSec} SECOND))"
            );
            $staleJobSec = self::STALE_JOB_TIMEOUT_SEC;
            $downloadJobSec = 1800;
            $db->execute(
                "UPDATE ai_inference_jobs
                 SET status = 'expired',
                     error_message = COALESCE(error_message, 'Runtime node went offline or exceeded execution timeout.'),
                     completed_at = NOW()
                 WHERE status IN ('queued', 'claimed', 'generating')
                   AND (
                     (
                       (options_json IS NULL OR options_json NOT LIKE '%\"command\":\"download_model\"%')
                       AND updated_at < DATE_SUB(NOW(), INTERVAL {$staleJobSec} SECOND)
                     )
                     OR (
                       options_json LIKE '%\"command\":\"download_model\"%'
                       AND updated_at < DATE_SUB(NOW(), INTERVAL {$downloadJobSec} SECOND)
                     )
                   )"
            );
        } catch (Throwable) {
        }
    }

    /**
     * Check whether a node row has a fresh heartbeat (used for honest online/offline reporting).
     * @param array<string, mixed>|null $node
     */
    public static function isNodeFreshlyOnline(?array $node, int $maxAgeSec = self::HEARTBEAT_TIMEOUT_SEC): bool
    {
        if (!$node || ($node['status'] ?? '') !== 'online') {
            return false;
        }
        $hb = (string)($node['last_heartbeat_at'] ?? '');
        if ($hb === '') {
            return false;
        }
        $ts = strtotime($hb);
        if ($ts === false) {
            return false;
        }
        return (time() - $ts) <= $maxAgeSec;
    }

    /**
     * Find an online pull-based node with a fresh heartbeat.
     * @return array<string, mixed>|null
     */
    public static function findOnlinePullNode(Database $db, ?string $preferredNodeId = null): ?array
    {
        self::markStaleNodesOffline($db);
        try {
            if ($preferredNodeId !== null && trim($preferredNodeId) !== '') {
                $row = $db->fetchOne(
                    "SELECT * FROM ai_runtime_nodes
                     WHERE id = :id
                       AND runtime_type = 'llama_cpp_pull'
                       AND status = 'online'
                       AND COALESCE(is_external_api, 0) = 0
                       AND last_heartbeat_at >= DATE_SUB(NOW(), INTERVAL " . self::HEARTBEAT_TIMEOUT_SEC . " SECOND)
                     LIMIT 1",
                    ['id' => trim($preferredNodeId)]
                );
                if ($row) {
                    $enriched = RuntimeRouterService::enrichNode($row);
                    if (!empty($enriched['accepts_tasks'])) {
                        return $row;
                    }
                }
            }
            $rows = $db->fetchAll(
                "SELECT * FROM ai_runtime_nodes
                 WHERE runtime_type = 'llama_cpp_pull'
                   AND status = 'online'
                   AND COALESCE(is_external_api, 0) = 0
                   AND last_heartbeat_at >= DATE_SUB(NOW(), INTERVAL " . self::HEARTBEAT_TIMEOUT_SEC . " SECOND)
                 ORDER BY last_heartbeat_at DESC
                 LIMIT 10"
            );
            foreach ($rows as $row) {
                $enriched = RuntimeRouterService::enrichNode($row);
                if (!empty($enriched['accepts_tasks'])) {
                    return $row;
                }
            }
            return null;
        } catch (Throwable) {
            return null;
        }
    }

    /**
     * Authenticate an inbound node request via `Authorization: Bearer hbk_node_...`.
     * @return array<string, mixed>|null
     */
    public static function authenticateNodeToken(Database $db, string $rawToken): ?array
    {
        self::ensureSchema($db);
        $token = trim($rawToken);
        if (
            $token === ''
            || strlen($token) < 20
            || !str_starts_with($token, 'hbk_node_')
            || str_contains($token, "\u{2026}")
            || str_contains($token, '...')
            || preg_match('/^[\x21-\x7E]+$/', $token) !== 1
        ) {
            return null;
        }
        $hash = hash('sha256', $token);
        try {
            $node = $db->fetchOne(
                "SELECT * FROM ai_runtime_nodes
                 WHERE credential_hash = :ch
                   AND status <> 'revoked'
                   AND credential_hash IS NOT NULL
                 LIMIT 1",
                ['ch' => $hash]
            );
            if (!$node) {
                return null;
            }
            $storedHash = strtolower(trim((string)($node['credential_hash'] ?? '')));
            if ($storedHash === '' || !hash_equals($storedHash, $hash)) {
                return null;
            }
            return $node;
        } catch (Throwable) {
            return null;
        }
    }

    /**
     * Queue a durable inference job for pull-based execution on the online Windows CPU node.
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public static function enqueueJob(Database $db, array $params): array
    {
        self::ensureSchema($db);
        $validSources = ['studio_chat', 'studio_coding', 'file_analysis', 'workspace_tool', 'hacos_bridge', 'hambakai_api'];
        $source = in_array(($params['request_source'] ?? ''), $validSources, true)
            ? (string)$params['request_source']
            : 'studio_chat';
        $jobId = 'job_' . bin2hex(random_bytes(8));

        $messages = is_array($params['messages'] ?? null) ? $params['messages'] : [];
        $options = is_array($params['options'] ?? null) ? $params['options'] : [];
        $citations = is_array($params['citations'] ?? null) ? $params['citations'] : [];

        $db->execute(
            'INSERT INTO ai_inference_jobs
             (id, request_source, conversation_id, assistant_message_id, node_id, model_id, model_name,
              runtime_type, messages_json, options_json, citations_json, status, created_by_user_id)
             VALUES (:id, :src, :cid, :amid, :nid, :mid, :mname, :rt, :msg, :opt, :cit, "queued", :uid)',
            [
                'id' => $jobId,
                'src' => $source,
                'cid' => ($params['conversation_id'] ?? null) ?: null,
                'amid' => ($params['assistant_message_id'] ?? null) ?: null,
                'nid' => ($params['node_id'] ?? null) ?: null,
                'mid' => ($params['model_id'] ?? null) ?: null,
                'mname' => mb_substr((string)($params['model_name'] ?? 'local-default'), 0, 190),
                'rt' => 'llama_cpp_pull',
                'msg' => json_encode($messages, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                'opt' => json_encode($options, JSON_UNESCAPED_SLASHES),
                'cit' => json_encode($citations, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                'uid' => ($params['created_by_user_id'] ?? null) ?: null,
            ]
        );

        return $db->fetchOne('SELECT * FROM ai_inference_jobs WHERE id = :id LIMIT 1', ['id' => $jobId]) ?: ['id' => $jobId, 'status' => 'queued'];
    }

    /**
     * Mask any accidental node Bearer token occurrences before persisting or returning diagnostics.
     */
    public static function redactSecrets(string $text): string
    {
        if ($text === '') {
            return '';
        }
        return (string)preg_replace('/hbk_node_[A-Za-z0-9_-]+/', 'hbk_node_[REDACTED]', $text);
    }

    /**
     * Queue a remote control command for a specific online/standby node using the existing pull queue.
     * @param array<string, mixed> $args
     * @return array<string, mixed>
     */
    public static function enqueueNodeCommand(
        Database $db,
        string $nodeId,
        string $command,
        array $args = [],
        ?string $createdByUserId = null
    ): array {
        $options = array_merge($args, [
            'kind' => 'node_command',
            'command' => $command,
        ]);
        return self::enqueueJob($db, [
            'request_source' => 'workspace_tool',
            'node_id' => $nodeId,
            'model_id' => isset($args['model_id']) ? (string)$args['model_id'] : null,
            'model_name' => 'cmd:' . $command,
            'messages' => [],
            'options' => $options,
            'created_by_user_id' => $createdByUserId,
        ]);
    }

    /**
     * Atomically claim the oldest queued job assigned to this node (or unassigned).
     * When $commandsOnly is true (e.g. phone is in standby or llama-server failed),
     * only node_command control jobs assigned to this node are claimed so chat jobs
     * are never stolen by an idle/unloaded device.
     * @return array<string, mixed>|null
     */
    public static function claimNextJob(Database $db, string $nodeId, bool $commandsOnly = false): ?array
    {
        self::markStaleNodesOffline($db);
        if ($commandsOnly) {
            $candidate = $db->fetchOne(
                "SELECT id FROM ai_inference_jobs
                 WHERE status = 'queued'
                   AND cancel_requested = 0
                   AND node_id = :nid
                   AND JSON_UNQUOTE(JSON_EXTRACT(options_json, '$.kind')) = 'node_command'
                 ORDER BY created_at ASC
                 LIMIT 1",
                ['nid' => $nodeId]
            );
        } else {
            $candidate = $db->fetchOne(
                "SELECT id FROM ai_inference_jobs
                 WHERE status = 'queued'
                   AND cancel_requested = 0
                   AND (
                     node_id = :nid
                     OR ((node_id IS NULL OR node_id = '') AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(options_json, '$.kind')), '') <> 'node_command')
                   )
                 ORDER BY created_at ASC
                 LIMIT 1",
                ['nid' => $nodeId]
            );
        }
        if (!$candidate || empty($candidate['id'])) {
            return null;
        }
        $jobId = (string)$candidate['id'];
        $affected = $db->execute(
            "UPDATE ai_inference_jobs
             SET status = 'claimed',
                 node_id = :nid,
                 claimed_at = NOW(),
                 updated_at = NOW()
             WHERE id = :id
               AND status = 'queued'
               AND cancel_requested = 0",
            ['nid' => $nodeId, 'id' => $jobId]
        );
        if ($affected < 1) {
            return null;
        }
        $job = $db->fetchOne('SELECT * FROM ai_inference_jobs WHERE id = :id LIMIT 1', ['id' => $jobId]);
        if (!$job) {
            return null;
        }
        $job['messages'] = json_decode((string)($job['messages_json'] ?? '[]'), true) ?: [];
        $job['options'] = json_decode((string)($job['options_json'] ?? '{}'), true) ?: [];
        unset($job['messages_json'], $job['options_json']);
        return $job;
    }

    /**
     * Append a streamed token chunk from the worker node and return whether cancellation was requested.
     * @return array<string, mixed>
     */
    public static function appendChunk(
        Database $db,
        string $nodeId,
        string $jobId,
        string $delta,
        ?float $tokensPerSec = null,
        ?int $completionTokens = null,
        ?string $fullContent = null
    ): array {
        $job = $db->fetchOne(
            'SELECT id, node_id, status, cancel_requested, assistant_message_id, streamed_content FROM ai_inference_jobs WHERE id = :id LIMIT 1',
            ['id' => $jobId]
        );
        if (!$job || (string)($job['node_id'] ?? '') !== $nodeId) {
            return ['ok' => false, 'error' => 'Job not assigned to this node.', 'cancel_requested' => true];
        }
        if (!empty($job['cancel_requested']) || in_array((string)$job['status'], ['cancelled', 'expired', 'failed'], true)) {
            return ['ok' => true, 'cancel_requested' => true, 'status' => (string)$job['status']];
        }
        if ((string)$job['status'] === 'completed') {
            return ['ok' => true, 'cancel_requested' => false, 'status' => 'completed'];
        }

        $existingText = (string)($job['streamed_content'] ?? '');
        if ($fullContent !== null && $fullContent !== '') {
            // Idempotent snapshot mode: never duplicate or drop text on background retry/reconnect.
            $nextText = strlen($fullContent) >= strlen($existingText) ? $fullContent : $existingText;
        } else {
            $nextText = $existingText . $delta;
        }
        // Safety cap: max 512 KB per streamed answer
        if (strlen($nextText) > 524288) {
            $nextText = substr($nextText, 0, 524288);
        }

        $tpsVal = $tokensPerSec !== null && $tokensPerSec >= 0 ? round($tokensPerSec, 2) : null;
        $compTok = $completionTokens !== null && $completionTokens >= 0 ? $completionTokens : max(0, (int)ceil(strlen($nextText) / 4));

        $db->execute(
            "UPDATE ai_inference_jobs
             SET status = 'generating',
                 streamed_content = :sc,
                 tokens_per_sec = COALESCE(:tps, tokens_per_sec),
                 completion_tokens = :ct,
                 started_at = COALESCE(started_at, NOW()),
                 updated_at = NOW()
             WHERE id = :id AND node_id = :nid",
            ['sc' => $nextText, 'tps' => $tpsVal, 'ct' => $compTok, 'id' => $jobId, 'nid' => $nodeId]
        );

        if (!empty($job['assistant_message_id'])) {
            $db->execute(
                'UPDATE ai_messages SET content = :c, token_count = :tc WHERE id = :mid',
                ['c' => $nextText, 'tc' => $compTok, 'mid' => (string)$job['assistant_message_id']]
            );
        }

        return ['ok' => true, 'cancel_requested' => false, 'status' => 'generating'];
    }

    /**
     * Mark job completed and synchronize the assistant message row (idempotent on retries).
     * @param array<string, mixed> $payload
     * @return array<string, mixed>
     */
    public static function completeJob(Database $db, string $nodeId, string $jobId, array $payload): array
    {
        $job = $db->fetchOne('SELECT * FROM ai_inference_jobs WHERE id = :id LIMIT 1', ['id' => $jobId]);
        if (!$job || (string)($job['node_id'] ?? '') !== $nodeId) {
            return ['ok' => false, 'error' => 'Job not assigned to this node.'];
        }

        // Strict idempotency: if a retry arrives after the first /complete already committed, return success without mutating.
        if (in_array((string)($job['status'] ?? ''), ['completed', 'cancelled'], true)) {
            return [
                'ok' => true,
                'job_id' => $jobId,
                'status' => (string)$job['status'],
                'tokens_per_sec' => isset($job['tokens_per_sec']) && is_numeric($job['tokens_per_sec']) ? (float)$job['tokens_per_sec'] : null,
                'duplicate' => true,
            ];
        }

        $wasCancelled = !empty($job['cancel_requested']) || !empty($payload['cancelled']);
        $finalStatus = $wasCancelled ? 'cancelled' : 'completed';
        $content = (string)($payload['content'] ?? $job['streamed_content'] ?? '');
        $promptTok = max(0, (int)($payload['prompt_tokens'] ?? 0));
        $compTok = max(0, (int)($payload['completion_tokens'] ?? (int)ceil(strlen($content) / 4)));
        $totalTok = max($promptTok + $compTok, (int)($payload['total_tokens'] ?? 0));
        $latencyMs = max(0, (int)($payload['latency_ms'] ?? 0));
        $tps = isset($payload['tokens_per_sec']) && is_numeric($payload['tokens_per_sec'])
            ? round(max(0.0, (float)$payload['tokens_per_sec']), 2)
            : ($latencyMs > 0 && $compTok > 0 ? round($compTok / ($latencyMs / 1000.0), 2) : null);
        $modelName = mb_substr(trim((string)($payload['model_name'] ?? $job['model_name'] ?? 'local-gguf')), 0, 190);

        $db->execute(
            'UPDATE ai_inference_jobs
             SET status = :st,
                 model_name = :mn,
                 streamed_content = :sc,
                 result_content = :rc,
                 prompt_tokens = :pt,
                 completion_tokens = :ct,
                 total_tokens = :tt,
                 tokens_per_sec = :tps,
                 latency_ms = :lm,
                 completed_at = NOW(),
                 updated_at = NOW()
             WHERE id = :id AND node_id = :nid',
            [
                'st' => $finalStatus,
                'mn' => $modelName,
                'sc' => $content,
                'rc' => $content,
                'pt' => $promptTok,
                'ct' => $compTok,
                'tt' => $totalTok,
                'tps' => $tps,
                'lm' => $latencyMs,
                'id' => $jobId,
                'nid' => $nodeId,
            ]
        );

        if (!empty($job['assistant_message_id'])) {
            $execNode = self::nodeRowForMode($db, $nodeId);
            $runtimeMode = RuntimeRouterService::resolveRuntimeMode($execNode);
            $db->execute(
                'UPDATE ai_messages
                 SET content = :c,
                     model_name = :mn,
                     runtime_mode = :rm,
                     is_mock = 0,
                     token_count = :tc,
                     latency_ms = :lm,
                     status = :mst
                 WHERE id = :mid',
                [
                    'c' => $content !== '' ? $content : ($wasCancelled ? '(Generation stopped by user.)' : '(Empty response from local model.)'),
                    'mn' => $modelName,
                    'rm' => $runtimeMode,
                    'tc' => $totalTok > 0 ? $totalTok : $compTok,
                    'lm' => $latencyMs,
                    'mst' => $wasCancelled ? 'stopped' : 'completed',
                    'mid' => (string)$job['assistant_message_id'],
                ]
            );
            if (!empty($job['conversation_id'])) {
                $db->execute('UPDATE ai_conversations SET updated_at = NOW() WHERE id = :id', ['id' => (string)$job['conversation_id']]);
            }
        }

        // Record real execution summary back on tool_runs if this originated from HACOS bridge
        if (($job['request_source'] ?? '') === 'hacos_bridge' && !empty($payload['tool_run_id'])) {
            $db->execute(
                'UPDATE ai_tool_runs SET approval_status = "executed", result_summary = :sum WHERE id = :id',
                [
                    'sum' => "Completed via local CPU pull node ({$modelName}, {$tps} tok/s, {$latencyMs} ms):\n" . mb_substr($content, 0, 1200),
                    'id' => (string)$payload['tool_run_id'],
                ]
            );
        }

        return ['ok' => true, 'job_id' => $jobId, 'status' => $finalStatus, 'tokens_per_sec' => $tps];
    }

    /**
     * Mark job failed honestly — zero fabricated output, zero silent external fallback.
     * @return array<string, mixed>
     */
    public static function failJob(Database $db, string $nodeId, string $jobId, string $errorMessage): array
    {
        $job = $db->fetchOne('SELECT id, node_id, assistant_message_id FROM ai_inference_jobs WHERE id = :id LIMIT 1', ['id' => $jobId]);
        if (!$job || (string)($job['node_id'] ?? '') !== $nodeId) {
            return ['ok' => false, 'error' => 'Job not assigned to this node.'];
        }
        $safeErr = mb_substr(self::redactSecrets(trim($errorMessage)) ?: 'Local node reported an unspecified inference error.', 0, 1000);
        $db->execute(
            "UPDATE ai_inference_jobs
             SET status = 'failed',
                 error_message = :err,
                 completed_at = NOW(),
                 updated_at = NOW()
             WHERE id = :id AND node_id = :nid",
            ['err' => $safeErr, 'id' => $jobId, 'nid' => $nodeId]
        );
        if (!empty($job['assistant_message_id'])) {
            $execNode = self::nodeRowForMode($db, $nodeId);
            $runtimeMode = RuntimeRouterService::resolveRuntimeMode($execNode);
            $db->execute(
                'UPDATE ai_messages SET content = :c, status = "error", runtime_mode = :rm WHERE id = :mid',
                ['c' => 'Runtime node error: ' . $safeErr, 'rm' => $runtimeMode, 'mid' => (string)$job['assistant_message_id']]
            );
        }
        return ['ok' => true, 'job_id' => $jobId, 'status' => 'failed'];
    }

    /**
     * @return array<string, mixed>|null
     */
    private static function nodeRowForMode(Database $db, string $nodeId): ?array
    {
        try {
            return $db->fetchOne('SELECT id, name, mode, runtime_type, hardware_json FROM ai_runtime_nodes WHERE id = :id LIMIT 1', ['id' => $nodeId]) ?: null;
        } catch (Throwable) {
            return null;
        }
    }

    /**
     * Request cancellation for an active job (picked up on next node chunk poll).
     */
    public static function requestCancel(Database $db, string $jobId, string $ownerUserId): bool
    {
        $job = $db->fetchOne('SELECT id, status, assistant_message_id FROM ai_inference_jobs WHERE id = :id AND created_by_user_id = :uid LIMIT 1', ['id' => $jobId, 'uid' => $ownerUserId]);
        if (!$job) {
            return false;
        }
        $st = (string)($job['status'] ?? '');
        if ($st === 'queued') {
            $db->execute("UPDATE ai_inference_jobs SET status = 'cancelled', cancel_requested = 1, completed_at = NOW() WHERE id = :id", ['id' => $jobId]);
            if (!empty($job['assistant_message_id'])) {
                $db->execute('UPDATE ai_messages SET status = "stopped", content = "(Cancelled before node claimed job.)" WHERE id = :mid', ['mid' => (string)$job['assistant_message_id']]);
            }
        } else {
            $db->execute('UPDATE ai_inference_jobs SET cancel_requested = 1, updated_at = NOW() WHERE id = :id', ['id' => $jobId]);
        }
        return true;
    }

    /**
     * Fetch public-safe job status for laptop & Android phone polling.
     * @return array<string, mixed>|null
     */
    public static function getJobForUser(Database $db, string $jobId, string $ownerUserId): ?array
    {
        self::markStaleNodesOffline($db);
        $job = $db->fetchOne(
            'SELECT id, request_source, conversation_id, assistant_message_id, node_id, model_id, model_name,
                    runtime_type, status, streamed_content, result_content, citations_json,
                    prompt_tokens, completion_tokens, total_tokens, tokens_per_sec, latency_ms,
                    error_message, cancel_requested, claimed_at, started_at, completed_at, created_at, updated_at
             FROM ai_inference_jobs
             WHERE id = :id AND created_by_user_id = :uid
             LIMIT 1',
            ['id' => $jobId, 'uid' => $ownerUserId]
        );
        if (!$job) {
            return null;
        }
        $job['citations'] = json_decode((string)($job['citations_json'] ?? '[]'), true) ?: [];
        unset($job['citations_json']);
        return $job;
    }

    /**
     * Wait briefly (bounded, PHP-safe) for a pull node to finish short internal API/HACOS calls.
     * @return array<string, mixed>|null
     */
    public static function waitForJobCompletion(Database $db, string $jobId, int $timeoutSec = 25): ?array
    {
        $deadline = microtime(true) + max(3, min(45, $timeoutSec));
        while (microtime(true) < $deadline) {
            $row = $db->fetchOne(
                'SELECT id, status, result_content, streamed_content, model_name, prompt_tokens, completion_tokens, total_tokens, tokens_per_sec, latency_ms, error_message
                 FROM ai_inference_jobs WHERE id = :id LIMIT 1',
                ['id' => $jobId]
            );
            if (!$row) {
                return null;
            }
            $st = (string)($row['status'] ?? '');
            if (in_array($st, ['completed', 'failed', 'cancelled', 'expired'], true)) {
                return $row;
            }
            usleep(350000);
        }
        return $db->fetchOne('SELECT id, status, streamed_content, error_message FROM ai_inference_jobs WHERE id = :id LIMIT 1', ['id' => $jobId]) ?: null;
    }
}
