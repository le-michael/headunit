<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import type { Child } from '../api/types';
import { useConnection, type ConnectionStore } from '../state/connection';
import {
  formatApiError,
  formatBytes,
  formatDuration,
  isAbortError,
} from '../utils/format';

interface Props {
  connection?: ConnectionStore;
  songId: string;
}

interface MetadataField {
  key: keyof Child;
  value: string;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const store = props.connection ?? useConnection();
const isConnected = computed(() => store.isConnected.value);

const modalEl = ref<HTMLElement | null>(null);
const song = ref<Child | null>(null);
const isLoading = ref<boolean>(false);
const errorMessage = ref<string | null>(null);

let generation = 0;
const activeControllers = new Set<AbortController>();

function formatOptionalText(value: string | undefined): string {
  if (value === undefined || value === '') {
    return '—';
  }
  return value;
}

function formatOptionalNumber(value: number | undefined, suffix = ''): string {
  if (value === undefined) {
    return '—';
  }
  return suffix ? `${value}${suffix}` : String(value);
}

const metadataFields = computed<MetadataField[]>(() => {
  const item = song.value;
  if (!item) {
    return [];
  }
  return [
    { key: 'id', value: item.id },
    { key: 'parent', value: item.parent },
    { key: 'isDir', value: String(item.isDir) },
    { key: 'title', value: item.title },
    { key: 'album', value: item.album },
    { key: 'artist', value: item.artist },
    { key: 'track', value: formatOptionalNumber(item.track) },
    { key: 'year', value: formatOptionalNumber(item.year) },
    { key: 'genre', value: formatOptionalText(item.genre) },
    { key: 'size', value: `${formatBytes(item.size)} (${item.size} B)` },
    { key: 'contentType', value: item.contentType },
    { key: 'suffix', value: formatOptionalText(item.suffix) },
    {
      key: 'duration',
      value: `${formatDuration(item.duration)} (${item.duration}s)`,
    },
    { key: 'bitRate', value: formatOptionalNumber(item.bitRate, ' kbps') },
    { key: 'path', value: item.path },
    { key: 'isVideo', value: String(item.isVideo) },
    { key: 'discNumber', value: formatOptionalNumber(item.discNumber) },
    { key: 'created', value: formatOptionalText(item.created) },
    { key: 'albumId', value: item.albumId },
    { key: 'artistId', value: item.artistId },
    { key: 'type', value: item.type },
  ];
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

function handleDisconnect(): void {
  generation += 1;
  abortAllRequests();
  song.value = null;
  isLoading.value = false;
  errorMessage.value = null;
  emit('close');
}

async function loadSong(songId: string): Promise<void> {
  if (!isConnected.value || !songId) {
    return;
  }

  const myGeneration = ++generation;
  abortAllRequests();
  const controller = createRequestController();
  const { signal } = controller;

  isLoading.value = true;
  errorMessage.value = null;
  song.value = null;

  try {
    const result = await store.client.value.getSong(songId, { signal });
    if (myGeneration !== generation || signal.aborted || !isConnected.value) {
      return;
    }
    song.value = result;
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

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
  }
}

const unsubscribeDisconnect = store.onDisconnect(() => {
  handleDisconnect();
});

watch(
  () => props.songId,
  (nextSongId) => {
    if (!isConnected.value) {
      return;
    }
    void loadSong(nextSongId);
  },
);

watch(
  () => store.isConnected.value,
  (connected, wasConnected) => {
    if (!connected && wasConnected) {
      handleDisconnect();
    } else if (connected && !wasConnected) {
      void loadSong(props.songId);
    }
  },
);

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown);
  void nextTick(() => {
    modalEl.value?.focus();
  });
  if (isConnected.value) {
    void loadSong(props.songId);
  }
});

onUnmounted(() => {
  window.removeEventListener('keydown', onWindowKeydown);
  generation += 1;
  abortAllRequests();
  unsubscribeDisconnect();
});
</script>

<template>
  <div class="din-modal-backdrop" @click.self="emit('close')">
    <div
      ref="modalEl"
      class="din-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="song-detail-title"
      tabindex="-1"
      @keydown.escape.stop="emit('close')"
    >
      <div class="din-modal-header">
        <span id="song-detail-title" class="din-modal-title">
          {{ song ? `Track Info: ${song.title}` : 'Track Info' }}
        </span>
        <button
          type="button"
          class="din-key din-key--sm"
          aria-label="Close"
          @click="emit('close')"
        >
          ×
        </button>
      </div>

      <div class="din-bay">
        <div
          v-if="errorMessage !== null"
          class="din-alert din-alert--error"
          role="alert"
        >
          {{ errorMessage }}
        </div>

        <div v-else-if="isLoading" class="lcd-placeholder">
          Loading track metadata...
        </div>

        <dl v-else-if="song" class="song-meta-grid">
          <div
            v-for="field in metadataFields"
            :key="field.key"
            class="song-meta-item"
          >
            <dt>{{ field.key }}</dt>
            <dd>{{ field.value }}</dd>
          </div>
        </dl>
      </div>
    </div>
  </div>
</template>
