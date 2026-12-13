/**
 * @file referralsAndWithdrawals.ts
 * Express Development Mirror for HAMBAK TECH & SERVICES:
 *   - Referral & Rewards Centre (rules config, campaigns, tiers, customer dashboard, convert-to-wallet, convert-points, moderation, settlement)
 *   - Cash Withdrawal Desk (customer request, cancel with balance release, admin approve/process/mark_paid/reject/fail with atomic balance restoration)
 *   - Referral Growth Report (/api/admin/reports/referral-growth)
 */

import { Router } from 'express';
import crypto from 'crypto';
import { db, verifyPin } from '../db/database.js';
import { parseToken, getPublicPinPolicy, hasAnyUserPermission } from './auth.js';
import { isConsoleRole } from '../services/dashboardConfig.js';
import { ensureCommercialDefaults } from '../services/commercialDefaults.js';

export const referralsRouter = Router();
export const adminReferralsRouter = Router();
export const adminWithdrawalsRouter = Router();

function requireAuth(req: any, res: any, next: any) {
  const session = parseToken(req.headers.authorization || (req.query?.token ? `Bearer ${req.query.token}` : ''));
  if (!session) return res.status(401).json({ success: false, message: 'Authentication required' });
  const user = db.findUserById(session.userId);
  if (!user) return res.status(401).json({ success: false, message: 'User does not exist' });
  if (user.status === 'suspended') return res.status(403).json({ success: false, message: 'Account suspended' });
  req.user = user;
  next();
}

