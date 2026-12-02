/**
 * Per-frame canvas dimensions and audio analysis data passed to a visualizer plugin.
 * Frequency and time-domain arrays contain unsigned 8-bit values in `0..255` (`128` is
 * the silent zero-crossing center for `timeDomainData`). Buffers are reused across frames,
 * so plugins must copy them before retaining references. `timestampMs` is the frame
 * timestamp in milliseconds, or `0` for static idle / reduced-motion frames.
 */
export interface VisualizerFrame {
  readonly width: number;
  readonly height: number;
  readonly frequencyData: Uint8Array;
  readonly timeDomainData: Uint8Array;
  readonly isPlaying: boolean;
  readonly timestampMs: number;
}

/**
 * Pluggable 2D canvas audio visualizer renderer.
 * `id` must be a non-empty, non-whitespace string unique within a registry.
 */
export interface VisualizerPlugin {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  render(ctx: CanvasRenderingContext2D, frame: VisualizerFrame): void;
  reset?(): void;
}

export interface VisualizerRegistry {
  list(): readonly VisualizerPlugin[];
  get(id: string): VisualizerPlugin | undefined;
  register(plugin: VisualizerPlugin): void;
  unregister(id: string): boolean;
  getNextId(currentId: string | null): string | null;
  subscribe(listener: () => void): () => void;
}

export interface AudioSampleSnapshot {
  readonly frequencyData: Uint8Array;
  readonly timeDomainData: Uint8Array;
  readonly hasLiveSignal: boolean;
}

/**
 * Bridge wrapping Web Audio `AnalyserNode` sampling for an `HTMLMediaElement`.
 * Calling `detach()` releases only this bridge's local reference and keeps audio output
 * connected so playback is never muted.
 */
export interface AudioAnalyserBridge {
  attach(element: HTMLMediaElement): boolean;
  detach(): void;
  resume(): void;
  isSupported(): boolean;
  isAttached(): boolean;
  sample(isPlaying: boolean): AudioSampleSnapshot;
}
