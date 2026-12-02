<script lang="ts">
export interface SearchSelectArtistPayload {
  artistId: string;
  artistName?: string;
}

export interface SearchSelectAlbumPayload {
  albumId: string;
  albumName?: string;
  artistId?: string;
  artistName?: string;
}
</script>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import type { AlbumID3, ArtistID3, Child, SearchResult3 } from '../api/types';
import { useConnection, type ConnectionStore } from '../state/connection';
import { usePlayer, type PlayerStore } from '../state/player';
import { formatApiError, formatDuration, isAbortError } from '../utils/format';

interface Props {
  connection?: ConnectionStore;
  player?: PlayerStore;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'select-artist', payload: SearchSelectArtistPayload): void;
  (e: 'select-album', payload: SearchSelectAlbumPayload): void;
  (e: 'inspect-song', songId: string): void;
}>();

const connectionStore = props.connection ?? useConnection();
const playerStore = props.player ?? usePlayer();

const isConnected = computed(() => connectionStore.isConnected.value);
const activeTrackId = computed(() => playerStore.currentTrack.value?.id ?? null);

const query = ref<string>('');
const artistCount = ref<number | string>(20);
const artistOffset = ref<number | string>(0);
const albumCount = ref<number | string>(20);
const albumOffset = ref<number | string>(0);
const songCount = ref<number | string>(20);
const songOffset = ref<number | string>(0);

const result = ref<SearchResult3 | null>(null);
const errorMessage = ref<string | null>(null);
const isSearching = ref<boolean>(false);

const artists = computed<ArtistID3[]>(() => result.value?.artist ?? []);
const albums = computed<AlbumID3[]>(() => result.value?.album ?? []);
const songs = computed<Child[]>(() => result.value?.song ?? []);

let generation = 0;
const activeControllers = new Set<AbortController>();

function sanitizeNonNegativeInt(value: number | string): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      return 0;
    }
    return Math.trunc(value);
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    return 0;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return Math.trunc(parsed);
}

function abortAllRequests(): void {
  for (const controller of activeControllers) {
    controller.abort();
  }
  activeControllers.clear();
}

function handleTeardown(): void {
  generation += 1;
  abortAllRequests();
  isSearching.value = false;
  result.value = null;
  errorMessage.value = null;
  query.value = '';
  artistCount.value = 20;
  artistOffset.value = 0;
  albumCount.value = 20;
  albumOffset.value = 0;
  songCount.value = 20;
  songOffset.value = 0;
}

async function executeSearch(queryText: string): Promise<void> {
  if (!isConnected.value) {
    return;
  }

  const requestGeneration = ++generation;
  abortAllRequests();

  const controller = new AbortController();
  activeControllers.add(controller);
  const { signal } = controller;

  isSearching.value = true;
  errorMessage.value = null;

  const params = {
    query: queryText,
    artistCount: sanitizeNonNegativeInt(artistCount.value),
    artistOffset: sanitizeNonNegativeInt(artistOffset.value),
    albumCount: sanitizeNonNegativeInt(albumCount.value),
    albumOffset: sanitizeNonNegativeInt(albumOffset.value),
    songCount: sanitizeNonNegativeInt(songCount.value),
    songOffset: sanitizeNonNegativeInt(songOffset.value),
  };

  try {
    const response = await connectionStore.client.value.search3(params, {
      signal,
    });
    if (
      requestGeneration !== generation ||
      signal.aborted ||
      !isConnected.value
    ) {
      return;
    }
    result.value = response;
  } catch (err) {
    if (
      requestGeneration !== generation ||
      isAbortError(err, signal) ||
      !isConnected.value
    ) {
      return;
    }
    errorMessage.value = formatApiError(err);
  } finally {
    activeControllers.delete(controller);
    if (requestGeneration === generation) {
      isSearching.value = false;
    }
  }
}

function submitSearch(): void {
  void executeSearch(query.value);
}

function triggerBulkSync(): void {
  query.value = '""';
  void executeSearch('""');
}

function selectArtist(artist: ArtistID3): void {
  emit('select-artist', {
    artistId: artist.id,
    artistName: artist.name,
  });
}

function selectAlbum(album: AlbumID3): void {
  emit('select-album', {
    albumId: album.id,
    albumName: album.name,
    artistId: album.artistId,
    artistName: album.artist,
  });
}

function inspectSong(songId: string): void {
  emit('inspect-song', songId);
}

function formatAlbumMeta(album: AlbumID3): string {
  const parts = [
    album.artist,
    `${album.songCount} ${album.songCount === 1 ? 'track' : 'tracks'}`,
    formatDuration(album.duration),
  ];
  if (album.year !== undefined) {
    parts.push(String(album.year));
  }
  return parts.join(' · ');
}

function formatSongMeta(song: Child): string {
  const parts = [
    `${song.artist} — ${song.album}`,
    formatDuration(song.duration),
  ];
  if (song.suffix) {
    parts.push(song.suffix.toUpperCase());
  }
  return parts.join(' · ');
}

const unsubscribeDisconnect = connectionStore.onDisconnect(handleTeardown);

watch(isConnected, (connected) => {
  if (!connected) {
    handleTeardown();
  }
});

onUnmounted(() => {
  unsubscribeDisconnect();
  generation += 1;
  abortAllRequests();
});
</script>

