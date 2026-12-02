import { describe, expect, it } from 'vitest';
import {
  createFakeFetch,
  makeAlbumWithSongs,
  makeArtistWithAlbums,
  makeArtistsIndex,
  makeBinaryResponse,
  makeChild,
  makeJsonResponse,
  makeMusicFolder,
  makeScanStatus,
  makeSearchResult3,
  makeSubsonicErrorEnvelope,
  makeSubsonicOkEnvelope,
  makeSubsonicXmlError,
  makeUser,
  makeXmlResponse,
} from '../../test/fixtures';
import { HeadunitClient } from '../client';
import { REDACTED_VALUE, TelemetryStore } from '../telemetry';
import {
  SUBSONIC_API_VERSION,
  SUBSONIC_CLIENT_NAME,
  SUBSONIC_ERROR_CODES,
  SubsonicApiError,
} from '../types';

describe('HeadunitClient.getOpenSubsonicExtensions', () => {
  it('sends v=1.16.1, c=headunit-web, f=json without auth, strips trailing slashes, and never calls /healthz', async () => {
    const extensions = [{ name: 'apiKeyAuthentication', versions: [1] }];
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({ openSubsonicExtensions: extensions }),
      ),
    ]);
    const telemetry = new TelemetryStore();
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533///',
      fetch: fake.fetch,
      telemetry,
    });

    const result = await client.getOpenSubsonicExtensions();

    expect(result).toEqual(extensions);
    expect(fake.requests).toHaveLength(1);
    const reqUrl = new URL(fake.requests[0].url);
    expect(reqUrl.origin + reqUrl.pathname).toBe(
      'http://localhost:4533/rest/getOpenSubsonicExtensions',
    );
    expect(reqUrl.pathname).not.toContain('/healthz');
    expect(reqUrl.searchParams.get('v')).toBe(SUBSONIC_API_VERSION);
    expect(reqUrl.searchParams.get('c')).toBe(SUBSONIC_CLIENT_NAME);
    expect(reqUrl.searchParams.get('f')).toBe('json');
    expect(reqUrl.searchParams.has('apiKey')).toBe(false);
    expect(reqUrl.searchParams.has('u')).toBe(false);
    expect(reqUrl.searchParams.has('t')).toBe(false);
    expect(reqUrl.searchParams.has('s')).toBe(false);
    expect(telemetry.getEntries()).toHaveLength(1);
    expect(telemetry.getEntries()[0].endpoint).toBe('getOpenSubsonicExtensions');
  });

  it('omits auth parameters even when apiKey or token auth is configured', async () => {
    const extensions = [{ name: 'apiKeyAuthentication', versions: [1] }];
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({ openSubsonicExtensions: extensions }),
      ),
    ]);
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'secret-api-key' },
      fetch: fake.fetch,
    });

    const result = await client.getOpenSubsonicExtensions();

    expect(result).toEqual(extensions);
    const reqUrl = new URL(fake.requests[0].url);
    expect(reqUrl.searchParams.has('apiKey')).toBe(false);
    expect(reqUrl.searchParams.has('u')).toBe(false);
    expect(reqUrl.searchParams.has('t')).toBe(false);
    expect(reqUrl.searchParams.has('s')).toBe(false);
    expect(reqUrl.searchParams.has('p')).toBe(false);
  });
});

