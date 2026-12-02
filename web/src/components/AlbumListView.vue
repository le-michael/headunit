<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { AlbumID3, AlbumListType, MusicFolder } from '../api/types';
import { useConnection, type ConnectionStore } from '../state/connection';
import { formatApiError, formatDuration, isAbortError } from '../utils/format';

interface Props {
  connection?: ConnectionStore;
  mode?: 'albums' | 'folders';
}

const props = withDefaults(defineProps<Props>(), {
  mode: 'albums',
});

const emit = defineEmits<{
  (e: 'select-album', album: AlbumID3): void;
}>();

interface AlbumSortOption {
  value: AlbumListType;
  label: string;
}

const ACTIVE_SORT_OPTIONS: readonly AlbumSortOption[] = [
  { value: 'alphabeticalByName', label: 'Alphabetical by Name' },
  { value: 'alphabeticalByArtist', label: 'Alphabetical by Artist' },
  { value: 'newest', label: 'Newest' },
  { value: 'random', label: 'Random' },
];

const DEFERRED_SORT_OPTIONS: readonly AlbumSortOption[] = [
  { value: 'recent', label: 'Recent' },
  { value: 'frequent', label: 'Frequent' },
  { value: 'highest', label: 'Highest' },
  { value: 'starred', label: 'Starred' },
  { value: 'byYear', label: 'By Year' },
  { value: 'byGenre', label: 'By Genre' },
];

const DEFERRED_TYPES = new Set<AlbumListType>(
  DEFERRED_SORT_OPTIONS.map((opt) => opt.value),
);

const PAGE_SIZE_OPTIONS: readonly number[] = [10, 20, 50];

const store = props.connection ?? useConnection();
const isConnected = computed(() => store.isConnected.value);

const albumType = ref<AlbumListType>('alphabeticalByName');
const pageSize = ref<number>(20);
const offset = ref<number>(0);
const albums = ref<AlbumID3[]>([]);
const folders = ref<MusicFolder[]>([]);
const isLoading = ref<boolean>(false);
const errorMessage = ref<string | null>(null);

let generation = 0;
const activeControllers = new Set<AbortController>();

const isDeferredSelected = computed<boolean>(() =>
  DEFERRED_TYPES.has(albumType.value),
);

const hasNextPage = computed<boolean>(
  () => albums.value.length >= pageSize.value,
);

const hasPrevPage = computed<boolean>(() => offset.value > 0);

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
  albums.value = [];
  folders.value = [];
  offset.value = 0;
  isLoading.value = false;
  errorMessage.value = null;
}

