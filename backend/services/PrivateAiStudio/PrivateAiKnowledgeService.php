<?php
/**
 * @file PrivateAiKnowledgeService.php
 * Local, zero-cost HAMBAK Knowledge Base sync, chunking, hash-based incremental re-indexing,
 * lexical TF/BM25 retrieval with citations, and safe uploaded document text extraction.
 * Requires NO paid external embedding APIs.
 */

declare(strict_types=1);

namespace HambakTech\Services\PrivateAiStudio;

use HambakTech\Core\Database;
use Throwable;
use ZipArchive;

final class PrivateAiKnowledgeService
{
    private const CHUNK_CHAR_LIMIT = 1100;
    private const CHUNK_OVERLAP = 160;
    private const STOPWORDS = [
        'the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'were',
        'been', 'have', 'has', 'had', 'not', 'but', 'what', 'all', 'can', 'will',
        'just', 'about', 'into', 'than', 'then', 'them', 'they', 'their', 'there',
        'your', 'you', 'our', 'out', 'how', 'when', 'where', 'which', 'who', 'why',
        'should', 'would', 'could', 'also', 'more', 'some', 'such', 'only', 'over',
    ];

    /**
     * Sync published HAMBAK docs from `hacos_knowledge_documents` (read-only) into
     * `ai_knowledge_sources` + `ai_knowledge_chunks` using SHA-256 incremental updates.
     * @return array<string, mixed>
     */
    public static function syncFromHacosDocuments(Database $db, string $actorUserId, bool $autoApprove = true): array
    {
        self::ensureKnowledgeChunksTable($db);
        $docs = [];
        try {
            $docs = $db->fetchAll(
                "SELECT d.id, d.doc_code, d.title, d.summary, d.department_code, d.current_version,
                        d.lifecycle_status, d.updated_at,
                        v.extracted_text AS version_text,
                        v.content_checksum AS version_checksum
                 FROM hacos_knowledge_documents d
                 LEFT JOIN hacos_knowledge_versions v
                   ON v.document_id = d.id AND v.version_number = d.current_version
                 WHERE d.lifecycle_status = 'published'
                 ORDER BY d.updated_at DESC
                 LIMIT 250"
            );
        } catch (Throwable $e) {
            return ['ok' => false, 'error' => 'hacos_knowledge_documents table unavailable: ' . $e->getMessage()];
        }

        $synced = 0;
        $updated = 0;
        $skipped = 0;
        $totalChunks = 0;

        foreach ($docs as $doc) {
            $docId = (string)($doc['id'] ?? '');
            $docCode = trim((string)($doc['doc_code'] ?? ''));
            $rawTitle = trim((string)($doc['title'] ?? 'Untitled HAMBAK Doc'));
            $title = mb_substr($docCode !== '' && !str_contains($rawTitle, $docCode) ? "{$docCode}: {$rawTitle}" : $rawTitle, 0, 190);
            $rawBody = (string)($doc['version_text'] ?? '');

            // Fallback to existing pre-chunked hacos_knowledge_chunks if version extracted_text is empty
            if (trim($rawBody) === '' && $docId !== '') {
                try {
                    $ver = (int)($doc['current_version'] ?? 1);
                    $chunkRows = $db->fetchAll(
                        'SELECT heading_path, content_text
                         FROM hacos_knowledge_chunks
                         WHERE document_id = :did AND version_number = :ver
                         ORDER BY chunk_index ASC
                         LIMIT 80',
                        ['did' => $docId, 'ver' => $ver]
                    );
                    if (empty($chunkRows)) {
                        $chunkRows = $db->fetchAll(
                            'SELECT heading_path, content_text
                             FROM hacos_knowledge_chunks
                             WHERE document_id = :did
                             ORDER BY version_number DESC, chunk_index ASC
                             LIMIT 80',
                            ['did' => $docId]
                        );
                    }
                    $parts = [];
                    foreach ($chunkRows as $cr) {
                        $hp = trim((string)($cr['heading_path'] ?? ''));
                        $ct = trim((string)($cr['content_text'] ?? ''));
                        if ($ct !== '') {
                            $parts[] = ($hp !== '' ? "## {$hp}\n" : '') . $ct;
                        }
                    }
                    $rawBody = implode("\n\n", $parts);
                } catch (Throwable) {
                }
            }
            if (trim($rawBody) === '') {
                $rawBody = (string)($doc['summary'] ?? '');
            }
            if ($docId === '' || trim($rawBody) === '') {
                $skipped++;
                continue;
            }
            $safeBody = self::redactSecrets($rawBody);
            $hash = hash('sha256', $title . "\n" . $safeBody);
            $sourceKey = 'hacos_doc:' . $docId;

            $existing = $db->fetchOne(
                'SELECT id, version_hash, chunk_count FROM ai_knowledge_sources WHERE source_key = :sk LIMIT 1',
                ['sk' => $sourceKey]
            );

            if ($existing && ($existing['version_hash'] ?? '') === $hash && (int)($existing['chunk_count'] ?? 0) > 0) {
                $skipped++;
                continue;
            }

            $chunks = self::chunkText($safeBody, $title);
            $sourceId = $existing ? (string)$existing['id'] : ('kbs_' . bin2hex(random_bytes(8)));

            if ($existing) {
                $db->execute('DELETE FROM ai_knowledge_chunks WHERE source_id = :sid', ['sid' => $sourceId]);
                $db->execute(
                    'UPDATE ai_knowledge_sources
                     SET title = :t, version_hash = :vh, chunk_count = :cc, indexed_at = NOW(), updated_at = NOW()
                     WHERE id = :id',
                    ['t' => $title, 'vh' => $hash, 'cc' => count($chunks), 'id' => $sourceId]
                );
                $updated++;
            } else {
                $db->execute(
                    'INSERT INTO ai_knowledge_sources
                     (id, source_type, source_key, title, version_hash, chunk_count, approval_status, approved_by_user_id, indexed_at)
                     VALUES (:id, "doc", :sk, :t, :vh, :cc, :st, :uid, NOW())',
                    [
                        'id' => $sourceId,
                        'sk' => $sourceKey,
                        't' => $title,
                        'vh' => $hash,
                        'cc' => count($chunks),
                        'st' => $autoApprove ? 'approved' : 'pending',
                        'uid' => $autoApprove ? $actorUserId : null,
                    ]
                );
                $synced++;
            }

            self::insertChunks($db, $sourceId, $chunks);
            $totalChunks += count($chunks);
        }

        $sourcesCount = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM ai_knowledge_sources')['cnt'] ?? 0);
        $chunksCount = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM ai_knowledge_chunks')['cnt'] ?? 0);

        return [
            'ok' => true,
            'scanned_hacos_docs' => count($docs),
            'added' => $synced,
            'updated' => $updated,
            'unchanged_or_skipped' => $skipped,
            'chunks_written' => $totalChunks,
            'total_sources' => $sourcesCount,
            'total_chunks' => $chunksCount,
        ];
    }