describe('HeadunitClient authentication and transport', () => {
  it('sends apiKey auth without u/t/s/p and redacts apiKey in telemetry', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({ tokenInfo: { username: 'alice' } }),
      ),
    ]);
    const telemetry = new TelemetryStore();
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533/',
      auth: { mode: 'apiKey', apiKey: 'secret-key-123' },
      fetch: fake.fetch,
      telemetry,
    });

    const info = await client.tokenInfo();

    expect(info).toEqual({ username: 'alice' });
    const reqUrl = new URL(fake.requests[0].url);
    expect(reqUrl.pathname).toBe('/rest/tokenInfo');
    expect(reqUrl.searchParams.get('v')).toBe(SUBSONIC_API_VERSION);
    expect(reqUrl.searchParams.get('c')).toBe(SUBSONIC_CLIENT_NAME);
    expect(reqUrl.searchParams.get('f')).toBe('json');
    expect(reqUrl.searchParams.get('apiKey')).toBe('secret-key-123');
    expect(reqUrl.searchParams.has('u')).toBe(false);
    expect(reqUrl.searchParams.has('t')).toBe(false);
    expect(reqUrl.searchParams.has('s')).toBe(false);
    expect(reqUrl.searchParams.has('p')).toBe(false);

    const entry = telemetry.getEntries()[0];
    expect(entry.url).toContain(`apiKey=${REDACTED_VALUE}`);
    expect(entry.url).not.toContain('secret-key-123');
  });

  it('sends salted MD5 token auth with a fresh salt per request and redacts t in telemetry', async () => {
    const salts = ['salt000001', 'salt000002'];
    let saltIdx = 0;
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({ user: makeUser() })),
    ]);
    const telemetry = new TelemetryStore();
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533',
      auth: { mode: 'token', username: 'alice', password: 'pässwörd🎵' },
      fetch: fake.fetch,
      telemetry,
      saltGenerator: () => salts[saltIdx++],
    });

    await client.ping();
    const user = await client.getUser();

    expect(user.username).toBe('alice');
    expect(fake.requests).toHaveLength(2);

    const firstUrl = new URL(fake.requests[0].url);
    expect(firstUrl.searchParams.get('u')).toBe('alice');
    expect(firstUrl.searchParams.get('s')).toBe('salt000001');
    expect(firstUrl.searchParams.get('t')).toBe('8414e7c4270b3ab56ec973ea863208ac');
    expect(firstUrl.searchParams.has('apiKey')).toBe(false);
    expect(firstUrl.searchParams.has('p')).toBe(false);

    const secondUrl = new URL(fake.requests[1].url);
    expect(secondUrl.searchParams.get('u')).toBe('alice');
    expect(secondUrl.searchParams.get('s')).toBe('salt000002');
    expect(secondUrl.searchParams.get('t')).toBe('d4c7d1f2bc4deb08016eae396878ed23');

    const entries = telemetry.getEntries();
    expect(entries).toHaveLength(2);
    expect(entries[0].url).toContain(`t=${REDACTED_VALUE}`);
    expect(entries[0].url).toContain('u=alice');
    expect(entries[0].url).toContain('s=salt000001');
    expect(entries[0].url).not.toContain('8414e7c4270b3ab56ec973ea863208ac');
  });

  it('rejects authenticated calls on an unauthenticated client without calling fetch', async () => {
    const fake = createFakeFetch();
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533',
      fetch: fake.fetch,
    });

    await expect(client.ping()).rejects.toThrow(/not authenticated/i);
    await expect(client.tokenInfo()).rejects.toThrow(/not authenticated/i);
    await expect(client.getUser()).rejects.toThrow(/not authenticated/i);
    expect(fake.requests).toHaveLength(0);
  });

  it('uses .view suffix and puts all params solely in POST form body without query string', async () => {
    const scanStatus = makeScanStatus({ scanning: true, count: 99 });
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope({ scanStatus })),
    ]);
    const telemetry = new TelemetryStore();
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533/',
      auth: { mode: 'apiKey', apiKey: 'post-secret-key' },
      useViewSuffix: true,
      method: 'POST',
      fetch: fake.fetch,
      telemetry,
    });

    const got = await client.getScanStatus();

    expect(got).toEqual(scanStatus);
    expect(fake.requests).toHaveLength(1);
    const req = fake.requests[0];
    expect(req.method).toBe('POST');
    expect(req.url).toBe('http://localhost:4533/rest/getScanStatus.view');
    expect(req.url).not.toContain('?');
    expect(new Headers(req.headers).get('content-type')).toBe(
      'application/x-www-form-urlencoded',
    );

    const bodyParams = new URLSearchParams(req.body ?? '');
    expect(bodyParams.get('v')).toBe(SUBSONIC_API_VERSION);
    expect(bodyParams.get('c')).toBe(SUBSONIC_CLIENT_NAME);
    expect(bodyParams.get('f')).toBe('json');
    expect(bodyParams.get('apiKey')).toBe('post-secret-key');

    const entry = telemetry.getEntries()[0];
    expect(entry.method).toBe('POST');
    expect(entry.requestBody).toContain(`apiKey=${REDACTED_VALUE}`);
    expect(entry.requestBody).not.toContain('post-secret-key');
  });
});

