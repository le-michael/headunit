<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { useConnection, type ConnectionStore } from '../state/connection';
import { usePlayer, type PlayerStore } from '../state/player';
import { createAudioAnalyserBridge } from '../visualizers/audioAnalyser';
import { createVisualizerRegistry } from '../visualizers/registry';
import type {
  AudioAnalyserBridge,
  VisualizerFrame,
  VisualizerPlugin,
  VisualizerRegistry,
} from '../visualizers/types';

interface Props {
  connection?: ConnectionStore;
  player?: PlayerStore;
  audioElement?: HTMLAudioElement | null;
  registry?: VisualizerRegistry;
  analyserBridge?: AudioAnalyserBridge;
}

const MIN_CANVAS_WIDTH = 240;
const MAX_CANVAS_WIDTH = 1280;
const DEFAULT_CANVAS_WIDTH = 640;
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function readReducedMotionPreference(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return Boolean(window.matchMedia(REDUCED_MOTION_QUERY).matches);
}

const props = defineProps<Props>();

const connection = props.connection ?? useConnection();
const player = props.player ?? usePlayer();
const bridge = props.analyserBridge ?? createAudioAnalyserBridge();

let defaultRegistry: VisualizerRegistry | null = null;
function getDefaultRegistry(): VisualizerRegistry {
  if (defaultRegistry === null) {
    defaultRegistry = createVisualizerRegistry();
  }
  return defaultRegistry;
}

const activeRegistry = computed<VisualizerRegistry>(
  () => props.registry ?? getDefaultRegistry(),
);

const plugins = shallowRef<readonly VisualizerPlugin[]>([]);
const activePluginId = ref<string | null>(null);
const collapsed = ref<boolean>(false);
const reducedMotion = ref<boolean>(readReducedMotionPreference());
const canvasEl = ref<HTMLCanvasElement | null>(null);

const activePlugin = computed<VisualizerPlugin | null>(() => {
  if (activePluginId.value === null) {
    return null;
  }
  return (
    plugins.value.find((plugin) => plugin.id === activePluginId.value) ?? null
  );
});

const statusBadge = computed<{ label: string; badgeClass: string }>(() => {
  if (reducedMotion.value) {
    return { label: 'REDUCED MOTION', badgeClass: 'din-badge--amber' };
  }
  if (connection.isConnected.value && player.isPlaying.value) {
    return { label: 'LIVE', badgeClass: 'din-badge--green' };
  }
  return { label: 'IDLE', badgeClass: 'din-badge--muted' };
});

const canvasAriaLabel = computed<string>(() => {
  if (!activePlugin.value) {
    return 'Audio visualizer';
  }
  return `Audio visualizer: ${activePlugin.value.name} (${statusBadge.value.label})`;
});

let isMounted = false;
let rafId: number | null = null;
let attachedElement: HTMLAudioElement | null = null;
let motionMediaQuery: MediaQueryList | null = null;
let unsubscribeRegistry: (() => void) | null = null;
let disconnectHandled = false;

function clampCanvasWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) {
    return DEFAULT_CANVAS_WIDTH;
  }
  return Math.min(
    MAX_CANVAS_WIDTH,
    Math.max(MIN_CANVAS_WIDTH, Math.round(width)),
  );
}

function resetPluginSafely(plugin: VisualizerPlugin | null | undefined): void {
  if (!plugin?.reset) {
    return;
  }
  try {
    plugin.reset();
  } catch {
    // Ignore faulty plugin reset errors so transport controls stay resilient.
  }
}

function shouldAnimate(): boolean {
  return (
    isMounted &&
    !collapsed.value &&
    !reducedMotion.value &&
    connection.isConnected.value &&
    activePlugin.value !== null
  );
}

