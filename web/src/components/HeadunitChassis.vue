<script lang="ts">
export type DeckViewMode = 'library' | 'search' | 'queue';
</script>

<script setup lang="ts">
import { nextTick, ref } from 'vue';

interface Props {
  activeMode: DeckViewMode;
  inspectorOpen: boolean;
  connected?: boolean;
  telemetryCount?: number;
}

withDefaults(defineProps<Props>(), {
  connected: false,
  telemetryCount: 0,
});

const emit = defineEmits<{
  (e: 'update:activeMode', mode: DeckViewMode): void;
  (e: 'update:inspectorOpen', open: boolean): void;
}>();

const DECK_MODES: ReadonlyArray<{ mode: DeckViewMode; label: string }> = [
  { mode: 'library', label: 'LIBRARY' },
  { mode: 'search', label: 'SEARCH' },
  { mode: 'queue', label: 'QUEUE' },
];

const tabRefs = ref<Record<DeckViewMode, HTMLButtonElement | null>>({
  library: null,
  search: null,
  queue: null,
});

function setTabRef(mode: DeckViewMode, el: unknown): void {
  tabRefs.value[mode] = el instanceof HTMLButtonElement ? el : null;
}

function selectMode(mode: DeckViewMode): void {
  emit('update:activeMode', mode);
}

async function onTabKeydown(event: KeyboardEvent, index: number): Promise<void> {
  let nextIndex: number | null = null;
  switch (event.key) {
    case 'ArrowRight':
      nextIndex = (index + 1) % DECK_MODES.length;
      break;
    case 'ArrowLeft':
      nextIndex = (index - 1 + DECK_MODES.length) % DECK_MODES.length;
      break;
    case 'Home':
      nextIndex = 0;
      break;
    case 'End':
      nextIndex = DECK_MODES.length - 1;
      break;
    default:
      return;
  }

  event.preventDefault();
  const nextMode = DECK_MODES[nextIndex].mode;
  emit('update:activeMode', nextMode);
  await nextTick();
  tabRefs.value[nextMode]?.focus();
}
</script>

<template>
  <div class="din-stage">
    <div class="din-chassis">
      <header class="din-header">
        <div class="din-brand">
          <h1>Headunit</h1>
        </div>
        <div class="din-header-actions">
          <slot name="header-actions" />
          <span
            class="din-badge"
            :class="connected ? 'din-badge--green' : 'din-badge--muted'"
          >
            {{ connected ? 'ONLINE' : 'OFFLINE' }}
          </span>
        </div>
      </header>

      <slot name="status-vfd" />

      <div v-if="$slots.visualizer" class="din-visualizer-bay">
        <slot name="visualizer" />
      </div>

      <div class="din-mode-bar">
        <div class="din-mode-group" role="tablist" aria-label="Deck modes">
          <button
            v-for="(item, index) in DECK_MODES"
            :key="item.mode"
            :ref="(el) => setTabRef(item.mode, el)"
            type="button"
            role="tab"
            class="din-key"
            :class="{ 'din-key--active': activeMode === item.mode }"
            :id="'tab-' + item.mode"
            :aria-selected="activeMode === item.mode"
            :aria-controls="'panel-' + item.mode"
            :tabindex="activeMode === item.mode ? 0 : -1"
            @click="selectMode(item.mode)"
            @keydown="onTabKeydown($event, index)"
          >
            {{ item.label }}
          </button>
        </div>

        <button
          type="button"
          class="din-key"
          :class="{ 'din-key--active': inspectorOpen }"
          :aria-pressed="inspectorOpen"
          :aria-expanded="inspectorOpen"
          aria-controls="headunit-inspector-drawer"
          @click="emit('update:inspectorOpen', !inspectorOpen)"
        >
          <span>INSPECTOR</span>
          <span
            v-if="telemetryCount > 0"
            class="din-badge"
            :class="inspectorOpen ? 'din-badge--amber' : 'din-badge--muted'"
          >
            {{ telemetryCount }}
          </span>
        </button>
      </div>

      <main class="lcd-viewport">
        <div
          class="lcd-tabpanel"
          role="tabpanel"
          :id="'panel-' + activeMode"
          :aria-labelledby="'tab-' + activeMode"
        >
          <slot />
        </div>
      </main>

      <div v-if="$slots.deck" class="din-deck-bay">
        <slot name="deck" />
      </div>

      <aside
        v-if="inspectorOpen"
        id="headunit-inspector-drawer"
        class="din-inspector-drawer"
        aria-label="API Inspector"
      >
        <slot name="inspector" />
      </aside>
    </div>
  </div>
</template>
