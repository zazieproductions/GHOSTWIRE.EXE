import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildEnvironmentalFingerprint } from '../../dsp/analysis';
import { analyzeTimeDomainFrame, toFeatureFrame } from '../../dsp/metrics';
import type { EnvironmentalFingerprint, FeatureFrame } from '../../types/acoustic';

function fingerprint(label: string): EnvironmentalFingerprint {
  const frames: FeatureFrame[] = [];
  for (let i = 0; i < 30; i++) {
    const samples = new Float32Array(2048);
    for (let s = 0; s < samples.length; s++) {
      samples[s] = 0.2 * Math.sin((2 * Math.PI * 500 * s) / 48000);
    }
    const { frame } = analyzeTimeDomainFrame(samples, {
      sampleRate: 48000,
      fftSize: 2048,
      timestampMs: 1000 + i * 50,
    });
    frames.push(toFeatureFrame(frame));
  }
  return buildEnvironmentalFingerprint(frames, label, 'synthetic');
}

describe('DspWorkerClient fallback', () => {
  afterEach(() => {
    delete (globalThis as { Worker?: unknown }).Worker;
    vi.resetModules();
  });

  it('computes a comparison inline when no worker is available', async () => {
    const { dspWorkerClient } = await import('../dspWorkerClient');
    const result = await dspWorkerClient.compareFingerprints(
      fingerprint('A'),
      fingerprint('B')
    );
    expect(result.comparable).toBe(true);
    expect(result.cosineSimilarity).toBeGreaterThan(0.99);
  });

  it('recomputes in-flight work when the worker fails at runtime', async () => {
    class FailingWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      terminate(): void {}
      postMessage(): void {
        queueMicrotask(() => this.onerror?.());
      }
    }
    (globalThis as { Worker?: unknown }).Worker = FailingWorker;

    const { dspWorkerClient } = await import('../dspWorkerClient');
    const result = await dspWorkerClient.compareFingerprints(
      fingerprint('A'),
      fingerprint('B')
    );
    expect(result.comparable).toBe(true);

    // The client stays on the main thread after a runtime failure.
    const again = await dspWorkerClient.compareFingerprints(
      fingerprint('A'),
      fingerprint('B')
    );
    expect(again.comparable).toBe(true);
  });
});
