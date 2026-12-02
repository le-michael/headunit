import { describe, expect, it } from 'vitest';
import { TelemetryStore } from '../../api/telemetry';
import {
  createFakeFetch,
  createMemoryStorage,
  makeJsonResponse,
  makeOpenSubsonicExtension,
  makeSubsonicOkEnvelope,
} from '../../test/fixtures';
import {
  CONNECTION_STORAGE_KEY,
  DEFAULT_SERVER_URL,
  createConnectionStore,
  normalizeServerUrl,
  useConnection,
} from '../connection';

describe('normalizeServerUrl', () => {
  it('trims surrounding whitespace and strips trailing slashes', () => {
    expect(normalizeServerUrl('  http://localhost:4533///  ')).toBe(
      'http://localhost:4533',
    );
    expect(normalizeServerUrl('https://music.example.com/subsonic/')).toBe(
      'https://music.example.com/subsonic',
    );
    expect(normalizeServerUrl('   ')).toBe('');
  });
});

describe('createConnectionStore hydration & storage resilience', () => {
  it('initializes to disconnected default state when storage is empty', () => {
    const storage = createMemoryStorage();
    const store = createConnectionStore({ storage });

    expect(store.serverUrl.value).toBe(DEFAULT_SERVER_URL);
    expect(store.auth.value).toBeNull();
    expect(store.useViewSuffix.value).toBe(false);
    expect(store.httpMethod.value).toBe('GET');
    expect(store.isConnected.value).toBe(false);
  });

  it('hydrates valid apiKey session state from storage', async () => {
    const storage = createMemoryStorage({
      [CONNECTION_STORAGE_KEY]: JSON.stringify({
        serverUrl: 'https://music.example.com///',
        auth: { mode: 'apiKey', apiKey: 'secret-api-key' },
        useViewSuffix: true,
        httpMethod: 'POST',
      }),
    });
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
    ]);

    const store = createConnectionStore({ storage, fetch: fake.fetch });

    expect(store.serverUrl.value).toBe('https://music.example.com');
    expect(store.auth.value).toEqual({ mode: 'apiKey', apiKey: 'secret-api-key' });
    expect(store.useViewSuffix.value).toBe(true);
    expect(store.httpMethod.value).toBe('POST');
    expect(store.isConnected.value).toBe(true);

    await store.client.value.ping();
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0].method).toBe('POST');
    expect(fake.requests[0].url).toBe('https://music.example.com/rest/ping.view');
    const bodyParams = new URLSearchParams(fake.requests[0].body ?? '');
    expect(bodyParams.get('apiKey')).toBe('secret-api-key');
  });

  it('hydrates valid token session state from storage', () => {
    const storage = createMemoryStorage({
      [CONNECTION_STORAGE_KEY]: JSON.stringify({
        serverUrl: 'http://localhost:4533',
        auth: { mode: 'token', username: 'alice', password: 'pw' },
      }),
    });

    const store = createConnectionStore({ storage });

    expect(store.serverUrl.value).toBe('http://localhost:4533');
    expect(store.auth.value).toEqual({
      mode: 'token',
      username: 'alice',
      password: 'pw',
    });
    expect(store.useViewSuffix.value).toBe(false);
    expect(store.httpMethod.value).toBe('GET');
    expect(store.isConnected.value).toBe(true);
  });

  it.each([
    { name: 'malformed JSON', raw: '{not-valid-json' },
    { name: 'non-object JSON', raw: JSON.stringify(['array']) },
    { name: 'missing serverUrl', raw: JSON.stringify({ auth: { mode: 'apiKey', apiKey: 'k' } }) },
    { name: 'empty serverUrl', raw: JSON.stringify({ serverUrl: '///', auth: { mode: 'apiKey', apiKey: 'k' } }) },
    { name: 'empty apiKey', raw: JSON.stringify({ serverUrl: 'http://localhost:4533', auth: { mode: 'apiKey', apiKey: '' } }) },
    { name: 'unknown auth mode', raw: JSON.stringify({ serverUrl: 'http://localhost:4533', auth: { mode: 'password' } }) },
    { name: 'missing token password', raw: JSON.stringify({ serverUrl: 'http://localhost:4533', auth: { mode: 'token', username: 'alice' } }) },
    { name: 'invalid useViewSuffix type', raw: JSON.stringify({ serverUrl: 'http://localhost:4533', auth: { mode: 'apiKey', apiKey: 'k' }, useViewSuffix: 'yes' }) },
    { name: 'invalid httpMethod', raw: JSON.stringify({ serverUrl: 'http://localhost:4533', auth: { mode: 'apiKey', apiKey: 'k' }, httpMethod: 'PUT' }) },
  ])('falls back to disconnected defaults for $name in storage', ({ raw }) => {
    const storage = createMemoryStorage({ [CONNECTION_STORAGE_KEY]: raw });

    const store = createConnectionStore({ storage });

    expect(store.serverUrl.value).toBe(DEFAULT_SERVER_URL);
    expect(store.auth.value).toBeNull();
    expect(store.useViewSuffix.value).toBe(false);
    expect(store.httpMethod.value).toBe('GET');
    expect(store.isConnected.value).toBe(false);
  });

  it('operates cleanly when storage methods throw SecurityError', () => {
    const throwingStorage: Storage = {
      length: 0,
      clear() {
        throw new Error('SecurityError');
      },
      getItem() {
        throw new Error('SecurityError');
      },
      key() {
        throw new Error('SecurityError');
      },
      removeItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('SecurityError');
      },
    };

    const store = createConnectionStore({ storage: throwingStorage });
    expect(store.isConnected.value).toBe(false);

    store.connect({
      serverUrl: 'http://localhost:4533/',
      auth: { mode: 'apiKey', apiKey: 'k1' },
    });
    expect(store.isConnected.value).toBe(true);

    store.setServerUrl('http://localhost:4534/');
    store.setTransportOptions({ useViewSuffix: true, httpMethod: 'POST' });
    expect(store.serverUrl.value).toBe('http://localhost:4534');

    store.disconnect();
    expect(store.isConnected.value).toBe(false);
    expect(store.auth.value).toBeNull();
  });

  it('does not throw when accessing window.sessionStorage itself throws', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(
      window,
      'sessionStorage',
    );
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new Error('sessionStorage blocked');
      },
    });

    try {
      const store = createConnectionStore();
      expect(store.serverUrl.value).toBe(DEFAULT_SERVER_URL);
      expect(store.isConnected.value).toBe(false);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(window, 'sessionStorage', originalDescriptor);
      }
    }
  });
});

