import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import SearchPanel from '../SearchPanel.vue';
import { createConnectionStore } from '../../state/connection';
import { createPlayerStore } from '../../state/player';
import {
  createFakeFetch,
  createMemoryStorage,
  makeAlbum,
  makeArtist,
  makeChild,
  makeJsonResponse,
  makeSearchResult3,
  makeSubsonicErrorEnvelope,
  makeSubsonicOkEnvelope,
} from '../../test/fixtures';

describe('SearchPanel', () => {
  it('renders disconnected placeholder and makes zero network requests', () => {
    const fake = createFakeFetch();
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    const player = createPlayerStore({ connection });

    const wrapper = mount(SearchPanel, {
      props: { connection, player },
    });

    try {
      const placeholder = wrapper.get('.lcd-placeholder');
      expect(placeholder.text()).toContain('Search');
      expect(placeholder.text()).not.toContain('STANDBY');
      expect(wrapper.find('form').exists()).toBe(false);
      expect(fake.requests).toHaveLength(0);
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('submits search3 with custom counts and offsets (preserving explicit 0) and renders results without cover art requests', async () => {
    const artist = makeArtist({ id: 'ar_9', name: 'Boards of Canada', albumCount: 4 });
    const album = makeAlbum({
      id: 'al_9',
      name: 'Music Has the Right to Children',
      artist: 'Boards of Canada',
      artistId: 'ar_9',
      songCount: 18,
      duration: 4230,
      year: 1998,
    });
    const song = makeChild({
      id: 'tr_9',
      title: 'Roygbiv',
      album: 'Music Has the Right to Children',
      artist: 'Boards of Canada',
      albumId: 'al_9',
      artistId: 'ar_9',
      duration: 151,
      suffix: 'flac',
    });

    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          searchResult3: makeSearchResult3({
            artist: [artist],
            album: [album],
            song: [song],
          }),
        }),
      ),
    ]);
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'test-api-key' },
    });
    const player = createPlayerStore({ connection });

    const wrapper = mount(SearchPanel, {
      props: { connection, player },
    });

    try {
      await wrapper.get('#search3-query').setValue('roygbiv');
      await wrapper.get('#search3-artist-count').setValue('0');
      await wrapper.get('#search3-artist-offset').setValue('-3');
      await wrapper.get('#search3-album-count').setValue('5');
      await wrapper.get('#search3-album-offset').setValue('10');
      await wrapper.get('#search3-song-count').setValue('12');
      await wrapper.get('#search3-song-offset').setValue('0');

      await wrapper.get('form.search-form').trigger('submit');
      await flushPromises();

      expect(fake.requests).toHaveLength(1);
      const requestUrl = new URL(fake.requests[0].url);
      expect(requestUrl.pathname).toBe('/rest/search3');
      expect(requestUrl.searchParams.get('query')).toBe('roygbiv');
      expect(requestUrl.searchParams.get('artistCount')).toBe('0');
      expect(requestUrl.searchParams.get('artistOffset')).toBe('0');
      expect(requestUrl.searchParams.get('albumCount')).toBe('5');
      expect(requestUrl.searchParams.get('albumOffset')).toBe('10');
      expect(requestUrl.searchParams.get('songCount')).toBe('12');
      expect(requestUrl.searchParams.get('songOffset')).toBe('0');
      expect(
        fake.requests.some((req) => req.url.includes('getCoverArt')),
      ).toBe(false);

      expect(wrapper.text()).toContain('Boards of Canada');
      expect(wrapper.text()).toContain('Music Has the Right to Children');
      expect(wrapper.text()).toContain('Roygbiv');
      expect(wrapper.text()).toContain('2:31');
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('triggers Bulk Sync (query="") with literal "" and wires artist, album, and song actions', async () => {
    const artist = makeArtist({ id: 'ar_1', name: 'Autechre', albumCount: 2 });
    const album = makeAlbum({
      id: 'al_1',
      name: 'Tri Repetae',
      artist: 'Autechre',
      artistId: 'ar_1',
      songCount: 10,
      duration: 3600,
    });
    const song1 = makeChild({
      id: 'tr_1',
      title: 'Dael',
      album: 'Tri Repetae',
      artist: 'Autechre',
      albumId: 'al_1',
      artistId: 'ar_1',
      duration: 399,
    });
    const song2 = makeChild({
      id: 'tr_2',
      title: 'Clipper',
      album: 'Tri Repetae',
      artist: 'Autechre',
      albumId: 'al_1',
      artistId: 'ar_1',
      duration: 513,
    });

    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          searchResult3: makeSearchResult3({
            artist: [artist],
            album: [album],
            song: [song1, song2],
          }),
        }),
      ),
    ]);
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'test-api-key' },
    });
    const player = createPlayerStore({ connection });

    const wrapper = mount(SearchPanel, {
      props: { connection, player },
    });

    try {
      const bulkSyncButton = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Bulk Sync (query="")');
      expect(bulkSyncButton).toBeDefined();

      await bulkSyncButton!.trigger('click');
      await flushPromises();

      expect(fake.requests).toHaveLength(1);
      const requestUrl = new URL(fake.requests[0].url);
      expect(requestUrl.pathname).toBe('/rest/search3');
      expect(requestUrl.searchParams.get('query')).toBe('""');
      expect(requestUrl.searchParams.get('artistCount')).toBe('20');
      expect(requestUrl.searchParams.get('artistOffset')).toBe('0');
      expect(requestUrl.searchParams.get('albumCount')).toBe('20');
      expect(requestUrl.searchParams.get('albumOffset')).toBe('0');
      expect(requestUrl.searchParams.get('songCount')).toBe('20');
      expect(requestUrl.searchParams.get('songOffset')).toBe('0');
      expect((wrapper.get('#search3-query').element as HTMLInputElement).value).toBe('""');
      expect(
        fake.requests.some((req) => req.url.includes('getCoverArt')),
      ).toBe(false);

      await wrapper.get('button[aria-label="Open artist Autechre"]').trigger('click');
      expect(wrapper.emitted('select-artist')).toEqual([
        [{ artistId: 'ar_1', artistName: 'Autechre' }],
      ]);

      await wrapper.get('button[aria-label="Open album Tri Repetae"]').trigger('click');
      expect(wrapper.emitted('select-album')).toEqual([
        [
          {
            albumId: 'al_1',
            albumName: 'Tri Repetae',
            artistId: 'ar_1',
            artistName: 'Autechre',
          },
        ],
      ]);

      await wrapper.get('button[aria-label="Play Dael"]').trigger('click');
      expect(player.currentTrack.value?.id).toBe('tr_1');
      expect(player.isPlaying.value).toBe(true);
      expect(player.queue.value.map((track) => track.id)).toEqual(['tr_1']);

      await wrapper.get('button[aria-label="Queue Clipper"]').trigger('click');
      expect(player.queue.value.map((track) => track.id)).toEqual(['tr_1', 'tr_2']);

      await wrapper.get('button[aria-label="Inspect Clipper"]').trigger('click');
      expect(wrapper.emitted('inspect-song')).toEqual([['tr_2']]);
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('displays an error alert when search3 returns a Subsonic error or network failure', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicErrorEnvelope(10, 'Missing query parameter')),
      new Error('Network offline'),
    ]);
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'test-api-key' },
    });
    const player = createPlayerStore({ connection });

    const wrapper = mount(SearchPanel, {
      props: { connection, player },
    });

    try {
      await wrapper.get('#search3-query').setValue('test');
      await wrapper.get('form.search-form').trigger('submit');
      await flushPromises();

      expect(wrapper.get('[role="alert"]').text()).toContain(
        'Subsonic error 10: Missing query parameter',
      );

      await wrapper.get('form.search-form').trigger('submit');
      await flushPromises();

      expect(wrapper.get('[role="alert"]').text()).toContain('Network offline');
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });

  it('clears results and returns to placeholder when disconnected', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          searchResult3: makeSearchResult3(),
        }),
      ),
    ]);
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'test-api-key' },
    });
    const player = createPlayerStore({ connection });

    const wrapper = mount(SearchPanel, {
      props: { connection, player },
    });

    try {
      await wrapper.get('#search3-query').setValue('sample');
      await wrapper.get('form.search-form').trigger('submit');
      await flushPromises();

      expect(wrapper.text()).toContain('Sample Track');

      connection.disconnect();
      await flushPromises();

      expect(wrapper.find('.lcd-placeholder').exists()).toBe(true);
      expect(wrapper.find('form').exists()).toBe(false);
      expect(wrapper.text()).not.toContain('Sample Track');
    } finally {
      player.dispose();
      wrapper.unmount();
    }
  });
});
