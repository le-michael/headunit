import {
  SUBSONIC_API_VERSION,
  type APIError,
  type AlbumID3,
  type AlbumWithSongsID3,
  type ArtistID3,
  type ArtistWithAlbumsID3,
  type ArtistsID3,
  type Child,
  type MusicFolder,
  type OpenSubsonicExtension,
  type ScanStatus,
  type SearchResult3,
  type SubsonicJsonEnvelope,
  type SubsonicResponse,
  type User,
} from '../api/types';

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

export interface FakeFetchController {
  fetch: typeof globalThis.fetch;
  requests: RecordedRequest[];
  enqueue(item: Response | Error): void;
  reset(): void;
}

export function makeApiError(overrides?: Partial<APIError>): APIError {
  return {
    code: 0,
    message: 'An error occurred',
    ...overrides,
  };
}

export function makeOpenSubsonicExtension(
  overrides?: Partial<OpenSubsonicExtension>,
): OpenSubsonicExtension {
  return {
    name: 'apiKeyAuthentication',
    versions: [1],
    ...overrides,
  };
}

export function makeUser(overrides?: Partial<User>): User {
  return {
    username: 'alice',
    scrobblingEnabled: false,
    adminRole: false,
    settingsRole: false,
    downloadRole: false,
    uploadRole: false,
    playlistRole: false,
    coverArtRole: false,
    commentRole: false,
    podcastRole: false,
    streamRole: true,
    jukeboxRole: false,
    shareRole: false,
    videoConversionRole: false,
    folder: [1],
    ...overrides,
  };
}

export function makeScanStatus(overrides?: Partial<ScanStatus>): ScanStatus {
  return {
    scanning: false,
    count: 42,
    lastScan: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

export function makeMusicFolder(overrides?: Partial<MusicFolder>): MusicFolder {
  return {
    id: 1,
    name: 'Music',
    ...overrides,
  };
}

export function makeArtist(overrides?: Partial<ArtistID3>): ArtistID3 {
  return {
    id: 'ar_1',
    name: 'Sample Artist',
    albumCount: 1,
    ...overrides,
  };
}

export function makeAlbum(overrides?: Partial<AlbumID3>): AlbumID3 {
  return {
    id: 'al_1',
    name: 'Sample Album',
    artist: 'Sample Artist',
    artistId: 'ar_1',
    songCount: 1,
    duration: 180,
    created: '2026-01-01T00:00:00Z',
    year: 2024,
    genre: 'Electronic',
    ...overrides,
  };
}

export function makeChild(overrides?: Partial<Child>): Child {
  return {
    id: 'tr_1',
    parent: 'al_1',
    isDir: false,
    title: 'Sample Track',
    album: 'Sample Album',
    artist: 'Sample Artist',
    track: 1,
    year: 2024,
    genre: 'Electronic',
    size: 1024000,
    contentType: 'audio/flac',
    suffix: 'flac',
    duration: 180,
    bitRate: 900,
    path: 'Sample Artist/Sample Album/01 - Sample Track.flac',
    isVideo: false,
    discNumber: 1,
    created: '2026-01-01T00:00:00Z',
    albumId: 'al_1',
    artistId: 'ar_1',
    type: 'music',
    ...overrides,
  };
}

export function makeArtistWithAlbums(
  overrides?: Partial<ArtistWithAlbumsID3>,
): ArtistWithAlbumsID3 {
  return {
    ...makeArtist(),
    album: [makeAlbum()],
    ...overrides,
  };
}

export function makeAlbumWithSongs(
  overrides?: Partial<AlbumWithSongsID3>,
): AlbumWithSongsID3 {
  return {
    ...makeAlbum(),
    song: [makeChild()],
    ...overrides,
  };
}

export function makeArtistsIndex(overrides?: Partial<ArtistsID3>): ArtistsID3 {
  return {
    ignoredArticles: 'The El La Los Las Le Les',
    index: [
      {
        name: 'S',
        artist: [makeArtist()],
      },
    ],
    ...overrides,
  };
}

export function makeSearchResult3(
  overrides?: Partial<SearchResult3>,
): SearchResult3 {
  return {
    artist: [makeArtist()],
    album: [makeAlbum()],
    song: [makeChild()],
    ...overrides,
  };
}

export function makeSubsonicOkEnvelope(
  payload?: Partial<SubsonicResponse>,
): SubsonicJsonEnvelope {
  return {
    'subsonic-response': {
      status: 'ok',
      version: SUBSONIC_API_VERSION,
      type: 'headunit',
      serverVersion: '0.1.0',
      openSubsonic: true,
      ...payload,
    },
  };
}

export function makeSubsonicErrorEnvelope(
  code: number,
  message: string,
): SubsonicJsonEnvelope {
  return {
    'subsonic-response': {
      status: 'failed',
      version: SUBSONIC_API_VERSION,
      type: 'headunit',
      serverVersion: '0.1.0',
      openSubsonic: true,
      error: { code, message },
    },
  };
}

function buildResponseHeaders(
  defaultContentType: string,
  extraHeaders?: Record<string, string>,
): Headers {
  const headers = new Headers({ 'Content-Type': defaultContentType });
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      headers.set(key, value);
    }
  }
  return headers;
}

