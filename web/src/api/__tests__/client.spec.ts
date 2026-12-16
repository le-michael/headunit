import { describe, expect, it } from 'vitest';
import {
  createFakeFetch,
  makeAlbum,
  makeAlbumWithSongs,
  makeJsonResponse,
  makeSubsonicErrorEnvelope,
  makeSubsonicOkEnvelope,
  makeUser,
} from '../../test/fixtures';
import { HeadunitClient } from '../client';
import {
  SUBSONIC_API_VERSION,
  SUBSONIC_CLIENT_NAME,
  SUBSONIC_ERROR_CODES,
  SubsonicApiError,
} from '../types';

function parseRelativeUrl(rawUrl: string): URL {
  expect(rawUrl.startsWith('/rest/')).toBe(true);
  return new URL(rawUrl, 'http://localhost');
}

describe('HeadunitClient authentication and same-origin URLs', () => {
  it('sends relative /rest/* requests with salted MD5 token auth and a fresh salt per request', async () => {
    const salts = ['salt000001', 'salt000002'];
    let saltIdx = 0;
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({ user: makeUser() })),
    ]);
    const client = new HeadunitClient({
      auth: { username: 'alice', password: 'pässwörd🎵' },
      fetch: fake.fetch,
      saltGenerator: () => salts[saltIdx++],
    });

    await client.ping();
    const user = await client.getUser();

    expect(user.username).toBe('alice');
    expect(fake.requests).toHaveLength(2);

    const firstUrl = parseRelativeUrl(fake.requests[0].url);
    expect(firstUrl.pathname).toBe('/rest/ping');
    expect(firstUrl.searchParams.get('v')).toBe(SUBSONIC_API_VERSION);
    expect(firstUrl.searchParams.get('c')).toBe(SUBSONIC_CLIENT_NAME);
    expect(firstUrl.searchParams.get('f')).toBe('json');
    expect(firstUrl.searchParams.get('u')).toBe('alice');
    expect(firstUrl.searchParams.get('s')).toBe('salt000001');
    expect(firstUrl.searchParams.get('t')).toBe('8414e7c4270b3ab56ec973ea863208ac');
    expect(firstUrl.searchParams.has('apiKey')).toBe(false);
    expect(firstUrl.searchParams.has('p')).toBe(false);

    const secondUrl = parseRelativeUrl(fake.requests[1].url);
    expect(secondUrl.pathname).toBe('/rest/getUser');
    expect(secondUrl.searchParams.get('u')).toBe('alice');
    expect(secondUrl.searchParams.get('s')).toBe('salt000002');
    expect(secondUrl.searchParams.get('t')).toBe('d4c7d1f2bc4deb08016eae396878ed23');
    expect(secondUrl.searchParams.has('apiKey')).toBe(false);
    expect(secondUrl.searchParams.has('p')).toBe(false);
  });

  it('rejects all methods on an unauthenticated client without calling fetch', async () => {
    const fake = createFakeFetch();
    const client = new HeadunitClient({ fetch: fake.fetch });

    await expect(client.ping()).rejects.toThrow(/not authenticated/i);
    await expect(client.getUser()).rejects.toThrow(/not authenticated/i);
    await expect(
      client.getAlbumList2({ type: 'alphabeticalByName' }),
    ).rejects.toThrow(/not authenticated/i);
    await expect(client.getAlbum('al_1')).rejects.toThrow(/not authenticated/i);
    expect(() => client.buildStreamUrl('tr_1')).toThrow(/not authenticated/i);
    await expect(client.probeStream('tr_1')).rejects.toThrow(/not authenticated/i);
    expect(fake.requests).toHaveLength(0);
  });
});

