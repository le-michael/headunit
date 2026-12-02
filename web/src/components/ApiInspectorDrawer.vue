<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import {
  ENDPOINT_PRESET_GROUPS,
  buildCurlCommand,
  findEndpointPreset,
  formatResponseBody,
  getPresetsByGroup,
  type ProbeFormatOption,
} from '../api/endpointCatalog';
import type { TelemetryEntry } from '../api/telemetry';
import type { ProbeHttpMethod } from '../api/types';
import type { RawProbeResult } from '../api/client';
import { useConnection, type ConnectionStore } from '../state/connection';
import { formatApiError, isAbortError } from '../utils/format';

type InspectorTab = 'log' | 'prober';

interface EditableParamRow {
  rowId: number;
  key: string;
  value: string;
  placeholder?: string;
}

interface Props {
  connection?: ConnectionStore;
}

const props = defineProps<Props>();
const connectionStore = props.connection ?? useConnection();

const INSPECTOR_TABS: ReadonlyArray<{ id: InspectorTab; label: string }> = [
  { id: 'log', label: 'Traffic Log' },
  { id: 'prober', label: 'Endpoint Prober' },
];

const activeTab = ref<InspectorTab>('log');
const tabRefs = ref<Record<InspectorTab, HTMLButtonElement | null>>({
  log: null,
  prober: null,
});

function setTabRef(tab: InspectorTab, el: unknown): void {
  tabRefs.value[tab] = el instanceof HTMLButtonElement ? el : null;
}

async function onTabKeydown(event: KeyboardEvent, index: number): Promise<void> {
  let nextIndex: number | null = null;
  switch (event.key) {
    case 'ArrowRight':
      nextIndex = (index + 1) % INSPECTOR_TABS.length;
      break;
    case 'ArrowLeft':
      nextIndex = (index - 1 + INSPECTOR_TABS.length) % INSPECTOR_TABS.length;
      break;
    case 'Home':
      nextIndex = 0;
      break;
    case 'End':
      nextIndex = INSPECTOR_TABS.length - 1;
      break;
    default:
      return;
  }

  event.preventDefault();
  const nextTab = INSPECTOR_TABS[nextIndex].id;
  activeTab.value = nextTab;
  await nextTick();
  tabRefs.value[nextTab]?.focus();
}

// ---------------------------------------------------------------------------
// Traffic Log State
// ---------------------------------------------------------------------------

const entries = ref<TelemetryEntry[]>([]);
const selectedEntryId = ref<number | null>(null);
const copyStatus = ref<string | null>(null);
const lastCopiedCurl = ref<string | null>(null);
const showCurlFallback = ref<boolean>(false);

let copyGeneration = 0;

function resetCopyState(): void {
  copyGeneration += 1;
  copyStatus.value = null;
  lastCopiedCurl.value = null;
  showCurlFallback.value = false;
}

function syncEntries(): void {
  const reversed = [...connectionStore.telemetry.getEntries()].reverse();
  entries.value = reversed;

  if (reversed.length === 0) {
    if (selectedEntryId.value !== null) {
      selectedEntryId.value = null;
      resetCopyState();
    }
    return;
  }

  const stillExists =
    selectedEntryId.value !== null &&
    reversed.some((entry) => entry.id === selectedEntryId.value);
  if (!stillExists) {
    selectedEntryId.value = reversed[0].id;
    resetCopyState();
  }
}

syncEntries();
const unsubscribeTelemetry = connectionStore.telemetry.subscribe(syncEntries);

const selectedEntry = computed<TelemetryEntry | null>(() => {
  if (selectedEntryId.value === null) {
    return null;
  }
  return (
    entries.value.find((entry) => entry.id === selectedEntryId.value) ?? null
  );
});

const callCountLabel = computed<string>(() => {
  const count = entries.value.length;
  return `${count} ${count === 1 ? 'call' : 'calls'}`;
});

const formattedLogBody = computed<string>(() => {
  const entry = selectedEntry.value;
  if (entry === null) {
    return '';
  }
  return formatResponseBody(
    entry.responseContentType,
    entry.responseBody,
    entry.responseByteLength,
    entry.method,
  );
});

function selectEntry(id: number): void {
  if (selectedEntryId.value !== id) {
    selectedEntryId.value = id;
    resetCopyState();
  }
}

function clearLog(): void {
  connectionStore.telemetry.clear();
  selectedEntryId.value = null;
  resetCopyState();
}

