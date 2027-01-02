<?php
/**
 * @file DiagnosticsController.php
 * Super Admin-only technical diagnostics & error audit controller.
 * Enforces strict RBAC (superadmin only — 401/403 for customers & non-superadmin staff).
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\DiagnosticErrorService;

class DiagnosticsController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    /**
     * GET /api/admin/diagnostics/errors
     */
    public function errors(Request $request): void
    {
        Auth::requireSuperAdmin($request);

        $limit = max(1, min(200, (int)$request->query('limit', 50)));
        $offset = max(0, (int)$request->query('offset', 0));
        $filters = [
            'reference' => $request->query('reference', ''),
            'provider_id' => $request->query('provider_id', ''),
            'failure_origin' => $request->query('failure_origin', ''),
            'request_outcome' => $request->query('request_outcome', ''),
            'service_key' => $request->query('service_key', ''),
            'severity' => $request->query('severity', ''),
            'date_from' => $request->query('date_from', ''),
            'date_to' => $request->query('date_to', ''),
            'q' => $request->query('q', ''),
        ];

        $data = DiagnosticErrorService::searchDiagnostics($this->db, $filters, $limit, $offset);
        Response::success($data);
    }

    /**
     * GET /api/admin/diagnostics/summary
     */
    public function summary(Request $request): void
    {
        Auth::requireSuperAdmin($request);
        $hours = max(1, min(720, (int)$request->query('hours', 24)));
        Response::success(DiagnosticErrorService::getSummary($this->db, $hours));
    }
}
