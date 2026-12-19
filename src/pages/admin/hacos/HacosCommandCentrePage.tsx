/**
 * @file src/pages/admin/hacos/HacosCommandCentrePage.tsx
 * Phase I — Chief of Staff & CEO Command Centre UI.
 * Displays all 12 Appendix A Executive Overview Widgets, Grounded Chief of Staff Advisor
 * with Verified Facts / Missing Data Gaps / Citations / Tool Trace, Executive Briefs &
 * Department Reporting Matrix, Cross-Department Tasks & Escalations -> Alerts, and
 * Approval-Bound Executive Decisions & Alert Triage.
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Cpu,
  Crown,
  Download,
  ExternalLink,
  FileText,
  HelpCircle,
  ListChecks,
  Loader2,
  Lock,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Store,
  Terminal,
  Wallet,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosCommandCentreOverviewResponse,
  HacosCosAttachment,
  HacosCosLinkPreview,
  HacosCosMessage,
  HacosDepartmentTask,
  HacosSectionKey,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';
import { HacosCosChatComposer } from '../../../components/hacos/HacosCosChatComposer';
import { SafeExecutiveMarkdown } from '../../../components/hacos/SafeExecutiveMarkdown';

interface HacosCommandCentrePageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
  onNavigateSection: (sec: HacosSectionKey) => void;
}

type CommandTab = 'overview' | 'cos_advisor' | 'briefs_reports' | 'tasks' | 'decisions_alerts';

function severityTone(sev: string): 'emerald' | 'amber' | 'red' | 'indigo' | 'slate' {
  if (sev === 'critical') return 'red';
  if (sev === 'high' || sev === 'warning') return 'amber';
  if (sev === 'info') return 'indigo';
  return 'slate';
}

function statusTone(st: string): 'emerald' | 'amber' | 'red' | 'indigo' | 'slate' {
  if (['completed', 'approved', 'executed', 'resolved', 'published', 'green'].includes(st)) return 'emerald';
  if (['escalated', 'blocked', 'rejected', 'red'].includes(st)) return 'red';
  if (['awaiting_approval', 'clarification_requested', 'amber', 'in_progress', 'acknowledged', 'open'].includes(st)) return 'amber';
  return 'slate';
}

export function HacosCommandCentrePage({
  actor,
  capabilities,
  refreshSignal,
  onNavigateSection,
}: HacosCommandCentrePageProps) {
  const [data, setData] = useState<HacosCommandCentreOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<CommandTab>('overview');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // CoS Thread & Chat state
  const [selectedThreadId, setSelectedThreadId] = useState<string>('');
  const [threadMessages, setThreadMessages] = useState<HacosCosMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [newThreadTitle, setNewThreadTitle] = useState('');
  const [newThreadDept, setNewThreadDept] = useState('*');
  const [newThreadPrivate, setNewThreadPrivate] = useState(true);
  const [mobileThreadsOpen, setMobileThreadsOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState<string>('auto');
  const [sendingChat, setSendingChat] = useState(false);
  const [streamStatusText, setStreamStatusText] = useState('');
  const [streamPreviewText, setStreamPreviewText] = useState('');
  const [draftAttachments, setDraftAttachments] = useState<HacosCosAttachment[]>([]);
  const [attachedLinks, setAttachedLinks] = useState<HacosCosLinkPreview[]>([]);
  const [failedOutgoing, setFailedOutgoing] = useState<{
    clientMessageId: string;
    text: string;
    attachmentIds: string[];
    submittedUrls: string[];
    error: string;
  } | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const [expandedTraceMsgId, setExpandedTraceMsgId] = useState<string | null>(null);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [confirmRejectNote, setConfirmRejectNote] = useState('');

  // Brief & Department Report state
  const [briefPeriodType, setBriefPeriodType] = useState<'daily' | 'weekly' | 'monthly' | 'ad_hoc'>('daily');
  const [briefPeriodLabel, setBriefPeriodLabel] = useState(() => new Date().toISOString().slice(0, 10));
  const [generatingBrief, setGeneratingBrief] = useState(false);
  const [reportDept, setReportDept] = useState('OPS');
  const [reportRisk, setReportRisk] = useState<'green' | 'amber' | 'red'>('green');
  const [reportSummary, setReportSummary] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

  // Tasks & Escalation state
  const [taskFilterDept, setTaskFilterDept] = useState('');
  const [taskFilterStatus, setTaskFilterStatus] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDept, setNewTaskDept] = useState('OPS');
  const [newTaskPriority, setNewTaskPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [newTaskDesc, setNewTaskDesc] = useState('');
  const [savingTask, setSavingTask] = useState(false);
  const [escalatingTaskId, setEscalatingTaskId] = useState<string | null>(null);
  const [escalateReason, setEscalateReason] = useState('');

  // Decision form state
  const [decTitle, setDecTitle] = useState('');
  const [decSummary, setDecSummary] = useState('');
  const [decDept, setDecDept] = useState('EXEC');
  const [decRisk, setDecRisk] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [decStatus, setDecStatus] = useState<'proposed' | 'awaiting_approval' | 'approved' | 'rejected' | 'executed'>('proposed');
  const [decApprovalId, setDecApprovalId] = useState('');
  const [savingDecision, setSavingDecision] = useState(false);

  const canManage =
    !actor.is_read_only &&
    (capabilities.can_manage_command_centre || hasHacosPermission(actor, 'hacos.command_centre.manage'));
  const canGenerateBriefs =
    !actor.is_read_only &&
    (capabilities.can_generate_briefs || hasHacosPermission(actor, 'hacos.briefs.generate'));
  const canManageTasks =
    !actor.is_read_only &&
    (capabilities.can_manage_tasks || hasHacosPermission(actor, 'hacos.tasks.manage'));
  const canReadAudit = hasHacosPermission(actor, 'hacos.audit.read');
  const canDecideApprovals = !actor.is_read_only && hasHacosPermission(actor, 'hacos.approvals.decide');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getCommandCentreOverview();
      setData(res);
      if (res.departments?.length > 0) {
        setReportDept(prev => (res.departments.some(d => d.dept_code === prev) ? prev : res.departments[0].dept_code));
        setNewTaskDept(prev => (res.departments.some(d => d.dept_code === prev) ? prev : res.departments[0].dept_code));
      }
      if (res.threads?.length > 0) {
        setSelectedThreadId(prev => prev || res.threads[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load Chief of Staff & CEO Command Centre.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const loadThreadMessages = useCallback(async (threadId: string) => {
    if (!threadId) {
      setThreadMessages([]);
      setDraftAttachments([]);
      return;
    }
    setLoadingMessages(true);
    try {
      const res = await hacosApi.getCosThreadMessages(threadId);
      setThreadMessages(res.messages || []);
      setDraftAttachments(res.draft_attachments || []);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to load Chief of Staff thread.' });
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    if (selectedThreadId) {
      setAttachedLinks([]);
      setFailedOutgoing(null);
      loadThreadMessages(selectedThreadId);
    }
  }, [selectedThreadId, loadThreadMessages]);

  useEffect(() => {
    if (tab === 'cos_advisor') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [threadMessages.length, streamPreviewText, tab]);

  const handleCreateThread = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newThreadTitle.trim()) return;
    setFeedback(null);
    try {
      const res = await hacosApi.createCosThread({
        title: newThreadTitle.trim(),
        department_scope: newThreadDept,
        brief_mode: 'interactive',
        is_private: newThreadPrivate,
      });
      setNewThreadTitle('');
      setSelectedThreadId(res.thread.id);
      setMobileThreadsOpen(false);
      setFeedback({
        type: 'success',
        text: `Created ${res.thread.is_private === false ? 'shared' : 'private'} thread ${res.thread.thread_code}.`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to create advisory thread.' });
    }
  };

  const makeClientMessageId = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `cm_${crypto.randomUUID()}`
      : `cm_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const handleStopGenerating = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setSendingChat(false);
    setStreamStatusText('');
    setStreamPreviewText('');
    setFeedback({ type: 'success', text: 'Stopped response streaming.' });
  };

  const sendCosPrompt = async (
    text: string,
    opts?: {
      confirm_approval_id?: string;
      confirm?: boolean;
      note?: string;
      attachment_ids?: string[];
      submitted_urls?: string[];
      client_message_id?: string;
    }
  ): Promise<boolean> => {
    const cleanText = text.trim();
    const attachmentIds = opts?.attachment_ids ?? [];
    const submittedUrls = opts?.submitted_urls ?? [];
    if (!selectedThreadId || (!cleanText && attachmentIds.length === 0 && submittedUrls.length === 0)) {
      return false;
    }

    const clientMessageId = opts?.client_message_id || makeClientMessageId();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setSendingChat(true);
    setStreamStatusText('Consulting Chief of Staff...');
    setStreamPreviewText('');
    setFeedback(null);
    setFailedOutgoing(null);

    try {
      const res = await hacosApi.sendCosMessageStream(
        selectedThreadId,
        {
          message: cleanText || (attachmentIds.length > 0 ? 'Please review the attached file(s).' : 'Please review the attached link(s).'),
          preferred_language: preferredLanguage,
          confirm_approval_id: opts?.confirm_approval_id,
          confirm: opts?.confirm,
          note: opts?.note,
          attachment_ids: attachmentIds,
          submitted_urls: submittedUrls,
          client_message_id: clientMessageId,
        },
        {
          onStatus: msg => setStreamStatusText(msg),
          onDelta: chunk => setStreamPreviewText(prev => prev + chunk),
        },
        controller.signal
      );

      setThreadMessages(res.messages || []);
      setStreamStatusText('');
      setStreamPreviewText('');
      if (!opts?.confirm) {
        setChatInput('');
        if (attachmentIds.length > 0) setDraftAttachments([]);
        if (submittedUrls.length > 0) setAttachedLinks([]);
      }
      setConfirmRejectNote('');
      await loadOverview();
      return true;
    } catch (err: any) {
      setStreamStatusText('');
      setStreamPreviewText('');
      if (err?.name === 'AbortError') {
        return false;
      }
      const errMsg = err?.message || 'Chief of Staff request could not be completed.';
      setFeedback({ type: 'error', text: errMsg });
      if (!opts?.confirm) {
        setFailedOutgoing({
          clientMessageId,
          text: cleanText,
          attachmentIds,
          submittedUrls,
          error: errMsg,
        });
      }
      return false;
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setSendingChat(false);
    }
  };

  const handleCopyMessage = async (msgId: string, content: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(content);
      } else {
        const ta = document.createElement('textarea');
        ta.value = content;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedMsgId(msgId);
      window.setTimeout(() => setCopiedMsgId(prev => (prev === msgId ? null : prev)), 2000);
    } catch {
      setFeedback({ type: 'error', text: 'Clipboard copy is not permitted in this browser context.' });
    }
  };

  const handleDownloadAttachment = async (att: HacosCosAttachment) => {
    setDownloadingAttId(att.id);
    setFeedback(null);
    try {
      const { blob, filename } = await hacosApi.downloadCosAttachmentBlob(att.id, att.original_filename);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || att.original_filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to download attachment.' });
    } finally {
      setDownloadingAttId(null);
    }
  };

  const formatTimestamp = (iso?: string | null) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const handleGenerateBrief = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneratingBrief(true);
    setFeedback(null);
    try {
      const res = await hacosApi.generateExecutiveBrief({
        period_type: briefPeriodType,
        period_label: briefPeriodLabel,
      });
      setFeedback({ type: 'success', text: `Generated executive brief ${res.brief.brief_code}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to generate executive brief.' });
    } finally {
      setGeneratingBrief(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportSummary.trim()) return;
    setSubmittingReport(true);
    setFeedback(null);
    try {
      const res = await hacosApi.submitDepartmentReport({
        department_code: reportDept,
        period_type: 'daily',
        period_label: briefPeriodLabel,
        risk_status: reportRisk,
        summary: reportSummary.trim(),
      });
      setReportSummary('');
      setFeedback({ type: 'success', text: `Submitted department report ${res.report.report_code}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to submit department report.' });
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    setSavingTask(true);
    setFeedback(null);
    try {
      const res = await hacosApi.createDepartmentTask({
        title: newTaskTitle.trim(),
        description: newTaskDesc.trim(),
        department_code: newTaskDept,
        priority: newTaskPriority,
      });
      setNewTaskTitle('');
      setNewTaskDesc('');
      setFeedback({ type: 'success', text: `Created task ${res.task.task_code}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to create task.' });
    } finally {
      setSavingTask(false);
    }
  };

  const handleTaskStatus = async (taskId: string, nextStatus: HacosDepartmentTask['status']) => {
    setFeedback(null);
    try {
      await hacosApi.updateDepartmentTaskStatus(taskId, { status: nextStatus });
      setFeedback({ type: 'success', text: `Task updated to ${nextStatus}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to update task status.' });
    }
  };

  const handleEscalateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!escalatingTaskId || !escalateReason.trim()) return;
    setFeedback(null);
    try {
      const res = await hacosApi.escalateDepartmentTask(escalatingTaskId, {
        escalation_reason: escalateReason.trim(),
        severity: 'high',
      });
      setEscalatingTaskId(null);
      setEscalateReason('');
      setFeedback({
        type: 'success',
        text: `Escalated task and triggered alert ${res.alert?.alert_code || ''}.`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to escalate task.' });
    }
  };

  const handleRecordDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decTitle.trim() || !decSummary.trim()) return;
    setSavingDecision(true);
    setFeedback(null);
    try {
      const res = await hacosApi.recordExecutiveDecision({
        title: decTitle.trim(),
        decision_summary: decSummary.trim(),
        department_code: decDept,
        risk_level: decRisk,
        status: decStatus,
        approval_id: decApprovalId || undefined,
      });
      setDecTitle('');
      setDecSummary('');
      setDecApprovalId('');
      setFeedback({ type: 'success', text: `Recorded executive decision ${res.decision.decision_code}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to record executive decision.' });
    } finally {
      setSavingDecision(false);
    }
  };

  const handleAckAlert = async (alertId: string, status: 'acknowledged' | 'resolved') => {
    setFeedback(null);
    try {
      await hacosApi.acknowledgeExecutiveAlert(alertId, { status });
      setFeedback({ type: 'success', text: `Alert marked ${status}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to update executive alert.' });
    }
  };

  if (loading) return <HacosLoadingState label="Loading Chief of Staff & CEO Command Centre telemetry..." />;
  if (error || !data) {
    return <HacosErrorState message={error || 'Command Centre unavailable.'} onRetry={loadOverview} />;
  }

  const w = data.widgets;
  const filteredTasks = (data.tasks || []).filter(t => {
    if (taskFilterDept && t.department_code !== taskFilterDept) return false;
    if (taskFilterStatus && t.status !== taskFilterStatus) return false;
    return true;
  });

  const subTabs: Array<{ key: CommandTab; label: string; icon: React.FC<{ className?: string }> }> = [
    { key: 'overview', label: '12-Widget Command Overview', icon: Crown },
    { key: 'cos_advisor', label: 'Chief of Staff Advisor', icon: MessageSquare },
    { key: 'briefs_reports', label: 'Briefs & Dept Reports', icon: FileText },
    { key: 'tasks', label: 'Tasks & Escalations', icon: ListChecks },
    { key: 'decisions_alerts', label: 'Decisions & Alerts', icon: Bell },
  ];

  return (
    <div className="space-y-5">
      {/* Navigation Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {subTabs.map(t => {
            const Icon = t.icon;
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition ${
                  active
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={loadOverview}
          className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Telemetry</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* TAB 1: 12-WIDGET COMMAND OVERVIEW (APPENDIX A) */}
      {tab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* 1. Company Operational Status */}
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">1. Company Operations</span>
                <Activity className="w-4 h-4 text-indigo-500" />
              </div>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {w.company_operational_status.total_users.toLocaleString()} users
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Tx: {w.company_operational_status.active_orders_or_tx} &bull; Manual Fund Pending:{' '}
                {w.company_operational_status.pending_manual_funding}
              </p>
              <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                Wallet Liability: NGN {w.company_operational_status.wallet_liability_ngn.toLocaleString()}
              </p>
            </div>

            {/* 2. Department Health */}
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">2. Department Health</span>
                <Building2 className="w-4 h-4 text-emerald-500" />
              </div>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {w.department_health.reports_submitted_current_period} / {w.department_health.active_departments} reported
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Missing today: {w.department_health.missing_reports_count} &bull; Total depts:{' '}
                {w.department_health.total_departments}
              </p>
            </div>

            {/* 3. Tasks & Overdue */}
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">3. Cross-Dept Tasks</span>
                <ListChecks className="w-4 h-4 text-indigo-500" />
              </div>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {w.tasks_summary.open + w.tasks_summary.in_progress} active / {w.tasks_summary.total}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Escalated: {w.tasks_summary.escalated} &bull; Overdue: {w.tasks_summary.overdue} &bull; Done:{' '}
                {w.tasks_summary.completed}
              </p>
            </div>

            {/* 4. Pending Approvals */}
            <button
              type="button"
              onClick={() => onNavigateSection('approvals')}
              className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 transition space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">4. Pending Approvals</span>
                <CheckCircle2 className="w-4 h-4 text-amber-500" />
              </div>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {w.pending_approvals.total_pending} pending
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Tier 4 CEO: {w.pending_approvals.tier4_critical} &bull; High/Critical: {w.pending_approvals.high_risk}
              </p>
            </button>

            {/* 5. Chief of Staff Activity */}
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">5. CoS Activity</span>
                <Crown className="w-4 h-4 text-indigo-500" />
              </div>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {w.cos_activity.briefs_generated} briefs &bull; {w.cos_activity.active_threads} threads
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Decisions: {w.cos_activity.decisions_total} ({w.cos_activity.decisions_awaiting_approval} awaiting)
              </p>
            </div>

            {/* 6. Alerts Summary */}
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">6. Executive Alerts</span>
                <AlertTriangle className="w-4 h-4 text-red-500" />
              </div>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {w.alerts_summary.open_total} open alerts
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Critical: {w.alerts_summary.critical_unacknowledged} &bull; High: {w.alerts_summary.high_unacknowledged}
              </p>
            </div>

            {/* 7. AI Usage & Spend */}
            <button
              type="button"
              onClick={() => onNavigateSection('budgets_usage')}
              className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 transition space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">7. AI Usage & Spend</span>
                <Wallet className="w-4 h-4 text-emerald-500" />
              </div>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                ${w.ai_usage_spend.actual_cost_usd.toFixed(4)}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Requests: {w.ai_usage_spend.total_requests} &bull; Budgets: {w.ai_usage_spend.active_budgets_count} (Unread alerts: {w.ai_usage_spend.unread_budget_alerts})
              </p>
            </button>

            {/* 8. Provider & Model Health */}
            <button
              type="button"
              onClick={() => onNavigateSection('ai_providers')}
              className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 transition space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">8. Providers & Models</span>
                <Cpu className="w-4 h-4 text-indigo-500" />
              </div>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {w.provider_model_health.healthy_providers} / {w.provider_model_health.active_providers} AI healthy
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Models: {w.provider_model_health.active_models} &bull; Degraded: {w.provider_model_health.unhealthy_models}
              </p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                Outbound Active: {w.provider_model_health.outbound_providers_active ?? 0} &bull; Healthy: {w.provider_model_health.outbound_providers_healthy ?? 0} &bull; Open Circuits: {w.provider_model_health.outbound_open_circuits ?? 0}
              </p>
            </button>

            {/* 9. Software Development Department (Phase O) */}
            <button
              type="button"
              onClick={() => onNavigateSection('developer_workforce')}
              className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 transition space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">9. Software Development Dept</span>
                <Terminal className="w-4 h-4 text-indigo-500" />
              </div>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {w.developer_workforce.open_tasks} tasks &bull; {w.developer_workforce.open_defects ?? 0} defects
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Reviews: {w.developer_workforce.pending_code_reviews ?? 0} &bull; Fail Tests: {w.developer_workforce.failing_mandatory_tests ?? 0} &bull; Ready: {w.developer_workforce.release_ready_count ?? 0}
              </p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                Escalations: {w.developer_workforce.open_escalations} ({w.developer_workforce.critical_escalations} critical)
              </p>
            </button>

            {/* 10. Commercial API Gate */}
            <button
              type="button"
              onClick={() => onNavigateSection('commercial_admin')}
              className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 transition space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">10. Commercial API Gate</span>
                <Store className="w-4 h-4 text-amber-500" />
              </div>
              <p className="text-xl font-bold text-slate-900 dark:text-white">
                {w.commercial_api.customer_api_access_enabled ? 'Enabled' : 'Safety Locked'}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Runware Lock: {w.commercial_api.runware_standalone_api_blocked ? 'Blocked' : 'Open'} &bull; Accounts: {w.commercial_api.api_accounts_count}
              </p>
            </button>

            {/* 11. Knowledge Posture */}
            <button
              type="button"
              onClick={() => onNavigateSection('knowledge')}
              className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 transition space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">11. Knowledge Posture</span>
                <BookOpen className="w-4 h-4 text-emerald-500" />
              </div>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {w.knowledge_posture.published_docs} published
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Stale: {w.knowledge_posture.stale_docs} &bull; Conflicts: {w.knowledge_posture.open_conflicts} &bull; Flagged: {w.knowledge_posture.injection_flagged_docs}
              </p>
            </button>

            {/* 12. Audit Chain Posture */}
            <button
              type="button"
              onClick={() => onNavigateSection('audit_preview')}
              className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 transition space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">12. Audit Hash-Chain</span>
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
              </div>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {w.audit_posture.chain_verified ? 'Verified' : 'Broken'} ({w.audit_posture.total_events})
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Append-only SHA-256 immutable ledger
              </p>
            </button>
          </div>

          {w.department_health.missing_departments.length > 0 && (
            <HacosDataPanel
              title="Missing Current-Period Department Reports"
              description="Departments that have not yet submitted today's daily executive status update."
            >
              <div className="flex flex-wrap gap-2">
                {w.department_health.missing_departments.map(md => (
                  <div
                    key={md.dept_code}
                    className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-800 dark:text-amber-300"
                  >
                    <span className="font-mono font-bold">{md.dept_code}</span> &bull; {md.name}
                  </div>
                ))}
              </div>
            </HacosDataPanel>
          )}
        </div>
      )}

      {/* TAB 2: CHIEF OF STAFF ADVISOR */}
      {tab === 'cos_advisor' && (() => {
        const activeThread = data.threads.find(t => t.id === selectedThreadId) || null;
        return (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Mobile thread switcher toggle */}
            <div className="lg:hidden flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="min-w-0">
                <p className="text-[10px] text-slate-500 uppercase font-semibold">Active Thread</p>
                <p className="text-xs font-bold text-slate-900 dark:text-white truncate flex items-center gap-1">
                  {activeThread?.is_private !== false && <Lock className="w-3 h-3 text-amber-500 shrink-0" />}
                  <span className="truncate">{activeThread?.title || 'Select a thread'}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileThreadsOpen(v => !v)}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0"
              >
                {mobileThreadsOpen ? 'Hide Threads' : `Threads (${data.threads.length})`}
              </button>
            </div>

            <div className={mobileThreadsOpen ? 'block lg:block' : 'hidden lg:block'}>
              <HacosDataPanel
                title="Advisory Threads"
                description="Private CEO-only or scoped Chief of Staff briefing sessions."
              >
                {canManage && (
                  <form onSubmit={handleCreateThread} className="space-y-2.5 mb-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                    <input
                      type="text"
                      value={newThreadTitle}
                      onChange={e => setNewThreadTitle(e.target.value)}
                      placeholder="New thread title (e.g. Daily Ops Review)"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs min-h-[40px]"
                      required
                    />
                    <div className="flex items-center gap-2">
                      <select
                        value={newThreadDept}
                        onChange={e => setNewThreadDept(e.target.value)}
                        className="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs min-h-[40px]"
                      >
                        {!actor.is_department_scoped && <option value="*">All Departments (*)</option>}
                        {data.departments.map(d => (
                          <option key={d.dept_code} value={d.dept_code}>
                            {d.dept_code} — {d.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        className="min-h-[40px] px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>New</span>
                      </button>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={newThreadPrivate}
                        onChange={e => setNewThreadPrivate(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <Lock className="w-3 h-3 text-amber-500" />
                      <span>Private CEO/Owner-only conversation</span>
                    </label>
                  </form>
                )}

                <div className="space-y-2 max-h-[28rem] overflow-y-auto">
                  {data.threads.length === 0 ? (
                    <HacosEmptyState title="No threads yet" description="Create a Chief of Staff briefing thread to begin." />
                  ) : (
                    data.threads.map(thr => (
                      <button
                        key={thr.id}
                        type="button"
                        onClick={() => {
                          setSelectedThreadId(thr.id);
                          setMobileThreadsOpen(false);
                        }}
                        className={`w-full text-left p-3 rounded-xl border transition space-y-1 ${
                          selectedThreadId === thr.id
                            ? 'bg-indigo-50 dark:bg-indigo-500/15 border-indigo-400 dark:border-indigo-500/40'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
                            {thr.is_private !== false && <Lock className="w-3 h-3 text-amber-500" />}
                            <span>{thr.thread_code}</span>
                          </span>
                          <HacosStatusBadge label={thr.department_scope} tone="slate" />
                        </div>
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{thr.title}</p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          {thr.message_count ?? 0} messages
                          {thr.last_message_at ? ` • ${formatTimestamp(thr.last_message_at)}` : ''}
                        </p>
                      </button>
                    ))
                  )}
                </div>
              </HacosDataPanel>
            </div>

            <div className="lg:col-span-2 min-w-0">
              <HacosDataPanel
                title="Chief of Staff Dialogue"
                description="Ask questions, upload files, attach links, dictate or record voice notes, and review approvals."
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    {activeThread && (
                      <HacosStatusBadge
                        label={activeThread.is_private !== false ? 'Private (CEO/Owner)' : 'Shared Scoped'}
                        tone={activeThread.is_private !== false ? 'amber' : 'slate'}
                      />
                    )}
                    {canReadAudit && (
                      <button
                        type="button"
                        onClick={() => setShowTechnicalDetails(v => !v)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {showTechnicalDetails ? 'Hide Technical' : 'Technical'}
                      </button>
                    )}
                  </div>
                }
              >
                {!selectedThreadId ? (
                  <HacosEmptyState title="Select a thread" description="Choose or create a thread on the left to consult Chief of Staff." />
                ) : (
                  <div className="space-y-4">
                    {canGenerateBriefs && (
                      <div className="flex flex-wrap gap-1.5 pb-1">
                        {[
                          { label: 'Current Staff', prompt: 'How many staff do we currently have?' },
                          { label: 'Staffing Gap', prompt: 'How many staff do we need?' },
                          { label: 'Financial Position', prompt: 'What is our current financial position?' },
                          { label: 'Pending Approvals', prompt: 'What approvals are waiting for me?' },
                          { label: 'Overdue Tasks', prompt: 'What tasks are overdue?' },
                          { label: 'NIN/BVN & Services Audit', prompt: 'Audit our NIN/BVN integration.' },
                        ].map(q => (
                          <button
                            key={q.label}
                            type="button"
                            disabled={sendingChat}
                            onClick={() => sendCosPrompt(q.prompt)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-500/20 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition disabled:opacity-50"
                          >
                            {q.label}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="space-y-3 max-h-[32rem] overflow-y-auto pr-1">
                      {loadingMessages ? (
                        <HacosLoadingState label="Loading conversation..." />
                      ) : threadMessages.length === 0 && !sendingChat ? (
                        <p className="text-xs text-slate-500 py-8 text-center">
                          No messages yet. Click a quick briefing button above, attach a document/link, or message Chief of Staff below.
                        </p>
                      ) : (
                        threadMessages.map(msg => {
                          const preview = msg.action_preview;
                          return (
                            <div
                              key={msg.id}
                              className={`p-3 sm:p-3.5 rounded-xl border space-y-2.5 text-xs min-w-0 ${
                                msg.sender_role === 'executive'
                                  ? 'bg-indigo-50/70 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 sm:ml-6'
                                  : msg.routing_mode === 'policy_refusal'
                                  ? 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 sm:mr-6'
                                  : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 sm:mr-6'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2 min-w-0">
                                  <span className="font-bold text-slate-900 dark:text-white">
                                    {msg.sender_role === 'executive' ? msg.sender_name || 'CEO / Executive' : 'Chief of Staff'}
                                  </span>
                                  {msg.created_at && (
                                    <span className="text-[10px] text-slate-500 tabular-nums">
                                      {formatTimestamp(msg.created_at)}
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {msg.response_language && msg.response_language !== 'en' && (
                                    <HacosStatusBadge label={`Lang: ${msg.response_language.toUpperCase()}`} tone="indigo" />
                                  )}
                                  {msg.sender_role !== 'executive' && msg.model_invocation_status === 'unavailable_disclosed' && !showTechnicalDetails && (
                                    <HacosStatusBadge label="Live Records" tone="slate" />
                                  )}
                                  {showTechnicalDetails && canReadAudit && (
                                    <>
                                      {msg.action_preview && typeof msg.action_preview === 'object' && 'response_mode' in msg.action_preview && (
                                        <HacosStatusBadge
                                          label={`Mode: ${String((msg.action_preview as Record<string, unknown>).response_mode)}`}
                                          tone={String((msg.action_preview as Record<string, unknown>).response_mode) === 'technical' ? 'indigo' : 'emerald'}
                                        />
                                      )}
                                      <HacosStatusBadge label={msg.routing_mode} tone={msg.routing_mode === 'policy_refusal' ? 'red' : 'indigo'} />
                                      {msg.model_invocation_status && (
                                        <HacosStatusBadge label={msg.model_invocation_status} tone="slate" />
                                      )}
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleCopyMessage(msg.id, msg.message_text)}
                                    className="px-1.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-800 text-[10px] text-slate-600 dark:text-slate-300 flex items-center gap-1"
                                    title="Copy message text"
                                  >
                                    {copiedMsgId === msg.id ? (
                                      <>
                                        <Check className="w-3 h-3 text-emerald-600" />
                                        <span>Copied</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3" />
                                        <span className="hidden sm:inline">Copy</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              </div>

                              {msg.sender_role === 'executive' ? (
                                <p className="whitespace-pre-line break-words text-slate-800 dark:text-slate-200 leading-relaxed">
                                  {msg.message_text}
                                </p>
                              ) : (
                                <SafeExecutiveMarkdown text={msg.message_text} />
                              )}

                              {/* Sent Attachments */}
                              {msg.attachments && msg.attachments.length > 0 && (
                                <div className="flex flex-wrap gap-2 pt-1">
                                  {msg.attachments.map(att => (
                                    <div
                                      key={att.id}
                                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] max-w-full"
                                    >
                                      <Paperclip className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                                      <div className="min-w-0">
                                        <p className="font-semibold text-slate-800 dark:text-slate-200 truncate max-w-[180px] sm:max-w-[240px]">
                                          {att.original_filename}
                                        </p>
                                        <p className="text-[10px] text-slate-500">
                                          {att.file_category} &bull; {att.extraction_status}
                                          {att.metadata?.total_entries !== undefined ? ` • ${att.metadata.total_entries} entries` : ''}
                                          {att.metadata?.page_count !== undefined ? ` • ${att.metadata.page_count}p` : ''}
                                        </p>
                                      </div>
                                      <button
                                        type="button"
                                        disabled={downloadingAttId === att.id}
                                        onClick={() => handleDownloadAttachment(att)}
                                        className="p-1.5 rounded-md hover:bg-indigo-50 dark:hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 shrink-0"
                                        title={`Download ${att.original_filename}`}
                                      >
                                        {downloadingAttId === att.id ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                          <Download className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* Submitted External Links */}
                              {msg.submitted_urls && msg.submitted_urls.length > 0 && (
                                <div className="flex flex-wrap gap-2 pt-1">
                                  {msg.submitted_urls.map((lnk, idx) => (
                                    <a
                                      key={idx}
                                      href={/^https?:\/\//i.test(lnk.url) ? lnk.url : '#'}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="flex items-start gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-500/30 hover:border-indigo-400 text-[11px] max-w-full"
                                    >
                                      <ExternalLink className="w-3.5 h-3.5 text-indigo-500 mt-0.5 shrink-0" />
                                      <div className="min-w-0">
                                        <p className="font-semibold text-indigo-700 dark:text-indigo-300 truncate max-w-[220px]">
                                          {lnk.title || lnk.domain || lnk.url}
                                        </p>
                                        <p className="text-[10px] text-slate-500 truncate max-w-[220px]">
                                          {lnk.ok ? `${lnk.domain || ''} • HTTP ${lnk.http_status || 200}` : lnk.error || 'Blocked/unreachable'}
                                        </p>
                                      </div>
                                    </a>
                                  ))}
                                </div>
                              )}

                              {/* Structured Plain-English Action Previews */}
                              {preview?.type === 'task_created' && preview.task && (
                                <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 space-y-1">
                                  <p className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                                    Task Created: {preview.task.title}
                                  </p>
                                  <p className="text-[11px] text-slate-700 dark:text-slate-300">
                                    Department: {preview.task.department_code} &bull; Priority: {preview.task.priority} &bull; Reference: {preview.task.task_code}
                                  </p>
                                </div>
                              )}

                              {preview?.type === 'ai_report' && preview.report && (
                                <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                                  <div><span className="font-semibold text-slate-500">Requested:</span> <span className="text-slate-800 dark:text-slate-200">{preview.report.requested}</span></div>
                                  <div><span className="font-semibold text-emerald-600">Completed:</span> <span className="text-slate-800 dark:text-slate-200">{preview.report.completed}</span></div>
                                  <div><span className="font-semibold text-amber-600">Unfinished:</span> <span className="text-slate-800 dark:text-slate-200">{preview.report.unfinished}</span></div>
                                  <div><span className="font-semibold text-red-600">Blockers:</span> <span className="text-slate-800 dark:text-slate-200">{preview.report.blockers}</span></div>
                                  <div><span className="font-semibold text-indigo-600">Cost:</span> <span className="text-slate-800 dark:text-slate-200">{preview.report.cost_comparison}</span></div>
                                  <div><span className="font-semibold text-slate-500">Needs Review:</span> <span className="text-slate-800 dark:text-slate-200">{preview.report.needs_human_review}</span></div>
                                </div>
                              )}

                              {preview?.type === 'pending_approvals' && preview.approvals?.length > 0 && (
                                <div className="space-y-2">
                                  {preview.approvals.map(apr => (
                                    <div key={apr.id} className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                                      <div className="space-y-0.5">
                                        <p className="font-bold text-slate-900 dark:text-white">
                                          {apr.approval_code} — {apr.plain_summary?.proposed_action || apr.reason}
                                        </p>
                                        <p className="text-slate-600 dark:text-slate-400">
                                          From {apr.plain_summary?.requester || apr.department_code} &bull; {apr.plain_summary?.estimated_cost || 'No cash cost'}
                                        </p>
                                      </div>
                                      {canDecideApprovals && (
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <button
                                            type="button"
                                            disabled={sendingChat}
                                            onClick={() => sendCosPrompt(`Approve ${apr.approval_code}`)}
                                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                                          >
                                            Approve
                                          </button>
                                          <button
                                            type="button"
                                            disabled={sendingChat}
                                            onClick={() => onNavigateSection('approvals')}
                                            className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold"
                                          >
                                            Open Details
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}

                              {preview?.type === 'approval_decision' && preview.decision?.confirmation_required && (
                                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 space-y-2.5 text-[11px]">
                                  <div className="flex items-center gap-1.5 font-bold text-amber-900 dark:text-amber-200">
                                    <HelpCircle className="w-4 h-4 shrink-0" />
                                    <span>Confirmation Required Before Changing Governance State</span>
                                  </div>
                                  {preview.decision.candidates && preview.decision.candidates.length > 0 && canDecideApprovals && (
                                    <div className="space-y-2">
                                      {preview.decision.intent === 'rejected' && (
                                        <input
                                          type="text"
                                          value={confirmRejectNote}
                                          onChange={e => setConfirmRejectNote(e.target.value)}
                                          placeholder="Optional note or reason for declining..."
                                          className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-500/30"
                                        />
                                      )}
                                      {preview.decision.candidates.map(cand => (
                                        <div key={cand.id} className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                          <div>
                                            <p className="font-bold text-slate-900 dark:text-white">
                                              {cand.approval_code} &bull; {cand.plain_summary?.proposed_action || cand.action_type}
                                            </p>
                                            <p className="text-slate-600 dark:text-slate-400">
                                              {cand.plain_summary?.why_needed || cand.reason}
                                            </p>
                                          </div>
                                          <div className="flex items-center gap-1.5 shrink-0">
                                            <button
                                              type="button"
                                              disabled={sendingChat}
                                              onClick={() =>
                                                sendCosPrompt(`Confirm approve ${cand.approval_code}`, {
                                                  confirm_approval_id: cand.id,
                                                  confirm: true,
                                                })
                                              }
                                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                                            >
                                              Confirm Approve
                                            </button>
                                            <button
                                              type="button"
                                              disabled={sendingChat}
                                              onClick={() =>
                                                sendCosPrompt(`Confirm decline ${cand.approval_code}`, {
                                                  confirm_approval_id: cand.id,
                                                  confirm: true,
                                                  note: confirmRejectNote.trim() || 'Declined after executive confirmation',
                                                })
                                              }
                                              className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold"
                                            >
                                              Confirm Decline
                                            </button>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}

                              {preview?.type === 'activation_plan' && preview.safety_locks && (
                                <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5 text-[11px]">
                                  <p className="font-bold text-slate-900 dark:text-white">Current Safety Lock Status (Read-Only Check)</p>
                                  <div className="flex flex-wrap gap-1.5">
                                    <HacosStatusBadge
                                      label={`Customer API: ${preview.safety_locks.customer_api_access_enabled ? 'ON' : 'Locked OFF'}`}
                                      tone={preview.safety_locks.customer_api_access_enabled ? 'emerald' : 'amber'}
                                    />
                                    <HacosStatusBadge
                                      label={`Live Billing: ${preview.safety_locks.live_wallet_billing_enabled ? 'ON' : 'Locked OFF'}`}
                                      tone={preview.safety_locks.live_wallet_billing_enabled ? 'emerald' : 'amber'}
                                    />
                                    <HacosStatusBadge
                                      label={`Runware Resale: ${preview.safety_locks.runware_standalone_api_blocked ? 'Locked Blocked' : 'Open'}`}
                                      tone={preview.safety_locks.runware_standalone_api_blocked ? 'amber' : 'red'}
                                    />
                                  </div>
                                </div>
                              )}

                              {preview?.type === 'payment_issues' && preview.issues?.length > 0 && (
                                <div className="space-y-1.5">
                                  {preview.issues.map((iss, idx) => (
                                    <div key={idx} className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px]">
                                      <span className="font-bold text-slate-900 dark:text-white">{iss.customer_ref}</span> &bull; ₦{iss.amount_ngn} ({iss.status}):{' '}
                                      <span className="text-slate-600 dark:text-slate-300">{iss.plain_explanation}</span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {msg.verified_facts?.length > 0 && (
                                <div className="p-2.5 rounded-lg bg-emerald-50/60 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 space-y-1">
                                  <p className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">Verified Facts</p>
                                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-700 dark:text-slate-300 break-words">
                                    {msg.verified_facts.map((f, idx) => (
                                      <li key={idx}>{f}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {msg.missing_data_gaps?.length > 0 && (
                                <div className="p-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 space-y-1">
                                  <p className="text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">Important Notes &amp; Limitations</p>
                                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-900 dark:text-amber-200 break-words">
                                    {msg.missing_data_gaps.map((g, idx) => (
                                      <li key={idx}>{g}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {showTechnicalDetails && canReadAudit && msg.citations?.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                  {msg.citations.map((c, idx) => (
                                    <span
                                      key={idx}
                                      className="px-2 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[10px] font-mono text-slate-700 dark:text-slate-300 break-all"
                                    >
                                      [{c.type}] {c.ref}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {showTechnicalDetails && canReadAudit && msg.tool_trace?.length > 0 && (
                                <div>
                                  <button
                                    type="button"
                                    onClick={() => setExpandedTraceMsgId(expandedTraceMsgId === msg.id ? null : msg.id)}
                                    className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
                                  >
                                    {expandedTraceMsgId === msg.id ? 'Hide Tool Trace' : `Inspect Tool Trace (${msg.tool_trace.length})`}
                                  </button>
                                  {expandedTraceMsgId === msg.id && (
                                    <div className="mt-1.5 space-y-1 text-[11px] font-mono bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-800 break-words">
                                      {msg.tool_trace.map((tt, idx) => (
                                        <div key={idx} className="text-slate-600 dark:text-slate-400">
                                          {tt.tool} [{tt.status}] ({tt.scope}): {tt.summary}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}

                      {/* Live Streaming Bubble */}
                      {sendingChat && (
                        <div className="p-3.5 rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-500/10 sm:mr-6 space-y-1.5 text-xs">
                          <div className="flex items-center gap-2 font-bold text-indigo-700 dark:text-indigo-300">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Chief of Staff</span>
                            <span className="text-[10px] font-normal text-slate-500">
                              {streamStatusText || 'Responding...'}
                            </span>
                          </div>
                          {streamPreviewText && (
                            <SafeExecutiveMarkdown text={streamPreviewText} />
                          )}
                        </div>
                      )}

                      {/* Failed Message Retry Card (deduped via client_message_id) */}
                      {failedOutgoing && !sendingChat && (
                        <div className="p-3 rounded-xl border border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                          <div className="space-y-0.5 min-w-0">
                            <p className="font-bold text-red-800 dark:text-red-300">Message failed to complete</p>
                            <p className="text-[11px] text-red-700 dark:text-red-200 break-words">{failedOutgoing.error}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              sendCosPrompt(failedOutgoing.text, {
                                attachment_ids: failedOutgoing.attachmentIds,
                                submitted_urls: failedOutgoing.submittedUrls,
                                client_message_id: failedOutgoing.clientMessageId,
                              })
                            }
                            className="min-h-[40px] px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Retry</span>
                          </button>
                        </div>
                      )}

                      <div ref={messagesEndRef} />
                    </div>

                    {canGenerateBriefs && (
                      <HacosCosChatComposer
                        threadId={selectedThreadId}
                        chatInput={chatInput}
                        setChatInput={setChatInput}
                        preferredLanguage={preferredLanguage}
                        setPreferredLanguage={setPreferredLanguage}
                        sendingChat={sendingChat}
                        onStopGenerating={handleStopGenerating}
                        onSend={opts =>
                          sendCosPrompt(opts.text, {
                            attachment_ids: opts.attachmentIds,
                            submitted_urls: opts.submittedUrls,
                          })
                        }
                        draftAttachments={draftAttachments}
                        setDraftAttachments={setDraftAttachments}
                        attachedLinks={attachedLinks}
                        setAttachedLinks={setAttachedLinks}
                      />
                    )}
                  </div>
                )}
              </HacosDataPanel>
            </div>
          </div>
        );
      })()}

      {/* TAB 3: EXECUTIVE BRIEFS & DEPARTMENT REPORTS */}
      {tab === 'briefs_reports' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <HacosDataPanel
            title="Executive Briefings"
            description="Generates verified snapshots and explicitly flags any non-reporting active department."
          >
            {canGenerateBriefs && (
              <form onSubmit={handleGenerateBrief} className="flex flex-wrap items-center gap-2 mb-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <select
                  value={briefPeriodType}
                  onChange={e => setBriefPeriodType(e.target.value as any)}
                  className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs"
                >
                  <option value="daily">Daily Brief</option>
                  <option value="weekly">Weekly Brief</option>
                  <option value="monthly">Monthly Brief</option>
                  <option value="ad_hoc">Ad-Hoc Brief</option>
                </select>
                <input
                  type="text"
                  value={briefPeriodLabel}
                  onChange={e => setBriefPeriodLabel(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                />
                <button
                  type="submit"
                  disabled={generatingBrief}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  {generatingBrief ? 'Generating...' : 'Generate Executive Brief'}
                </button>
              </form>
            )}

            <div className="space-y-3 max-h-[30rem] overflow-y-auto">
              {data.briefs.length === 0 ? (
                <HacosEmptyState title="No briefs generated yet" description="Click Generate Executive Brief to snapshot current operations." />
              ) : (
                data.briefs.map(brf => (
                  <div key={brf.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                        {brf.brief_code} ({brf.period_type})
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 tabular-nums">{brf.period_label}</span>
                    </div>
                    <p className="text-slate-800 dark:text-slate-200">{brf.executive_summary}</p>
                    {brf.missing_reports?.length > 0 && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-300">
                        Missing Reports ({brf.missing_reports.length}):{' '}
                        {brf.missing_reports.map(m => m.dept_code).join(', ')}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </HacosDataPanel>

          <HacosDataPanel
            title="Department Status Reports"
            description="Structured department submissions; red-risk filings automatically trigger executive alerts."
          >
            {canManageTasks && (
              <form onSubmit={handleSubmitReport} className="space-y-2.5 mb-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={reportDept}
                    onChange={e => setReportDept(e.target.value)}
                    className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    {data.departments.map(d => (
                      <option key={d.dept_code} value={d.dept_code}>
                        {d.dept_code} — {d.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={reportRisk}
                    onChange={e => setReportRisk(e.target.value as any)}
                    className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    <option value="green">Risk: Green (Healthy)</option>
                    <option value="amber">Risk: Amber (Watch)</option>
                    <option value="red">Risk: Red (Triggers Alert)</option>
                  </select>
                </div>
                <textarea
                  value={reportSummary}
                  onChange={e => setReportSummary(e.target.value)}
                  rows={2}
                  placeholder="Department highlights, SLA status, and blockers..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs"
                  required
                />
                <button
                  type="submit"
                  disabled={submittingReport}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                >
                  {submittingReport ? 'Submitting...' : 'Submit Dept Report'}
                </button>
              </form>
            )}

            <div className="space-y-2.5 max-h-96 overflow-y-auto">
              {data.department_reports.length === 0 ? (
                <HacosEmptyState title="No department reports submitted" description="Department reports filed today appear here." />
              ) : (
                data.department_reports.map(r => (
                  <div key={r.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {r.department_code} &bull; {r.report_code}
                      </span>
                      <HacosStatusBadge label={r.risk_status} tone={statusTone(r.risk_status)} />
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">{r.summary}</p>
                    <p className="text-[10px] text-slate-500">
                      Period: {r.period_label} ({r.period_type}) &bull; By {r.submitted_by_name || 'Staff'}
                    </p>
                  </div>
                ))
              )}
            </div>
          </HacosDataPanel>
        </div>
      )}

      {/* TAB 4: TASKS & ESCALATIONS */}
      {tab === 'tasks' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {canManageTasks && (
            <HacosDataPanel title="Assign Department Task" description="Create tracked operational tasks scoped to corporate units.">
              <form onSubmit={handleCreateTask} className="space-y-3 text-xs">
                <input
                  type="text"
                  value={newTaskTitle}
                  onChange={e => setNewTaskTitle(e.target.value)}
                  placeholder="Task title"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  required
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={newTaskDept}
                    onChange={e => setNewTaskDept(e.target.value)}
                    className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  >
                    {data.departments.map(d => (
                      <option key={d.dept_code} value={d.dept_code}>{d.dept_code}</option>
                    ))}
                  </select>
                  <select
                    value={newTaskPriority}
                    onChange={e => setNewTaskPriority(e.target.value as any)}
                    className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>
                <textarea
                  value={newTaskDesc}
                  onChange={e => setNewTaskDesc(e.target.value)}
                  rows={3}
                  placeholder="Deliverable details & acceptance criteria..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                />
                <button
                  type="submit"
                  disabled={savingTask}
                  className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
                >
                  {savingTask ? 'Creating...' : 'Create Task'}
                </button>
              </form>
            </HacosDataPanel>
          )}

          <div className={canManageTasks ? 'lg:col-span-2' : 'lg:col-span-3'}>
            <HacosDataPanel
              title="Task & Escalation Board"
              description="Escalating a task automatically opens an executive alert."
              actions={
                <div className="flex items-center gap-2">
                  <select
                    value={taskFilterDept}
                    onChange={e => setTaskFilterDept(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    <option value="">All Depts</option>
                    {data.departments.map(d => (
                      <option key={d.dept_code} value={d.dept_code}>{d.dept_code}</option>
                    ))}
                  </select>
                  <select
                    value={taskFilterStatus}
                    onChange={e => setTaskFilterStatus(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    <option value="">All Statuses</option>
                    <option value="open">Open</option>
                    <option value="in_progress">In Progress</option>
                    <option value="escalated">Escalated</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
              }
            >
              {escalatingTaskId && (
                <form onSubmit={handleEscalateTask} className="mb-4 p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 space-y-2 text-xs">
                  <p className="font-bold text-red-700 dark:text-red-300">Escalate Task to Executive Alert</p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={escalateReason}
                      onChange={e => setEscalateReason(e.target.value)}
                      placeholder="Escalation reason..."
                      className="flex-1 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-red-200 dark:border-red-500/30"
                      required
                    />
                    <button type="submit" className="px-3 py-1.5 rounded-xl bg-red-600 text-white font-semibold">
                      Escalate
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEscalatingTaskId(null);
                        setEscalateReason('');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {filteredTasks.length === 0 ? (
                <HacosEmptyState title="No matching tasks" description="Create a department task or adjust filters." />
              ) : (
                <div className="space-y-2.5">
                  {filteredTasks.map(task => (
                    <div key={task.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{task.task_code}</span>
                          <HacosStatusBadge label={task.department_code} tone="slate" />
                          <HacosStatusBadge label={task.priority} tone={severityTone(task.priority)} />
                          <HacosStatusBadge label={task.status} tone={statusTone(task.status)} />
                        </div>
                        <p className="font-bold text-slate-900 dark:text-white">{task.title}</p>
                        {task.escalation_reason && (
                          <p className="text-[11px] text-red-600 dark:text-red-400">Escalated: {task.escalation_reason}</p>
                        )}
                      </div>

                      {canManageTasks && task.status !== 'completed' && task.status !== 'cancelled' && (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {task.status === 'open' && (
                            <button
                              type="button"
                              onClick={() => handleTaskStatus(task.id, 'in_progress')}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white font-semibold"
                            >
                              Start
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleTaskStatus(task.id, 'completed')}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                          >
                            Complete
                          </button>
                          {task.status !== 'escalated' && (
                            <button
                              type="button"
                              onClick={() => setEscalatingTaskId(task.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold"
                            >
                              Escalate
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
        </div>
      )}

      {/* TAB 5: DECISIONS & ALERTS */}
      {tab === 'decisions_alerts' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <HacosDataPanel
            title="Executive Decisions Ledger"
            description="Records governance decisions, optionally verified via SHA-256 approval payload integrity."
          >
            {canManage && (
              <form onSubmit={handleRecordDecision} className="space-y-2.5 mb-4 pb-4 border-b border-slate-200 dark:border-slate-800 text-xs">
                <input
                  type="text"
                  value={decTitle}
                  onChange={e => setDecTitle(e.target.value)}
                  placeholder="Decision title"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  required
                />
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={decDept}
                    onChange={e => setDecDept(e.target.value)}
                    className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  >
                    {data.departments.map(d => (
                      <option key={d.dept_code} value={d.dept_code}>{d.dept_code}</option>
                    ))}
                  </select>
                  <select
                    value={decRisk}
                    onChange={e => setDecRisk(e.target.value as any)}
                    className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  >
                    <option value="low">Low Risk</option>
                    <option value="medium">Medium Risk</option>
                    <option value="high">High Risk</option>
                    <option value="critical">Critical (CEO)</option>
                  </select>
                  <select
                    value={decStatus}
                    onChange={e => setDecStatus(e.target.value as any)}
                    className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  >
                    <option value="proposed">Proposed</option>
                    <option value="awaiting_approval">Awaiting Approval</option>
                    <option value="approved">Approved</option>
                    <option value="executed">Executed</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
                <select
                  value={decApprovalId}
                  onChange={e => setDecApprovalId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                >
                  <option value="">No linked approval record (optional)</option>
                  {data.approvals_available.map(a => (
                    <option key={a.id} value={a.id}>
                      {a.approval_code} ({a.action_type} &bull; {a.status} &bull; Tier {a.tier})
                    </option>
                  ))}
                </select>
                <textarea
                  value={decSummary}
                  onChange={e => setDecSummary(e.target.value)}
                  rows={2}
                  placeholder="Executive rationale & impact summary..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  required
                />
                <button
                  type="submit"
                  disabled={savingDecision}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  <span>{savingDecision ? 'Recording...' : 'Record Decision'}</span>
                </button>
              </form>
            )}

            <div className="space-y-2.5 max-h-96 overflow-y-auto">
              {data.decisions.length === 0 ? (
                <HacosEmptyState title="No executive decisions recorded" description="Decisions linked to governance approvals appear here." />
              ) : (
                data.decisions.map(dec => (
                  <div key={dec.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                        {dec.decision_code} ({dec.department_code})
                      </span>
                      <div className="flex items-center gap-1.5">
                        <HacosStatusBadge label={dec.risk_level} tone={severityTone(dec.risk_level)} />
                        <HacosStatusBadge label={dec.status} tone={statusTone(dec.status)} />
                      </div>
                    </div>
                    <p className="font-bold text-slate-900 dark:text-white">{dec.title}</p>
                    <p className="text-slate-600 dark:text-slate-400">{dec.decision_summary}</p>
                    {dec.approval_id && (
                      <p className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                        Approval Bound: {dec.approval_id}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </HacosDataPanel>

          <HacosDataPanel
            title="Executive Alerts Queue"
            description="Alerts triggered from task escalations, red-risk reports, and governance monitoring."
          >
            {data.alerts.length === 0 ? (
              <HacosEmptyState title="No executive alerts" description="Escalated tasks and red-risk department reports trigger alerts here." />
            ) : (
              <div className="space-y-2.5 max-h-[34rem] overflow-y-auto">
                {data.alerts.map(alt => (
                  <div key={alt.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                        {alt.alert_code} &bull; {alt.department_code}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <HacosStatusBadge label={alt.severity} tone={severityTone(alt.severity)} />
                        <HacosStatusBadge label={alt.status} tone={statusTone(alt.status)} />
                      </div>
                    </div>
                    <p className="font-bold text-slate-900 dark:text-white">{alt.title}</p>
                    <p className="text-slate-600 dark:text-slate-400">{alt.details}</p>
                    {canManage && alt.status !== 'resolved' && (
                      <div className="flex items-center gap-2 pt-1">
                        {alt.status === 'open' && (
                          <button
                            type="button"
                            onClick={() => handleAckAlert(alt.id, 'acknowledged')}
                            className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold"
                          >
                            Acknowledge
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleAckAlert(alt.id, 'resolved')}
                          className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                        >
                          Resolve
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}
    </div>
  );
}
