/**
 * @file usePWAInstall.ts
 * Multi-platform App Installation, Standalone Detection, Network Status & Controlled SW Update Hook
 * Supports:
 * - Android Direct Signed APK download + optional PWA install
 * - iPhone/iPad (iOS & iPadOS) Safari Add to Home Screen guided flow
 * - Windows / macOS Chromium beforeinstallprompt + honest manual browser guidance
 * - Controlled VitePWA service worker updates + online/offline monitoring
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { hasActiveAuthRecoveryFlow } from '../lib/recoveryState';
import { getAppBuildVersion, recordStartupDiagnostic } from '../lib/startupDiagnostics';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

export type AppPlatform = 'android' | 'ios' | 'windows' | 'macos' | 'other';
export type AppBrowser = 'safari' | 'chrome' | 'edge' | 'firefox' | 'samsung' | 'opera' | 'other';

export interface AndroidReleaseInfo {
  version_code: number;
  latest_version_code?: number;
  min_version_code?: number;
  version_name: string;
  download_url: string;
  sha256?: string;
  cert_sha256?: string;
  reinstall_required?: boolean;
  size_label: string;
  min_android: string;
  force_update: boolean;
  release_notes: string;
}

export interface AppVersionMetadata {
  available: boolean;
  android: AndroidReleaseInfo;
  pwa: {
    version: string;
  };
}

const DEFAULT_VERSION_METADATA: AppVersionMetadata = {
  available: true,
  android: {
    version_code: 3,
    latest_version_code: 3,
    min_version_code: 3,
    version_name: '1.0.2',
    download_url: '/downloads/hambaktech-v1.0.2.apk',
    size_label: '81 KB',
    min_android: 'Android 7.0+',
    force_update: true,
    reinstall_required: true,
    release_notes:
      'HAMBAKTECH v1.0.2: Full camera, microphone, speech dictation, notification, and media/file permission support on Android 7-15, improved offline recovery, and security hardening. One-time upgrade: download v1.0.2 first, uninstall the old app, then install v1.0.2 and log back in (all server-side account data, wallet balances, and history stay completely safe).',
  },
  pwa: {
    version: '1.0.4',
  },
};

const DISMISS_STORAGE_KEY = 'hambak_app_install_dismiss_until';

function detectPlatform(): AppPlatform {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && maxTouchPoints > 1)) {
    return 'ios';
  }
  if (/android/i.test(ua)) {
    return 'android';
  }
  if (/windows|win32|win64/i.test(ua)) {
    return 'windows';
  }
  if (/macintosh|mac os x/i.test(ua)) {
    return 'macos';
  }
  return 'other';
}

function detectBrowser(platform: AppPlatform): AppBrowser {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent || '';
  if (/samsungbrowser/i.test(ua)) return 'samsung';
  if (/edg|edga|edgios/i.test(ua)) return 'edge';
  if (/opr|opera|opios/i.test(ua)) return 'opera';
  if (/fxios|firefox/i.test(ua)) return 'firefox';
  if (/crios|chrome/i.test(ua)) return 'chrome';
  if (platform === 'ios' && /safari/i.test(ua)) return 'safari';
  if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) return 'safari';
  return 'other';
}

function checkIsAndroidAppShell(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /HambakTechAndroidApp/i.test(ua) || Boolean((window as any).HambakAndroidBridge);
}

function checkIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  if (checkIsAndroidAppShell()) return true;
  const displayStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = Boolean((window.navigator as any).standalone === true);
  return displayStandalone || iosStandalone;
}

export function usePWAInstall() {
  const [platform] = useState<AppPlatform>(() => detectPlatform());
  const [browser] = useState<AppBrowser>(() => detectBrowser(detectPlatform()));
  const [isAndroidAppShell, setIsAndroidAppShell] = useState<boolean>(() => checkIsAndroidAppShell());
  const [isStandalone, setIsStandalone] = useState<boolean>(() => checkIsStandalone());
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [needRefresh, setNeedRefresh] = useState<boolean>(false);
  const [bannerVisible, setBannerVisible] = useState<boolean>(false);
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [installingPwa, setInstallingPwa] = useState<boolean>(false);
  const [justInstalled, setJustInstalled] = useState<boolean>(false);
  const [versionInfo, setVersionInfo] = useState<AppVersionMetadata>(DEFAULT_VERSION_METADATA);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  const swRegistrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const lastUpdateCheckRef = useRef<number>(0);

  const checkServiceWorkerUpdate = useCallback(() => {
    const reg = swRegistrationRef.current;
    if (!reg) return;
    const now = Date.now();
    if (now - lastUpdateCheckRef.current < 60 * 1000) return;
    lastUpdateCheckRef.current = now;
    reg.update().catch(() => {});
  }, []);

  // Register Service Worker cleanly in production; in dev mode ensure stale SW caches are unregistered
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    if (!import.meta.env.PROD) {
      navigator.serviceWorker
        .getRegistrations()
        .then(regs => Promise.all(regs.map(r => r.unregister().catch(() => {}))))
        .catch(() => {});
      return;
    }

    let intervalId: number | undefined;
    const bootTimestamp = Date.now();
    const hadControllerAtBoot = Boolean(navigator.serviceWorker.controller);
    const currentBuildVersion = getAppBuildVersion();

    const querySwBuildVersion = (worker: ServiceWorker | null | undefined): Promise<string | null> => {
      return new Promise((resolve) => {
        if (!worker || typeof MessageChannel === 'undefined') {
          resolve(null);
          return;
        }
        try {
          const channel = new MessageChannel();
          const timer = window.setTimeout(() => resolve(null), 1500);
          channel.port1.onmessage = (evt) => {
            window.clearTimeout(timer);
            const ver = evt?.data?.buildVersion;
            resolve(typeof ver === 'string' ? ver : null);
          };
          worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
        } catch {
          resolve(null);
        }
      });
    };

    const onControllerChange = async () => {
      recordStartupDiagnostic('sw_controller_change', hadControllerAtBoot ? 'upgrade' : 'first_claim');
      const activeSw = navigator.serviceWorker.controller;
      const activeVersion = await querySwBuildVersion(activeSw);
      if (activeVersion) {
        recordStartupDiagnostic('sw_cache_version', activeVersion);
      }

      // If this page was freshly loaded with the matching build, do not reload or disrupt user
      if (!hadControllerAtBoot || !activeVersion || activeVersion === currentBuildVersion) {
        return;
      }

      if (hasActiveAuthRecoveryFlow()) {
        setNeedRefresh(true);
        return;
      }

      // When a newer SW build replaces an outdated cached shell (e.g. v1.0.1 -> v1.0.2),
      // perform at most ONE clean reload per SW version so returning users stop seeing stale UI.
      try {
        const reloadedForVer = localStorage.getItem('hambak_sw_reloaded_version') || '';
        if (reloadedForVer !== activeVersion && navigator.onLine && Date.now() - bootTimestamp < 60000) {
          localStorage.setItem('hambak_sw_reloaded_version', activeVersion);
          recordStartupDiagnostic('recovery_action', `sw_upgrade_reload:${activeVersion}`);
          window.location.reload();
          return;
        }
      } catch {
        // Fallback to non-disruptive prompt
      }
      setNeedRefresh(true);
    };

    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    if (!(window as any).__HAMBAK_SW_REGISTERED__) {
      (window as any).__HAMBAK_SW_REGISTERED__ = true;
      recordStartupDiagnostic('sw_register_start', `build:${currentBuildVersion}`);
      try {
        const updateSW = registerSW({
          immediate: true,
          onNeedRefresh() {
            setNeedRefresh(true);
          },
          onRegisteredSW(_swUrl, registration) {
            if (registration) {
              swRegistrationRef.current = registration;
              lastUpdateCheckRef.current = Date.now();
              recordStartupDiagnostic('sw_register_success', `scope:${registration.scope || '/'}`);
              void querySwBuildVersion(registration.active || navigator.serviceWorker.controller).then((ver) => {
                if (ver) recordStartupDiagnostic('sw_cache_version', ver);
              });
              registration.update().catch(() => {});
              intervalId = window.setInterval(() => {
                checkServiceWorkerUpdate();
              }, 15 * 60 * 1000);
            }
          },
          onRegisterError(err) {
            (window as any).__HAMBAK_SW_REGISTERED__ = false;
            recordStartupDiagnostic('sw_register_error', err ? String(err) : 'register_failed');
          },
        });
        updateSwRef.current = updateSW;
      } catch (err) {
        (window as any).__HAMBAK_SW_REGISTERED__ = false;
        recordStartupDiagnostic('sw_register_error', err instanceof Error ? err.message : 'register_exception');
      }
    }

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkServiceWorkerUpdate();
      }
    };
    const onOnlineSync = () => {
      checkServiceWorkerUpdate();
    };

    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('focus', onVisibilityOrFocus);
    window.addEventListener('online', onOnlineSync);

    return () => {
      if (intervalId) window.clearInterval(intervalId);
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('focus', onVisibilityOrFocus);
      window.removeEventListener('online', onOnlineSync);
    };
  }, [checkServiceWorkerUpdate]);

  // Capture browser beforeinstallprompt + display-mode + online/offline listeners
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
      setBannerVisible(false);
      setJustInstalled(true);
      setTimeout(() => setJustInstalled(false), 6000);
    };

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    const onDisplayModeChange = () => {
      setIsStandalone(checkIsStandalone());
      setIsAndroidAppShell(checkIsAndroidAppShell());
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    mediaQuery?.addEventListener?.('change', onDisplayModeChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      mediaQuery?.removeEventListener?.('change', onDisplayModeChange);
    };
  }, []);

  const refreshVersionMetadata = useCallback(async () => {
    if (typeof window === 'undefined') return;
    const cacheBust = `?_t=${Date.now()}`;
    const applyPayload = (raw: any): boolean => {
      const payload = raw?.android ? raw : raw?.data?.android ? raw.data : null;
      if (!payload?.android?.download_url) return false;
      setVersionInfo({
        available: payload.android.available !== false,
        android: {
          ...DEFAULT_VERSION_METADATA.android,
          ...payload.android,
        },
        pwa: payload.pwa || DEFAULT_VERSION_METADATA.pwa,
      });
      return true;
    };

    try {
      const res = await fetch(`/api/app/version${cacheBust}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
      });
      if (res.ok) {
        const data = await res.json();
        if (applyPayload(data)) return;
      }
    } catch {
      // Fallback to static metadata JSON
    }
    try {
      const resStatic = await fetch(`/downloads/app-version.json${cacheBust}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
      });
      if (resStatic.ok) {
        const dataStatic = await resStatic.json();
        applyPayload(dataStatic);
      }
    } catch {
      // Keep built-in defaults
    }
  }, []);

  // Fetch live Android APK / App version metadata on mount, reconnect, focus, visibility, and every 5 minutes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    void refreshVersionMetadata();
    const intervalId = window.setInterval(() => {
      void refreshVersionMetadata();
    }, 5 * 60 * 1000);
    const onRefresh = () => {
      if (document.visibilityState === 'visible') {
        void refreshVersionMetadata();
      }
    };
    const onOnlineRefreshVersion = () => {
      void refreshVersionMetadata();
    };
    window.addEventListener('online', onOnlineRefreshVersion);
    window.addEventListener('focus', onRefresh);
    document.addEventListener('visibilitychange', onRefresh);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', onOnlineRefreshVersion);
      window.removeEventListener('focus', onRefresh);
      document.removeEventListener('visibilitychange', onRefresh);
    };
  }, [refreshVersionMetadata]);

  // Smart non-intrusive delayed popup for un-installed visitors
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isStandalone || isAndroidAppShell) {
      setBannerVisible(false);
      return;
    }

    try {
      const dismissedUntil = Number(localStorage.getItem(DISMISS_STORAGE_KEY) || '0');
      if (dismissedUntil && Date.now() < dismissedUntil) {
        return;
      }
    } catch {
      // Ignore storage block
    }

    const timer = window.setTimeout(() => {
      if (!checkIsStandalone()) {
        setBannerVisible(true);
      }
    }, 3500);

    return () => window.clearTimeout(timer);
  }, [isStandalone, isAndroidAppShell]);

  const dismissBanner = useCallback((days: number = 7) => {
    setBannerVisible(false);
    try {
      const until = Date.now() + days * 24 * 60 * 60 * 1000;
      localStorage.setItem(DISMISS_STORAGE_KEY, String(until));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const openInstallModal = useCallback(() => {
    setBannerVisible(false);
    setModalOpen(true);
    void refreshVersionMetadata();
    checkServiceWorkerUpdate();
  }, [refreshVersionMetadata, checkServiceWorkerUpdate]);

  const closeInstallModal = useCallback((suppressDays?: number) => {
    setModalOpen(false);
    if (typeof suppressDays === 'number' && suppressDays > 0) {
      try {
        localStorage.setItem(
          DISMISS_STORAGE_KEY,
          String(Date.now() + suppressDays * 24 * 60 * 60 * 1000)
        );
      } catch {
        // Ignore storage errors
      }
    }
  }, []);

  const triggerPwaInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPrompt) return 'unavailable';
    setInstallingPwa(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
        setModalOpen(false);
        setBannerVisible(false);
      }
      return choice.outcome;
    } catch {
      return 'unavailable';
    } finally {
      setInstallingPwa(false);
    }
  }, [deferredPrompt]);

  const applyAppUpdate = useCallback(async () => {
    setNeedRefresh(false);
    if (updateSwRef.current) {
      await updateSwRef.current(true);
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  }, []);

  const dismissUpdatePrompt = useCallback(() => {
    setNeedRefresh(false);
  }, []);

  const canOneClickInstallPwa = Boolean(deferredPrompt);

  return {
    platform,
    browser,
    isAndroidAppShell,
    isStandalone,
    isOnline,
    needRefresh,
    bannerVisible,
    modalOpen,
    installingPwa,
    justInstalled,
    canOneClickInstallPwa,
    versionInfo,
    dismissBanner,
    openInstallModal,
    closeInstallModal,
    triggerPwaInstall,
    applyAppUpdate,
    dismissUpdatePrompt,
  };
}
