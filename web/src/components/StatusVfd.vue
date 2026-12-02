<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  SubsonicApiError,
  type OpenSubsonicExtension,
  type ScanStatus,
  type User,
} from '../api/types';
import {
  useConnection,
  type ConnectionStore,
  type VerifiedSessionInfo,
} from '../state/connection';

interface Props {
  connection?: ConnectionStore;
  verifiedSession?: VerifiedSessionInfo | null;
  probedExtensions?: OpenSubsonicExtension[] | null;
  pollIntervalMs?: number;
}

const props = withDefaults(defineProps<Props>(), {
  verifiedSession: null,
  probedExtensions: null,
  pollIntervalMs: 5000,
});

const store = props.connection ?? useConnection();
const isConnected = computed(() => store.isConnected.value);
const serverUrl = computed(() => store.serverUrl.value);

const USER_ROLE_LABELS: ReadonlyArray<readonly [keyof User, string]> = [
  ['adminRole', 'ADMIN'],
  ['streamRole', 'STREAM'],
  ['downloadRole', 'DOWNLOAD'],
  ['uploadRole', 'UPLOAD'],
  ['settingsRole', 'SETTINGS'],
  ['playlistRole', 'PLAYLIST'],
  ['coverArtRole', 'COVER ART'],
  ['commentRole', 'COMMENT'],
  ['podcastRole', 'PODCAST'],
  ['jukeboxRole', 'JUKEBOX'],
  ['shareRole', 'SHARE'],
  ['videoConversionRole', 'VIDEO'],
];

const sessionInfo = ref<VerifiedSessionInfo | null>(null);
const fetchedExtensions = ref<OpenSubsonicExtension[] | null>(null);
const scanStatus = ref<ScanStatus | null>(null);
const faultMessage = ref<string | null>(null);
const isHydrating = ref(false);
const isScanningRequest = ref(false);
const autoPollEnabled = ref(false);

let generation = 0;
let pollTimer: number | null = null;
const activeControllers = new Set<AbortController>();

const displayedExtensions = computed<OpenSubsonicExtension[] | null>(() => {
  if (fetchedExtensions.value !== null) {
    return fetchedExtensions.value;
  }
  return props.probedExtensions ?? null;
});

const activeUserRoles = computed<string[]>(() => {
  const user = sessionInfo.value?.user;
  if (!user) {
    return [];
  }
  return USER_ROLE_LABELS.filter(([key]) => user[key] === true).map(
    ([, label]) => label,
  );
});

const ledClass = computed<string>(() => {
  if (!isConnected.value) {
    return 'led--off';
  }
  if (faultMessage.value !== null) {
    return 'led--fault';
  }
  if (scanStatus.value?.scanning) {
    return 'led--scanning';
  }
  return 'led--online';
});

const statusText = computed<string>(() => {
  if (!isConnected.value) {
    return 'OFFLINE';
  }
  if (faultMessage.value !== null) {
    return 'FAULT';
  }
  if (scanStatus.value?.scanning) {
    return 'SCANNING';
  }
  return 'ONLINE';
});

const statusTextClass = computed<string>(() => {
  if (!isConnected.value) {
    return 'vfd-value--muted';
  }
  if (faultMessage.value !== null || scanStatus.value?.scanning) {
    return 'vfd-value--amber';
  }
  return 'vfd-value--green';
});

function formatExtension(ext: OpenSubsonicExtension): string {
  if (ext.versions.length === 0) {
    return ext.name;
  }
  return `${ext.name} v${ext.versions.join(',')}`;
}

function isAbortError(err: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) {
    return true;
  }
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function formatVfdFault(err: unknown): string {
  if (err instanceof SubsonicApiError) {
    return `Subsonic error ${err.code}: ${err.subsonicMessage}`;
  }
  if (err instanceof Error && err.message.trim() !== '') {
    return `VFD fault: ${err.message}`;
  }
  return 'VFD fault: unable to reach server';
}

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

function handleTeardown(): void {
  generation += 1;
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  abortAllRequests();
  autoPollEnabled.value = false;
  isHydrating.value = false;
  isScanningRequest.value = false;
  sessionInfo.value = null;
  fetchedExtensions.value = null;
  scanStatus.value = null;
  faultMessage.value = null;
}

