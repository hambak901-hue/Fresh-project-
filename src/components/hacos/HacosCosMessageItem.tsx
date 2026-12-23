/**
 * @file src/components/hacos/HacosCosMessageItem.tsx
 * Clean ChatGPT-style message renderer for HOCOS CEO–Chief of Staff chat.
 * Follows clean executive typography: zero-pill static metadata, single-elevation depth,
 * collapsible real processing stages & evidence drawer, action/approval confirmations,
 * attachments, links, Copy, and Retry controls.
 */

import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  HelpCircle,
  Loader2,
  Paperclip,
  RotateCcw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { HacosCosAttachment, HacosCosMessage, HacosSectionKey } from '../../types/hacos';
import { SafeExecutiveMarkdown } from './SafeExecutiveMarkdown';
import { HacosCosProcessingSteps } from './HacosCosProcessingSteps';

interface HacosCosMessageItemProps {
  msg: HacosCosMessage;
  copiedMsgId: string | null;
  downloadingAttId: string | null;
  sendingChat: boolean;
  canDecideApprovals: boolean;
  canReadAudit: boolean;
  showTechnicalDetails: boolean;
  confirmRejectNote: string;
  setConfirmRejectNote: (val: string) => void;
  formatTimestamp: (ts: string) => string;
  onCopy: (id: string, text: string) => void;
  onRetry?: () => void;
  onDownloadAttachment: (att: HacosCosAttachment) => void;
  onSendActionPrompt: (
    prompt: string,
    opts?: { confirm_approval_id?: string; confirm?: boolean; note?: string }
  ) => void;
  onNavigateSection: (sec: HacosSectionKey) => void;
}

