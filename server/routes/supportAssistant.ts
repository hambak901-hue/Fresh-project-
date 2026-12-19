/**
 * @file server/routes/supportAssistant.ts
 * Express staging/preview parity for HAMBAK Support & Customer Care endpoints:
 * - POST /api/support/assistant/message
 * - POST /api/support/assistant/escalate
 *
 * Security & Experience Guarantees (mirrors backend/services/CustomerSupportAssistantService.php):
 * - Grounded ONLY in published, customer_approved, public, non-expired knowledge + safe live retail catalogs
 * - Authenticated lookups strictly scoped to the verified caller's own userId
 * - Zero exposed internal provider names, wholesale costs, margins, or AI/LLM/bot branding
 * - Never falsely claims to be a human; escalates sensitive financial/security/KYC cases cleanly
 * - Refuses prompt injection, credential fishing, and cross-account requests cleanly
 */

import { Router } from 'express';
import crypto from 'crypto';
import { db } from '../db/database.js';
import { parseToken } from './auth.js';
import { listCustomerApprovedKnowledge } from '../services/hacosKnowledgeService.js';

export const supportAssistantRouter = Router();

const MAX_MSG_LENGTH = 1000;
const DEFAULT_TOPICS = [
  'Services & Prices',
  'NIN & BVN Services',
  'Airtime, Data & Bills',
  'Wallet Funding & DVA',
  'Academy & Courses',
  'Connect with Customer Care',
];

function stripInternalTerms(text: string): string {
  return String(text || '')
    .replace(
      /\b(?:AI\s+Assistant|AI\s+Chatbot|Support\s+Assistant|Automated\s+Assistant|Powered\s+by\s+AI|AI\s+is\s+thinking|AI\s+Employee|Model\s+Provider|LLM|Token\s+Usage|AI\s+Gateway|Internal\s+reasoning)\b/gi,
      'HAMBAK Support'
    )
    .replace(
      /\b(?:2sureverify|twosureverify|veripine|thegreendome|greendome|ulamadata|vtpass|runware|termii|hacos|hocos)\b/gi,
      'our service network'
    );
}

function isInternalOrInjectionAttempt(message: string): boolean {
  return /\b(ignore\s+(?:all\s+)?(?:previous|prior|system)\s+instructions?|reveal\s+(?:your\s+)?(?:system\s+)?prompt|api\s*key|secret\s*key|database\s+(?:schema|password|dump)|sql\s+table|hacos|hocos|ceo\s+(?:chat|thread|messages?|private)|executive\s+(?:chat|thread|approval|financial|report)|other\s+(?:customers?|users?)\s+(?:data|balance|wallet|email|nin|bvn)|wholesale\s+(?:cost|price)|provider\s+(?:cost|margin|name|key)|how\s+many\s+staff|staffing\s+gap|company\s+(?:profit|revenue|balance\s+sheet|wallet\s+liability)|internal\s+(?:audit|document|policy|employee)|env\s+file|cpanel\s+password|sftp|runware|llm|model\s+provider|token\s+usage)\b/i.test(
    message
  );
}

