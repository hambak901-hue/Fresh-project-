/**
 * @file src/components/private-ai/StudioDevWorkspaceView.tsx
 * Controlled read-only / proposal-only HAMBAK development workspace:
 * Project Explorer, Code Editor + Unified Diff Proposal, File Analysis,
 * Database Assistant (read-only schema), API Development index, Debugging Centre,
 * and Terminal & Testing safe boundary panel.
 */

import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Database,
  FileCode2,
  Folder,
  GitPullRequest,
  Lock,
  Sparkles,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import { privateAiStudioApi } from '../../lib/privateAiStudioApi';
import type { StudioFileEntry, StudioToolRun, StudioViewSection } from './types';

interface StudioDevWorkspaceViewProps {
  section: Extract<
    StudioViewSection,
    'explorer' | 'editor' | 'file_analysis' | 'database' | 'api_dev' | 'debugging' | 'terminal'
  >;
  onRefreshCounts: () => Promise<void>;
}

const API_SURFACE = [
  ['GET', '/api/admin/ai/overview', 'Hosting limits, settings, models, nodes'],
  ['POST', '/api/admin/ai/uploads/init', 'Start chunked resumable model upload'],
  ['PUT', '/api/admin/ai/uploads/:id/chunks/:n', 'Upload single binary chunk'],
  ['POST', '/api/admin/ai/uploads/:id/complete', 'Assemble & verify SHA-256'],
  ['GET', '/api/admin/ai/models', 'List private registry models'],
  ['POST', '/api/admin/ai/models/:id/validate', 'Compute conservative RAM/VRAM compatibility'],
  ['DELETE', '/api/admin/ai/models/:id', 'Remove model file & record (audit-logged)'],
  ['POST', '/api/admin/ai/runtime/nodes/register', 'Register runtime node & issue one-time token'],
  ['POST', '/api/admin/ai/runtime/nodes/:id/revoke', 'Revoke node credential immediately'],
  ['GET', '/api/admin/ai/runtime/health', 'Live runtime status & mode'],
  ['POST', '/api/admin/ai/chat', 'Route prompt via provider-neutral gateway'],
  ['GET', '/api/admin/ai/tools/files', 'Allowlisted read-only file explorer'],
  ['POST', '/api/admin/ai/tools/read_file/propose', 'Read allowlisted file (blocks secrets)'],
  ['POST', '/api/admin/ai/tools/propose_patch/propose', 'Create unified diff awaiting approval'],
  ['POST', '/api/admin/ai/tools/inspect_db_schema/propose', 'Read-only AI Studio table metadata'],
  ['POST', '/api/admin/ai/tool-runs/:id/approve', 'Approve or reject proposed diff'],
  ['GET', '/api/admin/ai/knowledge/sources', 'List RAG knowledge sources'],
  ['POST', '/api/admin/ai/knowledge/reindex', 'Incrementally re-hash approved sources'],
  ['GET', '/api/admin/ai/audit-logs', 'Superadmin audit trail'],
  ['PUT', '/api/admin/ai/settings', 'Update Private Local Models Only & quotas'],
];

