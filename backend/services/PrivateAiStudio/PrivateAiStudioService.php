<?php
/**
 * @file PrivateAiStudioService.php
 * Core domain service for HAMBAK Private AI & LLM Development Studio.
 *
 * Non-negotiable guarantees:
 * - Strictly additive; never alters customers, wallets, payments, KYC, or orders.
 * - Private model storage resolves outside public_html wherever permitted.
 * - Uploaded files are treated as untrusted data (random storage keys, no execution, no blind unzip).
 * - Upload state is strictly separated from runtime inference state.
 * - No hard-coded 7B cap; compatibility checks estimate memory conservatively.
 * - When `private_local_models_only` is enabled, external API nodes are strictly rejected.
 */

declare(strict_types=1);

namespace HambakTech\Services\PrivateAiStudio;

use HambakTech\Core\Database;
use HambakTech\Core\Encryption;
use HambakTech\Core\Request;
use HambakTech\Core\Security;
use RuntimeException;
use Throwable;

class PrivateAiStudioService
{
    public const ALLOWED_FORMATS = ['gguf', 'safetensors', 'onnx', 'hf'];
    public const ALLOWED_EXTENSIONS = ['gguf', 'safetensors', 'onnx', 'json', 'txt', 'model', 'bin'];
    public const FORBIDDEN_PATH_FRAGMENTS = [
        '.env', 'config/database', 'config/config', 'id_rsa', '.pem', '.key',
        'uploads/', 'vendor/', 'node_modules/', '.git/', 'credentials',
    ];
    public const ALLOWLISTED_PROJECT_ROOTS = [
        'api/controllers', 'api/services', 'api/core', 'api/adapters',
        'backend/controllers', 'backend/services', 'backend/core', 'backend/database/migrations',
        'server/routes', 'server/services', 'server/db',
        'src/pages', 'src/components', 'src/lib', 'src/types', 'src/context', 'docs',
    ];
    public const CPANEL_FTP_KEYS = [
        'CPANEL_HOST', 'CPANEL_USER', 'CPANEL_API_TOKEN', 'CPANEL_PORT',
        'FTP_HOST', 'FTP_USER', 'FTP_PASSWORD', 'FTP_PORT', 'FTP_REMOTE_PATH',
        'SFTP_HOST', 'SFTP_USER', 'SFTP_PORT', 'SFTP_REMOTE_PATH',
    ];

    /**
     * Resolve private model storage outside public_html wherever allowed by hosting.
     * @return array{path: string, outside_webroot: bool, writable: bool}
     */
    public static function resolvePrivateStorageRoot(): array
    {
        $configured = trim((string)(getenv('PRIVATE_AI_STORAGE_ROOT') ?: ''));
        $apiRoot = defined('HAMBAKTECH_ROOT') ? rtrim(HAMBAKTECH_ROOT, '/') : dirname(__DIR__, 2);
        $parentOutsideWebroot = dirname($apiRoot, 2) . '/private_ai/models';

        $candidates = array_filter([
            $configured,
            $parentOutsideWebroot,
            dirname($apiRoot) . '/private_ai_storage/models',
            $apiRoot . '/storage/private_ai_models',
        ]);

        foreach ($candidates as $cand) {
            if (!is_dir($cand)) {
                @mkdir($cand, 0750, true);
            }
            if (is_dir($cand) && is_writable($cand)) {
                $real = realpath($cand) ?: $cand;
                $outside = !str_contains(str_replace('\\', '/', $real), '/public_html/');
                return ['path' => $real, 'outside_webroot' => $outside, 'writable' => true];
            }
        }
        return ['path' => $parentOutsideWebroot, 'outside_webroot' => true, 'writable' => false];
    }

    /**
     * Inspect real server PHP/disk limits so Upload UI never promises limits hosting cannot meet.
     * @return array<string, mixed>
     */
    public static function getHostingCapabilities(): array
    {
        $storage = self::resolvePrivateStorageRoot();
        $diskFree = @disk_free_space($storage['path']) ?: null;
        $diskTotal = @disk_total_space($storage['path']) ?: null;

        return [
            'mode' => 'shared_hosting_management',
            'php_version' => PHP_VERSION,
            'upload_max_filesize' => (string)ini_get('upload_max_filesize'),
            'post_max_size' => (string)ini_get('post_max_size'),
            'max_execution_time' => (int)ini_get('max_execution_time'),
            'max_input_time' => (int)ini_get('max_input_time'),
            'memory_limit' => (string)ini_get('memory_limit'),
            'recommended_chunk_mb' => 2,
            'private_storage' => $storage,
            'disk_free_bytes' => $diskFree !== null ? (int)$diskFree : null,
            'disk_total_bytes' => $diskTotal !== null ? (int)$diskTotal : null,
            'accepted_formats' => self::ALLOWED_FORMATS,
            'accepted_extensions' => self::ALLOWED_EXTENSIONS,
            'note' => 'Shared hosting manages model storage, metadata, compatibility checks, and project tools. Connect a local, VPS, or GPU runtime node for real LLM inference.',
        ];
    }

    /**
     * Conservative memory estimator (MB) accounting for weights, runtime, KV cache & OS headroom.
     * @param array<string, mixed> $model
     */
    public static function estimateModelRamMb(array $model): int
    {
        $sizeBytes = (int)($model['size_bytes'] ?? 0);
        $ctx = max(512, (int)($model['context_length'] ?? 4096));
        $weightsMb = $sizeBytes > 0 ? (int)ceil($sizeBytes / (1024 * 1024)) : 0;

        if ($weightsMb === 0) {
            $paramRaw = strtolower(trim((string)($model['parameter_count'] ?? '')));
            $quant = strtoupper(trim((string)($model['quantization'] ?? 'Q4')));
            if (preg_match('/([\d.]+)\s*b/', $paramRaw, $m)) {
                $paramsB = (float)$m[1];
                $bytesPerParam = str_contains($quant, 'FP16') || str_contains($quant, 'BF16') ? 2.0
                    : (str_contains($quant, 'Q8') ? 1.1
                    : (str_contains($quant, 'Q6') ? 0.85
                    : (str_contains($quant, 'Q5') ? 0.72 : 0.6)));
                $weightsMb = (int)ceil($paramsB * 1024 * $bytesPerParam);
            }
        }
        $kvCacheMb = (int)ceil(($ctx / 1024) * 96);
        $runtimeOverheadMb = 1024;
        return max(512, $weightsMb + $kvCacheMb + $runtimeOverheadMb);
    }

    /**
     * Parse parameter size (billions) and quantization from model metadata or filename/name.
     * @param array<string, mixed> $model
     * @return array{params_b: float, params_label: string, quantization: string, bytes_per_param: float}
     */
    public static function parseModelSpec(array $model): array
    {
        $rawText = strtoupper(trim(implode(' ', [
            (string)($model['parameter_count'] ?? ''),
            (string)($model['quantization'] ?? ''),
            (string)($model['name'] ?? ''),
            (string)($model['alias'] ?? ''),
        ])));

        $paramsB = 0.0;
        if (preg_match('/(\d+(?:\.\d+)?)\s*B\b/', trim((string)($model['parameter_count'] ?? '')), $m)) {
            $paramsB = (float)$m[1];
        } elseif (preg_match('/\b(\d+(?:\.\d+)?)\s*B\b/', $rawText, $m)) {
            $paramsB = (float)$m[1];
        }

        $quant = 'Q4_K_M';
        if (preg_match('/\b(Q2_K|Q3_K_[SML]|Q4_0|Q4_1|Q4_K_[SML]|Q5_0|Q5_1|Q5_K_[SML]|Q6_K|Q8_0|FP16|BF16|FP32|INT4|INT8)\b/', $rawText, $qm)) {
            $quant = $qm[1];
        } elseif (!empty($model['quantization'])) {
            $quant = strtoupper(trim((string)$model['quantization']));
        }

        $bpp = match (true) {
            str_contains($quant, 'FP32') => 4.0,
            str_contains($quant, 'FP16'), str_contains($quant, 'BF16') => 2.0,
            str_contains($quant, 'Q8'), str_contains($quant, 'INT8') => 1.08,
            str_contains($quant, 'Q6') => 0.84,
            str_contains($quant, 'Q5') => 0.72,
            str_contains($quant, 'Q3') => 0.50,
            str_contains($quant, 'Q2') => 0.37,
            default => 0.62, // Q4_K_M average incl. metadata
        };

        // Infer parameter count from file size when metadata omits it
        $sizeBytes = (int)($model['size_bytes'] ?? 0);
        if ($paramsB <= 0.0 && $sizeBytes > 100 * 1024 * 1024) {
            $paramsB = round(($sizeBytes / (1024 ** 3)) / $bpp, 1);
        }
        $label = $paramsB > 0 ? (rtrim(rtrim(number_format($paramsB, 1, '.', ''), '0'), '.') . 'B') : 'Unknown';

        return [
            'params_b' => $paramsB,
            'params_label' => $label,
            'quantization' => $quant,
            'bytes_per_param' => $bpp,
        ];
    }

    /**
     * Universal model scaling roadmap (3B -> 7B/8B -> 14B -> 32B -> 70B -> 120B+).
     * Zero redesign needed: swap or attach larger runtime nodes as needs grow.
     * @return array<int, array<string, mixed>>
     */
    public static function getScalingMatrix(): array
    {
        return [
            [
                'tier' => '3B',
                'params_b' => 3.0,
                'label' => '3B Compact (Edge / Quick Testing)',
                'is_next_target' => false,
                'q4_weights_gb' => 2.0,
                'ram_required_gb' => 5.0,
                'vram_required_gb' => 3.5,
                'fp16_vram_gb' => 8.0,
                'recommended_hardware' => '4–8 GB RAM CPU VPS or 4–6 GB GPU',
                'multi_user_profile' => '2–4 concurrent users on 16 GB node; single user on 6 GB',
                'preferred_runtime' => 'llama.cpp or Ollama',
            ],
            [
                'tier' => '7B/8B',
                'params_b' => 8.0,
                'label' => '7B / 8B Practical Target (Coding & Studio)',
                'is_next_target' => true,
                'q4_weights_gb' => 4.9,
                'ram_required_gb' => 9.5,
                'vram_required_gb' => 7.5,
                'fp16_vram_gb' => 19.0,
                'recommended_hardware' => '16 GB RAM VPS or RTX 3060 / 4060 / L4 (12–24 GB VRAM)',
                'multi_user_profile' => '4–8 concurrent users on 24 GB GPU with continuous batching',
                'preferred_runtime' => 'llama.cpp, Ollama, or vLLM',
            ],
            [
                'tier' => '14B',
                'params_b' => 14.0,
                'label' => '14B Strong Engineering & Analysis',
                'is_next_target' => false,
                'q4_weights_gb' => 8.7,
                'ram_required_gb' => 16.0,
                'vram_required_gb' => 13.0,
                'fp16_vram_gb' => 32.0,
                'recommended_hardware' => '24–32 GB RAM or single 16–24 GB GPU (RTX 4090 / L4 / A10)',
                'multi_user_profile' => '4–10 concurrent users on 24 GB GPU (vLLM / llama-server)',
                'preferred_runtime' => 'vLLM or llama.cpp',
            ],
            [
                'tier' => '32B',
                'params_b' => 32.0,
                'label' => '32B Advanced Full-Stack Coding',
                'is_next_target' => false,
                'q4_weights_gb' => 19.8,
                'ram_required_gb' => 32.0,
                'vram_required_gb' => 24.0,
                'fp16_vram_gb' => 72.0,
                'recommended_hardware' => '48–64 GB RAM or 1×48 GB (A6000/L40S) / 2×24 GB GPUs',
                'multi_user_profile' => '6–16 concurrent users on L40S / A6000 with vLLM',
                'preferred_runtime' => 'vLLM (recommended) or llama.cpp',
            ],
            [
                'tier' => '70B',
                'params_b' => 70.0,
                'label' => '70B Frontier Self-Hosted',
                'is_next_target' => false,
                'q4_weights_gb' => 42.5,
                'ram_required_gb' => 64.0,
                'vram_required_gb' => 48.0,
                'fp16_vram_gb' => 152.0,
                'recommended_hardware' => '2×48 GB (L40S/A6000) or 1×80 GB A100/H100 (AWQ/Q4) — 2×80 GB for FP16',
                'multi_user_profile' => '10–30+ concurrent users on 2×80 GB A100/H100 cluster',
                'preferred_runtime' => 'vLLM tensor-parallel cluster',
            ],
            [
                'tier' => '120B+',
                'params_b' => 120.0,
                'label' => '120B+ Enterprise Multi-GPU',
                'is_next_target' => false,
                'q4_weights_gb' => 74.0,
                'ram_required_gb' => 112.0,
                'vram_required_gb' => 88.0,
                'fp16_vram_gb' => 260.0,
                'recommended_hardware' => '2–4×80 GB H100/A100 or dedicated inference cluster',
                'multi_user_profile' => 'High-throughput multi-department / HACOS production scale',
                'preferred_runtime' => 'vLLM multi-GPU / Ray Serve',
            ],
        ];
    }

