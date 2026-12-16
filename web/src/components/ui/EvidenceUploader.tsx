import React, { useCallback, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, apiUrl } from '../../lib/api';
import { Modal } from './Primitives';

export interface UploadedEvidenceFile {
  id: string;
  url: string;
  relativeUrl: string;
  fileName: string;
  contentType: string;
  size: number;
}

export function resolveMediaSrc(rawUrl?: string): string {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('/v1/') || rawUrl.startsWith('/v2/') || rawUrl.startsWith('/v3/')) {
    return apiUrl(rawUrl);
  }
  return /^https?:\/\//i.test(rawUrl) || /^\/(?![\/\\])/.test(rawUrl) ? rawUrl : '';
}

export function isLikelyImage(url?: string, mimeOrName?: string): boolean {
  const target = `${url || ''} ${mimeOrName || ''}`.toLowerCase();
  if (target.includes('image/')) return true;
  if (/\.(png|jpe?g|gif|webp|apng|svg)(\?|$|\s)/i.test(target)) return true;
  return false;
}

export function isLikelyVideo(url?: string, mimeOrName?: string): boolean {
  const target = `${url || ''} ${mimeOrName || ''}`.toLowerCase();
  if (target.includes('video/')) return true;
  if (/\.(mp4|webm|mov|mkv)(\?|$|\s)/i.test(target)) return true;
  return false;
}

export function EvidenceUploader({
  uploadType = 'evidence',
  value,
  onChange,
  onUploaded,
  compact = false,
  placeholder = 'Drop screenshot/clip, paste (Ctrl+V), or enter https:// URL…',
}: {
  uploadType?: 'evidence' | 'ticket' | 'appeal' | 'article';
  value: string;
  onChange: (nextUrl: string) => void;
  onUploaded?: (file: UploadedEvidenceFile) => void;
  compact?: boolean;
  placeholder?: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadedFile, setUploadedFile] = useState<UploadedEvidenceFile | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const uploadSingleFile = useCallback(
    async (file: File) => {
      setUploading(true);
      setErrorMsg(null);
      try {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('uploadType', uploadType);
        const res = await apiFetch<UploadedEvidenceFile>(
          '/v1/panel/media/staff-upload',
          {
            method: 'POST',
            body: fd,
          },
        );
        const safeUrl = res.relativeUrl || res.url;
        setUploadedFile(res);
        onChange(safeUrl);
        onUploaded?.(res);
      } catch (err: any) {
        setErrorMsg(err?.message || 'Upload failed');
      } finally {
        setUploading(false);
      }
    },
    [uploadType, onChange, onUploaded],
  );

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) uploadSingleFile(f);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) {
          e.preventDefault();
          uploadSingleFile(f);
          return;
        }
      }
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onPaste={handlePaste}
      className={`rounded-xl border transition-all ${
        dragging
          ? 'border-indigo-400 bg-indigo-500/15'
          : 'border-white/[0.09] bg-white/[0.02]'
      } ${compact ? 'p-2' : 'p-2.5'} space-y-2`}
    >
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            if (!e.target.value) setUploadedFile(null);
          }}
          placeholder={placeholder}
          className="flex-1 rounded-lg glass-input px-2.5 py-1.5 font-mono text-xs"
        />

        <input
          ref={inputRef}
          type="file"
          accept="image/*,video/*,application/pdf,text/plain"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) uploadSingleFile(f);
            e.target.value = '';
          }}
        />

        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.05] px-3 py-1.5 text-[11px] font-medium text-[#e5e7eb] hover:bg-white/[0.1] transition-colors cursor-pointer shrink-0"
          title="Upload image, video clip, or PDF evidence"
        >
          {uploading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
          ) : (
            <Upload className="h-3.5 w-3.5 text-indigo-400" />
          )}
          <span>{uploading ? 'Uploading…' : 'Upload File'}</span>
        </button>

        {value && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              setUploadedFile(null);
            }}
            className="rounded-full p-1 text-[#8993a8] hover:text-white cursor-pointer"
            title="Clear attachment"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {uploadedFile && value && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1.5 text-[11px] text-emerald-200">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            <span className="truncate font-medium">{uploadedFile.fileName}</span>
            <span className="font-mono text-[10px] text-emerald-300/75 shrink-0">
              {(uploadedFile.size / 1024).toFixed(1)} KB
            </span>
          </div>
          {isLikelyImage(value, uploadedFile.contentType) && (
            <img
              src={resolveMediaSrc(value)}
              alt={uploadedFile.fileName}
              className="h-7 w-10 rounded object-cover border border-white/15 shrink-0"
            />
          )}
        </div>
      )}

      {errorMsg && (
        <div className="text-[11px] text-red-400 px-1">{errorMsg}</div>
      )}
    </div>
  );
}

