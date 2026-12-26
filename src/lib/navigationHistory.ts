/**
 * @file navigationHistory.ts
 * Centralized global Android / gesture / browser back-navigation & overlay manager.
 *
 * Single source of truth for:
 *  - Real browser history stack (pushState instead of destructive replaceState)
 *  - LIFO modal & drawer stack (explicit React hook + automatic DOM modal detection)
 *  - Single popstate / hashchange / Android WebView backbutton listener
 *  - Sentinel cleanup on manual close so users never have to press Back twice
 *  - Race / double-navigation prevention
 */

import { useEffect, useRef } from 'react';

export interface HambakNavEntry {
  __hambakNav: true;
  seq: number;
  url: string;
  phase?: string;
  publicPage?: string;
  customerPage?: string;
  ninCategory?: string;
  ninService?: string | null;
  ninMode?: string | null;
  telecomService?: string | null;
  necoMode?: string;
  adminTab?: string;
  overlayId?: string;
}

export type NavEventSource = 'pop' | 'hash' | 'push' | 'replace';

export interface NavEvent {
  entry: HambakNavEntry;
  source: NavEventSource;
}

type NavListener = (event: NavEvent) => void;

interface ManagedOverlay {
  id: string;
  seq: number;
  onClose: () => void;
  kind: 'explicit' | 'auto';
  element?: HTMLElement;
}

const MAX_AUTO_OVERLAY_SCAN = 25;
const MODAL_Z_MIN = 40;

function isHambakNavState(raw: unknown): raw is HambakNavEntry {
  return Boolean(
    raw &&
      typeof raw === 'object' &&
      (raw as any).__hambakNav === true &&
      typeof (raw as any).seq === 'number'
  );
}

function currentRelativeUrl(): string {
  if (typeof window === 'undefined') return '/';
  return `${window.location.pathname || '/'}${window.location.search || ''}${window.location.hash || ''}`;
}

function isSameLogicalRoute(a: HambakNavEntry, b: HambakNavEntry): boolean {
  return (
    a.url === b.url &&
    (a.phase ?? '') === (b.phase ?? '') &&
    (a.publicPage ?? '') === (b.publicPage ?? '') &&
    (a.customerPage ?? '') === (b.customerPage ?? '') &&
    (a.ninCategory ?? '') === (b.ninCategory ?? '') &&
    (a.ninService ?? '') === (b.ninService ?? '') &&
    (a.ninMode ?? '') === (b.ninMode ?? '') &&
    (a.telecomService ?? '') === (b.telecomService ?? '') &&
    (a.necoMode ?? '') === (b.necoMode ?? '') &&
    (a.adminTab ?? '') === (b.adminTab ?? '')
  );
}

function parseZIndex(el: HTMLElement): number {
  const z = window.getComputedStyle(el).zIndex;
  const n = Number.parseInt(z, 10);
  return Number.isFinite(n) ? n : 0;
}

function isVisibleModalElement(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.getAttribute('data-back-lock') === 'true') return false;
  if (el.getAttribute('data-nav-managed') === 'true') return false;
  if (el.getAttribute('role') === 'status' || el.getAttribute('role') === 'alert') return false;

  const cls = typeof el.className === 'string' ? el.className : '';
  if (!cls.includes('fixed') || !cls.includes('inset-0')) return false;
  if (cls.includes('pointer-events-none')) return false;

  // Exclude mobile sidebar backdrop divs (handled via explicit useBackOverlay)
  if (cls.includes('lg:hidden') && !el.querySelector('button, [role="dialog"]')) return false;

  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
  if (style.pointerEvents === 'none') return false;
  if (parseZIndex(el) < MODAL_Z_MIN) return false;

  // Must actually cover viewport (full-screen backdrop/modal)
  const rect = el.getBoundingClientRect();
  if (rect.width < window.innerWidth * 0.8 || rect.height < window.innerHeight * 0.5) return false;

  return true;
}

