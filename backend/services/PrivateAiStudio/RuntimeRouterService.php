<?php
/**
 * @file RuntimeRouterService.php
 * Intelligent runtime selection, device classification, and unified device telemetry
 * for HAMBAK Private AI Studio (always-on server, HP laptop, Toshiba laptop, optional Android).
 *
 * Strictly zero external paid AI fallback: if no private compatible runtime is online,
 * reports the honest reason and lists available alternatives.
 */

declare(strict_types=1);

namespace HambakTech\Services\PrivateAiStudio;

use HambakTech\Core\Database;
use Throwable;

final class RuntimeRouterService
{
    public const VALID_DEVICE_CLASSES = [
        'always_on_server',
        'laptop_hp',
        'laptop_toshiba',
        'desktop_or_laptop',
        'android_local',
        'ios_local',
        'browser_local',
        'mock_test',
    ];

    /**
     * Classify a runtime node into a unified device slot using explicit telemetry first,
     * falling back safely to mode/runtime_type/name heuristics.
     *
     * @param array<string, mixed> $node
     * @return array{device_class: string, device_label: string, is_always_on: bool}
     */
    public static function classifyDevice(array $node): array
    {
        $hw = self::decodeJsonArray($node['hardware_json'] ?? null);
        $explicit = strtolower(trim((string)($hw['device_class'] ?? '')));
        $runtimeType = strtolower(trim((string)($node['runtime_type'] ?? '')));
        $mode = strtolower(trim((string)($node['mode'] ?? '')));
        $name = strtolower(trim((string)($node['name'] ?? '')));
        $osPlat = strtolower(trim((string)($hw['os'] ?? $hw['os_platform'] ?? '')));

        if ($runtimeType === 'mock_test') {
            return ['device_class' => 'mock_test', 'device_label' => 'Mock Test Adapter', 'is_always_on' => false];
        }
        if ($runtimeType === 'browser_webllm') {
            return ['device_class' => 'browser_local', 'device_label' => 'Browser WebLLM (This Device)', 'is_always_on' => false];
        }

        if (in_array($explicit, self::VALID_DEVICE_CLASSES, true)) {
            $isAlwaysOn = $explicit === 'always_on_server' || !empty($hw['is_always_on']);
            return [
                'device_class' => $explicit,
                'device_label' => self::defaultLabelForClass($explicit),
                'is_always_on' => $isAlwaysOn,
            ];
        }

        if (!empty($hw['is_always_on']) || $mode === 'vps_cpu' || $mode === 'gpu') {
            return ['device_class' => 'always_on_server', 'device_label' => 'Always-On HAMBAK Server', 'is_always_on' => true];
        }
        if (str_contains($name, 'iphone') || str_contains($name, 'ipad') || str_contains($osPlat, 'ios')) {
            return ['device_class' => 'ios_local', 'device_label' => 'iOS Local Device', 'is_always_on' => false];
        }
        if (str_contains($name, 'android') || str_contains($osPlat, 'android') || str_contains($osPlat, 'termux')) {
            return ['device_class' => 'android_local', 'device_label' => 'Android Local Device', 'is_always_on' => false];
        }
        if (str_contains($name, 'toshiba')) {
            return ['device_class' => 'laptop_toshiba', 'device_label' => 'Toshiba Laptop Node', 'is_always_on' => false];
        }
        if (preg_match('/\bhp\b/i', $name) || str_contains($name, 'hp laptop') || str_contains($name, 'hewlett')) {
            return ['device_class' => 'laptop_hp', 'device_label' => 'HP Laptop Node', 'is_always_on' => false];
        }
        if (str_contains($name, 'always-on') || str_contains($name, 'always on') || str_contains($name, 'vps') || str_contains($name, 'dedicated') || str_contains($name, 'main server')) {
            return ['device_class' => 'always_on_server', 'device_label' => 'Always-On HAMBAK Server', 'is_always_on' => true];
        }
        return ['device_class' => 'desktop_or_laptop', 'device_label' => 'Desktop / Laptop Node', 'is_always_on' => false];
    }

    public static function defaultLabelForClass(string $cls): string
    {
        return match ($cls) {
            'always_on_server' => 'Always-On HAMBAK Server',
            'laptop_hp' => 'HP Laptop Node',
            'laptop_toshiba' => 'Toshiba Laptop Node',
            'android_local' => 'Android Local Device',
            'ios_local' => 'iOS Local Device',
            'browser_local' => 'Browser WebLLM (This Device)',
            'mock_test' => 'Mock Test Adapter',
            default => 'Desktop / Laptop Node',
        };
    }

    /**
     * Resolve `ai_messages.runtime_mode` string honestly for the executing node.
     * @param array<string, mixed>|null $node
     */
    public static function resolveRuntimeMode(?array $node): string
    {
        if (!$node) {
            return 'shared_hosting_management';
        }
        $rt = strtolower(trim((string)($node['runtime_type'] ?? '')));
        if ($rt !== 'llama_cpp_pull') {
            return $rt ?: 'llama_cpp';
        }
        $cls = self::classifyDevice($node)['device_class'];
        return match ($cls) {
            'always_on_server' => 'always_on_server_llama_cpp',
            'android_local' => 'android_local_llama_cpp',
            default => 'llama_cpp_pull_windows',
        };
    }

