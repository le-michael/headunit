import { buildAuthParams, generateSalt } from './md5';
import {
  SUBSONIC_API_VERSION,
  SUBSONIC_CLIENT_NAME,
  SUBSONIC_ERROR_CODES,
  SubsonicApiError,
  type APIError,
  type AlbumList2,
  type AlbumList2Params,
  type AlbumWithSongsID3,
  type AuthConfig,
  type StreamUrlOptions,
  type SubsonicJsonEnvelope,
  type SubsonicResponse,
  type User,
} from './types';

export interface HeadunitClientOptions {
  auth?: AuthConfig | null;
  fetch?: typeof globalThis.fetch;
  saltGenerator?: () => string;
}

export interface RequestOptions {
  signal?: AbortSignal;
}

export interface StreamProbeResult {
  httpStatus: number;
  contentType: string;
  subsonicError: APIError | null;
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

  const mediaType = contentType.toLowerCase();
  if (!mediaType.includes('json') && !(mediaType === '' && trimmed.startsWith('{'))) {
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
 * Same-origin OpenSubsonic v1.16.1 HTTP client using salted MD5 token auth
 * against relative `/rest/*` endpoints.
 */
export class HeadunitClient {
  private readonly auth: AuthConfig | null;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly saltGenerator: () => string;

  constructor(options: HeadunitClientOptions = {}) {
    this.auth = options.auth ?? null;
    this.fetchImpl =
      options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.saltGenerator = options.saltGenerator ?? generateSalt;
  }

  async ping(opts?: RequestOptions): Promise<SubsonicResponse> {
    return this.requestTyped('ping', undefined, opts);
  }

  async getUser(username?: string, opts?: RequestOptions): Promise<User> {
    const params = username !== undefined ? { username } : undefined;
    const response = await this.requestTyped('getUser', params, opts);
    return requireField(response.user, 'user', 'getUser');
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
      opts,
    );
    return requireField(response.albumList2, 'albumList2', 'getAlbumList2');
  }

  async getAlbum(id: string, opts?: RequestOptions): Promise<AlbumWithSongsID3> {
    const response = await this.requestTyped('getAlbum', { id }, opts);
    return requireField(response.album, 'album', 'getAlbum');
  }

  buildStreamUrl(trackId: string, opts?: StreamUrlOptions): string {
    if (this.auth === null) {
      throw new Error('HeadunitClient is not authenticated');
    }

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

    return `/rest/stream?${searchParams.toString()}`;
  }

  async probeStream(
    trackId: string,
    opts?: RequestOptions,
  ): Promise<StreamProbeResult> {
    const url = this.buildEndpointUrl('stream', { id: trackId });
    const response = await this.fetchImpl(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-1023' },
      signal: opts?.signal,
    });

    const contentType = response.headers.get('content-type') ?? '';
    if (isBinaryContentType(contentType)) {
      void response.body?.cancel?.();
      return {
        httpStatus: response.status,
        contentType,
        subsonicError: null,
      };
    }

    const bodyText = await response.text();
    const parsedJson = parseSubsonicEnvelope(contentType, bodyText);
    const subsonic = parsedJson?.['subsonic-response'];
    let subsonicError: APIError | null = null;
    if (subsonic?.status === 'failed') {
      subsonicError = {
        code: subsonic.error?.code ?? SUBSONIC_ERROR_CODES.GENERIC,
        message: subsonic.error?.message ?? 'Stream failed',
      };
    }

    return {
      httpStatus: response.status,
      contentType,
      subsonicError,
    };
  }

  private buildEndpointUrl(
    endpoint: string,
    params?: Record<string, string | number | boolean | undefined>,
  ): string {
    if (this.auth === null) {
      throw new Error('HeadunitClient is not authenticated');
    }

    const searchParams = new URLSearchParams();
    searchParams.set('v', SUBSONIC_API_VERSION);
    searchParams.set('c', SUBSONIC_CLIENT_NAME);
    searchParams.set('f', 'json');
    this.appendAuthParams(searchParams);

    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined) {
          searchParams.set(key, String(value));
        }
      }
    }

    return `/rest/${endpoint}?${searchParams.toString()}`;
  }

  private async requestTyped(
    endpoint: string,
    params: Record<string, string | number | boolean | undefined> | undefined,
    opts?: RequestOptions,
  ): Promise<SubsonicResponse> {
    const url = this.buildEndpointUrl(endpoint, params);
    const response = await this.fetchImpl(url, {
      method: 'GET',
      signal: opts?.signal,
    });

    const contentType = response.headers.get('content-type') ?? '';
    if (response.status < 200 || response.status >= 300) {
      void response.body?.cancel?.();
      throw new Error(
        `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''} from ${endpoint}`,
      );
    }

    const bodyText = await response.text();
    const parsedJson = parseSubsonicEnvelope(contentType, bodyText);
    if (parsedJson === null) {
      throw new Error(
        `Malformed or non-Subsonic JSON response from ${endpoint}`,
      );
    }

    const subsonic = parsedJson['subsonic-response'];
    if (subsonic.status === 'failed') {
      const code = subsonic.error?.code ?? SUBSONIC_ERROR_CODES.GENERIC;
      const message = subsonic.error?.message ?? 'Unknown Subsonic error';
      throw new SubsonicApiError(code, message, subsonic);
    }

    return subsonic;
  }

  private appendAuthParams(searchParams: URLSearchParams): void {
    if (this.auth === null) {
      return;
    }
    const authParams = buildAuthParams(this.auth, this.saltGenerator());
    searchParams.set('u', authParams.u);
    searchParams.set('t', authParams.t);
    searchParams.set('s', authParams.s);
  }
}