function requireConsole(req: any, res: any, next: any) {
  requireAuth(req, res, () => {
    if (!isConsoleRole(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Administrator console access required' });
    }
    next();
  });
}

function maskName(name: string): string {
  const clean = String(name || 'Partner').trim();
  const parts = clean.split(/\s+/);
  return parts
    .map(p => (p.length <= 2 ? p[0] + '*' : p.slice(0, 2) + '*'.repeat(Math.min(4, p.length - 2))))
    .join(' ');
}

function ensureReferralArrays() {
  const d: any = db.data;
  ensureCommercialDefaults(d);
  if (!d.referral_balances || typeof d.referral_balances !== 'object') d.referral_balances = {};
  if (!Array.isArray(d.referral_points_ledger)) d.referral_points_ledger = [];
  if (!Array.isArray(d.referrals)) d.referrals = [];
  if (!Array.isArray(d.referral_rewards)) d.referral_rewards = [];
  if (!Array.isArray(d.referral_withdrawals)) d.referral_withdrawals = [];
  if (!Array.isArray(d.referral_campaigns)) d.referral_campaigns = [];
  if (!Array.isArray(d.referral_tiers)) d.referral_tiers = [];
  if (!Array.isArray(d.referral_audit_logs)) d.referral_audit_logs = [];
  return d;
}

const DEFAULT_QUALIFYING_SERVICES: Record<string, boolean> = {
  data: true,
  airtime: true,
  airtime_pin: true,
  data_pin: true,
  cable: true,
  electricity: true,
  exam_pin: true,
  bulksms: true,
  nin_verification: true,
  bvn_verification: true,
  nin_modification: true,
  bvn_modification: true,
  enrolment: true,
  additional_services: true,
  neco_ncee: true,
  printing: true,
  store: true,
  academy: true,
};

function normalizeProgramConfig(raw: any) {
  const r = raw || {};
  const rewardMode = ['fixed', 'percent_of_spend', 'percent_of_margin', 'points', 'hybrid'].includes(String(r.reward_mode))
    ? r.reward_mode
    : r.commission_type === 'flat'
      ? 'fixed'
      : 'percent_of_spend';
  return {
    enabled: r.enabled !== undefined ? Boolean(r.enabled) : true,
    program_name: String(r.program_name || 'HambakTech Partner Referral Program'),
    reward_mode: rewardMode,
    trigger_mode: String(r.trigger_mode || 'first_qualifying_transaction'),
    flat_reward_naira: Number(r.flat_reward_naira ?? (rewardMode === 'fixed' ? r.commission_value : 200) ?? 200),
    percent_of_spend: Number(r.percent_of_spend ?? r.commission_value ?? 2),
    percent_of_margin: Number(r.percent_of_margin ?? 15),
    points_per_qualifying_tx: Number(r.points_per_qualifying_tx ?? 20),
    points_per_1000_naira: Number(r.points_per_1000_naira ?? r.points_per_naira ?? 10),
    point_value_naira: Number(r.point_value_naira ?? 1),
    min_qualifying_spend: Number(r.min_qualifying_spend ?? 500),
    settlement_hold_hours: Number(r.settlement_hold_hours ?? r.maturity_hours ?? 24),
    max_rewards_per_referee: Number(r.max_rewards_per_referee ?? 5),
    qualifying_services: {
      ...DEFAULT_QUALIFYING_SERVICES,
      ...(r.qualifying_services && typeof r.qualifying_services === 'object' ? r.qualifying_services : {}),
    },
    wallet_conversion_enabled: r.wallet_conversion_enabled !== undefined ? Boolean(r.wallet_conversion_enabled) : true,
    min_wallet_conversion_naira: Number(r.min_wallet_conversion_naira ?? r.min_wallet_conversion_amount ?? 500),
    min_points_conversion: Number(r.min_points_conversion ?? r.min_points_to_convert ?? 100),
    wallet_conversion_fee_naira: Number(r.wallet_conversion_fee_naira ?? 0),
    withdrawal_enabled: r.withdrawal_enabled !== undefined ? Boolean(r.withdrawal_enabled) : true,
    min_withdrawal_naira: Number(r.min_withdrawal_naira ?? r.min_withdrawal_amount ?? 1000),
    max_withdrawal_naira: Number(r.max_withdrawal_naira ?? r.max_withdrawal_amount ?? 250000),
    daily_withdrawal_limit_naira: Number(r.daily_withdrawal_limit_naira ?? 500000),
    withdrawal_fee_type: r.withdrawal_fee_type === 'percent' ? ('percent' as const) : ('flat' as const),
    withdrawal_fee_value: Number(r.withdrawal_fee_value ?? 50),
    require_kyc_level_for_withdrawal: Number(r.require_kyc_level_for_withdrawal ?? 0),
    terms_summary: String(
      r.terms_summary ||
        'Earn rewards when your invited users verify their account and complete qualifying transactions above minimum spend.'
    ),
    whatsapp_share_template: String(
      r.whatsapp_share_template ||
        'Join me on HAMBAK TECH & SERVICES using my partner code {{code}} and link {{link}} for instant NIN/BVN, VTU & business services!'
    ),
    code_prefix: String(r.code_prefix || 'HTK'),
    code_length: Number(r.code_length ?? 8),
    min_net_margin_naira: Number(r.min_net_margin_naira ?? 20),
    monthly_reward_cap_naira: Number(r.monthly_reward_cap_naira ?? 250000),
    block_self_referral: r.block_self_referral !== undefined ? Boolean(r.block_self_referral) : true,
    block_same_ip_signup: r.block_same_ip_signup !== undefined ? Boolean(r.block_same_ip_signup) : true,
    max_signups_per_ip_24h: Number(r.max_signups_per_ip_24h ?? 3),
    notify_email_on_reward: r.notify_email_on_reward !== undefined ? Boolean(r.notify_email_on_reward) : true,
    notify_email_on_withdrawal: r.notify_email_on_withdrawal !== undefined ? Boolean(r.notify_email_on_withdrawal) : true,
  };
}

function normalizeCampaign(c: any) {
  return {
    id: String(c.id),
    campaign_code: String(c.campaign_code || c.code || '').toUpperCase(),
    name: String(c.name || ''),
    description: String(c.description || ''),
    reward_mode: String(c.reward_mode || 'fixed'),
    reward_value: Number(c.reward_value ?? c.bonus_multiplier ?? 150),
    points_bonus: Number(c.points_bonus ?? 15),
    min_spend: Number(c.min_spend ?? 500),
    budget_cap: Number(c.budget_cap ?? 100000),
    spent_budget: Number(c.spent_budget ?? 0),
    starts_at: c.starts_at || null,
    ends_at: c.ends_at || null,
    is_active: c.is_active !== undefined ? Boolean(c.is_active) : true,
    created_at: c.created_at || new Date().toISOString(),
  };
}

function normalizeTier(t: any, index: number) {
  return {
    id: String(t.id),
    tier_key: String(t.tier_key || String(t.name || `tier_${index}`).toLowerCase().replace(/[^a-z0-9]+/g, '_')),
    name: String(t.name || `Tier ${index + 1}`),
    min_qualified_referrals: Number(t.min_qualified_referrals ?? t.min_referrals ?? 0),
    min_referred_volume: Number(t.min_referred_volume ?? t.min_revenue ?? 0),
    reward_multiplier: Number(t.reward_multiplier ?? (t.bonus_percent ? Number((t.bonus_percent / 10).toFixed(2)) : 1)),
    bonus_cash: Number(t.bonus_cash ?? 0),
    bonus_points: Number(t.bonus_points ?? 0),
    reseller_only: Boolean(t.reseller_only),
    display_order: Number(t.display_order ?? index + 1),
    is_active: t.is_active !== undefined ? Boolean(t.is_active) : true,
  };
}

function getOrInitUserReferralBalance(userId: string) {
  const d = ensureReferralArrays();
  if (!d.referral_balances[userId]) {
    d.referral_balances[userId] = {
      pending_balance: 0,
      available_balance: 0,
      reserved_for_withdrawal: 0,
      transferred_to_wallet_total: 0,
      total_withdrawn: 0,
      reversed_total: 0,
      points_balance: 0,
      points_redeemed_total: 0,
    };
  }
  return d.referral_balances[userId];
}

function recordReferralAudit(actor: any, action: string, targetType: string, targetId: string, details: string) {
  const d = ensureReferralArrays();
  d.referral_audit_logs.unshift({
    id: `reflog_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    actor_id: actor?.id || 'system',
    actor_email: actor?.email || 'system',
    action,
    target_type: targetType,
    target_id: targetId,
    details,
    created_at: new Date().toISOString(),
  });
  if (d.referral_audit_logs.length > 500) {
    d.referral_audit_logs.length = 500;
  }
}

function buildReferralGrowthReport() {
  const d = ensureReferralArrays();
  const referrals = (d.referrals || []) as any[];
  const rewards = (d.referral_rewards || []) as any[];
  const withdrawals = (d.referral_withdrawals || []) as any[];
  const campaigns = (d.referral_campaigns || []).map(normalizeCampaign);

  const totalReferrals = referrals.length;
  const qualifiedReferrals = referrals.filter(r => r.status === 'qualified').length;
  const flaggedReferrals = referrals.filter(r => r.status === 'flagged').length;
  const blockedReferrals = referrals.filter(r => r.status === 'blocked').length;
  const activeReferrers = new Set(referrals.map(r => r.referrer_id).filter(Boolean)).size;
  const conversionRate = totalReferrals > 0 ? Number(((qualifiedReferrals / totalReferrals) * 100).toFixed(2)) : 0;

  const referredRevenue = rewards.reduce((s, r) => s + Number(r.gross_amount || 0), 0);
  const wholesaleCost = rewards.reduce((s, r) => s + Number(r.wholesale_cost || 0), 0);
  const pendingRewardLiability = rewards
    .filter(r => r.status === 'pending')
    .reduce((s, r) => s + Number(r.reward_cash || 0), 0);
  const approvedRewardsNaira = rewards
    .filter(r => ['available', 'paid_out'].includes(r.status))
    .reduce((s, r) => s + Number(r.reward_cash || 0), 0);
  const reversedRewardsNaira = rewards
    .filter(r => ['reversed', 'rejected'].includes(r.status))
    .reduce((s, r) => s + Number(r.reward_cash || 0), 0);
  const totalRewardCost = approvedRewardsNaira;
  const netMarginSum = referredRevenue - wholesaleCost;
  const netReferralContribution = netMarginSum - totalRewardCost;
  const roiPercent = totalRewardCost > 0 ? Number(((netReferralContribution / totalRewardCost) * 100).toFixed(2)) : 0;

  const balances = Object.values(d.referral_balances || {}) as any[];
  const totalConvertedToWallet = balances.reduce((s, b) => s + Number(b.transferred_to_wallet_total || 0), 0);
  const totalCashPaidOut = withdrawals
    .filter(w => w.status === 'paid')
    .reduce((s, w) => s + Number(w.net_amount ?? w.gross_amount ?? 0), 0);
  const pendingWithdrawals = withdrawals.filter(w => ['pending', 'approved', 'processing'].includes(w.status));
  const pendingWithdrawalAmount = pendingWithdrawals.reduce((s, w) => s + Number(w.net_amount ?? w.gross_amount ?? 0), 0);
  const outstandingAvailableBalances = balances.reduce((s, b) => s + Number(b.available_balance || 0), 0);
  const outstandingPointsLiability = balances.reduce((s, b) => s + Number(b.points_balance || 0), 0);

  const byServiceMap = new Map<string, any>();
  for (const r of rewards) {
    const cat = String(r.service_category || 'general');
    const cur = byServiceMap.get(cat) || {
      service_category: cat,
      tx_count: 0,
      revenue: 0,
      wholesale_cost: 0,
      net_margin: 0,
      rewards_cost: 0,
    };
    cur.tx_count += 1;
    cur.revenue += Number(r.gross_amount || 0);
    cur.wholesale_cost += Number(r.wholesale_cost || 0);
    cur.net_margin += Number(r.net_margin ?? (Number(r.gross_amount || 0) - Number(r.wholesale_cost || 0)));
    if (['available', 'paid_out'].includes(r.status)) cur.rewards_cost += Number(r.reward_cash || 0);
    byServiceMap.set(cat, cur);
  }

  const topReferrersMap = new Map<string, any>();
  for (const ref of referrals) {
    const uid = ref.referrer_id;
    if (!uid) continue;
    const u = db.findUserById(uid);
    const bal = getOrInitUserReferralBalance(uid);
    const cur = topReferrersMap.get(uid) || {
      id: uid,
      full_name: u?.full_name || 'Partner',
      email: u?.email || '',
      referral_code: u?.referral_code || '',
      total_referred: 0,
      qualified_count: 0,
      generated_revenue: 0,
      rewards_earned: 0,
      available_balance: Number(bal.available_balance || 0),
      points_balance: Number(bal.points_balance || 0),
    };
    cur.total_referred += 1;
    if (ref.status === 'qualified') cur.qualified_count += 1;
    cur.generated_revenue += Number(ref.qualifying_spend_total || 0);
    cur.rewards_earned += Number(ref.reward_earned_total || 0);
    topReferrersMap.set(uid, cur);
  }

  return {
    generated_at: new Date().toISOString(),
    summary: {
      total_referrals: totalReferrals,
      qualified_referrals: qualifiedReferrals,
      flagged_referrals: flaggedReferrals,
      blocked_referrals: blockedReferrals,
      active_referrers: activeReferrers,
      conversion_rate_percent: conversionRate,
      qualifying_transactions: rewards.length,
      referred_revenue: referredRevenue,
      wholesale_cost: wholesaleCost,
      gateway_fees: 0,
      pending_reward_liability: pendingRewardLiability,
      approved_rewards_naira: approvedRewardsNaira,
      reversed_rewards_naira: reversedRewardsNaira,
      total_reward_cost: totalRewardCost,
      net_referral_contribution: netReferralContribution,
      roi_percent: roiPercent,
      total_converted_to_wallet: totalConvertedToWallet,
      total_cash_paid_out: totalCashPaidOut,
      pending_withdrawal_amount: pendingWithdrawalAmount,
      pending_withdrawal_count: pendingWithdrawals.length,
      outstanding_available_balances: outstandingAvailableBalances,
      outstanding_points_liability: outstandingPointsLiability,
    },
    service_breakdown: Array.from(byServiceMap.values()),
    top_referrers: Array.from(topReferrersMap.values()).sort((a, b) => b.rewards_earned - a.rewards_earned).slice(0, 20),
    campaigns: campaigns.map((c: any) => ({
      id: c.id,
      campaign_code: c.campaign_code,
      name: c.name,
      reward_mode: c.reward_mode,
      reward_value: c.reward_value,
      budget_cap: c.budget_cap,
      spent_budget: c.spent_budget,
      is_active: c.is_active,
      signups: referrals.filter(r => r.campaign_code === c.campaign_code).length,
      qualified_signups: referrals.filter(r => r.campaign_code === c.campaign_code && r.status === 'qualified').length,
      generated_revenue: referrals
        .filter(r => r.campaign_code === c.campaign_code)
        .reduce((s, r) => s + Number(r.qualifying_spend_total || 0), 0),
    })),
  };
}

// =========================================================================
// CUSTOMER REFERRALS & WITHDRAWALS (/api/referrals/*)
// =========================================================================

referralsRouter.get('/public-config', (_req, res) => {
  const d = ensureReferralArrays();
  return res.json({
    success: true,
    program: normalizeProgramConfig(d.referral_config),
    pin_policy: getPublicPinPolicy(),
  });
});

referralsRouter.get('/validate-code', (req, res) => {
  const d = ensureReferralArrays();
  const code = String(req.query.code || '').trim().toUpperCase();
  if (!code) {
    return res.status(400).json({ success: false, valid: false, error: 'Referral code is required' });
  }
  const owner = (db.data.users || []).find(u => String(u.referral_code || '').toUpperCase() === code);
  if (!owner) {
    return res.json({ success: true, valid: false, message: 'Referral code not found.' });
  }
  return res.json({
    success: true,
    valid: true,
    code,
    referrer_name: owner.full_name,
    referrer_name_masked: maskName(owner.full_name),
    program: normalizeProgramConfig(d.referral_config),
    message: `Valid referral code from ${maskName(owner.full_name)}`,
  });
});

referralsRouter.get('/dashboard', requireAuth, (req: any, res) => {
  const d = ensureReferralArrays();
  const user = req.user;
  const program = normalizeProgramConfig(d.referral_config);
  const tiers = (d.referral_tiers || []).map(normalizeTier).sort((a: any, b: any) => a.display_order - b.display_order);
  const balance = getOrInitUserReferralBalance(user.id);
  const myReferrals = (d.referrals || []).filter((r: any) => r.referrer_id === user.id);
  const myRewards = (d.referral_rewards || []).filter((r: any) => r.referrer_id === user.id);
  const myWithdrawals = (d.referral_withdrawals || []).filter((w: any) => w.user_id === user.id);
  const myPointsLedger = (d.referral_points_ledger || []).filter((p: any) => p.user_id === user.id);

  const qualifiedCount = myReferrals.filter((r: any) => r.status === 'qualified').length;
  const referredVolume = myReferrals.reduce((s: number, r: any) => s + Number(r.qualifying_spend_total || 0), 0);
  const lifetimeEarned = myRewards
    .filter((r: any) => ['available', 'paid_out', 'pending'].includes(r.status))
    .reduce((s: number, r: any) => s + Number(r.reward_cash || 0), 0);

  let currentTier: any = null;
  for (const t of tiers) {
    if (!t.is_active) continue;
    if (qualifiedCount >= t.min_qualified_referrals && referredVolume >= t.min_referred_volume) {
      currentTier = t;
    }
  }

  return res.json({
    success: true,
    referral_code: user.referral_code,
    referral_link: `https://hambaktech.com.ng/?ref=${encodeURIComponent(user.referral_code || '')}`,
    balance,
    stats: {
      total_referrals: myReferrals.length,
      qualified_referrals: qualifiedCount,
      pending_referrals: myReferrals.filter((r: any) => r.status === 'registered').length,
      referred_volume: referredVolume,
      lifetime_earned: lifetimeEarned,
    },
    current_tier: currentTier,
    tiers,
    referred_users: myReferrals,
    rewards: myRewards,
    withdrawals: myWithdrawals,
    points_ledger: myPointsLedger,
    trend: [],
    config: program,
    pin_policy: getPublicPinPolicy(),
  });
});