    /**
     * Index an uploaded or pasted document as an approved/pending knowledge source.
     * @return array<string, mixed>
     */
    public static function indexCustomSource(
        Database $db,
        string $actorUserId,
        string $sourceType,
        string $sourceKey,
        string $title,
        string $rawText,
        bool $approve = true
    ): array {
        self::ensureKnowledgeChunksTable($db);
        $allowedTypes = ['doc', 'backend_php', 'frontend_ts', 'db_schema', 'api_spec'];
        $safeType = in_array($sourceType, $allowedTypes, true) ? $sourceType : 'doc';
        $safeTitle = mb_substr(trim($title) ?: 'Untitled Source', 0, 190);
        $safeKey = mb_substr(trim($sourceKey) ?: ('custom:' . bin2hex(random_bytes(6))), 0, 250);
        $safeText = self::redactSecrets($rawText);
        if (trim($safeText) === '') {
            return ['ok' => false, 'error' => 'Source content is empty.'];
        }
        $hash = hash('sha256', $safeTitle . "\n" . $safeText);
        $chunks = self::chunkText($safeText, $safeTitle);

        $existing = $db->fetchOne('SELECT id FROM ai_knowledge_sources WHERE source_key = :sk LIMIT 1', ['sk' => $safeKey]);
        $sourceId = $existing ? (string)$existing['id'] : ('kbs_' . bin2hex(random_bytes(8)));

        if ($existing) {
            $db->execute('DELETE FROM ai_knowledge_chunks WHERE source_id = :sid', ['sid' => $sourceId]);
            $db->execute(
                'UPDATE ai_knowledge_sources
                 SET title = :t, version_hash = :vh, chunk_count = :cc, approval_status = :st, indexed_at = NOW(), updated_at = NOW()
                 WHERE id = :id',
                ['t' => $safeTitle, 'vh' => $hash, 'cc' => count($chunks), 'st' => $approve ? 'approved' : 'pending', 'id' => $sourceId]
            );
        } else {
            $db->execute(
                'INSERT INTO ai_knowledge_sources
                 (id, source_type, source_key, title, version_hash, chunk_count, approval_status, approved_by_user_id, indexed_at)
                 VALUES (:id, :tp, :sk, :t, :vh, :cc, :st, :uid, NOW())',
                [
                    'id' => $sourceId,
                    'tp' => $safeType,
                    'sk' => $safeKey,
                    't' => $safeTitle,
                    'vh' => $hash,
                    'cc' => count($chunks),
                    'st' => $approve ? 'approved' : 'pending',
                    'uid' => $approve ? $actorUserId : null,
                ]
            );
        }

        self::insertChunks($db, $sourceId, $chunks);
        $row = $db->fetchOne('SELECT * FROM ai_knowledge_sources WHERE id = :id LIMIT 1', ['id' => $sourceId]);
        return ['ok' => true, 'source' => $row, 'chunks_created' => count($chunks)];
    }

