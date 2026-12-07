// Kick and YouTube chat next to destiny.gg chat: a power-user feature, off by
// default (see docs/ARCHITECTURE.md › Other chats). It only uses the official
// APIs (Kick's public API, the YouTube Data API) with keys the user creates
// themself; DGGr ships no keys of its own. This module holds the app-only
// preferences and the message shape that both the main process and the chat
// window use, and validates everything that comes from storage or the network.

export type ExternalSourceId = 'kick' | 'youtube';
export type ChatSourceId = 'dgg' | ExternalSourceId;

/** Services available in this build. Saved preferences and credential fields still recognize both. */
export const EXTERNAL_SOURCES: readonly ExternalSourceId[] = __DGGR_YOUTUBE_CHAT__ ? ['kick', 'youtube'] : ['kick'];

export const SOURCE_LABELS: Record<ChatSourceId, string> = {
  dgg: 'destiny.gg',
  kick: 'Kick',
  youtube: 'YouTube',
};

export interface KickChatPrefs {
  /** Show this chat's messages. */
  show: boolean;
  /** Offer it as a place to send to (input icon, shortcuts, "All"). */
  send: boolean;
  /** 'mine': the signed-in user's own channel. 'channel': the one named below. */
  mode: 'mine' | 'channel';
  /** Kick channel name (slug), for mode 'channel'. */
  channel: string;
  /** Start the user's own ngrok (`ngrok http 127.0.0.1:47822`) while Kick chat is on, and stop it on quit. */
  startNgrok: boolean;
  /** Where ngrok.exe is; '' finds it on PATH (the Microsoft Store install puts it there). */
  ngrokPath: string;
}

export interface YouTubeChatPrefs {
  show: boolean;
  send: boolean;
  /** 'mine': the signed-in user's current broadcast. 'stream': the one below. */
  mode: 'mine' | 'stream';
  /** Video id of the live stream, for mode 'stream'. */
  stream: string;
  /**
   * Seconds between checks for new messages (at least; YouTube may ask for
   * longer). Each check costs 5 of the user's 10,000 daily quota units.
   */
  pollSeconds: YouTubePollSeconds;
}

export const YOUTUBE_POLL_SECONDS = [5, 10, 20, 30] as const;
export type YouTubePollSeconds = (typeof YOUTUBE_POLL_SECONDS)[number];

/** Roughly how many hours of reading the daily quota covers at this interval (5 units a check). */
export function youtubeHoursPerDay(pollSeconds: number, dailyUnits = 10_000): number {
  const unitsPerHour = (3600 / pollSeconds) * 5;
  return Math.floor((dailyUnits / unitsPerHour) * 10) / 10;
}

export interface ExternalChatPrefs {
  /** The power-user switch: while off, no other chats, menus or connections. */
  powerUser: boolean;
  kick: KickChatPrefs;
  youtube: YouTubeChatPrefs;
  /** Where the message box sends: one chat, or all that can be sent to. */
  sendTarget: SendTarget;
  /** Keyboard shortcuts for choosing where to send ('' = off). */
  shortcuts: SendShortcuts;
}

export interface SendShortcuts {
  /** Send to the next chat (default Ctrl+.). */
  nextChat: string;
  /** "All" on/off (default Ctrl+Shift+.). */
  allChats: string;
}

export const DEFAULT_SHORTCUTS: SendShortcuts = { nextChat: 'Ctrl+Period', allChats: 'Ctrl+Shift+Period' };

export type SendTarget = ChatSourceId | 'all';

/** Longest message each service takes (Kick: 500 characters; YouTube live chat: 200). */
export const SEND_LIMITS: Record<ExternalSourceId, number> = { kick: 500, youtube: 200 };

export const DEFAULT_EXTERNAL_CHATS: ExternalChatPrefs = {
  powerUser: false,
  kick: { show: false, send: false, mode: 'channel', channel: '', startNgrok: false, ngrokPath: '' },
  youtube: { show: false, send: false, mode: 'stream', stream: '', pollSeconds: 10 },
  sendTarget: 'dgg',
  shortcuts: DEFAULT_SHORTCUTS,
};

/** Kick channel slugs: letters, digits, `_` and `-`; the public API allows 25 characters. */
const KICK_SLUG = /^[A-Za-z0-9_-]{1,25}$/;
const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * Where Kick sends the browser back after the user signs in (phase 4: DGGr
 * listens on this port on 127.0.0.1). It must match the redirect URL in the
 * user's Kick app exactly, so the setup guide in Settings shows this value.
 */
