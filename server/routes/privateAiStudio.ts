/**
 * @file server/routes/privateAiStudio.ts
 * Express preview router for `/api/admin/ai/*` — HAMBAK Private AI & LLM Development Studio.
 *
 * Security & architecture guarantees:
 * - Strictly superadmin-only (rejects customer, agent, support, staff with 403).
 * - Separates UI, private model storage (`tmp/private_ai_models`), registry, runtime adapter, and tools.
 * - Never fakes inference: default state is honest Shared Hosting / Disconnected Runtime Mode.
 * - Mock Test Adapter is explicitly labelled `is_mock: true` and only usable when toggled on.
 * - When `private_local_models_only` is enabled, external API nodes are strictly rejected.
 * - Controlled file explorer & reader are confined strictly to allowlisted project roots and block secrets/.env.
 */

import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync } from 'child_process';
import { db } from '../db/database.js';
import { parseToken } from './auth.js';

export const privateAiStudioRouter = express.Router();

const PROJECT_ROOT = path.resolve(process.cwd());
const PRIVATE_STORAGE_ROOT = path.resolve(PROJECT_ROOT, 'tmp', 'private_ai_models');
const STATE_FILE = path.resolve(PROJECT_ROOT, 'tmp', 'private_ai_studio_state.json');

const ALLOWED_FORMATS = ['gguf', 'safetensors', 'onnx', 'hf'];
const ALLOWED_EXTENSIONS = ['gguf', 'safetensors', 'onnx', 'json', 'txt', 'model', 'bin'];
const ALLOWLISTED_ROOTS = [
  'src/pages',
  'src/components',
  'src/lib',
  'src/types',
  'src/context',
  'server/routes',
  'server/services',
  'server/db',
  'backend/controllers',
  'backend/services',
  'backend/core',
  'backend/database/migrations',
  'docs',
];
const STAGE_WORKSPACE_ROOT = path.resolve(PROJECT_ROOT, 'tmp', 'ai_studio_workspace');
const CPANEL_FTP_KEYS = [
  'CPANEL_HOST',
  'CPANEL_USER',
  'CPANEL_API_TOKEN',
  'CPANEL_PORT',
  'FTP_HOST',
  'FTP_USER',
  'FTP_PASSWORD',
  'FTP_PORT',
  'FTP_REMOTE_PATH',
  'SFTP_HOST',
  'SFTP_USER',
  'SFTP_PORT',
  'SFTP_REMOTE_PATH',
];
const FORBIDDEN_FRAGMENTS = [
  '.env',
  'config/database',
  'config/config',
  'id_rsa',
  '.pem',
  '.key',
  'node_modules',
  '.git/',
  'credentials',
  'private_ai_models',
];

interface StudioModel {
  id: string;
  name: string;
  alias?: string | null;
  publisher?: string | null;
  architecture?: string | null;
  parameter_count?: string | null;
  format: string;
  quantization?: string | null;
  context_length?: number | null;
  licence?: string | null;
  checksum_sha256: string;
  storage_key: string;
  size_bytes: number;
  file_count: number;
  upload_owner_id: string;
  status: string;
  validation_notes: string;
  created_at: string;
  updated_at: string;
}

interface StudioNode {
  id: string;
  name: string;
  mode: 'shared_hosting_management' | 'local_runtime' | 'vps_cpu' | 'gpu';
  endpoint_url: string | null;
  credential_hash: string | null;
  credential_hint: string | null;
  runtime_type: 'llama_cpp' | 'llama_cpp_pull' | 'ollama' | 'vllm' | 'browser_webllm' | 'mock_test';
  runtime_version: string | null;
  hardware_json?: Record<string, unknown> | null;
  loaded_models_json?: Array<Record<string, unknown> | string> | null;
  queue_depth?: number;
  device_class?: string;
  is_always_on?: boolean;
  is_external_api: boolean;
  status: 'online' | 'offline' | 'degraded' | 'revoked';
  last_heartbeat_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

interface StudioPreviewJob {
  id: string;
  request_source: string;
  conversation_id: string | null;
  node_id: string | null;
  model_id: string | null;
  model_name: string | null;
  runtime_type: string;
  prompt: string;
  status: 'queued' | 'claimed' | 'generating' | 'completed' | 'failed' | 'cancelled' | 'expired';
  streamed_content: string;
  result_content: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  tokens_per_sec: number | null;
  latency_ms: number;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

interface StudioMessage {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  model_name?: string | null;
  runtime_mode?: string | null;
  is_mock: boolean;
  token_count: number;
  latency_ms: number;
  status: 'completed' | 'stopped' | 'unavailable' | 'error';
  created_at: string;
}

interface StudioConversation {
  id: string;
  owner_user_id: string;
  title: string;
  mode: string;
  model_id: string | null;
  system_prompt: string | null;
  created_at: string;
  updated_at: string;
  messages: StudioMessage[];
}

interface StudioToolRun {
  id: string;
  conversation_id: string | null;
  tool_name: string;
  arguments_redacted: Record<string, unknown>;
  result_summary: string;
  diff_payload?: string | null;
  approval_status: 'not_required' | 'pending_approval' | 'approved' | 'rejected' | 'executed';
  actor_user_id: string;
  approved_by_user_id?: string | null;
  approved_at?: string | null;
  created_at: string;
}

interface StudioKnowledgeSource {
  id: string;
  source_type: 'doc' | 'backend_php' | 'frontend_ts' | 'db_schema' | 'api_spec';
  source_key: string;
  title: string;
  version_hash: string;
  chunk_count: number;
  approval_status: 'pending' | 'approved' | 'rejected';
  indexed_at: string | null;
  updated_at: string;
}

interface StudioAuditLog {
  id: string;
  actor_user_id: string;
  action: string;
  target_type: string;
  target_id: string;
  details: Record<string, unknown>;
  created_at: string;
}

interface StudioUploadSession {
  id: string;
  owner_user_id: string;
  target_name: string;
  model_name: string;
  format: string;
  expected_size_bytes: number;
  uploaded_bytes: number;
  chunk_size_bytes: number;
  chunk_count: number;
  received_chunks: number[];
  expected_sha256: string | null;
  storage_key: string;
  status: 'initiated' | 'uploading' | 'completed' | 'cancelled' | 'failed';
  error_message?: string | null;
  created_at: string;
}

interface DownloadJob {
  id: string;
  model_name: string;
  source_url: string;
  target_filename: string;
  format: string;
  storage_key: string;
  downloaded_bytes: number;
  total_bytes: number;
  percent: number;
  speed_mbps: number;
  status: 'queued' | 'downloading' | 'verifying' | 'completed' | 'cancelled' | 'failed';
  error_message: string | null;
  model_id: string | null;
  created_at: string;
  updated_at: string;
}

const activeDownloads = new Map<string, AbortController>();

interface StudioState {
  settings: {
    private_local_models_only: boolean;
    storage_quota_mb: number; // 0 = unlimited (bounded only by real disk space)
    chunk_size_mb: number;
    retention_days_conversations: number;
    retention_days_uploads: number;
    allow_mock_test_adapter: boolean;
    hacos_bridge_enabled: boolean;
    hacos_bridge_require_approval: boolean;
    hacos_browser_bridge_enabled: boolean;
    default_deploy_target: string;
  };
  models: StudioModel[];
  nodes: StudioNode[];
  conversations: StudioConversation[];
  tool_runs: StudioToolRun[];
  knowledge_sources: StudioKnowledgeSource[];
  audit_logs: StudioAuditLog[];
  upload_sessions: StudioUploadSession[];
  download_jobs: DownloadJob[];
  inference_jobs: StudioPreviewJob[];
}

function defaultState(): StudioState {
  const now = new Date().toISOString();
  return {
    settings: {
      private_local_models_only: true,
      storage_quota_mb: 0,
      chunk_size_mb: 2,
      retention_days_conversations: 180,
      retention_days_uploads: 7,
      allow_mock_test_adapter: true,
      hacos_bridge_enabled: false,
      hacos_bridge_require_approval: true,
      hacos_browser_bridge_enabled: false,
      default_deploy_target: 'staging',
    },
    models: [],
    nodes: [],
    conversations: [],
    tool_runs: [],
    knowledge_sources: [
      {
        id: 'kbs_arch_01',
        source_type: 'doc',
        source_key: 'docs/HOCOS_KNOWLEDGE/03_BACKEND_ARCHITECTURE.md',
        title: 'HAMBAK Backend Architecture',
        version_hash: crypto.createHash('sha256').update('backend_arch_v1').digest('hex'),
        chunk_count: 14,
        approval_status: 'approved',
        indexed_at: now,
        updated_at: now,
      },
      {
        id: 'kbs_arch_02',
        source_type: 'doc',
        source_key: 'docs/HOCOS_KNOWLEDGE/04_FRONTEND_ARCHITECTURE.md',
        title: 'HAMBAK React Frontend Architecture',
        version_hash: crypto.createHash('sha256').update('frontend_arch_v1').digest('hex'),
        chunk_count: 11,
        approval_status: 'approved',
        indexed_at: now,
        updated_at: now,
      },
      {
        id: 'kbs_db_01',
        source_type: 'db_schema',
        source_key: 'backend/database/migrations/2026_12_private_ai_studio_upgrade.sql',
        title: 'Private AI Studio Additive SQL Schema',
        version_hash: crypto.createHash('sha256').update('ai_studio_schema_v1').digest('hex'),
        chunk_count: 10,
        approval_status: 'approved',
        indexed_at: now,
        updated_at: now,
      },
      {
        id: 'kbs_api_01',
        source_type: 'api_spec',
        source_key: 'backend/controllers/PrivateAiStudioController.php',
        title: 'Private AI Studio Controller API Surface',
        version_hash: crypto.createHash('sha256').update('ai_studio_api_v1').digest('hex'),
        chunk_count: 8,
        approval_status: 'pending',
        indexed_at: null,
        updated_at: now,
      },
    ],
    audit_logs: [],
    upload_sessions: [],
    download_jobs: [],
    inference_jobs: [],
  };
}

function loadState(): StudioState {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return { ...defaultState(), ...parsed };
      }
    }
  } catch {
    // Fallback to clean initial state
  }
  return defaultState();
}

function saveState(state: StudioState): void {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

function appendAudit(state: StudioState, actorId: string, action: string, targetType: string, targetId: string, details: Record<string, unknown> = {}): void {
  state.audit_logs.unshift({
    id: `aia_${crypto.randomBytes(6).toString('hex')}`,
    actor_user_id: actorId,
    action,
    target_type: targetType,
    target_id: targetId,
    details,
    created_at: new Date().toISOString(),
  });
  if (state.audit_logs.length > 250) {
    state.audit_logs = state.audit_logs.slice(0, 250);
  }
}

function estimateRamMb(model: Partial<StudioModel>): number {
  const sizeBytes = Number(model.size_bytes || 0);
  const ctx = Math.max(512, Number(model.context_length || 4096));
  let weightsMb = sizeBytes > 0 ? Math.ceil(sizeBytes / (1024 * 1024)) : 0;
  if (weightsMb === 0 && model.parameter_count) {
    const match = String(model.parameter_count).toLowerCase().match(/([\d.]+)\s*b/);
    if (match) {
      const paramsB = Number(match[1]);
      const q = String(model.quantization || 'Q4').toUpperCase();
      const bpp = q.includes('FP16') || q.includes('BF16') ? 2.0 : q.includes('Q8') ? 1.1 : q.includes('Q6') ? 0.85 : q.includes('Q5') ? 0.72 : 0.6;
      weightsMb = Math.ceil(paramsB * 1024 * bpp);
    }
  }
  const kvMb = Math.ceil((ctx / 1024) * 96);
  return Math.max(512, weightsMb + kvMb + 1024);
}

function validateNodeEndpoint(urlStr: string): { ok: boolean; error?: string } {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only http:// and https:// endpoints are allowed.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === '169.254.169.254' ||
      host.startsWith('169.254.') ||
      host === 'metadata.google.internal' ||
      host === 'metadata.internal'
    ) {
      return { ok: false, error: 'Cloud metadata endpoints are strictly forbidden.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Invalid endpoint URL format.' };
  }
}

function isSafeProjectPath(relPath: string): { ok: boolean; clean: string; full?: string; error?: string } {
  const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!clean || clean.includes('..') || clean.includes('\0')) {
    return { ok: false, clean, error: 'Invalid path.' };
  }
  const lower = clean.toLowerCase();
  for (const frag of FORBIDDEN_FRAGMENTS) {
    if (lower.includes(frag)) {
      return { ok: false, clean, error: 'Access to secret, credential, or restricted paths is forbidden.' };
    }
  }
  if (!ALLOWLISTED_ROOTS.some((r) => clean === r || clean.startsWith(`${r}/`))) {
    return { ok: false, clean, error: 'Path is outside allowlisted HAMBAK project roots.' };
  }
  const resolved = path.resolve(PROJECT_ROOT, clean);
  if (!resolved.startsWith(PROJECT_ROOT + path.sep)) {
    return { ok: false, clean, error: 'Resolved path escaped workspace root.' };
  }
  return { ok: true, clean, full: resolved };
}

function buildUnifiedDiff(relPath: string, orig: string, next: string): string {
  const a = orig.split('\n');
  const b = next.split('\n');
  const out = [`--- a/${relPath}`, `+++ b/${relPath}`, `@@ -1,${a.length} +1,${b.length} @@`];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    if (a[i] === b[i]) {
      out.push(` ${a[i]}`);
    } else {
      if (a[i] !== undefined) out.push(`-${a[i]}`);
      if (b[i] !== undefined) out.push(`+${b[i]}`);
    }
  }
  return out.join('\n');
}

function sanitizeNode(n: StudioNode) {
  const { credential_hash, ...safe } = n;
  return safe;
}

function classifyEnvKey(key: string): string {
  const u = key.toUpperCase();
  if (u.startsWith('CPANEL_') || u.startsWith('WHMS_')) return 'cPanel / Hosting';
  if (u.startsWith('FTP_') || u.startsWith('SFTP_')) return 'FTP / SFTP';
  if (/PAYSTACK|FLUTTERWAVE|MONNIFY|PAYMENT/.test(u)) return 'Payment';
  if (/NIN|BVN|KYC|PREMBLY|DOJAH/.test(u)) return 'Identity / KYC';
  if (/SMTP|MAIL_|EMAIL/.test(u)) return 'Email / SMTP';
  if (/VTU|SMS|TERMII|TELECOM/.test(u)) return 'Telecom / SMS';
  if (u.startsWith('DB_') || u.includes('DATABASE')) return 'Database';
  if (/OPENAI|RUNWARE|GEMINI|LLM|AI_/.test(u)) return 'AI / Runtime';
  if (/JWT|SECRET|KEY|TOKEN|AUTH/.test(u)) return 'Security / Auth';
  return 'General';
}

/**
 * Safe .env variable inventory: returns ONLY key names, categories, and configured boolean.
 * Raw secret values are NEVER exposed to the browser, chat model, or logs.
 */
function buildEnvKeyInventory() {
  const found = new Map<string, { key: string; category: string; configured: boolean; source: string }>();
  const parseEnvFile = (filePath: string, source: string) => {
    if (!fs.existsSync(filePath)) return;
    let lines: string[] = [];
    try {
      lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    } catch {
      return;
    }
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const m = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/i);
      if (!m) continue;
      const key = m[1].toUpperCase();
      const hasValue = m[2].trim().replace(/^["']|["']$/g, '').length > 0;
      const prev = found.get(key);
      if (!prev) {
        found.set(key, { key, category: classifyEnvKey(key), configured: hasValue, source });
      } else if (hasValue) {
        prev.configured = true;
        prev.source = source;
      }
    }
  };

  parseEnvFile(path.join(PROJECT_ROOT, '.env.example'), 'env_example');
  parseEnvFile(path.join(PROJECT_ROOT, 'backend', '.env.example'), 'env_example');
  parseEnvFile(path.join(PROJECT_ROOT, '.env'), 'env_file');
  parseEnvFile(path.join(PROJECT_ROOT, 'backend', '.env'), 'env_file');

  for (const [k, v] of Object.entries(process.env)) {
    if (!/^[A-Z0-9_]+$/i.test(k)) continue;
    const isInteresting =
      CPANEL_FTP_KEYS.includes(k.toUpperCase()) ||
      /PAYSTACK|SMTP|MAIL|DB_|NIN|BVN|SMS|VTU|TERMII|PREMBLY|DOJAH|JWT|AI_|LLM|OPENAI|RUNWARE|GEMINI|APP_URL|CORS/.test(k.toUpperCase());
    if (!isInteresting) continue;
    const key = k.toUpperCase();
    const configured = Boolean(v && String(v).trim().length > 0);
    if (configured || !found.has(key)) {
      found.set(key, { key, category: classifyEnvKey(key), configured, source: 'runtime_env' });
    }
  }

  for (const ck of CPANEL_FTP_KEYS) {
    if (!found.has(ck)) {
      found.set(ck, { key: ck, category: classifyEnvKey(ck), configured: false, source: 'missing' });
    }
  }

  const keys = Array.from(found.values()).sort((a, b) => a.key.localeCompare(b.key));
  const isSet = (k: string) => Boolean(found.get(k)?.configured);
  const cpanelReady = isSet('CPANEL_HOST') && isSet('CPANEL_USER') && isSet('CPANEL_API_TOKEN');
  const ftpReady = isSet('FTP_HOST') && isSet('FTP_USER') && isSet('FTP_PASSWORD');
  const sftpReady = isSet('SFTP_HOST') && isSet('SFTP_USER');
  const missing: string[] = [];
  if (!cpanelReady) {
    for (const k of ['CPANEL_HOST', 'CPANEL_USER', 'CPANEL_API_TOKEN']) {
      if (!isSet(k)) missing.push(k);
    }
  }
  if (!ftpReady) {
    for (const k of ['FTP_HOST', 'FTP_USER', 'FTP_PASSWORD']) {
      if (!isSet(k)) missing.push(k);
    }
  }

  return {
    keys,
    deploy_readiness: {
      cpanel_api_configured: cpanelReady,
      ftp_configured: ftpReady,
      sftp_configured: sftpReady,
      any_method_ready: cpanelReady || ftpReady || sftpReady,
      missing_keys: Array.from(new Set(missing)),
      secret_values_exposed: false,
    },
  };
}

