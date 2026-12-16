<script setup lang="ts">
import {
  computed,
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
import {
  createThreeVisualizerHost,
  renderTechnozenFallback2D,
} from '../visualizers/threeHost';
import {
  isThreeVisualizerPlugin,
  type AudioAnalyserBridge,
  type ThreeRendererFactory,
  type VisualizerFrame,
  type VisualizerPlugin,
  type VisualizerRegistry,
} from '../visualizers/types';

interface Props {
  connection?: ConnectionStore;
  player?: PlayerStore;
  audioElement?: HTMLAudioElement | null;
  registry?: VisualizerRegistry;
  analyserBridge?: AudioAnalyserBridge;
  threeRendererFactory?: ThreeRendererFactory;
}

const MIN_CANVAS_WIDTH = 240;
const MAX_CANVAS_WIDTH = 1280;
const DEFAULT_CANVAS_WIDTH = 640;
const MIN_CANVAS_HEIGHT = 80;
const MAX_CANVAS_HEIGHT = 320;
const DEFAULT_CANVAS_HEIGHT = 148;
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function readReducedMotionPreference(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return Boolean(window.matchMedia(REDUCED_MOTION_QUERY).matches);
}

function clampCanvasWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) {
    return DEFAULT_CANVAS_WIDTH;
  }
  return Math.min(
    MAX_CANVAS_WIDTH,
    Math.max(MIN_CANVAS_WIDTH, Math.round(width)),
  );
}