function formatEntryTimestamp(iso: string): string {
  const tIndex = iso.indexOf('T');
  if (tIndex !== -1 && iso.length >= tIndex + 9) {
    return iso.slice(tIndex + 1, tIndex + 13).replace('Z', '');
  }
  return iso;
}

function statusBadgeClass(httpStatus: number | null): string {
  if (httpStatus === null) {
    return 'din-badge--red';
  }
  if (httpStatus >= 200 && httpStatus < 300) {
    return 'din-badge--green';
  }
  if (httpStatus >= 400) {
    return 'din-badge--red';
  }
  return 'din-badge--amber';
}

async function copyCurl(entry: TelemetryEntry): Promise<void> {
  const requestCopyGeneration = ++copyGeneration;
  const cmd = buildCurlCommand({
    method: entry.method,
    url: entry.url,
    requestHeaders: entry.requestHeaders,
    requestBody: entry.requestBody,
  });

  const clipboard =
    typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  if (clipboard && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(cmd);
      if (
        isUnmounted ||
        requestCopyGeneration !== copyGeneration ||
        selectedEntryId.value !== entry.id
      ) {
        return;
      }
      lastCopiedCurl.value = cmd;
      showCurlFallback.value = false;
      copyStatus.value = 'Copied redacted curl command.';
      return;
    } catch {
      // Fall through to inline redacted curl block when clipboard rejects.
    }
  }

  if (
    isUnmounted ||
    requestCopyGeneration !== copyGeneration ||
    selectedEntryId.value !== entry.id
  ) {
    return;
  }
  lastCopiedCurl.value = cmd;
  showCurlFallback.value = true;
  copyStatus.value = 'Clipboard unavailable — copy redacted curl below.';
}

// ---------------------------------------------------------------------------
// Endpoint Prober State & Execution
// ---------------------------------------------------------------------------

let nextParamRowId = 1;
const selectedPresetId = ref<string>('ping');
const probeEndpoint = ref<string>('ping');
const probeMethod = ref<ProbeHttpMethod>('GET');
const probeFormat = ref<ProbeFormatOption>('json');
const probeUseViewSuffix = ref<boolean>(false);
const probeIncludeAuth = ref<boolean>(true);
const probeRangeHeader = ref<string>('');
const probeParams = ref<EditableParamRow[]>([]);

const isProbing = ref<boolean>(false);
const probeResult = ref<RawProbeResult | null>(null);
const probeError = ref<string | null>(null);

const activePresetDescription = computed<string>(() => {
  return findEndpointPreset(selectedPresetId.value)?.description ?? '';
});

const formattedProbeBody = computed<string>(() => {
  const res = probeResult.value;
  if (res === null) {
    return '';
  }
  return formatResponseBody(
    res.contentType,
    res.bodyText,
    res.bodyByteLength,
    res.method,
  );
});

function applyPresetById(presetId: string): void {
  const preset = findEndpointPreset(presetId);
  if (!preset) {
    return;
  }
  probeEndpoint.value = preset.endpoint;
  probeMethod.value = preset.method;
  probeFormat.value = preset.format;
  probeUseViewSuffix.value = preset.useViewSuffix;
  probeIncludeAuth.value = preset.includeAuth;
  probeRangeHeader.value = preset.rangeHeader ?? '';
  probeParams.value = preset.params.map((item) => ({
    rowId: nextParamRowId++,
    key: item.key,
    value: item.value,
    placeholder: item.placeholder,
  }));
  probeError.value = null;
}

applyPresetById(selectedPresetId.value);

watch(selectedPresetId, (nextId) => {
  applyPresetById(nextId);
});

function addParamRow(): void {
  probeParams.value.push({
    rowId: nextParamRowId++,
    key: '',
    value: '',
  });
}

function removeParamRow(rowId: number): void {
  probeParams.value = probeParams.value.filter((row) => row.rowId !== rowId);
}

let probeGeneration = 0;
let isUnmounted = false;
const activeControllers = new Set<AbortController>();

function abortActiveProbes(): void {
  for (const controller of activeControllers) {
    controller.abort();
  }
  activeControllers.clear();
}

function cancelProbe(): void {
  probeGeneration += 1;
  abortActiveProbes();
  isProbing.value = false;
}

