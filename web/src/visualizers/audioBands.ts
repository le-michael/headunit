import type { VisualizerFrame } from './types';

/**
 * Aggregated normalized energy levels across frequency bands in `[0, 1]`.
 */
export interface EnergyProfile {
  bass: number;
  mid: number;
  treble: number;
  overall: number;
}

/**
 * Clamps a numeric scalar cleanly into `[0, 1]`, mapping non-finite values to `0`.
 */
export function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function scaleByteRatio(byteValue: number): number {
  if (!Number.isFinite(byteValue) || byteValue <= 0) {
    return 0;
  }
  if (byteValue >= 255) {
    return 1;
  }
  return byteValue / 255;
}

/**
 * Samples the peak FFT byte intensity for `bandIndex` of `bandCount` within the lower
 * 75% of frequency bins, returning a clamped scalar in `[0, 1]`.
 */
export function sampleBandPeak(
  frequencyData: Uint8Array,
  bandIndex: number,
  bandCount: number,
): number {
  if (
    frequencyData.length === 0 ||
    !Number.isFinite(bandIndex) ||
    !Number.isFinite(bandCount)
  ) {
    return 0;
  }

  const count = Math.floor(bandCount);
  const idx = Math.floor(bandIndex);
  if (count <= 0 || idx < 0 || idx >= count) {
    return 0;
  }

  const usableBins = Math.max(1, Math.floor(frequencyData.length * 0.75));
  const startBin = Math.floor((idx * usableBins) / count);
  const endBin = Math.min(
    frequencyData.length,
    Math.max(startBin + 1, Math.floor(((idx + 1) * usableBins) / count)),
  );

  let peakByte = 0;
  for (let i = startBin; i < endBin; i++) {
    const val = frequencyData[i];
    if (Number.isFinite(val) && val > peakByte) {
      peakByte = val;
    }
  }
  return scaleByteRatio(peakByte);
}

/**
 * Averages FFT byte energy across `[startRatio, endRatio]` of `frequencyData` into `[0, 1]`.
 */
export function sampleBandAverage(
  frequencyData: Uint8Array,
  startRatio: number,
  endRatio: number,
): number {
  if (
    frequencyData.length === 0 ||
    !Number.isFinite(startRatio) ||
    !Number.isFinite(endRatio)
  ) {
    return 0;
  }

  const start = clampUnit(startRatio);
  const end = clampUnit(endRatio);
  if (end <= start) {
    return 0;
  }

  const len = frequencyData.length;
  const startBin = Math.min(len - 1, Math.max(0, Math.floor(start * len)));
  const endBin = Math.min(len, Math.max(startBin + 1, Math.ceil(end * len)));

  let sum = 0;
  let count = 0;
  for (let i = startBin; i < endBin; i++) {
    const val = frequencyData[i];
    if (Number.isFinite(val)) {
      sum += Math.min(255, Math.max(0, val));
      count++;
    }
  }

  if (count === 0) {
    return 0;
  }
  return clampUnit(sum / (count * 255));
}

/**
 * Populates a bass/mid/treble/overall `EnergyProfile` for `frame`, mutating `target` when
 * provided to eliminate per-frame heap allocations.
 */
export function sampleEnergyProfile(
  frame: VisualizerFrame,
  target: EnergyProfile = { bass: 0, mid: 0, treble: 0, overall: 0 },
): EnergyProfile {
  if (!frame.isPlaying || frame.frequencyData.length === 0) {
    target.bass = 0;
    target.mid = 0;
    target.treble = 0;
    target.overall = 0;
    return target;
  }

  const bass = sampleBandAverage(frame.frequencyData, 0, 0.16);
  const mid = sampleBandAverage(frame.frequencyData, 0.16, 0.52);
  const treble = sampleBandAverage(frame.frequencyData, 0.52, 0.88);
  target.bass = bass;
  target.mid = mid;
  target.treble = treble;
  target.overall = clampUnit(bass * 0.45 + mid * 0.35 + treble * 0.2);
  return target;
}

/**
 * Samples a signed waveform displacement in `[-1, 1]` from unsigned 8-bit `timeDomainData`
 * centered around `128`.
 */
export function sampleWaveformOffset(
  timeDomainData: Uint8Array,
  sampleIndex: number,
  sampleCount: number,
): number {
  if (
    timeDomainData.length === 0 ||
    !Number.isFinite(sampleIndex) ||
    !Number.isFinite(sampleCount)
  ) {
    return 0;
  }

  const count = Math.floor(sampleCount);
  const idx = Math.floor(sampleIndex);
  if (count <= 0 || idx < 0 || idx >= count) {
    return 0;
  }

  const sourceIndex =
    count === 1
      ? 0
      : Math.min(
          timeDomainData.length - 1,
          Math.round((idx * (timeDomainData.length - 1)) / (count - 1)),
        );
  const val = timeDomainData[sourceIndex];
  if (!Number.isFinite(val)) {
    return 0;
  }
  const clamped = Math.max(0, Math.min(255, val));
  return Math.max(-1, Math.min(1, (clamped - 128) / 128));
}
