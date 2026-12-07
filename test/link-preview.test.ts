import { describe, expect, it } from 'vitest';
import { linkPreviewTarget } from '../src/renderer/core/text/link-preview';

describe('link preview eligibility', () => {
  it('previews YouTube even when the link is flagged', () => {
    expect(linkPreviewTarget('https://youtu.be/DGGrPreview', false, true)).toEqual({
      kind: 'youtube',
      value: 'DGGrPreview',
    });
  });

  it('previews X posts and supported image hosts by default', () => {
    expect(linkPreviewTarget('https://x.com/example/status/123456789', false, false)).toEqual({
      kind: 'x',
      value: '123456789',
    });
    expect(linkPreviewTarget('https://kappalol.com/abcde', false, false)).toEqual({
      kind: 'image',
      value: 'https://kappalol.com/abcde',
    });
    expect(linkPreviewTarget('https://imgur.com/abcde', false, false)).toEqual({
      kind: 'image',
      value: 'https://i.imgur.com/abcdem.jpg',
    });
    expect(linkPreviewTarget('https://catbox.moe/abcde', false, false)).toEqual({
      kind: 'image',
      value: 'https://catbox.moe/abcde',
    });
  });

  it('recognizes complete numeric post IDs on X and Twitter without accepting ID prefixes', () => {
    for (const [url, id] of [
      ['https://x.com/i/status/1', '1'],
      ['https://mobile.twitter.com/name/status/12345678901234567890/photo/1?ref=example', '12345678901234567890'],
      ['https://x.com/i/web/status/24', '24'],
    ])
      expect(linkPreviewTarget(url!, true, false)).toEqual({ kind: 'x', value: id });
    for (const url of [
      'https://x.com/name/status/123456789012345678901',
      'https://twitter.com/name/status/12wrong',
      'https://x.com/name/status/12.jpg',
      'https://x.com:123/name/status/12',
      'ftp://x.com/name/status/12',
      'https://someone@x.com/name/status/12',
      'https://example.com/name/status/12',
    ])
      expect(linkPreviewTarget(url, true, false)).toBeNull();
  });

  it('requires the image setting for unknown hosts and an HTTPS image URL', () => {
    const image = 'https://example.com/image.png?size=small';
    expect(linkPreviewTarget(image, false, false)).toBeNull();
    expect(linkPreviewTarget(image, true, false)).toEqual({ kind: 'image', value: image });
    expect(linkPreviewTarget('http://example.com/image.png', true, false)).toBeNull();
    expect(linkPreviewTarget('https://example.com/page', true, false)).toBeNull();
  });

  it('does not preview flagged X posts or images', () => {
    expect(linkPreviewTarget('https://x.com/example/status/123456789', true, true)).toBeNull();
    expect(linkPreviewTarget('https://example.com/image.png', true, true)).toBeNull();
  });
});
