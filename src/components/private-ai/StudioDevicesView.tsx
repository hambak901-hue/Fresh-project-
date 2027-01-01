/**
 * @file src/components/private-ai/StudioDevicesView.tsx
 * Unified device & runtime management console for HAMBAK Private AI Studio:
 * Always-On HAMBAK Server, HP Laptop, Toshiba Laptop, and Optional Android Local Device.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  HardDrive,
  Laptop,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
  Trash2,
  XCircle,
} from 'lucide-react';
import { privateAiStudioApi } from '../../lib/privateAiStudioApi';
import type {
  DeviceClass,
  DevicesOverviewResponse,
  StudioNode,
  UnifiedDevice,
} from './types';

interface StudioDevicesViewProps {
  onRefreshStudio: () => Promise<void>;
  onJumpToModels: () => void;
}

interface SlotSpec {
  deviceClass: DeviceClass;
  title: string;
  subtitle: string;
  defaultName: string;
  defaultMode: StudioNode['mode'];
  icon: React.FC<{ className?: string }>;
  isPrimary?: boolean;
}

const DEVICE_SLOTS: SlotSpec[] = [
  {
    deviceClass: 'always_on_server',
    title: 'Always-On HAMBAK Server',
    subtitle: '24/7 Ubuntu Linux VPS running llama.cpp — keeps Android & laptops working when laptops are off.',
    defaultName: 'HAMBAK Always-On Server (Ubuntu)',
    defaultMode: 'vps_cpu',
    icon: Server,
    isPrimary: true,
  },
  {
    deviceClass: 'laptop_hp',
    title: 'HP Laptop Node',
    subtitle: 'Secondary Windows CPU runtime — contributes compute only when switched on.',
    defaultName: 'HP Laptop CPU Node',
    defaultMode: 'local_runtime',
    icon: Laptop,
  },
  {
    deviceClass: 'laptop_toshiba',
    title: 'Toshiba Laptop Node',
    subtitle: 'Secondary Windows CPU runtime — contributes compute only when switched on.',
    defaultName: 'Toshiba Laptop CPU Node',
    defaultMode: 'local_runtime',
    icon: Laptop,
  },
  {
    deviceClass: 'android_local',
    title: 'Android Local AI Device',
    subtitle: 'Independent ARM64 phone running llama.cpp — works even when both laptops are switched off.',
    defaultName: 'Android Local AI (Termux)',
    defaultMode: 'local_runtime',
    icon: Smartphone,
  },
  {
    deviceClass: 'ios_local',
    title: 'iOS Local AI Device',
    subtitle: 'iPhone/iPad running Safari 18+ WebLLM today, or native SwiftUI/Metal companion (ios-ai-runtime/).',
    defaultName: 'iOS Local AI (iPhone/iPad)',
    defaultMode: 'local_runtime',
    icon: Smartphone,
  },
];

function fmtAge(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return 'Never';
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

function fmtGb(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return `${val.toFixed(1)} GB`;
}

export const StudioDevicesView: React.FC<StudioDevicesViewProps> = ({
  onRefreshStudio,
  onJumpToModels,
}) => {
  const [data, setData] = useState<DevicesOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [newTokenInfo, setNewTokenInfo] = useState<{
    name: string;
    deviceClass: DeviceClass;
    token: string;
  } | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [downloadingAndroidKit, setDownloadingAndroidKit] = useState(false);

  const handleDownloadAndroidKit = async () => {
    setDownloadingAndroidKit(true);
    setError(null);
    try {
      await privateAiStudioApi.downloadAndroidKit();
    } catch (err: any) {
      setError(err?.message || 'Failed to download Android AI Runtime Kit.');
    } finally {
      setDownloadingAndroidKit(false);
    }
  };

  const loadDevices = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    setError(null);
    try {
      const res = await privateAiStudioApi.listDevices();
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Unable to load devices and runtimes.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadDevices();
    const id = window.setInterval(() => {
      void loadDevices(false);
    }, 15000);
    return () => window.clearInterval(id);
  }, [loadDevices]);

  const handleQuickRegister = async (slot: SlotSpec) => {
    setBusySlot(slot.deviceClass);
    setError(null);
    try {
      const res = await privateAiStudioApi.registerNode({
        name: slot.defaultName,
        runtime_type: 'llama_cpp_pull',
        mode: slot.defaultMode,
        device_class: slot.deviceClass,
        is_always_on: slot.deviceClass === 'always_on_server',
        is_external_api: false,
      });
      setNewTokenInfo({
        name: res.node.name,
        deviceClass: slot.deviceClass,
        token: res.one_time_credential,
      });
      setCopiedToken(false);
      await loadDevices(false);
      await onRefreshStudio();
    } catch (err: any) {
      setError(err?.message || 'Failed to register runtime node.');
    } finally {
      setBusySlot(null);
    }
  };

  const handleRevoke = async (device: UnifiedDevice) => {
    setRevokingId(device.id);
    setError(null);
    try {
      await privateAiStudioApi.revokeNode(device.id);
      await loadDevices(false);
      await onRefreshStudio();
    } catch (err: any) {
      setError(err?.message || 'Failed to revoke runtime node.');
    } finally {
      setRevokingId(null);
    }
  };

  const copyToken = async () => {
    if (!newTokenInfo) return;
    try {
      await navigator.clipboard.writeText(newTokenInfo.token);
      setCopiedToken(true);
      window.setTimeout(() => setCopiedToken(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#131314] text-[#9AA0A6] gap-2.5">
        <Loader2 className="w-5 h-5 animate-spin text-[#E3E3E3]" />
        <span className="text-[13.5px]">Checking connected devices &amp; runtimes...</span>
      </div>
    );
  }

  const infra = data?.infrastructure;
  const devices = data?.devices || [];
  const activeDevices = devices.filter((d) => d.status !== 'revoked');
  const unassignedDevices = activeDevices.filter(
    (d) =>
      !DEVICE_SLOTS.some((s) => s.deviceClass === d.device_class) &&
      d.runtime_type !== 'mock_test'
  );
  const mockDevices = activeDevices.filter((d) => d.runtime_type === 'mock_test');

  return (
    <div className="flex-1 overflow-y-auto bg-[#131314] text-[#E3E3E3] px-4 sm:px-6 py-6 pb-24 md:pb-10">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[20px] font-semibold text-white tracking-tight">
              Devices &amp; Always-On Runtimes
            </h2>
            <p className="mt-1 text-[13px] text-[#9AA0A6] max-w-2xl">
              Manage your 24/7 HAMBAK inference server, HP laptop, Toshiba laptop, and optional Android device from one screen. Tasks automatically avoid offline laptops and never use paid external AI APIs.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onJumpToModels}
              className="h-9 px-3.5 rounded-lg bg-[#1E1F20] hover:bg-[#2A2B2E] border border-white/[0.08] text-[12.5px] text-[#E3E3E3] flex items-center gap-1.5 transition"
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Model Library</span>
            </button>
            <button
              type="button"
              onClick={() => loadDevices(true)}
              disabled={refreshing}
              className="h-9 px-3.5 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[12.5px] font-medium flex items-center gap-1.5 transition disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl bg-red-500/10 border border-red-400/25 px-4 py-3 text-[13px] text-red-200 flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Always-On Independence Status Banner */}
        {infra && (
          <div
            className={`rounded-2xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
              infra.always_on_ready
                ? 'bg-emerald-500/[0.07] border-emerald-400/25'
                : 'bg-amber-500/[0.07] border-amber-400/25'
            }`}
          >
            <div className="flex items-start gap-3 min-w-0">
              {infra.always_on_ready ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 space-y-1">
                <p className="text-[14px] font-semibold text-white">
                  {infra.always_on_ready
                    ? 'Laptop-independent inference is ACTIVE'
                    : 'Not yet laptop-independent — no always-on server online'}
                </p>
                <p className="text-[12.5px] text-[#C4C7C5] leading-relaxed">
                  {infra.recommendation}
                </p>
                <p className="text-[11.5px] text-[#9AA0A6]">
                  {infra.cpanel_control_plane}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-3 sm:flex sm:flex-col gap-2 shrink-0 text-center sm:text-right border-t sm:border-t-0 sm:border-l border-white/[0.08] pt-3 sm:pt-0 sm:pl-4">
              <div>
                <p className="text-[18px] font-semibold text-white tabular-nums">{infra.always_on_online_count}</p>
                <p className="text-[10.5px] text-[#9AA0A6] uppercase tracking-wider">Always-On</p>
              </div>
              <div>
                <p className="text-[18px] font-semibold text-white tabular-nums">{infra.laptops_online_count}</p>
                <p className="text-[10.5px] text-[#9AA0A6] uppercase tracking-wider">Laptops</p>
              </div>
              <div>
                <p className="text-[18px] font-semibold text-white tabular-nums">{infra.ready_runtimes_count}</p>
                <p className="text-[10.5px] text-[#9AA0A6] uppercase tracking-wider">Ready</p>
              </div>
            </div>
          </div>
        )}

        {/* Active Intelligent Routing Decision */}
        {data?.routing_summary && (
          <div className="rounded-xl bg-[#1E1F20] border border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="text-[#C4C7C5]">
                <strong className="text-white">Next task routing:</strong> {data.routing_summary}
              </span>
            </div>
            <span className="text-[11px] font-mono text-[#8E918F] shrink-0">
              Zero paid cloud fallback
            </span>
          </div>
        )}

        {/* One-time Token Modal Banner */}
        {newTokenInfo && (
          <div className="rounded-2xl bg-[#182234] border border-[#3B7BFA]/40 p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[13.5px] font-semibold text-white">
                  One-time node token generated for {newTokenInfo.name}
                </p>
                <p className="text-[12px] text-[#C4C7C5] mt-0.5">
                  Copy and store this token securely right now — it will not be shown again. Paste it into{' '}
                  <code className="font-mono text-white">config.json</code>{' '}
                  {newTokenInfo.deviceClass === 'always_on_server'
                    ? 'at /etc/hambak-ai/config.json on your Ubuntu VPS.'
                    : 'inside that device node folder.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewTokenInfo(null)}
                className="text-[12px] text-[#9AA0A6] hover:text-white shrink-0"
              >
                Dismiss
              </button>
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 min-w-0 truncate rounded-lg bg-[#0F131A] border border-white/[0.1] px-3 py-2 text-[12px] font-mono text-emerald-300">
                {newTokenInfo.token}
              </code>
              <button
                type="button"
                onClick={copyToken}
                className="h-9 px-3 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[12px] font-medium flex items-center gap-1.5 shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedToken ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Primary Device Slots */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {DEVICE_SLOTS.map((slot) => {
            const Icon = slot.icon;
            const matching = activeDevices.filter((d) => d.device_class === slot.deviceClass);
            return (
              <div
                key={slot.deviceClass}
                className={`rounded-2xl bg-[#1E1F20] border p-4 sm:p-5 flex flex-col gap-4 ${
                  slot.isPrimary ? 'border-white/[0.16]' : 'border-white/[0.08]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#2A2B2E] border border-white/[0.08] flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4 text-[#E3E3E3]" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-[14.5px] font-semibold text-white">{slot.title}</h3>
                        {slot.isPrimary && (
                          <span className="text-[10.5px] font-mono uppercase tracking-wider text-emerald-300">
                            Primary
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] text-[#9AA0A6] mt-0.5 leading-snug">{slot.subtitle}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleQuickRegister(slot)}
                    disabled={busySlot === slot.deviceClass}
                    className="h-8 px-2.5 rounded-lg bg-[#2A2B2E] hover:bg-[#35373A] border border-white/[0.08] text-[11.5px] text-[#E3E3E3] shrink-0 disabled:opacity-50"
                  >
                    {busySlot === slot.deviceClass ? 'Creating...' : matching.length > 0 ? '+ Add another' : 'Register'}
                  </button>
                </div>

                {matching.length === 0 ? (
                  <div className="rounded-xl bg-[#131314] border border-dashed border-white/[0.1] px-3.5 py-4 text-[12px] text-[#8E918F]">
                    No device registered in this slot yet. Click <strong className="text-[#C4C7C5]">Register</strong> to generate a dedicated outbound node token.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {matching.map((dev) => (
                      <DeviceCardRow
                        key={dev.id}
                        device={dev}
                        onRevoke={handleRevoke}
                        revoking={revokingId === dev.id}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Other / Unassigned Laptops & Test Nodes */}
        {(unassignedDevices.length > 0 || mockDevices.length > 0) && (
          <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] p-4 sm:p-5 space-y-3">
            <h3 className="text-[14px] font-semibold text-white">
              Other Registered Runtimes
            </h3>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {[...unassignedDevices, ...mockDevices].map((dev) => (
                <DeviceCardRow
                  key={dev.id}
                  device={dev}
                  onRevoke={handleRevoke}
                  revoking={revokingId === dev.id}
                />
              ))}
            </div>
          </div>
        )}

        {/* Recent Inference Jobs */}
        <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#C4C7C5]" />
              <h3 className="text-[14.5px] font-semibold text-white">Recent Inference Tasks</h3>
            </div>
            <span className="text-[11px] font-mono text-[#8E918F]">
              Last {(data?.recent_jobs || []).length} tasks
            </span>
          </div>
          {!data?.recent_jobs?.length ? (
            <p className="text-[12.5px] text-[#8E918F] py-2">No inference tasks recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12px] border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[#8E918F] text-[11px] uppercase tracking-wider">
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">Source</th>
                    <th className="py-2 pr-3 font-medium">Model</th>
                    <th className="py-2 pr-3 font-medium">Tokens / Speed</th>
                    <th className="py-2 font-medium">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {data.recent_jobs.map((job) => (
                    <tr key={job.id} className="text-[#C4C7C5]">
                      <td className="py-2.5 pr-3 font-mono text-[11px]">
                        <span
                          className={
                            job.status === 'completed'
                              ? 'text-emerald-300'
                              : job.status === 'failed' || job.status === 'expired'
                              ? 'text-red-300'
                              : 'text-amber-200'
                          }
                        >
                          {job.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">{job.request_source}</td>
                      <td className="py-2.5 pr-3 font-mono text-[11.5px] truncate max-w-[180px]">
                        {job.model_name || '—'}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums font-mono text-[11.5px]">
                        {job.total_tokens || job.completion_tokens || 0} tok
                        {job.tokens_per_sec ? ` · ${job.tokens_per_sec}/s` : ''}
                      </td>
                      <td className="py-2.5 tabular-nums font-mono text-[11.5px]">
                        {job.latency_ms ? `${job.latency_ms} ms` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Always-On VPS Options & Android Assessment */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {infra && infra.cost_tiers.length > 0 && (
            <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#C4C7C5]" />
                <h3 className="text-[14.5px] font-semibold text-white">
                  Always-On Server Options (Ubuntu VPS)
                </h3>
              </div>
              <p className="text-[12px] text-[#9AA0A6]">
                No VPS is provisioned automatically. Choose a tier when ready and run{' '}
                <code className="font-mono text-[#E3E3E3]">tools/hambak-always-on-server/install_ubuntu_llama.sh</code>.
              </p>
              <div className="space-y-2.5">
                {infra.cost_tiers.map((tier) => (
                  <div
                    key={tier.tier}
                    className="rounded-xl bg-[#131314] border border-white/[0.06] p-3 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <p className="text-[12.5px] font-medium text-white">{tier.tier}</p>
                      <span className="text-[11.5px] font-mono text-emerald-300">{tier.est_monthly_usd}</span>
                    </div>
                    <p className="text-[11.5px] text-[#9AA0A6]">{tier.specs}</p>
                    <p className="text-[11px] text-[#7D8287]">Models: {tier.models}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data?.android_runtime_assessment && (
            <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[#C4C7C5]" />
                  <h3 className="text-[14.5px] font-semibold text-white">
                    Android On-Device AI Runtime
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href="/downloads/hambak-android-ai-runtime-complete-v1.2.0-arm64.tar.gz"
                    download="hambak-android-ai-runtime-complete-v1.2.0-arm64.tar.gz"
                    className="h-8 px-3 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[11.5px] font-medium inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Complete Runtime + Engine (76 MB)</span>
                  </a>
                  <button
                    type="button"
                    onClick={handleDownloadAndroidKit}
                    disabled={downloadingAndroidKit}
                    className="h-8 px-2.5 rounded-lg bg-[#2A2B2E] hover:bg-[#35373A] border border-white/[0.08] text-[#E3E3E3] text-[11.5px] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{downloadingAndroidKit ? 'Downloading…' : 'Kit Only (.zip)'}</span>
                  </button>
                </div>
              </div>
              <div className="rounded-xl bg-[#131314] border border-white/[0.06] p-3 space-y-1.5 text-[12px]">
                <p className="text-[#E3E3E3]">
                  <strong>Recommended mode:</strong>{' '}
                  {data.android_runtime_assessment.recommended_mobile_mode}
                </p>
                <p className="text-amber-200/90 text-[11.5px]">
                  Windows Node Kit (<code className="font-mono">setup_windows.ps1</code> / <code className="font-mono">.bat</code>) is NOT compatible with Android — use the dedicated Termux ARM64 kit above.
                </p>
                {data.android_runtime_assessment.ram_sizing_note && (
                  <p className="text-[#C4C7C5] text-[11.5px]">
                    {data.android_runtime_assessment.ram_sizing_note}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8E918F]">
                  Supported Android runtimes
                </p>
                <ul className="space-y-1.5 text-[12px] text-[#C4C7C5] list-disc pl-4">
                  {data.android_runtime_assessment.optional_local_options.map((opt) => (
                    <li key={opt} className="leading-relaxed">{opt}</li>
                  ))}
                </ul>
                <p className="text-[11.5px] text-[#8E918F] pt-1">
                  {data.android_runtime_assessment.storage_note}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Runtime Binary Catalogue & iOS Assessment */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {data?.runtime_binaries && (
            <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-[#C4C7C5]" />
                  <h3 className="text-[14.5px] font-semibold text-white">
                    Runtime Binary Catalogue (v{data.runtime_binaries.kit_version})
                  </h3>
                </div>
                <span className="text-[11px] font-mono text-[#8E918F]">
                  {data.runtime_binaries.artifacts.filter((a) => a.available).length} / {data.runtime_binaries.artifacts.length} imported
                </span>
              </div>
              <div className="space-y-2">
                {data.runtime_binaries.artifacts.map((art) => (
                  <div
                    key={art.id}
                    className="rounded-xl bg-[#131314] border border-white/[0.06] p-3 space-y-1 text-[11.5px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-mono text-white text-[11.5px]">{art.id}</span>
                      <span
                        className={`font-mono text-[10.5px] ${
                          art.available
                            ? 'text-emerald-300'
                            : art.status === 'pending_binary_import'
                            ? 'text-amber-300'
                            : 'text-red-300'
                        }`}
                      >
                        {art.available ? 'available' : art.status}
                      </span>
                    </div>
                    <p className="text-[#9AA0A6]">
                      {art.abi} · {art.required_features.join(' + ')} · v{art.version}
                      {art.size_bytes > 0 ? ` · ${(art.size_bytes / (1024 * 1024)).toFixed(1)} MB` : ''}
                      {' · '}
                      {art.inference_verified ? 'GGUF inference verified' : 'Inference not yet verified'}
                    </p>
                    {art.source_evidence && (
                      <p className="text-[10.5px] text-[#7D8287] leading-snug">{art.source_evidence}</p>
                    )}
                    {art.available && art.static_url && (
                      <a
                        href={art.static_url}
                        download={art.filename}
                        className="inline-flex items-center gap-1 text-[11px] text-[#8AB4F8] hover:text-white pt-0.5"
                      >
                        <Download className="w-3 h-3" />
                        <span>Download engine archive</span>
                      </a>
                    )}
                  </div>
                ))}
              </div>
              <div className="rounded-xl bg-[#131314] border border-white/[0.06] p-3 text-[11px] text-[#9AA0A6] leading-relaxed">
                <strong className="text-[#E3E3E3]">No compilation required:</strong>{' '}
                The universal official <code className="font-mono text-[#E3E3E3]">ggml-org/llama.cpp b13870</code> Android ARM64 archive bundles <code className="font-mono text-[#E3E3E3]">llama-server</code> plus all 7 runtime-dispatched CPU ISA backends (ARMv8.0 through ARMv9.2) with pure Android Bionic dependencies. Physical-device GGUF inference remains marked pending until tested on a phone.
              </div>
            </div>
          )}

          {data?.ios_runtime_assessment && (
            <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-[#C4C7C5]" />
                <h3 className="text-[14.5px] font-semibold text-white">
                  iOS On-Device AI Runtime
                </h3>
              </div>
              <div className="rounded-xl bg-[#131314] border border-white/[0.06] p-3 space-y-1.5 text-[12px]">
                <p className="text-[#E3E3E3]">
                  <strong>Recommended mode:</strong> {data.ios_runtime_assessment.recommended_ios_mode}
                </p>
                <p className="text-[#C4C7C5] text-[11.5px]">
                  Safari 18+ WebGPU (WebLLM):{' '}
                  <span className={data.ios_runtime_assessment.safari_webllm_available ? 'text-emerald-300' : 'text-[#9AA0A6]'}>
                    {data.ios_runtime_assessment.safari_webllm_available ? 'Available in browser' : 'Unavailable'}
                  </span>
                </p>
                <p className="text-[#9AA0A6] text-[11.5px]">
                  Native project: <code className="font-mono text-[#E3E3E3]">{data.ios_runtime_assessment.native_ios_project_path}</code>
                </p>
              </div>
              <p className="text-[11.5px] text-amber-200/90 leading-relaxed">
                {data.ios_runtime_assessment.signing_note}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const DeviceCardRow: React.FC<{
  device: UnifiedDevice;
  onRevoke: (dev: UnifiedDevice) => void;
  revoking: boolean;
}> = ({ device, onRevoke, revoking }) => {
  const online = device.freshly_online;
  const standaloneCount = device.available_models.filter((m) => !m.is_mmproj).length;

  return (
    <div className="rounded-xl bg-[#131314] border border-white/[0.08] p-3.5 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                online ? 'bg-emerald-400' : 'bg-[#6E7275]'
              }`}
            />
            <p className="text-[13px] font-medium text-white truncate">{device.name}</p>
            <span
              className={`text-[10.5px] font-mono ${
                online ? 'text-emerald-300' : 'text-[#8E918F]'
              }`}
            >
              {online ? 'online' : 'offline'}
            </span>
          </div>
          <p className="text-[11px] text-[#8E918F] mt-0.5 truncate">
            {device.runtime_version || device.runtime_type} · Last heartbeat: {fmtAge(device.heartbeat_age_sec)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onRevoke(device)}
          disabled={revoking}
          className="p-1.5 rounded-lg text-[#7D8287] hover:text-red-400 hover:bg-red-500/10 transition shrink-0 disabled:opacity-40"
          aria-label={`Revoke ${device.name}`}
          title="Revoke node credential"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
        <div className="rounded-lg bg-[#1A1B1D] px-2.5 py-1.5">
          <p className="text-[#7D8287]">RAM Free</p>
          <p className="text-[#E3E3E3] font-mono tabular-nums mt-0.5">
            {device.ram_free_gb !== null ? `${fmtGb(device.ram_free_gb)} / ${fmtGb(device.ram_total_gb)}` : '—'}
          </p>
        </div>
        <div className="rounded-lg bg-[#1A1B1D] px-2.5 py-1.5">
          <p className="text-[#7D8287]">Storage Free</p>
          <p className="text-[#E3E3E3] font-mono tabular-nums mt-0.5">
            {fmtGb(device.disk_free_gb)}
          </p>
        </div>
        <div className="rounded-lg bg-[#1A1B1D] px-2.5 py-1.5">
          <p className="text-[#7D8287]">Workload</p>
          <p className="text-[#E3E3E3] font-mono tabular-nums mt-0.5 truncate">
            {device.workload_label}
          </p>
        </div>
        <div className="rounded-lg bg-[#1A1B1D] px-2.5 py-1.5">
          <p className="text-[#7D8287]">Models</p>
          <p className="text-[#E3E3E3] font-mono tabular-nums mt-0.5">
            {device.loaded_models.length} loaded · {standaloneCount} local
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <span
          className={
            device.accepts_tasks ? 'text-emerald-300' : 'text-[#9AA0A6]'
          }
        >
          {device.accepts_tasks ? 'Accepting tasks: ' : 'Not accepting tasks: '}
          {device.accepts_tasks_reason}
        </span>
        {device.gpu_name && (
          <span className="font-mono text-[10.5px] text-[#C4C7C5]">
            GPU: {device.gpu_name}
          </span>
        )}
      </div>

      {(device.device_class === 'android_local' || device.device_class === 'ios_local') && (
        <div className="rounded-lg bg-[#1A1B1D] px-2.5 py-2 text-[11px] text-[#C4C7C5] space-y-1">
          <p className="truncate">
            <span className="text-[#7D8287]">Device:</span>{' '}
            {device.device_model || (device.device_class === 'ios_local' ? 'iOS device' : 'Android device')}
            {device.android_version ? ` · Android ${device.android_version}` : ''}
            {device.soc_model ? ` · ${device.soc_model}` : ''}
            {device.abi ? ` (${device.abi})` : ''}
          </p>
          <p className="truncate">
            <span className="text-[#7D8287]">Engine / Profile:</span>{' '}
            {device.inference_engine || (device.device_class === 'ios_local' ? 'Metal / CoreML / WebLLM' : 'llama.cpp ARM64')}
            {device.build_profile ? ` · ${device.build_profile}` : ''}
            {device.cpu_features?.length ? ` · ${device.cpu_features.join(', ')}` : ''}
            {device.last_tok_per_sec ? ` · ${device.last_tok_per_sec} tok/s` : ''}
          </p>
          <p className="truncate">
            <span className="text-[#7D8287]">Power / Thermal:</span>{' '}
            {device.battery_pct !== null && device.battery_pct !== undefined
              ? `${device.battery_pct}%${device.charging ? ' charging' : ''}`
              : 'Battery n/a'}
            {device.thermal_c !== null && device.thermal_c !== undefined ? ` · ${device.thermal_c}°C` : ''}
            {device.thermal_status ? ` (${device.thermal_status})` : ''}
            {device.swap_total_gb ? ` · ${device.swap_total_gb.toFixed(1)} GB swap ignored` : ''}
          </p>
          {device.compatibility_status && (
            <p className="truncate">
              <span className="text-[#7D8287]">Compatibility:</span>{' '}
              <span className={device.compatibility_status === 'compatible' || device.compatibility_status === 'ready' ? 'text-emerald-300' : 'text-amber-300'}>
                {device.compatibility_status}
              </span>
            </p>
          )}
          {device.paused_reason && (
            <p className="text-amber-300 truncate">
              Paused: {device.paused_reason}
            </p>
          )}
          {device.available_models.length > 0 && (
            <p className="truncate text-[#9AA0A6]">
              <span className="text-[#7D8287]">Inventory:</span>{' '}
              {device.available_models
                .slice(0, 3)
                .map((m) => `${m.filename}${m.lifecycle_state ? ` [${m.lifecycle_state}]` : ''}`)
                .join(', ')}
              {device.available_models.length > 3 ? ` +${device.available_models.length - 3} more` : ''}
            </p>
          )}
        </div>
      )}

      {device.loaded_models.length > 0 && (
        <p className="text-[11px] font-mono text-[#9AA0A6] truncate">
          Active: {device.loaded_models.join(', ')}
        </p>
      )}
    </div>
  );
};

export default StudioDevicesView;
