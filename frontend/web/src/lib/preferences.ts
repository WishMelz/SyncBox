import { useEffect, useState } from 'react';

export type SendShortcut = 'enter' | 'mod-enter';

const STORAGE_KEY = 'syncbox-send-shortcut';

const listeners = new Set<() => void>();
let fallbackShortcut: SendShortcut = 'enter';
let storageListenerBound = false;

function isSendShortcut(value: unknown): value is SendShortcut {
  return value === 'enter' || value === 'mod-enter';
}

function readStoredShortcut(): SendShortcut {
  if (typeof window === 'undefined') {
    return fallbackShortcut;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (isSendShortcut(raw)) {
      fallbackShortcut = raw;
      return raw;
    }
  } catch {
    return fallbackShortcut;
  }
  return fallbackShortcut;
}

function notify(): void {
  listeners.forEach((listener) => {
    listener();
  });
}

function ensureStorageListener(): void {
  if (storageListenerBound || typeof window === 'undefined') {
    return;
  }
  storageListenerBound = true;
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    fallbackShortcut = isSendShortcut(event.newValue) ? event.newValue : 'enter';
    notify();
  });
}

export function getSendShortcut(): SendShortcut {
  return readStoredShortcut();
}

export function setSendShortcut(mode: SendShortcut): void {
  fallbackShortcut = mode;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // Ignore storage failures in private browsing / restricted environments.
    }
  }
  notify();
}

export function useSendShortcut(): [SendShortcut, (mode: SendShortcut) => void] {
  const [shortcut, setShortcut] = useState<SendShortcut>(() => getSendShortcut());

  useEffect(() => {
    ensureStorageListener();
    const sync = () => {
      const next = getSendShortcut();
      setShortcut((prev) => (prev === next ? prev : next));
    };
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  return [shortcut, setSendShortcut];
}
