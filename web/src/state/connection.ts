import {
  computed,
  readonly,
  ref,
  type ComputedRef,
  type Ref,
} from 'vue';
import { HeadunitClient } from '../api/client';
import { TelemetryStore } from '../api/telemetry';
import type { AuthConfig, HttpMethod } from '../api/types';

export const DEFAULT_SERVER_URL = 'http://localhost:4533';
export const CONNECTION_STORAGE_KEY = 'headunit.web.connection.v1';

export interface ConnectionConfig {
  serverUrl: string;
  auth: AuthConfig;
  useViewSuffix?: boolean;
  httpMethod?: HttpMethod;
}

export interface ConnectionStoreOptions {
  storage?: Storage | null;
  fetch?: typeof globalThis.fetch;
  telemetry?: TelemetryStore;
  defaultServerUrl?: string;
  saltGenerator?: () => string;
}

export interface ConnectionStore {
  readonly serverUrl: Readonly<Ref<string>>;
  readonly auth: Readonly<Ref<AuthConfig | null>>;
  readonly useViewSuffix: Readonly<Ref<boolean>>;
  readonly httpMethod: Readonly<Ref<HttpMethod>>;
  readonly isConnected: ComputedRef<boolean>;
  readonly client: ComputedRef<HeadunitClient>;
  readonly telemetry: TelemetryStore;
  setServerUrl(url: string): void;
  setTransportOptions(options: {
    useViewSuffix?: boolean;
    httpMethod?: HttpMethod;
  }): void;
  connect(config: ConnectionConfig): void;
  disconnect(): void;
  onDisconnect(hook: () => void): () => void;
}