export const KICK_REDIRECT_URI = 'http://localhost:47821/callback';

/**
 * Where DGGr receives Kick's chat webhooks (phase 3). The user's tunnel
 * forwards its public https address here; it listens on 127.0.0.1 only.
 */
export const KICK_WEBHOOK_HOST = '127.0.0.1';
export const KICK_WEBHOOK_PORT = 47822;
export const KICK_WEBHOOK_ADDRESS = `http://${KICK_WEBHOOK_HOST}:${KICK_WEBHOOK_PORT}`;

export function isKickChannel(value: unknown): value is string {
  return typeof value === 'string' && KICK_SLUG.test(value);
}

/** A Kick channel from what the user typed: a name or a kick.com link. Null if it isn't one. */
export function parseKickChannel(input: string): string | null {
  const raw = input.trim();
  if (isKickChannel(raw)) return raw.toLowerCase();
  const url = parseWebUrl(raw);
  if (!url || (url.hostname !== 'kick.com' && url.hostname !== 'www.kick.com')) return null;
  const slug = url.pathname.split('/').filter(Boolean)[0] ?? '';
  return isKickChannel(slug) ? slug.toLowerCase() : null;
}

/**
 * A YouTube video id from what the user typed: the id itself, or a
 * youtube.com/watch, /live/, /shorts/ or youtu.be link. Null if it isn't one.
 */
export function parseYouTubeStream(input: string): string | null {
  const raw = input.trim();
  if (YOUTUBE_VIDEO_ID.test(raw)) return raw;
  const url = parseWebUrl(raw);
  if (!url) return null;
  const host = url.hostname.replace(/^(www|m)\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = url.pathname.split('/')[1] ?? null;
  else if (host === 'youtube.com') {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') id = url.searchParams.get('v');
    else if (parts[0] === 'live' || parts[0] === 'shorts') id = parts[1] ?? null;
  }
  return id && YOUTUBE_VIDEO_ID.test(id) ? id : null;
}

function parseWebUrl(raw: string): URL | null {
  if (!raw.includes('.')) return null;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * A path DGGr may run as ngrok: absolute, and the file itself must be called ngrok
 * (ngrok.exe on Windows), so this setting can't be used to start any other program.
 */
export function isNgrokPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 260 || /[\u0000-\u001f"<>|?*]/.test(value)) return false;
  const absolute = /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/');
  return absolute && /(^|[\\/])ngrok(\.exe)?$/i.test(value);
}

/** Saved or received preferences, checked field by field; unknown values fall back to the defaults. */
export function parseExternalChats(value: unknown): ExternalChatPrefs {
  const saved = record(value);
  const kick = record(saved.kick);
  const youtube = record(saved.youtube);
  const d = DEFAULT_EXTERNAL_CHATS;
  return {
    powerUser: bool(saved.powerUser, d.powerUser),
    kick: {
      show: bool(kick.show, d.kick.show),
      send: bool(kick.send, d.kick.send),
      mode: kick.mode === 'mine' || kick.mode === 'channel' ? kick.mode : d.kick.mode,
      channel: isKickChannel(kick.channel) ? kick.channel.toLowerCase() : '',
      startNgrok: bool(kick.startNgrok, d.kick.startNgrok),
      ngrokPath: isNgrokPath(kick.ngrokPath) ? kick.ngrokPath : '',
    },
    youtube: {
      show: bool(youtube.show, d.youtube.show),
      send: bool(youtube.send, d.youtube.send),
      mode: youtube.mode === 'mine' || youtube.mode === 'stream' ? youtube.mode : d.youtube.mode,
      stream: typeof youtube.stream === 'string' && YOUTUBE_VIDEO_ID.test(youtube.stream) ? youtube.stream : '',
      pollSeconds: (YOUTUBE_POLL_SECONDS as readonly unknown[]).includes(youtube.pollSeconds)
        ? (youtube.pollSeconds as YouTubePollSeconds)
        : d.youtube.pollSeconds,
    },
    sendTarget: ['dgg', 'kick', 'youtube', 'all'].includes(saved.sendTarget as string)
      ? (saved.sendTarget as SendTarget)
      : d.sendTarget,
    shortcuts: parseShortcuts(saved.shortcuts),
  };
}

// ---------------------------------------------------------------------------
// Keyboard shortcuts
// ---------------------------------------------------------------------------
// Stored by physical key (KeyboardEvent.code), so a shortcut means the same key on any
// layout: "Ctrl+Shift+Period". Modifiers always in this order: Ctrl, Alt, Shift, Meta.

const KEY_CODE =
  /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-9]|2[0-4])|Numpad[0-9]|Period|Comma|Slash|Backslash|Semicolon|Quote|BracketLeft|BracketRight|Minus|Equal|Backquote|IntlBackslash|Arrow(Up|Down|Left|Right)|Space|Home|End|PageUp|PageDown|Insert|Delete)$/;
