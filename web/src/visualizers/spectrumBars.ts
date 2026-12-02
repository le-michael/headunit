import type { VisualizerFrame, VisualizerPlugin } from './types';

const BAR_COUNT = 16;
const PEAK_DECAY_PER_FRAME = 0.03;

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

// Maps barIndex onto the lower 75% of FFT frequency bins and returns the peak byte scaled to [0, 1].
function readPeakBandLevel(
  frequencyData: Uint8Array,
  barIndex: number,
  barCount: number,
): number {
  if (frequencyData.length === 0 || barCount <= 0) {
    return 0;
  }
  const usableBins = Math.max(1, Math.floor(frequencyData.length * 0.75));
  const startBin = Math.floor((barIndex * usableBins) / barCount);
  const endBin = Math.max(
    startBin + 1,
    Math.floor(((barIndex + 1) * usableBins) / barCount),
  );

  let peakByte = 0;
  for (let i = startBin; i < endBin && i < frequencyData.length; i++) {
    if (frequencyData[i] > peakByte) {
      peakByte = frequencyData[i];
    }
  }
  return clampUnit(peakByte / 255);
}

function segmentColor(segmentIndex: number, segmentCount: number): string {
  const ratio = (segmentIndex + 1) / Math.max(1, segmentCount);
  if (ratio > 0.8) {
    return '#ff2222';
  }
  if (ratio > 0.55) {
    return '#ffcc00';
  }
  return '#00ff00';
}

/**
 * Creates the Classic Winamp 2.x segmented spectrum analyzer with falling peak-hold caps.
 */
export function createSpectrumBarsVisualizer(): VisualizerPlugin {
  const peaks = new Array<number>(BAR_COUNT).fill(0);

  return {
    id: 'spectrum-bars',
    name: 'Spectrum Bars',
    description: 'Classic Winamp segmented frequency bars with falling peak-hold caps',

    render(ctx: CanvasRenderingContext2D, frame: VisualizerFrame): void {
      if (frame.width <= 0 || frame.height <= 0) {
        return;
      }

      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, frame.width, frame.height);

      const padX = frame.width > 16 ? 4 : 0;
      const padY = frame.height > 12 ? 4 : 0;
      const innerWidth = Math.max(1, frame.width - padX * 2);
      const innerHeight = Math.max(1, frame.height - padY * 2);

      const gap = innerWidth >= BAR_COUNT * 4 ? 2 : 1;
      const barWidth = Math.max(
        1,
        Math.floor((innerWidth - gap * (BAR_COUNT - 1)) / BAR_COUNT),
      );
      const totalBarsWidth = barWidth * BAR_COUNT + gap * (BAR_COUNT - 1);
      const startX = padX + Math.max(0, Math.floor((innerWidth - totalBarsWidth) / 2));

      const segmentCount = Math.max(4, Math.min(16, Math.floor(innerHeight / 4)));
      const segPitch = innerHeight / segmentCount;
      const segHeight = Math.max(1, Math.floor(segPitch) - 1);
      const bottomY = padY + innerHeight;

      for (let i = 0; i < BAR_COUNT; i++) {
        const level = frame.isPlaying
          ? readPeakBandLevel(frame.frequencyData, i, BAR_COUNT)
          : 0;

        if (level >= peaks[i]) {
          peaks[i] = level;
        } else {
          peaks[i] = Math.max(0, peaks[i] - PEAK_DECAY_PER_FRAME);
        }

        const x = startX + i * (barWidth + gap);
        const litSegments = Math.round(level * segmentCount);

        for (let seg = 0; seg < litSegments; seg++) {
          const y = Math.round(bottomY - (seg + 1) * segPitch);
          ctx.fillStyle = segmentColor(seg, segmentCount);
          ctx.fillRect(x, y, barWidth, segHeight);
        }

        if (peaks[i] > 0.01) {
          const peakSegment = Math.min(
            segmentCount - 1,
            Math.max(0, Math.floor(peaks[i] * segmentCount)),
          );
          const peakY = Math.max(padY, Math.round(bottomY - (peakSegment + 1) * segPitch));
          ctx.fillStyle = '#ff2222';
          ctx.fillRect(x, peakY, barWidth, Math.min(2, segHeight));
        }
      }
    },

    reset(): void {
      peaks.fill(0);
    },
  };
}