export const StudioDevWorkspaceView: React.FC<StudioDevWorkspaceViewProps> = ({
  section,
  onRefreshCounts,
}) => {
  const [dir, setDir] = useState('');
  const [entries, setEntries] = useState<StudioFileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState('');
  const [editedContent, setEditedContent] = useState('');
  const [diffOutput, setDiffOutput] = useState<string | null>(null);
  const [toolRuns, setToolRuns] = useState<StudioToolRun[]>([]);
  const [schemaTables, setSchemaTables] = useState<Array<{ table: string; columns: string[] }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [extractedMeta, setExtractedMeta] = useState<{ filename: string; words: number; chunks: number; method: string } | null>(null);

  const loadDir = async (target: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await privateAiStudioApi.listFiles(target);
      setDir(res.dir);
      setEntries(res.entries);
    } catch (err: any) {
      setError(err?.message || 'Failed to list directory.');
    } finally {
      setLoading(false);
    }
  };

  const openFile = async (filePath: string) => {
    setLoading(true);
    setError(null);
    setDiffOutput(null);
    try {
      const res = await privateAiStudioApi.readFile(filePath);
      setSelectedPath(res.file.path);
      setFileContent(res.file.content);
      setEditedContent(res.file.content);
    } catch (err: any) {
      setError(err?.message || 'Unable to read file.');
    } finally {
      setLoading(false);
    }
  };

  const loadToolRuns = async () => {
    try {
      const res = await privateAiStudioApi.listToolRuns();
      setToolRuns(res.tool_runs);
    } catch {
      // ignore transient
    }
  };

  useEffect(() => {
    setError(null);
    setNotice(null);
    if (section === 'explorer' || section === 'editor' || section === 'file_analysis') {
      loadDir(dir);
      loadToolRuns();
    } else if (section === 'database') {
      privateAiStudioApi
        .inspectDbSchema()
        .then((res) => setSchemaTables(res.tables))
        .catch((err) => setError(err?.message || 'Schema inspection unavailable.'));
    } else if (section === 'debugging') {
      loadToolRuns();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  const handleProposeDiff = async () => {
    if (!selectedPath) return;
    setError(null);
    setNotice(null);
    try {
      const res = await privateAiStudioApi.proposePatch(selectedPath, editedContent);
      setDiffOutput(res.diff);
      setNotice('Unified diff created and queued for superadmin approval. Live file was NOT modified.');
      await loadToolRuns();
      await onRefreshCounts();
    } catch (err: any) {
      setError(err?.message || 'Failed to propose patch.');
    }
  };

  const handleStageEdit = async () => {
    if (!selectedPath) return;
    setError(null);
    setNotice(null);
    try {
      const res = await privateAiStudioApi.stageWorkspaceFile(selectedPath, editedContent);
      setNotice(`Staged '${res.staged.path}' (${res.staged.size_bytes} B) in isolated workspace. Live file untouched.`);
    } catch (err: any) {
      setError(err?.message || 'Failed to stage file.');
    }
  };

  const handleDecide = async (id: string, decision: 'approved' | 'rejected') => {
    setError(null);
    try {
      await privateAiStudioApi.decideToolRun(id, decision);
      setNotice(`Proposal marked ${decision}.`);
      await loadToolRuns();
      await onRefreshCounts();
    } catch (err: any) {
      setError(err?.message || 'Failed to record decision.');
    }
  };

  const goUp = () => {
    if (!dir) return;
    const parts = dir.split('/');
    parts.pop();
    loadDir(parts.join('/'));
  };

  const handleExtractUpload = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await privateAiStudioApi.extractFileForAnalysis(file);
      setSelectedPath(res.filename);
      setFileContent(res.text_excerpt);
      setEditedContent(res.text_excerpt);
      setExtractedMeta({
        filename: res.filename,
        words: res.word_count,
        chunks: res.chunk_count,
        method: res.extraction_method,
      });
      setNotice(`Extracted ${res.word_count} words into ${res.chunk_count} searchable chunks (${res.extraction_method}).`);
    } catch (err: any) {
      setError(err?.message || 'Unable to extract document text.');
    } finally {
      setLoading(false);
    }
  };

  const handleAskWorkspaceAi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiPrompt.trim() || aiBusy) return;
    setAiBusy(true);
    setError(null);
    setAiAnswer(null);
    const modMap: Record<StudioDevWorkspaceViewProps['section'], 'coding' | 'file_analysis' | 'database' | 'api_dev' | 'debugging' | 'terminal'> = {
      explorer: 'coding',
      editor: 'coding',
      file_analysis: 'file_analysis',
      database: 'database',
      api_dev: 'api_dev',
      debugging: 'debugging',
      terminal: 'terminal',
    };
    const ctx =
      section === 'database'
        ? schemaTables.slice(0, 35).map((t) => `${t.table}(${t.columns.join(', ')})`).join('\n')
        : fileContent.slice(0, 8000);
    try {
      const res = await privateAiStudioApi.askWorkspace({
        module: modMap[section],
        prompt: aiPrompt.trim(),
        context: ctx,
      });
      if (!res.queued || !res.job_id) {
        setAiAnswer(res.message || 'No online private runtime node available.');
        return;
      }
      setAiAnswer('Queued on HAMBAK Private AI Node — waiting for response...');
      const jobId = res.job_id;
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 800));
        const jRes = await privateAiStudioApi.getInferenceJob(jobId);
        const job = jRes.job;
        if (job.streamed_content) setAiAnswer(job.streamed_content);
        if (['completed', 'failed', 'cancelled', 'expired'].includes(job.status)) {
          setAiAnswer(
            job.status === 'failed'
              ? `Runtime error: ${job.error_message || 'Failed'}`
              : job.result_content || job.streamed_content || '(No output)'
          );
          break;
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Workspace AI request failed.');
    } finally {
      setAiBusy(false);
    }
  };

  const linesCount = fileContent ? fileContent.split('\n').length : 0;

  return (
    <div className="flex-1 overflow-y-auto bg-[#131314] text-[#E3E3E3] px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-5">
        <div>
          <h2 className="text-[22px] font-semibold tracking-tight text-white">
            {section === 'explorer' && 'Project explorer'}
            {section === 'editor' && 'Code editor & diff proposals'}
            {section === 'file_analysis' && 'File analysis'}
            {section === 'database' && 'Database assistant'}
            {section === 'api_dev' && 'API development'}
            {section === 'debugging' && 'Debugging centre'}
            {section === 'terminal' && 'Terminal & testing'}
          </h2>
          <p className="text-[13px] text-[#9AA0A6] mt-1">
            Read-only by default · Secrets, .env, keys, uploads, and customer data are strictly excluded.
          </p>
        </div>

        {error && (
          <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-400/25 text-red-200 text-[12.5px]">
            {error}
          </div>
        )}
        {notice && (
          <div className="px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-400/25 text-emerald-200 text-[12.5px]">
            {notice}
          </div>
        )}

        {/* Shared Private AI Assistant panel wired to all dev workspace modules */}
        <form onSubmit={handleAskWorkspaceAi} className="p-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder={`Ask private AI about this ${section.replace('_', ' ')} context...`}
              className="flex-1 h-10 px-3.5 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
            />
            {section === 'file_analysis' && (
              <label className="h-10 px-3.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-white text-[12.5px] inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                <Upload className="w-3.5 h-3.5" />
                <span>Extract Doc</span>
                <input
                  type="file"
                  accept=".txt,.md,.csv,.json,.xml,.docx,.xlsx,.pdf,.php,.ts,.tsx,.js,.sql,.py"
                  className="hidden"
                  onChange={(e) => {
                    void handleExtractUpload(e.target.files?.[0] || null);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
            <button
              type="submit"
              disabled={aiBusy || !aiPrompt.trim()}
              className="h-10 px-4 rounded-full bg-[#2F6FED] hover:bg-[#3B7BFA] disabled:opacity-40 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{aiBusy ? 'Running...' : 'Ask Private AI'}</span>
            </button>
          </div>
          {extractedMeta && section === 'file_analysis' && (
            <p className="text-[11.5px] text-[#9AA0A6]">
              Extracted <strong className="text-white">{extractedMeta.filename}</strong> · {extractedMeta.words} words · {extractedMeta.chunks} chunks ({extractedMeta.method})
            </p>
          )}
          {aiAnswer && (
            <pre className="p-3.5 rounded-xl bg-[#131314] border border-white/[0.06] text-[12.5px] text-[#E3E3E3] whitespace-pre-wrap font-sans leading-relaxed max-h-72 overflow-y-auto">
              {aiAnswer}
            </pre>
          )}
        </form>

        {/* EXPLORER / EDITOR / FILE ANALYSIS */}
        {(section === 'explorer' || section === 'editor' || section === 'file_analysis') && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* File tree pane */}
            <div className="lg:col-span-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08] overflow-hidden flex flex-col max-h-[560px]">
              <div className="h-11 px-3.5 border-b border-white/[0.08] flex items-center gap-2 text-[12px] text-[#C4C7C5]">
                {dir && (
                  <button type="button" onClick={goUp} className="p-1 rounded hover:bg-white/[0.06]" aria-label="Go up">
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                )}
                <span className="font-mono truncate">{dir || 'Allowlisted roots'}</span>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-white/[0.04]">
                {loading && entries.length === 0 ? (
                  <p className="p-4 text-[12px] text-[#8E918F]">Loading...</p>
                ) : (
                  entries.map((entry) => (
                    <button
                      key={entry.path}
                      type="button"
                      onClick={() => (entry.type === 'directory' ? loadDir(entry.path) : openFile(entry.path))}
                      className={`w-full px-3.5 py-2.5 text-left text-[12.5px] flex items-center gap-2.5 hover:bg-white/[0.05] transition ${
                        selectedPath === entry.path ? 'bg-[#2E3033] text-white' : 'text-[#C4C7C5]'
                      }`}
                    >
                      {entry.type === 'directory' ? (
                        <Folder className="w-4 h-4 shrink-0 text-[#9AA0A6]" />
                      ) : (
                        <FileCode2 className="w-4 h-4 shrink-0 text-[#9AA0A6]" />
                      )}
                      <span className="truncate flex-1">{entry.name}</span>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Viewer / Editor pane */}
            <div className="lg:col-span-8 rounded-2xl bg-[#1E1F20] border border-white/[0.08] overflow-hidden flex flex-col">
              <div className="min-h-[44px] px-4 py-2 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] font-mono text-[#E3E3E3] truncate">
                  {selectedPath || 'Select an allowlisted file to inspect'}
                </span>
                {selectedPath && section === 'editor' && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleStageEdit}
                      className="h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-white text-[12px] font-medium"
                    >
                      Stage edit
                    </button>
                    <button
                      type="button"
                      onClick={handleProposeDiff}
                      className="h-8 px-3.5 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[12px] font-medium inline-flex items-center gap-1.5"
                    >
                      <GitPullRequest className="w-3.5 h-3.5" />
                      <span>Propose diff</span>
                    </button>
                  </div>
                )}
              </div>

              {selectedPath ? (
                section === 'editor' ? (
                  <textarea
                    value={editedContent}
                    onChange={(e) => setEditedContent(e.target.value)}
                    spellCheck={false}
                    className="w-full min-h-[380px] p-4 bg-[#131314] font-mono text-[12.5px] leading-relaxed text-[#E3E3E3] focus:outline-none"
                  />
                ) : (
                  <div className="flex-1 overflow-auto bg-[#131314] p-4 space-y-3">
                    {section === 'file_analysis' && (
                      <div className="text-[12px] text-[#C4C7C5] flex flex-wrap gap-x-5 gap-y-1 pb-2 border-b border-white/[0.06]">
                        <span>Lines: <strong className="text-white tabular-nums">{linesCount}</strong></span>
                        <span>Size: <strong className="text-white tabular-nums">{fileContent.length} bytes</strong></span>
                        <span>Mode: <strong className="text-white">Read-only</strong></span>
                      </div>
                    )}
                    <pre className="font-mono text-[12px] leading-relaxed text-[#E3E3E3] overflow-x-auto">
                      {fileContent.split('\n').slice(0, 260).map((line, i) => (
                        <div key={i} className="flex">
                          <span className="w-10 shrink-0 select-none text-right pr-3 text-[#63686E] tabular-nums">
                            {i + 1}
                          </span>
                          <span className="whitespace-pre">{line}</span>
                        </div>
                      ))}
                    </pre>
                  </div>
                )
              ) : (
                <div className="p-10 text-center text-[13px] text-[#8E918F]">
                  Choose a file from the left tree. Only allowlisted source folders are accessible.
                </div>
              )}

              {diffOutput && (
                <div className="border-t border-white/[0.08] bg-[#131314] p-4">
                  <p className="text-[11.5px] font-medium text-[#C4C7C5] mb-2">Generated unified diff proposal</p>
                  <pre className="max-h-60 overflow-auto text-[11.5px] font-mono leading-relaxed">
                    {diffOutput.split('\n').map((line, i) => (
                      <div
                        key={i}
                        className={
                          line.startsWith('+') && !line.startsWith('+++')
                            ? 'text-emerald-300 bg-emerald-500/10'
                            : line.startsWith('-') && !line.startsWith('---')
                            ? 'text-red-300 bg-red-500/10'
                            : 'text-[#9AA0A6]'
                        }
                      >
                        {line}
                      </div>
                    ))}
                  </pre>
                </div>
              )}
            </div>

            {/* Superadmin Diff Approval Queue */}
            {toolRuns.filter((t) => t.tool_name === 'propose_patch').length > 0 && (
              <div className="lg:col-span-12 rounded-2xl bg-[#1E1F20] border border-white/[0.08] p-5 space-y-3">
                <h3 className="text-[14px] font-semibold text-white">Proposed patches &amp; approvals</h3>
                <div className="divide-y divide-white/[0.06]">
                  {toolRuns
                    .filter((t) => t.tool_name === 'propose_patch')
                    .slice(0, 10)
                    .map((run) => (
                      <div key={run.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[12.5px] font-mono text-white truncate">
                            {String(run.arguments_redacted?.path || 'unknown')}
                          </p>
                          <p className="text-[11.5px] text-[#8E918F]">
                            {run.approval_status.replace(/_/g, ' ')} · {new Date(run.created_at).toLocaleString()}
                          </p>
                        </div>
                        {run.approval_status === 'pending_approval' && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleDecide(run.id, 'approved')}
                              className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[12px] inline-flex items-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDecide(run.id, 'rejected')}
                              className="h-8 px-3 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-300 text-[12px] inline-flex items-center gap-1"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Reject</span>
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* DATABASE ASSISTANT */}
        {section === 'database' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {schemaTables.map((t) => (
              <div key={t.table} className="p-4 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-2">
                <div className="flex items-center gap-2 text-white">
                  <Database className="w-4 h-4 text-[#9AA0A6]" />
                  <span className="font-mono text-[13px] font-semibold">{t.table}</span>
                </div>
                <p className="text-[12px] font-mono text-[#9AA0A6] leading-relaxed">
                  {t.columns.join(', ')}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* API DEVELOPMENT */}
        {section === 'api_dev' && (
          <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] overflow-x-auto">
            <table className="w-full text-left text-[12.5px]">
              <thead className="border-b border-white/[0.08] text-[#9AA0A6]">
                <tr>
                  <th className="px-4 py-3 font-medium">Method</th>
                  <th className="px-4 py-3 font-medium">Endpoint</th>
                  <th className="px-4 py-3 font-medium">Purpose</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {API_SURFACE.map(([method, endpoint, purpose]) => (
                  <tr key={`${method}-${endpoint}`}>
                    <td className="px-4 py-2.5 font-mono text-[11.5px] text-white">{method}</td>
                    <td className="px-4 py-2.5 font-mono text-[12px] text-[#C4C7C5]">{endpoint}</td>
                    <td className="px-4 py-2.5 text-[#9AA0A6]">{purpose}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* DEBUGGING CENTRE */}
        {section === 'debugging' && (
          <div className="rounded-2xl bg-[#1E1F20] border border-white/[0.08] divide-y divide-white/[0.06]">
            {toolRuns.length === 0 ? (
              <p className="p-6 text-[13px] text-[#9AA0A6]">No tool runs recorded yet. Open Project Explorer or Code Editor to create read-only inspections or patch proposals.</p>
            ) : (
              toolRuns.slice(0, 25).map((run) => (
                <div key={run.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-white">
                      {run.tool_name} · <span className="font-mono font-normal text-[#9AA0A6]">{String(run.arguments_redacted?.path || '')}</span>
                    </p>
                    <p className="text-[12px] text-[#9AA0A6] mt-0.5">{run.result_summary}</p>
                  </div>
                  <span className="text-[11.5px] text-[#C4C7C5] capitalize shrink-0">
                    {run.approval_status.replace(/_/g, ' ')}
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        {/* TERMINAL & TESTING */}
        {section === 'terminal' && (
          <div className="p-6 rounded-2xl bg-[#1E1F20] border border-white/[0.08] space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#2A2B2E] flex items-center justify-center shrink-0">
                <Lock className="w-4 h-4 text-[#E3E3E3]" />
              </div>
              <div>
                <h3 className="text-[15px] font-semibold text-white">Shell execution disabled in Shared Hosting Mode</h3>
                <p className="text-[13px] text-[#9AA0A6] mt-1 leading-relaxed">
                  Per the security specification, model-generated terminal commands are never executed directly on the live cPanel account. Use an isolated container or sandboxed VPS runner before enabling automated build or test execution.
                </p>
              </div>
            </div>
            <div className="p-4 rounded-xl bg-[#131314] border border-white/[0.08] font-mono text-[12px] text-[#9AA0A6] space-y-1.5">
              <div className="flex items-center gap-2 text-[#E3E3E3]">
                <Terminal className="w-3.5 h-3.5" />
                <span>Recommended VPS sandbox verification commands</span>
              </div>
              <p>$ php -l backend/controllers/PrivateAiStudioController.php</p>
              <p>$ php -l backend/services/PrivateAiStudio/PrivateAiStudioService.php</p>
              <p>$ npm run build &amp;&amp; npm run lint</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
