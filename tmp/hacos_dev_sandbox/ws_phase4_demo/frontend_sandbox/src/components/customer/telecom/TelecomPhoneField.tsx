/**
 * @file TelecomPhoneField.tsx
 * Nigerian phone input with carrier prefix detection, MNP porting override,
 * and optional server-side phone validation.
 */

import React, { useEffect, useId, useState } from 'react';
import { api } from '../../../lib/api';
import { analyzeNigerianPhone, CarrierCode } from './types';
import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';

interface TelecomPhoneFieldProps {
  label?: string;
  selectedNetwork: CarrierCode;
  value: string;
  ported: boolean;
  onChange: (val: string) => void;
  onPortedChange: (ported: boolean) => void;
  onSelectNetwork: (network: CarrierCode) => void;
  useServerValidation?: boolean;
  placeholder?: string;
  helperText?: string;
  disabled?: boolean;
}

export const TelecomPhoneField: React.FC<TelecomPhoneFieldProps> = ({
  label = 'Recipient Nigerian Phone Number',
  selectedNetwork,
  value,
  ported,
  onChange,
  onPortedChange,
  onSelectNetwork,
  useServerValidation = false,
  placeholder = '0803 123 4567 or +234 803 123 4567',
  helperText,
  disabled = false,
}) => {
  const inputId = useId();
  const analysis = analyzeNigerianPhone(value);
  const [validating, setValidating] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverResult, setServerResult] = useState<{
    valid: boolean;
    matches_network: boolean;
    detected_network: CarrierCode | null;
    message?: string;
  } | null>(null);

  useEffect(() => {
    if (!useServerValidation || value.replace(/\D+/g, '').length < 10) {
      setServerResult(null);
      setServerError(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setValidating(true);
      setServerError(null);
      try {
        const res = await api.validateTelecomPhone(selectedNetwork, value, ported);
        if (!cancelled) {
          setServerResult({
            valid: Boolean(res.valid),
            matches_network: Boolean(res.matches_network),
            detected_network: (res.detected_network as CarrierCode | null) ?? null,
            message: res.message,
          });
        }
      } catch (err: any) {
        if (!cancelled) {
          setServerResult(null);
          const status = Number(err?.statusCode);
          if (status === 401 || status === 403) {
            setServerError('Session expired — please sign in again for live number validation.');
          } else {
            setServerError('Live number validation is currently unreachable; using local prefix check.');
          }
        }
      } finally {
        if (!cancelled) setValidating(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [value, selectedNetwork, ported, useServerValidation]);

  const isValid = serverResult ? serverResult.valid : analysis.valid;
  const serverRejected = Boolean(serverResult && !serverResult.valid);
  const detectedNetwork = serverResult?.detected_network ?? analysis.detectedNetwork;
  const networkMismatch =
    isValid &&
    ((serverResult && !serverResult.matches_network) ||
      (detectedNetwork !== null && detectedNetwork !== selectedNetwork));

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
        >
          {label}
        </label>
        {analysis.valid && analysis.normalized !== value.trim() && !disabled && (
          <button
            type="button"
            onClick={() => onChange(analysis.normalized)}
            className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline font-mono tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded"
          >
            Format as {analysis.normalized}
          </button>
        )}
      </div>

      <input
        id={inputId}
        type="tel"
        inputMode="tel"
        disabled={disabled}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          if (ported) onPortedChange(false);
        }}
        placeholder={placeholder}
        className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500 focus:ring-2 focus:ring-blue-600/15 dark:focus:ring-emerald-500/20 text-sm font-mono text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition tabular-nums disabled:opacity-50"
        required
      />

      {helperText && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">{helperText}</p>
      )}

      {validating && (
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Validating Nigerian number...</span>
        </div>
      )}

      {value.trim().length > 0 && (!analysis.valid || serverRejected) && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {serverRejected
              ? serverResult?.message || analysis.reason || 'Number could not be validated.'
              : analysis.reason}
          </span>
        </div>
      )}

      {serverError && analysis.valid && (
        <p className="text-[11px] text-amber-700 dark:text-amber-400">{serverError}</p>
      )}

      {isValid && !networkMismatch && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-800 dark:text-emerald-300 flex items-start justify-between gap-2">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <span>
                Valid <strong className="font-mono tabular-nums">{analysis.normalized}</strong> ({selectedNetwork}
                {detectedNetwork ? ` · prefix matches ${detectedNetwork}` : ''})
              </span>
              <p className="text-[11px] opacity-80 mt-0.5">
                Prefix check confirms format only and does not guarantee live line status.
              </p>
            </div>
          </div>
        </div>
      )}

      {networkMismatch && (
        <div
          className={`p-3.5 rounded-xl border text-xs space-y-2.5 ${
            ported
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200'
              : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              {ported ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              )}
              <div>
                <p className="font-semibold">
                  {ported
                    ? `Ported line confirmed: routing ${analysis.normalized} as ${selectedNetwork}`
                    : `${analysis.normalized} has an ${detectedNetwork} prefix, while ${selectedNetwork} is selected.`}
                </p>
                <p className="text-[11px] opacity-85 mt-0.5">
                  {ported
                    ? 'Mobile Number Portability (MNP) mode enabled for this transaction.'
                    : 'If this line was ported (MNP), confirm below. Otherwise switch to the detected network.'}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {detectedNetwork && !ported && (
              <button
                type="button"
                onClick={() => {
                  onSelectNetwork(detectedNetwork);
                  onPortedChange(false);
                }}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold inline-flex items-center gap-1.5 text-xs hover:opacity-90 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Switch to {detectedNetwork}</span>
              </button>
            )}

            <label className="min-h-[38px] px-3 py-1.5 rounded-lg border border-current/25 bg-white/70 dark:bg-slate-900/60 inline-flex items-center gap-2 cursor-pointer select-none font-semibold">
              <input
                type="checkbox"
                checked={ported}
                onChange={(e) => onPortedChange(e.target.checked)}
                className="w-4 h-4 accent-emerald-600 rounded"
              />
              <span>Number was ported to {selectedNetwork} (MNP)</span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
};
