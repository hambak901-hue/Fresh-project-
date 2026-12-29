<?php
/**
 * @file GlobalServiceActivityController.php
 * Strictly Super-Admin-Only HTTP API for Global Service Activity & Monthly Archiving.
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\GlobalServiceActivityService;
use Throwable;

class GlobalServiceActivityController
{
    private GlobalServiceActivityService $service;

    public function __construct()
    {
        $this->service = new GlobalServiceActivityService(Database::getInstance());
    }

    /**
     * GET /api/superadmin/global-service-activity/dashboard
     * Syncs latest rows idempotently (unless sync=0) and returns full Gain/Loss + breakdowns.
     */
    public function dashboard(Request $request): void
    {
        $user = Auth::requireSuperAdmin($request);
        try {
            $syncParam = (string)$request->query('sync', '1');
            $month = trim((string)$request->query('month', ''));
            $syncStats = null;
            if ($syncParam !== '0') {
                $syncStats = $this->service->syncFromSourceTables(null, false);
            }
            $data = $this->service->getDashboard([
                'month' => $month !== '' ? $month : null,
                'date_from' => trim((string)$request->query('date_from', '')) ?: null,
                'date_to' => trim((string)$request->query('date_to', '')) ?: null,
            ]);
            Response::json([
                'success' => true,
                'sync' => $syncStats,
                'data' => $data,
                'requested_by' => $user['email'] ?? $user['id'] ?? null,
            ]);
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityController::dashboard] ' . $e->getMessage());
            Response::error('Unable to load Global Service Activity dashboard.', 500);
        }
    }

    /**
     * POST /api/superadmin/global-service-activity/sync
     */
    public function sync(Request $request): void
    {
        Auth::requireSuperAdmin($request);
        try {
            $month = trim((string)$request->input('month', ''));
            $stats = $this->service->syncFromSourceTables($month !== '' ? $month : null, false);
            Response::json([
                'success' => true,
                'message' => "Synced {$stats['synced']} activity records across platform modules.",
                'stats' => $stats,
            ]);
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityController::sync] ' . $e->getMessage());
            Response::error('Failed syncing service activity records.', 500);
        }
    }

    /**
     * GET /api/superadmin/global-service-activity/logs
     */
    public function logs(Request $request): void
    {
        Auth::requireSuperAdmin($request);
        try {
            $res = $this->service->listLogs([
                'month' => (string)$request->query('month', ''),
                'date_from' => (string)$request->query('date_from', ''),
                'date_to' => (string)$request->query('date_to', ''),
                'category' => (string)$request->query('category', ''),
                'provider' => (string)$request->query('provider', ''),
                'execution_method' => (string)$request->query('execution_method', ''),
                'reassigned_only' => (string)$request->query('reassigned_only', '') === '1',
                'status' => (string)$request->query('status', ''),
                'actor_type' => (string)$request->query('actor_type', ''),
                'search' => (string)$request->query('search', ''),
                'page' => (int)$request->query('page', 1),
                'limit' => (int)$request->query('limit', 50),
            ]);
            Response::json([
                'success' => true,
                'data' => $res,
            ]);
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityController::logs] ' . $e->getMessage());
            Response::error('Unable to load activity logs.', 500);
        }
    }

    /**
     * GET /api/superadmin/global-service-activity/logs/:id
     */
    public function logDetail(Request $request): void
    {
        Auth::requireSuperAdmin($request);
        try {
            $id = trim((string)$request->param('id', ''));
            if ($id === '') {
                Response::error('Transaction ID is required.', 400);
            }
            $detail = $this->service->getLogDetail($id);
            if (!$detail) {
                Response::error('Activity transaction not found.', 404);
            }
            Response::json(['success' => true, 'data' => $detail]);
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityController::logDetail] ' . $e->getMessage());
            Response::error('Unable to load transaction detail.', 500);
        }
    }

    /**
     * GET /api/superadmin/global-service-activity/archives
     */
    public function archives(Request $request): void
    {
        Auth::requireSuperAdmin($request);
        try {
            Response::json([
                'success' => true,
                'archives' => $this->service->listArchives(),
            ]);
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityController::archives] ' . $e->getMessage());
            Response::error('Unable to load monthly archives.', 500);
        }
    }

    /**
     * POST /api/superadmin/global-service-activity/archives/generate
     * Generates verified PDF + XLSX + JSON archive, optionally emails Super Admins,
     * and ONLY clears global_service_activity_logs for that month when clear_after_verify === true
     * AND confirmation string matches "CLEAR YYYY-MM".
     */
    public function generateArchive(Request $request): void
    {
        $user = Auth::requireSuperAdmin($request);
        try {
            $month = trim((string)$request->input('month', ''));
            if (preg_match('/^\d{4}-\d{2}$/', $month) !== 1) {
                Response::error('Valid month (YYYY-MM) is required.', 422);
            }

            $sendEmail = (bool)$request->input('send_email', true);
            $clearAfterVerify = (bool)$request->input('clear_after_verify', false);

            // Extra server-side safeguard before clearing previous month's temporary logs.
            if ($clearAfterVerify) {
                $currentMonth = (new \DateTimeImmutable('now', new \DateTimeZone('Africa/Lagos')))->format('Y-m');
                if ($month === $currentMonth) {
                    Response::error('Cannot clear the active current month. Only completed previous months may be cleared after verified archiving.', 422);
                }
                $confirmPhrase = trim((string)$request->input('confirm_phrase', ''));
                if ($confirmPhrase !== "CLEAR {$month}") {
                    Response::error("Confirmation phrase mismatch. Type 'CLEAR {$month}' to confirm clearing temporary activity logs.", 422);
                }
            }

            $result = $this->service->generateArchive(
                $month,
                $sendEmail,
                $clearAfterVerify,
                (string)($user['id'] ?? $user['email'] ?? 'superadmin')
            );

            try {
                Database::getInstance()->execute(
                    'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
                     VALUES (:id, :uid, :uemail, :act, :details, :ip, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $user['id'] ?? null,
                        'uemail' => $user['email'] ?? null,
                        'act' => $clearAfterVerify ? 'GLOBAL_ACTIVITY_ARCHIVE_AND_CLEAR' : 'GLOBAL_ACTIVITY_ARCHIVE_GENERATED',
                        'details' => json_encode([
                            'archive_id' => $result['archive_id'],
                            'archive_month' => $result['archive_month'],
                            'cleared_records_count' => $result['cleared_records_count'],
                            'checksum_verified' => $result['checksum_verified'],
                            'email_status' => $result['email']['status'] ?? 'skipped',
                        ]),
                        'ip' => $request->getIp(),
                    ]
                );
            } catch (Throwable) {
            }

            Response::json([
                'success' => true,
                'message' => !empty($result['clear_blocked_reason'])
                    ? "Verified archive created for {$month}, but logs were NOT cleared: {$result['clear_blocked_reason']}"
                    : ($result['cleared']
                        ? "Verified archive created for {$month} (PDF, Excel, JSON) and cleared {$result['cleared_records_count']} temporary activity log rows."
                        : "Verified archive created for {$month} (PDF, Excel, JSON). Active logs were preserved."),
                'archive' => $result,
            ]);
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityController::generateArchive] ' . $e->getMessage());
            Response::error($e->getMessage() ?: 'Failed generating monthly archive.', 500);
        }
    }

    /**
     * GET /api/superadmin/global-service-activity/archives/:id/download/:format
     * Authenticated streaming download with strict path confinement & SHA-256 verification header.
     */
    public function downloadArchive(Request $request): void
    {
        Auth::requireSuperAdmin($request);
        try {
            $id = trim((string)$request->param('id', ''));
            $format = strtolower(trim((string)$request->param('format', '')));
            if ($id === '' || !in_array($format, ['pdf', 'xlsx', 'json'], true)) {
                Response::error('Invalid archive ID or format.', 400);
            }

            $file = $this->service->getArchiveFile($id, $format);
            $realSize = filesize($file['path']);
            $actualSha = hash_file('sha256', $file['path']);
            if ($file['sha256'] !== '' && $actualSha !== $file['sha256']) {
                Response::error('Archive integrity verification failed (checksum mismatch).', 500);
            }

            if (ob_get_level() > 0) {
                @ob_end_clean();
            }

            header('Content-Type: ' . $file['mime']);
            header('Content-Disposition: attachment; filename="' . str_replace('"', '', $file['filename']) . '"');
            header('Content-Length: ' . (string)$realSize);
            header('X-Content-Type-Options: nosniff');
            header('X-Archive-SHA256: ' . $actualSha);
            header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
            readfile($file['path']);
            exit;
        } catch (Throwable $e) {
            error_log('[GlobalServiceActivityController::downloadArchive] ' . $e->getMessage());
            Response::error('Archive file unavailable.', 404);
        }
    }

    /**
     * PUT /api/superadmin/global-service-activity/settings
     */
    public function updateSettings(Request $request): void
    {
        $user = Auth::requireSuperAdmin($request);
        try {
            $saved = $this->service->saveSettings($request->getBody(), (string)($user['id'] ?? 'superadmin'));
            Response::json([
                'success' => true,
                'message' => 'Global Service Activity reporting settings updated.',
                'settings' => $saved,
            ]);
        } catch (Throwable $e) {
            Response::error($e->getMessage() ?: 'Failed updating settings.', 422);
        }
    }
}
