import React, { useEffect, useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';
import { api } from '../../../lib/api';
import { useAuth } from '../../../context/AuthContext';

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

const photoBlobCache = new Map<string, string>();
const photoErrorCache = new Set<string>();
const photoInFlight = new Map<string, Promise<string | null>>();

export function clearProtectedResultPhotoCache(): void {
  photoBlobCache.forEach(blobUrl => {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {
      // ignore
    }
  });
  photoBlobCache.clear();
  photoErrorCache.clear();
  photoInFlight.clear();
}

function resolveValidDataUri(value?: string | null): string | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 8_000_000) return null;
  return SAFE_DATA_IMAGE_RE.test(trimmed) ? trimmed : null;
}

function loadProtectedImage(cacheKey: string, url: string): Promise<string | null> {
  if (photoBlobCache.has(cacheKey)) {
    return Promise.resolve(photoBlobCache.get(cacheKey)!);
  }
  if (photoErrorCache.has(cacheKey)) {
    return Promise.resolve(null);
  }
  if (photoInFlight.has(cacheKey)) {
    return photoInFlight.get(cacheKey)!;
  }

  const p = api
    .fetchProtectedDocumentBlob(url)
    .then(async blobUrl => {
      // Verify the fetched blob actually contains image bytes before displaying.
      const res = await fetch(blobUrl);
      const blob = await res.blob();
      if (!blob.type || !blob.type.toLowerCase().startsWith('image/')) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore
        }
        photoErrorCache.add(cacheKey);
        return null;
      }
      photoBlobCache.set(cacheKey, blobUrl);
      return blobUrl;
    })
    .catch(() => {
      photoErrorCache.add(cacheKey);
      return null;
    })
    .finally(() => {
      photoInFlight.delete(cacheKey);
    });

  photoInFlight.set(cacheKey, p);
  return p;
}

export interface ProtectedResultPhotoProps {
  /** Authorized protected preview URL returned by backend for this exact record. */
  url?: string | null;
  /** Optional transient validated data URI (admin-only fallback lookups). */
  directDataUri?: string | null;
  /** Optional explicit download URL (defaults to preview URL when absent). */
  downloadUrl?: string | null;
  /** Suggested filename when user downloads from lightbox. */
  downloadFilename?: string;
  /** Alt text describing the record/subject. */
  alt: string;
  /** Tailwind classes applied to the rounded thumbnail image. */
  className?: string;
  /** Optional metadata displayed inside the zoom lightbox. */
  meta?: {
    identifier?: string;
    name?: string;
    trackingId?: string;
  };
  /** Allow clicking thumbnail to open a full-size lightbox (default true). */
  zoomable?: boolean;
}

/**
 * Renders ONLY a genuine provider-returned photograph for the exact record.
 * Never renders a default avatar, silhouette, placeholder icon, or unrelated image.
 * Returns null if no valid original photo is available or if loading fails.
 */
export const ProtectedResultPhoto: React.FC<ProtectedResultPhotoProps> = ({
  url,
  directDataUri,
  downloadUrl,
  downloadFilename,
  alt,
  className = 'w-12 h-12 rounded-xl object-cover object-top border border-slate-200 dark:border-slate-700 shrink-0',
  meta,
  zoomable = true,
}) => {
  const { user } = useAuth();
  const safeUrl = typeof url === 'string' && url.trim() ? url.trim() : null;
  const validDataUri = resolveValidDataUri(directDataUri);
  const cacheKey = safeUrl ? `${user?.id || 'anon'}::${safeUrl}` : null;

  const [src, setSrc] = useState<string | null>(() => {
    if (cacheKey && photoBlobCache.has(cacheKey)) {
      return photoBlobCache.get(cacheKey)!;
    }
    if (!cacheKey && validDataUri) {
      return validDataUri;
    }
    return null;
  });
  const [failed, setFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);

    if (cacheKey && safeUrl) {
      if (photoBlobCache.has(cacheKey)) {
        setSrc(photoBlobCache.get(cacheKey)!);
        return;
      }
      if (photoErrorCache.has(cacheKey)) {
        setSrc(validDataUri);
        return;
      }
      void loadProtectedImage(cacheKey, safeUrl).then(resolved => {
        if (!active) return;
        setSrc(resolved || validDataUri);
      });
      return () => {
        active = false;
      };
    }

    setSrc(validDataUri);
    return () => {
      active = false;
    };
  }, [cacheKey, safeUrl, validDataUri]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen]);

  if (!src || failed) {
    return null;
  }

  const handleDownload = async () => {
    const filename = downloadFilename || `verification_photo_${meta?.identifier || 'record'}.jpg`;
    const targetUrl = downloadUrl || safeUrl;
    if (targetUrl) {
      setDownloading(true);
      try {
        await api.downloadProtectedFile(targetUrl, filename);
      } catch {
        // Keep lightbox open cleanly without throwing unhandled promise rejections.
      } finally {
        setDownloading(false);
      }
      return;
    }
    if (validDataUri) {
      const a = document.createElement('a');
      a.href = validDataUri;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  };

  return (
    <>
      {zoomable ? (
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            setLightboxOpen(true);
          }}
          title="View original verification photograph"
          aria-label={`View photograph for ${alt}`}
          className="block p-0 bg-transparent border-0 rounded-xl shrink-0 focus:outline-none focus:ring-2 focus:ring-emerald-600/60 cursor-zoom-in"
        >
          <img
            src={src}
            alt={alt}
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className={className}
          />
        </button>
      ) : (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className={className}
        />
      )}

      {lightboxOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={`Original photograph for ${alt}`}
        >
          <div
            className="w-full max-w-sm rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  {meta?.name && meta.name !== '—' ? meta.name : 'Verification Photograph'}
                </div>
                {meta?.identifier && meta.identifier !== '—' && (
                  <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400 truncate">
                    {meta.identifier}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                aria-label="Close photograph viewer"
                className="p-1.5 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
              <img
                src={src}
                alt={alt}
                onError={() => {
                  setFailed(true);
                  setLightboxOpen(false);
                }}
                className="max-h-[60vh] w-auto rounded-2xl border border-slate-200 dark:border-slate-800 object-contain"
              />
            </div>

            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {meta?.trackingId && meta.trackingId !== '—' ? meta.trackingId : 'Original provider image'}
              </span>
              <button
                type="button"
                onClick={() => void handleDownload()}
                disabled={downloading}
                className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 transition"
              >
                {downloading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Download</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