function stopLoop(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function renderSingleFrame(timestampMs: number): void {
  const plugin = activePlugin.value;
  const canvas = canvasEl.value;
  if (!plugin || !canvas) {
    return;
  }

  if (canvas.clientWidth > 0) {
    const targetWidth = clampCanvasWidth(canvas.clientWidth);
    if (canvas.width !== targetWidth) {
      canvas.width = targetWidth;
    }
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  const playing =
    connection.isConnected.value && player.isPlaying.value && !reducedMotion.value;
  const snapshot = bridge.sample(playing);
  const frame: VisualizerFrame = {
    width: canvas.width,
    height: canvas.height,
    frequencyData: snapshot.frequencyData,
    timeDomainData: snapshot.timeDomainData,
    isPlaying: playing,
    timestampMs,
  };

  try {
    plugin.render(ctx, frame);
  } catch {
    // Isolate faulty custom plugins so playback and UI never crash.
  }
}

function onAnimationFrame(timestampMs: number): void {
  rafId = null;
  if (!shouldAnimate()) {
    return;
  }
  renderSingleFrame(timestampMs);
  if (shouldAnimate() && rafId === null) {
    rafId = requestAnimationFrame(onAnimationFrame);
  }
}

function startLoop(): void {
  if (rafId !== null || !shouldAnimate()) {
    return;
  }
  rafId = requestAnimationFrame(onAnimationFrame);
}

function syncAnimationLoop(): void {
  if (shouldAnimate()) {
    startLoop();
    return;
  }
  stopLoop();
  if (isMounted && !collapsed.value) {
    renderSingleFrame(0);
  }
}

function ensureAudioBridgeAttached(): void {
  const audio = props.audioElement ?? null;
  if (!audio || collapsed.value || reducedMotion.value) {
    return;
  }
  if (!bridge.isAttached() || attachedElement !== audio) {
    if (bridge.attach(audio)) {
      attachedElement = audio;
    }
  }
}

function detachAudioBridge(): void {
  bridge.detach();
  attachedElement = null;
}

function syncFromRegistry(registry: VisualizerRegistry): void {
  const previousPlugin = activePlugin.value;
  const nextList = registry.list();
  const nextMatch =
    activePluginId.value !== null
      ? nextList.find((plugin) => plugin.id === activePluginId.value)
      : undefined;

  if (!nextMatch) {
    resetPluginSafely(previousPlugin);
    activePluginId.value = nextList[0]?.id ?? null;
  } else if (previousPlugin !== null && nextMatch !== previousPlugin) {
    resetPluginSafely(previousPlugin);
  }

  plugins.value = nextList;

  if (!isMounted) {
    return;
  }

  if (activePlugin.value === null) {
    stopLoop();
    return;
  }

  if (canvasEl.value !== null) {
    syncAnimationLoop();
  } else if (!collapsed.value) {
    void nextTick(() => {
      if (isMounted && !collapsed.value) {
        syncAnimationLoop();
      }
    });
  }
}

function bindRegistry(registry: VisualizerRegistry): void {
  if (unsubscribeRegistry !== null) {
    unsubscribeRegistry();
    unsubscribeRegistry = null;
  }
  syncFromRegistry(registry);
  unsubscribeRegistry = registry.subscribe(() => {
    syncFromRegistry(registry);
  });
}

function activatePluginById(nextId: string | null): void {
  if (nextId === activePluginId.value) {
    return;
  }
  const previousPlugin = activePlugin.value;
  resetPluginSafely(previousPlugin);
  activePluginId.value = nextId;

  if (player.isPlaying.value && !collapsed.value) {
    ensureAudioBridgeAttached();
    bridge.resume();
  }

  if (isMounted && !collapsed.value) {
    if (shouldAnimate()) {
      startLoop();
    } else if (canvasEl.value !== null) {
      renderSingleFrame(0);
    } else {
      void nextTick(() => {
        if (isMounted && !collapsed.value && !shouldAnimate()) {
          renderSingleFrame(0);
        }
      });
    }
  }
}

function onSelectChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  const nextId = target.value;
  if (nextId === '') {
    return;
  }
  activatePluginById(nextId);
}

function cycleVisualizer(): void {
  if (player.isPlaying.value && !collapsed.value) {
    ensureAudioBridgeAttached();
    bridge.resume();
  }
  const nextId = activeRegistry.value.getNextId(activePluginId.value);
  if (nextId !== null && nextId !== activePluginId.value) {
    activatePluginById(nextId);
  }
}

async function toggleCollapse(): Promise<void> {
  const nextCollapsed = !collapsed.value;
  collapsed.value = nextCollapsed;
  if (nextCollapsed) {
    stopLoop();
    return;
  }

  await nextTick();
  if (!isMounted || collapsed.value) {
    return;
  }
  if (player.isPlaying.value) {
    ensureAudioBridgeAttached();
    bridge.resume();
  }
  syncAnimationLoop();
}

function handleReducedMotionChange(event?: MediaQueryListEvent): void {
  const nextReduced =
    typeof event?.matches === 'boolean'
      ? event.matches
      : Boolean(motionMediaQuery?.matches);
  if (reducedMotion.value === nextReduced) {
    return;
  }
  reducedMotion.value = nextReduced;
  if (nextReduced) {
    resetPluginSafely(activePlugin.value);
  } else if (
    connection.isConnected.value &&
    player.isPlaying.value &&
    !collapsed.value
  ) {
    ensureAudioBridgeAttached();
    bridge.resume();
  }
  syncAnimationLoop();
}

function setupReducedMotionWatcher(): void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    reducedMotion.value = false;
    return;
  }
  motionMediaQuery = window.matchMedia(REDUCED_MOTION_QUERY);
  reducedMotion.value = Boolean(motionMediaQuery.matches);
  if (typeof motionMediaQuery.addEventListener === 'function') {
    motionMediaQuery.addEventListener('change', handleReducedMotionChange);
  } else if (typeof motionMediaQuery.addListener === 'function') {
    motionMediaQuery.addListener(handleReducedMotionChange);
  }
}

