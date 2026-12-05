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
