import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ConnectionStore } from '../../state/connection';
import { createPlayerStore, type PlayerStore } from '../../state/player';
import {
  createFakeFetch,
  createTestConnectionStore,
  makeAlbum,
  makeAlbumWithSongs,
  makeChild,
  makeJsonResponse,
  makeSubsonicErrorEnvelope,
  makeSubsonicOkEnvelope,
  stubResizeObserver,
  type FakeFetchController,
  type FakeResizeObserverController,
} from '../../test/fixtures';
import LibraryBrowser from '../LibraryBrowser.vue';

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

function createConnectedSetup(
  responsesOrHandler?: Parameters<typeof createFakeFetch>[0],
): {
  fake: FakeFetchController;
  connection: ConnectionStore;
  player: PlayerStore;
} {
  const fake = createFakeFetch(responsesOrHandler);
  const connection = createTestConnectionStore({
    fetch: fake.fetch,
  });
  const player = createPlayerStore({ connection });
  return { fake, connection, player };
}

function parseRelativeUrl(rawUrl: string): URL {
  expect(rawUrl.startsWith('/rest/')).toBe(true);
  return new URL(rawUrl, 'http://localhost');
}

function requestPaths(fake: FakeFetchController): string[] {
  return fake.requests.map((req) => parseRelativeUrl(req.url).pathname);
}