function clampCanvasHeight(height: number): number {
  if (!Number.isFinite(height) || height <= 0) {
    return DEFAULT_CANVAS_HEIGHT;
  }
  return Math.min(
    MAX_CANVAS_HEIGHT,
    Math.max(MIN_CANVAS_HEIGHT, Math.round(height)),
  );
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
const webglUnavailable = ref<boolean>(false);
const stageEl = ref<HTMLElement | null>(null);
const canvasEl = ref<HTMLCanvasElement | null>(null);

const activePlugin = computed<VisualizerPlugin | null>(() => {
  if (activePluginId.value === null) {
    return null;
  }
  return (
    plugins.value.find((plugin) => plugin.id === activePluginId.value) ?? null
  );
});

const renderSurfaceMode = computed<'3d' | '2d'>(() =>
  activePlugin.value !== null &&
  isThreeVisualizerPlugin(activePlugin.value) &&
  !webglUnavailable.value
    ? '3d'
    : '2d',
);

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
let stageWidth = DEFAULT_CANVAS_WIDTH;
let stageHeight = DEFAULT_CANVAS_HEIGHT;
let resizeObserver: ResizeObserver | null = null;
let observedCanvas: HTMLCanvasElement | null = null;

const threeHost = createThreeVisualizerHost({
  rendererFactory: props.threeRendererFactory,
  onContextLost: handleThreeContextLost,
  onContextRestored: handleThreeContextRestored,
});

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

function resetActiveVisualizer(): void {
  if (renderSurfaceMode.value === '3d') {
    threeHost.resetActiveScene();
  } else {
    resetPluginSafely(activePlugin.value);
  }
}

function shouldAnimate(): boolean {
  return (
    isMounted &&
    !collapsed.value &&
    !reducedMotion.value &&
    connection.isConnected.value &&
    activePlugin.value !== null &&
    !(renderSurfaceMode.value === '3d' && threeHost.isContextLost())
  );
}

function stopLoop(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function buildFrame(
  width: number,
  height: number,
  timestampMs: number,
): VisualizerFrame {
  const playing =
    connection.isConnected.value &&
    player.isPlaying.value &&
    !reducedMotion.value;
  const snapshot = bridge.sample(playing);
  return {
    width,
    height,
    frequencyData: snapshot.frequencyData,
    timeDomainData: snapshot.timeDomainData,
    isPlaying: playing,
    timestampMs,
  };
}

function renderSingleFrame(timestampMs: number): void {
  const plugin = activePlugin.value;
  const canvas = canvasEl.value;
  if (!plugin || !canvas) {
    return;
  }

  if (renderSurfaceMode.value === '3d') {
    if (!threeHost.isMounted() || threeHost.isContextLost()) {
      return;
    }
    const frame = buildFrame(stageWidth, stageHeight, timestampMs);
    threeHost.renderFrame(frame);
    return;
  }

  if (canvas.clientWidth > 0) {
    stageWidth = clampCanvasWidth(canvas.clientWidth);
  }
  if (canvas.clientHeight > 0) {
    stageHeight = clampCanvasHeight(canvas.clientHeight);
  }
  if (canvas.width !== stageWidth) {
    canvas.width = stageWidth;
  }
  if (canvas.height !== stageHeight) {
    canvas.height = stageHeight;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  const frame = buildFrame(canvas.width, canvas.height, timestampMs);
  if (isThreeVisualizerPlugin(plugin)) {
    renderTechnozenFallback2D(ctx, frame);
    return;
  }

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

function syncSurfaceAndPlayback(): void {
  if (!isMounted || collapsed.value) {
    stopLoop();
    return;
  }

  if (resizeObserver === null && stageEl.value !== null) {
    attachResizeObserver(stageEl.value);
  }

  const plugin = activePlugin.value;
  const canvas = canvasEl.value;
  if (!plugin || !canvas) {
    if (resizeObserver !== null && observedCanvas !== null) {
      resizeObserver.unobserve(observedCanvas);
      observedCanvas = null;
    }
    stopLoop();
    return;
  }

  if (resizeObserver !== null && observedCanvas !== canvas) {
    if (observedCanvas !== null) {
      resizeObserver.unobserve(observedCanvas);
    }
    resizeObserver.observe(canvas);
    observedCanvas = canvas;
  }

  if (player.isPlaying.value && connection.isConnected.value) {
    ensureAudioBridgeAttached();
    bridge.resume();
  }

  if (renderSurfaceMode.value === '3d' && isThreeVisualizerPlugin(plugin)) {
    if (!threeHost.isMounted()) {
      if (canvas.clientWidth > 0) {
        stageWidth = clampCanvasWidth(canvas.clientWidth);
      }
      if (canvas.clientHeight > 0) {
        stageHeight = clampCanvasHeight(canvas.clientHeight);
      }
      if (!threeHost.mount(canvas, stageWidth, stageHeight)) {
        webglUnavailable.value = true;
        stopLoop();
        return;
      }
    }
    threeHost.setPlugin(plugin);
  }

  syncAnimationLoop();
}

function handleThreeContextLost(): void {
  stopLoop();
}

function handleThreeContextRestored(): void {
  if (!isMounted || collapsed.value) {
    return;
  }
  syncAnimationLoop();
}

function applyStageResize(rawWidth: number, rawHeight: number): void {
  if (
    !Number.isFinite(rawWidth) ||
    !Number.isFinite(rawHeight) ||
    rawWidth <= 0 ||
    rawHeight <= 0
  ) {
    return;
  }

  const nextWidth = clampCanvasWidth(rawWidth);
  const nextHeight = clampCanvasHeight(rawHeight);
  if (nextWidth === stageWidth && nextHeight === stageHeight) {
    return;
  }

  stageWidth = nextWidth;
  stageHeight = nextHeight;

  if (renderSurfaceMode.value === '3d' && threeHost.isMounted()) {
    threeHost.resize(nextWidth, nextHeight);
  } else if (canvasEl.value !== null) {
    if (canvasEl.value.width !== nextWidth) {
      canvasEl.value.width = nextWidth;
    }
    if (canvasEl.value.height !== nextHeight) {
      canvasEl.value.height = nextHeight;
    }
  }

  if (
    isMounted &&
    !collapsed.value &&
    !shouldAnimate() &&
    !(renderSurfaceMode.value === '3d' && threeHost.isContextLost())
  ) {
    renderSingleFrame(0);
  }
}

function teardownResizeObserver(): void {
  if (resizeObserver !== null) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  observedCanvas = null;
}

function attachResizeObserver(stage: HTMLElement | null): void {
  teardownResizeObserver();
  if (stage === null || typeof ResizeObserver === 'undefined') {
    return;
  }
  resizeObserver = new ResizeObserver((entries) => {
    const entry = entries[entries.length - 1];
    const canvas = canvasEl.value;
    const rawWidth =
      canvas !== null && canvas.clientWidth > 0
        ? canvas.clientWidth
        : (entry?.contentRect?.width ?? 0);
    const rawHeight =
      canvas !== null && canvas.clientHeight > 0
        ? canvas.clientHeight
        : (entry?.contentRect?.height ?? 0);
    applyStageResize(rawWidth, rawHeight);
  });
  resizeObserver.observe(stage);
  if (canvasEl.value !== null) {
    resizeObserver.observe(canvasEl.value);
    observedCanvas = canvasEl.value;
  }
}

function syncFromRegistry(registry: VisualizerRegistry): void {
  const previousPlugin = activePlugin.value;
  const nextList = registry.list();
  const nextMatch =
    activePluginId.value !== null
      ? nextList.find((plugin) => plugin.id === activePluginId.value)
      : undefined;

  if (!nextMatch) {
    if (previousPlugin !== null && !isThreeVisualizerPlugin(previousPlugin)) {
      resetPluginSafely(previousPlugin);
    }
    activePluginId.value = nextList[0]?.id ?? null;
  } else if (
    previousPlugin !== null &&
    nextMatch !== previousPlugin &&
    !isThreeVisualizerPlugin(previousPlugin)
  ) {
    resetPluginSafely(previousPlugin);
  }

  plugins.value = nextList;

  if (!isMounted) {
    return;
  }

  if (activePlugin.value === null) {
    stopLoop();
    threeHost.unmount();
  } else if (renderSurfaceMode.value !== '3d') {
    threeHost.unmount();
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
  if (previousPlugin !== null && !isThreeVisualizerPlugin(previousPlugin)) {
    resetPluginSafely(previousPlugin);
  }

  activePluginId.value = nextId;

  const nextPlugin = activePlugin.value;
  if (
    nextPlugin === null ||
    !isThreeVisualizerPlugin(nextPlugin) ||
    webglUnavailable.value
  ) {
    stopLoop();
    threeHost.unmount();
  }

  if (
    player.isPlaying.value &&
    connection.isConnected.value &&
    !collapsed.value
  ) {
    ensureAudioBridgeAttached();
    bridge.resume();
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
  if (
    player.isPlaying.value &&
    connection.isConnected.value &&
    !collapsed.value
  ) {
    ensureAudioBridgeAttached();
    bridge.resume();
  }
  const nextId = activeRegistry.value.getNextId(activePluginId.value);
  if (nextId !== null && nextId !== activePluginId.value) {
    activatePluginById(nextId);
  }
}

function toggleCollapse(): void {
  const nextCollapsed = !collapsed.value;
  collapsed.value = nextCollapsed;
  if (nextCollapsed) {
    stopLoop();
    threeHost.unmount();
    teardownResizeObserver();
  }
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
    stopLoop();
    resetActiveVisualizer();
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
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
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
  resetActiveVisualizer();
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
  renderSurfaceMode,
  (nextMode, prevMode) => {
    if (prevMode === '3d' && nextMode !== '3d') {
      stopLoop();
      threeHost.unmount();
    }
  },
  { flush: 'sync' },
);

watch(
  [() => collapsed.value, renderSurfaceMode, activePlugin],
  () => {
    if (!isMounted) {
      return;
    }
    syncSurfaceAndPlayback();
  },
  { flush: 'post' },
);

watch(
  () => connection.isConnected.value,
  (connected) => {
    if (connected) {
      disconnectHandled = false;
      if (player.isPlaying.value && !collapsed.value && !reducedMotion.value) {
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
    resetActiveVisualizer();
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
  attachResizeObserver(stageEl.value);
  if (
    player.isPlaying.value &&
    (props.audioElement ?? null) !== null &&
    !collapsed.value
  ) {
    ensureAudioBridgeAttached();
    bridge.resume();
  }
  syncSurfaceAndPlayback();
});

onUnmounted(() => {
  isMounted = false;
  stopLoop();
  threeHost.unmount();
  teardownResizeObserver();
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
      ref="stageEl"
      class="vis-stage"
    >
      <canvas
        v-if="activePlugin !== null"
        :key="renderSurfaceMode"
        ref="canvasEl"
        class="vis-canvas"
        width="640"
        height="148"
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
