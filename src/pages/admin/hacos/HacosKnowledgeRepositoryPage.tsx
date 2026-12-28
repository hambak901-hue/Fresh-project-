/**
 * @file src/pages/admin/hacos/HacosKnowledgeRepositoryPage.tsx
 * HACOS Phase H — Governed Corporate Knowledge Repository, Ingestion & Extraction,
 * Immutable Versioning, Dual-Control Publish Gate, Freshness/Conflict Scanner, and Hybrid RAG Sandbox.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Brain,
  CheckCircle2,
  Code2,
  Eye,
  FileText,
  FileUp,
  GitBranch,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Wand2,
  X,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosKnowledgeChunk,
  HacosKnowledgeConflict,
  HacosKnowledgeDocument,
  HacosKnowledgeOverviewResponse,
  HacosKnowledgeRetrieveResponse,
  HacosKnowledgeVersion,
  HacosLearningLesson,
  HacosLearningStats,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosProviderDocIntakePanel } from '../../../components/hacos/HacosProviderDocIntakePanel';
import { HacosStatusBadge, type HacosBadgeTone } from '../../../components/hacos/HacosStatusBadge';
import {
  HacosAccessDeniedView,
  HacosEmptyState,
  HacosErrorState,
  HacosLoadingState,
} from '../../../components/hacos/HacosStateViews';

interface HacosKnowledgeRepositoryPageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

type KnowledgeTab = 'repository' | 'ingest' | 'provider_intake' | 'governance' | 'learning' | 'sandbox';

function statusTone(status: string): HacosBadgeTone {
  switch (status) {
    case 'published':
    case 'completed':
    case 'resolved':
    case 'knowledge_rag':
      return 'emerald';
    case 'pending_approval':
    case 'stale':
    case 'dismissed':
    case 'live_api':
      return 'amber';
    case 'rejected':
    case 'failed':
    case 'archived':
    case 'structured_db':
      return 'red';
    default:
      return 'slate';
  }
}

function classTone(cls: string): HacosBadgeTone {
  switch (cls) {
    case 'public':
      return 'emerald';
    case 'internal':
      return 'indigo';
    case 'confidential':
      return 'amber';
    case 'restricted':
      return 'red';
    default:
      return 'slate';
  }
}

export function HacosKnowledgeRepositoryPage({
  actor,
  capabilities,
  refreshSignal,
}: HacosKnowledgeRepositoryPageProps) {
  const [data, setData] = useState<HacosKnowledgeOverviewResponse | null>(null);
  const [docs, setDocs] = useState<HacosKnowledgeDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [activeTab, setActiveTab] = useState<KnowledgeTab>('repository');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const canView = Boolean(capabilities.can_view_knowledge || hasHacosPermission(actor, 'hacos.knowledge.view'));
  const canRead = Boolean(capabilities.can_read_knowledge || hasHacosPermission(actor, 'hacos.knowledge.read'));
  const canWrite = Boolean(capabilities.can_write_knowledge || hasHacosPermission(actor, 'hacos.knowledge.write'));
  const canPublish = Boolean(capabilities.can_publish_knowledge || hasHacosPermission(actor, 'hacos.knowledge.publish'));
  const canManage = Boolean(capabilities.can_manage_knowledge || hasHacosPermission(actor, 'hacos.knowledge.manage'));

  // Repository filters
  const [filterQ, setFilterQ] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterDept, setFilterDept] = useState('');
  const [filterClass, setFilterClass] = useState('');

  // Document detail & versioning drawer/modal
  const [selectedDetail, setSelectedDetail] = useState<{
    document: HacosKnowledgeDocument;
    versions: HacosKnowledgeVersion[];
    chunks: HacosKnowledgeChunk[];
    conflicts: HacosKnowledgeConflict[];
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [ackSanitized, setAckSanitized] = useState(false);
  const [newVerText, setNewVerText] = useState('');
  const [newVerNotes, setNewVerNotes] = useState('');

  // Upload & Ingestion form
  const [uploadForm, setUploadForm] = useState({
    doc_code: '',
    title: '',
    summary: '',
    topic_key: '',
    department_code: 'EXEC',
    shared_departments_text: '',
    country_code: 'NG',
    classification: 'internal',
    audience_scope: 'internal_staff',
    source_type: 'markdown',
    original_filename: '',
    mime_type: 'text/markdown',
    file_content_base64: '',
    content_text: '',
    tags_text: '',
    expires_at: '',
    change_notes: 'Initial governed ingestion',
    submit_for_approval: false,
  });

  // Conflict resolution
  const [resolveNotes, setResolveNotes] = useState<Record<string, string>>({});

  // Hybrid retrieval sandbox
  const [ragQuery, setRagQuery] = useState('');
  const [ragDept, setRagDept] = useState('');
  const [ragTopK, setRagTopK] = useState(6);
  const [ragResult, setRagResult] = useState<HacosKnowledgeRetrieveResponse | null>(null);
  const [expandedFenceId, setExpandedFenceId] = useState<string | null>(null);

  // Continuous learning queue & capture
  const [lessons, setLessons] = useState<HacosLearningLesson[]>([]);
  const [lessonFilterStatus, setLessonFilterStatus] = useState('');
  const [lessonFilterDept, setLessonFilterDept] = useState('');
  const [distillDept, setDistillDept] = useState('');
  const [learningForm, setLearningForm] = useState({
    title: '',
    lesson_text: '',
    source_type: 'manual_lesson',
    department_code: 'EXEC',
    topic_key: '',
    classification: 'internal',
    audience_scope: 'internal_staff',
  });
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [ackLessonSanitized, setAckLessonSanitized] = useState<Record<string, boolean>>({});

  const loadOverview = useCallback(async () => {
    if (!canView) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const overview = await hacosApi.getKnowledgeOverview();
      setData(overview);
      setLessons(overview.learning_lessons || []);
      if (canRead) {
        const [listRes, learnRes] = await Promise.all([
          hacosApi.getKnowledgeDocuments({
            q: filterQ.trim() || undefined,
            status: filterStatus || undefined,
            department: filterDept || undefined,
            classification: filterClass || undefined,
            limit: 80,
          }),
          hacosApi.getLearningLessons({
            status: lessonFilterStatus || undefined,
            department: lessonFilterDept || undefined,
            limit: 80,
          }),
        ]);
        setDocs(listRes.documents || []);
        setLessons(learnRes.lessons || overview.learning_lessons || []);
      } else {
        setDocs(overview.documents || []);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load HACOS Corporate Knowledge Repository.');
    } finally {
      setLoading(false);
    }
  }, [canView, canRead, filterQ, filterStatus, filterDept, filterClass, lessonFilterStatus, lessonFilterDept]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const openDocumentDetail = async (docId: string) => {
    setDetailLoading(true);
    setAckSanitized(false);
    setNewVerText('');
    setNewVerNotes('');
    try {
      const detail = await hacosApi.getKnowledgeDocumentDetail(docId);
      setSelectedDetail({
        document: detail.document,
        versions: detail.versions || [],
        chunks: detail.chunks || [],
        conflicts: detail.conflicts || [],
      });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to inspect document detail.' });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || 'txt';
    const inferredType =
      ext === 'md' || ext === 'markdown'
        ? 'markdown'
        : ['pdf', 'docx', 'csv', 'json', 'html', 'htm', 'txt'].includes(ext)
          ? ext === 'htm'
            ? 'html'
            : ext
          : 'txt';
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      setUploadForm(prev => ({
        ...prev,
        original_filename: file.name,
        mime_type: file.type || 'application/octet-stream',
        source_type: inferredType,
        file_content_base64: result,
        title: prev.title || file.name.replace(/\.[^.]+$/, ''),
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleCreateDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('create_doc');
    setNotice(null);
    try {
      const shared = uploadForm.shared_departments_text
        .split(',')
        .map(s => s.trim().toUpperCase())
        .filter(Boolean);
      const tags = uploadForm.tags_text
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

      const res = await hacosApi.createKnowledgeDocument({
        doc_code: uploadForm.doc_code.trim() || undefined,
        title: uploadForm.title.trim(),
        summary: uploadForm.summary.trim() || undefined,
        topic_key: uploadForm.topic_key.trim() || undefined,
        department_code: uploadForm.department_code,
        shared_departments: shared,
        country_code: uploadForm.country_code,
        classification: uploadForm.audience_scope === 'customer_approved' ? 'public' : uploadForm.classification,
        audience_scope: uploadForm.audience_scope,
        source_type: uploadForm.source_type,
        original_filename: uploadForm.original_filename || undefined,
        mime_type: uploadForm.mime_type || undefined,
        file_content_base64: uploadForm.file_content_base64 || undefined,
        content_text: uploadForm.content_text.trim() || undefined,
        tags,
        expires_at: uploadForm.expires_at ? `${uploadForm.expires_at}T23:59:59Z` : undefined,
        change_notes: uploadForm.change_notes.trim() || 'Initial ingestion',
        submit_for_approval: uploadForm.submit_for_approval,
      });

      setNotice({
        type: 'success',
        text: `Ingested ${res.document.doc_code} (${res.chunks.length} chunk(s)${
          res.document.prompt_injection_flagged ? ', injection patterns sanitized' : ''
        }).`,
      });
      setUploadForm(prev => ({
        ...prev,
        doc_code: '',
        title: '',
        summary: '',
        topic_key: '',
        original_filename: '',
        file_content_base64: '',
        content_text: '',
        tags_text: '',
      }));
      setActiveTab('repository');
      await loadOverview();
      setSelectedDetail({
        document: res.document,
        versions: res.versions || [],
        chunks: res.chunks || [],
        conflicts: res.conflicts || [],
      });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Document ingestion failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDetail || !newVerText.trim()) return;
    setBusyKey('add_ver');
    setNotice(null);
    try {
      const res = await hacosApi.createKnowledgeVersion(selectedDetail.document.id, {
        source_type: selectedDetail.document.source_type || 'markdown',
        content_text: newVerText.trim(),
        change_notes: newVerNotes.trim() || undefined,
      });
      setNotice({ type: 'success', text: `Created version v${res.document.current_version} for ${res.document.doc_code}.` });
      setNewVerText('');
      setNewVerNotes('');
      setSelectedDetail(prev =>
        prev
          ? {
              ...prev,
              document: res.document,
              versions: res.versions || [],
              chunks: res.chunks || [],
            }
          : null
      );
      await loadOverview();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to add document version.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSubmitForApproval = async (docId: string) => {
    setBusyKey(`submit:${docId}`);
    setNotice(null);
    try {
      const res = await hacosApi.submitKnowledgeDocument(docId);
      setNotice({ type: 'success', text: `Submitted ${res.document.doc_code} for dual-control approval.` });
      await loadOverview();
      if (selectedDetail?.document.id === docId) {
        await openDocumentDetail(docId);
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to submit document for approval.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handlePublishDecision = async (doc: HacosKnowledgeDocument, decision: 'publish' | 'reject') => {
    setBusyKey(`pub:${doc.id}`);
    setNotice(null);
    try {
      const res = await hacosApi.publishKnowledgeDocument(doc.id, {
        decision,
        acknowledge_sanitized: doc.prompt_injection_flagged ? ackSanitized : undefined,
      });
      setNotice({
        type: 'success',
        text: `${res.document.doc_code} marked as ${res.document.lifecycle_status}.`,
      });
      await loadOverview();
      if (selectedDetail?.document.id === doc.id) {
        await openDocumentDetail(doc.id);
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || `Failed to ${decision} document.` });
    } finally {
      setBusyKey(null);
    }
  };

  const handleArchiveDoc = async (docId: string) => {
    setBusyKey(`arch:${docId}`);
    setNotice(null);
    try {
      const res = await hacosApi.archiveKnowledgeDocument(docId);
      setNotice({ type: 'success', text: `Archived ${res.document.doc_code}.` });
      await loadOverview();
      if (selectedDetail?.document.id === docId) {
        await openDocumentDetail(docId);
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to archive document.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleScanFreshness = async () => {
    setBusyKey('scan_fresh');
    setNotice(null);
    try {
      const res = await hacosApi.scanKnowledgeFreshness();
      setNotice({
        type: 'success',
        text: `Freshness scan complete: ${res.marked_stale} expired doc(s) marked stale, ${res.conflicts_created} new conflict(s) flagged.`,
      });
      await loadOverview();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Freshness scan failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleResolveConflict = async (conflictId: string, status: 'resolved' | 'dismissed') => {
    setBusyKey(`conf:${conflictId}`);
    setNotice(null);
    try {
      await hacosApi.resolveKnowledgeConflict(conflictId, {
        status,
        resolution_notes: resolveNotes[conflictId] || `Marked ${status} by ${actor.full_name}`,
      });
      setNotice({ type: 'success', text: `Conflict marked ${status}.` });
      await loadOverview();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to resolve conflict.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRetrieve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ragQuery.trim()) return;
    setBusyKey('rag');
    setNotice(null);
    try {
      const res = await hacosApi.retrieveKnowledge({
        query: ragQuery.trim(),
        department_code: ragDept || undefined,
        top_k: Number(ragTopK) || 6,
      });
      setRagResult(res);
      await loadOverview();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Knowledge retrieval failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCaptureLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!learningForm.title.trim() || !learningForm.lesson_text.trim()) return;
    setBusyKey('capture_lesson');
    setNotice(null);
    try {
      const res = await hacosApi.captureLearningLesson({
        title: learningForm.title.trim(),
        lesson_text: learningForm.lesson_text.trim(),
        source_type: learningForm.source_type,
        department_code: learningForm.department_code,
        topic_key: learningForm.topic_key.trim() || undefined,
        classification: learningForm.classification,
        audience_scope: learningForm.audience_scope,
      });
      setLearningForm(prev => ({
        ...prev,
        title: '',
        lesson_text: '',
        topic_key: '',
      }));
      setNotice({
        type: 'success',
        text: res.lesson.conflict_warning
          ? `Captured ${res.lesson.lesson_code} for review. Warning: ${res.lesson.conflict_warning}`
          : `Captured lesson ${res.lesson.lesson_code} for dual-control governance review.`,
      });
      await loadOverview();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to capture company lesson.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDistillCandidates = async () => {
    setBusyKey('distill_lessons');
    setNotice(null);
    try {
      const res = await hacosApi.distillLearningCandidates({
        department_code: distillDept || undefined,
        limit: 4,
      });
      setNotice({
        type: 'success',
        text:
          res.distilled_count > 0
            ? `Distilled ${res.distilled_count} new lesson candidate(s) from ${res.candidate_pool_checked} operational records.`
            : `Checked ${res.candidate_pool_checked} operational records — no new uncaptured lessons found.`,
      });
      await loadOverview();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to distill operational learning candidates.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleReviewLesson = async (lesson: HacosLearningLesson, decision: 'approve' | 'reject') => {
    setBusyKey(`lrev:${lesson.id}`);
    setNotice(null);
    try {
      const res = await hacosApi.reviewLearningLesson(lesson.id, {
        decision,
        notes: (reviewNotes[lesson.id] || '').trim() || undefined,
        acknowledge_sanitized: lesson.prompt_injection_flagged ? Boolean(ackLessonSanitized[lesson.id]) : undefined,
      });
      setNotice({
        type: 'success',
        text:
          decision === 'approve'
            ? `Approved ${lesson.lesson_code} and published to Knowledge Base (${res.doc_code || 'indexed'}).`
            : `Rejected lesson ${lesson.lesson_code}.`,
      });
      await loadOverview();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || `Failed to ${decision} lesson.` });
    } finally {
      setBusyKey(null);
    }
  };

  const handleLessonFeedback = async (lessonId: string, verdict: 'helpful' | 'needs_revision') => {
    setBusyKey(`lfb:${lessonId}`);
    setNotice(null);
    try {
      await hacosApi.recordLearningFeedback(lessonId, verdict);
      await loadOverview();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to record lesson feedback.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleWithdrawLesson = async (lesson: HacosLearningLesson) => {
    setBusyKey(`lwdr:${lesson.id}`);
    setNotice(null);
    try {
      const res = await hacosApi.withdrawLearningLesson(lesson.id, {
        reason: (reviewNotes[lesson.id] || '').trim() || undefined,
      });
      setNotice({
        type: 'success',
        text: res.archived_document_id
          ? `Withdrew lesson ${lesson.lesson_code} and archived its published Knowledge Base document.`
          : `Withdrew lesson ${lesson.lesson_code}.`,
      });
      await loadOverview();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to withdraw lesson.' });
    } finally {
      setBusyKey(null);
    }
  };

  if (!canView) {
    return (
      <HacosAccessDeniedView
        title="Knowledge Repository Restricted"
        message="Your governance role does not include permission to inspect the HACOS Corporate Knowledge Repository."
      />
    );
  }

  if (loading && !data) {
    return <HacosLoadingState label="Loading Corporate Knowledge Repository, versions, and retrieval telemetry..." />;
  }

  if (error || !data) {
    return <HacosErrorState message={error || 'Knowledge repository unavailable.'} onRetry={loadOverview} />;
  }

  const stats = data.stats;
  const learningStats: HacosLearningStats = data.learning_stats || {
    total_lessons: lessons.length,
    pending_approval_count: lessons.filter(l => l.status === 'pending_approval').length,
    approved_published_count: lessons.filter(l => l.status === 'approved_published').length,
    rejected_count: lessons.filter(l => l.status === 'rejected').length,
    withdrawn_count: lessons.filter(l => l.status === 'withdrawn').length,
    helpful_total: lessons.reduce((acc, l) => acc + Number(l.helpful_count || 0), 0),
  };

  return (
    <div className="space-y-5">
      {/* KPI Overview Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
        {[
          { label: 'Documents', value: stats.total_documents, tone: 'text-slate-900 dark:text-white' },
          { label: 'Published', value: stats.published_count, tone: 'text-emerald-600 dark:text-emerald-400' },
          { label: 'Pending Review', value: stats.pending_approval_count, tone: 'text-amber-600 dark:text-amber-400' },
          { label: 'Stale / Expired', value: stats.stale_count, tone: 'text-amber-600 dark:text-amber-400' },
          { label: 'Injection Flags', value: stats.injection_flagged_count, tone: 'text-red-600 dark:text-red-400' },
          { label: 'Customer Portal', value: stats.customer_portal_count, tone: 'text-indigo-600 dark:text-indigo-400' },
          { label: 'Indexed Chunks', value: stats.total_chunks, tone: 'text-slate-900 dark:text-white' },
          { label: 'Open Conflicts', value: stats.open_conflicts, tone: 'text-red-600 dark:text-red-400' },
        ].map(kpi => (
          <div
            key={kpi.label}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3"
          >
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{kpi.label}</p>
            <p className={`text-lg font-bold mt-1 tabular-nums ${kpi.tone}`}>{kpi.value}</p>
          </div>
        ))}
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'repository' as const, label: `Repository (${docs.length})`, icon: BookOpen },
            { id: 'ingest' as const, label: `Upload & Ingestion (${data.ingestion_jobs.length})`, icon: FileUp },
            { id: 'provider_intake' as const, label: 'Provider API Intake', icon: Code2 },
            {
              id: 'governance' as const,
              label: `Governance & Conflicts (${stats.pending_approval_count + stats.open_conflicts})`,
              icon: ShieldCheck,
            },
            {
              id: 'learning' as const,
              label: `Continuous Learning (${learningStats.total_lessons})`,
              icon: Brain,
            },
            { id: 'sandbox' as const, label: 'Hybrid RAG Sandbox', icon: Sparkles },
          ].map(tab => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-xl font-semibold inline-flex items-center gap-2 transition whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={loadOverview}
          className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            notice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="p-1 rounded hover:bg-black/5">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: REPOSITORY & VERSIONS */}
      {activeTab === 'repository' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Corporate Knowledge Repository"
            description="Classification-isolated SOPs, policies, product manuals, and customer-approved articles with immutable version tracking."
            actions={
              canWrite ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('ingest')}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  <span>Ingest Document</span>
                </button>
              ) : undefined
            }
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={filterQ}
                    onChange={e => setFilterQ(e.target.value)}
                    placeholder="Search doc code, title, topic..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
                <select
                  value={filterStatus}
                  onChange={e => setFilterStatus(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                >
                  <option value="">All Lifecycle Statuses</option>
                  <option value="draft">Draft</option>
                  <option value="pending_approval">Pending Approval</option>
                  <option value="published">Published</option>
                  <option value="stale">Stale</option>
                  <option value="rejected">Rejected</option>
                  <option value="archived">Archived</option>
                </select>
                <select
                  value={filterDept}
                  onChange={e => setFilterDept(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                >
                  <option value="">All Departments</option>
                  {data.departments.map(d => (
                    <option key={d.dept_code} value={d.dept_code}>
                      {d.dept_code} — {d.name}
                    </option>
                  ))}
                </select>
                <select
                  value={filterClass}
                  onChange={e => setFilterClass(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                >
                  <option value="">All Classifications</option>
                  <option value="public">Public</option>
                  <option value="internal">Internal</option>
                  <option value="confidential">Confidential</option>
                  <option value="restricted">Restricted</option>
                </select>
              </div>

              {docs.length === 0 ? (
                <HacosEmptyState
                  title="No Knowledge Documents Match Filter"
                  description="Upload or ingest a corporate SOP, policy, or public help article to populate the repository."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                        <th className="py-2.5 pr-4">Document &amp; Code</th>
                        <th className="py-2.5 pr-4">Dept &amp; Classification</th>
                        <th className="py-2.5 pr-4">Version &amp; Safety</th>
                        <th className="py-2.5 pr-4">Lifecycle</th>
                        <th className="py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                      {docs.map(doc => (
                        <tr key={doc.id}>
                          <td className="py-3 pr-4">
                            <p className="font-bold text-slate-900 dark:text-white">{doc.title}</p>
                            <p className="text-[10px] font-mono text-slate-500">
                              {doc.doc_code} &bull; {doc.source_type}
                              {doc.topic_key ? ` • topic:${doc.topic_key}` : ''}
                            </p>
                          </td>
                          <td className="py-3 pr-4 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-400">
                                {doc.department_code}
                              </span>
                              <HacosStatusBadge label={doc.classification} tone={classTone(doc.classification)} />
                              <span className="text-[10px] font-mono text-slate-500">{doc.audience_scope}</span>
                            </div>
                            {doc.shared_departments.length > 0 && (
                              <p className="text-[10px] font-mono text-slate-500">
                                Shared: {doc.shared_departments.join(', ')}
                              </p>
                            )}
                          </td>
                          <td className="py-3 pr-4 font-mono text-[11px] space-y-1">
                            <div className="flex items-center gap-1.5 tabular-nums">
                              <span>v{doc.current_version}</span>
                              {doc.prompt_injection_flagged && (
                                <HacosStatusBadge label="Injection Sanitized" tone="red" />
                              )}
                              {doc.conflict_count > 0 && (
                                <HacosStatusBadge label={`${doc.conflict_count} conflict`} tone="amber" />
                              )}
                            </div>
                            {doc.expires_at && (
                              <p className="text-[10px] text-slate-500">
                                Expires {String(doc.expires_at).slice(0, 10)}
                              </p>
                            )}
                          </td>
                          <td className="py-3 pr-4">
                            <HacosStatusBadge label={doc.lifecycle_status} tone={statusTone(doc.lifecycle_status)} />
                            {doc.approved_by_name && (
                              <p className="text-[10px] text-slate-500 mt-0.5">By {doc.approved_by_name}</p>
                            )}
                          </td>
                          <td className="py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openDocumentDetail(doc.id)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                              >
                                <Eye className="w-3 h-3" />
                                <span>Inspect</span>
                              </button>
                              {canWrite && doc.lifecycle_status === 'draft' && (
                                <button
                                  type="button"
                                  disabled={busyKey === `submit:${doc.id}`}
                                  onClick={() => handleSubmitForApproval(doc.id)}
                                  className="px-2.5 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                >
                                  <Send className="w-3 h-3" />
                                  <span>Submit</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </HacosDataPanel>

          {/* Document Version & Chunk Inspector Panel */}
          {(detailLoading || selectedDetail) && (
            <HacosDataPanel
              title={
                selectedDetail
                  ? `Document Inspector: ${selectedDetail.document.title} (${selectedDetail.document.doc_code})`
                  : 'Loading Document Detail...'
              }
              description="Version checksums, sanitized retrieval chunks, and dual-control approval controls."
              actions={
                selectedDetail ? (
                  <button
                    type="button"
                    onClick={() => setSelectedDetail(null)}
                    className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                    aria-label="Close inspector"
                  >
                    <X className="w-4 h-4" />
                  </button>
                ) : undefined
              }
            >
              {detailLoading || !selectedDetail ? (
                <HacosLoadingState label="Loading versions and indexed chunks..." />
              ) : (
                <div className="space-y-5 text-xs">
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div>
                      <p className="text-[10px] font-mono uppercase text-slate-500">Author / Owner</p>
                      <p className="font-semibold text-slate-900 dark:text-white mt-0.5">
                        {selectedDetail.document.owner_name || selectedDetail.document.created_by_name || 'Console Author'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-mono uppercase text-slate-500">Scope &amp; Classification</p>
                      <p className="font-mono mt-0.5">
                        {selectedDetail.document.department_code} &bull; {selectedDetail.document.classification} &bull;{' '}
                        {selectedDetail.document.audience_scope}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-mono uppercase text-slate-500">SHA-256 Checksum</p>
                      <p className="font-mono text-[11px] truncate mt-0.5">{selectedDetail.document.source_checksum}</p>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {canPublish &&
                        ['draft', 'pending_approval', 'stale'].includes(selectedDetail.document.lifecycle_status) && (
                          <>
                            <button
                              type="button"
                              disabled={busyKey === `pub:${selectedDetail.document.id}`}
                              onClick={() => handlePublishDecision(selectedDetail.document, 'publish')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Approve &amp; Publish</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `pub:${selectedDetail.document.id}`}
                              onClick={() => handlePublishDecision(selectedDetail.document, 'reject')}
                              className="px-3 py-1.5 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 font-semibold whitespace-nowrap shrink-0"
                            >
                              Reject
                            </button>
                          </>
                        )}
                      {canManage && selectedDetail.document.lifecycle_status !== 'archived' && (
                        <button
                          type="button"
                          disabled={busyKey === `arch:${selectedDetail.document.id}`}
                          onClick={() => handleArchiveDoc(selectedDetail.document.id)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          <span>Archive</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {selectedDetail.document.prompt_injection_flagged && (
                    <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 space-y-2">
                      <div className="flex items-center gap-2 font-bold text-amber-900 dark:text-amber-200">
                        <ShieldAlert className="w-4 h-4 shrink-0" />
                        <span>Prompt-Injection Patterns Detected &amp; Redacted During Extraction</span>
                      </div>
                      <p className="text-amber-800 dark:text-amber-300">
                        Findings:{' '}
                        {selectedDetail.document.injection_findings
                          .map(f => `${f.pattern} ("${f.match}")`)
                          .join('; ')}
                      </p>
                      {canPublish && (
                        <label className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-100 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={ackSanitized}
                            onChange={e => setAckSanitized(e.target.checked)}
                            className="accent-amber-600 rounded"
                          />
                          <span>I have inspected the sanitized chunks below and confirm it is safe to publish.</span>
                        </label>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                        <GitBranch className="w-3.5 h-3.5" />
                        <span>Immutable Version History ({selectedDetail.versions.length})</span>
                      </p>
                      <div className="space-y-2 max-h-64 overflow-y-auto">
                        {selectedDetail.versions.map(v => (
                          <div
                            key={v.id}
                            className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-bold tabular-nums">
                                v{v.version_number} &bull; {v.chunk_count} chunks ({v.extracted_char_count} chars)
                              </span>
                              <HacosStatusBadge label={v.status} tone={statusTone(v.status)} />
                            </div>
                            <p className="text-slate-600 dark:text-slate-400">{v.change_notes || 'Revision'}</p>
                            <p className="text-[10px] font-mono text-slate-500">
                              By {v.created_by_name || 'Staff'} &bull; {v.created_at}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5" />
                        <span>Indexed Chunks for v{selectedDetail.document.current_version} ({selectedDetail.chunks.length})</span>
                      </p>
                      <div className="space-y-2 max-h-64 overflow-y-auto">
                        {selectedDetail.chunks.map(ch => (
                          <div
                            key={ch.id}
                            className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-500">
                              <span>
                                §{ch.chunk_index + 1} &bull; {ch.heading_path || 'Body'}
                              </span>
                              <span className="tabular-nums">{ch.token_count} tok</span>
                            </div>
                            <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                              {ch.content_text}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {canWrite && (
                    <form
                      onSubmit={handleAddVersion}
                      className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
                    >
                      <p className="font-bold text-slate-900 dark:text-white">
                        Draft New Immutable Version (v{selectedDetail.document.current_version + 1})
                      </p>
                      <input
                        type="text"
                        value={newVerNotes}
                        onChange={e => setNewVerNotes(e.target.value)}
                        placeholder="Change notes (e.g., Updated 2026 refund SLA)"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                      />
                      <textarea
                        rows={4}
                        required
                        value={newVerText}
                        onChange={e => setNewVerText(e.target.value)}
                        placeholder="Paste updated SOP or article markdown text..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 font-mono"
                      />
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={busyKey === 'add_ver'}
                          className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          {busyKey === 'add_ver' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          <span>Index New Version</span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </HacosDataPanel>
          )}
        </div>
      )}

      {/* TAB 2: UPLOAD & INGESTION */}
      {activeTab === 'ingest' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {canWrite && (
            <HacosDataPanel
              title="Upload or Paste Knowledge Document"
              description="Supports TXT, MD, CSV, JSON, HTML, PDF, and DOCX (5 MiB max). Content is automatically scanned for prompt injections before chunking."
            >
              <form onSubmit={handleCreateDocument} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold mb-1">Title</label>
                  <input
                    type="text"
                    required
                    value={uploadForm.title}
                    onChange={e => setUploadForm(prev => ({ ...prev, title: e.target.value }))}
                    placeholder="e.g., Wallet Funding & Refund SLA"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-semibold mb-1">Doc Code (optional)</label>
                    <input
                      type="text"
                      value={uploadForm.doc_code}
                      onChange={e => setUploadForm(prev => ({ ...prev, doc_code: e.target.value.toUpperCase() }))}
                      placeholder="KB-OPS-001"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Topic Key (conflict check)</label>
                    <input
                      type="text"
                      value={uploadForm.topic_key}
                      onChange={e => setUploadForm(prev => ({ ...prev, topic_key: e.target.value }))}
                      placeholder="refund_policy"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-semibold mb-1">Department</label>
                    <select
                      value={uploadForm.department_code}
                      onChange={e => setUploadForm(prev => ({ ...prev, department_code: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                    >
                      {data.departments.map(d => (
                        <option key={d.dept_code} value={d.dept_code}>
                          {d.dept_code} — {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Audience Scope</label>
                    <select
                      value={uploadForm.audience_scope}
                      onChange={e =>
                        setUploadForm(prev => ({
                          ...prev,
                          audience_scope: e.target.value,
                          classification: e.target.value === 'customer_approved' ? 'public' : prev.classification,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                    >
                      <option value="internal_staff">internal_staff</option>
                      <option value="customer_approved">customer_approved (requires public)</option>
                      <option value="executive_only">executive_only</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-semibold mb-1">Classification</label>
                    <select
                      value={uploadForm.audience_scope === 'customer_approved' ? 'public' : uploadForm.classification}
                      disabled={uploadForm.audience_scope === 'customer_approved'}
                      onChange={e => setUploadForm(prev => ({ ...prev, classification: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 disabled:opacity-60"
                    >
                      <option value="public">public</option>
                      <option value="internal">internal</option>
                      <option value="confidential">confidential</option>
                      <option value="restricted">restricted</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Expires At (optional)</label>
                    <input
                      type="date"
                      value={uploadForm.expires_at}
                      onChange={e => setUploadForm(prev => ({ ...prev, expires_at: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Upload File (optional if pasting text below)</label>
                  <input
                    type="file"
                    accept=".txt,.md,.markdown,.csv,.json,.html,.htm,.pdf,.docx"
                    onChange={handleFileChange}
                    className="w-full text-[11px] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-200 dark:file:bg-slate-800 file:font-semibold"
                  />
                  {uploadForm.original_filename && (
                    <p className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                      Attached: {uploadForm.original_filename} ({uploadForm.source_type})
                    </p>
                  )}
                </div>
                <div>
                  <label className="block font-semibold mb-1">Markdown / Text Content</label>
                  <textarea
                    rows={5}
                    value={uploadForm.content_text}
                    onChange={e => setUploadForm(prev => ({ ...prev, content_text: e.target.value }))}
                    placeholder="# Policy Heading&#10;Write or paste markdown/SOP rules..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-semibold mb-1">Shared Depts (CSV)</label>
                    <input
                      type="text"
                      value={uploadForm.shared_departments_text}
                      onChange={e => setUploadForm(prev => ({ ...prev, shared_departments_text: e.target.value }))}
                      placeholder="OPS, CS"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Tags (CSV)</label>
                    <input
                      type="text"
                      value={uploadForm.tags_text}
                      onChange={e => setUploadForm(prev => ({ ...prev, tags_text: e.target.value }))}
                      placeholder="wallet, sla"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 cursor-pointer font-semibold">
                  <input
                    type="checkbox"
                    checked={uploadForm.submit_for_approval}
                    onChange={e => setUploadForm(prev => ({ ...prev, submit_for_approval: e.target.checked }))}
                    className="accent-indigo-600 rounded"
                  />
                  <span>Submit immediately to Dual-Control Approval Queue</span>
                </label>
                <button
                  type="submit"
                  disabled={busyKey === 'create_doc'}
                  className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {busyKey === 'create_doc' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Extract, Sanitize &amp; Index Document</span>
                </button>
              </form>
            </HacosDataPanel>
          )}

          <div className={canWrite ? 'lg:col-span-2' : 'lg:col-span-3'}>
            <HacosDataPanel
              title="Ingestion & Extraction Pipeline Log"
              description="Tracks validation, character extraction, chunk indexing, and prompt-injection scanner results."
            >
              {data.ingestion_jobs.length === 0 ? (
                <HacosEmptyState
                  title="No Ingestion Jobs Yet"
                  description="Upload a document or paste SOP content to see extraction telemetry."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                        <th className="py-2 pr-3">Document</th>
                        <th className="py-2 pr-3">Ver</th>
                        <th className="py-2 pr-3">Extraction</th>
                        <th className="py-2 pr-3 tabular-nums">Chars / Chunks</th>
                        <th className="py-2 pr-3">Security Scan</th>
                        <th className="py-2 text-right tabular-nums">Latency</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                      {data.ingestion_jobs.map(job => (
                        <tr key={job.id}>
                          <td className="py-2.5 pr-3">
                            <p className="font-semibold text-slate-900 dark:text-white">{job.title || job.doc_code}</p>
                            <p className="text-[10px] font-mono text-slate-500">{job.doc_code}</p>
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums">v{job.version_number}</td>
                          <td className="py-2.5 pr-3">
                            <HacosStatusBadge label={job.extraction_status} tone={statusTone(job.extraction_status)} />
                            {job.error_message && (
                              <p className="text-[10px] text-red-600 dark:text-red-400 mt-0.5">{job.error_message}</p>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px] tabular-nums">
                            {job.extracted_chars.toLocaleString()} / {job.chunks_created}
                          </td>
                          <td className="py-2.5 pr-3">
                            <HacosStatusBadge
                              label={job.injection_flagged ? 'Injection Sanitized' : 'Clean'}
                              tone={job.injection_flagged ? 'amber' : 'emerald'}
                            />
                          </td>
                          <td className="py-2.5 text-right font-mono text-[11px] tabular-nums">{job.duration_ms}ms</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </HacosDataPanel>
          </div>
        </div>
      )}

      {/* TAB 3: GOVERNANCE, FRESHNESS & CONFLICTS */}
      {activeTab === 'governance' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Dual-Control Approval Queue"
            description="Peer or CEO sign-off is required before drafts go live; authors cannot self-publish unless acting as Primary CEO."
            actions={
              canManage ? (
                <button
                  type="button"
                  disabled={busyKey === 'scan_fresh'}
                  onClick={handleScanFreshness}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {busyKey === 'scan_fresh' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  <span>Run Freshness &amp; Conflict Scan</span>
                </button>
              ) : undefined
            }
          >
            {docs.filter(d => d.lifecycle_status === 'pending_approval' || d.lifecycle_status === 'stale').length === 0 ? (
              <HacosEmptyState
                title="Approval &amp; Freshness Queue Clear"
                description="No documents are currently pending publication review or marked stale."
              />
            ) : (
              <div className="space-y-2.5 text-xs">
                {docs
                  .filter(d => d.lifecycle_status === 'pending_approval' || d.lifecycle_status === 'stale')
                  .map(doc => (
                    <div
                      key={doc.id}
                      className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900 dark:text-white">{doc.title}</span>
                          <HacosStatusBadge label={doc.lifecycle_status} tone={statusTone(doc.lifecycle_status)} />
                          <HacosStatusBadge label={doc.classification} tone={classTone(doc.classification)} />
                          {doc.prompt_injection_flagged && (
                            <HacosStatusBadge label="Needs Sanitized Review" tone="red" />
                          )}
                        </div>
                        <p className="text-[11px] font-mono text-slate-500">
                          {doc.doc_code} v{doc.current_version} &bull; {doc.department_code} &bull; Author:{' '}
                          {doc.owner_name || 'Staff'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('repository');
                            openDocumentDetail(doc.id);
                          }}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Inspect Chunks</span>
                        </button>
                        {canPublish && !doc.prompt_injection_flagged && (
                          <button
                            type="button"
                            disabled={busyKey === `pub:${doc.id}`}
                            onClick={() => handlePublishDecision(doc, 'publish')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Publish</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </HacosDataPanel>

          <HacosDataPanel
            title={`Overlapping & Conflicting Guidance (${data.conflicts.length})`}
            description="Detects published documents sharing identical topic_key values or overlapping titles so conflicting SOPs are reconciled cleanly."
          >
            {data.conflicts.length === 0 ? (
              <HacosEmptyState
                title="No Policy Conflicts Flagged"
                description="All active published documents are distinct and conflict-free."
              />
            ) : (
              <div className="space-y-3 text-xs">
                {data.conflicts.map(c => (
                  <div
                    key={c.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                        <span className="font-mono font-bold text-slate-900 dark:text-white">
                          {c.doc_code} ↔ {c.conflicting_doc_code}
                        </span>
                        <HacosStatusBadge label={c.conflict_type} tone="amber" />
                        <HacosStatusBadge label={c.status} tone={statusTone(c.status)} />
                      </div>
                      <span className="text-[10px] font-mono text-slate-500">{c.created_at}</span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">{c.summary}</p>
                    {c.status === 'open' && canManage ? (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={resolveNotes[c.id] || ''}
                          onChange={e => setResolveNotes(prev => ({ ...prev, [c.id]: e.target.value }))}
                          placeholder="Resolution rationale (e.g., Superseded older guide)..."
                          className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyKey === `conf:${c.id}`}
                            onClick={() => handleResolveConflict(c.id, 'resolved')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold whitespace-nowrap shrink-0"
                          >
                            Mark Resolved
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `conf:${c.id}`}
                            onClick={() => handleResolveConflict(c.id, 'dismissed')}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold whitespace-nowrap shrink-0"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    ) : (
                      c.resolution_notes && (
                        <p className="text-[11px] font-mono text-slate-500">Resolution: {c.resolution_notes}</p>
                      )
                    )}
                  </div>
                ))}
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {/* TAB 4: CONTINUOUS COMPANY LEARNING */}
      {activeTab === 'learning' && (
        <div className="space-y-5">
          {/* Summary metrics bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Total Lessons Captured</p>
              <p className="text-lg font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {learningStats.total_lessons}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Awaiting Approval</p>
              <p className="text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
                {learningStats.pending_approval_count}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Approved &amp; Active in AI Prompts</p>
              <p className="text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                {learningStats.approved_published_count}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Helpful Operator Feedback</p>
              <p className="text-lg font-bold tabular-nums text-indigo-600 dark:text-indigo-400 mt-0.5">
                {learningStats.helpful_total}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {canWrite && (
              <div className="space-y-5">
                <HacosDataPanel
                  title="Distill from AI Runs & Incidents"
                  description="Extracts reusable operational lessons from completed AI deliverables and resolved executive alerts into the governance review queue."
                >
                  <div className="space-y-3 text-xs">
                    <div>
                      <label className="block font-semibold mb-1">Filter Source Department</label>
                      <select
                        value={distillDept}
                        onChange={e => setDistillDept(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                      >
                        <option value="">All Departments</option>
                        {data.departments.map(d => (
                          <option key={d.dept_code} value={d.dept_code}>
                            {d.dept_code} — {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      disabled={busyKey === 'distill_lessons'}
                      onClick={handleDistillCandidates}
                      className="w-full px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 hover:opacity-90 disabled:opacity-50"
                    >
                      {busyKey === 'distill_lessons' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Wand2 className="w-3.5 h-3.5" />
                      )}
                      <span>Distill Operational Candidates</span>
                    </button>
                  </div>
                </HacosDataPanel>

                <HacosDataPanel
                  title="Capture New Company Lesson"
                  description="Record an explicit SOP rule or workflow insight. Emails, phone numbers, and secrets are automatically redacted before storage."
                >
                  <form onSubmit={handleCaptureLesson} className="space-y-3 text-xs">
                    <div>
                      <label className="block font-semibold mb-1">Lesson Title</label>
                      <input
                        type="text"
                        required
                        value={learningForm.title}
                        onChange={e => setLearningForm(prev => ({ ...prev, title: e.target.value }))}
                        placeholder="e.g., Always verify provider status before refunding stuck NIN jobs"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block font-semibold mb-1">Department</label>
                        <select
                          value={learningForm.department_code}
                          onChange={e => setLearningForm(prev => ({ ...prev, department_code: e.target.value }))}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                        >
                          {data.departments.map(d => (
                            <option key={d.dept_code} value={d.dept_code}>
                              {d.dept_code}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Source</label>
                        <select
                          value={learningForm.source_type}
                          onChange={e => setLearningForm(prev => ({ ...prev, source_type: e.target.value }))}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                        >
                          <option value="manual_lesson">Manual SOP Lesson</option>
                          <option value="cos_conversation">Chief of Staff Insight</option>
                          <option value="incident_resolution">Incident Resolution</option>
                          <option value="customer_support">Customer Support Pattern</option>
                          <option value="ai_task_run">AI Employee Deliverable</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block font-semibold mb-1">Classification</label>
                        <select
                          value={learningForm.classification}
                          onChange={e => setLearningForm(prev => ({ ...prev, classification: e.target.value }))}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                        >
                          <option value="internal">Internal</option>
                          <option value="public">Public</option>
                          <option value="confidential">Confidential</option>
                          <option value="restricted">Restricted</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Audience</label>
                        <select
                          value={learningForm.audience_scope}
                          onChange={e => setLearningForm(prev => ({ ...prev, audience_scope: e.target.value }))}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                        >
                          <option value="internal_staff">Internal Staff</option>
                          <option value="executive_only">Executive Only</option>
                          <option value="customer_approved">Customer Approved</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Topic Key (optional)</label>
                      <input
                        type="text"
                        value={learningForm.topic_key}
                        onChange={e => setLearningForm(prev => ({ ...prev, topic_key: e.target.value }))}
                        placeholder="e.g., nin_refund_protocol"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Verified Operational Rule</label>
                      <textarea
                        rows={4}
                        required
                        value={learningForm.lesson_text}
                        onChange={e => setLearningForm(prev => ({ ...prev, lesson_text: e.target.value }))}
                        placeholder="Describe the verified procedure or operational lesson for HACOS Chief of Staff & AI Employees..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busyKey === 'capture_lesson'}
                      className="w-full px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      {busyKey === 'capture_lesson' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Brain className="w-3.5 h-3.5" />
                      )}
                      <span>Capture for Approval</span>
                    </button>
                  </form>
                </HacosDataPanel>
              </div>
            )}

            <div className={canWrite ? 'lg:col-span-2' : 'lg:col-span-3'}>
              <HacosDataPanel
                title={`Continuous Learning Governance Queue (${lessons.length})`}
                description="Approved lessons automatically publish to the Knowledge Base and feed into Chief of Staff and AI Employee prompts."
              >
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <select
                      value={lessonFilterStatus}
                      onChange={e => setLessonFilterStatus(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                    >
                      <option value="">All Governance Statuses</option>
                      <option value="pending_approval">Pending Approval</option>
                      <option value="approved_published">Approved &amp; Published</option>
                      <option value="rejected">Rejected</option>
                      <option value="withdrawn">Withdrawn</option>
                    </select>
                    <select
                      value={lessonFilterDept}
                      onChange={e => setLessonFilterDept(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                    >
                      <option value="">All Departments</option>
                      {data.departments.map(d => (
                        <option key={d.dept_code} value={d.dept_code}>
                          {d.dept_code} — {d.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {lessons.length === 0 ? (
                    <HacosEmptyState
                      title="No Company Learning Lessons Found"
                      description="Capture a manual SOP rule or run operational distillation from AI runs and resolved incidents."
                    />
                  ) : (
                    <div className="space-y-3 text-xs">
                      {lessons.map(lesson => {
                        const tone: HacosBadgeTone =
                          lesson.status === 'approved_published'
                            ? 'emerald'
                            : lesson.status === 'pending_approval'
                            ? 'amber'
                            : lesson.status === 'withdrawn'
                            ? 'slate'
                            : 'red';
                        const isBlockedBySelf =
                          !actor.is_ceo &&
                          Boolean(lesson.created_by_user_id) &&
                          lesson.created_by_user_id === actor.user_id;
                        return (
                          <div
                            key={lesson.id}
                            className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-2.5"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-bold text-slate-900 dark:text-white">{lesson.title}</span>
                                  <HacosStatusBadge
                                    label={
                                      lesson.status === 'approved_published'
                                        ? 'Approved & Active'
                                        : lesson.status === 'pending_approval'
                                        ? 'Pending Approval'
                                        : lesson.status === 'withdrawn'
                                        ? 'Withdrawn'
                                        : 'Rejected'
                                    }
                                    tone={tone}
                                  />
                                  {lesson.prompt_injection_flagged && (
                                    <HacosStatusBadge label="Sanitized Injection" tone="red" />
                                  )}
                                  {lesson.pii_redacted && (
                                    <HacosStatusBadge label="PII Redacted" tone="amber" />
                                  )}
                                </div>
                                <p className="text-[11px] font-mono text-slate-500">
                                  {lesson.lesson_code} · {lesson.department_code} · {lesson.source_type} ·{' '}
                                  {lesson.classification} · {lesson.distillation_mode}
                                  {lesson.topic_key ? ` · topic:${lesson.topic_key}` : ''}
                                </p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={busyKey === `lfb:${lesson.id}`}
                                  onClick={() => handleLessonFeedback(lesson.id, 'helpful')}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 font-semibold inline-flex items-center gap-1 tabular-nums whitespace-nowrap shrink-0"
                                >
                                  <ThumbsUp className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                  <span>{lesson.helpful_count}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `lfb:${lesson.id}`}
                                  onClick={() => handleLessonFeedback(lesson.id, 'needs_revision')}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-amber-950/30 font-semibold inline-flex items-center gap-1 tabular-nums whitespace-nowrap shrink-0"
                                >
                                  <ThumbsDown className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                                  <span>{lesson.needs_revision_count}</span>
                                </button>
                              </div>
                            </div>

                            <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                              {lesson.lesson_text}
                            </p>

                            {lesson.conflict_warning && (
                              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{lesson.conflict_warning}</span>
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                              <span>
                                Captured by {lesson.created_by_name || 'Operator'} ·{' '}
                                {String(lesson.created_at).slice(0, 16).replace('T', ' ')}
                                {lesson.reviewed_by_name ? ` · Reviewed by ${lesson.reviewed_by_name}` : ''}
                              </span>
                              {lesson.published_document_id && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveTab('repository');
                                    openDocumentDetail(lesson.published_document_id as string);
                                  }}
                                  className="text-indigo-600 dark:text-indigo-400 hover:underline font-sans font-semibold inline-flex items-center gap-1"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>Inspect Published KB Doc</span>
                                </button>
                              )}
                            </div>

                            {lesson.review_note && (
                              <p className="text-[11px] text-slate-600 dark:text-slate-400 italic">
                                Review note: {lesson.review_note}
                              </p>
                            )}

                            {lesson.status === 'pending_approval' && canPublish && (
                              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                                {lesson.prompt_injection_flagged && (
                                  <label className="flex items-center gap-2 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(ackLessonSanitized[lesson.id])}
                                      onChange={e =>
                                        setAckLessonSanitized(prev => ({ ...prev, [lesson.id]: e.target.checked }))
                                      }
                                      className="accent-amber-600 rounded"
                                    />
                                    <span>Confirm sanitized lesson text is safe to publish into RAG &amp; AI prompts.</span>
                                  </label>
                                )}
                                {isBlockedBySelf ? (
                                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                    Dual-control hold: requires CEO or peer publisher review.
                                  </p>
                                ) : (
                                  <div className="flex flex-col sm:flex-row gap-2">
                                    <input
                                      type="text"
                                      value={reviewNotes[lesson.id] || ''}
                                      onChange={e =>
                                        setReviewNotes(prev => ({ ...prev, [lesson.id]: e.target.value }))
                                      }
                                      placeholder="Optional reviewer note..."
                                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                                    />
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={
                                          busyKey === `lrev:${lesson.id}` ||
                                          (lesson.prompt_injection_flagged && !ackLessonSanitized[lesson.id])
                                        }
                                        onClick={() => handleReviewLesson(lesson, 'approve')}
                                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                                      >
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        <span>Approve &amp; Publish to KB</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busyKey === `lrev:${lesson.id}`}
                                        onClick={() => handleReviewLesson(lesson, 'reject')}
                                        className="px-3 py-1.5 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 font-semibold whitespace-nowrap shrink-0"
                                      >
                                        Reject
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            {(lesson.status === 'approved_published' || lesson.status === 'pending_approval') && canPublish && (
                              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <input
                                  type="text"
                                  value={reviewNotes[lesson.id] || ''}
                                  onChange={e =>
                                    setReviewNotes(prev => ({ ...prev, [lesson.id]: e.target.value }))
                                  }
                                  placeholder="Optional withdrawal reason..."
                                  className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                                />
                                <button
                                  type="button"
                                  disabled={busyKey === `lwdr:${lesson.id}`}
                                  onClick={() => handleWithdrawLesson(lesson)}
                                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                                >
                                  <Archive className="w-3.5 h-3.5" />
                                  <span>{lesson.status === 'approved_published' ? 'Withdraw & Archive KB Doc' : 'Withdraw Lesson'}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </HacosDataPanel>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: HYBRID RETRIEVAL SANDBOX */}
      {activeTab === 'sandbox' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Deterministic Query Intent Router & Hybrid RAG Retrieval"
            description="Routes transactional SQL/telemetry questions away from unstructured text, enforces pre-retrieval RBAC & classification filtering, and wraps chunks inside untrusted-data citations."
          >
            <form onSubmit={handleRetrieve} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs items-end">
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Query</label>
                <input
                  type="text"
                  required
                  value={ragQuery}
                  onChange={e => setRagQuery(e.target.value)}
                  placeholder="e.g., How are NIN refunds processed? or What is my wallet balance?"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Department Scope (optional)</label>
                <select
                  value={ragDept}
                  onChange={e => setRagDept(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                >
                  <option value="">All Permitted Departments</option>
                  {data.departments.map(d => (
                    <option key={d.dept_code} value={d.dept_code}>
                      {d.dept_code} — {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={ragTopK}
                  onChange={e => setRagTopK(Number(e.target.value))}
                  aria-label="Top K results"
                  className="w-20 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 tabular-nums"
                />
                <button
                  type="submit"
                  disabled={busyKey === 'rag'}
                  className="flex-1 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {busyKey === 'rag' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  <span>Retrieve</span>
                </button>
              </div>
            </form>

            {ragResult && (
              <div className="mt-4 space-y-3 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <HacosStatusBadge
                      label={`route: ${ragResult.routing_class}`}
                      tone={statusTone(ragResult.routing_class)}
                    />
                    <span className="text-slate-700 dark:text-slate-300">{ragResult.routing_notice}</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {ragResult.results.length} hit(s) &bull; {ragResult.latency_ms}ms
                  </span>
                </div>

                {ragResult.results.length === 0 ? (
                  <HacosEmptyState
                    title="No Eligible Published Chunks Matched"
                    description="Only published, non-expired documents permitted for your RBAC role and classification are indexed for retrieval."
                  />
                ) : (
                  <div className="space-y-2.5">
                    {ragResult.results.map(item => {
                      const fenceOpen = expandedFenceId === item.chunk_id;
                      return (
                        <div
                          key={item.chunk_id}
                          className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <FileText className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                              <span className="font-bold text-slate-900 dark:text-white">{item.title}</span>
                              <span className="font-mono text-[11px] text-indigo-700 dark:text-indigo-400">
                                {item.citation}
                              </span>
                              <HacosStatusBadge label={item.classification} tone={classTone(item.classification)} />
                            </div>
                            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                              hybrid {item.hybrid_score} (ft {item.fulltext_score} / sem {item.semantic_score})
                            </span>
                          </div>
                          <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{item.excerpt}</p>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => setExpandedFenceId(fenceOpen ? null : item.chunk_id)}
                              className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                            >
                              {fenceOpen ? 'Hide Untrusted Context Fence' : 'Inspect Untrusted Context Fence'}
                            </button>
                          </div>
                          {fenceOpen && (
                            <pre className="p-3 rounded-xl bg-slate-950 text-emerald-300 font-mono text-[10px] overflow-x-auto whitespace-pre-wrap">
                              {item.fenced_context}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </HacosDataPanel>

          <HacosDataPanel
            title={`Retrieval & Routing Audit Log (${data.retrieval_logs.length})`}
            description="Every query intent decision, cited document IDs, and sanitized chunk tally recorded for compliance."
          >
            {data.retrieval_logs.length === 0 ? (
              <HacosEmptyState
                title="No Retrieval Telemetry Yet"
                description="Run a query above to inspect live intent routing and citation logs."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-3">Query</th>
                      <th className="py-2 pr-3">Route Class</th>
                      <th className="py-2 pr-3">Actor &amp; Dept</th>
                      <th className="py-2 pr-3 tabular-nums">Hits / Blocked</th>
                      <th className="py-2 text-right tabular-nums">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {data.retrieval_logs.map(lg => (
                      <tr key={lg.id}>
                        <td className="py-2.5 pr-3 max-w-md truncate font-medium text-slate-900 dark:text-white">
                          {lg.query_text}
                        </td>
                        <td className="py-2.5 pr-3">
                          <HacosStatusBadge label={lg.routing_class} tone={statusTone(lg.routing_class)} />
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-500">
                          {lg.actor_name || lg.actor_type} &bull; {lg.department_code || 'ALL'}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] tabular-nums">
                          {lg.result_count} hits &bull; {lg.injection_blocked_count} sanitized
                        </td>
                        <td className="py-2.5 text-right font-mono text-[11px] tabular-nums">{lg.latency_ms}ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {/* TAB 6: PROVIDER & API DOCUMENTATION INTAKE */}
      {activeTab === 'provider_intake' && (
        <HacosProviderDocIntakePanel
          isCeo={Boolean(actor.is_ceo)}
          canManageProviders={Boolean(hasHacosPermission(actor, 'hacos.providers.manage') || actor.is_ceo)}
          canManageKnowledge={canManage}
          onNotice={setNotice}
          onKbUpdated={loadOverview}
        />
      )}
    </div>
  );
}

export default HacosKnowledgeRepositoryPage;
