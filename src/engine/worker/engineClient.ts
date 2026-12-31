import type {
  WorkerEnvelopeRequest,
  WorkerEnvelopeResponse,
  WorkerRequest,
  WorkerResponseMap,
} from '@/engine/worker/protocol';
import { DataEngineRuntime } from '@/engine/worker/dataEngine.worker';

export class RequestCancelledError extends Error {
  constructor() {
    super('Query superseded by a newer request');
    this.name = 'RequestCancelledError';
  }
}

export function isRequestCancelled(err: unknown): boolean {
  return err instanceof RequestCancelledError;
}

interface PendingEntry {
  resolve: (val: unknown) => void;
  reject: (err: Error) => void;
  channel?: string;
}

class EngineClient {
  private worker: Worker | null = null;
  private fallbackRuntime: DataEngineRuntime | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingEntry>();
  private channelLatestId = new Map<string, number>();

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (typeof Worker === 'undefined') {
      if (!this.fallbackRuntime) this.fallbackRuntime = new DataEngineRuntime();
      return null;
    }

    try {
      const w = new Worker(new URL('./dataEngine.worker.ts', import.meta.url), {
        type: 'module',
      });
      w.onmessage = (event: MessageEvent<WorkerEnvelopeResponse>) => {
        const { id, ok, result, error } = event.data;
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);
        if (entry.channel && this.channelLatestId.get(entry.channel) !== id) {
          // Superseded by a newer request on the same channel
          entry.reject(new RequestCancelledError());
          return;
        }
        if (entry.channel) {
          this.channelLatestId.delete(entry.channel);
        }
        if (ok) entry.resolve(result);
        else entry.reject(new Error(error ?? 'Worker query failed'));
      };
      w.onerror = (event) => {
        console.error('Data engine worker error — respawning:', event);
        for (const [, entry] of this.pending) {
          entry.reject(new Error('Data engine worker restarted after an error'));
        }
        this.pending.clear();
        this.channelLatestId.clear();
        try {
          w.terminate();
        } catch {
          // Ignore terminate error
        }
        this.worker = null;
      };
      this.worker = w;
      return w;
    } catch {
      if (!this.fallbackRuntime) this.fallbackRuntime = new DataEngineRuntime();
      return null;
    }
  }

  async request<T extends WorkerRequest>(
    payload: T,
    transferOrOpts?: Transferable[] | { transfer?: Transferable[]; channel?: string }
  ): Promise<WorkerResponseMap[T['type']]> {
    const transfer = Array.isArray(transferOrOpts) ? transferOrOpts : transferOrOpts?.transfer;
    const channel = Array.isArray(transferOrOpts) ? undefined : transferOrOpts?.channel;

    const worker = this.ensureWorker();
    if (!worker) {
      const runtime = this.fallbackRuntime ?? (this.fallbackRuntime = new DataEngineRuntime());
      return runtime.handleRequest(payload) as WorkerResponseMap[T['type']];
    }

    const id = this.nextId++;

    // Coalesce/cancel any superseded in-flight request on the same UI channel
    if (channel) {
      const prevId = this.channelLatestId.get(channel);
      if (prevId !== undefined) {
        const prevEntry = this.pending.get(prevId);
        if (prevEntry) {
          this.pending.delete(prevId);
          prevEntry.reject(new RequestCancelledError());
        }
      }
      this.channelLatestId.set(channel, id);
    }

    return new Promise((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (val: unknown) => void,
        reject,
        channel,
      });
      const msg: WorkerEnvelopeRequest = { id, payload };
      if (transfer && transfer.length > 0) {
        worker.postMessage(msg, transfer);
      } else {
        worker.postMessage(msg);
      }
    });
  }
}

export const engineClient = new EngineClient();
