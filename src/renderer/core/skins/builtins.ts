// The skins that come with the app. They can't be changed: editing one makes
// a copy (ui/skins.ts). Both are DGGr's own designs.

import { DGGR_EMOTE_IMAGE } from './dggr-emote';
import { defaultBackground, emptySkin, type Skin } from './model';

export const DEFAULT_SKIN_ID = 'default';
export const MATRIX_SKIN_ID = 'matrix';

/** The app as it is, plus the DGGr emote (the app icon). */
function defaultSkin(): Skin {
  const skin = emptySkin(DEFAULT_SKIN_ID, 'Default');
  skin.author = 'DGGr';
  skin.emotes = [{ prefix: 'DGGr', image: DGGR_EMOTE_IMAGE, width: 32, height: 32 }];
  return skin;
}

/** Green phosphor on black, monospace, digital rain behind the chat. */
function matrixSkin(): Skin {
  const skin = emptySkin(MATRIX_SKIN_ID, 'Matrix');
  skin.author = 'DGGr';
  skin.colors = {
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
    'error-text': '#ff5c5c',
    'command-text': '#9dffbf',
    danger: '#ff3b3b',
    warn: '#d8ff3b',
    nsfw: '#ff2020',
    nsfl: '#f2e600',
    spoiler: '#3bd1ff',
  };
  skin.background = { ...defaultBackground(), kind: 'rain', rainColor: '#00ff41', rainSpeed: 'normal', opacity: 28 };
  skin.names.everyone = { color: '#5dff8f', color2: null, effect: 'none', halo: null };
  skin.names.groups = {
    tier1: { color: '#1fae4b', color2: null, effect: 'none', halo: null },
    tier2: { color: '#ff9a1f', color2: null, effect: 'none', halo: null },
    tier3: { color: '#6a2fc0', color2: '#9a5cf0', effect: 'breathe', halo: null },
    tier5: { color: null, color2: null, effect: 'rainbow', halo: '#ffffff73' },
    mods: { color: '#b8b8b8', color2: '#ffffff', effect: 'breathe', halo: null },
  };
  skin.names.self = { color: '#e6ffe9', color2: null, effect: 'glow', halo: null };
  skin.names.tagged = { color: '#c6ff9e', color2: null, effect: 'none', halo: null };
  skin.names.users = {
    destiny: { color: '#6e0000', color2: '#e0141e', effect: 'breathe', halo: null },
    mrmouton: { color: '#ffc531', color2: null, effect: 'none', halo: '#ffd97099' },
  };
  skin.text = { font: 'mono', size: null, radius: 0 };
  skin.motion = { message: 'typein', menu: 'fade', respectReducedMotion: true };
  return skin;
}

export const BUILTIN_SKINS: readonly Skin[] = [defaultSkin(), matrixSkin()];

export function builtinSkin(id: string | null | undefined): Skin | undefined {
  return BUILTIN_SKINS.find((s) => s.id === id);
}

export function isBuiltinSkin(id: string): boolean {
  return BUILTIN_SKINS.some((s) => s.id === id);
}
