import {
  computed,
  readonly,
  ref,
  type ComputedRef,
  type Ref,
} from 'vue';
import { HeadunitClient } from '../api/client';
import type { AuthConfig, User } from '../api/types';

export const SESSION_STORAGE_KEY = 'headunit.session.v1';

export interface VerifiedSessionInfo {
  user: User;
}

export interface ConnectionStoreOptions {
  storage?: Storage | null;
  fetch?: typeof globalThis.fetch;
  saltGenerator?: () => string;
}

export interface ConnectionStore {
  readonly auth: Readonly<Ref<AuthConfig | null>>;
  readonly username: ComputedRef<string | null>;
  readonly isAuthenticated: ComputedRef<boolean>;
  readonly client: ComputedRef<HeadunitClient>;
  signIn(credentials: AuthConfig): void;
  signOut(): void;
  onSignOut(hook: () => void): () => void;
  createClient(auth?: AuthConfig | null): HeadunitClient;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneAuthConfig(auth: AuthConfig): AuthConfig {
  return {
    username: auth.username,
    password: auth.password,
  };
}

function parseAuthConfig(value: unknown): AuthConfig | null {
  if (!isRecord(value)) {
    return null;
  }

  if (
    typeof value.username !== 'string' ||
    value.username.length === 0 ||
    typeof value.password !== 'string' ||
    value.password.length === 0
  ) {
    return null;
  }

  return {
    username: value.username,
    password: value.password,
  };
}

function resolveStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) {
    return explicit;
  }
  try {
    if (typeof window === 'undefined') {
      return null;
    }
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function safeGetItem(storage: Storage | null, key: string): string | null {
  if (storage === null) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(storage: Storage | null, key: string, value: string): void {
  if (storage === null) {
    return;
  }
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore storage quota or security errors so in-memory session state continues working.
  }
}

function safeRemoveItem(storage: Storage | null, key: string): void {
  if (storage === null) {
    return;
  }
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage security errors during teardown.
  }
}

function hydrateFromStorage(storage: Storage | null): AuthConfig | null {
  const raw = safeGetItem(storage, SESSION_STORAGE_KEY);
  if (raw === null || raw.trim() === '') {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  return parseAuthConfig(parsed);
}

/**
 * Creates a reactive same-origin OpenSubsonic session store persisted to
 * `sessionStorage` by default, with safe sign-out teardown hooks.
 */
export function createConnectionStore(
  options?: ConnectionStoreOptions,
): ConnectionStore {
  const storage = resolveStorage(options?.storage);
  const auth = ref<AuthConfig | null>(hydrateFromStorage(storage));

  const username = computed<string | null>(() => auth.value?.username ?? null);
  const isAuthenticated = computed<boolean>(() => auth.value !== null);

  function createClient(authOverride?: AuthConfig | null): HeadunitClient {
    const targetAuth = authOverride !== undefined ? authOverride : auth.value;
    return new HeadunitClient({
      auth: targetAuth === null ? null : cloneAuthConfig(targetAuth),
      fetch: options?.fetch,
      saltGenerator: options?.saltGenerator,
    });
  }

  const client = computed<HeadunitClient>(() => createClient());

  const signOutHooks = new Set<() => void>();

  function signIn(credentials: AuthConfig): void {
    const nextAuth = cloneAuthConfig(credentials);
    auth.value = nextAuth;
    safeSetItem(storage, SESSION_STORAGE_KEY, JSON.stringify(nextAuth));
  }

  function signOut(): void {
    auth.value = null;
    safeRemoveItem(storage, SESSION_STORAGE_KEY);

    for (const hook of [...signOutHooks]) {
      try {
        hook();
      } catch {
        // Isolate teardown hooks so one failure never skips subsequent cleanup.
      }
    }
  }

  function onSignOut(hook: () => void): () => void {
    signOutHooks.add(hook);
    return () => {
      signOutHooks.delete(hook);
    };
  }

  return {
    auth: readonly(auth) as Readonly<Ref<AuthConfig | null>>,
    username,
    isAuthenticated,
    client,
    signIn,
    signOut,
    onSignOut,
    createClient,
  };
}

let sharedConnectionStore: ConnectionStore | null = null;

/**
 * Returns the shared application-level session store backed by `sessionStorage`.
 */
export function useConnection(): ConnectionStore {
  if (sharedConnectionStore === null) {
    sharedConnectionStore = createConnectionStore();
  }
  return sharedConnectionStore;
}