describe('LibraryBrowser', () => {
  let activeResizeCtrl: FakeResizeObserverController | null = null;

  afterEach(() => {
    activeResizeCtrl?.restore();
    activeResizeCtrl = null;
    vi.useRealTimers();
  });

  it('renders Albums-only browser with full-row clickable buttons, empty-row padding, and clean pager readout without Artists/Folders tabs', async () => {
    const album1 = makeAlbum({
      id: 'al_1',
      name: 'Geogaddi',
      artist: 'Boards of Canada',
      songCount: 2,
      duration: 420,
      year: 2002,
      genre: 'Electronic',
    });
    const album2 = makeAlbum({
      id: 'al_2',
      name: 'Dots and Loops',
      artist: 'Stereolab',
      songCount: 10,
      duration: 3900,
      year: 1997,
      genre: 'Avant-Pop',
    });

    const { fake, connection, player } = createConnectedSetup([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [album1, album2] },
        }),
      ),
    ]);

    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      expect(requestPaths(fake)).toEqual(['/rest/getAlbumList2']);
      const reqUrl = parseRelativeUrl(fake.requests[0].url);
      expect(reqUrl.searchParams.get('type')).toBe('alphabeticalByName');
      expect(reqUrl.searchParams.get('size')).toBe('8');
      expect(reqUrl.searchParams.get('offset')).toBe('0');

      expect(
        (wrapper.get('#album-list-size').element as HTMLSelectElement).value,
      ).toBe('auto');
      expect(wrapper.get('ul.lib-list').classes()).toContain('lib-list--autofit');

      // Albums-only: zero disconnected placeholder, zero Artists/Folders tabs, zero breadcrumbs.
      expect(wrapper.text()).not.toContain('Connect to an OpenSubsonic server');
      expect(wrapper.find('nav[aria-label="Library breadcrumb"]').exists()).toBe(
        false,
      );
      const buttonLabels = wrapper.findAll('button').map((btn) => btn.text());
      expect(buttonLabels).not.toContain('ARTISTS');
      expect(buttonLabels).not.toContain('ALBUMS');
      expect(buttonLabels).not.toContain('FOLDERS');
      expect(buttonLabels).not.toContain('Open');

      const interactiveRows = wrapper.findAll('.lib-row--interactive');
      expect(interactiveRows).toHaveLength(2);
      const rowButtons = wrapper.findAll('button.lib-row-btn');
      expect(rowButtons).toHaveLength(2);
      expect(rowButtons[0].attributes('type')).toBe('button');
      expect(rowButtons[0].find('.lib-row-main--album').exists()).toBe(true);
      expect(rowButtons[0].text()).toContain('Geogaddi');
      expect(rowButtons[0].text()).toContain('Boards of Canada');
      expect(rowButtons[1].text()).toContain('Dots and Loops');

      const emptyRows = wrapper.findAll('.lib-row--empty');
      expect(emptyRows).toHaveLength(6);
      expect(emptyRows[0].attributes('aria-hidden')).toBe('true');
      expect(wrapper.findAll('ul.lib-list > li')).toHaveLength(8);

      const albumsSection = wrapper.get('section[aria-label="Albums browser"]');
      expect(albumsSection.classes()).toContain('lib-panel--fill');
      const pager = albumsSection.get('.lib-pager');
      expect(pager.element.parentElement).toBe(albumsSection.element);
      expect(pager.text()).toContain('1–2');
      expect(pager.text()).not.toContain('Offset');

      const nextBtn = pager
        .findAll('button')
        .find((btn) => btn.text() === 'Next')!;
      expect((nextBtn.element as HTMLButtonElement).disabled).toBe(true);
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('offers exactly the 4 working sort options with zero deferred optgroups or disabled options', async () => {
    const { fake, connection, player } = createConnectedSetup([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [makeAlbum({ id: 'al_1', name: 'Alpha' })] },
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [makeAlbum({ id: 'al_2', name: 'By Artist' })] },
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [makeAlbum({ id: 'al_3', name: 'Newest' })] },
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [makeAlbum({ id: 'al_4', name: 'Random' })] },
        }),
      ),
    ]);

    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      const sortSelect = wrapper.get('#album-list-sort');
      expect(sortSelect.findAll('optgroup')).toHaveLength(0);

      const options = sortSelect.findAll('option').map((opt) => ({
        value: opt.attributes('value'),
        label: opt.text(),
        disabled: (opt.element as HTMLOptionElement).disabled,
      }));
      expect(options).toEqual([
        { value: 'alphabeticalByName', label: 'Alphabetical', disabled: false },
        { value: 'alphabeticalByArtist', label: 'By Artist', disabled: false },
        { value: 'newest', label: 'Newest', disabled: false },
        { value: 'random', label: 'Random', disabled: false },
      ]);

      await sortSelect.setValue('alphabeticalByArtist');
      await flushPromises();
      expect(
        parseRelativeUrl(fake.requests[1].url).searchParams.get('type'),
      ).toBe('alphabeticalByArtist');

      await sortSelect.setValue('newest');
      await flushPromises();
      expect(
        parseRelativeUrl(fake.requests[2].url).searchParams.get('type'),
      ).toBe('newest');

      await sortSelect.setValue('random');
      await flushPromises();
      expect(
        parseRelativeUrl(fake.requests[3].url).searchParams.get('type'),
      ).toBe('random');
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('renders No albums yet with clean Page 1 readout and zero empty-row placeholders when 0 albums return', async () => {
    const { connection, player } = createConnectedSetup([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [] },
        }),
      ),
    ]);

    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      expect(wrapper.get('.lcd-placeholder').text()).toBe('No albums yet.');
      expect(wrapper.findAll('.lib-row--empty')).toHaveLength(0);
      const pager = wrapper.get('.lib-pager');
      expect(pager.text()).toContain('Page 1');
      expect(pager.text()).not.toContain('Offset');
      const nextBtn = pager
        .findAll('button')
        .find((btn) => btn.text() === 'Next')!;
      expect((nextBtn.element as HTMLButtonElement).disabled).toBe(true);
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('shows "Album" while loading, displays metadata & Play Album without queue/info clutter, plays album from clicked track index, and returns on Back', async () => {
    const album1 = makeAlbum({
      id: 'al_secret_raw_id',
      name: 'Geogaddi',
      artist: 'Boards of Canada',
      artistId: 'ar_b',
      songCount: 2,
      duration: 420,
      year: 2002,
      genre: 'Electronic',
    });

    const track1 = makeChild({
      id: 'tr_1',
      title: 'Music Is Math',
      album: 'Geogaddi',
      artist: 'Boards of Canada',
      albumId: 'al_secret_raw_id',
      artistId: 'ar_b',
      track: 1,
      duration: 321,
      suffix: 'flac',
      bitRate: 950,
    });
    const track2 = makeChild({
      id: 'tr_2',
      title: 'Gyroscope',
      album: 'Geogaddi',
      artist: 'Boards of Canada',
      albumId: 'al_secret_raw_id',
      artistId: 'ar_b',
      track: 2,
      duration: 214,
      suffix: 'flac',
      bitRate: 920,
    });

    const deferredAlbum = createDeferred<Response>();
    let getAlbumCalls = 0;

    const { fake, connection, player } = createConnectedSetup((req) => {
      const pathname = parseRelativeUrl(req.url).pathname;
      if (pathname === '/rest/getAlbumList2') {
        return makeJsonResponse(
          makeSubsonicOkEnvelope({
            albumList2: { album: [album1] },
          }),
        );
      }
      if (pathname === '/rest/getAlbum') {
        getAlbumCalls += 1;
        return deferredAlbum.promise;
      }
      throw new Error(`Unexpected request to ${pathname}`);
    });

    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      await wrapper.get('button.lib-row-btn').trigger('click');
      await flushPromises();

      // Loading header displays "Album" instead of raw albumId.
      expect(getAlbumCalls).toBe(1);
      expect(wrapper.get('.lib-toolbar .vfd-label').text()).toBe('Album');
      expect(wrapper.text()).not.toContain('al_secret_raw_id');
      expect(wrapper.get('.lcd-placeholder').text()).toBe(
        'Loading album tracks...',
      );

      deferredAlbum.resolve(
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            album: makeAlbumWithSongs({
              ...album1,
              song: [track1, track2],
            }),
          }),
        ),
      );
      await flushPromises();

      expect(parseRelativeUrl(fake.requests[1].url).pathname).toBe(
        '/rest/getAlbum',
      );
      expect(parseRelativeUrl(fake.requests[1].url).searchParams.get('id')).toBe(
        'al_secret_raw_id',
      );

      expect(wrapper.get('.lib-toolbar .vfd-label').text()).toBe('Geogaddi');
      expect(wrapper.get('.lib-toolbar .lib-row-meta').text()).toBe(
        'Boards of Canada • 2002 • 2 tracks • 7:00 • Electronic',
      );
      expect(wrapper.text()).toContain('01. Music Is Math');
      expect(wrapper.text()).toContain('02. Gyroscope');

      // Zero + Queue, Info, or Enqueue Album buttons.
      const buttonLabels = wrapper.findAll('button').map((btn) => btn.text());
      expect(buttonLabels).not.toContain('+ Queue');
      expect(buttonLabels).not.toContain('Info');
      expect(buttonLabels).not.toContain('Enqueue Album');

      // Clicking second track row starts playerStore.playAlbum(songs, 1).
      const trackButtons = wrapper.findAll('ul.lib-list button.lib-row-btn');
      expect(trackButtons).toHaveLength(2);
      await trackButtons[1].trigger('click');

      expect(player.queue.value.map((t) => t.id)).toEqual(['tr_1', 'tr_2']);
      expect(player.currentIndex.value).toBe(1);
      expect(player.currentTrack.value?.id).toBe('tr_2');
      expect(player.isPlaying.value).toBe(true);
      expect(
        wrapper.findAll('ul.lib-list > li')[1].classes(),
      ).toContain('lib-row--active');

      // Play Album starts from index 0.
      const playAlbumBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Play Album')!;
      await playAlbumBtn.trigger('click');

      expect(player.queue.value.map((t) => t.id)).toEqual(['tr_1', 'tr_2']);
      expect(player.currentIndex.value).toBe(0);
      expect(player.currentTrack.value?.id).toBe('tr_1');
      expect(player.isPlaying.value).toBe(true);

      const backBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Back')!;
      await backBtn.trigger('click');
      await flushPromises();

      expect(parseRelativeUrl(fake.requests[2].url).pathname).toBe(
        '/rest/getAlbumList2',
      );
      expect(wrapper.find('section[aria-label="Albums browser"]').exists()).toBe(
        true,
      );
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('omits blank optional album metadata fields without stray separators', async () => {
    const minimalAlbum = makeAlbum({
      id: 'al_plain',
      name: 'Minimal Album',
      artist: '',
      artistId: '',
      songCount: 2,
      duration: 200,
      year: undefined,
      genre: undefined,
    });
    const track = makeChild({ id: 'tr_plain', title: 'Plain Track' });

    const { connection, player } = createConnectedSetup([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [minimalAlbum] },
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          album: makeAlbumWithSongs({
            ...minimalAlbum,
            song: [track],
          }),
        }),
      ),
    ]);

    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      await wrapper.get('button.lib-row-btn').trigger('click');
      await flushPromises();

      expect(wrapper.get('.lib-toolbar .lib-row-meta').text()).toBe(
        '2 tracks • 3:20',
      );
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('auto-fits album page size on debounced ResizeObserver changes, respects explicit size override, clamps bounds, and cleans up on signOut or unmount', async () => {
    vi.useFakeTimers();
    activeResizeCtrl = stubResizeObserver();

    const makePageAlbums = (count: number, startId = 1) =>
      Array.from({ length: count }, (_, idx) =>
        makeAlbum({
          id: `al_${startId + idx}`,
          name: `Auto Album ${startId + idx}`,
          artist: 'Auto Artist',
        }),
      );

    const { fake, connection, player } = createConnectedSetup([
      // 1. Initial auto load (clientHeight === 0 => size=8, offset=0)
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(8, 1) },
        }),
      ),
      // 2. Next page (size=8, offset=8)
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(4, 9) },
        }),
      ),
      // 3. Debounced ResizeObserver height=432 => 432/36 = 12 rows, reset offset=0
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(10, 1) },
        }),
      ),
      // 4. Explicit size=50 override
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(15, 1) },
        }),
      ),
      // 5. Switch back to auto => synchronously measures clientHeight=432 => size=12, offset=0
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(10, 1) },
        }),
      ),
      // 6. Min clamp: height=100px => MIN_AUTO_PAGE_SIZE=5
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(2, 1) },
        }),
      ),
      // 7. Max clamp: height=1200px => MAX_AUTO_PAGE_SIZE=24
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(2, 1) },
        }),
      ),
      // 8. Re-sign-in before unmount cancellation check
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(2, 1) },
        }),
      ),
    ]);

    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      expect(fake.requests).toHaveLength(1);
      expect(parseRelativeUrl(fake.requests[0].url).searchParams.get('size')).toBe(
        '8',
      );
      expect(
        parseRelativeUrl(fake.requests[0].url).searchParams.get('offset'),
      ).toBe('0');

      const viewportEl = wrapper.get('.lib-list-viewport').element;
      expect(activeResizeCtrl.observedElements).toContain(viewportEl);

      // Navigate to page 2 (offset=8) and verify clean pager range "9–12".
      const nextBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Next')!;
      await nextBtn.trigger('click');
      await flushPromises();

      expect(fake.requests).toHaveLength(2);
      expect(parseRelativeUrl(fake.requests[1].url).searchParams.get('offset')).toBe(
        '8',
      );
      expect(wrapper.get('.lib-pager').text()).toContain('9–12');
      expect(wrapper.get('.lib-pager').text()).not.toContain('Offset');

      // Update clientHeight & fire ResizeObserver for 432px (12 rows).
      Object.defineProperty(viewportEl, 'clientHeight', {
        value: 432,
        configurable: true,
      });
      activeResizeCtrl.trigger(viewportEl, { width: 800, height: 432 });
      vi.advanceTimersByTime(119);
      await flushPromises();
      expect(fake.requests).toHaveLength(2);

      vi.advanceTimersByTime(1);
      await flushPromises();

      expect(fake.requests).toHaveLength(3);
      const resizedUrl = parseRelativeUrl(fake.requests[2].url);
      expect(resizedUrl.searchParams.get('size')).toBe('12');
      expect(resizedUrl.searchParams.get('offset')).toBe('0');
      expect(wrapper.get('ul.lib-list').classes()).toContain('lib-list--autofit');
      expect(wrapper.findAll('.lib-row--interactive')).toHaveLength(10);
      expect(wrapper.findAll('.lib-row--empty')).toHaveLength(2);

      // Same computed size and non-positive heights must be ignored.
      activeResizeCtrl.trigger(viewportEl, { width: 800, height: 432 });
      activeResizeCtrl.trigger(viewportEl, { width: 800, height: 0 });
      vi.advanceTimersByTime(150);
      await flushPromises();
      expect(fake.requests).toHaveLength(3);

      // Switch to explicit size=50; .lib-list--autofit removed & resizes ignored.
      const sizeSelect = wrapper.get('#album-list-size');
      await sizeSelect.setValue('50');
      await flushPromises();

      expect(fake.requests).toHaveLength(4);
      expect(parseRelativeUrl(fake.requests[3].url).searchParams.get('size')).toBe(
        '50',
      );
      expect(wrapper.get('ul.lib-list').classes()).not.toContain(
        'lib-list--autofit',
      );

      activeResizeCtrl.trigger(viewportEl, { width: 800, height: 216 });
      vi.advanceTimersByTime(150);
      await flushPromises();
      expect(fake.requests).toHaveLength(4);

      // Switch back to auto; synchronously recalculates from clientHeight=432 => 12.
      await sizeSelect.setValue('auto');
      await flushPromises();

      expect(fake.requests).toHaveLength(5);
      expect(parseRelativeUrl(fake.requests[4].url).searchParams.get('size')).toBe(
        '12',
      );
      expect(wrapper.get('ul.lib-list').classes()).toContain('lib-list--autofit');

      // Clamp min (5) and max (24).
      activeResizeCtrl.trigger(viewportEl, { width: 800, height: 100 });
      vi.advanceTimersByTime(120);
      await flushPromises();
      expect(parseRelativeUrl(fake.requests[5].url).searchParams.get('size')).toBe(
        '5',
      );

      activeResizeCtrl.trigger(viewportEl, { width: 800, height: 1200 });
      vi.advanceTimersByTime(120);
      await flushPromises();
      expect(parseRelativeUrl(fake.requests[6].url).searchParams.get('size')).toBe(
        '24',
      );

      // Signing out cancels pending debounced resize fetches.
      activeResizeCtrl.trigger(viewportEl, { width: 800, height: 432 });
      connection.signOut();
      vi.advanceTimersByTime(150);
      await flushPromises();
      expect(fake.requests).toHaveLength(7);

      // Sign back in, trigger resize, and unmount before debounce elapses.
      connection.signIn({ username: 'alice', password: 'secret' });
      await flushPromises();
      expect(fake.requests).toHaveLength(8);

      const remountedViewportEl = wrapper.get('.lib-list-viewport').element;
      activeResizeCtrl.trigger(remountedViewportEl, { width: 800, height: 324 });
      wrapper.unmount();
      expect(activeResizeCtrl.disconnectCalls).toBe(1);
      vi.advanceTimersByTime(150);
      await flushPromises();
      expect(fake.requests).toHaveLength(8);
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('surfaces friendly role="alert" messages on network or API failures and resets cleanly on signOut', async () => {
    const networkFailureSetup = createConnectedSetup([
      new TypeError('Failed to fetch'),
    ]);

    const networkWrapper = mount(LibraryBrowser, {
      props: {
        connection: networkFailureSetup.connection,
        player: networkFailureSetup.player,
      },
    });
    await flushPromises();

    try {
      const alert = networkWrapper.get('[role="alert"]');
      expect(alert.text()).toBe("Couldn't load albums.");
      expect(alert.text()).not.toMatch(/subsonic/i);
      expect(networkWrapper.findAll('.lib-row--empty')).toHaveLength(0);
    } finally {
      networkFailureSetup.player.dispose();
      networkWrapper.unmount();
    }

    const albumErrorSetup = createConnectedSetup([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [makeAlbum({ id: 'al_err', name: 'Broken' })] },
        }),
      ),
      new TypeError('Failed to fetch'),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [makeAlbum({ id: 'al_err', name: 'Broken' })] },
        }),
      ),
      makeJsonResponse(makeSubsonicErrorEnvelope(70, 'Album not found')),
    ]);

    const albumWrapper = mount(LibraryBrowser, {
      props: {
        connection: albumErrorSetup.connection,
        player: albumErrorSetup.player,
      },
    });
    await flushPromises();

    try {
      await albumWrapper.get('button.lib-row-btn').trigger('click');
      await flushPromises();

      expect(albumWrapper.get('[role="alert"]').text()).toBe(
        "Couldn't load album.",
      );

      // Sign out returns to Albums view without firing stray requests while unauthenticated.
      albumErrorSetup.connection.signOut();
      await flushPromises();
      expect(
        albumWrapper.find('section[aria-label="Albums browser"]').exists(),
      ).toBe(true);
      expect(albumErrorSetup.fake.requests).toHaveLength(2);

      // Sign back in and open album returning Subsonic 70 error -> friendly copy without protocol jargon.
      albumErrorSetup.connection.signIn({ username: 'alice', password: 'secret' });
      await flushPromises();
      await albumWrapper.get('button.lib-row-btn').trigger('click');
      await flushPromises();

      const apiAlertText = albumWrapper.get('[role="alert"]').text();
      expect(apiAlertText).toBe('The requested item could not be found.');
      expect(apiAlertText).not.toMatch(/subsonic/i);
      expect(apiAlertText).not.toContain('70');
    } finally {
      albumErrorSetup.player.dispose();
      albumWrapper.unmount();
    }
  });
});