    /**
     * Local lexical TF/BM25-style retrieval across APPROVED knowledge chunks only.
     * @return array<int, array<string, mixed>>
     */
    public static function searchApproved(Database $db, string $query, int $limit = 5): array
    {
        self::ensureKnowledgeChunksTable($db);
        $tokens = self::tokenize($query);
        if (empty($tokens)) {
            return [];
        }
        $limit = max(1, min(12, $limit));

        // Fetch candidate chunks matching any query term via parameterized LIKE clauses
        $likes = [];
        $params = [];
        foreach (array_slice($tokens, 0, 8) as $idx => $tok) {
            $key = "t{$idx}";
            $likes[] = "(c.content LIKE :{$key} OR c.heading LIKE :{$key}h OR s.title LIKE :{$key}s)";
            $params[$key] = '%' . $tok . '%';
            $params["{$key}h"] = '%' . $tok . '%';
            $params["{$key}s"] = '%' . $tok . '%';
        }
        if (empty($likes)) {
            return [];
        }

        $sql = 'SELECT c.id, c.source_id, c.chunk_index, c.heading, c.content, c.token_count,
                       s.title AS source_title, s.source_key, s.source_type
                FROM ai_knowledge_chunks c
                INNER JOIN ai_knowledge_sources s ON s.id = c.source_id
                WHERE s.approval_status = "approved"
                  AND (' . implode(' OR ', $likes) . ')
                LIMIT 120';

        try {
            $rows = $db->fetchAll($sql, $params);
        } catch (Throwable) {
            return [];
        }

        $scored = [];
        foreach ($rows as $row) {
            $hay = strtolower((string)$row['source_title'] . ' ' . (string)$row['heading'] . ' ' . (string)$row['content']);
            $titleHay = strtolower((string)$row['source_title'] . ' ' . (string)$row['heading']);
            $score = 0.0;
            foreach ($tokens as $tok) {
                $cnt = substr_count($hay, $tok);
                if ($cnt > 0) {
                    $score += 1.0 + log(1 + $cnt);
                }
                if (str_contains($titleHay, $tok)) {
                    $score += 2.2;
                }
            }
            if ($score <= 0) {
                continue;
            }
            $snippet = mb_substr(trim((string)$row['content']), 0, 560);
            $scored[] = [
                'chunk_id' => (string)$row['id'],
                'source_id' => (string)$row['source_id'],
                'source_key' => (string)$row['source_key'],
                'source_type' => (string)$row['source_type'],
                'title' => (string)$row['source_title'],
                'heading' => (string)($row['heading'] ?? ''),
                'chunk_index' => (int)$row['chunk_index'],
                'snippet' => $snippet,
                'score' => round($score, 3),
            ];
        }

        usort($scored, static fn(array $a, array $b): int => $b['score'] <=> $a['score']);
        $top = array_slice($scored, 0, $limit);
        foreach ($top as $idx => &$item) {
            $item['citation'] = 'KB-' . ($idx + 1);
        }
        return $top;
    }

