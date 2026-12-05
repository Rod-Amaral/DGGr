import { describe, expect, it } from 'vitest';
import type { KickRequest } from '../src/main/kick-chat';
import { kickModerate, kickUserId } from '../src/main/kick-moderation';
import type { ApiResponse } from '../src/main/youtube-chat';
import { isKickModerationCommand, parseKickModeration } from '../src/shared/kick-moderation';

describe('Kick moderation commands', () => {
  it('knows which commands are Kick’s', () => {
    expect(isKickModerationCommand('BAN')).toBe(true);
    expect(isKickModerationCommand('timeout')).toBe(true);
    expect(isKickModerationCommand('UNBAN')).toBe(true);
    expect(isKickModerationCommand('MUTE')).toBe(false);
    expect(parseKickModeration('/mute someone')).toBeNull();
    expect(parseKickModeration('hello')).toBeNull();
  });

  it('reads ban, timeout and unban', () => {
    expect(parseKickModeration('/ban @Some_User spamming links')).toEqual({
      action: 'ban',
      user: 'Some_User',
      reason: 'spamming links',
    });
    expect(parseKickModeration('/ban troll')).toEqual({ action: 'ban', user: 'troll', reason: '' });
    expect(parseKickModeration('/TIMEOUT troll 10 calm down')).toEqual({
      action: 'timeout',
      user: 'troll',
      minutes: 10,
      reason: 'calm down',
    });
    expect(parseKickModeration('/unban troll')).toEqual({ action: 'unban', user: 'troll' });
    expect(parseKickModeration('/untimeout troll')).toEqual({ action: 'unban', user: 'troll' });
  });

  it('refuses what Kick would refuse', () => {
    expect(parseKickModeration('/ban')).toMatchObject({ error: expect.stringContaining('/ban <user>') });
    expect(parseKickModeration('/ban not/a/name')).toMatchObject({ error: expect.any(String) });
    expect(parseKickModeration('/timeout troll')).toMatchObject({ error: expect.stringContaining('1 to 10080') });
    expect(parseKickModeration('/timeout troll 0')).toMatchObject({ error: expect.any(String) });
    expect(parseKickModeration('/timeout troll 10081')).toMatchObject({ error: expect.any(String) });
    expect(parseKickModeration('/timeout troll 1.5')).toMatchObject({ error: expect.any(String) });
    expect(parseKickModeration(`/ban troll ${'x'.repeat(101)}`)).toMatchObject({
      error: expect.stringContaining('100 characters'),
    });
    expect(parseKickModeration(`/ban troll ${'x'.repeat(100)}`)).toMatchObject({ action: 'ban' });
  });
});

function fake(answers: (req: KickRequest) => ApiResponse) {
  const requests: KickRequest[] = [];
  return {
    requests,
    request: async (req: KickRequest) => {
      requests.push(req);
      return answers(req);
    },
  };
}

const channel = (id: number): ApiResponse => ({
  status: 200,
  body: { data: [{ slug: 'some-user', broadcaster_user_id: id }] },
});

describe('Kick moderation API', () => {
  it('looks the user up by both slug spellings', async () => {
    const f = fake(() => channel(77));
    expect(await kickUserId(f.request, 't', 'Some_User')).toBe(77);
    expect(f.requests[0]).toEqual({
      method: 'GET',
      url: 'https://api.kick.com/public/v1/channels?slug=some_user&slug=some-user',
      token: 't',
    });
    expect(await kickUserId(fake(() => ({ status: 200, body: { data: [] } })).request, 't', 'nobody')).toEqual({
      error: expect.stringContaining('nobody'),
    });
  });

  it('times out with the minutes and reason, as the signed-in user', async () => {
    const f = fake((req) => (req.method === 'GET' ? channel(77) : { status: 200, body: { data: {} } }));
    const result = await kickModerate(f.request, 'user-token', 42, {
      action: 'timeout',
      user: 'troll',
      minutes: 10,
      reason: 'calm down',
    });
    expect(result).toEqual({ ok: true, info: 'Timed out troll on Kick for 10 minutes.' });
    expect(f.requests[1]).toEqual({
      method: 'POST',
      url: 'https://api.kick.com/public/v1/moderation/bans',
      token: 'user-token',
      json: { broadcaster_user_id: 42, user_id: 77, duration: 10, reason: 'calm down' },
    });
  });

  it('bans without a duration and unbans with DELETE', async () => {
    const f = fake((req) => (req.method === 'GET' ? channel(77) : { status: 200, body: {} }));
    await kickModerate(f.request, 't', 42, { action: 'ban', user: 'troll', reason: '' });
    expect(f.requests[1]).toMatchObject({ method: 'POST', json: { broadcaster_user_id: 42, user_id: 77 } });
    expect(f.requests[1]?.json).not.toHaveProperty('duration');
    expect(f.requests[1]?.json).not.toHaveProperty('reason');
    expect(await kickModerate(f.request, 't', 42, { action: 'unban', user: 'troll' })).toMatchObject({ ok: true });
    expect(f.requests[3]).toEqual({
      method: 'DELETE',
      url: 'https://api.kick.com/public/v1/moderation/bans',
      token: 't',
      json: { broadcaster_user_id: 42, user_id: 77 },
    });
  });

  it('explains refusals', async () => {
    const refuse = (status: number, body: unknown = {}) =>
      kickModerate(fake((req) => (req.method === 'GET' ? channel(1) : { status, body })).request, 't', 42, {
        action: 'unban',
        user: 'x',
      });
    expect(await refuse(403, { message: 'Forbidden' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('moderator'),
    });
    expect(await refuse(401)).toMatchObject({ error: expect.stringContaining('Sign in to Kick again') });
    expect(await refuse(400, { message: 'User is not banned' })).toMatchObject({
      error: expect.stringContaining('User is not banned'),
    });
  });
});