// Strictly superadmin-only authentication middleware
function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ success: false, error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(401).json({ success: false, error: 'User not found' });
  }
  const role = String(user.role || '').toLowerCase();
  if (role !== 'superadmin' && role !== 'super_admin') {
    return res.status(403).json({
      success: false,
      code: 'SUPERADMIN_REQUIRED',
      error: 'Access denied. Private AI Development Studio is restricted to Super Admin accounts.',
    });
  }
  (req as any).studioUser = user;
  return next();
}

privateAiStudioRouter.use(requireSuperAdmin);

privateAiStudioRouter.get('/overview', (_req, res) => {
  const state = loadState();
  fs.mkdirSync(PRIVATE_STORAGE_ROOT, { recursive: true });
  const usedBytes = state.models.reduce((acc, m) => acc + (m.size_bytes || 0), 0);
  res.json({
    success: true,
    hosting: {
      mode: 'shared_hosting_management',
      php_version: '8.3.x (cPanel production target)',
      upload_max_filesize: '64M (chunked resumable supported)',
      post_max_size: '64M',
      max_execution_time: 120,
      memory_limit: `${Math.round(os.totalmem() / (1024 * 1024))}M host`,
      private_storage: {
        path: 'outside_public_html/private_ai/models',
        outside_webroot: true,
        writable: true,
      },
      used_storage_bytes: usedBytes,
      quota_bytes: state.settings.storage_quota_mb * 1024 * 1024,
      accepted_formats: ALLOWED_FORMATS,
      accepted_extensions: ALLOWED_EXTENSIONS,
      note: 'Shared hosting manages model storage, metadata, compatibility checks, and controlled project tools. Connect a local, VPS, or GPU runtime node for real LLM inference.',
    },
    settings: state.settings,
    models: state.models,
    nodes: state.nodes.map(sanitizeNode),
    online_nodes: state.nodes.filter((n) => n.status === 'online').length,
    conversations_count: state.conversations.length,
    pending_tool_approvals: state.tool_runs.filter((t) => t.approval_status === 'pending_approval').length,
  });
});

privateAiStudioRouter.get('/models', (_req, res) => {
  const state = loadState();
  res.json({ success: true, models: state.models });
});

privateAiStudioRouter.get('/uploads', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const uploads = state.upload_sessions
    .filter((s) => s.owner_user_id === user.id && ['initiated', 'uploading', 'failed'].includes(s.status))
    .slice(0, 20)
    .map((s) => ({
      ...s,
      received_count: s.received_chunks.length,
      percent: s.chunk_count > 0 ? Math.min(99, Math.round((s.received_chunks.length / s.chunk_count) * 100)) : 0,
      updated_at: s.created_at,
    }));
  return res.json({ success: true, uploads });
});

privateAiStudioRouter.delete('/uploads/:upload_id', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const uploadId = path.basename(String(req.params.upload_id || ''));
  const session = state.upload_sessions.find((s) => s.id === uploadId && s.owner_user_id === user.id);
  if (!session || session.status === 'completed') {
    return res.status(404).json({ success: false, error: 'Active upload session not found.' });
  }
  const chunkDir = path.resolve(PRIVATE_STORAGE_ROOT, '.chunks', uploadId);
  if (chunkDir.startsWith(PRIVATE_STORAGE_ROOT + path.sep) && fs.existsSync(chunkDir)) {
    fs.rmSync(chunkDir, { recursive: true, force: true });
  }
  session.status = 'cancelled';
  session.uploaded_bytes = 0;
  session.received_chunks = [];
  saveState(state);
  return res.json({ success: true, cancelled: true, upload_id: uploadId });
});

privateAiStudioRouter.post('/uploads/init', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const targetName = path.basename(String(req.body?.target_name || '').trim());
  const modelName = String(req.body?.model_name || targetName.replace(/\.[^.]+$/, '')).trim().slice(0, 180);
  const expectedSize = Number(req.body?.expected_size_bytes || 0);
  const ext = path.extname(targetName).replace(/^\./, '').toLowerCase();

  if (!targetName || !ALLOWED_EXTENSIONS.includes(ext)) {
    return res.status(422).json({
      success: false,
      error: `Unsupported extension '.${ext || 'none'}'. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}`,
    });
  }
  if (!Number.isFinite(expectedSize) || expectedSize <= 0) {
    return res.status(422).json({ success: false, error: 'expected_size_bytes must be greater than zero.' });
  }
  if (state.settings.storage_quota_mb > 0) {
    const usedBytes = state.models.reduce((acc, m) => acc + (m.size_bytes || 0), 0);
    if (usedBytes + expectedSize > state.settings.storage_quota_mb * 1024 * 1024) {
      return res.status(422).json({ success: false, error: 'Upload exceeds configured storage quota.' });
    }
  }

  const chunkSize = Math.max(512 * 1024, Math.min(64 * 1024 * 1024, Number(req.body?.chunk_size_bytes || state.settings.chunk_size_mb * 1024 * 1024)));
  const chunkCount = Math.ceil(expectedSize / chunkSize);
  const id = `upl_${crypto.randomBytes(8).toString('hex')}`;
  const storageKey = `mdl_${crypto.randomBytes(10).toString('hex')}.${ext}`;
  const format = ALLOWED_FORMATS.includes(ext) ? ext : 'gguf';

  const session: StudioUploadSession = {
    id,
    owner_user_id: user.id,
    target_name: targetName,
    model_name: modelName || targetName,
    format,
    expected_size_bytes: expectedSize,
    uploaded_bytes: 0,
    chunk_size_bytes: chunkSize,
    chunk_count: chunkCount,
    received_chunks: [],
    expected_sha256: req.body?.expected_sha256 ? String(req.body.expected_sha256).toLowerCase() : null,
    storage_key: storageKey,
    status: 'initiated',
    created_at: new Date().toISOString(),
  };

  fs.mkdirSync(path.join(PRIVATE_STORAGE_ROOT, '.chunks', id), { recursive: true });
  state.upload_sessions.unshift(session);
  appendAudit(state, user.id, 'upload_initiated', 'upload_session', id, { model_name: session.model_name, size_bytes: expectedSize, format });
  saveState(state);
  return res.status(201).json({ success: true, upload: session });
});

privateAiStudioRouter.put(
  '/uploads/:upload_id/chunks/:chunk_no',
  express.raw({ type: '*/*', limit: '65mb' }),
  (req, res) => {
    const state = loadState();
    const uploadId = path.basename(String(req.params.upload_id || ''));
    const chunkNo = Number(req.params.chunk_no);
    const session = state.upload_sessions.find((s) => s.id === uploadId);
    if (!session || ['completed', 'cancelled'].includes(session.status)) {
      return res.status(404).json({ success: false, error: 'Active upload session not found.' });
    }
    if (!Number.isInteger(chunkNo) || chunkNo < 0 || chunkNo >= session.chunk_count) {
      return res.status(422).json({ success: false, error: 'Invalid chunk index.' });
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
    const chunkDir = path.resolve(PRIVATE_STORAGE_ROOT, '.chunks', uploadId);
    if (!chunkDir.startsWith(PRIVATE_STORAGE_ROOT + path.sep)) {
      return res.status(400).json({ success: false, error: 'Invalid chunk storage path.' });
    }
    fs.mkdirSync(chunkDir, { recursive: true });
    fs.writeFileSync(path.join(chunkDir, `part_${String(chunkNo).padStart(6, '0')}`), buf);
    if (!session.received_chunks.includes(chunkNo)) {
      session.received_chunks.push(chunkNo);
      session.received_chunks.sort((a, b) => a - b);
    }
    session.uploaded_bytes = session.received_chunks.reduce((sum, idx) => {
      const p = path.join(chunkDir, `part_${String(idx).padStart(6, '0')}`);
      return sum + (fs.existsSync(p) ? fs.statSync(p).size : 0);
    }, 0);
    session.status = 'uploading';
    saveState(state);
    return res.json({
      success: true,
      upload_id: uploadId,
      chunk_no: chunkNo,
      received_chunks: session.received_chunks.length,
      chunk_count: session.chunk_count,
      uploaded_bytes: session.uploaded_bytes,
    });
  }
);

privateAiStudioRouter.post('/uploads/:upload_id/complete', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const uploadId = path.basename(String(req.params.upload_id || ''));
  const session = state.upload_sessions.find((s) => s.id === uploadId);
  if (!session || session.status === 'completed') {
    return res.status(404).json({ success: false, error: 'Upload session not found or already completed.' });
  }
  if (session.received_chunks.length < session.chunk_count) {
    return res.status(422).json({ success: false, error: 'Missing chunks. Resume upload before completing.' });
  }
  const chunkDir = path.resolve(PRIVATE_STORAGE_ROOT, '.chunks', uploadId);
  const finalPath = path.resolve(PRIVATE_STORAGE_ROOT, path.basename(session.storage_key));
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(finalPath, 'w');
  let totalBytes = 0;
  const readBuf = Buffer.alloc(8 * 1024 * 1024);
  try {
    for (let i = 0; i < session.chunk_count; i++) {
      const partPath = path.join(chunkDir, `part_${String(i).padStart(6, '0')}`);
      const partFd = fs.openSync(partPath, 'r');
      try {
        let bytesRead = 0;
        while ((bytesRead = fs.readSync(partFd, readBuf, 0, readBuf.length, null)) > 0) {
          const slice = readBuf.subarray(0, bytesRead);
          fs.writeSync(fd, slice);
          hash.update(slice);
          totalBytes += bytesRead;
        }
      } finally {
        fs.closeSync(partFd);
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  const sha = hash.digest('hex');
  if (session.expected_sha256 && session.expected_sha256 !== sha) {
    fs.unlinkSync(finalPath);
    session.status = 'failed';
    session.error_message = 'SHA-256 checksum mismatch';
    saveState(state);
    return res.status(422).json({ success: false, error: 'Checksum mismatch: file failed SHA-256 integrity verification.' });
  }
  try {
    fs.rmSync(chunkDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup warnings
  }
  const dup = state.models.find((m) => m.checksum_sha256 === sha);
  const now = new Date().toISOString();
  const model: StudioModel = {
    id: `mdl_${crypto.randomBytes(8).toString('hex')}`,
    name: session.model_name,
    format: session.format,
    architecture: req.body?.architecture || null,
    parameter_count: req.body?.parameter_count || null,
    quantization: req.body?.quantization || null,
    context_length: req.body?.context_length ? Number(req.body.context_length) : 4096,
    licence: req.body?.licence || null,
    checksum_sha256: sha,
    storage_key: session.storage_key,
    size_bytes: totalBytes,
    file_count: 1,
    upload_owner_id: user.id,
    status: 'integrity_checked',
    validation_notes: dup
      ? `Integrity verified. Matches existing model ${dup.name} (${dup.id}). Stored only — not running.`
      : 'SHA-256 verified and stored privately outside webroot. Not running until loaded by a compatible runtime node.',
    created_at: now,
    updated_at: now,
  };
  state.models.unshift(model);
  session.status = 'completed';
  session.uploaded_bytes = totalBytes;
  appendAudit(state, user.id, 'upload_completed', 'model', model.id, { checksum_sha256: sha, size_bytes: totalBytes });
  saveState(state);
  return res.status(201).json({ success: true, model });
});

privateAiStudioRouter.post('/models/:id/validate', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const model = state.models.find((m) => m.id === req.params.id);
  if (!model) return res.status(404).json({ success: false, error: 'Model not found.' });

  const onlineNode = state.nodes.find((n) => n.status === 'online' && n.runtime_type !== 'mock_test');
  const estRamMb = estimateRamMb(model);
  let compatibility_status: 'compatible' | 'incompatible' | 'inspection_required' | 'no_node_connected' = 'no_node_connected';
  let reason = `Stored safely (estimated RAM/VRAM needed: ${estRamMb} MB incl. KV cache & OS headroom). No inference node is connected to confirm runtime loading.`;

  if (onlineNode) {
    const supported = onlineNode.runtime_type === 'llama_cpp' ? ['gguf'] : onlineNode.runtime_type === 'ollama' ? ['gguf'] : ['safetensors', 'hf'];
    if (!supported.includes(model.format)) {
      compatibility_status = 'incompatible';
      reason = `Connected runtime '${onlineNode.runtime_type}' supports [${supported.join(', ')}], not '${model.format}'.`;
    } else if (!model.architecture) {
      compatibility_status = 'inspection_required';
      reason = `Format matches '${onlineNode.runtime_type}', but architecture metadata is empty. Inspect metadata before loading.`;
    } else {
      compatibility_status = 'compatible';
      reason = `Compatible with '${onlineNode.name}' (${onlineNode.runtime_type}). Estimated memory: ${estRamMb} MB.`;
    }
  }
  model.status = compatibility_status === 'compatible' ? 'ready_to_configure' : 'compatibility_checked';
  model.validation_notes = reason;
  model.updated_at = new Date().toISOString();
  appendAudit(state, user.id, 'model_validated', 'model', model.id, { compatibility_status, estRamMb });
  saveState(state);
  return res.json({ success: true, model, report: { compatibility_status, reason, estimated_ram_mb: estRamMb } });
});

privateAiStudioRouter.delete('/models/:id', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const idx = state.models.findIndex((m) => m.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, error: 'Model not found.' });
  const [removed] = state.models.splice(idx, 1);
  const full = path.resolve(PRIVATE_STORAGE_ROOT, path.basename(removed.storage_key));
  if (full.startsWith(PRIVATE_STORAGE_ROOT + path.sep) && fs.existsSync(full)) {
    fs.unlinkSync(full);
  }
  appendAudit(state, user.id, 'model_deleted', 'model', removed.id, { name: removed.name });
  saveState(state);
  return res.json({ success: true, deleted: true, id: removed.id });
});

privateAiStudioRouter.get('/runtime/nodes', (_req, res) => {
  const state = loadState();
  res.json({ success: true, nodes: state.nodes.map(sanitizeNode) });
});

privateAiStudioRouter.post('/runtime/nodes/register', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const name = String(req.body?.name || '').trim().slice(0, 150);
  const runtime_type = String(req.body?.runtime_type || 'llama_cpp') as StudioNode['runtime_type'];
  const mode = String(req.body?.mode || 'local_runtime') as StudioNode['mode'];
  const endpoint_url = String(req.body?.endpoint_url || '').trim();
  const is_external_api = Boolean(req.body?.is_external_api);
  const rawDeviceClass = String(req.body?.device_class || '').trim().toLowerCase();
  const validClasses = [
    'always_on_server',
    'laptop_hp',
    'laptop_toshiba',
    'desktop_or_laptop',
    'android_local',
    'ios_local',
    'browser_local',
    'mock_test',
  ];
  const device_class = validClasses.includes(rawDeviceClass) ? rawDeviceClass : undefined;
  const is_always_on = Boolean(req.body?.is_always_on) || device_class === 'always_on_server';

  if (!name) return res.status(422).json({ success: false, error: 'Node name is required.' });
  if (!['llama_cpp', 'llama_cpp_pull', 'ollama', 'vllm', 'browser_webllm', 'mock_test'].includes(runtime_type)) {
    return res.status(422).json({ success: false, error: 'Unsupported runtime type.' });
  }
  if (is_external_api && state.settings.private_local_models_only) {
    return res.status(403).json({
      success: false,
      code: 'PRIVATE_LOCAL_ONLY',
      error: 'Blocked by Private Local Models Only policy: external API nodes cannot be registered.',
    });
  }
  if (runtime_type !== 'mock_test' && runtime_type !== 'browser_webllm' && runtime_type !== 'llama_cpp_pull') {
    const chk = validateNodeEndpoint(endpoint_url);
    if (!chk.ok) return res.status(422).json({ success: false, error: chk.error });
  }

  const rawCredential = `hbk_node_${crypto.randomBytes(18).toString('hex')}`;
  const now = new Date().toISOString();
  const node: StudioNode = {
    id: `nod_${crypto.randomBytes(8).toString('hex')}`,
    name,
    mode: ['shared_hosting_management', 'local_runtime', 'vps_cpu', 'gpu'].includes(mode) ? mode : 'local_runtime',
    endpoint_url:
      runtime_type === 'mock_test' || runtime_type === 'browser_webllm' || runtime_type === 'llama_cpp_pull'
        ? (endpoint_url || null)
        : endpoint_url,
    credential_hash: crypto.createHash('sha256').update(rawCredential).digest('hex'),
    credential_hint: `${rawCredential.slice(0, 12)}…`,
    runtime_type,
    runtime_version: runtime_type === 'mock_test' ? 'ui-test-adapter-1.0' : runtime_type === 'browser_webllm' ? '@mlc-ai/web-llm@0.2.89' : null,
    hardware_json: device_class ? { device_class, is_always_on } : null,
    loaded_models_json: [],
    queue_depth: 0,
    device_class,
    is_always_on,
    is_external_api: runtime_type === 'browser_webllm' ? false : is_external_api,
    status: runtime_type === 'mock_test' || runtime_type === 'browser_webllm' ? 'online' : 'offline',
    last_heartbeat_at: runtime_type === 'mock_test' || runtime_type === 'browser_webllm' ? now : null,
    revoked_at: null,
    created_at: now,
  };
  state.nodes.unshift(node);
  appendAudit(state, user.id, 'runtime_node_registered', 'runtime_node', node.id, { name, runtime_type, mode, device_class: device_class || null });
  saveState(state);
  return res.status(201).json({
    success: true,
    node: sanitizeNode(node),
    one_time_credential: rawCredential,
  });
});

