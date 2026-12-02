import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { createConnectionStore } from '../../state/connection';
import { createPlayerStore } from '../../state/player';
import {
  createFakeFetch,
  createMemoryStorage,
  makeAlbum,
  makeAlbumWithSongs,
  makeArtist,
  makeArtistWithAlbums,
  makeArtistsIndex,
  makeChild,
  makeJsonResponse,
  makeMusicFolder,
  makeSubsonicErrorEnvelope,
  makeSubsonicOkEnvelope,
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
  it('renders disconnected standby text and makes zero HTTP requests', async () => {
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
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('filters artists via A-Z/# jump bar, drills down to album tracks, and updates PlayerStore with zero getCoverArt requests', async () => {
    const artistB = makeArtist({ id: 'ar_b', name: 'Boards of Canada', albumCount: 1 });
    const artistS = makeArtist({ id: 'ar_s', name: 'Stereolab', albumCount: 2 });
    const artistHash = makeArtist({ id: 'ar_h', name: '1991', albumCount: 1 });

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
          artists: makeArtistsIndex({
            index: [
              { name: 'B', artist: [artistB] },
              { name: 'S', artist: [artistS] },
              { name: '#', artist: [artistHash] },
            ],
          }),
        }),
      ),
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          artist: makeArtistWithAlbums({
            ...artistB,
            album: [album1],
          }),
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
    ]);

    const { connection, player } = createConnectedSetup(fake);
    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      expect(requestPaths(fake)).toEqual(['/rest/getArtists']);
      expect(wrapper.text()).toContain('Boards of Canada');
      expect(wrapper.text()).toContain('Stereolab');
      expect(wrapper.text()).toContain('1991');

      const jumpBar = wrapper.get('[aria-label="Artist index jump bar"]');
      const findJumpKey = (label: string) =>
        jumpBar.findAll('button').find((btn) => btn.text() === label)!;

      expect((findJumpKey('A').element as HTMLButtonElement).disabled).toBe(true);
      expect((findJumpKey('B').element as HTMLButtonElement).disabled).toBe(false);
      expect((findJumpKey('S').element as HTMLButtonElement).disabled).toBe(false);
      expect((findJumpKey('#').element as HTMLButtonElement).disabled).toBe(false);

      await findJumpKey('B').trigger('click');
      expect(wrapper.text()).toContain('Boards of Canada');
      expect(wrapper.text()).not.toContain('Stereolab');
      expect(wrapper.text()).not.toContain('1991');

      await findJumpKey('#').trigger('click');
      expect(wrapper.text()).toContain('1991');
      expect(wrapper.text()).not.toContain('Boards of Canada');

      await findJumpKey('B').trigger('click');
      const openArtistBtn = wrapper
        .findAll('.lib-row')
        .find((row) => row.text().includes('Boards of Canada'))!
        .get('button');
      await openArtistBtn.trigger('click');
      await flushPromises();

      expect(new URL(fake.requests[1].url).pathname).toBe('/rest/getArtist');
      expect(new URL(fake.requests[1].url).searchParams.get('id')).toBe('ar_b');

      const breadcrumb = wrapper.get('nav[aria-label="Library breadcrumb"]');
      expect(breadcrumb.text()).toContain('Artists');
      expect(breadcrumb.text()).toContain('Boards of Canada');
      expect(wrapper.text()).toContain('Geogaddi');

      const openAlbumBtn = wrapper
        .findAll('.lib-row')
        .find((row) => row.text().includes('Geogaddi'))!
        .get('button');
      await openAlbumBtn.trigger('click');
      await flushPromises();

      expect(new URL(fake.requests[2].url).pathname).toBe('/rest/getAlbum');
      expect(new URL(fake.requests[2].url).searchParams.get('id')).toBe('al_1');
      expect(breadcrumb.text()).toContain('Geogaddi');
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
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('handles Albums active/deferred sorts with size/offset pagination and Folders mode', async () => {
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
          artists: makeArtistsIndex(),
        }),
      ),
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
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          musicFolders: {
            musicFolder: [
              makeMusicFolder({ id: 1, name: 'FLAC Archive' }),
              makeMusicFolder({ id: 2, name: 'Live Tapes' }),
            ],
          },
        }),
      ),
    ]);

    const { connection, player } = createConnectedSetup(fake);
    const wrapper = mount(LibraryBrowser, {
      props: { connection, player },
    });
    await flushPromises();

    try {
      const albumsTab = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'ALBUMS')!;
      await albumsTab.trigger('click');
      await flushPromises();

      const sortSelect = wrapper.get('#album-list-sort');
      const sizeSelect = wrapper.get('#album-list-size');

      await sortSelect.setValue('newest');
      await flushPromises();
      await sizeSelect.setValue('10');
      await flushPromises();

      const sizeReqUrl = new URL(fake.requests[3].url);
      expect(sizeReqUrl.pathname).toBe('/rest/getAlbumList2');
      expect(sizeReqUrl.searchParams.get('type')).toBe('newest');
      expect(sizeReqUrl.searchParams.get('size')).toBe('10');
      expect(sizeReqUrl.searchParams.get('offset')).toBe('0');

      const nextButton = () =>
        wrapper.findAll('button').find((btn) => btn.text() === 'Next')!;
      const prevButton = () =>
        wrapper.findAll('button').find((btn) => btn.text() === 'Prev')!;

      expect((prevButton().element as HTMLButtonElement).disabled).toBe(true);
      expect((nextButton().element as HTMLButtonElement).disabled).toBe(false);

      await nextButton().trigger('click');
      await flushPromises();

      const nextReqUrl = new URL(fake.requests[4].url);
      expect(nextReqUrl.searchParams.get('type')).toBe('newest');
      expect(nextReqUrl.searchParams.get('size')).toBe('10');
      expect(nextReqUrl.searchParams.get('offset')).toBe('10');
      expect(wrapper.text()).toContain('Newest Album 11');
      expect((nextButton().element as HTMLButtonElement).disabled).toBe(true);
      expect((prevButton().element as HTMLButtonElement).disabled).toBe(false);

      await prevButton().trigger('click');
      await flushPromises();
      expect(new URL(fake.requests[5].url).searchParams.get('offset')).toBe('0');

      await sortSelect.setValue('starred');
      await flushPromises();

      const deferredReqUrl = new URL(fake.requests[6].url);
      expect(deferredReqUrl.searchParams.get('type')).toBe('starred');
      expect(deferredReqUrl.searchParams.get('offset')).toBe('0');
      expect(wrapper.text()).toContain('Deferred sort type "starred"');
      expect((nextButton().element as HTMLButtonElement).disabled).toBe(true);

      const foldersTab = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'FOLDERS')!;
      await foldersTab.trigger('click');
      await flushPromises();

      expect(new URL(fake.requests[7].url).pathname).toBe('/rest/getMusicFolders');
      expect(wrapper.text()).toContain('FLAC Archive');
      expect(wrapper.text()).toContain('Live Tapes');
      expect(
        requestPaths(fake).some((path) => path.includes('getCoverArt')),
      ).toBe(false);
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('opens SongDetailModal with all 21 Child attributes and closes on Escape', async () => {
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
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('closes open modal, resets breadcrumbs, and renders standby on connection.disconnect()', async () => {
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
      expect(wrapper.find('nav[aria-label="Library breadcrumb"]').exists()).toBe(true);

      connection.disconnect();
      await flushPromises();

      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(wrapper.find('nav[aria-label="Library breadcrumb"]').exists()).toBe(false);
      expect(wrapper.find('.lcd-placeholder').exists()).toBe(true);
      expect(wrapper.text()).toContain(
        'Connect to an OpenSubsonic server to browse artists, albums, and tracks.',
      );
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('renders accessible role="alert" messages when getArtists or getSong returns a Subsonic error', async () => {
    const fakeArtistsError = createFakeFetch([
      makeJsonResponse(
        makeSubsonicErrorEnvelope(70, 'Artist index not found'),
      ),
    ]);

    const artistsSetup = createConnectedSetup(fakeArtistsError);
    const artistsWrapper = mount(LibraryBrowser, {
      props: {
        connection: artistsSetup.connection,
        player: artistsSetup.player,
      },
    });
    await flushPromises();

    try {
      const alert = artistsWrapper.get('[role="alert"]');
      expect(alert.text()).toContain('Subsonic error 70: Artist index not found');
    } finally {
      artistsSetup.player.dispose();
      artistsWrapper.unmount();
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

  it('aborts in-flight getArtist request and restores cached artist index when clicking Back to Artists', async () => {
    const artistB = makeArtist({ id: 'ar_b', name: 'Boards of Canada', albumCount: 1 });
    const staleAlbum = makeAlbum({
      id: 'al_stale',
      name: 'Stale Deferred Album',
      artist: 'Boards of Canada',
      artistId: 'ar_b',
    });

    let artistSignal: AbortSignal | undefined;
    let resolveArtistDetail: ((response: Response) => void) | undefined;

    const customFetch: typeof globalThis.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(url).pathname;
      if (pathname === '/rest/getArtists') {
        return Promise.resolve(
          makeJsonResponse(
            makeSubsonicOkEnvelope({
              artists: makeArtistsIndex({
                index: [{ name: 'B', artist: [artistB] }],
              }),
            }),
          ),
        );
      }
      if (pathname === '/rest/getArtist') {
        artistSignal = init?.signal ?? undefined;
        return new Promise<Response>((resolve) => {
          resolveArtistDetail = resolve;
        });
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
      props: { connection, player },
    });
    await flushPromises();

    try {
      expect(wrapper.text()).toContain('Boards of Canada');

      const openArtistBtn = wrapper
        .findAll('.lib-row')
        .find((row) => row.text().includes('Boards of Canada'))!
        .get('button');
      await openArtistBtn.trigger('click');
      await flushPromises();

      expect(artistSignal).toBeDefined();
      expect(artistSignal!.aborted).toBe(false);
      expect(wrapper.text()).toContain('Loading artist albums...');

      const backBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Back to Artists')!;
      await backBtn.trigger('click');
      await flushPromises();

      expect(artistSignal!.aborted).toBe(true);
      expect(wrapper.text()).toContain('Boards of Canada');
      expect(wrapper.text()).not.toContain('Loading artist index...');
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);

      // Settling the aborted deferred response must not overwrite state or surface errors.
      resolveArtistDetail!(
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

      expect(wrapper.text()).toContain('Boards of Canada');
      expect(wrapper.text()).not.toContain('Stale Deferred Album');
      expect(wrapper.text()).not.toContain('Loading artist index...');
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });
});