describe('HeadunitClient typed library endpoints', () => {
  it('calls getUser with optional username and returns the User DTO', async () => {
    const expectedUser = makeUser({ username: 'bob', adminRole: true });
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope({ user: expectedUser })),
    ]);
    const client = new HeadunitClient({
      auth: { username: 'bob', password: 'secret' },
      fetch: fake.fetch,
      saltGenerator: () => 'fixedsalt1',
    });

    const got = await client.getUser('bob');

    expect(got).toEqual(expectedUser);
    const reqUrl = parseRelativeUrl(fake.requests[0].url);
    expect(reqUrl.pathname).toBe('/rest/getUser');
    expect(reqUrl.searchParams.get('username')).toBe('bob');
  });

  it('preserves explicit zero values on getAlbumList2 and parses album list DTO', async () => {
    const albumList2 = { album: [makeAlbum()] };
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope({ albumList2 })),
    ]);
    const client = new HeadunitClient({
      auth: { username: 'alice', password: 'secret' },
      fetch: fake.fetch,
      saltGenerator: () => 'fixedsalt1',
    });

    const got = await client.getAlbumList2({
      type: 'newest',
      size: 0,
      offset: 0,
    });

    expect(got).toEqual(albumList2);
    const reqUrl = parseRelativeUrl(fake.requests[0].url);
    expect(reqUrl.pathname).toBe('/rest/getAlbumList2');
    expect(reqUrl.searchParams.get('type')).toBe('newest');
    expect(reqUrl.searchParams.get('size')).toBe('0');
    expect(reqUrl.searchParams.get('offset')).toBe('0');
  });

  it('calls getAlbum and returns AlbumWithSongsID3', async () => {
    const album = makeAlbumWithSongs({ id: 'al_42', name: 'Midnight Signals' });
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope({ album })),
    ]);
    const client = new HeadunitClient({
      auth: { username: 'alice', password: 'secret' },
      fetch: fake.fetch,
      saltGenerator: () => 'fixedsalt1',
    });

    const got = await client.getAlbum('al_42');

    expect(got).toEqual(album);
    const reqUrl = parseRelativeUrl(fake.requests[0].url);
    expect(reqUrl.pathname).toBe('/rest/getAlbum');
    expect(reqUrl.searchParams.get('id')).toBe('al_42');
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
      invoke: (c: HeadunitClient) => c.ping(),
    },
    {
      code: SUBSONIC_ERROR_CODES.CONFLICTING_AUTH,
      message: 'Conflicting authentication parameters',
      invoke: (c: HeadunitClient) => c.ping(),
    },
    {
      code: SUBSONIC_ERROR_CODES.NOT_AUTHORIZED,
      message: 'User is not authorized',
      invoke: (c: HeadunitClient) => c.getUser('bob'),
    },
    {
      code: SUBSONIC_ERROR_CODES.NOT_FOUND,
      message: 'Album not found',
      invoke: (c: HeadunitClient) => c.getAlbum('al_missing'),
    },
  ])(
    'throws SubsonicApiError for HTTP 200 status="failed" code $code',
    async ({ code, message, invoke }) => {
      const fake = createFakeFetch([
        makeJsonResponse(makeSubsonicErrorEnvelope(code, message)),
      ]);
      const client = new HeadunitClient({
        auth: { username: 'alice', password: 'secret' },
        fetch: fake.fetch,
        saltGenerator: () => 'fixedsalt1',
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
    },
  );

  it('rejects cleanly on HTTP 500 and malformed JSON', async () => {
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
    const client = new HeadunitClient({
      auth: { username: 'alice', password: 'secret' },
      fetch: fake.fetch,
      saltGenerator: () => 'fixedsalt1',
    });

    await expect(client.ping()).rejects.toThrow(/HTTP 500/);
    await expect(client.getAlbum('al_1')).rejects.toThrow(/Malformed/);
  });

  it('rethrows network errors from fetch', async () => {
    const networkFailure = new TypeError('Failed to fetch');
    const fake = createFakeFetch([networkFailure]);
    const client = new HeadunitClient({
      auth: { username: 'alice', password: 'secret' },
      fetch: fake.fetch,
      saltGenerator: () => 'fixedsalt1',
    });

    await expect(client.ping()).rejects.toBe(networkFailure);
  });
});

