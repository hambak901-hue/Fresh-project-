import React, { useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  CreditCard,
  Edit3,
  FileCheck2,
  FileText,
  Fingerprint,
  GraduationCap,
  History,
  Info,
  Landmark,
  LayoutGrid,
  Link2Off,
  Menu,
  MessageSquare,
  Phone,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useBackOverlay } from '../../../lib/navigationHistory';
import { IdentityHubCategory, IdentityNavSelection, IdentityNinSearchType, IdentityBvnSearchMode } from './types';

interface IdentityConsoleShellProps {
  companyName: string;
  logoUrl?: string;
  userFullName?: string;
  userTier?: number;
  walletBalance: number;
  activeCategory: IdentityHubCategory;
  dedicatedService: string | null;
  ninSearchType: IdentityNinSearchType;
  bvnSearchMode: IdentityBvnSearchMode;
  demoVerificationAvailable: boolean;
  vninAvailable: boolean;
  bvnRetrievalAvailable: boolean;
  allowedAdditionalKeys?: Set<string> | null;
  allowedEnrolmentKeys?: Set<string> | null;
  hasNinVerify?: boolean;
  hasPhoneVerify?: boolean;
  hasBvnVerify?: boolean;
  hasNinMod?: boolean;
  hasBvnMod?: boolean;
  pendingQueryCount: number;
  totalHistoryCount: number;
  onNavigate: (selection: IdentityNavSelection) => void;
  children: React.ReactNode;
}

interface ServiceMenuItem {
  id: string;
  label: string;
  icon: React.FC<{ className?: string }>;
  selection: IdentityNavSelection;
  show?: boolean;
  badge?: string | number;
  badgeTone?: 'default' | 'amber' | 'muted';
}

interface ServiceMenuGroup {
  id: string;
  title: string;
  icon: React.FC<{ className?: string }>;
  items: ServiceMenuItem[];
}

