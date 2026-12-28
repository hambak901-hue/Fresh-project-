/**
 * @file src/components/developer/DeveloperWebhooksAndIncidents.tsx
 * Phase 5A Developer Portal tabs for:
 * - Outbound HMAC-SHA256 Webhooks (HTTPS-only, SSRF-guarded, one-time secret display, delivery logs, safe retry)
 * - Tenant-Isolated Developer Support Incidents (submit with own request_id, track MR CRIS / CEO resolution)
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, LifeBuoy, Plus, RefreshCw, RotateCw, Webhook, X } from 'lucide-react';
import { api } from '../../lib/api';

const DEFAULT_EVENTS = [
  'transaction.completed',
  'transaction.failed',
  'transaction.refunded',
  'incident.resolved',
  'webhook.test',
];

export function DeveloperWebhooksTab() {
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [deliveries, setDeliveries] = useState<any[]>([]);
  const [validEvents, setValidEvents] = useState<string[]>(DEFAULT_EVENTS);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [secretOnce, setSecretOnce] = useState<{ secret: string; warning: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    webhook_url: '',
    description: '',
    environment: 'sandbox' as 'sandbox' | 'production',
    subscribed_events: ['transaction.completed', 'transaction.failed', 'transaction.refunded'] as string[],
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listDeveloperWebhooks();
      setWebhooks(res.webhooks || []);
      setDeliveries(res.deliveries || []);
      if (Array.isArray(res.valid_events) && res.valid_events.length > 0) {
        setValidEvents(res.valid_events);
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to load webhooks.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggleEvent = (ev: string) => {
    setForm((prev) => ({
      ...prev,
      subscribed_events: prev.subscribed_events.includes(ev)
        ? prev.subscribed_events.filter((x) => x !== ev)
        : [...prev.subscribed_events, ev],
    }));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setSecretOnce(null);
    try {
      const res = await api.createDeveloperWebhook(form);
      if (!res.success) throw new Error(res.error || 'Failed to register webhook.');
      setSecretOnce({
        secret: res.signing_secret_once,
        warning: res.one_time_secret_warning || 'Copy this signing secret now — it will not be shown again.',
      });
      setForm({ ...form, webhook_url: '', description: '' });
      setNotice({ type: 'success', text: 'Webhook endpoint registered. Copy your signing secret below now.' });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to register webhook.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRetry = async (deliveryId: string) => {
    setNotice(null);
    try {
      const res = await api.retryDeveloperWebhookDelivery(deliveryId);
      setNotice({ type: res.success ? 'success' : 'error', text: res.success ? 'Webhook retry succeeded.' : res.error || 'Retry failed.' });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Retry failed.' });
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div className={`px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${notice.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200' : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200'}`}>
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {secretOnce && (
        <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 space-y-2 text-xs">
          <div className="font-semibold text-amber-900 dark:text-amber-200">One-Time HMAC-SHA256 Signing Secret</div>
          <p className="text-amber-800 dark:text-amber-300">{secretOnce.warning}</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-amber-200 dark:border-amber-900 font-mono text-[11px] break-all">
              {secretOnce.secret}
            </code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(secretOnce.secret);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }}
              className="px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 font-medium inline-flex items-center gap-1"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="text-[11px] text-amber-800/80 dark:text-amber-300/80 font-mono">
            Header: X-Hambak-Signature: t=&#123;unix_ts&#125;,v1=hmac_sha256(t + &quot;.&quot; + raw_body, secret)
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleCreate} className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Webhook className="w-4 h-4 text-indigo-600" />
            Register HTTPS Webhook
          </div>
          <div className="space-y-3 text-xs">
            <div>
              <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Target URL (HTTPS only; private IPs blocked)</label>
              <input
                type="url"
                required
                placeholder="https://api.yourdomain.com/webhooks/hambak"
                value={form.webhook_url}
                onChange={(e) => setForm({ ...form, webhook_url: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Description</label>
                <input
                  type="text"
                  placeholder="Order callbacks"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Environment</label>
                <select
                  value={form.environment}
                  onChange={(e) => setForm({ ...form, environment: e.target.value as 'sandbox' | 'production' })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="sandbox">Sandbox</option>
                  <option value="production">Production</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-medium mb-1.5 text-slate-700 dark:text-slate-300">Subscribed Events</label>
              <div className="flex flex-wrap gap-2">
                {validEvents.map((ev) => {
                  const active = form.subscribed_events.includes(ev);
                  return (
                    <button
                      key={ev}
                      type="button"
                      onClick={() => toggleEvent(ev)}
                      className={`px-2.5 py-1 rounded-lg border font-mono text-[11px] ${active ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'}`}
                    >
                      {ev}
                    </button>
                  );
                })}
              </div>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              {busy ? 'Registering...' : 'Register Webhook'}
            </button>
          </div>
        </form>

        <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Registered Endpoints</h3>
            <button type="button" onClick={load} className="text-xs text-slate-500 hover:text-slate-900 inline-flex items-center gap-1">
              <RefreshCw className="w-3 h-3" /> Refresh
            </button>
          </div>
          {loading ? (
            <p className="text-xs text-slate-500">Loading webhooks...</p>
          ) : webhooks.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No webhook endpoints registered yet.</p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {webhooks.map((w) => (
                <div key={w.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] truncate">{w.webhook_url || w.target_url}</span>
                    <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">{w.environment}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 flex flex-wrap gap-2">
                    <span>Secret: <code>{w.signing_secret_masked || w.secret_prefix || '••••'}</code></span>
                    <span>Status: <strong>{w.status}</strong></span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Recent Delivery Attempts</h3>
        {deliveries.length === 0 ? (
          <p className="text-xs text-slate-500">No webhook deliveries recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                  <th className="py-2 pr-3">Event</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Attempts</th>
                  <th className="py-2 pr-3">Created</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2 pr-3 font-mono text-[11px]">{d.event_type}</td>
                    <td className="py-2 pr-3">{d.status} {d.sandbox_simulated ? '(sandbox)' : ''}</td>
                    <td className="py-2 pr-3 tabular-nums">{d.attempt_count}/{d.max_attempts || 5}</td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-500">{d.created_at}</td>
                    <td className="py-2 text-right">
                      {['retrying', 'failed', 'dead_letter'].includes(d.status) && (
                        <button
                          type="button"
                          onClick={() => handleRetry(d.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <RotateCw className="w-3 h-3" /> Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function DeveloperIncidentsTab() {
  const [incidents, setIncidents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [form, setForm] = useState({
    title: '',
    endpoint_key: '',
    request_id: '',
    description: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listDeveloperIncidents();
      setIncidents(res.incidents || []);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to load support incidents.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.submitDeveloperIncident(form);
      if (!res.success) throw new Error(res.error || 'Failed to submit incident.');
      setForm({ title: '', endpoint_key: '', request_id: '', description: '' });
      setNotice({ type: 'success', text: `Support incident ${res.incident?.incident_code || ''} submitted and routed to MR CRIS for sanitised trace review.` });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Submission failed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div className={`px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${notice.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200' : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200'}`}>
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleSubmit} className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <LifeBuoy className="w-4 h-4 text-indigo-600" />
            Report an API Issue
          </div>
          <div className="space-y-3 text-xs">
            <div>
              <label className="block font-medium mb-1">Summary</label>
              <input
                type="text"
                required
                placeholder="Unexpected 422 response on cable packages"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">Endpoint Key (optional)</label>
                <input
                  type="text"
                  placeholder="public.bills.cable"
                  value={form.endpoint_key}
                  onChange={(e) => setForm({ ...form, endpoint_key: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Your X-Request-Id (optional)</label>
                <input
                  type="text"
                  placeholder="preq_..."
                  value={form.request_id}
                  onChange={(e) => setForm({ ...form, request_id: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block font-medium mb-1">Description</label>
              <textarea
                rows={4}
                required
                placeholder="Describe expected vs actual response. Never paste API keys or passwords."
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              {busy ? 'Submitting...' : 'Submit Incident'}
            </button>
          </div>
        </form>

        <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Your Support Incidents</h3>
          {loading ? (
            <p className="text-xs text-slate-500">Loading your incidents...</p>
          ) : incidents.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No support incidents submitted under your account.</p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {incidents.map((inc) => (
                <div key={inc.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-slate-500">{inc.incident_code}</span>
                    <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">{inc.status.replace(/_/g, ' ')}</span>
                  </div>
                  <div className="font-medium text-slate-900 dark:text-white">{inc.title}</div>
                  {inc.resolution_summary && (
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-400">Resolution: {inc.resolution_summary}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
