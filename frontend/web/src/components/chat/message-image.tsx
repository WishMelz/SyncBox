import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, X } from 'lucide-react';
import type { Message } from '@/services/messages';
import { mediaCache, type MediaCacheHandle } from '@/lib/media-cache';

function imageExtension(mimeType?: string): string {
  const normalized = mimeType?.split(';', 1)[0]?.trim().toLowerCase();
  switch (normalized) {
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/gif':
      return 'gif';
    case 'image/webp':
      return 'webp';
    case 'image/avif':
      return 'avif';
    case 'image/heic':
      return 'heic';
    case 'image/heif':
      return 'heif';
    case 'image/bmp':
      return 'bmp';
    case 'image/svg+xml':
      return 'svg';
    default:
      return 'webp';
  }
}

export function MessageImage({
  id,
  token,
  info,
  previewPath,
  hideDownload = false,
  thumbnail = false,
  alt = '消息图片',
  onOpen,
}: {
  id: string;
  token: string;
  info: NonNullable<Message['image']>;
  previewPath?: string;
  hideDownload?: boolean;
  thumbnail?: boolean;
  alt?: string;
  onOpen?: () => void;
}) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [retry, setRetry] = useState(0);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const lightboxRef = useRef<HTMLDivElement>(null);

  const closeLightbox = useCallback(() => {
    setExpanded(false);
    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    queueMicrotask(() => {
      if (previous?.isConnected) {
        previous.focus({ preventScroll: true });
      }
    });
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    let handle: MediaCacheHandle | null = null;
    setUrl('');
    setError(false);
    const path = previewPath ?? `/messages/${encodeURIComponent(id)}/image`;
    void mediaCache
      .acquire(token, path, abort.signal)
      .then((acquired) => {
        if (abort.signal.aborted) {
          acquired.release();
          return;
        }
        handle = acquired;
        setUrl(acquired.url);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError(true);
      });
    return () => {
      abort.abort();
      handle?.release();
    };
  }, [id, token, retry, previewPath]);

  useEffect(() => {
    if (!expanded) return;
    const node = lightboxRef.current;
    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeLightbox();
      }
    };
    window.addEventListener('keydown', handleWindowKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleWindowKeyDown, true);
      const previous = previousFocusRef.current;
      queueMicrotask(() => {
        if (node && !node.isConnected && previous?.isConnected) {
          previousFocusRef.current = null;
          previous.focus({ preventScroll: true });
        }
      });
    };
  }, [expanded, closeLightbox]);
  if (error)
    return (
      <button
        type="button"
        className={thumbnail ? 'image-thumbnail-error' : 'error-note'}
        onClick={() => setRetry((r) => r + 1)}
      >
        图片加载失败，点击重试
      </button>
    );
  if (!url)
    return (
      <p
        role="status"
        className={thumbnail ? 'image-thumbnail-loading' : 'image-loading'}
        style={
          thumbnail
            ? undefined
            : {
                aspectRatio: `${info.width}/${info.height}`,
                width: Math.min(info.width, 480),
                maxWidth: '100%',
                maxHeight: 360,
              }
        }
      >
        正在加载图片…
      </p>
    );
  return (
    <>
      <button
        type="button"
        className="message-image"
        aria-label={thumbnail ? `查看大图：${alt}` : '查看大图'}
        onClick={() => {
          if (onOpen) {
            onOpen();
            return;
          }
          previousFocusRef.current = document.activeElement as HTMLElement | null;
          setExpanded(true);
        }}
      >
        <img src={url} alt={alt} width={info.width} height={info.height} />
      </button>
      {!hideDownload && (
        <a
          className="image-download"
          href={url}
          download={`SyncBox-${id}.${imageExtension(info.mimeType)}`}
        >
          <Download size={15} /> 保存图片
        </a>
      )}
      {expanded &&
        createPortal(
          <div
            ref={lightboxRef}
            className="image-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label="图片预览"
            tabIndex={-1}
            onContextMenu={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Escape') {
                event.preventDefault();
                closeLightbox();
              }
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (event.target === event.currentTarget) closeLightbox();
            }}
          >
            <button
              type="button"
              autoFocus
              aria-label="关闭图片预览"
              onClick={closeLightbox}
            >
              <X />
            </button>
            <img src={url} alt="消息图片大图" />
          </div>,
          document.body,
        )}
    </>
  );
}