interface PersistedConnection {
  serverUrl: string;
  auth: AuthConfig;
  useViewSuffix: boolean;
  httpMethod: HttpMethod;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneAuthConfig(auth: AuthConfig): AuthConfig {
  if (auth.mode === 'apiKey') {
    return { mode: 'apiKey', apiKey: auth.apiKey };
  }
  return {
    mode: 'token',
    username: auth.username,
    password: auth.password,
  };
}

function parseAuthConfig(value: unknown): AuthConfig | null {
  if (!isRecord(value)) {
    return null;
  }

  if (value.mode === 'apiKey') {
    if (typeof value.apiKey !== 'string' || value.apiKey.length === 0) {
      return null;
    }
    return { mode: 'apiKey', apiKey: value.apiKey };
  }

  if (value.mode === 'token') {
    if (
      typeof value.username !== 'string' ||
      value.username.length === 0 ||
      typeof value.password !== 'string'
    ) {
      return null;
    }
    return {
      mode: 'token',
      username: value.username,
      password: value.password,
    };
  }

  return null;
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

function hydrateFromStorage(storage: Storage | null): PersistedConnection | null {
  const raw = safeGetItem(storage, CONNECTION_STORAGE_KEY);
  if (raw === null || raw.trim() === '') {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isRecord(parsed) || typeof parsed.serverUrl !== 'string') {
    return null;
  }

  const normalizedUrl = normalizeServerUrl(parsed.serverUrl);
  if (normalizedUrl === '') {
    return null;
  }

  const auth = parseAuthConfig(parsed.auth);
  if (auth === null) {
    return null;
  }

  if (
    parsed.useViewSuffix !== undefined &&
    typeof parsed.useViewSuffix !== 'boolean'
  ) {
    return null;
  }

  if (
    parsed.httpMethod !== undefined &&
    parsed.httpMethod !== 'GET' &&
    parsed.httpMethod !== 'POST'
  ) {
    return null;
  }

  return {
    serverUrl: normalizedUrl,
    auth,
    useViewSuffix: parsed.useViewSuffix ?? false,
    httpMethod: parsed.httpMethod ?? 'GET',
  };
}

/**
 * Trims surrounding whitespace and strips trailing slashes from a server URL.
 */
export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Creates a reactive OpenSubsonic connection store persisted to `sessionStorage`
 * by default, with safe disconnect teardown hooks.
 */
export function createConnectionStore(
  options?: ConnectionStoreOptions,
): ConnectionStore {
  const storage = resolveStorage(options?.storage);
  const fallbackServerUrl =
    normalizeServerUrl(options?.defaultServerUrl ?? DEFAULT_SERVER_URL) ||
    DEFAULT_SERVER_URL;
  const telemetry = options?.telemetry ?? new TelemetryStore();

  const hydrated = hydrateFromStorage(storage);

  const serverUrl = ref<string>(hydrated?.serverUrl ?? fallbackServerUrl);
  const auth = ref<AuthConfig | null>(hydrated?.auth ?? null);
  const useViewSuffix = ref<boolean>(hydrated?.useViewSuffix ?? false);
  const httpMethod = ref<HttpMethod>(hydrated?.httpMethod ?? 'GET');

  const isConnected = computed<boolean>(() => auth.value !== null);

  const client = computed<HeadunitClient>(
    () =>
      new HeadunitClient({
        baseUrl: serverUrl.value,
        auth: auth.value,
        useViewSuffix: useViewSuffix.value,
        method: httpMethod.value,
        fetch: options?.fetch,
        telemetry,
        saltGenerator: options?.saltGenerator,
      }),
  );

  const disconnectHooks = new Set<() => void>();

  function persistIfConnected(): void {
    if (auth.value === null) {
      return;
    }
    const payload: PersistedConnection = {
      serverUrl: serverUrl.value,
      auth: cloneAuthConfig(auth.value),
      useViewSuffix: useViewSuffix.value,
      httpMethod: httpMethod.value,
    };
    safeSetItem(storage, CONNECTION_STORAGE_KEY, JSON.stringify(payload));
  }

  function setServerUrl(url: string): void {
    const normalized = normalizeServerUrl(url);
    serverUrl.value = normalized === '' ? fallbackServerUrl : normalized;
    persistIfConnected();
  }

  function setTransportOptions(transportOptions: {
    useViewSuffix?: boolean;
    httpMethod?: HttpMethod;
  }): void {
    if (transportOptions.useViewSuffix !== undefined) {
      useViewSuffix.value = transportOptions.useViewSuffix;
    }
    if (transportOptions.httpMethod !== undefined) {
      httpMethod.value = transportOptions.httpMethod;
    }
    persistIfConnected();
  }

  function connect(config: ConnectionConfig): void {
    const normalized = normalizeServerUrl(config.serverUrl);
    serverUrl.value = normalized === '' ? fallbackServerUrl : normalized;
    auth.value = cloneAuthConfig(config.auth);
    if (config.useViewSuffix !== undefined) {
      useViewSuffix.value = config.useViewSuffix;
    }
    if (config.httpMethod !== undefined) {
      httpMethod.value = config.httpMethod;
    }
    persistIfConnected();
  }

  function disconnect(): void {
    auth.value = null;
    safeRemoveItem(storage, CONNECTION_STORAGE_KEY);

    for (const hook of [...disconnectHooks]) {
      try {
        hook();
      } catch {
        // Isolate teardown hooks so one failure never skips subsequent cleanup.
      }
    }
  }

  function onDisconnect(hook: () => void): () => void {
    disconnectHooks.add(hook);
    return () => {
      disconnectHooks.delete(hook);
    };
  }

  return {
    serverUrl: readonly(serverUrl),
    auth: readonly(auth) as Readonly<Ref<AuthConfig | null>>,
    useViewSuffix: readonly(useViewSuffix),
    httpMethod: readonly(httpMethod),
    isConnected,
    client,
    telemetry,
    setServerUrl,
    setTransportOptions,
    connect,
    disconnect,
    onDisconnect,
  };
}

let sharedConnectionStore: ConnectionStore | null = null;

/**
 * Returns the shared application-level connection store backed by `sessionStorage`.
 */
export function useConnection(): ConnectionStore {
  if (sharedConnectionStore === null) {
    sharedConnectionStore = createConnectionStore();
  }
  return sharedConnectionStore;
}
