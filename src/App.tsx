/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, useState, useEffect, useRef } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CmsProvider } from './context/CmsContext';
import { ThemeProvider } from './context/ThemeContext';
import { PwaInstallProvider } from './components/pwa/InstallPromptSystem';
import { RootErrorBoundary } from './components/RootErrorBoundary';
import { PublicNavbar } from './components/public/PublicNavbar';
import { LandingPage } from './components/public/LandingPage';
import { RatesCalculator } from './components/public/RatesCalculator';
import { Footer } from './components/public/Footer';
import { api } from './lib/api';
import { lazyRetry } from './lib/lazyWithRetry';
import { navHistory, useBackOverlay } from './lib/navigationHistory';
import {
  DASHBOARD_CATALOG_FALLBACK,
  getDashboardLabel,
  getRoleLabel,
  isConsoleDashboard,
  isConsoleRole,
  shouldRouteToConsole,
} from './lib/roles';
import { DashboardKey, RoleDashboardConfig, UserRole } from './types';
import { Calculator, ShieldCheck, Shield, Fingerprint, Loader2, Eye, X, CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';

// Code-split secondary public routes, portal shells, and heavy modals so initial startup JS stays lightweight
const AboutPage = lazyRetry(() => import('./components/public/AboutPage'), 'AboutPage');
const ServicesPage = lazyRetry(() => import('./components/public/ServicesPage'), 'ServicesPage');
const AnnouncementsPage = lazyRetry(() => import('./components/public/AnnouncementsPage'), 'AnnouncementsPage');
const FaqPage = lazyRetry(() => import('./components/public/FaqPage'), 'FaqPage');
const ContactPage = lazyRetry(() => import('./components/public/ContactPage'), 'ContactPage');
const TermsPage = lazyRetry(() => import('./components/public/TermsPage'), 'TermsPage');
const PrivacyPage = lazyRetry(() => import('./components/public/PrivacyPage'), 'PrivacyPage');
const HowItWorksPage = lazyRetry(() => import('./components/public/HowItWorksPage'), 'HowItWorksPage');
const AcademyPage = lazyRetry(() => import('./components/public/AcademyPage'), 'AcademyPage');
const RefundPolicyPage = lazyRetry(() => import('./components/public/RefundPolicyPage'), 'RefundPolicyPage');
const StudentVerifyPage = lazyRetry(() => import('./components/public/StudentVerifyPage'), 'StudentVerifyPage');
const AuthModal = lazyRetry(() => import('./components/public/AuthModal'), 'AuthModal');
const CmsStudioModal = lazyRetry(() => import('./components/cms/CmsStudioModal'), 'CmsStudioModal');
const WalletModal = lazyRetry(() => import('./components/WalletModal'), 'WalletModal');
const CustomerDashboard = lazyRetry(() => import('./components/customer/CustomerDashboard'), 'CustomerDashboard');
const CustomerLoginScreen = lazyRetry(() => import('./components/customer/CustomerLoginScreen'), 'CustomerLoginScreen');
const SuperAdminDashboard = lazyRetry(() => import('./components/admin/SuperAdminDashboard'), 'SuperAdminDashboard');
const NinServicesPage = lazyRetry(() => import('./components/customer/NinServicesPage'), 'NinServicesPage');
const MandatoryPinSetupModal = lazyRetry(() => import('./components/customer/MandatoryPinSetupModal'), 'MandatoryPinSetupModal');
const MandatoryPasswordResetModal = lazyRetry(() => import('./components/customer/MandatoryPasswordResetModal'), 'MandatoryPasswordResetModal');
const SupportChatWidget = lazyRetry(() => import('./components/customer/SupportChatWidget'), 'SupportChatWidget');

function normalizePublicPageKey(raw: string): string {
  const clean = raw.replace(/^#/, '').trim();
  const lower = clean.toLowerCase();
  if (lower === 'how-it-works' || lower === 'howitworks') return 'howItWorks';
  if (lower === 'refund-policy' || lower === 'refundpolicy') return 'refundPolicy';
  if (lower === 'academy') return 'academy';
  if (lower === 'services') return 'services';
  if (lower === 'about') return 'about';
  if (lower === 'rates') return 'rates';
  if (lower === 'announcements') return 'announcements';
  if (lower === 'faq') return 'faq';
  if (lower === 'contact') return 'contact';
  if (lower === 'terms') return 'terms';
  if (lower === 'privacy') return 'privacy';
  if (lower.startsWith('verify-student')) return 'verify-student';
  return 'home';
}

function parseVerifyStudentIdFromHash(): string {
  if (typeof window === 'undefined') return '';
  const h = window.location.hash || '';
  const match = h.match(/^#verify-student\/(.+)$/i);
  if (match && match[1]) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }
  return '';
}

function isExplicitPublicHash(): boolean {
  if (typeof window === 'undefined') return false;
  const h = (window.location.hash || '').toLowerCase();
  return (
    h.startsWith('#verify-student') ||
    h.startsWith('#academy') ||
    h.startsWith('#how-it-works') ||
    h.startsWith('#refund-policy') ||
    h.startsWith('#services') ||
    h.startsWith('#about') ||
    h.startsWith('#rates') ||
    h.startsWith('#contact') ||
    h.startsWith('#faq') ||
    h.startsWith('#announcements') ||
    h.startsWith('#terms') ||
    h.startsWith('#privacy') ||
    h === '#home' ||
    h === '#public'
  );
}

function parsePasswordResetLinkFromLocation(): { email: string; token: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const h = window.location.hash || '';
    const hLower = h.toLowerCase();
    const sp = new URLSearchParams(window.location.search || '');
    const qIdx = h.indexOf('?');
    const hp = qIdx !== -1 ? new URLSearchParams(h.slice(qIdx + 1)) : new URLSearchParams('');
    const isResetHash = hLower.startsWith('#reset-password');
    const isResetQuery = sp.get('reset_password') === '1';
    if (!isResetHash && !isResetQuery) return null;
    const token = (hp.get('token') || sp.get('token') || '').trim();
    const email = (hp.get('email') || sp.get('email') || '').trim().toLowerCase();
    if (!token) return null;
    return { email, token };
  } catch {
    return null;
  }
}

function MainAppContent() {
  const {
    user,
    token,
    loading: authLoading,
    logout,
    pinPolicy,
    refreshUser,
    sessionExpiredNotice,
    clearSessionExpiredNotice,
  } = useAuth();
  const [forcePinSetupOpen, setForcePinSetupOpen] = useState<boolean>(false);
  const [paymentReturnState, setPaymentReturnState] = useState<{
    status: 'verifying' | 'success' | 'pending' | 'error';
    message: string;
    reference?: string;
    gateway?: string;
    transactionId?: string;
  } | null>(null);
  const [emailVerifyState, setEmailVerifyState] = useState<{
    status: 'verifying' | 'success' | 'error';
    message: string;
  } | null>(null);
  const processedPaymentKeyRef = useRef<string>('');
  const processedEmailVerifyRef = useRef<string>('');
  const [previewSession, setPreviewSession] = useState<{
    targetRole: UserRole;
    targetDashboard: DashboardKey;
    mode: 'published' | 'draft';
    config: RoleDashboardConfig;
    academy_preview?: any;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // URL path / hash detection for direct deep-linking (explicit hashes always take priority over stale pathnames)
  const getInitialPhase = (): string => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase();
      const h = window.location.hash.toLowerCase();
      const s = window.location.search.toLowerCase();
      if (
        h.startsWith('#verify-student') ||
        h.startsWith('#academy') ||
        h.startsWith('#how-it-works') ||
        h.startsWith('#refund-policy') ||
        h.startsWith('#services') ||
        h.startsWith('#about') ||
        h.startsWith('#rates') ||
        h.startsWith('#contact') ||
        h.startsWith('#faq') ||
        h.startsWith('#announcements') ||
        h.startsWith('#terms') ||
        h.startsWith('#privacy') ||
        h === '#home' ||
        h === '#public' ||
        h === '#register' ||
        s.includes('academy_activate=')
      ) {
        return '02';
      }
      if (h.includes('admin')) return '04';
      if (h.includes('identity')) return '05';
      if (
        h.includes('portal') ||
        h.includes('customer') ||
        h.startsWith('#printing')
      ) {
        return '03';
      }
      if (parsePasswordResetLinkFromLocation() || h === '#login') return '06';

      if (p.includes('/admin') || s.includes('admin')) return '04';
      if (p.includes('/identity')) return '05';
      if (
        p.includes('/portal') ||
        p.includes('/customer') ||
        p.includes('/dashboard') ||
        s.includes('printing_order') ||
        s.includes('payment=verify') ||
        s.includes('trxref=') ||
        s.includes('tx_ref=')
      ) {
        return '03';
      }
      if (p.includes('/login')) return '06';
      if (p.includes('/register')) return '02';
    }
    return '02';
  };

  const getInitialPublicPage = (): string => {
    if (typeof window !== 'undefined') {
      if ((window.location.search || '').toLowerCase().includes('academy_activate=')) {
        return 'academy';
      }
      return normalizePublicPageKey(window.location.hash || '');
    }
    return 'home';
  };

  const getInitialAcademyActivationToken = (): string | null => {
    if (typeof window === 'undefined') return null;
    try {
      const sp = new URLSearchParams(window.location.search || '');
      const tok = sp.get('academy_activate');
      if (tok && tok.trim().length >= 16) return tok.trim();
      const h = window.location.hash || '';
      const qIdx = h.indexOf('?');
      if (qIdx !== -1) {
        const hp = new URLSearchParams(h.slice(qIdx + 1));
        const hTok = hp.get('academy_activate');
        if (hTok && hTok.trim().length >= 16) return hTok.trim();
      }
    } catch {
      // Ignore malformed params
    }
    return null;
  };

  const [activePhase, setActivePhase] = useState<string>(getInitialPhase);
  const [activePublicPage, setActivePublicPage] = useState<string>(getInitialPublicPage);
  const [verifyStudentId, setVerifyStudentId] = useState<string>(parseVerifyStudentIdFromHash);
  const [academyActivationToken, setAcademyActivationToken] = useState<string | null>(
    getInitialAcademyActivationToken
  );
  const [initialResetParams, setInitialResetParams] = useState<{ email: string; token: string } | null>(
    parsePasswordResetLinkFromLocation
  );
  const [loginVerifyPending, setLoginVerifyPending] = useState<boolean>(false);
  const manualPublicBrowseRef = useRef<boolean>(
    isExplicitPublicHash() || Boolean(getInitialAcademyActivationToken())
  );
  const userRef = useRef(user);
  const previewSessionRef = useRef(previewSession);
  useEffect(() => {
    previewSessionRef.current = previewSession;
  }, [previewSession]);
  useEffect(() => {
    userRef.current = user;
    if (!user) {
      setPreviewSession(null);
      setLoginVerifyPending(false);
    }
  }, [user]);

  // Clean up transient cache-repair query flag (_cb) once mounted so bookmark/PWA URLs remain pristine
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.search) return;
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.has('_cb')) {
        sp.delete('_cb');
        const nextQs = sp.toString();
        const nextUrl = `${window.location.pathname || '/'}${nextQs ? `?${nextQs}` : ''}${window.location.hash || ''}`;
        navHistory.replaceRoute({}, nextUrl);
      }
    } catch {
      // Ignore malformed search params
    }
  }, []);

  // Modals (declared early so routing effects respect open auth flows)
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const h = (window.location.hash || '').toLowerCase();
    const p = (window.location.pathname || '').toLowerCase();
    return h === '#register' || p.includes('/register');
  });
  const [authMode, setAuthMode] = useState<'login' | 'register'>(() => {
    if (typeof window === 'undefined') return 'login';
    const h = (window.location.hash || '').toLowerCase();
    const p = (window.location.pathname || '').toLowerCase();
    return (h === '#register' || p.includes('/register')) ? 'register' : 'login';
  });
  const [cmsStudioOpen, setCmsStudioOpen] = useState<boolean>(false);
  const [walletModalOpen, setWalletModalOpen] = useState<boolean>(false);

  // Register top-level modals on centralized Android/browser Back stack
  useBackOverlay(
    authModalOpen,
    () => {
      setAuthModalOpen(false);
      if (typeof window !== 'undefined' && window.location.hash.toLowerCase() === '#register') {
        navHistory.replaceRoute({ phase: '02', publicPage: activePublicPage }, '/');
      }
    },
    'auth_modal'
  );
  useBackOverlay(cmsStudioOpen, () => setCmsStudioOpen(false), 'cms_studio_modal');
  useBackOverlay(walletModalOpen, () => setWalletModalOpen(false), 'wallet_modal');

  // Auto-route authenticated users and strictly enforce Portal vs Console boundaries
  // across normal login, MFA login, refresh, direct URL navigation, and PWA reopening.
  useEffect(() => {
    if (activePhase !== '06' && activePhase !== '03' && loginVerifyPending) {
      setLoginVerifyPending(false);
    }
  }, [activePhase, loginVerifyPending]);

  // Automatically close protected overlays and redirect to the appropriate Login screen on session expiry
  useEffect(() => {
    if (!sessionExpiredNotice || !sessionExpiredNotice.shouldRedirect) return;
    setPreviewSession(null);
    setForcePinSetupOpen(false);
    setWalletModalOpen(false);
    setCmsStudioOpen(false);
    setAuthModalOpen(false);
    setLoginVerifyPending(false);
    manualPublicBrowseRef.current = false;

    const routeToAdmin = sessionExpiredNotice.target === 'admin' || activePhase === '04';
    if (routeToAdmin) {
      setActivePhase('04');
      if (typeof window !== 'undefined') {
        navHistory.replaceRoute({ phase: '04', adminTab: 'overview' }, '/#admin');
      }
    } else {
      setActivePhase('06');
      if (typeof window !== 'undefined') {
        navHistory.replaceRoute({ phase: '06' }, '/#login');
      }
    }
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [sessionExpiredNotice?.timestamp]);

  useEffect(() => {
    if (authLoading || !user) return;
    // Do not tear down AuthModal or CustomerLoginScreen while an email-verification or modal step is active
    if (authModalOpen) return;
    if ((activePhase === '06' || activePhase === '03') && loginVerifyPending) return;

    const targetIsConsole = shouldRouteToConsole(user);
    const isPortalPreview = Boolean(
      previewSession &&
      isConsoleRole(user.role) &&
      !isConsoleDashboard(previewSession.targetDashboard)
    );

    if (activePhase === '06') {
      manualPublicBrowseRef.current = false;
      setActivePhase(targetIsConsole ? '04' : '03');
      return;
    }

    // Do not snap back to portal/console if the user just pressed Back into a public page
    if (navHistory.isProcessingPop() && activePhase === '02') {
      return;
    }

    if (targetIsConsole) {
      if (activePhase === '03' && !isPortalPreview) {
        setActivePhase('04');
        return;
      }
      if (activePhase === '02' && !manualPublicBrowseRef.current && !isExplicitPublicHash()) {
        setActivePhase('04');
      }
    } else {
      if (activePhase === '04') {
        setActivePhase('03');
        return;
      }
      if (activePhase === '02' && !manualPublicBrowseRef.current && !isExplicitPublicHash()) {
        setActivePhase('03');
      }
    }
  }, [authLoading, user, activePhase, previewSession, authModalOpen, loginVerifyPending]);

  // Centralized listener for browser/Android Back, Forward, and hash navigation
  useEffect(() => {
    navHistory.install();

    const handleUrlChange = (entryPhase?: string, entryPublicPage?: string) => {
      const h = (window.location.hash || '').toLowerCase();
      const p = (window.location.pathname || '').toLowerCase();
      const s = (window.location.search || '').toLowerCase();
      const currentUser = userRef.current;

      const activateTok = getInitialAcademyActivationToken();
      if (activateTok) {
        manualPublicBrowseRef.current = true;
        setAcademyActivationToken(activateTok);
        setActivePublicPage('academy');
        setActivePhase('02');
        return;
      }

      if (h.startsWith('#verify-student')) {
        manualPublicBrowseRef.current = true;
        setVerifyStudentId(parseVerifyStudentIdFromHash());
        setActivePublicPage('verify-student');
        setActivePhase('02');
        return;
      }

      if (
        h.startsWith('#academy') ||
        h.startsWith('#how-it-works') ||
        h.startsWith('#refund-policy') ||
        h.startsWith('#services') ||
        h.startsWith('#about') ||
        h.startsWith('#rates') ||
        h.startsWith('#contact') ||
        h.startsWith('#faq') ||
        h.startsWith('#announcements') ||
        h.startsWith('#terms') ||
        h.startsWith('#privacy')
      ) {
        manualPublicBrowseRef.current = true;
        setActivePublicPage(normalizePublicPageKey(h));
        setActivePhase('02');
        return;
      }

      const resetLinkParams = parsePasswordResetLinkFromLocation();
      if (resetLinkParams) {
        manualPublicBrowseRef.current = false;
        setInitialResetParams(resetLinkParams);
        if (!currentUser) {
          setActivePhase('06');
          return;
        }
      }

      if (h === '#register') {
        if (currentUser) {
          manualPublicBrowseRef.current = false;
          const targetPhase = shouldRouteToConsole(currentUser) ? '04' : '03';
          setActivePhase(targetPhase);
          navHistory.replaceRoute({ phase: targetPhase }, `/${window.location.search || ''}${targetPhase === '04' ? '#admin' : '#portal'}`);
        } else {
          setActivePublicPage('home');
          setActivePhase('02');
          setAuthMode('register');
          setAuthModalOpen(true);
        }
        return;
      }

      if (h === '#home' || h === '#public' || entryPhase === '02') {
        manualPublicBrowseRef.current = true;
        setActivePublicPage(entryPublicPage || normalizePublicPageKey(h));
        setActivePhase('02');
        return;
      }

      // Explicit destination hashes take priority over stale pathnames such as /login
      if (h.includes('admin') || entryPhase === '04') {
        manualPublicBrowseRef.current = false;
        if (currentUser && !shouldRouteToConsole(currentUser)) {
          setActivePhase('03');
          navHistory.replaceRoute({ phase: '03' }, `/${window.location.search || ''}#portal`);
        } else {
          setActivePhase('04');
        }
        return;
      }

      if (h.includes('identity') || entryPhase === '05') {
        manualPublicBrowseRef.current = false;
        setActivePhase('05');
        return;
      }

      if (
        h.includes('portal') ||
        h.includes('customer') ||
        h.startsWith('#printing') ||
        h.startsWith('#nin') ||
        h.includes('neco-ncee') ||
        h.includes('neco_ncee') ||
        entryPhase === '03'
      ) {
        manualPublicBrowseRef.current = false;
        if (currentUser && shouldRouteToConsole(currentUser) && !previewSessionRef.current) {
          setActivePhase('04');
          navHistory.replaceRoute({ phase: '04' }, `/${window.location.search || ''}#admin`);
        } else {
          setActivePhase('03');
        }
        return;
      }

      if (h === '#login' || h.startsWith('#reset-password') || entryPhase === '06') {
        manualPublicBrowseRef.current = false;
        if (currentUser) {
          const targetPhase = shouldRouteToConsole(currentUser) ? '04' : '03';
          setActivePhase(targetPhase);
          navHistory.replaceRoute({ phase: targetPhase }, `/${window.location.search || ''}${targetPhase === '04' ? '#admin' : '#portal'}`);
        } else {
          setActivePhase('06');
        }
        return;
      }

      // Pathname / query fallbacks when no explicit hash is set
      if (p.includes('/admin') || s.includes('admin')) {
        manualPublicBrowseRef.current = false;
        if (currentUser && !shouldRouteToConsole(currentUser)) {
          setActivePhase('03');
        } else {
          setActivePhase('04');
        }
      } else if (p.includes('/identity')) {
        manualPublicBrowseRef.current = false;
        setActivePhase('05');
      } else if (
        s.includes('printing_order') ||
        s.includes('payment=verify') ||
        s.includes('trxref=') ||
        s.includes('tx_ref=') ||
        p.includes('/portal') ||
        p.includes('/customer') ||
        p.includes('/dashboard') ||
        s.includes('portal')
      ) {
        manualPublicBrowseRef.current = false;
        if (currentUser && shouldRouteToConsole(currentUser)) {
          setActivePhase('04');
        } else {
          setActivePhase('03');
        }
      } else if (p.includes('/login')) {
        manualPublicBrowseRef.current = false;
        if (currentUser) {
          setActivePhase(shouldRouteToConsole(currentUser) ? '04' : '03');
        } else {
          setActivePhase('06');
        }
      } else if (p.includes('/register')) {
        if (currentUser) {
          manualPublicBrowseRef.current = false;
          setActivePhase(shouldRouteToConsole(currentUser) ? '04' : '03');
        } else {
          setActivePublicPage('home');
          setActivePhase('02');
          setAuthMode('register');
          setAuthModalOpen(true);
        }
      } else if (!h && p === '/') {
        // Explicit return to root "/" (e.g. Android Back returning to landing page)
        manualPublicBrowseRef.current = true;
        setActivePublicPage('home');
        setActivePhase('02');
      }
    };

    const unsub = navHistory.subscribe(({ entry, source }) => {
      if (source === 'pop' || source === 'hash') {
        handleUrlChange(entry.phase, entry.publicPage);
        return;
      }
      if (source === 'push' && entry.phase === '02' && entry.publicPage === 'verify-student') {
        handleUrlChange(entry.phase, entry.publicPage);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    handleUrlChange();

    return () => {
      unsub();
    };
  }, []);

  // Keep URL pathname & hash normalized cleanly when switching phases (never overwrite history on pop!)
  useEffect(() => {
    if (typeof window === 'undefined' || navHistory.isProcessingPop()) return;
    const search = window.location.search || '';
    const pathLower = (window.location.pathname || '/').toLowerCase();
    const hasLegacySpaPath = pathLower !== '/' && (
      pathLower.startsWith('/login') ||
      pathLower.startsWith('/register') ||
      pathLower.startsWith('/portal') ||
      pathLower.startsWith('/customer') ||
      pathLower.startsWith('/dashboard') ||
      pathLower.startsWith('/admin') ||
      pathLower.startsWith('/identity')
    );
    if (activePhase === '04') {
      const curHash = window.location.hash || '';
      if (hasLegacySpaPath || (!curHash.toLowerCase().includes('admin') && !curHash.toLowerCase().includes('printing'))) {
        navHistory.replaceRoute({ phase: '04' }, `/${search}#admin`);
      }
    } else if (activePhase === '03') {
      const curHash = window.location.hash || '';
      const hLower = curHash.toLowerCase();
      const isValidPortalHash = hLower.includes('portal') || hLower.includes('printing') || hLower.startsWith('#nin') || hLower.includes('neco');
      if (hasLegacySpaPath || !isValidPortalHash) {
        const targetHash = isValidPortalHash ? curHash : '#portal';
        navHistory.replaceRoute({ phase: '03' }, `/${search}${targetHash}`);
      }
    } else if (activePhase === '06') {
      const curHash = window.location.hash || '';
      const isResetHash = curHash.toLowerCase().startsWith('#reset-password');
      if (hasLegacySpaPath || (!isResetHash && curHash !== '#login')) {
        navHistory.replaceRoute({ phase: '06' }, `/${search}${isResetHash ? curHash : '#login'}`);
      }
    } else if (activePhase === '05') {
      const curHash = window.location.hash || '';
      if (hasLegacySpaPath || !curHash.toLowerCase().includes('identity')) {
        navHistory.replaceRoute({ phase: '05' }, `/${search}#identity`);
      }
    } else if (activePhase === '02') {
      const curHash = window.location.hash || '';
      const hLower = curHash.toLowerCase();
      const stripHash = hLower === '#admin' || hLower === '#portal' || hLower === '#login' || hLower === '#identity';
      if (hasLegacySpaPath || stripHash) {
        const nextHash = stripHash
          ? ''
          : (!curHash && pathLower.startsWith('/register') ? '#register' : curHash);
        navHistory.replaceRoute({ phase: '02', publicPage: activePublicPage }, `/${search}${nextHash}`);
      }
    }
  }, [activePhase, activePublicPage]);

  // Capture referral & campaign deep-link params (?ref=CODE&campaign=CAMP) and auto-open registration when unauthenticated
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const urlParams = new URLSearchParams(window.location.search || '');
      const hashParts = (window.location.hash || '').split('?');
      const hashParams = new URLSearchParams(hashParts[1] || '');
      const refCode = (urlParams.get('ref') || hashParams.get('ref') || '').trim().toUpperCase();
      const campaignCode = (urlParams.get('campaign') || hashParams.get('campaign') || '').trim().toUpperCase();
      if (refCode) {
        sessionStorage.setItem('hambak_referral_code', refCode);
      }
      if (campaignCode) {
        sessionStorage.setItem('hambak_referral_campaign', campaignCode);
      }
      if (refCode && !authLoading && !user) {
        setAuthMode('register');
        setAuthModalOpen(true);
      }
    } catch {
      // Ignore malformed query strings
    }
  }, [authLoading, user]);

  // Verify Paystack wallet funding callback automatically on return (Browser, PWA & Android APK)
  const runReturnedPaymentVerification = async (reference: string, gateway?: string, transactionId?: string) => {
    setPaymentReturnState({
      status: 'verifying',
      message: `Verifying payment reference ${reference}...`,
      reference,
      gateway,
      transactionId,
    });
    try {
      const res = await api.verifyFunding(reference, gateway, transactionId);
      if (res.success && !res.pending) {
        await refreshUser();
        setPaymentReturnState({
          status: 'success',
          message: res.message || `Wallet credited successfully (Ref: ${reference}).`,
          reference,
        });
      } else {
        setPaymentReturnState({
          status: 'pending',
          message: res.message || 'Your payment is still awaiting confirmation. Tap Check Again shortly.',
          reference,
          gateway,
          transactionId,
        });
      }
    } catch (err: any) {
      setPaymentReturnState({
        status: 'error',
        message: err?.message || 'Unable to verify returned payment automatically.',
        reference,
        gateway,
        transactionId,
      });
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined' || authLoading || !user) return;
    try {
      const urlParams = new URLSearchParams(window.location.search || '');
      const h = window.location.hash || '';
      const qIdx = h.indexOf('?');
      const hashParams = qIdx !== -1 ? new URLSearchParams(h.slice(qIdx + 1)) : new URLSearchParams('');

      const isPrinting = Boolean(
        urlParams.get('printing_order') ||
        hashParams.get('printing_order') ||
        h.toLowerCase().startsWith('#printing')
      );
      if (isPrinting) return;

      const isPaymentCallback =
        urlParams.get('payment') === 'verify' ||
        hashParams.get('payment') === 'verify' ||
        Boolean(urlParams.get('trxref') || urlParams.get('tx_ref') || urlParams.get('transaction_id')) ||
        (Boolean(urlParams.get('reference')) && Boolean(urlParams.get('gateway')));

      if (!isPaymentCallback) return;

      const reference = (
        urlParams.get('reference') ||
        urlParams.get('trxref') ||
        urlParams.get('tx_ref') ||
        hashParams.get('reference') ||
        hashParams.get('trxref') ||
        hashParams.get('tx_ref') ||
        ''
      ).trim();
      const gateway = (urlParams.get('gateway') || hashParams.get('gateway') || '').trim() || undefined;
      const transactionId = (urlParams.get('transaction_id') || hashParams.get('transaction_id') || '').trim() || undefined;
      const statusParam = (urlParams.get('status') || hashParams.get('status') || '').toLowerCase();

      const dedupeKey = `${reference}:${transactionId || ''}:${statusParam}`;
      if (!reference && !transactionId) return;
      if (processedPaymentKeyRef.current === dedupeKey) return;
      processedPaymentKeyRef.current = dedupeKey;

      const cleanPhase = shouldRouteToConsole(user) ? '04' : '03';
      const cleanHash = cleanPhase === '04' ? '#admin' : '#portal';
      navHistory.replaceRoute({ phase: cleanPhase }, `/${cleanHash}`);

      if (statusParam === 'cancelled' || statusParam === 'canceled') {
        setPaymentReturnState({
          status: 'error',
          message: `Checkout was cancelled (Ref: ${reference}). No funds were charged.`,
          reference,
        });
        return;
      }

      void runReturnedPaymentVerification(reference, gateway, transactionId);
    } catch {
      // Ignore malformed return params
    }
  }, [authLoading, user]);

  // Handle email verification links (?verify_email=1&token=...&email=... or /verify-email?token=...)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const pathLower = (window.location.pathname || '').toLowerCase();
      const urlParams = new URLSearchParams(window.location.search || '');
      const h = window.location.hash || '';
      const qIdx = h.indexOf('?');
      const hashParams = qIdx !== -1 ? new URLSearchParams(h.slice(qIdx + 1)) : new URLSearchParams('');

      const verifyFlag = urlParams.get('verify_email') || hashParams.get('verify_email');
      const token = (urlParams.get('token') || hashParams.get('token') || '').trim();
      const otpCode = (urlParams.get('code') || hashParams.get('code') || '').trim();
      const emailParam = (urlParams.get('email') || hashParams.get('email') || '').trim();

      const isVerifyEmailLink =
        Boolean((verifyFlag || pathLower.includes('/verify-email')) && (token || (otpCode && emailParam)));

      if (!isVerifyEmailLink) return;
      const dedupeKey = `${token}:${otpCode}:${emailParam}`;
      if (processedEmailVerifyRef.current === dedupeKey) return;
      processedEmailVerifyRef.current = dedupeKey;

      navHistory.replaceRoute(
        userRef.current ? { phase: '03' } : { phase: '02', publicPage: 'home' },
        userRef.current ? '/#portal' : '/'
      );
      setEmailVerifyState({ status: 'verifying', message: 'Confirming your email address...' });

      api.verifyEmail({
        token: token || undefined,
        otp_code: otpCode || undefined,
        email: emailParam || undefined,
      })
        .then(async (res) => {
          await refreshUser();
          setEmailVerifyState({
            status: 'success',
            message: res.message || 'Email verified successfully! Full portal access is now active.',
          });
        })
        .catch((err: any) => {
          setEmailVerifyState({
            status: 'error',
            message: err?.message || 'Verification link is invalid or expired. Request a new code in your portal.',
          });
        });
    } catch {
      // Ignore malformed verification query params
    }
  }, []);

  // Listen for server-enforced 403 PIN_SETUP_REQUIRED events from api.ts
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPinSetupRequired = () => {
      setForcePinSetupOpen(true);
    };
    window.addEventListener('hambak:pin-setup-required', onPinSetupRequired);
    return () => {
      window.removeEventListener('hambak:pin-setup-required', onPinSetupRequired);
    };
  }, []);

  const handleOpenAuth = (mode: 'login' | 'register') => {
    setAuthMode(mode);
    setAuthModalOpen(true);
  };

  const handleNavigate = (page?: string) => {
    const safePage = typeof page === 'string' ? page.trim() : '';
    if (!safePage) {
      return;
    }
    if (safePage === 'register') {
      handleOpenAuth('register');
      return;
    }
    if (safePage === 'login') {
      handleOpenAuth('login');
      return;
    }

    manualPublicBrowseRef.current = true;

    if (safePage.startsWith('verify-student')) {
      const parts = safePage.split('/');
      const sid = parts[1] ? decodeURIComponent(parts[1]) : '';
      const targetUrl = sid ? `/#verify-student/${encodeURIComponent(sid)}` : '/#verify-student';
      setVerifyStudentId(sid);
      setActivePublicPage('verify-student');
      setActivePhase('02');
      navHistory.pushRoute({ phase: '02', publicPage: 'verify-student' }, targetUrl);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const normalized = normalizePublicPageKey(safePage);
    setActivePublicPage(normalized);
    setActivePhase('02');

    let targetUrl = '/';
    if (normalized === 'academy') {
      targetUrl = '/#academy';
    } else if (normalized === 'howItWorks') {
      targetUrl = '/#how-it-works';
    } else if (normalized === 'refundPolicy') {
      targetUrl = '/#refund-policy';
    } else if (normalized === 'home') {
      targetUrl = '/';
    } else {
      targetUrl = `/#${normalized}`;
    }
    navHistory.pushRoute({ phase: '02', publicPage: normalized }, targetUrl);

    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const switchToPublicHome = () => {
    manualPublicBrowseRef.current = true;
    setActivePublicPage('home');
    setActivePhase('02');
    navHistory.pushRoute({ phase: '02', publicPage: 'home' }, '/');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleLaunchPreview = async (
    dashboardOrRole: string,
    mode: 'published' | 'draft' = 'published'
  ) => {
    if (!user || !isConsoleRole(user.role)) return;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res: any = await api.previewAdminDashboard(dashboardOrRole, mode);
      const preview = res?.preview || (res?.target_dashboard && res?.config ? res : null);
      if (res?.success && preview) {
        setPreviewSession({
          targetRole: preview.target_role,
          targetDashboard: preview.target_dashboard,
          mode: preview.mode || mode,
          config: preview.config,
          academy_preview: preview.academy_preview,
        });
        manualPublicBrowseRef.current = false;
        setActivePhase(isConsoleDashboard(preview.target_dashboard) ? '04' : '03');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err: any) {
      setPreviewError(err?.message || 'Unable to launch dashboard preview.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleExitPreview = () => {
    setPreviewSession(null);
    setPreviewError(null);
    manualPublicBrowseRef.current = false;
    setActivePhase('04');
    navHistory.pushRoute({ phase: '04' }, '/#admin');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCustomerLogout = () => {
    setPreviewSession(null);
    setForcePinSetupOpen(false);
    setWalletModalOpen(false);
    setLoginVerifyPending(false);
    void logout();
    manualPublicBrowseRef.current = false;
    setActivePhase('06');
    navHistory.replaceRoute({ phase: '06' }, '/#login');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const renderSessionLoader = (label = 'Verifying portal session...') => (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 gap-3">
      <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
      <p className="text-xs font-medium">{label}</p>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans selection:bg-blue-700 selection:text-white transition-colors">
      {/* EMAIL VERIFICATION LINK STATUS BANNER */}
      {emailVerifyState && (
        <div
          role="status"
          className={`no-print fixed top-3 left-1/2 -translate-x-1/2 z-[86] max-w-md w-[calc(100%-1.5rem)] px-4 py-3 rounded-2xl border shadow-2xl backdrop-blur-md flex items-start gap-3 text-xs ${
            emailVerifyState.status === 'success'
              ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100'
              : emailVerifyState.status === 'verifying'
              ? 'bg-blue-950/95 border-blue-500/50 text-blue-100'
              : 'bg-rose-950/95 border-rose-500/50 text-rose-100'
          }`}
        >
          {emailVerifyState.status === 'verifying' ? (
            <Loader2 className="w-4 h-4 animate-spin text-blue-400 shrink-0 mt-0.5" />
          ) : emailVerifyState.status === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 space-y-1">
            <div className="font-bold">
              {emailVerifyState.status === 'verifying'
                ? 'Verifying Email'
                : emailVerifyState.status === 'success'
                ? 'Email Verified'
                : 'Email Verification Notice'}
            </div>
            <p className="text-[11px] opacity-90 leading-snug">{emailVerifyState.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setEmailVerifyState(null)}
            aria-label="Close email verification notice"
            className="p-1 rounded-lg hover:bg-white/10 transition shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* WALLET PAYMENT CALLBACK VERIFICATION BANNER */}
      {paymentReturnState && (
        <div
          role="status"
          className={`no-print fixed top-3 left-1/2 -translate-x-1/2 z-[85] max-w-md w-[calc(100%-1.5rem)] px-4 py-3 rounded-2xl border shadow-2xl backdrop-blur-md flex items-start gap-3 text-xs ${
            paymentReturnState.status === 'success'
              ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100'
              : paymentReturnState.status === 'verifying'
              ? 'bg-blue-950/95 border-blue-500/50 text-blue-100'
              : paymentReturnState.status === 'pending'
              ? 'bg-amber-950/95 border-amber-500/50 text-amber-100'
              : 'bg-rose-950/95 border-rose-500/50 text-rose-100'
          }`}
        >
          {paymentReturnState.status === 'verifying' ? (
            <Loader2 className="w-4 h-4 animate-spin text-blue-400 shrink-0 mt-0.5" />
          ) : paymentReturnState.status === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 space-y-1.5">
            <div className="font-bold">
              {paymentReturnState.status === 'verifying'
                ? 'Confirming Wallet Deposit'
                : paymentReturnState.status === 'success'
                ? 'Wallet Deposit Confirmed'
                : paymentReturnState.status === 'pending'
                ? 'Awaiting Payment Confirmation'
                : 'Payment Verification Notice'}
            </div>
            <p className="text-[11px] opacity-90 leading-snug">{paymentReturnState.message}</p>
            {(paymentReturnState.status === 'pending' || paymentReturnState.status === 'error') &&
              paymentReturnState.reference && (
                <button
                  type="button"
                  onClick={() =>
                    void runReturnedPaymentVerification(
                      paymentReturnState.reference!,
                      paymentReturnState.gateway,
                      paymentReturnState.transactionId
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-semibold"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Check Again</span>
                </button>
              )}
          </div>
          <button
            type="button"
            onClick={() => setPaymentReturnState(null)}
            aria-label="Close payment notification"
            className="p-1 rounded-lg hover:bg-white/10 transition shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ADMIN CENTRAL DASHBOARD PREVIEW BANNER */}
      {previewSession && user && isConsoleRole(user.role) && (
        <div className="no-print sticky top-0 z-[60] bg-amber-950/95 border-b border-amber-500/40 text-amber-100 px-4 py-2.5 backdrop-blur-md shadow-lg">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-300 font-bold uppercase text-[10px] whitespace-nowrap">
                <Eye className="w-3.5 h-3.5" />
                <span>Admin Preview Mode</span>
              </span>
              <span className="font-semibold text-white">
                Inspecting: {getDashboardLabel(previewSession.targetDashboard)}
              </span>
              <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase ${
                previewSession.mode === 'draft'
                  ? 'bg-purple-500/25 text-purple-200 border border-purple-400/40'
                  : 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
              }`}>
                {previewSession.mode === 'draft' ? 'DRAFT PREVIEW' : 'LIVE PUBLISHED'}
              </span>
              <span className="text-[11px] text-amber-200/80 hidden md:inline">
                (Session preserved as {getRoleLabel(user.role)})
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={previewSession.targetDashboard}
                disabled={previewLoading}
                onChange={e => handleLaunchPreview(e.target.value, previewSession.mode)}
                className="bg-slate-900 border border-amber-500/40 rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none [color-scheme:dark]"
                aria-label="Switch Preview Dashboard"
              >
                {DASHBOARD_CATALOG_FALLBACK.map(d => (
                  <option key={d.key} value={d.key} className="bg-slate-900 text-white">
                    Preview: {d.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={previewLoading}
                onClick={() =>
                  handleLaunchPreview(
                    previewSession.targetDashboard,
                    previewSession.mode === 'draft' ? 'published' : 'draft'
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-semibold whitespace-nowrap transition"
              >
                {previewLoading ? 'Switching...' : previewSession.mode === 'draft' ? 'View Published' : 'View Draft'}
              </button>

              <button
                type="button"
                onClick={handleExitPreview}
                className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold flex items-center gap-1 whitespace-nowrap transition"
              >
                <X className="w-3.5 h-3.5" />
                <span>Exit Preview &amp; Return to Admin</span>
              </button>
            </div>
          </div>
          {previewError && (
            <p className="max-w-7xl mx-auto mt-1 text-[11px] text-rose-300">{previewError}</p>
          )}
        </div>
      )}

      {/* IDENTITY DESK VIEW (PROTECTED) */}
      {activePhase === '05' && (
        authLoading ? renderSessionLoader() : !user ? (
          <Suspense fallback={renderSessionLoader('Loading sign-in screen...')}>
            <CustomerLoginScreen
              notice={
                sessionExpiredNotice?.target === 'customer'
                  ? sessionExpiredNotice.message
                  : 'Authentication required to access the Identity Verification Desk.'
              }
              onSuccess={(loggedInUser) => {
                clearSessionExpiredNotice();
                manualPublicBrowseRef.current = false;
                setActivePhase(shouldRouteToConsole(loggedInUser) ? '04' : '05');
              }}
              onOpenRegister={() => handleOpenAuth('register')}
              onSwitchToPublic={switchToPublicHome}
              onSwitchToAdmin={() => {
                manualPublicBrowseRef.current = false;
                setActivePhase('04');
              }}
            />
          </Suspense>
        ) : (
          <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs shadow-sm">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-700 text-white flex items-center justify-center shrink-0">
                  <Fingerprint className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-bold text-slate-900 dark:text-white text-sm">
                    Identity Verification &amp; NIN/BVN Services Desk
                  </div>
                  <p className="text-slate-500 dark:text-slate-400 text-[11px] mt-0.5">
                    Instant verification, slip printing, and profile record services.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {shouldRouteToConsole(user) ? (
                  <button
                    type="button"
                    onClick={() => setActivePhase('04')}
                    className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs flex items-center gap-1.5 transition"
                  >
                    <Shield className="w-3.5 h-3.5" />
                    <span>{getRoleLabel(user?.role)} Console</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActivePhase('03')}
                    className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white font-semibold text-xs flex items-center gap-1.5 transition"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{getDashboardLabel(user?.assigned_dashboard || user?.role)}</span>
                  </button>
                )}
              </div>
            </div>

            <Suspense fallback={renderSessionLoader('Loading Identity Services...')}>
              <NinServicesPage />
            </Suspense>
          </main>
        )
      )}

      {/* SUPER ADMIN DASHBOARD VIEW (PROTECTED) */}
      {activePhase === '04' && (
        user?.must_change_password ? renderSessionLoader('Password update required before opening console...') : (
        <Suspense fallback={renderSessionLoader('Loading Admin Console...')}>
          <SuperAdminDashboard
            onSwitchToCustomerPortal={() => {
              manualPublicBrowseRef.current = false;
              if (!user) {
                setActivePhase('03');
                return;
              }
              if (!shouldRouteToConsole(user)) {
                setActivePhase('03');
                return;
              }
              void handleLaunchPreview('customer', 'published');
            }}
            onSwitchToPublic={switchToPublicHome}
            onLaunchPreview={handleLaunchPreview}
            previewConfig={
              previewSession && isConsoleDashboard(previewSession.targetDashboard)
                ? previewSession.config
                : null
            }
            previewDashboardKey={
              previewSession && isConsoleDashboard(previewSession.targetDashboard)
                ? previewSession.targetDashboard
                : null
            }
            isPreviewMode={Boolean(
              previewSession && isConsoleDashboard(previewSession.targetDashboard)
            )}
            sessionNotice={
              sessionExpiredNotice?.target === 'admin' ? sessionExpiredNotice.message : null
            }
          />
        </Suspense>
        )
      )}

      {/* CUSTOMER LOGIN PAGE (#login / #reset-password) */}
      {activePhase === '06' && (
        authLoading && !loginVerifyPending ? renderSessionLoader() : (
          <Suspense fallback={renderSessionLoader('Loading sign-in screen...')}>
            <CustomerLoginScreen
              initialMode={initialResetParams ? 'reset_password' : undefined}
              initialEmail={initialResetParams?.email}
              initialResetToken={initialResetParams?.token}
              notice={
                sessionExpiredNotice?.target === 'customer'
                  ? sessionExpiredNotice.message
                  : null
              }
              onVerifyPendingChange={setLoginVerifyPending}
              onSuccess={(loggedInUser) => {
                clearSessionExpiredNotice();
                setInitialResetParams(null);
                setLoginVerifyPending(false);
                manualPublicBrowseRef.current = false;
                setActivePhase(shouldRouteToConsole(loggedInUser || user) ? '04' : '03');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onOpenRegister={() => {
                clearSessionExpiredNotice();
                handleOpenAuth('register');
              }}
              onSwitchToPublic={() => {
                clearSessionExpiredNotice();
                switchToPublicHome();
              }}
              onSwitchToAdmin={() => {
                clearSessionExpiredNotice();
                setLoginVerifyPending(false);
                manualPublicBrowseRef.current = false;
                setActivePhase('04');
              }}
            />
          </Suspense>
        )
      )}

      {/* CUSTOMER / STUDENT / AGENT PORTAL VIEW (STRICT AUTH GUARD) */}
      {activePhase === '03' && (
        authLoading && !loginVerifyPending ? renderSessionLoader() : (!user || loginVerifyPending) ? (
          <Suspense fallback={renderSessionLoader('Loading sign-in screen...')}>
            <CustomerLoginScreen
              onVerifyPendingChange={setLoginVerifyPending}
              notice={
                sessionExpiredNotice?.target === 'customer'
                  ? sessionExpiredNotice.message
                  : token && !user
                  ? 'Saved session preserved while offline or reconnecting. Your portal will open automatically once connection resumes.'
                  : 'Please sign in with your portal credentials to access your dashboard.'
              }
              onSuccess={(loggedInUser) => {
                clearSessionExpiredNotice();
                setLoginVerifyPending(false);
                manualPublicBrowseRef.current = false;
                setActivePhase(shouldRouteToConsole(loggedInUser || user) ? '04' : '03');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onOpenRegister={() => handleOpenAuth('register')}
              onSwitchToPublic={switchToPublicHome}
              onSwitchToAdmin={() => {
                setLoginVerifyPending(false);
                manualPublicBrowseRef.current = false;
                setActivePhase('04');
              }}
            />
          </Suspense>
        ) : user.must_change_password ? (
          renderSessionLoader('Password update required before opening portal...')
        ) : (
          <RootErrorBoundary scopeLabel="Customer Portal">
            <Suspense fallback={renderSessionLoader('Loading Customer Portal...')}>
              <CustomerDashboard
                onOpenFundModal={() => setWalletModalOpen(true)}
                onSwitchToPublic={switchToPublicHome}
                onSwitchToAdmin={() => {
                  manualPublicBrowseRef.current = false;
                  setActivePhase(user && !shouldRouteToConsole(user) ? '03' : '04');
                }}
                onLogout={handleCustomerLogout}
                previewConfig={
                  previewSession && !isConsoleDashboard(previewSession.targetDashboard)
                    ? previewSession.config
                    : null
                }
                previewRole={
                  previewSession && !isConsoleDashboard(previewSession.targetDashboard)
                    ? previewSession.targetRole
                    : undefined
                }
                previewAcademyData={
                  previewSession && !isConsoleDashboard(previewSession.targetDashboard)
                    ? previewSession.academy_preview
                    : undefined
                }
                isPreviewMode={Boolean(
                  previewSession && !isConsoleDashboard(previewSession.targetDashboard)
                )}
              />
            </Suspense>
          </RootErrorBoundary>
        )
      )}

      {/* PUBLIC WEBSITE VIEW */}
      {activePhase === '02' && (
        <>
          <PublicNavbar
            activePage={activePublicPage}
            onNavigate={handleNavigate}
            onOpenAuth={handleOpenAuth}
            onOpenCmsStudio={() => setCmsStudioOpen(true)}
            onSwitchToCustomerDashboard={() => {
              manualPublicBrowseRef.current = false;
              setActivePhase('03');
              navHistory.pushRoute({ phase: '03' }, '/#portal');
            }}
            onSwitchToAdminDashboard={() => {
              manualPublicBrowseRef.current = false;
              setActivePhase('04');
              navHistory.pushRoute({ phase: '04' }, '/#admin');
            }}
            onOpenWalletModal={() => setWalletModalOpen(true)}
          />

          <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
            {activePublicPage === 'home' && (
              <LandingPage onNavigate={handleNavigate} onOpenAuth={handleOpenAuth} />
            )}

            {activePublicPage !== 'home' && (
              <Suspense
                fallback={
                  <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                    <p className="text-xs font-medium">Loading page...</p>
                  </div>
                }
              >
                {activePublicPage === 'about' && (
                  <AboutPage onNavigate={handleNavigate} onOpenAuth={handleOpenAuth} />
                )}

                {activePublicPage === 'services' && (
                  <ServicesPage onNavigate={handleNavigate} onOpenAuth={handleOpenAuth} />
                )}

                {activePublicPage === 'howItWorks' && (
                  <HowItWorksPage onNavigate={handleNavigate} onOpenAuth={handleOpenAuth} />
                )}

                {activePublicPage === 'academy' && (
                  <AcademyPage
                    onNavigate={handleNavigate}
                    onOpenAuth={handleOpenAuth}
                    activationToken={academyActivationToken}
                    onActivationComplete={async () => {
                      setAcademyActivationToken(null);
                      manualPublicBrowseRef.current = false;
                      if (typeof window !== 'undefined') {
                        navHistory.replaceRoute({ phase: '03' }, '/#portal');
                      }
                      await refreshUser();
                      setActivePhase('03');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  />
                )}

                {activePublicPage === 'verify-student' && (
                  <StudentVerifyPage initialStudentId={verifyStudentId} onNavigate={handleNavigate} />
                )}

                {activePublicPage === 'rates' && (
                  <div className="space-y-8 py-4">
                    <div className="space-y-3 max-w-2xl">
                      <div className="flex items-center gap-2 text-xs font-bold text-blue-700 dark:text-blue-400">
                        <Calculator className="w-4 h-4" />
                        <span>Live Tariff Estimator</span>
                      </div>
                      <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white">
                        Wholesale Rates &amp; Fee Calculator
                      </h1>
                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        Check live NGN pricing for NIN verification, BVN lookup, SME &amp; gifting data plans, and airtime discounts.
                      </p>
                    </div>
                    <RatesCalculator onActionClick={() => handleOpenAuth('register')} />
                  </div>
                )}

                {activePublicPage === 'announcements' && <AnnouncementsPage />}

                {activePublicPage === 'faq' && <FaqPage onNavigate={handleNavigate} />}

                {activePublicPage === 'contact' && <ContactPage />}

                {activePublicPage === 'terms' && <TermsPage />}

                {activePublicPage === 'privacy' && <PrivacyPage />}

                {activePublicPage === 'refundPolicy' && <RefundPolicyPage />}
              </Suspense>
            )}
          </main>

          <Footer onNavigate={handleNavigate} onOpenAuth={handleOpenAuth} />
        </>
      )}

      {/* FALLBACK */}
      {activePhase !== '02' && activePhase !== '03' && activePhase !== '04' && activePhase !== '05' && activePhase !== '06' && (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <p className="text-slate-500 dark:text-slate-400 text-sm">Redirecting to home...</p>
          <button
            type="button"
            onClick={switchToPublicHome}
            className="mt-4 px-4 py-2 bg-blue-700 hover:bg-blue-600 text-white rounded-xl text-xs font-semibold"
          >
            Go to Home
          </button>
        </div>
      )}

      {/* Auth Modal */}
      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthModal
            isOpen={authModalOpen}
            onClose={() => {
              setAuthModalOpen(false);
              if (typeof window !== 'undefined' && window.location.hash.toLowerCase() === '#register') {
                navHistory.replaceRoute({ phase: '02', publicPage: activePublicPage }, '/');
              }
            }}
            initialMode={authMode}
            onSuccess={(loggedInUser) => {
              manualPublicBrowseRef.current = false;
              if (shouldRouteToConsole(loggedInUser || user)) {
                setActivePhase('04');
              } else {
                setActivePhase('03');
              }
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        </Suspense>
      )}

      {/* CMS Studio Modal */}
      {cmsStudioOpen && (
        <Suspense fallback={null}>
          <CmsStudioModal isOpen={cmsStudioOpen} onClose={() => setCmsStudioOpen(false)} />
        </Suspense>
      )}

      {/* Wallet Modal */}
      {walletModalOpen && (
        <Suspense fallback={null}>
          <WalletModal isOpen={walletModalOpen} onClose={() => setWalletModalOpen(false)} />
        </Suspense>
      )}

      {/* Compulsory Permanent Password Change Overlay (after Super Admin temporary password reset) */}
      {Boolean(user && !previewSession && user.must_change_password) && (
        <Suspense fallback={null}>
          <MandatoryPasswordResetModal
            isOpen={true}
            onLogout={handleCustomerLogout}
          />
        </Suspense>
      )}

      {/* Compulsory Transaction PIN Activation Overlay (gated until password rotation & email verified) */}
      {Boolean(
        user &&
        !previewSession &&
        !user.must_change_password &&
        (user.role === 'customer' || user.role === 'student' || user.role === 'agent') &&
        (!user.email_verification_required || Boolean(user.email_verified)) &&
        !user.has_transaction_pin &&
        (pinPolicy?.require_pin_activation_for_all_customers || forcePinSetupOpen)
      ) && (
        <Suspense fallback={null}>
          <MandatoryPinSetupModal
            isOpen={true}
            onCompleted={() => setForcePinSetupOpen(false)}
            onLogout={handleCustomerLogout}
          />
        </Suspense>
      )}

      {/* Small Collapsible Customer Support Assistant (Public & Customer Views Only) */}
      {(activePhase === '02' || activePhase === '03') && !authModalOpen && !walletModalOpen && (
        <Suspense fallback={null}>
          <SupportChatWidget user={user} />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <RootErrorBoundary scopeLabel="Application">
      <ThemeProvider>
        <AuthProvider>
          <CmsProvider>
            <PwaInstallProvider>
              <MainAppContent />
            </PwaInstallProvider>
          </CmsProvider>
        </AuthProvider>
      </ThemeProvider>
    </RootErrorBoundary>
  );
}
