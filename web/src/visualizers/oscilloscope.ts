import type { VisualizerFrame, VisualizerPlugin } from './types';

function clampSampleOffset(byteValue: number): number {
  if (!Number.isFinite(byteValue)) {
    return 0;
  }
  const clamped = Math.max(0, Math.min(255, byteValue));
  return (clamped - 128) / 128;
}

function drawReticleGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  ctx.strokeStyle = '#0e3315';
  ctx.lineWidth = 1;

  const horizontalSteps = 4;
  for (let i = 1; i < horizontalSteps; i++) {
    const y = Math.round((i / horizontalSteps) * height) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  const verticalSteps = 8;
  for (let i = 1; i < verticalSteps; i++) {
    const x = Math.round((i / verticalSteps) * width) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
}

/**
 * Creates the Classic Winamp phosphor-green time-domain oscilloscope over a dark-green reticle.
 */
export function createOscilloscopeVisualizer(): VisualizerPlugin {
  return {
    id: 'oscilloscope',
    name: 'Oscilloscope',
    description: 'Phosphor-green time-domain waveform over recessed LCD reticle gridlines',

    render(ctx: CanvasRenderingContext2D, frame: VisualizerFrame): void {
      if (frame.width <= 0 || frame.height <= 0) {
        return;
      }

      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, frame.width, frame.height);

      drawReticleGrid(ctx, frame.width, frame.height);

      const centerY = frame.height / 2;
      const amplitudeScale = frame.height * 0.42;

      ctx.strokeStyle = '#00ff00';
      ctx.lineWidth = 2;
      ctx.beginPath();

      const samples = frame.timeDomainData;
      if (!frame.isPlaying || samples.length === 0) {
        ctx.moveTo(0, centerY);
        ctx.lineTo(frame.width, centerY);
        ctx.stroke();
        return;
      }

      if (samples.length === 1) {
        const y = centerY - clampSampleOffset(samples[0]) * amplitudeScale;
        ctx.moveTo(0, y);
        ctx.lineTo(frame.width, y);
        ctx.stroke();
        return;
      }

      const lastIndex = samples.length - 1;
      for (let i = 0; i < samples.length; i++) {
        const x = (i / lastIndex) * frame.width;
        const y = centerY - clampSampleOffset(samples[i]) * amplitudeScale;
        if (i === 0) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    },
  };
}
