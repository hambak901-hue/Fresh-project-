import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Ban,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  Eye,
  FileCheck2,
  FileText,
  History,
  Info,
  Loader2,
  Lock,
  MessageSquarePlus,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  StickyNote,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { api } from '../../../lib/api';
import {
  ADMIN_RESULT_ACCEPT,
  getResultTypeLabel,
  validateAdminResultFile,
} from '../../../lib/resultFormat';
import {
  canApproveManualCompletion,
  canViewManualFinancialCosts,
  hasAnyManualPermission,
  hasManualPermission,
  isManualSupervisor,
} from '../../../lib/manualPermissions';
import {
  DocumentChecklistEntry,
  ManualFulfilmentOrder,
  ManualInternalNoteItem,
  ManualNoteCategory,
  StaffAssigneeItem,
  User,
} from '../../../types';
import { ConfirmModalConfig, ManualConfirmModal } from './ManualConfirmModal';
import { ManualDocPreviewModal, PreviewDocRequest } from './ManualDocPreviewModal';
import {
  NOTE_CATEGORY_OPTIONS,
  formatCurrencyNaira,
  formatShortDateTime,
  formatSlaLabel,
  getDomainLabel,
  getNoteCategoryMeta,
  getProtectedDocUrl,
  getStatusBadgeClass,
  getStatusLabel,
  getVerificationBadge,
  isTerminalStatus,
} from './manualUtils';

interface ManualApplicationWorkspaceProps {
  order: ManualFulfilmentOrder;
  loadingDetail: boolean;
  staffMembers: StaffAssigneeItem[];
  currentUser: Pick<User, 'id' | 'role' | 'permissions' | 'full_name' | 'email'> | null;
  onBack?: () => void;
  onRefreshOrder: () => Promise<void>;
  onOrderUpdated: (updated: ManualFulfilmentOrder, feedbackMsg?: string) => void;
}

const SECTION_LINKS = [
  { id: 'sec-a', label: 'A. Customer' },
  { id: 'sec-b', label: 'B. Service' },
  { id: 'sec-c', label: 'C. Form' },
  { id: 'sec-d', label: 'D. Documents' },
  { id: 'sec-e', label: 'E. Doc Review' },
  { id: 'sec-f', label: 'F. Assignment' },
  { id: 'sec-g', label: 'G. Timeline' },
  { id: 'sec-h', label: 'H. Clarification' },
  { id: 'sec-i', label: 'I. Notes' },
  { id: 'sec-j', label: 'J. Result Upload' },
  { id: 'sec-k', label: 'K. Verification' },
  { id: 'sec-l', label: 'L. Approval' },
  { id: 'sec-m', label: 'M. History' },
];

const SENSITIVE_KEY_PATTERN = /(secret|token|password|api_key|private_key|credential|auth_header)/i;

function sanitizeSnapshotEntries(snapshot?: Record<string, any> | null): Array<[string, string]> {
  if (!snapshot || typeof snapshot !== 'object') return [];
  return Object.entries(snapshot)
    .filter(([k]) => !SENSITIVE_KEY_PATTERN.test(k))
    .map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v ?? '—')]);
}

function formatFieldLabel(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, c => c.toUpperCase());
}