describe('ConnectionStore.connect and reactive client', () => {
  it('normalizes URL, persists session, and rebuilds client with updated credentials and transport options', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope()),
    ]);
    const telemetry = new TelemetryStore();
    const store = createConnectionStore({
      storage,
      fetch: fake.fetch,
      telemetry,
      saltGenerator: () => 'abcdef',
    });

    const initialClient = store.client.value;

    store.connect({
      serverUrl: '  http://127.0.0.1:4533///  ',
      auth: { mode: 'token', username: 'alice', password: 'secret' },
      useViewSuffix: true,
      httpMethod: 'POST',
    });

    expect(store.serverUrl.value).toBe('http://127.0.0.1:4533');
    expect(store.isConnected.value).toBe(true);
    expect(store.useViewSuffix.value).toBe(true);
    expect(store.httpMethod.value).toBe('POST');
    expect(store.client.value).not.toBe(initialClient);

    const saved = JSON.parse(storage.getItem(CONNECTION_STORAGE_KEY) ?? '{}');
    expect(saved).toEqual({
      serverUrl: 'http://127.0.0.1:4533',
      auth: { mode: 'token', username: 'alice', password: 'secret' },
      useViewSuffix: true,
      httpMethod: 'POST',
    });

    await store.client.value.ping();
    expect(fake.requests[0].method).toBe('POST');
    expect(fake.requests[0].url).toBe('http://127.0.0.1:4533/rest/ping.view');
    const postParams = new URLSearchParams(fake.requests[0].body ?? '');
    expect(postParams.get('u')).toBe('alice');
    expect(postParams.get('s')).toBe('abcdef');

    const previousClient = store.client.value;
    store.setServerUrl('http://localhost:4533/');
    store.setTransportOptions({ useViewSuffix: false, httpMethod: 'GET' });
    expect(store.client.value).not.toBe(previousClient);

    await store.client.value.ping();
    expect(fake.requests[1].method).toBe('GET');
    expect(fake.requests[1].url.startsWith('http://localhost:4533/rest/ping?')).toBe(
      true,
    );
    expect(store.telemetry).toBe(telemetry);
    expect(telemetry.getEntries()).toHaveLength(2);
  });
});