    /**
     * Enrich a node DB row into a unified public-safe device card (never exposes credentials/hashes).
     * @param array<string, mixed> $node
     * @return array<string, mixed>
     */
    public static function enrichNode(array $node): array
    {
        $hw = self::decodeJsonArray($node['hardware_json'] ?? null);
        $loadedRaw = self::decodeJsonArray($node['loaded_models_json'] ?? null);
        $cls = self::classifyDevice($node);
        $rt = strtolower(trim((string)($node['runtime_type'] ?? '')));
        $status = strtolower(trim((string)($node['status'] ?? 'offline')));

        $hb = (string)($node['last_heartbeat_at'] ?? '');
        $hbAge = null;
        if ($hb !== '') {
            $ts = strtotime($hb);
            if ($ts !== false) {
                $hbAge = max(0, time() - $ts);
            }
        }
        $freshlyOnline = $rt === 'llama_cpp_pull'
            ? NodePullQueueService::isNodeFreshlyOnline($node)
            : ($status === 'online');

        $loadedModels = [];
        foreach ($loadedRaw as $lm) {
            if (is_string($lm) && trim($lm) !== '') {
                $loadedModels[] = trim($lm);
            } elseif (is_array($lm) && !empty($lm['id'])) {
                $loadedModels[] = (string)$lm['id'];
            }
        }

        $localModels = [];
        if (is_array($hw['local_models'] ?? null)) {
            foreach (array_slice($hw['local_models'], 0, 50) as $lm) {
                if (!is_array($lm) || empty($lm['filename'])) {
                    continue;
                }
                $localModels[] = [
                    'filename' => (string)$lm['filename'],
                    'size_mb' => isset($lm['size_mb']) && is_numeric($lm['size_mb']) ? (float)$lm['size_mb'] : null,
                    'architecture' => $lm['architecture'] ?? null,
                    'quantization' => $lm['quantization'] ?? null,
                    'context_length' => isset($lm['context_length']) && is_numeric($lm['context_length']) ? (int)$lm['context_length'] : null,
                    'is_mmproj' => !empty($lm['is_mmproj']),
                    'standalone_llm' => !empty($lm['standalone_llm']),
                    'lifecycle_state' => isset($lm['lifecycle_state']) && $lm['lifecycle_state'] !== '' ? (string)$lm['lifecycle_state'] : null,
                    'sha256_verified' => array_key_exists('sha256_verified', $lm) && $lm['sha256_verified'] !== null ? (bool)$lm['sha256_verified'] : null,
                    'sha256' => isset($lm['sha256']) && $lm['sha256'] !== '' ? (string)$lm['sha256'] : null,
                    'inference_verified' => array_key_exists('inference_verified', $lm) && $lm['inference_verified'] !== null ? (bool)$lm['inference_verified'] : null,
                    'error_message' => isset($lm['error_message']) && $lm['error_message'] !== '' ? NodePullQueueService::redactSecrets((string)$lm['error_message']) : null,
                    'fit' => isset($lm['fit']) && is_array($lm['fit']) ? $lm['fit'] : null,
                ];
            }
        }

        $lastErrStr = isset($hw['last_error']) && is_string($hw['last_error']) ? NodePullQueueService::redactSecrets($hw['last_error']) : '';
        $lastAuthErrStr = isset($hw['last_auth_error']) && is_string($hw['last_auth_error']) ? NodePullQueueService::redactSecrets($hw['last_auth_error']) : '';
        $lastClaimOkAt = isset($hw['last_claim_ok_at']) && is_string($hw['last_claim_ok_at']) && $hw['last_claim_ok_at'] !== '' ? $hw['last_claim_ok_at'] : null;
        $lastAuthFailAt = isset($hw['last_auth_failure_at']) && is_string($hw['last_auth_failure_at']) && $hw['last_auth_failure_at'] !== '' ? $hw['last_auth_failure_at'] : null;
        $claimOkTs = $lastClaimOkAt ? strtotime($lastClaimOkAt) : false;
        $authFailTs = $lastAuthFailAt ? strtotime($lastAuthFailAt) : false;
        $claimErrActive = (array_key_exists('job_claim_auth_ok', $hw) && $hw['job_claim_auth_ok'] === false)
            || ($lastAuthErrStr !== '' && ($claimOkTs === false || ($authFailTs !== false && $authFailTs >= $claimOkTs)))
            || (self::isAuthFailureMessage($lastErrStr) && ($claimOkTs === false || ($authFailTs !== false && $authFailTs >= $claimOkTs)));
        // Never treat a stored credential_hint alone as proof of live authentication; require a fresh heartbeat.
        $credentialAuthenticated = $status === 'revoked'
            ? false
            : ($claimErrActive
                ? false
                : ($freshlyOnline
                    ? (array_key_exists('credential_auth_ok', $hw) && $hw['credential_auth_ok'] === false ? false : true)
                    : null));
        $jobClaimAuthenticated = $status === 'revoked'
            ? false
            : ($claimErrActive
                ? false
                : (!$freshlyOnline
                    ? null
                    : (array_key_exists('job_claim_auth_ok', $hw) && $hw['job_claim_auth_ok'] !== null
                        ? (bool)$hw['job_claim_auth_ok']
                        : ($lastClaimOkAt !== null ? true : null))));
        $runtimeRunning = $freshlyOnline && ($rt !== 'llama_cpp_pull' || !empty($hw['llama_running']));
        $runtimeReady = $runtimeRunning && empty($hw['paused_reason']) && !$claimErrActive;
        $modelLoaded = $runtimeRunning && !empty($loadedModels);

        $queueDepth = max(0, (int)($node['queue_depth'] ?? 0));
        $maxConcurrent = max(1, (int)($hw['max_concurrent'] ?? ($cls['is_always_on'] ? 2 : 1)));
        $explicitAccept = array_key_exists('accepts_tasks', $hw) ? (bool)$hw['accepts_tasks'] : true;
        $hasStandaloneModel = !empty($loadedModels) || count(array_filter($localModels, static fn(array $m): bool => empty($m['is_mmproj']))) > 0;
        $acceptsTasks = false;
        $acceptsReason = '';

        if ($status === 'revoked') {
            $acceptsReason = 'Node credential has been revoked.';
        } elseif ($claimErrActive) {
            $acceptsReason = 'Authentication failed on /api/node/v1/jobs/claim (HTTP 401 NODE_AUTH_FAILED) — rotate/save the full API key with set-token and reconnect.';
        } elseif (!$freshlyOnline) {
            $acceptsReason = $hbAge !== null
                ? "Offline — last heartbeat {$hbAge}s ago (limit " . NodePullQueueService::HEARTBEAT_TIMEOUT_SEC . 's).'
                : 'Offline — waiting for first heartbeat.';
        } elseif ($rt === 'mock_test') {
            $acceptsTasks = true;
            $acceptsReason = 'Mock test adapter only (does not run real AI).';
        } elseif ($rt === 'llama_cpp_pull' && $jobClaimAuthenticated !== true) {
            $acceptsReason = 'Heartbeat online, waiting for verified /api/node/v1/jobs/claim check.';
        } elseif ($rt === 'llama_cpp_pull' && !$runtimeReady) {
            $acceptsReason = !empty($hw['paused_reason'])
                ? 'Runtime paused: ' . NodePullQueueService::redactSecrets((string)$hw['paused_reason'])
                : 'Heartbeat and auth online, but local inference runtime is stopped.';
        } elseif (!$explicitAccept) {
            $acceptsReason = 'Node paused or no runnable LLM loaded locally.';
        } elseif ($rt === 'llama_cpp_pull' && !$hasStandaloneModel) {
            $acceptsReason = 'Online, but no standalone .gguf text LLM is loaded or detected yet.';
        } elseif ($queueDepth >= max(4, $maxConcurrent * 3)) {
            $acceptsReason = "Busy ({$queueDepth} active/queued requests).";
        } else {
            $acceptsTasks = true;
            $acceptsReason = $queueDepth > 0
                ? "Accepting tasks ({$queueDepth} in progress / queued)."
                : 'Ready — idle and accepting new tasks.';
        }

        $workloadLabel = $claimErrActive
            ? 'Auth error'
            : (!$freshlyOnline
                ? 'Offline'
                : ($rt === 'llama_cpp_pull' && $jobClaimAuthenticated !== true
                    ? 'Claim pending'
                    : ($rt === 'llama_cpp_pull' && !$runtimeReady
                        ? 'Standby'
                        : ($queueDepth === 0 ? 'Idle (0 active)' : "{$queueDepth} active / queued"))));

        return [
            'id' => (string)($node['id'] ?? ''),
            'name' => (string)($node['name'] ?? 'Unnamed node'),
            'mode' => (string)($node['mode'] ?? 'local_runtime'),
            'runtime_type' => (string)($node['runtime_type'] ?? ''),
            'runtime_version' => $node['runtime_version'] ?? null,
            'status' => $freshlyOnline ? 'online' : ($status === 'revoked' ? 'revoked' : 'offline'),
            'raw_status' => $status,
            'is_external_api' => !empty($node['is_external_api']),
            'credential_hint' => $node['credential_hint'] ?? null,
            'has_outbound_bearer' => !empty($node['has_outbound_bearer']),
            'endpoint_url' => $node['endpoint_url'] ?? null,
            'last_heartbeat_at' => $node['last_heartbeat_at'] ?? null,
            'heartbeat_age_sec' => $hbAge,
            'freshly_online' => $freshlyOnline,
            'device_class' => $cls['device_class'],
            'device_label' => $cls['device_label'],
            'is_always_on' => $cls['is_always_on'],
            'os_platform' => isset($hw['os_platform']) ? (string)$hw['os_platform'] : (isset($hw['os']) ? (string)$hw['os'] : null),
            'cpu_cores' => isset($hw['cpu_cores']) && is_numeric($hw['cpu_cores']) ? (int)$hw['cpu_cores'] : null,
            'cpu_features' => is_array($hw['cpu_features'] ?? null) ? array_values($hw['cpu_features']) : [],
            'cpu_load_pct' => isset($hw['cpu_load_pct']) && is_numeric($hw['cpu_load_pct']) ? round((float)$hw['cpu_load_pct'], 1) : null,
            'ram_total_gb' => isset($hw['ram_total_gb']) && is_numeric($hw['ram_total_gb']) ? round((float)$hw['ram_total_gb'], 2) : null,
            'ram_free_gb' => isset($hw['ram_free_gb']) && is_numeric($hw['ram_free_gb']) ? round((float)$hw['ram_free_gb'], 2) : null,
            'disk_free_gb' => isset($hw['disk_free_gb']) && is_numeric($hw['disk_free_gb']) ? round((float)$hw['disk_free_gb'], 2) : null,
            'storage_total_gb' => isset($hw['storage_total_gb']) && is_numeric($hw['storage_total_gb']) ? round((float)$hw['storage_total_gb'], 2) : null,
            'swap_total_gb' => isset($hw['swap_total_gb']) && is_numeric($hw['swap_total_gb']) ? round((float)$hw['swap_total_gb'], 2) : null,
            'abi' => isset($hw['abi']) && $hw['abi'] !== '' ? (string)$hw['abi'] : null,
            'device_model' => isset($hw['device_model']) && $hw['device_model'] !== '' ? (string)$hw['device_model'] : null,
            'soc_model' => isset($hw['soc_model']) && $hw['soc_model'] !== '' ? (string)$hw['soc_model'] : null,
            'android_version' => isset($hw['android_version']) && $hw['android_version'] !== '' ? (string)$hw['android_version'] : null,
            'sdk_int' => isset($hw['sdk_int']) && is_numeric($hw['sdk_int']) ? (int)$hw['sdk_int'] : null,
            'battery_pct' => isset($hw['battery_pct']) && is_numeric($hw['battery_pct']) ? (int)$hw['battery_pct'] : null,
            'charging' => array_key_exists('charging', $hw) && $hw['charging'] !== null ? (bool)$hw['charging'] : null,
            'thermal_c' => isset($hw['thermal_c']) && is_numeric($hw['thermal_c']) ? round((float)$hw['thermal_c'], 1) : null,
            'thermal_status' => isset($hw['thermal_status']) && $hw['thermal_status'] !== '' ? (string)$hw['thermal_status'] : null,
            'cpu_arch' => isset($hw['cpu_arch']) && $hw['cpu_arch'] !== '' ? (string)$hw['cpu_arch'] : null,
            'form_factor' => isset($hw['form_factor']) && $hw['form_factor'] !== '' ? (string)$hw['form_factor'] : null,
            'compatibility_status' => (isset($hw['compatibility']) && is_array($hw['compatibility']) && isset($hw['compatibility']['status'])) ? (string)$hw['compatibility']['status'] : null,
            'inference_engine' => isset($hw['inference_engine']) && $hw['inference_engine'] !== '' ? (string)$hw['inference_engine'] : null,
            'recommended_tier' => isset($hw['recommended_tier']) && $hw['recommended_tier'] !== '' ? (string)$hw['recommended_tier'] : null,
            'recommended_models' => isset($hw['recommended_models']) && $hw['recommended_models'] !== '' ? (string)$hw['recommended_models'] : null,
            'last_tok_per_sec' => isset($hw['last_tok_per_sec']) && is_numeric($hw['last_tok_per_sec']) ? round((float)$hw['last_tok_per_sec'], 2) : null,
            'wake_lock_active' => array_key_exists('wake_lock_active', $hw) ? (bool)$hw['wake_lock_active'] : null,
            'paused_reason' => isset($hw['paused_reason']) && $hw['paused_reason'] !== '' ? NodePullQueueService::redactSecrets((string)$hw['paused_reason']) : null,
            'runtime_phase' => isset($hw['runtime_phase']) && $hw['runtime_phase'] !== '' ? (string)$hw['runtime_phase'] : null,
            'llama_running' => array_key_exists('llama_running', $hw) ? (bool)$hw['llama_running'] : null,
            'standby_ready' => array_key_exists('standby_ready', $hw) ? (bool)$hw['standby_ready'] : ($freshlyOnline && empty($loadedModels)),
            'active_model' => isset($hw['active_model']) && $hw['active_model'] !== '' ? (string)$hw['active_model'] : null,
            'last_error' => isset($hw['last_error']) && $hw['last_error'] !== '' ? NodePullQueueService::redactSecrets((string)$hw['last_error']) : null,
            'last_exit_code' => isset($hw['last_exit_code']) && is_numeric($hw['last_exit_code']) ? (int)$hw['last_exit_code'] : null,
            'last_exit_reason' => isset($hw['last_exit_reason']) && $hw['last_exit_reason'] !== '' ? NodePullQueueService::redactSecrets((string)$hw['last_exit_reason']) : null,
            'last_stderr_tail' => isset($hw['last_stderr_tail']) && $hw['last_stderr_tail'] !== '' ? NodePullQueueService::redactSecrets((string)$hw['last_stderr_tail']) : null,
            'restart_count' => isset($hw['restart_count']) && is_numeric($hw['restart_count']) ? (int)$hw['restart_count'] : null,
            'auto_restart_allowed' => array_key_exists('auto_restart_allowed', $hw) ? (bool)$hw['auto_restart_allowed'] : null,
            'user_stopped' => array_key_exists('user_stopped', $hw) ? (bool)$hw['user_stopped'] : null,
            'cpu_backends_installed' => is_array($hw['cpu_backends_installed'] ?? null) ? array_values($hw['cpu_backends_installed']) : [],
            'cpu_backends_dir' => isset($hw['cpu_backends_dir']) && $hw['cpu_backends_dir'] !== '' ? (string)$hw['cpu_backends_dir'] : null,
            'backends_colocated_with_exe' => array_key_exists('backends_colocated_with_exe', $hw) && $hw['backends_colocated_with_exe'] !== null ? (bool)$hw['backends_colocated_with_exe'] : null,
            'backend_load_ok' => array_key_exists('backend_load_ok', $hw) && $hw['backend_load_ok'] !== null ? (bool)$hw['backend_load_ok'] : null,
            'loaded_backend_name' => isset($hw['loaded_backend_name']) && $hw['loaded_backend_name'] !== '' ? NodePullQueueService::redactSecrets((string)$hw['loaded_backend_name']) : null,
            'backend_error' => isset($hw['backend_error']) && $hw['backend_error'] !== '' ? NodePullQueueService::redactSecrets((string)$hw['backend_error']) : null,
            'backend_warning' => isset($hw['backend_warning']) && $hw['backend_warning'] !== '' ? NodePullQueueService::redactSecrets((string)$hw['backend_warning']) : null,
            'gguf_inference_verified' => array_key_exists('gguf_inference_verified', $hw) ? (bool)$hw['gguf_inference_verified'] : null,
            'build_profile' => (isset($hw['build_profile']) && is_array($hw['build_profile'])) ? $hw['build_profile'] : null,
            'gpu_name' => isset($hw['gpu_name']) && $hw['gpu_name'] !== '' ? (string)$hw['gpu_name'] : null,
            'gpu_vram_total_gb' => isset($hw['gpu_vram_total_gb']) && is_numeric($hw['gpu_vram_total_gb']) ? round((float)$hw['gpu_vram_total_gb'], 2) : null,
            'gpu_vram_free_gb' => isset($hw['gpu_vram_free_gb']) && is_numeric($hw['gpu_vram_free_gb']) ? round((float)$hw['gpu_vram_free_gb'], 2) : null,
            'queue_depth' => $queueDepth,
            'max_concurrent' => $maxConcurrent,
            'workload_label' => $workloadLabel,
            'loaded_models' => $loadedModels,
            'available_models' => $localModels,
            'heartbeat_online' => $freshlyOnline,
            'credential_authenticated' => $credentialAuthenticated,
            'job_claim_authenticated' => $jobClaimAuthenticated,
            'auth_failure_active' => $claimErrActive,
            'last_claim_ok_at' => $lastClaimOkAt,
            'last_auth_error' => $lastAuthErrStr !== '' ? $lastAuthErrStr : ($claimErrActive ? $lastErrStr : null),
            'last_auth_failure_at' => $lastAuthFailAt,
            'runtime_ready' => $runtimeReady,
            'model_loaded' => $modelLoaded,
            'accepts_tasks' => $acceptsTasks,
            'accepts_tasks_reason' => $acceptsReason,
            'created_at' => $node['created_at'] ?? null,
        ];
    }

