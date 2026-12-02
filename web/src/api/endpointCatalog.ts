import { redactFormBody, redactHeaders, redactUrl } from './telemetry';
import type { ProbeHttpMethod, SubsonicFormat } from './types';
import { formatBytes } from '../utils/format';

export type EndpointPresetGroup = 'implemented' | 'stub' | 'edge';
export type ProbeFormatOption = SubsonicFormat | 'none';

export interface EndpointParamTemplate {
  readonly key: string;
  readonly value: string;
  readonly placeholder?: string;
}

export interface EndpointPreset {
  readonly id: string;
  readonly label: string;
  readonly group: EndpointPresetGroup;
  readonly endpoint: string;
  readonly method: ProbeHttpMethod;
  readonly format: ProbeFormatOption;
  readonly useViewSuffix: boolean;
  readonly includeAuth: boolean;
  readonly rangeHeader?: string;
  readonly params: readonly EndpointParamTemplate[];
  readonly description: string;
}

export interface CurlCommandInput {
  method: ProbeHttpMethod;
  url: string;
  requestHeaders?: Record<string, string>;
  requestBody?: string | null;
}

export const ENDPOINT_PRESET_GROUPS: ReadonlyArray<{
  group: EndpointPresetGroup;
  label: string;
}> = [
  { group: 'implemented', label: 'Implemented Endpoints (14)' },
  { group: 'stub', label: 'Compatibility Stubs (5)' },
  { group: 'edge', label: 'Edge-Case Presets (4)' },
];

