import React, { useEffect, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ChevronDown,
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
  MessageSquare,
  Phone,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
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
  pendingQueryCount: number;
  totalHistoryCount: number;
  onNavigate: (selection: IdentityNavSelection) => void;
  children: React.ReactNode;
}

export const IdentityConsoleShell: React.FC<IdentityConsoleShellProps> = ({
  activeCategory,
  dedicatedService,
  ninSearchType,
  bvnSearchMode,
  demoVerificationAvailable,
  vninAvailable,
  bvnRetrievalAvailable,
  pendingQueryCount,
  totalHistoryCount,
  onNavigate,
  children,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [moreOpen]);

  const navigateAndClose = (selection: IdentityNavSelection) => {
    setDrawerOpen(false);
    setMoreOpen(false);
    onNavigate(selection);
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
  const isSecondaryActive = Boolean(
    dedicatedService ||
      (activeCategory === 'nin_verify' && ninSearchType !== 'nin_v1') ||
      (activeCategory === 'bvn_verify' && bvnSearchMode !== 'bvn_number')
  );

  const tabClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors min-h-[36px] ${
      active
        ? 'bg-blue-700 text-white shadow-xs'
        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
    }`;

  const menuItemClass = (active: boolean) =>
    `w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors min-h-[40px] text-left ${
      active
        ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
    }`;

  const secondaryItems: Array<{
    id: string;
    label: string;
    group: 'Verification Modes' | 'Clearance & Support';
    icon: React.FC<{ className?: string }>;
    selection: IdentityNavSelection;
    show?: boolean;
    badge?: number;
  }> = [
    {
      id: 'phone_verify',
      label: 'Phone Verify (NIN)',
      group: 'Verification Modes',
      icon: Phone,
      selection: { category: 'nin_verify', ninSearchType: 'phone_v1', dedicatedService: null },
      show: true,
    },
    {
      id: 'demo_verify',
      label: 'Demographic Search',
      group: 'Verification Modes',
      icon: Users,
      selection: { category: 'nin_verify', ninSearchType: 'demo_v1', dedicatedService: null },
      show: demoVerificationAvailable,
    },
    {
      id: 'vnin_verify',
      label: 'Virtual NIN (VNIN)',
      group: 'Verification Modes',
      icon: ShieldCheck,
      selection: { category: 'nin_verify', ninSearchType: 'vnin_verification', dedicatedService: null },
      show: vninAvailable,
    },
    {
      id: 'bvn_retrieval',
      label: 'BVN Retrieval',
      group: 'Verification Modes',
      icon: CreditCard,
      selection: { category: 'bvn_verify', bvnSearchMode: 'bvn_retrieval', dedicatedService: null },
      show: bvnRetrievalAvailable,
    },
    {
      id: 'ipe_clearance',
      label: 'IPE Clearance',
      group: 'Clearance & Support',
      icon: Award,
      selection: { dedicatedService: 'ipe_clearance' },
      show: true,
    },
    {
      id: 'nin_validation',
      label: 'Record Validation',
      group: 'Clearance & Support',
      icon: CheckCircle2,
      selection: { dedicatedService: 'nin_validation' },
      show: true,
    },
    {
      id: 'nin_personalization',
      label: 'Personalization',
      group: 'Clearance & Support',
      icon: UserCheck,
      selection: { dedicatedService: 'nin_personalization' },
      show: true,
    },
    {
      id: 'modification_clearance',
      label: 'Self-MOD IPE',
      group: 'Clearance & Support',
      icon: FileCheck2,
      selection: { dedicatedService: 'modification_clearance' },
      show: true,
    },
    {
      id: 'npc_attestation',
      label: 'NPC Attestation',
      group: 'Clearance & Support',
      icon: FileText,
      selection: { dedicatedService: 'npc_attestation' },
      show: true,
    },
    {
      id: 'nin_delinking',
      label: 'NIN Delinking',
      group: 'Clearance & Support',
      icon: Link2Off,
      selection: { dedicatedService: 'nin_delinking' },
      show: true,
    },
    {
      id: 'additional_info',
      label: 'Query Replies',
      group: 'Clearance & Support',
      icon: MessageSquare,
      selection: { dedicatedService: 'additional_info' },
      show: true,
      badge: pendingQueryCount > 0 ? pendingQueryCount : undefined,
    },
    {
      id: 'nin_tracking',
      label: 'Service Hold Notices',
      group: 'Clearance & Support',
      icon: Info,
      selection: { dedicatedService: 'nin_tracking' },
      show: true,
    },
  ];

  const visibleSecondaryItems = secondaryItems.filter(item => item.show !== false);
  const verificationModeItems = visibleSecondaryItems.filter(i => i.group === 'Verification Modes');
  const clearanceItems = visibleSecondaryItems.filter(i => i.group === 'Clearance & Support');

  return (
    <div className="space-y-5 pb-16 lg:pb-0">
      {/* Embedded Single-Row Service Sub-Navigation (NO duplicate app header, hamburger, bell, logo, or profile controls) */}
      <nav
        aria-label="NIN and BVN service sections"
        className="no-print hidden lg:flex items-center justify-between gap-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2 shadow-xs"
      >
        <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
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
                  isHistoryTab ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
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

          <div className="relative" ref={moreMenuRef}>
            <button
              type="button"
              onClick={() => setMoreOpen(prev => !prev)}
              aria-expanded={moreOpen}
              aria-haspopup="menu"
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap transition min-h-[36px] ${
                isSecondaryActive || moreOpen
                  ? 'border-blue-300 dark:border-blue-500/40 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span>More Services</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
            </button>

            {moreOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-72 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-2 z-40 space-y-2 max-h-[75vh] overflow-y-auto"
              >
                <div className="space-y-0.5">
                  <p className="px-3 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Verification Modes
                  </p>
                  {verificationModeItems.map(item => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        onClick={() => navigateAndClose(item.selection)}
                        className={menuItemClass(isActiveItem(item.id))}
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="border-t border-slate-100 dark:border-slate-800 pt-2 space-y-0.5">
                  <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Clearance &amp; Support
                  </p>
                  {clearanceItems.map(item => {
                    const Icon = item.icon;
                    const active =
                      item.id === 'nin_tracking'
                        ? dedicatedService === 'nin_tracking' ||
                          dedicatedService === 'bvn_enrolment' ||
                          dedicatedService === 'nin_bvn_arrangement'
                        : isActiveItem(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        onClick={() => navigateAndClose(item.selection)}
                        className={menuItemClass(active)}
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.badge !== undefined && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[10px] font-mono font-bold tabular-nums">
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </nav>

      {/* Mobile Service Directory Bottom Sheet (triggered ONLY by bottom nav "Services" tab, NO duplicate hamburger/header/wallet card) */}
      {drawerOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex flex-col justify-end">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="relative bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 rounded-t-3xl shadow-2xl max-h-[82vh] flex flex-col z-10 pb-14">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white tracking-tight">
                  Identity Services
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Switch verification, modification, or clearance tool
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close identity services list"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto">
              <div className="space-y-1">
                <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Modifications &amp; Enrolment
                </p>
                <button
                  type="button"
                  onClick={() => navigateAndClose({ category: 'nin_mod', dedicatedService: null })}
                  className={menuItemClass(isActiveItem('nin_mod'))}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Edit3 className="w-4 h-4 shrink-0" />
                    <span className="truncate">NIN Modification</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateAndClose({ category: 'bvn_mod', dedicatedService: null })}
                  className={menuItemClass(isActiveItem('bvn_mod'))}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Landmark className="w-4 h-4 shrink-0" />
                    <span className="truncate">BVN Modification</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateAndClose({ category: 'enrolment', dedicatedService: null })}
                  className={menuItemClass(isActiveItem('enrolment'))}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <GraduationCap className="w-4 h-4 shrink-0" />
                    <span className="truncate">NIN Enrolment</span>
                  </span>
                </button>
              </div>

              <div className="space-y-1">
                <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Verification Modes
                </p>
                {verificationModeItems.map(item => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigateAndClose(item.selection)}
                      className={menuItemClass(isActiveItem(item.id))}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1">
                <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Clearance &amp; Support
                </p>
                {clearanceItems.map(item => {
                  const Icon = item.icon;
                  const active =
                    item.id === 'nin_tracking'
                      ? dedicatedService === 'nin_tracking' ||
                        dedicatedService === 'bvn_enrolment' ||
                        dedicatedService === 'nin_bvn_arrangement'
                      : isActiveItem(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigateAndClose(item.selection)}
                      className={menuItemClass(active)}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge !== undefined && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[10px] font-mono font-bold tabular-nums">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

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
          onClick={() => setDrawerOpen(prev => !prev)}
          aria-expanded={drawerOpen}
          className={`relative flex flex-col items-center justify-center gap-0.5 h-full text-[11px] whitespace-nowrap transition-colors ${
            drawerOpen ||
            Boolean(dedicatedService) ||
            activeCategory === 'nin_mod' ||
            activeCategory === 'bvn_mod' ||
            activeCategory === 'enrolment'
              ? 'text-blue-700 dark:text-blue-400 font-bold'
              : 'text-slate-500 dark:text-slate-400 font-medium'
          }`}
        >
          <Edit3 className="w-4 h-4" />
          <span>More</span>
          {pendingQueryCount > 0 && (
            <span className="absolute top-1.5 right-3 w-2 h-2 rounded-full bg-amber-500" />
          )}
        </button>
      </nav>
    </div>
  );
};
