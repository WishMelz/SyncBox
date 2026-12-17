import { useEffect, useRef, useState } from 'react';
import {
  addSyncEventToBatch,
  createSyncBatch,
  parseSseFrames,
  type SyncBatch,
} from '@/lib/sync-events';

const HEARTBEAT_TIMEOUT_MS = 45_000;
const COALESCE_MS = 150;
const INITIAL_BACKOFF_MS = 3_000;
const MAX_BACKOFF_MS = 30_000;

export function useSyncEvents({
  token,
  onBatch,
  onReconnect,
  onExpired,
}: {
  token: string;
  onBatch: (batch: SyncBatch) => void;
  onReconnect: () => void;
  onExpired: () => void;
}) {
  const [sseHealthy, setSseHealthy] = useState(false);
  const handlersRef = useRef({ onBatch, onReconnect, onExpired });
  handlersRef.current = { onBatch, onReconnect, onExpired };

  useEffect(() => {
    let stopped = false;
    let expired = false;
    let connected = false;
    let retryTimer: number | undefined;
    let coalesceTimer: number | undefined;
    let activeController: AbortController | null = null;
    let pendingBatch = createSyncBatch();
    let backoffMs = INITIAL_BACKOFF_MS;
    let hasConnectedOnce = false;

    const flushBatch = () => {
      if (coalesceTimer !== undefined) {
        window.clearTimeout(coalesceTimer);
        coalesceTimer = undefined;
      }
      if (pendingBatch.scopes.size === 0) return;
      const batch = pendingBatch;
      pendingBatch = createSyncBatch();
      handlersRef.current.onBatch(batch);
    };

    const queueEvent = (event: Parameters<typeof addSyncEventToBatch>[1]) => {
      addSyncEventToBatch(pendingBatch, event);
      if (coalesceTimer === undefined) {
        coalesceTimer = window.setTimeout(flushBatch, COALESCE_MS);
      }
    };

    const clearRetryTimer = () => {
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
        retryTimer = undefined;
      }
    };

    const connect = async () => {
      if (stopped || expired) return;
      clearRetryTimer();
      const controller = new AbortController();
      activeController = controller;
      let timeoutId: number | undefined;
      const resetHeartbeatTimeout = () => {
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        timeoutId = window.setTimeout(() => {
          controller.abort();
        }, HEARTBEAT_TIMEOUT_MS);
      };

      try {
        resetHeartbeatTimeout();
        const response = await fetch('/api/v1/events', {
          headers: { Accept: 'text/event-stream', Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (response.status === 401) {
          expired = true;
          connected = false;
          setSseHealthy(false);
          handlersRef.current.onExpired();
          return;
        }
        if (!response.ok || !response.body) {
          throw new Error('event stream unavailable');
        }
        connected = true;
        setSseHealthy(true);
        backoffMs = INITIAL_BACKOFF_MS;
        const isReconnect = hasConnectedOnce;
        hasConnectedOnce = true;
        if (isReconnect) {
          handlersRef.current.onReconnect();
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!stopped) {
          resetHeartbeatTimeout();
          const chunk = await reader.read();
          if (chunk.done) throw new Error('event stream closed');
          buffer += decoder.decode(chunk.value, { stream: true });
          const parsed = parseSseFrames(buffer);
          buffer = parsed.rest;
          for (const event of parsed.events) {
            queueEvent(event);
          }
        }
      } catch {
        connected = false;
        if (activeController === controller) activeController = null;
        if (!stopped && !expired) {
          setSseHealthy(false);
          const baseDelay = backoffMs;
          backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
          const jitter = Math.round(baseDelay * (Math.random() * 0.25));
          retryTimer = window.setTimeout(() => {
            retryTimer = undefined;
            void connect();
          }, baseDelay + jitter);
        }
      } finally {
        connected = false;
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        if (activeController === controller) activeController = null;
      }
    };

    const reconnectImmediatelyIfDisconnected = () => {
      if (stopped || expired || connected) return;
      if (retryTimer !== undefined || !activeController) {
        clearRetryTimer();
        backoffMs = INITIAL_BACKOFF_MS;
        void connect();
      }
    };

    const handleOnline = () => {
      reconnectImmediatelyIfDisconnected();
    };
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        reconnectImmediatelyIfDisconnected();
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    void connect();
    return () => {
      stopped = true;
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      activeController?.abort();
      clearRetryTimer();
      if (coalesceTimer !== undefined) window.clearTimeout(coalesceTimer);
    };
  }, [token]);

  return { sseHealthy };
}
