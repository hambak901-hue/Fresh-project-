/**
 * @file src/pages/admin/hacos/HacosAiProvidersPage.tsx
 * Phase E — Encrypted Multi-Provider Registry, TLS Health Probes, Dynamic Model Registry & Department Model Policies.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Cpu,
  Server,
  Plus,
  ShieldCheck,
  Activity,
  X,
  Loader2,
  KeyRound,
  Layers,
  Play,
  RefreshCw,
  Zap,
  CheckCircle2,
  AlertTriangle,
  Route,
  Trash2,
  ArrowUp,
  Search,
  ChevronLeft,
  ChevronRight,
  Code2,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosAiEmployee,
  HacosAiModel,
  HacosAiProvider,
  HacosAiRoutingRule,
  HacosDepartment,
  HacosDepartmentModelPolicy,
  HacosGatewayAdapterCapability,
  HacosGatewayExecuteResponse,
  HacosGatewayJob,
  HacosProviderCostSnapshot,
  HacosRoutingSimulationResult,
  HacosRoutingStrategy,
  HacosStaffModelAssignment,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import {
  HacosAccessDeniedView,
  HacosEmptyState,
  HacosErrorState,
  HacosLoadingState,
} from '../../../components/hacos/HacosStateViews';

interface HacosAiProvidersPageProps {
  actor: HacosActorContext;
  refreshSignal: number;
}

type ProviderSubTab = 'providers' | 'models' | 'policies' | 'gateway';

const MODALITY_OPTIONS = ['text', 'image', 'video', 'audio', 'json', 'document'] as const;

export function HacosAiProvidersPage({ actor, refreshSignal }: HacosAiProvidersPageProps) {
  const [subTab, setSubTab] = useState<ProviderSubTab>('providers');
  const [providers, setProviders] = useState<HacosAiProvider[]>([]);
  const [models, setModels] = useState<HacosAiModel[]>([]);
  const [policies, setPolicies] = useState<HacosDepartmentModelPolicy[]>([]);
  const [routingRules, setRoutingRules] = useState<HacosAiRoutingRule[]>([]);
  const [aiEmployees, setAiEmployees] = useState<HacosAiEmployee[]>([]);
  const [departments, setDepartments] = useState<HacosDepartment[]>([]);
  const [adapters, setAdapters] = useState<HacosGatewayAdapterCapability[]>([]);
  const [gatewayJobs, setGatewayJobs] = useState<HacosGatewayJob[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [testingModelId, setTestingModelId] = useState<string | null>(null);

  const canViewModels = hasHacosPermission(actor, 'hacos.models.view');
  const canManageProviders = hasHacosPermission(actor, 'hacos.providers.manage');
  const canManageModels = hasHacosPermission(actor, 'hacos.models.manage');

  // Paginated Model Catalogue filters & schema inspector
  const [modelSearch, setModelSearch] = useState('');
  const [modelCatFilter, setModelCatFilter] = useState('');
  const [modelProvFilter, setModelProvFilter] = useState('');
  const [modelPage, setModelPage] = useState(1);
  const [modelLimit, setModelLimit] = useState(10);
  const [pagedModels, setPagedModels] = useState<HacosAiModel[]>([]);
  const [modelsTotal, setModelsTotal] = useState(0);
  const [modelsTotalPages, setModelsTotalPages] = useState(1);
  const [modelsPageLoading, setModelsPageLoading] = useState(false);
  const [expandedSchemaId, setExpandedSchemaId] = useState<string | null>(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailModel, setDetailModel] = useState<HacosAiModel | null>(null);
  const [detailSnapshots, setDetailSnapshots] = useState<HacosProviderCostSnapshot[]>([]);
  const [detailAssignments, setDetailAssignments] = useState<HacosStaffModelAssignment[]>([]);
  const [verifyingCap, setVerifyingCap] = useState(false);
  const [capSourceInput, setCapSourceInput] = useState('ceo_schema_review');

  // Provider Modal
  const [provModalOpen, setProvModalOpen] = useState(false);
  const [editingProv, setEditingProv] = useState<HacosAiProvider | null>(null);
  const [pCode, setPCode] = useState('');
  const [pName, setPName] = useState('');
  const [pVendor, setPVendor] = useState('openai_compatible');
  const [pBaseUrl, setPBaseUrl] = useState('https://');
  const [pAuthMode, setPAuthMode] = useState<'bearer' | 'header_key' | 'query_key' | 'none'>('bearer');
  const [pAuthHeader, setPAuthHeader] = useState('Authorization');
  const [pApiKey, setPApiKey] = useState('');
  const [pRpm, setPRpm] = useState(60);
  const [pTpm, setPTpm] = useState(120000);
  const [pTimeout, setPTimeout] = useState(30);
  const [pRetention, setPRetention] = useState('Zero training retention');
  const [pStatus, setPStatus] = useState<'active' | 'paused' | 'disabled'>('active');
  const [pSaving, setPSaving] = useState(false);

  // Model Modal — Strict Zero-Invention Defaults (never pre-populate unverified pricing/capabilities)
  const [mdlModalOpen, setMdlModalOpen] = useState(false);
  const [editingMdl, setEditingMdl] = useState<HacosAiModel | null>(null);
  const [mProviderId, setMProviderId] = useState('');
  const [mModelId, setMModelId] = useState('');
  const [mDisplayName, setMDisplayName] = useState('');
  const [mCategory, setMCategory] = useState<HacosAiModel['category']>('text');
  const [mCapabilities, setMCapabilities] = useState('');
  const [mInputMods, setMInputMods] = useState<string[]>([]);
  const [mOutputMods, setMOutputMods] = useState<string[]>([]);
  const [mContext, setMContext] = useState(0);
  const [mMaxIn, setMMaxIn] = useState(0);
  const [mMaxOut, setMMaxOut] = useState(0);
  const [mPricingUnit, setMPricingUnit] = useState('per_1m_tokens');
  const [mInCost, setMInCost] = useState(0);
  const [mOutCost, setMOutCost] = useState(0);
  const [mUnitCost, setMUnitCost] = useState(0);
  const [mPricingNotes, setMPricingNotes] = useState('');
  const [mPricingVerified, setMPricingVerified] = useState(false);
  const [mRpmLimit, setMRpmLimit] = useState('');
  const [mTpmLimit, setMTpmLimit] = useState('');
  const [mDailyReqLimit, setMDailyReqLimit] = useState('');
  const [mMonthlyReqLimit, setMMonthlyReqLimit] = useState('');
  const [mToolCall, setMToolCall] = useState(false);
  const [mStructOut, setMStructOut] = useState(false);
  const [mIsDefault, setMIsDefault] = useState(false);
  const [mAvail, setMAvail] = useState<HacosAiModel['availability_status']>('available');
  const [mStatus, setMStatus] = useState<HacosAiModel['status']>('active');
  const [mSaving, setMSaving] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    tone: 'red' | 'amber';
    onConfirm: () => Promise<void> | void;
  } | null>(null);

  // Routing Rule Modal (Task / Department / Employee Routing & Multi-Fallback)
  const [rrModalOpen, setRrModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<HacosAiRoutingRule | null>(null);
  const [rrCode, setRrCode] = useState('');
  const [rrName, setRrName] = useState('');
  const [rrPriority, setRrPriority] = useState(100);
  const [rrDept, setRrDept] = useState('*');
  const [rrEmployeeId, setRrEmployeeId] = useState('');
  const [rrTaskType, setRrTaskType] = useState('*');
  const [rrCategory, setRrCategory] = useState<HacosAiRoutingRule['task_category']>('text');
  const [rrStrategy, setRrStrategy] = useState<HacosRoutingStrategy>('priority_order');
  const [rrPrimaryModelId, setRrPrimaryModelId] = useState('');
  const [rrFallbackIds, setRrFallbackIds] = useState<string[]>([]);
  const [rrAddFallbackId, setRrAddFallbackId] = useState('');
  const [rrReqCaps, setRrReqCaps] = useState('');
  const [rrReqInMods, setRrReqInMods] = useState('');
  const [rrReqOutMods, setRrReqOutMods] = useState('');
  const [rrReqTools, setRrReqTools] = useState(false);
  const [rrReqStruct, setRrReqStruct] = useState(false);
  const [rrMaxTokens, setRrMaxTokens] = useState(8192);
  const [rrTemp, setRrTemp] = useState(0.7);
  const [rrStatus, setRrStatus] = useState<HacosAiRoutingRule['status']>('active');
  const [rrSaving, setRrSaving] = useState(false);

  // Routing Simulator State
  const [simCategory, setSimCategory] = useState<HacosAiModel['category']>('text');
  const [simDept, setSimDept] = useState('OPS');
  const [simEmployeeId, setSimEmployeeId] = useState('');
  const [simTaskType, setSimTaskType] = useState('');
  const [simCaps, setSimCaps] = useState('');
  const [simReqTools, setSimReqTools] = useState(false);
  const [simReqStruct, setSimReqStruct] = useState(false);
  const [simRunning, setSimRunning] = useState(false);
  const [simResult, setSimResult] = useState<HacosRoutingSimulationResult | null>(null);

  // Department Policy Form
  const [polDept, setPolDept] = useState('OPS');
  const [polCat, setPolCat] = useState('text');
  const [polPrimary, setPolPrimary] = useState('');
  const [polFallback, setPolFallback] = useState('');
  const [polMaxTokens, setPolMaxTokens] = useState(4096);
  const [polTemp, setPolTemp] = useState(0.7);
  const [polReview, setPolReview] = useState(true);
  const [polStatus, setPolStatus] = useState<'active' | 'paused'>('active');
  const [polSaving, setPolSaving] = useState(false);

  // Gateway Sandbox Form
  const [gwDept, setGwDept] = useState('OPS');
  const [gwCategory, setGwCategory] = useState<'text' | 'image' | 'video' | 'audio_tts' | 'embedding' | 'multimodal'>('text');
  const [gwTaskType, setGwTaskType] = useState('');
  const [gwModelId, setGwModelId] = useState('');
  const [gwPrompt, setGwPrompt] = useState('Summarize Q4 operational readiness in 2 concise bullet points.');
  const [gwWidth, setGwWidth] = useState(1024);
  const [gwHeight, setGwHeight] = useState(1024);
  const [gwOutputFormat, setGwOutputFormat] = useState<'PNG' | 'JPG' | 'WEBP'>('PNG');
  const [gwOutputType, setGwOutputType] = useState<'base64Data' | 'dataURI' | 'URL'>('base64Data');
  const [gwDuration, setGwDuration] = useState(5);
  const [gwSimError, setGwSimError] = useState('');
  const [gwRunning, setGwRunning] = useState(false);
  const [gwPollingUuid, setGwPollingUuid] = useState<string | null>(null);
  const [gwResult, setGwResult] = useState<HacosGatewayExecuteResponse | null>(null);

  const loadPagedModels = useCallback(async () => {
    if (!canViewModels) return;
    setModelsPageLoading(true);
    try {
      const res = await hacosApi.getModels({
        category: modelCatFilter || undefined,
        provider_id: modelProvFilter || undefined,
        q: modelSearch.trim() || undefined,
        page: modelPage,
        limit: modelLimit,
      });
      setPagedModels(res.models || []);
      setModelsTotal(res.total ?? (res.models || []).length);
      setModelsTotalPages(res.total_pages ?? 1);
    } catch {
      // Fall back to already loaded list cleanly
    } finally {
      setModelsPageLoading(false);
    }
  }, [canViewModels, modelCatFilter, modelProvFilter, modelSearch, modelPage, modelLimit]);

  const loadAll = useCallback(async () => {
    if (!canViewModels) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [provRes, mdlRes, polRes, ruleRes, empRes, orgRes, adapterRes, jobRes] = await Promise.all([
        hacosApi.getProviders(),
        hacosApi.getModels({ limit: 200 }),
        hacosApi.getModelPolicies(),
        hacosApi.getRoutingRules().catch(() => ({ routing_rules: [] as HacosAiRoutingRule[] })),
        hacosApi.getAiEmployees({ page: 1 }).catch(() => ({ ai_employees: [] as HacosAiEmployee[] })),
        hacosApi.getOrganization().catch(() => null),
        hacosApi.getGatewayAdapters().catch(() => ({ adapters: [] as HacosGatewayAdapterCapability[] })),
        hacosApi.getGatewayJobs(25).catch(() => ({ jobs: [] as HacosGatewayJob[] })),
      ]);
      setProviders(provRes.providers || []);
      setModels(mdlRes.models || []);
      setPolicies(polRes.policies || []);
      setRoutingRules(ruleRes.routing_rules || []);
      setAiEmployees(empRes.ai_employees || []);
      setAdapters(adapterRes.adapters || []);
      setGatewayJobs(jobRes.jobs || []);
      if (orgRes?.departments) {
        setDepartments(orgRes.departments);
        if (orgRes.departments.length > 0) {
          setPolDept(prev => (orgRes.departments.some(d => d.dept_code === prev) ? prev : orgRes.departments[0].dept_code));
          setGwDept(prev => (orgRes.departments.some(d => d.dept_code === prev) ? prev : orgRes.departments[0].dept_code));
          setSimDept(prev => (orgRes.departments.some(d => d.dept_code === prev) ? prev : orgRes.departments[0].dept_code));
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load AI provider and model registry.');
    } finally {
      setLoading(false);
    }
  }, [canViewModels]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshSignal]);

  useEffect(() => {
    loadPagedModels();
  }, [loadPagedModels, refreshSignal]);

  const openProviderModal = (p?: HacosAiProvider) => {
    setPApiKey(''); // Never pre-fill or display stored credentials
    if (p) {
      setEditingProv(p);
      setPCode(p.provider_code);
      setPName(p.display_name);
      setPVendor(p.vendor_type);
      setPBaseUrl(p.base_url);
      setPAuthMode(p.auth_mode);
      setPAuthHeader(p.auth_header_name || 'Authorization');
      setPRpm(p.rpm_limit);
      setPTpm(p.tpm_limit);
      setPTimeout(p.timeout_sec);
      setPRetention(p.data_retention_policy);
      setPStatus(p.status);
    } else {
      setEditingProv(null);
      setPCode('');
      setPName('');
      setPVendor('openai_compatible');
      setPBaseUrl('https://');
      setPAuthMode('bearer');
      setPAuthHeader('Authorization');
      setPRpm(60);
      setPTpm(120000);
      setPTimeout(30);
      setPRetention('Zero training retention');
      setPStatus('active');
    }
    setProvModalOpen(true);
  };

  const executeSaveProvider = async () => {
    setPSaving(true);
    setFeedback(null);
    try {
      await hacosApi.saveProvider(
        {
          provider_code: pCode.trim().toUpperCase(),
          display_name: pName.trim(),
          vendor_type: pVendor.trim().toLowerCase(),
          base_url: pBaseUrl.trim(),
          auth_mode: pAuthMode,
          auth_header_name: pAuthHeader.trim(),
          ...(pApiKey.trim() !== '' ? { api_key: pApiKey.trim() } : {}),
          rpm_limit: Number(pRpm),
          tpm_limit: Number(pTpm),
          timeout_sec: Number(pTimeout),
          data_retention_policy: pRetention.trim(),
          status: pStatus,
        },
        editingProv?.id
      );
      setPApiKey('');
      setProvModalOpen(false);
      setFeedback({ type: 'success', text: `Provider ${pCode.trim().toUpperCase()} saved with AEAD key encryption.` });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save provider.' });
    } finally {
      setPSaving(false);
    }
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingProv && editingProv.status === 'active' && pStatus !== 'active') {
      setConfirmAction({
        title: `Set provider ${editingProv.provider_code} to ${pStatus}?`,
        description: `All models and routing rules depending on ${editingProv.display_name} will immediately fail over or stop accepting requests.`,
        confirmLabel: `Confirm ${pStatus}`,
        tone: 'amber',
        onConfirm: executeSaveProvider,
      });
      return;
    }
    await executeSaveProvider();
  };

  const handleHealthTest = async (providerId: string) => {
    setTestingId(providerId);
    setFeedback(null);
    try {
      const res = await hacosApi.testProviderHealth(providerId);
      setFeedback({
        type: res.health_status === 'unhealthy' ? 'error' : 'success',
        text: `${res.provider.provider_code}: ${res.message}`,
      });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Health probe failed.' });
    } finally {
      setTestingId(null);
    }
  };

  const handleSyncModels = async (provider: HacosAiProvider) => {
    setSyncingId(provider.id);
    setFeedback(null);
    try {
      const res = await hacosApi.syncProviderModels(provider.id, { persist: true });
      setFeedback({
        type: 'success',
        text: `${res.message}${typeof res.latency_ms === 'number' ? ` (${res.latency_ms}ms)` : ''}`,
      });
      await Promise.all([loadAll(), loadPagedModels()]);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || `Failed to sync models from ${provider.provider_code}.` });
    } finally {
      setSyncingId(null);
    }
  };

  const openModelModal = (m?: HacosAiModel) => {
    if (m) {
      setEditingMdl(m);
      setMProviderId(m.provider_id);
      setMModelId(m.provider_model_id);
      setMDisplayName(m.display_name);
      setMCategory(m.category);
      setMCapabilities((m.capabilities || []).join(', '));
      setMInputMods(m.input_modalities || []);
      setMOutputMods(m.output_modalities || []);
      setMContext(m.context_window_tokens);
      setMMaxIn(m.max_input_tokens);
      setMMaxOut(m.max_output_tokens);
      setMPricingUnit(m.pricing_unit || 'per_1m_tokens');
      setMInCost(m.input_cost_usd);
      setMOutCost(m.output_cost_usd);
      setMUnitCost(m.unit_cost_usd);
      setMPricingNotes(m.pricing_notes || '');
      setMPricingVerified(Boolean(m.pricing_verified));
      setMRpmLimit(m.rpm_limit !== null && m.rpm_limit !== undefined ? String(m.rpm_limit) : '');
      setMTpmLimit(m.tpm_limit !== null && m.tpm_limit !== undefined ? String(m.tpm_limit) : '');
      setMDailyReqLimit(m.daily_request_limit !== null && m.daily_request_limit !== undefined ? String(m.daily_request_limit) : '');
      setMMonthlyReqLimit(m.monthly_request_limit !== null && m.monthly_request_limit !== undefined ? String(m.monthly_request_limit) : '');
      setMToolCall(m.supports_tool_calling);
      setMStructOut(m.supports_structured_output);
      setMIsDefault(m.is_default_for_category);
      setMAvail(m.availability_status);
      setMStatus(m.status);
    } else {
      // Never invent capabilities, modalities, or pricing for new models.
      setEditingMdl(null);
      setMProviderId(providers[0]?.id || '');
      setMModelId('');
      setMDisplayName('');
      setMCategory('text');
      setMCapabilities('');
      setMInputMods([]);
      setMOutputMods([]);
      setMContext(8192);
      setMMaxIn(8192);
      setMMaxOut(2048);
      setMPricingUnit('per_1m_tokens');
      setMInCost(0);
      setMOutCost(0);
      setMUnitCost(0);
      setMPricingNotes('');
      setMPricingVerified(false);
      setMRpmLimit('');
      setMTpmLimit('');
      setMDailyReqLimit('');
      setMMonthlyReqLimit('');
      setMToolCall(false);
      setMStructOut(false);
      setMIsDefault(false);
      setMAvail('available');
      setMStatus('active');
    }
    setMdlModalOpen(true);
  };

  const toggleModality = (target: 'in' | 'out', mod: string) => {
    const setter = target === 'in' ? setMInputMods : setMOutputMods;
    setter(prev => (prev.includes(mod) ? prev.filter(x => x !== mod) : [...prev, mod]));
  };

  const executeSaveModel = async () => {
    setMSaving(true);
    setFeedback(null);
    const caps = mCapabilities
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
    try {
      await hacosApi.saveModel(
        {
          provider_id: mProviderId,
          provider_model_id: mModelId.trim(),
          display_name: mDisplayName.trim(),
          category: mCategory,
          capabilities: caps,
          input_modalities: mInputMods,
          output_modalities: mOutputMods,
          context_window_tokens: Number(mContext),
          max_input_tokens: Number(mMaxIn),
          max_output_tokens: Number(mMaxOut),
          pricing_unit: mPricingUnit,
          input_cost_usd: Number(mInCost),
          output_cost_usd: Number(mOutCost),
          unit_cost_usd: Number(mUnitCost),
          pricing_notes: mPricingNotes.trim() || null,
          pricing_verified: mPricingVerified,
          rpm_limit: mRpmLimit.trim() !== '' ? Number(mRpmLimit) : null,
          tpm_limit: mTpmLimit.trim() !== '' ? Number(mTpmLimit) : null,
          daily_request_limit: mDailyReqLimit.trim() !== '' ? Number(mDailyReqLimit) : null,
          monthly_request_limit: mMonthlyReqLimit.trim() !== '' ? Number(mMonthlyReqLimit) : null,
          supports_tool_calling: mToolCall,
          supports_structured_output: mStructOut,
          is_default_for_category: mIsDefault,
          availability_status: mAvail,
          status: mStatus,
        },
        editingMdl?.id
      );
      setMdlModalOpen(false);
      setFeedback({ type: 'success', text: `Model ${mDisplayName.trim()} saved to catalogue.` });
      await Promise.all([loadAll(), loadPagedModels()]);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save model.' });
    } finally {
      setMSaving(false);
    }
  };

  const handleSaveModel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingMdl && editingMdl.status === 'active' && mStatus !== 'active') {
      setConfirmAction({
        title: `Change model ${editingMdl.display_name} to ${mStatus}?`,
        description: 'Active routing rules or AI employees referencing this model will fail over or be blocked if no fallback is configured.',
        confirmLabel: `Confirm ${mStatus}`,
        tone: 'amber',
        onConfirm: executeSaveModel,
      });
      return;
    }
    await executeSaveModel();
  };

  const handleModelHealthTest = async (modelId: string) => {
    setTestingModelId(modelId);
    setFeedback(null);
    try {
      const res = await hacosApi.testModelHealth(modelId);
      setFeedback({
        type: res.health_status === 'unhealthy' ? 'error' : 'success',
        text: `${res.model.display_name}: ${res.health_status} (${res.latency_ms}ms) — ${res.message}`,
      });
      await Promise.all([loadAll(), loadPagedModels()]);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Model health check failed.' });
    } finally {
      setTestingModelId(null);
    }
  };

  const openModelDetail = async (model: HacosAiModel) => {
    setDetailModalOpen(true);
    setDetailLoading(true);
    setDetailModel(model);
    setDetailSnapshots([]);
    setDetailAssignments([]);
    setCapSourceInput(model.capability_source || 'ceo_schema_review');
    try {
      const res = await hacosApi.getModelDetail(model.id);
      setDetailModel(res.model);
      setDetailSnapshots(res.cost_snapshots || []);
      setDetailAssignments(res.staff_assignments || []);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to load model inspection details.' });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleVerifyModelCapabilities = async (model: HacosAiModel, verified: boolean) => {
    setVerifyingCap(true);
    setFeedback(null);
    try {
      const res = await hacosApi.verifyModelCapabilities(model.id, {
        verified,
        capabilities: model.capabilities,
        supported_parameters: model.supported_parameters || [],
        model_schema: model.model_schema || undefined,
        capability_source: capSourceInput.trim() || 'ceo_schema_review',
      });
      setDetailModel(res.model);
      setFeedback({
        type: 'success',
        text: res.message || `${res.model.display_name} capability verification updated.`,
      });
      await Promise.all([loadAll(), loadPagedModels()]);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to update capability verification.' });
    } finally {
      setVerifyingCap(false);
    }
  };

  const openRoutingRuleModal = (r?: HacosAiRoutingRule) => {
    if (r) {
      setEditingRule(r);
      setRrCode(r.rule_code);
      setRrName(r.name);
      setRrPriority(r.priority);
      setRrDept(r.department_code || '*');
      setRrEmployeeId(r.ai_employee_id || '');
      setRrTaskType(r.task_type || '*');
      setRrCategory(r.task_category || 'text');
      setRrStrategy(r.routing_strategy || 'priority_order');
      setRrPrimaryModelId(r.primary_model_id || '');
      setRrFallbackIds(r.fallback_model_ids || []);
      setRrAddFallbackId('');
      setRrReqCaps((r.required_capabilities || []).join(', '));
      setRrReqInMods((r.required_input_modalities || []).join(', '));
      setRrReqOutMods((r.required_output_modalities || []).join(', '));
      setRrReqTools(Boolean(r.require_tool_calling));
      setRrReqStruct(Boolean(r.require_structured_output));
      setRrMaxTokens(r.max_tokens_cap || 8192);
      setRrTemp(r.temperature_cap ?? 0.7);
      setRrStatus(r.status || 'active');
    } else {
      setEditingRule(null);
      setRrCode('');
      setRrName('');
      setRrPriority(100);
      setRrDept('*');
      setRrEmployeeId('');
      setRrTaskType('*');
      setRrCategory('text');
      setRrStrategy('priority_order');
      setRrPrimaryModelId('');
      setRrFallbackIds([]);
      setRrAddFallbackId('');
      setRrReqCaps('');
      setRrReqInMods('');
      setRrReqOutMods('');
      setRrReqTools(false);
      setRrReqStruct(false);
      setRrMaxTokens(8192);
      setRrTemp(0.7);
      setRrStatus('active');
    }
    setRrModalOpen(true);
  };

  const executeSaveRoutingRule = async () => {
    setRrSaving(true);
    setFeedback(null);
    const splitCsv = (v: string) =>
      v
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);
    try {
      const res = await hacosApi.saveRoutingRule(
        {
          rule_code: rrCode.trim() || undefined,
          name: rrName.trim(),
          priority: Number(rrPriority),
          department_code: rrDept || '*',
          ai_employee_id: rrEmployeeId || null,
          task_type: rrTaskType.trim().toLowerCase() || '*',
          task_category: rrCategory,
          routing_strategy: rrStrategy,
          primary_model_id: rrPrimaryModelId || null,
          fallback_model_ids: rrFallbackIds.filter(id => id !== rrPrimaryModelId),
          required_capabilities: splitCsv(rrReqCaps),
          required_input_modalities: splitCsv(rrReqInMods),
          required_output_modalities: splitCsv(rrReqOutMods),
          require_tool_calling: rrReqTools,
          require_structured_output: rrReqStruct,
          max_tokens_cap: Number(rrMaxTokens),
          temperature_cap: Number(rrTemp),
          status: rrStatus,
        },
        editingRule?.id
      );
      setRrModalOpen(false);
      setFeedback({ type: 'success', text: `Routing rule ${res.routing_rule.rule_code} saved.` });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save routing rule.' });
    } finally {
      setRrSaving(false);
    }
  };

  const handleSaveRoutingRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingRule && editingRule.status === 'active' && rrStatus !== 'active') {
      setConfirmAction({
        title: `Set routing rule ${editingRule.rule_code} to ${rrStatus}?`,
        description: 'Requests matching this rule will fall back to department policy or category defaults.',
        confirmLabel: `Confirm ${rrStatus}`,
        tone: 'amber',
        onConfirm: executeSaveRoutingRule,
      });
      return;
    }
    await executeSaveRoutingRule();
  };

  const handleDeleteRoutingRule = async (ruleId: string, code: string) => {
    setFeedback(null);
    try {
      await hacosApi.deleteRoutingRule(ruleId);
      setFeedback({ type: 'success', text: `Deleted routing rule ${code}.` });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to delete routing rule.' });
    }
  };

  const handleSimulateRouting = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimRunning(true);
    setFeedback(null);
    try {
      const res = await hacosApi.simulateRouting({
        category: simCategory,
        department_code: simDept || undefined,
        ai_employee_id: simEmployeeId || undefined,
        task_type: simTaskType.trim() || undefined,
        required_capabilities: simCaps
          .split(',')
          .map(s => s.trim().toLowerCase())
          .filter(Boolean),
        require_tool_calling: simReqTools,
        require_structured_output: simReqStruct,
      });
      setSimResult(res);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Routing simulation failed.' });
    } finally {
      setSimRunning(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setPolSaving(true);
    setFeedback(null);
    try {
      await hacosApi.saveModelPolicy({
        department_code: polDept,
        task_category: polCat,
        primary_model_id: polPrimary || null,
        fallback_model_id: polFallback || null,
        max_tokens_cap: Number(polMaxTokens),
        temperature_cap: Number(polTemp),
        require_human_review: polReview,
        status: polStatus,
      });
      setFeedback({ type: 'success', text: `Saved model routing policy for ${polDept} (${polCat}).` });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save department policy.' });
    } finally {
      setPolSaving(false);
    }
  };

  const handleVendorChange = (nextVendor: string) => {
    setPVendor(nextVendor);
    if (!editingProv && (pBaseUrl === 'https://' || pBaseUrl === 'https://api.runware.ai/v1' || pBaseUrl === 'https://example.com/hacos-sandbox/v1')) {
      if (nextVendor === 'runware') {
        setPBaseUrl('https://api.runware.ai/v1');
        setPAuthMode('bearer');
        setPAuthHeader('Authorization');
      } else if (nextVendor === 'mock_sandbox') {
        setPBaseUrl('https://example.com/hacos-sandbox/v1');
        setPAuthMode('none');
      } else if (nextVendor === 'anthropic') {
        setPBaseUrl('https://api.anthropic.com/v1');
        setPAuthMode('header_key');
        setPAuthHeader('x-api-key');
      } else if (nextVendor === 'google_gemini') {
        setPBaseUrl('https://generativelanguage.googleapis.com/v1beta');
        setPAuthMode('header_key');
        setPAuthHeader('x-goog-api-key');
      } else {
        setPBaseUrl('https://');
        setPAuthMode('bearer');
        setPAuthHeader('Authorization');
      }
    }
  };

  const handleGatewayExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    setGwRunning(true);
    setFeedback(null);
    try {
      const res = await hacosApi.executeGateway({
        department_code: gwDept,
        category: gwCategory,
        ...(gwTaskType.trim() ? { task_type: gwTaskType.trim() } : {}),
        ...(gwModelId ? { model_id: gwModelId } : {}),
        prompt: gwPrompt.trim(),
        ...(gwCategory === 'image'
          ? {
              width: Number(gwWidth),
              height: Number(gwHeight),
              output_format: gwOutputFormat,
              output_type: gwOutputType,
            }
          : {}),
        ...(gwCategory === 'video' ? { duration: Number(gwDuration), delivery_method: 'async' as const } : {}),
        ...(gwSimError ? { simulate_error: gwSimError } : {}),
      });
      setGwResult(res);
      setFeedback({
        type: 'success',
        text: `Gateway executed via ${res.provider_code || res.vendor_type} (${res.status}${res.failover_used ? ', failover used' : ''}).`,
      });
      const jobRes = await hacosApi.getGatewayJobs(25).catch(() => null);
      if (jobRes?.jobs) setGatewayJobs(jobRes.jobs);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Gateway execution failed.' });
    } finally {
      setGwRunning(false);
    }
  };

  const handlePollTask = async (taskUuid: string) => {
    setGwPollingUuid(taskUuid);
    setFeedback(null);
    try {
      const res = await hacosApi.pollGatewayTask(taskUuid);
      setGwResult(res);
      setFeedback({ type: 'success', text: `Task ${taskUuid.slice(0, 8)} polled: status=${res.status}.` });
      const jobRes = await hacosApi.getGatewayJobs(25).catch(() => null);
      if (jobRes?.jobs) setGatewayJobs(jobRes.jobs);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to poll async gateway task.' });
    } finally {
      setGwPollingUuid(null);
    }
  };

  if (!canViewModels) {
    return (
      <HacosAccessDeniedView
        title="AI Providers & Models Restricted"
        message="Your governance role does not include permission to inspect registered AI providers, model capabilities, or routing policies."
      />
    );
  }

  if (loading) return <HacosLoadingState label="Loading AI providers, model catalog, and department policies..." />;
  if (error) return <HacosErrorState message={error} onRetry={loadAll} />;

  return (
    <div className="space-y-5">
      <div className="p-3.5 rounded-xl bg-slate-900 dark:bg-slate-950 border border-slate-800 text-slate-200 text-xs flex items-center gap-2.5">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
        <span>
          <strong>Zero Hardcoded Keys or Models:</strong> All provider credentials are encrypted at rest with HKDF + AEAD (`key_version` tracked), never returned in API responses, and protected by strict HTTPS + SSRF guards.
        </span>
      </div>

      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-semibold">OpenAI Connection &amp; Cost Protection (Project: HAMBAK-HOCOS-PRODUCTION)</p>
          <p className="text-[11px] leading-relaxed">
            Enter your OpenAI project API key strictly inside <strong>Edit Provider</strong> below (write-only, never pasted in chat) or via server environment variable <code className="font-mono">OPENAI_API_KEY</code>. Setting a <strong>$100 monthly budget</strong> is a spending cap, not free credit. Confirm both soft email alerts and hard prepaid/project limits in OpenAI Platform before activating AI workloads. Use <strong>Sync Models</strong> to discover live models via <code className="font-mono">GET /v1/models</code>; prices stay <em>Unverified</em> until confirmed.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2 text-xs">
        {[
          { id: 'providers' as const, label: `AI Providers (${providers.length})`, icon: Server },
          { id: 'models' as const, label: `Model Catalogue (${modelsTotal || models.length})`, icon: Cpu },
          { id: 'policies' as const, label: `Routing & Policies (${routingRules.length + policies.length})`, icon: Layers },
          { id: 'gateway' as const, label: `AI Gateway & Runware (${gatewayJobs.length})`, icon: Zap },
        ].map(t => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3.5 py-2 rounded-xl font-semibold flex items-center gap-2 transition ${
                subTab === t.id
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {subTab === 'providers' && (
        <HacosDataPanel
          title="Registered External AI Providers"
          description="Unified gateway providers with write-only secret rotation and live TLS health probes."
          actions={
            canManageProviders ? (
              <button
                type="button"
                onClick={() => openProviderModal()}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Register Provider</span>
              </button>
            ) : undefined
          }
        >
          {providers.length === 0 ? (
            <HacosEmptyState
              title="No AI Providers Configured"
              description="Register your organization's HTTPS AI provider endpoints and encrypted API keys."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 pr-4">Provider</th>
                    <th className="py-2.5 pr-4">Endpoint &amp; Auth</th>
                    <th className="py-2.5 pr-4">Encrypted Secret</th>
                    <th className="py-2.5 pr-4">Limits</th>
                    <th className="py-2.5 pr-4">Health</th>
                    {canManageProviders && <th className="py-2.5 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                  {providers.map(p => (
                    <tr key={p.id}>
                      <td className="py-3 pr-4">
                        <p className="font-bold text-slate-900 dark:text-white">{p.display_name}</p>
                        <p className="text-[10px] font-mono text-slate-500">{p.provider_code} &bull; {p.vendor_type}</p>
                      </td>
                      <td className="py-3 pr-4">
                        <p className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate max-w-xs">{p.base_url}</p>
                        <p className="text-[10px] text-slate-500">{p.auth_mode} &bull; {p.data_retention_policy}</p>
                      </td>
                      <td className="py-3 pr-4">
                        {p.has_api_key ? (
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                            <KeyRound className="w-3 h-3" /> {p.secret_masked || 'Encrypted'} (v{p.key_version})
                          </span>
                        ) : (
                          <span className="text-[11px] text-amber-600">No Key Stored</span>
                        )}
                      </td>
                      <td className="py-3 pr-4 font-mono text-[11px]">
                        {p.rpm_limit} rpm &bull; {p.timeout_sec}s
                      </td>
                      <td className="py-3 pr-4">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <HacosStatusBadge
                              label={p.health_status}
                              tone={p.health_status === 'healthy' ? 'emerald' : p.health_status === 'degraded' ? 'amber' : p.health_status === 'unhealthy' ? 'red' : 'slate'}
                            />
                            <HacosStatusBadge label={p.status} tone={p.status === 'active' ? 'emerald' : 'amber'} />
                            {p.circuit_state && (
                              <HacosStatusBadge
                                label={`cb:${p.circuit_state}`}
                                tone={p.circuit_state === 'closed' ? 'slate' : p.circuit_state === 'half_open' ? 'amber' : 'red'}
                              />
                            )}
                          </div>
                          {(p.total_requests ?? 0) > 0 && (
                            <p className="text-[10px] font-mono text-slate-500">
                              {p.total_requests} reqs &bull; {p.total_failures ?? 0} fails &bull; {p.last_latency_ms ?? 0}ms
                            </p>
                          )}
                          {p.last_health_message && (
                            <p className="text-[10px] text-slate-500 truncate max-w-[200px]">{p.last_health_message}</p>
                          )}
                        </div>
                      </td>
                      {canManageProviders && (
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={testingId === p.id}
                              onClick={() => handleHealthTest(p.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              {testingId === p.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Activity className="w-3 h-3" />}
                              <span>Health Test</span>
                            </button>
                            <button
                              type="button"
                              disabled={syncingId === p.id}
                              onClick={() => handleSyncModels(p)}
                              className="px-2.5 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              {syncingId === p.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                              <span>Sync Models</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openProviderModal(p)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold"
                            >
                              Edit
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </HacosDataPanel>
      )}

      {subTab === 'models' && (
        <HacosDataPanel
          title="Administrator-Controlled Model Catalogue"
          description="Explicit capabilities, input/output modalities, synced schemas, RPM/daily/monthly limits, verified USD rates, and per-model health probes. No capabilities or prices are assumed."
          actions={
            canManageModels ? (
              <button
                type="button"
                onClick={() => openModelModal()}
                disabled={providers.length === 0}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Register Model</span>
              </button>
            ) : undefined
          }
        >
          {/* Search, Filter & Page Size Controls */}
          <div className="mb-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={modelSearch}
                onChange={e => {
                  setModelSearch(e.target.value);
                  setModelPage(1);
                }}
                placeholder="Search model ID, name, or provider..."
                aria-label="Search model catalogue"
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
              />
            </div>
            <select
              value={modelCatFilter}
              onChange={e => {
                setModelCatFilter(e.target.value);
                setModelPage(1);
              }}
              aria-label="Filter models by category"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
            >
              <option value="">All Categories</option>
              <option value="text">Text</option>
              <option value="image">Image</option>
              <option value="video">Video</option>
              <option value="audio_tts">Audio TTS</option>
              <option value="audio_stt">Audio STT</option>
              <option value="embedding">Embedding</option>
              <option value="multimodal">Multimodal</option>
            </select>
            <select
              value={modelProvFilter}
              onChange={e => {
                setModelProvFilter(e.target.value);
                setModelPage(1);
              }}
              aria-label="Filter models by provider"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
            >
              <option value="">All Providers</option>
              {providers.map(p => (
                <option key={p.id} value={p.id}>
                  {p.display_name} ({p.provider_code})
                </option>
              ))}
            </select>
            <div className="flex items-center justify-between sm:justify-end gap-2">
              <span className="text-[11px] text-slate-500">Per page</span>
              <select
                value={modelLimit}
                onChange={e => {
                  setModelLimit(Number(e.target.value));
                  setModelPage(1);
                }}
                aria-label="Models per page"
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </div>
          </div>

          {modelsPageLoading && pagedModels.length === 0 ? (
            <HacosLoadingState label="Filtering model catalogue..." />
          ) : pagedModels.length === 0 ? (
            <HacosEmptyState
              title="No AI Models Match Filter"
              description={
                models.length === 0
                  ? 'Register at least one AI provider first, then register or sync approved models under that provider.'
                  : 'Clear or adjust your search query, category, or provider filter to view registered models.'
              }
            />
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 pr-4">Model &amp; Provider</th>
                      <th className="py-2.5 pr-4">Modalities &amp; Capabilities</th>
                      <th className="py-2.5 pr-4">Pricing &amp; Request Limits</th>
                      <th className="py-2.5 pr-4">Health &amp; Availability</th>
                      <th className="py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {pagedModels.map(m => {
                      const schemaOpen = expandedSchemaId === m.id;
                      const paramCount = m.supported_parameters?.length ?? 0;
                      const hasSchema = Boolean(m.model_schema && Object.keys(m.model_schema).length > 0);
                      return (
                        <React.Fragment key={m.id}>
                          <tr>
                            <td className="py-3 pr-4">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-slate-900 dark:text-white">{m.display_name}</span>
                                {m.is_default_for_category && <HacosStatusBadge label="Default" tone="indigo" />}
                              </div>
                              <p className="text-[10px] font-mono text-slate-500">
                                {m.provider_model_id} &bull; {m.provider_name || m.provider_code}
                              </p>
                              <p className="text-[10px] text-slate-500 font-mono">
                                <span className="uppercase font-semibold">{m.category}</span> &bull; {m.context_window_tokens.toLocaleString()} ctx
                                {m.provider_sync_source ? ` • sync:${m.provider_sync_source}` : ''}
                              </p>
                            </td>
                            <td className="py-3 pr-4 space-y-1">
                              <div className="flex flex-wrap gap-1 text-[10px] font-mono">
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                                  in:[{(m.input_modalities || []).join(',') || 'unset'}]
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                                  out:[{(m.output_modalities || []).join(',') || 'unset'}]
                                </span>
                                {m.supports_tool_calling && <HacosStatusBadge label="tools" tone="indigo" />}
                                {m.supports_structured_output && <HacosStatusBadge label="json" tone="indigo" />}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {(m.capabilities || []).length > 0 ? (
                                  m.capabilities.map(cap => (
                                    <span key={cap} className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[10px]">
                                      {cap}
                                    </span>
                                  ))
                                ) : (
                                  <span className="text-[10px] text-slate-400 italic">No capabilities declared</span>
                                )}
                                <HacosStatusBadge
                                  label={m.capabilities_verified ? 'Cap Verified' : 'Cap Unverified'}
                                  tone={m.capabilities_verified ? 'emerald' : 'amber'}
                                />
                              </div>
                            </td>
                            <td className="py-3 pr-4 font-mono text-[11px] space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span>
                                  In ${m.input_cost_usd} &bull; Out ${m.output_cost_usd} &bull; Unit ${m.unit_cost_usd}
                                  <span className="text-slate-500"> ({m.pricing_unit})</span>
                                </span>
                                <HacosStatusBadge
                                  label={m.pricing_verified ? 'Verified' : 'Unverified'}
                                  tone={m.pricing_verified ? 'emerald' : 'amber'}
                                />
                              </div>
                              <p className="text-[10px] text-slate-500">
                                RPM: {m.rpm_limit ?? '∞'} &bull; Day: {m.daily_request_limit ?? '∞'} &bull; Mo: {m.monthly_request_limit ?? '∞'}
                              </p>
                              {m.pricing_notes && <p className="text-[10px] text-slate-500 font-sans truncate max-w-[220px]">{m.pricing_notes}</p>}
                            </td>
                            <td className="py-3 pr-4 space-y-1">
                              {(() => {
                                const effHealth = m.effective_health_status || m.health_status || 'unknown';
                                const effAvail = m.effective_availability_status || m.availability_status;
                                return (
                                  <>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <HacosStatusBadge
                                        label={effHealth}
                                        tone={
                                          effHealth === 'healthy'
                                            ? 'emerald'
                                            : effHealth === 'degraded'
                                            ? 'amber'
                                            : effHealth === 'unhealthy'
                                            ? 'red'
                                            : 'slate'
                                        }
                                      />
                                      <HacosStatusBadge
                                        label={effAvail}
                                        tone={effAvail === 'available' ? 'emerald' : effAvail === 'unavailable' ? 'red' : 'amber'}
                                      />
                                      <HacosStatusBadge label={m.status} tone={m.status === 'active' ? 'emerald' : 'red'} />
                                      {m.blocked_by_provider && (
                                        <HacosStatusBadge label="Blocked by provider" tone="red" />
                                      )}
                                    </div>
                                    {m.blocked_by_provider && m.effective_health_reason && (
                                      <p className="text-[10px] font-mono text-red-600 dark:text-red-400">
                                        {m.effective_health_reason.replace(/_/g, ' ')}
                                      </p>
                                    )}
                                  </>
                                );
                              })()}
                              <p className="text-[10px] font-mono text-slate-500">
                                {m.total_requests ?? 0} reqs &bull; {m.total_failures ?? 0} fails &bull; {m.avg_latency_ms ?? 0}ms
                              </p>
                              {m.last_health_message && (
                                <p className="text-[10px] text-slate-500 truncate max-w-[200px]">{m.last_health_message}</p>
                              )}
                            </td>
                            <td className="py-3 text-right">
                              <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                                <button
                                  type="button"
                                  onClick={() => openModelDetail(m)}
                                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                >
                                  <ShieldCheck className="w-3 h-3" />
                                  <span>Inspect</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setExpandedSchemaId(schemaOpen ? null : m.id)}
                                  className="px-2.5 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                >
                                  <Code2 className="w-3 h-3" />
                                  <span>{schemaOpen ? 'Hide Schema' : `Schema (${paramCount})`}</span>
                                </button>
                                {canManageModels && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={testingModelId === m.id}
                                      onClick={() => handleModelHealthTest(m.id)}
                                      className="px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                    >
                                      {testingModelId === m.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Activity className="w-3 h-3" />}
                                      <span>Health Test</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openModelModal(m)}
                                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold whitespace-nowrap shrink-0"
                                    >
                                      Edit
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                          {schemaOpen && (
                            <tr className="bg-slate-50 dark:bg-slate-950/70">
                              <td colSpan={5} className="p-4 text-[11px] space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="font-semibold text-slate-900 dark:text-white">
                                    Synced Metadata &amp; Supported Parameters — {m.provider_model_id}
                                  </div>
                                  <div className="font-mono text-[10px] text-slate-500">
                                    Source: {m.pricing_source || 'manual_verified'} &bull; Basis: {m.pricing_basis || m.pricing_unit} &bull; Synced:{' '}
                                    {m.last_synced_at || 'manual'}
                                  </div>
                                </div>
                                {m.description && (
                                  <p className="text-slate-600 dark:text-slate-300">{m.description}</p>
                                )}
                                <div className="space-y-1">
                                  <p className="text-[10px] font-mono uppercase text-slate-500">Supported Parameters ({paramCount})</p>
                                  {paramCount > 0 ? (
                                    <div className="flex flex-wrap gap-1.5">
                                      {m.supported_parameters!.map(param => (
                                        <span
                                          key={param}
                                          className="px-2 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono text-[10px] text-slate-800 dark:text-slate-200"
                                        >
                                          {param}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <p className="text-slate-500 italic">No explicit parameter schema synced yet.</p>
                                  )}
                                </div>
                                {hasSchema && (
                                  <div className="space-y-1">
                                    <p className="text-[10px] font-mono uppercase text-slate-500">Provider Model Schema</p>
                                    <pre className="p-3 rounded-xl bg-slate-900 text-emerald-300 font-mono text-[10px] overflow-x-auto max-h-52">
                                      {JSON.stringify(m.model_schema, null, 2)}
                                    </pre>
                                  </div>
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

              {/* Pagination Footer */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                <p className="text-slate-600 dark:text-slate-400 font-mono text-[11px]">
                  Showing {(modelPage - 1) * modelLimit + 1}–{Math.min(modelPage * modelLimit, modelsTotal)} of {modelsTotal} models (Page {modelPage} of {modelsTotalPages})
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={modelPage <= 1 || modelsPageLoading}
                    onClick={() => setModelPage(p => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1 font-semibold"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Previous</span>
                  </button>
                  <button
                    type="button"
                    disabled={modelPage >= modelsTotalPages || modelsPageLoading}
                    onClick={() => setModelPage(p => Math.min(modelsTotalPages, p + 1))}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1 font-semibold"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </HacosDataPanel>
      )}

      {subTab === 'policies' && (
        <div className="space-y-5">
          {/* Task / Department / Employee Routing Rules */}
          <HacosDataPanel
            title={`Task, Department & Employee Routing Rules (${routingRules.length})`}
            description="Fine-grained routing rules supporting task_type matching, AI employee overrides, cost/latency strategies, capability gates, and multi-fallback chains."
            actions={
              canManageModels ? (
                <button
                  type="button"
                  onClick={() => openRoutingRuleModal()}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Routing Rule</span>
                </button>
              ) : undefined
            }
          >
            {routingRules.length === 0 ? (
              <HacosEmptyState
                title="No Custom Routing Rules"
                description="Create routing rules to route specific task types, departments, or AI employees with ordered fallback chains."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-4">Priority &amp; Rule</th>
                      <th className="py-2 pr-4">Scope (Dept / Employee / Task)</th>
                      <th className="py-2 pr-4">Strategy &amp; Primary/Fallbacks</th>
                      <th className="py-2 pr-4">Capability Gates</th>
                      <th className="py-2 pr-4">Status</th>
                      {canManageModels && <th className="py-2 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {routingRules.map(rule => (
                      <tr key={rule.id}>
                        <td className="py-2.5 pr-4">
                          <p className="font-bold text-slate-900 dark:text-white">{rule.name}</p>
                          <p className="text-[10px] font-mono text-slate-500">
                            P{rule.priority} &bull; {rule.rule_code}
                          </p>
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[11px]">
                          <p>
                            Dept: <strong>{rule.department_code}</strong> &bull; Cat: <strong>{rule.task_category}</strong>
                          </p>
                          <p className="text-[10px] text-slate-500">
                            Task: {rule.task_type} &bull; AI: {rule.ai_employee_code || 'Any'}
                          </p>
                        </td>
                        <td className="py-2.5 pr-4 text-[11px]">
                          <div className="flex items-center gap-1.5 mb-0.5">
                            <HacosStatusBadge label={rule.routing_strategy} tone="indigo" />
                            <span className="font-semibold">{rule.primary_model_name || 'Auto-select'}</span>
                          </div>
                          <p className="text-[10px] font-mono text-slate-500">
                            Fallbacks: {rule.fallback_model_ids?.length || 0} configured
                          </p>
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[10px] text-slate-600 dark:text-slate-400">
                          {rule.required_capabilities?.length > 0 ? rule.required_capabilities.join(', ') : 'Any caps'}
                          {rule.require_tool_calling ? ' • tools' : ''}
                          {rule.require_structured_output ? ' • json' : ''}
                        </td>
                        <td className="py-2.5 pr-4">
                          <HacosStatusBadge
                            label={rule.status}
                            tone={rule.status === 'active' ? 'emerald' : rule.status === 'paused' ? 'amber' : 'red'}
                          />
                        </td>
                        {canManageModels && (
                          <td className="py-2.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openRoutingRuleModal(rule)}
                                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmAction({
                                    title: `Delete routing rule ${rule.rule_code}?`,
                                    description: `This permanently removes "${rule.name}". Requests will fall back to remaining active rules or department policies.`,
                                    confirmLabel: 'Delete Rule',
                                    tone: 'red',
                                    onConfirm: () => handleDeleteRoutingRule(rule.id, rule.rule_code),
                                  })
                                }
                                className="p-1.5 rounded-lg bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-100"
                                aria-label={`Delete ${rule.rule_code}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>

          {/* Interactive Routing Simulator */}
          <HacosDataPanel
            title="Interactive Model Routing Simulator (Dry Run)"
            description="Preview which model and ordered fallback chain would be selected for a given department, AI employee, task_type, and capability constraint."
          >
            <div className="space-y-4">
              <form
                onSubmit={handleSimulateRouting}
                className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs items-end"
              >
                <div>
                  <label className="block font-semibold mb-1">Category</label>
                  <select value={simCategory} onChange={e => setSimCategory(e.target.value as HacosAiModel['category'])} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <option value="text">Text</option>
                    <option value="image">Image</option>
                    <option value="video">Video</option>
                    <option value="audio_tts">Audio TTS</option>
                    <option value="audio_stt">Audio STT</option>
                    <option value="embedding">Embedding</option>
                    <option value="multimodal">Multimodal</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Department</label>
                  <select value={simDept} onChange={e => setSimDept(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    {departments.map(d => (
                      <option key={d.dept_code} value={d.dept_code}>{d.dept_code} — {d.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">AI Employee (optional)</label>
                  <select value={simEmployeeId} onChange={e => setSimEmployeeId(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <option value="">Any / Dept Default</option>
                    {aiEmployees.map(emp => (
                      <option key={emp.id} value={emp.id}>{emp.employee_code} — {emp.display_name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Task Type (optional)</label>
                  <input type="text" value={simTaskType} onChange={e => setSimTaskType(e.target.value)} placeholder="e.g. support_reply" className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">Required Capabilities (CSV, optional)</label>
                  <input type="text" value={simCaps} onChange={e => setSimCaps(e.target.value)} placeholder="e.g. coding, reasoning" className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono" />
                </div>
                <div className="flex flex-wrap gap-3 py-2">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={simReqTools} onChange={e => setSimReqTools(e.target.checked)} className="accent-indigo-600 rounded" />
                    <span>Need Tools</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={simReqStruct} onChange={e => setSimReqStruct(e.target.checked)} className="accent-indigo-600 rounded" />
                    <span>Need JSON</span>
                  </label>
                </div>
                <div className="flex justify-end">
                  <button type="submit" disabled={simRunning} className="w-full px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center justify-center gap-1.5">
                    {simRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Route className="w-3.5 h-3.5" />}
                    <span>Simulate Routing</span>
                  </button>
                </div>
              </form>

              {simResult && (
                <div className="p-4 rounded-xl bg-slate-900 text-slate-100 border border-slate-800 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <HacosStatusBadge label={`source: ${simResult.matched_source}`} tone="indigo" />
                      <HacosStatusBadge label={`strategy: ${simResult.routing_strategy}`} tone="slate" />
                      {simResult.matched_rule_code && (
                        <span className="font-mono text-emerald-300">Rule {simResult.matched_rule_code}</span>
                      )}
                    </div>
                  </div>
                  {simResult.selected_model ? (
                    <div className="p-3 rounded-lg bg-slate-950 border border-emerald-500/30">
                      <p className="text-[10px] font-mono uppercase text-emerald-400">Primary Selected Model</p>
                      <p className="font-bold text-white">
                        {simResult.selected_model.display_name}{' '}
                        <span className="font-mono text-slate-400">({simResult.selected_model.provider_code} &bull; {simResult.selected_model.provider_model_id})</span>
                      </p>
                      <p className="text-[11px] font-mono text-slate-400">
                        Health: {simResult.selected_model.health_status || 'unknown'} &bull; Latency: {simResult.selected_model.avg_latency_ms ?? 0}ms &bull; In ${simResult.selected_model.input_cost_usd} / Out ${simResult.selected_model.output_cost_usd}
                      </p>
                    </div>
                  ) : (
                    <p className="text-red-400 font-semibold">No eligible model matched the routing constraints.</p>
                  )}
                  {simResult.fallback_chain.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] font-mono uppercase text-slate-400">Ordered Fallback Chain ({simResult.fallback_chain.length})</p>
                      <div className="flex flex-wrap gap-2">
                        {simResult.fallback_chain.map((c, idx) => (
                          <span key={c.id} className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 font-mono text-[11px]">
                            Fallback #{idx + 1}: {c.display_name} ({c.provider_code})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {simResult.skipped_candidates.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] font-mono uppercase text-amber-300">Skipped Candidates ({simResult.skipped_candidates.length})</p>
                      <div className="space-y-1">
                        {simResult.skipped_candidates.map((s, idx) => (
                          <p key={`${s.model_id}-${idx}`} className="text-[11px] font-mono text-amber-200/90">
                            &bull; {s.display_name || s.model_id}: {s.reason}
                          </p>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </HacosDataPanel>

          <HacosDataPanel
            title="Department Model Routing & Failover Policies"
            description="Assign baseline primary & fallback models, token caps, and human-review requirements per department and task category."
          >
            <div className="space-y-4">
              {canManageModels && (
                <form
                  onSubmit={handleSavePolicy}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs items-end"
                >
                  <div>
                    <label className="block font-semibold mb-1">Department</label>
                    <select value={polDept} onChange={e => setPolDept(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      {departments.map(d => (
                        <option key={d.dept_code} value={d.dept_code}>{d.dept_code} — {d.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Task Category</label>
                    <select value={polCat} onChange={e => setPolCat(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <option value="text">Text</option>
                      <option value="multimodal">Multimodal</option>
                      <option value="image">Image</option>
                      <option value="video">Video</option>
                      <option value="audio_tts">Audio TTS</option>
                      <option value="embedding">Embedding</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Primary Model</label>
                    <select value={polPrimary} onChange={e => setPolPrimary(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <option value="">Select Primary...</option>
                      {models.map(m => (
                        <option key={m.id} value={m.id}>{m.display_name} ({m.provider_code})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Fallback Model</label>
                    <select value={polFallback} onChange={e => setPolFallback(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <option value="">None</option>
                      {models.filter(m => m.id !== polPrimary).map(m => (
                        <option key={m.id} value={m.id}>{m.display_name} ({m.provider_code})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Max Tokens Cap</label>
                    <input type="number" min={128} value={polMaxTokens} onChange={e => setPolMaxTokens(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800" />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Temperature Cap</label>
                    <input type="number" step="0.1" min={0} max={2} value={polTemp} onChange={e => setPolTemp(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800" />
                  </div>
                  <label className="flex items-center gap-2 py-2 cursor-pointer">
                    <input type="checkbox" checked={polReview} onChange={e => setPolReview(e.target.checked)} className="accent-indigo-600 rounded" />
                    <span>Require Human Review</span>
                  </label>
                  <div className="flex gap-2">
                    <select value={polStatus} onChange={e => setPolStatus(e.target.value as 'active' | 'paused')} className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <option value="active">Active</option>
                      <option value="paused">Paused</option>
                    </select>
                    <button type="submit" disabled={polSaving} className="flex-1 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold">
                      {polSaving ? 'Saving...' : 'Save Policy'}
                    </button>
                  </div>
                </form>
              )}

              {policies.length === 0 ? (
                <HacosEmptyState
                  title="No Department Model Policies"
                  description="Assign primary and fallback models per department to support resilient automatic failover."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                        <th className="py-2 pr-4">Department &amp; Category</th>
                        <th className="py-2 pr-4">Primary Model</th>
                        <th className="py-2 pr-4">Fallback Model</th>
                        <th className="py-2 pr-4">Caps</th>
                        <th className="py-2 pr-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                      {policies.map(pol => (
                        <tr key={pol.id}>
                          <td className="py-2.5 pr-4 font-mono font-bold text-indigo-700 dark:text-indigo-400">
                            {pol.department_code} &bull; {pol.task_category}
                          </td>
                          <td className="py-2.5 pr-4">{pol.primary_model_name || 'Unset'}</td>
                          <td className="py-2.5 pr-4">{pol.fallback_model_name || 'None'}</td>
                          <td className="py-2.5 pr-4 font-mono text-[11px]">
                            {pol.max_tokens_cap} tok &bull; temp {pol.temperature_cap}
                          </td>
                          <td className="py-2.5 pr-4">
                            <HacosStatusBadge label={pol.status} tone={pol.status === 'active' ? 'emerald' : 'amber'} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </HacosDataPanel>
        </div>
      )}

      {subTab === 'gateway' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Verified AI Adapter Capability Matrix"
            description="Provider-agnostic capabilities verified against official vendor APIs. Unsupported modalities (e.g., Runware embeddings/STT) fail safely and are never assumed."
          >
            {adapters.length === 0 ? (
              <HacosEmptyState
                title="Adapter Registry Unavailable"
                description="No gateway adapters loaded from the backend."
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {adapters.map(ad => (
                  <div key={ad.vendor_type} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{ad.display_name}</p>
                        <p className="text-[10px] font-mono text-slate-500">
                          {ad.vendor_type}{ad.official_endpoint ? ` • ${ad.official_endpoint}` : ''}
                        </p>
                      </div>
                      <HacosStatusBadge
                        label={ad.supports_provider_cost_reporting ? 'Actual Cost Reported' : 'Estimated Cost'}
                        tone={ad.supports_provider_cost_reporting ? 'emerald' : 'slate'}
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ad.supported_categories.map(cat => (
                        <span key={cat} className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 font-mono text-[10px] inline-flex items-center gap-1">
                          <CheckCircle2 className="w-2.5 h-2.5" /> {cat}
                        </span>
                      ))}
                      {ad.unsupported_categories.map(cat => (
                        <span key={cat} className="px-2 py-0.5 rounded-md bg-red-100 dark:bg-red-500/15 text-red-700 dark:text-red-300 font-mono text-[10px] inline-flex items-center gap-1">
                          <AlertTriangle className="w-2.5 h-2.5" /> no {cat}
                        </span>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Tools: <strong>{ad.supports_tool_calling ? 'Yes (model-gated)' : 'No'}</strong> &bull;
                      Structured JSON: <strong>{ad.supports_structured_output ? 'Yes' : 'No'}</strong> &bull;
                      Async Poll: <strong>{ad.supports_async_polling ? 'Yes (getResponse)' : 'Sync'}</strong>
                    </p>
                    {ad.url_retention_note && (
                      <p className="text-[10px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 px-2.5 py-1.5 rounded-lg">
                        {ad.url_retention_note}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </HacosDataPanel>

          <HacosDataPanel
            title="Controlled Gateway Sandbox & Test Runner"
            description="Execute server-side normalized requests with department routing, retry/failover telemetry, and usage/cost capture. API keys never leave the server."
          >
            <div className="space-y-4">
              {canManageProviders ? (
                <form onSubmit={handleGatewayExecute} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <div>
                      <label className="block font-semibold mb-1">Department Scope</label>
                      <select value={gwDept} onChange={e => setGwDept(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        {departments.map(d => (
                          <option key={d.dept_code} value={d.dept_code}>{d.dept_code} — {d.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Modality Category</label>
                      <select
                        value={gwCategory}
                        onChange={e => setGwCategory(e.target.value as any)}
                        className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                      >
                        <option value="text">Text</option>
                        <option value="image">Image (Runware / Image)</option>
                        <option value="video">Video (Runware Async)</option>
                        <option value="audio_tts">Audio TTS</option>
                        <option value="embedding">Embedding</option>
                        <option value="multimodal">Multimodal</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Task Type (Routing)</label>
                      <input type="text" value={gwTaskType} onChange={e => setGwTaskType(e.target.value)} placeholder="optional e.g. support_reply" className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Model Override (Optional)</label>
                      <select value={gwModelId} onChange={e => setGwModelId(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <option value="">Use Routing Rule / Dept Policy</option>
                        {models.filter(m => m.category === gwCategory).map(m => (
                          <option key={m.id} value={m.id}>{m.display_name} ({m.provider_code})</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Sandbox Simulation</label>
                      <select value={gwSimError} onChange={e => setGwSimError(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <option value="">Normal Execution</option>
                        <option value="429">Simulate 429 Rate Limit</option>
                        <option value="503">Simulate 503 Unavailable</option>
                      </select>
                    </div>
                  </div>

                  {gwCategory === 'image' && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div>
                        <label className="block font-semibold mb-1">Width (128–2048, ×64)</label>
                        <input type="number" step={64} min={128} max={2048} value={gwWidth} onChange={e => setGwWidth(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800" />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Height (128–2048, ×64)</label>
                        <input type="number" step={64} min={128} max={2048} value={gwHeight} onChange={e => setGwHeight(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800" />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Output Format</label>
                        <select value={gwOutputFormat} onChange={e => setGwOutputFormat(e.target.value as any)} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                          <option value="PNG">PNG</option>
                          <option value="JPG">JPG</option>
                          <option value="WEBP">WEBP</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Output Type</label>
                        <select value={gwOutputType} onChange={e => setGwOutputType(e.target.value as any)} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                          <option value="base64Data">base64Data (Recommended)</option>
                          <option value="dataURI">dataURI</option>
                          <option value="URL">Short-TTL URL</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {gwCategory === 'video' && (
                    <div className="max-w-xs">
                      <label className="block font-semibold mb-1">Duration (seconds, 1–30)</label>
                      <input type="number" min={1} max={30} value={gwDuration} onChange={e => setGwDuration(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800" />
                    </div>
                  )}

                  <div>
                    <label className="block font-semibold mb-1">Prompt / Input</label>
                    <textarea
                      rows={2}
                      required
                      value={gwPrompt}
                      onChange={e => setGwPrompt(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={gwRunning}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center gap-1.5"
                    >
                      {gwRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                      <span>Execute via Gateway</span>
                    </button>
                  </div>
                </form>
              ) : (
                <p className="text-xs text-slate-500">Requires provider management permission to run live or sandbox gateway tests.</p>
              )}

              {gwResult && (
                <div className="p-4 rounded-xl bg-slate-900 text-slate-100 border border-slate-800 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <HacosStatusBadge label={gwResult.status} tone={gwResult.status === 'completed' ? 'emerald' : gwResult.status === 'processing' ? 'amber' : 'red'} />
                      <span className="font-mono text-indigo-300">{gwResult.provider_code || gwResult.vendor_type} &bull; {gwResult.model_display_name || gwResult.category}</span>
                      {gwResult.failover_used && <HacosStatusBadge label="Failover Used" tone="amber" />}
                    </div>
                    <div className="font-mono text-[11px] text-slate-400">
                      {gwResult.latency_ms}ms &bull; retries: {gwResult.retry_count ?? 0} &bull; est ${gwResult.estimated_cost_usd ?? 0}
                      {gwResult.actual_cost_usd !== null ? ` / actual $${gwResult.actual_cost_usd} (${gwResult.cost_basis})` : ''}
                    </div>
                  </div>
                  {gwResult.output_text && (
                    <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 whitespace-pre-wrap text-[11px] text-slate-200 font-sans">
                      {gwResult.output_text}
                    </pre>
                  )}
                  {gwResult.media?.length > 0 && (
                    <div className="space-y-2">
                      {gwResult.media.map((item, idx) => (
                        <div key={idx} className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="font-mono uppercase text-emerald-300">{item.kind} {item.uuid ? `(${item.uuid.slice(0, 8)}...)` : ''}</span>
                            {item.url_ephemeral_ttl_warning && <span className="text-amber-300 text-[10px]">Short-TTL external URL</span>}
                          </div>
                          {item.kind === 'image' && (item.data_uri || item.base64_data) && (
                            <img
                              src={item.data_uri || `data:image/png;base64,${item.base64_data}`}
                              alt="Gateway normalized preview"
                              className="max-h-40 rounded-lg border border-slate-800"
                            />
                          )}
                          {item.url && <p className="font-mono text-[10px] text-slate-400 break-all">{item.url}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                  {gwResult.status === 'processing' && gwResult.task_uuid && (
                    <div className="flex items-center justify-between pt-1">
                      <span className="font-mono text-[11px] text-amber-300">Async taskUUID: {gwResult.task_uuid} ({gwResult.progress ?? 0}%)</span>
                      <button
                        type="button"
                        disabled={gwPollingUuid === gwResult.task_uuid}
                        onClick={() => handlePollTask(gwResult.task_uuid!)}
                        className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold inline-flex items-center gap-1"
                      >
                        <RefreshCw className={`w-3 h-3 ${gwPollingUuid === gwResult.task_uuid ? 'animate-spin' : ''}`} />
                        <span>Poll getResponse</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </HacosDataPanel>

          <HacosDataPanel
            title="Recent AI Gateway Jobs"
            description="Normalized task executions, retries, provider-reported vs estimated costs, and async task polling queue."
          >
            {gatewayJobs.length === 0 ? (
              <HacosEmptyState
                title="No Gateway Jobs Recorded"
                description="Run a request via the Sandbox above or an AI employee workflow to populate gateway telemetry."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-3">Request / Task</th>
                      <th className="py-2 pr-3">Provider &amp; Model</th>
                      <th className="py-2 pr-3">Dept &amp; Modality</th>
                      <th className="py-2 pr-3">Usage &amp; Cost</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Poll</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {gatewayJobs.map(job => (
                      <tr key={job.id}>
                        <td className="py-2.5 pr-3 font-mono text-[11px]">
                          <p className="font-semibold text-slate-900 dark:text-white">{job.request_id}</p>
                          {job.task_uuid && <p className="text-[10px] text-slate-500">{job.task_uuid.slice(0, 12)}...</p>}
                        </td>
                        <td className="py-2.5 pr-3">
                          <p className="font-semibold">{job.model_name || job.model_id}</p>
                          <p className="text-[10px] font-mono text-slate-500">{job.provider_code || job.vendor_type}</p>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px]">
                          {job.department_code} &bull; {job.category}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px]">
                          {job.input_tokens + job.output_tokens} tok &bull; {job.media_units} media &bull;{' '}
                          {job.actual_cost_usd !== null && job.actual_cost_usd !== undefined
                            ? `$${job.actual_cost_usd} (${job.cost_basis})`
                            : `$${job.estimated_cost_usd} (est)`}
                        </td>
                        <td className="py-2.5 pr-3">
                          <HacosStatusBadge
                            label={`${job.status} (${job.latency_ms}ms)`}
                            tone={job.status === 'completed' ? 'emerald' : job.status === 'processing' ? 'amber' : 'red'}
                          />
                        </td>
                        <td className="py-2.5 text-right">
                          {job.status === 'processing' && job.task_uuid ? (
                            <button
                              type="button"
                              disabled={gwPollingUuid === job.task_uuid}
                              onClick={() => handlePollTask(job.task_uuid!)}
                              className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold text-[11px]"
                            >
                              Poll
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-400">&mdash;</span>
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

      {/* PROVIDER MODAL */}
      {provModalOpen && canManageProviders && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveProvider}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 text-xs shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingProv ? `Edit Provider: ${editingProv.provider_code}` : 'Register Encrypted AI Provider'}
              </h4>
              <button type="button" onClick={() => setProvModalOpen(false)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Provider Code</label>
                <input type="text" required value={pCode} onChange={e => setPCode(e.target.value.toUpperCase())} placeholder="e.g. GEN_API" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Display Name</label>
                <input type="text" required value={pName} onChange={e => setPName(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Adapter Vendor Type</label>
                <select value={pVendor} onChange={e => handleVendorChange(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="openai_compatible">OpenAI-Compatible Chat</option>
                  <option value="google_gemini">Google Gemini REST</option>
                  <option value="anthropic">Anthropic Messages</option>
                  <option value="runware">Runware API v1 (Media &amp; LLM)</option>
                  <option value="mock_sandbox">HACOS Sandbox Adapter (Testing)</option>
                  <option value="custom_http">Custom HTTPS JSON</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Auth Mode</label>
                <select value={pAuthMode} onChange={e => setPAuthMode(e.target.value as 'bearer' | 'header_key' | 'query_key' | 'none')} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="bearer">Bearer Token</option>
                  <option value="header_key">Custom Header Key</option>
                  <option value="query_key">Query Parameter Key</option>
                  <option value="none">None</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">HTTPS Base URL (SSRF-Protected)</label>
              <input type="url" required value={pBaseUrl} onChange={e => setPBaseUrl(e.target.value)} placeholder="https://api.example.com/v1/chat/completions" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Auth Header Name</label>
                <input type="text" value={pAuthHeader} onChange={e => setPAuthHeader(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">
                  {editingProv ? 'Rotate API Key (leave blank to keep existing)' : 'API Key (Encrypted at Rest)'}
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={pApiKey}
                  onChange={e => setPApiKey(e.target.value)}
                  placeholder={editingProv?.has_api_key ? `Current: ${editingProv.secret_masked}` : 'Paste secret key'}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">RPM Limit</label>
                <input type="number" min={1} value={pRpm} onChange={e => setPRpm(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">TPM Limit</label>
                <input type="number" min={1000} value={pTpm} onChange={e => setPTpm(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Timeout (s)</label>
                <input type="number" min={5} max={120} value={pTimeout} onChange={e => setPTimeout(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Retention Policy</label>
                <input type="text" value={pRetention} onChange={e => setPRetention(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Status</label>
                <select value={pStatus} onChange={e => setPStatus(e.target.value as 'active' | 'paused' | 'disabled')} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setProvModalOpen(false)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">Cancel</button>
              <button type="submit" disabled={pSaving} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5">
                {pSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Provider</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODEL MODAL */}
      {mdlModalOpen && canManageModels && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveModel}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full p-6 space-y-4 text-xs shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingMdl ? `Edit Model: ${editingMdl.display_name}` : 'Register AI Model (Explicit Capabilities & Pricing)'}
              </h4>
              <button type="button" onClick={() => setMdlModalOpen(false)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Provider</label>
                <select required value={mProviderId} onChange={e => setMProviderId(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  {providers.map(p => (
                    <option key={p.id} value={p.id}>{p.display_name} ({p.provider_code})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Primary Category</label>
                <select value={mCategory} onChange={e => setMCategory(e.target.value as HacosAiModel['category'])} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="text">Text</option>
                  <option value="multimodal">Multimodal</option>
                  <option value="image">Image</option>
                  <option value="video">Video</option>
                  <option value="audio_tts">Audio TTS</option>
                  <option value="audio_stt">Audio STT</option>
                  <option value="embedding">Embedding</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Provider Model Identifier</label>
                <input type="text" required value={mModelId} onChange={e => setMModelId(e.target.value)} placeholder="e.g. vendor-model-id" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Display Name</label>
                <input type="text" required value={mDisplayName} onChange={e => setMDisplayName(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Input Modalities (Verified)</label>
                <div className="flex flex-wrap gap-1.5">
                  {MODALITY_OPTIONS.map(mod => (
                    <button
                      key={`in-${mod}`}
                      type="button"
                      onClick={() => toggleModality('in', mod)}
                      className={`px-2 py-1 rounded-lg font-mono text-[11px] border ${
                        mInputMods.includes(mod)
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {mod}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Output Modalities (Verified)</label>
                <div className="flex flex-wrap gap-1.5">
                  {MODALITY_OPTIONS.map(mod => (
                    <button
                      key={`out-${mod}`}
                      type="button"
                      onClick={() => toggleModality('out', mod)}
                      className={`px-2 py-1 rounded-lg font-mono text-[11px] border ${
                        mOutputMods.includes(mod)
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {mod}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">Declared Capabilities (comma-separated, leave blank if unverified)</label>
              <input type="text" value={mCapabilities} onChange={e => setMCapabilities(e.target.value)} placeholder="e.g. reasoning, coding, vision" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Context Window</label>
                <input type="number" min={512} value={mContext} onChange={e => setMContext(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Max In Tokens</label>
                <input type="number" min={256} value={mMaxIn} onChange={e => setMMaxIn(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Max Out Tokens</label>
                <input type="number" min={64} value={mMaxOut} onChange={e => setMMaxOut(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold mb-1">Pricing Unit</label>
                <select value={mPricingUnit} onChange={e => setMPricingUnit(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="per_1m_tokens">per_1m_tokens</option>
                  <option value="per_1k_tokens">per_1k_tokens</option>
                  <option value="per_image">per_image</option>
                  <option value="per_video">per_video</option>
                  <option value="per_request">per_request</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Input Cost ($)</label>
                <input type="number" step="0.0001" min={0} value={mInCost} onChange={e => setMInCost(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Output Cost ($)</label>
                <input type="number" step="0.0001" min={0} value={mOutCost} onChange={e => setMOutCost(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Unit Cost ($)</label>
                <input type="number" step="0.0001" min={0} value={mUnitCost} onChange={e => setMUnitCost(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">Pricing Notes (optional vendor rate source)</label>
              <input type="text" value={mPricingNotes} onChange={e => setMPricingNotes(e.target.value)} placeholder="e.g. Vendor pricing sheet 2026-12" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold mb-1">Model RPM Cap</label>
                <input type="number" min={1} placeholder="Unlimited" value={mRpmLimit} onChange={e => setMRpmLimit(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Model TPM Cap</label>
                <input type="number" min={100} placeholder="Unlimited" value={mTpmLimit} onChange={e => setMTpmLimit(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Daily Req Cap</label>
                <input type="number" min={1} placeholder="Unlimited" value={mDailyReqLimit} onChange={e => setMDailyReqLimit(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Monthly Req Cap</label>
                <input type="number" min={1} placeholder="Unlimited" value={mMonthlyReqLimit} onChange={e => setMMonthlyReqLimit(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Availability</label>
                <select value={mAvail} onChange={e => setMAvail(e.target.value as HacosAiModel['availability_status'])} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="available">Available</option>
                  <option value="degraded">Degraded</option>
                  <option value="unavailable">Unavailable</option>
                  <option value="deprecated">Deprecated</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Status</label>
                <select value={mStatus} onChange={e => setMStatus(e.target.value as HacosAiModel['status'])} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
            </div>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={mToolCall} onChange={e => setMToolCall(e.target.checked)} className="accent-indigo-600 rounded" />
                <span>Supports Tool Calling</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={mStructOut} onChange={e => setMStructOut(e.target.checked)} className="accent-indigo-600 rounded" />
                <span>Structured JSON</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={mIsDefault} onChange={e => setMIsDefault(e.target.checked)} className="accent-indigo-600 rounded" />
                <span>Default for Category</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={mPricingVerified} onChange={e => setMPricingVerified(e.target.checked)} className="accent-emerald-600 rounded" />
                <span>Vendor pricing verified for budget estimates</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setMdlModalOpen(false)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">Cancel</button>
              <button type="submit" disabled={mSaving} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5">
                {mSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Model</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ROUTING RULE MODAL */}
      {rrModalOpen && canManageModels && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveRoutingRule}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full p-6 space-y-4 text-xs shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingRule ? `Edit Routing Rule: ${editingRule.rule_code}` : 'Create Task / Department Routing Rule'}
              </h4>
              <button type="button" onClick={() => setRrModalOpen(false)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Rule Name</label>
                <input type="text" required value={rrName} onChange={e => setRrName(e.target.value)} placeholder="e.g. Support Coding Low-Cost Route" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Rule Code (optional)</label>
                <input type="text" value={rrCode} onChange={e => setRrCode(e.target.value.toUpperCase())} placeholder="RTE-..." className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold mb-1">Priority (1 = top)</label>
                <input type="number" min={1} max={10000} value={rrPriority} onChange={e => setRrPriority(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Department Scope</label>
                <select value={rrDept} onChange={e => setRrDept(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="*">* (All Departments)</option>
                  {departments.map(d => (
                    <option key={d.dept_code} value={d.dept_code}>{d.dept_code} — {d.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Task Category</label>
                <select value={rrCategory} onChange={e => setRrCategory(e.target.value as HacosAiRoutingRule['task_category'])} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="*">* (Any Category)</option>
                  <option value="text">Text</option>
                  <option value="multimodal">Multimodal</option>
                  <option value="image">Image</option>
                  <option value="video">Video</option>
                  <option value="audio_tts">Audio TTS</option>
                  <option value="audio_stt">Audio STT</option>
                  <option value="embedding">Embedding</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Task Type</label>
                <input type="text" value={rrTaskType} onChange={e => setRrTaskType(e.target.value)} placeholder="* or support_reply" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">AI Employee Override (opt.)</label>
                <select value={rrEmployeeId} onChange={e => setRrEmployeeId(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="">Any AI Employee</option>
                  {aiEmployees.map(emp => (
                    <option key={emp.id} value={emp.id}>{emp.employee_code} — {emp.display_name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Routing Strategy</label>
                <select value={rrStrategy} onChange={e => setRrStrategy(e.target.value as HacosRoutingStrategy)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="priority_order">Priority Order (Primary -&gt; Fallbacks)</option>
                  <option value="lowest_cost">Lowest Cost First</option>
                  <option value="lowest_latency">Lowest Latency First</option>
                  <option value="capability_match">Capability Match</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Status</label>
                <select value={rrStatus} onChange={e => setRrStatus(e.target.value as HacosAiRoutingRule['status'])} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Primary Model</label>
                <select value={rrPrimaryModelId} onChange={e => setRrPrimaryModelId(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="">Auto-select from eligible models</option>
                  {models.map(m => (
                    <option key={m.id} value={m.id}>{m.display_name} ({m.provider_code} • {m.category})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Add Fallback Model to Ordered Chain</label>
                <div className="flex gap-2">
                  <select value={rrAddFallbackId} onChange={e => setRrAddFallbackId(e.target.value)} className="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <option value="">Choose fallback model...</option>
                    {models
                      .filter(m => m.id !== rrPrimaryModelId && !rrFallbackIds.includes(m.id))
                      .map(m => (
                        <option key={m.id} value={m.id}>{m.display_name} ({m.provider_code})</option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={!rrAddFallbackId}
                    onClick={() => {
                      if (rrAddFallbackId && !rrFallbackIds.includes(rrAddFallbackId)) {
                        setRrFallbackIds(prev => [...prev, rrAddFallbackId]);
                        setRrAddFallbackId('');
                      }
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 font-semibold disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>

            {rrFallbackIds.length > 0 && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                <p className="text-[10px] font-mono uppercase text-slate-500">Ordered Fallback Chain ({rrFallbackIds.length})</p>
                <div className="flex flex-wrap gap-2">
                  {rrFallbackIds.map((fid, idx) => {
                    const fm = models.find(m => m.id === fid);
                    return (
                      <div key={fid} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px]">
                        <span>#{idx + 1} {fm ? fm.display_name : fid}</span>
                        {idx > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const next = [...rrFallbackIds];
                              [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                              setRrFallbackIds(next);
                            }}
                            className="text-slate-500 hover:text-indigo-500"
                            aria-label="Move fallback up"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setRrFallbackIds(prev => prev.filter(x => x !== fid))}
                          className="text-red-500 hover:text-red-400"
                          aria-label="Remove fallback"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Required Capabilities (CSV)</label>
                <input type="text" value={rrReqCaps} onChange={e => setRrReqCaps(e.target.value)} placeholder="coding, reasoning" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Required Input Modalities (CSV)</label>
                <input type="text" value={rrReqInMods} onChange={e => setRrReqInMods(e.target.value)} placeholder="text, image" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Required Output Modalities (CSV)</label>
                <input type="text" value={rrReqOutMods} onChange={e => setRrReqOutMods(e.target.value)} placeholder="text" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-center">
              <div>
                <label className="block font-semibold mb-1">Max Tokens Cap</label>
                <input type="number" min={128} value={rrMaxTokens} onChange={e => setRrMaxTokens(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Temp Cap</label>
                <input type="number" step="0.1" min={0} max={2} value={rrTemp} onChange={e => setRrTemp(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <label className="flex items-center gap-2 cursor-pointer pt-4">
                <input type="checkbox" checked={rrReqTools} onChange={e => setRrReqTools(e.target.checked)} className="accent-indigo-600 rounded" />
                <span>Require Tools</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer pt-4">
                <input type="checkbox" checked={rrReqStruct} onChange={e => setRrReqStruct(e.target.checked)} className="accent-indigo-600 rounded" />
                <span>Require JSON</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setRrModalOpen(false)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">Cancel</button>
              <button type="submit" disabled={rrSaving} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5">
                {rrSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Routing Rule</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EXPLICIT CONFIRMATION MODAL */}
      {confirmAction && (
        <div className="fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs shadow-2xl">
            <div className="flex items-start gap-3">
              <div
                className={`p-2 rounded-xl shrink-0 ${
                  confirmAction.tone === 'red'
                    ? 'bg-red-100 dark:bg-red-500/20 text-red-600 dark:text-red-400'
                    : 'bg-amber-100 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400'
                }`}
              >
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">{confirmAction.title}</h4>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{confirmAction.description}</p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmAction(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmAction.onConfirm();
                    setConfirmAction(null);
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                className={`px-4 py-2 rounded-xl text-white font-semibold flex items-center gap-1.5 ${
                  confirmAction.tone === 'red'
                    ? 'bg-red-600 hover:bg-red-500'
                    : 'bg-amber-600 hover:bg-amber-500'
                }`}
              >
                {confirmBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{confirmAction.confirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* MODEL DETAIL, CAPABILITY VERIFICATION & LINEAGE MODAL */}
      {detailModalOpen && detailModel && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-3xl w-full p-6 space-y-4 text-xs shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  {detailModel.display_name} — Schema, Capabilities &amp; Cost Lineage
                </h4>
                <p className="font-mono text-[11px] text-slate-500">
                  {detailModel.provider_model_id} &bull; {detailModel.provider_code || detailModel.provider_id} &bull; {detailModel.category}
                </p>
              </div>
              <button type="button" onClick={() => setDetailModalOpen(false)} className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailLoading ? (
              <HacosLoadingState label="Loading model details, cost snapshots, and staff bindings..." />
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                    <p className="text-[10px] font-mono uppercase text-slate-500">Capability Verification</p>
                    <div className="flex items-center gap-2">
                      <HacosStatusBadge
                        label={detailModel.capabilities_verified ? 'Verified' : 'Unverified'}
                        tone={detailModel.capabilities_verified ? 'emerald' : 'amber'}
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 font-mono">
                      Source: {detailModel.capability_source || 'unverified'}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                    <p className="text-[10px] font-mono uppercase text-slate-500">Pricing Baseline</p>
                    <div className="flex items-center gap-2">
                      <HacosStatusBadge
                        label={detailModel.pricing_verified ? `v${detailModel.pricing_version ?? 1} Verified` : 'Unverified'}
                        tone={detailModel.pricing_verified ? 'emerald' : 'amber'}
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                      In ${detailModel.input_cost_usd} / Out ${detailModel.output_cost_usd} / Unit ${detailModel.unit_cost_usd}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                    <p className="text-[10px] font-mono uppercase text-slate-500">Telemetry &amp; Limits</p>
                    <p className="font-mono text-slate-800 dark:text-slate-200 tabular-nums">
                      {detailModel.total_requests ?? 0} reqs &bull; {detailModel.avg_latency_ms ?? 0}ms avg
                    </p>
                    <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                      Ctx {detailModel.context_window_tokens.toLocaleString()} &bull; RPM {detailModel.rpm_limit ?? '∞'}
                    </p>
                  </div>
                </div>

                {canManageModels && (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex-1 space-y-1">
                      <label className="block text-[10px] font-mono uppercase text-slate-500">
                        Verification Source / Evidence Reference
                      </label>
                      <input
                        type="text"
                        value={capSourceInput}
                        onChange={e => setCapSourceInput(e.target.value)}
                        placeholder="ceo_schema_review or runware_modelSearch_v1"
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                      />
                    </div>
                    <div className="flex items-center gap-2 pt-2 sm:pt-4">
                      <button
                        type="button"
                        disabled={verifyingCap}
                        onClick={() => handleVerifyModelCapabilities(detailModel, !detailModel.capabilities_verified)}
                        className={`px-3.5 py-2 rounded-xl font-semibold text-white whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                          detailModel.capabilities_verified
                            ? 'bg-amber-600 hover:bg-amber-500'
                            : 'bg-emerald-600 hover:bg-emerald-500'
                        }`}
                      >
                        {verifyingCap && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>{detailModel.capabilities_verified ? 'Mark Unverified' : 'Verify Capabilities'}</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-[10px] font-mono uppercase text-slate-500">
                    Supported Parameters ({detailModel.supported_parameters?.length || 0})
                  </p>
                  {detailModel.supported_parameters && detailModel.supported_parameters.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {detailModel.supported_parameters.map(param => (
                        <span key={param} className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                          {param}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-500 italic">No explicit parameter schema synced yet.</p>
                  )}
                </div>

                {detailModel.model_schema && Object.keys(detailModel.model_schema).length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[10px] font-mono uppercase text-slate-500">Provider Parameter Schema</p>
                    <pre className="p-3 rounded-xl bg-slate-900 text-emerald-300 font-mono text-[10px] overflow-x-auto max-h-48">
                      {JSON.stringify(detailModel.model_schema, null, 2)}
                    </pre>
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-[10px] font-mono uppercase text-slate-500">
                    Historical Provider Cost Snapshots ({detailSnapshots.length})
                  </p>
                  {detailSnapshots.length === 0 ? (
                    <p className="text-slate-500 italic">No immutable cost snapshots recorded for this model yet.</p>
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                      <table className="w-full text-left text-[11px]">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500">
                            <th className="py-1.5 px-3">Ver</th>
                            <th className="py-1.5 px-3">Basis / Unit</th>
                            <th className="py-1.5 px-3 text-right">In / Out / Unit USD</th>
                            <th className="py-1.5 px-3">Source &amp; Effective</th>
                            <th className="py-1.5 px-3">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                          {detailSnapshots.map(cs => (
                            <tr key={cs.id}>
                              <td className="py-1.5 px-3 font-mono">v{cs.version_number}</td>
                              <td className="py-1.5 px-3 font-mono">{cs.pricing_basis || cs.pricing_unit}</td>
                              <td className="py-1.5 px-3 text-right font-mono">
                                ${cs.input_cost_usd} / ${cs.output_cost_usd} / ${cs.unit_cost_usd}
                              </td>
                              <td className="py-1.5 px-3 text-slate-600 dark:text-slate-400">
                                {cs.pricing_source} &bull; {cs.effective_date}
                              </td>
                              <td className="py-1.5 px-3">
                                <HacosStatusBadge label={cs.pricing_verified ? 'Verified' : 'Unverified'} tone={cs.pricing_verified ? 'emerald' : 'amber'} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <p className="text-[10px] font-mono uppercase text-slate-500">
                    Active Staff &amp; Department Assignments ({detailAssignments.length})
                  </p>
                  {detailAssignments.length === 0 ? (
                    <p className="text-slate-500 italic">No explicit staff or department assignments reference this model yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {detailAssignments.map(a => (
                        <div key={a.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                          <div>
                            <span className="font-mono font-semibold text-slate-900 dark:text-white">{a.assignment_code}</span>
                            <span className="text-slate-500 ml-2">
                              {a.assignment_scope} &bull; {a.department_code}
                              {a.user_name ? ` (${a.user_name})` : ''}
                              {a.ai_employee_name ? ` (${a.ai_employee_name})` : ''}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] text-slate-500">{a.workflow_stage || a.workflow_step}</span>
                            <HacosStatusBadge label={a.status} tone={a.status === 'active' ? 'emerald' : 'slate'} />
                          </div>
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
  );
}
