// Sending a message to Kick or YouTube chat as the signed-in user (power-user
// chats, phase 4), through the official APIs only:
// - Kick: POST api.kick.com/public/v1/chat (scope chat:write), type "user";
// - YouTube: liveChatMessages.insert (scope youtube.force-ssl, 20 quota units).
// The returned message id lets the chat window show the line at once and drop
// the copy that comes back through reading (same `source:id` key).

import { normalizeExternalMessage, SEND_LIMITS, type ExternalChatMessage } from '../shared/external-chats';
import type { KickRequest } from './kick-chat';
import { apiError, type ApiResponse } from './youtube-chat';

export type SendResult = { ok: true; message: ExternalChatMessage | null } | { ok: false; error: string };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** Trims and checks a message against the service's limit; an error text when it doesn't fit. */
export function checkText(source: 'kick' | 'youtube', raw: string): { text: string } | { error: string } {
  const text = raw.replace(/[\r\n]+/g, ' ').trim();
  if (!text) return { error: 'There’s nothing to send.' };
  const length = [...text].length;
  const limit = SEND_LIMITS[source];
  if (length > limit) {
    return {
      error: `Too long for ${source === 'kick' ? 'Kick' : 'YouTube'} (${length} characters; it takes ${limit}). Nothing was sent there.`,
    };
  }
  return { text };
}

export async function sendToKick(
  request: (req: KickRequest) => Promise<ApiResponse>,
  token: string,
  destination: { id: number; channel: string },
  text: string,
  account: string,
  now: number,
): Promise<SendResult> {
  const response = await request({
    method: 'POST',
    url: 'https://api.kick.com/public/v1/chat',
    token,
    json: { content: text, type: 'user', broadcaster_user_id: destination.id },
  });
  const data = record(record(response.body).data);
  if (response.status === 200 && data.is_sent !== false && typeof data.message_id === 'string') {
    return {
      ok: true,
      message: normalizeExternalMessage(
        {
          source: 'kick',
          channel: destination.channel,
          id: data.message_id,
          user: { name: account || 'You', color: null },
          text,
          timestamp: now,
        },
        now,
      ),
    };
  }
  if (response.status === 0) return { ok: false, error: 'Can’t reach Kick. Nothing was sent there.' };
  if (response.status === 401)
    return { ok: false, error: 'Your Kick sign-in has expired. Sign in to Kick again in Settings › Power user.' };
  if (response.status === 429)
    return { ok: false, error: 'Kick says you’re sending too fast. Wait a moment and try again.' };
  const why = record(response.body).message;
  return {
    ok: false,
    error: `Kick didn’t take the message${typeof why === 'string' && why ? ` (${why})` : ''}. The chat may be followers-only, slow or closed to you.`,
  };
}

export async function sendToYouTube(
  request: (req: KickRequest) => Promise<ApiResponse>,
  token: string,
  liveChatId: string,
  text: string,
  account: string,
  now: number,
): Promise<SendResult> {
  const response = await request({
    method: 'POST',
    url: 'https://www.googleapis.com/youtube/v3/liveChat/messages?part=snippet,authorDetails',
    token,
    json: { snippet: { liveChatId, type: 'textMessageEvent', textMessageDetails: { messageText: text } } },
  });
  const body = record(response.body);
  if (response.status === 200 && typeof body.id === 'string') {
    const name = record(body.authorDetails).displayName;
    return {
      ok: true,
      message: normalizeExternalMessage(
        {
          source: 'youtube',
          id: body.id,
          user: { name: typeof name === 'string' && name ? name : account || 'You', color: null },
          text,
          timestamp: now,
        },
        now,
      ),
    };
  }
  if (response.status === 0) return { ok: false, error: 'Can’t reach YouTube. Nothing was sent there.' };
  const { reason, message } = apiError(response.body);
  const errors: Record<string, string> = {
    authError: 'Your Google sign-in has expired. Sign in to YouTube again in Settings › Power user.',
    quotaExceeded: 'Your YouTube API quota for today is used up, so nothing was sent there.',
    liveChatEnded: 'That YouTube chat has ended.',
    liveChatDisabled: 'Chat is turned off for that YouTube stream.',
    rateLimitExceeded: 'YouTube says you’re sending too fast. Wait a moment and try again.',
  };
  if (response.status === 401) return { ok: false, error: errors.authError! };
  if (errors[reason]) return { ok: false, error: errors[reason] };
  // Anything else (a 403 "forbidden" covers many cases): YouTube's own words say which one.
  const said = message ? ` YouTube said: “${message.slice(0, 200)}”` : '';
  const hint =
    reason === 'forbidden' || response.status === 403
      ? ' Check that “Signed in as” in Settings › Power user is the channel you chat with, and that the chat isn’t members- or subscribers-only.'
      : '';
  return {
    ok: false,
    error: `YouTube didn’t take the message${reason ? ` (${reason})` : ''}.${said}${hint}`,
  };
}
