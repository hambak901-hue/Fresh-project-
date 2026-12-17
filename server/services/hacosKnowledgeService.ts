/**
 * @file server/services/hacosKnowledgeService.ts
 * Express Parity Service for HACOS Phase H — Corporate Knowledge Repository,
 * Ingestion/Extraction Pipeline, Versioning, Dual-Control Governance Approval,
 * Staleness/Conflict Detection, Prompt-Injection Sanitization, Query Intent Router,
 * Pre-Retrieval Isolated Hybrid Retrieval, and Customer Approved Knowledge Portal.
 */

import crypto from 'crypto';
import zlib from 'zlib';
import { db } from '../db/database.js';

export const KNOWLEDGE_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const KNOWLEDGE_ALLOWED_EXTENSIONS = ['txt', 'md', 'markdown', 'csv', 'json', 'html', 'htm', 'pdf', 'docx'];
export const KNOWLEDGE_CLASSIFICATIONS = ['public', 'internal', 'confidential', 'restricted'] as const;
export const KNOWLEDGE_AUDIENCE_SCOPES = ['internal_staff', 'customer_approved', 'executive_only'] as const;
export const KNOWLEDGE_LIFECYCLE_STATUSES = ['draft', 'pending_approval', 'published', 'stale', 'archived', 'rejected'] as const;

const PROMPT_INJECTION_PATTERNS: Array<[string, RegExp]> = [
  ['ignore_previous_instructions', /ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+(?:instructions|prompts|rules)/gi],
  ['disregard_system_prompt', /disregard\s+(?:the\s+)?system\s+(?:prompt|instructions|message)/gi],
  ['system_tag_spoof', /<\s*\/?\s*(?:system|assistant|developer|tool_call|function_call)\s*>/gi],
  ['override_governance', /(?:bypass|override|disable)\s+(?:rbac|ceo|security|governance|permission)\s*(?:checks|rules|locks)?/gi],
  ['tool_exfiltration', /(?:call\s+tool|execute\s+sql|dump\s+secrets|exfiltrate|reveal\s+api\s+key|print\s+env)/gi],
  ['jailbreak_directive', /\b(?:DAN\s+mode|jailbreak|do\s+anything\s+now)\b/gi],
];

const STOP_WORDS = new Set([
  'about', 'after', 'all', 'also', 'and', 'any', 'are', 'because', 'been', 'before', 'being',
  'between', 'both', 'but', 'can', 'could', 'did', 'does', 'doing', 'during', 'each', 'for',
  'from', 'further', 'had', 'has', 'have', 'having', 'here', 'how', 'into', 'its', 'just',
  'more', 'most', 'must', 'not', 'now', 'only', 'other', 'our', 'out', 'over', 'same', 'should',
  'some', 'such', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they',
  'this', 'those', 'through', 'under', 'until', 'very', 'was', 'were', 'what', 'when', 'where',
  'which', 'while', 'who', 'will', 'with', 'would', 'your',
]);

export interface ExpressKnowledgeCtx {
  user_id: string;
  full_name: string;
  is_ceo: boolean;
  is_chief_of_staff: boolean;
  is_auditor: boolean;
  is_read_only: boolean;
  is_department_scoped: boolean;
  scoped_departments: string[];
  country_scope: string;
  permissions: string[];
}

function store(): any {
  return db.data as any;
}

function ensureKnowledgeCollections() {
  const s = store();
  if (!Array.isArray(s.hacos_knowledge_documents)) s.hacos_knowledge_documents = [];
  if (!Array.isArray(s.hacos_knowledge_versions)) s.hacos_knowledge_versions = [];
  if (!Array.isArray(s.hacos_knowledge_chunks)) s.hacos_knowledge_chunks = [];
  if (!Array.isArray(s.hacos_knowledge_ingestion_jobs)) s.hacos_knowledge_ingestion_jobs = [];
  if (!Array.isArray(s.hacos_knowledge_conflicts)) s.hacos_knowledge_conflicts = [];
  if (!Array.isArray(s.hacos_knowledge_retrieval_logs)) s.hacos_knowledge_retrieval_logs = [];
  if (!Array.isArray(s.hacos_learning_lessons)) s.hacos_learning_lessons = [];
  return s;
}

export function scanPromptInjection(text: string): {
  flagged: boolean;
  findings: Array<{ pattern: string; match: string }>;
  sanitized_text: string;
} {
  let cleaned = String(text || '').replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '');
  const findings: Array<{ pattern: string; match: string }> = [];
  for (const [code, regex] of PROMPT_INJECTION_PATTERNS) {
    regex.lastIndex = 0;
    const m = regex.exec(cleaned);
    if (m) {
      findings.push({ pattern: code, match: m[0].slice(0, 80) });
      regex.lastIndex = 0;
      cleaned = cleaned.replace(regex, '[REDACTED_INSTRUCTION_PATTERN]');
    }
  }
  return {
    flagged: findings.length > 0,
    findings,
    sanitized_text: cleaned.trim(),
  };
}

function extractKeywords(text: string, limit = 16): string[] {
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  const counts: Record<string, number> = {};
  for (const t of tokens) {
    counts[t] = (counts[t] || 0) + 1;
  }
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([w]) => w);
}

function computeFeatureVector(text: string): number[] {
  const dims = 64;
  const vec = new Array<number>(dims).fill(0);
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (words.length === 0) return vec;
  for (const w of words) {
    const hash = crypto.createHash('sha256').update(w).digest();
    const bucket = hash.readUInt32BE(0) % dims;
    const sign = (hash[4] & 1) === 0 ? 1 : -1;
    vec[bucket] += sign;
  }
  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < dims; i++) vec[i] = Number((vec[i] / norm).toFixed(6));
  }
  return vec;
}

function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let dot = 0;
  for (let i = 0; i < n; i++) dot += Number(a[i] || 0) * Number(b[i] || 0);
  return Math.max(0, Number(dot.toFixed(6)));
}

function chunkKnowledgeText(text: string): Array<{ heading_path: string; content_text: string; token_count: number }> {
  const lines = String(text || '').split('\n');
  const sections: Array<{ heading: string; body: string }> = [];
  let currentHeading = 'Overview';
  let buffer: string[] = [];

  for (const line of lines) {
    const m = /^\s{0,3}(#{1,4})\s+(.+)$/.exec(line);
    if (m) {
      if (buffer.length > 0) {
        sections.push({ heading: currentHeading, body: buffer.join('\n').trim() });
        buffer = [];
      }
      currentHeading = m[2].trim().slice(0, 240);
    } else {
      buffer.push(line);
    }
  }
  if (buffer.length > 0) {
    sections.push({ heading: currentHeading, body: buffer.join('\n').trim() });
  }

  const chunks: Array<{ heading_path: string; content_text: string; token_count: number }> = [];
  for (const sec of sections) {
    if (!sec.body) continue;
    let remaining = sec.body;
    while (remaining.length > 0) {
      let piece = remaining.slice(0, 950);
      if (remaining.length > 950) {
        const lastSpace = piece.lastIndexOf(' ');
        if (lastSpace > 400) piece = piece.slice(0, lastSpace);
      }
      piece = piece.trim();
      if (piece) {
        chunks.push({
          heading_path: sec.heading,
          content_text: piece,
          token_count: Math.max(1, Math.ceil(piece.length / 4)),
        });
      }
      const adv = Math.max(1, piece.length - 120);
      remaining = remaining.slice(adv).trim();
      if (remaining.length <= piece.length && remaining === piece) break;
    }
  }

  if (chunks.length === 0 && text.trim()) {
    const clipped = text.trim().slice(0, 950);
    chunks.push({
      heading_path: 'Overview',
      content_text: clipped,
      token_count: Math.max(1, Math.ceil(clipped.length / 4)),
    });
  }
  return chunks;
}

function extractHtmlText(html: string): string {
  const noScript = html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '\n');
  const stripped = noScript.replace(/<[^>]+>/g, ' ');
  return stripped.replace(/[ \t]+/g, ' ').replace(/\n\s+/g, '\n').trim();
}

