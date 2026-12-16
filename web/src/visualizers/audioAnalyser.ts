import type { AudioAnalyserBridge, AudioSampleSnapshot } from './types';

export const DEFAULT_FFT_SIZE = 256;
export const DEFAULT_SMOOTHING = 0.8;

export interface AudioAnalyserBridgeOptions {
  fftSize?: number;
  smoothingTimeConstant?: number;
  audioContextCtor?: typeof AudioContext;
}

interface MediaElementGraph {
  readonly context: AudioContext;
  readonly source: MediaElementAudioSourceNode;
  readonly analyser: AnalyserNode;
}

// MediaElementAudioSourceNode may only be created once per HTMLMediaElement.
const mediaElementGraphs = new WeakMap<HTMLMediaElement, MediaElementGraph>();

function getGlobalAudioContextCtor(): typeof AudioContext | undefined {
  if (typeof globalThis === 'undefined') {
    return undefined;
  }
  const candidate = globalThis as typeof globalThis & {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return candidate.AudioContext ?? candidate.webkitAudioContext;
}

function fillSilentBuffers(
  frequencyData: Uint8Array<ArrayBuffer>,
  timeDomainData: Uint8Array<ArrayBuffer>,
): void {
  frequencyData.fill(0);
  timeDomainData.fill(128);
}

/**
 * Creates a Web Audio analyser bridge that safely attaches to an HTMLMediaElement
 * at most once and falls back to silent sample buffers when unavailable or blocked.
 */
export function createAudioAnalyserBridge(
  options?: AudioAnalyserBridgeOptions,
): AudioAnalyserBridge {
  const fftSize = options?.fftSize ?? DEFAULT_FFT_SIZE;
  const smoothingTimeConstant = options?.smoothingTimeConstant ?? DEFAULT_SMOOTHING;
  const initialBinCount = Math.max(1, Math.floor(fftSize / 2));

  let activeGraph: MediaElementGraph | null = null;
  let frequencyData = new Uint8Array(initialBinCount);
  let timeDomainData = new Uint8Array(initialBinCount);
  fillSilentBuffers(frequencyData, timeDomainData);

  function resolveCtor(): typeof AudioContext | undefined {
    return options?.audioContextCtor ?? getGlobalAudioContextCtor();
  }

  function syncBufferSizes(binCount: number): void {
    const safeBinCount = Math.max(1, binCount);
    if (frequencyData.length !== safeBinCount) {
      frequencyData = new Uint8Array(safeBinCount);
    }
    if (timeDomainData.length !== safeBinCount) {
      timeDomainData = new Uint8Array(safeBinCount);
    }
  }

  return {
    attach(element: HTMLMediaElement): boolean {
      const existing = mediaElementGraphs.get(element);
      if (existing) {
        activeGraph = existing;
        syncBufferSizes(existing.analyser.frequencyBinCount);
        return true;
      }

      const AudioContextCtor = resolveCtor();
      if (!AudioContextCtor) {
        activeGraph = null;
        return false;
      }

      let context: AudioContext | null = null;
      let source: MediaElementAudioSourceNode | null = null;
      try {
        context = new AudioContextCtor();
        source = context.createMediaElementSource(element);
        const analyser = context.createAnalyser();
        analyser.fftSize = fftSize;
        analyser.smoothingTimeConstant = smoothingTimeConstant;

        source.connect(analyser);
        analyser.connect(context.destination);

        const graph: MediaElementGraph = { context, source, analyser };
        mediaElementGraphs.set(element, graph);
        activeGraph = graph;
        syncBufferSizes(analyser.frequencyBinCount);
        return true;
      } catch {
        // Keep audio audible if createMediaElementSource succeeded before a later failure.
        if (source && context) {
          try {
            source.connect(context.destination);
          } catch {
            // Best-effort passthrough failed; caller falls back to silent buffers.
          }
        } else if (context !== null && source === null) {
          try {
            const closeResult = context.close?.();
            if (closeResult && typeof closeResult.catch === 'function') {
              void closeResult.catch(() => {});
            }
          } catch {
            // Ignore close errors on partially initialized contexts.
          }
        }
        activeGraph = null;
        return false;
      }
    },

    detach(): void {
      // Never close AudioContext or disconnect source -> destination so playback stays audible.
      activeGraph = null;
    },

    resume(): void {
      if (!activeGraph) {
        return;
      }
      try {
        if (activeGraph.context.state === 'suspended') {
          const result = activeGraph.context.resume();
          if (result && typeof result.catch === 'function') {
            result.catch(() => {
              // Ignore autoplay policy rejections.
            });
          }
        }
      } catch {
        // Ignore errors from faulty AudioContext implementations.
      }
    },

    isSupported(): boolean {
      return resolveCtor() !== undefined;
    },

    isAttached(): boolean {
      return activeGraph !== null;
    },

    sample(isPlaying: boolean): AudioSampleSnapshot {
      if (!isPlaying || !activeGraph) {
        fillSilentBuffers(frequencyData, timeDomainData);
        return {
          frequencyData,
          timeDomainData,
          hasLiveSignal: false,
        };
      }

      try {
        activeGraph.analyser.getByteFrequencyData(frequencyData);
        activeGraph.analyser.getByteTimeDomainData(timeDomainData);
        return {
          frequencyData,
          timeDomainData,
          hasLiveSignal: true,
        };
      } catch {
        fillSilentBuffers(frequencyData, timeDomainData);
        return {
          frequencyData,
          timeDomainData,
          hasLiveSignal: false,
        };
      }
    },
  };
}