privateAiStudioRouter.post('/runtime/nodes/:id/rotate-key', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const node = state.nodes.find((n) => n.id === req.params.id);
  if (!node) return res.status(404).json({ success: false, error: 'Node not found.' });
  if (node.status === 'revoked') {
    return res.status(422).json({
      success: false,
      error: 'Cannot rotate the API key of a revoked runtime node. Register a new node instead.',
    });
  }
  const rawCredential = `hbk_node_${crypto.randomBytes(18).toString('hex')}`;
  node.credential_hash = crypto.createHash('sha256').update(rawCredential).digest('hex');
  node.credential_hint = `${rawCredential.slice(0, 12)}…`;
  appendAudit(state, user.id, 'runtime_node_credential_rotated', 'runtime_node', node.id, {
    name: node.name,
    credential_hint: node.credential_hint,
  });
  saveState(state);
  return res.json({
    success: true,
    node: sanitizeNode(node),
    one_time_credential: rawCredential,
  });
});

privateAiStudioRouter.post('/runtime/nodes/:id/command', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const node = state.nodes.find((n) => n.id === req.params.id);
  if (!node) return res.status(404).json({ success: false, error: 'Node not found.' });
  if (node.status === 'revoked') {
    return res.status(422).json({ success: false, error: 'Cannot send commands to a revoked runtime node.' });
  }
  const command = String(req.body?.command || '').trim().toLowerCase();
  const allowed = ['load_model', 'unload_model', 'stop_runtime', 'verify_model', 'delete_model', 'download_model'];
  if (!allowed.includes(command)) {
    return res.status(422).json({ success: false, error: `Unsupported command. Allowed: ${allowed.join(', ')}` });
  }
  const filename = req.body?.filename ? path.basename(String(req.body.filename).replace(/\\/g, '/').trim()) : '';
  const modelId = req.body?.model_id ? String(req.body.model_id).trim() : '';
  const confirm = Boolean(req.body?.confirm);
  if (['load_model', 'verify_model', 'delete_model'].includes(command) && !filename) {
    return res.status(422).json({ success: false, error: `Command '${command}' requires a valid model filename.` });
  }
  if (command === 'delete_model' && !confirm) {
    return res.status(422).json({ success: false, error: 'delete_model requires explicit confirm=true.' });
  }
  if (command === 'download_model' && !modelId) {
    return res.status(422).json({ success: false, error: 'download_model requires a HAMBAK Library model_id.' });
  }
  const options: Record<string, unknown> = { kind: 'node_command', command };
  if (filename) options.filename = filename;
  if (modelId) options.model_id = modelId;
  if (command === 'delete_model') options.confirm = true;
  if (Number.isFinite(Number(req.body?.ctx_size))) {
    options.ctx_size = Math.max(512, Math.min(8192, Math.round(Number(req.body.ctx_size))));
  }
  const now = new Date().toISOString();
  const job: any = {
    id: `job_${crypto.randomBytes(8).toString('hex')}`,
    request_source: 'workspace_tool',
    node_id: node.id,
    model_id: modelId || null,
    model_name: `cmd:${command}`,
    runtime_type: 'llama_cpp_pull',
    messages: [],
    options,
    status: 'queued',
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    latency_ms: 0,
    created_at: now,
  };
  state.inference_jobs = state.inference_jobs || [];
  state.inference_jobs.unshift(job);
  appendAudit(state, user.id, 'runtime_node_command_queued', 'runtime_node', node.id, { command, job_id: job.id, filename: filename || null, model_id: modelId || null });
  saveState(state);
  return res.json({ success: true, job, command, node_id: node.id, message: `Command '${command}' queued for device '${node.name}'.` });
});

privateAiStudioRouter.post('/runtime/nodes/:id/revoke', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const node = state.nodes.find((n) => n.id === req.params.id);
  if (!node) return res.status(404).json({ success: false, error: 'Node not found.' });
  node.status = 'revoked';
  node.revoked_at = new Date().toISOString();
  node.credential_hash = null;
  appendAudit(state, user.id, 'runtime_node_revoked', 'runtime_node', node.id, { name: node.name });
  saveState(state);
  return res.json({ success: true, revoked: true, id: node.id });
});

privateAiStudioRouter.get('/runtime/health', (req, res) => {
  const state = loadState();
  const nodeId = String(req.query.node_id || '');
  const node = nodeId
    ? state.nodes.find((n) => n.id === nodeId && n.status !== 'revoked')
    : state.nodes.find((n) => n.status === 'online');

  if (!node) {
    return res.json({
      success: true,
      health: {
        status: 'offline',
        mode: 'shared_hosting_management',
        runtime_type: 'none',
        message: 'No inference node connected. Server-side generation is unavailable until a compatible local, VPS, or GPU node is connected.',
        checked_at_utc: new Date().toISOString(),
      },
    });
  }
  return res.json({
    success: true,
    health: {
      status: node.status,
      mode: node.mode,
      runtime_type: node.runtime_type,
      runtime_version: node.runtime_version,
      node_name: node.name,
      message:
        node.runtime_type === 'mock_test'
          ? 'Mock Test Adapter active for UI/integration verification only (not a real LLM).'
          : `Registered ${node.runtime_type} node '${node.name}' (${node.status}).`,
      checked_at_utc: new Date().toISOString(),
    },
  });
});

privateAiStudioRouter.get('/conversations', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const list = state.conversations
    .filter((c) => c.owner_user_id === user.id)
    .map(({ messages, ...meta }) => ({ ...meta, message_count: messages.length }));
  res.json({ success: true, conversations: list });
});

privateAiStudioRouter.get('/conversations/:id', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const conv = state.conversations.find((c) => c.id === req.params.id && c.owner_user_id === user.id);
  if (!conv) return res.status(404).json({ success: false, error: 'Conversation not found.' });
  res.json({ success: true, conversation: conv, messages: conv.messages });
});

privateAiStudioRouter.delete('/conversations/:id', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const idx = state.conversations.findIndex((c) => c.id === req.params.id && c.owner_user_id === user.id);
  if (idx === -1) return res.status(404).json({ success: false, error: 'Conversation not found.' });
  const [removed] = state.conversations.splice(idx, 1);
  appendAudit(state, user.id, 'conversation_deleted', 'conversation', removed.id, { title: removed.title });
  saveState(state);
  res.json({ success: true, deleted: true });
});

privateAiStudioRouter.post('/chat', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const prompt = String(req.body?.message || '').trim();
  if (!prompt) return res.status(422).json({ success: false, error: 'Message is required.' });

  const now = new Date().toISOString();
  let conv = req.body?.conversation_id
    ? state.conversations.find((c) => c.id === req.body.conversation_id && c.owner_user_id === user.id)
    : undefined;

  if (!conv) {
    conv = {
      id: `cnv_${crypto.randomBytes(8).toString('hex')}`,
      owner_user_id: user.id,
      title: prompt.replace(/\s+/g, ' ').slice(0, 72),
      mode: String(req.body?.mode || 'chat'),
      model_id: req.body?.model_id || null,
      system_prompt: req.body?.system_prompt || null,
      created_at: now,
      updated_at: now,
      messages: [],
    };
    state.conversations.unshift(conv);
  }

  const userMsg: StudioMessage = {
    id: `msg_${crypto.randomBytes(8).toString('hex')}`,
    conversation_id: conv.id,
    role: 'user',
    content: prompt,
    is_mock: false,
    token_count: Math.ceil(prompt.length / 4),
    latency_ms: 0,
    status: 'completed',
    created_at: now,
  };
  conv.messages.push(userMsg);

  const activeNode = req.body?.node_id
    ? state.nodes.find((n) => n.id === req.body.node_id && n.status !== 'revoked')
    : state.nodes.find((n) => n.status === 'online');
  const selectedModel = req.body?.model_id ? state.models.find((m) => m.id === req.body.model_id) : null;

  let assistantContent = '';
  let runtimeMode = 'shared_hosting_management';
  let isMock = false;
  let status: StudioMessage['status'] = 'unavailable';
  let modelName = selectedModel?.name || 'No model active';

  if (activeNode && activeNode.is_external_api && state.settings.private_local_models_only) {
    return res.status(403).json({
      success: false,
      code: 'PRIVATE_LOCAL_ONLY',
      error: 'Blocked by Private Local Models Only policy.',
    });
  }

  const lowerPrompt = prompt.toLowerCase();
  const mentionsEnv = /\b(\.env|env|secret|api key|credential|paystack|smtp)\b/i.test(lowerPrompt);
  const mentionsDeploy = /\b(deploy|cpanel|ftp|sftp|go live|publish)\b/i.test(lowerPrompt);
  const inv = mentionsEnv || mentionsDeploy ? buildEnvKeyInventory() : null;
  const configuredCount = inv ? inv.keys.filter((k) => k.configured).length : 0;

  let extraContext = '';
  if (mentionsEnv && inv) {
    const namesPreview = inv.keys
      .filter((k) => k.configured)
      .slice(0, 12)
      .map((k) => `\`${k.key}\``)
      .join(', ');
    extraContext +=
      `\n\n**Environment key locator (names only — secret values stay server-side):** ${configuredCount} configured keys detected` +
      (namesPreview ? ` (e.g. ${namesPreview}).` : '.') +
      ` Code patches reference these via \`process.env.KEY\` / \`getenv('KEY')\` without exposing raw values.`;
  }
  if (mentionsDeploy && inv) {
    const dr = inv.deploy_readiness;
    extraContext +=
      `\n\n**Deployment gate ready:** cPanel API=${dr.cpanel_api_configured ? 'configured' : 'missing'}, FTP=${dr.ftp_configured ? 'configured' : 'missing'}, SFTP=${dr.sftp_configured ? 'configured' : 'missing'}. ` +
      (dr.any_method_ready
        ? `Confirm your target destination (\`staging\` or production path) under **Deploy & Env** to approve deployment.`
        : `Add the missing server-side env keys (${dr.missing_keys.map((k) => `\`${k}\``).join(', ')}) on your host, then approve deployment from **Deploy & Env**.`);
  }

  if (activeNode?.runtime_type === 'mock_test' && state.settings.allow_mock_test_adapter) {
    isMock = true;
    runtimeMode = 'mock_test';
    status = 'completed';
    modelName = 'Mock Test Adapter';
    assistantContent =
      `[MOCK TEST RESPONSE — Not generated by an uploaded model]\n\n` +
      `Your request was routed through the provider-neutral HAMBAK runtime gateway.\n\n` +
      `- **Registry entry:** ${selectedModel ? selectedModel.name : 'None selected'}\n` +
      `- **Workspace mode:** ${conv.mode}\n` +
      `- **Runtime policy:** ${state.settings.private_local_models_only ? 'Private Local Models Only (ON)' : 'External nodes allowed'}` +
      extraContext +
      `\n\nTo run full autonomous backend/frontend coding without paid APIs, connect a self-hosted \`llama.cpp\`, \`Ollama\`, or \`vLLM\` runtime node under **Model management**.`;
  } else {
    assistantContent =
      `Inference is currently unavailable because no compatible runtime node is connected.\n\n` +
      `HAMBAK is running in **Shared Hosting Management Mode**: you can upload any model parameter size, inspect `.concat(
        '`src/`, `server/`, and `backend/` files, check `.env` key names (values never exposed), stage patches safely, configure the HACOS bridge, and queue deployment requests.\n\n'
      ) +
      `To run real code generation, connect your self-hosted \`llama.cpp\`, \`Ollama\`, or \`vLLM\` server under **Model management → Runtime nodes**.` +
      extraContext;
  }

  const astMsg: StudioMessage = {
    id: `msg_${crypto.randomBytes(8).toString('hex')}`,
    conversation_id: conv.id,
    role: 'assistant',
    content: assistantContent,
    model_name: modelName,
    runtime_mode: runtimeMode,
    is_mock: isMock,
    token_count: Math.ceil(assistantContent.length / 4),
    latency_ms: 8,
    status,
    created_at: new Date().toISOString(),
  };
  conv.messages.push(astMsg);
  conv.updated_at = astMsg.created_at;
  appendAudit(state, user.id, 'chat_request', 'conversation', conv.id, { runtime_mode: runtimeMode, is_mock: isMock, status });
  saveState(state);

  return res.json({
    success: true,
    conversation_id: conv.id,
    user_message: userMsg,
    assistant_message: astMsg,
  });
});

// Controlled read-only project explorer (allowlisted roots only)
privateAiStudioRouter.get('/tools/files', (req, res) => {
  const dirRel = String(req.query.dir || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!dirRel) {
    return res.json({
      success: true,
      dir: '',
      entries: ALLOWLISTED_ROOTS.filter((r) => fs.existsSync(path.join(PROJECT_ROOT, r))).map((r) => ({
        name: r,
        path: r,
        type: 'directory',
      })),
    });
  }
  const chk = isSafeProjectPath(dirRel);
  if (!chk.ok || !chk.full || !fs.existsSync(chk.full) || !fs.statSync(chk.full).isDirectory()) {
    return res.status(422).json({ success: false, error: chk.error || 'Directory not found.' });
  }
  const items = fs
    .readdirSync(chk.full, { withFileTypes: true })
    .filter((d) => !d.name.startsWith('.env') && !d.name.startsWith('_tmp_') && d.name !== 'node_modules')
    .slice(0, 150)
    .map((d) => ({
      name: d.name,
      path: `${chk.clean}/${d.name}`,
      type: d.isDirectory() ? 'directory' : 'file',
      size_bytes: d.isFile() ? fs.statSync(path.join(chk.full!, d.name)).size : null,
    }))
    .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1));
  return res.json({ success: true, dir: chk.clean, entries: items });
});

privateAiStudioRouter.post('/tools/:tool/propose', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const tool = String(req.params.tool || '');

  if (tool === 'read_file') {
    const chk = isSafeProjectPath(String(req.body?.path || ''));
    if (!chk.ok || !chk.full || !fs.existsSync(chk.full) || !fs.statSync(chk.full).isFile()) {
      return res.status(422).json({ success: false, error: chk.error || 'File not found.' });
    }
    const stat = fs.statSync(chk.full);
    if (stat.size > 512 * 1024) {
      return res.status(422).json({ success: false, error: 'File exceeds 512 KB read-only limit.' });
    }
    const content = fs.readFileSync(chk.full, 'utf8');
    const run: StudioToolRun = {
      id: `trn_${crypto.randomBytes(8).toString('hex')}`,
      conversation_id: req.body?.conversation_id || null,
      tool_name: 'read_file',
      arguments_redacted: { path: chk.clean },
      result_summary: `Read ${stat.size} bytes (read-only).`,
      approval_status: 'not_required',
      actor_user_id: user.id,
      created_at: new Date().toISOString(),
    };
    state.tool_runs.unshift(run);
    saveState(state);
    return res.json({ success: true, file: { path: chk.clean, size_bytes: stat.size, content, read_only: true }, tool_run_id: run.id });
  }

  if (tool === 'propose_patch') {
    const chk = isSafeProjectPath(String(req.body?.path || ''));
    if (!chk.ok || !chk.full || !fs.existsSync(chk.full) || !fs.statSync(chk.full).isFile()) {
      return res.status(422).json({ success: false, error: chk.error || 'File not found.' });
    }
    const original = fs.readFileSync(chk.full, 'utf8');
    const proposed = String(req.body?.proposed_content ?? original);
    const diff = buildUnifiedDiff(chk.clean, original, proposed);
    const run: StudioToolRun = {
      id: `trn_${crypto.randomBytes(8).toString('hex')}`,
      conversation_id: req.body?.conversation_id || null,
      tool_name: 'propose_patch',
      arguments_redacted: { path: chk.clean },
      result_summary: 'Unified diff proposal created (awaiting superadmin approval; live file untouched).',
      diff_payload: diff,
      approval_status: 'pending_approval',
      actor_user_id: user.id,
      created_at: new Date().toISOString(),
    };
    state.tool_runs.unshift(run);
    appendAudit(state, user.id, 'patch_proposed', 'tool_run', run.id, { path: chk.clean });
    saveState(state);
    return res.status(201).json({ success: true, tool_run: run, diff });
  }

  if (tool === 'inspect_db_schema') {
    const tables = [
      { table: 'ai_models', columns: ['id', 'name', 'alias', 'architecture', 'parameter_count', 'format', 'quantization', 'context_length', 'checksum_sha256', 'status'] },
      { table: 'ai_model_files', columns: ['id', 'model_id', 'relative_name', 'size_bytes', 'checksum_sha256', 'detected_type'] },
      { table: 'ai_runtime_nodes', columns: ['id', 'name', 'mode', 'runtime_type', 'runtime_version', 'status', 'last_heartbeat_at'] },
      { table: 'ai_runtime_profiles', columns: ['id', 'model_id', 'node_id', 'compatibility_status', 'estimated_ram_mb', 'active_flag'] },
      { table: 'ai_conversations', columns: ['id', 'owner_user_id', 'title', 'mode', 'model_id', 'updated_at'] },
      { table: 'ai_messages', columns: ['id', 'conversation_id', 'role', 'model_name', 'runtime_mode', 'is_mock', 'token_count', 'status'] },
      { table: 'ai_tool_runs', columns: ['id', 'tool_name', 'approval_status', 'result_summary', 'created_at'] },
      { table: 'ai_upload_sessions', columns: ['id', 'target_name', 'expected_size_bytes', 'uploaded_bytes', 'chunk_count', 'status'] },
      { table: 'ai_audit_logs', columns: ['id', 'actor_user_id', 'action', 'target_type', 'target_id', 'created_at'] },
      { table: 'ai_knowledge_sources', columns: ['id', 'source_type', 'source_key', 'version_hash', 'approval_status', 'chunk_count'] },
    ];
    return res.json({ success: true, read_only: true, tables });
  }

  return res.status(422).json({ success: false, error: `Unsupported tool '${tool}'.` });
});

