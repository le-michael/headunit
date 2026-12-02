<script setup lang="ts">
import { computed } from 'vue';
import { useConnection, type ConnectionStore } from '../state/connection';
import { usePlayer, type PlayerStore } from '../state/player';
import { formatDuration } from '../utils/format';

interface Props {
  connection?: ConnectionStore;
  player?: PlayerStore;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  'inspect-song': [songId: string];
}>();

const connection = props.connection ?? useConnection();
const player = props.player ?? usePlayer();

const isConnected = computed(() => connection.isConnected.value);
const queue = computed(() => player.queue.value);
const currentIndex = computed(() => player.currentIndex.value);

const totalDuration = computed(() =>
  queue.value.reduce(
    (sum, track) => sum + (Number.isFinite(track.duration) ? Math.max(0, track.duration) : 0),
    0,
  ),
);
</script>

<template>
  <section class="lib-panel" aria-label="Playback queue">
    <div v-if="!isConnected" class="lcd-placeholder">
      <div class="vfd-label">Playlist Queue</div>
      <p class="din-hint">
        Connect to a Headunit server to view and edit the playback queue.
      </p>
    </div>

    <div v-else class="lib-panel">
      <div class="lib-toolbar">
        <div class="lib-breadcrumb">
          <span class="din-badge din-badge--amber">QUEUE</span>
          <span>
            {{ queue.length }} {{ queue.length === 1 ? 'track' : 'tracks' }}
          </span>
          <span v-if="queue.length > 0" class="din-badge din-badge--muted">
            {{ formatDuration(totalDuration) }}
          </span>
        </div>
        <button
          type="button"
          class="din-key din-key--sm din-key--danger"
          :disabled="queue.length === 0"
          @click="player.clearQueue()"
        >
          Clear Queue
        </button>
      </div>

      <div v-if="queue.length === 0" class="lcd-placeholder">
        <div>QUEUE EMPTY</div>
        <p class="din-hint">
          Use Play, Play Album, or + Queue from the Library or Search tabs.
        </p>
      </div>

      <ol v-else class="queue-list" aria-label="Queued tracks">
        <li
          v-for="(track, index) in queue"
          :key="`${track.id}-${index}`"
          class="lib-row"
          :class="{ 'lib-row--active': index === currentIndex }"
          :aria-current="index === currentIndex ? 'true' : undefined"
        >
          <span class="queue-index">
            {{ String(index + 1).padStart(2, '0') }}.
          </span>
          <div class="lib-row-main">
            <span class="lib-row-title">{{ track.title }}</span>
            <span class="lib-row-meta">
              {{ track.artist }} — {{ track.album }} ({{ formatDuration(track.duration) }})
            </span>
          </div>
          <div class="lib-row-actions">
            <span v-if="index === currentIndex" class="din-badge din-badge--green">
              ACTIVE
            </span>
            <button
              type="button"
              class="din-key din-key--sm"
              @click="player.selectAt(index, true)"
            >
              Play
            </button>
            <button
              type="button"
              class="din-key din-key--sm"
              @click="emit('inspect-song', track.id)"
            >
              Info
            </button>
            <button
              type="button"
              class="din-key din-key--sm din-key--danger"
              @click="player.removeAt(index)"
            >
              Remove
            </button>
          </div>
        </li>
      </ol>
    </div>
  </section>
</template>
