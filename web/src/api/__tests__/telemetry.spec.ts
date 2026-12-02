import { describe, expect, it } from 'vitest';
import {
  makeSubsonicErrorEnvelope,
  makeSubsonicOkEnvelope,
  makeSubsonicXmlError,
  makeSubsonicXmlOk,
} from '../../test/fixtures';
import {
  DEFAULT_TELEMETRY_CAPACITY,
  REDACTED_VALUE,
  TelemetryStore,
  extractSubsonicMeta,
  redactFormBody,
  redactHeaders,
  redactUrl,
  type TelemetryEntry,
} from '../telemetry';

function makeRecordInput(
  overrides?: Partial<Omit<TelemetryEntry, 'id' | 'timestamp'>>,
): Omit<TelemetryEntry, 'id' | 'timestamp'> {
  return {
    method: 'GET',
    endpoint: 'ping',
    url: 'http://localhost:4533/rest/ping?v=1.16.1&c=headunit-web&f=json',
    requestHeaders: {},
    requestBody: null,
    httpStatus: 200,
    httpStatusText: 'OK',
    latencyMs: 12,
    responseContentType: 'application/json; charset=utf-8',
    responseHeaders: { 'content-type': 'application/json; charset=utf-8' },
    responseBody: JSON.stringify(makeSubsonicOkEnvelope()),
    responseByteLength: 128,
    subsonicStatus: 'ok',
    subsonicError: null,
    networkError: null,
    ...overrides,
  };
}

describe('redactUrl', () => {
  it('redacts apiKey, t, and p in absolute URLs while keeping non-secret params visible', () => {
    const raw =
      'http://localhost:4533/rest/ping?u=alice&t=deadbeef&s=salt123&p=plain&apiKey=secret-key&apikey=lower-key&v=1.16.1&c=headunit-web&f=json';

    const redacted = redactUrl(raw);

    expect(redacted).toBe(
      `http://localhost:4533/rest/ping?u=alice&t=${REDACTED_VALUE}&s=salt123&p=${REDACTED_VALUE}&apiKey=${REDACTED_VALUE}&apikey=${REDACTED_VALUE}&v=1.16.1&c=headunit-web&f=json`,
    );
  });

  it('redacts sensitive query params in relative URLs without throwing and preserves hash fragments', () => {
    const raw = '/rest/ping?apiKey=secret&u=alice&v=1.16.1#player';

    const redacted = redactUrl(raw);

    expect(redacted).toBe(
      `/rest/ping?apiKey=${REDACTED_VALUE}&u=alice&v=1.16.1#player`,
    );
  });

  it('preserves parameter order and duplicate keys for conflicting auth debugging', () => {
    const raw =
      '/rest/ping?t=first-token&u=alice&t=second-token&apiKey=key-1&APIKEY=key-2&s=abc123';

    const redacted = redactUrl(raw);

    expect(redacted).toBe(
      `/rest/ping?t=${REDACTED_VALUE}&u=alice&t=${REDACTED_VALUE}&apiKey=${REDACTED_VALUE}&APIKEY=${REDACTED_VALUE}&s=abc123`,
    );
  });

  it('returns URLs without query strings unchanged', () => {
    expect(redactUrl('http://localhost:4533/rest/ping')).toBe(
      'http://localhost:4533/rest/ping',
    );
    expect(redactUrl('/rest/ping#section')).toBe('/rest/ping#section');
  });
});

describe('redactFormBody', () => {
  it('redacts sensitive keys in application/x-www-form-urlencoded bodies while preserving order and duplicate keys', () => {
    const rawBody =
      'v=1.16.1&c=headunit-web&u=alice&t=tok1&s=salt123&t=tok2&p=pw&apiKey=secret&apikey=secret2';

    const redacted = redactFormBody(rawBody);

    expect(redacted).toBe(
      `v=1.16.1&c=headunit-web&u=alice&t=${REDACTED_VALUE}&s=salt123&t=${REDACTED_VALUE}&p=${REDACTED_VALUE}&apiKey=${REDACTED_VALUE}&apikey=${REDACTED_VALUE}`,
    );
  });

  it('returns null for null input and empty string for empty input', () => {
    expect(redactFormBody(null)).toBeNull();
    expect(redactFormBody('')).toBe('');
  });
});

