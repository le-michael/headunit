import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App.vue';
import {
  CONNECTION_STORAGE_KEY,
  createConnectionStore,
} from '../state/connection';
import { createPlayerStore } from '../state/player';
import {
  createFakeFetch,
  createMemoryStorage,
  makeAlbum,
  makeAlbumWithSongs,
  makeArtist,
  makeArtistWithAlbums,
  makeChild,
  makeJsonResponse,
  makeOpenSubsonicExtension,
  makeScanStatus,
  makeSearchResult3,
  makeSubsonicOkEnvelope,
  makeUser,
  type RecordedRequest,
} from '../test/fixtures';
import {
  createFakeAudioContextCtor,
  createFakeCanvasContext,
  createFakeVisualizerPlugin,
  createManualRafController,
} from '../test/visualizerFixtures';
import { createVisualizerRegistry } from '../visualizers/registry';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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

function createRoutingFakeFetch(
  overrides: Record<
    string,
    (req: RecordedRequest) => Response | Promise<Response>
  > = {},
) {
  return createFakeFetch((req) => {
    const pathname = new URL(req.url).pathname;
    if (pathname in overrides) {
      return overrides[pathname](req);
    }

    switch (pathname) {
      case '/rest/ping':
        return makeJsonResponse(makeSubsonicOkEnvelope());
      case '/rest/getUser':
        return makeJsonResponse(
          makeSubsonicOkEnvelope({
            user: makeUser({
              username: 'alice',
              adminRole: true,
              streamRole: true,
            }),
          }),
        );
      case '/rest/tokenInfo':
        return makeJsonResponse(
          makeSubsonicOkEnvelope({
            tokenInfo: { username: 'alice-key' },
          }),
        );
      case '/rest/getOpenSubsonicExtensions':
        return makeJsonResponse(
          makeSubsonicOkEnvelope({
            openSubsonicExtensions: [
              makeOpenSubsonicExtension({
                name: 'apiKeyAuthentication',
                versions: [1],
              }),
            ],
          }),
        );
      case '/rest/getScanStatus':
        return makeJsonResponse(
          makeSubsonicOkEnvelope({
            scanStatus: makeScanStatus({
              scanning: false,
              count: 128,
              lastScan: '2026-02-01T12:00:00Z',
            }),
          }),
        );
      case '/rest/getAlbumList2':
        return makeJsonResponse(
          makeSubsonicOkEnvelope({
            albumList2: { album: [makeAlbum()] },
          }),
        );
      default:
        throw new Error(`Unexpected request to ${req.method} ${req.url}`);
    }
  });
}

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
      const dialog = wrapper.get('#headunit-connection-dialog');
      expect(
        dialog.find('section[aria-label="Server and scan status"]').exists(),
      ).toBe(true);
      expect(
        wrapper
          .get('.din-chassis')
          .find('section[aria-label="Server and scan status"]')
          .exists(),
      ).toBe(false);

      await wrapper.get('button[aria-label="Close"]').trigger('click');
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(
        wrapper.find('section[aria-label="Server and scan status"]').exists(),
      ).toBe(false);

      const headerConnButton = wrapper.get(
        'button[aria-controls="headunit-connection-dialog"]',
      );
      expect(headerConnButton.text()).toBe('Connect');

      await headerConnButton.trigger('click');
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
      expect(
        wrapper
          .get('#headunit-connection-dialog')
          .find('section[aria-label="Server and scan status"]')
          .exists(),
      ).toBe(true);
    } finally {
      wrapper.unmount();
    }
  });

  it('connects via modal AuthBay (auto-closing), hydrates modal StatusVfd on open, and resets on Disconnect', async () => {
    const storage = createMemoryStorage();
    const fake = createRoutingFakeFetch();
    const connection = createConnectionStore({
      storage,
      fetch: fake.fetch,
    });

    const wrapper = mount(App, {
      props: { connection },
    });

    try {
      const initialDialog = wrapper.get('#headunit-connection-dialog');
      const initialVfd = initialDialog.get(
        'section[aria-label="Server and scan status"]',
      );
      expect(initialVfd.text()).toContain('OFFLINE');
      expect(initialVfd.find('.led--off').exists()).toBe(true);
      expect(initialVfd.findAll('button')).toHaveLength(0);
      expect(
        wrapper
          .get('.din-chassis')
          .find('section[aria-label="Server and scan status"]')
          .exists(),
      ).toBe(false);

      await wrapper
        .get('#auth-server-url')
        .setValue('https://music.example.com/');
      await wrapper.get('#auth-api-key').setValue('test-api-key');
      await wrapper
        .get('section[aria-label="Connection and Authentication"] form')
        .trigger('submit');
      await flushPromises();

      const connectPaths = fake.requests.map(
        (req) => new URL(req.url).pathname,
      );
      expect(connectPaths.slice(0, 3)).toEqual([
        '/rest/ping',
        '/rest/getUser',
        '/rest/tokenInfo',
      ]);
      expect(connectPaths).toContain('/rest/getAlbumList2');
      expect(connectPaths).not.toContain('/rest/getCoverArt');
      expect(connectPaths).toHaveLength(4);

      expect(connection.isConnected.value).toBe(true);
      expect(storage.getItem(CONNECTION_STORAGE_KEY)).not.toBeNull();
      // Modal auto-closes upon successful connection, unmounting modal StatusVfd.
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(
        wrapper.find('section[aria-label="Server and scan status"]').exists(),
      ).toBe(false);
      expect(wrapper.get('.din-header').text()).toContain('ONLINE');

      const inspectorToggle = wrapper.get(
        'button[aria-controls="headunit-inspector-drawer"]',
      );
      expect(inspectorToggle.text()).toContain('4');

      // Re-open Connection modal via header button to hydrate StatusVfd and inspect/disconnect.
      const headerConnButton = wrapper.get(
        'button[aria-controls="headunit-connection-dialog"]',
      );
      expect(headerConnButton.text()).toBe('Connection');
      await headerConnButton.trigger('click');
      await flushPromises();

      const reopenPaths = fake.requests.map((req) => new URL(req.url).pathname);
      expect(reopenPaths).toContain('/rest/getOpenSubsonicExtensions');
      expect(reopenPaths).toContain('/rest/getScanStatus');
      expect(reopenPaths).toHaveLength(6);

      const dialog = wrapper.get('#headunit-connection-dialog');
      expect(dialog.text()).toContain('https://music.example.com');
      const modalVfd = dialog.get(
        'section[aria-label="Server and scan status"]',
      );
      expect(modalVfd.findAll('button')).toHaveLength(0);
      expect(modalVfd.find('.led--online').exists()).toBe(true);
      expect(modalVfd.text()).toContain('ONLINE');
      expect(modalVfd.text()).toContain('alice');
      expect(modalVfd.text()).toContain('TOKEN: alice-key');
      expect(modalVfd.text()).toContain('ADMIN');
      expect(modalVfd.text()).toContain('STREAM');
      expect(modalVfd.text()).toContain('128 tracks');
      expect(modalVfd.text()).toContain('apiKeyAuthentication v1');

      const disconnectButton = dialog
        .findAll('button')
        .find((btn) => btn.text() === 'Disconnect');
      expect(disconnectButton).toBeDefined();
      await disconnectButton!.trigger('click');
      await flushPromises();

      expect(connection.isConnected.value).toBe(false);
      expect(storage.getItem(CONNECTION_STORAGE_KEY)).toBeNull();
      const disconnectedVfd = wrapper
        .get('#headunit-connection-dialog')
        .get('section[aria-label="Server and scan status"]');
      expect(disconnectedVfd.find('.led--off').exists()).toBe(true);
      expect(disconnectedVfd.text()).toContain('OFFLINE');
      expect(disconnectedVfd.text()).toContain('NOT AUTHENTICATED');
      // Modal remains open on disconnect so the user can reconnect cleanly.
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
      expect(fake.requests).toHaveLength(6);
    } finally {
      wrapper.unmount();
    }
  });

  it('shows probed extensions immediately in modal StatusVfd, reuses them on reopen, and resets EXTENSIONS to STANDBY on disconnect', async () => {
    const storage = createMemoryStorage();
    const fake = createRoutingFakeFetch({
      '/rest/getUser': () =>
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            user: makeUser({ username: 'alice', streamRole: true }),
          }),
        ),
      '/rest/getScanStatus': () =>
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            scanStatus: makeScanStatus({ scanning: false, count: 64 }),
          }),
        ),
    });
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

      const disconnectedExtensionsCell = wrapper
        .get('#headunit-connection-dialog')
        .get('section[aria-label="Server and scan status"]')
        .findAll('.vfd-cell')
        .find((cell) => cell.text().includes('EXTENSIONS'));
      expect(disconnectedExtensionsCell).toBeDefined();
      expect(disconnectedExtensionsCell!.text()).toContain(
        'apiKeyAuthentication v1',
      );

      await wrapper.get('#auth-api-key').setValue('test-api-key');
      await wrapper
        .get('section[aria-label="Connection and Authentication"] form')
        .trigger('submit');
      await flushPromises();

      expect(fake.requests).toHaveLength(5);
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);

      await wrapper
        .get('button[aria-controls="headunit-connection-dialog"]')
        .trigger('click');
      await flushPromises();

      const requestedPaths = fake.requests.map(
        (req) => new URL(req.url).pathname,
      );
      expect(requestedPaths[0]).toBe('/rest/getOpenSubsonicExtensions');
      expect(
        requestedPaths.filter((p) => p === '/rest/getOpenSubsonicExtensions'),
      ).toHaveLength(1);
      expect(requestedPaths).toContain('/rest/ping');
      expect(requestedPaths).toContain('/rest/getUser');
      expect(requestedPaths).toContain('/rest/tokenInfo');
      expect(requestedPaths).toContain('/rest/getScanStatus');
      expect(requestedPaths).toContain('/rest/getAlbumList2');
      expect(requestedPaths).not.toContain('/rest/getCoverArt');
      expect(requestedPaths).toHaveLength(6);

      const modalVfd = wrapper
        .get('#headunit-connection-dialog')
        .get('section[aria-label="Server and scan status"]');
      const extensionsCell = modalVfd
        .findAll('.vfd-cell')
        .find((cell) => cell.text().includes('EXTENSIONS'));
      expect(extensionsCell).toBeDefined();
      expect(extensionsCell!.text()).toContain('apiKeyAuthentication v1');
      expect(modalVfd.text()).toContain('64 tracks');

      const disconnectButton = wrapper
        .get('#headunit-connection-dialog')
        .findAll('button')
        .find((btn) => btn.text() === 'Disconnect');
      expect(disconnectButton).toBeDefined();
      await disconnectButton!.trigger('click');
      await flushPromises();

      expect(connection.isConnected.value).toBe(false);
      const resetExtensionsCell = wrapper
        .get('#headunit-connection-dialog')
        .get('section[aria-label="Server and scan status"]')
        .findAll('.vfd-cell')
        .find((cell) => cell.text().includes('EXTENSIONS'));
      expect(resetExtensionsCell!.text()).toContain('STANDBY');
      expect(resetExtensionsCell!.text()).not.toContain('apiKeyAuthentication');
      expect(fake.requests).toHaveLength(6);
    } finally {
      wrapper.unmount();
    }
  });

  it('fetches fresh extensions for Server B when Server A was probed before changing server URL and connecting', async () => {
    const storage = createMemoryStorage();
    const fake = createRoutingFakeFetch({
      '/rest/getOpenSubsonicExtensions': (req) => {
        const host = new URL(req.url).host;
        if (host === 'server-a.example.com') {
          return makeJsonResponse(
            makeSubsonicOkEnvelope({
              openSubsonicExtensions: [
                makeOpenSubsonicExtension({ name: 'songLyrics', versions: [1] }),
              ],
            }),
          );
        }
        return makeJsonResponse(
          makeSubsonicOkEnvelope({
            openSubsonicExtensions: [
              makeOpenSubsonicExtension({
                name: 'apiKeyAuthentication',
                versions: [1],
              }),
            ],
          }),
        );
      },
    });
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
        .setValue('https://server-a.example.com/');
      const probeButton = wrapper
        .findAll('button')
        .find((btn) => btn.text().includes('Probe Server'));
      expect(probeButton).toBeDefined();
      await probeButton!.trigger('click');
      await flushPromises();

      const modalVfdBeforeConnect = wrapper
        .get('#headunit-connection-dialog')
        .get('section[aria-label="Server and scan status"]');
      expect(modalVfdBeforeConnect.text()).toContain('songLyrics v1');

      await wrapper
        .get('#auth-server-url')
        .setValue('https://server-b.example.com/');
      await wrapper.get('#auth-api-key').setValue('server-b-key');
      await wrapper
        .get('section[aria-label="Connection and Authentication"] form')
        .trigger('submit');
      await flushPromises();

      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);

      await wrapper
        .get('button[aria-controls="headunit-connection-dialog"]')
        .trigger('click');
      await flushPromises();

      const extensionRequests = fake.requests.filter(
        (req) => new URL(req.url).pathname === '/rest/getOpenSubsonicExtensions',
      );
      expect(extensionRequests).toHaveLength(2);
      expect(new URL(extensionRequests[0].url).host).toBe(
        'server-a.example.com',
      );
      expect(new URL(extensionRequests[1].url).host).toBe(
        'server-b.example.com',
      );

      const modalVfdAfterReopen = wrapper
        .get('#headunit-connection-dialog')
        .get('section[aria-label="Server and scan status"]');
      expect(modalVfdAfterReopen.text()).toContain('apiKeyAuthentication v1');
      expect(modalVfdAfterReopen.text()).not.toContain('songLyrics');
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
    const fake = createRoutingFakeFetch({
      '/rest/getUser': () =>
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            user: makeUser({ username: 'alice', streamRole: true }),
          }),
        ),
      '/rest/getOpenSubsonicExtensions': () =>
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            openSubsonicExtensions: [makeOpenSubsonicExtension()],
          }),
        ),
      '/rest/getScanStatus': () =>
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            scanStatus: makeScanStatus({ scanning: false, count: 42 }),
          }),
        ),
    });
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

  it('connects via AuthBay to load StatusVfd and LibraryBrowser, navigates Search into LibraryBrowser, plays track in AudioDeck, and wipes audio src on Disconnect', async () => {
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => {});
    const loadSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'load')
      .mockImplementation(() => {});

    const searchArtist = makeArtist({
      id: 'ar_2',
      name: 'Boards of Canada',
      albumCount: 1,
    });
    const searchAlbum = makeAlbum({
      id: 'al_2',
      name: 'Music Has the Right to Children',
      artist: 'Boards of Canada',
      artistId: 'ar_2',
      songCount: 1,
      duration: 151,
      year: 1998,
    });
    const searchTrack = makeChild({
      id: 'tr_2',
      parent: 'al_2',
      title: 'Roygbiv',
      album: 'Music Has the Right to Children',
      artist: 'Boards of Canada',
      albumId: 'al_2',
      artistId: 'ar_2',
      duration: 151,
      suffix: 'mp3',
      contentType: 'audio/mpeg',
      bitRate: 320,
    });

    const storage = createMemoryStorage();
    const fake = createRoutingFakeFetch({
      '/rest/search3': () =>
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            searchResult3: makeSearchResult3({
              artist: [searchArtist],
              album: [searchAlbum],
              song: [searchTrack],
            }),
          }),
        ),
      '/rest/getArtist': () =>
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            artist: makeArtistWithAlbums({
              ...searchArtist,
              album: [searchAlbum],
            }),
          }),
        ),
      '/rest/getAlbum': () =>
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            album: makeAlbumWithSongs({
              ...searchAlbum,
              song: [searchTrack],
            }),
          }),
        ),
    });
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
      await wrapper.get('#auth-api-key').setValue('test-api-key');
      await wrapper
        .get('section[aria-label="Connection and Authentication"] form')
        .trigger('submit');
      await flushPromises();

      expect(wrapper.get('.din-header').text()).toContain('ONLINE');
      expect(
        wrapper.find('section[aria-label="Server and scan status"]').exists(),
      ).toBe(false);
      expect(wrapper.get('#panel-library').text()).toContain('Sample Album');

      // Switch to SEARCH, execute search3, and navigate artist -> album -> track.
      await wrapper.get('#tab-search').trigger('click');
      await wrapper.get('#search3-query').setValue('Boards');
      await wrapper
        .get('section[aria-label="Search library"] form')
        .trigger('submit');
      await flushPromises();

      expect(wrapper.get('#panel-search').text()).toContain('Boards of Canada');
      await wrapper
        .get('button[aria-label="Open artist Boards of Canada"]')
        .trigger('click');
      await flushPromises();

      expect(wrapper.get('#tab-library').attributes('aria-selected')).toBe(
        'true',
      );
      expect(wrapper.get('#panel-library').text()).toContain(
        'Music Has the Right to Children',
      );

      const openAlbumButton = wrapper
        .get('#panel-library')
        .findAll('button')
        .find((btn) => btn.text() === 'Open');
      expect(openAlbumButton).toBeDefined();
      await openAlbumButton!.trigger('click');
      await flushPromises();

      expect(wrapper.get('#panel-library').text()).toContain('Roygbiv');

      // Play track and verify AudioDeck loads stream URL into <audio>.
      const playTrackButton = wrapper
        .get('#panel-library')
        .findAll('button')
        .find((btn) => btn.text() === 'Play');
      expect(playTrackButton).toBeDefined();
      await playTrackButton!.trigger('click');
      await flushPromises();

      const audioEl = wrapper.get('audio').element as HTMLAudioElement;
      const streamSrc = audioEl.getAttribute('src') ?? '';
      expect(streamSrc).toContain('https://music.example.com/rest/stream?');
      const parsedStreamUrl = new URL(streamSrc);
      expect(parsedStreamUrl.searchParams.get('id')).toBe('tr_2');
      expect(parsedStreamUrl.searchParams.get('apiKey')).toBe('test-api-key');
      expect(playSpy).toHaveBeenCalledTimes(1);
      expect(loadSpy).toHaveBeenCalledTimes(1);

      const deck = wrapper.get('section[aria-label="Audio transport deck"]');
      expect(deck.text()).toContain('Boards of Canada — Roygbiv');
      expect(deck.text()).toContain('PLAYING');

      // Re-open Connection modal, verify hydrated StatusVfd, then Disconnect to reset VFD, storage, and audio src.
      await wrapper
        .get('button[aria-controls="headunit-connection-dialog"]')
        .trigger('click');
      await flushPromises();

      const modalVfd = wrapper
        .get('#headunit-connection-dialog')
        .get('section[aria-label="Server and scan status"]');
      expect(modalVfd.text()).toContain('ONLINE');

      const disconnectButton = wrapper
        .get('#headunit-connection-dialog')
        .findAll('button')
        .find((btn) => btn.text() === 'Disconnect');
      expect(disconnectButton).toBeDefined();
      await disconnectButton!.trigger('click');
      await flushPromises();

      const disconnectedVfd = wrapper
        .get('#headunit-connection-dialog')
        .get('section[aria-label="Server and scan status"]');
      expect(disconnectedVfd.text()).toContain('OFFLINE');
      expect(storage.getItem(CONNECTION_STORAGE_KEY)).toBeNull();
      expect(audioEl.hasAttribute('src')).toBe(false);
      expect(pauseSpy).toHaveBeenCalled();
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);

      const requestedPaths = fake.requests.map(
        (req) => new URL(req.url).pathname,
      );
      expect(requestedPaths).toContain('/rest/getAlbumList2');
      expect(requestedPaths).toContain('/rest/search3');
      expect(requestedPaths).toContain('/rest/getArtist');
      expect(requestedPaths).toContain('/rest/getAlbum');
      expect(
        requestedPaths.some((path) => path.includes('getCoverArt')),
      ).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it('opens SongDetailModal from Search and closes it when switching deck modes', async () => {
    const song = makeChild({
      id: 'tr_9',
      title: 'Aquarius',
      artist: 'Boards of Canada',
      album: 'Music Has the Right to Children',
    });
    const storage = createMemoryStorage({
      [CONNECTION_STORAGE_KEY]: JSON.stringify({
        serverUrl: 'https://music.example.com',
        auth: { mode: 'apiKey', apiKey: 'hydrated-api-key' },
      }),
    });
    const fake = createRoutingFakeFetch({
      '/rest/search3': () =>
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            searchResult3: makeSearchResult3({
              artist: [],
              album: [],
              song: [song],
            }),
          }),
        ),
      '/rest/getSong': () =>
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            song,
          }),
        ),
    });
    const connection = createConnectionStore({
      storage,
      fetch: fake.fetch,
    });

    const wrapper = mount(App, {
      props: { connection },
    });

    try {
      await flushPromises();

      await wrapper.get('#tab-search').trigger('click');
      await wrapper.get('#search3-query').setValue('Aquarius');
      await wrapper
        .get('section[aria-label="Search library"] form')
        .trigger('submit');
      await flushPromises();

      await wrapper
        .get('button[aria-label="Inspect Aquarius"]')
        .trigger('click');
      await flushPromises();

      expect(wrapper.findAll('#song-detail-title')).toHaveLength(1);
      expect(wrapper.get('#song-detail-title').text()).toBe(
        'Track Info: Aquarius',
      );

      // Switching activeMode closes App's SongDetailModal so it cannot overlap LibraryBrowser's modal.
      await wrapper.get('#tab-library').trigger('click');
      await flushPromises();

      expect(wrapper.findAll('#song-detail-title')).toHaveLength(0);
    } finally {
      wrapper.unmount();
    }
  });

  it('clears Search deep-link target so returning from QUEUE to LIBRARY renders root albums list', async () => {
    const searchArtist = makeArtist({
      id: 'ar_2',
      name: 'Boards of Canada',
      albumCount: 1,
    });
    const searchAlbum = makeAlbum({
      id: 'al_2',
      name: 'Music Has the Right to Children',
      artist: 'Boards of Canada',
      artistId: 'ar_2',
    });

    const storage = createMemoryStorage({
      [CONNECTION_STORAGE_KEY]: JSON.stringify({
        serverUrl: 'https://music.example.com',
        auth: { mode: 'apiKey', apiKey: 'hydrated-api-key' },
      }),
    });
    const fake = createRoutingFakeFetch({
      '/rest/search3': () =>
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            searchResult3: makeSearchResult3({
              artist: [searchArtist],
              album: [],
              song: [],
            }),
          }),
        ),
      '/rest/getArtist': () =>
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            artist: makeArtistWithAlbums({
              ...searchArtist,
              album: [searchAlbum],
            }),
          }),
        ),
    });
    const connection = createConnectionStore({
      storage,
      fetch: fake.fetch,
    });

    const wrapper = mount(App, {
      props: { connection },
    });

    try {
      await flushPromises();
      expect(wrapper.get('#panel-library').text()).toContain('Sample Album');

      await wrapper.get('#tab-search').trigger('click');
      await wrapper.get('#search3-query').setValue('Boards');
      await wrapper
        .get('section[aria-label="Search library"] form')
        .trigger('submit');
      await flushPromises();

      await wrapper
        .get('button[aria-label="Open artist Boards of Canada"]')
        .trigger('click');
      await flushPromises();

      expect(wrapper.get('#tab-library').attributes('aria-selected')).toBe(
        'true',
      );
      expect(wrapper.get('#panel-library').text()).toContain(
        'Music Has the Right to Children',
      );

      // Navigate away to QUEUE and back to LIBRARY — stale search target must not re-apply.
      await wrapper.get('#tab-queue').trigger('click');
      await flushPromises();
      expect(wrapper.get('#panel-queue').text()).toContain('QUEUE');

      await wrapper.get('#tab-library').trigger('click');
      await flushPromises();

      const libraryPanelText = wrapper.get('#panel-library').text();
      expect(libraryPanelText).toContain('Sample Album');
      expect(libraryPanelText).not.toContain('Artist Index');
      expect(libraryPanelText).not.toContain('Music Has the Right to Children');
    } finally {
      wrapper.unmount();
    }
  });

  it('opens INSPECTOR after connect, displays redacted logged startup calls, and switches to Endpoint Prober', async () => {
    const storage = createMemoryStorage();
    const fake = createRoutingFakeFetch();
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
      await wrapper.get('#auth-api-key').setValue('app-secret-api-key');
      await wrapper
        .get('section[aria-label="Connection and Authentication"] form')
        .trigger('submit');
      await flushPromises();

      const inspectorToggle = wrapper.get(
        'button[aria-controls="headunit-inspector-drawer"]',
      );
      await inspectorToggle.trigger('click');
      await flushPromises();

      const drawer = wrapper.get('#headunit-inspector-drawer');
      expect(drawer.text()).toContain('API Inspector');
      expect(drawer.text()).toContain('4 calls');

      const logPanel = drawer.get('#inspector-panel-log');
      expect(logPanel.text()).toContain('ping');
      expect(logPanel.text()).toContain('getUser');
      expect(logPanel.text()).toContain('getAlbumList2');
      expect(logPanel.text()).toContain('apiKey=REDACTED');
      expect(logPanel.text()).not.toContain('app-secret-api-key');

      await drawer.get('#inspector-tab-prober').trigger('click');
      await flushPromises();

      expect(drawer.find('#inspector-panel-prober').exists()).toBe(true);
      expect(drawer.find('#prober-preset').exists()).toBe(true);
      expect(drawer.find('#prober-endpoint').exists()).toBe(true);
    } finally {
      wrapper.unmount();
    }
  });

  it('renders the audio visualizer bay directly after .din-header and before .din-mode-bar without StatusVfd and falls back gracefully without WebGL2', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const canvas2dHandle = createFakeCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((
      contextId: string,
    ) =>
      contextId === '2d'
        ? canvas2dHandle.ctx
        : null) as unknown as typeof HTMLCanvasElement.prototype.getContext);

    const fake = createFakeFetch();
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });

    const wrapper = mount(App, {
      props: { connection },
    });

    try {
      await flushPromises();

      const chassis = wrapper.get('.din-chassis');
      const children = Array.from(chassis.element.children);
      const header = chassis.get('.din-header');
      const visualizer = wrapper.get('section[aria-label="Audio visualizer"]');
      const visualizerBay = visualizer.element.parentElement;
      const modeBar = wrapper.get('.din-mode-bar');

      expect(
        chassis.find('section[aria-label="Server and scan status"]').exists(),
      ).toBe(false);
      expect(visualizerBay).not.toBeNull();
      expect(visualizerBay!.classList.contains('din-visualizer-bay')).toBe(true);

      const headerIndex = children.indexOf(header.element);
      const visualizerBayIndex = children.indexOf(visualizerBay!);
      const modeBarIndex = children.indexOf(modeBar.element);

      expect(headerIndex).toBeGreaterThanOrEqual(0);
      expect(visualizerBayIndex).toBe(headerIndex + 1);
      expect(modeBarIndex).toBe(visualizerBayIndex + 1);

      const select = visualizer.get('select[aria-label="Visualizer mode"]');
      const options = select
        .findAll('option')
        .map((opt) => opt.attributes('value'));
      expect(options).toEqual(['chrome-grid', 'cyber-orb', 'holo-tunnel']);
      expect((select.element as HTMLSelectElement).value).toBe('chrome-grid');
      expect(canvas2dHandle.calls.length).toBeGreaterThan(0);
      expect(errorSpy).not.toHaveBeenCalled();

      await visualizer.get('canvas.vis-canvas').trigger('click');
      await flushPromises();
      expect((select.element as HTMLSelectElement).value).toBe('cyber-orb');
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it('aborts in-flight StatusVfd hydration when the Connection modal is closed mid-fetch', async () => {
    const deferredExtensions = createDeferred<Response>();
    let capturedExtensionsSignal: AbortSignal | undefined;

    const storage = createMemoryStorage({
      [CONNECTION_STORAGE_KEY]: JSON.stringify({
        serverUrl: 'https://music.example.com',
        auth: { mode: 'apiKey', apiKey: 'hydrated-api-key' },
      }),
    });
    const fake = createRoutingFakeFetch({
      '/rest/getOpenSubsonicExtensions': () => deferredExtensions.promise,
    });
    const trackingFetch: typeof fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).pathname === '/rest/getOpenSubsonicExtensions') {
        capturedExtensionsSignal = init?.signal ?? undefined;
      }
      return fake.fetch(input, init);
    };
    const connection = createConnectionStore({
      storage,
      fetch: trackingFetch,
    });

    const wrapper = mount(App, {
      props: { connection },
    });

    try {
      await flushPromises();
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);

      await wrapper
        .get('button[aria-controls="headunit-connection-dialog"]')
        .trigger('click');
      await flushPromises();

      expect(capturedExtensionsSignal).toBeDefined();
      expect(capturedExtensionsSignal!.aborted).toBe(false);

      await wrapper.get('button[aria-label="Close"]').trigger('click');
      await flushPromises();

      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(capturedExtensionsSignal!.aborted).toBe(true);

      deferredExtensions.resolve(
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            openSubsonicExtensions: [makeOpenSubsonicExtension()],
          }),
        ),
      );
      await flushPromises();
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it('accepts an optional custom visualizerRegistry prop, switches plugins cleanly, and triggers zero extra HTTP calls', async () => {
    const storage = createMemoryStorage({
      [CONNECTION_STORAGE_KEY]: JSON.stringify({
        serverUrl: 'https://music.example.com',
        auth: { mode: 'apiKey', apiKey: 'hydrated-api-key' },
      }),
    });
    const fake = createRoutingFakeFetch();
    const connection = createConnectionStore({
      storage,
      fetch: fake.fetch,
    });

    const firstCustom = createFakeVisualizerPlugin({
      id: 'custom-bars',
      name: 'Custom Bars',
      description: 'First custom plugin',
    });
    const secondCustom = createFakeVisualizerPlugin({
      id: 'custom-scope',
      name: 'Custom Scope',
      description: 'Second custom plugin',
    });
    const customRegistry = createVisualizerRegistry([
      firstCustom.plugin,
      secondCustom.plugin,
    ]);

    const wrapper = mount(App, {
      props: {
        connection,
        visualizerRegistry: customRegistry,
      },
    });

    try {
      await flushPromises();

      const visualizer = wrapper.get('section[aria-label="Audio visualizer"]');
      const select = visualizer.get('select[aria-label="Visualizer mode"]');
      const options = select.findAll('option').map((opt) => ({
        value: opt.attributes('value'),
        text: opt.text(),
      }));
      expect(options).toEqual([
        { value: 'custom-bars', text: 'Custom Bars' },
        { value: 'custom-scope', text: 'Custom Scope' },
      ]);

      expect((select.element as HTMLSelectElement).value).toBe('custom-bars');
      expect(visualizer.get('canvas').attributes('aria-label')).toContain(
        'Custom Bars',
      );

      const requestsBeforeSwitch = fake.requests.length;

      await select.setValue('custom-scope');
      await flushPromises();

      expect((select.element as HTMLSelectElement).value).toBe('custom-scope');
      expect(visualizer.get('canvas').attributes('aria-label')).toContain(
        'Custom Scope',
      );
      expect(firstCustom.resetCount).toBe(1);
      expect(fake.requests).toHaveLength(requestsBeforeSwitch);

      await visualizer.get('canvas').trigger('click');
      await flushPromises();

      expect((select.element as HTMLSelectElement).value).toBe('custom-bars');
      expect(visualizer.get('canvas').attributes('aria-label')).toContain(
        'Custom Bars',
      );
      expect(secondCustom.resetCount).toBe(1);
      expect(fake.requests).toHaveLength(requestsBeforeSwitch);
    } finally {
      wrapper.unmount();
    }
  });

  it('wires AudioDeck mounted <audio> element through App into VisualizerPanel for live Web Audio sampling', async () => {
    const audioCtrl = createFakeAudioContextCtor();
    audioCtrl.setFrequencyData([210, 150, 90]);
    audioCtrl.setTimeDomainData([40, 128, 220]);
    vi.stubGlobal('AudioContext', audioCtrl.AudioContextCtor);

    const canvasHandle = createFakeCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((
      contextId: string,
    ) =>
      contextId === '2d'
        ? canvasHandle.ctx
        : null) as unknown as typeof HTMLCanvasElement.prototype.getContext);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

    const raf = createManualRafController();
    let wrapper: ReturnType<typeof mount> | null = null;
    let player: ReturnType<typeof createPlayerStore> | null = null;

    try {
      const storage = createMemoryStorage({
        [CONNECTION_STORAGE_KEY]: JSON.stringify({
          serverUrl: 'https://music.example.com',
          auth: { mode: 'apiKey', apiKey: 'hydrated-api-key' },
        }),
      });
      const fake = createRoutingFakeFetch();
      const connection = createConnectionStore({
        storage,
        fetch: fake.fetch,
      });
      player = createPlayerStore({ connection });

      const liveProbe = createFakeVisualizerPlugin({
        id: 'live-probe',
        name: 'Live Probe',
        description: 'Captures live Web Audio frames',
      });
      const customRegistry = createVisualizerRegistry([liveProbe.plugin]);

      wrapper = mount(App, {
        props: {
          connection,
          player,
          visualizerRegistry: customRegistry,
        },
      });

      await flushPromises();
      const requestsBeforePlay = fake.requests.length;

      player.playTrack(
        makeChild({
          id: 'tr_vis_live',
          title: 'Live Signal',
          artist: 'Boards of Canada',
        }),
      );
      await flushPromises();

      expect(raf.flushNextFrame(32)).toBe(true);

      const visualizer = wrapper.get('section[aria-label="Audio visualizer"]');
      expect(audioCtrl.createMediaElementSourceCalls).toBe(1);
      expect(audioCtrl.connectedToDestination).toBe(true);
      expect(visualizer.get('.din-badge').text()).toBe('LIVE');
      expect(liveProbe.renderedFrames.length).toBeGreaterThanOrEqual(1);

      const lastFrame =
        liveProbe.renderedFrames[liveProbe.renderedFrames.length - 1];
      expect(lastFrame.isPlaying).toBe(true);
      expect(lastFrame.frequencyData.slice(0, 4)).toEqual(
        new Uint8Array([210, 150, 90, 0]),
      );
      expect(fake.requests).toHaveLength(requestsBeforePlay);
    } finally {
      wrapper?.unmount();
      player?.dispose();
      raf.restore();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});
