// Adapted in part (hash-link test vectors) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

import { describe, expect, it } from 'vitest';
import {
  getSlashCommand,
  parseFlags,
  removeSlashCommand,
  commandAutocomplete,
  userHelp,
} from '../src/renderer/core/commands';
import { parseDggEmotes } from '../src/renderer/core/emotes/dgg-provider';
import { EmoteRegistry, type Emote } from '../src/renderer/core/emotes/registry';
import { FlairRegistry, parseFlairs } from '../src/renderer/core/flairs';
import { parsePollFlags, parseQuestionAndTime } from '../src/renderer/core/poll-parse';
import { buildFrame, parseFrame } from '../src/renderer/core/protocol';
import { mergeSettings, resolveSettings, SETTINGS_DEFAULTS, type SettingsMap } from '../src/renderer/core/settings';
import {
  convertToHashLink,
  INVALID_LINK_ERROR,
  MISSING_VIDEO_ID_ERROR,
  RUMBLE_EMBED_ERROR,
} from '../src/renderer/core/text/hashlink';
import { isValidTimestampFormat, parseTimeInterval } from '../src/renderer/core/time';
import { ChatUser } from '../src/renderer/core/user';

describe('protocol', () => {
  it('parses EVENT {json}', () => {
    expect(parseFrame('MSG {"nick":"a","data":"hi"}')).toEqual({ event: 'MSG', data: { nick: 'a', data: 'hi' } });
  });
  it('keeps non-JSON payloads as text and upper-cases the event', () => {
    expect(parseFrame('ping 12345x')).toEqual({ event: 'PING', data: '12345x' });
    expect(parseFrame('ME null')).toEqual({ event: 'ME', data: null });
  });
  it('builds frames', () => {
    expect(buildFrame('MSG', { data: 'x' })).toBe('MSG {"data":"x"}');
    expect(buildFrame('PONG', '123')).toBe('PONG 123');
  });
});

describe('hash links (official test vectors)', () => {
  const ok: [string, string][] = [
    ['twitch.tv/xqc', '#twitch/xqc'],
    ['www.twitch.tv/videos/174256129?filter=archives&sort=views', '#twitch-vod/174256129'],
    [
      'https://www.twitch.tv/trainwreckstv/clip/ObeseFrigidBibimbapTBTacoLeft?filter=clips&range=all&sort=time',
      '#twitch-clip/ObeseFrigidBibimbapTBTacoLeft',
    ],
    [
      'https://clips.twitch.tv/SingleHilariousRamenPunchTrees-NR0pJT1Lec5Q9E8p',
      '#twitch-clip/SingleHilariousRamenPunchTrees-NR0pJT1Lec5Q9E8p',
    ],
    ['https://www.youtube.com/watch?v=tZ_gn0E87Qo', '#youtube/tZ_gn0E87Qo'],
    ['https://youtu.be/dPmLveKE_wY', '#youtube/dPmLveKE_wY'],
    ['https://www.youtube.com/watch?v=tZ_gn0E87Qo&t=5', '#youtube/tZ_gn0E87Qo?t=5'],
    ['https://youtu.be/dPmLveKE_wY?t=5', '#youtube/dPmLveKE_wY?t=5'],
    ['https://www.youtube.com/live/jfKfPfyJRdk?feature=share', '#youtube/jfKfPfyJRdk'],
    ['https://www.youtube.com/live/EHs-_2ddcUQ?feature=share', '#youtube/EHs-_2ddcUQ'],
    ['https://www.youtube.com/live/XstSLjhzKX8?t=11447', '#youtube/XstSLjhzKX8?t=11447'],
    ['https://youtube.com/shorts/Bg1JpTqc0iA?si=7pzY1RnY2fEe9A8_', '#youtube/Bg1JpTqc0iA'],
    ['https://www.youtube.com/shorts/Bg1JpTqc0iA?t=4&feature=share', '#youtube/Bg1JpTqc0iA?t=4'],
    ['https://www.youtube.com/embed/Akala8bkIu8', '#youtube/Akala8bkIu8'],
    ['https://www.youtube.com/embed/Akala8bkIu8?t=5', '#youtube/Akala8bkIu8?t=5'],
    ['https://rumble.com/embed/v26pcdc/?pub=4', '#rumble/v26pcdc'],
    ['https://angelthump.com/harkonnen1', '#angelthump/harkonnen1'],
    ['https://kick.com/destiny', '#kick/destiny'],
    [
      'https://kick.com/destiny/videos/e0829d59-8b57-4266-8f29-003543e339f3',
      '#kick-vod/destiny/e0829d59-8b57-4266-8f29-003543e339f3',
    ],
  ];
  it.each(ok)('%s', (url, expected) => expect(convertToHashLink(url)).toBe(expected));
  it.each([
    ['witch.tv/xqc', INVALID_LINK_ERROR],
    ['https://rumble.com/v29b9py-mirror-2023-02-13.html', RUMBLE_EMBED_ERROR],
    ['https://www.youtube.com/tZ_gn0E87Qo', MISSING_VIDEO_ID_ERROR],
    ['https://kick.com/destiny?clip=clip_01H96SPCHRV0E2X8Y670CGXTS4', INVALID_LINK_ERROR],
  ])('rejects %s', (url, error) => expect(() => convertToHashLink(url)).toThrow(error));
});

