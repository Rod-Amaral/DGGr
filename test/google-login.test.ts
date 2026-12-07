import { describe, expect, it } from 'vitest';
import { googleLoginPost, googleLoginUrl } from '../src/main/google-login';

describe('Google website sign-in handoff', () => {
  it('recognizes Google navigation through its hostname on every frame or redirect', () => {
    expect(googleLoginUrl('https://accounts.google.com/o/oauth2/v2/auth?state=fixture')).toBe(true);
    expect(googleLoginUrl('https://ACCOUNTS.GOOGLE.COM./signin')).toBe(true);
    for (const raw of [
      'https://accounts.google.com.example.org/signin',
      'https://other.example/?url=accounts.google.com',
      'https://accounts.google.com@other.example/',
      'about:blank',
    ]) {
      expect(googleLoginUrl(raw)).toBe(false);
    }
  });

  it('recognizes only the Google provider on the official website form', () => {
    const url = 'https://www.destiny.gg/login';
    const data = (body: string) => [{ bytes: Buffer.from(body) }];
    expect(googleLoginPost(url, 'POST', [...data('authPro'), ...data('vider=google&follow=%2Fprofile')])).toBe(true);
    expect(googleLoginPost(url, 'POST', data('authProvider=discord'))).toBe(false);
    expect(googleLoginPost(url, 'POST', data('follow=authProvider%3Dgoogle'))).toBe(false);
    expect(googleLoginPost(url, 'GET', data('authProvider=google'))).toBe(false);
    expect(googleLoginPost('https://www.destiny.gg.evil.example/login', 'POST', data('authProvider=google'))).toBe(
      false,
    );
    expect(googleLoginPost('https://www.destiny.gg/profile', 'POST', data('authProvider=google'))).toBe(false);
  });
});
