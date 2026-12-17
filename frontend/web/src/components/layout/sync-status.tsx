import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

export function SyncStatus({
  connected,
  lastSyncedAt,
  onRetry,
  compact = false,
}: {
  connected: boolean;
  lastSyncedAt: number | null;
  onRetry: () => void;
  compact?: boolean;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const elapsed = Math.max(0, Math.floor((now - (lastSyncedAt ?? now)) / 60_000));
  const fullLabel = !connected
    ? '连接中断 · 点击重试'
    : !lastSyncedAt
      ? '正在连接…'
      : `已同步 · ${elapsed ? `${elapsed} 分钟前` : '刚刚'}`;
  const visibleLabel = compact
    ? !connected
      ? '连接中断'
      : !lastSyncedAt
        ? '连接中…'
        : '已同步'
    : !connected
      ? '连接中断 · 重试'
      : !lastSyncedAt
        ? '正在连接…'
        : `已同步 · ${elapsed ? `${elapsed} 分钟前` : '刚刚'}`;

  return (
    <button
      type="button"
      className={`sync-status ${connected ? '' : 'sync-interrupted'}`}
      onClick={onRetry}
      title={`${fullLabel}（点击重新同步）`}
      aria-label={fullLabel}
    >
      {connected ? (
        <span
          className={`online-dot ${lastSyncedAt ? 'active' : ''}`}
          aria-hidden="true"
        />
      ) : (
        <RefreshCw size={11} aria-hidden="true" />
      )}
      <span>{visibleLabel}</span>
    </button>
  );
}
