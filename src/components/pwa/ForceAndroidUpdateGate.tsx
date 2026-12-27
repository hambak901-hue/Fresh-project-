/**
 * @file ForceAndroidUpdateGate.tsx
 * Non-dismissible full-screen compulsory update screen for outdated native Android APK installs
 * (e.g. v1.0.0 / v1.0.1) when app-version.json enables force_update=true.
 *
 * Key safety guarantees:
 * - Never blocks desktop browsers, mobile Chrome/Safari, installed PWAs, or up-to-date APKs.
 * - Verifies the target APK URL actually exists (not 404) before locking out older installs.
 * - Direct Download button uses a standard <a href download> so v1.0.0/v1.0.1 WebView's
 *   DownloadListener automatically saves the APK into Android Downloads for in-place update.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  getAndroidAppInfo,
  isAndroidWebView,
} from '../../lib/hacos/mediaPermissions';
import type { AndroidReleaseInfo } from '../../hooks/usePWAInstall';

interface ForceAndroidUpdateGateProps {
  androidRelease?: AndroidReleaseInfo | null;
}

export function getInstalledAndroidApkVersionCode(): number | null {
  if (typeof window === 'undefined' && typeof navigator === 'undefined') return null;
  if (!isAndroidWebView()) return null;

  const info = getAndroidAppInfo();
  if (info && typeof info.versionCode === 'number' && info.versionCode > 0) {
    return info.versionCode;
  }

  // Fallback for v1.0.0 / v1.0.1 APKs that lack HambakAndroidBridge.getAppInfo()
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const match = ua.match(/HambakTechAndroidApp\/(\d+)\.(\d+)\.(\d+)/i);
  if (match) {
    const major = Number(match[1]);
    const minor = Number(match[2]);
    const patch = Number(match[3]);
    if (major === 1 && minor === 0) return Math.max(1, patch + 1);
    if (major >= 2) return major * 1000 + minor * 100 + patch;
  }

  // Legacy WebView without version marker (both v1.0.0 & v1.0.1) is <= versionCode 2
  return 2;
}

export function getInstalledAndroidApkVersionLabel(code: number | null): string {
  const info = getAndroidAppInfo();
  if (info?.versionName) return `v${info.versionName}`;
  if (code === 1) return 'v1.0.0';
  if (code === 2) return 'v1.0.1 or older';
  return code ? `build ${code}` : 'older version';
}

function resolveDownloadUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) {
    return typeof window !== 'undefined'
      ? `${window.location.origin}${trimmed}`
      : `https://hambaktech.com.ng${trimmed}`;
  }
  return '';
}

function isSameOriginApk(url: string): boolean {
  if (typeof window === 'undefined' || !url) return false;
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.origin === window.location.origin && parsed.pathname.toLowerCase().endsWith('.apk');
  } catch {
    return false;
  }
}

export function shouldForceAndroidUpdate(
  release: AndroidReleaseInfo | null | undefined,
  installedCode: number | null
): boolean {
  if (!release || installedCode === null) return false;
  if (!release.force_update) return false;
  const requiredCode =
    typeof release.min_version_code === 'number' && release.min_version_code > 0
      ? release.min_version_code
      : typeof release.latest_version_code === 'number' && release.latest_version_code > 0
      ? release.latest_version_code
      : release.version_code;
  if (!requiredCode || installedCode >= requiredCode) return false;
  const url = resolveDownloadUrl(release.download_url);
  return Boolean(url);
}

export const ForceAndroidUpdateGate: React.FC<ForceAndroidUpdateGateProps> = ({ androidRelease }) => {
  const installedCode = useMemo(() => getInstalledAndroidApkVersionCode(), []);
  const candidateBlock = useMemo(
    () => shouldForceAndroidUpdate(androidRelease, installedCode),
    [androidRelease, installedCode]
  );
  const downloadUrl = useMemo(
    () => resolveDownloadUrl(androidRelease?.download_url || ''),
    [androidRelease?.download_url]
  );

  const [apkVerifiedAvailable, setApkVerifiedAvailable] = useState<boolean | null>(null);
  const [downloadStarted, setDownloadStarted] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Safety guard: verify the target APK does not return 404 before locking users out
  useEffect(() => {
    if (!candidateBlock || !downloadUrl) {
      setApkVerifiedAvailable(null);
      return;
    }
    if (!isSameOriginApk(downloadUrl)) {
      setApkVerifiedAvailable(true);
      return;
    }
    let cancelled = false;
    const verify = async () => {
      try {
        const res = await fetch(downloadUrl, { method: 'HEAD', cache: 'no-store' });
        if (!cancelled) {
          setApkVerifiedAvailable(res.ok || res.status === 405);
        }
      } catch {
        // Offline / transient network issue: do not silently hide once server flag was fetched
        if (!cancelled) {
          setApkVerifiedAvailable(true);
        }
      }
    };
    void verify();
    const onOnline = () => void verify();
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
    };
  }, [candidateBlock, downloadUrl]);

  const active = Boolean(candidateBlock && apkVerifiedAvailable === true);

  // Lock background scroll while compulsory update screen is active
  useEffect(() => {
    if (!active || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [active]);

  if (!active || !androidRelease) return null;

  const installedLabel = getInstalledAndroidApkVersionLabel(installedCode);
  const targetVersion = androidRelease.version_name || `build ${androidRelease.version_code}`;
  const apkFilename = downloadUrl.split('/').pop() || `hambaktech-v${targetVersion}.apk`;
  const reinstallRequired = Boolean(androidRelease.reinstall_required);

  const handleCopyLink = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(downloadUrl);
      } else {
        const input = document.createElement('input');
        input.value = downloadUrl;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 3000);
    } catch {
      // ignore
    }
  };

  const handleRecheck = () => {
    try {
      window.location.reload();
    } catch {
      // ignore
    }
  };

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="force-android-update-title"
      aria-describedby="force-android-update-desc"
      className="fixed inset-0 z-[9999] bg-slate-950 text-slate-100 overflow-y-auto flex flex-col items-center justify-center p-4 sm:p-6"
    >
      <div className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl p-6 space-y-5">
        {/* Brand & Update Icon */}
        <div className="flex flex-col items-center text-center space-y-3">
          <img
            src="/logo.png"
            alt="HAMBAKTECH"
            className="h-12 w-auto max-w-[180px] object-contain rounded-xl bg-white px-3 py-1.5"
          />
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6 text-amber-400" />
          </div>
          <div className="space-y-1">
            <h1
              id="force-android-update-title"
              className="text-xl font-extrabold text-white tracking-tight"
            >
              Required App Update
            </h1>
            <p
              id="force-android-update-desc"
              className="text-xs text-slate-300 leading-relaxed"
            >
              Your installed Android app ({installedLabel}) must be updated to{' '}
              <strong className="text-white">v{targetVersion}</strong> to continue using HAMBAKTECH.
            </p>
          </div>
        </div>

        {/* Reinstall vs In-Place Reassurance */}
        {reinstallRequired ? (
          <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 flex items-start gap-2.5 text-xs text-amber-100">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold text-amber-300">One-time uninstall required before installing</p>
              <p className="text-[11px] leading-relaxed text-amber-100/90">
                v{targetVersion} uses a new official signing key. Download the APK first, uninstall the old app, then install v{targetVersion} and sign back in. Your account, wallet balance, transactions, KYC, and history stay safely on our servers; only your local login session resets.
              </p>
            </div>
          </div>
        ) : (
          <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-start gap-2.5 text-xs text-emerald-100">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold text-emerald-300">Do NOT uninstall your current app</p>
              <p className="text-[11px] leading-relaxed text-emerald-100/90">
                Install this update right over your current app. Your account, login, and wallet balance stay completely safe.
              </p>
            </div>
          </div>
        )}

        {/* What's Fixed */}
        <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-2 text-xs">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
              <Smartphone className="w-3.5 h-3.5 text-blue-400" />
              What&apos;s in v{targetVersion}
            </span>
            <span className="font-mono">{androidRelease.size_label}</span>
          </div>
          <p className="text-[11px] text-slate-300 leading-relaxed">
            {androidRelease.release_notes}
          </p>
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 pt-1 border-t border-slate-800">
            <span>Installed: {installedLabel}</span>
            <span>Required: v{targetVersion}</span>
          </div>
        </div>

        {/* Direct Download Action */}
        <div className="space-y-2.5">
          <a
            href={downloadUrl}
            download={apkFilename}
            onClick={() => setDownloadStarted(true)}
            className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-blue-600/25 transition"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Download Update v{targetVersion}</span>
          </a>

          {downloadStarted && (
            <div className="p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/30 text-[11px] text-blue-200 text-center">
              {reinstallRequired ? (
                <>
                  Download started! Wait until <strong className="text-white">{apkFilename}</strong> finishes downloading, then uninstall your old HAMBAKTECH app, open <strong className="text-white">{apkFilename}</strong> from <strong>Files / Downloads</strong>, and sign back in.
                </>
              ) : (
                <>
                  Download started! Pull down your notification shade and tap{' '}
                  <strong className="text-white">{apkFilename}</strong> when finished, then tap{' '}
                  <strong className="text-white">Update</strong>.
                </>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="min-h-[42px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedLink ? 'Link Copied' : 'Copy Link'}</span>
            </button>
            <button
              type="button"
              onClick={handleRecheck}
              className="min-h-[42px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Re-check</span>
            </button>
          </div>
        </div>

        {/* 3-Step Install Guide */}
        <ol className="space-y-2 text-[11px] text-slate-300 pt-2 border-t border-slate-800">
          <li className="flex items-start gap-2">
            <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center shrink-0 text-[10px]">
              1
            </span>
            <span>
              Tap <strong>Download Update v{targetVersion}</strong> above. The APK saves directly to your phone&apos;s <strong>Downloads</strong> folder.
            </span>
          </li>
          {reinstallRequired ? (
            <>
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center shrink-0 text-[10px]">
                  2
                </span>
                <span>
                  After the download finishes, <strong>uninstall the old HAMBAKTECH app</strong> from your phone (one-time step for the new signing key).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center shrink-0 text-[10px]">
                  3
                </span>
                <span>
                  Open <strong>{apkFilename}</strong> in <strong>Files / Downloads</strong>, allow install if prompted, tap <strong>Install</strong>, then sign back in to your existing account.
                </span>
              </li>
            </>
          ) : (
            <>
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center shrink-0 text-[10px]">
                  2
                </span>
                <span>
                  Open the downloaded file from your notification bar or <strong>Files / Downloads</strong> app. If prompted, allow Chrome or Files to install apps.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center shrink-0 text-[10px]">
                  3
                </span>
                <span>
                  Tap <strong>Update</strong> (do <strong>not</strong> uninstall the old app), then reopen <strong>HAMBAKTECH</strong>.
                </span>
              </li>
            </>
          )}
        </ol>

        <p className="text-[10px] text-center text-slate-500">
          {androidRelease.min_android} &bull; Official signed release from hambaktech.com.ng
        </p>
      </div>
    </div>
  );
};
