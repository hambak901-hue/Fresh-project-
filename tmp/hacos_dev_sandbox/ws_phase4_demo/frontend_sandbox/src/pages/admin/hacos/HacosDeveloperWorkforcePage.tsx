/**
 * @file src/pages/admin/hacos/HacosDeveloperWorkforcePage.tsx
 * Phase O — Software Development Department & Engineering Governance Console:
 * 12 Engineering Roles, Grounded Codebase Intelligence & Query Engine,
 * 10-Category Engineering Tasks & Defects (linked to Phase J Projects),
 * 10-Stage Change Requests with Anti-Self-Review & Mandatory Test Gates,
 * 10-Category Test Runs, Tier 4 Release Approvals, Escalations & Quality Audit.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Bug,
  CheckCircle2,
  ClipboardCheck,
  Code2,
  Cpu,
  FileDiff,
  FileSearch,
  FlaskConical,
  GitBranch,
  GitPullRequest,
  Layers,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Users,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosDevChangeRequest,
  HacosDevIntelligenceQueryResponse,
  HacosDeveloperOverviewResponse,
  HacosDeveloperSourceSearchResponse,
  HacosDeveloperTask,
  HacosProject,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosDeveloperWorkforcePageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

type DevTab =
  | 'overview'
  | 'tasks'
  | 'changes'
  | 'tests'
  | 'intelligence'
  | 'roles'
  | 'escalations'
  | 'audit';

const DEFAULT_TASK_CATEGORIES = [
  'development_request',
  'bug_report',
  'feature_request',
  'technical_investigation',
  'architecture_change',
  'refactoring',
  'security_remediation',
  'testing_assignment',
  'release_preparation',
  'documentation_task',
];

const DEFAULT_TEST_CATEGORIES = [
  'unit',
  'integration',
  'api',
  'migration',
  'regression',
  'build_typecheck',
  'security',
  'dependency',
  'browser',
  'release_acceptance',
];

const DEFAULT_CHANGE_STAGES = [
  'request',
  'analysis',
  'plan',
  'approval',
  'implementation',
  'automated_tests',
  'code_review',
  'security_review',
  'staging_validation',
  'release_approval',
  'released',
];

export function HacosDeveloperWorkforcePage({
  actor,
  capabilities,
  refreshSignal,
}: HacosDeveloperWorkforcePageProps) {
  const [activeTab, setActiveTab] = useState<DevTab>('overview');
  const [data, setData] = useState<HacosDeveloperOverviewResponse | null>(null);
  const [projects, setProjects] = useState<HacosProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Codebase Intelligence & Source Search state
  const [intelQuestion, setIntelQuestion] = useState('');
  const [intelAnswer, setIntelAnswer] = useState<HacosDevIntelligenceQueryResponse | null>(null);
  const [queryingIntel, setQueryingIntel] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchRoot, setSearchRoot] = useState('');
  const [searchRes, setSearchRes] = useState<HacosDeveloperSourceSearchResponse | null>(null);
  const [searching, setSearching] = useState(false);

  // Task workflow state
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [taskCategoryFilter, setTaskCategoryFilter] = useState<string>('all');
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskObjective, setTaskObjective] = useState('');
  const [taskCategory, setTaskCategory] = useState('development_request');
  const [taskPriority, setTaskPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [taskProjectId, setTaskProjectId] = useState('');
  const [taskDefectSeverity, setTaskDefectSeverity] = useState<'none' | 'low' | 'medium' | 'high' | 'critical'>('none');
  const [taskReproSteps, setTaskReproSteps] = useState('');
  const [taskArea, setTaskArea] = useState('platform');
  const [taskEnv, setTaskEnv] = useState<'local' | 'staging' | 'production_plan_only'>('staging');
  const [taskRisk, setTaskRisk] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [taskFilesRaw, setTaskFilesRaw] = useState('');
  const [stepNote, setStepNote] = useState('');
  const [submittingTask, setSubmittingTask] = useState(false);

  // Change Request & Review state
  const [selectedCrId, setSelectedCrId] = useState<string | null>(null);
  const [showCrForm, setShowCrForm] = useState(false);
  const [crTitle, setCrTitle] = useState('');
  const [crSummary, setCrSummary] = useState('');
  const [crBranch, setCrBranch] = useState('');
  const [crBaseBranch, setCrBaseBranch] = useState('staging');
  const [crTaskId, setCrTaskId] = useState('');
  const [crEnv, setCrEnv] = useState<'local' | 'staging' | 'production_plan_only'>('staging');
  const [crFilesRaw, setCrFilesRaw] = useState('');
  const [crDiffPatch, setCrDiffPatch] = useState('');
  const [crRollbackPlan, setCrRollbackPlan] = useState('');
  const [crTargetStage, setCrTargetStage] = useState('analysis');
  const [crTransitionNote, setCrTransitionNote] = useState('');
  const [reviewType, setReviewType] = useState<'code_review' | 'security_review'>('code_review');
  const [reviewDecision, setReviewDecision] = useState<'approved' | 'changes_requested' | 'rejected'>('approved');
  const [reviewComments, setReviewComments] = useState('');
  const [submittingCr, setSubmittingCr] = useState(false);

  // Test Runs state
  const [showTestForm, setShowTestForm] = useState(false);
  const [testCrId, setTestCrId] = useState('');
  const [testCategory, setTestCategory] = useState('unit');
  const [testSuiteName, setTestSuiteName] = useState('');
  const [testCommand, setTestCommand] = useState('');
  const [testEnv, setTestEnv] = useState<'local' | 'ci' | 'staging'>('local');
  const [testMandatory, setTestMandatory] = useState(true);
  const [testStatus, setTestStatus] = useState<'passed' | 'failed' | 'blocked' | 'skipped'>('passed');
  const [testPassedCount, setTestPassedCount] = useState('1');
  const [testFailedCount, setTestFailedCount] = useState('0');
  const [testEvidence, setTestEvidence] = useState('');
  const [submittingTest, setSubmittingTest] = useState(false);

  // Role & Repo state
  const [editingRoleCode, setEditingRoleCode] = useState<string | null>(null);
  const [roleUserInput, setRoleUserInput] = useState('');
  const [repoSlugInput, setRepoSlugInput] = useState('hambak901-hue/Fresh-project-');
  const [repoStagingBranch, setRepoStagingBranch] = useState('staging');
  const [repoProdBranch, setRepoProdBranch] = useState('main');
  const [savingRoleOrRepo, setSavingRoleOrRepo] = useState(false);

  // Escalations state
  const [showEscForm, setShowEscForm] = useState(false);
  const [escTitle, setEscTitle] = useState('');
  const [escSummary, setEscSummary] = useState('');
  const [escSeverity, setEscSeverity] = useState<'low' | 'medium' | 'high' | 'critical'>('high');
  const [escCategory, setEscCategory] = useState('security_risk');
  const [escRecommended, setEscRecommended] = useState('');
  const [submittingEsc, setSubmittingEsc] = useState(false);

  // Audit state
  const [runningAudit, setRunningAudit] = useState(false);

  const canAudit = Boolean(capabilities.can_audit_developer || hasHacosPermission(actor, 'hacos.developer.audit'));
  const canExecute = Boolean(capabilities.can_execute_developer || hasHacosPermission(actor, 'hacos.developer.execute'));
  const canEscalate = Boolean(capabilities.can_escalate_developer || hasHacosPermission(actor, 'hacos.developer.escalate'));
  const canReview = Boolean(capabilities.can_review_developer || hasHacosPermission(actor, 'hacos.developer.review'));
  const canRelease = Boolean(capabilities.can_release_developer || hasHacosPermission(actor, 'hacos.developer.release'));

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, projRes] = await Promise.all([
        hacosApi.getDeveloperOverview(),
        hacosApi.getProjectsOverview().catch(() => null),
      ]);
      setData(res);
      if (projRes?.projects) setProjects(projRes.projects);
      if (res.tasks.length > 0 && !selectedTaskId) {
        setSelectedTaskId(res.tasks[0].id);
      }
      if (res.change_requests && res.change_requests.length > 0 && !selectedCrId) {
        setSelectedCrId(res.change_requests[0].id);
      }
      if (res.repositories && res.repositories.length > 0) {
        setRepoSlugInput(res.repositories[0].repo_slug);
        setRepoStagingBranch(res.repositories[0].staging_branch);
        setRepoProdBranch(res.repositories[0].production_branch);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load Software Development Department workspace.');
    } finally {
      setLoading(false);
    }
  }, [selectedTaskId, selectedCrId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const handleSourceSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSearching(true);
    try {
      const res = await hacosApi.searchDeveloperSource(searchQuery, searchRoot);
      setSearchRes(res);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Source search failed.' });
    } finally {
      setSearching(false);
    }
  };

  const handleIntelQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!intelQuestion.trim() || queryingIntel) return;
    setQueryingIntel(true);
    setFeedback(null);
    try {
      const res = await hacosApi.queryDeveloperIntelligence(intelQuestion.trim());
      setIntelAnswer(res);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Codebase intelligence query blocked or failed.' });
    } finally {
      setQueryingIntel(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'intelligence' && !searchRes && !searching) {
      handleSourceSearch();
    }
  }, [activeTab]);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canExecute || submittingTask) return;
    setSubmittingTask(true);
    setFeedback(null);
    try {
      const affected = taskFilesRaw.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
      const res = await hacosApi.createDeveloperTask({
        title: taskTitle.trim(),
        objective: taskObjective.trim(),
        task_category: taskCategory,
        priority: taskPriority,
        project_id: taskProjectId || undefined,
        defect_severity: taskCategory === 'bug_report' ? taskDefectSeverity : 'none',
        reproduction_steps: taskCategory === 'bug_report' ? taskReproSteps.trim() || undefined : undefined,
        target_area: taskArea.trim() || 'platform',
        target_environment: taskEnv,
        risk_level: taskRisk,
        affected_files: affected,
      });
      setFeedback({
        type: 'success',
        text: `Created ${res.task.task_category || 'engineering'} task ${res.task.task_code}${res.task.project_task_code ? ` (linked to Phase J ${res.task.project_task_code})` : ''}.`,
      });
      setTaskTitle('');
      setTaskObjective('');
      setTaskFilesRaw('');
      setTaskReproSteps('');
      setShowTaskForm(false);
      setSelectedTaskId(res.task.id);
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to create engineering task.' });
    } finally {
      setSubmittingTask(false);
    }
  };

  const handleStepAction = async (
    task: HacosDeveloperTask,
    step: number,
    stepStatus: 'done' | 'blocked' | 'in_progress'
  ) => {
    if (!canExecute || submittingTask) return;
    setSubmittingTask(true);
    setFeedback(null);
    try {
      await hacosApi.advanceDeveloperTaskStep(task.id, {
        step,
        step_status: stepStatus,
        notes: stepNote.trim() || undefined,
      });
      setStepNote('');
      setFeedback({ type: 'success', text: `${task.task_code} Step ${step} updated to ${stepStatus}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to update workflow step.' });
    } finally {
      setSubmittingTask(false);
    }
  };

  const handleCreateCr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canExecute || submittingCr) return;
    setSubmittingCr(true);
    setFeedback(null);
    try {
      const files = crFilesRaw.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
      const res = await hacosApi.createDeveloperChangeRequest({
        title: crTitle.trim(),
        summary: crSummary.trim(),
        branch_name: crBranch.trim(),
        base_branch: crBaseBranch.trim() || 'staging',
        target_environment: crEnv,
        developer_task_id: crTaskId || undefined,
        affected_files: files,
        diff_patch: crDiffPatch.trim() || undefined,
        rollback_plan: crRollbackPlan.trim(),
      });
      setFeedback({ type: 'success', text: `Change Request ${res.change_request.cr_code} initialized on branch ${res.change_request.branch_name}.` });
      setCrTitle('');
      setCrSummary('');
      setCrBranch('');
      setCrFilesRaw('');
      setCrDiffPatch('');
      setCrRollbackPlan('');
      setShowCrForm(false);
      setSelectedCrId(res.change_request.id);
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Change request creation rejected.' });
    } finally {
      setSubmittingCr(false);
    }
  };

  const handleTransitionCr = async (cr: HacosDevChangeRequest) => {
    if (submittingCr) return;
    setSubmittingCr(true);
    setFeedback(null);
    try {
      const res = await hacosApi.transitionDeveloperChangeRequest(cr.id, {
        target_stage: crTargetStage,
        notes: crTransitionNote.trim() || undefined,
        release_approval_id: crTargetStage === 'released' ? cr.release_approval_id || undefined : undefined,
      });
      setCrTransitionNote('');
      setFeedback({ type: 'success', text: `${res.change_request.cr_code} transitioned to '${res.change_request.current_stage}'.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Change request transition blocked.' });
    } finally {
      setSubmittingCr(false);
    }
  };

  const handleSubmitReview = async (cr: HacosDevChangeRequest, e: React.FormEvent) => {
    e.preventDefault();
    if (!canReview || submittingCr) return;
    setSubmittingCr(true);
    setFeedback(null);
    try {
      const res = await hacosApi.submitDeveloperChangeReview(cr.id, {
        review_type: reviewType,
        decision: reviewDecision,
        comments: reviewComments.trim(),
      });
      setReviewComments('');
      setFeedback({ type: 'success', text: `Recorded human ${reviewType.replace('_', ' ')} (${reviewDecision}) for ${res.change_request.cr_code}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Review submission blocked.' });
    } finally {
      setSubmittingCr(false);
    }
  };

  const handleRequestReleaseApproval = async (cr: HacosDevChangeRequest) => {
    if (!canRelease || submittingCr) return;
    setSubmittingCr(true);
    setFeedback(null);
    try {
      const res = await hacosApi.requestDeveloperReleaseApproval(cr.id);
      const code = (res.approval as any)?.approval_code || (res.approval as any)?.id || 'Tier 4';
      setFeedback({ type: 'success', text: `Tier 4 release approval (${code}) queued for CEO authorization.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Release approval request blocked.' });
    } finally {
      setSubmittingCr(false);
    }
  };

  const handleRecordTestRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canExecute || submittingTest) return;
    setSubmittingTest(true);
    setFeedback(null);
    try {
      const res = await hacosApi.recordDeveloperTestRun({
        change_request_id: testCrId || undefined,
        test_category: testCategory,
        test_suite_name: testSuiteName.trim(),
        command_or_scope: testCommand.trim(),
        environment: testEnv,
        is_mandatory: testMandatory,
        status: testStatus,
        passed_count: Number(testPassedCount || 0),
        failed_count: Number(testFailedCount || 0),
        evidence_summary: testEvidence.trim(),
      });
      setFeedback({
        type: res.test_run.status === 'passed' ? 'success' : 'error',
        text: `Recorded ${res.test_run.run_code} (${res.test_run.test_category}: ${res.test_run.status}).`,
      });
      setTestSuiteName('');
      setTestCommand('');
      setTestEvidence('');
      setShowTestForm(false);
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to record test run.' });
    } finally {
      setSubmittingTest(false);
    }
  };

  const handleAssignRole = async (roleCode: string) => {
    if (!canExecute || savingRoleOrRepo) return;
    setSavingRoleOrRepo(true);
    setFeedback(null);
    try {
      await hacosApi.updateDeveloperRole(roleCode, {
        assigned_user_id: roleUserInput.trim() || null,
      });
      setEditingRoleCode(null);
      setRoleUserInput('');
      setFeedback({ type: 'success', text: `Updated assignment for ${roleCode}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Role assignment update rejected.' });
    } finally {
      setSavingRoleOrRepo(false);
    }
  };

  const handleSaveRepository = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canExecute || savingRoleOrRepo) return;
    setSavingRoleOrRepo(true);
    setFeedback(null);
    try {
      await hacosApi.saveDeveloperRepository({
        repo_slug: repoSlugInput.trim(),
        staging_branch: repoStagingBranch.trim(),
        production_branch: repoProdBranch.trim(),
      });
      setFeedback({ type: 'success', text: `Saved protected repository configuration for ${repoSlugInput.trim()}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to save repository configuration.' });
    } finally {
      setSavingRoleOrRepo(false);
    }
  };

  const handleCreateEscalation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEscalate || submittingEsc) return;
    setSubmittingEsc(true);
    setFeedback(null);
    try {
      await hacosApi.createDeveloperEscalation({
        title: escTitle.trim(),
        summary: escSummary.trim(),
        severity: escSeverity,
        category: escCategory,
        task_id: selectedTaskId || undefined,
        recommended_action: escRecommended.trim() || undefined,
      });
      setEscTitle('');
      setEscSummary('');
      setEscRecommended('');
      setShowEscForm(false);
      setFeedback({ type: 'success', text: 'Technical escalation logged and routed to Super Admin.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to submit escalation.' });
    } finally {
      setSubmittingEsc(false);
    }
  };

  const handleEscalationDecision = async (escId: string, status: 'acknowledged' | 'resolved' | 'rejected') => {
    setFeedback(null);
    try {
      await hacosApi.updateDeveloperEscalation(escId, { status });
      setFeedback({ type: 'success', text: `Escalation marked ${status}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Escalation update rejected.' });
    }
  };

  const handleRunAudit = async () => {
    if (!canAudit || runningAudit) return;
    setRunningAudit(true);
    setFeedback(null);
    try {
      const res = await hacosApi.runDeveloperAudit();
      setFeedback({
        type: 'success',
        text: `Quality audit completed: ${res.snapshot.total_files_scanned} files scanned, ${res.snapshot.secrets_excluded_count} sensitive artifacts excluded (${res.snapshot.coverage_score}% score).`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to execute knowledge quality audit.' });
    } finally {
      setRunningAudit(false);
    }
  };

  if (loading) {
    return <HacosLoadingState label="Indexing Phase O Software Development Department & engineering gates..." />;
  }

  if (error || !data) {
    return <HacosErrorState message={error || 'Software Development Department unavailable.'} onRetry={loadOverview} />;
  }

  const sys = data.system_knowledge;
  const proj = data.project_knowledge;
  const envData = data.environments;
  const roles = data.roles || [];
  const repositories = data.repositories || [];
  const changeRequests = data.change_requests || [];
  const testRuns = data.test_runs || [];
  const intel = data.codebase_intelligence;
  const metrics = data.dashboard_metrics;
  const taskCategories = data.task_categories || DEFAULT_TASK_CATEGORIES;
  const testCategories = data.test_categories || DEFAULT_TEST_CATEGORIES;
  const changeStages = data.change_stages || DEFAULT_CHANGE_STAGES;

  const filteredTasks =
    taskCategoryFilter === 'all'
      ? data.tasks
      : data.tasks.filter(t => (t.task_category || 'development_request') === taskCategoryFilter);
  const selectedTask = filteredTasks.find(t => t.id === selectedTaskId) || filteredTasks[0] || null;
  const selectedCr = changeRequests.find(c => c.id === selectedCrId) || changeRequests[0] || null;
  const latestAudit = data.audit_snapshots[0] || null;

  const tabs: Array<{ id: DevTab; label: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'overview', label: 'Dept Overview', icon: Layers },
    { id: 'tasks', label: `Tasks & Defects (${data.tasks.length})`, icon: Bug },
    { id: 'changes', label: `Change Requests (${changeRequests.length})`, icon: GitPullRequest },
    { id: 'tests', label: `Test Runs (${testRuns.length})`, icon: FlaskConical },
    { id: 'intelligence', label: 'Codebase Intel', icon: FileSearch },
    { id: 'roles', label: `12 Roles & Repos`, icon: Users },
    { id: 'escalations', label: `Escalations (${data.escalations.filter(e => e.status === 'open').length})`, icon: ShieldAlert },
    { id: 'audit', label: 'Quality Audit', icon: ClipboardCheck },
  ];

  return (
    <div className="space-y-5">
      {feedback && (
        <div
          role="status"
          className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="font-mono text-[10px] underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Top Engineering Department Telemetry Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Open Tasks / Defects</div>
          <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">
            {metrics?.open_tasks ?? 0} <span className="text-xs font-normal text-amber-600">({metrics?.open_defects ?? 0} bugs)</span>
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Pending Reviews</div>
          <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">
            {metrics?.pending_code_reviews ?? 0} <span className="text-xs font-normal text-slate-500">code / {metrics?.pending_security_reviews ?? 0} sec</span>
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Mandatory Test Gate</div>
          <div className={`mt-1 text-xl font-bold tabular-nums ${(metrics?.failing_mandatory_tests ?? 0) > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
            {metrics?.failing_mandatory_tests ?? 0} failing
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Release Ready CRs</div>
          <div className="mt-1 text-xl font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
            {metrics?.release_ready_count ?? 0}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Indexed Safe Files</div>
          <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">
            {proj.indexed_files_total} <span className="text-[11px] font-normal text-emerald-600">(-{proj.excluded_sensitive_files_count} sec)</span>
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Last Audit Score</div>
          <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">
            {latestAudit ? `${latestAudit.coverage_score}%` : 'Not Run'}
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-1.5">
        {tabs.map(t => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                active
                  ? 'bg-slate-900 dark:bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: DEPARTMENT OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 flex flex-wrap items-start gap-3 text-xs">
            <Lock className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold text-amber-900 dark:text-amber-200">Phase O Engineering Safety & Execution Boundaries</div>
              <p className="text-amber-800 dark:text-amber-300">
                Production (<span className="font-mono">hambaktech.com.ng</span>) stays locked behind Tier 4 CEO approval. AI employees cannot approve code reviews, security reviews, or production releases, cannot touch secret/env files, and cannot bypass failing mandatory tests.
              </p>
            </div>
          </div>

          <HacosDataPanel
            title="Authoritative Platform Stack & Domain Architecture"
            description={proj.truthfulness_rule}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 mb-5">
              {Object.entries(sys.architecture_stack).map(([k, val]) => (
                <div key={k} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
                  <div className="text-[10px] font-mono uppercase text-slate-500">{k.replace(/_/g, ' ')}</div>
                  <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100">{val}</div>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-500 uppercase">
                    <th className="py-2 pr-4">Platform Domain</th>
                    <th className="py-2 pr-4">Authoritative Components</th>
                    <th className="py-2 pr-4">Key Tables</th>
                    <th className="py-2">Security Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {sys.domains.map(dom => (
                    <tr key={dom.domain}>
                      <td className="py-2.5 pr-4 font-semibold text-slate-900 dark:text-white align-top">{dom.domain}</td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-600 dark:text-slate-300 align-top">{dom.stack}</td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-indigo-600 dark:text-indigo-400 align-top">
                        {dom.key_tables.join(', ')}
                      </td>
                      <td className="py-2.5 text-slate-600 dark:text-slate-300 align-top">{dom.security_controls}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </HacosDataPanel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <HacosDataPanel
              title="SQL Migrations & Rollback Parity"
              description={`${proj.migrations_inventory.length} upgrade migration(s) verified on disk`}
            >
              {proj.migrations_inventory.length === 0 ? (
                <p className="text-xs text-slate-500">No migration files detected in current runtime.</p>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {proj.migrations_inventory.map(m => (
                    <div key={m.migration_key} className="py-2 flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate">{m.upgrade_file}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold shrink-0 ${
                          m.has_rollback
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {m.has_rollback ? 'Rollback Paired' : 'No Rollback'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </HacosDataPanel>

            <HacosDataPanel
              title="Live Database Table Inventory"
              description={`${sys.database_tables.length} tables currently active in schema`}
            >
              <div className="max-h-72 overflow-y-auto overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono text-slate-500 uppercase">
                      <th className="py-1.5 pr-3">Table</th>
                      <th className="py-1.5 pr-3">Engine</th>
                      <th className="py-1.5 text-right">Approx Rows</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {sys.database_tables.map(t => (
                      <tr key={t.table}>
                        <td className="py-1.5 pr-3 font-mono text-[11px] text-slate-800 dark:text-slate-200">{t.table}</td>
                        <td className="py-1.5 pr-3 font-mono text-[10px] text-slate-500">{t.engine}</td>
                        <td className="py-1.5 text-right font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-300">
                          {t.approx_rows.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </HacosDataPanel>
          </div>
        </div>
      )}

      {/* TAB 2: TASKS & DEFECTS (10 CATEGORIES + PHASE J LINKAGE) */}
      {activeTab === 'tasks' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Engineering Tasks, Bug Reports & 16-Step Execution</h3>
              <p className="text-xs text-slate-500">Supports all 10 engineering task categories with Phase J project task synchronization.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by task category"
                value={taskCategoryFilter}
                onChange={e => setTaskCategoryFilter(e.target.value)}
                className="px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-xs"
              >
                <option value="all">All 10 Categories</option>
                {taskCategories.map(cat => (
                  <option key={cat} value={cat}>{cat.replace(/_/g, ' ')}</option>
                ))}
              </select>
              {canExecute && (
                <button
                  type="button"
                  onClick={() => setShowTaskForm(v => !v)}
                  className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showTaskForm ? 'Close Form' : 'New Engineering Task'}</span>
                </button>
              )}
            </div>
          </div>

          {showTaskForm && canExecute && (
            <HacosDataPanel title="Initialize Engineering Task or Bug Report">
              <form onSubmit={handleCreateTask} className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Task Title</label>
                  <input
                    type="text"
                    required
                    value={taskTitle}
                    onChange={e => setTaskTitle(e.target.value)}
                    placeholder="e.g. Fix NECO batch fee rounding or add Phase P telemetry endpoint"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Task Category</label>
                  <select
                    value={taskCategory}
                    onChange={e => setTaskCategory(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    {taskCategories.map(cat => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Priority</label>
                    <select
                      value={taskPriority}
                      onChange={e => setTaskPriority(e.target.value as any)}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      <option value="low">low</option>
                      <option value="medium">medium</option>
                      <option value="high">high</option>
                      <option value="critical">critical</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Link Phase J Project</label>
                    <select
                      value={taskProjectId}
                      onChange={e => setTaskProjectId(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      <option value="">None (standalone)</option>
                      {projects.map(p => (
                        <option key={p.id} value={p.id}>{p.project_code} — {p.title}</option>
                      ))}
                    </select>
                  </div>
                </div>
                {taskCategory === 'bug_report' && (
                  <>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Defect Severity</label>
                      <select
                        value={taskDefectSeverity}
                        onChange={e => setTaskDefectSeverity(e.target.value as any)}
                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      >
                        <option value="low">low</option>
                        <option value="medium">medium</option>
                        <option value="high">high</option>
                        <option value="critical">critical</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Reproduction Steps</label>
                      <input
                        type="text"
                        value={taskReproSteps}
                        onChange={e => setTaskReproSteps(e.target.value)}
                        placeholder="Steps to reproduce the defect..."
                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                  </>
                )}
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Engineering Objective</label>
                  <textarea
                    required
                    rows={2}
                    value={taskObjective}
                    onChange={e => setTaskObjective(e.target.value)}
                    placeholder="Describe scope, verification targets, and isolation constraints..."
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Target Module / Area</label>
                  <input
                    type="text"
                    value={taskArea}
                    onChange={e => setTaskArea(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Environment</label>
                    <select
                      value={taskEnv}
                      onChange={e => setTaskEnv(e.target.value as any)}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      <option value="staging">staging</option>
                      <option value="local">local</option>
                      <option value="production_plan_only">production_plan_only</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Risk Level</label>
                    <select
                      value={taskRisk}
                      onChange={e => setTaskRisk(e.target.value as any)}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      <option value="low">low</option>
                      <option value="medium">medium</option>
                      <option value="high">high</option>
                      <option value="critical">critical</option>
                    </select>
                  </div>
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Affected Files (comma or newline separated)</label>
                  <input
                    type="text"
                    value={taskFilesRaw}
                    onChange={e => setTaskFilesRaw(e.target.value)}
                    placeholder="backend/controllers/AuthController.php, src/components/public/AuthModal.tsx"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono"
                  />
                </div>
                <div className="md:col-span-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={submittingTask}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold rounded-lg"
                  >
                    {submittingTask ? 'Initializing...' : 'Create Engineering Task'}
                  </button>
                </div>
              </form>
            </HacosDataPanel>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <HacosDataPanel title="Tracked Tasks & Defects">
              {filteredTasks.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No engineering tasks match the current filter.</p>
              ) : (
                <div className="space-y-2 max-h-[540px] overflow-y-auto">
                  {filteredTasks.map(t => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTaskId(t.id)}
                      className={`w-full text-left p-3 rounded-xl border transition ${
                        selectedTask?.id === t.id
                          ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-500/10'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="font-bold text-indigo-700 dark:text-indigo-400">{t.task_code}</span>
                        <span className="uppercase text-slate-500">Step {t.current_step}/16 &bull; {t.status}</span>
                      </div>
                      <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-white line-clamp-1">{t.title}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-500">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">{t.task_category || 'development_request'}</span>
                        {t.project_task_code && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">
                            Phase J: {t.project_task_code}
                          </span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </HacosDataPanel>

            <div className="lg:col-span-2">
              <HacosDataPanel
                title={selectedTask ? `${selectedTask.task_code}: ${selectedTask.title}` : 'Select a Task'}
                description={selectedTask ? selectedTask.objective : 'Select or create an engineering task to inspect the 16-step sequence.'}
              >
                {selectedTask ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">Category: {selectedTask.task_category || 'development_request'}</span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">Priority: {selectedTask.priority || selectedTask.risk_level}</span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">Env: {selectedTask.target_environment}</span>
                      {selectedTask.project_task_code && (
                        <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">
                          Linked Phase J Task: {selectedTask.project_task_code}
                        </span>
                      )}
                    </div>
                    {selectedTask.reproduction_steps && (
                      <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs">
                        <span className="font-semibold">Reproduction Steps:</span> {selectedTask.reproduction_steps}
                      </div>
                    )}
                    {canExecute && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={stepNote}
                          onChange={e => setStepNote(e.target.value)}
                          placeholder="Optional verification evidence / note before advancing a step..."
                          className="flex-1 min-w-[200px] px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-xs"
                        />
                      </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {selectedTask.step_states.map(st => {
                        const done = st.status === 'done';
                        const blocked = st.status === 'blocked';
                        const active = st.status === 'in_progress';
                        return (
                          <div
                            key={st.step}
                            className={`p-3 rounded-xl border text-xs ${
                              done
                                ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-500/5'
                                : blocked
                                  ? 'border-red-200 dark:border-red-500/30 bg-red-50/40 dark:bg-red-500/5'
                                  : active
                                    ? 'border-indigo-300 dark:border-indigo-500/40 bg-indigo-50/40 dark:bg-indigo-500/10'
                                    : 'border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[10px] font-bold uppercase text-slate-500">
                                Step {st.step} &bull; {st.phase}
                              </span>
                              <span className="font-mono text-[10px] uppercase font-semibold">{st.status}</span>
                            </div>
                            <div className="mt-1 font-semibold text-slate-900 dark:text-white">{st.title}</div>
                            {st.notes && <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">{st.notes}</div>}
                            {canExecute && !done && (
                              <div className="mt-2 flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={submittingTask}
                                  onClick={() => handleStepAction(selectedTask, st.step, 'done')}
                                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[10px] font-semibold rounded"
                                >
                                  Complete Step
                                </button>
                                {!blocked && (
                                  <button
                                    type="button"
                                    disabled={submittingTask}
                                    onClick={() => handleStepAction(selectedTask, st.step, 'blocked')}
                                    className="px-2.5 py-1 bg-slate-200 dark:bg-slate-800 hover:bg-red-600 hover:text-white text-[10px] font-semibold rounded transition"
                                  >
                                    Flag Blocked
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 py-4">No active engineering task selected.</p>
                )}
              </HacosDataPanel>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CHANGE REQUESTS, DIFFS, HUMAN REVIEWS & RELEASE GATES */}
      {activeTab === 'changes' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Change Requests, Diffs, Code/Security Reviews & Tier 4 Release Gate</h3>
              <p className="text-xs text-slate-500">Protected branches (`main`/`production`) reject direct proposals. Releases require passing mandatory tests, non-self human Code & Security approvals, and Tier 4 CEO sign-off.</p>
            </div>
            {canExecute && (
              <button
                type="button"
                onClick={() => setShowCrForm(v => !v)}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showCrForm ? 'Close Form' : 'Propose Change Request'}</span>
              </button>
            )}
          </div>

          {showCrForm && canExecute && (
            <HacosDataPanel title="Propose New Change Request (Feature Branch Required)">
              <form onSubmit={handleCreateCr} className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Title</label>
                  <input
                    type="text"
                    required
                    value={crTitle}
                    onChange={e => setCrTitle(e.target.value)}
                    placeholder="e.g. Harden Phase O review validation"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Feature Branch</label>
                    <input
                      type="text"
                      required
                      value={crBranch}
                      onChange={e => setCrBranch(e.target.value)}
                      placeholder="feat/phase-o-fix"
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Base Branch</label>
                    <input
                      type="text"
                      value={crBaseBranch}
                      onChange={e => setCrBaseBranch(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Linked Engineering Task</label>
                  <select
                    value={crTaskId}
                    onChange={e => setCrTaskId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    <option value="">Optional...</option>
                    {data.tasks.map(t => (
                      <option key={t.id} value={t.id}>{t.task_code} — {t.title}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Target Environment</label>
                  <select
                    value={crEnv}
                    onChange={e => setCrEnv(e.target.value as any)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    <option value="staging">staging</option>
                    <option value="local">local</option>
                    <option value="production_plan_only">production_plan_only</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Change Summary</label>
                  <textarea
                    required
                    rows={2}
                    value={crSummary}
                    onChange={e => setCrSummary(e.target.value)}
                    placeholder="What is changing and why..."
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Affected Files (comma/newline separated)</label>
                  <input
                    type="text"
                    value={crFilesRaw}
                    onChange={e => setCrFilesRaw(e.target.value)}
                    placeholder="backend/services/Hacos/HacosEngineeringService.php"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Diff Patch Preview</label>
                  <textarea
                    rows={3}
                    value={crDiffPatch}
                    onChange={e => setCrDiffPatch(e.target.value)}
                    placeholder="--- a/file.ts\n+++ b/file.ts\n@@ ..."
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Rollback Plan (Mandatory)</label>
                  <input
                    type="text"
                    required
                    value={crRollbackPlan}
                    onChange={e => setCrRollbackPlan(e.target.value)}
                    placeholder="Revert commit SHA + run paired *_rollback.sql if schema changed"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={submittingCr}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold rounded-lg"
                  >
                    {submittingCr ? 'Submitting...' : 'Submit Change Request'}
                  </button>
                </div>
              </form>
            </HacosDataPanel>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <HacosDataPanel title="Change Requests">
              {changeRequests.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No change requests proposed yet.</p>
              ) : (
                <div className="space-y-2 max-h-[560px] overflow-y-auto">
                  {changeRequests.map(cr => (
                    <button
                      key={cr.id}
                      type="button"
                      onClick={() => setSelectedCrId(cr.id)}
                      className={`w-full text-left p-3 rounded-xl border transition ${
                        selectedCr?.id === cr.id
                          ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-500/10'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="font-bold text-indigo-700 dark:text-indigo-400">{cr.cr_code}</span>
                        <span className="uppercase text-slate-500">{cr.current_stage}</span>
                      </div>
                      <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-white line-clamp-1">{cr.title}</div>
                      <div className="mt-1 flex flex-wrap gap-1 text-[10px] font-mono">
                        <span className={`px-1.5 py-0.5 rounded ${cr.mandatory_tests_passed ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'}`}>
                          Tests: {cr.mandatory_tests_passed ? 'PASS' : 'PENDING'}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded ${cr.code_review_status === 'approved' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                          CR: {cr.code_review_status}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded ${cr.security_review_status === 'approved' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                          Sec: {cr.security_review_status}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </HacosDataPanel>

            <div className="lg:col-span-2">
              <HacosDataPanel
                title={selectedCr ? `${selectedCr.cr_code}: ${selectedCr.title}` : 'Select a Change Request'}
                description={selectedCr ? `${selectedCr.branch_name} -> ${selectedCr.base_branch} (${selectedCr.target_environment})` : 'Inspect diffs, test gates, human reviews, and release approvals.'}
              >
                {selectedCr ? (
                  <div className="space-y-4 text-xs">
                    <p className="text-slate-700 dark:text-slate-300">{selectedCr.summary}</p>
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                      <div><span className="font-semibold">Rollback Plan:</span> {selectedCr.rollback_plan}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        Files ({selectedCr.affected_files.length}): {selectedCr.affected_files.join(', ') || 'none listed'}
                      </div>
                    </div>

                    {selectedCr.diff_patch && (
                      <div className="p-3 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto whitespace-pre">
                        <div className="flex items-center gap-1.5 text-slate-400 mb-1"><FileDiff className="w-3.5 h-3.5" /> Diff Patch</div>
                        {selectedCr.diff_patch}
                      </div>
                    )}

                    {/* Transition Stage Controls */}
                    {canExecute && (
                      <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                        <div className="font-semibold text-slate-900 dark:text-white">Advance Change Stage (Current: {selectedCr.current_stage})</div>
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label="Target change stage"
                            value={crTargetStage}
                            onChange={e => setCrTargetStage(e.target.value)}
                            className="px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                          >
                            {[...changeStages, 'rejected', 'rolled_back'].map(st => (
                              <option key={st} value={st}>{st}</option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={crTransitionNote}
                            onChange={e => setCrTransitionNote(e.target.value)}
                            placeholder="Stage transition note..."
                            className="flex-1 min-w-[180px] px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                          />
                          <button
                            type="button"
                            disabled={submittingCr}
                            onClick={() => handleTransitionCr(selectedCr)}
                            className="px-3 py-1.5 bg-slate-900 dark:bg-indigo-600 text-white font-semibold rounded-lg"
                          >
                            Transition Stage
                          </button>
                          {canRelease && (
                            <button
                              type="button"
                              disabled={submittingCr}
                              onClick={() => handleRequestReleaseApproval(selectedCr)}
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg flex items-center gap-1"
                            >
                              <Rocket className="w-3.5 h-3.5" />
                              <span>Request Tier 4 Release Approval</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Human Review Submission */}
                    {canReview && (
                      <form onSubmit={e => handleSubmitReview(selectedCr, e)} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                        <div className="font-semibold text-slate-900 dark:text-white">Submit Human Code / Security Review (Anti-Self-Review Enforced)</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <select
                            value={reviewType}
                            onChange={e => setReviewType(e.target.value as any)}
                            className="px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                          >
                            <option value="code_review">code_review</option>
                            <option value="security_review">security_review</option>
                          </select>
                          <select
                            value={reviewDecision}
                            onChange={e => setReviewDecision(e.target.value as any)}
                            className="px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                          >
                            <option value="approved">approved</option>
                            <option value="changes_requested">changes_requested</option>
                            <option value="rejected">rejected</option>
                          </select>
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            required
                            value={reviewComments}
                            onChange={e => setReviewComments(e.target.value)}
                            placeholder="Review findings and verification comments..."
                            className="flex-1 px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                          />
                          <button
                            type="submit"
                            disabled={submittingCr}
                            className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg"
                          >
                            Record Review
                          </button>
                        </div>
                      </form>
                    )}

                    {/* Recorded Reviews */}
                    <div>
                      <h4 className="font-semibold text-slate-900 dark:text-white mb-2">Review History ({selectedCr.reviews?.length || 0})</h4>
                      {(!selectedCr.reviews || selectedCr.reviews.length === 0) ? (
                        <p className="text-slate-500">No code or security reviews recorded yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {selectedCr.reviews.map(rv => (
                            <div key={rv.id} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2">
                              <div>
                                <div className="font-mono text-[10px] uppercase font-bold text-indigo-600 dark:text-indigo-400">
                                  {rv.review_type} &bull; {rv.decision} &bull; {rv.reviewer_role_code}
                                </div>
                                <div className="mt-0.5 text-slate-800 dark:text-slate-200">{rv.comments}</div>
                              </div>
                              <span className="text-[10px] text-slate-500 shrink-0">{rv.reviewer_name || 'Reviewer'}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 py-4">No change request selected.</p>
                )}
              </HacosDataPanel>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: TEST RUNS (10 CATEGORIES) */}
      {activeTab === 'tests' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Automated & QA Test Runs (10 Categories)</h3>
              <p className="text-xs text-slate-500">Mandatory test failures block Change Request staging validation and release acceptance.</p>
            </div>
            {canExecute && (
              <button
                type="button"
                onClick={() => setShowTestForm(v => !v)}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showTestForm ? 'Close Form' : 'Record Test Run'}</span>
              </button>
            )}
          </div>

          {showTestForm && canExecute && (
            <HacosDataPanel title="Record Test Run & Evidence">
              <form onSubmit={handleRecordTestRun} className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Change Request</label>
                  <select
                    value={testCrId}
                    onChange={e => setTestCrId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    <option value="">General suite (no CR)</option>
                    {changeRequests.map(c => (
                      <option key={c.id} value={c.id}>{c.cr_code} — {c.title}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Test Category</label>
                  <select
                    value={testCategory}
                    onChange={e => setTestCategory(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    {testCategories.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Status</label>
                  <select
                    value={testStatus}
                    onChange={e => setTestStatus(e.target.value as any)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    <option value="passed">passed</option>
                    <option value="failed">failed</option>
                    <option value="blocked">blocked</option>
                    <option value="skipped">skipped</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Suite Name</label>
                  <input
                    type="text"
                    required
                    value={testSuiteName}
                    onChange={e => setTestSuiteName(e.target.value)}
                    placeholder="hacos_phase_o_dev_dept"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Command or Scope</label>
                  <input
                    type="text"
                    required
                    value={testCommand}
                    onChange={e => setTestCommand(e.target.value)}
                    placeholder="node --import tsx --test scripts/tests/..."
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Env</label>
                    <select
                      value={testEnv}
                      onChange={e => setTestEnv(e.target.value as any)}
                      className="w-full px-2 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      <option value="local">local</option>
                      <option value="ci">ci</option>
                      <option value="staging">staging</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Passed</label>
                    <input
                      type="number"
                      min="0"
                      value={testPassedCount}
                      onChange={e => setTestPassedCount(e.target.value)}
                      className="w-full px-2 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Failed</label>
                    <input
                      type="number"
                      min="0"
                      value={testFailedCount}
                      onChange={e => setTestFailedCount(e.target.value)}
                      className="w-full px-2 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Evidence Summary</label>
                  <input
                    type="text"
                    required
                    value={testEvidence}
                    onChange={e => setTestEvidence(e.target.value)}
                    placeholder="Verified 12/12 assertions passed cleanly"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div className="flex items-end justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={testMandatory}
                      onChange={e => setTestMandatory(e.target.checked)}
                    />
                    Mandatory Release Gate
                  </label>
                  <button
                    type="submit"
                    disabled={submittingTest}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg"
                  >
                    {submittingTest ? 'Saving...' : 'Save Run'}
                  </button>
                </div>
              </form>
            </HacosDataPanel>
          )}

          <HacosDataPanel title="Recorded Test Execution Ledger">
            {testRuns.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">No test runs recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase text-slate-500">
                      <th className="py-2 pr-3">Run</th>
                      <th className="py-2 pr-3">Category</th>
                      <th className="py-2 pr-3">Suite / Scope</th>
                      <th className="py-2 pr-3">CR</th>
                      <th className="py-2 pr-3">Counts</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {testRuns.map(run => (
                      <tr key={run.id}>
                        <td className="py-2 pr-3 font-mono font-bold text-indigo-600 dark:text-indigo-400 align-top">{run.run_code}</td>
                        <td className="py-2 pr-3 font-mono align-top">{run.test_category}{run.is_mandatory ? ' *' : ''}</td>
                        <td className="py-2 pr-3 align-top">
                          <div className="font-semibold text-slate-900 dark:text-white">{run.test_suite_name}</div>
                          <div className="font-mono text-[10px] text-slate-500">{run.command_or_scope}</div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">{run.evidence_summary}</div>
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] align-top">{run.cr_code || '—'}</td>
                        <td className="py-2 pr-3 font-mono text-[11px] tabular-nums align-top">
                          {run.passed_count}P / {run.failed_count}F / {run.skipped_count}S
                        </td>
                        <td className="py-2 align-top">
                          <span
                            className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase ${
                              run.status === 'passed'
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                : run.status === 'failed' || run.status === 'blocked'
                                  ? 'bg-red-500/10 text-red-700 dark:text-red-300'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {run.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {/* TAB 5: CODEBASE INTELLIGENCE & SOURCE SEARCH */}
      {activeTab === 'intelligence' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Grounded Engineering Query Engine (Strict Anti-Hallucination & Secret Blocking)"
            description="Queries routes, schema tables, controllers, services, adapters, tests, and docs with file/line citations. Requests for secrets or .env values are blocked and audited."
          >
            <form onSubmit={handleIntelQuery} className="flex flex-wrap items-center gap-2 mb-4">
              <input
                type="text"
                value={intelQuestion}
                onChange={e => setIntelQuestion(e.target.value)}
                placeholder="Ask grounded repo question (e.g. Where are change requests and wallet routes defined?)..."
                className="flex-1 min-w-[240px] px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={queryingIntel}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
              >
                {queryingIntel ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                <span>Query Repository</span>
              </button>
            </form>

            {intelAnswer && (
              <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-500/5 space-y-3 text-xs">
                <div className="font-semibold text-slate-900 dark:text-white">{intelAnswer.answer_summary}</div>
                {intelAnswer.missing_context_flags.length > 0 && (
                  <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-200">
                    {intelAnswer.missing_context_flags.join(' ')}
                  </div>
                )}
                {intelAnswer.citations.length > 0 && (
                  <div className="space-y-1">
                    <div className="font-mono text-[10px] uppercase text-slate-500">Verified Citations ({intelAnswer.citations.length})</div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                      {intelAnswer.citations.map((c, idx) => (
                        <div key={idx} className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px]">
                          <span className="text-indigo-600 dark:text-indigo-400 font-bold">[{c.kind}] {c.ref}</span>
                          <div className="text-slate-600 dark:text-slate-300 truncate">{c.detail}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </HacosDataPanel>

          {intel && (
            <HacosDataPanel
              title="Live Indexed Codebase Telemetry"
              description={intel.secret_exclusion_guarantee}
            >
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs mb-4">
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] font-mono text-slate-500">PHP Routes</div>
                  <div className="font-bold text-base tabular-nums">{intel.counts.php_routes}</div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] font-mono text-slate-500">Express Routes</div>
                  <div className="font-bold text-base tabular-nums">{intel.counts.express_routes}</div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] font-mono text-slate-500">Services / Adapters</div>
                  <div className="font-bold text-base tabular-nums">{intel.counts.services} / {intel.counts.adapters}</div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] font-mono text-slate-500">Test Suites</div>
                  <div className="font-bold text-base tabular-nums">{intel.counts.test_suites}</div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] font-mono text-slate-500">Env Key Names Only</div>
                  <div className="font-bold text-base tabular-nums">{intel.counts.env_variable_names}</div>
                </div>
              </div>
              <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                <span className="font-bold">.env.example variable names:</span> {intel.env_variable_names.join(', ') || 'none'}
              </div>
            </HacosDataPanel>
          )}

          <HacosDataPanel
            title="Secure Source Code & Docs Search"
            description="Scans codebase and docs while excluding .env*, DatabaseConfig, private configs, error_log, uploads, and node_modules."
          >
            <form onSubmit={handleSourceSearch} className="flex flex-wrap items-center gap-2 mb-4">
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search file path, controller, table, or symbol..."
                className="flex-1 min-w-[220px] px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-900 dark:text-white"
              />
              <select
                value={searchRoot}
                onChange={e => setSearchRoot(e.target.value)}
                className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-900 dark:text-white"
              >
                <option value="">All Scanned Trees</option>
                <option value="backend">backend / api</option>
                <option value="src">src (React/TS)</option>
                <option value="server">server (Express Preview)</option>
                <option value="docs">docs</option>
              </select>
              <button
                type="submit"
                disabled={searching}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
              >
                {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSearch className="w-3.5 h-3.5" />}
                <span>Search Index</span>
              </button>
            </form>

            {searchRes && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <span>Roots: {searchRes.scanned_roots.join(', ')} &bull; Safe Files: {searchRes.total_safe_files_indexed}</span>
                  <span className="text-emerald-600 dark:text-emerald-400">Sensitive Artifacts Excluded: {searchRes.excluded_sensitive_files_count}</span>
                </div>
                {searchRes.results.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No matching non-secret source files found.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[380px] overflow-y-auto">
                    {searchRes.results.map(item => (
                      <div key={item.path} className="py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-indigo-700 dark:text-indigo-400 flex items-center gap-1.5">
                            <Code2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{item.path}</span>
                          </span>
                          <span className="font-mono text-[10px] text-slate-500 tabular-nums">{(item.size_bytes / 1024).toFixed(1)} KB</span>
                        </div>
                        {item.line_hits.length > 0 && (
                          <div className="pl-5 space-y-0.5">
                            {item.line_hits.map((hit, idx) => (
                              <div key={idx} className="font-mono text-[11px] text-slate-600 dark:text-slate-400 truncate">
                                <span className="text-slate-400 mr-2">L{hit.line}:</span>
                                <span>{hit.preview}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {/* TAB 6: 12 ENGINEERING ROLES, REPOSITORIES & ENVIRONMENT TOPOLOGY */}
      {activeTab === 'roles' && (
        <div className="space-y-5">
          <HacosDataPanel
            title={`Engineering Department Roles (${roles.length}/12 Canonical Roles)`}
            description="Mapped onto DEV department and canonical position templates. AI employees cannot hold code review, security review, or release approval roles."
          >
            {roles.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">No engineering roles seeded yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                {roles.map(role => (
                  <div key={role.id} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400">{role.role_code}</span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                        {role.position_template_code}
                      </span>
                    </div>
                    <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      {role.actor_class === 'ai_assisted' ? <Bot className="w-3.5 h-3.5 text-indigo-500" /> : <Users className="w-3.5 h-3.5 text-slate-500" />}
                      <span>{role.title}</span>
                    </div>
                    <div className="flex flex-wrap gap-1 text-[10px] font-mono">
                      {role.can_approve_code_review && <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">Code Review Gate</span>}
                      {role.can_approve_security_review && <span className="px-1.5 py-0.5 rounded bg-red-500/10 text-red-700 dark:text-red-300">Security Gate</span>}
                      {role.can_approve_release && <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">Release Gate</span>}
                    </div>
                    <ul className="text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                      {role.responsibilities.map((resp, idx) => (
                        <li key={idx}>&bull; {resp}</li>
                      ))}
                    </ul>
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-500 truncate">
                        Assigned: <strong className="text-slate-800 dark:text-slate-200">{role.assigned_user_name || role.assigned_ai_name || 'Unassigned'}</strong>
                      </span>
                      {canExecute && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingRoleCode(editingRoleCode === role.role_code ? null : role.role_code);
                            setRoleUserInput(role.assigned_user_id || '');
                          }}
                          className="text-indigo-600 dark:text-indigo-400 font-semibold shrink-0"
                        >
                          Assign
                        </button>
                      )}
                    </div>
                    {editingRoleCode === role.role_code && canExecute && (
                      <div className="flex gap-1.5 pt-1">
                        <input
                          type="text"
                          value={roleUserInput}
                          onChange={e => setRoleUserInput(e.target.value)}
                          placeholder="Human User ID..."
                          className="flex-1 px-2 py-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded text-[11px] font-mono"
                        />
                        <button
                          type="button"
                          disabled={savingRoleOrRepo}
                          onClick={() => handleAssignRole(role.role_code)}
                          className="px-2.5 py-1 bg-indigo-600 text-white rounded text-[11px] font-semibold"
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </HacosDataPanel>

          <HacosDataPanel title="Protected Repositories & Branch Governance">
            <div className="space-y-4 text-xs">
              {repositories.map(repo => (
                <div key={repo.id} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white">{repo.repo_slug}</div>
                    <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                      Staging: {repo.staging_branch} &bull; Prod: {repo.production_branch} &bull; Protected: {repo.protected_branches.join(', ')}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                    <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">Mandatory Tests Required</span>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">AI Direct Prod Blocked</span>
                    <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">CEO Release Gate</span>
                  </div>
                </div>
              ))}

              {canExecute && (
                <form onSubmit={handleSaveRepository} className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2">
                  <input
                    type="text"
                    required
                    value={repoSlugInput}
                    onChange={e => setRepoSlugInput(e.target.value)}
                    placeholder="org/repo"
                    className="sm:col-span-2 px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono"
                  />
                  <input
                    type="text"
                    value={repoStagingBranch}
                    onChange={e => setRepoStagingBranch(e.target.value)}
                    placeholder="staging"
                    className="px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono"
                  />
                  <button
                    type="submit"
                    disabled={savingRoleOrRepo}
                    className="px-3 py-1.5 bg-slate-900 dark:bg-indigo-600 text-white font-semibold rounded-lg"
                  >
                    Save Repository
                  </button>
                </form>
              )}
            </div>
          </HacosDataPanel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {envData.environments.map(env => (
              <HacosDataPanel key={env.name} title={`${env.name} Environment`} description={env.domain}>
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800">
                    <dt className="text-slate-500">Web Docroot</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100">{env.web_docroot}</dd>
                  </div>
                  <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800">
                    <dt className="text-slate-500">API Controller Path</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100">{env.api_path}</dd>
                  </div>
                  <div className="py-1 border-b border-slate-100 dark:border-slate-800">
                    <dt className="text-slate-500 mb-0.5">Isolation Boundary</dt>
                    <dd className="text-slate-800 dark:text-slate-200">{env.env_isolation}</dd>
                  </div>
                  <div className="py-1">
                    <dt className="text-slate-500 mb-0.5">Governance Policy</dt>
                    <dd className="font-medium text-indigo-700 dark:text-indigo-400">{env.developer_policy}</dd>
                  </div>
                </dl>
              </HacosDataPanel>
            ))}
          </div>
        </div>
      )}

      {/* TAB 7: ESCALATIONS & GOVERNANCE RULES */}
      {activeTab === 'escalations' && (
        <div className="space-y-5">
          <HacosDataPanel title="Mandatory Developer Escalation Matrix">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase text-slate-500">
                    <th className="py-2 pr-3">Severity</th>
                    <th className="py-2 pr-3">Trigger Condition</th>
                    <th className="py-2 pr-3">Escalates To</th>
                    <th className="py-2">Mandatory Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {data.escalation_rules.map(r => (
                    <tr key={r.id}>
                      <td className="py-2 pr-3 font-mono uppercase font-bold text-red-600 dark:text-red-400 align-top">{r.severity}</td>
                      <td className="py-2 pr-3 text-slate-900 dark:text-slate-100 align-top">{r.trigger}</td>
                      <td className="py-2 pr-3 font-semibold text-indigo-700 dark:text-indigo-400 align-top">{r.escalates_to}</td>
                      <td className="py-2 text-slate-600 dark:text-slate-300 align-top">{r.mandatory_action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </HacosDataPanel>

          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Logged Technical Escalations</h3>
            {canEscalate && (
              <button
                type="button"
                onClick={() => setShowEscForm(v => !v)}
                className="px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{showEscForm ? 'Cancel' : 'Raise Escalation'}</span>
              </button>
            )}
          </div>

          {showEscForm && canEscalate && (
            <HacosDataPanel title="Submit Technical Escalation">
              <form onSubmit={handleCreateEscalation} className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <input
                  type="text"
                  required
                  value={escTitle}
                  onChange={e => setEscTitle(e.target.value)}
                  placeholder="Escalation title (e.g. Staging SMTP password missing)"
                  className="md:col-span-2 px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
                <select
                  value={escCategory}
                  onChange={e => setEscCategory(e.target.value)}
                  className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  <option value="security_risk">security_risk</option>
                  <option value="credential_missing">credential_missing</option>
                  <option value="production_change">production_change</option>
                  <option value="schema_migration">schema_migration</option>
                  <option value="approval_required">approval_required</option>
                  <option value="failed_verification">failed_verification</option>
                </select>
                <select
                  value={escSeverity}
                  onChange={e => setEscSeverity(e.target.value as any)}
                  className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  <option value="critical">critical</option>
                  <option value="high">high</option>
                  <option value="medium">medium</option>
                  <option value="low">low</option>
                </select>
                <textarea
                  required
                  rows={2}
                  value={escSummary}
                  onChange={e => setEscSummary(e.target.value)}
                  placeholder="Technical summary and impact..."
                  className="md:col-span-2 px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
                <input
                  type="text"
                  value={escRecommended}
                  onChange={e => setEscRecommended(e.target.value)}
                  placeholder="Recommended remediation action..."
                  className="md:col-span-2 px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
                <div className="md:col-span-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={submittingEsc}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-semibold rounded-lg"
                  >
                    {submittingEsc ? 'Submitting...' : 'Log Escalation'}
                  </button>
                </div>
              </form>
            </HacosDataPanel>
          )}

          <HacosDataPanel title="Escalation Queue">
            {data.escalations.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">No open or historical developer escalations logged.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {data.escalations.map(esc => (
                  <div key={esc.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 max-w-2xl">
                      <div className="flex items-center gap-2 font-mono text-[10px]">
                        <span className="uppercase font-bold text-red-600 dark:text-red-400">{esc.severity}</span>
                        <span className="text-slate-400">&bull;</span>
                        <span className="text-slate-600 dark:text-slate-300">{esc.category}</span>
                        <span className="text-slate-400">&bull;</span>
                        <span className="uppercase font-semibold">{esc.status}</span>
                      </div>
                      <div className="font-semibold text-slate-900 dark:text-white">{esc.title}</div>
                      <p className="text-slate-600 dark:text-slate-300">{esc.summary}</p>
                      {esc.recommended_action && (
                        <p className="text-[11px] text-indigo-700 dark:text-indigo-400">Recommended: {esc.recommended_action}</p>
                      )}
                    </div>
                    {esc.status === 'open' && (
                      <div className="flex items-center gap-2">
                        {canEscalate && (
                          <button
                            type="button"
                            onClick={() => handleEscalationDecision(esc.id, 'acknowledged')}
                            className="px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded text-[11px] font-semibold"
                          >
                            Acknowledge
                          </button>
                        )}
                        {actor.is_ceo && (
                          <button
                            type="button"
                            onClick={() => handleEscalationDecision(esc.id, 'resolved')}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[11px] font-semibold"
                          >
                            Resolve (CEO)
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {/* TAB 8: KNOWLEDGE QUALITY & COVERAGE AUDIT */}
      {activeTab === 'audit' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Automated Knowledge Quality & Coverage Audit</h3>
              <p className="text-xs text-slate-500">Computes real index coverage, secret-exclusion enforcement, controller integrity, migration rollback parity, and doc drift.</p>
            </div>
            {canAudit && (
              <button
                type="button"
                onClick={handleRunAudit}
                disabled={runningAudit}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
              >
                {runningAudit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                <span>Run Live Quality Audit</span>
              </button>
            )}
          </div>

          {data.audit_snapshots.length === 0 ? (
            <HacosDataPanel title="Audit History">
              <p className="text-xs text-slate-500 py-4">No automated audit snapshots captured yet. Click &ldquo;Run Live Quality Audit&rdquo; to inspect live runtime posture.</p>
            </HacosDataPanel>
          ) : (
            data.audit_snapshots.map(snap => (
              <HacosDataPanel
                key={snap.id}
                title={`Audit Snapshot (${snap.coverage_score}% Checks Passed)`}
                description={`${snap.total_files_scanned} files scanned • ${snap.secrets_excluded_count} sensitive artifacts excluded • ${snap.created_at}`}
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {snap.findings.map((f, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-start gap-2.5 text-xs"
                    >
                      {f.status === 'pass' ? (
                        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : f.status === 'fail' ? (
                        <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      ) : (
                        <Terminal className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-mono text-[10px] font-bold uppercase text-slate-500">
                          {f.check} &bull; {f.status}
                        </div>
                        <div className="mt-0.5 text-slate-800 dark:text-slate-200">{f.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </HacosDataPanel>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export default HacosDeveloperWorkforcePage;
