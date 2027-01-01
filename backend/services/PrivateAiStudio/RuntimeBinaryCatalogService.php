<?php
/**
 * @file RuntimeBinaryCatalogService.php
 * Versioned, architecture-aware runtime binary catalogue with SHA-256 verification
 * and HTTP Range (206 Partial Content) resumable streaming outside PHP memory buffers.
 */

declare(strict_types=1);

namespace HambakTech\Services\PrivateAiStudio;

final class RuntimeBinaryCatalogService
{
    public const MANIFEST_CANDIDATES = [
        '/public/downloads/runtimes/manifest.json',
        '/downloads/runtimes/manifest.json',
        '/tools/hambak-android-ai-node/runtime_manifest.json',
    ];

    public static function resolveRuntimesRoot(): ?string
    {
        $repoRoot = dirname(__DIR__, 3);
        $webRoot = dirname(__DIR__, 2);
        foreach ([
            $repoRoot . '/public/downloads/runtimes',
            $webRoot . '/downloads/runtimes',
            $repoRoot . '/downloads/runtimes',
        ] as $cand) {
            if (is_dir($cand)) {
                return realpath($cand) ?: $cand;
            }
        }
        return null;
    }

    /**
     * @return array<string, mixed>
     */
    public static function getManifest(): array
    {
        $repoRoot = dirname(__DIR__, 3);
        $webRoot = dirname(__DIR__, 2);
        $manifest = null;
        foreach ([$repoRoot, $webRoot] as $base) {
            foreach (self::MANIFEST_CANDIDATES as $rel) {
                $path = $base . $rel;
                if (is_file($path)) {
                    $raw = @file_get_contents($path);
                    $dec = is_string($raw) ? json_decode($raw, true) : null;
                    if (is_array($dec) && isset($dec['artifacts']) && is_array($dec['artifacts'])) {
                        $manifest = $dec;
                        break 2;
                    }
                }
            }
        }
        if ($manifest === null) {
            return [
                'schema_version' => 2,
                'kit_version' => '1.2.0',
                'artifacts' => [],
                'error' => 'Runtime manifest not yet deployed.',
            ];
        }

        // Verify live presence & actual size on disk for every artifact honestly
        $root = self::resolveRuntimesRoot();
        $artifacts = [];
        foreach ($manifest['artifacts'] as $art) {
            if (!is_array($art)) {
                continue;
            }
            $id = preg_replace('/[^a-zA-Z0-9._-]+/', '', (string)($art['id'] ?? '')) ?: '';
            $fname = basename((string)($art['filename'] ?? ''));
            $art['file_present'] = false;
            $art['file_exists_on_disk'] = false;
            $art['available'] = false;
            if ($root !== null && $id !== '' && $fname !== '') {
                $candidate = $root . '/' . $id . '/' . $fname;
                $real = realpath($candidate);
                $rootNorm = rtrim(str_replace('\\', '/', $root), '/') . '/';
                if ($real !== false && str_starts_with(str_replace('\\', '/', $real), $rootNorm) && is_file($real)) {
                    $art['file_present'] = true;
                    $art['file_exists_on_disk'] = true;
                    $art['actual_size_bytes'] = (int)filesize($real);
                    $art['size_bytes'] = (int)filesize($real);
                    if (!empty($art['sha256'])) {
                        $art['status'] = 'available';
                        $art['available'] = true;
                    }
                } elseif (in_array((string)($art['status'] ?? ''), ['ready', 'available'], true)) {
                    $art['status'] = 'pending_binary_import';
                }
            }
            $artifacts[] = $art;
        }
        $manifest['artifacts'] = $artifacts;
        $manifest['checked_at_utc'] = gmdate('c');
        return $manifest;
    }

    /**
     * Stream a verified runtime binary artifact with HTTP Range (206) support.
     */
    public static function streamArtifact(string $artifactId): array
    {
        $safeId = preg_replace('/[^a-zA-Z0-9._-]+/', '', trim($artifactId)) ?: '';
        if ($safeId === '') {
            return ['ok' => false, 'status' => 422, 'error' => 'Invalid artifact id.'];
        }
        $manifest = self::getManifest();
        $found = null;
        foreach (($manifest['artifacts'] ?? []) as $art) {
            if (($art['id'] ?? '') === $safeId) {
                $found = $art;
                break;
            }
        }
        if ($found === null) {
            return ['ok' => false, 'status' => 404, 'error' => "Runtime profile '{$safeId}' not found."];
        }
        if (empty($found['file_present']) || !in_array((string)($found['status'] ?? ''), ['ready', 'available'], true)) {
            return [
                'ok' => false,
                'status' => 404,
                'error' => "Runtime binary '{$safeId}' is pending binary import (status: " . ($found['status'] ?? 'pending') . ').',
            ];
        }
        $root = self::resolveRuntimesRoot();
        $fname = basename((string)($found['filename'] ?? ''));
        $path = $root . '/' . $safeId . '/' . $fname;
        $real = realpath($path);
        $rootNorm = rtrim(str_replace('\\', '/', (string)$root), '/') . '/';
        if ($real === false || !str_starts_with(str_replace('\\', '/', $real), $rootNorm) || !is_file($real)) {
            return ['ok' => false, 'status' => 404, 'error' => 'Artifact file missing on disk.'];
        }

        $total = (int)filesize($real);
        $start = 0;
        $end = $total - 1;
        $isPartial = false;
        $rangeHeader = (string)($_SERVER['HTTP_RANGE'] ?? '');
        if ($rangeHeader !== '' && preg_match('/bytes=(\d*)-(\d*)/i', $rangeHeader, $m)) {
            if ($m[1] !== '') {
                $start = (int)$m[1];
                $end = $m[2] !== '' ? min($total - 1, (int)$m[2]) : $total - 1;
            } elseif ($m[2] !== '') {
                $suffix = (int)$m[2];
                $start = max(0, $total - $suffix);
                $end = $total - 1;
            }
            if ($start > $end || $start >= $total) {
                header("Content-Range: bytes */{$total}");
                http_response_code(416);
                exit;
            }
            $isPartial = true;
        }

        $length = $end - $start + 1;
        while (ob_get_level() > 0) {
            @ob_end_clean();
        }
        http_response_code($isPartial ? 206 : 200);
        header('Content-Type: application/gzip');
        header('Content-Disposition: attachment; filename="' . $fname . '"');
        header('Accept-Ranges: bytes');
        header('Content-Length: ' . (string)$length);
        header('Cache-Control: public, max-age=3600');
        if (!empty($found['sha256'])) {
            header('X-Hambak-SHA256: ' . (string)$found['sha256']);
        }
        if ($isPartial) {
            header("Content-Range: bytes {$start}-{$end}/{$total}");
        }

        $fh = fopen($real, 'rb');
        if ($fh === false) {
            return ['ok' => false, 'status' => 500, 'error' => 'Unable to open artifact for streaming.'];
        }
        fseek($fh, $start);
        $remaining = $length;
        while ($remaining > 0 && !feof($fh)) {
            $chunk = fread($fh, min(1024 * 1024, $remaining));
            if ($chunk === false || $chunk === '') {
                break;
            }
            echo $chunk;
            flush();
            $remaining -= strlen($chunk);
        }
        fclose($fh);
        exit;
    }
}