function resolveStatusText(status: number, statusText?: string): string {
  if (statusText !== undefined) {
    return statusText;
  }
  return status === 200 ? 'OK' : '';
}

export function makeJsonResponse(
  body: unknown,
  init?: { status?: number; statusText?: string; headers?: Record<string, string> },
): Response {
  const status = init?.status ?? 200;
  return new Response(JSON.stringify(body), {
    status,
    statusText: resolveStatusText(status, init?.statusText),
    headers: buildResponseHeaders('application/json; charset=utf-8', init?.headers),
  });
}

export function makeXmlResponse(
  xml: string,
  init?: { status?: number; statusText?: string; headers?: Record<string, string> },
): Response {
  const status = init?.status ?? 200;
  return new Response(xml, {
    status,
    statusText: resolveStatusText(status, init?.statusText),
    headers: buildResponseHeaders('application/xml; charset=utf-8', init?.headers),
  });
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function makeSubsonicXmlOk(innerXml = ''): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<subsonic-response xmlns="http://subsonic.org/restapi" status="ok" version="${SUBSONIC_API_VERSION}" type="headunit" serverVersion="0.1.0" openSubsonic="true">` +
    innerXml +
    `</subsonic-response>`
  );
}

export function makeSubsonicXmlError(code: number, message: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<subsonic-response xmlns="http://subsonic.org/restapi" status="failed" version="${SUBSONIC_API_VERSION}" type="headunit" serverVersion="0.1.0" openSubsonic="true">` +
    `<error code="${code}" message="${escapeXmlAttr(message)}"/>` +
    `</subsonic-response>`
  );
}

export function makeBinaryResponse(
  bytes: Uint8Array,
  init?: {
    status?: number;
    statusText?: string;
    contentType?: string;
    headers?: Record<string, string>;
  },
): Response {
  const status = init?.status ?? 200;
  const headers = buildResponseHeaders(
    init?.contentType ?? 'application/octet-stream',
    init?.headers,
  );
  if (!headers.has('content-length')) {
    headers.set('Content-Length', String(bytes.byteLength));
  }
  return new Response(new Uint8Array(bytes), {
    status,
    statusText: resolveStatusText(status, init?.statusText),
    headers,
  });
}

function extractUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  return input.url;
}

