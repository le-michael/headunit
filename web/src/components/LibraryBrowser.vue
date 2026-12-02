<script lang="ts">
export type LibraryNavigationTarget =
  | {
      kind: 'artist';
      artistId: string;
      artistName?: string;
    }
  | {
      kind: 'album';
      albumId: string;
      albumName?: string;
      artistId?: string;
      artistName?: string;
    };
</script>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import type { AlbumID3, ArtistID3 } from '../api/types';
import { useConnection, type ConnectionStore } from '../state/connection';
import { usePlayer, type PlayerStore } from '../state/player';
import AlbumListView from './AlbumListView.vue';
import AlbumTracklistView from './AlbumTracklistView.vue';
import ArtistIndexView from './ArtistIndexView.vue';
import SongDetailModal from './SongDetailModal.vue';

type LibrarySubTab = 'artists' | 'albums' | 'folders';

interface EntityRef {
  id: string;
  name: string;
}

interface Props {
  connection?: ConnectionStore;
  player?: PlayerStore;
  externalTarget?: LibraryNavigationTarget | null;
}

const props = withDefaults(defineProps<Props>(), {
  externalTarget: null,
});

const emit = defineEmits<{
  (e: 'target-consumed'): void;
}>();

const SUB_TABS: ReadonlyArray<{ id: LibrarySubTab; label: string }> = [
  { id: 'artists', label: 'ARTISTS' },
  { id: 'albums', label: 'ALBUMS' },
  { id: 'folders', label: 'FOLDERS' },
];

const store = props.connection ?? useConnection();
const playerStore = props.player ?? usePlayer();
const isConnected = computed(() => store.isConnected.value);

const subTab = ref<LibrarySubTab>('artists');
const selectedArtist = ref<EntityRef | null>(null);
const selectedAlbum = ref<EntityRef | null>(null);
const inspectedSongId = ref<string | null>(null);

const rootBreadcrumbLabel = computed<string>(() => {
  switch (subTab.value) {
    case 'artists':
      return 'Artists';
    case 'albums':
      return 'Albums';
    case 'folders':
      return 'Folders';
  }
});

function resetNavigation(): void {
  subTab.value = 'artists';
  selectedArtist.value = null;
  selectedAlbum.value = null;
  inspectedSongId.value = null;
}

function selectSubTab(nextTab: LibrarySubTab): void {
  subTab.value = nextTab;
  selectedArtist.value = null;
  selectedAlbum.value = null;
  inspectedSongId.value = null;
}

function goToRoot(): void {
  selectedArtist.value = null;
  selectedAlbum.value = null;
}

function goToArtist(): void {
  selectedAlbum.value = null;
}

function handleSelectArtist(artist: ArtistID3): void {
  selectedArtist.value = { id: artist.id, name: artist.name };
  selectedAlbum.value = null;
}

function handleClearArtist(): void {
  selectedArtist.value = null;
  selectedAlbum.value = null;
}

function handleSelectAlbumFromArtist(album: AlbumID3): void {
  selectedAlbum.value = { id: album.id, name: album.name };
}

function handleSelectAlbumFromList(album: AlbumID3): void {
  selectedArtist.value = null;
  selectedAlbum.value = { id: album.id, name: album.name };
}

function handleTracklistSelectArtist(payload: { id: string; name: string }): void {
  subTab.value = 'artists';
  selectedArtist.value = { id: payload.id, name: payload.name };
  selectedAlbum.value = null;
}

function handleTracklistBack(): void {
  selectedAlbum.value = null;
}

function openSongModal(songId: string): void {
  inspectedSongId.value = songId;
}

function closeSongModal(): void {
  inspectedSongId.value = null;
}

function applyExternalTarget(
  target: LibraryNavigationTarget | null | undefined,
): void {
  if (!target || !isConnected.value) {
    return;
  }

  inspectedSongId.value = null;

  if (target.kind === 'artist') {
    subTab.value = 'artists';
    selectedAlbum.value = null;
    selectedArtist.value = {
      id: target.artistId,
      name: target.artistName ?? target.artistId,
    };
    emit('target-consumed');
    return;
  }

  subTab.value = target.artistId ? 'artists' : 'albums';
  selectedArtist.value = target.artistId
    ? {
        id: target.artistId,
        name: target.artistName ?? target.artistId,
      }
    : null;
  selectedAlbum.value = {
    id: target.albumId,
    name: target.albumName ?? target.albumId,
  };
  emit('target-consumed');
}

const unsubscribeDisconnect = store.onDisconnect(() => {
  resetNavigation();
});

watch(
  () => props.externalTarget,
  (target) => {
    applyExternalTarget(target);
  },
  { immediate: true },
);

watch(
  () => store.isConnected.value,
  (connected, wasConnected) => {
    if (!connected && wasConnected) {
      resetNavigation();
    }
  },
);

onUnmounted(() => {
  unsubscribeDisconnect();
});
</script>

<template>
  <section class="lib-panel" aria-label="Library browser">
    <div v-if="!isConnected" class="lcd-placeholder">
      <div class="vfd-label">Library</div>
      <p class="din-hint">
        Connect to an OpenSubsonic server to browse artists, albums, and tracks.
      </p>
    </div>

    <div v-else class="lib-panel">
      <div class="lib-toolbar">
        <div class="din-mode-group" role="group" aria-label="Library views">
          <button
            v-for="tab in SUB_TABS"
            :key="tab.id"
            type="button"
            class="din-key din-key--sm"
            :class="{ 'din-key--active': subTab === tab.id }"
            :aria-pressed="subTab === tab.id"
            @click="selectSubTab(tab.id)"
          >
            {{ tab.label }}
          </button>
        </div>

        <nav class="lib-breadcrumb" aria-label="Library breadcrumb">
          <button
            type="button"
            class="lib-breadcrumb-btn"
            :disabled="selectedArtist === null && selectedAlbum === null"
            @click="goToRoot"
          >
            {{ rootBreadcrumbLabel }}
          </button>

          <span v-if="selectedArtist !== null" aria-hidden="true">/</span>
          <button
            v-if="selectedArtist !== null"
            type="button"
            class="lib-breadcrumb-btn"
            :disabled="selectedAlbum === null"
            @click="goToArtist"
          >
            {{ selectedArtist.name }}
          </button>

          <span v-if="selectedAlbum !== null" aria-hidden="true">/</span>
          <span
            v-if="selectedAlbum !== null"
            class="lib-breadcrumb-btn"
            aria-current="page"
          >
            {{ selectedAlbum.name }}
          </span>
        </nav>
      </div>

      <AlbumTracklistView
        v-if="selectedAlbum !== null"
        :connection="store"
        :player="playerStore"
        :album-id="selectedAlbum.id"
        @select-artist="handleTracklistSelectArtist"
        @inspect-song="openSongModal"
        @back="handleTracklistBack"
      />

      <ArtistIndexView
        v-else-if="subTab === 'artists'"
        :connection="store"
        :selected-artist-id="selectedArtist?.id ?? null"
        @select-artist="handleSelectArtist"
        @select-album="handleSelectAlbumFromArtist"
        @clear-artist="handleClearArtist"
      />

      <AlbumListView
        v-else-if="subTab === 'albums'"
        :connection="store"
        mode="albums"
        @select-album="handleSelectAlbumFromList"
      />

      <AlbumListView
        v-else
        :connection="store"
        mode="folders"
      />

      <SongDetailModal
        v-if="inspectedSongId !== null"
        :connection="store"
        :song-id="inspectedSongId"
        @close="closeSongModal"
      />
    </div>
  </section>
</template>
