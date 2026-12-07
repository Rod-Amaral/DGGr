import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KeyStore, parseKeyFile, type Cipher } from '../src/main/key-store';
import { parseWindowSettings } from '../src/main/window-settings';
import {
  DEFAULT_EXTERNAL_CHATS,
  DEFAULT_SHORTCUTS,
  effectiveTarget,
  isShortcut,
  matchesShortcut,
  parseShortcuts,
  RESERVED_SHORTCUTS,
  shortcutAccelerator,
  shortcutFromEvent,
  shortcutLabel,
  isPlausibleKey,
  nextChat,
  nextTarget,
  sendableSources,
  sendTargets,
  kickEmoteUrl,
  normalizeExternalMessage,
  kickMessageExpiry,
  KICK_CHAT_RETENTION_MS,
  parseExternalChats,
  parseKickChannel,
  parseKickMutes,
  parseYouTubeStream,
  shownSources,
} from '../src/shared/external-chats';

const availableChats = __DGGR_YOUTUBE_CHAT__ ? ['dgg', 'kick', 'youtube'] : ['dgg', 'kick'];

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
      kick: { show: true, send: false, mode: 'mine', channel: 'destiny', startNgrok: false, ngrokPath: '' },
      youtube: { show: true, send: true, mode: 'stream', stream: '', pollSeconds: 10 },
      sendTarget: 'dgg',
      shortcuts: DEFAULT_SHORTCUTS,
    });
    expect(shownSources(prefs)).toEqual(availableChats);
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

describe('where the message box sends', () => {
  const on = parseExternalChats({
    powerUser: true,
    kick: { show: true, send: true },
    youtube: { show: true, send: true },
    sendTarget: 'youtube',
  });

  it('offers only chats that are shown, have sending on and are signed in', () => {
    expect(sendableSources(on, ['kick', 'youtube'])).toEqual(availableChats);
    expect(sendableSources(on, ['kick'])).toEqual(['dgg', 'kick']);
    expect(sendableSources({ ...on, kick: { ...on.kick, send: false } }, ['kick', 'youtube'])).toEqual(
      __DGGR_YOUTUBE_CHAT__ ? ['dgg', 'youtube'] : ['dgg'],
    );
    expect(sendableSources({ ...on, powerUser: false }, ['kick', 'youtube'])).toEqual(['dgg']);
  });

  it('falls back to destiny.gg when the chosen chat can’t be sent to', () => {
    expect(effectiveTarget(on, ['kick', 'youtube'])).toBe(__DGGR_YOUTUBE_CHAT__ ? 'youtube' : 'dgg');
    expect(effectiveTarget(on, ['kick'])).toBe('dgg');
    expect(effectiveTarget({ ...on, sendTarget: 'all' }, ['kick'])).toBe('all');
    expect(effectiveTarget({ ...on, sendTarget: 'all' }, [])).toBe('dgg');
  });

  it('cycles chats with Ctrl+. and every target, All included, with the icon', () => {
    const sendable = sendableSources(on, ['kick', 'youtube']);
    expect(sendTargets(sendable)).toEqual([...availableChats, 'all']);
    expect(sendTargets(['dgg'])).toEqual(['dgg']);
    expect(nextChat('dgg', sendable)).toBe('kick');
    const lastChat = __DGGR_YOUTUBE_CHAT__ ? 'youtube' : 'kick';
    expect(nextChat('kick', sendable)).toBe(__DGGR_YOUTUBE_CHAT__ ? 'youtube' : 'dgg');
    expect(nextChat(lastChat, sendable)).toBe('dgg');
    expect(nextChat('all', sendable)).toBe('dgg');
    expect(nextTarget(lastChat, sendable)).toBe('all');
    expect(nextTarget('all', sendable)).toBe('dgg');
  });

  it('preserves a saved YouTube-only setup but routes it only in builds that support it', () => {
    const youtube = { show: true, send: true, mode: 'stream', stream: 'dQw4w9WgXcQ', pollSeconds: 30 };
    const previous = { powerUser: true, youtube, sendTarget: 'youtube' };
    const reloaded = parseWindowSettings(
      JSON.stringify(parseWindowSettings(JSON.stringify({ externalChats: previous }))),
    );
    const prefs = reloaded.externalChats;
    expect(prefs).toMatchObject(previous);
    expect(shownSources(prefs)).toEqual(__DGGR_YOUTUBE_CHAT__ ? ['dgg', 'youtube'] : ['dgg']);
    const sendable = sendableSources(prefs, ['youtube']);
    expect(sendTargets(sendable)).toEqual(__DGGR_YOUTUBE_CHAT__ ? ['dgg', 'youtube', 'all'] : ['dgg']);
    expect(effectiveTarget(prefs, ['youtube'])).toBe(__DGGR_YOUTUBE_CHAT__ ? 'youtube' : 'dgg');
    expect(effectiveTarget({ ...prefs, sendTarget: 'all' }, ['youtube'])).toBe(__DGGR_YOUTUBE_CHAT__ ? 'all' : 'dgg');
  });

  it('keeps a valid saved target and drops an unknown one', () => {
    expect(parseExternalChats({ sendTarget: 'kick' }).sendTarget).toBe('kick');
    expect(parseExternalChats({ sendTarget: 'twitch' }).sendTarget).toBe('dgg');
  });
});