    public static function isAuthFailureMessage(?string $msg): bool
    {
        if ($msg === null || $msg === '') {
            return false;
        }
        return str_contains($msg, 'NODE_AUTH_FAILED')
            || preg_match('/\bHTTP\s*401\b/i', $msg) === 1
            || stripos($msg, 'Invalid, missing, or revoked runtime node credential') !== false;
    }

    /**
     * Check whether an enriched node appears to carry or have loaded the requested model.
     * @param array<string, mixed> $enriched
     * @param array<string, mixed>|null $modelRow
     */
    public static function nodeHasModel(array $enriched, ?array $modelRow): bool
    {
        if (!$modelRow) {
            return true;
        }
        $needles = array_filter([
            self::alnum((string)($modelRow['id'] ?? '')),
            self::alnum((string)($modelRow['name'] ?? '')),
            self::alnum((string)($modelRow['alias'] ?? '')),
            self::alnum(pathinfo((string)($modelRow['original_filename'] ?? ''), PATHINFO_FILENAME)),
        ], static fn(string $s): bool => strlen($s) >= 4);
        if (empty($needles)) {
            return false;
        }

        $haystacks = [];
        foreach (($enriched['loaded_models'] ?? []) as $lm) {
            $haystacks[] = self::alnum((string)$lm);
        }
        foreach (($enriched['available_models'] ?? []) as $am) {
            if (!empty($am['is_mmproj'])) {
                continue;
            }
            $haystacks[] = self::alnum(pathinfo((string)($am['filename'] ?? ''), PATHINFO_FILENAME));
        }

        foreach ($haystacks as $h) {
            if ($h === '') {
                continue;
            }
            foreach ($needles as $n) {
                if ($h === $n || str_contains($h, $n) || str_contains($n, $h)) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * Intelligent private runtime selection:
     * - Never routes to an offline laptop or revoked node.
     * - Never silently falls back to a paid external API.
     * - Strongly prefers the always-on HAMBAK server when online.
     * - Transparently reports fallback_used, fallback_reason, and alternatives.
     *
     * @param array<string, mixed>|null $modelRow
     * @return array<string, mixed>
     */
    public static function selectBestRuntime(
        Database $db,
        ?array $modelRow = null,
        ?string $preferredNodeId = null,
        string $taskType = 'chat',
        bool $privateLocalOnly = true
    ): array {
        NodePullQueueService::markStaleNodesOffline($db);
        try {
            $rows = $db->fetchAll(
                'SELECT id, name, mode, endpoint_url, credential_hint,
                        (outbound_bearer_encrypted IS NOT NULL AND outbound_bearer_encrypted <> "") AS has_outbound_bearer,
                        runtime_type, runtime_version, hardware_json, loaded_models_json, queue_depth,
                        is_external_api, status, last_heartbeat_at, revoked_at, created_at
                 FROM ai_runtime_nodes
                 WHERE status <> "revoked"
                 ORDER BY last_heartbeat_at DESC, created_at DESC'
            );
        } catch (Throwable) {
            $rows = [];
        }

        $prefId = trim((string)($preferredNodeId ?? ''));
        $reqRamGb = $modelRow
            ? round(PrivateAiStudioService::estimateModelRamMb($modelRow) / 1024, 2)
            : 0.6;
        $modelNameLow = strtolower((string)($modelRow['name'] ?? '') . ' ' . (string)($modelRow['original_filename'] ?? ''));
        $needsCuda = str_contains($modelNameLow, 'cuda') || str_contains($modelNameLow, 'gptq') || str_contains($modelNameLow, 'awq');

        $preferredRaw = null;
        $preferredEnriched = null;
        $scored = [];
        $enrichedAll = [];

        foreach ($rows as $r) {
            $e = self::enrichNode($r);
            $enrichedAll[] = $e;
            if ($prefId !== '' && $e['id'] === $prefId) {
                $preferredRaw = $r;
                $preferredEnriched = $e;
            }

            if ($privateLocalOnly && !empty($e['is_external_api'])) {
                continue;
            }
            if ($e['runtime_type'] === 'mock_test' || $e['runtime_type'] === 'browser_webllm') {
                continue;
            }
            if (!$e['freshly_online']) {
                continue;
            }
            if (!$e['accepts_tasks']) {
                continue;
            }

            $score = 0;
            $reasons = [];

            if (!empty($e['is_always_on']) || $e['device_class'] === 'always_on_server') {
                $score += 100;
                $reasons[] = 'always-on HAMBAK server';
            } elseif (in_array($e['device_class'], ['laptop_hp', 'laptop_toshiba', 'desktop_or_laptop'], true)) {
                $score += 30;
                $reasons[] = 'online laptop/desktop node';
            } elseif ($e['device_class'] === 'android_local') {
                $score += 10;
                $reasons[] = 'optional Android local runtime';
            }

            $hasModel = self::nodeHasModel($e, $modelRow);
            if ($modelRow && $hasModel) {
                $score += 50;
                $reasons[] = 'requested model available locally';
            } elseif ($modelRow && empty($e['loaded_models'])) {
                $score -= 10;
            }

            $ramFree = $e['ram_free_gb'];
            if ($ramFree !== null) {
                if ($ramFree >= $reqRamGb) {
                    $score += 25;
                    $reasons[] = "RAM OK ({$ramFree} GB free)";
                } else {
                    $score -= 40;
                    $reasons[] = "tight RAM ({$ramFree} GB free vs ~{$reqRamGb} GB est.)";
                }
            }

            if ($needsCuda) {
                if (!empty($e['gpu_name'])) {
                    $score += 30;
                    $reasons[] = 'GPU available';
                } else {
                    $score -= 25;
                    $reasons[] = 'no GPU detected for CUDA-tagged model';
                }
            }

            if ($e['runtime_type'] === 'llama_cpp_pull') {
                $score += 15;
            }

            // Favor lower workload
            $score -= ($e['queue_depth'] * 10);

            $scored[] = [
                'score' => $score,
                'raw' => $r,
                'enriched' => $e,
                'has_model' => $hasModel,
                'reasons' => $reasons,
            ];
        }

        usort($scored, static fn(array $a, array $b): int => $b['score'] <=> $a['score']);

        // If user explicitly picked a freshly online, task-accepting, policy-compliant node, respect it
        if ($preferredRaw && $preferredEnriched) {
            $blockedExternal = $privateLocalOnly && !empty($preferredEnriched['is_external_api']);
            if ($preferredEnriched['runtime_type'] === 'mock_test' && $preferredEnriched['status'] !== 'revoked') {
                return [
                    'selected' => $preferredRaw,
                    'selected_enriched' => $preferredEnriched,
                    'fallback_used' => false,
                    'fallback_reason' => null,
                    'requested_node_status' => 'mock_test',
                    'explanation' => "Using selected mock test adapter '{$preferredEnriched['name']}' (UI test only, not real AI).",
                    'alternatives' => array_map(static fn(array $c): array => $c['enriched'], $scored),
                ];
            }
            if (!$blockedExternal && $preferredEnriched['freshly_online'] && $preferredEnriched['accepts_tasks']) {
                $preferredHasModel = !$modelRow || self::nodeHasModel($preferredEnriched, $modelRow);
                if ($preferredHasModel) {
                    return [
                        'selected' => $preferredRaw,
                        'selected_enriched' => $preferredEnriched,
                        'fallback_used' => false,
                        'fallback_reason' => null,
                        'requested_node_status' => 'online',
                        'explanation' => "Routed to selected online runtime '{$preferredEnriched['name']}' ({$preferredEnriched['device_label']}).",
                        'alternatives' => array_values(array_filter(
                            array_map(static fn(array $c): array => $c['enriched'], $scored),
                            static fn(array $e): bool => $e['id'] !== $preferredEnriched['id']
                        )),
                    ];
                }
                // Selected node lacks the requested model — prefer an online node that DOES have it, or fail honestly
                $matchingNodes = array_values(array_filter($scored, static fn(array $c): bool => !empty($c['has_model'])));
                if (!empty($matchingNodes)) {
                    $alt = $matchingNodes[0];
                    $reqName = (string)($modelRow['name'] ?? $modelRow['id'] ?? 'requested model');
                    $reason = "Selected node '{$preferredEnriched['name']}' does not have '{$reqName}' installed locally — routed to '{$alt['enriched']['name']}' which carries it.";
                    return [
                        'selected' => $alt['raw'],
                        'selected_enriched' => $alt['enriched'],
                        'fallback_used' => true,
                        'fallback_reason' => $reason,
                        'requested_node_status' => 'model_missing',
                        'explanation' => $reason,
                        'alternatives' => array_values(array_map(static fn(array $c): array => $c['enriched'], array_slice($matchingNodes, 1))),
                    ];
                }
                $reqName = (string)($modelRow['name'] ?? $modelRow['id'] ?? 'requested model');
                return [
                    'selected' => null,
                    'selected_enriched' => null,
                    'fallback_used' => false,
                    'fallback_reason' => null,
                    'requested_node_status' => 'model_missing',
                    'explanation' => "Selected node '{$preferredEnriched['name']}' does not have '{$reqName}' installed locally, and no other online private node carries it. Download it to the device first (no different model was substituted).",
                    'alternatives' => array_values(array_map(static fn(array $c): array => $c['enriched'], $scored)),
                ];
            }
        }

        // Otherwise pick highest-scoring compatible online runtime
        if (!empty($scored)) {
            $best = $scored[0];
            $fallbackUsed = $preferredEnriched !== null && $preferredEnriched['id'] !== $best['enriched']['id'];
            $fallbackReason = null;
            if ($fallbackUsed) {
                $fallbackReason = "Selected runtime '{$preferredEnriched['name']}' is {$preferredEnriched['status']}"
                    . ($preferredEnriched['accepts_tasks_reason'] ? " ({$preferredEnriched['accepts_tasks_reason']})" : '')
                    . " — automatically routed to '{$best['enriched']['name']}' ({$best['enriched']['device_label']}).";
            }
            return [
                'selected' => $best['raw'],
                'selected_enriched' => $best['enriched'],
                'fallback_used' => $fallbackUsed,
                'fallback_reason' => $fallbackReason,
                'requested_node_status' => $preferredEnriched['status'] ?? null,
                'explanation' => $fallbackUsed
                    ? $fallbackReason
                    : "Auto-selected '{$best['enriched']['name']}' (" . implode(', ', $best['reasons']) . ').',
                'alternatives' => array_values(array_map(static fn(array $c): array => $c['enriched'], array_slice($scored, 1))),
            ];
        }

        // No compatible private runtime online — report honestly with zero paid fallback
        $onlineNames = array_map(
            static fn(array $e): string => "{$e['name']} ({$e['accepts_tasks_reason']})",
            array_filter($enrichedAll, static fn(array $e): bool => $e['freshly_online'] && $e['runtime_type'] !== 'mock_test')
        );
        $offlineNames = array_map(
            static fn(array $e): string => $e['name'],
            array_filter($enrichedAll, static fn(array $e): bool => !$e['freshly_online'] && $e['runtime_type'] !== 'mock_test')
        );

        $parts = ['No online private HAMBAK inference runtime is currently available to accept this task.'];
        if ($preferredEnriched && !$preferredEnriched['freshly_online']) {
            $parts[] = "Your selected node '{$preferredEnriched['name']}' is offline (tasks are NOT queued to offline laptops).";
        }
        if (!empty($onlineNames)) {
            $parts[] = 'Online but unavailable: ' . implode('; ', $onlineNames) . '.';
        }
        if (!empty($offlineNames)) {
            $parts[] = 'Offline nodes: ' . implode(', ', $offlineNames) . '.';
        }
        $parts[] = 'Connect the always-on HAMBAK Linux server, start your HP or Toshiba laptop node, or switch to Browser WebLLM if supported. No paid external AI API was called.';

        return [
            'selected' => null,
            'selected_enriched' => null,
            'fallback_used' => false,
            'fallback_reason' => null,
            'requested_node_status' => $preferredEnriched['status'] ?? 'offline',
            'explanation' => implode(' ', $parts),
            'alternatives' => [],
        ];
    }

    /**
     * Build honest infrastructure readiness summary for the Devices & Runtimes page.
     * @param array<int, array<string, mixed>> $enrichedDevices
     * @return array<string, mixed>
     */
    public static function buildInfrastructureStatus(array $enrichedDevices): array
    {
        $alwaysOnOnline = 0;
        $alwaysOnTotal = 0;
        $laptopsOnline = 0;
        $androidOnline = 0;
        $readyToServe = 0;

        foreach ($enrichedDevices as $d) {
            if ($d['device_class'] === 'always_on_server') {
                $alwaysOnTotal++;
                if ($d['freshly_online']) {
                    $alwaysOnOnline++;
                }
            }
            if (in_array($d['device_class'], ['laptop_hp', 'laptop_toshiba', 'desktop_or_laptop'], true) && $d['freshly_online']) {
                $laptopsOnline++;
            }
            if ($d['device_class'] === 'android_local' && $d['freshly_online']) {
                $androidOnline++;
            }
            if ($d['accepts_tasks'] && $d['runtime_type'] !== 'mock_test') {
                $readyToServe++;
            }
        }

        $alwaysOnReady = $alwaysOnOnline > 0 && $readyToServe > 0;
        return [
            'cpanel_control_plane' => 'Shared cPanel hosting (PHP 8.3 + MySQL 8.0) — cannot run persistent llama-server processes.',
            'always_on_registered_count' => $alwaysOnTotal,
            'always_on_online_count' => $alwaysOnOnline,
            'always_on_ready' => $alwaysOnReady,
            'laptops_online_count' => $laptopsOnline,
            'android_online_count' => $androidOnline,
            'ready_runtimes_count' => $readyToServe,
            'laptop_independent' => $alwaysOnReady,
            'recommendation' => $alwaysOnReady
                ? 'Always-on HAMBAK server is online. Android phone and both laptops can run inference even when HP and Toshiba laptops are switched off.'
                : 'No always-on HAMBAK inference server is online yet. Switching off both laptops currently stops server-side inference. Provision an Ubuntu VPS (4–8 vCPU, 16–32 GB RAM) and run tools/hambak-always-on-server/install_ubuntu_llama.sh for 24/7 laptop-independent AI.',
            'cost_tiers' => [
                [
                    'tier' => 'Starter CPU VPS (24/7 Basic & SmolLM2 / 3B)',
                    'specs' => '4 vCPU, 8 GB RAM, 80 GB NVMe (Ubuntu 22.04/24.04)',
                    'models' => 'SmolLM2 135M, 1B–3B Q4_K_M',
                    'est_monthly_usd' => '$6–$18 / month (e.g., Hetzner, Contabo, DigitalOcean)',
                ],
                [
                    'tier' => 'Recommended CPU VPS (7B/8B Coding & Studio)',
                    'specs' => '8 vCPU, 16–32 GB RAM, 160 GB NVMe',
                    'models' => 'Qwen2.5-Coder 3B–7B / Llama 3.2 3B–8B Q4_K_M',
                    'est_monthly_usd' => '$18–$45 / month',
                ],
                [
                    'tier' => 'Dedicated GPU VPS (Fast Multi-User 7B–32B)',
                    'specs' => '1× NVIDIA L4 / RTX 4090 / A4000 (16–24 GB VRAM), 32+ GB RAM',
                    'models' => '7B–14B fast streaming, up to 32B quantized',
                    'est_monthly_usd' => '$120–$350 / month (or hourly on-demand GPU)',
                ],
            ],
        ];
    }

    /**
     * @param mixed $val
     * @return array<int|string, mixed>
     */
    private static function decodeJsonArray(mixed $val): array
    {
        if (is_array($val)) {
            return $val;
        }
        if (is_string($val) && trim($val) !== '') {
            $dec = json_decode($val, true);
            if (is_array($dec)) {
                return $dec;
            }
        }
        return [];
    }

    private static function alnum(string $str): string
    {
        return preg_replace('/[^a-z0-9]+/', '', strtolower($str)) ?: '';
    }
}
