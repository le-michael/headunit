<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import AudioDeck from './components/AudioDeck.vue';
import HeadunitChassis from './components/HeadunitChassis.vue';
import LibraryBrowser from './components/LibraryBrowser.vue';
import LoginScreen from './components/LoginScreen.vue';
import UserProfileModal from './components/UserProfileModal.vue';
import VisualizerPanel from './components/VisualizerPanel.vue';
import { useConnection, type ConnectionStore } from './state/connection';
import {
  createPlayerStore,
  usePlayer,
  type PlayerStore,
} from './state/player';
import type {
  ThreeRendererFactory,
  VisualizerRegistry,
} from './visualizers/types';

interface Props {
  connection?: ConnectionStore;
  player?: PlayerStore;
  visualizerRegistry?: VisualizerRegistry;
  threeRendererFactory?: ThreeRendererFactory;
}

const props = defineProps<Props>();

const connection = props.connection ?? useConnection();
const ownsPlayer = props.connection !== undefined && props.player === undefined;
const player =
  props.player ??
  (ownsPlayer ? createPlayerStore({ connection }) : usePlayer());

const visualizerCollapsed = ref<boolean>(false);
const profileModalOpen = ref<boolean>(false);
const audioElement = ref<HTMLAudioElement | null>(null);
const profileTriggerEl = ref<HTMLButtonElement | null>(null);

const displayUsername = computed(() => {
  const name = connection.username.value?.trim() ?? '';
  return name !== '' ? name : 'User';
});

const avatarMonogram = computed(() => {
  const name = connection.username.value?.trim() ?? '';
  const first = name.charAt(0);
  return first !== '' ? first.toUpperCase() : '?';
});

function openProfileModal(): void {
  profileModalOpen.value = true;
}

function closeProfileModal(): void {
  profileModalOpen.value = false;
  void nextTick(() => {
    if (!profileModalOpen.value && connection.isAuthenticated.value) {
      profileTriggerEl.value?.focus();
    }
  });
}

function handleSignOut(): void {
  connection.signOut();
}

const unsubscribeSignOut = connection.onSignOut(() => {
  visualizerCollapsed.value = false;
  profileModalOpen.value = false;
  audioElement.value = null;
});

onBeforeUnmount(() => {
  unsubscribeSignOut();
  if (ownsPlayer) {
    player.dispose();
  }
});
</script>

<template>
  <div class="din-shell-root">
    <LoginScreen
      v-if="!connection.isAuthenticated.value"
      :connection="connection"
    />

    <HeadunitChassis
      v-else
      :visualizer-collapsed="visualizerCollapsed"
      :inert="profileModalOpen || undefined"
    >
      <template #header-actions>
        <button
          ref="profileTriggerEl"
          type="button"
          class="din-key din-key--sm profile-trigger"
          :aria-expanded="profileModalOpen"
          aria-haspopup="dialog"
          @click="openProfileModal"
        >
          <span class="profile-avatar" aria-hidden="true">
            {{ avatarMonogram }}
          </span>
          <span class="profile-trigger-name">{{ displayUsername }}</span>
        </button>
      </template>

      <template #visualizer>
        <VisualizerPanel
          :connection="connection"
          :player="player"
          :audio-element="audioElement"
          :registry="props.visualizerRegistry"
          :three-renderer-factory="props.threeRendererFactory"
          @collapsed-change="visualizerCollapsed = $event"
        />
      </template>

      <LibraryBrowser :connection="connection" :player="player" />

      <template #deck>
        <AudioDeck
          :connection="connection"
          :player="player"
          @audio-element="audioElement = $event"
        />
      </template>
    </HeadunitChassis>

    <UserProfileModal
      v-if="connection.isAuthenticated.value && profileModalOpen"
      :username="connection.username.value ?? ''"
      @close="closeProfileModal"
      @sign-out="handleSignOut"
    />
  </div>
</template>
