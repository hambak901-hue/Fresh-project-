/**
 * @file src/pages/admin/DeveloperApiManagementPage.tsx
 * Consolidated Admin -> Developer API Management Hub.
 *
 * Reuses existing HACOS governance backends and components (zero duplicate ledgers or control planes):
 * - Overview & Live Gate Posture
 * - Requests & Logs (searchable, filterable, paginated + detail drawer with masked secrets/PII)
 * - Customers & API Accounts
 * - Apps, Keys & Endpoint Governance (HacosPublicGatewayTab)
 * - Separate Developer API Pricing (HacosDeveloperPricingPanel)
 * - Billing, Transactions & Authoritative Wallet Reconciliation (HacosCommercialBillingTab)
 * - Admin Webhooks & Delivery Logs (with manual retry & due retry processor)
 * - Incidents, Errors & Repairs (HacosApiOpsTab)
 * - Quotas, Rate Limits & Abuse Lockouts (with admin unlock)
 * - Documentation & OpenAPI 3.1 Viewer (live /api/v1/public/openapi.json)
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  CreditCard,
  Eye,
  Gauge,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCw,
  Search,
  ShieldCheck,
  Tag,
  Unlock,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import { hacosApi } from '../../lib/hacos/api';
import type {
  HacosCommercialOverviewResponse,
  HacosPublicGatewayOverviewResponse,
} from '../../types/hacos';
import { HacosPublicGatewayTab } from '../../components/hacos/HacosPublicGatewayTab';
import { HacosDeveloperPricingPanel } from '../../components/hacos/HacosDeveloperPricingPanel';
import { HacosCommercialBillingTab } from '../../components/hacos/HacosCommercialBillingTab';
import { HacosApiOpsTab } from '../../components/hacos/HacosApiOpsTab';
import { HacosDataPanel } from '../../components/hacos/HacosDataPanel';
import { HacosStatusBadge, type HacosBadgeTone } from '../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../components/hacos/HacosStateViews';

type DevApiTab =
  | 'overview'
  | 'requests'
  | 'customers'
  | 'gateway'
  | 'pricing'
  | 'billing'
  | 'webhooks'
  | 'incidents'
  | 'quotas'
  | 'docs';

function toneForStatus(status: string): HacosBadgeTone {
  switch (String(status || '').toLowerCase()) {
    case 'active':
    case 'success':
    case 'delivered':
    case 'approved':
    case 'completed':
      return 'emerald';
    case 'pending_approval':
    case 'retrying':
    case 'sandbox_simulated':
    case 'rate_limited':
      return 'amber';
    case 'blocked':
    case 'suspended':
    case 'revoked':
    case 'failed':
    case 'dead_letter':
      return 'red';
    default:
      return 'slate';
  }
}

function fmtNgn(val: number | null | undefined): string {
  return `₦${Number(val || 0).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function DeveloperApiManagementPage() {
  const [activeTab, setActiveTab] = useState<DevApiTab>('overview');
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [oneTimeSecret, setOneTimeSecret] = useState<{
    keyLabel: string;
    accountCode?: string;
    plaintext: string;
    warning: string;
  } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const [canManage, setCanManage] = useState(false);
  const [isPrimaryCeo, setIsPrimaryCeo] = useState(false);
  const [commercial, setCommercial] = useState<HacosCommercialOverviewResponse | null>(null);
  const [gateway, setGateway] = useState<HacosPublicGatewayOverviewResponse | null>(null);

  // Requests & Logs state
  const [reqRows, setReqRows] = useState<Array<Record<string, any>>>([]);
  const [reqPage, setReqPage] = useState(1);
  const [reqPagination, setReqPagination] = useState({ page: 1, limit: 25, total: 0, total_pages: 1 });
  const [reqLoading, setReqLoading] = useState(false);
  const [reqFilters, setReqFilters] = useState({
    q: '',
    status: '',
    environment: '',
    billing_mode: '',
    endpoint_key: '',
    date_from: '',
    date_to: '',
  });
  const [reqDetail, setReqDetail] = useState<{
    request: Record<string, any>;
    wallet_transaction: Record<string, any> | null;
    webhook_deliveries: Array<Record<string, any>>;
  } | null>(null);
  const [reqDetailLoading, setReqDetailLoading] = useState(false);

  // Webhooks state
  const [webhooks, setWebhooks] = useState<Array<Record<string, any>>>([]);
  const [deliveries, setDeliveries] = useState<Array<Record<string, any>>>([]);
  const [whLoading, setWhLoading] = useState(false);
  const [whQuery, setWhQuery] = useState('');
  const [whBusyId, setWhBusyId] = useState<string | null>(null);

  // Quotas / Abuse Unlock state
  const [unlockBusyId, setUnlockBusyId] = useState<string | null>(null);

  // OpenAPI 3.1 Docs state
  const [openApi, setOpenApi] = useState<Record<string, any> | null>(null);
  const [docsLoading, setDocsLoading] = useState(false);
  const [copiedSpecUrl, setCopiedSpecUrl] = useState(false);

  const loadCore = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ctxRes, commRes, gwRes] = await Promise.all([
        hacosApi.getAccessContext(),
        hacosApi.getCommercialOverview(),
        hacosApi.getPublicGatewayOverview(),
      ]);
      const perms = new Set<string>(ctxRes?.actor?.permissions || []);
      setIsPrimaryCeo(Boolean(ctxRes?.actor?.is_ceo));
      setCanManage(Boolean(ctxRes?.actor?.is_ceo || perms.has('hacos.commercial.manage') || perms.has('*')));
      setCommercial(commRes);
      setGateway(gwRes);
    } catch (err: any) {
      setError(err?.message || 'Unable to load Developer API Management workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCore();
  }, [loadCore, refreshSignal]);

  const loadRequests = useCallback(
    async (pageOverride?: number) => {
      setReqLoading(true);
      try {
        const page = pageOverride ?? reqPage;
        const res = await hacosApi.listPublicGatewayRequests({
          page,
          limit: 25,
          q: reqFilters.q,
          status: reqFilters.status,
          environment: reqFilters.environment,
          billing_mode: reqFilters.billing_mode,
          endpoint_key: reqFilters.endpoint_key,
          date_from: reqFilters.date_from,
          date_to: reqFilters.date_to,
        });
        setReqRows(res.requests || []);
        setReqPagination(res.pagination || { page, limit: 25, total: 0, total_pages: 1 });
        setReqPage(page);
      } catch (err: any) {
        setNotice({ type: 'error', text: err?.message || 'Failed to load API request logs.' });
      } finally {
        setReqLoading(false);
      }
    },
    [reqFilters, reqPage]
  );

  useEffect(() => {
    if (activeTab === 'requests') {
      loadRequests(1);
    }
  }, [activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const openRequestDetail = async (id: string) => {
    setReqDetailLoading(true);
    try {
      const res = await hacosApi.getPublicGatewayRequestDetail(id);
      setReqDetail({
        request: res.request,
        wallet_transaction: res.wallet_transaction || null,
        webhook_deliveries: res.webhook_deliveries || [],
      });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to load request detail.' });
    } finally {
      setReqDetailLoading(false);
    }
  };

  const loadWebhooks = useCallback(async () => {
    setWhLoading(true);
    try {
      const res = await hacosApi.listPublicGatewayWebhooks({ q: whQuery });
      setWebhooks(res.webhooks || []);
      setDeliveries(res.deliveries || []);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to load webhooks & deliveries.' });
    } finally {
      setWhLoading(false);
    }
  }, [whQuery]);

  useEffect(() => {
    if (activeTab === 'webhooks') {
      loadWebhooks();
    }
  }, [activeTab, loadWebhooks]);

  const loadDocs = useCallback(async () => {
    setDocsLoading(true);
    try {
      const resp = await fetch('/api/v1/public/openapi.json');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      setOpenApi(json);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to fetch live OpenAPI 3.1 spec.' });
    } finally {
      setDocsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'docs' && !openApi) {
      loadDocs();
    }
  }, [activeTab, openApi, loadDocs]);

  const handleRetryDelivery = async (deliveryId: string) => {
    setWhBusyId(deliveryId);
    setNotice(null);
    try {
      await hacosApi.retryPublicGatewayWebhookDelivery(deliveryId);
      setNotice({ type: 'success', text: 'Webhook delivery retry completed.' });
      await loadWebhooks();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Webhook delivery retry failed.' });
    } finally {
      setWhBusyId(null);
    }
  };

  const handleProcessRetries = async () => {
    setWhBusyId('__batch__');
    setNotice(null);
    try {
      const res = await hacosApi.processDuePublicGatewayWebhookRetries();
      setNotice({
        type: 'success',
        text: `Due retries processed: ${res.processed} checked, ${res.delivered} delivered, ${res.failed} failed.`,
      });
      await loadWebhooks();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to process due webhook retries.' });
    } finally {
      setWhBusyId(null);
    }
  };

  const handleClearAbuse = async (counterId: string) => {
    setUnlockBusyId(counterId);
    setNotice(null);
    try {
      await hacosApi.clearPublicGatewayAbuseCounter(counterId);
      setNotice({ type: 'success', text: 'Abuse lockout counter cleared.' });
      setRefreshSignal(s => s + 1);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to clear lockout counter.' });
    } finally {
      setUnlockBusyId(null);
    }
  };

  const openApiPaths = useMemo(() => {
    const out: Array<{ method: string; path: string; op: Record<string, any> }> = [];
    const paths = (openApi?.paths || {}) as Record<string, Record<string, any>>;
    for (const [path, methods] of Object.entries(paths)) {
      for (const [method, op] of Object.entries(methods || {})) {
        out.push({ method: method.toUpperCase(), path, op });
      }
    }
    return out;
  }, [openApi]);

  const tabs: Array<{ id: DevApiTab; label: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview', icon: Activity },
    { id: 'requests', label: 'Requests & Logs', icon: Search },
    { id: 'customers', label: 'API Customers', icon: Users },
    { id: 'gateway', label: 'Apps, Keys & Endpoints', icon: KeyRound },
    { id: 'pricing', label: 'Developer Pricing', icon: Tag },
    { id: 'billing', label: 'Billing & Recon', icon: CreditCard },
    { id: 'webhooks', label: 'Webhooks & Logs', icon: Webhook },
    { id: 'incidents', label: 'Incidents & Repairs', icon: AlertTriangle },
    { id: 'quotas', label: 'Quotas & Lockouts', icon: Gauge },
    { id: 'docs', label: 'Docs & OpenAPI', icon: BookOpen },
  ];

  if (loading && !gateway) {
    return <HacosLoadingState label="Loading Developer API Management hub..." />;
  }

  if (error || !commercial || !gateway) {
    return (
      <HacosErrorState
        message={error || 'Developer API Management context unavailable.'}
        onRetry={loadCore}
      />
    );
  }

  const summary = gateway.summary;
  const apiAccounts = commercial.api_accounts || [];
  const apiKeys = commercial.api_keys || [];
  const abuseCounters = gateway.abuse_counters || [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Developer API Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Unified governance hub for Public API access, request logs, customer accounts, keys, endpoints, separate pricing, billing reconciliation, webhooks, incidents, and OpenAPI docs.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setRefreshSignal(s => s + 1)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* Notices & One-Time Key Warning */}
      {notice && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {oneTimeSecret && (
        <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-amber-900 dark:text-amber-200">
              One-Time API Key Issued — {oneTimeSecret.keyLabel} {oneTimeSecret.accountCode ? `(${oneTimeSecret.accountCode})` : ''}
            </span>
            <button type="button" onClick={() => setOneTimeSecret(null)} className="text-amber-700 dark:text-amber-300">
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-amber-800 dark:text-amber-300">{oneTimeSecret.warning}</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-amber-200 dark:border-amber-900 font-mono text-[11px] break-all">
              {oneTimeSecret.plaintext}
            </code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(oneTimeSecret.plaintext);
                setCopiedSecret(true);
                setTimeout(() => setCopiedSecret(false), 1800);
              }}
              className="px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 font-medium inline-flex items-center gap-1"
            >
              {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedSecret ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-3">
        {tabs.map(t => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                active
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Public API Gateway</span>
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="mt-2 flex items-center gap-2">
                <HacosStatusBadge
                  tone={summary.customer_api_access_enabled ? 'emerald' : 'amber'}
                  label={summary.customer_api_access_enabled ? 'Enabled' : 'CEO Gate Locked'}
                />
              </div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Live Wallet Billing</span>
                <Lock className="w-4 h-4 text-amber-500" />
              </div>
              <div className="mt-2 flex items-center gap-2">
                <HacosStatusBadge
                  tone={summary.live_wallet_billing_enabled ? 'emerald' : 'amber'}
                  label={summary.live_wallet_billing_enabled ? 'Live Enabled' : 'Disabled by CEO Gate'}
                />
              </div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500">Exposed Endpoints</div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {summary.endpoints_enabled} <span className="text-xs font-normal text-slate-400">/ {summary.endpoints_total}</span>
              </div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500">Active Apps / Lockouts</div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {summary.apps_active} <span className="text-xs font-normal text-slate-400">/ {summary.blocked_abuse_subjects} locked</span>
              </div>
            </div>
          </div>

          <HacosDataPanel
            title="Governance Areas"
            description="All Developer API administration surfaces consolidated under one roof — reusing existing HACOS services without duplicate ledgers."
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {[
                { tab: 'requests' as DevApiTab, title: 'Requests & Logs', desc: 'Search individual calls by Request ID, account, endpoint, error code, latency, and masked key.' },
                { tab: 'customers' as DevApiTab, title: 'API Customers & Accounts', desc: `${apiAccounts.length} registered developer API account(s) with limits and spend caps.` },
                { tab: 'gateway' as DevApiTab, title: 'Apps, Keys & Endpoints', desc: `${apiKeys.length} key record(s), app approvals, scopes, IP allowlists, and production endpoint toggles.` },
                { tab: 'pricing' as DevApiTab, title: 'Developer API Pricing', desc: 'Separate B2B developer tariffs with loss-protected items blocked for CEO approval.' },
                { tab: 'billing' as DevApiTab, title: 'Billing & Reconciliation', desc: 'Authoritative wallet debits, usage rating, invoices, and variance reconciliation.' },
                { tab: 'webhooks' as DevApiTab, title: 'Webhooks & Deliveries', desc: 'Inspect developer HTTPS endpoints (masked secrets), delivery status, and trigger retries.' },
                { tab: 'incidents' as DevApiTab, title: 'Incidents & Repairs', desc: 'Automated scans, open-circuit checks, 12-step incident timeline, and controlled repairs.' },
                { tab: 'quotas' as DevApiTab, title: 'Quotas & Abuse Lockouts', desc: 'Inspect rate limits, spend caps, and clear shared-NAT false-positive lockouts.' },
                { tab: 'docs' as DevApiTab, title: 'OpenAPI 3.1 Specification', desc: 'Live generated schema explorer covering all exposed routes including transaction receipts.' },
              ].map(card => (
                <button
                  key={card.tab}
                  type="button"
                  onClick={() => setActiveTab(card.tab)}
                  className="text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-indigo-400 dark:hover:border-indigo-600 transition-colors bg-slate-50/50 dark:bg-slate-950/40"
                >
                  <div className="font-semibold text-slate-900 dark:text-white">{card.title}</div>
                  <p className="text-slate-500 dark:text-slate-400 mt-1">{card.desc}</p>
                </button>
              ))}
            </div>
          </HacosDataPanel>
        </div>
      )}

      {/* REQUESTS & LOGS */}
      {activeTab === 'requests' && (
        <div className="space-y-4">
          <HacosDataPanel
            title="Individual API Requests & Logs"
            description="Searchable, masked audit view — raw API keys, secrets, and raw NIN/BVN values are never stored or returned."
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mb-4 text-xs">
              <input
                type="text"
                placeholder="Search request ID, email, account, error..."
                value={reqFilters.q}
                onChange={e => setReqFilters(p => ({ ...p, q: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 lg:col-span-2"
              />
              <select
                value={reqFilters.status}
                onChange={e => setReqFilters(p => ({ ...p, status: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">All Statuses</option>
                <option value="success">success</option>
                <option value="blocked">blocked</option>
                <option value="failed">failed</option>
                <option value="rate_limited">rate_limited</option>
              </select>
              <select
                value={reqFilters.environment}
                onChange={e => setReqFilters(p => ({ ...p, environment: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">All Environments</option>
                <option value="sandbox">sandbox</option>
                <option value="production">production</option>
              </select>
              <input
                type="date"
                value={reqFilters.date_from}
                onChange={e => setReqFilters(p => ({ ...p, date_from: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                type="date"
                value={reqFilters.date_to}
                onChange={e => setReqFilters(p => ({ ...p, date_to: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <select
                value={reqFilters.billing_mode}
                onChange={e => setReqFilters(p => ({ ...p, billing_mode: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">All Billing Modes</option>
                <option value="none">none</option>
                <option value="sandbox_dry_run">sandbox_dry_run</option>
                <option value="live_wallet">live_wallet</option>
              </select>
              <button
                type="button"
                onClick={() => loadRequests(1)}
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 inline-flex items-center justify-center gap-1.5"
              >
                <Search className="w-3.5 h-3.5" /> Apply Filters
              </button>
            </div>

            {reqLoading ? (
              <HacosLoadingState label="Querying API request logs..." />
            ) : reqRows.length === 0 ? (
              <HacosEmptyState title="No API requests matched" description="Adjust filters or wait for incoming Public API traffic." />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                        <th className="py-2 pr-3">Request ID</th>
                        <th className="py-2 pr-3">Customer / Key</th>
                        <th className="py-2 pr-3">Endpoint</th>
                        <th className="py-2 pr-3">Env / Mode</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 pr-3">Charge</th>
                        <th className="py-2 pr-3">Latency</th>
                        <th className="py-2 pr-3">Timestamp</th>
                        <th className="py-2 text-right">Inspect</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {reqRows.map(r => (
                        <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 pr-3 font-mono text-[11px] whitespace-nowrap">{r.request_id}</td>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-slate-900 dark:text-slate-100">{r.account_code || 'Unauthenticated'}</div>
                            <div className="text-[10px] text-slate-500 font-mono">{r.secret_masked || r.key_prefix || r.customer_email || '—'}</div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-mono text-[11px]">{r.http_method} {r.request_path}</div>
                            {r.error_code && <div className="text-[10px] text-red-600 dark:text-red-400 font-mono">{r.error_code}</div>}
                          </td>
                          <td className="py-2.5 pr-3 text-[11px]">
                            <div>{r.environment}</div>
                            <div className="text-slate-400">{r.billing_mode}</div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <HacosStatusBadge tone={toneForStatus(r.status)} label={`${r.status} (${r.http_status})`} />
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums">{fmtNgn(r.charged_amount_ngn)}</td>
                          <td className="py-2.5 pr-3 tabular-nums text-slate-500">{r.latency_ms} ms</td>
                          <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">{r.created_at}</td>
                          <td className="py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => openRequestDetail(r.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Eye className="w-3 h-3" /> View
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between pt-3 text-xs text-slate-500">
                  <span>
                    Page {reqPagination.page} of {reqPagination.total_pages} ({reqPagination.total} total)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={reqPagination.page <= 1}
                      onClick={() => loadRequests(reqPagination.page - 1)}
                      className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40 inline-flex items-center gap-1"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Prev
                    </button>
                    <button
                      type="button"
                      disabled={reqPagination.page >= reqPagination.total_pages}
                      onClick={() => loadRequests(reqPagination.page + 1)}
                      className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40 inline-flex items-center gap-1"
                    >
                      Next <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </HacosDataPanel>

          {/* Request Detail Modal */}
          {(reqDetail || reqDetailLoading) && (
            <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
              <div className="w-full max-w-3xl max-h-[85vh] overflow-y-auto bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    API Request Detail {reqDetail?.request?.request_id ? `— ${reqDetail.request.request_id}` : ''}
                  </h3>
                  <button type="button" onClick={() => setReqDetail(null)}>
                    <X className="w-4 h-4 text-slate-500" />
                  </button>
                </div>
                {reqDetailLoading || !reqDetail ? (
                  <HacosLoadingState label="Loading request telemetry..." />
                ) : (
                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950">
                        <div className="text-slate-400">Account / Customer</div>
                        <div className="font-semibold mt-0.5">{reqDetail.request.account_code || '—'}</div>
                        <div className="text-[11px] text-slate-500">{reqDetail.request.customer_email || 'Unauthenticated'}</div>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950">
                        <div className="text-slate-400">Masked Key</div>
                        <div className="font-mono mt-0.5">{reqDetail.request.secret_masked || reqDetail.request.key_prefix || '—'}</div>
                        <div className="text-[11px] text-slate-500">{reqDetail.request.key_label || ''}</div>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950">
                        <div className="text-slate-400">Wallet Tx Ref</div>
                        <div className="font-mono mt-0.5">{reqDetail.wallet_transaction?.reference || reqDetail.request.wallet_transaction_id || 'None'}</div>
                        <div className="text-[11px] text-slate-500">{fmtNgn(reqDetail.request.charged_amount_ngn)}</div>
                      </div>
                    </div>

                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-200 mb-1">Masked Response Snapshot</div>
                      <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-60">
                        {JSON.stringify(reqDetail.request.response_snapshot || {}, null, 2)}
                      </pre>
                    </div>

                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Linked Webhook Deliveries ({reqDetail.webhook_deliveries.length})
                      </div>
                      {reqDetail.webhook_deliveries.length === 0 ? (
                        <p className="text-slate-500">No webhook deliveries tied to this request.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {reqDetail.webhook_deliveries.map(d => (
                            <div key={d.id} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                              <div>
                                <span className="font-mono">{d.event_type}</span> → <span className="text-slate-500">{d.webhook_url}</span>
                              </div>
                              <HacosStatusBadge tone={toneForStatus(d.status)} label={`${d.status} (${d.attempt_count}/${d.max_attempts})`} />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* CUSTOMERS & ACCOUNTS */}
      {activeTab === 'customers' && (
        <HacosDataPanel title="API Customers & Accounts" description="Authoritative customer developer accounts tied to main HAMBAK users.">
          {apiAccounts.length === 0 ? (
            <HacosEmptyState title="No API accounts yet" description="Customers appear here after onboarding via the Developer Portal or admin provisioning." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">Account Code</th>
                    <th className="py-2 pr-3">Customer</th>
                    <th className="py-2 pr-3">Plan Tier</th>
                    <th className="py-2 pr-3">RPM / Daily / Monthly</th>
                    <th className="py-2 pr-3">Spend Cap</th>
                    <th className="py-2 pr-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {apiAccounts.map((a: any) => (
                    <tr key={a.id}>
                      <td className="py-2.5 pr-3 font-mono">{a.account_code}</td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium">{a.customer_name || '—'}</div>
                        <div className="text-[11px] text-slate-500">{a.customer_email || a.user_id}</div>
                      </td>
                      <td className="py-2.5 pr-3 capitalize">{a.plan_tier}</td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {a.rpm_limit} rpm · {a.daily_request_limit}/day · {a.monthly_request_limit}/mo
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">{fmtNgn(a.monthly_spend_cap_ngn)}</td>
                      <td className="py-2.5 pr-3">
                        <HacosStatusBadge tone={toneForStatus(a.status)} label={a.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </HacosDataPanel>
      )}

      {/* APPS, KEYS & ENDPOINTS */}
      {activeTab === 'gateway' && (
        <HacosPublicGatewayTab
          canManage={canManage}
          isPrimaryCeo={isPrimaryCeo}
          apiAccounts={apiAccounts}
          apiKeys={apiKeys}
          refreshSignal={refreshSignal}
          onOneTimeSecret={setOneTimeSecret}
          onNotice={setNotice}
        />
      )}

      {/* DEVELOPER PRICING */}
      {activeTab === 'pricing' && (
        <HacosDeveloperPricingPanel
          isPrimaryCeo={isPrimaryCeo}
          refreshSignal={refreshSignal}
          onNotice={setNotice}
        />
      )}

      {/* BILLING & RECONCILIATION */}
      {activeTab === 'billing' && (
        <HacosCommercialBillingTab
          canManage={canManage}
          apiAccounts={apiAccounts}
          refreshSignal={refreshSignal}
          onNotice={setNotice}
        />
      )}

      {/* WEBHOOKS & DELIVERIES */}
      {activeTab === 'webhooks' && (
        <div className="space-y-4">
          <HacosDataPanel
            title="Developer Webhooks & Delivery Logs"
            description="Read-only inspection of customer HTTPS callbacks (secrets masked) with safe retry actions."
          >
            <div className="flex flex-col sm:flex-row gap-2.5 mb-4 text-xs">
              <input
                type="text"
                placeholder="Search webhook URL, account code, email, or request ID..."
                value={whQuery}
                onChange={e => setWhQuery(e.target.value)}
                className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="button"
                onClick={loadWebhooks}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Search
              </button>
              {canManage && (
                <button
                  type="button"
                  disabled={whBusyId === '__batch__'}
                  onClick={handleProcessRetries}
                  className="px-3.5 py-2 rounded-lg bg-indigo-600 text-white font-medium disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  {whBusyId === '__batch__' ? 'Processing...' : 'Process Due Retries'}
                </button>
              )}
            </div>

            {whLoading ? (
              <HacosLoadingState label="Loading developer webhooks..." />
            ) : (
              <div className="space-y-5 text-xs">
                <div>
                  <h4 className="font-semibold text-slate-800 dark:text-slate-200 mb-2">Registered Webhooks ({webhooks.length})</h4>
                  {webhooks.length === 0 ? (
                    <p className="text-slate-500">No developer webhooks registered.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                            <th className="py-2 pr-3">Account</th>
                            <th className="py-2 pr-3">Endpoint URL</th>
                            <th className="py-2 pr-3">Env</th>
                            <th className="py-2 pr-3">Secret</th>
                            <th className="py-2 pr-3">Failures</th>
                            <th className="py-2 pr-3">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {webhooks.map(w => (
                            <tr key={w.id}>
                              <td className="py-2 pr-3">
                                <div className="font-mono">{w.account_code || '—'}</div>
                                <div className="text-[10px] text-slate-500">{w.customer_email || ''}</div>
                              </td>
                              <td className="py-2 pr-3 font-mono text-[11px]">{w.webhook_url}</td>
                              <td className="py-2 pr-3 uppercase text-[10px]">{w.environment}</td>
                              <td className="py-2 pr-3 font-mono text-[11px]">{w.signing_secret_masked}</td>
                              <td className="py-2 pr-3 tabular-nums">{w.consecutive_failures}</td>
                              <td className="py-2 pr-3">
                                <HacosStatusBadge tone={toneForStatus(w.status)} label={w.status} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="font-semibold text-slate-800 dark:text-slate-200 mb-2">Delivery Attempts ({deliveries.length})</h4>
                  {deliveries.length === 0 ? (
                    <p className="text-slate-500">No webhook deliveries recorded yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                            <th className="py-2 pr-3">Event</th>
                            <th className="py-2 pr-3">Request ID</th>
                            <th className="py-2 pr-3">Target</th>
                            <th className="py-2 pr-3">Status</th>
                            <th className="py-2 pr-3">Attempts</th>
                            <th className="py-2 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {deliveries.map(d => (
                            <tr key={d.id}>
                              <td className="py-2 pr-3 font-mono text-[11px]">{d.event_type}</td>
                              <td className="py-2 pr-3 font-mono text-[11px]">{d.request_id || '—'}</td>
                              <td className="py-2 pr-3 font-mono text-[11px] max-w-[220px] truncate">{d.webhook_url || '—'}</td>
                              <td className="py-2 pr-3">
                                <HacosStatusBadge tone={toneForStatus(d.status)} label={`${d.status}${d.sandbox_simulated ? ' (sbx)' : ''}`} />
                              </td>
                              <td className="py-2 pr-3 tabular-nums">{d.attempt_count}/{d.max_attempts}</td>
                              <td className="py-2 text-right">
                                {canManage && ['retrying', 'failed', 'dead_letter'].includes(d.status) && (
                                  <button
                                    type="button"
                                    disabled={whBusyId === d.id}
                                    onClick={() => handleRetryDelivery(d.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                                  >
                                    <RotateCw className="w-3 h-3" /> Retry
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
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {/* INCIDENTS & REPAIRS */}
      {activeTab === 'incidents' && (
        <HacosApiOpsTab canManage={canManage} refreshSignal={refreshSignal} />
      )}

      {/* QUOTAS & ABUSE LOCKOUTS */}
      {activeTab === 'quotas' && (
        <div className="space-y-4">
          <HacosDataPanel title="Abuse Lockouts & Shared-NAT Unlocks" description="Failed auth bursts are scoped by IP + key prefix to reduce false lockouts.">
            {abuseCounters.length === 0 ? (
              <HacosEmptyState title="No active abuse counters" description="All consumer origins are currently unlocked." />
            ) : (
              <div className="overflow-x-auto text-xs">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                      <th className="py-2 pr-3">Subject Hash</th>
                      <th className="py-2 pr-3">Failures</th>
                      <th className="py-2 pr-3">Last Error</th>
                      <th className="py-2 pr-3">Blocked Until</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {abuseCounters.map((c: any) => (
                      <tr key={c.id}>
                        <td className="py-2 pr-3 font-mono text-[11px]">{String(c.subject_key || '').slice(0, 32)}…</td>
                        <td className="py-2 pr-3 tabular-nums">{c.failure_count}</td>
                        <td className="py-2 pr-3 font-mono text-[11px]">{c.last_error_code || '—'}</td>
                        <td className="py-2 pr-3 font-mono text-[11px]">{c.blocked_until || 'Not locked'}</td>
                        <td className="py-2 text-right">
                          {canManage && (
                            <button
                              type="button"
                              disabled={unlockBusyId === c.id}
                              onClick={() => handleClearAbuse(c.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                            >
                              <Unlock className="w-3 h-3" /> Clear
                            </button>
                          )}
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

      {/* DOCS & OPENAPI 3.1 */}
      {activeTab === 'docs' && (
        <HacosDataPanel
          title={`OpenAPI ${openApi?.openapi || '3.1.0'} Specification ${openApi?.info?.version ? `v${openApi.info.version}` : ''}`}
          description="Live schema generated directly from `hacos_public_api_endpoints` — zero drift between docs and gateway enforcement."
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4 text-xs">
            <div className="font-mono text-slate-600 dark:text-slate-300">
              GET /api/v1/public/openapi.json
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(`${window.location.origin}/api/v1/public/openapi.json`);
                  setCopiedSpecUrl(true);
                  setTimeout(() => setCopiedSpecUrl(false), 1800);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1"
              >
                {copiedSpecUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedSpecUrl ? 'Copied URL' : 'Copy Spec URL'}
              </button>
              <button
                type="button"
                onClick={loadDocs}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Reload
              </button>
            </div>
          </div>

          {docsLoading ? (
            <HacosLoadingState label="Loading live OpenAPI 3.1 spec..." />
          ) : openApiPaths.length === 0 ? (
            <HacosEmptyState title="OpenAPI spec unavailable" description="Could not read /api/v1/public/openapi.json in this environment." />
          ) : (
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">Method</th>
                    <th className="py-2 pr-3">Path</th>
                    <th className="py-2 pr-3">Scope</th>
                    <th className="py-2 pr-3">Mode</th>
                    <th className="py-2 pr-3">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {openApiPaths.map(item => (
                    <tr key={`${item.method}:${item.path}`}>
                      <td className="py-2 pr-3 font-mono font-semibold">{item.method}</td>
                      <td className="py-2 pr-3 font-mono text-[11px]">{item.path}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-500">{item.op['x-required-scope'] || '—'}</td>
                      <td className="py-2 pr-3">
                        <HacosStatusBadge
                          tone={item.op['x-production-supported'] ? 'emerald' : 'amber'}
                          label={item.op['x-production-supported'] ? 'Sandbox + Prod' : 'Sandbox Only'}
                        />
                      </td>
                      <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">{item.op.summary || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </HacosDataPanel>
      )}
    </div>
  );
}

export default DeveloperApiManagementPage;