describe('ConnectionStore.disconnect and onDisconnect hooks', () => {
  it('clears auth and storage before running hooks, skips unsubscribed hooks, and isolates throws', () => {
    const storage = createMemoryStorage();
    const store = createConnectionStore({ storage });

    store.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'secret-key' },
    });
    expect(storage.getItem(CONNECTION_STORAGE_KEY)).not.toBeNull();

    const events: string[] = [];

    store.onDisconnect(() => {
      expect(store.auth.value).toBeNull();
      expect(store.isConnected.value).toBe(false);
      expect(storage.getItem(CONNECTION_STORAGE_KEY)).toBeNull();
      events.push('hook-1');
    });

    const unsubscribe = store.onDisconnect(() => {
      events.push('unsubscribed-hook');
    });
    unsubscribe();

    store.onDisconnect(() => {
      events.push('throwing-hook');
      throw new Error('teardown failure');
    });

    store.onDisconnect(() => {
      events.push('hook-4');
    });

    expect(() => store.disconnect()).not.toThrow();
    expect(store.auth.value).toBeNull();
    expect(store.isConnected.value).toBe(false);
    expect(storage.getItem(CONNECTION_STORAGE_KEY)).toBeNull();
    expect(events).toEqual(['hook-1', 'throwing-hook', 'hook-4']);
  });
});

describe('ConnectionStore.createClient', () => {
  it('inherits store fetch, telemetry, saltGenerator, and transport options for overridden serverUrl and auth without connecting or persisting', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
    ]);
    const telemetry = new TelemetryStore();
    const store = createConnectionStore({
      storage,
      fetch: fake.fetch,
      telemetry,
      saltGenerator: () => 'fixedsalt',
    });
    store.setTransportOptions({ useViewSuffix: true, httpMethod: 'POST' });

    const candidate = store.createClient({
      serverUrl: '  https://candidate.example.com///  ',
      auth: { mode: 'token', username: 'bob', password: 'secret' },
    });
    await candidate.ping();

    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0].method).toBe('POST');
    expect(fake.requests[0].url).toBe('https://candidate.example.com/rest/ping.view');
    const bodyParams = new URLSearchParams(fake.requests[0].body ?? '');
    expect(bodyParams.get('u')).toBe('bob');
    expect(bodyParams.get('s')).toBe('fixedsalt');
    expect(bodyParams.get('t')).toMatch(/^[0-9a-f]{32}$/);
    expect(telemetry.getEntries()).toHaveLength(1);
    expect(store.isConnected.value).toBe(false);
    expect(store.auth.value).toBeNull();
    expect(store.serverUrl.value).toBe(DEFAULT_SERVER_URL);
    expect(storage.getItem(CONNECTION_STORAGE_KEY)).toBeNull();
  });

  it('honors auth: null override on a connected store without mutating store state or storage', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          openSubsonicExtensions: [makeOpenSubsonicExtension()],
        }),
      ),
    ]);
    const store = createConnectionStore({ storage, fetch: fake.fetch });
    store.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'secret-key' },
    });

    const probeClient = store.createClient({
      serverUrl: 'http://probe.example.com///',
      auth: null,
    });
    const extensions = await probeClient.getOpenSubsonicExtensions();

    expect(extensions).toEqual([
      { name: 'apiKeyAuthentication', versions: [1] },
    ]);
    expect(fake.requests).toHaveLength(1);
    const requestUrl = new URL(fake.requests[0].url);
    expect(requestUrl.origin).toBe('http://probe.example.com');
    expect(requestUrl.pathname).toBe('/rest/getOpenSubsonicExtensions');
    expect(requestUrl.searchParams.get('apiKey')).toBeNull();
    expect(requestUrl.searchParams.get('u')).toBeNull();
    expect(store.isConnected.value).toBe(true);
    expect(store.serverUrl.value).toBe('http://localhost:4533');
    expect(store.auth.value).toEqual({ mode: 'apiKey', apiKey: 'secret-key' });
  });
});

describe('useConnection', () => {
  it('returns the same singleton ConnectionStore instance across calls', () => {
    expect(useConnection()).toBe(useConnection());
  });
});
