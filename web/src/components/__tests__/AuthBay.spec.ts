import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import {
  CONNECTION_STORAGE_KEY,
  createConnectionStore,
} from '../../state/connection';
import {
  createFakeFetch,
  createMemoryStorage,
  makeJsonResponse,
  makeOpenSubsonicExtension,
  makeSubsonicErrorEnvelope,
  makeSubsonicOkEnvelope,
  makeUser,
} from '../../test/fixtures';
import AuthBay from '../AuthBay.vue';

describe('AuthBay', () => {
  it('probes openSubsonicExtensions without auth params or healthz and emits probed', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          openSubsonicExtensions: [
            makeOpenSubsonicExtension({ name: 'apiKeyAuthentication', versions: [1] }),
            makeOpenSubsonicExtension({ name: 'songLyrics', versions: [1] }),
          ],
        }),
      ),
    ]);
    const connection = createConnectionStore({ storage, fetch: fake.fetch });

    const wrapper = mount(AuthBay, {
      props: { connection },
    });

    await wrapper.get('#auth-server-url').setValue('  http://localhost:4533///  ');
    const probeButton = wrapper
      .findAll('button')
      .find((btn) => btn.text().includes('Probe Server'));
    expect(probeButton).toBeDefined();
    await probeButton!.trigger('click');
    await flushPromises();

    expect(fake.requests).toHaveLength(1);
    const reqUrl = new URL(fake.requests[0].url);
    expect(reqUrl.origin).toBe('http://localhost:4533');
    expect(reqUrl.pathname).toBe('/rest/getOpenSubsonicExtensions');
    expect(reqUrl.pathname).not.toContain('/healthz');
    expect(reqUrl.searchParams.has('apiKey')).toBe(false);
    expect(reqUrl.searchParams.has('u')).toBe(false);
    expect(reqUrl.searchParams.has('t')).toBe(false);
    expect(reqUrl.searchParams.has('s')).toBe(false);
    expect(reqUrl.searchParams.has('p')).toBe(false);

    expect(wrapper.text()).toContain('apiKeyAuthentication');
    expect(wrapper.text()).toContain('songLyrics');
    expect(wrapper.emitted('probed')).toEqual([
      [
        {
          serverUrl: 'http://localhost:4533',
          extensions: [
            { name: 'apiKeyAuthentication', versions: [1] },
            { name: 'songLyrics', versions: [1] },
          ],
        },
      ],
    ]);
    expect(connection.isConnected.value).toBe(false);
  });

  it('verifies ping, getUser, and tokenInfo in API Key mode before persisting session', async () => {
    const storage = createMemoryStorage();
    const user = makeUser({ username: 'alice', adminRole: true });
    const pingEnvelope = makeSubsonicOkEnvelope();
    const fake = createFakeFetch([
      makeJsonResponse(pingEnvelope),
      makeJsonResponse(makeSubsonicOkEnvelope({ user })),
      makeJsonResponse(
        makeSubsonicOkEnvelope({ tokenInfo: { username: 'alice' } }),
      ),
    ]);
    const connection = createConnectionStore({ storage, fetch: fake.fetch });

    const wrapper = mount(AuthBay, {
      props: { connection },
    });

    await wrapper.get('#auth-server-url').setValue('https://music.example.com/');
    await wrapper.get('#auth-api-key').setValue('my-secret-api-key');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(fake.requests).toHaveLength(3);
    expect(new URL(fake.requests[0].url).pathname).toBe('/rest/ping');
    expect(new URL(fake.requests[1].url).pathname).toBe('/rest/getUser');
    expect(new URL(fake.requests[2].url).pathname).toBe('/rest/tokenInfo');

    for (const req of fake.requests) {
      const params = new URL(req.url).searchParams;
      expect(params.get('apiKey')).toBe('my-secret-api-key');
      expect(params.has('u')).toBe(false);
      expect(params.has('t')).toBe(false);
    }

    expect(connection.isConnected.value).toBe(true);
    expect(connection.serverUrl.value).toBe('https://music.example.com');
    expect(connection.auth.value).toEqual({
      mode: 'apiKey',
      apiKey: 'my-secret-api-key',
    });

    const persistedRaw = storage.getItem(CONNECTION_STORAGE_KEY);
    expect(persistedRaw).not.toBeNull();
    expect(JSON.parse(persistedRaw!)).toMatchObject({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'my-secret-api-key' },
    });

    expect(wrapper.emitted('connected')).toEqual([
      [
        {
          server: pingEnvelope['subsonic-response'],
          user,
          tokenInfo: { username: 'alice' },
        },
      ],
    ]);

    const disconnectBtn = wrapper
      .findAll('button')
      .find((btn) => btn.text().includes('Disconnect'));
    expect(disconnectBtn).toBeDefined();
    expect(wrapper.text()).toContain('https://music.example.com');
    expect(wrapper.text()).toContain('API Key');
  });

  it('verifies ping and getUser in Salted MD5 mode without calling tokenInfo', async () => {
    const storage = createMemoryStorage();
    const user = makeUser({ username: 'bob' });
    const pingEnvelope = makeSubsonicOkEnvelope();
    const fake = createFakeFetch([
      makeJsonResponse(pingEnvelope),
      makeJsonResponse(makeSubsonicOkEnvelope({ user })),
    ]);
    const connection = createConnectionStore({
      storage,
      fetch: fake.fetch,
      saltGenerator: () => 'fixedsalt',
    });

    const wrapper = mount(AuthBay, {
      props: { connection },
    });

    const md5Button = wrapper
      .findAll('button')
      .find((btn) => btn.text().includes('Salted MD5'));
    expect(md5Button).toBeDefined();
    await md5Button!.trigger('click');

    await wrapper.get('#auth-server-url').setValue('http://localhost:4533');
    await wrapper.get('#auth-username').setValue('bob');
    await wrapper.get('#auth-password').setValue('hunter2');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(fake.requests).toHaveLength(2);
    expect(new URL(fake.requests[0].url).pathname).toBe('/rest/ping');
    expect(new URL(fake.requests[1].url).pathname).toBe('/rest/getUser');

    for (const req of fake.requests) {
      const params = new URL(req.url).searchParams;
      expect(params.get('u')).toBe('bob');
      expect(params.get('s')).toBe('fixedsalt');
      expect(params.get('t')).toMatch(/^[a-f0-9]{32}$/);
      expect(params.has('p')).toBe(false);
      expect(params.has('apiKey')).toBe(false);
    }

    expect(connection.isConnected.value).toBe(true);
    expect(connection.auth.value).toEqual({
      mode: 'token',
      username: 'bob',
      password: 'hunter2',
    });

    expect(wrapper.emitted('connected')).toEqual([
      [
        {
          server: pingEnvelope['subsonic-response'],
          user,
          tokenInfo: null,
        },
      ],
    ]);
  });

  it.each([
    {
      code: 40,
      serverMessage: 'Wrong username or password',
      expectedDiagnostic: 'Error 40 — Wrong username or password',
    },
    {
      code: 44,
      serverMessage: 'API key invalid',
      expectedDiagnostic: 'Error 44 — Invalid or revoked API key',
    },
    {
      code: 42,
      serverMessage: 'Token auth disabled',
      expectedDiagnostic: 'Error 42 — Authentication method not supported',
    },
    {
      code: 43,
      serverMessage: 'Multiple auth mechanisms',
      expectedDiagnostic: 'Error 43 — Conflicting authentication parameters',
    },
  ])(
    'shows inline role=alert diagnostic for Subsonic error $code without persisting session',
    async ({ code, serverMessage, expectedDiagnostic }) => {
      const storage = createMemoryStorage();
      const fake = createFakeFetch([
        makeJsonResponse(makeSubsonicErrorEnvelope(code, serverMessage)),
      ]);
      const connection = createConnectionStore({ storage, fetch: fake.fetch });

      const wrapper = mount(AuthBay, {
        props: { connection },
      });

      await wrapper.get('#auth-server-url').setValue('http://localhost:4533');
      await wrapper.get('#auth-api-key').setValue('bad-key');
      await wrapper.get('form').trigger('submit');
      await flushPromises();

      const alert = wrapper.get('[role="alert"]');
      expect(alert.text()).toContain(expectedDiagnostic);
      expect(alert.text()).toContain(serverMessage);
      expect(connection.isConnected.value).toBe(false);
      expect(storage.getItem(CONNECTION_STORAGE_KEY)).toBeNull();
      expect(wrapper.emitted('connected')).toBeUndefined();
    },
  );

  it('shows network/CORS alert when fetch rejects without persisting session', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([new TypeError('Failed to fetch')]);
    const connection = createConnectionStore({ storage, fetch: fake.fetch });

    const wrapper = mount(AuthBay, {
      props: { connection },
    });

    await wrapper.get('#auth-server-url').setValue('http://localhost:4533');
    await wrapper.get('#auth-api-key').setValue('secret');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    const alert = wrapper.get('[role="alert"]');
    expect(alert.text()).toContain(
      'Network or CORS error — unable to reach http://localhost:4533',
    );
    expect(connection.isConnected.value).toBe(false);
    expect(storage.getItem(CONNECTION_STORAGE_KEY)).toBeNull();
    expect(wrapper.emitted('connected')).toBeUndefined();
  });

  it('rejects invalid non-HTTP(S) and empty URLs locally with zero fetch calls', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch();
    const connection = createConnectionStore({ storage, fetch: fake.fetch });

    const wrapper = mount(AuthBay, {
      props: { connection },
    });

    await wrapper.get('#auth-server-url').setValue('javascript:alert(1)');
    const probeButton = wrapper
      .findAll('button')
      .find((btn) => btn.text().includes('Probe Server'));
    await probeButton!.trigger('click');
    await flushPromises();

    expect(fake.requests).toHaveLength(0);
    expect(wrapper.get('[role="alert"]').text()).toContain('http:// or https://');

    await wrapper.get('#auth-server-url').setValue('   ');
    await wrapper.get('#auth-api-key').setValue('secret');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(fake.requests).toHaveLength(0);
    expect(wrapper.get('[role="alert"]').text()).toContain('http:// or https://');
    expect(connection.isConnected.value).toBe(false);
  });

  it('disconnects, wipes persisted storage, clears secrets, and emits disconnected', async () => {
    const storage = createMemoryStorage({
      [CONNECTION_STORAGE_KEY]: JSON.stringify({
        serverUrl: 'http://localhost:4533',
        auth: { mode: 'apiKey', apiKey: 'stored-secret-key' },
      }),
    });
    const connection = createConnectionStore({ storage });
    expect(connection.isConnected.value).toBe(true);

    const wrapper = mount(AuthBay, {
      props: { connection },
    });

    const disconnectButton = wrapper
      .findAll('button')
      .find((btn) => btn.text().includes('Disconnect'));
    expect(disconnectButton).toBeDefined();

    await disconnectButton!.trigger('click');
    await flushPromises();

    expect(connection.isConnected.value).toBe(false);
    expect(storage.getItem(CONNECTION_STORAGE_KEY)).toBeNull();
    expect(wrapper.emitted('disconnected')).toEqual([[]]);

    const keyInput = wrapper.find('#auth-api-key');
    expect(keyInput.exists()).toBe(true);
    expect((keyInput.element as HTMLInputElement).value).toBe('');
  });

  it('does not persist credentials or connect when ping succeeds and getUser fails with a Subsonic error', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(
        makeSubsonicErrorEnvelope(40, 'User lookup rejected'),
      ),
    ]);
    const connection = createConnectionStore({ storage, fetch: fake.fetch });

    const wrapper = mount(AuthBay, {
      props: { connection },
    });

    await wrapper.get('#auth-server-url').setValue('http://localhost:4533');
    await wrapper.get('#auth-api-key').setValue('partial-key');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(fake.requests.map((r) => new URL(r.url).pathname)).toEqual([
      '/rest/ping',
      '/rest/getUser',
    ]);
    expect(connection.isConnected.value).toBe(false);
    expect(storage.getItem(CONNECTION_STORAGE_KEY)).toBeNull();
    expect(wrapper.emitted('connected')).toBeUndefined();
    const alert = wrapper.get('[role="alert"]');
    expect(alert.text()).toContain('Error 40 — Wrong username or password');
    expect(alert.text()).toContain('User lookup rejected');
  });

  it('renders Subsonic response validation errors verbatim and omits trailing v when probed extension has no versions', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          openSubsonicExtensions: [
            makeOpenSubsonicExtension({ name: 'songLyrics', versions: [] }),
          ],
        }),
      ),
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({})),
    ]);
    const connection = createConnectionStore({ storage, fetch: fake.fetch });

    const wrapper = mount(AuthBay, {
      props: { connection },
    });

    await wrapper.get('#auth-server-url').setValue('http://localhost:4533');
    const probeButton = wrapper
      .findAll('button')
      .find((btn) => btn.text().includes('Probe Server'));
    await probeButton!.trigger('click');
    await flushPromises();

    const probeBadge = wrapper.get('.din-alert--ok .din-badge');
    expect(probeBadge.text()).toBe('songLyrics');

    await wrapper.get('#auth-api-key').setValue('test-key');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    const alert = wrapper.get('[role="alert"]');
    expect(alert.text()).toContain("Subsonic response for getUser missing 'user'");
    expect(alert.text()).not.toContain('Network or CORS error');
    expect(connection.isConnected.value).toBe(false);
  });

  it('aborts in-flight Connect requests on unmount and never persists credentials if fetch resolves afterward', async () => {
    const storage = createMemoryStorage();
    const requestedPaths: string[] = [];
    const capturedSignals: Array<AbortSignal | undefined> = [];
    let resolvePing!: (response: Response) => void;

    const deferredFetch: typeof globalThis.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedPaths.push(new URL(url).pathname);
      capturedSignals.push(init?.signal ?? undefined);
      return new Promise<Response>((resolve) => {
        resolvePing = resolve;
      });
    };

    const connection = createConnectionStore({
      storage,
      fetch: deferredFetch,
    });

    const wrapper = mount(AuthBay, {
      props: { connection },
    });

    await wrapper.get('#auth-server-url').setValue('http://localhost:4533');
    await wrapper.get('#auth-api-key').setValue('in-flight-secret-key');
    await wrapper.get('form').trigger('submit');

    expect(requestedPaths).toEqual(['/rest/ping']);
    expect(capturedSignals[0]).toBeDefined();
    expect(capturedSignals[0]?.aborted).toBe(false);

    wrapper.unmount();

    expect(capturedSignals[0]?.aborted).toBe(true);

    // Even if the underlying fetch resolves after unmount, stale guards prevent committing credentials.
    resolvePing(makeJsonResponse(makeSubsonicOkEnvelope()));
    await flushPromises();

    expect(requestedPaths).toEqual(['/rest/ping']);
    expect(connection.isConnected.value).toBe(false);
    expect(storage.getItem(CONNECTION_STORAGE_KEY)).toBeNull();
    expect(wrapper.emitted('connected')).toBeUndefined();
  });
});
