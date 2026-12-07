<?php
/**
 * @file NecoExcelParserService.php
 * Pure-PHP .xlsx & .csv Import Template Generator and Hardened Parser (Phase 3).
 *
 * Zero Composer/Node dependencies — executes cleanly on cPanel PHP 8.1+ using built-in
 * ZipArchive and SimpleXML with strict anti-XXE, anti-zip-bomb, macro rejection,
 * 5 MB / 500-row limits, and CSV/Excel formula injection neutralization.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use SimpleXMLElement;
use Throwable;
use ZipArchive;

class NecoExcelParserService
{
    public const MAX_IMPORT_BYTES = 5242880; // 5 MB
    public const MAX_UNCOMPRESSED_XML_BYTES = 26214400; // 25 MB
    public const MAX_ZIP_RATIO = 50;
    public const MAX_IMPORT_ROWS = 500;

    public const TEMPLATE_COLUMNS = [
        'serial_no',
        'surname',
        'first_name',
        'middle_name',
        'gender',
        'date_of_birth',
        'nin',
        'state_of_origin',
        'lga_of_origin',
        'residence_state',
        'residence_lga',
        'primary_school_name',
        'contact_address',
        'parent_phone',
        'guardian_name',
        'guardian_email',
        'disability_status',
        'exam_centre_code',
        'choice_nc_code',
        'choice_ne_code',
        'choice_nw_code',
        'choice_se_code',
        'choice_ss_code',
        'choice_sw_code',
        'passport_filename',
    ];

    /**
     * Generates a downloadable UTF-8 CSV template for NECO NCEE School Bulk Registration.
     */
    public function buildTemplateCsv(): string
    {
        $fh = fopen('php://temp', 'r+');
        if ($fh === false) {
            throw new \RuntimeException('Unable to allocate temporary CSV buffer.');
        }
        fputcsv($fh, self::TEMPLATE_COLUMNS);
        rewind($fh);
        $csv = stream_get_contents($fh);
        fclose($fh);
        return is_string($csv) ? $csv : implode(',', self::TEMPLATE_COLUMNS) . "\n";
    }

    /**
     * Generates an official OpenXML (.xlsx) workbook with:
     *  - Sheet 1: Candidates_Import (Text @ formatted NIN/phone/serial columns, 500 styled data rows)
     *  - Sheet 2: Reference_Codes (Active session metadata, Exam Centres, 6-Zone Unity Colleges & States)
     */
    public function buildTemplateXlsx(array $session, array $centres, array $colleges): string
    {
        if (!class_exists(ZipArchive::class)) {
            throw new \RuntimeException('PHP ZipArchive extension is required to generate .xlsx templates.');
        }

        $tmpFile = tempnam(sys_get_temp_dir(), 'neco_tpl_');
        if ($tmpFile === false) {
            throw new \RuntimeException('Unable to create temporary file for .xlsx generation.');
        }
        @unlink($tmpFile);
        $xlsxPath = $tmpFile . '.xlsx';

        $zip = new ZipArchive();
        if ($zip->open($xlsxPath, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            throw new \RuntimeException('Failed to initialize .xlsx archive.');
        }

        try {
            $contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                . '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                . '<Default Extension="xml" ContentType="application/xml"/>'
                . '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                . '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
                . '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
                . '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
                . '</Types>';

            $rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
                . '</Relationships>';

            $workbookXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                . '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                . '<sheets>'
                . '<sheet name="Candidates_Import" sheetId="1" r:id="rId1"/>'
                . '<sheet name="Reference_Codes" sheetId="2" r:id="rId2"/>'
                . '</sheets>'
                . '</workbook>';

            $wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
                . '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>'
                . '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
                . '</Relationships>';

            // Style 0: General, Style 1: Header bold Navy fill, Style 2: Explicit Text (@) to preserve NIN/Phone/Serial leading zeros
            $stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                . '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                . '<numFmts count="1"><numFmt numFmtId="164" formatCode="@"/></numFmts>'
                . '<fonts count="2">'
                . '<font><sz val="10"/><name val="Calibri"/></font>'
                . '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>'
                . '</fonts>'
                . '<fills count="3">'
                . '<fill><patternFill patternType="none"/></fill>'
                . '<fill><patternFill patternType="gray125"/></fill>'
                . '<fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>'
                . '</fills>'
                . '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
                . '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
                . '<cellXfs count="3">'
                . '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
                . '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
                . '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
                . '</cellXfs>'
                . '</styleSheet>';

            $sheet1Xml = $this->buildCandidatesImportSheetXml();
            $sheet2Xml = $this->buildReferenceSheetXml($session, $centres, $colleges);

            $zip->addFromString('[Content_Types].xml', $contentTypes);
            $zip->addFromString('_rels/.rels', $rootRels);
            $zip->addFromString('xl/workbook.xml', $workbookXml);
            $zip->addFromString('xl/_rels/workbook.xml.rels', $wbRels);
            $zip->addFromString('xl/styles.xml', $stylesXml);
            $zip->addFromString('xl/worksheets/sheet1.xml', $sheet1Xml);
            $zip->addFromString('xl/worksheets/sheet2.xml', $sheet2Xml);
            $zip->close();

            $binary = @file_get_contents($xlsxPath);
            if (!is_string($binary) || $binary === '') {
                throw new \RuntimeException('Failed to read generated .xlsx archive.');
            }
            return $binary;
        } finally {
            @unlink($xlsxPath);
        }
    }

    /**
     * Parses an uploaded .xlsx or .csv file safely into normalized row maps.
     *
     * @return array{format:string,headers:array<int,string>,rows:array<int,array<string,mixed>>,warnings:array<int,string>}
     */
    public function parseUploadedSpreadsheet(array $uploadedFile): array
    {
        if (!isset($uploadedFile['error']) || (int)$uploadedFile['error'] !== UPLOAD_ERR_OK) {
            throw new \InvalidArgumentException('Please upload a valid .xlsx or .csv candidate spreadsheet.');
        }

        $origName = (string)($uploadedFile['name'] ?? '');
        $tmpPath = (string)($uploadedFile['tmp_name'] ?? '');
        if ($tmpPath === '' || !is_file($tmpPath) || is_link($tmpPath)) {
            throw new \InvalidArgumentException('Uploaded spreadsheet file is missing or unreadable.');
        }

        $size = (int)@filesize($tmpPath);
        if ($size <= 0 || $size > self::MAX_IMPORT_BYTES) {
            throw new \InvalidArgumentException('Spreadsheet file size must be between 1 byte and 5 MB.');
        }

        $cleanName = basename(str_replace(["\0", '\\'], '/', $origName));
        $ext = strtolower(pathinfo($cleanName, PATHINFO_EXTENSION));
        if (!in_array($ext, ['xlsx', 'csv'], true)) {
            throw new \InvalidArgumentException('Unsupported file format. Only .xlsx and .csv files are accepted (.xls/.xlsm macros are blocked).');
        }

        // Guard against dangerous double extensions like payload.php.csv
        $segments = explode('.', strtolower($cleanName));
        if (count($segments) > 2) {
            $blocked = ['php', 'phtml', 'phar', 'exe', 'sh', 'js', 'svg', 'html', 'htm', 'xml', 'xlsm', 'xlsb', 'xls'];
            foreach (array_slice($segments, 0, -1) as $seg) {
                if (in_array($seg, $blocked, true)) {
                    throw new \InvalidArgumentException('Disallowed filename extension segment detected.');
                }
            }
        }

        $bytesHead = (string)@file_get_contents($tmpPath, false, null, 0, 512);
        $detectedMime = $this->detectFileMime($tmpPath);

        if ($ext === 'xlsx') {
            if (!str_starts_with($bytesHead, "PK\x03\x04") && !str_starts_with($bytesHead, "PK\x05\x06")) {
                throw new \InvalidArgumentException('Uploaded .xlsx file is not a valid OpenXML ZIP archive.');
            }
            $allowedXlsxMimes = [
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'application/zip',
                'application/x-zip-compressed',
                'application/octet-stream',
            ];
            if ($detectedMime !== '' && !in_array($detectedMime, $allowedXlsxMimes, true)) {
                throw new \InvalidArgumentException('Uploaded .xlsx MIME type failed security verification.');
            }
            return $this->parseXlsx($tmpPath);
        }

        // CSV checks
        if (
            str_starts_with($bytesHead, "PK\x03\x04")
            || str_starts_with($bytesHead, '%PDF')
            || preg_match('/<\?php|<!DOCTYPE|<html|<svg|<script/i', $bytesHead)
        ) {
            throw new \InvalidArgumentException('Uploaded CSV file contains unexpected binary or markup signatures.');
        }

        $allowedCsvMimes = [
            'text/csv',
            'text/plain',
            'application/csv',
            'application/vnd.ms-excel',
            'text/x-comma-separated-values',
            'application/octet-stream',
        ];
        if ($detectedMime !== '' && !in_array($detectedMime, $allowedCsvMimes, true) && !str_starts_with($detectedMime, 'text/')) {
            throw new \InvalidArgumentException('Uploaded CSV MIME type failed verification.');
        }

        return $this->parseCsv($tmpPath);
    }

    private function parseCsv(string $filePath): array
    {
        $raw = @file_get_contents($filePath);
        if (!is_string($raw) || trim($raw) === '') {
            throw new \InvalidArgumentException('CSV file is empty.');
        }
        if (str_starts_with($raw, "\xEF\xBB\xBF")) {
            $raw = substr($raw, 3);
        }

        $fh = fopen('php://temp', 'r+');
        if ($fh === false) {
            throw new \RuntimeException('Failed to open memory stream for CSV parsing.');
        }
        fwrite($fh, $raw);
        rewind($fh);

        $headerRow = null;
        $dataRows = [];
        $lineNo = 0;
        while (($cols = fgetcsv($fh, 0, ',', '"', '\\')) !== false) {
            $lineNo++;
            if ($this->isRowEmpty($cols)) {
                continue;
            }
            if ($headerRow === null) {
                $headerRow = array_map(fn($c) => $this->normalizeHeaderName((string)$c), $cols);
                continue;
            }
            if (count($dataRows) >= self::MAX_IMPORT_ROWS) {
                fclose($fh);
                throw new \InvalidArgumentException('Import exceeds maximum limit of ' . self::MAX_IMPORT_ROWS . ' candidates per spreadsheet batch.');
            }
            $dataRows[] = [
                'excel_row_number' => $lineNo,
                'data' => $this->mapCellsToAssoc($headerRow, $cols),
            ];
        }
        fclose($fh);

        if ($headerRow === null || empty($headerRow)) {
            throw new \InvalidArgumentException('CSV header row is missing.');
        }
        $this->assertRequiredHeadersPresent($headerRow);

        return [
            'format' => 'csv',
            'headers' => $headerRow,
            'rows' => $dataRows,
            'warnings' => [],
        ];
    }

    private function parseXlsx(string $filePath): array
    {
        if (!class_exists(ZipArchive::class)) {
            throw new \RuntimeException('PHP ZipArchive extension is not available.');
        }

        $zip = new ZipArchive();
        if ($zip->open($filePath) !== true) {
            throw new \InvalidArgumentException('Unable to open .xlsx archive.');
        }

        try {
            $compressedArchiveSize = max(1, (int)@filesize($filePath));
            $totalUncompressed = 0;
            $entryCompressedSizes = [];

            for ($i = 0; $i < $zip->numFiles; $i++) {
                $stat = $zip->statIndex($i);
                if (!is_array($stat)) {
                    continue;
                }
                $entryName = str_replace('\\', '/', (string)($stat['name'] ?? ''));
                if ($entryName === '') {
                    continue;
                }
                if (str_contains($entryName, '../') || str_starts_with($entryName, '/')) {
                    throw new \InvalidArgumentException('Unsafe archive entry path detected.');
                }
                if (stripos($entryName, 'vbaProject.bin') !== false || str_ends_with(strtolower($entryName), '.bin')) {
                    throw new \InvalidArgumentException('Macro-enabled or binary embedded workbooks (.xlsm / vbaProject.bin) are blocked.');
                }

                $uncomp = max(0, (int)($stat['size'] ?? 0));
                $comp = max(0, (int)($stat['comp_size'] ?? 0));
                $entryCompressedSizes[$entryName] = $comp;
                $totalUncompressed += $uncomp;

                if ($totalUncompressed > self::MAX_UNCOMPRESSED_XML_BYTES) {
                    throw new \InvalidArgumentException('Spreadsheet rejected: uncompressed archive exceeds 25 MB safety limit (anti-zip-bomb protection).');
                }
                if ($uncomp > 65536 && $comp > 0 && ($uncomp / $comp) > self::MAX_ZIP_RATIO) {
                    throw new \InvalidArgumentException('Spreadsheet rejected: abnormal ZIP compression ratio (> 50:1 anti-zip-bomb protection).');
                }
            }

            if ($totalUncompressed > 131072 && ($totalUncompressed / $compressedArchiveSize) > self::MAX_ZIP_RATIO) {
                throw new \InvalidArgumentException('Spreadsheet rejected: aggregate ZIP compression ratio exceeds 50:1 limit.');
            }

            $actualDecodedBytes = 0;
            $assertActualEntryBytes = function (string $entryName, string $raw) use (&$actualDecodedBytes, $entryCompressedSizes, $compressedArchiveSize): void {
                $len = strlen($raw);
                $actualDecodedBytes += $len;
                if ($len > self::MAX_UNCOMPRESSED_XML_BYTES || $actualDecodedBytes > self::MAX_UNCOMPRESSED_XML_BYTES) {
                    throw new \InvalidArgumentException('Spreadsheet rejected: actual decompressed XML exceeds 25 MB safety limit (anti-zip-bomb protection).');
                }
                $entryComp = max(1, (int)($entryCompressedSizes[$entryName] ?? $compressedArchiveSize));
                if ($len > 65536 && ($len / $entryComp) > self::MAX_ZIP_RATIO) {
                    throw new \InvalidArgumentException('Spreadsheet rejected: actual decompressed ZIP ratio exceeds 50:1 anti-zip-bomb limit.');
                }
                if ($actualDecodedBytes > 131072 && ($actualDecodedBytes / $compressedArchiveSize) > self::MAX_ZIP_RATIO) {
                    throw new \InvalidArgumentException('Spreadsheet rejected: aggregate actual decompressed ratio exceeds 50:1 limit.');
                }
            };

            // Read sharedStrings if present
            $sharedStrings = [];
            $ssRaw = $zip->getFromName('xl/sharedStrings.xml');
            if (is_string($ssRaw) && $ssRaw !== '') {
                $assertActualEntryBytes('xl/sharedStrings.xml', $ssRaw);
                $ssXml = $this->safeLoadXml($ssRaw, 'xl/sharedStrings.xml');
                foreach ($ssXml->si as $si) {
                    if (isset($si->t)) {
                        $sharedStrings[] = (string)$si->t;
                    } elseif (isset($si->r)) {
                        $text = '';
                        foreach ($si->r as $run) {
                            $text .= (string)($run->t ?? '');
                        }
                        $sharedStrings[] = $text;
                    } else {
                        $sharedStrings[] = '';
                    }
                }
            }

            // Resolve first worksheet path cleanly
            $sheetPath = $this->resolveFirstWorksheetPath($zip);
            $sheetRaw = $zip->getFromName($sheetPath);
            if (!is_string($sheetRaw) || $sheetRaw === '') {
                throw new \InvalidArgumentException('Workbook does not contain a readable primary worksheet.');
            }
            $assertActualEntryBytes($sheetPath, $sheetRaw);

            $sheetXml = $this->safeLoadXml($sheetRaw, $sheetPath);
            $rowsXml = $sheetXml->sheetData->row ?? null;
            if ($rowsXml === null) {
                throw new \InvalidArgumentException('Worksheet contains no rows.');
            }

            $headerRow = null;
            $dataRows = [];
            $rawRowCount = 0;
            $maxRawRowNodes = 5000;
            foreach ($rowsXml as $rowNode) {
                $rawRowCount++;
                if ($rawRowCount > $maxRawRowNodes) {
                    throw new \InvalidArgumentException('Worksheet exceeds maximum structural row node limit (' . $maxRawRowNodes . ').');
                }
                $excelRowNum = (int)($rowNode['r'] ?? 0);
                $cells = $this->extractCellsFromRowNode($rowNode, $sharedStrings);
                if ($this->isRowEmpty($cells)) {
                    continue;
                }
                if ($headerRow === null) {
                    $maxIdx = empty($cells) ? 0 : max(array_keys($cells));
                    $headerRow = [];
                    for ($c = 0; $c <= $maxIdx; $c++) {
                        $headerRow[$c] = $this->normalizeHeaderName((string)($cells[$c] ?? ''));
                    }
                    continue;
                }
                if (count($dataRows) >= self::MAX_IMPORT_ROWS) {
                    throw new \InvalidArgumentException('Import exceeds maximum limit of ' . self::MAX_IMPORT_ROWS . ' candidates per spreadsheet batch.');
                }
                $dataRows[] = [
                    'excel_row_number' => $excelRowNum > 0 ? $excelRowNum : (count($dataRows) + 2),
                    'data' => $this->mapCellsToAssoc($headerRow, $cells),
                ];
            }

            if ($headerRow === null || empty($headerRow)) {
                throw new \InvalidArgumentException('Worksheet header row is missing.');
            }
            $this->assertRequiredHeadersPresent($headerRow);

            return [
                'format' => 'xlsx',
                'headers' => $headerRow,
                'rows' => $dataRows,
                'warnings' => [],
            ];
        } finally {
            $zip->close();
        }
    }

    private function resolveFirstWorksheetPath(ZipArchive $zip): string
    {
        $wbRaw = $zip->getFromName('xl/workbook.xml');
        $relsRaw = $zip->getFromName('xl/_rels/workbook.xml.rels');
        if (is_string($wbRaw) && is_string($relsRaw)) {
            if (strlen($wbRaw) > 2097152 || strlen($relsRaw) > 2097152) {
                throw new \InvalidArgumentException('Workbook metadata XML exceeds allowed size limit.');
            }
            $wbXml = $this->safeLoadXml($wbRaw, 'xl/workbook.xml');
            $relsXml = $this->safeLoadXml($relsRaw, 'xl/_rels/workbook.xml.rels');

            $relMap = [];
            foreach ($relsXml->Relationship as $rel) {
                $rid = (string)($rel['Id'] ?? '');
                $target = ltrim((string)($rel['Target'] ?? ''), '/');
                if ($rid !== '' && $target !== '') {
                    $relMap[$rid] = str_starts_with($target, 'xl/') ? $target : 'xl/' . $target;
                }
            }

            if (isset($wbXml->sheets->sheet[0])) {
                $nsAttrs = $wbXml->sheets->sheet[0]->attributes('http://schemas.openxmlformats.org/officeDocument/2006/relationships');
                $rid = (string)($nsAttrs['id'] ?? '');
                if ($rid !== '' && isset($relMap[$rid]) && $zip->locateName($relMap[$rid]) !== false) {
                    return $relMap[$rid];
                }
            }
        }

        if ($zip->locateName('xl/worksheets/sheet1.xml') !== false) {
            return 'xl/worksheets/sheet1.xml';
        }

        for ($i = 0; $i < $zip->numFiles; $i++) {
            $name = (string)$zip->getNameIndex($i);
            if (preg_match('#^xl/worksheets/sheet\d+\.xml$#i', $name)) {
                return $name;
            }
        }

        throw new \InvalidArgumentException('No worksheet XML found inside .xlsx archive.');
    }

    private function safeLoadXml(string $xmlContent, string $entryName): SimpleXMLElement
    {
        if (preg_match('/<!\s*(DOCTYPE|ENTITY)/i', $xmlContent)) {
            throw new \InvalidArgumentException("Rejected unsafe XML construct in {$entryName} (anti-XXE protection).");
        }

        $prevUseErrors = libxml_use_internal_errors(true);
        try {
            $xml = simplexml_load_string($xmlContent, SimpleXMLElement::class, LIBXML_NONET | LIBXML_NOCDATA | LIBXML_COMPACT);
            if ($xml === false) {
                libxml_clear_errors();
                throw new \InvalidArgumentException("Malformed XML inside {$entryName}.");
            }
            return $xml;
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($prevUseErrors);
        }
    }

    /**
     * @return array<int, string>
     */
    private function extractCellsFromRowNode(SimpleXMLElement $rowNode, array $sharedStrings): array
    {
        $cells = [];
        $fallbackIdx = 0;
        foreach ($rowNode->c as $cell) {
            $ref = (string)($cell['r'] ?? '');
            $colIdx = $ref !== '' ? $this->colRefToIndex($ref) : $fallbackIdx;
            $fallbackIdx = $colIdx + 1;

            $type = (string)($cell['t'] ?? '');
            $val = '';
            if ($type === 's') {
                $ssIdx = (int)((string)($cell->v ?? 0));
                $val = $sharedStrings[$ssIdx] ?? '';
            } elseif ($type === 'inlineStr') {
                if (isset($cell->is->t)) {
                    $val = (string)$cell->is->t;
                } elseif (isset($cell->is->r)) {
                    foreach ($cell->is->r as $r) {
                        $val .= (string)($r->t ?? '');
                    }
                }
            } elseif ($type === 'b') {
                $val = ((string)($cell->v ?? '0')) === '1' ? '1' : '0';
            } else {
                $val = (string)($cell->v ?? '');
            }
            $cells[$colIdx] = trim(str_replace("\0", '', $val));
        }
        return $cells;
    }

    private function colRefToIndex(string $cellRef): int
    {
        if (!preg_match('/^([A-Z]+)\d+$/i', strtoupper(trim($cellRef)), $m)) {
            return 0;
        }
        $letters = $m[1];
        $idx = 0;
        $len = strlen($letters);
        for ($i = 0; $i < $len; $i++) {
            $idx = ($idx * 26) + (ord($letters[$i]) - ord('A') + 1);
        }
        return max(0, $idx - 1);
    }

    private function indexToColLetters(int $idx): string
    {
        $n = $idx + 1;
        $letters = '';
        while ($n > 0) {
            $rem = ($n - 1) % 26;
            $letters = chr(65 + $rem) . $letters;
            $n = intdiv($n - 1, 26);
        }
        return $letters;
    }

    private function normalizeHeaderName(string $raw): string
    {
        $clean = strtolower(trim(str_replace(["\0", ' ', '-'], ['', '_', '_'], $raw)));
        $clean = preg_replace('/[^a-z0-9_]/', '', $clean) ?? '';
        $aliases = [
            'serial' => 'serial_no',
            'sn' => 'serial_no',
            's_n' => 'serial_no',
            'lastname' => 'surname',
            'last_name' => 'surname',
            'firstname' => 'first_name',
            'other_name' => 'middle_name',
            'othername' => 'middle_name',
            'sex' => 'gender',
            'dob' => 'date_of_birth',
            'birth_date' => 'date_of_birth',
            'candidate_nin' => 'nin',
            'state' => 'state_of_origin',
            'lga' => 'lga_of_origin',
            'primary_school' => 'primary_school_name',
            'school_name' => 'primary_school_name',
            'address' => 'contact_address',
            'guardian_phone' => 'parent_phone',
            'phone' => 'parent_phone',
            'disability' => 'disability_status',
            'centre_code' => 'exam_centre_code',
            'exam_centre' => 'exam_centre_code',
            'choice_nc' => 'choice_nc_code',
            'choice_ne' => 'choice_ne_code',
            'choice_nw' => 'choice_nw_code',
            'choice_se' => 'choice_se_code',
            'choice_ss' => 'choice_ss_code',
            'choice_sw' => 'choice_sw_code',
            'passport_file' => 'passport_filename',
            'photo_filename' => 'passport_filename',
        ];
        return $aliases[$clean] ?? $clean;
    }

    private function assertRequiredHeadersPresent(array $headers): void
    {
        $present = array_flip(array_filter($headers));
        if (!isset($present['surname']) || !isset($present['first_name'])) {
            throw new \InvalidArgumentException(
                'Spreadsheet header row must include at least "surname" and "first_name" columns. Please use the official NECO NCEE template.'
            );
        }
    }

    private function isRowEmpty(array $cells): bool
    {
        foreach ($cells as $val) {
            if (trim((string)$val) !== '') {
                return false;
            }
        }
        return true;
    }

    private function mapCellsToAssoc(array $headers, array $cells): array
    {
        $row = [];
        foreach ($headers as $idx => $key) {
            if ($key === '') {
                continue;
            }
            $row[$key] = trim((string)($cells[$idx] ?? ''));
        }
        return $row;
    }

    private function detectFileMime(string $path): string
    {
        if (class_exists(\finfo::class)) {
            $fi = new \finfo(FILEINFO_MIME_TYPE);
            $mime = $fi->file($path);
            return is_string($mime) ? strtolower(trim($mime)) : '';
        }
        return '';
    }

    private function buildCandidatesImportSheetXml(): string
    {
        $textCols = ['serial_no', 'date_of_birth', 'nin', 'parent_phone', 'passport_filename'];
        $textColIndices = [];
        foreach (self::TEMPLATE_COLUMNS as $i => $colName) {
            if (in_array($colName, $textCols, true)) {
                $textColIndices[$i] = true;
            }
        }

        $rowsXml = '';
        // Row 1: Header
        $rowsXml .= '<row r="1">';
        foreach (self::TEMPLATE_COLUMNS as $idx => $col) {
            $ref = $this->indexToColLetters($idx) . '1';
            $rowsXml .= '<c r="' . $ref . '" t="inlineStr" s="1"><is><t>' . $this->xmlEsc($col) . '</t></is></c>';
        }
        $rowsXml .= '</row>';

        // Pre-format rows 2..501 for Text columns (@) so Excel keeps leading zeros on NIN & phone
        for ($r = 2; $r <= 501; $r++) {
            $cellsXml = '';
            foreach ($textColIndices as $colIdx => $_) {
                $ref = $this->indexToColLetters($colIdx) . $r;
                $cellsXml .= '<c r="' . $ref . '" s="2"/>';
            }
            $rowsXml .= '<row r="' . $r . '">' . $cellsXml . '</row>';
        }

        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            . '<sheetViews><sheetView tabSelected="1" workbookViewId="0"/></sheetViews>'
            . '<sheetData>' . $rowsXml . '</sheetData>'
            . '</worksheet>';
    }

    private function buildReferenceSheetXml(array $session, array $centres, array $colleges): string
    {
        $refRows = [
            ['HAMBAK TECH & SERVICES — NECO NCEE Bulk Import Reference Sheet', '', '', '', ''],
            ['Exam Session Code', (string)($session['session_code'] ?? ''), 'Title', (string)($session['title'] ?? ''), 'Age Cutoff (10+ yrs): ' . (string)($session['age_cutoff_date'] ?? 'Not Configured')],
            ['Important Instructions', '1) Use YYYY-MM-DD for date_of_birth. 2) Keep NIN (11 digits) & parent_phone as Text. 3) Select 1 Unity College code per zone (NC, NE, NW, SE, SS, SW). 4) Max 500 rows per batch.', '', '', ''],
            ['', '', '', '', ''],
            ['ACTIVE EXAM CENTRES (Use exam_centre_code in Sheet 1)', '', '', '', ''],
            ['centre_code', 'centre_name', 'state', 'lga', 'portal_status'],
        ];

        foreach ($centres as $c) {
            if (empty($c['is_active']) || in_array((string)($c['portal_status'] ?? ''), ['full_locked', 'inactive'], true)) {
                continue;
            }
            $refRows[] = [
                NecoValidationService::csvSafeCell($c['centre_code'] ?? ''),
                NecoValidationService::csvSafeCell($c['centre_name'] ?? ''),
                NecoValidationService::csvSafeCell($c['state'] ?? ''),
                NecoValidationService::csvSafeCell($c['lga'] ?? ''),
                NecoValidationService::csvSafeCell($c['portal_status'] ?? 'open'),
            ];
        }

        $refRows[] = ['', '', '', '', ''];
        $refRows[] = ['FEDERAL UNITY COLLEGES BY ZONE (Use college_code in choice_*_code columns)', '', '', '', ''];
        $refRows[] = ['college_code', 'college_name', 'geopolitical_zone', 'state', 'gender_policy'];

        foreach ($colleges as $col) {
            if (empty($col['is_active'])) {
                continue;
            }
            $refRows[] = [
                NecoValidationService::csvSafeCell($col['college_code'] ?? $col['id'] ?? ''),
                NecoValidationService::csvSafeCell($col['name'] ?? ''),
                NecoValidationService::csvSafeCell($col['geopolitical_zone'] ?? ''),
                NecoValidationService::csvSafeCell($col['state'] ?? ''),
                NecoValidationService::csvSafeCell($col['gender_policy'] ?? 'coed'),
            ];
        }

        $refRows[] = ['', '', '', '', ''];
        $refRows[] = ['OFFICIAL NIGERIA STATES (36 + FCT Abuja)', '', '', '', ''];
        foreach (array_chunk(NecoValidationService::NIGERIA_STATES, 5) as $chunk) {
            $refRows[] = array_pad($chunk, 5, '');
        }

        $rowsXml = '';
        foreach ($refRows as $rIdx => $cols) {
            $rowNum = $rIdx + 1;
            $styleAttr = ($rIdx === 0 || $rIdx === 5) ? ' s="1"' : '';
            $rowsXml .= '<row r="' . $rowNum . '">';
            foreach ($cols as $cIdx => $val) {
                $ref = $this->indexToColLetters($cIdx) . $rowNum;
                $rowsXml .= '<c r="' . $ref . '" t="inlineStr"' . $styleAttr . '><is><t>' . $this->xmlEsc((string)$val) . '</t></is></c>';
            }
            $rowsXml .= '</row>';
        }

        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            . '<sheetData>' . $rowsXml . '</sheetData>'
            . '</worksheet>';
    }

    private function xmlEsc(string $v): string
    {
        return htmlspecialchars($v, ENT_XML1 | ENT_QUOTES, 'UTF-8');
    }
}
