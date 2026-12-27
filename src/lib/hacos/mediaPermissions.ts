/**
 * @file src/lib/hacos/mediaPermissions.ts
 * Honest, browser- & Android-aware microphone, camera, media, and notification permission utilities.
 * Supports both mobile browsers (Chrome/Safari/PWA) and the HAMBAKTECH native Android WebView shell
 * (detecting legacy v1.0.0/v1.0.1 APKs lacking onPermissionRequest vs v1.0.2+ with HambakAndroidBridge).
 * Never fakes granted permissions or bypasses device security.
 */

export type MediaKind = 'microphone' | 'camera';
export type AndroidBridgePermissionKind = 'camera' | 'microphone' | 'notifications' | 'media' | 'storage' | 'all';
export type PermissionCheckState = 'granted' | 'denied' | 'prompt' | 'unsupported' | 'insecure';

export interface MediaPermissionResult {
  ok: boolean;
  state: PermissionCheckState;
  stream?: MediaStream;
  errorCode?: string;
  title: string;
  message: string;
  instructions?: string[];
  canOpenSettings?: boolean;
}

export interface HambakAndroidBridgeLike {
  getAppInfo?: () => string;
  getPermissionStatuses?: () => string;
  requestPermission?: (kind: string) => void;
  openAppSettings?: () => void;
}

export interface AndroidAppInfo {
  platform: 'android';
  versionName?: string;
  versionCode?: number;
  sdkInt?: number;
  supportsPermissionRequest?: boolean;
  supportsRuntimeBridge?: boolean;
}

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

export function getAndroidBridge(): HambakAndroidBridgeLike | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as any).HambakAndroidBridge;
  return bridge && typeof bridge === 'object' ? (bridge as HambakAndroidBridgeLike) : null;
}

export function isAndroidWebView(): boolean {
  if (typeof window === 'undefined' && typeof navigator === 'undefined') return false;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return (
    /HambakTechAndroidApp/i.test(ua) ||
    Boolean(getAndroidBridge()) ||
    (/android/i.test(ua) && /;\s*wv\)/i.test(ua))
  );
}

export function getAndroidAppInfo(): AndroidAppInfo | null {
  const bridge = getAndroidBridge();
  if (!bridge?.getAppInfo) return null;
  try {
    const parsed = JSON.parse(bridge.getAppInfo() || '{}');
    if (parsed && typeof parsed === 'object') {
      return parsed as AndroidAppInfo;
    }
  } catch {
    // ignore malformed bridge JSON
  }
  return null;
}

export function hasNativePermissionBridge(): boolean {
  const bridge = getAndroidBridge();
  return Boolean(bridge && typeof bridge.requestPermission === 'function');
}

export function isLegacyAndroidApkWithoutWebPermissions(): boolean {
  if (!isAndroidWebView()) return false;
  const info = getAndroidAppInfo();
  if (info?.supportsPermissionRequest === true) return false;
  // v1.0.0 and v1.0.1 APKs do not implement WebChromeClient.onPermissionRequest or getAppInfo
  return !hasNativePermissionBridge();
}

export function canOpenAndroidAppSettings(): boolean {
  const bridge = getAndroidBridge();
  return Boolean(bridge && typeof bridge.openAppSettings === 'function');
}

export function openAndroidAppSettings(): boolean {
  const bridge = getAndroidBridge();
  if (!bridge?.openAppSettings) return false;
  try {
    bridge.openAppSettings();
    return true;
  } catch {
    return false;
  }
}

export function getAndroidPermissionStatuses(): Record<string, PermissionCheckState> | null {
  const bridge = getAndroidBridge();
  if (!bridge?.getPermissionStatuses) return null;
  try {
    const parsed = JSON.parse(bridge.getPermissionStatuses() || '{}');
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, PermissionCheckState>;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Triggers the native Android OS permission dialog via HambakAndroidBridge (APK v1.0.2+).
 * Resolves with the updated permission status map once the user responds (or times out safely).
 */
export function requestAndroidNativePermission(
  kind: AndroidBridgePermissionKind,
  timeoutMs = 20000
): Promise<Record<string, PermissionCheckState> | null> {
  const bridge = getAndroidBridge();
  const requestFn = bridge?.requestPermission;
  if (!requestFn || typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    let settled = false;
    const prevHandler = (window as any).__hambakOnAndroidPermissionResult;
    const finish = (statuses: Record<string, PermissionCheckState> | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      (window as any).__hambakOnAndroidPermissionResult = prevHandler;
      resolve(statuses);
    };
    const timer = window.setTimeout(() => {
      finish(getAndroidPermissionStatuses());
    }, timeoutMs);

    (window as any).__hambakOnAndroidPermissionResult = (resKind: string, statuses: Record<string, PermissionCheckState>) => {
      if (typeof prevHandler === 'function') {
        try {
          prevHandler(resKind, statuses);
        } catch {
          // ignore
        }
      }
      finish(statuses || getAndroidPermissionStatuses());
    };

    try {
      requestFn.call(bridge, kind);
    } catch {
      finish(null);
    }
  });
}

export function isMediaSecureContext(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.isSecureContext) return true;
  const host = window.location?.hostname || '';
  return host === 'localhost' || host === '127.0.0.1';
}