export const IdentityConsoleShell: React.FC<IdentityConsoleShellProps> = ({
  companyName,
  logoUrl,
  userFullName,
  userTier,
  walletBalance,
  activeCategory,
  dedicatedService,
  ninSearchType,
  bvnSearchMode,
  demoVerificationAvailable,
  vninAvailable,
  bvnRetrievalAvailable,
  allowedAdditionalKeys = null,
  allowedEnrolmentKeys = null,
  hasNinVerify = true,
  hasPhoneVerify = true,
  hasBvnVerify = true,
  hasNinMod = true,
  hasBvnMod = true,
  pendingQueryCount,
  totalHistoryCount,
  onNavigate,
  children,
}) => {
  const isAddAllowed = (key: string) => allowedAdditionalKeys === null || allowedAdditionalKeys.has(key);
  const isEnrolAllowed = (key: string) => allowedEnrolmentKeys === null || allowedEnrolmentKeys.has(key);
  const hasAnyEnrolment = allowedEnrolmentKeys === null || allowedEnrolmentKeys.size > 0;
  const [serviceMenuOpen, setServiceMenuOpen] = useState<boolean>(false);

  // Close drawer cleanly on Android/browser Back without leaving the current page
  useBackOverlay(serviceMenuOpen, () => setServiceMenuOpen(false), 'nin_bvn_sidebar_drawer');

  useEffect(() => {
    if (!serviceMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setServiceMenuOpen(false);
    };
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', handleEscape);
    };
  }, [serviceMenuOpen]);

  const navigateAndClose = (selection: IdentityNavSelection) => {
    setServiceMenuOpen(false);
    onNavigate(selection);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const toggleMenuFromBottomNav = () => {
    setServiceMenuOpen(prev => !prev);
  };

  const isActiveItem = (id: string): boolean => {
    if (dedicatedService) {
      return dedicatedService === id;
    }
    switch (id) {
      case 'overview':
        return activeCategory === 'overview';
      case 'nin_verify':
        return activeCategory === 'nin_verify' && ninSearchType === 'nin_v1';
      case 'phone_verify':
        return activeCategory === 'nin_verify' && ninSearchType === 'phone_v1';
      case 'demo_verify':
        return activeCategory === 'nin_verify' && ninSearchType === 'demo_v1';
      case 'vnin_verify':
        return activeCategory === 'nin_verify' && ninSearchType === 'vnin_verification';
      case 'bvn_verify':
        return activeCategory === 'bvn_verify' && bvnSearchMode === 'bvn_number';
      case 'bvn_retrieval':
        return activeCategory === 'bvn_verify' && bvnSearchMode === 'bvn_retrieval';
      case 'nin_mod':
        return activeCategory === 'nin_mod';
      case 'bvn_mod':
        return activeCategory === 'bvn_mod';
      case 'enrolment':
        return activeCategory === 'enrolment';
      case 'history':
        return activeCategory === 'history';
      default:
        return false;
    }
  };

  const isOverview = !dedicatedService && activeCategory === 'overview';
  const isNinTab = !dedicatedService && activeCategory === 'nin_verify';
  const isBvnTab = !dedicatedService && activeCategory === 'bvn_verify';
  const isHistoryTab = !dedicatedService && activeCategory === 'history';

  const tabClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors min-h-[36px] ${
      active
        ? 'bg-blue-700 text-white shadow-xs'
        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
    }`;

  const menuItemClass = (active: boolean) =>
    `w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors min-h-[40px] text-left ${
      active
        ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 ring-1 ring-blue-200/80 dark:ring-blue-500/30'
        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white'
    }`;

  const serviceGroups: ServiceMenuGroup[] = [
    {
      id: 'nin_verification',
      title: 'NIN Verification',
      icon: Fingerprint,
      items: [
        {
          id: 'nin_verify',
          label: 'NIN Verification',
          icon: Fingerprint,
          selection: { category: 'nin_verify', ninSearchType: 'nin_v1', dedicatedService: null },
          show: hasNinVerify,
        },
        {
          id: 'phone_verify',
          label: 'Phone Verify (NIN)',
          icon: Phone,
          selection: { category: 'nin_verify', ninSearchType: 'phone_v1', dedicatedService: null },
          show: hasPhoneVerify,
        },
        {
          id: 'demo_verify',
          label: 'Demographic Search',
          icon: Users,
          selection: { category: 'nin_verify', ninSearchType: 'demo_v1', dedicatedService: null },
          show: demoVerificationAvailable,
        },
        {
          id: 'vnin_verify',
          label: 'Virtual NIN (VNIN)',
          icon: ShieldCheck,
          selection: { category: 'nin_verify', ninSearchType: 'vnin_verification', dedicatedService: null },
          show: vninAvailable,
        },
      ],
    },
    {
      id: 'bvn_verification',
      title: 'BVN & Overview',
      icon: CreditCard,
      items: [
        {
          id: 'bvn_verify',
          label: 'BVN Verification',
          icon: CreditCard,
          selection: { category: 'bvn_verify', bvnSearchMode: 'bvn_number', dedicatedService: null },
          show: hasBvnVerify,
        },
        {
          id: 'bvn_retrieval',
          label: 'BVN Retrieval',
          icon: CreditCard,
          selection: { category: 'bvn_verify', bvnSearchMode: 'bvn_retrieval', dedicatedService: null },
          show: bvnRetrievalAvailable,
        },
        {
          id: 'overview',
          label: 'Services Overview',
          icon: LayoutGrid,
          selection: { category: 'overview', dedicatedService: null },
        },
        {
          id: 'history',
          label: 'Verification & Request History',
          icon: History,
          selection: { category: 'history', dedicatedService: null },
          badge: totalHistoryCount > 0 ? totalHistoryCount : undefined,
        },
      ],
    },
    {
      id: 'modifications_enrolment',
      title: 'Modifications & Enrolment',
      icon: Edit3,
      items: [
        {
          id: 'nin_mod',
          label: 'NIN Modification',
          icon: Edit3,
          selection: { category: 'nin_mod', dedicatedService: null },
          show: hasNinMod,
        },
        {
          id: 'bvn_mod',
          label: 'BVN Modification',
          icon: Landmark,
          selection: { category: 'bvn_mod', dedicatedService: null },
          show: hasBvnMod,
        },
        {
          id: 'enrolment',
          label: 'NIN Enrolment Hub',
          icon: GraduationCap,
          selection: { category: 'enrolment', dedicatedService: null },
          show: hasAnyEnrolment,
        },
        {
          id: 'bvn_enroll_adult',
          label: 'Adult NIN Enrolment',
          icon: GraduationCap,
          selection: { dedicatedService: 'bvn_enroll_adult' },
          show: isEnrolAllowed('bvn_enroll_adult'),
        },
        {
          id: 'bvn_enroll_child',
          label: 'Child NIN Enrolment',
          icon: GraduationCap,
          selection: { dedicatedService: 'bvn_enroll_child' },
          show: isEnrolAllowed('bvn_enroll_child'),
        },
      ],
    },
    {
      id: 'clearance_additional',
      title: 'Clearance & Additional',
      icon: Award,
      items: [
        {
          id: 'ipe_clearance',
          label: 'IPE Clearance',
          icon: Award,
          selection: { dedicatedService: 'ipe_clearance' },
          show: isAddAllowed('ipe_clearance'),
        },
        {
          id: 'nin_validation',
          label: 'NIN Validation',
          icon: CheckCircle2,
          selection: { dedicatedService: 'nin_validation' },
          show: isAddAllowed('nin_validation'),
        },
        {
          id: 'nin_personalization',
          label: 'NIN Personalisation',
          icon: UserCheck,
          selection: { dedicatedService: 'nin_personalization' },
          show: isAddAllowed('nin_personalization') || isAddAllowed('nin_personalization_2'),
        },
        {
          id: 'nin_express_personalization',
          label: 'Express Personalisation',
          icon: UserCheck,
          selection: { dedicatedService: 'nin_express_personalization' },
          show: isAddAllowed('nin_express_personalization'),
        },
        {
          id: 'modification_clearance',
          label: 'Self-MOD IPE Clearance',
          icon: FileCheck2,
          selection: { dedicatedService: 'modification_clearance' },
          show: isAddAllowed('modification_clearance'),
        },
        {
          id: 'npc_attestation',
          label: 'NPC Birth Attestation',
          icon: FileText,
          selection: { dedicatedService: 'npc_attestation' },
          show: isAddAllowed('npc_attestation'),
        },
        {
          id: 'nin_delinking',
          label: 'NIN Delinking',
          icon: Link2Off,
          selection: { dedicatedService: 'nin_delinking' },
          show: isAddAllowed('nin_delinking'),
        },
        {
          id: 'additional_info',
          label: 'Additional Info / Queries',
          icon: MessageSquare,
          selection: { dedicatedService: 'additional_info' },
          badge: pendingQueryCount > 0 ? pendingQueryCount : undefined,
          badgeTone: 'amber',
        },
      ],
    },
  ];

  const statusHoldItems: ServiceMenuItem[] = [
    {
      id: 'nin_tracking',
      label: 'NIN Tracking',
      icon: Info,
      selection: { dedicatedService: 'nin_tracking' },
      badge: 'Unavailable',
      badgeTone: 'muted',
    },
    {
      id: 'bvn_enrolment',
      label: 'BVN Enrolment',
      icon: Info,
      selection: { dedicatedService: 'bvn_enrolment' },
      badge: 'Unavailable',
      badgeTone: 'muted',
    },
    {
      id: 'nin_bvn_arrangement',
      label: 'NIN / BVN Arrangement',
      icon: Info,
      selection: { dedicatedService: 'nin_bvn_arrangement' },
      badge: 'Unavailable',
      badgeTone: 'muted',
    },
  ];

  return (
    <div className="space-y-5 pb-16 lg:pb-0">
      {/* Desktop-only Quick Navigation Bar (no mobile top dropdown/bar) */}
      <nav
        aria-label="NIN and BVN quick sections"
        className="no-print hidden lg:flex items-center justify-between gap-3 px-3 py-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs"
      >
        <div className="flex items-center gap-1 overflow-x-auto scrollbar-none min-w-0">
          <button
            type="button"
            onClick={() => setServiceMenuOpen(true)}
            aria-expanded={serviceMenuOpen}
            aria-controls="nin-bvn-service-sidebar"
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-bold whitespace-nowrap transition-colors min-h-[36px] shrink-0 mr-1"
          >
            <Menu className="w-4 h-4 shrink-0" />
            <span>All Services</span>
          </button>

          <button
            type="button"
            onClick={() => navigateAndClose({ category: 'overview', dedicatedService: null })}
            className={tabClass(isOverview)}
          >
            <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
            <span>Overview</span>
          </button>

          <button
            type="button"
            onClick={() => navigateAndClose({ category: 'nin_verify', ninSearchType: 'nin_v1', dedicatedService: null })}
            className={tabClass(isNinTab)}
          >
            <Fingerprint className="w-3.5 h-3.5 shrink-0" />
            <span>NIN Verify</span>
          </button>

          <button
            type="button"
            onClick={() => navigateAndClose({ category: 'bvn_verify', bvnSearchMode: 'bvn_number', dedicatedService: null })}
            className={tabClass(isBvnTab)}
          >
            <CreditCard className="w-3.5 h-3.5 shrink-0" />
            <span>BVN Verify</span>
          </button>

          <button
            type="button"
            onClick={() => navigateAndClose({ category: 'nin_mod', dedicatedService: null })}
            className={tabClass(isActiveItem('nin_mod'))}
          >
            <Edit3 className="w-3.5 h-3.5 shrink-0" />
            <span>NIN Mod</span>
          </button>

          <button
            type="button"
            onClick={() => navigateAndClose({ category: 'bvn_mod', dedicatedService: null })}
            className={tabClass(isActiveItem('bvn_mod'))}
          >
            <Landmark className="w-3.5 h-3.5 shrink-0" />
            <span>BVN Mod</span>
          </button>

          <button
            type="button"
            onClick={() => navigateAndClose({ category: 'enrolment', dedicatedService: null })}
            className={tabClass(isActiveItem('enrolment'))}
          >
            <GraduationCap className="w-3.5 h-3.5 shrink-0" />
            <span>Enrolment</span>
          </button>

          <button
            type="button"
            onClick={() => navigateAndClose({ category: 'history', dedicatedService: null })}
            className={tabClass(isHistoryTab)}
          >
            <History className="w-3.5 h-3.5 shrink-0" />
            <span>History</span>
            {totalHistoryCount > 0 && (
              <span
                className={`text-[10px] font-mono font-bold tabular-nums px-1.5 py-0.5 rounded leading-none ${
                  isHistoryTab
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {totalHistoryCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {pendingQueryCount > 0 && (
            <button
              type="button"
              onClick={() => navigateAndClose({ dedicatedService: 'additional_info' })}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-bold whitespace-nowrap transition hover:bg-amber-100 dark:hover:bg-amber-500/25 min-h-[36px]"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Queries ({pendingQueryCount})</span>
            </button>
          )}
        </div>
      </nav>

      {/* Slide-over Services Sidebar Drawer (opened from bottom Menu button on mobile or All Services on desktop) */}
      {serviceMenuOpen && (
        <div
          data-nav-managed="true"
          onClick={() => setServiceMenuOpen(false)}
          className="no-print fixed inset-0 z-40 bg-slate-950/70 backdrop-blur-sm transition-opacity"
          aria-hidden="true"
        />
      )}
      <aside
        id="nin-bvn-service-sidebar"
        data-nav-managed="true"
        role="dialog"
        aria-modal={serviceMenuOpen ? 'true' : undefined}
        aria-label="NIN and BVN services sidebar"
        aria-hidden={!serviceMenuOpen}
        className={`no-print fixed top-0 left-0 z-50 h-dvh w-72 max-w-[85vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col transition-transform duration-200 ease-out ${
          serviceMenuOpen ? 'translate-x-0' : '-translate-x-full pointer-events-none'
        }`}
      >
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt={companyName}
                className="w-8 h-8 rounded-lg object-contain shrink-0 bg-slate-50 dark:bg-slate-800 p-0.5"
              />
            ) : (
              <div className="w-8 h-8 rounded-lg bg-blue-700 text-white flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
            )}
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                NIN &amp; BVN Services
              </p>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {userFullName || companyName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setServiceMenuOpen(false)}
            aria-label="Close services sidebar"
            tabIndex={serviceMenuOpen ? 0 : -1}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {serviceGroups.map(group => {
            const GroupIcon = group.icon;
            const visibleItems = group.items.filter(item => item.show !== false);
            return (
              <div key={group.id} className="space-y-1">
                <div className="flex items-center gap-2 px-3 py-1">
                  <GroupIcon className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                  <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    {group.title}
                  </p>
                </div>
                <div className="space-y-0.5">
                  {visibleItems.map(item => {
                    const ItemIcon = item.icon;
                    const active = isActiveItem(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        tabIndex={serviceMenuOpen ? 0 : -1}
                        onClick={() => navigateAndClose(item.selection)}
                        className={menuItemClass(active)}
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <ItemIcon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.badge !== undefined && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold tabular-nums shrink-0 ${
                              item.badgeTone === 'amber'
                                ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
            <p className="px-3 text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Availability &amp; Hold Notices
            </p>
            <div className="space-y-1">
              {statusHoldItems.map(item => {
                const ItemIcon = item.icon;
                const active = isActiveItem(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    tabIndex={serviceMenuOpen ? 0 : -1}
                    onClick={() => navigateAndClose(item.selection)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-medium transition-colors text-left ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 ring-1 ring-blue-200/80 dark:ring-blue-500/30'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <ItemIcon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[10px] font-semibold shrink-0">
                      {item.badge}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 shrink-0">
          <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs">
            <span className="text-slate-500 dark:text-slate-400 font-medium">
              Wallet Balance{userTier ? ` · Tier ${userTier}` : ''}
            </span>
            <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
              ₦{Number(walletBalance || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="space-y-5">{children}</div>

      {/* Single Mobile Sticky 5-Tab Bottom Navigation Bar */}
      <nav
        aria-label="Identity Services Mobile Navigation"
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center px-1 shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
      >
        <button
          type="button"
          onClick={() => navigateAndClose({ category: 'overview', dedicatedService: null })}
          aria-current={isOverview ? 'page' : undefined}
          className={`flex flex-col items-center justify-center gap-0.5 h-full text-[11px] whitespace-nowrap transition-colors ${
            isOverview
              ? 'text-blue-700 dark:text-blue-400 font-bold'
              : 'text-slate-500 dark:text-slate-400 font-medium'
          }`}
        >
          <LayoutGrid className="w-4 h-4" />
          <span>Overview</span>
        </button>

        <button
          type="button"
          onClick={() => navigateAndClose({ category: 'nin_verify', ninSearchType: 'nin_v1', dedicatedService: null })}
          aria-current={isNinTab ? 'page' : undefined}
          className={`flex flex-col items-center justify-center gap-0.5 h-full text-[11px] whitespace-nowrap transition-colors ${
            isNinTab
              ? 'text-blue-700 dark:text-blue-400 font-bold'
              : 'text-slate-500 dark:text-slate-400 font-medium'
          }`}
        >
          <Fingerprint className="w-4 h-4" />
          <span>NIN</span>
        </button>

        <button
          type="button"
          onClick={() => navigateAndClose({ category: 'bvn_verify', bvnSearchMode: 'bvn_number', dedicatedService: null })}
          aria-current={isBvnTab ? 'page' : undefined}
          className={`flex flex-col items-center justify-center gap-0.5 h-full text-[11px] whitespace-nowrap transition-colors ${
            isBvnTab
              ? 'text-blue-700 dark:text-blue-400 font-bold'
              : 'text-slate-500 dark:text-slate-400 font-medium'
          }`}
        >
          <CreditCard className="w-4 h-4" />
          <span>BVN</span>
        </button>

        <button
          type="button"
          onClick={() => navigateAndClose({ category: 'history', dedicatedService: null })}
          aria-current={isHistoryTab ? 'page' : undefined}
          className={`flex flex-col items-center justify-center gap-0.5 h-full text-[11px] whitespace-nowrap transition-colors ${
            isHistoryTab
              ? 'text-blue-700 dark:text-blue-400 font-bold'
              : 'text-slate-500 dark:text-slate-400 font-medium'
          }`}
        >
          <History className="w-4 h-4" />
          <span>History</span>
        </button>

        <button
          type="button"
          onClick={toggleMenuFromBottomNav}
          aria-expanded={serviceMenuOpen}
          aria-controls="nin-bvn-service-sidebar"
          className={`relative flex flex-col items-center justify-center gap-0.5 h-full text-[11px] whitespace-nowrap transition-colors ${
            serviceMenuOpen ||
            Boolean(dedicatedService) ||
            activeCategory === 'nin_mod' ||
            activeCategory === 'bvn_mod' ||
            activeCategory === 'enrolment'
              ? 'text-blue-700 dark:text-blue-400 font-bold'
              : 'text-slate-500 dark:text-slate-400 font-medium'
          }`}
        >
          {serviceMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          <span>Menu</span>
          {pendingQueryCount > 0 && (
            <span className="absolute top-1.5 right-3 w-2 h-2 rounded-full bg-amber-500" />
          )}
        </button>
      </nav>
    </div>
  );
};