async function submitProbe(): Promise<void> {
  const trimmedEndpoint = probeEndpoint.value.trim();
  if (trimmedEndpoint === '') {
    probeResult.value = null;
    probeError.value = 'Enter an endpoint path before sending a probe.';
    return;
  }

  const params: Record<string, string> = {};
  for (const row of probeParams.value) {
    const trimmedKey = row.key.trim();
    if (trimmedKey !== '') {
      params[trimmedKey] = row.value;
    }
  }

  const headers: Record<string, string> = {};
  const trimmedRange = probeRangeHeader.value.trim();
  if (trimmedRange !== '') {
    headers.Range = trimmedRange;
  }

  const requestGeneration = ++probeGeneration;
  abortActiveProbes();

  const controller = new AbortController();
  activeControllers.add(controller);
  const { signal } = controller;

  isProbing.value = true;
  probeError.value = null;

  try {
    const result = await connectionStore.client.value.probeRaw({
      endpoint: trimmedEndpoint,
      method: probeMethod.value,
      params,
      headers,
      format: probeFormat.value,
      useViewSuffix: probeUseViewSuffix.value,
      includeAuth: probeIncludeAuth.value,
      signal,
    });

    if (
      isUnmounted ||
      requestGeneration !== probeGeneration ||
      signal.aborted
    ) {
      return;
    }
    probeResult.value = result;
  } catch (err) {
    if (
      isUnmounted ||
      requestGeneration !== probeGeneration ||
      isAbortError(err, signal)
    ) {
      return;
    }
    probeError.value = formatApiError(err);
    probeResult.value = null;
  } finally {
    activeControllers.delete(controller);
    if (!isUnmounted && requestGeneration === probeGeneration) {
      isProbing.value = false;
    }
  }
}

const unsubscribeDisconnect = connectionStore.onDisconnect(() => {
  probeGeneration += 1;
  abortActiveProbes();
  isProbing.value = false;
  probeResult.value = null;
  probeError.value = null;
});

onUnmounted(() => {
  isUnmounted = true;
  unsubscribeTelemetry();
  unsubscribeDisconnect();
  copyGeneration += 1;
  probeGeneration += 1;
  abortActiveProbes();
});
</script>

