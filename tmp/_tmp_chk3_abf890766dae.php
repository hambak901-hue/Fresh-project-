<?php
declare(strict_types=1);
header('Content-Type: application/json; charset=utf-8');
if (!hash_equals('abd6379e19caf2bbb68f09c2290a7abb3f97d3904143d0f0', (string)($_GET['token'] ?? ''))) { http_response_code(404); exit; }
try {
    require_once __DIR__ . '/core/autoload.php';
    $db = \HambakTech\Core\Database::getInstance();
    $adapter = new \HambakTech\Adapters\Verification\TheGreenDomeAdapter();

    $row = $db->fetchOne("SELECT * FROM modification_requests WHERE request_number = 'ADD-VALB-261225-3BBE60' LIMIT 1");
    $submitted = json_decode((string)$row['submitted_fields'], true) ?: [];
    $ninDigits = preg_replace('/\D+/', '', (string)($submitted['nin'] ?? ''));
    $txRef = trim((string)($row['provider_transaction_id'] ?? ''));
    $provRef = trim((string)($row['provider_reference'] ?? ''));
    $lookupRef = $provRef !== '' ? $provRef : ($txRef !== '' ? $txRef : $ninDigits);

    $res = $adapter->checkStatus($lookupRef, (string)$row['service_key'], $txRef !== '' ? $txRef : null, $submitted);
    $ext = \HambakTech\Services\ResultDocumentService::extractProviderResult($res);
    $ep0 = $ext['extracted_photos'][0] ?? null;
    $dec = $ep0 ? \HambakTech\Services\ResultDocumentService::decodeAndValidateProviderImageBase64((string)$ep0['base64'], (string)$ep0['mime']) : null;

    echo json_encode([
        'row_id' => $row['id'],
        'lookup_ref' => $lookupRef,
        'res_success' => $res['success'] ?? null,
        'res_status' => $res['status'] ?? null,
        'extracted_photos_count' => count($ext['extracted_photos'] ?? []),
        'ep0_key' => $ep0['key'] ?? null,
        'ep0_mime' => $ep0['mime'] ?? null,
        'ep0_len' => $ep0 ? strlen((string)$ep0['base64']) : 0,
        'decode_ok' => $dec['ok'] ?? null,
        'decode_error' => $dec['error'] ?? null,
        'decode_mime' => $dec['mime'] ?? null,
        'decode_bytes' => isset($dec['bytes']) ? strlen($dec['bytes']) : 0,
        'sync_res' => \HambakTech\Services\ResultDocumentService::syncFromProviderPayload($db, 'modification', $row, $res, $adapter->getAuthHeaders()),
    ], JSON_PRETTY_PRINT);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage(), 'line' => $e->getLine(), 'file' => basename($e->getFile())]);
}
