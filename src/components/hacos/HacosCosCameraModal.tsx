/**
 * @file src/components/hacos/HacosCosCameraModal.tsx
 * Live camera capture modal for Chief of Staff chat with real getUserMedia permission handling,
 * front/rear camera toggle, instant photo preview, and honest Android settings guidance + native fallback.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Camera, RefreshCw, Upload, X } from 'lucide-react';
import {
  openAndroidAppSettings,
  requestMediaStream,
  stopMediaStream,
  type MediaPermissionResult,
} from '../../lib/hacos/mediaPermissions';

interface HacosCosCameraModalProps {
  open: boolean;
  onClose: () => void;
  onCaptured: (file: File) => void;
  onFallbackNativeCamera: () => void;
}

export function HacosCosCameraModal({
  open,
  onClose,
  onCaptured,
  onFallbackNativeCamera,
}: HacosCosCameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [starting, setStarting] = useState(false);
  const [errorResult, setErrorResult] = useState<MediaPermissionResult | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);

  const cleanupStream = useCallback(() => {
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(async (mode: 'environment' | 'user') => {
    cleanupStream();
    setStarting(true);
    setErrorResult(null);
    const res = await requestMediaStream('camera', { facingMode: mode });
    setStarting(false);
    if (!res.ok || !res.stream) {
      setErrorResult(res);
      return;
    }
    streamRef.current = res.stream;
    if (videoRef.current) {
      videoRef.current.srcObject = res.stream;
      try {
        await videoRef.current.play();
      } catch {
        // autoplay may require inline playback attribute (already set)
      }
    }
  }, [cleanupStream]);

  useEffect(() => {
    if (!open) {
      cleanupStream();
      if (capturedUrl) URL.revokeObjectURL(capturedUrl);
      setCapturedBlob(null);
      setCapturedUrl(null);
      setErrorResult(null);
      return;
    }
    void startCamera(facingMode);
    return () => {
      cleanupStream();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, facingMode]);

  if (!open) return null;

  const handleCapture = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      blob => {
        if (!blob) return;
        if (capturedUrl) URL.revokeObjectURL(capturedUrl);
        setCapturedBlob(blob);
        setCapturedUrl(URL.createObjectURL(blob));
        cleanupStream();
      },
      'image/jpeg',
      0.88
    );
  };

  const handleUsePhoto = () => {
    if (!capturedBlob) return;
    const file = new File([capturedBlob], `ceo-photo-${Date.now()}.jpg`, { type: 'image/jpeg' });
    onCaptured(file);
    onClose();
  };

  const handleRetake = () => {
    if (capturedUrl) URL.revokeObjectURL(capturedUrl);
    setCapturedBlob(null);
    setCapturedUrl(null);
    void startCamera(facingMode);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Camera capture"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Camera className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span>Take Photo</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close camera"
            className="w-10 h-10 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {errorResult ? (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 p-4 space-y-3 text-sm">
              <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">{errorResult.title}</p>
                  <p className="text-xs leading-relaxed">{errorResult.message}</p>
                </div>
              </div>
              {errorResult.instructions && errorResult.instructions.length > 0 && (
                <ol className="list-decimal pl-5 space-y-1 text-xs text-amber-900/90 dark:text-amber-100/90">
                  {errorResult.instructions.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                {errorResult.canOpenSettings && (
                  <button
                    type="button"
                    onClick={() => openAndroidAppSettings()}
                    className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                  >
                    Open App Settings
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void startCamera(facingMode)}
                  className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90"
                >
                  Try Again
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onFallbackNativeCamera();
                  }}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Use Device Camera / Picker</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-[4/3] flex items-center justify-center">
              {capturedUrl ? (
                <img src={capturedUrl} alt="Captured photo preview" className="w-full h-full object-contain" />
              ) : (
                <>
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className="w-full h-full object-cover"
                  />
                  {starting && (
                    <div className="absolute inset-0 flex items-center justify-center bg-slate-950/75 text-white text-xs">
                      Requesting camera permission...
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {!errorResult && (
            <div className="flex items-center justify-between gap-2">
              {capturedUrl ? (
                <>
                  <button
                    type="button"
                    onClick={handleRetake}
                    className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Retake
                  </button>
                  <button
                    type="button"
                    onClick={handleUsePhoto}
                    className="min-h-[44px] px-5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-semibold hover:opacity-90"
                  >
                    Attach Photo
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setFacingMode(m => (m === 'environment' ? 'user' : 'environment'))}
                    className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Switch Camera</span>
                  </button>
                  <button
                    type="button"
                    disabled={starting}
                    onClick={handleCapture}
                    className="min-h-[44px] px-5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-semibold flex items-center gap-2 hover:opacity-90 disabled:opacity-40"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Capture</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
