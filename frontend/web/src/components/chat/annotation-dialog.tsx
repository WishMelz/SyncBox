import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { MessageSquareText, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { messagesApi, type Message } from '@/services/messages';
import { ApiError } from '@/services/api';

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

export function AnnotationDialog({
  message,
  token,
  onClose,
  onSaved,
  onExpired,
}: {
  message: Message;
  token: string;
  onClose: () => void;
  onSaved: (message: Message) => void;
  onExpired: () => void;
}) {
  const [text, setText] = useState(message.annotation ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const lock = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const pointerStartedOutsideRef = useRef(false);
  const supportsClosedBy =
    typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    const previous = document.activeElement as HTMLElement | null;
    const handleClose = () => {
      if (!el.open) onCloseRef.current();
    };
    el.addEventListener('close', handleClose);
    if (!el.open) {
      el.showModal();
    }
    input.current?.focus({ preventScroll: true });
    return () => {
      el.removeEventListener('close', handleClose);
      if (el.open) el.close();
      queueMicrotask(() => {
        if (!el.isConnected && previous?.isConnected) {
          previous.focus({ preventScroll: true });
        }
      });
    };
  }, []);

  async function save(annotation: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const updated = await messagesApi.update(token, message.id, { annotation });
      onSaved(updated);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onExpired();
      else setError(e instanceof ApiError ? e.message : '保存失败，请重试');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (text.trim()) void save(text.trim());
  }

  const hasContext = message.content.trim().length > 0;

  return createPortal(
    <dialog
      ref={dialogRef}
      className="modal-dialog annotation-dialog"
      {...({ closedby: busy ? 'none' : 'any' } as Record<string, unknown>)}
      aria-labelledby="annotation-title"
      onCancel={(e) => {
        if (busy) {
          e.preventDefault();
        }
      }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (supportsClosedBy || busy || e.target !== dialogRef.current) {
          pointerStartedOutsideRef.current = false;
          return;
        }
        pointerStartedOutsideRef.current = isPointerOutsideDialog(dialogRef.current, e);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        const startedOutside = pointerStartedOutsideRef.current;
        pointerStartedOutsideRef.current = false;
        if (!startedOutside || supportsClosedBy || busy) return;
        if (isPointerOutsideDialog(dialogRef.current, e)) {
          dialogRef.current?.close();
        }
      }}
    >
      <header>
        <h2 id="annotation-title">
          <MessageSquareText size={17} aria-hidden="true" />
          {message.annotation ? '编辑批注' : '添加批注'}
        </h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="关闭批注"
          disabled={busy}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      {hasContext && <p className="annotation-context">{message.content}</p>}
      <form onSubmit={submit}>
        <label htmlFor="annotation-text">批注</label>
        <textarea
          ref={input}
          id="annotation-text"
          value={text}
          maxLength={2000}
          disabled={busy}
          placeholder="补充用途、想法或关键词，方便以后搜索…"
          onChange={(e) => {
            setText(e.target.value);
            setConfirmDelete(false);
          }}
        />
        <div className="annotation-hint">
          <span>所有设备可见，可通过搜索找到</span>
          <span>{text.length} / 2000</span>
        </div>
        {error && (
          <p className="error-note" role="alert">
            {error}
          </p>
        )}
        {confirmDelete && (
          <p className="annotation-delete-warning" role="alert">
            删除这条批注？消息和附件会保留。
          </p>
        )}
        <footer>
          {message.annotation && (
            <Button
              type="button"
              variant="ghost"
              className="annotation-remove"
              disabled={busy}
              onClick={() => (confirmDelete ? void save('') : setConfirmDelete(true))}
            >
              {confirmDelete ? '确认删除批注' : '删除批注'}
            </Button>
          )}
          <div>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button
              type="submit"
              disabled={busy || !text.trim() || text.trim() === (message.annotation ?? '')}
            >
              {busy ? '保存中…' : '保存批注'}
            </Button>
          </div>
        </footer>
      </form>
    </dialog>,
    document.body,
  );
}
