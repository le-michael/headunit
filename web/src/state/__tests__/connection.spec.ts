import { describe, expect, it } from 'vitest';
import {
  createFakeFetch,
  createMemoryStorage,
  makeJsonResponse,
  makeSubsonicOkEnvelope,
  makeUser,
} from '../../test/fixtures';
import {
  SESSION_STORAGE_KEY,
  createConnectionStore,
  useConnection,
} from '../connection';

describe('createConnectionStore hydration & storage resilience', () => {
  it('initializes to signed-out default state when storage is empty', () => {
    const storage = createMemoryStorage();
    const store = createConnectionStore({ storage });

    expect(store.auth.value).toBeNull();
    expect(store.username.value).toBeNull();
    expect(store.isAuthenticated.value).toBe(false);
  });

  it('hydrates valid credentials from sessionStorage and sends salted MD5 relative /rest requests', async () => {
    const storage = createMemoryStorage({
      [SESSION_STORAGE_KEY]: JSON.stringify({
        username: 'alice',
        password: 'pw',
      }),
    });
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
    ]);

    const store = createConnectionStore({
      storage,
      fetch: fake.fetch,
      saltGenerator: () => 'hydratesalt',
    });

    expect(store.auth.value).toEqual({ username: 'alice', password: 'pw' });
    expect(store.username.value).toBe('alice');
    expect(store.isAuthenticated.value).toBe(true);

    await store.client.value.ping();
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0].method).toBe('GET');
    expect(fake.requests[0].url.startsWith('/rest/ping?')).toBe(true);
    const params = new URL(fake.requests[0].url, 'http://localhost').searchParams;
    expect(params.get('u')).toBe('alice');
    expect(params.get('s')).toBe('hydratesalt');
    expect(params.has('apiKey')).toBe(false);
  });

  it.each([
    { name: 'malformed JSON', raw: '{not-valid-json' },
    { name: 'non-object JSON', raw: JSON.stringify(['array']) },
    { name: 'missing username', raw: JSON.stringify({ password: 'secret' }) },
    { name: 'empty username', raw: JSON.stringify({ username: '', password: 'secret' }) },
    { name: 'missing password', raw: JSON.stringify({ username: 'alice' }) },
    { name: 'empty password', raw: JSON.stringify({ username: 'alice', password: '' }) },
    { name: 'non-string password', raw: JSON.stringify({ username: 'alice', password: 123 }) },
  ])('falls back to signed-out defaults for $name in storage', ({ raw }) => {
    const storage = createMemoryStorage({ [SESSION_STORAGE_KEY]: raw });

    const store = createConnectionStore({ storage });

    expect(store.auth.value).toBeNull();
    expect(store.username.value).toBeNull();
    expect(store.isAuthenticated.value).toBe(false);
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
    expect(store.isAuthenticated.value).toBe(false);

    store.signIn({ username: 'alice', password: 'secret' });
    expect(store.isAuthenticated.value).toBe(true);
    expect(store.username.value).toBe('alice');

    store.signOut();
    expect(store.isAuthenticated.value).toBe(false);
    expect(store.username.value).toBeNull();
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
      expect(store.isAuthenticated.value).toBe(false);
      expect(store.username.value).toBeNull();
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(window, 'sessionStorage', originalDescriptor);
      }
    }
  });
});