    /**
     * Parse PHP shorthand memory limit (e.g., 256M, 1G, -1) into MB.
     */
    private static function parseIniMb(string $val): ?int
    {
        $v = trim($val);
        if ($v === '' || $v === '-1') {
            return null;
        }
        $num = (float)$v;
        $unit = strtoupper(substr($v, -1));
        return match ($unit) {
            'G' => (int)round($num * 1024),
            'M' => (int)round($num),
            'K' => (int)max(1, round($num / 1024)),
            default => (int)max(1, round($num / (1024 * 1024))),
        };
    }

    /**
     * Probe REAL live host server hardware, PHP limits, and installed runtimes without inventing values.
     * Uses only fixed, hardcoded read-only checks (zero user input passed to OS).
     * @return array<string, mixed>
     */
    public static function probeServerHardware(): array
    {
        $disabled = array_values(array_filter(array_map('trim', explode(',', (string)ini_get('disable_functions')))));
        $shellAllowed = function_exists('shell_exec') && !in_array('shell_exec', $disabled, true);
        $ffiLoaded = extension_loaded('ffi');

        $hostRamTotalMb = null;
        $hostRamAvailMb = null;
        if (@is_readable('/proc/meminfo')) {
            foreach (@file('/proc/meminfo') ?: [] as $line) {
                if (preg_match('/^MemTotal:\s+(\d+)/', $line, $m)) {
                    $hostRamTotalMb = (int)round(((int)$m[1]) / 1024);
                } elseif (preg_match('/^MemAvailable:\s+(\d+)/', $line, $m)) {
                    $hostRamAvailMb = (int)round(((int)$m[1]) / 1024);
                }
            }
        }

        $cpuModel = null;
        $cpuCores = null;
        if (@is_readable('/proc/cpuinfo')) {
            $ci = (string)@file_get_contents('/proc/cpuinfo');
            if (preg_match('/model name\s*:\s*(.+)/', $ci, $m)) {
                $cpuModel = trim($m[1]);
            }
            $matches = preg_match_all('/^processor\s*:/m', $ci);
            $cpuCores = $matches !== false && $matches > 0 ? $matches : null;
        }

        $runtimes = [
            'llama_cpp' => false,
            'ollama' => false,
            'vllm' => false,
        ];
        $gpuName = null;
        $gpuVramTotalMb = 0;
        $gpuVramFreeMb = 0;
        if ($shellAllowed) {
            $hasLlama = trim((string)@shell_exec('command -v llama-server 2>/dev/null')) !== ''
                || trim((string)@shell_exec('command -v llama-cli 2>/dev/null')) !== '';
            $runtimes['llama_cpp'] = $hasLlama;
            $runtimes['ollama'] = trim((string)@shell_exec('command -v ollama 2>/dev/null')) !== '';
            $runtimes['vllm'] = trim((string)@shell_exec('command -v vllm 2>/dev/null')) !== '';
            if (trim((string)@shell_exec('command -v nvidia-smi 2>/dev/null')) !== '') {
                $smi = trim((string)@shell_exec('nvidia-smi --query-gpu=name,memory.total,memory.free --format=csv,noheader,nounits 2>/dev/null'));
                if ($smi !== '') {
                    $first = explode("\n", $smi)[0];
                    $parts = array_map('trim', explode(',', $first));
                    if (count($parts) >= 3) {
                        $gpuName = $parts[0];
                        $gpuVramTotalMb = (int)$parts[1];
                        $gpuVramFreeMb = (int)$parts[2];
                    }
                }
            }
        }

        $storage = self::resolvePrivateStorageRoot();
        $diskFreeGb = ($df = @disk_free_space($storage['path'])) !== false ? round($df / (1024 ** 3), 2) : null;
        $phpMemLimitRaw = (string)ini_get('memory_limit');
        $phpMemLimitMb = self::parseIniMb($phpMemLimitRaw);
        $isSharedHostingRestricted = !$shellAllowed && !$ffiLoaded;

        return [
            'environment_type' => $isSharedHostingRestricted ? 'shared_cpanel_hosting' : 'dedicated_or_vps',
            'php_version' => PHP_VERSION,
            'php_memory_limit' => $phpMemLimitRaw,
            'php_memory_limit_mb' => $phpMemLimitMb,
            'max_execution_time_sec' => (int)ini_get('max_execution_time'),
            'shell_exec_allowed' => $shellAllowed,
            'ffi_loaded' => $ffiLoaded,
            'can_execute_gguf_directly_in_php' => false,
            'cpu_model' => $cpuModel,
            'cpu_cores_visible' => $cpuCores,
            'host_ram_total_mb' => $hostRamTotalMb,
            'host_ram_available_mb' => $hostRamAvailMb,
            'host_ram_note' => $isSharedHostingRestricted
                ? 'Host node RAM is shared across hosting accounts; PHP workers are capped at ' . $phpMemLimitRaw . ' per request.'
                : 'Reported from live /proc/meminfo.',
            'gpu_detected' => $gpuName !== null,
            'gpu_name' => $gpuName,
            'gpu_vram_total_mb' => $gpuVramTotalMb,
            'gpu_vram_free_mb' => $gpuVramFreeMb,
            'disk_free_gb' => $diskFreeGb,
            'installed_runtimes' => $runtimes,
            'any_local_runtime_installed' => $runtimes['llama_cpp'] || $runtimes['ollama'] || $runtimes['vllm'],
            'studio_management_operational' => true,
            'probed_at' => gmdate('c'),
        ];
    }

