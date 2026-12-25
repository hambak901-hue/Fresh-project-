<?php
/**
 * @file HacosKnowledgeController.php
 * HACOS Phase H — Corporate Knowledge Repository REST Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosKnowledgeService;
use HambakTech\Services\Hacos\HacosOpsMemoryService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosKnowledgeController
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
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'knowledge', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        $data = HacosKnowledgeService::getOverview($this->db, $ctx, $request);
        Response::success($data, 'Corporate knowledge repository loaded');
    }

    public function listDocuments(Request $request): void
    {
        $ctx = $this->boot($request);
        $data = HacosKnowledgeService::listDocuments($this->db, $ctx, $request, [
            'status' => $request->query('status', ''),
            'department' => $request->query('department', ''),
            'classification' => $request->query('classification', ''),
            'q' => $request->query('q', ''),
            'limit' => $request->query('limit', 50),
        ]);
        Response::success($data, 'Knowledge documents loaded');
    }

    public function getDocumentDetail(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $detail = HacosKnowledgeService::getDocumentDetail($this->db, $ctx, $id, $request);
        Response::success($detail, 'Knowledge document detail loaded');
    }

    public function createDocument(Request $request): void
    {
        $ctx = $this->boot($request);
        $detail = HacosKnowledgeService::createOrUploadDocument($this->db, $ctx, $request->getBody(), $request);
        Response::success($detail, 'Knowledge document ingested and indexed', 201);
    }

    public function createVersion(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $detail = HacosKnowledgeService::createDocumentVersion($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($detail, 'New knowledge document version indexed', 201);
    }

    public function submitDocument(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $detail = HacosKnowledgeService::submitForApproval($this->db, $ctx, $id, $request);
        Response::success($detail, 'Knowledge document submitted for approval');
    }

    public function publishDocument(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $detail = HacosKnowledgeService::approveAndPublishDocument($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($detail, 'Knowledge document approval processed');
    }

    public function archiveDocument(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $detail = HacosKnowledgeService::archiveDocument($this->db, $ctx, $id, $request);
        Response::success($detail, 'Knowledge document archived');
    }

    public function retrieve(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosKnowledgeService::retrieveKnowledge($this->db, $ctx, $request->getBody(), $request);
        Response::success($res, 'Knowledge retrieval completed');
    }

    public function scanFreshness(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosKnowledgeService::scanConflictsAndStaleness($this->db, $ctx, $request);
        Response::success($res, 'Knowledge freshness & conflict scan completed');
    }

    public function resolveConflict(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosKnowledgeService::resolveConflict($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($res, 'Knowledge conflict updated');
    }

    public function listLearning(Request $request): void
    {
        $ctx = $this->boot($request);
        $rows = HacosKnowledgeService::listLearningLessons($this->db, $ctx, $request, [
            'status' => $request->query('status', ''),
            'department' => $request->query('department', ''),
            'limit' => $request->query('limit', 60),
        ]);
        Response::success(['lessons' => $rows, 'count' => count($rows)], 'Continuous learning lessons loaded');
    }

    public function captureLearning(Request $request): void
    {
        $ctx = $this->boot($request);
        $lesson = HacosKnowledgeService::captureLearningLesson($this->db, $ctx, $request->getBody(), $request);
        Response::success(['lesson' => $lesson], 'Company lesson captured for governance review', 201);
    }

    public function distillLearning(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosKnowledgeService::distillLearningCandidates($this->db, $ctx, $request->getBody(), $request);
        Response::success($res, 'Learning candidate distillation completed');
    }

    public function reviewLearning(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosKnowledgeService::reviewLearningLesson($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($res, 'Learning lesson review processed');
    }

    public function withdrawLearning(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosKnowledgeService::withdrawLearningLesson($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($res, 'Learning lesson withdrawn');
    }

    public function learningFeedback(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $lesson = HacosKnowledgeService::recordLearningFeedback($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['lesson' => $lesson], 'Learning feedback recorded');
    }

    /**
     * Read-only approved knowledge endpoint for public / customer portal help view.
     * Strictly returns only published + customer_approved + public + non-expired articles.
     */
    public function publicPortal(Request $request): void
    {
        HacosFoundationService::ensureInitialized($this->db);
        $res = HacosKnowledgeService::listCustomerApprovedKnowledge($this->db, $request);
        Response::success($res, 'Customer approved knowledge loaded');
    }

    // =========================================================================
    // HOCOS Operational Memory, Runbooks & AI-Independent Workflows
    // =========================================================================

    public function opsMemoryOverview(Request $request): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.read', $this->db, $request);
        Response::success(HacosOpsMemoryService::getOverview($this->db), 'HOCOS operational memory loaded');
    }

    public function opsMemorySearch(Request $request): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.read', $this->db, $request);
        $res = HacosOpsMemoryService::searchTechnicalIndex($this->db, $request->getBody());
        Response::success($res, 'Offline technical knowledge index search completed');
    }

    public function listRunbooks(Request $request): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.read', $this->db, $request);
        $res = HacosOpsMemoryService::listRunbooks($this->db, [
            'department' => $request->query('department', ''),
            'category' => $request->query('category', ''),
            'q' => $request->query('q', ''),
        ]);
        Response::success($res, 'Developer runbooks loaded');
    }

    public function getRunbook(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.read', $this->db, $request);
        $code = trim((string)($params['code'] ?? ''));
        $rb = HacosOpsMemoryService::getRunbookDetail($this->db, $code);
        if (!$rb) {
            Response::notFound('Runbook not found.');
        }
        Response::success(['runbook' => $rb], 'Runbook detail loaded');
    }

    public function listWorkflows(Request $request): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.view', $this->db, $request);
        Response::success(['workflows' => HacosOpsMemoryService::getWorkflowCatalog()], 'Deterministic workflows loaded');
    }

    public function executeWorkflow(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $code = trim((string)($params['code'] ?? ''));
        $body = $request->getBody();
        $inputs = is_array($body['inputs'] ?? null) ? $body['inputs'] : (is_array($body) ? $body : []);
        $mode = (string)($body['mode'] ?? 'AI_INDEPENDENT');
        $res = HacosOpsMemoryService::executeWorkflow($this->db, $ctx, $code, $inputs, $mode, $request);
        Response::success($res, 'Deterministic workflow executed');
    }

    public function workflowExecutions(Request $request): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.view', $this->db, $request);
        HacosOpsMemoryService::ensureSchema($this->db);
        $limit = max(1, min(100, (int)$request->query('limit', 30)));
        $rows = $this->db->fetchAll(
            'SELECT id, workflow_code, workflow_title, execution_mode, actor_name, department_code, status, ai_provider_called, external_paid_api_called, exit_summary, duration_ms, created_at
             FROM hacos_workflow_executions ORDER BY created_at DESC LIMIT ' . $limit
        );
        Response::success(['executions' => $rows, 'count' => count($rows)], 'Workflow execution log loaded');
    }

    public function opsMemoryStalenessScan(Request $request): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.read', $this->db, $request);
        Response::success(HacosOpsMemoryService::scanKnowledgeStaleness($this->db), 'Knowledge staleness scan completed');
    }

    public function opsMemorySync(Request $request): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.approve', $this->db, $request);
        $actorId = (string)($ctx['user_id'] ?? $ctx['actor_id'] ?? '');
        Response::success(HacosOpsMemoryService::syncAuthoritativeKnowledge($this->db, $actorId ?: null), 'Authoritative HOCOS knowledge & runbooks synced');
    }
}
