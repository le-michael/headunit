<script lang="ts">
import type { OpenSubsonicExtension } from '../api/types';

export interface ServerProbeResult {
  serverUrl: string;
  extensions: OpenSubsonicExtension[];
}
</script>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import {
  SUBSONIC_ERROR_CODES,
  SubsonicApiError,
  type AuthConfig,
} from '../api/types';
import {
  normalizeServerUrl,
  useConnection,
  type ConnectionStore,
  type VerifiedSessionInfo,
} from '../state/connection';

interface Props {
  connection?: ConnectionStore;
}

interface Emits {
  (e: 'probed', payload: ServerProbeResult): void;
  (e: 'connected', payload: VerifiedSessionInfo): void;
  (e: 'disconnected'): void;
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();

const connection = props.connection ?? useConnection();

const serverUrlInput = ref<string>(connection.serverUrl.value);
const authMode = ref<AuthConfig['mode']>(connection.auth.value?.mode ?? 'apiKey');
const apiKey = ref<string>('');
const username = ref<string>('');
const password = ref<string>('');

const probing = ref<boolean>(false);
const connecting = ref<boolean>(false);
const probedResult = ref<ServerProbeResult | null>(null);
const errorMessage = ref<string | null>(null);

const busy = computed<boolean>(() => probing.value || connecting.value);

let generation = 0;
let isUnmounted = false;
const activeControllers = new Set<AbortController>();

function createRequestController(): AbortController {
  const controller = new AbortController();
  activeControllers.add(controller);
  return controller;
}

function abortActiveRequests(): void {
  for (const controller of activeControllers) {
    controller.abort();
  }
  activeControllers.clear();
}

function isStale(myGeneration: number, signal: AbortSignal): boolean {
  return isUnmounted || myGeneration !== generation || signal.aborted;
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

const connectedAuthSummary = computed<string>(() => {
  const currentAuth = connection.auth.value;
  if (currentAuth === null) {
    return '';
  }
  if (currentAuth.mode === 'apiKey') {
    return 'API Key';
  }
  return `Salted MD5 (${currentAuth.username})`;
});

const unsubscribeDisconnect = connection.onDisconnect(() => {
  generation += 1;
  abortActiveRequests();
  probing.value = false;
  connecting.value = false;
  apiKey.value = '';
  password.value = '';
  errorMessage.value = null;
  probedResult.value = null;
});

onUnmounted(() => {
  isUnmounted = true;
  generation += 1;
  abortActiveRequests();
  unsubscribeDisconnect();
});

function validateServerUrl(
  rawUrl: string,
): { ok: true; serverUrl: string } | { ok: false; message: string } {
  const normalized = normalizeServerUrl(rawUrl);
  if (normalized === '') {
    return {
      ok: false,
      message: 'Enter a valid server URL using http:// or https://.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return {
      ok: false,
      message: 'Enter a valid server URL using http:// or https://.',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      message: `Unsupported URL protocol "${parsed.protocol}" — use http:// or https://.`,
    };
  }

  return { ok: true, serverUrl: normalized };
}

function formatAuthError(err: unknown, targetUrl: string): string {
  if (err instanceof SubsonicApiError) {
    const details = err.subsonicMessage ? `: ${err.subsonicMessage}` : '';
    switch (err.code) {
      case SUBSONIC_ERROR_CODES.WRONG_CREDENTIALS:
        return `Error 40 — Wrong username or password${details}`;
      case SUBSONIC_ERROR_CODES.INVALID_API_KEY:
        return `Error 44 — Invalid or revoked API key${details}`;
      case SUBSONIC_ERROR_CODES.UNSUPPORTED_AUTH:
        return `Error 42 — Authentication method not supported${details}`;
      case SUBSONIC_ERROR_CODES.CONFLICTING_AUTH:
        return `Error 43 — Conflicting authentication parameters${details}`;
      default:
        return `Error ${err.code} — ${err.subsonicMessage}`;
    }
  }

  if (
    err instanceof TypeError ||
    (err instanceof Error &&
      !err.message.startsWith('HTTP ') &&
      !err.message.startsWith('Malformed ') &&
      !err.message.startsWith('Subsonic response '))
  ) {
    return `Network or CORS error — unable to reach ${targetUrl} (${err.message}). Verify the server URL, network reachability, and CORS settings.`;
  }

  if (err instanceof Error) {
    return err.message;
  }

  return `Network or CORS error — unable to reach ${targetUrl}.`;
}

function selectAuthMode(mode: AuthConfig['mode']): void {
  if (busy.value) {
    return;
  }
  authMode.value = mode;
  errorMessage.value = null;
}

async function handleProbe(): Promise<void> {
  if (busy.value) {
    return;
  }

  errorMessage.value = null;
  const validation = validateServerUrl(serverUrlInput.value);
  if (!validation.ok) {
    probedResult.value = null;
    errorMessage.value = validation.message;
    return;
  }

  const myGeneration = ++generation;
  abortActiveRequests();
  const controller = createRequestController();
  const { signal } = controller;

  serverUrlInput.value = validation.serverUrl;
  probing.value = true;

  try {
    const candidateClient = connection.createClient({
      serverUrl: validation.serverUrl,
      auth: null,
    });
    const extensions = await candidateClient.getOpenSubsonicExtensions({
      signal,
    });
    if (isStale(myGeneration, signal)) {
      return;
    }
    const result: ServerProbeResult = {
      serverUrl: validation.serverUrl,
      extensions,
    };
    probedResult.value = result;
    emit('probed', result);
  } catch (err) {
    if (isStale(myGeneration, signal) || isAbortError(err, signal)) {
      return;
    }
    probedResult.value = null;
    errorMessage.value = formatAuthError(err, validation.serverUrl);
  } finally {
    activeControllers.delete(controller);
    if (!isUnmounted && myGeneration === generation) {
      probing.value = false;
    }
  }
}

async function handleConnect(): Promise<void> {
  if (busy.value) {
    return;
  }

  errorMessage.value = null;
  const validation = validateServerUrl(serverUrlInput.value);
  if (!validation.ok) {
    errorMessage.value = validation.message;
    return;
  }

  let candidateAuth: AuthConfig;
  if (authMode.value === 'apiKey') {
    const trimmedKey = apiKey.value.trim();
    if (trimmedKey === '') {
      errorMessage.value = 'Enter an API key to connect.';
      return;
    }
    candidateAuth = { mode: 'apiKey', apiKey: trimmedKey };
  } else {
    const trimmedUser = username.value.trim();
    if (trimmedUser === '') {
      errorMessage.value = 'Enter a username to connect.';
      return;
    }
    candidateAuth = {
      mode: 'token',
      username: trimmedUser,
      password: password.value,
    };
  }

  const myGeneration = ++generation;
  abortActiveRequests();
  const controller = createRequestController();
  const { signal } = controller;

  serverUrlInput.value = validation.serverUrl;
  connecting.value = true;

  try {
    const candidateClient = connection.createClient({
      serverUrl: validation.serverUrl,
      auth: candidateAuth,
    });
    const server = await candidateClient.ping({ signal });
    if (isStale(myGeneration, signal)) {
      return;
    }
    const user = await candidateClient.getUser(undefined, { signal });
    if (isStale(myGeneration, signal)) {
      return;
    }
    const tokenInfo =
      candidateAuth.mode === 'apiKey'
        ? await candidateClient.tokenInfo({ signal })
        : null;
    if (isStale(myGeneration, signal)) {
      return;
    }

    connection.connect({
      serverUrl: validation.serverUrl,
      auth: candidateAuth,
    });

    emit('connected', {
      server,
      user,
      tokenInfo,
    });
  } catch (err) {
    if (isStale(myGeneration, signal) || isAbortError(err, signal)) {
      return;
    }
    errorMessage.value = formatAuthError(err, validation.serverUrl);
  } finally {
    activeControllers.delete(controller);
    if (!isUnmounted && myGeneration === generation) {
      connecting.value = false;
    }
  }
}

function handleDisconnect(): void {
  connection.disconnect();
  emit('disconnected');
}
</script>

<template>
  <section class="din-bay" aria-label="Connection and Authentication">
    <div class="din-bay-header">
      <div style="display: flex; align-items: center; gap: 0.5rem">
        <span class="vfd-label">Connection Bay</span>
        <span
          class="din-badge"
          :class="
            connection.isConnected.value
              ? 'din-badge--green'
              : 'din-badge--muted'
          "
        >
          {{ connection.isConnected.value ? 'CONNECTED' : 'DISCONNECTED' }}
        </span>
      </div>

      <div
        v-if="!connection.isConnected.value"
        class="din-segmented"
        role="group"
        aria-label="Authentication mode"
      >
        <button
          type="button"
          class="din-key din-key--sm"
          :class="{ 'din-key--active': authMode === 'apiKey' }"
          :aria-pressed="authMode === 'apiKey'"
          :disabled="busy"
          @click="selectAuthMode('apiKey')"
        >
          API Key
        </button>
        <button
          type="button"
          class="din-key din-key--sm"
          :class="{ 'din-key--active': authMode === 'token' }"
          :aria-pressed="authMode === 'token'"
          :disabled="busy"
          @click="selectAuthMode('token')"
        >
          Salted MD5
        </button>
      </div>
    </div>

    <div v-if="!connection.isConnected.value">
      <form class="din-bay-grid" novalidate @submit.prevent="handleConnect">
        <div class="din-field">
          <label for="auth-server-url">Server URL</label>
          <input
            id="auth-server-url"
            v-model="serverUrlInput"
            type="text"
            inputmode="url"
            class="din-input"
            placeholder="http://localhost:4533"
            autocomplete="url"
            :disabled="busy"
          />
        </div>

        <div v-if="authMode === 'apiKey'" class="din-field">
          <label for="auth-api-key">API Key</label>
          <input
            id="auth-api-key"
            v-model="apiKey"
            type="password"
            class="din-input"
            placeholder="Paste OpenSubsonic API key"
            autocomplete="off"
            :disabled="busy"
          />
        </div>

        <div v-if="authMode === 'token'" class="din-field">
          <label for="auth-username">Username</label>
          <input
            id="auth-username"
            v-model="username"
            type="text"
            class="din-input"
            placeholder="Username"
            autocomplete="username"
            :disabled="busy"
          />
        </div>

        <div v-if="authMode === 'token'" class="din-field">
          <label for="auth-password">Password</label>
          <input
            id="auth-password"
            v-model="password"
            type="password"
            class="din-input"
            placeholder="Password"
            autocomplete="current-password"
            :disabled="busy"
          />
        </div>

        <div
          class="din-field"
          style="flex-direction: row; gap: 0.5rem; align-items: center"
        >
          <button
            type="button"
            class="din-key"
            :disabled="busy"
            @click="handleProbe"
          >
            {{ probing ? 'Probing...' : 'Probe Server' }}
          </button>
          <button
            type="submit"
            class="din-key din-key--accent"
            :disabled="busy"
          >
            {{ connecting ? 'Connecting...' : 'Connect' }}
          </button>
        </div>
      </form>

      <p class="din-hint">
        Credentials are verified via OpenSubsonic before saving to session
        storage.
      </p>

      <div
        v-if="probedResult !== null"
        class="din-alert din-alert--ok"
        role="status"
      >
        <span>Probed {{ probedResult.serverUrl }} — Extensions: </span>
        <span v-if="probedResult.extensions.length > 0">
          <span
            v-for="ext in probedResult.extensions"
            :key="ext.name"
            class="din-badge din-badge--green"
            style="margin-right: 0.35rem"
          >
            {{ ext.versions.length > 0 ? `${ext.name} v${ext.versions.join(',')}` : ext.name }}
          </span>
        </span>
        <span v-else class="din-badge din-badge--muted">NONE</span>
      </div>
    </div>

    <div v-else class="din-bay-grid">
      <div class="din-field">
        <span>Server URL</span>
        <div class="vfd-value vfd-value--amber">
          {{ connection.serverUrl.value }}
        </div>
      </div>
      <div class="din-field">
        <span>Auth Mode</span>
        <div class="vfd-value vfd-value--green">
          {{ connectedAuthSummary }}
        </div>
      </div>
      <div
        class="din-field"
        style="
          flex-direction: row;
          justify-content: flex-end;
          align-items: center;
        "
      >
        <button
          type="button"
          class="din-key din-key--danger"
          @click="handleDisconnect"
        >
          Disconnect
        </button>
      </div>
    </div>

    <div v-if="errorMessage !== null" class="din-alert din-alert--error" role="alert">
      {{ errorMessage }}
    </div>
  </section>
</template>
