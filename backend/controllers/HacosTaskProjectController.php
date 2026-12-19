<?php
/**
 * @file HacosTaskProjectController.php
 * HACOS Phase J — Projects, Milestones, DAG Tasks, Evidence & Execution Runs REST Controller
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
        $filters = [
            'q' => $request->query('q', ''),
            'department_code' => $request->query('department_code', ''),
            'status' => $request->query('status', ''),
            'priority' => $request->query('priority', ''),
            'project_id' => $request->query('project_id', ''),
            'include_archived' => in_array(strtolower((string)$request->query('include_archived', '')), ['1', 'true', 'yes'], true),
        ];
        Response::success(HacosTaskProjectService::getOverview($this->db, $ctx, $request, $filters), 'Projects & tasks overview loaded');
    }

    public function listProjects(Request $request): void
    {
        $ctx = $this->boot($request);
        $filters = [
            'department_code' => $request->query('department_code', ''),
            'status' => $request->query('status', ''),
            'q' => $request->query('q', ''),
            'include_archived' => in_array(strtolower((string)$request->query('include_archived', '')), ['1', 'true', 'yes'], true),
        ];
        Response::success(['projects' => HacosTaskProjectService::listProjects($this->db, $ctx, $request, $filters)], 'Projects loaded');
    }

    public function getProject(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        Response::success(HacosTaskProjectService::getProjectDetail($this->db, $ctx, $id, $request), 'Project details loaded');
    }

    public function createProject(Request $request): void
    {
        $ctx = $this->boot($request);
        $project = HacosTaskProjectService::createProject($this->db, $ctx, $request->getBody(), $request);
        Response::success(['project' => $project], 'Project created', 201);
    }

    public function updateProject(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $project = HacosTaskProjectService::updateProject($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['project' => $project], 'Project updated');
    }

    public function archiveProject(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $project = HacosTaskProjectService::archiveProject($this->db, $ctx, $id, $request);
        Response::success(['project' => $project], 'Project archived');
    }

    public function closeProject(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $project = HacosTaskProjectService::closeProject($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['project' => $project], 'Project closed and completed');
    }

    public function addProjectMilestone(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $ms = HacosTaskProjectService::addProjectMilestone($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['milestone' => $ms], 'Project milestone created', 201);
    }

    public function updateProjectMilestone(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $ms = HacosTaskProjectService::updateProjectMilestone($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['milestone' => $ms], 'Project milestone updated');
    }

    public function deleteProjectMilestone(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        Response::success(HacosTaskProjectService::deleteProjectMilestone($this->db, $ctx, $id, $request), 'Project milestone deleted');
    }

    public function addProjectDependency(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $dep = HacosTaskProjectService::addProjectDependency($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['dependency' => $dep], 'Project dependency registered', 201);
    }

    public function removeProjectDependency(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        Response::success(HacosTaskProjectService::removeProjectDependency($this->db, $ctx, $id, $request), 'Project dependency removed');
    }

    public function listTasks(Request $request): void
    {
        $ctx = $this->boot($request);
        $tasks = HacosTaskProjectService::listTasks($this->db, $ctx, $request, [
            'project_id' => $request->query('project_id', ''),
            'department_code' => $request->query('department_code', ''),
            'status' => $request->query('status', ''),
            'priority' => $request->query('priority', ''),
            'q' => $request->query('q', ''),
            'include_archived' => in_array(strtolower((string)$request->query('include_archived', '')), ['1', 'true', 'yes'], true),
        ]);
        Response::success(['tasks' => $tasks], 'Project tasks loaded');
    }

    public function getTask(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        Response::success(HacosTaskProjectService::getTaskDetail($this->db, $ctx, $id, $request), 'Task details loaded');
    }

    public function createTask(Request $request): void
    {
        $ctx = $this->boot($request);
        $task = HacosTaskProjectService::createTask($this->db, $ctx, $request->getBody(), $request);
        Response::success(['task' => $task], 'Project task created', 201);
    }

    public function updateTask(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $task = HacosTaskProjectService::updateTask($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['task' => $task], 'Project task updated');
    }

    public function archiveTask(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $task = HacosTaskProjectService::archiveTask($this->db, $ctx, $id, $request);
        Response::success(['task' => $task], 'Project task archived');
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

    public function removeDependency(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $depId = trim((string)($params['depId'] ?? ''));
        Response::success(HacosTaskProjectService::removeDependency($this->db, $ctx, $id, $depId, $request), 'Task dependency removed');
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

    public function listComments(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        Response::success(['comments' => HacosTaskProjectService::listComments($this->db, $ctx, $id, $request)], 'Task comments loaded');
    }

    public function addComment(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $comment = HacosTaskProjectService::addComment($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['comment' => $comment], 'Task comment recorded', 201);
    }

    public function listAttachments(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        Response::success(['attachments' => HacosTaskProjectService::listAttachments($this->db, $ctx, $id, $request)], 'Task attachments loaded');
    }

    public function addAttachment(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $att = HacosTaskProjectService::addAttachment($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['attachment' => $att], 'Task attachment recorded', 201);
    }

    public function deleteAttachment(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $attId = trim((string)($params['attId'] ?? ''));
        Response::success(HacosTaskProjectService::deleteAttachment($this->db, $ctx, $id, $attId, $request), 'Task attachment deleted');
    }
}