referralsRouter.post('/convert-to-wallet', requireAuth, async (req: any, res) => {
  const d = ensureReferralArrays();
  const user = req.user;
  const program = normalizeProgramConfig(d.referral_config);
  if (!program.wallet_conversion_enabled) {
    return res.status(403).json({ success: false, message: 'Referral-to-wallet conversion is currently disabled.' });
  }
  const amount = Number(req.body?.amount || 0);
  const pin = String(req.body?.transaction_pin || req.body?.pin || '');
  if (user.transaction_pin_hash) {
    if (!pin || !(await verifyPin(pin, user.transaction_pin_hash))) {
      return res.status(403).json({ success: false, message: 'Invalid transaction PIN.' });
    }
  }
  if (!Number.isFinite(amount) || amount < program.min_wallet_conversion_naira) {
    return res.status(400).json({
      success: false,
      message: `Minimum conversion amount is ₦${program.min_wallet_conversion_naira.toLocaleString()}.`,
    });
  }

  const bal = getOrInitUserReferralBalance(user.id);
  if (Number(bal.available_balance || 0) < amount) {
    return res.status(400).json({ success: false, message: 'Insufficient available referral balance.' });
  }

  const fee = Math.min(amount, Number(program.wallet_conversion_fee_naira || 0));
  const netCredited = Number((amount - fee).toFixed(2));
  bal.available_balance = Number((Number(bal.available_balance || 0) - amount).toFixed(2));
  bal.transferred_to_wallet_total = Number((Number(bal.transferred_to_wallet_total || 0) + netCredited).toFixed(2));

  const tx = db.adjustBalance(
    user.id,
    netCredited,
    'referral_conversion',
    `Referral earnings converted to main wallet (Net ₦${netCredited.toLocaleString()})`,
    'internal',
    { converted_amount: amount, fee_amount: fee }
  );

  return res.json({
    success: true,
    message: `₦${netCredited.toLocaleString()} credited to your main wallet.`,
    converted_amount: amount,
    fee_amount: fee,
    net_credited: netCredited,
    new_wallet_balance: tx.transaction.balance_after,
  });
});

