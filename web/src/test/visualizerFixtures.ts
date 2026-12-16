import * as THREE from 'three';
import type {
  Canvas2DVisualizerPlugin,
  ThreeRendererFactory,
  ThreeRendererLike,
  ThreeVisualizerPlugin,
  ThreeVisualizerScene,
  VisualizerFrame,
} from '../visualizers/types';

export interface CanvasDrawCall {
  op:
    | 'clearRect'
    | 'fillRect'
    | 'strokeRect'
    | 'beginPath'
    | 'moveTo'
    | 'lineTo'
    | 'stroke'
    | 'save'
    | 'restore';
  args: number[];
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
}

export interface FakeCanvasContextHandle {
  ctx: CanvasRenderingContext2D;
  calls: CanvasDrawCall[];
  reset(): void;
}

export function createFakeCanvasContext(): FakeCanvasContextHandle {
  const calls: CanvasDrawCall[] = [];
  let currentFillStyle = '#000000';
  let currentStrokeStyle = '#000000';
  let currentLineWidth = 1;

  function record(op: CanvasDrawCall['op'], args: number[] = []): void {
    calls.push({
      op,
      args,
      fillStyle: currentFillStyle,
      strokeStyle: currentStrokeStyle,
      lineWidth: currentLineWidth,
    });
  }

  const fakeCtx = {
    get fillStyle(): string {
      return currentFillStyle;
    },
    set fillStyle(value: string | CanvasGradient | CanvasPattern) {
      currentFillStyle = String(value);
    },
    get strokeStyle(): string {
      return currentStrokeStyle;
    },
    set strokeStyle(value: string | CanvasGradient | CanvasPattern) {
      currentStrokeStyle = String(value);
    },
    get lineWidth(): number {
      return currentLineWidth;
    },
    set lineWidth(value: number) {
      currentLineWidth = value;
    },
    clearRect(x: number, y: number, w: number, h: number): void {
      record('clearRect', [x, y, w, h]);
    },
    fillRect(x: number, y: number, w: number, h: number): void {
      record('fillRect', [x, y, w, h]);
    },
    strokeRect(x: number, y: number, w: number, h: number): void {
      record('strokeRect', [x, y, w, h]);
    },
    beginPath(): void {
      record('beginPath');
    },
    moveTo(x: number, y: number): void {
      record('moveTo', [x, y]);
    },
    lineTo(x: number, y: number): void {
      record('lineTo', [x, y]);
    },
    stroke(): void {
      record('stroke');
    },
    save(): void {
      record('save');
    },
    restore(): void {
      record('restore');
    },
  };

  return {
    ctx: fakeCtx as unknown as CanvasRenderingContext2D,
    calls,
    reset(): void {
      calls.length = 0;
      currentFillStyle = '#000000';
      currentStrokeStyle = '#000000';
      currentLineWidth = 1;
    },
  };
}

export interface FakeAudioContextController {
  AudioContextCtor: typeof AudioContext;
  instances: number;
  createMediaElementSourceCalls: number;
  resumeCalls: number;
  closeCalls: number;
  connectedToDestination: boolean;
  setFrequencyData(values: ArrayLike<number>): void;
  setTimeDomainData(values: ArrayLike<number>): void;
  setState(state: AudioContextState): void;
}