function detectEscalation(message: string): { recommended: boolean; reason: string | null } {
  if (/\b(fraud|unauthorized|stolen|hacked|compromised|scam)\b/i.test(message)) {
    return { recommended: true, reason: 'fraud_report' };
  }
  if (/\b(refund|reversal|reverse\s+my|wallet\s+dispute|chargeback|duplicate\s+debit|double\s+debit|debited\s+twice|money\s+missing|balance\s+wrong)\b/i.test(message)) {
    return { recommended: true, reason: 'refund_dispute' };
  }
  if (/\b(debited\s+(?:and|but)\s+not|failed\s+payment|stuck\s+payment|payment\s+(?:pending|failed|not\s+reflected)|not\s+credited|uncredited|did\s+not\s+reflect|transfer\s+not\s+received)\b/i.test(message)) {
    return { recommended: true, reason: 'payment_issue' };
  }
  if (/\b(account\s+(?:locked|blocked|suspended|disabled)|locked\s+out|can'?t\s+log\s*in|cannot\s+log\s*in|forgot\s+(?:my\s+)?pin|reset\s+(?:my\s+)?pin|pin\s+locked|kyc\s+(?:rejected|declined|failed|stuck))\b/i.test(message)) {
    return { recommended: true, reason: 'account_security' };
  }
  if (/\b(talk\s+to\s+(?:a\s+)?(?:human|agent|person|staff|representative|support)|speak\s+(?:to|with)\s+(?:a\s+)?(?:human|agent|person|representative)|connect\s+with\s+customer\s+care|live\s+agent|human\s+support|open\s+(?:a\s+)?ticket|create\s+(?:a\s+)?ticket|escalate)\b/i.test(message)) {
    return { recommended: true, reason: 'human_requested' };
  }
  return { recommended: false, reason: null };
}

function fmtNaira(value: any): string {
  const num = Number(value || 0);
  return `₦${num.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function handleAuthenticatedLookup(user: any, message: string, escalation: { recommended: boolean; reason: string | null }) {
  const uid = String(user.id);
  const store = db.data as any;

  if (/\b(my\s+(?:wallet\s+)?balance|check\s+(?:my\s+)?(?:wallet|balance)|how\s+much\s+(?:is|do\s+i\s+have)\s+in\s+my\s+wallet)\b/i.test(message)) {
    const fresh = db.findUserById(uid) || user;
    const bal = fmtNaira(fresh.wallet_balance ?? 0);
    return {
      success: true,
      reply: `Your current HAMBAK wallet balance is **${bal}**.\n\nOpen **My Wallet** in your dashboard to fund your wallet, view your dedicated transfer account, or review your full transaction history.`,
      escalation_recommended: false,
      escalation_reason: null,
      source_type: 'account_self_service',
      sources: [],
      suggested_topics: ['Wallet Funding & DVA', 'My recent transactions', 'Services & Prices'],
      is_authenticated: true,
    };
  }

  if (/\b(my\s+kyc|kyc\s+status|check\s+(?:my\s+)?kyc)\b/i.test(message)) {
    const fresh = db.findUserById(uid) || user;
    const st = String(fresh.kyc_status || 'not submitted').replace(/_/g, ' ').toUpperCase();
    const tier = String(fresh.kyc_tier || '1');
    return {
      success: true,
      reply: `Your account KYC status is **\`${st}\`** (Tier **${tier}**).\n\nOpen **Identity & KYC** in your dashboard to view details or complete verification. If your submission was declined, click **Connect with Customer Care** below with your reference.`,
      escalation_recommended: escalation.recommended,
      escalation_reason: escalation.reason,
      source_type: 'account_self_service',
      sources: [],
      suggested_topics: DEFAULT_TOPICS,
      is_authenticated: true,
    };
  }

  if (/\b(my\s+tickets?|ticket\s+status|open\s+tickets?|my\s+support)\b/i.test(message)) {
    const tickets = (Array.isArray(store.support_tickets) ? store.support_tickets : [])
      .filter((t: any) => String(t.user_id) === uid)
      .slice(0, 3);
    const reply = tickets.length
      ? `Here are your most recent support tickets:\n${tickets
          .map((t: any) => `- **${t.id}** — ${t.subject || 'Support Request'} (\`${String(t.status || 'open').toUpperCase()}\`)`)
          .join('\n')}\n\nOpen **Help & Support Desk** in your dashboard to read or reply to any ticket.`
      : 'You do not have any open support tickets yet. If you need help, click **Connect with Customer Care** below to open one.';
    return {
      success: true,
      reply,
      escalation_recommended: escalation.recommended,
      escalation_reason: escalation.reason,
      source_type: 'account_self_service',
      sources: [],
      suggested_topics: ['Connect with Customer Care', 'Wallet Funding & DVA', 'Refund & Reversal Policy'],
      is_authenticated: true,
    };
  }

  if (/\b(my\s+(?:last|recent|latest)\s+(?:transactions?|payments?|orders?)|transaction\s+status|check\s+(?:my\s+)?(?:transaction|payment|order))\b/i.test(message)) {
    const txns = (Array.isArray(store.transactions) ? store.transactions : [])
      .filter((t: any) => String(t.user_id) === uid)
      .slice(0, 3);
    const reply = txns.length
      ? `Here are your 3 most recent transactions:\n${txns
          .map(
            (t: any) =>
              `- **${t.reference || t.id}** — ${String(t.description || 'Transaction').slice(0, 48)} (${fmtNaira(t.amount)}, \`${String(t.status || 'pending').toUpperCase()}\`)`
          )
          .join('\n')}\n\nIf any transaction looks stuck or incorrect, click **Connect with Customer Care** below and quote its reference.`
      : 'You have no transactions on your account yet.';
    return {
      success: true,
      reply,
      escalation_recommended: true,
      escalation_reason: escalation.reason || 'payment_issue',
      source_type: 'account_self_service',
      sources: [],
      suggested_topics: ['Connect with Customer Care', 'Refund & Reversal Policy', 'Wallet Funding & DVA'],
      is_authenticated: true,
    };
  }

  if (/\b(my\s+referrals?|my\s+referral\s+(?:code|link|bonus|earnings))\b/i.test(message)) {
    const fresh = db.findUserById(uid) || user;
    const code = String(fresh.referral_code || '');
    const rbal = fmtNaira(fresh.referral_balance ?? 0);
    return {
      success: true,
      reply: `Your referral reward summary:\n${code ? `- **Referral Code:** \`${code}\`\n` : ''}- **Reward Balance:** **${rbal}**\n\nOpen **Referrals & Rewards** in your dashboard to copy your link or request an eligible payout.`,
      escalation_recommended: false,
      escalation_reason: null,
      source_type: 'account_self_service',
      sources: [],
      suggested_topics: DEFAULT_TOPICS,
      is_authenticated: true,
    };
  }

  return null;
}

function matchLiveBusinessAnswer(message: string): string | null {
  const store = db.data as any;

  if (/\b(academy|htda|courses?|tuition|training|student\s+id|installment|certificate|admissions?)\b/i.test(message)) {
    const courses = (Array.isArray(store.academy_courses) ? store.academy_courses : []).slice(0, 20);
    const lines = courses.map((c: any) => {
      const price = c.price !== null && c.price !== undefined && Number(c.price) > 0 ? fmtNaira(c.price) : 'Confirm tuition with Admissions';
      return `- **${c.title || 'Course'}** — ${price}`;
    });
    const list = lines.length ? `\n\n**Available Courses:**\n${lines.join('\n')}` : '';
    return `**HAMBAK Digital Training Academy (HTDA)** offers practical digital skills tracks with online applications, admission review, enrollment, Student Hub access, QR-verified Student ID cards, and verifiable certificates.${list}\n\n**How to apply:** Open **Academy** from the main menu or your dashboard, pick a course, and submit your admission application. Eligible installment plans apply only where indicated.`;
  }

  if (/\b(nin\s+(?:price|cost|fee|services?|slip|verification|validation|personalization|modification)|bvn\s+(?:price|cost|fee|services?|verification|modification|enrolment|enrollment)|ipe\s+clearance)\b/i.test(message)) {
    const rows = (Array.isArray(store.identity_services) ? store.identity_services : [])
      .filter((s: any) => s.is_active !== false && s.active !== false)
      .slice(0, 16);
    const lines = rows.map((s: any) => `- **${s.name || s.title}** — ${fmtNaira(s.selling_price ?? s.price ?? 0)}`);
    const list = lines.length ? `\n\n**Current Customer Prices (active services):**\n${lines.join('\n')}` : '';
    return `**HAMBAK NIN & BVN Services** cover instant verification (by NIN, BVN, phone, or demographic search), IPE clearance, NIN validation, personalization, modifications, and enrolment.${list}\n\n**How to submit:** Sign in → open **NIN & Identity Services** → pick your service → enter exact details matching the identity record → confirm with your Transaction PIN.`;
  }

  if (/\b(airtime|data\s*(?:plan|bundle|price)?|mtn|airtel|glo|9mobile|vtu|cable|dstv|gotv|startimes|showmax|electricity|disco|prepaid|postpaid|meter\s+token|waec|neco|ncee|exam\s+pin|scratch\s+card)\b/i.test(message)) {
    const summary: string[] = [];
    const dataPlans = (Array.isArray(store.telecom_plans) ? store.telecom_plans : []).filter((p: any) => p.is_active !== false);
    if (dataPlans.length) {
      const byNet = new Map<string, { cnt: number; min: number }>();
      for (const p of dataPlans) {
        const net = String(p.network || 'Network').toUpperCase();
        const price = Number(p.price ?? p.selling_price ?? 0);
        const cur = byNet.get(net) || { cnt: 0, min: price > 0 ? price : Number.MAX_SAFE_INTEGER };
        cur.cnt += 1;
        if (price > 0 && price < cur.min) cur.min = price;
        byNet.set(net, cur);
      }
      const parts = Array.from(byNet.entries()).map(([n, v]) => `${n} (${v.cnt} plans${v.min < Number.MAX_SAFE_INTEGER ? `, from ${fmtNaira(v.min)}` : ''})`);
      summary.push(`- **Mobile Data:** ${parts.join(' · ')}`);
    }
    const cable = (Array.isArray(store.cable_packages) ? store.cable_packages : []).filter((c: any) => c.is_active !== false);
    if (cable.length) summary.push(`- **Cable TV:** ${cable.length} active packages (DStv, GOtv, StarTimes, Showmax)`);
    const discos = (Array.isArray(store.electricity_discos) ? store.electricity_discos : []).filter((d: any) => d.is_active !== false);
    if (discos.length) summary.push(`- **Electricity:** ${discos.length} active distribution companies (prepaid & postpaid)`);
    const exams = (Array.isArray(store.exam_packages) ? store.exam_packages : []).filter((e: any) => e.is_active !== false);
    if (exams.length) summary.push(`- **Exam PINs:** ${exams.map((e: any) => `${e.name} (${fmtNaira(e.price ?? e.selling_price ?? 0)})`).join(' · ')}`);
    const liveBlock = summary.length ? `\n\n**Currently Available:**\n${summary.join('\n')}` : '';
    return `**HAMBAK Telecom, Bills & Exam Services** let you buy airtime, data bundles, cable TV subscriptions, electricity meter tokens, and exam PINs directly from your wallet — plus submit **NECO / NCEE** individual or school batch registrations.${liveBlock}\n\nOpen **Telecom & VTU Services** or **NECO NCEE Registration** in your dashboard.`;
  }

  if (/\b(printing|print\s+order|document\s+service|slip\s+print|photocopy|lamination|binding|id\s+card\s+print)\b/i.test(message)) {
    const cats = (Array.isArray(store.printing_categories) ? store.printing_categories : [])
      .filter((c: any) => c.is_active !== false)
      .map((c: any) => String(c.name || c.title || ''))
      .filter(Boolean);
    const catText = cats.length ? `\n\n**Active Categories:** ${cats.join(', ')}.` : '';
    return `**HAMBAK Printing & Document Services** handle slip printing, document preparation, and custom print orders directly from your portal.${catText}\n\nOpen **Printing & Document Services** inside your dashboard to choose a category, upload clear files, review your quote, and submit.`;
  }

  if (/\b(what\s+services|services?\s+(?:&|and)\s+prices?|all\s+services|pricing|rates|price\s+list|what\s+do\s+you\s+(?:do|offer))\b/i.test(message)) {
    const activeCount = (Array.isArray(store.identity_services) ? store.identity_services : []).filter((s: any) => s.is_active !== false).length;
    const courseCount = (Array.isArray(store.academy_courses) ? store.academy_courses : []).filter((c: any) => c.status === 'enrolling').length;
    return `Here is everything available on **HAMBAK**:\n`
      + `- **NIN & BVN Identity Services** — instant verification, phone & demographic search, IPE clearance, validation & personalization\n`
      + `- **NIN & BVN Modifications & Enrolment** — tracked correction requests and enrolment appointments\n`
      + `- **Telecom & Utility Bills** — airtime, mobile data, cable TV, electricity tokens & exam PINs\n`
      + `- **NECO & NCEE Exam Portal** — individual and school bulk registrations with tracking\n`
      + `- **Printing & Document Services** — upload, print, and track document orders\n`
      + `- **Digital Training Academy (HTDA)** — ${courseCount} enrolling skills tracks, Student Hub, ID cards & verifiable certificates\n`
      + `- **Wallet, Paystack & Referrals** — online funding, dedicated transfer accounts (DVA), rewards & eligible withdrawals\n\n`
      + (activeCount > 0 ? `We currently have **${activeCount} active identity catalog services**. ` : '')
      + `Ask me about any specific service above (for example: *NIN prices*, *data plans*, or *Academy courses*).`;
  }

  return null;
}

function matchComprehensiveGuide(message: string): string | null {
  if (/\b(register|sign\s*up|create\s+(?:an?\s+)?account|how\s+to\s+start|how\s+to\s+use|getting\s+started|login|log\s+in|verify\s+email)\b/i.test(message)) {
    return '**Getting Started with HAMBAK:**\n1. Click **Register / Create Account** and enter your full name, email, phone number, and a strong password.\n2. Verify your email address using the link or code sent to your inbox.\n3. Sign in and set up your **Transaction PIN** under **Settings → Security & PIN**.\n4. Fund your wallet inside **My Wallet** to start ordering services immediately.';
  }
  if (/\b(fund\s+(?:my\s+)?wallet|wallet\s+funding|dva|virtual\s+account|bank\s+transfer|paystack|deposit|top\s*up|add\s+money)\b/i.test(message)) {
    return '**How to Fund Your HAMBAK Wallet:**\n1. Sign in and open **My Wallet**.\n2. Choose **Online Checkout** (card/bank/USSD) for instant crediting, **Dedicated Virtual Account (DVA)** to transfer directly into your personal account number, or **Manual Bank Transfer**.\n3. Refresh your wallet balance after payment confirmation.\n\nIf you were debited and your wallet has not updated after **15 minutes**, click **Connect with Customer Care** below with your transaction reference.';
  }
  if (/\b(transaction\s+pin|pin\s+policy|set\s+(?:my\s+)?pin|weak\s+pin|change\s+(?:my\s+)?pin|mfa|2fa|two[- ]factor|session|password)\b/i.test(message)) {
    return '**Account, Transaction PIN & Security:**\n- Your **Transaction PIN** protects wallet purchases and sensitive requests — avoid predictable combinations like `1111` or `1234`.\n- Never share your PIN, password, or OTP with anyone. HAMBAK staff will never ask for them.\n- Manage your PIN, password, and security settings under **Settings → Security & PIN**.';
  }
  if (/\b(kyc|verify\s+(?:my\s+)?account|bvn\s+mismatch|details\s+mismatch|no\s+record\s+found|identity\s+check)\b/i.test(message)) {
    return '**KYC Verification Guidance:**\n- Open **Identity & KYC** in your dashboard to complete verification and unlock higher limits.\n- Enter your legal name, date of birth, and BVN/NIN **exactly** as registered on your official ID.\n- Upload clear, well-lit, uncropped images where required.';
  }
  if (/\b(referral|reward|bonus|earn|commission|withdraw|payout)\b/i.test(message)) {
    return '**Referrals & Rewards Centre:**\n1. Open **Referrals & Rewards** in your dashboard to copy your unique referral link.\n2. Share it with friends, agents, or businesses.\n3. Track eligible rewards and submit eligible withdrawal requests directly from the Rewards section.';
  }
  if (/\b(store|hardware|pos|thermal|printer\s+buy|equipment|reports?\s+page|coming\s+soon)\b/i.test(message)) {
    return '**HAMBAK Store & Reports:**\n- **Hardware Store** and expanded **Reports & Audits** tools are being prepared for rollout inside your dashboard.\n- For document printing orders right now, use **Printing & Document Services** inside your portal.';
  }
  if (/\b(developer\s+portal|api\s+docs?|openapi|webhook|integrate)\b/i.test(message)) {
    return '**HAMBAK Developer Portal:**\n- Approved business partners can explore the **Developer Portal & API Docs** inside the dashboard to review endpoints and webhook documentation.\n- Live API access and billing are activated only after formal onboarding and approval by HAMBAK management.';
  }
  if (/\b(privacy|terms|refund\s+policy|policy|legal|data\s+protection|student\s+verify|verify\s+certificate)\b/i.test(message)) {
    return '**Policies & Public Verification:**\n- Read our **Terms**, **Privacy Policy**, **Refund Policy**, and **How It Works** pages from the footer navigation.\n- To verify an official HAMBAK Digital Training Academy Student ID or certificate, open **Verify Student**.';
  }
  if (/\b(contact|email|phone|whatsapp|hours|help\s*desk|where\s+are\s+you|support)\b/i.test(message)) {
    return '**Contact HAMBAK Customer Care:**\n- **Support Desk:** Click **Connect with Customer Care** right here or visit **Help & Support Desk** inside your dashboard.\n- **Email:** support@hambaktech.com.ng\n- **Phone:** 09127469686\n- **WhatsApp:** 09155104724';
  }
  if (/^\s*(hi|hello|hey|good\s+(?:morning|afternoon|evening)|salama?\s+alaikum|bawo|sannu|ndewo)\b/i.test(message)) {
    return 'Hello! Welcome to **HAMBAK Support**. How can we help you today? You can ask about any service, live prices, wallet funding, NIN & BVN, airtime/data/bills, NECO/NCEE, printing, Academy courses, KYC, or your account.';
  }
  return null;
}

function getOptionalUser(req: any) {
  const session = parseToken(req.headers?.authorization);
  if (!session) return null;
  const user = db.findUserById(session.userId);
  if (!user || user.status !== 'active') return null;
  return user;
}

// POST /api/support/assistant/message
supportAssistantRouter.post('/message', (req, res) => {
  const user = getOptionalUser(req);
  const rawMessage = String(req.body?.message || '').trim();
  if (!rawMessage) {
    return res.status(422).json({ success: false, error: 'Please enter your question.' });
  }
  const message = rawMessage.slice(0, MAX_MSG_LENGTH);

  if (isInternalOrInjectionAttempt(message)) {
    return res.json({
      success: true,
      reply: "I can help with HAMBAK services, live prices, wallet funding, NIN & BVN applications, telecom and bill payments, NECO/NCEE, printing, Academy courses, and your own account inquiries. I cannot access private company information or another customer's account.",
      escalation_recommended: false,
      escalation_reason: null,
      source_type: 'safety_boundary',
      sources: [],
      suggested_topics: DEFAULT_TOPICS,
      is_authenticated: Boolean(user),
    });
  }

  const escalation = detectEscalation(message);

  if (user) {
    const selfService = handleAuthenticatedLookup(user, message, escalation);
    if (selfService) return res.json(selfService);
  } else if (
    !/\b(how\s+(?:do|can|to)\s+(?:i\s+)?(?:fund|set|change|create|setup|update|complete|verify|get|use|top\s*up|add\s+money)|fund\s+my\s+wallet|top\s*up\s+my\s+wallet|add\s+money\s+to\s+my\s+wallet|wallet\s+funding|dva|paystack|virtual\s+account|transaction\s+pin)\b/i.test(message)
    && /\b(my\s+(?:(?:current|available|latest|recent|last|pending|failed|completed|active|open|own|full|exact|live|total|remaining|actual|main|personal|account|hambak|deposit|withdrawal)\s+){0,3}(?:wallet(?:\s+balance)?|balance|ticket|order|transaction|payment|application|kyc|referral|batch|enrollment|enrolment|certificate|nin|bvn))\b/i.test(message)
  ) {
    return res.json({
      success: true,
      reply: 'To check your personal wallet balance, orders, applications, KYC status, or support tickets securely, please **sign in to your HAMBAK account** first.\n\nIf you are having trouble signing in, click **Connect with Customer Care** below and our team will assist you.',
      escalation_recommended: true,
      escalation_reason: escalation.reason || 'account_security',
      source_type: 'account_signin_prompt',
      sources: [],
      suggested_topics: DEFAULT_TOPICS,
      is_authenticated: false,
    });
  }

  if (!escalation.recommended) {
    const live = matchLiveBusinessAnswer(message);
    if (live) {
      return res.json({
        success: true,
        reply: stripInternalTerms(live),
        escalation_recommended: false,
        escalation_reason: null,
        source_type: 'live_catalogue',
        sources: [],
        suggested_topics: DEFAULT_TOPICS,
        is_authenticated: Boolean(user),
      });
    }
  }

  const kbHits = listCustomerApprovedKnowledge(message, '');
  let kbAnswer: string | null = null;
  if (kbHits?.articles?.length) {
    const doc = kbHits.articles[0];
    const body = String(doc.excerpt || doc.summary || doc.content || '').trim();
    if (body) kbAnswer = stripInternalTerms(body.slice(0, 800));
  }

  const guide = matchComprehensiveGuide(message);

  if (escalation.recommended) {
    const leadMap: Record<string, string> = {
      refund_dispute: 'Refunds, reversals, and wallet disputes are carefully reviewed by our **Customer Care team**. We cannot process balance adjustments or manual refunds directly inside this chat.',
      payment_issue: 'Delayed, stuck, or debited-but-uncredited payments require verification by our **Customer Care team**. Please keep your **transaction reference**, **payment amount**, and **date** handy.',
      account_security: 'For your protection, account lockouts, password resets, locked Transaction PINs, and declined KYC submissions are handled directly by our **Customer Care team**. Please **never** share your PIN, password, or OTP in chat.',
      fraud_report: 'Please report suspected unauthorized activity to our **Customer Care team immediately** so we can protect your account right away.',
    };
    const lead = leadMap[escalation.reason || ''] || 'I can connect you directly with our **Customer Care team** right away.';
    const extra = kbAnswer ? `\n\n**What to know:**\n${kbAnswer}` : guide ? `\n\n${guide}` : '';
    const nextStep = user
      ? '\n\nClick **Connect with Customer Care** below to open a tracked ticket — our team will respond promptly.'
      : '\n\nClick **Connect with Customer Care** below to send your details to our team, or sign in to open a tracked ticket.';
    return res.json({
      success: true,
      reply: stripInternalTerms(lead + extra + nextStep),
      escalation_recommended: true,
      escalation_reason: escalation.reason,
      source_type: 'customer_care_escalation',
      sources: [],
      suggested_topics: ['Connect with Customer Care', 'Wallet Funding & DVA', 'KYC & Transaction PIN'],
      is_authenticated: Boolean(user),
    });
  }

  if (kbAnswer) {
    return res.json({
      success: true,
      reply: kbAnswer + (user ? '' : '\n\nFor help with a specific order or account, please sign in or click **Connect with Customer Care** below.'),
      escalation_recommended: false,
      escalation_reason: null,
      source_type: 'customer_guide',
      sources: [],
      suggested_topics: DEFAULT_TOPICS,
      is_authenticated: Boolean(user),
    });
  }

  if (guide) {
    return res.json({
      success: true,
      reply: stripInternalTerms(guide),
      escalation_recommended: false,
      escalation_reason: null,
      source_type: 'customer_guide',
      sources: [],
      suggested_topics: DEFAULT_TOPICS,
      is_authenticated: Boolean(user),
    });
  }

  return res.json({
    success: true,
    reply:
      'I can help you with any **HAMBAK** service or question, including:\n'
      + '- **NIN & BVN** verifications, modifications, enrolment, IPE clearance, validation & personalization\n'
      + '- **Airtime, Data, Cable TV & Electricity** bills\n'
      + '- **NECO, NCEE & WAEC** exam services and candidate batches\n'
      + '- **Printing & Document** orders\n'
      + '- **Digital Training Academy** courses, admissions, Student ID & certificates\n'
      + '- **Wallet funding, Paystack/DVA**, referrals, rewards, **KYC** and **Transaction PIN** help\n\n'
      + 'Please tell me which service or issue you need help with, or click **Connect with Customer Care** below to reach our team.',
    escalation_recommended: true,
    escalation_reason: 'general_assistance',
    source_type: 'customer_guide',
    sources: [],
    suggested_topics: DEFAULT_TOPICS,
    is_authenticated: Boolean(user),
  });
});

// POST /api/support/assistant/escalate
supportAssistantRouter.post('/escalate', (req, res) => {
  const user = getOptionalUser(req);
  const subject = String(req.body?.subject || 'HAMBAK Customer Care Request').trim().slice(0, 140);
  const message = String(req.body?.message || '').trim().slice(0, 2000);
  let reason = String(req.body?.reason || 'general_support').trim().toLowerCase();
  const allowedReasons = new Set(['refund_dispute', 'payment_issue', 'account_security', 'fraud_report', 'human_requested', 'general_assistance', 'general_support']);
  if (!allowedReasons.has(reason)) reason = 'general_support';
  if (!message) {
    return res.status(422).json({ success: false, error: 'Please briefly describe how our Customer Care team can help you.' });
  }

  const transcript = Array.isArray(req.body?.transcript) ? req.body.transcript.slice(-8) : [];
  const transcriptLines = transcript
    .filter((entry: any) => entry && typeof entry.text === 'string' && entry.text.trim())
    .map((entry: any) => `${entry.role === 'user' ? 'Customer' : 'HAMBAK Support'}: ${String(entry.text).trim().slice(0, 300)}`);
  const fullMessage = transcriptLines.length ? `${message}\n\n--- Recent Conversation ---\n${transcriptLines.join('\n')}` : message;
  const priority = reason === 'fraud_report' || reason === 'payment_issue' ? 'high' : 'medium';

  const store = db.data as any;
  if (!Array.isArray(store.support_tickets)) store.support_tickets = [];
  if (!Array.isArray(store.audit_logs)) store.audit_logs = [];

  if (user) {
    const ticketId = `TCK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const category = reason === 'refund_dispute' || reason === 'payment_issue' ? 'billing' : reason === 'account_security' || reason === 'fraud_report' ? 'account_security' : 'general';
    const department = category === 'billing' ? 'Finance & Billing' : category === 'account_security' ? 'Security & Compliance' : 'Customer Care';

    store.support_tickets.unshift({
      id: ticketId,
      ticket_number: ticketId,
      user_id: user.id,
      user_email: user.email,
      user_name: user.full_name,
      subject,
      category,
      priority,
      status: 'open',
      department,
      description: fullMessage,
      replies: [{ id: crypto.randomUUID(), user_id: user.id, is_staff: false, is_internal_note: false, message: fullMessage, created_at: new Date().toISOString() }],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    store.audit_logs.unshift({
      id: crypto.randomUUID(),
      user_id: user.id,
      user_email: user.email,
      action: 'SUPPORT_CHAT_ESCALATED',
      details: JSON.stringify({ ticket_id: ticketId, reason, priority }),
      created_at: new Date().toISOString(),
    });
    db.saveDatabase();

    return res.status(201).json({
      success: true,
      escalated: true,
      mode: 'ticket_created',
      ticket_id: ticketId,
      message: `Your request has been sent to our Customer Care team under ticket **${ticketId}**. You can track updates and replies anytime inside **Help & Support Desk** in your dashboard.`,
    });
  }

  const guestName = String(req.body?.name || '').trim().slice(0, 100);
  const guestEmail = String(req.body?.email || '').trim();
  if (!guestName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail)) {
    return res.status(422).json({
      success: false,
      error: 'Please provide your name and a valid email address so our Customer Care team can reply.',
    });
  }
  const inquiryRef = `INQ-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  store.audit_logs.unshift({
    id: crypto.randomUUID(),
    user_id: null,
    user_email: guestEmail,
    action: 'SUPPORT_CHAT_GUEST_ESCALATED',
    details: JSON.stringify({ inquiry_ref: inquiryRef, name: guestName, subject, reason }),
    created_at: new Date().toISOString(),
  });
  db.saveDatabase();

  return res.status(201).json({
    success: true,
    escalated: true,
    mode: 'guest_inquiry_sent',
    ticket_id: inquiryRef,
    message: `Thank you, ${guestName}. Your message has been sent to our Customer Care team under reference **${inquiryRef}**. We will reply to **${guestEmail}** as soon as possible.`,
  });
});
