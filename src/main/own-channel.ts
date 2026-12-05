// "My channel" / "My stream" (power-user chats): which chat is the signed-in
// user's own, so they don't have to type it.
// - Kick: GET /public/v1/channels with no parameters returns the token
//   owner's channel (scope channel:read).
// - YouTube: liveBroadcasts.list with broadcastStatus=active returns the
//   signed-in channel's live broadcast, whose id is the video to read
//   (scope youtube.force-ssl covers it).

import type { KickRequest } from './kick-chat';
import { apiError, type ApiResponse } from './youtube-chat';

type Request = (req: KickRequest) => Promise<ApiResponse>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function first(value: unknown): Record<string, unknown> {
  return record(Array.isArray(value) ? value[0] : null);
}

export async function kickOwnChannel(request: Request, token: string): Promise<{ slug: string } | { error: string }> {
  const response = await request({ method: 'GET', url: 'https://api.kick.com/public/v1/channels', token });
  if (response.status === 0) return { error: 'Can’t reach Kick to find your channel.' };
  if (response.status === 401) return { error: 'Your Kick sign-in has expired. Sign in to Kick again.' };
  const slug = first(record(response.body).data).slug;
  if (response.status !== 200 || typeof slug !== 'string' || !slug) {
    return { error: 'Kick didn’t say which channel is yours. Sign in to Kick again, or choose “Another channel”.' };
  }
  return { slug: slug.toLowerCase() };
}

export type OwnBroadcast = { videoId: string; title: string } | { none: true } | { error: string };

export async function youtubeOwnBroadcast(request: Request, token: string): Promise<OwnBroadcast> {
  const response = await request({
    method: 'GET',
    url: 'https://www.googleapis.com/youtube/v3/liveBroadcasts?part=id,snippet&broadcastStatus=active&broadcastType=all&maxResults=5',
    token,
  });
  if (response.status === 0) return { error: 'Can’t reach YouTube to find your stream.' };
  if (response.status === 401) return { error: 'Your Google sign-in has expired. Sign in with Google again.' };
  if (response.status !== 200) {
    const { reason } = apiError(response.body);
    return {
      error:
        reason === 'quotaExceeded'
          ? 'Your YouTube API quota for today is used up.'
          : `YouTube didn’t list your broadcasts${reason ? ` (${reason})` : ''}.`,
    };
  }
  const item = first(record(response.body).items);
  if (typeof item.id !== 'string' || !item.id) return { none: true };
  const title = record(item.snippet).title;
  return { videoId: item.id, title: typeof title === 'string' ? title : '' };
}
