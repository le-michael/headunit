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
      expect(wrapper.text()).not.toContain('HU-9000');
      expect(wrapper.text()).not.toContain('NO DISC');

      // Disconnected initial load opens the Server Connection modal automatically.
      const dialog = wrapper.get('[role="dialog"]');
      expect(dialog.attributes('aria-modal')).toBe('true');
      expect(dialog.attributes('aria-label')).toBe('Server Connection');

      // Escape dismisses the modal so the user can inspect the shell.
      await dialog.trigger('keydown', { key: 'Escape' });
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);

      const main = wrapper.get('main');
      expect(main.attributes('role')).toBeUndefined();

      const libraryTab = wrapper.get('#tab-library');
      const searchTab = wrapper.get('#tab-search');
      const queueTab = wrapper.get('#tab-queue');

      expect(libraryTab.attributes('aria-selected')).toBe('true');
      expect(searchTab.attributes('aria-selected')).toBe('false');
      expect(queueTab.attributes('aria-selected')).toBe('false');
      expect(main.find('[role="tabpanel"]').attributes('id')).toBe(
        'panel-library',
      );
      expect(main.text()).toContain('Library');

      await searchTab.trigger('click');

      expect(libraryTab.attributes('aria-selected')).toBe('false');
      expect(searchTab.attributes('aria-selected')).toBe('true');
      expect(queueTab.attributes('aria-selected')).toBe('false');
      expect(main.find('[role="tabpanel"]').attributes('id')).toBe(
        'panel-search',
      );
      expect(main.text()).toContain('Search');

      await searchTab.trigger('keydown', { key: 'ArrowRight' });
      await flushPromises();

      expect(searchTab.attributes('aria-selected')).toBe('false');
      expect(queueTab.attributes('aria-selected')).toBe('true');
      expect(main.find('[role="tabpanel"]').attributes('id')).toBe(
        'panel-queue',
      );
      expect(main.text()).toContain('Playlist Queue');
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
      expect(drawer.text()).toContain('API Inspector');
      expect(drawer.text()).toContain('0 calls');
    } finally {
      wrapper.unmount();
    }
  });

  it('dismisses and re-opens the Connection modal via header button and close button', async () => {
    const fake = createFakeFetch();
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });

    const wrapper = mount(App, {
      props: { connection },
    });

    try {
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);

      await wrapper.get('button[aria-label="Close"]').trigger('click');
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);

      const headerConnButton = wrapper.get(
        'button[aria-controls="headunit-connection-dialog"]',
      );
      expect(headerConnButton.text()).toBe('Connect');

      await headerConnButton.trigger('click');
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    } finally {
      wrapper.unmount();
    }
  });

  it('connects via modal AuthBay (auto-closing), hydrates StatusVfd, and re-opens modal on Disconnect', async () => {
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

      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
      await wrapper
        .get('#auth-server-url')
        .setValue('https://music.example.com/');
      await wrapper.get('#auth-api-key').setValue('test-api-key');
      await wrapper
        .get('section[aria-label="Connection and Authentication"] form')
        .trigger('submit');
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
      // Modal auto-closes upon successful connection.
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);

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

      // Re-open Connection modal via header button to inspect/disconnect.
      const headerConnButton = wrapper.get(
        'button[aria-controls="headunit-connection-dialog"]',
      );
      expect(headerConnButton.text()).toBe('Connection');
      await headerConnButton.trigger('click');

      const dialog = wrapper.get('[role="dialog"]');
      expect(dialog.text()).toContain('https://music.example.com');

      const disconnectButton = dialog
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
      // Modal remains open on disconnect so the user can reconnect cleanly.
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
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
      await wrapper
        .get('#auth-server-url')
        .setValue('https://music.example.com/');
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

      await wrapper
        .get('button[aria-controls="headunit-connection-dialog"]')
        .trigger('click');

      const disconnectButton = wrapper
        .get('[role="dialog"]')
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

  it('starts with modal closed when hydrated connected and opens modal when connection disconnects', async () => {
    const storage = createMemoryStorage({
      [CONNECTION_STORAGE_KEY]: JSON.stringify({
        serverUrl: 'https://music.example.com',
        auth: { mode: 'apiKey', apiKey: 'hydrated-api-key' },
      }),
    });
    const fake = createFakeFetch([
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
          openSubsonicExtensions: [makeOpenSubsonicExtension()],
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          scanStatus: makeScanStatus({ scanning: false, count: 42 }),
        }),
      ),
    ]);
    const connection = createConnectionStore({
      storage,
      fetch: fake.fetch,
    });
    expect(connection.isConnected.value).toBe(true);

    const wrapper = mount(App, {
      props: { connection },
    });

    try {
      await flushPromises();

      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      const headerConnButton = wrapper.get(
        'button[aria-controls="headunit-connection-dialog"]',
      );
      expect(headerConnButton.text()).toBe('Connection');
      expect(headerConnButton.attributes('aria-expanded')).toBe('false');

      connection.disconnect();
      await flushPromises();

      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
      expect(headerConnButton.text()).toBe('Connect');
      expect(headerConnButton.attributes('aria-expanded')).toBe('true');
    } finally {
      wrapper.unmount();
    }
  });

  it('keeps modal open when clicking inside .din-modal and dismisses it when clicking .din-modal-backdrop', async () => {
    const fake = createFakeFetch();
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });

    const wrapper = mount(App, {
      props: { connection },
    });

    try {
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);

      await wrapper.get('.din-modal').trigger('click');
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);

      await wrapper.get('.din-modal-title').trigger('click');
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);

      await wrapper.get('.din-modal-backdrop').trigger('click');
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it('closes the open modal when Escape is dispatched on window', async () => {
    const fake = createFakeFetch();
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });

    const wrapper = mount(App, {
      props: { connection },
    });

    try {
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await flushPromises();

      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it('moves focus into the dialog on open, marks background chassis inert, and restores focus to trigger on close', async () => {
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
      await flushPromises();

      const chassisContainer = wrapper.get('.din-stage').element.parentElement;
      expect(chassisContainer).not.toBeNull();
      expect(chassisContainer!.hasAttribute('inert')).toBe(true);

      const dialog = wrapper.get('#headunit-connection-dialog');
      expect(document.activeElement).toBe(dialog.element);

      await wrapper.get('button[aria-label="Close"]').trigger('click');
      await flushPromises();

      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(chassisContainer!.hasAttribute('inert')).toBe(false);

      const triggerButton = wrapper.get(
        'button[aria-controls="headunit-connection-dialog"]',
      );
      expect(document.activeElement).toBe(triggerButton.element);

      await triggerButton.trigger('click');
      await flushPromises();

      const reopenedDialog = wrapper.get('#headunit-connection-dialog');
      expect(chassisContainer!.hasAttribute('inert')).toBe(true);
      expect(document.activeElement).toBe(reopenedDialog.element);
    } finally {
      wrapper.unmount();
    }
  });
});
