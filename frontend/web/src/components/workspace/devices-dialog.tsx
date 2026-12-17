import { useEffect, useRef } from 'react';
import {
  Globe,
  Laptop,
  Monitor,
  Pencil,
  RefreshCw,
  Smartphone,
  Tablet,
  Trash2,
  X,
} from 'lucide-react';
import type { Device, DevicePlatform } from '@/services/devices';

const ONLINE_WINDOW_MS = 90_000;

export function isDeviceOnline(device: Device, now = Date.now()): boolean {
  if (typeof device.online === 'boolean') return device.online;
  const lastSeen = Date.parse(device.lastSeenAt);
  return Number.isFinite(lastSeen) && now - lastSeen <= ONLINE_WINDOW_MS;
}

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

function platformLabel(platform: DevicePlatform): string {
  switch (platform) {
    case 'ios':
      return 'iOS';
    case 'ipados':
      return 'iPadOS';
    case 'macos':
      return 'macOS';
    case 'windows':
      return 'Windows';
    case 'linux':
      return 'Linux';
    case 'android':
      return 'Android';
    case 'web':
      return 'Web';
    default:
      return '其他设备';
  }
}

function PlatformIcon({ platform }: { platform: DevicePlatform }) {
  switch (platform) {
    case 'ios':
    case 'android':
      return <Smartphone size={17} aria-hidden="true" />;
    case 'ipados':
      return <Tablet size={17} aria-hidden="true" />;
    case 'macos':
    case 'windows':
    case 'linux':
      return <Laptop size={17} aria-hidden="true" />;
    case 'web':
      return <Globe size={17} aria-hidden="true" />;
    default:
      return <Monitor size={17} aria-hidden="true" />;
  }
}