const SHORTCUT = /^(Ctrl\+)?(Alt\+)?(Shift\+)?(Meta\+)?([A-Za-z0-9]+)$/;

/** Keys DGGr already uses (copy and paste, zoom, menu items), refused as power-user shortcuts. */
export const RESERVED_SHORTCUTS: readonly string[] = [
  'Ctrl+KeyA',
  'Ctrl+KeyC',
  'Ctrl+KeyV',
  'Ctrl+KeyX',
  'Ctrl+KeyZ',
  'Ctrl+KeyY',
  'Ctrl+Shift+KeyZ',
  'Ctrl+KeyQ',
  'Ctrl+KeyR',
  'Ctrl+KeyW',
  'Ctrl+Comma',
  'Ctrl+Equal',
  'Ctrl+Minus',
  'Ctrl+Digit0',
  'Ctrl+Shift+Equal',
  'Ctrl+BracketRight',
  'Ctrl+Shift+KeyN',
  'Ctrl+Shift+KeyU',
  'Ctrl+Shift+KeyT',
  'Ctrl+Shift+KeyR',
  'Ctrl+Shift+KeyI',
  'F11',
];

/** A valid shortcut: a known key, and Ctrl, Alt or Meta with it (or an F key alone). */
export function isShortcut(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = SHORTCUT.exec(value);
  if (!m || !KEY_CODE.test(m[5]!)) return false;
  return !!(m[1] || m[2] || m[4]) || /^F\d+$/.test(m[5]!);
}

export function parseShortcuts(value: unknown): SendShortcuts {
  const v = record(value);
  const pick = (key: keyof SendShortcuts) =>
    v[key] === '' ? '' : isShortcut(v[key]) ? (v[key] as string) : DEFAULT_SHORTCUTS[key];
  const shortcuts = { nextChat: pick('nextChat'), allChats: pick('allChats') };
  // The same keys can't do both.
  if (shortcuts.nextChat && shortcuts.nextChat === shortcuts.allChats) shortcuts.allChats = '';
  return shortcuts;
}

