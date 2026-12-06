/**
 * @file PricingSafeguardPanel.tsx
 * Admin Financial Loss Prevention & Service Pricing Safeguard Dashboard
 * Strictly admin-only (never exposed to ordinary customers).
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';

interface SafeguardItem {
  service_domain: string;
  service_key: string;
  provider_plan_id?: string;
  service_name: string;
  category: string;
  provider_id: string;
  fulfilment_mode: 'internal_manual' | 'external';
  selling_price: number;
  provider_cost: number | null;
  internal_fulfilment_cost: number | null;
  expected_margin: number | null;
  external_mode_margin?: number | null;
  external_mode_loss_risk?: boolean;
  pricing_status:
    | 'profitable'
    | 'break_even'
    | 'loss_blocked'
    | 'subsidy_approved'
    | 'unverified_cost'
    | 'inactive';
  admin_price_locked?: boolean;
  last_cost_verified_at: string | null;
  updated_at: string | null;
  approval_status: string;
  cost_basis: string;
  active_exception?: SubsidyException | null;
}

interface SubsidyException {
  id: string;
  service_domain: string;
  service_key: string;
  service_name?: string;
  approved_selling_price: string | number | null;
  approved_discount_percent: string | number | null;
  max_expected_loss_per_txn: string | number;
  reason: string;
  status: 'active' | 'revoked' | 'expired';
  approved_by: string;
  approved_by_name?: string;
  approved_at: string;
  expires_at?: string | null;
  revoke_reason?: string | null;
}

interface UsageLog {
  id: string;
  exception_id: string;
  admin_id: string;
  service_domain: string;
  service_key: string;
  service_name?: string;
  transaction_reference: string;
  user_id: string;
  approved_selling_price: string | number;
  expected_cost: string | number;
  fees_and_commission: string | number;
  expected_loss: string | number;
  reason: string;
  approved_at: string;
  created_at: string;
}

interface AirtimeConfig {
  active_provider: string;
  customer_discount_percent: number;
  provider_wholesale_discount_percent: number;
  sample_100_charge: number;
  sample_100_cost: number;
  sample_100_margin: number;
  pricing_status: string;
  last_cost_verified_at?: string | null;
  verification_note?: string | null;
}

const fmtNaira = (val: number | string | null | undefined): string => {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (Number.isNaN(n)) return '—';
  return `₦${n.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const fmtDate = (iso: string | null | undefined): string => {
  if (!iso) return 'Not verified';
  const d = new Date(iso.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-NG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

const statusLabel = (s: SafeguardItem['pricing_status']): { text: string; cls: string } => {
  switch (s) {
    case 'loss_blocked':
      return {
        text: 'Loss Blocked',
        cls: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300 border-red-200 dark:border-red-800',
      };
    case 'subsidy_approved':
      return {
        text: 'Subsidy Approved',
        cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      };
    case 'unverified_cost':
      return {
        text: 'Unverified Cost',
        cls: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300 border-orange-200 dark:border-orange-800',
      };
    case 'break_even':
      return {
        text: 'Break-Even',
        cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700',
      };
    case 'profitable':
      return {
        text: 'Profitable',
        cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
      };
    default:
      return {
        text: 'Inactive',
        cls: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400 border-slate-200 dark:border-slate-700',
      };
  }
};

export function PricingSafeguardPanel() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [summary, setSummary] = useState<Record<string, number>>({});
  const [airtime, setAirtime] = useState<AirtimeConfig | null>(null);
  const [items, setItems] = useState<SafeguardItem[]>([]);
  const [exceptions, setExceptions] = useState<SubsidyException[]>([]);
  const [usageLogs, setUsageLogs] = useState<UsageLog[]>([]);

  // Airtime form state
  const [custDisc, setCustDisc] = useState('0.00');
  const [provDisc, setProvDisc] = useState('0.00');
  const [airtimeNote, setAirtimeNote] = useState('');
  const [savingAirtime, setSavingAirtime] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [domainFilter, setDomainFilter] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'catalog' | 'exceptions' | 'usage'>('catalog');

  // Verify / Edit Price Modal
  const [verifyItem, setVerifyItem] = useState<SafeguardItem | null>(null);
  const [vSelling, setVSelling] = useState('');
  const [vProvCost, setVProvCost] = useState('');
  const [vIntCost, setVIntCost] = useState('');
  const [vNote, setVNote] = useState('');
  const [savingVerify, setSavingVerify] = useState(false);

  // Subsidy Exception Modal
  const [excModalOpen, setExcModalOpen] = useState(false);
  const [excDomain, setExcDomain] = useState('telecom_plan');
  const [excKey, setExcKey] = useState('');
  const [excName, setExcName] = useState('');
  const [excPrice, setExcPrice] = useState('');
  const [excDisc, setExcDisc] = useState('');
  const [excMaxLoss, setExcMaxLoss] = useState('');
  const [excReason, setExcReason] = useState('');
  const [excExpires, setExcExpires] = useState('');
  const [savingExc, setSavingExc] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getPricingSafeguardOverview();
      const data = res?.data ?? res;
      setSummary(data.summary || {});
      setAirtime(data.airtime || null);
      if (data.airtime) {
        setCustDisc(String(data.airtime.customer_discount_percent ?? 0));
        setProvDisc(String(data.airtime.provider_wholesale_discount_percent ?? 0));
        setAirtimeNote(String(data.airtime.verification_note ?? ''));
      }
      setItems(data.items || []);
      setExceptions(data.exceptions || []);
      setUsageLogs(data.usage_logs || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load pricing safeguard overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(it => {
      if (statusFilter === 'external_risk' && !it.external_mode_loss_risk) return false;
      if (statusFilter !== 'all' && statusFilter !== 'external_risk' && it.pricing_status !== statusFilter) {
        return false;
      }
      if (domainFilter !== 'all' && it.service_domain !== domainFilter) return false;
      if (!q) return true;
      return (
        it.service_name.toLowerCase().includes(q) ||
        it.service_key.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q) ||
        (it.provider_id || '').toLowerCase().includes(q)
      );
    });
  }, [items, search, statusFilter, domainFilter]);

  const handleSaveAirtime = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAirtime(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateAirtimeSafeguardConfig({
        customer_discount_percent: Number(custDisc),
        provider_wholesale_discount_percent: Number(provDisc),
        evidence_note: airtimeNote.trim() || undefined,
      });
      setNotice('Airtime discount configuration saved. Historical transactions remain unchanged.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Failed to save airtime configuration.');
    } finally {
      setSavingAirtime(false);
    }
  };

  const openVerifyModal = (it: SafeguardItem) => {
    setVerifyItem(it);
    setVSelling(String(it.selling_price ?? ''));
    setVProvCost(it.provider_cost !== null ? String(it.provider_cost) : '');
    setVIntCost(it.internal_fulfilment_cost !== null ? String(it.internal_fulfilment_cost) : '');
    setVNote('');
  };

  const handleVerifySave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyItem) return;
    setSavingVerify(true);
    setError(null);
    setNotice(null);
    try {
      await api.verifyServiceCost({
        service_domain: verifyItem.service_domain,
        service_key: verifyItem.service_key,
        selling_price: vSelling !== '' ? Number(vSelling) : null,
        provider_cost: vProvCost !== '' ? Number(vProvCost) : null,
        internal_fulfilment_cost: vIntCost !== '' ? Number(vIntCost) : null,
        evidence_note: vNote.trim() || 'Verified by administrator',
      });
      setNotice(`Saved pricing verification for ${verifyItem.service_name}. Historical transactions preserved.`);
      setVerifyItem(null);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Unable to verify/update service pricing.');
    } finally {
      setSavingVerify(false);
    }
  };

  const openExceptionForItem = (it?: SafeguardItem) => {
    setExcDomain(it ? it.service_domain : 'airtime');
    setExcKey(it ? it.service_key : 'airtime:*');
    setExcName(it ? it.service_name : 'Airtime VTU Promotional Subsidy');
    setExcPrice(it && it.service_domain !== 'airtime' ? String(it.selling_price) : '');
    setExcDisc(it?.service_domain === 'airtime' ? custDisc : '');
    const estLoss = it && it.expected_margin !== null && it.expected_margin < 0 ? Math.abs(it.expected_margin) : 10;
    setExcMaxLoss(String(estLoss));
    setExcReason('');
    setExcExpires('');
    setExcModalOpen(true);
  };

  const handleCreateException = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingExc(true);
    setError(null);
    setNotice(null);
    try {
      await api.approvePricingException({
        service_domain: excDomain,
        service_key: excKey.trim(),
        service_name: excName.trim() || excKey.trim(),
        approved_selling_price: excPrice !== '' ? Number(excPrice) : null,
        approved_discount_percent: excDisc !== '' ? Number(excDisc) : null,
        max_expected_loss_per_txn: Number(excMaxLoss),
        reason: excReason.trim(),
        expires_at: excExpires ? excExpires : null,
      });
      setNotice('Promotional subsidy exception approved and logged.');
      setExcModalOpen(false);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Unable to approve subsidy exception.');
    } finally {
      setSavingExc(false);
    }
  };

  const handleRevoke = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      await api.revokePricingException(id, 'Revoked via Admin Pricing Safeguard console');
      setNotice('Subsidy exception revoked. Affected service will now enforce standard margin guard.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Failed to revoke exception.');
    }
  };

  const previewMarginPct = Number(provDisc || 0) - Number(custDisc || 0);

  return (
    <div className="space-y-5">
      {/* Header & Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-600" />
            <span>Financial Loss Prevention &amp; Pricing Safeguard</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Pre-debit margin guard blocks confirmed loss-making purchases unless an authorized promotional subsidy exception is active. Provider costs are strictly private to admins.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openExceptionForItem()}
            className="px-3 py-2 rounded-xl text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Approve Subsidy Exception</span>
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/20 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Profitable', val: summary.profitable ?? 0, tone: 'text-emerald-700 dark:text-emerald-400' },
          { label: 'Break-Even', val: summary.break_even ?? 0, tone: 'text-slate-700 dark:text-slate-300' },
          { label: 'Loss Blocked', val: summary.loss_blocked ?? 0, tone: 'text-red-700 dark:text-red-400' },
          { label: 'Subsidy Approved', val: summary.subsidy_approved ?? 0, tone: 'text-amber-700 dark:text-amber-400' },
          { label: 'Unverified Cost', val: summary.unverified_cost ?? 0, tone: 'text-orange-700 dark:text-orange-400' },
          { label: 'External Mode Risk', val: summary.external_mode_loss_risk_count ?? 0, tone: 'text-rose-700 dark:text-rose-400' },
        ].map(card => (
          <div
            key={card.label}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{card.label}</div>
            <div className={`text-xl font-bold mt-1 tabular-nums ${card.tone}`}>{card.val}</div>
          </div>
        ))}
      </div>

      {/* Airtime Discount Governance Card */}
      {airtime && (
        <form
          onSubmit={handleSaveAirtime}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Airtime VTU Discount Guard ({airtime.active_provider.toUpperCase()})
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Customer discount cannot exceed verified provider wholesale discount unless a subsidy exception is approved for <code className="font-mono">airtime:*</code>.
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                statusLabel(airtime.pricing_status as SafeguardItem['pricing_status']).cls
              }`}
            >
              {statusLabel(airtime.pricing_status as SafeguardItem['pricing_status']).text}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Verified Provider Discount (%)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="50"
                value={provDisc}
                onChange={e => setProvDisc(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Customer Discount (%)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="50"
                value={custDisc}
                onChange={e => setCustDisc(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Verification Evidence Note
              </label>
              <input
                type="text"
                value={airtimeNote}
                onChange={e => setAirtimeNote(e.target.value)}
                placeholder="e.g. Verified from live UlamaData wallet debit"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={savingAirtime}
                className="w-full px-4 py-2 rounded-xl text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white disabled:opacity-50"
              >
                {savingAirtime ? 'Saving…' : 'Save Airtime Guard'}
              </button>
            </div>
          </div>

          <div className="text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap gap-4 pt-1 border-t border-slate-100 dark:border-slate-800">
            <span>
              Per ₦500 Airtime: Customer pays{' '}
              <strong>{fmtNaira(500 * (1 - Number(custDisc || 0) / 100))}</strong>
            </span>
            <span>
              Expected provider debit:{' '}
              <strong>{fmtNaira(500 * (1 - Number(provDisc || 0) / 100))}</strong>
            </span>
            <span
              className={
                previewMarginPct < 0
                  ? 'text-red-600 dark:text-red-400 font-semibold'
                  : 'text-emerald-600 dark:text-emerald-400 font-semibold'
              }
            >
              Net Margin: {previewMarginPct >= 0 ? '+' : ''}
              {previewMarginPct.toFixed(2)}% ({fmtNaira(500 * (previewMarginPct / 100))})
            </span>
          </div>
        </form>
      )}

      {/* Sub-view Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { k: 'catalog', label: `Service Pricing Matrix (${items.length})` },
          { k: 'exceptions', label: `Subsidy Exceptions (${exceptions.length})` },
          { k: 'usage', label: `Exception Usage Audit Log (${usageLogs.length})` },
        ].map(t => (
          <button
            key={t.k}
            type="button"
            onClick={() => setViewMode(t.k as any)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
              viewMode === t.k
                ? 'bg-slate-900 dark:bg-blue-700 text-white border-transparent'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* VIEW 1: Unified Pricing Matrix */}
      {viewMode === 'catalog' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search service name, key, network, provider..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            >
              <option value="all">All Statuses</option>
              <option value="loss_blocked">Loss Blocked</option>
              <option value="unverified_cost">Unverified Cost</option>
              <option value="subsidy_approved">Subsidy Approved</option>
              <option value="external_risk">External Mode Loss Risk</option>
              <option value="break_even">Break-Even</option>
              <option value="profitable">Profitable</option>
            </select>
            <select
              value={domainFilter}
              onChange={e => setDomainFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            >
              <option value="all">All Domains</option>
              <option value="airtime">Airtime VTU</option>
              <option value="service_catalogue">NIN / BVN / Identity</option>
              <option value="telecom_plan">Telecom Data Plans</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">Service</th>
                  <th className="px-3 py-2.5">Provider / Mode</th>
                  <th className="px-3 py-2.5 text-right">Selling Price</th>
                  <th className="px-3 py-2.5 text-right">Provider Cost</th>
                  <th className="px-3 py-2.5 text-right">Internal Cost</th>
                  <th className="px-3 py-2.5 text-right">Expected Margin</th>
                  <th className="px-3 py-2.5">Pricing Status</th>
                  <th className="px-3 py-2.5">Cost Verified</th>
                  <th className="px-3 py-2.5">Updated</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredItems.map(it => {
                  const badge = statusLabel(it.pricing_status);
                  return (
                    <tr key={`${it.service_domain}:${it.service_key}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <span>{it.service_name}</span>
                          {it.admin_price_locked && (
                            <span title="admin_price_locked = 1" className="text-slate-400">
                              <Lock className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {it.category} · {it.service_key}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-700 dark:text-slate-200">{it.provider_id || '—'}</div>
                        <div className="text-[10px] text-slate-400">
                          {it.fulfilment_mode === 'internal_manual' ? 'Manual (internal cost)' : 'External (wholesale)'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                        {fmtNaira(it.selling_price)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {fmtNaira(it.provider_cost)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {it.fulfilment_mode === 'internal_manual'
                          ? it.internal_fulfilment_cost && it.internal_fulfilment_cost > 0
                            ? fmtNaira(it.internal_fulfilment_cost)
                            : '₦0.00 (unverified)'
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-semibold">
                        {it.expected_margin === null ? (
                          <span className="text-orange-600 dark:text-orange-400">Pending</span>
                        ) : (
                          <span
                            className={
                              it.expected_margin < 0
                                ? 'text-red-600 dark:text-red-400'
                                : it.expected_margin === 0
                                ? 'text-slate-600 dark:text-slate-300'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }
                          >
                            {it.expected_margin > 0 ? '+' : ''}
                            {fmtNaira(it.expected_margin)}
                          </span>
                        )}
                        {it.external_mode_loss_risk && (
                          <div className="text-[10px] text-rose-600 dark:text-rose-400 flex items-center justify-end gap-0.5 mt-0.5">
                            <AlertTriangle className="w-3 h-3" />
                            <span>Ext: {fmtNaira(it.external_mode_margin)}</span>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-semibold border ${badge.cls}`}>
                          {badge.text}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {fmtDate(it.last_cost_verified_at)}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {fmtDate(it.updated_at)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1.5">
                        {it.service_domain !== 'airtime' && (
                          <button
                            type="button"
                            onClick={() => openVerifyModal(it)}
                            className="px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200"
                          >
                            Verify / Edit
                          </button>
                        )}
                        {(it.pricing_status === 'loss_blocked' || it.external_mode_loss_risk) && (
                          <button
                            type="button"
                            onClick={() => openExceptionForItem(it)}
                            className="px-2 py-1 rounded-md text-[11px] font-semibold bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300"
                          >
                            Subsidy
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!loading && filteredItems.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                      No services match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 2: Approved Promotional Subsidy Exceptions */}
      {viewMode === 'exceptions' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2.5">Service</th>
                <th className="px-3 py-2.5">Approved Floor / Disc</th>
                <th className="px-3 py-2.5 text-right">Max Loss / Txn</th>
                <th className="px-3 py-2.5">Justification Reason</th>
                <th className="px-3 py-2.5">Approved By</th>
                <th className="px-3 py-2.5">Expires</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {exceptions.map(ex => (
                <tr key={ex.id}>
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-slate-900 dark:text-white">{ex.service_name || ex.service_key}</div>
                    <div className="text-[10px] text-slate-400 font-mono">
                      {ex.service_domain}:{ex.service_key}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-slate-700 dark:text-slate-200">
                    {ex.approved_selling_price !== null ? fmtNaira(ex.approved_selling_price) : ''}
                    {ex.approved_discount_percent !== null ? `${Number(ex.approved_discount_percent).toFixed(2)}% max disc` : ''}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-amber-700 dark:text-amber-300">
                    {fmtNaira(ex.max_expected_loss_per_txn)}
                  </td>
                  <td className="px-3 py-2.5 max-w-xs text-slate-600 dark:text-slate-300">{ex.reason}</td>
                  <td className="px-3 py-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                    <div>{ex.approved_by_name || ex.approved_by}</div>
                    <div className="text-[10px] text-slate-400">{fmtDate(ex.approved_at)}</div>
                  </td>
                  <td className="px-3 py-2.5 text-[11px] text-slate-500">{ex.expires_at ? fmtDate(ex.expires_at) : 'No expiry'}</td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                        ex.status === 'active'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {ex.status.toUpperCase()}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {ex.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => void handleRevoke(ex.id)}
                        className="px-2 py-1 rounded text-[11px] font-semibold bg-red-100 hover:bg-red-200 text-red-700 dark:bg-red-900/40 dark:text-red-300"
                      >
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {exceptions.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    No promotional subsidy exceptions recorded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* VIEW 3: Exception Usage Audit Logs */}
      {viewMode === 'usage' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2.5">Txn Reference</th>
                <th className="px-3 py-2.5">Service</th>
                <th className="px-3 py-2.5">Admin ID</th>
                <th className="px-3 py-2.5 text-right">Approved Price</th>
                <th className="px-3 py-2.5 text-right">Expected Cost</th>
                <th className="px-3 py-2.5 text-right">Expected Loss</th>
                <th className="px-3 py-2.5">Reason</th>
                <th className="px-3 py-2.5">Approved At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {usageLogs.map(log => (
                <tr key={log.id}>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-900 dark:text-white">{log.transaction_reference}</td>
                  <td className="px-3 py-2.5">{log.service_name || log.service_key}</td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500">{log.admin_id}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{fmtNaira(log.approved_selling_price)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{fmtNaira(log.expected_cost)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-red-600 dark:text-red-400">
                    -{fmtNaira(log.expected_loss)}
                  </td>
                  <td className="px-3 py-2.5 max-w-xs text-slate-600 dark:text-slate-300">{log.reason}</td>
                  <td className="px-3 py-2.5 text-[11px] text-slate-500">{fmtDate(log.approved_at)}</td>
                </tr>
              ))}
              {usageLogs.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    No subsidized transactions have been executed yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* MODAL: Verify / Update Service Pricing */}
      {verifyItem && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleVerifySave}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-blue-600" />
                <span>Verify / Update Service Cost</span>
              </h4>
              <button type="button" onClick={() => setVerifyItem(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              <strong>{verifyItem.service_name}</strong> ({verifyItem.service_key}). Only affects future orders — historical transactions are preserved.
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1">Selling Price (₦)</label>
                <input
                  type="number"
                  step="0.01"
                  value={vSelling}
                  onChange={e => setVSelling(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Provider Wholesale Cost (₦)</label>
                <input
                  type="number"
                  step="0.01"
                  value={vProvCost}
                  onChange={e => setVProvCost(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>
            {verifyItem.service_domain === 'service_catalogue' && (
              <div>
                <label className="block text-[11px] font-semibold mb-1">Internal Manual Fulfilment Cost (₦)</label>
                <input
                  type="number"
                  step="0.01"
                  value={vIntCost}
                  onChange={e => setVIntCost(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            )}
            <div>
              <label className="block text-[11px] font-semibold mb-1">Verification Evidence / Reason *</label>
              <input
                type="text"
                required
                value={vNote}
                onChange={e => setVNote(e.target.value)}
                placeholder="Source of verified cost (invoice, live debit, tariff)"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVerifyItem(null)}
                className="px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingVerify}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {savingVerify ? 'Saving…' : 'Save Verification'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Approve Promotional Subsidy Exception */}
      {excModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateException}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                <span>Approve Promotional Subsidy Exception</span>
              </h4>
              <button type="button" onClick={() => setExcModalOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1">Domain</label>
                <select
                  value={excDomain}
                  onChange={e => setExcDomain(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                >
                  <option value="airtime">airtime</option>
                  <option value="telecom_plan">telecom_plan</option>
                  <option value="service_catalogue">service_catalogue</option>
                  <option value="cable">cable</option>
                  <option value="exam">exam</option>
                  <option value="airtime_pin">airtime_pin</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Service Key *</label>
                <input
                  type="text"
                  required
                  value={excKey}
                  onChange={e => setExcKey(e.target.value)}
                  placeholder="e.g. plan_ud_222 or airtime:*"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Service Label</label>
              <input
                type="text"
                value={excName}
                onChange={e => setExcName(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold mb-1">Min Price (₦)</label>
                <input
                  type="number"
                  step="0.01"
                  value={excPrice}
                  onChange={e => setExcPrice(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Max Disc (%)</label>
                <input
                  type="number"
                  step="0.01"
                  value={excDisc}
                  onChange={e => setExcDisc(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Max Loss (₦) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={excMaxLoss}
                  onChange={e => setExcMaxLoss(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Expires At (optional)</label>
              <input
                type="datetime-local"
                value={excExpires}
                onChange={e => setExcExpires(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Documented Justification Reason *</label>
              <textarea
                rows={2}
                required
                minLength={8}
                value={excReason}
                onChange={e => setExcReason(e.target.value)}
                placeholder="Explain promotional campaign, approved budget cap, and review date..."
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setExcModalOpen(false)}
                className="px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingExc}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {savingExc ? 'Approving…' : 'Approve Exception'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
