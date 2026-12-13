import React, { useState } from 'react';
import {
  Award,
  Bell,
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
  Wallet,
  X,
} from 'lucide-react';
import { BrandLogo } from '../../common/BrandLogo';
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

function getInitials(name?: string): string {
  const cleaned = String(name || '').trim();
  if (!cleaned) return 'HB';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

export const IdentityConsoleShell: React.FC<IdentityConsoleShellProps> = ({
  companyName,
  logoUrl,
  userFullName,
  userTier = 1,
  walletBalance,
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

  const initials = getInitials(userFullName);

  const navigateAndClose = (selection: IdentityNavSelection) => {
    setDrawerOpen(false);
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

  const navBtnClass = (active: boolean) =>
    `w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors min-h-[40px] ${
      active
        ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
    }`;

  const renderSidebarNav = () => (
    <div className="flex flex-col h-full justify-between">
      <div className="p-4 space-y-5 overflow-y-auto">
        {/* MENU */}
        <div className="space-y-1">
          <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Menu
          </p>
          <button
            type="button"
            onClick={() => navigateAndClose({ category: 'overview', dedicatedService: null })}
            className={navBtnClass(isActiveItem('overview'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <LayoutGrid className="w-4 h-4 shrink-0" />
              <span className="truncate">Overview</span>
            </span>
          </button>
        </div>

        {/* VERIFICATION SERVICES */}
        <div className="space-y-1">
          <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Verification Services
          </p>
          <button
            type="button"
            onClick={() =>
              navigateAndClose({ category: 'nin_verify', ninSearchType: 'nin_v1', dedicatedService: null })
            }
            className={navBtnClass(isActiveItem('nin_verify'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Fingerprint className="w-4 h-4 shrink-0" />
              <span className="truncate">NIN Verify</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() =>
              navigateAndClose({ category: 'bvn_verify', bvnSearchMode: 'bvn_number', dedicatedService: null })
            }
            className={navBtnClass(isActiveItem('bvn_verify'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <CreditCard className="w-4 h-4 shrink-0" />
              <span className="truncate">BVN Verify</span>
            </span>
          </button>
          {demoVerificationAvailable && (
            <button
              type="button"
              onClick={() =>
                navigateAndClose({ category: 'nin_verify', ninSearchType: 'demo_v1', dedicatedService: null })
              }
              className={navBtnClass(isActiveItem('demo_verify'))}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Users className="w-4 h-4 shrink-0" />
                <span className="truncate">Demographic</span>
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              navigateAndClose({ category: 'nin_verify', ninSearchType: 'phone_v1', dedicatedService: null })
            }
            className={navBtnClass(isActiveItem('phone_verify'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Phone className="w-4 h-4 shrink-0" />
              <span className="truncate">Phone Verify</span>
            </span>
          </button>
          {vninAvailable && (
            <button
              type="button"
              onClick={() =>
                navigateAndClose({
                  category: 'nin_verify',
                  ninSearchType: 'vnin_verification',
                  dedicatedService: null,
                })
              }
              className={navBtnClass(isActiveItem('vnin_verify'))}
            >
              <span className="flex items-center gap-2.5 truncate">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span className="truncate">Virtual NIN (VNIN)</span>
              </span>
            </button>
          )}
          {bvnRetrievalAvailable && (
            <button
              type="button"
              onClick={() =>
                navigateAndClose({ category: 'bvn_verify', bvnSearchMode: 'bvn_retrieval', dedicatedService: null })
              }
              className={navBtnClass(isActiveItem('bvn_retrieval'))}
            >
              <span className="flex items-center gap-2.5 truncate">
                <CreditCard className="w-4 h-4 shrink-0" />
                <span className="truncate">BVN Retrieval</span>
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => navigateAndClose({ dedicatedService: 'ipe_clearance' })}
            className={navBtnClass(isActiveItem('ipe_clearance'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Award className="w-4 h-4 shrink-0" />
              <span className="truncate">IPE Clearance</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateAndClose({ dedicatedService: 'nin_validation' })}
            className={navBtnClass(isActiveItem('nin_validation'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span className="truncate">Record Validation</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateAndClose({ dedicatedService: 'nin_personalization' })}
            className={navBtnClass(isActiveItem('nin_personalization'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <UserCheck className="w-4 h-4 shrink-0" />
              <span className="truncate">Personalization</span>
            </span>
          </button>
        </div>

        {/* MODIFICATIONS & ENROLMENT */}
        <div className="space-y-1">
          <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Modifications &amp; Enrolment
          </p>
          <button
            type="button"
            onClick={() => navigateAndClose({ category: 'nin_mod', dedicatedService: null })}
            className={navBtnClass(isActiveItem('nin_mod'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Edit3 className="w-4 h-4 shrink-0" />
              <span className="truncate">NIN Modification</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateAndClose({ category: 'bvn_mod', dedicatedService: null })}
            className={navBtnClass(isActiveItem('bvn_mod'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Landmark className="w-4 h-4 shrink-0" />
              <span className="truncate">BVN Modification</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateAndClose({ category: 'enrolment', dedicatedService: null })}
            className={navBtnClass(isActiveItem('enrolment'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <GraduationCap className="w-4 h-4 shrink-0" />
              <span className="truncate">NIN Enrolment</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateAndClose({ dedicatedService: 'modification_clearance' })}
            className={navBtnClass(isActiveItem('modification_clearance'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <FileCheck2 className="w-4 h-4 shrink-0" />
              <span className="truncate">Self-MOD IPE</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateAndClose({ dedicatedService: 'npc_attestation' })}
            className={navBtnClass(isActiveItem('npc_attestation'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <FileText className="w-4 h-4 shrink-0" />
              <span className="truncate">NPC Attestation</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateAndClose({ dedicatedService: 'nin_delinking' })}
            className={navBtnClass(isActiveItem('nin_delinking'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Link2Off className="w-4 h-4 shrink-0" />
              <span className="truncate">NIN Delinking</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateAndClose({ dedicatedService: 'additional_info' })}
            className={navBtnClass(isActiveItem('additional_info'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <MessageSquare className="w-4 h-4 shrink-0" />
              <span className="truncate">Query Replies</span>
            </span>
            {pendingQueryCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[10px] font-mono font-bold tabular-nums">
                {pendingQueryCount}
              </span>
            )}
          </button>
        </div>

        {/* LEDGER & ARCHIVE */}
        <div className="space-y-1">
          <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Ledger &amp; Archive
          </p>
          <button
            type="button"
            onClick={() => navigateAndClose({ category: 'history', dedicatedService: null })}
            className={navBtnClass(isActiveItem('history'))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <History className="w-4 h-4 shrink-0" />
              <span className="truncate">Verification History</span>
            </span>
            {totalHistoryCount > 0 && (
              <span className="text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                {totalHistoryCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => navigateAndClose({ dedicatedService: 'nin_tracking' })}
            className={navBtnClass(
              dedicatedService === 'nin_tracking' ||
                dedicatedService === 'bvn_enrolment' ||
                dedicatedService === 'nin_bvn_arrangement'
            )}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Info className="w-4 h-4 shrink-0" />
              <span className="truncate">Service Hold Notices</span>
            </span>
          </button>
        </div>
      </div>

      {/* Wallet Balance Footer */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
              Wallet Balance
            </span>
            <span className="text-sm font-extrabold font-mono text-blue-700 dark:text-blue-400 tabular-nums block truncate">
              ₦{walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
            </span>
          </div>
          <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4" />
          </div>
        </div>
        <div className="mt-1.5 px-1 flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 font-medium">
          <span>KYC Tier {userTier}</span>
          <span>Live NGN Ledger</span>
        </div>
      </div>
    </div>
  );

  const isOverview = !dedicatedService && activeCategory === 'overview';
  const isNinTab =
    !dedicatedService && activeCategory === 'nin_verify';
  const isBvnTab =
    !dedicatedService && activeCategory === 'bvn_verify';
  const isHistoryTab = !dedicatedService && activeCategory === 'history';

  return (
    <div className="relative rounded-3xl border border-slate-200 dark:border-slate-800 overflow-hidden identity-grid-backdrop shadow-sm">
      {/* Mobile Slide-Over Identity Drawer */}
      {drawerOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col z-10 pb-14">
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 overflow-hidden p-1 shadow-xs">
                  <BrandLogo src={logoUrl} alt={companyName} variant="custom" plateMode="none" className="w-full h-full" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-slate-900 dark:text-white tracking-tight truncate">
                    HAMBAK TECH
                  </div>
                  <div className="text-[10px] font-bold tracking-wider uppercase text-blue-700 dark:text-blue-400">
                    Identity Console
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close Identity Menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto">{renderSidebarNav()}</div>
          </aside>
        </div>
      )}

      {/* Console Top Header Bar */}
      <div className="no-print bg-white/95 dark:bg-slate-900/95 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition shrink-0"
            aria-label="Open Identity Navigation"
          >
            <Menu className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate({ category: 'overview', dedicatedService: null })}
            className="flex items-center gap-2.5 text-left min-w-0 group"
          >
            <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 overflow-hidden p-1 shadow-xs">
              <BrandLogo src={logoUrl} alt={companyName} variant="custom" plateMode="none" className="w-full h-full" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white tracking-tight truncate group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                {companyName}
              </div>
              <div className="text-[10px] font-bold tracking-widest uppercase text-blue-700 dark:text-blue-400">
                Identity Console
              </div>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate({ dedicatedService: 'additional_info' })}
            className="relative min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center transition"
            title={pendingQueryCount > 0 ? `${pendingQueryCount} query reply required` : 'Query & clarification replies'}
            aria-label="Query & clarification replies"
          >
            <Bell className="w-4 h-4" />
            {pendingQueryCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-500 text-slate-950 text-[9px] font-mono font-extrabold flex items-center justify-center">
                {pendingQueryCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onNavigate({ category: 'overview', dedicatedService: null })}
            className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl bg-blue-950 dark:bg-blue-700 text-white text-xs font-extrabold tracking-wide flex items-center justify-center border border-blue-900 dark:border-blue-500"
            title={userFullName || 'Customer Account'}
          >
            {initials}
          </button>
        </div>
      </div>

      {/* Console Body: Persistent Desktop Left Rail + Workspace */}
      <div className="flex flex-col lg:flex-row min-h-[560px]">
        <aside className="no-print hidden lg:flex lg:flex-col w-64 shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
          {renderSidebarNav()}
        </aside>

        <div className="flex-1 min-w-0 p-4 sm:p-6 pb-20 lg:pb-8 space-y-5">
          {children}
        </div>
      </div>

      {/* Mobile Sticky 5-Tab Bottom Nav */}
      <nav
        aria-label="Identity Services Mobile Navigation"
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center px-1 shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
      >
        <button
          type="button"
          onClick={() => navigateAndClose({ category: 'overview', dedicatedService: null })}
          className={`flex flex-col items-center justify-center gap-0.5 h-full text-[11px] whitespace-nowrap transition-colors ${
            isOverview
              ? 'text-blue-700 dark:text-blue-400 font-bold'
              : 'text-slate-500 dark:text-slate-400 font-medium'
          }`}
        >
          <LayoutGrid className="w-4 h-4" />
          <span>Home</span>
        </button>

        <button
          type="button"
          onClick={() => navigateAndClose({ category: 'nin_verify', ninSearchType: 'nin_v1', dedicatedService: null })}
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
          className={`flex flex-col items-center justify-center gap-0.5 h-full text-[11px] whitespace-nowrap transition-colors ${
            drawerOpen || Boolean(dedicatedService) || activeCategory === 'nin_mod' || activeCategory === 'bvn_mod' || activeCategory === 'enrolment'
              ? 'text-blue-700 dark:text-blue-400 font-bold'
              : 'text-slate-500 dark:text-slate-400 font-medium'
          }`}
        >
          <Menu className="w-4 h-4" />
          <span>Menu</span>
        </button>
      </nav>
    </div>
  );
};
