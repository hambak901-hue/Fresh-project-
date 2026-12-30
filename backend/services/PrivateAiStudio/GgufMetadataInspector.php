<?php
/**
 * @file GgufMetadataInspector.php
 * Pure-PHP streaming GGUF v2/v3 binary header inspector.
 * Reads ONLY metadata KV pairs using bounded fread() — never loads multi-GB weights into RAM.
 * Accurately identifies architecture, quantization/file_type, context length, tokenizer,
 * license, and multimodal vision projectors (mmproj / clip) so projectors are never mistaken
 * for standalone text LLMs.
 */

declare(strict_types=1);

namespace HambakTech\Services\PrivateAiStudio;

use HambakTech\Core\Database;
use Throwable;

final class GgufMetadataInspector
{
    private const GGUF_MAGIC = 'GGUF';
    private const MAX_KV_SCAN = 256;
    private const MAX_STRING_BYTES = 16384;
    private const MAX_ARRAY_SKIP = 131072;
    private const MAX_HEADER_BYTES = 6 * 1024 * 1024; // 6 MB safety ceiling

    private const FILE_TYPES = [
        0 => 'F32',
        1 => 'F16',
        2 => 'Q4_0',
        3 => 'Q4_1',
        7 => 'Q8_0',
        8 => 'Q8_1',
        10 => 'Q2_K',
        11 => 'Q3_K_S',
        12 => 'Q3_K_M',
        13 => 'Q3_K_L',
        14 => 'Q4_K_S',
        15 => 'Q4_K_M',
        16 => 'Q5_K_S',
        17 => 'Q5_K_M',
        18 => 'Q6_K',
        19 => 'IQ2_XXS',
        20 => 'IQ2_XS',
        21 => 'Q2_K_S',
        22 => 'IQ3_XS',
        23 => 'IQ3_XXS',
        24 => 'IQ1_S',
        25 => 'IQ4_NL',
        26 => 'IQ3_S',
        27 => 'IQ3_M',
        28 => 'IQ2_S',
        29 => 'IQ2_M',
        30 => 'IQ4_XS',
        31 => 'IQ1_M',
        32 => 'BF16',
        36 => 'Q5_0',
        37 => 'Q5_1',
        38 => 'Q4_0_4_4',
    ];

