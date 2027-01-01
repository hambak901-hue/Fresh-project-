/**
 * @file src/lib/privateAiStudioApi.ts
 * Typed HTTP client for `/api/admin/ai/*` — HAMBAK Private AI & LLM Development Studio.
 * Uses the existing HAMBAK bearer token stored via `getStoredToken()`.
 */

import { getStoredToken } from './api';
import type {
  BrowserModelPrepReport,
  BrowserRuntimeCatalogEntry,
  CompatibilityReport,
  DeployReadiness,
  DeviceClass,
  DevicesOverviewResponse,
  DownloadJob,
  EnvKeyEntry,
  HacosBridgeStatus,
  HacosLocalTask,
  HardwareCompatibilityReport,
  HubModelFile,
  HubModelSummary,
  ModelIntegrityReport,
  ModelStorageAudit,
  RoutingInfo,
  RuntimeBinaryManifest,
  RuntimeRoutePreview,
  StagedWorkspaceFile,
  StudioAuditLog,
  StudioConversationSummary,
  StudioFileEntry,
  StudioInferenceJob,
  StudioKnowledgeHit,
  StudioKnowledgeSource,
  StudioMessage,
  StudioModel,
  StudioNode,
  StudioOverviewResponse,
  StudioRuntimeHealth,
  StudioSettings,
  StudioToolRun,
  StudioUploadSession,
  StudioUsageLogsResponse,
  UnregisteredNodeModel,
} from '../components/private-ai/types';

const BASE = '/api/admin/ai';

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    ...extra,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: authHeaders(
      init.body && !(init.body instanceof ArrayBuffer) && !(init.body instanceof Uint8Array) && !(init.body instanceof Blob)
        ? { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) }
        : (init.headers as Record<string, string> | undefined)
    ),
  });
  let payload: any = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    const errMsg = payload?.error || payload?.message || `Request failed (${res.status})`;
    const err = new Error(errMsg) as Error & { status?: number; code?: string };
    err.status = res.status;
    err.code = payload?.code;
    throw err;
  }
  return payload as T;
}