async function hydrateConnectedState(): Promise<void> {
  if (!isConnected.value) {
    return;
  }

  const myGeneration = ++generation;
  abortAllRequests();
  const controller = createRequestController();
  const { signal } = controller;

  isHydrating.value = true;
  faultMessage.value = null;

  try {
    const client = store.client.value;

    let resolvedSession: VerifiedSessionInfo;
    if (props.verifiedSession) {
      resolvedSession = props.verifiedSession;
    } else {
      const server = await client.ping({ signal });
      if (myGeneration !== generation || signal.aborted || !isConnected.value) {
        return;
      }

      const user = await client.getUser(undefined, { signal });
      if (myGeneration !== generation || signal.aborted || !isConnected.value) {
        return;
      }

      const tokenInfo =
        store.auth.value?.mode === 'apiKey'
          ? await client.tokenInfo({ signal })
          : null;
      if (myGeneration !== generation || signal.aborted || !isConnected.value) {
        return;
      }

      resolvedSession = { server, user, tokenInfo };
    }

    sessionInfo.value = resolvedSession;

    if (props.probedExtensions !== null && props.probedExtensions !== undefined) {
      fetchedExtensions.value = props.probedExtensions;
    } else {
      const extensions = await client.getOpenSubsonicExtensions({ signal });
      if (myGeneration !== generation || signal.aborted || !isConnected.value) {
        return;
      }
      fetchedExtensions.value = extensions;
    }

    const status = await client.getScanStatus({ signal });
    if (myGeneration !== generation || signal.aborted || !isConnected.value) {
      return;
    }
    scanStatus.value = status;
    faultMessage.value = null;
  } catch (err) {
    if (
      myGeneration !== generation ||
      isAbortError(err, signal) ||
      !isConnected.value
    ) {
      return;
    }
    faultMessage.value = formatVfdFault(err);
  } finally {
    activeControllers.delete(controller);
    if (myGeneration === generation) {
      isHydrating.value = false;
    }
  }
}

async function refreshScanStatus(): Promise<void> {
  if (!isConnected.value || isHydrating.value || isScanningRequest.value) {
    return;
  }

  if (
    sessionInfo.value === null ||
    (fetchedExtensions.value === null && props.probedExtensions == null)
  ) {
    await hydrateConnectedState();
    return;
  }

  const myGeneration = generation;
  const controller = createRequestController();
  const { signal } = controller;

  isScanningRequest.value = true;

  try {
    const status = await store.client.value.getScanStatus({ signal });
    if (myGeneration !== generation || signal.aborted || !isConnected.value) {
      return;
    }
    scanStatus.value = status;
    faultMessage.value = null;
  } catch (err) {
    if (
      myGeneration !== generation ||
      isAbortError(err, signal) ||
      !isConnected.value
    ) {
      return;
    }
    faultMessage.value = formatVfdFault(err);
  } finally {
    activeControllers.delete(controller);
    if (myGeneration === generation) {
      isScanningRequest.value = false;
    }
  }
}

function toggleAutoPoll(): void {
  if (!isConnected.value) {
    return;
  }
  if (autoPollEnabled.value) {
    autoPollEnabled.value = false;
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    return;
  }

  autoPollEnabled.value = true;
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  pollTimer = window.setInterval(() => {
    void refreshScanStatus();
  }, props.pollIntervalMs);
}

const unsubscribeDisconnect = store.onDisconnect(() => {
  handleTeardown();
});

watch(
  () => store.isConnected.value,
  (connected, wasConnected) => {
    if (connected && !wasConnected) {
      void hydrateConnectedState();
    } else if (!connected && wasConnected) {
      handleTeardown();
    }
  },
);

onMounted(() => {
  if (isConnected.value) {
    void hydrateConnectedState();
  }
});

onUnmounted(() => {
  generation += 1;
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  abortAllRequests();
  unsubscribeDisconnect();
});
</script>

