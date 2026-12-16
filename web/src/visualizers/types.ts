import type * as THREE from 'three';

/**
 * Per-frame canvas dimensions and audio analysis data passed to a visualizer plugin.
 * Frequency and time-domain arrays contain unsigned 8-bit values in `0..255` (`128` is
 * the silent zero-crossing center for `timeDomainData`). Buffers are reused across frames,
 * so plugins must copy them before retaining references. `timestampMs` is the frame
 * timestamp in milliseconds, or `0` for static idle / reduced-motion frames.
 * When `reducedMotion` is `true`, plugins should render a static non-reactive frame
 * (callers that omit it may still signal static frames via `timestampMs === 0`).
 */
export interface VisualizerFrame {
  readonly width: number;
  readonly height: number;
  readonly frequencyData: Uint8Array;
  readonly timeDomainData: Uint8Array;
  readonly isPlaying: boolean;
  readonly timestampMs: number;
  readonly reducedMotion?: boolean;
}

/**
 * Pluggable 2D canvas audio visualizer renderer.
 * `id` must be a non-empty, non-whitespace string unique within a registry.
 */
export interface Canvas2DVisualizerPlugin {
  readonly kind?: '2d';
  readonly id: string;
  readonly name: string;
  readonly description: string;
  render(ctx: CanvasRenderingContext2D, frame: VisualizerFrame): void;
  reset?(): void;
}

/**
 * Active Three.js scene lifecycle instance created by a `ThreeVisualizerPlugin`.
 * Implementations must release all owned geometries and materials inside `dispose()`.
 */
export interface ThreeVisualizerScene {
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  /**
   * Advances scene state for the current frame.
   * `deltaSec` is elapsed time in seconds clamped to `[0, 0.1]` (`0` on static idle
   * or reduced-motion frames).
   */
  update(frame: VisualizerFrame, deltaSec: number): void;
  /**
   * Updates camera projection or viewport-dependent state for positive CSS pixel dimensions.
   */
  resize(width: number, height: number): void;
  reset?(): void;
  dispose(): void;
}

/**
 * Pluggable Three.js WebGL2 audio visualizer renderer.
 * `id` must be a non-empty, non-whitespace string unique within a registry.
 */
export interface ThreeVisualizerPlugin {
  readonly kind: '3d';
  readonly id: string;
  readonly name: string;
  readonly description: string;
  createScene(): ThreeVisualizerScene;
  reset?(): void;
}

/**
 * Discriminated union of supported 2D canvas and Three.js 3D visualizer plugins.
 */
export type VisualizerPlugin = Canvas2DVisualizerPlugin | ThreeVisualizerPlugin;

/**
 * Narrows a `VisualizerPlugin` to `ThreeVisualizerPlugin` when `plugin.kind === '3d'`.
 */
export function isThreeVisualizerPlugin(
  plugin: VisualizerPlugin,
): plugin is ThreeVisualizerPlugin {
  return plugin.kind === '3d';
}

/**
 * Minimal renderer contract consumed by `ThreeVisualizerHost`, allowing deterministic
 * test doubles without requiring a browser WebGL2 GPU context.
 */
export interface ThreeRendererLike {
  setPixelRatio(value: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  render(scene: THREE.Scene, camera: THREE.Camera): void;
  dispose(): void;
}

/**
 * Factory creating a `ThreeRendererLike` for a canvas, or returning `null` when WebGL2
 * is unavailable.
 */
export type ThreeRendererFactory = (
  canvas: HTMLCanvasElement,
) => ThreeRendererLike | null;

/**
 * Mutable, subscribable collection of registered audio visualizer plugins.
 */
export interface VisualizerRegistry {
  list(): readonly VisualizerPlugin[];
  get(id: string): VisualizerPlugin | undefined;
  register(plugin: VisualizerPlugin): void;
  unregister(id: string): boolean;
  getNextId(currentId: string | null): string | null;
  subscribe(listener: () => void): () => void;
}

/**
 * Snapshot of sampled frequency and time-domain audio buffers for a single frame.
 */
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
