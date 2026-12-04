import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { createConnectionStore } from '../../state/connection';
import {
  createFakeFetch,
  createMemoryStorage,
  makeJsonResponse,
  makeOpenSubsonicExtension,
  makeScanStatus,
  makeSubsonicErrorEnvelope,
  makeSubsonicOkEnvelope,
  makeUser,
} from '../../test/fixtures';
import StatusVfd from '../StatusVfd.vue';

function createDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('StatusVfd', () => {
  it('renders OFFLINE standby state with zero buttons and zero network calls when disconnected', async () => {
    const fake = createFakeFetch();
    const store = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });

    const wrapper = mount(StatusVfd, {
      props: {
        connection: store,
        probedExtensions: [
          makeOpenSubsonicExtension({ name: 'apiKeyAuthentication', versions: [1] }),
        ],
      },
    });
    await flushPromises();

    expect(fake.requests).toHaveLength(0);
    expect(wrapper.find('.led--off').exists()).toBe(true);
    expect(wrapper.text()).toContain('OFFLINE');
    expect(wrapper.text()).toContain('NOT AUTHENTICATED');
    expect(wrapper.text()).toContain('STANDBY');
    expect(wrapper.text()).toContain('apiKeyAuthentication v1');
    expect(wrapper.findAll('button')).toHaveLength(0);

    wrapper.unmount();
  });

  it('hydrates server identity, extensions, user roles, tokenInfo owner, and scan status in apiKey mode', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          user: makeUser({ username: 'alice', adminRole: true, streamRole: true }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          tokenInfo: { username: 'alice-key' },
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          openSubsonicExtensions: [
            makeOpenSubsonicExtension({ name: 'apiKeyAuthentication', versions: [1] }),
            makeOpenSubsonicExtension({ name: 'formPost', versions: [1] }),
          ],
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({
            scanning: false,
            count: 42,
            lastScan: '2026-01-01T00:00:00Z',
          }),
        }),
      ),
    ]);

    const store = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    store.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'key-123' },
    });

    const wrapper = mount(StatusVfd, {
      props: { connection: store },
    });
    await flushPromises();

    expect(fake.requests.map((r) => new URL(r.url).pathname)).toEqual([
      '/rest/ping',
      '/rest/getUser',
      '/rest/tokenInfo',
      '/rest/getOpenSubsonicExtensions',
      '/rest/getScanStatus',
    ]);
    expect(new URL(fake.requests[0].url).searchParams.get('apiKey')).toBe('key-123');

    expect(wrapper.findAll('button')).toHaveLength(0);
    expect(wrapper.find('.led--online').exists()).toBe(true);
    expect(wrapper.text()).toContain('ONLINE');
    expect(wrapper.text()).toContain('headunit');
    expect(wrapper.text()).toContain('0.1.0');
    expect(wrapper.text()).toContain('1.16.1');
    expect(wrapper.text()).toContain('OpenSubsonic');
    expect(wrapper.text()).toContain('apiKeyAuthentication v1');
    expect(wrapper.text()).toContain('formPost v1');
    expect(wrapper.text()).toContain('alice');
    expect(wrapper.text()).toContain('TOKEN: alice-key');
    expect(wrapper.text()).toContain('ADMIN');
    expect(wrapper.text()).toContain('STREAM');
    expect(wrapper.text()).toContain('IDLE');
    expect(wrapper.text()).toContain('42 tracks');
    expect(wrapper.text()).toContain('2026-01-01T00:00:00Z');

    wrapper.unmount();
  });

  it('hydrates in Salted MD5 token mode without calling tokenInfo and renders NEVER for omitted lastScan', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          user: makeUser({ username: 'bob', adminRole: false, streamRole: true }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          openSubsonicExtensions: [],
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({
            scanning: false,
            count: 77,
            lastScan: undefined,
          }),
        }),
      ),
    ]);

    const store = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
      saltGenerator: () => 'salt01',
    });
    store.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'token', username: 'bob', password: 'secret' },
    });

    const wrapper = mount(StatusVfd, {
      props: { connection: store },
    });
    await flushPromises();

    const paths = fake.requests.map((r) => new URL(r.url).pathname);
    expect(paths).toEqual([
      '/rest/ping',
      '/rest/getUser',
      '/rest/getOpenSubsonicExtensions',
      '/rest/getScanStatus',
    ]);
    expect(paths).not.toContain('/rest/tokenInfo');

    expect(wrapper.text()).toContain('bob');
    expect(wrapper.text()).toContain('STREAM');
    expect(wrapper.text()).toContain('NONE');
    expect(wrapper.text()).toContain('77 tracks');
    expect(wrapper.text()).toContain('Last scan: NEVER');

    wrapper.unmount();
  });

  it('reuses verifiedSession and probedExtensions props on connect transition without duplicate calls', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 15 }),
        }),
      ),
    ]);
    const store = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });

    const wrapper = mount(StatusVfd, {
      props: {
        connection: store,
        verifiedSession: {
          server: makeSubsonicOkEnvelope()['subsonic-response'],
          user: makeUser({ username: 'carol', streamRole: true }),
          tokenInfo: { username: 'carol-key' },
        },
        probedExtensions: [
          makeOpenSubsonicExtension({ name: 'apiKeyAuthentication', versions: [1] }),
        ],
      },
    });
    await flushPromises();
    expect(fake.requests).toHaveLength(0);

    store.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'key-carol' },
    });
    await flushPromises();

    expect(fake.requests.map((r) => new URL(r.url).pathname)).toEqual([
      '/rest/getScanStatus',
    ]);
    expect(wrapper.text()).toContain('carol');
    expect(wrapper.text()).toContain('TOKEN: carol-key');
    expect(wrapper.text()).toContain('apiKeyAuthentication v1');
    expect(wrapper.text()).toContain('15 tracks');

    wrapper.unmount();
  });

  it('reuses verifiedSession and probedExtensions props when mounted already connected', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 19 }),
        }),
      ),
    ]);
    const store = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    store.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'key-carol' },
    });

    const wrapper = mount(StatusVfd, {
      props: {
        connection: store,
        verifiedSession: {
          server: makeSubsonicOkEnvelope()['subsonic-response'],
          user: makeUser({ username: 'carol', streamRole: true }),
          tokenInfo: { username: 'carol-key' },
        },
        probedExtensions: [
          makeOpenSubsonicExtension({ name: 'apiKeyAuthentication', versions: [1] }),
        ],
      },
    });
    await flushPromises();

    expect(fake.requests.map((r) => new URL(r.url).pathname)).toEqual([
      '/rest/getScanStatus',
    ]);
    expect(wrapper.text()).toContain('carol');
    expect(wrapper.text()).toContain('TOKEN: carol-key');
    expect(wrapper.text()).toContain('apiKeyAuthentication v1');
    expect(wrapper.text()).toContain('19 tracks');

    wrapper.unmount();
  });

  it('fetches only getOpenSubsonicExtensions and getScanStatus when mounted connected with verifiedSession and probedExtensions null', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          openSubsonicExtensions: [
            makeOpenSubsonicExtension({ name: 'formPost', versions: [1] }),
          ],
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 33 }),
        }),
      ),
    ]);
    const store = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    store.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'key-carol' },
    });

    const wrapper = mount(StatusVfd, {
      props: {
        connection: store,
        verifiedSession: {
          server: makeSubsonicOkEnvelope()['subsonic-response'],
          user: makeUser({ username: 'carol', streamRole: true }),
          tokenInfo: { username: 'carol-key' },
        },
        probedExtensions: null,
      },
    });
    await flushPromises();

    expect(fake.requests.map((r) => new URL(r.url).pathname)).toEqual([
      '/rest/getOpenSubsonicExtensions',
      '/rest/getScanStatus',
    ]);
    expect(wrapper.text()).toContain('carol');
    expect(wrapper.text()).toContain('formPost v1');
    expect(wrapper.text()).toContain('33 tracks');

    wrapper.unmount();
  });

  it('displays .led--scanning and SCANNING badge when getScanStatus reports an active scan', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({ user: makeUser() })),
      makeJsonResponse(makeSubsonicOkEnvelope({ tokenInfo: { username: 'alice' } })),
      makeJsonResponse(makeSubsonicOkEnvelope({ openSubsonicExtensions: [] })),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: true, count: 128 }),
        }),
      ),
    ]);

    const store = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    store.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'key-123' },
    });

    const wrapper = mount(StatusVfd, {
      props: { connection: store },
    });
    await flushPromises();

    expect(wrapper.find('.led--scanning').exists()).toBe(true);
    expect(wrapper.text()).toContain('SCANNING');
    expect(wrapper.text()).toContain('128 tracks');

    wrapper.unmount();
  });

  it('shows .led--fault and inline alert on Subsonic error and clears fault on disconnect', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({ user: makeUser() })),
      makeJsonResponse(makeSubsonicOkEnvelope({ tokenInfo: { username: 'alice' } })),
      makeJsonResponse(makeSubsonicOkEnvelope({ openSubsonicExtensions: [] })),
      makeJsonResponse(makeSubsonicErrorEnvelope(0, 'Scanner unavailable')),
    ]);

    const store = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    store.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'key-123' },
    });

    const wrapper = mount(StatusVfd, {
      props: { connection: store },
    });
    await flushPromises();

    expect(wrapper.find('.led--fault').exists()).toBe(true);
    expect(wrapper.text()).toContain('FAULT');
    const faultBanner = wrapper.get('[role="alert"]');
    expect(faultBanner.classes()).toContain('vfd-fault');
    expect(faultBanner.text()).toContain('Subsonic error 0: Scanner unavailable');

    store.disconnect();
    await flushPromises();

    expect(wrapper.find('.led--off').exists()).toBe(true);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('OFFLINE');
    expect(wrapper.text()).toContain('NOT AUTHENTICATED');
    expect(wrapper.text()).toContain('STANDBY');

    wrapper.unmount();
  });

  it('activates .led--fault and inline alert when hydrated mount fails with a network error', async () => {
    const fake = createFakeFetch([new TypeError('Failed to fetch')]);
    const store = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    store.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'key-123' },
    });

    const wrapper = mount(StatusVfd, {
      props: { connection: store },
    });
    await flushPromises();

    expect(wrapper.find('.led--fault').exists()).toBe(true);
    expect(wrapper.text()).toContain('FAULT');
    const faultBanner = wrapper.get('[role="alert"]');
    expect(faultBanner.classes()).toContain('vfd-fault');
    expect(faultBanner.text()).toContain('Failed to fetch');

    wrapper.unmount();
  });

  it('aborts in-flight AbortSignal and discards stale response on disconnect', async () => {
    const deferredPing = createDeferred<Response>();
    let capturedSignal: AbortSignal | undefined;
    const fake = createFakeFetch(() => deferredPing.promise);
    const trackingFetch: typeof fetch = (input, init) => {
      capturedSignal = init?.signal ?? undefined;
      return fake.fetch(input, init);
    };

    const store = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: trackingFetch,
    });
    store.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'key-123' },
    });

    const wrapper = mount(StatusVfd, {
      props: { connection: store },
    });
    await flushPromises();
    expect(fake.requests).toHaveLength(1);
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal!.aborted).toBe(false);

    store.disconnect();
    expect(capturedSignal!.aborted).toBe(true);

    deferredPing.resolve(makeJsonResponse(makeSubsonicOkEnvelope()));
    await flushPromises();

    expect(wrapper.find('.led--off').exists()).toBe(true);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('OFFLINE');
    expect(fake.requests).toHaveLength(1);

    wrapper.unmount();
  });

  it('aborts in-flight AbortSignal and ignores late resolution on unmount', async () => {
    const deferredPing = createDeferred<Response>();
    let capturedSignal: AbortSignal | undefined;
    const fake = createFakeFetch(() => deferredPing.promise);
    const trackingFetch: typeof fetch = (input, init) => {
      capturedSignal = init?.signal ?? undefined;
      return fake.fetch(input, init);
    };

    const store = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: trackingFetch,
    });
    store.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'key-123' },
    });

    const wrapper = mount(StatusVfd, {
      props: { connection: store },
    });
    await flushPromises();
    expect(fake.requests).toHaveLength(1);
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal!.aborted).toBe(false);

    wrapper.unmount();
    expect(capturedSignal!.aborted).toBe(true);

    deferredPing.resolve(makeJsonResponse(makeSubsonicOkEnvelope()));
    await flushPromises();
    expect(fake.requests).toHaveLength(1);
  });
});