<template>
  <section class="vfd-tube" aria-label="Server and scan status">
    <div class="vfd-grid">
      <div class="vfd-cell">
        <span class="vfd-label">LINK / SERVER</span>
        <div class="vfd-value">
          <span class="led" :class="ledClass" aria-hidden="true" />
          <span :class="statusTextClass">{{ statusText }}</span>
        </div>
        <div v-if="isConnected && sessionInfo" class="vfd-value">
          <span>{{ sessionInfo.server.type }}</span>
          <span class="din-badge din-badge--amber">
            {{ sessionInfo.server.serverVersion }}
          </span>
          <span class="din-badge din-badge--muted">
            API {{ sessionInfo.server.version }}
          </span>
          <span
            class="din-badge"
            :class="
              sessionInfo.server.openSubsonic
                ? 'din-badge--green'
                : 'din-badge--muted'
            "
          >
            {{ sessionInfo.server.openSubsonic ? 'OpenSubsonic' : 'Subsonic' }}
          </span>
        </div>
        <div v-else class="vfd-value vfd-value--muted">
          {{ serverUrl }}
        </div>
      </div>

      <div class="vfd-cell">
        <span class="vfd-label">EXTENSIONS</span>
        <div class="vfd-value">
          <span v-if="displayedExtensions === null" class="vfd-value--muted">
            STANDBY
          </span>
          <span
            v-else-if="displayedExtensions.length === 0"
            class="din-badge din-badge--muted"
          >
            NONE
          </span>
          <span
            v-for="ext in displayedExtensions"
            v-else
            :key="ext.name"
            class="din-badge din-badge--amber"
          >
            {{ formatExtension(ext) }}
          </span>
        </div>
      </div>

      <div class="vfd-cell">
        <span class="vfd-label">OPERATOR</span>
        <div class="vfd-value">
          <span v-if="!isConnected" class="vfd-value--muted">
            NOT AUTHENTICATED
          </span>
          <template v-else-if="sessionInfo">
            <span class="vfd-value--green">{{ sessionInfo.user.username }}</span>
            <span
              v-if="sessionInfo.tokenInfo"
              class="din-badge din-badge--amber"
            >
              TOKEN: {{ sessionInfo.tokenInfo.username }}
            </span>
            <span
              v-for="role in activeUserRoles"
              :key="role"
              class="din-badge din-badge--green"
            >
              {{ role }}
            </span>
            <span
              v-if="activeUserRoles.length === 0"
              class="din-badge din-badge--muted"
            >
              NO ROLES
            </span>
          </template>
          <span v-else-if="isHydrating" class="vfd-value--muted">
            VERIFYING...
          </span>
          <span v-else class="vfd-value--muted">--</span>
        </div>
      </div>

      <div class="vfd-cell">
        <span class="vfd-label">SCAN STATUS</span>
        <div class="vfd-value">
          <span v-if="!isConnected" class="vfd-value--muted">STANDBY</span>
          <template v-else-if="scanStatus">
            <span
              class="din-badge"
              :class="
                scanStatus.scanning ? 'din-badge--amber' : 'din-badge--green'
              "
            >
              {{ scanStatus.scanning ? 'SCANNING' : 'IDLE' }}
            </span>
            <span>{{ scanStatus.count }} tracks</span>
            <span class="vfd-value--muted">
              Last scan: {{ scanStatus.lastScan || 'NEVER' }}
            </span>
          </template>
          <span v-else-if="isHydrating" class="vfd-value--muted">
            QUERYING...
          </span>
          <span v-else class="vfd-value--muted">--</span>
        </div>
      </div>
    </div>

    <div class="vfd-actions">
      <button
        type="button"
        class="din-key din-key--sm"
        :disabled="!isConnected || isHydrating || isScanningRequest"
        @click="void refreshScanStatus()"
      >
        Refresh Scan
      </button>
      <button
        type="button"
        class="din-key din-key--sm"
        :class="{ 'din-key--active': autoPollEnabled }"
        :aria-pressed="autoPollEnabled"
        :disabled="!isConnected"
        @click="toggleAutoPoll"
      >
        Auto-Poll: {{ autoPollEnabled ? 'ON' : 'OFF' }}
      </button>
    </div>

    <div v-if="faultMessage !== null" class="vfd-fault" role="alert">
      {{ faultMessage }}
    </div>
  </section>
</template>
