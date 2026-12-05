import { describe, expect, it } from 'vitest';
import {
  apiError,
  parseMessages,
  parseVideo,
  toChatMessage,
  YouTubeChatReader,
  type ApiResponse,
} from '../src/main/youtube-chat';
import { parseExternalChats, youtubeHoursPerDay } from '../src/shared/external-chats';
import type { ExternalChatMessage, ExternalStatus } from '../src/shared/external-chats';

const KEY = 'AIzaSy-fake-key-for-tests';
const CHANNEL_ID = `UC${'a'.repeat(22)}`;

function text(id: string, body: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    snippet: {
      type: 'textMessageEvent',
      publishedAt: '2026-12-04T20:00:00.000Z',
      hasDisplayContent: true,
      displayMessage: body,
      textMessageDetails: { messageText: body },
    },
    authorDetails: { displayName: `user-${id}`, ...extra },
  };
}

const live = {
  items: [{ id: 'vid', snippet: { title: 'Live now' }, liveStreamingDetails: { activeLiveChatId: 'chat1' } }],
};
const page = (items: unknown[], next = 'p2', wait = 2000) => ({
  items,
  nextPageToken: next,
  pollingIntervalMillis: wait,
});
const err = (status: number, reason: string): ApiResponse => ({
  status,
  body: { error: { code: status, message: reason, errors: [{ reason }] } },
});

