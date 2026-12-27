/**
 * @file CustomerDashboard.tsx
 * Phase 3 Complete Customer Dashboard shell.
 * Implements 14 functional pages with responsive sidebar, live metrics,
 * quick wallet funding, unread notification counter, and seamless app switches.
 */

import React, { Suspense, useState, useEffect, useRef } from 'react';
import { lazyRetry } from '../../lib/lazyWithRetry';
import { useAuth } from '../../context/AuthContext';
import { useCms } from '../../context/CmsContext';
import { ThemeToggle } from '../ThemeToggle';
import { BrandLogo } from '../common/BrandLogo';
import { InstallAppButton } from '../pwa/InstallPromptSystem';
import { getInitialsAvatar } from '../../lib/avatar';
import { api } from '../../lib/api';
import { navHistory, useBackOverlay } from '../../lib/navigationHistory';
import {
  getDashboardLabel,
  getRoleLabel,
  normalizeDashboardKey,
  shouldRouteToConsole,
} from '../../lib/roles';
import {
  LayoutDashboard,
  ShieldCheck,
  Smartphone,
  Wallet,
  ShoppingBag,
  Zap,
  GraduationCap,
  BarChart3,
  Receipt,
  Package,
  Bell,
  Inbox,
  User as UserIcon,
  Settings,
  HelpCircle,
  Menu,
  X,
  Plus,
  ArrowUpRight,
  ExternalLink,
  LogOut,
  ChevronRight,
  Sparkles,
  Layers,
  Gift,
  Printer,
  Mail,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Lock,
  BookOpen,
  Calendar,
  ClipboardCheck,
  Laptop,
  FileText,
  Megaphone,
  BellRing,
  Code2,
} from 'lucide-react';
import {
  dismissPushPrompt,
  getNotificationCategoryMeta,
  getSeenNotificationIds,
  isNotificationSoundMuted,
  isPushPromptDismissed,
  isWebPushSupported,
  playNotificationChime,
  saveSeenNotificationIds,
  urlBase64ToUint8Array,
} from '../../lib/notificationAlerts';
import {
  hasNativePermissionBridge,
  requestAndroidNativePermission,
} from '../../lib/hacos/mediaPermissions';
import { RoleDashboardConfig, User } from '../../types';
import type { InstructorSectionKey } from '../instructor/InstructorDashboard';

// Code-split portal child modules so each section loads cleanly on demand
const DashboardOverview = lazyRetry(() => import('./DashboardOverview'), 'DashboardOverview');
const InstructorDashboard = lazyRetry(() => import('../instructor/InstructorDashboard'), 'InstructorDashboard');
const NinServicesPage = lazyRetry(() => import('./NinServicesPage'), 'NinServicesPage');
const TelecomPage = lazyRetry(() => import('./TelecomPage'), 'TelecomPage');
const WalletPage = lazyRetry(() => import('./WalletPage'), 'WalletPage');
const DigitalServicesPage = lazyRetry(() => import('./DigitalServicesPage'), 'DigitalServicesPage');
const StoreComingSoonPage = lazyRetry(() => import('./StoreComingSoonPage'), 'StoreComingSoonPage');
const AcademyComingSoonPage = lazyRetry(() => import('./AcademyComingSoonPage'), 'AcademyComingSoonPage');
const ReportsComingSoonPage = lazyRetry(() => import('./ReportsComingSoonPage'), 'ReportsComingSoonPage');
const TransactionsPage = lazyRetry(() => import('./TransactionsPage'), 'TransactionsPage');
const OrdersPage = lazyRetry(() => import('./OrdersPage'), 'OrdersPage');
const NotificationsPage = lazyRetry(() => import('./NotificationsPage'), 'NotificationsPage');
const MessagesPage = lazyRetry(() => import('./MessagesPage'), 'MessagesPage');
const ProfilePage = lazyRetry(() => import('./ProfilePage'), 'ProfilePage');
const SettingsPage = lazyRetry(() => import('./SettingsPage'), 'SettingsPage');
const SupportPage = lazyRetry(() => import('./SupportPage'), 'SupportPage');
const CustomerKycPage = lazyRetry(() => import('./CustomerKycPage'), 'CustomerKycPage');
const ReferralCentrePage = lazyRetry(() => import('./ReferralCentrePage'), 'ReferralCentrePage');
const PrintingServicesPage = lazyRetry(() => import('./PrintingServicesPage'), 'PrintingServicesPage');
const NecoNceeHub = lazyRetry(() => import('./neco/NecoNceeHub'), 'NecoNceeHub');
const DeveloperPortalPage = lazyRetry(() => import('../developer/DeveloperPortalPage'), 'DeveloperPortalPage');

interface CustomerDashboardProps {
  onOpenFundModal: () => void;
  onSwitchToPublic: () => void;
  onSwitchToPhaseConsole?: () => void;
  onSwitchToAdmin?: () => void;
  onLogout?: () => void;
  emailVerifiedNotice?: string | null;
  onDismissEmailVerifiedNotice?: () => void;
  previewConfig?: RoleDashboardConfig | null;
  previewRole?: string;
  previewAcademyData?: any;
  isPreviewMode?: boolean;
}

export type CustomerPageKey =
  | 'overview'
  | 'instructor_overview'
  | 'instructor_courses'
  | 'instructor_classes'
  | 'instructor_attendance'
  | 'instructor_practicals'
  | 'instructor_assessments'
  | 'instructor_announcements'
  | 'nin'
  | 'neco_ncee'
  | 'telecom'
  | 'printing'
  | 'wallet'
  | 'referrals'
  | 'store'
  | 'digital'
  | 'developer_portal'
  | 'academy'
  | 'reports'
  | 'transactions'
  | 'orders'
  | 'notifications'
  | 'messages'
  | 'kyc'
  | 'profile'
  | 'settings'
  | 'support';

