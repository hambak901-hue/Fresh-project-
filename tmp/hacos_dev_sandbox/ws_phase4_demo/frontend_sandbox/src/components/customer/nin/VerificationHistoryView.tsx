import React, { useMemo } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FileText,
  History,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  AdditionalServiceRequest,
  EnrolmentOrderItem,
  ModificationRequestItem,
  VerificationRecord,
} from '../../../types';
import { fallbackResultFilename, getResultTypeLabel } from '../../../lib/resultFormat';
import { getModificationStatusStyle } from '../ModificationSection';
import { getEnrolmentStatusStyle } from '../EnrolmentSection';
import { getAdditionalServiceStatusStyle } from '../AdditionalServicesSection';
import { IdentityHubCategory } from './types';

type HistoryTabId = 'instant' | 'nin_mod' | 'bvn_mod' | 'enrolment' | 'additional';

interface VerificationHistoryViewProps {
  history: VerificationRecord[];
  modHistory: ModificationRequestItem[];
  enrolmentHistory: EnrolmentOrderItem[];
  additionalHistory: AdditionalServiceRequest[];
  historyTabFilter: HistoryTabId;
  historySearch: string;
  historyLoading: boolean;
  pollingRef: string | null;
  loadingRecordId: string | null;
  loadingOfficialDocId: string | null;
  onChangeTab: (tab: HistoryTabId) => void;
  onChangeSearch: (q: string) => void;
  onRefresh: () => void;
  onPollInstantStatus: (idOrRef: string, isInternalManual: boolean) => void;
  onOpenInstantReport: (item: VerificationRecord) => void;
  onOfficialResultFile: (
    key: string,
    fileUrl: string,
    filename: string,
    mimeType: string,
    mode: 'preview' | 'download'
  ) => void;
  onDownloadHistorySummaryPdf: (item: VerificationRecord) => void;
  onSwitchWorkspace: (cat: IdentityHubCategory) => void;
}

function getInstantStatusClasses(status: string): string {
  const s = String(status || '').toLowerCase();
  if (s === 'completed') {
    return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25';
  }
  if (s === 'pending' || s === 'processing') {
    return 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25';
  }
  return 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/25';
}

