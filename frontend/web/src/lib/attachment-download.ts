import { attachmentBlob } from '../services/attachments.ts';

export interface AttachmentDownloadManagerOptions {
  fetcher?: (token: string, path: string) => Promise<Blob>;
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
  triggerDownload?: (url: string, filename: string) => void;
  revokeDelayMs?: number;
}

function defaultTriggerDownload(url: string, filename: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export class AttachmentDownloadManager {
  private readonly fetcher: (token: string, path: string) => Promise<Blob>;
  private readonly createObjectURL: (blob: Blob) => string;
  private readonly revokeObjectURL: (url: string) => void;
  private readonly triggerDownload: (url: string, filename: string) => void;
  private readonly revokeDelayMs: number;
  private readonly inFlight = new Map<string, Promise<void>>();
  private readonly listeners = new Map<string, Set<() => void>>();
  private readonly pendingRevokes = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: AttachmentDownloadManagerOptions = {}) {
    this.fetcher = options.fetcher ?? ((token, path) => attachmentBlob(token, path));
    this.createObjectURL = options.createObjectURL ?? ((blob) => URL.createObjectURL(blob));
    this.revokeObjectURL = options.revokeObjectURL ?? ((url) => URL.revokeObjectURL(url));
    this.triggerDownload = options.triggerDownload ?? defaultTriggerDownload;
    this.revokeDelayMs = options.revokeDelayMs ?? 30_000;
  }

  private keyFor(token: string, path: string) {
    return `${token}|${path}`;
  }

  private notify(key: string) {
    const subs = this.listeners.get(key);
    if (!subs) return;
    for (const listener of subs) listener();
  }

  isDownloading(token: string, path: string): boolean {
    return this.inFlight.has(this.keyFor(token, path));
  }

  subscribe(token: string, path: string, listener: () => void): () => void {
    const key = this.keyFor(token, path);
    let subs = this.listeners.get(key);
    if (!subs) {
      subs = new Set();
      this.listeners.set(key, subs);
    }
    subs.add(listener);
    return () => {
      subs?.delete(listener);
      if (subs && subs.size === 0) {
        this.listeners.delete(key);
      }
    };
  }

  download(token: string, path: string, filename: string): Promise<void> {
    const key = this.keyFor(token, path);
    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const task = (async () => {
      const blob = await this.fetcher(token, path);
      const url = this.createObjectURL(blob);
      this.triggerDownload(url, filename);
      const timer = setTimeout(() => {
        this.revokeObjectURL(url);
        this.pendingRevokes.delete(url);
      }, this.revokeDelayMs);
      this.pendingRevokes.set(url, timer);
    })().finally(() => {
      if (this.inFlight.get(key) === task) {
        this.inFlight.delete(key);
      }
      this.notify(key);
    });

    this.inFlight.set(key, task);
    this.notify(key);
    return task;
  }
}

export const attachmentDownloads = new AttachmentDownloadManager();