<template>
  <div v-if="!isConnected" class="lcd-placeholder">
    <div class="vfd-label">Search</div>
    <p class="din-hint">
      Connect to an OpenSubsonic server to search artists, albums, and tracks via search3.
    </p>
  </div>

  <section v-else class="lib-panel" aria-label="Search library">
    <form class="search-form" @submit.prevent="submitSearch">
      <div class="din-field">
        <label for="search3-query">Query</label>
        <input
          id="search3-query"
          v-model="query"
          type="text"
          class="din-input"
          placeholder='Search artists, albums, songs (or "" for bulk sync)'
        />
      </div>

      <div class="search-params-grid">
        <div class="din-field">
          <label for="search3-artist-count">Artist Count</label>
          <input
            id="search3-artist-count"
            v-model="artistCount"
            type="number"
            min="0"
            step="1"
            class="din-input"
          />
        </div>
        <div class="din-field">
          <label for="search3-artist-offset">Artist Offset</label>
          <input
            id="search3-artist-offset"
            v-model="artistOffset"
            type="number"
            min="0"
            step="1"
            class="din-input"
          />
        </div>
        <div class="din-field">
          <label for="search3-album-count">Album Count</label>
          <input
            id="search3-album-count"
            v-model="albumCount"
            type="number"
            min="0"
            step="1"
            class="din-input"
          />
        </div>
        <div class="din-field">
          <label for="search3-album-offset">Album Offset</label>
          <input
            id="search3-album-offset"
            v-model="albumOffset"
            type="number"
            min="0"
            step="1"
            class="din-input"
          />
        </div>
        <div class="din-field">
          <label for="search3-song-count">Song Count</label>
          <input
            id="search3-song-count"
            v-model="songCount"
            type="number"
            min="0"
            step="1"
            class="din-input"
          />
        </div>
        <div class="din-field">
          <label for="search3-song-offset">Song Offset</label>
          <input
            id="search3-song-offset"
            v-model="songOffset"
            type="number"
            min="0"
            step="1"
            class="din-input"
          />
        </div>
      </div>

      <div class="vfd-actions">
        <button type="submit" class="din-key din-key--accent">
          {{ isSearching ? 'Searching...' : 'Search' }}
        </button>
        <button type="button" class="din-key" @click="triggerBulkSync">
          Bulk Sync (query="")
        </button>
      </div>
    </form>

    <div
      v-if="errorMessage !== null"
      class="din-alert din-alert--error"
      role="alert"
    >
      {{ errorMessage }}
    </div>

    <div v-if="result !== null" class="lib-panel">
      <div
        v-if="artists.length === 0 && albums.length === 0 && songs.length === 0"
        class="lcd-placeholder"
      >
        No matching artists, albums, or songs found.
      </div>

      <section
        v-if="artists.length > 0"
        class="search-section"
        aria-label="Matching artists"
      >
        <div class="search-section-header">
          <span>Artists</span>
          <span class="din-badge din-badge--muted">{{ artists.length }}</span>
        </div>
        <ul class="lib-list">
          <li v-for="artist in artists" :key="artist.id" class="lib-row">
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
                :aria-label="`Open artist ${artist.name}`"
                @click="selectArtist(artist)"
              >
                Open Artist
              </button>
            </div>
          </li>
        </ul>
      </section>

      <section
        v-if="albums.length > 0"
        class="search-section"
        aria-label="Matching albums"
      >
        <div class="search-section-header">
          <span>Albums</span>
          <span class="din-badge din-badge--muted">{{ albums.length }}</span>
        </div>
        <ul class="lib-list">
          <li v-for="album in albums" :key="album.id" class="lib-row">
            <div class="lib-row-main">
              <span class="lib-row-title">{{ album.name }}</span>
              <span class="lib-row-meta">{{ formatAlbumMeta(album) }}</span>
            </div>
            <div class="lib-row-actions">
              <button
                type="button"
                class="din-key din-key--sm"
                :aria-label="`Open album ${album.name}`"
                @click="selectAlbum(album)"
              >
                Open Album
              </button>
            </div>
          </li>
        </ul>
      </section>

      <section
        v-if="songs.length > 0"
        class="search-section"
        aria-label="Matching songs"
      >
        <div class="search-section-header">
          <span>Songs</span>
          <span class="din-badge din-badge--muted">{{ songs.length }}</span>
        </div>
        <ul class="lib-list">
          <li
            v-for="song in songs"
            :key="song.id"
            class="lib-row"
            :class="{ 'lib-row--active': activeTrackId === song.id }"
          >
            <div class="lib-row-main">
              <span class="lib-row-title">{{ song.title }}</span>
              <span class="lib-row-meta">{{ formatSongMeta(song) }}</span>
            </div>
            <div class="lib-row-actions">
              <button
                type="button"
                class="din-key din-key--sm din-key--accent"
                :aria-label="`Play ${song.title}`"
                @click="playerStore.playTrack(song)"
              >
                Play
              </button>
              <button
                type="button"
                class="din-key din-key--sm"
                :aria-label="`Queue ${song.title}`"
                @click="playerStore.enqueue(song)"
              >
                + Queue
              </button>
              <button
                type="button"
                class="din-key din-key--sm"
                :aria-label="`Inspect ${song.title}`"
                @click="inspectSong(song.id)"
              >
                Info
              </button>
            </div>
          </li>
        </ul>
      </section>
    </div>
  </section>
</template>
