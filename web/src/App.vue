<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import ApiInspectorDrawer from './components/ApiInspectorDrawer.vue';
import AudioDeck from './components/AudioDeck.vue';
import AuthBay, { type ServerProbeResult } from './components/AuthBay.vue';
import HeadunitChassis, {
  type DeckViewMode,
} from './components/HeadunitChassis.vue';
import LibraryBrowser, {
  type LibraryNavigationTarget,
} from './components/LibraryBrowser.vue';
import QueuePanel from './components/QueuePanel.vue';
import SearchPanel, {
  type SearchSelectAlbumPayload,
  type SearchSelectArtistPayload,
} from './components/SearchPanel.vue';
import SongDetailModal from './components/SongDetailModal.vue';
import StatusVfd from './components/StatusVfd.vue';
import VisualizerPanel from './components/VisualizerPanel.vue';
import {
  useConnection,
  type ConnectionStore,
  type VerifiedSessionInfo,
} from './state/connection';
import {
  createPlayerStore,
  usePlayer,
  type PlayerStore,
} from './state/player';
import type { VisualizerRegistry } from './visualizers/types';

interface Props {
  connection?: ConnectionStore;
  player?: PlayerStore;
  visualizerRegistry?: VisualizerRegistry;
}

const props = defineProps<Props>();

const connection = props.connection ?? useConnection();
const ownsPlayer = props.connection !== undefined && props.player === undefined;
const player =
  props.player ??
  (ownsPlayer ? createPlayerStore({ connection }) : usePlayer());

const activeMode = ref<DeckViewMode>('library');
const inspectorOpen = ref<boolean>(false);
const connectionModalOpen = ref<boolean>(!connection.isConnected.value);
const verifiedSession = ref<VerifiedSessionInfo | null>(null);
const probedResult = ref<ServerProbeResult | null>(null);
const telemetryCount = ref<number>(connection.telemetry.getEntries().length);
const libraryTarget = ref<LibraryNavigationTarget | null>(null);
const inspectedSongId = ref<string | null>(null);
const audioElement = ref<HTMLAudioElement | null>(null);

const connectionDialogEl = ref<HTMLElement | null>(null);
const connectionTriggerEl = ref<HTMLButtonElement | null>(null);

function onAudioElement(element: HTMLAudioElement | null): void {
  audioElement.value = element;
}

const probedExtensions = computed(() => {
  if (probedResult.value === null) {
    return null;
  }
  if (
    !connection.isConnected.value ||
    probedResult.value.serverUrl === connection.serverUrl.value
  ) {
    return probedResult.value.extensions;
  }
  return null;
});

function handleDisconnectReset(): void {
  verifiedSession.value = null;
  probedResult.value = null;
  inspectedSongId.value = null;
  libraryTarget.value = null;
  connectionModalOpen.value = true;
}

const unsubscribeTelemetry = connection.telemetry.subscribe(() => {
  telemetryCount.value = connection.telemetry.getEntries().length;
});

const unsubscribeDisconnect = connection.onDisconnect(handleDisconnectReset);

function openConnectionModal(): void {
  connectionModalOpen.value = true;
}

function closeConnectionModal(): void {
  connectionModalOpen.value = false;
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && connectionModalOpen.value) {
    closeConnectionModal();
  }
}

watch(activeMode, (nextMode) => {
  inspectedSongId.value = null;
  if (nextMode !== 'library') {
    libraryTarget.value = null;
  }
});

watch(connectionModalOpen, async (open, wasOpen) => {
  await nextTick();
  if (open && !wasOpen) {
    if (connectionModalOpen.value) {
      connectionDialogEl.value?.focus();
    }
  } else if (!open && wasOpen) {
    if (!connectionModalOpen.value) {
      connectionTriggerEl.value?.focus();
    }
  }
});

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown);
  if (connectionModalOpen.value) {
    void nextTick(() => {
      if (connectionModalOpen.value) {
        connectionDialogEl.value?.focus();
      }
    });
  }
});

