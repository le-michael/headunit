<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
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
const verifiedSession = ref<VerifiedSessionInfo | null>(null);
const probedResult = ref<ServerProbeResult | null>(null);
const telemetryCount = ref<number>(connection.telemetry.getEntries().length);

const probedExtensions = computed(() => {
  if (
    probedResult.value !== null &&
    probedResult.value.serverUrl === connection.serverUrl.value
  ) {
    return probedResult.value.extensions;
  }
  return null;
});

const unsubscribeTelemetry = connection.telemetry.subscribe(() => {
  telemetryCount.value = connection.telemetry.getEntries().length;
});

const unsubscribeDisconnect = connection.onDisconnect(() => {
  verifiedSession.value = null;
  probedResult.value = null;
});

onUnmounted(() => {
  unsubscribeTelemetry();
  unsubscribeDisconnect();
});

function handleProbed(payload: ServerProbeResult): void {
  probedResult.value = payload;
}

function handleConnected(payload: VerifiedSessionInfo): void {
  verifiedSession.value = payload;
}

function handleDisconnected(): void {
  verifiedSession.value = null;
  probedResult.value = null;
}
</script>

<template>
  <HeadunitChassis
    v-model:active-mode="activeMode"
    v-model:inspector-open="inspectorOpen"
    :connected="connection.isConnected.value"
    :telemetry-count="telemetryCount"
  >
    <template #status-vfd>
      <StatusVfd
        :connection="connection"
        :verified-session="verifiedSession"
        :probed-extensions="probedExtensions"
      />
    </template>

    <template #auth-bay>
      <AuthBay
        :connection="connection"
        @probed="handleProbed"
        @connected="handleConnected"
        @disconnected="handleDisconnected"
      />
    </template>

    <div v-if="activeMode === 'library'" class="lcd-placeholder">
      <div class="vfd-label">LIBRARY VIEWPORT // STANDBY</div>
      <p class="din-hint">
        Connect to an OpenSubsonic server to browse artists, albums, and tracks.
      </p>
    </div>
    <div v-else-if="activeMode === 'search'" class="lcd-placeholder">
      <div class="vfd-label">SEARCH3 VIEWPORT // STANDBY</div>
      <p class="din-hint">
        Unified OpenSubsonic search panel ready for upcoming deck integration.
      </p>
    </div>
    <div v-else class="lcd-placeholder">
      <div class="vfd-label">PLAYBACK QUEUE // STANDBY</div>
      <p class="din-hint">
        Track queue and transport sequencing ready for upcoming deck integration.
      </p>
    </div>

    <template #deck>
      <div class="vfd-actions">
        <span class="vfd-label">AUDIO DECK // STANDBY</span>
        <span class="din-badge din-badge--muted">NO DISC / IDLE</span>
      </div>
    </template>

    <template #inspector>
      <div class="vfd-actions">
        <span class="vfd-label">API INSPECTOR // STANDBY</span>
        <span class="din-badge din-badge--amber">
          {{ telemetryCount }} RECORDED CALLS
        </span>
      </div>
    </template>
  </HeadunitChassis>
</template>