<template>
  <div class="inspector-shell">
    <div class="inspector-header">
      <div class="vfd-actions">
        <span class="vfd-label">API Inspector</span>
        <span class="din-badge din-badge--amber">{{ callCountLabel }}</span>
      </div>

      <div class="din-mode-group" role="tablist" aria-label="Inspector sections">
        <button
          v-for="(tab, index) in INSPECTOR_TABS"
          :key="tab.id"
          :id="'inspector-tab-' + tab.id"
          :ref="(el) => setTabRef(tab.id, el)"
          type="button"
          role="tab"
          class="din-key din-key--sm"
          :class="{ 'din-key--active': activeTab === tab.id }"
          :aria-selected="activeTab === tab.id"
          :aria-controls="'inspector-panel-' + tab.id"
          :tabindex="activeTab === tab.id ? 0 : -1"
          @click="activeTab = tab.id"
          @keydown="onTabKeydown($event, index)"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>

    <div
      v-if="activeTab === 'log'"
      id="inspector-panel-log"
      role="tabpanel"
      aria-labelledby="inspector-tab-log"
    >
      <div class="lib-toolbar">
        <span class="din-hint inspector-hint">
          Live redacted HTTP &amp; OpenSubsonic telemetry (newest first).
        </span>
        <button
          type="button"
          class="din-key din-key--sm din-key--danger"
          :disabled="entries.length === 0"
          @click="clearLog"
        >
          Clear Log
        </button>
      </div>

      <div v-if="entries.length === 0" class="lcd-placeholder">
        <span class="din-hint">No API traffic recorded yet.</span>
      </div>

      <div v-else class="inspector-split">
        <ul class="inspector-log-list" aria-label="Recorded API calls">
          <li v-for="entry in entries" :key="entry.id">
            <button
              type="button"
              class="inspector-log-item"
              :class="{
                'inspector-log-item--active': entry.id === selectedEntry?.id,
              }"
              :aria-pressed="entry.id === selectedEntry?.id"
              @click="selectEntry(entry.id)"
            >
              <span class="din-badge din-badge--muted">{{ entry.method }}</span>
              <span class="din-badge" :class="statusBadgeClass(entry.httpStatus)">
                {{ entry.httpStatus !== null ? entry.httpStatus : 'NET ERR' }}
              </span>
              <span>{{ entry.endpoint }}</span>
              <span>{{ entry.latencyMs }}ms</span>
              <span>{{ formatEntryTimestamp(entry.timestamp) }}</span>
            </button>
          </li>
        </ul>

        <div v-if="selectedEntry !== null" class="inspector-detail">
          <div class="inspector-meta-bar">
            <span class="din-badge din-badge--muted">
              {{ selectedEntry.method }}
            </span>
            <span
              class="din-badge"
              :class="statusBadgeClass(selectedEntry.httpStatus)"
            >
              {{
                selectedEntry.httpStatus !== null
                  ? `HTTP ${selectedEntry.httpStatus} ${selectedEntry.httpStatusText}`.trim()
                  : 'NET ERR'
              }}
            </span>
            <span class="din-badge din-badge--amber">
              {{ selectedEntry.latencyMs }} ms
            </span>
            <span
              v-if="selectedEntry.subsonicStatus !== null"
              class="din-badge"
              :class="
                selectedEntry.subsonicStatus === 'ok'
                  ? 'din-badge--green'
                  : 'din-badge--red'
              "
            >
              Subsonic: {{ selectedEntry.subsonicStatus }}
            </span>
            <span class="din-hint inspector-hint">
              {{ formatEntryTimestamp(selectedEntry.timestamp) }}
            </span>
            <button
              type="button"
              class="din-key din-key--sm"
              @click="copyCurl(selectedEntry)"
            >
              Copy curl
            </button>
          </div>

          <div
            v-if="copyStatus !== null"
            class="din-alert din-alert--ok inspector-alert--compact"
            role="status"
          >
            {{ copyStatus }}
          </div>

          <pre
            v-if="showCurlFallback && lastCopiedCurl !== null"
            class="inspector-code inspector-code--compact"
            data-testid="curl-fallback"
          >{{ lastCopiedCurl }}</pre>

          <div class="inspector-headers">
            <strong>URL:</strong> {{ selectedEntry.url }}
          </div>

          <div
            v-if="
              selectedEntry.requestBody !== null &&
              selectedEntry.requestBody !== ''
            "
            class="inspector-headers"
          >
            <strong>Request Body:</strong> {{ selectedEntry.requestBody }}
          </div>

          <div
            v-if="selectedEntry.networkError !== null"
            class="din-alert din-alert--error inspector-alert"
            role="alert"
          >
            Network error: {{ selectedEntry.networkError }}
          </div>

          <div
            v-if="selectedEntry.subsonicError !== null"
            class="din-alert din-alert--error inspector-alert"
            role="alert"
          >
            Subsonic error {{ selectedEntry.subsonicError.code }}:
            {{ selectedEntry.subsonicError.message }}
          </div>

          <div class="inspector-headers">
            <strong>Response Headers:</strong>
            <span v-if="Object.keys(selectedEntry.responseHeaders).length === 0">
              (none)
            </span>
            <div
              v-for="[headerKey, headerValue] in Object.entries(
                selectedEntry.responseHeaders,
              )"
              :key="headerKey"
            >
              {{ headerKey }}: {{ headerValue }}
            </div>
          </div>

          <pre class="inspector-code">{{ formattedLogBody }}</pre>
        </div>
      </div>
    </div>

    <div
      v-else
      id="inspector-panel-prober"
      role="tabpanel"
      aria-labelledby="inspector-tab-prober"
    >
      <form class="inspector-prober-form" @submit.prevent="submitProbe">
        <div class="inspector-prober-grid">
          <div class="din-field">
            <label for="prober-preset">Preset</label>
            <select
              id="prober-preset"
              v-model="selectedPresetId"
              class="lib-select"
            >
              <optgroup
                v-for="group in ENDPOINT_PRESET_GROUPS"
                :key="group.group"
                :label="group.label"
              >
                <option
                  v-for="preset in getPresetsByGroup(group.group)"
                  :key="preset.id"
                  :value="preset.id"
                >
                  {{ preset.label }}
                </option>
              </optgroup>
            </select>
          </div>

          <div class="din-field">
            <label for="prober-endpoint">Endpoint</label>
            <input
              id="prober-endpoint"
              v-model="probeEndpoint"
              type="text"
              class="din-input"
              placeholder="ping"
            />
          </div>
        </div>

        <p v-if="activePresetDescription !== ''" class="din-hint inspector-hint">
          {{ activePresetDescription }}
        </p>

        <div class="inspector-prober-grid">
          <div class="din-field">
            <label for="prober-method">Method</label>
            <select id="prober-method" v-model="probeMethod" class="lib-select">
              <option value="GET">GET</option>
              <option value="POST">POST</option>
              <option value="HEAD">HEAD</option>
            </select>
          </div>

          <div class="din-field">
            <label for="prober-format">Format</label>
            <select id="prober-format" v-model="probeFormat" class="lib-select">
              <option value="json">json (f=json)</option>
              <option value="xml">xml (f=xml)</option>
              <option value="none">none (omit f=)</option>
            </select>
          </div>

          <div class="din-field">
            <label for="prober-range">Range Header (optional)</label>
            <input
              id="prober-range"
              v-model="probeRangeHeader"
              type="text"
              class="din-input"
              placeholder="bytes=0-63"
            />
          </div>

          <div class="vfd-actions inspector-toggles">
            <label class="din-hint inspector-checkbox">
              <input
                id="prober-view-suffix"
                v-model="probeUseViewSuffix"
                type="checkbox"
              />
              <span>.view suffix</span>
            </label>
            <label class="din-hint inspector-checkbox">
              <input
                id="prober-include-auth"
                v-model="probeIncludeAuth"
                type="checkbox"
              />
              <span>Include Auth</span>
            </label>
          </div>
        </div>

        <div class="inspector-params-list">
          <div class="vfd-actions inspector-params-header">
            <span class="vfd-label">Parameters</span>
            <button
              type="button"
              class="din-key din-key--sm"
              @click="addParamRow"
            >
              Add Param
            </button>
          </div>

          <div
            v-if="probeParams.length === 0"
            class="din-hint inspector-hint"
          >
            No query/form parameters configured.
          </div>

          <div
            v-for="(row, index) in probeParams"
            :key="row.rowId"
            class="inspector-param-row"
          >
            <input
              v-model="row.key"
              type="text"
              class="din-input"
              :aria-label="`Parameter ${index + 1} key`"
              placeholder="key"
            />
            <input
              v-model="row.value"
              type="text"
              class="din-input"
              :aria-label="`Parameter ${index + 1} value`"
              :placeholder="row.placeholder ?? 'value'"
            />
            <button
              type="button"
              class="din-key din-key--sm din-key--danger"
              :aria-label="`Remove parameter ${index + 1}`"
              @click="removeParamRow(row.rowId)"
            >
              Remove
            </button>
          </div>
        </div>

        <div class="vfd-actions">
          <button
            type="submit"
            class="din-key din-key--sm din-key--accent"
            :disabled="isProbing"
          >
            {{ isProbing ? 'Probing...' : 'Send Probe' }}
          </button>
          <button
            v-if="isProbing"
            type="button"
            class="din-key din-key--sm din-key--danger"
            @click="cancelProbe"
          >
            Cancel
          </button>
        </div>
      </form>

      <div
        v-if="probeError !== null"
        class="din-alert din-alert--error inspector-probe-alert"
        role="alert"
      >
        {{ probeError }}
      </div>

      <div v-if="probeResult !== null" class="inspector-detail">
        <div class="inspector-meta-bar">
          <span class="din-badge din-badge--muted">
            {{ probeResult.method }}
          </span>
          <span
            class="din-badge"
            :class="statusBadgeClass(probeResult.httpStatus)"
          >
            {{
              `HTTP ${probeResult.httpStatus} ${probeResult.httpStatusText}`.trim()
            }}
          </span>
          <span class="din-badge din-badge--amber">
            {{ probeResult.latencyMs }} ms
          </span>
          <span
            v-if="probeResult.subsonicStatus !== null"
            class="din-badge"
            :class="
              probeResult.subsonicStatus === 'ok'
                ? 'din-badge--green'
                : 'din-badge--red'
            "
          >
            Subsonic: {{ probeResult.subsonicStatus }}
          </span>
        </div>

        <div class="inspector-headers">
          <strong>URL:</strong> {{ probeResult.url }}
        </div>

        <div
          v-if="probeResult.subsonicError !== null"
          class="din-alert din-alert--error inspector-alert"
          role="alert"
        >
          Subsonic error {{ probeResult.subsonicError.code }}:
          {{ probeResult.subsonicError.message }}
        </div>

        <div class="inspector-headers">
          <strong>Response Headers:</strong>
          <span v-if="Object.keys(probeResult.headers).length === 0">
            (none)
          </span>
          <div
            v-for="[headerKey, headerValue] in Object.entries(
              probeResult.headers,
            )"
            :key="headerKey"
          >
            {{ headerKey }}: {{ headerValue }}
          </div>
        </div>

        <pre class="inspector-code">{{ formattedProbeBody }}</pre>
      </div>
    </div>
  </div>
</template>