    /**
     * Inspect a local GGUF file on disk without loading tensor weights.
     * @return array<string, mixed>
     */
    public static function inspectFile(string $filePath, string $displayName = ''): array
    {
        $realPath = realpath($filePath);
        if ($realPath === false || !is_file($realPath) || !is_readable($realPath)) {
            return ['ok' => false, 'error' => 'Model file not found or unreadable on disk.'];
        }
        $fileSize = (int)@filesize($realPath);
        $fh = @fopen($realPath, 'rb');
        if ($fh === false) {
            return ['ok' => false, 'error' => 'Unable to open model file for header inspection.'];
        }

        try {
            $magic = self::readExact($fh, 4);
            if ($magic !== self::GGUF_MAGIC) {
                return [
                    'ok' => false,
                    'is_gguf' => false,
                    'error' => 'File header is not a valid GGUF binary.',
                    'file_size_bytes' => $fileSize,
                ];
            }

            $version = self::readU32($fh);
            if ($version < 2 || $version > 3) {
                return [
                    'ok' => false,
                    'is_gguf' => true,
                    'gguf_version' => $version,
                    'error' => "Unsupported GGUF header version ({$version}); expected v2 or v3.",
                    'file_size_bytes' => $fileSize,
                ];
            }

            $tensorCount = self::readU64($fh);
            $kvCount = self::readU64($fh);
            $kv = [];
            $toRead = min($kvCount, self::MAX_KV_SCAN);
            $bytesRead = 24;
            $truncated = false;

            for ($i = 0; $i < $toRead; $i++) {
                $pos = ftell($fh);
                if ($pos === false || $pos > self::MAX_HEADER_BYTES) {
                    $truncated = true;
                    break;
                }
                $key = self::readGgufString($fh, 512);
                if ($key === null) {
                    $truncated = true;
                    break;
                }
                $type = self::readU32($fh);
                $capture = self::shouldCaptureKey($key);
                $val = self::readValue($fh, $type, $capture);
                if ($val === '__EOF__') {
                    $truncated = true;
                    break;
                }
                if ($capture && $val !== '__SKIPPED__') {
                    $kv[$key] = $val;
                }
                $newPos = ftell($fh);
                if ($newPos !== false) {
                    $bytesRead = $newPos;
                }
            }

            $arch = strtolower(trim((string)($kv['general.architecture'] ?? '')));
            $name = trim((string)($kv['general.name'] ?? ''));
            $license = trim((string)($kv['general.license'] ?? $kv['general.license.name'] ?? ''));
            $fileTypeInt = isset($kv['general.file_type']) && is_int($kv['general.file_type'])
                ? $kv['general.file_type']
                : null;
            $quantFromHeader = $fileTypeInt !== null ? (self::FILE_TYPES[$fileTypeInt] ?? "FT_{$fileTypeInt}") : null;
            $quantFromName = self::detectQuantFromName($displayName !== '' ? $displayName : basename($realPath));
            $quantization = $quantFromName ?: $quantFromHeader;
            // Prefer exact header quantization if header says BF16/F16/Q2_K/Q5_0 etc.
            if ($quantFromHeader !== null && !str_starts_with($quantFromHeader, 'FT_')) {
                $quantization = $quantFromName ?: $quantFromHeader;
            }

            $ctxLen = null;
            $blockCount = null;
            $embLen = null;
            if ($arch !== '') {
                $ctxKey = "{$arch}.context_length";
                $blkKey = "{$arch}.block_count";
                $embKey = "{$arch}.embedding_length";
                if (isset($kv[$ctxKey]) && is_numeric($kv[$ctxKey])) {
                    $ctxLen = (int)$kv[$ctxKey];
                }
                if (isset($kv[$blkKey]) && is_numeric($kv[$blkKey])) {
                    $blockCount = (int)$kv[$blkKey];
                }
                if (isset($kv[$embKey]) && is_numeric($kv[$embKey])) {
                    $embLen = (int)$kv[$embKey];
                }
            }
            if ($ctxLen === null) {
                foreach ($kv as $k => $v) {
                    if (str_ends_with($k, '.context_length') && is_numeric($v)) {
                        $ctxLen = (int)$v;
                        break;
                    }
                }
            }

            $tokenizer = trim((string)($kv['tokenizer.ggml.model'] ?? ''));
            $generalType = strtolower(trim((string)($kv['general.type'] ?? '')));
            $sizeLabel = trim((string)($kv['general.size_label'] ?? ''));
            $paramCount = $sizeLabel !== ''
                ? $sizeLabel
                : self::detectParamsFromName($displayName !== '' ? $displayName : basename($realPath));

            $lowerAll = strtolower($displayName . ' ' . basename($realPath) . ' ' . $name . ' ' . $arch . ' ' . $generalType);
            $hasVisionArch = in_array($arch, ['clip', 'mmproj', 'vision', 'mllama_vision'], true);
            $hasProjectorFlag = !empty($kv['clip.has_vision_encoder']) || !empty($kv['clip.projector_type']);
            $hasMmprojName = str_contains($lowerAll, 'mmproj') || str_contains($lowerAll, 'vision-projector') || str_contains($lowerAll, 'vision_projector');
            $isMmproj = $hasVisionArch || $hasProjectorFlag || $hasMmprojName;

            $isStandaloneLlm = !$isMmproj && $tensorCount > 0 && $arch !== '';
            $warnings = [];
            if ($isMmproj) {
                $warnings[] = 'Multimodal vision projector (mmproj/CLIP), NOT a standalone text LLM. Pair with a matching multimodal base model — do not load directly for chat or coding.';
            } elseif ($arch === '') {
                $warnings[] = 'Architecture metadata was not present inside the scanned header segment.';
            }
            if ($fileSize > 2_000_000_000) {
                $warnings[] = 'Large GGUF (>2 GB): on CPU-only Windows PC, test SmolLM2 135M first, then load this model with conservative context (2048–4096) and verify free RAM.';
            }
            if ($truncated && $kvCount > $toRead) {
                $warnings[] = "Scanned first {$i} of {$kvCount} metadata entries (bounded header reader).";
            }

            return [
                'ok' => true,
                'is_gguf' => true,
                'gguf_version' => $version,
                'tensor_count' => $tensorCount,
                'metadata_kv_count' => $kvCount,
                'header_bytes_scanned' => $bytesRead,
                'file_size_bytes' => $fileSize,
                'architecture' => $arch !== '' ? $arch : null,
                'gguf_name' => $name !== '' ? $name : null,
                'general_type' => $generalType !== '' ? $generalType : ($isMmproj ? 'mmproj' : 'model'),
                'parameter_count' => $paramCount,
                'quantization' => $quantization,
                'file_type_id' => $fileTypeInt,
                'file_type_label' => $quantFromHeader,
                'context_length' => $ctxLen,
                'block_count' => $blockCount,
                'embedding_length' => $embLen,
                'tokenizer_model' => $tokenizer !== '' ? $tokenizer : null,
                'license' => $license !== '' ? $license : null,
                'is_mmproj' => $isMmproj,
                'is_standalone_llm' => $isStandaloneLlm,
                'model_role' => $isMmproj ? 'vision_projector' : 'text_llm',
                'has_chat_template' => !empty($kv['tokenizer.chat_template']),
                'warnings' => $warnings,
                'inspected_at' => gmdate('c'),
            ];
        } catch (Throwable $e) {
            return ['ok' => false, 'error' => 'GGUF header inspection failed: ' . $e->getMessage()];
        } finally {
            fclose($fh);
        }
    }