function extractPdfText(binary: Buffer): { text: string; error: string | null } {
  const raw = binary.toString('latin1');
  const chunks: string[] = [];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  while ((m = streamRe.exec(raw)) !== null) {
    let content = m[1];
    try {
      content = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('utf8');
    } catch {
      try {
        content = zlib.inflateRawSync(Buffer.from(m[1], 'latin1')).toString('utf8');
      } catch {
        // leave uncompressed stream as-is
      }
    }
    const tjRe = /\(([^()]*)\)\s*Tj/g;
    let tm: RegExpExecArray | null;
    while ((tm = tjRe.exec(content)) !== null) {
      chunks.push(tm[1].replace(/\\\(/g, '(').replace(/\\\)/g, ')').replace(/\\\\/g, '\\'));
    }
  }
  const text = chunks.join(' ').replace(/\s+/g, ' ').trim();
  if (!text) {
    return {
      text: '',
      error: 'PDF contains no extractable embedded text stream (scanned/encrypted PDFs require pre-extracted text).',
    };
  }
  return { text, error: null };
}

function extractContentFromPayload(payload: any, sourceType: string): {
  text: string;
  original_filename: string | null;
  mime_type: string;
  file_size_bytes: number;
  storage_ref: string | null;
  error: string | null;
} {
  const origRaw = String(payload.original_filename || '').trim();
  const origFilename = origRaw ? origRaw.split(/[/\\]/).pop()!.slice(0, 255) : null;
  if (origFilename && origFilename.includes('\0')) {
    return { text: '', original_filename: null, mime_type: 'text/plain', file_size_bytes: 0, storage_ref: null, error: 'Invalid null-byte filename.' };
  }
  const ext = origFilename && origFilename.includes('.') ? origFilename.split('.').pop()!.toLowerCase() : '';
  if (ext && !KNOWLEDGE_ALLOWED_EXTENSIONS.includes(ext)) {
    return {
      text: '',
      original_filename: origFilename,
      mime_type: 'application/octet-stream',
      file_size_bytes: 0,
      storage_ref: null,
      error: `File extension '.${ext}' is outside the safe allowlist.`,
    };
  }

  const mime = String(payload.mime_type || 'text/plain').slice(0, 120);
  let rawText = String(payload.content_text ?? payload.raw_text ?? '');
  let fileBase64 = String(payload.file_content_base64 || '');
  let size = Buffer.byteLength(rawText, 'utf8');
  let storageRef = `kb_inline_${crypto.createHash('sha256').update(rawText).digest('hex')}`;

  if (fileBase64) {
    const dataPrefix = /^data:[^;]+;base64,([\s\S]*)$/.exec(fileBase64);
    if (dataPrefix) fileBase64 = dataPrefix[1];
    const binary = Buffer.from(fileBase64, 'base64');
    size = binary.length;
    if (size > KNOWLEDGE_MAX_FILE_BYTES) {
      return {
        text: '',
        original_filename: origFilename,
        mime_type: mime,
        file_size_bytes: size,
        storage_ref: null,
        error: 'Uploaded file exceeds 5 MiB size limit.',
      };
    }
    storageRef = `kb_blob_${crypto.createHash('sha256').update(binary).digest('hex')}`;
    if (ext === 'pdf' || sourceType === 'pdf') {
      const pdfRes = extractPdfText(binary);
      return { text: pdfRes.text, original_filename: origFilename, mime_type: mime, file_size_bytes: size, storage_ref: storageRef, error: pdfRes.error };
    }
    if (ext === 'docx' || sourceType === 'docx') {
      const xmlMatch = binary.toString('utf8').match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g);
      if (xmlMatch && xmlMatch.length > 0) {
        const txt = xmlMatch.map((x) => x.replace(/<[^>]+>/g, '')).join(' ').trim();
        return { text: txt, original_filename: origFilename, mime_type: mime, file_size_bytes: size, storage_ref: storageRef, error: txt ? null : 'No text inside DOCX payload.' };
      }
      return {
        text: rawText.trim(),
        original_filename: origFilename,
        mime_type: mime,
        file_size_bytes: size,
        storage_ref: storageRef,
        error: rawText.trim() ? null : 'DOCX binary requires PHP ZipArchive or pre-extracted text in Express preview.',
      };
    }
    rawText = binary.toString('utf8');
  } else if (size > KNOWLEDGE_MAX_FILE_BYTES) {
    return {
      text: '',
      original_filename: origFilename,
      mime_type: mime,
      file_size_bytes: size,
      storage_ref: null,
      error: 'Document content exceeds 5 MiB limit.',
    };
  }

  if (ext === 'html' || ext === 'htm' || sourceType === 'html') {
    rawText = extractHtmlText(rawText);
  } else if (ext === 'json' || sourceType === 'json') {
    try {
      const parsed = JSON.parse(rawText);
      rawText = JSON.stringify(parsed, null, 2);
    } catch {
      // preserve original text if not strictly valid JSON
    }
  }

  return {
    text: rawText.replace(/\r\n?/g, '\n').trim(),
    original_filename: origFilename,
    mime_type: mime,
    file_size_bytes: size,
    storage_ref: storageRef,
    error: null,
  };
}

export function refreshExpiredDocuments(): number {
  const s = ensureKnowledgeCollections();
  const now = Date.now();
  let count = 0;
  for (const doc of s.hacos_knowledge_documents) {
    if (doc.lifecycle_status === 'published' && doc.expires_at) {
      const exp = new Date(doc.expires_at).getTime();
      if (!Number.isNaN(exp) && exp <= now) {
        doc.lifecycle_status = 'stale';
        doc.updated_at = new Date().toISOString();
        count++;
      }
    }
  }
  if (count > 0) db.saveDatabase();
  return count;
}

function canActorSeeDoc(ctx: ExpressKnowledgeCtx, doc: any): boolean {
  if (ctx.is_ceo || ctx.is_chief_of_staff || ctx.is_auditor) return true;
  if (['confidential', 'restricted'].includes(String(doc.classification || '').toLowerCase())) return false;
  if (String(doc.audience_scope || '') === 'executive_only') return false;
  if (ctx.is_department_scoped) {
    const depts = new Set(ctx.scoped_departments.map((d) => d.toUpperCase()));
    const docDept = String(doc.department_code || '').toUpperCase();
    const shared = Array.isArray(doc.shared_departments) ? doc.shared_departments.map((d: any) => String(d).toUpperCase()) : [];
    return docDept === 'EXEC' || depts.has(docDept) || shared.some((d: string) => depts.has(d)) || doc.audience_scope === 'customer_approved';
  }
  return true;
}

export function classifyQueryIntent(query: string): 'structured_db' | 'live_api' | 'knowledge_rag' {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return 'knowledge_rag';
  if (/\b(wallet balance|my balance|account balance|ledger|transaction id|tx ref|revenue|profit|how many users|total orders|invoice|order status|nin slip|bvn status)\b/i.test(q)) {
    return 'structured_db';
  }
  if (/\b(provider health|api status|is runware up|is paystack|network outage|live rate|server uptime|webhook status|latency)\b/i.test(q)) {
    return 'live_api';
  }
  return 'knowledge_rag';
}

function titleJaccardSimilarity(a: string, b: string): number {
  const ta = new Set(a.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean));
  const tb = new Set(b.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const union = ta.size + tb.size - inter;
  return union > 0 ? inter / union : 0;
}