privateAiStudioRouter.get('/tool-runs', (_req, res) => {
  const state = loadState();
  res.json({ success: true, tool_runs: state.tool_runs });
});

privateAiStudioRouter.post('/tool-runs/:id/approve', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const run = state.tool_runs.find((t) => t.id === req.params.id);
  if (!run) return res.status(404).json({ success: false, error: 'Tool run not found.' });
  const decision = String(req.body?.decision || 'approved').toLowerCase() === 'rejected' ? 'rejected' : 'approved';
  run.approval_status = decision;
  run.approved_by_user_id = user.id;
  run.approved_at = new Date().toISOString();
  appendAudit(state, user.id, `tool_run_${decision}`, 'tool_run', run.id, { tool: run.tool_name });
  saveState(state);
  return res.json({ success: true, tool_run: run });
});

privateAiStudioRouter.get('/knowledge/sources', (_req, res) => {
  const state = loadState();
  res.json({ success: true, sources: state.knowledge_sources });
});

privateAiStudioRouter.post('/knowledge/sources/:id/decision', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const src = state.knowledge_sources.find((k) => k.id === req.params.id);
  if (!src) return res.status(404).json({ success: false, error: 'Knowledge source not found.' });
  const status = String(req.body?.status || 'approved') === 'rejected' ? 'rejected' : 'approved';
  src.approval_status = status;
  src.updated_at = new Date().toISOString();
  if (status === 'approved' && !src.indexed_at) src.indexed_at = src.updated_at;
  appendAudit(state, user.id, `knowledge_${status}`, 'knowledge_source', src.id, { source_key: src.source_key });
  saveState(state);
  return res.json({ success: true, source: src });
});

privateAiStudioRouter.post('/knowledge/reindex', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const now = new Date().toISOString();
  let reindexed = 0;
  for (const s of state.knowledge_sources) {
    if (s.approval_status === 'approved') {
      const full = path.resolve(PROJECT_ROOT, s.source_key);
      if (full.startsWith(PROJECT_ROOT + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
        s.version_hash = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
      }
      s.indexed_at = now;
      s.updated_at = now;
      reindexed++;
    }
  }
  appendAudit(state, user.id, 'knowledge_reindexed', 'knowledge', 'all_approved', { reindexed });
  saveState(state);
  return res.json({ success: true, reindexed, sources: state.knowledge_sources });
});

privateAiStudioRouter.get('/audit-logs', (_req, res) => {
  const state = loadState();
  res.json({ success: true, logs: state.audit_logs });
});

privateAiStudioRouter.put('/settings', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const before = { ...state.settings };
  const rawQuota = req.body?.storage_quota_mb !== undefined ? Number(req.body.storage_quota_mb) : before.storage_quota_mb;
  state.settings = {
    private_local_models_only:
      req.body?.private_local_models_only !== undefined
        ? Boolean(req.body.private_local_models_only)
        : before.private_local_models_only,
    storage_quota_mb: rawQuota <= 0 ? 0 : Math.max(256, Math.round(rawQuota)),
    chunk_size_mb: Math.max(1, Math.min(128, Number(req.body?.chunk_size_mb ?? before.chunk_size_mb))),
    retention_days_conversations: Math.max(
      7,
      Math.min(3650, Number(req.body?.retention_days_conversations ?? before.retention_days_conversations))
    ),
    retention_days_uploads: Math.max(1, Math.min(90, Number(req.body?.retention_days_uploads ?? before.retention_days_uploads))),
    allow_mock_test_adapter:
      req.body?.allow_mock_test_adapter !== undefined ? Boolean(req.body.allow_mock_test_adapter) : before.allow_mock_test_adapter,
    hacos_bridge_enabled:
      req.body?.hacos_bridge_enabled !== undefined ? Boolean(req.body.hacos_bridge_enabled) : before.hacos_bridge_enabled,
    hacos_browser_bridge_enabled:
      req.body?.hacos_browser_bridge_enabled !== undefined
        ? Boolean(req.body.hacos_browser_bridge_enabled)
        : Boolean(before.hacos_browser_bridge_enabled),
    hacos_bridge_require_approval:
      req.body?.hacos_bridge_require_approval !== undefined
        ? Boolean(req.body.hacos_bridge_require_approval)
        : before.hacos_bridge_require_approval,
    default_deploy_target: String(req.body?.default_deploy_target ?? before.default_deploy_target ?? 'staging').slice(0, 120),
  };
  appendAudit(state, user.id, 'settings_updated', 'settings', 'private_ai_studio_settings', { before, after: state.settings });
  saveState(state);
  return res.json({ success: true, settings: state.settings });
});

// Safe .env key-name locator (NEVER returns raw secret values)
privateAiStudioRouter.get('/env-inventory', (_req, res) => {
  return res.json({ success: true, ...buildEnvKeyInventory() });
});

// Deployment gate status (checks cPanel/FTP env keys without exposing secrets)
privateAiStudioRouter.get('/deploy/status', (_req, res) => {
  const state = loadState();
  const inv = buildEnvKeyInventory();
  const requests = state.tool_runs.filter((t) => t.tool_name === 'deploy_request').slice(0, 30);
  return res.json({
    success: true,
    deploy_readiness: inv.deploy_readiness,
    default_deploy_target: state.settings.default_deploy_target || 'staging',
    requests,
  });
});

privateAiStudioRouter.post('/deploy/request', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const target = String(req.body?.target || state.settings.default_deploy_target || 'staging').trim().slice(0, 120);
  const method = ['cpanel_api', 'ftp', 'sftp'].includes(String(req.body?.method)) ? String(req.body.method) : 'cpanel_api';
  const remotePath = String(req.body?.remote_path || '').trim().slice(0, 180);
  const inv = buildEnvKeyInventory();
  const run: StudioToolRun = {
    id: `dep_${crypto.randomBytes(6).toString('hex')}`,
    conversation_id: null,
    tool_name: 'deploy_request',
    arguments_redacted: {
      target,
      method,
      remote_path: remotePath,
      credentials_ready: inv.deploy_readiness.any_method_ready,
    },
    result_summary: `Deployment requested to '${target}' via ${method}. Awaiting explicit superadmin approval.`,
    approval_status: 'pending_approval',
    actor_user_id: user.id,
    created_at: new Date().toISOString(),
  };
  state.tool_runs.unshift(run);
  appendAudit(state, user.id, 'deploy_requested', 'deploy_request', run.id, { target, method, remote_path: remotePath });
  saveState(state);
  return res.status(201).json({ success: true, request: run, deploy_readiness: inv.deploy_readiness });
});

// Isolated full-stack staging workspace (never touches live production files)
privateAiStudioRouter.get('/workspace/files', (_req, res) => {
  fs.mkdirSync(STAGE_WORKSPACE_ROOT, { recursive: true });
  const results: Array<{ path: string; size_bytes: number; updated_at: string }> = [];
  const walk = (dir: string, prefix: string) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(full, rel);
      else if (ent.isFile()) {
        const st = fs.statSync(full);
        results.push({ path: rel, size_bytes: st.size, updated_at: st.mtime.toISOString() });
      }
    }
  };
  walk(STAGE_WORKSPACE_ROOT, '');
  return res.json({ success: true, files: results });
});

privateAiStudioRouter.post('/workspace/stage', (req, res) => {
  const user = (req as any).studioUser;
  const chk = isSafeProjectPath(String(req.body?.path || ''));
  if (!chk.ok) {
    return res.status(422).json({ success: false, error: chk.error });
  }
  const content = String(req.body?.content ?? '');
  const dest = path.resolve(STAGE_WORKSPACE_ROOT, chk.clean);
  if (!dest.startsWith(STAGE_WORKSPACE_ROOT + path.sep)) {
    return res.status(400).json({ success: false, error: 'Staged path escaped isolated workspace.' });
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content, 'utf8');
  const sha = crypto.createHash('sha256').update(content).digest('hex');
  const state = loadState();
  appendAudit(state, user.id, 'workspace_staged', 'workspace_file', chk.clean, { size_bytes: content.length, sha256: sha });
  saveState(state);
  return res.status(201).json({
    success: true,
    staged: {
      path: chk.clean,
      size_bytes: content.length,
      sha256: sha,
      staged_at: new Date().toISOString(),
      live_file_modified: false,
    },
  });
});

// Direct HACOS Private Runtime Bridge (governed by superadmin approval)
privateAiStudioRouter.get('/hacos-bridge', (_req, res) => {
  const state = loadState();
  const requests = state.tool_runs.filter((t) => t.tool_name === 'hacos_bridge_request').slice(0, 50);
  return res.json({
    success: true,
    enabled: state.settings.hacos_bridge_enabled,
    require_approval: state.settings.hacos_bridge_require_approval,
    browser_bridge_enabled: Boolean(state.settings.hacos_browser_bridge_enabled),
    online_nodes: state.nodes.filter((n) => n.status === 'online').map(sanitizeNode),
    requests,
  });
});

privateAiStudioRouter.post('/hacos-bridge/requests', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  if (!state.settings.hacos_bridge_enabled) {
    return res.status(403).json({
      success: false,
      code: 'BRIDGE_DISABLED',
      error: 'HACOS Private Runtime Bridge is disabled in System Settings.',
    });
  }
  const prompt = String(req.body?.prompt || '').trim();
  const department = String(req.body?.department || 'EXEC').trim().slice(0, 32);
  if (!prompt) return res.status(422).json({ success: false, error: 'Prompt is required.' });
  const safePrompt = sanitizePromptForBrowser(prompt);
  const status = state.settings.hacos_bridge_require_approval ? 'pending_approval' : 'approved';
  const run: StudioToolRun = {
    id: `hbr_${crypto.randomBytes(6).toString('hex')}`,
    conversation_id: null,
    tool_name: 'hacos_bridge_request',
    arguments_redacted: { department, prompt_preview: safePrompt.slice(0, 240), prompt_safe: safePrompt },
    result_summary:
      status === 'pending_approval'
        ? 'Queued for superadmin approval before calling private runtime node.'
        : 'Pre-approved for direct dispatch to connected private runtime node.',
    approval_status: status,
    actor_user_id: user.id,
    created_at: new Date().toISOString(),
  };
  state.tool_runs.unshift(run);
  appendAudit(state, user.id, 'hacos_bridge_requested', 'hacos_bridge_request', run.id, { department, status });
  saveState(state);
  return res.status(201).json({ success: true, request: run });
});