    /**
     * Inspect a registered ai_models row and persist parsed metadata safely without deleting files.
     * @param array<string, mixed> $model
     * @return array<string, mixed>
     */
    public static function inspectAndPersistModel(Database $db, array $model): array
    {
        $id = (string)($model['id'] ?? '');
        $storageKey = basename((string)($model['storage_key'] ?? ''));
        if ($id === '' || $storageKey === '') {
            return ['ok' => false, 'error' => 'Model record lacks storage key.'];
        }
        $storage = PrivateAiStudioService::resolvePrivateStorageRoot();
        $fullPath = $storage['path'] . '/' . $storageKey;
        $report = self::inspectFile($fullPath, (string)($model['name'] ?? $storageKey));
        if (empty($report['ok'])) {
            return $report;
        }

        $existingMeta = [];
        if (!empty($model['metadata_json'])) {
            $decoded = json_decode((string)$model['metadata_json'], true);
            if (is_array($decoded)) {
                $existingMeta = $decoded;
            }
        }
        $mergedMeta = array_merge($existingMeta, ['gguf_inspection' => $report]);

        $noteParts = [];
        if (!empty($report['is_mmproj'])) {
            $noteParts[] = 'WARNING: Multimodal vision projector (mmproj/CLIP) — NOT a standalone text LLM.';
        } else {
            $noteParts[] = sprintf(
                'GGUF v%d · arch=%s · quant=%s · ctx=%s · tokenizer=%s',
                (int)($report['gguf_version'] ?? 3),
                (string)($report['architecture'] ?? 'unknown'),
                (string)($report['quantization'] ?? 'unknown'),
                $report['context_length'] ? (string)$report['context_length'] : 'n/a',
                (string)($report['tokenizer_model'] ?? 'n/a')
            );
        }
        foreach ($report['warnings'] as $w) {
            if (!str_contains(implode(' ', $noteParts), (string)$w)) {
                $noteParts[] = (string)$w;
            }
        }

        $newStatus = (string)($model['status'] ?? 'integrity_checked');
        if (!in_array($newStatus, ['loaded', 'running'], true)) {
            $newStatus = !empty($report['is_mmproj']) ? 'compatibility_checked' : 'metadata_inspected';
        }

        $db->execute(
            'UPDATE ai_models
             SET architecture = :arch,
                 parameter_count = :pc,
                 quantization = :q,
                 context_length = :ctx,
                 licence = COALESCE(NULLIF(:lic, ""), licence),
                 status = :st,
                 validation_notes = :notes,
                 metadata_json = :meta,
                 updated_at = NOW()
             WHERE id = :id',
            [
                'arch' => $report['is_mmproj'] ? 'mmproj_clip' : ($report['architecture'] ?? null),
                'pc' => $report['parameter_count'] ?? null,
                'q' => $report['quantization'] ?? null,
                'ctx' => $report['context_length'] ?? null,
                'lic' => (string)($report['license'] ?? ''),
                'st' => $newStatus,
                'notes' => implode(' | ', $noteParts),
                'meta' => json_encode($mergedMeta, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                'id' => $id,
            ]
        );

        $updated = $db->fetchOne('SELECT * FROM ai_models WHERE id = :id LIMIT 1', ['id' => $id]);
        return ['ok' => true, 'inspection' => $report, 'model' => $updated];
    }

    private static function shouldCaptureKey(string $key): bool
    {
        if (str_starts_with($key, 'general.')) {
            return in_array($key, [
                'general.architecture',
                'general.name',
                'general.type',
                'general.file_type',
                'general.license',
                'general.license.name',
                'general.size_label',
                'general.quantization_version',
            ], true);
        }
        if (str_starts_with($key, 'clip.')) {
            return in_array($key, ['clip.has_vision_encoder', 'clip.projector_type'], true);
        }
        if (in_array($key, ['tokenizer.ggml.model', 'tokenizer.chat_template'], true)) {
            return true;
        }
        return str_ends_with($key, '.context_length')
            || str_ends_with($key, '.block_count')
            || str_ends_with($key, '.embedding_length');
    }

    private static function detectQuantFromName(string $name): ?string
    {
        if (preg_match('/(IQ[1-4]_[A-Z0-9]+|Q[2-8]_[01K](?:_[SML])?|BF16|F16|F32)/i', $name, $m)) {
            return strtoupper($m[1]);
        }
        return null;
    }

    private static function detectParamsFromName(string $name): ?string
    {
        if (preg_match('/(?<![a-z0-9])(\d+(?:\.\d+)?)\s*([BM])(?![a-z0-9])/i', $name, $m)) {
            return strtoupper($m[1] . $m[2]);
        }
        return null;
    }

    /** @param resource $fh */
    private static function readExact($fh, int $len): ?string
    {
        if ($len === 0) {
            return '';
        }
        $buf = '';
        while (strlen($buf) < $len) {
            $chunk = @fread($fh, $len - strlen($buf));
            if ($chunk === false || $chunk === '') {
                return null;
            }
            $buf .= $chunk;
        }
        return $buf;
    }

    /** @param resource $fh */
    private static function readU32($fh): int
    {
        $raw = self::readExact($fh, 4);
        if ($raw === null) {
            return 0;
        }
        $u = unpack('V', $raw);
        return (int)($u[1] ?? 0);
    }

    /** @param resource $fh */
    private static function readU64($fh): int
    {
        $raw = self::readExact($fh, 8);
        if ($raw === null) {
            return 0;
        }
        $u = unpack('P', $raw);
        return (int)($u[1] ?? 0);
    }

    /** @param resource $fh */
    private static function readGgufString($fh, int $maxCapture = self::MAX_STRING_BYTES): ?string
    {
        $len = self::readU64($fh);
        if ($len < 0 || $len > 64 * 1024 * 1024) {
            return null;
        }
        if ($len > $maxCapture) {
            $head = self::readExact($fh, $maxCapture);
            if ($head === null) {
                return null;
            }
            if (@fseek($fh, $len - $maxCapture, SEEK_CUR) !== 0) {
                return null;
            }
            return $head;
        }
        return self::readExact($fh, $len);
    }

    /** @param resource $fh */
    private static function skipGgufString($fh): bool
    {
        $len = self::readU64($fh);
        if ($len < 0 || $len > 64 * 1024 * 1024) {
            return false;
        }
        if ($len === 0) {
            return true;
        }
        return @fseek($fh, $len, SEEK_CUR) === 0;
    }

    /**
     * GGUF metadata value types:
     * 0=u8, 1=i8, 2=u16, 3=i16, 4=u32, 5=i32, 6=f32, 7=bool, 8=string, 9=array, 10=u64, 11=i64, 12=f64
     * @param resource $fh
     * @return mixed
     */
    private static function readValue($fh, int $type, bool $capture)
    {
        switch ($type) {
            case 0:
            case 1:
            case 7:
                $r = self::readExact($fh, 1);
                if ($r === null) {
                    return '__EOF__';
                }
                if (!$capture) {
                    return '__SKIPPED__';
                }
                $val = ord($r);
                return $type === 7 ? ($val !== 0) : $val;
            case 2:
            case 3:
                $r = self::readExact($fh, 2);
                if ($r === null) {
                    return '__EOF__';
                }
                if (!$capture) {
                    return '__SKIPPED__';
                }
                $u = unpack($type === 2 ? 'v' : 's', $r);
                return (int)($u[1] ?? 0);
            case 4:
            case 5:
            case 6:
                $r = self::readExact($fh, 4);
                if ($r === null) {
                    return '__EOF__';
                }
                if (!$capture) {
                    return '__SKIPPED__';
                }
                if ($type === 6) {
                    $u = unpack('g', $r);
                    return (float)($u[1] ?? 0.0);
                }
                $u = unpack($type === 4 ? 'V' : 'l', $r);
                return (int)($u[1] ?? 0);
            case 10:
            case 11:
            case 12:
                $r = self::readExact($fh, 8);
                if ($r === null) {
                    return '__EOF__';
                }
                if (!$capture) {
                    return '__SKIPPED__';
                }
                if ($type === 12) {
                    $u = unpack('e', $r);
                    return (float)($u[1] ?? 0.0);
                }
                $u = unpack($type === 10 ? 'P' : 'q', $r);
                return (int)($u[1] ?? 0);
            case 8:
                if (!$capture) {
                    return self::skipGgufString($fh) ? '__SKIPPED__' : '__EOF__';
                }
                $s = self::readGgufString($fh);
                return $s === null ? '__EOF__' : $s;
            case 9:
                $elemType = self::readU32($fh);
                $elemCount = self::readU64($fh);
                if ($elemCount < 0 || $elemCount > self::MAX_ARRAY_SKIP * 4) {
                    return '__EOF__';
                }
                // Fixed-size array skip
                $fixed = [0 => 1, 1 => 1, 2 => 2, 3 => 2, 4 => 4, 5 => 4, 6 => 4, 7 => 1, 10 => 8, 11 => 8, 12 => 8];
                if (isset($fixed[$elemType])) {
                    $skipBytes = $elemCount * $fixed[$elemType];
                    return (@fseek($fh, $skipBytes, SEEK_CUR) === 0) ? '__SKIPPED__' : '__EOF__';
                }
                if ($elemType === 8) {
                    for ($j = 0; $j < $elemCount; $j++) {
                        if (!self::skipGgufString($fh)) {
                            return '__EOF__';
                        }
                    }
                    return '__SKIPPED__';
                }
                return '__EOF__';
            default:
                return '__EOF__';
        }
    }
}