referralsRouter.post('/convert-points', requireAuth, async (req: any, res) => {
  const d = ensureReferralArrays();
  const user = req.user;
  const program = normalizeProgramConfig(d.referral_config);
  const points = Number(req.body?.points || 0);
  const pin = String(req.body?.transaction_pin || req.body?.pin || '');
  if (user.transaction_pin_hash) {
    if (!pin || !(await verifyPin(pin, user.transaction_pin_hash))) {
      return res.status(403).json({ success: false, message: 'Invalid transaction PIN.' });
    }
  }
  if (!Number.isFinite(points) || points < program.min_points_conversion) {
    return res.status(400).json({
      success: false,
      message: `Minimum points to convert is ${program.min_points_conversion}.`,
    });
  }

  const bal = getOrInitUserReferralBalance(user.id);
  if (Number(bal.points_balance || 0) < points) {
    return res.status(400).json({ success: false, message: 'Insufficient referral points balance.' });
  }

  const nairaCredited = Number((points * Number(program.point_value_naira || 1)).toFixed(2));
  const before = Number(bal.points_balance || 0);
  bal.points_balance = before - points;
  bal.points_redeemed_total = Number(bal.points_redeemed_total || 0) + points;

  d.referral_points_ledger.unshift({
    id: `pts_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    user_id: user.id,
    entry_type: 'DEBIT',
    points,
    balance_before: before,
    balance_after: bal.points_balance,
    reference: `PTS-${Date.now().toString(36).toUpperCase()}`,
    naira_value: nairaCredited,
    conversion_rate: Number(program.point_value_naira || 1),
    description: `Converted ${points} points to main wallet`,
    created_at: new Date().toISOString(),
  });

  const tx = db.adjustBalance(
    user.id,
    nairaCredited,
    'referral_conversion',
    `Converted ${points} loyalty points to main wallet (₦${nairaCredited.toLocaleString()})`,
    'internal',
    { points_converted: points }
  );

  return res.json({
    success: true,
    message: `${points} points converted to ₦${nairaCredited.toLocaleString()} in your main wallet.`,
    points_converted: points,
    naira_credited: nairaCredited,
    new_wallet_balance: tx.transaction.balance_after,
  });
});

referralsRouter.get('/withdrawals', requireAuth, (req: any, res) => {
  const d = ensureReferralArrays();
  const list = (d.referral_withdrawals || []).filter((w: any) => w.user_id === req.user.id);
  return res.json({ success: true, withdrawals: list });
});

referralsRouter.post('/withdrawals', requireAuth, async (req: any, res) => {
  const d = ensureReferralArrays();
  const user = req.user;
  const program = normalizeProgramConfig(d.referral_config);
  if (!program.withdrawal_enabled) {
    return res.status(403).json({ success: false, message: 'Referral cash withdrawals are currently disabled.' });
  }

  const idempKey = String(req.headers['x-idempotency-key'] || req.body?.idempotency_key || '').trim();
  if (idempKey) {
    const existing = (d.referral_withdrawals || []).find((w: any) => w.user_id === user.id && w.idempotency_key === idempKey);
    if (existing) {
      return res.json({ success: true, message: 'Withdrawal already recorded.', withdrawal: existing });
    }
  }

  const pin = String(req.body?.transaction_pin || req.body?.pin || '');
  if (user.transaction_pin_hash) {
    if (!pin || !(await verifyPin(pin, user.transaction_pin_hash))) {
      return res.status(403).json({ success: false, message: 'Invalid transaction PIN.' });
    }
  }

  const amount = Number(req.body?.amount || 0);
  const bankName = String(req.body?.bank_name || '').trim();
  const accountNumber = String(req.body?.account_number || '').trim();
  const accountName = String(req.body?.account_name || '').trim();

  if (!bankName || !accountNumber || !accountName) {
    return res.status(400).json({ success: false, message: 'Bank name, account number, and account name are required.' });
  }
  if (!Number.isFinite(amount) || amount < program.min_withdrawal_naira || amount > program.max_withdrawal_naira) {
    return res.status(400).json({
      success: false,
      message: `Withdrawal amount must be between ₦${program.min_withdrawal_naira.toLocaleString()} and ₦${program.max_withdrawal_naira.toLocaleString()}.`,
    });
  }

  const bal = getOrInitUserReferralBalance(user.id);
  if (Number(bal.available_balance || 0) < amount) {
    return res.status(400).json({ success: false, message: 'Insufficient available referral balance.' });
  }

  const fee =
    program.withdrawal_fee_type === 'percent'
      ? Number(((amount * Number(program.withdrawal_fee_value || 0)) / 100).toFixed(2))
      : Number(program.withdrawal_fee_value || 0);
  const netAmount = Math.max(0, Number((amount - fee).toFixed(2)));

  bal.available_balance = Number((Number(bal.available_balance || 0) - amount).toFixed(2));
  bal.reserved_for_withdrawal = Number((Number(bal.reserved_for_withdrawal || 0) + amount).toFixed(2));

  const item = {
    id: `wd_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    withdrawal_number: `WD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    user_id: user.id,
    customer_name: user.full_name,
    customer_email: user.email,
    customer_phone: user.phone_number,
    kyc_level: Number(user.kyc_level || 0),
    bank_name: bankName,
    account_number: accountNumber,
    account_name: accountName,
    gross_amount: amount,
    fee_amount: fee,
    net_amount: netAmount,
    status: 'pending',
    idempotency_key: idempKey || null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  d.referral_withdrawals.unshift(item);
  db.saveDatabase();

  return res.json({
    success: true,
    message: `Withdrawal request ${item.withdrawal_number} submitted for payout review.`,
    withdrawal: item,
  });
});

referralsRouter.post('/withdrawals/:id/cancel', requireAuth, (req: any, res) => {
  const d = ensureReferralArrays();
  const wd = (d.referral_withdrawals || []).find((w: any) => w.id === req.params.id && w.user_id === req.user.id);
  if (!wd) {
    return res.status(404).json({ success: false, message: 'Withdrawal request not found.' });
  }
  if (wd.status !== 'pending') {
    return res.status(400).json({ success: false, message: `Cannot cancel withdrawal with status "${wd.status}".` });
  }

  const bal = getOrInitUserReferralBalance(req.user.id);
  const gross = Number(wd.gross_amount || 0);
  bal.reserved_for_withdrawal = Math.max(0, Number((Number(bal.reserved_for_withdrawal || 0) - gross).toFixed(2)));
  bal.available_balance = Number((Number(bal.available_balance || 0) + gross).toFixed(2));
  wd.status = 'cancelled';
  wd.updated_at = new Date().toISOString();
  db.saveDatabase();

  return res.json({ success: true, message: `Withdrawal ${wd.withdrawal_number} cancelled and funds restored.` });
});

// =========================================================================
// ADMIN REFERRALS (/api/admin/referrals/*)
// =========================================================================

adminReferralsRouter.get('/overview', requireConsole, (_req, res) => {
  const d = ensureReferralArrays();
  return res.json({
    success: true,
    config: normalizeProgramConfig(d.referral_config),
    campaigns: (d.referral_campaigns || []).map(normalizeCampaign),
    tiers: (d.referral_tiers || []).map(normalizeTier).sort((a: any, b: any) => a.display_order - b.display_order),
    referrals: d.referrals || [],
    rewards: d.referral_rewards || [],
    audit_logs: d.referral_audit_logs || [],
    report: buildReferralGrowthReport(),
  });
});

adminReferralsRouter.put('/config', requireConsole, (req: any, res) => {
  if (req.user?.role !== 'superadmin') {
    return res.status(403).json({ success: false, message: 'Only Super Admin can modify master referral rules and caps.' });
  }
  const d = ensureReferralArrays();
  const next = normalizeProgramConfig({ ...normalizeProgramConfig(d.referral_config), ...(req.body || {}) });
  d.referral_config = { ...next, updated_at: new Date().toISOString(), updated_by: req.user.email };
  recordReferralAudit(req.user, 'update_config', 'referral_program', 'global', 'Updated referral rules and caps');
  db.saveDatabase();
  return res.json({ success: true, message: 'Referral rules saved.', config: next });
});

adminReferralsRouter.post('/campaigns', requireConsole, (req: any, res) => {
  const d = ensureReferralArrays();
  const code = String(req.body?.campaign_code || req.body?.code || '').trim().toUpperCase();
  const name = String(req.body?.name || '').trim();
  if (!code || !name) {
    return res.status(400).json({ success: false, message: 'Campaign code and name are required.' });
  }
  const campaign = normalizeCampaign({
    id: `cmp_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    ...req.body,
    campaign_code: code,
    name,
    spent_budget: 0,
    created_at: new Date().toISOString(),
  });
  d.referral_campaigns.unshift(campaign);
  recordReferralAudit(req.user, 'create_campaign', 'campaign', campaign.id, `Created campaign ${campaign.campaign_code}`);
  db.saveDatabase();
  return res.json({ success: true, message: `Campaign ${campaign.name} created.`, campaign });
});