/** A reader with scripted responses and timers that run when the test says so. */
function harness(responses: ApiResponse[]) {
  const urls: string[] = [];
  const keys: string[] = [];
  const messages: ExternalChatMessage[] = [];
  const statuses: ExternalStatus[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const reader = new YouTubeChatReader({
    get: async (url, key) => {
      urls.push(url);
      keys.push(key);
      return responses.shift() ?? { status: 0, body: null };
    },
    onMessages: (m) => messages.push(...m),
    onStatus: (s) => statuses.push(s),
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimer: () => {},
  });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const tick = async () => {
    const t = timers.shift();
    t?.fn();
    await flush();
    return t?.ms;
  };
  return { reader, urls, keys, messages, statuses, timers, flush, tick };
}

describe('YouTube chat reader', () => {
  it('finds the chat, shows the last 20 lines of the backlog, then polls with the next page token', async () => {
    const backlog = Array.from({ length: 30 }, (_, i) => text(`m${i}`, `line ${i}`));
    const h = harness([
      { status: 200, body: live },
      { status: 200, body: page(backlog, 'p2', 1500) },
      { status: 200, body: page([text('new', 'fresh')], 'p3', 1500) },
    ]);
    h.reader.start({ videoId: 'dQw4w9WgXcQ', apiKey: KEY, minIntervalMs: 10_000 });
    await h.flush();
    await h.flush();
    expect(h.urls[0]).toContain('/videos?part=liveStreamingDetails,snippet&id=dQw4w9WgXcQ');
    expect(h.urls[1]).toContain('liveChatId=chat1');
    expect(h.urls.every((u) => !u.includes(KEY))).toBe(true);
    expect(h.keys.every((k) => k === KEY)).toBe(true);
    expect(h.messages.map((m) => m.text)).toEqual(Array.from({ length: 20 }, (_, i) => `line ${i + 10}`));
    expect(h.statuses.at(-1)).toEqual({ source: 'youtube', state: 'live', detail: 'Reading the chat of “Live now”.' });
    // The user's minimum interval wins over YouTube's shorter one.
    expect(await h.tick()).toBe(10_000);
    expect(h.urls[2]).toContain('pageToken=p2');
    expect(h.messages.at(-1)?.text).toBe('fresh');
  });

  it('waits a minute and checks again when the stream isn’t live', async () => {
    const h = harness([{ status: 200, body: { items: [{ id: 'vid', liveStreamingDetails: {} }] } }]);
    h.reader.start({ videoId: 'dQw4w9WgXcQ', apiKey: KEY, minIntervalMs: 10_000 });
    await h.flush();
    expect(h.statuses.at(-1)?.state).toBe('waiting');
    expect(h.timers[0]?.ms).toBe(60_000);
  });

  it('stops and asks the user when Google rejects the key', async () => {
    const h = harness([err(400, 'keyInvalid')]);
    h.reader.start({ videoId: 'dQw4w9WgXcQ', apiKey: KEY, minIntervalMs: 10_000 });
    await h.flush();
    expect(h.statuses.at(-1)).toMatchObject({ state: 'error', detail: expect.stringContaining('API key') });
    expect(h.timers).toEqual([]);
    expect(h.reader.running).toBe(false);
  });

  it('says when the API isn’t turned on in the project', async () => {
    const h = harness([err(403, 'accessNotConfigured')]);
    h.reader.start({ videoId: 'dQw4w9WgXcQ', apiKey: KEY, minIntervalMs: 10_000 });
    await h.flush();
    expect(h.statuses.at(-1)?.detail).toContain('isn’t turned on');
  });

  it('waits 30 minutes when the daily quota is used up', async () => {
    const h = harness([{ status: 200, body: live }, err(403, 'quotaExceeded')]);
    h.reader.start({ videoId: 'dQw4w9WgXcQ', apiKey: KEY, minIntervalMs: 10_000 });
    await h.flush();
    await h.flush();
    expect(h.statuses.at(-1)).toMatchObject({ state: 'error', detail: expect.stringContaining('quota') });
    expect(h.timers[0]?.ms).toBe(30 * 60_000);
  });

  it.each(['liveChatEnded', 'liveChatNotFound', 'liveChatDisabled'])(
    'clears the destination and authors after %s before looking for the stream again',
    async (reason) => {
      const h = harness([
        { status: 200, body: live },
        { status: 200, body: page([text('a', 'hello', { channelId: CHANNEL_ID })]) },
        err(403, reason),
        { status: 200, body: live },
      ]);
      h.reader.start({ videoId: 'dQw4w9WgXcQ', apiKey: KEY, minIntervalMs: 10_000 });
      await h.flush();
      expect(h.reader.liveChatId).toBe('chat1');
      expect(h.reader.channelIdOf('user-a')).toBe(CHANNEL_ID);

      expect(await h.tick()).toBe(10_000);
      expect(h.reader.liveChatId).toBeNull();
      expect(h.reader.channelIdOf('user-a')).toBeNull();
      expect(h.statuses.at(-1)?.state).toBe('waiting');
      expect(await h.tick()).toBe(60_000);
      expect(h.urls[3]).toContain('/videos?');
    },
  );

  it('delivers the final lines of an offline chat and clears the destination and authors', async () => {
    const h = harness([
      { status: 200, body: live },
      {
        status: 200,
        body: { ...page([text('a', 'last line', { channelId: CHANNEL_ID })]), offlineAt: '2026-12-05T21:00:00Z' },
      },
    ]);
    h.reader.start({ videoId: 'dQw4w9WgXcQ', apiKey: KEY, minIntervalMs: 10_000 });
    await h.flush();

    expect(h.messages.map((m) => m.text)).toEqual(['last line']);
    expect(h.statuses.at(-1)?.state).toBe('waiting');
    expect(h.reader.liveChatId).toBeNull();
    expect(h.reader.channelIdOf('user-a')).toBeNull();
  });

  it('forgets authors when the reader stops and switches to another stream', async () => {
    const anotherStream = {
      items: [{ id: 'vid2', liveStreamingDetails: { activeLiveChatId: 'chat2' } }],
    };
    const h = harness([
      { status: 200, body: live },
      { status: 200, body: page([text('a', 'hello', { channelId: CHANNEL_ID })]) },
      { status: 200, body: anotherStream },
      { status: 200, body: page([]) },
    ]);
    const start = { videoId: 'streamId001', apiKey: KEY, minIntervalMs: 10_000 };
    h.reader.start(start);
    await h.flush();
    expect(h.reader.channelIdOf('user-a')).toBe(CHANNEL_ID);

    h.reader.start({ ...start, videoId: 'streamId002' });
    expect(h.reader.liveChatId).toBeNull();
    expect(h.reader.channelIdOf('user-a')).toBeNull();
    await h.flush();
    expect(h.reader.liveChatId).toBe('chat2');
    expect(h.reader.channelIdOf('user-a')).toBeNull();
  });

  it('keeps the active chat and authors while retrying a network failure', async () => {
    const h = harness([
      { status: 200, body: live },
      { status: 200, body: page([text('a', 'hello', { channelId: CHANNEL_ID })]) },
      { status: 0, body: null },
      { status: 200, body: page([]) },
    ]);
    h.reader.start({ videoId: 'dQw4w9WgXcQ', apiKey: KEY, minIntervalMs: 10_000 });
    await h.flush();

    expect(await h.tick()).toBe(10_000);
    expect(h.reader.liveChatId).toBe('chat1');
    expect(h.reader.channelIdOf('user-a')).toBe(CHANNEL_ID);
    expect(await h.tick()).toBe(5_000);
    expect(h.urls[3]).toContain('pageToken=p2');
  });

  it('backs off on network failures', async () => {
    const h = harness([
      { status: 0, body: null },
      { status: 0, body: null },
    ]);
    h.reader.start({ videoId: 'dQw4w9WgXcQ', apiKey: KEY, minIntervalMs: 10_000 });
    await h.flush();
    expect(h.timers[0]?.ms).toBe(5_000);
    await h.tick();
    expect(h.timers[0]?.ms).toBe(10_000);
  });

  it('ignores answers that arrive after it was stopped', async () => {
    const h = harness([
      { status: 200, body: live },
      { status: 200, body: page([text('late', 'late')]) },
    ]);
    h.reader.start({ videoId: 'dQw4w9WgXcQ', apiKey: KEY, minIntervalMs: 10_000 });
    h.reader.stop();
    await h.flush();
    await h.flush();
    expect(h.messages).toEqual([]);
    expect(h.timers).toEqual([]);
  });
});

describe('YouTube responses', () => {
  it('map text, Super Chats and roles to chat lines', () => {
    expect(toChatMessage(text('a', 'hello', { isChatModerator: true }))).toMatchObject({
      source: 'youtube',
      id: 'a',
      text: 'hello',
      user: { name: 'user-a', color: '#5e84f1' },
      timestamp: Date.parse('2026-12-04T20:00:00.000Z'),
    });
    expect(
      toChatMessage({
        id: 's',
        snippet: { type: 'superChatEvent', displayMessage: '$5.00 from fan: hi', hasDisplayContent: true },
        authorDetails: { displayName: 'fan', isChatSponsor: true },
      }),
    ).toMatchObject({ text: '$5.00 from fan: hi', user: { color: '#2ba640' } });
  });

  it('skip deletions, bans, polls and events without text', () => {
    for (const type of ['tombstone', 'userBannedEvent', 'pollEvent']) {
      expect(toChatMessage({ id: 'x', snippet: { type }, authorDetails: { displayName: 'a' } })).toBeNull();
    }
    expect(
      toChatMessage({
        id: 'x',
        snippet: { type: 'textMessageEvent', hasDisplayContent: false, displayMessage: 'x' },
        authorDetails: { displayName: 'a' },
      }),
    ).toBeNull();
  });

  it('read the list fields and cap a huge polling interval', () => {
    const p = parseMessages({
      items: [text('a', 'hi')],
      nextPageToken: 'n',
      pollingIntervalMillis: 9e9,
      offlineAt: '',
    });
    expect(p).toMatchObject({ nextPageToken: 'n', waitMs: 300_000, offline: false });
    expect(parseMessages({ offlineAt: '2026-12-04T21:00:00Z' }).offline).toBe(true);
    expect(parseMessages(null)).toEqual({ messages: [], nextPageToken: null, waitMs: 0, offline: false });
  });

  it('read the video’s live chat id', () => {
    expect(parseVideo(live)).toEqual({ ok: true, chatId: 'chat1', title: 'Live now' });
    expect(parseVideo({ items: [] })).toEqual({ ok: false, why: 'not-found' });
  });

  it('read Google’s error reason', () => {
    expect(apiError(err(403, 'quotaExceeded').body).reason).toBe('quotaExceeded');
    expect(apiError({ error: { details: [{ reason: 'API_KEY_INVALID' }] } }).reason).toBe('API_KEY_INVALID');
    expect(apiError('nope')).toEqual({ reason: '', message: '' });
  });
});

describe('YouTube check interval', () => {
  it('defaults to 10 seconds and accepts only the offered values', () => {
    expect(parseExternalChats({}).youtube.pollSeconds).toBe(10);
    expect(parseExternalChats({ youtube: { pollSeconds: 20 } }).youtube.pollSeconds).toBe(20);
    expect(parseExternalChats({ youtube: { pollSeconds: 1 } }).youtube.pollSeconds).toBe(10);
  });

  it('estimates how long the daily quota lasts', () => {
    expect(youtubeHoursPerDay(10)).toBe(5.5);
    expect(youtubeHoursPerDay(30)).toBe(16.6);
  });
});