export const VerificationHistoryView: React.FC<VerificationHistoryViewProps> = ({
  history,
  modHistory,
  enrolmentHistory,
  additionalHistory,
  historyTabFilter,
  historySearch,
  historyLoading,
  pollingRef,
  loadingRecordId,
  loadingOfficialDocId,
  onChangeTab,
  onChangeSearch,
  onRefresh,
  onPollInstantStatus,
  onOpenInstantReport,
  onOfficialResultFile,
  onDownloadHistorySummaryPdf,
  onSwitchWorkspace,
}) => {
  const kpiStats = useMemo(() => {
    const now = new Date();
    const curMonth = now.getMonth();
    const curYear = now.getFullYear();

    const isThisMonth = (iso?: string | null) => {
      if (!iso) return false;
      const d = new Date(iso);
      return !Number.isNaN(d.getTime()) && d.getMonth() === curMonth && d.getFullYear() === curYear;
    };

    const ninChecks = history.filter(item => {
      const k = String((item as any).service_key || '').toLowerCase();
      const t = String(item.type || '').toLowerCase();
      return !k.startsWith('bvn') && !t.includes('bvn');
    }).length;

    const bvnChecks = history.filter(item => {
      const k = String((item as any).service_key || '').toLowerCase();
      const t = String(item.type || '').toLowerCase();
      return k.startsWith('bvn') || t.includes('bvn');
    }).length;

    const phoneAndDemo = history.filter(item => {
      const k = String((item as any).service_key || '').toLowerCase();
      const t = String(item.type || '').toLowerCase();
      return k.includes('phone') || k.includes('demo') || t.includes('phone') || t.includes('demo');
    }).length;

    const totalRecords =
      history.length + modHistory.length + enrolmentHistory.length + additionalHistory.length;

    const thisMonthCount =
      history.filter(h => isThisMonth(h.created_at)).length +
      modHistory.filter(m => isThisMonth(m.created_at)).length +
      enrolmentHistory.filter(e => isThisMonth(e.created_at)).length +
      additionalHistory.filter(a => isThisMonth(a.created_at)).length;

    const completedCount =
      history.filter(h => String(h.status).toLowerCase() === 'completed').length +
      modHistory.filter(m => String(m.status).toLowerCase() === 'completed').length +
      enrolmentHistory.filter(e => String(e.status).toLowerCase() === 'completed').length +
      additionalHistory.filter(a => String(a.status).toLowerCase() === 'completed').length;

    return {
      totalRecords,
      ninChecks,
      bvnChecks,
      thisMonthCount,
      phoneAndDemo,
      modificationsCount: modHistory.length,
      enrolmentsCount: enrolmentHistory.length,
      clearanceCount: additionalHistory.length,
      completedCount,
    };
  }, [history, modHistory, enrolmentHistory, additionalHistory]);

  const ninMods = useMemo(
    () => modHistory.filter(m => m.identity_type !== 'BVN'),
    [modHistory]
  );
  const bvnMods = useMemo(
    () => modHistory.filter(m => m.identity_type === 'BVN'),
    [modHistory]
  );

  const tabs: Array<{ id: HistoryTabId; label: string; count: number }> = [
    { id: 'instant', label: 'Instant Verifications', count: history.length },
    { id: 'nin_mod', label: 'NIN Modifications', count: ninMods.length },
    { id: 'bvn_mod', label: 'BVN Modifications', count: bvnMods.length },
    { id: 'enrolment', label: 'NIN Enrolments', count: enrolmentHistory.length },
    { id: 'additional', label: 'Clearance & Additional', count: additionalHistory.length },
  ];

  return (
    <div className="no-print space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Verification History
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            All your past identity verification, modification, enrolment, and clearance records.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={historySearch}
              onChange={e => onChangeSearch(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && onRefresh()}
              placeholder="Search reference or number..."
              className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={historyLoading}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition"
            title="Refresh history"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${historyLoading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {/* KPI Stat Tiles (Reference 2x4 / 4x2 Grid) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            Total Records
          </span>
          <span className="text-xl font-extrabold font-mono text-slate-900 dark:text-white tabular-nums mt-1 block">
            {kpiStats.totalRecords}
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 block">
            {kpiStats.completedCount} completed
          </span>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            NIN Checks
          </span>
          <span className="text-xl font-extrabold font-mono text-slate-900 dark:text-white tabular-nums mt-1 block">
            {kpiStats.ninChecks}
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 block">
            NIN &amp; VNIN reports
          </span>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            BVN Checks
          </span>
          <span className="text-xl font-extrabold font-mono text-slate-900 dark:text-white tabular-nums mt-1 block">
            {kpiStats.bvnChecks}
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 block">
            Verify &amp; Retrieval
          </span>
        </div>

        <div className="rounded-2xl bg-gradient-to-br from-blue-800 via-blue-900 to-slate-900 text-white border border-blue-700/60 p-4 shadow-sm">
          <span className="text-[10px] font-bold uppercase tracking-wider text-blue-200 block">
            This Month
          </span>
          <span className="text-xl font-extrabold font-mono text-white tabular-nums mt-1 block">
            {kpiStats.thisMonthCount}
          </span>
          <span className="text-[11px] text-blue-200/90 mt-0.5 block">
            Active cycle volume
          </span>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            Phone &amp; Demo
          </span>
          <span className="text-lg font-extrabold font-mono text-slate-900 dark:text-white tabular-nums mt-1 block">
            {kpiStats.phoneAndDemo}
          </span>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            Modifications
          </span>
          <span className="text-lg font-extrabold font-mono text-slate-900 dark:text-white tabular-nums mt-1 block">
            {kpiStats.modificationsCount}
          </span>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            Enrolments
          </span>
          <span className="text-lg font-extrabold font-mono text-slate-900 dark:text-white tabular-nums mt-1 block">
            {kpiStats.enrolmentsCount}
          </span>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            Clearance &amp; IPE
          </span>
          <span className="text-lg font-extrabold font-mono text-slate-900 dark:text-white tabular-nums mt-1 block">
            {kpiStats.clearanceCount}
          </span>
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex items-center gap-1.5 p-1.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
        {tabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChangeTab(tab.id)}
            className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition inline-flex items-center gap-1.5 ${
              historyTabFilter === tab.id
                ? 'bg-blue-700 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <span>{tab.label}</span>
            <span
              className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded-md ${
                historyTabFilter === tab.id
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {/* Records List Container */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-6 shadow-xs space-y-3">
        {historyLoading &&
        ((historyTabFilter === 'instant' && history.length === 0) ||
          (historyTabFilter === 'enrolment' && enrolmentHistory.length === 0) ||
          (historyTabFilter === 'additional' && additionalHistory.length === 0)) ? (
          <div className="py-12 text-center space-y-2 text-xs text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto" />
            <span>Loading identity records...</span>
          </div>
        ) : historyTabFilter === 'instant' ? (
          history.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <History className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                No instant verification records found yet.
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Verified NIN, Phone, Demographic, VNIN, and BVN lookups appear here immediately.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {history.map(item => {
                const hasStoredOrOriginalPdf = Boolean(
                  (item as any).has_original_pdf ||
                    item.has_result_document ||
                    item.result_document?.file_url ||
                    item.result?.pdf_url
                );
                const officialPdfUrl =
                  item.result_document?.download_url ||
                  item.result_document?.file_url ||
                  (hasStoredOrOriginalPdf
                    ? item.result?.pdf_url || `/api/verification/record/${encodeURIComponent(item.id)}/pdf?download=1`
                    : null);
                const officialPdfName =
                  item.result_document?.original_name ||
                  `HAMBAK_VERIFY_${item.reference || item.id}.pdf`;
                const officialPdfMime = item.result_document?.mime_type || 'application/pdf';
                const isBvnHistoryRow =
                  String((item as any).service_key || '').toLowerCase().startsWith('bvn') ||
                  String(item.type || '').toLowerCase().includes('bvn');

                return (
                  <div
                    key={item.id}
                    className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                          {item.reference || item.id}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${getInstantStatusClasses(
                            item.status
                          )}`}
                        >
                          {item.status}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {new Date(item.created_at).toLocaleString('en-NG')}
                        </span>
                      </div>

                      <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                        <span>{item.type}</span>
                        <span className="text-slate-300 dark:text-slate-700">&middot;</span>
                        <span className="font-mono text-blue-700 dark:text-blue-400">{item.search_value}</span>
                      </div>

                      <div className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                        ₦{Number(item.cost || 0).toLocaleString('en-NG')}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                      {item.status === 'pending' &&
                        (item.fulfilment_mode === 'internal_manual' || item.provider === 'hambak_manual' ? (
                          <span className="px-2.5 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 text-[11px] font-semibold">
                            Manual Desk{item.sla_due_at ? ` · Due ${new Date(item.sla_due_at).toLocaleDateString('en-NG')}` : ''}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onPollInstantStatus(item.id || item.reference || '', false)}
                            disabled={pollingRef === (item.id || item.reference)}
                            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${pollingRef === (item.id || item.reference) ? 'animate-spin' : ''}`} />
                            <span>{pollingRef === (item.id || item.reference) ? 'Checking...' : 'Check Status'}</span>
                          </button>
                        ))}

                      {item.status === 'completed' && (
                        <>
                          <button
                            type="button"
                            onClick={() => onOpenInstantReport(item)}
                            disabled={loadingRecordId === item.id}
                            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition"
                          >
                            {loadingRecordId === item.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                            )}
                            <span>{loadingRecordId === item.id ? 'Loading...' : 'View Report'}</span>
                          </button>

                          {officialPdfUrl ? (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  onOfficialResultFile(
                                    `ver_preview_${item.id}`,
                                    officialPdfUrl,
                                    officialPdfName,
                                    officialPdfMime,
                                    'preview'
                                  )
                                }
                                disabled={loadingOfficialDocId === `ver_preview_${item.id}`}
                                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
                              >
                                {loadingOfficialDocId === `ver_preview_${item.id}` ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                                <span>Preview PDF</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onOfficialResultFile(
                                    `ver_res_${item.id}`,
                                    officialPdfUrl,
                                    officialPdfName,
                                    officialPdfMime,
                                    'download'
                                  )
                                }
                                disabled={loadingOfficialDocId === `ver_res_${item.id}`}
                                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
                              >
                                {loadingOfficialDocId === `ver_res_${item.id}` ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Download className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {item.result_document?.is_provider_issued === false ||
                                  item.result_document?.document_source === 'admin_uploaded'
                                    ? 'Result PDF'
                                    : 'Official PDF'}
                                </span>
                              </button>
                            </>
                          ) : isBvnHistoryRow ? (
                            <button
                              type="button"
                              onClick={() => onDownloadHistorySummaryPdf(item)}
                              disabled={loadingOfficialDocId === `ver_sum_${item.id}`}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
                            >
                              {loadingOfficialDocId === `ver_sum_${item.id}` ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              <span>Summary PDF</span>
                            </button>
                          ) : item.document_status_label ? (
                            <span
                              title={item.document_status_message || undefined}
                              className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-[11px] font-semibold"
                            >
                              {item.document_status_label}
                            </span>
                          ) : null}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : historyTabFilter === 'enrolment' ? (
          enrolmentHistory.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No NIN Enrolment orders found yet.
            </div>
          ) : (
            <div className="space-y-3">
              {enrolmentHistory.map(order => {
                const st = getEnrolmentStatusStyle(order.status);
                const hasResultPdf = Boolean(order.has_result_document && order.result_document?.file_url);
                return (
                  <div
                    key={order.id}
                    className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                          {order.order_number}
                        </span>
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${st.classes}`}>
                          {st.label}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {new Date(order.created_at).toLocaleString('en-NG')}
                        </span>
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {order.service_name}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-2 flex-wrap">
                        <span>{order.applicant_name}</span>
                        <span aria-hidden="true">&middot;</span>
                        <span className="font-mono">{order.applicant_phone_masked}</span>
                        <span aria-hidden="true">&middot;</span>
                        <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                          ₦{Number(order.customer_price).toLocaleString('en-NG')}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                      {hasResultPdf && order.result_document && (() => {
                        const docLabel = getResultTypeLabel(
                          order.result_document.mime_type,
                          order.result_document.original_name
                        );
                        const fileName = fallbackResultFilename(
                          `HAMBAK_ENROLMENT_${order.order_number}`,
                          order.result_document.mime_type,
                          order.result_document.original_name
                        );
                        return (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onOfficialResultFile(
                                  `enr_prev_${order.id}`,
                                  order.result_document!.file_url,
                                  fileName,
                                  order.result_document!.mime_type,
                                  'preview'
                                )
                              }
                              disabled={loadingOfficialDocId === `enr_prev_${order.id}`}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Preview</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onOfficialResultFile(
                                  `enr_dl_${order.id}`,
                                  order.result_document!.file_url,
                                  fileName,
                                  order.result_document!.mime_type,
                                  'download'
                                )
                              }
                              disabled={loadingOfficialDocId === `enr_dl_${order.id}`}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>
                                {order.result_document.is_provider_issued === false ||
                                order.result_document.document_source === 'admin_uploaded'
                                  ? `Result ${docLabel}`
                                  : `Official ${docLabel}`}
                              </span>
                            </button>
                          </>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => onSwitchWorkspace('enrolment')}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Open Tracker
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : historyTabFilter === 'additional' ? (
          additionalHistory.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No clearance or additional service requests found yet.
            </div>
          ) : (
            <div className="space-y-3">
              {additionalHistory.map(item => {
                const st = getAdditionalServiceStatusStyle(item.status);
                const hasResultPdf = Boolean(item.has_result_document && item.result_document?.file_url);
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                          {item.request_number}
                        </span>
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${st.badgeClass}`}>
                          {st.label}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {new Date(item.created_at).toLocaleString('en-NG')}
                        </span>
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {item.service_name}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-blue-700 dark:text-blue-400">{item.masked_identifier}</span>
                        <span aria-hidden="true">&middot;</span>
                        <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                          ₦{Number(item.customer_price).toLocaleString('en-NG')}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                      {!hasResultPdf && String(item.status || '').toLowerCase() === 'completed' && item.document_status_label && (
                        <span
                          title={item.document_status_message || undefined}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-[11px] font-semibold"
                        >
                          {item.document_status_label}
                        </span>
                      )}
                      {hasResultPdf && item.result_document && (() => {
                        const docLabel = getResultTypeLabel(
                          item.result_document.mime_type,
                          item.result_document.original_name
                        );
                        const fileName = fallbackResultFilename(
                          `HAMBAK_RESULT_${item.request_number}`,
                          item.result_document.mime_type,
                          item.result_document.original_name
                        );
                        return (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onOfficialResultFile(
                                  `add_prev_${item.id}`,
                                  item.result_document!.file_url,
                                  fileName,
                                  item.result_document!.mime_type,
                                  'preview'
                                )
                              }
                              disabled={loadingOfficialDocId === `add_prev_${item.id}`}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Preview</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onOfficialResultFile(
                                  `add_dl_${item.id}`,
                                  item.result_document!.file_url,
                                  fileName,
                                  item.result_document!.mime_type,
                                  'download'
                                )
                              }
                              disabled={loadingOfficialDocId === `add_dl_${item.id}`}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>
                                {item.result_document.is_provider_issued === false ||
                                item.result_document.document_source === 'admin_uploaded'
                                  ? `Result ${docLabel}`
                                  : `Official ${docLabel}`}
                              </span>
                            </button>
                          </>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => onSwitchWorkspace('additional')}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Open Tracker
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          (() => {
            const targetDomain = historyTabFilter === 'bvn_mod' ? 'BVN' : 'NIN';
            const scopedMods = targetDomain === 'BVN' ? bvnMods : ninMods;
            if (scopedMods.length === 0) {
              return (
                <div className="py-12 text-center text-xs text-slate-500">
                  No {targetDomain} modification requests found yet.
                </div>
              );
            }
            return (
              <div className="space-y-3">
                {scopedMods.map(item => {
                  const st = getModificationStatusStyle(item.status);
                  const hasResultPdf = Boolean(item.has_result_document && item.result_document?.file_url);
                  return (
                    <div
                      key={item.id}
                      className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                            {item.request_number}
                          </span>
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${st.classes}`}>
                            {st.label}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {new Date(item.created_at).toLocaleString('en-NG')}
                          </span>
                        </div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          {item.service_name}
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-blue-700 dark:text-blue-400">{item.masked_identifier}</span>
                          <span aria-hidden="true">&middot;</span>
                          <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                            ₦{Number(item.customer_price).toLocaleString('en-NG')}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap shrink-0">
                        {!hasResultPdf && String(item.status || '').toLowerCase() === 'completed' && item.document_status_label && (
                          <span
                            title={item.document_status_message || undefined}
                            className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-[11px] font-semibold"
                          >
                            {item.document_status_label}
                          </span>
                        )}
                        {hasResultPdf && item.result_document && (() => {
                          const docLabel = getResultTypeLabel(
                            item.result_document.mime_type,
                            item.result_document.original_name
                          );
                          const fileName = fallbackResultFilename(
                            `HAMBAK_RESULT_${item.request_number}`,
                            item.result_document.mime_type,
                            item.result_document.original_name
                          );
                          return (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  onOfficialResultFile(
                                    `mod_prev_${item.id}`,
                                    item.result_document!.file_url,
                                    fileName,
                                    item.result_document!.mime_type,
                                    'preview'
                                  )
                                }
                                disabled={loadingOfficialDocId === `mod_prev_${item.id}`}
                                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Preview</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onOfficialResultFile(
                                    `mod_dl_${item.id}`,
                                    item.result_document!.file_url,
                                    fileName,
                                    item.result_document!.mime_type,
                                    'download'
                                  )
                                }
                                disabled={loadingOfficialDocId === `mod_dl_${item.id}`}
                                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>
                                  {item.result_document.is_provider_issued === false ||
                                  item.result_document.document_source === 'admin_uploaded'
                                    ? `Result ${docLabel}`
                                    : `Official ${docLabel}`}
                                </span>
                              </button>
                            </>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => onSwitchWorkspace(targetDomain === 'BVN' ? 'bvn_mod' : 'nin_mod')}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Open Tracker
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()
        )}
      </div>
    </div>
  );
};