export function getBlockedInstructions(kind: MediaKind): string[] {
  const label = kind === 'microphone' ? 'Microphone' : 'Camera';
  if (isAndroidWebView()) {
    if (isLegacyAndroidApkWithoutWebPermissions()) {
      return [
        `Your installed HAMBAKTECH Android app (v1.0.1 or older) does not yet enable in-app ${label.toLowerCase()} prompts.`,
        `Install the updated HAMBAKTECH Android app (v1.0.2+), or open https://hambaktech.com.ng directly in Chrome on Android.`,
        kind === 'camera'
          ? 'In this older build, you can still tap "Use Device Camera / Picker" or "Gallery / Photos" to attach photos.'
          : 'In this older build, open hambaktech.com.ng in Chrome for live voice dictation or voice note recording.',
      ];
    }
    return [
      `Tap "Open App Settings" below, or go to Android Settings → Apps → HAMBAKTECH → Permissions → ${label} → Allow while using the app.`,
      'Return to the app after enabling the permission and tap Try Again.',
      kind === 'camera'
        ? 'You can also tap "Use Device Camera / Picker" to upload photos directly.'
        : 'You can also attach an audio file from your device if you prefer not to record live.',
    ];
  }
  if (isAndroidDevice()) {
    return [
      `In Chrome on Android: tap the tune/lock icon left of the address bar → Permissions → ${label} → Allow, then reload.`,
      `If ${label} is missing or still blocked: open Android Settings → Apps → Chrome (or HAMBAKTECH App) → Permissions → ${label} → Allow while using the app.`,
      kind === 'microphone'
        ? 'If you are using the installed HAMBAKTECH Android app instead of Chrome, update/reinstall the latest app build with microphone permission enabled, or open hambaktech.com.ng in Chrome.'
        : 'You can also tap "Take Photo" to use the native Android camera picker directly.',
    ];
  }
  return [
    `Click the lock/settings icon in your browser address bar → Site settings → ${label} → Allow.`,
    `If blocked at the OS level, check System Settings → Privacy & Security → ${label} and enable access for your browser.`,
    'Reload the page after updating permission settings and try again.',
  ];
}

export async function queryMediaPermissionState(kind: MediaKind): Promise<PermissionCheckState> {
  if (!isMediaSecureContext()) return 'insecure';
  if (isLegacyAndroidApkWithoutWebPermissions()) return 'unsupported';
  const nativeStatuses = getAndroidPermissionStatuses();
  if (nativeStatuses && (nativeStatuses[kind] === 'granted' || nativeStatuses[kind] === 'denied' || nativeStatuses[kind] === 'prompt')) {
    return nativeStatuses[kind];
  }
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'unsupported';
  }
  if (!navigator.permissions?.query) return 'prompt';
  try {
    const status = await navigator.permissions.query({ name: kind as PermissionName });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
    return 'prompt';
  } catch {
    // Some browsers (e.g. Safari/older Android WebViews) throw TypeError for 'microphone'/'camera'
    return 'prompt';
  }
}

export function formatMediaError(kind: MediaKind, err: any, priorState: PermissionCheckState = 'prompt'): MediaPermissionResult {
  const label = kind === 'microphone' ? 'Microphone' : 'Camera';
  const name = String(err?.name || err?.error || '');

  if (priorState === 'insecure' || name === 'SecurityError' || !isMediaSecureContext()) {
    return {
      ok: false,
      state: 'insecure',
      errorCode: 'INSECURE_CONTEXT',
      title: `${label} requires a secure HTTPS connection`,
      message: `${label} access is blocked by the browser because this page is not running over HTTPS.`,
      instructions: [
        'Open https://hambaktech.com.ng directly over HTTPS.',
        'Do not use an embedded HTTP frame or untrusted browser preview.',
      ],
    };
  }

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'not-allowed' || name === 'service-not-allowed') {
    const permanentlyBlocked = priorState === 'denied';
    return {
      ok: false,
      state: 'denied',
      errorCode: name || 'NotAllowedError',
      title: permanentlyBlocked ? `${label} access is blocked in settings` : `${label} permission was denied`,
      message: permanentlyBlocked
        ? `${label} access is currently blocked for this site. Re-enable it in your browser or Android app settings to use it.`
        : `${label} permission was not granted. When prompted, tap "Allow" to enable ${label.toLowerCase()} access.`,
      instructions: getBlockedInstructions(kind),
      canOpenSettings: canOpenAndroidAppSettings(),
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'audio-capture') {
    return {
      ok: false,
      state: 'unsupported',
      errorCode: name || 'NotFoundError',
      title: `No ${label.toLowerCase()} detected`,
      message: `No working ${label.toLowerCase()} device was found on this device or browser.`,
      instructions: kind === 'camera'
        ? ['Use "Gallery / Photos" or "Attach File" to upload an existing photo or document.']
        : ['Check that your microphone or headset is connected, or type your message / attach an audio file instead.'],
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      ok: false,
      state: 'denied',
      errorCode: name,
      title: `${label} is busy`,
      message: `Another app or browser tab is currently using your ${label.toLowerCase()}. Close it and try again.`,
    };
  }

  if (name === 'OverconstrainedError') {
    return {
      ok: false,
      state: 'unsupported',
      errorCode: name,
      title: `${label} settings unsupported`,
      message: `Your device could not satisfy the requested ${label.toLowerCase()} configuration.`,
    };
  }

  return {
    ok: false,
    state: 'unsupported',
    errorCode: name || 'UNKNOWN_MEDIA_ERROR',
    title: `Could not access ${label.toLowerCase()}`,
    message: String(err?.message || `Unable to access the ${label.toLowerCase()} right now.`),
    instructions: getBlockedInstructions(kind),
    canOpenSettings: canOpenAndroidAppSettings(),
  };
}

