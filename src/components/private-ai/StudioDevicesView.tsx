/**
 * @file src/components/private-ai/StudioDevicesView.tsx
 * Unified device & runtime management console for HAMBAK Private AI Studio:
 * Always-On HAMBAK Server, HP Laptop, Toshiba Laptop, and Optional Android Local Device.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  HardDrive,
  KeyRound,
  Laptop,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
  Trash2,
  XCircle,
} from 'lucide-react';
import { copyToClipboard } from '../../lib/copyToClipboard';
import { privateAiStudioApi } from '../../lib/privateAiStudioApi';
import type {
  DeviceClass,
  DevicesOverviewResponse,
  StudioModel,
  StudioNode,
  UnifiedDevice,
} from './types';

interface StudioDevicesViewProps {
  models?: StudioModel[];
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
  models = [],
  onRefreshStudio,
  onJumpToModels,
}) => {
  const [data, setData] = useState<DevicesOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [cmdBusyKey, setCmdBusyKey] = useState<string | null>(null);
  const [cmdStatusByDevice, setCmdStatusByDevice] = useState<
    Record<string, { jobId: string; command: string; status: string; message: string; isError?: boolean }>
  >({});
  const cmdTimersRef = useRef<Record<string, number>>({});
  const [newTokenInfo, setNewTokenInfo] = useState<{
    name: string;
    nodeId: string;
    deviceClass: DeviceClass;
    token: string;
    rotated?: boolean;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyWarning, setCopyWarning] = useState<string | null>(null);
  const [downloadingAndroidKit, setDownloadingAndroidKit] = useState(false);
  const tokenBannerRef = useRef<HTMLDivElement | null>(null);

  const ANDROID_VERSION = '1.2.2';
  const ANDROID_FILENAME = 'hambak-android-ai-runtime-complete-v1.2.2-arm64.tar.gz';
  const ANDROID_SIZE_LABEL = '76.2 MB · 79,885,856 bytes';
  const ANDROID_SHA256 = '538900fa717e7bd65a87f98d39b100fb148a72fd938667cffadf05c880a9ab82';
  const ANDROID_TERMUX_CMD = `(set -euo pipefail; pkill -f '[h]ambak_android_node.py' 2>/dev/null || true; pkill -f '[l]lama-server' 2>/dev/null || true; TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT; curl -fsSL https://hambaktech.com.ng/downloads/${ANDROID_FILENAME} -o "$TMP/${ANDROID_FILENAME}" && curl -fsSL https://hambaktech.com.ng/downloads/${ANDROID_FILENAME}.sha256 -o "$TMP/${ANDROID_FILENAME}.sha256" && (cd "$TMP" && sha256sum -c ${ANDROID_FILENAME}.sha256) && tar -xzf "$TMP/${ANDROID_FILENAME}" -C "$TMP" && HAMBAK_NONINTERACTIVE=1 bash "$TMP/hambak-android-ai-runtime/install_android_termux.sh" && cd ~/hambak-ai && python3 hambak_android_node.py diag)`;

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
    return () => {
      window.clearInterval(id);
      Object.values(cmdTimersRef.current).forEach((t) => window.clearInterval(t));
      cmdTimersRef.current = {};
    };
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
        nodeId: res.node.id,
        deviceClass: slot.deviceClass,
        token: res.one_time_credential,
        rotated: false,
      });
      setCopiedKey(null);
      setCopyWarning(null);
      window.setTimeout(() => tokenBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
      await loadDevices(false);
      await onRefreshStudio();
    } catch (err: any) {
      setError(err?.message || 'Failed to register runtime node.');
    } finally {
      setBusySlot(null);
    }
  };

  const handleRotateKey = async (device: UnifiedDevice) => {
    setRotatingId(device.id);
    setError(null);
    try {
      const res = await privateAiStudioApi.rotateNodeCredential(device.id);
      setNewTokenInfo({
        name: res.node.name,
        nodeId: res.node.id,
        deviceClass: device.device_class,
        token: res.one_time_credential,
        rotated: true,
      });
      setCopiedKey(null);
      setCopyWarning(null);
      window.setTimeout(() => tokenBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
      await loadDevices(false);
      await onRefreshStudio();
    } catch (err: any) {
      setError(err?.message || 'Failed to rotate node API key.');
    } finally {
      setRotatingId(null);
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

  const handleNodeCommand = async (
    device: UnifiedDevice,
    payload: {
      command: 'load_model' | 'unload_model' | 'stop_runtime' | 'verify_model' | 'delete_model' | 'download_model';
      filename?: string;
      model_id?: string;
      confirm?: boolean;
    },
    busyKey: string
  ) => {
    setCmdBusyKey(busyKey);
    setError(null);
    setNotice(null);
    try {
      const res = await privateAiStudioApi.sendNodeCommand(device.id, payload);
      const initialMsg = res.message || `Command '${payload.command}' queued for ${device.name}.`;
      setNotice(initialMsg);
      const jobId = res.job?.id;
      if (jobId) {
        if (cmdTimersRef.current[device.id]) {
          window.clearInterval(cmdTimersRef.current[device.id]);
          delete cmdTimersRef.current[device.id];
        }
        setCmdStatusByDevice((prev) => ({
          ...prev,
          [device.id]: { jobId, command: payload.command, status: 'queued', message: initialMsg },
        }));
        const startedAt = Date.now();
        const maxWaitMs = payload.command === 'download_model' ? 15 * 60 * 1000 : 3 * 60 * 1000;
        const timer = window.setInterval(async () => {
          if (Date.now() - startedAt > maxWaitMs) {
            window.clearInterval(timer);
            delete cmdTimersRef.current[device.id];
            setCmdStatusByDevice((prev) => ({
              ...prev,
              [device.id]: {
                jobId,
                command: payload.command,
                status: 'timeout',
                message: `Stopped polling '${payload.command}' after timeout. Check Recent Inference Tasks below.`,
                isError: true,
              },
            }));
            return;
          }
          try {
            const jRes = await privateAiStudioApi.getInferenceJob(jobId);
            const job = jRes.job;
            const status = String(job.status || 'queued');
            if (['completed', 'failed', 'cancelled', 'expired'].includes(status)) {
              window.clearInterval(timer);
              delete cmdTimersRef.current[device.id];
              const isErr = status !== 'completed';
              const finalMsg =
                status === 'completed'
                  ? job.result_content || `Command '${payload.command}' completed on ${device.name}.`
                  : job.error_message || `Command '${payload.command}' ended with status '${status}'.`;
              setCmdStatusByDevice((prev) => ({
                ...prev,
                [device.id]: { jobId, command: payload.command, status, message: finalMsg, isError: isErr },
              }));
              if (isErr) setError(`${device.name}: ${finalMsg}`);
              else setNotice(`${device.name}: ${finalMsg}`);
              void loadDevices(false);
              void onRefreshStudio();
            } else {
              const streamLines = String(job.streamed_content || '')
                .trim()
                .split('\n')
                .filter(Boolean);
              const latestLine = streamLines.length > 0 ? streamLines[streamLines.length - 1] : '';
              setCmdStatusByDevice((prev) => ({
                ...prev,
                [device.id]: {
                  jobId,
                  command: payload.command,
                  status,
                  message: latestLine || `${payload.command}: ${status}…`,
                },
              }));
            }
          } catch {
            // Keep polling across brief network hiccups
          }
        }, 2000);
        cmdTimersRef.current[device.id] = timer;
      } else {
        window.setTimeout(() => {
          void loadDevices(false);
        }, 1800);
      }
    } catch (err: any) {
      setError(err?.message || `Failed to send '${payload.command}' command.`);
    } finally {
      setCmdBusyKey(null);
    }
  };

  const handleCopy = async (text: string, key: string) => {
    setCopyWarning(null);
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2200);
    } else {
      setCopyWarning('Clipboard access was blocked by this browser. Long-press or select the text and copy manually.');
    }
  };

  const buildConfigSnippet = (info: { name: string; nodeId: string; deviceClass: DeviceClass; token: string }) => {
    const serverUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://hambaktech.com.ng';
    return JSON.stringify(
      {
        server_url: serverUrl,
        node_id: info.nodeId,
        node_name: info.name,
        device_class: info.deviceClass,
        node_token: info.token,
      },
      null,
      2
    );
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

        {notice && !error && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/25 px-4 py-2.5 text-[12.5px] text-emerald-200 flex items-center justify-between gap-2">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-[11.5px] text-emerald-100 underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {copyWarning && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-4 py-2.5 text-[12.5px] text-amber-200 flex items-center justify-between gap-2">
            <span>{copyWarning}</span>
            <button
              type="button"
              onClick={() => setCopyWarning(null)}
              className="text-[11.5px] text-amber-100 underline shrink-0"
            >
              Dismiss
            </button>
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

        {/* One-time API Key / Node Token Banner */}
        {newTokenInfo && (
          <div
            ref={tokenBannerRef}
            className="rounded-2xl bg-[#182234] border border-[#3B7BFA]/45 p-4 sm:p-5 space-y-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-white flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-emerald-300 shrink-0" />
                  <span>
                    {newTokenInfo.rotated ? 'New API key rotated' : 'API key / node token generated'} for {newTokenInfo.name}
                  </span>
                </p>
                <p className="text-[12px] text-[#C4C7C5] mt-1">
                  Copy and save this key right now — it is hashed on the server and will not be shown again.{' '}
                  {newTokenInfo.deviceClass === 'android_local' ? (
                    <>
                      Run{' '}
                      <code className="font-mono text-white">python3 ~/hambak-ai/hambak_android_node.py set-token</code>{' '}
                      in Termux (hidden prompt, saves with chmod 600), then restart the node agent.
                    </>
                  ) : (
                    <>
                      Paste it into{' '}
                      <code className="font-mono text-white">config.json</code>{' '}
                      {newTokenInfo.deviceClass === 'always_on_server'
                        ? 'at /etc/hambak-ai/config.json on your Ubuntu VPS.'
                        : 'inside that device node folder.'}
                    </>
                  )}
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
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <input
                type="text"
                readOnly
                value={newTokenInfo.token}
                onFocus={(e) => e.currentTarget.select()}
                aria-label="One-time node API key"
                className="flex-1 min-w-0 rounded-lg bg-[#0F131A] border border-white/[0.12] px-3 py-2 text-[12px] font-mono text-emerald-300 select-all"
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(newTokenInfo.token, 'new_token')}
                  className="h-9 px-3.5 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[12px] font-medium inline-flex items-center gap-1.5"
                >
                  {copiedKey === 'new_token' ? <Check className="w-3.5 h-3.5 text-emerald-200" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'new_token' ? 'Copied Key' : 'Copy API Key'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy(buildConfigSnippet(newTokenInfo), 'new_config')}
                  className="h-9 px-3 rounded-lg bg-[#2A2B2E] hover:bg-[#35373A] border border-white/[0.1] text-[#E3E3E3] text-[12px] font-medium inline-flex items-center gap-1.5"
                >
                  {copiedKey === 'new_config' ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'new_config' ? 'Copied JSON' : 'Copy config.json'}</span>
                </button>
              </div>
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
                        libraryModels={models}
                        onCopy={handleCopy}
                        copiedKey={copiedKey}
                        onRotateKey={handleRotateKey}
                        rotating={rotatingId === dev.id}
                        onRevoke={handleRevoke}
                        revoking={revokingId === dev.id}
                        onCommand={handleNodeCommand}
                        cmdBusyKey={cmdBusyKey}
                        activeCmdStatus={cmdStatusByDevice[dev.id] || null}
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
                  libraryModels={models}
                  onCopy={handleCopy}
                  copiedKey={copiedKey}
                  onRotateKey={handleRotateKey}
                  rotating={rotatingId === dev.id}
                  onRevoke={handleRevoke}
                  revoking={revokingId === dev.id}
                  onCommand={handleNodeCommand}
                  cmdBusyKey={cmdBusyKey}
                  activeCmdStatus={cmdStatusByDevice[dev.id] || null}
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
                    href={`/downloads/${ANDROID_FILENAME}`}
                    download={ANDROID_FILENAME}
                    className="h-8 px-3 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[11.5px] font-medium inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Complete Runtime + Engine v{ANDROID_VERSION} (76 MB)</span>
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
                  <strong>Recommended download:</strong>{' '}
                  <code className="font-mono text-[11px] text-emerald-300">{ANDROID_FILENAME}</code>{' '}
                  <span className="text-[#9AA0A6]">({ANDROID_SIZE_LABEL})</span>
                </p>
                <p className="text-[#C4C7C5] text-[11.5px]">
                  Canonical flat layout: <code className="font-mono">bin/llama-server</code> (7,192 B ELF64 ARM64 launcher) co-located inside <code className="font-mono">bin/</code> with all 6 core engine <code className="font-mono">.so</code> libs &amp; 7 runtime-dispatched ARM64 CPU backends (292.63 MB uncompressed, official <code className="font-mono">ggml-org/llama.cpp b13870</code>, Android 9.0+ / API 28+) + 12 v{ANDROID_VERSION} kit files with remote Studio control, crash diagnostics, and secret redaction.
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <p className="text-[#9AA0A6] text-[11px] font-mono break-all min-w-0">
                    SHA-256: {ANDROID_SHA256}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleCopy(ANDROID_SHA256, 'android_sha256')}
                    className="h-7 px-2.5 rounded-md bg-[#1E1F20] hover:bg-[#2A2B2E] border border-white/[0.1] text-[#E3E3E3] text-[11px] inline-flex items-center gap-1 shrink-0"
                  >
                    {copiedKey === 'android_sha256' ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'android_sha256' ? 'Copied' : 'Copy SHA-256'}</span>
                  </button>
                </div>
                <div className="rounded-lg bg-[#0F131A] border border-white/[0.08] p-2.5 space-y-1.5 mt-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#9AA0A6]">
                      Termux install &amp; start
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(ANDROID_TERMUX_CMD, 'android_termux_cmd')}
                      className="h-6 px-2 rounded bg-[#2A2B2E] hover:bg-[#35373A] text-[#E3E3E3] text-[10.5px] inline-flex items-center gap-1 shrink-0"
                    >
                      {copiedKey === 'android_termux_cmd' ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedKey === 'android_termux_cmd' ? 'Copied' : 'Copy commands'}</span>
                    </button>
                  </div>
                  <pre className="text-[10.5px] font-mono text-emerald-300/95 overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">{ANDROID_TERMUX_CMD}</pre>
                </div>
                <p className="text-[#E3E3E3] pt-1">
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
  libraryModels: StudioModel[];
  onCopy: (text: string, key: string) => void;
  copiedKey: string | null;
  onRotateKey: (dev: UnifiedDevice) => void;
  rotating: boolean;
  onRevoke: (dev: UnifiedDevice) => void;
  revoking: boolean;
  onCommand: (
    dev: UnifiedDevice,
    payload: {
      command: 'load_model' | 'unload_model' | 'stop_runtime' | 'verify_model' | 'delete_model' | 'download_model';
      filename?: string;
      model_id?: string;
      confirm?: boolean;
    },
    busyKey: string
  ) => Promise<void>;
  cmdBusyKey: string | null;
  activeCmdStatus?: { jobId: string; command: string; status: string; message: string; isError?: boolean } | null;
}> = ({ device, libraryModels, onCopy, copiedKey, onRotateKey, rotating, onRevoke, revoking, onCommand, cmdBusyKey, activeCmdStatus }) => {
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<string | null>(null);
  const [selectedLibraryModelId, setSelectedLibraryModelId] = useState<string>('');
  const online = device.freshly_online;
  const standaloneCount = device.available_models.filter((m) => !m.is_mmproj).length;
  const idCopyKey = `node_id_${device.id}`;
  const diagCopyKey = `node_diag_${device.id}`;
  const supportsRemoteControl = device.runtime_type === 'llama_cpp_pull' && device.status !== 'revoked';
  const downloadableLibraryModels = libraryModels.filter(
    (m) =>
      m.download_ready &&
      m.is_standalone_llm !== false &&
      String(m.format || '').toLowerCase() === 'gguf'
  );
  const hasCrashDiag = Boolean(device.last_error || device.last_exit_reason || device.last_stderr_tail);
  const diagText = hasCrashDiag
    ? [
        `Device: ${device.name} (${device.id})`,
        `Runtime phase: ${device.runtime_phase || 'unknown'}`,
        `Exit code: ${device.last_exit_code ?? 'n/a'}`,
        `Reason: ${device.last_exit_reason || device.last_error || 'n/a'}`,
        device.last_stderr_tail ? `Stderr tail:\n${device.last_stderr_tail}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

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
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onRotateKey(device)}
            disabled={rotating || device.status === 'revoked'}
            className="h-7 px-2 rounded-lg bg-[#1E1F20] hover:bg-[#2A2B2E] border border-white/[0.08] text-[10.5px] text-[#E3E3E3] inline-flex items-center gap-1 transition disabled:opacity-40"
            aria-label={`Rotate API key for ${device.name}`}
            title="Generate a new one-time API key / node token"
          >
            <KeyRound className={`w-3 h-3 text-amber-300 ${rotating ? 'animate-pulse' : ''}`} />
            <span>{rotating ? 'Rotating…' : 'New Key'}</span>
          </button>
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
      </div>

      {/* API Key / Node ID & Copy Controls */}
      <div className="rounded-lg bg-[#1A1B1D] border border-white/[0.06] px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <KeyRound className="w-3 h-3 text-emerald-300 shrink-0" />
          <span className="text-[#8E918F] shrink-0">API key:</span>
          <code className="font-mono text-[#E3E3E3] truncate">
            {device.credential_hint || (device.status === 'revoked' ? 'revoked' : 'not set')}
          </code>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {device.credential_hint && (
            <span className="text-[10.5px] text-[#8E918F]">
              masked — use New Key for full token
            </span>
          )}
          <button
            type="button"
            onClick={() => onCopy(device.id, idCopyKey)}
            className="h-6 px-2 rounded bg-[#252629] hover:bg-[#313337] text-[#C4C7C5] text-[10.5px] inline-flex items-center gap-1"
            title="Copy Node ID"
          >
            {copiedKey === idCopyKey ? <Check className="w-2.5 h-2.5 text-emerald-300" /> : <Copy className="w-2.5 h-2.5" />}
            <span>{copiedKey === idCopyKey ? 'Copied ID' : 'Copy ID'}</span>
          </button>
        </div>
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
            device.auth_failure_active || device.job_claim_authenticated === false
              ? 'text-red-300 font-medium'
              : device.accepts_tasks
              ? 'text-emerald-300'
              : 'text-[#9AA0A6]'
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

      {device.device_class !== 'browser_local' && device.device_class !== 'mock_test' && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 text-[10.5px]">
          {[
            {
              label: 'Heartbeat',
              text: (device.heartbeat_online ?? online) ? 'Online' : 'Offline',
              tone: (device.heartbeat_online ?? online) ? 'text-emerald-300' : 'text-[#8E918F]',
            },
            {
              label: 'Auth',
              text:
                device.credential_authenticated === false
                  ? 'Failed (401)'
                  : (device.heartbeat_online ?? online) && device.credential_authenticated === true
                  ? 'Verified'
                  : 'Pending',
              tone:
                device.credential_authenticated === false
                  ? 'text-red-300'
                  : (device.heartbeat_online ?? online) && device.credential_authenticated === true
                  ? 'text-emerald-300'
                  : 'text-amber-300',
            },
            {
              label: 'Job Claim',
              text:
                device.job_claim_authenticated === false || device.auth_failure_active
                  ? 'Blocked (401)'
                  : (device.heartbeat_online ?? online) && device.job_claim_authenticated === true
                  ? 'OK'
                  : 'Unverified',
              tone:
                device.job_claim_authenticated === false || device.auth_failure_active
                  ? 'text-red-300'
                  : (device.heartbeat_online ?? online) && device.job_claim_authenticated === true
                  ? 'text-emerald-300'
                  : 'text-amber-300',
            },
            {
              label: 'Runtime',
              text: (device.heartbeat_online ?? online) && (device.runtime_ready ?? Boolean(device.llama_running)) ? 'Running' : 'Stopped',
              tone: (device.heartbeat_online ?? online) && (device.runtime_ready ?? Boolean(device.llama_running)) ? 'text-emerald-300' : 'text-[#8E918F]',
            },
            {
              label: 'Model',
              text: (device.heartbeat_online ?? online) && (device.model_loaded ?? false)
                ? 'Loaded'
                : !(device.heartbeat_online ?? online) && device.loaded_models.length > 0
                ? 'Stale'
                : 'None',
              tone: (device.heartbeat_online ?? online) && (device.model_loaded ?? false)
                ? 'text-emerald-300'
                : !(device.heartbeat_online ?? online) && device.loaded_models.length > 0
                ? 'text-amber-300'
                : 'text-[#8E918F]',
            },
          ].map((s) => (
            <div key={s.label} className="rounded-md bg-[#1A1B1D] border border-white/[0.05] px-2 py-1">
              <p className="text-[#7D8287] text-[9.5px] uppercase tracking-wide">{s.label}</p>
              <p className={`font-mono truncate ${s.tone}`}>{s.text}</p>
            </div>
          ))}
        </div>
      )}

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
            {device.build_profile
              ? ` · ${
                  typeof device.build_profile === 'string'
                    ? device.build_profile
                    : device.build_profile.label || device.build_profile.profile_id || device.build_profile.march_flag || 'custom'
                }`
              : ''}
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
          {(device.cpu_backends_installed?.length || device.backend_error || device.gguf_inference_verified !== undefined) && (
            <p className="truncate">
              <span className="text-[#7D8287]">Backends / Inference:</span>{' '}
              <span className={device.backends_colocated_with_exe ? 'text-emerald-300' : device.backend_error ? 'text-red-300' : 'text-[#C4C7C5]'}>
                {device.cpu_backends_installed?.length
                  ? `${device.cpu_backends_installed.length} CPU ${device.backends_colocated_with_exe ? 'co-located in bin/' : `in ${device.cpu_backends_dir || 'wrong dir'}`}`
                  : device.backend_error
                  ? 'missing/error'
                  : 'not reported'}
              </span>
              {' · '}
              <span className={device.gguf_inference_verified ? 'text-emerald-300' : 'text-amber-300'}>
                {device.gguf_inference_verified ? 'GGUF inference verified' : 'inference not yet verified'}
              </span>
            </p>
          )}
          {device.paused_reason && (
            <p className="text-amber-300 truncate">
              Paused: {device.paused_reason}
            </p>
          )}
        </div>
      )}

      {/* Runtime / Crash Diagnostics Panel */}
      {hasCrashDiag && (
        <div className="rounded-lg bg-red-500/[0.08] border border-red-400/25 p-2.5 space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-red-200">
              Runtime diagnostic{device.last_exit_code !== null && device.last_exit_code !== undefined ? ` (exit ${device.last_exit_code})` : ''}
            </span>
            <button
              type="button"
              onClick={() => onCopy(diagText, diagCopyKey)}
              className="h-6 px-2 rounded bg-[#2A2B2E] hover:bg-[#35373A] text-[#E3E3E3] text-[10.5px] inline-flex items-center gap-1 shrink-0"
            >
              {copiedKey === diagCopyKey ? <Check className="w-2.5 h-2.5 text-emerald-300" /> : <Copy className="w-2.5 h-2.5" />}
              <span>{copiedKey === diagCopyKey ? 'Copied' : 'Copy Diagnostics'}</span>
            </button>
          </div>
          <p className="text-red-100/95 break-words">{device.last_exit_reason || device.last_error}</p>
          {device.last_stderr_tail && (
            <pre className="text-[10px] font-mono text-red-200/80 bg-[#0F1114] rounded p-2 overflow-x-auto whitespace-pre-wrap max-h-28">
              {device.last_stderr_tail}
            </pre>
          )}
          {device.auto_restart_allowed === false && (
            <p className="text-[10.5px] text-amber-200/90">
              Auto-restart halted to prevent crash loops. Fix the cause above or choose another model.
            </p>
          )}
        </div>
      )}

      {/* Interactive Models on Device & Remote Controls */}
      {supportsRemoteControl && (
        <div className="rounded-lg bg-[#1A1B1D] border border-white/[0.06] p-2.5 space-y-2 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[#C4C7C5] font-medium">
              Models on device ({device.available_models.length})
              {device.runtime_phase ? (
                <span className="ml-1.5 font-mono text-[10px] text-[#8AB4F8]">
                  [{device.runtime_phase}]
                </span>
              ) : null}
            </span>
            {device.llama_running && (
              <button
                type="button"
                disabled={cmdBusyKey === `${device.id}:stop`}
                onClick={() => onCommand(device, { command: 'stop_runtime' }, `${device.id}:stop`)}
                className="h-6 px-2 rounded bg-red-500/15 hover:bg-red-500/25 border border-red-400/25 text-red-200 text-[10.5px] disabled:opacity-40"
              >
                {cmdBusyKey === `${device.id}:stop` ? 'Stopping…' : 'Stop Runtime'}
              </button>
            )}
          </div>

          {activeCmdStatus && (
            <div
              className={`rounded-md px-2.5 py-1.5 text-[10.5px] border break-words ${
                activeCmdStatus.isError
                  ? 'bg-red-500/10 border-red-400/25 text-red-200'
                  : activeCmdStatus.status === 'completed'
                  ? 'bg-emerald-500/10 border-emerald-400/25 text-emerald-200'
                  : 'bg-[#0F131A] border-white/[0.08] text-[#A8C7FA]'
              }`}
            >
              <span className="font-mono uppercase mr-1.5">[{activeCmdStatus.status}]</span>
              {activeCmdStatus.message}
            </div>
          )}

          {device.available_models.length === 0 ? (
            <p className="text-[#8E918F] text-[10.5px]">
              No .gguf models detected on this device yet. Send one from the HAMBAK Library below.
            </p>
          ) : (
            <div className="space-y-1.5">
              {device.available_models.map((m) => {
                const isLoaded =
                  m.lifecycle_state === 'loaded' ||
                  m.lifecycle_state === 'generating' ||
                  device.loaded_models.includes(m.filename);
                const stateLabel = m.lifecycle_state || (isLoaded ? 'loaded' : 'ready_to_load');
                const busyLoad = cmdBusyKey === `${device.id}:load:${m.filename}`;
                const busyUnload = cmdBusyKey === `${device.id}:unload:${m.filename}`;
                const busyVerify = cmdBusyKey === `${device.id}:verify:${m.filename}`;
                const busyDel = cmdBusyKey === `${device.id}:del:${m.filename}`;
                const confirming = confirmDeleteFile === m.filename;

                return (
                  <div
                    key={m.filename}
                    className="rounded-md bg-[#131314] border border-white/[0.06] px-2.5 py-2 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-mono text-[11px] text-white truncate max-w-[260px]" title={m.filename}>
                        {m.filename}
                      </span>
                      <span
                        className={`font-mono text-[10px] ${
                          stateLabel === 'loaded' || stateLabel === 'generating'
                            ? 'text-emerald-300'
                            : stateLabel === 'insufficient_memory'
                            ? 'text-amber-300'
                            : stateLabel === 'failed' || stateLabel === 'unsupported'
                            ? 'text-red-300'
                            : 'text-[#8AB4F8]'
                        }`}
                      >
                        {stateLabel}
                        {m.sha256_verified ? ' · sha256✓' : ''}
                        {m.inference_verified ? ' · inf✓' : ''}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-[#8E918F]">
                      {m.size_mb ? `${m.size_mb} MB` : 'Size n/a'}
                      {m.architecture ? ` · ${m.architecture}` : ''}
                      {m.quantization ? ` · ${m.quantization}` : ''}
                      {typeof m.fit?.compatibility_reason === 'string' && stateLabel !== 'loaded' && stateLabel !== 'generating'
                        ? ` · ${m.fit.compatibility_reason}`
                        : ''}
                      {m.error_message ? ` · ${m.error_message}` : ''}
                    </p>
                    {!m.is_mmproj && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {isLoaded ? (
                          <button
                            type="button"
                            disabled={busyUnload}
                            onClick={() =>
                              onCommand(device, { command: 'unload_model', filename: m.filename }, `${device.id}:unload:${m.filename}`)
                            }
                            className="h-6 px-2 rounded bg-[#2A2B2E] hover:bg-[#35373A] text-amber-200 text-[10.5px] disabled:opacity-40"
                          >
                            {busyUnload ? 'Unloading…' : 'Unload'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyLoad}
                            onClick={() =>
                              onCommand(device, { command: 'load_model', filename: m.filename }, `${device.id}:load:${m.filename}`)
                            }
                            className="h-6 px-2 rounded bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[10.5px] disabled:opacity-40"
                          >
                            {busyLoad ? 'Loading…' : 'Load'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyVerify}
                          onClick={() =>
                            onCommand(device, { command: 'verify_model', filename: m.filename }, `${device.id}:verify:${m.filename}`)
                          }
                          className="h-6 px-2 rounded bg-[#252629] hover:bg-[#313337] text-[#C4C7C5] text-[10.5px] disabled:opacity-40"
                        >
                          {busyVerify ? 'Verifying…' : 'Verify SHA-256'}
                        </button>
                        {confirming ? (
                          <>
                            <button
                              type="button"
                              disabled={busyDel}
                              onClick={async () => {
                                await onCommand(
                                  device,
                                  { command: 'delete_model', filename: m.filename, confirm: true },
                                  `${device.id}:del:${m.filename}`
                                );
                                setConfirmDeleteFile(null);
                              }}
                              className="h-6 px-2 rounded bg-red-600 hover:bg-red-500 text-white text-[10.5px] disabled:opacity-40"
                            >
                              {busyDel ? 'Deleting…' : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteFile(null)}
                              className="h-6 px-2 rounded bg-[#252629] text-[#C4C7C5] text-[10.5px]"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFile(m.filename)}
                            className="h-6 px-2 rounded bg-[#252629] hover:bg-red-500/20 text-[#9AA0A6] hover:text-red-300 text-[10.5px]"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {downloadableLibraryModels.length > 0 && (() => {
            const pickedLib = downloadableLibraryModels.find((lm) => lm.id === selectedLibraryModelId) || null;
            const pickedMb = pickedLib ? (pickedLib.actual_size_bytes || pickedLib.size_bytes || 0) / (1024 * 1024) : 0;
            const estRamMb = pickedMb > 0 ? Math.round(pickedMb * 1.12 + 300) : 0;
            const freeRamMb = device.ram_free_gb !== null && device.ram_free_gb !== undefined ? Math.round(device.ram_free_gb * 1024) : null;
            const ramWarn = Boolean(pickedLib && freeRamMb !== null && freeRamMb > 0 && estRamMb > freeRamMb);
            return (
              <div className="pt-1.5 border-t border-white/[0.06] space-y-1.5">
                <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
                  <select
                    value={selectedLibraryModelId}
                    onChange={(e) => setSelectedLibraryModelId(e.target.value)}
                    aria-label={`Select HAMBAK Library model to download to ${device.name}`}
                    className="flex-1 min-w-0 h-7 rounded-md bg-[#131314] border border-white/[0.1] px-2 text-[11px] text-[#E3E3E3]"
                  >
                    <option value="">Send model from HAMBAK Library…</option>
                    {downloadableLibraryModels.map((lm) => (
                      <option key={lm.id} value={lm.id}>
                        {lm.name} ({((lm.actual_size_bytes || lm.size_bytes || 0) / (1024 * 1024)).toFixed(0)} MB)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!selectedLibraryModelId || cmdBusyKey === `${device.id}:dl`}
                    onClick={async () => {
                      if (!selectedLibraryModelId) return;
                      await onCommand(
                        device,
                        { command: 'download_model', model_id: selectedLibraryModelId },
                        `${device.id}:dl`
                      );
                      setSelectedLibraryModelId('');
                    }}
                    className="h-7 px-2.5 rounded-md bg-[#2A2B2E] hover:bg-[#35373A] border border-white/[0.1] text-[#E3E3E3] text-[10.5px] shrink-0 disabled:opacity-40"
                  >
                    {cmdBusyKey === `${device.id}:dl` ? 'Sending…' : 'Download to Device'}
                  </button>
                </div>
                {ramWarn && (
                  <p className="text-[10.5px] text-amber-300">
                    Warning: estimated ~{(estRamMb / 1024).toFixed(2)} GB RAM needed vs ~{(freeRamMb! / 1024).toFixed(2)} GB free physical RAM (extended/swap RAM is excluded). Consider a smaller model (e.g. 0.5B–1.5B Q4_K_M) first.
                  </p>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {device.loaded_models.length > 0 && (
        <p className="text-[11px] font-mono text-emerald-300 truncate">
          Active in RAM: {device.loaded_models.join(', ')}
        </p>
      )}
    </div>
  );
};

export default StudioDevicesView;
