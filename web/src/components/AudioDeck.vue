<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { RawProbeResult } from '../api/client';
import type { Child } from '../api/types';
import { useConnection, type ConnectionStore } from '../state/connection';
import {
  usePlayer,
  type PlayerStore,
  type StreamErrorInfo,
} from '../state/player';
import { formatDuration, isAbortError } from '../utils/format';

interface Props {
  connection?: ConnectionStore;
  player?: PlayerStore;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'audio-element', element: HTMLAudioElement | null): void;
}>();

const connection = props.connection ?? useConnection();
const player = props.player ?? usePlayer();

const audioEl = ref<HTMLAudioElement | null>(null);

const isConnected = computed(() => connection.isConnected.value);
const currentTrack = computed(() => player.currentTrack.value);
const hasTrack = computed(() => isConnected.value && currentTrack.value !== null);
const seekMax = computed(() => Math.max(0, player.duration.value));
const clampedTime = computed(() =>
  Math.min(seekMax.value, Math.max(0, player.currentTime.value)),
);
const remainingTime = computed(() =>
  Math.max(0, seekMax.value - clampedTime.value),
);

const marqueeText = computed(() => {
  if (!isConnected.value) {
    return 'DECK STANDBY // DISCONNECTED';
  }
  if (currentTrack.value === null) {
    return 'NO TRACK LOADED';
  }
  return `${currentTrack.value.artist} — ${currentTrack.value.title}`;
});

let probeGeneration = 0;
let playAttemptId = 0;
let activeProbeController: AbortController | null = null;
let loadedTrackId: string | null = null;
let loadedRequestId = -1;
let lastSyncedPlaying = false;

function abortActiveProbe(): void {
  if (activeProbeController !== null) {
    activeProbeController.abort();
    activeProbeController = null;
  }
}

function handlePlayFailure(err: unknown, attemptId: number): void {
  if (attemptId !== playAttemptId || isAbortError(err)) {
    return;
  }
  lastSyncedPlaying = false;
  player.setPlaying(false);
}

function teardownAudioState(resetPlayer: boolean): void {
  probeGeneration += 1;
  playAttemptId += 1;
  abortActiveProbe();
  loadedTrackId = null;
  loadedRequestId = -1;
  lastSyncedPlaying = false;

  if (resetPlayer) {
    player.resetForDisconnect();
  }

  const audio = audioEl.value;
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
}

function attemptPlay(audio: HTMLAudioElement): void {
  const attemptId = ++playAttemptId;
  let playPromise: unknown;
  try {
    playPromise = audio.play();
  } catch (err) {
    handlePlayFailure(err, attemptId);
    return;
  }

  if (
    playPromise !== undefined &&
    playPromise !== null &&
    typeof (playPromise as Promise<unknown>).catch === 'function'
  ) {
    void (playPromise as Promise<unknown>).catch((err: unknown) => {
      handlePlayFailure(err, attemptId);
    });
  }
}

function syncAudioVolume(): void {
  const audio = audioEl.value;
  if (!audio) {
    return;
  }
  audio.volume = player.volume.value;
  audio.muted = player.muted.value;
}

function syncAudioWithPlayer(): void {
  const audio = audioEl.value;
  if (!audio) {
    return;
  }

  const connected = connection.isConnected.value;
  const track = player.currentTrack.value;
  const requestId = player.playRequestId.value;
  const playing = player.isPlaying.value;

  if (!connected || track === null) {
    if (audio.hasAttribute('src') || loadedTrackId !== null) {
      teardownAudioState(false);
    }
    return;
  }

  const needsLoad =
    loadedTrackId !== track.id ||
    loadedRequestId !== requestId ||
    !audio.hasAttribute('src');

  if (needsLoad) {
    probeGeneration += 1;
    playAttemptId += 1;
    abortActiveProbe();

    const streamUrl = connection.client.value.buildStreamUrl(track.id);
    audio.setAttribute('src', streamUrl);
    audio.load();

    loadedTrackId = track.id;
    loadedRequestId = requestId;

    if (playing) {
      lastSyncedPlaying = true;
      attemptPlay(audio);
    } else {
      lastSyncedPlaying = false;
    }
    return;
  }

  if (playing && !lastSyncedPlaying) {
    lastSyncedPlaying = true;
    attemptPlay(audio);
  } else if (!playing && lastSyncedPlaying) {
    playAttemptId += 1;
    lastSyncedPlaying = false;
    audio.pause();
  }
}

function togglePlayPause(): void {
  if (!hasTrack.value) {
    return;
  }
  if (!player.isPlaying.value) {
    if (player.streamError.value !== null && player.currentIndex.value >= 0) {
      player.selectAt(player.currentIndex.value, true);
      return;
    }
    player.setStreamError(null);
  }
  player.setPlaying(!player.isPlaying.value);
}

function handleStop(): void {
  if (!hasTrack.value) {
    return;
  }
  playAttemptId += 1;
  lastSyncedPlaying = false;
  player.setPlaying(false);
  player.setTime(0);

  const audio = audioEl.value;
  if (audio) {
    audio.pause();
    audio.currentTime = 0;
  }
}

