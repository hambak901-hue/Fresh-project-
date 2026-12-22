import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Headphones,
  Loader2,
  MessageCircle,
  Send,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { SafeExecutiveMarkdown } from '../hacos/SafeExecutiveMarkdown';
import type { User } from '../../types';

interface SupportChatWidgetProps {
  user: User | null;
}

interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources?: string[];
  escalationRecommended?: boolean;
  escalationReason?: string | null;
  ticketId?: string;
}

const QUICK_TOPICS = [
  'Services & Prices',
  'NIN & BVN Services',
  'Airtime, Data & Bills',
  'Wallet Funding & DVA',
  'NECO & Printing',
  'Academy & Courses',
  'KYC & Transaction PIN',
  'Connect with Customer Care',
];

export function SupportChatWidget({ user }: SupportChatWidgetProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<ChatItem[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: user
        ? `Hello **${user.full_name?.split(' ')[0] || 'there'}**! Welcome to **HAMBAK Support**. Ask about any service, live prices, wallet funding, NECO/NCEE, printing, Academy courses, or check your orders, balance, and tickets.`
        : 'Welcome to **HAMBAK Support**! Ask about our services, live prices, NIN & BVN, airtime/data/bills, wallet funding, NECO/NCEE, printing, Academy courses, KYC, or PIN safety.',
      sources: [],
    },
  ]);
  const [escalateOpen, setEscalateOpen] = useState(false);
  const [escalateReason, setEscalateReason] = useState('general_support');
  const [escSubject, setEscSubject] = useState('');
  const [escMessage, setEscMessage] = useState('');
  const [escName, setEscName] = useState('');
  const [escEmail, setEscEmail] = useState('');
  const [escalating, setEscalating] = useState(false);
  const [escError, setEscError] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open, escalateOpen]);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;

    setErrorMsg(null);
    setInput('');
    const userMsg: ChatItem = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
    };
    setMessages(prev => [...prev, userMsg]);
    setSending(true);

    try {
      const res = await api.sendSupportAssistantMessage(text);
      const reply: ChatItem = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: res.reply || 'How can we help you today?',
        sources: [],
        escalationRecommended: Boolean(res.escalation_recommended),
        escalationReason: res.escalation_reason || null,
      };
      setMessages(prev => [...prev, reply]);
      if (res.escalation_reason) {
        setEscalateReason(res.escalation_reason);
      }
      if (!escSubject && res.escalation_recommended) {
        setEscSubject(text.slice(0, 80));
      }
      if (!escMessage && res.escalation_recommended) {
        setEscMessage(text);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to reach HAMBAK Support right now. Please try again shortly.');
    } finally {
      setSending(false);
    }
  };

  const openEscalationForm = (reason?: string | null) => {
    setEscError(null);
    if (reason) setEscalateReason(reason);
    const lastUserMsg = [...messages].reverse().find(m => m.role === 'user');
    if (lastUserMsg) {
      if (!escSubject) setEscSubject(lastUserMsg.text.slice(0, 80));
      if (!escMessage) setEscMessage(lastUserMsg.text);
    }
    setEscalateOpen(true);
  };

  const submitEscalation = async (e: React.FormEvent) => {
    e.preventDefault();
    setEscError(null);
    const cleanMsg = escMessage.trim();
    if (!cleanMsg) {
      setEscError('Please describe your issue so our Customer Care team can assist.');
      return;
    }
    if (!user && (!escName.trim() || !escEmail.trim())) {
      setEscError('Please enter your name and valid email address.');
      return;
    }

    setEscalating(true);
    try {
      const res = await api.escalateSupportAssistant({
        subject: escSubject.trim() || 'HAMBAK Customer Care Request',
        message: cleanMsg,
        reason: escalateReason,
        name: !user ? escName.trim() : undefined,
        email: !user ? escEmail.trim() : undefined,
        transcript: messages.slice(-6).map(m => ({ role: m.role, text: m.text })),
      });
      setEscalateOpen(false);
      setEscSubject('');
      setEscMessage('');
      setMessages(prev => [
        ...prev,
        {
          id: `t-${Date.now()}`,
          role: 'assistant',
          text: res.message || `Your request has been logged under reference **${res.ticket_id}**.`,
          ticketId: res.ticket_id,
        },
      ]);
    } catch (err: any) {
      setEscError(err?.message || 'Could not submit your request. Please email support@hambaktech.com.ng.');
    } finally {
      setEscalating(false);
    }
  };

  return (
    <div className="fixed bottom-[4.5rem] right-3 lg:bottom-5 lg:right-5 z-[60] flex flex-col items-end pointer-events-none">
      {open && (
        <div
          role="dialog"
          aria-label="HAMBAK Support"
          className="pointer-events-auto mb-3 w-[calc(100vw-2rem)] sm:w-[380px] max-w-[380px] max-h-[min(78vh,580px)] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 bg-emerald-600 text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center shrink-0">
                <Headphones className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold leading-tight truncate">HAMBAK Support</p>
                <p className="text-[11px] text-emerald-100 leading-tight truncate">
                  Customer Care &amp; Service Desk
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1.5 rounded-lg hover:bg-white/15 transition"
              aria-label="Close support chat"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-slate-50 dark:bg-slate-950">
            {messages.map(msg => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl px-3 py-2 text-xs shadow-sm ${
                    msg.role === 'user'
                      ? 'bg-emerald-600 text-white rounded-br-sm'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 rounded-bl-sm'
                  }`}
                >
                  {msg.role === 'user' ? (
                    <p className="whitespace-pre-line break-words">{msg.text}</p>
                  ) : (
                    <SafeExecutiveMarkdown text={msg.text} />
                  )}

                  {msg.ticketId && (
                    <div className="mt-2 inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Ref: {msg.ticketId}</span>
                    </div>
                  )}

                  {msg.role === 'assistant' && msg.escalationRecommended && (
                    <button
                      type="button"
                      onClick={() => openEscalationForm(msg.escalationReason)}
                      className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold transition"
                    >
                      <Headphones className="w-3.5 h-3.5" />
                      <span>Connect with Customer Care</span>
                    </button>
                  )}
                </div>
              </div>
            ))}

            {sending && (
              <div className="flex items-center gap-2 text-xs text-slate-500 px-2 py-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                <span>Looking that up for you...</span>
              </div>
            )}

            {errorMsg && (
              <p className="text-[11px] text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-lg px-2.5 py-1.5">
                {errorMsg}
              </p>
            )}

            {/* Quick topic buttons */}
            {messages.length <= 2 && !escalateOpen && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {QUICK_TOPICS.map(topic => (
                  <button
                    key={topic}
                    type="button"
                    disabled={sending}
                    onClick={() =>
                      topic === 'Connect with Customer Care'
                        ? openEscalationForm('human_requested')
                        : sendMessage(topic)
                    }
                    className="px-2.5 py-1 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-emerald-400 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition disabled:opacity-50"
                  >
                    {topic}
                  </button>
                ))}
              </div>
            )}

            {/* Escalation Form */}
            {escalateOpen && (
              <form
                onSubmit={submitEscalation}
                className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-500/30 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between">
                  <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Headphones className="w-3.5 h-3.5 text-indigo-600" />
                    <span>{user ? 'Open Support Ticket' : 'Message Customer Care'}</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setEscalateOpen(false)}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {!user && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={escName}
                      onChange={e => setEscName(e.target.value)}
                      placeholder="Your name"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs"
                    />
                    <input
                      type="email"
                      required
                      value={escEmail}
                      onChange={e => setEscEmail(e.target.value)}
                      placeholder="Your email"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs"
                    />
                  </div>
                )}

                <input
                  type="text"
                  required
                  value={escSubject}
                  onChange={e => setEscSubject(e.target.value)}
                  placeholder="Short subject (e.g., Payment reference)"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs"
                />
                <textarea
                  required
                  rows={3}
                  value={escMessage}
                  onChange={e => setEscMessage(e.target.value)}
                  placeholder="Describe your issue (do NOT include PIN, password, or OTP)"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs resize-none"
                />

                {escError && (
                  <p className="text-[11px] text-red-600 dark:text-red-400">{escError}</p>
                )}

                <button
                  type="submit"
                  disabled={escalating}
                  className="w-full py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60 transition"
                >
                  {escalating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>{user ? 'Submit Support Ticket' : 'Send to Support Team'}</span>
                </button>
              </form>
            )}

            <div ref={endRef} />
          </div>

          {/* Input Bar */}
          {!escalateOpen && (
            <form
              onSubmit={e => {
                e.preventDefault();
                sendMessage();
              }}
              className="p-2.5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0"
            >
              <input
                type="text"
                value={input}
                maxLength={500}
                onChange={e => setInput(e.target.value)}
                placeholder="Ask a question..."
                className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="p-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 shrink-0 transition"
                aria-label="Send message"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      )}

      {/* Floating Toggle Button */}
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-label={open ? 'Minimize HAMBAK Support' : 'Open HAMBAK Support'}
        className="pointer-events-auto flex items-center gap-2 p-3 sm:px-3.5 sm:py-2.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/30 border border-emerald-500/40 text-xs font-bold transition active:scale-95"
      >
        {open ? <X className="w-4 h-4" /> : <MessageCircle className="w-4 h-4" />}
        <span className={open ? 'sr-only' : 'hidden sm:inline'}>Support</span>
      </button>
    </div>
  );
}

export default SupportChatWidget;