export interface EvidenceDisplayItem {
  url?: string;
  fileUrl?: string;
  text?: string;
  description?: string;
  fileName?: string;
  type?: string;
  contentType?: string;
  fileType?: string;
}

export function EvidenceGallery({
  items,
}: {
  items: EvidenceDisplayItem[];
}) {
  const [lightbox, setLightbox] = useState<{
    src: string;
    title: string;
    isVideo: boolean;
  } | null>(null);

  if (!Array.isArray(items) || items.length === 0) return null;

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {items.map((ev, idx) => {
          const rawUrl = ev.url || ev.fileUrl || '';
          const src = resolveMediaSrc(rawUrl);
          const label =
            ev.text || ev.description || ev.fileName || rawUrl || `Proof #${idx + 1}`;
          const mime = [ev.contentType, ev.fileType, ev.fileName, ev.type].filter(Boolean).join(' ');
          const isVid = Boolean(src) && isLikelyVideo(rawUrl, mime);
          const isImg = Boolean(src) && !isVid && isLikelyImage(rawUrl, mime);

          return (
            <div
              key={`${rawUrl}-${idx}`}
              className="group flex items-center justify-between gap-2.5 rounded-xl border border-white/[0.08] bg-black/25 p-2 text-xs"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {isImg ? (
                  <button
                    type="button"
                    onClick={() =>
                      setLightbox({ src, title: label, isVideo: false })
                    }
                    className="relative h-10 w-14 shrink-0 overflow-hidden rounded-lg border border-white/15 bg-white/[0.04] cursor-pointer"
                    title="Inspect proof in lightbox"
                  >
                    <img
                      src={src}
                      alt={label}
                      className="h-full w-full object-cover transition-transform group-hover:scale-105"
                    />
                    <span className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity">
                      <Maximize2 className="h-3.5 w-3.5 text-white" />
                    </span>
                  </button>
                ) : isVid ? (
                  <button
                    type="button"
                    onClick={() =>
                      setLightbox({ src, title: label, isVideo: true })
                    }
                    className="flex h-10 w-14 shrink-0 items-center justify-center rounded-lg border border-indigo-400/30 bg-indigo-500/15 text-indigo-300 cursor-pointer"
                  >
                    <Film className="h-4 w-4" />
                  </button>
                ) : (
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-[#a1a8b8]">
                    {src ? (
                      <ImageIcon className="h-4 w-4" />
                    ) : (
                      <FileText className="h-4 w-4" />
                    )}
                  </div>
                )}

                <div className="min-w-0">
                  <div className={src ? "truncate font-medium text-[#e5e7eb]" : "whitespace-pre-wrap break-words leading-5 text-[#e5e7eb]"}>
                    {label}
                  </div>
                  {rawUrl && (
                    <div className="truncate font-mono text-[10px] text-[#8993a8]">
                      {rawUrl}
                    </div>
                  )}
                </div>
              </div>

              {src && (
                <div className="flex items-center gap-1.5 shrink-0 pr-1">
                  {(isImg || isVid) && (
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox({ src, title: label, isVideo: isVid })
                      }
                      className="rounded-full bg-white/[0.06] px-2 py-1 text-[10px] font-medium text-indigo-300 hover:bg-white/[0.12] hover:text-white cursor-pointer"
                    >
                      Preview
                    </button>
                  )}
                  <a
                    href={src}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-full p-1 text-[#a1a8b8] hover:bg-white/[0.08] hover:text-white"
                    title="Open original in new tab"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <Modal
        open={Boolean(lightbox)}
        onClose={() => setLightbox(null)}
        title="Evidence Lightbox Inspector"
        subtitle={lightbox?.title}
        maxWidth="max-w-4xl"
      >
        {lightbox && (
          <div className="flex flex-col items-center justify-center space-y-3">
            <div className="w-full overflow-hidden rounded-xl border border-white/[0.1] bg-[#07090d] flex items-center justify-center min-h-[240px] max-h-[68vh]">
              {lightbox.isVideo ? (
                <video
                  src={lightbox.src}
                  controls
                  autoPlay
                  className="max-h-[66vh] w-auto max-w-full"
                />
              ) : (
                <img
                  src={lightbox.src}
                  alt={lightbox.title}
                  className="max-h-[66vh] w-auto max-w-full object-contain"
                />
              )}
            </div>
            <div className="flex w-full items-center justify-between text-xs text-[#a1a8b8]">
              <span className="truncate font-mono">{lightbox.src}</span>
              <a
                href={lightbox.src}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-indigo-400 hover:underline shrink-0"
              >
                <span>Open Full Resolution</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
