import { PayloadTooLargeException } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import type { Request } from 'express';
import type { StorageEngine } from 'multer';
import { Transform } from 'node:stream';

const STREAM_ABORT_DRAIN_TIMEOUT_MS = 2_000;

interface RequestUploadState {
  bytes: number;
  exceeded: boolean;
  detachStream?: () => void;
}

interface BoundedMulterConfig {
  maxTotalFileBytes: number;
  maxRawBodyBytes: number;
  tooLargeMessage: string;
  limits: NonNullable<MulterOptions['limits']>;
}

type ExtendedMulterOptions = MulterOptions & {
  streamHandler?: (req: Request, busboy: NodeJS.WritableStream) => void;
};

class BoundedMemoryStorage implements StorageEngine {
  constructor(
    private readonly states: WeakMap<object, RequestUploadState>,
    private readonly maxTotalBytes: number,
    private readonly message: string,
  ) {}

  private getState(req: Request): RequestUploadState {
    let state = this.states.get(req);
    if (!state) {
      state = { bytes: 0, exceeded: false };
      this.states.set(req, state);
    }
    return state;
  }

  _handleFile(
    req: Request,
    file: Express.Multer.File,
    cb: (error?: unknown, info?: Partial<Express.Multer.File>) => void,
  ): void {
    const state = this.getState(req);
    const chunks: Buffer[] = [];
    let settled = false;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      file.stream.removeListener('data', onData);
      file.stream.removeListener('end', onEnd);
      file.stream.removeListener('error', onError);
      file.stream.resume();
      state.detachStream?.();
      cb(error);
    };

    const onData = (chunk: Buffer) => {
      if (settled) return;
      state.bytes += chunk.length;
      if (state.bytes > this.maxTotalBytes) {
        state.exceeded = true;
        req.res?.setHeader('Connection', 'close');
        fail(new PayloadTooLargeException(this.message));
        return;
      }
      chunks.push(chunk);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      const buffer = Buffer.concat(chunks);
      chunks.length = 0;
      cb(null, { buffer, size: buffer.length });
    };

    const onError = (error: Error) => fail(error);

    if (state.exceeded) {
      fail(new PayloadTooLargeException(this.message));
      return;
    }

    file.stream.on('data', onData);
    file.stream.on('end', onEnd);
    file.stream.on('error', onError);
  }

  _removeFile(_req: Request, file: Express.Multer.File, cb: (error: Error | null) => void): void {
    delete (file as Partial<Express.Multer.File>).buffer;
    cb(null);
  }
}

/**
 * Bounds both raw multipart stream bytes (including Transfer-Encoding: chunked
 * requests without Content-Length) and cumulative buffered file bytes across
 * all uploaded files on a request.
 */
export function createBoundedMulterOptions(config: BoundedMulterConfig): MulterOptions {
  const states = new WeakMap<object, RequestUploadState>();
  const storage = new BoundedMemoryStorage(
    states,
    config.maxTotalFileBytes,
    config.tooLargeMessage,
  );

  const options: ExtendedMulterOptions = {
    storage,
    limits: config.limits,
    streamHandler: (req: Request, busboy: NodeJS.WritableStream) => {
      let state = states.get(req);
      if (!state) {
        state = { bytes: 0, exceeded: false };
        states.set(req, state);
      }
      let received = 0;
      let exceeded = false;
      let detached = false;
      let abortTimer: ReturnType<typeof setTimeout> | undefined;

      const clearAbortTimer = () => {
        if (abortTimer) {
          clearTimeout(abortTimer);
          abortTimer = undefined;
        }
      };

      const scheduleDestroyIfStalled = () => {
        if (abortTimer) return;
        abortTimer = setTimeout(() => {
          if (!req.destroyed) req.destroy();
        }, STREAM_ABORT_DRAIN_TIMEOUT_MS);
        abortTimer.unref?.();
      };

      const detachStream = () => {
        if (detached) return;
        detached = true;
        req.unpipe(limiter);
        limiter.unpipe(busboy);
        if (state.exceeded || exceeded) {
          scheduleDestroyIfStalled();
        }
      };

      state.detachStream = detachStream;

      const limiter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          if (exceeded || detached) {
            callback();
            return;
          }
          received += chunk.length;
          if (received > config.maxRawBodyBytes) {
            exceeded = true;
            state.exceeded = true;
            req.res?.setHeader('Connection', 'close');
            callback(new PayloadTooLargeException('上传内容超过大小限制'));
            return;
          }
          callback(null, chunk);
        },
      });

      limiter.on('error', (err) => {
        detachStream();
        busboy.emit('error', err);
      });

      req.once('end', clearAbortTimer);
      req.once('close', clearAbortTimer);
      busboy.once('close', () => {
        detachStream();
        clearAbortTimer();
      });

      req.pipe(limiter).pipe(busboy);
    },
  };

  return options;
}
