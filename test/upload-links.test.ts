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
  it('defaults to kappalol.com and falls back to it for unknown ids', () => {
    expect(DEFAULT_UPLOAD_HOST).toBe('femboy');
    expect(uploadHost('femboy')).toMatchObject({ label: 'kappalol.com', url: 'https://kappalol.com/' });
    expect(uploadHost('imgur').url).toBe('https://imgur.com/upload');
    expect(uploadHost('litterbox').url).toBe('https://litterbox.catbox.moe/');
    expect(uploadHost('nope').id).toBe('femboy');
    expect(uploadHost(undefined).url).toBe('https://kappalol.com/');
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
    expect(isUploadRequest('femboy', 'https://kappalol.com/api/upload', 'POST')).toBe(true);
    expect(isUploadRequest('femboy', 'https://kappalol.com/api/upload?long=1', 'post')).toBe(true);
    expect(isUploadRequest('femboy', 'https://kappalol.com/api/upload', 'GET')).toBe(false);
    expect(isUploadRequest('femboy', 'https://kappalol.com/api/delete', 'POST')).toBe(false);
    expect(isUploadRequest('litterbox', 'https://litterbox.catbox.moe/resources/internals/api.php', 'POST')).toBe(true);
    expect(isUploadRequest('litterbox', 'https://catbox.moe/user/api.php', 'POST')).toBe(false);
    expect(isUploadRequest('litterbox', 'https://litterbox.catbox.moe:8443/resources/internals/api.php', 'POST')).toBe(
      false,
    );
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

  it('builds kappalol.com links from the JSON response', () => {
    const r = { host: 'femboy' as const, url: 'https://kappalol.com/api/upload', status: 200 };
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
      'https://kappalol.com/abc',
    ]);
    // Bad values are ignored.
    expect(extractUploadLinks({ ...r, body: JSON.stringify({ id: 'a/b' }) })).toEqual([]);
    expect(extractUploadLinks({ ...r, body: JSON.stringify({ id: 'abc', origin: 'javascript:alert(1)' }) })).toEqual([
      'https://kappalol.com/abc',
    ]);
    expect(extractUploadLinks({ ...r, body: JSON.stringify({ id: 'abc', origin: 'https://x.lol/path' }) })).toEqual([
      'https://kappalol.com/abc',
    ]);
    expect(extractUploadLinks({ ...r, body: 'not json' })).toEqual([]);
  });
});