describe('HeadunitClient error handling', () => {
  it.each([
    {
      code: SUBSONIC_ERROR_CODES.GENERIC,
      message: 'Internal server error',
      invoke: (c: HeadunitClient) => c.ping(),
    },
    {
      code: SUBSONIC_ERROR_CODES.MISSING_PARAMETER,
      message: "Required parameter 'id' is missing",
      invoke: (c: HeadunitClient) => c.getAlbum(''),
    },
    {
      code: SUBSONIC_ERROR_CODES.WRONG_CREDENTIALS,
      message: 'Wrong username or password',
      invoke: (c: HeadunitClient) => c.ping(),
    },
    {
      code: SUBSONIC_ERROR_CODES.UNSUPPORTED_AUTH,
      message: 'Unsupported authentication method',
      invoke: (c: HeadunitClient) => c.tokenInfo(),
    },
    {
      code: SUBSONIC_ERROR_CODES.CONFLICTING_AUTH,
      message: 'Conflicting authentication parameters',
      invoke: (c: HeadunitClient) => c.ping(),
    },
    {
      code: SUBSONIC_ERROR_CODES.INVALID_API_KEY,
      message: 'Invalid API key',
      invoke: (c: HeadunitClient) => c.ping(),
    },
    {
      code: SUBSONIC_ERROR_CODES.NOT_AUTHORIZED,
      message: 'User is not authorized',
      invoke: (c: HeadunitClient) => c.getUser('bob'),
    },
    {
      code: SUBSONIC_ERROR_CODES.NOT_FOUND,
      message: 'Cover art not found',
      invoke: (c: HeadunitClient) => c.getCoverArt('al_missing'),
    },
  ])(
    'throws SubsonicApiError for HTTP 200 status="failed" code $code',
    async ({ code, message, invoke }) => {
      const fake = createFakeFetch([
        makeJsonResponse(makeSubsonicErrorEnvelope(code, message)),
      ]);
      const telemetry = new TelemetryStore();
      const client = new HeadunitClient({
        baseUrl: 'http://localhost:4533',
        auth: { mode: 'apiKey', apiKey: 'k1' },
        fetch: fake.fetch,
        telemetry,
      });

      let caught: unknown;
      try {
        await invoke(client);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(SubsonicApiError);
      const apiErr = caught as SubsonicApiError;
      expect(apiErr.code).toBe(code);
      expect(apiErr.subsonicMessage).toBe(message);
      expect(apiErr.response?.status).toBe('failed');

      const entry = telemetry.getEntries()[0];
      expect(entry.httpStatus).toBe(200);
      expect(entry.subsonicStatus).toBe('failed');
      expect(entry.subsonicError).toEqual({ code, message });
    },
  );

  it('records telemetry and rejects cleanly on HTTP 500 and malformed JSON', async () => {
    const fake = createFakeFetch([
      new Response('Internal Error', {
        status: 500,
        statusText: 'Internal Server Error',
        headers: { 'Content-Type': 'text/plain' },
      }),
      new Response('{"subsonic-response": {', {
        status: 200,
        statusText: 'OK',
        headers: { 'Content-Type': 'application/json' },
      }),
    ]);
    const telemetry = new TelemetryStore();
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'k1' },
      fetch: fake.fetch,
      telemetry,
    });

    await expect(client.ping()).rejects.toThrow(/HTTP 500/);
    await expect(client.getLicense()).rejects.toThrow(/Malformed/);

    const entries = telemetry.getEntries();
    expect(entries).toHaveLength(2);
    expect(entries[0].httpStatus).toBe(500);
    expect(entries[0].subsonicStatus).toBeNull();
    expect(entries[0].responseBody).toBe('Internal Error');

    expect(entries[1].httpStatus).toBe(200);
    expect(entries[1].subsonicStatus).toBeNull();
    expect(entries[1].responseBody).toBe('{"subsonic-response": {');
  });

  it('records telemetry and rethrows network errors on typed methods', async () => {
    const networkFailure = new TypeError('Failed to fetch');
    const fake = createFakeFetch([networkFailure]);
    const telemetry = new TelemetryStore();
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'k1' },
      fetch: fake.fetch,
      telemetry,
    });

    await expect(client.ping()).rejects.toBe(networkFailure);

    const entries = telemetry.getEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].httpStatus).toBeNull();
    expect(entries[0].networkError).toBe('Failed to fetch');
  });
});