/**
 * Explicitly triggers the OS/browser permission prompt via native Android bridge (if v1.0.2+)
 * and getUserMedia on a user gesture.
 */
export async function requestMediaStream(
  kind: MediaKind,
  options?: { facingMode?: 'user' | 'environment' }
): Promise<MediaPermissionResult> {
  if (!isMediaSecureContext()) {
    return formatMediaError(kind, { name: 'SecurityError' }, 'insecure');
  }

  if (isLegacyAndroidApkWithoutWebPermissions()) {
    const label = kind === 'microphone' ? 'Microphone' : 'Camera';
    return {
      ok: false,
      state: 'unsupported',
      errorCode: 'LEGACY_ANDROID_APK',
      title: `Update required for in-app ${label.toLowerCase()}`,
      message: `Your installed HAMBAKTECH Android app (v1.0.1 or older) does not allow WebView ${label.toLowerCase()} permission prompts.`,
      instructions: getBlockedInstructions(kind),
      canOpenSettings: canOpenAndroidAppSettings(),
    };
  }

  // On updated native Android APK (v1.0.2+), request OS runtime permission explicitly first
  if (hasNativePermissionBridge()) {
    const current = getAndroidPermissionStatuses();
    if (current?.[kind] !== 'granted') {
      const updated = await requestAndroidNativePermission(kind);
      const nextState = updated?.[kind] || 'denied';
      if (nextState !== 'granted') {
        const label = kind === 'microphone' ? 'Microphone' : 'Camera';
        return {
          ok: false,
          state: 'denied',
          errorCode: 'NotAllowedError',
          title: nextState === 'denied' ? `${label} access is blocked in settings` : `${label} permission was denied`,
          message:
            nextState === 'denied'
              ? `${label} permission is blocked in Android Settings. Enable it to use this feature.`
              : `${label} permission was not granted. Tap "Allow" when prompted to continue.`,
          instructions: getBlockedInstructions(kind),
          canOpenSettings: canOpenAndroidAppSettings(),
        };
      }
    }
  }

  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      state: 'unsupported',
      errorCode: 'MEDIA_DEVICES_UNAVAILABLE',
      title: `${kind === 'microphone' ? 'Microphone' : 'Camera'} API unavailable`,
      message: `This browser or WebView does not expose live ${kind} access.`,
      instructions: getBlockedInstructions(kind),
      canOpenSettings: canOpenAndroidAppSettings(),
    };
  }

  const priorState = await queryMediaPermissionState(kind);
  const constraints: MediaStreamConstraints =
    kind === 'microphone'
      ? {
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        }
      : {
          audio: false,
          video: {
            facingMode: { ideal: options?.facingMode || 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        };

  try {
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    return {
      ok: true,
      state: 'granted',
      stream,
      title: `${kind === 'microphone' ? 'Microphone' : 'Camera'} ready`,
      message: `${kind === 'microphone' ? 'Microphone' : 'Camera'} access granted.`,
    };
  } catch (err: any) {
    // Fallback with bare constraint if device rejects ideal audio/video constraints
    if (err?.name === 'OverconstrainedError') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(kind === 'microphone' ? { audio: true } : { video: true });
        return {
          ok: true,
          state: 'granted',
          stream,
          title: `${kind === 'microphone' ? 'Microphone' : 'Camera'} ready`,
          message: `${kind === 'microphone' ? 'Microphone' : 'Camera'} access granted.`,
        };
      } catch (fallbackErr: any) {
        return formatMediaError(kind, fallbackErr, priorState);
      }
    }
    return formatMediaError(kind, err, priorState);
  }
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  try {
    stream.getTracks().forEach(t => t.stop());
  } catch {
    // ignore
  }
}
