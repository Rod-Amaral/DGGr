// Skins: what a skin can change, and the validation every skin goes through
// before the app uses it. A skin is plain JSON data, never CSS or HTML: skins
// are shared between people, so a skin file is untrusted. Every value is
// checked here (colours by pattern, numbers clamped, choices from fixed lists,
// images as size-limited data: URLs of a known image type) and the app builds
// its own CSS from the result (css.ts). Unknown fields are dropped.
//
// Pure logic, no DOM: unit-tested in test/skins.test.ts.

import {
  MAX_IMAGE_BYTES,
  MAX_SKIN_FILE_BYTES,
  SKIN_ID_RE,
  sniffImageMime,
  type ImageMime,
  type SkinImageKind,
} from '../../../shared/skin-files';

export const SKIN_FORMAT = 'dggr-skin';
export const SKIN_VERSION = 2;

// ---------------------------------------------------------------------------
// Colours: each one is a CSS variable of the app stylesheet (app.css :root).
// ---------------------------------------------------------------------------

export type ColorGroup = 'Chat' | 'Menus and bars' | 'Accent and links' | 'Highlights' | 'Status and warnings';

export interface ColorDef {
  key: string;
  label: string;
  group: ColorGroup;
  /** The app's own value (must match app.css; checked by a unit test). */
  def: string;
}

export const COLORS: readonly ColorDef[] = [
  { key: 'bg', label: 'Chat background', group: 'Chat', def: '#111214' },
  { key: 'text', label: 'Message text', group: 'Chat', def: '#c9cbd1' },
  { key: 'name', label: 'Names without a flair colour', group: 'Chat', def: '#dbdde3' },
  { key: 'text-muted', label: 'Muted text', group: 'Chat', def: '#80848e' },
  { key: 'text-faint', label: 'Timestamps', group: 'Chat', def: '#5b5f68' },
  { key: 'green', label: 'Greentext', group: 'Chat', def: '#79b94d' },
  { key: 'historical-bg', label: 'Older messages', group: 'Chat', def: '#1a1c20' },
  { key: 'bg-raised', label: 'Bars (tabs, message box)', group: 'Menus and bars', def: '#17181b' },
  { key: 'bg-panel', label: 'Menus', group: 'Menus and bars', def: '#1c1d21' },
  { key: 'bg-hover', label: 'Hover', group: 'Menus and bars', def: '#24262b' },
  { key: 'bg-input', label: 'Text fields', group: 'Menus and bars', def: '#0c0d0f' },
  { key: 'text-strong', label: 'Bright text', group: 'Menus and bars', def: '#eef0f4' },
  { key: 'border', label: 'Borders', group: 'Menus and bars', def: '#2a2c31' },
  { key: 'border-strong', label: 'Strong borders', group: 'Menus and bars', def: '#3a3d44' },
  { key: 'scrollbar', label: 'Scrollbar', group: 'Menus and bars', def: '#33363c' },
  { key: 'accent', label: 'Accent (active buttons, checkboxes)', group: 'Accent and links', def: '#3b82f6' },
  { key: 'accent-strong', label: 'Buttons', group: 'Accent and links', def: '#2563eb' },
  { key: 'on-accent', label: 'Text on buttons', group: 'Accent and links', def: '#ffffff' },
  { key: 'link', label: 'Links', group: 'Accent and links', def: '#6fa8ff' },
  { key: 'link-visited', label: 'Visited links', group: 'Accent and links', def: '#a58cf5' },
  { key: 'highlight-bg', label: 'Mentions of you', group: 'Highlights', def: '#2d2310' },
  { key: 'highlight-bar', label: 'Mention bar', group: 'Highlights', def: '#e0a028' },
  { key: 'whisper-bg', label: 'Whispers', group: 'Highlights', def: '#221a2e' },
  { key: 'info-text', label: 'Info lines', group: 'Status and warnings', def: '#9fb4d6' },
  { key: 'error-text', label: 'Errors', group: 'Status and warnings', def: '#f08080' },
  { key: 'command-text', label: 'Command replies', group: 'Status and warnings', def: '#c6a7ff' },
  { key: 'danger', label: 'Danger (badges, limits)', group: 'Status and warnings', def: '#ef5350' },
  { key: 'warn', label: 'Warning', group: 'Status and warnings', def: '#f0a531' },
  { key: 'nsfw', label: 'NSFW link underline', group: 'Status and warnings', def: '#ff2020' },
  { key: 'nsfl', label: 'NSFL link underline', group: 'Status and warnings', def: '#f2e600' },
  { key: 'spoiler', label: 'Spoiler link underline', group: 'Status and warnings', def: '#8e9bff' },
];

