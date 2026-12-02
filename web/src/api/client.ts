import { buildAuthParams, generateSalt } from './md5';
import {
  extractSubsonicMeta,
  redactUrl,
  type TelemetryStore,
} from './telemetry';
import {
  SUBSONIC_API_VERSION,
  SUBSONIC_CLIENT_NAME,
  SUBSONIC_ERROR_CODES,
  SubsonicApiError,
  type APIError,
  type AlbumList2,
  type AlbumList2Params,
  type AlbumWithSongsID3,
  type ArtistWithAlbumsID3,
  type ArtistsID3,
  type AuthConfig,
  type Child,
  type Genres,
  type HttpMethod,
  type License,
  type MusicFolders,
  type OpenSubsonicExtension,
  type Playlists,
  type ProbeHttpMethod,
  type ScanStatus,
  type ScrobbleOptions,
  type Search3Params,
  type SearchResult3,
  type Starred2,
  type StreamUrlOptions,
  type SubsonicFormat,
  type SubsonicJsonEnvelope,
  type SubsonicResponse,
  type SubsonicStatus,
  type TokenInfo,
  type User,
} from './types';

export interface HeadunitClientOptions {
  baseUrl: string;
  auth?: AuthConfig | null;
  useViewSuffix?: boolean;
  method?: HttpMethod;
  fetch?: typeof globalThis.fetch;
  telemetry?: TelemetryStore;
  saltGenerator?: () => string;
}

export interface RequestOptions {
  signal?: AbortSignal;
}

export interface ProbeRawOptions {
  endpoint: string;
  method?: ProbeHttpMethod;
  params?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  format?: SubsonicFormat | 'none';
  useViewSuffix?: boolean;
  includeAuth?: boolean;
  signal?: AbortSignal;
}

export interface RawProbeResult {
  method: ProbeHttpMethod;
  endpoint: string;
  url: string;
  httpStatus: number;
  httpStatusText: string;
  latencyMs: number;
  contentType: string;
  headers: Record<string, string>;
  bodyText: string | null;
  bodyByteLength: number;
  subsonicStatus: SubsonicStatus | null;
  subsonicError: APIError | null;
  parsedJson: SubsonicJsonEnvelope | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBinaryContentType(contentType: string): boolean {
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    mime.startsWith('audio/') ||
    mime.startsWith('image/') ||
    mime.startsWith('video/') ||
    mime === 'application/octet-stream'
  );
}

function parseSubsonicEnvelope(
  contentType: string,
  bodyText: string | null,
): SubsonicJsonEnvelope | null {
  if (bodyText === null) {
    return null;
  }
  const trimmed = bodyText.trim();
  if (trimmed === '') {
    return null;
  }

  const normalizedType = contentType.toLowerCase();
  if (!normalizedType.includes('json') && !(normalizedType === '' && trimmed.startsWith('{'))) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) {
    return null;
  }
  const inner = parsed['subsonic-response'];
  if (!isRecord(inner) || (inner.status !== 'ok' && inner.status !== 'failed')) {
    return null;
  }

  return parsed as unknown as SubsonicJsonEnvelope;
}

function requireField<T>(
  value: T | undefined,
  field: string,
  endpoint: string,
): T {
  if (value === undefined) {
    throw new Error(`Subsonic response for ${endpoint} missing '${field}'`);
  }
  return value;
}

/**
 * OpenSubsonic v1.16.1 HTTP client tailored for Headunit's Go server contract,
 * supporting salted MD5 token or API key auth, GET/POST encoding, `.view`
 * suffixes, typed library methods, stream URL construction, and raw probing.
 */
export class HeadunitClient {
  private readonly baseUrl: string;
  private readonly auth: AuthConfig | null;
  private readonly useViewSuffix: boolean;
  private readonly method: HttpMethod;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly telemetry: TelemetryStore | null;
  private readonly saltGenerator: () => string;

