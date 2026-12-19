<?php
/**
 * @file HacosReportingAutomationController.php
 * HACOS Phase T — Reporting, Schedules & Automation REST Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;
use HambakTech\Services\Hacos\HacosReportingAutomationService;

class HacosReportingAutomationController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    private function boot(Request $request): array
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'reports_automation', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        Response::success(
            HacosReportingAutomationService::getOverview($this->db, $ctx, $request),
            'Reporting, schedules & automation overview loaded'
        );
    }

    public function saveDefinition(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $def = HacosReportingAutomationService::saveReportDefinition($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['definition' => $def], 'Report definition saved', $id ? 200 : 201);
    }

    public function generateReport(Request $request): void
    {
        $ctx = $this->boot($request);
        $report = HacosReportingAutomationService::generateReport($this->db, $ctx, $request->getBody(), $request);
        Response::success(['report' => $report], 'Immutable report snapshot generated', 201);
    }

    public function exportReport(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $format = strtolower(trim((string)$request->query('format', 'csv')));
        $exported = HacosReportingAutomationService::exportReport($this->db, $ctx, $id, $format, $request);

        if ($format === 'csv_download') {
            header('Content-Type: text/csv; charset=utf-8');
            header('Content-Disposition: attachment; filename="' . $exported['filename'] . '"');
            header('X-Content-Type-Options: nosniff');
            header('Cache-Control: no-store');
            echo $exported['csv_content'];
            exit;
        }

        Response::success($exported, 'Report export generated');
    }

    public function confirmExport(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosReportingAutomationService::confirmExport($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($res, 'Report export confirmed');
    }

    public function deliverEmail(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosReportingAutomationService::deliverReportEmail($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($res, $res['delivered'] ? 'Report email delivered via SMTP' : 'Report email delivery recorded as not delivered');
    }

    public function saveSchedule(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $sched = HacosReportingAutomationService::saveSchedule($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['schedule' => $sched], 'Automation schedule saved', $id ? 200 : 201);
    }

    public function runSchedule(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosReportingAutomationService::triggerSchedule($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($res, 'Schedule dispatch processed');
    }

    public function saveWorkflow(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $wf = HacosReportingAutomationService::saveWorkflow($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['workflow' => $wf], 'Automation workflow saved', $id ? 200 : 201);
    }

    public function executeWorkflow(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosReportingAutomationService::executeWorkflow($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($res, 'Workflow execution processed');
    }

    public function replayDeadLetter(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosReportingAutomationService::replayDeadLetter($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($res, 'Dead-letter queue item processed');
    }
}
