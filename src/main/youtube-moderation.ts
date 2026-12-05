// YouTube moderation through the official API, as the signed-in user (scope
// youtube.force-ssl; liveChatBans.insert and .delete, 200 quota units each).
// YouTube names the banned user by channel id, which DGGr only knows for people
// it saw write in the chat (YouTubeChatReader.channelIdOf). Lifting a ban needs
// the ban's own id, which YouTube gives only when the ban is made, so DGGr can
// lift only the permanent bans it made while running; YouTube can't lift a
// timeout early.

import type { YouTubeModeration } from '../shared/moderation';
import type { KickRequest } from './kick-chat';
import type { ModerationResult } from './kick-moderation';
import { apiError, YOUTUBE_API, type ApiResponse } from './youtube-chat';

type Request = (req: KickRequest) => Promise<ApiResponse>;

/** Ban ids of permanent bans made from DGGr, by `liveChatId:channelId`. In memory only. */
export type BanIds = Map<string, string>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function failure(response: ApiResponse, what: string): ModerationResult {
  if (response.status === 0) return { ok: false, error: 'Can’t reach YouTube. Nothing was done there.' };
  if (response.status === 401) {
    return { ok: false, error: 'Your Google sign-in has expired. Sign in to YouTube again in Settings › Power user.' };
  }
  const { reason, message } = apiError(response.body);
  if (reason === 'quotaExceeded') return { ok: false, error: 'Your YouTube API quota for today is used up.' };
  if (reason === 'liveChatBanInsertionNotAllowed') {
    return { ok: false, error: 'YouTube doesn’t let you ban the chat’s owner or a moderator.' };
  }
  if (reason === 'liveChatUserNotFound') return { ok: false, error: 'YouTube didn’t find that user in this chat.' };
  const said = message ? ` YouTube said: “${message.slice(0, 200)}”` : '';
  const hint = response.status === 403 ? ' You need to be the owner or a moderator of this chat.' : '';
  return { ok: false, error: `YouTube didn’t ${what}${reason ? ` (${reason})` : ''}.${said}${hint}` };
}

export async function youtubeModerate(
  request: Request,
  token: string,
  liveChatId: string,
  channelId: string,
  command: YouTubeModeration,
  bans: BanIds,
): Promise<ModerationResult> {
  const key = `${liveChatId}:${channelId}`;
  if (command.action === 'unban') {
    const banId = bans.get(key);
    if (!banId) {
      return {
        ok: false,
        error: `DGGr can only lift bans it made since it started, and YouTube can’t end a timeout early. Lift ${command.user}’s ban on YouTube.`,
      };
    }
    const response = await request({
      method: 'DELETE',
      url: `${YOUTUBE_API}/liveChat/bans?id=${encodeURIComponent(banId)}`,
      token,
    });
    if (response.status === 204 || response.status === 200) {
      bans.delete(key);
      return { ok: true, info: `Lifted ${command.user}’s ban on YouTube.` };
    }
    return failure(response, 'lift the ban');
  }
  const snippet: Record<string, unknown> = {
    liveChatId,
    type: command.action === 'ban' ? 'permanent' : 'temporary',
    bannedUserDetails: { channelId },
  };
  if (command.action === 'timeout') snippet.banDurationSeconds = String(command.seconds);
  const response = await request({
    method: 'POST',
    url: `${YOUTUBE_API}/liveChat/bans?part=snippet`,
    token,
    json: { snippet },
  });
  if (response.status !== 200) return failure(response, command.action === 'ban' ? 'ban them' : 'time them out');
  const id = record(response.body).id;
  if (command.action === 'ban') {
    if (typeof id === 'string' && id) bans.set(key, id);
    return { ok: true, info: `Banned ${command.user} on YouTube.` };
  }
  return {
    ok: true,
    info: `Timed out ${command.user} on YouTube for ${command.seconds} second${command.seconds === 1 ? '' : 's'}.`,
  };
}