export const COLOR_GROUPS: readonly ColorGroup[] = [
  'Chat',
  'Menus and bars',
  'Accent and links',
  'Highlights',
  'Status and warnings',
];

const COLOR_KEYS = new Set(COLORS.map((c) => c.key));

/** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`. Nothing else reaches the CSS. */
const COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export function color(v: unknown): string | null {
  return typeof v === 'string' && COLOR_RE.test(v.trim()) ? v.trim().toLowerCase() : null;
}

/** `#rrggbb` for an `<input type=color>` (drops alpha, expands short forms). */
export function toRgbHex(c: string): string {
  const v = c.replace('#', '');
  const full = v.length <= 4 ? [...v.slice(0, 3)].map((x) => x + x).join('') : v.slice(0, 6);
  return `#${full}`;
}

export function colorDefault(key: string): string {
  return COLORS.find((c) => c.key === key)?.def ?? '#000000';
}

// ---------------------------------------------------------------------------
// The skin
// ---------------------------------------------------------------------------

export const NAME_EFFECTS = ['none', 'rainbow', 'glow', 'pulse', 'breathe', 'shimmer', 'gradient'] as const;
export type NameEffect = (typeof NAME_EFFECTS)[number];
export const NAME_EFFECT_LABELS: Record<NameEffect, string> = {
  none: 'No effect',
  rainbow: 'Rainbow',
  glow: 'Glow',
  pulse: 'Pulse',
  breathe: 'Slow colour pulse',
  shimmer: 'Shimmer',
  gradient: 'Gradient',
};

export interface NameStyle {
  /** Name colour; null keeps the colour destiny.gg gives the name (flair). */
  color: string | null;
  /** Second colour for gradient, shimmer and the slow colour pulse. */
  color2: string | null;
  effect: NameEffect;
  /** A soft glow around the letters in this colour (works with every effect), or null. */
  halo: string | null;
}

/**
 * Groups of people destiny.gg marks with a flair or a role. Subscriber tiers
 * match the flair that colours the name (`.user.<flair>`, chosen the way
 * destiny.gg does: the highest-priority flair with a colour). Roles match a
 * feature of the message (`.msg-chat.<feature>`) and win over tiers.
 * Flair names from destiny.gg's flairs.json (see core/user.ts SubTierFlairs).
 */
export const NAME_GROUPS: readonly { key: string; label: string; selectors: string[] }[] = [
  { key: 'tier1', label: 'Tier 1 subscribers', selectors: ['.msg-chat > .user.flair13', '.msg-chat > .user.flair32'] },
  { key: 'tier2', label: 'Tier 2 subscribers', selectors: ['.msg-chat > .user.flair1', '.msg-chat > .user.flair22'] },
  { key: 'tier3', label: 'Tier 3 subscribers', selectors: ['.msg-chat > .user.flair3', '.msg-chat > .user.flair24'] },
  { key: 'tier4', label: 'Tier 4 subscribers', selectors: ['.msg-chat > .user.flair8', '.msg-chat > .user.flair26'] },
  { key: 'tier5', label: 'Tier 5 subscribers', selectors: ['.msg-chat > .user.flair42', '.msg-chat > .user.flair33'] },
  {
    key: 'mods',
    label: 'Moderators and admins',
    selectors: ['.msg-chat.moderator > .user', '.msg-chat.flair125 > .user', '.msg-chat.admin > .user'],
  },
];
const NAME_GROUP_KEYS = new Set(NAME_GROUPS.map((g) => g.key));

/**
 * 'crt': the chat as an old CRT monitor. Scanlines, a dark tube edge, a faint
 * flicker and rolling refresh band over everything, and text glowing in its own
 * colour. The screen's glow follows the skin's Accent colour; strength is `opacity`.
 * Added in the same file version (2): older apps read it as 'none'.
 */
