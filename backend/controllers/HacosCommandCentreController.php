<?php
/**
 * @file HacosCommandCentreController.php
 * HACOS Phase I — Chief of Staff & CEO Command Centre REST Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosCommandCentreService;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosCommandCentreController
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
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'command_centre', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        $data = HacosCommandCentreService::getOverview($this->db, $ctx, $request);
        Response::success($data, 'Command centre overview loaded');
    }

    public function listThreads(Request $request): void
    {
        $ctx = $this->boot($request);
        $threads = HacosCommandCentreService::listThreads($this->db, $ctx, $request);
        Response::success(['threads' => $threads], 'Chief of Staff threads loaded');
    }

    public function createThread(Request $request): void
    {
        $ctx = $this->boot($request);
        $thread = HacosCommandCentreService::createThread($this->db, $ctx, $request->getBody(), $request);
        Response::success(['thread' => $thread], 'Chief of Staff thread created', 201);
    }

    public function getThreadMessages(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosCommandCentreService::getThreadMessages($this->db, $ctx, $id, $request);
        Response::success($res, 'Chief of Staff thread messages loaded');
    }

    public function sendMessage(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosCommandCentreService::sendMessage($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($res, 'Chief of Staff response generated');
    }

    public function sendMessageStream(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        HacosCommandCentreService::streamMessage($this->db, $ctx, $id, $request->getBody(), $request);
    }

    public function uploadAttachments(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosCommandCentreService::uploadAttachments($this->db, $ctx, $id, $request);
        Response::success($res, 'Attachment(s) processed securely', 201);
    }

    public function downloadAttachment(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        HacosCommandCentreService::downloadAttachment($this->db, $ctx, $id, $request);
    }

    public function deleteAttachment(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosCommandCentreService::deleteAttachment($this->db, $ctx, $id, $request);
        Response::success($res, 'Draft attachment removed');
    }

    public function previewLink(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosCommandCentreService::previewLink($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($res, $res['ok'] ? 'Link preview retrieved' : ($res['error'] ?? 'Link preview unavailable'));
    }

    public function transcribeAudio(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosCommandCentreService::transcribeAudio($this->db, $ctx, $id, $request);
        if (empty($res['ok'])) {
            Response::error((string)($res['message'] ?? 'Audio transcription unavailable.'), 422, $res, (string)($res['code'] ?? 'STT_UNAVAILABLE'));
        }
        Response::success($res, 'Audio transcribed');
    }

    public function listBriefs(Request $request): void
    {
        $ctx = $this->boot($request);
        $briefs = HacosCommandCentreService::listBriefs($this->db, $ctx, $request);
        Response::success(['briefs' => $briefs], 'Executive briefs loaded');
    }

    public function generateBrief(Request $request): void
    {
        $ctx = $this->boot($request);
        $brief = HacosCommandCentreService::generateBrief($this->db, $ctx, $request->getBody(), $request);
        Response::success(['brief' => $brief], 'Executive brief generated', 201);
    }

    public function listReports(Request $request): void
    {
        $ctx = $this->boot($request);
        $reports = HacosCommandCentreService::listDepartmentReports($this->db, $ctx, $request);
        Response::success(['department_reports' => $reports], 'Department reports loaded');
    }

    public function submitReport(Request $request): void
    {
        $ctx = $this->boot($request);
        $report = HacosCommandCentreService::submitDepartmentReport($this->db, $ctx, $request->getBody(), $request);
        Response::success(['report' => $report], 'Department report submitted', 201);
    }

    public function listTasks(Request $request): void
    {
        $ctx = $this->boot($request);
        $tasks = HacosCommandCentreService::listTasks($this->db, $ctx, $request, [
            'department' => $request->query('department', ''),
            'status' => $request->query('status', ''),
        ]);
        Response::success(['tasks' => $tasks], 'Department tasks loaded');
    }

    public function createTask(Request $request): void
    {
        $ctx = $this->boot($request);
        $task = HacosCommandCentreService::createTask($this->db, $ctx, $request->getBody(), $request);
        Response::success(['task' => $task], 'Department task created', 201);
    }

    public function updateTaskStatus(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $task = HacosCommandCentreService::updateTaskStatus($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['task' => $task], 'Department task status updated');
    }

    public function escalateTask(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosCommandCentreService::escalateTask($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($res, 'Department task escalated and alert created');
    }

    public function listDecisions(Request $request): void
    {
        $ctx = $this->boot($request);
        $decisions = HacosCommandCentreService::listDecisions($this->db, $ctx, $request);
        Response::success(['decisions' => $decisions], 'Executive decisions loaded');
    }

    public function recordDecision(Request $request): void
    {
        $ctx = $this->boot($request);
        $decision = HacosCommandCentreService::recordDecision($this->db, $ctx, $request->getBody(), $request);
        Response::success(['decision' => $decision], 'Executive decision recorded', 201);
    }

    public function listAlerts(Request $request): void
    {
        $ctx = $this->boot($request);
        $alerts = HacosCommandCentreService::listAlerts($this->db, $ctx, $request);
        Response::success(['alerts' => $alerts], 'Executive alerts loaded');
    }

    public function acknowledgeAlert(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $alert = HacosCommandCentreService::acknowledgeAlert($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['alert' => $alert], 'Executive alert updated');
    }
}