export function HacosCosMessageItem({
  msg,
  copiedMsgId,
  downloadingAttId,
  sendingChat,
  canDecideApprovals,
  canReadAudit,
  showTechnicalDetails,
  confirmRejectNote,
  setConfirmRejectNote,
  formatTimestamp,
  onCopy,
  onRetry,
  onDownloadAttachment,
  onSendActionPrompt,
  onNavigateSection,
}: HacosCosMessageItemProps) {
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);

  const isExecutive = msg.sender_role === 'executive';
  const isRefusal = msg.routing_mode === 'policy_refusal';
  const preview = msg.action_preview;
  const hasEvidence =
    (msg.verified_facts?.length ?? 0) > 0 || (msg.missing_data_gaps?.length ?? 0) > 0;

  if (isExecutive) {
    return (
      <div className="flex flex-col items-end gap-1.5 group">
        <div
          className={`max-w-[88%] sm:max-w-[78%] rounded-3xl rounded-tr-lg px-4 py-3 text-[15px] leading-relaxed ${
            msg.send_error
              ? 'bg-red-50 dark:bg-red-500/15 text-red-900 dark:text-red-100 border border-red-200 dark:border-red-500/40'
              : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
          }`}
        >
          <p className="whitespace-pre-line break-words">{msg.message_text}</p>

          {msg.attachments && msg.attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-2.5 pt-2.5 border-t border-white/15 dark:border-slate-900/15">
              {msg.attachments.map(att => (
                <div
                  key={att.id}
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/10 dark:bg-slate-900/10 text-xs max-w-full"
                >
                  <Paperclip className="w-3.5 h-3.5 shrink-0 opacity-80" />
                  <span className="truncate max-w-[180px] sm:max-w-[240px]">{att.original_filename}</span>
                  <button
                    type="button"
                    disabled={downloadingAttId === att.id}
                    onClick={() => onDownloadAttachment(att)}
                    className="p-1 hover:opacity-75 shrink-0"
                    title={`Download ${att.original_filename}`}
                    aria-label={`Download ${att.original_filename}`}
                  >
                    {downloadingAttId === att.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}

          {msg.submitted_urls && msg.submitted_urls.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-2">
              {msg.submitted_urls.map((lnk, idx) => (
                <a
                  key={idx}
                  href={/^https?:\/\//i.test(lnk.url) ? lnk.url : '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/10 dark:bg-slate-900/10 text-xs hover:underline max-w-full"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span className="truncate max-w-[200px]">{lnk.title || lnk.domain || lnk.url}</span>
                </a>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 pr-1 text-[11px] text-slate-500 dark:text-slate-400">
          {msg.optimistic && !msg.send_error && (
            <span className="inline-flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" />
              Sending
            </span>
          )}
          {msg.send_error && (
            <>
              <span className="text-red-600 dark:text-red-400">Failed: {msg.send_error}</span>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1 font-medium text-red-600 dark:text-red-400 hover:underline min-h-[28px]"
                >
                  <RotateCcw className="w-3 h-3" />
                  Retry
                </button>
              )}
            </>
          )}
          {!msg.optimistic && msg.created_at && (
            <span className="tabular-nums">{formatTimestamp(msg.created_at)}</span>
          )}
          {!msg.optimistic && (
            <button
              type="button"
              onClick={() => onCopy(msg.id, msg.message_text)}
              aria-label="Copy message"
              className="opacity-70 hover:opacity-100 inline-flex items-center gap-1 transition min-h-[28px]"
            >
              {copiedMsgId === msg.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
            </button>
          )}
        </div>
      </div>
    );
  }

  // Assistant (Chief of Staff) message — open reading flow without heavy nested box clutter
  return (
    <div className="flex items-start gap-3 sm:gap-3.5 min-w-0">
      <div
        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
          isRefusal
            ? 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-300'
            : 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
        }`}
      >
        {isRefusal ? <ShieldAlert className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />}
      </div>

      <div className="flex-1 min-w-0 space-y-2.5">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
          <span className="font-semibold text-slate-900 dark:text-white">Chief of Staff</span>
          {msg.created_at && (
            <span className="text-slate-500 dark:text-slate-400 tabular-nums">
              {formatTimestamp(msg.created_at)}
            </span>
          )}
          {msg.model_used ? (
            <span className="text-slate-500 dark:text-slate-400">· {msg.model_used}</span>
          ) : msg.model_invocation_status === 'llm_failed_disclosed' ? (
            <span className="text-amber-700 dark:text-amber-400">· AI call unavailable (verified records)</span>
          ) : msg.model_invocation_status === 'unavailable_disclosed' ? (
            <span className="text-slate-500 dark:text-slate-400">· Verified live records</span>
          ) : null}
          {msg.response_language && msg.response_language !== 'en' && (
            <span className="text-slate-500 dark:text-slate-400">· {msg.response_language.toUpperCase()}</span>
          )}
        </div>

        {/* Real backend processing steps (collapsed by default after completion) */}
        {msg.processing_stages && msg.processing_stages.length > 0 && (
          <HacosCosProcessingSteps stages={msg.processing_stages} defaultOpen={false} />
        )}

        {/* Main Executive Response Body */}
        <div className={`text-[15px] leading-relaxed ${isRefusal ? 'text-red-800 dark:text-red-200' : 'text-slate-800 dark:text-slate-200'}`}>
          <SafeExecutiveMarkdown text={msg.message_text} />
        </div>

        {/* Actionable Previews (Task Created / Approval Decisions / Pending Approvals) */}
        {preview?.type === 'task_created' && (preview as any).task && (
          <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10 text-xs space-y-0.5">
            <p className="font-semibold text-emerald-900 dark:text-emerald-200">
              Task created: {(preview as any).task.title}
            </p>
            <p className="text-emerald-800/80 dark:text-emerald-300/80">
              {(preview as any).task.department_code} · {(preview as any).task.priority} · {(preview as any).task.task_code}
            </p>
          </div>
        )}

        {preview?.type === 'pending_approvals' && Array.isArray((preview as any).approvals) && (preview as any).approvals.length > 0 && (
          <div className="space-y-2 pt-1">
            {(preview as any).approvals.map((apr: any) => (
              <div
                key={apr.id}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-white truncate">
                    {apr.approval_code} — {apr.plain_summary?.proposed_action || apr.reason}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400">
                    {apr.plain_summary?.requester || apr.department_code} · {apr.plain_summary?.estimated_cost || 'No cash cost'}
                  </p>
                </div>
                {canDecideApprovals && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={sendingChat}
                      onClick={() => onSendActionPrompt(`Approve ${apr.approval_code}`)}
                      className="min-h-[38px] px-3 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-semibold hover:opacity-90"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={sendingChat}
                      onClick={() => onNavigateSection('approvals')}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Details
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {preview?.type === 'approval_decision' && (preview as any).decision?.confirmation_required && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 space-y-2.5 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-200">
              <HelpCircle className="w-4 h-4 shrink-0" />
              <span>Confirm before recording governance decision</span>
            </div>
            {(preview as any).decision.candidates?.length > 0 && canDecideApprovals && (
              <div className="space-y-2">
                {(preview as any).decision.intent === 'rejected' && (
                  <input
                    type="text"
                    value={confirmRejectNote}
                    onChange={e => setConfirmRejectNote(e.target.value)}
                    placeholder="Optional reason for declining..."
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-500/30 min-h-[40px]"
                  />
                )}
                {(preview as any).decision.candidates.map((cand: any) => (
                  <div
                    key={cand.id}
                    className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-200/70 dark:border-amber-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {cand.approval_code} · {cand.plain_summary?.proposed_action || cand.action_type}
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        {cand.plain_summary?.why_needed || cand.reason}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={sendingChat}
                        onClick={() =>
                          onSendActionPrompt(`Confirm approve ${cand.approval_code}`, {
                            confirm_approval_id: cand.id,
                            confirm: true,
                          })
                        }
                        className="min-h-[40px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                      >
                        Confirm Approve
                      </button>
                      <button
                        type="button"
                        disabled={sendingChat}
                        onClick={() =>
                          onSendActionPrompt(`Confirm decline ${cand.approval_code}`, {
                            confirm_approval_id: cand.id,
                            confirm: true,
                            note: confirmRejectNote.trim() || 'Declined after executive confirmation',
                          })
                        }
                        className="min-h-[40px] px-3 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {preview?.type === 'audit_recommendation' && (preview as any).requires_ceo_approval && canDecideApprovals && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={sendingChat}
              onClick={() => onSendActionPrompt('Create approval request')}
              className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold hover:opacity-90"
            >
              Create Approval Request
            </button>
            <button
              type="button"
              onClick={() => onNavigateSection('approvals')}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Open Approvals Queue
            </button>
          </div>
        )}

        {/* Quiet Action Footer: Copy + Evidence Drawer + Technical Trace */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs text-slate-500 dark:text-slate-400">
          <button
            type="button"
            onClick={() => onCopy(msg.id, msg.message_text)}
            className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition min-h-[36px]"
          >
            {copiedMsgId === msg.id ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>

          {hasEvidence && (
            <button
              type="button"
              onClick={() => setEvidenceOpen(v => !v)}
              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition min-h-[36px]"
            >
              {evidenceOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              <span>
                Evidence ({(msg.verified_facts?.length || 0) + (msg.missing_data_gaps?.length || 0)})
              </span>
            </button>
          )}

          {showTechnicalDetails && canReadAudit && (msg.tool_trace?.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => setTraceOpen(v => !v)}
              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition min-h-[36px]"
            >
              {traceOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              <span>Tool Trace ({msg.tool_trace.length})</span>
            </button>
          )}
        </div>

        {evidenceOpen && hasEvidence && (
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 space-y-2.5 text-xs">
            {msg.verified_facts?.length > 0 && (
              <div className="space-y-1">
                <p className="font-semibold text-emerald-800 dark:text-emerald-300">Verified Findings</p>
                <ul className="list-disc pl-4 space-y-0.5 text-slate-700 dark:text-slate-300">
                  {msg.verified_facts.map((f, idx) => (
                    <li key={idx} className="break-words">{f}</li>
                  ))}
                </ul>
              </div>
            )}
            {msg.missing_data_gaps?.length > 0 && (
              <div className="space-y-1">
                <p className="font-semibold text-amber-800 dark:text-amber-300">Missing Evidence &amp; Blockers</p>
                <ul className="list-disc pl-4 space-y-0.5 text-slate-700 dark:text-slate-300">
                  {msg.missing_data_gaps.map((g, idx) => (
                    <li key={idx} className="break-words">{g}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {traceOpen && showTechnicalDetails && canReadAudit && msg.tool_trace?.length > 0 && (
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 space-y-1 text-[11px] font-mono text-slate-600 dark:text-slate-400 break-words">
            {msg.tool_trace.map((tt, idx) => (
              <div key={idx}>
                {tt.tool} [{tt.status}] ({tt.scope}): {tt.summary}
              </div>
            ))}
            {msg.citations?.length > 0 && (
              <div className="pt-1.5 mt-1.5 border-t border-slate-200 dark:border-slate-800 text-[10px]">
                Sources: {msg.citations.map(c => `${c.type}:${c.ref}`).join(', ')}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
