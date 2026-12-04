import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KeyStore, parseKeyFile, type Cipher } from '../src/main/key-store';
import { parseWindowSettings } from '../src/main/window-settings';
import {
  DEFAULT_EXTERNAL_CHATS,
  isPlausibleKey,
  normalizeExternalMessage,
  parseExternalChats,
  parseKickChannel,
  parseYouTubeStream,
  shownSources,
} from '../src/shared/external-chats';

describe('power-user chat preferences', () => {
  it('are off by default, and only destiny.gg is shown', () => {
    expect(parseExternalChats(undefined)).toEqual(DEFAULT_EXTERNAL_CHATS);
    expect(DEFAULT_EXTERNAL_CHATS.powerUser).toBe(false);
    expect(shownSources(DEFAULT_EXTERNAL_CHATS)).toEqual(['dgg']);
  });

  it('keep valid choices and fall back per field', () => {
    const prefs = parseExternalChats({
      powerUser: true,
      kick: { show: true, send: 'yes', mode: 'mine', channel: 'Destiny' },
      youtube: { show: true, send: true, mode: 'other', stream: '<script>' },
    });
    expect(prefs).toEqual({
      powerUser: true,
      kick: { show: true, send: false, mode: 'mine', channel: 'destiny' },
      youtube: { show: true, send: true, mode: 'stream', stream: '', pollSeconds: 10 },
    });
    expect(shownSources(prefs)).toEqual(['dgg', 'kick', 'youtube']);
  });

  it('show no other chat while the power-user switch is off', () => {
    const prefs = parseExternalChats({ powerUser: false, kick: { show: true }, youtube: { show: true } });
    expect(shownSources(prefs)).toEqual(['dgg']);
  });

  it('are kept in the desktop window settings and survive a reload', () => {
    const saved = parseWindowSettings(JSON.stringify({ externalChats: { powerUser: true, kick: { show: true } } }));
    expect(saved.externalChats.powerUser).toBe(true);
    expect(parseWindowSettings(JSON.stringify(saved)).externalChats).toEqual(saved.externalChats);
    expect(parseWindowSettings('{}').externalChats).toEqual(DEFAULT_EXTERNAL_CHATS);
  });
});

describe('channel and stream input', () => {
  it.each([
    ['destiny', 'destiny'],
    ['  Destiny ', 'destiny'],
    ['https://kick.com/destiny', 'destiny'],
    ['kick.com/Some_User-1/videos', 'some_user-1'],
    ['https://evil.com/destiny', null],
    ['not a channel', null],
    ['a'.repeat(26), null],
  ])('Kick %s → %s', (input, want) => expect(parseKickChannel(input)).toBe(want));

  it.each([
    ['dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1', 'dQw4w9WgXcQ'],
    ['youtube.com/live/dQw4w9WgXcQ?si=x', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtube.evil.com/watch?v=dQw4w9WgXcQ', null],
    ['https://www.youtube.com/@destiny', null],
    ['short', null],
  ])('YouTube %s → %s', (input, want) => expect(parseYouTubeStream(input)).toBe(want));
});

describe('messages from other chats', () => {
  const now = 1_700_000_000_000;

  it('keep the fields the chat renders', () => {
    expect(
      normalizeExternalMessage(
        { source: 'kick', id: 'abc', user: { name: 'Someone', color: '#A1B2C3' }, text: 'hi', timestamp: now - 5 },
        now,
      ),
    ).toEqual({
      source: 'kick',
      id: 'abc',
      user: { name: 'Someone', color: '#a1b2c3' },
      text: 'hi',
      timestamp: now - 5,
    });
  });

  it('drop colours that aren’t plain hex and control characters', () => {
    const m = normalizeExternalMessage(
      { source: 'youtube', id: '1', user: { name: 'x', color: 'red;background:url(x)' }, text: 'a\nb\u0000c' },
      now,
    );
    expect(m).toMatchObject({ user: { color: null }, text: 'a b c', timestamp: now });
  });

  it.each([
    { source: 'twitch', id: '1', user: { name: 'x' }, text: 'hi' },
    { source: 'kick', id: '', user: { name: 'x' }, text: 'hi' },
    { source: 'kick', id: '1', user: {}, text: 'hi' },
    { source: 'kick', id: '1', user: { name: 'x' }, text: '   ' },
    null,
    'text',
  ])('reject unusable input %#', (input) => expect(normalizeExternalMessage(input, now)).toBeNull());

  it('cap long text and future timestamps', () => {
    const m = normalizeExternalMessage(
      { source: 'kick', id: '1', user: { name: 'x' }, text: 'a'.repeat(5000), timestamp: now + 3_600_000 },
      now,
    );
    expect(m?.text.length).toBe(2048);
    expect(m?.timestamp).toBe(now + 60_000);
  });
});

describe('the user’s own keys', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  function tempFile(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dggr-keys-'));
    dirs.push(dir);
    return path.join(dir, 'external-keys.json');
  }
  // Stands in for safeStorage: reversible, and never the plain text on disk.
  const cipher = (available = true): Cipher => ({
    available: () => available,
    encrypt: (plain) => Buffer.from([...Buffer.from(plain)].reverse().map((b) => b ^ 0x5a)),
    decrypt: (data) => Buffer.from([...data].map((b) => b ^ 0x5a).reverse()).toString(),
  });

  it('are plausible only as one printable token of a sane length', () => {
    expect(isPlausibleKey('youtubeApiKey', 'AIzaSyA-example_key_123')).toBe(true);
    expect(isPlausibleKey('kickClientSecret', 'short')).toBe(false);
    expect(isPlausibleKey('kickClientSecret', 'has a space in it')).toBe(false);
    expect(isPlausibleKey('kickClientSecret', 'x'.repeat(129))).toBe(false);
  });

  it('are saved encrypted, read back, and only reported by name', () => {
    const file = tempFile();
    const store = new KeyStore(file, cipher());
    expect(store.set('kickClientId', ' 01ABCDEFGHJK ')).toBe(true);
    expect(store.set('youtubeApiKey', 'AIzaSyA-example_key_123')).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('01ABCDEFGHJK');
    const reopened = new KeyStore(file, cipher());
    expect(reopened.savedFields()).toEqual(['kickClientId', 'youtubeApiKey']);
    expect(reopened.get('kickClientId')).toBe('01ABCDEFGHJK');
  });

  it('are never stored when encryption isn’t available, or when not plausible', () => {
    const file = tempFile();
    const store = new KeyStore(file, cipher(false));
    expect(store.set('kickClientId', '01ABCDEFGHJK')).toBe(false);
    expect(new KeyStore(file, cipher()).set('nope', '01ABCDEFGHJK')).toBe(false);
    expect(new KeyStore(file, cipher()).set('kickClientId', 'bad key')).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('are removed per service', () => {
    const file = tempFile();
    const store = new KeyStore(file, cipher());
    store.set('kickClientId', '01ABCDEFGHJK');
    store.set('kickClientSecret', 'secret-value-1');
    store.set('youtubeApiKey', 'AIzaSyA-example_key_123');
    expect(store.remove('kick')).toBe(true);
    expect(new KeyStore(file, cipher()).savedFields()).toEqual(['youtubeApiKey']);
    expect(store.remove('twitch')).toBe(false);
  });

  it('ignore unknown or malformed entries in the file', () => {
    expect(parseKeyFile('{"kickClientId":"QUJD","other":"QUJD","youtubeApiKey":"not base64!"}')).toEqual({
      kickClientId: 'QUJD',
    });
    expect(parseKeyFile('not json')).toEqual({});
  });
});
