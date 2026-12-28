import React, { useState, useEffect, useMemo } from 'react';
import {
  Layers,
  Edit,
  Save,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  RefreshCw,
  Loader2,
  Send,
  LayoutDashboard,
  Sliders,
  Megaphone,
  ChevronDown,
  ChevronUp,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Undo2,
  Search,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { DASHBOARD_CATALOG_FALLBACK, getDashboardLabel } from '../../lib/roles';
import {
  DashboardCatalogItem,
  DashboardKey,
  DashboardModuleConfig,
  RoleDashboardConfig,
  RoleDashboardConfigRecord,
  RoleDashboardModuleItem,
} from '../../types';
import { useAuth } from '../../context/AuthContext';

interface DashboardModuleManagementProps {
  onLaunchPreview?: (dashboardKey: string, mode?: 'published' | 'draft') => void;
}

type EditorTab = 'modules' | 'header_banner' | 'sections_features';
type ModuleStatusFilter = 'all' | 'active' | 'coming_soon' | 'disabled' | 'hidden';

function formatFlagLabel(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

function normalizeConfigsMap(raw: any): Record<string, RoleDashboardConfigRecord> {
  if (!raw) return {};
  if (Array.isArray(raw)) {
    const map: Record<string, RoleDashboardConfigRecord> = {};
    for (const item of raw) {
      if (item && typeof item === 'object' && item.dashboard_key) {
        map[String(item.dashboard_key)] = item;
      }
    }
    return map;
  }
  return typeof raw === 'object' ? raw : {};
}

function cloneConfig(cfg: RoleDashboardConfig): RoleDashboardConfig {
  return JSON.parse(JSON.stringify(cfg));
}

function formatDateTime(val?: string | null): string {
  if (!val) return '—';
  const dt = new Date(val);
  return Number.isNaN(dt.getTime()) ? val : dt.toLocaleString();
}

export function DashboardModuleManagement({ onLaunchPreview }: DashboardModuleManagementProps) {
  const { refreshDashboardConfig } = useAuth();
  const [dashboards, setDashboards] = useState<DashboardCatalogItem[]>(DASHBOARD_CATALOG_FALLBACK);
  const [records, setRecords] = useState<Record<string, RoleDashboardConfigRecord>>({});
  const [selectedKey, setSelectedKey] = useState<DashboardKey>('customer');
  const [editorConfig, setEditorConfig] = useState<RoleDashboardConfig | null>(null);
  const [editorBaseline, setEditorBaseline] = useState<string>('');
  const [editorTab, setEditorTab] = useState<EditorTab>('modules');
  const [moduleSearch, setModuleSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ModuleStatusFilter>('all');

  const [loading, setLoading] = useState(true);
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmAction, setConfirmAction] = useState<null | { type: 'discard' | 'reset' | 'switch'; nextKey?: DashboardKey }>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Legacy global module toggles (collapsible backward compatibility)
  const [showLegacyModules, setShowLegacyModules] = useState(false);
  const [legacyModules, setLegacyModules] = useState<DashboardModuleConfig[]>([]);
  const [editingLegacyModule, setEditingLegacyModule] = useState<DashboardModuleConfig | null>(null);
  const [legacySaveLoading, setLegacySaveLoading] = useState(false);

  const isDirty = useMemo(() => {
    if (!editorConfig || !editorBaseline) return false;
    return JSON.stringify(editorConfig) !== editorBaseline;
  }, [editorConfig, editorBaseline]);

  const applyRecordToEditor = (rec?: RoleDashboardConfigRecord | null) => {
    if (!rec) {
      setEditorConfig(null);
      setEditorBaseline('');
      return;
    }
    const source = rec.draft_config || rec.published_config;
    const cloned = cloneConfig(source);
    setEditorConfig(cloned);
    setEditorBaseline(JSON.stringify(cloned));
  };

  const loadAll = async (preserveKey?: DashboardKey) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [cfgRes, legacyRes] = await Promise.all([
        api.getAdminDashboardConfigs(),
        api.getDashboardModules().catch(() => ({ success: false, modules: [] })),
      ]);

      if (cfgRes?.success) {
        const list =
          Array.isArray(cfgRes.dashboards) && cfgRes.dashboards.length > 0
            ? cfgRes.dashboards
            : DASHBOARD_CATALOG_FALLBACK;
        setDashboards(list);
        const cfgMap = normalizeConfigsMap(cfgRes.configs);
        setRecords(cfgMap);
        const keyToSelect = preserveKey || selectedKey;
        const targetRec = cfgMap[keyToSelect] || cfgMap[list[0]?.key];
        if (targetRec) {
          setSelectedKey(targetRec.dashboard_key);
          applyRecordToEditor(targetRec);
        }
      } else {
        setErrorMsg('Unable to load workspace dashboard configurations.');
      }

      if (legacyRes?.success && Array.isArray(legacyRes.modules)) {
        setLegacyModules(legacyRes.modules);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load dashboard configurations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll('customer');
  }, []);

  const performSwitchDashboard = (key: DashboardKey) => {
    setSelectedKey(key);
    setSuccessMsg(null);
    setErrorMsg(null);
    setModuleSearch('');
    setStatusFilter('all');
    applyRecordToEditor(records[key]);
  };

  const handleSelectDashboard = (key: DashboardKey) => {
    if (key === selectedKey) return;
    if (isDirty) {
      setConfirmAction({ type: 'switch', nextKey: key });
      return;
    }
    performSwitchDashboard(key);
  };

  const handleSaveDraft = async () => {
    if (!editorConfig) return;
    setSavingDraft(true);
    setSuccessMsg(null);
    setErrorMsg(null);
    try {
      const res = await api.saveAdminDashboardDraft(selectedKey, editorConfig);
      if (res.success && res.record) {
        const updatedMap = res.configs ? normalizeConfigsMap(res.configs) : { ...records, [selectedKey]: res.record };
        setRecords(updatedMap);
        applyRecordToEditor(res.record);
        setSuccessMsg(res.message || `Draft saved for ${getDashboardLabel(selectedKey)}.`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save draft configuration.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handlePublish = async () => {
    if (!editorConfig) return;
    setPublishing(true);
    setSuccessMsg(null);
    setErrorMsg(null);
    try {
      const res = await api.publishAdminDashboardConfig(selectedKey, editorConfig);
      if (res.success && res.record) {
        const updatedMap = res.configs ? normalizeConfigsMap(res.configs) : { ...records, [selectedKey]: res.record };
        setRecords(updatedMap);
        applyRecordToEditor({
          ...res.record,
          draft_config: res.record.published_config,
        });
        setSuccessMsg(res.message || `${getDashboardLabel(selectedKey)} configuration published live.`);
        await refreshDashboardConfig();
        if (selectedKey === 'customer') {
          const legacyRes = await api.getDashboardModules().catch(() => null);
          if (legacyRes?.success && Array.isArray(legacyRes.modules)) {
            setLegacyModules(legacyRes.modules);
          }
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to publish configuration.');
    } finally {
      setPublishing(false);
    }
  };

  const handleDiscardDraft = async () => {
    setDiscarding(true);
    setSuccessMsg(null);
    setErrorMsg(null);
    try {
      const res = await api.discardAdminDashboardDraft(selectedKey);
      if (res.success && res.record) {
        const updatedMap = res.configs ? normalizeConfigsMap(res.configs) : { ...records, [selectedKey]: res.record };
        setRecords(updatedMap);
        applyRecordToEditor(res.record);
        setSuccessMsg(res.message || `Unpublished draft discarded for ${getDashboardLabel(selectedKey)}.`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to discard draft.');
    } finally {
      setDiscarding(false);
      setConfirmAction(null);
    }
  };

  const handleResetToDefault = async () => {
    setResetting(true);
    setSuccessMsg(null);
    setErrorMsg(null);
    try {
      const res = await api.resetAdminDashboardDefault(selectedKey);
      if (res.success && res.record) {
        const updatedMap = res.configs ? normalizeConfigsMap(res.configs) : { ...records, [selectedKey]: res.record };
        setRecords(updatedMap);
        applyRecordToEditor(res.record);
        setSuccessMsg(
          res.message ||
            `Factory defaults loaded into draft for ${getDashboardLabel(selectedKey)}. Click Publish Live Changes to apply.`
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load default configuration.');
    } finally {
      setResetting(false);
      setConfirmAction(null);
    }
  };

  const handlePreview = async (mode: 'draft' | 'published') => {
    if (!onLaunchPreview || !editorConfig) return;
    setErrorMsg(null);
    if (mode === 'draft') {
      setSavingDraft(true);
      try {
        const res = await api.saveAdminDashboardDraft(selectedKey, editorConfig);
        if (res.success && res.record) {
          const updatedMap = res.configs ? normalizeConfigsMap(res.configs) : { ...records, [selectedKey]: res.record };
          setRecords(updatedMap);
          applyRecordToEditor(res.record);
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'Failed to save draft before preview.');
        setSavingDraft(false);
        return;
      } finally {
        setSavingDraft(false);
      }
    }
    onLaunchPreview(selectedKey, mode);
  };

  const updateModuleById = (modId: string, patch: Partial<RoleDashboardModuleItem>) => {
    if (!editorConfig) return;
    const nextMods = editorConfig.modules.map(m => (m.id === modId ? { ...m, ...patch } : m));
    setEditorConfig({ ...editorConfig, modules: nextMods });
  };

  const moveModuleById = (modId: string, dir: -1 | 1) => {
    if (!editorConfig) return;
    const idx = editorConfig.modules.findIndex(m => m.id === modId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= editorConfig.modules.length) return;
    const arr = [...editorConfig.modules];
    const tmp = arr[idx];
    arr[idx] = arr[target];
    arr[target] = tmp;
    const reordered = arr.map((m, index) => ({ ...m, order: index + 1 }));
    setEditorConfig({ ...editorConfig, modules: reordered });
  };

  const handleBulkVisibility = (visible: boolean) => {
    if (!editorConfig) return;
    const protectedIds = new Set(['dashboard', 'overview', 'modules', 'instructor_overview']);
    const nextMods = editorConfig.modules.map(m =>
      !visible && protectedIds.has(m.id) ? m : { ...m, visible }
    );
    setEditorConfig({ ...editorConfig, modules: nextMods });
  };

  const handleBulkActivate = () => {
    if (!editorConfig) return;
    const nextMods = editorConfig.modules.map(m => ({ ...m, status: 'active' as const }));
    setEditorConfig({ ...editorConfig, modules: nextMods });
  };

  const currentRecord = records[selectedKey];
  const hasServerDraft = Boolean(currentRecord?.has_draft ?? currentRecord?.has_unpublished_changes);

  const moduleStats = useMemo(() => {
    const mods = editorConfig?.modules || [];
    return {
      total: mods.length,
      active: mods.filter(m => m.status === 'active').length,
      coming_soon: mods.filter(m => m.status === 'coming_soon').length,
      disabled: mods.filter(m => m.status === 'disabled').length,
      hidden: mods.filter(m => !m.visible).length,
    };
  }, [editorConfig]);

  const filteredModules = useMemo(() => {
    const mods = editorConfig?.modules || [];
    const q = moduleSearch.trim().toLowerCase();
    return mods.filter(m => {
      if (statusFilter === 'hidden' && m.visible) return false;
      if (statusFilter !== 'all' && statusFilter !== 'hidden' && m.status !== statusFilter) return false;
      if (q) {
        const hay = `${m.id} ${m.label} ${m.description || ''} ${m.coming_soon_message || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [editorConfig, moduleSearch, statusFilter]);

  const handleQuickToggleLegacyVisibility = async (mod: DashboardModuleConfig) => {
    const nextVis = !mod.visible;
    setErrorMsg(null);
    try {
      await api.updateDashboardModule(mod.id, { visible: nextVis });
      setLegacyModules(prev => prev.map(m => (m.id === mod.id ? { ...m, visible: nextVis } : m)));
      setSuccessMsg(`${mod.name} set to ${nextVis ? 'Visible' : 'Hidden'} and synced with Customer Portal.`);
      const cfgRes = await api.getAdminDashboardConfigs().catch(() => null);
      if (cfgRes?.success) {
        const cfgMap = normalizeConfigsMap(cfgRes.configs);
        setRecords(cfgMap);
        if (selectedKey === 'customer' && cfgMap.customer && !isDirty) {
          applyRecordToEditor(cfgMap.customer);
        }
      }
    } catch (e: any) {
      setErrorMsg(e.message || 'Failed to toggle visibility');
    }
  };

  const handleSaveLegacyModule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLegacyModule) return;
    setLegacySaveLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.updateDashboardModule(editingLegacyModule.id, {
        name: editingLegacyModule.name,
        description: editingLegacyModule.description,
        status: editingLegacyModule.status,
        visible: editingLegacyModule.visible,
        order: editingLegacyModule.order,
        coming_soon_message: editingLegacyModule.coming_soon_message ?? '',
      });
      setSuccessMsg(res.message || 'Legacy module updated and synced with Customer Portal.');
      setEditingLegacyModule(null);
      const [legacyRes, cfgRes] = await Promise.all([
        api.getDashboardModules(),
        api.getAdminDashboardConfigs().catch(() => null),
      ]);
      if (legacyRes?.success) setLegacyModules(legacyRes.modules || []);
      if (cfgRes?.success) {
        const cfgMap = normalizeConfigsMap(cfgRes.configs);
        setRecords(cfgMap);
        if (selectedKey === 'customer' && cfgMap.customer && !isDirty) {
          applyRecordToEditor(cfgMap.customer);
        }
      }
      await refreshDashboardConfig();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update legacy module.');
    } finally {
      setLegacySaveLoading(false);
    }
  };

  const totalWorkspaces = dashboards.length;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-white dark:from-slate-900 via-slate-50 dark:via-slate-900 to-indigo-50/70 dark:to-indigo-950/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-1 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/20 text-indigo-700 dark:text-indigo-400 text-xs font-semibold rounded-md mb-3">
              <Layers className="w-3.5 h-3.5" />
              <span>Role Dashboard Orchestrator</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Dashboard Management &amp; Preview Hub
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
              Configure sidebar modules, display ordering, Coming Soon states, announcement banners, and role features across all {totalWorkspaces} platform workspaces with Draft, Live Preview, and Publish controls.
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadAll(selectedKey)}
            disabled={loading}
            className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl transition flex items-center gap-2 text-xs font-semibold self-start lg:self-auto whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Reload Configs</span>
          </button>
        </div>

        {/* Workspace Picker Strip — balanced grid for all 8 workspaces */}
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2.5 mt-6 pt-5 border-t border-slate-200 dark:border-slate-800">
          {dashboards.map(dash => {
            const rec = records[dash.key];
            const isSelected = selectedKey === dash.key;
            const modCount = rec?.draft_config?.modules?.length ?? rec?.published_config?.modules?.length ?? 0;
            const hasDraftFlag = Boolean(rec?.has_draft ?? rec?.has_unpublished_changes);
            return (
              <button
                key={dash.key}
                type="button"
                onClick={() => handleSelectDashboard(dash.key)}
                className={`p-3 rounded-xl border text-left transition ${
                  isSelected
                    ? 'bg-indigo-100/80 dark:bg-indigo-600/20 border-indigo-500 text-slate-900 dark:text-white shadow-md'
                    : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-mono uppercase text-slate-600 dark:text-slate-400">
                    {dash.category}
                  </span>
                  {hasDraftFlag ? (
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[9px] font-bold">
                      DRAFT
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                      {modCount}
                    </span>
                  )}
                </div>
                <div className="text-xs font-bold mt-1 truncate">{dash.name}</div>
              </button>
            );
          })}
        </div>
      </div>

      {successMsg && (
        <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl p-3.5 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg(null)} className="text-emerald-700 dark:text-emerald-300 hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-xl p-3.5 text-xs text-rose-800 dark:text-rose-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-rose-700 dark:text-rose-300 hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Loading skeleton */}
      {loading && !editorConfig && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-600 dark:text-slate-400 space-y-2">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-indigo-600 dark:text-indigo-400" />
          <p>Loading workspace configurations...</p>
        </div>
      )}

      {/* Empty fallback if no record matched */}
      {!loading && !editorConfig && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-xs text-slate-600 dark:text-slate-400 space-y-3">
          <AlertCircle className="w-6 h-6 mx-auto text-amber-600 dark:text-amber-400" />
          <p className="font-semibold text-slate-900 dark:text-white">No configuration loaded for {getDashboardLabel(selectedKey)}</p>
          <button
            type="button"
            onClick={() => loadAll(selectedKey)}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
          >
            Retry Loading
          </button>
        </div>
      )}

      {/* Selected Workspace Action Toolbar & Editor */}
      {editorConfig && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-5">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">{getDashboardLabel(selectedKey)}</h2>
                <span
                  className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase border ${
                    hasServerDraft
                      ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                      : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
                  }`}
                >
                  {hasServerDraft ? 'Has Unpublished Draft' : 'Live Synced'}
                </span>
                {isDirty && (
                  <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30">
                    Unsaved Edits
                  </span>
                )}
                <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[10px]">
                  key: {selectedKey}
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                <span>
                  Published: <strong className="text-slate-800 dark:text-slate-200">{formatDateTime(currentRecord?.published_at)}</strong>
                  {currentRecord?.published_by ? ` (${currentRecord.published_by})` : ''}
                </span>
                <span>
                  Last Edited: <strong className="text-slate-800 dark:text-slate-200">{formatDateTime(currentRecord?.updated_at)}</strong>
                  {currentRecord?.updated_by ? ` (${currentRecord.updated_by})` : ''}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                disabled={resetting || publishing || savingDraft}
                onClick={() => setConfirmAction({ type: 'reset' })}
                className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold flex items-center gap-1.5 whitespace-nowrap transition disabled:opacity-50"
                title="Load factory defaults into draft (does not publish automatically)"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Load Defaults</span>
              </button>

              {(hasServerDraft || isDirty) && (
                <button
                  type="button"
                  disabled={discarding || publishing || savingDraft}
                  onClick={() => {
                    if (hasServerDraft) {
                      setConfirmAction({ type: 'discard' });
                    } else if (currentRecord?.published_config) {
                      applyRecordToEditor(currentRecord);
                      setSuccessMsg('Local unsaved edits reverted.');
                    }
                  }}
                  className="px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 font-semibold flex items-center gap-1.5 whitespace-nowrap transition disabled:opacity-50"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>{hasServerDraft ? 'Discard Draft' : 'Revert Edits'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={savingDraft || publishing}
                onClick={handleSaveDraft}
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-semibold flex items-center gap-1.5 whitespace-nowrap transition disabled:opacity-50"
              >
                {savingDraft ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5 text-indigo-700 dark:text-indigo-400" />}
                <span>Save Draft</span>
              </button>

              {onLaunchPreview && (
                <>
                  <button
                    type="button"
                    disabled={savingDraft || publishing}
                    onClick={() => handlePreview('draft')}
                    className="px-3.5 py-2 rounded-xl bg-purple-100/80 dark:bg-purple-600/20 hover:bg-purple-200/80 dark:hover:bg-purple-600/30 border border-purple-300 dark:border-purple-500/40 text-purple-800 dark:text-purple-200 font-semibold flex items-center gap-1.5 whitespace-nowrap transition disabled:opacity-50"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Preview Draft</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handlePreview('published')}
                    className="px-3.5 py-2 rounded-xl bg-amber-100/80 dark:bg-amber-600/20 hover:bg-amber-200/80 dark:hover:bg-amber-600/30 border border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200 font-semibold flex items-center gap-1.5 whitespace-nowrap transition"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Preview Live</span>
                  </button>
                </>
              )}

              <button
                type="button"
                disabled={publishing || savingDraft}
                onClick={handlePublish}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1.5 whitespace-nowrap shadow-lg shadow-emerald-600/20 transition disabled:opacity-50"
              >
                {publishing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>Publish Live Changes</span>
              </button>
            </div>
          </div>

          {/* Workspace Module Health Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-600 dark:text-slate-400">Total Modules</div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-white">{moduleStats.total}</div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20">
              <div className="text-[11px] text-emerald-800 dark:text-emerald-300">Active</div>
              <div className="text-lg font-extrabold text-emerald-700 dark:text-emerald-400">{moduleStats.active}</div>
            </div>
            <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20">
              <div className="text-[11px] text-amber-800 dark:text-amber-300">Coming Soon</div>
              <div className="text-lg font-extrabold text-amber-700 dark:text-amber-400">{moduleStats.coming_soon}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-600 dark:text-slate-400">Disabled</div>
              <div className="text-lg font-extrabold text-slate-700 dark:text-slate-300">{moduleStats.disabled}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-600 dark:text-slate-400">Hidden</div>
              <div className="text-lg font-extrabold text-slate-700 dark:text-slate-300">{moduleStats.hidden}</div>
            </div>
          </div>

          {/* Editor Sub-tabs */}
          <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setEditorTab('modules')}
              className={`px-3.5 py-2 rounded-xl flex items-center gap-1.5 transition ${
                editorTab === 'modules'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800'
              }`}
            >
              <LayoutDashboard className="w-3.5 h-3.5" />
              <span>Modules &amp; Navigation ({editorConfig.modules.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setEditorTab('header_banner')}
              className={`px-3.5 py-2 rounded-xl flex items-center gap-1.5 transition ${
                editorTab === 'header_banner'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800'
              }`}
            >
              <Megaphone className="w-3.5 h-3.5" />
              <span>Header &amp; Announcement Banner</span>
            </button>

            <button
              type="button"
              onClick={() => setEditorTab('sections_features')}
              className={`px-3.5 py-2 rounded-xl flex items-center gap-1.5 transition ${
                editorTab === 'sections_features'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Sections &amp; Role Features</span>
            </button>
          </div>

          {/* TAB 1: MODULES & NAVIGATION */}
          {editorTab === 'modules' && (
            <div className="space-y-3">
              {/* Filter & Bulk Controls */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={moduleSearch}
                      onChange={e => setModuleSearch(e.target.value)}
                      placeholder="Filter modules by name, id, or description..."
                      className="w-full pl-8 pr-8 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white placeholder-slate-400"
                    />
                    {moduleSearch && (
                      <button
                        type="button"
                        onClick={() => setModuleSearch('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <select
                    value={statusFilter}
                    onChange={e => setStatusFilter(e.target.value as ModuleStatusFilter)}
                    className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200 font-semibold"
                  >
                    <option value="all">All Statuses</option>
                    <option value="active">Active Only</option>
                    <option value="coming_soon">Coming Soon Only</option>
                    <option value="disabled">Disabled Only</option>
                    <option value="hidden">Hidden Only</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleBulkVisibility(true)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold"
                  >
                    Show All
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkVisibility(false)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold"
                  >
                    Hide Optional
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkActivate}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 font-semibold"
                  >
                    Set All Active
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 uppercase tracking-wider text-[11px] font-semibold">
                      <th className="py-3 px-3">Order</th>
                      <th className="py-3 px-3">Module Label &amp; Description</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-3 text-center">Visible</th>
                      <th className="py-3 px-3">Coming Soon Notice</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {filteredModules.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-500 dark:text-slate-400">
                          No modules match the current filter.
                        </td>
                      </tr>
                    ) : (
                      filteredModules.map(mod => {
                        const realIdx = editorConfig.modules.findIndex(m => m.id === mod.id);
                        const canReorder = !moduleSearch && statusFilter === 'all';
                        return (
                          <tr key={mod.id} className="hover:bg-slate-100/80 dark:hover:bg-slate-800/30">
                            <td className="py-3 px-3 whitespace-nowrap">
                              <div className="flex items-center gap-1">
                                <span className="font-mono text-slate-600 dark:text-slate-400 w-6">{realIdx + 1}.</span>
                                <button
                                  type="button"
                                  onClick={() => moveModuleById(mod.id, -1)}
                                  disabled={!canReorder || realIdx === 0}
                                  className="p-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 text-slate-700 dark:text-slate-300"
                                  title={canReorder ? 'Move Up' : 'Clear filter to reorder'}
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveModuleById(mod.id, 1)}
                                  disabled={!canReorder || realIdx === editorConfig.modules.length - 1}
                                  className="p-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 text-slate-700 dark:text-slate-300"
                                  title={canReorder ? 'Move Down' : 'Clear filter to reorder'}
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                              </div>
                            </td>
                            <td className="py-3 px-3 min-w-[240px]">
                              <input
                                type="text"
                                value={mod.label}
                                onChange={e => updateModuleById(mod.id, { label: e.target.value })}
                                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-white font-semibold mb-1"
                              />
                              <input
                                type="text"
                                value={mod.description || ''}
                                onChange={e => updateModuleById(mod.id, { description: e.target.value })}
                                placeholder="Module description"
                                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/70 rounded-lg px-2.5 py-1 text-[11px] text-slate-600 dark:text-slate-400"
                              />
                              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">id: {mod.id}</span>
                            </td>
                            <td className="py-3 px-3">
                              <select
                                value={mod.status}
                                onChange={e =>
                                  updateModuleById(mod.id, { status: e.target.value as 'active' | 'coming_soon' | 'disabled' })
                                }
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${
                                  mod.status === 'active'
                                    ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
                                    : mod.status === 'coming_soon'
                                    ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                                }`}
                              >
                                <option value="active">Active</option>
                                <option value="coming_soon">Coming Soon</option>
                                <option value="disabled">Disabled</option>
                              </select>
                            </td>
                            <td className="py-3 px-3 text-center">
                              <button
                                type="button"
                                onClick={() => updateModuleById(mod.id, { visible: !mod.visible })}
                                className={`px-2.5 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1 whitespace-nowrap ${
                                  mod.visible
                                    ? 'bg-indigo-100/80 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-300 dark:border-slate-700'
                                }`}
                              >
                                {mod.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                                <span>{mod.visible ? 'Visible' : 'Hidden'}</span>
                              </button>
                            </td>
                            <td className="py-3 px-3 min-w-[200px]">
                              <input
                                type="text"
                                value={mod.coming_soon_message || ''}
                                onChange={e => updateModuleById(mod.id, { coming_soon_message: e.target.value })}
                                placeholder="Optional Coming Soon notice"
                                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-800 dark:text-slate-200"
                              />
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

          {/* TAB 2: HEADER & ANNOUNCEMENT BANNER */}
          {editorTab === 'header_banner' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="font-bold text-slate-900 dark:text-white text-sm">Workspace Branding &amp; Landing Tab</h3>
                <div className="space-y-1">
                  <label className="text-slate-600 dark:text-slate-400">Workspace Title</label>
                  <input
                    type="text"
                    value={editorConfig.title}
                    onChange={e => setEditorConfig({ ...editorConfig, title: e.target.value })}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-600 dark:text-slate-400">Workspace Subtitle</label>
                  <textarea
                    rows={2}
                    value={editorConfig.subtitle}
                    onChange={e => setEditorConfig({ ...editorConfig, subtitle: e.target.value })}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-slate-600 dark:text-slate-400">Badge Label</label>
                    <input
                      type="text"
                      value={editorConfig.badge_text}
                      onChange={e => setEditorConfig({ ...editorConfig, badge_text: e.target.value })}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-600 dark:text-slate-400">Default Landing Tab</label>
                    <select
                      value={editorConfig.default_tab}
                      onChange={e => setEditorConfig({ ...editorConfig, default_tab: e.target.value })}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                    >
                      {editorConfig.modules.map(m => (
                        <option key={m.id} value={m.id}>
                          {m.label} ({m.id})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm">Workspace Announcement Banner</h3>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(editorConfig.announcement_banner?.enabled)}
                      onChange={e =>
                        setEditorConfig({
                          ...editorConfig,
                          announcement_banner: {
                            ...editorConfig.announcement_banner,
                            enabled: e.target.checked,
                          },
                        })
                      }
                      className="accent-indigo-600 rounded"
                    />
                    <span className="text-slate-800 dark:text-slate-200 font-semibold">Show Banner</span>
                  </label>
                </div>
                <div className="space-y-1">
                  <label className="text-slate-600 dark:text-slate-400">Banner Title</label>
                  <input
                    type="text"
                    value={editorConfig.announcement_banner?.title || ''}
                    onChange={e =>
                      setEditorConfig({
                        ...editorConfig,
                        announcement_banner: {
                          ...editorConfig.announcement_banner,
                          title: e.target.value,
                        },
                      })
                    }
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-600 dark:text-slate-400">Banner Message</label>
                  <textarea
                    rows={2}
                    value={editorConfig.announcement_banner?.message || ''}
                    onChange={e =>
                      setEditorConfig({
                        ...editorConfig,
                        announcement_banner: {
                          ...editorConfig.announcement_banner,
                          message: e.target.value,
                        },
                      })
                    }
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-600 dark:text-slate-400">Tone</label>
                  <select
                    value={editorConfig.announcement_banner?.tone || 'info'}
                    onChange={e =>
                      setEditorConfig({
                        ...editorConfig,
                        announcement_banner: {
                          ...editorConfig.announcement_banner,
                          tone: e.target.value as 'info' | 'emerald' | 'amber',
                        },
                      })
                    }
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                  >
                    <option value="info">Blue / Info</option>
                    <option value="emerald">Emerald / Active Notice</option>
                    <option value="amber">Amber / Advisory</option>
                  </select>
                </div>

                {/* Live Banner Preview */}
                {editorConfig.announcement_banner?.message && (
                  <div
                    className={`mt-2 p-3 rounded-xl border text-[11px] ${
                      editorConfig.announcement_banner.tone === 'amber'
                        ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200'
                        : editorConfig.announcement_banner.tone === 'emerald'
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
                        : 'bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-900 dark:text-indigo-200'
                    }`}
                  >
                    <div className="font-bold">{editorConfig.announcement_banner.title || 'Notice'}</div>
                    <div className="mt-0.5 opacity-90">{editorConfig.announcement_banner.message}</div>
                    {!editorConfig.announcement_banner.enabled && (
                      <div className="mt-1 text-[10px] font-mono opacity-75">(Currently hidden — enable &ldquo;Show Banner&rdquo; to display live)</div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: SECTIONS & ROLE FEATURES */}
          {editorTab === 'sections_features' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="font-bold text-slate-900 dark:text-white text-sm">Overview Sections Visibility</h3>
                <div className="space-y-2">
                  {Object.entries(editorConfig.sections || {}).map(([sKey, enabled]) => (
                    <label
                      key={sKey}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer hover:border-slate-400 dark:hover:border-slate-700"
                    >
                      <span className="text-slate-800 dark:text-slate-200 font-medium">{formatFlagLabel(sKey)}</span>
                      <input
                        type="checkbox"
                        checked={Boolean(enabled)}
                        onChange={e =>
                          setEditorConfig({
                            ...editorConfig,
                            sections: {
                              ...editorConfig.sections,
                              [sKey]: e.target.checked,
                            },
                          })
                        }
                        className="accent-indigo-600 rounded"
                      />
                    </label>
                  ))}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="font-bold text-slate-900 dark:text-white text-sm">Role Capabilities &amp; Feature Flags</h3>
                <div className="space-y-2">
                  {Object.entries(editorConfig.features || {}).map(([fKey, enabled]) => (
                    <label
                      key={fKey}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer hover:border-slate-400 dark:hover:border-slate-700"
                    >
                      <span className="text-slate-800 dark:text-slate-200 font-medium">{formatFlagLabel(fKey)}</span>
                      <input
                        type="checkbox"
                        checked={Boolean(enabled)}
                        onChange={e =>
                          setEditorConfig({
                            ...editorConfig,
                            features: {
                              ...editorConfig.features,
                              [fKey]: e.target.checked,
                            },
                          })
                        }
                        className="accent-emerald-600 rounded"
                      />
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Collapsible Legacy Global Modules Section (Backward Compatibility) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden text-xs">
        <button
          type="button"
          onClick={() => setShowLegacyModules(!showLegacyModules)}
          className="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition"
        >
          <div>
            <span className="font-bold text-slate-900 dark:text-white text-sm">Legacy Global Customer Module Registry</span>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
              Backward-compatibility view synced with Customer Portal ({legacyModules.length} records). Prefer editing in the orchestrator above.
            </p>
          </div>
          {showLegacyModules ? <ChevronUp className="w-4 h-4 text-slate-600 dark:text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-600 dark:text-slate-400" />}
        </button>

        {showLegacyModules && (
          <div className="border-t border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 uppercase tracking-wider text-[11px] font-semibold">
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Module</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-center">Visible</th>
                  <th className="py-3 px-4 text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                {legacyModules.map(mod => (
                  <tr key={mod.id} className="hover:bg-slate-100/80 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">{mod.order ?? '—'}</td>
                    <td className="py-3 px-4">
                      <p className="font-bold text-slate-900 dark:text-white">{mod.name}</p>
                      <p className="text-slate-600 dark:text-slate-400 text-[11px]">{mod.description}</p>
                      {mod.coming_soon_message && (
                        <p className="text-amber-700 dark:text-amber-300 text-[10px] mt-0.5">Notice: {mod.coming_soon_message}</p>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300">{mod.status}</td>
                    <td className="py-3 px-4 text-center">
                      <button
                        type="button"
                        onClick={() => handleQuickToggleLegacyVisibility(mod)}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200"
                      >
                        {mod.visible ? 'Visible' : 'Hidden'}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setEditingLegacyModule({ ...mod })}
                        className="px-2.5 py-1 rounded-lg bg-indigo-100/80 dark:bg-indigo-600/20 text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1"
                      >
                        <Edit className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confirm Modal (Discard Draft / Reset Defaults / Unsaved Switch) */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 text-xs shadow-2xl">
            <h3 className="font-bold text-slate-900 dark:text-white text-base">
              {confirmAction.type === 'discard'
                ? 'Discard Unpublished Draft?'
                : confirmAction.type === 'reset'
                ? 'Load Factory Defaults into Draft?'
                : 'Unsaved Changes'}
            </h3>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              {confirmAction.type === 'discard'
                ? `This will discard the unpublished draft for ${getDashboardLabel(selectedKey)} and restore the current live published configuration.`
                : confirmAction.type === 'reset'
                ? `This will replace the draft for ${getDashboardLabel(selectedKey)} with factory defaults. Live users are not affected until you click Publish Live Changes.`
                : 'You have unsaved edits on the current workspace. Switch anyway and discard those unsaved edits?'}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={discarding || resetting}
                onClick={() => {
                  if (confirmAction.type === 'discard') {
                    void handleDiscardDraft();
                  } else if (confirmAction.type === 'reset') {
                    void handleResetToDefault();
                  } else if (confirmAction.nextKey) {
                    const target = confirmAction.nextKey;
                    setConfirmAction(null);
                    performSwitchDashboard(target);
                  }
                }}
                className={`px-4 py-2 rounded-xl text-white font-semibold disabled:opacity-50 ${
                  confirmAction.type === 'discard' || confirmAction.type === 'switch'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-indigo-600 hover:bg-indigo-500'
                }`}
              >
                {confirmAction.type === 'discard'
                  ? discarding ? 'Discarding...' : 'Discard Draft'
                  : confirmAction.type === 'reset'
                  ? resetting ? 'Loading...' : 'Load Defaults'
                  : 'Switch Anyway'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Legacy Edit Modal */}
      {editingLegacyModule && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveLegacyModule}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-6 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="font-bold text-slate-900 dark:text-white text-base">Configure Legacy Module: {editingLegacyModule.name}</h3>
              <button
                type="button"
                onClick={() => setEditingLegacyModule(null)}
                className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1">
              <label className="text-slate-600 dark:text-slate-400">Display Label</label>
              <input
                type="text"
                required
                value={editingLegacyModule.name}
                onChange={e => setEditingLegacyModule({ ...editingLegacyModule, name: e.target.value })}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-slate-600 dark:text-slate-400">Description</label>
              <textarea
                rows={2}
                value={editingLegacyModule.description || ''}
                onChange={e => setEditingLegacyModule({ ...editingLegacyModule, description: e.target.value })}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-slate-600 dark:text-slate-400">Status</label>
                <select
                  value={editingLegacyModule.status}
                  onChange={e => setEditingLegacyModule({ ...editingLegacyModule, status: e.target.value as any })}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                >
                  <option value="active">Active</option>
                  <option value="coming_soon">Coming Soon</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-slate-600 dark:text-slate-400">Display Order</label>
                <input
                  type="number"
                  min={1}
                  value={editingLegacyModule.order ?? 1}
                  onChange={e => setEditingLegacyModule({ ...editingLegacyModule, order: Math.max(1, Number(e.target.value) || 1) })}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-slate-600 dark:text-slate-400">Coming Soon Notice (leave blank to clear)</label>
              <input
                type="text"
                value={editingLegacyModule.coming_soon_message || ''}
                onChange={e => setEditingLegacyModule({ ...editingLegacyModule, coming_soon_message: e.target.value })}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
              />
            </div>
            <label className="flex items-center gap-2 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={Boolean(editingLegacyModule.visible)}
                onChange={e => setEditingLegacyModule({ ...editingLegacyModule, visible: e.target.checked })}
                className="accent-indigo-600 rounded"
              />
              <span className="text-slate-800 dark:text-slate-200 font-semibold">Visible in Customer Portal</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingLegacyModule(null)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={legacySaveLoading}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold disabled:opacity-50"
              >
                {legacySaveLoading ? 'Saving...' : 'Save & Sync'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
export default DashboardModuleManagement;
