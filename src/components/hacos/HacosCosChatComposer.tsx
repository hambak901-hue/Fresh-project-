/**
 * @file src/components/hacos/HacosCosChatComposer.tsx
 * Upgraded CEO–Chief of Staff composer:
 * - Hardened no-refresh Send flow (explicit button click + safe IME Enter handling + noValidate form)
 * - Honest Android/Chrome microphone permission flow (Permissions API + getUserMedia pre-flight)
 * - Live Camera capture modal + native Android camera fallback
 * - Categorized native pickers (Photos/Gallery, Take Photo, Video, Documents, Audio, Voice Note, Link)
 * - Multi-file XHR upload progress, previews, remove-before-send, and >=44px mobile touch targets.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowUp,
  AudioLines,
  Camera,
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
import {
  formatMediaError,
  isAndroidDevice,
  openAndroidAppSettings,
  queryMediaPermissionState,
  requestMediaStream,
  stopMediaStream,
} from '../../lib/hacos/mediaPermissions';
import type { HacosCosAttachment, HacosCosLinkPreview } from '../../types/hacos';
import { HacosCosCameraModal } from './HacosCosCameraModal';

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

interface NoticeState {
  type: 'info' | 'warning' | 'error' | 'success';
  title?: string;
  text: string;
  instructions?: string[];
  canOpenSettings?: boolean;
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
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const cameraFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const submitInFlightRef = useRef(false);

  // Upload & preview state
  const [pendingUploads, setPendingUploads] = useState<PendingUploadItem[]>([]);
  const [localThumbs, setLocalThumbs] = useState<Record<string, string>>({});
  const [isDragOver, setIsDragOver] = useState(false);
  const [composerNotice, setComposerNotice] = useState<NoticeState | null>(null);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);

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
  const [requestingMic, setRequestingMic] = useState(false);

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
      stopMediaStream(mediaStreamRef.current);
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
      setComposerNotice({ type: 'error', title: 'File skipped', text: clientErrors.join(' ') });
    }
    if (validFiles.length === 0) return;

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
              title: 'Attached with limited extraction',
              text: `${uploaded.original_filename}: ${uploaded.metadata.capability_note}`,
            });
          } else if (uploaded.extraction_status === 'failed') {
            setComposerNotice({
              type: 'error',
              title: 'Processing issue',
              text: `${uploaded.original_filename}: ${uploaded.error_message || 'Backend processing failed.'}`,
            });
          } else {
            setComposerNotice({
              type: 'success',
              text: `${uploaded.original_filename} ready to send.`,
            });
          }
        } else if (res.errors?.length) {
          if (previewUrl) URL.revokeObjectURL(previewUrl);
          setComposerNotice({
            type: 'error',
            title: 'Upload rejected',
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
        setComposerNotice({ type: 'error', title: 'Upload failed', text: `${file.name}: ${msg}` });
      }
    }

    [imageInputRef, cameraFallbackInputRef, videoInputRef, audioInputRef, docInputRef].forEach(r => {
      if (r.current) r.current.value = '';
    });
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
          text: `Link retrieved safely from ${res.domain || raw}.`,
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

  // ---- Browser Dictation (Pre-flight getUserMedia so Android Chrome registers permission) ----
  const startDictation = async () => {
    if (!speechApiAvailable) {
      setComposerNotice({
        type: 'warning',
        title: 'Live dictation unavailable',
        text: 'Your browser does not support Speech-to-Text dictation. Use "+ → Record Voice Note" to record audio instead.',
      });
      return;
    }
    if (!currentLangMeta.speechLocale) {
      setComposerNotice({
        type: 'warning',
        title: 'Language dictation unavailable',
        text: currentLangMeta.note || `Browser dictation is not available for ${currentLangMeta.label}.`,
      });
      return;
    }

    setComposerNotice(null);
    const priorState = await queryMediaPermissionState('microphone');

    // Only run getUserMedia pre-flight when permission is not already granted,
    // so Android Chrome registers site permission without needlessly locking the audio HAL.
    if (priorState !== 'granted') {
      setRequestingMic(true);
      const micPerm = await requestMediaStream('microphone');
      setRequestingMic(false);
      if (!micPerm.ok) {
        setComposerNotice({
          type: 'error',
          title: micPerm.title,
          text: micPerm.message,
          instructions: micPerm.instructions,
          canOpenSettings: micPerm.canOpenSettings,
        });
        return;
      }
      // Release the probe stream so SpeechRecognition can bind the mic cleanly on Android
      stopMediaStream(micPerm.stream);
      if (isAndroidDevice()) {
        await new Promise(resolve => window.setTimeout(resolve, 220));
      }
    }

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

      recognition.onerror = async (event: any) => {
        const code = event?.error || 'unknown';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          const state = await queryMediaPermissionState('microphone');
          const formatted = formatMediaError('microphone', { name: code }, state);
          setComposerNotice({
            type: 'error',
            title: formatted.title,
            text: formatted.message,
            instructions: formatted.instructions,
            canOpenSettings: formatted.canOpenSettings,
          });
        } else if (code === 'language-not-supported') {
          setComposerNotice({
            type: 'warning',
            text: `This browser does not support speech recognition for ${currentLangMeta.label}. Your selected language was not silently changed.`,
          });
        } else if (code === 'no-speech') {
          setComposerNotice({
            type: 'info',
            text: 'No speech detected. Check your microphone and speak clearly.',
          });
        } else {
          setComposerNotice({ type: 'warning', text: `Dictation stopped (${code}).` });
        }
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
        title: 'Dictation error',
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
    if (recordedAudio?.url) {
      URL.revokeObjectURL(recordedAudio.url);
      setRecordedAudio(null);
    }
    setComposerNotice(null);
    recordCancelledRef.current = false;
    recordChunksRef.current = [];
    setRecordSeconds(0);

    setRequestingMic(true);
    const micPerm = await requestMediaStream('microphone');
    setRequestingMic(false);

    if (!micPerm.ok || !micPerm.stream) {
      setComposerNotice({
        type: 'error',
        title: micPerm.title,
        text: micPerm.message,
        instructions: micPerm.instructions,
        canOpenSettings: micPerm.canOpenSettings,
      });
      setIsRecordingAudio(false);
      return;
    }

    if (typeof MediaRecorder === 'undefined') {
      stopMediaStream(micPerm.stream);
      setComposerNotice({
        type: 'warning',
        title: 'Audio recording unsupported',
        text: 'This browser does not support in-page audio recording. You can attach an audio file from your device instead.',
      });
      return;
    }

    const stream = micPerm.stream;
    mediaStreamRef.current = stream;

    try {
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
        stopMediaStream(stream);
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
      stopMediaStream(stream);
      mediaStreamRef.current = null;
      const formatted = formatMediaError('microphone', err);
      setComposerNotice({
        type: 'error',
        title: formatted.title,
        text: formatted.message,
        instructions: formatted.instructions,
        canOpenSettings: formatted.canOpenSettings,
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
          text: `Audio transcribed by ${res.provider_used || 'server STT'}. Review before sending.`,
        });
      } else {
        setComposerNotice({
          type: 'warning',
          text: res.message || 'Server transcription is currently unavailable. You can still attach the audio file.',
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

  // ---- Hardened No-Refresh Submit ----
  const isUploading = pendingUploads.some(p => p.status === 'uploading');
  const canSubmit =
    !sendingChat &&
    !isUploading &&
    (chatInput.trim().length > 0 || draftAttachments.length > 0 || attachedLinks.length > 0);

  const handleSubmit = async (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!canSubmit || submitInFlightRef.current) return;
    submitInFlightRef.current = true;

    try {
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
    } catch (err: any) {
      setComposerNotice({
        type: 'error',
        title: 'Message could not be sent',
        text: err?.message || 'An unexpected error occurred while sending your message. Your draft has been kept.',
      });
    } finally {
      submitInFlightRef.current = false;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      void handleSubmit();
    }
  };

  return (
    <div
      className={`space-y-2.5 transition ${
        isDragOver ? 'ring-2 ring-indigo-500 rounded-2xl bg-indigo-50/40 dark:bg-indigo-500/10 p-2' : ''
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
          void handleFilesSelected(e.dataTransfer.files);
        }
      }}
    >
      {/* Categorized Hidden File Inputs for reliable Android gallery/camera/file chooser */}
      <input
        ref={imageInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/gif,image/*"
        className="hidden"
        onChange={e => e.target.files && void handleFilesSelected(e.target.files)}
      />
      <input
        ref={cameraFallbackInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={e => e.target.files && void handleFilesSelected(e.target.files)}
      />
      <input
        ref={videoInputRef}
        type="file"
        multiple
        accept="video/mp4,video/quicktime,video/webm,video/*"
        className="hidden"
        onChange={e => e.target.files && void handleFilesSelected(e.target.files)}
      />
      <input
        ref={audioInputRef}
        type="file"
        multiple
        accept="audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/webm,audio/aac,audio/flac,audio/*"
        className="hidden"
        onChange={e => e.target.files && void handleFilesSelected(e.target.files)}
      />
      <input
        ref={docInputRef}
        type="file"
        multiple
        accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.md,.json,.log,.zip"
        className="hidden"
        onChange={e => e.target.files && void handleFilesSelected(e.target.files)}
      />

      {/* Camera Capture Modal */}
      <HacosCosCameraModal
        open={cameraModalOpen}
        onClose={() => setCameraModalOpen(false)}
        onCaptured={file => void handleFilesSelected([file])}
        onFallbackNativeCamera={() => cameraFallbackInputRef.current?.click()}
      />

      {/* Honest Notice / Permission Guidance Banner */}
      {composerNotice && (
        <div
          role={composerNotice.type === 'error' ? 'alert' : 'status'}
          className={`p-3 rounded-xl border text-xs flex items-start justify-between gap-2.5 ${
            composerNotice.type === 'error'
              ? 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-900 dark:text-red-200'
              : composerNotice.type === 'warning'
              ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200'
              : composerNotice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
              : 'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0">
            {composerNotice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            )}
            <div className="space-y-1 min-w-0">
              {composerNotice.title && <p className="font-semibold">{composerNotice.title}</p>}
              <p className="break-words leading-relaxed">{composerNotice.text}</p>
              {composerNotice.instructions && composerNotice.instructions.length > 0 && (
                <ol className="list-decimal pl-4 space-y-0.5 text-[11px] opacity-90 pt-0.5">
                  {composerNotice.instructions.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
              )}
              {composerNotice.canOpenSettings && (
                <button
                  type="button"
                  onClick={() => openAndroidAppSettings()}
                  className="mt-2 inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-semibold hover:opacity-90"
                >
                  Open App Settings
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setComposerNotice(null)}
            className="p-1 hover:opacity-75 shrink-0 min-w-[32px] min-h-[32px] flex items-center justify-center"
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
              className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs flex items-center gap-2.5"
            >
              {up.previewUrl ? (
                <img
                  src={up.previewUrl}
                  alt={up.name}
                  className="w-9 h-9 rounded-lg object-cover shrink-0"
                />
              ) : (
                <Upload className="w-4 h-4 text-indigo-500 shrink-0" />
              )}
              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{up.name}</span>
                  <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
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
                  <p className="text-[11px] text-red-600 dark:text-red-400 truncate">{up.error}</p>
                )}
              </div>
              {up.status === 'error' && (
                <button
                  type="button"
                  onClick={() => setPendingUploads(prev => prev.filter(p => p.localId !== up.localId))}
                  className="p-1.5 text-slate-400 hover:text-red-600"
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
            return (
              <div
                key={att.id}
                className="flex items-center gap-2 p-2 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs max-w-full"
              >
                {thumb ? (
                  <img src={thumb} alt={att.original_filename} className="w-9 h-9 rounded-lg object-cover shrink-0" />
                ) : (
                  <div className="w-8 h-8 rounded-lg bg-white dark:bg-slate-900 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 dark:text-white truncate max-w-[160px] sm:max-w-[220px]">
                    {att.original_filename}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {formatBytes(att.size_bytes)} · {att.extraction_status}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRemoveDraftAttachment(att.id)}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-white/70 dark:hover:bg-slate-900 shrink-0 min-w-[32px] min-h-[32px] flex items-center justify-center"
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
              className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs max-w-full"
            >
              <ExternalLink className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <div className="min-w-0">
                <p className="font-medium text-slate-900 dark:text-white truncate max-w-[200px]">
                  {lnk.title || lnk.domain || lnk.url}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                  {lnk.domain}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAttachedLinks(prev => prev.filter(l => l.url !== lnk.url))}
                className="p-1 text-slate-500 hover:text-red-600 shrink-0"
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
        <div className="flex flex-col sm:flex-row gap-2 p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
          <input
            type="url"
            value={linkInput}
            onChange={e => setLinkInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                void handlePreviewLink();
              }
            }}
            placeholder="https://example.com/report"
            className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm min-h-[44px]"
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loadingLink || !linkInput.trim()}
              onClick={() => void handlePreviewLink()}
              className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5"
            >
              {loadingLink ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
              <span>Add Link</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowLinkInput(false);
                setLinkInput('');
              }}
              className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Active Dictation Bar */}
      {isDictating && (
        <div className="p-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-red-600 animate-pulse shrink-0" />
            <span className="font-medium text-slate-900 dark:text-white">
              Listening ({currentLangMeta.label})
            </span>
            {interimTranscript && (
              <span className="text-slate-500 dark:text-slate-300 italic truncate max-w-[200px]">
                “{interimTranscript}”
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={stopDictation}
              className="min-h-[36px] px-3 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold"
            >
              Done
            </button>
            <button
              type="button"
              onClick={cancelDictation}
              className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-600 text-xs"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Live Audio Recording Bar */}
      {isRecordingAudio && (
        <div className="p-2.5 rounded-2xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-red-600 animate-pulse" />
            <span className="font-medium text-red-900 dark:text-red-200 tabular-nums">
              Recording {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, '0')}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={stopAudioRecording}
              className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Square className="w-3 h-3" />
              <span>Stop</span>
            </button>
            <button
              type="button"
              onClick={cancelAudioRecording}
              className="min-h-[36px] px-2.5 rounded-lg border border-red-200 dark:border-red-500/40 text-red-800 dark:text-red-200 text-xs"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Recorded Voice Note Review Bar */}
      {recordedAudio && !isRecordingAudio && (
        <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              <FileAudio className="w-4 h-4 text-indigo-500" />
              <span>Voice Note ({formatBytes(recordedAudio.blob.size)})</span>
            </span>
            <button
              type="button"
              onClick={discardRecordedAudio}
              className="text-slate-500 hover:text-red-600 flex items-center gap-1 text-xs min-h-[36px] px-2"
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
              onClick={() => void handleTranscribeRecordingOnServer()}
              className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5"
            >
              {transcribingAudio && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Transcribe Text</span>
            </button>
            <button
              type="button"
              disabled={attachingAudio}
              onClick={() => void handleAttachRecordedAudio()}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5"
            >
              {attachingAudio && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Attach Audio</span>
            </button>
          </div>
        </div>
      )}

      {/* Minimal Single-Row Pill Composer — Hardened Against Accidental Page Refresh */}
      <form
        noValidate
        action="javascript:void(0)"
        onSubmit={e => void handleSubmit(e)}
        className="rounded-[28px] bg-slate-100 dark:bg-[#1e1f22] border border-slate-200 dark:border-white/10 px-2 py-1.5 flex items-end gap-1.5 shadow-sm transition focus-within:border-slate-400 dark:focus-within:border-white/25"
      >
        {/* Left: + Attachments & Tools Menu */}
        <div ref={plusMenuRef} className="relative shrink-0">
          <button
            type="button"
            disabled={sendingChat || isUploading}
            onClick={() => setShowPlusMenu(v => !v)}
            aria-label="Open attachments and tools menu"
            aria-expanded={showPlusMenu}
            title="Attach photos, documents, video, audio, or link"
            className={`w-10 h-10 rounded-full flex items-center justify-center transition disabled:opacity-40 ${
              showPlusMenu || showLinkInput || isRecordingAudio
                ? 'bg-slate-200 dark:bg-[#34363c] text-slate-900 dark:text-white'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-[#2c2e34]'
            }`}
          >
            <Plus className={`w-5 h-5 transition-transform duration-150 ${showPlusMenu ? 'rotate-45' : ''}`} />
          </button>

          {showPlusMenu && (
            <div
              role="menu"
              className="absolute bottom-13 left-0 z-30 w-60 rounded-2xl bg-white dark:bg-[#1e1f22] border border-slate-200 dark:border-white/10 shadow-2xl p-1.5 space-y-0.5"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowPlusMenu(false);
                  imageInputRef.current?.click();
                }}
                className="w-full min-h-[42px] px-3 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 text-left text-sm text-slate-800 dark:text-slate-100 flex items-center gap-3"
              >
                <ImageIcon className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                <span>Photos &amp; Gallery</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowPlusMenu(false);
                  setCameraModalOpen(true);
                }}
                className="w-full min-h-[42px] px-3 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 text-left text-sm text-slate-800 dark:text-slate-100 flex items-center gap-3"
              >
                <Camera className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                <span>Take Photo</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowPlusMenu(false);
                  docInputRef.current?.click();
                }}
                className="w-full min-h-[42px] px-3 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 text-left text-sm text-slate-800 dark:text-slate-100 flex items-center gap-3"
              >
                <Paperclip className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                <span>Upload Document</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowPlusMenu(false);
                  videoInputRef.current?.click();
                }}
                className="w-full min-h-[42px] px-3 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 text-left text-sm text-slate-800 dark:text-slate-100 flex items-center gap-3"
              >
                <FileVideo className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                <span>Attach Video</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowPlusMenu(false);
                  audioInputRef.current?.click();
                }}
                className="w-full min-h-[42px] px-3 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 text-left text-sm text-slate-800 dark:text-slate-100 flex items-center gap-3"
              >
                <FileAudio className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                <span>Attach Audio File</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowPlusMenu(false);
                  if (isRecordingAudio) {
                    stopAudioRecording();
                  } else {
                    void startAudioRecording();
                  }
                }}
                className="w-full min-h-[42px] px-3 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 text-left text-sm text-slate-800 dark:text-slate-100 flex items-center gap-3"
              >
                <Mic className={`w-4 h-4 shrink-0 ${isRecordingAudio ? 'text-red-500' : 'text-slate-500 dark:text-slate-300'}`} />
                <span>{isRecordingAudio ? 'Stop Voice Recording' : 'Record Voice Note'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowPlusMenu(false);
                  setShowLinkInput(true);
                }}
                className="w-full min-h-[42px] px-3 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 text-left text-sm text-slate-800 dark:text-slate-100 flex items-center gap-3"
              >
                <Link2 className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                <span>Add Web Link</span>
              </button>
              <div className="my-1 border-t border-slate-200 dark:border-white/10" />
              <div className="px-3 py-1.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Language</span>
                <div className="relative flex items-center">
                  <select
                    value={preferredLanguage}
                    onChange={e => setPreferredLanguage(e.target.value)}
                    aria-label="Conversation and dictation language"
                    className="appearance-none bg-slate-100 dark:bg-[#2c2e34] rounded-lg pl-2.5 pr-6 py-1 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer"
                  >
                    {COS_LANGUAGE_OPTIONS.map(opt => (
                      <option
                        key={opt.value}
                        value={opt.value}
                        className="bg-white dark:bg-[#1e1f22] text-slate-900 dark:text-slate-100"
                      >
                        {opt.value === 'auto' ? 'Auto' : opt.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3 h-3 text-slate-400 pointer-events-none -ml-4 shrink-0" />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Center: Clean Expanding Input */}
        <textarea
          ref={textareaRef}
          rows={1}
          value={chatInput}
          onChange={e => setChatInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={sendingChat}
          placeholder="Ask Chief of Staff"
          aria-label="Ask Chief of Staff"
          className="flex-1 min-w-0 py-2.5 px-1 bg-transparent border-0 text-[15px] leading-5 text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-[#8b8e97] resize-none focus:outline-none min-h-[40px] max-h-[160px]"
        />

        {/* Right: Mic Dictation + Blue Circular Action Button */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={sendingChat || requestingMic}
            onClick={() => (isDictating ? stopDictation() : void startDictation())}
            aria-label={isDictating ? 'Stop voice dictation' : 'Start voice dictation'}
            title={
              speechApiAvailable
                ? isDictating
                  ? 'Stop voice dictation'
                  : `Voice dictation (${currentLangMeta.label})`
                : 'Dictation unavailable — use voice note'
            }
            className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition disabled:opacity-40 ${
              isDictating
                ? 'bg-red-600 text-white'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-[#2c2e34]'
            }`}
          >
            {requestingMic ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isDictating ? (
              <MicOff className="w-4 h-4" />
            ) : (
              <Mic className="w-5 h-5" />
            )}
          </button>

          {sendingChat ? (
            <button
              type="button"
              onClick={onStopGenerating}
              aria-label="Stop generating"
              title="Stop generating"
              className="w-10 h-10 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center shrink-0 transition shadow-sm"
            >
              <CircleStop className="w-5 h-5" />
            </button>
          ) : canSubmit ? (
            <button
              type="button"
              onClick={e => void handleSubmit(e)}
              aria-label="Send message"
              title="Send message"
              className="w-10 h-10 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center shrink-0 transition shadow-sm"
            >
              <ArrowUp className="w-5 h-5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={isUploading || requestingMic}
              onClick={() => (isRecordingAudio ? stopAudioRecording() : void startAudioRecording())}
              aria-label={isRecordingAudio ? 'Stop voice recording' : 'Record voice note'}
              title={isRecordingAudio ? 'Stop voice recording' : 'Record voice note'}
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition shadow-sm disabled:opacity-40 ${
                isRecordingAudio
                  ? 'bg-red-600 hover:bg-red-500 text-white animate-pulse'
                  : 'bg-blue-600 hover:bg-blue-500 text-white'
              }`}
            >
              {isRecordingAudio ? (
                <Square className="w-4 h-4" />
              ) : (
                <AudioLines className="w-5 h-5" />
              )}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