describe('poll parsing', () => {
  it('parses question, options and time', () => {
    expect(parseQuestionAndTime('Best emote? PEPE or AYAYA or nathanW 2m')).toEqual({
      question: 'Best emote?',
      options: ['PEPE', 'AYAYA', 'nathanW'],
      time: 120000,
    });
  });
  it('defaults to yes/no and 30s, clamps time', () => {
    expect(parseQuestionAndTime('Is it good?')).toEqual({
      question: 'Is it good?',
      options: ['Yes', 'No'],
      time: 30000,
    });
    expect(parseQuestionAndTime('Ok? a or b 1s').time).toBe(5000);
    expect(parseQuestionAndTime('Ok? a or b 99m').time).toBe(600000);
  });
  it('requires a question mark and 2 options for open questions', () => {
    expect(() => parseQuestionAndTime('no question')).toThrow();
    expect(() => parseQuestionAndTime('What is it? just one')).toThrow();
  });
  it('reads leading flags', () => {
    expect(parsePollFlags(['--hidden', '--WEIGHTED', 'Q?', 'a'])).toEqual({
      hidden: true,
      weighted: true,
      parts: ['Q?', 'a'],
    });
  });
});

describe('commands', () => {
  it('detects slash commands', () => {
    expect(getSlashCommand('/w Destiny hi')).toBe('W');
    expect(getSlashCommand('/me waves')).toBe('ME');
    expect(getSlashCommand('hello /w')).toBeUndefined();
    expect(removeSlashCommand('/me   PEPE')).toBe('PEPE');
    expect(removeSlashCommand('PEPE')).toBe('PEPE');
  });
  it('hides admin commands from regular users', () => {
    expect(commandAutocomplete(false)).toContain('/msg');
    expect(commandAutocomplete(false)).not.toContain('/ban');
    expect(commandAutocomplete(true)).toContain('/ban');
    expect(userHelp()).toContain('/stalk, /s');
  });
  it('parses /host flags like yargs', () => {
    const a = parseFlags('--display-name "Some Name" --title=Hello https://x.com/y');
    expect(a._).toEqual(['https://x.com/y']);
    expect(a.displayName).toBe('Some Name');
    expect(a.title).toBe('Hello');
  });
  it('keeps inline quoted /host flags together', () => {
    const args = parseFlags(`--display-name='Some Name' --title="Live right now" https://x.com/y`);
    expect(args._).toEqual(['https://x.com/y']);
    expect(args.displayName).toBe('Some Name');
    expect(args.title).toBe('Live right now');
  });
  it('treats quoted /host values that start with dashes as text', () => {
    const args = parseFlags('--title "-- Live now" https://x.com/y');
    expect(args._).toEqual(['https://x.com/y']);
    expect(args.title).toBe('-- Live now');
  });
});

describe('time', () => {
  it('turns durations into nanoseconds', () => {
    expect(parseTimeInterval('10m')).toBe(600e9);
    expect(parseTimeInterval('1h')).toBe(3600e9);
    expect(parseTimeInterval('2d')).toBe(172800e9);
    expect(parseTimeInterval('30')).toBe(30e9);
    expect(parseTimeInterval('5seconds')).toBe(5e9);
    expect(Number.isNaN(parseTimeInterval('perm'))).toBe(true);
  });
  it('validates timestamp formats like the official client', () => {
    expect(isValidTimestampFormat('HH:mm')).toBe(true);
    expect(isValidTimestampFormat('HH:mm:ss')).toBe(true);
    expect(isValidTimestampFormat('DD/MM HH:mm')).toBe(true);
    // `{` is outside the official pattern's `,`-`\` range; `<` is inside it
    // (harmless here: times are rendered as text, never as HTML).
    expect(isValidTimestampFormat('{HH}')).toBe(false);
    expect(isValidTimestampFormat('HH~mm')).toBe(false);
  });
});

