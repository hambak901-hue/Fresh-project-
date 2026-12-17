/**
 * @file src/pages/admin/hacos/HacosScaleMultiTenantPage.tsx
 * HACOS Phase Y — Scale, Multi-Tenant Isolation, Multi-Country, Multi-Currency Pricing, Mobile v1 & Integration Contracts
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  Coins,
  Globe2,
  Lock,
  PlugZap,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosPlatformScaleOverviewResponse,
} from '../../../types/hacos';
import { HacosSummaryCards, type HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import {
  HacosAccessDeniedView,
  HacosEmptyState,
  HacosErrorState,
  HacosLoadingState,
} from '../../../components/hacos/HacosStateViews';

interface HacosScaleMultiTenantPageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal?: number;
}

type ScaleTab = 'tenants' | 'countries' | 'pricing' | 'mobile' | 'contracts';

export function HacosScaleMultiTenantPage({
  actor,
  capabilities,
  refreshSignal = 0,
}: HacosScaleMultiTenantPageProps) {
  const canView =
    capabilities.can_view_platform_scale ?? hasHacosPermission(actor, 'hacos.platform.tenants.view');
  const canManageTenants =
    capabilities.can_manage_tenants ?? hasHacosPermission(actor, 'hacos.platform.tenants.manage');
  const canManageCountries =
    capabilities.can_manage_countries ?? hasHacosPermission(actor, 'hacos.countries.manage');
  const canManageCommercial =
    capabilities.can_manage_commercial ?? hasHacosPermission(actor, 'hacos.commercial.manage');
  const canManageIntegrations =
    capabilities.can_manage_integrations ?? hasHacosPermission(actor, 'hacos.integrations.manage');
  const canManageMobile =
    capabilities.can_manage_mobile_api ?? hasHacosPermission(actor, 'hacos.mobile_api.manage');

  const [tab, setTab] = useState<ScaleTab>('tenants');
  const [selectedTenantId, setSelectedTenantId] = useState<string>('');
  const [data, setData] = useState<HacosPlatformScaleOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Tenant create form
  const [tenantCode, setTenantCode] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [tenantCountry, setTenantCountry] = useState('NG');
  const [tenantCurrency, setTenantCurrency] = useState('NGN');
  const [tenantStatus, setTenantStatus] = useState<'onboarding' | 'active'>('onboarding');

  // Membership assign form
  const [memTenantId, setMemTenantId] = useState('tnt_hambaktech');
  const [memUserId, setMemUserId] = useState('');
  const [memRole, setMemRole] = useState<'tenant_admin' | 'dept_head' | 'operator' | 'auditor' | 'viewer'>('operator');
  const [memCountry, setMemCountry] = useState('NG');

  // Country form
  const [countryCode, setCountryCode] = useState('');
  const [countryName, setCountryName] = useState('');
  const [countryCurrency, setCountryCurrency] = useState('USD');
  const [countryTimezone, setCountryTimezone] = useState('Africa/Lagos');
  const [countryStatus, setCountryStatus] = useState<'draft' | 'active' | 'disabled'>('draft');
  const [countryRegApproved, setCountryRegApproved] = useState(false);

  // Pricing form
  const [prcCountry, setPrcCountry] = useState('NG');
  const [prcServiceCode, setPrcServiceCode] = useState('');
  const [prcServiceName, setPrcServiceName] = useState('');
  const [prcCurrency, setPrcCurrency] = useState('NGN');
  const [prcUpstreamCost, setPrcUpstreamCost] = useState('0');
  const [prcUpstreamCurrency, setPrcUpstreamCurrency] = useState('NGN');
  const [prcCustomerPrice, setPrcCustomerPrice] = useState('0');
  const [prcExRef, setPrcExRef] = useState('');
  const [prcExVal, setPrcExVal] = useState('');

  // Mobile register test form
  const [mobUuid, setMobUuid] = useState('');
  const [mobPlatform, setMobPlatform] = useState<'android' | 'ios' | 'web'>('android');
  const [mobLabel, setMobLabel] = useState('');
  const [mobVersion, setMobVersion] = useState('1.0.1');

  // Integration contract form
  const [ctrCountry, setCtrCountry] = useState('NG');
  const [ctrUnit, setCtrUnit] = useState('telecom_vtu');
  const [ctrCategory, setCtrCategory] = useState('telecom');
  const [ctrAdapter, setCtrAdapter] = useState('HambakTech\\Services\\Hacos\\Outbound\\GenericAdapter');
  const [ctrProvider, setCtrProvider] = useState('');
  const [ctrRpm, setCtrRpm] = useState('120');

  const loadOverview = useCallback(async () => {
    if (!canView) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getPlatformScaleOverview(
        selectedTenantId ? { tenant_id: selectedTenantId } : undefined
      );
      setData(res);
      if (!memTenantId && res.active_tenant_id) {
        setMemTenantId(res.active_tenant_id);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load Phase Y multi-tenant & scale readiness overview.');
    } finally {
      setLoading(false);
    }
  }, [canView, selectedTenantId, memTenantId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  if (!canView) {
    return (
      <HacosAccessDeniedView
        title="Platform Multi-Tenancy Restricted"
        message="You require hacos.platform.tenants.view permission to inspect isolated tenants, country readiness, and mobile v1 API boundaries."
      />
    );
  }

  if (loading) {
    return <HacosLoadingState label="Loading multi-tenant boundaries, DB country configs & mobile v1 readiness..." />;
  }

  if (error || !data) {
    return <HacosErrorState message={error || 'Unable to load Phase Y platform overview.'} onRetry={loadOverview} />;
  }

  const locks = data.safety_locks;
  const commercialLocksClosed =
    !locks.customer_api_access_enabled &&
    !locks.live_wallet_billing_enabled &&
    Boolean(locks.runware_standalone_api_blocked) &&
    !locks.runware_written_permission_verified;
  const runtimeEnabledCount = (locks.task_orchestration ? 1 : 0) + (locks.cron_worker ? 1 : 0);

  const summaryCards: HacosSummaryCardItem[] = [
    {
      id: 'scale-tenants',
      label: 'Tenants / Active',
      value: `${data.summary.tenants_count} / ${data.summary.active_tenants_count}`,
      helper: `Scoped tenant: ${data.active_tenant_id} (query ${data.query_time_ms}ms${data.cache_hit ? ', cache hit' : ''}).`,
      icon: Building2,
      tone: 'indigo',
    },
    {
      id: 'scale-countries',
      label: 'DB Country Profiles',
      value: `${data.summary.countries_count} (${data.summary.active_countries_count} active)`,
      helper: 'Configuration readiness never implies legal or regulatory approval.',
      icon: Globe2,
      tone: 'emerald',
    },
    {
      id: 'scale-pricing',
      label: 'Versioned Tariffs',
      value: String(data.summary.pricing_rules_count),
      helper: 'Upstream costs isolated from customer prices; silent FX conversions blocked.',
      icon: Coins,
      tone: 'default',
    },
    {
      id: 'scale-mobile',
      label: 'Mobile v1 / Contracts',
      value: `${data.summary.mobile_devices_count} / ${data.summary.integration_contracts_count}`,
      helper: commercialLocksClosed
        ? `Commercial locks enforced · ${runtimeEnabledCount}/2 automation controls active.`
        : 'Commercial authorization lock open — review Commercial API Gate.',
      icon: Smartphone,
      tone: commercialLocksClosed ? 'emerald' : 'amber',
    },
  ];

  const handleSaveTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setNotice(null);
    setBusyKey('tenant_save');
    try {
      const res = await hacosApi.saveTenant({
        tenant_code: tenantCode,
        display_name: tenantName,
        primary_country_code: tenantCountry,
        default_currency: tenantCurrency,
        status: tenantStatus,
      });
      setTenantCode('');
      setTenantName('');
      setNotice(`Tenant ${res.tenant.tenant_code} (${res.tenant.id}) created.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to save tenant.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAssignMembership = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setNotice(null);
    setBusyKey('mem_save');
    try {
      const res = await hacosApi.assignTenantMembership({
        tenant_id: memTenantId || data.active_tenant_id,
        user_id: memUserId,
        membership_role: memRole,
        country_code: memCountry,
      });
      setMemUserId('');
      setNotice(`Membership ${res.membership.id} saved for tenant ${res.membership.tenant_id}.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to assign tenant membership.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveCountry = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setNotice(null);
    setBusyKey('country_save');
    try {
      const res = await hacosApi.saveCountryConfig({
        country_code: countryCode,
        country_name: countryName,
        currency_code: countryCurrency,
        timezone: countryTimezone,
        status: countryStatus,
        regulatory_approved: countryRegApproved,
      });
      setCountryCode('');
      setCountryName('');
      setNotice(`Country configuration ${res.country.country_code} saved (${res.country.currency_code}).`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to save country configuration.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setNotice(null);
    setBusyKey('pricing_save');
    try {
      const res = await hacosApi.saveTenantPricing({
        tenant_id: data.active_tenant_id,
        country_code: prcCountry,
        service_code: prcServiceCode,
        service_name: prcServiceName,
        currency_code: prcCurrency,
        upstream_provider_cost: Number(prcUpstreamCost || 0),
        upstream_cost_currency: prcUpstreamCurrency,
        customer_price: Number(prcCustomerPrice || 0),
        exchange_rate_ref: prcExRef || undefined,
        exchange_rate_value: prcExVal ? Number(prcExVal) : null,
      });
      setPrcServiceCode('');
      setPrcServiceName('');
      setNotice(`Tariff ${res.pricing.pricing_code} v${res.pricing.pricing_version} recorded.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to create versioned pricing rule.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRegisterMobile = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setNotice(null);
    setBusyKey('mob_reg');
    try {
      const res = await hacosApi.registerMobileDevice({
        tenant_id: data.active_tenant_id,
        device_uuid: mobUuid,
        platform: mobPlatform,
        device_label: mobLabel || 'Admin Console Device',
        app_version: mobVersion,
        push_channel: 'fcm',
      });
      setMobUuid('');
      setMobLabel('');
      setNotice(`Mobile device ${res.device.device_uuid} registered (${res.device.api_version}).`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Mobile device registration failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    setActionError(null);
    setNotice(null);
    setBusyKey(`mob_rev_${deviceId}`);
    try {
      const res = await hacosApi.revokeMobileDevice(deviceId);
      setNotice(`Mobile device ${res.device.device_uuid} revoked.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to revoke mobile device.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setNotice(null);
    setBusyKey('ctr_save');
    try {
      const res = await hacosApi.saveIntegrationContract({
        tenant_id: data.active_tenant_id,
        country_code: ctrCountry,
        business_unit: ctrUnit,
        service_category: ctrCategory,
        adapter_class: ctrAdapter,
        provider_key: ctrProvider,
        rate_limit_rpm: Number(ctrRpm || 120),
        health_status: 'healthy',
      });
      setCtrProvider('');
      setNotice(`Integration contract ${res.contract.contract_code} saved.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to save integration contract.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <HacosSummaryCards items={summaryCards} />

      {/* Hierarchy + Active Tenant Context Bar + Safety Locks Telemetry */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
            <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span>Enterprise Hierarchy & Strict Tenant Scope</span>
            <HacosStatusBadge
              label={
                commercialLocksClosed
                  ? runtimeEnabledCount > 0
                    ? `Commercial Locks Closed · ${runtimeEnabledCount}/2 Runtime Active`
                    : 'Commercial Locks Closed'
                  : 'Commercial Lock Open'
              }
              tone={commercialLocksClosed ? 'emerald' : 'amber'}
            />
          </div>
          <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
            {data.hierarchy.join(' -> ')}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <label htmlFor="phase-y-tenant-select" className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            Active Tenant Context:
          </label>
          <select
            id="phase-y-tenant-select"
            value={selectedTenantId || data.active_tenant_id}
            onChange={(e) => setSelectedTenantId(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold"
          >
            {data.tenants.map((t) => (
              <option key={t.id} value={t.id}>
                {t.tenant_code} — {t.display_name} ({t.primary_country_code})
              </option>
            ))}
          </select>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-3 text-xs font-medium text-emerald-800 dark:text-emerald-200">
          {notice}
        </div>
      )}
      {actionError && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs font-medium text-rose-800 dark:text-rose-200">
          {actionError}
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'tenants', label: 'Tenants & Memberships', icon: Building2 },
            { id: 'countries', label: 'DB Country Profiles', icon: Globe2 },
            { id: 'pricing', label: 'Multi-Currency Tariffs', icon: Coins },
            { id: 'mobile', label: 'Mobile v1 Readiness', icon: Smartphone },
            { id: 'contracts', label: 'Integration Contracts', icon: PlugZap },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 transition ${
                tab === item.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'tenants' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <HacosDataPanel
            title="Isolated Tenants & Organizations"
            description="Primary HambakTech Nigeria (`tnt_hambaktech`) remains active by default; non-platform users are strictly confined to their tenant memberships."
          >
            {canManageTenants && (
              <form onSubmit={handleSaveTenant} className="space-y-3 mb-5 pb-5 border-b border-slate-200 dark:border-slate-800">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    value={tenantCode}
                    onChange={(e) => setTenantCode(e.target.value)}
                    placeholder="Tenant code (e.g. PARTNER_GH)"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                  <input
                    type="text"
                    required
                    value={tenantName}
                    onChange={(e) => setTenantName(e.target.value)}
                    placeholder="Organization display name"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={tenantCountry}
                    onChange={(e) => setTenantCountry(e.target.value)}
                    placeholder="Country (NG)"
                    className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                  <input
                    type="text"
                    value={tenantCurrency}
                    onChange={(e) => setTenantCurrency(e.target.value)}
                    placeholder="Currency (NGN)"
                    className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                  <select
                    aria-label="Tenant Status"
                    value={tenantStatus}
                    onChange={(e) => setTenantStatus(e.target.value as any)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="onboarding">Onboarding</option>
                    <option value="active">Active</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={busyKey === 'tenant_save'}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Provision Isolated Tenant
                </button>
              </form>
            )}

            <div className="space-y-3">
              {data.tenants.map((t) => (
                <div
                  key={t.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {t.tenant_code} — {t.display_name}
                    </span>
                    <HacosStatusBadge
                      label={t.status}
                      tone={t.status === 'active' ? 'emerald' : 'amber'}
                    />
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 flex flex-wrap gap-3 font-mono">
                    <span>ID: {t.id}</span>
                    <span>Country: {t.primary_country_code}</span>
                    <span>Currency: {t.default_currency}</span>
                    <span>Mode: {t.isolation_mode}</span>
                  </div>
                </div>
              ))}
            </div>
          </HacosDataPanel>

          <HacosDataPanel
            title="Tenant Membership Bindings"
            description="Bind human console accounts cleanly to tenant boundaries. Cross-tenant header spoofing (`X-Tenant-Id`) triggers 403 HACOS_TENANT_SCOPE_DENIED."
          >
            {canManageTenants && (
              <form onSubmit={handleAssignMembership} className="space-y-3 mb-5 pb-5 border-b border-slate-200 dark:border-slate-800">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <select
                    aria-label="Target Tenant"
                    value={memTenantId}
                    onChange={(e) => setMemTenantId(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    {data.tenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.tenant_code} ({t.id})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    value={memUserId}
                    onChange={(e) => setMemUserId(e.target.value)}
                    placeholder="Console User ID"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <select
                    aria-label="Membership Role"
                    value={memRole}
                    onChange={(e) => setMemRole(e.target.value as any)}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="tenant_admin">Tenant Admin</option>
                    <option value="dept_head">Dept Head</option>
                    <option value="operator">Operator</option>
                    <option value="auditor">Auditor (Read-Only)</option>
                    <option value="viewer">Viewer</option>
                  </select>
                  <input
                    type="text"
                    value={memCountry}
                    onChange={(e) => setMemCountry(e.target.value)}
                    placeholder="Country scope (NG)"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyKey === 'mem_save'}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Bind User to Tenant
                </button>
              </form>
            )}

            {data.memberships.length === 0 ? (
              <HacosEmptyState
                title="No explicit tenant membership rows yet"
                description="Primary Super Admin operates with audited platform governance; explicit members appear here."
              />
            ) : (
              <div className="space-y-2.5">
                {data.memberships.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {m.full_name || m.user_id} ({m.membership_role})
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        Tenant: {m.tenant_id} · Country: {m.country_code} · Dept: {m.department_code}
                      </div>
                    </div>
                    <HacosStatusBadge label={m.status} tone={m.status === 'active' ? 'emerald' : 'amber'} />
                  </div>
                ))}
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {tab === 'countries' && (
        <HacosDataPanel
          title="Database-Driven Country & Timezone Profiles"
          description="Stores ISO currency, precision, IANA timezone, tax settings, and compliance notes. DB configuration readiness NEVER constitutes legal or regulatory approval."
        >
          {canManageCountries && (
            <form onSubmit={handleSaveCountry} className="space-y-3 mb-6 pb-6 border-b border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                <input
                  type="text"
                  required
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  placeholder="ISO Code (e.g. ZA)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  required
                  value={countryName}
                  onChange={(e) => setCountryName(e.target.value)}
                  placeholder="Country name"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  required
                  value={countryCurrency}
                  onChange={(e) => setCountryCurrency(e.target.value)}
                  placeholder="Currency (e.g. ZAR)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  required
                  value={countryTimezone}
                  onChange={(e) => setCountryTimezone(e.target.value)}
                  placeholder="IANA Timezone (e.g. Africa/Johannesburg)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <select
                  aria-label="Country Config Status"
                  value={countryStatus}
                  onChange={(e) => setCountryStatus(e.target.value as any)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="draft">Draft</option>
                  <option value="active">Active</option>
                  <option value="disabled">Disabled Template</option>
                </select>
              </div>
              <div className="flex items-center justify-between flex-wrap gap-3">
                {actor.is_ceo ? (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={countryRegApproved}
                      onChange={(e) => setCountryRegApproved(e.target.checked)}
                    />
                    <span>CEO Attestation: Legal & regulatory license verified externally</span>
                  </label>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                    <Lock className="w-3.5 h-3.5" /> Only Primary CEO may attest external regulatory approval.
                  </span>
                )}
                <button
                  type="submit"
                  disabled={busyKey === 'country_save'}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Save Country Profile
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {data.countries.map((c) => (
              <div
                key={c.id}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    {c.country_code} — {c.country_name}
                  </span>
                  <HacosStatusBadge
                    label={c.status}
                    tone={c.status === 'active' ? 'emerald' : 'slate'}
                  />
                </div>
                <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 space-y-1">
                  <div>Currency: {c.currency_code} (precision {c.currency_precision})</div>
                  <div>Timezone: {c.timezone}</div>
                  <div>Regulatory License Approved: {c.regulatory_approved ? 'CEO Verified' : 'Not Verified'}</div>
                </div>
                <p className="text-[11px] text-slate-500">
                  Disclaimer: Configuration readiness does not grant regulatory approval.
                </p>
              </div>
            ))}
          </div>
        </HacosDataPanel>
      )}

      {tab === 'pricing' && (
        <HacosDataPanel
          title="Multi-Currency Pricing & Exchange Rate Transparency"
          description="Keeps upstream provider cost separate from customer tariff. Cross-currency rules without an explicit `exchange_rate_ref` and positive rate are rejected with HTTP 422 SILENT_CURRENCY_CONVERSION_FORBIDDEN."
        >
          {canManageCommercial && (
            <form onSubmit={handleSavePricing} className="space-y-3 mb-6 pb-6 border-b border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  value={prcCountry}
                  onChange={(e) => setPrcCountry(e.target.value)}
                  placeholder="Country (NG)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  required
                  value={prcServiceCode}
                  onChange={(e) => setPrcServiceCode(e.target.value)}
                  placeholder="Service code (e.g. bvn_verify)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  required
                  value={prcServiceName}
                  onChange={(e) => setPrcServiceName(e.target.value)}
                  placeholder="Service title"
                  className="md:col-span-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5">
                <input
                  type="text"
                  required
                  value={prcUpstreamCurrency}
                  onChange={(e) => setPrcUpstreamCurrency(e.target.value)}
                  placeholder="Upstream Cur (USD)"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="number"
                  step="0.0001"
                  required
                  value={prcUpstreamCost}
                  onChange={(e) => setPrcUpstreamCost(e.target.value)}
                  placeholder="Upstream cost"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  required
                  value={prcCurrency}
                  onChange={(e) => setPrcCurrency(e.target.value)}
                  placeholder="Customer Cur (NGN)"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="number"
                  step="0.01"
                  required
                  value={prcCustomerPrice}
                  onChange={(e) => setPrcCustomerPrice(e.target.value)}
                  placeholder="Customer price"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  value={prcExRef}
                  onChange={(e) => setPrcExRef(e.target.value)}
                  placeholder="FX Ref (CBN-2026-12)"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="number"
                  step="0.0001"
                  value={prcExVal}
                  onChange={(e) => setPrcExVal(e.target.value)}
                  placeholder="FX Rate"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busyKey === 'pricing_save'}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                Create Versioned Tariff
              </button>
            </form>
          )}

          {data.pricing.length === 0 ? (
            <HacosEmptyState
              title="No pricing tariffs for this tenant"
              description="Create versioned tenant-country pricing tariffs above."
            />
          ) : (
            <div className="space-y-3">
              {data.pricing.map((p) => (
                <div
                  key={p.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-3 flex-wrap"
                >
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      {p.pricing_code} (v{p.pricing_version}) — {p.service_name}
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                      Upstream Cost: {p.upstream_provider_cost} {p.upstream_cost_currency} · Customer Price: {p.customer_price} {p.currency_code}
                      {p.exchange_rate_ref ? ` · FX: ${p.exchange_rate_ref} (${p.exchange_rate_value})` : ''}
                    </div>
                  </div>
                  <HacosStatusBadge label={p.status} tone="emerald" />
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      )}

      {tab === 'mobile' && (
        <HacosDataPanel
          title="Mobile API v1 Readiness & Registered Devices"
          description="Versioned `/api/v1/mobile/v1/*` contract with app version gating (`>= 1.0.0`, HTTP 426 below baseline), masked push tokens, `token_version`/`session_jti` binding, and tenant-isolated revocation."
        >
          {canManageMobile && (
            <form onSubmit={handleRegisterMobile} className="space-y-3 mb-6 pb-6 border-b border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  value={mobUuid}
                  onChange={(e) => setMobUuid(e.target.value)}
                  placeholder="Device UUID (min 6 chars)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <select
                  aria-label="Mobile Platform"
                  value={mobPlatform}
                  onChange={(e) => setMobPlatform(e.target.value as any)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="android">Android</option>
                  <option value="ios">iOS</option>
                  <option value="web">Mobile Web / PWA</option>
                </select>
                <input
                  type="text"
                  value={mobLabel}
                  onChange={(e) => setMobLabel(e.target.value)}
                  placeholder="Device label"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  value={mobVersion}
                  onChange={(e) => setMobVersion(e.target.value)}
                  placeholder="App version (1.0.1)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busyKey === 'mob_reg'}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                Register Test Mobile Device
              </button>
            </form>
          )}

          {data.mobile_devices.length === 0 ? (
            <HacosEmptyState
              title="No registered mobile devices for this tenant"
              description="Registered Android/iOS/PWA endpoints via `/api/v1/mobile/v1/devices/register` appear here."
            />
          ) : (
            <div className="space-y-3">
              {data.mobile_devices.map((d) => (
                <div
                  key={d.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-3 flex-wrap"
                >
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      {d.device_label} ({d.platform} · v{d.app_version})
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                      UUID: {d.device_uuid} · Push: {d.push_channel} ({d.push_token_masked || 'none'}) · TokenVer: {d.token_version}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <HacosStatusBadge label={d.status} tone={d.status === 'active' ? 'emerald' : 'red'} />
                    {canManageMobile && d.status === 'active' && (
                      <button
                        type="button"
                        disabled={busyKey === `mob_rev_${d.id}`}
                        onClick={() => handleRevokeDevice(d.id)}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      )}

      {tab === 'contracts' && (
        <HacosDataPanel
          title="Reusable Provider & Business Unit Integration Contracts"
          description="Modular per-country, per-business-unit adapter contracts supporting future services without touching core ledger engines."
        >
          {canManageIntegrations && (
            <form onSubmit={handleSaveContract} className="space-y-3 mb-6 pb-6 border-b border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                <input
                  type="text"
                  required
                  value={ctrCountry}
                  onChange={(e) => setCtrCountry(e.target.value)}
                  placeholder="Country (NG)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  required
                  value={ctrUnit}
                  onChange={(e) => setCtrUnit(e.target.value)}
                  placeholder="Business unit"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  required
                  value={ctrCategory}
                  onChange={(e) => setCtrCategory(e.target.value)}
                  placeholder="Category"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  required
                  value={ctrProvider}
                  onChange={(e) => setCtrProvider(e.target.value)}
                  placeholder="Provider key (e.g. paystack)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="number"
                  value={ctrRpm}
                  onChange={(e) => setCtrRpm(e.target.value)}
                  placeholder="Rate RPM"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <input
                type="text"
                required
                value={ctrAdapter}
                onChange={(e) => setCtrAdapter(e.target.value)}
                placeholder="Adapter class"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <button
                type="submit"
                disabled={busyKey === 'ctr_save'}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                Register Integration Contract
              </button>
            </form>
          )}

          {data.integration_contracts.length === 0 ? (
            <HacosEmptyState
              title="No integration contracts registered for this tenant"
              description="Register reusable provider contracts above."
            />
          ) : (
            <div className="space-y-3">
              {data.integration_contracts.map((c) => (
                <div
                  key={c.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-3 flex-wrap"
                >
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      {c.contract_code} · {c.provider_key} ({c.country_code} / {c.business_unit})
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                      Adapter: {c.adapter_class} · Rate Limit: {c.rate_limit_rpm} RPM · Health: {c.health_status}
                    </div>
                  </div>
                  <HacosStatusBadge label={c.status} tone={c.status === 'active' ? 'emerald' : 'amber'} />
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      )}
    </div>
  );
}

export default HacosScaleMultiTenantPage;
