import { describe, expect, it } from 'vitest';
import { inferBroadActivity } from '../analysis';
import { analyzeTimeDomainFrame, toActivityFrame } from '../metrics';
import type { ActivityFrame } from '../../types/acoustic';

const SAMPLE_RATE = 48000;
const FFT_SIZE = 2048;

function frame(timestampMs: number, amplitude: number): ActivityFrame {
  const samples = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) {
    samples[i] = amplitude * Math.sin((2 * Math.PI * 440 * i) / SAMPLE_RATE);
  }
  const { frame: dspFrame } = analyzeTimeDomainFrame(samples, {
    sampleRate: SAMPLE_RATE,
    fftSize: FFT_SIZE,
    timestampMs,
  });
  return toActivityFrame(dspFrame);
}

/**
 * Amplitude-modulated 440 Hz tone, one frame every `intervalMs`. The envelope
 * switches between two levels at `rateHz`, and `jitterMs` shifts each timestamp
 * to imitate display-frame timing that is not evenly spaced.
 */
function pulseTrain(
  intervalMs: number,
  rateHz: number,
  count: number,
  jitterMs = 0
): ActivityFrame[] {
  const frames: ActivityFrame[] = [];
  let t = 20_000;
  for (let i = 0; i < count; i++) {
    const loud = Math.sin((2 * Math.PI * rateHz * (i * intervalMs)) / 1000) > 0;
    const jitter = jitterMs === 0 ? 0 : ((i % 5) - 2) * (jitterMs / 2);
    frames.push(frame(t + jitter, loud ? 0.35 : 0.02));
    t += intervalMs;
  }
  return frames;
}

describe('Activity cadence under irregular frame timing', () => {
  it('recovers a 2 Hz cadence from jittered capture timing', () => {
    const result = inferBroadActivity(pulseTrain(50, 2, 80, 20));

    expect(result.cadenceReliable).toBe(true);
    expect(result.gapCount).toBe(0);
    expect(result.detectedPeriodHz).not.toBeNull();
    expect(result.detectedPeriodHz ?? 0).toBeGreaterThan(1.5);
    expect(result.detectedPeriodHz ?? 0).toBeLessThan(2.6);
    expect(result.samplingNote).toContain('Evenly sampled');
  });

  it('suppresses the cadence estimate when frames are dropped', () => {
    // Keep two of every four frames: the missing pairs create 150 ms gaps
    // against a 50 ms median interval.
    const frames = pulseTrain(50, 2, 80).filter(
      (_, i) => i % 4 === 0 || i % 4 === 1
    );
    const result = inferBroadActivity(frames);

    expect(result.gapCount).toBeGreaterThan(0);
    expect(result.cadenceReliable).toBe(false);
    expect(result.detectedPeriodHz).toBeNull();
    expect(result.periodicityStrength).toBe(0);
    expect(result.samplingNote).toContain('Irregular sampling');
  });

  it('does not count a level change across a gap as a transient', () => {
    const frames = [
      frame(0, 0.02),
      frame(50, 0.02),
      frame(50 + 4000, 0.35),
      frame(50 + 4050, 0.35),
    ];
    const result = inferBroadActivity(frames);

    expect(result.gapCount).toBe(1);
    expect(result.transientCount).toBe(0);
    expect(result.samplingNote).toContain('Irregular sampling');
  });

  it('reports empty-window sampling state without an estimate', () => {
    const result = inferBroadActivity([]);
    expect(result.frameCount).toBe(0);
    expect(result.cadenceReliable).toBe(false);
    expect(result.detectedPeriodHz).toBeNull();
    expect(result.samplingNote).toContain('No frames buffered');
  });
});
