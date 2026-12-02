import type { AuthConfig } from './types';

export interface TokenAuthParams {
  u: string;
  t: string;
  s: string;
}

export type AuthQueryParams = { apiKey: string } | TokenAuthParams;

const MIN_SALT_BYTES = 3;
const DEFAULT_SALT_BYTES = 6;
const MIN_SALT_RUNES = 6;

const SHIFT_AMOUNTS = new Uint8Array([
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]);

const ROUND_CONSTANTS = new Uint32Array([
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee,
  0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be,
  0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa,
  0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed,
  0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
  0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05,
  0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039,
  0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1,
  0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
]);

function toLittleEndianHex(word: number): string {
  const b0 = (word & 0xff).toString(16).padStart(2, '0');
  const b1 = ((word >>> 8) & 0xff).toString(16).padStart(2, '0');
  const b2 = ((word >>> 16) & 0xff).toString(16).padStart(2, '0');
  const b3 = ((word >>> 24) & 0xff).toString(16).padStart(2, '0');
  return b0 + b1 + b2 + b3;
}

/**
 * Computes the RFC 1321 MD5 digest of `input` encoded as UTF-8 bytes and
 * returns 32 lowercase hexadecimal characters.
 */
export function md5(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const len = bytes.length;
  const blockCount = Math.floor((len + 8) / 64) + 1;
  const paddedLen = blockCount * 64;

  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[len] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, (len << 3) >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(len / 0x20000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const words = new Uint32Array(16);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      words[j] = view.getUint32(offset + j * 4, true);
    }

    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;

    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;

      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }

      const sum = (f + a + ROUND_CONSTANTS[i] + words[g]) >>> 0;
      const shift = SHIFT_AMOUNTS[i];
      const rotated = ((sum << shift) | (sum >>> (32 - shift))) >>> 0;

      a = d;
      d = c;
      c = b;
      b = (b + rotated) >>> 0;
    }

    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  return (
    toLittleEndianHex(a0) +
    toLittleEndianHex(b0) +
    toLittleEndianHex(c0) +
    toLittleEndianHex(d0)
  );
}

/**
 * Generates a cryptographically random lowercase hex salt of `byteLength` bytes
 * (default 6 bytes = 12 characters). Rejects lengths under 3 bytes so salts
 * always meet Headunit's 6-character minimum.
 */
export function generateSalt(byteLength: number = DEFAULT_SALT_BYTES): string {
  if (!Number.isInteger(byteLength) || byteLength < MIN_SALT_BYTES) {
    throw new RangeError(
      `Salt byteLength must be an integer >= ${MIN_SALT_BYTES}`,
    );
  }

  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);

  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Builds OpenSubsonic salted MD5 token parameters (`u`, `t`, `s`).
 */
export function buildTokenAuthParams(
  username: string,
  password: string,
  salt?: string,
): TokenAuthParams {
  const resolvedSalt = salt ?? generateSalt();
  if ([...resolvedSalt].length < MIN_SALT_RUNES) {
    throw new RangeError(
      `Subsonic salt must be at least ${MIN_SALT_RUNES} characters`,
    );
  }

  return {
    u: username,
    t: md5(password + resolvedSalt),
    s: resolvedSalt,
  };
}

/**
 * Builds mutually exclusive OpenSubsonic authentication query parameters so
 * requests never mix `apiKey` and `u`/`t`/`s` credentials.
 */
export function buildAuthParams(
  auth: AuthConfig,
  salt?: string,
): AuthQueryParams {
  if (auth.mode === 'apiKey') {
    return { apiKey: auth.apiKey };
  }
  return buildTokenAuthParams(auth.username, auth.password, salt);
}