async function loadAlbums(): Promise<void> {
  if (!isConnected.value || props.mode !== 'albums') {
    return;
  }

  const myGeneration = ++generation;
  abortAllRequests();
  const controller = createRequestController();
  const { signal } = controller;

  albums.value = [];
  isLoading.value = true;
  errorMessage.value = null;

  try {
    const result = await store.client.value.getAlbumList2(
      {
        type: albumType.value,
        size: pageSize.value,
        offset: offset.value,
      },
      { signal },
    );
    if (myGeneration !== generation || signal.aborted || !isConnected.value) {
      return;
    }
    albums.value = result.album;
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

async function loadFolders(): Promise<void> {
  if (!isConnected.value || props.mode !== 'folders') {
    return;
  }

  const myGeneration = ++generation;
  abortAllRequests();
  const controller = createRequestController();
  const { signal } = controller;

  isLoading.value = true;
  errorMessage.value = null;

  try {
    const result = await store.client.value.getMusicFolders({ signal });
    if (myGeneration !== generation || signal.aborted || !isConnected.value) {
      return;
    }
    folders.value = result.musicFolder;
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

function loadCurrentMode(): void {
  if (!isConnected.value) {
    return;
  }
  if (props.mode === 'folders') {
    void loadFolders();
  } else {
    void loadAlbums();
  }
}

function handleSortChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  albumType.value = target.value as AlbumListType;
  offset.value = 0;
  void loadAlbums();
}

function handlePageSizeChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  const parsed = Number(target.value);
  pageSize.value = PAGE_SIZE_OPTIONS.includes(parsed) ? parsed : 20;
  offset.value = 0;
  void loadAlbums();
}

function goPrev(): void {
  if (isLoading.value || !hasPrevPage.value) {
    return;
  }
  offset.value = Math.max(0, offset.value - pageSize.value);
  void loadAlbums();
}

function goNext(): void {
  if (isLoading.value || !hasNextPage.value) {
    return;
  }
  offset.value += pageSize.value;
  void loadAlbums();
}

function formatAlbumMeta(album: AlbumID3): string {
  const parts: string[] = [album.artist];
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
  () => props.mode,
  () => {
    errorMessage.value = null;
    loadCurrentMode();
  },
);

watch(
  () => store.isConnected.value,
  (connected, wasConnected) => {
    if (connected && !wasConnected) {
      loadCurrentMode();
    } else if (!connected && wasConnected) {
      resetState();
    }
  },
);

onMounted(() => {
  if (isConnected.value) {
    loadCurrentMode();
  }
});

onUnmounted(() => {
  generation += 1;
  abortAllRequests();
  unsubscribeDisconnect();
});
</script>

<template>
  <section
    class="lib-panel"
    :aria-label="props.mode === 'folders' ? 'Music folders' : 'Albums browser'"
  >
    <div v-if="props.mode === 'folders'" class="lib-panel">
      <div class="lib-toolbar">
        <div class="lib-row-actions">
          <span class="vfd-label">Music Folders</span>
          <span class="din-badge din-badge--green">
            {{ folders.length }}
            {{ folders.length === 1 ? 'folder' : 'folders' }}
          </span>
        </div>
        <button
          type="button"
          class="din-key din-key--sm"
          :disabled="isLoading"
          @click="void loadFolders()"
        >
          Refresh
        </button>
      </div>

      <div v-if="errorMessage !== null" class="din-alert din-alert--error" role="alert">
        {{ errorMessage }}
      </div>

      <div v-else-if="isLoading" class="lcd-placeholder">
        Loading music folders...
      </div>

      <div v-else-if="folders.length === 0" class="lcd-placeholder">
        No music folders returned.
      </div>

      <ul v-else class="lib-list">
        <li
          v-for="folder in folders"
          :key="folder.id"
          class="lib-row"
        >
          <div class="lib-row-main">
            <span class="lib-row-title">{{ folder.name }}</span>
            <span class="lib-row-meta">Folder ID: {{ folder.id }}</span>
          </div>
        </li>
      </ul>
    </div>

    <div v-else class="lib-panel">
      <div class="lib-toolbar">
        <div class="lib-row-actions">
          <label class="vfd-label" for="album-list-sort">Sort</label>
          <select
            id="album-list-sort"
            class="lib-select"
            :value="albumType"
            aria-label="Album list sort"
            @change="handleSortChange"
          >
            <optgroup label="Active">
              <option
                v-for="opt in ACTIVE_SORT_OPTIONS"
                :key="opt.value"
                :value="opt.value"
              >
                {{ opt.label }}
              </option>
            </optgroup>
            <optgroup label="Deferred">
              <option
                v-for="opt in DEFERRED_SORT_OPTIONS"
                :key="opt.value"
                :value="opt.value"
              >
                {{ opt.label }}
              </option>
            </optgroup>
          </select>

          <label class="vfd-label" for="album-list-size">Size</label>
          <select
            id="album-list-size"
            class="lib-select"
            :value="pageSize"
            aria-label="Page size"
            @change="handlePageSizeChange"
          >
            <option
              v-for="size in PAGE_SIZE_OPTIONS"
              :key="size"
              :value="size"
            >
              {{ size }}
            </option>
          </select>
        </div>

        <button
          type="button"
          class="din-key din-key--sm"
          :disabled="isLoading"
          @click="void loadAlbums()"
        >
          Refresh
        </button>
      </div>

      <div v-if="errorMessage !== null" class="din-alert din-alert--error" role="alert">
        {{ errorMessage }}
      </div>

      <div v-else-if="isLoading" class="lcd-placeholder">
        Loading albums...
      </div>

      <div v-else-if="albums.length === 0" class="lcd-placeholder">
        <div v-if="isDeferredSelected">
          No albums returned. Deferred sort type "{{ albumType }}" returns an empty list on this server.
        </div>
        <div v-else>
          No albums found.
        </div>
      </div>

      <ul v-else class="lib-list">
        <li
          v-for="album in albums"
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

      <div class="lib-pager">
        <button
          type="button"
          class="din-key din-key--sm"
          :disabled="isLoading || !hasPrevPage"
          @click="goPrev"
        >
          Prev
        </button>
        <span>
          Offset {{ offset }} • Showing {{ albums.length }}
        </span>
        <button
          type="button"
          class="din-key din-key--sm"
          :disabled="isLoading || !hasNextPage"
          @click="goNext"
        >
          Next
        </button>
      </div>
    </div>
  </section>
</template>
