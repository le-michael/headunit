<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { AlbumID3, AlbumListType } from '../api/types';
import { useConnection, type ConnectionStore } from '../state/connection';
import { formatApiError, formatDuration, isAbortError } from '../utils/format';

interface Props {
  connection?: ConnectionStore;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'select-album', album: AlbumID3): void;
}>();

interface AlbumSortOption {
  value: AlbumListType;
  label: string;
}

const SORT_OPTIONS: readonly AlbumSortOption[] = [
  { value: 'alphabeticalByName', label: 'Alphabetical' },
  { value: 'alphabeticalByArtist', label: 'By Artist' },
  { value: 'newest', label: 'Newest' },
  { value: 'random', label: 'Random' },
];

type AlbumPageSizeMode = 'auto' | '8' | '10' | '20' | '50';

const AUTO_ROW_HEIGHT_PX = 36;
const MIN_AUTO_PAGE_SIZE = 5;
const MAX_AUTO_PAGE_SIZE = 24;
const DEFAULT_AUTO_PAGE_SIZE = 8;
const RESIZE_DEBOUNCE_MS = 120;
const EXPLICIT_PAGE_SIZES: readonly number[] = [8, 10, 20, 50];

function fitPageSizeForHeight(heightPx: number): number {
  if (!Number.isFinite(heightPx) || heightPx <= 0) {
    return DEFAULT_AUTO_PAGE_SIZE;
  }
  return Math.min(
    MAX_AUTO_PAGE_SIZE,
    Math.max(MIN_AUTO_PAGE_SIZE, Math.floor(heightPx / AUTO_ROW_HEIGHT_PX)),
  );
}

const store = props.connection ?? useConnection();
const isAuthenticated = computed(() => store.isAuthenticated.value);

const albumType = ref<AlbumListType>('alphabeticalByName');
const sizeMode = ref<AlbumPageSizeMode>('auto');
const pageSize = ref<number>(DEFAULT_AUTO_PAGE_SIZE);
const offset = ref<number>(0);
const albums = ref<AlbumID3[]>([]);
const isLoading = ref<boolean>(false);
const errorMessage = ref<string | null>(null);
const listViewportEl = ref<HTMLElement | null>(null);

let generation = 0;
const activeControllers = new Set<AbortController>();
let resizeObserver: ResizeObserver | null = null;
let resizeDebounceTimer: ReturnType<typeof setTimeout> | null = null;

const hasNextPage = computed<boolean>(
  () => albums.value.length >= pageSize.value,
);

const hasPrevPage = computed<boolean>(() => offset.value > 0);

const emptyRowCount = computed<number>(() =>
  albums.value.length > 0 ? Math.max(0, pageSize.value - albums.value.length) : 0,
);

