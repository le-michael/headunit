import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import App from '../App.vue';
import {
  CONNECTION_STORAGE_KEY,
  createConnectionStore,
} from '../state/connection';
import {
  createFakeFetch,
  createMemoryStorage,
  makeJsonResponse,
  makeOpenSubsonicExtension,
  makeScanStatus,
  makeSubsonicOkEnvelope,
  makeUser,
} from '../test/fixtures';

describe('App', () => {
  it('switches deck modes via click and ArrowRight and toggles the inspector drawer while preserving landmarks', async () => {
    const fake = createFakeFetch();
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });

    const wrapper = mount(App, {
      props: { connection },
      attachTo: document.body,
    });

    try {
      expect(wrapper.get('header h1').text()).toBe('Headunit');

      const main = wrapper.get('main');
      expect(main.attributes('role')).toBeUndefined();

      const libraryTab = wrapper.get('#tab-library');
      const searchTab = wrapper.get('#tab-search');
      const queueTab = wrapper.get('#tab-queue');

      expect(libraryTab.attributes('aria-selected')).toBe('true');
      expect(searchTab.attributes('aria-selected')).toBe('false');
      expect(queueTab.attributes('aria-selected')).toBe('false');
      expect(main.find('[role="tabpanel"]').attributes('id')).toBe('panel-library');
      expect(main.text()).toContain('LIBRARY VIEWPORT');

      await searchTab.trigger('click');

      expect(libraryTab.attributes('aria-selected')).toBe('false');
      expect(searchTab.attributes('aria-selected')).toBe('true');
      expect(queueTab.attributes('aria-selected')).toBe('false');
      expect(main.find('[role="tabpanel"]').attributes('id')).toBe('panel-search');
      expect(main.text()).toContain('SEARCH3 VIEWPORT');

      await searchTab.trigger('keydown', { key: 'ArrowRight' });
      await flushPromises();

      expect(searchTab.attributes('aria-selected')).toBe('false');
      expect(queueTab.attributes('aria-selected')).toBe('true');
      expect(main.find('[role="tabpanel"]').attributes('id')).toBe('panel-queue');
      expect(main.text()).toContain('PLAYBACK QUEUE');
      expect(document.activeElement).toBe(queueTab.element);

      const inspectorToggle = wrapper.get(
        'button[aria-controls="headunit-inspector-drawer"]',
      );
      expect(inspectorToggle.attributes('aria-pressed')).toBe('false');
      expect(inspectorToggle.attributes('aria-expanded')).toBe('false');
      expect(wrapper.find('#headunit-inspector-drawer').exists()).toBe(false);

      await inspectorToggle.trigger('click');

      expect(inspectorToggle.attributes('aria-pressed')).toBe('true');
      expect(inspectorToggle.attributes('aria-expanded')).toBe('true');
      const drawer = wrapper.get('#headunit-inspector-drawer');
      expect(drawer.attributes('aria-label')).toBe('API Inspector');
      expect(drawer.text()).toContain('API INSPECTOR // STANDBY');
      expect(drawer.text()).toContain('0 RECORDED CALLS');
    } finally {
      wrapper.unmount();
    }
  });

  it('connects via AuthBay, hydrates StatusVfd without duplicate auth calls, and resets on Disconnect', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          user: makeUser({
            username: 'alice',
            adminRole: true,
            streamRole: true,
          }),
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
            makeOpenSubsonicExtension({
              name: 'apiKeyAuthentication',
              versions: [1],
            }),
          ],
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({
            scanning: false,
            count: 128,
            lastScan: '2026-02-01T12:00:00Z',
          }),
        }),
      ),
    ]);
    const connection = createConnectionStore({
      storage,
      fetch: fake.fetch,
    });

    const wrapper = mount(App, {
      props: { connection },
    });

    try {
      const vfd = wrapper.get('section[aria-label="Server and scan status"]');
      expect(vfd.text()).toContain('OFFLINE');
      expect(vfd.find('.led--off').exists()).toBe(true);

      await wrapper.get('#auth-server-url').setValue('https://music.example.com/');
      await wrapper.get('#auth-api-key').setValue('test-api-key');
      await wrapper.get('section[aria-label="Connection and Authentication"] form').trigger('submit');
      await flushPromises();

      const requestedPaths = fake.requests.map(
        (req) => new URL(req.url).pathname,
      );
      expect(requestedPaths).toEqual([
        '/rest/ping',
        '/rest/getUser',
        '/rest/tokenInfo',
        '/rest/getOpenSubsonicExtensions',
        '/rest/getScanStatus',
      ]);

      expect(connection.isConnected.value).toBe(true);
      expect(storage.getItem(CONNECTION_STORAGE_KEY)).not.toBeNull();

      expect(vfd.find('.led--online').exists()).toBe(true);
      expect(vfd.text()).toContain('ONLINE');
      expect(vfd.text()).toContain('alice');
      expect(vfd.text()).toContain('TOKEN: alice-key');
      expect(vfd.text()).toContain('ADMIN');
      expect(vfd.text()).toContain('STREAM');
      expect(vfd.text()).toContain('128 tracks');
      expect(vfd.text()).toContain('apiKeyAuthentication v1');

      const inspectorToggle = wrapper.get(
        'button[aria-controls="headunit-inspector-drawer"]',
      );
      expect(inspectorToggle.text()).toContain('5');

      const disconnectButton = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Disconnect');
      expect(disconnectButton).toBeDefined();
      await disconnectButton!.trigger('click');
      await flushPromises();

      expect(connection.isConnected.value).toBe(false);
      expect(storage.getItem(CONNECTION_STORAGE_KEY)).toBeNull();
      expect(vfd.find('.led--off').exists()).toBe(true);
      expect(vfd.text()).toContain('OFFLINE');
      expect(vfd.text()).toContain('NOT AUTHENTICATED');
      expect(fake.requests).toHaveLength(5);
    } finally {
      wrapper.unmount();
    }
  });

  it('reuses probed extensions on connect and resets StatusVfd EXTENSIONS to STANDBY on disconnect', async () => {
    const storage = createMemoryStorage();
    const fake = createFakeFetch([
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
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          user: makeUser({ username: 'alice', streamRole: true }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          tokenInfo: { username: 'alice-key' },
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 64 }),
        }),
      ),
    ]);
    const connection = createConnectionStore({
      storage,
      fetch: fake.fetch,
    });

    const wrapper = mount(App, {
      props: { connection },
    });

    try {
      await wrapper.get('#auth-server-url').setValue('https://music.example.com/');
      const probeButton = wrapper
        .findAll('button')
        .find((btn) => btn.text().includes('Probe Server'));
      expect(probeButton).toBeDefined();
      await probeButton!.trigger('click');
      await flushPromises();

      await wrapper.get('#auth-api-key').setValue('test-api-key');
      await wrapper
        .get('section[aria-label="Connection and Authentication"] form')
        .trigger('submit');
      await flushPromises();

      const requestedPaths = fake.requests.map(
        (req) => new URL(req.url).pathname,
      );
      expect(requestedPaths).toEqual([
        '/rest/getOpenSubsonicExtensions',
        '/rest/ping',
        '/rest/getUser',
        '/rest/tokenInfo',
        '/rest/getScanStatus',
      ]);

      const vfd = wrapper.get('section[aria-label="Server and scan status"]');
      const extensionsCell = vfd
        .findAll('.vfd-cell')
        .find((cell) => cell.text().includes('EXTENSIONS'));
      expect(extensionsCell).toBeDefined();
      expect(extensionsCell!.text()).toContain('apiKeyAuthentication v1');

      const disconnectButton = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Disconnect');
      expect(disconnectButton).toBeDefined();
      await disconnectButton!.trigger('click');
      await flushPromises();

      expect(connection.isConnected.value).toBe(false);
      expect(extensionsCell!.text()).toContain('STANDBY');
      expect(extensionsCell!.text()).not.toContain('apiKeyAuthentication');
      expect(fake.requests).toHaveLength(5);
    } finally {
      wrapper.unmount();
    }
  });
});
