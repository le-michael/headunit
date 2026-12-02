import type { APIError, ProbeHttpMethod, SubsonicStatus } from './types';

export const DEFAULT_TELEMETRY_CAPACITY = 100;
export const REDACTED_VALUE = 'REDACTED';

export interface TelemetryEntry {
  id: number;
  timestamp: string;
  method: ProbeHttpMethod;
  endpoint: string;
  url: string;
  requestHeaders: Record<string, string>;
  requestBody: string | null;
  httpStatus: number | null;
  httpStatusText: string;
  latencyMs: number;
  responseContentType: string;
  responseHeaders: Record<string, string>;
  responseBody: string | null;
  responseByteLength: number;
  subsonicStatus: SubsonicStatus | null;
  subsonicError: APIError | null;
  networkError: string | null;
}

function isSensitiveParamKey(key: string): boolean {
  return key === 't' || key === 'p' || key.toLowerCase() === 'apikey';
}

function decodeFormComponent(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' '));
  } catch {
    return raw;
  }
}

function redactQueryString(rawQuery: string): string {
  if (rawQuery === '') {
    return '';
  }

  return rawQuery
    .split('&')
    .map((segment) => {
      if (segment === '') {
        return '';
      }
      const eqIndex = segment.indexOf('=');
      if (eqIndex === -1) {
        return segment;
      }
      const rawKey = segment.slice(0, eqIndex);
      if (isSensitiveParamKey(decodeFormComponent(rawKey))) {
        return `${rawKey}=${REDACTED_VALUE}`;
      }
      return segment;
    })
    .join('&');
}

export function redactUrl(rawUrl: string): string {
  const hashIndex = rawUrl.indexOf('#');
  const beforeHash = hashIndex === -1 ? rawUrl : rawUrl.slice(0, hashIndex);
  const hash = hashIndex === -1 ? '' : rawUrl.slice(hashIndex);

  const queryIndex = beforeHash.indexOf('?');
  if (queryIndex === -1) {
    return rawUrl;
  }

  const base = beforeHash.slice(0, queryIndex);
  const rawQuery = beforeHash.slice(queryIndex + 1);
  if (rawQuery === '') {
    return rawUrl;
  }

  return `${base}?${redactQueryString(rawQuery)}${hash}`;
}

export function redactFormBody(rawBody: string | null): string | null {
  if (rawBody === null || rawBody === '') {
    return rawBody;
  }
  return redactQueryString(rawBody);
}

export function redactHeaders(
  headers: Record<string, string>,
): Record<string, string> {
  const redacted: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    redacted[key] =
      key.toLowerCase() === 'authorization' ? REDACTED_VALUE : value;
  }
  return redacted;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJsonSubsonicMeta(bodyText: string): {
  status: SubsonicStatus | null;
  error: APIError | null;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return { status: null, error: null };
  }

  if (!isRecord(parsed)) {
    return { status: null, error: null };
  }

  const envelope = parsed['subsonic-response'];
  if (!isRecord(envelope)) {
    return { status: null, error: null };
  }

  const status =
    envelope.status === 'ok' || envelope.status === 'failed'
      ? envelope.status
      : null;
  if (status === null) {
    return { status: null, error: null };
  }

  let error: APIError | null = null;
  if (isRecord(envelope.error) && typeof envelope.error.code === 'number') {
    error = {
      code: envelope.error.code,
      message:
        typeof envelope.error.message === 'string' ? envelope.error.message : '',
    };
  }

  return { status, error };
}

function parseXmlSubsonicMeta(bodyText: string): {
  status: SubsonicStatus | null;
  error: APIError | null;
} {
  if (typeof DOMParser === 'undefined') {
    return { status: null, error: null };
  }

  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(bodyText, 'application/xml');
  } catch {
    return { status: null, error: null };
  }

  if (
    doc.getElementsByTagName('parsererror').length > 0 ||
    doc.getElementsByTagNameNS('*', 'parsererror').length > 0
  ) {
    return { status: null, error: null };
  }

  const root = doc.documentElement;
  if (!root || (root.localName || root.nodeName) !== 'subsonic-response') {
    return { status: null, error: null };
  }

  const rawStatus = root.getAttribute('status');
  const status: SubsonicStatus | null =
    rawStatus === 'ok' || rawStatus === 'failed' ? rawStatus : null;
  if (status === null) {
    return { status: null, error: null };
  }

  let error: APIError | null = null;
  for (let i = 0; i < root.childNodes.length; i += 1) {
    const node = root.childNodes[i];
    if (node.nodeType === 1) {
      const element = node as Element;
      if ((element.localName || element.nodeName) === 'error') {
        const codeAttr = element.getAttribute('code');
        if (codeAttr !== null && codeAttr.trim() !== '') {
          const code = Number(codeAttr);
          if (Number.isFinite(code)) {
            error = {
              code,
              message: element.getAttribute('message') ?? '',
            };
          }
        }
        break;
      }
    }
  }

  return { status, error };
}

export function extractSubsonicMeta(
  contentType: string,
  bodyText: string | null,
): { status: SubsonicStatus | null; error: APIError | null } {
  if (bodyText === null) {
    return { status: null, error: null };
  }

  const trimmed = bodyText.trim();
  if (trimmed === '') {
    return { status: null, error: null };
  }

  const normalizedType = contentType.toLowerCase();
  if (normalizedType.includes('json')) {
    return parseJsonSubsonicMeta(trimmed);
  }
  if (normalizedType.includes('xml')) {
    return parseXmlSubsonicMeta(trimmed);
  }
  if (normalizedType === '') {
    if (trimmed.startsWith('{')) {
      return parseJsonSubsonicMeta(trimmed);
    }
    if (trimmed.startsWith('<')) {
      return parseXmlSubsonicMeta(trimmed);
    }
  }

  return { status: null, error: null };
}

export class TelemetryStore {
  private readonly capacity: number;
  private readonly entries: TelemetryEntry[] = [];
  private readonly listeners = new Set<() => void>();
  private nextId = 1;

  constructor(capacity = DEFAULT_TELEMETRY_CAPACITY) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError(
        `TelemetryStore capacity must be a positive integer, got ${capacity}`,
      );
    }
    this.capacity = capacity;
  }

  record(input: Omit<TelemetryEntry, 'id' | 'timestamp'>): TelemetryEntry {
    const entry: TelemetryEntry = Object.freeze({
      ...input,
      id: this.nextId,
      timestamp: new Date().toISOString(),
      url: redactUrl(input.url),
      requestHeaders: Object.freeze(redactHeaders(input.requestHeaders)),
      requestBody: redactFormBody(input.requestBody),
      responseHeaders: Object.freeze({ ...input.responseHeaders }),
      subsonicError: input.subsonicError
        ? Object.freeze({ ...input.subsonicError })
        : null,
    });
    this.nextId += 1;

    if (this.entries.length >= this.capacity) {
      this.entries.splice(0, this.entries.length - this.capacity + 1);
    }
    this.entries.push(entry);
    this.notify();

    return entry;
  }

  getEntries(): readonly TelemetryEntry[] {
    return Object.freeze([...this.entries]);
  }

  clear(): void {
    this.entries.length = 0;
    this.notify();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors so a failing listener cannot disrupt API calls.
      }
    }
  }
}
