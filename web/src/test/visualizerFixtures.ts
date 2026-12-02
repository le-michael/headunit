import type { VisualizerFrame, VisualizerPlugin } from '../visualizers/types';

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
  plugin: VisualizerPlugin;
  renderedFrames: VisualizerFrame[];
  resetCount: number;
}

export function createFakeVisualizerPlugin(
  overrides?: Partial<Omit<VisualizerPlugin, 'render' | 'reset'>> & {
    onRender?: (ctx: CanvasRenderingContext2D, frame: VisualizerFrame) => void;
  },
): FakeVisualizerPluginHandle {
  const renderedFrames: VisualizerFrame[] = [];
  let resetCount = 0;

  const plugin: VisualizerPlugin = {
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
