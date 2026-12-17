import { ActionMenu, type MenuAction } from '@/components/ui/action-menu';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { MessageAttachments } from './message-attachments';
import { MessageImage } from './message-image';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MessageContextMenu } from './message-context-menu';
import { copyText } from '@/lib/clipboard';
import { analyzeMessageContent, splitMessageLinks } from '@/lib/message-presentation';
import { HighlightText } from '@/components/ui/highlight-text';
import { findHighlightRanges, sliceHighlightRanges } from '@/lib/search-highlight';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  MessageSquareText,
  Pencil,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { Message } from '@/services/messages';

const COPY_ERROR_MESSAGE = '复制失败，请选中文字后手动复制。';

let lastCopyAnnouncement = '';

function formatCopyAnnouncement(message: string): string {
  const next = message === lastCopyAnnouncement ? `${message}\u00A0` : message;
  lastCopyAnnouncement = next;
  return next;
}

export function MessageCard({
  message,
  token,
  currentDeviceId,
  showDate = true,
  searchQuery,
  onAnnotate,
  onStar,
  onEdit,
  onDelete,
  onError,
}: {
  message: Message;
  token: string;
  currentDeviceId?: string | null;
  showDate?: boolean;
  searchQuery?: string;
  onAnnotate: () => void;
  onStar: () => void;
  onEdit?: (content: string) => Promise<void>;
  onDelete: () => void;
  onError: (error: unknown) => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isOwn = !!currentDeviceId && message.senderDevice?.id === currentDeviceId;
  const [expandedNote, setExpandedNote] = useState(false);
  const [expandedBody, setExpandedBody] = useState(false);

  const hasTextBody =
    (!message.attachments?.length ||
      message.content !== `[附件] ${message.attachments.map((file) => file.name).join('、')}`) &&
    (!message.image || message.content !== '[图片]') &&
    message.content.trim().length > 0;

  const analysis = useMemo(
    () => analyzeMessageContent(hasTextBody ? message.content : ''),
    [hasTextBody, message.content],
  );

  const [masked, setMasked] = useState(() => analysis.defaultMasked);
  useEffect(() => {
    setMasked(analysis.defaultMasked);
  }, [message.id, analysis.defaultMasked]);

  const longNote =
    (message.annotation?.length ?? 0) > 140 || (message.annotation?.split('\n').length ?? 0) > 4;
  const trimmedSearch = searchQuery?.trim() ?? '';
  const annotationMatches = findHighlightRanges(message.annotation ?? '', searchQuery ?? '');
  const bodyMatches = findHighlightRanges(message.content, searchQuery ?? '');
  const hasBodyMatch = bodyMatches.length > 0;

  useEffect(() => {
    if (hasBodyMatch) {
      setMasked(false);
    }
  }, [hasBodyMatch]);

  let linkOffset = 0;
  const linkedContent = splitMessageLinks(message.content).map((part, index) => {
    const ranges = sliceHighlightRanges(bodyMatches, linkOffset, part.text.length);
    linkOffset += part.text.length;
    const content = <HighlightText text={part.text} ranges={ranges} />;
    return part.href ? (
      <a key={index} href={part.href} target="_blank" rel="noopener noreferrer">
        {content}
      </a>
    ) : (
      <span key={index}>{content}</span>
    );
  });

  const [copied, setCopied] = useState(false);
  const [copyAnnouncement, setCopyAnnouncement] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(message.content);
  const [editBusy, setEditBusy] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editCompositionEndRef = useRef(-Infinity);

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    [],
  );

  const focusCard = () => cardRef.current?.focus({ preventScroll: true });
  const openAnnotation = () => {
    focusCard();
    onAnnotate();
  };
  const canEdit = !!onEdit && isOwn && !message.image && !message.attachments?.length;

  async function saveEdit() {
    const value = editText.trim();
    if (!value || editBusy || value === message.content) return;
    setEditBusy(true);
    setError('');
    try {
      await onEdit?.(value);
      setEditing(false);
    } catch {
      setError('保存编辑失败，请重试。');
    } finally {
      setEditBusy(false);
    }
  }

  async function copy() {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    try {
      await copyText(message.content);
      setError('');
      setCopied(true);
      setCopyAnnouncement(formatCopyAnnouncement('已复制内容'));
      copiedTimer.current = setTimeout(() => {
        setCopied(false);
        setCopyAnnouncement('');
      }, 1800);
    } catch {
      setCopied(false);
      setError(COPY_ERROR_MESSAGE);
      setCopyAnnouncement(formatCopyAnnouncement(COPY_ERROR_MESSAGE));
      copiedTimer.current = setTimeout(() => {
        setCopyAnnouncement('');
      }, 3000);
    }
  }

  const actions: MenuAction[] = [
    ...(hasTextBody
      ? [
          {
            label: copied ? '已复制' : '复制内容',
            icon: copied ? <Check size={15} /> : <Copy size={15} />,
            onSelect: () => void copy(),
          } satisfies MenuAction,
        ]
      : []),
    ...(hasTextBody && analysis.kind === 'secret'
      ? [
          {
            label: masked ? '显示明文' : '隐藏明文',
            icon: masked ? <Eye size={15} /> : <EyeOff size={15} />,
            onSelect: () => setMasked((prev) => !prev),
          } satisfies MenuAction,
        ]
      : []),
    {
      label: message.isStarred ? '取消收藏' : '收藏消息',
      icon: <Star size={15} />,
      onSelect: onStar,
    },
    {
      label: message.annotation ? '编辑批注' : '添加批注',
      icon: <MessageSquareText size={15} />,
      onSelect: openAnnotation,
      opensDialog: true,
    },
    ...(canEdit
      ? [
          {
            label: '编辑消息',
            icon: <Pencil size={15} />,
            onSelect: () => {
              focusCard();
              setEditText(message.content);
              setError('');
              setEditing(true);
            },
          } satisfies MenuAction,
        ]
      : []),
    {
      label: '删除消息',
      icon: <Trash2 size={15} />,
      onSelect: () => {
        focusCard();
        setConfirmDelete(true);
      },
      danger: true,
      opensDialog: true,
    },
  ];

  const rawDeviceName = message.senderDevice?.name?.trim() || '未知设备';
  const deviceLabel = isOwn ? '本机' : rawDeviceName;
  const deviceTitle =
    isOwn && rawDeviceName !== '未知设备' ? `本机（${rawDeviceName}）` : rawDeviceName;

  const formattedTime = new Date(message.createdAt).toLocaleString('zh-CN', {
    ...(showDate ? { month: '2-digit' as const, day: '2-digit' as const } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const isBodyCollapsed = analysis.isLongText && !expandedBody && !trimmedSearch;

  const renderedBody =
    analysis.kind === 'secret' ? (
      <div className="message-secret-box">
        <div className={`message-secret-content${masked ? ' masked' : ''}`}>{linkedContent}</div>
      </div>
    ) : analysis.kind === 'code' ? (
      <pre className="message-code-box">
        <code>{linkedContent}</code>
      </pre>
    ) : (
      <p className="message-text">{linkedContent}</p>
    );

  return (
    <>
      <MessageContextMenu actions={actions} restoreFocus={focusCard}>
        <article
          ref={cardRef}
          tabIndex={-1}
          className={`message-card ${isOwn ? 'from-self' : 'from-other'}${editing ? ' is-editing' : ''}`}
        >
          {message.annotation && (
            <aside className="message-annotation" aria-label="消息批注">
              <button
                type="button"
                className="annotation-label"
                onClick={onAnnotate}
                title="编辑批注"
              >
                <MessageSquareText size={12} aria-hidden="true" />
                批注
              </button>
              <p
                className={
                  longNote && !expandedNote && !annotationMatches.length
                    ? 'annotation-collapsed'
                    : ''
                }
              >
                <HighlightText text={message.annotation} ranges={annotationMatches} />
              </p>
              {longNote && !annotationMatches.length && (
                <button
                  type="button"
                  className="annotation-expand"
                  onClick={() => setExpandedNote((v) => !v)}
                  aria-expanded={expandedNote}
                >
                  {expandedNote ? '收起' : '展开批注'}
                </button>
              )}
            </aside>
          )}

          {message.filesExpired && <p className="error-note">图片已按闲置清理规则删除</p>}
          {message.image && <MessageImage id={message.id} token={token} info={message.image} />}
          {!!message.attachments?.length && (
            <MessageAttachments
              messageId={message.id}
              files={message.attachments}
              token={token}
              onError={onError}
              searchQuery={searchQuery}
            />
          )}

          {editing ? (
            <div className="message-edit-box">
              <textarea
                autoFocus
                value={editText}
                maxLength={50000}
                disabled={editBusy}
                onChange={(event) => setEditText(event.target.value)}
                onCompositionEnd={(event) => {
                  editCompositionEndRef.current = event.timeStamp;
                }}
                onKeyDown={(event) => {
                  const isComposing =
                    event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229 ||
                    Math.abs(event.timeStamp - editCompositionEndRef.current) < 50;
                  if (isComposing) return;
                  if (event.key === 'Escape') {
                    setEditing(false);
                    setEditText(message.content);
                  }
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    void saveEdit();
                  }
                }}
              />
              <div className="message-edit-actions">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="取消编辑"
                  disabled={editBusy}
                  onClick={() => {
                    setEditing(false);
                    setEditText(message.content);
                  }}
                >
                  <X size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="保存编辑"
                  disabled={editBusy || !editText.trim() || editText.trim() === message.content}
                  onClick={() => void saveEdit()}
                >
                  <Check size={15} />
                </button>
              </div>
            </div>
          ) : (
            hasTextBody && (
              <>
                {isBodyCollapsed ? (
                  <div className="message-collapse-wrap collapsed">
                    {renderedBody}
                    <div className="message-collapse-fade" aria-hidden="true" />
                  </div>
                ) : (
                  renderedBody
                )}
                {analysis.isLongText && !trimmedSearch && (
                  <button
                    type="button"
                    className="message-expand-btn"
                    aria-expanded={!isBodyCollapsed}
                    onClick={() => setExpandedBody((prev) => !prev)}
                  >
                    {isBodyCollapsed ? (
                      <>
                        <ChevronDown size={14} aria-hidden="true" />
                        <span>展开全部（共 {analysis.lineCount} 行）</span>
                      </>
                    ) : (
                      <>
                        <ChevronUp size={14} aria-hidden="true" />
                        <span>收起长文</span>
                      </>
                    )}
                  </button>
                )}
              </>
            )
          )}

          {error && (
            <p role={error === COPY_ERROR_MESSAGE ? undefined : 'alert'} className="error-note">
              {error}
            </p>
          )}

          <footer className="message-card-meta">
            <div className="message-source-row">
              <span className={`device-badge${isOwn ? ' is-self' : ''}`} title={deviceTitle}>
                {deviceLabel}
              </span>
              <span className="message-meta-sep" aria-hidden="true">
                ·
              </span>
              <time
                className="message-time"
                dateTime={message.createdAt}
                title={new Date(message.createdAt).toLocaleString('zh-CN')}
              >
                {formattedTime}
              </time>
              {analysis.kind === 'secret' && (
                <>
                  <span className="message-meta-sep" aria-hidden="true">
                    ·
                  </span>
                  <span className="message-secret-tag">
                    <KeyRound size={12} aria-hidden="true" />
                    密钥
                  </span>
                </>
              )}
            </div>
            <div className="message-card-controls">
              {hasTextBody && (
                <>
                  {analysis.kind === 'secret' && (
                    <button
                      type="button"
                      className={`message-quick-btn${!masked ? ' is-revealed' : ''}`}
                      aria-label={masked ? '显示明文' : '隐藏明文'}
                      aria-pressed={!masked}
                      title={masked ? '显示明文' : '隐藏明文'}
                      disabled={editing}
                      onClick={() => setMasked((prev) => !prev)}
                    >
                      {masked ? (
                        <Eye size={15} aria-hidden="true" />
                      ) : (
                        <EyeOff size={15} aria-hidden="true" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`copy-action-btn${copied ? ' copied' : ''}`}
                    title="复制完整内容"
                    disabled={editing}
                    onClick={() => void copy()}
                  >
                    {copied ? (
                      <>
                        <Check size={14} aria-hidden="true" />
                        <span>已复制</span>
                      </>
                    ) : (
                      <>
                        <Copy size={14} aria-hidden="true" />
                        <span>复制</span>
                      </>
                    )}
                  </button>
                  <span className="visually-hidden" role="status" aria-live="polite">
                    {copyAnnouncement}
                  </span>
                </>
              )}
              <button
                type="button"
                className={`message-quick-btn${message.isStarred ? ' is-active' : ''}`}
                aria-label={message.isStarred ? '取消收藏' : '收藏消息'}
                aria-pressed={message.isStarred}
                title={message.isStarred ? '取消收藏' : '收藏'}
                onClick={onStar}
              >
                <Star
                  size={15}
                  fill={message.isStarred ? 'currentColor' : 'none'}
                  aria-hidden="true"
                />
              </button>
              <div className="message-more-btn">
                <ActionMenu label="更多消息操作" actions={actions} />
              </div>
            </div>
          </footer>
        </article>
      </MessageContextMenu>
      {confirmDelete && (
        <ConfirmDialog
          title="删除这条消息？"
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            onDelete();
          }}
        >
          消息及附件将从所有设备移除，删除后无法恢复。
        </ConfirmDialog>
      )}
    </>
  );
}