export const BACKGROUND_KINDS = ['none', 'image', 'texture', 'rain', 'crt'] as const;
export type BackgroundKind = (typeof BACKGROUND_KINDS)[number];
export const IMAGE_FITS = ['cover', 'contain', 'tile', 'center'] as const;
export type ImageFit = (typeof IMAGE_FITS)[number];
export const TEXTURES = ['dots', 'grid', 'stripes', 'checks', 'scanlines'] as const;
export type Texture = (typeof TEXTURES)[number];
export const RAIN_SPEEDS = ['slow', 'normal', 'fast'] as const;
export type RainSpeed = (typeof RAIN_SPEEDS)[number];

/**
 * Images a skin may name instead of embedding (`asset:<key>`): official
 * artwork the app loads from its publisher's site when the skin is used, so
 * it's never copied into DGGr or into skin files. A skin can only name one of
 * these keys, never a URL of its own.
 */
export const ASSET_IMAGES: Record<string, { url: string; label: string; credit: string }> = {
  'teto-sv2': {
    url: 'https://kasaneteto.jp/assets/download/illust-logo/official_illust_teto_sv2.png',
    label: 'Kasane Teto (Synthesizer V2), official illustration',
    credit: 'Illustration: 坂内若. Official art from kasaneteto.jp, used under the Kasane Teto guidelines.',
  },
};

export function assetImage(ref: string | null | undefined): (typeof ASSET_IMAGES)[string] | undefined {
  if (typeof ref !== 'string' || !ref.startsWith('asset:')) return undefined;
  const key = ref.slice(6);
  return Object.hasOwn(ASSET_IMAGES, key) ? ASSET_IMAGES[key] : undefined;
}

/** What a skin image reference loads: the official URL for an asset, else the data: URL itself. */
export function imageSource(ref: string): string {
  return assetImage(ref)?.url ?? ref;
}

export interface SkinBackground {
  kind: BackgroundKind;
  /** data: URL, or `asset:<key>` (ASSET_IMAGES) (kind 'image'). */
  image: string | null;
  fit: ImageFit;
  /** Of the image, texture or rain layer, or the CRT effects, 0–100. */
  opacity: number;
  /** Image blur in px, 0–20. */
  blur: number;
  texture: Texture;
  textureColor: string;
  /** Texture tile size in px, 4–64. */
  textureSize: number;
  rainColor: string;
  rainSpeed: RainSpeed;
}

/** Icons a skin can replace (names from ui/dom.ts ICON_PATHS) and where they show. */
export const ICONS: readonly { key: string; label: string }[] = [
  { key: 'smile', label: 'Emotes button' },
  { key: 'message', label: 'Whispers button' },
  { key: 'upload', label: 'Upload button' },
  { key: 'eye', label: 'Watching focus button' },
  { key: 'settings', label: 'Settings button' },
  { key: 'users', label: 'Users button' },
  { key: 'close', label: 'Close' },
  { key: 'search', label: 'Search' },
  { key: 'more', label: 'Message actions' },
  { key: 'pin', label: 'Pinned message' },
  { key: 'star', label: 'Favourite' },
];
const ICON_KEYS = new Set(ICONS.map((i) => i.key));

export interface SkinIcon {
  /** data: URL. */
  image: string;
  /** Draw the image's shape in the button's text colour (for one-colour icons). */
  tint: boolean;
}

export const FONTS = ['default', 'system', 'mono', 'serif', 'rounded'] as const;
export type FontId = (typeof FONTS)[number];
export const FONT_LABELS: Record<FontId, string> = {
  default: 'App default',
  system: 'System',
  mono: 'Monospace',
  serif: 'Serif',
  rounded: 'Rounded',
};

export const MESSAGE_ANIMS = ['none', 'fade', 'slide', 'typein'] as const;
export type MessageAnim = (typeof MESSAGE_ANIMS)[number];
export const MENU_ANIMS = ['none', 'fade', 'scale', 'slide'] as const;
export type MenuAnim = (typeof MENU_ANIMS)[number];

export interface SkinEmote {
  prefix: string;
  /** data: URL. */
  image: string;
  /** Display size in px. */
  width: number;
  height: number;
}