describe('ConnectionStore.signIn and reactive client', () => {
  it('persists credentials under SESSION_STORAGE_KEY and rebuilds client reactively', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({ user: makeUser({ username: 'bob' }) })),
    ]);
    const store = createConnectionStore({
      storage,
      fetch: fake.fetch,
      saltGenerator: () => 'abcdef',
    });

    const initialClient = store.client.value;

    store.signIn({ username: 'alice', password: 'secret' });

    expect(store.isAuthenticated.value).toBe(true);
    expect(store.username.value).toBe('alice');
    expect(store.client.value).not.toBe(initialClient);

    const saved = JSON.parse(storage.getItem(SESSION_STORAGE_KEY) ?? '{}');
    expect(saved).toEqual({
      username: 'alice',
      password: 'secret',
    });

    await store.client.value.ping();
    expect(fake.requests[0].url.startsWith('/rest/ping?')).toBe(true);
    const firstParams = new URL(fake.requests[0].url, 'http://localhost').searchParams;
    expect(firstParams.get('u')).toBe('alice');
    expect(firstParams.get('s')).toBe('abcdef');

    const previousClient = store.client.value;
    store.signIn({ username: 'bob', password: '  spaces  ' });
    expect(store.client.value).not.toBe(previousClient);
    expect(store.username.value).toBe('bob');

    await store.client.value.getUser('bob');
    const secondParams = new URL(fake.requests[1].url, 'http://localhost').searchParams;
    expect(secondParams.get('u')).toBe('bob');
  });
});

describe('ConnectionStore.signOut and onSignOut hooks', () => {
  it('clears auth and storage before running hooks, skips unsubscribed hooks, and isolates throws', () => {
    const storage = createMemoryStorage();
    const store = createConnectionStore({ storage });

    store.signIn({ username: 'alice', password: 'secret' });
    expect(storage.getItem(SESSION_STORAGE_KEY)).not.toBeNull();

    const events: string[] = [];

    store.onSignOut(() => {
      expect(store.auth.value).toBeNull();
      expect(store.username.value).toBeNull();
      expect(store.isAuthenticated.value).toBe(false);
      expect(storage.getItem(SESSION_STORAGE_KEY)).toBeNull();
      events.push('hook-1');
    });

    const unsubscribe = store.onSignOut(() => {
      events.push('unsubscribed-hook');
    });
    unsubscribe();

    store.onSignOut(() => {
      events.push('throwing-hook');
      throw new Error('teardown failure');
    });

    store.onSignOut(() => {
      events.push('hook-4');
    });

    expect(() => store.signOut()).not.toThrow();
    expect(store.auth.value).toBeNull();
    expect(store.username.value).toBeNull();
    expect(store.isAuthenticated.value).toBe(false);
    expect(storage.getItem(SESSION_STORAGE_KEY)).toBeNull();
    expect(events).toEqual(['hook-1', 'throwing-hook', 'hook-4']);
  });
});

describe('ConnectionStore.createClient', () => {
  it('inherits store fetch and saltGenerator for candidate credentials without signing in or persisting', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
    ]);
    const store = createConnectionStore({
      storage,
      fetch: fake.fetch,
      saltGenerator: () => 'fixedsalt',
    });

    const candidate = store.createClient({
      username: 'bob',
      password: 'secret',
    });
    await candidate.ping();

    expect(fake.requests).toHaveLength(1);
    const reqUrl = new URL(fake.requests[0].url, 'http://localhost');
    expect(reqUrl.pathname).toBe('/rest/ping');
    expect(reqUrl.searchParams.get('u')).toBe('bob');
    expect(reqUrl.searchParams.get('s')).toBe('fixedsalt');
    expect(reqUrl.searchParams.get('t')).toMatch(/^[0-9a-f]{32}$/);
    expect(store.isAuthenticated.value).toBe(false);
    expect(store.auth.value).toBeNull();
    expect(storage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  });

  it('honors null override on an authenticated store without mutating store state or storage', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch();
    const store = createConnectionStore({ storage, fetch: fake.fetch });
    store.signIn({ username: 'alice', password: 'secret' });

    const unauthClient = store.createClient(null);

    await expect(unauthClient.ping()).rejects.toThrow(/not authenticated/i);
    expect(fake.requests).toHaveLength(0);
    expect(store.isAuthenticated.value).toBe(true);
    expect(store.auth.value).toEqual({ username: 'alice', password: 'secret' });
  });
});

describe('useConnection', () => {
  it('returns the same singleton ConnectionStore instance across calls', () => {
    expect(useConnection()).toBe(useConnection());
  });
});
