import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TelemetryStore, REDACTED_VALUE } from '../../api/telemetry';
import { createConnectionStore } from '../../state/connection';
import {
  createFakeFetch,
  createMemoryStorage,
  makeBinaryResponse,
  makeJsonResponse,
  makeOpenSubsonicExtension,
  makeSubsonicErrorEnvelope,
  makeSubsonicOkEnvelope,
  makeSubsonicXmlOk,
  makeXmlResponse,
} from '../../test/fixtures';
import ApiInspectorDrawer from '../ApiInspectorDrawer.vue';

const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  'clipboard',
);

function setNavigatorClipboard(value: unknown): void {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  if (originalClipboardDescriptor) {
    Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
  } else {
    Reflect.deleteProperty(navigator, 'clipboard');
  }
});

describe('ApiInspectorDrawer', () => {
  it('renders Traffic Log live newest-first with redacted secrets, response headers, pretty JSON, and Clear Log', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope({ license: { valid: true } }), {
        headers: { 'X-Headunit-Test': 'first-call' },
      }),
      makeJsonResponse(
        makeSubsonicOkEnvelope({ scanStatus: { scanning: false, count: 12 } }),
        { headers: { 'X-Headunit-Test': 'second-call' } },
      ),
    ]);

    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
      saltGenerator: () => 'fixedsalt123',
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'super-secret-api-key' },
    });

    await connection.client.value.getLicense();

    const wrapper = mount(ApiInspectorDrawer, {
      props: { connection },
      attachTo: document.body,
    });

    try {
      expect(wrapper.text()).toContain('API Inspector');
      expect(wrapper.text()).toContain('1 call');

      const logPanel = wrapper.get('#inspector-panel-log');
      expect(logPanel.text()).toContain('getLicense');
      expect(logPanel.text()).toContain(`apiKey=${REDACTED_VALUE}`);
      expect(logPanel.text()).toContain('x-headunit-test: first-call');
      expect(logPanel.text()).toContain('"valid": true');
      expect(logPanel.text()).not.toContain('super-secret-api-key');

      // Trigger a second call using token auth to verify live updates & t= redaction.
      connection.connect({
        serverUrl: 'https://music.example.com',
        auth: { mode: 'token', username: 'alice', password: 'raw-password-xyz' },
      });
      await connection.client.value.getScanStatus();
      await flushPromises();

      expect(wrapper.text()).toContain('2 calls');
      const logItems = wrapper.findAll('.inspector-log-item');
      expect(logItems).toHaveLength(2);
      expect(logItems[0].text()).toContain('getScanStatus');
      expect(logItems[1].text()).toContain('getLicense');

      // Select newest item explicitly and verify token redaction.
      await logItems[0].trigger('click');
      expect(logPanel.text()).toContain(`t=${REDACTED_VALUE}`);
      expect(logPanel.text()).not.toContain('raw-password-xyz');

      // Clear Log empties entries and updates badge to 0 calls.
      const clearButton = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Clear Log');
      expect(clearButton).toBeDefined();
      await clearButton!.trigger('click');
      await flushPromises();

      expect(wrapper.text()).toContain('0 calls');
      expect(wrapper.findAll('.inspector-log-item')).toHaveLength(0);
      expect(wrapper.text()).toContain('No API traffic recorded yet.');
    } finally {
      wrapper.unmount();
    }
  });

  it('automatically falls back to newest entry when selected entry is evicted from TelemetryStore ring buffer', async () => {
    const telemetry = new TelemetryStore(2);
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({ license: { valid: true } })),
      makeJsonResponse(
        makeSubsonicOkEnvelope({ scanStatus: { scanning: false, count: 7 } }),
      ),
    ]);

    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
      telemetry,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'test-key' },
    });

    await connection.client.value.ping();
    await connection.client.value.getLicense();

    const wrapper = mount(ApiInspectorDrawer, {
      props: { connection },
    });

    try {
      // Initially 2 entries newest-first: [getLicense, ping]. Select oldest (ping).
      let items = wrapper.findAll('.inspector-log-item');
      expect(items).toHaveLength(2);
      await items[1].trigger('click');
      expect(items[1].classes()).toContain('inspector-log-item--active');
      expect(wrapper.get('.inspector-detail').text()).toContain('/rest/ping');

      // Third request evicts ping from TelemetryStore(2).
      await connection.client.value.getScanStatus();
      await flushPromises();

      items = wrapper.findAll('.inspector-log-item');
      expect(items).toHaveLength(2);
      expect(items[0].text()).toContain('getScanStatus');
      expect(items[0].classes()).toContain('inspector-log-item--active');
      expect(wrapper.get('.inspector-detail').text()).toContain(
        '/rest/getScanStatus',
      );
    } finally {
      wrapper.unmount();
    }
  });

  it('copies redacted POST curl command using --data-raw and shows inline fallback when clipboard is unavailable or rejects', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
    ]);
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'post-secret-key' },
      httpMethod: 'POST',
    });

    await connection.client.value.ping();

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    setNavigatorClipboard({ writeText: writeTextMock });

    const wrapper = mount(ApiInspectorDrawer, {
      props: { connection },
    });

    try {
      const copyBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Copy curl');
      expect(copyBtn).toBeDefined();

      // 1. Clipboard available and resolves
      await copyBtn!.trigger('click');
      await flushPromises();

      expect(writeTextMock).toHaveBeenCalledTimes(1);
      const copiedCmd = writeTextMock.mock.calls[0][0] as string;
      expect(copiedCmd).toContain('curl -sS -X POST');
      expect(copiedCmd).toContain('--data-raw ');
      expect(copiedCmd).toContain(`apiKey=${REDACTED_VALUE}`);
      expect(copiedCmd).not.toContain('post-secret-key');
      expect(wrapper.text()).toContain('Copied redacted curl command.');
      expect(wrapper.find('[data-testid="curl-fallback"]').exists()).toBe(
        false,
      );

      // 2. Clipboard rejects -> inline fallback displays redacted curl command
      writeTextMock.mockRejectedValueOnce(new Error('Clipboard denied'));
      await copyBtn!.trigger('click');
      await flushPromises();

      expect(wrapper.text()).toContain(
        'Clipboard unavailable — copy redacted curl below.',
      );
      const fallback = wrapper.get('[data-testid="curl-fallback"]');
      expect(fallback.text()).toContain('curl -sS -X POST');
      expect(fallback.text()).toContain('--data-raw ');
      expect(fallback.text()).toContain(`apiKey=${REDACTED_VALUE}`);
      expect(fallback.text()).not.toContain('post-secret-key');

      // 3. Clipboard undefined -> inline fallback without error
      setNavigatorClipboard(undefined);
      await copyBtn!.trigger('click');
      await flushPromises();

      expect(wrapper.get('[data-testid="curl-fallback"]').text()).toContain(
        '--data-raw ',
      );
    } finally {
      wrapper.unmount();
    }
  });

  it('switches to Endpoint Prober via keyboard navigation and executes POST + f=xml + .view probe', async () => {
    const fake = createFakeFetch([
      makeXmlResponse(makeSubsonicXmlOk('<ping/>')),
    ]);
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'xml-secret' },
    });

    const wrapper = mount(ApiInspectorDrawer, {
      props: { connection },
      attachTo: document.body,
    });

    try {
      const logTab = wrapper.get('#inspector-tab-log');
      const proberTab = wrapper.get('#inspector-tab-prober');
      expect(logTab.attributes('aria-selected')).toBe('true');

      await logTab.trigger('keydown', { key: 'ArrowRight' });
      await flushPromises();

      expect(proberTab.attributes('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(proberTab.element);

      await wrapper.get('#prober-method').setValue('POST');
      await wrapper.get('#prober-format').setValue('xml');
      await wrapper.get('#prober-view-suffix').setValue(true);

      await wrapper.get('.inspector-prober-form').trigger('submit');
      await flushPromises();

      expect(fake.requests).toHaveLength(1);
      const req = fake.requests[0];
      expect(req.method).toBe('POST');
      expect(new URL(req.url).pathname).toBe('/rest/ping.view');
      expect(new Headers(req.headers).get('content-type')).toBe(
        'application/x-www-form-urlencoded',
      );
      expect(req.body).toContain('f=xml');
      expect(req.body).toContain('apiKey=xml-secret');

      const detail = wrapper.get('#inspector-panel-prober .inspector-detail');
      expect(detail.text()).toContain('HTTP 200 OK');
      expect(detail.text()).toContain('Subsonic: ok');
      expect(detail.text()).toContain('<ping/>');
    } finally {
      wrapper.unmount();
    }
  });

  it('probes getCoverArt stub (error 70) and edge-plaintext-auth (error 42 with p=REDACTED)', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicErrorEnvelope(70, 'The requested data was not found.'),
      ),
      makeJsonResponse(
        makeSubsonicErrorEnvelope(
          42,
          'Plaintext password authentication is not supported',
        ),
      ),
    ]);
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'test-key' },
    });

    const wrapper = mount(ApiInspectorDrawer, {
      props: { connection },
    });

    try {
      await wrapper.get('#inspector-tab-prober').trigger('click');

      // 1. getCoverArt stub
      await wrapper.get('#prober-preset').setValue('getCoverArt');
      await wrapper.get('.inspector-prober-form').trigger('submit');
      await flushPromises();

      expect(new URL(fake.requests[0].url).pathname).toBe('/rest/getCoverArt');
      expect(wrapper.get('#inspector-panel-prober').text()).toContain(
        'Subsonic error 70: The requested data was not found.',
      );

      // 2. edge-plaintext-auth negative test
      await wrapper.get('#prober-preset').setValue('edge-plaintext-auth');
      await wrapper.get('.inspector-prober-form').trigger('submit');
      await flushPromises();

      const req2Url = new URL(fake.requests[1].url);
      expect(req2Url.pathname).toBe('/rest/ping');
      expect(req2Url.searchParams.get('u')).toBe('alice');
      expect(req2Url.searchParams.get('p')).toBe('sample-plaintext');
      expect(req2Url.searchParams.has('apiKey')).toBe(false);

      const proberText = wrapper.get('#inspector-panel-prober').text();
      expect(proberText).toContain('Subsonic error 42');
      expect(proberText).toContain(`p=${REDACTED_VALUE}`);
      expect(proberText).not.toContain('sample-plaintext');

      // Verify Traffic Log also redacted p=
      await wrapper.get('#inspector-tab-log').trigger('click');
      await wrapper.findAll('.inspector-log-item')[0].trigger('click');
      const logText = wrapper.get('#inspector-panel-log').text();
      expect(logText).toContain(`p=${REDACTED_VALUE}`);
      expect(logText).not.toContain('sample-plaintext');
    } finally {
      wrapper.unmount();
    }
  });

  it('probes edge-stream-head (HEAD) and edge-stream-range (206 binary summary)', async () => {
    const fake = createFakeFetch([
      new Response(null, {
        status: 200,
        statusText: 'OK',
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Length': '4096',
          ETag: '"track-tr1"',
        },
      }),
      makeBinaryResponse(new Uint8Array(64), {
        status: 206,
        statusText: 'Partial Content',
        contentType: 'audio/flac',
        headers: {
          'Content-Range': 'bytes 0-63/4096',
        },
      }),
    ]);

    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'test-key' },
    });

    const wrapper = mount(ApiInspectorDrawer, {
      props: { connection },
    });

    try {
      await wrapper.get('#inspector-tab-prober').trigger('click');

      await wrapper.get('#prober-preset').setValue('edge-stream-head');
      await wrapper.get('.inspector-prober-form').trigger('submit');
      await flushPromises();

      expect(fake.requests[0].method).toBe('HEAD');
      expect(new URL(fake.requests[0].url).pathname).toBe('/rest/stream');
      const headText = wrapper.get('#inspector-panel-prober').text();
      expect(headText).toContain('accept-ranges: bytes');
      expect(headText).toContain('etag: "track-tr1"');
      expect(headText).toContain('content-length: 4096');
      expect(headText).toContain('(no response body — HEAD request)');

      await wrapper.get('#prober-preset').setValue('edge-stream-range');
      await wrapper.get('.inspector-prober-form').trigger('submit');
      await flushPromises();

      expect(fake.requests[1].method).toBe('GET');
      expect(new Headers(fake.requests[1].headers).get('range')).toBe(
        'bytes=0-63',
      );
      const rangeText = wrapper.get('#inspector-panel-prober').text();
      expect(rangeText).toContain('HTTP 206 Partial Content');
      expect(rangeText).toContain('content-range: bytes 0-63/4096');
      expect(rangeText).toContain('Binary payload (64 B, 64 bytes, audio/flac)');
    } finally {
      wrapper.unmount();
    }
  });

  it('supports disconnected unauthenticated probes, surfaces auth errors on authenticated probes, validates empty endpoints, and preserves non-empty param keys', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(
        makeSubsonicOkEnvelope({
          openSubsonicExtensions: [makeOpenSubsonicExtension()],
        }),
      ),
      makeJsonResponse(makeSubsonicOkEnvelope()),
    ]);
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
      defaultServerUrl: 'https://music.example.com',
    });

    const wrapper = mount(ApiInspectorDrawer, {
      props: { connection },
    });

    try {
      await wrapper.get('#inspector-tab-prober').trigger('click');

      // 1. Authenticated ping while disconnected -> inline alert without fetch
      await wrapper.get('.inspector-prober-form').trigger('submit');
      await flushPromises();
      expect(fake.requests).toHaveLength(0);
      expect(wrapper.get('#inspector-panel-prober [role="alert"]').text()).toContain(
        'HeadunitClient is not authenticated',
      );

      // 2. Empty/whitespace endpoint validation -> inline alert without fetch
      await wrapper.get('#prober-endpoint').setValue('   ');
      await wrapper.get('.inspector-prober-form').trigger('submit');
      await flushPromises();
      expect(fake.requests).toHaveLength(0);
      expect(wrapper.get('#inspector-panel-prober [role="alert"]').text()).toContain(
        'Enter an endpoint path before sending a probe.',
      );

      // 3. Unauthenticated getOpenSubsonicExtensions succeeds while disconnected
      await wrapper.get('#prober-preset').setValue('getOpenSubsonicExtensions');
      await wrapper.get('.inspector-prober-form').trigger('submit');
      await flushPromises();
      expect(fake.requests).toHaveLength(1);
      expect(new URL(fake.requests[0].url).pathname).toBe(
        '/rest/getOpenSubsonicExtensions',
      );
      expect(wrapper.get('#inspector-panel-prober').text()).toContain(
        'apiKeyAuthentication',
      );

      // 4. Add/remove params and preserve search3 query="" while skipping blank keys
      await wrapper.get('#prober-preset').setValue('search3');
      await wrapper.get('#prober-include-auth').setValue(false);
      const addParamBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Add Param');
      expect(addParamBtn).toBeDefined();
      await addParamBtn!.trigger('click');

      await wrapper.get('.inspector-prober-form').trigger('submit');
      await flushPromises();

      expect(fake.requests).toHaveLength(2);
      const searchUrl = new URL(fake.requests[1].url);
      expect(searchUrl.searchParams.get('query')).toBe('""');
      expect(searchUrl.searchParams.has('')).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it('aborts in-flight probes on unmount and on connection.disconnect(), removing telemetry listeners cleanly', async () => {
    const signals: AbortSignal[] = [];
    const resolvers: Array<(res: Response) => void> = [];

    const pendingFetch: typeof globalThis.fetch = (_input, init) => {
      if (init?.signal) {
        signals.push(init.signal);
      }
      return new Promise<Response>((resolve, reject) => {
        resolvers.push(resolve);
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    };

    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: pendingFetch,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'test-key' },
    });

    // Case A: connection.disconnect() aborts in-flight probe and clears result/error
    const wrapperA = mount(ApiInspectorDrawer, {
      props: { connection },
    });

    try {
      await wrapperA.get('#inspector-tab-prober').trigger('click');
      await wrapperA.get('.inspector-prober-form').trigger('submit');

      expect(signals).toHaveLength(1);
      expect(signals[0].aborted).toBe(false);

      connection.disconnect();
      await flushPromises();

      expect(signals[0].aborted).toBe(true);
      expect(wrapperA.find('#inspector-panel-prober [role="alert"]').exists()).toBe(
        false,
      );
      resolvers[0]?.(makeJsonResponse(makeSubsonicOkEnvelope()));
      await flushPromises();
    } finally {
      wrapperA.unmount();
    }

    // Case B: unmount aborts in-flight probe and unsubscribes telemetry
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'test-key' },
    });

    const wrapperB = mount(ApiInspectorDrawer, {
      props: { connection },
    });
    let unmounted = false;

    try {
      await wrapperB.get('#inspector-tab-prober').trigger('click');
      await wrapperB.get('.inspector-prober-form').trigger('submit');

      expect(signals).toHaveLength(2);
      expect(signals[1].aborted).toBe(false);

      wrapperB.unmount();
      unmounted = true;

      expect(signals[1].aborted).toBe(true);
      await flushPromises();

      // Telemetry updates after unmount should not throw.
      connection.telemetry.record({
        method: 'GET',
        endpoint: 'ping',
        url: 'https://music.example.com/rest/ping?apiKey=secret',
        requestHeaders: {},
        requestBody: null,
        httpStatus: 200,
        httpStatusText: 'OK',
        latencyMs: 5,
        responseContentType: 'application/json',
        responseHeaders: {},
        responseBody: '{}',
        responseByteLength: 2,
        subsonicStatus: 'ok',
        subsonicError: null,
        networkError: null,
      });
    } finally {
      if (!unmounted) {
        wrapperB.unmount();
      }
    }
  });

  it('tracks aria-pressed on Traffic Log rows and ignores stale clipboard rejections after switching selection', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
      makeJsonResponse(makeSubsonicOkEnvelope({ license: { valid: true } })),
    ]);
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'copy-guard-secret' },
    });

    await connection.client.value.ping();
    await connection.client.value.getLicense();

    const rejectors: Array<(err: Error) => void> = [];
    const writeTextMock = vi.fn().mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectors.push(reject);
        }),
    );
    setNavigatorClipboard({ writeText: writeTextMock });

    const wrapper = mount(ApiInspectorDrawer, {
      props: { connection },
    });

    try {
      const items = wrapper.findAll('.inspector-log-item');
      expect(items).toHaveLength(2);
      expect(items[0].attributes('aria-pressed')).toBe('true');
      expect(items[1].attributes('aria-pressed')).toBe('false');

      // Start Copy curl on newest entry (getLicense), then switch to ping and back before rejection settles.
      const copyBtn = wrapper
        .findAll('button')
        .find((btn) => btn.text() === 'Copy curl');
      expect(copyBtn).toBeDefined();
      const copyPromise = copyBtn!.trigger('click');

      await items[1].trigger('click');
      expect(items[0].attributes('aria-pressed')).toBe('false');
      expect(items[1].attributes('aria-pressed')).toBe('true');

      await items[0].trigger('click');
      expect(items[0].attributes('aria-pressed')).toBe('true');

      // Now settle the stale clipboard rejection from generation 1.
      expect(rejectors).toHaveLength(1);
      rejectors[0](new Error('Stale clipboard rejection'));
      await copyPromise;
      await flushPromises();

      expect(wrapper.find('[data-testid="curl-fallback"]').exists()).toBe(false);
      expect(wrapper.find('[role="status"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it('indexes parameter aria-labels and clears previous probeResult on empty-endpoint validation error', async () => {
    const fake = createFakeFetch([
      makeJsonResponse(makeSubsonicOkEnvelope()),
    ]);
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    connection.connect({
      serverUrl: 'https://music.example.com',
      auth: { mode: 'apiKey', apiKey: 'test-key' },
    });

    const wrapper = mount(ApiInspectorDrawer, {
      props: { connection },
    });

    try {
      await wrapper.get('#inspector-tab-prober').trigger('click');

      // Preset with multiple parameters -> verify 1-based indexed aria-labels.
      await wrapper.get('#prober-preset').setValue('getAlbumList2');
      expect(wrapper.find('input[aria-label="Parameter 1 key"]').exists()).toBe(true);
      expect(wrapper.find('input[aria-label="Parameter 1 value"]').exists()).toBe(true);
      expect(wrapper.find('input[aria-label="Parameter 2 key"]').exists()).toBe(true);
      expect(wrapper.find('button[aria-label="Remove parameter 1"]').exists()).toBe(true);

      // Run a successful probe first so probeResult is populated.
      await wrapper.get('#prober-preset').setValue('ping');
      await wrapper.get('.inspector-prober-form').trigger('submit');
      await flushPromises();
      expect(wrapper.find('#inspector-panel-prober .inspector-detail').exists()).toBe(true);

      // Now clear endpoint and submit -> error alert shown and stale probeResult cleared.
      await wrapper.get('#prober-endpoint').setValue('   ');
      await wrapper.get('.inspector-prober-form').trigger('submit');
      await flushPromises();

      expect(wrapper.get('#inspector-panel-prober [role="alert"]').text()).toContain(
        'Enter an endpoint path before sending a probe.',
      );
      expect(wrapper.find('#inspector-panel-prober .inspector-detail').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });
});
