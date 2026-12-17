import { useEffect, useState } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'syncbox-theme';
const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

const listeners = new Set<() => void>();
let fallbackMode: ThemeMode = 'system';
let mediaListenerBound = false;

function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

function readStoredMode(): ThemeMode {
  if (typeof window === 'undefined') {
    return fallbackMode;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (isThemeMode(raw)) {
      fallbackMode = raw;
      return raw;
    }
  } catch {
    return fallbackMode;
  }
  return fallbackMode;
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  try {
    return window.matchMedia(DARK_MEDIA_QUERY).matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function applyThemeToDocument(mode: ThemeMode, resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') {
    return;
  }
  const root = document.documentElement;
  root.dataset.theme = resolved;
  const colorSchemeValue = mode === 'system' ? 'light dark' : mode;
  root.style.colorScheme = colorSchemeValue;

  const metaColorScheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (metaColorScheme) {
    metaColorScheme.content = colorSchemeValue;
  }

  const metaThemeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (metaThemeColor) {
    metaThemeColor.content = resolved === 'dark' ? '#17212b' : '#ffffff';
  }
}

function notify(): void {
  listeners.forEach((listener) => {
    listener();
  });
}

export function getThemeMode(): ThemeMode {
  return readStoredMode();
}

export function getResolvedTheme(mode?: ThemeMode): ResolvedTheme {
  const effective = mode ?? getThemeMode();
  if (effective === 'system') {
    return getSystemTheme();
  }
  return effective;
}

export function setThemeMode(mode: ThemeMode): void {
  fallbackMode = mode;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // Ignore storage failures in private browsing / restricted environments.
    }
  }
  applyThemeToDocument(mode, getResolvedTheme(mode));
  notify();
}

/**
 * Two-state quick toggle helper: switches to the opposite visual theme, and returns to
 * 'system' when the target matches the current OS preference.
 */
export function toggleTheme(): void {
  const resolved = getResolvedTheme();
  const target: ResolvedTheme = resolved === 'dark' ? 'light' : 'dark';
  setThemeMode(target === getSystemTheme() ? 'system' : target);
}

export function initTheme(): void {
  const mode = getThemeMode();
  applyThemeToDocument(mode, getResolvedTheme(mode));

  if (mediaListenerBound || typeof window === 'undefined') {
    return;
  }
  mediaListenerBound = true;

  if (typeof window.matchMedia === 'function') {
    const media = window.matchMedia(DARK_MEDIA_QUERY);
    const handleMediaChange = () => {
      const currentMode = getThemeMode();
      if (currentMode === 'system') {
        applyThemeToDocument('system', getSystemTheme());
      }
      // Always notify subscribers so labels like "跟随系统（亮/暗）" stay accurate
      // without overriding an explicit user preference.
      notify();
    };
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', handleMediaChange);
    } else if (typeof media.addListener === 'function') {
      media.addListener(handleMediaChange);
    }
  }

  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    const next = isThemeMode(event.newValue) ? event.newValue : 'system';
    fallbackMode = next;
    applyThemeToDocument(next, getResolvedTheme(next));
    notify();
  });
}

export function useThemeMode(): [ThemeMode, (mode: ThemeMode) => void, ResolvedTheme] {
  const [state, setState] = useState<{
    mode: ThemeMode;
    resolved: ResolvedTheme;
    system: ResolvedTheme;
  }>(() => {
    const mode = getThemeMode();
    return { mode, resolved: getResolvedTheme(mode), system: getSystemTheme() };
  });

  useEffect(() => {
    const sync = () => {
      const mode = getThemeMode();
      const resolved = getResolvedTheme(mode);
      const system = getSystemTheme();
      setState((prev) =>
        prev.mode === mode && prev.resolved === resolved && prev.system === system
          ? prev
          : { mode, resolved, system },
      );
    };
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  return [state.mode, setThemeMode, state.resolved];
}
