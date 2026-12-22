import React from 'react';
import { Bell, X, ArrowRight } from 'lucide-react';
import { getCategoryMeta } from '../../lib/notificationSound';

export interface LiveToastNotification {
  id: string;
  title: string;
  message: string;
  category?: string;
  created_at?: string;
  action_url?: string | null;
}

interface LiveNotificationToastProps {
  items: LiveToastNotification[];
  onDismiss: (id: string) => void;
  onView: (item: LiveToastNotification) => void;
}

function formatShortTime(value?: string): string {
  if (!value) return 'Just now';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function LiveNotificationToast({
  items,
  onDismiss,
  onView,
}: LiveNotificationToastProps) {
  if (!items.length) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[4.5rem] right-4 lg:bottom-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2.5 pointer-events-none"
    >
      {items.slice(0, 3).map((item) => {
        const meta = getCategoryMeta(item.category);
        return (
          <div
            key={item.id}
            className="pointer-events-auto rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900 p-3.5 shadow-xl ring-1 ring-slate-900/5 dark:ring-white/5 transition-all"
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-100 dark:border-emerald-500/30">
                <Bell className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${meta.badgeClass}`}
                  >
                    {meta.label}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatShortTime(item.created_at)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDismiss(item.id)}
                      aria-label="Dismiss notification"
                      className="rounded p-0.5 text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-white line-clamp-1">
                  {item.title}
                </p>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                  {item.message}
                </p>
                <div className="mt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => onDismiss(item.id)}
                    className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    Dismiss
                  </button>
                  <button
                    type="button"
                    onClick={() => onView(item)}
                    className="inline-flex items-center gap-1 rounded-md bg-slate-900 dark:bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-emerald-500"
                  >
                    View
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
