<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
import { SubsonicApiError } from '../api/types';
import {
  useConnection,
  type ConnectionStore,
  type VerifiedSessionInfo,
} from '../state/connection';
import { formatApiError, isAbortError } from '../utils/format';

interface Props {
  connection?: ConnectionStore;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'signed-in', payload: VerifiedSessionInfo): void;
}>();

const connection = props.connection ?? useConnection();

const username = ref<string>('');
const password = ref<string>('');
const isSubmitting = ref<boolean>(false);
const errorMessage = ref<string | null>(null);

let generation = 0;
let activeController: AbortController | null = null;

function abortActiveRequest(): void {
  if (activeController !== null) {
    activeController.abort();
    activeController = null;
  }
}

async function handleSubmit(): Promise<void> {
  const trimmedUsername = username.value.trim();
  const rawPassword = password.value;

  if (trimmedUsername === '') {
    errorMessage.value = 'Enter your username.';
    return;
  }

  if (rawPassword.length === 0) {
    errorMessage.value = 'Enter your password.';
    return;
  }

  const myGeneration = ++generation;
  abortActiveRequest();
  const controller = new AbortController();
  activeController = controller;
  const { signal } = controller;

  isSubmitting.value = true;
  errorMessage.value = null;

  try {
    const client = connection.createClient({
      username: trimmedUsername,
      password: rawPassword,
    });
    await client.ping({ signal });
    if (myGeneration !== generation || signal.aborted) {
      return;
    }

    const user = await client.getUser(trimmedUsername, { signal });
    if (myGeneration !== generation || signal.aborted) {
      return;
    }

    const canonicalUsername =
      user.username.trim() !== '' ? user.username : trimmedUsername;
    connection.signIn({
      username: canonicalUsername,
      password: rawPassword,
    });
    emit('signed-in', { user });
  } catch (err) {
    if (myGeneration !== generation || isAbortError(err, signal)) {
      return;
    }
    if (
      err instanceof SubsonicApiError &&
      (err.code === 40 || err.code === 41)
    ) {
      errorMessage.value = 'Incorrect username or password.';
    } else {
      errorMessage.value = formatApiError(
        err,
        'Unable to sign in right now. Please try again.',
      );
    }
  } finally {
    if (activeController === controller) {
      activeController = null;
    }
    if (myGeneration === generation) {
      isSubmitting.value = false;
    }
  }
}

onUnmounted(() => {
  generation += 1;
  abortActiveRequest();
});
</script>

<template>
  <main class="login-stage">
    <section class="login-card" aria-labelledby="login-heading">
      <header class="login-header">
        <div class="din-brand">
          <h1 id="login-heading">Headunit</h1>
        </div>
        <span class="login-subtitle">Sign in</span>
      </header>

      <form class="login-form" novalidate @submit.prevent="void handleSubmit()">
        <div class="din-field">
          <label for="login-username">Username</label>
          <input
            id="login-username"
            v-model="username"
            type="text"
            class="din-input"
            autocomplete="username"
            autocapitalize="none"
            spellcheck="false"
            :disabled="isSubmitting"
          />
        </div>

        <div class="din-field">
          <label for="login-password">Password</label>
          <input
            id="login-password"
            v-model="password"
            type="password"
            class="din-input"
            autocomplete="current-password"
            :disabled="isSubmitting"
          />
        </div>

        <div
          v-if="errorMessage !== null"
          class="din-alert din-alert--error login-alert"
          role="alert"
        >
          {{ errorMessage }}
        </div>

        <button
          type="submit"
          class="din-key din-key--accent login-submit"
          :disabled="isSubmitting"
          :aria-busy="isSubmitting"
        >
          {{ isSubmitting ? 'Signing in...' : 'Sign in' }}
        </button>
      </form>
    </section>
  </main>
</template>
