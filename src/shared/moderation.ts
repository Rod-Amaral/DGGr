// Kick moderation commands typed in DGGr while sending to Kick (power-user
// chats). Kick's public API (POST/DELETE /public/v1/moderation/bans, scope
// moderation:ban) has a permanent ban, a timeout of 1–10080 minutes and
// lifting either; the command names follow Kick's own chat (/ban, /timeout,
// /unban). Parsed in the renderer to route the line, and again in the main
// process, which trusts nothing from the page.

export type KickModeration =
  | { action: 'ban'; user: string; reason: string }
  | { action: 'timeout'; user: string; minutes: number; reason: string }
  | { action: 'unban'; user: string };

/** Kick's limits (docs.kick.com › Moderation). */
export const KICK_TIMEOUT_MAX_MINUTES = 10_080;
export const KICK_REASON_MAX = 100;

const COMMANDS: Record<string, KickModeration['action']> = {
  BAN: 'ban',
  TIMEOUT: 'timeout',
  UNBAN: 'unban',
  UNTIMEOUT: 'unban', // Kick lifts a timeout with the same call as a ban
};

export const KICK_MODERATION_HELP =
  'Kick commands: /ban <user> [reason], /timeout <user> <minutes> [reason], /unban <user>.';

/** Whether a slash command (upper case, as getSlashCommand gives it) is one of these. */
export function isKickModerationCommand(name: string): boolean {
  return name.toUpperCase() in COMMANDS;
}

/** Kick usernames: letters, numbers, _ and -, at most 25 (the channel slug limit). */
function username(raw: string | undefined): string | null {
  const name = (raw ?? '').replace(/^@/, '');
  return /^[A-Za-z0-9_-]{1,25}$/.test(name) ? name : null;
}

/** `/ban user reason…` → the action; an error text when it's malformed; null when it isn't one of these commands. */
export function parseKickModeration(line: string): KickModeration | { error: string } | null {
  const match = /^\/(\S+)\s*(.*)$/s.exec(line.trim());
  if (!match) return null;
  const action = COMMANDS[match[1]!.toUpperCase()];
  if (!action) return null;
  const words = match[2]!.split(/\s+/).filter(Boolean);
  const user = username(words[0]);
  if (!user) return { error: `Usage: ${usage(action)}` };
  if (action === 'unban') return { action, user };
  let rest = words.slice(1);
  let minutes = 0;
  if (action === 'timeout') {
    const value = rest[0] ?? '';
    minutes = /^\d+$/.test(value) ? Number(value) : NaN;
    if (!(minutes >= 1 && minutes <= KICK_TIMEOUT_MAX_MINUTES)) {
      return { error: `Kick timeouts are 1 to ${KICK_TIMEOUT_MAX_MINUTES} minutes (7 days). Usage: ${usage(action)}` };
    }
    rest = rest.slice(1);
  }
  const reason = rest.join(' ');
  if ([...reason].length > KICK_REASON_MAX) {
    return { error: `Kick takes reasons of up to ${KICK_REASON_MAX} characters.` };
  }
  return action === 'ban' ? { action, user, reason } : { action, user, minutes, reason };
}

function usage(action: KickModeration['action']): string {
  if (action === 'ban') return '/ban <user> [reason]';
  if (action === 'timeout') return '/timeout <user> <minutes> [reason]';
  return '/unban <user>';
}

// YouTube (liveChatBans, scope youtube.force-ssl, 200 quota units each): a
// permanent ban, or a timeout ("temporary" ban) of 1–86400 seconds. YouTube
// names users by channel id and takes no reason, so the rest of the line is
// the name (display names can have spaces); for /timeout the last word is the
// length. Only permanent bans can be lifted, and only by the id YouTube gave
// when the ban was made.

export type YouTubeModeration =
  | { action: 'ban'; user: string }
  | { action: 'timeout'; user: string; seconds: number }
  | { action: 'unban'; user: string };

export const YOUTUBE_TIMEOUT_MAX_SECONDS = 86_400;

const YOUTUBE_COMMANDS: Record<string, YouTubeModeration['action']> = {
  BAN: 'ban',
  TIMEOUT: 'timeout',
  UNBAN: 'unban',
};

export const YOUTUBE_MODERATION_HELP =
  'YouTube commands: /ban <user>, /timeout <user> <seconds>, /unban <user> (for bans made from DGGr).';

export function isYouTubeModerationCommand(name: string): boolean {
  return name.toUpperCase() in YOUTUBE_COMMANDS;
}

/** How a YouTube name is compared: no leading @, case and spacing ignored. */
export function youtubeNameKey(name: string): string {
  return name.trim().replace(/^@/, '').replace(/\s+/g, ' ').toLowerCase();
}

export function parseYouTubeModeration(line: string): YouTubeModeration | { error: string } | null {
  const match = /^\/(\S+)\s*(.*)$/s.exec(line.trim());
  if (!match) return null;
  const action = YOUTUBE_COMMANDS[match[1]!.toUpperCase()];
  if (!action) return null;
  const words = match[2]!.split(/\s+/).filter(Boolean);
  if (action === 'timeout') {
    const value = words.at(-1) ?? '';
    const seconds = /^\d+$/.test(value) ? Number(value) : NaN;
    const user = words.slice(0, -1).join(' ');
    if (!(seconds >= 1 && seconds <= YOUTUBE_TIMEOUT_MAX_SECONDS)) {
      return {
        error: `YouTube timeouts are 1 to ${YOUTUBE_TIMEOUT_MAX_SECONDS} seconds (24 hours). Usage: /timeout <user> <seconds>`,
      };
    }
    if (!user) return { error: 'Usage: /timeout <user> <seconds>' };
    return { action, user, seconds };
  }
  const user = words.join(' ');
  if (!user) return { error: `Usage: /${action} <user>` };
  return { action, user };
}
