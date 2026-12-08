import { compareFingerprints } from '../dsp/analysis';
import type {
  EnvironmentalFingerprint,
  FingerprintComparison,
  MeasurementSession,
} from '../types/acoustic';
import {
  compareSessionsSync,
  type DspWorkerRequest,
  type DspWorkerResponse,
  type SessionComparisonResult,
} from './dsp.worker';

/** Comparisons queue at most this many requests before running inline. */
const MAX_PENDING_REQUESTS = 8;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  /** Main-thread recomputation used if the worker fails or the queue is full. */
  run: () => unknown;
}

class DspWorkerClient {
  private worker: Worker | null = null;
  /** Set after a worker runtime error: later calls stay on the main thread. */
  private syncOnly = false;
  private pending = new Map<string, PendingRequest>();

  private getWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (!this.worker) {
      try {
        this.worker = new Worker(new URL('./dsp.worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (event: MessageEvent<DspWorkerResponse>) => {
          const msg = event.data;
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          if (msg.type === 'error') {
            entry.reject(new Error(msg.error));
          } else {
            entry.resolve(msg.result);
          }
        };
        this.worker.onerror = () => {
          // A runtime failure degrades the client permanently: in-flight work is
          // recomputed on the main thread and later calls skip the worker.
          this.degrade();
        };
      } catch {
        this.worker = null;
      }
    }
    return this.worker;
  }

  private enqueue<T>(run: () => T, request: (id: string) => DspWorkerRequest): Promise<T> {
    const worker = this.syncOnly ? null : this.getWorker();
    if (!worker || this.pending.size >= MAX_PENDING_REQUESTS) {
      // No worker, or the queue is full: compute inline rather than back up.
      try {
        return Promise.resolve(run());
      } catch (err) {
        return Promise.reject(err);
      }
    }
    return new Promise<T>((resolve, reject) => {
      const id = `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        run,
      });
      worker.postMessage(request(id));
    });
  }

  async compareFingerprints(
    a: EnvironmentalFingerprint,
    b: EnvironmentalFingerprint
  ): Promise<FingerprintComparison> {
    return this.enqueue(
      () => compareFingerprints(a, b),
      (id) => ({ id, type: 'compare_fingerprints', a, b })
    );
  }

  async compareSessions(
    a: MeasurementSession,
    b: MeasurementSession
  ): Promise<SessionComparisonResult> {
    return this.enqueue(
      () => compareSessionsSync(a, b),
      (id) => ({ id, type: 'compare_sessions', a, b })
    );
  }

  /**
   * Recompute every in-flight comparison on the main thread after a worker
   * runtime error, then keep future calls on the main thread. Nothing is lost
   * silently and the failure does not reject work the browser can still do.
   */
  private degrade(): void {
    this.syncOnly = true;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    const entries = [...this.pending.values()];
    this.pending.clear();
    for (const entry of entries) {
      try {
        entry.resolve(entry.run());
      } catch (err) {
        entry.reject(err);
      }
    }
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const [, entry] of this.pending) {
      entry.reject(new Error('DSP worker disposed'));
    }
    this.pending.clear();
  }
}

export const dspWorkerClient = new DspWorkerClient();