describe('HeadunitClient library and compatibility stub endpoints', () => {
  const okResponse = makeSubsonicOkEnvelope()['subsonic-response'];

  it.each([
    {
      name: 'getLicense',
      expectedPath: '/rest/getLicense',
      expectedParams: {},
      payload: { license: { valid: true } },
      expectedResult: { valid: true },
      invoke: (c: HeadunitClient) => c.getLicense(),
    },
    {
      name: 'getMusicFolders',
      expectedPath: '/rest/getMusicFolders',
      expectedParams: {},
      payload: { musicFolders: { musicFolder: [makeMusicFolder()] } },
      expectedResult: { musicFolder: [makeMusicFolder()] },
      invoke: (c: HeadunitClient) => c.getMusicFolders(),
    },
    {
      name: 'getArtists',
      expectedPath: '/rest/getArtists',
      expectedParams: {},
      payload: { artists: makeArtistsIndex() },
      expectedResult: makeArtistsIndex(),
      invoke: (c: HeadunitClient) => c.getArtists(),
    },
    {
      name: 'getArtist',
      expectedPath: '/rest/getArtist',
      expectedParams: { id: 'ar_1' },
      payload: { artist: makeArtistWithAlbums() },
      expectedResult: makeArtistWithAlbums(),
      invoke: (c: HeadunitClient) => c.getArtist('ar_1'),
    },
    {
      name: 'getAlbum',
      expectedPath: '/rest/getAlbum',
      expectedParams: { id: 'al_1' },
      payload: { album: makeAlbumWithSongs() },
      expectedResult: makeAlbumWithSongs(),
      invoke: (c: HeadunitClient) => c.getAlbum('al_1'),
    },
    {
      name: 'getSong',
      expectedPath: '/rest/getSong',
      expectedParams: { id: 'tr_1' },
      payload: { song: makeChild() },
      expectedResult: makeChild(),
      invoke: (c: HeadunitClient) => c.getSong('tr_1'),
    },
    {
      name: 'getGenres',
      expectedPath: '/rest/getGenres',
      expectedParams: {},
      payload: {
        genres: { genre: [{ value: 'Electronic', songCount: 1, albumCount: 1 }] },
      },
      expectedResult: {
        genre: [{ value: 'Electronic', songCount: 1, albumCount: 1 }],
      },
      invoke: (c: HeadunitClient) => c.getGenres(),
    },
    {
      name: 'getStarred2',
      expectedPath: '/rest/getStarred2',
      expectedParams: {},
      payload: { starred2: { artist: [], album: [], song: [] } },
      expectedResult: { artist: [], album: [], song: [] },
      invoke: (c: HeadunitClient) => c.getStarred2(),
    },
    {
      name: 'getPlaylists',
      expectedPath: '/rest/getPlaylists',
      expectedParams: {},
      payload: { playlists: { playlist: [] } },
      expectedResult: { playlist: [] },
      invoke: (c: HeadunitClient) => c.getPlaylists(),
    },
    {
      name: 'getCoverArt',
      expectedPath: '/rest/getCoverArt',
      expectedParams: { id: 'al_1' },
      payload: {},
      expectedResult: okResponse,
      invoke: (c: HeadunitClient) => c.getCoverArt('al_1'),
    },
    {
      name: 'scrobble',
      expectedPath: '/rest/scrobble',
      expectedParams: { id: 'tr_1', time: '1700000000', submission: 'false' },
      payload: {},
      expectedResult: okResponse,
      invoke: (c: HeadunitClient) =>
        c.scrobble('tr_1', { time: 1700000000, submission: false }),
    },
    {
      name: 'getUser',
      expectedPath: '/rest/getUser',
      expectedParams: { username: 'bob' },
      payload: { user: makeUser({ username: 'bob' }) },
      expectedResult: makeUser({ username: 'bob' }),
      invoke: (c: HeadunitClient) => c.getUser('bob'),
    },
  ])(
    'calls $name at $expectedPath with expected query params and returns exact DTO',
    async ({ expectedPath, expectedParams, payload, expectedResult, invoke }) => {
      const fake = createFakeFetch([
        makeJsonResponse(makeSubsonicOkEnvelope(payload)),
      ]);
      const client = new HeadunitClient({
        baseUrl: 'http://localhost:4533',
        auth: { mode: 'apiKey', apiKey: 'k1' },
        fetch: fake.fetch,
      });

      const result = await invoke(client);

      expect(result).toEqual(expectedResult);
      expect(fake.requests).toHaveLength(1);
      const reqUrl = new URL(fake.requests[0].url);
      expect(reqUrl.pathname).toBe(expectedPath);
      expect(Object.fromEntries(reqUrl.searchParams.entries())).toEqual({
        v: SUBSONIC_API_VERSION,
        c: SUBSONIC_CLIENT_NAME,
        f: 'json',
        apiKey: 'k1',
        ...expectedParams,
      });
    },
  );

  it('preserves explicit zero values on getAlbumList2 and search3 plus empty/bulk queries', async () => {
    const albumList2 = { album: [] };
    const searchResult3 = makeSearchResult3({ artist: [], album: [], song: [] });
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope({ albumList2 })),
      makeJsonResponse(makeSubsonicOkEnvelope({ searchResult3 })),
      makeJsonResponse(makeSubsonicOkEnvelope({ searchResult3 })),
    ]);

    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'k1' },
      fetch: fake.fetch,
    });

    expect(
      await client.getAlbumList2({ type: 'newest', size: 0, offset: 0 }),
    ).toEqual(albumList2);
    expect(await client.search3()).toEqual(searchResult3);
    expect(
      await client.search3({
        query: '""',
        artistCount: 0,
        artistOffset: 0,
        albumCount: 0,
        albumOffset: 0,
        songCount: 0,
        songOffset: 0,
      }),
    ).toEqual(searchResult3);

    const albumListUrl = new URL(fake.requests[0].url);
    expect(albumListUrl.pathname).toBe('/rest/getAlbumList2');
    expect(albumListUrl.searchParams.get('type')).toBe('newest');
    expect(albumListUrl.searchParams.get('size')).toBe('0');
    expect(albumListUrl.searchParams.get('offset')).toBe('0');

    const defaultSearchUrl = new URL(fake.requests[1].url);
    expect(defaultSearchUrl.pathname).toBe('/rest/search3');
    expect(defaultSearchUrl.searchParams.get('query')).toBe('');

    const bulkSearchUrl = new URL(fake.requests[2].url);
    expect(bulkSearchUrl.searchParams.get('query')).toBe('""');
    expect(bulkSearchUrl.searchParams.get('artistCount')).toBe('0');
    expect(bulkSearchUrl.searchParams.get('artistOffset')).toBe('0');
    expect(bulkSearchUrl.searchParams.get('albumCount')).toBe('0');
    expect(bulkSearchUrl.searchParams.get('albumOffset')).toBe('0');
    expect(bulkSearchUrl.searchParams.get('songCount')).toBe('0');
    expect(bulkSearchUrl.searchParams.get('songOffset')).toBe('0');
  });
});