    /**
     * Format retrieved chunks into a compact system prompt context block with citations.
     * @param array<int, array<string, mixed>> $hits
     */
    public static function formatContextBlock(array $hits): string
    {
        if (empty($hits)) {
            return '';
        }
        $lines = ['Relevant approved HAMBAK knowledge base context (cite using [KB-#] when referencing):'];
        foreach ($hits as $h) {
            $lines[] = sprintf(
                "[%s] %s (%s)\n%s",
                (string)($h['citation'] ?? 'KB'),
                (string)($h['title'] ?? 'Doc'),
                (string)($h['source_key'] ?? ''),
                (string)($h['snippet'] ?? '')
            );
        }
        return implode("\n\n", $lines);
    }

    /**
     * Safely extract readable text from uploaded/local document content without shell tools.
     * Supports TXT, MD, CSV, JSON, XML, HTML, code files, DOCX (ZipArchive), and basic PDF text.
     * @return array<string, mixed>
     */
    public static function extractTextFromFile(string $tmpPath, string $filename): array
    {
        $ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
        $text = '';
        $method = 'plain_text';

        $plainExts = ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yml', 'yaml', 'sql', 'php', 'ts', 'tsx', 'js', 'jsx', 'css', 'html', 'htm', 'py', 'sh', 'log', 'ini'];
        if (in_array($ext, $plainExts, true)) {
            $raw = (string)@file_get_contents($tmpPath, false, null, 0, 1_500_000);
            $text = $ext === 'html' || $ext === 'htm' ? strip_tags($raw) : $raw;
        } elseif ($ext === 'docx' && class_exists(ZipArchive::class)) {
            $method = 'docx_xml';
            $zip = new ZipArchive();
            if ($zip->open($tmpPath) === true) {
                $xml = (string)$zip->getFromName('word/document.xml');
                $zip->close();
                $xml = str_replace(['</w:p>', '</w:tr>', '<w:tab/>'], ["\n", "\n", "\t"], $xml);
                $text = html_entity_decode(strip_tags($xml), ENT_QUOTES | ENT_XML1, 'UTF-8');
            } else {
                return ['ok' => false, 'error' => 'Unable to open DOCX archive.'];
            }
        } elseif ($ext === 'xlsx' && class_exists(ZipArchive::class)) {
            $method = 'xlsx_shared_strings';
            $zip = new ZipArchive();
            if ($zip->open($tmpPath) === true) {
                $shared = (string)$zip->getFromName('xl/sharedStrings.xml');
                $zip->close();
                $shared = str_replace('</si>', "\n", $shared);
                $text = html_entity_decode(strip_tags($shared), ENT_QUOTES | ENT_XML1, 'UTF-8');
            } else {
                return ['ok' => false, 'error' => 'Unable to open XLSX archive.'];
            }
        } elseif ($ext === 'pdf') {
            $method = 'pdf_stream_extract';
            $raw = (string)@file_get_contents($tmpPath, false, null, 0, 2_000_000);
            $parts = [];
            if (preg_match_all('/\(([^()\\\\]{2,500})\)\s*Tj/s', $raw, $matches)) {
                $parts = array_merge($parts, $matches[1]);
            }
            if (preg_match_all('/\[([^\]]{1,2000})\]\s*TJ/s', $raw, $tjMatches)) {
                foreach ($tjMatches[1] as $seg) {
                    if (preg_match_all('/\(([^()\\\\]{1,400})\)/s', $seg, $inner)) {
                        $parts[] = implode('', $inner[1]);
                    }
                }
            }
            $text = implode("\n", $parts);
            if (trim($text) === '') {
                return [
                    'ok' => false,
                    'error' => 'This PDF appears scanned/image-only or uses compressed streams without extractable plain text. Convert to TXT/MD or run OCR before uploading.',
                ];
            }
        } else {
            return ['ok' => false, 'error' => "Unsupported document extension '.{$ext}' for extraction."];
        }

        $safe = self::redactSecrets(trim($text));
        $chunks = self::chunkText($safe, $filename);
        return [
            'ok' => true,
            'filename' => basename($filename),
            'extension' => $ext,
            'extraction_method' => $method,
            'char_count' => mb_strlen($safe),
            'word_count' => str_word_count($safe),
            'chunk_count' => count($chunks),
            'preview' => mb_substr($safe, 0, 2000),
            'chunks' => array_slice($chunks, 0, 12),
            'text_excerpt' => mb_substr($safe, 0, 12000),
        ];
    }

