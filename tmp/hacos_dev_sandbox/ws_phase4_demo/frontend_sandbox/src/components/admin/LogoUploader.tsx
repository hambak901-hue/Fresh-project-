import React, { useEffect, useRef, useState } from 'react';
import {
  UploadCloud,
  Smartphone,
  Laptop,
  Link as LinkIcon,
  CheckCircle2,
  AlertCircle,
  Trash2,
  Loader2,
  Save,
  Check,
  FileCheck,
  Sun,
  Moon,
  RefreshCw,
} from 'lucide-react';
import { api } from '../../lib/api';

interface LogoUploaderProps {
  currentLogoUrl: string;
  onLogoUpdated: (newLogoUrl: string) => void;
}

const ALLOWED_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const MAX_FILE_BYTES = 5 * 1024 * 1024;

const isSafePreviewInput = (val: string): boolean => {
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !/[\s"'<>]/.test(trimmed)) return true;
  return false;
};

export const LogoUploader: React.FC<LogoUploaderProps> = ({ currentLogoUrl, onLogoUpdated }) => {
  const normalizedCurrent = currentLogoUrl?.trim() || '/logo.png';
  const [sourceMode, setSourceMode] = useState<'device' | 'url'>('device');
  const [previewUrl, setPreviewUrl] = useState<string>(normalizedCurrent);
  const [previewError, setPreviewError] = useState<boolean>(false);
  const [previewMeta, setPreviewMeta] = useState<{ width: number; height: number } | null>(null);
  const [directUrl, setDirectUrl] = useState<string>('');
  const [selectedFile, setSelectedFile] = useState<{
    base64: string;
    name: string;
    mime: string;
    sizeKb: number;
    width: number;
    height: number;
  } | null>(null);

  const [uploading, setUploading] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!selectedFile && !directUrl.trim()) {
      setPreviewUrl(normalizedCurrent);
      setPreviewError(false);
    }
  }, [normalizedCurrent, selectedFile, directUrl]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setErrorMessage(null);
    setSuccessMessage(null);
    setPreviewError(false);

    if (file.size > MAX_FILE_BYTES) {
      setErrorMessage('Selected file exceeds maximum allowed size of 5MB.');
      e.target.value = '';
      return;
    }

    const mimeLower = (file.type || '').toLowerCase();
    const hasRasterExt = /\.(png|jpe?g|webp)$/i.test(file.name);
    if (!ALLOWED_MIMES.has(mimeLower) && !hasRasterExt) {
      setErrorMessage('Unsupported file format. Please upload a PNG, JPG, JPEG, or WebP logo image.');
      e.target.value = '';
      return;
    }
    if (/\.svg$/i.test(file.name) || /\.pdf$/i.test(file.name) || mimeLower === 'image/svg+xml' || mimeLower === 'application/pdf') {
      setErrorMessage('SVG and PDF files are blocked for security and rendering consistency. Upload PNG, JPG, or WebP.');
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const probe = new Image();
      probe.onload = () => {
        const w = probe.naturalWidth || 0;
        const h = probe.naturalHeight || 0;
        if (w < 24 || h < 16) {
          setErrorMessage(`Image dimensions (${w}x${h}px) are too small for crisp branding. Minimum 24x16px.`);
          return;
        }
        if (w > 4096 || h > 4096) {
          setErrorMessage(`Image dimensions (${w}x${h}px) exceed 4096x4096px limit.`);
          return;
        }
        setSelectedFile({
          base64: result,
          name: file.name,
          mime: ALLOWED_MIMES.has(mimeLower) ? mimeLower : 'image/png',
          sizeKb: Math.max(1, Math.round(file.size / 1024)),
          width: w,
          height: h,
        });
        setPreviewMeta({ width: w, height: h });
        setPreviewUrl(result);
        setPreviewError(false);
      };
      probe.onerror = () => {
        setErrorMessage('Could not decode selected image file. Please select a valid PNG, JPG, or WebP file.');
      };
      probe.src = result;
    };
    reader.onerror = () => {
      setErrorMessage('Failed to read file from device storage.');
    };
    reader.readAsDataURL(file);
  };

  const handleUploadAndSave = async () => {
    setUploading(true);
    setUploadProgress(20);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      let payload: {
        file_base64?: string;
        file_name?: string;
        mime_type?: string;
        image_url?: string;
      } = {};

      if (sourceMode === 'device') {
        if (!selectedFile) {
          throw new Error('Please select a PNG, JPG, or WebP image file from your device first.');
        }
        setUploadProgress(45);
        payload = {
          file_base64: selectedFile.base64,
          file_name: selectedFile.name,
          mime_type: selectedFile.mime,
        };
      } else {
        const cleanedUrl = directUrl.trim();
        if (!cleanedUrl) {
          throw new Error('Please enter an HTTPS, HTTP, or root-relative image URL.');
        }
        if (!isSafePreviewInput(cleanedUrl)) {
          throw new Error('Invalid logo URL. Use https://..., http://..., or a root-relative path like /uploads/logos/brand.png.');
        }
        setUploadProgress(45);
        payload = {
          image_url: cleanedUrl,
        };
      }

      setUploadProgress(70);
      const res = await api.uploadLogo(payload);

      setUploadProgress(100);
      if (res.success && res.logo_url) {
        setPreviewUrl(res.logo_url);
        setPreviewError(false);
        setSuccessMessage('Logo published and synchronized across website, portals, and settings.');
        setSelectedFile(null);
        setDirectUrl('');
        if (fileInputRef.current) fileInputRef.current.value = '';
        onLogoUpdated(res.logo_url);
        setTimeout(() => setSuccessMessage(null), 5000);
      } else {
        throw new Error(res.message || 'Failed to update logo');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Logo upload failed. Existing branding was preserved.');
      if (!selectedFile && !directUrl.trim()) {
        setPreviewUrl(normalizedCurrent);
      }
    } finally {
      setUploading(false);
      setTimeout(() => setUploadProgress(0), 1000);
    }
  };

  const handleResetToDefault = async () => {
    setUploading(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const res = await api.removeLogo();
      if (res.success) {
        const fallbackUrl = res.logo_url || '/logo.png';
        setPreviewUrl(fallbackUrl);
        setPreviewError(false);
        setPreviewMeta(null);
        setSelectedFile(null);
        setDirectUrl('');
        if (fileInputRef.current) fileInputRef.current.value = '';
        setSuccessMessage('Logo restored to official default /logo.png branding.');
        onLogoUpdated(fallbackUrl);
        setConfirmRemoveOpen(false);
        setTimeout(() => setSuccessMessage(null), 4000);
      } else {
        throw new Error(res.message || 'Failed to restore default logo');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to restore default logo.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-6 space-y-5 shadow-sm">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h4 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base flex items-center gap-2">
            <UploadCloud className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <span>Global Logo Uploader &amp; Brand Engine</span>
          </h4>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Upload a rectangular PNG, JPG, or WebP logo or set a verified URL. Syncs Website Management, Global Settings, Auth Portals, and Dashboards.
          </p>
        </div>

        {/* Source Toggle */}
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800 self-start lg:self-auto text-xs">
          <button
            type="button"
            onClick={() => {
              setSourceMode('device');
              setErrorMessage(null);
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition ${
              sourceMode === 'device'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Laptop className="w-3.5 h-3.5" />
            <Smartphone className="w-3.5 h-3.5" />
            <span>Local / Mobile Storage</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSourceMode('url');
              setErrorMessage(null);
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition ${
              sourceMode === 'url'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <LinkIcon className="w-3.5 h-3.5" />
            <span>Direct Image URL</span>
          </button>
        </div>
      </div>

      {/* Feedback Banners */}
      {errorMessage && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {successMessage && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Upload Progress Bar */}
      {uploading && uploadProgress > 0 && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-indigo-700 dark:text-indigo-300">
            <span>Validating &amp; publishing logo...</span>
            <span className="font-mono">{uploadProgress}%</span>
          </div>
          <div className="w-full bg-slate-200 dark:bg-slate-950 rounded-full h-2 overflow-hidden border border-slate-300 dark:border-slate-800">
            <div
              className="bg-indigo-600 dark:bg-indigo-500 h-2 rounded-full transition-all duration-300"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        </div>
      )}

      {/* Dual Light/Dark Rectangular Preview + Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Preview Cards (Light + Dark header simulation) */}
        <div className="lg:col-span-5 flex flex-col gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-600 dark:text-slate-400 font-semibold uppercase tracking-wider">
              Rectangular Live Preview
            </span>
            {previewMeta && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                {previewMeta.width} × {previewMeta.height}px
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
            {/* Light Mode Header Simulation */}
            <div className="rounded-xl bg-white border border-slate-200 p-3 flex flex-col gap-1.5 shadow-sm">
              <div className="flex items-center gap-1.5 text-[10px] font-medium text-slate-500">
                <Sun className="w-3 h-3 text-amber-500" />
                <span>Light Theme Header</span>
              </div>
              <div className="h-14 w-full rounded-lg bg-white border border-slate-100 px-2 flex items-center justify-center overflow-hidden">
                {!previewError ? (
                  <img
                    src={previewUrl}
                    alt="Light Theme Logo Preview"
                    className="h-11 w-auto max-w-full object-contain"
                    onLoad={(e) => {
                      const img = e.currentTarget;
                      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                        setPreviewMeta({ width: img.naturalWidth, height: img.naturalHeight });
                      }
                      setPreviewError(false);
                    }}
                    onError={() => setPreviewError(true)}
                  />
                ) : (
                  <span className="text-xs font-bold text-slate-700">Unable to load preview image</span>
                )}
              </div>
            </div>

            {/* Dark Mode Header Simulation */}
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 flex flex-col gap-1.5 shadow-inner">
              <div className="flex items-center gap-1.5 text-[10px] font-medium text-slate-400">
                <Moon className="w-3 h-3 text-indigo-400" />
                <span>Dark Theme Header (Crisp Plate)</span>
              </div>
              <div className="h-14 w-full rounded-lg bg-slate-900/90 border border-slate-800 px-2 flex items-center justify-center overflow-hidden">
                <div className="inline-flex items-center justify-center bg-white px-2.5 py-1 rounded-lg border border-slate-200 shadow-sm max-w-full">
                  {!previewError ? (
                    <img
                      src={previewUrl}
                      alt="Dark Theme Logo Preview"
                      className="h-9 w-auto max-w-[180px] object-contain"
                    />
                  ) : (
                    <span className="text-xs font-bold text-slate-800">Invalid Image</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <span
            className="text-[10px] text-slate-600 dark:text-slate-400 font-mono truncate block"
            title={previewUrl}
          >
            Active source: {previewUrl.startsWith('data:') ? `[Local upload pending save: ${selectedFile?.name || 'image'}]` : previewUrl}
          </span>
        </div>

        {/* Upload / URL Controls */}
        <div className="lg:col-span-7 space-y-3.5">
          {sourceMode === 'device' ? (
            <div className="space-y-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                onChange={handleFileChange}
                className="hidden"
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-500 dark:hover:border-indigo-500 rounded-xl p-6 text-center cursor-pointer bg-slate-50 dark:bg-slate-950/40 hover:bg-indigo-50/40 dark:hover:bg-slate-800/30 transition-all flex flex-col items-center justify-center gap-2"
              >
                <div className="p-2.5 rounded-full bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-500/20">
                  <UploadCloud className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Click to select a rectangular logo from Computer or Mobile Gallery
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Recommended ~3:1 horizontal ratio (transparent PNG/WebP or JPG, Max 5MB)
                  </p>
                </div>
              </button>

              {selectedFile && (
                <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/20 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span className="text-slate-900 dark:text-slate-200 font-medium truncate">{selectedFile.name}</span>
                    <span className="text-slate-600 dark:text-slate-400 font-mono shrink-0">
                      ({selectedFile.width}×{selectedFile.height} · {selectedFile.sizeKb} KB)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFile(null);
                      setPreviewUrl(normalizedCurrent);
                      setPreviewError(false);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="text-slate-600 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 font-medium shrink-0 transition"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <label className="text-xs text-slate-700 dark:text-slate-300 font-medium block">
                Direct Image URL (HTTPS, HTTP, or Root-Relative Path)
              </label>
              <div className="relative">
                <LinkIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                <input
                  type="text"
                  value={directUrl}
                  onChange={(e) => {
                    const next = e.target.value;
                    setDirectUrl(next);
                    setErrorMessage(null);
                    if (isSafePreviewInput(next)) {
                      setPreviewUrl(next.trim());
                      setPreviewError(false);
                    } else if (!next.trim()) {
                      setPreviewUrl(normalizedCurrent);
                      setPreviewError(false);
                    }
                  }}
                  placeholder="https://hambaktech.com.ng/uploads/logos/brand.png or /logo.png"
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-indigo-500 font-mono"
                />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Use a publicly reachable raster image URL or a path served from this domain (e.g. <span className="font-mono">/logo.png</span>).
              </p>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setConfirmRemoveOpen(true)}
              className="text-xs text-slate-600 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 flex items-center gap-1.5 transition py-1 font-medium"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reset to Default Logo</span>
            </button>

            <button
              type="button"
              onClick={handleUploadAndSave}
              disabled={uploading || (sourceMode === 'device' ? !selectedFile : !directUrl.trim())}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-2 shadow-sm transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>Save &amp; Publish Logo</span>
            </button>
          </div>
        </div>
      </div>

      {/* Confirmation Modal to Reset */}
      {confirmRemoveOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400">
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-bold text-slate-900 dark:text-white text-sm">Reset Logo to Default?</h4>
                <p className="text-xs text-slate-600 dark:text-slate-400">This restores the official /logo.png horizontal mark.</p>
              </div>
            </div>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              Are you sure you want to revert to the built-in HAMBAK TECH &amp; SERVICES default logo across the public website and dashboards?
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmRemoveOpen(false)}
                className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-medium transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleResetToDefault}
                disabled={uploading}
                className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 transition"
              >
                {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>Confirm Reset</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
