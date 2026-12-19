/**
 * @file src/pages/admin/hacos/HacosReportsAutomationPage.tsx
 * Phase T — Executive/Department Reporting, Report Builder, Formula-Safe CSV & PDF Exports,
 * DST-Safe IANA Schedules, Governed Workflow Automation, and Dead-Letter Queue Replay.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  BarChart3,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Mail,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Workflow,
  XCircle,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosAutomationSchedule,
  HacosAutomationWorkflow,
  HacosCapabilities,
  HacosCollectedMetricCell,
  HacosReportingOverviewResponse,
  HacosReportSnapshot,
} from '../../../types/hacos';
import { HacosSummaryCards, HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosReportsAutomationPageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

type SubPanelKey = 'reports' | 'schedules' | 'workflows';

const METRIC_OPTIONS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'active_users', label: 'Active Users' },
  { key: 'settled_revenue_ngn', label: 'Settled Revenue (NGN)' },
  { key: 'customer_wallet_liability_ngn', label: 'Customer Wallet Liability (NGN)' },
  { key: 'total_wallet_balance_ngn', label: 'Total Active Wallets (NGN)' },
  { key: 'accounting_net_revenue_ngn', label: 'Accounting Net Revenue (NGN)' },
  { key: 'paystack_funding_total_ngn', label: 'Paystack Funding Total (NGN)' },
  { key: 'pending_funding_requests', label: 'Pending Funding Requests' },
  { key: 'open_alerts', label: 'Open Executive Alerts' },
  { key: 'pending_approvals', label: 'Pending Approvals' },
  { key: 'department_tasks', label: 'Department Tasks' },
  { key: 'overdue_tasks', label: 'Overdue Tasks' },
  { key: 'project_tasks', label: 'Project Tasks' },
  { key: 'open_finance_discrepancies', label: 'Open Finance Discrepancies' },
  { key: 'pending_correction_proposals', label: 'Pending Finance Proposals' },
  { key: 'last_finance_recon_at', label: 'Last Finance Recon Timestamp' },
  { key: 'latest_finance_brief_code', label: 'Latest Finance Audit Brief' },
  { key: 'commercial_invoices', label: 'Commercial Invoices' },
  { key: 'published_knowledge_docs', label: 'Published Knowledge Docs' },
  { key: 'knowledge_freshness', label: 'Knowledge Freshness (30d)' },
  { key: 'ai_budget_spent_usd', label: 'AI Budget Spent (USD)' },
  { key: 'ai_budget_utilization', label: 'AI Budget Utilization' },
  { key: 'outbound_provider_health', label: 'Outbound Provider Health' },
  { key: 'live_provider_wallet_balances', label: 'External Provider Balances (Optional Feed)' },
];

const TIMEZONE_OPTIONS = ['Africa/Lagos', 'UTC', 'Europe/London', 'America/New_York'];

function parseStructuredField<T>(row: Record<string, any>, directKey: string, jsonKey: string, fallback: T): T {
  const direct = row?.[directKey];
  if (direct !== undefined && direct !== null) {
    return direct as T;
  }
  const raw = row?.[jsonKey];
  if (typeof raw === 'string' && raw.trim() !== '') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function triggerCsvBlobDownload(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function generatePdfForReport(report: HacosReportSnapshot, metrics: Record<string, HacosCollectedMetricCell>, citations: string[]) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = 48;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('HAMBAKTECH HACOS — GOVERNANCE REPORT', 40, y);
  y += 20;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(report.title.slice(0, 88), 40, y);
  y += 16;

  doc.setFontSize(9);
  doc.setTextColor(90, 95, 110);
  doc.text(
    `Code: ${report.report_code}  |  Dept: ${report.department_code}  |  Country: ${report.country_code}  |  Period: ${report.period_key} (${report.timezone})`,
    40,
    y
  );
  y += 14;
  doc.text(`Generated: ${report.created_at}  |  By: ${report.generated_by_name || 'Authorized Operator'}`, 40, y);
  y += 20;

  doc.setTextColor(20, 25, 35);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Collected Source-of-Truth Metrics', 40, y);
  y += 14;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const entries = Object.entries(metrics);
  if (entries.length === 0) {
    doc.text('No metric snapshot recorded.', 40, y);
    y += 14;
  } else {
    for (const [k, cell] of entries) {
      if (y > 760) {
        doc.addPage();
        y = 48;
      }
      const line = `${k}: ${String(cell?.value ?? 'N/A (not collected)')}  [${cell?.status || 'unavailable'} · ${cell?.source || 'unknown'}]`;
      doc.text(line.slice(0, 105), 40, y);
      y += 14;
    }
  }

  y += 10;
  if (y > 760) {
    doc.addPage();
    y = 48;
  }
  doc.setFont('helvetica', 'bold');
  doc.text('Data Sources & Citations', 40, y);
  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.text((citations.length > 0 ? citations.join(', ') : 'None recorded').slice(0, 105), 40, y);

  if (report.snapshot_sha256) {
    y += 16;
    doc.setFontSize(8);
    doc.setTextColor(100, 105, 120);
    doc.text(`Snapshot SHA-256: ${report.snapshot_sha256}`, 40, y);
  }

  const buffer = doc.output('arraybuffer');
  const filename = `${String(report.report_code || 'hacos-report').toLowerCase()}.pdf`;
  doc.save(filename);
  return { bytes: buffer.byteLength, filename };
}

export function HacosReportsAutomationPage({
  actor,
  capabilities,
  refreshSignal,
}: HacosReportsAutomationPageProps) {
  const [data, setData] = useState<HacosReportingOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [activeSubPanel, setActiveSubPanel] = useState<SubPanelKey>('reports');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedReport, setSelectedReport] = useState<HacosReportSnapshot | null>(null);

  // Report Builder State
  const [defTitle, setDefTitle] = useState('');
  const [defAudience, setDefAudience] = useState('executive');
  const [defCadence, setDefCadence] = useState('daily');
  const [defDept, setDefDept] = useState(actor.is_department_scoped ? actor.scoped_departments[0] || 'OPS' : 'EXEC');
  const [defCountry, setDefCountry] = useState((actor.country_scope || 'NG').toUpperCase());
  const [emailRecipient, setEmailRecipient] = useState('');
  const [selectedMetrics, setSelectedMetrics] = useState<string[]>([
    'active_users',
    'settled_revenue_ngn',
    'customer_wallet_liability_ngn',
    'open_finance_discrepancies',
    'open_alerts',
    'pending_approvals',
    'overdue_tasks',
    'ai_budget_utilization',
  ]);
  const [reportPeriodKey, setReportPeriodKey] = useState(new Date().toISOString().slice(0, 10));
  const [reportTz, setReportTz] = useState('Africa/Lagos');

  // Schedule Form State
  const [schedName, setSchedName] = useState('');
  const [schedTargetId, setSchedTargetId] = useState('hrd_exec_daily');
  const [schedDept, setSchedDept] = useState(actor.is_department_scoped ? actor.scoped_departments[0] || 'OPS' : 'EXEC');
  const [schedCadence, setSchedCadence] = useState<'daily' | 'weekly' | 'monthly' | 'interval_minutes'>('daily');
  const [schedTz, setSchedTz] = useState('Africa/Lagos');
  const [schedHour, setSchedHour] = useState('8');
  const [schedMinute, setSchedMinute] = useState('0');
  const [schedMissedPolicy, setSchedMissedPolicy] = useState<'run_once_catchup' | 'skip_to_next'>('run_once_catchup');

  // Workflow Form State
  const [wfName, setWfName] = useState('');
  const [wfDept, setWfDept] = useState(actor.is_department_scoped ? actor.scoped_departments[0] || 'OPS' : 'OPS');
  const [wfActionType, setWfActionType] = useState('ops_sla_escalation_review');
  const [wfRequiresApproval, setWfRequiresApproval] = useState(true);
  const [wfApprovalTier, setWfApprovalTier] = useState('2');
  const [wfAiGoverned, setWfAiGoverned] = useState(false);
  const [wfBudgetCap, setWfBudgetCap] = useState('0.25');

  const canBuildReports = Boolean(capabilities.can_build_reports ?? hasHacosPermission(actor, 'hacos.reports.build'));
  const canExportReports = Boolean(capabilities.can_export_reports ?? hasHacosPermission(actor, 'hacos.reports.export'));
  const canManageSchedules = Boolean(capabilities.can_manage_schedules ?? hasHacosPermission(actor, 'hacos.schedules.manage'));
  const canManageAutomation = Boolean(capabilities.can_manage_automation ?? hasHacosPermission(actor, 'hacos.automation.manage'));
  const canExecuteAutomation = Boolean(capabilities.can_execute_automation ?? hasHacosPermission(actor, 'hacos.automation.execute'));
  const canManageDeadLetters = Boolean(capabilities.can_manage_dead_letters ?? hasHacosPermission(actor, 'hacos.dead_letters.manage'));

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getReportingOverview();
      setData(res);
      if (res.definitions?.[0] && !res.definitions.some(d => d.id === schedTargetId)) {
        setSchedTargetId(res.definitions[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load Phase T Reporting & Automation data.');
    } finally {
      setLoading(false);
    }
  }, [schedTargetId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const toggleMetric = (key: string) => {
    setSelectedMetrics(prev =>
      prev.includes(key) ? prev.filter(item => item !== key) : [...prev, key]
    );
  };

  const handleSaveDefinition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!defTitle.trim()) return;
    setBusyId('save-def');
    setFeedback(null);
    try {
      const res = await hacosApi.saveReportDefinition({
        title: defTitle.trim(),
        audience: defAudience,
        cadence: defCadence,
        department_code: defDept,
        country_code: defCountry,
        selected_metrics: selectedMetrics,
      });
      setDefTitle('');
      setFeedback({ type: 'success', text: `Report definition ${res.definition.definition_code} saved.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to save report definition.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleGenerateCustomReport = async (definitionId?: string) => {
    setBusyId(definitionId ? `gen-${definitionId}` : 'gen-custom');
    setFeedback(null);
    try {
      const res = await hacosApi.generateReport(
        definitionId
          ? { definition_id: definitionId, period_key: reportPeriodKey, timezone: reportTz, country_code: defCountry }
          : {
              title: defTitle.trim() || `${defDept} Custom Governance Snapshot (${reportPeriodKey})`,
              audience: defAudience,
              department_code: defDept,
              country_code: defCountry,
              period_key: reportPeriodKey,
              timezone: reportTz,
              selected_metrics: selectedMetrics,
            }
      );
      setSelectedReport(res.report);
      setFeedback({
        type: 'success',
        text: `Immutable report ${res.report.report_code} generated for ${res.report.department_code} / ${res.report.country_code}.`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Report generation failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = async (report: HacosReportSnapshot, format: 'csv' | 'pdf') => {
    setBusyId(`exp-${format}-${report.id}`);
    setFeedback(null);
    try {
      if (format === 'csv') {
        const exported = await hacosApi.exportReport(report.id, 'csv');
        triggerCsvBlobDownload(exported.filename, exported.csv_content);
        setFeedback({ type: 'success', text: `Downloaded formula-safe CSV (${exported.filename}, ${exported.file_size_bytes ?? exported.csv_content.length} bytes).` });
      } else {
        // Honest PDF flow: fetch snapshot via pdf_prepare (does not increment export_count),
        // render PDF bytes in browser, then confirm real byte count via confirm-export.
        const prepared = await hacosApi.exportReport(report.id, 'pdf_prepare');
        const snap = prepared.report || report;
        const metrics = parseStructuredField<Record<string, HacosCollectedMetricCell>>(
          snap as any,
          'metrics_snapshot',
          'metrics_snapshot_json',
          {}
        );
        const citations = parseStructuredField<string[]>(snap as any, 'citations', 'citations_json', []);
        const rendered = generatePdfForReport(snap, metrics, citations);
        if (rendered.bytes > 0) {
          await hacosApi.confirmReportExport(snap.id, {
            format: 'pdf',
            file_size_bytes: rendered.bytes,
            sha256_hash: snap.snapshot_sha256 || undefined,
          });
        }
        setFeedback({ type: 'success', text: `Confirmed PDF export (${rendered.filename}, ${rendered.bytes.toLocaleString()} bytes).` });
      }
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || `Failed to export ${format.toUpperCase()}.` });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeliverEmail = async (e: React.FormEvent, report: HacosReportSnapshot) => {
    e.preventDefault();
    const rec = emailRecipient.trim();
    if (!rec) return;
    setBusyId(`email-${report.id}`);
    setFeedback(null);
    try {
      const res = await hacosApi.deliverReportEmail(report.id, { recipient_email: rec });
      if (res.delivered) {
        setFeedback({ type: 'success', text: `Report ${report.report_code} delivered to ${rec} via SMTP.` });
        setEmailRecipient('');
      } else {
        setFeedback({
          type: 'error',
          text: `Report email NOT delivered (status: ${res.status}). ${res.delivery?.error_message || 'Check SMTP configuration.'}`,
        });
      }
      setSelectedReport(res.report || report);
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Report email delivery failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedName.trim()) return;
    setBusyId('save-sched');
    setFeedback(null);
    try {
      const res = await hacosApi.saveAutomationSchedule({
        name: schedName.trim(),
        target_id: schedTargetId,
        department_code: schedDept,
        cadence: schedCadence,
        timezone: schedTz,
        run_hour: Number(schedHour || 8),
        run_minute: Number(schedMinute || 0),
        missed_job_policy: schedMissedPolicy,
      });
      setSchedName('');
      setFeedback({
        type: 'success',
        text: `Schedule ${res.schedule.schedule_code} saved (${res.schedule.timezone}). Next run UTC: ${res.schedule.next_run_at_utc || 'Pending'}`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to save schedule.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleRunSchedule = async (sched: HacosAutomationSchedule) => {
    setBusyId(`run-sched-${sched.id}`);
    setFeedback(null);
    try {
      const res = await hacosApi.runAutomationSchedule(sched.id);
      if (res.duplicate_blocked) {
        setFeedback({ type: 'error', text: res.message || `Duplicate trigger blocked for window ${res.window_key}.` });
      } else if (res.skipped_missed_window) {
        setFeedback({ type: 'success', text: `Missed window ${res.window_key} skipped under skip_to_next policy.` });
      } else {
        setFeedback({
          type: 'success',
          text: `Schedule ${sched.schedule_code} dispatched for window ${res.window_key}${res.catchup_recovered ? ' (catch-up recovered)' : ''}.`,
        });
      }
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to dispatch schedule.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim()) return;
    setBusyId('save-wf');
    setFeedback(null);
    try {
      const res = await hacosApi.saveAutomationWorkflow({
        name: wfName.trim(),
        department_code: wfDept,
        action_type: wfActionType.trim(),
        requires_approval: wfRequiresApproval,
        approval_tier: Number(wfApprovalTier || 2),
        ai_governed: wfAiGoverned,
        ai_guardrail_mode: wfAiGoverned ? 'approval_required' : 'advisory_only',
        budget_cap_usd: Number(wfBudgetCap || 0.25),
      });
      setWfName('');
      setFeedback({ type: 'success', text: `Workflow ${res.workflow.workflow_code} v${res.workflow.version} saved.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to save workflow.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleExecuteWorkflow = async (wf: HacosAutomationWorkflow, simulateFailure = false) => {
    setBusyId(`exec-wf-${wf.id}-${simulateFailure ? 'fail' : 'ok'}`);
    setFeedback(null);
    try {
      const res = await hacosApi.executeAutomationWorkflow(wf.id, {
        input: { department_code: wf.department_code, period_key: reportPeriodKey },
        estimated_cost_usd: wf.ai_governed ? Math.min(0.1, Number(wf.budget_cap_usd || 0.1)) : 0,
        simulate_failure: simulateFailure,
      });
      if (res.approval_required) {
        setFeedback({
          type: 'success',
          text: `Workflow ${wf.workflow_code} gated behind Tier ${wf.approval_tier} approval (${String(res.approval?.approval_code || res.run?.approval_id || 'Pending')}).`,
        });
      } else if (res.dead_lettered) {
        setFeedback({
          type: 'error',
          text: `Workflow run exhausted retry policy and moved to Dead-Letter Queue (${res.dead_letter?.dlq_code || 'DLQ'}).`,
        });
      } else {
        setFeedback({
          type: 'success',
          text: `Workflow ${wf.workflow_code} completed safely (${res.run?.run_code || 'run recorded'}).`,
        });
      }
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Workflow execution blocked or failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleReplayDlq = async (dlqId: string, action: 'replay' | 'discard') => {
    setBusyId(`dlq-${action}-${dlqId}`);
    setFeedback(null);
    try {
      const res = await hacosApi.replayDeadLetter(dlqId, { action });
      setFeedback({
        type: 'success',
        text:
          action === 'replay'
            ? `Dead-letter ${res.dead_letter.dlq_code} replayed as ${res.replayed_run?.run_code || 'new run'}.`
            : `Dead-letter ${res.dead_letter.dlq_code} marked ${res.dead_letter.status}.`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to process dead-letter action.' });
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) {
    return <HacosLoadingState label="Loading Phase T Reporting, Schedules & Automation..." />;
  }

  if (error || !data) {
    return <HacosErrorState message={error || 'Unable to load Phase T overview.'} onRetry={loadOverview} />;
  }

  const summaryItems: HacosSummaryCardItem[] = [
    {
      id: 'defs',
      label: 'Report Definitions',
      value: data.summary.definitions,
      helper: 'Saved templates & builders',
      icon: FileText,
      tone: 'indigo',
    },
    {
      id: 'snaps',
      label: 'Immutable Snapshots',
      value: data.summary.reports,
      helper: 'CSV/PDF export ready',
      icon: BarChart3,
      tone: 'emerald',
    },
    {
      id: 'scheds',
      label: 'Active Schedules',
      value: data.summary.active_schedules,
      helper: 'IANA DST-safe windows',
      icon: Clock,
      tone: 'amber',
    },
    {
      id: 'wfs',
      label: 'Governed Workflows',
      value: `${data.summary.workflows} · ${data.summary.open_dead_letters} DLQ`,
      helper: `${data.summary.runs} total runs logged`,
      icon: Workflow,
      tone: data.summary.open_dead_letters > 0 ? 'amber' : 'default',
    },
  ];

  const liveMetricsEntries = Object.entries(data.live_snapshot?.metrics || {});

  return (
    <div className="space-y-5">
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-[11px] font-semibold underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      <div className="bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-2 font-mono">
          <span>SOURCE: {data.live_snapshot?.department_code || 'ALL'}</span>
          <span>·</span>
          <span>COUNTRY: {data.live_snapshot?.country_code || 'NG'}</span>
          <span>·</span>
          <span>
            UNATTENDED CRON WORKER:{' '}
            {data.cron_worker_enabled ? 'ACTIVE (SCHEDULED)' : 'GOVERNED DISPATCH ONLY (CRON PAUSED)'}
          </span>
        </div>
        {actor.is_read_only && (
          <span className="font-mono text-amber-600 dark:text-amber-400">READ-ONLY MODE: EXPORTS & MUTATIONS SCOPED</span>
        )}
      </div>

      <HacosSummaryCards items={summaryItems} />

      {/* Live Grounded Telemetry Strip */}
      <HacosDataPanel
        title="Live Grounded Source Metrics"
        description={`Collected ${data.live_snapshot?.collected_at_utc || 'now'} · Missing external feeds are explicitly marked N/A (not collected)`}
        actions={
          <button
            type="button"
            onClick={loadOverview}
            className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Feed</span>
          </button>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {liveMetricsEntries.map(([key, cell]) => (
            <div
              key={key}
              className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                  {key.replace(/_/g, ' ')}
                </span>
                <span
                  className={`text-[10px] font-mono ${
                    cell.status === 'collected' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {cell.status}
                </span>
              </div>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
                {String(cell.value)}
              </p>
              <p className="text-[10px] font-mono text-slate-400 truncate">{cell.source}</p>
            </div>
          ))}
        </div>
      </HacosDataPanel>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { key: 'reports' as const, label: 'Report Builder & Saved Exports', icon: FileSpreadsheet },
          { key: 'schedules' as const, label: 'IANA DST-Safe Schedules', icon: Clock },
          { key: 'workflows' as const, label: 'Workflow Automation & Dead-Letter Queue', icon: Workflow },
        ].map(tab => {
          const Icon = tab.icon;
          const active = activeSubPanel === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveSubPanel(tab.key)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition ${
                active
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* PANEL 1: REPORT BUILDER & SAVED REPORTS */}
      {activeSubPanel === 'reports' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 space-y-5">
            <HacosDataPanel
              title="Custom Report Builder"
              description="Build reusable executive or department definitions and generate immutable snapshots"
            >
              {canBuildReports ? (
                <form onSubmit={handleSaveDefinition} className="space-y-3.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Report Title
                    </label>
                    <input
                      type="text"
                      value={defTitle}
                      onChange={e => setDefTitle(e.target.value)}
                      placeholder="e.g. Executive Daily Treasury & Operations Digest"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Audience</label>
                      <select
                        value={defAudience}
                        onChange={e => setDefAudience(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        <option value="executive">Executive</option>
                        <option value="finance">Finance</option>
                        <option value="operations">Operations</option>
                        <option value="compliance">Compliance</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Cadence</label>
                      <select
                        value={defCadence}
                        onChange={e => setDefCadence(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                        <option value="monthly">Monthly</option>
                        <option value="custom">Custom</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Department</label>
                      <input
                        type="text"
                        value={defDept}
                        onChange={e => setDefDept(e.target.value.toUpperCase())}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono uppercase"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Period Key</label>
                      <input
                        type="text"
                        value={reportPeriodKey}
                        onChange={e => setReportPeriodKey(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Country</label>
                      <select
                        value={defCountry}
                        onChange={e => setDefCountry(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                      >
                        <option value="NG">NG (NGN)</option>
                        <option value="GH">GH (GHS)</option>
                        <option value="KE">KE (KES)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Timezone</label>
                      <select
                        value={reportTz}
                        onChange={e => setReportTz(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        {TIMEZONE_OPTIONS.map(tz => (
                          <option key={tz} value={tz}>{tz}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Included Metrics ({selectedMetrics.length})
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-44 overflow-y-auto p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                      {METRIC_OPTIONS.map(opt => (
                        <label key={opt.key} className="flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedMetrics.includes(opt.key)}
                            onChange={() => toggleMetric(opt.key)}
                            className="rounded border-slate-300"
                          />
                          <span className="truncate">{opt.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={!defTitle.trim() || busyId === 'save-def'}
                      className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Save Definition</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleGenerateCustomReport()}
                      disabled={busyId === 'gen-custom'}
                      className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Generate Snapshot Now</span>
                    </button>
                  </div>
                </form>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Read-only role: report builder mutations are disabled (`hacos.reports.build` required).
                </p>
              )}
            </HacosDataPanel>

            <HacosDataPanel title="Saved Definitions" description="One-click immutable snapshot generation from governed templates">
              {data.definitions.length === 0 ? (
                <HacosEmptyState title="No report definitions" description="Create a report definition to standardize reporting." />
              ) : (
                <div className="space-y-2.5">
                  {data.definitions.map(def => (
                    <div
                      key={def.id}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{def.title}</p>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          {def.definition_code} · {def.department_code} · {def.cadence} · {def.audience}
                        </p>
                      </div>
                      {canBuildReports && (
                        <button
                          type="button"
                          onClick={() => handleGenerateCustomReport(def.id)}
                          disabled={busyId === `gen-${def.id}`}
                          className="px-2.5 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 text-[11px] font-semibold shrink-0"
                        >
                          Run
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </HacosDataPanel>
          </div>

          <div className="lg:col-span-7 space-y-5">
            <HacosDataPanel
              title="Immutable Saved Reports"
              description="Audited snapshots with formula-safe CSV and PDF export"
            >
              {data.reports.length === 0 ? (
                <HacosEmptyState
                  title="No saved report snapshots yet"
                  description="Run any report definition or custom builder to generate an audited snapshot."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono uppercase text-slate-500">
                        <th className="py-2 pr-3">Report</th>
                        <th className="py-2 pr-3">Scope</th>
                        <th className="py-2 pr-3">Period</th>
                        <th className="py-2 pr-3">Exports</th>
                        <th className="py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.reports.map(rep => (
                        <tr key={rep.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 pr-3">
                            <button
                              type="button"
                              onClick={() => setSelectedReport(rep)}
                              className="text-left font-semibold text-slate-900 dark:text-white hover:text-indigo-600"
                            >
                              {rep.title}
                            </button>
                            <p className="text-[11px] font-mono text-slate-500">{rep.report_code} · {rep.generated_by_name || 'System'}</p>
                          </td>
                          <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                            {rep.department_code} / {rep.country_code}
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums whitespace-nowrap">
                            {rep.period_key}
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums">{rep.export_count}</td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            {canExportReports && (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleExport(rep, 'csv')}
                                  disabled={busyId === `exp-csv-${rep.id}`}
                                  className="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1"
                                >
                                  <Download className="w-3 h-3" />
                                  <span>CSV</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleExport(rep, 'pdf')}
                                  disabled={busyId === `exp-pdf-${rep.id}`}
                                  className="px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold inline-flex items-center gap-1"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>PDF</span>
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </HacosDataPanel>

            {selectedReport && (
              <HacosDataPanel
                title={`Snapshot Preview: ${selectedReport.report_code}`}
                description={`${selectedReport.title} · ${selectedReport.period_key} (${selectedReport.timezone})`}
                actions={
                  <button
                    type="button"
                    onClick={() => setSelectedReport(null)}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    Close
                  </button>
                }
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500">
                    {selectedReport.snapshot_sha256 && (
                      <span>SHA-256: {selectedReport.snapshot_sha256.slice(0, 20)}…</span>
                    )}
                    <span>
                      Email: {selectedReport.email_delivery_status || 'not_sent'}
                      {selectedReport.last_delivered_at ? ` (${selectedReport.last_delivered_at})` : ''}
                    </span>
                    {selectedReport.linked_finance_brief_id && <span>Linked Finance Brief attached</span>}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    {Object.entries(
                      parseStructuredField<Record<string, HacosCollectedMetricCell>>(
                        selectedReport as any,
                        'metrics_snapshot',
                        'metrics_snapshot_json',
                        {}
                      )
                    ).map(([k, cell]) => (
                      <div key={k} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-800 dark:text-slate-200 truncate">{k}</p>
                          <p className="text-[10px] font-mono text-slate-500 truncate">{cell?.source}</p>
                        </div>
                        <span className={`font-mono tabular-nums font-bold shrink-0 ${cell?.status === 'unavailable' ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-white'}`}>
                          {String(cell?.value ?? 'N/A (not collected)')}
                        </span>
                      </div>
                    ))}
                  </div>
                  {canExportReports && (
                    <form onSubmit={e => handleDeliverEmail(e, selectedReport)} className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
                      <input
                        type="email"
                        required
                        value={emailRecipient}
                        onChange={e => setEmailRecipient(e.target.value)}
                        placeholder="Recipient email for SMTP delivery"
                        className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={busyId === `email-${selectedReport.id}`}
                        className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>Deliver via SMTP</span>
                      </button>
                    </form>
                  )}
                </div>
              </HacosDataPanel>
            )}

            {/* Export & Email Delivery Ledger */}
            <HacosDataPanel
              title="Export & Email Delivery Ledger"
              description="Honest record of confirmed CSV/PDF downloads and live SMTP dispatch attempts."
            >
              {!data.deliveries || data.deliveries.length === 0 ? (
                <HacosEmptyState title="No exports or deliveries logged" description="Export a CSV/PDF or dispatch a report email to populate this ledger." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono uppercase text-slate-500">
                        <th className="py-2 pr-2">Report</th>
                        <th className="py-2 pr-2">Channel</th>
                        <th className="py-2 pr-2">Status</th>
                        <th className="py-2 pr-2">Bytes</th>
                        <th className="py-2">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.deliveries.slice(0, 15).map(dl => (
                        <tr key={dl.id}>
                          <td className="py-2 pr-2 font-mono">{dl.report_code}</td>
                          <td className="py-2 pr-2 font-mono text-[11px] text-slate-500">
                            {dl.channel}{dl.recipient ? ` → ${dl.recipient}` : ''}
                          </td>
                          <td className="py-2 pr-2">
                            <HacosStatusBadge
                              label={dl.status}
                              tone={dl.status === 'sent' || dl.status === 'downloaded' || dl.status === 'generated' ? 'emerald' : dl.status === 'not_configured' ? 'amber' : 'red'}
                            />
                          </td>
                          <td className="py-2 pr-2 font-mono tabular-nums">{Number(dl.file_size_bytes || 0).toLocaleString()}</td>
                          <td className="py-2 font-mono text-[11px] text-slate-500">{String(dl.created_at || '').slice(0, 19).replace('T', ' ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </HacosDataPanel>

            {/* Linked Finance Audit Briefs & Cron SMTP Proofs */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <HacosDataPanel title="Linked Finance Audit Briefs" description="Authoritative Phase N briefs synced to executive reporting.">
                {!data.finance_briefs || data.finance_briefs.length === 0 ? (
                  <HacosEmptyState title="No Finance Audit Briefs" description="Generate a brief in Phase N Finance & Reconciliation." />
                ) : (
                  <div className="space-y-2">
                    {data.finance_briefs.slice(0, 5).map(b => (
                      <div key={b.id} className="p-2.5 rounded-lg border border-indigo-200 dark:border-indigo-800/50 bg-indigo-50/50 dark:bg-indigo-950/20 text-[11px] space-y-1">
                        <div className="flex items-center justify-between font-mono font-bold text-indigo-800 dark:text-indigo-300">
                          <span>{b.brief_code} · {b.period_label}</span>
                          <span>{b.discrepancy_count} disc.</span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 line-clamp-2">{b.summary_text}</p>
                      </div>
                    ))}
                  </div>
                )}
              </HacosDataPanel>

              <HacosDataPanel title="Cron SMTP Delivery Proofs" description="Recent automated accounting_report_logs SMTP records.">
                {!data.smtp_cron_logs || data.smtp_cron_logs.length === 0 ? (
                  <HacosEmptyState title="No cron SMTP logs" description="Automated daily/weekly SMTP logs will appear here." />
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {data.smtp_cron_logs.slice(0, 6).map(log => (
                      <div key={String(log.id)} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono font-bold truncate">{log.report_key}</p>
                          <p className="font-mono text-slate-500 truncate">{log.lagos_report_date} · {log.recipients}</p>
                        </div>
                        <HacosStatusBadge label={log.status} tone={log.status === 'sent' ? 'emerald' : 'amber'} />
                      </div>
                    ))}
                  </div>
                )}
              </HacosDataPanel>
            </div>
          </div>
        </div>
      )}

      {/* PANEL 2: SCHEDULING ENGINE */}
      {activeSubPanel === 'schedules' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5">
            <HacosDataPanel
              title="Create IANA DST-Safe Schedule"
              description="Prevents duplicate same-window triggers and enforces explicit missed-job recovery"
            >
              {canManageSchedules ? (
                <form onSubmit={handleSaveSchedule} className="space-y-3">
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Schedule Name</label>
                    <input
                      type="text"
                      value={schedName}
                      onChange={e => setSchedName(e.target.value)}
                      placeholder="e.g. Daily 08:00 WAT Executive Digest"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Target Definition</label>
                      <select
                        value={schedTargetId}
                        onChange={e => setSchedTargetId(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        {data.definitions.map(d => (
                          <option key={d.id} value={d.id}>{d.definition_code}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Department</label>
                      <input
                        type="text"
                        value={schedDept}
                        onChange={e => setSchedDept(e.target.value.toUpperCase())}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono uppercase"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Cadence</label>
                      <select
                        value={schedCadence}
                        onChange={e => setSchedCadence(e.target.value as any)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                        <option value="monthly">Monthly</option>
                        <option value="interval_minutes">Interval Minutes</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">IANA Timezone</label>
                      <select
                        value={schedTz}
                        onChange={e => setSchedTz(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        {TIMEZONE_OPTIONS.map(tz => (
                          <option key={tz} value={tz}>{tz}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Hour (0–23)</label>
                      <input
                        type="number"
                        min={0}
                        max={23}
                        value={schedHour}
                        onChange={e => setSchedHour(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Minute (0–59)</label>
                      <input
                        type="number"
                        min={0}
                        max={59}
                        value={schedMinute}
                        onChange={e => setSchedMinute(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Missed Policy</label>
                      <select
                        value={schedMissedPolicy}
                        onChange={e => setSchedMissedPolicy(e.target.value as any)}
                        className="w-full px-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        <option value="run_once_catchup">Run Once Catch-Up</option>
                        <option value="skip_to_next">Skip To Next</option>
                      </select>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={!schedName.trim() || busyId === 'save-sched'}
                    className="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    Save Schedule
                  </button>
                </form>
              ) : (
                <p className="text-xs text-slate-500">Schedule management requires `hacos.schedules.manage`.</p>
              )}
            </HacosDataPanel>
          </div>

          <div className="lg:col-span-7">
            <HacosDataPanel
              title="Configured Schedules"
              description="Governed trigger windows with idempotent duplicate protection"
            >
              {data.schedules.length === 0 ? (
                <HacosEmptyState title="No schedules configured" description="Create a reporting or workflow schedule." />
              ) : (
                <div className="space-y-3">
                  {data.schedules.map(sc => (
                    <div
                      key={sc.id}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-white">{sc.name}</span>
                          <HacosStatusBadge label={sc.status} tone={sc.status === 'active' ? 'emerald' : 'slate'} />
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {sc.schedule_code} · {sc.department_code} · {sc.cadence} ({String(sc.run_hour).padStart(2, '0')}:{String(sc.run_minute).padStart(2, '0')} {sc.timezone}) · policy: {sc.missed_job_policy}
                        </p>
                        <p className="text-[11px] font-mono tabular-nums text-slate-500">
                          Next UTC: {sc.next_run_at_utc || 'N/A'} · Last Window: {sc.last_period_window_key || 'None'} · Recovered: {sc.missed_runs_recovered}
                        </p>
                      </div>
                      {canExecuteAutomation && (
                        <button
                          type="button"
                          onClick={() => handleRunSchedule(sc)}
                          disabled={busyId === `run-sched-${sc.id}`}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Dispatch Window</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </HacosDataPanel>
          </div>
        </div>
      )}

      {/* PANEL 3: WORKFLOW AUTOMATION & DEAD-LETTER QUEUE */}
      {activeSubPanel === 'workflows' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5">
              <HacosDataPanel
                title="Register Automation Workflow"
                description="Versioned, approval-gated, retry-bounded workflows with AI hard-blocks"
              >
                {canManageAutomation ? (
                  <form onSubmit={handleSaveWorkflow} className="space-y-3">
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Workflow Name</label>
                      <input
                        type="text"
                        value={wfName}
                        onChange={e => setWfName(e.target.value)}
                        placeholder="e.g. Operations SLA Breach Triage"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold mb-1">Department</label>
                        <input
                          type="text"
                          value={wfDept}
                          onChange={e => setWfDept(e.target.value.toUpperCase())}
                          className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono uppercase"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-1">Action Type</label>
                        <input
                          type="text"
                          value={wfActionType}
                          onChange={e => setWfActionType(e.target.value)}
                          className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold mb-1">Approval Tier</label>
                        <select
                          value={wfApprovalTier}
                          onChange={e => setWfApprovalTier(e.target.value)}
                          className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        >
                          <option value="1">Tier 1 (Low)</option>
                          <option value="2">Tier 2 (Dept Head)</option>
                          <option value="3">Tier 3 (Executive)</option>
                          <option value="4">Tier 4 (CEO Sign-Off)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-1">AI Budget Cap (USD)</label>
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          value={wfBudgetCap}
                          onChange={e => setWfBudgetCap(e.target.value)}
                          className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-4 text-xs">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={wfRequiresApproval}
                          onChange={e => setWfRequiresApproval(e.target.checked)}
                        />
                        <span>Require Governance Approval</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={wfAiGoverned}
                          onChange={e => setWfAiGoverned(e.target.checked)}
                        />
                        <span>AI-Governed Guardrail</span>
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={!wfName.trim() || busyId === 'save-wf'}
                      className="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Save Workflow
                    </button>
                  </form>
                ) : (
                  <p className="text-xs text-slate-500">Workflow configuration requires `hacos.automation.manage`.</p>
                )}
              </HacosDataPanel>
            </div>

            <div className="lg:col-span-7">
              <HacosDataPanel title="Workflow Registry & Governed Execution" description="AI direct wallet, credential, and deploy actions remain hard-blocked">
                {data.workflows.length === 0 ? (
                  <HacosEmptyState title="No workflows registered" description="Register a governed workflow to run controlled automations." />
                ) : (
                  <div className="space-y-3">
                    {data.workflows.map(wf => (
                      <div key={wf.id} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-slate-900 dark:text-white">{wf.name}</span>
                              <HacosStatusBadge
                                label={wf.requires_approval ? `Tier ${wf.approval_tier} Gate` : 'Pre-Authorized'}
                                tone={wf.requires_approval ? 'amber' : 'emerald'}
                              />
                            </div>
                            <p className="text-[11px] font-mono text-slate-500">
                              {wf.workflow_code} v{wf.version} · {wf.department_code} · action: {wf.action_type} · retries: {wf.retry_max_attempts} · AI cap: ${Number(wf.budget_cap_usd || 0).toFixed(2)}
                            </p>
                          </div>
                          {canExecuteAutomation && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleExecuteWorkflow(wf, false)}
                                disabled={busyId === `exec-wf-${wf.id}-ok`}
                                className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center gap-1"
                              >
                                <Play className="w-3 h-3" />
                                <span>Execute</span>
                              </button>
                              {!wf.requires_approval && (
                                <button
                                  type="button"
                                  onClick={() => handleExecuteWorkflow(wf, true)}
                                  disabled={busyId === `exec-wf-${wf.id}-fail`}
                                  className="px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-[11px] font-semibold flex items-center gap-1"
                                >
                                  <ShieldAlert className="w-3 h-3" />
                                  <span>Test DLQ Drill</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </HacosDataPanel>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <HacosDataPanel title="Dead-Letter Queue (Failed Jobs)" description="Bounded retries exhausted; safe operator replay or discard">
              {data.dead_letters.length === 0 ? (
                <HacosEmptyState title="Dead-letter queue clear" description="No failed automation jobs require replay." />
              ) : (
                <div className="space-y-2.5">
                  {data.dead_letters.map(dlq => (
                    <div key={dlq.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold font-mono text-slate-900 dark:text-white">{dlq.dlq_code}</span>
                        <HacosStatusBadge
                          label={dlq.status}
                          tone={dlq.status === 'open' ? 'red' : dlq.status === 'replayed' ? 'emerald' : 'slate'}
                        />
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">{dlq.error_message}</p>
                      <p className="text-[10px] font-mono text-slate-500">
                        {dlq.department_code} · attempts: {dlq.attempt_count} · {dlq.created_at}
                      </p>
                      {dlq.status === 'open' && canManageDeadLetters && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => handleReplayDlq(dlq.id, 'replay')}
                            disabled={busyId === `dlq-replay-${dlq.id}`}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Replay Safely</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReplayDlq(dlq.id, 'discard')}
                            disabled={busyId === `dlq-discard-${dlq.id}`}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <XCircle className="w-3 h-3" />
                            <span>Discard</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </HacosDataPanel>

            <HacosDataPanel title="Recent Automation Runs" description="Idempotent execution ledger with approval linkage">
              {data.runs.length === 0 ? (
                <HacosEmptyState title="No automation runs yet" description="Dispatch a schedule or execute a workflow to trace runs." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono uppercase text-slate-500">
                        <th className="py-2 pr-2">Run</th>
                        <th className="py-2 pr-2">Source</th>
                        <th className="py-2 pr-2">Status</th>
                        <th className="py-2">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.runs.slice(0, 15).map(run => (
                        <tr key={run.id}>
                          <td className="py-2 pr-2 font-mono">{run.run_code}</td>
                          <td className="py-2 pr-2 font-mono text-[11px] text-slate-500">
                            {run.trigger_source} · {run.department_code}
                          </td>
                          <td className="py-2 pr-2">
                            <HacosStatusBadge
                              label={run.status}
                              tone={
                                run.status === 'completed'
                                  ? 'emerald'
                                  : run.status === 'pending_approval'
                                  ? 'amber'
                                  : 'red'
                              }
                            />
                          </td>
                          <td className="py-2 font-mono tabular-nums text-[11px] text-slate-500">
                            {String(run.created_at || '').slice(0, 19).replace('T', ' ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </HacosDataPanel>
          </div>
        </div>
      )}

      {/* Reporting & Automation Audit History */}
      <HacosDataPanel
        title="Reporting & Automation Audit History"
        description="Immutable audit events for report generation, exports, SMTP delivery, schedules, workflows, and DLQ actions."
        actions={<History className="w-4 h-4 text-slate-400" />}
      >
        {!data.audit_history || data.audit_history.length === 0 ? (
          <HacosEmptyState title="No reporting audit events yet" description="Report, schedule, and workflow operations will be logged here." />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
            {data.audit_history.slice(0, 20).map(ev => (
              <div key={ev.id} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                <div className="min-w-0">
                  <p className="font-mono font-bold text-slate-900 dark:text-white truncate">{ev.action}</p>
                  <p className="font-mono text-slate-500 truncate">{ev.actor_email || ev.actor_role || 'system'} · {ev.entity_type}</p>
                </div>
                <div className="text-right shrink-0">
                  <HacosStatusBadge label={ev.outcome} tone={ev.outcome === 'success' ? 'emerald' : 'amber'} />
                  <p className="font-mono text-[10px] text-slate-400 mt-0.5">{String(ev.created_at || '').slice(0, 19).replace('T', ' ')}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </HacosDataPanel>
    </div>
  );
}
export default HacosReportsAutomationPage;
