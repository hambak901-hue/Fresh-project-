/**
 * @file src/components/hacos/HacosPublicGatewayTab.tsx
 * HACOS Phase Q — Inbound Public API Gateway Admin Control Plane Tab.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Globe2,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { hacosApi } from '../../lib/hacos/api';
import type {
  HacosCustomerApiAccount,
  HacosCustomerApiKey,
  HacosPublicApiApp,
  HacosPublicApiEndpoint,
  HacosPublicGatewayOverviewResponse,
} from '../../types/hacos';
import { HacosDataPanel } from './HacosDataPanel';
import { HacosStatusBadge, type HacosBadgeTone } from './HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from './HacosStateViews';
import { HacosDeveloperPricingPanel } from './HacosDeveloperPricingPanel';

interface HacosPublicGatewayTabProps {
  canManage: boolean;
  isPrimaryCeo: boolean;
  apiAccounts: HacosCustomerApiAccount[];
  apiKeys: HacosCustomerApiKey[];
  refreshSignal: number;
  onOneTimeSecret: (secret: {
    keyLabel: string;
    accountCode?: string;
    plaintext: string;
    warning: string;
  }) => void;
  onNotice: (notice: { type: 'success' | 'error'; text: string }) => void;
}

function statusTone(status: string): HacosBadgeTone {
  switch (status) {
    case 'active':
    case 'success':
      return 'emerald';
    case 'pending_approval':
    case 'sandbox_simulated':
    case 'rate_limited':
      return 'amber';
    case 'blocked':
    case 'suspended':
    case 'revoked':
    case 'failed':
      return 'red';
    default:
      return 'slate';
  }
}

export function HacosPublicGatewayTab({
  canManage,
  isPrimaryCeo,
  apiAccounts,
  apiKeys,
  refreshSignal,
  onOneTimeSecret,
  onNotice,
}: HacosPublicGatewayTabProps) {
  const [data, setData] = useState<HacosPublicGatewayOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [appForm, setAppForm] = useState({
    api_account_id: apiAccounts[0]?.id || '',
    app_name: '',
    description: '',
    environment: 'sandbox' as 'sandbox' | 'production',
    ip_allowlist_text: '',
    scopes: ['public:read', 'catalog:read', 'account:read', 'telecom:read', 'printing:read'] as string[],
    status: 'pending_approval' as 'pending_approval' | 'active',
  });

  const [keyForm, setKeyForm] = useState({
    api_account_id: apiAccounts[0]?.id || '',
    app_id: '',
    environment: 'sandbox' as 'sandbox' | 'production',
    key_label: 'Partner Sandbox Key',
    ip_allowlist_text: '',
    rotate_from_key_id: '',
  });

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getPublicGatewayOverview();
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Unable to load Public API Gateway overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  useEffect(() => {
    if (!appForm.api_account_id && apiAccounts.length > 0) {
      setAppForm(prev => ({ ...prev, api_account_id: apiAccounts[0].id }));
    }
    if (!keyForm.api_account_id && apiAccounts.length > 0) {
      setKeyForm(prev => ({ ...prev, api_account_id: apiAccounts[0].id }));
    }
  }, [apiAccounts, appForm.api_account_id, keyForm.api_account_id]);

  const handleToggleScope = (scope: string) => {
    setAppForm(prev => {
      const exists = prev.scopes.includes(scope);
      return {
        ...prev,
        scopes: exists ? prev.scopes.filter(s => s !== scope) : [...prev.scopes, scope],
      };
    });
  };

  const handleCreateApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appForm.api_account_id || !appForm.app_name.trim()) {
      onNotice({ type: 'error', text: 'Select a customer API account and enter an application name.' });
      return;
    }
    setBusyKey('create_app');
    try {
      const ips = appForm.ip_allowlist_text
        .split(/[,\s]+/)
        .map(s => s.trim())
        .filter(Boolean);
      const res = await hacosApi.savePublicApiApp({
        api_account_id: appForm.api_account_id,
        app_name: appForm.app_name.trim(),
        description: appForm.description.trim() || undefined,
        environment: appForm.environment,
        allowed_scopes: appForm.scopes,
        ip_allowlist: ips,
        status: appForm.status,
      });
      onNotice({ type: 'success', text: `Public API app '${res.app.app_name}' registered (${res.app.app_code}).` });
      setAppForm(prev => ({ ...prev, app_name: '', description: '', ip_allowlist_text: '' }));
      await loadOverview();
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Failed to register Public API app.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAppStatus = async (app: HacosPublicApiApp, nextStatus: 'active' | 'suspended' | 'revoked') => {
    setBusyKey(`app:${app.id}:${nextStatus}`);
    try {
      await hacosApi.savePublicApiApp({ status: nextStatus, api_account_id: app.api_account_id }, app.id);
      onNotice({ type: 'success', text: `Application ${app.app_code} updated to ${nextStatus}.` });
      await loadOverview();
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Failed to update application status.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleEndpoint = async (
    ep: HacosPublicApiEndpoint,
    patch: { is_enabled?: boolean; production_supported?: boolean }
  ) => {
    setBusyKey(`ep:${ep.endpoint_key}`);
    try {
      await hacosApi.updatePublicApiEndpoint(ep.endpoint_key, patch);
      onNotice({ type: 'success', text: `Updated endpoint policy for ${ep.endpoint_key}.` });
      await loadOverview();
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Failed to update endpoint.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleIssueKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyForm.api_account_id) {
      onNotice({ type: 'error', text: 'Select a customer API account.' });
      return;
    }
    setBusyKey('issue_key');
    try {
      const ips = keyForm.ip_allowlist_text
        .split(/[,\s]+/)
        .map(s => s.trim())
        .filter(Boolean);
      const res = await hacosApi.issueOrRotatePublicApiKey(keyForm.api_account_id, {
        app_id: keyForm.app_id || undefined,
        environment: keyForm.environment,
        key_label: keyForm.key_label.trim() || 'Partner API Key',
        ip_allowlist: ips.length > 0 ? ips : undefined,
        rotate_from_key_id: keyForm.rotate_from_key_id || undefined,
      });
      onOneTimeSecret({
        keyLabel: res.api_key.key_label,
        accountCode: res.api_key.account_code || keyForm.api_account_id,
        plaintext: res.plaintext_key_once,
        warning: res.one_time_secret_warning,
      });
      onNotice({
        type: 'success',
        text: keyForm.rotate_from_key_id
          ? 'API key rotated. Previous key revoked and new one-time secret issued.'
          : 'Public API key issued. Copy the secret now—only its SHA-256 digest is stored.',
      });
      setKeyForm(prev => ({ ...prev, rotate_from_key_id: '' }));
      await loadOverview();
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Failed to issue Public API key.' });
    } finally {
      setBusyKey(null);
    }
  };

  if (loading) {
    return <HacosLoadingState label="Loading Public API Gateway control plane..." />;
  }

  if (error || !data) {
    return <HacosErrorState message={error || 'Gateway overview unavailable.'} onRetry={loadOverview} />;
  }

  const s = data.summary;

  return (
    <div className="space-y-5">
      {/* Fail-Closed CEO Gate Notice */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
            <Globe2 className="w-4 h-4" />
          </div>
          <div className="space-y-0.5 text-xs">
            <p className="font-bold text-slate-900 dark:text-white">
              Inbound Public API Gateway (`/api/v1/public/*`) — Isolated Consumer Boundary
            </p>
            <p className="text-slate-600 dark:text-slate-400">
              Authenticates solely via <code className="font-mono">hbk_*</code> consumer API keys (human JWTs rejected).
              Live traffic and wallet billing remain fail-closed unless unlocked in the CEO Commercialization Gate tab.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadOverview}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Gateway</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Gateway Kill Switch</p>
          <div className="mt-1.5">
            <HacosStatusBadge
              label={s.customer_api_access_enabled ? 'OPEN' : 'LOCKED CLOSED'}
              tone={s.customer_api_access_enabled ? 'emerald' : 'red'}
            />
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Partner Apps</p>
          <p className="text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {s.apps_active} / {s.apps_total}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Exposed Endpoints</p>
          <p className="text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {s.endpoints_enabled} / {s.endpoints_total}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Inbound Requests</p>
          <p className="text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {s.requests_logged}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Abuse Lockouts</p>
          <p className="text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {s.blocked_abuse_subjects}
          </p>
        </div>
      </div>

      {/* Partner Applications Registry */}
      <HacosDataPanel
        title={`Registered Public API Applications (${data.apps.length})`}
        description="Bind partner apps to sandbox or production environments, scopes, and IPv4/CIDR allowlists. Activating production apps requires CEO authority or a Tier 4 approval."
      >
        <div className="space-y-4">
          {canManage && (
            <form
              onSubmit={handleCreateApp}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3 text-xs"
            >
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold mb-1">API Account</label>
                  <select
                    value={appForm.api_account_id}
                    onChange={e => setAppForm(prev => ({ ...prev, api_account_id: e.target.value }))}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="">Select account...</option>
                    {apiAccounts.map(acc => (
                      <option key={acc.id} value={acc.id}>
                        {acc.account_code} — {acc.customer_email || acc.user_id}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Application Name</label>
                  <input
                    type="text"
                    value={appForm.app_name}
                    onChange={e => setAppForm(prev => ({ ...prev, app_name: e.target.value }))}
                    placeholder="e.g. Acme Telecom Reseller"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Environment</label>
                  <select
                    value={appForm.environment}
                    onChange={e =>
                      setAppForm(prev => ({ ...prev, environment: e.target.value as 'sandbox' | 'production' }))
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="sandbox">sandbox (no live billing)</option>
                    <option value="production">production (CEO gate required)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">IP Allowlist (comma/CIDR)</label>
                  <input
                    type="text"
                    value={appForm.ip_allowlist_text}
                    onChange={e => setAppForm(prev => ({ ...prev, ip_allowlist_text: e.target.value }))}
                    placeholder="e.g. 41.203.1.0/24"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block font-semibold">Allowed Scopes</span>
                <div className="flex flex-wrap gap-1.5">
                  {data.valid_scopes.map(sc => {
                    const checked = appForm.scopes.includes(sc);
                    return (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => handleToggleScope(sc)}
                        className={`px-2 py-1 rounded-md border font-mono text-[11px] transition ${
                          checked
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {sc}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="inline-flex items-center gap-2">
                  <span className="font-semibold">Initial Status:</span>
                  <select
                    value={appForm.status}
                    onChange={e =>
                      setAppForm(prev => ({ ...prev, status: e.target.value as 'pending_approval' | 'active' }))
                    }
                    className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="pending_approval">pending_approval</option>
                    {(appForm.environment === 'sandbox' || isPrimaryCeo) && (
                      <option value="active">active</option>
                    )}
                  </select>
                </label>
                <button
                  type="submit"
                  disabled={busyKey === 'create_app'}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{busyKey === 'create_app' ? 'Registering...' : 'Register Public App'}</span>
                </button>
              </div>
            </form>
          )}

          {data.apps.length === 0 ? (
            <HacosEmptyState
              title="No Public API Applications Yet"
              description="Register a sandbox partner application above to test scoped gateway authentication and rate limits."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-3 font-semibold">Application</th>
                    <th className="py-2 pr-3 font-semibold">Account</th>
                    <th className="py-2 pr-3 font-semibold">Env</th>
                    <th className="py-2 pr-3 font-semibold">Scopes</th>
                    <th className="py-2 pr-3 font-semibold">IP Allowlist</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.apps.map(app => (
                    <tr key={app.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-slate-900 dark:text-white">{app.app_name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{app.app_code}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-mono text-[11px]">{app.account_code || app.api_account_id}</div>
                        <div className="text-[11px] text-slate-500">{app.customer_email || '—'}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <HacosStatusBadge
                          label={app.environment}
                          tone={app.environment === 'production' ? 'red' : 'amber'}
                        />
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[10px] text-slate-600 dark:text-slate-300 max-w-[200px]">
                        {(app.allowed_scopes || []).join(', ') || '—'}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {(app.ip_allowlist || []).length > 0 ? app.ip_allowlist.join(', ') : 'Any IP'}
                      </td>
                      <td className="py-2.5 pr-3">
                        <HacosStatusBadge label={app.status} tone={statusTone(app.status)} />
                      </td>
                      <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                        {canManage && app.status !== 'active' && (
                          <button
                            type="button"
                            disabled={busyKey === `app:${app.id}:active`}
                            onClick={() => handleAppStatus(app, 'active')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold disabled:opacity-50"
                          >
                            Approve
                          </button>
                        )}
                        {canManage && app.status === 'active' && (
                          <button
                            type="button"
                            disabled={busyKey === `app:${app.id}:suspended`}
                            onClick={() => handleAppStatus(app, 'suspended')}
                            className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold disabled:opacity-50"
                          >
                            Suspend
                          </button>
                        )}
                        {canManage && app.status !== 'revoked' && (
                          <button
                            type="button"
                            disabled={busyKey === `app:${app.id}:revoked`}
                            onClick={() => handleAppStatus(app, 'revoked')}
                            className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold disabled:opacity-50"
                          >
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </HacosDataPanel>

      {/* Issue / Rotate Bound Consumer API Key */}
      {canManage && (
        <HacosDataPanel
          title="Issue or Rotate App-Bound Consumer API Key"
          description="Generates hbk_test_* (sandbox) or hbk_live_* (production) keys bound to an app and IP allowlist. Rotating immediately revokes the prior key."
        >
          <form onSubmit={handleIssueKey} className="grid grid-cols-1 md:grid-cols-6 gap-3 text-xs items-end">
            <div>
              <label className="block font-semibold mb-1">Account</label>
              <select
                value={keyForm.api_account_id}
                onChange={e => setKeyForm(prev => ({ ...prev, api_account_id: e.target.value, app_id: '' }))}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="">Select account...</option>
                {apiAccounts.map(acc => (
                  <option key={acc.id} value={acc.id}>
                    {acc.account_code}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Bind to App</label>
              <select
                value={keyForm.app_id}
                onChange={e => setKeyForm(prev => ({ ...prev, app_id: e.target.value }))}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="">Account-level (optional)</option>
                {data.apps
                  .filter(a => !keyForm.api_account_id || a.api_account_id === keyForm.api_account_id)
                  .map(a => (
                    <option key={a.id} value={a.id}>
                      {a.app_code} ({a.environment})
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Environment</label>
              <select
                value={keyForm.environment}
                onChange={e =>
                  setKeyForm(prev => ({ ...prev, environment: e.target.value as 'sandbox' | 'production' }))
                }
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="sandbox">sandbox</option>
                <option value="production">production</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Key Label</label>
              <input
                type="text"
                value={keyForm.key_label}
                onChange={e => setKeyForm(prev => ({ ...prev, key_label: e.target.value }))}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Rotate From (optional)</label>
              <select
                value={keyForm.rotate_from_key_id}
                onChange={e => setKeyForm(prev => ({ ...prev, rotate_from_key_id: e.target.value }))}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="">New key (no rotation)</option>
                {apiKeys
                  .filter(k => k.status === 'active' && (!keyForm.api_account_id || k.api_account_id === keyForm.api_account_id))
                  .map(k => (
                    <option key={k.id} value={k.id}>
                      {k.key_prefix}... ({k.key_label})
                    </option>
                  ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={busyKey === 'issue_key'}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{keyForm.rotate_from_key_id ? 'Rotate Key' : 'Issue Key'}</span>
            </button>
          </form>
        </HacosDataPanel>
      )}

      {/* Approved Public Endpoint Catalogue */}
      <HacosDataPanel
        title={`Approved Public Endpoint Catalogue (${data.endpoints.length})`}
        description="Explicit allowlist of endpoints exposed under /api/v1/public/*. Internal admin, staff, finance, and Runware standalone resale endpoints are excluded."
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-2 pr-3 font-semibold">Method & Path</th>
                <th className="py-2 pr-3 font-semibold">Category</th>
                <th className="py-2 pr-3 font-semibold">Scope</th>
                <th className="py-2 pr-3 font-semibold">Phase P Route</th>
                <th className="py-2 pr-3 font-semibold">RPM / Max Payload</th>
                <th className="py-2 pr-3 font-semibold">Flags</th>
                <th className="py-2 text-right font-semibold">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.endpoints.map(ep => (
                <tr key={ep.id}>
                  <td className="py-2.5 pr-3">
                    <div className="font-mono text-[11px] font-semibold text-slate-900 dark:text-white">
                      <span className="text-indigo-600 dark:text-indigo-400 mr-1.5">{ep.http_method}</span>
                      {ep.path_pattern}
                    </div>
                    <div className="text-[11px] text-slate-500">{ep.summary}</div>
                  </td>
                  <td className="py-2.5 pr-3 uppercase text-[10px] font-semibold text-slate-600 dark:text-slate-400">
                    {ep.service_category}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px]">{ep.required_scope}</td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-500">
                    {ep.outbound_service_code || '—'}
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-[11px]">
                    {ep.rate_limit_rpm} rpm · {Math.round(ep.max_payload_bytes / 1024)} KB
                  </td>
                  <td className="py-2.5 pr-3 space-x-1 whitespace-nowrap">
                    <HacosStatusBadge label={ep.is_enabled ? 'ENABLED' : 'PAUSED'} tone={ep.is_enabled ? 'emerald' : 'slate'} />
                    {ep.production_supported && <HacosStatusBadge label="PROD" tone="amber" />}
                    {ep.is_runware_derived && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-red-600">
                        <Lock className="w-3 h-3" /> RUNWARE LOCK
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                    {canManage && (
                      <>
                        <button
                          type="button"
                          disabled={busyKey === `ep:${ep.endpoint_key}` || (ep.is_runware_derived && s.runware_standalone_api_blocked)}
                          onClick={() => handleToggleEndpoint(ep, { is_enabled: !ep.is_enabled })}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold disabled:opacity-40"
                        >
                          {ep.is_enabled ? 'Disable' : 'Enable'}
                        </button>
                        {ep.requires_wallet_billing && (
                          <button
                            type="button"
                            disabled={busyKey === `ep:${ep.endpoint_key}`}
                            onClick={() => handleToggleEndpoint(ep, { production_supported: !ep.production_supported })}
                            className="px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/10 text-[11px] font-semibold disabled:opacity-40"
                          >
                            {ep.production_supported ? 'Lock Sandbox' : 'Allow Prod'}
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </HacosDataPanel>

      {/* Request Audit Log & Abuse Protection */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2">
          <HacosDataPanel
            title={`Inbound Request Audit Log (${data.requests.length})`}
            description="Traceable consumer gateway requests with X-Request-Id, billing mode, error codes, and zero raw PII/secrets."
          >
            {data.requests.length === 0 ? (
              <HacosEmptyState
                title="No Inbound Requests Recorded"
                description="Calls targeting /api/v1/public/* will appear here with latency, status, and request correlation IDs."
              />
            ) : (
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3 font-semibold">Request ID</th>
                      <th className="py-2 pr-3 font-semibold">Endpoint</th>
                      <th className="py-2 pr-3 font-semibold">Status</th>
                      <th className="py-2 pr-3 font-semibold">Billing</th>
                      <th className="py-2 text-right font-semibold">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.requests.map(r => (
                      <tr key={r.id}>
                        <td className="py-2 pr-3 font-mono text-[10px] text-slate-600 dark:text-slate-300">
                          <div>{r.request_id}</div>
                          <div className="text-slate-400">{r.account_code || 'unauth'}</div>
                        </td>
                        <td className="py-2 pr-3">
                          <div className="font-mono text-[11px]">
                            {r.http_method} {r.request_path}
                          </div>
                          {r.error_code && (
                            <div className="font-mono text-[10px] text-red-600 dark:text-red-400">{r.error_code}</div>
                          )}
                        </td>
                        <td className="py-2 pr-3">
                          <HacosStatusBadge label={`${r.http_status} ${r.status}`} tone={statusTone(r.status)} />
                        </td>
                        <td className="py-2 pr-3 text-[11px]">
                          <div>{r.billing_mode}</div>
                          {r.charged_amount_ngn > 0 && (
                            <div className="font-mono text-emerald-600">₦{r.charged_amount_ngn.toFixed(2)}</div>
                          )}
                        </td>
                        <td className="py-2 text-right font-mono text-[11px] tabular-nums">{r.latency_ms} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>
        </div>

        <HacosDataPanel
          title="Abuse & Brute-Force Lockouts"
          description="Automatic 15-minute lockout after 5 invalid API key attempts per hashed source IP."
        >
          {data.abuse_counters.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500 space-y-1.5">
              <ShieldCheck className="w-5 h-5 mx-auto text-emerald-500" />
              <p>No active brute-force counters.</p>
            </div>
          ) : (
            <div className="space-y-2.5 text-xs">
              {data.abuse_counters.map(c => {
                const blocked = Boolean(c.blocked_until && Date.parse(c.blocked_until) > Date.now());
                return (
                  <div
                    key={c.id}
                    className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] truncate">{c.subject_key.slice(0, 22)}...</span>
                      <HacosStatusBadge
                        label={blocked ? 'LOCKED' : 'MONITORED'}
                        tone={blocked ? 'red' : 'amber'}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        {blocked ? <ShieldAlert className="w-3 h-3 text-red-500" /> : <Activity className="w-3 h-3" />}
                        {c.failure_count} failures
                      </span>
                      <span className="font-mono">{c.last_error_code || '—'}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </HacosDataPanel>
      </div>

      <HacosDeveloperPricingPanel
        isPrimaryCeo={isPrimaryCeo}
        refreshSignal={refreshSignal}
        onNotice={onNotice}
      />
    </div>
  );
}

export default HacosPublicGatewayTab;