export interface Skin {
  format: typeof SKIN_FORMAT;
  readonly version: typeof SKIN_VERSION;
  id: string;
  name: string;
  author: string;
  /** Built-in skin this one started from (for "Reset"), or null. */
  base: string | null;
  /** Overrides of the app's colours, by COLORS key. Missing = the app's colour. */
  colors: Record<string, string>;
  background: SkinBackground;
  names: {
    /** Every name in chat (replaces destiny.gg's flair colours). */
    everyone: NameStyle | null;
    /** Subscriber tiers and roles (NAME_GROUPS), by key. */
    groups: Record<string, NameStyle>;
    /** People you tagged with /tag. */
    tagged: NameStyle | null;
    /** Your own name. */
    self: NameStyle | null;
    /** Chosen people, by lowercase nick. */
    users: Record<string, NameStyle>;
  };
  icons: Record<string, SkinIcon>;
  text: {
    font: FontId;
    /** Chat text size in px, or null to follow the "Font size" chat setting. */
    size: number | null;
    /** Corner roundness in px, or null for the app's. */
    radius: number | null;
    /**
     * Emotes as text (true) or images (false) when this skin is picked; null
     * leaves the user's own "Show emotes as text" setting alone.
     */
    emotesAsText: boolean | null;
    /**
     * Emotes and flair icons drawn in shades of this colour (dark parts black, bright
     * parts this colour), as on a monochrome screen; null leaves them in colour.
     * Added under file version 2: files without it keep their emotes in colour.
     */
    emoteTint: string | null;
  };
  motion: {
    message: MessageAnim;
    menu: MenuAnim;
    /** Turn the skin's animations off when the system asks for reduced motion. */
    respectReducedMotion: boolean;
  };
  /** The skin's own emotes. Drawn by the viewer's app: everyone using DGGr with a skin that has them sees them; other clients show the word. */
  emotes: SkinEmote[];
}

export const LIMITS = {
  name: 40,
  author: 40,
  users: 200,
  emotes: 100,
  textSize: [11, 22] as const,
  radius: [0, 16] as const,
  opacity: [0, 100] as const,
  blur: [0, 20] as const,
  textureSize: [4, 64] as const,
  emoteSize: [8, 112] as const,
};

/** destiny.gg nicks. Also keeps the CSS selector built from a nick safe. */
export const NICK_RE = /^[A-Za-z0-9_]{3,20}$/;
/** Emote codes, as typed in chat. */
export const EMOTE_PREFIX_RE = /^[A-Za-z0-9_]{2,30}$/;

export function defaultBackground(): SkinBackground {
  return {
    kind: 'none',
    image: null,
    fit: 'cover',
    opacity: 35,
    blur: 0,
    texture: 'dots',
    textureColor: '#ffffff',
    textureSize: 16,
    rainColor: '#00ff41',
    rainSpeed: 'normal',
  };
}

/** A skin that changes nothing: the app as it is. */
export function emptySkin(id: string, name: string): Skin {
  return {
    format: SKIN_FORMAT,
    version: SKIN_VERSION,
    id,
    name,
    author: '',
    base: null,
    colors: {},
    background: defaultBackground(),
    names: { everyone: null, groups: {}, tagged: null, self: null, users: {} },
    icons: {},
    text: { font: 'default', size: null, radius: null, emotesAsText: null, emoteTint: null },
    motion: { message: 'none', menu: 'none', respectReducedMotion: true },
    emotes: [],
  };
}