function teardownReducedMotionWatcher(): void {
  if (!motionMediaQuery) {
    return;
  }
  if (typeof motionMediaQuery.removeEventListener === 'function') {
    motionMediaQuery.removeEventListener('change', handleReducedMotionChange);
  } else if (typeof motionMediaQuery.removeListener === 'function') {
    motionMediaQuery.removeListener(handleReducedMotionChange);
  }
  motionMediaQuery = null;
}

function handleDisconnect(): void {
  stopLoop();
  resetPluginSafely(activePlugin.value);
  detachAudioBridge();
  disconnectHandled = true;
  if (isMounted && !collapsed.value) {
    renderSingleFrame(0);
  }
}

const unsubscribeDisconnect = connection.onDisconnect(() => {
  handleDisconnect();
});

watch(
  activeRegistry,
  (nextRegistry) => {
    bindRegistry(nextRegistry);
  },
  { immediate: true },
);

watch(
  () => connection.isConnected.value,
  (connected) => {
    if (connected) {
      disconnectHandled = false;
      if (player.isPlaying.value && !collapsed.value) {
        ensureAudioBridgeAttached();
        bridge.resume();
      }
      syncAnimationLoop();
      return;
    }

    if (disconnectHandled) {
      disconnectHandled = false;
      return;
    }

    stopLoop();
    resetPluginSafely(activePlugin.value);
    detachAudioBridge();
    if (isMounted && !collapsed.value) {
      renderSingleFrame(0);
    }
  },
  { flush: 'post' },
);

watch(
  [() => player.isPlaying.value, () => props.audioElement ?? null],
  ([isPlaying, audio]) => {
    if (audio === null) {
      detachAudioBridge();
      return;
    }
    if (isPlaying && !collapsed.value) {
      ensureAudioBridgeAttached();
      bridge.resume();
    }
  },
  { flush: 'post' },
);

onMounted(() => {
  isMounted = true;
  setupReducedMotionWatcher();
  if (
    player.isPlaying.value &&
    (props.audioElement ?? null) !== null &&
    !collapsed.value
  ) {
    ensureAudioBridgeAttached();
    bridge.resume();
  }
  syncAnimationLoop();
});

onUnmounted(() => {
  isMounted = false;
  stopLoop();
  teardownReducedMotionWatcher();
  if (unsubscribeRegistry !== null) {
    unsubscribeRegistry();
    unsubscribeRegistry = null;
  }
  unsubscribeDisconnect();
  detachAudioBridge();
});
</script>

<template>
  <section class="vis-panel" aria-label="Audio visualizer">
    <div class="vis-toolbar">
      <div class="vis-title-group">
        <span class="vis-title">VISUALIZER</span>
        <span class="din-badge" :class="statusBadge.badgeClass">
          {{ statusBadge.label }}
        </span>
      </div>

      <div class="vis-controls">
        <select
          class="lib-select vis-select"
          aria-label="Visualizer mode"
          :disabled="plugins.length === 0"
          :value="activePluginId ?? ''"
          @change="onSelectChange"
        >
          <option
            v-for="plugin in plugins"
            :key="plugin.id"
            :value="plugin.id"
          >
            {{ plugin.name }}
          </option>
        </select>

        <button
          type="button"
          class="din-key din-key--sm"
          :aria-expanded="!collapsed"
          aria-controls="headunit-visualizer-stage"
          @click="toggleCollapse"
        >
          {{ collapsed ? 'Show' : 'Hide' }}
        </button>
      </div>
    </div>

    <div
      v-if="!collapsed"
      id="headunit-visualizer-stage"
      class="vis-stage"
    >
      <canvas
        v-if="activePlugin !== null"
        ref="canvasEl"
        class="vis-canvas"
        width="640"
        height="84"
        role="img"
        :aria-label="canvasAriaLabel"
        title="Click to switch visualizer"
        tabindex="0"
        @click="cycleVisualizer"
        @keydown.enter.prevent="cycleVisualizer"
        @keydown.space.prevent="cycleVisualizer"
      />
      <div v-else class="vis-empty">NO VISUALIZER PLUGINS REGISTERED</div>
    </div>
  </section>
</template>
