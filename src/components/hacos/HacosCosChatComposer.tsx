/**
 * @file src/components/hacos/HacosCosChatComposer.tsx
 * Upgraded composer mounted strictly inside the existing CEO–Chief of Staff Advisor tab.
 * Supports: auto-grow textarea, Enter/Shift+Enter, stop generation, live mic recording,
 * browser SpeechRecognition dictation (honest language support notices), multi-file upload
 * with XHR progress % and image previews, remove-before-send, SSRF-safe link preview, and
 * mobile-friendly (390x844) layout.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  CircleStop,
  ExternalLink,
  FileAudio,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Image as ImageIcon,
  Link2,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { hacosApi } from '../../lib/hacos/api';
import type { HacosCosAttachment, HacosCosLinkPreview } from '../../types/hacos';

export const COS_LANGUAGE_OPTIONS: Array<{
  value: string;
  label: string;
  speechLocale: string | null;
  note?: string;
}> = [
  { value: 'auto', label: 'Auto Detect', speechLocale: 'en-NG' },
  { value: 'en-NG', label: 'English (Nigeria)', speechLocale: 'en-NG' },
  { value: 'en-US', label: 'English (US)', speechLocale: 'en-US' },
  { value: 'en-GB', label: 'English (UK)', speechLocale: 'en-GB' },
  { value: 'yo-NG', label: 'Yoruba (yo-NG)', speechLocale: 'yo-NG', note: 'Browser dictation support for Yoruba varies by device/browser.' },
  { value: 'ha-NG', label: 'Hausa (ha-NG)', speechLocale: 'ha-NG', note: 'Browser dictation support for Hausa varies by device/browser.' },
  { value: 'ig-NG', label: 'Igbo (ig-NG)', speechLocale: 'ig-NG', note: 'Browser dictation support for Igbo varies by device/browser.' },
  { value: 'pcm', label: 'Nigerian Pidgin (pcm)', speechLocale: null, note: 'Dedicated speech recognition for Nigerian Pidgin is not available in browser APIs or configured server STT.' },
  { value: 'fr-FR', label: 'French (fr-FR)', speechLocale: 'fr-FR' },
  { value: 'es-ES', label: 'Spanish (es-ES)', speechLocale: 'es-ES' },
  { value: 'ar-SA', label: 'Arabic (ar-SA)', speechLocale: 'ar-SA' },
  { value: 'zh-CN', label: 'Chinese (zh-CN)', speechLocale: 'zh-CN' },
];

const BLOCKED_EXTENSIONS = new Set([
  'php', 'php3', 'php4', 'php5', 'php7', 'php8', 'phtml', 'phar',
  'exe', 'dll', 'msi', 'sh', 'bash', 'zsh', 'bat', 'cmd', 'com', 'vbs', 'ps1',
  'js', 'mjs', 'cjs', 'ts', 'html', 'htm', 'xhtml', 'svg', 'svgz', 'xml', 'xsl',
  'asp', 'aspx', 'jsp', 'cgi', 'pl', 'py', 'rb', 'jar', 'apk', 'htaccess', 'env', 'sql',
]);

const ALLOWED_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv',
  'txt', 'md', 'json', 'log',
  'mp3', 'wav', 'm4a', 'ogg', 'webm', 'aac', 'flac',
  'mp4', 'mov',
  'zip',
]);

const MAX_BYTES_BY_EXT: Record<string, number> = {
  mp4: 26214400,
  mov: 26214400,
  webm: 25165824,
  mp3: 20971520,
  wav: 20971520,
  m4a: 20971520,
  ogg: 20971520,
  aac: 20971520,
  flac: 20971520,
  pdf: 15728640,
  zip: 15728640,
};

const DEFAULT_MAX_BYTES = 10485760;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(2)} MB`;
}

function getFileIcon(category: string) {
  switch (category) {
    case 'image':
      return ImageIcon;
    case 'spreadsheet':
      return FileSpreadsheet;
    case 'audio':
      return FileAudio;
    case 'video':
      return FileVideo;
    case 'archive':
      return Archive;
    default:
      return FileText;
  }
}

function validateFileClient(file: File): string | null {
  const name = (file.name || '').toLowerCase();
  if (name.includes('..') || name.includes('\0')) {
    return `${file.name}: unsafe filename rejected.`;
  }
  const parts = name.split('.');
  if (parts.length < 2) {
    return `${file.name}: file must have a supported extension.`;
  }
  for (let i = 1; i < parts.length; i++) {
    if (BLOCKED_EXTENSIONS.has(parts[i])) {
      return `${file.name}: blocked executable/script/markup extension (.${parts[i]}).`;
    }
  }
  const ext = parts[parts.length - 1];
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return `${file.name}: unsupported file type (.${ext}).`;
  }
  if (file.size <= 0) {
    return `${file.name}: file is empty (0 bytes).`;
  }
  const limit = MAX_BYTES_BY_EXT[ext] ?? DEFAULT_MAX_BYTES;
  if (file.size > limit) {
    return `${file.name}: exceeds limit of ${formatBytes(limit)} (got ${formatBytes(file.size)}).`;
  }
  return null;
}

interface PendingUploadItem {
  localId: string;
  name: string;
  size: number;
  previewUrl?: string;
  progress: number;
  status: 'uploading' | 'error';
  error?: string;
}

interface RecordedAudioState {
  blob: Blob;
  url: string;
  durationSec: number;
  mimeType: string;
  filename: string;
}

interface HacosCosChatComposerProps {
  threadId: string;
  chatInput: string;
  setChatInput: React.Dispatch<React.SetStateAction<string>>;
  preferredLanguage: string;
  setPreferredLanguage: (lang: string) => void;
  sendingChat: boolean;
  onStopGenerating: () => void;
  onSend: (opts: {
    text: string;
    attachmentIds: string[];
    submittedUrls: string[];
  }) => Promise<boolean>;
  draftAttachments: HacosCosAttachment[];
  setDraftAttachments: React.Dispatch<React.SetStateAction<HacosCosAttachment[]>>;
  attachedLinks: HacosCosLinkPreview[];
  setAttachedLinks: React.Dispatch<React.SetStateAction<HacosCosLinkPreview[]>>;
}

export function HacosCosChatComposer({
  threadId,
  chatInput,
  setChatInput,
  preferredLanguage,
  setPreferredLanguage,
  sendingChat,
  onStopGenerating,
  onSend,
  draftAttachments,
  setDraftAttachments,
  attachedLinks,
  setAttachedLinks,
}: HacosCosChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Upload & preview state
  const [pendingUploads, setPendingUploads] = useState<PendingUploadItem[]>([]);
  const [localThumbs, setLocalThumbs] = useState<Record<string, string>>({});
  const [isDragOver, setIsDragOver] = useState(false);
  const [composerNotice, setComposerNotice] = useState<{ type: 'info' | 'warning' | 'error' | 'success'; text: string } | null>(null);

  // Link preview state
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkInput, setLinkInput] = useState('');
  const [loadingLink, setLoadingLink] = useState(false);

  // Voice recording (MediaRecorder) state
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordCancelledRef = useRef(false);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordedAudio, setRecordedAudio] = useState<RecordedAudioState | null>(null);
  const [transcribingAudio, setTranscribingAudio] = useState(false);
  const [attachingAudio, setAttachingAudio] = useState(false);

  // Browser Speech-to-Text dictation state
  const recognitionRef = useRef<any>(null);
  const [isDictating, setIsDictating] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');

  // Plus popover menu state
  const [showPlusMenu, setShowPlusMenu] = useState(false);
  const plusMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showPlusMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setShowPlusMenu(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPlusMenu(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [showPlusMenu]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [chatInput]);

  // Clean up object URLs & active media streams on unmount
  useEffect(() => {
    return () => {
      Object.values(localThumbs).forEach(url => URL.revokeObjectURL(url));
      if (recordedAudio?.url) URL.revokeObjectURL(recordedAudio.url);
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach(t => t.stop());
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentLangMeta =
    COS_LANGUAGE_OPTIONS.find(o => o.value === preferredLanguage) ||
    COS_LANGUAGE_OPTIONS.find(o => o.value === 'auto')!;

  const speechApiAvailable =
    typeof window !== 'undefined' &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  const mediaRecorderAvailable =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  // ---- File Upload ----
  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []);
    if (files.length === 0 || !threadId) return;
    setComposerNotice(null);

    const validFiles: File[] = [];
    const clientErrors: string[] = [];

    for (const file of files) {
      const err = validateFileClient(file);
      if (err) {
        clientErrors.push(err);
      } else {
        validFiles.push(file);
      }
    }

    if (clientErrors.length > 0) {
      setComposerNotice({ type: 'error', text: clientErrors.join(' ') });
    }
    if (validFiles.length === 0) return;

    // Upload individually or small batch so each file has crisp progress & error feedback
    for (const file of validFiles.slice(0, 8)) {
      const localId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const isImg = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
      const previewUrl = isImg ? URL.createObjectURL(file) : undefined;

      setPendingUploads(prev => [
        ...prev,
        {
          localId,
          name: file.name,
          size: file.size,
          previewUrl,
          progress: 0,
          status: 'uploading',
        },
      ]);

      try {
        const res = await hacosApi.uploadCosAttachments(
          threadId,
          [file],
          preferredLanguage,
          pct => {
            setPendingUploads(prev =>
              prev.map(p => (p.localId === localId ? { ...p, progress: pct } : p))
            );
          }
        );

        setPendingUploads(prev => prev.filter(p => p.localId !== localId));

        if (res.attachments && res.attachments.length > 0) {
          const uploaded = res.attachments[0];
          if (previewUrl) {
            setLocalThumbs(prev => ({ ...prev, [uploaded.id]: previewUrl }));
          }
          setDraftAttachments(prev => [...prev, uploaded]);

          if (uploaded.extraction_status === 'partial' && uploaded.metadata?.capability_note) {
            setComposerNotice({
              type: 'warning',
              text: `${uploaded.original_filename}: ${uploaded.metadata.capability_note}`,
            });
          } else if (uploaded.extraction_status === 'failed') {
            setComposerNotice({
              type: 'error',
              text: `${uploaded.original_filename}: ${uploaded.error_message || 'Backend processing failed.'}`,
            });
          } else {
            setComposerNotice({
              type: 'success',
              text: `${uploaded.original_filename} uploaded and processed by backend (${uploaded.extraction_status}).`,
            });
          }
        } else if (res.errors?.length) {
          if (previewUrl) URL.revokeObjectURL(previewUrl);
          setComposerNotice({
            type: 'error',
            text: res.errors.map(e => `${e.filename}: ${e.error}`).join(' '),
          });
        }
      } catch (err: any) {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        const msg = err?.message || 'Upload failed on server.';
        setPendingUploads(prev =>
          prev.map(p =>
            p.localId === localId ? { ...p, status: 'error', error: msg, progress: 0 } : p
          )
        );
        setComposerNotice({ type: 'error', text: `${file.name}: ${msg}` });
      }
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleRemoveDraftAttachment = async (attId: string) => {
    setComposerNotice(null);
    try {
      await hacosApi.deleteCosAttachment(attId);
      setDraftAttachments(prev => prev.filter(a => a.id !== attId));
      setLocalThumbs(prev => {
        const next = { ...prev };
        if (next[attId]) {
          URL.revokeObjectURL(next[attId]);
          delete next[attId];
        }
        return next;
      });
    } catch (err: any) {
      setComposerNotice({
        type: 'error',
        text: err?.message || 'Could not remove draft attachment.',
      });
    }
  };

  // ---- Link Preview ----
  const handlePreviewLink = async () => {
    const raw = linkInput.trim();
    if (!raw) return;
    if (!/^https?:\/\//i.test(raw)) {
      setComposerNotice({
        type: 'error',
        text: 'Only http:// and https:// URLs are permitted.',
      });
      return;
    }
    if (attachedLinks.some(l => l.url === raw || l.original_url === raw)) {
      setComposerNotice({ type: 'info', text: 'That link is already attached to this message.' });
      return;
    }
    if (attachedLinks.length >= 3) {
      setComposerNotice({ type: 'warning', text: 'Maximum 3 links per message.' });
      return;
    }

    setLoadingLink(true);
    setComposerNotice(null);
    try {
      const res = await hacosApi.previewCosLink(threadId, raw);
      if (res.ok) {
        setAttachedLinks(prev => [...prev, res]);
        setLinkInput('');
        setShowLinkInput(false);
        setComposerNotice({
          type: 'success',
          text: `Link retrieved safely from ${res.domain || raw}. It will be read by Chief of Staff when sent.`,
        });
      } else {
        setComposerNotice({
          type: 'error',
          text: res.error || 'Link could not be retrieved safely.',
        });
      }
    } catch (err: any) {
      setComposerNotice({
        type: 'error',
        text: err?.message || 'Link preview request failed.',
      });
    } finally {
      setLoadingLink(false);
    }
  };

  // ---- Browser Dictation (Web Speech API) ----
  const startDictation = () => {
    if (!speechApiAvailable) {
      setComposerNotice({
        type: 'warning',
        text: 'Browser Speech-to-Text dictation is not supported in this browser. Use Live Audio Recording below to upload or attempt server transcription.',
      });
      return;
    }
    if (!currentLangMeta.speechLocale) {
      setComposerNotice({
        type: 'warning',
        text: currentLangMeta.note || `Browser dictation is not available for ${currentLangMeta.label}.`,
      });
      return;
    }

    setComposerNotice(null);
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    try {
      const recognition = new SpeechRec();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = currentLangMeta.speechLocale;

      recognition.onstart = () => {
        setIsDictating(true);
        setInterimTranscript('');
        if (currentLangMeta.note) {
          setComposerNotice({ type: 'info', text: currentLangMeta.note });
        }
      };

      recognition.onresult = (event: any) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const piece = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalChunk += piece;
          } else {
            interimChunk += piece;
          }
        }
        if (finalChunk.trim()) {
          setChatInput(prev => (prev.trim() ? `${prev.trim()} ${finalChunk.trim()}` : finalChunk.trim()));
        }
        setInterimTranscript(interimChunk.trim());
      };

      recognition.onerror = (event: any) => {
        const code = event?.error || 'unknown';
        let msg = `Dictation stopped (${code}).`;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          msg = 'Microphone permission was denied. Allow microphone access in your browser settings and try again.';
        } else if (code === 'language-not-supported') {
          msg = `This browser does not support speech recognition for ${currentLangMeta.label}. Your selected language was not silently changed.`;
        } else if (code === 'no-speech') {
          msg = 'No speech detected. Check your microphone and speak clearly.';
        }
        setComposerNotice({ type: 'warning', text: msg });
        setIsDictating(false);
        setInterimTranscript('');
      };

      recognition.onend = () => {
        setIsDictating(false);
        setInterimTranscript('');
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err: any) {
      setComposerNotice({
        type: 'error',
        text: err?.message || 'Unable to start browser speech recognition.',
      });
      setIsDictating(false);
    }
  };

  const stopDictation = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    setIsDictating(false);
    setInterimTranscript('');
  };

  const cancelDictation = () => {
    try {
      recognitionRef.current?.abort();
    } catch {
      // ignore
    }
    setIsDictating(false);
    setInterimTranscript('');
    setComposerNotice({ type: 'info', text: 'Dictation cancelled.' });
  };

  // ---- Live Audio Recording (MediaRecorder) ----
  const startAudioRecording = async () => {
    if (!mediaRecorderAvailable) {
      setComposerNotice({
        type: 'warning',
        text: 'Live microphone recording (MediaRecorder) is unavailable in this browser or context (requires HTTPS).',
      });
      return;
    }
    if (recordedAudio?.url) {
      URL.revokeObjectURL(recordedAudio.url);
      setRecordedAudio(null);
    }
    setComposerNotice(null);
    recordCancelledRef.current = false;
    recordChunksRef.current = [];
    setRecordSeconds(0);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      const mimeType =
        preferredTypes.find(t => {
          try {
            return MediaRecorder.isTypeSupported(t);
          } catch {
            return false;
          }
        }) || '';

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = e => {
        if (e.data && e.data.size > 0) {
          recordChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        stream.getTracks().forEach(t => t.stop());
        mediaStreamRef.current = null;
        setIsRecordingAudio(false);

        if (recordCancelledRef.current) {
          recordChunksRef.current = [];
          setComposerNotice({ type: 'info', text: 'Voice recording cancelled.' });
          return;
        }

        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const ext = finalMime.includes('ogg') ? 'ogg' : finalMime.includes('mp4') ? 'm4a' : 'webm';
        const blob = new Blob(recordChunksRef.current, { type: finalMime });
        if (blob.size <= 0) {
          setComposerNotice({ type: 'warning', text: 'No audio data was captured.' });
          return;
        }
        const url = URL.createObjectURL(blob);
        setRecordedAudio(prev => {
          if (prev?.url) URL.revokeObjectURL(prev.url);
          return {
            blob,
            url,
            durationSec: recordSeconds,
            mimeType: finalMime,
            filename: `ceo-voice-${Date.now()}.${ext}`,
          };
        });
      };

      recorder.start(250);
      setIsRecordingAudio(true);
      const started = Date.now();
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds(Math.max(1, Math.floor((Date.now() - started) / 1000)));
      }, 500);
    } catch (err: any) {
      setComposerNotice({
        type: 'error',
        text:
          err?.name === 'NotAllowedError'
            ? 'Microphone permission denied. Please grant access to record audio.'
            : err?.message || 'Unable to access microphone.',
      });
      setIsRecordingAudio(false);
    }
  };

  const stopAudioRecording = () => {
    recordCancelledRef.current = false;
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {
      setIsRecordingAudio(false);
    }
  };

  const cancelAudioRecording = () => {
    recordCancelledRef.current = true;
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      } else {
        setIsRecordingAudio(false);
      }
    } catch {
      setIsRecordingAudio(false);
    }
  };

  const discardRecordedAudio = () => {
    if (recordedAudio?.url) URL.revokeObjectURL(recordedAudio.url);
    setRecordedAudio(null);
  };

  const handleTranscribeRecordingOnServer = async () => {
    if (!recordedAudio || !threadId) return;
    setTranscribingAudio(true);
    setComposerNotice(null);
    try {
      const res = await hacosApi.transcribeCosAudio(
        threadId,
        recordedAudio.blob,
        preferredLanguage,
        recordedAudio.filename
      );
      if (res.ok && res.transcript) {
        setChatInput(prev =>
          prev.trim() ? `${prev.trim()}\n${res.transcript!.trim()}` : res.transcript!.trim()
        );
        setComposerNotice({
          type: 'success',
          text: `Audio transcribed by ${res.provider_used || 'server STT'}. Review/edit before sending.`,
        });
      } else {
        setComposerNotice({
          type: 'warning',
          text: `[${res.code || 'STT_UNAVAILABLE'}] ${res.message || 'Server transcription unavailable.'}`,
        });
      }
    } catch (err: any) {
      setComposerNotice({
        type: 'error',
        text: err?.message || 'Transcription request failed.',
      });
    } finally {
      setTranscribingAudio(false);
    }
  };

  const handleAttachRecordedAudio = async () => {
    if (!recordedAudio || !threadId) return;
    setAttachingAudio(true);
    try {
      const file = new File([recordedAudio.blob], recordedAudio.filename, {
        type: recordedAudio.mimeType || 'audio/webm',
      });
      await handleFilesSelected([file]);
      discardRecordedAudio();
    } finally {
      setAttachingAudio(false);
    }
  };

  // ---- Submit ----
  const isUploading = pendingUploads.some(p => p.status === 'uploading');
  const canSubmit =
    !sendingChat &&
    !isUploading &&
    (chatInput.trim().length > 0 || draftAttachments.length > 0 || attachedLinks.length > 0);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!canSubmit) return;

    const attachmentIds = draftAttachments.map(a => a.id);
    const submittedUrls = attachedLinks.map(l => l.url || l.original_url || '').filter(Boolean);
    const ok = await onSend({
      text: chatInput.trim(),
      attachmentIds,
      submittedUrls,
    });
    if (ok) {
      setComposerNotice(null);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div
      className={`pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5 transition ${
        isDragOver ? 'ring-2 ring-indigo-500 rounded-xl bg-indigo-50/40 dark:bg-indigo-500/10 p-2' : ''
      }`}
      onDragOver={e => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={e => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          handleFilesSelected(e.dataTransfer.files);
        }
      }}
    >
      {/* Honest notice / error / capability banner */}
      {composerNotice && (
        <div
          className={`p-2.5 rounded-xl border text-[11px] flex items-start justify-between gap-2 ${
            composerNotice.type === 'error'
              ? 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-800 dark:text-red-300'
              : composerNotice.type === 'warning'
              ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200'
              : composerNotice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
              : 'bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-800 dark:text-indigo-200'
          }`}
        >
          <div className="flex items-start gap-1.5 min-w-0">
            {composerNotice.type === 'success' ? (
              <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            )}
            <span className="break-words">{composerNotice.text}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setComposerNotice(null)}
            className="p-0.5 hover:opacity-75 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Pending Upload Progress Bars */}
      {pendingUploads.length > 0 && (
        <div className="space-y-1.5">
          {pendingUploads.map(up => (
            <div
              key={up.localId}
              className="p-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] flex items-center gap-2.5"
            >
              {up.previewUrl ? (
                <img
                  src={up.previewUrl}
                  alt={up.name}
                  className="w-9 h-9 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <Upload className="w-4 h-4 text-indigo-500 shrink-0" />
              )}
              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">{up.name}</span>
                  <span className="text-[10px] font-mono text-slate-500 shrink-0">
                    {up.status === 'error' ? 'Failed' : `${up.progress}%`}
                  </span>
                </div>
                {up.status === 'uploading' ? (
                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 transition-all duration-150"
                      style={{ width: `${up.progress}%` }}
                    />
                  </div>
                ) : (
                  <p className="text-[10px] text-red-600 dark:text-red-400 truncate">{up.error}</p>
                )}
              </div>
              {up.status === 'error' && (
                <button
                  type="button"
                  onClick={() => setPendingUploads(prev => prev.filter(p => p.localId !== up.localId))}
                  className="p-1 text-slate-400 hover:text-red-600"
                  aria-label="Remove failed upload"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Backend-Confirmed Draft Attachments */}
      {draftAttachments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {draftAttachments.map(att => {
            const Icon = getFileIcon(att.file_category);
            const thumb = localThumbs[att.id];
            const statusStyle =
              att.extraction_status === 'ready'
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                : att.extraction_status === 'partial'
                ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                : 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300';
            return (
              <div
                key={att.id}
                className="flex items-center gap-2 p-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] max-w-full"
              >
                {thumb ? (
                  <img
                    src={thumb}
                    alt={att.original_filename}
                    className="w-9 h-9 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-white truncate max-w-[160px] sm:max-w-[220px]">
                    {att.original_filename}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                    <span>{formatBytes(att.size_bytes)}</span>
                    <span className={`px-1.5 py-0.5 rounded font-semibold uppercase ${statusStyle}`}>
                      {att.extraction_status}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveDraftAttachment(att.id)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10 shrink-0"
                  title="Remove attachment"
                  aria-label={`Remove ${att.original_filename}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Attached Link Previews */}
      {attachedLinks.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {attachedLinks.map(lnk => (
            <div
              key={lnk.url}
              className="flex items-start gap-2 p-2 rounded-xl bg-indigo-50/60 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 text-[11px] max-w-full"
            >
              <ExternalLink className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="font-semibold text-slate-900 dark:text-white truncate max-w-[220px]">
                  {lnk.title || lnk.domain || lnk.url}
                </p>
                <p className="text-[10px] text-slate-500 truncate max-w-[220px]">
                  {lnk.domain} {lnk.http_status ? `• HTTP ${lnk.http_status}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAttachedLinks(prev => prev.filter(l => l.url !== lnk.url))}
                className="p-1 text-slate-400 hover:text-red-600 shrink-0"
                aria-label="Remove link"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Link URL Input Drawer */}
      {showLinkInput && (
        <div className="flex flex-col sm:flex-row gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
          <input
            type="url"
            value={linkInput}
            onChange={e => setLinkInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handlePreviewLink();
              }
            }}
            placeholder="https://example.com/article"
            className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs min-h-[40px]"
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loadingLink || !linkInput.trim()}
              onClick={handlePreviewLink}
              className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 min-h-[40px]"
            >
              {loadingLink ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
              <span>Preview Link</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowLinkInput(false);
                setLinkInput('');
              }}
              className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs min-h-[40px]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Active Dictation Bar */}
      {isDictating && (
        <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-300 dark:border-indigo-500/40 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
            <span className="font-semibold text-indigo-900 dark:text-indigo-200">
              Dictating ({currentLangMeta.label})...
            </span>
            {interimTranscript && (
              <span className="text-slate-600 dark:text-slate-300 italic truncate max-w-[200px]">
                “{interimTranscript}”
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={stopDictation}
              className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold"
            >
              Stop
            </button>
            <button
              type="button"
              onClick={cancelDictation}
              className="px-2.5 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-500/40 text-[11px] font-semibold text-indigo-900 dark:text-indigo-200"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Live Audio Recording Bar */}
      {isRecordingAudio && (
        <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-300 dark:border-red-500/40 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse" />
            <span className="font-semibold text-red-900 dark:text-red-200 tabular-nums">
              Recording Voice Note — {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, '0')}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={stopAudioRecording}
              className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold flex items-center gap-1"
            >
              <Square className="w-3 h-3" />
              <span>Stop</span>
            </button>
            <button
              type="button"
              onClick={cancelAudioRecording}
              className="px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-500/40 text-red-800 dark:text-red-200 text-[11px] font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Recorded Voice Note Review Bar */}
      {recordedAudio && !isRecordingAudio && (
        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              <FileAudio className="w-4 h-4 text-indigo-500" />
              <span>Voice Note Ready ({formatBytes(recordedAudio.blob.size)})</span>
            </span>
            <button
              type="button"
              onClick={discardRecordedAudio}
              className="text-slate-500 hover:text-red-600 flex items-center gap-1 text-[11px]"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Discard</span>
            </button>
          </div>
          <audio src={recordedAudio.url} controls className="w-full h-9" />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={transcribingAudio}
              onClick={handleTranscribeRecordingOnServer}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1.5"
            >
              {transcribingAudio && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>Transcribe on Server</span>
            </button>
            <button
              type="button"
              disabled={attachingAudio}
              onClick={handleAttachRecordedAudio}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold flex items-center gap-1.5"
            >
              {attachingAudio && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>Attach Audio File</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Pill Composer Matching Executive Layout */}
      <form
        onSubmit={handleSubmit}
        className="rounded-[26px] bg-white dark:bg-[#1f1f21] border border-slate-200 dark:border-[#343438] shadow-sm transition focus-within:border-slate-400 dark:focus-within:border-[#4b4b52] focus-within:ring-2 focus-within:ring-indigo-500/15"
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.md,.json,.log,.mp3,.wav,.m4a,.ogg,.webm,.aac,.flac,.mp4,.mov,.zip"
          className="hidden"
          onChange={e => {
            if (e.target.files) handleFilesSelected(e.target.files);
          }}
        />

        <textarea
          ref={textareaRef}
          rows={2}
          value={chatInput}
          onChange={e => setChatInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={sendingChat}
          placeholder="Ask Chief of Staff anything, request an audit, or attach files..."
          className="w-full px-5 pt-4 pb-2 bg-transparent border-0 text-sm sm:text-[15px] leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-[#8b8b90] resize-none focus:outline-none min-h-[58px] max-h-[180px]"
        />

        <div className="px-3 pb-3 pt-1 flex items-center justify-between gap-2">
          {/* Left: Circular + Popover Menu */}
          <div ref={plusMenuRef} className="relative shrink-0">
            <button
              type="button"
              disabled={sendingChat || isUploading}
              onClick={() => setShowPlusMenu(v => !v)}
              aria-label="Open attachments and tools menu"
              aria-expanded={showPlusMenu}
              title="Attach files, add web link, or record voice note"
              className={`w-10 h-10 rounded-full flex items-center justify-center transition disabled:opacity-50 ${
                showPlusMenu || showLinkInput || isRecordingAudio
                  ? 'bg-slate-200 dark:bg-[#3f3f44] text-slate-900 dark:text-white'
                  : 'bg-slate-100 dark:bg-[#323236] hover:bg-slate-200 dark:hover:bg-[#3e3e43] text-slate-700 dark:text-slate-200'
              }`}
            >
              <Plus className={`w-5 h-5 transition-transform duration-150 ${showPlusMenu ? 'rotate-45' : ''}`} />
            </button>

            {showPlusMenu && (
              <div
                role="menu"
                className="absolute bottom-12 left-0 z-30 w-56 rounded-2xl bg-white dark:bg-[#26262a] border border-slate-200 dark:border-[#3c3c42] shadow-xl p-1.5 space-y-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowPlusMenu(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-[#34343a] text-left text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-2.5"
                >
                  <Paperclip className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                  <span>Attach File</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowPlusMenu(false);
                    setShowLinkInput(true);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-[#34343a] text-left text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-2.5"
                >
                  <Link2 className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                  <span>Add Web Link</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowPlusMenu(false);
                    if (isRecordingAudio) {
                      stopAudioRecording();
                    } else {
                      startAudioRecording();
                    }
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-[#34343a] text-left text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-2.5"
                >
                  <FileAudio className={`w-4 h-4 shrink-0 ${isRecordingAudio ? 'text-red-500' : 'text-slate-500 dark:text-slate-300'}`} />
                  <span>{isRecordingAudio ? 'Stop Voice Recording' : 'Record Voice Note'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Right Cluster: Subtle Language Selector + Circular Mic + Circular Stop/Send */}
          <div className="flex items-center gap-2 min-w-0">
            <div className="relative flex items-center min-w-0">
              <select
                value={preferredLanguage}
                onChange={e => setPreferredLanguage(e.target.value)}
                aria-label="Conversation and dictation language"
                className="appearance-none bg-transparent hover:bg-slate-100 dark:hover:bg-[#2c2c30] rounded-full min-h-[40px] pl-3 pr-6 py-1.5 text-xs sm:text-[13px] font-medium text-slate-600 dark:text-[#a6a6ac] focus:outline-none focus:ring-2 focus:ring-indigo-500/30 cursor-pointer max-w-[132px] truncate"
              >
                {COS_LANGUAGE_OPTIONS.map(opt => (
                  <option
                    key={opt.value}
                    value={opt.value}
                    className="bg-white dark:bg-[#26262a] text-slate-900 dark:text-slate-100"
                  >
                    {opt.value === 'auto' ? 'Default' : opt.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 dark:text-[#8f8f95] pointer-events-none -ml-5 shrink-0" />
            </div>

            <button
              type="button"
              disabled={sendingChat}
              onClick={isDictating ? stopDictation : startDictation}
              aria-label={isDictating ? 'Stop voice dictation' : 'Start voice dictation'}
              title={
                speechApiAvailable
                  ? isDictating
                    ? 'Stop voice dictation'
                    : `Voice dictation (${currentLangMeta.label})`
                  : 'Browser dictation unavailable on this device — use + > Record Voice Note'
              }
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition disabled:opacity-50 ${
                isDictating
                  ? 'bg-red-600 text-white animate-pulse'
                  : 'bg-slate-100 dark:bg-[#323236] hover:bg-slate-200 dark:hover:bg-[#3e3e43] text-slate-700 dark:text-slate-200'
              }`}
            >
              {isDictating ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            {sendingChat ? (
              <button
                type="button"
                onClick={onStopGenerating}
                aria-label="Stop generating"
                title="Stop generating"
                className="w-10 h-10 rounded-full bg-slate-900 dark:bg-white text-white dark:text-[#111113] hover:opacity-90 flex items-center justify-center shrink-0 transition shadow-sm"
              >
                <CircleStop className="w-5 h-5" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canSubmit}
                aria-label="Send message"
                title="Send message"
                className="w-10 h-10 rounded-full bg-slate-900 dark:bg-white text-white dark:text-[#111113] hover:opacity-90 disabled:opacity-35 flex items-center justify-center shrink-0 transition shadow-sm"
              >
                <ArrowUp className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