    /**
     * Complete hardware compatibility report for a real model or simulated scaling tier.
     * @param array<string, mixed> $model
     * @param array<string, mixed>|null $onlineNode
     * @param array<string, mixed>|null $hostProbe
     * @return array<string, mixed>
     */
    public static function evaluateHardwareCompatibility(
        array $model,
        ?array $onlineNode = null,
        ?array $hostProbe = null
    ): array {
        $host = $hostProbe ?? self::probeServerHardware();
        $spec = self::parseModelSpec($model);
        $ctx = max(512, (int)($model['context_length'] ?? 4096));
        $sizeBytes = (int)($model['size_bytes'] ?? 0);

        $weightsMb = $sizeBytes > 0
            ? (int)ceil($sizeBytes / (1024 * 1024))
            : ($spec['params_b'] > 0 ? (int)ceil($spec['params_b'] * 1024 * $spec['bytes_per_param']) : 2048);

        // KV cache scales with parameter count (layers) and context length
        $kvFactorMbPer1kCtx = $spec['params_b'] >= 60 ? 320
            : ($spec['params_b'] >= 28 ? 220
            : ($spec['params_b'] >= 12 ? 160
            : ($spec['params_b'] >= 6 ? 128 : 96)));
        $kvCacheMb = (int)ceil(($ctx / 1024) * $kvFactorMbPer1kCtx);
        $computeOverheadMb = $spec['params_b'] >= 30 ? 2048 : ($spec['params_b'] >= 7 ? 1536 : 1024);

        $requiredRamMb = $weightsMb + $kvCacheMb + $computeOverheadMb + 1024; // incl OS/runtime headroom
        $requiredVramMb = $weightsMb + $kvCacheMb + (int)ceil($computeOverheadMb * 0.65);

        // Pull real available resources from connected online runtime node (preferred) or host web server
        $nodeHw = null;
        if ($onlineNode && !empty($onlineNode['hardware_json'])) {
            $decoded = is_string($onlineNode['hardware_json'])
                ? json_decode($onlineNode['hardware_json'], true)
                : $onlineNode['hardware_json'];
            if (is_array($decoded)) {
                $nodeHw = $decoded;
            }
        }
        $nodeRamAvailMb = isset($nodeHw['ram_available_mb']) && is_numeric($nodeHw['ram_available_mb'])
            ? (int)$nodeHw['ram_available_mb']
            : (isset($nodeHw['ram_free_gb']) && is_numeric($nodeHw['ram_free_gb'])
                ? (int)round((float)$nodeHw['ram_free_gb'] * 1024)
                : (isset($nodeHw['ram_total_mb']) && is_numeric($nodeHw['ram_total_mb'])
                    ? (int)$nodeHw['ram_total_mb']
                    : (isset($nodeHw['ram_total_gb']) && is_numeric($nodeHw['ram_total_gb'])
                        ? (int)round((float)$nodeHw['ram_total_gb'] * 1024)
                        : null)));
        $nodeVramAvailMb = isset($nodeHw['vram_free_mb']) && is_numeric($nodeHw['vram_free_mb'])
            ? (int)$nodeHw['vram_free_mb']
            : (isset($nodeHw['gpu_vram_free_gb']) && is_numeric($nodeHw['gpu_vram_free_gb'])
                ? (int)round((float)$nodeHw['gpu_vram_free_gb'] * 1024)
                : (isset($nodeHw['vram_total_mb']) && is_numeric($nodeHw['vram_total_mb'])
                    ? (int)$nodeHw['vram_total_mb']
                    : (isset($nodeHw['gpu_vram_total_gb']) && is_numeric($nodeHw['gpu_vram_total_gb'])
                        ? (int)round((float)$nodeHw['gpu_vram_total_gb'] * 1024)
                        : null)));

        $hasActiveRuntime = $onlineNode !== null && ($onlineNode['status'] ?? '') === 'online'
            && (($onlineNode['runtime_type'] ?? '') !== 'mock_test');
        $effectiveRuntime = $hasActiveRuntime
            ? (string)($onlineNode['runtime_type'] ?? 'connected_node')
            : (!empty($host['any_local_runtime_installed']) ? 'local_binary' : 'none_installed');

        $effectiveRamAvailMb = $hasActiveRuntime && $nodeRamAvailMb !== null
            ? $nodeRamAvailMb
            : (int)($host['php_memory_limit_mb'] ?? 0);
        $effectiveVramAvailMb = $hasActiveRuntime && $nodeVramAvailMb !== null
            ? $nodeVramAvailMb
            : (int)($host['gpu_vram_free_mb'] ?? 0);

        $fitsVram = $effectiveVramAvailMb >= $requiredVramMb && $effectiveVramAvailMb > 0;
        $fitsRam = $effectiveRamAvailMb >= $requiredRamMb;
        $runtimeCompatible = $hasActiveRuntime || !empty($host['any_local_runtime_installed']);
        $canLoadAndRun = $runtimeCompatible && ($fitsVram || $fitsRam);

        // Estimate concurrency slots from memory headroom (1 slot = weights + per-user KV cache)
        $perUserKvMb = max(256, $kvCacheMb);
        $concurrentSlots = 0;
        if ($canLoadAndRun) {
            $poolMb = $fitsVram ? $effectiveVramAvailMb : $effectiveRamAvailMb;
            $baseMb = $fitsVram ? $requiredVramMb : $requiredRamMb;
            $extraMb = max(0, $poolMb - $baseMb);
            $concurrentSlots = 1 + (int)floor($extraMb / $perUserKvMb);
        }
        $multiUserVerdict = !$canLoadAndRun ? 'not_runnable'
            : ($concurrentSlots >= 3 ? 'multi_user_ready' : 'single_user_only');

        // Strict 4-stage lifecycle state (stored | validated | loaded | running)
        $rawStatus = strtolower((string)($model['status'] ?? 'stored'));
        $lifecycleState = match ($rawStatus) {
            'running' => $hasActiveRuntime ? 'running' : 'validated',
            'loaded' => $hasActiveRuntime ? 'loaded' : 'validated',
            'integrity_checked', 'metadata_inspected', 'compatibility_checked', 'ready_to_configure' => 'validated',
            default => 'stored',
        };

        $recommendedTier = '3B';
        foreach (self::getScalingMatrix() as $tier) {
            if ($spec['params_b'] <= (float)$tier['params_b'] + 1.5) {
                $recommendedTier = (string)$tier['tier'];
                break;
            }
            $recommendedTier = '120B+';
        }

        $reasons = [];
        if (!$runtimeCompatible) {
            $reasons[] = 'No inference engine (llama.cpp, Ollama, or vLLM) is installed on this cPanel host and no runtime node is connected. Raw .gguf weights cannot execute inside PHP (memory_limit ' . $host['php_memory_limit'] . ', shell_exec disabled, no GPU).';
        } elseif (!$fitsVram && !$fitsRam) {
            $reasons[] = 'Insufficient available RAM/VRAM on the target runtime to load this model safely.';
        } else {
            $reasons[] = $fitsVram
                ? 'Model fits comfortably in available GPU VRAM on the connected runtime.'
                : 'Model fits in system RAM (CPU inference; expect slower tokens/sec without a GPU).';
        }

        return [
            'model_name' => (string)($model['name'] ?? 'Simulated Model'),
            'parameter_count' => $spec['params_label'],
            'parameter_billions' => $spec['params_b'],
            'quantization' => $spec['quantization'],
            'context_length' => $ctx,
            'weights_mb' => $weightsMb,
            'kv_cache_mb' => $kvCacheMb,
            'required_ram_mb' => $requiredRamMb,
            'required_ram_gb' => round($requiredRamMb / 1024, 1),
            'required_vram_mb' => $requiredVramMb,
            'required_vram_gb' => round($requiredVramMb / 1024, 1),
            'available_ram_mb' => $effectiveRamAvailMb,
            'available_ram_gb' => round($effectiveRamAvailMb / 1024, 2),
            'available_vram_mb' => $effectiveVramAvailMb,
            'available_vram_gb' => round($effectiveVramAvailMb / 1024, 2),
            'available_source' => $hasActiveRuntime ? ('runtime_node:' . ($onlineNode['name'] ?? $effectiveRuntime)) : 'cpanel_php_worker_limit',
            'installed_runtime' => $effectiveRuntime,
            'runtime_compatible' => $runtimeCompatible,
            'can_load_and_run' => $canLoadAndRun,
            'can_handle_multiple_users' => $multiUserVerdict === 'multi_user_ready',
            'multi_user_verdict' => $multiUserVerdict,
            'estimated_concurrent_users' => $concurrentSlots,
            'lifecycle_state' => $lifecycleState,
            'recommended_tier' => $recommendedTier,
            'next_practical_target' => '7B/8B',
            'explanation' => implode(' ', $reasons),
            'host' => $host,
            'connected_node' => $onlineNode ? [
                'id' => $onlineNode['id'] ?? null,
                'name' => $onlineNode['name'] ?? null,
                'runtime_type' => $onlineNode['runtime_type'] ?? null,
                'status' => $onlineNode['status'] ?? null,
            ] : null,
            'scaling_matrix' => self::getScalingMatrix(),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function getSettings(Database $db): array
    {
        $defaults = [
            'private_local_models_only' => true,
            'storage_quota_mb' => 0, // 0 = unlimited (bounded only by real disk space)
            'chunk_size_mb' => 2,
            'retention_days_conversations' => 180,
            'retention_days_uploads' => 7,
            'allow_mock_test_adapter' => true,
            'hacos_bridge_enabled' => false,
            'hacos_bridge_require_approval' => true,
            'hacos_browser_bridge_enabled' => false,
            'default_deploy_target' => 'staging',
        ];
        try {
            $row = $db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "private_ai_studio_settings" LIMIT 1');
            if ($row && !empty($row['setting_value'])) {
                $decoded = json_decode((string)$row['setting_value'], true);
                if (is_array($decoded)) {
                    return array_merge($defaults, $decoded);
                }
            }
        } catch (Throwable) {
        }
        return $defaults;
    }

    /**
     * @param array<string, mixed> $patch
     * @return array<string, mixed>
     */
    public static function updateSettings(Database $db, string $actorId, array $patch, ?Request $request = null): array
    {
        $before = self::getSettings($db);
        $rawQuota = isset($patch['storage_quota_mb']) ? (int)$patch['storage_quota_mb'] : (int)$before['storage_quota_mb'];
        $next = [
            'private_local_models_only' => isset($patch['private_local_models_only']) ? (bool)$patch['private_local_models_only'] : $before['private_local_models_only'],
            'storage_quota_mb' => $rawQuota <= 0 ? 0 : max(256, $rawQuota),
            'chunk_size_mb' => max(1, min(128, (int)($patch['chunk_size_mb'] ?? $before['chunk_size_mb']))),
            'retention_days_conversations' => max(7, min(3650, (int)($patch['retention_days_conversations'] ?? $before['retention_days_conversations']))),
            'retention_days_uploads' => max(1, min(90, (int)($patch['retention_days_uploads'] ?? $before['retention_days_uploads']))),
            'allow_mock_test_adapter' => isset($patch['allow_mock_test_adapter']) ? (bool)$patch['allow_mock_test_adapter'] : $before['allow_mock_test_adapter'],
            'hacos_bridge_enabled' => isset($patch['hacos_bridge_enabled']) ? (bool)$patch['hacos_bridge_enabled'] : (bool)$before['hacos_bridge_enabled'],
            'hacos_bridge_require_approval' => isset($patch['hacos_bridge_require_approval']) ? (bool)$patch['hacos_bridge_require_approval'] : (bool)$before['hacos_bridge_require_approval'],
            'hacos_browser_bridge_enabled' => isset($patch['hacos_browser_bridge_enabled']) ? (bool)$patch['hacos_browser_bridge_enabled'] : (bool)($before['hacos_browser_bridge_enabled'] ?? false),
            'default_deploy_target' => mb_substr(trim((string)($patch['default_deploy_target'] ?? $before['default_deploy_target'] ?? 'staging')), 0, 120),
        ];
        $json = json_encode($next, JSON_UNESCAPED_SLASHES) ?: '{}';
        $db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
             VALUES (:id, "private_ai_studio_settings", :v, "private_ai_studio", "HAMBAK Private AI Studio governance settings", NOW())
             ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
            ['id' => Security::generateUuid(), 'v' => $json, 'v2' => $json]
        );
        self::audit($db, $actorId, 'settings_updated', 'settings', 'private_ai_studio_settings', $before, $next, $request);
        return $next;
    }

    private const NODE_BEARER_CONTEXT = 'private_ai_runtime_bearer';

    public static function ensureRuntimeNodeBearerColumn(Database $db): void
    {
        try {
            $col = $db->fetchOne('SHOW COLUMNS FROM ai_runtime_nodes LIKE "outbound_bearer_encrypted"');
            if (!$col) {
                $db->execute('ALTER TABLE ai_runtime_nodes ADD COLUMN outbound_bearer_encrypted TEXT NULL AFTER credential_hint');
            }
        } catch (Throwable) {
        }
    }

    public static function encryptNodeBearer(string $plaintext): string
    {
        $clean = trim($plaintext);
        if ($clean === '') {
            return '';
        }
        if (class_exists(Encryption::class) && method_exists(Encryption::class, 'encryptSecret')) {
            return (string)Encryption::encryptSecret($clean, self::NODE_BEARER_CONTEXT);
        }
        $key = hash_hkdf('sha256', (string)(getenv('ENCRYPTION_KEY') ?: getenv('APP_KEY') ?: getenv('JWT_SECRET') ?: 'hambak_node_bearer_key'), 32, self::NODE_BEARER_CONTEXT);
        $iv = random_bytes(12);
        $tag = '';
        $ct = openssl_encrypt($clean, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag);
        return 'gcm:' . base64_encode($iv . $tag . ($ct ?: ''));
    }

    public static function decryptNodeBearer(?string $encoded): ?string
    {
        $enc = trim((string)$encoded);
        if ($enc === '') {
            return null;
        }
        if (class_exists(Encryption::class) && method_exists(Encryption::class, 'decryptSecret')) {
            try {
                $pt = Encryption::decryptSecret($enc, self::NODE_BEARER_CONTEXT);
                if ($pt !== null && $pt !== '') {
                    return $pt;
                }
            } catch (Throwable) {
            }
        }
        if (str_starts_with($enc, 'gcm:')) {
            $raw = base64_decode(substr($enc, 4), true);
            if ($raw !== false && strlen($raw) > 28) {
                $iv = substr($raw, 0, 12);
                $tag = substr($raw, 12, 16);
                $ct = substr($raw, 28);
                $key = hash_hkdf('sha256', (string)(getenv('ENCRYPTION_KEY') ?: getenv('APP_KEY') ?: getenv('JWT_SECRET') ?: 'hambak_node_bearer_key'), 32, self::NODE_BEARER_CONTEXT);
                $pt = openssl_decrypt($ct, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag);
                if ($pt !== false && $pt !== '') {
                    return $pt;
                }
            }
        }
        return null;
    }

    /**
     * Find the latest online, non-revoked real inference node (never returns mock_test or browser_webllm).
     * @return array<string, mixed>|null
     */
    public static function findOnlinePrivateInferenceNode(Database $db, bool $privateOnly = true): ?array
    {
        try {
            $pullNode = NodePullQueueService::findOnlinePullNode($db);
            if ($pullNode !== null) {
                return $pullNode;
            }
            self::ensureRuntimeNodeBearerColumn($db);
            $extFilter = $privateOnly ? 'AND COALESCE(is_external_api, 0) = 0' : '';
            $node = $db->fetchOne(
                "SELECT * FROM ai_runtime_nodes
                 WHERE status = 'online'
                   AND runtime_type IN ('llama_cpp', 'ollama', 'vllm')
                   AND endpoint_url IS NOT NULL AND endpoint_url <> ''
                   {$extFilter}
                 ORDER BY last_heartbeat_at DESC, created_at DESC
                 LIMIT 1"
            );
            return $node ?: null;
        } catch (Throwable) {
            return null;
        }
    }

    /**
     * Resolve the active runtime adapter for a node row (never exposes credential hashes or raw tokens).
     */
    public static function resolveAdapterForNode(?array $node, ?string $rawBearer = null, bool $privateOnly = true): LlmRuntimeAdapterInterface
    {
        if (!$node || ($node['status'] ?? '') === 'revoked') {
            return new DisconnectedRuntimeAdapter();
        }
        $type = (string)($node['runtime_type'] ?? '');
        if ($type === 'mock_test') {
            return new MockTestRuntimeAdapter();
        }
        if ($type === 'browser_webllm') {
            return new BrowserWebLlmRuntimeAdapter();
        }
        if ($privateOnly && !empty($node['is_external_api'])) {
            return new DisconnectedRuntimeAdapter();
        }
        $endpoint = (string)($node['endpoint_url'] ?? '');
        if ($endpoint === '' || !OpenAiCompatibleRuntimeAdapter::validateEndpointUrl($endpoint)['ok']) {
            return new DisconnectedRuntimeAdapter();
        }
        $effectiveBearer = $rawBearer;
        if (($effectiveBearer === null || $effectiveBearer === '') && !empty($node['outbound_bearer_encrypted'])) {
            $effectiveBearer = self::decryptNodeBearer((string)$node['outbound_bearer_encrypted']);
        }
        return new OpenAiCompatibleRuntimeAdapter($endpoint, $type, $effectiveBearer);
    }

    /**
     * Initiate a resumable chunked model upload session.
     * @param array<string, mixed> $payload
     * @return array<string, mixed>
     */
    public static function initUpload(Database $db, string $ownerId, array $payload, ?Request $request = null): array
    {
        $targetName = basename(trim((string)($payload['target_name'] ?? '')));
        $modelName = mb_substr(trim((string)($payload['model_name'] ?? pathinfo($targetName, PATHINFO_FILENAME))), 0, 180);
        $expectedSize = (int)($payload['expected_size_bytes'] ?? 0);
        $expectedSha = strtolower(trim((string)($payload['expected_sha256'] ?? ''))) ?: null;
        $ext = strtolower(pathinfo($targetName, PATHINFO_EXTENSION));

        if ($targetName === '' || !in_array($ext, self::ALLOWED_EXTENSIONS, true)) {
            throw new RuntimeException('Unsupported file extension. Allowed: ' . implode(', ', self::ALLOWED_EXTENSIONS));
        }
        if ($expectedSize <= 0) {
            throw new RuntimeException('expected_size_bytes must be greater than zero.');
        }

        $settings = self::getSettings($db);
        $quotaMb = (int)($settings['storage_quota_mb'] ?? 0);
        if ($quotaMb > 0) {
            $quotaBytes = $quotaMb * 1024 * 1024;
            $usedRow = $db->fetchOne('SELECT COALESCE(SUM(size_bytes), 0) AS used FROM ai_models');
            $usedBytes = (int)($usedRow['used'] ?? 0);
            if (($usedBytes + $expectedSize) > $quotaBytes) {
                throw new RuntimeException('Upload exceeds configured Private AI Studio storage quota.');
            }
        }
        $storageCheck = self::resolvePrivateStorageRoot();
        $diskFree = @disk_free_space($storageCheck['path']);
        if ($diskFree !== false && $expectedSize > $diskFree) {
            throw new RuntimeException('Insufficient free disk space on host for this model file.');
        }

        $chunkSize = max(512 * 1024, min(64 * 1024 * 1024, (int)($payload['chunk_size_bytes'] ?? ($settings['chunk_size_mb'] * 1024 * 1024))));
        $chunkCount = (int)ceil($expectedSize / $chunkSize);
        $uploadId = 'upl_' . bin2hex(random_bytes(8));
        $storageKey = 'mdl_' . bin2hex(random_bytes(12)) . '.' . $ext;
        $format = in_array($ext, self::ALLOWED_FORMATS, true) ? $ext : strtolower((string)($payload['format'] ?? 'gguf'));
        if (!in_array($format, self::ALLOWED_FORMATS, true)) {
            $format = 'gguf';
        }

        $storage = self::resolvePrivateStorageRoot();
        $tmpDir = $storage['path'] . '/.chunks/' . $uploadId;
        @mkdir($tmpDir, 0750, true);

        $db->execute(
            'INSERT INTO ai_upload_sessions
             (id, owner_user_id, target_name, model_name, format, expected_size_bytes, uploaded_bytes,
              chunk_size_bytes, chunk_count, received_chunks_json, expected_sha256, storage_key, status, expires_at)
             VALUES (:id, :oid, :tn, :mn, :fmt, :es, 0, :cs, :cc, "[]", :sha, :sk, "initiated", DATE_ADD(NOW(), INTERVAL 24 HOUR))',
            [
                'id' => $uploadId, 'oid' => $ownerId, 'tn' => $targetName, 'mn' => $modelName,
                'fmt' => $format, 'es' => $expectedSize, 'cs' => $chunkSize, 'cc' => $chunkCount,
                'sha' => $expectedSha, 'sk' => $storageKey,
            ]
        );
        self::audit($db, $ownerId, 'upload_initiated', 'upload_session', $uploadId, null, [
            'model_name' => $modelName,
            'size_bytes' => $expectedSize,
            'format' => $format,
            'chunk_size_bytes' => $chunkSize,
            'chunk_count' => $chunkCount,
        ], $request);
        return $db->fetchOne('SELECT * FROM ai_upload_sessions WHERE id = :id', ['id' => $uploadId]) ?: [];
    }

    /**
     * List incomplete/resumable upload sessions with live disk verification.
     * @return array<int, array<string, mixed>>
     */
    public static function listUploadSessions(Database $db, string $ownerId): array
    {
        $rows = $db->fetchAll(
            "SELECT id, owner_user_id, target_name, model_name, format, expected_size_bytes, uploaded_bytes,
                    chunk_size_bytes, chunk_count, received_chunks_json, status, error_message, expires_at, created_at, updated_at
             FROM ai_upload_sessions
             WHERE owner_user_id = :oid AND status IN ('initiated', 'uploading', 'failed')
             ORDER BY updated_at DESC LIMIT 20",
            ['oid' => $ownerId]
        );
        $storage = self::resolvePrivateStorageRoot();
        $baseDir = realpath($storage['path']) ?: $storage['path'];
        $result = [];
        foreach ($rows as $row) {
            $chunkDir = $baseDir . '/.chunks/' . basename((string)$row['id']);
            $received = [];
            $bytes = 0;
            if (is_dir($chunkDir)) {
                $decoded = json_decode((string)($row['received_chunks_json'] ?? '[]'), true) ?: [];
                foreach ($decoded as $idx) {
                    $i = (int)$idx;
                    $fp = $chunkDir . '/part_' . sprintf('%06d', $i);
                    if (is_file($fp)) {
                        $received[] = $i;
                        $bytes += (int)@filesize($fp);
                    }
                }
                sort($received);
            }
            $row['received_chunks'] = $received;
            $row['received_count'] = count($received);
            $row['uploaded_bytes'] = $bytes;
            $row['expected_size_bytes'] = (int)$row['expected_size_bytes'];
            $row['chunk_size_bytes'] = (int)$row['chunk_size_bytes'];
            $row['chunk_count'] = (int)$row['chunk_count'];
            $row['percent'] = $row['chunk_count'] > 0
                ? min(99, (int)round((count($received) / $row['chunk_count']) * 100))
                : 0;
            unset($row['received_chunks_json']);
            $result[] = $row;
        }
        return $result;
    }

    /**
     * Cancel an active upload session and remove its temporary chunk files safely.
     */
    public static function cancelUpload(Database $db, string $ownerId, string $uploadId, ?Request $request = null): bool
    {
        $session = $db->fetchOne(
            'SELECT * FROM ai_upload_sessions WHERE id = :id AND owner_user_id = :oid LIMIT 1',
            ['id' => $uploadId, 'oid' => $ownerId]
        );
        if (!$session || $session['status'] === 'completed') {
            return false;
        }
        $storage = self::resolvePrivateStorageRoot();
        $baseDir = realpath($storage['path']) ?: $storage['path'];
        $chunkDir = $baseDir . '/.chunks/' . basename($uploadId);
        if (is_dir($chunkDir)) {
            foreach (glob($chunkDir . '/*') ?: [] as $pf) {
                if (is_file($pf)) {
                    @unlink($pf);
                }
            }
            foreach (glob($chunkDir . '/.*') ?: [] as $hf) {
                if (is_file($hf)) {
                    @unlink($hf);
                }
            }
            @rmdir($chunkDir);
        }
        $db->execute(
            'UPDATE ai_upload_sessions SET status = "cancelled", uploaded_bytes = 0, received_chunks_json = "[]" WHERE id = :id',
            ['id' => $uploadId]
        );
        self::audit($db, $ownerId, 'upload_cancelled', 'upload_session', $uploadId, ['status' => $session['status']], ['status' => 'cancelled'], $request);
        return true;
    }

    /**
     * Stream a single chunk directly to private storage (low RAM, atomic rename, flock-safe for parallel uploads, O(1) progress tracking).
     * @param resource $inputStream
     * @return array<string, mixed>
     */
    public static function putUploadChunkStream(Database $db, string $ownerId, string $uploadId, int $chunkNo, $inputStream): array
    {
        $t0 = microtime(true);
        $session = $db->fetchOne(
            'SELECT id, owner_user_id, chunk_size_bytes, chunk_count, expected_size_bytes, status
             FROM ai_upload_sessions WHERE id = :id LIMIT 1',
            ['id' => $uploadId]
        );
        if (!$session || (string)$session['owner_user_id'] !== $ownerId || in_array($session['status'], ['completed', 'cancelled', 'expired'], true)) {
            throw new RuntimeException('Upload session is not active.');
        }
        $chunkCount = (int)$session['chunk_count'];
        $maxChunkBytes = (int)$session['chunk_size_bytes'] + 1024;
        if ($chunkNo < 0 || $chunkNo >= $chunkCount) {
            throw new RuntimeException('Invalid chunk index.');
        }
        $storage = self::resolvePrivateStorageRoot();
        $baseDir = realpath($storage['path']) ?: $storage['path'];
        $chunkDir = $baseDir . '/.chunks/' . basename($uploadId);
        if (!is_dir($chunkDir)) {
            @mkdir($chunkDir, 0750, true);
        }

        $chunkFile = $chunkDir . '/part_' . sprintf('%06d', $chunkNo);
        $tmpFile = $chunkFile . '.' . bin2hex(random_bytes(4)) . '.tmp';
        $out = @fopen($tmpFile, 'wb');
        if ($out === false) {
            throw new RuntimeException('Unable to write chunk file to private storage.');
        }
        $writtenBytes = 0;
        while (!feof($inputStream)) {
            $buf = fread($inputStream, 1024 * 1024);
            if ($buf === false) {
                fclose($out);
                @unlink($tmpFile);
                throw new RuntimeException('Failed reading uploaded chunk stream.');
            }
            if ($buf === '') {
                break;
            }
            $writtenBytes += strlen($buf);
            if ($writtenBytes > $maxChunkBytes) {
                fclose($out);
                @unlink($tmpFile);
                throw new RuntimeException('Chunk exceeds session chunk_size_bytes limit.');
            }
            if (fwrite($out, $buf) === false) {
                fclose($out);
                @unlink($tmpFile);
                throw new RuntimeException('Disk write failed while saving chunk.');
            }
        }
        fclose($out);
        if ($writtenBytes <= 0) {
            @unlink($tmpFile);
            throw new RuntimeException('Received empty chunk (0 bytes). Please retry.');
        }

        // Advisory file lock guarantees parallel chunk workers never lose chunk indices
        $lockPath = $chunkDir . '/.state.lock';
        $lockFp = @fopen($lockPath, 'c+');
        if ($lockFp !== false) {
            flock($lockFp, LOCK_EX);
        }
        try {
            $prevBytes = is_file($chunkFile) ? (int)@filesize($chunkFile) : 0;
            if (!@rename($tmpFile, $chunkFile)) {
                @unlink($tmpFile);
                throw new RuntimeException('Failed to finalize chunk file on disk.');
            }
            $fresh = $db->fetchOne(
                'SELECT received_chunks_json, uploaded_bytes FROM ai_upload_sessions WHERE id = :id LIMIT 1',
                ['id' => $uploadId]
            );
            $received = json_decode((string)($fresh['received_chunks_json'] ?? '[]'), true) ?: [];
            $receivedMap = [];
            foreach ($received as $idx) {
                $receivedMap[(int)$idx] = true;
            }
            $isNew = !isset($receivedMap[$chunkNo]);
            $receivedMap[$chunkNo] = true;
            $nextReceived = array_keys($receivedMap);
            sort($nextReceived);
            $prevTotal = max(0, (int)($fresh['uploaded_bytes'] ?? 0));
            $uploadedBytes = $isNew
                ? ($prevTotal + $writtenBytes)
                : max(0, $prevTotal - $prevBytes + $writtenBytes);

            $db->execute(
                'UPDATE ai_upload_sessions SET received_chunks_json = :rc, uploaded_bytes = :ub, status = "uploading", updated_at = NOW() WHERE id = :id',
                ['rc' => json_encode($nextReceived), 'ub' => $uploadedBytes, 'id' => $uploadId]
            );
        } finally {
            if ($lockFp !== false) {
                flock($lockFp, LOCK_UN);
                fclose($lockFp);
            }
        }

        return [
            'upload_id' => $uploadId,
            'chunk_no' => $chunkNo,
            'chunk_bytes' => $writtenBytes,
            'received_chunks' => count($nextReceived),
            'chunk_count' => $chunkCount,
            'uploaded_bytes' => $uploadedBytes,
            'server_write_ms' => round((microtime(true) - $t0) * 1000, 1),
        ];
    }

    /**
     * Backwards-compatible wrapper accepting a raw binary string.
     * @return array<string, mixed>
     */
    public static function putUploadChunk(Database $db, string $ownerId, string $uploadId, int $chunkNo, string $binaryData): array
    {
        $stream = fopen('php://temp', 'r+b');
        if ($stream === false) {
            throw new RuntimeException('Unable to allocate temporary chunk buffer.');
        }
        fwrite($stream, $binaryData);
        rewind($stream);
        try {
            return self::putUploadChunkStream($db, $ownerId, $uploadId, $chunkNo, $stream);
        } finally {
            fclose($stream);
        }
    }

    /**
     * Assemble verified chunks into private storage and register model as stored/validated (NEVER running).
     * @param array<string, mixed> $metadata
     * @return array<string, mixed>
     */
    public static function completeUpload(Database $db, string $ownerId, string $uploadId, ?Request $request = null, array $metadata = []): array
    {
        @set_time_limit(0);
        @ignore_user_abort(true);

        $session = $db->fetchOne(
            'SELECT * FROM ai_upload_sessions WHERE id = :id AND owner_user_id = :oid LIMIT 1',
            ['id' => $uploadId, 'oid' => $ownerId]
        );
        if (!$session || $session['status'] === 'completed') {
            throw new RuntimeException('Upload session not found or already completed.');
        }
        $received = json_decode((string)($session['received_chunks_json'] ?? '[]'), true) ?: [];
        if (count($received) < (int)$session['chunk_count']) {
            throw new RuntimeException('Missing chunks. Resume upload before completing.');
        }

        $storage = self::resolvePrivateStorageRoot();
        $baseDir = realpath($storage['path']) ?: $storage['path'];
        $chunkDir = $baseDir . '/.chunks/' . basename($uploadId);
        $finalPath = $baseDir . '/' . basename((string)$session['storage_key']);
        $out = fopen($finalPath, 'wb');
        if ($out === false) {
            throw new RuntimeException('Failed to open private storage destination.');
        }
        $hashCtx = hash_init('sha256');
        $totalBytes = 0;
        for ($i = 0; $i < (int)$session['chunk_count']; $i++) {
            $part = $chunkDir . '/part_' . sprintf('%06d', $i);
            if (!is_file($part)) {
                fclose($out);
                @unlink($finalPath);
                throw new RuntimeException("Chunk {$i} missing during assembly.");
            }
            $in = fopen($part, 'rb');
            if ($in === false) {
                fclose($out);
                @unlink($finalPath);
                throw new RuntimeException("Unable to read chunk {$i} during assembly.");
            }
            while (!feof($in)) {
                $buf = fread($in, 16 * 1024 * 1024);
                if ($buf === false || $buf === '') {
                    break;
                }
                fwrite($out, $buf);
                hash_update($hashCtx, $buf);
                $totalBytes += strlen($buf);
            }
            fclose($in);
        }
        fclose($out);
        $actualSha = hash_final($hashCtx);

        if (!empty($session['expected_sha256']) && !hash_equals(strtolower((string)$session['expected_sha256']), $actualSha)) {
            @unlink($finalPath);
            $db->execute('UPDATE ai_upload_sessions SET status = "failed", error_message = "SHA-256 mismatch" WHERE id = :id', ['id' => $uploadId]);
            throw new RuntimeException('Checksum mismatch: assembled file does not match expected SHA-256.');
        }

        // Clean temporary chunk files & lock file
        foreach (glob($chunkDir . '/*') ?: [] as $pf) {
            if (is_file($pf)) {
                @unlink($pf);
            }
        }
        foreach (glob($chunkDir . '/.*') ?: [] as $hf) {
            if (is_file($hf)) {
                @unlink($hf);
            }
        }
        @rmdir($chunkDir);

        $arch = mb_substr(trim((string)($metadata['architecture'] ?? '')), 0, 120) ?: null;
        $paramCount = mb_substr(trim((string)($metadata['parameter_count'] ?? '')), 0, 64) ?: null;
        $quant = mb_substr(trim((string)($metadata['quantization'] ?? '')), 0, 48) ?: null;
        $ctxLen = isset($metadata['context_length']) ? max(256, min(1048576, (int)$metadata['context_length'])) : 4096;
        $licence = mb_substr(trim((string)($metadata['licence'] ?? '')), 0, 120) ?: null;

        $dup = $db->fetchOne('SELECT id, name FROM ai_models WHERE checksum_sha256 = :sha LIMIT 1', ['sha' => $actualSha]);
        $modelId = 'mdl_' . bin2hex(random_bytes(8));
        $db->execute(
            'INSERT INTO ai_models
             (id, name, format, architecture, parameter_count, quantization, context_length, licence, checksum_sha256, storage_key, size_bytes, file_count, upload_owner_id, status, validation_notes)
             VALUES (:id, :name, :fmt, :arch, :pc, :q, :ctx, :lic, :sha, :sk, :sz, 1, :oid, "integrity_checked", :notes)',
            [
                'id' => $modelId,
                'name' => (string)$session['model_name'],
                'fmt' => (string)$session['format'],
                'arch' => $arch,
                'pc' => $paramCount,
                'q' => $quant,
                'ctx' => $ctxLen,
                'lic' => $licence,
                'sha' => $actualSha,
                'sk' => (string)$session['storage_key'],
                'sz' => $totalBytes,
                'oid' => $ownerId,
                'notes' => $dup ? "Integrity verified. Duplicate checksum matches existing model {$dup['name']} ({$dup['id']})." : 'Integrity verified via SHA-256. Stored safely; NOT running until loaded by a compatible runtime node.',
            ]
        );
        $db->execute(
            'INSERT INTO ai_model_files (id, model_id, relative_name, size_bytes, checksum_sha256, storage_key, detected_type)
             VALUES (:id, :mid, :rn, :sz, :sha, :sk, :dt)',
            [
                'id' => 'mlf_' . bin2hex(random_bytes(8)),
                'mid' => $modelId,
                'rn' => (string)$session['target_name'],
                'sz' => $totalBytes,
                'sha' => $actualSha,
                'sk' => (string)$session['storage_key'],
                'dt' => (string)$session['format'],
            ]
        );
        $db->execute('UPDATE ai_upload_sessions SET status = "completed", uploaded_bytes = :ub WHERE id = :id', ['ub' => $totalBytes, 'id' => $uploadId]);
        self::audit($db, $ownerId, 'upload_completed', 'model', $modelId, null, ['checksum_sha256' => $actualSha, 'size_bytes' => $totalBytes], $request);
        return $db->fetchOne('SELECT * FROM ai_models WHERE id = :id', ['id' => $modelId]) ?: [];
    }

    /**
     * Controlled read-only file listing/reading strictly confined to allowlisted project roots.
     * @return array<string, mixed>
     */
    public static function readProjectFile(string $relativePath): array
    {
        $clean = ltrim(str_replace('\\', '/', trim($relativePath)), '/');
        if ($clean === '' || str_contains($clean, '..') || str_contains($clean, "\0")) {
            throw new RuntimeException('Invalid path.');
        }
        $lower = strtolower($clean);
        foreach (self::FORBIDDEN_PATH_FRAGMENTS as $blocked) {
            if (str_contains($lower, $blocked)) {
                throw new RuntimeException('Access to secret, credential, upload, or restricted files is forbidden.');
            }
        }
        $allowed = false;
        foreach (self::ALLOWLISTED_PROJECT_ROOTS as $rootPrefix) {
            if (str_starts_with($clean, $rootPrefix . '/') || $clean === $rootPrefix) {
                $allowed = true;
                break;
            }
        }
        if (!$allowed) {
            throw new RuntimeException('Path is outside allowlisted HAMBAK project roots.');
        }
        $projectRoot = dirname(__DIR__, 3);
        $full = realpath($projectRoot . '/' . $clean);
        $realBase = realpath($projectRoot);
        if (!$full || !$realBase || !str_starts_with($full, $realBase . DIRECTORY_SEPARATOR) || !is_file($full)) {
            throw new RuntimeException('File not found.');
        }
        $size = (int)filesize($full);
        if ($size > 512 * 1024) {
            throw new RuntimeException('File exceeds 512 KB read-only preview limit.');
        }
        return [
            'path' => $clean,
            'size_bytes' => $size,
            'content' => (string)file_get_contents($full),
            'read_only' => true,
        ];
    }

    /**
     * Generate a clean unified diff proposal without modifying any live production file.
     */
    public static function buildUnifiedDiff(string $path, string $original, string $proposed): string
    {
        $origLines = explode("\n", $original);
        $propLines = explode("\n", $proposed);
        $diff = ["--- a/{$path}", "+++ b/{$path}", "@@ -1," . count($origLines) . " +1," . count($propLines) . " @@"];
        $max = max(count($origLines), count($propLines));
        for ($i = 0; $i < $max; $i++) {
            $a = $origLines[$i] ?? null;
            $b = $propLines[$i] ?? null;
            if ($a === $b) {
                $diff[] = ' ' . $a;
            } else {
                if ($a !== null) {
                    $diff[] = '-' . $a;
                }
                if ($b !== null) {
                    $diff[] = '+' . $b;
                }
            }
        }
        return implode("\n", $diff);
    }

    /**
     * Classify an environment variable key name into a safe category without inspecting its secret value.
     */
    public static function classifyEnvKey(string $key): string
    {
        $u = strtoupper($key);
        if (str_starts_with($u, 'CPANEL_') || str_starts_with($u, 'WHMS_')) {
            return 'cPanel / Hosting';
        }
        if (str_starts_with($u, 'FTP_') || str_starts_with($u, 'SFTP_')) {
            return 'FTP / SFTP';
        }
        if (str_contains($u, 'PAYSTACK') || str_contains($u, 'FLUTTERWAVE') || str_contains($u, 'MONNIFY') || str_contains($u, 'PAYMENT')) {
            return 'Payment';
        }
        if (str_contains($u, 'NIN') || str_contains($u, 'BVN') || str_contains($u, 'KYC') || str_contains($u, 'PREMBLY') || str_contains($u, 'DOJAH')) {
            return 'Identity / KYC';
        }
        if (str_contains($u, 'SMTP') || str_contains($u, 'MAIL_') || str_contains($u, 'EMAIL')) {
            return 'Email / SMTP';
        }
        if (str_contains($u, 'VTU') || str_contains($u, 'SMS') || str_contains($u, 'TERMII') || str_contains($u, 'TELECOM')) {
            return 'Telecom / SMS';
        }
        if (str_starts_with($u, 'DB_') || str_contains($u, 'DATABASE')) {
            return 'Database';
        }
        if (str_contains($u, 'OPENAI') || str_contains($u, 'RUNWARE') || str_contains($u, 'GEMINI') || str_contains($u, 'LLM') || str_contains($u, 'AI_')) {
            return 'AI / Runtime';
        }
        if (str_contains($u, 'JWT') || str_contains($u, 'SECRET') || str_contains($u, 'KEY') || str_contains($u, 'TOKEN') || str_contains($u, 'AUTH')) {
            return 'Security / Auth';
        }
        return 'General';
    }

    /**
     * Safe .env variable inventory: returns ONLY variable names, categories, and configured status.
     * Raw secret values are NEVER returned to the browser, chat model, or audit logs.
     * @return array{keys: array<int, array<string, mixed>>, deploy_readiness: array<string, mixed>}
     */
    public static function getEnvKeyInventory(): array
    {
        $apiRoot = defined('HAMBAKTECH_ROOT') ? rtrim(HAMBAKTECH_ROOT, '/') : dirname(__DIR__, 2);
        $projectRoot = dirname(__DIR__, 3);
        $envFiles = array_values(array_unique([
            $apiRoot . '/.env',
            dirname($apiRoot) . '/.env',
            $projectRoot . '/.env',
            $projectRoot . '/backend/.env',
        ]));
        $exampleFiles = array_values(array_unique([
            $apiRoot . '/.env.example',
            dirname($apiRoot) . '/.env.example',
            $projectRoot . '/.env.example',
            $projectRoot . '/backend/.env.example',
        ]));
        $found = [];

        $parseFileKeys = static function (string $file, string $source) use (&$found): void {
            if (!is_file($file) || !is_readable($file)) {
                return;
            }
            $lines = @file($file, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
            foreach ($lines as $line) {
                $trimmed = ltrim($line);
                if ($trimmed === '' || str_starts_with($trimmed, '#')) {
                    continue;
                }
                if (preg_match('/^([A-Z0-9_]+)\s*=\s*(.*)$/i', $trimmed, $m)) {
                    $key = strtoupper($m[1]);
                    $hasValue = trim($m[2], " \t\n\r\0\x0B\"'") !== '';
                    if (!isset($found[$key])) {
                        $found[$key] = [
                            'key' => $key,
                            'category' => self::classifyEnvKey($key),
                            'configured' => $hasValue,
                            'source' => $source,
                        ];
                    } elseif ($hasValue) {
                        $found[$key]['configured'] = true;
                        $found[$key]['source'] = $source;
                    }
                }
            }
        };

        foreach ($exampleFiles as $ef) {
            $parseFileKeys($ef, 'env_example');
        }
        foreach ($envFiles as $ef) {
            $parseFileKeys($ef, 'env_file');
        }
        foreach (self::CPANEL_FTP_KEYS as $ck) {
            $val = getenv($ck);
            if ($val !== false && trim((string)$val) !== '') {
                $found[$ck] = [
                    'key' => $ck,
                    'category' => self::classifyEnvKey($ck),
                    'configured' => true,
                    'source' => 'runtime_env',
                ];
            } elseif (!isset($found[$ck])) {
                $found[$ck] = [
                    'key' => $ck,
                    'category' => self::classifyEnvKey($ck),
                    'configured' => false,
                    'source' => 'missing',
                ];
            }
        }
        ksort($found);

        $cpanelReady = !empty($found['CPANEL_HOST']['configured'])
            && !empty($found['CPANEL_USER']['configured'])
            && !empty($found['CPANEL_API_TOKEN']['configured']);
        $ftpReady = !empty($found['FTP_HOST']['configured'])
            && !empty($found['FTP_USER']['configured'])
            && !empty($found['FTP_PASSWORD']['configured']);
        $sftpReady = !empty($found['SFTP_HOST']['configured'])
            && !empty($found['SFTP_USER']['configured']);

        $missingDeployKeys = [];
        if (!$cpanelReady) {
            foreach (['CPANEL_HOST', 'CPANEL_USER', 'CPANEL_API_TOKEN'] as $k) {
                if (empty($found[$k]['configured'])) {
                    $missingDeployKeys[] = $k;
                }
            }
        }
        if (!$ftpReady) {
            foreach (['FTP_HOST', 'FTP_USER', 'FTP_PASSWORD'] as $k) {
                if (empty($found[$k]['configured'])) {
                    $missingDeployKeys[] = $k;
                }
            }
        }

        return [
            'keys' => array_values($found),
            'deploy_readiness' => [
                'cpanel_api_configured' => $cpanelReady,
                'ftp_configured' => $ftpReady,
                'sftp_configured' => $sftpReady,
                'any_method_ready' => $cpanelReady || $ftpReady || $sftpReady,
                'missing_keys' => array_values(array_unique($missingDeployKeys)),
                'secret_values_exposed' => false,
            ],
        ];
    }

    /**
     * Stage a proposed file edit inside the isolated studio workspace without touching live files.
     * @return array<string, mixed>
     */
    public static function stageWorkspaceFile(string $relativePath, string $content): array
    {
        $clean = ltrim(str_replace('\\', '/', trim($relativePath)), '/');
        if ($clean === '' || str_contains($clean, '..') || str_contains($clean, "\0")) {
            throw new RuntimeException('Invalid workspace path.');
        }
        $lower = strtolower($clean);
        foreach (self::FORBIDDEN_PATH_FRAGMENTS as $blocked) {
            if (str_contains($lower, $blocked)) {
                throw new RuntimeException('Staging secret, credential, or restricted paths is forbidden.');
            }
        }
        $allowed = false;
        foreach (self::ALLOWLISTED_PROJECT_ROOTS as $rootPrefix) {
            if (str_starts_with($clean, $rootPrefix . '/') || $clean === $rootPrefix) {
                $allowed = true;
                break;
            }
        }
        if (!$allowed) {
            throw new RuntimeException('Path is outside allowlisted HAMBAK project roots.');
        }
        $apiRoot = defined('HAMBAKTECH_ROOT') ? rtrim(HAMBAKTECH_ROOT, '/') : dirname(__DIR__, 2);
        $stageRoot = $apiRoot . '/storage/ai_studio_workspace';
        $dest = $stageRoot . '/' . $clean;
        $dir = dirname($dest);
        if (!is_dir($dir)) {
            @mkdir($dir, 0750, true);
        }
        file_put_contents($dest, $content);
        return [
            'path' => $clean,
            'size_bytes' => strlen($content),
            'staged_at' => gmdate('c'),
            'sha256' => hash('sha256', $content),
            'live_file_modified' => false,
        ];
    }

    /**
     * List files inside the isolated Studio staging workspace (no live files exposed).
     * @return array<int, array<string, mixed>>
     */
    public static function listStagedWorkspaceFiles(): array
    {
        $apiRoot = defined('HAMBAKTECH_ROOT') ? rtrim(HAMBAKTECH_ROOT, '/') : dirname(__DIR__, 2);
        $stageRoot = $apiRoot . '/storage/ai_studio_workspace';
        if (!is_dir($stageRoot)) {
            return [];
        }
        $files = [];
        $it = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($stageRoot, \FilesystemIterator::SKIP_DOTS)
        );
        $realBase = realpath($stageRoot) ?: $stageRoot;
        foreach ($it as $fi) {
            /** @var \SplFileInfo $fi */
            if (!$fi->isFile()) {
                continue;
            }
            $real = $fi->getRealPath() ?: $fi->getPathname();
            $rel = ltrim(str_replace('\\', '/', substr($real, strlen($realBase))), '/');
            $files[] = [
                'path' => $rel,
                'size_bytes' => (int)$fi->getSize(),
                'staged_at' => gmdate('c', (int)$fi->getMTime()),
                'live_file_modified' => false,
            ];
            if (count($files) >= 200) {
                break;
            }
        }
        usort($files, static fn(array $a, array $b): int => strcmp((string)$b['staged_at'], (string)$a['staged_at']));
        return $files;
    }

    /**
     * Controlled read-only directory listing strictly confined to allowlisted project roots.
     * @return array{dir: string, entries: array<int, array<string, mixed>>}
     */
    public static function listProjectFiles(string $dir = ''): array
    {
        $clean = trim(str_replace('\\', '/', $dir), '/');
        if ($clean === '') {
            $roots = [];
            $apiRoot = defined('HAMBAKTECH_ROOT') ? rtrim(HAMBAKTECH_ROOT, '/') : dirname(__DIR__, 2);
            $parentRoot = dirname($apiRoot);
            foreach (self::ALLOWLISTED_PROJECT_ROOTS as $rp) {
                $candidateA = $parentRoot . '/' . $rp;
                $candidateB = $apiRoot . '/' . preg_replace('#^(api|backend)/#', '', $rp);
                if (is_dir($candidateA) || is_dir($candidateB)) {
                    $roots[] = ['name' => $rp, 'path' => $rp, 'type' => 'dir', 'size_bytes' => 0];
                }
            }
            return ['dir' => '', 'entries' => $roots];
        }
        if (str_contains($clean, '..') || str_contains($clean, "\0")) {
            throw new RuntimeException('Invalid directory path.');
        }
        $lower = strtolower($clean);
        foreach (self::FORBIDDEN_PATH_FRAGMENTS as $blocked) {
            if (str_contains($lower, $blocked)) {
                throw new RuntimeException('Access to restricted directories is forbidden.');
            }
        }
        $allowed = false;
        foreach (self::ALLOWLISTED_PROJECT_ROOTS as $rootPrefix) {
            if ($clean === $rootPrefix || str_starts_with($clean, $rootPrefix . '/')) {
                $allowed = true;
                break;
            }
        }
        if (!$allowed) {
            throw new RuntimeException('Directory is outside allowlisted HAMBAK project roots.');
        }
        $apiRoot = defined('HAMBAKTECH_ROOT') ? rtrim(HAMBAKTECH_ROOT, '/') : dirname(__DIR__, 2);
        $parentRoot = dirname($apiRoot);
        $targetDir = $parentRoot . '/' . $clean;
        if (!is_dir($targetDir)) {
            $alt = $apiRoot . '/' . preg_replace('#^(api|backend)/#', '', $clean);
            if (is_dir($alt)) {
                $targetDir = $alt;
            }
        }
        if (!is_dir($targetDir)) {
            return ['dir' => $clean, 'entries' => []];
        }
        $entries = [];
        foreach (@scandir($targetDir) ?: [] as $item) {
            if ($item === '.' || $item === '..' || str_starts_with($item, '.')) {
                continue;
            }
            $rel = $clean . '/' . $item;
            $relLower = strtolower($rel);
            $skip = false;
            foreach (self::FORBIDDEN_PATH_FRAGMENTS as $blocked) {
                if (str_contains($relLower, $blocked)) {
                    $skip = true;
                    break;
                }
            }
            if ($skip) {
                continue;
            }
            $full = $targetDir . '/' . $item;
            $isDir = is_dir($full);
            $entries[] = [
                'name' => $item,
                'path' => $rel,
                'type' => $isDir ? 'dir' : 'file',
                'size_bytes' => $isDir ? 0 : (int)@filesize($full),
            ];
            if (count($entries) >= 200) {
                break;
            }
        }
        usort($entries, static function (array $a, array $b): int {
            if ($a['type'] !== $b['type']) {
                return $a['type'] === 'dir' ? -1 : 1;
            }
            return strcasecmp((string)$a['name'], (string)$b['name']);
        });
        return ['dir' => $clean, 'entries' => $entries];
    }

    /**
     * Strict SSRF validation for live HTTPS/HTTP model download URLs.
     * Blocks loopback, RFC1918 private networks, link-local, reserved IPs, and cloud metadata endpoints.
     * @return array{ok: bool, parts?: array<string, mixed>, error?: string}
     */
    public static function isSafePublicDownloadUrl(string $rawUrl): array
    {
        $parts = @parse_url(trim($rawUrl));
        if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
            return ['ok' => false, 'error' => 'Invalid URL format.'];
        }
        $scheme = strtolower((string)$parts['scheme']);
        if (!in_array($scheme, ['http', 'https'], true)) {
            return ['ok' => false, 'error' => 'Only http:// and https:// URLs are allowed.'];
        }
        $host = strtolower(trim((string)$parts['host'], '[]'));
        if (in_array($host, ['localhost', 'metadata.google.internal', 'metadata.internal', '0.0.0.0', '::1'], true)
            || str_ends_with($host, '.local')
            || str_ends_with($host, '.internal')
        ) {
            return ['ok' => false, 'error' => 'Private, loopback, and cloud metadata addresses are blocked for security.'];
        }
        if (filter_var($host, FILTER_VALIDATE_IP)) {
            if (!filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
                return ['ok' => false, 'error' => 'Private or reserved IP addresses are blocked for security.'];
            }
            return ['ok' => true, 'parts' => $parts];
        }
        $ips = @gethostbynamel($host);
        if (is_array($ips) && count($ips) > 0) {
            foreach ($ips as $ip) {
                if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
                    return ['ok' => false, 'error' => 'Host resolves to a private or reserved IP address.'];
                }
            }
        }
        return ['ok' => true, 'parts' => $parts];
    }

    /**
     * Resolve download jobs ledger directory outside webroot.
     */
    public static function getDownloadsDir(): string
    {
        $storage = self::resolvePrivateStorageRoot();
        $dir = rtrim($storage['path'], '/') . '/.downloads';
        if (!is_dir($dir)) {
            @mkdir($dir, 0750, true);
        }
        return $dir;
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function loadDownloadJobs(): array
    {
        $file = self::getDownloadsDir() . '/jobs.json';
        if (!is_file($file)) {
            return [];
        }
        $fp = @fopen($file, 'rb');
        if (!$fp) {
            return [];
        }
        @flock($fp, LOCK_SH);
        $raw = stream_get_contents($fp) ?: '[]';
        @flock($fp, LOCK_UN);
        fclose($fp);
        $decoded = json_decode($raw, true);
        return is_array($decoded) ? $decoded : [];
    }

    /**
     * @param array<int, array<string, mixed>> $jobs
     */
    public static function saveDownloadJobs(array $jobs): void
    {
        $file = self::getDownloadsDir() . '/jobs.json';
        $tmp = $file . '.tmp.' . bin2hex(random_bytes(4));
        $payload = json_encode(array_slice(array_values($jobs), 0, 50), JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
        if ($payload !== false && @file_put_contents($tmp, $payload, LOCK_EX) !== false) {
            @rename($tmp, $file);
        }
    }

    /**
     * @param array<string, mixed> $updates
     */
    public static function patchDownloadJob(string $jobId, array $updates): void
    {
        $jobs = self::loadDownloadJobs();
        $updated = false;
        foreach ($jobs as &$job) {
            if (($job['id'] ?? '') === $jobId) {
                $job = array_merge($job, $updates, ['updated_at' => gmdate('c')]);
                $updated = true;
                break;
            }
        }
        unset($job);
        if ($updated) {
            self::saveDownloadJobs($jobs);
        }
    }

    /**
     * Safe server-side HTTPS JSON GET pinned to trusted external APIs (Hugging Face / GitHub).
     * @param array<int, string> $headers
     * @return array{ok: bool, status: int, data: mixed, error?: string}
     */
    public static function httpGetJson(string $url, array $headers = [], int $timeoutSec = 12): array
    {
        if (!function_exists('curl_init')) {
            return ['ok' => false, 'status' => 0, 'data' => null, 'error' => 'PHP cURL extension is unavailable.'];
        }
        $ch = curl_init($url);
        if ($ch === false) {
            return ['ok' => false, 'status' => 0, 'data' => null, 'error' => 'Failed to initialize HTTP request.'];
        }
        $allHeaders = array_merge(['User-Agent: HAMBAK-Private-AI-Studio/1.0'], $headers);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_TIMEOUT => $timeoutSec,
            CURLOPT_CONNECTTIMEOUT => 8,
            CURLOPT_HTTPHEADER => $allHeaders,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
        ]);
        $body = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        if ($body === false) {
            return ['ok' => false, 'status' => $status, 'data' => null, 'error' => $err ?: 'Upstream request failed.'];
        }
        $decoded = json_decode((string)$body, true);
        return ['ok' => $status >= 200 && $status < 300, 'status' => $status, 'data' => $decoded];
    }

    /**
     * Verified prebuilt MLC-WebGPU model registry matching installed @mlc-ai/web-llm@0.2.89.
     * PHP serves metadata only — downloads & inference happen directly inside the admin browser.
     * @return array<int, array<string, mixed>>
     */
    public static function getBrowserRuntimeCatalog(): array
    {
        return [
            ['model_id' => 'SmolLM2-360M-Instruct-q4f16_1-MLC', 'display_name' => 'SmolLM2 360M Instruct (Q4F16)', 'family' => 'SmolLM2', 'parameter_count' => '360M', 'quantization' => 'q4f16_1', 'prepared_format' => 'MLC-WebGPU (TVM WASM + shards)', 'approx_download_mb' => 240, 'vram_required_mb' => 376, 'recommended_ram_gb' => 2, 'low_resource_required' => true, 'required_features' => ['shader-f16'], 'purpose' => 'Fastest device verification & smoke-test model', 'is_coding_focused' => false, 'recommended_for' => 'Phones, tablets & older laptops (requires shader-f16)'],
            ['model_id' => 'SmolLM2-360M-Instruct-q4f32_1-MLC', 'display_name' => 'SmolLM2 360M Instruct (Q4F32)', 'family' => 'SmolLM2', 'parameter_count' => '360M', 'quantization' => 'q4f32_1', 'prepared_format' => 'MLC-WebGPU (TVM WASM + shards)', 'approx_download_mb' => 290, 'vram_required_mb' => 580, 'recommended_ram_gb' => 2, 'low_resource_required' => true, 'required_features' => [], 'purpose' => 'Universal WebGPU smoke-test fallback without shader-f16', 'is_coding_focused' => false, 'recommended_for' => 'Any WebGPU browser lacking shader-f16'],
            ['model_id' => 'Llama-3.2-1B-Instruct-q4f16_1-MLC', 'display_name' => 'Llama 3.2 1B Instruct (Q4F16)', 'family' => 'Llama 3.2', 'parameter_count' => '1B', 'quantization' => 'q4f16_1', 'prepared_format' => 'MLC-WebGPU (TVM WASM + shards)', 'approx_download_mb' => 720, 'vram_required_mb' => 879, 'recommended_ram_gb' => 4, 'low_resource_required' => true, 'required_features' => [], 'purpose' => 'Compact daily assistant & fast local replies', 'is_coding_focused' => false, 'recommended_for' => 'Laptops & flagship phones (4 GB+ free memory)'],
            ['model_id' => 'Llama-3.2-1B-Instruct-q4f32_1-MLC', 'display_name' => 'Llama 3.2 1B Instruct (Q4F32)', 'family' => 'Llama 3.2', 'parameter_count' => '1B', 'quantization' => 'q4f32_1', 'prepared_format' => 'MLC-WebGPU (TVM WASM + shards)', 'approx_download_mb' => 780, 'vram_required_mb' => 1129, 'recommended_ram_gb' => 4, 'low_resource_required' => true, 'required_features' => [], 'purpose' => 'Compact assistant for WebGPU adapters without f16', 'is_coding_focused' => false, 'recommended_for' => 'Desktop browsers without shader-f16'],
            ['model_id' => 'Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC', 'display_name' => 'Qwen2.5 Coder 0.5B Instruct (Q4F16)', 'family' => 'Qwen2.5 Coder', 'parameter_count' => '0.5B', 'quantization' => 'q4f16_1', 'prepared_format' => 'MLC-WebGPU (TVM WASM + shards)', 'approx_download_mb' => 420, 'vram_required_mb' => 945, 'recommended_ram_gb' => 4, 'low_resource_required' => true, 'required_features' => [], 'purpose' => 'Ultra-light coding helper & fast browser test', 'is_coding_focused' => true, 'recommended_for' => 'Entry laptops & capable mobile devices'],
            ['model_id' => 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC', 'display_name' => 'Qwen2.5 Coder 1.5B Instruct (Q4F16)', 'family' => 'Qwen2.5 Coder', 'parameter_count' => '1.5B', 'quantization' => 'q4f16_1', 'prepared_format' => 'MLC-WebGPU (TVM WASM + shards)', 'approx_download_mb' => 1050, 'vram_required_mb' => 1630, 'recommended_ram_gb' => 8, 'low_resource_required' => false, 'required_features' => [], 'purpose' => 'Practical local coding & TypeScript/PHP review', 'is_coding_focused' => true, 'recommended_for' => '8 GB+ laptops & desktops with WebGPU'],
            ['model_id' => 'gemma-2-2b-it-q4f16_1-MLC-1k', 'display_name' => 'Gemma 2 2B Instruct (Q4F16, 1K ctx)', 'family' => 'Gemma 2', 'parameter_count' => '2B', 'quantization' => 'q4f16_1', 'prepared_format' => 'MLC-WebGPU (TVM WASM + shards)', 'approx_download_mb' => 1450, 'vram_required_mb' => 1583, 'recommended_ram_gb' => 8, 'low_resource_required' => true, 'required_features' => ['shader-f16'], 'purpose' => 'Strong general reasoning in compact footprint', 'is_coding_focused' => false, 'recommended_for' => '8 GB+ laptops with shader-f16 WebGPU'],
            ['model_id' => 'Llama-3.2-3B-Instruct-q4f16_1-MLC', 'display_name' => 'Llama 3.2 3B Instruct (Q4F16)', 'family' => 'Llama 3.2', 'parameter_count' => '3B', 'quantization' => 'q4f16_1', 'prepared_format' => 'MLC-WebGPU (TVM WASM + shards)', 'approx_download_mb' => 1850, 'vram_required_mb' => 2264, 'recommended_ram_gb' => 8, 'low_resource_required' => true, 'required_features' => [], 'purpose' => 'Balanced local assistant (matches 3B tier)', 'is_coding_focused' => false, 'recommended_for' => '8–16 GB laptops & modern GPUs'],
            ['model_id' => 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC', 'display_name' => 'Qwen2.5 Coder 3B Instruct (Q4F16)', 'family' => 'Qwen2.5 Coder', 'parameter_count' => '3B', 'quantization' => 'q4f16_1', 'prepared_format' => 'MLC-WebGPU (TVM WASM + shards)', 'approx_download_mb' => 1950, 'vram_required_mb' => 2505, 'recommended_ram_gb' => 8, 'low_resource_required' => true, 'required_features' => [], 'purpose' => 'Best compact coding model for laptop WebGPU', 'is_coding_focused' => true, 'recommended_for' => '8–16 GB laptops & desktops'],
            ['model_id' => 'Phi-3.5-mini-instruct-q4f16_1-MLC-1k', 'display_name' => 'Phi 3.5 Mini Instruct (Q4F16, 1K ctx)', 'family' => 'Phi 3.5', 'parameter_count' => '3.8B', 'quantization' => 'q4f16_1', 'prepared_format' => 'MLC-WebGPU (TVM WASM + shards)', 'approx_download_mb' => 2150, 'vram_required_mb' => 2520, 'recommended_ram_gb' => 8, 'low_resource_required' => true, 'required_features' => [], 'purpose' => 'Strong analytical & code reasoning', 'is_coding_focused' => true, 'recommended_for' => '8–16 GB laptops & dedicated GPUs'],
            ['model_id' => 'Llama-3.1-8B-Instruct-q4f16_1-MLC-1k', 'display_name' => 'Llama 3.1 8B Instruct (Q4F16, 1K ctx)', 'family' => 'Llama 3.1', 'parameter_count' => '8B', 'quantization' => 'q4f16_1', 'prepared_format' => 'MLC-WebGPU (TVM WASM + shards)', 'approx_download_mb' => 4400, 'vram_required_mb' => 4598, 'recommended_ram_gb' => 16, 'low_resource_required' => false, 'required_features' => [], 'purpose' => 'High-capability 8B local target (desktop GPU)', 'is_coding_focused' => false, 'recommended_for' => '16 GB+ desktops / Apple Silicon / RTX GPUs'],
            ['model_id' => 'Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC', 'display_name' => 'Qwen2.5 Coder 7B Instruct (Q4F16)', 'family' => 'Qwen2.5 Coder', 'parameter_count' => '7B', 'quantization' => 'q4f16_1', 'prepared_format' => 'MLC-WebGPU (TVM WASM + shards)', 'approx_download_mb' => 4300, 'vram_required_mb' => 5107, 'recommended_ram_gb' => 16, 'low_resource_required' => false, 'required_features' => [], 'purpose' => 'Full 7B local software engineering (desktop GPU)', 'is_coding_focused' => true, 'recommended_for' => '16 GB+ desktops / Apple Silicon / RTX GPUs'],
        ];
    }

    /**
     * Honest preparation validator for WebLLM browser runtime.
     * NEVER marks arbitrary .gguf / .safetensors / .onnx files as browser-ready because WebLLM
     * requires MLC-compiled weights + TVM WASM model_lib.
     * @param array<string, mixed> $model
     * @return array<string, mixed>
     */
    public static function evaluateBrowserPreparation(array $model): array
    {
        $fmt = strtolower(trim((string)($model['format'] ?? 'gguf')));
        $name = (string)($model['name'] ?? 'Model');
        $lowerName = strtolower($name . ' ' . (string)($model['alias'] ?? ''));
        $storageKey = strtolower((string)($model['storage_key'] ?? ''));
        $sizeBytes = (int)($model['size_bytes'] ?? 0);
        $spec = self::parseModelSpec($model);

        $isPrebuiltMlc = false;
        $suggestedId = null;
        foreach (self::getBrowserRuntimeCatalog() as $entry) {
            if (strtolower($entry['model_id']) === strtolower((string)($model['alias'] ?? ''))) {
                $isPrebuiltMlc = true;
                $suggestedId = $entry['model_id'];
                break;
            }
        }
        if ($suggestedId === null) {
            if (str_contains($lowerName, 'smollm')) {
                $suggestedId = 'SmolLM2-360M-Instruct-q4f16_1-MLC';
            } elseif (str_contains($lowerName, 'qwen') && str_contains($lowerName, 'coder')) {
                $suggestedId = $spec['params_b'] >= 6 ? 'Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC'
                    : ($spec['params_b'] >= 2.5 ? 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC'
                    : ($spec['params_b'] >= 1.2 ? 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC' : 'Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC'));
            } elseif (str_contains($lowerName, 'llama') && ($spec['params_b'] <= 3.5 && $spec['params_b'] >= 2.2)) {
                $suggestedId = 'Llama-3.2-3B-Instruct-q4f16_1-MLC';
            } elseif (str_contains($lowerName, 'llama') && $spec['params_b'] < 2.2) {
                $suggestedId = 'Llama-3.2-1B-Instruct-q4f16_1-MLC';
            } elseif (str_contains($lowerName, 'llama') && $spec['params_b'] >= 6) {
                $suggestedId = 'Llama-3.1-8B-Instruct-q4f16_1-MLC-1k';
            } elseif (str_contains($lowerName, 'gemma')) {
                $suggestedId = 'gemma-2-2b-it-q4f16_1-MLC-1k';
            } elseif (str_contains($lowerName, 'phi')) {
                $suggestedId = 'Phi-3.5-mini-instruct-q4f16_1-MLC-1k';
            } elseif ($spec['params_b'] > 0 && $spec['params_b'] <= 0.6) {
                $suggestedId = 'SmolLM2-360M-Instruct-q4f16_1-MLC';
            } else {
                $suggestedId = 'Llama-3.2-1B-Instruct-q4f16_1-MLC';
            }
        }

        $isMlcArchive = $fmt === 'mlc' || str_contains($storageKey, 'mlc-chat-config.json');
        $browserReady = $isPrebuiltMlc || $isMlcArchive;
        $estVramMb = max(376, (int)ceil(($spec['params_b'] > 0 ? $spec['params_b'] : 1.0) * 760));
        $downloadMb = $sizeBytes > 0 ? (int)ceil($sizeBytes / (1024 * 1024)) : (int)ceil($estVramMb * 0.78);
        $recRamGb = $estVramMb >= 4000 ? 16 : ($estVramMb >= 1800 ? 8 : 4);

        $convTemplate = str_contains($lowerName, 'smollm') || str_contains($lowerName, 'qwen')
            ? 'chatml'
            : (str_contains($lowerName, 'gemma') ? 'gemma' : (str_contains($lowerName, 'phi') ? 'phi-3' : 'llama-3'));
        $slug = preg_replace('/[^a-zA-Z0-9._-]+/', '-', $name) ?: 'model';
        $conversionCmds = [];
        if (!$browserReady) {
            $conversionCmds = [
                "# Run on a workstation/GPU machine (cPanel PHP cannot run TVM/mlc_llm):",
                "pip install --pre -U -f https://mlc.ai/wheels mlc-llm-nightly mlc-ai-nightly",
                "mlc_llm convert_weight ./hf_model_dir --quantization q4f16_1 -o ./dist/{$slug}-MLC",
                "mlc_llm gen_config ./hf_model_dir --quantization q4f16_1 --conv-template {$convTemplate} -o ./dist/{$slug}-MLC",
                "mlc_llm compile ./dist/{$slug}-MLC/mlc-chat-config.json --device webgpu -o ./dist/{$slug}-MLC/model.wasm",
            ];
        }

        $status = $browserReady
            ? 'prepared'
            : (in_array($fmt, ['gguf', 'safetensors', 'onnx', 'hf'], true) ? 'requires_mlc_conversion' : 'unsupported_format');

        $summary = $browserReady
            ? "Verified MLC-WebGPU format. Ready to download and run inside a WebGPU browser."
            : "Original file is '{$fmt}' — WebLLM cannot execute arbitrary .{$fmt} files directly. Convert to MLC-WebGPU format on a workstation or load the verified prebuilt equivalent '{$suggestedId}' directly in your browser.";

        $techReason = $browserReady
            ? 'Manifest matches an official MLC / WebLLM prebuilt configuration (weight shards + compiled WASM model library).'
            : "WebLLM executes TVM/MLC-compiled WebGPU shaders + sharded params (mlc-chat-config.json, ndarray-cache.json, *.bin, model.wasm). Shared cPanel hosting lacks GPU/TVM/shell_exec so conversion cannot happen inside PHP requests.";

        return [
            'model_id' => (string)($model['id'] ?? ''),
            'model_name' => $name,
            'original_format' => strtoupper($fmt),
            'prepared_format' => $browserReady ? 'MLC-WebGPU (TVM WASM + shards)' : 'Conversion Required → MLC-WebGPU',
            'browser_ready' => $browserReady,
            'preparation_status' => $status,
            'download_size_mb' => $downloadMb,
            'required_vram_mb' => $estVramMb,
            'recommended_device_ram_gb' => $recRamGb,
            'lifecycle_state' => $browserReady ? 'prepared' : 'validated',
            'summary' => $summary,
            'technical_reason' => $techReason,
            'conversion_commands' => $conversionCmds,
            'suggested_prebuilt_model_id' => $suggestedId,
            'checked_at' => gmdate('c'),
        ];
    }

    /**
     * Redact obvious secret-like lines before exposing user-submitted HACOS prompts to a browser session.
     */
    public static function sanitizePromptForBrowserSession(string $prompt): string
    {
        $patterns = [
            '/(?:sk-|pk_live_|sk_live_|hbk_node_|ghp_|hf_)[A-Za-z0-9_\-]{12,}/i' => '[REDACTED_TOKEN]',
            '/(?:PASSWORD|SECRET|API_KEY|API_TOKEN|DB_PASS)\s*[:=]\s*\S+/i' => '[REDACTED_SECRET_ASSIGNMENT]',
            '/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/i' => '[REDACTED_PRIVATE_KEY]',
        ];
        $safe = $prompt;
        foreach ($patterns as $rx => $rep) {
            $res = @preg_replace($rx, $rep, $safe);
            if (is_string($res)) {
                $safe = $res;
            }
        }
        return mb_substr($safe, 0, 4000);
    }

    public static function audit(
        Database $db,
        ?string $actorId,
        string $action,
        ?string $targetType,
        ?string $targetId,
        ?array $before,
        ?array $after,
        ?Request $request = null
    ): void {
        try {
            $db->execute(
                'INSERT INTO ai_audit_logs (id, actor_user_id, action, target_type, target_id, before_json, after_json, ip_address)
                 VALUES (:id, :aid, :act, :tt, :tid, :bf, :af, :ip)',
                [
                    'id' => 'aia_' . bin2hex(random_bytes(8)),
                    'aid' => $actorId,
                    'act' => mb_substr($action, 0, 96),
                    'tt' => $targetType,
                    'tid' => $targetId,
                    'bf' => $before !== null ? json_encode($before, JSON_UNESCAPED_SLASHES) : null,
                    'af' => $after !== null ? json_encode($after, JSON_UNESCAPED_SLASHES) : null,
                    'ip' => $request ? mb_substr((string)($_SERVER['REMOTE_ADDR'] ?? ''), 0, 64) : null,
                ]
            );
        } catch (Throwable) {
        }
    }
}
