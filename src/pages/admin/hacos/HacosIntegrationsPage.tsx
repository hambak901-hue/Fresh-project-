/**
 * @file src/pages/admin/hacos/HacosIntegrationsPage.tsx
 * Phase L & Phase P — Business Integration Adapters & Outbound External Provider Integrations Platform.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Activity,
  Camera,
  GitBranch,
  KeyRound,
  Play,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  Trash2,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosIntegrationsOverviewResponse,
  HacosOutboundOverviewResponse,
  HacosOutboundProvider,
} from '../../../types/hacos';
import { HacosSummaryCards, HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosIntegrationsPageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

type IntegrationTab = 'outbound_providers' | 'routing_failover' | 'execution_logs' | 'business_adapters';

export function HacosIntegrationsPage({
  actor,
  capabilities,
  refreshSignal,
}: HacosIntegrationsPageProps) {
  const [tab, setTab] = useState<IntegrationTab>('outbound_providers');
  const [data, setData] = useState<HacosIntegrationsOverviewResponse | null>(null);
  const [outbound, setOutbound] = useState<HacosOutboundOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Phase L state
  const [propAdapter, setPropAdapter] = useState('telecom_vtu');
  const [propActionType, setPropActionType] = useState('recheck_fulfilment_queue');
  const [propTargetRef, setPropTargetRef] = useState('');
  const [propRationale, setPropRationale] = useState('');

  // Phase P Provider create/edit form state
  const [showProviderForm, setShowProviderForm] = useState(false);
  const [editingProviderKey, setEditingProviderKey] = useState<string | null>(null);
  const [provKey, setProvKey] = useState('');
  const [provName, setProvName] = useState('');
  const [provCategory, setProvCategory] = useState('custom_http');
  const [provBaseUrl, setProvBaseUrl] = useState('https://');
  const [provAuthMethod, setProvAuthMethod] = useState('bearer');
  const [provEnv, setProvEnv] = useState<'sandbox' | 'staging' | 'production'>('sandbox');
  const [provAvail, setProvAvail] = useState<'active' | 'paused' | 'degraded' | 'disabled' | 'maintenance'>('paused');
  const [provDept, setProvDept] = useState('TECH');
  const [provApiKey, setProvApiKey] = useState('');

  // Phase P Credential rotation modal/inline state
  const [rotatingKey, setRotatingKey] = useState<string | null>(null);
  const [rotateSecretInput, setRotateSecretInput] = useState('');

  // Phase P Route form & Sandbox execution runner
  const [routeService, setRouteService] = useState('airtime');
  const [routeProvider, setRouteProvider] = useState('vtpass');
  const [routePriority, setRoutePriority] = useState('1');
  const [routePrimary, setRoutePrimary] = useState(true);
  const [routeFailover, setRouteFailover] = useState(true);

  const [execService, setExecService] = useState('nin_verify');
  const [execOperation, setExecOperation] = useState('nin_verify');
  const [execMode, setExecMode] = useState<'sandbox_test' | 'dry_run'>('sandbox_test');
  const [execIdemKey, setExecIdemKey] = useState('');
  const [execSimulateErr, setExecSimulateErr] = useState('');
  const [execResult, setExecResult] = useState<Record<string, unknown> | null>(null);

  const canManage = !actor.is_read_only && Boolean(capabilities.can_manage_integrations ?? hasHacosPermission(actor, 'hacos.integrations.manage'));
  const canExecute = !actor.is_read_only && Boolean(capabilities.can_execute_integrations ?? hasHacosPermission(actor, 'hacos.integrations.execute'));
  const canManageProviders = !actor.is_read_only && Boolean(capabilities.can_manage_providers ?? hasHacosPermission(actor, 'hacos.providers.manage'));

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [phaseL, phaseP] = await Promise.all([
        hacosApi.getIntegrationsOverview(),
        hacosApi.getOutboundIntegrationsOverview(),
      ]);
      setData(phaseL);
      setOutbound(phaseP);
      if (phaseL.adapters?.[0]) {
        setPropAdapter(prev => (phaseL.adapters.some(a => a.adapter_key === prev) ? prev : phaseL.adapters[0].adapter_key));
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load Integrations & Outbound Providers.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const openNewProviderForm = () => {
    setEditingProviderKey(null);
    setProvKey('');
    setProvName('');
    setProvCategory('custom_http');
    setProvBaseUrl('https://');
    setProvAuthMethod('bearer');
    setProvEnv('sandbox');
    setProvAvail('paused');
    setProvDept('TECH');
    setProvApiKey('');
    setShowProviderForm(true);
  };

  const openEditProviderForm = (p: HacosOutboundProvider) => {
    setEditingProviderKey(p.provider_key);
    setProvKey(p.provider_key);
    setProvName(p.display_name);
    setProvCategory(p.category);
    setProvBaseUrl(p.base_url);
    setProvAuthMethod(p.auth_method);
    setProvEnv(p.environment_assignment);
    setProvAvail(p.availability_status);
    setProvDept(p.department_code || 'TECH');
    setProvApiKey('');
    setShowProviderForm(true);
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('save_provider');
    setFeedback(null);
    try {
      const payload: any = {
        provider_key: provKey.trim(),
        display_name: provName.trim(),
        category: provCategory,
        base_url: provBaseUrl.trim(),
        auth_method: provAuthMethod,
        environment_assignment: provEnv,
        availability_status: provAvail,
        department_code: provDept,
      };
      if (provApiKey.trim()) {
        payload.credentials = { secret_key: provApiKey.trim() };
      }
      const res = await hacosApi.saveOutboundProvider(payload, editingProviderKey || undefined);
      setProvApiKey('');
      setShowProviderForm(false);
      if (res.approval_required) {
        setFeedback({
          type: 'success',
          text: `Tier ${res.proposal?.approval_tier ?? 4} governance proposal ${res.proposal?.proposal_code || ''} queued before production promotion.`,
        });
      } else {
        setFeedback({ type: 'success', text: `Outbound provider '${res.provider?.provider_key}' saved cleanly.` });
      }
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save outbound provider.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRotateCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rotatingKey || !rotateSecretInput.trim()) return;
    setBusyKey(`rot_${rotatingKey}`);
    setFeedback(null);
    try {
      const res = await hacosApi.rotateOutboundCredentials(rotatingKey, {
        credentials: { secret_key: rotateSecretInput.trim() },
      });
      setRotateSecretInput('');
      setRotatingKey(null);
      setFeedback({
        type: 'success',
        text: `Encrypted credentials rotated for ${res.provider.provider_key} (v${res.provider.key_version}, masked: ${res.provider.secret_masked}).`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Credential rotation failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRevokeCredentials = async (providerKey: string) => {
    setBusyKey(`rev_${providerKey}`);
    setFeedback(null);
    try {
      await hacosApi.revokeOutboundCredentials(providerKey, { reason: 'Admin console revocation' });
      setFeedback({ type: 'success', text: `Credentials revoked and provider '${providerKey}' paused.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to revoke credentials.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleHealthTest = async (providerKey: string) => {
    setBusyKey(`hlth_${providerKey}`);
    setFeedback(null);
    try {
      const res = await hacosApi.testOutboundProviderHealth(providerKey);
      setFeedback({
        type: res.health_result.ok ? 'success' : 'error',
        text: `[${providerKey}] ${res.health_result.execution_mode}: ${res.health_result.message}`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Health probe failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleResetCircuit = async (providerKey: string) => {
    setBusyKey(`rst_${providerKey}`);
    setFeedback(null);
    try {
      await hacosApi.resetOutboundCircuit(providerKey);
      setFeedback({ type: 'success', text: `Circuit breaker reset to closed for '${providerKey}'.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to reset circuit breaker.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('save_route');
    setFeedback(null);
    try {
      const res = await hacosApi.saveOutboundRoute({
        business_service_key: routeService.trim(),
        provider_key: routeProvider,
        priority_order: Number(routePriority) || 1,
        is_primary: routePrimary,
        failover_enabled: routeFailover,
      });
      setFeedback({ type: 'success', text: `Saved route ${res.route.route_code}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save service route.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRunOutboundTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('exec_test');
    setFeedback(null);
    try {
      const res = await hacosApi.executeOutbound({
        business_service_key: execService,
        operation: execOperation,
        mode: execMode,
        idempotency_key: execIdemKey.trim() || undefined,
        simulate_error: execSimulateErr || undefined,
      });
      setExecResult(res);
      setFeedback({
        type: res.ok ? 'success' : 'error',
        text: `Outbound dispatch finished via ${res.provider_key} (${res.execution_mode}${res.failover_used ? ', failover triggered' : ''}${res.idempotent_replay ? ', idempotent replay' : ''}).`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Outbound dispatch failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  // Phase L handlers
  const handleToggle = async (adapterKey: string, currentEnabled: boolean) => {
    setBusyKey(adapterKey);
    setFeedback(null);
    try {
      await hacosApi.toggleIntegrationAdapter(adapterKey, { is_enabled: !currentEnabled });
      setFeedback({ type: 'success', text: `Adapter ${adapterKey} ${!currentEnabled ? 'enabled' : 'paused'}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to toggle adapter.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCaptureSnapshot = async (adapterKey: string) => {
    setBusyKey(`snap_${adapterKey}`);
    setFeedback(null);
    try {
      await hacosApi.captureIntegrationSnapshot(adapterKey);
      setFeedback({ type: 'success', text: `Captured PII-masked read-only snapshot for ${adapterKey}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to capture snapshot.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleProposeAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!propRationale.trim()) return;
    setBusyKey('propose');
    setFeedback(null);
    try {
      const res = await hacosApi.proposeBusinessAction({
        adapter_key: propAdapter,
        action_type: propActionType.trim(),
        target_ref: propTargetRef.trim() || null,
        rationale: propRationale.trim(),
        approval_tier: 3,
      });
      setPropRationale('');
      setPropTargetRef('');
      setFeedback({ type: 'success', text: `Proposal ${res.proposal.proposal_code} queued for SHA-256 governance review.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Proposal rejected.' });
    } finally {
      setBusyKey(null);
    }
  };

  if (loading) return <HacosLoadingState label="Loading Outbound Provider Integrations & Business Adapters..." />;
  if (error || !data || !outbound) {
    return <HacosErrorState message={error || 'Integrations overview unavailable.'} onRetry={loadOverview} />;
  }

  const outSum = outbound.summary;
  const lSum = data.summary;

  const cards: HacosSummaryCardItem[] = [
    {
      id: 'outbound_providers',
      label: 'Outbound Providers',
      value: `${outSum.active_providers_count} / ${outSum.providers_count}`,
      helper: `${outSum.healthy_providers_count} healthy · ${outSum.credentials_configured_count} vault · ${outSum.core_credentials_configured_count ?? 0} core`,
      icon: Plug,
      tone: 'indigo',
    },
    {
      id: 'routes_failover',
      label: 'Service Routes',
      value: outSum.routes_count,
      helper: `${outSum.open_circuits_count} open circuit(s)`,
      icon: GitBranch,
      tone: outSum.open_circuits_count > 0 ? 'amber' : 'emerald',
    },
    {
      id: 'domain_adapters',
      label: 'Domain Adapters (Phase L)',
      value: `${lSum.enabled_adapters} / ${lSum.adapters_count}`,
      helper: `${lSum.snapshots_count} masked snapshots`,
      icon: Camera,
      tone: 'default',
    },
    {
      id: 'boundary_security',
      label: 'Outbound Boundary',
      value: outSum.outbound_boundary_isolated ? 'Isolated' : 'Review',
      helper: `${outSum.awaiting_approval_proposals + lSum.awaiting_approval_proposals} awaiting approval`,
      icon: ShieldCheck,
      tone: 'emerald',
    },
  ];

  const subTabs: Array<{ key: IntegrationTab; label: string; icon: React.FC<{ className?: string }> }> = [
    { key: 'outbound_providers', label: 'Outbound Providers (Phase P)', icon: Plug },
    { key: 'routing_failover', label: 'Routing & Failover', icon: GitBranch },
    { key: 'execution_logs', label: 'Execution Logs & Costs', icon: Activity },
    { key: 'business_adapters', label: 'Business Adapters (Phase L)', icon: ShieldCheck },
  ];

  return (
    <div className="space-y-5">
      <HacosSummaryCards items={cards} />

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
          <span>Refresh</span>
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

      {/* TAB 1: OUTBOUND PROVIDERS (PHASE P) */}
      {tab === 'outbound_providers' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Outbound External Provider Registry"
            description="Encrypted credentials (AEAD HKDF), strict HTTPS SSRF validation, health probes, and circuit breakers. Strictly outbound—isolated from Phase Q customer APIs."
            actions={
              canManage ? (
                <button
                  type="button"
                  onClick={openNewProviderForm}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Register Provider</span>
                </button>
              ) : null
            }
          >
            {showProviderForm && canManage && (
              <form onSubmit={handleSaveProvider} className="mb-5 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-indigo-200 dark:border-indigo-500/30 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    {editingProviderKey ? `Edit Outbound Provider (${editingProviderKey})` : 'Register New Outbound Provider'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowProviderForm(false)}
                    className="text-xs text-slate-500 hover:text-slate-700"
                  >
                    Close
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <input
                    type="text"
                    value={provKey}
                    onChange={e => setProvKey(e.target.value)}
                    disabled={Boolean(editingProviderKey)}
                    placeholder="Provider key (e.g. monnify_out)"
                    required
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={provName}
                    onChange={e => setProvName(e.target.value)}
                    placeholder="Display name"
                    required
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                  <select
                    value={provCategory}
                    onChange={e => setProvCategory(e.target.value)}
                    aria-label="Provider category"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    {outbound.categories.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <input
                    type="url"
                    value={provBaseUrl}
                    onChange={e => setProvBaseUrl(e.target.value)}
                    placeholder="HTTPS base URL (no localhost/private IPs)"
                    required
                    className="md:col-span-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                  <select
                    value={provAuthMethod}
                    onChange={e => setProvAuthMethod(e.target.value)}
                    aria-label="Auth method"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    {outbound.auth_methods.map(am => (
                      <option key={am} value={am}>{am}</option>
                    ))}
                  </select>
                  <select
                    value={provEnv}
                    onChange={e => setProvEnv(e.target.value as any)}
                    aria-label="Environment assignment"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="sandbox">Environment: Sandbox</option>
                    <option value="staging">Environment: Staging</option>
                    <option value="production">Environment: Production (Tier 4 Gate)</option>
                  </select>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <select
                    value={provAvail}
                    onChange={e => setProvAvail(e.target.value as any)}
                    aria-label="Availability status"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="paused">Availability: Paused</option>
                    <option value="active">Availability: Active</option>
                    <option value="maintenance">Availability: Maintenance</option>
                    <option value="disabled">Availability: Disabled</option>
                  </select>
                  <input
                    type="text"
                    value={provDept}
                    onChange={e => setProvDept(e.target.value.toUpperCase())}
                    placeholder="Department (e.g. TECH, OPS, FIN)"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                  {canManageProviders && (
                    <input
                      type="password"
                      value={provApiKey}
                      onChange={e => setProvApiKey(e.target.value)}
                      placeholder="New secret / API key (encrypted at rest, never shown)"
                      autoComplete="off"
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                  )}
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busyKey === 'save_provider'}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                  >
                    {busyKey === 'save_provider' ? 'Saving...' : 'Save Outbound Provider'}
                  </button>
                </div>
              </form>
            )}

            {rotatingKey && canManageProviders && (
              <form onSubmit={handleRotateCredentials} className="mb-5 p-4 rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 flex flex-wrap items-center gap-3">
                <KeyRound className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  Rotate Encrypted Credential for <span className="font-mono">{rotatingKey}</span>
                </span>
                <input
                  type="password"
                  value={rotateSecretInput}
                  onChange={e => setRotateSecretInput(e.target.value)}
                  placeholder="Enter new provider secret or API key"
                  required
                  autoComplete="off"
                  className="flex-1 min-w-52 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <button
                  type="submit"
                  disabled={busyKey === `rot_${rotatingKey}`}
                  className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
                >
                  Confirm Rotation
                </button>
                <button
                  type="button"
                  onClick={() => { setRotatingKey(null); setRotateSecretInput(''); }}
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs"
                >
                  Cancel
                </button>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {outbound.providers.map(p => (
                <div key={p.id} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400">{p.provider_key}</span>
                        <span className="text-[10px] font-mono text-slate-500 uppercase">{p.category} · {p.department_code}</span>
                      </div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{p.display_name}</h4>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <HacosStatusBadge
                        label={p.environment_assignment}
                        tone={p.environment_assignment === 'production' ? 'red' : p.environment_assignment === 'staging' ? 'amber' : 'indigo'}
                      />
                      <HacosStatusBadge
                        label={p.availability_status}
                        tone={p.availability_status === 'active' ? 'emerald' : p.availability_status === 'disabled' ? 'red' : 'amber'}
                      />
                      <HacosStatusBadge
                        label={`circuit:${p.circuit_state}`}
                        tone={p.circuit_state === 'closed' ? 'emerald' : p.circuit_state === 'open' ? 'red' : 'amber'}
                      />
                    </div>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400">{p.service_description}</p>

                  <div className="grid grid-cols-2 gap-2 text-[11px] font-mono bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                    <div className="truncate text-slate-600 dark:text-slate-400">URL: {p.base_url}</div>
                    <div className="text-slate-600 dark:text-slate-400">Adapter: {p.adapter_class}</div>
                    <div className="text-slate-700 dark:text-slate-300">
                      Creds:{' '}
                      {p.has_credentials
                        ? `Vault ${p.secret_masked || 'Encrypted'} (v${p.key_version})`
                        : p.core_credentials_detected
                        ? `Core (${p.credential_source || 'platform'})`
                        : 'Missing'}
                    </div>
                    <div className="text-slate-700 dark:text-slate-300">
                      Health: {p.health_status.replace(/_/g, ' ')} ({p.last_latency_ms}ms)
                    </div>
                  </div>

                  {p.capabilities && (p.capabilities as any).standalone_customer_resale_blocked && (
                    <div className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      <span>Internal HACOS use only — standalone public API exposure locked pending CEO & written consent.</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyKey === `hlth_${p.provider_key}`}
                      onClick={() => handleHealthTest(p.provider_key)}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center gap-1"
                    >
                      <Activity className="w-3.5 h-3.5" />
                      <span>Test Health</span>
                    </button>

                    {canManage && (
                      <button
                        type="button"
                        onClick={() => openEditProviderForm(p)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-indigo-500"
                      >
                        Configure
                      </button>
                    )}

                    {canManage && p.circuit_state !== 'closed' && (
                      <button
                        type="button"
                        disabled={busyKey === `rst_${p.provider_key}`}
                        onClick={() => handleResetCircuit(p.provider_key)}
                        className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-300 text-[11px] font-semibold flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset Circuit</span>
                      </button>
                    )}

                    {canManageProviders && (
                      <button
                        type="button"
                        onClick={() => setRotatingKey(p.provider_key)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1"
                      >
                        <KeyRound className="w-3 h-3" />
                        <span>Rotate Key</span>
                      </button>
                    )}

                    {canManageProviders && p.has_credentials && (
                      <button
                        type="button"
                        disabled={busyKey === `rev_${p.provider_key}`}
                        onClick={() => handleRevokeCredentials(p.provider_key)}
                        className="px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-500/30 text-red-600 dark:text-red-400 text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Revoke</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </HacosDataPanel>

          {outbound.proposals.length > 0 && (
            <HacosDataPanel title="Outbound Provider Governance Proposals" description="Tier 3/4 approvals required before promoting providers to production or raising safety ceilings.">
              <div className="space-y-2">
                {outbound.proposals.map(pr => (
                  <div key={pr.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{pr.proposal_code}</span>{' '}
                      <span className="font-semibold text-slate-900 dark:text-white">({pr.provider_key} · {pr.change_type})</span>
                      <p className="text-[11px] text-slate-500">{pr.rationale}</p>
                    </div>
                    <HacosStatusBadge label={pr.status.replace(/_/g, ' ')} tone={pr.status === 'approved' ? 'emerald' : pr.status === 'rejected' ? 'red' : 'amber'} />
                  </div>
                ))}
              </div>
            </HacosDataPanel>
          )}
        </div>
      )}

      {/* TAB 2: ROUTING & FAILOVER */}
      {tab === 'routing_failover' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 space-y-5">
            <HacosDataPanel
              title="Service-to-Provider Routing & Priority Failover"
              description="Maps HambakTech service domains to ordered primary and fallback outbound providers."
            >
              {canManage && (
                <form onSubmit={handleSaveRoute} className="grid grid-cols-1 md:grid-cols-5 gap-2.5 mb-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <input
                    type="text"
                    value={routeService}
                    onChange={e => setRouteService(e.target.value)}
                    placeholder="Service key (e.g. airtime)"
                    required
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                  />
                  <select
                    value={routeProvider}
                    onChange={e => setRouteProvider(e.target.value)}
                    aria-label="Target provider"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    {outbound.providers.map(p => (
                      <option key={p.provider_key} value={p.provider_key}>{p.provider_key}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={routePriority}
                    onChange={e => setRoutePriority(e.target.value)}
                    placeholder="Priority"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 px-2">
                    <input type="checkbox" checked={routePrimary} onChange={e => setRoutePrimary(e.target.checked)} />
                    <span>Primary</span>
                    <input type="checkbox" checked={routeFailover} onChange={e => setRouteFailover(e.target.checked)} className="ml-2" />
                    <span>Failover</span>
                  </label>
                  <button
                    type="submit"
                    disabled={busyKey === 'save_route'}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                  >
                    Save Route
                  </button>
                </form>
              )}

              <div className="space-y-2">
                {outbound.routes.map(r => (
                  <div key={r.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{r.business_service_key}</span>
                        <span className="text-slate-400">&rarr;</span>
                        <span className="font-mono font-bold text-slate-900 dark:text-white">{r.provider_key}</span>
                        <span className="text-[11px] text-slate-500">Priority #{r.priority_order} · {r.country_code}</span>
                      </div>
                      <p className="text-[11px] font-mono text-slate-500">
                        {r.route_code} · Linked Adapter: {r.linked_adapter_key}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {r.is_primary && <HacosStatusBadge label="Primary" tone="indigo" />}
                      <HacosStatusBadge label={r.failover_enabled ? 'Failover On' : 'No Failover'} tone={r.failover_enabled ? 'emerald' : 'slate'} />
                      <HacosStatusBadge label={r.is_enabled ? 'Enabled' : 'Paused'} tone={r.is_enabled ? 'emerald' : 'amber'} />
                    </div>
                  </div>
                ))}
              </div>
            </HacosDataPanel>
          </div>

          <HacosDataPanel
            title="Sandbox Dispatch & Failover Tester"
            description="Test idempotency keys, retries, and provider fallback without billing real wallets."
          >
            {canExecute ? (
              <form onSubmit={handleRunOutboundTest} className="space-y-3">
                <select
                  value={execService}
                  onChange={e => setExecService(e.target.value)}
                  aria-label="Service domain"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  {Array.from(new Set(outbound.routes.map(r => r.business_service_key))).map(sk => (
                    <option key={sk} value={sk}>{sk}</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={execOperation}
                  onChange={e => setExecOperation(e.target.value)}
                  placeholder="Operation (e.g. nin_verify, airtime_purchase)"
                  required
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={execMode}
                    onChange={e => setExecMode(e.target.value as any)}
                    aria-label="Execution mode"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="sandbox_test">Sandbox Test</option>
                    <option value="dry_run">Dry Run</option>
                  </select>
                  <select
                    value={execSimulateErr}
                    onChange={e => setExecSimulateErr(e.target.value)}
                    aria-label="Simulate primary failure"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="">No simulated error</option>
                    <option value="UPSTREAM_TIMEOUT">Simulate Primary Timeout</option>
                    <option value="PROVIDER_RATE_LIMITED">Simulate Primary 429</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={execIdemKey}
                  onChange={e => setExecIdemKey(e.target.value)}
                  placeholder="Idempotency key (optional)"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
                <button
                  type="submit"
                  disabled={busyKey === 'exec_test'}
                  className="w-full px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{busyKey === 'exec_test' ? 'Executing...' : 'Run Sandbox Dispatch'}</span>
                </button>
              </form>
            ) : (
              <HacosEmptyState title="Execution restricted" description="Requires hacos.integrations.execute permission." />
            )}

            {execResult && (
              <div className="mt-4 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono break-words space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">Latest Dispatch Outcome</p>
                <p className="text-slate-600 dark:text-slate-300">{JSON.stringify(execResult)}</p>
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {/* TAB 3: EXECUTION LOGS & COSTS */}
      {tab === 'execution_logs' && (
        <HacosDataPanel
          title="Outbound Provider Execution Logs & Cost Telemetry"
          description="Sanitized outbound calls with request correlation IDs, execution mode, failover trace, and estimated NGN/USD cost."
        >
          {outbound.logs.length === 0 ? (
            <HacosEmptyState title="No outbound logs yet" description="Run a provider health test or sandbox dispatch to record sanitized telemetry." />
          ) : (
            <div className="space-y-2">
              {outbound.logs.map(log => (
                <div key={log.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{log.provider_key}</span>
                      <span className="font-mono text-slate-700 dark:text-slate-300">{log.business_service_key}:{log.operation}</span>
                      {log.fallback_from_provider_key && (
                        <HacosStatusBadge label={`Failover from ${log.fallback_from_provider_key}`} tone="amber" />
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <HacosStatusBadge label={log.execution_mode} tone={log.execution_mode === 'live_provider' ? 'emerald' : 'indigo'} />
                      <HacosStatusBadge label={log.status} tone={log.status === 'success' ? 'emerald' : 'red'} />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                    <span>req: {log.request_id}{log.idempotency_key ? ` · idem: ${log.idempotency_key}` : ''}</span>
                    <span>latency: {log.latency_ms}ms · est: NGN {log.estimated_cost_ngn} / ${log.estimated_cost_usd}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      )}

      {/* TAB 4: BUSINESS ADAPTERS (PHASE L PRESERVED) */}
      {tab === 'business_adapters' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="8 Canonical Read-Only Business Domain Adapters"
            description="Adapters expose aggregate operational telemetry without creating duplicate wallets or transaction ledgers."
          >
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              {data.adapters.map(adp => {
                const enabled = Boolean(adp.is_enabled);
                return (
                  <div key={adp.adapter_key} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5 flex flex-col justify-between">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400">{adp.department_code}</span>
                        <HacosStatusBadge label={enabled ? 'Active' : 'Paused'} tone={enabled ? 'emerald' : 'amber'} />
                      </div>
                      <p className="text-xs font-bold text-slate-900 dark:text-white">{adp.domain_name}</p>
                      <p className="text-[11px] font-mono text-slate-500 truncate">
                        {adp.source_table} · Masked Read-Only
                      </p>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={!enabled || busyKey === `snap_${adp.adapter_key}`}
                        onClick={() => handleCaptureSnapshot(adp.adapter_key)}
                        className="flex-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-50"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Capture</span>
                      </button>
                      {canManage && (
                        <button
                          type="button"
                          disabled={busyKey === adp.adapter_key}
                          onClick={() => handleToggle(adp.adapter_key, enabled)}
                          aria-label={`Toggle ${adp.adapter_key}`}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-500"
                        >
                          {enabled ? <ToggleRight className="w-4 h-4 text-emerald-600" /> : <ToggleLeft className="w-4 h-4 text-slate-400" />}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </HacosDataPanel>

          {canExecute && (
            <HacosDataPanel
              title="Propose Governed Operational Action (Tier 3/4 Approval)"
              description="Direct wallet writes, credits, debits, and refunds are permanently blocked."
            >
              <form onSubmit={handleProposeAction} className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <select
                  value={propAdapter}
                  onChange={e => setPropAdapter(e.target.value)}
                  aria-label="Adapter domain"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {data.adapters.map(a => (
                    <option key={a.adapter_key} value={a.adapter_key}>{a.adapter_key} ({a.department_code})</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={propActionType}
                  onChange={e => setPropActionType(e.target.value)}
                  placeholder="Action key (e.g. recheck_queue)"
                  required
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  value={propTargetRef}
                  onChange={e => setPropTargetRef(e.target.value)}
                  placeholder="Target record ref (optional)"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={propRationale}
                    onChange={e => setPropRationale(e.target.value)}
                    placeholder="Governance rationale"
                    required
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={busyKey === 'propose'}
                    className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    Propose
                  </button>
                </div>
              </form>
            </HacosDataPanel>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <HacosDataPanel title="Recent Masked Domain Snapshots" description="Live read-only telemetry with masked entity identifiers.">
              {data.snapshots.length === 0 ? (
                <HacosEmptyState title="No snapshots captured yet" description="Click Capture on any active adapter card above to inspect domain telemetry." />
              ) : (
                <div className="space-y-2.5">
                  {data.snapshots.slice(0, 8).map(snap => {
                    const metrics = snap.summary_metrics || (snap.summary_metrics_json ? JSON.parse(snap.summary_metrics_json) : {});
                    return (
                      <div key={snap.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{snap.adapter_key}</span>
                          <span className="text-[11px] text-slate-500 tabular-nums">{snap.captured_at}</span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-700 dark:text-slate-300 break-words">
                          {JSON.stringify(metrics)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </HacosDataPanel>

            <HacosDataPanel title="Approval-Gated Action Proposals" description="Tracked against immutable SHA-256 governance approval payloads.">
              {data.proposals.length === 0 ? (
                <HacosEmptyState title="No proposals submitted" description="Submitted domain proposals appear here with linked approval IDs." />
              ) : (
                <div className="space-y-2.5">
                  {data.proposals.map(p => (
                    <div key={p.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-bold text-slate-900 dark:text-white">{p.proposal_code} · Tier {p.approval_tier}</span>
                        <HacosStatusBadge label={p.status.replace(/_/g, ' ')} tone={p.status === 'approved' ? 'emerald' : p.status === 'blocked' ? 'red' : 'amber'} />
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300">{p.action_type} ({p.adapter_key}) — {p.rationale}</p>
                    </div>
                  ))}
                </div>
              )}
            </HacosDataPanel>
          </div>
        </div>
      )}
    </div>
  );
}