describe('settings sync (official rules)', () => {
  const map = (o: Record<string, unknown>) => new Map(Object.entries(o)) as SettingsMap;
  it('unions customized lists from both sides', () => {
    const merged = mergeSettings(map({ ignorenicks: ['a'] }), map({ ignorenicks: ['b'] }));
    expect(merged.get('ignorenicks')).toEqual(['a', 'b']);
  });
  it('prefers the profile copy when it is customized', () => {
    const merged = mergeSettings(map({ showtime: true }), map({ showtime: false, maxlines: 500 }));
    expect(merged.get('showtime')).toBe(true);
    expect(merged.get('maxlines')).toBe(500);
  });
  it('uses the profile copy as-is once synced for this user', () => {
    const r = resolveSettings(map({ showtime: true }), map({ showtime: false }), {
      userId: 7,
      syncedFor: 7,
      pending: false,
    });
    expect(r.upload).toBe(false);
    expect(r.settings.get('showtime')).toBe(true);
  });
  it('uploads pending local changes', () => {
    const r = resolveSettings(map({ showtime: true }), map({ showtime: false }), {
      userId: 7,
      syncedFor: 7,
      pending: true,
    });
    expect(r.upload).toBe(true);
    expect(r.settings.get('showtime')).toBe(false);
  });
  it("ignores another account's local copy", () => {
    const r = resolveSettings(map({}), map({ showtime: true }), { userId: 7, syncedFor: 8, pending: false });
    expect(r.upload).toBe(false);
    expect(r.settings.get('showtime')).toBe(SETTINGS_DEFAULTS.get('showtime'));
  });
});

describe('emotes', () => {
  const sample = [
    { prefix: 'PEPE', creator: 'x', minimumSubTier: 0, image: [{ url: 'https://cdn/1.png', width: 28, height: 28 }] },
    { prefix: 'SUBONLY', minimumSubTier: 2, image: [] },
    { prefix: 'PATRON', minimumSubTier: 0, patreonOnly: true },
    { nope: true },
  ];
  const reg = new EmoteRegistry();
  reg.setProviderEmotes('dgg', parseDggEmotes(sample));
  reg.addProvider({ id: 'dgg', load: async () => parseDggEmotes(sample), stylesheets: () => [] });
  reg.setProviderEmotes('dgg', parseDggEmotes(sample));

  it('parses emotes.json', () => {
    expect(reg.prefixes).toEqual(['PEPE', 'SUBONLY', 'PATRON']);
    expect(reg.get('PEPE')?.image?.width).toBe(28);
    expect(reg.tiers).toEqual([0, 2]);
  });
  it('applies tier and Patreon rules', () => {
    const guest = new ChatUser('guest');
    const t2 = new ChatUser({ nick: 'sub', subscription: { tier: 2 } });
    const patron = new ChatUser({ nick: 'p', patreonMember: true });
    const mod = new ChatUser({ nick: 'm', roles: ['MODERATOR'] });
    expect([...reg.usableBy(guest)]).toEqual(['PEPE']);
    expect([...reg.usableBy(t2)]).toEqual(['PEPE', 'SUBONLY']);
    expect([...reg.usableBy(patron)]).toEqual(['PEPE', 'PATRON']);
    expect([...reg.usableBy(mod)]).toEqual(['PEPE', 'SUBONLY', 'PATRON']);
    expect([...reg.usableBy(null)]).toEqual(['PEPE', 'SUBONLY', 'PATRON']);
  });
  it('lets later providers override and hide emotes', () => {
    const r = new EmoteRegistry();
    const custom: Emote = { ...parseDggEmotes(sample)[0]!, provider: 'custom', render: 'image' };
    r.addProvider({ id: 'dgg', load: async () => [], stylesheets: () => [] });
    r.addProvider({ id: 'custom', load: async () => [], stylesheets: () => [] });
    r.setProviderEmotes('dgg', parseDggEmotes(sample));
    r.setProviderEmotes('custom', [custom]);
    expect(r.get('PEPE')?.provider).toBe('custom');
    r.setDisabled(['SUBONLY']);
    expect(r.has('SUBONLY')).toBe(false);
  });
});

describe('flairs', () => {
  it('picks the colour flair with the lowest priority', () => {
    const reg = new FlairRegistry();
    reg.set(
      parseFlairs([
        { name: 'flair13', label: 'T1', priority: 5, color: '#111' },
        { name: 'moderator', label: 'Mod', priority: 1, color: '#db4c1c' },
        { name: 'flair4', label: 'Trusted', priority: 2, color: '' },
      ]),
    );
    const u = new ChatUser({ nick: 'x', features: ['flair13', 'flair4', 'moderator'] });
    expect(reg.colorFlair(u)?.name).toBe('moderator');
    expect(reg.forUser(u).map((f) => f.name)).toEqual(['flair13', 'flair4', 'moderator']);
  });
});
