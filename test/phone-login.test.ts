import { describe, expect, it } from 'vitest';
import { decodePhoneLogin, encodePhoneLogin, PHONE_LOGIN_PREFIX, PHONE_LOGIN_TTL_MS } from '../src/shared/phone-login';

const NOW = 1_800_000_000_000;

describe('phone login codes', () => {
  it('round-trip a session login', () => {
    const code = encodePhoneLogin({ kind: 'session', sid: 'abc123', rememberme: 'Zm9v/bar+baz==' }, NOW);
    expect(code.startsWith(PHONE_LOGIN_PREFIX)).toBe(true);
    expect(decodePhoneLogin(code, NOW + 1000)).toEqual({
      ok: true,
      login: { kind: 'session', sid: 'abc123', rememberme: 'Zm9v/bar+baz==' },
    });
  });

  it('round-trip a login key', () => {
    const code = encodePhoneLogin({ kind: 'key', key: 'a'.repeat(40) }, NOW);
    expect(decodePhoneLogin(code, NOW)).toEqual({ ok: true, login: { kind: 'key', key: 'a'.repeat(40) } });
  });

  it('expire after the time limit (with a little clock slack)', () => {
    const code = encodePhoneLogin({ kind: 'key', key: 'a'.repeat(40) }, NOW);
    expect(decodePhoneLogin(code, NOW + PHONE_LOGIN_TTL_MS + 30_000).ok).toBe(true);
    const late = decodePhoneLogin(code, NOW + PHONE_LOGIN_TTL_MS + 61_000);
    expect(late.ok).toBe(false);
    // A code "from the future" (phone clock far behind) is refused too.
    expect(decodePhoneLogin(code, NOW - 5 * 60_000).ok).toBe(false);
  });

  it('refuse other codes, tampering and bad values', () => {
    expect(decodePhoneLogin('https://example.com', NOW).ok).toBe(false);
    expect(decodePhoneLogin(`${PHONE_LOGIN_PREFIX}not-base64!!`, NOW).ok).toBe(false);
    const forged = PHONE_LOGIN_PREFIX + btoa(JSON.stringify({ kind: 'key', key: 'short', exp: NOW + 1000 }));
    expect(decodePhoneLogin(forged, NOW).ok).toBe(false);
    const injected = PHONE_LOGIN_PREFIX + btoa(JSON.stringify({ kind: 'session', sid: 'a; evil=1', exp: NOW + 1000 }));
    expect(decodePhoneLogin(injected, NOW).ok).toBe(false);
    expect(() => encodePhoneLogin({ kind: 'session' }, NOW)).toThrow();
  });
});
