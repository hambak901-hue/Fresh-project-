/**
 * @file src/components/developer/DeveloperPortalPage.tsx
 * HACOS Phase R — Customer Developer Portal & Interactive OpenAPI 3.1 Reference.
 * Strictly isolated from internal admin consoles; manages ONLY the signed-in customer's
 * onboarding, developer terms, sandbox apps, hbk_* keys, usage analytics, OpenAPI 3.1 docs,
 * controlled Sandbox API Explorer, and doc feedback.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  Code2,
  Copy,
  KeyRound,
  MessageSquarePlus,
  Play,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { getStoredToken } from '../../lib/api';

type PortalTab = 'onboarding' | 'apps_keys' | 'docs' | 'explorer' | 'analytics_feedback' | 'billing';

interface PortalData {
  success: boolean;
  terms_version: string;
  gate_status: {
    customer_api_access_enabled: boolean;
    live_wallet_billing_enabled: boolean;
    runware_standalone_api_blocked: boolean;
  };
  profile: Record<string, any> | null;
  api_account: Record<string, any> | null;
  apps: Array<Record<string, any>>;
  api_keys: Array<Record<string, any>>;
  recent_requests: Array<Record<string, any>>;
  feedback: Array<Record<string, any>>;
  analytics: {
    total_recent_requests: number;
    error_count: number;
    error_rate_pct: number;
    daily_requests_used: number;
    daily_request_limit: number;
    monthly_request_limit: number;
    active_apps_count: number;
    active_keys_count: number;
  };
  valid_scopes: string[];
  openapi_spec: {
    openapi: string;
    info: { title: string; version: string; description: string };
    paths: Record<string, Record<string, any>>;
  };
}

function authHeaders() {
  const token = getStoredToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export function DeveloperPortalPage() {
  const [data, setData] = useState<PortalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PortalTab>('onboarding');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [oneTimeKey, setOneTimeKey] = useState<{ label: string; secret: string; warning: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Onboarding form
  const [profileForm, setProfileForm] = useState({
    organization_name: '',
    website_url: '',
    primary_use_case: '',
    technical_contact_email: '',
    webhook_default_url: '',
    accept_terms: false,
  });

  // App creation form
  const [appForm, setAppForm] = useState({
    app_name: '',
    description: '',
    environment: 'sandbox' as 'sandbox' | 'production',
    ip_allowlist_text: '',
    allowed_scopes: ['public:read', 'catalog:read', 'account:read', 'telecom:read', 'printing:read'] as string[],
  });

  // Key creation form
  const [keyForm, setKeyForm] = useState({
    app_id: '',
    key_label: 'Sandbox Integration Key',
    rotate_from_key_id: '',
  });

  // Sandbox explorer state (secret kept ONLY in memory during session)
  const [explorerPath, setExplorerPath] = useState('GET /api/v1/public/health');
  const [explorerKey, setExplorerKey] = useState('');
  const [explorerIdem, setExplorerIdem] = useState('sbx_demo_001');
  const [explorerBody, setExplorerBody] = useState('{\n  "nin": "12345678901"\n}');
  const [explorerResult, setExplorerResult] = useState<{ status: number; requestId: string; body: string } | null>(null);

  // Feedback form
  const [fbForm, setFbForm] = useState({
    endpoint_key: '',
    category: 'clarity',
    rating: 5,
    comment: '',
  });

  // Phase S read-only billing summary
  const [billing, setBilling] = useState<{
    authoritative_wallet_balance_ngn: number;
    subscriptions: Array<Record<string, any>>;
    invoices: Array<Record<string, any>>;
    zero_duplicate_ledgers: boolean;
  } | null>(null);

  const loadPortal = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await fetch('/api/developer-portal/overview', { headers: authHeaders() });
      const json = await r.json();
      if (!r.ok || !json.success) {
        throw new Error(json.error || 'Unable to load developer portal.');
      }
      setData(json);
      if (json.profile) {
        setProfileForm({
          organization_name: json.profile.organization_name || '',
          website_url: json.profile.website_url || '',
          primary_use_case: json.profile.primary_use_case || '',
          technical_contact_email: json.profile.technical_contact_email || '',
          webhook_default_url: json.profile.webhook_default_url || '',
          accept_terms: Boolean(json.profile.terms_accepted_at),
        });
      }
      if (json.apps?.length > 0 && !keyForm.app_id) {
        setKeyForm(prev => ({ ...prev, app_id: json.apps[0].id }));
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load developer portal.');
    } finally {
      setLoading(false);
    }
  }, [keyForm.app_id]);

  useEffect(() => {
    loadPortal();
  }, [loadPortal]);

  useEffect(() => {
    if (activeTab !== 'billing') return;
    fetch('/api/developer-portal/billing', { headers: authHeaders() })
      .then(r => r.json())
      .then(json => {
        if (json?.success) setBilling(json);
      })
      .catch(() => undefined);
  }, [activeTab]);

  const docEntries = useMemo(() => {
    const out: Array<{ method: string; path: string; op: Record<string, any> }> = [];
    const paths = data?.openapi_spec?.paths || {};
    for (const [p, methods] of Object.entries(paths)) {
      for (const [m, op] of Object.entries(methods)) {
        out.push({ method: m.toUpperCase(), path: p, op });
      }
    }
    return out;
  }, [data?.openapi_spec?.paths]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('profile');
    setNotice(null);
    try {
      const r = await fetch('/api/developer-portal/profile', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(profileForm),
      });
      const json = await r.json();
      if (!r.ok || !json.success) throw new Error(json.error || 'Failed to save developer profile.');
      setNotice({ type: 'success', text: 'Developer profile and terms status saved.' });
      await loadPortal();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to save profile.' });
    } finally {
      setBusy(null);
    }
  };

  const handleCreateApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('create_app');
    setNotice(null);
    try {
      const ips = appForm.ip_allowlist_text.split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
      const r = await fetch('/api/developer-portal/apps', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          app_name: appForm.app_name,
          description: appForm.description,
          environment: appForm.environment,
          allowed_scopes: appForm.allowed_scopes,
          ip_allowlist: ips,
        }),
      });
      const json = await r.json();
      if (!r.ok || !json.success) throw new Error(json.error || 'Unable to register app.');
      setNotice({
        type: 'success',
        text:
          appForm.environment === 'production'
            ? `Production app '${json.app.app_name}' submitted for CEO/Admin approval.`
            : `Sandbox app '${json.app.app_name}' created and active for testing.`,
      });
      setAppForm(prev => ({ ...prev, app_name: '', description: '', ip_allowlist_text: '' }));
      setKeyForm(prev => ({ ...prev, app_id: json.app.id }));
      await loadPortal();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to create developer app.' });
    } finally {
      setBusy(null);
    }
  };

  const handleIssueKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('issue_key');
    setNotice(null);
    try {
      const r = await fetch('/api/developer-portal/keys', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          app_id: keyForm.app_id,
          key_label: keyForm.key_label,
          rotate_from_key_id: keyForm.rotate_from_key_id || undefined,
        }),
      });
      const json = await r.json();
      if (!r.ok || !json.success) throw new Error(json.error || 'Unable to issue API key.');
      setCopied(false);
      setOneTimeKey({
        label: json.api_key.key_label,
        secret: json.plaintext_key_once,
        warning: json.one_time_secret_warning,
      });
      setExplorerKey(json.plaintext_key_once);
      setKeyForm(prev => ({ ...prev, rotate_from_key_id: '' }));
      setNotice({ type: 'success', text: 'API key issued. Copy the secret now before leaving this view.' });
      await loadPortal();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to issue API key.' });
    } finally {
      setBusy(null);
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    setBusy(`revoke:${keyId}`);
    setNotice(null);
    try {
      const r = await fetch(`/api/developer-portal/keys/${encodeURIComponent(keyId)}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const json = await r.json();
      if (!r.ok || !json.success) throw new Error(json.error || 'Failed to revoke key.');
      setNotice({ type: 'success', text: 'API key revoked permanently.' });
      await loadPortal();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to revoke key.' });
    } finally {
      setBusy(null);
    }
  };

  const handleRunExplorer = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('explorer');
    setExplorerResult(null);
    try {
      const [method, rawPath] = explorerPath.split(' ');
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Api-Environment': 'sandbox',
      };
      if (explorerKey.trim()) headers['X-Api-Key'] = explorerKey.trim();
      if (method === 'POST' && explorerIdem.trim()) headers['Idempotency-Key'] = explorerIdem.trim();
      const r = await fetch(rawPath, {
        method,
        headers,
        body: method === 'POST' ? explorerBody : undefined,
      });
      const text = await r.text();
      let formatted = text;
      try {
        formatted = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // leave raw
      }
      setExplorerResult({
        status: r.status,
        requestId: r.headers.get('x-request-id') || '—',
        body: formatted,
      });
      await loadPortal();
    } catch (err: any) {
      setExplorerResult({
        status: 0,
        requestId: '—',
        body: err?.message || 'Network error calling sandbox endpoint.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('feedback');
    setNotice(null);
    try {
      const r = await fetch('/api/developer-portal/feedback', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(fbForm),
      });
      const json = await r.json();
      if (!r.ok || !json.success) throw new Error(json.error || 'Failed to submit feedback.');
      setFbForm(prev => ({ ...prev, comment: '' }));
      setNotice({ type: 'success', text: 'Documentation feedback submitted. Thank you!' });
      await loadPortal();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to submit feedback.' });
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="p-8 text-center text-sm text-slate-500">
        Loading Developer Portal &amp; OpenAPI 3.1 reference...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 rounded-2xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 text-sm text-red-700 dark:text-red-200 space-y-3">
        <p>{error || 'Developer portal unavailable.'}</p>
        <button
          type="button"
          onClick={loadPortal}
          className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Environment Gate Notice */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Code2 className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
            <span>Developer Portal &amp; API Docs</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Self-service onboarding, sandbox apps, <code className="font-mono">hbk_*</code> API keys, OpenAPI 3.1 documentation, and request analytics.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`px-2.5 py-1 rounded-full font-semibold ${
              data.gate_status.customer_api_access_enabled
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                : 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
            }`}
          >
            Gateway: {data.gate_status.customer_api_access_enabled ? 'OPEN' : 'PRE-LAUNCH (GATED)'}
          </span>
          <span className="px-2.5 py-1 rounded-full font-semibold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            Live Billing: {data.gate_status.live_wallet_billing_enabled ? 'ENABLED' : 'LOCKED (SANDBOX ONLY)'}
          </span>
          <button
            type="button"
            onClick={loadPortal}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {!data.gate_status.customer_api_access_enabled && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Public API traffic is currently locked closed pending CEO &amp; security launch approval. You may complete onboarding, review OpenAPI 3.1 specs, and prepare sandbox applications now; live wallet charges remain disabled.
          </span>
        </div>
      )}

      {notice && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
              : 'border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {oneTimeKey && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 dark:bg-amber-500/10 p-4 space-y-2 text-xs">
          <p className="font-bold text-amber-900 dark:text-amber-200">
            One-Time API Key Secret — {oneTimeKey.label}
          </p>
          <p className="text-amber-800 dark:text-amber-300">{oneTimeKey.warning}</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="px-3 py-1.5 rounded-lg bg-slate-900 text-emerald-300 font-mono break-all select-all">
              {oneTimeKey.secret}
            </code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(oneTimeKey.secret);
                setCopied(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Once'}
            </button>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { id: 'onboarding', label: 'Onboarding & Terms', icon: ShieldCheck },
          { id: 'apps_keys', label: 'Apps & API Keys', icon: KeyRound },
          { id: 'docs', label: 'OpenAPI 3.1 Docs', icon: BookOpen },
          { id: 'explorer', label: 'Sandbox Explorer', icon: Play },
          { id: 'analytics_feedback', label: 'Usage & Feedback', icon: Activity },
          { id: 'billing', label: 'Billing & Invoices', icon: Receipt },
        ].map(t => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as PortalTab)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition ${
                active
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: ONBOARDING & TERMS */}
      {activeTab === 'onboarding' && (
        <form onSubmit={handleSaveProfile} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Developer Profile &amp; Terms Acceptance</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Organization / Business Name</label>
              <input
                type="text"
                value={profileForm.organization_name}
                onChange={e => setProfileForm(prev => ({ ...prev, organization_name: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Technical Contact Email</label>
              <input
                type="email"
                value={profileForm.technical_contact_email}
                onChange={e => setProfileForm(prev => ({ ...prev, technical_contact_email: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Website URL</label>
              <input
                type="url"
                value={profileForm.website_url}
                onChange={e => setProfileForm(prev => ({ ...prev, website_url: e.target.value }))}
                placeholder="https://example.com"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Primary Use Case</label>
              <input
                type="text"
                value={profileForm.primary_use_case}
                onChange={e => setProfileForm(prev => ({ ...prev, primary_use_case: e.target.value }))}
                placeholder="e.g. VTU & identity verification integration"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
            <input
              type="checkbox"
              checked={profileForm.accept_terms}
              onChange={e => setProfileForm(prev => ({ ...prev, accept_terms: e.target.checked }))}
              className="mt-0.5"
            />
            <span>
              I accept the HambakTech Developer API Terms ({data.terms_version}), rate limits, IP/scope restrictions, data protection obligations, and the prohibition on unauthorized third-party resale.
            </span>
          </label>

          <button
            type="submit"
            disabled={busy === 'profile'}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
          >
            {busy === 'profile' ? 'Saving...' : 'Save Developer Profile'}
          </button>
        </form>
      )}

      {/* TAB 2: APPS & API KEYS */}
      {activeTab === 'apps_keys' && (
        <div className="space-y-5 text-xs">
          <form onSubmit={handleCreateApp} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Register Developer Application</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                required
                placeholder="Application Name"
                value={appForm.app_name}
                onChange={e => setAppForm(prev => ({ ...prev, app_name: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <select
                value={appForm.environment}
                onChange={e => setAppForm(prev => ({ ...prev, environment: e.target.value as 'sandbox' | 'production' }))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="sandbox">sandbox (instant, no billing)</option>
                <option value="production">production (CEO approval required)</option>
              </select>
              <input
                type="text"
                placeholder="IP Allowlist (optional CIDR)"
                value={appForm.ip_allowlist_text}
                onChange={e => setAppForm(prev => ({ ...prev, ip_allowlist_text: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {data.valid_scopes.map(sc => {
                const on = appForm.allowed_scopes.includes(sc);
                return (
                  <button
                    key={sc}
                    type="button"
                    onClick={() =>
                      setAppForm(prev => ({
                        ...prev,
                        allowed_scopes: on
                          ? prev.allowed_scopes.filter(x => x !== sc)
                          : [...prev.allowed_scopes, sc],
                      }))
                    }
                    className={`px-2 py-1 rounded border font-mono text-[11px] ${
                      on
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {sc}
                  </button>
                );
              })}
            </div>
            <button
              type="submit"
              disabled={busy === 'create_app'}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
            >
              {busy === 'create_app' ? 'Creating...' : 'Create Application'}
            </button>
          </form>

          <form onSubmit={handleIssueKey} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block font-semibold mb-1">Application</label>
              <select
                value={keyForm.app_id}
                onChange={e => setKeyForm(prev => ({ ...prev, app_id: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Select app...</option>
                {data.apps.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.app_name} ({a.environment} · {a.status})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Key Label</label>
              <input
                type="text"
                value={keyForm.key_label}
                onChange={e => setKeyForm(prev => ({ ...prev, key_label: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Rotate Existing Key</label>
              <select
                value={keyForm.rotate_from_key_id}
                onChange={e => setKeyForm(prev => ({ ...prev, rotate_from_key_id: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Issue brand new key</option>
                {data.api_keys
                  .filter(k => k.status === 'active')
                  .map(k => (
                    <option key={k.id} value={k.id}>
                      {k.key_prefix}... ({k.key_label})
                    </option>
                  ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={busy === 'issue_key' || !keyForm.app_id}
              className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-indigo-600 text-white font-semibold disabled:opacity-50"
            >
              {keyForm.rotate_from_key_id ? 'Rotate Key' : 'Issue Key'}
            </button>
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 overflow-x-auto">
            <h3 className="text-sm font-bold mb-3">Your API Keys ({data.api_keys.length})</h3>
            {data.api_keys.length === 0 ? (
              <p className="text-slate-500">No API keys issued yet.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 pr-3">Label / Masked Key</th>
                    <th className="py-2 pr-3">Env</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.api_keys.map(k => (
                    <tr key={k.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold">{k.key_label}</div>
                        <div className="font-mono text-[11px] text-slate-500">{k.secret_masked}</div>
                      </td>
                      <td className="py-2.5 pr-3 uppercase font-semibold">{k.environment || 'sandbox'}</td>
                      <td className="py-2.5 pr-3">{k.status}</td>
                      <td className="py-2.5 text-right">
                        {k.status === 'active' && (
                          <button
                            type="button"
                            disabled={busy === `revoke:${k.id}`}
                            onClick={() => handleRevokeKey(k.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-semibold disabled:opacity-50"
                          >
                            <Trash2 className="w-3 h-3" />
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: OPENAPI 3.1 DOCS */}
      {activeTab === 'docs' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <p className="text-slate-600 dark:text-slate-400">
              Generated directly from Phase Q&apos;s live endpoint catalogue (OpenAPI <code className="font-mono">{data.openapi_spec.openapi}</code>).
            </p>
            <a
              href="/api/v1/public/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-mono font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              View Raw openapi.json
            </a>
          </div>
          <div className="grid grid-cols-1 gap-3">
            {docEntries.map(entry => (
              <div
                key={`${entry.method}:${entry.path}`}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono font-bold text-slate-900 dark:text-white">
                    <span className={entry.method === 'POST' ? 'text-emerald-600 mr-2' : 'text-indigo-600 mr-2'}>
                      {entry.method}
                    </span>
                    {entry.path}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                      {entry.op['x-required-scope']}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[10px] font-semibold">
                      {entry.op['x-rate-limit-rpm']} rpm
                    </span>
                  </div>
                </div>
                <p className="text-slate-600 dark:text-slate-400">{entry.op.summary}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: SANDBOX API EXPLORER */}
      {activeTab === 'explorer' && (
        <form onSubmit={handleRunExplorer} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
          <p className="text-amber-700 dark:text-amber-300 font-semibold">
            Sandbox Mode Only — Explorer sends <code className="font-mono">X-Api-Environment: sandbox</code> and never triggers live wallet debits.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold mb-1">Endpoint</label>
              <select
                value={explorerPath}
                onChange={e => setExplorerPath(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              >
                {docEntries.map(e => (
                  <option key={`${e.method}:${e.path}`} value={`${e.method} ${e.path}`}>
                    {e.method} {e.path}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Sandbox API Key (in-memory only)</label>
              <input
                type="password"
                value={explorerKey}
                onChange={e => setExplorerKey(e.target.value)}
                placeholder="hbk_test_..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Idempotency-Key (for POST)</label>
              <input
                type="text"
                value={explorerIdem}
                onChange={e => setExplorerIdem(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
          </div>
          {explorerPath.startsWith('POST ') && (
            <div>
              <label className="block font-semibold mb-1">JSON Request Body</label>
              <textarea
                rows={4}
                value={explorerBody}
                onChange={e => setExplorerBody(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
          )}
          <button
            type="submit"
            disabled={busy === 'explorer'}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {busy === 'explorer' ? 'Sending...' : 'Send Sandbox Request'}
          </button>
          {explorerResult && (
            <div className="rounded-xl bg-slate-950 text-emerald-300 p-4 font-mono text-[11px] space-y-2 overflow-x-auto">
              <div className="text-slate-400">
                HTTP {explorerResult.status} · X-Request-Id: {explorerResult.requestId}
              </div>
              <pre>{explorerResult.body}</pre>
            </div>
          )}
        </form>
      )}

      {/* TAB 5: ANALYTICS & DOC FEEDBACK */}
      {activeTab === 'analytics_feedback' && (
        <div className="space-y-5 text-xs">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <p className="text-slate-500">Recent Requests</p>
              <p className="text-xl font-bold mt-1">{data.analytics.total_recent_requests}</p>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <p className="text-slate-500">Error Rate</p>
              <p className="text-xl font-bold mt-1">{data.analytics.error_rate_pct}%</p>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <p className="text-slate-500">Daily Quota Used</p>
              <p className="text-xl font-bold mt-1">
                {data.analytics.daily_requests_used} / {data.analytics.daily_request_limit}
              </p>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <p className="text-slate-500">Active Apps / Keys</p>
              <p className="text-xl font-bold mt-1">
                {data.analytics.active_apps_count} / {data.analytics.active_keys_count}
              </p>
            </div>
          </div>

          <form onSubmit={handleFeedback} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <MessageSquarePlus className="w-4 h-4 text-indigo-600" />
              Documentation &amp; API Feedback
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                placeholder="Endpoint key (optional)"
                value={fbForm.endpoint_key}
                onChange={e => setFbForm(prev => ({ ...prev, endpoint_key: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
              <select
                value={fbForm.category}
                onChange={e => setFbForm(prev => ({ ...prev, category: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="clarity">Clarity</option>
                <option value="accuracy">Accuracy</option>
                <option value="bug_report">Bug Report</option>
                <option value="feature_request">Feature Request</option>
                <option value="support">Support</option>
              </select>
              <select
                value={fbForm.rating}
                onChange={e => setFbForm(prev => ({ ...prev, rating: Number(e.target.value) }))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {[5, 4, 3, 2, 1].map(n => (
                  <option key={n} value={n}>
                    {n} / 5 Stars
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={3}
              required
              placeholder="Tell us how we can improve the documentation or sandbox experience..."
              value={fbForm.comment}
              onChange={e => setFbForm(prev => ({ ...prev, comment: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={busy === 'feedback'}
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold disabled:opacity-50"
            >
              Submit Feedback
            </button>
          </form>
        </div>
      )}

      {/* TAB 6: PHASE S — READ-ONLY BILLING & INVOICES */}
      {activeTab === 'billing' && (
        <div className="space-y-4 text-xs">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-slate-500">Authoritative HambakTech Wallet Balance</p>
              <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                ₦{Number(billing?.authoritative_wallet_balance_ngn || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 font-semibold">
              Single Authoritative Wallet &amp; Ledger
            </span>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 overflow-x-auto">
            <h3 className="text-sm font-bold">API Subscriptions ({billing?.subscriptions?.length || 0})</h3>
            {!billing?.subscriptions?.length ? (
              <p className="text-slate-500">No commercial API plan subscription is assigned yet.</p>
            ) : (
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 pr-3">Plan</th>
                    <th className="py-2 pr-3">Period</th>
                    <th className="py-2 pr-3">Usage / Allowance</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {billing.subscriptions.map(sub => (
                    <tr key={sub.id}>
                      <td className="py-2 pr-3 font-mono font-semibold">{sub.plan_code}</td>
                      <td className="py-2 pr-3 font-mono">{sub.period_key}</td>
                      <td className="py-2 pr-3 tabular-nums">{sub.requests_consumed} / {sub.included_requests_snapshot}</td>
                      <td className="py-2 uppercase font-semibold">{sub.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 overflow-x-auto">
            <h3 className="text-sm font-bold">Billing Statements &amp; Invoices ({billing?.invoices?.length || 0})</h3>
            {!billing?.invoices?.length ? (
              <p className="text-slate-500">No API billing statements generated yet.</p>
            ) : (
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 pr-3">Invoice #</th>
                    <th className="py-2 pr-3">Period</th>
                    <th className="py-2 pr-3">Net Total</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {billing.invoices.map(inv => (
                    <tr key={inv.id}>
                      <td className="py-2 pr-3 font-mono font-semibold">{inv.invoice_number}</td>
                      <td className="py-2 pr-3 font-mono">{inv.period_key}</td>
                      <td className="py-2 pr-3 tabular-nums">
                        ₦{Number(inv.net_total_ngn || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-2 uppercase font-semibold">{inv.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default DeveloperPortalPage;
