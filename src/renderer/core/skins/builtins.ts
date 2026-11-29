// The skins that come with the app. They can't be changed: editing one makes
// a copy (ui/skins.ts). All are DGGr's own designs; the Kasane Teto skin shows
// the official illustration, loaded from kasaneteto.jp (ASSET_IMAGES in model.ts).

import { ACCENT_SKINS } from './accent-skins';
import { DGGR_EMOTE_IMAGE } from './dggr-emote';
import { defaultBackground, emptySkin, type NameStyle, type Skin } from './model';
import { TETO_EMOTES, TETO_USERS } from './skin-icons';

export const DEFAULT_SKIN_ID = 'default';
export const MATRIX_SKIN_ID = 'matrix';

/** The app as it is, plus the DGGr emote (the app icon). */
function defaultSkin(): Skin {
  const skin = emptySkin(DEFAULT_SKIN_ID, 'Default');
  skin.author = 'DGGr';
  skin.emotes = [{ prefix: 'DGGr', image: DGGR_EMOTE_IMAGE, width: 32, height: 32 }];
  return skin;
}

/** Names in the order a parsed skin file has them, so a built-in and its exported copy serialize the same. */
const names = (n: Skin['names']): Skin['names'] => ({
  everyone: n.everyone,
  groups: n.groups,
  tagged: n.tagged,
  self: n.self,
  users: n.users,
});

const style = (
  color: string | null,
  effect: NameStyle['effect'] = 'none',
  color2: string | null = null,
  halo: string | null = null,
): NameStyle => ({ color, color2, effect, halo });

// ---------------------------------------------------------------------------
// Matrix and its colour variants
// ---------------------------------------------------------------------------

/** Matrix's colours. The variants are these turned to another hue. */
const MATRIX_COLORS: Record<string, string> = {
  bg: '#000000',
  text: '#33e86b',
  name: '#8dffb0',
  'text-muted': '#1f9e48',
  'text-faint': '#167a36',
  green: '#b8ff6a',
  'historical-bg': '#010804',
  'bg-raised': '#020b05',
  'bg-panel': '#03110a',
  'bg-hover': '#0a2a15',
  'bg-input': '#000000',
  'text-strong': '#a6ffc3',
  border: '#0d3a1d',
  'border-strong': '#16602f',
  scrollbar: '#0f4a22',
  accent: '#00ff41',
  'accent-strong': '#00b82e',
  'on-accent': '#000000',
  link: '#7dffa8',
  'link-visited': '#4fd17c',
  'highlight-bg': '#0b3317',
  'highlight-bar': '#00ff41',
  'whisper-bg': '#06200f',
  'info-text': '#6fdc95',
  'command-text': '#9dffbf',
};

/** Colours that keep their meaning in every variant (errors, warnings, NSFW…). */
const FIXED_COLORS: Record<string, string> = {
  'error-text': '#ff5c5c',
  danger: '#ff3b3b',
  warn: '#d8ff3b',
  nsfw: '#ff2020',
  nsfl: '#f2e600',
  spoiler: '#3bd1ff',
};