export const ENDPOINT_CATALOG: readonly EndpointPreset[] = [
  // Implemented Endpoints (14)
  {
    id: 'ping',
    label: 'ping',
    group: 'implemented',
    endpoint: 'ping',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [],
    description: 'Verify connectivity and server/API version metadata.',
  },
  {
    id: 'getLicense',
    label: 'getLicense',
    group: 'implemented',
    endpoint: 'getLicense',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [],
    description: 'Return OpenSubsonic license validity.',
  },
  {
    id: 'getOpenSubsonicExtensions',
    label: 'getOpenSubsonicExtensions',
    group: 'implemented',
    endpoint: 'getOpenSubsonicExtensions',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: false,
    params: [],
    description: 'List supported OpenSubsonic extensions (unauthenticated endpoint).',
  },
  {
    id: 'tokenInfo',
    label: 'tokenInfo',
    group: 'implemented',
    endpoint: 'tokenInfo',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [],
    description: 'Inspect API key token metadata (requires apiKey authentication).',
  },
  {
    id: 'getUser',
    label: 'getUser',
    group: 'implemented',
    endpoint: 'getUser',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [],
    description:
      'Fetch the authenticated user profile (add optional username param to query another user).',
  },
  {
    id: 'getScanStatus',
    label: 'getScanStatus',
    group: 'implemented',
    endpoint: 'getScanStatus',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [],
    description: 'Return current library scan progress and indexed track count.',
  },
  {
    id: 'getMusicFolders',
    label: 'getMusicFolders',
    group: 'implemented',
    endpoint: 'getMusicFolders',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [],
    description: 'List configured top-level music folders.',
  },
  {
    id: 'getArtists',
    label: 'getArtists',
    group: 'implemented',
    endpoint: 'getArtists',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [],
    description: 'Return all indexed ID3 artists grouped by index letter.',
  },
  {
    id: 'getArtist',
    label: 'getArtist',
    group: 'implemented',
    endpoint: 'getArtist',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [{ key: 'id', value: 'ar_1', placeholder: 'ar_...' }],
    description: 'Return an ID3 artist and their albums by artist ID.',
  },
  {
    id: 'getAlbum',
    label: 'getAlbum',
    group: 'implemented',
    endpoint: 'getAlbum',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [{ key: 'id', value: 'al_1', placeholder: 'al_...' }],
    description: 'Return an ID3 album and its track list by album ID.',
  },
  {
    id: 'getAlbumList2',
    label: 'getAlbumList2',
    group: 'implemented',
    endpoint: 'getAlbumList2',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [
      { key: 'type', value: 'alphabeticalByName' },
      { key: 'size', value: '10' },
      { key: 'offset', value: '0' },
    ],
    description: 'Return paginated ID3 album lists by sort/filter type.',
  },
  {
    id: 'getSong',
    label: 'getSong',
    group: 'implemented',
    endpoint: 'getSong',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [{ key: 'id', value: 'tr_1', placeholder: 'tr_...' }],
    description: 'Return metadata for a single track by track ID.',
  },
  {
    id: 'search3',
    label: 'search3',
    group: 'implemented',
    endpoint: 'search3',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [
      { key: 'query', value: '""' },
      { key: 'artistCount', value: '20' },
      { key: 'albumCount', value: '20' },
      { key: 'songCount', value: '20' },
    ],
    description: 'Search artists, albums, and tracks via ID3 search3.',
  },
  {
    id: 'stream',
    label: 'stream',
    group: 'implemented',
    endpoint: 'stream',
    method: 'GET',
    format: 'none',
    useViewSuffix: false,
    includeAuth: true,
    params: [{ key: 'id', value: 'tr_1', placeholder: 'tr_...' }],
    description: 'Stream raw audio bytes for a track ID with HTTP range support.',
  },

  // Compatibility Stubs (5)
  {
    id: 'getGenres',
    label: 'getGenres',
    group: 'stub',
    endpoint: 'getGenres',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [],
    description: 'Compatibility stub returning an empty genres list.',
  },
  {
    id: 'getStarred2',
    label: 'getStarred2',
    group: 'stub',
    endpoint: 'getStarred2',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [],
    description: 'Compatibility stub returning empty starred artists, albums, and songs.',
  },
  {
    id: 'getPlaylists',
    label: 'getPlaylists',
    group: 'stub',
    endpoint: 'getPlaylists',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [],
    description: 'Compatibility stub returning an empty playlists list.',
  },
  {
    id: 'getCoverArt',
    label: 'getCoverArt',
    group: 'stub',
    endpoint: 'getCoverArt',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [{ key: 'id', value: 'al_1', placeholder: 'al_...' }],
    description: 'Compatibility stub returning Subsonic error 70 (cover art not found).',
  },
  {
    id: 'scrobble',
    label: 'scrobble',
    group: 'stub',
    endpoint: 'scrobble',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [
      { key: 'id', value: 'tr_1', placeholder: 'tr_...' },
      { key: 'submission', value: 'true' },
    ],
    description: 'Compatibility stub acknowledging playback scrobble submissions.',
  },

  // Edge-Case Presets (4)
  {
    id: 'edge-stream-head',
    label: 'stream (HEAD headers)',
    group: 'edge',
    endpoint: 'stream',
    method: 'HEAD',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [{ key: 'id', value: 'tr_1', placeholder: 'tr_...' }],
    description:
      'HEAD request against stream to inspect Accept-Ranges, Content-Length, and ETag.',
  },
  {
    id: 'edge-stream-range',
    label: 'stream (Range 0-63)',
    group: 'edge',
    endpoint: 'stream',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    rangeHeader: 'bytes=0-63',
    params: [{ key: 'id', value: 'tr_1', placeholder: 'tr_...' }],
    description:
      'Partial byte-range GET request verifying HTTP 206 and Content-Range headers.',
  },
  {
    id: 'edge-plaintext-auth',
    label: 'ping (plaintext p= rejected)',
    group: 'edge',
    endpoint: 'ping',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: false,
    params: [
      { key: 'u', value: 'alice' },
      { key: 'p', value: 'sample-plaintext' },
    ],
    description:
      'Negative test sending plaintext p= without auth to verify Subsonic error 42.',
  },
  {
    id: 'edge-token-info-mode',
    label: 'tokenInfo (auth mode check)',
    group: 'edge',
    endpoint: 'tokenInfo',
    method: 'GET',
    format: 'json',
    useViewSuffix: false,
    includeAuth: true,
    params: [],
    description:
      'Verify tokenInfo succeeds with apiKey auth and returns Subsonic error 42 with MD5 token auth.',
  },
];

