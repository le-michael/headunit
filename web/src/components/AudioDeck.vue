<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { StreamProbeResult } from '../api/client';
import { SUBSONIC_ERROR_CODES, type Child } from '../api/types';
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

const isAuthenticated = computed(() => connection.isAuthenticated.value);
const currentTrack = computed(() => player.currentTrack.value);
const hasTrack = computed(
  () => isAuthenticated.value && currentTrack.value !== null,
);
const seekMax = computed(() => Math.max(0, player.duration.value));
const clampedTime = computed(() =>
  Math.min(seekMax.value, Math.max(0, player.currentTime.value)),
);
const remainingTime = computed(() =>
  Math.max(0, seekMax.value - clampedTime.value),
);

const marqueeText = computed(() => {
  if (!isAuthenticated.value || currentTrack.value === null) {
    return 'Select a track';
  }
  return `${currentTrack.value.artist} — ${currentTrack.value.title}`;
});

const trackSubtitle = computed(() => {
  const track = currentTrack.value;
  if (!hasTrack.value || track === null) {
    return '';
  }
  const parts: string[] = [];
  if (track.album) {
    parts.push(track.album);
  }
  if (player.queue.value.length > 1) {
    parts.push(
      `Track ${player.currentIndex.value + 1} of ${player.queue.value.length}`,
    );
  }
  return parts.join(' • ');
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
    player.clearQueue();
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

  const authenticated = connection.isAuthenticated.value;
  const track = player.currentTrack.value;
  const requestId = player.playRequestId.value;
  const playing = player.isPlaying.value;

  if (!authenticated || track === null) {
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
  result: StreamProbeResult,
  track: Child,
): StreamErrorInfo {
  if (result.subsonicError !== null) {
    const code = result.subsonicError.code;
    if (
      code === SUBSONIC_ERROR_CODES.WRONG_CREDENTIALS ||
      code === 41 ||
      code === SUBSONIC_ERROR_CODES.NOT_AUTHORIZED
    ) {
      return {
        kind: 'subsonic',
        code,
        message: 'Session expired. Please sign in again.',
        trackId: track.id,
      };
    }
    return {
      kind: 'subsonic',
      code,
      message: 'Unable to play this track.',
      trackId: track.id,
    };
  }

  const lowerType = result.contentType.toLowerCase();
  const mime = lowerType.split(';')[0]?.trim() ?? '';
  if (
    (result.httpStatus === 200 || result.httpStatus === 206) &&
    mime.startsWith('audio/')
  ) {
    return {
      kind: 'codec',
      message: "This audio format isn't supported by your browser.",
      trackId: track.id,
    };
  }

  if (result.httpStatus === 401 || result.httpStatus === 403) {
    return {
      kind: 'http',
      message: 'Session expired. Please sign in again.',
      trackId: track.id,
    };
  }

  if (result.httpStatus < 200 || result.httpStatus >= 300) {
    return {
      kind: 'http',
      message: 'Unable to play this track.',
      trackId: track.id,
    };
  }

  return {
    kind: 'unknown',
    message: 'Unable to play this track.',
    trackId: track.id,
  };
}

async function onAudioError(): Promise<void> {
  const audio = audioEl.value;
  const track = player.currentTrack.value;
  if (
    !audio ||
    !connection.isAuthenticated.value ||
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
    const result = await connection.client.value.probeStream(trackId, {
      signal,
    });

    if (
      myGeneration !== probeGeneration ||
      signal.aborted ||
      !connection.isAuthenticated.value ||
      player.currentTrack.value?.id !== trackId
    ) {
      return;
    }

    player.setStreamError(classifyStreamProbeError(result, track));
  } catch (err) {
    if (
      myGeneration !== probeGeneration ||
      isAbortError(err, signal) ||
      !connection.isAuthenticated.value ||
      player.currentTrack.value?.id !== trackId
    ) {
      return;
    }

    player.setStreamError({
      kind: 'network',
      message: 'Unable to play this track.',
      trackId,
    });
  } finally {
    if (activeProbeController === controller) {
      activeProbeController = null;
    }
  }
}

const unsubscribeSignOut = connection.onSignOut(() => {
  teardownAudioState(true);
});

watch(
  [
    () => connection.isAuthenticated.value,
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
  unsubscribeSignOut();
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
        <div v-if="trackSubtitle !== ''" class="deck-track-meta">
          {{ trackSubtitle }}
        </div>
      </div>

      <div class="deck-transport" role="group" aria-label="Transport controls">
        <button
          type="button"
          class="din-key din-key--sm"
          :disabled="!isAuthenticated || !player.hasPrev.value"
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
          :disabled="!isAuthenticated || !player.hasNext.value"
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