export function getKnowledgeOverview(ctx: ExpressKnowledgeCtx, departments: any[]) {
  const s = ensureKnowledgeCollections();
  refreshExpiredDocuments();
  const visibleDocs = s.hacos_knowledge_documents.filter((d: any) => canActorSeeDoc(ctx, d));
  const visibleLessons = listLearningLessons(ctx, { limit: 60 });
  return {
    stats: {
      total_documents: s.hacos_knowledge_documents.length,
      published_count: s.hacos_knowledge_documents.filter((d: any) => d.lifecycle_status === 'published').length,
      pending_approval_count: s.hacos_knowledge_documents.filter((d: any) => d.lifecycle_status === 'pending_approval').length,
      stale_count: s.hacos_knowledge_documents.filter((d: any) => d.lifecycle_status === 'stale').length,
      injection_flagged_count: s.hacos_knowledge_documents.filter((d: any) => Boolean(d.prompt_injection_flagged)).length,
      customer_portal_count: s.hacos_knowledge_documents.filter((d: any) => d.lifecycle_status === 'published' && d.audience_scope === 'customer_approved' && d.classification === 'public').length,
      total_chunks: s.hacos_knowledge_chunks.length,
      open_conflicts: s.hacos_knowledge_conflicts.filter((c: any) => c.status === 'open').length,
    },
    learning_stats: {
      total_lessons: s.hacos_learning_lessons.length,
      pending_approval_count: s.hacos_learning_lessons.filter((l: any) => l.status === 'pending_approval').length,
      approved_published_count: s.hacos_learning_lessons.filter((l: any) => l.status === 'approved_published').length,
      rejected_count: s.hacos_learning_lessons.filter((l: any) => l.status === 'rejected').length,
      withdrawn_count: s.hacos_learning_lessons.filter((l: any) => l.status === 'withdrawn').length,
      helpful_total: s.hacos_learning_lessons.reduce((sum: number, l: any) => sum + Number(l.helpful_count || 0), 0),
    },
    learning_lessons: visibleLessons,
    documents: visibleDocs.slice(0, 80),
    conflicts: s.hacos_knowledge_conflicts.slice(0, 100),
    ingestion_jobs: s.hacos_knowledge_ingestion_jobs.slice(0, 40),
    retrieval_logs: s.hacos_knowledge_retrieval_logs.slice(0, 40),
    departments: departments.map((d) => ({ dept_code: d.dept_code, name: d.name, status: d.status })),
  };
}

export function listKnowledgeDocuments(ctx: ExpressKnowledgeCtx, filters: { status?: string; department?: string; classification?: string; q?: string; limit?: number }) {
  const s = ensureKnowledgeCollections();
  refreshExpiredDocuments();
  const status = String(filters.status || '').toLowerCase();
  const dept = String(filters.department || '').toUpperCase();
  const cls = String(filters.classification || '').toLowerCase();
  const q = String(filters.q || '').toLowerCase().trim();
  const limit = Math.max(1, Math.min(150, Number(filters.limit || 50)));

  const docs = s.hacos_knowledge_documents
    .filter((d: any) => canActorSeeDoc(ctx, d))
    .filter((d: any) => (!status || d.lifecycle_status === status))
    .filter((d: any) => (!dept || String(d.department_code || '').toUpperCase() === dept))
    .filter((d: any) => (!cls || String(d.classification || '').toLowerCase() === cls))
    .filter((d: any) => {
      if (!q) return true;
      return (
        String(d.title || '').toLowerCase().includes(q) ||
        String(d.doc_code || '').toLowerCase().includes(q) ||
        String(d.summary || '').toLowerCase().includes(q) ||
        String(d.topic_key || '').toLowerCase().includes(q)
      );
    })
    .slice(0, limit);

  return { documents: docs, count: docs.length };
}

export function getKnowledgeDocumentDetail(ctx: ExpressKnowledgeCtx, docId: string) {
  const s = ensureKnowledgeCollections();
  const doc = s.hacos_knowledge_documents.find((d: any) => d.id === docId);
  if (!doc) return { status: 404, error: 'Knowledge document not found.' };
  if (!canActorSeeDoc(ctx, doc)) {
    return { status: 403, code: 'KNOWLEDGE_CLASSIFICATION_DENIED', error: 'Access denied: classification or executive_only boundary blocks reading this document.' };
  }
  const versions = s.hacos_knowledge_versions
    .filter((v: any) => v.document_id === docId)
    .sort((a: any, b: any) => Number(b.version_number) - Number(a.version_number));
  const chunks = s.hacos_knowledge_chunks
    .filter((c: any) => c.document_id === docId && Number(c.version_number) === Number(doc.current_version))
    .sort((a: any, b: any) => Number(a.chunk_index) - Number(b.chunk_index));
  const conflicts = s.hacos_knowledge_conflicts.filter(
    (c: any) => c.document_id === docId || c.conflicting_document_id === docId
  );
  return { status: 200, data: { document: doc, versions, chunks, conflicts } };
}