describe('HeadunitClient.buildStreamUrl', () => {
  it('throws when the client is unauthenticated', () => {
    const client = new HeadunitClient({ baseUrl: 'http://localhost:4533' });

    expect(() => client.buildStreamUrl('tr_1')).toThrow(/not authenticated/i);
  });

  it('builds stream URLs with apiKey or fresh salted token auth without recording telemetry', () => {
    const telemetry = new TelemetryStore();
    const apiKeyClient = new HeadunitClient({
      baseUrl: 'http://localhost:4533/',
      auth: { mode: 'apiKey', apiKey: 'stream-key' },
      telemetry,
    });

    const apiKeyUrl = new URL(
      apiKeyClient.buildStreamUrl('tr_1', {
        maxBitRate: 320,
        format: 'mp3',
        useViewSuffix: true,
      }),
    );
    expect(apiKeyUrl.origin + apiKeyUrl.pathname).toBe(
      'http://localhost:4533/rest/stream.view',
    );
    expect(apiKeyUrl.searchParams.get('id')).toBe('tr_1');
    expect(apiKeyUrl.searchParams.get('maxBitRate')).toBe('320');
    expect(apiKeyUrl.searchParams.get('format')).toBe('mp3');
    expect(apiKeyUrl.searchParams.get('v')).toBe(SUBSONIC_API_VERSION);
    expect(apiKeyUrl.searchParams.get('c')).toBe(SUBSONIC_CLIENT_NAME);
    expect(apiKeyUrl.searchParams.get('apiKey')).toBe('stream-key');

    const salts = ['stream_salt_1', 'stream_salt_2'];
    let idx = 0;
    const tokenClient = new HeadunitClient({
      baseUrl: 'http://localhost:4533',
      auth: { mode: 'token', username: 'alice', password: 'pw' },
      telemetry,
      saltGenerator: () => salts[idx++],
    });

    const firstTokenUrl = new URL(tokenClient.buildStreamUrl('tr_2'));
    const secondTokenUrl = new URL(tokenClient.buildStreamUrl('tr_3'));

    expect(firstTokenUrl.pathname).toBe('/rest/stream');
    expect(firstTokenUrl.searchParams.get('s')).toBe('stream_salt_1');
    expect(firstTokenUrl.searchParams.get('t')).toBe(
      '3ecda0b19c0d7ec94622c73485baaa6e',
    );
    expect(secondTokenUrl.searchParams.get('s')).toBe('stream_salt_2');
    expect(secondTokenUrl.searchParams.get('t')).toBe(
      '369510d91c8383d139cd49e01d4bad5b',
    );
    expect(telemetry.getEntries()).toHaveLength(0);
  });
});

