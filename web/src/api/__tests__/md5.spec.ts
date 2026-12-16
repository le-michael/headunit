import { describe, expect, it } from 'vitest';
import {
  buildAuthParams,
  buildTokenAuthParams,
  generateSalt,
  md5,
} from '../md5';

describe('md5', () => {
  it.each([
    {
      label: 'empty string',
      input: '',
      want: 'd41d8cd98f00b204e9800998ecf8427e',
    },
    {
      label: 'single character "a"',
      input: 'a',
      want: '0cc175b9c0f1b6a831c399e269772661',
    },
    {
      label: '"abc"',
      input: 'abc',
      want: '900150983cd24fb0d6963f7d28e17f72',
    },
    {
      label: '"message digest"',
      input: 'message digest',
      want: 'f96b697d7cb7938d525a2f31aaf161d0',
    },
    {
      label: 'lowercase alphabet',
      input: 'abcdefghijklmnopqrstuvwxyz',
      want: 'c3fcd3d76192e4007dfb496cca67e13b',
    },
    {
      label: 'alphanumeric characters',
      input: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
      want: 'd174ab98d277d9f5a5611c2c9f419d9f',
    },
    {
      label: '80 digits',
      input:
        '12345678901234567890123456789012345678901234567890123456789012345678901234567890',
      want: '57edf4a22be3c955ac49da2e2107b67a',
    },
  ])('matches RFC 1321 Section A.5 vector for $label', ({ input, want }) => {
    expect(md5(input)).toBe(want);
  });

  it('pads 55-byte input into a single 64-byte block', () => {
    const input = 'a'.repeat(55);

    const digest = md5(input);

    expect(digest).toBe('ef1772b6dff9a122358552954ad0df65');
  });

  it('spills 56-byte input into a second 64-byte block', () => {
    const input = 'a'.repeat(56);

    const digest = md5(input);

    expect(digest).toBe('3b0c8ac703f828b04c6c197006d17218');
  });

  it('pads 64-byte full-block input across two blocks', () => {
    const input = 'a'.repeat(64);

    const digest = md5(input);

    expect(digest).toBe('014842d480b571495a4a0363793f7367');
  });

  it('encodes multi-byte UTF-8 strings before hashing', () => {
    expect(md5('café')).toBe('07117fe4a1ebd544965dc19573183da2');
    expect(md5('pässwörd🎵123456')).toBe('700d8479bae87d209c8f505e44388f88');
  });
});

describe('generateSalt', () => {
  it('returns distinct 12-char lowercase hex salts by default', () => {
    const first = generateSalt();
    const second = generateSalt();

    expect(first).toMatch(/^[0-9a-f]{12}$/);
    expect(second).toMatch(/^[0-9a-f]{12}$/);
    expect(first.length).toBeGreaterThanOrEqual(6);
    expect(first).not.toBe(second);
  });

  it('supports valid custom byte lengths of at least 3', () => {
    expect(generateSalt(3)).toMatch(/^[0-9a-f]{6}$/);
    expect(generateSalt(8)).toMatch(/^[0-9a-f]{16}$/);
  });

  it.each([2, 0, -1, 3.5, Number.NaN])(
    'throws RangeError for invalid byteLength %s',
    (byteLength) => {
      expect(() => generateSalt(byteLength)).toThrow(RangeError);
    },
  );
});

describe('buildTokenAuthParams', () => {
  it('computes salted MD5 token using UTF-8 password concatenated with explicit salt', () => {
    const params = buildTokenAuthParams('alice', 'pässwörd🎵', '123456');

    expect(params).toEqual({
      u: 'alice',
      t: '700d8479bae87d209c8f505e44388f88',
      s: '123456',
    });
  });

  it('generates a valid salt automatically when none is supplied', () => {
    const params = buildTokenAuthParams('alice', 'secret');

    expect(params.u).toBe('alice');
    expect(params.s).toMatch(/^[0-9a-f]{12}$/);
    expect(params.t).toBe(md5('secret' + params.s));
  });

  it.each(['', 'short', '12345', '🎵🎵🎵🎵🎵'])(
    'throws RangeError when salt %j has fewer than 6 Unicode characters',
    (shortSalt) => {
      expect(() => buildTokenAuthParams('alice', 'secret', shortSalt)).toThrow(
        RangeError,
      );
    },
  );

  it('accepts a salt with exactly 6 multi-byte Unicode characters', () => {
    const params = buildTokenAuthParams('alice', 'secret', '🎵🎵🎵🎵🎵🎵');

    expect(params.s).toBe('🎵🎵🎵🎵🎵🎵');
    expect(params.t).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe('buildAuthParams', () => {
  it('returns only u, t, s for AuthConfig credentials with explicit salt', () => {
    const params = buildAuthParams(
      { username: 'alice', password: 'pässwörd🎵' },
      '123456',
    );

    expect(params).toEqual({
      u: 'alice',
      t: '700d8479bae87d209c8f505e44388f88',
      s: '123456',
    });
    expect(Object.keys(params)).toEqual(['u', 't', 's']);
  });

  it('generates a fresh salt when none is provided', () => {
    const params = buildAuthParams({ username: 'bob', password: 'secret' });

    expect(params.u).toBe('bob');
    expect(params.s).toMatch(/^[0-9a-f]{12}$/);
    expect(params.t).toBe(md5('secret' + params.s));
  });
});