export function createFakeAudioContextCtor(options?: {
  initialState?: AudioContextState;
  fftSize?: number;
  throwOnConstruct?: boolean;
  throwOnCreateSource?: boolean;
  throwOnCreateAnalyser?: boolean;
}): FakeAudioContextController {
  let state: AudioContextState = options?.initialState ?? 'running';
  const defaultFftSize = options?.fftSize ?? 256;
  let instances = 0;
  let createMediaElementSourceCalls = 0;
  let resumeCalls = 0;
  let closeCalls = 0;
  let connectedToDestination = false;
  let frequencySource: number[] = [];
  let timeDomainSource: number[] = [];

  class FakeAudioContext {
    readonly destination = { kind: 'destination' } as unknown as AudioDestinationNode;

    constructor() {
      if (options?.throwOnConstruct) {
        throw new Error('FakeAudioContext construction blocked');
      }
      instances++;
    }

    get state(): AudioContextState {
      return state;
    }

    createMediaElementSource(_element: HTMLMediaElement): MediaElementAudioSourceNode {
      createMediaElementSourceCalls++;
      if (options?.throwOnCreateSource) {
        throw new Error('FakeAudioContext createMediaElementSource failed');
      }
      const node = {
        connect: (target: unknown): unknown => {
          if (target === this.destination) {
            connectedToDestination = true;
          }
          return target;
        },
        disconnect: (): void => {
          connectedToDestination = false;
        },
      };
      return node as unknown as MediaElementAudioSourceNode;
    }

    createAnalyser(): AnalyserNode {
      if (options?.throwOnCreateAnalyser) {
        throw new Error('FakeAudioContext createAnalyser failed');
      }
      let currentFftSize = defaultFftSize;
      const analyser = {
        get fftSize(): number {
          return currentFftSize;
        },
        set fftSize(value: number) {
          currentFftSize = value;
        },
        get frequencyBinCount(): number {
          return Math.max(1, Math.floor(currentFftSize / 2));
        },
        smoothingTimeConstant: 0.8,
        connect: (target: unknown): unknown => {
          if (target === this.destination) {
            connectedToDestination = true;
          }
          return target;
        },
        disconnect: (): void => {
          connectedToDestination = false;
        },
        getByteFrequencyData(target: Uint8Array): void {
          target.fill(0);
          const count = Math.min(target.length, frequencySource.length);
          for (let i = 0; i < count; i++) {
            target[i] = frequencySource[i];
          }
        },
        getByteTimeDomainData(target: Uint8Array): void {
          target.fill(128);
          const count = Math.min(target.length, timeDomainSource.length);
          for (let i = 0; i < count; i++) {
            target[i] = timeDomainSource[i];
          }
        },
      };
      return analyser as unknown as AnalyserNode;
    }

    resume(): Promise<void> {
      resumeCalls++;
      state = 'running';
      return Promise.resolve();
    }

    close(): Promise<void> {
      closeCalls++;
      state = 'closed';
      return Promise.resolve();
    }
  }

  return {
    AudioContextCtor: FakeAudioContext as unknown as typeof AudioContext,
    get instances(): number {
      return instances;
    },
    get createMediaElementSourceCalls(): number {
      return createMediaElementSourceCalls;
    },
    get resumeCalls(): number {
      return resumeCalls;
    },
    get closeCalls(): number {
      return closeCalls;
    },
    get connectedToDestination(): boolean {
      return connectedToDestination;
    },
    setFrequencyData(values: ArrayLike<number>): void {
      frequencySource = Array.from(values);
    },
    setTimeDomainData(values: ArrayLike<number>): void {
      timeDomainSource = Array.from(values);
    },
    setState(nextState: AudioContextState): void {
      state = nextState;
    },
  };
}

export interface FakeVisualizerPluginHandle {
  plugin: Canvas2DVisualizerPlugin;
  renderedFrames: VisualizerFrame[];
  resetCount: number;
}

export function createFakeVisualizerPlugin(
  overrides?: Partial<Omit<Canvas2DVisualizerPlugin, 'render' | 'reset'>> & {
    onRender?: (ctx: CanvasRenderingContext2D, frame: VisualizerFrame) => void;
  },
): FakeVisualizerPluginHandle {
  const renderedFrames: VisualizerFrame[] = [];
  let resetCount = 0;

  const plugin: Canvas2DVisualizerPlugin = {
    ...(overrides?.kind !== undefined ? { kind: overrides.kind } : {}),
    id: overrides?.id ?? 'fake-visualizer',
    name: overrides?.name ?? 'Fake Visualizer',
    description: overrides?.description ?? 'Test visualizer plugin',
    render(ctx: CanvasRenderingContext2D, frame: VisualizerFrame): void {
      renderedFrames.push({
        width: frame.width,
        height: frame.height,
        frequencyData: new Uint8Array(frame.frequencyData),
        timeDomainData: new Uint8Array(frame.timeDomainData),
        isPlaying: frame.isPlaying,
        timestampMs: frame.timestampMs,
        ...(frame.reducedMotion !== undefined
          ? { reducedMotion: frame.reducedMotion }
          : {}),
      });
      overrides?.onRender?.(ctx, frame);
    },
    reset(): void {
      resetCount++;
    },
  };

  return {
    plugin,
    renderedFrames,
    get resetCount(): number {
      return resetCount;
    },
  };
}

