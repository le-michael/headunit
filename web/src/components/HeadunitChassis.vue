<script setup lang="ts">
interface Props {
  visualizerCollapsed?: boolean;
}

withDefaults(defineProps<Props>(), {
  visualizerCollapsed: false,
});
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
        </div>
      </header>

      <div
        v-if="$slots.visualizer"
        class="din-visualizer-bay"
        :class="{ 'din-visualizer-bay--collapsed': visualizerCollapsed }"
      >
        <slot name="visualizer" />
      </div>

      <main class="lcd-viewport">
        <slot />
      </main>

      <div v-if="$slots.deck" class="din-deck-bay">
        <slot name="deck" />
      </div>
    </div>
  </div>
</template>