/**
 * Looks up an endpoint preset by its unique ID.
 */
export function findEndpointPreset(id: string): EndpointPreset | undefined {
  return ENDPOINT_CATALOG.find((preset) => preset.id === id);
}

/**
 * Returns all endpoint presets belonging to the specified group.
 */
export function getPresetsByGroup(
  group: EndpointPresetGroup,
): readonly EndpointPreset[] {
  return ENDPOINT_CATALOG.filter((preset) => preset.group === group);
}

/**
 * Formats a JSON response body with 2-space indentation, returning raw text on parse failure.
 */
export function formatPrettyJson(bodyText: string): string {
  try {
    const parsed: unknown = JSON.parse(bodyText);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return bodyText;
  }
}

type XmlToken =
  | { type: 'pi' | 'comment' | 'cdata' | 'doctype'; raw: string }
  | { type: 'open'; name: string; raw: string }
  | { type: 'close'; name: string; raw: string }
  | { type: 'selfClosing'; raw: string }
  | { type: 'text'; raw: string };

function findTagEnd(xml: string, startIndex: number): number {
  let quote: '"' | "'" | null = null;
  for (let i = startIndex; i < xml.length; i += 1) {
    const ch = xml[i];
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

function tokenizeXml(xml: string): XmlToken[] | null {
  const tokens: XmlToken[] = [];
  let i = 0;

  while (i < xml.length) {
    if (xml[i] === '<') {
      if (xml.startsWith('<!--', i)) {
        const end = xml.indexOf('-->', i + 4);
        if (end === -1) {
          return null;
        }
        tokens.push({ type: 'comment', raw: xml.slice(i, end + 3) });
        i = end + 3;
        continue;
      }

      if (xml.startsWith('<![CDATA[', i)) {
        const end = xml.indexOf(']]>', i + 9);
        if (end === -1) {
          return null;
        }
        tokens.push({ type: 'cdata', raw: xml.slice(i, end + 3) });
        i = end + 3;
        continue;
      }

      if (xml.startsWith('<?', i)) {
        const end = xml.indexOf('?>', i + 2);
        if (end === -1) {
          return null;
        }
        tokens.push({ type: 'pi', raw: xml.slice(i, end + 2) });
        i = end + 2;
        continue;
      }

      if (xml.startsWith('<!', i)) {
        const end = findTagEnd(xml, i + 2);
        if (end === -1) {
          return null;
        }
        tokens.push({ type: 'doctype', raw: xml.slice(i, end + 1) });
        i = end + 1;
        continue;
      }

      const end = findTagEnd(xml, i + 1);
      if (end === -1) {
        return null;
      }
      const raw = xml.slice(i, end + 1);
      i = end + 1;

      if (raw.startsWith('</')) {
        const closeMatch = /^<\/([^\s>]+)\s*>$/.exec(raw);
        if (!closeMatch) {
          return null;
        }
        tokens.push({ type: 'close', name: closeMatch[1], raw });
      } else if (raw.endsWith('/>')) {
        tokens.push({ type: 'selfClosing', raw });
      } else {
        const openMatch = /^<([^\s/>]+)/.exec(raw);
        if (!openMatch) {
          return null;
        }
        tokens.push({ type: 'open', name: openMatch[1], raw });
      }
    } else {
      const nextTag = xml.indexOf('<', i);
      const end = nextTag === -1 ? xml.length : nextTag;
      const raw = xml.slice(i, end);
      if (raw.trim() !== '') {
        tokens.push({ type: 'text', raw });
      }
      i = end;
    }
  }

  return tokens;
}

/**
 * Formats an XML response body with deterministic 2-space indentation while
 * preserving declarations, attributes, and inner text verbatim.
 */
export function formatPrettyXml(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed.startsWith('<')) {
    return bodyText;
  }

  const tokens = tokenizeXml(trimmed);
  if (tokens === null || tokens.length === 0) {
    return bodyText;
  }

  const lines: string[] = [];
  const tagStack: string[] = [];
  let hasElement = false;

  const indentOf = (depth: number): string => '  '.repeat(depth);

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    if (
      token.type === 'pi' ||
      token.type === 'comment' ||
      token.type === 'doctype' ||
      token.type === 'cdata'
    ) {
      lines.push(`${indentOf(tagStack.length)}${token.raw}`);
      continue;
    }

    if (token.type === 'selfClosing') {
      hasElement = true;
      lines.push(`${indentOf(tagStack.length)}${token.raw}`);
      continue;
    }

    if (token.type === 'open') {
      hasElement = true;
      const next = tokens[i + 1];
      const afterNext = tokens[i + 2];

      if (
        next?.type === 'text' &&
        afterNext?.type === 'close' &&
        afterNext.name === token.name
      ) {
        lines.push(`${indentOf(tagStack.length)}${token.raw}${next.raw}${afterNext.raw}`);
        i += 2;
        continue;
      }

      if (next?.type === 'close' && next.name === token.name) {
        lines.push(`${indentOf(tagStack.length)}${token.raw}${next.raw}`);
        i += 1;
        continue;
      }

      lines.push(`${indentOf(tagStack.length)}${token.raw}`);
      tagStack.push(token.name);
      continue;
    }

    if (token.type === 'close') {
      const expected = tagStack.pop();
      if (expected !== token.name) {
        return bodyText;
      }
      lines.push(`${indentOf(tagStack.length)}${token.raw}`);
      continue;
    }

    lines.push(`${indentOf(tagStack.length)}${token.raw}`);
  }

  if (!hasElement || tagStack.length > 0) {
    return bodyText;
  }

  return lines.join('\n');
}

