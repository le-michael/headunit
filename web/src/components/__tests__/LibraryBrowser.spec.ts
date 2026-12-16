import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConnectionStore } from '../../state/connection';
import { createPlayerStore } from '../../state/player';
import {
  createFakeFetch,
  createMemoryStorage,
  makeAlbum,
  makeAlbumWithSongs,
  makeArtist,
  makeArtistWithAlbums,
  makeChild,
  makeJsonResponse,
  makeSubsonicErrorEnvelope,
  makeSubsonicOkEnvelope,
  stubResizeObserver,
  type FakeResizeObserverController,
} from '../../test/fixtures';
import LibraryBrowser, {
  type LibraryNavigationTarget,
} from '../LibraryBrowser.vue';

function createConnectedSetup(
  fake: ReturnType<typeof createFakeFetch>,
): {
  connection: ReturnType<typeof createConnectionStore>;
  player: ReturnType<typeof createPlayerStore>;
} {
  const connection = createConnectionStore({
    storage: createMemoryStorage(),
    fetch: fake.fetch,
  });
  connection.connect({
    serverUrl: 'https://music.example.com',
    auth: { mode: 'apiKey', apiKey: 'test-key' },
  });
  const player = createPlayerStore({ connection });
  return { connection, player };
}

function requestPaths(fake: ReturnType<typeof createFakeFetch>): string[] {
  return fake.requests.map((req) => new URL(req.url).pathname);
}

