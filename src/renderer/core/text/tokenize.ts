// Adapted in part (message formatting rules) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

import * as linkify from 'linkifyjs';
import { nsflRegex, nsfwRegex, spoilersRegex, escapeRegex } from '../regex';
import { tryHashLink } from './hashlink';

export type Token =
  | { t: 'text'; v: string }
  | { t: 'emote'; prefix: string }
  | { t: 'link'; href: string; label: string; cls: string; embed: string | null }
  | { t: 'hashlink'; href: string; label: string; cls: string }
  | { t: 'mention'; nick: string; at: boolean };

export interface FormatContext {
  /** Emote prefixes this message's author may use. */
  emotes: ReadonlySet<string>;
  /** Nicks of users in chat that the message mentions without `@`. */
  mentioned: readonly string[];
  showEntireUrl: boolean;
  censorBadWords: boolean;
  dggOrigin: string;
  amazonTags: Record<string, string> | null;
}

export interface FormattedText {
  tokens: Token[];
  greentext: boolean;
  sus: boolean;
}

const MAX_URL_LENGTH = 90;
const BAD_WORDS = /(fuck|shit|cunt|whore|bitch|faggot|fag|nigger|nigga|gusano|cracker|rape)/gi;
const HASH_AT_WORD_START =
  /^#(kick|kick-vod|twitch|twitch-vod|twitch-clip|youtube|youtube-live|facebook|rumble|vimeo|angelthump)\/([\w\d]{3,64}\/videos\/\d{10,20}|[\w-]{3,64}\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|[\w-]{3,64}|\w{7}\/\?pub=\w{5})(?:\?t=(\d+)s?)?\b/;
const AT_MENTION = /(?<=^|>)@(\w{3,20})(?=$|[.?!,'])/g;
const AMAZON_LINK = /^https:\/\/www\.amazon\.(com|ca|co\.uk|de)\b/i;

export function censorBadWords(text: string): string {
  return text.replace(BAD_WORDS, (m) => '*'.repeat(m.length));
}

/** Strips tracking parameters the official client strips. */
export function normalizeUrl(url: string): string {
  if (/(x|twitter)\.com\/\w{1,15}\/status\/\d{2,19}\?/i.test(url)) return url.split('?')[0]!;
  if (/^(?:(?:https|http):\/\/)?(?:www\.)?youtu(?:be\.com|\.be)/i.test(url)) {
    try {
      const u = new URL(url);
      u.searchParams.delete('si');
      u.searchParams.delete('is');
      return u.href;
    } catch {
      return url;
    }
  }
  if (/^(?:(?:https?):\/\/)?(?:www\.)?instagram\.com/i.test(url)) {
    try {
      const u = new URL(url);
      for (const p of ['igsh', 'igshid', 'igsi', 'utm_source']) u.searchParams.delete(p);
      return u.href;
    } catch {
      return url;
    }
  }
  return url;
}

function injectAmazonTag(href: string, tags: Record<string, string> | null): string {
  if (!tags || !AMAZON_LINK.test(href)) return href;
  try {
    const u = new URL(href);
    const tag = tags[u.host];
    if (!tag) return href;
    u.searchParams.set('tag', tag);
    return u.toString();
  } catch {
    return href;
  }
}

export function linkFlagClass(text: string): string {
  if (nsflRegex.test(text)) return 'nsfl-link';
  if (nsfwRegex.test(text)) return 'nsfw-link';
  if (spoilersRegex.test(text)) return 'spoilers-link';
  return '';
}

function pushText(out: Token[], v: string): void {
  if (!v) return;
  const last = out[out.length - 1];
  if (last && last.t === 'text') last.v += v;
  else out.push({ t: 'text', v });
}

/** Splits mentions out of one whitespace-free word. */
function tokenizeMentions(word: string, nickRegex: RegExp | null, out: Token[]): void {
  // Find @mentions and bare nick mentions, earliest first.
  const found: { start: number; end: number; nick: string; at: boolean }[] = [];
  for (const m of word.matchAll(AT_MENTION)) {
    found.push({ start: m.index!, end: m.index! + m[0].length, nick: m[1]!, at: true });
  }
  if (nickRegex) {
    nickRegex.lastIndex = 0;
    for (const m of word.matchAll(nickRegex)) {
      const start = m.index!;
      const end = start + m[0].length;
      if (!found.some((f) => start < f.end && end > f.start)) found.push({ start, end, nick: m[0], at: false });
    }
  }
  found.sort((a, b) => a.start - b.start);
  let pos = 0;
  for (const f of found) {
    pushText(out, word.slice(pos, f.start));
    out.push({ t: 'mention', nick: f.nick, at: f.at });
    pos = f.end;
  }
  pushText(out, word.slice(pos));
}

function tokenizePlain(text: string, ctx: FormatContext, flag: string, nickRegex: RegExp | null, out: Token[]): void {
  for (const part of text.split(/(\s+)/)) {
    if (part === '') continue;
    if (/^\s+$/.test(part)) {
      pushText(out, part);
      continue;
    }
    if (ctx.emotes.has(part)) {
      out.push({ t: 'emote', prefix: part });
      continue;
    }
    const hash = HASH_AT_WORD_START.exec(part);
    if (hash) {
      out.push({
        t: 'hashlink',
        href: `${ctx.dggOrigin}/bigscreen${hash[0]}`,
        label: hash[0],
        cls: flag,
      });
      tokenizeMentions(part.slice(hash[0].length), nickRegex, out);
      continue;
    }
    tokenizeMentions(part, nickRegex, out);
  }
}

export function formatText(raw: string, ctx: FormatContext): FormattedText {
  const flag = linkFlagClass(raw);
  const nickRegex =
    ctx.mentioned.length > 0
      ? new RegExp(`(?<=^|>)(?:${ctx.mentioned.map(escapeRegex).join('|')})(?=$|[.?!,'])`, 'gi')
      : null;
  const tokens: Token[] = [];
  let pos = 0;
  const links = linkify.find(raw).filter((l) => l.type === 'url' || l.type === 'email');
  for (const link of links) {
    if (link.start < pos) continue;
    tokenizePlain(raw.slice(pos, link.start), ctx, flag, nickRegex, tokens);
    const href = link.type === 'email' ? link.href : injectAmazonTag(normalizeUrl(link.href), ctx.amazonTags);
    let label = link.type === 'email' ? link.value : normalizeUrl(link.value);
    if (!ctx.showEntireUrl && label.length > MAX_URL_LENGTH) label = `${label.slice(0, 40)}...${label.slice(-40)}`;
    const hash = link.type === 'url' ? tryHashLink(link.href) : '';
    tokens.push({ t: 'link', href, label, cls: flag, embed: hash ? `${ctx.dggOrigin}/bigscreen${hash}` : null });
    pos = link.end;
  }
  tokenizePlain(raw.slice(pos), ctx, flag, nickRegex, tokens);

  if (ctx.censorBadWords) {
    for (const t of tokens) {
      if (t.t === 'text') t.v = censorBadWords(t.v);
      else if (t.t === 'link' || t.t === 'hashlink') t.label = censorBadWords(t.label);
      else if (t.t === 'mention') t.nick = censorBadWords(t.nick);
    }
  }
  return { tokens, greentext: raw.startsWith('>'), sus: raw.startsWith('ඞ') };
}