/**
 * Formats an HTTP response payload for display in the inspector viewer.
 */
export function formatResponseBody(
  contentType: string,
  bodyText: string | null,
  byteLength: number,
  method?: ProbeHttpMethod,
): string {
  if (method === 'HEAD' && (bodyText === null || bodyText === '')) {
    return '(no response body — HEAD request)';
  }

  if (bodyText === null) {
    if (byteLength > 0) {
      return `Binary payload (${formatBytes(byteLength)}, ${byteLength} bytes${
        contentType ? `, ${contentType}` : ''
      })`;
    }
    return '(empty body)';
  }

  const trimmed = bodyText.trim();
  if (trimmed === '') {
    return '(empty body)';
  }

  const lowerType = contentType.toLowerCase();
  if (lowerType.includes('json') || (contentType === '' && trimmed.startsWith('{'))) {
    return formatPrettyJson(bodyText);
  }
  if (lowerType.includes('xml') || (contentType === '' && trimmed.startsWith('<'))) {
    return formatPrettyXml(bodyText);
  }

  return bodyText;
}

/**
 * Escapes a single argument for POSIX shells using single quotes.
 */
export function escapePosixShellArg(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * Builds a redacted, POSIX-escaped curl command from a request record.
 */
export function buildCurlCommand(input: CurlCommandInput): string {
  const parts: string[] = ['curl', '-sS'];

  if (input.method === 'HEAD') {
    parts.push('-I');
  } else if (input.method === 'POST') {
    parts.push('-X', 'POST');
  }

  const safeHeaders = redactHeaders(input.requestHeaders ?? {});
  const sortedHeaderKeys = Object.keys(safeHeaders).sort();
  for (const key of sortedHeaderKeys) {
    parts.push('-H', escapePosixShellArg(`${key}: ${safeHeaders[key]}`));
  }

  const safeBody = redactFormBody(input.requestBody ?? null);
  if (input.method === 'POST' && safeBody !== null && safeBody !== '') {
    parts.push('--data-raw', escapePosixShellArg(safeBody));
  }

  const safeUrl = redactUrl(input.url);
  parts.push(escapePosixShellArg(safeUrl));

  return parts.join(' ');
}
