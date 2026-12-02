<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import AuthBay, { type ServerProbeResult } from './components/AuthBay.vue';
import HeadunitChassis, {
  type DeckViewMode,
} from './components/HeadunitChassis.vue';
import StatusVfd from './components/StatusVfd.vue';
import {
  useConnection,
  type ConnectionStore,
  type VerifiedSessionInfo,
} from './state/connection';

interface Props {
  connection?: ConnectionStore;
}

const props = defineProps<Props>();

const connection = props.connection ?? useConnection();

const activeMode = ref<DeckViewMode>('library');
const inspectorOpen = ref<boolean>(false);
const connectionModalOpen = ref<boolean>(!connection.isConnected.value);
const verifiedSession = ref<VerifiedSessionInfo | null>(null);
const probedResult = ref<ServerProbeResult | null>(null);
const telemetryCount = ref<number>(connection.telemetry.getEntries().length);

const connectionDialogEl = ref<HTMLElement | null>(null);
const connectionTriggerEl = ref<HTMLButtonElement | null>(null);

const probedExtensions = computed(() => {
  if (
    probedResult.value !== null &&
    probedResult.value.serverUrl === connection.serverUrl.value
  ) {
    return probedResult.value.extensions;
  }
  return null;
});

function handleDisconnectReset(): void {
  verifiedSession.value = null;
  probedResult.value = null;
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
});

function handleProbed(payload: ServerProbeResult): void {
  probedResult.value = payload;
}

function handleConnected(payload: VerifiedSessionInfo): void {
  verifiedSession.value = payload;
  connectionModalOpen.value = false;
}
</script>

<template>
  <div :inert="connectionModalOpen">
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

      <template #status-vfd>
        <StatusVfd
          :connection="connection"
          :verified-session="verifiedSession"
          :probed-extensions="probedExtensions"
        />
      </template>

      <div v-if="activeMode === 'library'" class="lcd-placeholder">
        <div class="vfd-label">Library</div>
        <p class="din-hint">
          {{
            connection.isConnected.value
              ? 'Connected. Library browser will appear here.'
              : 'Connect to an OpenSubsonic server to browse artists, albums, and tracks.'
          }}
        </p>
      </div>
      <div v-else-if="activeMode === 'search'" class="lcd-placeholder">
        <div class="vfd-label">Search</div>
        <p class="din-hint">
          Search artists, albums, and tracks via OpenSubsonic search3.
        </p>
      </div>
      <div v-else class="lcd-placeholder">
        <div class="vfd-label">Playlist Queue</div>
        <p class="din-hint">Queued tracks will appear here.</p>
      </div>

      <template #deck>
        <div class="vfd-actions">
          <span class="vfd-label">Player</span>
          <span class="din-badge din-badge--muted">Ready</span>
        </div>
      </template>

      <template #inspector>
        <div class="vfd-actions">
          <span class="vfd-label">API Inspector</span>
          <span class="din-badge din-badge--amber">
            {{ telemetryCount }} {{ telemetryCount === 1 ? 'call' : 'calls' }}
          </span>
        </div>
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
    </div>
  </div>
</template>
