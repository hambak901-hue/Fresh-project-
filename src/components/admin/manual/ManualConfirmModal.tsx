import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert, X } from 'lucide-react';

export interface ConfirmModalConfig {
  title: string;
  description: string;
  confirmLabel: string;
  tone?: 'danger' | 'warning' | 'primary' | 'emerald';
  requireInput?: {
    label: string;
    placeholder?: string;
    minLength?: number;
    defaultValue?: string;
  };
  optionalCheckbox?: {
    label: string;
    defaultChecked: boolean;
  };
}

interface ManualConfirmModalProps {
  config: ConfirmModalConfig | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (data: { inputValue: string; checkboxValue: boolean }) => Promise<void> | void;
}

export function ManualConfirmModal({ config, busy = false, onCancel, onConfirm }: ManualConfirmModalProps) {
  const [inputValue, setInputValue] = useState('');
  const [checkboxValue, setCheckboxValue] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (config) {
      setInputValue(config.requireInput?.defaultValue || '');
      setCheckboxValue(config.optionalCheckbox ? config.optionalCheckbox.defaultChecked : false);
      setLocalError(null);
    }
  }, [config]);

  if (!config) return null;

  const tone = config.tone || 'warning';
  const minLen = config.requireInput?.minLength ?? 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (config.requireInput && trimmed.length < minLen) {
      setLocalError(`Please enter at least ${minLen} characters.`);
      return;
    }
    setLocalError(null);
    onConfirm({ inputValue: trimmed, checkboxValue });
  };

  const btnClasses =
    tone === 'danger'
      ? 'bg-rose-600 hover:bg-rose-500 text-white'
      : tone === 'emerald'
      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
      : tone === 'primary'
      ? 'bg-blue-700 hover:bg-blue-600 text-white'
      : 'bg-amber-600 hover:bg-amber-500 text-white';

  const iconClasses =
    tone === 'danger'
      ? 'bg-rose-500/15 text-rose-500 border-rose-500/30'
      : tone === 'emerald'
      ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
      : tone === 'primary'
      ? 'bg-blue-500/15 text-blue-500 border-blue-500/30'
      : 'bg-amber-500/15 text-amber-500 border-amber-500/30';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-confirm-title"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${iconClasses}`}>
              {tone === 'emerald' ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : tone === 'danger' ? (
                <ShieldAlert className="w-5 h-5" />
              ) : (
                <AlertTriangle className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3 id="manual-confirm-title" className="text-sm font-bold text-slate-900 dark:text-white">
                {config.title}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                {config.description}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg transition"
            aria-label="Close confirmation modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {config.requireInput && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {config.requireInput.label}
                {minLen > 0 && <span className="text-rose-500 ml-1">*</span>}
              </label>
              <textarea
                rows={3}
                value={inputValue}
                onChange={e => setInputValue(e.target.value)}
                placeholder={config.requireInput.placeholder || 'Enter details...'}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
              />
            </div>
          )}

          {config.optionalCheckbox && (
            <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={checkboxValue}
                onChange={e => setCheckboxValue(e.target.checked)}
                className="accent-blue-600 rounded"
              />
              <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                {config.optionalCheckbox.label}
              </span>
            </label>
          )}

          {localError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{localError}</p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition disabled:opacity-50 ${btnClasses}`}
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{config.confirmLabel}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
