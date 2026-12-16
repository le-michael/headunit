<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';

interface Props {
  username: string;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'sign-out'): void;
}>();

const closeButtonEl = ref<HTMLButtonElement | null>(null);

const trimmedUsername = computed(() => props.username.trim());
const displayUsername = computed(() => trimmedUsername.value || 'User');
const avatarMonogram = computed(() => {
  const first = trimmedUsername.value.charAt(0);
  return first !== '' ? first.toUpperCase() : '?';
});

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    emit('close');
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown);
  closeButtonEl.value?.focus();
});

onUnmounted(() => {
  window.removeEventListener('keydown', onWindowKeydown);
});
</script>

<template>
  <div class="din-modal-backdrop" @click.self="emit('close')">
    <div
      class="din-modal profile-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
      tabindex="-1"
      @keydown.escape.stop="emit('close')"
    >
      <div class="din-modal-header">
        <span id="profile-modal-title" class="din-modal-title">Account</span>
        <button
          ref="closeButtonEl"
          type="button"
          class="din-key din-key--sm"
          aria-label="Close"
          @click="emit('close')"
        >
          ×
        </button>
      </div>

      <div class="profile-modal-body">
        <div class="profile-identity">
          <span class="profile-avatar profile-avatar--lg" aria-hidden="true">
            {{ avatarMonogram }}
          </span>
          <div class="profile-details">
            <span class="profile-label">Signed in as</span>
            <span class="profile-username">{{ displayUsername }}</span>
          </div>
        </div>

        <div class="profile-actions">
          <button
            type="button"
            class="din-key din-key--danger"
            @click="emit('sign-out')"
          >
            Log out
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