adminReferralsRouter.put('/campaigns/:id', requireConsole, (req: any, res) => {
  const d = ensureReferralArrays();
  const idx = (d.referral_campaigns || []).findIndex((c: any) => c.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'Campaign not found.' });
  const updated = normalizeCampaign({ ...d.referral_campaigns[idx], ...req.body, id: req.params.id });
  d.referral_campaigns[idx] = updated;
  recordReferralAudit(req.user, 'update_campaign', 'campaign', updated.id, `Updated campaign ${updated.campaign_code}`);
  db.saveDatabase();
  return res.json({ success: true, message: `Campaign ${updated.name} updated.`, campaign: updated });
});

adminReferralsRouter.delete('/campaigns/:id', requireConsole, (req: any, res) => {
  const d = ensureReferralArrays();
  const before = (d.referral_campaigns || []).length;
  d.referral_campaigns = (d.referral_campaigns || []).filter((c: any) => c.id !== req.params.id);
  if (d.referral_campaigns.length === before) {
    return res.status(404).json({ success: false, message: 'Campaign not found.' });
  }
  recordReferralAudit(req.user, 'delete_campaign', 'campaign', req.params.id, 'Deleted referral campaign');
  db.saveDatabase();
  return res.json({ success: true, message: 'Campaign deleted.' });
});

