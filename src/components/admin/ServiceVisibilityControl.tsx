/**
 * @file ServiceVisibilityControl.tsx
 * Superadmin-only interface for:
 *  1. Backend-enforced Service & Category Visibility Control (global / group / specific staff account).
 *  2. Provider Revenue Allocation & Express Split Audit Ledger.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Split,
  Trash2,
} from 'lucide-react';
import { api } from '../../lib/api';

interface VisibilityRule {
  id: string;
  scope_type: 'global' | 'group' | 'staff';
  target_user_id?: string | null;
  target_user_name?: string | null;
  target_user_email?: string | null;
  target_user_role?: string | null;
  target_group?: string | null;
  service_domain: string;
  category_key?: string | null;
  service_key?: string | null;
  option_key?: string | null;
  is_enabled: number | boolean;
  reason?: string | null;
  updated_by_id?: string | null;
  updated_by_name?: string | null;
  created_at?: string;
  updated_at?: string;
}

const formatNgn = (v: unknown) =>
  `₦${Number(v || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ServiceVisibilityControl: React.FC = () => {
  const [tab, setTab] = useState<'visibility' | 'allocations'>('visibility');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [rules, setRules] = useState<VisibilityRule[]>([]);
  const [staffUsers, setStaffUsers] = useState<Array<{ id: string; full_name: string; email: string; role: string; status: string }>>([]);
  const [services, setServices] = useState<Array<{ service_key: string; name: string; provider_id: string; selling_price: number; category_code: string; category_name: string }>>([]);
  const [categories, setCategories] = useState<Array<{ code: string; name: string }>>([]);

  // Rule form state
  const [scopeType, setScopeType] = useState<'staff' | 'group' | 'global'>('staff');
  const [targetUserId, setTargetUserId] = useState('');
  const [targetGroup, setTargetGroup] = useState('admin');
  const [serviceDomain, setServiceDomain] = useState('additional_services');
  const [categoryKey, setCategoryKey] = useState('');
  const [serviceKey, setServiceKey] = useState('nin_express_personalization');
  const [isEnabled, setIsEnabled] = useState(false);
  const [reason, setReason] = useState('');

  // Revenue allocations state
  const [allocations, setAllocations] = useState<any[]>([]);
  const [allocSummary, setAllocSummary] = useState<any[]>([]);
  const [loadingAlloc, setLoadingAlloc] = useState(false);

  const loadVisibility = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rulesRes, optsRes] = await Promise.all([
        api.getServiceVisibilityRules(),
        api.getServiceVisibilityOptions(),
      ]);
      setRules(rulesRes.rules || []);
      setStaffUsers(optsRes.staff_users || []);
      setServices(optsRes.services || []);
      setCategories(optsRes.categories || []);
      if (!targetUserId && optsRes.staff_users?.length) {
        const firstNonSuper = optsRes.staff_users.find(u => u.role.toLowerCase() !== 'superadmin');
        if (firstNonSuper) setTargetUserId(firstNonSuper.id);
      }
    } catch (e: any) {
      setError(e?.message || 'Unable to load service visibility settings.');
    } finally {
      setLoading(false);
    }
  }, [targetUserId]);

  const loadAllocations = useCallback(async () => {
    setLoadingAlloc(true);
    setError(null);
    try {
      const res = await api.getRevenueAllocations({ limit: 100 });
      setAllocations(res.allocations || []);
      setAllocSummary(res.summary || []);
    } catch (e: any) {
      setError(e?.message || 'Unable to load revenue allocations.');
    } finally {
      setLoadingAlloc(false);
    }
  }, []);

  useEffect(() => {
    void loadVisibility();
  }, []);

  useEffect(() => {
    if (tab === 'allocations') {
      void loadAllocations();
    }
  }, [tab, loadAllocations]);

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await api.upsertServiceVisibilityRule({
        scope_type: scopeType,
        target_user_id: scopeType === 'staff' ? targetUserId : null,
        target_group: scopeType === 'group' ? targetGroup : null,
        service_domain: serviceDomain,
        category_key: categoryKey.trim() || null,
        service_key: serviceKey.trim() || null,
        is_enabled: isEnabled,
        reason: reason.trim() || undefined,
      });
      setSuccess('Visibility rule saved and enforced on backend APIs.');
      setReason('');
      await loadVisibility();
    } catch (err: any) {
      setError(err?.message || 'Failed to save visibility rule.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRule = async (rule: VisibilityRule) => {
    setError(null);
    setSuccess(null);
    try {
      const nextEnabled = !Boolean(Number(rule.is_enabled));
      await api.upsertServiceVisibilityRule({
        id: rule.id,
        scope_type: rule.scope_type,
        target_user_id: rule.target_user_id,
        target_group: rule.target_group,
        service_domain: rule.service_domain,
        category_key: rule.category_key,
        service_key: rule.service_key,
        option_key: rule.option_key,
        is_enabled: nextEnabled,
        reason: rule.reason || undefined,
      });
      setSuccess(`Rule ${nextEnabled ? 'enabled' : 'disabled'}.`);
      await loadVisibility();
    } catch (err: any) {
      setError(err?.message || 'Failed to update rule.');
    }
  };

  const handleDeleteRule = async (id: string) => {
    setError(null);
    setSuccess(null);
    try {
      await api.deleteServiceVisibilityRule(id);
      setSuccess('Visibility rule deleted.');
      await loadVisibility();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete rule.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-blue-600" />
            <span>Service Access Control & Revenue Splits</span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Control which services, categories, or options are enabled per staff account, role group, or globally. Staff rules never affect customer access.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('visibility')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition ${
              tab === 'visibility'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            Visibility Rules ({rules.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('allocations')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              tab === 'allocations'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Split className="w-3.5 h-3.5" />
            <span>Revenue Splits</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{success}</span>
        </div>
      )}

      {tab === 'visibility' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Create / Update Rule Form */}
          <form
            onSubmit={e => void handleSaveRule(e)}
            className="lg:col-span-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-sm"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Plus className="w-4 h-4 text-blue-600" />
              <span>Add / Update Visibility Rule</span>
            </h3>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Scope</label>
                <select
                  value={scopeType}
                  onChange={e => setScopeType(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="staff">Specific Staff Account (never affects customers)</option>
                  <option value="group">Role Group</option>
                  <option value="global">Global (all non-superadmin users)</option>
                </select>
              </div>

              {scopeType === 'staff' && (
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Staff Account</label>
                  <select
                    value={targetUserId}
                    onChange={e => setTargetUserId(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="">Select staff account...</option>
                    {staffUsers
                      .filter(u => u.role.toLowerCase() !== 'superadmin')
                      .map(u => (
                        <option key={u.id} value={u.id}>
                          {u.full_name || u.email} ({u.role} · {u.status})
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {scopeType === 'group' && (
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Role Group</label>
                  <select
                    value={targetGroup}
                    onChange={e => setTargetGroup(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="admin">Admin</option>
                    <option value="manager">Manager</option>
                    <option value="staff">Staff</option>
                    <option value="customer">Customer</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Domain</label>
                <select
                  value={serviceDomain}
                  onChange={e => setServiceDomain(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="additional_services">Additional Services & Personalisation</option>
                  <option value="verification">Verification</option>
                  <option value="modification">Modifications</option>
                  <option value="enrolment">Enrolments</option>
                  <option value="telecom">Telecom</option>
                  <option value="*">All Domains (*)</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Category (Optional)</label>
                <select
                  value={categoryKey}
                  onChange={e => setCategoryKey(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="">All Categories</option>
                  {categories.map(c => (
                    <option key={c.code} value={c.code}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Specific Service (Optional)</label>
                <select
                  value={serviceKey}
                  onChange={e => {
                    const nextKey = e.target.value;
                    setServiceKey(nextKey);
                    if (nextKey) {
                      const matched = services.find(s => s.service_key === nextKey);
                      if (matched) {
                        const cc = (matched.category_code || '').toLowerCase();
                        if (cc === 'nin_verification' || cc === 'bvn_verification') setServiceDomain('verification');
                        else if (cc === 'nin_modification' || cc === 'bvn_modification') setServiceDomain('modification');
                        else if (cc === 'enrolment') setServiceDomain('enrolment');
                        else if (cc === 'telecom') setServiceDomain('telecom');
                        else setServiceDomain('additional_services');
                        setCategoryKey('');
                      }
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="">Entire Domain / Category</option>
                  {services.map(s => (
                    <option key={s.service_key} value={s.service_key}>
                      {s.name} ({s.service_key})
                    </option>
                  ))}
                </select>
                {serviceKey && categoryKey && (
                  <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-1">
                    Specific service rules match directly by service key regardless of category alias.
                  </p>
                )}
              </div>

              <div className="space-y-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="font-bold text-slate-900 dark:text-white">Action to Save</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={!isEnabled}
                    onClick={() => setIsEnabled(false)}
                    className={`px-3 py-2 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 border transition ${
                      !isEnabled
                        ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-rose-400'
                    }`}
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>Disable / Block</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={isEnabled}
                    onClick={() => setIsEnabled(true)}
                    className={`px-3 py-2 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 border transition ${
                      isEnabled
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-emerald-400'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Enable / Allow</span>
                  </button>
                </div>
                <div
                  className={`text-[11px] rounded-lg px-2.5 py-2 border ${
                    !isEnabled
                      ? 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
                      : 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {!isEnabled ? 'BLOCKING: ' : 'ALLOWING: '}
                  <strong>{serviceKey || categoryKey || serviceDomain}</strong> for{' '}
                  <strong>
                    {scopeType === 'staff'
                      ? staffUsers.find(u => u.id === targetUserId)?.full_name || 'selected staff account'
                      : scopeType === 'group'
                      ? `${targetGroup} group`
                      : 'all non-superadmin users'}
                  </strong>
                  . {!isEnabled ? 'Hidden from menus, cards, dropdowns, and prices; blocked with HTTP 403 on all API routes.' : 'Visible and executable with existing prices and provider routing intact.'}
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Reason / Audit Note</label>
                <input
                  type="text"
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  placeholder="e.g. Restrict Express Personalisation for this staff account"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className={`w-full py-2.5 rounded-xl disabled:opacity-60 text-white font-bold text-xs flex items-center justify-center gap-2 transition ${
                  !isEnabled ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{!isEnabled ? 'Save & Block Access (HTTP 403)' : 'Save & Restore Access'}</span>
              </button>
            </div>
          </form>

          {/* Active Rules Table */}
          <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Active Rules ({rules.length})</h3>
              <button
                type="button"
                onClick={() => void loadVisibility()}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Refresh rules"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {loading ? (
              <div className="py-10 flex items-center justify-center text-xs text-slate-500 gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading visibility rules...</span>
              </div>
            ) : rules.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No visibility restrictions configured yet. All active services follow default role permissions.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 pr-3">Target</th>
                      <th className="py-2 pr-3">Service / Scope</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Updated By</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {rules.map(r => {
                      const enabled = Boolean(Number(r.is_enabled));
                      return (
                        <tr key={r.id}>
                          <td className="py-2.5 pr-3 align-top">
                            <div className="font-bold uppercase text-[10px] text-slate-500">{r.scope_type}</div>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {r.scope_type === 'staff'
                                ? r.target_user_name || r.target_user_email || r.target_user_id
                                : r.scope_type === 'group'
                                ? r.target_group
                                : 'All Users'}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 align-top">
                            <div className="font-mono text-[11px] text-slate-800 dark:text-slate-200">
                              {r.service_key || r.category_key || r.service_domain}
                            </div>
                            {r.reason && <div className="text-[11px] text-slate-500 mt-0.5">{r.reason}</div>}
                          </td>
                          <td className="py-2.5 pr-3 align-top">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                enabled
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300'
                                  : 'bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-500/15 dark:text-rose-300'
                              }`}
                            >
                              {enabled ? 'Allowed' : 'Blocked (403)'}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 align-top text-[11px] text-slate-500">
                            <div>{r.updated_by_name || r.updated_by_id || '—'}</div>
                            <div>{r.updated_at ? new Date(r.updated_at).toLocaleString('en-NG') : ''}</div>
                          </td>
                          <td className="py-2.5 text-right align-top whitespace-nowrap space-x-1">
                            <button
                              type="button"
                              onClick={() => void handleToggleRule(r)}
                              className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
                                enabled
                                  ? 'bg-rose-50 text-rose-700 hover:bg-rose-100 dark:bg-rose-500/15 dark:text-rose-300'
                                  : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300'
                              }`}
                            >
                              {enabled ? 'Disable Access' : 'Restore Access'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteRule(r.id)}
                              className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                              title="Delete rule"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Summary cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {allocSummary.length === 0 ? (
              <div className="sm:col-span-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500">
                No revenue split entries recorded yet. New Express Personalization orders will automatically split across TheGreenDome (₦295), 2SureVerify (₦85), and HAMBAK Margin (₦120 customer / ₦0 admin ops).
              </div>
            ) : (
              allocSummary.map((s, idx) => (
                <div
                  key={`${s.provider_id}_${s.allocation_role}_${s.status}_${idx}`}
                  className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1 shadow-sm"
                >
                  <div className="text-[11px] uppercase font-bold text-slate-500">
                    {s.provider_id} &middot; {s.allocation_role.replace(/_/g, ' ')}
                  </div>
                  <div className="text-lg font-extrabold font-mono text-slate-900 dark:text-white">
                    {formatNgn(s.total_amount)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {s.entry_count} entry(ies) &middot; {s.status}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm overflow-x-auto">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Allocation Ledger</h3>
              <button
                type="button"
                onClick={() => void loadAllocations()}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`w-4 h-4 ${loadingAlloc ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 pr-3">Order Ref</th>
                  <th className="py-2 pr-3">Context</th>
                  <th className="py-2 pr-3">Provider / Role</th>
                  <th className="py-2 pr-3">Provider Ref</th>
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {allocations.map(a => (
                  <tr key={a.id}>
                    <td className="py-2 pr-3 font-mono text-[11px]">{a.request_number || a.order_id}</td>
                    <td className="py-2 pr-3 text-[11px]">{a.execution_context}</td>
                    <td className="py-2 pr-3">
                      <span className="font-semibold">{a.provider_id}</span>{' '}
                      <span className="text-slate-500">({String(a.allocation_role || '').replace(/_/g, ' ')})</span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-500">{a.provider_reference || '—'}</td>
                    <td className="py-2 pr-3 text-right font-mono font-bold">{formatNgn(a.amount)}</td>
                    <td className="py-2 text-[11px] uppercase font-semibold">{a.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export { ServiceVisibilityControl };
export default ServiceVisibilityControl;
