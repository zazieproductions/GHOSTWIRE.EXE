import { useEffect, useRef } from 'react';
import type { DspFrame, FrequencyScale } from '../../types/acoustic';

interface SpectrogramCanvasProps {
  frame: DspFrame | null;
  scale?: FrequencyScale;
  height?: number;
}

/**
 * Maps normalized intensity [0..1] to phosphor-black -> deep green -> bright
 * green -> amber-hot palette. Only evaluated once to build PALETTE_TABLE; the
 * per-frame painting path reads the table instead of recomputing this ramp.
 */
function paletteForNorm(norm: number): [number, number, number] {
  if (norm < 0.25) {
    const t = norm / 0.25;
    return [6, Math.round(9 + t * 32), Math.round(11 + t * 18)];
  }
  if (norm < 0.6) {
    const t = (norm - 0.25) / 0.35;
    return [Math.round(6 + t * 28), Math.round(41 + t * 155), Math.round(29 + t * 65)];
  }
  if (norm < 0.85) {
    const t = (norm - 0.6) / 0.25;
    return [Math.round(34 + t * 210), Math.round(196 - t * 25), Math.round(94 - t * 75)];
  }
  const t = (norm - 0.85) / 0.15;
  return [245, Math.round(171 + t * 75), Math.round(19 + t * 140)];
}

function paletteIndexForDbfs(db: number): number {
  const norm = Math.max(0, Math.min(1, (db + 100) / 92));
  return Math.min(PALETTE_STEPS - 1, Math.round(norm * (PALETTE_STEPS - 1)));
}

// The spectrogram paints one column per displayed frame; the inner loop used
// to re-run the palette math and allocate a [r, g, b] array for every pixel
// row. Precomputing the ramp into a 256-entry lookup table turns the hot path
// into three array reads (and one quantization step of at most ~0.4% color
// distance, which is invisible on this ramp).
const PALETTE_STEPS = 256;
const PALETTE_TABLE = (() => {
  const table = new Uint8Array(PALETTE_STEPS * 3);
  for (let i = 0; i < PALETTE_STEPS; i++) {
    const [r, g, b] = paletteForNorm(i / (PALETTE_STEPS - 1));
    table[i * 3] = r;
    table[i * 3 + 1] = g;
    table[i * 3 + 2] = b;
  }
  return table;
})();

interface SpectrogramContexts {
  width: number;
  offscreen: HTMLCanvasElement;
  octx: CanvasRenderingContext2D;
  ctx: CanvasRenderingContext2D;
}

interface SpectrogramBuffers {
  offscreen: HTMLCanvasElement | null;
  // Reused ImageData for the newest column(s). Rebuilding an ImageData on
  // every frame allocated and filled a fresh buffer ~20 times per second.
  column: ImageData | null;
}

function prepareSpectrogramContexts(
  canvas: HTMLCanvasElement,
  height: number,
  buffers: SpectrogramBuffers
): SpectrogramContexts | null {
  const width = canvas.clientWidth || 640;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  if (!buffers.offscreen) {
    buffers.offscreen = document.createElement('canvas');
  }
  const offscreen = buffers.offscreen;
  if (offscreen.width !== width || offscreen.height !== height) {
    offscreen.width = width;
    offscreen.height = height;
    const octx = offscreen.getContext('2d');
    if (octx) {
      octx.fillStyle = '#06090b';
      octx.fillRect(0, 0, width, height);
    }
  }

  const octx = offscreen.getContext('2d');
  const ctx = canvas.getContext('2d');
  if (!octx || !ctx) return null;
  return { width, offscreen, octx, ctx };
}

