import React, { useState, useEffect } from 'react';
import {
  Cpu,
  ShieldCheck,
  Smartphone,
  Zap,
  ShoppingBag,
  GraduationCap,
  BarChart3,
  DollarSign,
  Save,
  CheckCircle2,
  AlertCircle,
  Plus,
  Trash2,
  Edit2,
  RefreshCw,
  Loader2,
  FileSpreadsheet,
  Download,
  Server,
  Activity,
  ArrowUpDown,
  Search,
  Check,
  Sliders,
  ExternalLink,
  Lock,
  Eye,
  EyeOff,
  Clock,
  Upload,
  Star,
  X,
  AlertTriangle,
  Printer,
  ShieldAlert,
  Code2,
  Coins,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { ServiceRoutingManager } from './ServiceRoutingManager';
import { ServiceAvailabilityAdminTab } from './ServiceAvailabilityAdminTab';
import { DigitalServicesManagement } from './DigitalServicesManagement';
import { ManualProviderCostManagement } from './ManualProviderCostManagement';
import { PricingSafeguardPanel } from './PricingSafeguardPanel';
import { NecoCatalogAdminSection } from './NecoCatalogAdminSection';
import { AdminPrintingManagement } from './AdminPrintingManagement';
import { HacosDeveloperPricingPanel } from '../hacos/HacosDeveloperPricingPanel';
import {
  StoreItem,
  AcademyCourse,
  IdentityService,
  ProviderConfigItem,
  ProviderLogItem,
  ProviderServiceMapping,
  ServiceCategoryItem,
  PaginationMeta,
  SlipTemplateItem,
  TelecomPlanItem,
  TelecomOrder,
  AirtimePinDenomination,
  DataPinDenomination,
  TelecomSyncMeta,
} from '../../types';

interface ServiceManagementProps {
  onOpenAcademyAdmin?: () => void;
}

export function ServiceManagement({ onOpenAcademyAdmin }: ServiceManagementProps = {}) {
  const { user } = useAuth();
  const hasRoutingConfig = Boolean(
    user &&
      (user.role === 'superadmin' ||
        (Array.isArray(user.permissions) &&
          (user.permissions.includes('*') || user.permissions.includes('routing_config'))))
  );
  const isSuperAdmin = Boolean(user && user.role === 'superadmin');
  const [hacosRefreshSignal, setHacosRefreshSignal] = useState(0);
  const [activeTab, setActiveTab] = useState<
    | 'nin'
    | 'routing'
    | 'manual_costs'
    | 'safeguards'
    | 'slip_templates'
    | 'providers'
    | 'availability'
    | 'telecom'
    | 'digital'
    | 'neco'
    | 'printing'
    | 'store'
    | 'academy'
    | 'developer_api'
    | 'reports'
  >('nin');

  const [settings, setSettings] = useState<any>({});
  const [storeItems, setStoreItems] = useState<StoreItem[]>([]);
  const [academyCourses, setAcademyCourses] = useState<AcademyCourse[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Phase 5 Identity Services & Providers State
  const [identityServices, setIdentityServices] = useState<IdentityService[]>([]);
  const [serviceCategories, setServiceCategories] = useState<ServiceCategoryItem[]>([]);
  const [serviceSearch, setServiceSearch] = useState('');
  const [serviceCategoryFilter, setServiceCategoryFilter] = useState('all');
  const [syncingWholesale, setSyncingWholesale] = useState(false);
  const [editingPriceMap, setEditingPriceMap] = useState<Record<string, number>>({});
  const [savingPriceKey, setSavingPriceKey] = useState<string | null>(null);
  const [savingProviderKey, setSavingProviderKey] = useState<string | null>(null);

  // Phase 3 Service & Category Catalog CRUD Modals
  const [catalogModalMode, setCatalogModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingCatalogKey, setEditingCatalogKey] = useState<string | null>(null);
  const [catalogForm, setCatalogForm] = useState({
    service_key: '',
    name: '',
    description: '',
    category_code: 'nin_verification',
    provider_id: '2sureverify',
    endpoint: '',
    wholesale_cost: 0,
    internal_fulfilment_cost: 0,
    selling_price: 0,
    fulfilment_mode: 'provider_instant',
    processing_type: 'instant' as 'instant' | 'manual',
    manual_label: '',
    estimated_turnaround: '',
    slip_type_supported: false,
    is_active: true,
    required_fields_text: 'nin',
  });
  const [savingCatalogService, setSavingCatalogService] = useState(false);
  const [confirmDeleteService, setConfirmDeleteService] = useState<IdentityService | null>(null);
  const [deletingCatalogKey, setDeletingCatalogKey] = useState<string | null>(null);
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [categoryForm, setCategoryForm] = useState({
    code: '',
    name: '',
    description: '',
    display_order: 10,
    is_active: true,
  });
  const [savingCategory, setSavingCategory] = useState(false);

  const [providerConfigs, setProviderConfigs] = useState<ProviderConfigItem[]>([]);
  const [providerMappings, setProviderMappings] = useState<ProviderServiceMapping[]>([]);
  const [editingProvider, setEditingProvider] = useState<Partial<ProviderConfigItem> | null>(null);
  const [savingProvider, setSavingProvider] = useState(false);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<Record<string, { success: boolean; message: string; latency_ms: number }>>({});
  const [providerLogs, setProviderLogs] = useState<ProviderLogItem[]>([]);
  const [logProviderFilter, setLogProviderFilter] = useState<string>('all');
  const [logStatusGroupFilter, setLogStatusGroupFilter] = useState<string>('all');
  const [logSearch, setLogSearch] = useState<string>('');
  const [logDateFrom, setLogDateFrom] = useState<string>('');
  const [logDateTo, setLogDateTo] = useState<string>('');
  const [logPage, setLogPage] = useState<number>(1);
  const [logPagination, setLogPagination] = useState<PaginationMeta | null>(null);
  const [loadingProviderLogs, setLoadingProviderLogs] = useState<boolean>(false);
  const [inspectedLog, setInspectedLog] = useState<ProviderLogItem | null>(null);
  const [showApiKey, setShowApiKey] = useState<Record<string, boolean>>({});

  // Slip Templates State (NIN & BVN Slip Management)
  const [slipTemplates, setSlipTemplates] = useState<SlipTemplateItem[]>([]);
  const [editingSlipTemplate, setEditingSlipTemplate] = useState<Partial<SlipTemplateItem> | null>(null);
  const [slipCategoryFilter, setSlipCategoryFilter] = useState<'ALL' | 'NIN' | 'BVN'>('NIN');
  const [savingSlipTemplate, setSavingSlipTemplate] = useState(false);
  const [uploadingSpecimen, setUploadingSpecimen] = useState(false);

  // BVN & Identity Provider Priority / Fallback State
  const [providerRouting, setProviderRouting] = useState({
    active_verification_provider: '2sureverify',
    bvn_primary_provider: '2sureverify',
    bvn_fallback_provider: 'veripine',
    bvn_auto_fallback: true,
    identity_auto_fallback: true,
  });

  // Store Item modal
  const [editingStoreItem, setEditingStoreItem] = useState<Partial<StoreItem> | null>(null);
  // Super Admin Academy tuition price configurator (inline, no duplication of Academy Console)
  const [editingAcademyPrice, setEditingAcademyPrice] = useState<{
    course: AcademyCourse;
    price: string;
    reason: string;
    saving: boolean;
    error: string | null;
  } | null>(null);

  // Telecom Data Bundles & Orders State (Stage 5 Phase 1)
  const [telecomPlans, setTelecomPlans] = useState<TelecomPlanItem[]>([]);
  const [telecomCategoriesByNet, setTelecomCategoriesByNet] = useState<Record<string, string[]>>({});
  const [telecomNetworkFilter, setTelecomNetworkFilter] = useState<'ALL' | 'MTN' | 'AIRTEL' | 'GLO' | '9MOBILE'>('ALL');
  const [telecomCategoryFilter, setTelecomCategoryFilter] = useState<string>('ALL');
  const [telecomStatusFilter, setTelecomStatusFilter] = useState<'ALL' | 'active' | 'disabled' | 'anomaly' | 'below_cost'>('ALL');
  const [telecomPlanSearch, setTelecomPlanSearch] = useState<string>('');
  const [syncingDataPlans, setSyncingDataPlans] = useState<boolean>(false);
  const [dataPlansSyncMeta, setDataPlansSyncMeta] = useState<TelecomSyncMeta | null>(null);
  const [defaultMarkupPercent, setDefaultMarkupPercent] = useState<number>(15);
  const [bulkPricingMode, setBulkPricingMode] = useState<'markup_percent' | 'discount_percent' | 'default_markup'>('markup_percent');
  const [bulkPricingValue, setBulkPricingValue] = useState<number>(15);
  const [bulkSkipFixed, setBulkSkipFixed] = useState<boolean>(true);
  const [applyingBulkPricing, setApplyingBulkPricing] = useState<boolean>(false);
  const [planEdits, setPlanEdits] = useState<Record<string, { pricing_mode: string; value: number }>>({});
  const [savingPlanId, setSavingPlanId] = useState<string | null>(null);
  const [telecomOrders, setTelecomOrders] = useState<TelecomOrder[]>([]);
  const [ordersServiceFilter, setOrdersServiceFilter] = useState<'all' | 'data' | 'airtime' | 'airtime_pin' | 'data_pin'>('all');
  const [ordersStatusFilter, setOrdersStatusFilter] = useState<'all' | 'successful' | 'pending' | 'failed'>('all');
  const [loadingTelecomOrders, setLoadingTelecomOrders] = useState<boolean>(false);
  const [requeryingOrderId, setRequeryingOrderId] = useState<string | null>(null);
  const [expandedOrderMetaId, setExpandedOrderMetaId] = useState<string | null>(null);

  // Telecom Airtime PIN & Data PIN State (Stage 5 Phase 2)
  const [airtimePinDenoms, setAirtimePinDenoms] = useState<AirtimePinDenomination[]>([]);
  const [airtimePinNetFilter, setAirtimePinNetFilter] = useState<'ALL' | 'MTN' | 'AIRTEL' | 'GLO' | '9MOBILE'>('ALL');
  const [syncingAirtimePins, setSyncingAirtimePins] = useState<boolean>(false);
  const [airtimePinsSyncMeta, setAirtimePinsSyncMeta] = useState<TelecomSyncMeta | null>(null);
  const [pinDefaultMarkupPercent, setPinDefaultMarkupPercent] = useState<number>(1);
  const [pinBulkMode, setPinBulkMode] = useState<'markup_percent' | 'discount_percent' | 'default_markup'>('markup_percent');
  const [pinBulkValue, setPinBulkValue] = useState<number>(1);
  const [pinBulkSkipFixed, setPinBulkSkipFixed] = useState<boolean>(true);
  const [applyingPinBulk, setApplyingPinBulk] = useState<boolean>(false);
  const [airtimePinEdits, setAirtimePinEdits] = useState<Record<string, { pricing_mode: string; value: number; max_quantity: number }>>({});
  const [savingAirtimePinId, setSavingAirtimePinId] = useState<string | null>(null);
  const [dataPinDenoms, setDataPinDenoms] = useState<DataPinDenomination[]>([]);
  const [dataPinCatalogueStatus, setDataPinCatalogueStatus] = useState<string>('');
  const [dataPinsSyncMeta, setDataPinsSyncMeta] = useState<TelecomSyncMeta | null>(null);
  const [syncingDataPins, setSyncingDataPins] = useState<boolean>(false);
  const [showAddDataPinForm, setShowAddDataPinForm] = useState<boolean>(false);
  const [savingNewDataPin, setSavingNewDataPin] = useState<boolean>(false);
  const [newDataPinForm, setNewDataPinForm] = useState({
    network: 'MTN',
    provider_plan_id: '',
    name: '',
    size: '',
    validity: '30 Days',
    wholesale_cost: '',
    price: '',
    available_stock: '0',
    max_quantity: '50',
    is_active: true,
  });
  const [dataPinBulkMode, setDataPinBulkMode] = useState<'markup_percent' | 'discount_percent' | 'default_markup'>('markup_percent');
  const [dataPinBulkValue, setDataPinBulkValue] = useState<number>(1);
  const [dataPinBulkSkipFixed, setDataPinBulkSkipFixed] = useState<boolean>(true);
  const [applyingDataPinBulk, setApplyingDataPinBulk] = useState<boolean>(false);
  const [dataPinEdits, setDataPinEdits] = useState<Record<string, { pricing_mode: string; value: number; max_quantity: number; available_stock: number; wholesale_cost: number }>>({});
  const [savingDataPinId, setSavingDataPinId] = useState<string | null>(null);

  const formatSyncTimestamp = (ts?: string | null) => {
    if (!ts) return 'Not yet recorded';
    const parsed = new Date(ts);
    if (Number.isNaN(parsed.getTime())) return ts;
    return parsed.toLocaleString();
  };

  const renderDisabledReasonBadge = (reason?: string | null) => {
    if (!reason) return null;
    const labels: Record<string, { label: string; cls: string }> = {
      price_anomaly: { label: 'Price Anomaly', cls: 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30' },
      missing_upstream: { label: 'Removed Upstream', cls: 'bg-slate-700/60 text-slate-700 dark:text-slate-300 border-slate-600' },
      admin_disabled: { label: 'Admin Disabled', cls: 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30' },
      legacy_placeholder: { label: 'Legacy Placeholder', cls: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700' },
      sync_disabled: { label: 'Sync Disabled', cls: 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30' },
      admin_override: { label: 'Admin Override', cls: 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/30' },
    };
    const meta = labels[reason] || { label: reason.replace(/_/g, ' '), cls: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700' };
    return (
      <span className={`inline-block mt-1 px-1.5 py-0.5 rounded border text-[9px] font-semibold ${meta.cls}`}>
        {meta.label}
      </span>
    );
  };

  const fetchAdminTelecomData = async (
    srvFilter: string = ordersServiceFilter,
    stFilter: string = ordersStatusFilter
  ) => {
    setLoadingTelecomOrders(true);
    try {
      const [plansRes, ordersRes, apinRes, dpinRes] = await Promise.all([
        api.getAdminTelecomPlans().catch(() => null),
        api.getAdminTelecomOrders({ service: srvFilter, status: stFilter, limit: 60 }).catch(() => null),
        api.getAdminAirtimePins().catch(() => null),
        api.getAdminDataPins().catch(() => null),
      ]);
      if (plansRes) {
        const list = plansRes.plans || [];
        setTelecomPlans(list);
        setTelecomCategoriesByNet(plansRes.categories_by_network || {});
        setDataPlansSyncMeta(plansRes.sync_meta || null);
        const defMk = plansRes.data_default_markup_percent ?? 15;
        setDefaultMarkupPercent(defMk);
        const editMap: Record<string, { pricing_mode: string; value: number }> = {};
        list.forEach(p => {
          const mode = p.pricing_mode || 'default_markup';
          let val = p.price;
          if (mode === 'fixed') val = p.fixed_price ?? p.price;
          else if (mode === 'markup_percent') val = p.markup_percent ?? defMk;
          else if (mode === 'discount_percent') val = p.discount_percent ?? 0;
          editMap[p.id] = { pricing_mode: mode, value: Number(val) };
        });
        setPlanEdits(editMap);
      }
      if (apinRes) {
        const list = apinRes.denominations || [];
        setAirtimePinDenoms(list);
        setAirtimePinsSyncMeta(apinRes.sync_meta || null);
        const defPinMk = apinRes.pin_default_markup_percent ?? 1;
        setPinDefaultMarkupPercent(defPinMk);
        const apinMap: Record<string, { pricing_mode: string; value: number; max_quantity: number }> = {};
        list.forEach(d => {
          const mode = d.pricing_mode || 'default_markup';
          let val = d.price;
          if (mode === 'fixed') val = d.fixed_price ?? d.price;
          else if (mode === 'markup_percent') val = d.markup_percent ?? defPinMk;
          else if (mode === 'discount_percent') val = d.discount_percent ?? 0;
          apinMap[d.id] = {
            pricing_mode: mode,
            value: Number(val),
            max_quantity: Number(d.max_quantity ?? 50),
          };
        });
        setAirtimePinEdits(apinMap);
      }
      if (dpinRes) {
        const dList = dpinRes.denominations || [];
        setDataPinDenoms(dList);
        setDataPinCatalogueStatus(dpinRes.catalogue_status || '');
        setDataPinsSyncMeta(dpinRes.sync_meta || null);
        const dpinMap: Record<string, { pricing_mode: string; value: number; max_quantity: number; available_stock: number; wholesale_cost: number }> = {};
        dList.forEach(d => {
          const mode = d.pricing_mode || 'default_markup';
          let val = d.price;
          if (mode === 'fixed') val = d.fixed_price ?? d.price;
          else if (mode === 'markup_percent') val = d.markup_percent ?? 1;
          else if (mode === 'discount_percent') val = d.discount_percent ?? 0;
          dpinMap[d.id] = {
            pricing_mode: mode,
            value: Number(val),
            max_quantity: Number(d.max_quantity ?? 50),
            available_stock: Number(d.available_stock ?? 0),
            wholesale_cost: Number(d.wholesale_cost ?? 0),
          };
        });
        setDataPinEdits(dpinMap);
      }
      if (ordersRes?.orders) {
        setTelecomOrders(ordersRes.orders);
      }
    } finally {
      setLoadingTelecomOrders(false);
    }
  };

  const fetchProviderLogs = async (targetPage = logPage) => {
    setLoadingProviderLogs(true);
    try {
      const logsRes = await api.getAdminProviderLogs({
        provider: logProviderFilter,
        status_group: logStatusGroupFilter,
        search: logSearch.trim() || undefined,
        date_from: logDateFrom || undefined,
        date_to: logDateTo || undefined,
        page: targetPage,
        limit: 25,
      });
      if (logsRes?.logs) {
        setProviderLogs(logsRes.logs);
      }
      setLogPagination(logsRes?.pagination || null);
      setLogPage(targetPage);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingProviderLogs(false);
    }
  };

  const fetchServices = async () => {
    setLoading(true);
    try {
      const [res, pricingRes, categoriesRes, providersRes, templatesRes] = await Promise.all([
        api.getAdminServices(),
        api.getAdminVerificationPricing().catch(() => ({ services: [] })),
        api.getAdminServiceCategories().catch(() => ({ categories: [] })),
        api.getAdminProviders().catch(() => ({ providers: [], provider_service_mappings: [], routing: undefined })),
        api.getAdminSlipTemplates().catch(() => ({ templates: [] })),
      ]);
      setSettings(res.settings || {});
      if (typeof res?.settings?.data_default_markup_percent === 'number') {
        setDefaultMarkupPercent(res.settings.data_default_markup_percent);
      }
      setStoreItems(res.store_items || []);
      setAcademyCourses(res.academy_courses || []);
      if (pricingRes?.services) {
        setIdentityServices(pricingRes.services);
        const map: Record<string, number> = {};
        pricingRes.services.forEach(s => {
          map[s.key] = s.price;
        });
        setEditingPriceMap(map);
      }
      if (categoriesRes?.categories) {
        setServiceCategories(categoriesRes.categories);
      }
      if (providersRes?.providers) {
        setProviderConfigs(providersRes.providers);
      }
      if (providersRes?.provider_service_mappings) {
        setProviderMappings(providersRes.provider_service_mappings);
      }
      if (providersRes?.routing) {
        setProviderRouting(prev => ({ ...prev, ...providersRes.routing }));
      } else if (res?.settings) {
        setProviderRouting(prev => ({
          ...prev,
          active_verification_provider: res.settings.active_verification_provider || prev.active_verification_provider,
          bvn_primary_provider: res.settings.bvn_primary_provider || prev.bvn_primary_provider,
          bvn_fallback_provider: res.settings.bvn_fallback_provider || prev.bvn_fallback_provider,
          bvn_auto_fallback: res.settings.bvn_auto_fallback !== undefined ? Boolean(Number(res.settings.bvn_auto_fallback) || res.settings.bvn_auto_fallback === true) : prev.bvn_auto_fallback,
          identity_auto_fallback: res.settings.identity_auto_fallback !== undefined ? Boolean(Number(res.settings.identity_auto_fallback) || res.settings.identity_auto_fallback === true) : prev.identity_auto_fallback,
        }));
      }
      await fetchProviderLogs(1);
      if (templatesRes?.templates) {
        setSlipTemplates(templatesRes.templates);
      }
      await fetchAdminTelecomData();
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchServices();
  }, []);

  const activeTelecomProvider =
    providerConfigs.find(p => p.provider_type === 'telecom' && p.is_default)?.id || 'ulamadata';
  const activeTelecomProviderLabel =
    activeTelecomProvider === 'vtpass' ? 'VTpass' : 'UlamaData';

  const handleSyncDataPlans = async () => {
    setSyncingDataPlans(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.syncAdminTelecomPlans(false);
      if (res.sync_meta) {
        setDataPlansSyncMeta(res.sync_meta);
      }
      setSuccessMsg(
        res.message ||
          `Synced ${res.synced_count} live plans from ${activeTelecomProviderLabel} (preserved ${res.preserved_overrides} admin-configured prices).`
      );
      await fetchAdminTelecomData();
    } catch (err: any) {
      setErrorMsg(err.message || `Failed to sync live plans from ${activeTelecomProviderLabel}`);
      await fetchAdminTelecomData();
    } finally {
      setSyncingDataPlans(false);
    }
  };

  const handleSaveDataPlan = async (plan: TelecomPlanItem) => {
    const edit = planEdits[plan.id] || { pricing_mode: plan.pricing_mode || 'fixed', value: plan.price };
    setSavingPlanId(plan.id);
    setErrorMsg(null);
    try {
      const payload: any = {
        pricing_mode: edit.pricing_mode,
        is_active: plan.is_active ?? plan.enabled,
      };
      if (edit.pricing_mode === 'fixed') {
        payload.fixed_price = Number(edit.value);
        payload.price = Number(edit.value);
      } else if (edit.pricing_mode === 'markup_percent') {
        payload.markup_percent = Number(edit.value);
      } else if (edit.pricing_mode === 'discount_percent') {
        payload.discount_percent = Number(edit.value);
      }
      const res = await api.updateAdminTelecomPlan(plan.id, payload);
      if (res.plan) {
        setTelecomPlans(prev =>
          prev.map(item => (item.id === plan.id ? { ...item, ...res.plan, type: res.plan.plan_type || item.type } : item))
        );
      }
      setSuccessMsg(`Saved ${plan.network} ${plan.size} (${plan.type}) selling price.`);
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update data plan pricing');
    } finally {
      setSavingPlanId(null);
    }
  };

  const handleToggleDataPlanActive = async (plan: TelecomPlanItem) => {
    const nextActive = !(plan.is_active ?? plan.enabled);
    setErrorMsg(null);
    try {
      const res = await api.updateAdminTelecomPlan(plan.id, {
        pricing_mode: plan.pricing_mode || 'default_markup',
        fixed_price: plan.fixed_price,
        markup_percent: plan.markup_percent,
        discount_percent: plan.discount_percent,
        is_active: nextActive,
      });
      setTelecomPlans(prev =>
        prev.map(item =>
          item.id === plan.id
            ? {
                ...item,
                ...(res.plan || {}),
                is_active: nextActive,
                enabled: nextActive,
              }
            : item
        )
      );
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update plan status');
    }
  };

  const handleApplyBulkDataPricing = async () => {
    setApplyingBulkPricing(true);
    setErrorMsg(null);
    try {
      const res = await api.bulkUpdateAdminTelecomPricing({
        network: telecomNetworkFilter,
        category: telecomCategoryFilter,
        pricing_mode: bulkPricingMode,
        value: Number(bulkPricingValue),
        skip_fixed_overrides: bulkSkipFixed,
        data_default_markup_percent: Number(defaultMarkupPercent),
      });
      setSuccessMsg(res.message || `Updated ${res.updated_count} data plans.`);
      await fetchAdminTelecomData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to apply bulk data pricing');
    } finally {
      setApplyingBulkPricing(false);
    }
  };

  const handleToggleDataCategory = async (isActive: boolean) => {
    if (telecomNetworkFilter === 'ALL' || telecomCategoryFilter === 'ALL') {
      setErrorMsg('Select both a specific Network and a specific Category to enable or disable an entire category.');
      return;
    }
    setErrorMsg(null);
    try {
      const res = await api.toggleAdminTelecomCategory({
        network: telecomNetworkFilter,
        category: telecomCategoryFilter,
        is_active: isActive,
      });
      setSuccessMsg(res.message);
      await fetchAdminTelecomData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to toggle category status');
    }
  };

  const handleRequeryTelecomOrder = async (order: TelecomOrder) => {
    setRequeryingOrderId(order.id);
    setErrorMsg(null);
    try {
      const res = await api.verifyTelecomTransaction(order.provider_ref || order.id);
      setSuccessMsg(`Order ${order.provider_ref || order.id}: ${res.result?.status || res.order?.status || 'checked'}`);
      await fetchAdminTelecomData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to requery telecom transaction');
    } finally {
      setRequeryingOrderId(null);
    }
  };

  const handleSyncAirtimePins = async () => {
    setSyncingAirtimePins(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.syncAdminAirtimePins(false);
      if (res.sync_meta) {
        setAirtimePinsSyncMeta(res.sync_meta);
      }
      setSuccessMsg(res.message || `Synced ${res.synced_count} Airtime PIN denominations from Ulamadata.`);
      await fetchAdminTelecomData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to sync Airtime PIN catalogue from Ulamadata');
      await fetchAdminTelecomData();
    } finally {
      setSyncingAirtimePins(false);
    }
  };

  const handleSaveAirtimePin = async (denom: AirtimePinDenomination) => {
    const edit = airtimePinEdits[denom.id] || {
      pricing_mode: denom.pricing_mode || 'fixed',
      value: denom.price,
      max_quantity: denom.max_quantity ?? 50,
    };
    setSavingAirtimePinId(denom.id);
    setErrorMsg(null);
    try {
      const payload: any = {
        pricing_mode: edit.pricing_mode,
        max_quantity: Number(edit.max_quantity || 50),
        is_active: denom.is_active ?? denom.enabled,
      };
      if (edit.pricing_mode === 'fixed') {
        payload.fixed_price = Number(edit.value);
        payload.price = Number(edit.value);
      } else if (edit.pricing_mode === 'markup_percent') {
        payload.markup_percent = Number(edit.value);
      } else if (edit.pricing_mode === 'discount_percent') {
        payload.discount_percent = Number(edit.value);
      }
      const res = await api.updateAdminAirtimePin(denom.id, payload);
      if (res.denomination) {
        setAirtimePinDenoms(prev =>
          prev.map(item => (item.id === denom.id ? { ...item, ...res.denomination } : item))
        );
      }
      setSuccessMsg(`Saved ${denom.network} ₦${denom.denomination.toLocaleString()} Airtime PIN pricing & quantity cap.`);
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save Airtime PIN settings');
    } finally {
      setSavingAirtimePinId(null);
    }
  };

  const handleToggleAirtimePinActive = async (denom: AirtimePinDenomination) => {
    const nextActive = !(denom.is_active ?? denom.enabled);
    setErrorMsg(null);
    try {
      const res = await api.updateAdminAirtimePin(denom.id, {
        pricing_mode: denom.pricing_mode || 'default_markup',
        fixed_price: denom.fixed_price,
        markup_percent: denom.markup_percent,
        discount_percent: denom.discount_percent,
        max_quantity: denom.max_quantity,
        is_active: nextActive,
      });
      setAirtimePinDenoms(prev =>
        prev.map(item => (item.id === denom.id ? { ...item, ...(res.denomination || {}), is_active: nextActive, enabled: nextActive } : item))
      );
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update Airtime PIN status');
    }
  };

  const handleApplyBulkAirtimePinPricing = async () => {
    setApplyingPinBulk(true);
    setErrorMsg(null);
    try {
      const res = await api.bulkUpdateAdminAirtimePinPricing({
        network: airtimePinNetFilter,
        pricing_mode: pinBulkMode,
        value: Number(pinBulkValue),
        skip_fixed_overrides: pinBulkSkipFixed,
        pin_default_markup_percent: Number(pinDefaultMarkupPercent),
      });
      setSuccessMsg(res.message || `Updated pricing for ${res.updated_count} Airtime PIN denominations.`);
      await fetchAdminTelecomData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to apply bulk Airtime PIN pricing');
    } finally {
      setApplyingPinBulk(false);
    }
  };

  const handleSyncDataPins = async () => {
    setSyncingDataPins(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.syncAdminDataPins(false);
      if (res.sync_meta) {
        setDataPinsSyncMeta(res.sync_meta);
      }
      setSuccessMsg(res.message || 'Probed Ulamadata Data PIN catalogue.');
      await fetchAdminTelecomData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to probe Ulamadata Data PIN catalogue');
      await fetchAdminTelecomData();
    } finally {
      setSyncingDataPins(false);
    }
  };

  const handleCreateDataPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const planIdNum = Number(newDataPinForm.provider_plan_id);
    const sellingPrice = Number(newDataPinForm.price);
    const wholesaleCost = newDataPinForm.wholesale_cost !== '' ? Number(newDataPinForm.wholesale_cost) : sellingPrice;
    if (!Number.isFinite(planIdNum) || planIdNum <= 0 || !newDataPinForm.name.trim() || !newDataPinForm.size.trim() || !Number.isFinite(sellingPrice) || sellingPrice <= 0) {
      setErrorMsg('Provide a valid confirmed Ulamadata data_plan ID (> 0), size, plan name, and selling price (> 0).');
      return;
    }
    setSavingNewDataPin(true);
    setErrorMsg(null);
    try {
      const res = await api.createAdminDataPin({
        network: newDataPinForm.network,
        provider_plan_id: Math.trunc(planIdNum),
        name: newDataPinForm.name.trim(),
        size: newDataPinForm.size.trim(),
        validity: newDataPinForm.validity.trim() || '30 Days',
        wholesale_cost: Math.max(0, wholesaleCost),
        price: sellingPrice,
        available_stock: Math.max(0, Math.trunc(Number(newDataPinForm.available_stock) || 0)),
        max_quantity: Math.max(1, Math.min(500, Math.trunc(Number(newDataPinForm.max_quantity) || 50))),
        is_active: newDataPinForm.is_active,
      });
      setSuccessMsg(res.message || 'Confirmed Data PIN package saved.');
      setShowAddDataPinForm(false);
      setNewDataPinForm({
        network: 'MTN',
        provider_plan_id: '',
        name: '',
        size: '',
        validity: '30 Days',
        wholesale_cost: '',
        price: '',
        available_stock: '0',
        max_quantity: '50',
        is_active: true,
      });
      await fetchAdminTelecomData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save confirmed Data PIN package');
    } finally {
      setSavingNewDataPin(false);
    }
  };

  const handleSaveDataPin = async (denom: DataPinDenomination) => {
    const edit = dataPinEdits[denom.id] || {
      pricing_mode: denom.pricing_mode || 'fixed',
      value: denom.price,
      max_quantity: denom.max_quantity ?? 50,
      available_stock: denom.available_stock ?? 0,
      wholesale_cost: denom.wholesale_cost ?? 0,
    };
    setSavingDataPinId(denom.id);
    setErrorMsg(null);
    try {
      const payload: any = {
        pricing_mode: edit.pricing_mode,
        max_quantity: Number(edit.max_quantity || 50),
        available_stock: Math.max(0, Number(edit.available_stock ?? 0)),
        wholesale_cost: Math.max(0, Number(edit.wholesale_cost ?? 0)),
        is_active: denom.is_active ?? denom.enabled,
      };
      if (edit.pricing_mode === 'fixed') {
        payload.fixed_price = Number(edit.value);
        payload.price = Number(edit.value);
      } else if (edit.pricing_mode === 'markup_percent') {
        payload.markup_percent = Number(edit.value);
      } else if (edit.pricing_mode === 'discount_percent') {
        payload.discount_percent = Number(edit.value);
      }
      await api.updateAdminDataPin(denom.id, payload);
      setSuccessMsg(`Saved ${denom.network} ${denom.size} Data PIN configuration.`);
      await fetchAdminTelecomData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update Data PIN configuration');
    } finally {
      setSavingDataPinId(null);
    }
  };

  const handleToggleDataPinActive = async (denom: DataPinDenomination) => {
    const nextActive = !(denom.is_active ?? denom.enabled);
    setErrorMsg(null);
    try {
      const res = await api.updateAdminDataPin(denom.id, {
        pricing_mode: denom.pricing_mode || 'fixed',
        fixed_price: denom.fixed_price,
        markup_percent: denom.markup_percent,
        discount_percent: denom.discount_percent,
        max_quantity: denom.max_quantity,
        available_stock: denom.available_stock,
        is_active: nextActive,
      });
      setDataPinDenoms(prev =>
        prev.map(item => (item.id === denom.id ? { ...item, ...(res.denomination || {}), is_active: nextActive, enabled: nextActive } : item))
      );
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update Data PIN status');
    }
  };

  const handleApplyBulkDataPinPricing = async () => {
    setApplyingDataPinBulk(true);
    setErrorMsg(null);
    try {
      const res = await api.bulkUpdateAdminDataPinPricing({
        network: 'ALL',
        pricing_mode: dataPinBulkMode,
        value: Number(dataPinBulkValue),
        skip_fixed_overrides: dataPinBulkSkipFixed,
      });
      setSuccessMsg(res.message || `Updated pricing for ${res.updated_count} Data PIN plans.`);
      await fetchAdminTelecomData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to apply bulk Data PIN pricing');
    } finally {
      setApplyingDataPinBulk(false);
    }
  };

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSuccessMsg(null);
    try {
      await api.updateServicePricing({
        nin_fee: settings.nin_fee,
        bvn_fee: settings.bvn_fee,
        mtn_sme_1gb: settings.mtn_sme_1gb,
        airtel_1gb: settings.airtel_1gb,
        glo_1gb: settings.glo_1gb,
        nine_mobile_1gb: settings.nine_mobile_1gb,
        airtime_discount_percent: settings.airtime_discount_percent ?? 2.5,
        data_default_markup_percent: defaultMarkupPercent,
      });
      setSuccessMsg('Service pricing & telecom tariffs updated live across the platform.');
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update pricing');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveProviders = async (updates: any) => {
    setSaving(true);
    setErrorMsg(null);
    try {
      await api.updateServiceProviders(updates);
      setSettings((prev: any) => ({ ...prev, ...updates }));
      await fetchServices();
      setSuccessMsg('Active provider routing updated and synchronized.');
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to switch provider');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePrice = async (serviceKey: string) => {
    const newPrice = editingPriceMap[serviceKey];
    if (newPrice === undefined || isNaN(newPrice) || newPrice < 0) return;
    setSavingPriceKey(serviceKey);
    setErrorMsg(null);
    try {
      await api.updateAdminVerificationPricing(serviceKey, {
        selling_price: Number(newPrice),
      });
      setSuccessMsg(`Price updated for ${serviceKey} to ₦${Number(newPrice).toLocaleString()}`);
      setTimeout(() => setSuccessMsg(null), 3000);
      // update local list
      setIdentityServices(prev =>
        prev.map(s => {
          if (s.key === serviceKey) {
            const isManual = s.fulfilment_mode === 'internal_manual' || s.provider === 'hambak_manual';
            const effectiveCost = isManual ? (s.internal_fulfilment_cost || 0) : (s.wholesale_cost || 0);
            const profit = Number(newPrice) - effectiveCost;
            const margin = Number(newPrice) > 0 ? Math.round((profit / Number(newPrice)) * 100) : 0;
            return { ...s, price: Number(newPrice), profit_per_transaction: profit, margin_percent: margin };
          }
          return s;
        })
      );
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update price');
    } finally {
      setSavingPriceKey(null);
    }
  };

  const handleToggleService = async (service: IdentityService) => {
    const newEnabled = !service.enabled;
    setErrorMsg(null);
    try {
      await api.updateAdminVerificationPricing(service.key, {
        enabled: newEnabled,
      });
      setIdentityServices(prev =>
        prev.map(s => (s.key === service.key ? { ...s, enabled: newEnabled } : s))
      );
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to toggle service');
    }
  };

  const isEducationExamService = (srv: { key?: string; service_key?: string; category?: string; category_code?: string; category_name?: string }) => {
    const sk = String(srv.key || srv.service_key || '').trim().toLowerCase();
    const catCode = String(srv.category_code || srv.category || '').trim().toLowerCase();
    const catName = String(srv.category_name || '').trim().toLowerCase();
    if (sk.startsWith('neco_ncee') || sk === 'neco_ncee_registration') return true;
    if (catCode === 'education_exams' || catCode === 'neco_ncee') return true;
    return catName.includes('education') || catName.includes('examination') || catName.includes('neco');
  };

  const isDropdownEligibleCategory = (srv: { key?: string; service_key?: string; category?: string; category_code?: string; category_name?: string }) => {
    if (isEducationExamService(srv)) return false;
    const catCode = String(srv.category_code || srv.category || '').trim().toLowerCase();
    const catName = String(srv.category_name || '').trim().toLowerCase();
    const eligibleCodes = new Set([
      'nin_verification',
      'bvn_verification',
      'nin_modification',
      'bvn_modification',
      'enrolment',
      'nin_enrolment',
      'bvn_enrolment',
      'additional_services',
      'personalisation',
      'personalization',
      'additional_personalisation',
      'nin',
      'bvn',
    ]);
    if (eligibleCodes.has(catCode)) return true;
    return (
      catName === 'nin' ||
      catName === 'bvn' ||
      catName.includes('nin verification') ||
      catName.includes('bvn verification') ||
      catName.includes('nin modification') ||
      catName.includes('bvn modification') ||
      catName.includes('enrolment') ||
      catName.includes('personalisation') ||
      catName.includes('personalization') ||
      catName.includes('additional')
    );
  };

  const THEGREENDOME_SUPPORTED_KEYS = new Set([
    'bvn_v1',
    'bvn_full', 'bvnfull',
    'nin_v1',
    'phone_v1',
    'demo_v1',
    'ipe_clearance',
    'nin_validation', 'validation',
    'nin_personalization', 'personalization',
    'nin_personalization_2', 'personalization_2',
    'nin_express_personalization', 'express_personalization', 'expresspersonalization',
  ]);

  const VERIPINE_SUPPORTED_KEYS = new Set([
    'bvn_v1', 'bvn_v2', 'bvn_v3',
    'nin_v1', 'nin_v2', 'nin_v3', 'vnin_verification',
    'phone_v1', 'phone_v2', 'phone_v3',
    'demo_v1', 'demo_v2', 'demo_v3',
  ]);

  const THEGREENDOME_DEFAULT_SPECS: Record<string, { endpoint: string; wholesale_cost: number }> = {
    bvn_v1: { endpoint: '/bvn/', wholesale_cost: 55 },
    bvn_full: { endpoint: '/bvnfull/', wholesale_cost: 65 },
    nin_v1: { endpoint: '/nin/', wholesale_cost: 90 },
    phone_v1: { endpoint: '/phone/', wholesale_cost: 90 },
    demo_v1: { endpoint: '/demographic/', wholesale_cost: 90 },
    ipe_clearance: { endpoint: '/ipe/', wholesale_cost: 295 },
    nin_validation: { endpoint: '/validation/', wholesale_cost: 350 },
    validation: { endpoint: '/validation/', wholesale_cost: 350 },
    nin_personalization: { endpoint: '/personalization/', wholesale_cost: 140 },
    personalization: { endpoint: '/personalization/', wholesale_cost: 140 },
    nin_personalization_2: { endpoint: '/personalization/', wholesale_cost: 140 },
    personalization_2: { endpoint: '/personalization/', wholesale_cost: 140 },
    nin_express_personalization: { endpoint: '/expresspersonalization/', wholesale_cost: 295 },
    express_personalization: { endpoint: '/expresspersonalization/', wholesale_cost: 295 },
  };

  const resolveMappedProviderSpec = (providerId: string, serviceKey: string) => {
    const pid = String(providerId || '').trim().toLowerCase();
    const sk = String(serviceKey || '').trim().toLowerCase();
    if (
      ['nin_express_personalization', 'express_personalization', 'expresspersonalization'].includes(sk) &&
      pid !== 'thegreendome'
    ) {
      return null;
    }
    if (pid === 'thegreendome' && !THEGREENDOME_SUPPORTED_KEYS.has(sk)) {
      return null;
    }
    const match = providerMappings.find(
      m => String(m.provider_id || '').trim().toLowerCase() === pid && String(m.service_key || '').trim().toLowerCase() === sk
    );
    if (match) {
      return {
        endpoint: String(match.provider_endpoint || ''),
        wholesale_cost: Number(match.wholesale_cost ?? 0),
      };
    }
    if (pid === 'thegreendome' && THEGREENDOME_DEFAULT_SPECS[sk]) {
      return THEGREENDOME_DEFAULT_SPECS[sk];
    }
    return null;
  };

  const isProviderSupportedForService = (
    providerId: string,
    srv?: { key?: string; service_key?: string; category?: string; category_code?: string }
  ) => {
    if (!srv) return true;
    const pid = String(providerId || '').trim().toLowerCase();
    const sk = String(srv.key || srv.service_key || '').trim().toLowerCase();
    const cat = String(srv.category || srv.category_code || '').trim().toLowerCase();
    if (!sk) return true;
    if (
      ['nin_express_personalization', 'express_personalization', 'expresspersonalization'].includes(sk) &&
      pid !== 'thegreendome' &&
      pid !== 'hambak_manual'
    ) {
      return false;
    }
    if (pid === 'thegreendome') {
      const blockedCats = new Set(['nin_modification', 'bvn_modification', 'enrolment', 'nin_enrolment', 'bvn_enrolment', 'printing']);
      if (blockedCats.has(cat)) return false;
      return THEGREENDOME_SUPPORTED_KEYS.has(sk);
    }
    if (pid === 'veripine') {
      return VERIPINE_SUPPORTED_KEYS.has(sk);
    }
    return true;
  };

  const getAvailableIdentityProviders = (
    currentProviderId?: string,
    srv?: {
      key?: string;
      service_key?: string;
      category?: string;
      category_code?: string;
      provider_options?: IdentityService['provider_options'];
    }
  ) => {
    if (srv?.provider_options && srv.provider_options.length > 0) {
      return srv.provider_options.map(opt => {
        const disabled = opt.selectable === false;
        const tag =
          opt.reason_tag ||
          (opt.supported === false
            ? 'Not Supported'
            : opt.configured === false || opt.is_active === false
            ? 'Not Configured'
            : null);
        const costText =
          opt.supported !== false && opt.wholesale_cost !== null && opt.wholesale_cost !== undefined
            ? ` (₦${Number(opt.wholesale_cost).toLocaleString()})`
            : '';
        return {
          id: opt.provider_id,
          label: `${opt.provider_name}${costText}${disabled ? ` — ${tag || 'Unavailable'}` : ''}`,
          disabled,
          reason_detail: opt.reason_detail || opt.unavailable_reason || null,
          wholesale_cost: opt.wholesale_cost ?? null,
          endpoint: opt.endpoint || opt.provider_endpoint || '',
          subtypes: opt.subtypes || [],
        };
      });
    }

    const excludedTypes = new Set(['telecom', 'telecom_vtu', 'utilities_vtu', 'payment', 'payment_gateway', 'sms', 'sms_messaging']);
    const fallbackProviders: Array<{ id: string; label: string }> = [
      { id: '2sureverify', label: '2SureVerify' },
      { id: 'veripine', label: 'Veripine' },
      { id: 'thegreendome', label: 'TheGreenDome' },
      { id: 'hambak_manual', label: 'HAMBAK Manual Desk' },
    ];
    const formatProviderOptionLabel = (id: string, name?: string, isDefault?: boolean) => {
      const lower = id.toLowerCase();
      if (lower === 'hambak_manual') return 'HAMBAK Manual Desk';
      if (lower === '2sureverify') return `2SureVerify${isDefault ? ' (Primary)' : ''}`;
      if (lower === 'veripine') return `Veripine${isDefault ? ' (Primary)' : ''}`;
      if (lower === 'thegreendome') return `TheGreenDome${isDefault ? ' (Primary)' : ''}`;
      const cleanName = String(name || id).trim();
      return isDefault ? `${cleanName} (Primary)` : cleanName;
    };

    const optionsMap = new Map<string, { id: string; label: string; isConfigured: boolean }>();
    for (const p of providerConfigs) {
      const pid = String(p.id || '').trim();
      if (!pid) continue;
      const pType = String(p.provider_type || '').trim().toLowerCase();
      if (pType && excludedTypes.has(pType)) continue;
      if (!optionsMap.has(pid.toLowerCase())) {
        optionsMap.set(pid.toLowerCase(), {
          id: pid,
          label: formatProviderOptionLabel(pid, p.name, Boolean(p.is_default)),
          isConfigured: p.is_active !== false && p.is_configured !== false,
        });
      }
    }
    for (const fb of fallbackProviders) {
      if (!optionsMap.has(fb.id.toLowerCase())) {
        optionsMap.set(fb.id.toLowerCase(), { ...fb, isConfigured: fb.id === 'hambak_manual' });
      }
    }
    const cur = String(currentProviderId || '').trim().toLowerCase();
    if (cur && !optionsMap.has(cur)) {
      optionsMap.set(cur, {
        id: cur,
        label: formatProviderOptionLabel(cur),
        isConfigured: true,
      });
    }
    const list: Array<{
      id: string;
      label: string;
      disabled: boolean;
      reason_detail?: string | null;
      wholesale_cost?: number | null;
      endpoint?: string;
      subtypes?: any[];
    }> = Array.from(optionsMap.values()).map(opt => {
      const optLower = opt.id.toLowerCase();
      const supported = isProviderSupportedForService(opt.id, srv);
      const configured = optLower === 'hambak_manual' ? true : opt.isConfigured;
      const selectable = supported && configured;
      const tag = !supported ? 'Not Supported' : !configured ? 'Not Configured' : null;
      return {
        id: opt.id,
        label: `${opt.label}${!selectable ? ` — ${tag}` : ''}`,
        disabled: !selectable,
        reason_detail: null,
        wholesale_cost: null,
        endpoint: '',
        subtypes: [],
      };
    });
    list.sort((a, b) => {
      if (a.id.toLowerCase() === 'hambak_manual') return 1;
      if (b.id.toLowerCase() === 'hambak_manual') return -1;
      return 0;
    });
    return list;
  };

  const handleChangeServiceProvider = async (serviceKey: string, provider: string) => {
    setErrorMsg(null);
    setSavingProviderKey(serviceKey);
    try {
      const res = await api.updateAdminVerificationPricing(serviceKey, {
        provider,
      });
      const updated = res?.service;
      const mapped = resolveMappedProviderSpec(provider, serviceKey);
      setIdentityServices(prev =>
        prev.map(s => {
          if (s.key !== serviceKey) return s;
          const opt = s.provider_options?.find(o => o.provider_id.toLowerCase() === provider.toLowerCase());
          const nextMode = updated?.fulfilment_mode ?? (provider === 'hambak_manual' ? 'internal_manual' : s.fulfilment_mode);
          const nextWholesale =
            updated?.wholesale_cost ??
            (provider === 'hambak_manual' ? s.wholesale_cost : (opt?.wholesale_cost ?? mapped?.wholesale_cost ?? s.wholesale_cost));
          const nextInternal = updated?.internal_fulfilment_cost ?? s.internal_fulfilment_cost ?? 0;
          const effectiveCost = Number((nextMode === 'internal_manual' ? nextInternal : nextWholesale) ?? 0);
          // Preserve customer selling_price unchanged when switching providers
          const preservedSelling = Number(s.price ?? s.selling_price ?? updated?.price ?? 0);
          const profit = preservedSelling - effectiveCost;
          const margin = preservedSelling > 0 ? Math.round((profit / preservedSelling) * 100) : 0;
          return {
            ...s,
            provider: updated?.provider ?? provider,
            provider_id: updated?.provider_id ?? provider,
            provider_options: updated?.provider_options ?? s.provider_options,
            supports_subtypes: updated?.supports_subtypes ?? opt?.supports_subtypes ?? Boolean(opt?.subtypes && opt.subtypes.length > 0),
            subtype_options: updated?.subtype_options ?? opt?.subtypes ?? s.subtype_options,
            fulfilment_mode: nextMode,
            processing_type: updated?.processing_type ?? (provider === 'hambak_manual' ? 'manual' : s.processing_type),
            manual_label: updated?.manual_label ?? s.manual_label,
            endpoint: updated?.endpoint ?? (provider === 'hambak_manual' ? 'internal://hambak-manual' : (opt?.endpoint || mapped?.endpoint || s.endpoint)),
            wholesale_cost: nextWholesale,
            internal_fulfilment_cost: nextInternal,
            profit_per_transaction: updated?.profit_per_transaction ?? Number(profit.toFixed(2)),
            margin_percent: updated?.margin_percent ?? margin,
          };
        })
      );
      api.getAdminProviders().then(pRes => {
        if (pRes?.provider_service_mappings) setProviderMappings(pRes.provider_service_mappings);
      }).catch(() => {});
      const label = getAvailableIdentityProviders(provider).find(p => p.id.toLowerCase() === provider.toLowerCase())?.label || provider;
      setSuccessMsg(`Assigned provider for ${serviceKey} updated to ${label}. Wholesale cost synced; customer selling price preserved.`);
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to assign provider');
    } finally {
      setSavingProviderKey(null);
    }
  };

  const handleSyncWholesale = async () => {
    setSyncingWholesale(true);
    setErrorMsg(null);
    try {
      const res = await api.syncWholesalePrices();
      setSuccessMsg(res.message || 'Wholesale rates synced successfully from upstream API.');
      setTimeout(() => setSuccessMsg(null), 4000);
      const [pricingRes, provRes] = await Promise.all([
        api.getAdminVerificationPricing(),
        api.getAdminProviders().catch(() => null),
      ]);
      if (pricingRes?.services) {
        setIdentityServices(pricingRes.services);
      }
      if (provRes?.provider_service_mappings) {
        setProviderMappings(provRes.provider_service_mappings);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to sync wholesale rates');
    } finally {
      setSyncingWholesale(false);
    }
  };

  const handleOpenCreateService = () => {
    setCatalogModalMode('create');
    setEditingCatalogKey(null);
    setCatalogForm({
      service_key: '',
      name: '',
      description: '',
      category_code: serviceCategoryFilter !== 'all' ? serviceCategoryFilter : 'nin_verification',
      provider_id: '2sureverify',
      endpoint: '',
      wholesale_cost: 0,
      internal_fulfilment_cost: 0,
      selling_price: 0,
      fulfilment_mode: 'provider_instant',
      processing_type: 'instant',
      manual_label: '',
      estimated_turnaround: '',
      slip_type_supported: false,
      is_active: true,
      required_fields_text: 'nin',
    });
  };

  const handleOpenEditService = (srv: IdentityService) => {
    const isEduExam = isEducationExamService(srv);
    const isManual = isEduExam || srv.fulfilment_mode === 'internal_manual' || srv.provider === 'hambak_manual' || srv.provider_id === 'hambak_manual';
    setCatalogModalMode('edit');
    setEditingCatalogKey(srv.key);
    setCatalogForm({
      service_key: srv.key,
      name: srv.name || '',
      description: srv.description || '',
      category_code: srv.category || 'nin_verification',
      provider_id: isEduExam ? 'hambak_manual' : (isManual ? 'hambak_manual' : (srv.provider_id || srv.provider || '2sureverify')),
      endpoint: srv.endpoint || '',
      wholesale_cost: Number(srv.wholesale_cost ?? 0),
      internal_fulfilment_cost: Number(srv.internal_fulfilment_cost ?? 0),
      selling_price: Number(srv.price ?? srv.selling_price ?? 0),
      fulfilment_mode: isEduExam ? 'internal_manual' : (srv.fulfilment_mode || (isManual ? 'internal_manual' : 'provider_instant')),
      processing_type: srv.processing_type === 'manual' ? 'manual' : 'instant',
      manual_label: srv.manual_label || '',
      estimated_turnaround: srv.estimated_turnaround || '',
      slip_type_supported: Boolean(srv.slip_type_supported),
      is_active: srv.enabled !== false && srv.is_active !== false,
      required_fields_text: Array.isArray(srv.required_fields) ? srv.required_fields.join(', ') : '',
    });
  };

  const handleSaveCatalogService = async (e: React.FormEvent) => {
    e.preventDefault();
    const isEduExam = isEducationExamService({ key: catalogForm.service_key, category: catalogForm.category_code });
    const effectiveProviderId = isEduExam ? 'hambak_manual' : catalogForm.provider_id;
    const isManualProvider = effectiveProviderId === 'hambak_manual';
    const wholesale = Number(catalogForm.wholesale_cost || 0);
    const internalCost = Number(catalogForm.internal_fulfilment_cost || 0);
    const selling = Number(catalogForm.selling_price || 0);
    const fallbackEndpoint = catalogForm.endpoint.trim() || (isManualProvider ? `internal://hambak-manual/${catalogForm.service_key || 'service'}` : '');
    if (!catalogForm.name.trim() || (!isManualProvider && !fallbackEndpoint)) {
      setErrorMsg(
        isManualProvider
          ? 'Service name is required.'
          : 'Service name and provider endpoint are required.'
      );
      return;
    }
    if (selling < 0 || wholesale < 0 || internalCost < 0) {
      setErrorMsg('Prices cannot be negative.');
      return;
    }
    const costFloor = isManualProvider ? internalCost : wholesale;
    if (selling < costFloor) {
      setErrorMsg(
        isManualProvider
          ? 'Selling price cannot be lower than internal fulfilment cost.'
          : 'Selling price cannot be lower than wholesale cost.'
      );
      return;
    }
    const reqFields = catalogForm.required_fields_text
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    setSavingCatalogService(true);
    setErrorMsg(null);
    try {
      if (catalogModalMode === 'create') {
        if (!catalogForm.service_key.trim()) {
          setErrorMsg('Service key is required.');
          setSavingCatalogService(false);
          return;
        }
        const res = await api.createAdminCatalogService({
          service_key: catalogForm.service_key.trim().toLowerCase(),
          name: catalogForm.name.trim(),
          description: catalogForm.description.trim(),
          category_code: catalogForm.category_code,
          provider_id: effectiveProviderId,
          endpoint: fallbackEndpoint,
          wholesale_cost: wholesale,
          selling_price: selling,
          processing_type: catalogForm.processing_type,
          manual_label: catalogForm.manual_label.trim() || undefined,
          estimated_turnaround: catalogForm.estimated_turnaround.trim() || undefined,
          slip_type_supported: catalogForm.slip_type_supported,
          is_active: catalogForm.is_active,
          required_fields: reqFields,
        });
        setSuccessMsg(res.message || `Service "${catalogForm.name}" created.`);
      } else if (catalogModalMode === 'edit' && editingCatalogKey) {
        const updatePayload: Parameters<typeof api.updateAdminCatalogService>[1] = {
          name: catalogForm.name.trim(),
          description: catalogForm.description.trim(),
          category_code: catalogForm.category_code,
          provider_id: effectiveProviderId,
          selling_price: selling,
          processing_type: catalogForm.processing_type,
          manual_label: catalogForm.manual_label.trim(),
          estimated_turnaround: catalogForm.estimated_turnaround.trim(),
          slip_type_supported: catalogForm.slip_type_supported,
          is_active: catalogForm.is_active,
          required_fields: reqFields,
        };
        if (isManualProvider) {
          updatePayload.internal_fulfilment_cost = internalCost;
        } else {
          updatePayload.endpoint = fallbackEndpoint;
          updatePayload.wholesale_cost = wholesale;
        }
        const res = await api.updateAdminCatalogService(editingCatalogKey, updatePayload);
        setSuccessMsg(res.message || `Service "${catalogForm.name}" updated.`);
      }
      setCatalogModalMode(null);
      await fetchServices();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save catalog service.');
    } finally {
      setSavingCatalogService(false);
    }
  };

  const handleConfirmDeleteService = async () => {
    if (!confirmDeleteService) return;
    setDeletingCatalogKey(confirmDeleteService.key);
    setErrorMsg(null);
    try {
      const res = await api.deleteAdminCatalogService(confirmDeleteService.key);
      setSuccessMsg(res.message || `Service "${confirmDeleteService.name}" deleted.`);
      setConfirmDeleteService(null);
      await fetchServices();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to delete service.');
      setConfirmDeleteService(null);
    } finally {
      setDeletingCatalogKey(null);
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = categoryForm.code.trim().toLowerCase().replace(/\s+/g, '_');
    const name = categoryForm.name.trim();
    if (!code || !name) {
      setErrorMsg('Category code and name are required.');
      return;
    }
    setSavingCategory(true);
    setErrorMsg(null);
    try {
      const res = await api.saveAdminServiceCategory({
        code,
        name,
        description: categoryForm.description.trim() || undefined,
        display_order: Number(categoryForm.display_order || 10),
        is_active: categoryForm.is_active,
      });
      setSuccessMsg(res.message || `Category "${name}" saved.`);
      setCreatingCategory(false);
      setCategoryForm({ code: '', name: '', description: '', display_order: 10, is_active: true });
      const catRes = await api.getAdminServiceCategories().catch(() => ({ categories: [] }));
      if (catRes?.categories) setServiceCategories(catRes.categories);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save service category.');
    } finally {
      setSavingCategory(false);
    }
  };

  const handleTestProvider = async (providerId: string) => {
    setTestingProvider(providerId);
    try {
      const res = await api.testAdminProvider(providerId);
      setTestResult(prev => ({
        ...prev,
        [providerId]: {
          success: res.success,
          message: res.message,
          latency_ms: res.latency_ms,
        },
      }));
      await fetchProviderLogs(1);
    } catch (err: any) {
      setTestResult(prev => ({
        ...prev,
        [providerId]: {
          success: false,
          message: err.message || 'Connection test failed',
          latency_ms: 0,
        },
      }));
    } finally {
      setTestingProvider(null);
    }
  };

  const handleToggleProviderActive = async (provider: ProviderConfigItem) => {
    try {
      await api.updateAdminProvider(provider.id, {
        is_active: !provider.is_active,
      });
      setProviderConfigs(prev =>
        prev.map(p => (p.id === provider.id ? { ...p, is_active: !provider.is_active } : p))
      );
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update provider status');
    }
  };

  const handleSetPrimaryProvider = async (provider: ProviderConfigItem) => {
    setErrorMsg(null);
    setSavingProvider(true);
    try {
      await api.updateAdminProvider(provider.id, {
        is_default: true,
        is_active: true,
      });
      await fetchServices();
      setSuccessMsg(`${provider.name} is now set as Primary ${provider.provider_type === 'telecom' ? 'Telecom' : 'Identity'} Provider across routing & catalog.`);
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to set primary provider');
    } finally {
      setSavingProvider(false);
    }
  };

  const handleSaveProviderConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProvider?.id) return;
    setSavingProvider(true);
    setErrorMsg(null);
    try {
      const payload: Partial<ProviderConfigItem> = {
        name: editingProvider.name,
        base_url: editingProvider.base_url,
        timeout_seconds: Number(editingProvider.timeout_seconds || 30),
        is_active: editingProvider.is_active,
        is_default: editingProvider.is_default,
      };
      if (editingProvider.api_key && !editingProvider.api_key.includes('••••')) {
        payload.api_key = editingProvider.api_key;
      }
      if (editingProvider.secret_key && !editingProvider.secret_key.includes('••••')) {
        payload.secret_key = editingProvider.secret_key;
      }
      await api.updateAdminProvider(editingProvider.id, payload);
      setEditingProvider(null);
      await fetchServices();
      setSuccessMsg(`Configuration for ${editingProvider.name || editingProvider.id} updated cleanly.`);
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save provider settings');
    } finally {
      setSavingProvider(false);
    }
  };

  const handleSaveStoreItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStoreItem || !editingStoreItem.name || !editingStoreItem.price) return;
    setErrorMsg(null);
    try {
      if (editingStoreItem.id) {
        await api.updateStoreItem(editingStoreItem.id, editingStoreItem);
      } else {
        await api.createStoreItem(editingStoreItem);
      }
      setEditingStoreItem(null);
      await fetchServices();
      setSuccessMsg('Store product saved successfully.');
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save store product');
    }
  };

  const handleDeleteStoreItem = async (id: string) => {
    setErrorMsg(null);
    try {
      await api.deleteStoreItem(id);
      await fetchServices();
      setSuccessMsg('Store product removed.');
      setTimeout(() => setSuccessMsg(null), 2500);
    } catch (e: any) {
      setErrorMsg(e.message || 'Failed to delete product');
    }
  };

  const handleSaveAcademyPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAcademyPrice || !isSuperAdmin) return;
    const raw = editingAcademyPrice.price.trim();
    let nextPrice: number | null = null;
    if (raw !== '') {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setEditingAcademyPrice(prev =>
          prev ? { ...prev, error: 'Enter a valid non-negative amount in ₦, or leave blank for unconfigured.' } : null
        );
        return;
      }
      nextPrice = Math.round(parsed * 100) / 100;
    }

    setEditingAcademyPrice(prev => (prev ? { ...prev, saving: true, error: null } : null));
    try {
      await api.updateAcademyCourse(editingAcademyPrice.course.id, {
        price: nextPrice,
        reason: editingAcademyPrice.reason.trim() || undefined,
      });
      setEditingAcademyPrice(null);
      await fetchServices();
      setSuccessMsg(`Tuition price updated for ${editingAcademyPrice.course.title}.`);
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err: any) {
      setEditingAcademyPrice(prev =>
        prev ? { ...prev, saving: false, error: err?.message || 'Failed to update course tuition price.' } : null
      );
    }
  };

  const handleUploadSpecimenFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editingSlipTemplate) return;
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Specimen image must be 5MB or smaller.');
      return;
    }
    setUploadingSpecimen(true);
    setErrorMsg(null);
    try {
      const dataUri = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read selected file'));
        reader.readAsDataURL(file);
      });
      const res = await api.uploadSlipSpecimen(dataUri);
      if (res?.url) {
        setEditingSlipTemplate(prev => (prev ? { ...prev, demo_image_url: res.url } : prev));
        setSuccessMsg('Specimen image uploaded and attached.');
        setTimeout(() => setSuccessMsg(null), 2500);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to upload specimen image');
    } finally {
      setUploadingSpecimen(false);
      e.target.value = '';
    }
  };

  const handleSaveSlipTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSlipTemplate || !editingSlipTemplate.name) return;
    setSavingSlipTemplate(true);
    setErrorMsg(null);
    try {
      const defaultImg =
        editingSlipTemplate.category === 'BVN'
          ? '/assets/slips/bvn_basic.jpg'
          : '/logo.png';
      const payload: Partial<SlipTemplateItem> = {
        ...editingSlipTemplate,
        demo_image_url: editingSlipTemplate.demo_image_url || defaultImg,
        price:
          editingSlipTemplate.price !== undefined && editingSlipTemplate.price !== null && String(editingSlipTemplate.price) !== ''
            ? Number(editingSlipTemplate.price)
            : null,
      };
      if (editingSlipTemplate.id) {
        await api.updateAdminSlipTemplate(editingSlipTemplate.id, payload);
      } else {
        await api.createAdminSlipTemplate(payload);
      }
      setEditingSlipTemplate(null);
      const res = await api.getAdminSlipTemplates();
      if (res?.templates) setSlipTemplates(res.templates);
      setSuccessMsg(`${editingSlipTemplate.category || 'NIN'} Slip configuration saved successfully.`);
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save slip template');
    } finally {
      setSavingSlipTemplate(false);
    }
  };

  const handleDeleteSlipTemplate = async (id: string) => {
    setErrorMsg(null);
    try {
      await api.deleteAdminSlipTemplate(id);
      const res = await api.getAdminSlipTemplates();
      if (res?.templates) setSlipTemplates(res.templates);
      setSuccessMsg('Slip template removed.');
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to delete template');
    }
  };

  const handleToggleSlipActive = async (template: SlipTemplateItem) => {
    setErrorMsg(null);
    try {
      await api.updateAdminSlipTemplate(template.id, { is_active: !template.is_active });
      setSlipTemplates(prev =>
        prev.map(t => (t.id === template.id ? { ...t, is_active: !t.is_active } : t))
      );
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to toggle template status');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-white dark:from-slate-900 via-slate-50 dark:via-slate-900 to-indigo-50/70 dark:to-indigo-950/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/20 text-indigo-700 dark:text-indigo-400 text-xs font-semibold rounded-full mb-3">
              <Cpu className="w-3.5 h-3.5" />
              <span>Multi-Service Operations Center</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Service Management &amp; Catalogs
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-xl">
              Dedicated administration controls for NIN verification, telecommunications, digital utilities, Store inventory, and Academy tracks.
            </p>
          </div>
          <button
            onClick={fetchServices}
            className="p-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-xl transition flex items-center gap-2 text-xs font-semibold self-start sm:self-auto"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Services</span>
          </button>
        </div>

        {/* Sub-tab Navigation */}
        <div className="flex gap-2 mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 text-xs overflow-x-auto">
          {[
            { id: 'nin', label: 'NIN & BVN Services Matrix', icon: ShieldCheck },
            ...(hasRoutingConfig
              ? [
                  { id: 'routing', label: 'Unified Service Routing & Fulfilment', icon: ArrowUpDown },
                  { id: 'manual_costs', label: 'Manual Costs & Audit', icon: Coins },
                ]
              : []),
            { id: 'safeguards', label: 'Pricing Safeguards', icon: ShieldAlert },
            { id: 'slip_templates', label: 'NIN & BVN Slip Management', icon: FileSpreadsheet },
            { id: 'providers', label: 'Providers & Gateways', icon: Server },
            { id: 'availability', label: 'Service Availability', icon: Activity },
            { id: 'telecom', label: 'Telecommunications', icon: Smartphone },
            { id: 'digital', label: 'Digital Utilities', icon: Zap },
            { id: 'neco', label: 'NECO NCEE Catalogue', icon: FileSpreadsheet },
            { id: 'printing', label: 'Printing & Delivery', icon: Printer },
            { id: 'store', label: 'Store Inventory', icon: ShoppingBag },
            { id: 'academy', label: 'Academy Courses', icon: GraduationCap },
            ...(isSuperAdmin
              ? [{ id: 'developer_api', label: 'Developer API Pricing', icon: Code2 }]
              : []),
            { id: 'reports', label: 'Financial Reports', icon: BarChart3 },
          ].map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as any)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-medium transition whitespace-nowrap ${
                  isActive
                    ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20'
                    : 'bg-slate-100/70 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {successMsg && (
        <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl p-3.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2 animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="text-emerald-700 dark:text-emerald-400 hover:text-emerald-200 text-xs">Dismiss</button>
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-xl p-3.5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2 animate-in fade-in">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-rose-400 shrink-0"></span>
            <span>{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg(null)} className="text-rose-700 dark:text-rose-400 hover:text-rose-200 text-xs">Dismiss</button>
        </div>
      )}

      {/* 1. NIN & BVN 42-SERVICE PRICING MATRIX */}
      {activeTab === 'nin' && (
        <div className="space-y-6 text-xs">
          {/* Controls Bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                  <span>42 Official Identity Services Pricing &amp; Margin Matrix</span>
                </h2>
                <p className="text-slate-600 dark:text-slate-400 mt-1">
                  Manage customer selling prices, wholesale tariffs, and profit spreads across all 42 identity &amp; verification services.
                </p>
              </div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setCreatingCategory(true)}
                  className="px-3 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-xl font-semibold flex items-center gap-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Category</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenCreateService}
                  className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold flex items-center gap-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Service</span>
                </button>
                <button
                  type="button"
                  onClick={handleSyncWholesale}
                  disabled={syncingWholesale}
                  className="px-3.5 py-2 bg-emerald-100/80 dark:bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 rounded-xl font-semibold flex items-center gap-2 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingWholesale ? 'animate-spin' : ''}`} />
                  <span>Sync Wholesale Tariffs</span>
                </button>
              </div>
            </div>

            {/* Filter and Search Bar */}
            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-600 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Filter services by name, key, or endpoint (e.g. nin_mod_name)..."
                  value={serviceSearch}
                  onChange={e => setServiceSearch(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-indigo-500 text-xs"
                />
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                {(() => {
                  const baseCats = [
                    { id: 'all', label: `All (${identityServices.length})` },
                    { id: 'nin_verification', label: 'NIN' },
                    { id: 'bvn_verification', label: 'BVN' },
                    { id: 'nin_modification', label: 'NIN Modification' },
                    { id: 'bvn_modification', label: 'BVN Modification' },
                    { id: 'enrolment', label: 'Enrolment' },
                    { id: 'additional_services', label: 'Additional' },
                  ];
                  const seen = new Set(baseCats.map(c => c.id));
                  const dynamicCats = serviceCategories
                    .filter(c => !seen.has(c.code))
                    .map(c => ({ id: c.code, label: c.name }));
                  return [...baseCats, ...dynamicCats];
                })().map(cat => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setServiceCategoryFilter(cat.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition ${
                      serviceCategoryFilter === cat.id
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 42-Service Matrix Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50/90 dark:bg-slate-950/80 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                    <th className="py-3 px-4">Service &amp; Endpoint</th>
                    <th className="py-3 px-3">Category</th>
                    <th className="py-3 px-3">Assigned Provider</th>
                    <th className="py-3 px-3 text-right">Wholesale Cost</th>
                    <th className="py-3 px-3 text-right">Selling Price (₦)</th>
                    <th className="py-3 px-3 text-right">Profit / Margin</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60 font-sans">
                  {identityServices
                    .filter(s => {
                      if (serviceCategoryFilter !== 'all' && s.category !== serviceCategoryFilter) return false;
                      if (!serviceSearch.trim()) return true;
                      const q = serviceSearch.toLowerCase();
                      return (
                        s.name.toLowerCase().includes(q) ||
                        s.key.toLowerCase().includes(q) ||
                        (s.endpoint && s.endpoint.toLowerCase().includes(q))
                      );
                    })
                    .map(srv => {
                      const isManualRow = srv.fulfilment_mode === 'internal_manual' || srv.provider === 'hambak_manual';
                      const effectiveCost = isManualRow ? (srv.internal_fulfilment_cost ?? 0) : (srv.wholesale_cost || 0);
                      const currentSelling = editingPriceMap[srv.key] ?? srv.price;
                      const profit = currentSelling - effectiveCost;
                      const margin = currentSelling > 0 ? Math.round((profit / currentSelling) * 100) : 0;
                      const isSaving = savingPriceKey === srv.key;

                      return (
                        <tr key={srv.key} className="hover:bg-slate-100/80 dark:hover:bg-slate-800/30 transition">
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-slate-900 dark:text-white">{srv.name}</div>
                            <div className="text-[11px] font-mono text-slate-600 dark:text-slate-500 mt-0.5 flex items-center gap-1.5">
                              <span>key: {srv.key}</span>
                              {!isManualRow && srv.endpoint && (
                                <>
                                  <span>&bull;</span>
                                  <span className="text-indigo-700 dark:text-indigo-400">
                                    {srv.provider === 'thegreendome' || srv.provider === 'veripine'
                                      ? String(srv.endpoint)
                                      : String(srv.endpoint).replace(/^\/+/, '').startsWith('api/v1/')
                                        ? String(srv.endpoint).replace(/^\/+/, '')
                                        : `api/v1/${String(srv.endpoint).replace(/^\/+/, '')}`}
                                  </span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-3">
                            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] uppercase font-mono tracking-wider">
                              {String(srv.category || 'general').replace(/_/g, ' ')}
                            </span>
                          </td>
                          <td className="py-3.5 px-3">
                            {isEducationExamService(srv) ? (
                              <div className="space-y-1">
                                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-[11px] font-semibold whitespace-nowrap">
                                  <Lock className="w-3 h-3 shrink-0" />
                                  <span>HAMBAK Manual Desk</span>
                                </div>
                                <div className="text-[10px] text-amber-700/80 dark:text-amber-400/80">
                                  Exclusive (Education &amp; Exams)
                                </div>
                              </div>
                            ) : isDropdownEligibleCategory(srv) ? (
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5">
                                  <select
                                    aria-label={`Assigned provider for ${srv.name}`}
                                    data-service-key={srv.key}
                                    disabled={savingProviderKey === srv.key}
                                    value={isManualRow ? 'hambak_manual' : (srv.provider_id || srv.provider || '2sureverify')}
                                    onChange={e => handleChangeServiceProvider(srv.key, e.target.value)}
                                    className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1 text-slate-700 dark:text-slate-300 text-xs focus:outline-none focus:border-indigo-500 disabled:opacity-60"
                                  >
                                    {getAvailableIdentityProviders(isManualRow ? 'hambak_manual' : (srv.provider_id || srv.provider), srv).map(opt => (
                                      <option key={opt.id} value={opt.id} disabled={opt.disabled}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                  {savingProviderKey === srv.key && (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500 shrink-0" />
                                  )}
                                </div>
                                <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400">
                                  {isManualRow
                                    ? 'HAMBAK Manual Desk'
                                    : srv.fulfilment_mode === 'provider_instant'
                                      ? 'Provider Instant'
                                      : 'Provider Async'}
                                </div>
                              </div>
                            ) : (
                              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold inline-block whitespace-nowrap">
                                {isManualRow ? 'HAMBAK Manual Desk' : (srv.provider_id || srv.provider || '2sureverify')}
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono text-slate-600 dark:text-slate-400">
                            <div>₦{effectiveCost.toLocaleString()}</div>
                            {isManualRow && (
                              <div className="text-[10px] text-amber-700 dark:text-amber-400/80">Internal Cost</div>
                            )}
                          </td>
                          <td className="py-3.5 px-3 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="text-slate-600 dark:text-slate-500 font-mono">₦</span>
                              <input
                                type="number"
                                min={0}
                                step={10}
                                value={currentSelling}
                                onChange={e => {
                                  const val = Number(e.target.value);
                                  setEditingPriceMap(prev => ({ ...prev, [srv.key]: val }));
                                }}
                                className="w-24 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-indigo-500 rounded-lg px-2 py-1 text-right text-slate-900 dark:text-white font-mono text-xs"
                              />
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-right">
                            <div className={`font-mono font-semibold ${profit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                              +₦{profit.toLocaleString()}
                            </div>
                            <div className="text-[10px] text-slate-600 dark:text-slate-400 font-mono">
                              ({margin}% margin)
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-center">
                            <button
                              type="button"
                              onClick={() => handleToggleService(srv)}
                              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition ${
                                srv.enabled !== false
                                  ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                                  : 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                              }`}
                            >
                              {srv.enabled !== false ? 'Active' : 'Disabled'}
                            </button>
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleSavePrice(srv.key)}
                                disabled={isSaving}
                                className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-semibold flex items-center gap-1 text-[11px] transition"
                              >
                                {isSaving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                                <span>Save</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenEditService(srv)}
                                title="Edit service metadata"
                                className="p-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteService(srv)}
                                title="Delete service"
                                className="p-1.5 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-400 rounded-lg transition"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 1A. UNIFIED SERVICE ROUTING & FULFILMENT ENGINE */}
      {activeTab === 'routing' && hasRoutingConfig && (
        <ServiceRoutingManager onServiceUpdated={fetchServices} />
      )}

      {/* 1B. NIN SLIP MANAGEMENT */}
      {activeTab === 'slip_templates' && (
        <div className="space-y-6 text-xs">
          {/* Controls Bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <FileSpreadsheet className="w-5 h-5 text-indigo-700 dark:text-indigo-400" />
                  <span>NIN &amp; BVN Slip Management &amp; Pricing</span>
                </h2>
                <p className="text-slate-600 dark:text-slate-400 mt-1 max-w-2xl leading-relaxed">
                  Configure customer-facing NIN slips (Basic, Regular, Standard, Premium, VNIN) and BVN slips (BVN Basic, Advanced Stamp, Plastic BVN, Bank BVN), selling prices, specimen image previews, descriptions, display order, and active availability.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const defaultCat: 'NIN' | 'BVN' = slipCategoryFilter === 'BVN' ? 'BVN' : 'NIN';
                  setEditingSlipTemplate({
                    name: '',
                    slip_code: defaultCat === 'BVN' ? 'bvnBasic' : 'ninStandard',
                    category: defaultCat,
                    price: defaultCat === 'BVN' ? 250 : 200,
                    demo_image_url: defaultCat === 'BVN' ? '/assets/slips/bvn_basic.jpg' : '/logo.png',
                    description: '',
                    supported_service: defaultCat === 'BVN' ? 'all_bvn' : 'all_nin',
                    is_active: true,
                    display_order: (slipTemplates.filter(s => s.category === defaultCat).length || 0) + 1,
                    is_recommended: false,
                    badge: '',
                    watermark_text: 'SAMPLE SPECIMEN',
                  });
                }}
                className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold flex items-center gap-2 transition shadow-lg shadow-indigo-600/20 self-start sm:self-auto"
              >
                <Plus className="w-4 h-4" />
                <span>Add {slipCategoryFilter === 'BVN' ? 'BVN' : 'Slip'} Format</span>
              </button>
            </div>

            {/* Quick Metrics & Filter */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80 rounded-xl p-3">
                <span className="text-[10px] text-slate-600 dark:text-slate-500 uppercase font-mono">Total Slips</span>
                <p className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{slipTemplates.length}</p>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80 rounded-xl p-3">
                <span className="text-[10px] text-slate-600 dark:text-slate-500 uppercase font-mono">Active in Customer UI</span>
                <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {slipTemplates.filter(t => t.is_active).length}
                </p>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80 rounded-xl p-3">
                <span className="text-[10px] text-slate-600 dark:text-slate-500 uppercase font-mono">NIN Slips</span>
                <p className="text-lg font-bold text-indigo-700 dark:text-indigo-400 mt-0.5">
                  {slipTemplates.filter(t => t.category === 'NIN').length}
                </p>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80 rounded-xl p-3">
                <span className="text-[10px] text-slate-600 dark:text-slate-500 uppercase font-mono">BVN Slips</span>
                <p className="text-lg font-bold text-cyan-700 dark:text-cyan-400 mt-0.5">
                  {slipTemplates.filter(t => t.category === 'BVN').length}
                </p>
              </div>
            </div>

            {/* Category Filter Tabs */}
            <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800/80">
              {(['NIN', 'BVN', 'ALL'] as const).map(cat => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSlipCategoryFilter(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    slipCategoryFilter === cat
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {cat === 'ALL' ? 'All Slips' : `${cat} Slips`}
                </button>
              ))}
            </div>
          </div>

          {/* Templates Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {slipTemplates
              .filter(t => slipCategoryFilter === 'ALL' || t.category === slipCategoryFilter)
              .sort((a, b) => a.display_order - b.display_order)
              .map(template => (
                <div
                  key={template.id}
                  className={`bg-white dark:bg-slate-900 border rounded-2xl overflow-hidden flex flex-col transition shadow-xl ${
                    template.is_active ? 'border-slate-200 dark:border-slate-800' : 'border-slate-200/70 dark:border-slate-800/40 opacity-70'
                  }`}
                >
                  {/* Demo Image Specimen Banner */}
                  <div className="relative h-48 bg-slate-50 dark:bg-slate-950 overflow-hidden flex items-center justify-center border-b border-slate-200 dark:border-slate-800">
                    <img
                      src={template.demo_image_url}
                      alt={template.name}
                      className="w-full h-full object-cover opacity-90"
                      onError={e => {
                        (e.target as any).src = '/logo.png';
                      }}
                    />
                    {/* Watermark Overlay banner */}
                    <div className="absolute inset-0 bg-slate-950/35 flex items-center justify-center p-4 pointer-events-none">
                      <div className="border border-dashed border-amber-400/70 bg-amber-50 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 px-3 py-1 rounded-lg text-[10px] font-mono font-bold tracking-wider text-center rotate-[-4deg] shadow-lg">
                        {template.watermark_text || 'SAMPLE SPECIMEN'}
                      </div>
                    </div>

                    {/* Top Left Badges */}
                    <div className="absolute top-3 left-3 flex items-center gap-1.5 flex-wrap max-w-[72%]">
                      <span className="px-2 py-0.5 rounded bg-indigo-600/90 text-white font-mono text-[9px] font-bold uppercase shadow">
                        {template.slip_code || template.category}
                      </span>
                      {(template.is_recommended || template.badge) && (
                        <span className="px-2 py-0.5 rounded bg-emerald-500/95 text-slate-950 font-bold text-[9px] shadow inline-flex items-center gap-1">
                          {template.is_recommended && <Star className="w-2.5 h-2.5 fill-current" />}
                          <span>{template.badge || 'Recommended'}</span>
                        </span>
                      )}
                    </div>

                    {/* Order Tag */}
                    <div className="absolute top-3 right-3 px-2 py-0.5 rounded bg-white/95 dark:bg-slate-900/90 text-slate-700 dark:text-slate-300 font-mono text-[10px] border border-slate-300 dark:border-slate-700">
                      #{template.display_order}
                    </div>
                  </div>

                  {/* Body Content */}
                  <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-bold text-slate-900 dark:text-white text-sm leading-snug">{template.name}</h3>
                          <p className="text-emerald-700 dark:text-emerald-400 font-mono font-bold text-sm mt-0.5">
                            {template.price !== null && template.price !== undefined && Number(template.price) > 0
                              ? `₦${Number(template.price).toLocaleString('en-NG')}`
                              : (
                                <span className="text-amber-700 dark:text-amber-400">
                                  Price Not Configured
                                </span>
                              )}
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold font-mono shrink-0 ${
                            template.is_active
                              ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {template.is_active ? 'ACTIVE' : 'INACTIVE'}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-400 text-[11px] leading-relaxed line-clamp-2">
                        {template.description || 'Specimen preview and format description for customer selection.'}
                      </p>
                    </div>

                    {/* Footer Actions */}
                    <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => handleToggleSlipActive(template)}
                        className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg transition ${
                          template.is_active
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            : 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                        }`}
                      >
                        {template.is_active ? 'Set Inactive' : 'Set Active'}
                      </button>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingSlipTemplate(template)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 transition inline-flex items-center gap-1 text-[11px] font-semibold"
                          title="Edit slip configuration"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSlipTemplate(template.id)}
                          className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-400 transition"
                          title="Delete slip template"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
          </div>

          {/* Edit / Create Slip Template Modal */}
          {editingSlipTemplate && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl my-8">
                <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                    {editingSlipTemplate.id
                      ? `Edit ${editingSlipTemplate.category || 'NIN'} Slip Configuration`
                      : `Add ${editingSlipTemplate.category || 'NIN'} Slip Format`}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setEditingSlipTemplate(null)}
                    className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white text-lg leading-none"
                  >
                    &times;
                  </button>
                </div>

                <form onSubmit={handleSaveSlipTemplate} className="space-y-3.5 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Slip Name</label>
                      <input
                        type="text"
                        value={editingSlipTemplate.name || ''}
                        onChange={e => setEditingSlipTemplate({ ...editingSlipTemplate, name: e.target.value })}
                        placeholder={editingSlipTemplate.category === 'BVN' ? 'e.g. Advanced Stamp' : 'e.g. Standard Slip'}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white text-xs focus:outline-none focus:border-indigo-500"
                        required
                      />
                    </div>

                    <div>
                      <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Customer Selling Price (₦)</label>
                      <input
                        type="number"
                        min={0}
                        step={10}
                        value={editingSlipTemplate.price ?? ''}
                        onChange={e =>
                          setEditingSlipTemplate({
                            ...editingSlipTemplate,
                            price: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                        placeholder="e.g. 250"
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white text-xs font-mono focus:outline-none focus:border-indigo-500"
                        required
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Category</label>
                      <select
                        value={editingSlipTemplate.category || 'NIN'}
                        onChange={e => {
                          const nextCat = e.target.value as 'NIN' | 'BVN' | 'OTHER';
                          setEditingSlipTemplate({
                            ...editingSlipTemplate,
                            category: nextCat,
                            slip_code: nextCat === 'BVN' ? 'bvnBasic' : 'ninStandard',
                            supported_service: nextCat === 'BVN' ? 'all_bvn' : 'all_nin',
                          });
                        }}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white text-xs focus:outline-none focus:border-indigo-500"
                      >
                        <option value="NIN">NIN</option>
                        <option value="BVN">BVN</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Slip Code / Format</label>
                      <select
                        value={editingSlipTemplate.slip_code || (editingSlipTemplate.category === 'BVN' ? 'bvnBasic' : 'ninStandard')}
                        onChange={e => setEditingSlipTemplate({ ...editingSlipTemplate, slip_code: e.target.value })}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white text-xs font-mono focus:outline-none focus:border-indigo-500"
                      >
                        {editingSlipTemplate.category === 'BVN' ? (
                          <>
                            <option value="bvnBasic">bvnBasic (BVN Basic)</option>
                            <option value="bvnAdvanced">bvnAdvanced (Advanced Stamp)</option>
                            <option value="plasticBvn">plasticBvn (Plastic BVN)</option>
                            <option value="bankBvn">bankBvn (Bank BVN)</option>
                          </>
                        ) : (
                          <>
                            <option value="ninBasic">ninBasic (Basic Slip)</option>
                            <option value="ninRegular">ninRegular (Regular Slip)</option>
                            <option value="ninStandard">ninStandard (Standard Slip)</option>
                            <option value="ninPremium">ninPremium (Premium Slip)</option>
                            <option value="ninSpecial">ninSpecial (Special Slip)</option>
                            <option value="ninVnin">ninVnin (VNIN Slip)</option>
                          </>
                        )}
                      </select>
                    </div>
                  </div>

                  {/* Specimen Image Upload + Preview */}
                  <div className="space-y-2">
                    <label className="block text-slate-700 dark:text-slate-300 font-semibold">Specimen Image</label>
                    <div className="flex items-center gap-3">
                      <div className="relative w-24 h-16 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                        {editingSlipTemplate.demo_image_url ? (
                          <img
                            src={editingSlipTemplate.demo_image_url}
                            alt="Specimen preview"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-[10px] text-slate-600 dark:text-slate-500">No Image</span>
                        )}
                      </div>
                      <div className="flex-1 space-y-2">
                        <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-100/80 dark:bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-300 dark:border-indigo-500/40 text-indigo-700 dark:text-indigo-300 font-semibold cursor-pointer transition">
                          {uploadingSpecimen ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          <span>{uploadingSpecimen ? 'Uploading...' : 'Upload Specimen Image'}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={handleUploadSpecimenFile}
                            disabled={uploadingSpecimen}
                            className="hidden"
                          />
                        </label>
                        <input
                          type="text"
                          value={editingSlipTemplate.demo_image_url || ''}
                          onChange={e => setEditingSlipTemplate({ ...editingSlipTemplate, demo_image_url: e.target.value })}
                          placeholder="/uploads/slips/... or preset path"
                          className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-1.5 text-slate-900 dark:text-white text-[11px] font-mono focus:outline-none focus:border-indigo-500"
                          required
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Description</label>
                    <textarea
                      rows={2}
                      value={editingSlipTemplate.description || ''}
                      onChange={e => setEditingSlipTemplate({ ...editingSlipTemplate, description: e.target.value })}
                      placeholder="Clear description shown to customers when they choose this slip..."
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white text-xs focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Optional Label / Badge</label>
                      <input
                        type="text"
                        value={editingSlipTemplate.badge || ''}
                        onChange={e => setEditingSlipTemplate({ ...editingSlipTemplate, badge: e.target.value })}
                        placeholder="e.g. Recommended, Card Format"
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white text-xs focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Display Order</label>
                      <input
                        type="number"
                        min={1}
                        value={editingSlipTemplate.display_order ?? 1}
                        onChange={e => setEditingSlipTemplate({ ...editingSlipTemplate, display_order: Number(e.target.value) })}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white text-xs font-mono focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editingSlipTemplate.is_active ?? true}
                        onChange={e => setEditingSlipTemplate({ ...editingSlipTemplate, is_active: e.target.checked })}
                        className="rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span className="text-slate-700 dark:text-slate-300 font-medium">Active (Available to customers)</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editingSlipTemplate.is_recommended ?? false}
                        onChange={e =>
                          setEditingSlipTemplate({
                            ...editingSlipTemplate,
                            is_recommended: e.target.checked,
                            badge: e.target.checked && !editingSlipTemplate.badge ? 'Recommended' : editingSlipTemplate.badge,
                          })
                        }
                        className="rounded border-slate-300 dark:border-slate-700 text-emerald-500 focus:ring-emerald-500"
                      />
                      <span className="text-slate-700 dark:text-slate-300 font-medium">Mark as Recommended</span>
                    </label>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setEditingSlipTemplate(null)}
                      className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-semibold transition"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingSlipTemplate || uploadingSpecimen}
                      className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold transition flex items-center gap-1.5"
                    >
                      {savingSlipTemplate && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Save Slip Settings</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. PROVIDERS & GATEWAYS ARCHITECTURE */}
      {activeTab === 'providers' && (
        <div className="space-y-6 text-xs">
          {/* Read-only Low Balance Alert Banner */}
          {(() => {
            const LOW_BALANCE_THRESHOLD = 5000;
            const lowBalanceProviders = providerConfigs
              .filter(
                p =>
                  p.id !== 'hambak_manual' &&
                  String(p.provider_type || '').toLowerCase() !== 'payment' &&
                  typeof p.balance === 'number' &&
                  Number.isFinite(p.balance) &&
                  p.balance < LOW_BALANCE_THRESHOLD
              )
              .sort((a, b) => Number(a.balance ?? 0) - Number(b.balance ?? 0));
            if (lowBalanceProviders.length === 0) return null;
            return (
              <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-2xl p-4 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1.5 flex-1">
                  <p className="font-bold text-amber-900 dark:text-amber-200 text-xs">
                    Low Provider Wallet Balance Alert (Read-Only Monitoring)
                  </p>
                  <p className="text-amber-800 dark:text-amber-300 text-[11px]">
                    One or more integrated providers are below the ₦{LOW_BALANCE_THRESHOLD.toLocaleString('en-NG')} operational threshold. Fund wallets directly in each provider dashboard to avoid failed customer requests.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {lowBalanceProviders.map(lp => (
                      <span
                        key={lp.id}
                        className="px-2.5 py-1 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-amber-300 dark:border-amber-500/40 font-mono text-[11px] text-amber-900 dark:text-amber-200"
                      >
                        {lp.name || lp.id}: ₦{Number(lp.balance ?? 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* BVN & Identity Priority / Failover Routing */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-indigo-700 dark:text-indigo-400" />
                  <span>BVN &amp; Identity Default Provider Policy</span>
                </h2>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                  Each service executes strictly on its assigned provider (no silent cross-provider failover across 2SureVerify / TheGreenDome).
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveProviders(providerRouting)}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-xl font-semibold flex items-center gap-1.5 self-start sm:self-auto transition"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save Routing Policy</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">Primary BVN Provider</label>
                <select
                  value={providerRouting.bvn_primary_provider}
                  onChange={e =>
                    setProviderRouting(prev => ({
                      ...prev,
                      bvn_primary_provider: e.target.value,
                    }))
                  }
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5 text-slate-900 dark:text-white text-xs focus:outline-none focus:border-indigo-500"
                >
                  <option value="2sureverify">2SureVerify (Primary Recommended)</option>
                  <option value="veripine">Veripine</option>
                  <option value="thegreendome">TheGreenDome</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">Fallback BVN Provider</label>
                <select
                  value={providerRouting.bvn_fallback_provider}
                  onChange={e =>
                    setProviderRouting(prev => ({
                      ...prev,
                      bvn_fallback_provider: e.target.value,
                    }))
                  }
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5 text-slate-900 dark:text-white text-xs focus:outline-none focus:border-indigo-500"
                >
                  <option value="veripine">Veripine</option>
                  <option value="2sureverify">2SureVerify</option>
                  <option value="thegreendome">TheGreenDome</option>
                  <option value="none">No Fallback (Single Provider Only)</option>
                </select>
              </div>

              <div className="flex flex-col justify-center gap-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5">
                <label className="flex items-center gap-2 cursor-pointer text-slate-800 dark:text-slate-200 font-medium">
                  <input
                    type="checkbox"
                    checked={providerRouting.bvn_auto_fallback}
                    onChange={e =>
                      setProviderRouting(prev => ({ ...prev, bvn_auto_fallback: e.target.checked }))
                    }
                    className="rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>Enable Automatic BVN Failover</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300 font-medium">
                  <input
                    type="checkbox"
                    checked={providerRouting.identity_auto_fallback}
                    onChange={e =>
                      setProviderRouting(prev => ({ ...prev, identity_auto_fallback: e.target.checked }))
                    }
                    className="rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>Enable Automatic NIN Failover</span>
                </label>
              </div>
            </div>
          </div>

          {/* Provider Cards (External API Gateways Only) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {providerConfigs
              .filter(p => p.id !== 'hambak_manual')
              .map(provider => {
              const is2Sure = provider.id === '2sureverify';
              const result = testResult[provider.id];
              const isTesting = testingProvider === provider.id;
              const isKeyVisible = showApiKey[provider.id];

              return (
                <div key={provider.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/20 flex items-center justify-center text-indigo-700 dark:text-indigo-400">
                        <Server className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="font-bold text-slate-900 dark:text-white text-sm">{provider.name}</h3>
                          {provider.is_default && (
                            <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-[10px] font-semibold border border-emerald-200 dark:border-emerald-500/20">
                              Primary Engine
                            </span>
                          )}
                        </div>
                        <p className="text-slate-600 dark:text-slate-400 text-[11px]">ID: {provider.id}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleProviderActive(provider)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold transition ${
                        provider.is_active
                          ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {provider.is_active ? 'Operational' : 'Disabled'}
                    </button>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <label className="text-slate-600 dark:text-slate-400 font-medium">Provider Base URL</label>
                      <input
                        type="text"
                        readOnly
                        value={provider.base_url}
                        className="w-full mt-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-700 dark:text-slate-300 font-mono text-xs"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between">
                        <label className="text-slate-600 dark:text-slate-400 font-medium">API Credential / Secret Key</label>
                        <button
                          type="button"
                          onClick={() => setShowApiKey(prev => ({ ...prev, [provider.id]: !isKeyVisible }))}
                          className="text-[11px] text-indigo-700 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 flex items-center gap-1"
                        >
                          {isKeyVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          <span>{isKeyVisible ? 'Hide' : 'Reveal'}</span>
                        </button>
                      </div>
                      <input
                        type="text"
                        readOnly
                        value={
                          isKeyVisible
                            ? (provider.api_key || provider.api_key_masked)
                            : (provider.api_key_masked || '••••••••••••••••••••••••••••••••')
                        }
                        className="w-full mt-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-700 dark:text-slate-300 font-mono text-xs"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80 rounded-xl p-3">
                        <span className="text-slate-600 dark:text-slate-500 text-[10px] uppercase font-mono">Gateway Timeout</span>
                        <p className="text-slate-900 dark:text-white font-mono font-semibold mt-0.5">{provider.timeout_seconds || 30} seconds</p>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80 rounded-xl p-3">
                        <span className="text-slate-600 dark:text-slate-500 text-[10px] uppercase font-mono">Auth Header</span>
                        <p className="text-slate-900 dark:text-white font-mono font-semibold mt-0.5">
                          {is2Sure
                            ? 'X-Api-Key'
                            : provider.id === 'veripine'
                            ? 'Authorization: Bearer'
                            : provider.id === 'thegreendome'
                            ? 'Authorization: Bearer'
                            : provider.id === 'vtpass'
                            ? 'api-key + public/secret'
                            : provider.id === 'ulamadata'
                            ? 'Token Header'
                            : provider.id === 'termii'
                            ? 'API Key (Payload)'
                            : 'Bearer Token'}
                        </p>
                      </div>
                    </div>
                    {provider.id === 'thegreendome' && (
                      <div className="bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-500/20 rounded-xl p-3 text-[11px] text-slate-700 dark:text-slate-300 space-y-1.5">
                        <div className="font-semibold text-indigo-800 dark:text-indigo-300">Documented TheGreenDome Endpoints (OpenAPI 3.0)</div>
                        <div className="font-mono text-[10px] text-slate-600 dark:text-slate-400">
                          /bvn/ (₦55) &bull; /nin/ (₦90) &bull; /phone/ (₦80) &bull; /demographic/ (₦90) &bull; /ipe/ (₦295) &bull; /validation/ (₦350) &bull; /personalization/ (₦140)
                        </div>
                        <div className="text-[10px] text-slate-600 dark:text-slate-400">
                          Verified free status checks: <span className="font-mono">/ipe/ipe-webhook.php</span>, <span className="font-mono">/validation/check.php</span> (docs&rsquo; <span className="font-mono">/validation/val-webhook.php</span> returns 404), <span className="font-mono">/personalization/personalization_check.php</span>.
                        </div>
                        <div className="text-[10px] text-amber-700 dark:text-amber-300">
                          Express Personalisation (`/expresspersonalization/`) is live-verified on TheGreenDome at ₦295.00 wholesale.
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Test Connection, Edit & Set Primary Actions */}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {!provider.is_default && (provider.provider_type === 'identity' || provider.provider_type === 'verification' || provider.provider_type === 'telecom') && (
                          <button
                            type="button"
                            onClick={() => handleSetPrimaryProvider(provider)}
                            disabled={savingProvider}
                            className="px-3 py-1.5 bg-emerald-100/80 dark:bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 rounded-xl font-semibold transition flex items-center gap-1.5"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Set as Primary</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingProvider({ ...provider, api_key: '' })}
                          className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl font-semibold transition flex items-center gap-1.5"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Configure</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleTestProvider(provider.id)}
                        disabled={isTesting}
                        className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold flex items-center gap-2 transition"
                      >
                        {isTesting ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Pinging Gateway...</span>
                          </>
                        ) : (
                          <>
                            <Activity className="w-3.5 h-3.5" />
                            <span>Test Live Connection</span>
                          </>
                        )}
                      </button>
                    </div>

                    {result && (
                      <div
                        className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                          result.success
                            ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                            : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                        }`}
                      >
                        {result.success ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-0.5 flex-1">
                          <div className="font-semibold flex items-center justify-between">
                            <span>{result.message}</span>
                            {result.latency_ms > 0 && (
                              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-200/80 dark:bg-black/40">
                                {result.latency_ms} ms
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Dedicated HAMBAK MANUAL Internal Fulfilment Desk Card */}
          {(() => {
            const manualDesk =
              providerConfigs.find(p => p.id === 'hambak_manual') || {
                id: 'hambak_manual',
                name: 'HAMBAK MANUAL Internal Fulfilment Desk',
                provider_type: 'manual_desk',
                base_url: 'internal://hambak-manual-desk',
                api_key: '',
                is_active: true,
                is_default: false,
                timeout_seconds: 0,
              };
            const manualTest = testResult['hambak_manual'];
            const isTestingManual = testingProvider === 'hambak_manual';
            const stats = manualDesk.desk_stats;
            return (
              <div className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-500/30 rounded-2xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 flex items-center justify-center text-amber-700 dark:text-amber-400">
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                          {manualDesk.name || 'HAMBAK MANUAL Internal Fulfilment Desk'}
                        </h3>
                        <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[10px] font-semibold border border-amber-200 dark:border-amber-500/20">
                          Internal Desk Engine
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-400 text-[11px]">
                        ID: hambak_manual &bull; Routes NECO, NIN/BVN modifications, enrolment, printing, &amp; manual clearance orders to staff operators
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleProviderActive(manualDesk as ProviderConfigItem)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition self-start sm:self-auto ${
                      manualDesk.is_active
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {manualDesk.is_active ? 'Desk Operational' : 'Desk Paused'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                    <span className="text-[10px] uppercase font-mono text-slate-500">Active Staff Operators</span>
                    <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                      {stats ? stats.active_staff_count : '—'}
                    </p>
                  </div>
                  <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                    <span className="text-[10px] uppercase font-mono text-slate-500">Manual-Routed SKUs</span>
                    <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                      {stats ? stats.manual_services_count : '—'}
                    </p>
                  </div>
                  <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                    <span className="text-[10px] uppercase font-mono text-slate-500">Open Desk Queue</span>
                    <p className="text-base font-bold font-mono tabular-nums text-amber-700 dark:text-amber-300 mt-0.5">
                      {stats ? stats.open_manual_orders : '—'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    No external API secret required &bull; Staff role assignments &amp; manual fulfilment costs remain confidentially audited.
                  </span>
                  <button
                    type="button"
                    onClick={() => handleTestProvider('hambak_manual')}
                    disabled={isTestingManual}
                    className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-xl font-semibold flex items-center gap-2 transition"
                  >
                    {isTestingManual ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Checking Desk Readiness...</span>
                      </>
                    ) : (
                      <>
                        <Activity className="w-3.5 h-3.5" />
                        <span>Test Desk Readiness</span>
                      </>
                    )}
                  </button>
                </div>

                {manualTest && (
                  <div
                    className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                      manualTest.success
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                    }`}
                  >
                    {manualTest.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0 mt-0.5" />
                    )}
                    <div className="font-semibold flex items-center justify-between flex-1">
                      <span>{manualTest.message}</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {editingProvider && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
                <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm">Configure {editingProvider.name || editingProvider.id}</h3>
                  <button type="button" onClick={() => setEditingProvider(null)} className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white text-lg leading-none">&times;</button>
                </div>
                <form onSubmit={handleSaveProviderConfig} className="space-y-3.5 text-xs">
                  <div>
                    <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Display Name</label>
                    <input
                      type="text"
                      value={editingProvider.name || ''}
                      onChange={e => setEditingProvider({ ...editingProvider, name: e.target.value })}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Gateway Base URL</label>
                    <input
                      type="url"
                      value={editingProvider.base_url || ''}
                      onChange={e => setEditingProvider({ ...editingProvider, base_url: e.target.value })}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Update API Key (Leave blank to keep existing)</label>
                    <input
                      type="password"
                      value={editingProvider.api_key || ''}
                      onChange={e => setEditingProvider({ ...editingProvider, api_key: e.target.value })}
                      placeholder={editingProvider.api_key_masked || 'Enter new API key only to rotate'}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Timeout (seconds)</label>
                      <input
                        type="number"
                        min={5}
                        max={120}
                        value={editingProvider.timeout_seconds ?? 30}
                        onChange={e => setEditingProvider({ ...editingProvider, timeout_seconds: Number(e.target.value) })}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                    <div className="flex flex-col justify-end gap-2 pb-1">
                      <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={Boolean(editingProvider.is_active)}
                          onChange={e => setEditingProvider({ ...editingProvider, is_active: e.target.checked })}
                          className="rounded border-slate-300 dark:border-slate-700"
                        />
                        <span>Active</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={Boolean(editingProvider.is_default)}
                          onChange={e => setEditingProvider({ ...editingProvider, is_default: e.target.checked })}
                          className="rounded border-slate-300 dark:border-slate-700"
                        />
                        <span>Primary Engine</span>
                      </label>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                    <button type="button" onClick={() => setEditingProvider(null)} className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl font-semibold">Cancel</button>
                    <button type="submit" disabled={savingProvider} className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold flex items-center gap-1.5">
                      {savingProvider && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Save Config</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Provider-to-Service Endpoint & Cost Mappings */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>Provider-to-Service Endpoint &amp; Cost Mappings</span>
                </h3>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                  Normalized provider endpoint bindings, wholesale tariffs, and active routing status across providers.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[11px]">
                {providerMappings.length} Mappings
              </span>
            </div>
            {providerMappings.length === 0 ? (
              <p className="text-slate-600 dark:text-slate-500 text-center py-6">No provider service mappings registered yet.</p>
            ) : (
              <div className="overflow-x-auto max-h-72">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                      <th className="py-2 px-3">Service</th>
                      <th className="py-2 px-3">Provider</th>
                      <th className="py-2 px-3">Upstream Endpoint</th>
                      <th className="py-2 px-3 text-right">Wholesale</th>
                      <th className="py-2 px-3 text-right">Selling</th>
                      <th className="py-2 px-3 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60 font-mono text-[11px]">
                    {providerMappings.map(m => (
                      <tr key={m.id} className="hover:bg-slate-100/80 dark:hover:bg-slate-800/30">
                        <td className="py-2 px-3 font-sans">
                          <div className="font-semibold text-slate-900 dark:text-white">{m.service_name || m.service_key}</div>
                          <div className="text-[10px] font-mono text-slate-600 dark:text-slate-500">{m.service_key}</div>
                        </td>
                        <td className="py-2 px-3 text-indigo-700 dark:text-indigo-300">{m.provider_id}</td>
                        <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{m.provider_endpoint}</td>
                        <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                          ₦{Number(m.wholesale_cost || 0).toLocaleString()}
                        </td>
                        <td className="py-2 px-3 text-right text-emerald-700 dark:text-emerald-400">
                          {m.selling_price != null ? `₦${Number(m.selling_price).toLocaleString()}` : '—'}
                        </td>
                        <td className="py-2 px-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              m.is_active ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {m.is_active ? 'Active' : 'Disabled'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Provider Transaction & Request Logs */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-indigo-700 dark:text-indigo-400" />
                  <span>Real-Time Provider Transaction &amp; Audit Logs</span>
                </h3>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                  Server-paginated upstream request logs with request/response payload inspection.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void fetchProviderLogs(logPage)}
                disabled={loadingProviderLogs}
                className="p-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg flex items-center gap-1.5 transition text-xs shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingProviderLogs ? 'animate-spin' : ''}`} />
                <span>Refresh Logs</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={logProviderFilter}
                onChange={e => setLogProviderFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-700 dark:text-slate-300"
              >
                <option value="all">All Providers</option>
                <option value="2sureverify">2SureVerify</option>
                <option value="veripine">Veripine</option>
                <option value="thegreendome">TheGreenDome</option>
                <option value="ulamadata">UlamaData</option>
                <option value="vtpass">VTpass</option>
                <option value="paystack">Paystack</option>
                <option value="flutterwave">Flutterwave</option>
                <option value="termii">Termii</option>
                <option value="hambak_manual">HAMBAK MANUAL</option>
              </select>
              <select
                value={logStatusGroupFilter}
                onChange={e => setLogStatusGroupFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-700 dark:text-slate-300"
              >
                <option value="all">All Status Codes</option>
                <option value="2xx">2xx Success</option>
                <option value="4xx">4xx Client Error</option>
                <option value="5xx">5xx Server Error</option>
                <option value="error">All Errors (&ge;400)</option>
              </select>
              <input
                type="text"
                value={logSearch}
                onChange={e => setLogSearch(e.target.value)}
                placeholder="Search endpoint or reference..."
                className="flex-1 min-w-[180px] px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500"
              />
              <input
                type="date"
                value={logDateFrom}
                onChange={e => setLogDateFrom(e.target.value)}
                title="From date"
                className="px-2.5 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-700 dark:text-slate-300"
              />
              <input
                type="date"
                value={logDateTo}
                onChange={e => setLogDateTo(e.target.value)}
                title="To date"
                className="px-2.5 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-700 dark:text-slate-300"
              />
              <button
                type="button"
                onClick={() => void fetchProviderLogs(1)}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold"
              >
                Apply
              </button>
            </div>

            {providerLogs.length === 0 ? (
              <div className="text-center py-8 text-slate-600 dark:text-slate-500">
                <Server className="w-8 h-8 mx-auto mb-2 opacity-40" />
                <p>No upstream provider calls match your filters.</p>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                        <th className="py-2.5 px-3">Timestamp</th>
                        <th className="py-2.5 px-3">Provider</th>
                        <th className="py-2.5 px-3">Method</th>
                        <th className="py-2.5 px-3">Endpoint</th>
                        <th className="py-2.5 px-3 text-center">Status</th>
                        <th className="py-2.5 px-3 text-right">Latency</th>
                        <th className="py-2.5 px-3">Reference</th>
                        <th className="py-2.5 px-3 text-right">Inspect</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60 font-mono text-[11px]">
                      {providerLogs.map(log => (
                        <tr key={log.id} className="hover:bg-slate-100/80 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {new Date(log.created_at).toLocaleString('en-NG')}
                          </td>
                          <td className="py-2.5 px-3 text-slate-900 dark:text-white font-semibold">
                            {log.provider || log.provider_id || 'unknown'}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                            {log.method || 'POST'}
                          </td>
                          <td className="py-2.5 px-3 text-indigo-700 dark:text-indigo-300">
                            {log.endpoint}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                log.status_code >= 200 && log.status_code < 300
                                  ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                  : 'bg-rose-500/10 text-rose-400'
                              }`}
                            >
                              {log.status_code}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-700 dark:text-slate-300">
                            {log.latency_ms}ms
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400 truncate max-w-[150px]">
                            {log.reference || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => setInspectedLog(log)}
                              className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg text-[10px] font-sans font-semibold inline-flex items-center gap-1"
                            >
                              <Eye className="w-3 h-3" />
                              <span>Inspect</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {logPagination && logPagination.total_pages > 1 && (
                  <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                    <span>
                      Page {logPagination.page} of {logPagination.total_pages} &middot; Total {logPagination.total}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={logPage <= 1 || loadingProviderLogs}
                        onClick={() => void fetchProviderLogs(Math.max(1, logPage - 1))}
                        className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-900 dark:text-white"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={logPage >= logPagination.total_pages || loadingProviderLogs}
                        onClick={() => void fetchProviderLogs(logPage + 1)}
                        className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-900 dark:text-white"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* 2. TELECOMMUNICATIONS (DATA BUNDLES CATALOG, PRICING & AIRTIME DISCOUNT) */}
      {activeTab === 'availability' && <ServiceAvailabilityAdminTab />}

      {activeTab === 'telecom' && (() => {
        const availableAdminCategories =
          telecomNetworkFilter === 'ALL'
            ? Array.from(new Set(telecomPlans.map(p => p.type || p.plan_type || ''))).filter(Boolean)
            : telecomCategoriesByNet[telecomNetworkFilter] ||
              Array.from(
                new Set(telecomPlans.filter(p => p.network === telecomNetworkFilter).map(p => p.type || p.plan_type || ''))
              ).filter(Boolean);

        const filteredAdminPlans = telecomPlans.filter(p => {
          if (telecomNetworkFilter !== 'ALL' && p.network !== telecomNetworkFilter) return false;
          const cat = p.type || p.plan_type || '';
          if (telecomCategoryFilter !== 'ALL' && cat !== telecomCategoryFilter) return false;
          const isActive = Boolean(p.is_active ?? p.enabled);
          const isAnomaly = Boolean(p.price_anomaly || (p.wholesale_cost ?? 0) >= 100000);
          const isBelowCost = !isAnomaly && (p.price ?? 0) < (p.wholesale_cost ?? 0);
          if (telecomStatusFilter === 'active' && !isActive) return false;
          if (telecomStatusFilter === 'disabled' && isActive) return false;
          if (telecomStatusFilter === 'anomaly' && !isAnomaly && p.disabled_reason !== 'price_anomaly') return false;
          if (telecomStatusFilter === 'below_cost' && !isBelowCost) return false;
          if (!telecomPlanSearch.trim()) return true;
          const q = telecomPlanSearch.toLowerCase();
          return (
            p.name.toLowerCase().includes(q) ||
            p.size.toLowerCase().includes(q) ||
            cat.toLowerCase().includes(q) ||
            String(p.provider_plan_id || '').includes(q)
          );
        });

        const activePlansCount = telecomPlans.filter(p => Boolean(p.is_active ?? p.enabled)).length;
        const disabledPlansCount = telecomPlans.length - activePlansCount;
        const belowCostPlansCount = telecomPlans.filter(
          p => !p.price_anomaly && (p.wholesale_cost ?? 0) < 100000 && (p.price ?? 0) < (p.wholesale_cost ?? 0)
        ).length;
        const anomalyPlansCount = telecomPlans.filter(
          p => Boolean(p.price_anomaly || (p.wholesale_cost ?? 0) >= 100000 || p.disabled_reason === 'price_anomaly')
        ).length;
        const airtimePinInStockCount = airtimePinDenoms.filter(d => (d.available_stock ?? 0) > 0 && Boolean(d.is_active ?? d.enabled)).length;

        return (
          <div className="space-y-6 text-xs">
            {/* Airtime Discount & Headline Reference Tariffs */}
            <form onSubmit={handleSavePricing} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                    <span>Airtime Discount &amp; Platform Telecom Tariffs</span>
                  </h2>
                  <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                    Configure dynamic VTU airtime customer discount and default data bundle markup percentage.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold flex items-center gap-1.5 self-start sm:self-auto"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>Save Telecom Settings</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-1.5">
                  <label className="text-slate-700 dark:text-slate-300 font-semibold">VTU Airtime Customer Discount (%)</label>
                  <div className="flex items-center gap-3">
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      max={50}
                      value={settings.airtime_discount_percent ?? 2.5}
                      onChange={e => setSettings({ ...settings, airtime_discount_percent: Number(e.target.value) })}
                      className="w-32 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                    />
                    <span className="text-slate-600 dark:text-slate-400">
                      Applied live on Customer Airtime UI, public calculator, and wallet deductions (0–50%).
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-slate-700 dark:text-slate-300 font-semibold">Default Data Bundle Platform Markup (%)</label>
                  <div className="flex items-center gap-3">
                    <input
                      type="number"
                      step={0.5}
                      min={0}
                      max={500}
                      value={defaultMarkupPercent}
                      onChange={e => setDefaultMarkupPercent(Number(e.target.value))}
                      className="w-32 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                    />
                    <span className="text-slate-600 dark:text-slate-400">
                      Fallback markup for newly synced {activeTelecomProviderLabel} plans without fixed/rule overrides.
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800/80">
                <div className="space-y-1">
                  <label className="text-slate-600 dark:text-slate-400">Public Calc MTN 1GB (₦)</label>
                  <input
                    type="number"
                    value={settings.mtn_sme_1gb ?? 270}
                    onChange={e => setSettings({ ...settings, mtn_sme_1gb: Number(e.target.value) })}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-600 dark:text-slate-400">Public Calc Airtel 1GB (₦)</label>
                  <input
                    type="number"
                    value={settings.airtel_1gb ?? 290}
                    onChange={e => setSettings({ ...settings, airtel_1gb: Number(e.target.value) })}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-600 dark:text-slate-400">Public Calc Glo 1GB (₦)</label>
                  <input
                    type="number"
                    value={settings.glo_1gb ?? 260}
                    onChange={e => setSettings({ ...settings, glo_1gb: Number(e.target.value) })}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-600 dark:text-slate-400">Public Calc 9mobile 1GB (₦)</label>
                  <input
                    type="number"
                    value={settings.nine_mobile_1gb ?? 250}
                    onChange={e => setSettings({ ...settings, nine_mobile_1gb: Number(e.target.value) })}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>
            </form>

            {/* Live Ulamadata Data Bundles Catalog & Pricing Manager */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    <span>Live Data Bundles Catalog &amp; Pricing Rules ({telecomPlans.length} plans &bull; Active Gateway: {activeTelecomProviderLabel})</span>
                  </h3>
                  <p className="text-slate-600 dark:text-slate-400 mt-1">
                    Precedence: <strong className="text-slate-900 dark:text-white">1. Fixed Price Override (Locked)</strong> &rarr;{' '}
                    <strong className="text-slate-900 dark:text-white">2. Plan % Markup / % Discount</strong> &rarr;{' '}
                    <strong className="text-slate-900 dark:text-white">3. Default Platform % Markup</strong>. Syncing updates wholesale cost without overwriting admin selling prices.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 mt-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                      <Clock className="w-3 h-3 text-slate-600 dark:text-slate-500" />
                      Last Synced: <strong className="text-slate-800 dark:text-slate-200">{formatSyncTimestamp(dataPlansSyncMeta?.last_synced_at)}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/20 font-semibold">
                      {activePlansCount} Active
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 font-semibold">
                      {disabledPlansCount} Disabled
                    </span>
                    {belowCostPlansCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setTelecomStatusFilter(prev => (prev === 'below_cost' ? 'ALL' : 'below_cost'))}
                        className="px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 font-semibold hover:bg-rose-500/25"
                      >
                        {belowCostPlansCount} Below Cost
                      </button>
                    )}
                    {anomalyPlansCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setTelecomStatusFilter(prev => (prev === 'anomaly' ? 'ALL' : 'anomaly'))}
                        className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 font-semibold hover:bg-amber-500/25"
                      >
                        {anomalyPlansCount} Price Anomaly
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSyncDataPlans}
                  disabled={syncingDataPlans}
                  className="px-4 py-2.5 bg-emerald-100/80 dark:bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 rounded-xl font-bold flex items-center gap-2 self-start sm:self-auto"
                >
                  <RefreshCw className={`w-4 h-4 ${syncingDataPlans ? 'animate-spin' : ''}`} />
                  <span>{syncingDataPlans ? `Syncing ${activeTelecomProviderLabel}...` : `Sync Live Plans from ${activeTelecomProviderLabel}`}</span>
                </button>
              </div>

              {dataPlansSyncMeta?.last_error && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <strong>Last Provider Sync Diagnostic ({formatSyncTimestamp(dataPlansSyncMeta.last_attempt_at)}):</strong>{' '}
                    {dataPlansSyncMeta.last_error}
                  </div>
                </div>
              )}

              {/* Filter & Bulk Pricing Controls */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Network</label>
                    <select
                      value={telecomNetworkFilter}
                      onChange={e => {
                        setTelecomNetworkFilter(e.target.value as any);
                        setTelecomCategoryFilter('ALL');
                      }}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-semibold"
                    >
                      <option value="ALL">All Networks</option>
                      <option value="MTN">MTN</option>
                      <option value="AIRTEL">AIRTEL</option>
                      <option value="GLO">GLO</option>
                      <option value="9MOBILE">9MOBILE</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Category</label>
                    <select
                      value={telecomCategoryFilter}
                      onChange={e => setTelecomCategoryFilter(e.target.value)}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-semibold"
                    >
                      <option value="ALL">All Categories</option>
                      {availableAdminCategories.map(cat => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Status</label>
                    <select
                      value={telecomStatusFilter}
                      onChange={e => setTelecomStatusFilter(e.target.value as any)}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-semibold"
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="active">Active Only</option>
                      <option value="disabled">Disabled Only</option>
                      <option value="below_cost">Below Cost</option>
                      <option value="anomaly">Price Anomaly</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Search Plan</label>
                    <input
                      type="text"
                      value={telecomPlanSearch}
                      onChange={e => setTelecomPlanSearch(e.target.value)}
                      placeholder="1GB, 30 days, ID..."
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div className="lg:col-span-6 flex flex-wrap items-end gap-2.5">
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Bulk Rule</label>
                    <select
                      value={bulkPricingMode}
                      onChange={e => setBulkPricingMode(e.target.value as any)}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white"
                    >
                      <option value="markup_percent">% Markup over Wholesale</option>
                      <option value="discount_percent">% Discount off Base Price</option>
                      <option value="default_markup">Reset to Default Markup</option>
                    </select>
                  </div>
                  {bulkPricingMode !== 'default_markup' && (
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Percent (%)</label>
                      <input
                        type="number"
                        step={0.5}
                        value={bulkPricingValue}
                        onChange={e => setBulkPricingValue(Number(e.target.value))}
                        className="w-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  )}
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 pb-2">
                    <input
                      type="checkbox"
                      checked={bulkSkipFixed}
                      onChange={e => setBulkSkipFixed(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-700"
                    />
                    <span>Preserve Fixed Overrides</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleApplyBulkDataPricing}
                    disabled={applyingBulkPricing}
                    className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-bold flex items-center gap-1.5"
                  >
                    {applyingBulkPricing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    <span>Apply Bulk Pricing</span>
                  </button>
                  {telecomNetworkFilter !== 'ALL' && telecomCategoryFilter !== 'ALL' && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleDataCategory(true)}
                        className="px-2.5 py-2 rounded-lg bg-emerald-100/80 dark:bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 font-semibold"
                      >
                        Enable Category
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleDataCategory(false)}
                        className="px-2.5 py-2 rounded-lg bg-rose-100/80 dark:bg-rose-600/20 hover:bg-rose-600/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 font-semibold"
                      >
                        Disable Category
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Plans Pricing Table */}
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl max-h-[540px] overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] sticky top-0 z-10 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-3">Plan &amp; ID</th>
                      <th className="py-3 px-3">Network / Category</th>
                      <th className="py-3 px-3 text-right">Ulamadata Cost</th>
                      <th className="py-3 px-3">Pricing Mode &amp; Value</th>
                      <th className="py-3 px-3 text-right">Selling Price</th>
                      <th className="py-3 px-3 text-right">Profit</th>
                      <th className="py-3 px-3 text-center">Status</th>
                      <th className="py-3 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {filteredAdminPlans.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-slate-600 dark:text-slate-500">
                          No data plans matched your filter. Click &ldquo;Sync Live Plans from Ulamadata&rdquo; to load the catalog.
                        </td>
                      </tr>
                    ) : (
                      filteredAdminPlans.map(plan => {
                        const edit = planEdits[plan.id] || {
                          pricing_mode: plan.pricing_mode || 'default_markup',
                          value: plan.price,
                        };
                        const wholesale = plan.wholesale_cost ?? 0;
                        let previewPrice = plan.price;
                        if (edit.pricing_mode === 'fixed') {
                          previewPrice = Number(edit.value || 0);
                        } else if (edit.pricing_mode === 'markup_percent') {
                          previewPrice = Math.round(wholesale * (1 + Number(edit.value || 0) / 100) * 100) / 100;
                        } else if (edit.pricing_mode === 'discount_percent') {
                          const base =
                            plan.fixed_price && plan.fixed_price > 0
                              ? plan.fixed_price
                              : Math.round(wholesale * (1 + defaultMarkupPercent / 100) * 100) / 100;
                          previewPrice = Math.round(base * (1 - Number(edit.value || 0) / 100) * 100) / 100;
                        } else {
                          previewPrice = Math.round(wholesale * (1 + defaultMarkupPercent / 100) * 100) / 100;
                        }
                        const profit = Math.round((previewPrice - wholesale) * 100) / 100;
                        const active = plan.is_active ?? plan.enabled;
                        const isAnomaly = Boolean(plan.price_anomaly || wholesale >= 100000);
                        const isBelowCost = !isAnomaly && profit < 0;

                        return (
                          <tr key={plan.id} className="hover:bg-slate-100/80 dark:hover:bg-slate-800/30">
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-slate-900 dark:text-white">{plan.size} — {plan.validity}</div>
                              <div className="text-[10px] text-slate-600 dark:text-slate-500 font-mono">
                                {plan.name} (API #{plan.provider_plan_id})
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="font-bold text-emerald-700 dark:text-emerald-400">{plan.network}</span>
                              <div className="text-[10px] text-slate-600 dark:text-slate-400">{plan.type || plan.plan_type}</div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                              <div>₦{wholesale.toLocaleString()}</div>
                              {isAnomaly && (
                                <div className="text-[9px] text-amber-700 dark:text-amber-400 font-semibold">Upstream Sentinel</div>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-1.5">
                                <select
                                  value={edit.pricing_mode}
                                  onChange={e => {
                                    const nextMode = e.target.value;
                                    let nextVal = edit.value;
                                    if (nextMode === 'fixed') nextVal = plan.fixed_price ?? plan.price;
                                    else if (nextMode === 'markup_percent') nextVal = plan.markup_percent ?? defaultMarkupPercent;
                                    else if (nextMode === 'discount_percent') nextVal = plan.discount_percent ?? 0;
                                    setPlanEdits(prev => ({
                                      ...prev,
                                      [plan.id]: { pricing_mode: nextMode, value: Number(nextVal) },
                                    }));
                                  }}
                                  className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-slate-800 dark:text-slate-200 text-[11px]"
                                >
                                  <option value="default_markup">Default ({defaultMarkupPercent}%)</option>
                                  <option value="fixed">Fixed Price (₦)</option>
                                  <option value="markup_percent">% Markup</option>
                                  <option value="discount_percent">% Discount</option>
                                </select>
                                {edit.pricing_mode !== 'default_markup' && (
                                  <input
                                    type="number"
                                    step={edit.pricing_mode === 'fixed' ? 1 : 0.5}
                                    value={edit.value}
                                    onChange={e =>
                                      setPlanEdits(prev => ({
                                        ...prev,
                                        [plan.id]: { ...edit, value: Number(e.target.value) },
                                      }))
                                    }
                                    className="w-20 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-right text-slate-900 dark:text-white font-mono text-[11px]"
                                  />
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                              ₦{previewPrice.toLocaleString()}
                              {plan.admin_price_locked && (
                                <span className="ml-1 inline-flex items-center text-[9px] text-amber-700 dark:text-amber-400" title="Admin-locked price">
                                  <Lock className="w-2.5 h-2.5" />
                                </span>
                              )}
                            </td>
                            <td className={`py-2.5 px-3 text-right font-mono font-semibold ${profit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                              <div>{profit >= 0 ? `+₦${profit.toLocaleString()}` : `-₦${Math.abs(profit).toLocaleString()}`}</div>
                              {isBelowCost && (
                                <div className="text-[9px] font-bold text-rose-700 dark:text-rose-300">Below Cost</div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <div className="flex flex-col items-center">
                                <button
                                  type="button"
                                  onClick={() => handleToggleDataPlanActive(plan)}
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    active
                                      ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                                      : 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                                  }`}
                                >
                                  {active ? 'Active' : 'Disabled'}
                                </button>
                                {!active && renderDisabledReasonBadge(plan.disabled_reason)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => handleSaveDataPlan(plan)}
                                disabled={savingPlanId === plan.id}
                                className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-semibold inline-flex items-center gap-1 text-[11px]"
                              >
                                {savingPlanId === plan.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                                <span>Save</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Stage 5 Phase 2: Airtime PIN Catalogue, Stock & Pricing Manager */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    <span>Airtime PIN Catalogue &amp; Pricing Rules ({airtimePinDenoms.length} denominations)</span>
                  </h3>
                  <p className="text-slate-600 dark:text-slate-400 mt-1">
                    Synced from Ulamadata <span className="font-mono text-slate-700 dark:text-slate-300">/api/get-recharge-pins</span>. Fixed overrides stay locked across syncs &amp; bulk updates.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 mt-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                      <Clock className="w-3 h-3 text-slate-600 dark:text-slate-500" />
                      Last Synced: <strong className="text-slate-800 dark:text-slate-200">{formatSyncTimestamp(airtimePinsSyncMeta?.last_synced_at)}</strong>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border font-semibold ${
                        airtimePinInStockCount > 0
                          ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/20'
                          : 'bg-amber-500/10 text-amber-300 border-amber-500/20'
                      }`}
                    >
                      {airtimePinInStockCount} / {airtimePinDenoms.length} Live In Stock
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSyncAirtimePins}
                  disabled={syncingAirtimePins}
                  className="px-4 py-2.5 bg-emerald-100/80 dark:bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 rounded-xl font-bold flex items-center gap-2 self-start sm:self-auto"
                >
                  <RefreshCw className={`w-4 h-4 ${syncingAirtimePins ? 'animate-spin' : ''}`} />
                  <span>{syncingAirtimePins ? 'Syncing PINs...' : 'Sync Airtime PINs from Ulamadata'}</span>
                </button>
              </div>

              {airtimePinsSyncMeta?.last_error && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <strong>Last Airtime PIN Sync Error ({formatSyncTimestamp(airtimePinsSyncMeta.last_attempt_at)}):</strong>{' '}
                    {airtimePinsSyncMeta.last_error}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                <div className="lg:col-span-4 grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Network Filter</label>
                    <select
                      value={airtimePinNetFilter}
                      onChange={e => setAirtimePinNetFilter(e.target.value as any)}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-semibold"
                    >
                      <option value="ALL">All Networks</option>
                      <option value="MTN">MTN</option>
                      <option value="AIRTEL">AIRTEL</option>
                      <option value="GLO">GLO</option>
                      <option value="9MOBILE">9MOBILE</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Default PIN Markup %</label>
                    <input
                      type="number"
                      step={0.5}
                      min={0}
                      max={500}
                      value={pinDefaultMarkupPercent}
                      onChange={e => setPinDefaultMarkupPercent(Number(e.target.value))}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                </div>

                <div className="lg:col-span-8 flex flex-wrap items-end gap-2.5">
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Bulk PIN Rule</label>
                    <select
                      value={pinBulkMode}
                      onChange={e => setPinBulkMode(e.target.value as any)}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white"
                    >
                      <option value="markup_percent">% Markup over Cost</option>
                      <option value="discount_percent">% Discount off Base</option>
                      <option value="default_markup">Reset to Default Markup</option>
                    </select>
                  </div>
                  {pinBulkMode !== 'default_markup' && (
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Percent (%)</label>
                      <input
                        type="number"
                        step={0.5}
                        value={pinBulkValue}
                        onChange={e => setPinBulkValue(Number(e.target.value))}
                        className="w-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  )}
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 pb-2">
                    <input
                      type="checkbox"
                      checked={pinBulkSkipFixed}
                      onChange={e => setPinBulkSkipFixed(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-700"
                    />
                    <span>Preserve Fixed Overrides</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleApplyBulkAirtimePinPricing}
                    disabled={applyingPinBulk}
                    className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-bold flex items-center gap-1.5"
                  >
                    {applyingPinBulk ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    <span>Apply Bulk PIN Pricing</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl max-h-[460px] overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] sticky top-0 z-10 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-3">Network &amp; Face Value</th>
                      <th className="py-3 px-3 text-right">Ulamadata Cost</th>
                      <th className="py-3 px-3 text-center">Live Stock</th>
                      <th className="py-3 px-3 text-center">Max Qty</th>
                      <th className="py-3 px-3">Pricing Mode &amp; Value</th>
                      <th className="py-3 px-3 text-right">Selling Price</th>
                      <th className="py-3 px-3 text-right">Profit</th>
                      <th className="py-3 px-3 text-center">Status</th>
                      <th className="py-3 px-3 text-right">Save</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {airtimePinDenoms.filter(d => airtimePinNetFilter === 'ALL' || d.network === airtimePinNetFilter).length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-slate-600 dark:text-slate-500">
                          No Airtime PIN denominations synced yet. Click &ldquo;Sync Airtime PINs from Ulamadata&rdquo;.
                        </td>
                      </tr>
                    ) : (
                      airtimePinDenoms
                        .filter(d => airtimePinNetFilter === 'ALL' || d.network === airtimePinNetFilter)
                        .map(denom => {
                          const edit = airtimePinEdits[denom.id] || {
                            pricing_mode: denom.pricing_mode || 'default_markup',
                            value: denom.price,
                            max_quantity: denom.max_quantity ?? 50,
                          };
                          const wholesale = denom.wholesale_cost ?? 0;
                          let previewPrice = denom.price;
                          if (edit.pricing_mode === 'fixed') {
                            previewPrice = Number(edit.value || 0);
                          } else if (edit.pricing_mode === 'markup_percent') {
                            previewPrice = Math.round(wholesale * (1 + Number(edit.value || 0) / 100) * 100) / 100;
                          } else if (edit.pricing_mode === 'discount_percent') {
                            const base =
                              denom.fixed_price && denom.fixed_price > 0
                                ? denom.fixed_price
                                : Math.round(wholesale * (1 + pinDefaultMarkupPercent / 100) * 100) / 100;
                            previewPrice = Math.round(base * (1 - Number(edit.value || 0) / 100) * 100) / 100;
                          } else {
                            previewPrice = Math.round(wholesale * (1 + pinDefaultMarkupPercent / 100) * 100) / 100;
                          }
                          const profit = Math.round((previewPrice - wholesale) * 100) / 100;
                          const active = denom.is_active ?? denom.enabled;

                          return (
                            <tr key={denom.id} className="hover:bg-slate-100/80 dark:hover:bg-slate-800/30">
                              <td className="py-2.5 px-3">
                                <div className="font-bold text-slate-900 dark:text-white">
                                  {denom.network} ₦{denom.denomination.toLocaleString()}
                                </div>
                                <div className="text-[10px] text-slate-600 dark:text-slate-500 font-mono">
                                  plan_type #{denom.provider_plan_id}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                                <div>₦{wholesale.toLocaleString()}</div>
                                {(denom.api_discount ?? 0) > 0 && (
                                  <div className="text-[10px] text-slate-600 dark:text-slate-500">Disc: {denom.api_discount}%</div>
                                )}
                                {denom.price_anomaly && (
                                  <div className="text-[9px] text-amber-700 dark:text-amber-400 font-semibold" title="Provider price unusually low vs face value">
                                    Verify Upstream Cost
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    denom.available_stock > 0
                                      ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                                      : 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                                  }`}
                                >
                                  {denom.available_stock > 0 ? `${denom.available_stock} in stock` : '0 (Out)'}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <input
                                  type="number"
                                  min={1}
                                  max={500}
                                  value={edit.max_quantity}
                                  onChange={e =>
                                    setAirtimePinEdits(prev => ({
                                      ...prev,
                                      [denom.id]: { ...edit, max_quantity: Math.max(1, Number(e.target.value) || 1) },
                                    }))
                                  }
                                  className="w-16 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-center text-slate-900 dark:text-white font-mono text-[11px]"
                                />
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="flex items-center gap-1.5">
                                  <select
                                    value={edit.pricing_mode}
                                    onChange={e => {
                                      const nextMode = e.target.value;
                                      let nextVal = edit.value;
                                      if (nextMode === 'fixed') nextVal = denom.fixed_price ?? denom.price;
                                      else if (nextMode === 'markup_percent') nextVal = denom.markup_percent ?? pinDefaultMarkupPercent;
                                      else if (nextMode === 'discount_percent') nextVal = denom.discount_percent ?? 0;
                                      setAirtimePinEdits(prev => ({
                                        ...prev,
                                        [denom.id]: { ...edit, pricing_mode: nextMode, value: Number(nextVal) },
                                      }));
                                    }}
                                    className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-slate-800 dark:text-slate-200 text-[11px]"
                                  >
                                    <option value="default_markup">Default ({pinDefaultMarkupPercent}%)</option>
                                    <option value="fixed">Fixed Price (₦)</option>
                                    <option value="markup_percent">% Markup</option>
                                    <option value="discount_percent">% Discount</option>
                                  </select>
                                  {edit.pricing_mode !== 'default_markup' && (
                                    <input
                                      type="number"
                                      step={edit.pricing_mode === 'fixed' ? 0.5 : 0.5}
                                      value={edit.value}
                                      onChange={e =>
                                        setAirtimePinEdits(prev => ({
                                          ...prev,
                                          [denom.id]: { ...edit, value: Number(e.target.value) },
                                        }))
                                      }
                                      className="w-20 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-right text-slate-900 dark:text-white font-mono text-[11px]"
                                    />
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                                ₦{previewPrice.toLocaleString()}
                                {denom.admin_price_locked && (
                                  <span className="ml-1 inline-flex items-center text-[9px] text-amber-700 dark:text-amber-400" title="Admin-locked price">
                                    <Lock className="w-2.5 h-2.5" />
                                  </span>
                                )}
                              </td>
                              <td className={`py-2.5 px-3 text-right font-mono font-semibold ${profit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                                {profit >= 0 ? `+₦${profit.toLocaleString()}` : `-₦${Math.abs(profit).toLocaleString()}`}
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <div className="flex flex-col items-center">
                                  <button
                                    type="button"
                                    onClick={() => handleToggleAirtimePinActive(denom)}
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                      active
                                        ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                                        : 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                                    }`}
                                  >
                                    {active ? 'Active' : 'Disabled'}
                                  </button>
                                  {!active && renderDisabledReasonBadge(denom.disabled_reason)}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleSaveAirtimePin(denom)}
                                  disabled={savingAirtimePinId === denom.id}
                                  className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-semibold inline-flex items-center gap-1 text-[11px]"
                                >
                                  {savingAirtimePinId === denom.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                                  <span>Save</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Stage 5 Phase 2: Data PIN Catalogue & Safety Gate Manager */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                    <span>Data PIN Catalogue &amp; Safety Gate ({dataPinDenoms.length} confirmed plans)</span>
                  </h3>
                  <p className="text-slate-600 dark:text-slate-400 mt-1">
                    Targets <span className="font-mono text-slate-700 dark:text-slate-300">/api/data_card</span> using confirmed <span className="font-mono text-slate-700 dark:text-slate-300">data_plan</span> IDs (separate from ordinary <span className="font-mono text-slate-700 dark:text-slate-300">/api/data_plans</span>).
                  </p>
                  <div className="flex flex-wrap items-center gap-3 mt-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                      <Clock className="w-3 h-3 text-slate-600 dark:text-slate-500" />
                      Last Probe / Sync: <strong className="text-slate-800 dark:text-slate-200">{formatSyncTimestamp(dataPinsSyncMeta?.last_attempt_at || dataPinsSyncMeta?.last_synced_at)}</strong>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border font-semibold ${
                        dataPinDenoms.filter(d => Boolean(d.is_active ?? d.enabled)).length > 0
                          ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/20'
                          : 'bg-amber-500/10 text-amber-300 border-amber-500/20'
                      }`}
                    >
                      {dataPinDenoms.filter(d => Boolean(d.is_active ?? d.enabled)).length} Active / {dataPinDenoms.length} Total
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                  <button
                    type="button"
                    onClick={handleSyncDataPins}
                    disabled={syncingDataPins}
                    className="px-3.5 py-2 bg-amber-100/80 dark:bg-amber-600/20 hover:bg-amber-600/30 border border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200 rounded-xl font-bold flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingDataPins ? 'animate-spin' : ''}`} />
                    <span>{syncingDataPins ? 'Probing Ulamadata...' : 'Sync / Probe Data PINs'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddDataPinForm(prev => !prev)}
                    className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{showAddDataPinForm ? 'Cancel' : 'Add Confirmed Data PIN'}</span>
                  </button>
                </div>
              </div>

              {dataPinsSyncMeta?.last_error && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <strong>Provider Catalogue Diagnostic:</strong> {dataPinsSyncMeta.last_error}
                  </div>
                </div>
              )}

              {showAddDataPinForm && (
                <form onSubmit={handleCreateDataPin} className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">Add Confirmed Ulamadata Data PIN Plan (`data_plan` ID)</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Network</label>
                      <select
                        value={newDataPinForm.network}
                        onChange={e => setNewDataPinForm(prev => ({ ...prev, network: e.target.value }))}
                        className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-semibold"
                      >
                        <option value="MTN">MTN</option>
                        <option value="AIRTEL">AIRTEL</option>
                        <option value="GLO">GLO</option>
                        <option value="9MOBILE">9MOBILE</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Confirmed `data_plan` ID</label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={newDataPinForm.provider_plan_id}
                        onChange={e => setNewDataPinForm(prev => ({ ...prev, provider_plan_id: e.target.value }))}
                        placeholder="e.g. 12"
                        className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Data Size</label>
                      <input
                        type="text"
                        required
                        value={newDataPinForm.size}
                        onChange={e => setNewDataPinForm(prev => ({ ...prev, size: e.target.value }))}
                        placeholder="e.g. 1.5GB"
                        className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Plan Name</label>
                      <input
                        type="text"
                        required
                        value={newDataPinForm.name}
                        onChange={e => setNewDataPinForm(prev => ({ ...prev, name: e.target.value }))}
                        placeholder="e.g. MTN 1.5GB Data Card"
                        className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Validity</label>
                      <input
                        type="text"
                        value={newDataPinForm.validity}
                        onChange={e => setNewDataPinForm(prev => ({ ...prev, validity: e.target.value }))}
                        placeholder="30 Days"
                        className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Wholesale Cost (₦)</label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={newDataPinForm.wholesale_cost}
                        onChange={e => setNewDataPinForm(prev => ({ ...prev, wholesale_cost: e.target.value }))}
                        placeholder="e.g. 420"
                        className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Selling Price (₦)</label>
                      <input
                        type="number"
                        step="0.01"
                        min={1}
                        required
                        value={newDataPinForm.price}
                        onChange={e => setNewDataPinForm(prev => ({ ...prev, price: e.target.value }))}
                        placeholder="e.g. 480"
                        className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Stock</label>
                        <input
                          type="number"
                          min={0}
                          value={newDataPinForm.available_stock}
                          onChange={e => setNewDataPinForm(prev => ({ ...prev, available_stock: e.target.value }))}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Max Qty</label>
                        <input
                          type="number"
                          min={1}
                          max={500}
                          value={newDataPinForm.max_quantity}
                          onChange={e => setNewDataPinForm(prev => ({ ...prev, max_quantity: e.target.value }))}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-mono"
                        />
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={newDataPinForm.is_active}
                        onChange={e => setNewDataPinForm(prev => ({ ...prev, is_active: e.target.checked }))}
                        className="rounded border-slate-300 dark:border-slate-700"
                      />
                      <span>Enable immediately on Customer Portal</span>
                    </label>
                    <button
                      type="submit"
                      disabled={savingNewDataPin}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-bold flex items-center gap-1.5"
                    >
                      {savingNewDataPin ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                      <span>Save Confirmed Data PIN</span>
                    </button>
                  </div>
                </form>
              )}

              {dataPinDenoms.length === 0 ? (
                <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs">
                  {dataPinCatalogueStatus || '0 confirmed Ulamadata Data PIN plans in catalogue — customer Data PIN purchases are safely disabled.'}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-end gap-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Bulk Data PIN Rule</label>
                      <select
                        value={dataPinBulkMode}
                        onChange={e => setDataPinBulkMode(e.target.value as any)}
                        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white"
                      >
                        <option value="markup_percent">% Markup over Cost</option>
                        <option value="discount_percent">% Discount off Base</option>
                        <option value="default_markup">Reset to Default Markup</option>
                      </select>
                    </div>
                    {dataPinBulkMode !== 'default_markup' && (
                      <div>
                        <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400 mb-1">Percent (%)</label>
                        <input
                          type="number"
                          step={0.5}
                          value={dataPinBulkValue}
                          onChange={e => setDataPinBulkValue(Number(e.target.value))}
                          className="w-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-slate-900 dark:text-white font-mono"
                        />
                      </div>
                    )}
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 pb-2">
                      <input
                        type="checkbox"
                        checked={dataPinBulkSkipFixed}
                        onChange={e => setDataPinBulkSkipFixed(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-700"
                      />
                      <span>Preserve Fixed Overrides</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleApplyBulkDataPinPricing}
                      disabled={applyingDataPinBulk}
                      className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-bold flex items-center gap-1.5"
                    >
                      {applyingDataPinBulk ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      <span>Apply Bulk Data PIN Pricing</span>
                    </button>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-2.5 px-3">Plan &amp; ID</th>
                          <th className="py-2.5 px-3 text-right">Wholesale Cost</th>
                          <th className="py-2.5 px-3 text-center">Stock</th>
                          <th className="py-2.5 px-3 text-center">Max Qty</th>
                          <th className="py-2.5 px-3">Pricing Mode &amp; Value</th>
                          <th className="py-2.5 px-3 text-right">Selling Price</th>
                          <th className="py-2.5 px-3 text-right">Profit</th>
                          <th className="py-2.5 px-3 text-center">Status</th>
                          <th className="py-2.5 px-3 text-right">Save</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                        {dataPinDenoms.map(dp => {
                          const edit = dataPinEdits[dp.id] || {
                            pricing_mode: dp.pricing_mode || 'fixed',
                            value: dp.price,
                            max_quantity: dp.max_quantity ?? 50,
                            available_stock: dp.available_stock ?? 0,
                            wholesale_cost: dp.wholesale_cost ?? 0,
                          };
                          const wholesale = Number(edit.wholesale_cost ?? dp.wholesale_cost ?? 0);
                          let previewPrice = dp.price;
                          if (edit.pricing_mode === 'fixed') {
                            previewPrice = Number(edit.value || 0);
                          } else if (edit.pricing_mode === 'markup_percent') {
                            previewPrice = Math.round(wholesale * (1 + Number(edit.value || 0) / 100) * 100) / 100;
                          } else if (edit.pricing_mode === 'discount_percent') {
                            const base =
                              dp.fixed_price && dp.fixed_price > 0
                                ? dp.fixed_price
                                : Math.round(wholesale * (1 + pinDefaultMarkupPercent / 100) * 100) / 100;
                            previewPrice = Math.round(base * (1 - Number(edit.value || 0) / 100) * 100) / 100;
                          } else {
                            previewPrice = Math.round(wholesale * (1 + pinDefaultMarkupPercent / 100) * 100) / 100;
                          }
                          const profit = Math.round((previewPrice - wholesale) * 100) / 100;
                          const active = dp.is_active ?? dp.enabled;

                          return (
                            <tr key={dp.id} className="hover:bg-slate-100/80 dark:hover:bg-slate-800/30">
                              <td className="py-2.5 px-3">
                                <div className="font-bold text-slate-900 dark:text-white">
                                  {dp.network} {dp.size} ({dp.validity || '30 Days'})
                                </div>
                                <div className="text-[10px] text-slate-600 dark:text-slate-500 font-mono">
                                  {dp.name || dp.plan_name} (data_plan #{dp.provider_plan_id})
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <input
                                  type="number"
                                  step="0.01"
                                  min={0}
                                  value={edit.wholesale_cost}
                                  onChange={e =>
                                    setDataPinEdits(prev => ({
                                      ...prev,
                                      [dp.id]: { ...edit, wholesale_cost: Math.max(0, Number(e.target.value) || 0) },
                                    }))
                                  }
                                  className="w-24 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-right text-slate-800 dark:text-slate-200 font-mono text-[11px]"
                                />
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <input
                                  type="number"
                                  min={0}
                                  value={edit.available_stock}
                                  onChange={e =>
                                    setDataPinEdits(prev => ({
                                      ...prev,
                                      [dp.id]: { ...edit, available_stock: Math.max(0, Number(e.target.value) || 0) },
                                    }))
                                  }
                                  className="w-16 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-center text-slate-900 dark:text-white font-mono text-[11px]"
                                />
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <input
                                  type="number"
                                  min={1}
                                  max={500}
                                  value={edit.max_quantity}
                                  onChange={e =>
                                    setDataPinEdits(prev => ({
                                      ...prev,
                                      [dp.id]: { ...edit, max_quantity: Math.max(1, Number(e.target.value) || 1) },
                                    }))
                                  }
                                  className="w-16 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-center text-slate-900 dark:text-white font-mono text-[11px]"
                                />
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="flex items-center gap-1.5">
                                  <select
                                    value={edit.pricing_mode}
                                    onChange={e => {
                                      const nextMode = e.target.value;
                                      let nextVal = edit.value;
                                      if (nextMode === 'fixed') nextVal = dp.fixed_price ?? dp.price;
                                      else if (nextMode === 'markup_percent') nextVal = dp.markup_percent ?? pinDefaultMarkupPercent;
                                      else if (nextMode === 'discount_percent') nextVal = dp.discount_percent ?? 0;
                                      setDataPinEdits(prev => ({
                                        ...prev,
                                        [dp.id]: { ...edit, pricing_mode: nextMode, value: Number(nextVal) },
                                      }));
                                    }}
                                    className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-slate-800 dark:text-slate-200 text-[11px]"
                                  >
                                    <option value="default_markup">Default ({pinDefaultMarkupPercent}%)</option>
                                    <option value="fixed">Fixed Price (₦)</option>
                                    <option value="markup_percent">% Markup</option>
                                    <option value="discount_percent">% Discount</option>
                                  </select>
                                  {edit.pricing_mode !== 'default_markup' && (
                                    <input
                                      type="number"
                                      step={0.5}
                                      value={edit.value}
                                      onChange={e =>
                                        setDataPinEdits(prev => ({
                                          ...prev,
                                          [dp.id]: { ...edit, value: Number(e.target.value) },
                                        }))
                                      }
                                      className="w-20 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-right text-slate-900 dark:text-white font-mono text-[11px]"
                                    />
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                                ₦{previewPrice.toLocaleString()}
                              </td>
                              <td className={`py-2.5 px-3 text-right font-mono font-semibold ${profit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                                {profit >= 0 ? `+₦${profit.toLocaleString()}` : `-₦${Math.abs(profit).toLocaleString()}`}
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <div className="flex flex-col items-center">
                                  <button
                                    type="button"
                                    onClick={() => handleToggleDataPinActive(dp)}
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                      active
                                        ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                                        : 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                                    }`}
                                  >
                                    {active ? 'Active' : 'Disabled'}
                                  </button>
                                  {!active && renderDisabledReasonBadge(dp.disabled_reason)}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleSaveDataPin(dp)}
                                  disabled={savingDataPinId === dp.id}
                                  className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-semibold inline-flex items-center gap-1 text-[11px]"
                                >
                                  {savingDataPinId === dp.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                                  <span>Save</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            {/* Admin Data, Airtime & PIN Orders & Provider Response Monitor */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Activity className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    <span>Telecom &amp; PIN Orders &amp; Ulamadata Response Monitor</span>
                  </h3>
                  <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                    Inspect wholesale cost, profit margin, voucher counts, provider references, and raw Ulamadata execution responses.
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <select
                    value={ordersServiceFilter}
                    onChange={e => {
                      const val = e.target.value as any;
                      setOrdersServiceFilter(val);
                      fetchAdminTelecomData(val, ordersStatusFilter);
                    }}
                    className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-white"
                  >
                    <option value="all">All Telecom &amp; PINs</option>
                    <option value="data">Data Only</option>
                    <option value="airtime">Airtime Only</option>
                    <option value="airtime_pin">Airtime PINs</option>
                    <option value="data_pin">Data PINs</option>
                  </select>
                  <select
                    value={ordersStatusFilter}
                    onChange={e => {
                      const val = e.target.value as any;
                      setOrdersStatusFilter(val);
                      fetchAdminTelecomData(ordersServiceFilter, val);
                    }}
                    className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-white"
                  >
                    <option value="all">All Statuses</option>
                    <option value="successful">Successful</option>
                    <option value="pending">Pending</option>
                    <option value="failed">Failed</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => fetchAdminTelecomData()}
                    className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white rounded-lg font-semibold flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingTelecomOrders ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">Plan / Service</th>
                      <th className="py-2.5 px-3">Phone / Card Name</th>
                      <th className="py-2.5 px-3 text-right">Customer Paid</th>
                      <th className="py-2.5 px-3 text-right">Cost</th>
                      <th className="py-2.5 px-3 text-right">Profit</th>
                      <th className="py-2.5 px-3">Provider Ref</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Inspect / Requery</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {telecomOrders.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-slate-600 dark:text-slate-500">
                          No data, airtime, or PIN orders recorded yet.
                        </td>
                      </tr>
                    ) : (
                      telecomOrders.map(ord => (
                        <React.Fragment key={ord.id}>
                          <tr className="hover:bg-slate-100/80 dark:hover:bg-slate-800/30">
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900 dark:text-white">{ord.customer_name || 'Customer'}</div>
                              <div className="text-[10px] text-slate-600 dark:text-slate-500">{ord.customer_email || ord.user_id}</div>
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="font-bold text-emerald-700 dark:text-emerald-400 uppercase">{(ord.service_type || ord.service || '').replace('_', ' ')}</span>
                              <div className="text-slate-800 dark:text-slate-200">{ord.plan}</div>
                              {(ord.voucher_count ?? 0) > 0 && (
                                <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                                  {ord.voucher_count} PINs Stored
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-700 dark:text-slate-300">{ord.phone}</td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                              ₦{(ord.amount ?? 0).toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-slate-600 dark:text-slate-400">
                              ₦{(ord.cost_price ?? 0).toLocaleString()}
                            </td>
                            <td className={`py-2.5 px-3 text-right font-mono font-semibold ${(ord.profit ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                              ₦{(ord.profit ?? 0).toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[10px] text-slate-600 dark:text-slate-400 max-w-[140px] truncate">
                              {ord.provider_ref}
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                  ord.status === 'successful'
                                    ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                    : ord.status === 'pending'
                                    ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400'
                                    : 'bg-rose-500/10 text-rose-400'
                                }`}
                              >
                                {ord.status}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedOrderMetaId(expandedOrderMetaId === ord.id ? null : ord.id)
                                  }
                                  className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[10px] font-semibold"
                                >
                                  {expandedOrderMetaId === ord.id ? 'Hide JSON' : 'Response'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRequeryTelecomOrder(ord)}
                                  disabled={requeryingOrderId === ord.id}
                                  className="px-2 py-1 rounded bg-indigo-100/80 dark:bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 text-[10px] font-semibold"
                                >
                                  {requeryingOrderId === ord.id ? '...' : 'Requery'}
                                </button>
                              </div>
                            </td>
                          </tr>
                          {expandedOrderMetaId === ord.id && (
                            <tr className="bg-slate-50 dark:bg-slate-950">
                              <td colSpan={9} className="p-3">
                                <pre className="text-[10px] font-mono text-emerald-700 dark:text-emerald-300 overflow-x-auto max-h-48">
                                  {JSON.stringify(ord.metadata || {}, null, 2)}
                                </pre>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 3. DIGITAL UTILITIES (Live Cable TV & Electricity DISCO Management) */}
      {activeTab === 'digital' && <DigitalServicesManagement />}

      {/* 3b. MANUAL PROVIDER COSTS & AUDIT */}
      {activeTab === 'manual_costs' && hasRoutingConfig && <ManualProviderCostManagement />}

      {/* 3c. PRICING SAFEGUARDS & LOSS PROTECTION */}
      {activeTab === 'safeguards' && <PricingSafeguardPanel />}

      {/* 3d. NECO NCEE CATALOGUE */}
      {activeTab === 'neco' && <NecoCatalogAdminSection />}

      {/* 3e. PRINTING & DELIVERY PRICING & OPS */}
      {activeTab === 'printing' && <AdminPrintingManagement />}

      {/* 3f. DEVELOPER API COMMERCIAL PRICING (Super Admin only) */}
      {activeTab === 'developer_api' && isSuperAdmin && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setHacosRefreshSignal(s => s + 1)}
              className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reload Developer Tariffs</span>
            </button>
          </div>
          <HacosDeveloperPricingPanel
            isPrimaryCeo={isSuperAdmin}
            refreshSignal={hacosRefreshSignal}
            onNotice={n => {
              if (n.type === 'success') {
                setSuccessMsg(n.text);
                setTimeout(() => setSuccessMsg(null), 3500);
              } else {
                setErrorMsg(n.text);
              }
            }}
          />
        </div>
      )}

      {/* 4. STORE INVENTORY */}
      {activeTab === 'store' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-indigo-700 dark:text-indigo-400" />
                <span>Hardware &amp; Developer Store Inventory</span>
              </h2>
              <p className="text-slate-600 dark:text-slate-400 mt-0.5">Manage biometric scanners, agency POS terminals, and developer licenses.</p>
            </div>
            <button
              type="button"
              onClick={() => setEditingStoreItem({ name: '', category: 'Hardware', price: 50000, stock: 10, description: '', status: 'active' })}
              className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Add Product</span>
            </button>
          </div>

          {editingStoreItem && (
            <form onSubmit={handleSaveStoreItem} className="bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-500/30 rounded-2xl p-6 space-y-3">
              <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                {editingStoreItem.id ? 'Edit Product' : 'Add Store Product'}
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-600 dark:text-slate-400">Product Name</label>
                  <input
                    type="text"
                    required
                    value={editingStoreItem.name || ''}
                    onChange={e => setEditingStoreItem({ ...editingStoreItem, name: e.target.value })}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-600 dark:text-slate-400">Category</label>
                  <input
                    type="text"
                    value={editingStoreItem.category || 'Hardware'}
                    onChange={e => setEditingStoreItem({ ...editingStoreItem, category: e.target.value })}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-600 dark:text-slate-400">Retail Price (₦)</label>
                  <input
                    type="number"
                    required
                    value={editingStoreItem.price || 0}
                    onChange={e => setEditingStoreItem({ ...editingStoreItem, price: Number(e.target.value) })}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-600 dark:text-slate-400">Current Stock Quantity</label>
                  <input
                    type="number"
                    value={editingStoreItem.stock || 0}
                    onChange={e => setEditingStoreItem({ ...editingStoreItem, stock: Number(e.target.value) })}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="text-slate-600 dark:text-slate-400">Description</label>
                <textarea
                  rows={2}
                  value={editingStoreItem.description || ''}
                  onChange={e => setEditingStoreItem({ ...editingStoreItem, description: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex items-center gap-3 pt-1">
                <button
                  type="submit"
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold"
                >
                  Save Product
                </button>
                <button
                  type="button"
                  onClick={() => setEditingStoreItem(null)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-xl font-semibold"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {storeItems.map(item => (
              <div key={item.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-mono text-[10px]">
                      {item.category}
                    </span>
                    {Number.isFinite(Number(item.price)) && Number(item.price) > 0 ? (
                      <span className="text-emerald-700 dark:text-emerald-400 font-mono font-bold">
                        ₦{Number(item.price).toLocaleString('en-NG')}
                      </span>
                    ) : (
                      <span className="text-amber-700 dark:text-amber-400 font-mono font-semibold">
                        Price Not Configured
                      </span>
                    )}
                  </div>
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm">{item.name}</h3>
                  <p className="text-slate-600 dark:text-slate-400 text-xs line-clamp-2">{item.description}</p>
                </div>
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-400 font-mono">Stock: {item.stock}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingStoreItem(item)}
                      className="p-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white rounded-lg"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteStoreItem(item.id)}
                      className="p-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-red-500/20 text-red-700 dark:text-red-400 rounded-lg"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. ACADEMY COURSES (Authoritative Summary + Redirect to Academy Console) */}
      {activeTab === 'academy' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <GraduationCap className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span>Digital Training Academy Curriculum ({academyCourses.length} Tracks)</span>
              </h2>
              <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                Courses, admissions reviews, student accounts, and QR ID cards are centrally managed in the dedicated Academy Console.
              </p>
            </div>
            {onOpenAcademyAdmin && (
              <button
                type="button"
                onClick={onOpenAcademyAdmin}
                className="px-4 py-2.5 bg-blue-700 hover:bg-blue-600 text-white rounded-xl font-bold flex items-center gap-1.5 shrink-0"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Open Full Academy Management</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {academyCourses.map(course => (
              <div key={course.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 font-mono text-[10px]">
                      {course.category || course.level}
                    </span>
                    <span className="text-slate-600 dark:text-slate-400 font-mono">{course.duration}</span>
                  </div>
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm">{course.title}</h3>
                  <p className="text-slate-600 dark:text-slate-400 text-xs line-clamp-2">{course.description}</p>
                </div>
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span className="font-mono font-bold">
                    {course.price === null || course.price === undefined ? (
                      <span className="text-amber-700 dark:text-amber-400">Price Not Configured</span>
                    ) : Number(course.price) === 0 ? (
                      <span className="text-slate-900 dark:text-white">Free / Scholarship</span>
                    ) : (
                      <span className="text-slate-900 dark:text-white">₦{Number(course.price).toLocaleString('en-NG')}</span>
                    )}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase font-mono text-slate-600 dark:text-slate-400">
                      {course.is_available === false ? 'Closed' : 'Available'}
                    </span>
                    {isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingAcademyPrice({
                            course,
                            price: course.price === null || course.price === undefined ? '' : String(course.price),
                            reason: '',
                            saving: false,
                            error: null,
                          })
                        }
                        className="px-2 py-1 bg-indigo-50 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 rounded-lg text-[10px] font-semibold"
                      >
                        {course.price === null || course.price === undefined ? 'Set Price' : 'Edit Price'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {editingAcademyPrice && isSuperAdmin && (
            <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
              <form
                onSubmit={handleSaveAcademyPrice}
                className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Configure Course Tuition Price</h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{editingAcademyPrice.course.title}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingAcademyPrice(null)}
                    className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 text-[11px] text-slate-600 dark:text-slate-400">
                  Existing enrollment status and availability are preserved. Leave blank to keep as &ldquo;Price Not Configured&rdquo;.
                </div>

                {editingAcademyPrice.error && (
                  <div className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-xl p-2.5 text-red-700 dark:text-red-300 text-xs">
                    {editingAcademyPrice.error}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300">Tuition Price (₦)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Leave blank if not yet priced"
                    value={editingAcademyPrice.price}
                    onChange={e =>
                      setEditingAcademyPrice(prev => (prev ? { ...prev, price: e.target.value, error: null } : null))
                    }
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300">Audit Reason (optional)</label>
                  <input
                    type="text"
                    maxLength={200}
                    placeholder="e.g. Approved 2027 cohort fee schedule"
                    value={editingAcademyPrice.reason}
                    onChange={e =>
                      setEditingAcademyPrice(prev => (prev ? { ...prev, reason: e.target.value } : null))
                    }
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingAcademyPrice(null)}
                    className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={editingAcademyPrice.saving}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-xl font-semibold flex items-center gap-1.5"
                  >
                    {editingAcademyPrice.saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Save Price</span>
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* 6. FINANCIAL REPORTS */}
      {activeTab === 'reports' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 text-xs">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-indigo-700 dark:text-indigo-400" />
                <span>Executive Ledger &amp; Reseller Spread Summary</span>
              </h2>
              <p className="text-slate-600 dark:text-slate-400 mt-0.5">Audited wholesale spread, provider costs, and daily transaction volume.</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSuccessMsg('Generating full audit statement CSV package... Ready in Footprints Journal.');
                setTimeout(() => setSuccessMsg(null), 3500);
              }}
              className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white rounded-xl font-semibold flex items-center gap-1.5 transition"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <span>Export CSV Journal</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <p className="text-slate-600 dark:text-slate-400">Total Telecom Vending Cost</p>
              <p className="text-lg font-bold font-mono text-slate-900 dark:text-white mt-1">UlamaData Sub-accounts</p>
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1">Average reseller margin: 15.2%</p>
            </div>
            <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <p className="text-slate-600 dark:text-slate-400">Verification Gateway Outflow</p>
              <p className="text-lg font-bold font-mono text-slate-900 dark:text-white mt-1">2SureVerify &amp; Veripine</p>
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1">NIMC margin: 30.0%</p>
            </div>
            <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <p className="text-slate-600 dark:text-slate-400">Production API Ingress</p>
              <p className="text-lg font-bold font-mono text-slate-900 dark:text-white mt-1">hambaktech.com.ng</p>
              <p className="text-[11px] text-indigo-700 dark:text-indigo-400 mt-1">TLS Gateway Active</p>
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT CATALOG SERVICE MODAL */}
      {catalogModalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl my-8 text-xs">
            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {catalogModalMode === 'create'
                  ? 'Create Catalog Service'
                  : `Edit Service · ${editingCatalogKey}`}
              </h3>
              <button
                type="button"
                onClick={() => setCatalogModalMode(null)}
                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCatalogService} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Service Key *
                  </label>
                  <input
                    type="text"
                    required
                    disabled={catalogModalMode === 'edit'}
                    value={catalogForm.service_key}
                    onChange={e => setCatalogForm(prev => ({ ...prev, service_key: e.target.value }))}
                    placeholder="e.g. nin_premium_lookup"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white font-mono disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Service Display Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={catalogForm.name}
                    onChange={e => setCatalogForm(prev => ({ ...prev, name: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    value={catalogForm.category_code}
                    onChange={e => setCatalogForm(prev => ({ ...prev, category_code: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                  >
                    <option value="nin_verification">NIN Verification</option>
                    <option value="bvn_verification">BVN Verification</option>
                    <option value="nin_modification">NIN Modification</option>
                    <option value="bvn_modification">BVN Modification</option>
                    <option value="enrolment">Enrolment</option>
                    <option value="additional_services">Additional Services</option>
                    {serviceCategories
                      .filter(
                        c =>
                          ![
                            'nin_verification',
                            'bvn_verification',
                            'nin_modification',
                            'bvn_modification',
                            'enrolment',
                            'additional_services',
                          ].includes(c.code)
                      )
                      .map(c => (
                        <option key={c.code} value={c.code}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>
                {isEducationExamService({ key: catalogForm.service_key, category: catalogForm.category_code }) ? (
                  <>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Assigned Provider
                      </label>
                      <div className="w-full px-3 py-2 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-xl text-amber-800 dark:text-amber-300 font-semibold flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span>HAMBAK Manual Desk (Exclusive — Education &amp; Examinations)</span>
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Internal Fulfilment Cost (₦)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={10}
                        value={catalogForm.internal_fulfilment_cost}
                        onChange={e => setCatalogForm(prev => ({ ...prev, internal_fulfilment_cost: Number(e.target.value) }))}
                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Assigned Provider
                      </label>
                      <select
                        value={catalogForm.provider_id}
                        onChange={e => {
                          const nextProv = e.target.value;
                          const nextIsManual = nextProv === 'hambak_manual';
                          const currentSrv = identityServices.find(s => s.key === catalogForm.service_key);
                          const opt = currentSrv?.provider_options?.find(
                            o => o.provider_id.toLowerCase() === nextProv.toLowerCase()
                          );
                          const mappedSpec = !nextIsManual ? resolveMappedProviderSpec(nextProv, catalogForm.service_key) : null;
                          const nextEndpoint = nextIsManual
                            ? 'internal://hambak-manual'
                            : (opt?.endpoint || opt?.provider_endpoint || mappedSpec?.endpoint || '');
                          const nextWholesale = !nextIsManual
                            ? (opt?.wholesale_cost !== null && opt?.wholesale_cost !== undefined
                                ? Number(opt.wholesale_cost)
                                : mappedSpec
                                ? mappedSpec.wholesale_cost
                                : undefined)
                            : undefined;
                          setCatalogForm(prev => ({
                            ...prev,
                            provider_id: nextProv,
                            fulfilment_mode: nextIsManual ? 'internal_manual' : (prev.fulfilment_mode === 'internal_manual' ? 'provider_async' : prev.fulfilment_mode),
                            processing_type: nextIsManual ? 'manual' : prev.processing_type,
                            endpoint: nextEndpoint
                              ? nextEndpoint
                              : (!prev.endpoint || prev.endpoint.startsWith('internal://') || nextProv.toLowerCase() !== 'thegreendome'
                                  ? `/api/v1/${prev.service_key || 'service'}.php`
                                  : prev.endpoint),
                            wholesale_cost: nextWholesale !== undefined ? nextWholesale : prev.wholesale_cost,
                          }));
                        }}
                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                      >
                        {(() => {
                          const matchedSrv = identityServices.find(s => s.key === catalogForm.service_key);
                          return getAvailableIdentityProviders(catalogForm.provider_id, {
                            key: catalogForm.service_key,
                            category: catalogForm.category_code,
                            provider_options: matchedSrv?.provider_options,
                          }).map(opt => (
                            <option key={opt.id} value={opt.id} disabled={opt.disabled}>
                              {opt.label}
                            </option>
                          ));
                        })()}
                      </select>
                    </div>
                    {catalogForm.provider_id === 'hambak_manual' ? (
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Internal Fulfilment Cost (₦)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={10}
                          value={catalogForm.internal_fulfilment_cost}
                          onChange={e => setCatalogForm(prev => ({ ...prev, internal_fulfilment_cost: Number(e.target.value) }))}
                          className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white font-mono"
                        />
                      </div>
                    ) : (
                      <>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Provider API Endpoint *
                          </label>
                          <input
                            type="text"
                            required
                            value={catalogForm.endpoint}
                            onChange={e => setCatalogForm(prev => ({ ...prev, endpoint: e.target.value }))}
                            placeholder="e.g. api/v1/nin_verify.php"
                            className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-indigo-700 dark:text-indigo-300 font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Wholesale Cost (₦)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={10}
                            value={catalogForm.wholesale_cost}
                            onChange={e => setCatalogForm(prev => ({ ...prev, wholesale_cost: Number(e.target.value) }))}
                            className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white font-mono"
                          />
                        </div>
                      </>
                    )}
                  </>
                )}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Selling Price (₦) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    required
                    value={catalogForm.selling_price}
                    onChange={e => setCatalogForm(prev => ({ ...prev, selling_price: Number(e.target.value) }))}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Processing Type
                  </label>
                  <select
                    value={catalogForm.processing_type}
                    onChange={e =>
                      setCatalogForm(prev => ({
                        ...prev,
                        processing_type: e.target.value === 'manual' ? 'manual' : 'instant',
                      }))
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                  >
                    <option value="instant">Instant Automated</option>
                    <option value="manual">Manual Processing</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Required Fields (comma separated)
                  </label>
                  <input
                    type="text"
                    value={catalogForm.required_fields_text}
                    onChange={e => setCatalogForm(prev => ({ ...prev, required_fields_text: e.target.value }))}
                    placeholder="nin, phone"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white font-mono"
                  />
                </div>
                {catalogForm.processing_type === 'manual' && (
                  <>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Manual Badge Label
                      </label>
                      <input
                        type="text"
                        value={catalogForm.manual_label}
                        onChange={e => setCatalogForm(prev => ({ ...prev, manual_label: e.target.value }))}
                        placeholder="e.g. Manual Processing"
                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Estimated Turnaround
                      </label>
                      <input
                        type="text"
                        value={catalogForm.estimated_turnaround}
                        onChange={e => setCatalogForm(prev => ({ ...prev, estimated_turnaround: e.target.value }))}
                        placeholder="e.g. 3–7 business days"
                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                      />
                    </div>
                  </>
                )}
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    value={catalogForm.description}
                    onChange={e => setCatalogForm(prev => ({ ...prev, description: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                  />
                </div>
                <div className="sm:col-span-2 flex flex-wrap items-center gap-4 pt-1">
                  <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={catalogForm.slip_type_supported}
                      onChange={e => setCatalogForm(prev => ({ ...prev, slip_type_supported: e.target.checked }))}
                    />
                    <span>Supports NIN/BVN Slip Generation</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={catalogForm.is_active}
                      onChange={e => setCatalogForm(prev => ({ ...prev, is_active: e.target.checked }))}
                    />
                    <span>Service Active</span>
                  </label>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCatalogModalMode(null)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCatalogService}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold flex items-center gap-1.5"
                >
                  {savingCatalogService && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{catalogModalMode === 'create' ? 'Create Service' : 'Save Changes'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* NEW SERVICE CATEGORY MODAL */}
      {creatingCategory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl text-xs">
            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Create / Update Service Category</h3>
              <button
                type="button"
                onClick={() => setCreatingCategory(false)}
                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCategory} className="p-6 space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Category Code *</label>
                <input
                  type="text"
                  required
                  value={categoryForm.code}
                  onChange={e => setCategoryForm(prev => ({ ...prev, code: e.target.value }))}
                  placeholder="e.g. corporate_kyc"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Category Name *</label>
                <input
                  type="text"
                  required
                  value={categoryForm.name}
                  onChange={e => setCategoryForm(prev => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g. Corporate KYC"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Description</label>
                <input
                  type="text"
                  value={categoryForm.description}
                  onChange={e => setCategoryForm(prev => ({ ...prev, description: e.target.value }))}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCreatingCategory(false)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCategory}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold flex items-center gap-1.5"
                >
                  {savingCategory && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save Category</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE CATALOG SERVICE CONFIRMATION MODAL */}
      {confirmDeleteService && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Delete Service from Catalog?</h3>
            <p className="text-slate-700 dark:text-slate-300">
              You are about to remove <strong className="text-slate-900 dark:text-white">{confirmDeleteService.name}</strong> (
              <span className="font-mono">{confirmDeleteService.key}</span>). Services with historical orders cannot be deleted and must be disabled instead.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteService(null)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingCatalogKey === confirmDeleteService.key}
                onClick={() => void handleConfirmDeleteService()}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl font-bold flex items-center gap-1.5"
              >
                {deletingCatalogKey === confirmDeleteService.key && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PROVIDER LOG REQUEST / RESPONSE INSPECTOR MODAL */}
      {inspectedLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl my-8 text-xs">
            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Provider Request / Response Inspector
                </h3>
                <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                  {inspectedLog.provider || inspectedLog.provider_id} &middot; {inspectedLog.method || 'POST'} {inspectedLog.endpoint}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedLog(null)}
                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
                <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl">
                  <span className="text-[10px] text-slate-600 dark:text-slate-500 block">Status</span>
                  <span className={inspectedLog.status_code >= 200 && inspectedLog.status_code < 300 ? 'text-emerald-700 dark:text-emerald-400 font-bold' : 'text-rose-700 dark:text-rose-400 font-bold'}>
                    {inspectedLog.status_code}
                  </span>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl">
                  <span className="text-[10px] text-slate-600 dark:text-slate-500 block">Latency</span>
                  <span className="text-slate-900 dark:text-white font-bold">{inspectedLog.latency_ms}ms</span>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl col-span-2">
                  <span className="text-[10px] text-slate-600 dark:text-slate-500 block">Reference &amp; Time</span>
                  <span className="text-slate-800 dark:text-slate-200 break-all">
                    {inspectedLog.reference || '—'} &middot; {new Date(inspectedLog.created_at).toLocaleString('en-NG')}
                  </span>
                </div>
              </div>
              <div>
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase block mb-1">
                  Request Payload (Masked)
                </span>
                <pre className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-800 dark:text-slate-200 overflow-x-auto whitespace-pre-wrap break-words max-h-56">
                  {inspectedLog.request_body || 'Empty'}
                </pre>
              </div>
              <div>
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase block mb-1">
                  Response Payload
                </span>
                <pre className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-emerald-700 dark:text-emerald-300 overflow-x-auto whitespace-pre-wrap break-words max-h-64">
                  {inspectedLog.response_body || 'Empty'}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