describe('shortcuts for where to send', () => {
  const key = (code: string, mods: Partial<Record<'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey', boolean>> = {}) => ({
    code,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...mods,
  });

  it('default to Ctrl+. and Ctrl+Shift+.', () => {
    expect(parseExternalChats({}).shortcuts).toEqual({ nextChat: 'Ctrl+Period', allChats: 'Ctrl+Shift+Period' });
    expect(shortcutLabel(DEFAULT_SHORTCUTS.allChats)).toBe('Ctrl+Shift+.');
  });

  it('keep valid choices, “off”, and drop junk or a duplicate', () => {
    expect(parseShortcuts({ nextChat: 'Ctrl+Alt+KeyK', allChats: '' })).toEqual({
      nextChat: 'Ctrl+Alt+KeyK',
      allChats: '',
    });
    expect(parseShortcuts({ nextChat: 'Ctrl+Nope', allChats: 'KeyK' })).toEqual(DEFAULT_SHORTCUTS);
    expect(parseShortcuts({ nextChat: 'F8', allChats: 'F8' })).toEqual({ nextChat: 'F8', allChats: '' });
  });

  it('need Ctrl, Alt or Win with a key, or an F key alone', () => {
    expect(isShortcut('Ctrl+Period')).toBe(true);
    expect(isShortcut('Alt+Shift+Digit1')).toBe(true);
    expect(isShortcut('F9')).toBe(true);
    expect(isShortcut('Shift+KeyA')).toBe(false);
    expect(isShortcut('KeyA')).toBe(false);
    expect(isShortcut('Shift+Ctrl+KeyA')).toBe(false); // modifiers in a fixed order
  });

  it('come from key presses by physical key, and match them', () => {
    expect(shortcutFromEvent(key('Period', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+Period');
    expect(shortcutFromEvent(key('KeyA'))).toBeNull();
    expect(shortcutFromEvent(key('ControlLeft', { ctrlKey: true }))).toBeNull();
    expect(matchesShortcut('Ctrl+Period', key('Period', { ctrlKey: true }))).toBe(true);
    expect(matchesShortcut('Ctrl+Period', key('Period', { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(matchesShortcut('', key('Period', { ctrlKey: true }))).toBe(false);
  });

  it('read well in Settings and in the menu', () => {
    expect(shortcutLabel('Alt+Meta+ArrowRight')).toBe('Alt+Win+Right');
    expect(shortcutLabel('')).toBe('Off');
    expect(shortcutAccelerator('Ctrl+Shift+Period')).toBe('CmdOrCtrl+Shift+.');
    expect(shortcutAccelerator('Alt+KeyK')).toBe('Alt+K');
    expect(shortcutAccelerator('F9')).toBe('F9');
    expect(shortcutAccelerator('')).toBeUndefined();
    expect(RESERVED_SHORTCUTS).toContain('Ctrl+Equal');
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

  it('persists validated, distinct Kick IDs with labels and accepts old settings with no mutes', () => {
    const raw = [
      { id: 15, name: 'First' },
      { id: '15', name: 'Wrong' },
      { id: -1, name: 'Invalid' },
      { id: 1.75, name: 'Invalid' },
      { id: Number.MAX_SAFE_INTEGER + 1, name: 'Invalid' },
      { id: 23, name: ' ' },
      { id: 15, name: 'Final' },
      { id: 16, name: 'Final' },
    ];
    const expected = [
      { id: 15, name: 'Final' },
      { id: 16, name: 'Final' },
    ];
    expect(parseKickMutes(raw)).toEqual(expected);
    expect(parseWindowSettings(JSON.stringify({ kickMutes: raw })).kickMutes).toEqual(expected);
    expect(parseWindowSettings('{}').kickMutes).toEqual([]);
  });

  it('carries only a valid numeric Kick sender ID into the local chat', () => {
    const line = { source: 'kick', id: 'm', text: 'hello', user: { name: 'Viewer', id: 17 } };
    expect(normalizeExternalMessage(line)?.user.id).toBe(17);
    expect(normalizeExternalMessage({ ...line, source: 'youtube' })?.user.id).toBeUndefined();
    for (const id of [-1, 0, 1.5, '17', Number.MAX_SAFE_INTEGER + 1])
      expect(normalizeExternalMessage({ ...line, user: { ...line.user, id } })?.user.id).toBeUndefined();
  });

  it('only carries validated broadcaster slugs on Kick lines', () => {
    const line = { source: 'kick', id: '1', user: { name: 'Viewer' }, text: 'message' };
    expect(normalizeExternalMessage({ ...line, channel: 'Channel_5' })?.channel).toBe('channel_5');
    for (const channel of ['../elsewhere', 'elsewhere.com', 'https://example.org/', '', null])
      expect(normalizeExternalMessage({ ...line, channel })?.channel).toBeUndefined();
    expect(normalizeExternalMessage({ ...line, source: 'youtube', channel: 'channel' })?.channel).toBeUndefined();
  });

  it('never extends Kick retention for future timestamps', () => {
    expect(kickMessageExpiry(now + 60_000, now)).toBe(now + KICK_CHAT_RETENTION_MS);
    expect(kickMessageExpiry(now - 12_345, now)).toBe(now - 12_345 + KICK_CHAT_RETENTION_MS);
  });

  it('keep Kick emotes only when they are words of the line with numeric ids', () => {
    const base = { source: 'kick', id: '1', user: { name: 'x' }, text: 'hi KEKW and PogU' };
    const m = normalizeExternalMessage(
      {
        ...base,
        emotes: [
          { name: 'KEKW', id: '37226' },
          { name: 'PogU', id: '../../evil' },
          { name: 'Missing', id: '5' },
          { name: 'has space', id: '6' },
          'junk',
        ],
      },
      now,
    );
    expect(m?.emotes).toEqual([{ name: 'KEKW', id: '37226' }]);
    expect(normalizeExternalMessage({ ...base, emotes: [{ name: 'PogU', id: 'x' }] }, now)).not.toHaveProperty(
      'emotes',
    );
    expect(kickEmoteUrl('37226')).toBe('https://files.kick.com/emotes/37226/fullsize');
    // YouTube lines never carry Kick emotes.
    expect(
      normalizeExternalMessage({ ...base, source: 'youtube', emotes: [{ name: 'KEKW', id: '1' }] }, now),
    ).not.toHaveProperty('emotes');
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
  const cipher = (available = true, reencrypt = false): Cipher => ({
    available: async () => available,
    encrypt: async (plain) => Buffer.from([...Buffer.from(plain)].reverse().map((b) => b ^ 0x5a)),
    decrypt: async (data) => ({ result: Buffer.from([...data].map((b) => b ^ 0x5a).reverse()).toString(), reencrypt }),
  });

  it('are plausible only as one printable token of a sane length', () => {
    expect(isPlausibleKey('youtubeApiKey', 'AIzaSyA-example_key_123')).toBe(true);
    expect(isPlausibleKey('kickClientSecret', 'short')).toBe(false);
    expect(isPlausibleKey('kickClientSecret', 'has a space in it')).toBe(false);
    expect(isPlausibleKey('kickClientSecret', 'x'.repeat(129))).toBe(false);
  });

  it('are saved encrypted, read back, and only reported by name', async () => {
    const file = tempFile();
    const store = new KeyStore(file, cipher());
    expect(await store.set('kickClientId', ' 01ABCDEFGHJK ')).toBe(true);
    expect(await store.set('youtubeApiKey', 'AIzaSyA-example_key_123')).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('01ABCDEFGHJK');
    const reopened = new KeyStore(file, cipher());
    expect(reopened.savedFields()).toEqual(['kickClientId', 'youtubeApiKey']);
    expect(await reopened.get('kickClientId')).toBe('01ABCDEFGHJK');
  });

  it('are never stored when encryption isn’t available, or when not plausible', async () => {
    const file = tempFile();
    expect(await new KeyStore(file, cipher(false)).set('kickClientId', '01ABCDEFGHJK')).toBe(false);
    expect(await new KeyStore(file, cipher()).set('nope', '01ABCDEFGHJK')).toBe(false);
    expect(await new KeyStore(file, cipher()).set('kickClientId', 'bad key')).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('are removed per service, sign-in included', async () => {
    const file = tempFile();
    const store = new KeyStore(file, cipher());
    await store.set('kickClientId', '01ABCDEFGHJK');
    await store.set('kickClientSecret', 'secret-value-1');
    await store.set('youtubeApiKey', 'AIzaSyA-example_key_123');
    await store.setTokens('kick', { access: 'a', refresh: 'r', expires: 1, account: 'me' });
    expect(store.signedIn()).toEqual(['kick']);
    expect(store.remove('kick')).toBe(true);
    const reopened = new KeyStore(file, cipher());
    expect(reopened.savedFields()).toEqual(['youtubeApiKey']);
    expect(reopened.signedIn()).toEqual([]);
    expect(store.remove('twitch')).toBe(false);
  });

  it('keep sign-in tokens encrypted, separate from the keys, until signed out', async () => {
    const file = tempFile();
    const store = new KeyStore(file, cipher());
    const tokens = { access: 'access-123', refresh: 'refresh-456', expires: 99, account: 'Streamer' };
    expect(await store.setTokens('youtube', tokens)).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('refresh-456');
    const reopened = new KeyStore(file, cipher());
    expect(reopened.savedFields()).toEqual([]);
    expect(reopened.signedIn()).toEqual(['youtube']);
    expect(await reopened.getTokens('youtube')).toEqual(tokens);
    expect(reopened.removeTokens('youtube')).toBe(true);
    expect(new KeyStore(file, cipher()).signedIn()).toEqual([]);
  });

  it('change nothing in memory when the file can’t be written', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dggr-keys-'));
    dirs.push(dir);
    // A folder where the file should be: writing fails.
    const file = path.join(dir, 'external-keys.json');
    fs.mkdirSync(file);
    const store = new KeyStore(file, cipher());
    expect(await store.set('kickClientId', '01ABCDEFGHJK')).toBe(false);
    expect(store.savedFields()).toEqual([]);
  });

  it('save a value again when the system asks for re-encryption', async () => {
    const file = tempFile();
    await new KeyStore(file, cipher()).set('kickClientId', '01ABCDEFGHJK');
    let encrypts = 0;
    const counting = cipher(true, true);
    const encrypt = counting.encrypt;
    counting.encrypt = async (plain) => {
      encrypts++;
      return encrypt(plain);
    };
    const store = new KeyStore(file, counting);
    expect(await store.get('kickClientId')).toBe('01ABCDEFGHJK');
    await new Promise((r) => setTimeout(r, 10));
    expect(encrypts).toBe(1);
    expect(await new KeyStore(file, cipher()).get('kickClientId')).toBe('01ABCDEFGHJK');
  });

  function holdNextEncryption() {
    const fake = cipher(true, true);
    const encrypt = fake.encrypt;
    let release!: () => void;
    let started!: () => void;
    const pending = new Promise<void>((resolve) => (started = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    fake.encrypt = async (plain) => {
      fake.encrypt = encrypt;
      started();
      await gate;
      return encrypt(plain);
    };
    return { fake, pending, release };
  }

  it('keeps the newest edit when two saves finish in reverse order', async () => {
    const file = tempFile();
    const { fake, pending, release } = holdNextEncryption();
    const store = new KeyStore(file, fake);
    const older = store.set('kickClientId', 'earlier-edit');
    await pending;
    expect(await store.set('kickClientId', 'latest-edit')).toBe(true);
    release();
    expect(await older).toBe(false);
    expect(await new KeyStore(file, cipher()).get('kickClientId')).toBe('latest-edit');
  });

  it('removes a service even while its first key is being encrypted', async () => {
    const file = tempFile();
    const { fake, pending, release } = holdNextEncryption();
    const store = new KeyStore(file, fake);
    const first = store.set('kickClientSecret', 'example-secret');
    await pending;
    expect(await store.set('youtubeApiKey', 'unrelated-key')).toBe(true);
    expect(store.remove('kick')).toBe(true);
    release();
    expect(await first).toBe(false);
    expect(new KeyStore(file, cipher()).savedFields()).toEqual(['youtubeApiKey']);
  });

  it('does not re-create a removed key when background re-encryption finishes', async () => {
    const file = tempFile();
    await new KeyStore(file, cipher()).set('kickClientId', 'example-key');
    const { fake, pending, release } = holdNextEncryption();
    const store = new KeyStore(file, fake);
    await store.get('kickClientId');
    await pending;
    expect(store.remove('kick')).toBe(true);
    release();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(new KeyStore(file, cipher()).savedFields()).toEqual([]);
  });

  it('keeps renewed tokens when background re-encryption of the old tokens finishes later', async () => {
    const file = tempFile();
    const old = { access: 'first', refresh: 'first-refresh', expires: 10, account: 'example' };
    await new KeyStore(file, cipher()).setTokens('kick', old);
    const { fake, pending, release } = holdNextEncryption();
    const store = new KeyStore(file, fake);
    const revision = store.tokenRevision('kick');
    await store.getTokens('kick');
    await pending;
    const renewed = { ...old, access: 'renewed', refresh: 'rotated', expires: 20 };
    expect(await store.refreshTokens('kick', renewed, revision)).toBe(true);
    release();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(await new KeyStore(file, cipher()).getTokens('kick')).toEqual(renewed);
  });

  it('clears only the rejected grant and protects a replacement while its encryption is in flight', async () => {
    const file = tempFile();
    const previous = new KeyStore(file, cipher());
    const old = { access: 'old', refresh: 'refresh', expires: 1, account: 'old name' };
    expect(await previous.set('kickClientId', 'example-key')).toBe(true);
    expect(await previous.setTokens('kick', old)).toBe(true);
    const { fake, pending, release } = holdNextEncryption();
    const store = new KeyStore(file, fake);
    const rejectedRevision = store.tokenRevision('kick');
    const replacement = { ...old, access: 'replacement', account: 'new name' };
    const saving = store.setTokens('kick', replacement);
    await pending;
    // A new read started during encryption must not mistake the old stored blob for the replacement.
    expect(await store.getTokens('kick')).toBeNull();
    expect(store.removeTokens('kick', rejectedRevision)).toBe(false);
    release();
    expect(await saving).toBe(true);
    expect(store.removeTokens('kick', rejectedRevision)).toBe(false);
    expect(await new KeyStore(file, cipher()).getTokens('kick')).toEqual(replacement);
    expect(store.removeTokens('kick', store.tokenRevision('kick'))).toBe(true);
    const reopened = new KeyStore(file, cipher());
    expect(reopened.signedIn()).toEqual([]);
    expect(reopened.savedFields()).toEqual(['kickClientId']);
  });

  it('discards refreshes from a session that was signed out or replaced', async () => {
    const file = tempFile();
    const tokens = { access: 'first', refresh: 'first-refresh', expires: 10, account: 'example' };
    await new KeyStore(file, cipher()).setTokens('kick', tokens);
    const { fake, pending, release } = holdNextEncryption();
    const store = new KeyStore(file, fake);
    const revision = store.tokenRevision('kick');
    const refresh = { ...tokens, access: 'renewed' };
    const saving = store.refreshTokens('kick', refresh, revision);
    await pending;
    expect(store.removeTokens('kick')).toBe(true);
    release();
    expect(await saving).toBe(false);
    expect(new KeyStore(file, cipher()).signedIn()).toEqual([]);
    const replacement = { ...tokens, account: 'other' };
    expect(await store.setTokens('kick', replacement)).toBe(true);
    expect(await store.refreshTokens('kick', refresh, revision)).toBe(false);
    expect(await new KeyStore(file, cipher()).getTokens('kick')).toEqual(replacement);
  });

  it('ignore unknown or malformed entries in the file', () => {
    expect(parseKeyFile('{"kickClientId":"QUJD","other":"QUJD","youtubeApiKey":"not base64!"}')).toEqual({
      kickClientId: 'QUJD',
    });
    expect(parseKeyFile('not json')).toEqual({});
  });
});
