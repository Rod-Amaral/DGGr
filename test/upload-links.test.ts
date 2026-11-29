import { describe, expect, it } from 'vitest';
import { extractUploadLinks, isUploadRequest } from '../src/main/upload-links';
import {
  DEFAULT_LITTERBOX_EXPIRY,
  DEFAULT_UPLOAD_HOST,
  litterboxExpiry,
  LITTERBOX_EXPIRIES,
  UPLOAD_HOSTS,
  uploadHost,
} from '../src/shared/uploads';

describe('upload hosts', () => {
  it('defaults to femboy.beauty and falls back to it for unknown ids', () => {
    expect(DEFAULT_UPLOAD_HOST).toBe('femboy');
    expect(uploadHost('imgur').url).toBe('https://imgur.com/upload');
    expect(uploadHost('litterbox').url).toBe('https://litterbox.catbox.moe/');
    expect(uploadHost('nope').id).toBe('femboy');
    expect(uploadHost(undefined).url).toBe('https://femboy.beauty/');
    expect(UPLOAD_HOSTS.every((h) => h.url.startsWith('https://'))).toBe(true);
  });
});

describe('Litterbox expiry', () => {
  it('offers the site’s own choices, 1 hour by default', () => {
    expect(LITTERBOX_EXPIRIES.map((e) => e.id)).toEqual(['1h', '12h', '24h', '72h']);
    expect(DEFAULT_LITTERBOX_EXPIRY).toBe('1h');
    expect(litterboxExpiry('72h')).toBe('72h');
    expect(litterboxExpiry('1w')).toBe('1h');
    expect(litterboxExpiry(undefined)).toBe('1h');
    expect(litterboxExpiry('<script>')).toBe('1h');
  });
});

describe('isUploadRequest', () => {
  it('matches each host’s upload call only', () => {
    expect(isUploadRequest('femboy', 'https://femboy.beauty/api/upload', 'POST')).toBe(true);
    expect(isUploadRequest('femboy', 'https://femboy.beauty/api/upload?long=1', 'post')).toBe(true);
    expect(isUploadRequest('femboy', 'https://femboy.beauty/api/upload', 'GET')).toBe(false);
    expect(isUploadRequest('femboy', 'https://femboy.beauty/api/delete', 'POST')).toBe(false);
    expect(isUploadRequest('litterbox', 'https://litterbox.catbox.moe/resources/internals/api.php', 'POST')).toBe(true);
    expect(isUploadRequest('litterbox', 'https://catbox.moe/user/api.php', 'POST')).toBe(false);
    expect(isUploadRequest('imgur', 'https://api.imgur.com/3/image?client_id=x', 'POST')).toBe(true);
    expect(isUploadRequest('imgur', 'https://imgur.com/3/image', 'POST')).toBe(false);
    expect(isUploadRequest('imgur', 'http://api.imgur.com/3/image', 'POST')).toBe(false);
  });
});

describe('extractUploadLinks', () => {
  it('reads Litterbox’s plain-text link', () => {
    const r = {
      host: 'litterbox' as const,
      url: 'https://litterbox.catbox.moe/resources/internals/api.php',
      status: 200,
    };
    expect(extractUploadLinks({ ...r, body: 'https://litter.catbox.moe/ab12cd.png\n' })).toEqual([
      'https://litter.catbox.moe/ab12cd.png',
    ]);
    expect(extractUploadLinks({ ...r, body: 'File too large' })).toEqual([]);
    expect(extractUploadLinks({ ...r, body: 'https://evil.example/x.png' })).toEqual([]);
    expect(extractUploadLinks({ ...r, status: 500, body: 'https://litter.catbox.moe/ab12cd.png' })).toEqual([]);
  });

  it('builds femboy.beauty links from the JSON response', () => {
    const r = { host: 'femboy' as const, url: 'https://femboy.beauty/api/upload', status: 200 };
    const body = JSON.stringify({
      id: 'Xy9_ab',
      ext: '.png',
      type: 'image/png',
      key: 'k',
      origin: 'https://kappa.lol',
    });
    expect(extractUploadLinks({ ...r, body })).toEqual(['https://kappa.lol/Xy9_ab']);
    expect(extractUploadLinks({ ...r, body, appendExt: true })).toEqual(['https://kappa.lol/Xy9_ab.png']);
    // No origin: the site's own domain.
    expect(extractUploadLinks({ ...r, body: JSON.stringify({ id: 'abc', ext: '.mp4' }) })).toEqual([
      'https://femboy.beauty/abc',
    ]);
    // Bad values are ignored.
    expect(extractUploadLinks({ ...r, body: JSON.stringify({ id: 'a/b' }) })).toEqual([]);
    expect(extractUploadLinks({ ...r, body: JSON.stringify({ id: 'abc', origin: 'javascript:alert(1)' }) })).toEqual([
      'https://femboy.beauty/abc',
    ]);
    expect(extractUploadLinks({ ...r, body: JSON.stringify({ id: 'abc', origin: 'https://x.lol/path' }) })).toEqual([
      'https://femboy.beauty/abc',
    ]);
    expect(extractUploadLinks({ ...r, body: 'not json' })).toEqual([]);
  });

  it('finds Imgur direct links in the API response', () => {
    const r = { host: 'imgur' as const, url: 'https://api.imgur.com/3/image', status: 200 };
    const body = JSON.stringify({ data: { id: 'aB3dE5f', link: 'https://i.imgur.com/aB3dE5f.jpeg' }, success: true });
    expect(extractUploadLinks({ ...r, body })).toEqual(['https://i.imgur.com/aB3dE5f.jpeg']);
    // Escaped slashes, and the same link twice.
    const escaped =
      '{"data":{"link":"https:\\/\\/i.imgur.com\\/aB3dE5f.png","alt":"https:\\/\\/i.imgur.com\\/aB3dE5f.png"}}';
    expect(extractUploadLinks({ ...r, body: escaped })).toEqual(['https://i.imgur.com/aB3dE5f.png']);
    expect(extractUploadLinks({ ...r, body: '{"data":{"error":"Too many requests"}}' })).toEqual([]);
  });
});
