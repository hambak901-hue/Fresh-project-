/**
 * @file ModificationManagement.tsx
 * Stage 3 — Dedicated Super Admin NIN & BVN Modifications Console.
 * Provides strictly scoped NIN vs BVN request queues, protected document inspection,
 * live 2SureVerify status polling, manual status management with atomic single-refund guards,
 * private wholesale cost & HAMBAK margin visibility, service turnaround configuration,
 * and BVN Modification enrollment type pricing management.
 */

import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import {
  ADMIN_RESULT_ACCEPT,
  fallbackResultFilename,
  isPdfDocument,
  validateAdminResultFile,
} from '../../lib/resultFormat';
import {
  AdditionalServiceCatalogItem,
  AdditionalServicesAdminStats,
  ModificationAdminStats,
  ModificationBvnTypeItem,
  ModificationDocumentAttachment,
  ModificationRequestItem,
  ModificationServiceItem,
  StaffAssigneeItem,
  UnverifiedServiceNotice,
} from '../../types';
import { getModificationStatusStyle } from '../customer/ModificationSection';
import { getChecklistStatusBadge } from '../customer/AdditionalServicesSection';
import { IpeClearanceResultCard } from '../customer/nin/IpeClearanceResultCard';
import {
  TheGreenDomePersonalizationCard,
  isTheGreenDomePersonalizationReport,
} from '../customer/nin/TheGreenDomePersonalizationCard';
import { ResultAvailabilityBadge } from '../common/ResultAvailabilityBadge';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Code2,
  DollarSign,
  Download,
  Edit3,
  Eye,
  FileText,
  Layers,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';

type AdminModTab = 'nin_requests' | 'bvn_requests' | 'all_requests' | 'services_config' | 'bvn_types';
type EditableCatalogService = (ModificationServiceItem | AdditionalServiceCatalogItem) & {
  is_refundable?: boolean;
  status_endpoint?: string;
};

interface ModificationManagementProps {
  domainMode?: 'modifications' | 'additional';
}