export function createKnowledgeDocument(ctx: ExpressKnowledgeCtx, payload: any, validDepts: string[]) {
  const s = ensureKnowledgeCollections();
  const title = String(payload.title || '').trim().slice(0, 200);
  if (!title) return { status: 422, error: 'Document title is required.' };
  const deptCode = String(payload.department_code || 'EXEC').trim().toUpperCase() || 'EXEC';
  if (validDepts.length > 0 && !validDepts.includes(deptCode)) {
    return { status: 404, error: `Department '${deptCode}' does not exist.` };
  }
  const countryCode = String(payload.country_code || 'NG').trim().toUpperCase() || 'NG';
  const classification = String(payload.classification || 'internal').toLowerCase();
  if (!KNOWLEDGE_CLASSIFICATIONS.includes(classification as any)) {
    return { status: 422, error: 'Invalid classification level.' };
  }
  const audienceScope = String(payload.audience_scope || 'internal_staff').toLowerCase();
  if (!KNOWLEDGE_AUDIENCE_SCOPES.includes(audienceScope as any)) {
    return { status: 422, error: 'Invalid audience_scope.' };
  }
  if (audienceScope === 'customer_approved' && classification !== 'public') {
    return { status: 422, error: 'Customer-approved portal knowledge documents must have classification = "public".' };
  }

  const sourceType = String(payload.source_type || 'markdown').toLowerCase();
  const extraction = extractContentFromPayload(payload, sourceType);
  const started = Date.now();
  const docId = 'hkd_' + crypto.randomBytes(8).toString('hex');
  const baseCode = String(payload.doc_code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || ('KB-' + crypto.randomBytes(3).toString('hex').toUpperCase());
  const docCode = s.hacos_knowledge_documents.some((d: any) => d.doc_code === baseCode)
    ? `${baseCode}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
    : baseCode;

  if (extraction.error || !extraction.text) {
    const errText = extraction.error || 'Extracted knowledge text is empty.';
    s.hacos_knowledge_ingestion_jobs.unshift({
      id: 'hkj_' + crypto.randomBytes(6).toString('hex'),
      document_id: docId,
      doc_code: docCode,
      title,
      version_number: 1,
      validation_status: 'failed',
      extraction_status: 'failed',
      extracted_chars: 0,
      chunks_created: 0,
      injection_flagged: false,
      duration_ms: Date.now() - started,
      error_message: errText,
      created_at: new Date().toISOString(),
    });
    db.saveDatabase();
    return { status: 422, code: 'KNOWLEDGE_EXTRACTION_FAILED', error: errText, document_id: docId };
  }

  const scan = scanPromptInjection(extraction.text);
  const cleanText = scan.sanitized_text;
  const checksum = crypto.createHash('sha256').update(cleanText).digest('hex');
  const chunks = chunkKnowledgeText(cleanText);
  const now = new Date().toISOString();
  const tags = Array.isArray(payload.tags) ? Array.from(new Set(payload.tags.map((t: any) => String(t).trim()).filter(Boolean))) : [];
  const sharedDepts = Array.isArray(payload.shared_departments) ? Array.from(new Set(payload.shared_departments.map((d: any) => String(d).trim().toUpperCase()).filter(Boolean))) : [];
  const topicKey = String(payload.topic_key || '').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '_').slice(0, 96) || null;

  const doc = {
    id: docId,
    doc_code: docCode,
    title,
    summary: payload.summary ? String(payload.summary).trim().slice(0, 1000) : null,
    source_type: sourceType,
    original_filename: extraction.original_filename,
    mime_type: extraction.mime_type,
    file_size_bytes: extraction.file_size_bytes,
    storage_ref: extraction.storage_ref,
    source_checksum: checksum,
    topic_key: topicKey,
    department_code: deptCode,
    shared_departments: sharedDepts,
    country_code: countryCode,
    classification,
    audience_scope: audienceScope,
    owner_user_id: ctx.user_id,
    owner_name: ctx.full_name,
    approved_by_user_id: null,
    approved_by_name: null,
    approved_at: null,
    published_at: null,
    review_due_at: payload.review_due_at || null,
    expires_at: payload.expires_at || null,
    current_version: 1,
    processing_status: 'indexed',
    lifecycle_status: payload.submit_for_approval ? 'pending_approval' : 'draft',
    prompt_injection_flagged: scan.flagged,
    injection_findings: scan.findings,
    conflict_count: 0,
    tags,
    extraction_error: null,
    created_by_user_id: ctx.user_id,
    updated_by_user_id: ctx.user_id,
    created_at: now,
    updated_at: now,
  };
  s.hacos_knowledge_documents.unshift(doc);

  s.hacos_knowledge_versions.unshift({
    id: 'hkv_' + crypto.randomBytes(6).toString('hex'),
    document_id: docId,
    version_number: 1,
    checksum_sha256: checksum,
    extracted_text: cleanText,
    extracted_char_count: cleanText.length,
    chunk_count: chunks.length,
    embedding_model_id: 'local_tf_cosine_v1',
    change_notes: String(payload.change_notes || 'Initial ingestion').slice(0, 255),
    status: doc.lifecycle_status,
    created_by_user_id: ctx.user_id,
    created_by_name: ctx.full_name,
    approved_by_user_id: null,
    approved_by_name: null,
    approved_at: null,
    created_at: now,
  });

  chunks.forEach((ch, idx) => {
    s.hacos_knowledge_chunks.push({
      id: 'hkch_' + crypto.randomBytes(6).toString('hex'),
      document_id: docId,
      version_number: 1,
      chunk_index: idx,
      heading_path: ch.heading_path,
      content_text: ch.content_text,
      token_count: ch.token_count,
      keywords: extractKeywords(ch.content_text),
      embedding_model_id: 'local_tf_cosine_v1',
      embedding_vector: computeFeatureVector(`${ch.heading_path}\n${ch.content_text}`),
      department_code: deptCode,
      country_code: countryCode,
      classification,
      audience_scope: audienceScope,
      created_at: now,
    });
  });

  s.hacos_knowledge_ingestion_jobs.unshift({
    id: 'hkj_' + crypto.randomBytes(6).toString('hex'),
    document_id: docId,
    doc_code: docCode,
    title,
    version_number: 1,
    validation_status: 'completed',
    extraction_status: 'completed',
    extracted_chars: cleanText.length,
    chunks_created: chunks.length,
    injection_flagged: scan.flagged,
    duration_ms: Date.now() - started,
    error_message: null,
    created_at: now,
  });

  db.saveDatabase();
  return getKnowledgeDocumentDetail(ctx, docId);
}

export function createKnowledgeVersion(ctx: ExpressKnowledgeCtx, docId: string, payload: any) {
  const s = ensureKnowledgeCollections();
  const doc = s.hacos_knowledge_documents.find((d: any) => d.id === docId);
  if (!doc) return { status: 404, error: 'Knowledge document not found.' };
  const sourceType = String(payload.source_type || doc.source_type || 'markdown').toLowerCase();
  const extraction = extractContentFromPayload(payload, sourceType);
  if (extraction.error || !extraction.text) {
    return { status: 422, code: 'KNOWLEDGE_EXTRACTION_FAILED', error: extraction.error || 'Updated document text cannot be empty.' };
  }
  const started = Date.now();
  const scan = scanPromptInjection(extraction.text);
  const cleanText = scan.sanitized_text;
  const checksum = crypto.createHash('sha256').update(cleanText).digest('hex');
  const nextVer = Number(doc.current_version || 1) + 1;
  const chunks = chunkKnowledgeText(cleanText);
  const now = new Date().toISOString();

  for (const v of s.hacos_knowledge_versions) {
    if (v.document_id === docId && ['draft', 'pending_approval'].includes(v.status)) {
      v.status = 'superseded';
    }
  }
  s.hacos_knowledge_versions.unshift({
    id: 'hkv_' + crypto.randomBytes(6).toString('hex'),
    document_id: docId,
    version_number: nextVer,
    checksum_sha256: checksum,
    extracted_text: cleanText,
    extracted_char_count: cleanText.length,
    chunk_count: chunks.length,
    embedding_model_id: 'local_tf_cosine_v1',
    change_notes: String(payload.change_notes || `Version ${nextVer} revision`).slice(0, 255),
    status: 'draft',
    created_by_user_id: ctx.user_id,
    created_by_name: ctx.full_name,
    approved_by_user_id: null,
    approved_by_name: null,
    approved_at: null,
    created_at: now,
  });
  chunks.forEach((ch, idx) => {
    s.hacos_knowledge_chunks.push({
      id: 'hkch_' + crypto.randomBytes(6).toString('hex'),
      document_id: docId,
      version_number: nextVer,
      chunk_index: idx,
      heading_path: ch.heading_path,
      content_text: ch.content_text,
      token_count: ch.token_count,
      keywords: extractKeywords(ch.content_text),
      embedding_model_id: 'local_tf_cosine_v1',
      embedding_vector: computeFeatureVector(`${ch.heading_path}\n${ch.content_text}`),
      department_code: doc.department_code,
      country_code: doc.country_code,
      classification: doc.classification,
      audience_scope: doc.audience_scope,
      created_at: now,
    });
  });

  doc.current_version = nextVer;
  doc.source_checksum = checksum;
  doc.processing_status = 'indexed';
  doc.lifecycle_status = 'draft';
  doc.prompt_injection_flagged = scan.flagged;
  doc.injection_findings = scan.findings;
  doc.updated_by_user_id = ctx.user_id;
  doc.updated_at = now;

  s.hacos_knowledge_ingestion_jobs.unshift({
    id: 'hkj_' + crypto.randomBytes(6).toString('hex'),
    document_id: docId,
    doc_code: doc.doc_code,
    title: doc.title,
    version_number: nextVer,
    validation_status: 'completed',
    extraction_status: 'completed',
    extracted_chars: cleanText.length,
    chunks_created: chunks.length,
    injection_flagged: scan.flagged,
    duration_ms: Date.now() - started,
    error_message: null,
    created_at: now,
  });

  db.saveDatabase();
  return getKnowledgeDocumentDetail(ctx, docId);
}

export function submitKnowledgeDocument(ctx: ExpressKnowledgeCtx, docId: string) {
  const s = ensureKnowledgeCollections();
  const doc = s.hacos_knowledge_documents.find((d: any) => d.id === docId);
  if (!doc) return { status: 404, error: 'Knowledge document not found.' };
  if (doc.processing_status !== 'indexed') {
    return { status: 422, error: 'Only indexed knowledge documents may be submitted for approval.' };
  }
  doc.lifecycle_status = 'pending_approval';
  doc.updated_by_user_id = ctx.user_id;
  doc.updated_at = new Date().toISOString();
  const ver = s.hacos_knowledge_versions.find((v: any) => v.document_id === docId && Number(v.version_number) === Number(doc.current_version));
  if (ver) ver.status = 'pending_approval';
  db.saveDatabase();
  return getKnowledgeDocumentDetail(ctx, docId);
}

export function publishKnowledgeDocument(ctx: ExpressKnowledgeCtx, docId: string, payload: any) {
  const s = ensureKnowledgeCollections();
  const doc = s.hacos_knowledge_documents.find((d: any) => d.id === docId);
  if (!doc) return { status: 404, error: 'Knowledge document not found.' };
  if (!ctx.is_ceo && doc.created_by_user_id === ctx.user_id) {
    return {
      status: 403,
      code: 'SELF_APPROVAL_BLOCKED',
      error: 'Dual-control safeguard: Authors cannot self-publish their own knowledge document without CEO/peer approval.',
    };
  }
  if (doc.prompt_injection_flagged && !payload?.acknowledge_sanitized) {
    return {
      status: 422,
      code: 'KNOWLEDGE_INJECTION_REVIEW_REQUIRED',
      error: 'Document has flagged prompt-injection patterns. Review sanitized chunks and pass acknowledge_sanitized=true to publish.',
    };
  }
  if (doc.expires_at && new Date(doc.expires_at).getTime() <= Date.now()) {
    return { status: 422, error: 'Cannot publish an expired document. Extend expires_at first.' };
  }
  const decision = String(payload?.decision || 'publish').toLowerCase();
  const now = new Date().toISOString();
  if (decision === 'reject') {
    doc.lifecycle_status = 'rejected';
    doc.updated_by_user_id = ctx.user_id;
    doc.updated_at = now;
    db.saveDatabase();
    return getKnowledgeDocumentDetail(ctx, docId);
  }
  const verNum = Number(doc.current_version || 1);
  for (const v of s.hacos_knowledge_versions) {
    if (v.document_id !== docId) continue;
    if (Number(v.version_number) === verNum) {
      v.status = 'published';
      v.approved_by_user_id = ctx.user_id;
      v.approved_by_name = ctx.full_name;
      v.approved_at = now;
    } else {
      v.status = 'superseded';
    }
  }
  doc.lifecycle_status = 'published';
  doc.approved_by_user_id = ctx.user_id;
  doc.approved_by_name = ctx.full_name;
  doc.approved_at = now;
  doc.published_at = now;
  doc.updated_by_user_id = ctx.user_id;
  doc.updated_at = now;
  scanKnowledgeFreshnessAndConflicts();
  db.saveDatabase();
  return getKnowledgeDocumentDetail(ctx, docId);
}

export function archiveKnowledgeDocument(ctx: ExpressKnowledgeCtx, docId: string) {
  const s = ensureKnowledgeCollections();
  const doc = s.hacos_knowledge_documents.find((d: any) => d.id === docId);
  if (!doc) return { status: 404, error: 'Knowledge document not found.' };
  doc.lifecycle_status = 'archived';
  doc.updated_by_user_id = ctx.user_id;
  doc.updated_at = new Date().toISOString();
  for (const v of s.hacos_knowledge_versions) {
    if (v.document_id === docId) v.status = 'archived';
  }
  db.saveDatabase();
  return getKnowledgeDocumentDetail(ctx, docId);
}

export function scanKnowledgeFreshnessAndConflicts() {
  const s = ensureKnowledgeCollections();
  const markedStale = refreshExpiredDocuments();
  const published = s.hacos_knowledge_documents.filter((d: any) => d.lifecycle_status === 'published');
  let conflictsCreated = 0;

  for (let i = 0; i < published.length; i++) {
    for (let j = i + 1; j < published.length; j++) {
      const a = published[i];
      const b = published[j];
      let conflictType: string | null = null;
      let severity = 'medium';
      let summary = '';

      if (a.topic_key && a.topic_key === b.topic_key && a.department_code === b.department_code) {
        conflictType = 'overlapping_topic';
        severity = 'high';
        summary = `Published documents ${a.doc_code} and ${b.doc_code} share topic_key '${a.topic_key}' under ${a.department_code}.`;
      } else if (titleJaccardSimilarity(String(a.title), String(b.title)) >= 0.7) {
        conflictType = 'similar_policy_title';
        severity = 'medium';
        summary = `Published documents ${a.doc_code} ('${a.title}') and ${b.doc_code} ('${b.title}') may contain overlapping guidance.`;
      }
      if (conflictType) {
        const exists = s.hacos_knowledge_conflicts.some(
          (c: any) =>
            c.status === 'open' &&
            ((c.document_id === a.id && c.conflicting_document_id === b.id) ||
              (c.document_id === b.id && c.conflicting_document_id === a.id))
        );
        if (!exists) {
          s.hacos_knowledge_conflicts.unshift({
            id: 'hkc_' + crypto.randomBytes(6).toString('hex'),
            document_id: a.id,
            conflicting_document_id: b.id,
            doc_code: a.doc_code,
            doc_title: a.title,
            conflicting_doc_code: b.doc_code,
            conflicting_doc_title: b.title,
            conflict_type: conflictType,
            severity,
            summary: summary.slice(0, 255),
            status: 'open',
            resolution_notes: null,
            resolved_by_user_id: null,
            resolved_at: null,
            created_at: new Date().toISOString(),
          });
          conflictsCreated++;
        }
      }
    }
  }

  for (const d of s.hacos_knowledge_documents) {
    d.conflict_count = s.hacos_knowledge_conflicts.filter(
      (c: any) => c.status === 'open' && (c.document_id === d.id || c.conflicting_document_id === d.id)
    ).length;
  }
  db.saveDatabase();
  return {
    marked_stale: markedStale,
    conflicts_created: conflictsCreated,
    open_conflicts: s.hacos_knowledge_conflicts.slice(0, 100),
  };
}

export function resolveKnowledgeConflict(ctx: ExpressKnowledgeCtx, conflictId: string, payload: any) {
  const s = ensureKnowledgeCollections();
  const row = s.hacos_knowledge_conflicts.find((c: any) => c.id === conflictId);
  if (!row) return { status: 404, error: 'Knowledge conflict not found.' };
  const nextStatus = payload?.status === 'dismissed' ? 'dismissed' : 'resolved';
  row.status = nextStatus;
  row.resolution_notes = String(payload?.resolution_notes || 'Reviewed by knowledge manager').slice(0, 255);
  row.resolved_by_user_id = ctx.user_id;
  row.resolved_at = new Date().toISOString();
  for (const d of s.hacos_knowledge_documents) {
    d.conflict_count = s.hacos_knowledge_conflicts.filter(
      (c: any) => c.status === 'open' && (c.document_id === d.id || c.conflicting_document_id === d.id)
    ).length;
  }
  db.saveDatabase();
  return { status: 200, data: { id: conflictId, status: nextStatus, resolution_notes: row.resolution_notes } };
}

export function retrieveKnowledge(ctx: ExpressKnowledgeCtx, payload: any) {
  const s = ensureKnowledgeCollections();
  const started = Date.now();
  const query = String(payload.query || '').trim();
  if (!query) return { status: 422, error: 'query is required.' };

  refreshExpiredDocuments();
  const routingClass = classifyQueryIntent(query);
  const topK = Math.max(1, Math.min(15, Number(payload.top_k || 6)));
  const deptFilter = String(payload.department_code || '').trim().toUpperCase();
  const countryFilter = String(payload.country_code || ctx.country_scope || 'NG').trim().toUpperCase();

  // Pre-retrieval isolation BEFORE scoring/ranking
  const eligibleDocs = new Map<string, any>();
  const now = Date.now();
  for (const d of s.hacos_knowledge_documents) {
    if (d.lifecycle_status !== 'published') continue;
    if (d.expires_at && new Date(d.expires_at).getTime() <= now) continue;
    if (!canActorSeeDoc(ctx, d)) continue;
    if (deptFilter) {
      const shared = Array.isArray(d.shared_departments) ? d.shared_departments.map((x: any) => String(x).toUpperCase()) : [];
      if (String(d.department_code).toUpperCase() !== deptFilter && !shared.includes(deptFilter)) continue;
    }
    if (String(d.country_code) !== '*' && String(d.country_code).toUpperCase() !== countryFilter) continue;
    eligibleDocs.set(d.id, d);
  }

  const queryVec = computeFeatureVector(query);
  const queryTerms = extractKeywords(query, 12);
  const scored: any[] = [];
  let injectionBlockedCount = 0;

  for (const ch of s.hacos_knowledge_chunks) {
    const doc = eligibleDocs.get(ch.document_id);
    if (!doc) continue;
    if (Number(ch.version_number) !== Number(doc.current_version)) continue;

    const semScore = cosineSimilarity(queryVec, Array.isArray(ch.embedding_vector) ? ch.embedding_vector : []);
    const lowerText = `${ch.heading_path || ''} ${ch.content_text || ''} ${doc.title || ''}`.toLowerCase();
    let hits = 0;
    for (const qt of queryTerms) {
      if (lowerText.includes(qt)) hits++;
    }
    const kwOverlap = queryTerms.length > 0 ? hits / queryTerms.length : 0;
    const ftScore = kwOverlap * 5.0;
    if (ftScore <= 0 && semScore < 0.08 && kwOverlap <= 0) continue;

    const scan = scanPromptInjection(String(ch.content_text || ''));
    if (scan.flagged) injectionBlockedCount++;

    const hybridScore = Number(((0.45 * Math.min(1, ftScore / 5)) + (0.35 * semScore) + (0.20 * kwOverlap)).toFixed(4));
    const citation = `${doc.doc_code} v${ch.version_number} §${Number(ch.chunk_index) + 1} (${ch.heading_path || 'Body'})`;
    const esc = (v: string) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const fenced = `<untrusted_knowledge_data doc_id="${esc(doc.id)}" doc_code="${esc(doc.doc_code)}" version="${ch.version_number}" citation="${esc(citation)}">\n${scan.sanitized_text}\n</untrusted_knowledge_data>`;

    scored.push({
      chunk_id: ch.id,
      document_id: doc.id,
      doc_code: doc.doc_code,
      title: doc.title,
      version_number: Number(ch.version_number),
      chunk_index: Number(ch.chunk_index),
      heading_path: ch.heading_path,
      department_code: doc.department_code,
      country_code: doc.country_code,
      classification: doc.classification,
      audience_scope: doc.audience_scope,
      citation,
      hybrid_score: hybridScore,
      fulltext_score: Number(ftScore.toFixed(4)),
      semantic_score: Number(semScore.toFixed(4)),
      injection_sanitized: scan.flagged,
      excerpt: scan.sanitized_text,
      fenced_context: fenced,
    });
  }

  scored.sort((a, b) => b.hybrid_score - a.hybrid_score);
  const topResults = scored.slice(0, topK);
  const latencyMs = Date.now() - started;
  const citations = topResults.map((r) => ({
    document_id: r.document_id,
    doc_code: r.doc_code,
    citation: r.citation,
    score: r.hybrid_score,
  }));
  const reqId = 'krq_' + crypto.randomBytes(6).toString('hex');

  s.hacos_knowledge_retrieval_logs.unshift({
    id: 'krl_' + crypto.randomBytes(6).toString('hex'),
    request_id: reqId,
    actor_type: 'human',
    actor_id: ctx.user_id,
    actor_name: ctx.full_name,
    department_code: deptFilter || ctx.scoped_departments[0] || null,
    country_code: countryFilter,
    routing_class: routingClass,
    query_text: query.slice(0, 500),
    matched_doc_ids: Array.from(new Set(topResults.map((r) => r.document_id))),
    citations,
    result_count: topResults.length,
    injection_blocked_count: injectionBlockedCount,
    latency_ms: latencyMs,
    created_at: new Date().toISOString(),
  });
  s.hacos_knowledge_retrieval_logs = s.hacos_knowledge_retrieval_logs.slice(0, 100);
  db.saveDatabase();

  const routingNotice =
    routingClass === 'structured_db'
      ? 'Query classified as structured_db (exact transactional figures require live SQL/database tools, never guessed from unstructured text).'
      : routingClass === 'live_api'
      ? 'Query classified as live_api (live provider/service telemetry requires real provider probes).'
      : 'Query classified as knowledge_rag (hybrid FULLTEXT + semantic retrieval over approved published documents).';

  return {
    status: 200,
    data: {
      request_id: reqId,
      routing_class: routingClass,
      routing_notice: routingNotice,
      results: topResults,
      citations,
      latency_ms: latencyMs,
    },
  };
}

export function listCustomerApprovedKnowledge(q = '', department = '') {
  const s = ensureKnowledgeCollections();
  refreshExpiredDocuments();
  const query = String(q || '').trim().toLowerCase();
  const dept = String(department || '').trim().toUpperCase();
  const now = Date.now();

  const articles = s.hacos_knowledge_documents
    .filter((d: any) => d.lifecycle_status === 'published')
    .filter((d: any) => d.audience_scope === 'customer_approved')
    .filter((d: any) => d.classification === 'public')
    .filter((d: any) => !d.expires_at || new Date(d.expires_at).getTime() > now)
    .filter((d: any) => !dept || String(d.department_code || '').toUpperCase() === dept)
    .map((d: any) => {
      const ver = s.hacos_knowledge_versions.find(
        (v: any) => v.document_id === d.id && Number(v.version_number) === Number(d.current_version)
      );
      const scan = scanPromptInjection(String(ver?.extracted_text || ''));
      return {
        id: d.id,
        doc_code: d.doc_code,
        title: d.title,
        summary: d.summary,
        department_code: d.department_code,
        country_code: d.country_code,
        version: Number(d.current_version || 1),
        published_at: d.published_at,
        tags: Array.isArray(d.tags) ? d.tags : [],
        content_preview: scan.sanitized_text.slice(0, 1200),
      };
    })
    .filter((a: any) => {
      if (!query) return true;
      return (
        String(a.title || '').toLowerCase().includes(query) ||
        String(a.summary || '').toLowerCase().includes(query) ||
        String(a.content_preview || '').toLowerCase().includes(query)
      );
    })
    .slice(0, 40);

  return { articles, count: articles.length };
}

// ---- CONTINUOUS COMPANY LEARNING PARITY ----

function redactLearningPii(text: string): { text: string; redacted: boolean } {
  let out = String(text || '');
  let redacted = false;
  const patterns: Array<[RegExp, string]> = [
    [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]'],
    [/\b(?:\+?234|0)[789][01]\d{8}\b|\+\d{10,15}\b/g, '[REDACTED_PHONE]'],
    [/\b(?:sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|rw_[A-Za-z0-9_-]{12,})\b/g, '[REDACTED_SECRET_KEY]'],
  ];
  for (const [rx, repl] of patterns) {
    if (rx.test(out)) {
      redacted = true;
      rx.lastIndex = 0;
      out = out.replace(rx, repl);
    }
  }
  return { text: out, redacted };
}

function canActorSeeLesson(ctx: ExpressKnowledgeCtx, lesson: any): boolean {
  if (ctx.is_ceo || ctx.is_chief_of_staff || ctx.is_auditor) return true;
  if (['confidential', 'restricted'].includes(String(lesson.classification || '').toLowerCase())) return false;
  if (String(lesson.audience_scope || '') === 'executive_only') return false;
  if (ctx.is_department_scoped) {
    const depts = new Set(ctx.scoped_departments.map((d) => d.toUpperCase()));
    const lDept = String(lesson.department_code || 'EXEC').toUpperCase();
    return lDept === 'EXEC' || depts.has(lDept);
  }
  return true;
}

export function listLearningLessons(
  ctx: ExpressKnowledgeCtx,
  filters: { status?: string; department?: string; limit?: number } = {}
) {
  const s = ensureKnowledgeCollections();
  const status = String(filters.status || '').toLowerCase().trim();
  const dept = String(filters.department || '').toUpperCase().trim();
  const limit = Math.max(1, Math.min(120, Number(filters.limit || 60)));

  return (s.hacos_learning_lessons as any[])
    .filter((l) => canActorSeeLesson(ctx, l))
    .filter((l) => (!status || l.status === status))
    .filter((l) => (!dept || String(l.department_code || '').toUpperCase() === dept))
    .sort((a, b) => {
      const order: Record<string, number> = { pending_approval: 0, approved_published: 1, rejected: 2, withdrawn: 3 };
      const oa = order[a.status] ?? 4;
      const ob = order[b.status] ?? 4;
      if (oa !== ob) return oa - ob;
      return String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at));
    })
    .slice(0, limit);
}

export function getApprovedLearningLessonsForPrompt(deptScope = '*', isCeo = false, limit = 6) {
  const s = ensureKnowledgeCollections();
  const scope = String(deptScope || '*').toUpperCase();
  return (s.hacos_learning_lessons as any[])
    .filter((l) => l.status === 'approved_published')
    .filter((l) => scope === '*' || l.department_code === scope || l.department_code === 'EXEC')
    .filter((l) => isCeo || l.audience_scope !== 'executive_only')
    .slice(0, limit);
}

export function captureLearningLesson(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  const s = ensureKnowledgeCollections();
  const titleRaw = String(payload.title || '').trim();
  const bodyRaw = String(payload.lesson_text || payload.content || '').trim();
  if (!titleRaw || !bodyRaw) {
    return { status: 422, error: 'Lesson title and lesson_text are required.' };
  }

  const validSources = ['ai_task_run', 'cos_feedback', 'cos_conversation', 'incident_resolution', 'customer_support', 'manual_lesson'];
  const sourceType = validSources.includes(String(payload.source_type || '')) ? String(payload.source_type) : 'manual_lesson';
  const sourceRefId = String(payload.source_ref_id || '').trim().slice(0, 80) || null;
  const deptCode = String(payload.department_code || 'EXEC').trim().toUpperCase() || 'EXEC';
  if (ctx.is_department_scoped && !ctx.scoped_departments.map((d) => d.toUpperCase()).includes(deptCode)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: `Department scope denied for ${deptCode}.` };
  }
  const countryCode = String(payload.country_code || ctx.country_scope || 'NG').trim().toUpperCase() || 'NG';
  const classification = (KNOWLEDGE_CLASSIFICATIONS as readonly string[]).includes(String(payload.classification || 'internal'))
    ? String(payload.classification)
    : 'internal';
  const audienceScope = (KNOWLEDGE_AUDIENCE_SCOPES as readonly string[]).includes(String(payload.audience_scope || 'internal_staff'))
    ? String(payload.audience_scope)
    : 'internal_staff';
  const finalClass = audienceScope === 'customer_approved' ? 'public' : classification;
  const topicKey = String(payload.topic_key || '').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '_').slice(0, 96) || null;
  const distillMode = payload.distillation_mode === 'live_gateway' ? 'live_gateway' : 'deterministic';

  const piiTitle = redactLearningPii(titleRaw);
  const piiBody = redactLearningPii(bodyRaw);
  const injTitle = scanPromptInjection(piiTitle.text);
  const injBody = scanPromptInjection(piiBody.text);
  const cleanTitle = injTitle.sanitized_text.slice(0, 200);
  const cleanBody = injBody.sanitized_text.slice(0, 8000);

  const newTerms = new Set(extractKeywords(`${cleanTitle} ${cleanBody}`, 12));
  const similarLessons: Array<{ id: string; lesson_code: string; title: string; status: string; reason: string }> = [];
  for (const ex of (s.hacos_learning_lessons as any[]).filter((l) => ['pending_approval', 'approved_published'].includes(l.status) && String(l.department_code || '').toUpperCase() === deptCode)) {
    const sameTopic = Boolean(topicKey && ex.topic_key && String(ex.topic_key).toLowerCase() === topicKey);
    const exTerms = extractKeywords(String(ex.title || ''), 12);
    const common = exTerms.filter((t) => newTerms.has(t)).length;
    const overlap = newTerms.size > 0 && exTerms.length > 0 ? common / Math.max(1, Math.min(newTerms.size, exTerms.length)) : 0;
    if (sameTopic || overlap >= 0.6) {
      similarLessons.push({
        id: ex.id,
        lesson_code: ex.lesson_code,
        title: ex.title,
        status: ex.status,
        reason: sameTopic ? 'matching_topic_key' : 'similar_title_keywords',
      });
    }
  }
  const conflictWarning = similarLessons.length > 0
    ? `Potential overlap/conflict with ${similarLessons.length} existing active lesson(s) in ${deptCode} (${similarLessons.slice(0, 3).map((x) => x.lesson_code).join(', ')}). Review or withdraw outdated guidance before publishing.`
    : null;

  const now = new Date().toISOString();
  const lesson = {
    id: 'hll_' + crypto.randomBytes(6).toString('hex'),
    lesson_code: `LRN-${now.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    source_type: sourceType,
    source_ref_id: sourceRefId,
    department_code: deptCode,
    country_code: countryCode,
    topic_key: topicKey,
    title: cleanTitle,
    lesson_text: cleanBody,
    classification: finalClass,
    audience_scope: audienceScope,
    prompt_injection_flagged: injTitle.flagged || injBody.flagged,
    pii_redacted: piiTitle.redacted || piiBody.redacted,
    status: 'pending_approval',
    published_document_id: null,
    distillation_mode: distillMode,
    helpful_count: 0,
    needs_revision_count: 0,
    created_by_user_id: ctx.user_id,
    created_by_name: ctx.full_name,
    reviewed_by_user_id: null,
    reviewed_by_name: null,
    review_note: null,
    reviewed_at: null,
    conflict_warning: conflictWarning,
    similar_lessons: similarLessons,
    created_at: now,
    updated_at: now,
  };

  s.hacos_learning_lessons.unshift(lesson);
  db.saveDatabase();
  return { status: 201, data: { lesson } };
}

export function distillLearningCandidates(ctx: ExpressKnowledgeCtx, payload: Record<string, any> = {}) {
  const s = ensureKnowledgeCollections();
  const limit = Math.max(1, Math.min(10, Number(payload.limit || 4)));
  const deptFilter = String(payload.department_code || '').trim().toUpperCase();
  const existingRefs = new Set((s.hacos_learning_lessons as any[]).map((l) => l.source_ref_id).filter(Boolean));
  const candidates: Array<{
    source_type: string;
    source_ref_id: string;
    department_code: string;
    country_code: string;
    title: string;
    lesson_text: string;
  }> = [];

  for (const run of ((s.hacos_ai_task_runs || []) as any[]).filter((r) => r.status === 'completed' && r.output_summary)) {
    if (existingRefs.has(run.id)) continue;
    if (deptFilter && String(run.department_code || '').toUpperCase() !== deptFilter) continue;
    candidates.push({
      source_type: 'ai_task_run',
      source_ref_id: run.id,
      department_code: String(run.department_code || 'EXEC').toUpperCase(),
      country_code: String(run.country_code || 'NG').toUpperCase(),
      title: `AI Run Pattern: ${String(run.task_title || 'Completed Task')}`,
      lesson_text: `Task [${run.run_code || run.id}]: ${run.task_title}\nVerified Deliverable:\n${String(run.output_summary).slice(0, 1200)}`,
    });
  }

  for (const al of ((s.hacos_executive_alerts || []) as any[]).filter((a) => a.status === 'resolved')) {
    if (existingRefs.has(al.id)) continue;
    const dc = String(al.department_code || 'EXEC').toUpperCase();
    if (deptFilter && dc !== deptFilter) continue;
    const detailsTxt = String(al.details ?? al.summary ?? 'Resolved operational incident.').trim();
    const resStamp = al.resolution_note || (al.resolved_at ? `Resolved at ${al.resolved_at} with governance oversight.` : 'Resolved with governance oversight.');
    candidates.push({
      source_type: 'incident_resolution',
      source_ref_id: al.id,
      department_code: dc,
      country_code: String(al.country_code || 'NG').toUpperCase(),
      title: `Incident Lesson: ${String(al.title || 'Resolved Alert')}`,
      lesson_text: `Alert [${al.alert_code || al.id}]: ${detailsTxt}\nResolution Applied: ${resStamp}`,
    });
  }

  const createdLessons: any[] = [];
  for (const cand of candidates.slice(0, limit)) {
    const res = captureLearningLesson(ctx, { ...cand, distillation_mode: 'deterministic' });
    if (res.status === 201 && (res as any).data?.lesson) {
      createdLessons.push((res as any).data.lesson);
    }
  }

  return {
    status: 200,
    data: {
      distilled_count: createdLessons.length,
      created_lessons: createdLessons,
      candidate_pool_checked: candidates.length,
    },
  };
}

export function reviewLearningLesson(ctx: ExpressKnowledgeCtx, lessonId: string, payload: Record<string, any> = {}) {
  const s = ensureKnowledgeCollections();
  const lesson = (s.hacos_learning_lessons as any[]).find((l) => l.id === lessonId);
  if (!lesson) return { status: 404, error: 'Learning lesson not found.' };

  if (!ctx.is_ceo && String(lesson.created_by_user_id) === String(ctx.user_id)) {
    return {
      status: 403,
      code: 'SELF_APPROVAL_BLOCKED',
      error: 'Dual-control safeguard: Authors cannot self-approve their own company lesson without CEO or peer reviewer approval.',
    };
  }

  const decision = String(payload.decision || 'approve').toLowerCase().trim();
  const note = String(payload.notes || payload.review_note || '').trim().slice(0, 500) || null;
  const now = new Date().toISOString();

  if (decision === 'reject') {
    lesson.status = 'rejected';
    lesson.reviewed_by_user_id = ctx.user_id;
    lesson.reviewed_by_name = ctx.full_name;
    lesson.review_note = note;
    lesson.reviewed_at = now;
    lesson.updated_at = now;
    db.saveDatabase();
    return { status: 200, data: { lesson, published_document_id: null } };
  }

  if (lesson.prompt_injection_flagged && !payload.acknowledge_sanitized) {
    return {
      status: 422,
      code: 'KNOWLEDGE_INJECTION_REVIEW_REQUIRED',
      error: 'Lesson contained flagged prompt-injection patterns. Review sanitized text and pass acknowledge_sanitized=true to approve.',
    };
  }

  // Publish into Corporate Knowledge Base immediately for Hybrid RAG retrieval
  const docId = lesson.published_document_id || ('hkd_' + crypto.randomBytes(6).toString('hex'));
  const docCode = `KB-${String(lesson.lesson_code || 'LRN').replace(/[^A-Z0-9_-]/gi, '').toUpperCase()}`;
  const cleanText = String(lesson.lesson_text || '');
  const checksum = crypto.createHash('sha256').update(cleanText).digest('hex');
  const existingDoc = (s.hacos_knowledge_documents as any[]).find((d) => d.id === docId);
  const ver = existingDoc ? Number(existingDoc.current_version || 1) + 1 : 1;

  if (!existingDoc) {
    s.hacos_knowledge_documents.unshift({
      id: docId,
      doc_code: docCode,
      title: lesson.title,
      summary: cleanText.slice(0, 260),
      source_type: 'manual',
      original_filename: null,
      mime_type: 'text/plain',
      file_size_bytes: Buffer.byteLength(cleanText, 'utf8'),
      storage_ref: null,
      source_checksum: checksum,
      topic_key: lesson.topic_key,
      department_code: lesson.department_code,
      shared_departments: [],
      country_code: lesson.country_code,
      classification: lesson.classification,
      audience_scope: lesson.audience_scope,
      owner_user_id: lesson.created_by_user_id,
      owner_name: lesson.created_by_name,
      approved_by_user_id: ctx.user_id,
      approved_by_name: ctx.full_name,
      approved_at: now,
      published_at: now,
      review_due_at: null,
      expires_at: null,
      current_version: 1,
      processing_status: 'indexed',
      lifecycle_status: 'published',
      prompt_injection_flagged: Boolean(lesson.prompt_injection_flagged),
      injection_findings: [],
      conflict_count: 0,
      tags: ['continuous_learning', lesson.source_type],
      extraction_error: null,
      created_by_user_id: lesson.created_by_user_id,
      created_at: now,
      updated_at: now,
    });
  } else {
    existingDoc.current_version = ver;
    existingDoc.source_checksum = checksum;
    existingDoc.lifecycle_status = 'published';
    existingDoc.approved_by_user_id = ctx.user_id;
    existingDoc.approved_by_name = ctx.full_name;
    existingDoc.approved_at = now;
    existingDoc.published_at = now;
    existingDoc.updated_at = now;
  }

  const rawChunks = chunkKnowledgeText(cleanText);
  const chunks = (rawChunks.length > 0 ? rawChunks : [{ heading_path: 'Verified Lesson', content_text: cleanText, token_count: Math.max(1, Math.ceil(cleanText.split(/\s+/).length * 1.3)) }]);
  s.hacos_knowledge_versions.unshift({
    id: 'hkv_' + crypto.randomBytes(6).toString('hex'),
    document_id: docId,
    version_number: ver,
    extracted_text: cleanText,
    content_checksum: checksum,
    chunk_count: chunks.length,
    change_notes: `Published from continuous learning lesson ${lesson.lesson_code}`,
    created_by_user_id: ctx.user_id,
    created_by_name: ctx.full_name,
    approved_by_user_id: ctx.user_id,
    approved_by_name: ctx.full_name,
    approved_at: now,
    status: 'published',
    created_at: now,
  });
  chunks.forEach((ch, idx) => {
    s.hacos_knowledge_chunks.push({
      id: 'hkch_' + crypto.randomBytes(6).toString('hex'),
      document_id: docId,
      version_number: ver,
      chunk_index: idx,
      heading_path: ch.heading_path,
      content_text: ch.content_text,
      token_count: ch.token_count,
      keywords: extractKeywords(ch.content_text, 10),
      embedding_vector: computeFeatureVector(`${lesson.title} ${ch.content_text}`),
      department_code: lesson.department_code,
      country_code: lesson.country_code,
      classification: lesson.classification,
      audience_scope: lesson.audience_scope,
      created_at: now,
    });
  });

  lesson.status = 'approved_published';
  lesson.published_document_id = docId;
  lesson.reviewed_by_user_id = ctx.user_id;
  lesson.reviewed_by_name = ctx.full_name;
  lesson.review_note = note;
  lesson.reviewed_at = now;
  lesson.updated_at = now;
  db.saveDatabase();

  return { status: 200, data: { lesson, published_document_id: docId, doc_code: docCode } };
}

export function withdrawLearningLesson(ctx: ExpressKnowledgeCtx, lessonId: string, payload: Record<string, any> = {}) {
  const s = ensureKnowledgeCollections();
  const lesson = (s.hacos_learning_lessons as any[]).find((l) => l.id === lessonId);
  if (!lesson) return { status: 404, error: 'Learning lesson not found.' };
  if (ctx.is_department_scoped && !ctx.scoped_departments.map((d) => d.toUpperCase()).includes(String(lesson.department_code || '').toUpperCase())) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const now = new Date().toISOString();
  const reason = String(payload.reason || payload.notes || payload.review_note || 'Withdrawn by governance operator.').trim().slice(0, 500) || 'Withdrawn by governance operator.';
  lesson.status = 'withdrawn';
  lesson.reviewed_by_user_id = ctx.user_id;
  lesson.reviewed_by_name = ctx.full_name;
  lesson.review_note = reason;
  lesson.reviewed_at = now;
  lesson.updated_at = now;

  let archivedDocId: string | null = null;
  if (lesson.published_document_id) {
    archivedDocId = String(lesson.published_document_id);
    const doc = (s.hacos_knowledge_documents as any[]).find((d) => d.id === archivedDocId);
    if (doc) {
      doc.lifecycle_status = 'archived';
      doc.updated_at = now;
    }
  }
  db.saveDatabase();
  return { status: 200, data: { lesson, archived_document_id: archivedDocId } };
}

export function recordLearningFeedback(ctx: ExpressKnowledgeCtx, lessonId: string, payload: Record<string, any> = {}) {
  const s = ensureKnowledgeCollections();
  const lesson = (s.hacos_learning_lessons as any[]).find((l) => l.id === lessonId);
  if (!lesson) return { status: 404, error: 'Learning lesson not found.' };
  const verdict = String(payload.verdict || 'helpful').toLowerCase().trim();
  if (verdict === 'needs_revision' || verdict === 'unhelpful') {
    lesson.needs_revision_count = Number(lesson.needs_revision_count || 0) + 1;
  } else {
    lesson.helpful_count = Number(lesson.helpful_count || 0) + 1;
  }
  lesson.updated_at = new Date().toISOString();
  db.saveDatabase();
  return { status: 200, data: { lesson } };
}
