/**
 * @file src/components/private-ai/StudioModelsView.tsx
 * Model library, chunked resumable upload wizard with SHA-256 integrity checks,
 * compatibility reports (no hard-coded 7B cap), and runtime node registration.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FolderOpen,
  HardDrive,
  Info,
  KeyRound,
  Laptop,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { copyToClipboard } from '../../lib/copyToClipboard';
import { privateAiStudioApi } from '../../lib/privateAiStudioApi';
import type {
  CompatibilityReport,
  DownloadJob,
  HubModelFile,
  HubModelSummary,
  ModelIntegrityReport,
  ModelStorageAudit,
  StudioHostingInfo,
  StudioModel,
  StudioNode,
  StudioSettings,
  UnregisteredNodeModel,
} from './types';
import { StudioHardwareChecker } from './StudioHardwareChecker';
import { StudioBrowserRuntimePanel } from './StudioBrowserRuntimePanel';

interface StudioModelsViewProps {
  hosting: StudioHostingInfo | null;
  settings: StudioSettings | null;
  models: StudioModel[];
  nodes: StudioNode[];
  onRefresh: () => Promise<void>;
  onJumpToChat?: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

async function computeSha256(file: File): Promise<string | null> {
  if (!window.crypto?.subtle || file.size > 150 * 1024 * 1024) return null;
  const buf = await file.arrayBuffer();
  const digest = await window.crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const StudioModelsView: React.FC<StudioModelsViewProps> = ({
  hosting,
  settings,
  models,
  nodes,
  onRefresh,
  onJumpToChat,
}) => {
  const [tab, setTab] = useState<'library' | 'browser' | 'hardware' | 'download' | 'upload' | 'nodes'>('library');
  const [hubQuery, setHubQuery] = useState('qwen2.5 coder gguf');
  const [hubResults, setHubResults] = useState<HubModelSummary[]>([]);
  const [hubSearching, setHubSearching] = useState(false);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [repoFiles, setRepoFiles] = useState<HubModelFile[]>([]);
  const [directUrl, setDirectUrl] = useState('');
  const [directName, setDirectName] = useState('');
  const [downloadJobs, setDownloadJobs] = useState<DownloadJob[]>([]);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [modelName, setModelName] = useState('');
  const [architecture, setArchitecture] = useState('');
  const [paramCount, setParamCount] = useState('');
  const [quantization, setQuantization] = useState('');
  const [contextLength, setContextLength] = useState('4096');
  const [licence, setLicence] = useState('');

  const [uploading, setUploading] = useState(false);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [chunkSizeMb, setChunkSizeMb] = useState<number>(2);
  const [concurrency, setConcurrency] = useState<number>(3);
  const [uploadSpeedBps, setUploadSpeedBps] = useState<number>(0);
  const [uploadBytesDone, setUploadBytesDone] = useState<number>(0);
  const [uploadEtaSec, setUploadEtaSec] = useState<number | null>(null);
  const [activeChunkCount, setActiveChunkCount] = useState<number>(0);
  const [completedChunkCount, setCompletedChunkCount] = useState<number>(0);
  const [totalChunkCount, setTotalChunkCount] = useState<number>(0);
  const [incompleteUploads, setIncompleteUploads] = useState<
    Array<{
      id: string;
      target_name: string;
      model_name: string;
      expected_size_bytes: number;
      uploaded_bytes: number;
      chunk_size_bytes: number;
      chunk_count: number;
      received_chunks: number[];
      received_count: number;
      percent: number;
      status: string;
      updated_at?: string;
    }>
  >([]);
  const [resumeTargetId, setResumeTargetId] = useState<string | null>(null);
  const pausedRef = useRef(false);
  const cancelledRef = useRef(false);
  const activeControllersRef = useRef<Set<AbortController>>(new Set());

  const [report, setReport] = useState<{ model: StudioModel; report: CompatibilityReport } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<StudioModel | null>(null);
  const [infoModel, setInfoModel] = useState<StudioModel | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  // Model Library & storage audit state
  const [storageAudit, setStorageAudit] = useState<ModelStorageAudit | null>(null);
  const [checkingStorage, setCheckingStorage] = useState(false);
  const [nodeDetectedModels, setNodeDetectedModels] = useState<UnregisteredNodeModel[]>([]);
  const [verifyingModelId, setVerifyingModelId] = useState<string | null>(null);
  const [integrityMap, setIntegrityMap] = useState<Record<string, ModelIntegrityReport>>({});
  const [copiedPathKey, setCopiedPathKey] = useState<string | null>(null);
  const [showFailedJobs, setShowFailedJobs] = useState(false);
  const [deviceDl, setDeviceDl] = useState<{
    modelId: string;
    filename: string;
    loadedBytes: number;
    totalBytes: number;
    percent: number;
    speedBps: number;
    status: string;
  } | null>(null);
  const [preparingLinkId, setPreparingLinkId] = useState<string | null>(null);
  const [directDl, setDirectDl] = useState<{
    modelId: string;
    modelName: string;
    filename: string;
    sizeBytes: number;
    url: string;
    sha256: string | null;
    expiresAtUtc: string;
  } | null>(null);
  const deviceDlCtrlRef = useRef<AbortController | null>(null);
  const directDlRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (directDl && directDlRef.current) {
      directDlRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [directDl]);

  // Node registration form
  const [nodeName, setNodeName] = useState('');
  const [nodeType, setNodeType] = useState<StudioNode['runtime_type']>('llama_cpp_pull');
  const [nodeMode, setNodeMode] = useState<StudioNode['mode']>('local_runtime');
  const [nodeEndpoint, setNodeEndpoint] = useState('http://127.0.0.1:8080');
  const [nodeExternal, setNodeExternal] = useState(false);
  const [oneTimeCred, setOneTimeCred] = useState<string | null>(null);
  const [copiedCred, setCopiedCred] = useState(false);
  const [tokenNodeId, setTokenNodeId] = useState<string | null>(null);
  const [tokenDraft, setTokenDraft] = useState('');
  const [savingToken, setSavingToken] = useState(false);
  const seenCompletedJobsRef = useRef<Set<string>>(new Set());

  const loadDownloads = async () => {
    try {
      const res = await privateAiStudioApi.listDownloadJobs();
      const jobs = res.jobs || [];
      setDownloadJobs(jobs);
      let newlyCompleted = false;
      for (const j of jobs) {
        if (j.status === 'completed' && !seenCompletedJobsRef.current.has(j.id)) {
          seenCompletedJobsRef.current.add(j.id);
          newlyCompleted = true;
        }
      }
      if (newlyCompleted) {
        await onRefresh();
      }
    } catch {
      // ignore transient poll
    }
  };

  const loadIncompleteUploads = async () => {
    try {
      const res = await privateAiStudioApi.listUploads();
      setIncompleteUploads(res.uploads || []);
    } catch {
      // ignore transient error
    }
  };

  const handleCheckStorage = async (silent = false) => {
    setCheckingStorage(true);
    if (!silent) {
      setActionErr(null);
    }
    try {
      const audit = await privateAiStudioApi.getModelStorageAudit();
      setStorageAudit(audit);
      setNodeDetectedModels(audit.node_detected_models || []);
      if (!silent) {
        setActionMsg(
          `Storage checked: ${audit.files_present_count} file(s) present, ${audit.files_missing_count} missing, ${audit.orphan_files.length} orphan(s).`
        );
      }
    } catch (err: any) {
      if (!silent) {
        setActionErr(err?.message || 'Unable to run server storage audit.');
      }
      // Fallback: try listModels to still populate node-detected models if storage route is unavailable
      try {
        const res = await privateAiStudioApi.listModels();
        if (res.node_detected_models) setNodeDetectedModels(res.node_detected_models);
      } catch {
        // ignore fallback error
      }
    } finally {
      setCheckingStorage(false);
    }
  };

  useEffect(() => {
    if (tab !== 'library') return;
    handleCheckStorage(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    if (tab !== 'download') return;
    loadDownloads();
    const timer = window.setInterval(loadDownloads, 1500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    if (tab !== 'upload') return;
    loadIncompleteUploads();
  }, [tab]);

  const handleHubSearch = async (queryOverride?: string) => {
    const q = (queryOverride ?? hubQuery).trim();
    if (!q) return;
    setHubSearching(true);
    setActionErr(null);
    setSelectedRepo(null);
    setRepoFiles([]);
    try {
      const res = await privateAiStudioApi.searchHubModels(q);
      setHubResults(res.results);
    } catch (err: any) {
      setActionErr(err?.message || 'Unable to search Hugging Face Hub.');
    } finally {
      setHubSearching(false);
    }
  };

  const handleOpenRepo = async (repo: string) => {
    setSelectedRepo(repo);
    setRepoFiles([]);
    setActionErr(null);
    try {
      const res = await privateAiStudioApi.listHubFiles(repo);
      setRepoFiles(res.files);
    } catch (err: any) {
      setActionErr(err?.message || 'Unable to list files in repository.');
    }
  };

  const handleStartLiveDownload = async (url: string, modelName?: string, sizeBytes?: number) => {
    setActionErr(null);
    setActionMsg(null);
    try {
      const res = await privateAiStudioApi.startModelDownload({
        url,
        model_name: modelName,
        expected_size_bytes: sizeBytes,
      });
      setActionMsg(`Started live server download for '${res.job.model_name}'. Streaming straight into private storage.`);
      setDirectUrl('');
      setDirectName('');
      await loadDownloads();
    } catch (err: any) {
      setActionErr(err?.message || 'Failed to start live download.');
    }
  };

  const handleCancelDownload = async (jobId: string) => {
    setActionErr(null);
    try {
      await privateAiStudioApi.cancelModelDownload(jobId);
      await loadDownloads();
    } catch (err: any) {
      setActionErr(err?.message || 'Failed to cancel download.');
    }
  };

  const formatEta = (sec: number | null): string => {
    if (sec === null || !Number.isFinite(sec) || sec <= 0) return 'estimating…';
    if (sec < 60) return `${Math.ceil(sec)}s left`;
    if (sec < 3600) {
      const m = Math.floor(sec / 60);
      const s = Math.ceil(sec % 60);
      return `${m}m ${s}s left`;
    }
    const h = Math.floor(sec / 3600);
    const m = Math.round((sec % 3600) / 60);
    return `${h}h ${m}m left`;
  };

  const handleDiscardUpload = async (uploadId: string) => {
    setUploadError(null);
    try {
      await privateAiStudioApi.cancelUpload(uploadId);
      if (resumeTargetId === uploadId) setResumeTargetId(null);
      await loadIncompleteUploads();
    } catch (err: any) {
      setUploadError(err?.message || 'Unable to cancel upload session.');
    }
  };

  const startChunkedUpload = async (resumeSessionId?: string | null) => {
    if (!selectedFile) return;
    setUploadError(null);
    setUploadStatus('Preparing upload session...');
    setUploading(true);
    setPaused(false);
    pausedRef.current = false;
    cancelledRef.current = false;
    activeControllersRef.current.clear();
    setProgress(0);
    setUploadSpeedBps(0);
    setUploadBytesDone(0);
    setUploadEtaSec(null);
    setCompletedChunkCount(0);
    setTotalChunkCount(0);

    try {
      const existingSession = resumeSessionId
        ? incompleteUploads.find(
            (u) =>
              u.id === resumeSessionId &&
              u.expected_size_bytes === selectedFile.size
          ) || null
        : null;

      let sessionId: string;
      let sessionChunkSize: number;
      let sessionChunkCount: number;
      const doneSet = new Set<number>();

      if (existingSession) {
        sessionId = existingSession.id;
        sessionChunkSize = existingSession.chunk_size_bytes;
        sessionChunkCount = existingSession.chunk_count;
        (existingSession.received_chunks || []).forEach((i) => doneSet.add(i));
        setUploadStatus(
          `Resuming session ${sessionId} (${doneSet.size}/${sessionChunkCount} chunks already saved)...`
        );
      } else {
        const sha = await computeSha256(selectedFile);
        const safeChunkMb = Math.max(1, Math.min(32, chunkSizeMb || 2));
        const chunkBytes = safeChunkMb * 1024 * 1024;
        setUploadStatus(
          sha
            ? `Initiating ${safeChunkMb} MB chunked upload...`
            : `Large file detected — using ${safeChunkMb} MB chunks with streaming server SHA-256...`
        );
        const init = await privateAiStudioApi.initUpload({
          target_name: selectedFile.name,
          model_name: modelName.trim() || selectedFile.name.replace(/\.[^.]+$/, ''),
          expected_size_bytes: selectedFile.size,
          chunk_size_bytes: chunkBytes,
          expected_sha256: sha,
        });
        sessionId = init.upload.id;
        sessionChunkSize = init.upload.chunk_size_bytes;
        sessionChunkCount = init.upload.chunk_count;
      }

      setTotalChunkCount(sessionChunkCount);
      setCompletedChunkCount(doneSet.size);

      // Build queue of remaining chunks
      const queue: number[] = [];
      let committedBytes = 0;
      for (let i = 0; i < sessionChunkCount; i++) {
        const cSize = Math.min(selectedFile.size, (i + 1) * sessionChunkSize) - i * sessionChunkSize;
        if (doneSet.has(i)) {
          committedBytes += cSize;
        } else {
          queue.push(i);
        }
      }

      const inFlightLoaded = new Map<number, number>();
      const startTime = Date.now();
      let sessionBytesTransferred = 0;
      let lastUiUpdate = 0;
      let completedCount = doneSet.size;
      let fatalError: Error | null = null;
      const startCommitted = committedBytes;

      const updateMetrics = (force = false) => {
        const now = Date.now();
        if (!force && now - lastUiUpdate < 200) return;
        lastUiUpdate = now;
        let inFlightSum = 0;
        inFlightLoaded.forEach((v) => {
          inFlightSum += v;
        });
        const totalDone = Math.min(selectedFile.size, committedBytes + inFlightSum);
        const pct = Math.min(99, Math.floor((totalDone / selectedFile.size) * 100));
        setUploadBytesDone(totalDone);
        setProgress(pct);
        setActiveChunkCount(inFlightLoaded.size);
        setCompletedChunkCount(completedCount);
        const elapsedSec = Math.max(0.5, (now - startTime) / 1000);
        const liveSessionBytes = Math.max(0, totalDone - startCommitted);
        sessionBytesTransferred = Math.max(sessionBytesTransferred, liveSessionBytes);
        const bps = sessionBytesTransferred / elapsedSec;
        setUploadSpeedBps(bps);
        const remaining = Math.max(0, selectedFile.size - totalDone);
        setUploadEtaSec(bps > 1024 ? remaining / bps : null);
      };

      updateMetrics(true);

      const uploadOneChunkWithRetry = async (chunkIdx: number) => {
        const start = chunkIdx * sessionChunkSize;
        const end = Math.min(selectedFile.size, start + sessionChunkSize);
        const slice = selectedFile.slice(start, end);
        const maxRetries = 4;

        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          if (cancelledRef.current || fatalError) return;
          while (pausedRef.current && !cancelledRef.current && !fatalError) {
            await new Promise((r) => setTimeout(r, 250));
          }
          if (cancelledRef.current || fatalError) return;

          const ctrl = new AbortController();
          activeControllersRef.current.add(ctrl);
          inFlightLoaded.set(chunkIdx, 0);
          setUploadStatus(
            attempt === 0
              ? `Uploading chunk ${completedCount + 1} of ${sessionChunkCount} (${Math.max(1, Math.min(concurrency, queue.length + inFlightLoaded.size))}x parallel)...`
              : `Retrying chunk ${chunkIdx + 1} (attempt ${attempt + 1}/${maxRetries + 1})...`
          );
          try {
            await privateAiStudioApi.uploadChunk(
              sessionId,
              chunkIdx,
              slice,
              ctrl.signal,
              (loaded) => {
                inFlightLoaded.set(chunkIdx, loaded);
                updateMetrics(false);
              }
            );
            inFlightLoaded.delete(chunkIdx);
            committedBytes += slice.size;
            completedCount++;
            updateMetrics(true);
            return;
          } catch (err: any) {
            inFlightLoaded.delete(chunkIdx);
            if (cancelledRef.current || err?.name === 'AbortError') {
              return;
            }
            if (err?.nonRetryable || attempt === maxRetries) {
              throw err;
            }
            const delayMs = Math.min(8000, 1000 * Math.pow(2, attempt));
            setUploadStatus(
              `Chunk ${chunkIdx + 1} interrupted — retrying in ${Math.round(delayMs / 1000)}s...`
            );
            await new Promise((r) => setTimeout(r, delayMs));
          } finally {
            activeControllersRef.current.delete(ctrl);
          }
        }
      };

      const workerCount = Math.max(1, Math.min(4, concurrency, queue.length || 1));
      const workers: Promise<void>[] = [];
      let cursor = 0;

      for (let w = 0; w < workerCount; w++) {
        workers.push(
          (async () => {
            while (cursor < queue.length && !cancelledRef.current && !fatalError) {
              const nextIdx = queue[cursor++];
              try {
                await uploadOneChunkWithRetry(nextIdx);
              } catch (err: any) {
                if (!fatalError) {
                  fatalError = err instanceof Error ? err : new Error(String(err));
                  activeControllersRef.current.forEach((c) => {
                    try {
                      c.abort();
                    } catch {
                      // ignore
                    }
                  });
                }
                break;
              }
            }
          })()
        );
      }

      await Promise.all(workers);

      if (cancelledRef.current) {
        setUploadStatus(
          `Upload paused/stopped at ${completedCount}/${sessionChunkCount} chunks. Saved on server — you can resume anytime.`
        );
        await loadIncompleteUploads();
        return;
      }
      if (fatalError) {
        await loadIncompleteUploads();
        throw fatalError;
      }

      setProgress(100);
      setUploadBytesDone(selectedFile.size);
      setUploadEtaSec(0);
      setUploadStatus('Assembling chunks & verifying streaming SHA-256 on server...');
      await privateAiStudioApi.completeUpload(sessionId, {
        architecture: architecture.trim() || undefined,
        parameter_count: paramCount.trim() || undefined,
        quantization: quantization.trim() || undefined,
        context_length: Number(contextLength) || 4096,
        licence: licence.trim() || undefined,
      });
      setUploadStatus('Model stored privately outside webroot. Status: Integrity Checked (not running).');
      setSelectedFile(null);
      setModelName('');
      setResumeTargetId(null);
      await loadIncompleteUploads();
      await onRefresh();
    } catch (err: any) {
      setUploadError(err?.message || 'Upload failed. Progress is saved on the server so you can resume.');
      setUploadStatus(null);
    } finally {
      activeControllersRef.current.clear();
      setActiveChunkCount(0);
      setUploading(false);
    }
  };

  const handleValidate = async (model: StudioModel) => {
    setActionErr(null);
    setActionMsg(null);
    try {
      const res = await privateAiStudioApi.validateModel(model.id);
      setReport({ model: res.model, report: res.report });
      await onRefresh();
    } catch (err: any) {
      setActionErr(err?.message || 'Validation failed.');
    }
  };

  const handleDelete = async (model: StudioModel) => {
    setActionErr(null);
    setActionMsg(null);
    try {
      await privateAiStudioApi.deleteModel(model.id);
      setConfirmDelete(null);
      setActionMsg(`Removed '${model.name}' from private storage and registry.`);
      await onRefresh();
      await handleCheckStorage(true);
    } catch (err: any) {
      setConfirmDelete(null);
      setActionErr(err?.message || 'Delete failed.');
    }
  };

  const handleVerifyIntegrity = async (model: StudioModel) => {
    setActionErr(null);
    setActionMsg(null);
    setVerifyingModelId(model.id);
    try {
      const report = await privateAiStudioApi.verifyModelIntegrity(model.id);
      setIntegrityMap((prev) => ({ ...prev, [model.id]: report }));
      if (report.ok) {
        setActionMsg(
          `Integrity passed for '${model.name}': ${formatBytes(report.actual_size_bytes)}, SHA-256 ${report.actual_sha256 ? report.actual_sha256.slice(0, 16) + '…' : 'n/a'}.`
        );
      } else {
        setActionErr(`Integrity check failed for '${model.name}': ${report.message}`);
      }
      await onRefresh();
      await handleCheckStorage(true);
    } catch (err: any) {
      setActionErr(err?.message || 'Integrity verification failed.');
    } finally {
      setVerifyingModelId(null);
    }
  };

  const handleDownloadToDevice = async (model: StudioModel) => {
    if (deviceDl) {
      setActionErr('Another download to this device is already in progress. Cancel it or wait for it to finish.');
      return;
    }
    if (model.download_ready === false || model.file_exists === false) {
      setActionErr(`Cannot download '${model.name}': file is missing on server disk.`);
      return;
    }
    setActionErr(null);
    setActionMsg(null);
    setPreparingLinkId(model.id);
    try {
      const link = await privateAiStudioApi.createModelDownloadLink(model.id);
      const rawUrl = String(link.url || '').trim();
      if (!rawUrl.startsWith('/api/public-ai/')) {
        throw new Error('Server returned an unexpected download URL.');
      }
      const fullUrl = new URL(rawUrl, window.location.origin).toString();
      const safeName = (link.filename || model.original_filename || 'model.gguf').replace(/[^A-Za-z0-9._-]+/g, '-');
      setDirectDl({
        modelId: model.id,
        modelName: model.name,
        filename: safeName,
        sizeBytes: link.size_bytes || model.actual_size_bytes || model.size_bytes || 0,
        url: fullUrl,
        sha256: link.checksum_sha256 || model.checksum_sha256 || null,
        expiresAtUtc: link.expires_at_utc,
      });

      // Trigger a native HTTPS browser download (never a JS blob: URL), so Android
      // DownloadManager / Chrome / Safari save directly with OS progress and Range resume.
      const a = document.createElement('a');
      a.href = fullUrl;
      a.download = safeName;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      window.setTimeout(() => a.remove(), 2000);

      setActionMsg(
        `Browser download requested for '${safeName}' (${formatBytes(link.size_bytes)}). Check your phone's Download notification or Downloads folder. If nothing started automatically, tap the direct download link below.`
      );
    } catch (err: any) {
      setActionErr(err?.message || 'Failed to prepare direct model download link.');
    } finally {
      setPreparingLinkId(null);
    }
  };

  const handleChunkedFallbackDownload = async (model: StudioModel) => {
    setActionErr(null);
    setActionMsg(null);
    const fallbackFilename =
      model.original_filename ||
      `${model.name.replace(/[^a-zA-Z0-9._-]+/g, '-')}.${(model.format || 'gguf').toLowerCase()}`;
    const ctrl = new AbortController();
    deviceDlCtrlRef.current = ctrl;
    setDeviceDl({
      modelId: model.id,
      filename: fallbackFilename,
      loadedBytes: 0,
      totalBytes: model.actual_size_bytes || model.size_bytes || 0,
      percent: 0,
      speedBps: 0,
      status: 'starting',
    });
    try {
      const result = await privateAiStudioApi.downloadModelToDevice(model.id, fallbackFilename, {
        signal: ctrl.signal,
        expectedSizeBytes: model.actual_size_bytes || model.size_bytes || 0,
        onProgress: (p) => {
          setDeviceDl({
            modelId: model.id,
            filename: fallbackFilename,
            loadedBytes: p.loadedBytes,
            totalBytes: p.totalBytes,
            percent: p.percent,
            speedBps: p.speedBps,
            status: p.status,
          });
        },
      });
      const checksumNote =
        result.checksumVerified === true
          ? ' SHA-256 verified.'
          : result.checksumVerified === false
          ? ' WARNING: SHA-256 mismatch.'
          : result.sizeBytes > 256 * 1024 * 1024
          ? ' (Large file: streamed in 16 MiB chunks without in-memory SHA-256; run Verify Integrity on server or Get-FileHash/sha256sum locally.)'
          : '';
      const destNote =
        result.downloadMethod === 'picker'
          ? `Saved '${result.filename}' (${formatBytes(result.sizeBytes)}) straight to your chosen location.`
          : `Handed '${result.filename}' (${formatBytes(result.sizeBytes)}) to your browser's download manager. Check your browser Downloads list to confirm the file finished saving.`;
      setActionMsg(
        `${destNote}${checksumNote} Place it in hambak-private-ai-node\\models\\ (Windows) or ~/hambak-ai/models/ (Android Termux) to run locally.`
      );
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setActionMsg(`Cancelled download of '${fallbackFilename}'.`);
      } else {
        setActionErr(err?.message || 'Failed to download model file to this device.');
      }
    } finally {
      deviceDlCtrlRef.current = null;
      setDeviceDl(null);
    }
  };

  const copyText = async (text: string, key: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedPathKey(key);
      window.setTimeout(() => setCopiedPathKey((prev) => (prev === key ? null : prev)), 1800);
    } else {
      setActionErr('Clipboard copy was blocked by this browser. Select the text and copy manually.');
    }
  };

  const handleInspectGguf = async (model: StudioModel) => {
    setActionErr(null);
    setActionMsg(null);
    try {
      const res = await privateAiStudioApi.inspectGgufModel(model.id);
      const insp = res.inspection || {};
      const isMmproj = Boolean(insp.is_mmproj);
      setActionMsg(
        isMmproj
          ? `WARNING: '${model.name}' is a multimodal vision projector (mmproj/CLIP), NOT a standalone text LLM.`
          : `GGUF inspected for '${model.name}': arch=${String(insp.architecture || 'unknown')}, quant=${String(insp.quantization || 'unknown')}, ctx=${String(insp.context_length || 'n/a')}.`
      );
      await onRefresh();
      await handleCheckStorage(true);
    } catch (err: any) {
      setActionErr(err?.message || 'GGUF header inspection failed.');
    }
  };

  const handleDownloadNodeKit = async () => {
    setActionErr(null);
    setActionMsg(null);
    try {
      await privateAiStudioApi.downloadNodeKit();
      setActionMsg('Downloaded hambak-private-ai-node-windows.zip. Extract it on your Windows PC and run setup_windows.ps1.');
    } catch (err: any) {
      setActionErr(err?.message || 'Failed to download Windows Node Kit.');
    }
  };

  const handleDownloadAndroidKit = async () => {
    setActionErr(null);
    setActionMsg(null);
    try {
      await privateAiStudioApi.downloadAndroidKit();
      setActionMsg('Downloaded hambak-android-ai-node.zip. Extract it inside Termux on your Android phone and run install_android_termux.sh.');
    } catch (err: any) {
      setActionErr(err?.message || 'Failed to download Android AI Runtime Kit.');
    }
  };

  const handleRegisterNode = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionErr(null);
    setActionMsg(null);
    setOneTimeCred(null);
    try {
      const noEndpoint =
        nodeType === 'mock_test' ||
        nodeType === 'browser_webllm' ||
        nodeType === 'llama_cpp_pull';
      const res = await privateAiStudioApi.registerNode({
        name: nodeName.trim(),
        runtime_type: nodeType,
        mode: nodeMode,
        endpoint_url: noEndpoint ? undefined : nodeEndpoint.trim(),
        is_external_api:
          nodeType === 'browser_webllm' || nodeType === 'llama_cpp_pull'
            ? false
            : nodeExternal,
      });
      setOneTimeCred(res.one_time_credential);
      setNodeName('');
      setActionMsg(`Registered node '${res.node.name}'. Copy the one-time credential below.`);
      await onRefresh();
    } catch (err: any) {
      setActionErr(err?.message || 'Failed to register node.');
    }
  };

  const handleRevokeNode = async (node: StudioNode) => {
    setActionErr(null);
    try {
      await privateAiStudioApi.revokeNode(node.id);
      setActionMsg(`Revoked node '${node.name}'. Its credential can no longer call the gateway.`);
      await onRefresh();
    } catch (err: any) {
      setActionErr(err?.message || 'Revoke failed.');
    }
  };

  const handleRotateNodeKey = async (node: StudioNode) => {
    setActionErr(null);
    setActionMsg(null);
    try {
      const res = await privateAiStudioApi.rotateNodeCredential(node.id);
      setOneTimeCred(res.one_time_credential);
      setCopiedCred(false);
      setActionMsg(`Generated a new API key for '${node.name}'. Copy it from the yellow box above — it will not be shown again.`);
      await onRefresh();
    } catch (err: any) {
      setActionErr(err?.message || 'Failed to rotate node API key.');
    }
  };

  const handleSaveNodeToken = async (node: StudioNode, clear = false) => {
    setActionErr(null);
    setActionMsg(null);
    if (!clear && !tokenDraft.trim()) {
      setActionErr('Enter a bearer token or click Clear token.');
      return;
    }
    setSavingToken(true);
    try {
      const res = await privateAiStudioApi.updateNodeBearer(
        node.id,
        clear ? { clear: true } : { outbound_bearer_token: tokenDraft.trim() }
      );
      setActionMsg(
        res.message ||
          (clear
            ? `Cleared outbound bearer token for '${node.name}'.`
            : `Saved encrypted outbound bearer token for '${node.name}'.`)
      );
      setTokenDraft('');
      setTokenNodeId(null);
      await onRefresh();
    } catch (err: any) {
      setActionErr(err?.message || 'Failed to update bearer token.');
    } finally {
      setSavingToken(false);
    }
  };

  const handleHealthCheck = async (node: StudioNode) => {
    setActionErr(null);
    try {
      const res = await privateAiStudioApi.getRuntimeHealth(node.id);
      setActionMsg(`${res.health.node_name || node.name}: ${res.health.message}`);
    } catch (err: any) {
      setActionErr(err?.message || 'Health check failed.');
    }
  };

  const libraryModels: StudioModel[] = storageAudit?.models?.length ? storageAudit.models : models;
  const verifiedPresentCount = libraryModels.filter((m) => m.file_exists === true).length;
  const windowsNodeModelsPath = 'hambak-private-ai-node\\models\\';

  const buildNodePullCmd = (modelId: string, filename: string, sizeBytes?: number) => {
    const safeName = filename.replace(/"/g, '');
    const url = `https://hambaktech.com.ng/api/node/v1/models/${encodeURIComponent(modelId)}/download`;
    if (sizeBytes && sizeBytes > 400 * 1024 * 1024) {
      return `$t="<YOUR_HBK_NODE_TOKEN>"; $u="${url}"; $o="models\\${safeName}"; $c=16MB; $p=0L; $tot=${sizeBytes}L; if(Test-Path $o){$p=(Get-Item $o).Length}; $fs=[IO.File]::Open($o,[IO.FileMode]::Append); while($p -lt $tot){$e=[Math]::Min($p+$c-1,$tot-1); $h=@{Authorization="Bearer $t";Range="bytes=$p-$e"}; $r=Invoke-WebRequest -Uri $u -Headers $h -UseBasicParsing; $ms=$r.RawContentStream; $ms.Position=0; $ms.CopyTo($fs); $fs.Flush(); $p=$e+1; Write-Progress "Downloading" "$p / $tot" -PercentComplete ([int](100*$p/$tot))}; $fs.Close()`;
    }
    return `curl.exe -L -H "Authorization: Bearer <YOUR_HBK_NODE_TOKEN>" -o "models\\${safeName}" "${url}"`;
  };

  const buildAndroidPullCmd = (modelId: string) =>
    `cd ~/hambak-ai && python3 hambak_android_node.py download ${modelId}`;

  return (
    <div className="flex-1 overflow-y-auto bg-[#131314] text-[#E3E3E3] px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h2 className="text-[22px] font-semibold tracking-tight text-white">Model management</h2>
              <p className="text-[13px] text-[#9AA0A6] mt-1">
                Verify real server files, download models to your device, inspect compatibility, and manage runtime nodes.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setTab('library');
                handleCheckStorage(false);
              }}
              className={`h-10 px-4 rounded-xl border text-[12.5px] font-semibold tracking-wide inline-flex items-center gap-2 transition self-start sm:self-auto shrink-0 ${
                tab === 'library'
                  ? 'bg-[#2F6FED] border-[#3B7BFA] text-white'
                  : 'bg-[#1E1F20] hover:bg-[#282A2C] border-white/[0.14] text-white'
              }`}
            >
              <HardDrive className="w-4 h-4" />
              <span>MODEL LIBRARY / MY DOWNLOADED MODELS</span>
              <span className="px-1.5 py-0.5 rounded bg-black/25 text-[11px] font-mono tabular-nums">
                {storageAudit ? verifiedPresentCount : libraryModels.length}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1 bg-[#1E1F20] p-1 rounded-xl border border-white/[0.08] self-start">
            {([
              ['library', 'Model library'],
              ['browser', 'Browser Runtime (WebLLM)'],
              ['hardware', 'Hardware & scaling'],
              ['download', 'Download live'],
              ['upload', 'Upload model'],
              ['nodes', 'Runtime nodes'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`px-3 h-9 rounded-lg text-[12.5px] font-medium transition ${
                  tab === key ? 'bg-[#2E3033] text-white' : 'text-[#9AA0A6] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Hosting limits summary line */}
        {hosting && (
          <div className="p-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08] flex flex-wrap gap-x-6 gap-y-2 text-[12px] text-[#C4C7C5]">
            <span>
              Storage: <strong className="text-white tabular-nums">{formatBytes(hosting.used_storage_bytes)}</strong> / {hosting.quota_bytes > 0 ? formatBytes(hosting.quota_bytes) : 'Unlimited (disk limit)'}
            </span>
            <span>
              PHP upload max: <strong className="text-white">{hosting.upload_max_filesize}</strong>
              {hosting.max_input_time ? ` · Input timeout: ${hosting.max_input_time}s` : ''}
            </span>
            <span>
              Safe chunk default: <strong className="text-white">{hosting.recommended_chunk_mb || 2} MB</strong>
            </span>
            <span>
              Root: <strong className="font-mono text-white">{hosting.private_storage.path}</strong>
            </span>
            <span>
              Formats: <strong className="text-white uppercase">{hosting.accepted_formats.join(', ')}</strong>
            </span>
          </div>
        )}

        {actionMsg && (
          <div className="px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-400/25 text-emerald-200 text-[12.5px]">
            {actionMsg}
          </div>
        )}
        {actionErr && (
          <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-400/25 text-red-200 text-[12.5px]">
            {actionErr}
          </div>
        )}

        {/* TAB 1: MODEL LIBRARY */}
        {tab === 'library' && (
          <div className="space-y-4">
            {/* Server Storage Summary & Actions Bar */}
            <div className="p-4 sm:p-5 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[14px] font-semibold text-white">Server model storage</h3>
                    {(storageAudit?.outside_webroot ?? hosting?.private_storage.outside_webroot) && (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/25 text-emerald-200 text-[10.5px] font-medium">
                        Outside webroot
                      </span>
                    )}
                    {storageAudit && (
                      <span className="text-[11px] text-[#8E918F]">
                        Checked {new Date(storageAudit.checked_at_utc).toLocaleTimeString()}
                      </span>
                    )}
                  </div>
                  <p className="text-[12px] font-mono text-[#9AA0A6] truncate">
                    {storageAudit?.storage_root || hosting?.private_storage.path || 'Checking server storage path…'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={checkingStorage}
                    onClick={() => handleCheckStorage(false)}
                    className="h-9 px-3.5 rounded-lg bg-[#2E3033] hover:bg-[#3A3C40] disabled:opacity-50 text-white text-[12px] font-medium inline-flex items-center gap-1.5"
                  >
                    {checkingStorage ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <HardDrive className="w-3.5 h-3.5" />
                    )}
                    <span>Check server storage</span>
                  </button>
                  <button
                    type="button"
                    disabled={checkingStorage}
                    onClick={async () => {
                      await onRefresh();
                      await handleCheckStorage(false);
                    }}
                    className="h-9 px-3.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] disabled:opacity-50 text-[#E3E3E3] text-[12px] inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingStorage ? 'animate-spin' : ''}`} />
                    <span>Refresh status</span>
                  </button>
                </div>
              </div>

              {storageAudit && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-white/[0.06] text-[12px]">
                  <div className="p-2.5 rounded-xl bg-[#131314] border border-white/[0.06]">
                    <p className="text-[10.5px] text-[#8E918F]">Present on disk</p>
                    <p className="text-[14px] font-semibold text-emerald-300 tabular-nums mt-0.5">
                      {storageAudit.files_present_count} / {storageAudit.total_registered_models}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#131314] border border-white/[0.06]">
                    <p className="text-[10.5px] text-[#8E918F]">Missing DB files</p>
                    <p className={`text-[14px] font-semibold tabular-nums mt-0.5 ${storageAudit.files_missing_count > 0 ? 'text-red-300' : 'text-white'}`}>
                      {storageAudit.files_missing_count}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#131314] border border-white/[0.06]">
                    <p className="text-[10.5px] text-[#8E918F]">Verified disk usage</p>
                    <p className="text-[14px] font-semibold text-white tabular-nums mt-0.5">
                      {formatBytes(storageAudit.total_disk_bytes)}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#131314] border border-white/[0.06]">
                    <p className="text-[10.5px] text-[#8E918F]">Server free space</p>
                    <p className="text-[14px] font-semibold text-white tabular-nums mt-0.5">
                      {storageAudit.disk_free_bytes != null ? formatBytes(storageAudit.disk_free_bytes) : 'N/A'}
                    </p>
                  </div>
                </div>
              )}

              {storageAudit && storageAudit.orphan_files.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/25 text-[12px] text-amber-100 space-y-1">
                  <p className="font-medium flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{storageAudit.orphan_files.length} orphan file(s) found on server disk (not linked to a DB record)</span>
                  </p>
                  <div className="font-mono text-[11px] text-amber-200/90 space-y-0.5">
                    {storageAudit.orphan_files.map((of) => (
                      <div key={of.filename}>
                        {of.filename} · {formatBytes(of.size_bytes)}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {storageAudit && storageAudit.failed_download_jobs.length > 0 && (
                <div className="rounded-xl bg-red-500/10 border border-red-400/25 text-[12px] text-red-100 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowFailedJobs((v) => !v)}
                    className="w-full px-3 py-2.5 flex items-center justify-between text-left"
                  >
                    <span className="font-medium flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      <span>{storageAudit.failed_download_jobs.length} failed download job(s) recorded</span>
                    </span>
                    <span className="text-[11px] text-red-200 underline">
                      {showFailedJobs ? 'Hide' : 'Show details'}
                    </span>
                  </button>
                  {showFailedJobs && (
                    <div className="px-3 pb-3 pt-1 border-t border-red-400/15 space-y-1.5">
                      {storageAudit.failed_download_jobs.map((fj) => (
                        <div key={fj.id} className="text-[11.5px] font-mono bg-black/20 rounded-lg p-2">
                          <p className="text-white">{fj.model_name}</p>
                          <p className="text-red-200/90">{fj.error_message || 'Failed before registration'}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Windows Node Local Model Storage Instructions */}
            <div className="p-4 sm:p-5 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-[14px] font-semibold text-white flex items-center gap-2">
                    <FolderOpen className="w-4 h-4 text-[#A8C7FA]" />
                    <span>Local model storage (Windows Node &amp; Android Termux)</span>
                  </h3>
                  <p className="text-[12px] text-[#9AA0A6]">
                    After downloading a <code className="font-mono text-[#E3E3E3]">.gguf</code> file, move it into the folder below (or use <strong>Send model from HAMBAK Library</strong> in <strong>Devices &amp; runtimes</strong> to pull directly to an online phone/PC). Web browsers cannot silently write into arbitrary local folders for security reasons.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(windowsNodeModelsPath, 'models_dir')}
                  className="h-9 px-3.5 rounded-lg bg-[#2E3033] hover:bg-[#3A3C40] text-white text-[12px] inline-flex items-center gap-1.5 shrink-0 self-start"
                >
                  {copiedPathKey === 'models_dir' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedPathKey === 'models_dir' ? 'Copied path' : 'Copy path'}</span>
                </button>
              </div>
              <div className="px-3 py-2 rounded-lg bg-[#131314] border border-white/[0.08] font-mono text-[12px] text-white space-y-1">
                <div>Windows: {windowsNodeModelsPath}</div>
                <div className="text-emerald-300/90">Android (Termux): ~/hambak-ai/models/</div>
              </div>
              <p className="text-[11.5px] text-[#8E918F]">
                Once placed there, the node auto-detects <code className="font-mono text-[#C4C7C5]">.gguf</code> files on the next heartbeat (up to 30 seconds). You can also pull straight into your node using <code className="font-mono text-[#C4C7C5]">GET /api/node/v1/models/&lt;MODEL_ID&gt;/download</code> (click <strong>File Info</strong> on any model for exact Windows &amp; Android Termux commands).
              </p>
            </div>

            {/* Persistent signed direct HTTPS download card (reliable on Android Chrome, WebView, Safari & Termux) */}
            {directDl && (() => {
              const safeTermuxFile = directDl.filename.replace(/[^A-Za-z0-9._-]+/g, '-');
              const termuxCmd = `mkdir -p ~/hambak-ai/models && curl -C - -fL "${directDl.url}" -o ~/hambak-ai/models/${safeTermuxFile}`;
              const expiryLabel = directDl.expiresAtUtc
                ? new Date(directDl.expiresAtUtc).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : '15 min';
              const targetModel = libraryModels.find((item) => item.id === directDl.modelId) || null;
              return (
                <div
                  ref={directDlRef}
                  className="p-4 rounded-2xl bg-[#1E1F20] border border-[#2F6FED]/60 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <p className="text-[13px] font-semibold text-white">
                        Direct HTTPS download ready (link valid until {expiryLabel})
                      </p>
                      <p className="text-[12px] text-[#C4C7C5]">
                        <span className="font-mono text-white break-all">{directDl.filename}</span> ({formatBytes(directDl.sizeBytes)})
                      </p>
                      <p className="text-[11.5px] text-[#9AA0A6]">
                        Check your phone&apos;s notification bar or Downloads folder. If your browser didn&apos;t start saving automatically, tap the blue button below — or copy the Termux command to save straight into <code className="font-mono text-emerald-300">~/hambak-ai/models/</code>.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDirectDl(null)}
                      aria-label="Dismiss direct download panel"
                      className="p-1.5 rounded-lg text-[#9AA0A6] hover:text-white hover:bg-white/[0.08] shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={directDl.url}
                      download={directDl.filename}
                      rel="noopener"
                      className="h-9 px-4 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[12px] font-semibold inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Tap here to download</span>
                    </a>

                    <button
                      type="button"
                      onClick={() => copyText(directDl.url, `direct-url-${directDl.modelId}`)}
                      className="h-9 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[#E3E3E3] text-[12px] inline-flex items-center gap-1.5"
                    >
                      {copiedPathKey === `direct-url-${directDl.modelId}` ? (
                        <Check className="w-3.5 h-3.5 text-emerald-300" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedPathKey === `direct-url-${directDl.modelId}` ? 'Link copied' : 'Copy direct link'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => copyText(termuxCmd, `termux-dl-${directDl.modelId}`)}
                      className="h-9 px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-[12px] inline-flex items-center gap-1.5"
                    >
                      {copiedPathKey === `termux-dl-${directDl.modelId}` ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedPathKey === `termux-dl-${directDl.modelId}` ? 'Termux cmd copied' : 'Copy Termux save cmd'}</span>
                    </button>

                    {targetModel && !deviceDl && (
                      <button
                        type="button"
                        onClick={() => handleChunkedFallbackDownload(targetModel)}
                        className="h-9 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[#C4C7C5] text-[11.5px] inline-flex items-center gap-1.5"
                        title="Streams in 16 MiB chunks inside the browser with optional SHA-256 check (best for desktop browsers)"
                      >
                        <HardDrive className="w-3.5 h-3.5" />
                        <span>Desktop chunked saver</span>
                      </button>
                    )}
                  </div>

                  {directDl.sha256 && (
                    <div className="px-3 py-1.5 rounded-lg bg-[#131314] border border-white/[0.08] text-[11px] font-mono text-[#9AA0A6] break-all">
                      Expected SHA-256: <span className="text-[#E3E3E3]">{directDl.sha256}</span>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Active browser-to-device download progress bar */}
            {deviceDl && (
              <div className="p-4 rounded-2xl bg-[#1E1F20] border border-[#2F6FED]/50 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-white truncate">
                      {deviceDl.status === 'verifying' ? 'Verifying SHA-256 checksum…' : 'Downloading to this device:'}{' '}
                      <span className="font-mono">{deviceDl.filename}</span>
                    </p>
                    <p className="text-[11.5px] text-[#A8C7FA] tabular-nums">
                      {deviceDl.percent}% · {formatBytes(deviceDl.loadedBytes)}
                      {deviceDl.totalBytes > 0 ? ` / ${formatBytes(deviceDl.totalBytes)}` : ''}
                      {deviceDl.speedBps > 0 ? ` · ${formatBytes(deviceDl.speedBps)}/s` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deviceDlCtrlRef.current?.abort()}
                    className="h-8 px-3 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-300 text-[12px]"
                  >
                    Cancel download
                  </button>
                </div>
                <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full bg-[#2F6FED] transition-all duration-150"
                    style={{ width: `${Math.max(2, deviceDl.percent)}%` }}
                  />
                </div>
              </div>
            )}

            {/* Model Library List */}
            {libraryModels.length === 0 ? (
              <div className="p-10 rounded-2xl bg-[#1E1F20] border border-white/[0.08] text-center space-y-3">
                <p className="text-[14px] font-medium text-white">No models stored yet</p>
                <p className="text-[12.5px] text-[#9AA0A6] max-w-md mx-auto">
                  Upload a quantized GGUF or pull from Hugging Face in Download live to verify integrity and download to your Windows PC.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('upload')}
                  className="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[13px] font-medium transition"
                >
                  <Upload className="w-4 h-4" />
                  <span>Upload model</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {libraryModels.map((m) => {
                  const isProjector =
                    m.model_role === 'vision_projector' ||
                    String(m.architecture || '').toLowerCase() === 'mmproj_clip' ||
                    m.name.toLowerCase().includes('mmproj');
                  const fileExists = m.file_exists;
                  const downloadReady = m.download_ready !== false && fileExists !== false;
                  const actualBytes = m.actual_size_bytes && m.actual_size_bytes > 0 ? m.actual_size_bytes : m.size_bytes;
                  const compat = m.compatibility;
                  const liveIntegrity = integrityMap[m.id] || m.integrity_check || null;
                  const isThisDownloading = deviceDl?.modelId === m.id;
                  const isThisVerifying = verifyingModelId === m.id;
                  const nodeLocs = m.node_locations || [];
                  const isInUse = Boolean(m.in_use);

                  const compatStyle =
                    compat?.tier === 'cpu_recommended'
                      ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-200'
                      : compat?.tier === 'vision_projector' || compat?.tier === 'unsupported_file'
                      ? 'bg-red-500/15 border-red-400/30 text-red-200'
                      : compat?.tier === 'gpu_cuda_required'
                      ? 'bg-amber-500/15 border-amber-400/30 text-amber-200'
                      : 'bg-white/[0.06] border-white/[0.12] text-[#C4C7C5]';

                  return (
                    <div
                      key={m.id}
                      className="p-4 sm:p-5 rounded-2xl border border-white/[0.08] bg-[#1E1F20] space-y-3"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="text-[14.5px] font-semibold text-white break-words">{m.name}</h4>
                            {fileExists === true && (
                              <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/25 text-emerald-200 text-[10.5px] font-medium">
                                Verified on server
                              </span>
                            )}
                            {fileExists === false && (
                              <span className="px-2 py-0.5 rounded bg-red-500/20 border border-red-400/30 text-red-200 text-[10.5px] font-medium">
                                File missing on disk
                              </span>
                            )}
                            {compat && (
                              <span className={`px-2 py-0.5 rounded border text-[10.5px] font-medium ${compatStyle}`}>
                                {compat.label}
                              </span>
                            )}
                            {!compat && isProjector && (
                              <span className="px-2 py-0.5 rounded bg-red-500/15 border border-red-400/30 text-red-200 text-[10.5px] font-medium">
                                Vision projector (NOT standalone LLM)
                              </span>
                            )}
                            {nodeLocs.map((nl) => (
                              <span
                                key={`${nl.node_id}-${nl.filename}`}
                                className="px-2 py-0.5 rounded bg-[#2F6FED]/15 border border-[#2F6FED]/30 text-[#A8C7FA] text-[10.5px] font-medium inline-flex items-center gap-1"
                              >
                                <Laptop className="w-3 h-3" />
                                <span>
                                  {nl.is_loaded ? `Loaded on ${nl.node_name}` : `On node: ${nl.node_name}`}
                                </span>
                              </span>
                            ))}
                            {nodeLocs.length === 0 && (
                              <span className="px-2 py-0.5 rounded bg-white/[0.05] text-[#9AA0A6] text-[10.5px]">
                                Server only
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[#C4C7C5]">
                            <span>
                              Format: <strong className="text-white">{m.format.toUpperCase()}</strong>
                            </span>
                            {m.architecture && (
                              <span>
                                Arch: <strong className="text-white">{m.architecture}</strong>
                              </span>
                            )}
                            {m.parameter_count && (
                              <span>
                                Params: <strong className="text-white">{m.parameter_count}</strong>
                              </span>
                            )}
                            {m.quantization && (
                              <span>
                                Quant: <strong className="text-white">{m.quantization}</strong>
                              </span>
                            )}
                            <span className="tabular-nums">
                              Actual size:{' '}
                              <strong className={m.size_matches === false ? 'text-amber-300' : 'text-white'}>
                                {fileExists === false ? '0 B (missing)' : formatBytes(actualBytes)}
                              </strong>
                              {m.size_bytes > 0 && fileExists && m.size_matches === false && (
                                <span className="text-amber-300"> (DB: {formatBytes(m.size_bytes)})</span>
                              )}
                            </span>
                            <span className="capitalize">
                              Status: <strong className="text-white">{m.status.replace(/_/g, ' ')}</strong>
                            </span>
                          </div>

                          <p className="text-[11px] font-mono text-[#8E918F] break-all">
                            File: {m.original_filename || m.storage_key} · Key: {m.storage_key}
                            {m.outside_webroot ? ' · Private outside webroot' : ''}
                          </p>

                          {compat?.warning && (
                            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-400/25 text-[11.5px] text-amber-100 flex items-start gap-2">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-300" />
                              <span>{compat.warning}</span>
                            </div>
                          )}

                          {liveIntegrity && (
                            <div
                              className={`p-2 rounded-lg text-[11.5px] flex flex-wrap items-center gap-2 ${
                                liveIntegrity.ok
                                  ? 'bg-emerald-500/10 border border-emerald-400/20 text-emerald-200'
                                  : 'bg-red-500/10 border border-red-400/20 text-red-200'
                              }`}
                            >
                              {liveIntegrity.ok ? (
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              ) : (
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span>{liveIntegrity.message}</span>
                              {liveIntegrity.actual_sha256 && (
                                <span className="font-mono text-[10.5px] opacity-85">
                                  SHA-256: {liveIntegrity.actual_sha256.slice(0, 16)}…
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Action Buttons Row */}
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06]">
                        <button
                          type="button"
                          disabled={!downloadReady || preparingLinkId === m.id || isThisDownloading}
                          onClick={() => handleDownloadToDevice(m)}
                          title={
                            !downloadReady
                              ? 'File is missing on server disk — cannot download'
                              : 'Generate a 15-minute signed HTTPS download link for your phone or PC Downloads folder'
                          }
                          className="h-9 px-3.5 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] disabled:bg-white/[0.08] disabled:text-[#6E7275] disabled:cursor-not-allowed text-white text-[12px] font-semibold inline-flex items-center gap-1.5"
                        >
                          {preparingLinkId === m.id || isThisDownloading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {preparingLinkId === m.id
                              ? 'Preparing link…'
                              : isThisDownloading
                              ? `Downloading (${deviceDl?.percent}%)`
                              : 'DOWNLOAD TO THIS DEVICE'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setInfoModel(m)}
                          className="h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-[#E3E3E3] text-[12px] inline-flex items-center gap-1.5"
                        >
                          <Info className="w-3.5 h-3.5" />
                          <span>File info</span>
                        </button>

                        <button
                          type="button"
                          disabled={isThisVerifying}
                          onClick={() => handleVerifyIntegrity(m)}
                          className="h-9 px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 text-emerald-200 text-[12px] inline-flex items-center gap-1.5"
                        >
                          {isThisVerifying ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>{isThisVerifying ? 'Verifying…' : 'Verify integrity'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleInspectGguf(m)}
                          className="h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-[#E3E3E3] text-[12px] whitespace-nowrap"
                        >
                          Inspect GGUF
                        </button>

                        <button
                          type="button"
                          onClick={() => handleValidate(m)}
                          className="h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-[#E3E3E3] text-[12px] inline-flex items-center gap-1.5"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Compat</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setTab('nodes')}
                          className="h-9 px-3 rounded-lg bg-[#2F6FED]/15 hover:bg-[#2F6FED]/25 text-[#A8C7FA] text-[12px] whitespace-nowrap"
                        >
                          Nodes / Devices
                        </button>

                        <button
                          type="button"
                          disabled={isInUse}
                          onClick={() => setConfirmDelete(m)}
                          title={
                            isInUse
                              ? `Cannot remove while in use: ${(m.in_use_reasons || []).join('; ')}`
                              : 'Remove server copy permanently'
                          }
                          className="h-9 px-3 rounded-lg bg-red-500/10 hover:bg-red-500/20 disabled:opacity-40 disabled:cursor-not-allowed text-red-300 text-[12px] inline-flex items-center gap-1.5 ml-auto"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove server copy</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Models detected directly on Windows Node (no duplicate registration needed) */}
            {nodeDetectedModels.length > 0 && (
              <div className="p-4 sm:p-5 rounded-2xl bg-[#1E1F20] border border-[#2F6FED]/30 space-y-3">
                <div>
                  <h3 className="text-[14px] font-semibold text-white flex items-center gap-2">
                    <Laptop className="w-4 h-4 text-[#A8C7FA]" />
                    <span>Detected on Connected Nodes (Windows &amp; Android)</span>
                  </h3>
                  <p className="text-[12px] text-[#9AA0A6] mt-0.5">
                    These <code className="font-mono">.gguf</code> files were auto-detected inside <code className="font-mono">models\</code> (Windows) or <code className="font-mono">~/hambak-ai/models/</code> (Android Termux) via heartbeat.
                  </p>
                </div>
                <div className="divide-y divide-white/[0.06] rounded-xl bg-[#131314] border border-white/[0.08] overflow-hidden">
                  {nodeDetectedModels.map((nm) => (
                    <div key={`${nm.node_id}-${nm.filename}`} className="p-3.5 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      <div className="min-w-0">
                        <p className="font-mono text-white truncate">{nm.filename}</p>
                        <p className="text-[11px] text-[#8E918F]">
                          Node: {nm.node_name} ({nm.node_status})
                          {nm.size_mb != null ? ` · ${nm.size_mb.toFixed(1)} MB` : ''}
                          {nm.architecture ? ` · ${nm.architecture}` : ''}
                          {nm.quantization ? ` · ${nm.quantization}` : ''}
                        </p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10.5px] font-medium ${
                          nm.is_mmproj
                            ? 'bg-red-500/15 text-red-200'
                            : 'bg-emerald-500/15 text-emerald-200'
                        }`}
                      >
                        {nm.is_mmproj ? 'Vision projector (not standalone)' : 'Detected on node'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {report && (
              <div className="p-5 rounded-2xl bg-[#1E1F20] border border-white/[0.1] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[14px] font-semibold text-white">
                    Compatibility report: {report.model.name}
                  </p>
                  <button
                    type="button"
                    onClick={() => setReport(null)}
                    className="p-1 text-[#8E918F] hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-[12.5px] text-[#C4C7C5]">
                  Status: <strong className="text-white capitalize">{report.report.compatibility_status.replace(/_/g, ' ')}</strong> · Estimated memory needed: <strong className="text-white tabular-nums">{report.report.estimated_ram_mb} MB</strong> (incl. KV cache &amp; OS headroom)
                </p>
                <p className="text-[12.5px] text-[#9AA0A6]">{report.report.reason}</p>
              </div>
            )}
          </div>
        )}

        {/* TAB: ZERO-CLOUD-COMPUTE BROWSER RUNTIME (WebLLM) */}
        {tab === 'browser' && (
          <StudioBrowserRuntimePanel
            models={models}
            onRefresh={onRefresh}
            onJumpToChat={onJumpToChat}
          />
        )}

        {/* TAB 1B: LIVE MODEL DOWNLOADER */}
        {tab === 'hardware' && <StudioHardwareChecker models={models} />}

        {tab === 'download' && (
          <div className="space-y-5">
            {/* Search Hugging Face GGUF Hub */}
            <div className="p-5 sm:p-6 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-4">
              <div>
                <h3 className="text-[15px] font-semibold text-white">Download live from Hugging Face Hub (GGUF)</h3>
                <p className="text-[12.5px] text-[#9AA0A6] mt-1">
                  Search any parameter size (3B, 7B, 14B, 32B, 70B+) and stream straight to private server storage with SHA-256 verification. Set <code className="font-mono">HF_TOKEN</code> in server <code className="font-mono">.env</code> for gated/private repos.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#8E918F] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={hubQuery}
                    onChange={(e) => setHubQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleHubSearch()}
                    placeholder="Search models (e.g. llama 3.2 3b, qwen2.5 coder, deepseek)..."
                    className="w-full h-10 pl-10 pr-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                  />
                </div>
                <button
                  type="button"
                  disabled={hubSearching}
                  onClick={() => handleHubSearch()}
                  className="h-10 px-5 rounded-full bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[13px] font-medium disabled:opacity-40"
                >
                  {hubSearching ? 'Searching...' : 'Search'}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {['Llama-3.2-3B-Instruct-GGUF', 'Qwen2.5-Coder-7B-GGUF', 'DeepSeek-Coder', 'Mistral-7B-Instruct-GGUF', 'Phi-3.5-mini-GGUF'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setHubQuery(preset);
                      handleHubSearch(preset);
                    }}
                    className="h-8 px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.1] text-[11.5px] text-[#C4C7C5]"
                  >
                    {preset}
                  </button>
                ))}
              </div>

              {hubResults.length > 0 && (
                <div className="divide-y divide-white/[0.06] rounded-xl bg-[#131314] border border-white/[0.08] overflow-hidden">
                  {hubResults.map((repo) => (
                    <div key={repo.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[13px] font-mono text-white truncate">{repo.id}</p>
                        <p className="text-[11px] text-[#8E918F] tabular-nums">
                          {repo.downloads.toLocaleString()} downloads · {repo.likes.toLocaleString()} likes
                          {repo.gated ? ' · gated (needs HF_TOKEN)' : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleOpenRepo(repo.id)}
                        className="h-8 px-3.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-white text-[12px] shrink-0"
                      >
                        View files
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {selectedRepo && (
                <div className="rounded-xl bg-[#131314] border border-white/[0.1] overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center justify-between">
                    <span className="text-[12.5px] font-mono text-white truncate">Files in {selectedRepo}</span>
                    <button type="button" onClick={() => setSelectedRepo(null)} className="text-[#8E918F] hover:text-white">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {repoFiles.length === 0 ? (
                    <p className="p-4 text-[12px] text-[#8E918F]">No compatible .gguf/.safetensors/.onnx files found at repo root.</p>
                  ) : (
                    <div className="divide-y divide-white/[0.06] max-h-64 overflow-y-auto">
                      {repoFiles.map((f) => (
                        <div key={f.path} className="px-4 py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-[12px] font-mono text-white truncate">{f.path}</p>
                            <p className="text-[11px] text-[#8E918F] tabular-nums">{formatBytes(f.size_bytes)}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleStartLiveDownload(f.download_url, f.path.replace(/\.[^.]+$/, ''), f.size_bytes)
                            }
                            className="h-8 px-3 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[12px] inline-flex items-center gap-1.5 shrink-0"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Direct HTTPS Model URL Pull */}
            <div className="p-5 sm:p-6 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-3">
              <h3 className="text-[14.5px] font-semibold text-white">Or pull from a direct HTTPS model URL</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  value={directUrl}
                  onChange={(e) => setDirectUrl(e.target.value)}
                  placeholder="https://.../model.gguf"
                  className="sm:col-span-2 h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[12.5px] font-mono text-white"
                />
                <input
                  value={directName}
                  onChange={(e) => setDirectName(e.target.value)}
                  placeholder="Display name (optional)"
                  className="h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[12.5px] text-white"
                />
              </div>
              <button
                type="button"
                disabled={!directUrl.trim()}
                onClick={() => handleStartLiveDownload(directUrl.trim(), directName.trim() || undefined)}
                className="h-9 px-4 rounded-full bg-[#2E3033] hover:bg-[#3A3C40] disabled:opacity-40 text-white text-[12.5px] inline-flex items-center gap-2"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Start URL download</span>
              </button>
            </div>

            {/* Active & Recent Download Queue */}
            <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.08]">
                <h3 className="text-[13.5px] font-semibold text-white">Live download queue</h3>
              </div>
              {downloadJobs.length === 0 ? (
                <p className="p-5 text-[13px] text-[#9AA0A6]">No downloads started yet.</p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {downloadJobs.map((job) => (
                    <div key={job.id} className="p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-white truncate">{job.model_name}</p>
                          <p className="text-[11px] font-mono text-[#8E918F] truncate">
                            {job.status} · {formatBytes(job.downloaded_bytes)}
                            {job.total_bytes > 0 ? ` / ${formatBytes(job.total_bytes)}` : ''}
                            {job.speed_mbps > 0 && job.status === 'downloading' ? ` · ${job.speed_mbps} MB/s` : ''}
                          </p>
                        </div>
                        {(job.status === 'queued' || job.status === 'downloading') && (
                          <button
                            type="button"
                            onClick={() => handleCancelDownload(job.id)}
                            className="h-8 px-3 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-300 text-[12px]"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                      {(job.status === 'downloading' || job.status === 'verifying' || job.status === 'completed') && (
                        <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                          <div
                            className={`h-full transition-all duration-200 ${
                              job.status === 'completed' ? 'bg-emerald-500' : 'bg-[#2F6FED]'
                            }`}
                            style={{ width: `${job.percent}%` }}
                          />
                        </div>
                      )}
                      {job.error_message && (
                        <p className="text-[11.5px] text-red-300">{job.error_message}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: CHUNKED UPLOAD WIZARD */}
        {tab === 'upload' && (
          <div className="p-5 sm:p-6 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold text-white">Resumable parallel chunked model upload</h3>
                <p className="text-[12.5px] text-[#9AA0A6] mt-1">
                  Uses safe {chunkSizeMb} MB chunks (prevents cPanel 60s input timeouts), live byte-level speed &amp; ETA, automatic retries, and full resume. Accepted: {(hosting?.accepted_extensions || ['gguf', 'safetensors', 'onnx', 'json', 'txt', 'model', 'bin']).join(', ')}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const seed = selectedFile?.name
                    ? selectedFile.name.replace(/\.(gguf|safetensors|onnx|bin)$/i, '').replace(/[-_]?q\d.*$/i, '')
                    : 'Qwen2.5-Coder-7B-Instruct-GGUF';
                  setHubQuery(seed);
                  setTab('download');
                  handleHubSearch(seed);
                }}
                className="h-9 px-3.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/25 text-emerald-200 text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Pull server-to-server (faster)</span>
              </button>
            </div>

            {selectedFile && selectedFile.size > 500 * 1024 * 1024 && (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-400/25 text-[12.5px] text-amber-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span>
                  <strong>Tip for {formatBytes(selectedFile.size)} models:</strong> Browser uploads depend on your phone/ISP uplink speed. If this file is on Hugging Face, <strong>Download live</strong> pulls it straight to your server datacenter in minutes instead of hours.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const seed = selectedFile.name.replace(/\.(gguf|safetensors|onnx|bin)$/i, '').replace(/[-_]?q\d.*$/i, '');
                    setHubQuery(seed);
                    setTab('download');
                    handleHubSearch(seed);
                  }}
                  className="h-8 px-3 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 text-[12px] font-medium shrink-0"
                >
                  Open Download live
                </button>
              </div>
            )}

            {/* Incomplete / Resumable Sessions */}
            {incompleteUploads.length > 0 && (
              <div className="rounded-xl bg-[#131314] border border-white/[0.1] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center justify-between">
                  <span className="text-[12.5px] font-medium text-white">
                    Incomplete uploads on server ({incompleteUploads.length})
                  </span>
                  <button
                    type="button"
                    onClick={loadIncompleteUploads}
                    className="text-[11.5px] text-[#A8C7FA] hover:underline"
                  >
                    Refresh
                  </button>
                </div>
                <div className="divide-y divide-white/[0.06] max-h-48 overflow-y-auto">
                  {incompleteUploads.map((u) => {
                    const matchesSelected =
                      selectedFile &&
                      selectedFile.size === u.expected_size_bytes &&
                      selectedFile.name === u.target_name;
                    return (
                      <div key={u.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                        <div className="min-w-0">
                          <p className="text-white font-medium truncate">
                            {u.model_name}{' '}
                            <span className="text-[#8E918F] font-mono text-[11px]">({u.id.slice(0, 12)})</span>
                          </p>
                          <p className="text-[11px] text-[#9AA0A6] tabular-nums">
                            {formatBytes(u.uploaded_bytes)} / {formatBytes(u.expected_size_bytes)} · {u.received_count}/{u.chunk_count} chunks ({Math.round(u.chunk_size_bytes / 1048576)} MB each) · {u.percent}%
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {matchesSelected && !uploading && (
                            <button
                              type="button"
                              onClick={() => {
                                setResumeTargetId(u.id);
                                startChunkedUpload(u.id);
                              }}
                              className="h-7 px-3 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[11.5px] font-medium"
                            >
                              Resume
                            </button>
                          )}
                          {!uploading && (
                            <button
                              type="button"
                              onClick={() => handleDiscardUpload(u.id)}
                              className="h-7 px-2.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-300 text-[11.5px]"
                            >
                              Discard
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5 sm:col-span-2">
                <span className="text-[12px] text-[#C4C7C5]">Model file</span>
                <input
                  type="file"
                  accept=".gguf,.safetensors,.onnx,.json,.txt,.model,.bin"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setSelectedFile(f);
                    if (f && !modelName) setModelName(f.name.replace(/\.[^.]+$/, ''));
                    if (f) {
                      const match = incompleteUploads.find(
                        (u) => u.target_name === f.name && u.expected_size_bytes === f.size && u.received_count > 0
                      );
                      setResumeTargetId(match ? match.id : null);
                    } else {
                      setResumeTargetId(null);
                    }
                  }}
                  className="block w-full text-[12.5px] text-[#C4C7C5] file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-[#2E3033] file:text-white hover:file:bg-[#3A3C40]"
                />
                {selectedFile && (
                  <p className="text-[11.5px] text-[#8E918F] tabular-nums">
                    Selected: {selectedFile.name} · {formatBytes(selectedFile.size)}
                    {resumeTargetId && (
                      <span className="ml-2 text-[#A8C7FA]">
                        · Matching incomplete session found — click Resume below to skip saved chunks
                      </span>
                    )}
                  </p>
                )}
              </label>

              <label className="space-y-1.5">
                <span className="text-[12px] text-[#C4C7C5]">Chunk size (lower prevents timeouts on slow links)</span>
                <select
                  value={chunkSizeMb}
                  disabled={uploading}
                  onChange={(e) => setChunkSizeMb(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                >
                  <option value={1}>1 MB (slow / mobile uplink)</option>
                  <option value={2}>2 MB (recommended — safe under 60s)</option>
                  <option value={4}>4 MB (broadband)</option>
                  <option value={8}>8 MB (fast fiber)</option>
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-[12px] text-[#C4C7C5]">Parallel chunk streams</span>
                <select
                  value={concurrency}
                  disabled={uploading}
                  onChange={(e) => setConcurrency(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                >
                  <option value={1}>1x (gentle / unstable network)</option>
                  <option value={2}>2x (balanced)</option>
                  <option value={3}>3x (recommended — faster throughput)</option>
                  <option value={4}>4x (max speed)</option>
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-[12px] text-[#C4C7C5]">Display name</span>
                <input
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  placeholder="e.g. Qwen2.5 Coder 7B Q4_K_M"
                  className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white focus:outline-none focus:border-white/[0.25]"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-[12px] text-[#C4C7C5]">Architecture (optional)</span>
                <input
                  value={architecture}
                  onChange={(e) => setArchitecture(e.target.value)}
                  placeholder="e.g. qwen2, llama, codellama"
                  className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white focus:outline-none focus:border-white/[0.25]"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-[12px] text-[#C4C7C5]">Parameters (any size — no cap)</span>
                <input
                  value={paramCount}
                  onChange={(e) => setParamCount(e.target.value)}
                  placeholder="e.g. 7B, 14B, 32B, 70B, 405B+"
                  className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white focus:outline-none focus:border-white/[0.25]"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-[12px] text-[#C4C7C5]">Quantization</span>
                <input
                  value={quantization}
                  onChange={(e) => setQuantization(e.target.value)}
                  placeholder="e.g. Q4_K_M, Q5_K_M, FP16"
                  className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white focus:outline-none focus:border-white/[0.25]"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-[12px] text-[#C4C7C5]">Context length</span>
                <input
                  type="number"
                  value={contextLength}
                  onChange={(e) => setContextLength(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white focus:outline-none focus:border-white/[0.25]"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-[12px] text-[#C4C7C5]">Licence</span>
                <input
                  value={licence}
                  onChange={(e) => setLicence(e.target.value)}
                  placeholder="e.g. Apache-2.0, MIT"
                  className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white focus:outline-none focus:border-white/[0.25]"
                />
              </label>
            </div>

            {uploading && (
              <div className="space-y-2 p-4 rounded-xl bg-[#131314] border border-white/[0.08]">
                <div className="h-2.5 rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full bg-[#2F6FED] transition-all duration-150"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#C4C7C5] tabular-nums">
                  <span>
                    <strong className="text-white">{progress}%</strong> · {formatBytes(uploadBytesDone)} / {formatBytes(selectedFile?.size || 0)}
                    {totalChunkCount > 0 ? ` · ${completedChunkCount}/${totalChunkCount} chunks` : ''}
                  </span>
                  <span>
                    {uploadSpeedBps > 0 ? `${formatBytes(uploadSpeedBps)}/s` : 'connecting…'} · {formatEta(uploadEtaSec)}
                    {activeChunkCount > 0 ? ` · ${activeChunkCount} active` : ''}
                  </span>
                </div>
                <p className="text-[11.5px] text-[#9AA0A6]">{uploadStatus}</p>
                {uploadSpeedBps > 0 && uploadSpeedBps < 400 * 1024 && (selectedFile?.size || 0) > 1024 * 1024 * 1024 && (
                  <p className="text-[11.5px] text-amber-200 pt-1">
                    Your uplink speed is currently ~{formatBytes(uploadSpeedBps)}/s — uploading a {formatBytes(selectedFile?.size || 0)} file from this device will take hours. Consider <strong>Download live</strong> for direct server-to-server transfer from Hugging Face.
                  </p>
                )}
              </div>
            )}
            {!uploading && uploadStatus && (
              <p className="text-[12.5px] text-emerald-300">{uploadStatus}</p>
            )}
            {uploadError && (
              <p className="text-[12.5px] text-red-300">{uploadError}</p>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              {resumeTargetId && !uploading && (
                <button
                  type="button"
                  disabled={!selectedFile}
                  onClick={() => startChunkedUpload(resumeTargetId)}
                  className="h-10 px-5 rounded-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-[13px] font-medium flex items-center gap-2 transition"
                >
                  <Play className="w-4 h-4" />
                  <span>Resume saved upload</span>
                </button>
              )}
              <button
                type="button"
                disabled={!selectedFile || uploading}
                onClick={() => startChunkedUpload(null)}
                className="h-10 px-5 rounded-full bg-[#2F6FED] hover:bg-[#3B7BFA] disabled:opacity-40 text-white text-[13px] font-medium flex items-center gap-2 transition"
              >
                <Upload className="w-4 h-4" />
                <span>{resumeTargetId ? 'Start new upload' : 'Start chunked upload'}</span>
              </button>
              {uploading && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !paused;
                      setPaused(next);
                      pausedRef.current = next;
                    }}
                    className="h-10 px-4 rounded-full bg-[#2E3033] text-white text-[12.5px] flex items-center gap-1.5"
                  >
                    {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    <span>{paused ? 'Resume' : 'Pause'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      cancelledRef.current = true;
                      activeControllersRef.current.forEach((c) => {
                        try {
                          c.abort();
                        } catch {
                          // ignore
                        }
                      });
                    }}
                    className="h-10 px-4 rounded-full bg-red-500/15 text-red-300 text-[12.5px]"
                  >
                    Stop (keep progress)
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: RUNTIME NODES */}
        {tab === 'nodes' && (
          <div className="space-y-5">
            <div className="p-5 sm:p-6 rounded-2xl bg-[#1E1F20] border border-emerald-400/20 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-[15px] font-semibold text-white">HAMBAK Private AI Node — Windows CPU Kit</h3>
                <p className="text-[12.5px] text-[#9AA0A6]">
                  Runs <code className="font-mono">llama.cpp</code> CPU-only on your Windows PC with zero GPU and zero open router ports. Serves both your laptop browser and Android phone via outbound HTTPS queue.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadNodeKit}
                className="h-10 px-4 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-[12.5px] font-medium inline-flex items-center gap-2 shrink-0"
              >
                <Download className="w-4 h-4" />
                <span>Download Windows Kit (.zip)</span>
              </button>
            </div>

            <div className="p-5 sm:p-6 rounded-2xl bg-[#1E1F20] border border-[#3B7BFA]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-[15px] font-semibold text-white">HAMBAK Android AI Runtime — Termux ARM64 Kit</h3>
                <p className="text-[12.5px] text-[#9AA0A6]">
                  Runs <code className="font-mono">llama.cpp</code> natively on your Android phone (with NEON/DOTPROD/FP16 detection, SHA-256 GGUF downloads, offline chat on <code className="font-mono">127.0.0.1:8090</code>, and Studio sync). Zero paid APIs or laptop dependency.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadAndroidKit}
                className="h-10 px-4 rounded-full bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[12.5px] font-medium inline-flex items-center gap-2 shrink-0"
              >
                <Download className="w-4 h-4" />
                <span>Download Android Kit (.zip)</span>
              </button>
            </div>

            <form
              onSubmit={handleRegisterNode}
              className="p-5 sm:p-6 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-4"
            >
              <div>
                <h3 className="text-[15px] font-semibold text-white">Register runtime node</h3>
                <p className="text-[12.5px] text-[#9AA0A6] mt-1">
                  Recommended: choose <strong>HAMBAK Private AI Node (Windows CPU Pull Queue)</strong> so no public inbound port or GPU is required.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1.5">
                  <span className="text-[12px] text-[#C4C7C5]">Node name</span>
                  <input
                    required
                    value={nodeName}
                    onChange={(e) => setNodeName(e.target.value)}
                    placeholder="e.g. CEO Windows PC (CPU)"
                    className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                  />
                </label>

                <label className="space-y-1.5">
                  <span className="text-[12px] text-[#C4C7C5]">Runtime adapter</span>
                  <select
                    value={nodeType}
                    onChange={(e) => setNodeType(e.target.value as StudioNode['runtime_type'])}
                    className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                  >
                    <option value="llama_cpp_pull">HAMBAK Private AI Node (Windows CPU Pull Queue)</option>
                    <option value="llama_cpp">llama.cpp (Direct Inbound URL)</option>
                    <option value="ollama">Ollama (Direct Inbound URL)</option>
                    <option value="vllm">vLLM (Linux/CUDA GPU)</option>
                    <option value="browser_webllm">Browser WebLLM (This Device WebGPU)</option>
                    <option value="mock_test">Mock Test Adapter (UI test only)</option>
                  </select>
                </label>

                <label className="space-y-1.5">
                  <span className="text-[12px] text-[#C4C7C5]">Hosting mode</span>
                  <select
                    value={nodeMode}
                    onChange={(e) => setNodeMode(e.target.value as StudioNode['mode'])}
                    className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
                  >
                    <option value="local_runtime">Local Windows PC (CPU)</option>
                    <option value="vps_cpu">VPS CPU</option>
                    <option value="gpu">Dedicated GPU</option>
                  </select>
                </label>

                {nodeType !== 'mock_test' && nodeType !== 'browser_webllm' && nodeType !== 'llama_cpp_pull' && (
                  <label className="space-y-1.5">
                    <span className="text-[12px] text-[#C4C7C5]">Endpoint URL</span>
                    <input
                      value={nodeEndpoint}
                      onChange={(e) => setNodeEndpoint(e.target.value)}
                      placeholder="https://llm.internal.example"
                      className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white font-mono"
                    />
                  </label>
                )}
              </div>

              {nodeType !== 'browser_webllm' && nodeType !== 'llama_cpp_pull' && (
                <label className="flex items-center gap-2.5 text-[12.5px] text-[#C4C7C5]">
                  <input
                    type="checkbox"
                    checked={nodeExternal}
                    onChange={(e) => setNodeExternal(e.target.checked)}
                  />
                  <span>Mark as external API (blocked automatically when Private Local Models Only is ON)</span>
                </label>
              )}

              <button
                type="submit"
                className="h-10 px-5 rounded-full bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[13px] font-medium inline-flex items-center gap-2"
              >
                <Server className="w-4 h-4" />
                <span>Register node</span>
              </button>

              {oneTimeCred && (
                <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-400/25 space-y-2">
                  <p className="text-[12px] text-amber-200 font-medium">
                    One-time node credential — shown once only:
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={oneTimeCred}
                      onFocus={(e) => e.currentTarget.select()}
                      aria-label="One-time node credential"
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#131314] border border-white/[0.1] text-[12px] font-mono text-white select-all"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyToClipboard(oneTimeCred);
                        if (ok) {
                          setCopiedCred(true);
                          window.setTimeout(() => setCopiedCred(false), 1800);
                        } else {
                          setActionErr('Clipboard copy was blocked by this browser. Select the API key and copy manually.');
                        }
                      }}
                      className="h-9 px-3 rounded-lg bg-[#2E3033] hover:bg-[#3A3D41] text-white text-[12px] flex items-center gap-1.5 shrink-0"
                    >
                      {copiedCred ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedCred ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
              )}
            </form>

            <div className="rounded-2xl border border-white/[0.08] bg-[#1E1F20] overflow-hidden">
              {nodes.length === 0 ? (
                <p className="p-6 text-[13px] text-[#9AA0A6]">No runtime nodes registered yet.</p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {nodes.map((node) => {
                    const supportsBearer =
                      node.runtime_type === 'llama_cpp' ||
                      node.runtime_type === 'ollama' ||
                      node.runtime_type === 'vllm';
                    const hasBearer = Boolean(node.has_outbound_bearer);
                    const editingToken = tokenNodeId === node.id;
                    const adapterDesc =
                      node.endpoint_url ||
                      (node.runtime_type === 'llama_cpp_pull'
                        ? 'Outbound HTTPS pull queue (Windows CPU, no inbound port)'
                        : node.runtime_type === 'browser_webllm'
                        ? 'Runs in administrator browser via WebGPU'
                        : 'In-process UI test adapter');
                    return (
                      <div key={node.id} className="p-4 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-[13.5px] font-medium text-white">
                              {node.name}{' '}
                              <span className="text-[11.5px] font-normal text-[#8E918F]">
                                · {node.runtime_type === 'mock_test' ? 'Mock test only' : node.runtime_type} · {node.status}
                              </span>
                            </p>
                            <p className="text-[11.5px] font-mono text-[#8E918F] truncate mt-0.5">
                              {adapterDesc} · key {node.credential_hint || 'revoked'}
                              {supportsBearer ? ` · bearer ${hasBearer ? 'set' : 'none'}` : ''}
                            </p>
                            {node.last_heartbeat_at && (
                              <p className="text-[11px] text-[#8E918F] mt-0.5">
                                Last heartbeat: {node.last_heartbeat_at}
                                {node.runtime_version ? ` · ${node.runtime_version}` : ''}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0 flex-wrap">
                            {supportsBearer && node.status !== 'revoked' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTokenNodeId(editingToken ? null : node.id);
                                  setTokenDraft('');
                                }}
                                className={`h-8 px-3 rounded-lg text-[12px] inline-flex items-center gap-1.5 ${
                                  editingToken
                                    ? 'bg-[#2F6FED]/25 text-[#A8C7FA]'
                                    : 'bg-white/[0.06] hover:bg-white/[0.1] text-[#E3E3E3]'
                                }`}
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                <span>Token</span>
                              </button>
                            )}
                            {node.status !== 'revoked' && (
                              <button
                                type="button"
                                onClick={() => handleRotateNodeKey(node)}
                                className="h-8 px-3 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-[12px] text-amber-200 inline-flex items-center gap-1.5"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                <span>New Key</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleHealthCheck(node)}
                              className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-[12px] text-[#E3E3E3] inline-flex items-center gap-1.5"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>Health</span>
                            </button>
                            {node.status !== 'revoked' && (
                              <button
                                type="button"
                                onClick={() => handleRevokeNode(node)}
                                className="h-8 px-3 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-[12px] text-red-300"
                              >
                                Revoke
                              </button>
                            )}
                          </div>
                        </div>

                        {editingToken && supportsBearer && node.status !== 'revoked' && (
                          <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center gap-2">
                            <input
                              type="password"
                              value={tokenDraft}
                              onChange={(e) => setTokenDraft(e.target.value)}
                              placeholder={hasBearer ? 'Paste new bearer token to rotate…' : 'Paste outbound bearer token…'}
                              autoComplete="off"
                              className="flex-1 h-9 px-3 rounded-lg bg-[#1E1F20] border border-white/[0.1] text-[12.5px] text-white font-mono"
                            />
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={savingToken || !tokenDraft.trim()}
                                onClick={() => handleSaveNodeToken(node, false)}
                                className="h-9 px-3.5 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] disabled:opacity-40 text-white text-[12px] font-medium"
                              >
                                {savingToken ? 'Saving…' : 'Save token'}
                              </button>
                              {hasBearer && (
                                <button
                                  type="button"
                                  disabled={savingToken}
                                  onClick={() => handleSaveNodeToken(node, true)}
                                  className="h-9 px-3 rounded-lg bg-red-500/15 hover:bg-red-500/25 disabled:opacity-40 text-red-300 text-[12px]"
                                >
                                  Clear token
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* File Info Modal */}
        {infoModel && (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
            <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl bg-[#1E1F20] border border-white/[0.12] p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="text-[16px] font-semibold text-white break-words">{infoModel.name}</h4>
                  <p className="text-[11.5px] font-mono text-[#8E918F] mt-0.5">ID: {infoModel.id}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setInfoModel(null)}
                  className="p-1.5 rounded-lg text-[#9AA0A6] hover:text-white hover:bg-white/[0.08]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
                <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.08] space-y-1">
                  <p className="text-[#8E918F] text-[10.5px] uppercase tracking-wider">Original filename</p>
                  <p className="font-mono text-white break-all">{infoModel.original_filename || infoModel.storage_key}</p>
                </div>
                <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.08] space-y-1">
                  <p className="text-[#8E918F] text-[10.5px] uppercase tracking-wider">Disk status &amp; size</p>
                  <p className="text-white tabular-nums">
                    {infoModel.file_exists ? 'Present on server' : 'Missing on disk'} ·{' '}
                    {formatBytes(infoModel.actual_size_bytes || infoModel.size_bytes)}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.08] space-y-1 sm:col-span-2">
                  <p className="text-[#8E918F] text-[10.5px] uppercase tracking-wider">Server storage path</p>
                  <p className="font-mono text-white break-all">
                    {infoModel.storage_path || `${infoModel.storage_root || ''}/${infoModel.storage_key}`}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.08] space-y-1 sm:col-span-2">
                  <p className="text-[#8E918F] text-[10.5px] uppercase tracking-wider">Recorded SHA-256</p>
                  <p className="font-mono text-white break-all text-[11px]">
                    {integrityMap[infoModel.id]?.actual_sha256 || infoModel.checksum_sha256 || 'Not recorded'}
                  </p>
                </div>
              </div>

              {infoModel.gguf_inspection && (
                <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.08] space-y-1.5">
                  <p className="text-[#8E918F] text-[10.5px] uppercase tracking-wider">GGUF header inspection</p>
                  <pre className="text-[11px] font-mono text-[#C4C7C5] overflow-x-auto max-h-40">
                    {JSON.stringify(infoModel.gguf_inspection, null, 2)}
                  </pre>
                </div>
              )}

              {infoModel.download_job && (
                <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.08] text-[12px] text-[#C4C7C5]">
                  <p className="text-[#8E918F] text-[10.5px] uppercase tracking-wider mb-1">Linked download job</p>
                  <p className="font-mono text-[11.5px]">
                    {infoModel.download_job.id} · {infoModel.download_job.status} · {infoModel.download_job.percent ?? 0}%
                  </p>
                </div>
              )}

              {infoModel.download_ready && (
                <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.08] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[#8E918F] text-[10.5px] uppercase tracking-wider">
                      Optional: pull straight into Windows Node (PowerShell)
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          buildNodePullCmd(
                            infoModel.id,
                            infoModel.original_filename || `${infoModel.storage_key}`,
                            infoModel.actual_size_bytes || infoModel.size_bytes
                          ),
                          `pull_${infoModel.id}`
                        )
                      }
                      className="h-7 px-2.5 rounded-lg bg-[#2E3033] text-white text-[11px] inline-flex items-center gap-1"
                    >
                      {copiedPathKey === `pull_${infoModel.id}` ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedPathKey === `pull_${infoModel.id}` ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <code className="block text-[11px] font-mono text-[#A8C7FA] break-all">
                    {buildNodePullCmd(
                      infoModel.id,
                      infoModel.original_filename || `${infoModel.storage_key}`,
                      infoModel.actual_size_bytes || infoModel.size_bytes
                    )}
                  </code>
                </div>
              )}

              {infoModel.download_ready && (
                <div className="p-3 rounded-xl bg-[#131314] border border-white/[0.08] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[#8E918F] text-[10.5px] uppercase tracking-wider">
                      Download straight to Android phone (Termux)
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(buildAndroidPullCmd(infoModel.id), `android_pull_${infoModel.id}`)
                      }
                      className="h-7 px-2.5 rounded-lg bg-[#2E3033] text-white text-[11px] inline-flex items-center gap-1"
                    >
                      {copiedPathKey === `android_pull_${infoModel.id}` ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedPathKey === `android_pull_${infoModel.id}` ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <code className="block text-[11px] font-mono text-emerald-300 break-all">
                    {buildAndroidPullCmd(infoModel.id)}
                  </code>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setInfoModel(null)}
                  className="h-9 px-4 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-[#E3E3E3] text-[12.5px]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete confirmation modal */}
        {confirmDelete && (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-2xl bg-[#1E1F20] border border-red-400/25 p-6 space-y-4">
              <h4 className="text-[16px] font-semibold text-white">Remove server copy permanently?</h4>
              <p className="text-[13px] text-[#C4C7C5]">
                This permanently deletes <strong>{confirmDelete.name}</strong> ({formatBytes(confirmDelete.actual_size_bytes || confirmDelete.size_bytes)}) and its stored file from <code className="font-mono text-[11.5px]">{confirmDelete.storage_key}</code> on the server. Any copy already downloaded to your Windows PC or Android device will not be affected. This action is audit-logged and cannot be undone.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(null)}
                  className="h-9 px-4 rounded-lg bg-white/[0.06] text-[#E3E3E3] text-[12.5px]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(confirmDelete)}
                  className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[12.5px] font-medium"
                >
                  Confirm remove
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