  constructor(options: HeadunitClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.auth = options.auth ?? null;
    this.useViewSuffix = options.useViewSuffix ?? false;
    this.method = options.method ?? 'GET';
    this.fetchImpl =
      options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.telemetry = options.telemetry ?? null;
    this.saltGenerator = options.saltGenerator ?? generateSalt;
  }

  async getOpenSubsonicExtensions(
    opts?: RequestOptions,
  ): Promise<OpenSubsonicExtension[]> {
    const response = await this.requestTyped(
      'getOpenSubsonicExtensions',
      undefined,
      false,
      opts,
    );
    return response.openSubsonicExtensions ?? [];
  }

  async ping(opts?: RequestOptions): Promise<SubsonicResponse> {
    return this.requestTyped('ping', undefined, true, opts);
  }

  async getLicense(opts?: RequestOptions): Promise<License> {
    const response = await this.requestTyped('getLicense', undefined, true, opts);
    return requireField(response.license, 'license', 'getLicense');
  }

  async tokenInfo(opts?: RequestOptions): Promise<TokenInfo> {
    const response = await this.requestTyped('tokenInfo', undefined, true, opts);
    return requireField(response.tokenInfo, 'tokenInfo', 'tokenInfo');
  }

  async getUser(username?: string, opts?: RequestOptions): Promise<User> {
    const params = username !== undefined ? { username } : undefined;
    const response = await this.requestTyped('getUser', params, true, opts);
    return requireField(response.user, 'user', 'getUser');
  }

  async getScanStatus(opts?: RequestOptions): Promise<ScanStatus> {
    const response = await this.requestTyped('getScanStatus', undefined, true, opts);
    return requireField(response.scanStatus, 'scanStatus', 'getScanStatus');
  }

  async getMusicFolders(opts?: RequestOptions): Promise<MusicFolders> {
    const response = await this.requestTyped('getMusicFolders', undefined, true, opts);
    return requireField(response.musicFolders, 'musicFolders', 'getMusicFolders');
  }

  async getArtists(opts?: RequestOptions): Promise<ArtistsID3> {
    const response = await this.requestTyped('getArtists', undefined, true, opts);
    return requireField(response.artists, 'artists', 'getArtists');
  }

  async getArtist(id: string, opts?: RequestOptions): Promise<ArtistWithAlbumsID3> {
    const response = await this.requestTyped('getArtist', { id }, true, opts);
    return requireField(response.artist, 'artist', 'getArtist');
  }

  async getAlbum(id: string, opts?: RequestOptions): Promise<AlbumWithSongsID3> {
    const response = await this.requestTyped('getAlbum', { id }, true, opts);
    return requireField(response.album, 'album', 'getAlbum');
  }

  async getAlbumList2(
    params: AlbumList2Params,
    opts?: RequestOptions,
  ): Promise<AlbumList2> {
    const response = await this.requestTyped(
      'getAlbumList2',
      {
        type: params.type,
        size: params.size,
        offset: params.offset,
      },
      true,
      opts,
    );
    return requireField(response.albumList2, 'albumList2', 'getAlbumList2');
  }

  async getSong(id: string, opts?: RequestOptions): Promise<Child> {
    const response = await this.requestTyped('getSong', { id }, true, opts);
    return requireField(response.song, 'song', 'getSong');
  }

  async search3(
    params?: Search3Params,
    opts?: RequestOptions,
  ): Promise<SearchResult3> {
    const response = await this.requestTyped(
      'search3',
      {
        query: params?.query ?? '',
        artistCount: params?.artistCount,
        artistOffset: params?.artistOffset,
        albumCount: params?.albumCount,
        albumOffset: params?.albumOffset,
        songCount: params?.songCount,
        songOffset: params?.songOffset,
      },
      true,
      opts,
    );
    return requireField(response.searchResult3, 'searchResult3', 'search3');
  }

