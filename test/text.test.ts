import { describe, expect, it } from 'vitest';
import { buildSearchCriteria } from '../src/renderer/ui/autocomplete';
import { formatText, normalizeUrl, type FormatContext, type Token } from '../src/renderer/core/text/tokenize';

const ctx = (over: Partial<FormatContext> = {}): FormatContext => ({
  emotes: new Set(['PEPE', 'AYAYA', 'Clap']),
  mentioned: [],
  showEntireUrl: false,
  censorBadWords: false,
  dggOrigin: 'https://www.destiny.gg',
  ...over,
});

const kinds = (tokens: Token[]) => tokens.map((t) => t.t);

describe('message formatting', () => {
  it('finds whole-word emotes only', () => {
    const r = formatText('PEPE hi PEPEs xPEPE AYAYA', ctx());
    expect(r.tokens).toEqual([
      { t: 'emote', prefix: 'PEPE' },
      { t: 'text', v: ' hi PEPEs xPEPE ' },
      { t: 'emote', prefix: 'AYAYA' },
    ]);
  });

  it('does not render emotes the author cannot use', () => {
    const r = formatText('PEPE SUBONLY', ctx({ emotes: new Set(['PEPE']) }));
    expect(kinds(r.tokens)).toEqual(['emote', 'text']);
  });

  it('links URLs and strips tracking parameters', () => {
    const r = formatText('look https://youtu.be/dQw4w9WgXcQ?si=abc ok', ctx());
    const link = r.tokens.find((t) => t.t === 'link');
    expect(link).toMatchObject({
      href: 'https://youtu.be/dQw4w9WgXcQ',
      embed: 'https://www.destiny.gg/bigscreen#youtube/dQw4w9WgXcQ',
    });
  });

  it('adds scheme to bare domains and keeps punctuation out', () => {
    const r = formatText('see www.example.com.', ctx());
    const link = r.tokens.find((t) => t.t === 'link');
    expect(link).toMatchObject({ href: 'http://www.example.com', label: 'www.example.com' });
  });

  it('flags NSFW / NSFL / spoiler links', () => {
    expect(formatText('nsfw https://a.com', ctx()).tokens.find((t) => t.t === 'link')).toMatchObject({
      cls: 'nsfw-link',
    });
    expect(formatText('NSFL https://a.com', ctx()).tokens.find((t) => t.t === 'link')).toMatchObject({
      cls: 'nsfl-link',
    });
    expect(formatText('spoilers https://a.com', ctx()).tokens.find((t) => t.t === 'link')).toMatchObject({
      cls: 'spoilers-link',
    });
  });

  it('truncates long URLs unless showentireurl', () => {
    const url = `https://example.com/${'a'.repeat(120)}`;
    const short = formatText(url, ctx()).tokens[0] as Extract<Token, { t: 'link' }>;
    expect(short.label.length).toBe(83);
    const full = formatText(url, ctx({ showEntireUrl: true })).tokens[0] as Extract<Token, { t: 'link' }>;
    expect(full.label).toBe(url);
  });

  it.each([
    'https://www.amazon.com/dp/B000',
    'https://www.amazon.ca/dp/B000?tag=original-20&ref=chat#reviews',
    'https://www.amazon.co.uk/dp/B000?ref=a%20b&tag=first&tag=second',
    'https://www.amazon.de/s?k=https://x.com/user/status/12345?test=1',
  ])('preserves the Amazon link target as posted: %s', (url) => {
    expect(formatText(url, ctx()).tokens[0]).toMatchObject({ t: 'link', href: url });
  });

  it('turns #platform/id into Bigscreen links', () => {
    const r = formatText('watch #twitch/destiny, now', ctx());
    expect(r.tokens[1]).toEqual({
      t: 'hashlink',
      href: 'https://www.destiny.gg/bigscreen#twitch/destiny',
      label: '#twitch/destiny',
      cls: '',
    });
    expect(r.tokens[2]).toEqual({ t: 'text', v: ', now' });
  });

  it('marks @mentions and bare nicks of present users', () => {
    const r = formatText("@Destiny hi bob, >bob and bobby @x bob's", ctx({ mentioned: ['bob'] }));
    const mentions = r.tokens.filter((t) => t.t === 'mention');
    expect(mentions).toEqual([
      { t: 'mention', nick: 'Destiny', at: true },
      { t: 'mention', nick: 'bob', at: false },
      { t: 'mention', nick: 'bob', at: false },
      { t: 'mention', nick: 'bob', at: false },
    ]);
  });

  it('detects greentext and sus posts', () => {
    expect(formatText('>implying', ctx()).greentext).toBe(true);
    expect(formatText('not >green', ctx()).greentext).toBe(false);
    expect(formatText('ඞ sus', ctx()).sus).toBe(true);
  });

  it('censors bad words but never emotes', () => {
    const r = formatText('shit PEPE', ctx({ censorBadWords: true }));
    expect(r.tokens).toEqual([
      { t: 'text', v: '**** ' },
      { t: 'emote', prefix: 'PEPE' },
    ]);
  });

  it('never produces markup from user text', () => {
    const r = formatText('<img src=x onerror=alert(1)> PEPE', ctx());
    expect(r.tokens[0]).toEqual({ t: 'text', v: '<img src=x onerror=alert(1)> ' });
  });

  it('normalizes X links', () => {
    expect(normalizeUrl('https://x.com/user/status/12345?s=20')).toBe('https://x.com/user/status/12345');
  });
});

describe('autocomplete criteria', () => {
  it('finds the word under the caret', () => {
    expect(buildSearchCriteria('hello PEP', 9)).toMatchObject({
      word: 'PEP',
      pre: 'PEP',
      startCaret: 6,
      useronly: false,
    });
  });
  it('treats @ and > as user-only', () => {
    expect(buildSearchCriteria('hi @des', 7)).toMatchObject({ word: 'des', startCaret: 4, useronly: true });
  });

  it('completes a mention on a new line without taking text after a tab', () => {
    const draft = 'first line\n@dest\tmore text';
    expect(buildSearchCriteria(draft, draft.indexOf('st\t'))).toMatchObject({
      word: 'dest',
      pre: 'de',
      post: 'st',
      startCaret: 'first line\n@'.length,
      useronly: true,
    });
  });
});