// =============================================================================
// Zero-Cloud-Compute Browser Runtime (WebLLM / MLC-LLM)
// Express serves catalog, preparation checks & history persistence ONLY.
// =============================================================================
const BROWSER_RUNTIME_CATALOG = [
  { model_id: 'SmolLM2-360M-Instruct-q4f16_1-MLC', display_name: 'SmolLM2 360M Instruct (Q4F16)', family: 'SmolLM2', parameter_count: '360M', quantization: 'q4f16_1', prepared_format: 'MLC-WebGPU (TVM WASM + shards)', approx_download_mb: 240, vram_required_mb: 376, recommended_ram_gb: 2, low_resource_required: true, required_features: ['shader-f16'], purpose: 'Fastest device verification & smoke-test model', is_coding_focused: false, recommended_for: 'Phones, tablets & older laptops (requires shader-f16)' },
  { model_id: 'SmolLM2-360M-Instruct-q4f32_1-MLC', display_name: 'SmolLM2 360M Instruct (Q4F32)', family: 'SmolLM2', parameter_count: '360M', quantization: 'q4f32_1', prepared_format: 'MLC-WebGPU (TVM WASM + shards)', approx_download_mb: 290, vram_required_mb: 580, recommended_ram_gb: 2, low_resource_required: true, required_features: [], purpose: 'Universal WebGPU smoke-test fallback without shader-f16', is_coding_focused: false, recommended_for: 'Any WebGPU browser lacking shader-f16' },
  { model_id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', display_name: 'Llama 3.2 1B Instruct (Q4F16)', family: 'Llama 3.2', parameter_count: '1B', quantization: 'q4f16_1', prepared_format: 'MLC-WebGPU (TVM WASM + shards)', approx_download_mb: 720, vram_required_mb: 879, recommended_ram_gb: 4, low_resource_required: true, required_features: [], purpose: 'Compact daily assistant & fast local replies', is_coding_focused: false, recommended_for: 'Laptops & flagship phones (4 GB+ free memory)' },
  { model_id: 'Llama-3.2-1B-Instruct-q4f32_1-MLC', display_name: 'Llama 3.2 1B Instruct (Q4F32)', family: 'Llama 3.2', parameter_count: '1B', quantization: 'q4f32_1', prepared_format: 'MLC-WebGPU (TVM WASM + shards)', approx_download_mb: 780, vram_required_mb: 1129, recommended_ram_gb: 4, low_resource_required: true, required_features: [], purpose: 'Compact assistant for WebGPU adapters without f16', is_coding_focused: false, recommended_for: 'Desktop browsers without shader-f16' },
  { model_id: 'Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC', display_name: 'Qwen2.5 Coder 0.5B Instruct (Q4F16)', family: 'Qwen2.5 Coder', parameter_count: '0.5B', quantization: 'q4f16_1', prepared_format: 'MLC-WebGPU (TVM WASM + shards)', approx_download_mb: 420, vram_required_mb: 945, recommended_ram_gb: 4, low_resource_required: true, required_features: [], purpose: 'Ultra-light coding helper & fast browser test', is_coding_focused: true, recommended_for: 'Entry laptops & capable mobile devices' },
  { model_id: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC', display_name: 'Qwen2.5 Coder 1.5B Instruct (Q4F16)', family: 'Qwen2.5 Coder', parameter_count: '1.5B', quantization: 'q4f16_1', prepared_format: 'MLC-WebGPU (TVM WASM + shards)', approx_download_mb: 1050, vram_required_mb: 1630, recommended_ram_gb: 8, low_resource_required: false, required_features: [], purpose: 'Practical local coding & TypeScript/PHP review', is_coding_focused: true, recommended_for: '8 GB+ laptops & desktops with WebGPU' },
  { model_id: 'gemma-2-2b-it-q4f16_1-MLC-1k', display_name: 'Gemma 2 2B Instruct (Q4F16, 1K ctx)', family: 'Gemma 2', parameter_count: '2B', quantization: 'q4f16_1', prepared_format: 'MLC-WebGPU (TVM WASM + shards)', approx_download_mb: 1450, vram_required_mb: 1583, recommended_ram_gb: 8, low_resource_required: true, required_features: ['shader-f16'], purpose: 'Strong general reasoning in compact footprint', is_coding_focused: false, recommended_for: '8 GB+ laptops with shader-f16 WebGPU' },
  { model_id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC', display_name: 'Llama 3.2 3B Instruct (Q4F16)', family: 'Llama 3.2', parameter_count: '3B', quantization: 'q4f16_1', prepared_format: 'MLC-WebGPU (TVM WASM + shards)', approx_download_mb: 1850, vram_required_mb: 2264, recommended_ram_gb: 8, low_resource_required: true, required_features: [], purpose: 'Balanced local assistant (matches 3B tier)', is_coding_focused: false, recommended_for: '8–16 GB laptops & modern GPUs' },
  { model_id: 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC', display_name: 'Qwen2.5 Coder 3B Instruct (Q4F16)', family: 'Qwen2.5 Coder', parameter_count: '3B', quantization: 'q4f16_1', prepared_format: 'MLC-WebGPU (TVM WASM + shards)', approx_download_mb: 1950, vram_required_mb: 2505, recommended_ram_gb: 8, low_resource_required: true, required_features: [], purpose: 'Best compact coding model for laptop WebGPU', is_coding_focused: true, recommended_for: '8–16 GB laptops & desktops' },
  { model_id: 'Phi-3.5-mini-instruct-q4f16_1-MLC-1k', display_name: 'Phi 3.5 Mini Instruct (Q4F16, 1K ctx)', family: 'Phi 3.5', parameter_count: '3.8B', quantization: 'q4f16_1', prepared_format: 'MLC-WebGPU (TVM WASM + shards)', approx_download_mb: 2150, vram_required_mb: 2520, recommended_ram_gb: 8, low_resource_required: true, required_features: [], purpose: 'Strong analytical & code reasoning', is_coding_focused: true, recommended_for: '8–16 GB laptops & dedicated GPUs' },
  { model_id: 'Llama-3.1-8B-Instruct-q4f16_1-MLC-1k', display_name: 'Llama 3.1 8B Instruct (Q4F16, 1K ctx)', family: 'Llama 3.1', parameter_count: '8B', quantization: 'q4f16_1', prepared_format: 'MLC-WebGPU (TVM WASM + shards)', approx_download_mb: 4400, vram_required_mb: 4598, recommended_ram_gb: 16, low_resource_required: false, required_features: [], purpose: 'High-capability 8B local target (desktop GPU)', is_coding_focused: false, recommended_for: '16 GB+ desktops / Apple Silicon / RTX GPUs' },
  { model_id: 'Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC', display_name: 'Qwen2.5 Coder 7B Instruct (Q4F16)', family: 'Qwen2.5 Coder', parameter_count: '7B', quantization: 'q4f16_1', prepared_format: 'MLC-WebGPU (TVM WASM + shards)', approx_download_mb: 4300, vram_required_mb: 5107, recommended_ram_gb: 16, low_resource_required: false, required_features: [], purpose: 'Full 7B local software engineering (desktop GPU)', is_coding_focused: true, recommended_for: '16 GB+ desktops / Apple Silicon / RTX GPUs' },
];

function sanitizePromptForBrowser(prompt: string): string {
  return prompt
    .replace(/(?:sk-|pk_live_|sk_live_|hbk_node_|ghp_|hf_)[A-Za-z0-9_-]{12,}/gi, '[REDACTED_TOKEN]')
    .replace(/(?:PASSWORD|SECRET|API_KEY|API_TOKEN|DB_PASS)\s*[:=]\s*\S+/gi, '[REDACTED_SECRET_ASSIGNMENT]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi, '[REDACTED_PRIVATE_KEY]')
    .slice(0, 4000);
}

privateAiStudioRouter.post('/models/:id/prepare-browser', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const model = state.models.find((m) => m.id === req.params.id);
  if (!model) return res.status(404).json({ success: false, error: 'Model not found.' });

  const fmt = String(model.format || 'gguf').toLowerCase();
  const lowerName = `${model.name || ''} ${model.alias || ''}`.toLowerCase();
  const pm = String(model.parameter_count || model.name || '').match(/(\d+(?:\.\d+)?)\s*b\b/i);
  const paramsB = pm ? Number(pm[1]) : 1.0;

  const isPrebuiltMlc = BROWSER_RUNTIME_CATALOG.some(
    (e) => e.model_id.toLowerCase() === String(model.alias || '').toLowerCase()
  );
  const isMlcArchive = fmt === 'mlc' || String(model.storage_key || '').toLowerCase().includes('mlc-chat-config.json');
  const browserReady = isPrebuiltMlc || isMlcArchive;

  let suggestedId = 'Llama-3.2-1B-Instruct-q4f16_1-MLC';
  if (lowerName.includes('qwen') && lowerName.includes('coder')) {
    suggestedId = paramsB >= 6 ? 'Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC'
      : paramsB >= 2.5 ? 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC'
      : paramsB >= 1.2 ? 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC'
      : 'Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC';
  } else if (lowerName.includes('llama') && paramsB >= 2.2 && paramsB <= 3.5) {
    suggestedId = 'Llama-3.2-3B-Instruct-q4f16_1-MLC';
  } else if (lowerName.includes('llama') && paramsB >= 6) {
    suggestedId = 'Llama-3.1-8B-Instruct-q4f16_1-MLC-1k';
  } else if (lowerName.includes('gemma')) {
    suggestedId = 'gemma-2-2b-it-q4f16_1-MLC-1k';
  } else if (lowerName.includes('phi')) {
    suggestedId = 'Phi-3.5-mini-instruct-q4f16_1-MLC-1k';
  }

  const estVramMb = Math.max(376, Math.ceil(paramsB * 760));
  const downloadMb = model.size_bytes > 0 ? Math.ceil(model.size_bytes / (1024 * 1024)) : Math.ceil(estVramMb * 0.78);
  const slug = String(model.name || 'model').replace(/[^a-zA-Z0-9._-]+/g, '-');
  const conversionCommands = browserReady
    ? []
    : [
        '# Run on a workstation/GPU machine (shared hosting cannot run TVM/mlc_llm):',
        'pip install --pre -U -f https://mlc.ai/wheels mlc-llm-nightly mlc-ai-nightly',
        `mlc_llm convert_weight ./hf_model_dir --quantization q4f16_1 -o ./dist/${slug}-MLC`,
        `mlc_llm gen_config ./hf_model_dir --quantization q4f16_1 --conv-template llama-3 -o ./dist/${slug}-MLC`,
        `mlc_llm compile ./dist/${slug}-MLC/mlc-chat-config.json --device webgpu -o ./dist/${slug}-MLC/model.wasm`,
      ];

  const preparation = {
    model_id: model.id,
    model_name: model.name,
    original_format: fmt.toUpperCase(),
    prepared_format: browserReady ? 'MLC-WebGPU (TVM WASM + shards)' : 'Conversion Required → MLC-WebGPU',
    browser_ready: browserReady,
    preparation_status: browserReady ? 'prepared' : ['gguf', 'safetensors', 'onnx', 'hf'].includes(fmt) ? 'requires_mlc_conversion' : 'unsupported_format',
    download_size_mb: downloadMb,
    required_vram_mb: estVramMb,
    recommended_device_ram_gb: estVramMb >= 4000 ? 16 : estVramMb >= 1800 ? 8 : 4,
    lifecycle_state: browserReady ? 'prepared' : 'validated',
    summary: browserReady
      ? 'Verified MLC-WebGPU format. Ready to download and run inside a WebGPU browser.'
      : `Original file is '${fmt}' — WebLLM cannot execute arbitrary .${fmt} files directly. Convert to MLC-WebGPU on a workstation or load '${suggestedId}' directly in your browser.`,
    technical_reason: browserReady
      ? 'Manifest matches an official MLC / WebLLM prebuilt configuration (weight shards + compiled WASM model library).'
      : 'WebLLM executes TVM/MLC-compiled WebGPU shaders + sharded params (mlc-chat-config.json, ndarray-cache.json, *.bin, model.wasm). cPanel/PHP cannot run TVM compilation.',
    conversion_commands: conversionCommands,
    suggested_prebuilt_model_id: suggestedId,
    checked_at: new Date().toISOString(),
  };

  model.status = browserReady ? 'ready_to_configure' : 'compatibility_checked';
  model.validation_notes = preparation.summary;
  model.updated_at = preparation.checked_at;
  appendAudit(state, user.id, 'model_browser_prepared', 'model', model.id, { preparation_status: preparation.preparation_status, browser_ready: browserReady });
  saveState(state);
  return res.json({ success: true, model, preparation });
});

privateAiStudioRouter.get('/browser-runtime/catalog', (_req, res) => {
  return res.json({
    success: true,
    runtime: 'browser_webllm',
    server_executes_inference: false,
    models: BROWSER_RUNTIME_CATALOG,
    note: 'Verified prebuilt MLC-WebGPU models download directly into the admin browser cache and execute on your device GPU.',
  });
});

privateAiStudioRouter.post('/browser-runtime/messages', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const userPrompt = String(req.body?.user_message || '').trim();
  const assistantReply = String(req.body?.assistant_message || '');
  const modelId = String(req.body?.model_id || 'WebLLM Local').slice(0, 180);
  const deviceLabel = String(req.body?.device_label || 'Browser Device').slice(0, 140);
  const tokenCount = Math.max(0, Number(req.body?.token_count || 0));
  const latencyMs = Math.max(0, Number(req.body?.latency_ms || 0));
  const stopped = Boolean(req.body?.stopped);

  if (!userPrompt || !assistantReply.trim()) {
    return res.status(422).json({ success: false, error: 'user_message and assistant_message are required.' });
  }

  const now = new Date().toISOString();
  let conv = req.body?.conversation_id
    ? state.conversations.find((c) => c.id === req.body.conversation_id && c.owner_user_id === user.id)
    : undefined;
  if (!conv) {
    conv = {
      id: `cnv_${crypto.randomBytes(8).toString('hex')}`,
      owner_user_id: user.id,
      title: userPrompt.replace(/\s+/g, ' ').slice(0, 72),
      mode: req.body?.mode === 'coding' ? 'coding' : 'chat',
      model_id: modelId,
      system_prompt: null,
      created_at: now,
      updated_at: now,
      messages: [],
    };
    state.conversations.unshift(conv);
  }

  const userMsg: StudioMessage = {
    id: `msg_${crypto.randomBytes(8).toString('hex')}`,
    conversation_id: conv.id,
    role: 'user',
    content: userPrompt,
    is_mock: false,
    token_count: Math.ceil(userPrompt.length / 4),
    latency_ms: 0,
    status: 'completed',
    created_at: now,
  };
  const astMsg: StudioMessage = {
    id: `msg_${crypto.randomBytes(8).toString('hex')}`,
    conversation_id: conv.id,
    role: 'assistant',
    content: assistantReply,
    model_name: modelId,
    runtime_mode: `local_browser_webllm (${deviceLabel})`,
    is_mock: false,
    token_count: tokenCount,
    latency_ms: latencyMs,
    status: stopped ? 'stopped' : 'completed',
    created_at: now,
  };
  conv.messages.push(userMsg, astMsg);
  conv.updated_at = now;
  appendAudit(state, user.id, 'local_browser_chat_saved', 'conversation', conv.id, {
    model_id: modelId,
    device_label: deviceLabel,
    token_count: tokenCount,
    latency_ms: latencyMs,
    server_executes_inference: false,
  });
  saveState(state);
  return res.status(201).json({ success: true, conversation_id: conv.id, user_message: userMsg, assistant_message: astMsg });
});

privateAiStudioRouter.get('/hacos-bridge/local-tasks', (_req, res) => {
  const state = loadState();
  const enabled = Boolean(state.settings.hacos_bridge_enabled && state.settings.hacos_browser_bridge_enabled);
  if (!enabled) {
    return res.json({
      success: true,
      enabled: false,
      execution_notice: 'Browser-session HACOS worker is disabled. Enable both HACOS Private Bridge and Browser-Session Local Worker to claim tasks. NOT server-side HACOS inference.',
      tasks: [],
    });
  }
  const tasks = state.tool_runs
    .filter((t) => t.tool_name === 'hacos_bridge_request' && t.approval_status === 'approved')
    .slice(0, 20)
    .map((t) => ({
      id: t.id,
      department: String(t.arguments_redacted?.department || 'EXEC'),
      prompt: sanitizePromptForBrowser(String(t.arguments_redacted?.prompt_safe || t.arguments_redacted?.prompt_preview || '')),
      approval_status: t.approval_status,
      created_at: t.created_at,
    }));
  return res.json({
    success: true,
    enabled: true,
    execution_notice: 'Tasks execute strictly inside your active browser WebGPU session (browser_session_local). Unavailable when this tab closes; NOT server-side HACOS inference.',
    tasks,
  });
});

privateAiStudioRouter.post('/hacos-bridge/local-tasks/:id/complete', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  if (!state.settings.hacos_bridge_enabled || !state.settings.hacos_browser_bridge_enabled) {
    return res.status(403).json({ success: false, code: 'BROWSER_BRIDGE_DISABLED', error: 'HACOS Browser-Session Local Worker is disabled.' });
  }
  const row = state.tool_runs.find((t) => t.id === req.params.id && t.tool_name === 'hacos_bridge_request' && t.approval_status === 'approved');
  if (!row) return res.status(404).json({ success: false, error: 'Approved HACOS task not found or already executed.' });
  const responseText = String(req.body?.response_text || '').trim().slice(0, 12000);
  if (!responseText) return res.status(422).json({ success: false, error: 'response_text is required.' });
  const modelId = String(req.body?.model_id || 'WebLLM Local').slice(0, 160);
  const deviceLabel = String(req.body?.device_label || 'Browser Device').slice(0, 140);
  const tokenCount = Math.max(0, Number(req.body?.token_count || 0));
  const latencyMs = Math.max(0, Number(req.body?.latency_ms || 0));
  row.approval_status = 'executed';
  row.approved_by_user_id = user.id;
  row.approved_at = new Date().toISOString();
  row.result_summary = `Completed via browser_session_local (${deviceLabel}, model: ${modelId}, ${tokenCount} tok, ${latencyMs} ms). NOT server-side HACOS inference.\n\n${responseText}`;
  appendAudit(state, user.id, 'hacos_local_task_completed', 'hacos_bridge_request', row.id, { execution_source: 'browser_session_local', model_id: modelId, device_label: deviceLabel });
  saveState(state);
  return res.json({ success: true, task_id: row.id, execution_source: 'browser_session_local', request: row });
});

// =============================================================================
// Live Model Downloader (Hugging Face GGUF Hub Search + Streaming HTTPS Pull)
// =============================================================================
function isSafePublicDownloadUrl(rawUrl: string): { ok: boolean; parsed?: URL; error?: string } {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === 'metadata.google.internal' ||
      host === 'metadata.internal'
    ) {
      return { ok: false, error: 'Private, loopback, and cloud metadata addresses are blocked for security.' };
    }
    return { ok: true, parsed };
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
}

privateAiStudioRouter.get('/models/hub/search', async (req, res) => {
  const q = String(req.query.q || 'gguf coder').trim();
  try {
    const url = `https://huggingface.co/api/models?search=${encodeURIComponent(q)}&filter=gguf&sort=downloads&direction=-1&limit=12`;
    const r = await fetch(url, {
      headers: {
        'User-Agent': 'HAMBAK-Private-AI-Studio/1.0',
        ...(process.env.HF_TOKEN ? { Authorization: `Bearer ${process.env.HF_TOKEN}` } : {}),
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) {
      return res.status(502).json({ success: false, error: `Hugging Face Hub returned HTTP ${r.status}.` });
    }
    const data = (await r.json()) as any[];
    const items = (Array.isArray(data) ? data : []).map((m) => ({
      id: String(m.id || m.modelId || ''),
      downloads: Number(m.downloads || 0),
      likes: Number(m.likes || 0),
      private: Boolean(m.private),
      gated: Boolean(m.gated),
      last_modified: m.lastModified || null,
    }));
    return res.json({ success: true, query: q, results: items, hf_token_configured: Boolean(process.env.HF_TOKEN) });
  } catch (err: any) {
    return res.status(502).json({ success: false, error: err?.message || 'Unable to reach Hugging Face Hub.' });
  }
});

privateAiStudioRouter.get('/models/hub/files', async (req, res) => {
  const repoId = String(req.query.repo || '').trim();
  if (!/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repoId)) {
    return res.status(422).json({ success: false, error: 'Invalid Hugging Face repository id (expected owner/repo).' });
  }
  try {
    const url = `https://huggingface.co/api/models/${repoId}/tree/main`;
    const r = await fetch(url, {
      headers: {
        'User-Agent': 'HAMBAK-Private-AI-Studio/1.0',
        ...(process.env.HF_TOKEN ? { Authorization: `Bearer ${process.env.HF_TOKEN}` } : {}),
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) {
      return res.status(502).json({ success: false, error: `Hugging Face tree lookup returned HTTP ${r.status}.` });
    }
    const tree = (await r.json()) as any[];
    const files = (Array.isArray(tree) ? tree : [])
      .filter((item) => item?.type === 'file')
      .filter((item) => {
        const ext = path.extname(String(item.path || '')).replace(/^\./, '').toLowerCase();
        return ALLOWED_EXTENSIONS.includes(ext);
      })
      .map((item) => ({
        path: String(item.path),
        size_bytes: Number(item.size || item.lfs?.size || 0),
        download_url: `https://huggingface.co/${repoId}/resolve/main/${encodeURIComponent(String(item.path)).replace(/%2F/g, '/')}`,
      }))
      .sort((a, b) => a.size_bytes - b.size_bytes);
    return res.json({ success: true, repo: repoId, files });
  } catch (err: any) {
    return res.status(502).json({ success: false, error: err?.message || 'Unable to list repository files.' });
  }
});

privateAiStudioRouter.get('/models/downloads', (_req, res) => {
  const state = loadState();
  return res.json({ success: true, jobs: state.download_jobs || [] });
});

privateAiStudioRouter.post('/models/download', (req, res) => {
  const user = (req as any).studioUser;
  const state = loadState();
  const sourceUrl = String(req.body?.url || '').trim();
  const check = isSafePublicDownloadUrl(sourceUrl);
  if (!check.ok || !check.parsed) {
    return res.status(422).json({ success: false, error: check.error || 'Invalid download URL.' });
  }

  const rawName = path.basename(decodeURIComponent(check.parsed.pathname || 'model.gguf')).split('?')[0];
  const ext = path.extname(rawName).replace(/^\./, '').toLowerCase();
  if (!rawName || !ALLOWED_EXTENSIONS.includes(ext)) {
    return res.status(422).json({
      success: false,
      error: `URL filename extension '.${ext || 'none'}' is not allowed. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}`,
    });
  }

  const modelName = String(req.body?.model_name || rawName.replace(/\.[^.]+$/, '')).trim().slice(0, 180);
  const format = ALLOWED_FORMATS.includes(ext) ? ext : 'gguf';
  const jobId = `dlj_${crypto.randomBytes(7).toString('hex')}`;
  const storageKey = `mdl_${crypto.randomBytes(10).toString('hex')}.${ext}`;
  const now = new Date().toISOString();

  const job: DownloadJob = {
    id: jobId,
    model_name: modelName || rawName,
    source_url: sourceUrl,
    target_filename: rawName,
    format,
    storage_key: storageKey,
    downloaded_bytes: 0,
    total_bytes: Number(req.body?.expected_size_bytes || 0),
    percent: 0,
    speed_mbps: 0,
    status: 'queued',
    error_message: null,
    model_id: null,
    created_at: now,
    updated_at: now,
  };
  if (!Array.isArray(state.download_jobs)) state.download_jobs = [];
  state.download_jobs.unshift(job);
  appendAudit(state, user.id, 'model_download_started', 'download_job', jobId, { model_name: job.model_name, target_filename: rawName, host: check.parsed.hostname });
  saveState(state);

  const controller = new AbortController();
  activeDownloads.set(jobId, controller);

  // Fire-and-forget real streaming download directly to private storage
  (async () => {
    fs.mkdirSync(PRIVATE_STORAGE_ROOT, { recursive: true });
    const finalPath = path.resolve(PRIVATE_STORAGE_ROOT, path.basename(storageKey));
    const isHf = check.parsed!.hostname.toLowerCase().endsWith('huggingface.co');
    const startedAt = Date.now();
    let lastSaveAt = 0;

    const patchJob = (updates: Partial<DownloadJob>, forceSave = false) => {
      const t = Date.now();
      if (!forceSave && t - lastSaveAt < 1000) return;
      lastSaveAt = t;
      const st = loadState();
      const target = (st.download_jobs || []).find((j) => j.id === jobId);
      if (target) {
        Object.assign(target, updates, { updated_at: new Date().toISOString() });
        saveState(st);
      }
    };

    try {
      patchJob({ status: 'downloading' }, true);
      const r = await fetch(sourceUrl, {
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'HAMBAK-Private-AI-Studio/1.0',
          ...(isHf && process.env.HF_TOKEN ? { Authorization: `Bearer ${process.env.HF_TOKEN}` } : {}),
        },
      });
      if (!r.ok || !r.body) {
        throw new Error(`Remote server returned HTTP ${r.status}`);
      }
      const totalHeader = Number(r.headers.get('content-length') || 0);
      const totalBytes = totalHeader > 0 ? totalHeader : job.total_bytes;
      const out = fs.createWriteStream(finalPath);
      const hash = crypto.createHash('sha256');
      let downloaded = 0;
      const reader = r.body.getReader();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          out.write(Buffer.from(value));
          hash.update(value);
          downloaded += value.length;
          const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
          const speedMbps = +((downloaded / (1024 * 1024)) / elapsedSec).toFixed(2);
          const pct = totalBytes > 0 ? Math.min(99, Math.round((downloaded / totalBytes) * 100)) : 0;
          patchJob({ downloaded_bytes: downloaded, total_bytes: totalBytes, percent: pct, speed_mbps: speedMbps });
        }
      }
      await new Promise<void>((resolve, reject) => {
        out.end(() => resolve());
        out.on('error', reject);
      });

      patchJob({ status: 'verifying', downloaded_bytes: downloaded, total_bytes: downloaded, percent: 100 }, true);
      const sha = hash.digest('hex');

      const st = loadState();
      const modelId = `mdl_${crypto.randomBytes(8).toString('hex')}`;
      const modelNow = new Date().toISOString();
      st.models.unshift({
        id: modelId,
        name: job.model_name,
        format,
        architecture: req.body?.architecture || null,
        parameter_count: req.body?.parameter_count || null,
        quantization: req.body?.quantization || null,
        context_length: req.body?.context_length ? Number(req.body.context_length) : 4096,
        licence: req.body?.licence || null,
        checksum_sha256: sha,
        storage_key: storageKey,
        size_bytes: downloaded,
        file_count: 1,
        upload_owner_id: user.id,
        status: 'integrity_checked',
        validation_notes: `Downloaded live from ${check.parsed!.hostname} and verified via streaming SHA-256. Stored privately outside webroot; NOT running until loaded by a compatible runtime node.`,
        created_at: modelNow,
        updated_at: modelNow,
      });
      const j = (st.download_jobs || []).find((x) => x.id === jobId);
      if (j) {
        j.status = 'completed';
        j.model_id = modelId;
        j.downloaded_bytes = downloaded;
        j.total_bytes = downloaded;
        j.percent = 100;
        j.updated_at = modelNow;
      }
      appendAudit(st, user.id, 'model_download_completed', 'model', modelId, { job_id: jobId, size_bytes: downloaded, checksum_sha256: sha });
      saveState(st);
    } catch (err: any) {
      try {
        if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
      } catch {
        // ignore cleanup
      }
      const isCancelled = controller.signal.aborted;
      patchJob(
        {
          status: isCancelled ? 'cancelled' : 'failed',
          error_message: isCancelled ? 'Cancelled by superadmin.' : (err?.message || 'Download failed.'),
        },
        true
      );
    } finally {
      activeDownloads.delete(jobId);
    }
  })();

  return res.status(202).json({ success: true, job });
});

privateAiStudioRouter.post('/models/downloads/:job_id/cancel', (req, res) => {
  const jobId = String(req.params.job_id || '');
  const ctrl = activeDownloads.get(jobId);
  if (ctrl) {
    ctrl.abort();
    return res.json({ success: true, cancelled: true, id: jobId });
  }
  const state = loadState();
  const job = (state.download_jobs || []).find((j) => j.id === jobId);
  if (!job) return res.status(404).json({ success: false, error: 'Download job not found.' });
  if (job.status === 'queued' || job.status === 'downloading') {
    job.status = 'cancelled';
    job.error_message = 'Cancelled by superadmin.';
    job.updated_at = new Date().toISOString();
    saveState(state);
  }
  return res.json({ success: true, cancelled: true, id: jobId });
});

// =============================================================================
// GitHub Public Repo Browser / Importer (strictly pinned to api.github.com)
// =============================================================================
privateAiStudioRouter.post('/import/github', async (req, res) => {
  const rawRepo = String(req.body?.repo || '').trim();
  const subPath = String(req.body?.path || '').replace(/^\/+|\/+$/g, '');
  let repo = rawRepo;
  const urlMatch = rawRepo.match(/github\.com\/([a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+)/i);
  if (urlMatch) repo = urlMatch[1].replace(/\.git$/i, '');
  if (!/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repo)) {
    return res.status(422).json({ success: false, error: 'Enter a valid GitHub repo (owner/name) or URL.' });
  }
  try {
    const apiUrl = `https://api.github.com/repos/${repo}/contents/${subPath ? encodeURIComponent(subPath).replace(/%2F/g, '/') : ''}`;
    const r = await fetch(apiUrl, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'HAMBAK-Private-AI-Studio/1.0',
        ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) {
      return res.status(r.status === 404 ? 404 : 502).json({
        success: false,
        error: r.status === 404 ? 'Repository or path not found (for private repos, set GITHUB_TOKEN in server .env).' : `GitHub returned HTTP ${r.status}.`,
      });
    }
    const payload = (await r.json()) as any;
    if (Array.isArray(payload)) {
      return res.json({
        success: true,
        repo,
        type: 'dir',
        path: subPath,
        entries: payload.slice(0, 120).map((e) => ({
          name: String(e.name),
          path: String(e.path),
          type: e.type === 'dir' ? 'dir' : 'file',
          size: Number(e.size || 0),
        })),
      });
    }
    const content = payload.encoding === 'base64' && payload.content
      ? Buffer.from(String(payload.content).replace(/\n/g, ''), 'base64').toString('utf8').slice(0, 200000)
      : '';
    return res.json({
      success: true,
      repo,
      type: 'file',
      path: String(payload.path || subPath),
      name: String(payload.name || path.basename(subPath)),
      size: Number(payload.size || content.length),
      content,
    });
  } catch (err: any) {
    return res.status(502).json({ success: false, error: err?.message || 'Unable to reach GitHub API.' });
  }
});

// =============================================================================
// Hardware Compatibility Checker & Universal Scaling Matrix (3B -> 70B+ / 120B+)
// =============================================================================
const SCALING_MATRIX = [
  { tier: '3B', params_b: 3.0, label: '3B Compact (Edge / Quick Testing)', is_next_target: false, q4_weights_gb: 2.0, ram_required_gb: 5.0, vram_required_gb: 3.5, fp16_vram_gb: 8.0, recommended_hardware: '4–8 GB RAM CPU VPS or 4–6 GB GPU', multi_user_profile: '2–4 concurrent users on 16 GB node; single user on 6 GB', preferred_runtime: 'llama.cpp or Ollama' },
  { tier: '7B/8B', params_b: 8.0, label: '7B / 8B Practical Target (Coding & Studio)', is_next_target: true, q4_weights_gb: 4.9, ram_required_gb: 9.5, vram_required_gb: 7.5, fp16_vram_gb: 19.0, recommended_hardware: '16 GB RAM VPS or RTX 3060 / 4060 / L4 (12–24 GB VRAM)', multi_user_profile: '4–8 concurrent users on 24 GB GPU with continuous batching', preferred_runtime: 'llama.cpp, Ollama, or vLLM' },
  { tier: '14B', params_b: 14.0, label: '14B Strong Engineering & Analysis', is_next_target: false, q4_weights_gb: 8.7, ram_required_gb: 16.0, vram_required_gb: 13.0, fp16_vram_gb: 32.0, recommended_hardware: '24–32 GB RAM or single 16–24 GB GPU (RTX 4090 / L4 / A10)', multi_user_profile: '4–10 concurrent users on 24 GB GPU (vLLM / llama-server)', preferred_runtime: 'vLLM or llama.cpp' },
  { tier: '32B', params_b: 32.0, label: '32B Advanced Full-Stack Coding', is_next_target: false, q4_weights_gb: 19.8, ram_required_gb: 32.0, vram_required_gb: 24.0, fp16_vram_gb: 72.0, recommended_hardware: '48–64 GB RAM or 1×48 GB (A6000/L40S) / 2×24 GB GPUs', multi_user_profile: '6–16 concurrent users on L40S / A6000 with vLLM', preferred_runtime: 'vLLM (recommended) or llama.cpp' },
  { tier: '70B', params_b: 70.0, label: '70B Frontier Self-Hosted', is_next_target: false, q4_weights_gb: 42.5, ram_required_gb: 64.0, vram_required_gb: 48.0, fp16_vram_gb: 152.0, recommended_hardware: '2×48 GB (L40S/A6000) or 1×80 GB A100/H100 (AWQ/Q4) — 2×80 GB for FP16', multi_user_profile: '10–30+ concurrent users on 2×80 GB A100/H100 cluster', preferred_runtime: 'vLLM tensor-parallel cluster' },
  { tier: '120B+', params_b: 120.0, label: '120B+ Enterprise Multi-GPU', is_next_target: false, q4_weights_gb: 74.0, ram_required_gb: 112.0, vram_required_gb: 88.0, fp16_vram_gb: 260.0, recommended_hardware: '2–4×80 GB H100/A100 or dedicated inference cluster', multi_user_profile: 'High-throughput multi-department / HACOS production scale', preferred_runtime: 'vLLM multi-GPU / Ray Serve' },
];

function hasBinary(bin: string): boolean {
  try {
    execFileSync('which', [bin], { stdio: 'ignore', timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

function probePreviewHardware() {
  const totalMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeMb = Math.round(os.freemem() / (1024 * 1024));
  const cpus = os.cpus();
  const hasLlama = hasBinary('llama-server') || hasBinary('llama-cli');
  const hasOllama = hasBinary('ollama');
  const hasVllm = hasBinary('vllm');
  let gpuName: string | null = null;
  let vramTotalMb = 0;
  let vramFreeMb = 0;
  if (hasBinary('nvidia-smi')) {
    try {
      const out = execFileSync('nvidia-smi', ['--query-gpu=name,memory.total,memory.free', '--format=csv,noheader,nounits'], { encoding: 'utf8', timeout: 3000 }).trim();
      const parts = out.split('\n')[0]?.split(',').map((s) => s.trim()) || [];
      if (parts.length >= 3) {
        gpuName = parts[0];
        vramTotalMb = Number(parts[1]) || 0;
        vramFreeMb = Number(parts[2]) || 0;
      }
    } catch {
      // ignore if GPU not accessible
    }
  }
  return {
    environment_type: 'preview_container' as const,
    shell_exec_allowed: true,
    ffi_loaded: false,
    can_execute_gguf_directly_in_php: false,
    cpu_model: cpus[0]?.model || null,
    cpu_cores_visible: cpus.length || null,
    host_ram_total_mb: totalMb,
    host_ram_available_mb: freeMb,
    host_ram_note: 'Measured live from preview container OS (not the cPanel production server).',
    gpu_detected: Boolean(gpuName),
    gpu_name: gpuName,
    gpu_vram_total_mb: vramTotalMb,
    gpu_vram_free_mb: vramFreeMb,
    disk_free_gb: null,
    installed_runtimes: { llama_cpp: hasLlama, ollama: hasOllama, vllm: hasVllm },
    any_local_runtime_installed: hasLlama || hasOllama || hasVllm,
    studio_management_operational: true,
    probed_at: new Date().toISOString(),
  };
}

privateAiStudioRouter.get('/runtime/hardware-check', (req, res) => {
  const state = loadState();
  const modelId = String(req.query.model_id || '').trim();
  const ctxOverride = Number(req.query.context_length || 0);
  const paramsOverride = String(req.query.params_b || '').trim();
  const quantOverride = String(req.query.quantization || '').trim();
  const sizeOverride = Number(req.query.size_bytes || 0);

  const onlineNode = state.nodes.find((n) => n.status === 'online' && n.runtime_type !== 'mock_test') || null;
  let model: any;
  if (modelId) {
    model = state.models.find((m) => m.id === modelId);
    if (!model) return res.status(404).json({ success: false, error: 'Model not found.' });
    model = {
      ...model,
      context_length: ctxOverride >= 512 ? ctxOverride : (model.context_length || 4096),
      quantization: quantOverride || model.quantization,
    };
  } else {
    const pLabel = paramsOverride ? `${paramsOverride.replace(/b$/i, '')}B` : '8B';
    model = {
      name: `Simulated ${pLabel} Model`,
      parameter_count: pLabel,
      quantization: quantOverride || 'Q4_K_M',
      context_length: ctxOverride >= 512 ? ctxOverride : 4096,
      size_bytes: sizeOverride > 0 ? sizeOverride : 0,
      status: 'simulated',
    };
  }

  const host = probePreviewHardware();
  const rawText = `${model.parameter_count || ''} ${model.quantization || ''} ${model.name || ''}`.toUpperCase();
  const pm = rawText.match(/(\d+(?:\.\d+)?)\s*B\b/);
  let paramsB = pm ? Number(pm[1]) : 0;
  const qm = rawText.match(/\b(Q2_K|Q3_K_[SML]|Q4_0|Q4_1|Q4_K_[SML]|Q5_0|Q5_1|Q5_K_[SML]|Q6_K|Q8_0|FP16|BF16|FP32|INT4|INT8)\b/);
  const quant = qm ? qm[1] : String(model.quantization || 'Q4_K_M').toUpperCase();
  const bpp = quant.includes('FP32') ? 4.0
    : (quant.includes('FP16') || quant.includes('BF16')) ? 2.0
    : (quant.includes('Q8') || quant.includes('INT8')) ? 1.08
    : quant.includes('Q6') ? 0.84
    : quant.includes('Q5') ? 0.72
    : quant.includes('Q3') ? 0.50
    : quant.includes('Q2') ? 0.37
    : 0.62;
  if (paramsB <= 0 && Number(model.size_bytes || 0) > 100 * 1024 * 1024) {
    paramsB = +(Number(model.size_bytes) / (1024 ** 3) / bpp).toFixed(1);
  }
  const paramsLabel = paramsB > 0 ? `${String(paramsB).replace(/\.0$/, '')}B` : 'Unknown';
  const ctx = Math.max(512, Number(model.context_length || 4096));
  const weightsMb = Number(model.size_bytes || 0) > 0
    ? Math.ceil(Number(model.size_bytes) / (1024 * 1024))
    : (paramsB > 0 ? Math.ceil(paramsB * 1024 * bpp) : 2048);
  const kvFactor = paramsB >= 60 ? 320 : paramsB >= 28 ? 220 : paramsB >= 12 ? 160 : paramsB >= 6 ? 128 : 96;
  const kvCacheMb = Math.ceil((ctx / 1024) * kvFactor);
  const overheadMb = paramsB >= 30 ? 2048 : paramsB >= 7 ? 1536 : 1024;
  const requiredRamMb = weightsMb + kvCacheMb + overheadMb + 1024;
  const requiredVramMb = weightsMb + kvCacheMb + Math.ceil(overheadMb * 0.65);

  const availRamMb = host.host_ram_available_mb;
  const availVramMb = host.gpu_vram_free_mb;
  const runtimeCompatible = Boolean(onlineNode) || host.any_local_runtime_installed;
  const fitsVram = availVramMb > 0 && availVramMb >= requiredVramMb;
  const fitsRam = availRamMb >= requiredRamMb;
  const canLoadAndRun = runtimeCompatible && (fitsVram || fitsRam);
  const concurrentSlots = canLoadAndRun
    ? 1 + Math.floor(Math.max(0, (fitsVram ? availVramMb - requiredVramMb : availRamMb - requiredRamMb)) / Math.max(256, kvCacheMb))
    : 0;
  const multiUserVerdict = !canLoadAndRun ? 'not_runnable' : concurrentSlots >= 3 ? 'multi_user_ready' : 'single_user_only';
  const st = String(model.status || 'stored').toLowerCase();
  const lifecycleState = st === 'running' && onlineNode ? 'running'
    : st === 'loaded' && onlineNode ? 'loaded'
    : ['integrity_checked', 'metadata_inspected', 'compatibility_checked', 'ready_to_configure'].includes(st) ? 'validated'
    : 'stored';
  let recommendedTier = '120B+';
  for (const t of SCALING_MATRIX) {
    if (paramsB <= t.params_b + 1.5) { recommendedTier = t.tier; break; }
  }
  const explanation = !runtimeCompatible
    ? 'No inference engine (llama.cpp, Ollama, or vLLM) is installed locally and no runtime node is connected. Raw .gguf weights cannot run without an inference engine.'
    : (!fitsVram && !fitsRam)
    ? 'Insufficient available RAM/VRAM to load this model safely.'
    : fitsVram
    ? 'Fits in available GPU VRAM on the connected runtime.'
    : 'Fits in available system RAM (CPU inference).';

  return res.json({
    success: true,
    compatibility: {
      model_name: model.name,
      parameter_count: paramsLabel,
      parameter_billions: paramsB,
      quantization: quant,
      context_length: ctx,
      weights_mb: weightsMb,
      kv_cache_mb: kvCacheMb,
      required_ram_mb: requiredRamMb,
      required_ram_gb: +(requiredRamMb / 1024).toFixed(1),
      required_vram_mb: requiredVramMb,
      required_vram_gb: +(requiredVramMb / 1024).toFixed(1),
      available_ram_mb: availRamMb,
      available_ram_gb: +(availRamMb / 1024).toFixed(2),
      available_vram_mb: availVramMb,
      available_vram_gb: +(availVramMb / 1024).toFixed(2),
      available_source: onlineNode ? `runtime_node:${onlineNode.name}` : 'preview_container',
      installed_runtime: onlineNode ? onlineNode.runtime_type : (host.any_local_runtime_installed ? 'local_binary' : 'none_installed'),
      runtime_compatible: runtimeCompatible,
      can_load_and_run: canLoadAndRun,
      can_handle_multiple_users: multiUserVerdict === 'multi_user_ready',
      multi_user_verdict: multiUserVerdict,
      estimated_concurrent_users: concurrentSlots,
      lifecycle_state: lifecycleState,
      recommended_tier: recommendedTier,
      next_practical_target: '7B/8B',
      explanation,
      host,
      connected_node: onlineNode ? { id: onlineNode.id, name: onlineNode.name, runtime_type: onlineNode.runtime_type, status: onlineNode.status } : null,
      scaling_matrix: SCALING_MATRIX,
    },
  });
});

// ============================================================================
// Runtime Binary Distribution, Unified Devices, Routing & Node Queue Parity
// ============================================================================

const RUNTIME_BINARIES_ROOT = path.resolve(PROJECT_ROOT, 'public', 'downloads', 'runtimes');
const ANDROID_KIT_DIR = path.resolve(PROJECT_ROOT, 'tools', 'hambak-android-ai-node');
const ANDROID_KIT_ZIP = path.resolve(PROJECT_ROOT, 'public', 'downloads', 'hambak-android-ai-node-v1.2.1.zip');
const NODE_ONLINE_TTL_SEC = 180;

const DEVICE_CLASS_LABELS: Record<string, string> = {
  always_on_server: 'Always-On HAMBAK Server',
  laptop_hp: 'HP Laptop Node',
  laptop_toshiba: 'Toshiba Laptop Node',
  android_local: 'Android Local Device',
  ios_local: 'iOS Local Device',
  browser_local: 'Browser WebLLM (This Device)',
  mock_test: 'Mock Test Adapter',
  desktop_or_laptop: 'Desktop / Laptop Node',
};

function isPathInsideRoot(candidatePath: string, rootPath: string): boolean {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedTarget = path.resolve(candidatePath);
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(resolvedRoot + path.sep);
}

function fileSha256Hex(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex');
}

function streamFileWithRange(
  req: Request,
  res: Response,
  filePath: string,
  downloadName: string,
  contentType = 'application/octet-stream',
  extraHeaders: Record<string, string> = {}
): void {
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${downloadName.replace(/["\\\r\n]/g, '_')}"`);
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }

  const rangeHeader = String(req.headers.range || '').trim();
  if (rangeHeader && totalSize > 0) {
    const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
    if (!match) {
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.status(416).json({ success: false, error: 'Malformed Range header.' });
      return;
    }
    let start = match[1] ? Number(match[1]) : 0;
    let end = match[2] ? Number(match[2]) : totalSize - 1;
    if (!match[1] && match[2]) {
      const suffix = Number(match[2]);
      start = Math.max(0, totalSize - suffix);
      end = totalSize - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.status(416).json({ success: false, error: 'Requested range not satisfiable.' });
      return;
    }
    end = Math.min(end, totalSize - 1);
    const chunkLen = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(chunkLen));
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', String(totalSize));
  fs.createReadStream(filePath).pipe(res);
}

function loadRuntimeBinaryManifest() {
  const manifestPath = path.join(RUNTIME_BINARIES_ROOT, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return {
      schema_version: 2,
      kit_version: '1.2.0',
      updated_at: new Date().toISOString(),
      artifacts: [] as any[],
      manifest_exists: false,
    };
  }
  const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const rawArtifacts = Array.isArray(parsed?.artifacts) ? parsed.artifacts : [];
  const artifacts = rawArtifacts.map((art: any) => {
    const id = String(art?.id || '').replace(/[^a-zA-Z0-9._-]/g, '');
    const filename = path.basename(String(art?.filename || ''));
    const candidate = id && filename ? path.resolve(RUNTIME_BINARIES_ROOT, id, filename) : '';
    const existsOnDisk = Boolean(candidate && isPathInsideRoot(candidate, RUNTIME_BINARIES_ROOT) && fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    const sizeBytes = existsOnDisk ? fs.statSync(candidate).size : Number(art?.size_bytes || 0);
    const available = existsOnDisk && sizeBytes > 0 && art?.status === 'available';
    return {
      ...art,
      id,
      filename,
      file_exists_on_disk: existsOnDisk,
      available,
      size_bytes: sizeBytes,
      status: available ? 'available' : (art?.status === 'available' ? 'missing_on_disk' : String(art?.status || 'pending_binary_import')),
    };
  });
  return {
    ...parsed,
    manifest_exists: true,
    artifacts,
  };
}

function classifyPreviewDevice(node: StudioNode): { device_class: string; device_label: string; is_always_on: boolean } {
  const hw = (node.hardware_json || {}) as Record<string, unknown>;
  const explicit = String(hw.device_class || node.device_class || '').trim().toLowerCase();
  const rt = String(node.runtime_type || '').toLowerCase();
  const name = String(node.name || '').toLowerCase();
  const osPlat = String(hw.os || hw.os_platform || '').toLowerCase();

  if (rt === 'mock_test') return { device_class: 'mock_test', device_label: DEVICE_CLASS_LABELS.mock_test, is_always_on: false };
  if (rt === 'browser_webllm') return { device_class: 'browser_local', device_label: DEVICE_CLASS_LABELS.browser_local, is_always_on: false };
  if (explicit && DEVICE_CLASS_LABELS[explicit]) {
    return {
      device_class: explicit,
      device_label: DEVICE_CLASS_LABELS[explicit],
      is_always_on: explicit === 'always_on_server' || Boolean(hw.is_always_on ?? node.is_always_on),
    };
  }
  if (hw.is_always_on || node.is_always_on || node.mode === 'vps_cpu' || node.mode === 'gpu') {
    return { device_class: 'always_on_server', device_label: DEVICE_CLASS_LABELS.always_on_server, is_always_on: true };
  }
  if (name.includes('iphone') || name.includes('ipad') || osPlat.includes('ios')) {
    return { device_class: 'ios_local', device_label: DEVICE_CLASS_LABELS.ios_local, is_always_on: false };
  }
  if (name.includes('android') || osPlat.includes('android') || osPlat.includes('termux')) {
    return { device_class: 'android_local', device_label: DEVICE_CLASS_LABELS.android_local, is_always_on: false };
  }
  if (name.includes('toshiba')) return { device_class: 'laptop_toshiba', device_label: DEVICE_CLASS_LABELS.laptop_toshiba, is_always_on: false };
  if (/\bhp\b/i.test(name) || name.includes('hp laptop')) return { device_class: 'laptop_hp', device_label: DEVICE_CLASS_LABELS.laptop_hp, is_always_on: false };
  return { device_class: 'desktop_or_laptop', device_label: DEVICE_CLASS_LABELS.desktop_or_laptop, is_always_on: false };
}

function enrichPreviewNode(node: StudioNode) {
  const cls = classifyPreviewDevice(node);
  const hw = (node.hardware_json || {}) as Record<string, any>;
  const loadedRaw = Array.isArray(node.loaded_models_json) ? node.loaded_models_json : [];
  const loadedModels = loadedRaw
    .map((m) => (typeof m === 'string' ? m : String((m as any)?.id || (m as any)?.name || '')))
    .filter(Boolean);
  const availModels = Array.isArray(hw.available_models) ? hw.available_models : [];

  const hbMs = node.last_heartbeat_at ? Date.parse(node.last_heartbeat_at) : NaN;
  const ageSec = Number.isFinite(hbMs) ? Math.max(0, Math.round((Date.now() - hbMs) / 1000)) : null;
  const freshlyOnline =
    node.status === 'online' &&
    (node.runtime_type === 'mock_test' ||
      node.runtime_type === 'browser_webllm' ||
      (ageSec !== null && ageSec <= NODE_ONLINE_TTL_SEC));

  const pausedReason = typeof hw.paused_reason === 'string' && hw.paused_reason.trim() ? hw.paused_reason.trim() : null;
  const acceptsTasks =
    node.status !== 'revoked' &&
    freshlyOnline &&
    !pausedReason &&
    node.runtime_type !== 'mock_test' &&
    node.runtime_type !== 'browser_webllm';

  const acceptsTasksReason =
    node.status === 'revoked'
      ? 'Revoked'
      : !freshlyOnline
      ? 'Node offline or heartbeat stale'
      : pausedReason
      ? `Paused: ${pausedReason}`
      : node.runtime_type === 'mock_test'
      ? 'Mock test adapter (not a real LLM)'
      : node.runtime_type === 'browser_webllm'
      ? 'Runs locally in browser tab only'
      : loadedModels.length > 0
      ? `Ready (${loadedModels[0]})`
      : 'Online & accepting tasks';

  const numOrNull = (v: unknown): number | null => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  return {
    id: node.id,
    name: node.name,
    mode: node.mode,
    runtime_type: node.runtime_type,
    runtime_version: node.runtime_version || null,
    status: (node.status === 'revoked' ? 'revoked' : freshlyOnline ? 'online' : 'offline') as 'online' | 'offline' | 'revoked',
    raw_status: node.status,
    is_external_api: node.is_external_api,
    credential_hint: node.credential_hint,
    has_outbound_bearer: false,
    endpoint_url: node.endpoint_url,
    last_heartbeat_at: node.last_heartbeat_at,
    heartbeat_age_sec: ageSec,
    freshly_online: freshlyOnline,
    device_class: cls.device_class,
    device_label: cls.device_label,
    is_always_on: cls.is_always_on,
    os_platform: (hw.os_platform || hw.os || null) as string | null,
    cpu_cores: numOrNull(hw.cpu_cores),
    cpu_features: Array.isArray(hw.cpu_features) ? hw.cpu_features.map(String) : [],
    cpu_arch: (hw.cpu_arch || hw.arch || null) as string | null,
    cpu_load_pct: numOrNull(hw.cpu_load_pct),
    ram_total_gb: numOrNull(hw.ram_total_gb ?? hw.physical_ram_gb),
    ram_free_gb: numOrNull(hw.ram_free_gb ?? hw.physical_ram_free_gb),
    disk_free_gb: numOrNull(hw.disk_free_gb ?? hw.storage_free_gb),
    storage_total_gb: numOrNull(hw.storage_total_gb),
    swap_total_gb: numOrNull(hw.swap_total_gb),
    abi: (hw.abi || null) as string | null,
    device_model: (hw.device_model || null) as string | null,
    soc_model: (hw.soc_model || null) as string | null,
    android_version: (hw.android_version || null) as string | null,
    sdk_int: numOrNull(hw.sdk_int),
    form_factor: (hw.form_factor || null) as string | null,
    battery_pct: numOrNull(hw.battery_pct),
    charging: typeof hw.charging === 'boolean' ? hw.charging : null,
    thermal_c: numOrNull(hw.thermal_c),
    thermal_status: (hw.thermal_status || null) as string | null,
    paused_reason: pausedReason,
    compatibility_status: (hw.compatibility_status || null) as string | null,
    build_profile: (hw.build_profile || null) as string | null,
    inference_engine: (hw.inference_engine || null) as string | null,
    recommended_tier: (hw.recommended_tier || null) as string | null,
    recommended_models: (hw.recommended_models || null) as string | null,
    last_tok_per_sec: numOrNull(hw.last_tok_per_sec),
    wake_lock_active: typeof hw.wake_lock_active === 'boolean' ? hw.wake_lock_active : null,
    runtime_phase: (hw.runtime_phase || null) as string | null,
    llama_running: typeof hw.llama_running === 'boolean' ? hw.llama_running : null,
    standby_ready: typeof hw.standby_ready === 'boolean' ? hw.standby_ready : freshlyOnline && loadedModels.length === 0,
    active_model: (hw.active_model || null) as string | null,
    last_error: typeof hw.last_error === 'string' ? hw.last_error.replace(/hbk_node_[A-Za-z0-9_-]+/g, 'hbk_node_[REDACTED]') : null,
    last_exit_code: numOrNull(hw.last_exit_code),
    last_exit_reason: typeof hw.last_exit_reason === 'string' ? hw.last_exit_reason.replace(/hbk_node_[A-Za-z0-9_-]+/g, 'hbk_node_[REDACTED]') : null,
    last_stderr_tail: typeof hw.last_stderr_tail === 'string' ? hw.last_stderr_tail.replace(/hbk_node_[A-Za-z0-9_-]+/g, 'hbk_node_[REDACTED]') : null,
    restart_count: numOrNull(hw.restart_count),
    auto_restart_allowed: typeof hw.auto_restart_allowed === 'boolean' ? hw.auto_restart_allowed : null,
    user_stopped: typeof hw.user_stopped === 'boolean' ? hw.user_stopped : null,
    gpu_name: (hw.gpu_name || null) as string | null,
    gpu_vram_total_gb: numOrNull(hw.gpu_vram_total_gb),
    gpu_vram_free_gb: numOrNull(hw.gpu_vram_free_gb),
    queue_depth: Number(node.queue_depth || 0),
    max_concurrent: Number(hw.max_concurrent || 1),
    workload_label: `${Number(node.queue_depth || 0)} queued`,
    loaded_models: loadedModels,
    available_models: availModels,
    accepts_tasks: acceptsTasks,
    accepts_tasks_reason: acceptsTasksReason,
    created_at: node.created_at,
  };
}

function nodeHasModel(enriched: ReturnType<typeof enrichPreviewNode>, model: StudioModel | null): boolean {
  if (!model) return true;
  const targetNames = [
    model.id,
    model.name,
    model.storage_key ? path.basename(model.storage_key) : '',
  ]
    .map((s) => String(s || '').trim().toLowerCase())
    .filter(Boolean);
  const loadedMatch = enriched.loaded_models.some((m) => targetNames.includes(m.toLowerCase()));
  const availMatch = enriched.available_models.some((m: any) => {
    const fn = String(m?.filename || m?.name || m?.id || '').toLowerCase();
    return Boolean(fn && targetNames.some((t) => fn === t || fn.includes(t)));
  });
  return loadedMatch || availMatch;
}

function selectBestPreviewRuntime(
  state: StudioState,
  model: StudioModel | null,
  preferredNodeId: string | null,
  privateLocalOnly: boolean
) {
  const enrichedAll = state.nodes.map(enrichPreviewNode);
  const eligible = enrichedAll.filter(
    (d) => d.accepts_tasks && !(privateLocalOnly && d.is_external_api)
  );
  let fallbackUsed = false;
  let fallbackReason: string | null = null;
  let requestedNodeStatus: string | null = null;

  if (preferredNodeId) {
    const target = enrichedAll.find((d) => d.id === preferredNodeId);
    if (!target) {
      requestedNodeStatus = 'not_found';
      fallbackUsed = true;
      fallbackReason = 'Requested node was not found.';
    } else if (target.status === 'revoked') {
      requestedNodeStatus = 'revoked';
      fallbackUsed = true;
      fallbackReason = `${target.name} has been revoked.`;
    } else if (!target.freshly_online) {
      requestedNodeStatus = 'offline';
      fallbackUsed = true;
      fallbackReason = `${target.name} is offline or heartbeat stale.`;
    } else if (target.paused_reason) {
      requestedNodeStatus = 'paused';
      fallbackUsed = true;
      fallbackReason = `${target.name} is paused (${target.paused_reason}).`;
    } else if (model && !nodeHasModel(target, model)) {
      requestedNodeStatus = 'model_missing';
      const altWithModel = eligible.find((d) => d.id !== target.id && nodeHasModel(d, model));
      if (altWithModel) {
        return {
          selected_device: altWithModel,
          fallback_used: true,
          fallback_reason: `${target.name} is online but does not have ${model.name} installed. Routed to ${altWithModel.name}.`,
          requested_node_status: 'model_missing',
          explanation: `Fallback to ${altWithModel.name} (${altWithModel.device_label}) because ${target.name} lacks ${model.name}.`,
          alternatives: eligible.filter((d) => d.id !== altWithModel.id),
        };
      }
      return {
        selected_device: null,
        fallback_used: false,
        fallback_reason: `${target.name} is online but does not have ${model.name} installed, and no other online node holds this model.`,
        requested_node_status: 'model_missing',
        explanation: `Cannot route ${model.name} to ${target.name}: model is not installed locally on that device (refused silent wrong-model substitution).`,
        alternatives: eligible,
      };
    } else if (target.accepts_tasks) {
      return {
        selected_device: target,
        fallback_used: false,
        fallback_reason: null,
        requested_node_status: 'online',
        explanation: `Selected ${target.name} (${target.device_label}) directly.`,
        alternatives: eligible.filter((d) => d.id !== target.id),
      };
    }
  }

  const ranked = [...eligible].sort((a, b) => {
    const score = (d: typeof a) => {
      let s = 0;
      if (model && nodeHasModel(d, model)) s += 100;
      if (d.device_class === 'always_on_server') s += 40;
      else if (d.device_class === 'android_local' || d.device_class === 'ios_local') s += 15;
      else s += 20;
      s -= d.queue_depth * 2;
      return s;
    };
    return score(b) - score(a);
  });

  const chosen = ranked[0] || null;
  if (!chosen) {
    return {
      selected_device: null,
      fallback_used: fallbackUsed,
      fallback_reason: fallbackReason || 'No compatible private runtime node is currently online.',
      requested_node_status: requestedNodeStatus,
      explanation: 'No online HAMBAK private runtime node is available (zero paid cloud fallback).',
      alternatives: [],
    };
  }
  return {
    selected_device: chosen,
    fallback_used: fallbackUsed,
    fallback_reason: fallbackReason,
    requested_node_status: requestedNodeStatus,
    explanation: `Routing to ${chosen.name} (${chosen.device_label})${chosen.paused_reason ? '' : ' — ready'}.`,
    alternatives: ranked.slice(1),
  };
}

privateAiStudioRouter.get('/devices', (_req, res) => {
  const state = loadState();
  const devices = state.nodes.map(enrichPreviewNode);
  const alwaysOnRegistered = devices.filter((d) => d.device_class === 'always_on_server' && d.status !== 'revoked');
  const alwaysOnOnline = alwaysOnRegistered.filter((d) => d.freshly_online);
  const laptopsOnline = devices.filter(
    (d) => ['laptop_hp', 'laptop_toshiba', 'desktop_or_laptop'].includes(d.device_class) && d.freshly_online
  );
  const androidOnline = devices.filter((d) => d.device_class === 'android_local' && d.freshly_online);
  const readyCount = devices.filter((d) => d.accepts_tasks).length;
  const activeDecision = selectBestPreviewRuntime(state, null, null, state.settings.private_local_models_only);

  return res.json({
    success: true,
    devices,
    infrastructure: {
      cpanel_control_plane: 'cPanel/Express manages models, queues, tokens, and telemetry — never executes GGUF weights.',
      always_on_registered_count: alwaysOnRegistered.length,
      always_on_online_count: alwaysOnOnline.length,
      always_on_ready: alwaysOnOnline.length > 0,
      laptops_online_count: laptopsOnline.length,
      android_online_count: androidOnline.length,
      ready_runtimes_count: readyCount,
      laptop_independent: alwaysOnOnline.length > 0 || androidOnline.length > 0,
      recommendation:
        alwaysOnOnline.length > 0
          ? 'Always-on HAMBAK server is online and serving requests independently of your laptops.'
          : androidOnline.length > 0
          ? 'Android local AI device is online independently. Register an Ubuntu VPS for 24/7 multi-user capacity.'
          : 'No always-on server or Android local runtime is currently online. Connect Android Kit v1.2.0 or an Ubuntu VPS.',
      cost_tiers: [
        {
          tier: 'Starter CPU VPS',
          specs: '4 vCPU · 8 GB RAM · 80 GB NVMe',
          models: '1B–3B Q4_K_M',
          est_monthly_usd: '$6–$12/mo',
        },
        {
          tier: 'Standard CPU VPS',
          specs: '8 vCPU · 16 GB RAM · 160 GB NVMe',
          models: '7B–8B Q4_K_M',
          est_monthly_usd: '$18–$32/mo',
        },
        {
          tier: 'GPU Accelerated',
          specs: 'RTX 4090 / A10G · 24 GB VRAM',
          models: '14B–32B Q4_K_M',
          est_monthly_usd: '$120–$260/mo',
        },
      ],
    },
    recommended_node: activeDecision.selected_device,
    routing_summary: activeDecision.explanation,
    recent_jobs: (state.inference_jobs || []).slice(0, 20),
    android_runtime_assessment: {
      windows_kit_supported_on_android: false,
      android_kit_available: fs.existsSync(ANDROID_KIT_ZIP) || fs.existsSync(ANDROID_KIT_DIR),
      android_kit_version: '1.2.2',
      android_kit_endpoint: '/api/admin/ai/android-kit/download',
      runtime_binaries_endpoint: '/api/admin/ai/runtime/binaries',
      recommended_mobile_mode:
        'Dedicated HAMBAK Android Runtime v1.2.2 (Termux + standalone ARM64 llama.cpp, bin/ + lib/ layout) controlled directly inside Private AI Studio, or Always-On HAMBAK Server when available.',
      optional_local_options: [
        'HAMBAK Android Runtime Complete Bundle v1.2.2 (76.2 MB): bin/llama-server (7,192 B ELF64 ARM64 launcher) + lib/ (6 core .so libs & 7 ARM64 CPU backends = 292.63 MB) + remote Studio model Load/Unload/Download/Verify/Delete, crash diagnostics with no restart loops, secret redaction, and 127.0.0.1:8090 local diagnostics/offline mode.',
        'Native Kotlin + CMake + llama.cpp JNI project (android-ai-runtime/) is currently a scaffold only — requires Android Studio / JDK 17 / NDK r26+ for APK compilation.',
        'Browser WebLLM (WebGPU) on compatible Chrome devices only (runs pre-converted MLC models, not raw .gguf).',
      ],
      ram_sizing_note:
        'Always size GGUF models using PHYSICAL RAM only — extended/virtual RAM (e.g. RAM Plus, MemFusion, Memory Extension, DRE) is flash swap and too slow for model weights.',
      storage_note:
        'Keep models inside Termux home (~/hambak-ai/models/) or app-scoped storage. Set Android battery optimization to Unrestricted for Termux.',
    },
    ios_runtime_assessment: {
      android_kit_supported_on_ios: false,
      safari_webllm_available: true,
      native_ios_project_path: 'ios-ai-runtime/',
      recommended_ios_mode:
        'Safari 18+ WebGPU (WebLLM) today in browser, or native SwiftUI + Metal / llama.cpp XCFramework companion (ios-ai-runtime/, requires macOS/Xcode + Apple signing).',
      signing_note:
        'Building or signing an installable iOS IPA requires macOS, Xcode 15+, and an Apple Developer signing identity/provisioning profile.',
    },
    runtime_binaries: loadRuntimeBinaryManifest(),
    checked_at_utc: new Date().toISOString(),
  });
});

privateAiStudioRouter.post('/runtime/select', (req, res) => {
  const state = loadState();
  const modelId = req.body?.model_id ? String(req.body.model_id) : null;
  const nodeId = req.body?.node_id ? String(req.body.node_id) : null;
  const model = modelId ? state.models.find((m) => m.id === modelId) || null : null;
  const decision = selectBestPreviewRuntime(state, model, nodeId, state.settings.private_local_models_only);
  return res.json({ success: true, ...decision });
});

privateAiStudioRouter.get('/runtime/binaries', (_req, res) => {
  return res.json({ success: true, ...loadRuntimeBinaryManifest() });
});

privateAiStudioRouter.get('/android-kit/download', (req, res) => {
  if (!fs.existsSync(ANDROID_KIT_ZIP)) {
    return res.status(404).json({
      success: false,
      error: 'Android AI kit archive has not been packaged yet.',
    });
  }
  const sha = fileSha256Hex(ANDROID_KIT_ZIP);
  return streamFileWithRange(req, res, ANDROID_KIT_ZIP, 'hambak-android-ai-node-v1.2.2.zip', 'application/zip', {
    'X-Hambak-SHA256': sha,
    'X-Hambak-Kit-Version': '1.2.2',
  });
});

// Pull-based Node Queue API mounted at /api/node/v1/*
export const nodeQueueRouter = express.Router();

// Public/node-accessible runtime binary manifest and Range-capable artifact download
nodeQueueRouter.get('/runtime/manifest', (_req, res) => {
  return res.json({ success: true, ...loadRuntimeBinaryManifest() });
});

nodeQueueRouter.get('/runtime/download/:id', (req, res) => {
  const artifactId = String(req.params.id || '').replace(/[^a-zA-Z0-9._-]/g, '');
  if (!artifactId) {
    return res.status(400).json({ success: false, error: 'Invalid artifact id.' });
  }
  const manifest = loadRuntimeBinaryManifest();
  const artifact = (manifest.artifacts || []).find((a: any) => a.id === artifactId);
  if (!artifact) {
    return res.status(404).json({ success: false, error: `Unknown runtime artifact: ${artifactId}` });
  }
  if (!artifact.available || !artifact.file_exists_on_disk) {
    return res.status(404).json({
      success: false,
      status: artifact.status,
      error: `Runtime binary ${artifactId} is not yet imported on this server (status: ${artifact.status}).`,
    });
  }
  const targetPath = path.resolve(RUNTIME_BINARIES_ROOT, artifact.id, path.basename(String(artifact.filename)));
  if (!isPathInsideRoot(targetPath, RUNTIME_BINARIES_ROOT) || !fs.existsSync(targetPath)) {
    return res.status(404).json({ success: false, error: 'Artifact file missing.' });
  }
  const sha = artifact.sha256 && /^[a-f0-9]{64}$/i.test(artifact.sha256) ? String(artifact.sha256).toLowerCase() : fileSha256Hex(targetPath);
  return streamFileWithRange(req, res, targetPath, path.basename(targetPath), 'application/gzip', {
    'X-Hambak-SHA256': sha,
    'X-Hambak-Artifact-Id': artifact.id,
  });
});

function requireNodeAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = String(req.headers.authorization || '').trim();
  const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || !token.startsWith('hbk_node_')) {
    return res.status(401).json({ success: false, error: 'Valid node Bearer token required.' });
  }
  const tokenHash = crypto.createHash('sha256').update(token).digest();
  const state = loadState();
  const matched = state.nodes.find((n) => {
    if (n.status === 'revoked' || !n.credential_hash) return false;
    const stored = Buffer.from(n.credential_hash, 'hex');
    return stored.length === tokenHash.length && crypto.timingSafeEqual(stored, tokenHash);
  });
  if (!matched) {
    return res.status(401).json({ success: false, error: 'Invalid or revoked node credential.' });
  }
  (req as any).nodeId = matched.id;
  return next();
}

nodeQueueRouter.use(requireNodeAuth);

nodeQueueRouter.post('/heartbeat', (req, res) => {
  const nodeId = String((req as any).nodeId);
  const state = loadState();
  const node = state.nodes.find((n) => n.id === nodeId);
  if (!node) return res.status(404).json({ success: false, error: 'Node not found.' });

  const now = new Date().toISOString();
  node.status = 'online';
  node.last_heartbeat_at = now;
  if (typeof req.body?.runtime_version === 'string' && req.body.runtime_version.trim()) {
    node.runtime_version = req.body.runtime_version.trim().slice(0, 120);
  }
  if (req.body?.hardware && typeof req.body.hardware === 'object') {
    const existingHw = (node.hardware_json || {}) as Record<string, unknown>;
    node.hardware_json = { ...existingHw, ...req.body.hardware };
  }
  if (Array.isArray(req.body?.local_models)) {
    const existingHw = (node.hardware_json || {}) as Record<string, unknown>;
    node.hardware_json = { ...existingHw, available_models: req.body.local_models };
  }
  if (req.body?.runtime_phase !== undefined || req.body?.llama_running !== undefined || req.body?.last_error !== undefined || req.body?.last_exit_code !== undefined || req.body?.last_exit_reason !== undefined || req.body?.last_stderr_tail !== undefined || req.body?.active_model !== undefined || req.body?.standby_ready !== undefined) {
    const existingHw = (node.hardware_json || {}) as Record<string, unknown>;
    const redact = (v: unknown) => (typeof v === 'string' ? v.replace(/hbk_node_[A-Za-z0-9_-]+/g, 'hbk_node_[REDACTED]') : v);
    node.hardware_json = {
      ...existingHw,
      runtime_phase: req.body.runtime_phase ?? existingHw.runtime_phase,
      llama_running: req.body.llama_running ?? existingHw.llama_running,
      standby_ready: req.body.standby_ready ?? existingHw.standby_ready,
      active_model: req.body.active_model ?? existingHw.active_model,
      last_error: redact(req.body.last_error ?? existingHw.last_error),
      last_exit_code: req.body.last_exit_code ?? existingHw.last_exit_code,
      last_exit_reason: redact(req.body.last_exit_reason ?? existingHw.last_exit_reason),
      last_stderr_tail: redact(req.body.last_stderr_tail ?? existingHw.last_stderr_tail),
      restart_count: req.body.restart_count ?? existingHw.restart_count,
      auto_restart_allowed: req.body.auto_restart_allowed ?? existingHw.auto_restart_allowed,
      user_stopped: req.body.user_stopped ?? existingHw.user_stopped,
    };
  }
  if (Array.isArray(req.body?.loaded_models)) {
    node.loaded_models_json = req.body.loaded_models;
  }
  if (Number.isFinite(Number(req.body?.queue_depth))) {
    node.queue_depth = Math.max(0, Math.floor(Number(req.body.queue_depth)));
  }
  saveState(state);
  return res.json({ success: true, node_id: node.id, status: 'online', server_time: now });
});

nodeQueueRouter.post('/jobs/claim', (req, res) => {
  const nodeId = String((req as any).nodeId);
  const commandsOnly = Boolean(req.body?.commands_only);
  const state = loadState();
  state.inference_jobs = state.inference_jobs || [];
  const job = state.inference_jobs.find((j: any) => {
    if (j.status !== 'queued') return false;
    const isCmd = j?.options?.kind === 'node_command';
    if (commandsOnly) {
      return isCmd && j.node_id === nodeId;
    }
    return j.node_id === nodeId || (!j.node_id && !isCmd);
  });
  if (!job) {
    return res.json({ success: true, job: null, commands_only: commandsOnly });
  }
  job.status = 'claimed';
  job.node_id = nodeId;
  saveState(state);
  return res.json({ success: true, job, commands_only: commandsOnly });
});

nodeQueueRouter.post('/jobs/:id/chunk', (req, res) => {
  const nodeId = String((req as any).nodeId);
  const state = loadState();
  const job = (state.inference_jobs || []).find((j) => j.id === req.params.id && j.node_id === nodeId);
  if (!job) return res.status(404).json({ success: false, error: 'Job not found.' });
  const delta = String(req.body?.delta || req.body?.chunk || '');
  const cancelRequested = job.status === 'cancelled';
  if (!cancelRequested) {
    job.status = 'generating';
    job.streamed_content = (job.streamed_content || '') + delta;
    saveState(state);
  }
  return res.json({ success: true, job_id: job.id, cancel_requested: cancelRequested });
});

nodeQueueRouter.post('/jobs/:id/complete', (req, res) => {
  const nodeId = String((req as any).nodeId);
  const state = loadState();
  const job = (state.inference_jobs || []).find((j) => j.id === req.params.id && j.node_id === nodeId);
  if (!job) return res.status(404).json({ success: false, error: 'Job not found.' });
  job.status = 'completed';
  job.result_content = String(req.body?.content || job.streamed_content || '');
  job.prompt_tokens = Number(req.body?.prompt_tokens || 0);
  job.completion_tokens = Number(req.body?.completion_tokens || 0);
  job.total_tokens = Number(req.body?.total_tokens || job.prompt_tokens + job.completion_tokens);
  job.tokens_per_sec = Number.isFinite(Number(req.body?.tokens_per_sec)) ? Number(req.body.tokens_per_sec) : null;
  job.latency_ms = Number(req.body?.latency_ms || 0);
  job.completed_at = new Date().toISOString();
  saveState(state);
  return res.json({ success: true, job_id: job.id, status: 'completed' });
});

nodeQueueRouter.post('/jobs/:id/fail', (req, res) => {
  const nodeId = String((req as any).nodeId);
  const state = loadState();
  const job = (state.inference_jobs || []).find((j) => j.id === req.params.id && j.node_id === nodeId);
  if (!job) return res.status(404).json({ success: false, error: 'Job not found.' });
  job.status = 'failed';
  job.error_message = String(req.body?.error || 'Node reported job failure.').slice(0, 1000);
  job.completed_at = new Date().toISOString();
  saveState(state);
  return res.json({ success: true, job_id: job.id, status: 'failed' });
});

nodeQueueRouter.get('/models', (_req, res) => {
  const state = loadState();
  const models = state.models.map((m) => ({
    id: m.id,
    name: m.name,
    format: m.format,
    quantization: m.quantization || null,
    parameter_count: m.parameter_count || null,
    size_bytes: m.size_bytes,
    checksum_sha256: m.checksum_sha256,
    download_url: `/api/node/v1/models/${encodeURIComponent(m.id)}/download`,
  }));
  return res.json({ success: true, models });
});

nodeQueueRouter.get('/models/:id/download', (req, res) => {
  const state = loadState();
  const model = state.models.find((m) => m.id === req.params.id);
  if (!model || !model.storage_key) {
    return res.status(404).json({ success: false, error: 'Model not found.' });
  }
  const filePath = path.resolve(PRIVATE_STORAGE_ROOT, path.basename(model.storage_key));
  if (!isPathInsideRoot(filePath, PRIVATE_STORAGE_ROOT) || !fs.existsSync(filePath)) {
    return res.status(404).json({ success: false, error: 'Model file not present on disk.' });
  }
  return streamFileWithRange(req, res, filePath, path.basename(model.storage_key), 'application/octet-stream', {
    'X-Checksum-SHA256': String(model.checksum_sha256 || ''),
    'X-Model-Filename': path.basename(model.storage_key),
  });
});


