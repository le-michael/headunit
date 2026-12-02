<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { AlbumWithSongsID3, Child } from '../api/types';
import { useConnection, type ConnectionStore } from '../state/connection';
import { usePlayer, type PlayerStore } from '../state/player';
import { formatApiError, formatDuration, isAbortError } from '../utils/format';

interface Props {
  connection?: ConnectionStore;
  player?: PlayerStore;
  albumId: string;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'select-artist', payload: { id: string; name: string }): void;
  (e: 'inspect-song', songId: string): void;
  (e: 'back'): void;
}>();

const store = props.connection ?? useConnection();
const playerStore = props.player ?? usePlayer();
const isConnected = computed(() => store.isConnected.value);

const albumDetail = ref<AlbumWithSongsID3 | null>(null);
const isLoading = ref<boolean>(false);
const errorMessage = ref<string | null>(null);

let generation = 0;
const activeControllers = new Set<AbortController>();

const songs = computed<readonly Child[]>(() => albumDetail.value?.song ?? []);

const albumMetaSummary = computed<string>(() => {
  const album = albumDetail.value;
  if (!album) {
    return '';
  }
  const parts: string[] = [];
  if (album.year !== undefined) {
    parts.push(String(album.year));
  }
  parts.push(
    `${album.songCount} ${album.songCount === 1 ? 'track' : 'tracks'}`,
  );
  parts.push(formatDuration(album.duration));
  if (album.genre) {
    parts.push(album.genre);
  }
  return parts.join(' • ');
});

function createRequestController(): AbortController {
  const controller = new AbortController();
  activeControllers.add(controller);
  return controller;
}

function abortAllRequests(): void {
  for (const controller of activeControllers) {
    controller.abort();
  }
  activeControllers.clear();
}

function resetState(): void {
  generation += 1;
  abortAllRequests();
  albumDetail.value = null;
  isLoading.value = false;
  errorMessage.value = null;
}

async function loadAlbum(albumId: string): Promise<void> {
  if (!isConnected.value || !albumId) {
    return;
  }

  const myGeneration = ++generation;
  abortAllRequests();
  const controller = createRequestController();
  const { signal } = controller;

  isLoading.value = true;
  errorMessage.value = null;
  albumDetail.value = null;

  try {
    const result = await store.client.value.getAlbum(albumId, { signal });
    if (myGeneration !== generation || signal.aborted || !isConnected.value) {
      return;
    }
    albumDetail.value = result;
  } catch (err) {
    if (
      myGeneration !== generation ||
      isAbortError(err, signal) ||
      !isConnected.value
    ) {
      return;
    }
    errorMessage.value = formatApiError(err);
  } finally {
    activeControllers.delete(controller);
    if (myGeneration === generation) {
      isLoading.value = false;
    }
  }
}

function formatTrackTitle(song: Child): string {
  if (song.track !== undefined) {
    return `${String(song.track).padStart(2, '0')}. ${song.title}`;
  }
  return song.title;
}

function formatTrackMeta(song: Child): string {
  const parts: string[] = [formatDuration(song.duration)];
  if (song.suffix) {
    parts.push(song.suffix.toUpperCase());
  }
  if (song.bitRate !== undefined) {
    parts.push(`${song.bitRate} kbps`);
  }
  if (song.artist) {
    parts.push(song.artist);
  }
  return parts.join(' • ');
}

function playAlbum(): void {
  if (songs.value.length === 0) {
    return;
  }
  playerStore.playAlbum(songs.value, 0);
}

function enqueueAlbum(): void {
  if (songs.value.length === 0) {
    return;
  }
  playerStore.enqueue(songs.value);
}

function selectArtist(): void {
  if (!albumDetail.value) {
    return;
  }
  emit('select-artist', {
    id: albumDetail.value.artistId,
    name: albumDetail.value.artist,
  });
}

const unsubscribeDisconnect = store.onDisconnect(() => {
  resetState();
});

watch(
  () => props.albumId,
  (nextAlbumId) => {
    if (!isConnected.value) {
      return;
    }
    void loadAlbum(nextAlbumId);
  },
);

watch(
  () => store.isConnected.value,
  (connected, wasConnected) => {
    if (connected && !wasConnected) {
      void loadAlbum(props.albumId);
    } else if (!connected && wasConnected) {
      resetState();
    }
  },
);

onMounted(() => {
  if (isConnected.value) {
    void loadAlbum(props.albumId);
  }
});

onUnmounted(() => {
  generation += 1;
  abortAllRequests();
  unsubscribeDisconnect();
});
</script>

<template>
  <section class="lib-panel" aria-label="Album tracklist">
    <div class="lib-toolbar">
      <div class="lib-row-main">
        <div class="lib-row-actions">
          <button
            type="button"
            class="din-key din-key--sm"
            @click="emit('back')"
          >
            Back
          </button>
          <span class="vfd-label">
            {{ albumDetail?.name ?? props.albumId }}
          </span>
          <button
            v-if="albumDetail"
            type="button"
            class="lib-breadcrumb-btn"
            @click="selectArtist"
          >
            {{ albumDetail.artist }}
          </button>
        </div>
        <span v-if="albumDetail" class="lib-row-meta">
          {{ albumMetaSummary }}
        </span>
      </div>

      <div class="lib-row-actions">
        <button
          type="button"
          class="din-key din-key--sm din-key--accent"
          :disabled="songs.length === 0"
          @click="playAlbum"
        >
          Play Album
        </button>
        <button
          type="button"
          class="din-key din-key--sm"
          :disabled="songs.length === 0"
          @click="enqueueAlbum"
        >
          Enqueue Album
        </button>
      </div>
    </div>

    <div v-if="errorMessage !== null" class="din-alert din-alert--error" role="alert">
      {{ errorMessage }}
    </div>

    <div v-else-if="isLoading" class="lcd-placeholder">
      Loading album tracks...
    </div>

    <div v-else-if="albumDetail && songs.length === 0" class="lcd-placeholder">
      No tracks found on this album.
    </div>

    <ul v-else-if="albumDetail" class="lib-list">
      <li
        v-for="song in songs"
        :key="song.id"
        class="lib-row"
        :class="{ 'lib-row--active': playerStore.currentTrack.value?.id === song.id }"
      >
        <div class="lib-row-main">
          <span class="lib-row-title">{{ formatTrackTitle(song) }}</span>
          <span class="lib-row-meta">{{ formatTrackMeta(song) }}</span>
        </div>
        <div class="lib-row-actions">
          <button
            type="button"
            class="din-key din-key--sm din-key--accent"
            @click="playerStore.playTrack(song)"
          >
            Play
          </button>
          <button
            type="button"
            class="din-key din-key--sm"
            @click="playerStore.enqueue(song)"
          >
            + Queue
          </button>
          <button
            type="button"
            class="din-key din-key--sm"
            @click="emit('inspect-song', song.id)"
          >
            Info
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>
