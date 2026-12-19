/**
 * @file src/pages/admin/hacos/HacosSecurityCompliancePage.tsx
 * HACOS Phase U — Security, Privacy & Compliance Hardening Workbench
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Lock,
  ScanSearch,
  FileCheck2,
  UserCheck,
  Database,
  CheckCircle2,
  Download,
  AlertTriangle,
  Play,
  Users,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosSecurityOverviewResponse,
  HacosAuditChainStatus,
  HacosSyntheticAuditTestResult,
  HacosControlTestSuiteResult,
} from '../../../types/hacos';
import { HacosSummaryCards, type HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import {
  HacosAccessDeniedView,
  HacosEmptyState,
  HacosErrorState,
  HacosLoadingState,
} from '../../../components/hacos/HacosStateViews';

interface HacosSecurityCompliancePageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal?: number;
}

type SecuritySubTab = 'scanner' | 'privacy_flows' | 'compliance' | 'access_reviews' | 'dsar_retention';

export function HacosSecurityCompliancePage({
  actor,
  capabilities,
  refreshSignal = 0,
}: HacosSecurityCompliancePageProps) {
  const canView = capabilities.can_view_security ?? hasHacosPermission(actor, 'hacos.security.view');
  const canManageSec = capabilities.can_manage_security ?? hasHacosPermission(actor, 'hacos.security.manage');
  const canManageComp = capabilities.can_manage_compliance ?? hasHacosPermission(actor, 'hacos.compliance.manage');
  const canManagePriv = capabilities.can_manage_privacy ?? hasHacosPermission(actor, 'hacos.privacy.manage');

  const [tab, setTab] = useState<SecuritySubTab>('scanner');
  const [data, setData] = useState<HacosSecurityOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // DLP & Injection Scan state
  const [scanText, setScanText] = useState('');
  const [scanDest, setScanDest] = useState('ai_vendor');
  const [scanChannel, setScanChannel] = useState('customer_message');
  const [lastScanResult, setLastScanResult] = useState<{
    blocked: boolean;
    code?: string | null;
    source_channel?: string;
    redacted_text: string;
    pii_matches_count: number;
    secret_matches_count: number;
    injection_matches: string[];
  } | null>(null);

  // Audit Ledger Verify & Synthetic Self-Test state
  const [liveAuditReport, setLiveAuditReport] = useState<{
    audit_chain_status: HacosAuditChainStatus;
    evidence_digest_sha256: string;
    generated_at_utc: string;
  } | null>(null);
  const [syntheticTestResult, setSyntheticTestResult] = useState<HacosSyntheticAuditTestResult | null>(null);
  const [controlTestResult, setControlTestResult] = useState<HacosControlTestSuiteResult | null>(null);

  // Privacy Flow form
  const [flowName, setFlowName] = useState('');
  const [flowSource, setFlowSource] = useState('users,transactions');
  const [flowDest, setFlowDest] = useState('ai_vendor');
  const [flowMode, setFlowMode] = useState('strict_redact');

  // Compliance Evidence form (defaults honestly to in_review, requires artifact_ref for verified)
  const [evFramework, setEvFramework] = useState('NDPA_NG');
  const [evControlRef, setEvControlRef] = useState('');
  const [evTitle, setEvTitle] = useState('');
  const [evSummary, setEvSummary] = useState('');
  const [evArtifactRef, setEvArtifactRef] = useState('');
  const [evStatus, setEvStatus] = useState<'in_review' | 'verified' | 'gap_flagged' | 'expired'>('in_review');

  // Access Review form
  const [revTargetType, setRevTargetType] = useState<'human_user' | 'ai_employee' | 'api_account' | 'service_role'>('human_user');
  const [revTargetId, setRevTargetId] = useState('');
  const [revTargetLabel, setRevTargetLabel] = useState('');
  const [revDecision, setRevDecision] = useState<'certified' | 'revoke_recommended' | 'remediate'>('certified');
  const [revSummary, setRevSummary] = useState('');

  // DSAR & Retention form
  const [dsarEmail, setDsarEmail] = useState('');
  const [dsarUserId, setDsarUserId] = useState('');
  const [dsarPreviewJson, setDsarPreviewJson] = useState<string | null>(null);
  const [retType, setRetType] = useState<'anonymize' | 'retention_archive' | 'legal_hold'>('anonymize');
  const [retBasis, setRetBasis] = useState('');

  const loadOverview = useCallback(async () => {
    if (!canView) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getSecurityOverview();
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load Phase U security & compliance posture.');
    } finally {
      setLoading(false);
    }
  }, [canView]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  if (!canView) {
    return (
      <HacosAccessDeniedView
        title="Security & Compliance Access Restricted"
        message="You require hacos.security.view permission to inspect security, privacy, and compliance controls."
      />
    );
  }

  if (loading) {
    return <HacosLoadingState label="Inspecting security, privacy DLP & compliance controls..." />;
  }

  if (error || !data) {
    return <HacosErrorState message={error || 'Unable to load security overview.'} onRetry={loadOverview} />;
  }

  const summaryCards: HacosSummaryCardItem[] = [
    {
      id: 'sec-events',
      label: 'Security Events (Open High)',
      value: `${data.summary.security_events_count} (${data.summary.open_high_critical_events} open)`,
      helper: `${data.summary.ai_vendor_exfiltration_blocks} AI vendor PII blocks`,
      icon: ShieldAlert,
      tone: data.summary.open_high_critical_events > 0 ? 'amber' : 'emerald',
    },
    {
      id: 'sec-flows',
      label: 'Privacy Data Flows',
      value: data.summary.active_privacy_flows,
      helper: 'NDPA minimization & redaction gates',
      icon: Database,
      tone: 'indigo',
    },
    {
      id: 'sec-controls',
      label: 'Verified Controls',
      value: `${data.summary.verified_controls_count} / ${data.summary.total_controls_count}`,
      helper: 'NDPA / CBN / OWASP evidence register',
      icon: FileCheck2,
      tone: 'emerald',
    },
    {
      id: 'sec-audit',
      label: 'Audit Ledger Events',
      value: data.summary.audit_ledger_events_count,
      helper: data.summary.hash_chain_posture,
      icon: ShieldCheck,
      tone: 'default',
    },
  ];

  const handleRunScan = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setActionError(null);
    setBusyKey('scan');
    try {
      const res = await hacosApi.runSecuritySanitizeScan({
        payload_text: scanText,
        destination_type: scanDest,
        source_channel: scanChannel,
      });
      setLastScanResult({
        blocked: res.scan.blocked,
        code: res.scan.block_reason_code,
        source_channel: res.scan.source_channel,
        redacted_text: res.scan.redacted_text,
        pii_matches_count: res.scan.pii_matches_count,
        secret_matches_count: res.scan.secret_matches_count,
        injection_matches: res.scan.injection_matches,
      });
      setNotice('Payload scanned and redacted safely without leaking sensitive values.');
      await loadOverview();
    } catch (err: any) {
      if (err?.details?.scan) {
        setLastScanResult({
          blocked: true,
          code: err.code || err.details.scan.block_reason_code,
          source_channel: err.details.scan.source_channel,
          redacted_text: err.details.scan.redacted_text,
          pii_matches_count: err.details.scan.pii_matches_count,
          secret_matches_count: err.details.scan.secret_matches_count,
          injection_matches: err.details.scan.injection_matches || [],
        });
      }
      setActionError(err?.message || 'Payload blocked by DLP/security scanner.');
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleVerifyLedger = async () => {
    setNotice(null);
    setActionError(null);
    setBusyKey('verify-ledger');
    try {
      const res = await hacosApi.verifyAuditLedger();
      setLiveAuditReport({
        audit_chain_status: res.audit_chain_status,
        evidence_digest_sha256: res.evidence_digest_sha256,
        generated_at_utc: res.generated_at_utc,
      });
      setNotice(
        `Read-only audit verification complete: ${res.audit_chain_status.checked_events} checked, ${res.audit_chain_status.seq_gaps ?? 0} gaps, linkage ${res.audit_chain_status.linkage_verified ? 'intact' : 'BROKEN'}.`
      );
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Audit ledger verification failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRunSyntheticTest = async () => {
    setNotice(null);
    setActionError(null);
    setBusyKey('synthetic-test');
    try {
      const res = await hacosApi.runAuditSelfTest();
      setSyntheticTestResult(res);
      setNotice(
        res.all_passed
          ? 'Isolated synthetic tamper test passed (modification, link break, and deletion all detected; 0 production rows touched).'
          : 'Synthetic tamper test reported a failure — inspect details below.'
      );
    } catch (err: any) {
      setActionError(err?.message || 'Synthetic audit tamper test failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadAuditEvidence = () => {
    const payload = liveAuditReport || {
      audit_chain_status: data.audit_chain_status,
      synthetic_tamper_test: syntheticTestResult,
      exported_at_utc: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hacos-audit-verification-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunControlSuite = async () => {
    setNotice(null);
    setActionError(null);
    setBusyKey('control-suite');
    try {
      const res = await hacosApi.verifySecurityControls();
      setControlTestResult(res);
      setNotice(`Control verification suite finished: ${res.checks_passed}/${res.checks_total} checks passed (${res.checks_with_gaps} gaps flagged).`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to execute control verification suite.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSavePrivacyFlow = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setActionError(null);
    setBusyKey('flow');
    try {
      await hacosApi.savePrivacyFlow({
        name: flowName,
        source_table: flowSource,
        destination_type: flowDest,
        redaction_mode: flowMode,
        ai_vendor_pii_blocked: true,
      });
      setFlowName('');
      setNotice('Privacy data flow rule saved.');
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to save privacy flow.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setActionError(null);
    setBusyKey('evidence');
    try {
      await hacosApi.saveComplianceEvidence({
        framework: evFramework,
        control_ref: evControlRef,
        title: evTitle,
        evidence_summary: evSummary,
        verification_status: evStatus,
        artifact_ref: evArtifactRef.trim() || undefined,
      });
      setEvControlRef('');
      setEvTitle('');
      setEvSummary('');
      setEvArtifactRef('');
      setEvStatus('in_review');
      setNotice(`Compliance evidence recorded with status "${evStatus}".`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to record compliance evidence.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setActionError(null);
    setBusyKey('review');
    try {
      await hacosApi.createAccessReview({
        target_type: revTargetType,
        target_id: revTargetId,
        target_label: revTargetLabel,
        decision: revDecision,
        findings_summary: revSummary,
      });
      setRevTargetId('');
      setRevTargetLabel('');
      setRevSummary('');
      setNotice('Periodic access review certified.');
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to submit access review.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDsarExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setActionError(null);
    setBusyKey('dsar');
    try {
      const res = await hacosApi.exportDsarSubject({
        subject_user_id: dsarUserId.trim() || undefined,
        subject_email: dsarEmail.trim() || undefined,
      });
      setDsarPreviewJson(JSON.stringify(res.dsar_bundle, null, 2));
      setNotice(`Secret-stripped DSAR bundle (${res.retention_request.request_code}) generated.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to generate DSAR export.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleQueueRetention = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setActionError(null);
    setBusyKey('retention');
    try {
      const res = await hacosApi.createRetentionRequest({
        request_type: retType,
        subject_user_id: dsarUserId.trim(),
        lawful_basis: retBasis,
      });
      setRetBasis('');
      setNotice(`Governance retention request queued under Tier 4 approval (${res.approval_id}). Financial ledger preserved.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to queue retention request.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleResolveEvent = async (id: string) => {
    setNotice(null);
    setActionError(null);
    setBusyKey(`res-${id}`);
    try {
      await hacosApi.resolveSecurityEvent(id, { status: 'resolved' });
      setNotice('Security event marked resolved.');
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to resolve security event.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <HacosSummaryCards items={summaryCards} />

      <div className="bg-slate-900/5 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/60 rounded-2xl p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <Lock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{data.summary.encryption_posture}</span>
          </div>
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <ShieldCheck className={`w-4 h-4 shrink-0 ${data.audit_chain_status?.verified === false ? 'text-rose-500' : 'text-indigo-600 dark:text-indigo-400'}`} />
            <span>{data.summary.hash_chain_posture}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-700/60">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleVerifyLedger}
              disabled={busyKey === 'verify-ledger'}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
            >
              {busyKey === 'verify-ledger' ? 'Verifying...' : 'Verify Ledger Integrity'}
            </button>
            <button
              type="button"
              onClick={handleRunSyntheticTest}
              disabled={busyKey === 'synthetic-test'}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-semibold disabled:opacity-50"
            >
              {busyKey === 'synthetic-test' ? 'Testing...' : 'Run Synthetic Tamper Test'}
            </button>
            <button
              type="button"
              onClick={handleDownloadAuditEvidence}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Export Evidence JSON
            </button>
          </div>
          {(data.summary.phase_n_open_discrepancies_count ?? 0) > 0 && (
            <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Phase N: {data.summary.phase_n_open_discrepancies_count} financial discrepancies open / investigating</span>
            </div>
          )}
        </div>
        {(liveAuditReport || syntheticTestResult) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-2">
            {liveAuditReport && (
              <div className="p-3 rounded-xl bg-white dark:bg-slate-950/70 border border-slate-200 dark:border-slate-700 space-y-1">
                <p className="font-semibold">Live Read-Only Chain Check ({liveAuditReport.audit_chain_status.first_seq}–{liveAuditReport.audit_chain_status.last_seq})</p>
                <p className="font-mono text-[11px] break-all text-slate-500">Tip: {liveAuditReport.audit_chain_status.tip_hash?.slice(0, 32)}...</p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Linkage: {liveAuditReport.audit_chain_status.linkage_verified ? 'INTACT' : 'BROKEN'} &bull; Gaps: {liveAuditReport.audit_chain_status.seq_gaps ?? 0} &bull; V2 Strict Verified: {liveAuditReport.audit_chain_status.v2_payload_verified_count ?? 0} &bull; Legacy JSON-reordered: {liveAuditReport.audit_chain_status.legacy_json_reordered_count ?? 0}
                </p>
                {liveAuditReport.audit_chain_status.note && (
                  <p className="text-[11px] text-slate-500">{liveAuditReport.audit_chain_status.note}</p>
                )}
              </div>
            )}
            {syntheticTestResult && (
              <div className="p-3 rounded-xl bg-white dark:bg-slate-950/70 border border-slate-200 dark:border-slate-700 space-y-1">
                <p className="font-semibold">
                  Isolated Synthetic Tamper Test: {syntheticTestResult.all_passed ? 'ALL 4 CASES PASSED' : 'FAILED'} (0 prod rows touched)
                </p>
                <div className="space-y-0.5 text-[11px]">
                  {syntheticTestResult.cases.map((tc) => (
                    <div key={tc.name} className="flex items-center justify-between">
                      <span className="font-mono">{tc.name}</span>
                      <span className={tc.passed ? 'text-emerald-600 font-semibold' : 'text-rose-600 font-semibold'}>
                        {tc.passed ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {notice && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-700/40 text-xs text-emerald-800 dark:text-emerald-200">
          {notice}
        </div>
      )}
      {actionError && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-700/40 text-xs text-amber-800 dark:text-amber-200">
          {actionError}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {[
          { key: 'scanner', label: 'DLP & Injection Guard', icon: ScanSearch },
          { key: 'privacy_flows', label: 'Privacy Data Flows', icon: Database },
          { key: 'compliance', label: 'Compliance Evidence', icon: FileCheck2 },
          { key: 'access_reviews', label: 'Access Reviews', icon: UserCheck },
          { key: 'dsar_retention', label: 'DSAR & Retention', icon: Download },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key as SecuritySubTab)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition ${
                active
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'scanner' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <HacosDataPanel
            title="DLP, Secret Redaction & Prompt Injection Gate"
            description="Test payloads targeting external AI vendors, exports, or console routes. Raw 11-digit NIN/BVN, API keys, and instruction hijacks fail closed."
          >
            {canManageSec ? (
              <form onSubmit={handleRunScan} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Destination Boundary
                    </label>
                    <select
                      value={scanDest}
                      onChange={(e) => setScanDest(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    >
                      <option value="ai_vendor">External AI Vendor (Fail-Closed on PII/Secrets)</option>
                      <option value="export_bundle">Export Bundle (Fail-Closed on PII/Secrets)</option>
                      <option value="internal_console">Internal Console (Redact & Warn)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Untrusted Source Channel
                    </label>
                    <select
                      value={scanChannel}
                      onChange={(e) => setScanChannel(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    >
                      <option value="customer_message">Customer Message</option>
                      <option value="uploaded_document">Uploaded Document</option>
                      <option value="knowledge_base">Knowledge Base</option>
                      <option value="provider_response">Provider Response</option>
                      <option value="ai_tool_output">AI Tool Output</option>
                      <option value="api">Direct API Payload</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Sample Payload to Inspect & Redact
                  </label>
                  <textarea
                    rows={4}
                    value={scanText}
                    onChange={(e) => setScanText(e.target.value)}
                    placeholder="Paste sample text, prompt, or log payload..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                    required
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyKey === 'scan'}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busyKey === 'scan' ? 'Scanning...' : 'Run Security & DLP Scan'}
                </button>
              </form>
            ) : (
              <p className="text-xs text-slate-500">Read-only role: DLP scan execution requires hacos.security.manage.</p>
            )}

            {lastScanResult && (
              <div className="mt-4 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">
                    Result: {lastScanResult.blocked ? `BLOCKED (${lastScanResult.code})` : 'ALLOWED / SANITIZED'}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    PII: {lastScanResult.pii_matches_count} | Secrets: {lastScanResult.secret_matches_count} | Injections: {lastScanResult.injection_matches.length}
                  </span>
                </div>
                <pre className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono whitespace-pre-wrap break-all">
                  {lastScanResult.redacted_text}
                </pre>
              </div>
            )}
          </HacosDataPanel>

          <HacosDataPanel
            title="Security Events & Exfiltration Blocks"
            description="Recent DLP blocks, prompt-injection detections, and posture scans."
          >
            {data.security_events.length === 0 ? (
              <HacosEmptyState
                title="No Security Events Logged"
                description="Security events, DLP redactions, and prompt-injection blocks will appear here."
              />
            ) : (
              <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                {data.security_events.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 font-semibold">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span>{ev.event_code}</span>
                        <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800">
                          {ev.severity} / {ev.status}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{ev.summary}</p>
                    </div>
                    {canManageSec && ev.status === 'open' && (
                      <button
                        type="button"
                        onClick={() => handleResolveEvent(ev.id)}
                        disabled={busyKey === `res-${ev.id}`}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold shrink-0"
                      >
                        Resolve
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

      {tab === 'privacy_flows' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">
            <HacosDataPanel
              title="Privacy & AI-Vendor Data Flows (NDPA Minimization)"
              description="Authoritative classification of PII fields, redaction modes, and retention ceilings."
            >
              {data.privacy_data_flows.length === 0 ? (
                <HacosEmptyState title="No Privacy Flows" description="Add a privacy data flow rule to classify PII routes." />
              ) : (
                <div className="space-y-2.5">
                  {data.privacy_data_flows.map((f) => (
                    <div key={f.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2 font-semibold">
                        <span>{f.name}</span>
                        <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
                          {f.destination_type} &bull; {f.redaction_mode}
                        </span>
                      </div>
                      <p className="text-slate-500 dark:text-slate-400">
                        Source: <span className="font-mono">{f.source_table}</span> &bull; Retention: {f.retention_days} days &bull; AI PII Blocked: {f.ai_vendor_pii_blocked ? 'YES' : 'NO'}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">Basis: {f.lawful_basis}</p>
                    </div>
                  ))}
                </div>
              )}
            </HacosDataPanel>
          </div>
          <HacosDataPanel title="Register Privacy Data Flow" description="Classify a new source-to-destination boundary.">
            {canManagePriv ? (
              <form onSubmit={handleSavePrivacyFlow} className="space-y-3 text-xs">
                <input
                  type="text"
                  value={flowName}
                  onChange={(e) => setFlowName(e.target.value)}
                  placeholder="Flow name (e.g. Support Ticket AI Assist)"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  required
                />
                <input
                  type="text"
                  value={flowSource}
                  onChange={(e) => setFlowSource(e.target.value)}
                  placeholder="Source tables (e.g. support_tickets)"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  required
                />
                <select
                  value={flowDest}
                  onChange={(e) => setFlowDest(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="ai_vendor">AI Vendor</option>
                  <option value="export_bundle">Export Bundle</option>
                  <option value="internal_console">Internal Console</option>
                  <option value="audit_ledger">Audit Ledger</option>
                </select>
                <select
                  value={flowMode}
                  onChange={(e) => setFlowMode(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="strict_redact">Strict Redact</option>
                  <option value="mask_partial">Mask Partial</option>
                  <option value="block_transmission">Block Transmission</option>
                  <option value="read_only_masked">Read-Only Masked</option>
                </select>
                <button
                  type="submit"
                  disabled={busyKey === 'flow'}
                  className="w-full px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold"
                >
                  Save Privacy Flow
                </button>
              </form>
            ) : (
              <p className="text-xs text-slate-500">Requires hacos.privacy.manage permission.</p>
            )}
          </HacosDataPanel>
        </div>
      )}

      {tab === 'compliance' && (
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-700/40 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {data.legal_disclaimer ||
                'Technical control checks and evidence records reflect automated engineering readiness only and do NOT constitute formal legal, NDPA, CBN, or ISO 27001 certification.'}
            </span>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-4">
              <HacosDataPanel
                title="Compliance Control & Evidence Register"
                description="Evidence-backed checks across NDPA, CBN Financial rules, ISO-27001, and OWASP ASVS."
              >
                {canManageComp && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={handleRunControlSuite}
                      disabled={busyKey === 'control-suite'}
                      className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" />
                      {busyKey === 'control-suite' ? 'Running Tests...' : 'Run Evidence-Based Control Tests'}
                    </button>
                    {controlTestResult && (
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Last Run: {controlTestResult.checks_passed}/{controlTestResult.checks_total} passed ({controlTestResult.checks_with_gaps} gaps)
                      </span>
                    )}
                  </div>
                )}

                {controlTestResult && (
                  <div className="mb-4 p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
                    <p className="font-semibold">Latest Live Test Evidence ({controlTestResult.executed_at_utc})</p>
                    {controlTestResult.results.map((r) => (
                      <div key={r.check} className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px]">{r.check}</span>
                        <span className={`font-semibold ${r.passed ? 'text-emerald-600' : 'text-amber-600'}`}>
                          {r.passed ? 'PASS' : 'GAP'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {data.compliance_evidence.length === 0 ? (
                  <HacosEmptyState title="No Compliance Evidence" description="Record control verification evidence." />
                ) : (
                  <div className="space-y-2.5">
                    {data.compliance_evidence.map((c) => (
                      <div key={c.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span className="flex items-center gap-1.5">
                            <CheckCircle2 className={`w-3.5 h-3.5 ${c.verification_status === 'gap_flagged' ? 'text-amber-500' : 'text-emerald-500'}`} />
                            [{c.framework}] {c.control_ref} — {c.title}
                          </span>
                          <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-300">
                            {c.verification_status}
                          </span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">{c.evidence_summary}</p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          Artifact: {c.artifact_ref || 'MISSING'} {c.last_tested_at ? `• Tested: ${c.last_tested_at}` : '• Not yet live-tested'}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </HacosDataPanel>
            </div>
            <HacosDataPanel title="Add Control Evidence" description="Verified status requires a supporting artifact reference.">
              {canManageComp ? (
                <form onSubmit={handleSaveEvidence} className="space-y-3 text-xs">
                  <select
                    value={evFramework}
                    onChange={(e) => setEvFramework(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="NDPA_NG">NDPA_NG</option>
                    <option value="CBN_FIN">CBN_FIN</option>
                    <option value="ISO_27001">ISO_27001</option>
                    <option value="OWASP_ASVS">OWASP_ASVS</option>
                    <option value="INTERNAL_GOV">INTERNAL_GOV</option>
                  </select>
                  <input
                    type="text"
                    value={evControlRef}
                    onChange={(e) => setEvControlRef(e.target.value)}
                    placeholder="Control Ref (e.g. NDPA-31)"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    required
                  />
                  <input
                    type="text"
                    value={evTitle}
                    onChange={(e) => setEvTitle(e.target.value)}
                    placeholder="Control title"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    required
                  />
                  <input
                    type="text"
                    value={evArtifactRef}
                    onChange={(e) => setEvArtifactRef(e.target.value)}
                    placeholder="Artifact Ref (required for verified)"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    required={evStatus === 'verified'}
                  />
                  <select
                    value={evStatus}
                    onChange={(e) => setEvStatus(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="in_review">In Review (Default)</option>
                    <option value="verified">Verified (Requires Artifact Ref)</option>
                    <option value="gap_flagged">Gap Flagged</option>
                    <option value="expired">Expired</option>
                  </select>
                  <textarea
                    rows={3}
                    value={evSummary}
                    onChange={(e) => setEvSummary(e.target.value)}
                    placeholder="Verification summary"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    required
                  />
                  <button type="submit" disabled={busyKey === 'evidence'} className="w-full px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold">
                    Save Control Evidence
                  </button>
                </form>
              ) : (
                <p className="text-xs text-slate-500">Requires hacos.compliance.manage permission.</p>
              )}
            </HacosDataPanel>
          </div>
        </div>
      )}

      {tab === 'access_reviews' && (
        <div className="space-y-6">
          {Array.isArray(data.role_inventory) && data.role_inventory.length > 0 && (
            <HacosDataPanel
              title="Role & Least-Privilege Account Inventory"
              description="Live account counts across all 8 established platform roles. Privileged accounts require periodic independent review."
            >
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                {data.role_inventory.map((ri) => (
                  <div
                    key={ri.role}
                    className={`p-3 rounded-xl border ${
                      ri.privileged
                        ? 'border-amber-200 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span className="flex items-center gap-1 capitalize">
                        <Users className="w-3.5 h-3.5 text-slate-500" />
                        {ri.role}
                      </span>
                      {ri.privileged && (
                        <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300">
                          priv
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-slate-600 dark:text-slate-300">
                      Active: <strong>{ri.active}</strong> &bull; Susp: {ri.suspended}
                    </p>
                  </div>
                ))}
              </div>
            </HacosDataPanel>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">
            <HacosDataPanel
              title="Periodic Privilege & Access Certifications"
              description="Anti-self-review is enforced strictly: reviewers cannot certify their own human account."
            >
              {data.access_reviews.length === 0 ? (
                <HacosEmptyState title="No Access Reviews Recorded" description="Submit a quarterly privilege certification review." />
              ) : (
                <div className="space-y-2.5">
                  {data.access_reviews.map((r) => (
                    <div key={r.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                      <div className="flex items-center justify-between font-semibold">
                        <span>{r.review_code}: {r.target_label} ({r.target_type})</span>
                        <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
                          {r.decision}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{r.findings_summary}</p>
                      <p className="text-[11px] text-slate-500">Reviewer: {r.reviewer_name || 'System'}</p>
                    </div>
                  ))}
                </div>
              )}
            </HacosDataPanel>
          </div>
          <HacosDataPanel title="Certify Access Review" description="Record least-privilege inspection decision.">
            {canManageSec ? (
              <form onSubmit={handleCreateReview} className="space-y-3 text-xs">
                <select
                  value={revTargetType}
                  onChange={(e) => setRevTargetType(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="human_user">Human User</option>
                  <option value="ai_employee">AI Employee</option>
                  <option value="api_account">API Account</option>
                  <option value="service_role">Service Role</option>
                </select>
                <input
                  type="text"
                  value={revTargetId}
                  onChange={(e) => setRevTargetId(e.target.value)}
                  placeholder="Target ID"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  required
                />
                <input
                  type="text"
                  value={revTargetLabel}
                  onChange={(e) => setRevTargetLabel(e.target.value)}
                  placeholder="Target Label / Name"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  required
                />
                <select
                  value={revDecision}
                  onChange={(e) => setRevDecision(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="certified">Certified</option>
                  <option value="revoke_recommended">Revoke Recommended</option>
                  <option value="remediate">Remediate</option>
                </select>
                <textarea
                  rows={3}
                  value={revSummary}
                  onChange={(e) => setRevSummary(e.target.value)}
                  placeholder="Review findings"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  required
                />
                <button type="submit" disabled={busyKey === 'review'} className="w-full px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold">
                  Record Certification
                </button>
              </form>
            ) : (
              <p className="text-xs text-slate-500">Requires hacos.security.manage permission.</p>
            )}
          </HacosDataPanel>
        </div>
      )}

      {tab === 'dsar_retention' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <HacosDataPanel
            title="NDPA DSAR Export & Retention Requests"
            description="Subject exports strip password/PIN hashes, raw NIN/BVN, and tokens. Anonymization requests require Tier 4 approval and preserve ledger rows."
          >
            {canManagePriv ? (
              <div className="space-y-5 text-xs">
                <form onSubmit={handleDsarExport} className="space-y-2.5 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <p className="font-semibold">Generate Secret-Stripped DSAR Bundle</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={dsarUserId}
                      onChange={(e) => setDsarUserId(e.target.value)}
                      placeholder="Subject User ID"
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <input
                      type="email"
                      value={dsarEmail}
                      onChange={(e) => setDsarEmail(e.target.value)}
                      placeholder="or Subject Email"
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <button type="submit" disabled={busyKey === 'dsar'} className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold">
                    Export DSAR Bundle
                  </button>
                </form>

                <form onSubmit={handleQueueRetention} className="space-y-2.5">
                  <p className="font-semibold">Queue Tier 4 Retention / Anonymization Request</p>
                  <select
                    value={retType}
                    onChange={(e) => setRetType(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="anonymize">Anonymize PII (Preserve Ledger)</option>
                    <option value="retention_archive">Retention Archive</option>
                    <option value="legal_hold">Legal Hold</option>
                  </select>
                  <input
                    type="text"
                    value={retBasis}
                    onChange={(e) => setRetBasis(e.target.value)}
                    placeholder="Lawful basis (e.g. NDPA Art. 34 Erasure Request)"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    required
                  />
                  <button type="submit" disabled={busyKey === 'retention' || !dsarUserId.trim()} className="px-4 py-2 rounded-xl bg-amber-600 text-white font-semibold disabled:opacity-50">
                    Queue Approval-Gated Retention
                  </button>
                </form>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Requires hacos.privacy.manage permission.</p>
            )}
            {dsarPreviewJson && (
              <pre className="mt-4 p-3 rounded-xl bg-slate-950 text-emerald-300 text-[11px] font-mono overflow-x-auto max-h-60">
                {dsarPreviewJson}
              </pre>
            )}
          </HacosDataPanel>

          <HacosDataPanel title="DSAR & Retention Audit Queue" description="Recent subject exports and pending Tier 4 retention approvals.">
            {data.retention_requests.length === 0 ? (
              <HacosEmptyState title="No Retention Requests" description="DSAR exports and retention requests appear here." />
            ) : (
              <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                {data.retention_requests.map((req) => (
                  <div key={req.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                    <div className="flex items-center justify-between font-semibold">
                      <span>{req.request_code} ({req.request_type})</span>
                      <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800">
                        {req.status}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">Subject: {req.subject_email_masked}</p>
                    <p className="text-slate-500 dark:text-slate-400">{req.lawful_basis}</p>
                    {req.identity_verified_at && (
                      <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                        Identity verified at {req.identity_verified_at}
                      </p>
                    )}
                    {req.decision_note && (
                      <p className="text-[11px] text-slate-500">Approval note: {req.decision_note}</p>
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