export interface KeyLike {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** The shortcut a key press makes, or null if it can't be one (a lone modifier, an unknown key, no Ctrl/Alt/Meta). */
export function shortcutFromEvent(e: KeyLike): string | null {
  const combo = `${e.ctrlKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.metaKey ? 'Meta+' : ''}${e.code}`;
  return isShortcut(combo) ? combo : null;
}

export function matchesShortcut(shortcut: string, e: KeyLike): boolean {
  return !!shortcut && shortcutFromEvent(e) === shortcut;
}

const KEY_LABELS: Record<string, string> = {
  Period: '.',
  Comma: ',',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  IntlBackslash: '<',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
};

function keyName(code: string): string {
  return KEY_LABELS[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Numpad(\d)$/, 'Num $1');
}

/** How a shortcut reads (US key names): "Ctrl+Shift+.". */
export function shortcutLabel(shortcut: string): string {
  if (!shortcut) return 'Off';
  const parts = shortcut.split('+');
  const code = parts.pop()!;
  return [...parts.map((p) => (p === 'Meta' ? 'Win' : p)), keyName(code)].join('+');
}

/** The Electron accelerator shown next to a menu item ("CmdOrCtrl+Shift+."), or undefined. */
export function shortcutAccelerator(shortcut: string): string | undefined {
  if (!shortcut) return undefined;
  const parts = shortcut.split('+');
  const code = parts.pop()!;
  const key =
    { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Space: 'Space' }[code] ??
    (KEY_LABELS[code] && KEY_LABELS[code]!.length === 1 ? KEY_LABELS[code] : keyName(code));
  if (!key || key.includes(' ')) return undefined;
  return [...parts.map((p) => (p === 'Ctrl' ? 'CmdOrCtrl' : p === 'Meta' ? 'Super' : p)), key].join('+');
}

/**
 * The chats the message box can send to: destiny.gg always; Kick and YouTube
 * when shown, "Send messages here" is on and the user is signed in.
 */
export function sendableSources(prefs: ExternalChatPrefs, signedIn: readonly ExternalSourceId[]): ChatSourceId[] {
  if (!prefs.powerUser) return ['dgg'];
  return ['dgg', ...EXTERNAL_SOURCES.filter((s) => prefs[s].show && prefs[s].send && signedIn.includes(s))];
}

/** Every target, in the order the input icon cycles through: each chat, then "All" when there are two or more. */
export function sendTargets(sendable: readonly ChatSourceId[]): SendTarget[] {
  return sendable.length > 1 ? [...sendable, 'all'] : [...sendable];
}

/** The target in effect: the chosen one while it's still possible, otherwise destiny.gg. */
export function effectiveTarget(prefs: ExternalChatPrefs, signedIn: readonly ExternalSourceId[]): SendTarget {
  return sendTargets(sendableSources(prefs, signedIn)).includes(prefs.sendTarget) ? prefs.sendTarget : 'dgg';
}

/** Ctrl+. : the next single chat (from "All", back to destiny.gg). */
export function nextChat(current: SendTarget, sendable: readonly ChatSourceId[]): ChatSourceId {
  if (current === 'all') return 'dgg';
  const i = sendable.indexOf(current);
  return sendable[(i + 1) % sendable.length] ?? 'dgg';
}

/** The input icon: every target in turn, "All" included. */
export function nextTarget(current: SendTarget, sendable: readonly ChatSourceId[]): SendTarget {
  const targets = sendTargets(sendable);
  return targets[(targets.indexOf(current) + 1) % targets.length] ?? 'dgg';
}

/** The chats whose messages are shown: destiny.gg always, the others only for power users. */
export function shownSources(prefs: ExternalChatPrefs): ChatSourceId[] {
  if (!prefs.powerUser) return ['dgg'];
  return ['dgg', ...EXTERNAL_SOURCES.filter((s) => prefs[s].show)];
}

/** How a chat's connection is doing, for Settings and the chat's info lines. */
export interface ExternalStatus {
  source: ExternalSourceId;
  /** off: not running. connecting/live: as said. waiting: no live chat right now, checking again. error: needs the user. */
  state: 'off' | 'connecting' | 'live' | 'waiting' | 'error';
  /** One plain sentence for the user. */
  detail: string;
}

export function parseExternalStatus(value: unknown): ExternalStatus | null {
  const v = record(value);
  if (v.source !== 'kick' && v.source !== 'youtube') return null;
  if (!['off', 'connecting', 'live', 'waiting', 'error'].includes(v.state as string)) return null;
  return { source: v.source, state: v.state as ExternalStatus['state'], detail: cleanText(v.detail, 300) };
}

/** The ngrok DGGr starts for Kick chat ("Start ngrok with DGGr"). */
export interface NgrokStatus {
  /** off: not started by DGGr. starting: waiting for the tunnel. up: `url` is live. error: `detail` says why. */
  state: 'off' | 'starting' | 'up' | 'error';
  /** The tunnel's public https address while up. */
  url: string;
  detail: string;
}

export function parseNgrokStatus(value: unknown): NgrokStatus | null {
  const v = record(value);
  if (!['off', 'starting', 'up', 'error'].includes(v.state as string)) return null;
  const url = typeof v.url === 'string' && /^https:\/\/[\w.-]+$/.test(v.url) ? v.url : '';
  return { state: v.state as NgrokStatus['state'], url, detail: cleanText(v.detail, 300) };
}

// ---------------------------------------------------------------------------
// The user's own API keys
// ---------------------------------------------------------------------------

export type ExternalKeyField =
  'kickClientId' | 'kickClientSecret' | 'youtubeApiKey' | 'youtubeClientId' | 'youtubeClientSecret';

export const EXTERNAL_KEY_FIELDS: readonly ExternalKeyField[] = [
  'kickClientId',
  'kickClientSecret',
  'youtubeApiKey',
  'youtubeClientId',
  'youtubeClientSecret',
];

export function keyFieldSource(field: ExternalKeyField): ExternalSourceId {
  return field.startsWith('kick') ? 'kick' : 'youtube';
}

export function isExternalKeyField(value: unknown): value is ExternalKeyField {
  return typeof value === 'string' && (EXTERNAL_KEY_FIELDS as readonly string[]).includes(value);
}

/**
 * A plausible key: printable ASCII without spaces, of a sane length. The
 * services check the real thing; this only keeps pasted junk (a whole page, a
 * line break) out of storage.
 */
export function isPlausibleKey(field: ExternalKeyField, value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const max = field === 'youtubeClientId' ? 200 : 128;
  return value.length >= 8 && value.length <= max && /^[\x21-\x7e]+$/.test(value);
}

// ---------------------------------------------------------------------------
// Messages from other chats
// ---------------------------------------------------------------------------

/** One chat line from Kick or YouTube, in the shape the chat window renders. */
export interface ExternalChatMessage {
  source: ExternalSourceId;
  /** The service's message id (used to drop duplicates). */
  id: string;
  user: { name: string; color: string | null; id?: number };
  text: string;
  /** Milliseconds since the epoch. */
  timestamp: number;
  /** Kick only: which words in `text` are Kick emotes, and their ids (the image is files.kick.com/emotes/<id>/fullsize). */
  emotes?: KickEmote[];
  /** The originating Kick broadcaster’s channel slug, independent of the sender. */
  channel?: string;
}

/** Bound displayed Kick content even when chat is idle or its timestamp is in the future. */
export const KICK_CHAT_RETENTION_MS = 24 * 60 * 60 * 1000;

export function kickMessageExpiry(timestamp: number, receivedAt: number): number {
  return Math.min(timestamp, receivedAt) + KICK_CHAT_RETENTION_MS;
}

export interface KickEmote {
  name: string;
  id: string;
}

/** Kick's emote images, by id (digits only, checked by normalizeExternalMessage). */
export function kickEmoteUrl(id: string): string {
  return `https://files.kick.com/emotes/${id}/fullsize`;
}

const MAX_TEXT = 2048;
const MAX_NAME = 64;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function cleanText(value: unknown, max: number): string {
  // Control characters (other than tab) never belong in a chat line.
  return typeof value === 'string'
    ? value
        .replace(/[\u0000-\u0008\u000a-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, max)
    : '';
}

/** Only a deliberate, device-local mute persists this identifier and display name. */
export interface KickMute {
  id: number;
  name: string;
}

export function isKickUserId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function parseKickMute(value: unknown): KickMute | null {
  const { id, name } = record(value);
  const label = cleanText(name, MAX_NAME);
  return isKickUserId(id) && label ? { id, name: label } : null;
}

export function parseKickMutes(value: unknown): KickMute[] {
  const mutes = new Map<number, KickMute>();
  if (Array.isArray(value)) {
    for (const raw of value) {
      const mute = parseKickMute(raw);
      if (mute) mutes.set(mute.id, mute);
    }
  }
  return [...mutes.values()];
}

/** Checks a message from another chat; null if it isn't usable. */
export function normalizeExternalMessage(value: unknown, now = Date.now()): ExternalChatMessage | null {
  const m = record(value);
  const user = record(m.user);
  if (m.source !== 'kick' && m.source !== 'youtube') return null;
  const id = cleanText(m.id, 128);
  const name = cleanText(user.name, MAX_NAME);
  const text = cleanText(m.text, MAX_TEXT);
  if (!id || !name || !text) return null;
  const color = typeof user.color === 'string' && HEX_COLOR.test(user.color) ? user.color.toLowerCase() : null;
  const ts = typeof m.timestamp === 'number' && Number.isFinite(m.timestamp) && m.timestamp > 0 ? m.timestamp : now;
  const message: ExternalChatMessage = {
    source: m.source,
    id,
    user: { name, color },
    text,
    timestamp: Math.min(ts, now + 60_000),
  };
  if (m.source === 'kick' && isKickUserId(user.id)) message.user.id = user.id;
  if (m.source === 'kick' && isKickChannel(m.channel)) message.channel = m.channel.toLowerCase();
  if (m.source === 'kick' && Array.isArray(m.emotes)) {
    // Only names that are a single word of the line and ids that are digits, so the
    // image URL can't be anything but Kick's emote CDN.
    const words = new Set(text.split(/\s+/));
    const emotes = m.emotes
      .map(record)
      .filter(
        (e): e is { name: string; id: string } =>
          typeof e.name === 'string' &&
          /^[^\s[\]]{1,64}$/.test(e.name) &&
          words.has(e.name) &&
          typeof e.id === 'string' &&
          /^\d{1,12}$/.test(e.id),
      )
      .slice(0, 50)
      .map(({ name, id }) => ({ name, id }));
    if (emotes.length) message.emotes = emotes;
  }
  return message;
}
