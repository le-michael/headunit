import { describe, expect, it } from 'vitest';
import {
  makeSubsonicOkEnvelope,
  makeSubsonicXmlError,
  makeSubsonicXmlOk,
} from '../../test/fixtures';
import {
  ENDPOINT_CATALOG,
  ENDPOINT_PRESET_GROUPS,
  buildCurlCommand,
  escapePosixShellArg,
  findEndpointPreset,
  formatPrettyJson,
  formatPrettyXml,
  formatResponseBody,
  getPresetsByGroup,
} from '../endpointCatalog';
import { REDACTED_VALUE } from '../telemetry';

describe('ENDPOINT_CATALOG and preset helpers', () => {
  it('contains all 14 implemented, 5 stub, and 4 edge-case presets with unique IDs', () => {
    expect(ENDPOINT_CATALOG).toHaveLength(23);
    expect(ENDPOINT_PRESET_GROUPS).toEqual([
      { group: 'implemented', label: 'Implemented Endpoints (14)' },
      { group: 'stub', label: 'Compatibility Stubs (5)' },
      { group: 'edge', label: 'Edge-Case Presets (4)' },
    ]);

    const ids = ENDPOINT_CATALOG.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(23);

    expect(getPresetsByGroup('implemented').map((p) => p.id)).toEqual([
      'ping',
      'getLicense',
      'getOpenSubsonicExtensions',
      'tokenInfo',
      'getUser',
      'getScanStatus',
      'getMusicFolders',
      'getArtists',
      'getArtist',
      'getAlbum',
      'getAlbumList2',
      'getSong',
      'search3',
      'stream',
    ]);

    expect(getPresetsByGroup('stub').map((p) => p.id)).toEqual([
      'getGenres',
      'getStarred2',
      'getPlaylists',
      'getCoverArt',
      'scrobble',
    ]);

    expect(getPresetsByGroup('edge').map((p) => p.id)).toEqual([
      'edge-stream-head',
      'edge-stream-range',
      'edge-plaintext-auth',
      'edge-token-info-mode',
    ]);
  });

  it('defines expected auth, method, format, header, and param defaults for key presets', () => {
    const extensions = findEndpointPreset('getOpenSubsonicExtensions');
    expect(extensions?.includeAuth).toBe(false);
    expect(extensions?.params).toEqual([]);

    const getUser = findEndpointPreset('getUser');
    expect(getUser?.includeAuth).toBe(true);
    expect(getUser?.params).toEqual([]);

    const search3 = findEndpointPreset('search3');
    expect(search3?.params).toEqual([
      { key: 'query', value: '""' },
      { key: 'artistCount', value: '20' },
      { key: 'albumCount', value: '20' },
      { key: 'songCount', value: '20' },
    ]);

    const stream = findEndpointPreset('stream');
    expect(stream?.format).toBe('none');
    expect(stream?.params).toEqual([
      { key: 'id', value: 'tr_1', placeholder: 'tr_...' },
    ]);

    const getCoverArt = findEndpointPreset('getCoverArt');
    expect(getCoverArt?.group).toBe('stub');
    expect(getCoverArt?.params).toEqual([
      { key: 'id', value: 'al_1', placeholder: 'al_...' },
    ]);

    const streamHead = findEndpointPreset('edge-stream-head');
    expect(streamHead?.method).toBe('HEAD');
    expect(streamHead?.endpoint).toBe('stream');

    const streamRange = findEndpointPreset('edge-stream-range');
    expect(streamRange?.method).toBe('GET');
    expect(streamRange?.rangeHeader).toBe('bytes=0-63');

    const plaintextAuth = findEndpointPreset('edge-plaintext-auth');
    expect(plaintextAuth?.includeAuth).toBe(false);
    expect(plaintextAuth?.endpoint).toBe('ping');
    expect(plaintextAuth?.params).toEqual([
      { key: 'u', value: 'alice' },
      { key: 'p', value: 'sample-plaintext' },
    ]);

    expect(findEndpointPreset('does-not-exist')).toBeUndefined();
  });
});