onUnmounted(() => {
  window.removeEventListener('keydown', onWindowKeydown);
  unsubscribeTelemetry();
  unsubscribeDisconnect();
  if (ownsPlayer) {
    player.dispose();
  }
});

function handleProbed(payload: ServerProbeResult): void {
  probedResult.value = payload;
}

function handleConnected(payload: VerifiedSessionInfo): void {
  verifiedSession.value = payload;
  connectionModalOpen.value = false;
}

function handleSelectArtist(payload: SearchSelectArtistPayload): void {
  libraryTarget.value = {
    kind: 'artist',
    artistId: payload.artistId,
    artistName: payload.artistName,
  };
  activeMode.value = 'library';
}

function handleSelectAlbum(payload: SearchSelectAlbumPayload): void {
  libraryTarget.value = {
    kind: 'album',
    albumId: payload.albumId,
    albumName: payload.albumName,
    artistId: payload.artistId,
    artistName: payload.artistName,
  };
  activeMode.value = 'library';
}

function handleInspectSong(songId: string): void {
  inspectedSongId.value = songId;
}
</script>

<template>
  <div
    class="din-shell-root"
    :inert="
      connectionModalOpen ||
      (inspectedSongId !== null && connection.isConnected.value)
    "
  >
    <HeadunitChassis
      v-model:active-mode="activeMode"
      v-model:inspector-open="inspectorOpen"
      :connected="connection.isConnected.value"
      :telemetry-count="telemetryCount"
    >
      <template #header-actions>
        <button
          ref="connectionTriggerEl"
          type="button"
          class="din-key din-key--sm"
          :class="{ 'din-key--active': connectionModalOpen }"
          :aria-expanded="connectionModalOpen"
          aria-controls="headunit-connection-dialog"
          @click="openConnectionModal"
        >
          {{ connection.isConnected.value ? 'Connection' : 'Connect' }}
        </button>
      </template>

      <template #visualizer>
        <VisualizerPanel
          :connection="connection"
          :player="player"
          :audio-element="audioElement"
          :registry="props.visualizerRegistry"
        />
      </template>

      <LibraryBrowser
        v-if="activeMode === 'library'"
        :connection="connection"
        :player="player"
        :external-target="libraryTarget"
        @target-consumed="libraryTarget = null"
      />
      <SearchPanel
        v-else-if="activeMode === 'search'"
        :connection="connection"
        :player="player"
        @select-artist="handleSelectArtist"
        @select-album="handleSelectAlbum"
        @inspect-song="handleInspectSong"
      />
      <QueuePanel
        v-else
        :connection="connection"
        :player="player"
        @inspect-song="handleInspectSong"
      />

      <template #deck>
        <AudioDeck
          :connection="connection"
          :player="player"
          @audio-element="onAudioElement"
        />
      </template>

      <template #inspector>
        <ApiInspectorDrawer :connection="connection" />
      </template>
    </HeadunitChassis>
  </div>

  <div
    v-if="connectionModalOpen"
    class="din-modal-backdrop"
    @click.self="closeConnectionModal"
  >
    <div
      id="headunit-connection-dialog"
      ref="connectionDialogEl"
      class="din-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Server Connection"
      tabindex="-1"
      @keydown.escape.stop="closeConnectionModal"
    >
      <div class="din-modal-header">
        <span class="din-modal-title">Server Connection</span>
        <button
          type="button"
          class="din-key din-key--sm"
          aria-label="Close"
          @click="closeConnectionModal"
        >
          ×
        </button>
      </div>
      <AuthBay
        :connection="connection"
        @probed="handleProbed"
        @connected="handleConnected"
      />
      <StatusVfd
        :connection="connection"
        :verified-session="verifiedSession"
        :probed-extensions="probedExtensions"
      />
    </div>
  </div>

  <SongDetailModal
    v-if="inspectedSongId !== null && connection.isConnected.value"
    :connection="connection"
    :song-id="inspectedSongId"
    @close="inspectedSongId = null"
  />
</template>
