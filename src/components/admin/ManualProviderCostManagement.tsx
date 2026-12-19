/**
 * @file ManualProviderCostManagement.tsx
 * Phase 7G — Confidential HAMBAK MANUAL Internal Cost Management,
 * Dual Margin Comparison (HAMBAK_MANUAL vs EXTERNAL_PROVIDER),
 * Service Route Switching, and Strictly Read-Only External Provider Price Audit.
 *
 * Security & Separation Guarantees:
 *   - Accessible exclusively to authorized admins holding `routing_config` (or root superadmin).
 *   - Never alters customer selling prices, external provider credentials,
 *     provider_service_mappings, or existing historical order snapshots.
 *   - Never fabricates or copies local catalog numbers into the External Provider Price Audit;
 *     unavailable or unconfigured lookups explicitly display "NOT AVAILABLE".
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  Banknote,
  CheckCircle2,
  Clock,
  Edit3,
  EyeOff,
  History,
  Loader2,
  Lock,
  RefreshCw,
  Save,
  Scale,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  FulfilmentMode,
  ManualCostAuditLogItem,
  ManualCostServiceItem,
  ManualCostTierItem,
  ProviderPriceAuditItem,
  ProviderPriceAuditSummary,
} from '../../types';

import { PricingSafeguardPanel } from './PricingSafeguardPanel';

type SubTabKey = 'safeguard' | 'costs' | 'provider_audit' | 'audit';
type RouteFilterKey = 'all' | 'priority' | 'internal_manual' | 'external' | 'instant_locked';

const PRIORITY_KEY_SET = new Set([
  'nin_personalization',
  'nin_personalization_2',
  'nin_mod_name',
  'nin_mod_phone',
  'nin_mod_address',
  'nin_mod_dob',
  'npc_attestation',
]);

function formatCurrency(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) {
    return 'NOT AVAILABLE';
  }
  return `₦${Number(amount).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDateTime(value?: string | null): string {
  if (!value) return 'Never';
  const d = new Date(value.includes('T') ? value : value.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('en-NG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatSlaSummary(minVal: number, maxVal: number | null, unit: 'hours' | 'days'): string {
  const cleanUnit = unit === 'days' ? 'Days' : 'Hours';
  const singleUnit = unit === 'days' ? 'Day' : 'Hour';
  if (maxVal !== null && maxVal > minVal) {
    return `${minVal} – ${maxVal} ${cleanUnit}`;
  }
  return `${minVal} ${minVal === 1 ? singleUnit : cleanUnit}`;
}

export function ManualProviderCostManagement() {
  const [subTab, setSubTab] = useState<SubTabKey>('costs');
  const [services, setServices] = useState<ManualCostServiceItem[]>([]);
  const [providers, setProviders] = useState<
    Array<{
      id: string;
      name: string;
      provider_type?: string;
      is_active?: boolean;
      is_configured?: boolean;
    }>
  >([]);
  const [hambakManualActive, setHambakManualActive] = useState(true);
  const [auditLogs, setAuditLogs] = useState<ManualCostAuditLogItem[]>([]);
  const [providerAuditRows, setProviderAuditRows] = useState<ProviderPriceAuditItem[]>([]);
  const [providerAuditSummary, setProviderAuditSummary] = useState<ProviderPriceAuditSummary>({
    total_audited_items: 0,
    available_count: 0,
    not_available_count: 0,
    error_count: 0,
    last_checked_at: null,
  });

  const [loading, setLoading] = useState(true);
  const [refreshingAudit, setRefreshingAudit] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [routeFilter, setRouteFilter] = useState<RouteFilterKey>('all');
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState('');

  // Modal 1: Edit Confidential Manual Cost & Turnaround Tier
  const [editingService, setEditingService] = useState<ManualCostServiceItem | null>(null);
  const [selectedTierKey, setSelectedTierKey] = useState<string>('standard');
  const [tierLabel, setTierLabel] = useState<string>('');
  const [internalCostInput, setInternalCostInput] = useState<string>('0');
  const [tierSellingPriceInput, setTierSellingPriceInput] = useState<string>('');
  const [minTurnaroundInput, setMinTurnaroundInput] = useState<string>('24');
  const [maxTurnaroundInput, setMaxTurnaroundInput] = useState<string>('48');
  const [turnaroundUnit, setTurnaroundUnit] = useState<'hours' | 'days'>('hours');
  const [setAsDefaultTier, setSetAsDefaultTier] = useState<boolean>(true);
  const [costReason, setCostReason] = useState<string>('');
  const [savingCost, setSavingCost] = useState<boolean>(false);
  const [costModalError, setCostModalError] = useState<string | null>(null);

  // Modal 2: Switch Service Fulfilment Route (HAMBAK_MANUAL <-> EXTERNAL_PROVIDER)
  const [routingService, setRoutingService] = useState<ManualCostServiceItem | null>(null);
  const [routeModeInput, setRouteModeInput] = useState<FulfilmentMode>('internal_manual');
  const [routeProviderInput, setRouteProviderInput] = useState<string>('hambak_manual');
  const [routeReason, setRouteReason] = useState<string>('');
  const [savingRoute, setSavingRoute] = useState<boolean>(false);
  const [routeModalError, setRouteModalError] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.getManualCostOverview();
      setServices(res.services || []);
      setProviders(res.providers || []);
      setHambakManualActive(Boolean(res.hambak_manual_active));
      setAuditLogs(res.audit_logs || []);
      setProviderAuditRows(res.provider_price_audit?.snapshots || []);
      if (res.provider_price_audit?.summary) {
        setProviderAuditSummary(res.provider_price_audit.summary);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load confidential manual cost configuration.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const externalIdentityProviders = useMemo(() => {
    const filtered = providers.filter(p => {
      const pid = String(p.id || '').toLowerCase();
      const pType = String(p.provider_type || 'identity').toLowerCase();
      return (
        pid !== 'hambak_manual' &&
        pid !== 'internal_manual' &&
        (pType === 'identity' || pType === 'verification')
      );
    });
    if (filtered.length > 0) return filtered;
    return [
      { id: '2sureverify', name: '2SureVerify Identity API', provider_type: 'identity', is_active: true },
      { id: 'veripine', name: 'Veripine Identity API', provider_type: 'identity', is_active: true },
      { id: 'thegreendome', name: 'TheGreenDome Identity & NIMC Gateway', provider_type: 'identity', is_active: true },
    ];
  }, [providers]);

  const metrics = useMemo(() => {
    const manualEligible = services.filter(s => !s.is_instant_registry_sku && s.internal_manual_eligible);
    const routedManual = services.filter(s => s.fulfilment_mode === 'internal_manual');
    const routedExternal = services.filter(s => s.fulfilment_mode !== 'internal_manual');
    const instantLocked = services.filter(s => s.is_instant_registry_sku);
    return {
      total: services.length,
      manualEligible: manualEligible.length,
      routedManual: routedManual.length,
      routedExternal: routedExternal.length,
      instantLocked: instantLocked.length,
    };
  }, [services]);

  const filteredServices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return services.filter(s => {
      if (routeFilter === 'priority' && !PRIORITY_KEY_SET.has(s.service_key)) return false;
      if (routeFilter === 'internal_manual' && s.fulfilment_mode !== 'internal_manual') return false;
      if (routeFilter === 'external' && s.fulfilment_mode === 'internal_manual') return false;
      if (routeFilter === 'instant_locked' && !s.is_instant_registry_sku) return false;
      if (providerFilter !== 'all') {
        const pid = String(s.provider_id || (s.fulfilment_mode === 'internal_manual' ? 'hambak_manual' : '')).toLowerCase();
        if (pid !== providerFilter.toLowerCase()) return false;
      }
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.service_key.toLowerCase().includes(q) ||
        String(s.category_name || s.category || '').toLowerCase().includes(q) ||
        String(s.provider_name || s.provider_id || '').toLowerCase().includes(q)
      );
    });
  }, [services, routeFilter, providerFilter, search]);

  const filteredAuditSnapshots = useMemo(() => {
    const q = search.trim().toLowerCase();
    return providerAuditRows.filter(row => {
      if (providerFilter !== 'all' && row.provider_id !== providerFilter) return false;
      if (!q) return true;
      return (
        row.service_name.toLowerCase().includes(q) ||
        row.service_key.toLowerCase().includes(q) ||
        row.provider_name.toLowerCase().includes(q) ||
        String(row.provider_endpoint || '').toLowerCase().includes(q) ||
        String(row.retrieval_error || '').toLowerCase().includes(q)
      );
    });
  }, [providerAuditRows, providerFilter, search]);

  const filteredCostAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      l =>
        l.service_key.toLowerCase().includes(q) ||
        l.reason.toLowerCase().includes(q) ||
        String(l.actor_email || '').toLowerCase().includes(q) ||
        String(l.actor_name || '').toLowerCase().includes(q) ||
        String(l.tier_label || '').toLowerCase().includes(q)
    );
  }, [auditLogs, auditSearch]);

  const applyTierToCostModal = (svc: ManualCostServiceItem, tier?: ManualCostTierItem) => {
    if (tier) {
      setSelectedTierKey(tier.tier_key);
      setTierLabel(tier.tier_label);
      setInternalCostInput(String(tier.internal_cost));
      setTierSellingPriceInput(tier.selling_price != null ? String(tier.selling_price) : '');
      setMinTurnaroundInput(String(tier.turnaround_min_value));
      setMaxTurnaroundInput(tier.turnaround_max_value !== null ? String(tier.turnaround_max_value) : '');
      setTurnaroundUnit(tier.turnaround_unit === 'days' ? 'days' : 'hours');
      setSetAsDefaultTier(Boolean(tier.is_default));
      return;
    }

    const defaultUnit: 'hours' | 'days' =
      svc.turnaround_unit === 'days' ? 'days' : 'hours';
    const rawSlaHours = Math.max(1, Number(svc.sla_hours || 24));
    const defaultMin = defaultUnit === 'days' ? Math.max(1, Math.round(rawSlaHours / 24)) : rawSlaHours;
    setSelectedTierKey('standard');
    setTierLabel(`${svc.name} Standard`);
    setInternalCostInput(String(Number(svc.internal_fulfilment_cost || 0)));
    setTierSellingPriceInput('');
    setMinTurnaroundInput(String(defaultMin));
    setMaxTurnaroundInput('');
    setTurnaroundUnit(defaultUnit);
    setSetAsDefaultTier(true);
  };

  const openEditCostModal = (svc: ManualCostServiceItem, initialTierKey?: string) => {
    setEditingService(svc);
    setCostModalError(null);
    setCostReason('');
    const tiers = svc.cost_tiers || [];
    const targetTier =
      (initialTierKey ? tiers.find(t => t.tier_key === initialTierKey) : undefined) ||
      tiers.find(t => t.is_default) ||
      tiers[0];
    applyTierToCostModal(svc, targetTier);
  };

  const handleSaveManualCost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingService) return;
    setCostModalError(null);

    const parsedCost = Number(internalCostInput);
    const parsedTierPrice =
      tierSellingPriceInput.trim() !== '' ? Number(tierSellingPriceInput) : null;
    const parsedMin = Math.max(1, Math.floor(Number(minTurnaroundInput) || 1));
    const parsedMax =
      maxTurnaroundInput.trim() !== ''
        ? Math.max(parsedMin, Math.floor(Number(maxTurnaroundInput) || parsedMin))
        : null;

    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      setCostModalError('Internal fulfilment cost must be ₦0 or greater.');
      return;
    }
    if (parsedTierPrice !== null && (!Number.isFinite(parsedTierPrice) || parsedTierPrice <= 0)) {
      setCostModalError('Optional tier selling price must be greater than ₦0 when provided.');
      return;
    }
    const effectiveFloorPrice = parsedTierPrice ?? editingService.selling_price;
    if (effectiveFloorPrice > 0 && parsedCost > effectiveFloorPrice) {
      setCostModalError(
        `Confidential internal cost (${formatCurrency(parsedCost)}) cannot exceed customer price (${formatCurrency(
          effectiveFloorPrice
        )}).`
      );
      return;
    }
    if (costReason.trim().length < 5) {
      setCostModalError('Please enter a change reason of at least 5 characters for the audit log.');
      return;
    }

    setSavingCost(true);
    try {
      const res = await api.updateManualCostService(editingService.service_key, {
        tier_key: selectedTierKey,
        tier_label: tierLabel.trim() || `${editingService.name} Tier`,
        internal_cost: parsedCost,
        selling_price: parsedTierPrice,
        turnaround_min_value: parsedMin,
        turnaround_max_value: parsedMax,
        turnaround_unit: turnaroundUnit,
        estimated_turnaround: formatSlaSummary(parsedMin, parsedMax, turnaroundUnit),
        is_default: setAsDefaultTier,
        reason: costReason.trim(),
      });
      setServices(res.services || []);
      setAuditLogs(res.audit_logs || []);
      if (res.provider_price_audit?.snapshots) {
        setProviderAuditRows(res.provider_price_audit.snapshots);
      }
      setSuccessMsg(
        res.message ||
          `Updated confidential manual cost & SLA for ${editingService.name} while keeping customer price unchanged.`
      );
      setEditingService(null);
    } catch (err: any) {
      setCostModalError(err?.message || 'Failed to update confidential manual cost configuration.');
    } finally {
      setSavingCost(false);
    }
  };

  const openSwitchRouteModal = (svc: ManualCostServiceItem) => {
    setRoutingService(svc);
    setRouteModalError(null);
    setRouteReason('');
    if (svc.is_instant_registry_sku) {
      setRouteModeInput('provider_instant');
      setRouteProviderInput(
        svc.provider_id && svc.provider_id !== 'hambak_manual' ? svc.provider_id : '2sureverify'
      );
      return;
    }
    const targetMode: FulfilmentMode =
      svc.fulfilment_mode === 'internal_manual' ? 'provider_async' : 'internal_manual';
    setRouteModeInput(targetMode);
    if (targetMode === 'internal_manual') {
      setRouteProviderInput('hambak_manual');
    } else {
      setRouteProviderInput(
        svc.provider_id && svc.provider_id !== 'hambak_manual'
          ? svc.provider_id
          : externalIdentityProviders[0]?.id || '2sureverify'
      );
    }
  };

  const handleSaveRouteSwitch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!routingService) return;
    setRouteModalError(null);

    if (routeReason.trim().length < 5) {
      setRouteModalError('Please enter a route-change reason (minimum 5 characters).');
      return;
    }

    const effectiveProviderId =
      routeModeInput === 'internal_manual' ? 'hambak_manual' : routeProviderInput;

    setSavingRoute(true);
    try {
      const providerSwitched =
        effectiveProviderId !== 'hambak_manual' &&
        effectiveProviderId !== (routingService.provider_id || '');
      const res = await api.updateServiceRouting(routingService.service_key, {
        fulfilment_mode: routeModeInput,
        provider_id: effectiveProviderId,
        selling_price: routingService.selling_price,
        internal_fulfilment_cost: routingService.internal_fulfilment_cost,
        ...(providerSwitched ? {} : { wholesale_cost: routingService.wholesale_cost }),
        sla_hours: routingService.sla_hours,
        internal_manual_eligible: routingService.internal_manual_eligible,
        provider_schema_verified: routingService.provider_schema_verified,
        is_active: routingService.is_active,
        reason: routeReason.trim(),
      });
      setSuccessMsg(
        res.message ||
          `Routing switched for ${routingService.name} -> ${
            routeModeInput === 'internal_manual' ? 'HAMBAK_MANUAL' : `EXTERNAL (${effectiveProviderId})`
          }.`
      );
      setRoutingService(null);
      await loadData();
    } catch (err: any) {
      setRouteModalError(err?.message || 'Failed to switch service fulfilment route.');
    } finally {
      setSavingRoute(false);
    }
  };

  const handleRunProviderAudit = async () => {
    setRefreshingAudit(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.refreshProviderPriceAudit();
      setProviderAuditRows(res.snapshots || []);
      if (res.summary) {
        setProviderAuditSummary(res.summary);
      }
      setSuccessMsg(
        res.message ||
          'Read-only external provider price audit finished. Missing or unsupported endpoints are marked NOT AVAILABLE.'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to run external provider price audit.');
    } finally {
      setRefreshingAudit(false);
    }
  };

  const projectedModalCost = Number(internalCostInput) || 0;
  const projectedModalSellingPrice =
    editingService
      ? tierSellingPriceInput.trim() !== '' && Number(tierSellingPriceInput) > 0
        ? Number(tierSellingPriceInput)
        : editingService.selling_price
      : 0;
  const projectedModalMargin = editingService
    ? projectedModalSellingPrice - projectedModalCost
    : 0;
  const projectedModalMarginPct =
    projectedModalSellingPrice > 0
      ? (projectedModalMargin / projectedModalSellingPrice) * 100
      : 0;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] font-bold uppercase tracking-wider">
                <EyeOff className="w-3.5 h-3.5" />
                Confidential Admin Desk
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                  hambakManualActive
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                HAMBAK_MANUAL Provider: {hambakManualActive ? 'ACTIVE' : 'INACTIVE'}
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Manual &amp; Provider Cost Management
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
              Manage confidential HAMBAK MANUAL internal fulfilment costs, hours/days SLA tiers,
              dual margin analysis (Manual vs External), service routing switches, and read-only external
              provider wholesale price audits. Customer selling prices remain strictly separated and preserved.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-2 border border-slate-200 dark:border-slate-700 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh Matrix</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSubTab('provider_audit');
                void handleRunProviderAudit();
              }}
              disabled={refreshingAudit}
              className="px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-2 shadow-sm transition"
            >
              {refreshingAudit ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Server className="w-3.5 h-3.5" />
              )}
              <span>Audit External Provider Prices</span>
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-5">
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Routed to HAMBAK_MANUAL
            </p>
            <p className="text-xl font-extrabold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
              {metrics.routedManual}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              of {metrics.manualEligible} eligible non-instant services
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Routed to External Provider
            </p>
            <p className="text-xl font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
              {metrics.routedExternal}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              Includes {metrics.instantLocked} locked instant registry SKUs
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Provider Price Audit
            </p>
            <p className="text-xl font-extrabold text-blue-600 dark:text-blue-400 tabular-nums mt-0.5">
              {providerAuditSummary.available_count}{' '}
              <span className="text-xs font-semibold text-slate-500">
                / {providerAuditSummary.total_audited_items} live
              </span>
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              {providerAuditSummary.not_available_count} NOT AVAILABLE &bull;{' '}
              {providerAuditSummary.error_count} errors
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Cost Audit Events
            </p>
            <p className="text-xl font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {auditLogs.length}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              Immutable internal cost &amp; SLA records
            </p>
          </div>
        </div>
      </div>

      {/* Feedback Alerts */}
      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 text-xs flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1">{errorMsg}</div>
          <button type="button" onClick={() => setErrorMsg(null)} className="opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1">{successMsg}</div>
          <button type="button" onClick={() => setSuccessMsg(null)} className="opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Provider Coverage & Routing Health */}
      <div className="px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-slate-700 dark:text-slate-300">
          <span className="font-bold text-slate-900 dark:text-white">Identity &amp; Fulfilment Coverage:</span>
          <span>
            {externalIdentityProviders.map(p => `${p.name} (${p.is_active ? 'Active' : 'Disabled'})`).join(' • ')}
          </span>
          <span className="text-slate-400">|</span>
          <span className="font-semibold text-amber-700 dark:text-amber-300">
            HAMBAK MANUAL Desk ({hambakManualActive ? 'Active' : 'Disabled'})
          </span>
        </div>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Telecom/Utility (UlamaData, VTpass), Payment (Paystack, Flutterwave), &amp; SMS (Termii) gateways are managed in Core Services &amp; Gateways.
        </span>
      </div>

      {/* Navigation Sub-tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        <button
          type="button"
          onClick={() => setSubTab('costs')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition ${
            subTab === 'costs'
              ? 'bg-blue-700 text-white shadow-sm'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <Scale className="w-3.5 h-3.5" />
          <span>Manual Costs &amp; Margin Matrix</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('provider_audit')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition ${
            subTab === 'provider_audit'
              ? 'bg-blue-700 text-white shadow-sm'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <Server className="w-3.5 h-3.5" />
          <span>External Provider Price Audit ({providerAuditRows.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('audit')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition ${
            subTab === 'audit'
              ? 'bg-blue-700 text-white shadow-sm'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>Cost Audit Trail ({auditLogs.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('safeguard')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition ${
            subTab === 'safeguard'
              ? 'bg-emerald-700 text-white shadow-sm'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Loss Prevention &amp; Safeguard</span>
        </button>
      </div>

      {subTab === 'safeguard' && <PricingSafeguardPanel />}

      {/* =================================================================== */}
      {/* TAB 1: HAMBAK MANUAL INTERNAL COSTS & MARGIN MATRIX                 */}
      {/* =================================================================== */}
      {subTab === 'costs' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
          {/* Toolbar */}
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${services.length})` },
                  { id: 'priority', label: 'Priority Defaults (7)' },
                  { id: 'internal_manual', label: `HAMBAK_MANUAL (${metrics.routedManual})` },
                  { id: 'external', label: `External (${metrics.routedExternal})` },
                  { id: 'instant_locked', label: `Instant Locked (${metrics.instantLocked})` },
                ] as Array<{ id: RouteFilterKey; label: string }>
              ).map(f => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setRouteFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition ${
                    routeFilter === f.id
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
              <select
                value={providerFilter}
                onChange={e => setProviderFilter(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              >
                <option value="all">All Providers</option>
                <option value="hambak_manual">HAMBAK MANUAL</option>
                {externalIdentityProviders.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <div className="relative flex-1 md:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search service, key, category..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
            </div>
          </div>

          {loading ? (
            <div className="p-12 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading confidential internal cost &amp; margin matrix...</span>
            </div>
          ) : filteredServices.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-500">
              No services match the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-semibold">Service &amp; Category</th>
                    <th className="py-3 px-3 font-semibold">Active Route</th>
                    <th className="py-3 px-3 font-semibold text-right">
                      Customer Price
                      <span className="block text-[9px] font-normal normal-case text-slate-400">
                        (Preserved)
                      </span>
                    </th>
                    <th className="py-3 px-3 font-semibold">
                      HAMBAK Manual Cost &amp; Turnaround
                      <span className="block text-[9px] font-normal normal-case text-slate-400">
                        (Confidential + SLA Tiers)
                      </span>
                    </th>
                    <th className="py-3 px-3 font-semibold text-right">Est. Manual Margin</th>
                    <th className="py-3 px-3 font-semibold text-right">External Wholesale</th>
                    <th className="py-3 px-3 font-semibold text-right">Est. External Margin</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {filteredServices.map(svc => {
                    const isManualRoute = svc.fulfilment_mode === 'internal_manual';
                    const isInstantLocked = svc.is_instant_registry_sku;
                    return (
                      <tr
                        key={svc.service_key}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition align-top"
                      >
                        <td className="py-3.5 px-4">
                          <div className="flex items-start gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-slate-900 dark:text-white">
                                  {svc.name}
                                </span>
                                {PRIORITY_KEY_SET.has(svc.service_key) && (
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 text-[9px] font-bold uppercase">
                                    Priority Tier
                                  </span>
                                )}
                                {isInstantLocked && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 text-[9px] font-semibold">
                                    <Lock className="w-2.5 h-2.5" />
                                    Instant External
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                                {svc.service_key} &bull; {svc.category_name || svc.category || 'Service'}
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="py-3.5 px-3 whitespace-nowrap">
                          {isManualRoute ? (
                            <div>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                                HAMBAK_MANUAL
                              </span>
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                                Internal Desk
                              </p>
                            </div>
                          ) : (
                            <div>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/30 text-[10px] font-bold">
                                EXTERNAL_PROVIDER
                              </span>
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                                {svc.provider_name || svc.provider_id} ({svc.fulfilment_mode})
                              </p>
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right whitespace-nowrap font-bold text-slate-900 dark:text-white tabular-nums">
                          {formatCurrency(svc.selling_price)}
                        </td>

                        <td className="py-3.5 px-3 min-w-[230px]">
                          {isInstantLocked ? (
                            <span className="text-[11px] text-slate-400 italic">
                              External Instant Only
                            </span>
                          ) : (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                                  {formatCurrency(svc.internal_fulfilment_cost)}
                                </span>
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-medium">
                                  <Clock className="w-3 h-3 text-slate-400" />
                                  {svc.estimated_turnaround ||
                                    `${svc.sla_hours ?? 24} ${svc.turnaround_unit || 'hours'}`}
                                  <span className="text-[9px] uppercase text-slate-400 font-mono">
                                    [{svc.turnaround_unit || 'hours'}]
                                  </span>
                                </span>
                              </div>

                              {/* Nested Multi-Tier SLA Cost Breakdown (e.g. DOB 7d / 24-48h, NPC 6-7d / 24-48h) */}
                              {svc.cost_tiers && svc.cost_tiers.length > 0 && (
                                <div className="space-y-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                                  {svc.cost_tiers.map(tier => (
                                    <button
                                      key={tier.id}
                                      type="button"
                                      onClick={() => openEditCostModal(svc, tier.tier_key)}
                                      className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-50 dark:bg-slate-950/70 hover:bg-blue-50 dark:hover:bg-blue-950/30 border border-slate-200/80 dark:border-slate-800 text-[10px] text-left transition"
                                      title="Click to edit this SLA cost tier"
                                    >
                                      <span className="truncate text-slate-600 dark:text-slate-300">
                                        {tier.is_default ? '★ ' : ''}
                                        {tier.turnaround_label} ({tier.turnaround_unit})
                                      </span>
                                      <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums shrink-0">
                                        {formatCurrency(tier.internal_cost)}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right whitespace-nowrap tabular-nums">
                          {isInstantLocked ? (
                            <span className="text-[11px] text-slate-400">—</span>
                          ) : (
                            <div>
                              <span
                                className={`font-bold ${
                                  svc.manual_margin >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-red-600 dark:text-red-400'
                                }`}
                              >
                                {formatCurrency(svc.manual_margin)}
                              </span>
                              <span className="block text-[10px] text-slate-500">
                                {svc.manual_margin_percent.toFixed(1)}%
                              </span>
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right whitespace-nowrap tabular-nums">
                          {svc.wholesale_cost > 0 ? (
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {formatCurrency(svc.wholesale_cost)}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[10px] font-mono">
                              NOT AVAILABLE
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right whitespace-nowrap tabular-nums">
                          {svc.external_margin !== null && svc.external_margin !== undefined ? (
                            <div>
                              <span
                                className={`font-bold ${
                                  svc.external_margin >= 0
                                    ? 'text-blue-600 dark:text-blue-400'
                                    : 'text-red-600 dark:text-red-400'
                                }`}
                              >
                                {formatCurrency(svc.external_margin)}
                              </span>
                              <span className="block text-[10px] text-slate-500">
                                {(svc.external_margin_percent ?? 0).toFixed(1)}%
                              </span>
                            </div>
                          ) : (
                            <span className="text-[10px] font-mono text-slate-400">
                              NOT AVAILABLE
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {!isInstantLocked && (
                              <button
                                type="button"
                                onClick={() => openEditCostModal(svc)}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[11px] font-semibold inline-flex items-center gap-1 transition"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Cost / SLA</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openSwitchRouteModal(svc)}
                              className="px-2.5 py-1.5 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300 border border-blue-500/30 text-[11px] font-semibold inline-flex items-center gap-1 transition"
                            >
                              <ArrowUpDown className="w-3 h-3" />
                              <span>{isInstantLocked ? 'Provider' : 'Switch Route'}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: EXTERNAL PROVIDER PRICE AUDIT (STRICTLY READ-ONLY)           */}
      {/* =================================================================== */}
      {subTab === 'provider_audit' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Read-Only External Provider Wholesale Price Audit
                </h3>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Queries existing provider adapters (2SureVerify, Veripine, TheGreenDome, UlamaData, VTpass) without
                modifying credentials, endpoints, mappings, or customer/telecom prices. Missing prices
                always display <strong>NOT AVAILABLE</strong>.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={providerFilter}
                onChange={e => setProviderFilter(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200"
              >
                <option value="all">All Providers</option>
                <option value="2sureverify">2SureVerify</option>
                <option value="veripine">Veripine</option>
                <option value="thegreendome">TheGreenDome</option>
                <option value="ulamadata">UlamaData</option>
                <option value="vtpass">VTpass</option>
              </select>
              <button
                type="button"
                onClick={() => void handleRunProviderAudit()}
                disabled={refreshingAudit}
                className="px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-2 transition"
              >
                {refreshingAudit ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Run Live Audit Check</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-semibold">Provider &amp; Endpoint</th>
                  <th className="py-3 px-3 font-semibold text-right">Wholesale / API Cost</th>
                  <th className="py-3 px-3 font-semibold text-right">Customer Price</th>
                  <th className="py-3 px-3 font-semibold text-right">Expected Profit</th>
                  <th className="py-3 px-3 font-semibold">Verification Status</th>
                  <th className="py-3 px-3 font-semibold">Last Verified</th>
                  <th className="py-3 px-4 font-semibold">Notes / Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {filteredAuditSnapshots.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-500">
                      No provider price audit records yet. Click &ldquo;Run Live Audit Check&rdquo; to
                      query configured adapters safely.
                    </td>
                  </tr>
                ) : (
                  filteredAuditSnapshots.map(row => {
                    const vStatus = String(row.price_verification_status || '').toLowerCase();
                    const profit = row.expected_profit ?? null;
                    const isLoss = Boolean(row.is_loss_making) || (profit !== null && profit < 0);
                    const failedChg = Number(row.failed_charge || 0);
                    return (
                      <tr
                        key={row.id}
                        className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition align-top ${
                          isLoss ? 'bg-red-50/40 dark:bg-red-950/15' : ''
                        }`}
                      >
                        <td className="py-3 px-4">
                          <p className="font-bold text-slate-900 dark:text-white">{row.service_name}</p>
                          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {row.provider_name} &bull; {row.service_key}
                          </p>
                          <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-0.5 break-all">
                            {row.provider_endpoint || '—'}
                          </p>
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums">
                          {row.provider_cost !== null ? (
                            <span className="font-bold text-slate-900 dark:text-white">
                              {formatCurrency(row.provider_cost)}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-mono font-semibold">
                              NOT AVAILABLE
                            </span>
                          )}
                          {failedChg > 0 && (
                            <p className="text-[10px] font-mono text-amber-700 dark:text-amber-300 mt-0.5">
                              Fail fee: {formatCurrency(failedChg)}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums">
                          {row.selling_price !== null && row.selling_price !== undefined ? (
                            <span className="font-semibold text-blue-700 dark:text-blue-300">
                              {formatCurrency(row.selling_price)}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums">
                          {profit !== null ? (
                            <div>
                              <span
                                className={`font-bold ${
                                  isLoss
                                    ? 'text-red-600 dark:text-red-400'
                                    : profit > 0
                                    ? 'text-emerald-700 dark:text-emerald-300'
                                    : 'text-slate-500'
                                }`}
                              >
                                {isLoss ? '' : profit > 0 ? '+' : ''}
                                {formatCurrency(profit)}
                              </span>
                              {row.margin_percent !== null && row.margin_percent !== undefined && (
                                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {Number(row.margin_percent).toFixed(1)}%
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="flex flex-col gap-1 items-start">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border ${
                                vStatus === 'live_api_verified' || row.availability_status === 'AVAILABLE'
                                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                  : vStatus === 'official_docs_verified'
                                  ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30'
                                  : row.availability_status === 'ERROR'
                                  ? 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/30'
                                  : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                              }`}
                            >
                              {vStatus ? vStatus.replace(/_/g, ' ').toUpperCase() : row.availability_status}
                            </span>
                            {isLoss && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-red-600 text-white">
                                LOSS ALERT
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-[11px] text-slate-600 dark:text-slate-300">
                          {row.last_verified_at || row.last_successful_check_at
                            ? formatDateTime(row.last_verified_at || row.last_successful_check_at)
                            : 'Never verified'}
                        </td>
                        <td className="py-3 px-4 text-[11px] text-slate-600 dark:text-slate-400 max-w-xs">
                          {row.retrieval_error ||
                            row.price_verification_source ||
                            (row.raw_summary ? JSON.stringify(row.raw_summary) : 'Verified from provider')}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: CONFIDENTIAL COST & SLA AUDIT TRAIL                          */}
      {/* =================================================================== */}
      {subTab === 'audit' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Confidential Manual Cost &amp; SLA Audit Trail
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Every internal cost, turnaround hours/days, and default SLA tier modification is
                immutably logged with actor identity and mandatory justification.
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditSearch}
                onChange={e => setAuditSearch(e.target.value)}
                placeholder="Filter audit trail..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-semibold">Timestamp</th>
                  <th className="py-3 px-3 font-semibold">Service &amp; Tier</th>
                  <th className="py-3 px-3 font-semibold">Cost Change</th>
                  <th className="py-3 px-3 font-semibold">Turnaround / SLA Diff</th>
                  <th className="py-3 px-3 font-semibold">Actor</th>
                  <th className="py-3 px-4 font-semibold">Mandatory Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {filteredCostAuditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-500">
                      No manual cost modifications recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredCostAuditLogs.map(log => (
                    <tr
                      key={log.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition align-top"
                    >
                      <td className="py-3 px-4 whitespace-nowrap text-[11px] text-slate-600 dark:text-slate-300">
                        {formatDateTime(log.created_at)}
                      </td>
                      <td className="py-3 px-3">
                        <p className="font-mono font-bold text-slate-900 dark:text-white">
                          {log.service_key}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          Tier: {log.tier_label || log.tier_key}
                        </p>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap tabular-nums">
                        <span className="text-slate-500 line-through mr-1.5">
                          {formatCurrency(log.previous_cost)}
                        </span>
                        <span className="font-bold text-amber-700 dark:text-amber-300">
                          {formatCurrency(log.new_cost)}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-[11px] text-slate-600 dark:text-slate-300">
                        {log.previous_turnaround || `${log.previous_sla_hours ?? '—'}h`} &rarr;{' '}
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {log.new_turnaround || `${log.new_sla_hours ?? '—'}h`}
                        </span>
                        <span className="block text-[10px] text-slate-500 font-mono">
                          Unit: {log.new_turnaround_unit || 'hours'} &bull;{' '}
                          {log.new_is_default ? 'Active Default' : 'Secondary Tier'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-[11px]">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {log.actor_name || log.actor_email || 'Admin'}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {log.actor_role || 'admin'} &bull; {log.ip_address || '—'}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-[11px] text-slate-700 dark:text-slate-300 max-w-xs">
                        {log.reason}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 1: EDIT CONFIDENTIAL MANUAL COST & TURNAROUND TIER            */}
      {/* =================================================================== */}
      {editingService && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Edit Confidential Manual Cost &amp; SLA
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {editingService.name} (<span className="font-mono">{editingService.service_key}</span>)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingService(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveManualCost} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
              {costModalError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-300 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{costModalError}</span>
                </div>
              )}

              {/* Preserved Selling Price & Projected Margin Banner */}
              <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">
                    {tierSellingPriceInput.trim() !== '' ? 'Tier Customer Price' : 'Preserved Customer Price'}
                  </p>
                  <p className="text-sm font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                    {formatCurrency(projectedModalSellingPrice)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">
                    Projected Manual Margin
                  </p>
                  <p
                    className={`text-sm font-extrabold tabular-nums mt-0.5 ${
                      projectedModalMargin >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {formatCurrency(projectedModalMargin)} ({projectedModalMarginPct.toFixed(1)}%)
                  </p>
                </div>
              </div>

              {/* Tier Selector (when service has multiple SLA tiers like DOB / NPC Attestation) */}
              {editingService.cost_tiers && editingService.cost_tiers.length > 0 && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Select Turnaround Cost Tier
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {editingService.cost_tiers.map(t => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => applyTierToCostModal(editingService, t)}
                        className={`p-2.5 rounded-xl border text-left text-xs transition ${
                          selectedTierKey === t.tier_key
                            ? 'bg-blue-700/10 border-blue-600 text-blue-800 dark:text-blue-200'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div className="font-bold flex items-center justify-between">
                          <span>{t.turnaround_label}</span>
                          <span className="font-mono">{formatCurrency(t.internal_cost)}</span>
                        </div>
                        <p className="text-[10px] text-slate-500 mt-0.5">
                          {t.tier_label} {t.selling_price ? `• Sell ${formatCurrency(t.selling_price)}` : ''}{' '}
                          {t.is_default ? '• Active Default' : ''}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tier Key / Identifier
                  </label>
                  <input
                    type="text"
                    value={selectedTierKey}
                    onChange={e => setSelectedTierKey(e.target.value)}
                    placeholder="e.g. standard, express_24_48h"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tier Label
                  </label>
                  <input
                    type="text"
                    value={tierLabel}
                    onChange={e => setTierLabel(e.target.value)}
                    placeholder="e.g. Standard (7 Days)"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Confidential HAMBAK Manual Cost (₦)
                  </label>
                  <div className="relative">
                    <Banknote className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={internalCostInput}
                      onChange={e => setInternalCostInput(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Turnaround Unit (Hours vs Days)
                  </label>
                  <select
                    value={turnaroundUnit}
                    onChange={e =>
                      setTurnaroundUnit(e.target.value === 'days' ? 'days' : 'hours')
                    }
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-semibold"
                  >
                    <option value="hours">Hours (e.g. 24 – 48 Hours)</option>
                    <option value="days">Days (e.g. 6 – 7 Days)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Min Turnaround ({turnaroundUnit})
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={minTurnaroundInput}
                    onChange={e => setMinTurnaroundInput(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Max Turnaround ({turnaroundUnit})
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={maxTurnaroundInput}
                    onChange={e => setMaxTurnaroundInput(e.target.value)}
                    placeholder="Optional max"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tier Customer Price (₦, opt.)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={tierSellingPriceInput}
                    onChange={e => setTierSellingPriceInput(e.target.value)}
                    placeholder="Base service price"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={setAsDefaultTier}
                  onChange={e => setSetAsDefaultTier(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <div className="text-xs">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    Set as Active Service Default Cost &amp; Customer Turnaround
                  </span>
                  <p className="text-[10px] text-slate-500">
                    Syncs active internal_fulfilment_cost, sla_hours, and turnaround estimate without
                    altering customer price.
                  </p>
                </div>
              </label>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Mandatory Change Reason (Audit Log)
                </label>
                <textarea
                  rows={2}
                  value={costReason}
                  onChange={e => setCostReason(e.target.value)}
                  placeholder="Explain why internal cost or turnaround SLA was adjusted..."
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingService(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCost}
                  className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 transition"
                >
                  {savingCost ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>Save Confidential Cost</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 2: SWITCH SERVICE ROUTE (HAMBAK_MANUAL <-> EXTERNAL_PROVIDER) */}
      {/* =================================================================== */}
      {routingService && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Switch Service Fulfilment Route
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {routingService.name} (<span className="font-mono">{routingService.service_key}</span>)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRoutingService(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRouteSwitch} className="p-5 space-y-4">
              {routeModalError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-300 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{routeModalError}</span>
                </div>
              )}

              {routingService.is_instant_registry_sku && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs flex items-start gap-2">
                  <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Instant registry verifications cannot be routed to HAMBAK_MANUAL. You can switch
                    between configured external identity providers only.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {!routingService.is_instant_registry_sku && (
                  <button
                    type="button"
                    onClick={() => {
                      setRouteModeInput('internal_manual');
                      setRouteProviderInput('hambak_manual');
                    }}
                    className={`p-3 rounded-xl border text-left transition ${
                      routeModeInput === 'internal_manual'
                        ? 'bg-amber-500/15 border-amber-500 text-amber-800 dark:text-amber-200'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <p className="text-xs font-bold">HAMBAK_MANUAL</p>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Internal desk queue &bull; Cost {formatCurrency(routingService.internal_fulfilment_cost)}
                    </p>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const extMode: FulfilmentMode = routingService.is_instant_registry_sku
                      ? 'provider_instant'
                      : 'provider_async';
                    setRouteModeInput(extMode);
                    setRouteProviderInput(
                      routingService.provider_id && routingService.provider_id !== 'hambak_manual'
                        ? routingService.provider_id
                        : externalIdentityProviders[0]?.id || '2sureverify'
                    );
                  }}
                  className={`p-3 rounded-xl border text-left transition ${
                    routeModeInput !== 'internal_manual'
                      ? 'bg-blue-500/15 border-blue-500 text-blue-800 dark:text-blue-200'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <p className="text-xs font-bold">EXTERNAL_PROVIDER</p>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    Automated external API &bull; Wholesale{' '}
                    {routingService.wholesale_cost > 0
                      ? formatCurrency(routingService.wholesale_cost)
                      : 'NOT AVAILABLE'}
                  </p>
                </button>
              </div>

              {routeModeInput !== 'internal_manual' && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Target External Provider
                  </label>
                  <select
                    value={routeProviderInput}
                    onChange={e => setRouteProviderInput(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  >
                    {externalIdentityProviders.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.id})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Existing historical orders, <code>routing_snapshot</code> JSON, external mappings, and
                preserved customer price ({formatCurrency(routingService.selling_price)}) remain untouched.
              </p>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Mandatory Route Switch Reason
                </label>
                <textarea
                  rows={2}
                  value={routeReason}
                  onChange={e => setRouteReason(e.target.value)}
                  placeholder="Explain why routing is being switched between HAMBAK_MANUAL and EXTERNAL_PROVIDER..."
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setRoutingService(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRoute}
                  className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 transition"
                >
                  {savingRoute ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ArrowUpDown className="w-3.5 h-3.5" />
                  )}
                  <span>Confirm Route Switch</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