describe('redactHeaders', () => {
  it('redacts Authorization header case-insensitively without mutating input', () => {
    const original = {
      Authorization: 'Bearer top-secret',
      authorization: 'Basic dXNlcjpwYXNz',
      'Content-Type': 'application/x-www-form-urlencoded',
    };

    const redacted = redactHeaders(original);

    expect(redacted).toEqual({
      Authorization: REDACTED_VALUE,
      authorization: REDACTED_VALUE,
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    expect(original.Authorization).toBe('Bearer top-secret');
  });
});

describe('extractSubsonicMeta', () => {
  it('extracts status ok from JSON Subsonic envelope', () => {
    const body = JSON.stringify(makeSubsonicOkEnvelope());

    const meta = extractSubsonicMeta('application/json; charset=utf-8', body);

    expect(meta).toEqual({ status: 'ok', error: null });
  });

  it('extracts status failed and error details from JSON Subsonic envelope', () => {
    const body = JSON.stringify(
      makeSubsonicErrorEnvelope(40, 'Wrong username or password'),
    );

    const meta = extractSubsonicMeta('application/json', body);

    expect(meta).toEqual({
      status: 'failed',
      error: { code: 40, message: 'Wrong username or password' },
    });
  });

  it('extracts status ok from namespaced XML Subsonic response', () => {
    const xml = makeSubsonicXmlOk('<license valid="true"/>');

    const meta = extractSubsonicMeta('application/xml; charset=utf-8', xml);

    expect(meta).toEqual({ status: 'ok', error: null });
  });

  it('extracts status failed and error code/message from namespaced XML Subsonic response', () => {
    const xml = makeSubsonicXmlError(44, 'Invalid API key');

    const meta = extractSubsonicMeta('text/xml; charset=utf-8', xml);

    expect(meta).toEqual({
      status: 'failed',
      error: { code: 44, message: 'Invalid API key' },
    });
  });

  it('returns null metadata for non-Subsonic, malformed, binary, or empty bodies', () => {
    expect(
      extractSubsonicMeta('application/json', JSON.stringify({ ok: true })),
    ).toEqual({ status: null, error: null });

    expect(
      extractSubsonicMeta('application/json', '{not valid json'),
    ).toEqual({ status: null, error: null });

    expect(
      extractSubsonicMeta('application/xml', '<subsonic-response><broken>'),
    ).toEqual({ status: null, error: null });

    expect(
      extractSubsonicMeta('application/xml', '<other status="ok"/>'),
    ).toEqual({ status: null, error: null });

    expect(
      extractSubsonicMeta('audio/flac', 'fLaCbinarypayload'),
    ).toEqual({ status: null, error: null });

    expect(extractSubsonicMeta('application/json', null)).toEqual({
      status: null,
      error: null,
    });
  });
});

describe('TelemetryStore', () => {
  it('defaults to capacity 100 and evicts oldest entries first when exceeding capacity', () => {
    const store = new TelemetryStore();

    for (let i = 1; i <= 105; i += 1) {
      store.record(makeRecordInput({ endpoint: `ping-${i}` }));
    }

    const entries = store.getEntries();
    expect(DEFAULT_TELEMETRY_CAPACITY).toBe(100);
    expect(entries).toHaveLength(100);
    expect(entries[0]?.endpoint).toBe('ping-6');
    expect(entries[0]?.id).toBe(6);
    expect(entries[99]?.endpoint).toBe('ping-105');
    expect(entries[99]?.id).toBe(105);
  });

  it('supports custom capacity and evicts oldest entries in FIFO order', () => {
    const store = new TelemetryStore(3);

    store.record(makeRecordInput({ endpoint: 'first' }));
    store.record(makeRecordInput({ endpoint: 'second' }));
    store.record(makeRecordInput({ endpoint: 'third' }));
    store.record(makeRecordInput({ endpoint: 'fourth' }));

    expect(store.getEntries().map((entry) => entry.endpoint)).toEqual([
      'second',
      'third',
      'fourth',
    ]);
  });

  it('throws RangeError when capacity is less than 1 or non-integer', () => {
    expect(() => new TelemetryStore(0)).toThrow(RangeError);
    expect(() => new TelemetryStore(-5)).toThrow(RangeError);
    expect(() => new TelemetryStore(2.5)).toThrow(RangeError);
    expect(() => new TelemetryStore(Number.NaN)).toThrow(RangeError);
  });

  it('redacts url, requestHeaders, and requestBody on record and returns immutable snapshots', () => {
    const store = new TelemetryStore(10);

    const recorded = store.record(
      makeRecordInput({
        method: 'POST',
        url: '/rest/getScanStatus?apiKey=url-secret&v=1.16.1',
        requestHeaders: {
          Authorization: 'Bearer header-secret',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        requestBody: 'u=alice&t=body-token&p=body-pass&s=salt123',
      }),
    );

    expect(recorded.url).toBe(
      `/rest/getScanStatus?apiKey=${REDACTED_VALUE}&v=1.16.1`,
    );
    expect(recorded.requestHeaders).toEqual({
      Authorization: REDACTED_VALUE,
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    expect(recorded.requestBody).toBe(
      `u=alice&t=${REDACTED_VALUE}&p=${REDACTED_VALUE}&s=salt123`,
    );

    const snapshot = store.getEntries();
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot[0])).toBe(true);
    expect(snapshot[0]?.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    store.record(makeRecordInput({ endpoint: 'later' }));
    expect(snapshot).toHaveLength(1);
    expect(store.getEntries()).toHaveLength(2);
  });

  it('notifies subscribers on record and clear and stops notifying after unsubscribe', () => {
    const store = new TelemetryStore(10);
    let callCount = 0;
    const unsubscribe = store.subscribe(() => {
      callCount += 1;
    });

    store.record(makeRecordInput({ endpoint: 'ping' }));
    expect(callCount).toBe(1);

    store.clear();
    expect(callCount).toBe(2);
    expect(store.getEntries()).toHaveLength(0);

    unsubscribe();
    store.record(makeRecordInput({ endpoint: 'getLicense' }));
    expect(callCount).toBe(2);
  });

  it('isolates throwing subscribers so record completes and remaining listeners still run', () => {
    const store = new TelemetryStore(10);
    let afterCount = 0;

    store.subscribe(() => {
      throw new Error('subscriber failure');
    });
    store.subscribe(() => {
      afterCount += 1;
    });

    expect(() =>
      store.record(makeRecordInput({ endpoint: 'ping' })),
    ).not.toThrow();
    expect(afterCount).toBe(1);
    expect(store.getEntries()).toHaveLength(1);
  });
});