function formatLastSeen(lastSeenAt: string, online: boolean): string {
  const ts = Date.parse(lastSeenAt);
  if (!Number.isFinite(ts)) return '未知';
  if (online) {
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return '刚刚活跃';
    return `${Math.floor(diffSec / 60)} 分钟前活跃`;
  }
  return new Date(ts).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function DevicesDialog({
  devices,
  currentDeviceId,
  deviceEdit,
  deviceName,
  busy,
  loading = false,
  error = '',
  onRefresh,
  onClose,
  onStartEdit,
  onDeviceNameChange,
  onSaveEdit,
  onCancelEdit,
  onRequestRemove,
}: {
  devices: Device[];
  currentDeviceId?: string | null;
  deviceEdit: string | null;
  deviceName: string;
  busy: boolean;
  loading?: boolean;
  error?: string;
  onRefresh: () => void;
  onClose: () => void;
  onStartEdit: (device: Device) => void;
  onDeviceNameChange: (value: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onRequestRemove: (device: Device) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const pointerStartedOutsideRef = useRef(false);
  const lastCompositionEndAtRef = useRef(-Infinity);
  const supportsClosedBy =
    typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const handleClose = () => {
      if (!el.open) onCloseRef.current();
    };
    el.addEventListener('close', handleClose);
    if (!el.open) {
      el.showModal();
    }
    return () => {
      el.removeEventListener('close', handleClose);
      if (el.open) el.close();
      queueMicrotask(() => {
        if (!el.isConnected && previousFocus?.isConnected) {
          previousFocus.focus({ preventScroll: true });
        }
      });
    };
  }, []);

  const now = Date.now();
  const sorted = [...devices].sort((a, b) => {
    const aCurrent = a.id === currentDeviceId ? 1 : 0;
    const bCurrent = b.id === currentDeviceId ? 1 : 0;
    if (aCurrent !== bCurrent) return bCurrent - aCurrent;
    const aOnline = isDeviceOnline(a, now) ? 1 : 0;
    const bOnline = isDeviceOnline(b, now) ? 1 : 0;
    if (aOnline !== bOnline) return bOnline - aOnline;
    return Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt);
  });
  const onlineCount = sorted.filter((d) => isDeviceOnline(d, now)).length;
  const dismissLocked = busy || Boolean(deviceEdit);

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog"
      {...({ closedby: dismissLocked ? 'none' : 'any' } as Record<string, unknown>)}
      aria-labelledby="modal-title"
      onCancel={(e) => {
        if (busy) {
          e.preventDefault();
          return;
        }
        if (deviceEdit) {
          e.preventDefault();
          onCancelEdit();
        }
      }}
      onPointerDown={(e) => {
        if (supportsClosedBy || dismissLocked || e.target !== dialogRef.current) {
          pointerStartedOutsideRef.current = false;
          return;
        }
        pointerStartedOutsideRef.current = isPointerOutsideDialog(dialogRef.current, e);
      }}
      onPointerUp={(e) => {
        const startedOutside = pointerStartedOutsideRef.current;
        pointerStartedOutsideRef.current = false;
        if (!startedOutside || supportsClosedBy || dismissLocked) return;
        if (isPointerOutsideDialog(dialogRef.current, e)) {
          dialogRef.current?.close();
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <h2 id="modal-title">我的设备</h2>
          <span className="device-online-summary" aria-live="polite">
            <span
              className={`online-dot ${onlineCount > 0 ? 'active' : ''}`}
              aria-hidden="true"
            />
            <span className="tabular-nums">
              {onlineCount} / {sorted.length} 在线
            </span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            className="device-refresh-button"
            type="button"
            onClick={onRefresh}
            disabled={busy || loading}
            title="刷新设备状态"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
            刷新
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭弹窗"
            onClick={onClose}
            disabled={busy}
          >
            <X size={18} />
          </button>
        </div>
      </div>
      {error && (
        <p className="error-note mt-3" role="alert">
          {error}
        </p>
      )}
      <div className="device-list">
        {!sorted.length ? (
          <p className="text-center text-muted-foreground">
            {loading ? '正在获取已登记设备…' : '暂无已登记设备'}
          </p>
        ) : (
          sorted.map((d) => {
            const isCurrent = d.id === currentDeviceId;
            const online = isDeviceOnline(d, now);
            return (
              <div
                key={d.id}
                className={isCurrent ? 'rounded-lg bg-secondary/50' : undefined}
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                    isCurrent
                      ? 'bg-secondary text-primary'
                      : 'bg-secondary/60 text-muted-foreground'
                  }`}
                >
                  <PlatformIcon platform={d.platform} />
                </span>
                <span className="device-info">
                  {deviceEdit === d.id ? (
                    <input
                      autoFocus
                      value={deviceName}
                      maxLength={80}
                      disabled={busy}
                      spellCheck={false}
                      enterKeyHint="done"
                      aria-label="设备名称"
                      onChange={(e) => onDeviceNameChange(e.target.value)}
                      onCompositionEnd={(e) => {
                        lastCompositionEndAtRef.current = e.timeStamp;
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          if (
                            e.nativeEvent.isComposing ||
                            e.nativeEvent.keyCode === 229 ||
                            Math.abs(e.timeStamp - lastCompositionEndAtRef.current) < 50
                          ) {
                            return;
                          }
                          e.preventDefault();
                          onSaveEdit();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          onCancelEdit();
                        }
                      }}
                    />
                  ) : (
                    <strong>
                      <span className="truncate">{d.name}</span>
                      {isCurrent && <span className="current-device">· 当前本机</span>}
                    </strong>
                  )}
                  <small>
                    {platformLabel(d.platform)} ·{' '}
                    <span className={`device-presence ${online ? 'online' : 'offline'}`}>
                      <i aria-hidden="true" />
                      {online ? '在线' : '离线'}
                    </span>{' '}
                    · <span className="tabular-nums">{formatLastSeen(d.lastSeenAt, online)}</span>
                  </small>
                  <small className="device-list-id tabular-nums" title={d.id}>
                    ID：{d.id}
                  </small>
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  {isCurrent ? (
                    deviceEdit === d.id ? (
                      <>
                        <button
                          type="button"
                          className="device-edit-button"
                          disabled={busy || !deviceName.trim()}
                          onClick={onSaveEdit}
                        >
                          {busy ? '保存中…' : '保存'}
                        </button>
                        <button
                          type="button"
                          className="device-edit-button"
                          disabled={busy}
                          onClick={onCancelEdit}
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="device-edit-button inline-flex items-center gap-1"
                        onClick={() => onStartEdit(d)}
                      >
                        <Pencil size={12} aria-hidden="true" />
                        改名
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      className="device-edit-button device-remove-button inline-flex items-center gap-1"
                      disabled={busy}
                      onClick={() => onRequestRemove(d)}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                      移除
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </dialog>
  );
}
