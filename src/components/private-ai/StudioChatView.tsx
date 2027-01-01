/**
 * @file src/components/private-ai/StudioChatView.tsx
 * Dark Google AI Studio / ChatGPT conversation canvas with rich '+' attachment menu:
 * - All files & documents, Camera capture, Images/Photos, Video, Local storage
 * - GitHub repository file browser/import (public repos + server GITHUB_TOKEN for private)
 * - Google Drive link reference / OAuth setup notice
 * - Quick jump to Model management & Live Model Downloader
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  Camera,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Cpu,
  Database,
  Download,
  FileCode2,
  FileText,
  Film,
  Folder,
  FolderOpen,
  FolderTree,
  GitBranch,
  HardDrive,
  Image as ImageIcon,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import { privateAiStudioApi } from '../../lib/privateAiStudioApi';
import type {
  ChatAttachment,
  StudioMessage,
  StudioModel,
  StudioNode,
  StudioViewSection,
} from './types';

interface StudioChatViewProps {
  mode: 'chat' | 'coding';
  messages: StudioMessage[];
  sending: boolean;
  models: StudioModel[];
  nodes: StudioNode[];
  selectedModelId: string | null;
  selectedNodeId: string | null;
  privateLocalOnly: boolean;
  useLocalBrowser: boolean;
  localModelId: string | null;
  localDeviceLabel: string;
  streamingText?: string | null;
  streamingTps?: number | null;
  routingNotice?: string | null;
  onToggleLocalBrowser: (enable: boolean) => void;
  onSelectModel: (modelId: string | null) => void;
  onSelectNode: (nodeId: string | null) => void;
  onSend: (text: string) => Promise<void>;
  onStop: () => void;
  onNavigateSection: (section: StudioViewSection) => void;
  error: string | null;
}

function fmtSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function isTextLike(file: File): boolean {
  if (file.type.startsWith('text/')) return true;
  return /\.(txt|md|json|csv|xml|html|css|js|jsx|ts|tsx|php|sql|yml|yaml|env\.example|py|sh|log)$/i.test(file.name);
}

function renderMessageBlocks(
  content: string,
  onCopyCode: (code: string, id: string) => void,
  copiedId: string | null
) {
  const parts = content.split(/(```[\s\S]*?```)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('```') && part.endsWith('```')) {
      const inner = part.slice(3, -3);
      const newlineIdx = inner.indexOf('\n');
      const lang = newlineIdx !== -1 ? inner.slice(0, newlineIdx).trim() : 'code';
      const code = newlineIdx !== -1 ? inner.slice(newlineIdx + 1) : inner;
      const blockId = `code-${idx}`;
      return (
        <div
          key={blockId}
          className="my-3 rounded-xl overflow-hidden bg-[#131314] border border-white/[0.08]"
        >
          <div className="h-9 px-3.5 flex items-center justify-between border-b border-white/[0.06] bg-[#1A1B1D]">
            <span className="text-[11px] font-mono text-[#9AA0A6]">{lang || 'text'}</span>
            <button
              type="button"
              onClick={() => onCopyCode(code, blockId)}
              className="text-[11px] text-[#C4C7C5] hover:text-white flex items-center gap-1.5 transition"
            >
              {copiedId === blockId ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
          <pre className="p-3.5 overflow-x-auto text-[12.5px] leading-relaxed font-mono text-[#E3E3E3]">
            <code>{code}</code>
          </pre>
        </div>
      );
    }

    return (
      <div key={`txt-${idx}`} className="whitespace-pre-wrap leading-relaxed text-[14.5px]">
        {part.split('\n').map((line, li) => (
          <React.Fragment key={li}>
            {line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((seg, si) => {
              if (seg.startsWith('**') && seg.endsWith('**')) {
                return (
                  <strong key={si} className="font-semibold text-white">
                    {seg.slice(2, -2)}
                  </strong>
                );
              }
              if (seg.startsWith('`') && seg.endsWith('`')) {
                return (
                  <code
                    key={si}
                    className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[12.5px] text-[#E3E3E3]"
                  >
                    {seg.slice(1, -1)}
                  </code>
                );
              }
              return <React.Fragment key={si}>{seg}</React.Fragment>;
            })}
            {li < part.split('\n').length - 1 ? '\n' : null}
          </React.Fragment>
        ))}
      </div>
    );
  });
}

export const StudioChatView: React.FC<StudioChatViewProps> = ({
  mode,
  messages,
  sending,
  models,
  nodes,
  selectedModelId,
  selectedNodeId,
  privateLocalOnly,
  useLocalBrowser,
  localModelId,
  localDeviceLabel,
  streamingText,
  streamingTps,
  routingNotice,
  onToggleLocalBrowser,
  onSelectModel,
  onSelectNode,
  onSend,
  onStop,
  onNavigateSection,
  error,
}) => {
  const [input, setInput] = useState('');
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [modelHint, setModelHint] = useState<string | null>(null);

  // GitHub import modal state
  const [githubOpen, setGithubOpen] = useState(false);
  const [ghRepo, setGhRepo] = useState('');
  const [ghPath, setGhPath] = useState('');
  const [ghEntries, setGhEntries] = useState<Array<{ name: string; path: string; type: 'dir' | 'file'; size: number }>>([]);
  const [ghBusy, setGhBusy] = useState(false);
  const [ghErr, setGhErr] = useState<string | null>(null);

  // Google Drive modal state
  const [driveOpen, setDriveOpen] = useState(false);
  const [driveLink, setDriveLink] = useState('');

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recognitionRef = useRef<any>(null);

  // Hidden native pickers for '+' menu
  const anyFileRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const imageRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLInputElement | null>(null);
  const localRef = useRef<HTMLInputElement | null>(null);

  const explicitNode = selectedNodeId
    ? nodes.find((n) => n.id === selectedNodeId && n.status !== 'revoked') || null
    : null;
  const bestOnlineNode =
    nodes.find((n) => n.device_class === 'always_on_server' && n.status === 'online') ||
    nodes.find((n) => n.status === 'online' && n.runtime_type !== 'mock_test') ||
    null;
  const activeNode = explicitNode || bestOnlineNode;
  const activeModel = models.find((m) => m.id === selectedModelId) || null;

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending, streamingText]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  useEffect(() => {
    return () => {
      attachments.forEach((a) => {
        if (a.preview_url) URL.revokeObjectURL(a.preview_url);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const addFiles = async (fileList: FileList | null, source: ChatAttachment['source']) => {
    if (!fileList || fileList.length === 0) return;
    setModelHint(null);
    const next: ChatAttachment[] = [];
    for (const file of Array.from(fileList)) {
      if (/\.(gguf|safetensors|onnx)$/i.test(file.name)) {
        setModelHint(`Detected LLM weight file '${file.name}'. Use Model management → Upload model for resumable multi-GB storage.`);
      }
      const previewUrl =
        file.type.startsWith('image/') || file.type.startsWith('video/')
          ? URL.createObjectURL(file)
          : undefined;
      let excerpt: string | undefined;
      if (isTextLike(file) && file.size <= 256 * 1024) {
        try {
          excerpt = (await file.text()).slice(0, 6000);
        } catch {
          excerpt = undefined;
        }
      }
      next.push({
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        mime_type: file.type || 'application/octet-stream',
        size_bytes: file.size,
        source,
        preview_url: previewUrl,
        text_excerpt: excerpt,
      });
    }
    setAttachments((prev) => [...prev, ...next]);
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target?.preview_url) URL.revokeObjectURL(target.preview_url);
      return prev.filter((a) => a.id !== id);
    });
  };

  const handleSubmit = async () => {
    const trimmed = input.trim();
    if ((!trimmed && attachments.length === 0) || sending) return;
    let payloadText = trimmed || 'Please inspect the attached files.';
    if (attachments.length > 0) {
      const attBlock = attachments
        .map((a) => {
          const head = `- [${a.source}] ${a.name} (${a.mime_type}, ${fmtSize(a.size_bytes)})`;
          return a.text_excerpt ? `${head}\n\`\`\`\n${a.text_excerpt.slice(0, 1500)}\n\`\`\`` : head;
        })
        .join('\n');
      payloadText = `${payloadText}\n\nAttachments:\n${attBlock}`;
    }
    setInput('');
    attachments.forEach((a) => {
      if (a.preview_url) URL.revokeObjectURL(a.preview_url);
    });
    setAttachments([]);
    setModelHint(null);
    await onSend(payloadText);
  };

  const browseGithub = async (targetPath = '') => {
    const repo = ghRepo.trim();
    if (!repo) {
      setGhErr('Enter a GitHub repository (owner/repo) or URL.');
      return;
    }
    setGhBusy(true);
    setGhErr(null);
    try {
      const res = await privateAiStudioApi.importGithub(repo, targetPath);
      if (res.type === 'dir') {
        setGhPath(res.path);
        setGhEntries(res.entries);
      } else {
        setAttachments((prev) => [
          ...prev,
          {
            id: `gh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: `${res.repo}:${res.path}`,
            mime_type: 'text/plain',
            size_bytes: res.size,
            source: 'github',
            text_excerpt: res.content.slice(0, 6000),
          },
        ]);
        setGithubOpen(false);
      }
    } catch (err: any) {
      setGhErr(err?.message || 'Unable to load from GitHub.');
    } finally {
      setGhBusy(false);
    }
  };

  const attachDriveLink = () => {
    const link = driveLink.trim();
    if (!link) return;
    setAttachments((prev) => [
      ...prev,
      {
        id: `drv_${Date.now()}`,
        name: link.length > 48 ? `${link.slice(0, 48)}…` : link,
        mime_type: 'application/vnd.google-apps.reference',
        size_bytes: 0,
        source: 'drive',
        text_excerpt: `Google Drive reference: ${link}`,
      },
    ]);
    setDriveLink('');
    setDriveOpen(false);
  };

  const toggleVoice = () => {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceNote('Voice dictation is not supported in this browser.');
      return;
    }
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    setVoiceNote(null);
    const rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => {
      setListening(false);
      setVoiceNote('Microphone capture cancelled or permission denied.');
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const selectorLabel = useLocalBrowser
    ? localModelId
      ? `Local · ${localModelId.split('-Instruct')[0].split('-MLC')[0]}`
      : 'Local Browser Model (Load first)'
    : explicitNode
    ? explicitNode.runtime_type === 'mock_test'
      ? 'Mock Test Adapter'
      : `${explicitNode.device_label || explicitNode.name} (${explicitNode.status})`
    : bestOnlineNode
    ? `Auto · ${bestOnlineNode.device_label || bestOnlineNode.name}`
    : 'Auto (No runtime online)';

  const quickCards = [
    {
      title: 'Coding assistant',
      subtitle: 'Inspect PHP/React modules safely',
      icon: Code2,
      action: () => onNavigateSection('editor'),
    },
    {
      title: 'Project explorer',
      subtitle: 'Browse allowlisted source roots',
      icon: FolderTree,
      action: () => onNavigateSection('explorer'),
    },
    {
      title: 'Database assistant',
      subtitle: 'Read-only AI Studio schema view',
      icon: Database,
      action: () => onNavigateSection('database'),
    },
    {
      title: 'Model management',
      subtitle: 'Download live or upload weights',
      icon: Cpu,
      action: () => onNavigateSection('models'),
    },
  ];

  const isEmpty = messages.length === 0;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#131314] text-[#E3E3E3]">
      {/* Hidden native inputs for '+' menu */}
      <input ref={anyFileRef} type="file" multiple accept="*/*" className="hidden" onChange={(e) => { addFiles(e.target.files, 'local'); e.target.value = ''; }} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { addFiles(e.target.files, 'camera'); e.target.value = ''; }} />
      <input ref={imageRef} type="file" multiple accept="image/*" className="hidden" onChange={(e) => { addFiles(e.target.files, 'image'); e.target.value = ''; }} />
      <input ref={videoRef} type="file" multiple accept="video/*" className="hidden" onChange={(e) => { addFiles(e.target.files, 'video'); e.target.value = ''; }} />
      <input ref={localRef} type="file" multiple className="hidden" onChange={(e) => { addFiles(e.target.files, 'local'); e.target.value = ''; }} />

      {/* Scrollable conversation stage */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
        {isEmpty ? (
          <div className="h-full max-w-2xl mx-auto flex flex-col items-center justify-center text-center py-8 sm:py-16">
            <h2 className="text-[26px] sm:text-[34px] font-semibold tracking-tight text-[#E3E3E3] leading-tight">
              {mode === 'coding' ? 'HAMBAK Coding Assistant' : 'What do you want to build today?'}
            </h2>
            <p className="mt-3 text-[13.5px] text-[#9AA0A6] max-w-lg leading-relaxed">
              {useLocalBrowser
                ? localModelId
                  ? `Local Browser Mode active · ${localModelId} running directly on ${localDeviceLabel}. Zero cloud compute — prompts never leave your device.`
                  : 'Local Browser Mode selected. Open Model management → Browser Runtime (WebLLM) to load a compatible model onto this device.'
                : activeNode?.runtime_type === 'mock_test'
                ? 'Mock Test Adapter is selected for interface verification only. Responses are not generated by an uploaded model.'
                : explicitNode && explicitNode.status !== 'online' && explicitNode.runtime_type !== 'mock_test'
                ? `${explicitNode.name} is offline. Switch to Auto or start the Always-On HAMBAK Server — tasks are never queued to offline laptops.`
                : explicitNode && explicitNode.status === 'online' && explicitNode.accepts_tasks === false
                ? `${explicitNode.name} is online in standby (${explicitNode.accepts_tasks_reason || 'no model loaded yet'}). Open Devices & runtimes to load a compatible GGUF model first.`
                : activeNode
                ? `Ready via ${activeNode.device_label || activeNode.name} (${activeNode.status}) · ${privateLocalOnly ? 'Private local only — zero paid cloud fallback' : 'External allowed'}.`
                : 'No private runtime is online right now. Open Devices & runtimes to connect the Always-On HAMBAK Server or a laptop node.'}
            </p>

            <div className="mt-8 w-full grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-left">
              {quickCards.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.title}
                    type="button"
                    onClick={card.action}
                    className="p-3.5 rounded-2xl bg-[#1E1F20] hover:bg-[#26282A] border border-white/[0.07] transition text-left space-y-1.5 min-h-[92px]"
                  >
                    <Icon className="w-4 h-4 text-[#C4C7C5]" />
                    <p className="text-[12.5px] font-medium text-[#E3E3E3] leading-snug">{card.title}</p>
                    <p className="text-[11px] text-[#8E918F] leading-snug">{card.subtitle}</p>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto space-y-6 pb-6">
            {messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[85%] sm:max-w-[75%] rounded-3xl rounded-br-md px-4 py-3 bg-[#28292C] text-[#E3E3E3] text-[14.5px] leading-relaxed whitespace-pre-wrap">
                      {msg.content}
                    </div>
                  </div>
                );
              }
              return (
                <div key={msg.id} className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#8E918F]">
                    <span className="font-medium text-[#C4C7C5]">
                      {msg.model_name || 'HAMBAK Studio Gateway'}
                    </span>
                    <span>·</span>
                    <span>{msg.runtime_mode || 'shared_hosting_management'}</span>
                    {msg.token_count ? (
                      <>
                        <span>·</span>
                        <span className="tabular-nums font-mono">{msg.token_count} tok</span>
                      </>
                    ) : null}
                    {msg.latency_ms ? (
                      <>
                        <span>·</span>
                        <span className="tabular-nums font-mono">{msg.latency_ms} ms</span>
                      </>
                    ) : null}
                  </div>

                  {msg.is_mock && (
                    <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-400/25 text-amber-200 text-[12px] flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-300" />
                      <span>Mock test response — not generated by an uploaded model.</span>
                    </div>
                  )}

                  {msg.status === 'unavailable' && (
                    <div className="px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-[#C4C7C5] text-[12px]">
                      Server-side inference unavailable — no compatible runtime node is connected.
                    </div>
                  )}

                  {(msg.runtime_mode?.startsWith('local_browser_webllm') ||
                    msg.runtime_mode?.startsWith('android_local') ||
                    msg.runtime_mode?.startsWith('ios_local')) && (
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                      <span>
                        {msg.runtime_mode?.startsWith('android_local')
                          ? 'On-Device Android Inference · Zero Cloud Compute'
                          : msg.runtime_mode?.startsWith('ios_local')
                          ? 'On-Device iOS Inference · Zero Cloud Compute'
                          : 'On-Device Browser WebLLM · Zero Cloud Compute'}
                      </span>
                    </div>
                  )}

                  {msg.runtime_mode &&
                    msg.status === 'completed' &&
                    !msg.is_mock &&
                    !msg.runtime_mode.startsWith('local_browser_webllm') &&
                    !msg.runtime_mode.startsWith('android_local') &&
                    !msg.runtime_mode.startsWith('ios_local') && (
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#8AB4F8]">
                      <span>Remote Private Node Inference · {msg.runtime_mode}</span>
                    </div>
                  )}

                  <div className="text-[#E3E3E3]">
                    {renderMessageBlocks(msg.content, handleCopy, copiedId)}
                  </div>

                  <div className="flex items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleCopy(msg.content, msg.id)}
                      className="h-8 px-2.5 rounded-lg text-[11px] text-[#8E918F] hover:text-white hover:bg-white/[0.05] flex items-center gap-1.5 transition"
                    >
                      {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const lastUser = [...messages].reverse().find((m) => m.role === 'user');
                        if (lastUser) onSend(lastUser.content);
                      }}
                      disabled={sending}
                      className="h-8 px-2.5 rounded-lg text-[11px] text-[#8E918F] hover:text-white hover:bg-white/[0.05] flex items-center gap-1.5 transition disabled:opacity-40"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                    {msg.status === 'unavailable' && !useLocalBrowser && (
                      <button
                        type="button"
                        onClick={() => {
                          if (localModelId) {
                            onToggleLocalBrowser(true);
                          } else {
                            onNavigateSection('models');
                          }
                        }}
                        className="h-8 px-3 rounded-lg text-[11px] font-medium bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-400/25 flex items-center gap-1.5 transition"
                      >
                        <Cpu className="w-3.5 h-3.5" />
                        <span>{localModelId ? 'Switch to Local WebLLM' : 'Load Browser Runtime (WebLLM)'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {sending && streamingText !== null && streamingText !== undefined && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-emerald-300">
                  <span className="font-medium">
                    {useLocalBrowser ? (localModelId || 'Local Browser Model') : (activeNode?.name || 'HAMBAK Private AI Node')}
                  </span>
                  <span>·</span>
                  <span>
                    {useLocalBrowser
                      ? `Streaming locally on ${localDeviceLabel} (Zero Cloud)`
                      : activeNode?.device_class === 'android_local'
                      ? 'On-Device Android Inference · Zero Cloud Compute'
                      : 'Streaming from local CPU pull queue (Zero Cloud API)'}
                  </span>
                  {streamingTps && streamingTps > 0 ? (
                    <>
                      <span>·</span>
                      <span className="font-mono tabular-nums text-emerald-200">{streamingTps.toFixed(1)} tok/s</span>
                    </>
                  ) : null}
                </div>
                <div className="text-[#E3E3E3]">
                  {renderMessageBlocks(streamingText || 'Thinking locally...', handleCopy, copiedId)}
                </div>
              </div>
            )}
            <div ref={scrollRef} />
          </div>
        )}
      </div>

      {/* Bottom rounded composer bar */}
      <div className="px-3 sm:px-6 pb-4 pt-2 bg-[#131314] shrink-0">
        <div className="max-w-3xl mx-auto">
          {error && (
            <div className="mb-2.5 px-3.5 py-2 rounded-xl bg-red-500/10 border border-red-400/25 text-red-200 text-[12px]">
              {error}
            </div>
          )}
          {explicitNode &&
            explicitNode.status === 'online' &&
            explicitNode.runtime_type === 'llama_cpp_pull' &&
            (explicitNode.loaded_models?.length || 0) === 0 &&
            !error && (
              <div className="mb-2.5 px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-400/25 text-amber-200 text-[12px] flex items-center justify-between gap-2">
                <span>
                  {explicitNode.name} is online in <strong>standby</strong> — no model is loaded in RAM yet. Open Devices to click <strong>Load</strong> on a model before chatting.
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateSection('devices')}
                  className="shrink-0 underline text-white font-medium"
                >
                  Load Model
                </button>
              </div>
            )}
          {routingNotice && !error && (
            <div className="mb-2.5 px-3.5 py-2 rounded-xl bg-[#1E242E] border border-[#3B7BFA]/30 text-[#C8DCFF] text-[12px] flex items-center justify-between gap-2">
              <span>{routingNotice}</span>
              <button
                type="button"
                onClick={() => onNavigateSection('devices')}
                className="shrink-0 underline text-white font-medium"
              >
                Devices
              </button>
            </div>
          )}
          {modelHint && (
            <div className="mb-2.5 px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-400/25 text-amber-200 text-[12px] flex items-center justify-between gap-2">
              <span>{modelHint}</span>
              <button
                type="button"
                onClick={() => onNavigateSection('models')}
                className="shrink-0 underline text-white font-medium"
              >
                Open Models
              </button>
            </div>
          )}
          {voiceNote && (
            <div className="mb-2 px-3 py-1.5 text-[11.5px] text-[#9AA0A6]">{voiceNote}</div>
          )}

          <div className="rounded-[26px] bg-[#1E1F20] border border-white/[0.08] px-3 pt-3 pb-2.5 focus-within:border-white/[0.18] transition">
            {/* Attached files/images/videos/GitHub/Drive chips */}
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 px-2 pb-2.5">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center gap-2 pl-2 pr-1.5 py-1.5 rounded-xl bg-[#2A2B2E] border border-white/[0.08] max-w-[260px]"
                  >
                    {att.preview_url && att.mime_type.startsWith('image/') ? (
                      <img src={att.preview_url} alt={att.name} className="w-7 h-7 rounded-md object-cover shrink-0" />
                    ) : att.mime_type.startsWith('video/') ? (
                      <Film className="w-4 h-4 text-[#C4C7C5] shrink-0" />
                    ) : att.source === 'github' ? (
                      <GitBranch className="w-4 h-4 text-[#C4C7C5] shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-[#C4C7C5] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-[11.5px] text-white truncate">{att.name}</p>
                      <p className="text-[10px] text-[#8E918F]">
                        {att.source}{att.size_bytes > 0 ? ` · ${fmtSize(att.size_bytes)}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeAttachment(att.id)}
                      className="p-1 text-[#8E918F] hover:text-white shrink-0"
                      aria-label={`Remove ${att.name}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={
                mode === 'coding'
                  ? 'Ask about a PHP service, React module, or migration...'
                  : 'What do you want to build today?'
              }
              className="w-full bg-transparent resize-none px-2 pb-2 text-[14.5px] text-[#E3E3E3] placeholder:text-[#8E918F] focus:outline-none max-h-[180px]"
            />

            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5 min-w-0 relative">
                {/* Rich '+' attachment menu button */}
                <button
                  type="button"
                  onClick={() => {
                    setAttachMenuOpen((v) => !v);
                    setSelectorOpen(false);
                  }}
                  className="w-9 h-9 rounded-full bg-[#2A2B2E] hover:bg-[#35373A] flex items-center justify-center text-[#E3E3E3] shrink-0 transition"
                  aria-label="Add attachments or sources"
                  title="Attach files, camera, images, video, Drive, GitHub, or models"
                >
                  <Plus className="w-4 h-4" />
                </button>

                {attachMenuOpen && (
                  <div className="absolute bottom-11 left-0 z-40 w-72 rounded-2xl bg-[#242528] border border-white/[0.1] shadow-2xl p-2 space-y-1">
                    <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#8E918F]">
                      Attach &amp; import
                    </p>
                    <button
                      type="button"
                      onClick={() => { setAttachMenuOpen(false); anyFileRef.current?.click(); }}
                      className="w-full min-h-[38px] px-2.5 rounded-lg hover:bg-white/[0.06] text-[12.5px] text-[#E3E3E3] flex items-center gap-2.5"
                    >
                      <Paperclip className="w-4 h-4 text-[#9AA0A6]" />
                      <span>Upload files &amp; documents (all types)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAttachMenuOpen(false); cameraRef.current?.click(); }}
                      className="w-full min-h-[38px] px-2.5 rounded-lg hover:bg-white/[0.06] text-[12.5px] text-[#E3E3E3] flex items-center gap-2.5"
                    >
                      <Camera className="w-4 h-4 text-[#9AA0A6]" />
                      <span>Camera (take photo)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAttachMenuOpen(false); imageRef.current?.click(); }}
                      className="w-full min-h-[38px] px-2.5 rounded-lg hover:bg-white/[0.06] text-[12.5px] text-[#E3E3E3] flex items-center gap-2.5"
                    >
                      <ImageIcon className="w-4 h-4 text-[#9AA0A6]" />
                      <span>Images &amp; photos</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAttachMenuOpen(false); videoRef.current?.click(); }}
                      className="w-full min-h-[38px] px-2.5 rounded-lg hover:bg-white/[0.06] text-[12.5px] text-[#E3E3E3] flex items-center gap-2.5"
                    >
                      <Film className="w-4 h-4 text-[#9AA0A6]" />
                      <span>Video</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAttachMenuOpen(false); localRef.current?.click(); }}
                      className="w-full min-h-[38px] px-2.5 rounded-lg hover:bg-white/[0.06] text-[12.5px] text-[#E3E3E3] flex items-center gap-2.5"
                    >
                      <FolderOpen className="w-4 h-4 text-[#9AA0A6]" />
                      <span>Local storage / device files</span>
                    </button>

                    <div className="my-1 border-t border-white/[0.08]" />

                    <button
                      type="button"
                      onClick={() => { setAttachMenuOpen(false); setDriveOpen(true); }}
                      className="w-full min-h-[38px] px-2.5 rounded-lg hover:bg-white/[0.06] text-[12.5px] text-[#E3E3E3] flex items-center gap-2.5"
                    >
                      <HardDrive className="w-4 h-4 text-[#9AA0A6]" />
                      <span>Google Drive</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAttachMenuOpen(false); setGithubOpen(true); }}
                      className="w-full min-h-[38px] px-2.5 rounded-lg hover:bg-white/[0.06] text-[12.5px] text-[#E3E3E3] flex items-center gap-2.5"
                    >
                      <GitBranch className="w-4 h-4 text-[#9AA0A6]" />
                      <span>GitHub repository</span>
                    </button>

                    <div className="my-1 border-t border-white/[0.08]" />

                    <button
                      type="button"
                      onClick={() => { setAttachMenuOpen(false); onNavigateSection('models'); }}
                      className="w-full min-h-[38px] px-2.5 rounded-lg hover:bg-white/[0.06] text-[12.5px] text-[#E3E3E3] flex items-center gap-2.5"
                    >
                      <Download className="w-4 h-4 text-[#9AA0A6]" />
                      <span>Download / upload LLM model</span>
                    </button>
                  </div>
                )}

                {/* Model / Runtime selector dropdown */}
                <button
                  type="button"
                  onClick={() => {
                    setSelectorOpen((v) => !v);
                    setAttachMenuOpen(false);
                  }}
                  className="h-9 px-3 rounded-full hover:bg-white/[0.06] text-[12.5px] text-[#C4C7C5] flex items-center gap-1.5 min-w-0 transition"
                >
                  <span className="truncate max-w-[140px] sm:max-w-[200px]">{selectorLabel}</span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[#8E918F]" />
                </button>

                {selectorOpen && (
                  <div className="absolute bottom-11 left-8 z-30 w-72 rounded-2xl bg-[#242528] border border-white/[0.1] shadow-2xl p-2 space-y-2">
                    <div>
                      <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                        Zero-Cloud Local (This Device)
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          onToggleLocalBrowser(true);
                          setSelectorOpen(false);
                        }}
                        className="w-full px-2.5 py-2 rounded-lg text-left text-[12.5px] text-white hover:bg-white/[0.06] flex items-center justify-between gap-2"
                      >
                        <span className="truncate">
                          Local Browser Model (WebLLM)
                          <span className="block text-[10.5px] text-[#8E918F]">
                            {localModelId ? `Loaded: ${localModelId}` : 'Not loaded — open Model management'}
                          </span>
                        </span>
                        {useLocalBrowser && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                      </button>
                    </div>

                    <div className="pt-2 border-t border-white/[0.08]">
                      <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#8E918F]">
                        Runtime nodes
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          onToggleLocalBrowser(false);
                          onSelectNode(null);
                          setSelectorOpen(false);
                        }}
                        className="w-full px-2.5 py-2 rounded-lg text-left text-[12.5px] text-white hover:bg-white/[0.06] flex items-center justify-between gap-2"
                      >
                        <span className="truncate">
                          Auto (Prefer Always-On Server)
                          <span className="block text-[10.5px] text-emerald-300/90">
                            {bestOnlineNode
                              ? `Best ready: ${bestOnlineNode.device_label || bestOnlineNode.name}`
                              : 'Skips offline laptops · zero paid fallback'}
                          </span>
                        </span>
                        {!useLocalBrowser && !selectedNodeId && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                      </button>
                      {nodes
                        .filter((n) => n.status !== 'revoked')
                        .map((node) => {
                          const isOnline = node.status === 'online';
                          const ramHint = node.ram_free_gb !== null && node.ram_free_gb !== undefined ? ` · ${node.ram_free_gb.toFixed(1)} GB free` : '';
                          return (
                            <button
                              key={node.id}
                              type="button"
                              onClick={() => {
                                onToggleLocalBrowser(false);
                                onSelectNode(node.id);
                                setSelectorOpen(false);
                              }}
                              className="w-full px-2.5 py-2 rounded-lg text-left text-[12.5px] text-[#E3E3E3] hover:bg-white/[0.06] flex items-center justify-between gap-2"
                            >
                              <span className="truncate">
                                {node.name}
                                <span
                                  className={`block text-[10.5px] ${
                                    isOnline ? 'text-emerald-300/85' : 'text-[#8E918F]'
                                  }`}
                                >
                                  {node.runtime_type === 'mock_test'
                                    ? 'Mock test only'
                                    : `${node.device_label || node.runtime_type} · ${node.status}${ramHint}`}
                                </span>
                              </span>
                              {!useLocalBrowser && selectedNodeId === node.id && <Check className="w-3.5 h-3.5 text-white shrink-0" />}
                            </button>
                          );
                        })}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectorOpen(false);
                          onNavigateSection('devices');
                        }}
                        className="w-full mt-1 px-2.5 py-1.5 rounded-lg text-left text-[11.5px] text-[#5C9DFF] hover:bg-white/[0.05]"
                      >
                        Manage devices &amp; always-on server →
                      </button>
                    </div>

                    {models.length > 0 && (
                      <div className="pt-2 border-t border-white/[0.08]">
                        <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#8E918F]">
                          Stored models (registry)
                        </p>
                        {models.map((m) => {
                          const isProjector =
                            m.model_role === 'vision_projector' ||
                            m.is_standalone_llm === false ||
                            String(m.architecture || '').toLowerCase() === 'mmproj_clip' ||
                            m.name.toLowerCase().includes('mmproj');
                          const isProbe =
                            m.model_role === 'probe_or_config' ||
                            String(m.format || '').toLowerCase() === 'json';
                          const blocked = isProjector || isProbe;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              disabled={blocked}
                              onClick={() => {
                                if (blocked) return;
                                onSelectModel(m.id);
                                setSelectorOpen(false);
                              }}
                              title={
                                isProjector
                                  ? 'Vision projector — NOT a standalone text LLM. Cannot be selected for chat.'
                                  : isProbe
                                  ? 'Config/probe file — not loadable LLM weights.'
                                  : undefined
                              }
                              className={`w-full px-2.5 py-2 rounded-lg text-left text-[12px] flex items-center justify-between gap-2 ${
                                blocked
                                  ? 'text-[#6E7275] cursor-not-allowed opacity-70'
                                  : 'text-[#C4C7C5] hover:bg-white/[0.06]'
                              }`}
                            >
                              <span className="truncate">
                                {m.name}
                                <span
                                  className={`block text-[10px] ${
                                    isProjector ? 'text-amber-300/90' : 'text-[#8E918F]'
                                  }`}
                                >
                                  {isProjector
                                    ? 'Vision projector — NOT a standalone text LLM'
                                    : isProbe
                                    ? 'Config / probe file (not a model)'
                                    : `${m.format.toUpperCase()} · ${m.status.replace(/_/g, ' ')}`}
                                </span>
                              </span>
                              {!blocked && selectedModelId === m.id && (
                                <Check className="w-3.5 h-3.5 text-white shrink-0" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={toggleVoice}
                  className={`w-9 h-9 rounded-full flex items-center justify-center transition ${
                    listening
                      ? 'bg-red-500/20 text-red-300'
                      : 'bg-[#2A2B2E] hover:bg-[#35373A] text-[#C4C7C5]'
                  }`}
                  aria-label={listening ? 'Stop voice dictation' : 'Start voice dictation'}
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                {sending ? (
                  <button
                    type="button"
                    onClick={onStop}
                    className="w-9 h-9 rounded-full bg-white text-[#131314] flex items-center justify-center transition"
                    aria-label="Stop generation"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleSubmit}
                    disabled={!input.trim() && attachments.length === 0}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition ${
                      input.trim() || attachments.length > 0
                        ? 'bg-[#2F6FED] hover:bg-[#3B7BFA] text-white'
                        : 'bg-[#2A2B2E] text-[#7D8287] cursor-not-allowed'
                    }`}
                    aria-label="Send message"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <p className="mt-2 text-center text-[11px] text-[#7D8287]">
            Private Local Models Only: {privateLocalOnly ? 'Enabled' : 'Disabled'} · Uploading a model does not mean it is running.
          </p>
        </div>
      </div>

      {/* GitHub Repository Browser Modal */}
      {githubOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#1E1F20] border border-white/[0.1] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-white">
                <GitBranch className="w-4 h-4" />
                <h3 className="text-[15px] font-semibold">Import from GitHub</h3>
              </div>
              <button type="button" onClick={() => setGithubOpen(false)} className="text-[#8E918F] hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                value={ghRepo}
                onChange={(e) => setGhRepo(e.target.value)}
                placeholder="owner/repo or https://github.com/owner/repo"
                className="flex-1 h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
              />
              <button
                type="button"
                disabled={ghBusy}
                onClick={() => browseGithub('')}
                className="h-10 px-4 rounded-xl bg-[#2F6FED] hover:bg-[#3B7BFA] text-white text-[12.5px] font-medium disabled:opacity-40"
              >
                {ghBusy ? 'Loading...' : 'Browse'}
              </button>
            </div>
            <p className="text-[11.5px] text-[#8E918F]">
              Works live for public repositories. For private repos, set <code className="font-mono">GITHUB_TOKEN</code> in your server <code className="font-mono">.env</code>.
            </p>
            {ghErr && <p className="text-[12px] text-red-300">{ghErr}</p>}
            {ghEntries.length > 0 && (
              <div className="max-h-64 overflow-y-auto rounded-xl bg-[#131314] border border-white/[0.08] divide-y divide-white/[0.05]">
                {ghPath && (
                  <button
                    type="button"
                    onClick={() => {
                      const parts = ghPath.split('/');
                      parts.pop();
                      browseGithub(parts.join('/'));
                    }}
                    className="w-full px-3 py-2 text-left text-[12px] text-[#9AA0A6] hover:bg-white/[0.04] flex items-center gap-2"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Up from {ghPath}</span>
                  </button>
                )}
                {ghEntries.map((ent) => (
                  <button
                    key={ent.path}
                    type="button"
                    onClick={() => browseGithub(ent.path)}
                    className="w-full px-3 py-2 text-left text-[12.5px] text-[#E3E3E3] hover:bg-white/[0.05] flex items-center gap-2.5"
                  >
                    {ent.type === 'dir' ? (
                      <Folder className="w-4 h-4 text-[#9AA0A6] shrink-0" />
                    ) : (
                      <FileCode2 className="w-4 h-4 text-[#9AA0A6] shrink-0" />
                    )}
                    <span className="truncate flex-1">{ent.name}</span>
                    {ent.type === 'file' && (
                      <span className="text-[10.5px] text-[#8E918F] tabular-nums">{fmtSize(ent.size)}</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Google Drive Reference Modal */}
      {driveOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#1E1F20] border border-white/[0.1] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-white">
                <HardDrive className="w-4 h-4" />
                <h3 className="text-[15px] font-semibold">Google Drive</h3>
              </div>
              <button type="button" onClick={() => setDriveOpen(false)} className="text-[#8E918F] hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12.5px] text-[#9AA0A6] leading-relaxed">
              Attach a Google Drive file link or ID right away. To browse your Drive directly with Google Picker, ask me to enable Google Drive OAuth and approve the consent prompt.
            </p>
            <input
              value={driveLink}
              onChange={(e) => setDriveLink(e.target.value)}
              placeholder="Paste Google Drive link or file ID..."
              className="w-full h-10 px-3 rounded-xl bg-[#131314] border border-white/[0.1] text-[13px] text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDriveOpen(false)}
                className="h-9 px-4 rounded-lg bg-white/[0.06] text-[#E3E3E3] text-[12.5px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!driveLink.trim()}
                onClick={attachDriveLink}
                className="h-9 px-4 rounded-lg bg-[#2F6FED] hover:bg-[#3B7BFA] disabled:opacity-40 text-white text-[12.5px] font-medium"
              >
                Attach link
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
