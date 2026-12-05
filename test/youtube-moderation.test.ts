import { describe, expect, it } from 'vitest';
import type { KickRequest } from '../src/main/kick-chat';
import { authorsOf, type ApiResponse } from '../src/main/youtube-chat';
import { youtubeModerate, type BanIds } from '../src/main/youtube-moderation';
import { isYouTubeModerationCommand, parseYouTubeModeration, youtubeNameKey } from '../src/shared/moderation';

const CHANNEL = 'UC' + 'a'.repeat(22);

describe('YouTube moderation commands', () => {
  it('reads names with spaces, and the timeout length as the last word', () => {
    expect(parseYouTubeModeration('/ban Some Viewer')).toEqual({ action: 'ban', user: 'Some Viewer' });
    expect(parseYouTubeModeration('/timeout @Some Viewer 300')).toEqual({
      action: 'timeout',
      user: '@Some Viewer',
      seconds: 300,
    });
    expect(parseYouTubeModeration('/UNBAN viewer')).toEqual({ action: 'unban', user: 'viewer' });
    expect(parseYouTubeModeration('/mute viewer')).toBeNull();
    expect(isYouTubeModerationCommand('TIMEOUT')).toBe(true);
    expect(isYouTubeModerationCommand('UNTIMEOUT')).toBe(false);
  });

  it('refuses what YouTube would refuse', () => {
    expect(parseYouTubeModeration('/ban')).toMatchObject({ error: expect.stringContaining('/ban <user>') });
    expect(parseYouTubeModeration('/timeout viewer')).toMatchObject({ error: expect.stringContaining('86400') });
    expect(parseYouTubeModeration('/timeout viewer 0')).toMatchObject({ error: expect.any(String) });
    expect(parseYouTubeModeration('/timeout viewer 86401')).toMatchObject({ error: expect.any(String) });
    expect(parseYouTubeModeration('/timeout 60')).toMatchObject({ error: expect.stringContaining('Usage') });
  });

  it('matches names without @, case or extra spaces', () => {
    expect(youtubeNameKey('@Some  Viewer ')).toBe(youtubeNameKey('some viewer'));
  });

  it('learns who wrote from a messages page, with valid channel ids only', () => {
    const body = {
      items: [
        { authorDetails: { displayName: '@viewer', channelId: CHANNEL } },
        { authorDetails: { displayName: 'odd', channelId: 'not-a-channel' } },
        { authorDetails: {} },
      ],
    };
    expect(authorsOf(body)).toEqual([{ name: '@viewer', channelId: CHANNEL }]);
    expect(authorsOf(null)).toEqual([]);
  });
});

function fake(answer: (req: KickRequest) => ApiResponse) {
  const requests: KickRequest[] = [];
  return {
    requests,
    request: async (req: KickRequest) => {
      requests.push(req);
      return answer(req);
    },
  };
}

describe('YouTube moderation API', () => {
  it('times out with a temporary ban of that many seconds', async () => {
    const f = fake(() => ({ status: 200, body: { id: 'ban-1' } }));
    const bans: BanIds = new Map();
    const result = await youtubeModerate(
      f.request,
      'g-token',
      'chat-9',
      CHANNEL,
      { action: 'timeout', user: 'viewer', seconds: 60 },
      bans,
    );
    expect(result).toEqual({ ok: true, info: 'Timed out viewer on YouTube for 60 seconds.' });
    expect(f.requests[0]).toEqual({
      method: 'POST',
      url: 'https://www.googleapis.com/youtube/v3/liveChat/bans?part=snippet',
      token: 'g-token',
      json: {
        snippet: {
          liveChatId: 'chat-9',
          type: 'temporary',
          bannedUserDetails: { channelId: CHANNEL },
          banDurationSeconds: '60',
        },
      },
    });
    expect(bans.size).toBe(0); // a timeout can't be lifted, so its id isn't kept
  });

  it('bans permanently, keeps the ban id, and lifts it with that id', async () => {
    const f = fake((req) =>
      req.method === 'POST' ? { status: 200, body: { id: 'ban-7' } } : { status: 204, body: null },
    );
    const bans: BanIds = new Map();
    expect(await youtubeModerate(f.request, 't', 'chat-9', CHANNEL, { action: 'ban', user: 'viewer' }, bans)).toEqual({
      ok: true,
      info: 'Banned viewer on YouTube.',
    });
    expect(f.requests[0]?.json).toMatchObject({ snippet: { type: 'permanent' } });
    expect(f.requests[0]?.json).not.toHaveProperty('snippet.banDurationSeconds');
    expect(await youtubeModerate(f.request, 't', 'chat-9', CHANNEL, { action: 'unban', user: 'viewer' }, bans)).toEqual(
      {
        ok: true,
        info: 'Lifted viewer’s ban on YouTube.',
      },
    );
    expect(f.requests[1]).toEqual({
      method: 'DELETE',
      url: 'https://www.googleapis.com/youtube/v3/liveChat/bans?id=ban-7',
      token: 't',
    });
    expect(bans.size).toBe(0);
  });

  it('can’t lift a ban it didn’t make, without asking YouTube', async () => {
    const f = fake(() => ({ status: 204, body: null }));
    const result = await youtubeModerate(f.request, 't', 'c', CHANNEL, { action: 'unban', user: 'viewer' }, new Map());
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('on YouTube') });
    expect(f.requests).toEqual([]);
  });

  it('explains refusals', async () => {
    const refuse = (status: number, reason: string, message = '') =>
      youtubeModerate(
        fake(() => ({ status, body: { error: { message, errors: [{ reason }] } } })).request,
        't',
        'c',
        CHANNEL,
        { action: 'ban', user: 'viewer' },
        new Map(),
      );
    expect(await refuse(403, 'liveChatBanInsertionNotAllowed')).toMatchObject({
      error: expect.stringContaining('owner or a moderator'),
    });
    expect(await refuse(403, 'quotaExceeded')).toMatchObject({ error: expect.stringContaining('quota') });
    expect(await refuse(403, 'insufficientPermissions', 'Not allowed')).toMatchObject({
      error: expect.stringContaining('Not allowed'),
    });
    expect(await refuse(401, '')).toMatchObject({ error: expect.stringContaining('Sign in to YouTube again') });
  });
});