describe('HeadunitClient.probeRaw', () => {
  it('parses XML Subsonic error responses without throwing and records telemetry', async () => {
    const xml = makeSubsonicXmlError(40, 'Wrong username or password');
    const fake = createFakeFetch([makeXmlResponse(xml)]);
    const telemetry = new TelemetryStore();
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'k1' },
      fetch: fake.fetch,
      telemetry,
    });

    const res = await client.probeRaw({
      endpoint: 'ping',
      format: 'xml',
    });

    expect(res.httpStatus).toBe(200);
    expect(res.bodyText).toBe(xml);
    expect(res.parsedJson).toBeNull();
    expect(res.subsonicStatus).toBe('failed');
    expect(res.subsonicError).toEqual({
      code: 40,
      message: 'Wrong username or password',
    });

    const reqUrl = new URL(fake.requests[0].url);
    expect(reqUrl.searchParams.get('f')).toBe('xml');

    const entry = telemetry.getEntries()[0];
    expect(entry.subsonicStatus).toBe('failed');
    expect(entry.subsonicError).toEqual({
      code: 40,
      message: 'Wrong username or password',
    });
  });

  it('handles HEAD + Range 206 without reading body and handles binary GET 206 byte length', async () => {
    const audioBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const fake = createFakeFetch([
      new Response(null, {
        status: 206,
        statusText: 'Partial Content',
        headers: {
          'Content-Type': 'audio/flac',
          'Content-Range': 'bytes 0-7/1024',
          'Content-Length': '8',
        },
      }),
      makeBinaryResponse(audioBytes, {
        status: 206,
        statusText: 'Partial Content',
        contentType: 'audio/flac',
        headers: { 'Content-Range': 'bytes 0-7/1024' },
      }),
    ]);
    const telemetry = new TelemetryStore();
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'k1' },
      fetch: fake.fetch,
      telemetry,
    });

    const headRes = await client.probeRaw({
      endpoint: 'stream',
      method: 'HEAD',
      format: 'none',
      params: { id: 'tr_1' },
      headers: { Range: 'bytes=0-7' },
    });

    expect(headRes.method).toBe('HEAD');
    expect(headRes.httpStatus).toBe(206);
    expect(headRes.headers['content-range']).toBe('bytes 0-7/1024');
    expect(headRes.bodyText).toBeNull();
    expect(headRes.bodyByteLength).toBe(0);
    expect(headRes.latencyMs).toBeGreaterThanOrEqual(0);
    expect(new Headers(fake.requests[0].headers).get('range')).toBe('bytes=0-7');
    expect(new URL(fake.requests[0].url).searchParams.has('f')).toBe(false);

    const getRes = await client.probeRaw({
      endpoint: 'stream',
      method: 'GET',
      format: 'none',
      params: { id: 'tr_1' },
      headers: { Range: 'bytes=0-7' },
    });

    expect(getRes.httpStatus).toBe(206);
    expect(getRes.bodyText).toBeNull();
    expect(getRes.bodyByteLength).toBe(8);
    expect(telemetry.getEntries()).toHaveLength(2);
    expect(telemetry.getEntries()[1].responseByteLength).toBe(8);
  });

  it('returns non-2xx 416 responses without throwing and supports negative plaintext p= probes', async () => {
    const fake = createFakeFetch([
      new Response('Range Not Satisfiable', {
        status: 416,
        statusText: 'Range Not Satisfiable',
        headers: { 'Content-Type': 'text/plain' },
      }),
      makeJsonResponse(
        makeSubsonicErrorEnvelope(
          SUBSONIC_ERROR_CODES.UNSUPPORTED_AUTH,
          'Plaintext password auth is not supported',
        ),
      ),
    ]);
    const telemetry = new TelemetryStore();
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'configured-key' },
      fetch: fake.fetch,
      telemetry,
    });

    const rangeRes = await client.probeRaw({
      endpoint: 'stream',
      format: 'none',
      params: { id: 'tr_1' },
      headers: { Range: 'bytes=999999-' },
    });
    expect(rangeRes.httpStatus).toBe(416);
    expect(rangeRes.bodyText).toBe('Range Not Satisfiable');

    const negRes = await client.probeRaw({
      endpoint: 'ping',
      includeAuth: false,
      params: { u: 'alice', p: 'plaintext-secret' },
    });

    expect(negRes.httpStatus).toBe(200);
    expect(negRes.subsonicStatus).toBe('failed');
    expect(negRes.subsonicError?.code).toBe(SUBSONIC_ERROR_CODES.UNSUPPORTED_AUTH);
    expect(negRes.url).toContain(`p=${REDACTED_VALUE}`);
    expect(negRes.url).not.toContain('plaintext-secret');

    const wireUrl = new URL(fake.requests[1].url);
    expect(wireUrl.searchParams.has('apiKey')).toBe(false);
    expect(wireUrl.searchParams.get('p')).toBe('plaintext-secret');

    const entries = telemetry.getEntries();
    expect(entries).toHaveLength(2);
    expect(entries[1].url).toContain(`p=${REDACTED_VALUE}`);
    expect(entries[1].url).not.toContain('plaintext-secret');
  });

  it('records telemetry with networkError and rethrows on fetch rejection', async () => {
    const err = new TypeError('NetworkError when attempting to fetch resource');
    const fake = createFakeFetch([err]);
    const telemetry = new TelemetryStore();
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'secret' },
      fetch: fake.fetch,
      telemetry,
    });

    await expect(client.probeRaw({ endpoint: 'ping' })).rejects.toBe(err);

    const entries = telemetry.getEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].httpStatus).toBeNull();
    expect(entries[0].networkError).toBe(
      'NetworkError when attempting to fetch resource',
    );
    expect(entries[0].url).toContain(`apiKey=${REDACTED_VALUE}`);
  });

  it('defaults includeAuth to false for getOpenSubsonicExtensions.view probes', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope({ openSubsonicExtensions: [] })),
    ]);
    const client = new HeadunitClient({
      baseUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'secret-key' },
      fetch: fake.fetch,
    });

    const res = await client.probeRaw({
      endpoint: 'getOpenSubsonicExtensions.view',
    });

    expect(res.httpStatus).toBe(200);
    const reqUrl = new URL(fake.requests[0].url);
    expect(reqUrl.pathname).toBe('/rest/getOpenSubsonicExtensions.view');
    expect(reqUrl.searchParams.has('apiKey')).toBe(false);
    expect(reqUrl.searchParams.has('u')).toBe(false);
    expect(reqUrl.searchParams.has('t')).toBe(false);
    expect(reqUrl.searchParams.has('s')).toBe(false);
  });
});