function findDismissibleDomModals(): HTMLElement[] {
  if (typeof document === 'undefined') return [];
  const root = document.getElementById('root') || document.body;
  const candidates = root.querySelectorAll<HTMLElement>('div.fixed.inset-0, section.fixed.inset-0, aside.fixed.inset-0');
  const results: HTMLElement[] = [];
  const limit = Math.min(candidates.length, MAX_AUTO_OVERLAY_SCAN + 20);
  for (let i = 0; i < limit; i++) {
    const el = candidates[i];
    if (isVisibleModalElement(el)) {
      results.push(el);
    }
  }
  // Sort so top-most (highest z-index, then latest in DOM) is last
  results.sort((a, b) => {
    const za = parseZIndex(a);
    const zb = parseZIndex(b);
    if (za !== zb) return za - zb;
    return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  });
  return results;
}

function dismissDomModalElement(el: HTMLElement): boolean {
  if (!el.isConnected) return false;

  // 1. Explicit data attribute
  const explicit = el.querySelector<HTMLButtonElement>('button[data-modal-close]:not(:disabled)');
  if (explicit) {
    explicit.click();
    return true;
  }

  // 2. Dispatch Escape keydown (many React modals handle Escape cleanly)
  const esc = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
  el.dispatchEvent(esc);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  if (!el.isConnected) return true;

  // 3. Look for aria-label / title close/dismiss buttons
  const labelled = Array.from(
    el.querySelectorAll<HTMLButtonElement>(
      'button[aria-label*="close" i]:not(:disabled), button[aria-label*="dismiss" i]:not(:disabled), button[title*="close" i]:not(:disabled), button[title*="dismiss" i]:not(:disabled)'
    )
  );
  if (labelled.length > 0) {
    labelled[labelled.length - 1].click();
    return true;
  }

  // 4. Look for a button containing only a Lucide X icon (common close button in header)
  const iconBtns = Array.from(el.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
  const xBtn = iconBtns.find(btn => {
    const txt = (btn.textContent || '').trim();
    if (txt.length > 0) return false;
    return Boolean(btn.querySelector('svg.lucide-x, svg[class*="lucide-x"]'));
  });
  if (xBtn) {
    xBtn.click();
    return true;
  }

  // 5. Look for a plain "Close" or "Cancel" button
  const textBtn = iconBtns.find(btn => {
    const txt = (btn.textContent || '').trim().toLowerCase();
    return txt === 'close' || txt === 'cancel' || txt === 'done' || txt === 'dismiss';
  });
  if (textBtn) {
    textBtn.click();
    return true;
  }

  // 6. Fallback: click the backdrop element itself (common onClick={() => setOpen(false)})
  el.click();
  return true;
}

class NavigationHistoryManager {
  private installed = false;
  private listeners = new Set<NavListener>();
  private overlays: ManagedOverlay[] = [];
  private seq = 1;
  private currentEntry: HambakNavEntry;
  private ignoreInternalPopCount = 0;
  private lastBackHandledAt = 0;
  private mutationObserver: MutationObserver | null = null;
  private scanTimer: number | null = null;
  private autoElToId = new WeakMap<HTMLElement, string>();
  private autoIdCounter = 0;
  private cleanupTimer: number | null = null;
  private isHandlingPop = false;
  private pendingOverlayReplace = false;

  constructor() {
    this.currentEntry = {
      __hambakNav: true,
      seq: 1,
      url: currentRelativeUrl(),
    };
  }

  install(): void {
    if (this.installed || typeof window === 'undefined') return;
    this.installed = true;

    const existing = window.history.state;
    if (isHambakNavState(existing)) {
      this.seq = Math.max(1, existing.seq);
      this.currentEntry = {
        ...existing,
        url: currentRelativeUrl(),
      };
      // Strip any stale overlayId from restored page reload
      if (this.currentEntry.overlayId) {
        const cleaned: HambakNavEntry = { ...this.currentEntry };
        delete cleaned.overlayId;
        this.currentEntry = cleaned;
        try {
          window.history.replaceState(cleaned, '', cleaned.url);
        } catch {
          // ignore
        }
      }
    } else {
      this.currentEntry = {
        __hambakNav: true,
        seq: this.seq,
        url: currentRelativeUrl(),
      };
      try {
        window.history.replaceState(this.currentEntry, '', this.currentEntry.url);
      } catch {
        // ignore
      }
    }

    window.addEventListener('popstate', this.handlePopState);
    window.addEventListener('hashchange', this.handleHashChange);
    // Support Android WebView / Cordova / Capacitor backbutton event if present
    document.addEventListener('backbutton', this.handleHardwareBackEvent as EventListener);

    // Lightweight global modal watcher (handles 45+ inner modals without duplicating handlers)
    if (typeof MutationObserver !== 'undefined') {
      const root = document.getElementById('root') || document.body;
      this.mutationObserver = new MutationObserver(() => {
        this.scheduleDomOverlayScan();
      });
      this.mutationObserver.observe(root, { childList: true, subtree: true });
    }
  }

  uninstall(): void {
    if (!this.installed || typeof window === 'undefined') return;
    this.installed = false;
    window.removeEventListener('popstate', this.handlePopState);
    window.removeEventListener('hashchange', this.handleHashChange);
    document.removeEventListener('backbutton', this.handleHardwareBackEvent as EventListener);
    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }
    if (this.scanTimer !== null) {
      window.clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
    if (this.cleanupTimer !== null) {
      window.clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  subscribe(listener: NavListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getCurrentEntry(): HambakNavEntry {
    return this.currentEntry;
  }

  isProcessingPop(): boolean {
    return this.isHandlingPop;
  }

  hasOpenOverlay(): boolean {
    return this.overlays.length > 0;
  }

  private emit(event: NavEvent): void {
    this.listeners.forEach(fn => {
      try {
        fn(event);
      } catch {
        // Keep other listeners alive
      }
    });
  }

  private cancelPendingCleanup(): void {
    if (this.cleanupTimer !== null) {
      window.clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  /**
   * Push a real browser history entry for a user-initiated navigation.
   * Deduplicates identical consecutive destinations and seamlessly replaces an
   * open drawer/modal sentinel when navigating from inside that drawer/modal.
   */
  pushRoute(patch: Partial<Omit<HambakNavEntry, '__hambakNav' | 'seq'>>, url?: string): void {
    if (typeof window === 'undefined') return;
    this.install();
    this.cancelPendingCleanup();

    const nextUrl = url ?? patch.url ?? currentRelativeUrl();
    const baseEntry: HambakNavEntry = {
      ...this.currentEntry,
      ...patch,
      url: nextUrl,
      __hambakNav: true,
      seq: this.seq,
    };
    delete baseEntry.overlayId;

    // Never push a duplicate consecutive entry if already on the exact same route (and no overlay sentinel)
    if (!this.currentEntry.overlayId && !this.pendingOverlayReplace && isSameLogicalRoute(this.currentEntry, baseEntry)) {
      return;
    }

    // If navigating directly from inside an open overlay (e.g. tapping Wallet in mobile drawer),
    // overwrite the overlay sentinel slot so Back returns cleanly to the previous page in 1 tap!
    if (this.currentEntry.overlayId || this.pendingOverlayReplace) {
      this.pendingOverlayReplace = false;
      this.overlays = [];
      this.currentEntry = { ...baseEntry, seq: this.currentEntry.seq };
      try {
        window.history.replaceState(this.currentEntry, '', this.currentEntry.url);
      } catch {
        // ignore
      }
      this.emit({ entry: this.currentEntry, source: 'replace' });
      return;
    }

    this.seq += 1;
    this.currentEntry = { ...baseEntry, seq: this.seq };
    try {
      window.history.pushState(this.currentEntry, '', this.currentEntry.url);
    } catch {
      // ignore
    }
    this.emit({ entry: this.currentEntry, source: 'push' });
  }

  /**
   * Replace the current history entry in place (used for auth redirects, URL normalization,
   * stripping transient query flags, etc. — never adds extra Back stops).
   */
  replaceRoute(patch: Partial<Omit<HambakNavEntry, '__hambakNav' | 'seq'>>, url?: string): void {
    if (typeof window === 'undefined') return;
    this.install();

    const nextUrl = url ?? patch.url ?? currentRelativeUrl();
    const updated: HambakNavEntry = {
      ...this.currentEntry,
      ...patch,
      url: nextUrl,
      __hambakNav: true,
      seq: this.currentEntry.seq,
    };
    if (updated.overlayId && this.overlays.length === 0) {
      delete updated.overlayId;
    }

    this.currentEntry = updated;
    try {
      window.history.replaceState(updated, '', nextUrl);
    } catch {
      // ignore
    }
    this.emit({ entry: updated, source: 'replace' });
  }

  /**
   * Register an explicit modal or drawer on the LIFO back-navigation stack.
   * Returns a deregister callback to invoke when the overlay closes or unmounts.
   */
  registerOverlay(id: string, onClose: () => void, kind: 'explicit' | 'auto' = 'explicit', element?: HTMLElement): () => void {
    if (typeof window === 'undefined') return () => {};
    this.install();
    this.cancelPendingCleanup();

    // Prevent duplicate registration for the same ID
    const existing = this.overlays.find(o => o.id === id);
    if (existing) {
      existing.onClose = onClose;
      return () => this.unregisterOverlay(id);
    }

    this.seq += 1;
    const sentinelSeq = this.seq;
    const sentinel: HambakNavEntry = {
      ...this.currentEntry,
      seq: sentinelSeq,
      overlayId: id,
    };
    this.overlays.push({ id, seq: sentinelSeq, onClose, kind, element });
    this.currentEntry = sentinel;
    try {
      window.history.pushState(sentinel, '', sentinel.url);
    } catch {
      // ignore
    }

    return () => this.unregisterOverlay(id);
  }

  /**
   * Unregister an overlay after it closed via UI (X button, backdrop click, submit) or unmount.
   * If that overlay's sentinel is still at the top of browser history, schedule a single
   * guarded history.back() so the user does NOT have to press Android Back twice!
   */
  private unregisterOverlay(id: string): void {
    const idx = this.overlays.findIndex(o => o.id === id);
    if (idx === -1) return;
    const removed = this.overlays[idx];
    this.overlays.splice(idx, 1);

    // If this was closed BY a Back press (handlePopState), the history entry is already popped.
    if (this.isHandlingPop) {
      return;
    }

    // If closed programmatically right before a pushRoute (e.g. drawer link tapped),
    // flag that the next pushRoute within 60ms should replace the sentinel slot instead of pushing.
    const topState = window.history.state;
    const isTopSentinel = isHambakNavState(topState) && topState.overlayId === removed.id;
    if (isTopSentinel && this.overlays.length === 0) {
      this.pendingOverlayReplace = true;
      this.cancelPendingCleanup();
      this.cleanupTimer = window.setTimeout(() => {
        this.cleanupTimer = null;
        if (!this.pendingOverlayReplace) return;
        this.pendingOverlayReplace = false;
        const nowState = window.history.state;
        if (isHambakNavState(nowState) && nowState.overlayId === removed.id && this.overlays.length === 0) {
          // Guard the single synthetic pop so listeners ignore it
          this.ignoreInternalPopCount += 1;
          try {
            window.history.back();
          } catch {
            this.ignoreInternalPopCount = Math.max(0, this.ignoreInternalPopCount - 1);
          }
          // Safety reset in case browser declined to fire popstate
          window.setTimeout(() => {
            if (this.ignoreInternalPopCount > 0) {
              this.ignoreInternalPopCount = 0;
            }
          }, 250);
        }
      }, 40);
    }
  }

  /**
   * Programmatic in-app back trigger (e.g., for custom back buttons or Android WebView backbutton).
   */
  goBack(fallback?: () => void): void {
    if (typeof window === 'undefined') return;
    this.install();

    if (this.overlays.length > 0) {
      window.history.back();
      return;
    }

    if (this.currentEntry.seq > 1 || window.history.length > 1) {
      window.history.back();
      return;
    }

    if (fallback) fallback();
  }

  private scheduleDomOverlayScan(): void {
    if (typeof window === 'undefined' || this.scanTimer !== null) return;
    this.scanTimer = window.setTimeout(() => {
      this.scanTimer = null;
      this.syncDomOverlays();
    }, 35);
  }

  private syncDomOverlays(): void {
    if (typeof document === 'undefined' || this.isHandlingPop) return;
    const activeModals = findDismissibleDomModals();
    const activeSet = new Set(activeModals);

    // 1. Clean up auto overlays whose DOM elements are gone
    const staleIds: string[] = [];
    for (const ov of this.overlays) {
      if (ov.kind === 'auto' && (!ov.element || !activeSet.has(ov.element))) {
        staleIds.push(ov.id);
      }
    }
    for (const sid of staleIds) {
      this.unregisterOverlay(sid);
    }

    // 2. Register any newly mounted dismissible DOM modal
    for (const el of activeModals) {
      let id = this.autoElToId.get(el);
      if (!id) {
        this.autoIdCounter += 1;
        id = `auto_modal_${this.autoIdCounter}`;
        this.autoElToId.set(el, id);
      }
      if (!this.overlays.some(o => o.id === id)) {
        this.registerOverlay(
          id,
          () => {
            dismissDomModalElement(el);
          },
          'auto',
          el
        );
      }
    }
  }

  private handleHardwareBackEvent = (e: Event): void => {
    // Only intercept if we have an overlay or in-app history to pop
    if (this.overlays.length > 0 || this.currentEntry.seq > 1) {
      e.preventDefault();
      this.goBack();
    }
  };

  private handlePopState = (ev: PopStateEvent): void => {
    const now = Date.now();

    // Ignore synthetic popstate fired by our own sentinel cleanup
    if (this.ignoreInternalPopCount > 0) {
      this.ignoreInternalPopCount -= 1;
      const st = ev.state;
      if (isHambakNavState(st)) {
        this.currentEntry = { ...st, url: currentRelativeUrl() };
      }
      return;
    }

    // Prevent accidental ultra-fast double pops within 30ms
    if (now - this.lastBackHandledAt < 30 && this.isHandlingPop) {
      return;
    }
    this.lastBackHandledAt = now;
    this.cancelPendingCleanup();
    this.pendingOverlayReplace = false;

    // 1. Check if a non-dismissible mandatory security modal (PIN/Password) is active
    if (typeof document !== 'undefined' && document.querySelector('[data-back-lock="true"]')) {
      // Re-push lock sentinel so Back cannot escape mandatory password/PIN activation
      const lockedState = this.currentEntry;
      try {
        window.history.pushState(lockedState, '', lockedState.url);
      } catch {
        // ignore
      }
      return;
    }

    // 2. If any modal or drawer is open, close ONLY the top-most one and stay on its parent page!
    if (this.overlays.length > 0) {
      const top = this.overlays.pop()!;
      this.isHandlingPop = true;
      try {
        const st = ev.state;
        if (isHambakNavState(st)) {
          this.currentEntry = { ...st, url: currentRelativeUrl() };
        } else {
          const fallback: HambakNavEntry = { ...this.currentEntry };
          delete fallback.overlayId;
          fallback.seq = Math.max(1, fallback.seq - 1);
          this.currentEntry = fallback;
        }
        top.onClose();
      } finally {
        window.setTimeout(() => {
          this.isHandlingPop = false;
          this.scheduleDomOverlayScan();
        }, 50);
      }
      return;
    }

    // 3. Normal in-app back/forward navigation to the exact previous history entry
    this.isHandlingPop = true;
    try {
      const st = ev.state;
      const url = currentRelativeUrl();
      if (isHambakNavState(st)) {
        this.currentEntry = { ...st, url };
        this.emit({ entry: this.currentEntry, source: 'pop' });
      } else {
        // Unknown / hash-only history entry (e.g. external deep link): emit cleanly with current URL
        this.currentEntry = {
          __hambakNav: true,
          seq: Math.max(1, this.currentEntry.seq - 1),
          url,
        };
        this.emit({ entry: this.currentEntry, source: 'pop' });
      }
    } finally {
      window.setTimeout(() => {
        this.isHandlingPop = false;
      }, 60);
    }
  };

  private handleHashChange = (): void => {
    if (this.isHandlingPop || this.ignoreInternalPopCount > 0) return;
    const url = currentRelativeUrl();
    if (url === this.currentEntry.url) return;
    const st = window.history.state;
    if (isHambakNavState(st)) {
      this.currentEntry = { ...st, url };
    } else {
      this.seq += 1;
      this.currentEntry = {
        __hambakNav: true,
        seq: this.seq,
        url,
      };
      try {
        window.history.replaceState(this.currentEntry, '', url);
      } catch {
        // ignore
      }
    }
    this.emit({ entry: this.currentEntry, source: 'hash' });
  };
}

export const navHistory = new NavigationHistoryManager();

/**
 * Reusable hook to make any modal or drawer close on Android/browser Back
 * before navigating away from its parent page.
 */
export function useBackOverlay(isOpen: boolean, onClose: () => void, overlayId: string): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const deregister = navHistory.registerOverlay(
      overlayId,
      () => onCloseRef.current(),
      'explicit'
    );
    return () => {
      deregister();
    };
  }, [isOpen, overlayId]);
}
