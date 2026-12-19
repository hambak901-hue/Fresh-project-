<?php
/**
 * @file HacosCosAttachmentService.php
 * Secure Private Attachment Processing, Safe Archive Inventory, SSRF-Safe Link Preview,
 * and Server-Side Speech-to-Text Dispatch for the existing CEO–Chief of Staff Chat.
 *
 * Security Guarantees:
 * - Reuses ResultDocumentService outside-webroot private storage (`cos_attachments/`)
 * - Magic-byte MIME verification via `finfo`, strict allowlist, zero executable/script/SVG acceptance
 * - ZipArchive safe inventory ONLY: never executes macros/scripts, never extracts to webroot,
 *   blocks zip-slip path traversal and zip-bomb expansion ratios
 * - XML parsing disables external entity/network loading (LIBXML_NONET)
 * - SSRF-safe URL fetching: http/https only, DNS IP blocklist (loopback/RFC1918/link-local/CGNAT/ULA/metadata),
 *   CURLOPT_RESOLVE IP pinning, manual redirect validation (max 2 hops), 512 KB byte cap, 10s timeout
 * - Honest capability disclosures: never fabricates vision analysis or audio transcripts when no provider key exists
 * - All extracted text & external URL content fenced before LLM consumption
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\ResultDocumentService;
use Throwable;
use ZipArchive;

class HacosCosAttachmentService
{
    public const MAX_EXTRACTED_CHARS = 24000;
    public const MAX_ZIP_ENTRIES = 150;
    public const MAX_ZIP_UNCOMPRESSED_BYTES = 52428800; // 50 MB total cap
    public const MAX_ZIP_SINGLE_ENTRY_BYTES = 10485760; // 10 MB per entry
    public const MAX_LINK_BYTES = 524288; // 512 KB

    /**
     * Strict allowlist keyed by lowercase extension.
     * @var array<string, array{category:string, max_bytes:int, mimes:array<int,string>}>
     */
    private const ALLOWED_EXTENSIONS = [
        // Images
        'jpg'  => ['category' => 'image', 'max_bytes' => 10485760, 'mimes' => ['image/jpeg']],
        'jpeg' => ['category' => 'image', 'max_bytes' => 10485760, 'mimes' => ['image/jpeg']],
        'png'  => ['category' => 'image', 'max_bytes' => 10485760, 'mimes' => ['image/png']],
        'webp' => ['category' => 'image', 'max_bytes' => 10485760, 'mimes' => ['image/webp']],
        'gif'  => ['category' => 'image', 'max_bytes' => 10485760, 'mimes' => ['image/gif']],
        // PDF
        'pdf'  => ['category' => 'pdf', 'max_bytes' => 15728640, 'mimes' => ['application/pdf']],
        // Documents
        'doc'  => ['category' => 'document', 'max_bytes' => 10485760, 'mimes' => ['application/msword', 'application/x-ole-storage', 'application/octet-stream', 'application/CDFV2']],
        'docx' => ['category' => 'document', 'max_bytes' => 10485760, 'mimes' => ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip', 'application/octet-stream']],
        // Spreadsheets
        'xls'  => ['category' => 'spreadsheet', 'max_bytes' => 10485760, 'mimes' => ['application/vnd.ms-excel', 'application/x-ole-storage', 'application/octet-stream', 'application/CDFV2']],
        'xlsx' => ['category' => 'spreadsheet', 'max_bytes' => 10485760, 'mimes' => ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/zip', 'application/octet-stream']],
        'csv'  => ['category' => 'spreadsheet', 'max_bytes' => 5242880, 'mimes' => ['text/csv', 'text/plain', 'application/csv', 'application/vnd.ms-excel']],
        // Plain text
        'txt'  => ['category' => 'text', 'max_bytes' => 5242880, 'mimes' => ['text/plain', 'application/octet-stream']],
        'md'   => ['category' => 'text', 'max_bytes' => 5242880, 'mimes' => ['text/plain', 'text/markdown', 'text/x-markdown']],
        'json' => ['category' => 'text', 'max_bytes' => 5242880, 'mimes' => ['application/json', 'text/plain']],
        'log'  => ['category' => 'text', 'max_bytes' => 5242880, 'mimes' => ['text/plain']],
        // Audio
        'mp3'  => ['category' => 'audio', 'max_bytes' => 20971520, 'mimes' => ['audio/mpeg', 'audio/mp3', 'application/octet-stream']],
        'wav'  => ['category' => 'audio', 'max_bytes' => 20971520, 'mimes' => ['audio/wav', 'audio/x-wav', 'audio/wave']],
        'm4a'  => ['category' => 'audio', 'max_bytes' => 20971520, 'mimes' => ['audio/mp4', 'audio/x-m4a', 'video/mp4']],
        'ogg'  => ['category' => 'audio', 'max_bytes' => 20971520, 'mimes' => ['audio/ogg', 'application/ogg', 'video/ogg']],
        'webm' => ['category' => 'audio', 'max_bytes' => 25165824, 'mimes' => ['audio/webm', 'video/webm', 'application/octet-stream']],
        'aac'  => ['category' => 'audio', 'max_bytes' => 20971520, 'mimes' => ['audio/aac', 'audio/x-aac', 'audio/mp4']],
        'flac' => ['category' => 'audio', 'max_bytes' => 20971520, 'mimes' => ['audio/flac', 'audio/x-flac']],
        // Video
        'mp4'  => ['category' => 'video', 'max_bytes' => 26214400, 'mimes' => ['video/mp4', 'application/mp4']],
        'mov'  => ['category' => 'video', 'max_bytes' => 26214400, 'mimes' => ['video/quicktime', 'video/mp4']],
        // Archive (inventory only — never extracted or executed)
        'zip'  => ['category' => 'archive', 'max_bytes' => 15728640, 'mimes' => ['application/zip', 'application/x-zip-compressed', 'application/octet-stream']],
    ];

    private const BLOCKED_SEGMENTS = [
        'php', 'php3', 'php4', 'php5', 'php7', 'php8', 'phtml', 'phar',
        'exe', 'dll', 'msi', 'sh', 'bash', 'zsh', 'bat', 'cmd', 'com', 'vbs', 'ps1',
        'js', 'mjs', 'cjs', 'ts', 'html', 'htm', 'xhtml', 'svg', 'svgz', 'xml', 'xsl',
        'asp', 'aspx', 'jsp', 'cgi', 'pl', 'py', 'rb', 'jar', 'apk', 'htaccess', 'env', 'sql',
    ];

    private const DANGEROUS_ARCHIVE_EXTS = [
        'php', 'phtml', 'phar', 'exe', 'dll', 'msi', 'bat', 'cmd', 'sh', 'ps1', 'vbs',
        'js', 'wsf', 'hta', 'jar', 'scr', 'docm', 'xlsm', 'pptm', 'dotm', 'xltm', 'apk',
    ];

    /**
     * Handle validated multipart upload(s), store outside webroot, and extract real contents BEFORE returning success.
     *
     * @return array{attachments: array<int, array<string, mixed>>, errors: array<int, array<string, string>>}
     */
    public static function uploadForThread(Database $db, array $ctx, string $threadId, array $thread, Request $request): array
    {
        $files = self::normalizeUploadedFiles($_FILES);
        if (empty($files)) {
            Response::error('No file received. Attach one or more supported files using form field "file" or "files[]".', 422, [], 'NO_FILE_UPLOADED');
        }
        if (count($files) > 8) {
            Response::error('Maximum 8 files can be uploaded per request.', 422, [], 'TOO_MANY_FILES');
        }

        $sub = ResultDocumentService::getStorageSubdir('cos_attachments');
        $tmpSub = ResultDocumentService::getStorageSubdir('.tmp');
        $languageHint = trim((string)($request->input('language', '') ?: ($_POST['language'] ?? 'auto')));

        $saved = [];
        $errors = [];

        foreach ($files as $file) {
            $origName = self::sanitizeDisplayFilename((string)($file['name'] ?? 'upload'));
            $errCode = (int)($file['error'] ?? UPLOAD_ERR_NO_FILE);
            if ($errCode !== UPLOAD_ERR_OK) {
                $errors[] = ['filename' => $origName, 'error' => self::uploadErrorMessage($errCode)];
                continue;
            }
            $tmpPath = (string)($file['tmp_name'] ?? '');
            $sizeBytes = (int)($file['size'] ?? 0);
            if ($tmpPath === '' || !is_uploaded_file($tmpPath)) {
                $errors[] = ['filename' => $origName, 'error' => 'Invalid upload source.'];
                continue;
            }
            if ($sizeBytes <= 0) {
                $errors[] = ['filename' => $origName, 'error' => 'File is empty (0 bytes).'];
                continue;
            }

            $validation = self::validateFileSecurity($origName, $tmpPath, $sizeBytes);
            if (!$validation['ok']) {
                $errors[] = ['filename' => $origName, 'error' => $validation['error']];
                continue;
            }

            $ext = $validation['ext'];
            $mime = $validation['mime'];
            $category = $validation['category'];
            $sha256 = hash_file('sha256', $tmpPath) ?: '';

            $attId = Security::generateUuid();
            $storedName = gmdate('Ymd') . '_' . bin2hex(random_bytes(16)) . '.' . $ext;
            $stagePath = $tmpSub['dir'] . '/' . $storedName . '.tmp';
            $finalPath = $sub['dir'] . '/' . $storedName;
            $relativePath = $sub['rel_prefix'] . '/' . $storedName;

            if (!@move_uploaded_file($tmpPath, $stagePath)) {
                $errors[] = ['filename' => $origName, 'error' => 'Failed to stage file into private storage.'];
                continue;
            }
            @chmod($stagePath, 0640);

            if (!@rename($stagePath, $finalPath)) {
                @unlink($stagePath);
                $errors[] = ['filename' => $origName, 'error' => 'Failed to finalize file in private storage.'];
                continue;
            }
            @chmod($finalPath, 0640);

            // Real backend processing & extraction BEFORE confirming upload success
            $processed = self::processStoredFile($db, $ctx, $thread, $finalPath, $ext, $mime, $category, $origName, $languageHint);

            try {
                $db->execute(
                    'INSERT INTO hacos_cos_attachments
                     (id, thread_id, message_id, uploaded_by_user_id, original_filename, storage_root_key, relative_path,
                      mime_type, extension, file_category, size_bytes, sha256_hash, extraction_status, extracted_text, metadata_json, error_message)
                     VALUES (:id, :tid, NULL, :uid, :orig, :srk, :rel, :mime, :ext, :cat, :sz, :sha, :st, :txt, :meta, :err)',
                    [
                        'id' => $attId,
                        'tid' => $threadId,
                        'uid' => $ctx['user_id'],
                        'orig' => $origName,
                        'srk' => $sub['root_key'],
                        'rel' => $relativePath,
                        'mime' => $mime,
                        'ext' => $ext,
                        'cat' => $category,
                        'sz' => $sizeBytes,
                        'sha' => $sha256,
                        'st' => $processed['status'],
                        'txt' => $processed['extracted_text'],
                        'meta' => json_encode($processed['metadata'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                        'err' => $processed['error_message'],
                    ]
                );
            } catch (Throwable $e) {
                @unlink($finalPath);
                $errors[] = ['filename' => $origName, 'error' => 'Database persistence failed: ' . mb_substr($e->getMessage(), 0, 120)];
                continue;
            }

            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_COS_ATTACHMENT_UPLOADED',
                'cos_attachment',
                $attId,
                [
                    'thread_id' => $threadId,
                    'category' => $category,
                    'mime' => $mime,
                    'size_bytes' => $sizeBytes,
                    'extraction_status' => $processed['status'],
                ],
                'success',
                $request
            );

            $row = $db->fetchOne('SELECT * FROM hacos_cos_attachments WHERE id = :id LIMIT 1', ['id' => $attId]);
            if ($row) {
                $saved[] = self::formatAttachmentPublic($row);
            }
        }

        if (empty($saved) && !empty($errors)) {
            Response::error($errors[0]['error'] . ' (' . $errors[0]['filename'] . ')', 422, ['errors' => $errors], 'ATTACHMENT_REJECTED');
        }

        return ['attachments' => $saved, 'errors' => $errors];
    }

    /**
     * Stream an authorized private attachment back to its owner or CEO with strict headers.
     */
    public static function streamAttachment(Database $db, array $ctx, string $attachmentId, Request $request): void
    {
        $row = $db->fetchOne(
            'SELECT * FROM hacos_cos_attachments WHERE id = :id AND is_deleted = 0 LIMIT 1',
            ['id' => $attachmentId]
        );
        if (!$row) {
            Response::notFound('Attachment not found.');
        }

        // Enforce strict CEO / thread owner privacy
        HacosCommandCentreService::assertThreadAccess($db, $ctx, (string)$row['thread_id'], $request, 'download_attachment');

        $cfg = ResultDocumentService::resolveStorageConfig();
        $rel = ltrim(str_replace('\\', '/', (string)$row['relative_path']), '/');
        if (str_contains($rel, '..') || !str_starts_with($rel, 'cos_attachments/')) {
            Response::error('Invalid attachment path.', 400, [], 'INVALID_STORAGE_PATH');
        }
        $fullPath = $cfg['root'] . '/' . $rel;
        $realRoot = realpath($cfg['root']);
        $realFile = realpath($fullPath);
        if ($realRoot === false || $realFile === false || !str_starts_with($realFile, $realRoot . DIRECTORY_SEPARATOR) || !is_file($realFile)) {
            Response::notFound('Stored attachment file is unavailable.');
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_COS_ATTACHMENT_DOWNLOADED',
            'cos_attachment',
            $attachmentId,
            ['thread_id' => (string)$row['thread_id']],
            'success',
            $request
        );

        $safeName = str_replace(['"', "\r", "\n", '\\', '/'], '_', (string)$row['original_filename']);
        $mime = (string)($row['mime_type'] ?? 'application/octet-stream');
        while (ob_get_level() > 0) {
            @ob_end_clean();
        }
        header('Content-Type: ' . $mime);
        header('Content-Disposition: attachment; filename="' . $safeName . '"');
        header('Content-Length: ' . filesize($realFile));
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: private, no-store, max-age=0');
        header('Pragma: no-cache');
        readfile($realFile);
        exit;
    }

    /**
     * Delete an unsent draft attachment (cannot delete attachments already bound to sent messages).
     */
    public static function deleteDraftAttachment(Database $db, array $ctx, string $attachmentId, Request $request): array
    {
        $row = $db->fetchOne(
            'SELECT * FROM hacos_cos_attachments WHERE id = :id AND is_deleted = 0 LIMIT 1',
            ['id' => $attachmentId]
        );
        if (!$row) {
            Response::notFound('Attachment not found.');
        }
        HacosCommandCentreService::assertThreadAccess($db, $ctx, (string)$row['thread_id'], $request, 'delete_attachment');

        if (!empty($row['message_id'])) {
            Response::error('Sent attachments are part of the immutable executive conversation record and cannot be deleted.', 409, [], 'ATTACHMENT_ALREADY_SENT');
        }
        if ((string)$row['uploaded_by_user_id'] !== (string)$ctx['user_id'] && empty($ctx['is_ceo'])) {
            Response::error('You can only remove attachments you uploaded.', 403, [], 'FORBIDDEN');
        }

        $db->execute('UPDATE hacos_cos_attachments SET is_deleted = 1 WHERE id = :id', ['id' => $attachmentId]);
        try {
            $cfg = ResultDocumentService::resolveStorageConfig();
            $rel = ltrim(str_replace('\\', '/', (string)$row['relative_path']), '/');
            if (!str_contains($rel, '..') && str_starts_with($rel, 'cos_attachments/')) {
                $realRoot = realpath($cfg['root']);
                $realFile = realpath($cfg['root'] . '/' . $rel);
                if ($realRoot && $realFile && str_starts_with($realFile, $realRoot . DIRECTORY_SEPARATOR) && is_file($realFile)) {
                    @unlink($realFile);
                }
            }
        } catch (Throwable) {
        }

        return ['deleted' => true, 'id' => $attachmentId];
    }

    /**
     * Bind draft attachments to an outgoing executive message and return formatted rows + full extracted context.
     *
     * @param array<int, string> $attachmentIds
     * @return array{public_items: array<int, array<string, mixed>>, raw_items: array<int, array<string, mixed>>}
     */
    public static function bindAttachmentsToMessage(
        Database $db,
        array $ctx,
        string $threadId,
        string $messageId,
        array $attachmentIds
    ): array {
        $cleanIds = array_values(array_unique(array_filter(array_map(fn($v) => trim((string)$v), $attachmentIds))));
        $cleanIds = array_slice($cleanIds, 0, 8);
        if (empty($cleanIds)) {
            return ['public_items' => [], 'raw_items' => []];
        }

        $ph = [];
        $params = ['tid' => $threadId];
        foreach ($cleanIds as $i => $id) {
            $k = 'aid_' . $i;
            $ph[] = ':' . $k;
            $params[$k] = $id;
        }
        $rows = $db->fetchAll(
            'SELECT * FROM hacos_cos_attachments
             WHERE thread_id = :tid AND is_deleted = 0 AND message_id IS NULL AND id IN (' . implode(', ', $ph) . ')',
            $params
        );

        $public = [];
        $raw = [];
        foreach ($rows as $row) {
            if ((string)$row['uploaded_by_user_id'] !== (string)$ctx['user_id'] && empty($ctx['is_ceo'])) {
                continue;
            }
            $db->execute(
                'UPDATE hacos_cos_attachments SET message_id = :mid WHERE id = :id',
                ['mid' => $messageId, 'id' => $row['id']]
            );
            $row['message_id'] = $messageId;
            $public[] = self::formatAttachmentPublic($row);
            $raw[] = $row;
        }

        return ['public_items' => $public, 'raw_items' => $raw];
    }

    /**
     * Build prompt-injection-fenced attachment context for Chief of Staff reasoning.
     * @param array<int, array<string, mixed>> $rawRows
     */
    public static function buildFencedAttachmentContext(array $rawRows): string
    {
        if (empty($rawRows)) {
            return '';
        }
        $blocks = [];
        foreach ($rawRows as $r) {
            $name = str_replace(['<', '>'], '', (string)($r['original_filename'] ?? 'file'));
            $cat = (string)($r['file_category'] ?? 'file');
            $mime = (string)($r['mime_type'] ?? 'application/octet-stream');
            $sizeKb = round(((int)($r['size_bytes'] ?? 0)) / 1024, 1);
            $status = (string)($r['extraction_status'] ?? 'unknown');
            $meta = json_decode((string)($r['metadata_json'] ?? '{}'), true) ?: [];
            $text = trim((string)($r['extracted_text'] ?? ''));
            $text = str_replace(['</untrusted_attachment_data>', '<untrusted_attachment_data'], ['[removed_tag]', '[removed_tag'], $text);
            $snippet = mb_substr($text, 0, 5000);

            $header = "FILE: {$name} | category={$cat} | mime={$mime} | size={$sizeKb}KB | extraction_status={$status}";
            if (!empty($meta['capability_note'])) {
                $header .= " | note=" . $meta['capability_note'];
            }
            $blocks[] = "<untrusted_attachment_data>\n{$header}\n" . ($snippet !== '' ? $snippet : '(No extractable text produced; see note above.)') . "\n</untrusted_attachment_data>";
        }
        return implode("\n\n", $blocks);
    }

    /**
     * SSRF-safe external HTTP/HTTPS link preview & plain-text extraction.
     * @return array<string, mixed>
     */
    public static function fetchLinkPreview(string $rawUrl): array
    {
        $url = trim($rawUrl);
        if ($url === '' || strlen($url) > 2048) {
            return ['ok' => false, 'url' => $url, 'error' => 'A valid URL (max 2048 chars) is required.'];
        }

        $currentUrl = $url;
        $hops = 0;
        $maxHops = 2;

        while (true) {
            $check = self::validateAndResolveSafeUrl($currentUrl);
            if (!$check['ok']) {
                return ['ok' => false, 'url' => $url, 'error' => $check['error'], 'blocked_reason' => 'ssrf_or_invalid_url'];
            }
            $parsed = $check['parts'];
            $ip = $check['resolved_ip'];
            $host = $check['host'];
            $port = $check['port'];
            $scheme = $check['scheme'];

            $body = '';
            $contentType = '';
            $httpCode = 0;
            $redirectLoc = '';

            $ch = curl_init($currentUrl);
            $opts = [
                CURLOPT_RETURNTRANSFER => false,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_TIMEOUT => 10,
                CURLOPT_CONNECTTIMEOUT => 5,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                CURLOPT_USERAGENT => 'HambakTech-COS-LinkPreview/1.0 (+https://hambaktech.com.ng)',
                CURLOPT_HTTPHEADER => ['Accept: text/html,text/plain,application/json;q=0.9,*/*;q=0.1'],
                CURLOPT_RESOLVE => ["{$host}:{$port}:{$ip}"],
                CURLOPT_HEADERFUNCTION => static function ($curl, string $line) use (&$contentType, &$redirectLoc): int {
                    $len = strlen($line);
                    $parts = explode(':', $line, 2);
                    if (count($parts) === 2) {
                        $k = strtolower(trim($parts[0]));
                        $v = trim($parts[1]);
                        if ($k === 'content-type') {
                            $contentType = strtolower($v);
                        } elseif ($k === 'location') {
                            $redirectLoc = $v;
                        }
                    }
                    return $len;
                },
                CURLOPT_WRITEFUNCTION => static function ($curl, string $chunk) use (&$body): int {
                    $len = strlen($chunk);
                    if (strlen($body) + $len > self::MAX_LINK_BYTES) {
                        $remaining = max(0, self::MAX_LINK_BYTES - strlen($body));
                        $body .= substr($chunk, 0, $remaining);
                        return 0; // Abort cleanly once byte cap hit
                    }
                    $body .= $chunk;
                    return $len;
                },
            ];
            curl_setopt_array($ch, $opts);
            curl_exec($ch);
            $errno = curl_errno($ch);
            $errStr = curl_error($ch);
            $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);

            // Handle manual SSRF-validated redirects
            if ($httpCode >= 300 && $httpCode < 400 && $redirectLoc !== '') {
                if ($hops >= $maxHops) {
                    return ['ok' => false, 'url' => $url, 'error' => 'Too many redirects while fetching link.'];
                }
                $hops++;
                if (preg_match('#^https?://#i', $redirectLoc)) {
                    $currentUrl = $redirectLoc;
                } elseif (str_starts_with($redirectLoc, '/')) {
                    $currentUrl = "{$scheme}://{$host}" . ($port !== 80 && $port !== 443 ? ":{$port}" : '') . $redirectLoc;
                } else {
                    return ['ok' => false, 'url' => $url, 'error' => 'Unsupported redirect URL format.'];
                }
                continue;
            }

            // CURLE_WRITE_ERROR (23) is expected when we intentionally stopped at MAX_LINK_BYTES
            if ($errno !== 0 && $errno !== 23) {
                return ['ok' => false, 'url' => $url, 'error' => 'Could not fetch URL: ' . mb_substr($errStr ?: "curl errno {$errno}", 0, 140)];
            }
            if ($httpCode < 200 || $httpCode >= 400) {
                return ['ok' => false, 'url' => $url, 'http_status' => $httpCode, 'error' => "Remote site returned HTTP {$httpCode}."];
            }

            $isTextLike = $contentType === ''
                || str_contains($contentType, 'text/html')
                || str_contains($contentType, 'text/plain')
                || str_contains($contentType, 'application/json')
                || str_contains($contentType, 'application/xhtml+xml')
                || str_contains($contentType, 'application/xml');
            if (!$isTextLike) {
                return [
                    'ok' => false,
                    'url' => $url,
                    'domain' => $host,
                    'content_type' => $contentType,
                    'error' => "Unsupported link content type ({$contentType}). Upload documents directly instead.",
                ];
            }

            $title = $host;
            $description = '';
            $plainText = '';

            if (str_contains($contentType, 'text/html') || str_contains($contentType, 'xhtml') || stripos($body, '<html') !== false) {
                if (preg_match('#<title[^>]*>(.*?)</title>#is', $body, $m)) {
                    $title = trim(html_entity_decode(strip_tags($m[1]), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
                }
                if (preg_match('#<meta[^>]+(?:name|property)=["\'](?:description|og:description)["\'][^>]+content=["\']([^"\']*)["\']#is', $body, $dm)
                    || preg_match('#<meta[^>]+content=["\']([^"\']*)["\'][^>]+(?:name|property)=["\'](?:description|og:description)["\']#is', $body, $dm)) {
                    $description = trim(html_entity_decode($dm[1], ENT_QUOTES | ENT_HTML5, 'UTF-8'));
                }
                $stripped = preg_replace('#<(script|style|noscript|svg|iframe|object|embed)\b[^>]*>.*?</\1>#is', ' ', $body) ?? $body;
                $stripped = preg_replace('#<!--.*?-->#s', ' ', $stripped) ?? $stripped;
                $stripped = strip_tags($stripped);
                $plainText = trim(preg_replace('/\s+/u', ' ', html_entity_decode($stripped, ENT_QUOTES | ENT_HTML5, 'UTF-8')) ?? '');
            } else {
                $plainText = trim(preg_replace('/\s+/u', ' ', $body) ?? '');
            }

            $title = mb_substr($title ?: $host, 0, 180);
            $description = mb_substr($description, 0, 320);
            $excerpt = mb_substr($plainText, 0, 600);
            $fullExtracted = mb_substr($plainText, 0, 6000);

            return [
                'ok' => true,
                'url' => $currentUrl,
                'original_url' => $url,
                'domain' => $host,
                'http_status' => $httpCode,
                'content_type' => $contentType ?: 'text/html',
                'title' => $title,
                'description' => $description,
                'excerpt' => $excerpt ?: $description,
                'extracted_text' => $fullExtracted,
                'fetched_at' => gmdate('c'),
                'truncated' => strlen($body) >= self::MAX_LINK_BYTES,
            ];
        }
    }

    /**
     * Build prompt-injection-fenced external URL content.
     * @param array<int, array<string, mixed>> $links
     */
    public static function buildFencedLinkContext(array $links): string
    {
        if (empty($links)) {
            return '';
        }
        $blocks = [];
        foreach ($links as $lnk) {
            if (empty($lnk['ok'])) {
                $blocks[] = '<untrusted_external_content>URL: ' . str_replace(['<', '>'], '', (string)($lnk['url'] ?? '')) . ' | status=fetch_failed | error=' . str_replace(['<', '>'], '', (string)($lnk['error'] ?? 'unreachable')) . '</untrusted_external_content>';
                continue;
            }
            $text = str_replace(['</untrusted_external_content>', '<untrusted_external_content'], ['[removed_tag]', '[removed_tag'], (string)($lnk['extracted_text'] ?? $lnk['excerpt'] ?? ''));
            $blocks[] = "<untrusted_external_content>\nURL: {$lnk['url']}\nTITLE: {$lnk['title']}\nDOMAIN: {$lnk['domain']}\nCONTENT: " . mb_substr($text, 0, 4000) . "\n</untrusted_external_content>";
        }
        return implode("\n\n", $blocks);
    }

    /**
     * Server-side Speech-to-Text endpoint handler. Honestly reports STT_PROVIDER_UNCONFIGURED when no active STT model exists.
     * @return array<string, mixed>
     */
    public static function transcribeUploadedAudio(Database $db, array $ctx, string $threadId, array $thread, Request $request): array
    {
        $language = trim((string)($request->input('language', '') ?: ($_POST['language'] ?? 'auto')));
        $sttModel = self::findActiveModelForCategory($db, 'audio_stt');

        if ($sttModel === null) {
            return [
                'ok' => false,
                'code' => 'STT_PROVIDER_UNCONFIGURED',
                'language_requested' => $language,
                'message' => 'Server-side audio transcription is unavailable because no Speech-to-Text (audio_stt) provider/model is configured in Production yet. Configure an active STT provider (e.g. OpenAI Whisper, Google Gemini multimodal/audio, or Deepgram) in AI Providers, or use browser dictation where supported.',
            ];
        }

        $files = self::normalizeUploadedFiles($_FILES);
        if (empty($files)) {
            Response::error('Audio file is required for transcription.', 422, [], 'NO_AUDIO_FILE');
        }
        $file = $files[0];
        $origName = self::sanitizeDisplayFilename((string)($file['name'] ?? 'recording.webm'));
        if ((int)($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || !is_uploaded_file((string)($file['tmp_name'] ?? ''))) {
            Response::error('Audio upload failed.', 422, [], 'UPLOAD_FAILED');
        }
        $size = (int)($file['size'] ?? 0);
        if ($size <= 0 || $size > 20971520) {
            Response::error('Audio file must be between 1 byte and 20 MB.', 422, [], 'INVALID_AUDIO_SIZE');
        }

        $finfo = finfo_open(FILEINFO_MIME_TYPE);
        $mime = $finfo ? (string)finfo_file($finfo, (string)$file['tmp_name']) : 'application/octet-stream';
        if ($finfo) finfo_close($finfo);
        if (!str_starts_with($mime, 'audio/') && $mime !== 'video/webm' && $mime !== 'application/ogg' && $mime !== 'video/mp4') {
            Response::error("Unsupported audio MIME type ({$mime}).", 422, [], 'INVALID_AUDIO_MIME');
        }

        $rawBytes = @file_get_contents((string)$file['tmp_name']);
        if (!is_string($rawBytes) || $rawBytes === '') {
            Response::error('Unable to read uploaded audio bytes.', 422, [], 'AUDIO_READ_ERROR');
        }

        $gw = AiProviderGateway::execute($db, $ctx, [
            'department_code' => (string)($thread['department_scope'] ?? '*') !== '*' ? (string)$thread['department_scope'] : 'EXEC',
            'country_code' => (string)($thread['country_code'] ?? 'NG'),
            'category' => 'audio_stt',
            'task_type' => 'cos_voice_transcription',
            'idempotency_key' => 'cosstt:' . Security::generateUuid(),
            'prompt' => "Transcribe this audio accurately in its original spoken language (hint: {$language}) without translating.",
            'audio_base64' => base64_encode($rawBytes),
            'audio_mime_type' => $mime,
            'audio_filename' => $origName,
            'language' => $language !== 'auto' ? $language : null,
            'max_tokens' => 1500,
        ]);

        if (!empty($gw['ok']) && !empty($gw['output_text'])) {
            return [
                'ok' => true,
                'transcript' => trim((string)$gw['output_text']),
                'language_requested' => $language,
                'provider_used' => (string)($gw['model_display_name'] ?? $gw['provider_code'] ?? $sttModel['provider_model_id']),
            ];
        }

        return [
            'ok' => false,
            'code' => (string)($gw['error_code'] ?? 'STT_FAILED'),
            'language_requested' => $language,
            'message' => 'Configured STT provider did not return a transcript: ' . mb_substr((string)($gw['message'] ?? 'Provider unavailable'), 0, 200),
        ];
    }

    /**
     * Format DB row for safe JSON API output (omits internal storage paths & raw long text).
     * @return array<string, mixed>
     */
    public static function formatAttachmentPublic(array $row): array
    {
        $meta = json_decode((string)($row['metadata_json'] ?? '{}'), true) ?: [];
        $text = (string)($row['extracted_text'] ?? '');
        return [
            'id' => (string)$row['id'],
            'thread_id' => (string)$row['thread_id'],
            'message_id' => $row['message_id'] ?: null,
            'original_filename' => (string)$row['original_filename'],
            'mime_type' => (string)$row['mime_type'],
            'extension' => (string)$row['extension'],
            'file_category' => (string)$row['file_category'],
            'size_bytes' => (int)$row['size_bytes'],
            'sha256_hash' => (string)$row['sha256_hash'],
            'extraction_status' => (string)$row['extraction_status'],
            'excerpt' => mb_substr($text, 0, 320),
            'extracted_length' => mb_strlen($text),
            'metadata' => $meta,
            'error_message' => $row['error_message'] ?: null,
            'download_url' => '/api/v1/hacos/command-centre/attachments/' . rawurlencode((string)$row['id']) . '/download',
            'created_at' => (string)($row['created_at'] ?? gmdate('c')),
        ];
    }

    // ---- PRIVATE SECURITY & EXTRACTION HELPERS ----

    /**
     * @return array{ok:bool, error?:string, ext?:string, mime?:string, category?:string}
     */
    private static function validateFileSecurity(string $origName, string $tmpPath, int $sizeBytes): array
    {
        $lower = strtolower($origName);
        if (str_contains($lower, "\0") || str_contains($origName, '..')) {
            return ['ok' => false, 'error' => 'Unsafe filename detected.'];
        }
        $segments = explode('.', $lower);
        if (count($segments) < 2) {
            return ['ok' => false, 'error' => 'File must have a supported extension.'];
        }
        $ext = (string)end($segments);
        // Block double-extension attacks like invoice.php.pdf
        if (count($segments) > 2) {
            foreach (array_slice($segments, 1, -1) as $mid) {
                if (in_array($mid, self::BLOCKED_SEGMENTS, true)) {
                    return ['ok' => false, 'error' => "Blocked dangerous extension segment '.{$mid}' in filename."];
                }
            }
        }
        if (in_array($ext, self::BLOCKED_SEGMENTS, true) || !isset(self::ALLOWED_EXTENSIONS[$ext])) {
            return ['ok' => false, 'error' => "File type '.{$ext}' is not supported or blocked for security."];
        }

        $rule = self::ALLOWED_EXTENSIONS[$ext];
        if ($sizeBytes > $rule['max_bytes']) {
            $maxMb = round($rule['max_bytes'] / 1048576, 1);
            return ['ok' => false, 'error' => "File exceeds maximum allowed size of {$maxMb} MB for .{$ext} files."];
        }

        $mime = 'application/octet-stream';
        if (function_exists('finfo_open')) {
            $finfo = finfo_open(FILEINFO_MIME_TYPE);
            if ($finfo) {
                $detected = finfo_file($finfo, $tmpPath);
                finfo_close($finfo);
                if (is_string($detected) && $detected !== '') {
                    $mime = strtolower(trim($detected));
                }
            }
        }
        // Reject disguised executable/script content even if renamed
        $head = (string)@file_get_contents($tmpPath, false, null, 0, 512);
        if (preg_match('/^<\?php\b|^#!\/|^\x7fELF|^MZ/i', $head)) {
            return ['ok' => false, 'error' => 'File content appears to be executable code and was rejected.'];
        }
        if ($ext === 'pdf' && !str_starts_with($head, '%PDF-')) {
            return ['ok' => false, 'error' => 'Invalid PDF header signature (%PDF- missing).'];
        }
        if ($rule['category'] === 'image' && @getimagesize($tmpPath) === false) {
            return ['ok' => false, 'error' => 'File is not a valid image.'];
        }
        if (!in_array($mime, $rule['mimes'], true)) {
            // Allow benign text/plain mismatch for markdown/csv/json or video/webm for webm audio
            $benign = ($rule['category'] === 'text' && str_starts_with($mime, 'text/'))
                || ($ext === 'csv' && str_starts_with($mime, 'text/'))
                || ($ext === 'webm' && (str_contains($mime, 'webm') || $mime === 'video/x-matroska'))
                || ($ext === 'zip' && str_contains($mime, 'zip'));
            if (!$benign) {
                return ['ok' => false, 'error' => "File content MIME ({$mime}) does not match expected type for .{$ext}."];
            }
        }
        $category = $rule['category'];
        if ($ext === 'webm' && str_starts_with($mime, 'video/')) {
            $category = 'video';
        }

        return ['ok' => true, 'ext' => $ext, 'mime' => $mime, 'category' => $category];
    }

    /**
     * @return array{status:string, extracted_text:string, metadata:array<string,mixed>, error_message:?string}
     */
    private static function processStoredFile(
        Database $db,
        array $ctx,
        array $thread,
        string $path,
        string $ext,
        string $mime,
        string $category,
        string $origName,
        string $languageHint
    ): array {
        try {
            return match ($category) {
                'text' => self::extractPlainText($path, $ext),
                'pdf' => self::extractPdf($path),
                'document' => $ext === 'docx' ? self::extractDocx($path) : self::extractLegacyBinaryDoc($path, 'DOC'),
                'spreadsheet' => $ext === 'xlsx' ? self::extractXlsx($path) : ($ext === 'csv' ? self::extractPlainText($path, 'csv') : self::extractLegacyBinaryDoc($path, 'XLS')),
                'archive' => self::inspectZipSafely($path),
                'image' => self::processImage($db, $ctx, $thread, $path, $mime, $origName),
                'audio' => self::processAudio($db, $ctx, $thread, $path, $mime, $origName, $languageHint),
                'video' => self::processVideo($path, $mime),
                default => ['status' => 'unsupported', 'extracted_text' => '', 'metadata' => [], 'error_message' => 'No extractor registered.'],
            };
        } catch (Throwable $e) {
            return [
                'status' => 'failed',
                'extracted_text' => '',
                'metadata' => ['exception' => mb_substr($e->getMessage(), 0, 120)],
                'error_message' => 'Processing failed: ' . mb_substr($e->getMessage(), 0, 200),
            ];
        }
    }

    private static function extractPlainText(string $path, string $ext): array
    {
        $raw = (string)@file_get_contents($path, false, null, 0, self::MAX_EXTRACTED_CHARS * 2);
        $raw = str_replace("\0", '', $raw);
        if (!mb_check_encoding($raw, 'UTF-8')) {
            $raw = mb_convert_encoding($raw, 'UTF-8', 'ISO-8859-1,WINDOWS-1252,UTF-8');
        }
        $lines = substr_count($raw, "\n") + 1;
        $truncated = mb_strlen($raw) > self::MAX_EXTRACTED_CHARS;
        return [
            'status' => 'ready',
            'extracted_text' => mb_substr(trim($raw), 0, self::MAX_EXTRACTED_CHARS),
            'metadata' => ['format' => $ext, 'line_count' => $lines, 'truncated' => $truncated],
            'error_message' => null,
        ];
    }

    /**
     * Pure-PHP PDF text extraction supporting FlateDecode compressed streams, literal strings, hex strings, and page counts.
     */
    private static function extractPdf(string $path): array
    {
        $raw = (string)@file_get_contents($path);
        $pageCount = max(1, (int)preg_match_all('/\/Type\s*\/Page\b(?!s)/s', $raw));
        $chunks = [];

        if (preg_match_all('/stream\r?\n(.*?)\r?\nendstream/s', $raw, $matches)) {
            foreach ($matches[1] as $stream) {
                $decoded = $stream;
                if (function_exists('gzuncompress')) {
                    $try = @gzuncompress($stream);
                    if ($try === false) {
                        $try = @gzinflate($stream);
                    }
                    if ($try !== false) {
                        $decoded = $try;
                    }
                }
                if (!str_contains($decoded, 'BT') && !str_contains($decoded, 'Tj') && !str_contains($decoded, 'TJ')) {
                    continue;
                }
                // Extract parenthesized literal strings in Tj / TJ operators
                if (preg_match_all('/\((?:\\\\.|[^\\\\()])*\)\s*Tj/s', $decoded, $tjMatches)) {
                    foreach ($tjMatches[0] as $tj) {
                        if (preg_match('/^\((.*)\)\s*Tj$/s', $tj, $sm)) {
                            $chunks[] = self::decodePdfLiteral($sm[1]);
                        }
                    }
                }
                if (preg_match_all('/\[(.*?)\]\s*TJ/s', $decoded, $arrMatches)) {
                    foreach ($arrMatches[1] as $arr) {
                        if (preg_match_all('/\((?:\\\\.|[^\\\\()])*\)/s', $arr, $parts)) {
                            $line = '';
                            foreach ($parts[0] as $p) {
                                $line .= self::decodePdfLiteral(substr($p, 1, -1));
                            }
                            if (trim($line) !== '') {
                                $chunks[] = $line;
                            }
                        }
                    }
                }
                // Check total cap
                if (strlen(implode("\n", $chunks)) > self::MAX_EXTRACTED_CHARS) {
                    break;
                }
            }
        }

        $text = trim(preg_replace('/[ \t]+/', ' ', implode("\n", $chunks)) ?? '');
        $text = preg_replace('/\n{3,}/', "\n\n", $text) ?? $text;
        $text = mb_substr($text, 0, self::MAX_EXTRACTED_CHARS);

        if (mb_strlen($text) < 10) {
            return [
                'status' => 'partial',
                'extracted_text' => '',
                'metadata' => [
                    'pages' => $pageCount,
                    'capability_note' => 'PDF stored and validated (' . $pageCount . ' page(s)), but no selectable text stream was found (it may be scanned/image-only). OCR requires a configured vision/OCR provider.',
                ],
                'error_message' => null,
            ];
        }
        return [
            'status' => 'ready',
            'extracted_text' => $text,
            'metadata' => ['pages' => $pageCount, 'extracted_chars' => mb_strlen($text)],
            'error_message' => null,
        ];
    }

    private static function decodePdfLiteral(string $s): string
    {
        $s = str_replace(['\\n', '\\r', '\\t', '\\(', '\\)', '\\\\'], ["\n", "\r", "\t", '(', ')', '\\'], $s);
        $s = preg_replace_callback('/\\\\([0-7]{1,3})/', static fn($m) => chr(octdec($m[1])), $s) ?? $s;
        if (!mb_check_encoding($s, 'UTF-8')) {
            $s = mb_convert_encoding($s, 'UTF-8', 'ISO-8859-1,WINDOWS-1252,UTF-8');
        }
        return $s;
    }

    private static function extractDocx(string $path): array
    {
        if (!class_exists(ZipArchive::class)) {
            return ['status' => 'partial', 'extracted_text' => '', 'metadata' => ['capability_note' => 'ZipArchive extension unavailable.'], 'error_message' => null];
        }
        $zip = new ZipArchive();
        if ($zip->open($path) !== true) {
            return ['status' => 'failed', 'extracted_text' => '', 'metadata' => [], 'error_message' => 'Could not open DOCX archive.'];
        }
        $texts = [];
        $hasMacros = false;
        for ($i = 0; $i < min($zip->numFiles, self::MAX_ZIP_ENTRIES); $i++) {
            $entry = (string)$zip->getNameIndex($i);
            if (stripos($entry, 'vbaProject') !== false) {
                $hasMacros = true;
            }
            if (preg_match('#^word/(document|header\d+|footer\d+)\.xml$#i', $entry)) {
                $stat = $zip->statIndex($i);
                if ($stat && (int)$stat['size'] <= self::MAX_ZIP_SINGLE_ENTRY_BYTES) {
                    $xml = (string)$zip->getFromIndex($i);
                    $xml = preg_replace('/<\/w:p>/i', "\n", $xml) ?? $xml;
                    $xml = preg_replace('/<\/w:tr>/i', "\n", $xml) ?? $xml;
                    $xml = preg_replace('/<\/w:tc>/i', "\t", $xml) ?? $xml;
                    $texts[] = trim(html_entity_decode(strip_tags($xml), ENT_QUOTES | ENT_XML1, 'UTF-8'));
                }
            }
        }
        $zip->close();
        $combined = mb_substr(trim(implode("\n\n", array_filter($texts))), 0, self::MAX_EXTRACTED_CHARS);
        return [
            'status' => $combined !== '' ? 'ready' : 'partial',
            'extracted_text' => $combined,
            'metadata' => ['format' => 'docx', 'has_macros_ignored' => $hasMacros, 'extracted_chars' => mb_strlen($combined)],
            'error_message' => null,
        ];
    }

    private static function extractXlsx(string $path): array
    {
        if (!class_exists(ZipArchive::class)) {
            return ['status' => 'partial', 'extracted_text' => '', 'metadata' => ['capability_note' => 'ZipArchive extension unavailable.'], 'error_message' => null];
        }
        $zip = new ZipArchive();
        if ($zip->open($path) !== true) {
            return ['status' => 'failed', 'extracted_text' => '', 'metadata' => [], 'error_message' => 'Could not open XLSX archive.'];
        }
        $shared = [];
        $ssXml = $zip->getFromName('xl/sharedStrings.xml');
        if (is_string($ssXml) && strlen($ssXml) <= self::MAX_ZIP_SINGLE_ENTRY_BYTES) {
            $dom = @simplexml_load_string($ssXml, 'SimpleXMLElement', LIBXML_NONET | LIBXML_NOCDATA);
            if ($dom) {
                foreach ($dom->si as $si) {
                    $shared[] = trim(strip_tags($si->asXML() ?: ''));
                }
            }
        }
        $sheetsOut = [];
        $sheetCount = 0;
        for ($i = 0; $i < min($zip->numFiles, self::MAX_ZIP_ENTRIES); $i++) {
            $entry = (string)$zip->getNameIndex($i);
            if (!preg_match('#^xl/worksheets/sheet\d+\.xml$#i', $entry)) {
                continue;
            }
            $sheetCount++;
            $stat = $zip->statIndex($i);
            if (!$stat || (int)$stat['size'] > self::MAX_ZIP_SINGLE_ENTRY_BYTES) {
                continue;
            }
            $sXml = (string)$zip->getFromIndex($i);
            $dom = @simplexml_load_string($sXml, 'SimpleXMLElement', LIBXML_NONET | LIBXML_NOCDATA);
            if (!$dom || !isset($dom->sheetData->row)) {
                continue;
            }
            $lines = ["--- Sheet: {$entry} ---"];
            $rowIdx = 0;
            foreach ($dom->sheetData->row as $row) {
                $rowIdx++;
                if ($rowIdx > 200) {
                    $lines[] = '... (remaining rows truncated)';
                    break;
                }
                $vals = [];
                foreach ($row->c as $c) {
                    $type = (string)($c['t'] ?? '');
                    $v = (string)($c->v ?? '');
                    if ($type === 's' && is_numeric($v) && isset($shared[(int)$v])) {
                        $vals[] = $shared[(int)$v];
                    } elseif ($type === 'inlineStr') {
                        $vals[] = trim(strip_tags($c->is->asXML() ?: ''));
                    } else {
                        $vals[] = $v;
                    }
                }
                $line = implode(' | ', $vals);
                if (trim(str_replace('|', '', $line)) !== '') {
                    $lines[] = $line;
                }
            }
            $sheetsOut[] = implode("\n", $lines);
            if (strlen(implode("\n\n", $sheetsOut)) >= self::MAX_EXTRACTED_CHARS) {
                break;
            }
        }
        $zip->close();
        $combined = mb_substr(trim(implode("\n\n", $sheetsOut)), 0, self::MAX_EXTRACTED_CHARS);
        return [
            'status' => $combined !== '' ? 'ready' : 'partial',
            'extracted_text' => $combined,
            'metadata' => ['format' => 'xlsx', 'sheet_count' => $sheetCount, 'extracted_chars' => mb_strlen($combined)],
            'error_message' => null,
        ];
    }

    private static function extractLegacyBinaryDoc(string $path, string $label): array
    {
        $raw = (string)@file_get_contents($path, false, null, 0, 262144);
        preg_match_all('/[A-Za-z0-9 ,.;:\/@#%&()\-_]{8,}/', $raw, $m);
        $text = mb_substr(implode("\n", array_slice($m[0] ?? [], 0, 200)), 0, 6000);
        return [
            'status' => 'partial',
            'extracted_text' => $text,
            'metadata' => [
                'format' => strtolower($label),
                'capability_note' => "Legacy binary {$label} file validated and best-effort text extracted. Converting to .docx/.xlsx gives complete fidelity.",
            ],
            'error_message' => null,
        ];
    }

    /**
     * Strict read-only ZIP inventory: NEVER extracts to disk, NEVER executes macros/scripts, blocks zip-slip & zip-bombs.
     */
    private static function inspectZipSafely(string $path): array
    {
        if (!class_exists(ZipArchive::class)) {
            return ['status' => 'failed', 'extracted_text' => '', 'metadata' => [], 'error_message' => 'ZipArchive extension unavailable.'];
        }
        $zip = new ZipArchive();
        if ($zip->open($path) !== true) {
            return ['status' => 'failed', 'extracted_text' => '', 'metadata' => [], 'error_message' => 'Corrupt or invalid ZIP archive.'];
        }

        $totalFiles = $zip->numFiles;
        $compressedSize = (int)(filesize($path) ?: 1);
        $uncompressedTotal = 0;
        $entries = [];
        $safetyFlags = [];

        for ($i = 0; $i < min($totalFiles, self::MAX_ZIP_ENTRIES); $i++) {
            $stat = $zip->statIndex($i);
            if (!$stat) {
                continue;
            }
            $name = (string)$stat['name'];
            $size = (int)$stat['size'];
            $uncompressedTotal += $size;

            // Zip-slip detection
            if (str_contains($name, '..') || str_starts_with($name, '/') || str_starts_with($name, '\\') || preg_match('/^[A-Za-z]:/', $name)) {
                $safetyFlags[] = "path_traversal_entry:{$name}";
            }
            $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
            if ($ext !== '' && in_array($ext, self::DANGEROUS_ARCHIVE_EXTS, true)) {
                $safetyFlags[] = "executable_or_macro_entry:{$name}";
            }
            $entries[] = [
                'name' => mb_substr($name, 0, 180),
                'size_bytes' => $size,
                'compressed_bytes' => (int)$stat['comp_size'],
                'is_dir' => str_ends_with($name, '/'),
                'flagged' => ($ext !== '' && in_array($ext, self::DANGEROUS_ARCHIVE_EXTS, true)) || str_contains($name, '..'),
            ];
        }
        $zip->close();

        $ratio = $compressedSize > 0 ? round($uncompressedTotal / $compressedSize, 1) : 0;
        if ($uncompressedTotal > self::MAX_ZIP_UNCOMPRESSED_BYTES || $ratio > 100) {
            $safetyFlags[] = "high_compression_ratio_or_size_limit:{$ratio}x";
        }

        $lines = ["Safe ZIP Archive Inventory (NOT extracted, NOT executed; {$totalFiles} total entries, uncompressed ~" . round($uncompressedTotal / 1024, 1) . " KB):"];
        foreach (array_slice($entries, 0, 100) as $e) {
            $flagStr = $e['flagged'] ? ' [FLAGGED]' : '';
            $lines[] = sprintf('- %s (%s bytes)%s', $e['name'], number_format($e['size_bytes']), $flagStr);
        }
        if ($totalFiles > self::MAX_ZIP_ENTRIES) {
            $lines[] = '... (' . ($totalFiles - self::MAX_ZIP_ENTRIES) . ' additional entries omitted by cap)';
        }
        if (!empty($safetyFlags)) {
            $lines[] = 'SAFETY WARNINGS: ' . implode('; ', array_slice($safetyFlags, 0, 10));
        }

        return [
            'status' => 'ready',
            'extracted_text' => mb_substr(implode("\n", $lines), 0, self::MAX_EXTRACTED_CHARS),
            'metadata' => [
                'total_entries' => $totalFiles,
                'uncompressed_bytes' => $uncompressedTotal,
                'compression_ratio' => $ratio,
                'entries_preview' => array_slice($entries, 0, 50),
                'safety_flags' => $safetyFlags,
                'extracted_to_disk' => false,
            ],
            'error_message' => null,
        ];
    }

    private static function processImage(Database $db, array $ctx, array $thread, string $path, string $mime, string $origName): array
    {
        $info = @getimagesize($path);
        $width = $info ? (int)$info[0] : 0;
        $height = $info ? (int)$info[1] : 0;
        $meta = [
            'width' => $width,
            'height' => $height,
            'mime' => $mime,
            'ai_analysis_status' => 'vision_provider_unavailable',
            'capability_note' => "Image validated ({$width}x{$height}, {$mime}). Visual AI inspection is unavailable until a vision/multimodal model (e.g. Gemini or OpenAI GPT-4o) is configured and active in AI Providers.",
        ];
        $extracted = "Image uploaded: {$origName} ({$width}x{$height} px, {$mime}).";

        // Attempt real vision analysis ONLY if an active multimodal model is configured
        $visionModel = self::findActiveModelForCategory($db, 'multimodal');
        if ($visionModel !== null && filesize($path) <= 4194304) {
            try {
                $b64 = base64_encode((string)@file_get_contents($path));
                $gw = AiProviderGateway::execute($db, $ctx, [
                    'department_code' => (string)($thread['department_scope'] ?? '*') !== '*' ? (string)$thread['department_scope'] : 'EXEC',
                    'country_code' => (string)($thread['country_code'] ?? 'NG'),
                    'category' => 'multimodal',
                    'task_type' => 'cos_image_inspection',
                    'idempotency_key' => 'cosimg:' . Security::generateUuid(),
                    'prompt' => "Describe this image concisely for the CEO, including any readable text, numbers, charts, or UI errors shown.",
                    'image_base64' => $b64,
                    'image_mime_type' => $mime,
                    'max_tokens' => 600,
                ]);
                if (!empty($gw['ok']) && !empty($gw['output_text'])) {
                    $meta['ai_analysis_status'] = 'analyzed';
                    $meta['vision_model_used'] = (string)($gw['model_display_name'] ?? $visionModel['provider_model_id']);
                    $meta['capability_note'] = 'Image inspected by vision model.';
                    $extracted .= "\nVision Description: " . trim((string)$gw['output_text']);
                    return ['status' => 'ready', 'extracted_text' => $extracted, 'metadata' => $meta, 'error_message' => null];
                }
            } catch (Throwable) {
            }
        }

        return ['status' => 'partial', 'extracted_text' => $extracted, 'metadata' => $meta, 'error_message' => null];
    }

    private static function processAudio(Database $db, array $ctx, array $thread, string $path, string $mime, string $origName, string $languageHint): array
    {
        $sizeKb = round(((int)(filesize($path) ?: 0)) / 1024, 1);
        $meta = [
            'mime' => $mime,
            'size_kb' => $sizeKb,
            'transcription_status' => 'stt_provider_unavailable',
            'capability_note' => "Audio uploaded & stored ({$sizeKb} KB, {$mime}). Server-side speech-to-text transcription is unavailable until an active audio_stt provider (e.g. OpenAI Whisper, Gemini audio, or Deepgram) is configured in AI Providers.",
        ];
        $extracted = "Audio file uploaded: {$origName} ({$sizeKb} KB, {$mime}). No automated transcript generated (STT provider unconfigured).";

        $sttModel = self::findActiveModelForCategory($db, 'audio_stt');
        if ($sttModel !== null) {
            try {
                $gw = AiProviderGateway::execute($db, $ctx, [
                    'department_code' => (string)($thread['department_scope'] ?? '*') !== '*' ? (string)$thread['department_scope'] : 'EXEC',
                    'country_code' => (string)($thread['country_code'] ?? 'NG'),
                    'category' => 'audio_stt',
                    'task_type' => 'cos_audio_transcription',
                    'idempotency_key' => 'cosaud:' . Security::generateUuid(),
                    'prompt' => "Transcribe this audio accurately in its original spoken language (hint: {$languageHint}).",
                    'audio_base64' => base64_encode((string)@file_get_contents($path)),
                    'audio_mime_type' => $mime,
                    'audio_filename' => $origName,
                    'max_tokens' => 1500,
                ]);
                if (!empty($gw['ok']) && !empty($gw['output_text'])) {
                    $meta['transcription_status'] = 'transcribed';
                    $meta['stt_model_used'] = (string)($gw['model_display_name'] ?? $sttModel['provider_model_id']);
                    $meta['capability_note'] = 'Audio transcribed by configured STT model.';
                    $extracted = "Audio Transcript ({$origName}):\n" . trim((string)$gw['output_text']);
                    return ['status' => 'ready', 'extracted_text' => mb_substr($extracted, 0, self::MAX_EXTRACTED_CHARS), 'metadata' => $meta, 'error_message' => null];
                }
            } catch (Throwable) {
            }
        }

        return ['status' => 'partial', 'extracted_text' => $extracted, 'metadata' => $meta, 'error_message' => null];
    }

    private static function processVideo(string $path, string $mime): array
    {
        $sizeMb = round(((int)(filesize($path) ?: 0)) / 1048576, 2);
        return [
            'status' => 'partial',
            'extracted_text' => "Video file uploaded ({$sizeMb} MB, {$mime}). Automated video frame/audio understanding is not configured on this server.",
            'metadata' => [
                'mime' => $mime,
                'size_mb' => $sizeMb,
                'analysis_status' => 'video_provider_unavailable',
                'capability_note' => 'Video validated and stored securely outside webroot. Frame/audio analysis requires a configured multimodal video AI provider.',
            ],
            'error_message' => null,
        ];
    }

    private static function findActiveModelForCategory(Database $db, string $category): ?array
    {
        try {
            $row = $db->fetchOne(
                'SELECT m.id, m.provider_model_id, m.display_name, p.vendor_type, p.provider_code
                 FROM hacos_ai_models m
                 INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
                 WHERE m.category = :cat AND m.status = "active" AND m.availability_status = "available" AND p.status = "active"
                 ORDER BY m.is_default_for_category DESC, m.created_at ASC
                 LIMIT 1',
                ['cat' => $category]
            );
            return $row ?: null;
        } catch (Throwable) {
            return null;
        }
    }

    /**
     * Strict DNS-resolved SSRF URL validation (blocks loopback, RFC1918, link-local, metadata, CGNAT, ULA, IPv4-mapped IPv6).
     * @return array{ok:bool, error?:string, parts?:array, host?:string, port?:int, scheme?:string, resolved_ip?:string}
     */
    public static function validateAndResolveSafeUrl(string $url): array
    {
        $parts = parse_url($url);
        if (!is_array($parts)) {
            return ['ok' => false, 'error' => 'Invalid URL syntax.'];
        }
        $scheme = strtolower((string)($parts['scheme'] ?? ''));
        if (!in_array($scheme, ['http', 'https'], true)) {
            return ['ok' => false, 'error' => 'Only http:// and https:// URLs are permitted.'];
        }
        if (isset($parts['user']) || isset($parts['pass'])) {
            return ['ok' => false, 'error' => 'URLs with embedded credentials are blocked.'];
        }
        $host = strtolower(trim((string)($parts['host'] ?? ''), '[]'));
        if ($host === '' || $host === 'localhost' || str_ends_with($host, '.local') || str_ends_with($host, '.internal')) {
            return ['ok' => false, 'error' => 'Internal/local hostnames are blocked by SSRF policy.'];
        }
        $port = isset($parts['port']) ? (int)$parts['port'] : ($scheme === 'https' ? 443 : 80);
        if (!in_array($port, [80, 443], true)) {
            return ['ok' => false, 'error' => "Port {$port} is blocked; only ports 80 and 443 are permitted."];
        }

        $ips = [];
        if (filter_var($host, FILTER_VALIDATE_IP)) {
            $ips[] = $host;
        } else {
            $v4 = @gethostbynamel($host);
            if (is_array($v4)) {
                $ips = array_merge($ips, $v4);
            }
            $aaaa = @dns_get_record($host, DNS_AAAA);
            if (is_array($aaaa)) {
                foreach ($aaaa as $rec) {
                    if (!empty($rec['ipv6'])) {
                        $ips[] = (string)$rec['ipv6'];
                    }
                }
            }
        }
        if (empty($ips)) {
            return ['ok' => false, 'error' => "Could not resolve DNS for host '{$host}'."];
        }

        foreach ($ips as $ip) {
            if (!self::isPublicRoutableIp($ip)) {
                return ['ok' => false, 'error' => "Blocked private/internal destination IP ({$host}) by SSRF policy."];
            }
        }

        return [
            'ok' => true,
            'parts' => $parts,
            'host' => $host,
            'port' => $port,
            'scheme' => $scheme,
            'resolved_ip' => $ips[0],
        ];
    }

    private static function isPublicRoutableIp(string $ip): bool
    {
        if (str_starts_with(strtolower($ip), '::ffff:')) {
            $ip = substr($ip, 7);
        }
        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
            return false;
        }
        // Extra CGNAT 100.64.0.0/10 & cloud metadata check
        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
            $long = ip2long($ip);
            if ($long === false) return false;
            $u = sprintf('%u', $long);
            $val = (int)$u;
            if ($val >= (int)sprintf('%u', ip2long('100.64.0.0')) && $val <= (int)sprintf('%u', ip2long('100.127.255.255'))) {
                return false;
            }
            if ($val >= (int)sprintf('%u', ip2long('0.0.0.0')) && $val <= (int)sprintf('%u', ip2long('0.255.255.255'))) {
                return false;
            }
            if ($ip === '169.254.169.254') {
                return false;
            }
        }
        return true;
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private static function normalizeUploadedFiles(array $filesBag): array
    {
        $out = [];
        foreach (['files', 'file'] as $key) {
            if (!isset($filesBag[$key])) {
                continue;
            }
            $entry = $filesBag[$key];
            if (is_array($entry['name'] ?? null)) {
                $cnt = count($entry['name']);
                for ($i = 0; $i < $cnt; $i++) {
                    $out[] = [
                        'name' => $entry['name'][$i] ?? '',
                        'type' => $entry['type'][$i] ?? '',
                        'tmp_name' => $entry['tmp_name'][$i] ?? '',
                        'error' => $entry['error'][$i] ?? UPLOAD_ERR_NO_FILE,
                        'size' => $entry['size'][$i] ?? 0,
                    ];
                }
            } elseif (isset($entry['name'])) {
                $out[] = $entry;
            }
        }
        return $out;
    }

    private static function sanitizeDisplayFilename(string $raw): string
    {
        $base = basename(str_replace('\\', '/', $raw));
        $base = preg_replace('/[\x00-\x1F\x7F]+/', '', $base) ?? 'upload';
        return mb_substr(trim($base) ?: 'upload', 0, 200);
    }

    private static function uploadErrorMessage(int $code): string
    {
        return match ($code) {
            UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE => 'File exceeds server upload size limit.',
            UPLOAD_ERR_PARTIAL => 'File upload was interrupted before completing.',
            UPLOAD_ERR_NO_FILE => 'No file was uploaded.',
            UPLOAD_ERR_NO_TMP_DIR => 'Server temporary upload directory missing.',
            UPLOAD_ERR_CANT_WRITE => 'Server failed to write uploaded file.',
            UPLOAD_ERR_EXTENSION => 'Upload blocked by server extension.',
            default => "Upload failed (code {$code}).",
        };
    }
}