function extractHeaders(
  input: RequestInfo | URL,
  init?: RequestInit,
): Record<string, string> {
  const source = init?.headers ?? (input instanceof Request ? input.headers : undefined);
  const record: Record<string, string> = {};
  if (!source) {
    return record;
  }
  new Headers(source).forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

async function extractBody(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<string | null> {
  if (init?.body === null) {
    return null;
  }
  if (init?.body !== undefined) {
    const body = init.body;
    if (typeof body === 'string') {
      return body;
    }
    if (body instanceof URLSearchParams) {
      return body.toString();
    }
    if (body instanceof Uint8Array) {
      return new TextDecoder().decode(body);
    }
    if (body instanceof ArrayBuffer) {
      return new TextDecoder().decode(new Uint8Array(body));
    }
    if (ArrayBuffer.isView(body)) {
      return new TextDecoder().decode(
        new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
      );
    }
    return String(body);
  }
  if (input instanceof Request && input.body !== null) {
    return input.clone().text();
  }
  return null;
}

export function createFakeFetch(
  responsesOrHandler?:
    | Array<Response | Error>
    | ((req: RecordedRequest) => Response | Promise<Response>),
): FakeFetchController {
  const requests: RecordedRequest[] = [];
  const queue: Array<Response | Error> = Array.isArray(responsesOrHandler)
    ? [...responsesOrHandler]
    : [];
  const handler =
    typeof responsesOrHandler === 'function' ? responsesOrHandler : undefined;

  const fakeFetch: typeof globalThis.fetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const recorded: RecordedRequest = {
      url: extractUrl(input),
      method,
      headers: extractHeaders(input, init),
      body: await extractBody(input, init),
    };
    requests.push(recorded);

    if (queue.length > 0) {
      const next = queue.shift()!;
      if (next instanceof Error) {
        throw next;
      }
      return next;
    }

    if (handler) {
      return handler(recorded);
    }

    throw new Error(`FakeFetch queue exhausted for ${recorded.method} ${recorded.url}`);
  };

  return {
    fetch: fakeFetch,
    requests,
    enqueue(item: Response | Error): void {
      queue.push(item);
    },
    reset(): void {
      requests.length = 0;
      queue.length = 0;
    },
  };
}

export function createMemoryStorage(initial?: Record<string, string>): Storage {
  const store = new Map<string, string>(
    initial ? Object.entries(initial).map(([k, v]) => [String(k), String(v)]) : [],
  );

  return {
    get length(): number {
      return store.size;
    },
    clear(): void {
      store.clear();
    },
    getItem(key: string): string | null {
      return store.get(String(key)) ?? null;
    },
    key(index: number): string | null {
      const keys = Array.from(store.keys());
      return keys[index] ?? null;
    },
    removeItem(key: string): void {
      store.delete(String(key));
    },
    setItem(key: string, value: string): void {
      store.set(String(key), String(value));
    },
  };
}

export interface FakeResizeObserverSize {
  width: number;
  height: number;
}

export interface FakeResizeObserverController {
  readonly observedElements: Element[];
  readonly disconnectCalls: number;
  trigger(target: Element, size: FakeResizeObserverSize): void;
  triggerAll(size: FakeResizeObserverSize): void;
  restore(): void;
}

export function stubResizeObserver(): FakeResizeObserverController {
  const originalResizeObserver = globalThis.ResizeObserver;
  const observedElements: Element[] = [];
  let disconnectCount = 0;
  const instances = new Set<{
    callback: ResizeObserverCallback;
    targets: Set<Element>;
  }>();

  class FakeResizeObserver implements ResizeObserver {
    private readonly record: {
      callback: ResizeObserverCallback;
      targets: Set<Element>;
    };

    constructor(callback: ResizeObserverCallback) {
      this.record = {
        callback,
        targets: new Set<Element>(),
      };
      instances.add(this.record);
    }

    observe(target: Element): void {
      this.record.targets.add(target);
      if (!observedElements.includes(target)) {
        observedElements.push(target);
      }
    }

    unobserve(target: Element): void {
      this.record.targets.delete(target);
    }

    disconnect(): void {
      disconnectCount += 1;
      this.record.targets.clear();
    }
  }

  globalThis.ResizeObserver = FakeResizeObserver;

  function makeEntry(
    target: Element,
    size: FakeResizeObserverSize,
  ): ResizeObserverEntry {
    const rect = {
      x: 0,
      y: 0,
      width: size.width,
      height: size.height,
      top: 0,
      right: size.width,
      bottom: size.height,
      left: 0,
      toJSON: () => ({}),
    } as DOMRectReadOnly;

    return {
      target,
      contentRect: rect,
      borderBoxSize: [{ inlineSize: size.width, blockSize: size.height }],
      contentBoxSize: [{ inlineSize: size.width, blockSize: size.height }],
      devicePixelContentBoxSize: [
        { inlineSize: size.width, blockSize: size.height },
      ],
    };
  }

  return {
    get observedElements(): Element[] {
      return [...observedElements];
    },
    get disconnectCalls(): number {
      return disconnectCount;
    },
    trigger(target: Element, size: FakeResizeObserverSize): void {
      for (const instance of instances) {
        if (instance.targets.has(target)) {
          instance.callback(
            [makeEntry(target, size)],
            instance as unknown as ResizeObserver,
          );
        }
      }
    },
    triggerAll(size: FakeResizeObserverSize): void {
      for (const instance of instances) {
        if (instance.targets.size === 0) {
          continue;
        }
        const entries = Array.from(instance.targets, (target) =>
          makeEntry(target, size),
        );
        instance.callback(entries, instance as unknown as ResizeObserver);
      }
    },
    restore(): void {
      globalThis.ResizeObserver = originalResizeObserver;
      instances.clear();
      observedElements.length = 0;
    },
  };
}
