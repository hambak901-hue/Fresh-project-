/**
 * @file src/lib/hacos/mediaPermissions.ts
 * Honest, browser- & Android-aware microphone and camera permission utilities.
 * Never fakes granted permissions or bypasses device security.
 */

export type MediaKind = 'microphone' | 'camera';
export type PermissionCheckState = 'granted' | 'denied' | 'prompt' | 'unsupported' | 'insecure';

export interface MediaPermissionResult {
  ok: boolean;
  state: PermissionCheckState;
  stream?: MediaStream;
  errorCode?: string;
  title: string;
  message: string;
  instructions?: string[];
}

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

export function isMediaSecureContext(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.isSecureContext) return true;
  const host = window.location?.hostname || '';
  return host === 'localhost' || host === '127.0.0.1';
}

export function getBlockedInstructions(kind: MediaKind): string[] {
  const label = kind === 'microphone' ? 'Microphone' : 'Camera';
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
  };
}

/**
 * Explicitly triggers the browser permission prompt via getUserMedia on a user gesture.
 * Registers site permission in Chrome/Android settings before starting SpeechRecognition or MediaRecorder.
 */
export async function requestMediaStream(
  kind: MediaKind,
  options?: { facingMode?: 'user' | 'environment' }
): Promise<MediaPermissionResult> {
  if (!isMediaSecureContext()) {
    return formatMediaError(kind, { name: 'SecurityError' }, 'insecure');
  }
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      state: 'unsupported',
      errorCode: 'MEDIA_DEVICES_UNAVAILABLE',
      title: `${kind === 'microphone' ? 'Microphone' : 'Camera'} API unavailable`,
      message: `This browser or WebView does not expose live ${kind} access.`,
      instructions: getBlockedInstructions(kind),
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