interface NavItem {
  id: CustomerPageKey;
  label: string;
  icon: React.FC<{ className?: string }>;
  badge?: string;
  isComingSoon?: boolean;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

export function CustomerDashboard({
  onOpenFundModal,
  onSwitchToPublic,
  onSwitchToAdmin,
  onLogout,
  emailVerifiedNotice,
  onDismissEmailVerifiedNotice,
  previewConfig,
  previewRole,
  previewAcademyData,
  isPreviewMode = false,
}: CustomerDashboardProps) {
  const { user, logout, refreshUser } = useAuth();
  const { branding } = useCms();
  const activeConfig = isPreviewMode && previewConfig ? previewConfig : user?.dashboard_config || null;
  const effectiveDashboardKey = normalizeDashboardKey(
    activeConfig?.dashboard_key || user?.assigned_dashboard,
    previewRole || user?.role
  );
  const resolveConfiguredCustomerPage = (defaultTab?: string): CustomerPageKey => {
    const raw = (defaultTab || '').trim().toLowerCase();
    if (effectiveDashboardKey === 'instructor' && (!raw || raw === 'dashboard' || raw === 'overview')) {
      return 'instructor_overview';
    }
    const map: Record<string, CustomerPageKey> = {
      dashboard: 'overview',
      overview: 'overview',
      instructor_overview: 'instructor_overview',
      instructor_courses: 'instructor_courses',
      instructor_classes: 'instructor_classes',
      instructor_attendance: 'instructor_attendance',
      instructor_practicals: 'instructor_practicals',
      instructor_assessments: 'instructor_assessments',
      instructor_announcements: 'instructor_announcements',
      nin: 'nin',
      neco: 'neco_ncee',
      neco_ncee: 'neco_ncee',
      'neco-ncee': 'neco_ncee',
      telecom: 'telecom',
      printing: 'printing',
      wallet: 'wallet',
      referrals: 'referrals',
      store: 'store',
      digital: 'digital',
      developer_portal: 'developer_portal',
      academy: 'academy',
      reports: 'reports',
      transactions: 'transactions',
      orders: 'orders',
      notifications: 'notifications',
      messages: 'messages',
      kyc: 'kyc',
      profile: 'profile',
      settings: 'settings',
      support: 'support',
    };
    return map[raw] || 'overview';
  };

  const baseNavSections: NavSection[] =
    effectiveDashboardKey === 'instructor'
      ? [
          {
            title: 'Academy Faculty Desk',
            items: [
              { id: 'instructor_overview', label: 'Faculty Overview', icon: GraduationCap },
              { id: 'instructor_courses', label: 'Courses & Lessons', icon: BookOpen },
              { id: 'instructor_classes', label: 'Classes & Timetable', icon: Calendar },
              { id: 'instructor_attendance', label: 'Attendance Register', icon: ClipboardCheck },
              { id: 'instructor_practicals', label: 'Practical Lab Sessions', icon: Laptop },
              { id: 'instructor_assessments', label: 'Assessments & Grading', icon: FileText },
              { id: 'instructor_announcements', label: 'Announcements & Faculty', icon: Megaphone },
            ],
          },
          {
            title: 'Account & Communication',
            items: [
              { id: 'notifications', label: 'Notifications', icon: Bell },
              { id: 'messages', label: 'Messages', icon: Inbox },
              { id: 'profile', label: 'My Profile', icon: UserIcon },
              { id: 'settings', label: 'Security & Password', icon: Settings },
              { id: 'support', label: 'Help & Support Desk', icon: HelpCircle },
            ],
          },
        ]
      : [
          {
            title: 'Main Services',
            items: [
              { id: 'overview', label: 'Dashboard Overview', icon: LayoutDashboard },
              { id: 'nin', label: 'NIN & Identity Services', icon: ShieldCheck, badge: 'Official' },
              { id: 'neco_ncee', label: 'NECO NCEE Registration', icon: GraduationCap, badge: 'NCEE' },
              { id: 'telecom', label: 'Telecom & VTU Services', icon: Smartphone },
              { id: 'printing', label: 'Printing & Document Services', icon: Printer, badge: 'Print' },
              { id: 'wallet', label: 'My Wallet', icon: Wallet },
              { id: 'referrals', label: 'Referrals & Rewards', icon: Gift, badge: 'Earn' },
            ],
          },
          {
            title: 'Digital Utilities',
            items: [
              { id: 'store', label: 'HambakTech Store', icon: ShoppingBag, isComingSoon: true },
              { id: 'digital', label: 'Digital Services', icon: Zap },
              { id: 'developer_portal', label: 'Developer Portal & API Docs', icon: Code2, badge: 'API' },
              {
                id: 'academy',
                label: effectiveDashboardKey === 'student' ? 'My Academy & ID Card' : 'HambakTech Academy',
                icon: GraduationCap,
                badge: effectiveDashboardKey === 'student' ? 'Student' : 'Apply / Track',
              },
              { id: 'reports', label: 'Reports & Audits', icon: BarChart3, isComingSoon: true },
            ],
          },
          {
            title: 'History & Audits',
            items: [
              { id: 'transactions', label: 'Transactions', icon: Receipt },
              { id: 'orders', label: 'Order History', icon: Package },
              { id: 'notifications', label: 'Notifications', icon: Bell },
              { id: 'messages', label: 'Delivered Messages', icon: Inbox },
            ],
          },
          {
            title: 'Account & Security',
            items: [
              {
                id: 'kyc',
                label: 'Identity & KYC',
                icon: ShieldCheck,
                badge: user?.kyc_status === 'verified' ? 'Verified' : 'Required',
              },
              { id: 'profile', label: 'My Profile', icon: UserIcon },
              { id: 'settings', label: 'Security & PIN', icon: Settings },
              { id: 'support', label: 'Help & Support Desk', icon: HelpCircle },
            ],
          },
        ];

  // Apply dynamic role dashboard config overrides (labels, order, visibility, coming_soon, disabled)
  const moduleOverrides = new Map(
    (activeConfig?.modules || []).map(m => [m.id === 'dashboard' ? 'overview' : m.id, m])
  );
  const navSections: NavSection[] = baseNavSections
    .map(sec => {
      const filteredItems = sec.items
        .map(item => {
          const ov = moduleOverrides.get(item.id);
          if (item.id === 'developer_portal') {
            if (!ov || !ov.visible || ov.status === 'disabled') return null;
          }
          if (!ov) return { ...item, _order: 999 };
          if (!ov.visible || ov.status === 'disabled') return null;
          return {
            ...item,
            label: ov.label || item.label,
            isComingSoon: ov.status === 'coming_soon',
            _order: ov.order ?? 999,
          };
        })
        .filter((x): x is NavItem & { _order: number } => Boolean(x))
        .sort((a, b) => a._order - b._order);
      return {
        title: sec.title,
        items: filteredItems,
      };
    })
    .filter(sec => sec.items.length > 0);

  const allowedPageIds = new Set<CustomerPageKey>(
    navSections.flatMap(sec => sec.items.map(i => i.id))
  );
  const firstAllowedPage: CustomerPageKey = navSections[0]?.items[0]?.id || 'overview';
  const allowedIdsSignature = Array.from(allowedPageIds).join(',');

  const [initialNinServiceView, setInitialNinServiceView] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const h = window.location.hash || '';
      const qIdx = h.indexOf('?');
      if (h.toLowerCase().includes('#nin') && qIdx !== -1) {
        const hashParams = new URLSearchParams(h.slice(qIdx + 1));
        const svc = hashParams.get('service');
        if (svc) return svc;
      }
      const searchParams = new URLSearchParams(window.location.search || '');
      return searchParams.get('service') || null;
    }
    return null;
  });

  const [currentPage, setCurrentPage] = useState<CustomerPageKey>(() => {
    if (typeof window !== 'undefined') {
      const h = window.location.hash.toLowerCase();
      const s = window.location.search.toLowerCase();
      if (h.includes('#portal') || h.includes('customer')) {
        const qIdx = h.indexOf('?');
        if (qIdx !== -1) {
          const tabParam = new URLSearchParams(h.slice(qIdx + 1)).get('tab') as CustomerPageKey | null;
          if (tabParam && allowedPageIds.has(tabParam)) {
            return tabParam;
          }
        }
      }
      const entryPage = navHistory.getCurrentEntry().customerPage as CustomerPageKey | undefined;
      if (entryPage && allowedPageIds.has(entryPage)) {
        return entryPage;
      }
      if ((h.includes('printing') || s.includes('printing_order')) && allowedPageIds.has('printing')) {
        return 'printing';
      }
      if ((h.includes('neco-ncee') || h.includes('neco_ncee') || s.includes('service=neco_ncee')) && allowedPageIds.has('neco_ncee')) {
        return 'neco_ncee';
      }
      if ((h.includes('#nin') || s.includes('service=')) && allowedPageIds.has('nin')) {
        return 'nin';
      }
    }
    const configured = resolveConfiguredCustomerPage(activeConfig?.default_tab);
    return allowedPageIds.has(configured) ? configured : firstAllowedPage;
  });
  const [initialPrintOrderRef, setInitialPrintOrderRef] = useState<string | undefined>(() => {
    if (typeof window !== 'undefined') {
      const h = window.location.hash || '';
      const qIdx = h.indexOf('?');
      if (h.toLowerCase().includes('printing') && qIdx !== -1) {
        const hashParams = new URLSearchParams(h.slice(qIdx + 1));
        const fromHash = hashParams.get('order') || hashParams.get('printing_order');
        if (fromHash) return fromHash;
      }
      const searchParams = new URLSearchParams(window.location.search || '');
      return searchParams.get('order') || searchParams.get('printing_order') || undefined;
    }
    return undefined;
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  useBackOverlay(mobileMenuOpen, () => setMobileMenuOpen(false), 'customer_mobile_drawer');
  const lastWorkspaceKeyRef = useRef<string>('');
  const [verifyOtpCode, setVerifyOtpCode] = useState<string>('');
  const [verifyBusy, setVerifyBusy] = useState<boolean>(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyNeedsResend, setVerifyNeedsResend] = useState<boolean>(false);
  const [verifySuccess, setVerifySuccess] = useState<string | null>(null);
  const [verifiedBannerMsg, setVerifiedBannerMsg] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState<number>(0);
  const [highlightVerifyBanner, setHighlightVerifyBanner] = useState<boolean>(false);
  const verifyOtpInputRef = useRef<HTMLInputElement | null>(null);

  // Live notification polling, unread badge, toast stack & Web Push opt-in prompt
  const [unreadNotifCount, setUnreadNotifCount] = useState<number>(0);
  const [liveToasts, setLiveToasts] = useState<
    Array<{
      id: string;
      title: string;
      message: string;
      category?: string;
      action_link?: string | null;
      type?: string;
    }>
  >([]);
  const [showPushPrompt, setShowPushPrompt] = useState<boolean>(false);
  const [enablingPush, setEnablingPush] = useState<boolean>(false);
  const [pushPromptMsg, setPushPromptMsg] = useState<string | null>(null);
  const notifBootstrappedRef = useRef<boolean>(false);

  // Enforce configured default_tab when user/workspace/config changes and clamp away disabled/hidden modules
  useEffect(() => {
    if (!user) {
      lastWorkspaceKeyRef.current = '';
      return;
    }
    const workspaceKey = `${user.id}:${effectiveDashboardKey}:${isPreviewMode ? 'preview' : 'live'}:${activeConfig?.default_tab || ''}`;
    if (lastWorkspaceKeyRef.current !== workspaceKey) {
      lastWorkspaceKeyRef.current = workspaceKey;
      const h = typeof window !== 'undefined' ? window.location.hash.toLowerCase() : '';
      const s = typeof window !== 'undefined' ? window.location.search.toLowerCase() : '';
      const entryPage = navHistory.getCurrentEntry().customerPage as CustomerPageKey | undefined;
      let tabFromHash: CustomerPageKey | null = null;
      if (h.includes('#portal') || h.includes('customer')) {
        const qIdx = h.indexOf('?');
        if (qIdx !== -1) {
          tabFromHash = new URLSearchParams(h.slice(qIdx + 1)).get('tab') as CustomerPageKey | null;
        }
      }
      if (tabFromHash && allowedPageIds.has(tabFromHash)) {
        setCurrentPage(tabFromHash);
      } else if (entryPage && allowedPageIds.has(entryPage)) {
        setCurrentPage(entryPage);
      } else if ((h.includes('printing') || s.includes('printing_order')) && allowedPageIds.has('printing')) {
        setCurrentPage('printing');
      } else if ((h.includes('neco-ncee') || h.includes('neco_ncee') || s.includes('service=neco_ncee')) && allowedPageIds.has('neco_ncee')) {
        setCurrentPage('neco_ncee');
      } else if ((h.includes('#nin') || s.includes('service=')) && allowedPageIds.has('nin')) {
        setCurrentPage('nin');
      } else {
        const configured = resolveConfiguredCustomerPage(activeConfig?.default_tab);
        const resolved = allowedPageIds.has(configured) ? configured : firstAllowedPage;
        setCurrentPage(resolved);
        navHistory.replaceRoute({
          phase: '03',
          customerPage: resolved,
        });
      }
      return;
    }
    if (!allowedPageIds.has(currentPage)) {
      setCurrentPage(firstAllowedPage);
    }
  }, [user?.id, effectiveDashboardKey, isPreviewMode, activeConfig?.default_tab, allowedIdsSignature, currentPage]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    return navHistory.subscribe(({ entry, source }) => {
      if (source !== 'pop' && source !== 'hash') return;
      if (entry.phase && entry.phase !== '03') return;

      const h = window.location.hash || '';
      const hLower = h.toLowerCase();
      const s = window.location.search || '';

      if (hLower.startsWith('#nin')) {
        if (allowedPageIds.has('nin')) {
          setCurrentPage('nin');
        }
        const qIdx = h.indexOf('?');
        if (qIdx !== -1) {
          const hashParams = new URLSearchParams(h.slice(qIdx + 1));
          const svc = hashParams.get('service');
          setInitialNinServiceView(svc || null);
        } else if (entry.ninService !== undefined) {
          setInitialNinServiceView(entry.ninService || null);
        }
        return;
      }

      if (
        hLower.includes('neco-ncee') ||
        hLower.includes('neco_ncee') ||
        s.toLowerCase().includes('service=neco_ncee')
      ) {
        if (allowedPageIds.has('neco_ncee')) {
          setCurrentPage('neco_ncee');
        }
        return;
      }

      if (hLower.includes('printing') || s.toLowerCase().includes('printing_order')) {
        if (allowedPageIds.has('printing')) {
          setCurrentPage('printing');
        }
        const qIdx = h.indexOf('?');
        if (qIdx !== -1) {
          const hashParams = new URLSearchParams(h.slice(qIdx + 1));
          const ord = hashParams.get('order') || hashParams.get('printing_order');
          if (ord) {
            setInitialPrintOrderRef(ord);
            return;
          }
        }
        const searchParams = new URLSearchParams(s);
        const ordSearch = searchParams.get('order') || searchParams.get('printing_order') || undefined;
        if (ordSearch) setInitialPrintOrderRef(ordSearch);
        return;
      }

      // Restore exact previous portal tab (wallet, transactions, telecom, settings, profile, referrals, academy, overview, etc.)
      if (hLower.includes('#portal') || hLower.includes('customer')) {
        const qIdx = h.indexOf('?');
        if (qIdx !== -1) {
          const tabParam = new URLSearchParams(h.slice(qIdx + 1)).get('tab') as CustomerPageKey | null;
          if (tabParam && allowedPageIds.has(tabParam)) {
            setCurrentPage(tabParam);
            return;
          }
        }
        if (entry.customerPage && allowedPageIds.has(entry.customerPage as CustomerPageKey)) {
          setCurrentPage(entry.customerPage as CustomerPageKey);
          return;
        }
        const configured = resolveConfiguredCustomerPage(activeConfig?.default_tab);
        setCurrentPage(allowedPageIds.has(configured) ? configured : firstAllowedPage);
        return;
      }

      if (entry.customerPage && allowedPageIds.has(entry.customerPage as CustomerPageKey)) {
        setCurrentPage(entry.customerPage as CustomerPageKey);
      }
    });
  }, [allowedIdsSignature, activeConfig?.default_tab, firstAllowedPage]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [resendCooldown]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onEmailVerificationRequired = () => {
      setHighlightVerifyBanner(true);
      setVerifyError('Please verify your email address to unlock wallet funding, identity verification, and service transactions.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      window.setTimeout(() => verifyOtpInputRef.current?.focus(), 200);
    };
    window.addEventListener('hambak:email-verification-required', onEmailVerificationRequired);
    return () => window.removeEventListener('hambak:email-verification-required', onEmailVerificationRequired);
  }, []);

  // Poll customer notifications every 45s & listen for Service Worker Web Push events
  useEffect(() => {
    if (!user || isPreviewMode) return;
    let active = true;

    const mapActionLinkToPage = (link?: string | null): CustomerPageKey => {
      const s = String(link || '').toLowerCase();
      if (s.includes('telecom') || s.includes('airtime') || s.includes('data')) return 'telecom';
      if (s.includes('wallet') || s.includes('fund')) return 'wallet';
      if (s.includes('nin') || s.includes('bvn')) return 'nin';
      if (s.includes('neco')) return 'neco_ncee';
      if (s.includes('print')) return 'printing';
      if (s.includes('transaction')) return 'transactions';
      if (s.includes('order')) return 'orders';
      if (s.includes('kyc')) return 'kyc';
      if (s.includes('security') || s.includes('setting')) return 'settings';
      if (s.includes('academy')) return 'academy';
      return 'notifications';
    };

    const pollNotifications = async (silentToast = false) => {
      try {
        const res = await api.getCustomerNotifications(15);
        if (!active || !res) return;
        const count = Number(res.unread_count ?? 0);
        setUnreadNotifCount(count);
        const list = Array.isArray(res.notifications) ? res.notifications : [];
        const seen = getSeenNotificationIds(user.id);

        if (!notifBootstrappedRef.current) {
          notifBootstrappedRef.current = true;
          list.forEach(item => seen.add(String(item.id)));
          saveSeenNotificationIds(user.id, seen);
          return;
        }

        const newlyArrived = list.filter(item => !item.read && !seen.has(String(item.id)));
        if (newlyArrived.length > 0) {
          newlyArrived.forEach(item => seen.add(String(item.id)));
          saveSeenNotificationIds(user.id, seen);

          const prefSound = user.notification_preferences?.sound_enabled !== false;
          if (!silentToast && prefSound && !isNotificationSoundMuted()) {
            playNotificationChime();
          }
          if (!silentToast) {
            setLiveToasts(prev => {
              const merged = [
                ...newlyArrived.slice(0, 3).map(item => ({
                  id: String(item.id),
                  title: item.title,
                  message: item.message,
                  category: item.category,
                  action_link: item.action_link,
                  type: item.type,
                })),
                ...prev,
              ];
              return merged.slice(0, 3);
            });
          }
        }
      } catch {
        // Ignore transient polling failures
      }
    };

    void pollNotifications(true);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void pollNotifications(false);
      }
    }, 45000);

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void pollNotifications(false);
      }
    };
    const onExternalUpdate = () => {
      void pollNotifications(true);
    };
    const onSwMessage = (event: MessageEvent) => {
      const data = event?.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'HAMBAK_PUSH_RECEIVED') {
        const p = data.payload || {};
        const prefSound = user.notification_preferences?.sound_enabled !== false;
        if (prefSound && !isNotificationSoundMuted()) {
          playNotificationChime();
        }
        setLiveToasts(prev => [
          {
            id: `push-${Date.now()}`,
            title: String(p.title || 'New Notification'),
            message: String(p.body || ''),
            category: p.category,
            action_link: p.url,
          },
          ...prev,
        ].slice(0, 3));
        void pollNotifications(true);
      } else if (data.type === 'HAMBAK_NOTIFICATION_CLICK') {
        const target = mapActionLinkToPage(data.url);
        setCurrentPage(target);
      }
    };

    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('hambak:notifications-updated', onExternalUpdate);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('hambak:notifications-updated', onExternalUpdate);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, [user?.id, isPreviewMode, user?.notification_preferences?.sound_enabled]);

  // Evaluate whether to offer the non-intrusive browser push prompt banner
  useEffect(() => {
    if (!user || isPreviewMode) return;
    if (!isWebPushSupported()) return;
    if (Notification.permission !== 'default' || isPushPromptDismissed()) {
      setShowPushPrompt(false);
      return;
    }
    if (allowedPageIds.has('notifications')) {
      setShowPushPrompt(true);
    }
  }, [user?.id, isPreviewMode, allowedIdsSignature]);

  const handleEnableQuickPush = async () => {
    if (!isWebPushSupported()) return;
    setEnablingPush(true);
    setPushPromptMsg(null);
    try {
      if (hasNativePermissionBridge()) {
        const statuses = await requestAndroidNativePermission('notifications');
        if (statuses && statuses.notifications && statuses.notifications !== 'granted') {
          setPushPromptMsg('Android notification permission was denied. Enable it in Settings → Apps → HAMBAKTECH.');
          setShowPushPrompt(false);
          dismissPushPrompt();
          return;
        }
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setPushPromptMsg('Permission was not granted. You can enable alerts anytime in Notifications.');
        setShowPushPrompt(false);
        dismissPushPrompt();
        return;
      }
      const keyRes = await api.getPushVapidPublicKey();
      const publicKey = keyRes?.public_key || '';
      if (!publicKey) throw new Error('Push configuration unavailable on server.');
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      const sub =
        existing ||
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }));
      const subJson = sub.toJSON();
      await api.subscribeCustomerPush({
        endpoint: subJson.endpoint || sub.endpoint,
        keys: {
          p256dh: subJson.keys?.p256dh || '',
          auth: subJson.keys?.auth || '',
        },
        contentEncoding: 'aes128gcm',
      });
      setShowPushPrompt(false);
      dismissPushPrompt();
      playNotificationChime(true);
      setPushPromptMsg('Real-time device push alerts are now enabled.');
      window.setTimeout(() => setPushPromptMsg(null), 5000);
    } catch (err: any) {
      setPushPromptMsg(err?.message || 'Unable to enable push notifications right now.');
    } finally {
      setEnablingPush(false);
    }
  };

  const handleSignOut = () => {
    if (onLogout) {
      onLogout();
    } else {
      logout();
      if (typeof window !== 'undefined') {
        navHistory.replaceRoute({ phase: '06' }, '/#login');
      }
    }
  };

  if (!user) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 text-center space-y-4">
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
          Your session has ended. Please sign in to continue.
        </p>
        <button
          type="button"
          onClick={handleSignOut}
          className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-bold"
        >
          Go to Customer Login
        </button>
      </div>
    );
  }

  const handleUpdateUser = (updated: User) => {
    refreshUser();
  };

  const buildCustomerPageUrl = (pageKey: CustomerPageKey, ninService?: string | null): string => {
    if (pageKey === 'nin') {
      return ninService ? `/#nin?service=${encodeURIComponent(ninService)}` : '/#nin';
    }
    if (pageKey === 'printing') return '/#printing';
    if (pageKey === 'neco_ncee') return '/#neco-ncee';
    if (pageKey === 'overview') return '/#portal';
    return `/#portal?tab=${encodeURIComponent(pageKey)}`;
  };

  const handleSelectPage = (id: CustomerPageKey | string) => {
    setMobileMenuOpen(false);
    if (typeof id === 'string' && id.startsWith('nin:')) {
      const targetService = id.slice(4) || null;
      const resolvedPage: CustomerPageKey = allowedPageIds.has('nin') ? 'nin' : firstAllowedPage;
      setInitialNinServiceView(targetService);
      setCurrentPage(resolvedPage);
      navHistory.pushRoute(
        {
          phase: '03',
          customerPage: resolvedPage,
          ninService: targetService,
          ninCategory: targetService ? undefined : 'overview',
        },
        buildCustomerPageUrl(resolvedPage, targetService)
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const pageKey = id as CustomerPageKey;
    const resolvedPage: CustomerPageKey = allowedPageIds.has(pageKey) ? pageKey : firstAllowedPage;
    if (resolvedPage === 'nin') {
      setInitialNinServiceView(null);
    }
    setCurrentPage(resolvedPage);
    navHistory.pushRoute(
      {
        phase: '03',
        customerPage: resolvedPage,
        ninService: resolvedPage === 'nin' ? null : undefined,
        ninCategory: resolvedPage === 'nin' ? 'overview' : undefined,
        ninMode: resolvedPage === 'nin' ? null : undefined,
      },
      buildCustomerPageUrl(resolvedPage)
    );
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const safeCurrentPage: CustomerPageKey = allowedPageIds.has(currentPage) ? currentPage : firstAllowedPage;
  const needsEmailVerification = Boolean(
    user && !isPreviewMode && user.email_verification_required && !user.email_verified
  );
  const emailRestrictedTabs = new Set<CustomerPageKey>([
    'nin',
    'neco_ncee',
    'telecom',
    'printing',
    'wallet',
    'referrals',
    'digital',
    'kyc',
  ]);
  const isTabLockedByEmail = needsEmailVerification && emailRestrictedTabs.has(safeCurrentPage);

  const handleOpenFundSafe = () => {
    if (needsEmailVerification) {
      setHighlightVerifyBanner(true);
      setVerifyError('Verify your email address first to unlock wallet funding.');
      setMobileMenuOpen(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      window.setTimeout(() => verifyOtpInputRef.current?.focus(), 200);
      return;
    }
    onOpenFundModal();
  };

  const handleSubmitEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyError(null);
    setVerifySuccess(null);
    setVerifyNeedsResend(false);
    const code = verifyOtpCode.trim();
    if (code.length < 6) {
      setVerifyError('Please enter the 6-digit verification code sent to your email.');
      return;
    }
    try {
      setVerifyBusy(true);
      const res = await api.verifyEmail({ email: user.email, otp_code: code });
      setVerifyOtpCode('');
      setHighlightVerifyBanner(false);
      setVerifiedBannerMsg(res.message || 'Email verified successfully! Full portal access is now active.');
      await refreshUser();
    } catch (err: any) {
      const codeStr = String(err?.payload?.code || '');
      const msg = err?.message || 'Invalid or expired verification code.';
      setVerifyError(msg);
      if (
        codeStr === 'VERIFICATION_EXPIRED' ||
        codeStr === 'VERIFICATION_ATTEMPTS_EXCEEDED' ||
        codeStr === 'VERIFICATION_ALREADY_USED' ||
        /expired|maximum verification attempts|already been used/i.test(msg)
      ) {
        setVerifyNeedsResend(true);
      }
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleResendEmailOtp = async () => {
    setVerifyError(null);
    setVerifySuccess(null);
    setVerifyNeedsResend(false);
    try {
      setVerifyBusy(true);
      const res = await api.resendVerification(user.email);
      setResendCooldown(res.cooldown_seconds || 60);
      setVerifyOtpCode('');
      setVerifySuccess(res.message || `A fresh verification code has been sent to ${user.email}.`);
    } catch (err: any) {
      const waitSec = Number(err?.payload?.errors?.retry_after_seconds || 0);
      if (waitSec > 0) setResendCooldown(waitSec);
      setVerifyError(err?.message || 'Unable to resend verification email right now.');
    } finally {
      setVerifyBusy(false);
    }
  };

  // Resolve current active title & optional coming soon override
  const activeOverride = moduleOverrides.get(safeCurrentPage);
  let currentTitle = 'Dashboard Overview';
  for (const sec of navSections) {
    const item = sec.items.find(i => i.id === safeCurrentPage);
    if (item) {
      currentTitle = item.label;
      break;
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex transition-colors">
      {/* Mobile Backdrop */}
      {mobileMenuOpen && (
        <div
          data-nav-managed="true"
          className="no-print fixed inset-0 z-40 bg-slate-950/70 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        data-nav-managed="true"
        className={`no-print fixed lg:sticky top-0 left-0 z-50 h-screen w-72 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between transition-transform duration-200 ease-in-out ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Top Header */}
        <div className="flex flex-col h-full">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <BrandLogo
                src={branding?.logo_url}
                alt={branding?.short_brand_name || 'HAMBAKTECH'}
                variant="sidebar"
              />
              <div className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                <span className="font-bold text-blue-900 dark:text-white truncate">
                  {branding?.short_brand_name || 'HAMBAKTECH'}
                </span>
                <span>&bull;</span>
                <span className="truncate">
                  {activeConfig?.badge_text || getDashboardLabel(effectiveDashboardKey)}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white shrink-0"
              aria-label="Close navigation menu"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Quick Wallet Summary Card */}
          <div className="p-4 mx-3 my-3 bg-blue-50/70 dark:bg-slate-950/80 border border-blue-200 dark:border-slate-800 rounded-2xl">
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
              <span>Wallet Balance</span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 font-semibold">
                Tier {user.tier}
              </span>
            </div>
            <div className="flex items-baseline justify-between mt-1.5">
              <span className="text-xl font-extrabold font-mono text-blue-800 dark:text-emerald-400 tabular-nums">
                ₦{Number(user.wallet_balance ?? 0).toLocaleString()}
              </span>
              <button
                type="button"
                onClick={handleOpenFundSafe}
                className="px-2.5 py-1 bg-blue-700 hover:bg-blue-600 text-white rounded-lg text-xs font-semibold flex items-center gap-1 transition shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Fund</span>
              </button>
            </div>
          </div>

          {/* Nav List */}
          <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-5">
            {navSections.map(section => (
              <div key={section.title} className="space-y-1">
                <p className="px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {section.title}
                </p>
                <div className="space-y-0.5">
                  {section.items.map(item => {
                    const Icon = item.icon;
                    const isActive = safeCurrentPage === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectPage(item.id)}
                        className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium transition ${
                          isActive
                            ? 'bg-blue-700 text-white font-semibold shadow-md shadow-blue-700/20'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 truncate">
                          <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500 dark:text-slate-400'}`} />
                          <span className="truncate">{item.label}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {needsEmailVerification && emailRestrictedTabs.has(item.id) && (
                            <Lock className={`w-3 h-3 ${isActive ? 'text-amber-200' : 'text-amber-500'}`} />
                          )}
                          {item.id === 'notifications' && unreadNotifCount > 0 && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-rose-500 text-white font-bold leading-none">
                              {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                            </span>
                          )}
                          {item.isComingSoon && (
                            <span
                              className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                                isActive
                                  ? 'bg-amber-400/25 text-amber-100'
                                  : 'bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                              }`}
                            >
                              Soon
                            </span>
                          )}
                          {item.badge && !item.isComingSoon && (
                            <span
                              className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                                isActive
                                  ? 'bg-white/20 text-white'
                                  : 'bg-indigo-500/15 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          {/* Bottom navigation links */}
          <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 bg-slate-50 dark:bg-slate-900/60">
            <InstallAppButton variant="sidebar" onAfterClick={() => setMobileMenuOpen(false)} />

            {/* Switch to Staff / Admin Console - Only for internal console accounts */}
            {onSwitchToAdmin && shouldRouteToConsole(user) && (
              <button
                type="button"
                onClick={onSwitchToAdmin}
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 border border-amber-300 dark:border-amber-500/20 transition"
              >
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>{getRoleLabel(user.role)} Console</span>
                </div>
                <ChevronRight className="w-3 h-3 text-slate-500" />
              </button>
            )}

            {/* Switch to Public Website */}
            <button
              type="button"
              onClick={onSwitchToPublic}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              <div className="flex items-center gap-2">
                <ExternalLink className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Back to Main Website</span>
              </div>
              <ChevronRight className="w-3 h-3 text-slate-500" />
            </button>

            {/* User Info & Logout */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between px-2">
              <button
                type="button"
                onClick={() => allowedPageIds.has('profile') && handleSelectPage('profile')}
                className="flex items-center gap-2.5 truncate text-left hover:opacity-85 transition"
                title="Open My Profile"
              >
                <img
                  src={user.avatar_url || getInitialsAvatar(user.full_name)}
                  alt={user.full_name}
                  className="w-8 h-8 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                />
                <div className="truncate text-left">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{user.full_name}</p>
                  <p className="text-[10px] text-slate-500 font-mono truncate">{user.email}</p>
                </div>
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="p-1.5 text-slate-500 hover:text-red-500 rounded-lg transition"
                title="Sign Out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
        {/* Top Sticky Header */}
        <header className="no-print sticky top-0 z-30 bg-white/95 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-8 py-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono hidden sm:block truncate">
                {getDashboardLabel(effectiveDashboardKey)} / {currentTitle}
              </p>
              <h1 className="text-sm sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight truncate">{currentTitle}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <ThemeToggle compact />

            {/* Quick Balance Header Pill */}
            {allowedPageIds.has('wallet') && (
              <div
                onClick={() => handleSelectPage('wallet')}
                className="cursor-pointer bg-slate-100 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 hover:border-blue-400 rounded-xl px-3 py-1.5 hidden sm:flex items-center gap-2 transition"
              >
                <Wallet className="w-3.5 h-3.5 text-blue-700 dark:text-emerald-400" />
                <span className="text-xs font-mono font-bold text-blue-800 dark:text-emerald-400 tabular-nums">
                  ₦{Number(user.wallet_balance ?? 0).toLocaleString()}
                </span>
              </div>
            )}

            {/* Notifications Shortcut */}
            {allowedPageIds.has('notifications') && (
              <button
                type="button"
                onClick={() => handleSelectPage('notifications')}
                className="p-2 bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl relative transition"
                title="Notifications"
                aria-label="Open notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold flex items-center justify-center shadow">
                    {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                  </span>
                )}
              </button>
            )}

            {/* Quick Public Link */}
            <button
              type="button"
              onClick={onSwitchToPublic}
              className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-xl hidden md:flex items-center gap-1.5 transition"
            >
              <ExternalLink className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Public Site</span>
            </button>

            {/* Profile Avatar Shortcut */}
            {allowedPageIds.has('profile') && (
              <button
                type="button"
                onClick={() => handleSelectPage('profile')}
                className="p-0.5 rounded-full border-2 border-slate-200 dark:border-slate-700 hover:border-blue-500 transition shrink-0"
                title="My Profile"
                aria-label="Open My Profile"
              >
                <img
                  src={user.avatar_url || getInitialsAvatar(user.full_name)}
                  alt={user.full_name}
                  className="w-8 h-8 rounded-full object-cover"
                />
              </button>
            )}
          </div>
        </header>

        {/* Page View Container */}
        <main className="p-4 sm:p-8 max-w-7xl w-full mx-auto space-y-6">
          {showPushPrompt && (
            <div className="no-print p-3.5 sm:p-4 rounded-2xl border bg-indigo-50 dark:bg-indigo-950/35 border-indigo-200 dark:border-indigo-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                  <BellRing className="w-4 h-4" />
                </div>
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">
                    Enable instant wallet, service &amp; security push alerts
                  </p>
                  <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                    Receive real-time alerts for wallet deposits, telecom deliveries, refunds, and service restoration updates even when this tab is in the background.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={enablingPush}
                  onClick={() => void handleEnableQuickPush()}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold transition"
                >
                  {enablingPush ? 'Enabling...' : 'Enable Alerts'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dismissPushPrompt();
                    setShowPushPrompt(false);
                  }}
                  className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium transition"
                >
                  Not now
                </button>
              </div>
            </div>
          )}

          {pushPromptMsg && (
            <div className="no-print p-3 rounded-xl border bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200 text-xs flex items-center justify-between gap-2">
              <span>{pushPromptMsg}</span>
              <button type="button" onClick={() => setPushPromptMsg(null)} className="p-1">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {!needsEmailVerification && (verifiedBannerMsg || emailVerifiedNotice) && (
            <div
              role="status"
              className="p-4 rounded-2xl border bg-emerald-50 dark:bg-emerald-950/35 border-emerald-300 dark:border-emerald-500/40 text-emerald-900 dark:text-emerald-100 flex items-center justify-between gap-3 text-xs shadow-sm"
            >
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div>
                  <span className="font-bold block">Email Verified Successfully</span>
                  <span className="text-[11px] opacity-90">{verifiedBannerMsg || emailVerifiedNotice}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setVerifiedBannerMsg(null);
                  if (onDismissEmailVerifiedNotice) onDismissEmailVerifiedNotice();
                }}
                className="p-1 rounded-lg hover:bg-emerald-500/20 transition shrink-0"
                aria-label="Dismiss verification confirmation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {needsEmailVerification && (
            <div
              className={`p-4 sm:p-5 rounded-2xl border bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-500/40 text-slate-900 dark:text-amber-50 space-y-3 transition-all ${
                highlightVerifyBanner ? 'ring-2 ring-amber-500' : ''
              }`}
            >
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <Mail className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-sm font-bold text-amber-950 dark:text-amber-100">
                      Verify Your Email Address to Unlock Services
                    </div>
                    <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                      Enter the 6-digit verification code or click the confirmation link for{' '}
                      <strong className="font-mono break-all">{user.email}</strong> to unlock wallet funding, NIN/BVN verification, telecom VTU, printing orders, and KYC submission.
                    </p>
                  </div>
                </div>

                <form onSubmit={handleSubmitEmailOtp} className="flex flex-wrap items-center gap-2 shrink-0">
                  <input
                    ref={verifyOtpInputRef}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={verifyOtpCode}
                    onChange={(e) => setVerifyOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6-digit code"
                    className="w-36 px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-amber-300 dark:border-amber-500/40 text-xs font-mono tracking-widest font-bold text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={verifyBusy || verifyOtpCode.trim().length < 6}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition whitespace-nowrap"
                  >
                    {verifyBusy ? 'Verifying...' : 'Verify Email'}
                  </button>
                  <button
                    type="button"
                    disabled={verifyBusy || resendCooldown > 0}
                    onClick={handleResendEmailOtp}
                    className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-amber-100 dark:hover:bg-slate-800 border border-amber-300 dark:border-slate-700 text-xs font-semibold text-amber-900 dark:text-amber-200 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap transition"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${verifyBusy ? 'animate-spin' : ''}`} />
                    <span>{resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}</span>
                  </button>
                </form>
              </div>

              {verifyError && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300 font-medium">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{verifyError}</span>
                  </div>
                  {verifyNeedsResend && (
                    <button
                      type="button"
                      disabled={verifyBusy || resendCooldown > 0}
                      onClick={handleResendEmailOtp}
                      className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[11px] font-bold transition"
                    >
                      {resendCooldown > 0 ? `Request New Code (${resendCooldown}s)` : 'Request New Code'}
                    </button>
                  )}
                </div>
              )}
              {verifySuccess && (
                <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{verifySuccess}</span>
                </div>
              )}
            </div>
          )}

          {activeConfig?.announcement_banner?.enabled && activeConfig.announcement_banner.message && (
            <div className={`p-4 rounded-2xl border text-xs flex items-start gap-3 ${
              activeConfig.announcement_banner.tone === 'amber'
                ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200'
                : activeConfig.announcement_banner.tone === 'emerald'
                ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
                : 'bg-blue-50 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/30 text-blue-900 dark:text-blue-200'
            }`}>
              <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-slate-900 dark:text-white">{activeConfig.announcement_banner.title}</p>
                <p className="mt-0.5 opacity-90">{activeConfig.announcement_banner.message}</p>
              </div>
            </div>
          )}

          {isTabLockedByEmail ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-10 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6" />
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                Email Verification Required for {currentTitle}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-lg mx-auto leading-relaxed">
                To keep your wallet and transactions secure, new accounts must verify their email address before funding wallets or placing service orders. Enter your 6-digit code in the banner above or request a fresh code.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setHighlightVerifyBanner(true);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    window.setTimeout(() => verifyOtpInputRef.current?.focus(), 200);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition"
                >
                  Enter 6-Digit Verification Code
                </button>
                <button
                  type="button"
                  disabled={verifyBusy || resendCooldown > 0}
                  onClick={handleResendEmailOtp}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold disabled:opacity-50 transition"
                >
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Verification Email'}
                </button>
              </div>
            </div>
          ) : activeOverride && activeOverride.status === 'coming_soon' && safeCurrentPage !== 'store' && safeCurrentPage !== 'reports' ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3 shadow-sm dark:shadow-none">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
                <Sparkles className="w-6 h-6" />
              </div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{activeOverride.label} — Coming Soon</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                {activeOverride.coming_soon_message || 'This module is currently staged by an administrator and will be activated shortly.'}
              </p>
              <button
                type="button"
                onClick={() => handleSelectPage(firstAllowedPage)}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
              >
                Return to Overview
              </button>
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
                  <RefreshCw className="w-6 h-6 animate-spin text-blue-600" />
                  <p className="text-xs font-medium">Loading {currentTitle}...</p>
                </div>
              }
            >
              {safeCurrentPage.startsWith('instructor_') && (
                <InstructorDashboard
                  activeSection={safeCurrentPage as InstructorSectionKey}
                  onSelectSection={(sec) => handleSelectPage(sec)}
                />
              )}

              {safeCurrentPage === 'overview' && (
                <DashboardOverview
                  onNavigateToPage={page => handleSelectPage(page)}
                  onOpenFundModal={handleOpenFundSafe}
                  effectiveDashboardKey={effectiveDashboardKey}
                  activeConfig={activeConfig}
                  previewAcademyData={previewAcademyData}
                  isPreviewMode={isPreviewMode}
                />
              )}

              {safeCurrentPage === 'nin' && (
                <NinServicesPage
                  initialServiceView={initialNinServiceView}
                  onServiceViewConsumed={() => setInitialNinServiceView(null)}
                />
              )}

              {safeCurrentPage === 'neco_ncee' && <NecoNceeHub />}

              {safeCurrentPage === 'telecom' && (
                <TelecomPage
                  onNavigateToPage={(page) => handleSelectPage(page)}
                  onOpenFundModal={handleOpenFundSafe}
                />
              )}

              {safeCurrentPage === 'printing' && (
                <PrintingServicesPage
                  initialOrderRef={initialPrintOrderRef}
                  onNavigateToSecurity={() => handleSelectPage('settings')}
                />
              )}

              {safeCurrentPage === 'wallet' && (
                <WalletPage
                  onOpenFundModal={handleOpenFundSafe}
                  onNavigateToPage={(page) => handleSelectPage(page)}
                />
              )}

              {safeCurrentPage === 'referrals' && <ReferralCentrePage />}

              {safeCurrentPage === 'store' && <StoreComingSoonPage />}

              {safeCurrentPage === 'digital' && (
                <DigitalServicesPage
                  user={user}
                  onRefreshBalance={refreshUser}
                />
              )}

              {safeCurrentPage === 'developer_portal' && <DeveloperPortalPage />}

              {safeCurrentPage === 'academy' && <AcademyComingSoonPage />}

              {safeCurrentPage === 'reports' && <ReportsComingSoonPage />}

              {safeCurrentPage === 'transactions' && <TransactionsPage />}

              {safeCurrentPage === 'orders' && <OrdersPage />}

              {safeCurrentPage === 'notifications' && <NotificationsPage />}

              {safeCurrentPage === 'messages' && <MessagesPage />}

              {safeCurrentPage === 'kyc' && (
                <CustomerKycPage
                  user={user}
                  onRefreshUser={refreshUser}
                />
              )}

              {safeCurrentPage === 'profile' && (
                <ProfilePage
                  user={user}
                  onUpdateUser={handleUpdateUser}
                />
              )}

              {safeCurrentPage === 'settings' && (
                <SettingsPage
                  user={user}
                  onUpdateUser={handleUpdateUser}
                />
              )}

              {safeCurrentPage === 'support' && <SupportPage user={user} />}
            </Suspense>
          )}
        </main>
      </div>

      {/* Live Foreground Notification Toast Stack */}
      {liveToasts.length > 0 && (
        <div className="no-print fixed bottom-[4.5rem] right-4 lg:bottom-4 z-50 w-full max-w-sm px-4 sm:px-0 space-y-2.5 pointer-events-none">
          {liveToasts.map(toast => {
            const meta = getNotificationCategoryMeta(toast.category);
            return (
              <div
                key={toast.id}
                className="pointer-events-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 shadow-xl flex items-start gap-3 animate-in fade-in"
              >
                <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 flex items-center justify-center shrink-0">
                  <BellRing className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${meta.badgeClass}`}>
                      {meta.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => setLiveToasts(prev => prev.filter(t => t.id !== toast.id))}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-white p-0.5"
                      aria-label="Dismiss alert"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white mt-1 line-clamp-1">
                    {toast.title}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-2">
                    {toast.message}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const link = String(toast.action_link || '').toLowerCase();
                      let target: CustomerPageKey = 'notifications';
                      if (link.includes('telecom')) target = 'telecom';
                      else if (link.includes('wallet')) target = 'wallet';
                      else if (link.includes('nin') || link.includes('bvn')) target = 'nin';
                      else if (link.includes('neco')) target = 'neco_ncee';
                      else if (link.includes('transaction')) target = 'transactions';
                      else if (link.includes('order')) target = 'orders';
                      handleSelectPage(target);
                      setLiveToasts(prev => prev.filter(t => t.id !== toast.id));
                    }}
                    className="mt-2 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Open in portal &rarr;
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
