import { ManualFulfilmentDomain, ManualFulfilmentOrder, ManualNoteCategory } from '../../../types';

export const TERMINAL_STATUSES = ['completed', 'rejected', 'failed', 'refunded', 'cancelled'] as const;

export const DOMAIN_OPTIONS: Array<{ key: ManualFulfilmentDomain; label: string }> = [
  { key: 'all', label: 'All Service Domains' },
  { key: 'nin_modification', label: 'NIN Modification' },
  { key: 'bvn_modification', label: 'BVN Modification' },
  { key: 'additional_service', label: 'Clearance & Additional' },
  { key: 'enrolment', label: 'NIN Enrolment' },
  { key: 'verification', label: 'Identity Verification' },
  { key: 'neco_ncee', label: 'NECO NCEE Registration' },
];

export const STATUS_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All Statuses' },
  { value: 'pending', label: 'Pending / New' },
  { value: 'under_review', label: 'Under Review' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'processing', label: 'Processing' },
  { value: 'query_required', label: 'Awaiting Customer' },
  { value: 'completed', label: 'Completed' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'refunded', label: 'Refunded' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'failed', label: 'Failed' },
];

export const NOTE_CATEGORY_OPTIONS: Array<{ value: ManualNoteCategory; label: string; badgeClass: string }> = [
  {
    value: 'general',
    label: 'General',
    badgeClass: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
  },
  {
    value: 'document_review',
    label: 'Document Review',
    badgeClass: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
  },
  {
    value: 'verification',
    label: 'Verification',
    badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  },
  {
    value: 'clarification',
    label: 'Clarification',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  },
  {
    value: 'escalation',
    label: 'Escalation',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  },
  {
    value: 'supervision',
    label: 'Supervision',
    badgeClass: 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30',
  },
];

export function getDomainLabel(domain: string): string {
  switch (domain) {
    case 'nin_modification':
      return 'NIN Modification';
    case 'bvn_modification':
      return 'BVN Modification';
    case 'additional_service':
      return 'Clearance & Additional';
    case 'enrolment':
      return 'NIN Enrolment';
    case 'verification':
      return 'Identity Verification';
    default:
      return domain;
  }
}

export function isTerminalStatus(status?: string | null): boolean {
  return (TERMINAL_STATUSES as readonly string[]).includes(String(status || '').toLowerCase());
}

export function getStatusLabel(order: Pick<ManualFulfilmentOrder, 'status' | 'awaiting_admin_review' | 'result_verification_status'>): string {
  const s = String(order.status || 'pending').toLowerCase();
  if (s === 'completed') return 'Completed';
  if (order.awaiting_admin_review) return 'Awaiting Approval';
  if (String(order.result_verification_status || '').toLowerCase() === 'pending_verification' && !isTerminalStatus(s)) {
    return 'Awaiting Verification';
  }
  switch (s) {
    case 'pending':
      return 'New / Pending';
    case 'under_review':
      return 'Under Review';
    case 'assigned':
      return 'Assigned';
    case 'processing':
      return 'Processing';
    case 'query_required':
      return 'Awaiting Customer';
    case 'rejected':
      return 'Rejected';
    case 'refunded':
      return 'Refunded';
    case 'cancelled':
      return 'Cancelled';
    case 'failed':
      return 'Failed';
    default:
      return s.replace(/_/g, ' ');
  }
}

export function getStatusBadgeClass(status: string, awaitingReview?: boolean, verificationStatus?: string): string {
  const s = String(status || '').toLowerCase();
  const vs = String(verificationStatus || '').toLowerCase();
  if (s === 'completed') {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
  if (awaitingReview) {
    return 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30';
  }
  if (vs === 'pending_verification' && !isTerminalStatus(s)) {
    return 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30';
  }
  if (s === 'query_required') {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
  }
  if (['rejected', 'failed', 'refunded', 'cancelled'].includes(s)) {
    return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';
  }
  if (['processing', 'assigned', 'under_review'].includes(s)) {
    return 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30';
  }
  return 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30';
}

export function getVerificationBadge(status?: string | null): { label: string; className: string } {
  switch (String(status || 'none').toLowerCase()) {
    case 'verified':
      return {
        label: 'Verified',
        className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
      };
    case 'pending_verification':
      return {
        label: 'Pending Verification',
        className: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
      };
    case 'rejected':
      return {
        label: 'Rejected (Needs Fix)',
        className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
      };
    default:
      return {
        label: 'Not Uploaded',
        className: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30',
      };
  }
}

export function formatSlaLabel(order: ManualFulfilmentOrder): { text: string; urgent: boolean; breached: boolean } {
  if (isTerminalStatus(order.status)) {
    return { text: 'Closed', urgent: false, breached: false };
  }
  if (order.sla_breached) {
    const mins = Math.abs(Number(order.sla_remaining_minutes || 0));
    const hrs = Math.floor(mins / 60);
    return {
      text: hrs > 0 ? `Overdue ${hrs}h ${mins % 60}m` : `Overdue ${mins}m`,
      urgent: true,
      breached: true,
    };
  }
  if (order.sla_remaining_minutes == null) {
    return { text: order.sla_due_at ? formatShortDateTime(order.sla_due_at) : 'No SLA', urgent: false, breached: false };
  }
  const mins = Math.max(0, Number(order.sla_remaining_minutes));
  const hrs = Math.floor(mins / 60);
  return {
    text: hrs > 0 ? `${hrs}h ${mins % 60}m left` : `${mins}m left`,
    urgent: mins <= 120,
    breached: false,
  };
}

export function formatCurrencyNaira(amount?: number | null): string {
  const n = Number(amount || 0);
  return `₦${n.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatShortDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('en-NG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatShortDate(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-NG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatCustomerReference(order: ManualFulfilmentOrder): string {
  if (order.masked_identifier) return order.masked_identifier;
  if (order.customer_name) return order.customer_name;
  return order.customer_id?.slice(0, 8) || '—';
}

export function formatOrderDateTimestamp(value?: string | null): number | null {
  if (!value) return null;
  const d = new Date(value.replace(' ', 'T'));
  const ms = d.getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function filterOrdersByDateRange(
  orders: ManualFulfilmentOrder[],
  dateFrom?: string,
  dateTo?: string
): ManualFulfilmentOrder[] {
  if (!dateFrom && !dateTo) return orders;
  const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
  const toTs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;
  return orders.filter(order => {
    const createdTs = formatOrderDateTimestamp(order.created_at);
    if (createdTs == null) return true;
    if (fromTs != null && !Number.isNaN(fromTs) && createdTs < fromTs) return false;
    if (toTs != null && !Number.isNaN(toTs) && createdTs > toTs) return false;
    return true;
  });
}

export function getProtectedDocUrl(url: string, download = false): string {
  if (!url) return '';
  if (!download) return url;
  return url.includes('?') ? `${url}&download=1` : `${url}?download=1`;
}

export function getNoteCategoryMeta(category?: string | null) {
  const c = String(category || 'general').toLowerCase();
  return NOTE_CATEGORY_OPTIONS.find(o => o.value === c) || NOTE_CATEGORY_OPTIONS[0];
}