  buildStreamUrl(trackId: string, opts?: StreamUrlOptions): string {
    if (this.auth === null) {
      throw new Error('HeadunitClient is not authenticated');
    }

    const useView = opts?.useViewSuffix ?? this.useViewSuffix;
    const pathEndpoint = useView ? 'stream.view' : 'stream';
    const searchParams = new URLSearchParams();
    searchParams.set('id', trackId);
    if (opts?.maxBitRate !== undefined) {
      searchParams.set('maxBitRate', String(opts.maxBitRate));
    }
    if (opts?.format !== undefined) {
      searchParams.set('format', opts.format);
    }
    searchParams.set('v', SUBSONIC_API_VERSION);
    searchParams.set('c', SUBSONIC_CLIENT_NAME);
    this.appendAuthParams(searchParams);

    return `${this.baseUrl}/rest/${pathEndpoint}?${searchParams.toString()}`;
  }

  async getGenres(opts?: RequestOptions): Promise<Genres> {
    const response = await this.requestTyped('getGenres', undefined, true, opts);
    return requireField(response.genres, 'genres', 'getGenres');
  }

  async getStarred2(opts?: RequestOptions): Promise<Starred2> {
    const response = await this.requestTyped('getStarred2', undefined, true, opts);
    return requireField(response.starred2, 'starred2', 'getStarred2');
  }

  async getPlaylists(opts?: RequestOptions): Promise<Playlists> {
    const response = await this.requestTyped('getPlaylists', undefined, true, opts);
    return requireField(response.playlists, 'playlists', 'getPlaylists');
  }

  async getCoverArt(id: string, opts?: RequestOptions): Promise<SubsonicResponse> {
    return this.requestTyped('getCoverArt', { id }, true, opts);
  }

  async scrobble(
    id: string,
    options?: ScrobbleOptions,
    reqOpts?: RequestOptions,
  ): Promise<SubsonicResponse> {
    return this.requestTyped(
      'scrobble',
      {
        id,
        time: options?.time,
        submission: options?.submission,
      },
      true,
      reqOpts,
    );
  }

  async probeRaw(options: ProbeRawOptions): Promise<RawProbeResult> {
    const cleanEndpoint = options.endpoint.replace(/^\/+/, '');
    const method: ProbeHttpMethod = options.method ?? this.method;
    const useView = options.useViewSuffix ?? this.useViewSuffix;
    const format = options.format ?? 'json';
    const includeAuth =
      options.includeAuth ??
      (cleanEndpoint.replace(/\.view$/, '') !== 'getOpenSubsonicExtensions' &&
        this.auth !== null);

    if (includeAuth && this.auth === null) {
      throw new Error('HeadunitClient is not authenticated');
    }

    const searchParams = new URLSearchParams();
    searchParams.set('v', SUBSONIC_API_VERSION);
    searchParams.set('c', SUBSONIC_CLIENT_NAME);
    if (format !== 'none') {
      searchParams.set('f', format);
    }
    if (includeAuth) {
      this.appendAuthParams(searchParams);
    }
    if (options.params) {
      for (const [key, value] of Object.entries(options.params)) {
        if (value !== undefined) {
          searchParams.set(key, String(value));
        }
      }
    }

    const pathEndpoint =
      useView && !cleanEndpoint.endsWith('.view')
        ? `${cleanEndpoint}.view`
        : cleanEndpoint;
    const baseEndpointUrl = `${this.baseUrl}/rest/${pathEndpoint}`;
    const encodedParams = searchParams.toString();

    const requestHeaders: Record<string, string> = { ...(options.headers ?? {}) };
    let url: string;
    let requestBody: string | null = null;
    const fetchInit: RequestInit = {
      method,
      headers: requestHeaders,
      signal: options.signal,
    };

    if (method === 'POST') {
      // Headunit rejects requests that send auth params in both query string and POST body (error 43).
      url = baseEndpointUrl;
      requestBody = encodedParams;
      const hasContentType = Object.keys(requestHeaders).some(
        (key) => key.toLowerCase() === 'content-type',
      );
      if (!hasContentType) {
        requestHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
      }
      fetchInit.body = requestBody;
    } else {
      url = encodedParams ? `${baseEndpointUrl}?${encodedParams}` : baseEndpointUrl;
    }

    const startTime = performance.now();
    let response: Response;
    try {
      response = await this.fetchImpl(url, fetchInit);
    } catch (err) {
      const latencyMs = Math.max(0, Math.round(performance.now() - startTime));
      this.telemetry?.record({
        method,
        endpoint: cleanEndpoint,
        url,
        requestHeaders,
        requestBody,
        httpStatus: null,
        httpStatusText: '',
        latencyMs,
        responseContentType: '',
        responseHeaders: {},
        responseBody: null,
        responseByteLength: 0,
        subsonicStatus: null,
        subsonicError: null,
        networkError: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }

    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key.toLowerCase()] = value;
    });
    const contentType = response.headers.get('content-type') ?? '';

