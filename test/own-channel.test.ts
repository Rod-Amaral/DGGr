import { describe, expect, it } from 'vitest';
import type { KickRequest } from '../src/main/kick-chat';
import { kickOwnChannel, youtubeOwnBroadcast } from '../src/main/own-channel';
import type { ApiResponse } from '../src/main/youtube-chat';

function fake(response: ApiResponse) {
  const requests: KickRequest[] = [];
  return {
    requests,
    request: async (req: KickRequest) => {
      requests.push(req);
      return response;
    },
  };
}

describe('my Kick channel', () => {
  it('is the signed-in user’s channel from the channels endpoint without a name', async () => {
    const f = fake({ status: 200, body: { data: [{ slug: 'RodRod', broadcaster_user_id: 7 }] } });
    expect(await kickOwnChannel(f.request, 'user-token')).toEqual({ slug: 'rodrod' });
    expect(f.requests).toEqual([
      { method: 'GET', url: 'https://api.kick.com/public/v1/channels', token: 'user-token' },
    ]);
  });

  it('says when the sign-in expired or Kick gives no channel', async () => {
    expect(await kickOwnChannel(fake({ status: 401, body: {} }).request, 't')).toMatchObject({
      error: expect.stringContaining('Sign in to Kick again'),
    });
    expect(await kickOwnChannel(fake({ status: 200, body: { data: [] } }).request, 't')).toMatchObject({
      error: expect.stringContaining('Another channel'),
    });
    expect(await kickOwnChannel(fake({ status: 0, body: null }).request, 't')).toMatchObject({
      error: expect.stringContaining('reach Kick'),
    });
  });
});

describe('my YouTube stream', () => {
  it('is the signed-in channel’s active broadcast', async () => {
    const f = fake({ status: 200, body: { items: [{ id: 'dQw4w9WgXcQ', snippet: { title: 'Live!' } }] } });
    expect(await youtubeOwnBroadcast(f.request, 'g-token')).toEqual({ videoId: 'dQw4w9WgXcQ', title: 'Live!' });
    expect(f.requests[0]).toMatchObject({ method: 'GET', token: 'g-token' });
    expect(f.requests[0]?.url).toContain('/liveBroadcasts?part=id,snippet&broadcastStatus=active');
  });

  it('is none while not live', async () => {
    expect(await youtubeOwnBroadcast(fake({ status: 200, body: { items: [] } }).request, 't')).toEqual({ none: true });
  });

  it('explains failures', async () => {
    expect(await youtubeOwnBroadcast(fake({ status: 401, body: {} }).request, 't')).toMatchObject({
      error: expect.stringContaining('Sign in with Google again'),
    });
    const quota = { status: 403, body: { error: { errors: [{ reason: 'quotaExceeded' }] } } };
    expect(await youtubeOwnBroadcast(fake(quota).request, 't')).toMatchObject({
      error: expect.stringContaining('quota'),
    });
  });
});
