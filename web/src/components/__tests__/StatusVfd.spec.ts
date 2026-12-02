import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

afterEach(() => {
  vi.useRealTimers();
});

describe('StatusVfd', () => {
  it('renders OFFLINE standby state with disabled controls and zero network calls when disconnected', async () => {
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
    expect(wrapper.text()).toContain('apiKeyAuthentication v1');

    const refreshButton = wrapper.get('button:nth-of-type(1)');
    const autoPollButton = wrapper.get('button:nth-of-type(2)');
    expect((refreshButton.element as HTMLButtonElement).disabled).toBe(true);
    expect((autoPollButton.element as HTMLButtonElement).disabled).toBe(true);
    expect(autoPollButton.attributes('aria-pressed')).toBe('false');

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
    expect(wrapper.text()).toContain('15 tracks');

    wrapper.unmount();
  });

  it('updates scanning LED on manual refresh, shows .led--fault alert on failure, and clears fault on subsequent success', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({ user: makeUser() })),
      makeJsonResponse(makeSubsonicOkEnvelope({ tokenInfo: { username: 'alice' } })),
      makeJsonResponse(makeSubsonicOkEnvelope({ openSubsonicExtensions: [] })),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 42 }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: true, count: 128 }),
        }),
      ),
      makeJsonResponse(makeSubsonicErrorEnvelope(0, 'Scanner unavailable')),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 130 }),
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

    const refreshButton = wrapper.get('button:nth-of-type(1)');
    await refreshButton.trigger('click');
    await flushPromises();

    expect(wrapper.find('.led--scanning').exists()).toBe(true);
    expect(wrapper.text()).toContain('SCANNING');
    expect(wrapper.text()).toContain('128 tracks');

    await refreshButton.trigger('click');
    await flushPromises();

    expect(wrapper.find('.led--fault').exists()).toBe(true);
    const faultBanner = wrapper.get('[role="alert"]');
    expect(faultBanner.classes()).toContain('vfd-fault');
    expect(faultBanner.text()).toContain('Subsonic error 0: Scanner unavailable');

    await refreshButton.trigger('click');
    await flushPromises();

    expect(wrapper.find('.led--fault').exists()).toBe(false);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('.led--online').exists()).toBe(true);
    expect(wrapper.text()).toContain('130 tracks');

    wrapper.unmount();
  });

  it('polls scan status on interval ticks when auto-poll is enabled and stops on disconnect', async () => {
    vi.useFakeTimers();

    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({ user: makeUser() })),
      makeJsonResponse(makeSubsonicOkEnvelope({ tokenInfo: { username: 'alice' } })),
      makeJsonResponse(makeSubsonicOkEnvelope({ openSubsonicExtensions: [] })),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 10 }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: true, count: 20 }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 30 }),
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
    expect(fake.requests).toHaveLength(5);

    const autoPollButton = wrapper.get('button:nth-of-type(2)');
    expect(autoPollButton.attributes('aria-pressed')).toBe('false');
    await autoPollButton.trigger('click');
    expect(autoPollButton.attributes('aria-pressed')).toBe('true');

    await vi.advanceTimersByTimeAsync(5000);
    await flushPromises();
    expect(fake.requests).toHaveLength(6);
    expect(wrapper.text()).toContain('20 tracks');

    await vi.advanceTimersByTimeAsync(5000);
    await flushPromises();
    expect(fake.requests).toHaveLength(7);
    expect(wrapper.text()).toContain('30 tracks');

    store.disconnect();
    await flushPromises();

    expect(wrapper.find('.led--off').exists()).toBe(true);
    expect(wrapper.text()).toContain('OFFLINE');
    expect(autoPollButton.attributes('aria-pressed')).toBe('false');
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(20000);
    await flushPromises();
    expect(fake.requests).toHaveLength(7);

    wrapper.unmount();
  });

  it('clears auto-poll interval and stops requests when unmounted', async () => {
    vi.useFakeTimers();

    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({ user: makeUser() })),
      makeJsonResponse(makeSubsonicOkEnvelope({ tokenInfo: { username: 'alice' } })),
      makeJsonResponse(makeSubsonicOkEnvelope({ openSubsonicExtensions: [] })),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 10 }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 11 }),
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

    await wrapper.get('button:nth-of-type(2)').trigger('click');
    await vi.advanceTimersByTimeAsync(5000);
    await flushPromises();
    expect(fake.requests).toHaveLength(6);
    expect(vi.getTimerCount()).toBe(1);

    wrapper.unmount();
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(20000);
    await flushPromises();
    expect(fake.requests).toHaveLength(6);
  });

  it('skips overlapping auto-poll ticks while a scan request is already in flight', async () => {
    vi.useFakeTimers();

    const inFlightScan = createDeferred<Response>();
    let pollScanAttempt = 0;

    const fake = createFakeFetch((req) => {
      const pathname = new URL(req.url).pathname;
      if (pathname === '/rest/ping') {
        return makeJsonResponse(makeSubsonicOkEnvelope());
      }
      if (pathname === '/rest/getUser') {
        return makeJsonResponse(makeSubsonicOkEnvelope({ user: makeUser() }));
      }
      if (pathname === '/rest/tokenInfo') {
        return makeJsonResponse(
          makeSubsonicOkEnvelope({ tokenInfo: { username: 'alice' } }),
        );
      }
      if (pathname === '/rest/getOpenSubsonicExtensions') {
        return makeJsonResponse(
          makeSubsonicOkEnvelope({ openSubsonicExtensions: [] }),
        );
      }
      if (pathname === '/rest/getScanStatus') {
        pollScanAttempt += 1;
        if (pollScanAttempt === 1) {
          return makeJsonResponse(
            makeSubsonicOkEnvelope({
              scanStatus: makeScanStatus({ scanning: false, count: 50 }),
            }),
          );
        }
        return inFlightScan.promise;
      }
      throw new Error(`Unexpected request: ${pathname}`);
    });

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
    expect(fake.requests).toHaveLength(5);

    await wrapper.get('button:nth-of-type(2)').trigger('click');

    await vi.advanceTimersByTimeAsync(5000);
    expect(fake.requests).toHaveLength(6);

    await vi.advanceTimersByTimeAsync(5000);
    expect(fake.requests).toHaveLength(6);

    inFlightScan.resolve(
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 55 }),
        }),
      ),
    );
    await flushPromises();
    expect(wrapper.text()).toContain('55 tracks');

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

  it('discards stale in-flight hydration responses on disconnect', async () => {
    const deferredPing = createDeferred<Response>();
    const fake = createFakeFetch(() => deferredPing.promise);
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
    expect(fake.requests).toHaveLength(1);

    store.disconnect();
    deferredPing.resolve(makeJsonResponse(makeSubsonicOkEnvelope()));
    await flushPromises();

    expect(wrapper.find('.led--off').exists()).toBe(true);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('OFFLINE');
    expect(fake.requests).toHaveLength(1);

    wrapper.unmount();
  });

  it('re-hydrates missing extensions on manual refresh after a transient extension-fetch failure', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          user: makeUser({ username: 'alice', streamRole: true }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({ tokenInfo: { username: 'alice-key' } }),
      ),
      makeJsonResponse(
        makeSubsonicErrorEnvelope(0, 'Extensions temporarily unavailable'),
      ),
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          user: makeUser({ username: 'alice', streamRole: true }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({ tokenInfo: { username: 'alice-key' } }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          openSubsonicExtensions: [
            makeOpenSubsonicExtension({
              name: 'apiKeyAuthentication',
              versions: [1],
            }),
          ],
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 99 }),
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

    expect(wrapper.find('.led--fault').exists()).toBe(true);
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Extensions temporarily unavailable',
    );
    expect(wrapper.text()).toContain('STANDBY');

    const refreshButton = wrapper.get('button:nth-of-type(1)');
    await refreshButton.trigger('click');
    await flushPromises();

    expect(wrapper.find('.led--fault').exists()).toBe(false);
    expect(wrapper.find('.led--online').exists()).toBe(true);
    expect(wrapper.text()).toContain('apiKeyAuthentication v1');
    expect(wrapper.text()).toContain('99 tracks');

    wrapper.unmount();
  });
});
