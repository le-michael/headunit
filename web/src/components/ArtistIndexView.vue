<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type {
  AlbumID3,
  ArtistID3,
  ArtistWithAlbumsID3,
  ArtistsID3,
  IndexID3,
} from '../api/types';
import { useConnection, type ConnectionStore } from '../state/connection';
import { formatApiError, formatDuration, isAbortError } from '../utils/format';

interface Props {
  connection?: ConnectionStore;
  selectedArtistId?: string | null;
}

const props = withDefaults(defineProps<Props>(), {
  selectedArtistId: null,
});

const emit = defineEmits<{
  (e: 'select-artist', artist: ArtistID3): void;
  (e: 'select-album', album: AlbumID3): void;
  (e: 'clear-artist'): void;
}>();

const JUMP_LETTERS: readonly string[] = [
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
  'N',
  'O',
  'P',
  'Q',
  'R',
  'S',
  'T',
  'U',
  'V',
  'W',
  'X',
  'Y',
  'Z',
  '#',
];

const JUMP_KEYS: readonly string[] = ['ALL', ...JUMP_LETTERS];

const store = props.connection ?? useConnection();
const isConnected = computed(() => store.isConnected.value);

const artistsIndex = ref<ArtistsID3 | null>(null);
const artistDetail = ref<ArtistWithAlbumsID3 | null>(null);
const activeFilter = ref<string>('ALL');
const isLoading = ref<boolean>(false);
const errorMessage = ref<string | null>(null);

let generation = 0;
const activeControllers = new Set<AbortController>();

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
  artistsIndex.value = null;
  artistDetail.value = null;
  activeFilter.value = 'ALL';
  isLoading.value = false;
  errorMessage.value = null;
}

// Maps an index bucket name to its jump-bar key ('A'–'Z' or '#').
function toJumpBarKey(name: string): string {
  const trimmed = name.trim().toUpperCase();
  if (trimmed === '') {
    return '#';
  }
  if (/^[A-Z]$/.test(trimmed)) {
    return trimmed;
  }
  return '#';
}

const availableBuckets = computed<Set<string>>(() => {
  const present = new Set<string>();
  const indexes = artistsIndex.value?.index ?? [];
  for (const bucket of indexes) {
    if (bucket.artist.length > 0) {
      present.add(toJumpBarKey(bucket.name));
    }
  }
  return present;
});

const visibleBuckets = computed<IndexID3[]>(() => {
  const indexes = artistsIndex.value?.index ?? [];
  if (activeFilter.value === 'ALL') {
    return indexes.filter((bucket) => bucket.artist.length > 0);
  }
  return indexes.filter(
    (bucket) =>
      bucket.artist.length > 0 &&
      toJumpBarKey(bucket.name) === activeFilter.value,
  );
});

const totalArtistsCount = computed<number>(() => {
  const indexes = artistsIndex.value?.index ?? [];
  return indexes.reduce((sum, bucket) => sum + bucket.artist.length, 0);
});

function isJumpKeyDisabled(key: string): boolean {
  if (key === 'ALL') {
    return artistsIndex.value === null || totalArtistsCount.value === 0;
  }
  return !availableBuckets.value.has(key);
}

function selectFilter(key: string): void {
  if (isJumpKeyDisabled(key)) {
    return;
  }
  activeFilter.value = key;
}

