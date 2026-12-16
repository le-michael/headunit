import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { SESSION_STORAGE_KEY, createConnectionStore } from '../../state/connection';
import {
  createFakeFetch,
  createMemoryStorage,
  makeJsonResponse,
  makeSubsonicErrorEnvelope,
  makeSubsonicOkEnvelope,
  makeUser,
} from '../../test/fixtures';
import LoginScreen from '../LoginScreen.vue';

function createDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function parseRelativeUrl(rawUrl: string): URL {
  expect(rawUrl.startsWith('/rest/')).toBe(true);
  return new URL(rawUrl, 'http://localhost');
}

describe('LoginScreen', () => {
  it('validates empty or whitespace-only username and empty password without making HTTP requests', async () => {
    const fake = createFakeFetch();
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });

    const wrapper = mount(LoginScreen, {
      props: { connection },
    });

    try {
      await wrapper.get('form').trigger('submit');
      expect(wrapper.get('[role="alert"]').text()).toBe('Enter your username.');
      expect(fake.requests).toHaveLength(0);

      await wrapper.get('#login-username').setValue('   ');
      await wrapper.get('#login-password').setValue('secret');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.get('[role="alert"]').text()).toBe('Enter your username.');
      expect(fake.requests).toHaveLength(0);

      await wrapper.get('#login-username').setValue('alice');
      await wrapper.get('#login-password').setValue('');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.get('[role="alert"]').text()).toBe('Enter your password.');
      expect(fake.requests).toHaveLength(0);
    } finally {
      wrapper.unmount();
    }
  });

  it('accepts whitespace-only and leading/trailing-space passwords verbatim without trimming', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({ user: makeUser({ username: 'alice' }) })),
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({ user: makeUser({ username: 'bob' }) })),
    ]);
    const connection = createConnectionStore({
      storage,
      fetch: fake.fetch,
      saltGenerator: () => 'salt000001',
    });

    const wrapper = mount(LoginScreen, {
      props: { connection },
    });

    try {
      // Whitespace-only password is valid and passed verbatim.
      await wrapper.get('#login-username').setValue('alice');
      await wrapper.get('#login-password').setValue('   ');
      await wrapper.get('form').trigger('submit');
      await flushPromises();

      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(connection.isAuthenticated.value).toBe(true);
      expect(connection.auth.value).toEqual({
        username: 'alice',
        password: '   ',
      });

      // Leading/trailing-space password is preserved verbatim (never trimmed).
      connection.signOut();
      await wrapper.get('#login-username').setValue('bob');
      await wrapper.get('#login-password').setValue('  pass with spaces  ');
      await wrapper.get('form').trigger('submit');
      await flushPromises();

      expect(connection.auth.value).toEqual({
        username: 'bob',
        password: '  pass with spaces  ',
      });
      // md5('  pass with spaces  ' + 'salt000001') === '087eeb06c523363b597a1b6460d76f82'
      // (whereas trimmed 'pass with spaces' + 'salt000001' would be '73011a306bea7d3588e42e4de10c9271')
      const pingUrl = parseRelativeUrl(fake.requests[2].url);
      expect(pingUrl.searchParams.get('t')).toBe('087eeb06c523363b597a1b6460d76f82');
    } finally {
      wrapper.unmount();
    }
  });

  it('verifies credentials via ping + getUser, trims username, persists canonical username, and emits signed-in', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          user: makeUser({ username: 'AliceCanonical' }),
        }),
      ),
    ]);
    const connection = createConnectionStore({
      storage,
      fetch: fake.fetch,
    });

    const wrapper = mount(LoginScreen, {
      props: { connection },
    });

    try {
      await wrapper.get('#login-username').setValue('  alice  ');
      await wrapper.get('#login-password').setValue('secret');
      await wrapper.get('form').trigger('submit');
      await flushPromises();

      expect(fake.requests).toHaveLength(2);
      const pingUrl = parseRelativeUrl(fake.requests[0].url);
      expect(pingUrl.pathname).toBe('/rest/ping');
      expect(pingUrl.searchParams.get('u')).toBe('alice');

      const getUserUrl = parseRelativeUrl(fake.requests[1].url);
      expect(getUserUrl.pathname).toBe('/rest/getUser');
      expect(getUserUrl.searchParams.get('username')).toBe('alice');

      expect(connection.isAuthenticated.value).toBe(true);
      expect(connection.username.value).toBe('AliceCanonical');
      expect(JSON.parse(storage.getItem(SESSION_STORAGE_KEY) ?? 'null')).toEqual({
        username: 'AliceCanonical',
        password: 'secret',
      });
      expect(wrapper.emitted('signed-in')).toEqual([
        [{ user: makeUser({ username: 'AliceCanonical' }) }],
      ]);
    } finally {
      wrapper.unmount();
    }
  });

  it('shows friendly error copy without protocol jargon for Subsonic error 40 and network failures', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicErrorEnvelope(40, 'Wrong username or password')),
      new TypeError('Failed to fetch'),
    ]);
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });

    const wrapper = mount(LoginScreen, {
      props: { connection },
    });

    try {
      await wrapper.get('#login-username').setValue('alice');
      await wrapper.get('#login-password').setValue('wrong');
      await wrapper.get('form').trigger('submit');
      await flushPromises();

      const authAlertText = wrapper.get('[role="alert"]').text();
      expect(authAlertText).toBe('Incorrect username or password.');
      expect(authAlertText).not.toContain('40');
      expect(authAlertText).not.toMatch(/subsonic/i);
      expect(connection.isAuthenticated.value).toBe(false);

      await wrapper.get('#login-password').setValue('secret');
      await wrapper.get('form').trigger('submit');
      await flushPromises();

      const netAlertText = wrapper.get('[role="alert"]').text();
      expect(netAlertText).toBe('Unable to sign in right now. Please try again.');
      expect(netAlertText).not.toContain('Failed to fetch');
      expect(connection.isAuthenticated.value).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it('aborts in-flight sign-in requests on unmount without mutating session', async () => {
    const deferredPing = createDeferred<Response>();
    let capturedSignal: AbortSignal | undefined;

    const trackingFetch: typeof globalThis.fetch = (_input, init) => {
      capturedSignal = init?.signal ?? undefined;
      return deferredPing.promise;
    };
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: trackingFetch,
    });

    const wrapper = mount(LoginScreen, {
      props: { connection },
    });

    await wrapper.get('#login-username').setValue('alice');
    await wrapper.get('#login-password').setValue('secret');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(capturedSignal).toBeDefined();
    expect(capturedSignal!.aborted).toBe(false);

    wrapper.unmount();
    expect(capturedSignal!.aborted).toBe(true);

    deferredPing.resolve(makeJsonResponse(makeSubsonicOkEnvelope()));
    await flushPromises();
    expect(connection.isAuthenticated.value).toBe(false);
  });

  it('aborts prior in-flight sign-in attempt when a newer submission starts', async () => {
    const firstPing = createDeferred<Response>();
    const signals: AbortSignal[] = [];

    const trackingFetch: typeof globalThis.fetch = (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const pathname = parseRelativeUrl(url).pathname;

      if (init?.signal) {
        signals.push(init.signal);
      }

      if (signals.length === 1) {
        return firstPing.promise;
      }
      if (pathname === '/rest/ping') {
        return Promise.resolve(makeJsonResponse(makeSubsonicOkEnvelope()));
      }
      if (pathname === '/rest/getUser') {
        return Promise.resolve(
          makeJsonResponse(
            makeSubsonicOkEnvelope({
              user: makeUser({ username: 'bob' }),
            }),
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected request to ${pathname}`));
    };

    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: trackingFetch,
    });

    const wrapper = mount(LoginScreen, {
      props: { connection },
    });

    try {
      await wrapper.get('#login-username').setValue('alice');
      await wrapper.get('#login-password').setValue('first');
      await wrapper.get('form').trigger('submit');
      await flushPromises();

      expect(signals).toHaveLength(1);
      expect(signals[0].aborted).toBe(false);

      // Re-submit while disabled check: trigger submit directly on form with updated credentials
      // (simulates programmatic or race re-submit while first request is pending).
      await wrapper.get('#login-username').setValue('bob');
      await wrapper.get('#login-password').setValue('second');
      await wrapper.get('form').trigger('submit');
      await flushPromises();

      expect(signals[0].aborted).toBe(true);
      expect(connection.isAuthenticated.value).toBe(true);
      expect(connection.username.value).toBe('bob');

      // Settling the aborted first attempt with an error must not overwrite state.
      firstPing.reject(new TypeError('Aborted late'));
      await flushPromises();
      expect(connection.isAuthenticated.value).toBe(true);
      expect(connection.username.value).toBe('bob');
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });
});
