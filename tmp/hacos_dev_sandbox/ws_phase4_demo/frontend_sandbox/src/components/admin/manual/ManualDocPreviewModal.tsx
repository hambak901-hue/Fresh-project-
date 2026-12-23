import React, { useEffect, useState } from 'react';
import { AlertCircle, Download, FileText, Loader2, Shield, X } from 'lucide-react';
import { api } from '../../../lib/api';
import { getProtectedDocUrl } from './manualUtils';

export interface PreviewDocRequest {
  title: string;
  fileName: string;
  mimeType?: string;
  url: string;
  downloadUrl?: string;
}

interface ManualDocPreviewModalProps {
  doc: PreviewDocRequest | null;
  onClose: () => void;
}

export function ManualDocPreviewModal({ doc, onClose }: ManualDocPreviewModalProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    if (!doc?.url) {
      setBlobUrl(null);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    setBlobUrl(null);

    api
      .fetchProtectedDocumentBlob(doc.url)
      .then(url => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setBlobUrl(url);
      })
      .catch((err: any) => {
        if (active) {
          setError(err?.message || 'Unable to load protected document preview.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [doc?.url]);

  if (!doc) return null;

  const lowerMime = String(doc.mimeType || '').toLowerCase();
  const lowerName = String(doc.fileName || '').toLowerCase();
  const isPdf = lowerMime.includes('pdf') || lowerName.endsWith('.pdf');
  const isImage =
    lowerMime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp)$/i.test(lowerName);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const targetUrl = doc.downloadUrl || getProtectedDocUrl(doc.url, true);
      await api.downloadProtectedFile(targetUrl, doc.fileName || 'document');
    } catch (err: any) {
      setError(err?.message || 'Failed to download protected file.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-doc-preview-title"
    >
      <div className="w-full max-w-4xl max-h-[90vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-950/60">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 id="manual-doc-preview-title" className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {doc.title}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate flex items-center gap-1.5">
                <Shield className="w-3 h-3 text-emerald-500 shrink-0" />
                <span>Authenticated Private Stream &bull; {doc.fileName}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading}
              className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold flex items-center gap-1.5 transition disabled:opacity-50"
            >
              {downloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Download</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition"
              aria-label="Close document preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-[360px] bg-slate-100 dark:bg-slate-950 flex items-center justify-center overflow-auto p-3 sm:p-5">
          {loading ? (
            <div className="flex flex-col items-center gap-2 text-slate-500 dark:text-slate-400">
              <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
              <span className="text-xs font-medium">Decrypting &amp; streaming protected document...</span>
            </div>
          ) : error ? (
            <div className="max-w-md text-center space-y-3 p-6 bg-white dark:bg-slate-900 rounded-2xl border border-rose-500/30">
              <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
              <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{error}</p>
              <button
                type="button"
                onClick={handleDownload}
                className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download File Instead</span>
              </button>
            </div>
          ) : blobUrl && isImage ? (
            <img
              src={blobUrl}
              alt={doc.fileName}
              className="max-w-full max-h-[72vh] object-contain rounded-xl shadow-lg border border-slate-200 dark:border-slate-800"
            />
          ) : blobUrl && isPdf ? (
            <iframe
              src={blobUrl}
              title={doc.fileName}
              className="w-full h-[72vh] rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
            />
          ) : blobUrl ? (
            <div className="text-center space-y-3 p-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
              <FileText className="w-10 h-10 text-blue-500 mx-auto" />
              <p className="text-xs text-slate-700 dark:text-slate-300">
                Inline preview is not supported for this file format ({doc.mimeType || 'binary'}).
              </p>
              <button
                type="button"
                onClick={handleDownload}
                className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download {doc.fileName}</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
