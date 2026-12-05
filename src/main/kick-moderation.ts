// Kick moderation through the official API, as the signed-in user (scope
// moderation:ban). Kick's API names users by id, so the typed name is looked up
// first as a channel slug (every Kick user has a channel; GET
// /public/v1/channels?slug=, scope channel:read). A slug is the username in
// lower case with "_" as "-", so both spellings are asked for in one request.

import type { KickModeration } from '../shared/kick-moderation';
import type { KickRequest } from './kick-chat';
import type { ApiResponse } from './youtube-chat';

type Request = (req: KickRequest) => Promise<ApiResponse>;

export type ModerationResult = { ok: true; info: string } | { ok: false; error: string };

const BANS = 'https://api.kick.com/public/v1/moderation/bans';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function kickSaid(body: unknown): string {
  const message = record(body).message;
  return typeof message === 'string' && message ? ` Kick said: “${message.slice(0, 200)}”` : '';
}

/** The Kick user id for a username; an error text when there's none. */
export async function kickUserId(request: Request, token: string, name: string): Promise<number | { error: string }> {
  const lower = name.toLowerCase();
  const slugs = [...new Set([lower, lower.replace(/_/g, '-')])];
  const query = slugs.map((s) => `slug=${encodeURIComponent(s)}`).join('&');
  const response = await request({ method: 'GET', url: `https://api.kick.com/public/v1/channels?${query}`, token });
  if (response.status === 0) return { error: 'Can’t reach Kick.' };
  if (response.status === 401) return { error: 'Your Kick sign-in has expired. Sign in to Kick again.' };
  const data = record(response.body).data;
  const found = Array.isArray(data)
    ? data.map(record).find((c) => typeof c.broadcaster_user_id === 'number')
    : undefined;
  if (response.status !== 200 || !found) return { error: `Kick doesn’t know a user called ${name}.` };
  return found.broadcaster_user_id as number;
}

export async function kickModerate(
  request: Request,
  token: string,
  broadcasterId: number,
  command: KickModeration,
): Promise<ModerationResult> {
  const userId = await kickUserId(request, token, command.user);
  if (typeof userId !== 'number') return { ok: false, error: userId.error };
  const json: Record<string, unknown> = { broadcaster_user_id: broadcasterId, user_id: userId };
  if (command.action === 'timeout') json.duration = command.minutes;
  if (command.action !== 'unban' && command.reason) json.reason = command.reason;
  const response = await request({ method: command.action === 'unban' ? 'DELETE' : 'POST', url: BANS, token, json });
  if (response.status === 200 || response.status === 204) {
    const info =
      command.action === 'ban'
        ? `Banned ${command.user} on Kick.`
        : command.action === 'timeout'
          ? `Timed out ${command.user} on Kick for ${command.minutes} minute${command.minutes === 1 ? '' : 's'}.`
          : `Lifted ${command.user}’s ban or timeout on Kick.`;
    return { ok: true, info };
  }
  if (response.status === 0) return { ok: false, error: 'Can’t reach Kick. Nothing was done there.' };
  if (response.status === 401) {
    return { ok: false, error: 'Your Kick sign-in has expired. Sign in to Kick again in Settings › Power user.' };
  }
  if (response.status === 403) {
    // Sign-ins from before this feature don't have the moderation:ban permission.
    return {
      ok: false,
      error: `Kick refused.${kickSaid(response.body)} You need to be a moderator of this channel, and your Kick app needs the ban permission: tick it in Kick’s developer settings, then sign in to Kick again in Settings › Power user.`,
    };
  }
  return { ok: false, error: `Kick didn’t do it.${kickSaid(response.body)}` };
}
