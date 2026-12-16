<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import type { AlbumID3 } from '../api/types';
import { useConnection, type ConnectionStore } from '../state/connection';
import { usePlayer, type PlayerStore } from '../state/player';
import AlbumListView from './AlbumListView.vue';
import AlbumTracklistView from './AlbumTracklistView.vue';

interface Props {
  connection?: ConnectionStore;
  player?: PlayerStore;
}

const props = defineProps<Props>();

const store = props.connection ?? useConnection();
const playerStore = props.player ?? usePlayer();

const selectedAlbumId = ref<string | null>(null);

function handleSelectAlbum(album: AlbumID3): void {
  selectedAlbumId.value = album.id;
}

function handleTracklistBack(): void {
  selectedAlbumId.value = null;
}

const unsubscribeSignOut = store.onSignOut(() => {
  selectedAlbumId.value = null;
});

watch(
  () => store.isAuthenticated.value,
  (authenticated, wasAuthenticated) => {
    if (!authenticated && wasAuthenticated) {
      selectedAlbumId.value = null;
    }
  },
);

onBeforeUnmount(() => {
  unsubscribeSignOut();
});
</script>

<template>
  <section class="lib-panel lib-panel--fill" aria-label="Library browser">
    <AlbumTracklistView
      v-if="selectedAlbumId !== null"
      :connection="store"
      :player="playerStore"
      :album-id="selectedAlbumId"
      @back="handleTracklistBack"
    />

    <AlbumListView
      v-else
      :connection="store"
      @select-album="handleSelectAlbum"
    />
  </section>
</template>