    let bodyText: string | null = null;
    let bodyByteLength = 0;

    try {
      if (method !== 'HEAD') {
        if (isBinaryContentType(contentType)) {
          const buffer = await response.arrayBuffer();
          bodyByteLength = buffer.byteLength;
        } else {
          const text = await response.text();
          bodyText = text;
          bodyByteLength = new TextEncoder().encode(text).byteLength;
        }
      }
    } catch (err) {
      const latencyMs = Math.max(0, Math.round(performance.now() - startTime));
      this.telemetry?.record({
        method,
        endpoint: cleanEndpoint,
        url,
        requestHeaders,
        requestBody,
        httpStatus: response.status,
        httpStatusText: response.statusText,
        latencyMs,
        responseContentType: contentType,
        responseHeaders,
        responseBody: null,
        responseByteLength: 0,
        subsonicStatus: null,
        subsonicError: null,
        networkError: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }

    const latencyMs = Math.max(0, Math.round(performance.now() - startTime));
    const meta = extractSubsonicMeta(contentType, bodyText);
    const parsedJson = parseSubsonicEnvelope(contentType, bodyText);

    const entry = this.telemetry?.record({
      method,
      endpoint: cleanEndpoint,
      url,
      requestHeaders,
      requestBody,
      httpStatus: response.status,
      httpStatusText: response.statusText,
      latencyMs,
      responseContentType: contentType,
      responseHeaders,
      responseBody: bodyText,
      responseByteLength: bodyByteLength,
      subsonicStatus: meta.status,
      subsonicError: meta.error,
      networkError: null,
    });

    return {
      method,
      endpoint: cleanEndpoint,
      url: entry?.url ?? redactUrl(url),
      httpStatus: response.status,
      httpStatusText: response.statusText,
      latencyMs,
      contentType,
      headers: responseHeaders,
      bodyText,
      bodyByteLength,
      subsonicStatus: meta.status,
      subsonicError: meta.error,
      parsedJson,
    };
  }

  private async requestTyped(
    endpoint: string,
    params: Record<string, string | number | boolean | undefined> | undefined,
    includeAuth: boolean,
    opts?: RequestOptions,
  ): Promise<SubsonicResponse> {
    const result = await this.probeRaw({
      endpoint,
      params,
      format: 'json',
      includeAuth,
      signal: opts?.signal,
    });

    if (result.httpStatus < 200 || result.httpStatus >= 300) {
      throw new Error(
        `HTTP ${result.httpStatus}${result.httpStatusText ? ` ${result.httpStatusText}` : ''} from ${result.endpoint}`,
      );
    }

    if (result.parsedJson === null) {
      throw new Error(
        `Malformed or non-Subsonic JSON response from ${result.endpoint}`,
      );
    }

    const response = result.parsedJson['subsonic-response'];
    if (response.status === 'failed') {
      const code = response.error?.code ?? SUBSONIC_ERROR_CODES.GENERIC;
      const message = response.error?.message ?? 'Unknown Subsonic error';
      throw new SubsonicApiError(code, message, response);
    }

    return response;
  }

  private appendAuthParams(searchParams: URLSearchParams): void {
    if (this.auth === null) {
      return;
    }
    const salt = this.auth.mode === 'token' ? this.saltGenerator() : undefined;
    const authParams = buildAuthParams(this.auth, salt);
    for (const [key, value] of Object.entries(authParams)) {
      searchParams.set(key, value);
    }
  }
}