export interface FakeThreeRendererHandle {
  readonly canvas: HTMLCanvasElement;
  readonly pixelRatios: number[];
  readonly sizeCalls: Array<{
    width: number;
    height: number;
    updateStyle: boolean | undefined;
  }>;
  readonly renderCalls: Array<{ scene: THREE.Scene; camera: THREE.Camera }>;
  readonly disposeCalls: number;
}

export interface FakeThreeRendererFactoryHandle {
  readonly factory: ThreeRendererFactory;
  readonly createdRenderers: FakeThreeRendererHandle[];
  readonly callCount: number;
}

export function createFakeThreeRendererFactory(options?: {
  failOnCreate?: boolean;
  throwOnCreate?: boolean;
  throwOnRender?: boolean;
}): FakeThreeRendererFactoryHandle {
  const createdRenderers: FakeThreeRendererHandle[] = [];
  let callCount = 0;

  const factory: ThreeRendererFactory = (
    canvas: HTMLCanvasElement,
  ): ThreeRendererLike | null => {
    callCount++;
    if (options?.throwOnCreate) {
      throw new Error('FakeThreeRendererFactory creation failed');
    }
    if (options?.failOnCreate) {
      return null;
    }

    const pixelRatios: number[] = [];
    const sizeCalls: Array<{
      width: number;
      height: number;
      updateStyle: boolean | undefined;
    }> = [];
    const renderCalls: Array<{ scene: THREE.Scene; camera: THREE.Camera }> = [];
    let disposeCalls = 0;

    const renderer: ThreeRendererLike = {
      setPixelRatio(value: number): void {
        pixelRatios.push(value);
      },
      setSize(width: number, height: number, updateStyle?: boolean): void {
        sizeCalls.push({ width, height, updateStyle });
        if (canvas.width !== width) {
          canvas.width = width;
        }
        if (canvas.height !== height) {
          canvas.height = height;
        }
      },
      render(scene: THREE.Scene, camera: THREE.Camera): void {
        if (options?.throwOnRender) {
          throw new Error('FakeThreeRenderer render failed');
        }
        renderCalls.push({ scene, camera });
      },
      dispose(): void {
        disposeCalls++;
      },
    };

    createdRenderers.push({
      canvas,
      pixelRatios,
      sizeCalls,
      renderCalls,
      get disposeCalls(): number {
        return disposeCalls;
      },
    });

    return renderer;
  };

  return {
    factory,
    createdRenderers,
    get callCount(): number {
      return callCount;
    },
  };
}

export interface FakeThreeUpdatedFrame {
  readonly frame: VisualizerFrame;
  readonly deltaSec: number;
}

export interface FakeThreeVisualizerPluginHandle {
  readonly plugin: ThreeVisualizerPlugin;
  readonly createSceneCalls: number;
  readonly updatedFrames: FakeThreeUpdatedFrame[];
  readonly resizes: Array<{ width: number; height: number }>;
  readonly resetCount: number;
  readonly disposeCount: number;
}