function onSeekInput(event: Event): void {
  if (!hasTrack.value) {
    return;
  }
  const target = event.target as HTMLInputElement;
  const nextTime = Number(target.value);
  if (!Number.isFinite(nextTime)) {
    return;
  }
  const clamped = Math.min(Math.max(0, nextTime), seekMax.value);
  player.setTime(clamped);
  if (audioEl.value) {
    audioEl.value.currentTime = clamped;
  }
}

function onVolumeInput(event: Event): void {
  const target = event.target as HTMLInputElement;
  const nextVolume = Number(target.value);
  if (!Number.isFinite(nextVolume)) {
    return;
  }
  player.setVolume(nextVolume);
}

function syncDurationFromAudio(): void {
  const audio = audioEl.value;
  if (!audio) {
    return;
  }
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    player.setDuration(audio.duration);
  }
}

function onAudioTimeUpdate(): void {
  const audio = audioEl.value;
  if (!audio || !hasTrack.value) {
    return;
  }
  if (Number.isFinite(audio.currentTime) && audio.currentTime >= 0) {
    player.setTime(audio.currentTime);
  }
}

function onAudioEnded(): void {
  if (!hasTrack.value) {
    return;
  }
  player.next();
}

function classifyStreamProbeError(
  result: RawProbeResult,
  track: Child,
): StreamErrorInfo {
  if (result.subsonicError !== null) {
    const code = result.subsonicError.code;
    const detail = result.subsonicError.message.trim() || 'Stream failed';
    return {
      kind: 'subsonic',
      code,
      message: `Subsonic error ${code}: ${detail}`,
      trackId: track.id,
    };
  }

  const lowerType = result.contentType.toLowerCase();
  if (
    result.subsonicStatus === 'failed' ||
    lowerType.includes('json') ||
    lowerType.includes('xml')
  ) {
    return {
      kind: 'subsonic',
      code: 0,
      message: `Subsonic stream error (HTTP ${result.httpStatus}, ${result.contentType || 'unknown content-type'}).`,
      trackId: track.id,
    };
  }

  const mime = lowerType.split(';')[0]?.trim() ?? '';
  if (
    (result.httpStatus === 200 || result.httpStatus === 206) &&
    mime.startsWith('audio/')
  ) {
    const codecMime = track.contentType || result.contentType;
    const formatLabel = track.suffix
      ? `${track.suffix} (${codecMime})`
      : codecMime;
    return {
      kind: 'codec',
      message: `Browser cannot decode ${formatLabel} — Headunit streams directly without server-side transcoding.`,
      trackId: track.id,
    };
  }

  if (result.httpStatus < 200 || result.httpStatus >= 300) {
    return {
      kind: 'http',
      message: `Stream failed with HTTP ${result.httpStatus}${result.httpStatusText ? ` ${result.httpStatusText}` : ''}.`,
      trackId: track.id,
    };
  }

  return {
    kind: 'unknown',
    message: 'Stream playback failed for an unknown reason.',
    trackId: track.id,
  };
}

async function onAudioError(): Promise<void> {
  const audio = audioEl.value;
  const track = player.currentTrack.value;
  if (
    !audio ||
    !connection.isConnected.value ||
    track === null ||
    !audio.getAttribute('src')
  ) {
    return;
  }

  playAttemptId += 1;
  lastSyncedPlaying = false;
  player.setPlaying(false);

  const myGeneration = ++probeGeneration;
  abortActiveProbe();
  const controller = new AbortController();
  activeProbeController = controller;
  const { signal } = controller;
  const trackId = track.id;

  try {
    const result = await connection.client.value.probeRaw({
      endpoint: 'stream',
      method: 'GET',
      params: { id: trackId },
      headers: { Range: 'bytes=0-1023' },
      format: 'json',
      signal,
    });

    if (
      myGeneration !== probeGeneration ||
      signal.aborted ||
      !connection.isConnected.value ||
      player.currentTrack.value?.id !== trackId
    ) {
      return;
    }

    player.setStreamError(classifyStreamProbeError(result, track));
  } catch (err) {
    if (
      myGeneration !== probeGeneration ||
      isAbortError(err, signal) ||
      !connection.isConnected.value ||
      player.currentTrack.value?.id !== trackId
    ) {
      return;
    }

    const detail =
      err instanceof Error && err.message.trim() !== ''
        ? err.message
        : 'unable to reach stream endpoint';
    player.setStreamError({
      kind: 'network',
      message: `Stream network/CORS failure: ${detail}`,
      trackId,
    });
  } finally {
    if (activeProbeController === controller) {
      activeProbeController = null;
    }
  }
}

function handleDisconnectTeardown(): void {
  teardownAudioState(true);
}

const unsubscribeDisconnect = connection.onDisconnect(() => {
  handleDisconnectTeardown();
});