function drawSpectrumColumn(
  octx: CanvasRenderingContext2D,
  offscreen: HTMLCanvasElement,
  buffers: SpectrogramBuffers,
  frame: DspFrame,
  width: number,
  height: number,
  shift: number,
  scale: FrequencyScale
): void {
  // Scroll left by 2 pixels using fast GPU blit
  octx.drawImage(offscreen, shift, 0, width - shift, height, 0, 0, width - shift, height);

  // Reuse the column ImageData across frames; only reallocate when the
  // geometry changes (viewport resize or height prop).
  let colImg = buffers.column;
  if (!colImg || colImg.width !== shift || colImg.height !== height) {
    colImg = octx.createImageData(shift, height);
    buffers.column = colImg;
  }
  const data = colImg.data;
  const spec = frame.spectrumDbfs;
  const nyquist = frame.sampleRate / 2;
  const minFreq = 20;
  const binWidthHz = frame.binWidthHz;

  for (let y = 0; y < height; y++) {
    // y=0 is top (highest freq), y=height-1 is bottom (lowest freq)
    const normY = 1 - y / Math.max(1, height - 1);
    let freq: number;
    if (scale === 'log') {
      freq = minFreq * Math.pow(nyquist / minFreq, normY);
    } else {
      freq = normY * nyquist;
    }
    const bin = Math.min(
      spec.length - 1,
      Math.max(1, Math.round(freq / binWidthHz))
    );
    // Three table reads replace the per-row color computation and the
    // [r, g, b] tuple allocation the previous per-row call made.
    const pal = paletteIndexForDbfs(spec[bin]) * 3;
    const r = PALETTE_TABLE[pal];
    const g = PALETTE_TABLE[pal + 1];
    const b = PALETTE_TABLE[pal + 2];
    const rowStart = y * shift * 4;
    for (let dx = 0; dx < shift; dx++) {
      const idx = rowStart + dx * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  octx.putImageData(colImg, width - shift, 0);
}

function drawFrequencyAxis(
  ctx: CanvasRenderingContext2D,
  frame: DspFrame | null,
  height: number,
  scale: FrequencyScale
): void {
  ctx.fillStyle = 'rgba(6, 9, 11, 0.72)';
  ctx.fillRect(0, 0, 44, height);
  ctx.fillStyle = '#86a390';
  ctx.font = '10px monospace';
  const nyquist = frame ? frame.sampleRate / 2 : 24000;
  const minFreq = 20;
  const markers = scale === 'log' ? [100, 500, 2000, 10000] : [2000, 6000, 12000, 18000];
  for (const f of markers) {
    if (f >= nyquist) continue;
    const norm =
      scale === 'log'
        ? (Math.log10(f) - Math.log10(minFreq)) /
          (Math.log10(nyquist) - Math.log10(minFreq))
        : f / nyquist;
    const y = (1 - norm) * (height - 1);
    ctx.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, 4, Math.max(10, Math.min(height - 4, y + 3)));
  }
}

function drawSpectrogram(
  canvas: HTMLCanvasElement,
  frame: DspFrame | null,
  scale: FrequencyScale,
  height: number,
  buffers: SpectrogramBuffers
): void {
  const contexts = prepareSpectrogramContexts(canvas, height, buffers);
  if (!contexts) return;
  const { width, offscreen, octx, ctx } = contexts;

  if (frame) {
    drawSpectrumColumn(octx, offscreen, buffers, frame, width, height, 2, scale);
  }

  ctx.drawImage(offscreen, 0, 0);
  drawFrequencyAxis(ctx, frame, height, scale);
}

export function SpectrogramCanvas({
  frame,
  scale = 'log',
  height = 175,
}: SpectrogramCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const buffersRef = useRef<SpectrogramBuffers>({
    offscreen: null,
    column: null,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    drawSpectrogram(canvas, frame, scale, height, buffersRef.current);
  }, [frame, scale, height]);

  // Release the offscreen buffer and cached column when the view unmounts.
  useEffect(
    () => () => {
      buffersRef.current.offscreen = null;
      buffersRef.current.column = null;
    },
    []
  );

  return (
    <div className="panel-border rounded-sm overflow-hidden">
      <div className="panel-header px-3 py-1.5 flex items-center justify-between text-[11px] tracking-wider text-[#86a390]">
        <span>SCROLLING SPECTROGRAM // TIME × FREQUENCY × ENERGY</span>
        <span className="text-[#5e7a68]">
          Palette: -100 dBFS (dark) → -8 dBFS (amber)
        </span>
      </div>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Scrolling frequency spectrogram; colour maps -100 dBFS (dark) to -8 dBFS (amber)"
        className="w-full block"
        style={{ height }}
      />
    </div>
  );
}
