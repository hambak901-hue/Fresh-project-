/**
 * @file src/pages/admin/hacos/HacosCommercialPage.tsx
 * HACOS Phase F/G — Commercial AI Administration, Catalogue Sync, Cost Snapshots,
 * Guided Internal Staff Model Assignments, Customer Pricing Engine & CEO Commercialization Gate.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Globe2,
  KeyRound,
  Layers,
  Lock,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Sliders,
  Store,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosAiModel,
  HacosCapabilities,
  HacosCommercialOverviewResponse,
  HacosProviderCostSnapshot,
  HacosStaffModelAssignment,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosConfirmDialog } from '../../../components/hacos/HacosConfirmDialog';
import { HacosPublicGatewayTab } from '../../../components/hacos/HacosPublicGatewayTab';
import { HacosCommercialBillingTab } from '../../../components/hacos/HacosCommercialBillingTab';
import { HacosStatusBadge, type HacosBadgeTone } from '../../../components/hacos/HacosStatusBadge';
import {
  HacosAccessDeniedView,
  HacosEmptyState,
  HacosErrorState,
  HacosLoadingState,
} from '../../../components/hacos/HacosStateViews';

interface HacosCommercialPageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

type CommercialTab =
  | 'catalogue_costs'
  | 'staff_assignments'
  | 'customer_pricing'
  | 'api_billing'
  | 'public_gateway'
  | 'commercial_billing'
  | 'ceo_gate';

const TAB_ITEMS: Array<{ key: CommercialTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'catalogue_costs', label: 'Catalogue & Provider Costs', icon: Layers },
  { key: 'staff_assignments', label: 'Internal Staff Assignments', icon: Users },
  { key: 'customer_pricing', label: 'Customer Pricing & Tariffs', icon: Store },
  { key: 'api_billing', label: 'Customer API Keys & Usage', icon: KeyRound },
  { key: 'public_gateway', label: 'Public API Gateway', icon: Globe2 },
  { key: 'commercial_billing', label: 'Billing & Invoices', icon: Receipt },
  { key: 'ceo_gate', label: 'CEO Commercialization Gate', icon: ShieldCheck },
];

const WORKFLOW_STAGES: Array<{
  key: string;
  stepCompat: HacosStaffModelAssignment['workflow_step'];
  label: string;
}> = [
  { key: 'provider_ready', stepCompat: 'catalogue', label: '1. Provider Ready' },
  { key: 'catalogue_synced', stepCompat: 'catalogue', label: '2. Catalogue Synced' },
  { key: 'model_discovered', stepCompat: 'model_selected', label: '3. Model Discovered' },
  { key: 'schema_inspected', stepCompat: 'model_selected', label: '4. Schema Inspected' },
  { key: 'cost_verified', stepCompat: 'model_selected', label: '5. Cost Verified' },
  { key: 'department_assigned', stepCompat: 'department_assigned', label: '6. Dept Assigned' },
  { key: 'employee_assigned', stepCompat: 'employee_assigned', label: '7. Staff Assigned' },
  { key: 'ai_employee_assigned', stepCompat: 'employee_assigned', label: '8. AI Employee' },
  { key: 'budget_configured', stepCompat: 'budget_configured', label: '9. Budget Set' },
  { key: 'activated', stepCompat: 'activated', label: '10. Activated' },
];

function mapStageToCompatStep(stage: string): HacosStaffModelAssignment['workflow_step'] {
  const found = WORKFLOW_STAGES.find(s => s.key === stage);
  return found ? found.stepCompat : 'activated';
}

function toneForStatus(status: string): HacosBadgeTone {
  switch (status) {
    case 'active':
    case 'available':
    case 'success':
    case 'activated':
      return 'emerald';
    case 'paused':
    case 'dry_run':
    case 'draft':
    case 'budget_configured':
      return 'amber';
    case 'disabled':
    case 'revoked':
    case 'blocked':
    case 'failed':
    case 'suspended':
      return 'red';
    default:
      return 'slate';
  }
}

function fmtUsd(val: number | null | undefined, digits = 4): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return `$${Number(val).toFixed(digits)}`;
}

function fmtNgn(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return `₦${Number(val).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function HacosCommercialPage({
  actor,
  capabilities,
  refreshSignal,
}: HacosCommercialPageProps) {
  const [data, setData] = useState<HacosCommercialOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CommercialTab>('catalogue_costs');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // One-time plaintext secret banner (never stored in localStorage/sessionStorage)
  const [oneTimeKeySecret, setOneTimeKeySecret] = useState<{
    keyLabel: string;
    accountCode?: string;
    plaintext: string;
    warning: string;
  } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const canViewCommercial = Boolean(
    capabilities.can_view_commercial || hasHacosPermission(actor, 'hacos.commercial.view')
  );
  const canManage = Boolean(
    capabilities.can_manage_commercial || hasHacosPermission(actor, 'hacos.commercial.manage')
  );
  const isPrimaryCeo = Boolean(actor.is_ceo && actor.is_primary_superadmin);

  // Sub-tab 1: Catalogue Sync, Paginated Catalogue Browser & Cost Snapshot State
  const [syncSearch, setSyncSearch] = useState('flux');
  const [syncLimit, setSyncLimit] = useState('10');
  const [catQuery, setCatQuery] = useState('');
  const [catCategory, setCatCategory] = useState('');
  const [catPage, setCatPage] = useState(1);
  const [expandedCatModelId, setExpandedCatModelId] = useState<string | null>(null);
  const catPageSize = 10;
  const [snapForm, setSnapForm] = useState({
    model_id: '',
    pricing_unit: 'per_1m_tokens',
    pricing_basis: 'per_1m_tokens',
    cost_currency: 'USD',
    input_cost_usd: '0.0000',
    output_cost_usd: '0.0000',
    unit_cost_usd: '0.0000',
    pricing_source: 'manual_verified',
    pricing_verified: true,
    effective_date: new Date().toISOString().slice(0, 10),
    pricing_notes: '',
  });

  // Sub-tab 1 Snapshot History Inspector
  const [snapHistoryModel, setSnapHistoryModel] = useState<HacosAiModel | null>(null);
  const [snapHistoryRows, setSnapHistoryRows] = useState<HacosProviderCostSnapshot[]>([]);
  const [snapHistoryLoading, setSnapHistoryLoading] = useState(false);

  // Sub-tab 2: Guided Internal Staff Assignment State + Provider/Runware Model Discovery
  const [discoverProviderId, setDiscoverProviderId] = useState('');
  const [discoverSearch, setDiscoverSearch] = useState('flux');
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<HacosAiModel[]>([]);
  const [assignForm, setAssignForm] = useState({
    id: '',
    assignment_scope: 'department' as 'department' | 'role' | 'human_user' | 'ai_employee',
    department_code: 'EXEC',
    role_slug: '',
    user_id: '',
    ai_employee_id: '',
    task_category: 'text',
    primary_model_id: '',
    fallback_model_id: '',
    max_tokens_cap: '8192',
    temperature_cap: '0.7',
    budget_daily_usd: '10',
    budget_monthly_usd: '150',
    daily_request_limit: '500',
    monthly_request_limit: '5000',
    require_human_review: false,
    workflow_step: 'activated' as HacosStaffModelAssignment['workflow_step'],
    workflow_stage: 'activated',
    staff_selection_reason: '',
    status: 'active' as 'draft' | 'active' | 'paused' | 'disabled',
    notes: '',
  });

  // Sub-tab 3: Commercial Service Tariff & Customer Override State
  const [serviceForm, setServiceForm] = useState({
    id: '',
    service_code: '',
    service_name: '',
    description: '',
    category: 'text' as 'text' | 'image' | 'video' | 'audio_tts' | 'audio_stt' | 'embedding' | 'multimodal',
    model_id: '',
    plan_tier: 'payg',
    package_name: '',
    pricing_unit: 'per_request',
    internal_provider_cost_usd: '0.0100',
    customer_price_usd: '0.0250',
    customer_price_ngn: '40.00',
    min_charge_usd: '0.0100',
    usage_allowance: '0',
    usage_limit: '',
    availability_status: 'paused' as 'available' | 'paused' | 'disabled',
    effective_date: new Date().toISOString().slice(0, 10),
    change_reason: 'Initial tariff configuration',
  });
  const [overrideForm, setOverrideForm] = useState({
    user_id: '',
    service_id: '',
    custom_price_usd: '',
    custom_price_ngn: '',
    discount_pct: '10',
    effective_date: new Date().toISOString().slice(0, 10),
    status: 'active' as 'active' | 'paused' | 'revoked',
    notes: '',
  });

  // Sub-tab 4: Customer API Account, Key Issuance & Dry-Run / Live-Charge Evaluator
  const [apiAccountForm, setApiAccountForm] = useState({
    id: '',
    user_id: '',
    plan_tier: 'payg',
    allowed_service_codes_text: '',
    rpm_limit: '30',
    daily_request_limit: '500',
    monthly_request_limit: '10000',
    monthly_spend_cap_ngn: '50000',
    status: 'disabled' as 'disabled' | 'active' | 'suspended' | 'revoked',
    notes: '',
  });
  const [keyIssueForm, setKeyIssueForm] = useState({
    api_account_id: '',
    key_label: 'Server Integration Key',
    rpm_limit_override: '',
  });
  const [usageEvalForm, setUsageEvalForm] = useState({
    api_account_id: '',
    service_id: '',
    units_consumed: '1',
    mode: 'dry_run' as 'dry_run' | 'live_charge',
    fx_ngn_per_usd: '1600',
    idempotency_key: '',
  });

  // Sub-tab 5: CEO Commercialization Gate State
  const [gateForm, setGateForm] = useState({
    customer_api_access_enabled: false,
    live_wallet_billing_enabled: false,
    runware_standalone_api_blocked: true,
    runware_written_permission_verified: false,
    written_permission_reference: '',
    terms_review_notes: '',
  });

  const loadData = useCallback(async () => {
    if (!canViewCommercial) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getCommercialOverview();
      setData(res);
      setGateForm({
        customer_api_access_enabled: Boolean(res.authorizations.customer_api_access_enabled),
        live_wallet_billing_enabled: Boolean(res.authorizations.live_wallet_billing_enabled),
        runware_standalone_api_blocked: Boolean(res.authorizations.runware_standalone_api_blocked),
        runware_written_permission_verified: Boolean(res.authorizations.runware_written_permission_verified),
        written_permission_reference: res.authorizations.written_permission_reference || '',
        terms_review_notes: res.authorizations.terms_review_notes || '',
      });
      if (res.models.length > 0 && !snapForm.model_id) {
        const first = res.models[0];
        setSnapForm(prev => ({
          ...prev,
          model_id: first.id,
          pricing_unit: first.pricing_unit || 'per_1m_tokens',
          pricing_basis: first.pricing_basis || first.pricing_unit || 'per_1m_tokens',
          input_cost_usd: String(first.input_cost_usd ?? 0),
          output_cost_usd: String(first.output_cost_usd ?? 0),
          unit_cost_usd: String(first.unit_cost_usd ?? 0),
        }));
      }
      if (res.providers.length > 0 && !discoverProviderId) {
        const runwareProv = res.providers.find(p => p.vendor_type === 'runware' || p.provider_code.toUpperCase().includes('RUNWARE'));
        setDiscoverProviderId((runwareProv || res.providers[0]).id);
      }
      if (res.models.length > 0 && !assignForm.primary_model_id) {
        setAssignForm(prev => ({ ...prev, primary_model_id: res.models[0].id }));
      }
      if (res.reference_lists.customer_users.length > 0 && !apiAccountForm.user_id) {
        setApiAccountForm(prev => ({ ...prev, user_id: res.reference_lists.customer_users[0].id }));
        setOverrideForm(prev => ({ ...prev, user_id: res.reference_lists.customer_users[0].id }));
      }
      if (res.services.length > 0 && !overrideForm.service_id) {
        setOverrideForm(prev => ({ ...prev, service_id: res.services[0].id }));
        setUsageEvalForm(prev => ({ ...prev, service_id: res.services[0].id }));
      }
      if (res.api_accounts.length > 0 && !keyIssueForm.api_account_id) {
        setKeyIssueForm(prev => ({ ...prev, api_account_id: res.api_accounts[0].id }));
        setUsageEvalForm(prev => ({ ...prev, api_account_id: res.api_accounts[0].id }));
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load HACOS Commercial AI & Billing overview.');
    } finally {
      setLoading(false);
    }
  }, [canViewCommercial]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshSignal]);

  const selectedModelForSnap = useMemo(
    () => data?.models.find(m => m.id === snapForm.model_id) || null,
    [data?.models, snapForm.model_id]
  );

  const filteredCatalogue = useMemo(() => {
    const q = catQuery.trim().toLowerCase();
    return (data?.models || []).filter(m => {
      if (catCategory && m.category !== catCategory) return false;
      if (!q) return true;
      return (
        m.display_name.toLowerCase().includes(q) ||
        m.provider_model_id.toLowerCase().includes(q) ||
        String(m.provider_code || '').toLowerCase().includes(q) ||
        String(m.description || '').toLowerCase().includes(q)
      );
    });
  }, [data?.models, catQuery, catCategory]);

  const catTotalPages = Math.max(1, Math.ceil(filteredCatalogue.length / catPageSize));
  const safeCatPage = Math.min(catPage, catTotalPages);
  const pagedCatalogue = useMemo(() => {
    const start = (safeCatPage - 1) * catPageSize;
    return filteredCatalogue.slice(start, start + catPageSize);
  }, [filteredCatalogue, safeCatPage]);

  const summaryStats = useMemo(() => {
    const models = data?.models || [];
    const verifiedModels = models.filter(m => m.pricing_verified).length;
    const services = data?.services || [];
    const activeServices = services.filter(s => s.availability_status === 'available').length;
    const activeAssignments = (data?.staff_assignments || []).filter(a => a.status === 'active').length;
    const activeAccounts = (data?.api_accounts || []).filter(a => a.status === 'active').length;
    return {
      totalModels: models.length,
      verifiedModels,
      totalServices: services.length,
      activeServices,
      activeAssignments,
      activeAccounts,
    };
  }, [data]);

  const handleSyncCatalogue = async (providerId: string) => {
    setBusyKey(`sync:${providerId}`);
    setNotice(null);
    try {
      const res = await hacosApi.syncProviderCatalogue(providerId, {
        search: syncSearch,
        limit: Number(syncLimit) || 10,
      });
      setNotice({
        type: res.synced ? 'success' : 'error',
        text: res.message,
      });
      await loadData();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Catalogue sync failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRecordSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapForm.model_id) return;
    setBusyKey('snap');
    setNotice(null);
    try {
      await hacosApi.recordCostSnapshot(snapForm.model_id, {
        pricing_unit: snapForm.pricing_unit,
        pricing_basis: snapForm.pricing_basis,
        cost_currency: snapForm.cost_currency,
        input_cost_usd: Number(snapForm.input_cost_usd) || 0,
        output_cost_usd: Number(snapForm.output_cost_usd) || 0,
        unit_cost_usd: Number(snapForm.unit_cost_usd) || 0,
        pricing_source: snapForm.pricing_source,
        pricing_verified: snapForm.pricing_verified,
        effective_date: snapForm.effective_date,
        pricing_notes: snapForm.pricing_notes,
      });
      setNotice({ type: 'success', text: 'Immutable provider cost snapshot recorded and applied to model.' });
      setSnapForm(prev => ({ ...prev, pricing_notes: '' }));
      await loadData();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to record cost snapshot.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleOpenSnapshotHistory = async (model: HacosAiModel) => {
    setSnapHistoryModel(model);
    setSnapHistoryRows([]);
    setSnapHistoryLoading(true);
    try {
      const res = await hacosApi.getModelCostSnapshots(model.id);
      setSnapHistoryRows(res.snapshots || []);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to load model cost snapshot history.' });
    } finally {
      setSnapHistoryLoading(false);
    }
  };

  const handleDiscoverProviderModels = async () => {
    if (!discoverProviderId) return;
    setDiscoverLoading(true);
    setNotice(null);
    try {
      const res = await hacosApi.discoverProviderModels(discoverProviderId, {
        search: discoverSearch.trim() || undefined,
        limit: 15,
        page: 1,
        persist: true,
      });
      setDiscoveredModels(res.models || []);
      setNotice({
        type: res.synced ? 'success' : 'error',
        text: res.message || `Discovered ${res.models?.length || 0} provider models.`,
      });
      await loadData();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Model discovery failed.' });
    } finally {
      setDiscoverLoading(false);
    }
  };

  const handleSaveAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('assign');
    setNotice(null);
    try {
      await hacosApi.saveStaffAssignment(
        {
          assignment_scope: assignForm.assignment_scope,
          department_code: assignForm.department_code,
          role_slug: assignForm.assignment_scope === 'role' ? assignForm.role_slug : null,
          user_id: assignForm.assignment_scope === 'human_user' ? assignForm.user_id : null,
          ai_employee_id: assignForm.assignment_scope === 'ai_employee' ? assignForm.ai_employee_id : null,
          task_category: assignForm.task_category,
          primary_model_id: assignForm.primary_model_id,
          fallback_model_ids: assignForm.fallback_model_id ? [assignForm.fallback_model_id] : [],
          max_tokens_cap: Number(assignForm.max_tokens_cap) || 8192,
          temperature_cap: Number(assignForm.temperature_cap) || 0.7,
          budget_daily_usd: assignForm.budget_daily_usd !== '' ? Number(assignForm.budget_daily_usd) : null,
          budget_monthly_usd: assignForm.budget_monthly_usd !== '' ? Number(assignForm.budget_monthly_usd) : null,
          daily_request_limit: assignForm.daily_request_limit !== '' ? Number(assignForm.daily_request_limit) : null,
          monthly_request_limit: assignForm.monthly_request_limit !== '' ? Number(assignForm.monthly_request_limit) : null,
          require_human_review: assignForm.require_human_review,
          workflow_step: mapStageToCompatStep(assignForm.workflow_stage),
          workflow_stage: assignForm.workflow_stage,
          staff_selection_reason: assignForm.staff_selection_reason.trim() || undefined,
          status: assignForm.status,
          notes: assignForm.notes,
        },
        assignForm.id || undefined
      );
      setNotice({
        type: 'success',
        text: assignForm.id ? 'Staff model assignment updated.' : 'Staff model assignment created.',
      });
      setAssignForm(prev => ({ ...prev, id: '', notes: '', staff_selection_reason: '' }));
      await loadData();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to save staff model assignment.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('service');
    setNotice(null);
    try {
      await hacosApi.saveCommercialService(
        {
          service_code: serviceForm.service_code,
          service_name: serviceForm.service_name,
          description: serviceForm.description,
          category: serviceForm.category,
          model_id: serviceForm.model_id || null,
          plan_tier: serviceForm.plan_tier,
          package_name: serviceForm.package_name,
          pricing_unit: serviceForm.pricing_unit,
          internal_provider_cost_usd: Number(serviceForm.internal_provider_cost_usd) || 0,
          customer_price_usd: Number(serviceForm.customer_price_usd) || 0,
          customer_price_ngn: Number(serviceForm.customer_price_ngn) || 0,
          min_charge_usd: Number(serviceForm.min_charge_usd) || 0,
          usage_allowance: Number(serviceForm.usage_allowance) || 0,
          usage_limit: serviceForm.usage_limit !== '' ? Number(serviceForm.usage_limit) : null,
          availability_status: serviceForm.availability_status,
          effective_date: serviceForm.effective_date,
          change_reason: serviceForm.change_reason,
        },
        serviceForm.id || undefined
      );
      setNotice({
        type: 'success',
        text: serviceForm.id
          ? 'Commercial tariff updated and new pricing version archived.'
          : 'Commercial service tariff created.',
      });
      setServiceForm(prev => ({
        ...prev,
        id: '',
        service_code: '',
        service_name: '',
        description: '',
        package_name: '',
        change_reason: 'Tariff update',
      }));
      await loadData();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to save commercial service.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('override');
    setNotice(null);
    try {
      await hacosApi.saveCustomerOverride({
        user_id: overrideForm.user_id,
        service_id: overrideForm.service_id,
        custom_price_usd: overrideForm.custom_price_usd !== '' ? Number(overrideForm.custom_price_usd) : null,
        custom_price_ngn: overrideForm.custom_price_ngn !== '' ? Number(overrideForm.custom_price_ngn) : null,
        discount_pct: Number(overrideForm.discount_pct) || 0,
        effective_date: overrideForm.effective_date,
        status: overrideForm.status,
        notes: overrideForm.notes,
      });
      setNotice({ type: 'success', text: 'Customer pricing override saved.' });
      setOverrideForm(prev => ({ ...prev, notes: '' }));
      await loadData();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to save customer pricing override.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveApiAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('account');
    setNotice(null);
    try {
      const allowedCodes = apiAccountForm.allowed_service_codes_text
        .split(',')
        .map(s => s.trim().toUpperCase())
        .filter(Boolean);
      await hacosApi.saveCustomerApiAccount(
        {
          user_id: apiAccountForm.user_id,
          plan_tier: apiAccountForm.plan_tier,
          allowed_service_codes: allowedCodes,
          rpm_limit: Number(apiAccountForm.rpm_limit) || 30,
          daily_request_limit: Number(apiAccountForm.daily_request_limit) || 500,
          monthly_request_limit: Number(apiAccountForm.monthly_request_limit) || 10000,
          monthly_spend_cap_ngn: Number(apiAccountForm.monthly_spend_cap_ngn) || 50000,
          status: apiAccountForm.status,
          notes: apiAccountForm.notes,
        },
        apiAccountForm.id || undefined
      );
      setNotice({ type: 'success', text: 'Customer API account saved.' });
      setApiAccountForm(prev => ({ ...prev, id: '', notes: '' }));
      await loadData();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to save customer API account.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleIssueKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyIssueForm.api_account_id) return;
    setBusyKey('issue_key');
    setNotice(null);
    setCopiedSecret(false);
    try {
      const res = await hacosApi.issueCustomerApiKey(keyIssueForm.api_account_id, {
        key_label: keyIssueForm.key_label,
        rpm_limit_override: keyIssueForm.rpm_limit_override !== '' ? Number(keyIssueForm.rpm_limit_override) : null,
      });
      setOneTimeKeySecret({
        keyLabel: res.api_key.key_label,
        accountCode: res.api_key.account_code,
        plaintext: res.plaintext_key_once,
        warning: res.one_time_secret_warning,
      });
      setNotice({ type: 'success', text: 'SHA-256 hashed API key issued. Copy the plaintext secret now.' });
      await loadData();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to issue API key.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    setBusyKey(`revoke:${keyId}`);
    setNotice(null);
    try {
      await hacosApi.revokeCustomerApiKey(keyId);
      setNotice({ type: 'success', text: 'Customer API key revoked immediately.' });
      await loadData();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to revoke API key.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleEvaluateUsage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usageEvalForm.api_account_id || !usageEvalForm.service_id) return;
    setBusyKey('eval_usage');
    setNotice(null);
    try {
      const res = await hacosApi.executeCommercialUsage({
        api_account_id: usageEvalForm.api_account_id,
        service_id: usageEvalForm.service_id,
        units_consumed: Number(usageEvalForm.units_consumed) || 1,
        mode: usageEvalForm.mode,
        fx_ngn_per_usd: Number(usageEvalForm.fx_ngn_per_usd) || 1600,
        idempotency_key: usageEvalForm.idempotency_key.trim() || undefined,
      });
      if (res.blocked) {
        setNotice({
          type: 'error',
          text: `Dry-run blocked by governance safeguard: ${res.block_reason || 'POLICY_BLOCKED'}${res.idempotent_replay ? ' (Idempotent Replay)' : ''}`,
        });
      } else {
        setNotice({
          type: 'success',
          text: `${res.usage_log.status.toUpperCase()} recorded (${fmtUsd(res.usage_log.customer_selling_price_usd)} / ${fmtNgn(res.usage_log.customer_charged_amount_ngn)})${res.idempotent_replay ? ' [Idempotent Replay]' : ''}`,
        });
      }
      await loadData();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Commercial usage evaluation failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const [pendingGateConfirm, setPendingGateConfirm] = useState<{
    title: string;
    description: string;
    tone: 'danger' | 'primary';
  } | null>(null);

  const handleSaveCeoGate = (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const enablingRisky =
      gateForm.customer_api_access_enabled ||
      gateForm.live_wallet_billing_enabled ||
      !gateForm.runware_standalone_api_blocked;
    setPendingGateConfirm({
      title: 'Confirm CEO Commercialization Gate Update?',
      description: `Apply gate settings: Customer API Access = ${
        gateForm.customer_api_access_enabled ? 'ENABLED' : 'LOCKED OFF'
      }, Live NGN Wallet Billing = ${
        gateForm.live_wallet_billing_enabled ? 'ENABLED' : 'OFF'
      }, Runware Standalone Block = ${
        gateForm.runware_standalone_api_blocked ? 'BLOCKED (SAFE)' : 'UNLOCKED'
      }. Server will verify prerequisites and hash-chain this update in the governance audit ledger.`,
      tone: enablingRisky ? 'danger' : 'primary',
    });
  };

  const confirmSaveCeoGate = async () => {
    setBusyKey('ceo_gate');
    setNotice(null);
    try {
      await hacosApi.updateCommercialAuthorizations({
        customer_api_access_enabled: gateForm.customer_api_access_enabled,
        live_wallet_billing_enabled: gateForm.live_wallet_billing_enabled,
        runware_standalone_api_blocked: gateForm.runware_standalone_api_blocked,
        runware_written_permission_verified: gateForm.runware_written_permission_verified,
        written_permission_reference: gateForm.written_permission_reference,
        terms_review_notes: gateForm.terms_review_notes,
      });
      setNotice({ type: 'success', text: 'CEO Commercialization Authorization Gate updated and hash-chained in audit ledger.' });
      setPendingGateConfirm(null);
      await loadData();
    } catch (err: any) {
      setPendingGateConfirm(null);
      setNotice({ type: 'error', text: err?.message || 'Failed to update CEO commercialization gate.' });
    } finally {
      setBusyKey(null);
    }
  };

  if (!canViewCommercial) {
    return (
      <HacosAccessDeniedView
        title="Commercial AI & Billing Restricted"
        message="Your governance role does not include permission to view commercial tariffs, provider cost snapshots, or customer API billing controls."
      />
    );
  }

  if (loading && !data) {
    return <HacosLoadingState label="Loading Commercial AI & Billing governance workspace..." />;
  }

  if (error || !data) {
    return (
      <HacosErrorState
        message={error || 'Unable to load HACOS Commercial Administration workspace.'}
        onRetry={loadData}
      />
    );
  }

  const gate = data.authorizations;

  return (
    <div className="space-y-5">
      {/* Executive Commercial Posture Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Customer API Gate</p>
          <div className="mt-1.5">
            <HacosStatusBadge
              label={gate.customer_api_access_enabled ? 'ENABLED' : 'LOCKED OFF'}
              tone={gate.customer_api_access_enabled ? 'emerald' : 'red'}
            />
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Live Wallet Billing</p>
          <div className="mt-1.5">
            <HacosStatusBadge
              label={gate.live_wallet_billing_enabled ? 'LIVE NGN DEBIT' : 'DRY-RUN ONLY'}
              tone={gate.live_wallet_billing_enabled ? 'emerald' : 'amber'}
            />
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Runware Resale Lock</p>
          <div className="mt-1.5">
            <HacosStatusBadge
              label={gate.runware_standalone_api_blocked ? 'BLOCKED' : 'PERMITTED'}
              tone={gate.runware_standalone_api_blocked ? 'red' : 'emerald'}
            />
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Verified Models</p>
          <p className="text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {summaryStats.verifiedModels} / {summaryStats.totalModels}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Staff Assignments</p>
          <p className="text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {summaryStats.activeAssignments}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Active Tariffs / Accts</p>
          <p className="text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {summaryStats.activeServices} / {summaryStats.activeAccounts}
          </p>
        </div>
      </div>

      {/* Feedback Banner */}
      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            notice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="p-1 rounded hover:bg-black/5">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* One-time Plaintext API Key Secret Reveal */}
      {oneTimeKeySecret && (
        <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 rounded-2xl p-4 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                One-Time Customer API Key Secret — {oneTimeKeySecret.keyLabel} ({oneTimeKeySecret.accountCode})
              </p>
              <p className="text-xs text-amber-800 dark:text-amber-300">{oneTimeKeySecret.warning}</p>
            </div>
            <button
              type="button"
              onClick={() => setOneTimeKeySecret(null)}
              className="p-1 text-amber-800 dark:text-amber-300 hover:bg-amber-200/40 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="px-3 py-1.5 rounded-lg bg-slate-900 text-emerald-300 text-xs font-mono select-all break-all">
              {oneTimeKeySecret.plaintext}
            </code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(oneTimeKeySecret.plaintext);
                setCopiedSecret(true);
              }}
              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-800"
            >
              {copiedSecret ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedSecret ? 'Copied' : 'Copy Once'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-3">
        {TAB_ITEMS.map(tab => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap ${
                active
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: CATALOGUE SYNC & IMMUTABLE PROVIDER COST SNAPSHOTS */}
      {activeTab === 'catalogue_costs' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Live Provider Catalogue Sync"
            description="Queries live Runware modelSearch when encrypted credentials exist or refreshes catalogue sync timestamps without fabricating prices."
            actions={
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={syncSearch}
                  onChange={e => setSyncSearch(e.target.value)}
                  placeholder="Runware query (e.g. flux)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs w-40"
                />
                <input
                  type="number"
                  min={1}
                  max={25}
                  value={syncLimit}
                  onChange={e => setSyncLimit(e.target.value)}
                  className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs w-16 tabular-nums"
                />
              </div>
            }
          >
            {data.providers.length === 0 ? (
              <HacosEmptyState
                title="No AI Providers Registered"
                description="Register providers under AI Providers & Models before syncing catalogues."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3 font-semibold">Provider</th>
                      <th className="py-2 pr-3 font-semibold">Vendor</th>
                      <th className="py-2 pr-3 font-semibold">API Key</th>
                      <th className="py-2 pr-3 font-semibold">Health</th>
                      <th className="py-2 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.providers.map(p => (
                      <tr key={p.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{p.display_name}</div>
                          <div className="font-mono text-[11px] text-slate-500">{p.provider_code}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {p.vendor_type}
                        </td>
                        <td className="py-2.5 pr-3">
                          <HacosStatusBadge
                            label={p.has_api_key ? p.secret_masked || 'CONFIGURED' : 'NOT SET'}
                            tone={p.has_api_key ? 'emerald' : 'amber'}
                          />
                        </td>
                        <td className="py-2.5 pr-3">
                          <HacosStatusBadge label={p.health_status} tone={toneForStatus(p.health_status)} />
                        </td>
                        <td className="py-2.5 text-right">
                          {canManage && (
                            <button
                              type="button"
                              disabled={busyKey === `sync:${p.id}`}
                              onClick={() => handleSyncCatalogue(p.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50"
                            >
                              <RefreshCw className={`w-3 h-3 ${busyKey === `sync:${p.id}` ? 'animate-spin' : ''}`} />
                              <span>Sync Catalogue</span>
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

          <HacosDataPanel
            title={`Synced Model Catalogue & Schema Inspector (${filteredCatalogue.length})`}
            description="Searchable, paginated view of synced provider models, verification status, pricing basis, and vendor-reported parameter schemas."
            actions={
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={catQuery}
                    onChange={e => {
                      setCatQuery(e.target.value);
                      setCatPage(1);
                    }}
                    placeholder="Filter models..."
                    aria-label="Search synced commercial models"
                    className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 w-44"
                  />
                </div>
                <select
                  value={catCategory}
                  onChange={e => {
                    setCatCategory(e.target.value);
                    setCatPage(1);
                  }}
                  aria-label="Filter synced models by category"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">All Categories</option>
                  <option value="text">text</option>
                  <option value="image">image</option>
                  <option value="video">video</option>
                  <option value="audio_tts">audio_tts</option>
                  <option value="embedding">embedding</option>
                  <option value="multimodal">multimodal</option>
                </select>
              </div>
            }
          >
            {pagedCatalogue.length === 0 ? (
              <HacosEmptyState
                title="No Models Found"
                description="Sync a provider catalogue or adjust your search filter."
              />
            ) : (
              <div className="space-y-3">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 pr-3 font-semibold">Model</th>
                        <th className="py-2 pr-3 font-semibold">Category</th>
                        <th className="py-2 pr-3 font-semibold">Pricing &amp; Verification</th>
                        <th className="py-2 pr-3 font-semibold">Parameters / Sync</th>
                        <th className="py-2 text-right font-semibold">Schema</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {pagedCatalogue.map(m => {
                        const open = expandedCatModelId === m.id;
                        const paramCount = m.supported_parameters?.length ?? 0;
                        return (
                          <React.Fragment key={m.id}>
                            <tr>
                              <td className="py-2.5 pr-3">
                                <div className="font-semibold text-slate-900 dark:text-white">{m.display_name}</div>
                                <div className="font-mono text-[11px] text-slate-500">
                                  {m.provider_model_id} &bull; {m.provider_code}
                                </div>
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-[11px] uppercase">{m.category}</td>
                              <td className="py-2.5 pr-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <HacosStatusBadge
                                    label={m.pricing_verified ? 'VERIFIED' : 'UNVERIFIED'}
                                    tone={m.pricing_verified ? 'emerald' : 'amber'}
                                  />
                                  <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                                    v{m.pricing_version ?? 1} &bull; {m.pricing_basis || m.pricing_unit}
                                  </span>
                                </div>
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                                {paramCount} params &bull; {m.provider_sync_source || 'manual'}
                              </td>
                              <td className="py-2.5 text-right">
                                <div className="inline-flex items-center gap-1.5 justify-end">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenSnapshotHistory(m)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold whitespace-nowrap shrink-0"
                                  >
                                    <span>Snapshots</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setExpandedCatModelId(open ? null : m.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold whitespace-nowrap shrink-0"
                                  >
                                    <Code2 className="w-3 h-3" />
                                    <span>{open ? 'Hide' : 'Inspect'}</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                            {open && (
                              <tr className="bg-slate-50 dark:bg-slate-950/70">
                                <td colSpan={5} className="p-3.5 text-[11px] space-y-2">
                                  {m.description && (
                                    <p className="text-slate-700 dark:text-slate-300">{m.description}</p>
                                  )}
                                  <div className="flex flex-wrap gap-1.5">
                                    {(m.supported_parameters || []).length > 0 ? (
                                      m.supported_parameters!.map(param => (
                                        <span
                                          key={param}
                                          className="px-2 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 font-mono text-[10px]"
                                        >
                                          {param}
                                        </span>
                                      ))
                                    ) : (
                                      <span className="text-slate-500 italic">No schema parameters declared</span>
                                    )}
                                  </div>
                                  {m.model_schema && (
                                    <pre className="p-3 rounded-xl bg-slate-900 text-emerald-300 font-mono text-[10px] overflow-x-auto max-h-48">
                                      {JSON.stringify(m.model_schema, null, 2)}
                                    </pre>
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                  <span className="font-mono text-[11px] text-slate-500">
                    Showing {(safeCatPage - 1) * catPageSize + 1}–{Math.min(safeCatPage * catPageSize, filteredCatalogue.length)} of {filteredCatalogue.length} models (Page {safeCatPage} of {catTotalPages})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safeCatPage <= 1}
                      onClick={() => setCatPage(p => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 inline-flex items-center gap-1 font-semibold"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev</span>
                    </button>
                    <button
                      type="button"
                      disabled={safeCatPage >= catTotalPages}
                      onClick={() => setCatPage(p => Math.min(catTotalPages, p + 1))}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 inline-flex items-center gap-1 font-semibold"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </HacosDataPanel>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {canManage && (
              <HacosDataPanel
                title="Record Immutable Cost Snapshot"
                description="Versioned internal provider cost capture. Keeps unverified catalogue models separated from verified billing baselines."
              >
                <form onSubmit={handleRecordSnapshot} className="space-y-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Model</label>
                    <select
                      value={snapForm.model_id}
                      onChange={e => {
                        const m = data.models.find(x => x.id === e.target.value);
                        setSnapForm(prev => ({
                          ...prev,
                          model_id: e.target.value,
                          pricing_unit: m?.pricing_unit || prev.pricing_unit,
                          input_cost_usd: String(m?.input_cost_usd ?? 0),
                          output_cost_usd: String(m?.output_cost_usd ?? 0),
                          unit_cost_usd: String(m?.unit_cost_usd ?? 0),
                        }));
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {data.models.map(m => (
                        <option key={m.id} value={m.id}>
                          {m.display_name} ({m.provider_code} · v{m.pricing_version ?? 1})
                        </option>
                      ))}
                    </select>
                  </div>
                  {selectedModelForSnap?.supported_parameters && selectedModelForSnap.supported_parameters.length > 0 && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Parameters: {selectedModelForSnap.supported_parameters.join(', ')}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Pricing Unit</label>
                      <input
                        type="text"
                        value={snapForm.pricing_unit}
                        onChange={e => setSnapForm(prev => ({ ...prev, pricing_unit: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Effective Date</label>
                      <input
                        type="date"
                        value={snapForm.effective_date}
                        onChange={e => setSnapForm(prev => ({ ...prev, effective_date: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Input USD</label>
                      <input
                        type="number"
                        step="0.000001"
                        min="0"
                        value={snapForm.input_cost_usd}
                        onChange={e => setSnapForm(prev => ({ ...prev, input_cost_usd: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Output USD</label>
                      <input
                        type="number"
                        step="0.000001"
                        min="0"
                        value={snapForm.output_cost_usd}
                        onChange={e => setSnapForm(prev => ({ ...prev, output_cost_usd: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Unit USD</label>
                      <input
                        type="number"
                        step="0.000001"
                        min="0"
                        value={snapForm.unit_cost_usd}
                        onChange={e => setSnapForm(prev => ({ ...prev, unit_cost_usd: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Cost Source</label>
                      <input
                        type="text"
                        value={snapForm.pricing_source}
                        onChange={e => setSnapForm(prev => ({ ...prev, pricing_source: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <label className="flex items-center gap-2 pt-5 font-semibold text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={snapForm.pricing_verified}
                        onChange={e => setSnapForm(prev => ({ ...prev, pricing_verified: e.target.checked }))}
                      />
                      <span>Verified Rate</span>
                    </label>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Verification Notes</label>
                    <input
                      type="text"
                      value={snapForm.pricing_notes}
                      onChange={e => setSnapForm(prev => ({ ...prev, pricing_notes: e.target.value }))}
                      placeholder="Source invoice / official tariff sheet reference"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyKey === 'snap'}
                    className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
                  >
                    {busyKey === 'snap' ? 'Recording Snapshot...' : 'Record Versioned Snapshot'}
                  </button>
                </form>
              </HacosDataPanel>
            )}

            <div className={canManage ? 'lg:col-span-2' : 'lg:col-span-3'}>
              <HacosDataPanel
                title="Immutable Provider Cost Snapshot Ledger"
                description="Version-stamped audit trail of internal model cost baselines."
              >
                {data.cost_snapshots.length === 0 ? (
                  <HacosEmptyState
                    title="No Cost Snapshots Recorded"
                    description="Record an internal provider cost snapshot to establish verified margin calculations."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                          <th className="py-2 pr-3">Model</th>
                          <th className="py-2 pr-3">Ver</th>
                          <th className="py-2 pr-3">Unit</th>
                          <th className="py-2 pr-3 text-right">In / Out / Unit</th>
                          <th className="py-2 pr-3">Source</th>
                          <th className="py-2">Verified</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {data.cost_snapshots.map(cs => (
                          <tr key={cs.id}>
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold text-slate-900 dark:text-white">{cs.model_name || cs.model_id}</div>
                              <div className="text-[11px] font-mono text-slate-500">{cs.provider_code}</div>
                            </td>
                            <td className="py-2.5 pr-3 font-mono tabular-nums">v{cs.version_number}</td>
                            <td className="py-2.5 pr-3 font-mono text-[11px]">{cs.pricing_unit}</td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                              {fmtUsd(cs.input_cost_usd)} / {fmtUsd(cs.output_cost_usd)} / {fmtUsd(cs.unit_cost_usd)}
                            </td>
                            <td className="py-2.5 pr-3 text-[11px] text-slate-600 dark:text-slate-400">
                              <div>{cs.pricing_source}</div>
                              <div>{cs.effective_date}</div>
                            </td>
                            <td className="py-2.5">
                              <HacosStatusBadge
                                label={cs.pricing_verified ? 'VERIFIED' : 'UNVERIFIED'}
                                tone={cs.pricing_verified ? 'emerald' : 'amber'}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </HacosDataPanel>
            </div>
          </div>

          {snapHistoryModel && (
            <HacosDataPanel
              title={`Cost Snapshot History — ${snapHistoryModel.display_name}`}
              description={`Versioned pricing snapshots recorded for ${snapHistoryModel.provider_model_id}.`}
              actions={
                <button
                  type="button"
                  onClick={() => setSnapHistoryModel(null)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                >
                  Close History
                </button>
              }
            >
              {snapHistoryLoading ? (
                <HacosLoadingState label="Loading model cost snapshot history..." />
              ) : snapHistoryRows.length === 0 ? (
                <HacosEmptyState
                  title="No Snapshots For Model"
                  description="Record a cost snapshot using the form above to lock in verified internal pricing for this model."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 pr-3">Ver</th>
                        <th className="py-2 pr-3">Basis / Unit</th>
                        <th className="py-2 pr-3 text-right">In / Out / Unit USD</th>
                        <th className="py-2 pr-3">Source &amp; Effective</th>
                        <th className="py-2">Verified</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                      {snapHistoryRows.map(cs => (
                        <tr key={cs.id}>
                          <td className="py-2 pr-3 font-mono">v{cs.version_number}</td>
                          <td className="py-2 pr-3 font-mono">{cs.pricing_basis || cs.pricing_unit}</td>
                          <td className="py-2 pr-3 text-right font-mono">
                            {fmtUsd(cs.input_cost_usd)} / {fmtUsd(cs.output_cost_usd)} / {fmtUsd(cs.unit_cost_usd)}
                          </td>
                          <td className="py-2 pr-3 text-slate-600 dark:text-slate-400">
                            {cs.pricing_source} &bull; {cs.effective_date}
                          </td>
                          <td className="py-2">
                            <HacosStatusBadge
                              label={cs.pricing_verified ? 'VERIFIED' : 'UNVERIFIED'}
                              tone={cs.pricing_verified ? 'emerald' : 'amber'}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </HacosDataPanel>
          )}
        </div>
      )}

      {/* TAB 2: INTERNAL STAFF MODEL ASSIGNMENTS (10-STEP WORKFLOW + LIVE RUNWARE/PROVIDER PICKER) */}
      {activeTab === 'staff_assignments' && (
        <div className="space-y-5">
          {canManage && (
            <HacosDataPanel
              title="Discover Provider & Runware Models for Staff Assignment"
              description="Query registered providers (including Runware modelSearch) to discover models and assign one directly to a staff member, role, or AI employee."
              actions={
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={discoverProviderId}
                    onChange={e => setDiscoverProviderId(e.target.value)}
                    aria-label="Provider for model discovery"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {data.providers.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.display_name} ({p.vendor_type})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={discoverSearch}
                    onChange={e => setDiscoverSearch(e.target.value)}
                    placeholder="Search model id or tag..."
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 w-44"
                  />
                  <button
                    type="button"
                    disabled={discoverLoading || !discoverProviderId}
                    onClick={handleDiscoverProviderModels}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>{discoverLoading ? 'Discovering...' : 'Discover Models'}</span>
                  </button>
                </div>
              }
            >
              {discoveredModels.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Run discovery above to fetch available Runware or provider models and pick one into the assignment form below.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {discoveredModels.map(dm => (
                    <div
                      key={dm.id}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-2 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">{dm.display_name}</div>
                        <div className="font-mono text-[10px] text-slate-500 truncate">{dm.provider_model_id}</div>
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <HacosStatusBadge label={dm.category} tone="indigo" />
                          <HacosStatusBadge
                            label={dm.pricing_verified ? 'Cost Verified' : 'Cost Unverified'}
                            tone={dm.pricing_verified ? 'emerald' : 'amber'}
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAssignForm(prev => ({
                            ...prev,
                            primary_model_id: dm.id,
                            task_category: dm.category || prev.task_category,
                            workflow_stage: prev.id ? prev.workflow_stage : 'model_discovered',
                          }));
                          setNotice({
                            type: 'success',
                            text: `Selected ${dm.display_name} (${dm.provider_model_id}) as primary model for assignment.`,
                          });
                        }}
                        className="w-full py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-indigo-600 text-white text-[11px] font-semibold transition"
                      >
                        Select for Staff
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </HacosDataPanel>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {canManage && (
              <HacosDataPanel
                title={assignForm.id ? 'Edit Staff Model Assignment' : 'Assign Model to Staff / Department'}
                description="CEO-controlled 10-step assignment across departments, roles, human console staff, and AI employees."
              >
                <form onSubmit={handleSaveAssignment} className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-1.5 pb-1">
                    {WORKFLOW_STAGES.map(ws => {
                      const active = assignForm.workflow_stage === ws.key;
                      return (
                        <button
                          key={ws.key}
                          type="button"
                          onClick={() =>
                            setAssignForm(prev => ({
                              ...prev,
                              workflow_stage: ws.key,
                              workflow_step: ws.stepCompat,
                            }))
                          }
                          className={`px-2 py-1 rounded-lg border text-[10px] font-semibold truncate text-left ${
                            active
                              ? 'bg-indigo-50 dark:bg-indigo-500/20 border-indigo-400 text-indigo-700 dark:text-indigo-200'
                              : 'border-slate-200 dark:border-slate-800 text-slate-500'
                          }`}
                        >
                          {ws.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold mb-1">Scope</label>
                      <select
                        value={assignForm.assignment_scope}
                        onChange={e =>
                          setAssignForm(prev => ({
                            ...prev,
                            assignment_scope: e.target.value as any,
                          }))
                        }
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="department">Department</option>
                        <option value="role">Governance Role</option>
                        <option value="human_user">Human Staff</option>
                        <option value="ai_employee">AI Employee</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Department</label>
                      <select
                        value={assignForm.department_code}
                        onChange={e => setAssignForm(prev => ({ ...prev, department_code: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        {data.reference_lists.departments.map(d => (
                          <option key={d.dept_code} value={d.dept_code}>
                            {d.dept_code} — {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {assignForm.assignment_scope === 'role' && (
                    <div>
                      <label className="block font-semibold mb-1">Target Role</label>
                      <select
                        value={assignForm.role_slug}
                        onChange={e => setAssignForm(prev => ({ ...prev, role_slug: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        required
                      >
                        <option value="">Select role...</option>
                        {data.reference_lists.roles.map(r => (
                          <option key={r.role_slug} value={r.role_slug}>
                            {r.display_name} ({r.role_slug})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {assignForm.assignment_scope === 'human_user' && (
                    <div>
                      <label className="block font-semibold mb-1">Human Console Staff</label>
                      <select
                        value={assignForm.user_id}
                        onChange={e => setAssignForm(prev => ({ ...prev, user_id: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        required
                      >
                        <option value="">Select staff user...</option>
                        {data.reference_lists.console_users.map(u => (
                          <option key={u.id} value={u.id}>
                            {u.full_name} ({u.role})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {assignForm.assignment_scope === 'ai_employee' && (
                    <div>
                      <label className="block font-semibold mb-1">AI Employee</label>
                      <select
                        value={assignForm.ai_employee_id}
                        onChange={e => setAssignForm(prev => ({ ...prev, ai_employee_id: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        required
                      >
                        <option value="">Select AI employee...</option>
                        {data.reference_lists.ai_employees.map(ae => (
                          <option key={ae.id} value={ae.id}>
                            {ae.display_name} ({ae.employee_code})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="block font-semibold mb-1">Primary Model</label>
                    <select
                      value={assignForm.primary_model_id}
                      onChange={e => setAssignForm(prev => ({ ...prev, primary_model_id: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      required
                    >
                      {data.models.map(m => (
                        <option key={m.id} value={m.id}>
                          {m.display_name} ({m.provider_code} · {m.category})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold mb-1">Fallback Model</label>
                      <select
                        value={assignForm.fallback_model_id}
                        onChange={e => setAssignForm(prev => ({ ...prev, fallback_model_id: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="">None</option>
                        {data.models
                          .filter(m => m.id !== assignForm.primary_model_id)
                          .map(m => (
                            <option key={m.id} value={m.id}>
                              {m.display_name}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Task Category</label>
                      <select
                        value={assignForm.task_category}
                        onChange={e => setAssignForm(prev => ({ ...prev, task_category: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="text">text</option>
                        <option value="image">image</option>
                        <option value="video">video</option>
                        <option value="audio_tts">audio_tts</option>
                        <option value="embedding">embedding</option>
                        <option value="multimodal">multimodal</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="block font-semibold mb-1">Max Tokens</label>
                      <input
                        type="number"
                        min={128}
                        value={assignForm.max_tokens_cap}
                        onChange={e => setAssignForm(prev => ({ ...prev, max_tokens_cap: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Daily USD</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={assignForm.budget_daily_usd}
                        onChange={e => setAssignForm(prev => ({ ...prev, budget_daily_usd: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Monthly USD</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={assignForm.budget_monthly_usd}
                        onChange={e => setAssignForm(prev => ({ ...prev, budget_monthly_usd: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-semibold mb-1">Daily Req Cap</label>
                      <input
                        type="number"
                        min={1}
                        value={assignForm.daily_request_limit}
                        onChange={e => setAssignForm(prev => ({ ...prev, daily_request_limit: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Monthly Req Cap</label>
                      <input
                        type="number"
                        min={1}
                        value={assignForm.monthly_request_limit}
                        onChange={e => setAssignForm(prev => ({ ...prev, monthly_request_limit: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">Staff Selection Rationale</label>
                    <input
                      type="text"
                      value={assignForm.staff_selection_reason}
                      onChange={e => setAssignForm(prev => ({ ...prev, staff_selection_reason: e.target.value }))}
                      placeholder="e.g. Approved Runware Flux Dev model for marketing creative"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold mb-1">Status</label>
                      <select
                        value={assignForm.status}
                        onChange={e => setAssignForm(prev => ({ ...prev, status: e.target.value as any }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="active">active</option>
                        <option value="draft">draft</option>
                        <option value="paused">paused</option>
                        <option value="disabled">disabled</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-2 pt-5 font-semibold">
                      <input
                        type="checkbox"
                        checked={assignForm.require_human_review}
                        onChange={e => setAssignForm(prev => ({ ...prev, require_human_review: e.target.checked }))}
                      />
                      <span>Human Review</span>
                    </label>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={busyKey === 'assign'}
                      className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
                    >
                      {busyKey === 'assign' ? 'Saving...' : assignForm.id ? 'Update Assignment' : 'Save Assignment'}
                    </button>
                    {assignForm.id && (
                      <button
                        type="button"
                        onClick={() => setAssignForm(prev => ({ ...prev, id: '', notes: '', staff_selection_reason: '' }))}
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              </HacosDataPanel>
            )}

            <div className={canManage ? 'lg:col-span-2' : 'lg:col-span-3'}>
              <HacosDataPanel
                title="Active Internal Model Assignments"
                description="Explicit binding of AI models, fallback chains, budgets, and request/token caps for internal teams."
              >
                {data.staff_assignments.length === 0 ? (
                  <HacosEmptyState
                    title="No Staff Assignments Yet"
                    description="Use the guided 10-step assignment workflow to allocate models to departments, roles, staff, or AI employees."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                          <th className="py-2 pr-3">Code / Target</th>
                          <th className="py-2 pr-3">Model</th>
                          <th className="py-2 pr-3">Workflow Stage &amp; Readiness</th>
                          <th className="py-2 pr-3 text-right">USD / Req Caps</th>
                          <th className="py-2 pr-3">Status</th>
                          {canManage && <th className="py-2 text-right">Edit</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {data.staff_assignments.map(a => {
                          const readinessEntries = a.activation_readiness ? Object.values(a.activation_readiness) : [];
                          const readyCount = readinessEntries.filter(Boolean).length;
                          return (
                            <tr key={a.id}>
                              <td className="py-2.5 pr-3">
                                <div className="font-mono font-semibold text-slate-900 dark:text-white">{a.assignment_code}</div>
                                <div className="text-[11px] text-slate-500">
                                  {a.assignment_scope} · {a.department_code}
                                  {a.user_name ? ` (${a.user_name})` : ''}
                                  {a.ai_employee_name ? ` (${a.ai_employee_name})` : ''}
                                  {a.role_slug ? ` (${a.role_slug})` : ''}
                                </div>
                                {a.staff_selection_reason && (
                                  <div className="text-[10px] text-slate-500 truncate max-w-[220px]">
                                    {a.staff_selection_reason}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 pr-3">
                                <div className="font-semibold text-slate-900 dark:text-white">{a.primary_model_name || a.primary_model_id}</div>
                                <div className="text-[11px] font-mono text-slate-500">{a.task_category} · {a.max_tokens_cap} tok</div>
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-[11px]">
                                <div>{a.workflow_stage || a.workflow_step}</div>
                                {readinessEntries.length > 0 && (
                                  <div className="text-[10px] text-slate-500 tabular-nums">
                                    {readyCount}/{readinessEntries.length} checks ready
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                                <div>{fmtUsd(a.budget_daily_usd, 2)} / {fmtUsd(a.budget_monthly_usd, 2)}</div>
                                <div className="text-[10px] text-slate-500">
                                  {a.daily_request_limit ?? '∞'}d / {a.monthly_request_limit ?? '∞'}m req
                                </div>
                              </td>
                              <td className="py-2.5 pr-3">
                                <HacosStatusBadge label={a.status} tone={toneForStatus(a.status)} />
                              </td>
                              {canManage && (
                                <td className="py-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAssignForm({
                                        id: a.id,
                                        assignment_scope: a.assignment_scope,
                                        department_code: a.department_code,
                                        role_slug: a.role_slug || '',
                                        user_id: a.user_id || '',
                                        ai_employee_id: a.ai_employee_id || '',
                                        task_category: a.task_category,
                                        primary_model_id: a.primary_model_id,
                                        fallback_model_id: a.fallback_model_ids[0] || '',
                                        max_tokens_cap: String(a.max_tokens_cap),
                                        temperature_cap: String(a.temperature_cap),
                                        budget_daily_usd: a.budget_daily_usd !== null && a.budget_daily_usd !== undefined ? String(a.budget_daily_usd) : '',
                                        budget_monthly_usd: a.budget_monthly_usd !== null && a.budget_monthly_usd !== undefined ? String(a.budget_monthly_usd) : '',
                                        daily_request_limit: a.daily_request_limit !== null && a.daily_request_limit !== undefined ? String(a.daily_request_limit) : '',
                                        monthly_request_limit: a.monthly_request_limit !== null && a.monthly_request_limit !== undefined ? String(a.monthly_request_limit) : '',
                                        require_human_review: Boolean(a.require_human_review),
                                        workflow_step: a.workflow_step,
                                        workflow_stage: a.workflow_stage || a.workflow_step || 'activated',
                                        staff_selection_reason: a.staff_selection_reason || '',
                                        status: a.status,
                                        notes: a.notes || '',
                                      })
                                    }
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold whitespace-nowrap shrink-0"
                                  >
                                    Edit
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </HacosDataPanel>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CUSTOMER PRICING, TARIFFS & VERSION HISTORY */}
      {activeTab === 'customer_pricing' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {canManage && (
              <HacosDataPanel
                title={serviceForm.id ? 'Update Commercial Service Tariff' : 'Create Commercial AI Service Tariff'}
                description="Internal provider cost and customer selling price remain strictly separated; every update records an immutable version."
              >
                <form onSubmit={handleSaveService} className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold mb-1">Service Code</label>
                      <input
                        type="text"
                        required
                        value={serviceForm.service_code}
                        onChange={e => setServiceForm(prev => ({ ...prev, service_code: e.target.value.toUpperCase() }))}
                        placeholder="AI_CHAT_PRO"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Category</label>
                      <select
                        value={serviceForm.category}
                        onChange={e => setServiceForm(prev => ({ ...prev, category: e.target.value as any }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="text">text</option>
                        <option value="image">image</option>
                        <option value="video">video</option>
                        <option value="audio_tts">audio_tts</option>
                        <option value="embedding">embedding</option>
                        <option value="multimodal">multimodal</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Service Name</label>
                    <input
                      type="text"
                      required
                      value={serviceForm.service_name}
                      onChange={e => setServiceForm(prev => ({ ...prev, service_name: e.target.value }))}
                      placeholder="Hambak Pro Text Inference"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Linked Model</label>
                    <select
                      value={serviceForm.model_id}
                      onChange={e => setServiceForm(prev => ({ ...prev, model_id: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">Unbound / Dynamic</option>
                      {data.models.map(m => (
                        <option key={m.id} value={m.id}>
                          {m.display_name} ({m.provider_code})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="block font-semibold mb-1">Internal Cost $</label>
                      <input
                        type="number"
                        step="0.000001"
                        min="0"
                        value={serviceForm.internal_provider_cost_usd}
                        onChange={e => setServiceForm(prev => ({ ...prev, internal_provider_cost_usd: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Customer Sell $</label>
                      <input
                        type="number"
                        step="0.000001"
                        min="0"
                        value={serviceForm.customer_price_usd}
                        onChange={e => setServiceForm(prev => ({ ...prev, customer_price_usd: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Customer ₦</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={serviceForm.customer_price_ngn}
                        onChange={e => setServiceForm(prev => ({ ...prev, customer_price_ngn: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold mb-1">Min Charge USD</label>
                      <input
                        type="number"
                        step="0.000001"
                        min="0"
                        value={serviceForm.min_charge_usd}
                        onChange={e => setServiceForm(prev => ({ ...prev, min_charge_usd: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Availability</label>
                      <select
                        value={serviceForm.availability_status}
                        onChange={e => setServiceForm(prev => ({ ...prev, availability_status: e.target.value as any }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="paused">paused</option>
                        <option value="available">available</option>
                        <option value="disabled">disabled</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Change Reason</label>
                    <input
                      type="text"
                      value={serviceForm.change_reason}
                      onChange={e => setServiceForm(prev => ({ ...prev, change_reason: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={busyKey === 'service'}
                      className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
                    >
                      {busyKey === 'service' ? 'Saving...' : serviceForm.id ? 'Save New Tariff Version' : 'Create Service Tariff'}
                    </button>
                    {serviceForm.id && (
                      <button
                        type="button"
                        onClick={() => setServiceForm(prev => ({ ...prev, id: '', service_code: '', service_name: '' }))}
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              </HacosDataPanel>
            )}

            <div className={canManage ? 'lg:col-span-2' : 'lg:col-span-3'}>
              <HacosDataPanel
                title="Commercial Service Catalog & Margin Separation"
                description="Side-by-side comparison of internal provider cost vs customer selling tariff and calculated gross margin."
              >
                {data.services.length === 0 ? (
                  <HacosEmptyState
                    title="No Commercial Services Configured"
                    description="Create a commercial AI service tariff to begin pricing and margin governance."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                          <th className="py-2 pr-3">Service</th>
                          <th className="py-2 pr-3 text-right">Internal Cost</th>
                          <th className="py-2 pr-3 text-right">Customer Sell</th>
                          <th className="py-2 pr-3 text-right">Gross Margin</th>
                          <th className="py-2 pr-3">Ver / Status</th>
                          {canManage && <th className="py-2 text-right">Edit</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {data.services.map(s => (
                          <tr key={s.id}>
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold text-slate-900 dark:text-white">{s.service_name}</div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {s.service_code} · {s.provider_code || 'unbound'} · {s.category}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {fmtUsd(s.internal_provider_cost_usd)}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                              <div className="font-semibold text-slate-900 dark:text-white">{fmtUsd(s.customer_price_usd)}</div>
                              <div className="text-[11px] text-slate-500">{fmtNgn(s.customer_price_ngn)}</div>
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                              <div className={s.gross_margin_usd >= 0 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-red-600 font-semibold'}>
                                {fmtUsd(s.gross_margin_usd)} ({s.margin_pct.toFixed(1)}%)
                              </div>
                            </td>
                            <td className="py-2.5 pr-3">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-[11px]">v{s.current_version}</span>
                                <HacosStatusBadge label={s.availability_status} tone={toneForStatus(s.availability_status)} />
                              </div>
                            </td>
                            {canManage && (
                              <td className="py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setServiceForm({
                                      id: s.id,
                                      service_code: s.service_code,
                                      service_name: s.service_name,
                                      description: s.description || '',
                                      category: s.category,
                                      model_id: s.model_id || '',
                                      plan_tier: s.plan_tier,
                                      package_name: s.package_name || '',
                                      pricing_unit: s.pricing_unit,
                                      internal_provider_cost_usd: String(s.internal_provider_cost_usd),
                                      customer_price_usd: String(s.customer_price_usd),
                                      customer_price_ngn: String(s.customer_price_ngn),
                                      min_charge_usd: String(s.min_charge_usd),
                                      usage_allowance: String(s.usage_allowance),
                                      usage_limit: s.usage_limit !== null && s.usage_limit !== undefined ? String(s.usage_limit) : '',
                                      availability_status: s.availability_status,
                                      effective_date: s.effective_date,
                                      change_reason: `Revision from v${s.current_version}`,
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold"
                                >
                                  Edit
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </HacosDataPanel>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <HacosDataPanel
              title="Customer-Specific Pricing Overrides"
              description="Custom discounts or fixed customer tariffs layered safely over standard catalog pricing."
            >
              {canManage && (
                <form onSubmit={handleSaveOverride} className="grid grid-cols-2 gap-2.5 text-xs mb-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <select
                    value={overrideForm.user_id}
                    onChange={e => setOverrideForm(prev => ({ ...prev, user_id: e.target.value }))}
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {data.reference_lists.customer_users.map(u => (
                      <option key={u.id} value={u.id}>
                        {u.full_name} ({u.email})
                      </option>
                    ))}
                  </select>
                  <select
                    value={overrideForm.service_id}
                    onChange={e => setOverrideForm(prev => ({ ...prev, service_id: e.target.value }))}
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {data.services.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.service_code} — {s.service_name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="95"
                    value={overrideForm.discount_pct}
                    onChange={e => setOverrideForm(prev => ({ ...prev, discount_pct: e.target.value }))}
                    placeholder="Discount %"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={overrideForm.custom_price_ngn}
                    onChange={e => setOverrideForm(prev => ({ ...prev, custom_price_ngn: e.target.value }))}
                    placeholder="Custom Price NGN (optional)"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                  />
                  <input
                    type="text"
                    value={overrideForm.notes}
                    onChange={e => setOverrideForm(prev => ({ ...prev, notes: e.target.value }))}
                    placeholder="Reason / Agreement Ref"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <button
                    type="submit"
                    disabled={busyKey === 'override' || data.services.length === 0}
                    className="px-3 py-2 rounded-xl bg-slate-900 dark:bg-indigo-600 text-white font-semibold disabled:opacity-50"
                  >
                    {busyKey === 'override' ? 'Saving...' : 'Save Customer Override'}
                  </button>
                </form>
              )}
              {data.customer_overrides.length === 0 ? (
                <p className="text-xs text-slate-500">No customer-specific tariff overrides configured.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-1.5 pr-3">Customer</th>
                        <th className="py-1.5 pr-3">Service</th>
                        <th className="py-1.5 pr-3 text-right">Discount / NGN</th>
                        <th className="py-1.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.customer_overrides.map(ov => (
                        <tr key={ov.id}>
                          <td className="py-2 pr-3">{ov.customer_name || ov.customer_email || ov.user_id}</td>
                          <td className="py-2 pr-3 font-mono">{ov.service_code}</td>
                          <td className="py-2 pr-3 text-right font-mono tabular-nums">
                            {ov.discount_pct}% {ov.custom_price_ngn ? `· ${fmtNgn(ov.custom_price_ngn)}` : ''}
                          </td>
                          <td className="py-2">
                            <HacosStatusBadge label={ov.status} tone={toneForStatus(ov.status)} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </HacosDataPanel>

            <HacosDataPanel
              title="Immutable Pricing Version History"
              description="Append-only record of every commercial tariff change."
            >
              {data.pricing_versions.length === 0 ? (
                <p className="text-xs text-slate-500">No tariff versions logged yet.</p>
              ) : (
                <div className="overflow-x-auto max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-1.5 pr-3">Service</th>
                        <th className="py-1.5 pr-3">Ver</th>
                        <th className="py-1.5 pr-3 text-right">Cost / Sell</th>
                        <th className="py-1.5">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.pricing_versions.map(pv => (
                        <tr key={pv.id}>
                          <td className="py-2 pr-3 font-mono font-semibold">{pv.service_code}</td>
                          <td className="py-2 pr-3 font-mono tabular-nums">v{pv.version_number}</td>
                          <td className="py-2 pr-3 text-right font-mono tabular-nums">
                            {fmtUsd(pv.internal_provider_cost_usd)} → {fmtUsd(pv.customer_price_usd)} ({fmtNgn(pv.customer_price_ngn)})
                          </td>
                          <td className="py-2 text-slate-600 dark:text-slate-400">{pv.change_reason || pv.effective_date}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </HacosDataPanel>
          </div>
        </div>
      )}

      {/* TAB 4: CUSTOMER API ACCOUNTS, HASHED KEYS & USAGE / BILLING LEDGER */}
      {activeTab === 'api_billing' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {canManage && (
              <HacosDataPanel
                title="Provision / Update Customer API Account"
                description="Rate limits, spend caps, and service allowlists per customer wallet."
              >
                <form onSubmit={handleSaveApiAccount} className="space-y-3 text-xs">
                  <div>
                    <label className="block font-semibold mb-1">Customer User</label>
                    <select
                      value={apiAccountForm.user_id}
                      onChange={e => setApiAccountForm(prev => ({ ...prev, user_id: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {data.reference_lists.customer_users.map(u => (
                        <option key={u.id} value={u.id}>
                          {u.full_name} ({fmtNgn(u.wallet_balance)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold mb-1">Plan Tier</label>
                      <input
                        type="text"
                        value={apiAccountForm.plan_tier}
                        onChange={e => setApiAccountForm(prev => ({ ...prev, plan_tier: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Status</label>
                      <select
                        value={apiAccountForm.status}
                        onChange={e => setApiAccountForm(prev => ({ ...prev, status: e.target.value as any }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="disabled">disabled</option>
                        <option value="active">active</option>
                        <option value="suspended">suspended</option>
                        <option value="revoked">revoked</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block font-semibold mb-1">RPM</label>
                      <input
                        type="number"
                        min={1}
                        value={apiAccountForm.rpm_limit}
                        onChange={e => setApiAccountForm(prev => ({ ...prev, rpm_limit: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Daily Req</label>
                      <input
                        type="number"
                        min={1}
                        value={apiAccountForm.daily_request_limit}
                        onChange={e => setApiAccountForm(prev => ({ ...prev, daily_request_limit: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Cap (NGN)</label>
                      <input
                        type="number"
                        min={0}
                        value={apiAccountForm.monthly_spend_cap_ngn}
                        onChange={e => setApiAccountForm(prev => ({ ...prev, monthly_spend_cap_ngn: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Allowed Service Codes (comma separated, blank = all)</label>
                    <input
                      type="text"
                      value={apiAccountForm.allowed_service_codes_text}
                      onChange={e => setApiAccountForm(prev => ({ ...prev, allowed_service_codes_text: e.target.value }))}
                      placeholder="AI_CHAT_PRO, AI_DOC_OCR"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyKey === 'account'}
                    className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
                  >
                    {busyKey === 'account' ? 'Saving...' : 'Save Customer API Account'}
                  </button>
                </form>
              </HacosDataPanel>
            )}

            {canManage && (
              <HacosDataPanel
                title="Issue SHA-256 Hashed API Key"
                description="Plaintext key is shown exactly once on creation and never stored or retrievable later."
              >
                <form onSubmit={handleIssueKey} className="space-y-3 text-xs">
                  <div>
                    <label className="block font-semibold mb-1">Customer API Account</label>
                    <select
                      value={keyIssueForm.api_account_id}
                      onChange={e => setKeyIssueForm(prev => ({ ...prev, api_account_id: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      required
                    >
                      <option value="">Select API account...</option>
                      {data.api_accounts.map(acc => (
                        <option key={acc.id} value={acc.id}>
                          {acc.account_code} — {acc.customer_name || acc.customer_email}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Key Label</label>
                    <input
                      type="text"
                      required
                      value={keyIssueForm.key_label}
                      onChange={e => setKeyIssueForm(prev => ({ ...prev, key_label: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">RPM Override (optional)</label>
                    <input
                      type="number"
                      min={1}
                      value={keyIssueForm.rpm_limit_override}
                      onChange={e => setKeyIssueForm(prev => ({ ...prev, rpm_limit_override: e.target.value }))}
                      placeholder="Inherit account RPM"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyKey === 'issue_key' || data.api_accounts.length === 0}
                    className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white font-semibold disabled:opacity-50"
                  >
                    {busyKey === 'issue_key' ? 'Issuing Key...' : 'Generate Hashed Key'}
                  </button>
                </form>
              </HacosDataPanel>
            )}

            {canManage && (
              <HacosDataPanel
                title="Dry-Run & Billing Safeguard Evaluator"
                description="Tests pricing, Runware standalone lock, CEO gate, idempotency, and atomic NGN wallet debit."
              >
                <form onSubmit={handleEvaluateUsage} className="space-y-3 text-xs">
                  <div>
                    <label className="block font-semibold mb-1">API Account</label>
                    <select
                      value={usageEvalForm.api_account_id}
                      onChange={e => setUsageEvalForm(prev => ({ ...prev, api_account_id: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      required
                    >
                      <option value="">Select API account...</option>
                      {data.api_accounts.map(acc => (
                        <option key={acc.id} value={acc.id}>
                          {acc.account_code} ({acc.status})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Commercial Service</label>
                    <select
                      value={usageEvalForm.service_id}
                      onChange={e => setUsageEvalForm(prev => ({ ...prev, service_id: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      required
                    >
                      <option value="">Select service...</option>
                      {data.services.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.service_code} ({s.availability_status})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block font-semibold mb-1">Units</label>
                      <input
                        type="number"
                        min={1}
                        value={usageEvalForm.units_consumed}
                        onChange={e => setUsageEvalForm(prev => ({ ...prev, units_consumed: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Mode</label>
                      <select
                        value={usageEvalForm.mode}
                        onChange={e => setUsageEvalForm(prev => ({ ...prev, mode: e.target.value as any }))}
                        className="w-full px-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="dry_run">dry_run</option>
                        <option value="live_charge">live_charge</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">NGN/USD</label>
                      <input
                        type="number"
                        min={100}
                        value={usageEvalForm.fx_ngn_per_usd}
                        onChange={e => setUsageEvalForm(prev => ({ ...prev, fx_ngn_per_usd: e.target.value }))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Idempotency Key (optional)</label>
                    <input
                      type="text"
                      value={usageEvalForm.idempotency_key}
                      onChange={e => setUsageEvalForm(prev => ({ ...prev, idempotency_key: e.target.value }))}
                      placeholder="idem-check-001"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyKey === 'eval_usage' || data.api_accounts.length === 0 || data.services.length === 0}
                    className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
                  >
                    {busyKey === 'eval_usage' ? 'Evaluating...' : 'Run Commercial Evaluation'}
                  </button>
                </form>
              </HacosDataPanel>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <HacosDataPanel title="Customer API Accounts" description="Provisioned customer wallet billing profiles and quotas.">
              {data.api_accounts.length === 0 ? (
                <HacosEmptyState title="No API Accounts" description="Provision an account to bind customer wallet quotas." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 pr-3">Account</th>
                        <th className="py-2 pr-3 text-right">Wallet</th>
                        <th className="py-2 pr-3 text-right">Quotas</th>
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.api_accounts.map(acc => (
                        <tr key={acc.id}>
                          <td className="py-2 pr-3">
                            <div className="font-mono font-semibold text-slate-900 dark:text-white">{acc.account_code}</div>
                            <div className="text-[11px] text-slate-500">{acc.customer_name || acc.customer_email}</div>
                          </td>
                          <td className="py-2 pr-3 text-right font-mono tabular-nums">{fmtNgn(acc.user_wallet_balance)}</td>
                          <td className="py-2 pr-3 text-right font-mono text-[11px] tabular-nums">
                            {acc.rpm_limit} rpm / {acc.daily_request_limit} day
                          </td>
                          <td className="py-2">
                            <HacosStatusBadge label={acc.status} tone={toneForStatus(acc.status)} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </HacosDataPanel>

            <HacosDataPanel title="Issued API Keys (Masked)" description="Only SHA-256 digests exist server-side; plaintext secrets are never stored.">
              {data.api_keys.length === 0 ? (
                <HacosEmptyState title="No API Keys Issued" description="Issue a hashed key for an API account when authorized." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 pr-3">Label / Account</th>
                        <th className="py-2 pr-3">Masked Secret</th>
                        <th className="py-2 pr-3">Status</th>
                        {canManage && <th className="py-2 text-right">Action</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.api_keys.map(k => (
                        <tr key={k.id}>
                          <td className="py-2 pr-3">
                            <div className="font-semibold text-slate-900 dark:text-white">{k.key_label}</div>
                            <div className="font-mono text-[11px] text-slate-500">{k.account_code}</div>
                          </td>
                          <td className="py-2 pr-3 font-mono text-[11px]">{k.secret_masked}</td>
                          <td className="py-2 pr-3">
                            <HacosStatusBadge label={k.status} tone={toneForStatus(k.status)} />
                          </td>
                          {canManage && (
                            <td className="py-2 text-right">
                              {k.status === 'active' && (
                                <button
                                  type="button"
                                  disabled={busyKey === `revoke:${k.id}`}
                                  onClick={() => handleRevokeKey(k.id)}
                                  className="px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 text-[11px] font-semibold hover:bg-red-100"
                                >
                                  Revoke
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </HacosDataPanel>
          </div>

          <HacosDataPanel
            title="Commercial API Usage & 5-Way Accounting Ledger"
            description="Tracks internal provider cost, customer USD price, NGN wallet debit, gross margin, and safeguard block reasons."
          >
            {data.usage_logs.length === 0 ? (
              <HacosEmptyState title="No Commercial Usage Events" description="Run a dry-run evaluation or authorized call to log commercial usage." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 pr-3">Request / Service</th>
                      <th className="py-2 pr-3 text-right">Units</th>
                      <th className="py-2 pr-3 text-right">Internal Cost</th>
                      <th className="py-2 pr-3 text-right">Customer USD</th>
                      <th className="py-2 pr-3 text-right">Charged NGN</th>
                      <th className="py-2 pr-3 text-right">Gross Margin</th>
                      <th className="py-2">Status / Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.usage_logs.map(ul => (
                      <tr key={ul.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-mono font-semibold text-slate-900 dark:text-white">{ul.service_code}</div>
                          <div className="text-[11px] text-slate-500 font-mono">{ul.account_code} · {ul.request_id}</div>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{ul.units_consumed}</td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{fmtUsd(ul.internal_provider_cost_usd)}</td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{fmtUsd(ul.customer_selling_price_usd)}</td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold">{fmtNgn(ul.customer_charged_amount_ngn)}</td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                          {fmtUsd(ul.gross_margin_usd)}
                        </td>
                        <td className="py-2.5">
                          <div className="flex flex-col gap-1">
                            <HacosStatusBadge label={ul.status} tone={toneForStatus(ul.status)} />
                            {ul.block_reason && (
                              <span className="text-[10px] font-mono text-red-600 dark:text-red-400">{ul.block_reason}</span>
                            )}
                          </div>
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

      {/* TAB 5: CEO COMMERCIALIZATION AUTHORIZATION GATE & RUNWARE SAFEGUARD */}
      {activeTab === 'ceo_gate' && (
        <HacosDataPanel
          title="Owner / CEO Commercialization Safeguard Gate"
          description="Fail-closed commercial locks enforced on every API evaluation and Runware standalone resale check. Only Primary Super Admin CEO may alter."
        >
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 p-4 flex items-start gap-3 text-xs">
              <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
              <div className="space-y-1 text-amber-900 dark:text-amber-200">
                <p className="font-bold">Mandatory Legal & Technical Safeguard</p>
                <p>
                  By default, Customer API access and live NGN wallet billing remain OFF, and standalone Runware API resale is hard-blocked
                  (`RUNWARE_RESALE_LOCK_ENFORCED`) unless explicit written consent from Runware is verified with an audit reference ID (minimum 8 characters) and authorized by the Primary Super Admin CEO.
                </p>
              </div>
            </div>

            {!isPrimaryCeo && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-400">
                <Lock className="w-4 h-4 shrink-0" />
                <span>Read-only view: Only the Primary Super Admin CEO can modify commercialization authorization gates.</span>
              </div>
            )}

            {data.prerequisites && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                {(
                  [
                    { key: 'customer_api_access_enabled', title: 'Customer API Prerequisites' },
                    { key: 'live_wallet_billing_enabled', title: 'Live Wallet Billing Prerequisites' },
                    { key: 'runware_standalone_api_blocked', title: 'Runware Unlock Prerequisites' },
                  ] as const
                ).map(item => {
                  const st = data.prerequisites?.[item.key];
                  if (!st) return null;
                  return (
                    <div
                      key={item.key}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 dark:text-white">{item.title}</span>
                        <HacosStatusBadge
                          label={st.ready ? 'Ready' : `Blocked (${st.missing.length})`}
                          tone={st.ready ? 'emerald' : 'red'}
                        />
                      </div>
                      <div className="space-y-1">
                        {st.checks.map(chk => (
                          <div key={chk.key} className="flex items-start gap-1.5 text-[11px]">
                            {chk.met ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                            )}
                            <span className={chk.met ? 'text-slate-700 dark:text-slate-300' : 'text-red-700 dark:text-red-300'}>
                              {chk.label}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <form onSubmit={handleSaveCeoGate} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60">
                  <input
                    type="checkbox"
                    disabled={!isPrimaryCeo}
                    checked={gateForm.customer_api_access_enabled}
                    onChange={e => setGateForm(prev => ({ ...prev, customer_api_access_enabled: e.target.checked }))}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">Enable Customer Commercial API Access</div>
                    <div className="text-slate-500 mt-0.5">Allows external customer API keys to pass the master commercialization gate.</div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60">
                  <input
                    type="checkbox"
                    disabled={!isPrimaryCeo}
                    checked={gateForm.live_wallet_billing_enabled}
                    onChange={e => setGateForm(prev => ({ ...prev, live_wallet_billing_enabled: e.target.checked }))}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">Enable Live NGN Wallet Billing</div>
                    <div className="text-slate-500 mt-0.5">Permits atomic NGN WalletService debits on commercial API usage.</div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60">
                  <input
                    type="checkbox"
                    disabled={!isPrimaryCeo}
                    checked={gateForm.runware_standalone_api_blocked}
                    onChange={e => setGateForm(prev => ({ ...prev, runware_standalone_api_blocked: e.target.checked }))}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">Block Standalone Runware API Resale</div>
                    <div className="text-slate-500 mt-0.5">Recommended ON unless Runware written resale permission is on file.</div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60">
                  <input
                    type="checkbox"
                    disabled={!isPrimaryCeo}
                    checked={gateForm.runware_written_permission_verified}
                    onChange={e =>
                      setGateForm(prev => ({ ...prev, runware_written_permission_verified: e.target.checked }))
                    }
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">Runware Written Permission Verified</div>
                    <div className="text-slate-500 mt-0.5">Attests legal written Runware approval exists before unblocking resale.</div>
                  </div>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Written Permission Reference ID (min 8 chars to unblock)</label>
                  <input
                    type="text"
                    disabled={!isPrimaryCeo}
                    value={gateForm.written_permission_reference}
                    onChange={e => setGateForm(prev => ({ ...prev, written_permission_reference: e.target.value }))}
                    placeholder="RUNWARE-CONTRACT-2026-..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Terms Review & Governance Notes</label>
                  <input
                    type="text"
                    disabled={!isPrimaryCeo}
                    value={gateForm.terms_review_notes}
                    onChange={e => setGateForm(prev => ({ ...prev, terms_review_notes: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500">
                  Last Approved By: {gate.approved_by_ceo_name || 'Default Initialization'}{' '}
                  {gate.approved_at ? `· ${gate.approved_at}` : ''}
                </div>
                {isPrimaryCeo && (
                  <button
                    type="submit"
                    disabled={busyKey === 'ceo_gate'}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    <span>{busyKey === 'ceo_gate' ? 'Updating Gate...' : 'Save CEO Commercialization Gate'}</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </HacosDataPanel>
      )}

      {/* TAB 6: PHASE Q — INBOUND PUBLIC API GATEWAY */}
      {activeTab === 'public_gateway' && (
        <HacosPublicGatewayTab
          canManage={canManage}
          isPrimaryCeo={isPrimaryCeo}
          apiAccounts={data.api_accounts}
          apiKeys={data.api_keys}
          refreshSignal={refreshSignal}
          onOneTimeSecret={secret => {
            setCopiedSecret(false);
            setOneTimeKeySecret(secret);
          }}
          onNotice={setNotice}
        />
      )}

      {/* TAB 7: PHASE S — BILLING, USAGE & COMMERCIAL MANAGEMENT */}
      {activeTab === 'commercial_billing' && (
        <HacosCommercialBillingTab
          canManage={canManage}
          apiAccounts={data.api_accounts}
          refreshSignal={refreshSignal}
          onNotice={setNotice}
        />
      )}

      <HacosConfirmDialog
        open={pendingGateConfirm !== null}
        title={pendingGateConfirm?.title || ''}
        description={pendingGateConfirm?.description || ''}
        tone={pendingGateConfirm?.tone || 'primary'}
        loading={busyKey === 'ceo_gate'}
        onCancel={() => setPendingGateConfirm(null)}
        onConfirm={confirmSaveCeoGate}
      />
    </div>
  );
}

export default HacosCommercialPage;