watch(
  [
    () => connection.isConnected.value,
    () => player.currentTrack.value,
    () => player.playRequestId.value,
    () => player.isPlaying.value,
  ],
  () => {
    syncAudioWithPlayer();
  },
  { flush: 'post' },
);

watch(
  [() => player.volume.value, () => player.muted.value],
  () => {
    syncAudioVolume();
  },
  { flush: 'post' },
);

onMounted(() => {
  syncAudioVolume();
  syncAudioWithPlayer();
  emit('audio-element', audioEl.value);
});

onUnmounted(() => {
  emit('audio-element', null);
  unsubscribeDisconnect();
  teardownAudioState(false);
});
</script>

<template>
  <section class="deck-shell" aria-label="Audio transport deck">
    <audio
      ref="audioEl"
      crossorigin="anonymous"
      preload="metadata"
      @timeupdate="onAudioTimeUpdate"
      @loadedmetadata="syncDurationFromAudio"
      @durationchange="syncDurationFromAudio"
      @ended="onAudioEnded"
      @error="void onAudioError()"
    />

    <div class="deck-top-row">
      <div class="deck-track-info">
        <div class="deck-marquee" :title="marqueeText">
          {{ marqueeText }}
        </div>
        <div class="vfd-value deck-badges">
          <span
            v-if="hasTrack"
            class="din-badge"
            :class="player.isPlaying.value ? 'din-badge--green' : 'din-badge--amber'"
          >
            {{ player.isPlaying.value ? 'PLAYING' : 'PAUSED' }}
          </span>
          <span v-else class="din-badge din-badge--muted">IDLE</span>

          <span
            v-if="currentTrack?.suffix"
            class="din-badge din-badge--amber"
          >
            {{ currentTrack.suffix }}
          </span>
          <span
            v-if="currentTrack?.bitRate"
            class="din-badge din-badge--muted"
          >
            {{ currentTrack.bitRate }} kbps
          </span>
          <span
            v-if="player.queue.value.length > 0"
            class="din-badge din-badge--muted"
          >
            {{ player.currentIndex.value + 1 }}/{{ player.queue.value.length }}
          </span>
        </div>
      </div>

      <div class="deck-transport" role="group" aria-label="Transport controls">
        <button
          type="button"
          class="din-key din-key--sm"
          :disabled="!isConnected || !player.hasPrev.value"
          @click="player.prev()"
        >
          Prev
        </button>
        <button
          type="button"
          class="din-key din-key--sm"
          :class="{ 'din-key--active': player.isPlaying.value }"
          :aria-pressed="player.isPlaying.value"
          :disabled="!hasTrack"
          @click="togglePlayPause"
        >
          {{ player.isPlaying.value ? 'Pause' : 'Play' }}
        </button>
        <button
          type="button"
          class="din-key din-key--sm"
          :disabled="!hasTrack"
          @click="handleStop"
        >
          Stop
        </button>
        <button
          type="button"
          class="din-key din-key--sm"
          :disabled="!isConnected || !player.hasNext.value"
          @click="player.next()"
        >
          Next
        </button>
      </div>

      <div class="deck-volume">
        <button
          type="button"
          class="din-key din-key--sm"
          :class="{ 'din-key--active': player.muted.value }"
          :aria-pressed="player.muted.value"
          @click="player.toggleMute()"
        >
          {{ player.muted.value ? 'Unmute' : 'Mute' }}
        </button>
        <div class="deck-scrubber-track deck-scrubber-track--volume">
          <progress
            class="deck-scrubber-fill deck-volume-fill"
            :value="player.muted.value ? 0 : player.volume.value"
            :max="1"
            aria-hidden="true"
          />
          <input
            type="range"
            class="deck-scrubber-input"
            aria-label="Volume"
            min="0"
            max="1"
            step="0.01"
            :value="player.volume.value"
            @input="onVolumeInput"
          />
        </div>
        <span class="deck-volume-pct">
          {{ Math.round(player.volume.value * 100) }}%
        </span>
      </div>
    </div>

    <div class="deck-scrubber" aria-label="Track playback time">
      <span class="deck-scrubber-time deck-scrubber-time--elapsed">
        {{ formatDuration(clampedTime) }}
      </span>
      <div class="deck-scrubber-track">
        <progress
          class="deck-scrubber-fill"
          :value="clampedTime"
          :max="seekMax > 0 ? seekMax : 1"
          aria-hidden="true"
        />
        <input
          type="range"
          class="deck-scrubber-input"
          aria-label="Seek position"
          :min="0"
          :max="seekMax"
          :step="1"
          :value="clampedTime"
          :disabled="!hasTrack || seekMax <= 0"
          @input="onSeekInput"
        />
      </div>
      <span
        class="deck-scrubber-time deck-scrubber-time--duration"
        :title="`Remaining -${formatDuration(remainingTime)}`"
      >
        {{ formatDuration(seekMax) }}
      </span>
    </div>

    <div
      v-if="player.streamError.value !== null"
      class="din-alert din-alert--error"
      role="alert"
    >
      {{ player.streamError.value.message }}
    </div>
  </section>
</template>