export function ManualApplicationWorkspace({
  order,
  loadingDetail,
  staffMembers,
  currentUser,
  onBack,
  onRefreshOrder,
  onOrderUpdated,
}: ManualApplicationWorkspaceProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [previewDoc, setPreviewDoc] = useState<PreviewDocRequest | null>(null);
  const [confirmState, setConfirmState] = useState<{
    config: ConfirmModalConfig;
    handler: (data: { inputValue: string; checkboxValue: boolean }) => Promise<void>;
  } | null>(null);

  // E. Document checklist local draft
  const [checklistDraft, setChecklistDraft] = useState<Record<string, DocumentChecklistEntry>>({});

  // F. Assignment draft
  const [assignStaffId, setAssignStaffId] = useState('');
  const [assignReason, setAssignReason] = useState('');

  // G. Processing & remarks draft
  const [providerRemarks, setProviderRemarks] = useState('');
  const [adminNotes, setAdminNotes] = useState('');

  // H. Clarification request builder
  const [clarTitle, setClarTitle] = useState('Additional Information Required');
  const [clarExplanation, setClarExplanation] = useState('');
  const [clarRequiredInfo, setClarRequiredInfo] = useState<string[]>([]);
  const [clarInfoInput, setClarInfoInput] = useState('');
  const [clarDocReqs, setClarDocReqs] = useState<Array<{ key: string; label: string; required: boolean }>>([]);
  const [clarDocLabelInput, setClarDocLabelInput] = useState('');
  const [clarDeadline, setClarDeadline] = useState('');
  const [clarReviewRemarks, setClarReviewRemarks] = useState('');

  // I. Internal notes
  const [notesList, setNotesList] = useState<ManualInternalNoteItem[]>([]);
  const [noteCategory, setNoteCategory] = useState<ManualNoteCategory>('general');
  const [noteContent, setNoteContent] = useState('');

  // J. Result upload
  const [resultFile, setResultFile] = useState<File | null>(null);
  const [trackingId, setTrackingId] = useState('');
  const [resultRemarks, setResultRemarks] = useState('');

  // K. Result verification
  const [verificationNotes, setVerificationNotes] = useState('');

  // L. Completion approval
  const [completionNote, setCompletionNote] = useState('');

  // Sync local drafts whenever active order switches or refreshes
  useEffect(() => {
    const baseChecklist: Record<string, DocumentChecklistEntry> = {};
    for (const doc of order.supporting_documents || []) {
      const k = doc.doc_key || doc.id;
      const existing = order.document_review_checklist?.[k];
      baseChecklist[k] = {
        status: existing?.status || 'pending',
        note: existing?.note || '',
        reviewed_by: existing?.reviewed_by,
        reviewed_at: existing?.reviewed_at,
      };
    }
    // Preserve any extra keys from saved checklist
    for (const [k, v] of Object.entries(order.document_review_checklist || {})) {
      if (!baseChecklist[k]) {
        baseChecklist[k] = { ...v };
      }
    }
    setChecklistDraft(baseChecklist);
    setAssignStaffId(order.assigned_to || '');
    setAssignReason('');
    setProviderRemarks(order.provider_remarks || '');
    setAdminNotes(order.admin_notes || '');
    setTrackingId(order.provider_tracking_id || '');
    setResultRemarks('');
    setResultFile(null);
    setNotesList(order.internal_notes || []);
    setVerificationNotes('');
    setCompletionNote('');
  }, [order]);

  // Permissions (UI parity with Auth.php; backend remains authoritative)
  const canClaim = hasManualPermission(currentUser, 'manual_fulfilment.claim');
  const canAssign = hasManualPermission(currentUser, 'manual_fulfilment.assign');
  const canProcess = hasManualPermission(currentUser, 'manual_fulfilment.process');
  const canQuery = hasManualPermission(currentUser, 'manual_fulfilment.query');
  const canUploadResult = hasManualPermission(currentUser, 'manual_fulfilment.upload_result');
  const canVerifyResult = hasManualPermission(currentUser, 'manual_fulfilment.verify_result');
  const canApprove = canApproveManualCompletion(currentUser);
  const canReject = hasManualPermission(currentUser, 'manual_fulfilment.reject');
  const canCancel = hasManualPermission(currentUser, 'manual_fulfilment.cancel');
  const canAddNote = hasAnyManualPermission(currentUser, [
    'manual_fulfilment.process',
    'manual_fulfilment.query',
    'manual_fulfilment.verify_result',
    'manual_fulfilment.approve',
    'manual_fulfilment.manage',
  ]);
  const isSupervisor = isManualSupervisor(currentUser);
  const canViewCosts = canViewManualFinancialCosts(currentUser);
  const isSuperAdmin = String(currentUser?.role || '').toLowerCase() === 'superadmin';

  const terminal = isTerminalStatus(order.status);
  const sla = formatSlaLabel(order);
  const verifBadge = getVerificationBadge(order.result_verification_status);
  const currentUserId = String(currentUser?.id || '');
  const hasAssignee = Boolean(order.assigned_to || order.claimed_by);
  const isAssignedToMe =
    currentUserId !== '' &&
    (order.assigned_to === currentUserId || order.claimed_by === currentUserId);
  const needsAccept =
    Boolean(order.assigned_to) &&
    order.assigned_to === currentUserId &&
    !order.assignment_accepted_at &&
    !terminal;

  const submittedFormEntries = useMemo(() => {
    const raw = order.submitted_fields || {};
    return Object.entries(raw).filter(
      ([k]) =>
        !['clarification_request', 'query_review_status'].includes(k) &&
        !SENSITIVE_KEY_PATTERN.test(k)
    );
  }, [order.submitted_fields]);

  const routingSafeEntries = useMemo(
    () => (canViewCosts ? sanitizeSnapshotEntries(order.routing_snapshot) : []),
    [order.routing_snapshot, canViewCosts]
  );

  const runAction = async (
    actionKey: string,
    fn: () => Promise<{ message?: string; order?: ManualFulfilmentOrder } | void>,
    fallbackMessage = 'Action completed.'
  ) => {
    setBusyAction(actionKey);
    setFeedback(null);
    try {
      const res = await fn();
      if (res && res.order) {
        onOrderUpdated(res.order, res.message || fallbackMessage);
      } else {
        await onRefreshOrder();
      }
      setFeedback({ type: 'success', text: (res && res.message) || fallbackMessage });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Operation failed.' });
    } finally {
      setBusyAction(null);
    }
  };

  // E. Checklist handlers
  const handleChecklistItemChange = (
    docKey: string,
    patch: Partial<DocumentChecklistEntry>
  ) => {
    setChecklistDraft(prev => {
      const existing = prev[docKey];
      return {
        ...prev,
        [docKey]: {
          ...existing,
          ...patch,
          status: patch.status ?? existing?.status ?? 'pending',
          note: patch.note ?? existing?.note ?? '',
        },
      };
    });
  };

  const handleSaveChecklist = async () => {
    for (const [k, entry] of Object.entries(checklistDraft)) {
      if (['rejected', 'needs_reupload'].includes(String(entry.status)) && String(entry.note || '').trim().length < 3) {
        setFeedback({
          type: 'error',
          text: `Please enter a rejection or re-upload reason (min 3 characters) for "${k}".`,
        });
        return;
      }
    }
    await runAction('save_checklist', () =>
      api.updateManualFulfilmentChecklist(order.domain, order.id, checklistDraft as any)
    );
  };

  // F. Assignment handlers
  const handleClaim = () =>
    runAction('claim', () => api.claimManualFulfilmentOrder(order.domain, order.id, 'claim'));

  const handleReleaseClaim = () => {
    setConfirmState({
      config: {
        title: 'Release Application Claim',
        description: `Release ${order.reference_number} back to the unassigned pool so another operator can claim it?`,
        confirmLabel: 'Release to Pool',
        tone: 'warning',
        requireInput: {
          label: 'Optional release reason',
          placeholder: 'Explain why this order is being released...',
          minLength: 0,
        },
      },
      handler: async ({ inputValue }) => {
        await runAction('release', () =>
          api.claimManualFulfilmentOrder(order.domain, order.id, 'release', inputValue || undefined)
        );
        setConfirmState(null);
      },
    });
  };

  const handleAcceptAssignment = () =>
    runAction('accept_assign', () =>
      api.acceptManualFulfilmentAssignment(order.domain, order.id, 'accept')
    );

  const handleDeclineAssignment = () => {
    setConfirmState({
      config: {
        title: 'Decline Assignment',
        description: `Decline assignment of ${order.reference_number} and return it to the unassigned pool?`,
        confirmLabel: 'Decline Assignment',
        tone: 'warning',
        requireInput: {
          label: 'Reason for declining',
          placeholder: 'Provide reason (minimum 3 characters)...',
          minLength: 3,
        },
      },
      handler: async ({ inputValue }) => {
        await runAction('decline_assign', () =>
          api.acceptManualFulfilmentAssignment(order.domain, order.id, 'decline', inputValue)
        );
        setConfirmState(null);
      },
    });
  };

  const handleAssignSubmit = () => {
    const isReassign = hasAssignee && order.assigned_to !== assignStaffId;
    const targetName =
      staffMembers.find(s => s.id === assignStaffId)?.full_name || 'Unassigned Pool';

    if (isReassign || !assignStaffId) {
      setConfirmState({
        config: {
          title: assignStaffId ? 'Confirm Staff Reassignment' : 'Unassign Application',
          description: assignStaffId
            ? `Assign ${order.reference_number} to ${targetName}?`
            : `Clear current staff assignment on ${order.reference_number}?`,
          confirmLabel: assignStaffId ? 'Confirm Assignment' : 'Clear Assignment',
          tone: 'primary',
        },
        handler: async () => {
          await runAction('assign', () =>
            api.assignManualFulfilmentOrder(order.domain, order.id, assignStaffId, assignReason || undefined)
          );
          setConfirmState(null);
        },
      });
    } else {
      runAction('assign', () =>
        api.assignManualFulfilmentOrder(order.domain, order.id, assignStaffId, assignReason || undefined)
      );
    }
  };

  // H. Clarification handlers
  const handleAddRequiredInfoItem = () => {
    const v = clarInfoInput.trim();
    if (!v) return;
    setClarRequiredInfo(prev => [...prev, v]);
    setClarInfoInput('');
  };

  const handleAddDocReqItem = () => {
    const label = clarDocLabelInput.trim();
    if (!label) return;
    const key = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || `doc_${clarDocReqs.length + 1}`;
    setClarDocReqs(prev => [...prev, { key, label, required: true }]);
    setClarDocLabelInput('');
  };

  const handleSendClarification = (e: React.FormEvent) => {
    e.preventDefault();
    if (clarExplanation.trim().length < 5) {
      setFeedback({ type: 'error', text: 'Clarification explanation must be at least 5 characters.' });
      return;
    }
    runAction('send_clarification', async () => {
      const res = await api.requestManualFulfilmentClarification(order.domain, order.id, {
        title: clarTitle.trim() || 'Additional Information Required',
        explanation: clarExplanation.trim(),
        required_information: clarRequiredInfo,
        document_requirements: clarDocReqs,
        submission_deadline: clarDeadline ? new Date(clarDeadline).toISOString() : null,
      });
      setClarExplanation('');
      setClarRequiredInfo([]);
      setClarDocReqs([]);
      setClarDeadline('');
      return res;
    });
  };

  const handleReviewClarification = (decision: 'approve' | 'request_more' | 'reject') => {
    if (decision === 'request_more' && clarReviewRemarks.trim().length < 5) {
      setFeedback({ type: 'error', text: 'Specify what further corrections are needed (min 5 characters).' });
      return;
    }
    if (decision === 'reject') {
      setConfirmState({
        config: {
          title: 'Reject Order After Clarification Review',
          description: `Reject ${order.reference_number} and issue an atomic wallet refund if refundable?`,
          confirmLabel: 'Reject & Refund Order',
          tone: 'danger',
          requireInput: {
            label: 'Rejection reason for customer',
            defaultValue: clarReviewRemarks,
            placeholder: 'Explain why this order cannot proceed...',
            minLength: 4,
          },
        },
        handler: async ({ inputValue }) => {
          await runAction('review_clarification', () =>
            api.reviewManualFulfilmentClarification(order.domain, order.id, {
              decision: 'reject',
              remarks: inputValue,
            })
          );
          setConfirmState(null);
        },
      });
      return;
    }

    runAction('review_clarification', () =>
      api.reviewManualFulfilmentClarification(order.domain, order.id, {
        decision,
        remarks: clarReviewRemarks.trim() || undefined,
        next_status: decision === 'approve' ? 'processing' : undefined,
      })
    );
  };

  // I. Internal Notes
  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (noteContent.trim().length < 2) {
      setFeedback({ type: 'error', text: 'Internal note must be at least 2 characters.' });
      return;
    }
    setBusyAction('add_note');
    setFeedback(null);
    try {
      const res = await api.addManualFulfilmentNote(order.domain, order.id, noteContent.trim(), noteCategory);
      setNotesList(res.notes || []);
      setNoteContent('');
      setFeedback({ type: 'success', text: res.message || 'Internal note added.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to add note.' });
    } finally {
      setBusyAction(null);
    }
  };

  // J. Result Upload
  const handleUploadResult = (e: React.FormEvent) => {
    e.preventDefault();
    const fileErr = validateAdminResultFile(resultFile);
    if (fileErr || !resultFile) {
      setFeedback({ type: 'error', text: fileErr || 'Please select an official PDF or JPG/PNG/WEBP result file to upload.' });
      return;
    }
    runAction('upload_result', async () => {
      const res = await api.uploadManualFulfilmentResultDocument(order.domain, order.id, resultFile, {
        tracking_id: trackingId.trim() || undefined,
        provider_remarks: resultRemarks.trim() || undefined,
      });
      setResultFile(null);
      setResultRemarks('');
      return res;
    });
  };

  // K. Result Verification
  const handleVerifyResult = () => {
    setConfirmState({
      config: {
        title: 'Confirm Independent Result Verification',
        description: `Approve and verify the uploaded result document for ${order.reference_number}? This stages the application for senior completion approval.`,
        confirmLabel: 'Approve & Verify Result',
        tone: 'emerald',
      },
      handler: async () => {
        await runAction('verify_result', () =>
          api.verifyManualFulfilmentResult(order.domain, order.id, {
            decision: 'verify',
            notes: verificationNotes.trim() || undefined,
          })
        );
        setConfirmState(null);
      },
    });
  };

  const handleRejectResult = () => {
    setConfirmState({
      config: {
        title: 'Reject Uploaded Result & Return for Correction',
        description: `Send the uploaded result for ${order.reference_number} back to the processing officer for correction.`,
        confirmLabel: 'Return for Correction',
        tone: 'danger',
        requireInput: {
          label: 'Correction / Rejection Reason',
          defaultValue: verificationNotes,
          placeholder: 'Describe clearly what must be fixed in the uploaded result...',
          minLength: 4,
        },
      },
      handler: async ({ inputValue }) => {
        await runAction('verify_result', () =>
          api.verifyManualFulfilmentResult(order.domain, order.id, {
            decision: 'reject',
            notes: inputValue,
          })
        );
        setConfirmState(null);
      },
    });
  };

  // L. Completion Approval / Rejection / Cancellation
  const handleApproveCompletion = () => {
    setConfirmState({
      config: {
        title: 'Final Senior Completion Approval',
        description: `Mark ${order.reference_number} as COMPLETED and release the verified result to ${
          order.customer_name || 'the customer'
        }?`,
        confirmLabel: 'Approve & Complete Order',
        tone: 'emerald',
      },
      handler: async () => {
        await runAction('approve_completion', () =>
          api.approveManualFulfilmentCompletion(order.domain, order.id, {
            verification_note: completionNote.trim() || undefined,
            tracking_id: trackingId.trim() || undefined,
          })
        );
        setConfirmState(null);
      },
    });
  };

  const handleRejectOrder = () => {
    setConfirmState({
      config: {
        title: 'Reject Manual Application',
        description: `Reject ${order.reference_number}? This is a terminal decision.`,
        confirmLabel: 'Confirm Rejection',
        tone: 'danger',
        requireInput: {
          label: 'Customer-visible rejection reason',
          placeholder: 'Provide clear rejection reason (minimum 4 characters)...',
          minLength: 4,
        },
        optionalCheckbox: {
          label: 'Issue automatic wallet refund to customer (if eligible)',
          defaultChecked: Boolean(order.is_refundable),
        },
      },
      handler: async ({ inputValue, checkboxValue }) => {
        await runAction('reject_order', () =>
          api.rejectManualFulfilmentOrder(order.domain, order.id, {
            reason: inputValue,
            trigger_refund: checkboxValue,
            admin_notes: adminNotes.trim() || undefined,
          })
        );
        setConfirmState(null);
      },
    });
  };

  const handleCancelOrder = () => {
    setConfirmState({
      config: {
        title: 'Cancel Manual Application',
        description: `Cancel ${order.reference_number}? Cancelled applications cannot be resumed.`,
        confirmLabel: 'Confirm Cancellation',
        tone: 'danger',
        requireInput: {
          label: 'Cancellation reason',
          placeholder: 'Provide clear cancellation reason (minimum 4 characters)...',
          minLength: 4,
        },
        optionalCheckbox: {
          label: 'Refund customer wallet automatically',
          defaultChecked: Boolean(order.is_refundable),
        },
      },
      handler: async ({ inputValue, checkboxValue }) => {
        await runAction('cancel_order', () =>
          api.cancelManualFulfilmentOrder(order.domain, order.id, {
            reason: inputValue,
            trigger_refund: checkboxValue,
          })
        );
        setConfirmState(null);
      },
    });
  };

  // Timeline progress checkmarks
  const stageSteps = useMemo(() => {
    const st = String(order.status || 'pending').toLowerCase();
    const verif = String(order.result_verification_status || 'none').toLowerCase();
    return [
      { label: 'Submitted', done: true },
      { label: 'Assigned', done: hasAssignee || ['assigned', 'processing', 'completed'].includes(st) },
      { label: 'Processing', done: ['processing', 'query_required', 'completed'].includes(st) || Boolean(order.result_document) },
      { label: 'Result Uploaded', done: Boolean(order.result_document_id || order.has_result_document) },
      { label: 'Result Verified', done: verif === 'verified' || st === 'completed' },
      { label: 'Completed', done: st === 'completed' },
    ];
  }, [order, hasAssignee]);

  return (
    <div className="space-y-4">
      {/* Sticky Workspace Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition shrink-0"
                title="Back to queue"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-extrabold font-mono text-slate-900 dark:text-white">
                  {order.reference_number}
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${getStatusBadgeClass(
                    order.status,
                    order.awaiting_admin_review,
                    order.result_verification_status
                  )}`}
                >
                  {getStatusLabel(order)}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                    sla.breached
                      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                      : sla.urgent
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                      : 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20'
                  }`}
                >
                  SLA: {sla.text}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                {order.service_name} &bull; {getDomainLabel(order.domain)} &bull; Created{' '}
                {formatShortDateTime(order.created_at)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canClaim && !hasAssignee && !terminal && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleClaim}
                className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 transition"
              >
                {busyAction === 'claim' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
                <span>Claim Application</span>
              </button>
            )}
            <button
              type="button"
              onClick={onRefreshOrder}
              disabled={loadingDetail || busyAction !== null}
              className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingDetail ? 'animate-spin' : ''}`} />
              <span>Sync Record</span>
            </button>
          </div>
        </div>

        {/* Section A-M Anchor Jump Bar */}
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
          {SECTION_LINKS.map(link => (
            <button
              key={link.id}
              type="button"
              onClick={() => document.getElementById(link.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 hover:bg-blue-700 hover:text-white text-[11px] font-medium text-slate-600 dark:text-slate-300 transition"
            >
              {link.label}
            </button>
          ))}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role="alert"
          className={`p-3.5 rounded-xl text-xs flex items-center justify-between gap-2 border ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* A. Customer Information & B. Service Information */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section
          id="sec-a"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
            A. Customer Information
          </h3>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Full Name</dt>
              <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">
                {order.customer_name || 'Customer'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Customer Reference / Masked ID</dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                {order.masked_identifier || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Email Address</dt>
              <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5 break-all">
                {order.customer_email || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Phone Number</dt>
              <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                {order.customer_phone || '—'}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-slate-500 dark:text-slate-400">Customer ID</dt>
              <dd className="font-mono text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                {order.customer_id}
              </dd>
            </div>
          </dl>
        </section>

        <section
          id="sec-b"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
            B. Service Information
          </h3>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Service Name</dt>
              <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">{order.service_name}</dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Service Domain / Key</dt>
              <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                {getDomainLabel(order.domain)} ({order.service_key})
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Customer Price</dt>
              <dd className="font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                {formatCurrencyNaira(order.customer_price)}
              </dd>
            </div>
            {(order.processing_tier_label || order.estimated_completion_text) && (
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Selected Speed / ETA</dt>
                <dd className="font-semibold text-blue-700 dark:text-emerald-400 mt-0.5">
                  {order.processing_tier_label || order.estimated_completion_text}
                  {order.processing_tier_label && order.estimated_completion_text
                    ? ` (${order.estimated_completion_text})`
                    : ''}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-slate-500 dark:text-slate-400">SLA Deadline</dt>
              <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                {formatShortDateTime(order.sla_due_at)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Refundable Policy</dt>
              <dd className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                {order.is_refundable ? 'Yes (Wallet Refund Eligible)' : 'Non-refundable'}
              </dd>
            </div>
            {order.refund_reference && (
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Refund Reference</dt>
                <dd className="font-mono text-rose-600 dark:text-rose-400 mt-0.5">{order.refund_reference}</dd>
              </div>
            )}

            {/* Restricted Cost & Internal Margin (Authorized Finance/Manager/Admin Only) */}
            {canViewCosts && (
              <>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Internal Fulfilment Cost</dt>
                  <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                    {formatCurrencyNaira(order.internal_fulfilment_cost)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Net Margin</dt>
                  <dd className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {formatCurrencyNaira(order.net_margin)}
                  </dd>
                </div>
              </>
            )}
          </dl>

          {canViewCosts && routingSafeEntries.length > 0 && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <p className="text-[11px] font-semibold text-slate-500 mb-1">Routing Snapshot</p>
              <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono bg-slate-50 dark:bg-slate-950 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800">
                {routingSafeEntries.map(([k, v]) => (
                  <div key={k} className="truncate">
                    <span className="text-slate-400">{k}:</span>{' '}
                    <span className="text-slate-800 dark:text-slate-200">{v}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* C. Submitted Application Form */}
      <section
        id="sec-c"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
            C. Submitted Application Form
          </h3>
          {loadingDetail && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />}
        </div>

        {submittedFormEntries.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 italic">
            No additional structured application form fields were submitted for this request.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {submittedFormEntries.map(([key, value]) => (
              <div
                key={key}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{formatFieldLabel(key)}</p>
                <p className="font-medium text-slate-900 dark:text-white mt-0.5 break-words">
                  {value === null || value === undefined || value === ''
                    ? '—'
                    : typeof value === 'object'
                    ? JSON.stringify(value)
                    : String(value)}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* D. Supporting Documents & E. Document Review */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section
          id="sec-d"
          className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
              D. Supporting Documents ({(order.supporting_documents || []).length})
            </h3>
            <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
              <Lock className="w-3 h-3" />
              Private Stream
            </span>
          </div>

          {(order.supporting_documents || []).length === 0 ? (
            <p className="text-xs text-slate-500 italic">No supporting documents attached by customer.</p>
          ) : (
            <div className="space-y-2.5">
              {(order.supporting_documents || []).map(doc => {
                const fileName = doc.original_name || doc.file_name || doc.doc_key;
                return (
                  <div
                    key={doc.id || doc.doc_key}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {doc.doc_label || formatFieldLabel(doc.doc_key)}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono truncate">
                        {fileName} {doc.mime_type ? `• ${doc.mime_type}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewDoc({
                            title: doc.doc_label || formatFieldLabel(doc.doc_key),
                            fileName,
                            mimeType: doc.mime_type,
                            url: doc.file_url,
                            downloadUrl: getProtectedDocUrl(doc.file_url, true),
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Eye className="w-3 h-3" />
                        <span>Preview</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          api.downloadProtectedFile(getProtectedDocUrl(doc.file_url, true), fileName)
                        }
                        className="p-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200"
                        title="Download protected document"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section
          id="sec-e"
          className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                E. Document Review Checklist
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Approve, reject, or request re-upload per document with reviewer audit metadata.
              </p>
            </div>
            {canProcess && !terminal && Object.keys(checklistDraft).length > 0 && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleSaveChecklist}
                className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold flex items-center gap-1.5 self-start sm:self-auto disabled:opacity-50"
              >
                {busyAction === 'save_checklist' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ClipboardCheck className="w-3.5 h-3.5" />
                )}
                <span>Save Document Review</span>
              </button>
            )}
          </div>

          {Object.keys(checklistDraft).length === 0 ? (
            <p className="text-xs text-slate-500 italic">No checklist items available for this application.</p>
          ) : (
            <div className="space-y-3">
              {Object.entries(checklistDraft).map(([docKey, entry]) => {
                const docMeta = (order.supporting_documents || []).find(
                  d => (d.doc_key || d.id) === docKey
                );
                return (
                  <div
                    key={docKey}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-slate-900 dark:text-white">
                          {docMeta?.doc_label || formatFieldLabel(docKey)}
                        </p>
                        {entry.reviewed_by && (
                          <p className="text-[10px] font-mono text-slate-500">
                            Last reviewed by {entry.reviewed_by} at {formatShortDateTime(entry.reviewed_at)}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            { value: 'verified', label: 'Approve', cls: 'bg-emerald-600 text-white' },
                            { value: 'needs_reupload', label: 'Re-upload', cls: 'bg-amber-600 text-white' },
                            { value: 'rejected', label: 'Reject', cls: 'bg-rose-600 text-white' },
                            { value: 'pending', label: 'Pending', cls: 'bg-slate-700 text-white' },
                          ] as const
                        ).map(opt => {
                          const active = entry.status === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={!canProcess || terminal}
                              onClick={() => handleChecklistItemChange(docKey, { status: opt.value })}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition disabled:opacity-50 ${
                                active
                                  ? `${opt.cls} border-transparent`
                                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <input
                      type="text"
                      disabled={!canProcess || terminal}
                      value={entry.note || ''}
                      onChange={e => handleChecklistItemChange(docKey, { note: e.target.value })}
                      placeholder={
                        ['rejected', 'needs_reupload'].includes(String(entry.status))
                          ? 'Required rejection / re-upload reason (min 3 chars)...'
                          : 'Optional document review note...'
                      }
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* F. Assignment Information & G. Processing Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section
          id="sec-f"
          className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4"
        >
          <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
            F. Assignment Information
          </h3>

          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Current Assignee</dt>
              <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">
                {order.assigned_staff_name || order.claimed_by_name || 'Unassigned'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Assigned By</dt>
              <dd className="text-slate-800 dark:text-slate-200 mt-0.5">
                {order.assigned_by_name || (order.claimed_by_name ? 'Self-claimed' : '—')}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Assigned / Claimed At</dt>
              <dd className="font-mono text-[11px] text-slate-700 dark:text-slate-300 mt-0.5">
                {formatShortDateTime(order.assigned_at || order.claimed_at)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Accepted At</dt>
              <dd className="font-mono text-[11px] text-slate-700 dark:text-slate-300 mt-0.5">
                {order.assignment_accepted_at ? formatShortDateTime(order.assignment_accepted_at) : 'Pending Acceptance'}
              </dd>
            </div>
          </dl>

          {!terminal &&
            ((needsAccept && canClaim) ||
              (hasAssignee && (isAssignedToMe || isSupervisor || canAssign)) ||
              canAssign) && (
            <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              {((needsAccept && canClaim) ||
                (hasAssignee && (isAssignedToMe || isSupervisor || canAssign))) && (
                <div className="flex flex-wrap gap-2">
                  {needsAccept && canClaim && (
                    <>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={handleAcceptAssignment}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Accept Assignment</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={handleDeclineAssignment}
                        className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-xs font-semibold"
                      >
                        Decline Assignment
                      </button>
                    </>
                  )}

                  {hasAssignee && (isAssignedToMe || isSupervisor || canAssign) && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleReleaseClaim}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Release to Unassigned Pool
                    </button>
                  )}
                </div>
              )}

              {canAssign && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    {hasAssignee ? 'Reassign Staff Member' : 'Assign Staff Member'}
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={assignStaffId}
                      onChange={e => setAssignStaffId(e.target.value)}
                      className="flex-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                    >
                      <option value="">Unassigned Pool</option>
                      {staffMembers.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.full_name} ({s.role})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleAssignSubmit}
                      className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold shrink-0"
                    >
                      {hasAssignee ? 'Reassign' : 'Assign'}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={assignReason}
                    onChange={e => setAssignReason(e.target.value)}
                    placeholder="Optional assignment / handoff reason..."
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              )}
            </div>
          )}

          {/* Recent Assignment History */}
          {(order.assignment_history || []).length > 0 && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-500">Recent Assignment Changes</p>
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {(order.assignment_history || []).map(ah => (
                  <div
                    key={ah.id}
                    className="text-[11px] p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-bold uppercase text-slate-800 dark:text-slate-200">{ah.action}</span>{' '}
                      {ah.new_assignee_name ? `→ ${ah.new_assignee_name}` : ''}
                      {ah.reason && <span className="text-slate-500"> ({ah.reason})</span>}
                      <span className="block text-[10px] text-slate-400">by {ah.actor_name}</span>
                    </div>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">
                      {formatShortDateTime(ah.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* G. Processing Timeline */}
        <section
          id="sec-g"
          className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4"
        >
          <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
            G. Processing Timeline &amp; Stage Controls
          </h3>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {stageSteps.map((step, idx) => (
              <div
                key={step.label}
                className={`p-2.5 rounded-xl border text-xs flex items-center gap-2 ${
                  step.done
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-500'
                }`}
              >
                <span className="w-5 h-5 rounded-full border border-current flex items-center justify-center text-[10px] font-bold shrink-0">
                  {step.done ? '✓' : idx + 1}
                </span>
                <span className="font-semibold truncate">{step.label}</span>
              </div>
            ))}
          </div>

          {canProcess && !terminal && (
            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Customer-Visible Processing Remarks
                  </label>
                  <textarea
                    rows={2}
                    value={providerRemarks}
                    onChange={e => setProviderRemarks(e.target.value)}
                    placeholder="Visible status remarks..."
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Desk Admin Summary Notes
                  </label>
                  <textarea
                    rows={2}
                    value={adminNotes}
                    onChange={e => setAdminNotes(e.target.value)}
                    placeholder="Internal summary notes..."
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {['pending', 'assigned'].includes(String(order.status)) && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      runAction('status_under_review', () =>
                        api.updateManualFulfilmentStatus(order.domain, order.id, {
                          status: 'under_review',
                          provider_remarks: providerRemarks || undefined,
                          admin_notes: adminNotes,
                        })
                      )
                    }
                    className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200"
                  >
                    Move to Under Review
                  </button>
                )}

                {String(order.status) !== 'processing' && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      runAction('status_processing', () =>
                        api.updateManualFulfilmentStatus(order.domain, order.id, {
                          status: 'processing',
                          provider_remarks: providerRemarks || undefined,
                          admin_notes: adminNotes,
                        })
                      )
                    }
                    className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Start Processing</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    runAction('submit_review', () =>
                      api.updateManualFulfilmentStatus(order.domain, order.id, {
                        submit_for_completion_review: true,
                        provider_remarks: providerRemarks || undefined,
                        admin_notes: adminNotes,
                      })
                    )
                  }
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Submit for Completion Approval</span>
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* H. Customer Information Requests */}
      <section
        id="sec-h"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
              H. Customer Information Requests &amp; Clarification Responses
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Request missing details/documents with deadlines and review customer clarification submissions.
            </p>
          </div>
          {order.query_review_status && (
            <span className="px-2.5 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[11px] font-semibold">
              Query Status: {order.query_review_status.replace(/_/g, ' ')}
            </span>
          )}
        </div>

        {/* Active Request Summary */}
        {(order.clarification_request || order.requested_corrections) && (
          <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-amber-800 dark:text-amber-200 flex items-center gap-1.5">
                <MessageSquareWarning className="w-4 h-4" />
                <span>{order.clarification_request?.title || 'Active Customer Clarification Request'}</span>
              </p>
              {(order.clarification_deadline || order.clarification_request?.submission_deadline) && (
                <span className="font-mono text-[11px] text-amber-800 dark:text-amber-200">
                  Deadline:{' '}
                  {formatShortDateTime(
                    order.clarification_deadline || order.clarification_request?.submission_deadline
                  )}
                </span>
              )}
            </div>
            <p className="text-slate-800 dark:text-slate-200">
              {order.clarification_request?.explanation || order.requested_corrections}
            </p>
            {(order.clarification_request?.required_information || []).length > 0 && (
              <div>
                <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">Required Information:</p>
                <ul className="list-disc pl-5 text-slate-700 dark:text-slate-300">
                  {order.clarification_request!.required_information!.map((ri, i) => (
                    <li key={i}>{ri}</li>
                  ))}
                </ul>
              </div>
            )}
            {(order.clarification_request?.document_requirements || []).length > 0 && (
              <div>
                <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">Required Documents:</p>
                <ul className="list-disc pl-5 text-slate-700 dark:text-slate-300">
                  {order.clarification_request!.document_requirements!.map((dr, i) => (
                    <li key={i}>
                      {typeof dr === 'string' ? dr : `${dr.label}${dr.required ? ' (Required)' : ''}`}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Customer Responses & Request History */}
        {(order.additional_info_history || []).length > 0 && (
          <div className="space-y-2.5">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Customer Responses &amp; Clarification History ({order.additional_info_history.length})
            </h4>
            <div className="space-y-2.5">
              {order.additional_info_history.map((entry, idx) => (
                <div
                  key={entry.id || idx}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-white">
                      Submission #{idx + 1} &bull;{' '}
                      <span className="capitalize text-blue-700 dark:text-blue-400">
                        {entry.review_state || entry.review_status || 'submitted'}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      Response Date: {formatShortDateTime(entry.submitted_at)}
                    </span>
                  </div>

                  {entry.note && (
                    <p className="text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                      {entry.note}
                    </p>
                  )}

                  {(entry.documents || []).length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {entry.documents!.map(d => {
                        const fileUrl =
                          (d as { file_url?: string }).file_url ||
                          (order.domain === 'enrolment'
                            ? `/api/enrolments/document/${encodeURIComponent(d.id)}`
                            : order.domain === 'additional_service'
                            ? `/api/additional-services/document/${encodeURIComponent(d.id)}`
                            : order.domain === 'verification'
                            ? `/api/verification/document/${encodeURIComponent(d.id)}`
                            : `/api/modifications/document/${encodeURIComponent(d.id)}`);
                        const fname = d.original_name || `clarification_${d.id}`;
                        return (
                          <div
                            key={d.id}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                          >
                            <FileText className="w-3.5 h-3.5 text-blue-600" />
                            <span className="font-mono text-[11px] max-w-[160px] truncate">{fname}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewDoc({
                                  title: 'Clarification Document',
                                  fileName: fname,
                                  url: fileUrl,
                                  downloadUrl: getProtectedDocUrl(fileUrl, true),
                                })
                              }
                              className="text-blue-700 dark:text-blue-400 font-semibold hover:underline ml-1"
                            >
                              Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => api.downloadProtectedFile(getProtectedDocUrl(fileUrl, true), fname)}
                              className="text-slate-500 hover:text-slate-800 dark:hover:text-white"
                              title="Download file"
                            >
                              <Download className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {entry.admin_feedback && (
                    <p className="text-[11px] text-blue-700 dark:text-blue-300">
                      Staff Feedback: {entry.admin_feedback}
                      {entry.reviewed_at ? ` (${formatShortDateTime(entry.reviewed_at)})` : ''}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Review Submitted Clarification Actions */}
        {canQuery && !terminal && (order.additional_info_history || []).length > 0 && (
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
              Review Customer Clarification Response
            </label>
            <textarea
              rows={2}
              value={clarReviewRemarks}
              onChange={e => setClarReviewRemarks(e.target.value)}
              placeholder="Enter review remarks (required if requesting more info or rejecting)..."
              className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => handleReviewClarification('approve')}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
              >
                Approve Response &amp; Resume Processing
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => handleReviewClarification('request_more')}
                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
              >
                Request Further Correction
              </button>
              {canReject && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleReviewClarification('reject')}
                  className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
                >
                  Reject &amp; Refund Order
                </button>
              )}
            </div>
          </div>
        )}

        {/* Send New Structured Clarification Request */}
        {canQuery && !terminal && (
          <form
            onSubmit={handleSendClarification}
            className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
          >
            <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <MessageSquarePlus className="w-4 h-4 text-amber-500" />
              <span>Send New Customer Information Request</span>
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Request Title</label>
                <input
                  type="text"
                  value={clarTitle}
                  onChange={e => setClarTitle(e.target.value)}
                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1 flex items-center gap-1">
                  <Calendar className="w-3 h-3" />
                  <span>Submission Deadline (Optional)</span>
                </label>
                <input
                  type="datetime-local"
                  value={clarDeadline}
                  onChange={e => setClarDeadline(e.target.value)}
                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Detailed Explanation / Instructions *
              </label>
              <textarea
                rows={2}
                required
                value={clarExplanation}
                onChange={e => setClarExplanation(e.target.value)}
                placeholder="Explain clearly what information or document corrections the customer must supply..."
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Required Information Items */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-500">Required Information Fields</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={clarInfoInput}
                    onChange={e => setClarInfoInput(e.target.value)}
                    placeholder="e.g. Confirm mother's maiden name"
                    className="flex-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={handleAddRequiredInfoItem}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>
                {clarRequiredInfo.length > 0 && (
                  <ul className="space-y-1">
                    {clarRequiredInfo.map((ri, idx) => (
                      <li
                        key={idx}
                        className="flex items-center justify-between text-[11px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                      >
                        <span>{ri}</span>
                        <button
                          type="button"
                          onClick={() => setClarRequiredInfo(prev => prev.filter((_, i) => i !== idx))}
                          className="text-rose-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Required Documents */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-500">Required Documents</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={clarDocLabelInput}
                    onChange={e => setClarDocLabelInput(e.target.value)}
                    placeholder="e.g. Clear Birth Certificate Scan"
                    className="flex-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={handleAddDocReqItem}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>
                {clarDocReqs.length > 0 && (
                  <ul className="space-y-1">
                    {clarDocReqs.map((dr, idx) => (
                      <li
                        key={idx}
                        className="flex items-center justify-between text-[11px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                      >
                        <span>{dr.label}</span>
                        <button
                          type="button"
                          onClick={() => setClarDocReqs(prev => prev.filter((_, i) => i !== idx))}
                          className="text-rose-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={busyAction !== null}
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              {busyAction === 'send_clarification' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Send Clarification Request to Customer</span>
            </button>
          </form>
        )}
      </section>

      {/* I. Internal Notes & J. Result Upload */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section
          id="sec-i"
          className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
              I. Internal Staff Notes ({notesList.length})
            </h3>
            <span className="text-[10px] font-mono text-slate-500">Staff-only • Never shown to customers</span>
          </div>

          {canAddNote && (
            <form onSubmit={handleAddNote} className="space-y-2">
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={noteCategory}
                  onChange={e => setNoteCategory(e.target.value as ManualNoteCategory)}
                  className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                >
                  {NOTE_CATEGORY_OPTIONS.map(cat => (
                    <option key={cat.value} value={cat.value}>
                      {cat.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={noteContent}
                  onChange={e => setNoteContent(e.target.value)}
                  placeholder="Write private staff note..."
                  className="flex-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={busyAction === 'add_note'}
                  className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold flex items-center gap-1 shrink-0"
                >
                  {busyAction === 'add_note' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <StickyNote className="w-3.5 h-3.5" />
                  )}
                  <span>Add Note</span>
                </button>
              </div>
            </form>
          )}

          {notesList.length === 0 ? (
            <p className="text-xs text-slate-500 italic">No private internal notes recorded yet.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {notesList.map(note => {
                const meta = getNoteCategoryMeta(note.category);
                return (
                  <div
                    key={note.id}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${meta.badgeClass}`}>
                          {meta.label}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white">{note.author_name}</span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-400">
                        {formatShortDateTime(note.created_at)}
                      </span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{note.content}</p>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section
          id="sec-j"
          className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
              J. Result Upload
            </h3>
            <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${verifBadge.className}`}>
              {verifBadge.label}
            </span>
          </div>

          {order.result_document ? (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {order.result_document.original_name}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500">
                    {order.result_document.source_label} &bull; Uploaded{' '}
                    {formatShortDateTime(order.result_document.created_at)}
                  </p>
                  {order.provider_tracking_id && (
                    <p className="text-[11px] font-mono text-blue-700 dark:text-blue-400">
                      Tracking ID: {order.provider_tracking_id}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewDoc({
                        title: `Uploaded Official Result (${order.reference_number})`,
                        fileName: order.result_document!.original_name,
                        mimeType: order.result_document!.mime_type,
                        url: order.result_document!.preview_url || order.result_document!.file_url,
                        downloadUrl:
                          order.result_document!.download_url ||
                          getProtectedDocUrl(order.result_document!.file_url, true),
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                  >
                    <Eye className="w-3 h-3" />
                    <span>
                      Preview {getResultTypeLabel(order.result_document!.mime_type, order.result_document!.original_name)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      api.downloadProtectedFile(
                        order.result_document!.download_url ||
                          getProtectedDocUrl(order.result_document!.file_url, true),
                        order.result_document!.original_name
                      )
                    }
                    className="p-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                    title="Download uploaded result"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 italic">No official result document has been uploaded yet.</p>
          )}

          {canUploadResult && !terminal && (
            <form onSubmit={handleUploadResult} className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Official Result Document (PDF, JPG, PNG, or WEBP — Max 15MB)
                </label>
                <input
                  type="file"
                  accept={ADMIN_RESULT_ACCEPT}
                  onChange={e => setResultFile(e.target.files?.[0] || null)}
                  className="w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-xl file:border-0 file:bg-blue-700 file:text-white file:text-xs file:font-semibold hover:file:bg-blue-600"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={trackingId}
                  onChange={e => setTrackingId(e.target.value)}
                  placeholder="Optional Tracking / Slip Ref ID"
                  className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white font-mono"
                />
                <input
                  type="text"
                  value={resultRemarks}
                  onChange={e => setResultRemarks(e.target.value)}
                  placeholder="Optional upload remarks"
                  className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={busyAction !== null || !resultFile}
                className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                {busyAction === 'upload_result' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>Upload Result &amp; Queue for Verification</span>
              </button>
            </form>
          )}
        </section>
      </div>

      {/* K. Result Verification & L. Completion Approval */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section
          id="sec-k"
          className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
              K. Result Verification (Maker-Checker)
            </h3>
            <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${verifBadge.className}`}>
              {verifBadge.label}
            </span>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
            <p className="text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>
                Independent reviewer rule: uploaded result PDFs must be verified by a second authorized staff member
                before final senior completion approval.
              </span>
            </p>
            {order.result_verified_by_name && (
              <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                Reviewer: <strong>{order.result_verified_by_name}</strong> &bull;{' '}
                {formatShortDateTime(order.result_verified_at)}
              </p>
            )}
            {order.result_verification_notes && (
              <p className="text-[11px] text-slate-800 dark:text-slate-200">
                Verification Notes: {order.result_verification_notes}
              </p>
            )}
          </div>

          {!isSuperAdmin &&
            order.claimed_by === currentUserId &&
            String(order.result_verification_status) === 'pending_verification' && (
              <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Maker-checker control: if you uploaded the result PDF yourself, the backend requires another
                  authorized reviewer to verify or approve it.
                </span>
              </div>
            )}

          {order.result_document && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  setPreviewDoc({
                    title: `Result Verification Inspection (${order.reference_number})`,
                    fileName: order.result_document!.original_name,
                    mimeType: order.result_document!.mime_type,
                    url: order.result_document!.preview_url || order.result_document!.file_url,
                    downloadUrl:
                      order.result_document!.download_url ||
                      getProtectedDocUrl(order.result_document!.file_url, true),
                  })
                }
                className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold flex items-center gap-1.5 text-slate-800 dark:text-slate-200"
              >
                <FileCheck2 className="w-3.5 h-3.5 text-blue-600" />
                <span>Inspect Uploaded Result</span>
              </button>
              <button
                type="button"
                onClick={() => document.getElementById('sec-d')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Check Supporting Evidence &uarr;
              </button>
            </div>
          )}

          {canVerifyResult && !terminal && (order.result_document_id || order.domain === 'verification') && (
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <textarea
                rows={2}
                value={verificationNotes}
                onChange={e => setVerificationNotes(e.target.value)}
                placeholder="Reviewer verification notes (required if rejecting or sending back for correction)..."
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleVerifyResult}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Approve Result</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleRejectResult}
                  className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Reject / Send Back for Correction</span>
                </button>
              </div>
            </div>
          )}
        </section>

        <section
          id="sec-l"
          className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
            L. Completion Approval &amp; Terminal Decisions
          </h3>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
            <p className="text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-purple-600 shrink-0" />
              <span>
                Senior approval rule: only a <strong>Manager, Admin, or Superadmin</strong> with{' '}
                <code className="font-mono">manual_fulfilment.approve</code> can complete orders after result
                verification passes.
              </span>
            </p>
            {order.completion_approved_by_name && (
              <p className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                Approved by: <strong>{order.completion_approved_by_name}</strong> &bull;{' '}
                {formatShortDateTime(order.completion_approved_at)}
              </p>
            )}
            {order.cancelled_at && (
              <p className="text-[11px] font-mono text-rose-600 dark:text-rose-400">
                Cancelled at {formatShortDateTime(order.cancelled_at)}
                {order.cancellation_reason ? `: ${order.cancellation_reason}` : ''}
              </p>
            )}
          </div>

          {!terminal && (
            <div className="space-y-3 pt-1">
              {canApprove && (
                <div className="space-y-2">
                  <textarea
                    rows={2}
                    value={completionNote}
                    onChange={e => setCompletionNote(e.target.value)}
                    placeholder="Optional final completion note (or required min 5 chars if no PDF document)..."
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={handleApproveCompletion}
                    className="w-full sm:w-auto px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Complete Application (Senior Approval)</span>
                  </button>
                </div>
              )}

              {(canReject || canCancel) && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  {canReject && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleRejectOrder}
                      className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Reject Application</span>
                    </button>
                  )}
                  {canCancel && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleCancelOrder}
                      className="px-3.5 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>Cancel Application</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* M. Application History */}
      <section
        id="sec-m"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
      >
        <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400 flex items-center gap-1.5">
          <History className="w-4 h-4" />
          <span>M. Application History ({(order.status_history || []).length})</span>
        </h3>

        {(order.status_history || []).length === 0 ? (
          <p className="text-xs text-slate-500 italic">No status audit events recorded for this order yet.</p>
        ) : (
          <div className="space-y-2">
            {(order.status_history || []).map(ev => (
              <div
                key={ev.id}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="space-y-0.5">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {ev.previous_status ? `${ev.previous_status} → ` : ''}
                    <span className="text-blue-700 dark:text-blue-400">{ev.new_status}</span>
                    <span className="ml-2 text-[10px] font-mono text-slate-400 uppercase">
                      ({ev.actor_type})
                    </span>
                  </p>
                  {ev.remarks && <p className="text-slate-700 dark:text-slate-300">{ev.remarks}</p>}
                </div>
                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                  {formatShortDateTime(ev.created_at)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <ManualDocPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />
      <ManualConfirmModal
        config={confirmState?.config || null}
        busy={busyAction !== null}
        onCancel={() => setConfirmState(null)}
        onConfirm={data => confirmState?.handler(data)}
      />
    </div>
  );
}