function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const hex = (x: number) =>
    Math.round(x * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

/** A Matrix green turned to `hue`, light colours lifted by `lift` (blue reads darker than green at the same lightness). */
function retint(hex: string, hue: number, lift: number): string {
  const [, s, l] = hexToHsl(hex);
  return hslToHex(hue, s, l > 0.3 ? Math.min(0.92, l + lift) : l);
}

interface MatrixVariant {
  id: string;
  name: string;
  /** null: Matrix's own green. */
  hue: number | null;
  lift: number;
  /** Name colours, chosen per variant so none of them melts into the skin's own colour. */
  names: Skin['names'];
}

/** Matrix layout: monospace, square corners, digital rain, messages that type in. */
function matrixLike(v: MatrixVariant): Skin {
  const skin = emptySkin(v.id, v.name);
  skin.author = 'DGGr';
  const colors: Record<string, string> = {};
  for (const [key, value] of Object.entries(MATRIX_COLORS)) {
    colors[key] = v.hue === null || value === '#000000' ? value : retint(value, v.hue, v.lift);
  }
  skin.colors = { ...colors, ...FIXED_COLORS };
  skin.background = {
    ...defaultBackground(),
    kind: 'rain',
    rainColor: colors.accent!,
    rainSpeed: 'normal',
    opacity: 28,
  };
  skin.names = names(v.names);
  skin.text = { ...skin.text, font: 'mono', radius: 0 };
  skin.motion = { message: 'typein', menu: 'fade', respectReducedMotion: true };
  return skin;
}

// Shared: rainbow tier 5 with a soft white glow, moderators pulsing white,
// Destiny pulsing deep red, MrMouton gold with a glow.
const TIER5 = (): NameStyle => style(null, 'rainbow', null, '#ffffff73');
const MODS = (): NameStyle => style('#b8b8b8', 'breathe', '#ffffff');
const DESTINY = (): NameStyle => style('#6e0000', 'breathe', '#e0141e');
const MOUTON = (): NameStyle => style('#ffc531', 'none', null, '#ffd97099');

const MATRIX_VARIANTS: MatrixVariant[] = [
  {
    id: MATRIX_SKIN_ID,
    name: 'Matrix',
    hue: null,
    lift: 0,
    names: {
      everyone: style('#1fae4b'),
      groups: {
        tier1: style('#5dff8f'),
        tier2: style('#ff9a1f'),
        tier3: style('#6a2fc0', 'breathe', '#9a5cf0'),
        tier4: style('#3dffd0'),
        tier5: TIER5(),
        mods: MODS(),
      },
      self: style('#e6ffe9', 'glow'),
      tagged: style('#c6ff9e'),
      users: { destiny: DESTINY(), mrmouton: MOUTON() },
    },
  },
  {
    id: 'matrix-orange',
    name: 'Orange Matrix',
    hue: 30,
    lift: 0,
    names: {
      everyone: style('#c2650f'),
      groups: {
        tier1: style('#ffb35c'),
        // Orange would vanish here: cyan instead.
        tier2: style('#1ff2ea'),
        tier3: style('#43e06b'),
        tier4: style('#7a3fe0', 'breathe', '#a875ff'),
        tier5: TIER5(),
        mods: MODS(),
      },
      self: style('#fff1e0', 'glow'),
      tagged: style('#ffd2a1'),
      // Gold is too close to orange: a pale gold that stands out, with the glow.
      users: { destiny: DESTINY(), mrmouton: style('#fff1a8', 'none', null, '#ffe58a99') },
    },
  },
  {
    id: 'matrix-blue',
    name: 'Blue Matrix',
    hue: 208,
    lift: 0.08,
    names: {
      everyone: style('#2f7fd6'),
      groups: {
        tier1: style('#8ccbff'),
        tier2: style('#ff9a1f'),
        // A redder purple, so it doesn't melt into the blue.
        tier3: style('#9a2fc0', 'breathe', '#d070ff'),
        tier4: style('#5cf2ff'),
        tier5: TIER5(),
        mods: MODS(),
      },
      self: style('#e6f3ff', 'glow'),
      tagged: style('#b5ddff'),
      users: { destiny: DESTINY(), mrmouton: MOUTON() },
    },
  },
  {
    id: 'matrix-red',
    name: 'Red Matrix',
    hue: 356,
    lift: 0.04,
    names: {
      everyone: style('#c4202f'),
      groups: {
        tier1: style('#ff8a94'),
        // Orange is too close to red: amber instead.
        tier2: style('#ffc21f'),
        tier3: style('#8a4fe8', 'breathe', '#b98cff'),
        tier4: style('#ffd4d8'),
        tier5: TIER5(),
        mods: MODS(),
      },
      self: style('#ffe8ea', 'glow'),
      tagged: style('#ffb3ba'),
      // Deep red would blend in: it keeps its pulse and gets a white glow to stand out.
      users: { destiny: style('#5c0008', 'breathe', '#ff3347', '#ffffff66'), mrmouton: MOUTON() },
    },
  },
  {
    id: 'matrix-pink',
    name: 'Pink Matrix',
    hue: 322,
    lift: 0.02,
    names: {
      everyone: style('#c2338f'),
      groups: {
        tier1: style('#ffa3df'),
        tier2: style('#ff9a1f'),
        // Purple sits next to pink: a blue-violet instead.
        tier3: style('#3f2fc0', 'breathe', '#7a6cff'),
        tier4: style('#ffd6f1'),
        tier5: TIER5(),
        mods: MODS(),
      },
      self: style('#ffe9f7', 'glow'),
      tagged: style('#ffc2e8'),
      users: { destiny: DESTINY(), mrmouton: MOUTON() },
    },
  },
];

// ---------------------------------------------------------------------------
// CRT screens: green and amber monochrome monitors
// ---------------------------------------------------------------------------

/** A green phosphor monitor: everything one hue, on a tube that is never quite black. */
const CRT_COLORS: Record<string, string> = {
  bg: '#030a04',
  text: '#45f06a',
  name: '#7dff96',
  'text-muted': '#2a9e45',
  'text-faint': '#1d7533',
  green: '#b5ff8a',
  'historical-bg': '#051007',
  'bg-raised': '#061308',
  'bg-panel': '#08190b',
  'bg-hover': '#0f2f17',
  'bg-input': '#020703',
  'text-strong': '#b6ffc6',
  border: '#11371a',
  'border-strong': '#1d5c2b',
  scrollbar: '#164a22',
  accent: '#39ff5a',
  'accent-strong': '#22c443',
  'on-accent': '#021003',
  link: '#8affa6',
  'link-visited': '#5fd67f',
  'highlight-bg': '#0f3a19',
  'highlight-bar': '#6dff8a',
  'whisper-bg': '#0a2410',
  'info-text': '#73e08f',
  'command-text': '#a8ffbc',
};

/**
 * Names on a monochrome screen can't change hue, so groups differ by brightness
 * and effect instead: dim for everyone, brighter by tier, moving effects for the
 * top tiers, moderators and Destiny. Turned to the variant's hue with the rest.
 */
const CRT_NAMES: Skin['names'] = {
  everyone: style('#2fbf52'),
  groups: {
    tier1: style('#5dff80'),
    tier2: style('#b0ffc0'),
    tier3: style('#1f8f3d', 'breathe', '#8dffa6'),
    tier4: style('#45f06a', 'shimmer', '#f0fff3'),
    tier5: style('#e6ffeb', 'pulse', null, '#7dff9699'),
    mods: style('#3dbf5c', 'breathe', '#f0fff3'),
  },
  self: style('#f0fff3', 'glow'),
  tagged: style('#d0ffd9'),
  users: {
    destiny: style('#14602a', 'breathe', '#e6ffeb', '#7dff9666'),
    mrmouton: style('#f0fff3', 'shimmer', '#45f06a'),
  },
};

function retintStyle(s: NameStyle, hue: number | null): NameStyle {
  const t = (c: string | null) => (c === null || hue === null ? c : retint(c, hue, 0));
  // Halos carry alpha: retint the colour part and keep it.
  const halo = s.halo && hue !== null ? retint(s.halo.slice(0, 7), hue, 0) + s.halo.slice(7) : s.halo;
  return { color: t(s.color), color2: t(s.color2), effect: s.effect, halo };
}

/**
 * CRT layout: monospace, square corners, the CRT screen effects, messages that
 * type in like a terminal. `names`: the Matrix skin's colours for the same hue.
 * The "Real" versions are what such a screen could really show: one-colour
 * names (CRT_NAMES) and emotes tinted in the screen's colour.
 */
function crtSkin(id: string, name: string, hue: number | null, real: boolean, colourNames: Skin['names']): Skin {
  const skin = emptySkin(id, name);
  skin.author = 'DGGr';
  const colors: Record<string, string> = {};
  for (const [key, value] of Object.entries(CRT_COLORS)) colors[key] = hue === null ? value : retint(value, hue, 0);
  skin.colors = { ...colors, ...FIXED_COLORS };
  skin.background = { ...defaultBackground(), kind: 'crt', opacity: 60 };
  skin.text = { ...skin.text, font: 'mono', radius: 0, emoteTint: real ? colors.accent! : null };
  skin.motion = { message: 'typein', menu: 'fade', respectReducedMotion: true };
  if (!real) {
    skin.names = names(JSON.parse(JSON.stringify(colourNames)) as Skin['names']);
    return skin;
  }
  const n = CRT_NAMES;
  const r = (s: NameStyle | null) => (s ? retintStyle(s, hue) : null);
  skin.names = names({
    everyone: r(n.everyone),
    groups: Object.fromEntries(Object.entries(n.groups).map(([k, s]) => [k, r(s)!])),
    tagged: r(n.tagged),
    self: r(n.self),
    users: Object.fromEntries(Object.entries(n.users).map(([k, s]) => [k, r(s)!])),
  });
  return skin;
}

// ---------------------------------------------------------------------------
// Kasane Teto
// ---------------------------------------------------------------------------

/**
 * Kasane Teto: her colours (red hair, grey uniform, black frills, brass buttons)
 * on a dark background, with her official Synthesizer V2 illustration behind the chat.
 */
function tetoSkin(): Skin {
  const skin = emptySkin('teto', 'Kasane Teto');
  skin.author = 'DGGr';
  skin.colors = {
    bg: '#141215',
    text: '#e4e1e6',
    name: '#d8d4dc',
    'text-muted': '#9a95a0',
    'text-faint': '#6b6670',
    green: '#9ccc65',
    'historical-bg': '#1a171b',
    'bg-raised': '#1c191d',
    'bg-panel': '#221e23',
    'bg-hover': '#2e292f',
    'bg-input': '#0e0c0f',
    'text-strong': '#ffffff',
    border: '#3a3340',
    'border-strong': '#5a4c58',
    scrollbar: '#4a3c48',
    accent: '#e8374f',
    'accent-strong': '#c8243c',
    'on-accent': '#ffffff',
    link: '#ff8a9c',
    'link-visited': '#d39ad8',
    'highlight-bg': '#3a1520',
    'highlight-bar': '#e8374f',
    'whisper-bg': '#2a1d2c',
    'info-text': '#c9b8c8',
    'command-text': '#ffb3c0',
  };
  skin.background = { ...defaultBackground(), kind: 'image', image: 'asset:teto-sv2', fit: 'contain', opacity: 26 };
  skin.names = names({
    everyone: style('#d8d4dc'),
    groups: {
      tier1: style('#ff8fa3'),
      tier2: style('#e6b450'),
      tier3: style('#a3123a', 'breathe', '#ff4d6d'),
      tier4: style('#e8374f', 'gradient', '#e6b450'),
      tier5: TIER5(),
      mods: MODS(),
    },
    self: style('#ff4d6d', 'glow'),
    tagged: style('#ffc2cc'),
    users: { destiny: DESTINY(), mrmouton: MOUTON() },
  });
  // Emote button: a smiley with her drills; users button: Teto in front, Miku behind
  // (scripts/make-skin-icons.js).
  skin.icons = { smile: { image: TETO_EMOTES, tint: false }, users: { image: TETO_USERS, tint: false } };
  skin.text = { ...skin.text, font: 'rounded', radius: 10 };
  skin.motion = { message: 'slide', menu: 'scale', respectReducedMotion: true };
  return skin;
}

export const BUILTIN_SKINS: readonly Skin[] = [
  defaultSkin(),
  ...MATRIX_VARIANTS.map(matrixLike),
  // Amber phosphor (hue 34), a little towards orange. Names as on Matrix and Orange Matrix.
  crtSkin('crt', 'CRT Monitor', null, false, MATRIX_VARIANTS[0]!.names),
  crtSkin('crt-orange', 'Orange CRT', 34, false, MATRIX_VARIANTS[1]!.names),
  crtSkin('crt-real', 'CRT Monitor - Real', null, true, MATRIX_VARIANTS[0]!.names),
  crtSkin('crt-orange-real', 'Orange CRT - Real', 34, true, MATRIX_VARIANTS[1]!.names),
  tetoSkin(),
  ...ACCENT_SKINS,
];

export function builtinSkin(id: string | null | undefined): Skin | undefined {
  return BUILTIN_SKINS.find((s) => s.id === id);
}

export function isBuiltinSkin(id: string): boolean {
  return BUILTIN_SKINS.some((s) => s.id === id);
}
