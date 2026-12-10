// Notification sound (Web Audio API chime), mute preference, seen-ID deduplication,
// and VAPID base64url helper for PushManager.subscribe().

const SOUND_MUTED_KEY = 'hambak_notif_sound_muted';
const SEEN_IDS_PREFIX = 'hambak_seen_notif_ids_';
const PUSH_PROMPT_DISMISSED_KEY = 'hambak_push_prompt_dismissed';
const MAX_SEEN_IDS = 300;

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

export function isNotificationSoundMuted(): boolean {
  try {
    return localStorage.getItem(SOUND_MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setNotificationSoundMuted(muted: boolean): void {
  try {
    localStorage.setItem(SOUND_MUTED_KEY, muted ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function unlockNotificationAudio(): boolean {
  const ctx = getAudioContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx.state === 'running';
}

/**
 * Plays a gentle two-tone chime using Web Audio API.
 * Returns true if played, false if muted or blocked by browser autoplay policy.
 */
export async function playNotificationChime(force = false): Promise<boolean> {
  if (!force && isNotificationSoundMuted()) return false;
  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') return false;

    const now = ctx.currentTime;

    // Note 1: soft C6 (1046.5 Hz)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(1046.5, now);
    gain1.gain.setValueAtTime(0.0001, now);
    gain1.gain.exponentialRampToValueAtTime(0.14, now + 0.015);
    gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.24);

    // Note 2: gentle E6 (1318.5 Hz)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(1318.5, now + 0.11);
    gain2.gain.setValueAtTime(0.0001, now + 0.11);
    gain2.gain.exponentialRampToValueAtTime(0.12, now + 0.13);
    gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.11);
    osc2.stop(now + 0.44);

    return true;
  } catch {
    return false;
  }
}

export function getSeenNotificationIds(userId: string): Set<string> {
  try {
    const raw = localStorage.getItem(`${SEEN_IDS_PREFIX}${userId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map((item) => String(item)));
  } catch {
    return new Set();
  }
}

export function saveSeenNotificationIds(userId: string, ids: Set<string>): void {
  try {
    const arr = Array.from(ids);
    const trimmed = arr.length > MAX_SEEN_IDS ? arr.slice(arr.length - MAX_SEEN_IDS) : arr;
    localStorage.setItem(`${SEEN_IDS_PREFIX}${userId}`, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}

export function isPushPromptDismissed(): boolean {
  try {
    return localStorage.getItem(PUSH_PROMPT_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissPushPrompt(): void {
  try {
    localStorage.setItem(PUSH_PROMPT_DISMISSED_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export const NOTIFICATION_CATEGORY_META: Record<
  string,
  { label: string; badgeClass: string; essential?: boolean }
> = {
  wallet: {
    label: 'Wallet',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    essential: true,
  },
  airtime: {
    label: 'Airtime',
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
  },
  data: {
    label: 'Data',
    badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  },
  transaction: {
    label: 'Transaction',
    badgeClass: 'bg-blue-100 text-blue-800 border-blue-200',
    essential: true,
  },
  refund: {
    label: 'Refund',
    badgeClass: 'bg-teal-100 text-teal-800 border-teal-200',
    essential: true,
  },
  service_availability: {
    label: 'Service Status',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  announcement: {
    label: 'Announcement',
    badgeClass: 'bg-purple-100 text-purple-800 border-purple-200',
  },
  security: {
    label: 'Security',
    badgeClass: 'bg-rose-100 text-rose-800 border-rose-200',
    essential: true,
  },
  account: {
    label: 'Account',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    essential: true,
  },
  academy: {
    label: 'Academy',
    badgeClass: 'bg-violet-100 text-violet-800 border-violet-200',
  },
  promotional: {
    label: 'Offer',
    badgeClass: 'bg-orange-100 text-orange-800 border-orange-200',
  },
};

export function getCategoryMeta(category?: string) {
  const key = (category || 'account').toLowerCase();
  return (
    NOTIFICATION_CATEGORY_META[key] || {
      label: key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    }
  );
}