adminReferralsRouter.post('/tiers', requireConsole, (req: any, res) => {
  const d = ensureReferralArrays();
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ success: false, message: 'Tier name is required.' });
  const tier = normalizeTier(
    {
      id: `tier_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      ...req.body,
      name,
    },
    (d.referral_tiers || []).length
  );
  d.referral_tiers.push(tier);
  recordReferralAudit(req.user, 'create_tier', 'tier', tier.id, `Created tier ${tier.name}`);
  db.saveDatabase();
  return res.json({ success: true, message: `Tier ${tier.name} created.`, tier });
});

adminReferralsRouter.put('/tiers/:id', requireConsole, (req: any, res) => {
  const d = ensureReferralArrays();
  const idx = (d.referral_tiers || []).findIndex((t: any) => t.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'Tier not found.' });
  const tier = normalizeTier({ ...d.referral_tiers[idx], ...req.body, id: req.params.id }, idx);
  d.referral_tiers[idx] = tier;
  recordReferralAudit(req.user, 'update_tier', 'tier', tier.id, `Updated tier ${tier.name}`);
  db.saveDatabase();
  return res.json({ success: true, message: `Tier ${tier.name} updated.`, tier });
});

adminReferralsRouter.delete('/tiers/:id', requireConsole, (req: any, res) => {
  const d = ensureReferralArrays();
  const before = (d.referral_tiers || []).length;
  d.referral_tiers = (d.referral_tiers || []).filter((t: any) => t.id !== req.params.id);
  if (d.referral_tiers.length === before) {
    return res.status(404).json({ success: false, message: 'Tier not found.' });
  }
  recordReferralAudit(req.user, 'delete_tier', 'tier', req.params.id, 'Deleted referral tier');
  db.saveDatabase();
  return res.json({ success: true, message: 'Tier deleted.' });
});

adminReferralsRouter.post('/rewards/:id/action', requireConsole, (req: any, res) => {
  const d = ensureReferralArrays();
  const reward = (d.referral_rewards || []).find((r: any) => r.id === req.params.id);
  if (!reward) return res.status(404).json({ success: false, message: 'Reward record not found.' });
  const action = String(req.body?.action || '').toLowerCase();
  const reason = String(req.body?.reason || '').trim();

  const bal = reward.referrer_id ? getOrInitUserReferralBalance(reward.referrer_id) : null;
  const cash = Number(reward.reward_cash || 0);

  if (action === 'settle') {
    if (reward.status === 'pending' && bal) {
      bal.pending_balance = Math.max(0, Number((Number(bal.pending_balance || 0) - cash).toFixed(2)));
      bal.available_balance = Number((Number(bal.available_balance || 0) + cash).toFixed(2));
    }
    reward.status = 'available';
    reward.settled_at = new Date().toISOString();
    reward.status_reason = reason || 'Manually settled by admin';
  } else if (action === 'reverse') {
    if (bal && reward.status === 'pending') {
      bal.pending_balance = Math.max(0, Number((Number(bal.pending_balance || 0) - cash).toFixed(2)));
    } else if (bal && reward.status === 'available') {
      bal.available_balance = Math.max(0, Number((Number(bal.available_balance || 0) - cash).toFixed(2)));
    }
    if (bal && !reward.reversed_at) {
      bal.reversed_total = Number((Number(bal.reversed_total || 0) + cash).toFixed(2));
    }
    reward.status = 'reversed';
    reward.reversed_at = new Date().toISOString();
    reward.status_reason = reason || 'Reversed by admin moderation';
  } else if (action === 'flag') {
    reward.status_reason = reason || 'Flagged for review';
  } else {
    return res.status(400).json({ success: false, message: 'Unsupported reward moderation action.' });
  }

  recordReferralAudit(req.user, `reward_${action}`, 'reward', reward.id, reward.status_reason || action);
  db.saveDatabase();
  return res.json({ success: true, message: `Reward ${action} action completed.` });
});

adminReferralsRouter.post('/:id/status', requireConsole, (req: any, res) => {
  const d = ensureReferralArrays();
  const ref = (d.referrals || []).find((r: any) => r.id === req.params.id);
  if (!ref) return res.status(404).json({ success: false, message: 'Referral record not found.' });
  const status = String(req.body?.status || '').toLowerCase();
  if (!['registered', 'qualified', 'flagged', 'blocked'].includes(status)) {
    return res.status(400).json({ success: false, message: 'Invalid referral status.' });
  }
  ref.status = status;
  if (status === 'qualified' && !ref.qualified_at) ref.qualified_at = new Date().toISOString();
  if (req.body?.reason) ref.flag_reason = String(req.body.reason);
  recordReferralAudit(req.user, 'update_referral_status', 'referral', ref.id, `Status set to ${status}`);
  db.saveDatabase();
  return res.json({ success: true, message: `Referral status updated to ${status}.` });
});

adminReferralsRouter.post('/settle', requireConsole, (req: any, res) => {
  const d = ensureReferralArrays();
  const now = Date.now();
  let settledCount = 0;
  for (const r of d.referral_rewards || []) {
    if (r.status === 'pending' && (!r.settles_at || new Date(r.settles_at).getTime() <= now)) {
      const cash = Number(r.reward_cash || 0);
      if (r.referrer_id) {
        const bal = getOrInitUserReferralBalance(r.referrer_id);
        bal.pending_balance = Math.max(0, Number((Number(bal.pending_balance || 0) - cash).toFixed(2)));
        bal.available_balance = Number((Number(bal.available_balance || 0) + cash).toFixed(2));
      }
      r.status = 'available';
      r.settled_at = new Date().toISOString();
      settledCount += 1;
    }
  }
  if (settledCount > 0) {
    recordReferralAudit(req.user, 'settle_mature_rewards', 'referral_rewards', 'batch', `Settled ${settledCount} rewards`);
    db.saveDatabase();
  }
  return res.json({
    success: true,
    message: settledCount > 0 ? `${settledCount} matured referral rewards settled.` : 'No matured pending rewards ready for settlement.',
    settled_count: settledCount,
  });
});

// =========================================================================
// ADMIN CASH WITHDRAWAL DESK (/api/admin/withdrawals/*)
// =========================================================================

function computeWithdrawalStats(list: any[]) {
  const pending = list.filter(w => w.status === 'pending');
  const processing = list.filter(w => ['approved', 'processing'].includes(w.status));
  const paid = list.filter(w => w.status === 'paid');
  const rejected = list.filter(w => ['rejected', 'failed', 'cancelled'].includes(w.status));
  return {
    pending_count: pending.length,
    pending_payout_total: pending.reduce((s, w) => s + Number(w.net_amount ?? w.gross_amount ?? 0), 0),
    processing_count: processing.length,
    paid_count: paid.length,
    paid_total: paid.reduce((s, w) => s + Number(w.net_amount ?? w.gross_amount ?? 0), 0),
    rejected_count: rejected.length,
  };
}

adminWithdrawalsRouter.get('/', requireConsole, (req: any, res) => {
  const d = ensureReferralArrays();
  const all = (d.referral_withdrawals || []).map((w: any) => {
    const u = w.user_id ? db.findUserById(w.user_id) : null;
    return {
      ...w,
      customer_name: w.customer_name || u?.full_name || 'Customer',
      customer_email: w.customer_email || u?.email || '',
      customer_phone: w.customer_phone || u?.phone_number || '',
      kyc_level: Number(w.kyc_level ?? u?.kyc_level ?? 0),
    };
  });

  const statusFilter = String(req.query?.status || '').trim().toLowerCase();
  const q = String(req.query?.search || '').trim().toLowerCase();
  const filtered = all.filter((w: any) => {
    if (statusFilter && statusFilter !== 'all' && String(w.status || '').toLowerCase() !== statusFilter) return false;
    if (q) {
      const hay = `${w.withdrawal_number || ''} ${w.customer_name || ''} ${w.customer_email || ''} ${w.bank_name || ''} ${w.account_number || ''} ${w.payment_reference || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return res.json({
    success: true,
    withdrawals: filtered,
    stats: computeWithdrawalStats(all),
  });
});

adminWithdrawalsRouter.post('/:id/action', requireConsole, (req: any, res) => {
  if (!hasAnyUserPermission(req.user, ['withdrawals', 'wallet', 'referrals', '*']) && req.user.role !== 'superadmin' && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Withdrawal administration permission required.' });
  }
  const d = ensureReferralArrays();
  const wd = (d.referral_withdrawals || []).find((w: any) => w.id === req.params.id);
  if (!wd) return res.status(404).json({ success: false, message: 'Withdrawal request not found.' });

  const action = String(req.body?.action || '').toLowerCase();
  const paymentRef = String(req.body?.payment_reference || '').trim();
  const rejectionReason = String(req.body?.rejection_reason || '').trim();
  const adminNote = String(req.body?.admin_note || '').trim();
  const now = new Date().toISOString();

  if (wd.status === 'paid' && action !== 'mark_paid') {
    return res.status(400).json({ success: false, message: 'Paid withdrawal cannot be altered.' });
  }
  if (['rejected', 'failed', 'cancelled'].includes(wd.status)) {
    return res.status(400).json({ success: false, message: `Withdrawal already ${wd.status}.` });
  }

  const bal = wd.user_id ? getOrInitUserReferralBalance(wd.user_id) : null;
  const gross = Number(wd.gross_amount || 0);

  if (action === 'approve') {
    wd.status = 'approved';
    wd.reviewed_by = req.user.full_name || req.user.email;
    wd.reviewed_at = now;
  } else if (action === 'process') {
    wd.status = 'processing';
    wd.reviewed_by = wd.reviewed_by || req.user.full_name || req.user.email;
    wd.reviewed_at = wd.reviewed_at || now;
  } else if (action === 'mark_paid') {
    if (!paymentRef) {
      return res.status(400).json({ success: false, message: 'Verified bank transfer reference is required before marking as Paid.' });
    }
    if (wd.status !== 'paid' && bal) {
      bal.reserved_for_withdrawal = Math.max(0, Number((Number(bal.reserved_for_withdrawal || 0) - gross).toFixed(2)));
      bal.total_withdrawn = Number((Number(bal.total_withdrawn || 0) + Number(wd.net_amount ?? gross)).toFixed(2));
    }
    wd.status = 'paid';
    wd.payment_reference = paymentRef;
    wd.paid_by = req.user.full_name || req.user.email;
    wd.paid_at = now;
    if (wd.user_id) {
      db.addNotification(
        wd.user_id,
        'Referral Payout Sent',
        `Your withdrawal ${wd.withdrawal_number} (₦${Number(wd.net_amount ?? gross).toLocaleString()}) has been paid (${paymentRef}).`,
        'success'
      );
    }
  } else if (action === 'reject' || action === 'fail') {
    if (!rejectionReason) {
      return res.status(400).json({ success: false, message: 'Please provide a rejection/failure reason.' });
    }
    if (!wd.balance_restored && bal) {
      bal.reserved_for_withdrawal = Math.max(0, Number((Number(bal.reserved_for_withdrawal || 0) - gross).toFixed(2)));
      bal.available_balance = Number((Number(bal.available_balance || 0) + gross).toFixed(2));
      wd.balance_restored = true;
    }
    wd.status = action === 'reject' ? 'rejected' : 'failed';
    wd.rejection_reason = rejectionReason;
    wd.reviewed_by = req.user.full_name || req.user.email;
    wd.reviewed_at = now;
    if (wd.user_id) {
      db.addNotification(
        wd.user_id,
        'Withdrawal Refunded',
        `Your withdrawal ${wd.withdrawal_number} was ${wd.status} (${rejectionReason}) and ₦${gross.toLocaleString()} has been returned to your referral balance.`,
        'warning'
      );
    }
  } else {
    return res.status(400).json({ success: false, message: `Unsupported withdrawal action "${action}".` });
  }

  if (adminNote) wd.admin_note = adminNote;
  wd.updated_at = now;
  recordReferralAudit(req.user, `withdrawal_${action}`, 'withdrawal', wd.id, `${wd.withdrawal_number} -> ${wd.status}`);
  db.saveDatabase();

  return res.json({
    success: true,
    message: `Withdrawal ${wd.withdrawal_number} updated to ${wd.status}.`,
    withdrawal: wd,
  });
});

// =========================================================================
// ADMIN GROWTH REPORT (/api/admin/reports/referral-growth)
// =========================================================================

export function handleReferralGrowthReport(req: any, res: any) {
  const session = parseToken(req.headers.authorization || (req.query?.token ? `Bearer ${req.query.token}` : ''));
  if (!session) return res.status(401).json({ success: false, message: 'Authentication required' });
  const user = db.findUserById(session.userId);
  if (!user || user.status === 'suspended' || !isConsoleRole(user.role)) {
    return res.status(403).json({ success: false, message: 'Console access required' });
  }
  return res.json({
    success: true,
    report: buildReferralGrowthReport(),
  });
}