const pagerSummary = computed<string>(() => {
  if (albums.value.length > 0) {
    const start = offset.value + 1;
    const end = offset.value + albums.value.length;
    return `${start}–${end}`;
  }
  const pageNumber =
    Math.floor(offset.value / Math.max(1, pageSize.value)) + 1;
  return `Page ${pageNumber}`;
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

function clearResizeTimer(): void {
  if (resizeDebounceTimer !== null) {
    clearTimeout(resizeDebounceTimer);
    resizeDebounceTimer = null;
  }
}

function measureAutoPageSize(): number {
  return fitPageSizeForHeight(listViewportEl.value?.clientHeight ?? 0);
}

function resetState(): void {
  clearResizeTimer();
  generation += 1;
  abortAllRequests();
  albums.value = [];
  offset.value = 0;
  isLoading.value = false;
  errorMessage.value = null;
}

async function loadAlbums(): Promise<void> {
  if (!isAuthenticated.value) {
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
    if (
      myGeneration !== generation ||
      signal.aborted ||
      !isAuthenticated.value
    ) {
      return;
    }
    albums.value = result.album;
  } catch (err) {
    if (
      myGeneration !== generation ||
      isAbortError(err, signal) ||
      !isAuthenticated.value
    ) {
      return;
    }
    errorMessage.value = formatApiError(err, "Couldn't load albums.");
  } finally {
    activeControllers.delete(controller);
    if (myGeneration === generation) {
      isLoading.value = false;
    }
  }
}

function handleSortChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  albumType.value = target.value as AlbumListType;
  offset.value = 0;
  void loadAlbums();
}

function handlePageSizeChange(event: Event): void {
  clearResizeTimer();
  const target = event.target as HTMLSelectElement;
  const parsed = Number(target.value);
  if (target.value !== 'auto' && EXPLICIT_PAGE_SIZES.includes(parsed)) {
    sizeMode.value = String(parsed) as AlbumPageSizeMode;
    pageSize.value = parsed;
  } else {
    sizeMode.value = 'auto';
    pageSize.value = measureAutoPageSize();
  }
  offset.value = 0;
  void loadAlbums();
}

function scheduleAutoFitResize(heightPx: number): void {
  if (sizeMode.value !== 'auto' || !Number.isFinite(heightPx) || heightPx <= 0) {
    clearResizeTimer();
    return;
  }
  const nextSize = fitPageSizeForHeight(heightPx);
  if (nextSize === pageSize.value) {
    clearResizeTimer();
    return;
  }
  clearResizeTimer();
  resizeDebounceTimer = setTimeout(() => {
    resizeDebounceTimer = null;
    if (!isAuthenticated.value || sizeMode.value !== 'auto') {
      return;
    }
    if (nextSize === pageSize.value) {
      return;
    }
    pageSize.value = nextSize;
    offset.value = 0;
    void loadAlbums();
  }, RESIZE_DEBOUNCE_MS);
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
  const parts: string[] = [];
  if (album.artist) {
    parts.push(album.artist);
  }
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

const unsubscribeSignOut = store.onSignOut(() => {
  resetState();
});

watch(
  () => store.isAuthenticated.value,
  (authenticated, wasAuthenticated) => {
    if (authenticated && !wasAuthenticated) {
      if (sizeMode.value === 'auto') {
        pageSize.value = measureAutoPageSize();
      }
      void loadAlbums();
    } else if (!authenticated && wasAuthenticated) {
      resetState();
    }
  },
);

onMounted(() => {
  if (sizeMode.value === 'auto') {
    pageSize.value = measureAutoPageSize();
  }
  if (typeof ResizeObserver !== 'undefined' && listViewportEl.value !== null) {
    resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      const height =
        entry?.contentRect?.height ?? listViewportEl.value?.clientHeight ?? 0;
      scheduleAutoFitResize(height);
    });
    resizeObserver.observe(listViewportEl.value);
  }
  if (isAuthenticated.value) {
    void loadAlbums();
  }
});

onUnmounted(() => {
  clearResizeTimer();
  resizeObserver?.disconnect();
  resizeObserver = null;
  generation += 1;
  abortAllRequests();
  unsubscribeSignOut();
});
</script>

<template>
  <section
    class="lib-panel lib-panel--fill"
    aria-label="Albums browser"
  >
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
          <option
            v-for="opt in SORT_OPTIONS"
            :key="opt.value"
            :value="opt.value"
          >
            {{ opt.label }}
          </option>
        </select>

        <label class="vfd-label" for="album-list-size">Size</label>
        <select
          id="album-list-size"
          class="lib-select"
          :value="sizeMode"
          aria-label="Page size"
          @change="handlePageSizeChange"
        >
          <option value="auto">Auto</option>
          <option
            v-for="size in EXPLICIT_PAGE_SIZES"
            :key="size"
            :value="String(size)"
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

    <div ref="listViewportEl" class="lib-list-viewport">
      <div v-if="errorMessage !== null" class="din-alert din-alert--error" role="alert">
        {{ errorMessage }}
      </div>

      <div v-else-if="isLoading" class="lcd-placeholder">
        Loading albums...
      </div>

      <div v-else-if="albums.length === 0" class="lcd-placeholder">
        No albums yet.
      </div>

      <ul
        v-else
        class="lib-list"
        :class="{ 'lib-list--autofit': sizeMode === 'auto' }"
      >
        <li
          v-for="album in albums"
          :key="album.id"
          class="lib-row lib-row--interactive"
        >
          <button
            type="button"
            class="lib-row-btn"
            @click="emit('select-album', album)"
          >
            <span class="lib-row-main lib-row-main--album">
              <span class="lib-row-title">{{ album.name }}</span>
              <span class="lib-row-meta">{{ formatAlbumMeta(album) }}</span>
            </span>
          </button>
        </li>
        <li
          v-for="slot in emptyRowCount"
          :key="`empty-${slot}`"
          class="lib-row lib-row--empty"
          aria-hidden="true"
        >
          <span class="lib-row-main lib-row-main--album">
            <span class="lib-row-title">&nbsp;</span>
            <span class="lib-row-meta">&nbsp;</span>
          </span>
        </li>
      </ul>
    </div>

    <div class="lib-pager">
      <button
        type="button"
        class="din-key din-key--sm"
        :disabled="isLoading || !hasPrevPage"
        @click="goPrev"
      >
        Prev
      </button>
      <span>{{ pagerSummary }}</span>
      <button
        type="button"
        class="din-key din-key--sm"
        :disabled="isLoading || !hasNextPage"
        @click="goNext"
      >
        Next
      </button>
    </div>
  </section>
</template>