describe('LibraryBrowser', () => {
  let activeResizeCtrl: FakeResizeObserverController | null = null;

  afterEach(() => {
    activeResizeCtrl?.restore();
    activeResizeCtrl = null;
    vi.useRealTimers();
  });
  it('renders disconnected standby text with zero HTTP requests and no sub-tab or breadcrumb headers', async () => {
    const fake = createFakeFetch();
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    const player = createPlayerStore({ connection });

    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      expect(fake.requests).toHaveLength(0);
      expect(wrapper.find('.lcd-placeholder').exists()).toBe(true);
      expect(wrapper.text()).toContain('Library');
      expect(wrapper.text()).toContain(
        'Connect to an OpenSubsonic server to browse artists, albums, and tracks.',
      );
      expect(wrapper.find('nav[aria-label="Library breadcrumb"]').exists()).toBe(
        false,
      );
      expect(wrapper.findAll('button')).toHaveLength(0);
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('defaults to Albums view on connect with full-row clickable buttons, empty-row padding, and bottom-pinned pager', async () => {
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

    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [album1, album2] },
        }),
      ),
    ]);

    const { connection, player } = createConnectedSetup(fake);
    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      expect(requestPaths(fake)).toEqual(['/rest/getAlbumList2']);
      const reqUrl = new URL(fake.requests[0].url);
      expect(reqUrl.searchParams.get('type')).toBe('alphabeticalByName');
      expect(reqUrl.searchParams.get('size')).toBe('8');
      expect(reqUrl.searchParams.get('offset')).toBe('0');

      expect((wrapper.get('#album-list-size').element as HTMLSelectElement).value).toBe(
        'auto',
      );
      expect(wrapper.get('ul.lib-list').classes()).toContain('lib-list--autofit');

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
      expect(pager.text()).toContain('Offset 0 • Showing 2');
      const nextBtn = pager
        .findAll('button')
        .find((btn) => btn.text() === 'Next')!;
      expect((nextBtn.element as HTMLButtonElement).disabled).toBe(true);
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('renders No albums found with zero empty-row placeholders when active sort returns 0 albums', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [] },
        }),
      ),
    ]);

    const { connection, player } = createConnectedSetup(fake);
    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      expect(wrapper.get('.lcd-placeholder').text()).toContain(
        'No albums found.',
      );
      expect(wrapper.findAll('.lib-row--empty')).toHaveLength(0);
      const pager = wrapper.get('.lib-pager');
      expect(pager.text()).toContain('Offset 0 • Showing 0');
      const nextBtn = pager
        .findAll('button')
        .find((btn) => btn.text() === 'Next')!;
      expect((nextBtn.element as HTMLButtonElement).disabled).toBe(true);
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('opens an album by clicking its full-row button, shows plain artist metadata, updates PlayerStore, and returns to Albums on Back', async () => {
    const album1 = makeAlbum({
      id: 'al_1',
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
      albumId: 'al_1',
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
      albumId: 'al_1',
      artistId: 'ar_b',
      track: 2,
      duration: 214,
      suffix: 'flac',
      bitRate: 920,
    });

    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [album1] },
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          album: makeAlbumWithSongs({
            ...album1,
            song: [track1, track2],
          }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [album1] },
        }),
      ),
    ]);

    const { connection, player } = createConnectedSetup(fake);
    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      await wrapper.get('button.lib-row-btn').trigger('click');
      await flushPromises();

      expect(new URL(fake.requests[1].url).pathname).toBe('/rest/getAlbum');
      expect(new URL(fake.requests[1].url).searchParams.get('id')).toBe('al_1');
      expect(wrapper.find('.lib-breadcrumb-btn').exists()).toBe(false);

      const toolbarMeta = wrapper.get('.lib-toolbar .lib-row-meta');
      expect(toolbarMeta.text()).toBe(
        'Boards of Canada • 2002 • 2 tracks • 7:00 • Electronic',
      );
      expect(wrapper.text()).toContain('Music Is Math');
      expect(wrapper.text()).toContain('Gyroscope');

      const playAlbumBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Play Album')!;
      await playAlbumBtn.trigger('click');

      expect(player.queue.value.map((t) => t.id)).toEqual(['tr_1', 'tr_2']);
      expect(player.currentIndex.value).toBe(0);
      expect(player.isPlaying.value).toBe(true);

      const secondTrackRow = wrapper
        .findAll('.lib-row')
        .find((row) => row.text().includes('Gyroscope'))!;
      await secondTrackRow
        .findAll('button')
        .find((btn) => btn.text() === 'Play')!
        .trigger('click');

      expect(player.queue.value.map((t) => t.id)).toEqual(['tr_2']);
      expect(player.currentTrack.value?.id).toBe('tr_2');

      const firstTrackRow = wrapper
        .findAll('.lib-row')
        .find((row) => row.text().includes('Music Is Math'))!;
      await firstTrackRow
        .findAll('button')
        .find((btn) => btn.text() === '+ Queue')!
        .trigger('click');

      expect(player.queue.value.map((t) => t.id)).toEqual(['tr_2', 'tr_1']);
      expect(
        requestPaths(fake).some((path) => path.includes('getCoverArt')),
      ).toBe(false);

      const backBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Back')!;
      await backBtn.trigger('click');
      await flushPromises();

      expect(new URL(fake.requests[2].url).pathname).toBe('/rest/getAlbumList2');
      expect(wrapper.find('section[aria-label="Albums browser"]').exists()).toBe(
        true,
      );
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('omits blank optional fields cleanly in AlbumTracklistView metadata without stray separators', async () => {
    const track = makeChild({ id: 'tr_plain', title: 'Plain Track' });
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          album: makeAlbumWithSongs({
            id: 'al_plain',
            name: 'Minimal Album',
            artist: '',
            artistId: '',
            songCount: 2,
            duration: 200,
            year: undefined,
            genre: undefined,
            song: [track],
          }),
        }),
      ),
    ]);

    const { connection, player } = createConnectedSetup(fake);
    const wrapper = mount(LibraryBrowser, {
      props: {
        connection,
        player,
        externalTarget: {
          kind: 'album',
          albumId: 'al_plain',
          albumName: 'Minimal Album',
        },
      },
    });
    await flushPromises();

    try {
      expect(wrapper.find('.lib-breadcrumb-btn').exists()).toBe(false);
      expect(wrapper.get('.lib-toolbar .lib-row-meta').text()).toBe(
        '2 tracks • 3:20',
      );
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('handles active/deferred sorts, pageSize switches, pagination, and empty-row padding counts', async () => {
    const page1Albums = Array.from({ length: 10 }, (_, idx) =>
      makeAlbum({
        id: `al_${idx + 1}`,
        name: `Newest Album ${idx + 1}`,
        artist: 'Artist A',
      }),
    );
    const page2Albums = [
      makeAlbum({
        id: 'al_11',
        name: 'Newest Album 11',
        artist: 'Artist A',
      }),
    ];

    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [makeAlbum({ id: 'al_alpha', name: 'Alpha' })] },
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: page1Albums },
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: page1Albums },
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: page2Albums },
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: page1Albums },
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: [] },
        }),
      ),
    ]);

    const { connection, player } = createConnectedSetup(fake);
    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      const sortSelect = wrapper.get('#album-list-sort');
      const sizeSelect = wrapper.get('#album-list-size');

      await sortSelect.setValue('newest');
      await flushPromises();
      await sizeSelect.setValue('10');
      await flushPromises();

      const sizeReqUrl = new URL(fake.requests[2].url);
      expect(sizeReqUrl.pathname).toBe('/rest/getAlbumList2');
      expect(sizeReqUrl.searchParams.get('type')).toBe('newest');
      expect(sizeReqUrl.searchParams.get('size')).toBe('10');
      expect(sizeReqUrl.searchParams.get('offset')).toBe('0');
      expect(wrapper.findAll('.lib-row--interactive')).toHaveLength(10);
      expect(wrapper.findAll('.lib-row--empty')).toHaveLength(0);

      const nextButton = () =>
        wrapper.findAll('button').find((btn) => btn.text() === 'Next')!;
      const prevButton = () =>
        wrapper.findAll('button').find((btn) => btn.text() === 'Prev')!;

      expect((prevButton().element as HTMLButtonElement).disabled).toBe(true);
      expect((nextButton().element as HTMLButtonElement).disabled).toBe(false);

      await nextButton().trigger('click');
      await flushPromises();

      const nextReqUrl = new URL(fake.requests[3].url);
      expect(nextReqUrl.searchParams.get('type')).toBe('newest');
      expect(nextReqUrl.searchParams.get('size')).toBe('10');
      expect(nextReqUrl.searchParams.get('offset')).toBe('10');
      expect(wrapper.text()).toContain('Newest Album 11');
      expect(wrapper.findAll('.lib-row--interactive')).toHaveLength(1);
      expect(wrapper.findAll('.lib-row--empty')).toHaveLength(9);
      expect((nextButton().element as HTMLButtonElement).disabled).toBe(true);
      expect((prevButton().element as HTMLButtonElement).disabled).toBe(false);

      await prevButton().trigger('click');
      await flushPromises();
      expect(new URL(fake.requests[4].url).searchParams.get('offset')).toBe('0');

      await sortSelect.setValue('starred');
      await flushPromises();

      const deferredReqUrl = new URL(fake.requests[5].url);
      expect(deferredReqUrl.searchParams.get('type')).toBe('starred');
      expect(deferredReqUrl.searchParams.get('offset')).toBe('0');
      expect(wrapper.text()).toContain('Deferred sort type "starred"');
      expect(wrapper.findAll('.lib-row--empty')).toHaveLength(0);
      expect((nextButton().element as HTMLButtonElement).disabled).toBe(true);
      expect(
        requestPaths(fake).some((path) => path.includes('getCoverArt')),
      ).toBe(false);
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('deep-links via externalTarget kind=album, opens SongDetailModal with all 21 Child attributes, closes on Escape, and returns to Albums on Back', async () => {
    const detailedSong = makeChild({
      id: 'tr_99',
      parent: 'al_99',
      isDir: false,
      title: 'Midnight Signal',
      album: 'Night Drive',
      artist: 'Chrome Sparks',
      track: 4,
      year: 2023,
      genre: undefined,
      size: 4_194_304,
      contentType: 'audio/mpeg',
      suffix: 'mp3',
      duration: 245,
      bitRate: 320,
      path: 'Chrome Sparks/Night Drive/04 - Midnight Signal.mp3',
      isVideo: false,
      discNumber: 2,
      created: '2025-05-10T08:00:00Z',
      albumId: 'al_99',
      artistId: 'ar_99',
      type: 'music',
    });

    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          album: makeAlbumWithSongs({
            id: 'al_99',
            name: 'Night Drive',
            artist: 'Chrome Sparks',
            artistId: 'ar_99',
            song: [detailedSong],
          }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          song: detailedSong,
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: {
            album: [makeAlbum({ id: 'al_root', name: 'Root Album' })],
          },
        }),
      ),
    ]);

    const { connection, player } = createConnectedSetup(fake);
    const target: LibraryNavigationTarget = {
      kind: 'album',
      albumId: 'al_99',
      albumName: 'Night Drive',
      artistId: 'ar_99',
      artistName: 'Chrome Sparks',
    };

    const wrapper = mount(LibraryBrowser, {
      props: { connection, player, externalTarget: target },
      attachTo: document.body,
    });
    await flushPromises();

    try {
      // Deep-linking straight to an album avoids redundant getArtists/getAlbumList2 calls.
      expect(requestPaths(fake)).toEqual(['/rest/getAlbum']);

      const infoBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Info')!;
      await infoBtn.trigger('click');
      await flushPromises();

      expect(new URL(fake.requests[1].url).pathname).toBe('/rest/getSong');
      expect(new URL(fake.requests[1].url).searchParams.get('id')).toBe('tr_99');

      const dialog = wrapper.get('[role="dialog"]');
      expect(dialog.attributes('aria-modal')).toBe('true');
      expect(dialog.attributes('aria-labelledby')).toBe('song-detail-title');

      const rows = dialog.findAll('.song-meta-item');
      const metaMap = new Map<string, string>();
      for (const row of rows) {
        metaMap.set(row.get('dt').text(), row.get('dd').text());
      }

      const expectedKeys = [
        'id',
        'parent',
        'isDir',
        'title',
        'album',
        'artist',
        'track',
        'year',
        'genre',
        'size',
        'contentType',
        'suffix',
        'duration',
        'bitRate',
        'path',
        'isVideo',
        'discNumber',
        'created',
        'albumId',
        'artistId',
        'type',
      ];
      expect(Array.from(metaMap.keys())).toEqual(expectedKeys);
      expect(metaMap.get('id')).toBe('tr_99');
      expect(metaMap.get('parent')).toBe('al_99');
      expect(metaMap.get('isDir')).toBe('false');
      expect(metaMap.get('title')).toBe('Midnight Signal');
      expect(metaMap.get('album')).toBe('Night Drive');
      expect(metaMap.get('artist')).toBe('Chrome Sparks');
      expect(metaMap.get('track')).toBe('4');
      expect(metaMap.get('year')).toBe('2023');
      expect(metaMap.get('genre')).toBe('—');
      expect(metaMap.get('size')).toContain('4.00 MB');
      expect(metaMap.get('contentType')).toBe('audio/mpeg');
      expect(metaMap.get('suffix')).toBe('mp3');
      expect(metaMap.get('duration')).toContain('4:05');
      expect(metaMap.get('bitRate')).toBe('320 kbps');
      expect(metaMap.get('path')).toBe(
        'Chrome Sparks/Night Drive/04 - Midnight Signal.mp3',
      );
      expect(metaMap.get('isVideo')).toBe('false');
      expect(metaMap.get('discNumber')).toBe('2');
      expect(metaMap.get('created')).toBe('2025-05-10T08:00:00Z');
      expect(metaMap.get('albumId')).toBe('al_99');
      expect(metaMap.get('artistId')).toBe('ar_99');
      expect(metaMap.get('type')).toBe('music');

      await dialog.trigger('keydown', { key: 'Escape' });
      await flushPromises();
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);

      const backBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Back')!;
      await backBtn.trigger('click');
      await flushPromises();

      expect(new URL(fake.requests[2].url).pathname).toBe('/rest/getAlbumList2');
      expect(wrapper.text()).toContain('Root Album');
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('preserves artist navigation across album Back and aborts in-flight getArtist when clicking Back to Albums', async () => {
    const artistB = makeArtist({
      id: 'ar_b',
      name: 'Boards of Canada',
      albumCount: 1,
    });
    const artistAlbum = makeAlbum({
      id: 'al_1',
      name: 'Geogaddi',
      artist: 'Boards of Canada',
      artistId: 'ar_b',
    });
    const staleAlbum = makeAlbum({
      id: 'al_stale',
      name: 'Stale Deferred Album',
      artist: 'Boards of Canada',
      artistId: 'ar_b',
    });
    const rootAlbum = makeAlbum({
      id: 'al_root',
      name: 'Root Album',
      artist: 'Stereolab',
    });

    const requestedPathnames: string[] = [];
    let hangNextGetArtist = false;
    let refreshSignal: AbortSignal | undefined;
    let resolveRefreshArtist: ((response: Response) => void) | undefined;

    const customFetch: typeof globalThis.fetch = (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const pathname = new URL(url).pathname;
      requestedPathnames.push(pathname);

      if (pathname === '/rest/getArtist') {
        if (hangNextGetArtist) {
          refreshSignal = init?.signal ?? undefined;
          return new Promise<Response>((resolve) => {
            resolveRefreshArtist = resolve;
          });
        }
        return Promise.resolve(
          makeJsonResponse(
            makeSubsonicOkEnvelope({
              artist: makeArtistWithAlbums({
                ...artistB,
                album: [artistAlbum],
              }),
            }),
          ),
        );
      }
      if (pathname === '/rest/getAlbum') {
        return Promise.resolve(
          makeJsonResponse(
            makeSubsonicOkEnvelope({
              album: makeAlbumWithSongs({
                ...artistAlbum,
                song: [makeChild({ id: 'tr_1', title: 'Music Is Math' })],
              }),
            }),
          ),
        );
      }
      if (pathname === '/rest/getAlbumList2') {
        return Promise.resolve(
          makeJsonResponse(
            makeSubsonicOkEnvelope({
              albumList2: { album: [rootAlbum] },
            }),
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected request to ${pathname}`));
    };

    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: customFetch,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'test-key' },
    });
    const player = createPlayerStore({ connection });

    const wrapper = mount(LibraryBrowser, {
      props: {
        connection,
        player,
        externalTarget: {
          kind: 'artist',
          artistId: 'ar_b',
          artistName: 'Boards of Canada',
        },
      },
    });
    await flushPromises();

    try {
      expect(wrapper.text()).toContain('Boards of Canada');
      expect(wrapper.text()).toContain('Geogaddi');

      const openAlbumBtn = wrapper
        .findAll('.lib-row')
        .find((row) => row.text().includes('Geogaddi'))!
        .findAll('button')
        .find((btn) => btn.text() === 'Open')!;
      await openAlbumBtn.trigger('click');
      await flushPromises();

      expect(wrapper.text()).toContain('Music Is Math');

      const backFromTracklistBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Back')!;
      await backFromTracklistBtn.trigger('click');
      await flushPromises();

      expect(wrapper.text()).toContain('Boards of Canada');
      expect(wrapper.text()).toContain('Geogaddi');

      hangNextGetArtist = true;
      const refreshBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Refresh')!;
      await refreshBtn.trigger('click');
      await flushPromises();

      expect(refreshSignal).toBeDefined();
      expect(refreshSignal!.aborted).toBe(false);
      expect(wrapper.text()).toContain('Loading artist albums...');

      const backToAlbumsBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Back to Albums')!;
      await backToAlbumsBtn.trigger('click');
      await flushPromises();

      expect(refreshSignal!.aborted).toBe(true);
      expect(wrapper.text()).toContain('Root Album');
      expect(requestedPathnames).toContain('/rest/getAlbumList2');
      expect(requestedPathnames).not.toContain('/rest/getArtists');
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);

      // Settling the aborted deferred response must not overwrite state or surface errors.
      resolveRefreshArtist!(
        makeJsonResponse(
          makeSubsonicOkEnvelope({
            artist: makeArtistWithAlbums({
              ...artistB,
              album: [staleAlbum],
            }),
          }),
        ),
      );
      await flushPromises();

      expect(wrapper.text()).toContain('Root Album');
      expect(wrapper.text()).not.toContain('Stale Deferred Album');
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('closes open modal, resets navigation, and renders standby on connection.disconnect()', async () => {
    const song = makeChild({ id: 'tr_5', title: 'Track Five' });
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          album: makeAlbumWithSongs({
            id: 'al_5',
            name: 'Album Five',
            artist: 'Artist Five',
            artistId: 'ar_5',
            song: [song],
          }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          song,
        }),
      ),
    ]);

    const { connection, player } = createConnectedSetup(fake);
    const wrapper = mount(LibraryBrowser, {
      props: {
        connection,
        player,
        externalTarget: {
          kind: 'album',
          albumId: 'al_5',
          albumName: 'Album Five',
          artistId: 'ar_5',
          artistName: 'Artist Five',
        },
      },
    });
    await flushPromises();

    try {
      const infoBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Info')!;
      await infoBtn.trigger('click');
      await flushPromises();

      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);

      connection.disconnect();
      await flushPromises();

      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(wrapper.find('.lcd-placeholder').exists()).toBe(true);
      expect(wrapper.text()).toContain(
        'Connect to an OpenSubsonic server to browse artists, albums, and tracks.',
      );
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('renders accessible role="alert" messages with zero empty-row placeholders when getAlbumList2 or getSong returns a Subsonic error', async () => {
    const fakeAlbumsError = createFakeFetch([
      makeJsonResponse(
        makeSubsonicErrorEnvelope(70, 'Album list not available'),
      ),
    ]);

    const albumsSetup = createConnectedSetup(fakeAlbumsError);
    const albumsWrapper = mount(LibraryBrowser, {
      props: {
        connection: albumsSetup.connection,
        player: albumsSetup.player,
      },
    });
    await flushPromises();

    try {
      const alert = albumsWrapper.get('[role="alert"]');
      expect(alert.text()).toContain('Subsonic error 70: Album list not available');
      expect(albumsWrapper.findAll('.lib-row--empty')).toHaveLength(0);
      expect(albumsWrapper.find('.lib-pager').exists()).toBe(true);
    } finally {
      albumsSetup.player.dispose();
      albumsWrapper.unmount();
    }

    const track = makeChild({ id: 'tr_missing', title: 'Missing Track' });
    const fakeSongError = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          album: makeAlbumWithSongs({
            id: 'al_err',
            name: 'Error Album',
            song: [track],
          }),
        }),
      ),
      makeJsonResponse(makeSubsonicErrorEnvelope(70, 'Song not found')),
    ]);

    const songSetup = createConnectedSetup(fakeSongError);
    const songWrapper = mount(LibraryBrowser, {
      props: {
        connection: songSetup.connection,
        player: songSetup.player,
        externalTarget: {
          kind: 'album',
          albumId: 'al_err',
          albumName: 'Error Album',
        },
      },
    });
    await flushPromises();

    try {
      const infoBtn = songWrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Info')!;
      await infoBtn.trigger('click');
      await flushPromises();

      const dialog = songWrapper.get('[role="dialog"]');
      const modalAlert = dialog.get('[role="alert"]');
      expect(modalAlert.text()).toContain('Subsonic error 70: Song not found');
    } finally {
      songSetup.player.dispose();
      songWrapper.unmount();
    }
  });

  it('auto-fits album page size on debounced ResizeObserver changes, respects explicit size override, recalculates on return to auto, and disconnects on unmount', async () => {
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

    const fake = createFakeFetch([
      // 1. Initial auto load (happy-dom clientHeight === 0 => size=8, offset=0)
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(8, 1) },
        }),
      ),
      // 2. Page 2 (size=8, offset=8)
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
    ]);

    const { connection, player } = createConnectedSetup(fake);
    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      expect(fake.requests).toHaveLength(1);
      expect(new URL(fake.requests[0].url).searchParams.get('size')).toBe('8');
      expect(new URL(fake.requests[0].url).searchParams.get('offset')).toBe('0');

      const viewportEl = wrapper.get('.lib-list-viewport').element;
      expect(activeResizeCtrl.observedElements).toContain(viewportEl);

      // Navigate to page 2 (offset=8).
      const nextBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Next')!;
      await nextBtn.trigger('click');
      await flushPromises();

      expect(fake.requests).toHaveLength(2);
      expect(new URL(fake.requests[1].url).searchParams.get('size')).toBe('8');
      expect(new URL(fake.requests[1].url).searchParams.get('offset')).toBe('8');

      // Update element clientHeight & fire ResizeObserver for 432px (12 rows).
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
      const resizedUrl = new URL(fake.requests[2].url);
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
      expect(new URL(fake.requests[3].url).searchParams.get('size')).toBe('50');
      expect(new URL(fake.requests[3].url).searchParams.get('offset')).toBe('0');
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
      const backToAutoUrl = new URL(fake.requests[4].url);
      expect(backToAutoUrl.searchParams.get('size')).toBe('12');
      expect(backToAutoUrl.searchParams.get('offset')).toBe('0');
      expect(wrapper.get('ul.lib-list').classes()).toContain('lib-list--autofit');

      wrapper.unmount();
      expect(activeResizeCtrl.disconnectCalls).toBe(1);
    } finally {
      player.dispose();
      wrapper.unmount();
      activeResizeCtrl.restore();
      activeResizeCtrl = null;
      vi.useRealTimers();
    }
  });

  it('clamps auto-fit page size to min/max bounds and cancels pending debounced resize fetches on collapse, disconnect, or unmount', async () => {
    vi.useFakeTimers();
    activeResizeCtrl = stubResizeObserver();

    const makePageAlbums = (count: number) =>
      Array.from({ length: count }, (_, idx) =>
        makeAlbum({
          id: `al_clamp_${idx + 1}`,
          name: `Clamp Album ${idx + 1}`,
          artist: 'Clamp Artist',
        }),
      );

    const fake = createFakeFetch([
      // 1. Initial auto load (size=8)
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(2) },
        }),
      ),
      // 2. Min clamp: height=100px => MIN_AUTO_PAGE_SIZE=5
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(2) },
        }),
      ),
      // 3. Max clamp: height=1200px => MAX_AUTO_PAGE_SIZE=24
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(2) },
        }),
      ),
      // 4. Reconnect mount (size=8) before unmount cancellation check
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          albumList2: { album: makePageAlbums(2) },
        }),
      ),
    ]);

    const { connection, player } = createConnectedSetup(fake);
    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      expect(fake.requests).toHaveLength(1);
      const viewportEl = wrapper.get('.lib-list-viewport').element;

      // Very short viewport clamps to MIN_AUTO_PAGE_SIZE (5).
      activeResizeCtrl.trigger(viewportEl, { width: 800, height: 100 });
      vi.advanceTimersByTime(120);
      await flushPromises();

      expect(fake.requests).toHaveLength(2);
      expect(new URL(fake.requests[1].url).searchParams.get('size')).toBe('5');
      expect(new URL(fake.requests[1].url).searchParams.get('offset')).toBe('0');

      // Very tall viewport clamps to MAX_AUTO_PAGE_SIZE (24).
      activeResizeCtrl.trigger(viewportEl, { width: 800, height: 1200 });
      vi.advanceTimersByTime(120);
      await flushPromises();

      expect(fake.requests).toHaveLength(3);
      expect(new URL(fake.requests[2].url).searchParams.get('size')).toBe('24');
      expect(new URL(fake.requests[2].url).searchParams.get('offset')).toBe('0');

      // Non-positive height cancels an already pending debounced resize timer.
      activeResizeCtrl.trigger(viewportEl, { width: 800, height: 432 });
      activeResizeCtrl.trigger(viewportEl, { width: 800, height: 0 });
      vi.advanceTimersByTime(150);
      await flushPromises();
      expect(fake.requests).toHaveLength(3);

      // Disconnecting before debounce elapses cancels pending resize fetch cleanly.
      activeResizeCtrl.trigger(viewportEl, { width: 800, height: 432 });
      connection.disconnect();
      vi.advanceTimersByTime(150);
      await flushPromises();
      expect(fake.requests).toHaveLength(3);

      // Reconnect, trigger a resize, then unmount immediately before 120ms: zero stray requests.
      connection.connect({
        serverUrl: 'https://music.example.com',
        auth: { mode: 'apiKey', apiKey: 'test-key' },
      });
      await flushPromises();
      expect(fake.requests).toHaveLength(4);

      const remountedViewportEl = wrapper.get('.lib-list-viewport').element;
      activeResizeCtrl.trigger(remountedViewportEl, { width: 800, height: 432 });
      wrapper.unmount();
      vi.advanceTimersByTime(150);
      await flushPromises();
      expect(fake.requests).toHaveLength(4);
    } finally {
      player.dispose();
      wrapper.unmount();
      activeResizeCtrl.restore();
      activeResizeCtrl = null;
      vi.useRealTimers();
    }
  });
});