export function createFakeThreeVisualizerPlugin(
  overrides?: Partial<
    Omit<ThreeVisualizerPlugin, 'kind' | 'createScene' | 'reset'>
  > & {
    throwOnCreateScene?: boolean;
    throwOnUpdate?: boolean;
    throwOnResize?: boolean;
    throwOnReset?: boolean;
    throwOnDispose?: boolean;
  },
): FakeThreeVisualizerPluginHandle {
  let createSceneCalls = 0;
  const updatedFrames: FakeThreeUpdatedFrame[] = [];
  const resizes: Array<{ width: number; height: number }> = [];
  let resetCount = 0;
  let disposeCount = 0;

  const plugin: ThreeVisualizerPlugin = {
    kind: '3d',
    id: overrides?.id ?? 'fake-three-visualizer',
    name: overrides?.name ?? 'Fake Three Visualizer',
    description: overrides?.description ?? 'Test 3D visualizer plugin',
    createScene(): ThreeVisualizerScene {
      createSceneCalls++;
      if (overrides?.throwOnCreateScene) {
        throw new Error('Fake 3D createScene failed');
      }

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, 640 / 148, 0.1, 100);

      return {
        scene,
        camera,
        update(frame: VisualizerFrame, deltaSec: number): void {
          updatedFrames.push({
            frame: {
              width: frame.width,
              height: frame.height,
              frequencyData: new Uint8Array(frame.frequencyData),
              timeDomainData: new Uint8Array(frame.timeDomainData),
              isPlaying: frame.isPlaying,
              timestampMs: frame.timestampMs,
              ...(frame.reducedMotion !== undefined
                ? { reducedMotion: frame.reducedMotion }
                : {}),
            },
            deltaSec,
          });
          if (overrides?.throwOnUpdate) {
            throw new Error('Fake 3D update failed');
          }
        },
        resize(width: number, height: number): void {
          resizes.push({ width, height });
          if (overrides?.throwOnResize) {
            throw new Error('Fake 3D resize failed');
          }
        },
        reset(): void {
          resetCount++;
          if (overrides?.throwOnReset) {
            throw new Error('Fake 3D reset failed');
          }
        },
        dispose(): void {
          disposeCount++;
          if (overrides?.throwOnDispose) {
            throw new Error('Fake 3D dispose failed');
          }
        },
      };
    },
  };

  return {
    plugin,
    get createSceneCalls(): number {
      return createSceneCalls;
    },
    updatedFrames,
    resizes,
    get resetCount(): number {
      return resetCount;
    },
    get disposeCount(): number {
      return disposeCount;
    },
  };
}

export interface ManualRafController {
  flushNextFrame(timestampMs?: number): boolean;
  pendingCount(): number;
  requestedCount(): number;
  cancelledIds: number[];
  restore(): void;
}

export function createManualRafController(): ManualRafController {
  const hasWindow = typeof window !== 'undefined';
  const originalGlobalRaf = globalThis.requestAnimationFrame;
  const originalGlobalCaf = globalThis.cancelAnimationFrame;
  const originalWindowRaf = hasWindow ? window.requestAnimationFrame : undefined;
  const originalWindowCaf = hasWindow ? window.cancelAnimationFrame : undefined;

  let nextId = 1;
  let requested = 0;
  const pending = new Map<number, FrameRequestCallback>();
  const cancelledIds: number[] = [];

  const manualRaf: typeof requestAnimationFrame = (
    callback: FrameRequestCallback,
  ): number => {
    const id = nextId++;
    requested++;
    pending.set(id, callback);
    return id;
  };

  const manualCaf: typeof cancelAnimationFrame = (id: number): void => {
    cancelledIds.push(id);
    pending.delete(id);
  };

  globalThis.requestAnimationFrame = manualRaf;
  globalThis.cancelAnimationFrame = manualCaf;
  if (hasWindow && (window as unknown) !== globalThis) {
    window.requestAnimationFrame = manualRaf;
    window.cancelAnimationFrame = manualCaf;
  }

  return {
    flushNextFrame(timestampMs = 16): boolean {
      const nextEntry = pending.entries().next();
      if (nextEntry.done) {
        return false;
      }
      const [id, callback] = nextEntry.value;
      pending.delete(id);
      callback(timestampMs);
      return true;
    },

    pendingCount(): number {
      return pending.size;
    },

    requestedCount(): number {
      return requested;
    },

    cancelledIds,

    restore(): void {
      globalThis.requestAnimationFrame = originalGlobalRaf;
      globalThis.cancelAnimationFrame = originalGlobalCaf;
      if (hasWindow && (window as unknown) !== globalThis) {
        if (originalWindowRaf) {
          window.requestAnimationFrame = originalWindowRaf;
        }
        if (originalWindowCaf) {
          window.cancelAnimationFrame = originalWindowCaf;
        }
      }
    },
  };
}
