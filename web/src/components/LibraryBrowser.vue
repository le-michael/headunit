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
import type { AlbumID3 } from '../api/types';
import { useConnection, type ConnectionStore } from '../state/connection';
import { usePlayer, type PlayerStore } from '../state/player';
import AlbumListView from './AlbumListView.vue';
import AlbumTracklistView from './AlbumTracklistView.vue';
import ArtistIndexView from './ArtistIndexView.vue';
import SongDetailModal from './SongDetailModal.vue';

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

const store = props.connection ?? useConnection();
const playerStore = props.player ?? usePlayer();
const isConnected = computed(() => store.isConnected.value);

const selectedArtist = ref<EntityRef | null>(null);
const selectedAlbum = ref<EntityRef | null>(null);
const inspectedSongId = ref<string | null>(null);

function resetNavigation(): void {
  selectedArtist.value = null;
  selectedAlbum.value = null;
  inspectedSongId.value = null;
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
    selectedAlbum.value = null;
    selectedArtist.value = {
      id: target.artistId,
      name: target.artistName ?? target.artistId,
    };
    emit('target-consumed');
    return;
  }

  selectedArtist.value = null;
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
  <section class="lib-panel lib-panel--fill" aria-label="Library browser">
    <div v-if="!isConnected" class="lcd-placeholder">
      <div class="vfd-label">Library</div>
      <p class="din-hint">
        Connect to an OpenSubsonic server to browse artists, albums, and tracks.
      </p>
    </div>

    <div v-else class="lib-panel lib-panel--fill">
      <AlbumTracklistView
        v-if="selectedAlbum !== null"
        :connection="store"
        :player="playerStore"
        :album-id="selectedAlbum.id"
        @inspect-song="openSongModal"
        @back="handleTracklistBack"
      />

      <ArtistIndexView
        v-else-if="selectedArtist !== null"
        :connection="store"
        :selected-artist-id="selectedArtist.id"
        @select-album="handleSelectAlbumFromArtist"
        @clear-artist="handleClearArtist"
      />

      <AlbumListView
        v-else
        :connection="store"
        @select-album="handleSelectAlbumFromList"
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