    public static function ensureKnowledgeChunksTable(Database $db): void
    {
        try {
            $db->execute(
                "CREATE TABLE IF NOT EXISTS `ai_knowledge_chunks` (
                    `id` VARCHAR(64) NOT NULL,
                    `source_id` VARCHAR(64) NOT NULL,
                    `chunk_index` INT UNSIGNED NOT NULL DEFAULT 0,
                    `heading` VARCHAR(191) NULL,
                    `content` LONGTEXT NOT NULL,
                    `token_count` INT UNSIGNED NOT NULL DEFAULT 0,
                    `keywords_json` JSON NULL,
                    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (`id`),
                    KEY `idx_ai_kb_chunks_source` (`source_id`, `chunk_index`)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
            );
        } catch (Throwable) {
        }
    }

    /**
     * @return array<int, array{index:int, heading:string, content:string, token_count:int, keywords:array<int,string>}>
     */
    public static function chunkText(string $text, string $defaultHeading = ''): array
    {
        $normalized = str_replace(["\r\n", "\r"], "\n", trim($text));
        if ($normalized === '') {
            return [];
        }
        $sections = preg_split('/\n(?=#{1,4}\s)/', $normalized) ?: [$normalized];
        $chunks = [];
        $idx = 0;

        foreach ($sections as $sec) {
            $sec = trim($sec);
            if ($sec === '') {
                continue;
            }
            $heading = $defaultHeading;
            if (preg_match('/^#{1,4}\s+(.+)/', $sec, $hm)) {
                $heading = mb_substr(trim($hm[1]), 0, 190);
            }
            $len = mb_strlen($sec);
            $offset = 0;
            while ($offset < $len && $idx < 80) {
                $slice = mb_substr($sec, $offset, self::CHUNK_CHAR_LIMIT);
                $tokens = self::tokenize($slice);
                $chunks[] = [
                    'index' => $idx++,
                    'heading' => $heading,
                    'content' => trim($slice),
                    'token_count' => max(1, (int)ceil(mb_strlen($slice) / 4)),
                    'keywords' => array_slice(array_values(array_unique($tokens)), 0, 16),
                ];
                if ($offset + self::CHUNK_CHAR_LIMIT >= $len) {
                    break;
                }
                $offset += self::CHUNK_CHAR_LIMIT - self::CHUNK_OVERLAP;
            }
        }
        return $chunks;
    }

    /**
     * @param array<int, array{index:int, heading:string, content:string, token_count:int, keywords:array<int,string>}> $chunks
     */
    private static function insertChunks(Database $db, string $sourceId, array $chunks): void
    {
        foreach ($chunks as $c) {
            $db->execute(
                'INSERT INTO ai_knowledge_chunks (id, source_id, chunk_index, heading, content, token_count, keywords_json)
                 VALUES (:id, :sid, :idx, :hd, :cnt, :tc, :kw)',
                [
                    'id' => 'kbc_' . bin2hex(random_bytes(8)),
                    'sid' => $sourceId,
                    'idx' => $c['index'],
                    'hd' => mb_substr($c['heading'], 0, 190),
                    'cnt' => $c['content'],
                    'tc' => $c['token_count'],
                    'kw' => json_encode($c['keywords'], JSON_UNESCAPED_UNICODE),
                ]
            );
        }
    }

    /** @return array<int, string> */
    private static function tokenize(string $text): array
    {
        $clean = strtolower((string)preg_replace('/[^a-zA-Z0-9_\s]/', ' ', $text));
        $parts = preg_split('/\s+/', trim($clean)) ?: [];
        $out = [];
        foreach ($parts as $p) {
            if (strlen($p) >= 3 && !in_array($p, self::STOPWORDS, true)) {
                $out[] = $p;
            }
        }
        return array_values(array_unique($out));
    }

    private static function redactSecrets(string $text): string
    {
        $patterns = [
            '/(?i)(password|passwd|secret|api_key|apikey|token|db_pass|smtp_pass|paystack_secret[a-z_]*)\s*[:=]\s*["\']?[^\s"\']{6,}/' => '$1=[REDACTED]',
            '/sk-[a-zA-Z0-9_-]{16,}/' => '[REDACTED_API_KEY]',
            '/hbk_node_[a-f0-9]{16,}/' => '[REDACTED_NODE_CRED]',
            '/Bearer\s+[a-zA-Z0-9._-]{20,}/i' => 'Bearer [REDACTED]',
        ];
        return (string)preg_replace(array_keys($patterns), array_values($patterns), $text);
    }
}
