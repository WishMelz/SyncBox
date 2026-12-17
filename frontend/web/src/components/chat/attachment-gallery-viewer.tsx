import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { formatBytes } from '@/lib/attachments';
import { mediaCache, type MediaCacheHandle } from '@/lib/media-cache';
import type { Attachment } from '@/services/messages';

function isPointerOutsideDialog(
  dialog: HTMLDialogElement | null,
  event: { clientX: number; clientY: number },
): boolean {
  if (!dialog) return false;
  const rect = dialog.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

export function AttachmentGalleryViewer({
  messageId,
  files,
  token,
  index,
  onChange,
  onClose,
  onError,
}: {
  messageId: string;
  files: Attachment[];
  token: string;
  index: number;
  onChange: (index: number) => void;
  onClose: () => void;
  onError: (error: unknown) => void;
}) {
  const file = files[index];
  const fileId = file?.id ?? '';
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState({ id: '', url: '', error: false });
  const [retry, setRetry] = useState(0);
  const reportError = useRef(onError);
  reportError.current = onError;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const pointerStartedOutsideRef = useRef(false);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const before = document.activeElement as HTMLElement | null;
    const handleClose = () => {
      if (!node.open) onCloseRef.current();
    };
    node.addEventListener('close', handleClose);
    if (!node.open) {
      node.showModal();
    }
    return () => {
      node.removeEventListener('close', handleClose);
      if (node.open) node.close();
      queueMicrotask(() => {
        if (!node.isConnected && before?.isConnected) {
          before.focus({ preventScroll: true });
        }
      });
    };
  }, [Boolean(file)]);

  useEffect(() => {
    if (!fileId) return;
    const abort = new AbortController();
    let handle: MediaCacheHandle | null = null;
    setPreview({ id: fileId, url: '', error: false });
    void mediaCache
      .acquire(
        token,
        `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(fileId)}/preview`,
        abort.signal,
      )
      .then((acquired) => {
        if (abort.signal.aborted) {
          acquired.release();
          return;
        }
        handle = acquired;
        setPreview({ id: fileId, url: acquired.url, error: false });
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        setPreview({ id: fileId, url: '', error: true });
        reportError.current(error);
      });
    return () => {
      abort.abort();
      handle?.release();
    };
  }, [token, messageId, fileId, retry]);

  if (!file) return null;

  const move = (direction: number) => {
    const next = index + direction;
    if (next >= 0 && next < files.length) onChange(next);
  };
  const current = preview.id === file.id ? preview : null;

  return createPortal(
    <dialog
      ref={dialog}
      className="attachment-gallery-viewer"
      aria-label="图片预览"
      onContextMenu={(event) => event.stopPropagation()}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.target !== dialog.current) {
          pointerStartedOutsideRef.current = false;
          return;
        }
        pointerStartedOutsideRef.current = isPointerOutsideDialog(dialog.current, event);
      }}
      onPointerUp={(event) => {
        event.stopPropagation();
        const startedOutside = pointerStartedOutsideRef.current;
        pointerStartedOutsideRef.current = false;
        if (!startedOutside) return;
        if (isPointerOutsideDialog(dialog.current, event)) {
          onClose();
        }
      }}
      onClick={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          move(event.key === 'ArrowLeft' ? -1 : 1);
        }
      }}
    >
      <header>
        <div className="gallery-file-info">
          <strong title={file.name}>{file.name}</strong>
          <span aria-live="polite">
            {index + 1} / {files.length} · {formatBytes(file.size)}
          </span>
        </div>
        <button type="button" autoFocus aria-label="关闭图片预览" onClick={onClose}>
          <X size={23} />
        </button>
      </header>
      <div
        className="gallery-stage"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
        onTouchStart={(event) => {
          const point = event.touches[0];
          touch.current =
            event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null;
        }}
        onTouchEnd={(event) => {
          const start = touch.current,
            end = event.changedTouches[0];
          touch.current = null;
          if (!start || !end || event.touches.length) return;
          const dx = end.clientX - start.x,
            dy = end.clientY - start.y;
          if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) * 1.5) move(dx < 0 ? 1 : -1);
        }}
        onTouchCancel={() => {
          touch.current = null;
        }}
      >
        {current?.error ? (
          <button
            type="button"
            className="gallery-retry"
            onClick={() => setRetry((value) => value + 1)}
          >
            图片加载失败，点击重试
          </button>
        ) : current?.url ? (
          <img src={current.url} alt={file.name} draggable={false} />
        ) : (
          <p role="status">正在加载图片…</p>
        )}
      </div>
      <footer aria-label="图片切换">
        <button
          type="button"
          aria-label="上一张图片"
          disabled={index === 0}
          onClick={() => move(-1)}
        >
          <ChevronLeft size={22} />
        </button>
        <span>
          {index + 1} / {files.length}
        </span>
        <button
          type="button"
          aria-label="下一张图片"
          disabled={index === files.length - 1}
          onClick={() => move(1)}
        >
          <ChevronRight size={22} />
        </button>
      </footer>
    </dialog>,
    document.body,
  );
}
