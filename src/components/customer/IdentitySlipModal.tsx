/**
 * @file IdentitySlipModal.tsx
 * Human-Readable Verification Report Viewer, Printer & PDF Exporter.
 * Displays strictly the actual identity fields returned by verification queries
 * (never fabricates fallback data), supports HAMBAKTECH branding, genuine PDF export,
 * and clean A4 print layout.
 */

import React, { useEffect, useState } from 'react';
import {
  Printer,
  Download,
  X,
  ShieldCheck,
  CheckCircle2,
  QrCode,
  Lock,
  Loader2,
  FileText,
  AlertCircle,
  Eye,
} from 'lucide-react';
import { useCms } from '../../context/CmsContext';
import {
  downloadVerificationReportPdf,
  extractVerificationReport,
  fetchVerificationPdfBlobUrl,
  printOfficialPdf,
} from '../../lib/pdfReport';

interface IdentitySlipModalProps {
  isOpen: boolean;
  onClose: () => void;
  record: any;
  slipType?: string;
}

export const IdentitySlipModal: React.FC<IdentitySlipModalProps> = ({
  isOpen,
  onClose,
  record,
}) => {
  const { branding } = useCms();
  const [downloading, setDownloading] = useState(false);
  const [photoLoadError, setPhotoLoadError] = useState(false);
  const [viewMode, setViewMode] = useState<'pdf' | 'details'>('pdf');
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [loadingPdfPreview, setLoadingPdfPreview] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const report = record ? extractVerificationReport(record) : null;

  useEffect(() => {
    setPhotoLoadError(false);
    setPdfError(null);
  }, [isOpen, report?.photo, report?.reference]);

  useEffect(() => {
    if (!isOpen || !record || !report) {
      return;
    }
    if (!report.hasOriginalPdf) {
      setViewMode('details');
      setPdfBlobUrl(prev => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }

    setViewMode('pdf');
    let cancelled = false;
    let activeBlob: string | null = null;
    setLoadingPdfPreview(true);
    setPdfError(null);

    fetchVerificationPdfBlobUrl(record)
      .then(res => {
        if (cancelled) {
          if (res.blobUrl.startsWith('blob:')) URL.revokeObjectURL(res.blobUrl);
          return;
        }
        activeBlob = res.blobUrl;
        setPdfBlobUrl(prev => {
          if (prev && prev.startsWith('blob:') && prev !== res.blobUrl) {
            URL.revokeObjectURL(prev);
          }
          return res.blobUrl;
        });
      })
      .catch((err: any) => {
        if (cancelled) return;
        setPdfError(err?.message || 'Unable to load the official PDF document preview.');
        setPdfBlobUrl(null);
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingPdfPreview(false);
        }
      });

    return () => {
      cancelled = true;
      if (activeBlob && activeBlob.startsWith('blob:')) {
        URL.revokeObjectURL(activeBlob);
      }
    };
  }, [isOpen, record?.id, record?.reference, report?.hasOriginalPdf, report?.previewUrl, report?.pdfUrl, report?.pdfBase64]);

  if (!isOpen || !record || !report) return null;

  const companyName = branding?.company_name || 'HAMBAK TECH & SERVICES';

  const handlePrint = async () => {
    if (report.hasOriginalPdf && viewMode === 'pdf') {
      setPdfError(null);
      try {
        await printOfficialPdf(record, pdfBlobUrl);
      } catch (err: any) {
        setPdfError(err?.message || 'Unable to print the official PDF slip.');
      }
      return;
    }
    window.print();
  };

  const handleDownloadPdf = async () => {
    setDownloading(true);
    setPdfError(null);
    try {
      await downloadVerificationReportPdf(record, companyName, {
        allowGeneratedSummaryFallback: report.isBvnReport && !report.hasOriginalPdf,
      });
    } catch (err: any) {
      setPdfError(err?.message || 'Failed to download official PDF slip.');
    } finally {
      setDownloading(false);
    }
  };

  const detailFields: Array<{ label: string; value: string | null; mono?: boolean }> = [
    { label: 'First Name', value: report.firstName },
    { label: 'Middle Name', value: report.middleName },
    { label: 'Surname', value: report.surname },
    { label: 'Bank Verification Number (BVN)', value: report.bvn, mono: true },
    { label: 'National Identity Number (NIN)', value: report.nin, mono: true },
    { label: 'Date of Birth', value: report.dateOfBirth, mono: true },
    { label: 'Gender', value: report.gender },
    { label: 'Phone Number', value: report.phoneNumber, mono: true },
    { label: 'Email Address', value: report.email },
    { label: 'Address / Location', value: [report.address, report.lga, report.state].filter(Boolean).join(', ') || null },
    { label: 'Nationality', value: report.nationality },
    { label: 'Enrollment Bank', value: report.enrollmentBank },
    { label: 'Enrollment Branch', value: report.enrollmentBranch },
    { label: 'Account Level', value: report.levelOfAccount },
    { label: 'Watchlisted', value: report.watchListed },
    { label: 'Marital Status', value: report.maritalStatus },
    { label: 'Name on Card', value: report.nameOnCard },
    { label: 'Registration Date', value: report.registrationDate, mono: true },
    { label: 'Tracking Reference', value: report.trackingId, mono: true },
  ].filter(item => Boolean(item.value));

  return (
    <div className="print-modal-backdrop fixed inset-0 z-50 flex items-start sm:items-center justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-sm overflow-y-auto">
      <div className="relative w-full max-w-4xl max-h-[94dvh] sm:max-h-[92vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden my-auto print-only-area">
        {/* Top Control Bar */}
        <div className="no-print shrink-0 flex flex-wrap items-center justify-between gap-2 px-3.5 sm:px-6 py-3 sm:py-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="font-bold text-slate-900 dark:text-white uppercase tracking-wide truncate">
              {report.slipTypeName}
            </span>
            <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 font-mono text-[10px] font-bold">
              {report.status}
            </span>
            <span
              className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                report.hasOriginalPdf
                  ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20'
                  : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20'
              }`}
            >
              {report.hasOriginalPdf
                ? report.isProviderIssued
                  ? 'Original Provider PDF'
                  : 'Verified Official PDF'
                : 'Biodata Summary'}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {report.hasOriginalPdf && (
              <div className="flex rounded-xl bg-slate-200/80 dark:bg-slate-800 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('pdf')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold transition ${
                    viewMode === 'pdf'
                      ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Official PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('details')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold transition ${
                    viewMode === 'details'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Details</span>
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => void handlePrint()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-semibold transition"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            {(report.hasOriginalPdf || report.isBvnReport) && (
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={downloading}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-bold transition shadow-sm"
              >
                {downloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                <span>
                  {downloading
                    ? 'Preparing PDF...'
                    : report.hasOriginalPdf
                    ? 'Download Official PDF'
                    : 'Download BVN Summary PDF'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800 transition"
              aria-label="Close report"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {pdfError && (
          <div className="no-print px-4 sm:px-6 py-2.5 bg-red-50 dark:bg-red-950/50 border-b border-red-200 dark:border-red-900/60 flex items-center gap-2 text-xs text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{pdfError}</span>
          </div>
        )}

        {/* Modal Body: Official PDF Iframe Preview OR Verified Biodata Details */}
        <div className="p-4 sm:p-6 space-y-6 overflow-y-auto flex-1">
          {report.hasOriginalPdf && viewMode === 'pdf' ? (
            <div className="no-print h-[68vh] min-h-[420px] rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 overflow-hidden flex items-center justify-center">
              {loadingPdfPreview ? (
                <div className="flex flex-col items-center gap-3 text-slate-600 dark:text-slate-300 text-xs">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                  <span>Loading authentic official PDF slip...</span>
                </div>
              ) : pdfBlobUrl ? (
                <iframe
                  src={pdfBlobUrl}
                  title={`Official Slip ${report.reference}`}
                  className="w-full h-full border-0 bg-white"
                />
              ) : (
                <div className="p-6 text-center space-y-3 max-w-md">
                  <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {pdfError || 'Unable to preview the official PDF inline. Use Download Official PDF or switch to Details.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setViewMode('details')}
                    className="px-3.5 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200"
                  >
                    View Verified Details
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-6">
              {/* Report Brand Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-blue-600/10 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400 flex items-center justify-center border border-blue-600/20 shrink-0">
                    <ShieldCheck className="w-6 h-6" />
                  </div>
                  <div>
                    <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white uppercase tracking-wide">
                      {companyName}
                    </h2>
                    <p className="text-xs font-semibold text-blue-700 dark:text-blue-400">
                      {report.isBvnReport ? 'Bank Verification Number (BVN) Report' : 'NIN Digital Identity Verification Report'} &bull; {report.slipTypeName}
                    </p>
                  </div>
                </div>
                <div className="text-left sm:text-right text-[11px]">
                  <div className="text-slate-500 dark:text-slate-400 uppercase font-semibold">Transaction Reference</div>
                  <div className="font-mono font-bold text-slate-900 dark:text-white">{report.reference}</div>
                </div>
              </div>

              {/* Portrait + Key Identity Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 items-start">
                {report.photo && !photoLoadError ? (
                  <div className="sm:col-span-4 flex flex-col items-center gap-3">
                    <div className="w-32 h-40 rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-sm">
                      <img
                        src={report.photo}
                        alt={report.fullName || 'Verified Subject Photograph'}
                        className="w-full h-full object-cover"
                        onError={() => setPhotoLoadError(true)}
                      />
                    </div>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-700 dark:text-emerald-400 font-bold">
                      Returned Portrait
                    </span>
                  </div>
                ) : (
                  <div className="sm:col-span-4 flex flex-col items-center justify-center gap-2 p-5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/50 text-center">
                    <FileText className="w-8 h-8 text-slate-400" />
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {photoLoadError ? 'Returned portrait image unavailable' : 'No portrait returned for this slip query'}
                    </span>
                  </div>
                )}

                <div className="sm:col-span-8 space-y-4">
                  {report.fullName && (
                    <div>
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400">
                        Full Name
                      </span>
                      <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                        {report.fullName}
                      </h3>
                    </div>
                  )}

                  {detailFields.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      {detailFields.map(field => (
                        <div
                          key={field.label}
                          className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                        >
                          <div className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">
                            {field.label}
                          </div>
                          <div
                            className={`text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 break-words ${
                              field.mono ? 'font-mono' : ''
                            }`}
                          >
                            {field.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                      Verification completed. Reference: <span className="font-mono font-bold">{report.reference}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Footer Metadata & Legal Disclaimer */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                  <div className="flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Verification Timestamp: {report.verifiedAt}</span>
                  </div>
                  <div className="flex items-center gap-1.5 font-mono">
                    <QrCode className="w-3.5 h-3.5 text-slate-500" />
                    <span>Ref: {report.reference}</span>
                  </div>
                </div>
                <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                  <strong>Verification Notice:</strong>{' '}
                  {report.isBvnReport
                    ? report.hasOriginalPdf
                      ? 'This view shows the verified BVN identity fields returned for your query. Use Official PDF to view or download your official BVN slip document.'
                      : 'This summary displays the verified BVN biodata returned for your request. Click Download BVN Summary PDF to save a formatted HAMBAKTECH verification report.'
                    : report.hasOriginalPdf
                    ? 'This document shows the verified identity fields returned for your query. Use Official PDF to view or download your official NIMC slip document with embedded QR codes and standard layout.'
                    : 'This view displays the verified identity fields returned by the provider. The provider did not issue a downloadable PDF slip for this request.'}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
