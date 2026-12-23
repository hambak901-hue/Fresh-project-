/**
 * @file NecoCatalogAdminSection.tsx
 * Admin Management Console for NECO NCEE Catalog & Pricing Configuration:
 *  - Examination Sessions (dates, configurable official NECO fee, individual & bulk prices, internal cost, SLA, status)
 *  - Federal Unity Colleges (geopolitical zone, state, gender policy, active toggle)
 *  - Examination Centres (per-session centres, state, LGA, max capacity >= committed count, portal status)
 *
 * Strictly backed by RBAC permission `services` on `/api/admin/neco/{sessions,unity-colleges,exam-centres}`.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CalendarClock,
  CheckCircle2,
  Edit3,
  GraduationCap,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  NECO_GEOPOLITICAL_ZONES,
  NIGERIA_STATES,
  getLgasForState,
  normalizeNigeriaState,
} from '../../data/nigeriaGeoData';
import type {
  NecoAdminExamCentrePayload,
  NecoAdminSessionPayload,
  NecoAdminSessionRecord,
  NecoAdminUnityCollegePayload,
  NecoExamCentreItem,
  NecoGeopoliticalZone,
  NecoUnityCollegeItem,
} from '../../types';

type CatalogTab = 'sessions' | 'unity_colleges' | 'exam_centres';
const CATALOG_PAGE_SIZE = 25;

const fmtNaira = (val: number | undefined | null): string =>
  val === null || val === undefined
    ? '—'
    : `₦${Number(val).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const toDateInputValue = (val?: string | null): string => {
  if (!val) return '';
  const trimmed = String(val).trim();
  const m = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : trimmed;
};

const sessionStatusCls = (status: string): string => {
  switch ((status || '').toLowerCase()) {
    case 'open':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300';
    case 'late_open':
      return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300';
    case 'closed':
    case 'archived':
      return 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
};

const portalStatusCls = (status: string): string => {
  switch ((status || '').toLowerCase()) {
    case 'open':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300';
    case 'nearly_full':
      return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300';
    case 'full_locked':
    case 'inactive':
      return 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
};

export const NecoCatalogAdminSection: React.FC = () => {
  const [activeTab, setActiveTab] = useState<CatalogTab>('sessions');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Loaded datasets
  const [sessions, setSessions] = useState<NecoAdminSessionRecord[]>([]);
  const [colleges, setColleges] = useState<NecoUnityCollegeItem[]>([]);
  const [centres, setCentres] = useState<NecoExamCentreItem[]>([]);

  // Filters & Pagination
  const [collegeSearch, setCollegeSearch] = useState('');
  const [collegeZoneFilter, setCollegeZoneFilter] = useState<string>('ALL');
  const [collegePage, setCollegePage] = useState(1);

  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [centreSearch, setCentreSearch] = useState('');
  const [centreStateFilter, setCentreStateFilter] = useState<string>('ALL');
  const [centrePage, setCentrePage] = useState(1);

  // Modals
  const [sessionForm, setSessionForm] = useState<{
    id?: string;
    session_code: string;
    exam_year: string;
    title: string;
    age_cutoff_date: string;
    registration_opens_at: string;
    registration_closes_at: string;
    late_registration_closes_at: string;
    exam_date: string;
    official_neco_fee: string;
    individual_selling_price: string;
    bulk_selling_price_per_candidate: string;
    internal_fulfilment_cost_per_candidate: string;
    sla_hours: string;
    status: string;
  } | null>(null);

  const [collegeForm, setCollegeForm] = useState<{
    id?: string;
    college_code: string;
    name: string;
    geopolitical_zone: NecoGeopoliticalZone;
    state: string;
    gender_policy: 'coed' | 'boys' | 'girls';
    is_active: boolean;
  } | null>(null);

  const [centreForm, setCentreForm] = useState<{
    isEdit: boolean;
    committedCount: number;
    session_id: string;
    centre_code: string;
    centre_name: string;
    country: string;
    state: string;
    lga: string;
    max_capacity: string;
    portal_status: 'open' | 'nearly_full' | 'full_locked' | 'inactive';
    is_active: boolean;
  } | null>(null);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 6000);
  }, []);

  const loadAllCatalogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sessRes, colRes, ctrRes] = await Promise.all([
        api.adminListNecoSessions(),
        api.adminListNecoUnityColleges(),
        api.adminListNecoExamCentres(),
      ]);
      const loadedSessions = sessRes.sessions || [];
      setSessions(loadedSessions);
      setColleges(colRes.unity_colleges || []);
      setCentres(ctrRes.exam_centres || []);
      setSelectedSessionId((prev) => {
        if (prev && loadedSessions.some((s) => s.id === prev)) return prev;
        const openSess = loadedSessions.find((s) => s.status === 'open' || s.status === 'late_open');
        return openSess?.id || loadedSessions[0]?.id || '';
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load NECO NCEE catalog settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAllCatalogs();
  }, [loadAllCatalogs]);

  // Filtered Unity Colleges + Pagination
  const filteredColleges = useMemo(() => {
    const q = collegeSearch.trim().toLowerCase();
    return colleges.filter((c) => {
      if (collegeZoneFilter !== 'ALL' && c.geopolitical_zone !== collegeZoneFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.state.toLowerCase().includes(q) ||
        (c.college_code || '').toLowerCase().includes(q)
      );
    });
  }, [colleges, collegeZoneFilter, collegeSearch]);

  const totalCollegePages = Math.max(1, Math.ceil(filteredColleges.length / CATALOG_PAGE_SIZE));
  const safeCollegePage = Math.min(totalCollegePages, Math.max(1, collegePage));
  const pagedColleges = useMemo(
    () => filteredColleges.slice((safeCollegePage - 1) * CATALOG_PAGE_SIZE, safeCollegePage * CATALOG_PAGE_SIZE),
    [filteredColleges, safeCollegePage]
  );

  // Filtered Exam Centres + Pagination
  const sessionCentres = useMemo(() => {
    if (!selectedSessionId) return centres;
    return centres.filter((c) => c.session_id === selectedSessionId);
  }, [centres, selectedSessionId]);

  const availableCentreStates = useMemo(() => {
    const set = new Set<string>();
    sessionCentres.forEach((c) => {
      if (c.state) set.add(c.state);
    });
    return Array.from(set).sort();
  }, [sessionCentres]);

  const filteredCentres = useMemo(() => {
    const q = centreSearch.trim().toLowerCase();
    return sessionCentres.filter((c) => {
      if (centreStateFilter !== 'ALL' && c.state !== centreStateFilter) return false;
      if (!q) return true;
      return (
        c.centre_name.toLowerCase().includes(q) ||
        c.centre_code.toLowerCase().includes(q) ||
        c.state.toLowerCase().includes(q) ||
        c.lga.toLowerCase().includes(q)
      );
    });
  }, [sessionCentres, centreStateFilter, centreSearch]);

  const totalCentrePages = Math.max(1, Math.ceil(filteredCentres.length / CATALOG_PAGE_SIZE));
  const safeCentrePage = Math.min(totalCentrePages, Math.max(1, centrePage));
  const pagedCentres = useMemo(
    () => filteredCentres.slice((safeCentrePage - 1) * CATALOG_PAGE_SIZE, safeCentrePage * CATALOG_PAGE_SIZE),
    [filteredCentres, safeCentrePage]
  );

  // Handlers
  const handleSaveSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionForm) return;
    setSaving(true);
    try {
      const payload: NecoAdminSessionPayload = {
        id: sessionForm.id,
        session_code: sessionForm.session_code.trim().toUpperCase(),
        exam_year: Number(sessionForm.exam_year),
        title: sessionForm.title.trim(),
        age_cutoff_date: sessionForm.age_cutoff_date.trim() || null,
        registration_opens_at: sessionForm.registration_opens_at.trim() || null,
        registration_closes_at: sessionForm.registration_closes_at.trim() || null,
        late_registration_closes_at: sessionForm.late_registration_closes_at.trim() || null,
        exam_date: sessionForm.exam_date.trim() || null,
        official_neco_fee: sessionForm.official_neco_fee.trim() !== '' ? Number(sessionForm.official_neco_fee) : null,
        individual_selling_price:
          sessionForm.individual_selling_price.trim() !== '' ? Number(sessionForm.individual_selling_price) : null,
        bulk_selling_price_per_candidate:
          sessionForm.bulk_selling_price_per_candidate.trim() !== ''
            ? Number(sessionForm.bulk_selling_price_per_candidate)
            : null,
        internal_fulfilment_cost_per_candidate:
          sessionForm.internal_fulfilment_cost_per_candidate.trim() !== ''
            ? Number(sessionForm.internal_fulfilment_cost_per_candidate)
            : 0,
        sla_hours: sessionForm.sla_hours.trim() !== '' ? Number(sessionForm.sla_hours) : 48,
        status: sessionForm.status,
      };
      const res = await api.adminSaveNecoSession(payload, sessionForm.id);
      setSessions((prev) => {
        const exists = prev.some((s) => s.id === res.session.id);
        return exists
          ? prev.map((s) => (s.id === res.session.id ? res.session : s))
          : [res.session, ...prev];
      });
      setSessionForm(null);
      showToast('success', res.message || 'Examination session saved.');
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Failed to save examination session.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCollege = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collegeForm) return;
    setSaving(true);
    try {
      const payload: NecoAdminUnityCollegePayload = {
        id: collegeForm.id,
        college_code: collegeForm.college_code.trim() || undefined,
        name: collegeForm.name.trim(),
        geopolitical_zone: collegeForm.geopolitical_zone,
        state: normalizeNigeriaState(collegeForm.state),
        gender_policy: collegeForm.gender_policy,
        is_active: collegeForm.is_active,
      };
      const res = await api.adminSaveNecoUnityCollege(payload);
      setColleges((prev) => {
        const exists = prev.some((c) => c.id === res.unity_college.id);
        return exists
          ? prev.map((c) => (c.id === res.unity_college.id ? res.unity_college : c))
          : [res.unity_college, ...prev];
      });
      setCollegeForm(null);
      showToast('success', res.message || 'Federal Unity College saved.');
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Failed to save Federal Unity College.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCentre = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!centreForm) return;
    const capVal = centreForm.max_capacity.trim() !== '' ? Number(centreForm.max_capacity) : null;
    if (capVal !== null && capVal < centreForm.committedCount) {
      showToast(
        'error',
        `Max capacity (${capVal}) cannot be less than already committed slots (${centreForm.committedCount}).`
      );
      return;
    }
    setSaving(true);
    try {
      const payload: NecoAdminExamCentrePayload = {
        session_id: centreForm.session_id,
        centre_code: centreForm.centre_code.trim().toUpperCase(),
        centre_name: centreForm.centre_name.trim(),
        country: centreForm.country.trim() || 'Nigeria',
        state: normalizeNigeriaState(centreForm.state),
        lga: centreForm.lga.trim(),
        max_capacity: capVal,
        portal_status: centreForm.portal_status,
        is_active: centreForm.is_active,
      };
      const res = await api.adminSaveNecoExamCentre(payload);
      setCentres((prev) => {
        const exists = prev.some((c) => c.id === res.exam_centre.id);
        return exists
          ? prev.map((c) => (c.id === res.exam_centre.id ? res.exam_centre : c))
          : [res.exam_centre, ...prev];
      });
      setCentreForm(null);
      showToast('success', res.message || 'Examination centre saved.');
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Failed to save examination centre.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            <GraduationCap className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            NECO NCEE Catalog, Sessions &amp; Pricing Setup
          </h1>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            Configure authentic NECO examination sessions, customer prices, internal fulfilment cost, Federal Unity Colleges, and exam centre slot limits.
          </p>
        </div>
        <button
          type="button"
          onClick={loadAllCatalogs}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Catalog
        </button>
      </div>

      <div className="px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-slate-700 dark:text-slate-300">
          <span className="font-bold text-slate-900 dark:text-white">Fulfilment Route:</span>
          <span>HAMBAK MANUAL Internal Desk (<span className="font-mono text-[11px]">internal_manual</span>) &middot; NECO Portal + Remita RRR Quota Processing</span>
        </div>
        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
          Net Margin = Customer Fee &minus; Official NECO Portal Fee &minus; Internal Handling Cost
        </span>
      </div>

      {toast && (
        <div
          className={`flex items-center justify-between gap-2 rounded-lg border px-4 py-2.5 text-xs font-medium ${
            toast.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'success' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
            <span>{toast.text}</span>
          </div>
          <button type="button" onClick={() => setToast(null)} className="opacity-70 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-1">
          {[
            { key: 'sessions', label: `Examination Sessions (${sessions.length})`, icon: CalendarClock },
            { key: 'unity_colleges', label: `Federal Unity Colleges (${colleges.length})`, icon: Building2 },
            { key: 'exam_centres', label: `Exam Centres (${sessionCentres.length})`, icon: MapPin },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key as CatalogTab)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300'
                    : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="pb-2">
          {activeTab === 'sessions' && (
            <button
              type="button"
              onClick={() =>
                setSessionForm({
                  session_code: `NCEE_${new Date().getFullYear()}`,
                  exam_year: String(new Date().getFullYear()),
                  title: `NECO National Common Entrance Examination ${new Date().getFullYear()}`,
                  age_cutoff_date: '',
                  registration_opens_at: '',
                  registration_closes_at: '',
                  late_registration_closes_at: '',
                  exam_date: '',
                  official_neco_fee: '',
                  individual_selling_price: '',
                  bulk_selling_price_per_candidate: '',
                  internal_fulfilment_cost_per_candidate: '0',
                  sla_hours: '48',
                  status: 'draft',
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              New Session
            </button>
          )}
          {activeTab === 'unity_colleges' && (
            <button
              type="button"
              onClick={() =>
                setCollegeForm({
                  college_code: '',
                  name: '',
                  geopolitical_zone: 'NC',
                  state: 'FCT',
                  gender_policy: 'coed',
                  is_active: true,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Unity College
            </button>
          )}
          {activeTab === 'exam_centres' && (
            <button
              type="button"
              disabled={sessions.length === 0}
              onClick={() =>
                setCentreForm({
                  isEdit: false,
                  committedCount: 0,
                  session_id: selectedSessionId || sessions[0]?.id || '',
                  centre_code: '',
                  centre_name: '',
                  country: 'Nigeria',
                  state: 'FCT',
                  lga: getLgasForState('FCT')[0] || '',
                  max_capacity: '250',
                  portal_status: 'open',
                  is_active: true,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Exam Centre
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: EXAMINATION SESSIONS */}
      {activeTab === 'sessions' && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-3">Code / Year</th>
                  <th className="px-4 py-3">Session Title &amp; Exam Date</th>
                  <th className="px-4 py-3">Official Fee</th>
                  <th className="px-4 py-3">Individual Price</th>
                  <th className="px-4 py-3">Bulk Price</th>
                  <th className="px-4 py-3">Internal Cost</th>
                  <th className="px-4 py-3">SLA</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading && sessions.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                      Loading examination sessions...
                    </td>
                  </tr>
                ) : sessions.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                      No NECO NCEE examination sessions configured yet.
                    </td>
                  </tr>
                ) : (
                  sessions.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-slate-900 dark:text-white">{s.session_code}</div>
                        <div className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">{s.exam_year}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-white">{s.title}</div>
                        <div className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          Exam Date: {toDateInputValue(s.exam_date) || '—'} · Closes: {toDateInputValue(s.registration_closes_at) || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-700 dark:text-slate-300">
                        {fmtNaira(s.official_neco_fee)}
                      </td>
                      <td className="px-4 py-3 font-semibold tabular-nums text-slate-900 dark:text-white">
                        {fmtNaira(s.individual_selling_price)}
                      </td>
                      <td className="px-4 py-3 font-semibold tabular-nums text-slate-900 dark:text-white">
                        {fmtNaira(s.bulk_selling_price_per_candidate)}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-amber-700 dark:text-amber-300">
                        {fmtNaira(s.internal_fulfilment_cost_per_candidate ?? 0)}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-600 dark:text-slate-400">
                        {s.sla_hours ?? 48}h
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase ${sessionStatusCls(s.status)}`}>
                          {s.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setSessionForm({
                              id: s.id,
                              session_code: s.session_code,
                              exam_year: String(s.exam_year),
                              title: s.title,
                              age_cutoff_date: toDateInputValue(s.age_cutoff_date),
                              registration_opens_at: toDateInputValue(s.registration_opens_at),
                              registration_closes_at: toDateInputValue(s.registration_closes_at),
                              late_registration_closes_at: toDateInputValue(s.late_registration_closes_at),
                              exam_date: toDateInputValue(s.exam_date),
                              official_neco_fee:
                                s.official_neco_fee !== null && s.official_neco_fee !== undefined
                                  ? String(s.official_neco_fee)
                                  : '',
                              individual_selling_price:
                                s.individual_selling_price !== null && s.individual_selling_price !== undefined
                                  ? String(s.individual_selling_price)
                                  : '',
                              bulk_selling_price_per_candidate:
                                s.bulk_selling_price_per_candidate !== null &&
                                s.bulk_selling_price_per_candidate !== undefined
                                  ? String(s.bulk_selling_price_per_candidate)
                                  : '',
                              internal_fulfilment_cost_per_candidate:
                                s.internal_fulfilment_cost_per_candidate !== null &&
                                s.internal_fulfilment_cost_per_candidate !== undefined
                                  ? String(s.internal_fulfilment_cost_per_candidate)
                                  : '0',
                              sla_hours: String(s.sla_hours ?? 48),
                              status: s.status || 'draft',
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                        >
                          <Edit3 className="h-3 w-3" />
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: FEDERAL UNITY COLLEGES */}
      {activeTab === 'unity_colleges' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={collegeSearch}
                onChange={(e) => {
                  setCollegeSearch(e.target.value);
                  setCollegePage(1);
                }}
                placeholder="Search school name, state, or code..."
                className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <select
              value={collegeZoneFilter}
              onChange={(e) => {
                setCollegeZoneFilter(e.target.value);
                setCollegePage(1);
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="ALL">All 6 Geopolitical Zones</option>
              {NECO_GEOPOLITICAL_ZONES.map((z) => (
                <option key={z.code} value={z.code}>
                  {z.code} — {z.name}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Federal Unity College Name</th>
                    <th className="px-4 py-3">Zone</th>
                    <th className="px-4 py-3">State</th>
                    <th className="px-4 py-3">Gender Policy</th>
                    <th className="px-4 py-3">Active</th>
                    <th className="px-4 py-3 text-right">Edit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedColleges.map((c) => {
                    const active = Boolean(Number(c.is_active));
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400">
                          {c.college_code || '—'}
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">{c.name}</td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-indigo-700 dark:text-indigo-300">
                          {c.geopolitical_zone}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">{c.state}</td>
                        <td className="px-4 py-2.5 uppercase text-slate-600 dark:text-slate-400">
                          {c.gender_policy || 'coed'}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                              active
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300'
                                : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                            }`}
                          >
                            {active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setCollegeForm({
                                id: c.id,
                                college_code: c.college_code || '',
                                name: c.name,
                                geopolitical_zone: c.geopolitical_zone,
                                state: normalizeNigeriaState(c.state),
                                gender_policy:
                                  c.gender_policy === 'boys' || c.gender_policy === 'girls' ? c.gender_policy : 'coed',
                                is_active: active,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                          >
                            <Edit3 className="h-3 w-3" />
                            Edit
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredColleges.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                        No Unity Colleges match your search filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {filteredColleges.length > CATALOG_PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
                <span className="tabular-nums">
                  Showing {(safeCollegePage - 1) * CATALOG_PAGE_SIZE + 1}–
                  {Math.min(safeCollegePage * CATALOG_PAGE_SIZE, filteredColleges.length)} of {filteredColleges.length} colleges
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeCollegePage <= 1}
                    onClick={() => setCollegePage((p) => Math.max(1, p - 1))}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
                  >
                    Prev
                  </button>
                  <span className="px-2 font-semibold tabular-nums">
                    Page {safeCollegePage} / {totalCollegePages}
                  </span>
                  <button
                    type="button"
                    disabled={safeCollegePage >= totalCollegePages}
                    onClick={() => setCollegePage((p) => Math.min(totalCollegePages, p + 1))}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: EXAMINATION CENTRES */}
      {activeTab === 'exam_centres' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-white p-3 md:grid-cols-4 dark:border-slate-800 dark:bg-slate-900">
            <select
              value={selectedSessionId}
              onChange={(e) => {
                setSelectedSessionId(e.target.value);
                setCentreStateFilter('ALL');
                setCentrePage(1);
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="">All Sessions</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.session_code} ({s.exam_year}) — {s.status}
                </option>
              ))}
            </select>
            <div className="relative md:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={centreSearch}
                onChange={(e) => {
                  setCentreSearch(e.target.value);
                  setCentrePage(1);
                }}
                placeholder="Search centre code, name, state, or LGA..."
                className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <select
              value={centreStateFilter}
              onChange={(e) => {
                setCentreStateFilter(e.target.value);
                setCentrePage(1);
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="ALL">All States ({availableCentreStates.length})</option>
              {availableCentreStates.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-3">Centre Code</th>
                    <th className="px-4 py-3">Examination Centre Name</th>
                    <th className="px-4 py-3">Location</th>
                    <th className="px-4 py-3">Committed / Max Capacity</th>
                    <th className="px-4 py-3">Portal Status</th>
                    <th className="px-4 py-3 text-right">Edit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedCentres.map((c) => {
                    const committed = Number(c.hambak_committed_count ?? 0);
                    const cap = c.max_capacity !== null && c.max_capacity !== undefined ? Number(c.max_capacity) : null;
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 font-mono font-bold text-slate-900 dark:text-white">
                          {c.centre_code}
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">{c.centre_name}</td>
                        <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                          {c.state} · {c.lga}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {committed} / {cap !== null ? cap : 'Unlimited'}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase ${portalStatusCls(c.portal_status)}`}>
                              {c.portal_status.replace(/_/g, ' ')}
                            </span>
                            {!Number(c.is_active) && (
                              <span className="rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                                Disabled
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setCentreForm({
                                isEdit: true,
                                committedCount: committed,
                                session_id: c.session_id,
                                centre_code: c.centre_code,
                                centre_name: c.centre_name,
                                country: c.country || 'Nigeria',
                                state: normalizeNigeriaState(c.state),
                                lga: c.lga,
                                max_capacity: cap !== null ? String(cap) : '',
                                portal_status:
                                  c.portal_status === 'nearly_full' ||
                                  c.portal_status === 'full_locked' ||
                                  c.portal_status === 'inactive'
                                    ? c.portal_status
                                    : 'open',
                                is_active: Boolean(Number(c.is_active)),
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                          >
                            <Edit3 className="h-3 w-3" />
                            Edit
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredCentres.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                        No examination centres match the selected session and filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {filteredCentres.length > CATALOG_PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
                <span className="tabular-nums">
                  Showing {(safeCentrePage - 1) * CATALOG_PAGE_SIZE + 1}–
                  {Math.min(safeCentrePage * CATALOG_PAGE_SIZE, filteredCentres.length)} of {filteredCentres.length} centres
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeCentrePage <= 1}
                    onClick={() => setCentrePage((p) => Math.max(1, p - 1))}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
                  >
                    Prev
                  </button>
                  <span className="px-2 font-semibold tabular-nums">
                    Page {safeCentrePage} / {totalCentrePages}
                  </span>
                  <button
                    type="button"
                    disabled={safeCentrePage >= totalCentrePages}
                    onClick={() => setCentrePage((p) => Math.min(totalCentrePages, p + 1))}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: SAVE EXAMINATION SESSION */}
      {sessionForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveSession}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="flex items-start justify-between">
              <div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white">
                  {sessionForm.id ? 'Update Examination Session' : 'Create NECO NCEE Session'}
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Prices configured here determine server-authoritative wallet quotes for individual and bulk candidates.
                </p>
              </div>
              <button type="button" onClick={() => setSessionForm(null)} className="text-slate-400 hover:text-slate-600">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Session Code *
                </label>
                <input
                  type="text"
                  required
                  pattern="[A-Za-z0-9_-]{4,32}"
                  value={sessionForm.session_code}
                  onChange={(e) => setSessionForm({ ...sessionForm, session_code: e.target.value.toUpperCase() })}
                  placeholder="NCEE_2026"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Exam Year *
                </label>
                <input
                  type="number"
                  required
                  min={2020}
                  max={2100}
                  value={sessionForm.exam_year}
                  onChange={(e) => setSessionForm({ ...sessionForm, exam_year: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Status *
                </label>
                <select
                  value={sessionForm.status}
                  onChange={(e) => setSessionForm({ ...sessionForm, status: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="draft">Draft</option>
                  <option value="open">Open</option>
                  <option value="late_open">Late Open</option>
                  <option value="closed">Closed</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Session Title *
              </label>
              <input
                type="text"
                required
                maxLength={191}
                value={sessionForm.title}
                onChange={(e) => setSessionForm({ ...sessionForm, title: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Opens At
                </label>
                <input
                  type="date"
                  value={sessionForm.registration_opens_at}
                  onChange={(e) => setSessionForm({ ...sessionForm, registration_opens_at: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Closes At
                </label>
                <input
                  type="date"
                  value={sessionForm.registration_closes_at}
                  onChange={(e) => setSessionForm({ ...sessionForm, registration_closes_at: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Late Reg Closes At
                </label>
                <input
                  type="date"
                  value={sessionForm.late_registration_closes_at}
                  onChange={(e) => setSessionForm({ ...sessionForm, late_registration_closes_at: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Exam Date
                </label>
                <input
                  type="date"
                  value={sessionForm.exam_date}
                  onChange={(e) => setSessionForm({ ...sessionForm, exam_date: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Age Cutoff Date (10 yrs by)
                </label>
                <input
                  type="date"
                  value={sessionForm.age_cutoff_date}
                  onChange={(e) => setSessionForm({ ...sessionForm, age_cutoff_date: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  SLA Target Hours
                </label>
                <input
                  type="number"
                  min={1}
                  value={sessionForm.sla_hours}
                  onChange={(e) => setSessionForm({ ...sessionForm, sla_hours: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Official NECO Fee (₦)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={sessionForm.official_neco_fee}
                  onChange={(e) => setSessionForm({ ...sessionForm, official_neco_fee: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Individual Price (₦)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={sessionForm.individual_selling_price}
                  onChange={(e) => setSessionForm({ ...sessionForm, individual_selling_price: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Bulk Price / Candidate (₦)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={sessionForm.bulk_selling_price_per_candidate}
                  onChange={(e) =>
                    setSessionForm({ ...sessionForm, bulk_selling_price_per_candidate: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Internal Cost / Cand (₦)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={sessionForm.internal_fulfilment_cost_per_candidate}
                  onChange={(e) =>
                    setSessionForm({ ...sessionForm, internal_fulfilment_cost_per_candidate: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSessionForm(null)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
              >
                {saving ? 'Saving...' : 'Save Session'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: SAVE UNITY COLLEGE */}
      {collegeForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveCollege}
            className="w-full max-w-lg space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="flex items-start justify-between">
              <h4 className="text-base font-bold text-slate-900 dark:text-white">
                {collegeForm.id ? 'Edit Federal Unity College' : 'Add Federal Unity College'}
              </h4>
              <button type="button" onClick={() => setCollegeForm(null)} className="text-slate-400 hover:text-slate-600">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  College Code (optional)
                </label>
                <input
                  type="text"
                  value={collegeForm.college_code}
                  onChange={(e) => setCollegeForm({ ...collegeForm, college_code: e.target.value })}
                  placeholder="e.g. FGC-KW"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Geopolitical Zone *
                </label>
                <select
                  value={collegeForm.geopolitical_zone}
                  onChange={(e) =>
                    setCollegeForm({ ...collegeForm, geopolitical_zone: e.target.value as NecoGeopoliticalZone })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {NECO_GEOPOLITICAL_ZONES.map((z) => (
                    <option key={z.code} value={z.code}>
                      {z.code} — {z.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                College Full Name *
              </label>
              <input
                type="text"
                required
                maxLength={255}
                value={collegeForm.name}
                onChange={(e) => setCollegeForm({ ...collegeForm, name: e.target.value })}
                placeholder="Federal Government College, ..."
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">State *</label>
                <select
                  value={collegeForm.state}
                  onChange={(e) => setCollegeForm({ ...collegeForm, state: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {NIGERIA_STATES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Gender Policy *
                </label>
                <select
                  value={collegeForm.gender_policy}
                  onChange={(e) =>
                    setCollegeForm({ ...collegeForm, gender_policy: e.target.value as 'coed' | 'boys' | 'girls' })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="coed">Co-educational</option>
                  <option value="boys">Boys Only</option>
                  <option value="girls">Girls Only</option>
                </select>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={collegeForm.is_active}
                onChange={(e) => setCollegeForm({ ...collegeForm, is_active: e.target.checked })}
                className="rounded border-slate-300 text-emerald-600"
              />
              College is active and selectable by applicants
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCollegeForm(null)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
              >
                {saving ? 'Saving...' : 'Save College'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: SAVE EXAM CENTRE */}
      {centreForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveCentre}
            className="w-full max-w-xl space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="flex items-start justify-between">
              <div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white">
                  {centreForm.isEdit ? 'Edit Examination Centre' : 'Add Examination Centre'}
                </h4>
                {centreForm.isEdit && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Committed slots: <strong className="tabular-nums">{centreForm.committedCount}</strong>
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setCentreForm(null)} className="text-slate-400 hover:text-slate-600">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Session *</label>
                <select
                  required
                  value={centreForm.session_id}
                  disabled={centreForm.isEdit}
                  onChange={(e) => setCentreForm({ ...centreForm, session_id: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.session_code} ({s.exam_year})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Centre Code *
                </label>
                <input
                  type="text"
                  required
                  maxLength={50}
                  disabled={centreForm.isEdit}
                  value={centreForm.centre_code}
                  onChange={(e) => setCentreForm({ ...centreForm, centre_code: e.target.value.toUpperCase() })}
                  placeholder="FCT-ABJ-001"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Centre Name *
              </label>
              <input
                type="text"
                required
                maxLength={255}
                value={centreForm.centre_name}
                onChange={(e) => setCentreForm({ ...centreForm, centre_name: e.target.value })}
                placeholder="Model Secondary School, Maitama"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Country</label>
                <input
                  type="text"
                  value={centreForm.country}
                  onChange={(e) => setCentreForm({ ...centreForm, country: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">State *</label>
                <select
                  value={centreForm.state}
                  onChange={(e) => {
                    const st = e.target.value;
                    const lgas = getLgasForState(st);
                    setCentreForm({ ...centreForm, state: st, lga: lgas[0] || '' });
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {NIGERIA_STATES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">LGA *</label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  list="neco-centre-lga-options"
                  value={centreForm.lga}
                  onChange={(e) => setCentreForm({ ...centreForm, lga: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <datalist id="neco-centre-lga-options">
                  {getLgasForState(centreForm.state).map((lga) => (
                    <option key={lga} value={lga} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Max Capacity (blank = unlimited; NECO default 250)
                </label>
                <input
                  type="number"
                  min={Math.max(1, centreForm.committedCount)}
                  value={centreForm.max_capacity}
                  onChange={(e) => setCentreForm({ ...centreForm, max_capacity: e.target.value })}
                  placeholder="250"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Portal Status *
                </label>
                <select
                  value={centreForm.portal_status}
                  onChange={(e) =>
                    setCentreForm({
                      ...centreForm,
                      portal_status: e.target.value as 'open' | 'nearly_full' | 'full_locked' | 'inactive',
                    })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="open">Open</option>
                  <option value="nearly_full">Nearly Full</option>
                  <option value="full_locked">Full / Locked</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={centreForm.is_active}
                onChange={(e) => setCentreForm({ ...centreForm, is_active: e.target.checked })}
                className="rounded border-slate-300 text-emerald-600"
              />
              Centre is active for registration
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCentreForm(null)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
              >
                {saving ? 'Saving...' : 'Save Centre'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default NecoCatalogAdminSection;