export const privateAiStudioApi = {
  getOverview: () => requestJson<StudioOverviewResponse>('/overview'),

  listModels: () =>
    requestJson<{
      success: boolean;
      models: StudioModel[];
      node_detected_models?: UnregisteredNodeModel[];
    }>('/models'),

  validateModel: (id: string) =>
    requestJson<{
      success: boolean;
      model: StudioModel;
      report: CompatibilityReport;
      hardware_report?: HardwareCompatibilityReport;
    }>(
      `/models/${encodeURIComponent(id)}/validate`,
      { method: 'POST' }
    ),

  deleteModel: (id: string) =>
    requestJson<{ success: boolean; deleted: boolean; id: string }>(
      `/models/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  initUpload: (body: {
    target_name: string;
    model_name: string;
    expected_size_bytes: number;
    chunk_size_bytes?: number;
    expected_sha256?: string | null;
  }) =>
    requestJson<{ success: boolean; upload: StudioUploadSession }>('/uploads/init', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listUploads: () =>
    requestJson<{
      success: boolean;
      uploads: Array<
        StudioUploadSession & {
          received_count: number;
          percent: number;
          updated_at?: string;
        }
      >;
    }>('/uploads'),

  cancelUpload: (uploadId: string) =>
    requestJson<{ success: boolean; cancelled: boolean; upload_id: string }>(
      `/uploads/${encodeURIComponent(uploadId)}`,
      { method: 'DELETE' }
    ),

  uploadChunk: (
    uploadId: string,
    chunkNo: number,
    chunkBlob: Blob,
    signal?: AbortSignal,
    onProgress?: (loadedBytes: number, totalBytes: number) => void
  ) =>
    new Promise<{
      success: boolean;
      upload_id: string;
      chunk_no: number;
      chunk_bytes?: number;
      received_chunks: number;
      chunk_count: number;
      uploaded_bytes: number;
      server_write_ms?: number;
    }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const url = `${BASE}/uploads/${encodeURIComponent(uploadId)}/chunks/${chunkNo}`;
      xhr.open('PUT', url, true);
      xhr.withCredentials = true;
      xhr.timeout = 120000;

      const hdrs = authHeaders({ 'Content-Type': 'application/octet-stream' }) as Record<string, string>;
      Object.entries(hdrs).forEach(([k, v]) => {
        if (v !== undefined && v !== null) xhr.setRequestHeader(k, String(v));
      });

      const onAbort = () => {
        try {
          xhr.abort();
        } catch {
          // ignore
        }
        reject(Object.assign(new Error('Upload aborted'), { name: 'AbortError', nonRetryable: true }));
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      const cleanup = () => {
        if (signal) signal.removeEventListener('abort', onAbort);
      };

      xhr.upload.onprogress = (ev) => {
        if (onProgress && ev.lengthComputable) {
          onProgress(ev.loaded, ev.total);
        }
      };

      xhr.onerror = () => {
        cleanup();
        reject(new Error(`Network error uploading chunk ${chunkNo + 1}`));
      };
      xhr.ontimeout = () => {
        cleanup();
        reject(new Error(`Chunk ${chunkNo + 1} timed out — try a smaller chunk size (1 MB or 2 MB).`));
      };
      xhr.onload = () => {
        cleanup();
        let payload: any = null;
        try {
          payload = JSON.parse(xhr.responseText || 'null');
        } catch {
          payload = null;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(payload);
          return;
        }
        const err: any = new Error(
          payload?.error || payload?.message || `Chunk ${chunkNo + 1} failed (HTTP ${xhr.status})`
        );
        err.status = xhr.status;
        if (xhr.status === 401 || xhr.status === 403 || xhr.status === 404 || xhr.status === 422) {
          err.nonRetryable = true;
        }
        reject(err);
      };

      xhr.send(chunkBlob);
    }),

  completeUpload: (
    uploadId: string,
    metadata: {
      architecture?: string;
      parameter_count?: string;
      quantization?: string;
      context_length?: number;
      licence?: string;
    }
  ) =>
    requestJson<{ success: boolean; model: StudioModel }>(
      `/uploads/${encodeURIComponent(uploadId)}/complete`,
      { method: 'POST', body: JSON.stringify(metadata) }
    ),

  listNodes: () => requestJson<{ success: boolean; nodes: StudioNode[] }>('/runtime/nodes'),

  listDevices: () => requestJson<DevicesOverviewResponse>('/devices'),

  previewRuntimeSelection: (body: {
    model_id?: string | null;
    node_id?: string | null;
    task_type?: string;
  }) =>
    requestJson<RuntimeRoutePreview>('/runtime/select', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getRuntimeBinaries: () =>
    requestJson<{ success: boolean } & RuntimeBinaryManifest>('/runtime/binaries'),

  registerNode: (body: {
    name: string;
    runtime_type: StudioNode['runtime_type'];
    mode: StudioNode['mode'];
    endpoint_url?: string;
    is_external_api?: boolean;
    device_class?: DeviceClass;
    is_always_on?: boolean;
  }) =>
    requestJson<{ success: boolean; node: StudioNode; one_time_credential: string }>(
      '/runtime/nodes/register',
      { method: 'POST', body: JSON.stringify(body) }
    ),

  rotateNodeCredential: (id: string) =>
    requestJson<{ success: boolean; node: StudioNode; one_time_credential: string }>(
      `/runtime/nodes/${encodeURIComponent(id)}/rotate-key`,
      { method: 'POST' }
    ),

  sendNodeCommand: (
    id: string,
    payload: {
      command: 'load_model' | 'unload_model' | 'stop_runtime' | 'verify_model' | 'delete_model' | 'download_model';
      filename?: string;
      model_id?: string;
      confirm?: boolean;
      ctx_size?: number;
    }
  ) =>
    requestJson<{
      success: boolean;
      job: StudioInferenceJob;
      command: string;
      node_id: string;
      message?: string;
    }>(`/runtime/nodes/${encodeURIComponent(id)}/command`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  revokeNode: (id: string) =>
    requestJson<{ success: boolean; revoked: boolean; id: string }>(
      `/runtime/nodes/${encodeURIComponent(id)}/revoke`,
      { method: 'POST' }
    ),

  updateNodeBearer: (
    id: string,
    payload: { outbound_bearer_token?: string | null; clear?: boolean }
  ) =>
    requestJson<{ success: boolean; id: string; has_outbound_bearer: boolean; message?: string }>(
      `/runtime/nodes/${encodeURIComponent(id)}/token`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  getRuntimeHealth: (nodeId?: string) =>
    requestJson<{ success: boolean; health: StudioRuntimeHealth }>(
      nodeId ? `/runtime/health?node_id=${encodeURIComponent(nodeId)}` : '/runtime/health'
    ),

  listConversations: () =>
    requestJson<{ success: boolean; conversations: StudioConversationSummary[] }>('/conversations'),

  getConversation: (id: string) =>
    requestJson<{ success: boolean; conversation: StudioConversationSummary; messages: StudioMessage[] }>(
      `/conversations/${encodeURIComponent(id)}`
    ),

  deleteConversation: (id: string) =>
    requestJson<{ success: boolean; deleted: boolean }>(`/conversations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  sendChat: (body: {
    conversation_id?: string | null;
    message: string;
    mode?: string;
    model_id?: string | null;
    node_id?: string | null;
    system_prompt?: string | null;
  }) =>
    requestJson<{
      success: boolean;
      queued?: boolean;
      unavailable?: boolean;
      job_id?: string;
      node_name?: string;
      device_class?: DeviceClass | null;
      fallback_used?: boolean;
      routing?: RoutingInfo;
      citations?: StudioKnowledgeHit[];
      conversation_id: string;
      user_message: StudioMessage;
      assistant_message: StudioMessage;
    }>('/chat', { method: 'POST', body: JSON.stringify(body) }),

  listFiles: (dir = '') =>
    requestJson<{ success: boolean; dir: string; entries: StudioFileEntry[] }>(
      dir ? `/tools/files?dir=${encodeURIComponent(dir)}` : '/tools/files'
    ),

  readFile: (path: string, conversationId?: string | null) =>
    requestJson<{
      success: boolean;
      file: { path: string; size_bytes: number; content: string; read_only: boolean };
      tool_run_id: string;
    }>('/tools/read_file/propose', {
      method: 'POST',
      body: JSON.stringify({ path, conversation_id: conversationId || null }),
    }),

  proposePatch: (path: string, proposedContent: string, conversationId?: string | null) =>
    requestJson<{ success: boolean; tool_run: StudioToolRun; diff: string }>(
      '/tools/propose_patch/propose',
      {
        method: 'POST',
        body: JSON.stringify({
          path,
          proposed_content: proposedContent,
          conversation_id: conversationId || null,
        }),
      }
    ),

  inspectDbSchema: () =>
    requestJson<{
      success: boolean;
      read_only: boolean;
      tables: Array<{ table: string; columns: string[] }>;
    }>('/tools/inspect_db_schema/propose', { method: 'POST', body: JSON.stringify({}) }),

  listToolRuns: () => requestJson<{ success: boolean; tool_runs: StudioToolRun[] }>('/tool-runs'),

  decideToolRun: (id: string, decision: 'approved' | 'rejected') =>
    requestJson<{ success: boolean; tool_run: StudioToolRun }>(
      `/tool-runs/${encodeURIComponent(id)}/approve`,
      { method: 'POST', body: JSON.stringify({ decision }) }
    ),

  listKnowledgeSources: () =>
    requestJson<{ success: boolean; sources: StudioKnowledgeSource[] }>('/knowledge/sources'),

  decideKnowledgeSource: (id: string, status: 'approved' | 'rejected') =>
    requestJson<{ success: boolean; source: StudioKnowledgeSource }>(
      `/knowledge/sources/${encodeURIComponent(id)}/decision`,
      { method: 'POST', body: JSON.stringify({ status }) }
    ),

  reindexKnowledge: () =>
    requestJson<{ success: boolean; reindexed: number; sources: StudioKnowledgeSource[] }>(
      '/knowledge/reindex',
      { method: 'POST' }
    ),

  listAuditLogs: () => requestJson<{ success: boolean; logs: StudioAuditLog[] }>('/audit-logs'),

  updateSettings: (body: Partial<StudioSettings>) =>
    requestJson<{ success: boolean; settings: StudioSettings }>('/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  getEnvInventory: () =>
    requestJson<{ success: boolean; keys: EnvKeyEntry[]; deploy_readiness: DeployReadiness }>('/env-inventory'),

  getDeployStatus: () =>
    requestJson<{
      success: boolean;
      deploy_readiness: DeployReadiness;
      default_deploy_target: string;
      requests: StudioToolRun[];
    }>('/deploy/status'),

  requestDeploy: (body: { target: string; method: 'cpanel_api' | 'ftp' | 'sftp'; remote_path?: string }) =>
    requestJson<{ success: boolean; request: StudioToolRun; deploy_readiness: DeployReadiness }>('/deploy/request', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listStagedFiles: () =>
    requestJson<{ success: boolean; files: StagedWorkspaceFile[] }>('/workspace/files'),

  stageWorkspaceFile: (path: string, content: string) =>
    requestJson<{
      success: boolean;
      staged: { path: string; size_bytes: number; sha256: string; staged_at: string; live_file_modified: boolean };
    }>('/workspace/stage', {
      method: 'POST',
      body: JSON.stringify({ path, content }),
    }),

  getHacosBridge: () => requestJson<HacosBridgeStatus>('/hacos-bridge'),

  submitHacosBridgeRequest: (body: { department: string; prompt: string }) =>
    requestJson<{ success: boolean; request: StudioToolRun }>('/hacos-bridge/requests', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  searchHubModels: (q: string) =>
    requestJson<{ success: boolean; query: string; results: HubModelSummary[]; hf_token_configured: boolean }>(
      `/models/hub/search?q=${encodeURIComponent(q)}`
    ),

  listHubFiles: (repo: string) =>
    requestJson<{ success: boolean; repo: string; files: HubModelFile[] }>(
      `/models/hub/files?repo=${encodeURIComponent(repo)}`
    ),

  listDownloadJobs: () =>
    requestJson<{ success: boolean; jobs: DownloadJob[] }>('/models/downloads'),

  startModelDownload: (body: {
    url: string;
    model_name?: string;
    expected_size_bytes?: number;
    architecture?: string;
    parameter_count?: string;
    quantization?: string;
  }) =>
    requestJson<{ success: boolean; job: DownloadJob }>('/models/download', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  cancelModelDownload: (jobId: string) =>
    requestJson<{ success: boolean; cancelled: boolean; id: string }>(
      `/models/downloads/${encodeURIComponent(jobId)}/cancel`,
      { method: 'POST' }
    ),

  importGithub: (repo: string, path = '') =>
    requestJson<
      | {
          success: true;
          repo: string;
          type: 'dir';
          path: string;
          entries: Array<{ name: string; path: string; type: 'dir' | 'file'; size: number }>;
        }
      | {
          success: true;
          repo: string;
          type: 'file';
          path: string;
          name: string;
          size: number;
          content: string;
        }
    >('/import/github', {
      method: 'POST',
      body: JSON.stringify({ repo, path }),
    }),

  checkHardwareCompatibility: (params: {
    model_id?: string;
    params_b?: number | string;
    quantization?: string;
    context_length?: number;
    size_bytes?: number;
  } = {}) => {
    const qs = new URLSearchParams();
    if (params.model_id) qs.set('model_id', params.model_id);
    if (params.params_b !== undefined && params.params_b !== '') qs.set('params_b', String(params.params_b));
    if (params.quantization) qs.set('quantization', params.quantization);
    if (params.context_length) qs.set('context_length', String(params.context_length));
    if (params.size_bytes) qs.set('size_bytes', String(params.size_bytes));
    const q = qs.toString();
    return requestJson<{ success: boolean; compatibility: HardwareCompatibilityReport }>(
      q ? `/runtime/hardware-check?${q}` : '/runtime/hardware-check'
    );
  },

  prepareModelForBrowser: (modelId: string) =>
    requestJson<{
      success: boolean;
      model: StudioModel;
      preparation: BrowserModelPrepReport;
    }>(`/models/${encodeURIComponent(modelId)}/prepare-browser`, { method: 'POST' }),

  getBrowserRuntimeCatalog: () =>
    requestJson<{
      success: boolean;
      runtime: string;
      server_executes_inference: boolean;
      models: BrowserRuntimeCatalogEntry[];
      note: string;
    }>('/browser-runtime/catalog'),

  persistBrowserChatTurn: (body: {
    conversation_id?: string | null;
    mode?: string;
    user_message: string;
    assistant_message: string;
    model_id: string;
    device_label: string;
    token_count: number;
    latency_ms: number;
    tokens_per_sec?: number | null;
    ttft_ms?: number | null;
    stopped?: boolean;
  }) =>
    requestJson<{
      success: boolean;
      conversation_id: string;
      user_message: StudioMessage;
      assistant_message: StudioMessage;
    }>('/browser-runtime/messages', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listHacosLocalTasks: () =>
    requestJson<{
      success: boolean;
      enabled: boolean;
      execution_notice: string;
      tasks: HacosLocalTask[];
    }>('/hacos-bridge/local-tasks'),

  completeHacosLocalTask: (
    taskId: string,
    body: {
      response_text: string;
      model_id: string;
      device_label: string;
      token_count: number;
      latency_ms: number;
      tokens_per_sec?: number | null;
    }
  ) =>
    requestJson<{
      success: boolean;
      task_id: string;
      execution_source: 'browser_session_local';
      request: StudioToolRun;
    }>(`/hacos-bridge/local-tasks/${encodeURIComponent(taskId)}/complete`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  inspectGgufModel: (modelId: string) =>
    requestJson<{
      success: boolean;
      inspection: Record<string, unknown>;
      model: StudioModel;
      message?: string;
    }>(`/models/${encodeURIComponent(modelId)}/inspect-gguf`, { method: 'POST' }),

  getInferenceJob: (jobId: string) =>
    requestJson<{ success: boolean; job: StudioInferenceJob }>(
      `/jobs/${encodeURIComponent(jobId)}`
    ),

  cancelInferenceJob: (jobId: string) =>
    requestJson<{ success: boolean; cancelled: boolean; job_id: string }>(
      `/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: 'POST' }
    ),

  listUsageLogs: () => requestJson<StudioUsageLogsResponse>('/usage/logs'),

  syncHacosKnowledge: () =>
    requestJson<{
      success: boolean;
      scanned_hacos_docs: number;
      added: number;
      updated: number;
      unchanged_or_skipped: number;
      chunks_written: number;
      total_sources: number;
      total_chunks: number;
      sources: StudioKnowledgeSource[];
    }>('/knowledge/sync-hacos', { method: 'POST' }),

  searchKnowledge: (query: string, limit = 5) =>
    requestJson<{
      success: boolean;
      query: string;
      method: string;
      results: StudioKnowledgeHit[];
    }>('/knowledge/search', {
      method: 'POST',
      body: JSON.stringify({ query, limit }),
    }),

  addKnowledgeSource: (body: {
    title: string;
    content: string;
    source_type?: 'doc' | 'backend_php' | 'frontend_ts' | 'db_schema' | 'api_spec';
    source_key?: string;
  }) =>
    requestJson<{ success: boolean; source: StudioKnowledgeSource; chunks_created: number }>(
      '/knowledge/add',
      { method: 'POST', body: JSON.stringify(body) }
    ),

  extractFileForAnalysis: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch(`${BASE}/file-analysis/extract`, {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(),
      body: fd,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || data?.message || `File extraction failed (${res.status})`);
    }
    return data as {
      success: boolean;
      filename: string;
      extension: string;
      extraction_method: string;
      char_count: number;
      word_count: number;
      chunk_count: number;
      preview: string;
      text_excerpt: string;
    };
  },

  askWorkspace: (body: {
    module: 'coding' | 'file_analysis' | 'database' | 'api_dev' | 'debugging' | 'terminal';
    prompt: string;
    context?: string;
    model_id?: string | null;
    node_id?: string | null;
  }) =>
    requestJson<{
      success: boolean;
      status: string;
      queued: boolean;
      job_id?: string;
      node_name?: string;
      message?: string;
      routing?: RoutingInfo;
      citations?: StudioKnowledgeHit[];
    }>('/workspace/ask', { method: 'POST', body: JSON.stringify(body) }),

  getModelStorageAudit: () => requestJson<ModelStorageAudit>('/models/storage'),

  verifyModelIntegrity: (modelId: string) =>
    requestJson<ModelIntegrityReport>(`/models/${encodeURIComponent(modelId)}/verify-integrity`, {
      method: 'POST',
    }),

  createModelDownloadLink: (modelId: string) =>
    requestJson<{
      success: boolean;
      url: string;
      filename: string;
      size_bytes: number;
      checksum_sha256: string | null;
      expires_in_sec: number;
      expires_at_utc: string;
    }>(`/models/${encodeURIComponent(modelId)}/download-link`, {
      method: 'POST',
    }),

  downloadModelToDevice: async (
    modelId: string,
    fallbackFilename: string,
    opts?: {
      signal?: AbortSignal;
      expectedSizeBytes?: number;
      onProgress?: (p: {
        loadedBytes: number;
        totalBytes: number;
        percent: number;
        speedBps: number;
        status: string;
      }) => void;
    }
  ): Promise<{
    filename: string;
    sizeBytes: number;
    expectedSha256: string | null;
    computedSha256: string | null;
    checksumVerified: boolean | null;
    savedViaPicker?: boolean;
    downloadMethod: 'picker' | 'blob';
  }> => {
    const DEFAULT_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MiB — safely below LiteSpeed's ~500 MiB response cap
    const MIN_CHUNK_BYTES = 1024 * 1024; // 1 MiB floor when auto-halving on 413
    const MAX_CHUNK_RETRIES = 3;
    const downloadUrl = `${BASE}/models/${encodeURIComponent(modelId)}/download`;
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    const maxBlobBytes = isMobile ? 256 * 1024 * 1024 : 1024 * 1024 * 1024;
    const hintSize = Number(opts?.expectedSizeBytes || 0);

    const parseFilename = (res: Response): string => {
      let name = (res.headers.get('X-Model-Filename') || '').trim();
      if (!name) {
        const disp = res.headers.get('Content-Disposition') || '';
        const utf8Match = disp.match(/filename\*=UTF-8''([^;]+)/i);
        const plainMatch = disp.match(/filename="([^"]+)"/i);
        if (utf8Match?.[1]) {
          try {
            name = decodeURIComponent(utf8Match[1]);
          } catch {
            name = utf8Match[1];
          }
        } else if (plainMatch?.[1]) {
          name = plainMatch[1];
        }
      }
      return name || fallbackFilename || 'model.gguf';
    };

    const parseTotalBytes = (res: Response): number => {
      const cr = res.headers.get('Content-Range') || '';
      const crMatch = cr.match(/bytes\s+\d+-\d+\/(\d+)/i);
      if (crMatch?.[1]) {
        const n = Number(crMatch[1]);
        if (Number.isFinite(n) && n > 0) return n;
      }
      const xSize = Number(res.headers.get('X-Model-Size-Bytes') || 0);
      if (Number.isFinite(xSize) && xSize > 0) return xSize;
      const cl = Number(res.headers.get('Content-Length') || 0);
      if (Number.isFinite(cl) && cl > 0) return cl;
      return 0;
    };

    const parseErrorMessage = async (res: Response): Promise<string> => {
      let msg = `Download failed (${res.status})`;
      const ct = (res.headers.get('Content-Type') || '').toLowerCase();
      if (ct.includes('application/json')) {
        try {
          const err = await res.json();
          msg = err?.error || err?.message || msg;
        } catch {
          // keep default message
        }
      } else if (res.status === 413) {
        msg =
          'Server rejected the response size (HTTP 413). Use the chunked Android Termux or Windows PowerShell downloader in File Info.';
      } else {
        try {
          const text = (await res.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          if (text) msg = `Download failed (${res.status}): ${text.slice(0, 140)}`;
        } catch {
          // keep default message
        }
      }
      return msg;
    };

    const sleepWithAbort = (ms: number): Promise<void> =>
      new Promise((resolve, reject) => {
        if (opts?.signal?.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const timer = window.setTimeout(resolve, ms);
        const onAbort = () => {
          window.clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        opts?.signal?.addEventListener('abort', onAbort, { once: true });
      });

    const savePicker = (
      window as unknown as {
        showSaveFilePicker?: (options?: {
          suggestedName?: string;
          types?: Array<{ description: string; accept: Record<string, string[]> }>;
        }) => Promise<{
          createWritable: () => Promise<{
            write: (data: Uint8Array) => Promise<void>;
            close: () => Promise<void>;
            abort: () => Promise<void>;
          }>;
        }>;
      }
    ).showSaveFilePicker;

    // For large models (>128 MiB) on Chromium browsers with File System Access API,
    // open the Save dialog immediately while user activation is active so chunks stream
    // straight to disk with ~16 MiB RAM usage.
    let fileWritable: {
      write: (data: Uint8Array) => Promise<void>;
      close: () => Promise<void>;
      abort: () => Promise<void>;
    } | null = null;
    let savedViaPicker = false;

    if (typeof savePicker === 'function' && hintSize > 128 * 1024 * 1024) {
      const handle = await savePicker({
        suggestedName: fallbackFilename || 'model.gguf',
        types: [{ description: 'GGUF Model', accept: { 'application/octet-stream': ['.gguf'] } }],
      });
      fileWritable = await handle.createWritable();
      savedViaPicker = true;
    } else if (typeof savePicker !== 'function' && hintSize > maxBlobBytes) {
      throw new Error(
        `This model is ${(hintSize / (1024 ** 3)).toFixed(2)} GB — too large to buffer safely inside this browser's memory. Open File Info and use the resumable Android Termux or Windows PowerShell command (chunked HTTP Range, zero 413), or download from desktop Chrome/Edge.`
      );
    }

    const fetchRangeChunk = async (
      start: number,
      end: number
    ): Promise<Response> => {
      const headers: Record<string, string> = {
        ...authHeaders(),
        Range: `bytes=${start}-${end}`,
      };
      return fetch(downloadUrl, {
        method: 'GET',
        credentials: 'include',
        headers,
        signal: opts?.signal,
      });
    };

    const startedAt = Date.now();
    let offset = 0;
    let totalBytes = hintSize > 0 ? hintSize : 0;
    let chunkSize = DEFAULT_CHUNK_BYTES;
    let filename = fallbackFilename || 'model.gguf';
    let expectedSha256: string | null = null;
    const chunks: BlobPart[] = [];
    let lastReport = 0;

    try {
      while (true) {
        if (opts?.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        let res: Response | null = null;
        let lastErr: Error | null = null;

        for (let attempt = 1; attempt <= MAX_CHUNK_RETRIES; attempt++) {
          const rangeEnd = totalBytes > 0 ? Math.min(offset + chunkSize - 1, totalBytes - 1) : offset + chunkSize - 1;
          try {
            const candidate = await fetchRangeChunk(offset, rangeEnd);
            if (candidate.status === 413 && chunkSize > MIN_CHUNK_BYTES) {
              chunkSize = Math.max(MIN_CHUNK_BYTES, Math.floor(chunkSize / 2));
              lastErr = new Error('Server requested smaller chunk size (HTTP 413).');
              continue;
            }
            if ([429, 500, 502, 503, 504].includes(candidate.status) && attempt < MAX_CHUNK_RETRIES) {
              lastErr = new Error(`Transient HTTP ${candidate.status} on byte range ${offset}-${rangeEnd}`);
              await sleepWithAbort(700 * attempt);
              continue;
            }
            if (!candidate.ok && candidate.status !== 206) {
              throw new Error(await parseErrorMessage(candidate));
            }
            res = candidate;
            break;
          } catch (err: any) {
            if (err?.name === 'AbortError') throw err;
            lastErr = err instanceof Error ? err : new Error(String(err));
            if (attempt >= MAX_CHUNK_RETRIES) throw lastErr;
            await sleepWithAbort(700 * attempt);
          }
        }

        if (!res) {
          throw lastErr || new Error('Failed to fetch model chunk.');
        }

        if (offset === 0) {
          filename = parseFilename(res);
          const parsedTotal = parseTotalBytes(res);
          if (parsedTotal > 0) totalBytes = parsedTotal;
          const maxChunkHdr = Number(res.headers.get('X-Max-Chunk-Bytes') || 0);
          if (Number.isFinite(maxChunkHdr) && maxChunkHdr >= MIN_CHUNK_BYTES) {
            chunkSize = Math.min(chunkSize, Math.floor(maxChunkHdr));
          }
          const expectedShaRaw = (res.headers.get('X-Checksum-SHA256') || '').trim().toLowerCase();
          expectedSha256 = /^[a-f0-9]{64}$/.test(expectedShaRaw) ? expectedShaRaw : null;

          if (!fileWritable && totalBytes > maxBlobBytes) {
            throw new Error(
              `This model is ${(totalBytes / (1024 ** 3)).toFixed(2)} GB — too large to buffer safely inside this browser's memory. Open File Info and use the resumable Android Termux or Windows PowerShell command (chunked HTTP Range, zero 413), or download from desktop Chrome/Edge.`
            );
          }
        }

        const isFullResponse = res.status === 200;
        if (isFullResponse && offset > 0) {
          throw new Error('Server ignored Range header during resumed download; please retry.');
        }

        let chunkBytesRead = 0;
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              if (fileWritable) {
                await fileWritable.write(value);
              } else {
                chunks.push(value);
              }
              offset += value.byteLength;
              chunkBytesRead += value.byteLength;
              const now = Date.now();
              if (now - lastReport >= 120) {
                lastReport = now;
                const elapsedSec = Math.max(0.15, (now - startedAt) / 1000);
                opts?.onProgress?.({
                  loadedBytes: offset,
                  totalBytes,
                  percent: totalBytes > 0 ? Math.min(99, Math.round((offset / totalBytes) * 100)) : 0,
                  speedBps: offset / elapsedSec,
                  status: 'downloading',
                });
              }
            }
          }
        } else {
          const buf = new Uint8Array(await res.arrayBuffer());
          if (buf.byteLength > 0) {
            if (fileWritable) {
              await fileWritable.write(buf);
            } else {
              chunks.push(buf);
            }
            offset += buf.byteLength;
            chunkBytesRead += buf.byteLength;
          }
        }

        if (isFullResponse) break;
        if (totalBytes > 0 && offset >= totalBytes) break;
        if (chunkBytesRead === 0) {
          if (totalBytes > 0 && offset < totalBytes) {
            throw new Error(`Unexpected empty chunk at byte ${offset} of ${totalBytes}.`);
          }
          break;
        }
      }

      if (totalBytes > 0 && offset !== totalBytes) {
        throw new Error(`Incomplete download: received ${offset} of ${totalBytes} bytes.`);
      }

      let computedSha256: string | null = null;
      let checksumVerified: boolean | null = null;

      if (fileWritable) {
        await fileWritable.close();
        fileWritable = null;
      } else {
        const blob = new Blob(chunks, { type: 'application/octet-stream' });
        if (window.crypto?.subtle && blob.size > 0 && blob.size <= 256 * 1024 * 1024) {
          opts?.onProgress?.({
            loadedBytes: offset,
            totalBytes: totalBytes || offset,
            percent: 99,
            speedBps: offset / Math.max(0.15, (Date.now() - startedAt) / 1000),
            status: 'verifying',
          });
          const digest = await window.crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
          computedSha256 = Array.from(new Uint8Array(digest))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
          if (expectedSha256) {
            checksumVerified = computedSha256 === expectedSha256;
            if (!checksumVerified) {
              throw new Error(
                `Checksum mismatch! Expected ${expectedSha256.slice(0, 16)}…, got ${computedSha256.slice(0, 16)}…. Download was aborted for safety.`
              );
            }
          }
        }

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        window.setTimeout(() => a.remove(), 2000);
        window.setTimeout(() => URL.revokeObjectURL(url), 120000);
      }

      opts?.onProgress?.({
        loadedBytes: offset,
        totalBytes: totalBytes || offset,
        percent: 100,
        speedBps: offset / Math.max(0.15, (Date.now() - startedAt) / 1000),
        status: 'completed',
      });

      return {
        filename,
        sizeBytes: offset,
        expectedSha256,
        computedSha256,
        checksumVerified,
        savedViaPicker,
        downloadMethod: savedViaPicker ? 'picker' : 'blob',
      };
    } catch (err) {
      if (fileWritable) {
        try {
          await fileWritable.abort();
        } catch {
          // ignore abort errors
        }
      }
      throw err;
    }
  },

  downloadNodeKit: async () => {
    const res = await fetch(`${BASE}/node-kit/download`, {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || err?.message || `Download failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hambak-private-ai-node-windows.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  downloadAndroidKit: async () => {
    const res = await fetch(`${BASE}/android-kit/download`, {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || err?.message || `Download failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hambak-android-ai-node-v1.2.2.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};