describe('formatPrettyJson, formatPrettyXml, and formatResponseBody', () => {
  it('formats valid JSON with 2-space indentation and preserves malformed JSON verbatim', () => {
    const envelope = makeSubsonicOkEnvelope({ license: { valid: true } });
    const compact = JSON.stringify(envelope);

    const formatted = formatPrettyJson(compact);

    expect(formatted).toBe(JSON.stringify(envelope, null, 2));
    expect(formatPrettyJson('{malformed-json')).toBe('{malformed-json');
  });

  it('formats XML deterministically while preserving declarations, attributes, and inline text', () => {
    const rawXml = makeSubsonicXmlOk(
      '<artist id="ar_1" name="Sample &amp; Co"><album id="al_1"><name>Debut</name></album><empty/></artist>',
    );

    const formatted = formatPrettyXml(rawXml);

    expect(formatted).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<subsonic-response xmlns="http://subsonic.org/restapi" status="ok" version="1.16.1" type="headunit" serverVersion="0.1.0" openSubsonic="true">',
        '  <artist id="ar_1" name="Sample &amp; Co">',
        '    <album id="al_1">',
        '      <name>Debut</name>',
        '    </album>',
        '    <empty/>',
        '  </artist>',
        '</subsonic-response>',
      ].join('\n'),
    );
  });

  it('returns raw text when XML does not start with < or has unbalanced tags', () => {
    expect(formatPrettyXml('plain text body')).toBe('plain text body');
    expect(formatPrettyXml('<subsonic-response><unclosed>')).toBe(
      '<subsonic-response><unclosed>',
    );
  });

  it('formats JSON, XML, binary, empty, and HEAD payloads appropriately in formatResponseBody', () => {
    const jsonText = JSON.stringify(makeSubsonicOkEnvelope());
    expect(formatResponseBody('application/json; charset=utf-8', jsonText, jsonText.length, 'GET')).toBe(
      JSON.stringify(makeSubsonicOkEnvelope(), null, 2),
    );

    const xmlError = makeSubsonicXmlError(70, 'Cover art not found');
    expect(formatResponseBody('application/xml; charset=utf-8', xmlError, xmlError.length, 'GET')).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<subsonic-response xmlns="http://subsonic.org/restapi" status="failed" version="1.16.1" type="headunit" serverVersion="0.1.0" openSubsonic="true">',
        '  <error code="70" message="Cover art not found"/>',
        '</subsonic-response>',
      ].join('\n'),
    );

    expect(formatResponseBody('', '{"ok":true}', 11, 'GET')).toBe('{\n  "ok": true\n}');
    expect(formatResponseBody('', '<ping><ok/></ping>', 18, 'GET')).toBe(
      '<ping>\n  <ok/>\n</ping>',
    );
    expect(formatResponseBody('text/plain', 'hello world', 11, 'GET')).toBe('hello world');
    expect(formatResponseBody('application/json', '{invalid', 8, 'GET')).toBe('{invalid');
    expect(formatResponseBody('audio/flac', null, 2048, 'GET')).toBe(
      'Binary payload (2.0 KB, 2048 bytes, audio/flac)',
    );
    expect(formatResponseBody('', null, 64, 'GET')).toBe(
      'Binary payload (64 B, 64 bytes)',
    );
    expect(formatResponseBody('application/json', null, 0, 'HEAD')).toBe(
      '(no response body — HEAD request)',
    );
    expect(formatResponseBody('application/json', '', 0, 'HEAD')).toBe(
      '(no response body — HEAD request)',
    );
    expect(formatResponseBody('application/json', '   ', 3, 'GET')).toBe('(empty body)');
    expect(formatResponseBody('application/json', null, 0, 'GET')).toBe('(empty body)');
  });
});

describe('escapePosixShellArg and buildCurlCommand', () => {
  it('escapes single quotes safely for POSIX shells', () => {
    expect(escapePosixShellArg('plain')).toBe("'plain'");
    expect(escapePosixShellArg("alice's track")).toBe("'alice'\\''s track'");
  });

  it('builds a redacted GET curl command with sorted headers', () => {
    const cmd = buildCurlCommand({
      method: 'GET',
      url: 'http://localhost:4533/rest/ping?u=alice&apiKey=secret-key&t=md5token&p=plain&v=1.16.1',
      requestHeaders: {
        'X-Custom': "O'Brien",
        Authorization: 'Bearer super-secret',
        Accept: 'application/json',
      },
    });

    expect(cmd).toBe(
      `curl -sS -H 'Accept: application/json' -H 'Authorization: ${REDACTED_VALUE}' -H 'X-Custom: O'\\''Brien' 'http://localhost:4533/rest/ping?u=alice&apiKey=${REDACTED_VALUE}&t=${REDACTED_VALUE}&p=${REDACTED_VALUE}&v=1.16.1'`,
    );
    expect(cmd).not.toContain('secret-key');
    expect(cmd).not.toContain('md5token');
    expect(cmd).not.toContain('plain');
    expect(cmd).not.toContain('super-secret');
  });

  it('builds a redacted POST curl command using --data-raw even with leading @ and single quotes', () => {
    const cmd = buildCurlCommand({
      method: 'POST',
      url: 'http://localhost:4533/rest/search3?apiKey=top-secret',
      requestHeaders: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: 'Basic abc123',
      },
      requestBody: "query=@/etc/passwd&note=don't-leak&t=tok123&p=pass123&apiKey=k999&f=json",
    });

    expect(cmd).toBe(
      `curl -sS -X POST -H 'Authorization: ${REDACTED_VALUE}' -H 'Content-Type: application/x-www-form-urlencoded' --data-raw 'query=@/etc/passwd&note=don'\\''t-leak&t=${REDACTED_VALUE}&p=${REDACTED_VALUE}&apiKey=${REDACTED_VALUE}&f=json' 'http://localhost:4533/rest/search3?apiKey=${REDACTED_VALUE}'`,
    );
    expect(cmd).toContain('--data-raw ');
    expect(cmd).not.toContain(' --data ');
    expect(cmd).not.toContain('top-secret');
    expect(cmd).not.toContain('abc123');
    expect(cmd).not.toContain('tok123');
    expect(cmd).not.toContain('pass123');
    expect(cmd).not.toContain('k999');
  });

  it('omits --data-raw for POST when body is null or empty and uses -I for HEAD', () => {
    const emptyPost = buildCurlCommand({
      method: 'POST',
      url: 'http://localhost:4533/rest/ping',
      requestBody: null,
    });
    expect(emptyPost).toBe("curl -sS -X POST 'http://localhost:4533/rest/ping'");

    const headCmd = buildCurlCommand({
      method: 'HEAD',
      url: 'http://localhost:4533/rest/stream?id=tr_1&t=secret',
      requestHeaders: {
        Range: 'bytes=0-63',
      },
    });
    expect(headCmd).toBe(
      `curl -sS -I -H 'Range: bytes=0-63' 'http://localhost:4533/rest/stream?id=tr_1&t=${REDACTED_VALUE}'`,
    );
  });
});
