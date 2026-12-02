import type { VisualizerFrame, VisualizerPlugin } from './types';

const BAR_COUNT = 16;
const DECAY_FACTOR = 0.78;
const DECAY_FLOOR_STEP = 0.01;

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

// Averages the lower 75% FFT bin slice for barIndex and scales the result to [0, 1].
function averageBandLevel(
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

  let sum = 0;
  let count = 0;
  for (let i = startBin; i < endBin && i < frequencyData.length; i++) {
    sum += frequencyData[i];
    count++;
  }
  if (count === 0) {
    return 0;
  }
  return clampUnit(sum / (count * 255));
}

function drawMirroredColumn(
  ctx: CanvasRenderingContext2D,
  x: number,
  barWidth: number,
  centerY: number,
  maxHalfHeight: number,
  level: number,
): void {
  const totalReach = Math.max(1, Math.round(level * maxHalfHeight));
  const greenReach = Math.min(totalReach, Math.round(maxHalfHeight * 0.55));
  const amberEnd = Math.min(totalReach, Math.round(maxHalfHeight * 0.82));

  if (greenReach > 0) {
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(x, centerY - greenReach, barWidth, greenReach);
    ctx.fillRect(x, centerY, barWidth, greenReach);
  }

  if (amberEnd > greenReach) {
    const amberSpan = amberEnd - greenReach;
    ctx.fillStyle = '#ffcc00';
    ctx.fillRect(x, centerY - amberEnd, barWidth, amberSpan);
    ctx.fillRect(x, centerY + greenReach, barWidth, amberSpan);
  }

  if (totalReach > amberEnd) {
    const redSpan = totalReach - amberEnd;
    ctx.fillStyle = '#ff2222';
    ctx.fillRect(x, centerY - totalReach, barWidth, redSpan);
    ctx.fillRect(x, centerY + amberEnd, barWidth, redSpan);
  }
}

/**
 * Creates the center-mirrored retro VU energy bar visualizer with smoothed decay.
 */
export function createMirrorBarsVisualizer(): VisualizerPlugin {
  const smoothedLevels = new Array<number>(BAR_COUNT).fill(0);

  return {
    id: 'mirror-bars',
    name: 'Mirror VU Bars',
    description: 'Center-mirrored retro VU energy bars with smoothed decay',

    render(ctx: CanvasRenderingContext2D, frame: VisualizerFrame): void {
      if (frame.width <= 0 || frame.height <= 0) {
        return;
      }

      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, frame.width, frame.height);

      const centerY = Math.floor(frame.height / 2);
      ctx.fillStyle = '#0e3315';
      ctx.fillRect(0, centerY, frame.width, 1);

      const padX = frame.width > 16 ? 4 : 0;
      const padY = frame.height > 12 ? 3 : 0;
      const innerWidth = Math.max(1, frame.width - padX * 2);
      const maxHalfHeight = Math.max(1, centerY - padY);

      const gap = innerWidth >= BAR_COUNT * 4 ? 2 : 1;
      const barWidth = Math.max(
        1,
        Math.floor((innerWidth - gap * (BAR_COUNT - 1)) / BAR_COUNT),
      );
      const totalBarsWidth = barWidth * BAR_COUNT + gap * (BAR_COUNT - 1);
      const startX = padX + Math.max(0, Math.floor((innerWidth - totalBarsWidth) / 2));

      for (let i = 0; i < BAR_COUNT; i++) {
        const target = frame.isPlaying
          ? averageBandLevel(frame.frequencyData, i, BAR_COUNT)
          : 0;

        if (target >= smoothedLevels[i]) {
          smoothedLevels[i] = target;
        } else {
          smoothedLevels[i] = Math.max(
            0,
            smoothedLevels[i] * DECAY_FACTOR - DECAY_FLOOR_STEP,
          );
        }

        if (smoothedLevels[i] <= 0.01) {
          continue;
        }

        const x = startX + i * (barWidth + gap);
        drawMirroredColumn(
          ctx,
          x,
          barWidth,
          centerY,
          maxHalfHeight,
          smoothedLevels[i],
        );
      }
    },

    reset(): void {
      smoothedLevels.fill(0);
    },
  };
}
