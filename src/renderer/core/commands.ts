// Adapted in part (command list) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

import { regexSlashCmd } from './regex';

export interface CommandInfo {
  name: string;
  description: string;
  alias?: string[];
  admin?: boolean;
}

/** Same command set as the official chat. */
export const CHAT_COMMANDS: CommandInfo[] = [
  { name: 'addphrase', description: 'Add a banned phrase to chat.', alias: ['addban', 'addmute'], admin: true },
  { name: 'ban', description: 'Stop <nick> from connecting to the chat.', admin: true },
  { name: 'baninfo', description: 'Check your ban status.' },
  { name: 'broadcast', description: 'Send a system-wide message to all users present in the chat.', admin: true },
  { name: 'die', description: 'Mute yourself for 10 minutes.', alias: ['suicide', 'bitly'] },
  { name: 'embed', description: 'Embed a video to bigscreen.', alias: ['e'] },
  { name: 'emotes', description: 'Return all emotes in text form.' },
  { name: 'exit', description: 'Exit the conversation you have open.' },
  { name: 'help', description: 'List all chat commands.' },
  { name: 'highlight', description: 'Highlight messages from <nick> for easier visibility.' },
  { name: 'host', description: 'Host a livestream, video, or vod to bigscreen.', admin: true },
  { name: 'ignore', description: 'Stop showing messages from <nick>.' },
  { name: 'maxlines', description: 'Set the maximum number of <lines> the chat will store.' },
  { name: 'me', description: 'Send an action message in italics.' },
  { name: 'mentions', description: 'Return a list of messages where <nick> is mentioned.', alias: ['m'] },
  { name: 'message', description: 'Send a whisper to <nick>.', alias: ['msg', 'whisper', 'w', 'tell', 't', 'notify'] },
  { name: 'mute', description: 'Stop <nick> from sending messages.', admin: true },
  { name: 'open', description: 'Open a conversation with a user.', alias: ['o'] },
  { name: 'pin', description: 'Pin a message to chat.', alias: ['motd'], admin: true },
  {
    name: 'poll',
    description:
      'Start a poll. Add --hidden to hide the results until it ends, or --weighted to weight votes by sub tier.',
    alias: ['vote'],
  },
  { name: 'pollstop', description: 'Stop a poll you started.', alias: ['votestop'] },
  { name: 'postembed', description: 'Post a video embed in chat.', alias: ['pe'] },
  { name: 'reloadusers', description: 'Reload all users in chat.', admin: true },
  {
    name: 'removephrase',
    description: 'Remove a banned phrase from chat.',
    alias: ['removeban', 'removemute', 'deletephrase', 'deleteban', 'deletemute', 'dmute', 'dban', 'dphrase'],
    admin: true,
  },
  { name: 'reply', description: 'Reply to the last whisper you received.', alias: ['r'] },
  { name: 'showpoll', description: 'Show last poll.', alias: ['showvote'] },
  { name: 'stalk', description: 'Return a list of messages from <nick>.', alias: ['s'] },
  {
    name: 'subonly',
    description: 'Set subscriber-only chat mode <on>, <off>, or to a specific <tier> (1-5).',
    admin: true,
  },
  { name: 'tag', description: "Mark <nick>'s messages." },
  { name: 'timestampformat', description: 'Set the time format of the chat.' },
  { name: 'unban', description: 'Unban <nick>.', admin: true },
  { name: 'unhighlight', description: 'Unhighlight <nick>.' },
  { name: 'unhost', description: 'Remove hosted content from bigscreen.', admin: true },
  { name: 'unignore', description: 'Remove <nick> from your ignore list.' },
  { name: 'unignoreall', description: 'Remove all users from your ignore list.' },
  { name: 'unmute', description: 'Unmute <nick>.', admin: true },
  { name: 'unpin', description: 'Unpin a message from chat.', alias: ['unmotd'], admin: true },
  { name: 'untag', description: 'Untag <nick>.' },
  { name: 'untagall', description: 'Untag all your tagged users.' },
];

export function getSlashCommand(text: string | null | undefined): string | undefined {
  return text?.match(regexSlashCmd)?.[1]?.toUpperCase();
}

export function removeSlashCommand(text: string | null | undefined): string {
  return (text ?? '').replace(regexSlashCmd, '').trim();
}

export function commandAutocomplete(admin: boolean): string[] {
  return CHAT_COMMANDS.filter((c) => admin || !c.admin).flatMap((c) => [
    `/${c.name}`,
    ...(c.alias ?? []).map((a) => `/${a}`),
  ]);
}

function helpLine(c: CommandInfo): string {
  return c.alias ? ` /${c.name}, /${c.alias.join(', /')} - ${c.description} \n` : ` /${c.name} - ${c.description} \n`;
}

export function userHelp(): string {
  return ['Available commands: \n', ...CHAT_COMMANDS.filter((c) => !c.admin).map(helpLine)].join('');
}

export function adminHelp(): string {
  return ['Available admin commands: \n', ...CHAT_COMMANDS.filter((c) => c.admin).map(helpLine)].join('');
}

/**
 * Parses `--flag value` / `--flag=value` options and positional arguments,
 * the subset of yargs-parser the /host command uses (`--display-name`, `--title`).
 */
export function parseFlags(input: string): { _: string[]; [key: string]: string | string[] | boolean } {
  // Keep quoting through option detection so a quoted value can start with `--`.
  const tokens = input.match(/(?:--[^\s=]+=)?(?:"[^"]*"|'[^']*')(?=\s|$)|\S+/g) ?? [];
  const out: { _: string[]; [key: string]: string | string[] | boolean } = { _: [] };
  const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  const unquote = (s: string) => s.replace(/^(["'])([\s\S]*)\1$/, '$2');
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    if (t.startsWith('--') && t.length > 2) {
      const eq = t.indexOf('=');
      const key = eq > -1 ? t.slice(2, eq) : t.slice(2);
      let value: string | boolean;
      if (eq > -1) value = unquote(t.slice(eq + 1));
      else if (i + 1 < tokens.length && !tokens[i + 1]!.startsWith('--')) value = unquote(tokens[(i += 1)]!);
      else value = true;
      out[key] = value;
      out[camel(key)] = value;
    } else {
      out._.push(unquote(t));
    }
  }
  return out;
}
