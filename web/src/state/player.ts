import {
  computed,
  readonly,
  ref,
  type ComputedRef,
  type Ref,
} from 'vue';
import type { Child } from '../api/types';
import { useConnection, type ConnectionStore } from './connection';

export type StreamErrorKind = 'subsonic' | 'codec' | 'network' | 'http' | 'unknown';

export interface StreamErrorInfo {
  kind: StreamErrorKind;
  code?: number;
  message: string;
  trackId: string;
}

export interface PlayerStoreOptions {
  connection?: ConnectionStore;
  initialVolume?: number;
}

export interface PlayerStore {
  readonly queue: Readonly<Ref<readonly Child[]>>;
  readonly currentIndex: Readonly<Ref<number>>;
  readonly currentTrack: ComputedRef<Child | null>;
  readonly hasNext: ComputedRef<boolean>;
  readonly hasPrev: ComputedRef<boolean>;
  readonly isPlaying: Readonly<Ref<boolean>>;
  readonly currentTime: Readonly<Ref<number>>;
  readonly duration: Readonly<Ref<number>>;
  readonly volume: Readonly<Ref<number>>;
  readonly muted: Readonly<Ref<boolean>>;
  readonly streamError: Readonly<Ref<StreamErrorInfo | null>>;
  readonly playRequestId: Readonly<Ref<number>>;

  playTrack(track: Child): void;
  playAlbum(tracks: readonly Child[], startIndex?: number): void;
  selectAt(index: number, autoPlay?: boolean): void;
  next(): boolean;
  prev(): boolean;
  clearQueue(): void;
  setPlaying(playing: boolean): void;
  setTime(seconds: number): void;
  setDuration(seconds: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  toggleMute(): void;
  setStreamError(error: StreamErrorInfo | null): void;
  dispose(): void;
}

const DEFAULT_VOLUME = 0.85;

function clampVolume(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(1, Math.max(0, value));
}

// Clamps finite track duration metadata to a non-negative second count.
function clampTrackDuration(track: Child): number {
  return Number.isFinite(track.duration) ? Math.max(0, track.duration) : 0;
}

/**
 * Creates a reactive playback store wired to optional connection sign-out
 * teardown.
 */
export function createPlayerStore(options?: PlayerStoreOptions): PlayerStore {
  const queue = ref<readonly Child[]>([]);
  const currentIndex = ref<number>(-1);
  const isPlaying = ref<boolean>(false);
  const currentTime = ref<number>(0);
  const duration = ref<number>(0);
  const volume = ref<number>(
    options?.initialVolume !== undefined
      ? clampVolume(options.initialVolume, DEFAULT_VOLUME)
      : DEFAULT_VOLUME,
  );
  const muted = ref<boolean>(false);
  const streamError = ref<StreamErrorInfo | null>(null);
  const playRequestId = ref<number>(0);

  const currentTrack = computed<Child | null>(() => {
    const idx = currentIndex.value;
    if (idx < 0 || idx >= queue.value.length) {
      return null;
    }
    return queue.value[idx];
  });

  const hasNext = computed<boolean>(
    () => currentIndex.value >= 0 && currentIndex.value < queue.value.length - 1,
  );

  const hasPrev = computed<boolean>(() => currentIndex.value > 0);

  function playTrack(track: Child): void {
    queue.value = [track];
    currentIndex.value = 0;
    currentTime.value = 0;
    duration.value = clampTrackDuration(track);
    streamError.value = null;
    isPlaying.value = true;
    playRequestId.value += 1;
  }

  function playAlbum(tracks: readonly Child[], startIndex = 0): void {
    if (tracks.length === 0) {
      return;
    }
    const nextQueue = [...tracks];
    const truncatedStart = Number.isFinite(startIndex)
      ? Math.trunc(startIndex)
      : 0;
    const clampedIndex = Math.min(
      nextQueue.length - 1,
      Math.max(0, truncatedStart),
    );
    const selected = nextQueue[clampedIndex];

    queue.value = nextQueue;
    currentIndex.value = clampedIndex;
    currentTime.value = 0;
    duration.value = clampTrackDuration(selected);
    streamError.value = null;
    isPlaying.value = true;
    playRequestId.value += 1;
  }

  function selectAt(index: number, autoPlay = true): void {
    if (!Number.isInteger(index) || index < 0 || index >= queue.value.length) {
      return;
    }
    const track = queue.value[index];
    currentIndex.value = index;
    currentTime.value = 0;
    duration.value = clampTrackDuration(track);
    streamError.value = null;
    isPlaying.value = autoPlay;
    playRequestId.value += 1;
  }

  function next(): boolean {
    if (currentIndex.value >= 0 && currentIndex.value < queue.value.length - 1) {
      selectAt(currentIndex.value + 1, true);
      return true;
    }
    isPlaying.value = false;
    return false;
  }

  function prev(): boolean {
    if (currentIndex.value > 0) {
      selectAt(currentIndex.value - 1, true);
      return true;
    }
    return false;
  }

  function clearQueue(): void {
    queue.value = [];
    currentIndex.value = -1;
    isPlaying.value = false;
    currentTime.value = 0;
    duration.value = 0;
    streamError.value = null;
  }

  function setPlaying(playing: boolean): void {
    if (playing && currentTrack.value === null) {
      return;
    }
    isPlaying.value = playing;
  }

  function setTime(seconds: number): void {
    if (!Number.isFinite(seconds)) {
      return;
    }
    currentTime.value = Math.max(0, seconds);
  }

  function setDuration(seconds: number): void {
    if (!Number.isFinite(seconds)) {
      return;
    }
    duration.value = Math.max(0, seconds);
  }

  function setVolume(nextVolume: number): void {
    volume.value = clampVolume(nextVolume, volume.value);
  }

  function setMuted(nextMuted: boolean): void {
    muted.value = nextMuted;
  }

  function toggleMute(): void {
    muted.value = !muted.value;
  }

  function setStreamError(error: StreamErrorInfo | null): void {
    streamError.value = error;
  }

  let unsubscribeSignOut: (() => void) | null =
    options?.connection?.onSignOut(() => clearQueue()) ?? null;

  function dispose(): void {
    if (unsubscribeSignOut !== null) {
      unsubscribeSignOut();
      unsubscribeSignOut = null;
    }
  }

  return {
    queue: readonly(queue) as Readonly<Ref<readonly Child[]>>,
    currentIndex: readonly(currentIndex),
    currentTrack,
    hasNext,
    hasPrev,
    isPlaying: readonly(isPlaying),
    currentTime: readonly(currentTime),
    duration: readonly(duration),
    volume: readonly(volume),
    muted: readonly(muted),
    streamError: readonly(streamError) as Readonly<Ref<StreamErrorInfo | null>>,
    playRequestId: readonly(playRequestId),
    playTrack,
    playAlbum,
    selectAt,
    next,
    prev,
    clearQueue,
    setPlaying,
    setTime,
    setDuration,
    setVolume,
    setMuted,
    toggleMute,
    setStreamError,
    dispose,
  };
}

let sharedPlayerStore: PlayerStore | null = null;

/**
 * Returns the shared application-level player store wired to `useConnection()`.
 */
export function usePlayer(): PlayerStore {
  if (sharedPlayerStore === null) {
    sharedPlayerStore = createPlayerStore({ connection: useConnection() });
  }
  return sharedPlayerStore;
}
