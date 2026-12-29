<?php
/**
 * @file ResultDocumentService.php
 * Secure Provider-Issued, Manual Result & Supporting Document Foundation (Phase 6B)
 *
 * Responsibilities:
 * - Resolve isolated, private storage roots outside public web root (staging & production isolated)
 * - Harden private storage directories with Apache 2.2/2.4 deny-all, -Indexes, 403 index.php & 0750/0640 permissions
 * - Extract & validate provider-issued PDFs (base64 + SSRF-protected HTTPS URLs) and structured details
 * - Strictly validate PDF and supporting upload files (filename, magic bytes, mandatory fileinfo MIME, GD image decoding)
 * - Persist files via recoverable staged writes (.tmp -> pending DB -> atomic promote -> checksum verify -> transactional version promotion)
 * - Maintain concurrency-safe version chains (version_number, is_current, supersedes_document_id) under InnoDB row locks
 * - Resolve stored files using relative_path + storage_root_key with safe realpath-confined legacy_abs compatibility
 * - Reconcile stale interrupted uploads without touching previously valid or released documents
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use Throwable;

class ResultDocumentService
{
    public const MAX_PDF_BYTES = 15728640; // 15 MB
    public const MIN_PDF_BYTES = 128;
    public const MAX_SUPPORTING_DOC_BYTES = 5242880; // 5 MB
    public const MIN_SUPPORTING_DOC_BYTES = 64;

    public const STORAGE_ROOT_PROD = 'private_storage_v1';
    public const STORAGE_ROOT_STAGING = 'staging_private_storage_v1';
    public const STORAGE_ROOT_FALLBACK = 'fallback_storage_v1';
    public const STORAGE_ROOT_LEGACY = 'legacy_abs';

    public const DOC_STATUS_AVAILABLE = 'available';
    public const DOC_STATUS_UNAVAILABLE = 'unavailable';
    public const DOC_STATUS_PENDING = 'pending';
    public const DOC_STATUS_FAILED = 'failed';
    public const DOC_STATUS_NOT_SUPPORTED = 'not_supported';

    /**
     * Determines whether the given provider/service pair issues downloadable official PDF slips or documents.
     */
    public static function providerSupportsOfficialDocument(string $provider, string $serviceKey = '', string $domain = 'verification'): bool
    {
        $dom = strtolower(trim($domain));
        $prov = strtolower(trim($provider));
        $svc = strtolower(trim($serviceKey));

        if ($dom !== 'verification') {
            if ($prov === 'thegreendome' && in_array($svc, [
                'nin_personalization', 'personalization',
                'nin_personalization_2', 'personalization_2',
                'nin_express_personalization', 'express_personalization', 'expresspersonalization',
                'ipe_clearance', 'ipe',
                'nin_validation', 'validation',
            ], true)) {
                return false;
            }
            return true;
        }

        if (in_array($prov, ['thegreendome', 'veripine'], true)) {
            return false;
        }
        if ($prov !== '2sureverify') {
            return false;
        }
        if ($svc === 'bvn_retrieval' || str_contains($svc, 'retrieval')) {
            return false;
        }
        return true;
    }

    private const BLOCKED_EXTENSION_SEGMENTS = [
        'php', 'php3', 'php4', 'php5', 'php7', 'php8', 'phtml', 'phar',
        'exe', 'sh', 'bash', 'zsh', 'js', 'mjs', 'cjs', 'ts',
        'svg', 'svgz', 'html', 'htm', 'xhtml', 'xml', 'xsl',
        'bat', 'cmd', 'com', 'vbs', 'ps1', 'asp', 'aspx', 'jsp',
        'cgi', 'pl', 'py', 'rb', 'htaccess', 'htpasswd', 'ini', 'env', 'sql',
    ];

    /**
     * Checks if runtime is currently executing in staging context.
     */
    public static function isStagingEnvironment(): bool
    {
        if (defined('HAMBAKTECH_ENV_IS_STAGING') && HAMBAKTECH_ENV_IS_STAGING) {
            return true;
        }
        $env = strtolower(trim((string)(getenv('HAMBAK_ENV') ?: getenv('APP_ENV') ?: '')));
        return $env === 'staging';
    }

    /**
     * Resolves and provisions the active private storage root with strict staging isolation
     * and outside-web-root priority. Never silently falls back from an invalid explicit env var.
     *
     * @return array{root:string,root_key:string,source:string,is_staging:bool,is_fallback:bool}
     */
    public static function resolveStorageConfig(): array
    {
        self::loadRuntimeEnvOnce();
        $isStaging = self::isStagingEnvironment();
        $docRoot = self::normalizedWebDocumentRoot();

        $prodExplicit = self::readEnvValue('PRIVATE_STORAGE_ROOT');
        $stagingExplicit = self::readEnvValue('STAGING_PRIVATE_STORAGE_ROOT');

        // Priority 1: Explicit environment variable (fail loudly if invalid, unsafe, or non-isolated)
        if ($isStaging && $stagingExplicit !== '') {
            if ($prodExplicit !== '' && self::normalizeRawPath($stagingExplicit) === self::normalizeRawPath($prodExplicit)) {
                throw new \RuntimeException('Staging storage isolation error: STAGING_PRIVATE_STORAGE_ROOT must differ from PRIVATE_STORAGE_ROOT.');
            }
            $validated = self::validateAndProvisionRoot($stagingExplicit, $docRoot, true, false);
            return [
                'root' => $validated,
                'root_key' => self::STORAGE_ROOT_STAGING,
                'source' => 'STAGING_PRIVATE_STORAGE_ROOT',
                'is_staging' => true,
                'is_fallback' => false,
            ];
        }

        if (!$isStaging && $prodExplicit !== '') {
            $validated = self::validateAndProvisionRoot($prodExplicit, $docRoot, false, false);
            return [
                'root' => $validated,
                'root_key' => self::STORAGE_ROOT_PROD,
                'source' => 'PRIVATE_STORAGE_ROOT',
                'is_staging' => false,
                'is_fallback' => false,
            ];
        }

        // Priority 2: Verified writable directory outside web DOCUMENT_ROOT (never shares prod & staging folders)
        $outsideCandidates = self::getOutsideWebRootCandidates($docRoot, $isStaging);
        foreach ($outsideCandidates as $candidate) {
            try {
                $validated = self::validateAndProvisionRoot($candidate, $docRoot, $isStaging, false);
                return [
                    'root' => $validated,
                    'root_key' => $isStaging ? self::STORAGE_ROOT_STAGING : self::STORAGE_ROOT_PROD,
                    'source' => 'outside_doc_root',
                    'is_staging' => $isStaging,
                    'is_fallback' => false,
                ];
            } catch (Throwable) {
                // Continue to next outside-root candidate or protected local fallback
            }
        }

        // Priority 3: Protected application fallback directory (only when outside-doc-root is unavailable)
        $fallbackPath = dirname(__DIR__) . ($isStaging ? '/storage_staging' : '/storage');
        $validatedFallback = self::validateAndProvisionRoot($fallbackPath, $docRoot, $isStaging, true);
        return [
            'root' => $validatedFallback,
            'root_key' => $isStaging ? self::STORAGE_ROOT_STAGING : self::STORAGE_ROOT_FALLBACK,
            'source' => 'protected_app_fallback',
            'is_staging' => $isStaging,
            'is_fallback' => true,
        ];
    }

    /**
     * Backward-compatible accessor returning active results PDF directory.
     */
    public static function getStorageRoot(): string
    {
        $cfg = self::resolveStorageConfig();
        $resultsDir = $cfg['root'] . '/results';
        self::hardenPrivateDirectory($resultsDir);
        return $resultsDir;
    }

    /**
     * Returns hardened subdirectory details for 'results', 'uploads', 'printing', 'enrolment_samples', or '.tmp'.
     *
     * @return array{root:string,root_key:string,dir:string,rel_prefix:string,is_staging:bool,is_fallback:bool}
     */
    public static function getStorageSubdir(string $subdir): array
    {
        $clean = trim($subdir, "/\\ \t\n\r");
        if (!in_array($clean, ['results', 'uploads', 'neco_uploads', 'printing', 'enrolment_samples', 'cos_attachments', '.tmp'], true)) {
            throw new \InvalidArgumentException('Unsupported private storage subdirectory.');
        }
        $cfg = self::resolveStorageConfig();
        $dir = $cfg['root'] . '/' . $clean;
        self::hardenPrivateDirectory($dir);
        return [
            'root' => $cfg['root'],
            'root_key' => $cfg['root_key'],
            'dir' => $dir,
            'rel_prefix' => $clean,
            'is_staging' => $cfg['is_staging'],
            'is_fallback' => $cfg['is_fallback'],
        ];
    }

    /**
     * Returns realpath-normalized approved legacy and private storage directories for safe reads.
     *
     * @return string[]
     */
    public static function getApprovedLegacyRoots(): array
    {
        $candidates = [
            dirname(__DIR__) . '/storage',
            dirname(__DIR__) . '/storage/results',
            dirname(__DIR__) . '/storage/uploads',
            dirname(__DIR__) . '/storage/enrolment_samples',
            dirname(__DIR__) . '/storage/printing',
            dirname(__DIR__) . '/storage/receipts',
            dirname(__DIR__) . '/storage_staging',
        ];

        $cfgFile = dirname(__DIR__) . '/config/config.php';
        if (is_file($cfgFile)) {
            try {
                $appCfg = require $cfgFile;
                if (is_array($appCfg) && !empty($appCfg['storage']['legacy_roots']) && is_array($appCfg['storage']['legacy_roots'])) {
                    $candidates = array_merge($candidates, $appCfg['storage']['legacy_roots']);
                }
            } catch (Throwable) {
            }
        }

        foreach ([self::STORAGE_ROOT_PROD, self::STORAGE_ROOT_STAGING, self::STORAGE_ROOT_FALLBACK] as $rk) {
            $mapped = self::getRootDirectoryByKey($rk);
            if ($mapped !== null) {
                $candidates[] = $mapped;
            }
        }

        $roots = [];
        foreach ($candidates as $cand) {
            if (!is_string($cand) || trim($cand) === '') {
                continue;
            }
            $real = realpath($cand);
            if ($real !== false && is_dir($real) && !is_link($real)) {
                $roots[$real] = $real;
            }
        }
        return array_values($roots);
    }

    /**
     * Resolves a known storage_root_key to its base directory path without guessing arbitrary roots.
     */
    public static function getRootDirectoryByKey(string $rootKey): ?string
    {
        self::loadRuntimeEnvOnce();
        $docRoot = self::normalizedWebDocumentRoot();

        switch ($rootKey) {
            case self::STORAGE_ROOT_PROD:
                $explicit = self::readEnvValue('PRIVATE_STORAGE_ROOT');
                if ($explicit !== '') {
                    $r = realpath($explicit);
                    return ($r !== false && is_dir($r) && !is_link($r)) ? $r : null;
                }
                foreach (self::getOutsideWebRootCandidates($docRoot, false) as $cand) {
                    $r = realpath($cand);
                    if ($r !== false && is_dir($r) && !is_link($r)) {
                        return $r;
                    }
                }
                return null;

            case self::STORAGE_ROOT_STAGING:
                $stagingExplicit = self::readEnvValue('STAGING_PRIVATE_STORAGE_ROOT');
                if ($stagingExplicit !== '') {
                    $r = realpath($stagingExplicit);
                    return ($r !== false && is_dir($r) && !is_link($r)) ? $r : null;
                }
                foreach (self::getOutsideWebRootCandidates($docRoot, true) as $cand) {
                    $r = realpath($cand);
                    if ($r !== false && is_dir($r) && !is_link($r)) {
                        return $r;
                    }
                }
                $fallback = realpath(dirname(__DIR__) . '/storage_staging');
                return ($fallback !== false && is_dir($fallback) && !is_link($fallback)) ? $fallback : null;

            case self::STORAGE_ROOT_FALLBACK:
                $fallback = realpath(dirname(__DIR__) . '/storage');
                return ($fallback !== false && is_dir($fallback) && !is_link($fallback)) ? $fallback : null;

            default:
                return null;
        }
    }

    /**
     * Safely resolves a stored document row to a verified physical file path using realpath() containment.
     * Supports both new relative_path + storage_root_key records and legacy_abs rows within approved roots.
     * Never trusts arbitrary raw file_path values and rejects symlinks/traversal.
     *
     * @return array{path:string,root_key:string,is_legacy:bool}|null
     */
    public static function resolveStoredFilePath(array $docRow): ?array
    {
        $rootKey = trim((string)($docRow['storage_root_key'] ?? self::STORAGE_ROOT_LEGACY));
        if ($rootKey === '') {
            $rootKey = self::STORAGE_ROOT_LEGACY;
        }
        $relPath = trim((string)($docRow['relative_path'] ?? ''));

        if ($rootKey !== self::STORAGE_ROOT_LEGACY && $relPath !== '') {
            if (
                str_contains($relPath, "\0")
                || str_starts_with($relPath, '/')
                || str_starts_with($relPath, '\\')
                || str_contains($relPath, '\\')
                || str_contains($relPath, '..')
            ) {
                return null;
            }
            $baseDir = self::getRootDirectoryByKey($rootKey);
            if ($baseDir === null) {
                return null;
            }
            $candidate = $baseDir . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, ltrim($relPath, '/'));
            if (is_link($candidate)) {
                return null;
            }
            $realFile = realpath($candidate);
            if ($realFile === false || !is_file($realFile) || is_link($realFile)) {
                return null;
            }
            if (!str_starts_with($realFile, $baseDir . DIRECTORY_SEPARATOR)) {
                return null;
            }
            return [
                'path' => $realFile,
                'root_key' => $rootKey,
                'is_legacy' => false,
            ];
        }

        // Legacy compatibility mode: verify raw file_path falls strictly inside approved roots
        $rawLegacyPath = trim((string)($docRow['file_path'] ?? ''));
        if ($rawLegacyPath === '' || str_contains($rawLegacyPath, "\0") || is_link($rawLegacyPath)) {
            return null;
        }
        $realLegacy = realpath($rawLegacyPath);
        if ($realLegacy === false || !is_file($realLegacy) || is_link($realLegacy)) {
            return null;
        }
        foreach (self::getApprovedLegacyRoots() as $approvedRoot) {
            if (str_starts_with($realLegacy, $approvedRoot . DIRECTORY_SEPARATOR)) {
                return [
                    'path' => $realLegacy,
                    'root_key' => self::STORAGE_ROOT_LEGACY,
                    'is_legacy' => true,
                ];
            }
        }

        return null;
    }

    /**
     * Read-only diagnostic inventory checking how many historical document rows resolve cleanly on disk.
     * Does not expose raw server paths or move historical files.
     */
    public static function auditLegacyPaths(Database $db, int $limit = 500): array
    {
        $safeLimit = max(1, min(5000, $limit));
        $report = [
            'identity_result_documents' => ['checked' => 0, 'resolved' => 0, 'legacy_abs' => 0, 'relative' => 0, 'unresolvable_or_missing' => 0],
            'uploaded_documents' => ['checked' => 0, 'resolved' => 0, 'legacy_abs' => 0, 'relative' => 0, 'unresolvable_or_missing' => 0],
        ];

        $tables = [
            'identity_result_documents' => "SELECT id, file_path, storage_root_key, relative_path FROM identity_result_documents ORDER BY created_at DESC LIMIT {$safeLimit}",
            'uploaded_documents' => "SELECT id, file_path, storage_root_key, relative_path FROM uploaded_documents ORDER BY created_at DESC LIMIT {$safeLimit}",
        ];

        foreach ($tables as $tbl => $sql) {
            try {
                $rows = $db->fetchAll($sql);
            } catch (Throwable) {
                continue;
            }
            foreach ($rows as $row) {
                $report[$tbl]['checked']++;
                $rk = (string)($row['storage_root_key'] ?? self::STORAGE_ROOT_LEGACY);
                if ($rk === self::STORAGE_ROOT_LEGACY || empty($row['relative_path'])) {
                    $report[$tbl]['legacy_abs']++;
                } else {
                    $report[$tbl]['relative']++;
                }
                if (self::resolveStoredFilePath($row) !== null) {
                    $report[$tbl]['resolved']++;
                } else {
                    $report[$tbl]['unresolvable_or_missing']++;
                }
            }
        }

        return $report;
    }

    /**
     * Fails closed if PHP fileinfo extension is absent.
     */
    public static function assertFileInfoAvailable(): void
    {
        if (!class_exists('finfo') && !function_exists('finfo_open')) {
            throw new \RuntimeException('Server configuration error: PHP fileinfo extension is required for secure document validation.');
        }
    }

    /**
     * Fails closed if GD image decoding functions are absent when validating uploaded images.
     */
    public static function assertGdImageAvailable(): void
    {
        if (!function_exists('imagecreatefromstring') || !function_exists('getimagesizefromstring')) {
            throw new \RuntimeException('Server configuration error: PHP GD extension is required for secure image validation.');
        }
    }

    /**
     * Validates and sanitizes an uploaded filename, blocking path separators, control chars,
     * traversal segments, and dangerous double extensions (e.g. shell.php.pdf).
     */
    public static function validateUploadedFilename(string $rawName, array $allowedExts = ['pdf']): string
    {
        $trimmed = trim($rawName);
        if ($trimmed === '') {
            throw new \InvalidArgumentException('Uploaded filename is required.');
        }
        if (str_contains($trimmed, "\0") || preg_match('/[\x00-\x1F\x7F]/', $trimmed) === 1) {
            throw new \InvalidArgumentException('Uploaded filename contains invalid control characters.');
        }
        if (str_contains($trimmed, '/') || str_contains($trimmed, '\\') || str_contains($trimmed, '..')) {
            throw new \InvalidArgumentException('Uploaded filename contains disallowed path characters.');
        }

        $base = basename($trimmed);
        if ($base === '' || str_starts_with($base, '.')) {
            throw new \InvalidArgumentException('Hidden or empty filenames are not permitted.');
        }

        $parts = array_values(array_filter(explode('.', strtolower($base)), static fn (string $p): bool => $p !== ''));
        if (count($parts) < 2) {
            throw new \InvalidArgumentException('Uploaded filename must include a valid file extension.');
        }

        foreach ($parts as $seg) {
            if (in_array($seg, self::BLOCKED_EXTENSION_SEGMENTS, true)) {
                throw new \InvalidArgumentException('Executable, script, markup, or dangerous file extensions are not permitted.');
            }
        }

        $finalExt = end($parts);
        $allowedLower = array_map(static fn (string $e): string => strtolower(trim($e, '. ')), $allowedExts);
        if (!is_string($finalExt) || !in_array($finalExt, $allowedLower, true)) {
            throw new \InvalidArgumentException('Unsupported file extension .' . $finalExt);
        }

        $safe = preg_replace('/[^a-zA-Z0-9._-]/', '_', $base) ?? ('document.' . $finalExt);
        $safe = ltrim($safe, '.');
        if ($safe === '') {
            $safe = 'document.' . $finalExt;
        }
        return substr($safe, 0, 140);
    }

    /**
     * Extracts normalized provider PDFs (base64 or URL), tracking ID, and safe structured result details
     * from a provider response without retaining raw base64 blobs in structured details.
     */
    public static function extractProviderResult(array $providerRes): array
    {
        $raw = isset($providerRes['raw']) && is_array($providerRes['raw']) ? $providerRes['raw'] : $providerRes;
        $data = isset($raw['data']) && is_array($raw['data'])
            ? $raw['data']
            : (isset($providerRes['data']) && is_array($providerRes['data']) ? $providerRes['data'] : []);

        $dataResponse = isset($data['response']) && is_array($data['response']) ? $data['response'] : [];
        $rawDataResponse = isset($raw['data']['response']) && is_array($raw['data']['response']) ? $raw['data']['response'] : [];
        $dataResult = isset($data['result']) && is_array($data['result']) ? $data['result'] : [];
        $rawResult = isset($raw['result']) && is_array($raw['result']) ? $raw['result'] : [];
        $rawDataResult = isset($raw['data']['result']) && is_array($raw['data']['result']) ? $raw['data']['result'] : [];

        $merged = array_merge($raw, $rawResult, $data, $dataResult, $rawDataResult, $rawDataResponse, $dataResponse);

        // 1. Collect tracking IDs across known provider field variants
        $trackingCandidates = [
            $providerRes['tracking_id'] ?? null,
            $data['tracking_id'] ?? null,
            $data['trackingId'] ?? null,
            $dataResponse['tracking_id'] ?? null,
            $dataResponse['trackingId'] ?? null,
            $rawDataResponse['tracking_id'] ?? null,
            $dataResult['tracking_id'] ?? null,
            $data['nimc_tracking_id'] ?? null,
            $data['transaction_id'] ?? null,
            $raw['tracking_id'] ?? null,
            $raw['trackingId'] ?? null,
        ];
        $trackingId = '';
        foreach ($trackingCandidates as $cand) {
            if (is_string($cand) || is_int($cand)) {
                $val = trim((string)$cand);
                if ($val !== '' && strlen($val) <= 140) {
                    $trackingId = $val;
                    break;
                }
            }
        }

        // 2. Collect base64 documents in deterministic priority order (PDF + genuine provider raster image slips)
        $priorityKeys = [
            'report_pdf_base64',
            'premium_slip_base64',
            'certificate_base64',
            'publication_base64',
            'slip_pdf_base64',
            'pdf_base64',
            'document_base64',
            'result_pdf_base64',
            'nin_slip_base64',
            'bvn_slip_base64',
            'report_image_base64',
            'slip_image_base64',
            'result_image_base64',
            'certificate_image_base64',
            'publication_image_base64',
            'image_base64',
            'report_image',
            'slip_image',
            'result_image',
        ];
        $bareDocumentKeys = [
            'pdf',
            'slip',
            'slip_pdf',
            'report_pdf',
            'document',
            'certificate',
            'publication',
            'file',
        ];

        $inferBase64Mime = static function (string $key, string $val, array $pool): string {
            $kl = strtolower($key);
            $candidates = [];
            if (str_ends_with($key, '_base64')) {
                $candidates[] = preg_replace('/_base64$/', '_mime', $key);
                $candidates[] = preg_replace('/_base64$/', '_mime_type', $key);
            }
            $candidates[] = $key . '_mime';
            $candidates[] = $key . '_mime_type';
            $candidates[] = 'mime_type';
            foreach ($candidates as $mk) {
                if (is_string($mk) && $mk !== $key && !empty($pool[$mk]) && is_string($pool[$mk])) {
                    $m = strtolower(trim((string)$pool[$mk]));
                    if ($m === 'image/jpg') {
                        $m = 'image/jpeg';
                    }
                    if ($m !== '' && strlen($m) <= 64 && str_contains($m, '/')) {
                        return $m;
                    }
                }
            }
            $trim = ltrim($val);
            if (preg_match('/^data:([^;]+);base64,/i', $trim, $dm)) {
                $m = strtolower(trim($dm[1]));
                return $m === 'image/jpg' ? 'image/jpeg' : $m;
            }
            if (str_starts_with($trim, 'JVBERi')) {
                return 'application/pdf';
            }
            if (str_starts_with($trim, '/9j/')) {
                return 'image/jpeg';
            }
            if (str_starts_with($trim, 'iVBOR')) {
                return 'image/png';
            }
            if (str_starts_with($trim, 'UklGR')) {
                return 'image/webp';
            }
            return str_contains($kl, 'image') ? '' : 'application/pdf';
        };

        $isLikelyBase64Document = static function (string $val): bool {
            $trim = ltrim($val);
            if (strlen($trim) < 64) {
                return false;
            }
            return str_starts_with($trim, 'data:application/pdf;base64,')
                || str_starts_with($trim, 'data:image/')
                || str_starts_with($trim, 'JVBERi')
                || str_starts_with($trim, '/9j/')
                || str_starts_with($trim, 'iVBOR')
                || str_starts_with($trim, 'UklGR');
        };

        $isHttpsUrl = static function (string $val): bool {
            $trim = trim($val);
            if (!filter_var($trim, FILTER_VALIDATE_URL)) {
                return false;
            }
            $scheme = strtolower((string)parse_url($trim, PHP_URL_SCHEME));
            return $scheme === 'https';
        };

        $extractedFiles = [];
        $seenBase64Keys = [];
        $resultUrls = [];

        $addUrl = static function (string $uVal) use (&$resultUrls): void {
            $cleanU = trim($uVal);
            if (filter_var($cleanU, FILTER_VALIDATE_URL) && !in_array($cleanU, $resultUrls, true)) {
                $resultUrls[] = $cleanU;
            }
        };

        $inspectPool = function (array $pool) use (&$extractedFiles, &$seenBase64Keys, $priorityKeys, $bareDocumentKeys, $inferBase64Mime, $isLikelyBase64Document, $isHttpsUrl, $addUrl): void {
            foreach ($priorityKeys as $pk) {
                if (!empty($pool[$pk]) && is_string($pool[$pk]) && empty($seenBase64Keys[$pk])) {
                    $extractedFiles[] = [
                        'key' => $pk,
                        'base64' => $pool[$pk],
                        'mime' => $inferBase64Mime($pk, $pool[$pk], $pool),
                    ];
                    $seenBase64Keys[$pk] = true;
                }
            }
            foreach ($bareDocumentKeys as $bk) {
                if (empty($pool[$bk]) || !is_string($pool[$bk]) || !empty($seenBase64Keys[$bk])) {
                    continue;
                }
                $bv = $pool[$bk];
                if ($isHttpsUrl($bv)) {
                    $addUrl($bv);
                    $seenBase64Keys[$bk] = true;
                } elseif ($isLikelyBase64Document($bv)) {
                    $extractedFiles[] = [
                        'key' => $bk,
                        'base64' => $bv,
                        'mime' => $inferBase64Mime($bk, $bv, $pool),
                    ];
                    $seenBase64Keys[$bk] = true;
                }
            }
            foreach ($pool as $k => $v) {
                if (!is_string($k) || !is_string($v) || $v === '' || !empty($seenBase64Keys[$k])) {
                    continue;
                }
                $kl = strtolower($k);
                if (str_ends_with($kl, '_base64') || str_ends_with($kl, '_image')) {
                    $extractedFiles[] = [
                        'key' => $k,
                        'base64' => $v,
                        'mime' => $inferBase64Mime($k, $v, $pool),
                    ];
                    $seenBase64Keys[$k] = true;
                }
            }
        };

        $userDataA = isset($data['user_data']) && is_array($data['user_data']) ? $data['user_data'] : [];
        $userDataB = isset($raw['user_data']) && is_array($raw['user_data']) ? $raw['user_data'] : [];
        $userDataC = isset($providerRes['user_data']) && is_array($providerRes['user_data']) ? $providerRes['user_data'] : [];

        $allPools = [
            $data,
            $dataResponse,
            $dataResult,
            $userDataA,
            $rawDataResponse,
            $rawDataResult,
            $rawResult,
            $raw,
            $userDataB,
            $providerRes,
            $userDataC,
        ];
        foreach ($allPools as $pool) {
            if (!empty($pool)) {
                $inspectPool($pool);
            }
        }
        if (isset($providerRes['extracted_files']) && is_array($providerRes['extracted_files'])) {
            foreach ($providerRes['extracted_files'] as $ef) {
                if (is_array($ef) && !empty($ef['base64']) && is_string($ef['base64'])) {
                    $k = (string)($ef['key'] ?? 'provider_file');
                    if (empty($seenBase64Keys[$k])) {
                        $extractedFiles[] = [
                            'key' => $k,
                            'base64' => $ef['base64'],
                            'mime' => (string)($ef['mime'] ?? $inferBase64Mime($k, (string)$ef['base64'], [])),
                        ];
                        $seenBase64Keys[$k] = true;
                    }
                }
            }
        }

        // 3. Collect remote result URLs (strictly kept backend-only for fetch, never returned directly)
        $urlKeys = [
            'report_url',
            'pdf_url',
            'document_url',
            'certificate_url',
            'publication_url',
            'slip_url',
            'file_url',
            'result_url',
            'report_image_url',
            'slip_image_url',
            'result_image_url',
            'certificate_image_url',
            'image_url',
            'download_url',
            'doc_url',
        ];
        foreach ($urlKeys as $uk) {
            foreach ($allPools as $pool) {
                if (isset($pool[$uk]) && is_string($pool[$uk])) {
                    $addUrl($pool[$uk]);
                }
            }
        }

        // 4. Build safe structured result details (strip binaries, URLs, credentials, internal fields)
        $ignoredDetailKeys = [
            'api_key', 'apikey', 'secret', 'secret_key', 'token', 'access_token', 'authorization',
            'raw', 'extracted_files', 'result_urls', 'balance', 'wallet_balance', 'provider_balance',
        ];
        $resultDetails = [];
        $candidateDetails = array_merge($data, array_intersect_key($merged, array_flip([
            'status', 'reply', 'comment', 'reason', 'note', 'admin_note', 'remark', 'remarks', 'message', 'tracking_id', 'trackingId',
            'old_tracking_id', 'new_tracking_id', 'nimc_tracking_id', 'enrollment_type', 'completed_at', 'updated_at', 'created_at',
            'nin', 'bvn', 'name', 'full_name', 'fullname', 'surname', 'firstname', 'middlename', 'first_name', 'middle_name',
            'last_name', 'firstName', 'middleName', 'lastName', 'phone', 'dob', 'birthdate', 'date_of_birth', 'birthDate', 'gender',
        ])));
        foreach ($candidateDetails as $dk => $dv) {
            $kl = strtolower((string)$dk);
            if (
                in_array($kl, $ignoredDetailKeys, true)
                || str_ends_with($kl, '_base64')
                || str_ends_with($kl, '_mime')
                || str_ends_with($kl, '_url')
                || str_contains($kl, 'secret')
                || str_contains($kl, 'token')
                || str_contains($kl, 'password')
            ) {
                continue;
            }
            if (is_string($dv)) {
                $trimV = trim($dv);
                if ($trimV === '' || str_starts_with(strtolower($trimV), 'data:') || strlen($trimV) > 1000) {
                    continue;
                }
                if (preg_match('/^https?:\/\//i', $trimV) === 1) {
                    continue;
                }
                $resultDetails[(string)$dk] = $trimV;
            } elseif (is_numeric($dv) || is_bool($dv)) {
                $resultDetails[(string)$dk] = $dv;
            }
        }

        if ($trackingId !== '' && empty($resultDetails['tracking_id'])) {
            $resultDetails['tracking_id'] = $trackingId;
        }
        if (empty($resultDetails['name'])) {
            $fullName = trim((string)($resultDetails['full_name'] ?? $resultDetails['fullname'] ?? ''));
            if ($fullName === '') {
                $fn = trim((string)($resultDetails['firstname'] ?? $resultDetails['first_name'] ?? $resultDetails['firstName'] ?? ''));
                $mn = trim((string)($resultDetails['middlename'] ?? $resultDetails['middle_name'] ?? $resultDetails['middleName'] ?? ''));
                $sn = trim((string)($resultDetails['surname'] ?? $resultDetails['last_name'] ?? $resultDetails['lastName'] ?? ''));
                $fullName = trim(implode(' ', array_filter([$fn, $mn, $sn], static fn ($part) => $part !== '')));
            }
            if ($fullName !== '') {
                $resultDetails['name'] = $fullName;
            }
        }
        if (empty($resultDetails['dob'])) {
            $dobVal = trim((string)($merged['dob'] ?? $merged['birthdate'] ?? $merged['date_of_birth'] ?? $merged['birthDate'] ?? ''));
            if ($dobVal !== '') {
                $resultDetails['dob'] = $dobVal;
            }
        }
        if (empty($resultDetails['reply'])) {
            $replyVal = trim((string)(
                $merged['reply']
                ?? $resultDetails['remarks']
                ?? $resultDetails['remark']
                ?? $merged['comment']
                ?? $merged['reason']
                ?? $merged['note']
                ?? $resultDetails['admin_note']
                ?? $resultDetails['message']
                ?? $providerRes['message']
                ?? ''
            ));
            if ($replyVal !== '') {
                $resultDetails['reply'] = $replyVal;
            }
        }

        // 3b. Collect genuine subject portrait photos separately (never mixed with downloadable PDF slips)
        $extractedPhotos = [];
        $seenPhotoKeys = [];
        $photoBase64Keys = [
            'photo',
            'base64Image',
            'base64_image',
            'photo_base64',
            'passport',
            'passport_photo',
            'picture',
            'image',
            'avatar',
            'face',
            'img',
        ];
        foreach ($photoBase64Keys as $pk) {
            foreach ($allPools as $pool) {
                if (isset($pool[$pk]) && is_string($pool[$pk])) {
                    $trimP = trim($pool[$pk]);
                    if ($trimP !== '' && strlen($trimP) >= 120 && !preg_match('/^https?:\/\//i', $trimP)) {
                        $hashKey = sha1(substr($trimP, 0, 200) . ':' . strlen($trimP));
                        if (!isset($seenPhotoKeys[$hashKey])) {
                            $seenPhotoKeys[$hashKey] = true;
                            $explicitDataMime = '';
                            if (preg_match('/^data:([^;]+);base64,/i', ltrim($trimP), $dmP)) {
                                $explicitDataMime = strtolower(trim($dmP[1]));
                                if ($explicitDataMime === 'image/jpg') {
                                    $explicitDataMime = 'image/jpeg';
                                }
                            }
                            $extractedPhotos[] = [
                                'key' => $pk,
                                'base64' => $trimP,
                                'mime' => $explicitDataMime,
                            ];
                        }
                        break 2;
                    }
                }
            }
        }

        $photoUrls = [];
        $seenPhotoUrls = [];
        foreach (['photo_url', 'passport_url', 'picture_url', 'avatar_url', 'photo', 'image', 'picture', 'passport'] as $puk) {
            foreach ($allPools as $pool) {
                if (isset($pool[$puk]) && is_string($pool[$puk])) {
                    $trimU = trim($pool[$puk]);
                    if ($trimU !== '' && preg_match('/^https?:\/\//i', $trimU) === 1 && !isset($seenPhotoUrls[$trimU])) {
                        $seenPhotoUrls[$trimU] = true;
                        $photoUrls[] = $trimU;
                    }
                }
            }
        }

        return [
            'tracking_id' => $trackingId !== '' ? $trackingId : null,
            'extracted_files' => $extractedFiles,
            'result_urls' => $resultUrls,
            'extracted_photos' => $extractedPhotos,
            'photo_urls' => $photoUrls,
            'result_details' => $resultDetails,
        ];
    }

    /**
     * Decodes a base64 PDF payload cleanly and validates %PDF- header + structure + size ceiling.
     *
     * @return array{ok:bool,bytes:?string,mime:string,error:?string}
     */
    public static function decodeAndValidatePdfBase64(string $rawBase64, string $declaredMime = 'application/pdf'): array
    {
        $clean = trim($rawBase64);
        if ($clean === '') {
            return ['ok' => false, 'bytes' => null, 'mime' => 'application/pdf', 'error' => 'Empty base64 document payload.'];
        }

        if (preg_match('/^data:([^;]+);base64,(.*)$/is', $clean, $m)) {
            $declaredMime = strtolower(trim($m[1])) ?: $declaredMime;
            $clean = $m[2];
        }

        $clean = preg_replace('/\s+/', '', $clean) ?? '';
        $bytes = base64_decode($clean, true);
        if (!is_string($bytes) || $bytes === '') {
            return ['ok' => false, 'bytes' => null, 'mime' => 'application/pdf', 'error' => 'Invalid base64 encoding returned for PDF document.'];
        }

        return self::validatePdfBytes($bytes, $declaredMime);
    }

    /**
     * Strictly validates raw PDF binary bytes:
     * - Min 128 bytes / Max 15 MB
     * - Valid PDF version header (%PDF-1.x or %PDF-2.x) + PDF object/EOF structure
     * - Mandatory server-side fileinfo MIME detection (application/pdf or application/x-pdf)
     *
     * @return array{ok:bool,bytes:?string,mime:string,error:?string}
     */
    public static function validatePdfBytes(string $bytes, string $declaredMime = 'application/pdf'): array
    {
        self::assertFileInfoAvailable();

        // Strip UTF-8 BOM and benign leading ASCII whitespace so file_get_contents(..., 0, 5) === '%PDF-' remains consistent
        $cleanBytes = preg_replace('/^\xEF\xBB\xBF/', '', $bytes) ?? $bytes;
        $cleanBytes = ltrim($cleanBytes, "\x00..\x20");

        $len = strlen($cleanBytes);
        if ($len < self::MIN_PDF_BYTES) {
            return ['ok' => false, 'bytes' => null, 'mime' => 'application/pdf', 'error' => 'PDF document is empty or structurally incomplete.'];
        }
        if ($len > self::MAX_PDF_BYTES) {
            return ['ok' => false, 'bytes' => null, 'mime' => 'application/pdf', 'error' => 'Result document exceeds 15MB security limit.'];
        }
        if (preg_match('/^%PDF-[12]\.[0-9]/', $cleanBytes) !== 1) {
            return ['ok' => false, 'bytes' => null, 'mime' => 'application/pdf', 'error' => 'File does not begin with a valid PDF header signature.'];
        }
        if ((!str_contains($cleanBytes, 'endobj') && !str_contains($cleanBytes, ' obj')) || !str_contains($cleanBytes, '%%EOF')) {
            return ['ok' => false, 'bytes' => null, 'mime' => 'application/pdf', 'error' => 'File lacks required PDF object or end-of-file markers.'];
        }

        $detected = self::detectBufferMime($cleanBytes);
        if (!in_array($detected, ['application/pdf', 'application/x-pdf'], true)) {
            return ['ok' => false, 'bytes' => null, 'mime' => $detected !== '' ? $detected : 'application/octet-stream', 'error' => 'Unexpected file content type detected for PDF document.'];
        }

        $declLower = strtolower(trim($declaredMime));
        if ($declLower !== '' && !in_array($declLower, ['application/pdf', 'application/x-pdf', 'application/octet-stream'], true)) {
            return ['ok' => false, 'bytes' => null, 'mime' => $declLower, 'error' => 'Declared MIME type is incompatible with a PDF document.'];
        }

        return ['ok' => true, 'bytes' => $cleanBytes, 'mime' => 'application/pdf', 'error' => null];
    }

    /**
     * Decodes a base64 provider raster image payload (JPEG/PNG/WEBP) and validates MIME, magic bytes, and GD decode.
     *
     * @return array{ok:bool,bytes:?string,mime:string,ext:string,error:?string}
     */
    public static function decodeAndValidateProviderImageBase64(string $rawBase64, string $declaredMime = ''): array
    {
        $clean = trim($rawBase64);
        if ($clean === '') {
            return ['ok' => false, 'bytes' => null, 'mime' => '', 'ext' => '', 'error' => 'Empty base64 image payload.'];
        }

        if (preg_match('/^data:([^;]+);base64,(.*)$/is', $clean, $m)) {
            $declaredMime = strtolower(trim($m[1])) ?: $declaredMime;
            $clean = $m[2];
        }

        $clean = preg_replace('/\s+/', '', $clean) ?? '';
        $bytes = base64_decode($clean, true);
        if (!is_string($bytes) || $bytes === '') {
            return ['ok' => false, 'bytes' => null, 'mime' => '', 'ext' => '', 'error' => 'Invalid base64 encoding returned for provider image document.'];
        }

        return self::validateProviderImageBytes($bytes, $declaredMime);
    }

    /**
     * Strictly validates provider-issued raster image bytes (JPEG, PNG, WEBP):
     * - Min 64 bytes / Max 15 MB
     * - Rejects HTML/SVG/PHP/script content
     * - Mandatory server-side fileinfo MIME detection + magic header + GD getimagesizefromstring/imagecreatefromstring
     *
     * @return array{ok:bool,bytes:?string,mime:string,ext:string,error:?string}
     */
    public static function validateProviderImageBytes(string $bytes, string $declaredMime = ''): array
    {
        self::assertFileInfoAvailable();
        self::assertGdImageAvailable();

        $fail = static fn (string $msg, string $mime = ''): array => [
            'ok' => false,
            'bytes' => null,
            'mime' => $mime,
            'ext' => '',
            'error' => $msg,
        ];

        $len = strlen($bytes);
        if ($len < self::MIN_SUPPORTING_DOC_BYTES) {
            return $fail('Provider image result is empty or truncated.');
        }
        if ($len > self::MAX_PDF_BYTES) {
            return $fail('Provider image result exceeds 15MB security limit.');
        }

        $headSample = ltrim(substr($bytes, 0, 512));
        if (
            stripos($headSample, '<svg') !== false
            || stripos($headSample, '<!doctype html') !== false
            || stripos($headSample, '<html') !== false
            || stripos($headSample, '<script') !== false
            || stripos($headSample, '<?php') !== false
        ) {
            return $fail('Active markup or script payloads are prohibited inside provider result documents.');
        }

        $detected = self::detectBufferMime($bytes);
        $rules = [
            'image/jpeg' => ['ext' => 'jpg', 'type' => IMAGETYPE_JPEG],
            'image/png' => ['ext' => 'png', 'type' => IMAGETYPE_PNG],
            'image/webp' => ['ext' => 'webp', 'type' => IMAGETYPE_WEBP],
        ];
        if (!isset($rules[$detected])) {
            return $fail('Unsupported provider image MIME type: ' . ($detected ?: 'unknown'), $detected);
        }

        $declLower = strtolower(trim($declaredMime));
        if ($declLower === 'image/jpg') {
            $declLower = 'image/jpeg';
        }
        if ($declLower !== '' && !in_array($declLower, [$detected, 'application/octet-stream'], true)) {
            return $fail('Declared MIME type does not match provider image bytes.', $detected);
        }

        $rule = $rules[$detected];
        if ($rule['type'] === IMAGETYPE_JPEG && substr($bytes, 0, 3) !== "\xFF\xD8\xFF") {
            return $fail('Provider JPEG failed magic signature verification.', $detected);
        }
        if ($rule['type'] === IMAGETYPE_PNG && substr($bytes, 0, 8) !== "\x89PNG\r\n\x1A\n") {
            return $fail('Provider PNG failed magic signature verification.', $detected);
        }
        if ($rule['type'] === IMAGETYPE_WEBP && (substr($bytes, 0, 4) !== 'RIFF' || substr($bytes, 8, 4) !== 'WEBP')) {
            return $fail('Provider WEBP failed magic signature verification.', $detected);
        }

        $imgInfo = @getimagesizefromstring($bytes);
        if (!is_array($imgInfo) || (int)($imgInfo[2] ?? 0) !== $rule['type']) {
            return $fail('Provider image header failed structural verification.', $detected);
        }
        $width = (int)($imgInfo[0] ?? 0);
        $height = (int)($imgInfo[1] ?? 0);
        if ($width < 10 || $height < 10 || $width > 16000 || $height > 16000) {
            return $fail('Provider image dimensions are outside permitted bounds.', $detected);
        }

        $gdRes = @imagecreatefromstring($bytes);
        if ($gdRes === false) {
            return $fail('Provider image is corrupted or cannot be decoded safely.', $detected);
        }
        if (function_exists('imagedestroy')) {
            @imagedestroy($gdRes);
        }

        return [
            'ok' => true,
            'bytes' => $bytes,
            'mime' => $detected,
            'ext' => $rule['ext'],
            'error' => null,
        ];
    }

    /**
     * Strict validator for customer/staff supporting documents (PDF, JPG, JPEG, PNG, WEBP).
     * Verifies upload error status, non-empty size bounds, filename safety, mandatory fileinfo MIME,
     * magic header bytes, and GD image decoding for raster images. Explicitly rejects SVG/HTML/XML/scripts.
     *
     * @return array{ok:bool,bytes:?string,mime:string,ext:string,original_name:string,sha256:string,error:?string}
     */
    public static function validateSupportingDocumentFile(
        array $uploadedFile,
        int $maxBytes = self::MAX_SUPPORTING_DOC_BYTES,
        array $allowedExts = ['pdf', 'jpg', 'jpeg', 'png', 'webp']
    ): array {
        self::assertFileInfoAvailable();

        $fail = static fn (string $msg): array => [
            'ok' => false,
            'bytes' => null,
            'mime' => '',
            'ext' => '',
            'original_name' => '',
            'sha256' => '',
            'error' => $msg,
        ];

        $errCode = (int)($uploadedFile['error'] ?? UPLOAD_ERR_NO_FILE);
        if ($errCode !== UPLOAD_ERR_OK) {
            return $fail(self::uploadErrorMessage($errCode));
        }

        $tmpPath = (string)($uploadedFile['tmp_name'] ?? '');
        if ($tmpPath === '' || is_link($tmpPath) || !is_file($tmpPath) || !is_readable($tmpPath)) {
            return $fail('Uploaded file could not be read securely on the server.');
        }

        try {
            $safeOriginalName = self::validateUploadedFilename((string)($uploadedFile['name'] ?? ''), $allowedExts);
        } catch (Throwable $e) {
            return $fail($e->getMessage());
        }

        $ext = strtolower((string)pathinfo($safeOriginalName, PATHINFO_EXTENSION));
        $reportedSize = (int)($uploadedFile['size'] ?? 0);
        if ($reportedSize <= 0 || $reportedSize > $maxBytes) {
            return $fail('Uploaded document size exceeds the permitted limit (' . (int)round($maxBytes / 1048576) . 'MB max).');
        }

        $bytes = @file_get_contents($tmpPath);
        if (!is_string($bytes)) {
            return $fail('Failed to read uploaded file contents.');
        }
        $actualLen = strlen($bytes);
        if ($actualLen < self::MIN_SUPPORTING_DOC_BYTES || $actualLen > $maxBytes) {
            return $fail('Uploaded document byte length is invalid or exceeds size limit.');
        }

        // Reject embedded markup/script payloads regardless of extension
        $headSample = ltrim(substr($bytes, 0, 512));
        if (
            stripos($headSample, '<svg') !== false
            || stripos($headSample, '<!doctype html') !== false
            || stripos($headSample, '<html') !== false
            || stripos($headSample, '<?php') !== false
        ) {
            return $fail('Active markup or script payloads are prohibited inside uploaded documents.');
        }

        $detectedMime = self::detectBufferMime($bytes);

        if ($ext === 'pdf') {
            $pdfCheck = self::validatePdfBytes($bytes, 'application/pdf');
            if (!$pdfCheck['ok']) {
                return $fail($pdfCheck['error'] ?? 'Invalid PDF supporting document.');
            }
            return [
                'ok' => true,
                'bytes' => $bytes,
                'mime' => 'application/pdf',
                'ext' => 'pdf',
                'original_name' => $safeOriginalName,
                'sha256' => hash('sha256', $bytes),
                'error' => null,
            ];
        }

        // Image formats require GD decoding + magic signature + matching finfo MIME
        $imageRules = [
            'jpg' => ['mimes' => ['image/jpeg'], 'type' => IMAGETYPE_JPEG],
            'jpeg' => ['mimes' => ['image/jpeg'], 'type' => IMAGETYPE_JPEG],
            'png' => ['mimes' => ['image/png'], 'type' => IMAGETYPE_PNG],
            'webp' => ['mimes' => ['image/webp'], 'type' => IMAGETYPE_WEBP],
        ];
        if (!isset($imageRules[$ext])) {
            return $fail('Unsupported supporting document format.');
        }
        $rule = $imageRules[$ext];
        if (!in_array($detectedMime, $rule['mimes'], true)) {
            return $fail('Uploaded file content does not match its declared .' . $ext . ' image type.');
        }

        // Verify magic bytes strictly
        if ($rule['type'] === IMAGETYPE_JPEG && substr($bytes, 0, 3) !== "\xFF\xD8\xFF") {
            return $fail('Uploaded JPEG failed magic signature verification.');
        }
        if ($rule['type'] === IMAGETYPE_PNG && substr($bytes, 0, 8) !== "\x89PNG\r\n\x1A\n") {
            return $fail('Uploaded PNG failed magic signature verification.');
        }
        if ($rule['type'] === IMAGETYPE_WEBP && (substr($bytes, 0, 4) !== 'RIFF' || substr($bytes, 8, 4) !== 'WEBP')) {
            return $fail('Uploaded WEBP failed magic signature verification.');
        }

        self::assertGdImageAvailable();
        $imgInfo = @getimagesizefromstring($bytes);
        if (!is_array($imgInfo) || (int)($imgInfo[2] ?? 0) !== $rule['type']) {
            return $fail('Uploaded image header failed structural verification.');
        }
        $width = (int)($imgInfo[0] ?? 0);
        $height = (int)($imgInfo[1] ?? 0);
        if ($width < 10 || $height < 10 || $width > 16000 || $height > 16000) {
            return $fail('Uploaded image dimensions are outside allowed bounds.');
        }
        $gdRes = @imagecreatefromstring($bytes);
        if ($gdRes === false) {
            return $fail('Uploaded image is corrupted or cannot be decoded safely.');
        }
        if (function_exists('imagedestroy')) {
            @imagedestroy($gdRes);
        }

        return [
            'ok' => true,
            'bytes' => $bytes,
            'mime' => $detectedMime,
            'ext' => $ext,
            'original_name' => $safeOriginalName,
            'sha256' => hash('sha256', $bytes),
            'error' => null,
        ];
    }

    /**
     * Strict validator for printing/artwork uploads supporting customer documents & print formats
     * (PDF, JPG, JPEG, PNG, WEBP, DOC, DOCX, TIFF, TIF, CDR, AI, PSD, ZIP).
     * Delegates PDF and raster images to validateSupportingDocumentFile() and enforces filename safety,
     * magic signatures, active-script blocking, and fileinfo MIME checks on design/office formats.
     *
     * @return array{ok:bool,bytes:?string,mime:string,ext:string,original_name:string,sha256:string,error:?string}
     */
    public static function validatePrintingDocumentFile(
        array $uploadedFile,
        int $maxBytes = 15728640,
        array $allowedExts = ['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png', 'webp', 'tiff', 'tif', 'cdr', 'ai', 'psd', 'zip']
    ): array {
        self::assertFileInfoAvailable();

        $fail = static fn (string $msg): array => [
            'ok' => false,
            'bytes' => null,
            'mime' => '',
            'ext' => '',
            'original_name' => '',
            'sha256' => '',
            'error' => $msg,
        ];

        $errCode = (int)($uploadedFile['error'] ?? UPLOAD_ERR_NO_FILE);
        if ($errCode !== UPLOAD_ERR_OK) {
            return $fail(self::uploadErrorMessage($errCode));
        }

        $tmpPath = (string)($uploadedFile['tmp_name'] ?? '');
        if ($tmpPath === '' || is_link($tmpPath) || !is_file($tmpPath) || !is_readable($tmpPath)) {
            return $fail('Uploaded file could not be read securely on the server.');
        }

        try {
            $safeOriginalName = self::validateUploadedFilename((string)($uploadedFile['name'] ?? ''), $allowedExts);
        } catch (Throwable $e) {
            return $fail($e->getMessage());
        }

        $ext = strtolower((string)pathinfo($safeOriginalName, PATHINFO_EXTENSION));
        if (in_array($ext, ['pdf', 'jpg', 'jpeg', 'png', 'webp'], true)) {
            return self::validateSupportingDocumentFile($uploadedFile, $maxBytes, [$ext]);
        }

        $reportedSize = (int)($uploadedFile['size'] ?? 0);
        if ($reportedSize <= 0 || $reportedSize > $maxBytes) {
            return $fail('Uploaded file exceeds maximum allowed size of ' . (int)round($maxBytes / 1048576) . 'MB.');
        }

        $bytes = @file_get_contents($tmpPath);
        if (!is_string($bytes)) {
            return $fail('Failed to read uploaded file contents.');
        }
        $actualLen = strlen($bytes);
        if ($actualLen < self::MIN_SUPPORTING_DOC_BYTES || $actualLen > $maxBytes) {
            return $fail('Uploaded file byte length is invalid or exceeds size limit.');
        }

        $headSample = ltrim(substr($bytes, 0, 512));
        if (
            stripos($headSample, '<svg') !== false
            || stripos($headSample, '<!doctype html') !== false
            || stripos($headSample, '<html') !== false
            || stripos($headSample, '<script') !== false
            || stripos($headSample, '<?php') !== false
        ) {
            return $fail('Active markup or script payloads are blocked for security.');
        }

        $detectedMime = self::detectBufferMime($bytes);
        $blockedMimes = [
            'application/x-php',
            'text/x-php',
            'application/x-httpd-php',
            'text/html',
            'application/xhtml+xml',
            'application/javascript',
            'text/javascript',
            'image/svg+xml',
            'application/x-executable',
            'application/x-dosexec',
            'application/x-sh',
            'text/x-shellscript',
        ];
        if (in_array($detectedMime, $blockedMimes, true)) {
            return $fail('Executable or script files are blocked for security.');
        }

        // Verify expected binary header / magic signatures per printing format
        $sigOk = match ($ext) {
            'docx', 'zip' => str_starts_with($bytes, "PK\x03\x04"),
            'doc' => str_starts_with($bytes, "\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1")
                || str_starts_with($bytes, "PK\x03\x04")
                || str_starts_with($headSample, "{\\rtf"),
            'tiff', 'tif' => str_starts_with($bytes, "II*\x00") || str_starts_with($bytes, "MM\x00*"),
            'psd' => str_starts_with($bytes, '8BPS'),
            'ai' => str_starts_with($bytes, '%PDF-') || str_starts_with($bytes, '%!PS-Adobe'),
            'cdr' => str_starts_with($bytes, 'RIFF') || str_starts_with($bytes, "PK\x03\x04"),
            default => false,
        };
        if (!$sigOk) {
            return $fail('Uploaded .' . strtoupper($ext) . ' file failed format signature verification.');
        }

        return [
            'ok' => true,
            'bytes' => $bytes,
            'mime' => $detectedMime !== '' ? $detectedMime : 'application/octet-stream',
            'ext' => $ext,
            'original_name' => $safeOriginalName,
            'sha256' => hash('sha256', $bytes),
            'error' => null,
        ];
    }

    /**
     * Unified private upload pipeline (Phase 6C) using strict validation, .tmp staging,
     * atomic promote, SHA-256 checksum verification, rollback cleanup on DB errors,
     * and Phase 6B uploaded_documents schema metadata.
     */
    public static function storeUploadedDocument(
        Database $db,
        array $uploadedFile,
        string $userId,
        array $options = []
    ): array {
        $documentType = substr(preg_replace('/[^a-zA-Z0-9_-]/', '_', (string)($options['document_type'] ?? 'supporting_document')) ?: 'supporting_document', 0, 64);
        $applicationDomain = isset($options['application_domain']) && $options['application_domain'] !== ''
            ? substr(trim((string)$options['application_domain']), 0, 40)
            : null;
        $applicationId = isset($options['application_id']) && $options['application_id'] !== ''
            ? substr(trim((string)$options['application_id']), 0, 64)
            : null;
        $subdir = (string)($options['subdir'] ?? 'uploads');
        $prefix = preg_replace('/[^a-zA-Z0-9_-]/', '_', (string)($options['prefix'] ?? $documentType)) ?: 'doc';
        $fileUrlPrefix = (string)($options['file_url_prefix'] ?? '/api/customer/document/');
        $maxBytes = max(1024, (int)($options['max_bytes'] ?? self::MAX_SUPPORTING_DOC_BYTES));
        $allowedExts = is_array($options['allowed_exts'] ?? null) && !empty($options['allowed_exts'])
            ? array_values($options['allowed_exts'])
            : ['pdf', 'jpg', 'jpeg', 'png', 'webp'];
        $allowPrinting = !empty($options['allow_printing_formats']);

        $validation = $allowPrinting
            ? self::validatePrintingDocumentFile($uploadedFile, $maxBytes, $allowedExts)
            : self::validateSupportingDocumentFile($uploadedFile, $maxBytes, $allowedExts);

        if (!$validation['ok'] || !is_string($validation['bytes'])) {
            throw new \InvalidArgumentException($validation['error'] ?? 'Invalid document upload.');
        }

        $bytes = $validation['bytes'];
        $sha256 = $validation['sha256'];
        $ext = $validation['ext'];
        $mime = $validation['mime'];
        $origName = $validation['original_name'];
        $byteSize = strlen($bytes);

        $tmpSub = self::getStorageSubdir('.tmp');
        $destSub = self::getStorageSubdir($subdir);
        $ym = date('Y') . '/' . date('m');
        $targetDir = $destSub['dir'] . '/' . $ym;
        self::hardenPrivateDirectory($targetDir);

        $docId = Security::generateUuid();
        $storedName = $prefix . '_' . date('YmdHis') . '_' . bin2hex(random_bytes(8)) . '.' . $ext;
        $relPath = $destSub['rel_prefix'] . '/' . $ym . '/' . $storedName;
        $destPath = $destSub['root'] . '/' . $relPath;
        $tmpFile = $tmpSub['dir'] . '/up_' . $docId . '_' . bin2hex(random_bytes(4)) . '.part';

        self::writeStagedFile($tmpFile, $bytes);
        self::promoteAndVerifyFile($tmpFile, $destPath, $sha256, $byteSize);

        $controlledUrl = rtrim($fileUrlPrefix, '/') . '/' . $docId;
        $hasExtCols = self::hasUploadedDocsPhase6BColumns($db);

        try {
            if ($hasExtCols) {
                $db->execute(
                    'INSERT INTO uploaded_documents
                     (id, user_id, document_type, original_name, stored_name, mime_type, file_size, file_path, file_url, application_domain, application_id, sha256_hash, storage_root_key, relative_path, linked_at, created_at)
                     VALUES (:id, :uid, :dtype, :oname, :sname, :mime, :sz, :fpath, :furl, :adom, :aid, :sha, :rkey, :rpath, :lat, NOW())',
                    [
                        'id' => $docId,
                        'uid' => $userId,
                        'dtype' => $documentType,
                        'oname' => $origName,
                        'sname' => $storedName,
                        'mime' => $mime,
                        'sz' => $byteSize,
                        'fpath' => $destPath,
                        'furl' => $controlledUrl,
                        'adom' => $applicationDomain,
                        'aid' => $applicationId,
                        'sha' => $sha256,
                        'rkey' => $destSub['root_key'],
                        'rpath' => $relPath,
                        'lat' => $applicationId !== null ? date('Y-m-d H:i:s') : null,
                    ]
                );
            } else {
                $db->execute(
                    'INSERT INTO uploaded_documents
                     (id, user_id, document_type, original_name, stored_name, mime_type, file_size, file_path, file_url, created_at)
                     VALUES (:id, :uid, :dtype, :oname, :sname, :mime, :sz, :fpath, :furl, NOW())',
                    [
                        'id' => $docId,
                        'uid' => $userId,
                        'dtype' => $documentType,
                        'oname' => $origName,
                        'sname' => $storedName,
                        'mime' => $mime,
                        'sz' => $byteSize,
                        'fpath' => $destPath,
                        'furl' => $controlledUrl,
                    ]
                );
            }
        } catch (Throwable $e) {
            @unlink($destPath);
            throw $e;
        }

        return [
            'id' => $docId,
            'user_id' => $userId,
            'document_type' => $documentType,
            'original_name' => $origName,
            'mime_type' => $mime,
            'file_size' => $byteSize,
            'sha256_hash' => $sha256,
            'storage_root_key' => $destSub['root_key'],
            'relative_path' => $relPath,
            'application_domain' => $applicationDomain,
            'application_id' => $applicationId,
            'file_url' => $controlledUrl,
        ];
    }

    /**
     * Backward-compatible wrapper around storeUploadedDocument().
     */
    public static function storeSupportingDocument(
        Database $db,
        array $uploadedFile,
        string $userId,
        string $documentType = 'supporting_document',
        ?string $applicationDomain = null,
        ?string $applicationId = null,
        int $maxBytes = self::MAX_SUPPORTING_DOC_BYTES
    ): array {
        return self::storeUploadedDocument($db, $uploadedFile, $userId, [
            'document_type' => $documentType,
            'application_domain' => $applicationDomain,
            'application_id' => $applicationId,
            'max_bytes' => $maxBytes,
            'file_url_prefix' => '/api/documents/',
        ]);
    }

    /**
     * Stores an enrolment sample guide document into hardened private storage via staged write + checksum verification.
     */
    public static function storeEnrolmentSampleFile(
        Database $db,
        array $uploadedFile,
        string $serviceKey,
        string $title,
        string $description,
        string $adminId
    ): array {
        $validation = self::validateSupportingDocumentFile(
            $uploadedFile,
            10485760,
            ['jpg', 'jpeg', 'png', 'webp', 'pdf']
        );
        if (!$validation['ok'] || !is_string($validation['bytes'])) {
            throw new \InvalidArgumentException($validation['error'] ?? 'Invalid sample document.');
        }

        $bytes = $validation['bytes'];
        $sha256 = $validation['sha256'];
        $ext = $validation['ext'];
        $mime = $validation['mime'];
        $origName = $validation['original_name'];
        $byteSize = strlen($bytes);

        $tmpSub = self::getStorageSubdir('.tmp');
        $sampleSub = self::getStorageSubdir('enrolment_samples');
        $ym = date('Y') . '/' . date('m');
        $targetDir = $sampleSub['dir'] . '/' . $ym;
        self::hardenPrivateDirectory($targetDir);

        $sampleId = Security::generateUuid();
        $safeKey = preg_replace('/[^a-zA-Z0-9_-]/', '_', $serviceKey) ?: 'enrolment';
        $storedName = 'sample_' . $safeKey . '_' . date('YmdHis') . '_' . bin2hex(random_bytes(6)) . '.' . $ext;
        $relPath = 'enrolment_samples/' . $ym . '/' . $storedName;
        $destPath = $sampleSub['root'] . '/' . $relPath;
        $tmpFile = $tmpSub['dir'] . '/smp_' . $sampleId . '_' . bin2hex(random_bytes(4)) . '.part';

        self::writeStagedFile($tmpFile, $bytes);
        self::promoteAndVerifyFile($tmpFile, $destPath, $sha256, $byteSize);

        $finalTitle = trim($title) !== '' ? substr(trim($title), 0, 190) : pathinfo($origName, PATHINFO_FILENAME);

        try {
            $db->execute(
                'INSERT INTO enrolment_sample_documents (id, service_key, title, description, original_name, stored_name, mime_type, file_size, file_path, is_active, created_by, created_at)
                 VALUES (:id, :sk, :title, :desc, :oname, :sname, :mime, :sz, :fpath, 1, :cby, NOW())',
                [
                    'id' => $sampleId,
                    'sk' => $serviceKey,
                    'title' => $finalTitle,
                    'desc' => $description,
                    'oname' => $origName,
                    'sname' => $storedName,
                    'mime' => $mime,
                    'sz' => $byteSize,
                    'fpath' => $destPath,
                    'cby' => $adminId,
                ]
            );
        } catch (Throwable $e) {
            @unlink($destPath);
            throw $e;
        }

        return [
            'id' => $sampleId,
            'service_key' => $serviceKey,
            'title' => $finalTitle,
            'description' => $description,
            'original_name' => $origName,
            'mime_type' => $mime,
            'file_size' => $byteSize,
            'is_active' => true,
            'file_url' => '/api/enrolments/sample/' . $sampleId,
        ];
    }

    /**
     * Validates that all referenced uploaded_documents exist, belong to the caller (when $requireOwned),
     * resolve safely inside approved storage roots (matching recorded SHA-256 if present),
     * and are not already bound to a different application/domain.
     *
     * @return array<int, array<string, mixed>> Ordered list matching clean $docIds
     */
    public static function validateDocumentsForLinking(
        Database $db,
        string $userId,
        array $docIds,
        ?string $applicationDomain = null,
        ?string $applicationId = null,
        bool $requireOwned = true,
        bool $forUpdate = false
    ): array {
        $cleanIds = [];
        foreach ($docIds as $did) {
            if (is_string($did) || is_int($did)) {
                $val = trim((string)$did);
                if ($val !== '' && !in_array($val, $cleanIds, true)) {
                    $cleanIds[] = $val;
                }
            }
        }
        if (empty($cleanIds)) {
            return [];
        }

        $placeholders = [];
        $params = [];
        foreach ($cleanIds as $idx => $did) {
            $ph = ':ldid_' . $idx;
            $placeholders[] = $ph;
            $params['ldid_' . $idx] = $did;
        }

        $sql = 'SELECT * FROM uploaded_documents WHERE id IN (' . implode(', ', $placeholders) . ')';
        if ($requireOwned) {
            $sql .= ' AND user_id = :luid';
            $params['luid'] = $userId;
        }
        if ($forUpdate) {
            $sql .= ' FOR UPDATE';
        }

        $rows = $db->fetchAll($sql, $params);
        $byId = [];
        foreach ($rows as $r) {
            $byId[(string)$r['id']] = $r;
        }

        if (count($byId) !== count($cleanIds)) {
            throw new \InvalidArgumentException('One or more referenced documents were not found or do not belong to your account.');
        }

        $hasExtCols = self::hasUploadedDocsPhase6BColumns($db);
        $ordered = [];
        foreach ($cleanIds as $cid) {
            $row = $byId[$cid];
            $resolved = self::resolveStoredFilePath($row);
            if ($resolved === null) {
                throw new \InvalidArgumentException('One or more uploaded documents are missing from secure storage. Please re-upload and retry.');
            }
            $recordedSha = trim((string)($row['sha256_hash'] ?? ''));
            if ($recordedSha !== '') {
                $actualSha = @hash_file('sha256', $resolved['path']);
                if (!is_string($actualSha) || !hash_equals($recordedSha, $actualSha)) {
                    throw new \InvalidArgumentException('One or more uploaded documents failed integrity verification. Please re-upload.');
                }
            }
            if ($hasExtCols && !empty($row['application_id'])) {
                $existingDom = (string)($row['application_domain'] ?? '');
                $existingAid = (string)$row['application_id'];
                if ($applicationId === null || $existingAid !== $applicationId || ($applicationDomain !== null && $existingDom !== $applicationDomain)) {
                    throw new \RuntimeException('One or more selected documents are already linked to another application.');
                }
            }
            $row['_resolved_path'] = $resolved['path'];
            $row['_resolved_is_legacy'] = $resolved['is_legacy'];
            $ordered[] = $row;
        }

        return $ordered;
    }

    /**
     * Atomically binds validated uploaded_documents rows to a target application/order/ticket.
     * Re-verifies ownership, file presence, and non-reuse inside an InnoDB transaction lock.
     *
     * @return array<int, array<string, mixed>>
     */
    public static function linkUploadedDocuments(
        Database $db,
        string $userId,
        array $docIds,
        string $applicationDomain,
        string $applicationId,
        bool $requireOwned = true
    ): array {
        $cleanIds = [];
        foreach ($docIds as $did) {
            $val = trim((string)$did);
            if ($val !== '' && !in_array($val, $cleanIds, true)) {
                $cleanIds[] = $val;
            }
        }
        if (empty($cleanIds)) {
            return [];
        }

        $dom = substr(trim($applicationDomain), 0, 40);
        $aid = substr(trim($applicationId), 0, 64);

        return $db->withTransaction(function (Database $tx) use ($userId, $cleanIds, $dom, $aid, $requireOwned): array {
            $rows = self::validateDocumentsForLinking($tx, $userId, $cleanIds, $dom, $aid, $requireOwned, true);
            $hasExtCols = self::hasUploadedDocsPhase6BColumns($tx);

            if ($hasExtCols) {
                foreach ($rows as $r) {
                    if (empty($r['application_id'])) {
                        $tx->execute(
                            'UPDATE uploaded_documents
                             SET application_domain = :dom,
                                 application_id = :aid,
                                 linked_at = COALESCE(linked_at, NOW())
                             WHERE id = :id AND application_id IS NULL',
                            ['dom' => $dom, 'aid' => $aid, 'id' => $r['id']]
                        );
                    }
                }
            }

            return $rows;
        });
    }

    /**
     * Extracts an internal uploaded_documents ID from a raw ID string, object, or controlled endpoint URL.
     */
    public static function extractDocumentIdFromValue(mixed $value): ?string
    {
        if (is_array($value)) {
            if (!empty($value['id']) && is_string($value['id'])) {
                return trim($value['id']) ?: null;
            }
            $urlCand = $value['file_url'] ?? $value['url'] ?? '';
            return is_string($urlCand) ? self::extractDocumentIdFromValue($urlCand) : null;
        }
        if (!is_string($value)) {
            return null;
        }
        $trim = trim($value);
        if ($trim === '') {
            return null;
        }
        // Raw UUID or safe ID token
        if (preg_match('/^[a-zA-Z0-9_-]{8,64}$/', $trim) === 1) {
            return $trim;
        }
        $path = parse_url($trim, PHP_URL_PATH);
        if (!is_string($path)) {
            $path = $trim;
        }
        if (preg_match('#/api/(?:modifications/document|enrolments/document|verification/document|additional-services/document|customer/document|printing/files|documents)/([a-zA-Z0-9_-]{8,64})/?$#', $path, $m) === 1) {
            return $m[1];
        }
        return null;
    }

    /**
     * Streams a validated uploaded/sample document file using safe MIME and attachment/inline framing.
     */
    public static function streamUploadedFile(array $docRow, string $resolvedPath, string $defaultDisposition = 'inline'): void
    {
        if ($resolvedPath === '' || is_link($resolvedPath) || !is_file($resolvedPath) || !is_readable($resolvedPath)) {
            Response::notFound('Document file missing from secure storage.');
        }

        $origName = basename((string)($docRow['original_name'] ?? 'document'));
        $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '_', $origName) ?: 'document';
        $safeName = ltrim($safeName, '.') ?: 'document';
        $ext = strtolower((string)pathinfo($safeName, PATHINFO_EXTENSION));

        $rawMime = strtolower(trim((string)($docRow['mime_type'] ?? '')));
        $inlineSafeMimes = [
            'application/pdf' => 'application/pdf',
            'image/jpeg' => 'image/jpeg',
            'image/png' => 'image/png',
            'image/webp' => 'image/webp',
        ];

        $isInlineSafe = isset($inlineSafeMimes[$rawMime]) && in_array($ext, ['pdf', 'jpg', 'jpeg', 'png', 'webp'], true);
        $contentType = $isInlineSafe ? $inlineSafeMimes[$rawMime] : 'application/octet-stream';
        $disposition = ($isInlineSafe && $defaultDisposition === 'inline') ? 'inline' : 'attachment';

        header('Content-Type: ' . $contentType);
        header('Content-Length: ' . (string)filesize($resolvedPath));
        header('Content-Disposition: ' . $disposition . '; filename="' . $safeName . '"');
        header('Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0');
        header('Pragma: no-cache');
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: SAMEORIGIN');
        readfile($resolvedPath);
        exit;
    }

    /**
     * Records a document upload, linking, or review audit event into audit_logs.
     */
    public static function recordDocumentAudit(
        Database $db,
        array $actor,
        string $action,
        array $details = [],
        ?string $ipAddress = null
    ): void {
        try {
            $db->execute(
                'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
                 VALUES (:id, :uid, :email, :act, :det, :ip, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'uid' => (string)($actor['id'] ?? ''),
                    'email' => (string)($actor['email'] ?? ''),
                    'act' => substr($action, 0, 120),
                    'det' => json_encode($details, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                    'ip' => $ipAddress ?? ($_SERVER['REMOTE_ADDR'] ?? '127.0.0.1'),
                ]
            );
        } catch (Throwable) {
        }
    }

    /**
     * Downloads a remote provider PDF URL with strict HTTPS enforcement, private/reserved IP blocking,
     * no redirect following, and %PDF- validation.
     *
     * Downloads a remote provider PDF safely over HTTPS with SSRF protections.
     *
     * @return array{ok:bool,bytes:?string,mime:string,error:?string}
     */
    public static function downloadRemotePdfSafely(string $url, array $headers = [], int $timeout = 30): array
    {
        $res = self::downloadRemoteDocumentSafely($url, $headers, false, $timeout);
        return [
            'ok' => $res['ok'],
            'bytes' => $res['bytes'],
            'mime' => $res['mime'] ?: 'application/pdf',
            'error' => $res['error'],
        ];
    }

    /**
     * Downloads a remote provider result document (PDF or optional verified JPEG/PNG/WEBP image)
     * safely over HTTPS with SSRF IP-range protections and no unsafe open redirects.
     *
     * @return array{ok:bool,bytes:?string,mime:string,ext:string,error:?string}
     */
    public static function downloadRemoteDocumentSafely(string $url, array $headers = [], bool $allowImages = true, int $timeout = 30): array
    {
        $cleanUrl = trim($url);
        if ($cleanUrl === '' || !filter_var($cleanUrl, FILTER_VALIDATE_URL)) {
            return ['ok' => false, 'bytes' => null, 'mime' => '', 'ext' => '', 'error' => 'Invalid provider document URL.'];
        }

        $parts = parse_url($cleanUrl);
        $scheme = strtolower((string)($parts['scheme'] ?? ''));
        $host = strtolower((string)($parts['host'] ?? ''));
        if ($scheme !== 'https' || $host === '') {
            return ['ok' => false, 'bytes' => null, 'mime' => '', 'ext' => '', 'error' => 'Only HTTPS provider document URLs are permitted.'];
        }
        if (in_array($host, ['localhost', '127.0.0.1', '::1', '0.0.0.0', '169.254.169.254'], true)) {
            return ['ok' => false, 'bytes' => null, 'mime' => '', 'ext' => '', 'error' => 'Blocked unsafe internal document host.'];
        }

        $ips = @gethostbynamel($host);
        if (!is_array($ips) || count($ips) === 0) {
            return ['ok' => false, 'bytes' => null, 'mime' => '', 'ext' => '', 'error' => 'Provider document host could not be resolved.'];
        }
        foreach ($ips as $ip) {
            if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
                return ['ok' => false, 'bytes' => null, 'mime' => '', 'ext' => '', 'error' => 'Blocked private or reserved document host IP.'];
            }
        }

        $acceptHeader = $allowImages
            ? 'Accept: application/pdf,image/jpeg,image/png,image/webp,application/octet-stream'
            : 'Accept: application/pdf,application/octet-stream';

        $ch = curl_init($cleanUrl);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_MAXREDIRS => 0,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_HTTPHEADER => array_merge([$acceptHeader], $headers),
        ]);
        $body = curl_exec($ch);
        $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlErr = curl_error($ch);
        curl_close($ch);

        if ($curlErr !== '' || !is_string($body) || $httpCode < 200 || $httpCode >= 300) {
            return ['ok' => false, 'bytes' => null, 'mime' => '', 'ext' => '', 'error' => 'Provider result file could not be downloaded at this time.'];
        }

        if (!$allowImages || str_starts_with(ltrim($body), '%PDF-')) {
            $pdfVal = self::validatePdfBytes($body, 'application/pdf');
            return [
                'ok' => !empty($pdfVal['ok']),
                'bytes' => $pdfVal['bytes'],
                'mime' => 'application/pdf',
                'ext' => !empty($pdfVal['ok']) ? 'pdf' : '',
                'error' => $pdfVal['error'],
            ];
        }

        $imgVal = self::validateProviderImageBytes($body, '');
        if (!empty($imgVal['ok'])) {
            return $imgVal;
        }

        // Fall back to PDF validator error if neither valid PDF nor valid image
        $pdfVal = self::validatePdfBytes($body, 'application/pdf');
        return [
            'ok' => false,
            'bytes' => null,
            'mime' => $imgVal['mime'] ?: ($pdfVal['mime'] ?: ''),
            'ext' => '',
            'error' => $imgVal['error'] ?: ($pdfVal['error'] ?: 'Remote provider document is not a supported PDF or raster image.'),
        ];
    }

    /**
     * Extracts and persists official provider result PDFs/images + tracking ID + details onto
     * modification_requests or enrolment_orders cleanly and idempotently.
     */
    public static function syncFromProviderPayload(
        Database $db,
        string $domain,
        array $recordRow,
        array $providerRes,
        array $downloadHeaders = []
    ): array {
        $table = $domain === 'enrolment' ? 'enrolment_orders' : 'modification_requests';
        $recordId = (string)$recordRow['id'];
        $userId = (string)$recordRow['user_id'];
        $refNum = (string)($recordRow['request_number'] ?? $recordRow['order_number'] ?? $recordId);
        $provRef = (string)($providerRes['provider_reference'] ?? $recordRow['provider_reference'] ?? '');

        $extracted = self::extractProviderResult($providerRes);
        $trackingId = $extracted['tracking_id'] ?: ($recordRow['provider_tracking_id'] ?? null);
        $details = $extracted['result_details'];

        $existingPayload = json_decode((string)($recordRow['result_payload'] ?? ''), true);
        if (!is_array($existingPayload)) {
            $existingPayload = [];
        }
        $mergedDetails = array_merge($existingPayload, $details);

        $provStatusLower = strtolower(trim((string)($providerRes['status'] ?? $providerRes['provider_status'] ?? $recordRow['status'] ?? '')));
        $forceRelease = !FulfilmentRouterService::isInternalManualOrder($recordRow)
            && in_array($provStatusLower, ['completed', 'verified', 'successful'], true);

        $existingDocId = trim((string)($recordRow['result_document_id'] ?? ''));
        $storedDoc = null;
        $lastRetrievalError = null;
        $retrievalStatus = $existingDocId !== '' ? 'ready' : 'unavailable';

        $needsDoc = ($existingDocId === '');
        if (!$needsDoc && $existingDocId !== '') {
            $existingDocRow = $db->fetchOne('SELECT * FROM identity_result_documents WHERE id = :id LIMIT 1', ['id' => $existingDocId]);
            if (!$existingDocRow || ($existingDocRow['retrieval_status'] ?? '') !== 'ready' || self::resolveStoredFilePath($existingDocRow) === null) {
                $needsDoc = true;
            } elseif ($forceRelease && !empty($existingDocRow['is_provider_issued']) && self::hasResultDocsPhase6BColumns($db) && ($existingDocRow['release_status'] ?? 'locked') !== 'released') {
                self::setDocumentReleaseState($db, $existingDocId, 'released');
            }
        }

        if ($needsDoc) {
            foreach ($extracted['extracted_files'] as $ef) {
                $efKey = strtolower(trim((string)($ef['key'] ?? 'official_result')));
                $declaredMime = strtolower(trim((string)($ef['mime'] ?? '')));
                $rawB64Head = ltrim((string)($ef['base64'] ?? ''));
                $looksLikeImage = str_starts_with($declaredMime, 'image/')
                    || str_contains($efKey, 'image')
                    || preg_match('/^(data:image\/|\/9j\/|iVBOR|UklGR)/i', $rawB64Head) === 1;

                $decoded = null;
                if ($looksLikeImage) {
                    $decoded = self::decodeAndValidateProviderImageBase64((string)$ef['base64'], $declaredMime);
                } else {
                    $decoded = self::decodeAndValidatePdfBase64((string)$ef['base64'], $declaredMime !== '' ? $declaredMime : 'application/pdf');
                    if (empty($decoded['ok'])) {
                        $imgFallback = self::decodeAndValidateProviderImageBase64((string)$ef['base64'], $declaredMime === 'application/pdf' ? '' : $declaredMime);
                        if (!empty($imgFallback['ok'])) {
                            $decoded = $imgFallback;
                        }
                    }
                }

                if (!empty($decoded['ok']) && is_string($decoded['bytes'])) {
                    $resolvedMime = (string)($decoded['mime'] ?? 'application/pdf');
                    $resolvedExt = (string)($decoded['ext'] ?? ($resolvedMime === 'application/pdf' ? 'pdf' : 'jpg'));
                    try {
                        $persisted = self::persistProviderResultBytes(
                            $db,
                            $domain,
                            $recordId,
                            $userId,
                            $decoded['bytes'],
                            'provider_base64',
                            true,
                            self::sanitizeResultFilename($refNum . '_' . ($ef['key'] ?? 'official_result') . '.' . $resolvedExt, $resolvedExt),
                            (string)($ef['key'] ?? 'provider_base64'),
                            $provRef !== '' ? $provRef : null,
                            $trackingId ? (string)$trackingId : null,
                            null,
                            $forceRelease,
                            $resolvedMime
                        );
                        if ($storedDoc === null) {
                            $storedDoc = $persisted;
                            $retrievalStatus = 'ready';
                            $lastRetrievalError = null;
                        } elseif (($persisted['id'] ?? '') !== ($storedDoc['id'] ?? '') && empty($mergedDetails['secondary_document_id'])) {
                            $mergedDetails['secondary_document_id'] = $persisted['id'];
                            $mergedDetails['secondary_document_label'] = ($ef['key'] ?? '') === 'premium_slip_base64'
                                ? 'Official Premium NIN Slip'
                                : 'Secondary Provider Document';
                        }
                    } catch (Throwable $e) {
                        if ($storedDoc === null) {
                            $lastRetrievalError = $e->getMessage();
                        }
                    }
                } else {
                    if ($storedDoc === null) {
                        $lastRetrievalError = $decoded['error'] ?? 'Invalid provider base64 document';
                    }
                }
            }

            if ($storedDoc === null && !empty($extracted['result_urls'])) {
                foreach ($extracted['result_urls'] as $rUrl) {
                    $remote = self::downloadRemoteDocumentSafely((string)$rUrl, $downloadHeaders, true);
                    if (!empty($remote['ok']) && is_string($remote['bytes'])) {
                        $resolvedMime = (string)($remote['mime'] ?? 'application/pdf');
                        $resolvedExt = (string)($remote['ext'] ?? ($resolvedMime === 'application/pdf' ? 'pdf' : 'jpg'));
                        try {
                            $storedDoc = self::persistProviderResultBytes(
                                $db,
                                $domain,
                                $recordId,
                                $userId,
                                $remote['bytes'],
                                'provider_url',
                                true,
                                self::sanitizeResultFilename($refNum . '_official_result.' . $resolvedExt, $resolvedExt),
                                'provider_url',
                                $provRef !== '' ? $provRef : null,
                                $trackingId ? (string)$trackingId : null,
                                null,
                                $forceRelease,
                                $resolvedMime
                            );
                            $retrievalStatus = 'ready';
                            $lastRetrievalError = null;
                            break;
                        } catch (Throwable $e) {
                            $lastRetrievalError = $e->getMessage();
                        }
                    } else {
                        $lastRetrievalError = $remote['error'] ?? 'Failed to fetch provider result document URL';
                    }
                }
            }

            if ($storedDoc === null && $lastRetrievalError !== null) {
                $retrievalStatus = 'failed';
            }
        }

        // Persist genuine provider subject photograph separately (NEVER overwrites result_document_id PDF slip)
        $existingPhotoDocId = trim((string)($mergedDetails['photo_document_id'] ?? ''));
        $hasValidPhotoDoc = false;
        if ($existingPhotoDocId !== '') {
            $existingPhotoRow = $db->fetchOne(
                'SELECT * FROM identity_result_documents WHERE id = :id AND domain = :dom AND record_id = :rid AND retrieval_status = "ready" LIMIT 1',
                ['id' => $existingPhotoDocId, 'dom' => $domain, 'rid' => $recordId]
            );
            if ($existingPhotoRow && self::resolveStoredFilePath($existingPhotoRow) !== null) {
                $hasValidPhotoDoc = true;
                if ($forceRelease && !empty($existingPhotoRow['is_provider_issued']) && self::hasResultDocsPhase6BColumns($db) && ($existingPhotoRow['release_status'] ?? 'locked') !== 'released') {
                    self::setDocumentReleaseState($db, $existingPhotoDocId, 'released');
                }
            }
        }

        if (!$hasValidPhotoDoc && (!empty($extracted['extracted_photos']) || !empty($extracted['photo_urls']))) {
            $photoDoc = null;
            foreach ((array)($extracted['extracted_photos'] ?? []) as $ep) {
                $decodedPhoto = self::decodeAndValidateProviderImageBase64((string)($ep['base64'] ?? ''), (string)($ep['mime'] ?? ''));
                if (!empty($decodedPhoto['ok']) && is_string($decodedPhoto['bytes'])) {
                    $photoMime = (string)($decodedPhoto['mime'] ?? 'image/jpeg');
                    $photoExt = (string)($decodedPhoto['ext'] ?? 'jpg');
                    try {
                        $photoDoc = self::persistProviderResultBytes(
                            $db,
                            $domain,
                            $recordId,
                            $userId,
                            $decodedPhoto['bytes'],
                            'provider_base64',
                            true,
                            self::sanitizeResultFilename($refNum . '_photo.' . $photoExt, $photoExt),
                            'provider_photo',
                            $provRef !== '' ? $provRef : null,
                            $trackingId ? (string)$trackingId : null,
                            null,
                            $forceRelease,
                            $photoMime
                        );
                        break;
                    } catch (Throwable) {
                        $photoDoc = null;
                    }
                }
            }
            if ($photoDoc === null && !empty($extracted['photo_urls'])) {
                foreach ((array)$extracted['photo_urls'] as $pUrl) {
                    $remotePhoto = self::downloadRemoteDocumentSafely((string)$pUrl, $downloadHeaders, true);
                    $remMime = strtolower(trim((string)($remotePhoto['mime'] ?? '')));
                    if (!empty($remotePhoto['ok']) && is_string($remotePhoto['bytes']) && str_starts_with($remMime, 'image/')) {
                        $photoExt = (string)($remotePhoto['ext'] ?? 'jpg');
                        try {
                            $photoDoc = self::persistProviderResultBytes(
                                $db,
                                $domain,
                                $recordId,
                                $userId,
                                $remotePhoto['bytes'],
                                'provider_url',
                                true,
                                self::sanitizeResultFilename($refNum . '_photo.' . $photoExt, $photoExt),
                                'provider_photo',
                                $provRef !== '' ? $provRef : null,
                                $trackingId ? (string)$trackingId : null,
                                null,
                                $forceRelease,
                                $remMime
                            );
                            break;
                        } catch (Throwable) {
                            $photoDoc = null;
                        }
                    }
                }
            }
            if ($photoDoc !== null && !empty($photoDoc['id'])) {
                $mergedDetails['photo_document_id'] = (string)$photoDoc['id'];
            }
        }

        $updateSets = [
            'provider_tracking_id = :trk',
            'result_payload = :rp',
            'updated_at = NOW()',
        ];
        $params = [
            'trk' => $trackingId ?: null,
            'rp' => !empty($mergedDetails) ? json_encode($mergedDetails, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) : ($recordRow['result_payload'] ?? null),
            'id' => $recordId,
        ];

        if ($storedDoc !== null) {
            $updateSets[] = 'result_document_id = :docid';
            $updateSets[] = 'result_source = :rsrc';
            $updateSets[] = 'result_retrieval_status = "ready"';
            $updateSets[] = 'result_retrieval_error = NULL';
            $updateSets[] = 'result_retrieved_at = NOW()';
            $params['docid'] = $storedDoc['id'];
            $params['rsrc'] = $storedDoc['document_source'];
        } elseif ($needsDoc) {
            $updateSets[] = 'result_retrieval_status = :rstat';
            $updateSets[] = 'result_retrieval_error = :rerr';
            $params['rstat'] = $retrievalStatus;
            $params['rerr'] = $lastRetrievalError;
        }

        try {
            $db->execute("UPDATE `{$table}` SET " . implode(', ', $updateSets) . " WHERE id = :id", $params);
        } catch (Throwable) {
        }

        return [
            'document' => $storedDoc,
            'tracking_id' => $trackingId,
            'result_details' => $mergedDetails,
            'retrieval_status' => $retrievalStatus,
            'retrieval_error' => $lastRetrievalError,
        ];
    }

    /**
     * Extracts, validates (%PDF-), persists privately, and optionally releases the official
     * provider PDF slip for a verification_records entry across all provider response formats.
     *
     * @return array{document:?array,retrieval_status:string,retrieval_error:?string,has_pdf_candidate:bool}
     */
    public static function syncVerificationPdfFromProvider(
        Database $db,
        array $recordRow,
        array $providerPayload,
        array $downloadHeaders = [],
        bool $releaseImmediately = true
    ): array {
        $recordId = trim((string)($recordRow['id'] ?? ''));
        $userId = trim((string)($recordRow['user_id'] ?? ''));
        $refNum = trim((string)($recordRow['reference'] ?? $recordId));
        $provRef = trim((string)($providerPayload['reference'] ?? $recordRow['provider_reference'] ?? $refNum));

        if ($recordId === '' || $userId === '') {
            return [
                'document' => null,
                'retrieval_status' => 'failed',
                'retrieval_error' => 'Missing verification record identifier for PDF persistence.',
                'has_pdf_candidate' => false,
            ];
        }

        $existingDocId = trim((string)($recordRow['result_document_id'] ?? ''));
        if ($existingDocId !== '') {
            $existingDoc = $db->fetchOne('SELECT * FROM identity_result_documents WHERE id = :id LIMIT 1', ['id' => $existingDocId]);
            if ($existingDoc && ($existingDoc['retrieval_status'] ?? '') === 'ready' && self::resolveStoredFilePath($existingDoc) !== null) {
                if ($releaseImmediately && self::hasResultDocsPhase6BColumns($db) && ($existingDoc['release_status'] ?? 'locked') !== 'released') {
                    self::setDocumentReleaseState($db, $existingDocId, 'released');
                    $existingDoc['release_status'] = 'released';
                }
                return [
                    'document' => $existingDoc,
                    'retrieval_status' => 'ready',
                    'retrieval_error' => null,
                    'has_pdf_candidate' => true,
                ];
            }
        }

        $extracted = self::extractProviderResult($providerPayload);
        $files = $extracted['extracted_files'];
        $urls = $extracted['result_urls'];

        // Preserve direct pdf_base64 / pdf_url keys if extractProviderResult didn't capture them
        $directB64 = is_string($providerPayload['pdf_base64'] ?? null) ? trim((string)$providerPayload['pdf_base64']) : '';
        if ($directB64 !== '' && empty($files)) {
            $files[] = ['key' => 'pdf_base64', 'mime' => 'application/pdf', 'base64' => $directB64];
        }
        $directUrl = is_string($providerPayload['pdf_url'] ?? null) ? trim((string)$providerPayload['pdf_url']) : '';
        if ($directUrl !== '' && !in_array($directUrl, $urls, true) && !str_starts_with($directUrl, '/api/')) {
            $urls[] = $directUrl;
        }

        $hasCandidate = !empty($files) || !empty($urls);
        if (!$hasCandidate) {
            return [
                'document' => null,
                'retrieval_status' => 'unavailable',
                'retrieval_error' => null,
                'has_pdf_candidate' => false,
            ];
        }

        $storedDoc = null;
        $lastError = null;
        $trackingId = !empty($extracted['tracking_id']) ? (string)$extracted['tracking_id'] : null;

        foreach ($files as $ef) {
            $decoded = self::decodeAndValidatePdfBase64((string)$ef['base64'], (string)($ef['mime'] ?? 'application/pdf'));
            if (!empty($decoded['ok']) && is_string($decoded['bytes'])) {
                try {
                    $storedDoc = self::persistPdfBytes(
                        $db,
                        'verification',
                        $recordId,
                        $userId,
                        $decoded['bytes'],
                        'provider_base64',
                        true,
                        self::sanitizePdfFilename($refNum . '_official_slip.pdf'),
                        (string)($ef['key'] ?? 'verification_provider_pdf'),
                        $provRef !== '' ? $provRef : null,
                        $trackingId,
                        null,
                        $releaseImmediately
                    );
                    $lastError = null;
                    break;
                } catch (Throwable $e) {
                    $lastError = $e->getMessage();
                    Security::logPrivateError('VerificationPdfPersistBase64', $e, [
                        'record_id' => $recordId,
                        'reference' => $refNum,
                        'key' => $ef['key'] ?? 'pdf_base64',
                    ]);
                }
            } else {
                $lastError = (string)($decoded['error'] ?? 'Provider returned invalid base64 PDF payload.');
                Security::logPrivateError('VerificationPdfDecodeBase64', $lastError, [
                    'record_id' => $recordId,
                    'reference' => $refNum,
                    'key' => $ef['key'] ?? 'pdf_base64',
                ]);
            }
        }

        if ($storedDoc === null && !empty($urls)) {
            foreach ($urls as $rUrl) {
                $remote = self::downloadRemotePdfSafely((string)$rUrl, $downloadHeaders);
                if (!empty($remote['ok']) && is_string($remote['bytes'])) {
                    try {
                        $storedDoc = self::persistPdfBytes(
                            $db,
                            'verification',
                            $recordId,
                            $userId,
                            $remote['bytes'],
                            'provider_url',
                            true,
                            self::sanitizePdfFilename($refNum . '_official_slip.pdf'),
                            'verification_provider_url',
                            $provRef !== '' ? $provRef : null,
                            $trackingId,
                            null,
                            $releaseImmediately
                        );
                        $lastError = null;
                        break;
                    } catch (Throwable $e) {
                        $lastError = $e->getMessage();
                        Security::logPrivateError('VerificationPdfPersistUrl', $e, [
                            'record_id' => $recordId,
                            'reference' => $refNum,
                        ]);
                    }
                } else {
                    $lastError = (string)($remote['error'] ?? 'Failed to download official provider PDF URL.');
                    Security::logPrivateError('VerificationPdfDownloadUrl', $lastError, [
                        'record_id' => $recordId,
                        'reference' => $refNum,
                    ]);
                }
            }
        }

        return [
            'document' => $storedDoc,
            'retrieval_status' => $storedDoc !== null ? 'ready' : 'failed',
            'retrieval_error' => $storedDoc !== null ? null : $lastError,
            'has_pdf_candidate' => true,
        ];
    }

    /**
    /**
     * Stores an Admin-uploaded official result PDF using strict %PDF- validation.
     * Backwards-compatible wrapper for PDF-only callers.
     */
    public static function storeAdminUploadedPdf(
        Database $db,
        string $domain,
        array $recordRow,
        array $uploadedFile,
        string $adminId,
        ?string $trackingId = null
    ): array {
        return self::storeAdminUploadedResultDocument($db, $domain, $recordRow, $uploadedFile, $adminId, $trackingId, false);
    }

    /**
     * Stores an Admin-uploaded official result document (PDF or verified JPG/PNG/WEBP when $allowImages = true)
     * using strict filename/MIME/magic-byte validation, staged upload lifecycle, and concurrency-safe versioning.
     * Strictly sets is_provider_issued = 0.
     */
    public static function storeAdminUploadedResultDocument(
        Database $db,
        string $domain,
        array $recordRow,
        array $uploadedFile,
        string $adminId,
        ?string $trackingId = null,
        bool $allowImages = true
    ): array {
        $errCode = (int)($uploadedFile['error'] ?? UPLOAD_ERR_NO_FILE);
        if (empty($uploadedFile) || $errCode !== UPLOAD_ERR_OK) {
            Response::error($errCode === UPLOAD_ERR_NO_FILE ? 'Please attach a valid official result file (PDF or JPG/PNG/WEBP) to upload.' : self::uploadErrorMessage($errCode), 422);
        }

        $tmpPath = (string)($uploadedFile['tmp_name'] ?? '');
        if ($tmpPath === '' || is_link($tmpPath) || !is_file($tmpPath) || !is_readable($tmpPath)) {
            Response::error('Uploaded file could not be read on the server.', 422);
        }
        $size = (int)($uploadedFile['size'] ?? 0);
        if ($size <= 0 || $size > self::MAX_PDF_BYTES) {
            Response::error('Official result document must be between 1 byte and 15 MB.', 422);
        }

        $allowedExts = $allowImages ? ['pdf', 'jpg', 'jpeg', 'png', 'webp'] : ['pdf'];
        $rawName = (string)($uploadedFile['name'] ?? '');
        $sanitizedExt = 'pdf';
        if ($rawName !== '') {
            try {
                $safeFile = self::validateUploadedFilename($rawName, $allowedExts);
                $parts = explode('.', strtolower($safeFile));
                $sanitizedExt = end($parts) ?: 'pdf';
            } catch (Throwable $e) {
                Response::error($e->getMessage(), 422);
            }
        }

        $bytes = @file_get_contents($tmpPath);
        if (!is_string($bytes)) {
            Response::error('Failed to read uploaded result document bytes.', 500);
        }

        $isPdfMagic = str_starts_with(ltrim($bytes), '%PDF-');
        $expectsImageByExt = in_array($sanitizedExt, ['jpg', 'jpeg', 'png', 'webp'], true);

        try {
            if ($allowImages && ($expectsImageByExt || !$isPdfMagic)) {
                if ($sanitizedExt === 'pdf' && $rawName !== '') {
                    $validation = self::validatePdfBytes($bytes, 'application/pdf');
                    $resolvedMime = 'application/pdf';
                    $resolvedExt = 'pdf';
                } else {
                    $validation = self::validateProviderImageBytes($bytes, '');
                    $resolvedMime = (string)($validation['mime'] ?? '');
                    $resolvedExt = (string)($validation['ext'] ?? 'jpg');
                }
            } else {
                $validation = self::validatePdfBytes($bytes, 'application/pdf');
                $resolvedMime = 'application/pdf';
                $resolvedExt = 'pdf';
            }
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 500);
        }
        if (empty($validation['ok']) || !is_string($validation['bytes'])) {
            Response::error($validation['error'] ?? ($allowImages ? 'Uploaded file must be a valid PDF or verified JPG/PNG/WEBP image.' : 'Uploaded file is not a valid PDF document.'), 422);
        }

        // Reject extension/content mismatches (e.g. a JPEG renamed to .pdf or PDF renamed to .jpg)
        if ($rawName !== '' && $sanitizedExt === 'pdf' && $resolvedMime !== 'application/pdf') {
            Response::error('Uploaded .pdf file does not contain valid PDF bytes.', 422);
        }
        if ($rawName !== '' && $expectsImageByExt && $resolvedMime === 'application/pdf') {
            Response::error('Uploaded image file extension does not match PDF binary content.', 422);
        }

        $table = self::tableForDomain($domain);
        $recordId = (string)$recordRow['id'];
        $userId = (string)$recordRow['user_id'];
        $refNum = (string)($recordRow['request_number'] ?? $recordRow['order_number'] ?? $recordRow['reference'] ?? $recordId);
        $origName = self::sanitizeResultFilename($rawName !== '' ? $rawName : ($refNum . '_official_result.' . $resolvedExt), $resolvedExt);

        $doc = self::persistProviderResultBytes(
            $db,
            $domain,
            $recordId,
            $userId,
            $validation['bytes'],
            'admin_uploaded',
            false,
            $origName,
            'admin_upload',
            !empty($recordRow['provider_reference']) ? (string)$recordRow['provider_reference'] : null,
            $trackingId ?: (!empty($recordRow['provider_tracking_id']) ? (string)$recordRow['provider_tracking_id'] : null),
            $adminId,
            false,
            $resolvedMime
        );

        if ($domain === 'verification') {
            $updateSql = "UPDATE `verification_records` SET result_document_id = :docid, has_slip = 1, result_source = 'admin_uploaded', result_retrieval_status = 'ready', result_retrieval_error = NULL, result_retrieved_at = NOW()";
            $params = ['docid' => $doc['id'], 'id' => $recordId];
            if ($trackingId !== null && trim($trackingId) !== '') {
                $updateSql .= ', provider_tracking_id = :trk';
                $params['trk'] = trim($trackingId);
            }
            $updateSql .= ', updated_at = NOW() WHERE id = :id';
            try {
                $db->execute($updateSql, $params);
            } catch (Throwable) {
                $db->execute(
                    'UPDATE `verification_records` SET result_document_id = :docid, has_slip = 1, updated_at = NOW() WHERE id = :id',
                    ['docid' => $doc['id'], 'id' => $recordId]
                );
            }
        } elseif ($domain === 'neco_ncee') {
            $db->execute(
                'UPDATE `neco_candidates` SET result_document_ref = :docid, updated_at = NOW() WHERE id = :id',
                ['docid' => $doc['id'], 'id' => $recordId]
            );
        } else {
            $updateSql = "UPDATE `{$table}` SET result_document_id = :docid, result_source = 'admin_uploaded', result_retrieval_status = 'ready', result_retrieval_error = NULL, result_retrieved_at = NOW()";
            $params = ['docid' => $doc['id'], 'id' => $recordId];
            if ($trackingId !== null && trim($trackingId) !== '') {
                $updateSql .= ', provider_tracking_id = :trk';
                $params['trk'] = trim($trackingId);
            }
            $updateSql .= ', updated_at = NOW() WHERE id = :id';
            $db->execute($updateSql, $params);
        }

        return $doc;
    }

    /**
     * Persists validated PDF bytes through a recoverable staged lifecycle.
     * Strictly enforces %PDF- validation for PDF callers.
     */
    public static function persistPdfBytes(
        Database $db,
        string $domain,
        string $recordId,
        string $userId,
        string $bytes,
        string $documentSource,
        bool $isProviderIssued,
        string $originalName,
        ?string $providerDocRef,
        ?string $providerRef,
        ?string $trackingId,
        ?string $uploadedBy,
        bool $forceRelease = false
    ): array {
        return self::persistProviderResultBytes(
            $db,
            $domain,
            $recordId,
            $userId,
            $bytes,
            $documentSource,
            $isProviderIssued,
            $originalName,
            $providerDocRef,
            $providerRef,
            $trackingId,
            $uploadedBy,
            $forceRelease,
            'application/pdf'
        );
    }

    /**
     * Persists validated official result bytes (strict %PDF- or verified JPEG/PNG/WEBP raster image
     * for modification/enrolment/admin_uploaded documents) via recoverable staged writes.
     */
    public static function persistProviderResultBytes(
        Database $db,
        string $domain,
        string $recordId,
        string $userId,
        string $bytes,
        string $documentSource,
        bool $isProviderIssued,
        string $originalName,
        ?string $providerDocRef,
        ?string $providerRef,
        ?string $trackingId,
        ?string $uploadedBy,
        bool $forceRelease = false,
        string $declaredMime = 'application/pdf'
    ): array {
        $table = self::tableForDomain($domain);
        $declLower = strtolower(trim($declaredMime));
        if ($declLower === 'image/jpg') {
            $declLower = 'image/jpeg';
        }

        $allowImageForEntry = ($domain !== 'verification' || !$isProviderIssued);
        if ($allowImageForEntry && in_array($declLower, ['image/jpeg', 'image/png', 'image/webp'], true)) {
            $validation = self::validateProviderImageBytes($bytes, $declLower);
            if (!$validation['ok'] || !is_string($validation['bytes'])) {
                throw new \RuntimeException($validation['error'] ?? 'Invalid result image payload.');
            }
            $storedMime = (string)$validation['mime'];
            $storedExt = (string)$validation['ext'];
        } else {
            // 1. Strictly enforce PDF signature, structure, MIME, and size
            $validation = self::validatePdfBytes($bytes, 'application/pdf');
            if (!$validation['ok'] || !is_string($validation['bytes'])) {
                throw new \RuntimeException($validation['error'] ?? 'Invalid PDF binary payload.');
            }
            $storedMime = 'application/pdf';
            $storedExt = 'pdf';
        }

        $cleanBytes = $validation['bytes'];
        $sha256 = hash('sha256', $cleanBytes);
        $byteSize = strlen($cleanBytes);
        $safeOrigName = self::sanitizeResultFilename($originalName, $storedExt);
        $hasPhase6B = self::hasResultDocsPhase6BColumns($db);

        // 2. Quick idempotent deduplication check against an active, non-rejected ready file
        $preCheckSql = $hasPhase6B
            ? 'SELECT * FROM identity_result_documents
               WHERE domain = :dom AND record_id = :rid AND sha256_hash = :sha
                 AND retrieval_status = "ready" AND is_current = 1
                 AND verification_status IN ("pending_verification", "verified", "provider_ready")
               LIMIT 1'
            : 'SELECT * FROM identity_result_documents
               WHERE domain = :dom AND record_id = :rid AND sha256_hash = :sha
                 AND retrieval_status = "ready"
               LIMIT 1';
        $existing = $db->fetchOne($preCheckSql, ['dom' => $domain, 'rid' => $recordId, 'sha' => $sha256]);
        if ($existing && self::resolveStoredFilePath($existing) !== null) {
            if ($forceRelease && $isProviderIssued && $hasPhase6B && ($existing['release_status'] ?? 'locked') !== 'released') {
                $parentCheck = $db->fetchOne("SELECT * FROM `{$table}` WHERE id = :id LIMIT 1", ['id' => $recordId]);
                if (!$parentCheck || !FulfilmentRouterService::isInternalManualOrder($parentCheck)) {
                    self::setDocumentReleaseState($db, (string)$existing['id'], 'released');
                    $existing['release_status'] = 'released';
                }
            }
            return $existing;
        }

        // 3. Write bytes into private .tmp staging directory
        $tmpSub = self::getStorageSubdir('.tmp');
        $resSub = self::getStorageSubdir('results');
        $ym = date('Y') . '/' . date('m');
        $targetDir = $resSub['dir'] . '/' . $ym;
        self::hardenPrivateDirectory($targetDir);

        $docId = Security::generateUuid();
        $safePrefix = preg_replace('/[^a-zA-Z0-9_-]/', '', $domain . '_' . $recordId);
        $storedName = $safePrefix . '_' . date('YmdHis') . '_' . bin2hex(random_bytes(8)) . '.' . $storedExt;
        $relPath = 'results/' . $ym . '/' . $storedName;
        $destPath = $resSub['root'] . '/' . $relPath;
        $tmpFile = $tmpSub['dir'] . '/ird_' . $docId . '_' . bin2hex(random_bytes(4)) . '.part';

        self::writeStagedFile($tmpFile, $cleanBytes);

        // 4. Create DB metadata row initially in non-ready, non-released pending state
        $initVerifStatus = $isProviderIssued ? 'provider_ready' : 'pending_verification';
        if ($hasPhase6B) {
            try {
                $db->execute(
                    'INSERT INTO identity_result_documents
                     (id, domain, record_id, user_id, document_source, is_provider_issued, original_name, stored_name, file_path, mime_type, file_size, sha256_hash, provider_document_ref, provider_reference, tracking_id, uploaded_by, retrieval_status, retrieval_error, retrieved_at, version_number, is_current, supersedes_document_id, verification_status, verified_by, verified_at, verification_notes, release_status, released_at, storage_root_key, relative_path, created_at, updated_at)
                     VALUES (:id, :dom, :rid, :uid, :src, :ipi, :oname, :sname, :fpath, :mime, :sz, :sha, :pdref, :pref, :trk, :uby, "pending", NULL, NULL, 1, 0, NULL, :vstat, NULL, NULL, NULL, "locked", NULL, :rkey, :rpath, NOW(), NOW())',
                    [
                        'id' => $docId,
                        'dom' => $domain,
                        'rid' => $recordId,
                        'uid' => $userId,
                        'src' => $documentSource,
                        'ipi' => $isProviderIssued ? 1 : 0,
                        'oname' => $safeOrigName,
                        'sname' => $storedName,
                        'fpath' => $destPath,
                        'mime' => $storedMime,
                        'sz' => $byteSize,
                        'sha' => $sha256,
                        'pdref' => $providerDocRef,
                        'pref' => $providerRef,
                        'trk' => $trackingId,
                        'uby' => $uploadedBy,
                        'vstat' => $initVerifStatus,
                        'rkey' => $resSub['root_key'],
                        'rpath' => $relPath,
                    ]
                );
            } catch (Throwable $e) {
                @unlink($tmpFile);
                throw $e;
            }
        } else {
            try {
                $db->execute(
                    'INSERT INTO identity_result_documents
                     (id, domain, record_id, user_id, document_source, is_provider_issued, original_name, stored_name, file_path, mime_type, file_size, sha256_hash, provider_document_ref, provider_reference, tracking_id, uploaded_by, retrieval_status, retrieval_error, retrieved_at, created_at, updated_at)
                     VALUES (:id, :dom, :rid, :uid, :src, :ipi, :oname, :sname, :fpath, :mime, :sz, :sha, :pdref, :pref, :trk, :uby, "pending", NULL, NULL, NOW(), NOW())',
                    [
                        'id' => $docId,
                        'dom' => $domain,
                        'rid' => $recordId,
                        'uid' => $userId,
                        'src' => $documentSource,
                        'ipi' => $isProviderIssued ? 1 : 0,
                        'oname' => $safeOrigName,
                        'sname' => $storedName,
                        'fpath' => $destPath,
                        'mime' => $storedMime,
                        'sz' => $byteSize,
                        'sha' => $sha256,
                        'pdref' => $providerDocRef,
                        'pref' => $providerRef,
                        'trk' => $trackingId,
                        'uby' => $uploadedBy,
                    ]
                );
            } catch (Throwable $e) {
                @unlink($tmpFile);
                throw $e;
            }
        }

        // 5 & 6. Promote file to destination and verify existence + size + SHA-256 checksum
        try {
            self::promoteAndVerifyFile($tmpFile, $destPath, $sha256, $byteSize);
        } catch (Throwable $e) {
            try {
                $db->execute(
                    'UPDATE identity_result_documents
                     SET retrieval_status = "failed", retrieval_error = :err, updated_at = NOW()
                     WHERE id = :id',
                    ['err' => substr($e->getMessage(), 0, 500), 'id' => $docId]
                );
            } catch (Throwable) {
            }
            throw $e;
        }

        // 7 & 8. Atomically compute version, demote superseded primary docs, and mark this doc ready inside InnoDB row locks
        try {
            return $db->withTransaction(function (Database $tx) use (
                $table, $domain, $recordId, $docId, $sha256, $documentSource, $isProviderIssued, $providerDocRef, $hasPhase6B, $destPath, $forceRelease
            ): array {
                $parentRow = $tx->fetchOne("SELECT * FROM `{$table}` WHERE id = :id FOR UPDATE", ['id' => $recordId]);
                $lockedDocs = $tx->fetchAll(
                    'SELECT * FROM identity_result_documents WHERE domain = :dom AND record_id = :rid FOR UPDATE',
                    ['dom' => $domain, 'rid' => $recordId]
                );

                // Re-verify concurrent duplicate upload under lock
                foreach ($lockedDocs as $ld) {
                    if ((string)$ld['id'] === $docId) {
                        continue;
                    }
                    $isActiveReady = (($ld['retrieval_status'] ?? '') === 'ready')
                        && (!$hasPhase6B || ((int)($ld['is_current'] ?? 0) === 1
                            && in_array((string)($ld['verification_status'] ?? ''), ['pending_verification', 'verified', 'provider_ready'], true)));
                    if ($isActiveReady && hash_equals((string)($ld['sha256_hash'] ?? ''), $sha256) && self::resolveStoredFilePath($ld) !== null) {
                        @unlink($destPath);
                        $tx->execute('DELETE FROM identity_result_documents WHERE id = :id', ['id' => $docId]);
                        if ($forceRelease && $isProviderIssued && $hasPhase6B && ($ld['release_status'] ?? 'locked') !== 'released' && (!$parentRow || !FulfilmentRouterService::isInternalManualOrder($parentRow))) {
                            $tx->execute(
                                'UPDATE identity_result_documents SET release_status = "released", released_at = COALESCE(released_at, NOW()), updated_at = NOW() WHERE id = :id',
                                ['id' => $ld['id']]
                            );
                            $ld['release_status'] = 'released';
                        }
                        return $ld;
                    }
                }

                if ($hasPhase6B) {
                    $maxVer = 0;
                    $prevPrimaryDocId = null;
                    $secondaryDocId = null;

                    $photoDocId = null;
                    if ($parentRow && !empty($parentRow['result_payload'])) {
                        $rpDecoded = json_decode((string)$parentRow['result_payload'], true);
                        if (is_array($rpDecoded) && !empty($rpDecoded['secondary_document_id'])) {
                            $secondaryDocId = (string)$rpDecoded['secondary_document_id'];
                        }
                        if (is_array($rpDecoded) && !empty($rpDecoded['photo_document_id'])) {
                            $photoDocId = (string)$rpDecoded['photo_document_id'];
                        }
                    }

                    $isPhotoAsset = ($providerDocRef === 'provider_photo');
                    $parentResultDocId = trim((string)($parentRow['result_document_id'] ?? ''));

                    foreach ($lockedDocs as $ld) {
                        if ((string)$ld['id'] === $docId) {
                            continue;
                        }
                        $v = (int)($ld['version_number'] ?? 1);
                        if ($v > $maxVer) {
                            $maxVer = $v;
                        }
                        $ldIsPhoto = ((string)($ld['provider_document_ref'] ?? '') === 'provider_photo') || ($photoDocId !== null && (string)$ld['id'] === $photoDocId);
                        if ((int)($ld['is_current'] ?? 0) === 1 && (string)$ld['id'] !== $secondaryDocId && !$ldIsPhoto) {
                            $prevPrimaryDocId = (string)$ld['id'];
                        }
                    }
                    if ($prevPrimaryDocId === null && $parentResultDocId !== '') {
                        $prevPrimaryDocId = $parentResultDocId;
                    }

                    $isDistinctSecondaryProviderSlip = $isPhotoAsset || ($isProviderIssued
                        && $prevPrimaryDocId !== null
                        && $providerDocRef !== null
                        && $providerDocRef !== ''
                        && $providerDocRef !== 'provider_url'
                        && $secondaryDocId === null
                        && self::primaryHasDifferentProviderRef($lockedDocs, $prevPrimaryDocId, $providerDocRef));

                    $nextVersion = $maxVer + 1;
                    $supersedesId = $isDistinctSecondaryProviderSlip ? null : $prevPrimaryDocId;

                    if (!$isDistinctSecondaryProviderSlip) {
                        foreach ($lockedDocs as $ld) {
                            $ldId = (string)$ld['id'];
                            $ldIsPhoto = ((string)($ld['provider_document_ref'] ?? '') === 'provider_photo') || ($photoDocId !== null && $ldId === $photoDocId);
                            if ($ldId === $docId || ($secondaryDocId !== null && $ldId === $secondaryDocId) || $ldIsPhoto) {
                                continue;
                            }
                            if ((int)($ld['is_current'] ?? 0) === 1 || ($ld['release_status'] ?? 'locked') === 'released') {
                                $nextOldVerif = (($ld['verification_status'] ?? '') === 'rejected') ? 'rejected' : 'superseded';
                                $nextOldRel = (($ld['release_status'] ?? 'locked') === 'released') ? 'revoked' : 'locked';
                                $tx->execute(
                                    'UPDATE identity_result_documents
                                     SET is_current = 0,
                                         verification_status = :vs,
                                         release_status = :rs,
                                         updated_at = NOW()
                                     WHERE id = :id',
                                    ['vs' => $nextOldVerif, 'rs' => $nextOldRel, 'id' => $ldId]
                                );
                            }
                        }
                    }

                    $autoRelease = false;
                    if ($isProviderIssued && (!$parentRow || !FulfilmentRouterService::isInternalManualOrder($parentRow))) {
                        $pStatus = $parentRow ? strtolower(trim((string)($parentRow['status'] ?? ''))) : '';
                        if ($forceRelease || in_array($pStatus, ['completed', 'verified', 'successful'], true)) {
                            $autoRelease = true;
                        }
                    }

                    $tx->execute(
                        'UPDATE identity_result_documents
                         SET retrieval_status = "ready",
                             retrieval_error = NULL,
                             retrieved_at = NOW(),
                             version_number = :ver,
                             is_current = 1,
                             supersedes_document_id = :sup,
                             verification_status = :vstat,
                             release_status = :rstat,
                             released_at = :relat,
                             updated_at = NOW()
                         WHERE id = :id',
                        [
                            'ver' => $nextVersion,
                            'sup' => $supersedesId,
                            'vstat' => $isProviderIssued ? 'provider_ready' : 'pending_verification',
                            'rstat' => $autoRelease ? 'released' : 'locked',
                            'relat' => $autoRelease ? date('Y-m-d H:i:s') : null,
                            'id' => $docId,
                        ]
                    );
                } else {
                    $tx->execute(
                        'UPDATE identity_result_documents
                         SET retrieval_status = "ready", retrieval_error = NULL, retrieved_at = NOW(), updated_at = NOW()
                         WHERE id = :id',
                        ['id' => $docId]
                    );
                }

                return $tx->fetchOne('SELECT * FROM identity_result_documents WHERE id = :id LIMIT 1', ['id' => $docId]) ?? [];
            });
        } catch (Throwable $e) {
            @unlink($destPath);
            try {
                $db->execute(
                    'UPDATE identity_result_documents
                     SET retrieval_status = "failed", retrieval_error = :err, updated_at = NOW()
                     WHERE id = :id',
                    ['err' => substr($e->getMessage(), 0, 500), 'id' => $docId]
                );
            } catch (Throwable) {
            }
            throw $e;
        }
    }

    /**
     * Marks stale interrupted uploads ('pending' rows older than $staleMinutes and orphaned .part files)
     * as failed and cleans temporary fragments without affecting any valid or released document.
     */
    public static function reconcileInterruptedUploads(Database $db, int $staleMinutes = 30): array
    {
        $minutes = max(5, $staleMinutes);
        $cutoff = date('Y-m-d H:i:s', time() - ($minutes * 60));
        $summary = ['stale_rows_failed' => 0, 'temp_files_removed' => 0];

        try {
            $summary['stale_rows_failed'] = $db->execute(
                'UPDATE identity_result_documents
                 SET retrieval_status = "failed",
                     retrieval_error = COALESCE(retrieval_error, "Interrupted upload timed out before completion."),
                     updated_at = NOW()
                 WHERE retrieval_status = "pending" AND created_at < :cutoff',
                ['cutoff' => $cutoff]
            );
        } catch (Throwable) {
        }

        try {
            $tmpSub = self::getStorageSubdir('.tmp');
            $files = @glob($tmpSub['dir'] . '/*.part');
            if (is_array($files)) {
                $cutoffTs = time() - ($minutes * 60);
                foreach ($files as $f) {
                    if (is_file($f) && !is_link($f) && (@filemtime($f) ?: time()) < $cutoffTs) {
                        if (@unlink($f)) {
                            $summary['temp_files_removed']++;
                        }
                    }
                }
            }
        } catch (Throwable) {
        }

        return $summary;
    }

    /**
     * Updates document verification status atomically when reviewers verify or reject a result.
     */
    public static function markDocumentVerificationState(
        Database $db,
        string $documentId,
        string $verificationStatus,
        string $reviewerId,
        ?string $notes = null
    ): void {
        if (!self::hasResultDocsPhase6BColumns($db)) {
            return;
        }
        $allowed = ['pending_verification', 'verified', 'rejected', 'superseded', 'provider_ready'];
        if (!in_array($verificationStatus, $allowed, true)) {
            throw new \InvalidArgumentException('Invalid document verification status.');
        }
        $db->execute(
            'UPDATE identity_result_documents
             SET verification_status = :vs,
                 verified_by = :vby,
                 verified_at = NOW(),
                 verification_notes = :vnotes,
                 release_status = CASE WHEN :vs2 = "rejected" AND release_status = "released" THEN "revoked" WHEN :vs3 = "rejected" THEN "locked" ELSE release_status END,
                 updated_at = NOW()
             WHERE id = :id',
            [
                'vs' => $verificationStatus,
                'vby' => $reviewerId,
                'vnotes' => $notes,
                'vs2' => $verificationStatus,
                'vs3' => $verificationStatus,
                'id' => $documentId,
            ]
        );
    }

    /**
     * Releases or revokes customer access on an active document version cleanly.
     */
    public static function setDocumentReleaseState(Database $db, string $documentId, string $releaseStatus): void
    {
        if (!self::hasResultDocsPhase6BColumns($db)) {
            return;
        }
        if (!in_array($releaseStatus, ['locked', 'released', 'revoked'], true)) {
            throw new \InvalidArgumentException('Invalid release status.');
        }
        $db->execute(
            'UPDATE identity_result_documents
             SET release_status = :rs,
                 released_at = CASE WHEN :rs2 = "released" THEN COALESCE(released_at, NOW()) ELSE NULL END,
                 updated_at = NOW()
             WHERE id = :id',
            ['rs' => $releaseStatus, 'rs2' => $releaseStatus, 'id' => $documentId]
        );
    }

    /**
     * Checks whether a record's official result document/metadata is released for customer viewing.
     * For internal_manual orders, uploaded result drafts remain restricted to authorized manual staff
     * until independent verification passes and senior completion approval moves status to completed.
     */
    public static function isCustomerResultReleased(array $record): bool
    {
        $verifStatus = strtolower(trim((string)($record['result_verification_status'] ?? 'none')));
        if (in_array($verifStatus, ['pending_verification', 'rejected'], true)) {
            return false;
        }
        if (!empty($record['awaiting_admin_review'])) {
            return false;
        }
        $status = strtolower(trim((string)($record['status'] ?? '')));
        if (!FulfilmentRouterService::isInternalManualOrder($record)) {
            return in_array($status, ['completed', 'verified', 'successful'], true);
        }
        return $status === 'completed';
    }

    /**
     * Validates that a stored document record resolves inside approved private storage,
     * passes %PDF- header check, matches expected byte length, and matches registered SHA-256 checksum.
     *
     * @return array{valid:bool,code?:int,error?:string,path?:string,size?:int,sha256_hash?:string,root_key?:string}
     */
    public static function validateStoredFileIntegrity(array $docRow, bool $requireChecksum = true): array
    {
        $resolved = self::resolveStoredFilePath($docRow);
        if ($resolved === null) {
            return [
                'valid' => false,
                'code' => 404,
                'error' => 'Official result document file is missing or unavailable in approved private storage.',
            ];
        }

        $fileReal = $resolved['path'];
        if (!is_readable($fileReal) || is_link($fileReal)) {
            return [
                'valid' => false,
                'code' => 422,
                'error' => 'Stored result document cannot be read safely.',
            ];
        }

        $docMime = strtolower(trim((string)($docRow['mime_type'] ?? 'application/pdf')));
        if ($docMime === 'image/jpg') {
            $docMime = 'image/jpeg';
        }
        $isImageDoc = in_array($docMime, ['image/jpeg', 'image/png', 'image/webp'], true);

        $minBytes = $isImageDoc ? self::MIN_SUPPORTING_DOC_BYTES : self::MIN_PDF_BYTES;
        $actualSize = @filesize($fileReal);
        if ($actualSize === false || $actualSize < $minBytes) {
            return [
                'valid' => false,
                'code' => 422,
                'error' => 'Stored result document failed file size validation.',
            ];
        }

        $expectedSize = (int)($docRow['file_size'] ?? 0);
        if ($expectedSize > 0 && $actualSize !== $expectedSize) {
            return [
                'valid' => false,
                'code' => 422,
                'error' => 'Stored result document size does not match registered metadata.',
            ];
        }

        if ($isImageDoc) {
            $imgBytes = @file_get_contents($fileReal);
            $imgCheck = is_string($imgBytes)
                ? self::validateProviderImageBytes($imgBytes, $docMime)
                : ['ok' => false, 'error' => 'Unable to read stored result image bytes.'];
            if (empty($imgCheck['ok'])) {
                return [
                    'valid' => false,
                    'code' => 422,
                    'error' => (string)($imgCheck['error'] ?? 'Stored result image failed integrity validation.'),
                ];
            }
        } else {
            $headerCheck = @file_get_contents($fileReal, false, null, 0, 5);
            if ($headerCheck !== '%PDF-') {
                return [
                    'valid' => false,
                    'code' => 422,
                    'error' => 'Stored result document failed PDF signature integrity validation.',
                ];
            }
        }

        $actualHash = @hash_file('sha256', $fileReal);
        if (!is_string($actualHash) || strlen($actualHash) !== 64) {
            return [
                'valid' => false,
                'code' => 500,
                'error' => 'Failed to compute SHA-256 integrity checksum for stored result document.',
            ];
        }

        $expectedHash = strtolower(trim((string)($docRow['sha256_hash'] ?? '')));
        if ($expectedHash !== '') {
            if (!preg_match('/^[a-f0-9]{64}$/', $expectedHash) || !hash_equals($expectedHash, strtolower($actualHash))) {
                return [
                    'valid' => false,
                    'code' => 422,
                    'error' => 'Stored result document failed SHA-256 checksum verification.',
                ];
            }
        } elseif ($requireChecksum) {
            return [
                'valid' => false,
                'code' => 422,
                'error' => 'Stored result document is missing a registered SHA-256 checksum.',
            ];
        }

        return [
            'valid' => true,
            'path' => $fileReal,
            'size' => (int)$actualSize,
            'sha256_hash' => strtolower($actualHash),
            'root_key' => $resolved['root_key'],
        ];
    }

    /**
     * Checks whether a verification record holds substantive verified identity data
     * beyond internal manual queue/clarification metadata wrappers.
     */
    public static function hasSubstantiveManualVerificationPayload(array $row): bool
    {
        $raw = $row['result_data'] ?? null;
        if (empty($raw)) {
            return false;
        }
        $decoded = is_array($raw) ? $raw : json_decode((string)$raw, true);
        if (!is_array($decoded)) {
            return false;
        }
        $metaOnlyKeys = [
            'status',
            'fulfilment_mode',
            'manual_timeline',
            'clarification_request',
            'query_review_status',
            'customer_query_response',
            'customer_query_responded_at',
            'submitted_fields',
            'routing_snapshot',
            'notes',
        ];
        foreach ($metaOnlyKeys as $mk) {
            unset($decoded[$mk]);
        }
        foreach ($decoded as $val) {
            if (is_string($val) && trim($val) !== '') {
                return true;
            }
            if (is_numeric($val) || is_bool($val)) {
                return true;
            }
            if (is_array($val) && !empty($val)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Determines whether an order requires a verified, stored official PDF result document
     * before transitioning to Completed.
     */
    public static function doesOrderRequireResultDocument(Database $db, string $storageDomain, array $row): bool
    {
        $dom = strtolower(trim($storageDomain));
        if (in_array($dom, ['modification', 'enrolment'], true)) {
            return true;
        }
        if ($dom === 'verification') {
            if (!empty($row['result_document_id']) || !empty($row['has_slip'])) {
                return true;
            }
            return !self::hasSubstantiveManualVerificationPayload($row);
        }
        return true;
    }

    /**
     * Checks whether an active, ready, released document exists for a parent record.
     */
    public static function hasReleasedVerifiedDocument(Database $db, string $storageDomain, string $recordId, string $primaryDocId = ''): bool
    {
        $hasPhase6B = self::hasResultDocsPhase6BColumns($db);
        try {
            $doc = null;
            if ($primaryDocId !== '') {
                $doc = $db->fetchOne(
                    'SELECT id, retrieval_status, verification_status, release_status, is_current
                     FROM identity_result_documents
                     WHERE id = :id AND domain = :dom AND record_id = :rid LIMIT 1',
                    ['id' => $primaryDocId, 'dom' => $storageDomain, 'rid' => $recordId]
                );
            }
            if (!$doc) {
                $orderBy = $hasPhase6B ? 'is_current DESC, version_number DESC, created_at DESC' : 'created_at DESC';
                $doc = $db->fetchOne(
                    "SELECT id, retrieval_status, verification_status, release_status, is_current
                     FROM identity_result_documents
                     WHERE domain = :dom AND record_id = :rid AND retrieval_status = 'ready'
                     ORDER BY {$orderBy} LIMIT 1",
                    ['dom' => $storageDomain, 'rid' => $recordId]
                );
            }
            if (!$doc || ($doc['retrieval_status'] ?? '') !== 'ready') {
                return false;
            }
            if ($hasPhase6B) {
                if ((int)($doc['is_current'] ?? 1) !== 1) {
                    return false;
                }
                if (($doc['release_status'] ?? 'locked') !== 'released') {
                    return false;
                }
                if (in_array((string)($doc['verification_status'] ?? ''), ['rejected', 'superseded'], true)) {
                    return false;
                }
            }
            return true;
        } catch (Throwable) {
            return false;
        }
    }

    /**
     * Pre-verification file integrity check executed inside verifyResult() before marking a document verified.
     *
     * @return array{valid:bool,code?:int,error?:string,doc?:array,integrity?:array}
     */
    public static function verifyActiveDocumentBeforeVerification(Database $db, string $storageDomain, string $recordId, ?string $docId = null): array
    {
        $hasPhase6B = self::hasResultDocsPhase6BColumns($db);
        $cleanDocId = trim((string)($docId ?? ''));
        $doc = null;
        if ($cleanDocId !== '') {
            $doc = $db->fetchOne(
                'SELECT * FROM identity_result_documents WHERE id = :id AND domain = :dom AND record_id = :rid LIMIT 1 FOR UPDATE',
                ['id' => $cleanDocId, 'dom' => $storageDomain, 'rid' => $recordId]
            );
        }
        if (!$doc) {
            $orderBy = $hasPhase6B ? 'is_current DESC, version_number DESC, created_at DESC' : 'created_at DESC';
            $doc = $db->fetchOne(
                "SELECT * FROM identity_result_documents
                 WHERE domain = :dom AND record_id = :rid
                 ORDER BY {$orderBy} LIMIT 1 FOR UPDATE",
                ['dom' => $storageDomain, 'rid' => $recordId]
            );
        }
        if (!$doc || ($doc['retrieval_status'] ?? '') !== 'ready') {
            return [
                'valid' => false,
                'code' => 422,
                'error' => 'Official result document is missing or did not finish storing cleanly.',
            ];
        }
        if ($hasPhase6B && (int)($doc['is_current'] ?? 1) !== 1) {
            return [
                'valid' => false,
                'code' => 422,
                'error' => 'Only the current active document version can be verified.',
            ];
        }
        $integrity = self::validateStoredFileIntegrity($doc, true);
        if (empty($integrity['valid'])) {
            return [
                'valid' => false,
                'code' => (int)($integrity['code'] ?? 422),
                'error' => (string)($integrity['error'] ?? 'Stored document failed integrity check.'),
            ];
        }
        return [
            'valid' => true,
            'doc' => $doc,
            'integrity' => $integrity,
        ];
    }

    /**
     * Unified Phase 6E Completion & Release Gate.
     * Must be executed INSIDE an active DB transaction holding FOR UPDATE on $lockedRow.
     *
     * Verifies:
     *  1. Service requirement for a result document vs structured payload
     *  2. Metadata binding (domain, record_id, is_current = 1, retrieval_status = 'ready')
     *  3. Physical existence in approved private storage + %PDF- signature + byte length + SHA-256 match
     *  4. Verification status & maker-checker separation (for manual or admin-uploaded docs)
     *  5. Atomic release transition (release_status = 'released', released_at = NOW())
     *
     * @param array{is_manual?:bool,auto_verify_non_manual?:bool,is_superadmin?:bool,logical_domain?:string} $options
     * @return array{ok:bool,code?:int,error?:string,requires_document:bool,has_document:bool,audit:array<string,mixed>}
     */
    public static function validateAndReleaseForCompletion(
        Database $db,
        string $storageDomain,
        array $lockedRow,
        array $actor,
        array $options = []
    ): array {
        $recordId = (string)($lockedRow['id'] ?? '');
        $isManual = array_key_exists('is_manual', $options)
            ? !empty($options['is_manual'])
            : FulfilmentRouterService::isInternalManualOrder($lockedRow);
        $autoVerifyNonManual = !empty($options['auto_verify_non_manual']);
        $isSuperAdmin = array_key_exists('is_superadmin', $options)
            ? !empty($options['is_superadmin'])
            : (strtolower(trim((string)($actor['role'] ?? ''))) === 'superadmin');
        $actorId = trim((string)($actor['id'] ?? ''));

        $requiresDoc = self::doesOrderRequireResultDocument($db, $storageDomain, $lockedRow);
        $hasPayload = ($storageDomain === 'verification') && self::hasSubstantiveManualVerificationPayload($lockedRow);
        $hasPhase6B = self::hasResultDocsPhase6BColumns($db);

        $doc = null;
        $primaryDocId = trim((string)($lockedRow['result_document_id'] ?? ''));
        if ($primaryDocId !== '') {
            $doc = $db->fetchOne(
                'SELECT * FROM identity_result_documents WHERE id = :id AND domain = :dom AND record_id = :rid LIMIT 1 FOR UPDATE',
                ['id' => $primaryDocId, 'dom' => $storageDomain, 'rid' => $recordId]
            );
        }
        if (!$doc) {
            $orderBy = $hasPhase6B ? 'is_current DESC, version_number DESC, created_at DESC' : 'created_at DESC';
            $doc = $db->fetchOne(
                "SELECT * FROM identity_result_documents
                 WHERE domain = :dom AND record_id = :rid AND retrieval_status = 'ready'
                 ORDER BY {$orderBy} LIMIT 1 FOR UPDATE",
                ['dom' => $storageDomain, 'rid' => $recordId]
            );
        }

        if (!$doc) {
            if ($requiresDoc || !$hasPayload) {
                return [
                    'ok' => false,
                    'code' => 422,
                    'error' => 'Completion blocked: an official result document is required and must be uploaded, validated, and verified before marking this application completed.',
                    'requires_document' => true,
                    'has_document' => false,
                    'audit' => [],
                ];
            }
            return [
                'ok' => true,
                'requires_document' => false,
                'has_document' => false,
                'audit' => [
                    'document_id' => null,
                    'version_number' => null,
                    'sha256_hash' => null,
                    'uploaded_by' => null,
                    'verified_by' => $lockedRow['result_verified_by'] ?? null,
                    'approved_by' => $actorId !== '' ? $actorId : null,
                ],
            ];
        }

        // Validate DB metadata ownership & active status
        if (($doc['retrieval_status'] ?? '') !== 'ready') {
            return [
                'ok' => false,
                'code' => 422,
                'error' => 'Completion blocked: the attached result document is not in a ready state.',
                'requires_document' => true,
                'has_document' => false,
                'audit' => [],
            ];
        }
        if ($hasPhase6B && (int)($doc['is_current'] ?? 1) !== 1) {
            return [
                'ok' => false,
                'code' => 422,
                'error' => 'Completion blocked: only the current active document version can be released.',
                'requires_document' => true,
                'has_document' => false,
                'audit' => [],
            ];
        }

        // Validate physical existence + signature (%PDF- or verified image) + file_size + SHA-256 match
        $integrity = self::validateStoredFileIntegrity($doc, true);
        if (empty($integrity['valid'])) {
            return [
                'ok' => false,
                'code' => (int)($integrity['code'] ?? 422),
                'error' => 'Completion blocked: ' . (string)($integrity['error'] ?? 'Stored document failed integrity validation.'),
                'requires_document' => true,
                'has_document' => true,
                'audit' => [],
            ];
        }

        $docId = (string)$doc['id'];
        $docSource = strtolower(trim((string)($doc['document_source'] ?? 'admin_uploaded')));
        $isProviderIssued = !empty($doc['is_provider_issued'])
            || in_array($docSource, ['provider_base64', 'provider_url', 'provider_binary'], true);
        $uploaderId = trim((string)($doc['uploaded_by'] ?? ''));

        $rowVerifStatus = strtolower(trim((string)($lockedRow['result_verification_status'] ?? 'none')));
        $docVerifStatus = $hasPhase6B
            ? strtolower(trim((string)($doc['verification_status'] ?? 'pending_verification')))
            : $rowVerifStatus;

        if ($isManual) {
            if ($rowVerifStatus !== 'verified' || ($hasPhase6B && !in_array($docVerifStatus, ['verified', 'provider_ready'], true))) {
                return [
                    'ok' => false,
                    'code' => 422,
                    'error' => 'Result verification required: the uploaded official result document must pass independent verification before completion approval.',
                    'requires_document' => true,
                    'has_document' => true,
                    'audit' => [],
                ];
            }
            if ($uploaderId !== '' && $actorId !== '' && $uploaderId === $actorId && !$isSuperAdmin) {
                return [
                    'ok' => false,
                    'code' => 403,
                    'error' => 'Maker-checker control: the staff member who uploaded the result document cannot issue final completion approval.',
                    'requires_document' => true,
                    'has_document' => true,
                    'audit' => [],
                ];
            }
        } else {
            if ($docVerifStatus === 'rejected' || $rowVerifStatus === 'rejected') {
                return [
                    'ok' => false,
                    'code' => 422,
                    'error' => 'Completion blocked: rejected result documents cannot be released. Upload a corrected result document first.',
                    'requires_document' => true,
                    'has_document' => true,
                    'audit' => [],
                ];
            }
            if (!$isProviderIssued) {
                $alreadyVerified = ($docVerifStatus === 'verified' || $rowVerifStatus === 'verified');
                if (!$alreadyVerified) {
                    if ($autoVerifyNonManual && $actorId !== '') {
                        self::markDocumentVerificationState($db, $docId, 'verified', $actorId, 'Verified during direct admin completion upload');
                        $docVerifStatus = 'verified';
                    } else {
                        return [
                            'ok' => false,
                            'code' => 422,
                            'error' => 'Result verification required: the uploaded official result document must be verified before marking this request completed.',
                            'requires_document' => true,
                            'has_document' => true,
                            'audit' => [],
                        ];
                    }
                }
            }
        }

        // Sync parent primary link if parent record lacked result_document_id fallback
        $parentTable = self::tableForDomain($storageDomain);
        if ($primaryDocId !== $docId) {
            $db->execute(
                "UPDATE `{$parentTable}`
                 SET result_document_id = :did,
                     result_source = COALESCE(result_source, :rsrc),
                     result_retrieval_status = 'ready',
                     updated_at = NOW()
                 WHERE id = :rid",
                ['did' => $docId, 'rsrc' => $doc['document_source'] ?? 'admin_uploaded', 'rid' => $recordId]
            );
        }

        // Release document atomically inside same transaction
        $releaseTimestamp = date('Y-m-d H:i:s');
        self::setDocumentReleaseState($db, $docId, 'released');

        // If secondary document exists on parent payload, release it too only if valid
        $details = json_decode((string)($lockedRow['result_payload'] ?? ''), true);
        if (is_array($details) && !empty($details['secondary_document_id'])) {
            $secId = trim((string)$details['secondary_document_id']);
            if ($secId !== '' && $secId !== $docId) {
                $secDoc = $db->fetchOne(
                    'SELECT * FROM identity_result_documents WHERE id = :id AND domain = :dom AND record_id = :rid LIMIT 1 FOR UPDATE',
                    ['id' => $secId, 'dom' => $storageDomain, 'rid' => $recordId]
                );
                if ($secDoc && ($secDoc['retrieval_status'] ?? '') === 'ready') {
                    $secIntegrity = self::validateStoredFileIntegrity($secDoc, false);
                    if (!empty($secIntegrity['valid'])) {
                        self::setDocumentReleaseState($db, $secId, 'released');
                    }
                }
            }
        }

        return [
            'ok' => true,
            'requires_document' => $requiresDoc,
            'has_document' => true,
            'audit' => [
                'document_id' => $docId,
                'version_number' => (int)($doc['version_number'] ?? 1),
                'sha256_hash' => (string)($integrity['sha256_hash'] ?? ($doc['sha256_hash'] ?? '')),
                'file_size' => (int)($integrity['size'] ?? ($doc['file_size'] ?? 0)),
                'document_source' => (string)($doc['document_source'] ?? 'admin_uploaded'),
                'uploaded_by' => $uploaderId !== '' ? $uploaderId : null,
                'verified_by' => ($doc['verified_by'] ?? null) ?: ($lockedRow['result_verified_by'] ?? ($autoVerifyNonManual ? $actorId : null)),
                'verified_at' => ($doc['verified_at'] ?? null) ?: ($lockedRow['result_verified_at'] ?? ($autoVerifyNonManual ? $releaseTimestamp : null)),
                'approved_by' => $actorId !== '' ? $actorId : null,
                'released_at' => ($doc['released_at'] ?? null) ?: $releaseTimestamp,
            ],
        ];
    }

    /**
     * Streams a stored official result PDF after validating ownership/RBAC, lifecycle state,
     * realpath confinement within approved storage roots, %PDF- signature, size, and SHA-256 integrity.
     */
    public static function streamResultDocument(
        Database $db,
        array $user,
        string $domain,
        string $recordIdOrNum,
        bool $forceDownload = false,
        ?string $requestedDocId = null
    ): void {
        if (!in_array($domain, ['modification', 'enrolment', 'verification'], true)) {
            Response::error('Invalid document domain.', 400);
        }

        $table = self::tableForDomain($domain);
        $numCol = match ($domain) {
            'modification' => 'request_number',
            'enrolment' => 'order_number',
            'verification' => 'reference',
        };

        $record = $db->fetchOne(
            "SELECT * FROM `{$table}` WHERE id = :id OR `{$numCol}` = :num LIMIT 1",
            ['id' => $recordIdOrNum, 'num' => $recordIdOrNum]
        );
        if (!$record) {
            Response::notFound('Record not found.');
        }

        $isOwner = ((string)($record['user_id'] ?? '') === (string)($user['id'] ?? ''));
        $isStaff = Auth::isAdmin($user) && Auth::canAccessManualRecord($user, $record);
        if (!$isOwner && !$isStaff) {
            Response::forbidden('Access denied to this result document.');
        }
        if (!$isStaff && !self::isCustomerResultReleased($record)) {
            Response::forbidden('Official result document is not released until verification and final completion approval are complete.');
        }

        $hasPhase6B = self::hasResultDocsPhase6BColumns($db);
        $doc = null;
        $reqDocClean = trim((string)($requestedDocId ?? ''));
        if ($reqDocClean !== '') {
            $doc = $db->fetchOne(
                'SELECT * FROM identity_result_documents WHERE id = :id AND domain = :dom AND record_id = :rid LIMIT 1',
                ['id' => $reqDocClean, 'dom' => $domain, 'rid' => $record['id']]
            );
            if (!$doc) {
                Response::notFound('Requested document was not found for this request.');
            }
        }
        $docId = trim((string)($record['result_document_id'] ?? ''));
        if (!$doc && $docId !== '') {
            $doc = $db->fetchOne(
                'SELECT * FROM identity_result_documents WHERE id = :id AND domain = :dom AND record_id = :rid LIMIT 1',
                ['id' => $docId, 'dom' => $domain, 'rid' => $record['id']]
            );
        }
        if (!$doc) {
            $fallbackSql = $hasPhase6B
                ? 'SELECT * FROM identity_result_documents WHERE domain = :dom AND record_id = :rid AND retrieval_status = "ready" AND COALESCE(provider_document_ref, "") <> "provider_photo" ORDER BY is_current DESC, version_number DESC, created_at DESC LIMIT 1'
                : 'SELECT * FROM identity_result_documents WHERE domain = :dom AND record_id = :rid AND retrieval_status = "ready" AND COALESCE(provider_document_ref, "") <> "provider_photo" ORDER BY created_at DESC LIMIT 1';
            $doc = $db->fetchOne($fallbackSql, ['dom' => $domain, 'rid' => $record['id']]);
        }
        if (!$doc || ($doc['retrieval_status'] ?? '') !== 'ready') {
            Response::notFound('No official result document is available for this request.');
        }

        if ($hasPhase6B && !$isStaff) {
            $docRelStatus = strtolower(trim((string)($doc['release_status'] ?? 'locked')));
            $docVerStatus = strtolower(trim((string)($doc['verification_status'] ?? 'pending_verification')));
            $docIsCurrent = (int)($doc['is_current'] ?? 1);
            if ($docRelStatus !== 'released' || $docVerStatus === 'rejected' || $docVerStatus === 'superseded' || $docIsCurrent !== 1) {
                Response::forbidden('Official result document is not released for customer download yet.');
            }
        }

        $integrity = self::validateStoredFileIntegrity($doc, false);
        if (empty($integrity['valid'])) {
            $code = (int)($integrity['code'] ?? 500);
            if ($code === 404) {
                Response::notFound('Result document file is unavailable on the server.');
            }
            Response::error('Stored result document failed integrity verification.', 500);
        }
        $fileReal = (string)$integrity['path'];

        $docMime = strtolower(trim((string)($doc['mime_type'] ?? 'application/pdf')));
        $imageMimeToExt = [
            'image/jpeg' => ['mime' => 'image/jpeg', 'ext' => 'jpg'],
            'image/jpg' => ['mime' => 'image/jpeg', 'ext' => 'jpg'],
            'image/png' => ['mime' => 'image/png', 'ext' => 'png'],
            'image/webp' => ['mime' => 'image/webp', 'ext' => 'webp'],
        ];
        if (isset($imageMimeToExt[$docMime])) {
            $serveMime = $imageMimeToExt[$docMime]['mime'];
            $serveExt = $imageMimeToExt[$docMime]['ext'];
        } else {
            $serveMime = 'application/pdf';
            $serveExt = 'pdf';
        }

        $refLabel = (string)($record[$numCol] ?? $record['id']);
        $isPhotoAsset = strtolower(trim((string)($doc['provider_document_ref'] ?? ''))) === 'provider_photo';
        $safeFilename = self::sanitizeResultFilename(
            $refLabel . ($isPhotoAsset ? '_Photo.' : '_Official_Result.') . $serveExt,
            $serveExt
        );
        $disposition = $forceDownload ? 'attachment' : 'inline';

        header('Content-Type: ' . $serveMime);
        header('Content-Disposition: ' . $disposition . '; filename="' . $safeFilename . '"');
        header('Content-Length: ' . (string)$integrity['size']);
        header('Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0');
        header('Pragma: no-cache');
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: SAMEORIGIN');
        readfile($fileReal);
        exit;
    }

    /**
     * Builds normalized, path-free result document metadata for API JSON responses.
     */
    public static function formatResultMetadata(Database $db, array $row, string $domain, bool $includeAdminFields = false): array
    {
        $hideUnreleasedManual = !$includeAdminFields && !self::isCustomerResultReleased($row);
        $hasPhase6B = self::hasResultDocsPhase6BColumns($db);

        $selectCols = $hasPhase6B
            ? 'id, domain, record_id, document_source, is_provider_issued, original_name, mime_type, file_size, sha256_hash, file_path, storage_root_key, relative_path, tracking_id, uploaded_by, retrieval_status, retrieved_at, version_number, is_current, supersedes_document_id, verification_status, verified_by, verified_at, verification_notes, release_status, released_at, created_at'
            : 'id, domain, record_id, document_source, is_provider_issued, original_name, mime_type, file_size, sha256_hash, file_path, tracking_id, uploaded_by, retrieval_status, retrieved_at, created_at';

        $docId = trim((string)($row['result_document_id'] ?? ''));
        $doc = null;
        if (!$hideUnreleasedManual) {
            if ($docId !== '') {
                $doc = $db->fetchOne(
                    "SELECT {$selectCols} FROM identity_result_documents WHERE id = :id AND retrieval_status = 'ready' LIMIT 1",
                    ['id' => $docId]
                );
            }
            if (!$doc) {
                $orderBy = $hasPhase6B ? 'is_current DESC, version_number DESC, created_at DESC' : 'created_at DESC';
                $doc = $db->fetchOne(
                    "SELECT {$selectCols} FROM identity_result_documents WHERE domain = :dom AND record_id = :rid AND retrieval_status = 'ready' AND COALESCE(provider_document_ref, '') <> 'provider_photo' ORDER BY {$orderBy} LIMIT 1",
                    ['dom' => $domain, 'rid' => $row['id']]
                );
            }
            if ($doc && $hasPhase6B && !$includeAdminFields) {
                if (
                    ($doc['release_status'] ?? 'locked') !== 'released'
                    || in_array((string)($doc['verification_status'] ?? ''), ['rejected', 'superseded'], true)
                    || (int)($doc['is_current'] ?? 1) !== 1
                ) {
                    $doc = null;
                }
            }
            if ($doc && self::resolveStoredFilePath($doc) === null) {
                $doc = null;
            }
        }

        $hasDoc = (!$hideUnreleasedManual && $doc !== null);
        $endpointBase = match ($domain) {
            'enrolment' => '/api/enrolments/' . $row['id'] . '/result-document',
            'verification' => '/api/verification/record/' . $row['id'] . '/pdf',
            'neco_ncee' => '/api/neco/batches/' . $row['id'] . '/photocards-zip',
            default => '/api/modifications/' . $row['id'] . '/result-document',
        };

        $details = [];
        if (!$hideUnreleasedManual) {
            $details = json_decode((string)($row['result_payload'] ?? ''), true);
            if (!is_array($details)) {
                $details = [];
            }
            $rowStatus = strtolower(trim((string)($row['status'] ?? 'pending')));
            if (!$hasDoc && $rowStatus !== 'completed' && !empty($details)) {
                $hasSubstantiveDetail = false;
                foreach (['name', 'full_name', 'fullname', 'firstname', 'first_name', 'surname', 'last_name', 'dob', 'birthdate', 'date_of_birth', 'tracking_id', 'new_tracking_id', 'old_tracking_id', 'nimc_tracking_id'] as $subK) {
                    if (!empty($details[$subK]) && trim((string)$details[$subK]) !== '') {
                        $hasSubstantiveDetail = true;
                        break;
                    }
                }
                if (!$hasSubstantiveDetail) {
                    $statusVal = strtolower(trim((string)($details['status'] ?? '')));
                    $msgVal = strtolower(trim((string)($details['message'] ?? $details['reply'] ?? '')));
                    $isPlaceholderOnly = in_array($statusVal, ['', 'new', 'pending', 'processing', 'queued', 'submitted', 'inprogress', 'in_progress'], true)
                        && ($msgVal === '' || preg_match('/pending|in\s*progress|inprogress|queued|submitted|validation/i', $msgVal) === 1);
                    if ($isPlaceholderOnly && !$includeAdminFields) {
                        $details = [];
                    }
                }
            }
        }

        $trackingId = '';
        if (!$hideUnreleasedManual) {
            $trackingId = trim((string)($row['provider_tracking_id'] ?? ''));
            if ($trackingId === '' && !empty($doc['tracking_id'])) {
                $trackingId = trim((string)$doc['tracking_id']);
            }
            if ($trackingId === '' && !empty($details['tracking_id']) && is_string($details['tracking_id'])) {
                $trackingId = trim($details['tracking_id']);
            }
        }

        $docMimeLower = strtolower(trim((string)($doc['mime_type'] ?? 'application/pdf')));
        $docFormat = str_starts_with($docMimeLower, 'image/') ? 'image' : 'pdf';
        $docPayload = $hasDoc ? [
            'id' => $doc['id'],
            'document_source' => $doc['document_source'],
            'is_provider_issued' => (bool)(int)($doc['is_provider_issued'] ?? 0),
            'source_label' => ((int)($doc['is_provider_issued'] ?? 0) === 1)
                ? 'Provider-Issued Official Document'
                : 'Admin-Uploaded Official Document',
            'original_name' => $doc['original_name'],
            'mime_type' => $doc['mime_type'] ?? 'application/pdf',
            'document_format' => $docFormat,
            'file_size' => (int)($doc['file_size'] ?? 0),
            'sha256_hash' => $doc['sha256_hash'] ?? null,
            'version_number' => (int)($doc['version_number'] ?? 1),
            'is_current' => (bool)(int)($doc['is_current'] ?? 1),
            'verification_status' => $doc['verification_status'] ?? null,
            'release_status' => $doc['release_status'] ?? null,
            'retrieved_at' => $doc['retrieved_at'] ?? $doc['created_at'] ?? null,
            'file_url' => $endpointBase . '?download=1',
            'preview_url' => $endpointBase,
            'download_url' => $endpointBase . '?download=1',
        ] : null;
        if ($docPayload !== null && $includeAdminFields) {
            $docPayload['uploaded_by'] = $doc['uploaded_by'] ?? null;
            $docPayload['supersedes_document_id'] = $doc['supersedes_document_id'] ?? null;
            $docPayload['verified_by'] = $doc['verified_by'] ?? null;
            $docPayload['verified_at'] = $doc['verified_at'] ?? null;
            $docPayload['verification_notes'] = $doc['verification_notes'] ?? null;
            $docPayload['released_at'] = $doc['released_at'] ?? null;
        }

        $retrievalStatus = $hasDoc
            ? 'ready'
            : ($hideUnreleasedManual ? 'unavailable' : strtolower(trim((string)($row['result_retrieval_status'] ?? 'unavailable'))));
        $rowProvider = strtolower(trim((string)($row['provider'] ?? $row['provider_id'] ?? '')));
        $rowServiceKey = strtolower(trim((string)($row['service_key'] ?? '')));
        $providerSupportsSlip = self::providerSupportsOfficialDocument($rowProvider, $rowServiceKey, $domain);
        $hasPhotoRecord = !$hideUnreleasedManual && (
            !empty($details['photo_document_id'])
            || (bool)$db->fetchOne(
                "SELECT 1 FROM identity_result_documents WHERE domain = :dom AND record_id = :rid AND provider_document_ref = 'provider_photo' AND retrieval_status = 'ready' LIMIT 1",
                ['dom' => $domain, 'rid' => $row['id']]
            )
        );
        $rowStatus = strtolower(trim((string)($row['status'] ?? '')));

        if ($hasDoc) {
            $availabilityState = 'document_available';
            $availabilityMessage = $docFormat === 'image'
                ? 'Official result image is verified, released, and ready to preview or download.'
                : 'Official result PDF is verified, released, and ready to preview or download.';
        } elseif (in_array($rowStatus, ['failed', 'rejected', 'refunded', 'cancelled'], true)) {
            $availabilityState = 'failed_or_rejected';
            $availabilityMessage = !empty($row['refund_reference'])
                ? 'This request was closed without completion and an eligible refund was processed to your wallet.'
                : 'This request was closed without completion.';
        } elseif (in_array($rowStatus, ['pending', 'under_review', 'assigned', 'processing', 'query_required'], true)) {
            $availabilityState = 'processing';
            if ($rowStatus === 'query_required') {
                $availabilityMessage = 'Additional information is required before processing can continue.';
            } elseif (!empty($row['awaiting_admin_review']) || strtolower((string)($row['result_verification_status'] ?? '')) === 'pending_verification') {
                $availabilityMessage = 'Your result is undergoing final quality verification and release approval.';
            } else {
                $availabilityMessage = 'Your request is being processed. Your result will appear here once approved and released.';
            }
        } elseif ($rowStatus === 'completed') {
            if (!$providerSupportsSlip) {
                $availabilityState = 'result_available';
                $availabilityMessage = $rowProvider === 'thegreendome'
                    ? ($hasPhotoRecord
                        ? 'TheGreenDome returned verified biodata and a passport photograph only; it does not issue a downloadable PDF slip for this service.'
                        : 'TheGreenDome returned verified biodata only; it does not issue a downloadable PDF slip for this service.')
                    : 'This provider returns verified biodata without a downloadable PDF slip.';
            } else {
                $requiresDoc = self::doesOrderRequireResultDocument($db, $domain, $row);
                if ($requiresDoc || in_array($retrievalStatus, ['unavailable', 'failed'], true)) {
                    $availabilityState = 'document_unavailable';
                    $availabilityMessage = 'Order is marked completed, but the official result document is not yet attached or temporarily unavailable. Please contact support with your reference.';
                } else {
                    $availabilityState = 'result_available';
                    $availabilityMessage = 'Your verification result has been completed and released.';
                }
            }
        } else {
            $availabilityState = 'none';
            $availabilityMessage = 'Result details are not available yet.';
        }

        $secondaryDocPayload = null;
        $secondaryDocId = $hideUnreleasedManual ? '' : trim((string)($details['secondary_document_id'] ?? ''));
        if ($secondaryDocId !== '') {
            $secDoc = $db->fetchOne(
                "SELECT {$selectCols} FROM identity_result_documents WHERE id = :id AND domain = :dom AND record_id = :rid AND retrieval_status = 'ready' LIMIT 1",
                ['id' => $secondaryDocId, 'dom' => $domain, 'rid' => $row['id']]
            );
            if (
                $secDoc
                && ($includeAdminFields || !$hasPhase6B || (($secDoc['release_status'] ?? 'locked') === 'released' && ($secDoc['verification_status'] ?? '') !== 'rejected'))
                && self::resolveStoredFilePath($secDoc) !== null
            ) {
                $secMimeLower = strtolower(trim((string)($secDoc['mime_type'] ?? 'application/pdf')));
                $secondaryDocPayload = [
                    'id' => $secDoc['id'],
                    'document_source' => $secDoc['document_source'],
                    'is_provider_issued' => (bool)(int)($secDoc['is_provider_issued'] ?? 0),
                    'source_label' => (string)($details['secondary_document_label'] ?? 'Secondary Provider Document'),
                    'original_name' => $secDoc['original_name'],
                    'mime_type' => $secDoc['mime_type'] ?? 'application/pdf',
                    'document_format' => str_starts_with($secMimeLower, 'image/') ? 'image' : 'pdf',
                    'file_size' => (int)($secDoc['file_size'] ?? 0),
                    'file_url' => $endpointBase . '?download=1&doc_id=' . urlencode((string)$secDoc['id']),
                    'preview_url' => $endpointBase . '?doc_id=' . urlencode((string)$secDoc['id']),
                    'download_url' => $endpointBase . '?download=1&doc_id=' . urlencode((string)$secDoc['id']),
                ];
            }
        }

        $documentType = $hasDoc ? $docFormat : 'none';

        if ($hasDoc) {
            $documentStatus = self::DOC_STATUS_AVAILABLE;
            $documentStatusLabel = $docFormat === 'image' ? 'Image Available' : 'PDF Available';
            $documentStatusMessage = $availabilityMessage;
        } elseif (!$providerSupportsSlip && in_array($rowStatus, ['completed', 'complete', 'successful', 'success', 'cleared', 'done', 'delivered'], true)) {
            $documentStatus = self::DOC_STATUS_NOT_SUPPORTED;
            $documentStatusLabel = $hasPhotoRecord ? 'Biodata & Photo Only' : 'Biodata Report Only';
            $documentStatusMessage = $availabilityMessage;
        } elseif (!$providerSupportsSlip && $domain === 'verification') {
            $documentStatus = self::DOC_STATUS_NOT_SUPPORTED;
            $documentStatusLabel = 'Biodata Report Only';
            $documentStatusMessage = 'This verification provider returns verified biodata without an official downloadable PDF slip.';
        } elseif (in_array($rowStatus, ['failed', 'rejected', 'refunded', 'cancelled'], true)) {
            $documentStatus = self::DOC_STATUS_FAILED;
            $documentStatusLabel = 'Not Available';
            $documentStatusMessage = $availabilityMessage;
        } elseif (in_array($rowStatus, ['pending', 'under_review', 'assigned', 'processing', 'query_required'], true)) {
            $documentStatus = self::DOC_STATUS_PENDING;
            $documentStatusLabel = 'Pending';
            $documentStatusMessage = $availabilityMessage;
        } else {
            $documentStatus = self::DOC_STATUS_UNAVAILABLE;
            $documentStatusLabel = 'Unavailable';
            $documentStatusMessage = $availabilityMessage;
        }

        $photoDocPayload = null;
        if (!$hideUnreleasedManual) {
            $photoDoc = null;
            $photoDocIdMeta = trim((string)($details['photo_document_id'] ?? ''));
            if ($photoDocIdMeta !== '') {
                $photoDoc = $db->fetchOne(
                    "SELECT {$selectCols} FROM identity_result_documents WHERE id = :id AND domain = :dom AND record_id = :rid AND retrieval_status = 'ready' LIMIT 1",
                    ['id' => $photoDocIdMeta, 'dom' => $domain, 'rid' => $row['id']]
                );
            }
            if (!$photoDoc) {
                $photoDoc = $db->fetchOne(
                    "SELECT {$selectCols} FROM identity_result_documents WHERE domain = :dom AND record_id = :rid AND provider_document_ref = 'provider_photo' AND retrieval_status = 'ready' ORDER BY created_at DESC LIMIT 1",
                    ['dom' => $domain, 'rid' => $row['id']]
                );
            }
            if (
                $photoDoc
                && ($includeAdminFields || !$hasPhase6B || (($photoDoc['release_status'] ?? 'locked') === 'released' && ($photoDoc['verification_status'] ?? '') !== 'rejected'))
                && self::resolveStoredFilePath($photoDoc) !== null
            ) {
                $photoDocPayload = [
                    'id' => $photoDoc['id'],
                    'document_source' => $photoDoc['document_source'],
                    'is_provider_issued' => (bool)(int)($photoDoc['is_provider_issued'] ?? 0),
                    'source_label' => 'Subject Photograph',
                    'original_name' => $photoDoc['original_name'],
                    'mime_type' => $photoDoc['mime_type'] ?? 'image/jpeg',
                    'document_format' => 'image',
                    'file_size' => (int)($photoDoc['file_size'] ?? 0),
                    'sha256_hash' => $photoDoc['sha256_hash'] ?? null,
                    'retrieved_at' => $photoDoc['retrieved_at'] ?? $photoDoc['created_at'] ?? null,
                    'file_url' => $endpointBase . '?download=1&doc_id=' . urlencode((string)$photoDoc['id']),
                    'preview_url' => $endpointBase . '?doc_id=' . urlencode((string)$photoDoc['id']),
                    'download_url' => $endpointBase . '?download=1&doc_id=' . urlencode((string)$photoDoc['id']),
                ];
            }
        }

        $out = [
            'has_result_document' => $hasDoc,
            'has_photo' => ($photoDocPayload !== null),
            'result_document_id' => $hasDoc ? $doc['id'] : null,
            'result_source' => $hideUnreleasedManual ? null : ($hasDoc ? $doc['document_source'] : ($row['result_source'] ?? null)),
            'result_document' => $docPayload,
            'secondary_result_document' => $secondaryDocPayload,
            'result_photo_document' => $photoDocPayload,
            'provider_tracking_id' => $trackingId !== '' ? $trackingId : null,
            'result_details' => $details,
            'result_retrieval_status' => $hasDoc ? 'ready' : ($hideUnreleasedManual ? 'unavailable' : ($row['result_retrieval_status'] ?? 'unavailable')),
            'result_availability_state' => $availabilityState,
            'result_availability_message' => $availabilityMessage,
            'result_retrieved_at' => $hideUnreleasedManual ? null : ($row['result_retrieved_at'] ?? ($doc['retrieved_at'] ?? null)),
            'provider_supports_slip' => $providerSupportsSlip,
            'document_status' => $documentStatus,
            'document_status_label' => $documentStatusLabel,
            'document_status_message' => $documentStatusMessage,
            'document_type' => $documentType,
        ];

        if ($includeAdminFields) {
            $out['result_retrieval_error'] = $row['result_retrieval_error'] ?? null;
        }

        return $out;
    }

    public static function sanitizeResultFilename(string $rawName, string $ext = 'pdf'): string
    {
        $cleanExt = strtolower(trim($ext, '. '));
        if (!in_array($cleanExt, ['pdf', 'jpg', 'jpeg', 'png', 'webp'], true)) {
            $cleanExt = 'pdf';
        }
        $base = basename(str_replace(["\r", "\n", "\0", '"', "'", '/', '\\'], '_', trim($rawName)));
        $safe = preg_replace('/[^a-zA-Z0-9._-]/', '_', $base) ?? ('official_result.' . $cleanExt);
        $safe = ltrim($safe, '.');
        if ($safe === '') {
            $safe = 'official_result.' . $cleanExt;
        }
        $suffix = '.' . $cleanExt;
        if (!str_ends_with(strtolower($safe), $suffix)) {
            $safe = preg_replace('/\.(pdf|jpe?g|png|webp)$/i', '', $safe) . $suffix;
        }
        return substr($safe, 0, 120);
    }

    public static function sanitizePdfFilename(string $rawName): string
    {
        return self::sanitizeResultFilename($rawName, 'pdf');
    }

    // -------------------------------------------------------------------------
    // Internal Private Helpers
    // -------------------------------------------------------------------------

    private static function loadRuntimeEnvOnce(): void
    {
        $envFile = dirname(__DIR__) . '/config/env.php';
        if (is_file($envFile)) {
            require_once $envFile;
        }
    }

    private static function readEnvValue(string $key): string
    {
        $v = getenv($key);
        if ($v === false && isset($_ENV[$key])) {
            $v = (string)$_ENV[$key];
        }
        if ($v === false && isset($_SERVER[$key])) {
            $v = (string)$_SERVER[$key];
        }
        return trim((string)$v);
    }

    private static function normalizeRawPath(string $path): string
    {
        return rtrim(str_replace('\\', '/', trim($path)), '/');
    }

    private static function normalizedWebDocumentRoot(): ?string
    {
        $raw = trim((string)($_SERVER['DOCUMENT_ROOT'] ?? ''));
        if ($raw === '') {
            return null;
        }
        $real = realpath($raw);
        return $real !== false ? $real : self::normalizeRawPath($raw);
    }

    /**
     * @return string[]
     */
    private static function getOutsideWebRootCandidates(?string $docRoot, bool $isStaging): array
    {
        $folder = $isStaging ? 'hambak_staging_private_storage' : 'hambak_private_storage';
        $candidates = [];
        $homeDir = self::readEnvValue('HOME');

        if ($docRoot !== null && $docRoot !== '') {
            $parentDoc = dirname($docRoot);
            if ($parentDoc !== '/' && $parentDoc !== '' && $parentDoc !== $docRoot) {
                $candidates[] = rtrim($parentDoc, '/') . '/' . $folder;
            }
        }
        if ($homeDir !== '') {
            $candidates[] = rtrim($homeDir, '/') . '/' . $folder;
        }
        $appParent = dirname(__DIR__, 2);
        if ($appParent !== '/' && $appParent !== '') {
            $candidates[] = rtrim($appParent, '/') . '/' . $folder;
        }

        return array_values(array_unique($candidates));
    }

    private static function validateAndProvisionRoot(string $rawPath, ?string $docRoot, bool $isStaging, bool $allowLocalFallback): string
    {
        $trimmed = trim($rawPath);
        if ($trimmed === '' || str_contains($trimmed, "\0")) {
            throw new \RuntimeException('Private storage path is empty or invalid.');
        }
        foreach (explode('/', str_replace('\\', '/', $trimmed)) as $seg) {
            if ($seg === '..') {
                throw new \RuntimeException('Private storage path must not contain traversal segments.');
            }
        }
        if (!str_starts_with($trimmed, '/')) {
            throw new \RuntimeException('Private storage path must be an absolute filesystem path.');
        }

        // Prevent staging/production from colliding inside fallback directories
        $norm = self::normalizeRawPath($trimmed);
        $appFallbackProd = self::normalizeRawPath(dirname(__DIR__) . '/storage');
        if ($isStaging && ($norm === $appFallbackProd || str_starts_with($norm, $appFallbackProd . '/'))) {
            throw new \RuntimeException('Staging storage must remain isolated from production storage directories.');
        }

        if (!is_dir($trimmed)) {
            if (!@mkdir($trimmed, 0750, true) && !is_dir($trimmed)) {
                throw new \RuntimeException('Configured private storage directory could not be created.');
            }
        }
        if (is_link($trimmed)) {
            throw new \RuntimeException('Private storage root cannot be a symbolic link.');
        }
        $realRoot = realpath($trimmed);
        if ($realRoot === false || !is_dir($realRoot)) {
            throw new \RuntimeException('Configured private storage directory could not be resolved.');
        }

        if (!$allowLocalFallback && $docRoot !== null && $docRoot !== '') {
            $normDoc = rtrim($docRoot, DIRECTORY_SEPARATOR);
            if ($realRoot === $normDoc || str_starts_with($realRoot, $normDoc . DIRECTORY_SEPARATOR)) {
                throw new \RuntimeException('Private storage root must not reside inside public web DOCUMENT_ROOT.');
            }
        }

        self::hardenPrivateDirectory($realRoot);

        // Verify active writability cleanly
        $probe = $realRoot . '/.probe_' . bin2hex(random_bytes(4));
        if (@file_put_contents($probe, 'ok') === false) {
            throw new \RuntimeException('Configured private storage directory is not writable.');
        }
        @unlink($probe);

        return $realRoot;
    }

    private static function hardenPrivateDirectory(string $dir): void
    {
        if (!is_dir($dir)) {
            if (!@mkdir($dir, 0750, true) && !is_dir($dir)) {
                throw new \RuntimeException('Failed to create private storage directory.');
            }
        }
        if (is_link($dir)) {
            throw new \RuntimeException('Private storage subdirectory cannot be a symbolic link.');
        }
        @chmod($dir, 0750);

        $htaccess = $dir . '/.htaccess';
        if (!is_file($htaccess)) {
            $rules = "Options -Indexes\n<IfModule mod_authz_core.c>\n    Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n    Order allow,deny\n    Deny from all\n</IfModule>\n";
            @file_put_contents($htaccess, $rules);
            @chmod($htaccess, 0640);
        }

        $indexFile = $dir . '/index.php';
        if (!is_file($indexFile)) {
            @file_put_contents($indexFile, "<?php http_response_code(403); exit;\n");
            @chmod($indexFile, 0640);
        }
    }

    private static function writeStagedFile(string $tmpFile, string $bytes): void
    {
        $written = @file_put_contents($tmpFile, $bytes, LOCK_EX);
        if ($written === false || $written !== strlen($bytes)) {
            @unlink($tmpFile);
            throw new \RuntimeException('Failed to stage document bytes in private temporary storage.');
        }
        @chmod($tmpFile, 0640);
    }

    private static function promoteAndVerifyFile(string $tmpFile, string $destPath, string $expectedSha256, int $expectedSize): void
    {
        if (!@rename($tmpFile, $destPath)) {
            @unlink($tmpFile);
            throw new \RuntimeException('Failed to promote staged document into private storage.');
        }
        @chmod($destPath, 0640);

        if (!is_file($destPath) || is_link($destPath)) {
            @unlink($destPath);
            throw new \RuntimeException('Promoted document file failed existence verification.');
        }
        $actualSize = @filesize($destPath);
        $actualHash = @hash_file('sha256', $destPath);
        if ($actualSize !== $expectedSize || !is_string($actualHash) || !hash_equals($expectedSha256, $actualHash)) {
            @unlink($destPath);
            throw new \RuntimeException('Promoted document failed cryptographic checksum verification.');
        }
    }

    private static function detectBufferMime(string $bytes): string
    {
        if (class_exists('finfo')) {
            $finfo = new \finfo(FILEINFO_MIME_TYPE);
            $detected = $finfo->buffer($bytes);
            return is_string($detected) ? strtolower(trim($detected)) : '';
        }
        if (function_exists('finfo_open')) {
            $f = @finfo_open(FILEINFO_MIME_TYPE);
            if ($f !== false) {
                $detected = @finfo_buffer($f, $bytes);
                @finfo_close($f);
                return is_string($detected) ? strtolower(trim($detected)) : '';
            }
        }
        return '';
    }

    private static function uploadErrorMessage(int $code): string
    {
        return match ($code) {
            UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE => 'Uploaded file exceeds the maximum allowed upload size.',
            UPLOAD_ERR_PARTIAL => 'Uploaded file was only partially transmitted. Please try again.',
            UPLOAD_ERR_NO_FILE => 'Please attach a valid document to upload.',
            UPLOAD_ERR_NO_TMP_DIR => 'Server temporary upload folder is unavailable.',
            UPLOAD_ERR_CANT_WRITE => 'Server failed to write uploaded file.',
            UPLOAD_ERR_EXTENSION => 'File upload was stopped by a server extension.',
            default => 'Uploaded file could not be processed.',
        };
    }

    private static function tableForDomain(string $domain): string
    {
        return match ($domain) {
            'enrolment' => 'enrolment_orders',
            'verification' => 'verification_records',
            'modification' => 'modification_requests',
            'neco_ncee' => 'neco_registration_batches',
            default => throw new \InvalidArgumentException('Unsupported document domain: ' . $domain),
        };
    }

    private static function hasResultDocsPhase6BColumns(Database $db): bool
    {
        static $cache = null;
        if ($cache !== null) {
            return $cache;
        }
        try {
            $row = $db->fetchOne(
                'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "identity_result_documents" AND COLUMN_NAME = "release_status" LIMIT 1'
            );
            $cache = (bool)$row;
        } catch (Throwable) {
            $cache = false;
        }
        return $cache;
    }

    private static function hasUploadedDocsPhase6BColumns(Database $db): bool
    {
        static $cache = null;
        if ($cache !== null) {
            return $cache;
        }
        try {
            $row = $db->fetchOne(
                'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "uploaded_documents" AND COLUMN_NAME = "storage_root_key" LIMIT 1'
            );
            $cache = (bool)$row;
        } catch (Throwable) {
            $cache = false;
        }
        return $cache;
    }

    private static function primaryHasDifferentProviderRef(array $lockedDocs, string $primaryId, string $incomingProviderDocRef): bool
    {
        foreach ($lockedDocs as $ld) {
            if ((string)$ld['id'] === $primaryId) {
                $existingRef = trim((string)($ld['provider_document_ref'] ?? ''));
                return $existingRef !== '' && $existingRef !== $incomingProviderDocRef;
            }
        }
        return false;
    }
}
