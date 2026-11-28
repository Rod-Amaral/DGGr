import { describe, expect, it } from 'vitest';
import { chatCookieHeader, savedLogin } from '../src/main/auth-cookies';

describe('chat cookie header', () => {
  it('sends the website session when there is no login key', () => {
    expect(
      chatCookieHeader([
        { name: 'sid', value: 'a' },
        { name: 'rememberme', value: 'b' },
        { name: 'x', value: '1' },
      ]),
    ).toBe('sid=a; rememberme=b; x=1');
  });
  it('sends only the login key (no sid/rememberme) when one is saved', () => {
    expect(
      chatCookieHeader([
        { name: 'sid', value: 'stale' },
        { name: 'rememberme', value: 'b' },
        { name: 'authtoken', value: 'KEY123' },
        { name: 'x', value: '1' },
      ]),
    ).toBe('authtoken=KEY123; x=1');
  });
  it('skips malformed cookies', () => {
    expect(
      chatCookieHeader([
        { name: 'bad name', value: '1' },
        { name: 'ok', value: 'a;b' },
        { name: 'sid', value: 'a' },
      ]),
    ).toBe('sid=a');
  });
});

describe('saved login detection', () => {
  it('prefers the login key', () => {
    expect(
      savedLogin([
        { name: 'rememberme', value: 'b' },
        { name: 'authtoken', value: 'k' },
      ]),
    ).toBe('key');
  });
  it('counts rememberme and a persistent sid as a saved session', () => {
    expect(savedLogin([{ name: 'rememberme', value: 'b' }])).toBe('session');
    expect(savedLogin([{ name: 'sid', value: 'a', session: false }])).toBe('session');
  });
  it('does not count a temporary sid (guests) as a saved login', () => {
    expect(savedLogin([{ name: 'sid', value: 'a', session: true }])).toBeNull();
    expect(savedLogin([])).toBeNull();
  });
});