export function cloneSkin(skin: Skin): Skin {
  return JSON.parse(JSON.stringify(skin)) as Skin;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/;

/** Bytes a base64 string decodes to. */
function base64Bytes(b64: string): number {
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

function decodeHead(b64: string): Uint8Array {
  const bin = atob(b64.slice(0, 24));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

/**
 * A data: URL of a PNG, JPEG, WebP or GIF within the size limit for its use,
 * whose bytes really are the image type it claims; otherwise null.
 */
export function imageDataUrl(v: unknown, kind: SkinImageKind): string | null {
  if (typeof v !== 'string') return null;
  // APNG shares PNG's signature. Use the same portable MIME that the file pickers write.
  const url = kind === 'background' && v.startsWith('data:image/apng;') ? v.replace('image/apng', 'image/png') : v;
  const m = DATA_URL_RE.exec(url);
  if (!m) return null;
  const [, mime, b64] = m;
  if (base64Bytes(b64!) > MAX_IMAGE_BYTES[kind]) return null;
  try {
    if (sniffImageMime(decodeHead(b64!)) !== (mime as ImageMime)) return null;
  } catch {
    return null;
  }
  return url;
}

/** Makes a data: URL from file bytes, after checking type and size. */
export function bytesToDataUrl(bytes: Uint8Array, kind: SkinImageKind): { url: string } | { error: string } {
  const mime = sniffImageMime(bytes);
  if (!mime) return { error: 'That file isn’t a PNG, JPEG, WebP or GIF image.' };
  if (bytes.length > MAX_IMAGE_BYTES[kind]) {
    return { error: `That image is too big. The limit here is ${formatBytes(MAX_IMAGE_BYTES[kind])}.` };
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { url: `data:${mime};base64,${btoa(bin)}` };
}

export function formatBytes(n: number): string {
  return n >= 1024 * 1024 ? `${Math.round((n / 1024 / 1024) * 10) / 10} MB` : `${Math.round(n / 1024)} KB`;
}

function clampInt(v: unknown, [lo, hi]: readonly [number, number], fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;
}

function oneOf<T extends string>(list: readonly T[], v: unknown, fallback: T): T {
  return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fallback;
}

/** Visible text: no control characters, trimmed, length-limited. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return [...v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '').trim()]
    .slice(0, max)
    .join('')
    .trim();
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function nameStyle(v: unknown): NameStyle | null {
  if (!v || typeof v !== 'object') return null;
  const o = obj(v);
  const style: NameStyle = {
    color: color(o.color),
    color2: color(o.color2),
    effect: oneOf(NAME_EFFECTS, o.effect, 'none'),
    halo: color(o.halo),
  };
  return isEmptyNameStyle(style) ? null : style;
}

export function isEmptyNameStyle(s: NameStyle | null | undefined): boolean {
  return !s || (s.color === null && s.effect === 'none' && !s.halo);
}

export type ParseResult = { ok: true; skin: Skin; dropped: string[] } | { ok: false; error: string };

/**
 * Imports and stored skins both pass through here. Start from the current
 * format, so older files acquire defaults for fields they didn't store (e.g.
 * v1 skins before emotesAsText). A renamed field needs its old meaning mapped
 * here before validation. Untrusted values go through the same checks at every version.
 */
export function parseSkin(raw: unknown): ParseResult {
  const o = obj(raw);
  if (o.format !== SKIN_FORMAT) return { ok: false, error: 'This isn’t a DGGr skin file.' };
  const dropped: string[] = [];
  const skin = emptySkin(typeof o.id === 'string' && SKIN_ID_RE.test(o.id) ? o.id : '', '');
  skin.name = cleanText(o.name, LIMITS.name) || 'Unnamed skin';
  skin.author = cleanText(o.author, LIMITS.author);
  skin.base = typeof o.base === 'string' && SKIN_ID_RE.test(o.base) ? o.base : null;

  for (const [key, value] of Object.entries(obj(o.colors))) {
    const c = color(value);
    if (COLOR_KEYS.has(key) && c) skin.colors[key] = c;
    else dropped.push(`colour “${key}”`);
  }

  const bg = obj(o.background);
  const b = skin.background;
  b.kind = oneOf(BACKGROUND_KINDS, bg.kind, 'none');
  b.image =
    bg.image == null
      ? null
      : assetImage(bg.image as string)
        ? (bg.image as string)
        : imageDataUrl(bg.image, 'background');
  if (bg.image != null && !b.image) dropped.push('background image');
  if (b.kind === 'image' && !b.image) b.kind = 'none';
  b.fit = oneOf(IMAGE_FITS, bg.fit, b.fit);
  b.opacity = clampInt(bg.opacity, LIMITS.opacity, b.opacity);
  b.blur = clampInt(bg.blur, LIMITS.blur, b.blur);
  b.texture = oneOf(TEXTURES, bg.texture, b.texture);
  b.textureColor = color(bg.textureColor) ?? b.textureColor;
  b.textureSize = clampInt(bg.textureSize, LIMITS.textureSize, b.textureSize);
  b.rainColor = color(bg.rainColor) ?? b.rainColor;
  b.rainSpeed = oneOf(RAIN_SPEEDS, bg.rainSpeed, b.rainSpeed);

  const names = obj(o.names);
  skin.names.everyone = nameStyle(names.everyone);
  for (const [key, value] of Object.entries(obj(names.groups))) {
    const style = nameStyle(value);
    if (NAME_GROUP_KEYS.has(key) && style) skin.names.groups[key] = style;
    else dropped.push(`name style for “${cleanText(key, 20)}”`);
  }
  skin.names.tagged = nameStyle(names.tagged);
  skin.names.self = nameStyle(names.self);
  let users = 0;
  for (const [nick, value] of Object.entries(obj(names.users))) {
    const style = nameStyle(value);
    if (!NICK_RE.test(nick) || !style || users >= LIMITS.users) {
      dropped.push(`name style for “${cleanText(nick, 20)}”`);
      continue;
    }
    skin.names.users[nick.toLowerCase()] = style;
    users += 1;
  }

  for (const [key, value] of Object.entries(obj(o.icons))) {
    const v = obj(value);
    const image = imageDataUrl(v.image, 'icon');
    if (!ICON_KEYS.has(key) || !image) {
      dropped.push(`icon “${cleanText(key, 20)}”`);
      continue;
    }
    skin.icons[key] = { image, tint: v.tint === true };
  }

  const text = obj(o.text);
  skin.text.font = oneOf(FONTS, text.font, 'default');
  skin.text.size = text.size == null ? null : clampInt(text.size, LIMITS.textSize, 14);
  skin.text.radius = text.radius == null ? null : clampInt(text.radius, LIMITS.radius, 6);
  skin.text.emotesAsText = typeof text.emotesAsText === 'boolean' ? text.emotesAsText : null;
  skin.text.emoteTint = color(text.emoteTint);
  if (text.emoteTint != null && !skin.text.emoteTint) dropped.push('emote tint');

  const motion = obj(o.motion);
  skin.motion.message = oneOf(MESSAGE_ANIMS, motion.message, 'none');
  skin.motion.menu = oneOf(MENU_ANIMS, motion.menu, 'none');
  skin.motion.respectReducedMotion = motion.respectReducedMotion !== false;

  const seen = new Set<string>();
  for (const value of Array.isArray(o.emotes) ? o.emotes : []) {
    const e = obj(value);
    const prefix = typeof e.prefix === 'string' ? e.prefix : '';
    const image = imageDataUrl(e.image, 'emote');
    if (!EMOTE_PREFIX_RE.test(prefix) || !image || seen.has(prefix) || skin.emotes.length >= LIMITS.emotes) {
      dropped.push(`emote “${cleanText(prefix, 30)}”`);
      continue;
    }
    seen.add(prefix);
    skin.emotes.push({
      prefix,
      image,
      width: clampInt(e.width, LIMITS.emoteSize, 32),
      height: clampInt(e.height, LIMITS.emoteSize, 32),
    });
  }
  return { ok: true, skin, dropped };
}

/** Parses skin file text. */
export function parseSkinText(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This file isn’t a DGGr skin (it isn’t valid JSON).' };
  }
  return parseSkin(raw);
}

/** Writes the current format. Even skins loaded from an older export have this shape after parsing. */
export function serializeSkin(skin: Skin): string {
  const formatted = JSON.stringify(skin, null, 1);
  // A legacy export near the file limit can grow by a few bytes when it acquires new defaults or a longer id.
  return new TextEncoder().encode(formatted).byteLength <= MAX_SKIN_FILE_BYTES ? formatted : JSON.stringify(skin);
}

/** A new random id that isn't taken. */
export function newSkinId(taken: Iterable<string>): string {
  const used = new Set(taken);
  for (;;) {
    const id = `skin-${Math.random().toString(36).slice(2, 10)}`;
    if (!used.has(id)) return id;
  }
}

/** "Name", or "Name 2", "Name 3"… if taken. */
export function uniqueName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const base = cleanText(name, LIMITS.name) || 'My skin';
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i += 1) {
    const suffix = ` ${i}`;
    const candidate = cleanText(base, LIMITS.name - suffix.length) + suffix;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
