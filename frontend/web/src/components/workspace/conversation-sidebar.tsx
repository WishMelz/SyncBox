import {
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Inbox,
  LogOut,
  MessageSquare,
  Moon,
  Pencil,
  Pin,
  Plus,
  Search,
  Settings,
  Star,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { ActionMenu } from '@/components/ui/action-menu';
import { BrandIcon } from '@/components/ui/brand-icon';
import { Button } from '@/components/ui/button';
import { HighlightText } from '@/components/ui/highlight-text';
import { ConversationContextMenu } from '@/components/chat/conversation-context-menu';
import { SyncStatus } from '@/components/layout/sync-status';
import { toggleTheme, useThemeMode } from '@/lib/theme';
import type { Conversation, Page } from '@/services/conversations';

function formatConversationTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
  return date.toLocaleDateString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
  });
}

function conversationAvatarTone(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return hash % 6;
}

function conversationAvatarGlyph(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) return '';
  const first = Array.from(trimmed)[0] ?? '';
  return /^[a-z]$/i.test(first) ? first.toUpperCase() : first;
}

export function ConversationSidebar({
  hidden,
  userName,
  conversations,
  selectedId,
  listLoading,
  search,
  query,
  page,
  busy,
  pinBusy,
  connected,
  lastSyncedAt,
  onlineDeviceCount,
  totalDeviceCount,
  devicesLoaded,
  onSearchChange,
  onPageChange,
  onSelect,
  onCreateConversation,
  onOpenDevices,
  onOpenSettings,
  onOpenFavorites,
  onOpenFiles,
  onTogglePin,
  onOpenDialog,
  onRetrySync,
  onLogout,
}: {
  hidden: boolean;
  userName: string;
  conversations: Page<Conversation>;
  selectedId?: string;
  listLoading: boolean;
  search: string;
  query: string;
  page: number;
  busy: boolean;
  pinBusy: boolean;
  connected: boolean;
  lastSyncedAt: number | null;
  onlineDeviceCount: number;
  totalDeviceCount: number;
  devicesLoaded: boolean;
  onSearchChange: (value: string) => void;
  onPageChange: (nextPage: number) => void;
  onSelect: (conversation: Conversation) => void;
  onCreateConversation: () => void;
  onOpenDevices: () => void;
  onOpenSettings: () => void;
  onOpenFavorites: () => void;
  onOpenFiles: () => void;
  onTogglePin: (conversation: Conversation) => void;
  onOpenDialog: (kind: 'rename' | 'delete', target: Conversation) => void;
  onRetrySync: () => void;
  onLogout: () => void;
}) {
  const [, , resolvedTheme] = useThemeMode();
  const nextTheme = resolvedTheme === 'dark' ? 'light' : 'dark';
  const devicesLabel = devicesLoaded ? `${onlineDeviceCount} 台在线` : '设备';
  const devicesTitle = devicesLoaded
    ? `在线设备 ${onlineDeviceCount} / ${totalDeviceCount} 台，点击查看或管理`
    : '查看在线设备';

  return (
    <aside className={`conversation-pane ${hidden ? 'mobile-hidden' : ''}`}>
      <div className="workspace-brand">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="brand desktop-brand">
            <BrandIcon size={22} />
            <span>SyncBox</span>
          </div>
          <h1 className="mobile-list-title">SyncBox</h1>
          {!connected && (
            <SyncStatus
              compact
              connected={connected}
              lastSyncedAt={lastSyncedAt}
              onRetry={onRetrySync}
            />
          )}
        </div>
        <div className="workspace-header-actions">
          <button
            type="button"
            className="theme-toggle-btn"
            aria-label={nextTheme === 'dark' ? '切换到深色主题' : '切换到浅色主题'}
            title={nextTheme === 'dark' ? '切换到深色主题' : '切换到浅色主题'}
            onClick={toggleTheme}
          >
            {resolvedTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="sidebar-create"
            aria-label="创建会话"
            title="新建会话"
            onClick={onCreateConversation}
          >
            <Plus size={16} />
          </Button>
        </div>
      </div>

      <div className="sidebar-search-row">
        <label className="search-box">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            enterKeyHint="search"
            spellCheck={false}
            aria-label="搜索会话、文案或密钥"
            placeholder="搜索会话、文案或密钥…"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
          />
          {search && (
            <button
              type="button"
              className="icon-btn"
              aria-label="清空搜索"
              onClick={() => onSearchChange('')}
            >
              <X size={14} />
            </button>
          )}
        </label>
      </div>

      <div className="sidebar-intro">
        <h2>会话</h2>
        <div className="sidebar-actions">
          <button
            type="button"
            className="favorites-entry"
            aria-label="查看收藏"
            title="查看已收藏的常用文案与密钥"
            onClick={onOpenFavorites}
          >
            <Star size={14} />
            <span>收藏</span>
          </button>
        </div>
      </div>

      <div className="conversation-list" aria-busy={listLoading}>
        {listLoading && (
          <p className="list-loading" role="status">
            正在加载会话…
          </p>
        )}
        {!listLoading &&
          conversations.items.map((c) => {
            const unread = selectedId === c.id ? 0 : (c.unreadCount ?? 0);
            const glyph = conversationAvatarGlyph(c.title);
            return (
              <ConversationContextMenu
                key={c.id}
                conversation={c}
                disabled={busy || pinBusy}
                onPin={() => onTogglePin(c)}
                onRename={() => onOpenDialog('rename', c)}
                onDelete={() => onOpenDialog('delete', c)}
              >
                <div
                  className={`conversation-row-shell ${selectedId === c.id ? 'selected' : ''} ${c.isPinned ? 'pinned' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(c)}
                    className={`conversation-row ${selectedId === c.id ? 'active' : ''}`}
                  >
                    <span
                      className="conversation-avatar"
                      data-tone={conversationAvatarTone(c.id)}
                      aria-hidden="true"
                    >
                      {glyph || <Inbox size={18} />}
                    </span>
                    <span className="conversation-text">
                      <span className="conversation-title">
                        <span className="conversation-name">
                          <HighlightText text={c.title} query={query} />
                        </span>
                        {c.isPinned && (
                          <span className="conversation-pin" title="已置顶">
                            <Pin size={12} fill="currentColor" aria-hidden="true" />
                          </span>
                        )}
                        <time className="tabular-nums">{formatConversationTime(c.updatedAt)}</time>
                      </span>
                      <span className="conversation-preview-row">
                        <span className="conversation-preview">
                          {c.preview ? <HighlightText text={c.preview} query={query} /> : '暂无消息'}
                        </span>
                        {unread > 0 && (
                          <span
                            className="conversation-unread tabular-nums"
                            aria-label={`${unread} 条未读`}
                          >
                            {unread > 99 ? '99+' : unread}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                  <div className="conversation-more-trigger">
                    <ActionMenu
                      label={`会话操作：${c.title}`}
                      disabled={busy || pinBusy}
                      actions={[
                        {
                          label: c.isPinned ? '取消置顶' : '置顶',
                          icon: <Pin size={15} />,
                          onSelect: () => onTogglePin(c),
                        },
                        {
                          label: '改名',
                          icon: <Pencil size={15} />,
                          onSelect: () => onOpenDialog('rename', c),
                          opensDialog: true,
                        },
                        {
                          label: '删除',
                          icon: <Trash2 size={15} />,
                          onSelect: () => onOpenDialog('delete', c),
                          danger: true,
                          opensDialog: true,
                        },
                      ]}
                    />
                  </div>
                </div>
              </ConversationContextMenu>
            );
          })}
        {!listLoading && !conversations.items.length && (
          <div className="list-empty">
            <MessageSquare size={26} />
            <p>{!connected ? '暂时无法连接服务' : query ? '没有找到相关会话' : '还没有会话'}</p>
            <small>
              {query
                ? '试试其他文案、密钥或批注关键词'
                : '新建一个会话，在多端极速同步文案、密钥与链接'}
            </small>
            {!connected && (
              <button type="button" onClick={onRetrySync}>
                重新连接
              </button>
            )}
          </div>
        )}
      </div>

      {conversations.totalPages > 1 && (
        <div className="pagination">
          <button
            type="button"
            disabled={page === 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="上一页会话"
          >
            <ChevronLeft size={16} />
          </button>
          <span className="tabular-nums">
            {page} / {conversations.totalPages}
          </span>
          <button
            type="button"
            disabled={page >= conversations.totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="下一页会话"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}

      <div className="sidebar-footer-tools">
        <button
          type="button"
          className="online-devices-pill"
          onClick={onOpenDevices}
          aria-label={devicesLoaded ? `${onlineDeviceCount} 台设备在线` : '查看设备状态'}
          title={devicesTitle}
        >
          <span
            className={`online-dot ${onlineDeviceCount > 0 ? 'active' : ''}`}
            aria-hidden="true"
          />
          <span>{devicesLabel}</span>
        </button>
        <div className="sidebar-footer-actions">
          <button
            type="button"
            className="icon-btn"
            aria-label="查看文件"
            title="文件中心"
            onClick={onOpenFiles}
          >
            <FolderOpen size={16} />
          </button>
          <button
            type="button"
            className="icon-btn desktop-settings-entry"
            aria-label="打开设置"
            title={`设置（${userName}）`}
            onClick={onOpenSettings}
          >
            <Settings size={16} />
          </button>
          <button
            type="button"
            className="icon-btn desktop-settings-entry"
            aria-label="退出登录"
            title={`退出登录（${userName}）`}
            onClick={onLogout}
          >
            <LogOut size={16} />
          </button>
        </div>
      </div>
    </aside>
  );
}