async function loadArtists(): Promise<void> {
  if (!isConnected.value) {
    return;
  }

  const myGeneration = ++generation;
  abortAllRequests();
  const controller = createRequestController();
  const { signal } = controller;

  isLoading.value = true;
  errorMessage.value = null;

  try {
    const result = await store.client.value.getArtists({ signal });
    if (myGeneration !== generation || signal.aborted || !isConnected.value) {
      return;
    }
    artistsIndex.value = result;
    if (
      activeFilter.value !== 'ALL' &&
      !availableBuckets.value.has(activeFilter.value)
    ) {
      activeFilter.value = 'ALL';
    }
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

async function loadArtistDetail(artistId: string): Promise<void> {
  if (!isConnected.value) {
    return;
  }

  const myGeneration = ++generation;
  abortAllRequests();
  const controller = createRequestController();
  const { signal } = controller;

  isLoading.value = true;
  errorMessage.value = null;
  artistDetail.value = null;

  try {
    const result = await store.client.value.getArtist(artistId, { signal });
    if (myGeneration !== generation || signal.aborted || !isConnected.value) {
      return;
    }
    artistDetail.value = result;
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

function syncView(): void {
  if (!isConnected.value) {
    return;
  }
  if (props.selectedArtistId) {
    void loadArtistDetail(props.selectedArtistId);
    return;
  }
  generation += 1;
  abortAllRequests();
  isLoading.value = false;
  artistDetail.value = null;
  errorMessage.value = null;
  if (artistsIndex.value === null) {
    void loadArtists();
  }
}

function formatAlbumMeta(album: AlbumID3): string {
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
}

const unsubscribeDisconnect = store.onDisconnect(() => {
  resetState();
});

watch(
  () => props.selectedArtistId,
  (nextId) => {
    if (!isConnected.value) {
      return;
    }
    if (nextId) {
      void loadArtistDetail(nextId);
    } else {
      generation += 1;
      abortAllRequests();
      isLoading.value = false;
      artistDetail.value = null;
      errorMessage.value = null;
      if (artistsIndex.value === null) {
        void loadArtists();
      }
    }
  },
);

watch(
  () => store.isConnected.value,
  (connected, wasConnected) => {
    if (connected && !wasConnected) {
      syncView();
    } else if (!connected && wasConnected) {
      resetState();
    }
  },
);

onMounted(() => {
  if (isConnected.value) {
    syncView();
  }
});

onUnmounted(() => {
  generation += 1;
  abortAllRequests();
  unsubscribeDisconnect();
});
</script>

<template>
  <section class="lib-panel" aria-label="Artists browser">
    <div v-if="props.selectedArtistId" class="lib-panel">
      <div class="lib-toolbar">
        <div class="lib-row-actions">
          <button
            type="button"
            class="din-key din-key--sm"
            @click="emit('clear-artist')"
          >
            Back to Artists
          </button>
          <span class="vfd-label">
            {{ artistDetail?.name ?? props.selectedArtistId }}
          </span>
          <span v-if="artistDetail" class="din-badge din-badge--amber">
            {{ artistDetail.album.length }}
            {{ artistDetail.album.length === 1 ? 'album' : 'albums' }}
          </span>
        </div>
        <button
          type="button"
          class="din-key din-key--sm"
          :disabled="isLoading"
          @click="void loadArtistDetail(props.selectedArtistId)"
        >
          Refresh
        </button>
      </div>

      <div v-if="errorMessage !== null" class="din-alert din-alert--error" role="alert">
        {{ errorMessage }}
      </div>

      <div v-else-if="isLoading" class="lcd-placeholder">
        Loading artist albums...
      </div>

      <div
        v-else-if="artistDetail && artistDetail.album.length === 0"
        class="lcd-placeholder"
      >
        No albums found for this artist.
      </div>

      <ul v-else-if="artistDetail" class="lib-list">
        <li
          v-for="album in artistDetail.album"
          :key="album.id"
          class="lib-row"
        >
          <div class="lib-row-main">
            <span class="lib-row-title">{{ album.name }}</span>
            <span class="lib-row-meta">{{ formatAlbumMeta(album) }}</span>
          </div>
          <div class="lib-row-actions">
            <button
              type="button"
              class="din-key din-key--sm"
              @click="emit('select-album', album)"
            >
              Open
            </button>
          </div>
        </li>
      </ul>
    </div>

    <div v-else class="lib-panel">
      <div class="lib-toolbar">
        <div class="lib-row-actions">
          <span class="vfd-label">Artist Index</span>
          <span v-if="artistsIndex" class="din-badge din-badge--green">
            {{ totalArtistsCount }}
            {{ totalArtistsCount === 1 ? 'artist' : 'artists' }}
          </span>
        </div>
        <button
          type="button"
          class="din-key din-key--sm"
          :disabled="isLoading"
          @click="void loadArtists()"
        >
          Refresh
        </button>
      </div>

      <div class="lib-alpha-bar" role="group" aria-label="Artist index jump bar">
        <button
          v-for="key in JUMP_KEYS"
          :key="key"
          type="button"
          class="lib-alpha-key"
          :class="{ 'din-key--active': activeFilter === key }"
          :aria-pressed="activeFilter === key"
          :disabled="isJumpKeyDisabled(key)"
          @click="selectFilter(key)"
        >
          {{ key }}
        </button>
      </div>

      <div v-if="errorMessage !== null" class="din-alert din-alert--error" role="alert">
        {{ errorMessage }}
      </div>

      <div v-else-if="isLoading" class="lcd-placeholder">
        Loading artist index...
      </div>

      <div v-else-if="visibleBuckets.length === 0" class="lcd-placeholder">
        No artists found in library.
      </div>

      <div v-else class="lib-panel">
        <div
          v-for="bucket in visibleBuckets"
          :key="bucket.name"
          class="lib-panel"
        >
          <div class="lib-bucket-header">{{ bucket.name }}</div>
          <ul class="lib-list">
            <li
              v-for="artist in bucket.artist"
              :key="artist.id"
              class="lib-row"
            >
              <div class="lib-row-main">
                <span class="lib-row-title">{{ artist.name }}</span>
                <span class="lib-row-meta">
                  {{ artist.albumCount }}
                  {{ artist.albumCount === 1 ? 'album' : 'albums' }}
                </span>
              </div>
              <div class="lib-row-actions">
                <button
                  type="button"
                  class="din-key din-key--sm"
                  @click="emit('select-artist', artist)"
                >
                  Open
                </button>
              </div>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </section>
</template>
