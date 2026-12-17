<?php
/**
 * @file HacosTaskProjectController.php
 * HACOS Phase J — Projects, DAG Tasks & Execution Runs REST Controller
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
use HambakTech\Services\Hacos\HacosTaskProjectService;

class HacosTaskProjectController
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
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'tasks_projects', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        Response::success(HacosTaskProjectService::getOverview($this->db, $ctx, $request), 'Projects & tasks overview loaded');
    }

    public function listProjects(Request $request): void
    {
        $ctx = $this->boot($request);
        Response::success(['projects' => HacosTaskProjectService::listProjects($this->db, $ctx, $request)], 'Projects loaded');
    }

    public function createProject(Request $request): void
    {
        $ctx = $this->boot($request);
        $project = HacosTaskProjectService::createProject($this->db, $ctx, $request->getBody(), $request);
        Response::success(['project' => $project], 'Project created', 201);
    }

    public function listTasks(Request $request): void
    {
        $ctx = $this->boot($request);
        $tasks = HacosTaskProjectService::listTasks($this->db, $ctx, $request, [
            'project_id' => $request->query('project_id', ''),
            'status' => $request->query('status', ''),
        ]);
        Response::success(['tasks' => $tasks], 'Project tasks loaded');
    }

    public function createTask(Request $request): void
    {
        $ctx = $this->boot($request);
        $task = HacosTaskProjectService::createTask($this->db, $ctx, $request->getBody(), $request);
        Response::success(['task' => $task], 'Project task created', 201);
    }

    public function assignTask(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $task = HacosTaskProjectService::assignTask($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['task' => $task], 'Project task assigned');
    }

    public function addDependency(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $dep = HacosTaskProjectService::addDependency($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['dependency' => $dep], 'Task dependency registered', 201);
    }

    public function transitionTask(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $task = HacosTaskProjectService::transitionTaskStatus($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['task' => $task], 'Project task updated');
    }

    public function executeAiRun(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $run = HacosTaskProjectService::executeAiTaskRun($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($run, 'Supervised AI task run executed');
    }

    public function orchestrate(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosTaskProjectService::orchestrateReadyTasks($this->db, $ctx, $request->getBody(), $request);
        Response::success($res, 'Automated task orchestration cycle completed');
    }

    public function addComment(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $comment = HacosTaskProjectService::addComment($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['comment' => $comment], 'Task comment recorded', 201);
    }
}