describe('HeadunitClient.buildStreamUrl', () => {
  it('builds relative /rest/stream URLs with fresh salted MD5 token auth and optional stream params', () => {
    const salts = ['stream_salt_1', 'stream_salt_2'];
    let idx = 0;
    const client = new HeadunitClient({
      auth: { username: 'alice', password: 'pw' },
      saltGenerator: () => salts[idx++],
    });

    const firstRaw = client.buildStreamUrl('tr_2', {
      maxBitRate: 320,
      format: 'mp3',
    });
    const secondRaw = client.buildStreamUrl('tr_3');

    const firstUrl = parseRelativeUrl(firstRaw);
    expect(firstUrl.pathname).toBe('/rest/stream');
    expect(firstUrl.searchParams.get('id')).toBe('tr_2');
    expect(firstUrl.searchParams.get('maxBitRate')).toBe('320');
    expect(firstUrl.searchParams.get('format')).toBe('mp3');
    expect(firstUrl.searchParams.get('v')).toBe(SUBSONIC_API_VERSION);
    expect(firstUrl.searchParams.get('c')).toBe(SUBSONIC_CLIENT_NAME);
    expect(firstUrl.searchParams.get('u')).toBe('alice');
    expect(firstUrl.searchParams.get('s')).toBe('stream_salt_1');
    expect(firstUrl.searchParams.get('t')).toBe('3ecda0b19c0d7ec94622c73485baaa6e');
    expect(firstUrl.searchParams.has('apiKey')).toBe(false);
    expect(firstUrl.searchParams.has('p')).toBe(false);

    const secondUrl = parseRelativeUrl(secondRaw);
    expect(secondUrl.pathname).toBe('/rest/stream');
    expect(secondUrl.searchParams.get('id')).toBe('tr_3');
    expect(secondUrl.searchParams.get('s')).toBe('stream_salt_2');
    expect(secondUrl.searchParams.get('t')).toBe('369510d91c8383d139cd49e01d4bad5b');
  });
});

describe('HeadunitClient.probeStream', () => {
  it('sends Range GET and cancels audio 206 stream without downloading the audio body', async () => {
    let bodyPulled = false;
    let bodyCancelled = false;
    const audioStream = new ReadableStream<Uint8Array>(
      {
        pull() {
          bodyPulled = true;
        },
        cancel() {
          bodyCancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const audioResponse = new Response(audioStream, {
      status: 206,
      statusText: 'Partial Content',
      headers: {
        'Content-Type': 'audio/flac',
        'Content-Range': 'bytes 0-1023/8192',
      },
    });
    const fake = createFakeFetch([audioResponse]);
    const client = new HeadunitClient({
      auth: { username: 'alice', password: 'secret' },
      fetch: fake.fetch,
      saltGenerator: () => 'probesalt1',
    });

    const result = await client.probeStream('tr_9');

    expect(result).toEqual({
      httpStatus: 206,
      contentType: 'audio/flac',
      subsonicError: null,
    });
    expect(bodyPulled).toBe(false);
    expect(bodyCancelled).toBe(true);
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0].method).toBe('GET');
    expect(new Headers(fake.requests[0].headers).get('range')).toBe('bytes=0-1023');

    const reqUrl = parseRelativeUrl(fake.requests[0].url);
    expect(reqUrl.pathname).toBe('/rest/stream');
    expect(reqUrl.searchParams.get('id')).toBe('tr_9');
    expect(reqUrl.searchParams.get('f')).toBe('json');
    expect(reqUrl.searchParams.get('u')).toBe('alice');
    expect(reqUrl.searchParams.get('s')).toBe('probesalt1');
  });

  it('parses JSON Subsonic error envelopes from stream probes', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicErrorEnvelope(SUBSONIC_ERROR_CODES.NOT_FOUND, 'Track not found'),
      ),
    ]);
    const client = new HeadunitClient({
      auth: { username: 'alice', password: 'secret' },
      fetch: fake.fetch,
      saltGenerator: () => 'probesalt2',
    });

    const result = await client.probeStream('tr_missing');

    expect(result).toEqual({
      httpStatus: 200,
      contentType: 'application/json; charset=utf-8',
      subsonicError: {
        code: SUBSONIC_ERROR_CODES.NOT_FOUND,
        message: 'Track not found',
      },
    });
  });

  it('returns non-2xx HTTP statuses without throwing', async () => {
    const fake = createFakeFetch([
      new Response('Not Found', {
        status: 404,
        statusText: 'Not Found',
        headers: { 'Content-Type': 'text/plain' },
      }),
    ]);
    const client = new HeadunitClient({
      auth: { username: 'alice', password: 'secret' },
      fetch: fake.fetch,
      saltGenerator: () => 'probesalt3',
    });

    const result = await client.probeStream('tr_404');

    expect(result).toEqual({
      httpStatus: 404,
      contentType: 'text/plain',
      subsonicError: null,
    });
  });
});