export const ModificationManagement: React.FC<ModificationManagementProps> = ({
  domainMode = 'modifications',
}) => {
  const isAdditionalMode = domainMode === 'additional';
  const [activeTab, setActiveTab] = useState<AdminModTab>(
    isAdditionalMode ? 'all_requests' : 'nin_requests'
  );
  const [requests, setRequests] = useState<ModificationRequestItem[]>([]);
  const [stats, setStats] = useState<ModificationAdminStats | AdditionalServicesAdminStats | null>(null);
  const [loadingRequests, setLoadingRequests] = useState<boolean>(false);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [serviceKeyFilter, setServiceKeyFilter] = useState<string>('all');
  const [providerIdFilter, setProviderIdFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);

  // Services Config state
  const [ninServices, setNinServices] = useState<ModificationServiceItem[]>([]);
  const [bvnServices, setBvnServices] = useState<ModificationServiceItem[]>([]);
  const [additionalServices, setAdditionalServices] = useState<AdditionalServiceCatalogItem[]>([]);
  const [unverifiedServices, setUnverifiedServices] = useState<UnverifiedServiceNotice[]>([]);
  const [loadingServices, setLoadingServices] = useState<boolean>(false);
  const [serviceCatFilter, setServiceCatFilter] = useState<'ALL' | 'NIN' | 'BVN'>('ALL');
  const [editingService, setEditingService] = useState<EditableCatalogService | null>(null);
  const [serviceModalTab, setServiceModalTab] = useState<'general' | 'fields' | 'documents' | 'mapping'>('general');
  const [savingService, setSavingService] = useState<boolean>(false);

  // BVN Types Config state
  const [bvnTypes, setBvnTypes] = useState<ModificationBvnTypeItem[]>([]);
  const [loadingBvnTypes, setLoadingBvnTypes] = useState<boolean>(false);
  const [bvnTypeEdits, setBvnTypeEdits] = useState<
    Record<string, { label: string; selling_price: number; wholesale_cost: number; is_active: boolean }>
  >({});
  const [savingBvnTypeId, setSavingBvnTypeId] = useState<string | null>(null);
  const [creatingBvnType, setCreatingBvnType] = useState<boolean>(false);
  const [newBvnForm, setNewBvnForm] = useState<{
    enrollment_type: string;
    label: string;
    wholesale_cost: number;
    selling_price: number;
    is_active: boolean;
  }>({
    enrollment_type: '',
    label: '',
    wholesale_cost: 0,
    selling_price: 0,
    is_active: true,
  });
  const [savingNewBvnType, setSavingNewBvnType] = useState<boolean>(false);

  // Catalog Sync & Global Notifications
  const [syncingCatalog, setSyncingCatalog] = useState<boolean>(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [providerMappings, setProviderMappings] = useState<Array<{ provider_id: string; service_key: string; provider_endpoint: string; wholesale_cost: number }>>([]);

  // Request Detail Modal State
  const [selectedRequest, setSelectedRequest] = useState<ModificationRequestItem | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [pollingId, setPollingId] = useState<string | null>(null);
  const [updateStatusVal, setUpdateStatusVal] = useState<string>('pending');
  const [providerRemarksVal, setProviderRemarksVal] = useState<string>('');
  const [adminNotesVal, setAdminNotesVal] = useState<string>('');
  const [requestedCorrectionsVal, setRequestedCorrectionsVal] = useState<string>('');
  const [estCompletionVal, setEstCompletionVal] = useState<string>('');
  const [savingUpdate, setSavingUpdate] = useState<boolean>(false);
  const [retryingResultId, setRetryingResultId] = useState<string | null>(null);
  const [adminResultFile, setAdminResultFile] = useState<File | null>(null);
  const [adminResultTrackingId, setAdminResultTrackingId] = useState<string>('');
  const [adminResultRemarks, setAdminResultRemarks] = useState<string>('');
  const [adminResultMarkCompleted, setAdminResultMarkCompleted] = useState<boolean>(true);
  const [adminResultNotifyCustomer, setAdminResultNotifyCustomer] = useState<boolean>(true);
  const [uploadingResultPdf, setUploadingResultPdf] = useState<boolean>(false);

  // Staff Assignment, Document Checklist & Clarification Review State
  const [staffList, setStaffList] = useState<StaffAssigneeItem[]>([]);
  const [assignStaffId, setAssignStaffId] = useState<string>('');
  const [assignSetStatus, setAssignSetStatus] = useState<boolean>(true);
  const [assigningStaff, setAssigningStaff] = useState<boolean>(false);
  const [checklistDraft, setChecklistDraft] = useState<Record<string, { status: string; note: string }>>({});
  const [savingChecklist, setSavingChecklist] = useState<boolean>(false);
  const [reviewRemarksVal, setReviewRemarksVal] = useState<string>('');
  const [reviewNextStatus, setReviewNextStatus] = useState<'under_review' | 'assigned' | 'processing'>('processing');
  const [reviewingInfo, setReviewingInfo] = useState<boolean>(false);

  // Protected Document Preview Modal
  const [docPreview, setDocPreview] = useState<{
    name: string;
    mimeType?: string;
    blobUrl: string;
  } | null>(null);
  const [loadingDocId, setLoadingDocId] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(isAdditionalMode ? 'all_requests' : 'nin_requests');
    setPage(1);
    setStatusFilter('all');
    setServiceKeyFilter('all');
    setSelectedRequest(null);
  }, [isAdditionalMode]);

  useEffect(() => {
    if (activeTab === 'services_config') {
      loadServices();
    } else if (activeTab === 'bvn_types' && !isAdditionalMode) {
      loadBvnTypes(false);
    } else {
      loadRequests();
      if (
        (isAdditionalMode && additionalServices.length === 0) ||
        (!isAdditionalMode && ninServices.length === 0 && bvnServices.length === 0)
      ) {
        loadServices();
      }
    }
  }, [activeTab, statusFilter, serviceKeyFilter, providerIdFilter, page, isAdditionalMode]);

  const resolveIdentityFilter = (): 'NIN' | 'BVN' | 'ALL' => {
    if (activeTab === 'nin_requests') return 'NIN';
    if (activeTab === 'bvn_requests') return 'BVN';
    return 'ALL';
  };

  const syncSelectedRequestFields = (req: ModificationRequestItem) => {
    setSelectedRequest(req);
    setUpdateStatusVal(req.status);
    setProviderRemarksVal(req.provider_remarks || '');
    setAdminNotesVal(req.admin_notes || '');
    setRequestedCorrectionsVal(req.requested_corrections || '');
    setEstCompletionVal(req.estimated_completion_text || '');
    setAdminResultTrackingId(req.provider_tracking_id || '');
    setAssignStaffId(req.assigned_to || '');
    const draft: Record<string, { status: string; note: string }> = {};
    (req.supporting_documents || []).forEach(doc => {
      const existing = req.document_review_checklist?.[doc.doc_key];
      draft[doc.doc_key] = {
        status: existing?.status || 'pending',
        note: existing?.note || '',
      };
    });
    if (req.document_review_checklist) {
      Object.entries(req.document_review_checklist).forEach(([k, v]) => {
        if (!draft[k]) {
          draft[k] = { status: v?.status || 'pending', note: v?.note || '' };
        }
      });
    }
    setChecklistDraft(draft);
  };

  const loadStaffAssignees = async () => {
    if (staffList.length > 0) return;
    try {
      const res = isAdditionalMode
        ? await api.getAdminAdditionalServiceStaff()
        : await api.getAdminModificationStaff();
      if (res?.success) {
        setStaffList(res.staff || []);
      }
    } catch {
    }
  };

  const loadRequests = async () => {
    try {
      setLoadingRequests(true);
      setErrorMsg(null);
      if (isAdditionalMode) {
        const res = await api.getAdminAdditionalServices({
          status: statusFilter,
          service_key: serviceKeyFilter !== 'all' ? serviceKeyFilter : undefined,
          provider_id: providerIdFilter !== 'all' ? providerIdFilter : undefined,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
          search: searchQuery.trim() || undefined,
          page,
          limit: 25,
        });
        if (res?.success) {
          setRequests(res.requests || []);
          setStats(res.stats || null);
          setTotalPages(res.pagination?.total_pages || 1);
        }
      } else {
        const res = await api.getAdminModifications({
          identity_type: resolveIdentityFilter(),
          status: statusFilter,
          service_key: serviceKeyFilter !== 'all' ? serviceKeyFilter : undefined,
          provider_id: providerIdFilter !== 'all' ? providerIdFilter : undefined,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
          search: searchQuery.trim() || undefined,
          page,
          limit: 25,
        });
        if (res?.success) {
          setRequests(res.requests || []);
          setStats(res.stats || null);
          setTotalPages(res.pagination?.total_pages || 1);
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load requests.');
    } finally {
      setLoadingRequests(false);
    }
  };

  const loadServices = async () => {
    try {
      setLoadingServices(true);
      setErrorMsg(null);
      if (isAdditionalMode) {
        const res = await api.getAdminAdditionalServicesCatalog();
        if (res?.success) {
          setAdditionalServices(res.services || []);
          setUnverifiedServices(res.unverified_services || []);
        }
      } else {
        const res = await api.getAdminModificationServices();
        if (res?.success) {
          setNinServices(res.nin_modification || []);
          setBvnServices(res.bvn_modification || []);
        }
      }
      api.getAdminProviders().then(pRes => {
        if (Array.isArray(pRes?.provider_service_mappings)) {
          setProviderMappings(pRes.provider_service_mappings);
        }
      }).catch(() => {});
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load services catalog.');
    } finally {
      setLoadingServices(false);
    }
  };

  const loadBvnTypes = async (refresh = false) => {
    try {
      setLoadingBvnTypes(true);
      setErrorMsg(null);
      const res = await api.getAdminModificationBvnTypes(refresh);
      if (res?.success) {
        const list = res.bvn_types || [];
        setBvnTypes(list);
        const map: Record<
          string,
          { label: string; selling_price: number; wholesale_cost: number; is_active: boolean }
        > = {};
        list.forEach(item => {
          map[item.id] = {
            label: item.label,
            selling_price: Number(item.selling_price || 0),
            wholesale_cost: Number(item.wholesale_cost || 0),
            is_active: item.is_active !== false,
          };
        });
        setBvnTypeEdits(map);
        if (refresh && res.sync_note) {
          setFeedbackMsg(res.sync_note);
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load BVN modification types.');
    } finally {
      setLoadingBvnTypes(false);
    }
  };

  const handleSyncLiveCatalog = async () => {
    try {
      setSyncingCatalog(true);
      setErrorMsg(null);
      setFeedbackMsg(null);
      if (isAdditionalMode) {
        const res = await api.syncAdminAdditionalServicesCatalog();
        if (res?.success) {
          setFeedbackMsg(
            res.message || `Synced ${res.updated_services} wholesale additional service prices.`
          );
          if (activeTab === 'services_config') {
            await loadServices();
          }
        }
      } else {
        const res = await api.syncAdminModificationCatalog();
        if (res?.success) {
          setFeedbackMsg(
            res.message ||
              `Synced ${res.updated_services} wholesale service prices and ${res.bvn_types_count} BVN enrollment types.`
          );
          if (activeTab === 'services_config') {
            await loadServices();
          } else if (activeTab === 'bvn_types') {
            await loadBvnTypes(false);
          }
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Catalog synchronization failed.');
    } finally {
      setSyncingCatalog(false);
    }
  };

  const handleOpenDetail = async (req: ModificationRequestItem) => {
    syncSelectedRequestFields(req);
    setAdminResultFile(null);
    setAdminResultRemarks('');
    setAdminResultMarkCompleted(true);
    setAdminResultNotifyCustomer(true);
    setReviewRemarksVal('');
    void loadStaffAssignees();
    try {
      setLoadingDetail(true);
      const res = isAdditionalMode
        ? await api.getAdminAdditionalServiceDetail(req.id)
        : await api.getAdminModificationDetail(req.id);
      if (res?.success && res.request) {
        syncSelectedRequestFields(res.request);
      }
    } catch {
    } finally {
      setLoadingDetail(false);
    }
  };

  const handlePollAdminRequest = async (id: string) => {
    try {
      setPollingId(id);
      setErrorMsg(null);
      const res = isAdditionalMode
        ? await api.pollAdminAdditionalServiceStatus(id)
        : await api.pollAdminModificationStatus(id);
      if (res?.success && res.request) {
        setFeedbackMsg(res.message);
        syncSelectedRequestFields(res.request);
        await loadRequests();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to poll provider gateway for status update.');
    } finally {
      setPollingId(null);
    }
  };

  const handleAssignStaff = async () => {
    if (!selectedRequest || !assignStaffId) {
      setErrorMsg('Please select a staff member before assigning.');
      return;
    }
    try {
      setAssigningStaff(true);
      setErrorMsg(null);
      const res = isAdditionalMode
        ? await api.assignAdminAdditionalService(selectedRequest.id, assignStaffId, assignSetStatus)
        : await api.assignAdminModification(selectedRequest.id, assignStaffId, assignSetStatus);
      if (res?.success && res.request) {
        setFeedbackMsg(res.message || 'Request assigned to staff.');
        syncSelectedRequestFields(res.request);
        await loadRequests();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to assign staff.');
    } finally {
      setAssigningStaff(false);
    }
  };

  const handleSaveChecklist = async () => {
    if (!selectedRequest) return;
    try {
      setSavingChecklist(true);
      setErrorMsg(null);
      const res = isAdditionalMode
        ? await api.updateAdminAdditionalServiceChecklist(selectedRequest.id, checklistDraft)
        : await api.updateAdminModificationChecklist(selectedRequest.id, checklistDraft);
      if (res?.success && res.request) {
        setFeedbackMsg(res.message || 'Document verification checklist saved.');
        syncSelectedRequestFields(res.request);
        await loadRequests();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to save document checklist.');
    } finally {
      setSavingChecklist(false);
    }
  };

  const handleReviewCustomerInfo = async (decision: 'approve' | 'request_more' | 'reject') => {
    if (!selectedRequest) return;
    if (decision === 'request_more' && !reviewRemarksVal.trim()) {
      setErrorMsg('Please enter correction instructions before requesting more details.');
      return;
    }
    try {
      setReviewingInfo(true);
      setErrorMsg(null);
      const payload = {
        decision,
        remarks: reviewRemarksVal.trim() || undefined,
        next_status: decision === 'approve' ? reviewNextStatus : undefined,
      };
      const res = isAdditionalMode
        ? await api.reviewAdminAdditionalServiceInfo(selectedRequest.id, payload)
        : await api.reviewAdminModificationInfo(selectedRequest.id, payload);
      if (res?.success && res.request) {
        setFeedbackMsg(res.message || 'Clarification review recorded.');
        setReviewRemarksVal('');
        syncSelectedRequestFields(res.request);
        await loadRequests();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to review customer clarification.');
    } finally {
      setReviewingInfo(false);
    }
  };

  const handleSaveRequestUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequest) return;
    try {
      setSavingUpdate(true);
      setErrorMsg(null);
      const payload = {
        status: updateStatusVal,
        provider_remarks: providerRemarksVal.trim(),
        admin_notes: adminNotesVal.trim(),
        requested_corrections: requestedCorrectionsVal.trim(),
        estimated_completion_text: estCompletionVal.trim(),
      };
      const res = isAdditionalMode
        ? await api.updateAdminAdditionalServiceRequest(selectedRequest.id, payload)
        : await api.updateAdminModificationRequest(selectedRequest.id, payload);
      if (res?.success && res.request) {
        setFeedbackMsg(res.message || 'Request updated.');
        syncSelectedRequestFields(res.request);
        await loadRequests();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save request update.');
    } finally {
      setSavingUpdate(false);
    }
  };

  const handleOpenDocumentPreview = async (doc: ModificationDocumentAttachment) => {
    try {
      setLoadingDocId(doc.id);
      const blobUrl = await api.fetchProtectedDocumentBlob(doc.file_url);
      setDocPreview({
        name: doc.original_name || doc.file_name || doc.doc_key,
        mimeType: doc.mime_type,
        blobUrl,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load supporting document.');
    } finally {
      setLoadingDocId(null);
    }
  };

  const handleRetryResultFetch = async (id: string) => {
    try {
      setRetryingResultId(id);
      setErrorMsg(null);
      setFeedbackMsg(null);
      const res = isAdditionalMode
        ? await api.retryAdminAdditionalServiceResult(id)
        : await api.retryAdminModificationResult(id);
      if (res?.success && res.request) {
        setFeedbackMsg(res.message);
        syncSelectedRequestFields(res.request);
        await loadRequests();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to retry provider result fetch.');
    } finally {
      setRetryingResultId(null);
    }
  };

  const handleAdminUploadResultPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequest) {
      setErrorMsg('No request selected.');
      return;
    }
    const fileErr = validateAdminResultFile(adminResultFile);
    if (fileErr || !adminResultFile) {
      setErrorMsg(fileErr || 'Please select a valid official result document (PDF or JPG/PNG/WEBP) before uploading.');
      return;
    }
    try {
      setUploadingResultPdf(true);
      setErrorMsg(null);
      setFeedbackMsg(null);
      const fd = new FormData();
      fd.append('file', adminResultFile);
      if (adminResultTrackingId.trim()) fd.append('tracking_id', adminResultTrackingId.trim());
      if (adminResultRemarks.trim()) fd.append('remarks', adminResultRemarks.trim());
      fd.append('mark_completed', adminResultMarkCompleted ? '1' : '0');
      fd.append('notify_customer', adminResultNotifyCustomer ? '1' : '0');

      const res = isAdditionalMode
        ? await api.uploadAdminAdditionalServiceResultDocument(selectedRequest.id, fd)
        : await api.uploadAdminModificationResultDocument(selectedRequest.id, fd);
      if (res?.success && res.request) {
        setFeedbackMsg(res.message || 'Official result document uploaded cleanly.');
        syncSelectedRequestFields(res.request);
        setAdminResultFile(null);
        await loadRequests();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to upload official result document.');
    } finally {
      setUploadingResultPdf(false);
    }
  };

  const handleResultDocAction = async (req: ModificationRequestItem, mode: 'preview' | 'download') => {
    if (!req.result_document?.file_url) return;
    try {
      const key = `res_${mode}_${req.id}`;
      setLoadingDocId(key);
      const fallbackName = fallbackResultFilename(
        `HAMBAK_RESULT_${req.request_number}`,
        req.result_document.mime_type,
        req.result_document.original_name
      );
      if (mode === 'download') {
        await api.downloadProtectedFile(req.result_document.file_url, fallbackName);
      } else {
        const blobUrl = await api.fetchProtectedDocumentBlob(req.result_document.file_url);
        setDocPreview({
          name: fallbackName,
          mimeType: req.result_document.mime_type || 'application/pdf',
          blobUrl,
        });
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to access official result document.');
    } finally {
      setLoadingDocId(null);
    }
  };

  const openEditServiceModal = (srv: EditableCatalogService) => {
    setEditingService({
      ...srv,
      required_fields: [...(srv.required_fields || [])],
      required_documents: (srv.required_documents || []).map(d => ({
        ...d,
        accepted_formats: d.accepted_formats ? [...d.accepted_formats] : ['JPG', 'PNG', 'WEBP', 'PDF'],
        max_size_mb: d.max_size_mb ?? 5,
      })),
      form_schema: (srv.form_schema || []).map(f => ({
        ...f,
        options: f.options ? [...f.options] : undefined,
        conditional_on: f.conditional_on
          ? { field: f.conditional_on.field, values: [...f.conditional_on.values] }
          : undefined,
      })),
    });
    setServiceModalTab('general');
  };

  const handleSaveServiceConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingService) return;
    try {
      setSavingService(true);
      setErrorMsg(null);
      const key = editingService.service_key || editingService.key;
      const cleanedSchema = (editingService.form_schema || [])
        .filter(f => f.key && f.key.trim() !== '')
        .map(f => ({
          ...f,
          key: f.key.trim(),
          label: (f.label || f.key).trim(),
          type: f.type || 'text',
          required: Boolean(f.required),
          placeholder: f.placeholder?.trim() || undefined,
          help_text: f.help_text?.trim() || f.helper?.trim() || undefined,
          provider_param: f.provider_param?.trim() || f.key.trim(),
          maxLength: f.maxLength && Number(f.maxLength) > 0 ? Number(f.maxLength) : undefined,
          options:
            f.type === 'select' && f.options && f.options.length > 0
              ? f.options
                  .map(o => {
                    const val = String(o?.value ?? '').trim();
                    const lbl = String(o?.label ?? val).trim();
                    return val ? { value: val, label: lbl || val } : null;
                  })
                  .filter((o): o is { value: string; label: string } => o !== null)
              : undefined,
          conditional_on:
            f.conditional_on && f.conditional_on.field.trim() && f.conditional_on.values.length > 0
              ? {
                  field: f.conditional_on.field.trim(),
                  values: f.conditional_on.values.map(v => v.trim()).filter(Boolean),
                }
              : undefined,
        }));
      const cleanedDocs = (editingService.required_documents || [])
        .filter(d => d.key && d.key.trim() !== '')
        .map(d => ({
          ...d,
          key: d.key.trim(),
          label: (d.label || d.key).trim(),
          required: Boolean(d.required),
          description: d.description?.trim() || undefined,
          provider_file_param: d.provider_file_param?.trim() || d.key.trim(),
          accepted_formats:
            d.accepted_formats && d.accepted_formats.length > 0
              ? d.accepted_formats.map(x => x.trim().toUpperCase()).filter(Boolean)
              : ['JPG', 'PNG', 'WEBP', 'PDF'],
          max_size_mb: d.max_size_mb && Number(d.max_size_mb) > 0 ? Number(d.max_size_mb) : 5,
        }));
      const derivedRequiredFields = cleanedSchema.filter(f => f.required).map(f => f.key);

      const isManualEdit =
        editingService.fulfilment_mode === 'internal_manual' || editingService.provider_id === 'hambak_manual';
      const servicePayload: Record<string, any> = {
        name: editingService.name,
        description: editingService.description,
        selling_price: Number(editingService.selling_price),
        is_active: editingService.is_active,
        ...(isAdditionalMode ? { is_refundable: editingService.is_refundable !== false } : {}),
        manual_label: editingService.manual_label,
        estimated_turnaround: editingService.estimated_turnaround,
        supported_notes: editingService.supported_notes,
        required_fields: derivedRequiredFields,
        required_documents: cleanedDocs,
        form_schema: cleanedSchema,
      };
      if (isManualEdit) {
        servicePayload.internal_fulfilment_cost = Number(editingService.internal_fulfilment_cost ?? 0);
      } else {
        servicePayload.wholesale_cost = Number(editingService.wholesale_cost ?? 0);
        servicePayload.endpoint = editingService.endpoint;
        servicePayload.provider_id = editingService.provider_id || '2sureverify';
      }
      const res = isAdditionalMode
        ? await api.updateAdminAdditionalServiceConfig(key, servicePayload)
        : await api.updateAdminModificationService(key, servicePayload);
      if (res?.success) {
        setFeedbackMsg(res.message || 'Service configuration & form schema saved.');
        setEditingService(null);
        await loadServices();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update service configuration.');
    } finally {
      setSavingService(false);
    }
  };

  const handleSaveBvnType = async (id: string) => {
    const edit = bvnTypeEdits[id];
    if (!edit) return;
    try {
      setSavingBvnTypeId(id);
      setErrorMsg(null);
      const res = await api.updateAdminModificationBvnType(id, {
        label: edit.label,
        selling_price: Number(edit.selling_price),
        wholesale_cost: Number(edit.wholesale_cost),
        is_active: edit.is_active,
      });
      if (res?.success) {
        setFeedbackMsg(res.message || 'BVN enrollment type updated.');
        await loadBvnTypes(false);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save BVN enrollment type.');
    } finally {
      setSavingBvnTypeId(null);
    }
  };

  const handleCreateBvnType = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = newBvnForm.enrollment_type.trim().toUpperCase();
    const label = newBvnForm.label.trim();
    const wholesale = Number(newBvnForm.wholesale_cost || 0);
    const selling = Number(newBvnForm.selling_price || 0);
    if (!code || !label) {
      setErrorMsg('Enrollment type code and customer label are required.');
      return;
    }
    if (selling <= 0) {
      setErrorMsg('Customer selling price must be greater than ₦0.');
      return;
    }
    if (selling < wholesale) {
      setErrorMsg('Customer selling price cannot be lower than wholesale cost.');
      return;
    }
    try {
      setSavingNewBvnType(true);
      setErrorMsg(null);
      const res = await api.createAdminModificationBvnType({
        enrollment_type: code,
        label,
        wholesale_cost: wholesale,
        selling_price: selling,
        is_active: newBvnForm.is_active,
      });
      if (res?.success) {
        setFeedbackMsg(res.message || `BVN type "${code}" created.`);
        setCreatingBvnType(false);
        setNewBvnForm({
          enrollment_type: '',
          label: '',
          wholesale_cost: 0,
          selling_price: 0,
          is_active: true,
        });
        await loadBvnTypes(false);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to create BVN enrollment type.');
    } finally {
      setSavingNewBvnType(false);
    }
  };

  const displayedServices: EditableCatalogService[] = isAdditionalMode
    ? additionalServices
    : serviceCatFilter === 'NIN'
    ? ninServices
    : serviceCatFilter === 'BVN'
    ? bvnServices
    : [...ninServices, ...bvnServices];

  const isSelectedDestructiveStatus =
    (updateStatusVal === 'failed' || updateStatusVal === 'rejected') &&
    selectedRequest &&
    !selectedRequest.refund_reference &&
    selectedRequest.status !== 'refunded';

  return (
    <div className="space-y-6 font-sans text-xs">
      {/* Header & Top Action */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-emerald-400">
            {isAdditionalMode ? 'Phase 4 · Verified Async & Clearance Operations' : 'Stage 3 · Sovereign Manual Operations'}
          </div>
          <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">
            {isAdditionalMode
              ? 'Clearance, Validation & Additional Services'
              : 'NIN & BVN Modifications Management'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            {isAdditionalMode
              ? 'Manage IPE Clearance, NIN Validation, Self-MOD Clearance, Personalisation, NPC Attestation, and NIN Delinking queues, staff assignment, document checklists, and unverified service guardrails.'
              : 'Manage strictly separated NIN and BVN modification queues, inspect uploaded documents, poll live upstream statuses, audit margins, and configure service turnaround rules.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={handleSyncLiveCatalog}
            disabled={syncingCatalog}
            className="px-4 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 whitespace-nowrap shrink-0 shadow-sm transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingCatalog ? 'animate-spin' : ''}`} />
            <span>{syncingCatalog ? 'Syncing Catalog...' : 'Sync Live Provider Catalog'}</span>
          </button>
        </div>
      </div>

      {/* Feedback / Error Alerts */}
      {feedbackMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
          <button type="button" onClick={() => setFeedbackMsg(null)} className="text-[11px] font-semibold hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-[11px] font-semibold hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Executive KPI Strip */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
            <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
              Total Requests
            </span>
            <span className="text-lg font-extrabold font-mono text-slate-900 dark:text-white tabular-nums mt-0.5 block">
              {stats.total_all ?? (stats as any).total ?? 0}
            </span>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              {isAdditionalMode
                ? `${additionalServices.filter(s => s.is_active).length} active services`
                : `${(stats as ModificationAdminStats).nin_count ?? 0} NIN · ${(stats as ModificationAdminStats).bvn_count ?? 0} BVN`}
            </span>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
            <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
              Pending / Processing
            </span>
            <span className="text-lg font-extrabold font-mono text-amber-600 dark:text-amber-400 tabular-nums mt-0.5 block">
              {Number(stats.pending_count ?? (stats as any).pending ?? 0) +
                Number(stats.processing_count ?? (stats as any).processing ?? 0)}
            </span>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              {stats.query_count ?? (stats as any).query ?? 0} queries
            </span>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
            <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
              Completed
            </span>
            <span className="text-lg font-extrabold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5 block">
              {stats.completed_count ?? (stats as any).completed ?? 0}
            </span>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              {stats.refunded_count ?? (stats as any).refunded ?? 0} refunded
            </span>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
            <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
              Customer Revenue
            </span>
            <span className="text-base font-extrabold font-mono text-slate-900 dark:text-white tabular-nums mt-0.5 block">
              ₦{Number(stats.total_revenue || 0).toLocaleString('en-NG')}
            </span>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
            <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
              Provider Wholesale Cost
            </span>
            <span className="text-base font-extrabold font-mono text-slate-600 dark:text-slate-300 tabular-nums mt-0.5 block">
              ₦{Number(stats.total_provider_cost || 0).toLocaleString('en-NG')}
            </span>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
            <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
              HAMBAK Net Margin
            </span>
            <span className="text-base font-extrabold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5 block">
              +₦{Number(stats.total_margin || 0).toLocaleString('en-NG')}
            </span>
          </div>
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(isAdditionalMode
          ? [
              { id: 'all_requests', label: 'Service Requests Queue', icon: FileText },
              { id: 'services_config', label: 'Services, Pricing & Unverified Policy', icon: Settings },
            ]
          : [
              { id: 'nin_requests', label: 'NIN Modification Requests', icon: ShieldCheck },
              { id: 'bvn_requests', label: 'BVN Modification Requests', icon: Layers },
              { id: 'all_requests', label: 'All Requests', icon: FileText },
              { id: 'services_config', label: 'Service & Pricing Config', icon: Settings },
              { id: 'bvn_types', label: 'BVN Enrollment Types', icon: DollarSign },
            ]
        ).map(t => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id as AdminModTab);
                setPage(1);
              }}
              className={`px-3.5 py-2.5 rounded-xl font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition ${
                active
                  ? 'bg-blue-700 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. REQUEST QUEUES (NIN / BVN / ALL) */}
      {(activeTab === 'nin_requests' || activeTab === 'bvn_requests' || activeTab === 'all_requests') && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
          {/* Filter Bar */}
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-1 flex-wrap">
                <div className="relative flex-1 min-w-[200px] max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        setPage(1);
                        loadRequests();
                      }
                    }}
                    placeholder="Search request #, customer name, email, or reference..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <select
                  value={serviceKeyFilter}
                  onChange={e => {
                    setServiceKeyFilter(e.target.value);
                    setPage(1);
                  }}
                  className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                >
                  <option value="all">
                    {isAdditionalMode ? 'All Clearance & Additional Services' : 'All Modification Services'}
                  </option>
                  {(isAdditionalMode ? additionalServices : [...ninServices, ...bvnServices]).map(srv => (
                    <option key={srv.service_key || srv.key} value={srv.service_key || srv.key}>
                      {srv.name}
                    </option>
                  ))}
                </select>
                <select
                  value={providerIdFilter}
                  onChange={e => {
                    setProviderIdFilter(e.target.value);
                    setPage(1);
                  }}
                  className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                >
                  <option value="all">All Providers</option>
                  <option value="2sureverify">2SureVerify</option>
                  <option value="thegreendome">TheGreenDome</option>
                  {!isAdditionalMode && <option value="veripine">Veripine</option>}
                  <option value="hambak_manual">HAMBAK MANUAL</option>
                </select>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={e => setDateFrom(e.target.value)}
                  title="From date"
                  className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                />
                <input
                  type="date"
                  value={dateTo}
                  onChange={e => setDateTo(e.target.value)}
                  title="To date"
                  className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    setPage(1);
                    loadRequests();
                  }}
                  className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-white font-semibold"
                >
                  Apply
                </button>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'pending', label: 'Pending' },
                  { id: 'under_review', label: 'Under Review' },
                  { id: 'assigned', label: 'Assigned' },
                  { id: 'processing', label: 'Processing' },
                  { id: 'query_required', label: 'Query Required' },
                  { id: 'completed', label: 'Completed' },
                  { id: 'refunded', label: 'Refunded' },
                ].map(st => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      setStatusFilter(st.id);
                      setPage(1);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap transition ${
                      statusFilter === st.id
                        ? 'bg-blue-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={loadRequests}
                  className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
                  title="Refresh queue"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingRequests ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-3 px-4">Request &amp; Service</th>
                  <th className="py-3 px-3">Customer</th>
                  <th className="py-3 px-3">Domain &amp; Masked ID</th>
                  <th className="py-3 px-3 text-right">Customer / Cost / Margin</th>
                  <th className="py-3 px-3">Status &amp; Turnaround</th>
                  <th className="py-3 px-3">Submitted</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {loadingRequests && requests.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-500">
                      <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                      Loading modification requests...
                    </td>
                  </tr>
                ) : requests.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-500 dark:text-slate-400">
                      No {activeTab === 'nin_requests' ? 'NIN' : activeTab === 'bvn_requests' ? 'BVN' : ''} modification requests match this filter.
                    </td>
                  </tr>
                ) : (
                  requests.map(req => {
                    const st = getModificationStatusStyle(req.status);
                    return (
                      <tr key={req.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                        <td className="py-3.5 px-4">
                          <div className="font-mono font-bold text-slate-900 dark:text-white">
                            {req.request_number}
                          </div>
                          <div className="text-slate-700 dark:text-slate-300 font-semibold mt-0.5">
                            {req.service_name}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                            Pay: {req.payment_reference}
                          </div>
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {req.customer_name || 'Customer'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {req.customer_email || ''}
                          </div>
                        </td>
                        <td className="py-3.5 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                              req.identity_type === 'BVN'
                                ? 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                                : 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                            }`}
                          >
                            {req.identity_type}
                          </span>
                          <div className="font-mono text-slate-700 dark:text-slate-300 mt-1">
                            {req.masked_identifier}
                          </div>
                          {req.enrollment_type && (
                            <div className="text-[10px] text-slate-500">{req.enrollment_type}</div>
                          )}
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums">
                          <div className="font-bold text-slate-900 dark:text-white">
                            ₦{Number(req.customer_price).toLocaleString('en-NG')}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            Cost: ₦{Number(req.provider_cost || 0).toLocaleString('en-NG')}
                          </div>
                          <div
                            className={`text-[10px] font-bold ${
                              Number(req.profit || 0) >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-500'
                            }`}
                          >
                            Margin: +₦{Number(req.profit || 0).toLocaleString('en-NG')}
                          </div>
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${st.classes}`}>
                              {st.label}
                            </span>
                            <ResultAvailabilityBadge state={req.result_availability_state} />
                          </div>
                          {req.assigned_staff_name && (
                            <div className="text-[10px] text-cyan-700 dark:text-cyan-300 font-semibold mt-0.5">
                              Staff: {req.assigned_staff_name}
                            </div>
                          )}
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                            {req.estimated_completion_text}
                          </div>
                          {req.refund_reference && (
                            <div className="text-[10px] font-mono text-purple-600 dark:text-purple-300 mt-0.5">
                              {req.refund_reference}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 text-[11px]">
                          {new Date(req.created_at).toLocaleString('en-NG')}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleOpenDetail(req)}
                            className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Inspect</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  className="px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage(p => p + 1)}
                  className="px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. SERVICE & PRICING CONFIGURATION TAB */}
      {activeTab === 'services_config' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {isAdditionalMode
                  ? 'Clearance, Validation & Additional Services Pricing & Policy'
                  : 'Modification Services Pricing, Turnaround & Endpoints'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAdditionalMode
                  ? 'Configure customer selling prices, wholesale tariffs, refundability policy, turnaround SLAs, and review services blocked as Not Yet Supported.'
                  : 'Configure customer selling prices, private wholesale tariffs, manual processing labels, and turnaround SLAs across all NIN & BVN modification services.'}
              </p>
            </div>
            {!isAdditionalMode && (
              <div className="flex items-center gap-1.5">
                {(['ALL', 'NIN', 'BVN'] as const).map(f => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setServiceCatFilter(f)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition ${
                      serviceCatFilter === f
                        ? 'bg-blue-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {f === 'ALL'
                      ? `All (${ninServices.length + bvnServices.length})`
                      : f === 'NIN'
                      ? `NIN Mod (${ninServices.length})`
                      : `BVN Mod (${bvnServices.length})`}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-3 px-4">Service, Provider &amp; Endpoint</th>
                  <th className="py-3 px-3">Domain</th>
                  <th className="py-3 px-3 text-right">Fulfilment Cost</th>
                  <th className="py-3 px-3 text-right">Customer Price</th>
                  <th className="py-3 px-3 text-right">Net Margin</th>
                  <th className="py-3 px-3">Turnaround &amp; Label</th>
                  <th className="py-3 px-3 text-center">Status</th>
                  <th className="py-3 px-4 text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {loadingServices ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">
                      <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                      Loading modification service catalog...
                    </td>
                  </tr>
                ) : (
                  displayedServices.map(srv => {
                    const isManualSrv = srv.fulfilment_mode === 'internal_manual' || srv.provider_id === 'hambak_manual';
                    const provLabel = isManualSrv
                      ? 'HAMBAK MANUAL'
                      : srv.provider_id === 'thegreendome'
                      ? 'TheGreenDome'
                      : srv.provider_id === 'veripine'
                      ? 'Veripine'
                      : '2SureVerify';
                    const effectiveCost = isManualSrv
                      ? Number(srv.internal_fulfilment_cost ?? 0)
                      : Number(srv.wholesale_cost || 0);
                    return (
                    <tr key={srv.key || srv.service_key} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 dark:text-white">{srv.name}</span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              isManualSrv
                                ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30'
                                : srv.provider_id === 'thegreendome'
                                ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30'
                                : 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30'
                            }`}
                          >
                            {provLabel}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                          {srv.service_key || srv.key} &middot; {isManualSrv ? 'internal://hambak-manual' : srv.endpoint}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {(srv.form_schema || []).length} fields &middot; {(srv.required_documents || []).length} docs
                          {srv.provider_schema_verified === false && (
                            <span className="ml-1.5 text-amber-600 dark:text-amber-400 font-medium">
                              &middot; Verify provider schema
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                            srv.identity_type === 'BVN'
                              ? 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                              : 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                          }`}
                        >
                          {srv.identity_type} Modification
                        </span>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                        ₦{effectiveCost.toLocaleString('en-NG')}
                        {isManualSrv && (
                          <div className="text-[10px] text-amber-600 dark:text-amber-400">Internal Cost</div>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                        ₦{Number(srv.selling_price || 0).toLocaleString('en-NG')}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums">
                        <span
                          className={`font-bold ${
                            Number(srv.profit || 0) >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-500'
                          }`}
                        >
                          +₦{Number(srv.profit || 0).toLocaleString('en-NG')}
                        </span>
                        <div className="text-[10px] text-slate-500">({srv.margin_percent ?? 0}%)</div>
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="text-slate-900 dark:text-white font-semibold">
                          {srv.manual_label || 'Manual Processing'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {srv.estimated_turnaround}
                        </div>
                        {isAdditionalMode && (
                          <span
                            className={`inline-block mt-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              (srv as AdditionalServiceCatalogItem).is_refundable === false
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {(srv as AdditionalServiceCatalogItem).is_refundable === false
                              ? 'Non-Refundable'
                              : 'Refundable'}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            srv.is_active
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                              : 'bg-rose-500/10 text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {srv.is_active ? 'Active' : 'Paused'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => openEditServiceModal(srv)}
                          className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-white text-[11px] font-semibold inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                      </td>
                    </tr>
                  );
                  })
                )}
              </tbody>
            </table>
          </div>

          {isAdditionalMode && unverifiedServices.length > 0 && (
            <div className="p-5 border-t border-slate-200 dark:border-slate-800 bg-amber-50/60 dark:bg-amber-950/20 space-y-3">
              <div className="flex items-start gap-2.5">
                <Ban className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                    Services Not Yet Supported (Hard-Disabled by Policy)
                  </h4>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                    These services lack verified provider submission endpoints and remain non-purchasable on customer portals.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {unverifiedServices.map(u => (
                  <div
                    key={u.service_key}
                    className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-500/30 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">{u.name}</span>
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                        {u.label || 'Not Yet Supported'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      {u.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. BVN ENROLLMENT TYPES TAB */}
      {activeTab === 'bvn_types' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                BVN Modification Enrollment Types &amp; Bank Pricing
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Set individual customer selling prices and review private wholesale costs synced from 2SureVerify /bvn_modification_banks.php.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setCreatingBvnType(true)}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add BVN Type</span>
              </button>
              <button
                type="button"
                onClick={() => loadBvnTypes(true)}
                disabled={loadingBvnTypes}
                className="px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingBvnTypes ? 'animate-spin' : ''}`} />
                <span>Fetch Live Bank Types</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-3 px-4">Enrollment Type Code</th>
                  <th className="py-3 px-3">Customer Display Label</th>
                  <th className="py-3 px-3 text-right">Wholesale Cost (₦)</th>
                  <th className="py-3 px-3 text-right">Customer Price (₦)</th>
                  <th className="py-3 px-3 text-right">Margin</th>
                  <th className="py-3 px-3 text-center">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {bvnTypes.map(bt => {
                  const edit = bvnTypeEdits[bt.id] || {
                    label: bt.label,
                    selling_price: bt.selling_price,
                    wholesale_cost: bt.wholesale_cost || 0,
                    is_active: bt.is_active,
                  };
                  const margin = Number(edit.selling_price) - Number(edit.wholesale_cost);
                  return (
                    <tr key={bt.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-mono font-bold text-slate-800 dark:text-slate-200">
                        {bt.enrollment_type}
                      </td>
                      <td className="py-3 px-3">
                        <input
                          type="text"
                          value={edit.label}
                          onChange={e =>
                            setBvnTypeEdits(prev => ({
                              ...prev,
                              [bt.id]: { ...edit, label: e.target.value },
                            }))
                          }
                          className="w-full min-w-[180px] px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="py-3 px-3 text-right">
                        <input
                          type="number"
                          min={0}
                          value={edit.wholesale_cost}
                          onChange={e =>
                            setBvnTypeEdits(prev => ({
                              ...prev,
                              [bt.id]: { ...edit, wholesale_cost: Number(e.target.value) },
                            }))
                          }
                          className="w-28 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-right font-mono text-xs text-slate-700 dark:text-slate-300"
                        />
                      </td>
                      <td className="py-3 px-3 text-right">
                        <input
                          type="number"
                          min={0}
                          value={edit.selling_price}
                          onChange={e =>
                            setBvnTypeEdits(prev => ({
                              ...prev,
                              [bt.id]: { ...edit, selling_price: Number(e.target.value) },
                            }))
                          }
                          className="w-28 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-right font-mono font-bold text-xs text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-bold">
                        <span className={margin >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}>
                          +₦{margin.toLocaleString('en-NG')}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center">
                        <button
                          type="button"
                          onClick={() =>
                            setBvnTypeEdits(prev => ({
                              ...prev,
                              [bt.id]: { ...edit, is_active: !edit.is_active },
                            }))
                          }
                          className={`px-2.5 py-1 rounded text-[10px] font-bold ${
                            edit.is_active
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                              : 'bg-rose-500/10 text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {edit.is_active ? 'Active' : 'Disabled'}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleSaveBvnType(bt.id)}
                          disabled={savingBvnTypeId === bt.id}
                          className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          {savingBvnTypeId === bt.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Save className="w-3 h-3" />
                          )}
                          <span>Save</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* REQUEST DETAIL & ACTION MODAL */}
      {selectedRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl my-8">
            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono font-extrabold text-sm text-slate-900 dark:text-white">
                    {selectedRequest.request_number}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                      getModificationStatusStyle(selectedRequest.status).classes
                    }`}
                  >
                    {getModificationStatusStyle(selectedRequest.status).label}
                  </span>
                  <ResultAvailabilityBadge state={selectedRequest.result_availability_state} />
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedRequest.service_name} &middot; {selectedRequest.customer_name} ({selectedRequest.customer_email})
                </p>
              </div>
              <div className="flex items-center gap-2">
                {selectedRequest.fulfilment_mode === 'internal_manual' ||
                selectedRequest.provider_id === 'hambak_manual' ? (
                  <span className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-bold">
                    HAMBAK MANUAL Desk
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handlePollAdminRequest(selectedRequest.id)}
                    disabled={pollingId === selectedRequest.id}
                    className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${pollingId === selectedRequest.id ? 'animate-spin' : ''}`} />
                    <span>
                      {selectedRequest.provider_id === 'thegreendome'
                        ? 'Poll TheGreenDome'
                        : selectedRequest.provider_id === 'veripine'
                        ? 'Poll Veripine'
                        : 'Poll 2SureVerify'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedRequest(null)}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">
              {loadingDetail && (
                <div className="flex items-center gap-2 text-xs text-blue-600 dark:text-emerald-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Refreshing full audit detail...</span>
                </div>
              )}

              {/* Financial & Audit Breakdown */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] uppercase text-slate-500 block">Customer Price</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    ₦{Number(selectedRequest.customer_price).toLocaleString('en-NG')}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] uppercase text-slate-500 block">Provider Wholesale</span>
                  <span className="font-mono font-bold text-slate-700 dark:text-slate-300">
                    ₦{Number(selectedRequest.provider_cost || 0).toLocaleString('en-NG')}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] uppercase text-slate-500 block">HAMBAK Margin</span>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    +₦{Number(selectedRequest.profit || 0).toLocaleString('en-NG')}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] uppercase text-slate-500 block">Provider Ref / Txn ID</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white break-all block">
                    {selectedRequest.provider_reference || 'N/A'}
                  </span>
                  {selectedRequest.provider_transaction_id && (
                    <span className="font-mono text-[10px] text-slate-500 break-all block mt-0.5">
                      Txn: {selectedRequest.provider_transaction_id}
                    </span>
                  )}
                </div>
              </div>

              {(selectedRequest.is_refundable === false || selectedRequest.provider_refunded) && (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {selectedRequest.is_refundable === false && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300 font-semibold">
                      Non-Refundable Service Policy Once Submitted Upstream
                    </span>
                  )}
                  {selectedRequest.provider_refunded && (
                    <span className="px-2.5 py-1 rounded-lg bg-purple-500/15 border border-purple-500/30 text-purple-800 dark:text-purple-300 font-mono font-semibold">
                      Provider Refunded: ₦{Number(selectedRequest.provider_refunded_amount || 0).toLocaleString('en-NG')}
                    </span>
                  )}
                </div>
              )}

              {/* Staff Assignment Control */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-cyan-600" />
                    <span>Staff Assignment</span>
                  </h4>
                  {selectedRequest.assigned_staff_name && (
                    <span className="px-2.5 py-0.5 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-cyan-700 dark:text-cyan-300 text-[11px] font-semibold">
                      Currently Assigned: {selectedRequest.assigned_staff_name}
                    </span>
                  )}
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <select
                    value={assignStaffId}
                    onChange={e => setAssignStaffId(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">Select staff / admin assignee...</option>
                    {staffList.map(st => (
                      <option key={st.id} value={st.id}>
                        {st.full_name} ({st.role}) — {st.email}
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={assignSetStatus}
                      onChange={e => setAssignSetStatus(e.target.checked)}
                    />
                    <span>Set status Assigned</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleAssignStaff}
                    disabled={assigningStaff || !assignStaffId}
                    className="px-3.5 py-2 rounded-xl bg-cyan-700 hover:bg-cyan-600 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 shrink-0"
                  >
                    {assigningStaff ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}
                    <span>Assign</span>
                  </button>
                </div>
              </div>

              {selectedRequest.refund_reference && (
                <div className="p-3.5 rounded-xl bg-purple-500/10 border border-purple-500/25 text-xs text-purple-800 dark:text-purple-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Single Atomic Wallet Refund Completed &middot; Ref:{' '}
                    <strong className="font-mono">{selectedRequest.refund_reference}</strong>
                  </span>
                </div>
              )}

              {/* Submitted Form Fields */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Submitted Modification Details
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {Object.entries(selectedRequest.submitted_fields || {}).map(([k, v]) => (
                    <div
                      key={k}
                      className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    >
                      <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
                        {k.replace(/_/g, ' ')}
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white break-words">
                        {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Supporting Documents & Per-Document Verification Checklist */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <ClipboardCheck className="w-3.5 h-3.5 text-blue-600" />
                    <span>Uploaded Supporting Documents &amp; Verification Checklist</span>
                  </h4>
                  {(selectedRequest.supporting_documents || []).length > 0 && (
                    <button
                      type="button"
                      onClick={handleSaveChecklist}
                      disabled={savingChecklist}
                      className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white text-[11px] font-bold inline-flex items-center gap-1.5"
                    >
                      {savingChecklist ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                      <span>Save Checklist</span>
                    </button>
                  )}
                </div>
                {(selectedRequest.supporting_documents || []).length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No files uploaded with this request.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectedRequest.supporting_documents.map(doc => {
                      const entry = checklistDraft[doc.doc_key] || { status: 'pending', note: '' };
                      const badge = getChecklistStatusBadge(entry.status);
                      return (
                        <div
                          key={doc.id}
                          className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-emerald-400 shrink-0" />
                              <span className="font-semibold text-slate-900 dark:text-white truncate">
                                {doc.original_name || doc.file_name || doc.doc_key}
                              </span>
                              <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${badge.className}`}>
                                {badge.label}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleOpenDocumentPreview(doc)}
                              disabled={loadingDocId === doc.id}
                              className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 shrink-0"
                            >
                              {loadingDocId === doc.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Eye className="w-3 h-3" />
                              )}
                              <span>Inspect File</span>
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <select
                              value={entry.status}
                              onChange={e =>
                                setChecklistDraft(prev => ({
                                  ...prev,
                                  [doc.doc_key]: { ...entry, status: e.target.value },
                                }))
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-900 dark:text-white"
                            >
                              <option value="pending">Pending Review</option>
                              <option value="verified">Verified</option>
                              <option value="needs_reupload">Needs Re-upload</option>
                              <option value="rejected">Rejected</option>
                            </select>
                            <input
                              type="text"
                              value={entry.note}
                              onChange={e =>
                                setChecklistDraft(prev => ({
                                  ...prev,
                                  [doc.doc_key]: { ...entry, note: e.target.value },
                                }))
                              }
                              placeholder="Reviewer note for this document..."
                              className="sm:col-span-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-900 dark:text-white"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Additional Info History & Explicit Clarification Review Controls */}
              {Array.isArray(selectedRequest.additional_info_history) &&
                selectedRequest.additional_info_history.length > 0 && (
                  <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-500/30 space-y-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <MessageSquare className="w-3.5 h-3.5 text-amber-600" />
                        <span>Customer Clarification History &amp; Admin Review</span>
                      </h4>
                      {selectedRequest.query_review_status && (
                        <span className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 font-mono text-[10px] font-bold">
                          {selectedRequest.query_review_status}
                        </span>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      {selectedRequest.additional_info_history.map((entry, idx) => (
                        <div
                          key={`${entry.submitted_at}_${idx}`}
                          className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-200/70 dark:border-slate-800 text-slate-700 dark:text-slate-300 space-y-1"
                        >
                          <div className="flex items-center justify-between text-[10px] text-slate-500">
                            <span>{entry.submitted_at ? new Date(entry.submitted_at).toLocaleString('en-NG') : 'Submitted'}</span>
                            <span className="font-semibold text-blue-700 dark:text-blue-300">
                              {entry.review_status || entry.review_state || 'submitted_for_admin_review'}
                            </span>
                          </div>
                          {entry.note && <p>{entry.note}</p>}
                          {entry.admin_feedback && (
                            <p className="text-[11px] text-amber-700 dark:text-amber-300">
                              Admin Feedback: {entry.admin_feedback}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-slate-800 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={reviewRemarksVal}
                          onChange={e => setReviewRemarksVal(e.target.value)}
                          placeholder="Review remarks / instructions (required for Request More)..."
                          className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                        />
                        <select
                          value={reviewNextStatus}
                          onChange={e => setReviewNextStatus(e.target.value as any)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                        >
                          <option value="processing">Resume as Processing</option>
                          <option value="under_review">Resume as Under Review</option>
                          <option value="assigned">Resume as Assigned</option>
                        </select>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleReviewCustomerInfo('approve')}
                          disabled={reviewingInfo}
                          className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-[11px] font-bold"
                        >
                          Approve &amp; Resume
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReviewCustomerInfo('request_more')}
                          disabled={reviewingInfo}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-[11px] font-bold"
                        >
                          Request More Corrections
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReviewCustomerInfo('reject')}
                          disabled={reviewingInfo}
                          className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-600 disabled:opacity-50 text-white text-[11px] font-bold"
                        >
                          Reject Clarification
                        </button>
                      </div>
                    </div>
                  </div>
                )}

              {/* Chronological Status History Timeline */}
              {Array.isArray(selectedRequest.status_history) && selectedRequest.status_history.length > 0 && (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                  <h4 className="font-bold text-slate-900 dark:text-white">
                    Audit &amp; Status History Timeline
                  </h4>
                  <div className="space-y-1.5">
                    {selectedRequest.status_history.map(item => (
                      <div
                        key={item.id}
                        className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {item.previous_status && (
                              <>
                                <span className="font-mono text-[10px] text-slate-500 uppercase">
                                  {item.previous_status}
                                </span>
                                <span className="text-slate-400">&rarr;</span>
                              </>
                            )}
                            <span className="font-mono text-[10px] font-bold text-slate-900 dark:text-white uppercase">
                              {item.new_status}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300">
                              {item.actor_type}
                            </span>
                            {item.is_customer_visible === false && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[10px] font-semibold">
                                Internal
                              </span>
                            )}
                          </div>
                          {item.remarks && (
                            <p className="text-slate-700 dark:text-slate-300 text-[11px]">{item.remarks}</p>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-slate-500 shrink-0">
                          {new Date(item.created_at).toLocaleString('en-NG')}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Phase 2: Official Result Retrieval, Tracking ID & Manual Admin PDF Upload */}
              <div className="p-4 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-500/30 space-y-3 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-slate-900 dark:text-white">
                      Official Provider Result &amp; Document Delivery
                    </h4>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Status: <span className="font-mono font-semibold">{selectedRequest.result_retrieval_status || 'not_fetched'}</span>
                      {selectedRequest.provider_tracking_id ? ` · Tracking ID: ${selectedRequest.provider_tracking_id}` : ''}
                    </p>
                  </div>
                  {selectedRequest.provider_reference && (
                    <button
                      type="button"
                      onClick={() => handleRetryResultFetch(selectedRequest.id)}
                      disabled={retryingResultId === selectedRequest.id}
                      className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white font-semibold inline-flex items-center gap-1.5 shrink-0 transition"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${retryingResultId === selectedRequest.id ? 'animate-spin' : ''}`} />
                      <span>{retryingResultId === selectedRequest.id ? 'Fetching...' : 'Retry Provider Result Fetch'}</span>
                    </button>
                  )}
                </div>

                {selectedRequest.result_retrieval_error && (
                  <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-[11px]">
                    <strong>Last Retrieval Error:</strong> {selectedRequest.result_retrieval_error}
                  </div>
                )}

                {selectedRequest.service_key === 'ipe_clearance' || selectedRequest.service_key === 'ipe' ? (
                  <IpeClearanceResultCard
                    req={selectedRequest as unknown as import('../../types').AdditionalServiceRequest}
                    isAdmin={true}
                    variant="standalone"
                  />
                ) : isTheGreenDomePersonalizationReport(selectedRequest as unknown as import('../../types').AdditionalServiceRequest) ? (
                  <TheGreenDomePersonalizationCard
                    req={selectedRequest as unknown as import('../../types').AdditionalServiceRequest}
                    isAdmin={true}
                  />
                ) : (
                  selectedRequest.result_details && Object.keys(selectedRequest.result_details).length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {Object.entries(selectedRequest.result_details).map(([k, v]) => (
                        <div key={k} className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                          <span className="text-[10px] uppercase text-slate-500 block">{k.replace(/_/g, ' ')}</span>
                          <span className="font-mono font-semibold text-slate-900 dark:text-white break-words">
                            {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )
                )}

                {selectedRequest.has_result_document && selectedRequest.result_document ? (
                  <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                            selectedRequest.result_document.is_provider_issued
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                              : 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30'
                          }`}
                        >
                          {selectedRequest.result_document.is_provider_issued
                            ? 'Provider-Issued Official Document'
                            : 'Admin-Uploaded Official Document'}
                        </span>
                        <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                          {selectedRequest.result_document.original_name}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleResultDocAction(selectedRequest, 'preview')}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold inline-flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Preview</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResultDocAction(selectedRequest, 'download')}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-semibold inline-flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    No official result document is stored yet for this request.
                  </p>
                )}

                <form
                  onSubmit={handleAdminUploadResultPdf}
                  className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5"
                >
                  <div className="font-bold text-slate-900 dark:text-white">
                    Upload Official Result Document (PDF, JPG, PNG, or WEBP — Admin-Uploaded)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Official Result File (PDF/JPG/PNG/WEBP, Max 15MB)
                      </label>
                      <input
                        type="file"
                        accept={ADMIN_RESULT_ACCEPT}
                        onChange={e => setAdminResultFile(e.target.files?.[0] || null)}
                        className="w-full text-[11px] text-slate-700 dark:text-slate-300 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-blue-600 file:text-white file:font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Tracking ID (Optional)
                      </label>
                      <input
                        type="text"
                        value={adminResultTrackingId}
                        onChange={e => setAdminResultTrackingId(e.target.value)}
                        placeholder="e.g. NIMC/2SURE Tracking ID"
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                  <input
                    type="text"
                    value={adminResultRemarks}
                    onChange={e => setAdminResultRemarks(e.target.value)}
                    placeholder="Optional customer-visible delivery remarks..."
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-4 text-[11px] text-slate-700 dark:text-slate-300">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={adminResultMarkCompleted}
                          onChange={e => setAdminResultMarkCompleted(e.target.checked)}
                        />
                        <span>Mark Completed</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={adminResultNotifyCustomer}
                          onChange={e => setAdminResultNotifyCustomer(e.target.checked)}
                        />
                        <span>Notify Customer</span>
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={uploadingResultPdf || !adminResultFile}
                      className="px-3.5 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1.5"
                    >
                      {uploadingResultPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                      <span>Upload Admin Result PDF</span>
                    </button>
                  </div>
                </form>
              </div>

              {/* Admin Update Form */}
              <form
                onSubmit={handleSaveRequestUpdate}
                className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-4"
              >
                <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                  Administrative Review &amp; Status Update
                </h4>

                {isSelectedDestructiveStatus && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      {selectedRequest.is_refundable === false ? (
                        <>
                          Notice: This service has <strong>Non-Refundable</strong> upstream billing enabled once accepted. Setting status to{' '}
                          <strong>{updateStatusVal.toUpperCase()}</strong> updates the record without issuing a wallet refund when upstream processing has commenced.
                        </>
                      ) : (
                        <>
                          Warning: Setting status to <strong>{updateStatusVal.toUpperCase()}</strong> will automatically issue a single atomic wallet refund (
                          <span className="font-mono">REFUND_{selectedRequest.payment_reference}</span>) to the customer and notify them by email.
                        </>
                      )}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Request Status
                    </label>
                    <select
                      value={updateStatusVal}
                      onChange={e => setUpdateStatusVal(e.target.value)}
                      disabled={selectedRequest.status === 'refunded'}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white disabled:opacity-60"
                    >
                      <option value="pending">Pending Manual Processing</option>
                      <option value="under_review">Under Review</option>
                      <option value="assigned">Assigned to Staff</option>
                      <option value="processing">Processing</option>
                      <option value="query_required">Query / Additional Info Required</option>
                      <option value="completed">Completed</option>
                      <option value="rejected">Rejected</option>
                      <option value="failed">Failed</option>
                      {selectedRequest.status === 'refunded' && (
                        <option value="refunded">Refunded</option>
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Estimated Turnaround Text
                    </label>
                    <input
                      type="text"
                      value={estCompletionVal}
                      onChange={e => setEstCompletionVal(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Requested Corrections / Action Banner (Shown prominently when Query Required)
                  </label>
                  <textarea
                    rows={2}
                    value={requestedCorrectionsVal}
                    onChange={e => setRequestedCorrectionsVal(e.target.value)}
                    placeholder="Specific fields or documents the customer must correct or re-upload..."
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Customer-Visible Remarks / Query Message
                  </label>
                  <textarea
                    rows={2}
                    value={providerRemarksVal}
                    onChange={e => setProviderRemarksVal(e.target.value)}
                    placeholder="Message sent to customer (e.g., query details, completion note, or rejection reason)..."
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Internal Admin Audit Notes (Hidden from customer)
                  </label>
                  <textarea
                    rows={2}
                    value={adminNotesVal}
                    onChange={e => setAdminNotesVal(e.target.value)}
                    placeholder="Internal review comments..."
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedRequest(null)}
                    className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={savingUpdate}
                    className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white font-bold inline-flex items-center gap-1.5"
                  >
                    {savingUpdate ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>Save &amp; Notify Customer</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* EDIT SERVICE SCHEMA & CONFIGURATION MODAL */}
      {editingService && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl my-4">
            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="text-[10px] font-mono uppercase tracking-wider text-blue-700 dark:text-emerald-400">
                  {editingService.identity_type} Modification &middot; {editingService.service_key || editingService.key}
                </div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  Configure Service &amp; Form Schema: {editingService.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingService(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Configurator Sub-Tabs */}
            <div className="px-6 pt-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto shrink-0">
              {[
                { id: 'general', label: 'General & Pricing' },
                { id: 'fields', label: `Form Fields (${(editingService.form_schema || []).length})` },
                { id: 'documents', label: `Supporting Docs (${(editingService.required_documents || []).length})` },
                { id: 'mapping', label: 'API Payload Mapping' },
              ].map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setServiceModalTab(tab.id as any)}
                  className={`px-3.5 py-2 text-xs font-bold border-b-2 whitespace-nowrap transition ${
                    serviceModalTab === tab.id
                      ? 'border-blue-600 text-blue-700 dark:text-emerald-400 dark:border-emerald-400'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleSaveServiceConfig} className="flex-1 flex flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto p-6 space-y-4">
                {serviceModalTab === 'general' && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Service Title
                        </label>
                        <input
                          type="text"
                          required
                          value={editingService.name}
                          onChange={e => setEditingService({ ...editingService, name: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Manual Processing Label
                        </label>
                        <input
                          type="text"
                          value={editingService.manual_label}
                          onChange={e => setEditingService({ ...editingService, manual_label: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                        />
                      </div>
                      {editingService.fulfilment_mode === 'internal_manual' || editingService.provider_id === 'hambak_manual' ? (
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Internal Fulfilment Cost (₦)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={editingService.internal_fulfilment_cost ?? 0}
                            onChange={e =>
                              setEditingService({ ...editingService, internal_fulfilment_cost: Number(e.target.value) })
                            }
                            className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-white"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Wholesale Cost (₦ Private)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={editingService.wholesale_cost ?? 0}
                            onChange={e =>
                              setEditingService({ ...editingService, wholesale_cost: Number(e.target.value) })
                            }
                            className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-white"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Customer Selling Price (₦)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={editingService.selling_price}
                          onChange={e =>
                            setEditingService({ ...editingService, selling_price: Number(e.target.value) })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono font-bold text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Estimated Turnaround Time
                        </label>
                        <input
                          type="text"
                          value={editingService.estimated_turnaround}
                          onChange={e =>
                            setEditingService({ ...editingService, estimated_turnaround: e.target.value })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Assigned Fulfilment Provider
                        </label>
                        {editingService.fulfilment_mode === 'internal_manual' || editingService.provider_id === 'hambak_manual' ? (
                          <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-semibold">
                            HAMBAK MANUAL (Internal Desk — change via Service Routing)
                          </div>
                        ) : (
                          <select
                            value={editingService.provider_id || '2sureverify'}
                            onChange={e => {
                              const nextProv = e.target.value;
                              const sk = String(editingService.service_key || editingService.key || '').toLowerCase();
                              const mapped = providerMappings.find(
                                m =>
                                  String(m.provider_id || '').toLowerCase() === nextProv.toLowerCase() &&
                                  String(m.service_key || '').toLowerCase() === sk
                              );
                              const greenDefaults: Record<string, { endpoint: string; wholesale_cost: number }> = {
                                ipe_clearance: { endpoint: '/ipe/', wholesale_cost: 295 },
                                nin_validation: { endpoint: '/validation/', wholesale_cost: 350 },
                                validation: { endpoint: '/validation/', wholesale_cost: 350 },
                                nin_personalization: { endpoint: '/personalization/', wholesale_cost: 140 },
                                nin_personalization_2: { endpoint: '/personalization/', wholesale_cost: 140 },
                                personalization: { endpoint: '/personalization/', wholesale_cost: 140 },
                                personalization_2: { endpoint: '/personalization/', wholesale_cost: 140 },
                                nin_express_personalization: { endpoint: '/expresspersonalization/', wholesale_cost: 295 },
                                express_personalization: { endpoint: '/expresspersonalization/', wholesale_cost: 295 },
                              };
                              const fallbackTwoSureEndpoint = `/api/v1/${sk}.php`;
                              const nextEndpoint =
                                mapped?.provider_endpoint ||
                                (nextProv === 'thegreendome' ? greenDefaults[sk]?.endpoint : fallbackTwoSureEndpoint) ||
                                editingService.endpoint;
                              const nextCost =
                                mapped && mapped.wholesale_cost >= 0
                                  ? mapped.wholesale_cost
                                  : nextProv === 'thegreendome' && greenDefaults[sk]
                                    ? greenDefaults[sk].wholesale_cost
                                    : editingService.wholesale_cost;
                              setEditingService({
                                ...editingService,
                                provider_id: nextProv,
                                endpoint: nextEndpoint,
                                wholesale_cost: nextCost,
                              });
                            }}
                            className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                          >
                            <option
                              value="2sureverify"
                              disabled={[
                                'nin_express_personalization',
                                'express_personalization',
                                'expresspersonalization',
                              ].includes(String(editingService.service_key || editingService.key || '').toLowerCase())}
                            >
                              2SureVerify
                            </option>
                            <option
                              value="thegreendome"
                              disabled={![
                                'ipe_clearance',
                                'nin_validation',
                                'validation',
                                'nin_personalization',
                                'nin_personalization_2',
                                'personalization',
                                'personalization_2',
                                'nin_express_personalization',
                                'express_personalization',
                                'expresspersonalization',
                              ].includes(String(editingService.service_key || editingService.key || '').toLowerCase())}
                            >
                              TheGreenDome
                            </option>
                          </select>
                        )}
                        {editingService.fulfilment_mode !== 'internal_manual' && editingService.provider_id !== 'hambak_manual' && (
                          <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                            Active documented TheGreenDome &harr; 2SureVerify services fail over pre-acceptance only when failover is enabled in Gateways. Express Personalisation is live-verified on TheGreenDome (₦295.00 wholesale).
                          </p>
                        )}
                      </div>
                      {editingService.fulfilment_mode !== 'internal_manual' && editingService.provider_id !== 'hambak_manual' && (
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Provider API Endpoint
                          </label>
                          <input
                            type="text"
                            value={editingService.endpoint || ''}
                            onChange={e => setEditingService({ ...editingService, endpoint: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-white"
                          />
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Customer Service Description
                      </label>
                      <textarea
                        rows={2}
                        value={editingService.description}
                        onChange={e => setEditingService({ ...editingService, description: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Important Guidance / Notes
                      </label>
                      <textarea
                        rows={2}
                        value={editingService.supported_notes || ''}
                        onChange={e => setEditingService({ ...editingService, supported_notes: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editingService.is_active}
                          onChange={e => setEditingService({ ...editingService, is_active: e.target.checked })}
                          className="rounded text-blue-600"
                        />
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          Service Active &amp; Visible to Customers
                        </span>
                      </label>

                      {isAdditionalMode && (
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editingService.is_refundable !== false}
                            onChange={e => setEditingService({ ...editingService, is_refundable: e.target.checked })}
                            className="rounded text-blue-600"
                          />
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            Refundable to Wallet on Upstream Failure
                          </span>
                        </label>
                      )}
                    </div>
                  </>
                )}

                {serviceModalTab === 'fields' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">
                        Customize customer input fields, validation rules, help text, conditional visibility, and the mapped provider API parameter name for each field.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          const current = editingService.form_schema || [];
                          setEditingService({
                            ...editingService,
                            form_schema: [
                              ...current,
                              {
                                key: `custom_field_${current.length + 1}`,
                                label: 'New Field',
                                type: 'text',
                                required: false,
                                placeholder: '',
                                help_text: '',
                                provider_param: `custom_field_${current.length + 1}`,
                              },
                            ],
                          });
                        }}
                        className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Field</span>
                      </button>
                    </div>

                    <div className="space-y-3">
                      {(editingService.form_schema || []).map((field, idx) => {
                        const schemaList = editingService.form_schema || [];
                        const updateField = (patch: Partial<typeof field>) => {
                          const next = schemaList.map((item, i) => (i === idx ? { ...item, ...patch } : item));
                          setEditingService({ ...editingService, form_schema: next });
                        };
                        const moveField = (dir: -1 | 1) => {
                          const targetIdx = idx + dir;
                          if (targetIdx < 0 || targetIdx >= schemaList.length) return;
                          const next = [...schemaList];
                          const [moved] = next.splice(idx, 1);
                          next.splice(targetIdx, 0, moved);
                          setEditingService({ ...editingService, form_schema: next });
                        };
                        const removeField = () => {
                          setEditingService({
                            ...editingService,
                            form_schema: schemaList.filter((_, i) => i !== idx),
                          });
                        };

                        return (
                          <div
                            key={`${idx}_${field.key}`}
                            className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold text-slate-900 dark:text-white">
                                #{idx + 1} &middot; {field.label || field.key}
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => moveField(-1)}
                                  disabled={idx === 0}
                                  className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-30 text-slate-600 dark:text-slate-300"
                                  title="Move up"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveField(1)}
                                  disabled={idx === schemaList.length - 1}
                                  className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-30 text-slate-600 dark:text-slate-300"
                                  title="Move down"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={removeField}
                                  className="p-1 rounded border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                                  title="Remove field"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Field Key
                                </label>
                                <input
                                  type="text"
                                  value={field.key}
                                  onChange={e => updateField({ key: e.target.value })}
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-900 dark:text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Customer Label
                                </label>
                                <input
                                  type="text"
                                  value={field.label}
                                  onChange={e => updateField({ label: e.target.value })}
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-900 dark:text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Input Type
                                </label>
                                <select
                                  value={field.type}
                                  onChange={e => updateField({ type: e.target.value as any })}
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-900 dark:text-white"
                                >
                                  <option value="text">Text</option>
                                  <option value="tel">Phone / Numeric (tel)</option>
                                  <option value="email">Email</option>
                                  <option value="date">Date</option>
                                  <option value="select">Dropdown (select)</option>
                                  <option value="textarea">Multi-line (textarea)</option>
                                  <option value="password">Secret / Password</option>
                                  <option value="bvn_enrollment_type">BVN Enrollment Type</option>
                                </select>
                              </div>
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Provider API Param
                                </label>
                                <input
                                  type="text"
                                  value={field.provider_param || field.key}
                                  onChange={e => updateField({ provider_param: e.target.value })}
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-indigo-700 dark:text-indigo-300"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Placeholder
                                </label>
                                <input
                                  type="text"
                                  value={field.placeholder || ''}
                                  onChange={e => updateField({ placeholder: e.target.value })}
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-900 dark:text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Help Text
                                </label>
                                <input
                                  type="text"
                                  value={field.help_text || field.helper || ''}
                                  onChange={e => updateField({ help_text: e.target.value })}
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="flex items-center gap-3 pb-1">
                                <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(field.required)}
                                    onChange={e => updateField({ required: e.target.checked })}
                                    className="rounded text-blue-600"
                                  />
                                  <span>Required</span>
                                </label>
                                <div className="flex items-center gap-1">
                                  <span className="text-[10px] text-slate-500">MaxLen</span>
                                  <input
                                    type="number"
                                    min={0}
                                    value={field.maxLength ?? ''}
                                    onChange={e =>
                                      updateField({
                                        maxLength: e.target.value ? Number(e.target.value) : undefined,
                                      })
                                    }
                                    className="w-16 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-900 dark:text-white"
                                  />
                                </div>
                              </div>
                            </div>

                            {field.type === 'select' && (
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Dropdown Options (comma-separated, optional value:Label)
                                </label>
                                <input
                                  type="text"
                                  value={(field.options || [])
                                    .map(o =>
                                      o.label && o.label !== o.value ? `${o.value}:${o.label}` : o.value
                                    )
                                    .join(', ')}
                                  onChange={e =>
                                    updateField({
                                      options: e.target.value.split(',').map(raw => {
                                        const part = raw.trim();
                                        const colonIdx = part.indexOf(':');
                                        if (colonIdx > 0) {
                                          return {
                                            value: part.slice(0, colonIdx).trim(),
                                            label: part.slice(colonIdx + 1).trim(),
                                          };
                                        }
                                        return { value: part, label: part };
                                      }),
                                    })
                                  }
                                  placeholder="Male, Female or dob:Date of Birth"
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-900 dark:text-white"
                                />
                              </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Conditional Field Key (optional)
                                </label>
                                <input
                                  type="text"
                                  value={field.conditional_on?.field || ''}
                                  onChange={e =>
                                    updateField({
                                      conditional_on: e.target.value
                                        ? {
                                            field: e.target.value,
                                            values: field.conditional_on?.values || [],
                                          }
                                        : undefined,
                                    })
                                  }
                                  placeholder="e.g. field_to_modify"
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-900 dark:text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Show When Value Matches (comma-separated)
                                </label>
                                <input
                                  type="text"
                                  value={(field.conditional_on?.values || []).join(', ')}
                                  disabled={!field.conditional_on?.field}
                                  onChange={e =>
                                    updateField({
                                      conditional_on: field.conditional_on?.field
                                        ? {
                                            field: field.conditional_on.field,
                                            values: e.target.value.split(',').map(v => v.trim()),
                                          }
                                        : undefined,
                                    })
                                  }
                                  placeholder="dob, name_and_dob"
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-900 dark:text-white disabled:opacity-50"
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {serviceModalTab === 'documents' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">
                        Configure required and optional supporting documents, accepted file formats, max upload size, and upstream multipart file parameter names.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          const current = editingService.required_documents || [];
                          setEditingService({
                            ...editingService,
                            required_documents: [
                              ...current,
                              {
                                key: `supporting_doc_${current.length + 1}`,
                                label: 'Supporting Document',
                                required: true,
                                description: '',
                                accepted_formats: ['JPG', 'PNG', 'WEBP', 'PDF'],
                                max_size_mb: 5,
                                provider_file_param: `supporting_doc_${current.length + 1}`,
                              },
                            ],
                          });
                        }}
                        className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Document</span>
                      </button>
                    </div>

                    {(editingService.required_documents || []).map((doc, idx) => {
                      const docList = editingService.required_documents || [];
                      const updateDoc = (patch: Partial<typeof doc>) => {
                        setEditingService({
                          ...editingService,
                          required_documents: docList.map((d, i) => (i === idx ? { ...d, ...patch } : d)),
                        });
                      };
                      return (
                        <div
                          key={`${idx}_${doc.key}`}
                          className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-900 dark:text-white">
                              Document #{idx + 1}: {doc.label || doc.key}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setEditingService({
                                  ...editingService,
                                  required_documents: docList.filter((_, i) => i !== idx),
                                })
                              }
                              className="p-1 rounded border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                Document Key
                              </label>
                              <input
                                type="text"
                                value={doc.key}
                                onChange={e => updateDoc({ key: e.target.value })}
                                className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-900 dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                Customer Display Label
                              </label>
                              <input
                                type="text"
                                value={doc.label}
                                onChange={e => updateDoc({ label: e.target.value })}
                                className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-900 dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                Provider File Parameter
                              </label>
                              <input
                                type="text"
                                value={doc.provider_file_param || doc.key}
                                onChange={e => updateDoc({ provider_file_param: e.target.value })}
                                className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-indigo-700 dark:text-indigo-300"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                Instructions / Description
                              </label>
                              <input
                                type="text"
                                value={doc.description || ''}
                                onChange={e => updateDoc({ description: e.target.value })}
                                className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-900 dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                Accepted Formats (comma-separated)
                              </label>
                              <input
                                type="text"
                                value={(doc.accepted_formats || ['JPG', 'PNG', 'WEBP', 'PDF']).join(', ')}
                                onChange={e =>
                                  updateDoc({
                                    accepted_formats: e.target.value.split(',').map(x => x.trim().toUpperCase()),
                                  })
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-900 dark:text-white"
                              />
                            </div>
                            <div className="flex items-center gap-3 pb-1">
                              <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(doc.required)}
                                  onChange={e => updateDoc({ required: e.target.checked })}
                                  className="rounded text-blue-600"
                                />
                                <span>Mandatory</span>
                              </label>
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-slate-500">Max MB</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={25}
                                  value={doc.max_size_mb ?? 5}
                                  onChange={e => updateDoc({ max_size_mb: Number(e.target.value) || 5 })}
                                  className="w-16 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-900 dark:text-white"
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {serviceModalTab === 'mapping' && (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-200 flex items-start gap-2.5 text-[11px] leading-relaxed">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <strong>Provider Parameter &amp; Routing Notice ({editingService.fulfilment_mode === 'internal_manual' || editingService.provider_id === 'hambak_manual' ? 'HAMBAK MANUAL' : editingService.provider_id || '2sureverify'}):</strong>{' '}
                        {editingService.fulfilment_mode === 'internal_manual' || editingService.provider_id === 'hambak_manual'
                          ? 'This service is routed to the HAMBAK Internal Fulfilment Desk (internal_manual). Orders stay strictly in-house without dispatching external provider API payloads.'
                          : editingService.provider_schema_verified
                          ? 'Provider payload parameter mapping verified against upstream OpenAPI specification.'
                          : 'Upstream parameter & multipart file keys can be adjusted in the Form Fields & Supporting Docs tabs without code deployments.'}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <span className="text-[10px] uppercase font-bold text-slate-500 block mb-1">
                          Active Fulfilment Target
                        </span>
                        <span className="font-mono font-bold text-slate-900 dark:text-white break-all">
                          {editingService.fulfilment_mode === 'internal_manual' || editingService.provider_id === 'hambak_manual'
                            ? 'INTERNAL internal://hambak-manual'
                            : editingService.provider_id === 'thegreendome'
                            ? `POST TheGreenDome ${editingService.endpoint}`
                            : `POST ${editingService.provider_id || '2sureverify'} ${editingService.endpoint}`}
                        </span>
                      </div>
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <span className="text-[10px] uppercase font-bold text-slate-500 block mb-1">
                          Auth &amp; Status Polling
                        </span>
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          {editingService.fulfilment_mode === 'internal_manual' || editingService.provider_id === 'hambak_manual'
                            ? 'Internal Staff Queue (No external polling)'
                            : editingService.status_endpoint
                            ? `Poll ${editingService.status_endpoint}`
                            : 'Provider API Key · Upstream Status Polling'}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                      <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                        <Code2 className="w-3.5 h-3.5 text-blue-600 dark:text-emerald-400" />
                        <span className="text-[11px] font-bold text-slate-900 dark:text-white">
                          Field &amp; Document Parameter Dispatch Map
                        </span>
                      </div>
                      <div className="divide-y divide-slate-200 dark:divide-slate-800 text-[11px] font-mono">
                        {(editingService.form_schema || []).map(f => (
                          <div key={f.key} className="px-4 py-2 flex items-center justify-between gap-2">
                            <span className="text-slate-600 dark:text-slate-400">
                              form.{f.key} ({f.type}
                              {f.required ? ', req' : ''})
                            </span>
                            <span className="text-indigo-700 dark:text-indigo-300 font-bold">
                              &rarr; {f.provider_param || f.key}
                            </span>
                          </div>
                        ))}
                        {(editingService.required_documents || []).map(d => (
                          <div key={d.key} className="px-4 py-2 flex items-center justify-between gap-2">
                            <span className="text-slate-600 dark:text-slate-400">
                              file.{d.key} ({d.required ? 'mandatory' : 'optional'})
                            </span>
                            <span className="text-emerald-700 dark:text-emerald-300 font-bold">
                              &rarr; multipart[{d.provider_file_param || d.key}]
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="px-6 py-4 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditingService(null)}
                  className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingService}
                  className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white font-bold inline-flex items-center gap-1.5"
                >
                  {savingService ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>Save Configuration &amp; Schema</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PROTECTED SUPPORTING DOCUMENT PREVIEW MODAL */}
      {docPreview && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900 dark:text-white truncate">{docPreview.name}</span>
              <div className="flex items-center gap-2">
                <a
                  href={docPreview.blobUrl}
                  download={docPreview.name}
                  className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white text-xs font-bold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    URL.revokeObjectURL(docPreview.blobUrl);
                    setDocPreview(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-100 dark:bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-auto">
              {isPdfDocument(docPreview.mimeType, docPreview.name) ? (
                <iframe src={docPreview.blobUrl} title={docPreview.name} className="w-full h-[65vh] rounded-lg bg-white" />
              ) : (
                <img
                  src={docPreview.blobUrl}
                  alt={docPreview.name}
                  className="max-w-full max-h-[65vh] object-contain rounded-lg"
                />
              )}
            </div>
          </div>
        </div>
      )}
      {/* CREATE NEW BVN MODIFICATION TYPE MODAL */}
      {creatingBvnType && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
            <div className="px-5 py-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Add BVN Enrollment / Bank Type
              </h4>
              <button
                type="button"
                onClick={() => setCreatingBvnType(false)}
                className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateBvnType} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Enrollment Type Code *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. ZENITH_BANK"
                  value={newBvnForm.enrollment_type}
                  onChange={e =>
                    setNewBvnForm(prev => ({ ...prev, enrollment_type: e.target.value.toUpperCase() }))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Customer Display Label *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Zenith Bank BVN Modification"
                  value={newBvnForm.label}
                  onChange={e => setNewBvnForm(prev => ({ ...prev, label: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Wholesale Cost (₦)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={50}
                    value={newBvnForm.wholesale_cost}
                    onChange={e =>
                      setNewBvnForm(prev => ({ ...prev, wholesale_cost: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Customer Price (₦) *
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={50}
                    required
                    value={newBvnForm.selling_price}
                    onChange={e =>
                      setNewBvnForm(prev => ({ ...prev, selling_price: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newBvnForm.is_active}
                  onChange={e => setNewBvnForm(prev => ({ ...prev, is_active: e.target.checked }))}
                  className="rounded border-slate-300"
                />
                <span className="text-slate-700 dark:text-slate-300">
                  Active immediately for customer selection
                </span>
              </label>
              <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl p-2.5">
                Note: Keep ACCESS BANK disabled (is_active = 0) unless explicitly verified by live provider policy.
              </p>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCreatingBvnType(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingNewBvnType}
                  className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white font-bold inline-flex items-center gap-1.5"
                >
                  {savingNewBvnType && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Create BVN Type</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
